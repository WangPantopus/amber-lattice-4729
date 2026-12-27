'use strict';

/**
 * The picture on a link's preview in a chat. The page's own og:image is fetched by this server through utils/safeFetch
 * (public addresses only, checked on every redirect), at most 5 MB, re-encoded as a small JPEG with nothing of the
 * original left in it, and served from here. A viewer's app never contacts the site.
 *
 * The address carries the picture's own, signed: only what a page this server read has named is ever fetched.
 */

const crypto = require('node:crypto');
const sharp = require('sharp');
const rateLimit = require('express-rate-limit');
const safeFetch = require('../utils/safeFetch');
const logger = require('../utils/logger');
const { clientIpKey } = require('../utils/clientIpKey');

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_SIDE = 800;
// Smaller than this is an icon or a counting pixel, not a picture of the page.
const MIN_SIDE = 80;
const KEPT = 150;
const KEPT_FAILED_MS = 60_000;
// An SVG is a document that can hold scripts and other addresses; it is never read.
const PICTURE_TYPE = /^image\/(jpeg|jpg|png|webp|gif|avif)\b/i;

const secret = () => process.env.LINK_PICTURE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const sign = (address) => crypto.createHmac('sha256', secret()).update(`pantopus:link-picture:v1:${address}`).digest('base64url').slice(0, 32);

/** Where a chat loads the picture `named` by `page` from (a path on this API), or null when there is none to show. */
function addressOf(named, page) {
  if (!named || !secret()) return null;
  try {
    const picture = safeFetch.parsePublicUrl(new URL(named, page).href).href;
    if (picture.length > 1500) return null;
    return `/api/link-preview/picture/${sign(picture)}/${Buffer.from(picture).toString('base64url')}`;
  } catch { return null; }
}

/** Address → { bytes } or { failedAt }, the most recently used last. About 10 MB when full. */
const kept = new Map();
const reading = new Map();

function keep(address, entry) {
  kept.delete(address);
  kept.set(address, entry);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value);
}

async function read(address) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), safeFetch.FETCH_DEADLINE_MS);
  try {
    await safeFetch.acquireSlot('link-picture', controller.signal);
    try {
      const { reader, complete } = await safeFetch.fetchFollowing(safeFetch.parsePublicUrl(address), {
        signal: controller.signal, accept: 'image/webp,image/png,image/jpeg,image/*;q=0.5', contentType: PICTURE_TYPE, maxBytes: MAX_BYTES, bytes: true,
        makeReader: () => { const parts = []; return { write: (part) => { parts.push(Buffer.from(part)); }, done: () => false, body: () => Buffer.concat(parts) }; },
      });
      if (!complete) throw new Error('too_large');
      const picture = sharp(reader.body(), { limitInputPixels: 40_000_000, failOn: 'error', animated: false });
      const { width = 0, height = 0 } = await picture.metadata();
      if (Math.min(width, height) < MIN_SIDE) throw new Error('too_small');
      // Turned as it was taken, no larger than a chat shows it, and without the original's metadata.
      return await picture.rotate().resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
    } finally {
      safeFetch.releaseSlot('link-picture');
    }
  } finally {
    clearTimeout(timeout);
  }
}

const limiter = rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: clientIpKey });

/** GET /api/link-preview/picture/:signature/:page */
async function serve(req, res) {
  const address = Buffer.from(String(req.params.page || ''), 'base64url').toString();
  const given = Buffer.from(String(req.params.signature || ''));
  const wanted = Buffer.from(sign(address));
  if (!secret() || given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) return res.status(404).end();
  const known = kept.get(address);
  if (known?.failedAt && Date.now() - known.failedAt < KEPT_FAILED_MS) return res.status(404).end();
  try {
    let bytes = known?.bytes;
    if (!bytes) {
      if (!reading.has(address)) reading.set(address, read(address).finally(() => reading.delete(address)));
      bytes = await reading.get(address);
    }
    keep(address, { bytes });
    res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=604800, immutable', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'", 'Cross-Origin-Resource-Policy': 'cross-origin' });
    return res.send(bytes);
  } catch (error) {
    // The address can hold a private query string; it stays out of the logs.
    logger.warn('link_picture.unread', { errorCode: error.code || error.message });
    keep(address, { failedAt: Date.now() });
    return res.status(404).set('Cache-Control', 'no-store').end();
  }
}

module.exports = { addressOf, limiter, serve };
