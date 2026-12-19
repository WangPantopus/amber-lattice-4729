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
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const { PANTOPUS_VERIFIED_STATUSES } = require('../utils/businessConstants');
const { MILES_TO_METERS } = require('../utils/discoveryScoring');
const { money } = require('../services/businessMoney/shared');
const { ASKABLE_KINDS } = require('../services/quotes/askForQuote');
const storefrontItems = require('../services/storefrontItems');

const router = express.Router();

const DEFAULT_RADIUS_MILES = 10;
const MAX_RADIUS_MILES = 30;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_RESULTS = 200;
const MAX_BUSINESSES = 1000;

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

/** The businesses this person is on the team of: they don't shop their own counter. */
async function ownBusinessIds(userId) {
  const { data, error } = await supabaseAdmin.from('BusinessTeam').select('business_user_id').eq('user_id', userId).eq('is_active', true);
  if (error) throw new Error(error.message);
  return new Set((data || []).map((row) => String(row.business_user_id)));
}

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

    const [{ data: nearby, error: nearbyError }, blocked, own] = await Promise.all([
      supabaseAdmin.rpc('find_businesses_nearby', {
        p_center_lat: lat, p_center_lon: lon, p_radius_meters: Math.round(radiusMiles * MILES_TO_METERS),
        p_viewer_home_id: null, p_categories: null, p_rating_min: null, p_limit: MAX_BUSINESSES, p_entity_types: null,
      }),
      require('../services/blockService').blockedUserIds(userId),
      ownBusinessIds(userId),
    ]);
    if (nearbyError) throw new Error(nearbyError.message);

    const now = Date.now();
    const businesses = new Map();
    for (const row of nearby || []) {
      const id = String(row.business_user_id);
      if (blocked.has(id) || blocked.has(row.business_user_id) || own.has(id)) continue;
      if (row.business_type === 'pop_up_temporary'
        && ((row.active_from && Date.parse(row.active_from) > now) || (row.active_until && Date.parse(row.active_until) < now))) continue;
      businesses.set(id, row);
    }

    const ids = [...businesses.keys()];
    const ordering = await storefrontItems.orderingOn(ids);
    // Only what can be ordered: only the businesses that take orders are asked, and only for their orderable items.
    const matches = await storefrontItems.matchItems(orderableOnly ? ids.filter((id) => ordering.has(id)) : ids, text, { kinds, orderableOnly });
    const canOrder = (item) => item.is_orderable === true && ordering.has(String(item.business_user_id));
    const distance = (item) => parseInt(businesses.get(String(item.business_user_id))?.distance_meters, 10) || 0;
    const ranked = matches
      .filter((item) => businesses.has(String(item.business_user_id)) && (!orderableOnly || canOrder(item)))
      .sort((a, b) => storefrontItems.textRank(b, text) - storefrontItems.textRank(a, text)
        || Number(canOrder(b) && b.in_stock !== false) - Number(canOrder(a) && a.in_stock !== false)
        || distance(a) - distance(b)
        || String(a.id).localeCompare(String(b.id)))
      .slice(0, MAX_RESULTS);

    const shown = ranked.slice((page - 1) * pageSize, page * pageSize);
    const bookable = await storefrontItems.bookableIds(shown.map((item) => item.id));
    const items = shown.map((item) => {
      const business = businesses.get(String(item.business_user_id));
      const orderable = canOrder(item);
      const isBookable = bookable.has(String(item.id));
      return {
        id: item.id,
        name: item.name,
        description: item.description || null,
        kind: item.kind,
        price_cents: item.price_cents ?? null,
        price_text: item.price_cents != null ? money(item.price_cents) : null,
        image_url: item.image_url || null,
        is_orderable: orderable,
        in_stock: item.in_stock !== false,
        bookable: isBookable,
        can_ask_quote: ASKABLE_KINDS.includes(item.kind),
        business: {
          id: business.business_user_id,
          name: business.name,
          username: business.username,
          logo_url: business.profile_picture_url || null,
          verified: PANTOPUS_VERIFIED_STATUSES.has(business.verification_status),
          average_rating: parseFloat(business.average_rating) || null,
          review_count: parseInt(business.review_count, 10) || 0,
          distance_miles: Math.round((distance(item) / MILES_TO_METERS) * 10) / 10,
          open_now: business.is_open_now ?? null,
          ordering_enabled: ordering.has(String(item.business_user_id)),
        },
      };
    });

    return res.json({ items, total: ranked.length, page, page_size: pageSize, has_more: page * pageSize < ranked.length });
  } catch (err) {
    if (err?.code === 'BLOCK_CHECK_UNAVAILABLE' || err?.statusCode === 503 || err?.status === 503) {
      return res.status(503).json({ error: "We couldn't search right now. Please try again.", code: 'UNAVAILABLE' });
    }
    logger.error('Item search error', { error: err.message });
    return res.status(500).json({ error: 'Search failed', code: 'INTERNAL_ERROR' });
  }
});

module.exports = router;
