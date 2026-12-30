'use strict';

/**
 * GET /api/businesses/items/search (Wave D, pillar 4): the things nearby businesses sell that match what a person typed.
 * Mounted at /api/businesses BEFORE the main business router, so "items" is never read as a business id.
 *
 * Who is searched: published businesses within the radius, found by the same read business search uses
 * (find_businesses_nearby), so a business that keeps its address private is measured to the point it shows, to the
 * nearest 100 m, and nothing here carries an address or coordinates. Left out: businesses the caller has blocked or is
 * blocked by, and the caller's own. Order: best text match, then what can be bought now, then nearest. Nothing paid.
 *
 * Shape: contract §6.2 and addendum "wd-search-pos" S5.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const logger = require('../utils/logger');
const storefrontItems = require('../services/storefrontItems');
const publicItemSearch = require('../services/businessDiscovery/publicItemSearch');
const { businessMapOn } = require('../services/businessMap/on');
const saleOrigin = require('../services/businessCommerce/saleOrigin');
const { elsewhere } = require('../services/businessDiscovery/elsewhere');
const { clientIpKey } = require('../utils/clientIpKey');

const router = express.Router();

const { DEFAULT_RADIUS_MILES, MAX_RADIUS_MILES, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } = publicItemSearch;

const searchLimiter = rateLimit({
  windowMs: 60 * 1000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `item-search:${req.user?.id}`,
  handler: (req, res, _next, options) => {
    const seconds = Math.max(1, Math.ceil((req.rateLimit?.resetTime ? req.rateLimit.resetTime - Date.now() : options.windowMs) / 1000));
    res.set('Retry-After', String(seconds));
    return res.status(429).json({ error: 'Too many requests. Please try again shortly.', code: 'RATE_LIMITED', details: { retry_after_seconds: seconds } });
  },
});

const number = (value) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : null;
};

router.get('/items/search', verifyToken, searchLimiter, async (req, res) => {
  try {
    const userId = req.user.id;
    const text = storefrontItems.searchText(req.query.q);
    if (!text) {
      return res.status(400).json({ error: 'Type at least 2 letters, and no more than 80.', code: 'VALIDATION', field: 'q' });
    }
    const radiusMiles = Math.min(Math.max(number(req.query.radius_miles) || DEFAULT_RADIUS_MILES, 0.5), MAX_RADIUS_MILES);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(req.query.page_size, 10) || DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const kinds = storefrontItems.parseKinds(req.query.kind);
    const orderableOnly = req.query.orderable_only === 'true';

    // Where: the point given, else the caller's home (as business search does).
    const { resolveViewerHomeId, resolveHomeLocation } = require('./businessDiscovery').helpers;
    let lat = number(req.query.lat) ?? number(req.query.latitude);
    let lon = number(req.query.lon) ?? number(req.query.longitude) ?? number(req.query.lng);
    if (lat == null || lon == null) {
      const homeId = await resolveViewerHomeId(userId);
      const home = homeId ? await resolveHomeLocation(homeId) : null;
      lat = home?.lat ?? null;
      lon = home?.lon ?? null;
    }
    if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return res.status(400).json({ error: 'Location required. Provide lat/lon or set up your home address.', code: 'LOCATION_REQUIRED' });
    }

    // `shops=1`: with little found, a few shops of the business map near there, while that is on for this person.
    const withShops = req.query.shops === '1' && page === 1 && await businessMapOn(req.user);
    // The read itself is shared with global search and the public MCP server (services/businessDiscovery/publicItemSearch.js).
    const found = await publicItemSearch.searchItems({
      lat, lon, text, radiusMiles, kinds, orderableOnly, page, pageSize, withShops, exclude: publicItemSearch.viewerExclusions(userId),
    });
    // With each shop its mark for this person (saleOrigin): it goes back with an order, so the answer is theirs alone.
    res.set('Cache-Control', 'private, no-store');
    return res.json({ ...found, items: saleOrigin.marked(found.items, { channel: 'search', userId }) });
  } catch (err) {
    if (err?.code === 'BLOCK_CHECK_UNAVAILABLE' || err?.statusCode === 503 || err?.status === 503) {
      return res.status(503).json({ error: "We couldn't search right now. Please try again.", code: 'UNAVAILABLE' });
    }
    logger.error('Item search error', { error: err.message });
    return res.status(500).json({ error: 'Search failed', code: 'INTERNAL_ERROR' });
  }
});

// ── Something like it at one other shop, for a thing that can't be ordered now (services/businessDiscovery/elsewhere.js). Signed in or out. ──

const elsewhereLimiter = rateLimit({
  windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `item-elsewhere:${req.user?.id || clientIpKey(req)}`,
  message: { error: 'Too many requests. Please try again shortly.', code: 'RATE_LIMITED' },
});
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.get('/:businessId/items/:itemId/elsewhere', optionalAuth, elsewhereLimiter, async (req, res) => {
  const { businessId, itemId } = req.params;
  if (!ID.test(businessId) || !ID.test(itemId)) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
  try {
    const userId = req.user?.id || null;
    const found = await elsewhere({ businessId, itemId, locationId: ID.test(req.query.location_id) ? req.query.location_id : null, userId });
    // Whom they blocked is left out, so the answer is theirs alone.
    res.set('Cache-Control', 'private, no-store');
    if (!found) return res.json({ item: null });
    // The mark names the very place, or there is none.
    const mark = userId && found.placeId ? saleOrigin.markFor({ businessId: found.item.business.id, channel: 'elsewhere', userId, locationId: found.placeId }) : null;
    return res.json({ item: { ...found.item, business: { ...found.item.business, ...(mark ? { origin_mark: mark } : {}) } } });
  } catch (err) {
    logger.warn('Item elsewhere not read', { error: err.message });
    return res.status(503).json({ error: "We couldn't look at other shops right now.", code: 'UNAVAILABLE' });
  }
});

module.exports = router;
