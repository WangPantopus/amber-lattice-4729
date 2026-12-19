'use strict';

/**
 * Copies a catalog's photos from where they are (the business's own site, a shop's or a point of sale's file host)
 * into Pantopus storage, so a page never loads a picture from somewhere else: at most 50 at a time, four at once, 5 MB
 * each. Every address goes through the guarded fetch and robots.txt, and the bytes must be a JPEG, PNG or WebP
 * whatever the server calls them; what is stored is our own 800 px WebP, with no metadata.
 */

const { createHash, randomUUID } = require('node:crypto');
const sharp = require('sharp');
const logger = require('../../utils/logger');
const { parsePublicUrl, fetchFollowing, acquireSlot, releaseSlot } = require('../../utils/safeFetch');
const { mayRead } = require('../businessEnrichment/robots');
const s3 = require('../s3Service');

const MAX_IMAGES = 50;
const AT_ONCE = 4;
const MAX_BYTES = 5 * 1024 * 1024;
const ONE_DEADLINE_MS = 10_000;
const ALL_DEADLINE_MS = 60_000;
const MAX_EDGE = 800;
const MAX_PIXELS = 50 * 1000 * 1000;

/** What `details.external_image_hash` keeps: the same address again is the same photo, and isn't copied twice. */
const imageUrlHash = (url) => createHash('sha256').update(String(url)).digest('hex');

/** JPEG, PNG or WebP by its first bytes. */
function isPhoto(bytes) {
  return (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    || bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    || (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP');
}

const skip = (reason) => Object.assign(new Error(reason), { skip: reason });

async function rehostOne({ businessId, url, signal }) {
  const chunks = [];
  let size = 0;
  const limit = AbortSignal.any([signal, AbortSignal.timeout(ONE_DEADLINE_MS)]);
  const result = await fetchFollowing(parsePublicUrl(url), {
    signal: limit,
    makeReader: () => ({ write(chunk) { chunks.push(chunk); size += chunk.length; }, done: () => size >= MAX_BYTES }),
    beforeHop: async (target) => {
      chunks.length = 0;
      size = 0;
      const verdict = await mayRead(target, { signal: limit });
      if (!verdict.allowed) throw skip(verdict.unreachable ? 'fetch' : 'robots');
    },
    accept: 'image/webp,image/jpeg,image/png;q=0.9', contentType: null, bytes: true, maxBytes: MAX_BYTES,
  });
  if (!result.complete) throw skip('too_large');
  const bytes = Buffer.concat(chunks);
  if (!isPhoto(bytes)) throw skip('type');
  let webp;
  try {
    webp = await sharp(bytes, { limitInputPixels: MAX_PIXELS }).rotate()
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  } catch { throw skip('type'); }
  const key = `business-catalog/${businessId}/${randomUUID()}.webp`;
  let stored;
  try { stored = await s3.uploadToS3(webp, key, 'image/webp', undefined, { abortSignal: signal }); } catch (err) {
    if (signal.aborted) throw err;
    logger.warn('Catalog photo not stored', { businessId, error: err.message });
    throw skip('storage');
  }
  return { url: stored.url, hash: imageUrlHash(url) };
}

/**
 * Starts copying and answers at once: `results` fills as photos finish, `done` resolves when all have.
 * @param {{ businessId: string, userId: string, images: { key: string, url: string }[], deadlineMs?: number, signal?: AbortSignal }} p
 * @returns {{ results: Map<string, { url: string, hash: string } | { skipped: string }>, done: Promise<Map> }}  never throws
 */
function startRehost({ businessId, userId, images, deadlineMs = ALL_DEADLINE_MS, signal = null }) {
  const results = new Map();
  const deadline = AbortSignal.timeout(deadlineMs);
  const limit = signal ? AbortSignal.any([signal, deadline]) : deadline;
  images.slice(MAX_IMAGES).forEach(({ key }) => results.set(key, { skipped: 'over_limit' }));
  const queue = images.slice(0, MAX_IMAGES);
  // The same picture on two items is copied once.
  const copies = new Map();
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { key, url } = next;
      if (!copies.has(url)) copies.set(url, rehostOne({ businessId, url, signal: limit }));
      try { results.set(key, await copies.get(url)); } catch (err) {
        results.set(key, { skipped: limit.aborted ? 'timeout' : err.skip || 'fetch' });
      }
    }
  };
  const done = (async () => {
    if (!queue.length) return results;
    const person = String(userId || businessId);
    let slot = false;
    try {
      await acquireSlot(person, limit);
      slot = true;
      await Promise.all(Array.from({ length: AT_ONCE }, work));
    } catch { /* no slot in time: every photo left is skipped below */ } finally { if (slot) releaseSlot(person); }
    queue.forEach(({ key }) => results.set(key, { skipped: 'timeout' }));
    return results;
  })();
  return { results, done };
}

/** Copies the photos and answers when all are done (or the deadline is reached). Never throws. */
const rehostImages = (options) => startRehost(options).done;

module.exports = { rehostImages, startRehost, imageUrlHash, MAX_IMAGES };
