'use strict';

/**
 * The public directory of businesses on Pantopus, mounted at /api/public/businesses. Signed in or out, the same answer.
 *
 *   GET /directory         a page of businesses, with what else the place has
 *   GET /map               the ones customers come to, as pins in a box
 *   GET /sitemap-entries   the places and kinds of business with enough of them for a page
 *
 * Only a published page is listed: never an unclaimed listing, a street address, an email or a phone, and never a point for
 * a home-based business or one that goes to its customers (public_business_directory). All of it waits for the launch key
 * business_directory (docs/launch-scope-flags-2026-10-01.md): 404 DIRECTORY_OFF until then.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { isLaunchFeatureEnabled } = require('../utils/featureFlags');
const payLinks = require('../services/businessMoney/payLinks');
const { bookingSlugs } = require('../services/scheduling/serviceBooking');
const { clientIpKey } = require('../utils/clientIpKey');

const router = express.Router();

const PAGE_SIZE = 24;
const PAGE_SIZE_MAX = 48;
const PAGES_MAX = 200;
const PINS_MAX = 300;
const KEEP_MS = 60 * 1000;
const KEEP_MAX = 500;

// Only the directory's own routes are answered here. Anything else under /api/public/businesses (the signed-out search,
// GET /find in routes/public.js) goes on to its own router, with the directory on or off, and past this one's limiter.
const OWN_ROUTES = /^\/(?:directory|map|sitemap-entries)\/?$/i;
router.use((req, res, next) => (OWN_ROUTES.test(req.path) ? next() : next('router')));

router.use((req, res, next) => {
  if (!isLaunchFeatureEnabled('business_directory')) return res.status(404).json({ error: "The directory isn't open yet.", code: 'DIRECTORY_OFF' });
  return next();
});

router.use(rateLimit({
  windowMs: 60 * 1000,
  limit: 90,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `public-directory:${clientIpKey(req)}`,
  // The web's own server renders these pages for visitors and search crawlers (as routes/businessPublicPage.js).
  skip: (req) => req.viaWebServer === true,
  message: { error: 'Too many requests. Please try again in a minute.', code: 'RATE_LIMITED' },
}));

// The same question within a minute is answered from here: one map drag or one shared link shouldn't read the database for
// everyone who opens it. Two asking at once wait for one read; a failed read isn't kept.
const kept = new Map();
function keptFor(key, read) {
  const hit = kept.get(key);
  if (hit && hit.until > Date.now()) return hit.answer;
  const answer = read();
  kept.delete(key);
  kept.set(key, { answer, until: Date.now() + KEEP_MS });
  if (kept.size > KEEP_MAX) kept.delete(kept.keys().next().value);
  answer.catch(() => { if (kept.get(key)?.answer === answer) kept.delete(key); });
  return answer;
}

const invalid = (message) => Object.assign(new Error(message), { statusCode: 400 });
const words = (value, max = 80) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
const on = (value) => value === '1' || value === 'true';
const whole = (value, fallback, max) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), max) : fallback;
};

/** "south,west,north,east", or null when none was sent. A box is at most about a state across. */
function boxOf(value) {
  if (value === undefined || value === '') return null;
  const parts = typeof value === 'string' ? value.split(',').map((part) => (part.trim() === '' ? NaN : Number(part))) : [];
  const [south, west, north, east] = parts;
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n)) || south < -90 || north > 90 || west < -180 || east > 180 || south >= north || west >= east) {
    throw invalid('Send bbox as south,west,north,east.');
  }
  if (north - south > 12 || east - west > 20) throw invalid('Zoom in to see businesses.');
  return { p_south: south, p_west: west, p_north: north, p_east: east };
}

async function read(args) {
  const { data, error } = await supabaseAdmin.rpc('public_business_directory', args);
  if (error || !data) throw new Error(error?.message || 'No answer');
  return data;
}

/** Which of these businesses take payments at their counter now. Unread, none is said to. */
async function takingPayments(rows) {
  try {
    return await payLinks.countersOpen(rows.filter((row) => row.verified).map((row) => row.id));
  } catch (err) {
    logger.warn('Public directory: counters not read', { error: err.message });
    return new Set();
  }
}

const answered = (handler) => async (req, res) => {
  try {
    const body = await handler(req);
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json(body);
  } catch (err) {
    if (err.statusCode === 400) return res.status(400).json({ error: err.message, code: 'VALIDATION' });
    logger.error('Public business directory error', { path: req.path, error: err.message });
    res.status(503).json({ error: "We couldn't load businesses right now. Please try again.", code: 'UNAVAILABLE' });
  }
  return undefined;
};

router.get('/directory', answered(async (req) => {
  const { query } = req;
  const page = whole(query.page, 1, PAGES_MAX);
  const pageSize = whole(query.page_size, PAGE_SIZE, PAGE_SIZE_MAX);
  const args = {
    p_category: words(query.category), p_city: words(query.city), p_state: words(query.state, 40), p_query: words(query.q),
    ...boxOf(query.bbox), p_open_now: on(query.open_now), p_bookable: on(query.bookable), p_limit: pageSize, p_offset: (page - 1) * pageSize,
  };
  return keptFor(JSON.stringify(['directory', args]), async () => {
    // With booking switched off nothing can be booked, whatever pages there are.
    const data = args.p_bookable && !isLaunchFeatureEnabled('public_scheduling') ? { total: 0, businesses: [], categories: [] } : await read(args);
    const [paying, slugs] = await Promise.all([takingPayments(data.businesses), bookingSlugs(data.businesses.map((row) => row.id))]);
    const businesses = data.businesses.map(({ id, latitude, longitude, ...shown }) => ({
      ...shown, point: latitude === null ? null : { latitude, longitude }, pay_here: paying.has(id), booking_slug: slugs.get(id) || null, url: `/b/${shown.username}`,
    }));
    return { businesses, page, page_size: pageSize, total: data.total, has_more: page * pageSize < data.total && page < PAGES_MAX, categories: data.categories };
  });
}));

router.get('/map', answered(async (req) => {
  const box = boxOf(req.query.bbox);
  if (!box) throw invalid('Send bbox as south,west,north,east.');
  const args = { ...box, p_category: words(req.query.category), p_open_now: on(req.query.open_now), p_storefronts_only: true, p_categories: false, p_limit: PINS_MAX + 1 };
  return keptFor(JSON.stringify(['map', args]), async () => {
    const { businesses } = await read(args);
    return {
      pins: businesses.slice(0, PINS_MAX).map((row) => ({
        username: row.username, name: row.name, latitude: row.latitude, longitude: row.longitude, category: row.categories[0] || null,
        verified: row.verified, is_open_now: row.is_open_now, average_rating: row.average_rating, review_count: row.review_count,
      })),
      truncated: businesses.length > PINS_MAX,
    };
  });
}));

router.get('/sitemap-entries', answered(() => keptFor('places', async () => {
  const { data, error } = await supabaseAdmin.rpc('public_business_places', { p_least: 3 });
  if (error) throw new Error(error.message);
  return { places: data || [] };
})));

module.exports = router;
