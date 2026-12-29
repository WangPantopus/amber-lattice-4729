// ============================================================
// LOCATION ENDPOINTS — Viewing Location + Recent Locations
// Manages the user's active "browsing location" that drives
// what content appears in Feed, Gigs, and Discover.
// ============================================================

const express = require('express');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const Joi = require('joi');
const logger = require('../utils/logger');
const homeListService = require('../services/homeListService');
const { homeNameFor } = require('../utils/homeMailAccess');
const { ensureRegionCoverage } = require('../services/seederProvisioningService');
const { clearHubTodayCache } = require('../services/context/providerOrchestrator');
const { notEndedYet, livesIn, LIVES_IN_COLUMNS } = require('../utils/homeAccessPolicy');

// ============ VALIDATION SCHEMAS ============

const setLocationSchema = Joi.object({
  label: Joi.string().max(255).required(),
  type: Joi.string().valid('gps', 'home', 'business', 'searched', 'recent').required(),
  latitude: Joi.number().min(-90).max(90).required(),
  longitude: Joi.number().min(-180).max(180).required(),
  radiusMiles: Joi.number().valid(1, 3, 10, 25, 100, 1000, 25000).default(100),
  isPinned: Joi.boolean().default(false),
  sourceId: Joi.string().uuid().allow(null).optional(),
  city: Joi.string().max(100).allow(null, '').optional(),
  state: Joi.string().max(50).allow(null, '').optional(),
  zipcode: Joi.string().max(20).allow(null, '').optional(),
});

const pinSchema = Joi.object({
  isPinned: Joi.boolean().required(),
});

const radiusSchema = Joi.object({
  radiusMiles: Joi.number().valid(1, 3, 10, 25, 100, 1000, 25000).required(),
});

// ============ HELPERS ============

/** Shape a UserViewingLocation row into the API response format */
function formatVL(row) {
  if (!row) return null;
  return {
    label: row.label,
    type: row.type,
    latitude: row.latitude,
    longitude: row.longitude,
    radiusMiles: row.radius_miles,
    isPinned: row.is_pinned,
    sourceId: row.source_id || null,
    city: row.city || null,
    state: row.state || null,
    zipcode: row.zipcode || null,
    updatedAt: row.updated_at,
  };
}

/** Shape a UserRecentLocation row into the API response format */
function formatRecent(row) {
  return {
    id: row.id,
    label: row.label,
    type: row.type,
    latitude: row.latitude,
    longitude: row.longitude,
    radiusMiles: row.radius_miles,
    sourceId: row.source_id || null,
    city: row.city || null,
    state: row.state || null,
    usedAt: row.used_at,
  };
}

// ============ ROUTES ============

/**
 * GET /api/location
 * Returns the user's current VL, recent locations, homes, and business locations.
 * This is the primary payload the LocationPickerSheet needs.
 */
router.get('/', verifyToken, async (req, res) => {
  const userId = req.user.id;

  try {
    // These reads are independent. A failed read is not an empty account:
    // preserve the client's current location and let it retry the whole picker.
    const results = await Promise.all([
      supabaseAdmin.from('UserViewingLocation').select('*').eq('user_id', userId).maybeSingle(),
      supabaseAdmin.from('UserRecentLocation').select('*').eq('user_id', userId)
        .order('used_at', { ascending: false }).order('id', { ascending: false }).limit(5),
      supabaseAdmin.rpc('get_user_home_locations', { p_user_id: userId }),
      supabaseAdmin.rpc('get_user_business_locations', { p_user_id: userId }),
      supabaseAdmin.from('HomeOccupancy').select(`home_id, ${LIVES_IN_COLUMNS}, home:home_id(name, created_by_user_id)`)
        .eq('user_id', userId).eq('is_active', true).or(notEndedYet()),
    ]);
    for (const result of results) if (result.error) throw result.error;
    const [{ data: vlRow }, { data: recentRows }, { data: homeRows }, { data: bizLocRows }, { data: occupancies }] = results;
    // A home whose household hasn't let them in goes by the address they gave, not by its own name.
    const homeNames = new Map((occupancies || []).map((row) => [String(row.home_id), homeNameFor(userId, row.home, row)]));
    // The homes they live in, where a plan can be at "My place". Not one they only visit or asked to join.
    const theirs = new Set((occupancies || []).filter(livesIn).map((row) => row.home_id));
    // The home they chose as theirs first, as in GET /api/homes/my-homes, then those they live in, each oldest first.
    const chosen = (homeRows || []).length > 1 ? await homeListService.chosenFirst(userId) : null;
    const rank = (home) => (home.home_id === chosen ? 2 : theirs.has(home.home_id) ? 1 : 0);
    const homes = [...(homeRows || [])].sort((a, b) => rank(b) - rank(a));

    res.json({
      viewingLocation: formatVL(vlRow),
      recentLocations: (recentRows || []).map(formatRecent),
      homes: homes.map((h) => ({
        id: h.home_id,
        name: homeNames.get(String(h.home_id)) || h.address,
        city: h.city,
        state: h.state,
        latitude: h.latitude,
        longitude: h.longitude,
        canHost: theirs.has(h.home_id),
      })),
      businessLocations: (bizLocRows || []).map((bl) => ({
        id: bl.location_id,
        businessName: bl.business_name,
        label: bl.location_label,
        city: bl.city,
        state: bl.state,
        latitude: bl.latitude,
        longitude: bl.longitude,
      })),
    });
  } catch (err) {
    logger.error('GET /api/location error', { error: err.message, userId });
    res.status(503).json({ error: 'Could not load locations right now. Please try again.', code: 'LOCATION_UNAVAILABLE' });
  }
});

/**
 * PUT /api/location
 * Set or update the user's Viewing Location (upsert).
 * Also adds to recent locations (deduped, auto-trimmed to 5).
 */
router.put('/', verifyToken, validate(setLocationSchema), async (req, res) => {
  const userId = req.user.id;
  const { label, type, latitude, longitude, radiusMiles, isPinned, sourceId, city, state, zipcode } = req.body;

  try {
    // One transaction saves the selected area and its recent entry. The
    // existing unique user_id key also serializes simultaneous first saves.
    const { data: vlRow, error } = await supabaseAdmin.rpc('set_user_viewing_location', {
      p_user_id: userId,
      p_location: {
        label, type, latitude, longitude,
        radius_miles: radiusMiles,
        is_pinned: isPinned,
        source_id: sourceId || null,
        city: city || null,
        state: state || null,
        zipcode: zipcode || null,
      },
    });
    if (error) throw error;

    logger.info('Viewing location updated', { userId, label, type, isPinned });
    // Hub Today resolves its area from the viewing location; drop the cached copy.
    clearHubTodayCache(userId);

    // Fire-and-forget: check if this location needs a seeder region provisioned
    ensureRegionCoverage({ latitude, longitude, city, state, userId }).catch(() => {});

    res.json({ viewingLocation: formatVL(vlRow) });
  } catch (err) {
    logger.error('PUT /api/location error', { error: err.message, userId });
    res.status(503).json({ error: 'Could not save this location right now. Please try again.', code: 'LOCATION_UNAVAILABLE' });
  }
});

/**
 * PUT /api/location/pin
 * Toggle the pin status of the current VL.
 */
router.put('/pin', verifyToken, validate(pinSchema), async (req, res) => {
  const userId = req.user.id;
  const { isPinned } = req.body;

  try {
    const { data, error } = await supabaseAdmin
      .from('UserViewingLocation')
      .update({ is_pinned: isPinned, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select('*')
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return res.status(404).json({ error: 'No viewing location to pin. Set a location first.' });
    }

    logger.info('Pin toggled', { userId, isPinned });
    // A pinned area outranks homes when Hub Today resolves its location.
    clearHubTodayCache(userId);
    res.json({ isPinned: data.is_pinned });
  } catch (err) {
    logger.error('PUT /api/location/pin error', { error: err.message, userId });
    res.status(503).json({ error: 'Could not update the pin right now. Please try again.', code: 'LOCATION_UNAVAILABLE' });
  }
});

/**
 * PUT /api/location/radius
 * Update the radius of the current VL.
 */
router.put('/radius', verifyToken, validate(radiusSchema), async (req, res) => {
  const userId = req.user.id;
  const { radiusMiles } = req.body;

  try {
    const { data, error } = await supabaseAdmin
      .from('UserViewingLocation')
      .update({ radius_miles: radiusMiles, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select('*')
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return res.status(404).json({ error: 'No viewing location to update. Set a location first.' });
    }

    logger.info('Radius updated', { userId, radiusMiles });
    res.json({ radiusMiles: data.radius_miles });
  } catch (err) {
    logger.error('PUT /api/location/radius error', { error: err.message, userId });
    res.status(503).json({ error: 'Could not update the radius right now. Please try again.', code: 'LOCATION_UNAVAILABLE' });
  }
});

/**
 * GET /api/location/recents
 * Get the user's recent locations (up to 5).
 */
router.get('/recents', verifyToken, async (req, res) => {
  const userId = req.user.id;

  try {
    const { data: rows, error } = await supabaseAdmin
      .from('UserRecentLocation')
      .select('*')
      .eq('user_id', userId)
      .order('used_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(5);

    if (error) throw error;

    res.json({ recentLocations: (rows || []).map(formatRecent) });
  } catch (err) {
    logger.error('GET /api/location/recents error', { error: err.message, userId });
    res.status(503).json({ error: 'Could not load recent locations right now. Please try again.', code: 'LOCATION_UNAVAILABLE' });
  }
});

/**
 * DELETE /api/location/recents/:id
 * Remove a specific recent location.
 */
router.delete('/recents/:id', verifyToken, async (req, res) => {
  const userId = req.user.id;
  const { id } = req.params;
  if (Joi.string().uuid().validate(id).error) {
    return res.status(400).json({ error: 'Invalid recent location id' });
  }

  try {
    const { error } = await supabaseAdmin
      .from('UserRecentLocation')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) throw error;

    res.json({ message: 'Recent location removed' });
  } catch (err) {
    logger.error('DELETE /api/location/recents error', { error: err.message, userId });
    res.status(503).json({ error: 'Could not remove this recent location right now. Please try again.', code: 'LOCATION_UNAVAILABLE' });
  }
});

/**
 * GET /api/location/resolve
 * Resolve the default VL using the fallback chain.
 * Used on cold start when no cached VL exists on the client.
 *
 * Fallback order:
 *   1. Pinned VL
 *   2. Last VL updated within 24h
 *   3. User's primary home location
 *   4. Newest saved place, then older valid viewing location
 *   5. null (client shows "Set location")
 */
router.get('/resolve', verifyToken, async (req, res) => {
  const userId = req.user.id;

  try {
    // The home locations (step 2) are read alongside the viewing location: one round trip instead of two when the
    // viewing location is stale. They count only when step 2 is reached (the catch only marks an unused read handled).
    const homesRead = Promise.resolve(supabaseAdmin.rpc('get_user_home_locations', { p_user_id: userId }));
    homesRead.catch(() => {});

    // 1. Check for existing VL
    const { data: vlRow, error: locationError } = await supabaseAdmin
      .from('UserViewingLocation')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();
    if (locationError) throw locationError;

    const validPoint = (row) => row && Number.isFinite(row.latitude) && Number.isFinite(row.longitude)
      && Math.abs(row.latitude) <= 90 && Math.abs(row.longitude) <= 180;
    if (validPoint(vlRow)) {
      // 1a. If pinned, always use it
      if (vlRow.is_pinned) {
        return res.json({ viewingLocation: formatVL(vlRow) });
      }

      // 1b. If updated within 24 hours, use it
      const updatedAt = new Date(vlRow.updated_at);
      const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      if (updatedAt > twentyFourHoursAgo) {
        return res.json({ viewingLocation: formatVL(vlRow) });
      }
    }

    // 2. Try user's primary home
    const { data: homeRows, error: homeError } = await homesRead;
    if (homeError) throw homeError;

    if (homeRows && homeRows.length > 0) {
      const home = homeRows.find(validPoint); // primary first, skipping missing points
      if (home) {
        return res.json({
          viewingLocation: {
            label: [home.city, home.state].filter(Boolean).join(', ') || home.home_name,
            type: 'home',
            latitude: home.latitude,
            longitude: home.longitude,
            radiusMiles: 100,
            isPinned: false,
            sourceId: home.home_id,
            city: home.city || null,
            state: home.state || null,
            zipcode: null,
            updatedAt: null,
          },
        });
      }
    }

    // Without a home, an area they chose (typed, a recent one, a business, a home) holds until they choose another: no saved
    // address takes its place after a day. A point the device gave ("Use my location", type gps) is their choice for the day
    // above; after that it comes behind a saved address, in the last step.
    if (!homeRows?.length && vlRow?.type !== 'gps' && validPoint(vlRow)) return res.json({ viewingLocation: formatVL(vlRow) });

    // A private saved address is a valid fallback; a profile city label without
    // coordinates is not a map center. Keep the established selected/home order.
    const { data: places, error: placesError } = await supabaseAdmin.from('SavedPlace')
      .select('id, label, latitude, longitude, city, state')
      .eq('user_id', userId).order('created_at', { ascending: false }).order('id', { ascending: false });
    if (placesError) throw placesError;
    const saved = (places || []).find(validPoint);
    if (saved) {
      return res.json({ viewingLocation: {
        label: saved.label, type: 'searched', latitude: saved.latitude, longitude: saved.longitude,
        radiusMiles: 100, isPinned: false, sourceId: saved.id,
        city: saved.city || null, state: saved.state || null, zipcode: null, updatedAt: null,
      } });
    }
    if (validPoint(vlRow)) return res.json({ viewingLocation: formatVL(vlRow) });

    // 4. No location resolvable
    res.json({ viewingLocation: null });
  } catch (err) {
    logger.error('GET /api/location/resolve error', { error: err.message, userId });
    res.status(503).json({ error: 'Could not load your location right now. Please try again.', code: 'LOCATION_UNAVAILABLE' });
  }
});

module.exports = router;
