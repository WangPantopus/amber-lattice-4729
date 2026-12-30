// ============================================================
// MARKETPLACE ROUTES — Price Intelligence & Reputation
// ============================================================

const express = require('express');
const router = express.Router();
const Joi = require('joi');
const optionalAuth = require('../middleware/optionalAuth');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const supabaseAdmin = require('../config/supabaseAdmin');
const priceIntelligenceService = require('../services/marketplace/priceIntelligenceService');
const reputationService = require('../services/marketplace/reputationService');
const savedSearchService = require('../services/marketplace/savedSearchService');
const { isWatch, isHeld } = require('../services/marketplace/watchPlaces');
const watchDesk = require('../services/marketplace/watchDesk');
const { WISHES } = require('../services/marketplace/exactWatches');
const { MOST_WATCH_DAYS, watchEnds } = require('../services/marketplace/savedSearchWords');
const { LISTING_CATEGORIES, LISTING_LAYERS } = require('../constants/marketplace');

/**
 * GET /api/marketplace/price-suggestion
 * Returns price intelligence for a given category.
 * Query params: category (required), lat, lng, title, condition
 */
router.get('/price-suggestion', optionalAuth, async (req, res) => {
  try {
    const { category, lat, lng, radiusMiles, title, condition } = req.query;

    if (!category) {
      return res.status(400).json({ error: 'category is required' });
    }

    const suggestion = await priceIntelligenceService.getPriceSuggestion({
      category,
      latitude: typeof lat === 'string' && lat.trim() ? Number(lat) : undefined,
      radiusMiles: radiusMiles === undefined ? undefined : Number(radiusMiles),
      longitude: typeof lng === 'string' && lng.trim() ? Number(lng) : undefined,
      title,
      condition,
    });

    res.json({ suggestion });
  } catch (err) {
    logger.error('Price suggestion error', { error: err.message });
    res.status(500).json({ error: 'Failed to get price suggestion' });
  }
});

/**
 * GET /api/marketplace/reputation/:userId
 * Returns the cached reputation score for a user (public).
 */
router.get('/reputation/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const reputation = await reputationService.getReputation(userId);
    res.json({ reputation });
  } catch (err) {
    logger.error('Reputation fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to get reputation' });
  }
});

// ============ SELLER ANALYTICS ============

/**
 * GET /api/marketplace/seller-analytics
 * Returns comprehensive seller analytics dashboard data.
 */
router.get('/seller-analytics', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();

    // 1. Active listings with per-listing stats
    const { data: activeListings, error: listingsErr } = await supabaseAdmin
      .from('Listing')
      .select('id, title, view_count, save_count, message_count, active_offer_count, status, created_at')
      .eq('user_id', userId)
      .eq('status', 'active');

    if (listingsErr) {
      logger.error('seller-analytics.listings_error', { error: listingsErr.message });
      return res.status(500).json({ error: 'Failed to fetch listings' });
    }

    const listings = activeListings || [];
    const now = Date.now();

    // 2. Looks and saves in the last 30 days, on every listing of theirs (not just active)
    const lastThirtyDays = (table) => supabaseAdmin.from(table).select('id, listing:listing_id!inner(user_id)', { count: 'exact', head: true })
      .eq('listing.user_id', userId).neq('user_id', userId).gte('created_at', thirtyDaysAgo);
    const [{ count: views30d }, { count: saves30d }] = await Promise.all([lastThirtyDays('ListingView'), lastThirtyDays('ListingSave')]);
    const totalViews30d = views30d || 0;
    const totalSaves30d = saves30d || 0;

    // 3. 30-day offers received
    const { count: totalOffers30d } = await supabaseAdmin
      .from('ListingOffer')
      .select('id', { count: 'exact', head: true })
      .eq('seller_id', userId)
      .gte('created_at', thirtyDaysAgo);

    // 4. 30-day completed sales
    const { data: completedOffers } = await supabaseAdmin
      .from('ListingOffer')
      .select('amount, completed_at, listing_id')
      .eq('seller_id', userId)
      .eq('status', 'completed')
      .gte('completed_at', thirtyDaysAgo);

    const completed = completedOffers || [];
    const totalSales30d = completed.length;
    const totalRevenue30d = completed.reduce((sum, o) => sum + (parseFloat(o.amount) || 0), 0);

    // 5. Conversion rate: completed / views
    const conversionRate = totalViews30d > 0
      ? Math.round((totalSales30d / totalViews30d) * 10000) / 10000
      : 0;

    // 6. Average time to sell (hours)
    let avgTimeToSellHours = null;
    if (completed.length > 0) {
      const listingIds = [...new Set(completed.map(o => o.listing_id))];
      const { data: soldListings } = await supabaseAdmin
        .from('Listing')
        .select('id, created_at')
        .in('id', listingIds);

      const createdMap = new Map((soldListings || []).map(l => [l.id, new Date(l.created_at).getTime()]));

      const sellTimes = completed
        .map(o => {
          const createdAt = createdMap.get(o.listing_id);
          if (!createdAt || !o.completed_at) return null;
          return (new Date(o.completed_at).getTime() - createdAt) / 3600000;
        })
        .filter(t => t != null);

      if (sellTimes.length > 0) {
        avgTimeToSellHours = Math.round(sellTimes.reduce((a, b) => a + b, 0) / sellTimes.length * 10) / 10;
      }
    }

    // 7. Per-listing breakdown
    const perListing = listings.map(l => ({
      id: l.id,
      title: l.title,
      views: l.view_count || 0,
      saves: l.save_count || 0,
      offers: l.active_offer_count || 0,
      status: l.status,
      days_listed: Math.floor((now - new Date(l.created_at).getTime()) / 86400000),
    }));

    // 8. Reputation
    const reputation = await reputationService.getReputation(userId);

    res.json({
      overview: {
        total_active_listings: listings.length,
        total_views_30d: totalViews30d,
        total_saves_30d: totalSaves30d,
        total_offers_30d: totalOffers30d || 0,
        total_sales_30d: totalSales30d,
        total_revenue_30d: totalRevenue30d,
        conversion_rate: conversionRate,
        avg_time_to_sell_hours: avgTimeToSellHours,
      },
      listings: perListing,
      reputation,
    });
  } catch (err) {
    logger.error('Seller analytics error', { error: err.message });
    res.status(500).json({ error: 'Failed to get seller analytics' });
  }
});

// ============ SAVED SEARCHES ============

const createSavedSearchSchema = Joi.object({
  query: Joi.string().trim().max(200).allow('', null),
  filters: Joi.object({
    category: Joi.string().valid(...LISTING_CATEGORIES).allow(null),
    layer: Joi.string().valid(...LISTING_LAYERS).allow(null),
    is_free: Joi.boolean().allow(null),
    is_wanted: Joi.boolean().allow(null),
    min_price: Joi.number().min(0).max(10000000).allow(null),
    max_price: Joi.number().min(0).max(10000000).allow(null),
    // "Watch for this": what shops sell too, for 30 days.
    shops: Joi.boolean().allow(null),
  }).default({}),
  label: Joi.string().trim().max(100).allow('', null),
  latitude: Joi.number().min(-90).max(90),
  longitude: Joi.number().min(-180).max(180),
  radius_miles: Joi.number().greater(0).max(savedSearchService.MAX_RADIUS_MILES).required(),
  notify: Joi.boolean().default(true),
  // How long a shop watch looks; 30 days when left out.
  days: Joi.number().integer().min(1).max(MOST_WATCH_DAYS),
  // Only a shop watch may leave its point out: it is around the person's home then, as item search looks.
}).and('latitude', 'longitude').when(Joi.object({ filters: Joi.object({ shops: Joi.valid(true).required() }).unknown().required() }).unknown(), {
  otherwise: Joi.object({ latitude: Joi.required(), longitude: Joi.required() }),
});

/**
 * POST /api/marketplace/saved-searches
 * Saves a search for items: its words and filters, how far to look from a point, and whether to tell of new ones.
 * 201 for a new one; 200 with `updated` when the same words and filters were saved before.
 */
router.post('/saved-searches', verifyToken, validate(createSavedSearchSchema), async (req, res) => {
  try {
    const { query, filters, label, radius_miles: radiusMiles, notify, days } = req.body;
    let { latitude, longitude } = req.body;
    if (latitude === undefined) {
      const { resolveViewerHomeId, resolveHomeLocation } = require('./businessDiscovery').helpers;
      const homeId = await resolveViewerHomeId(req.user.id);
      const home = homeId ? await resolveHomeLocation(homeId) : null;
      if (home?.lat == null || home?.lon == null) {
        return res.status(400).json({ error: 'Add your home, or share where you are, to watch for things nearby.', code: 'LOCATION_REQUIRED' });
      }
      latitude = home.lat;
      longitude = home.lon;
    }
    const { search, updated } = await savedSearchService.createSavedSearch({
      userId: req.user.id, query, filters, label, latitude, longitude, radiusMiles, notify, days,
    });
    res.status(updated ? 200 : 201).json({ search, updated });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    logger.error('Create saved search error', { error: err.message });
    res.status(500).json({ error: 'Failed to create saved search' });
  }
});

/**
 * GET /api/marketplace/saved-searches
 * Get all saved searches for the authenticated user.
 */
router.get('/saved-searches', verifyToken, async (req, res) => {
  try {
    const { searches: all } = await savedSearchService.getSavedSearches(req.user.id);
    // Shop watches come only when asked for (`shops=1`): an app that doesn't know them would take one for its own search.
    const wanted = req.query.shops === '1';
    // One on an exact item isn't for its words, so it is only in the list of watches (GET /watches).
    const searches = all.filter((search) => isWatch(search) === wanted && !(wanted && (isHeld(search) || search.filters.exact)));
    res.json({ searches: wanted ? searches.map((search) => ({ ...search, ends_at: watchEnds(search).toISOString() })) : searches });
  } catch (err) {
    logger.error('Get saved searches error', { error: err.message });
    res.status(500).json({ error: 'Failed to get saved searches' });
  }
});

/**
 * DELETE /api/marketplace/saved-searches/:id
 * Delete a saved search for the authenticated user.
 */
router.delete('/saved-searches/:id', verifyToken, async (req, res) => {
  try {
    await savedSearchService.deleteSavedSearch({
      searchId: req.params.id,
      userId: req.user.id,
    });
    res.json({ deleted: true });
  } catch (err) {
    logger.error('Delete saved search error', { error: err.message });
    res.status(500).json({ error: 'Failed to delete saved search' });
  }
});

// ── Shop watches: for words, and for one exact item (services/marketplace/watchDesk.js) ──

const days = Joi.number().integer().min(1).max(MOST_WATCH_DAYS);
const startWatchSchema = Joi.object({
  item_id: Joi.string().uuid().required(),
  option_ids: Joi.array().items(Joi.string().min(1).max(90)).max(60).default([]),
  location_id: Joi.string().uuid().allow(null),
  wish: Joi.string().valid(...WISHES).required(),
  // What the bag comes to for one, tax included.
  max_total_cents: Joi.when('wish', { is: 'price', then: Joi.number().integer().min(50).max(1000000).required(), otherwise: Joi.forbidden() }),
  pickup_day: Joi.when('wish', { is: 'pickup', then: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required(), otherwise: Joi.forbidden() }),
  days,
});
const pauseSchema = Joi.object({ paused: Joi.boolean().required() });
const changeWatchSchema = Joi.object({ paused: Joi.boolean(), days }).xor('paused', 'days');

const watchRoute = (work) => async (req, res) => {
  try {
    if (req.params.id && Joi.string().uuid().validate(req.params.id).error) return res.status(404).json({ error: "This watch isn't there any more.", code: 'WATCH_GONE' });
    return await work(req, res);
  } catch (err) {
    if (err.status === 400 || err.status === 404) return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    logger.error('Shop watch error', { error: err.message });
    return res.status(500).json({ error: "We couldn't do that right now. Please try again." });
  }
};

/** GET /api/marketplace/watches: the person's shop watches, newest first, and how many of the ten places are taken. */
router.get('/watches', verifyToken, watchRoute(async (req, res) => res.json(await watchDesk.list(req.user.id))));

/**
 * POST /api/marketplace/watches
 * Watches one exact item of a shop until it is back in stock, its total is at or under a price, or a pickup time opens on a day.
 * 201 for a new one; 200 with `updated` for the same one again; 400 WATCH_MET when it is so already.
 */
router.post('/watches', verifyToken, validate(startWatchSchema), watchRoute(async (req, res) => {
  const { item_id: itemId, option_ids: optionIds, location_id: locationId, wish, max_total_cents: cents, pickup_day: day, days: forDays } = req.body;
  const { watch, updated } = await watchDesk.startItem({ userId: req.user.id, itemId, optionIds, locationId, wish, cents, day, days: forDays });
  res.status(updated ? 200 : 201).json({ watch, updated });
}));

/** POST /api/marketplace/watches/pause: pauses all of them, or lets all go on. */
router.post('/watches/pause', verifyToken, validate(pauseSchema), watchRoute(async (req, res) => (
  res.json(await watchDesk.setAllPaused(req.user.id, req.body.paused)))));

/** PATCH /api/marketplace/watches/:id: pauses it or lets it go on (`paused`), or starts it again for so many days from now (`days`). */
router.patch('/watches/:id', verifyToken, validate(changeWatchSchema), watchRoute(async (req, res) => (
  res.json({ watch: await (req.body.days ? watchDesk.renew(req.user.id, req.params.id, req.body.days) : watchDesk.setPaused(req.user.id, req.params.id, req.body.paused)) }))));

module.exports = router;
