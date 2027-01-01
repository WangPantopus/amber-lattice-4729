/**
 * Business Discovery Routes
 *
 * Neighbor trust signals, combined trust scores, and discovery search.
 * Mount at: app.use('/api/businesses', require('./routes/businessDiscovery'));
 *
 * IMPORTANT: This router MUST be mounted BEFORE the main businesses.js router
 * so that the static /search route is not captured by /:businessId.
 *
 * Endpoints:
 *   GET  /search                          — Discovery search with composite ranking
 *   GET  /:businessId/neighbor-count      — Neighbor trust count (personalized)
 *   GET  /:businessId/combined-trust      — Combined trust score (transactions + endorsements)
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const businessGroups = require('../services/businessCatalog/groups');
const { businessMapOn } = require('../services/businessMap/on');
const storefrontItems = require('../services/storefrontItems');
const publicSearch = require('../services/businessDiscovery/publicSearch');
const logger = require('../utils/logger');
const verificationAge = require('../utils/verificationAge');
const parsePostGISPoint = require('../utils/parsePostGISPoint');
const saleOrigin = require('../services/businessCommerce/saleOrigin');
const { VERIFICATION_MULTIPLIERS, PANTOPUS_VERIFIED_STATUSES, HIDDEN_ADDRESS_TYPES } = require('../utils/businessConstants');
const { checkBusinessPermission, getActiveMembership } = require('../utils/businessPermissions');
const { getSeatForUser } = require('../utils/seatPermissions');
const { resolveHomeRole, NON_RESIDENT_ROLES, notEndedYet } = require('../utils/homeAccessPolicy');

// How the apps say that somebody came from one of these answers: the search and the map show each other's shops (saleOrigin.js).
const SHOWN_IN = ['search', 'business_map'];
const {
  isNewBusiness,
  NEW_BUSINESS_GIG_THRESHOLD,
  NEW_BUSINESS_MAX_AGE_DAYS,
  NEW_BUSINESS_PHANTOM_COUNT,
  MILES_TO_METERS,
  NEIGHBOR_LOG_CAP,
} = require('../utils/discoveryScoring');


// ============ CONSTANTS ============

const DEFAULT_RADIUS_MILES = 1;
const MAX_RADIUS_MILES = 5;
const SEARCH_DEFAULT_RADIUS_MILES = 5;
const SEARCH_MAX_RADIUS_MILES = 25;
const RURAL_FALLBACK_MILES = 3;

// k-Anonymity thresholds
const DEFAULT_K_THRESHOLD = 3;
const HIGH_DENSITY_K_THRESHOLD = 2;
const SENSITIVE_K_THRESHOLD = 5;
const HIGH_DENSITY_HOME_FLOOR = 50;

// Sensitive categories: raised privacy threshold
const SENSITIVE_CATEGORIES = new Set([
  'mental_health', 'medical', 'addiction_support', 'legal',
]);

function sensitiveCategoryOf(categories) {
  return Array.isArray(categories) ? (categories.find((c) => SENSITIVE_CATEGORIES.has(c)) || null) : null;
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;


// ============ HELPERS ============

/**
 * Resolve the authenticated user's primary home ID from HomeOccupancy or verified HomeOwner / legacy owner_id.
 */
/**
 * Resolve the home a proximity query is centred on.
 *
 * PRV-16: `viewer_home_id` was taken from the query string with no ownership
 * check and used directly as the centre of radius queries, so any caller could
 * run attacker-chosen-radius proximity searches centred on anyone's home —
 * enough to binary-search a target's location. A supplied id is now honoured
 * only when the caller actually lives there (it exists so a user with several
 * homes can pick one); otherwise we fall back to their own resolved home.
 */
async function resolveRequestedViewerHomeId(userId, requestedHomeId) {
  if (requestedHomeId) {
    const { data: occ } = await supabaseAdmin
      .from('HomeOccupancy')
      .select('home_id')
      .eq('user_id', userId)
      .eq('home_id', requestedHomeId)
      .eq('is_active', true).or(notEndedYet())
      .limit(1)
      .maybeSingle();

    if (occ?.home_id) return occ.home_id;
  }

  return resolveViewerHomeId(userId);
}

async function resolveViewerHomeId(userId) {
  // Where the person lives or manages, oldest first, in one read: one per kind of role, one after another, was up to five
  // before a search began.
  const { data: occupancies } = await supabaseAdmin
    .from('HomeOccupancy')
    .select('home_id, role_base')
    .eq('user_id', userId)
    .in('role_base', ['owner', 'admin', 'lease_resident', 'member', 'manager'])
    .eq('is_active', true).or(notEndedYet())
    .order('created_at', { ascending: true })
    .limit(200);
  const homeAs = (roles) => (occupancies || []).find((row) => row.home_id && roles.includes(row.role_base))?.home_id;

  // 1. Owner/admin residence (highest priority), 2. resident (tenant, household member)
  const residence = homeAs(['owner', 'admin']) || homeAs(['lease_resident', 'member']);
  if (residence) return residence;

  const [{ data: ownerRow }, { data: owned }] = await Promise.all([
    // 3. Verified owner (no occupancy row yet)
    supabaseAdmin
      .from('HomeOwner')
      .select('home_id')
      .eq('subject_id', userId)
      .eq('owner_status', 'verified')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
    // 5. Legacy fallback: Home where user is owner_id
    supabaseAdmin
      .from('Home')
      .select('id')
      .eq('owner_id', userId)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);
  // 4. Manager (managed property — lower priority than residence)
  return ownerRow?.home_id || homeAs(['manager']) || owned?.id || null;
}

/**
 * Resolve viewer home location (lat/lon) from home_id.
 *
 * Home has no latitude/longitude columns: asking for them failed the whole read,
 * so a search without lat/lon (the phone apps send none) answered "Location
 * required" for everyone. The geography comes back as WKB hex; a home without
 * one may still have its map center.
 */
async function resolveHomeLocation(homeId) {
  const { data } = await supabaseAdmin
    .from('Home')
    .select('id, parent_home_id, location, map_center_lat, map_center_lng')
    .eq('id', homeId)
    .maybeSingle();

  if (!data) return null;

  const point = parsePostGISPoint(data.location);
  let lat = point?.latitude ?? null;
  let lon = point?.longitude ?? null;
  if ((lat == null || lon == null) && data.map_center_lat != null && data.map_center_lng != null) {
    lat = Number(data.map_center_lat);
    lon = Number(data.map_center_lng);
  }

  return { lat, lon, parent_home_id: data.parent_home_id };
}

/**
 * Fetch viewer home metadata needed for k-anonymity logic.
 */
async function getViewerHome(homeId) {
  const { data } = await supabaseAdmin
    .from('Home')
    .select('id, parent_home_id, location')
    .eq('id', homeId)
    .maybeSingle();

  return data || null;
}

/**
 * Returns the business's profile categories when visible to this caller (a published business account, or one whose
 * team the caller belongs to — as GET /api/businesses/:businessId treats an unpublished business), else null. Throws
 * when a read fails.
 */
async function visibleBusiness(businessUserId, userId) {
  const [{ data: businessUser, error: userErr }, { data: profile, error: profileErr }] = await Promise.all([
    supabaseAdmin
      .from('User')
      .select('id, account_type')
      .eq('id', businessUserId)
      .eq('account_type', 'business')
      .maybeSingle(),
    supabaseAdmin
      .from('BusinessProfile')
      .select('is_published, categories')
      .eq('business_user_id', businessUserId)
      .maybeSingle(),
  ]);
  if (userErr || profileErr) throw userErr || profileErr;
  if (!businessUser) return null;
  if (profile?.is_published === true) {
    return { categories: Array.isArray(profile.categories) ? profile.categories : [] };
  }
  const team = await checkBusinessPermission(businessUserId, userId, null, { throwOnError: true });
  return team.hasAccess ? { categories: Array.isArray(profile?.categories) ? profile.categories : [] } : null;
}

/**
 * Determine if a business is "New on Pantopus" based on completed gigs and age.
 * Used for individual lookups. For search results, use inline fields from SQL.
 */
async function getNewBusinessStatus(businessUserId) {
  const { count: completedGigs, error: countErr } = await supabaseAdmin
    .from('Gig')
    .select('id', { count: 'exact', head: true })
    .eq('accepted_by', businessUserId)
    .eq('status', 'completed');

  if (countErr) {
    logger.warn('Error counting completed gigs for new-business check', { error: countErr.message });
  }

  const gigCount = completedGigs || 0;

  const { data: profile } = await supabaseAdmin
    .from('BusinessProfile')
    .select('created_at')
    .eq('business_user_id', businessUserId)
    .maybeSingle();

  const profileCreatedAt = profile?.created_at ? new Date(profile.created_at) : null;
  const daysSinceCreation = profileCreatedAt
    ? (Date.now() - profileCreatedAt.getTime()) / (1000 * 60 * 60 * 24)
    : Infinity;

  const isNew = gigCount < NEW_BUSINESS_GIG_THRESHOLD
    && daysSinceCreation <= NEW_BUSINESS_MAX_AGE_DAYS;

  return { is_new_business: isNew, completed_gigs: gigCount, profile_created_at: profileCreatedAt };
}

/**
 * Calculate the k-anonymity threshold.
 */
function calculateKThreshold(homeDensity, category) {
  if (category && SENSITIVE_CATEGORIES.has(category)) return SENSITIVE_K_THRESHOLD;
  if (homeDensity >= HIGH_DENSITY_HOME_FLOOR) return HIGH_DENSITY_K_THRESHOLD;
  return DEFAULT_K_THRESHOLD;
}

/**
 * Generate a human-readable label for the neighbor count.
 */
function buildCountLabel(count, radiusMiles, isBuildingLevel) {
  if (isBuildingLevel) {
    return `${count} unit${count !== 1 ? 's' : ''} in your building hired them`;
  }
  let distanceLabel;
  if (radiusMiles <= 0.5) distanceLabel = 'within 0.5 miles';
  else if (radiusMiles <= 1) distanceLabel = 'within 1 mile';
  else if (radiusMiles <= 2) distanceLabel = 'within 2 miles';
  else if (radiusMiles <= 3) distanceLabel = 'within 3 miles';
  else distanceLabel = `within ${radiusMiles} miles`;
  return `${count} home${count !== 1 ? 's' : ''} ${distanceLabel} hired them`;
}

/**
 * Format a search result row into the API response shape. A nearby count below kThreshold reads 0, as
 * neighbor-count shows none below its threshold.
 */
function formatSearchResult(row, kThreshold) {
  const count = parseInt(row.neighbor_count, 10) || 0;
  const nc = count >= kThreshold ? count : 0;
  const isNew = isNewBusiness(row.completed_gigs, row.profile_created_at);
  const distMiles = Math.round(((parseInt(row.distance_meters, 10) || 0) / MILES_TO_METERS) * 10) / 10;

  return {
    business_user_id: row.business_user_id,
    username: row.username,
    name: row.name,
    profile_picture_url: row.profile_picture_url,
    categories: row.categories || [],
    description: row.description,
    business_type: row.business_type,
    logo_file_id: row.logo_file_id,
    // Trust row
    average_rating: parseFloat(row.average_rating) || null,
    review_count: parseInt(row.review_count, 10) || 0,
    distance_miles: distMiles,
    distance_meters: parseInt(row.distance_meters, 10) || 0,
    neighbor_count: nc,
    endorsement_count: 0, // stub until Phase 7
    is_new_business: isNew,
    // Hours
    is_open_now: row.is_open_now,
    // Location
    city: row.primary_city,
    state: row.primary_state,
    // Response time
    avg_response_minutes: row.avg_response_minutes || null,
    // Meta
    profile_completeness: parseInt(row.profile_completeness, 10) || 0,
    accepts_gigs: row.accepts_gigs || false,
    // Verification
    verification_status: row.verification_status || 'unverified',
    verification_badge: row.verification_status === 'government_verified'
      ? 'gov_verified'
      : (row.verification_status === 'document_verified' ? 'verified' : null),
    // Founding
    founding_badge: row.founding_badge || false,
  };
}


// ============ ROUTES ============
// IMPORTANT: Static routes MUST come before param routes.

/**
 * GET /map
 *
 * Returns business markers for a map viewport (bounding box query).
 * Lightweight — returns pin data only, no composite scoring.
 * Pin tier derived from completed_gigs: small (0), medium (1-9), large (10+).
 *
 * Query params:
 *   south, west, north, east — bounding box (required)
 *   categories               — comma-separated filter; any one matches, however
 *                              either side is spelled (SQL business_category_key)
 *   open_now                 — boolean
 *   limit                    — max results (default 500)
 *   q                        — optional (2–80 chars): each marker then says which of its
 *                              items match (matched_items, at most 3)
 */
// With listings=1 the caller is read (optional sign-in) to check the business_map switch; without it nothing about
// the caller is read and the answer is today's.
const readCallerForListings = (req, res, next) => (req.query.listings === '1' ? optionalAuth(req, res, next) : next());

router.get('/map', readCallerForListings, async (req, res) => {
  const startTime = process.hrtime.bigint();
  try {
    const south = parseFloat(req.query.south);
    const west = parseFloat(req.query.west);
    const north = parseFloat(req.query.north);
    const east = parseFloat(req.query.east);

    if ([south, west, north, east].some(v => isNaN(v))) {
      return res.status(400).json({ error: 'south, west, north, east bounds are required' });
    }

    const boundsArea = Math.abs((north - south) * (east - west));
    const zoomLevel = req.query.zoom ? parseFloat(req.query.zoom) : null;
    logger.info('viewport_request', {
      endpoint: '/api/businesses/map',
      bounds_area_sq_deg: Math.round(boundsArea * 10000) / 10000,
      zoom_level: zoomLevel,
    });

    const categories = req.query.categories
      ? req.query.categories.split(',').map(c => c.trim()).filter(Boolean)
      : null;
    const openNow = req.query.open_now === 'true';
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 500, 1), 1000);

    // The business map (switch business_map, CONTRACT.md §5): catalog listings beside the markers, read at the same
    // time as them.
    const listingsOn = req.query.listings === '1' && await businessMapOn(req.user);
    const mapGroups = listingsOn ? businessGroups.parseGroups(req.query.groups) : null;
    const listingsPart = listingsOn ? (() => {
      const businessMap = require('../services/businessMap/reads');
      const view = require('../services/businessCatalog').viewOf({ south, west, north, east });
      if (!view) return Promise.resolve(null);
      return businessMap.listingsForMap({
        view,
        zoom: req.query.zoom,
        groups: mapGroups,
        openNow,
        onPantopus: req.query.on_pantopus === 'true',
        verified: req.query.verified === 'true',
      });
    })().catch((err) => {
      logger.warn('business_map.listings_failed', { error: err.message });
      return undefined; // not read: not the same as none
    }) : null;

    // The map's Verified chip keeps only businesses Pantopus verified. The read that takes every parameter
    // (20261210051500) decides it before its limit, so a busy view doesn't lose the ones past the cut.
    const verifiedChip = listingsOn && req.query.verified === 'true';
    let { data: rows, error: rpcErr } = await supabaseAdmin.rpc(
      'find_businesses_in_bounds',
      {
        p_south: south,
        p_west: west,
        p_north: north,
        p_east: east,
        p_categories: categories,
        p_open_now_only: openNow,
        p_limit: limit,
        ...(verifiedChip ? { p_verified_only: true } : {}),
      },
    );

    if (rpcErr) {
      logger.error('find_businesses_in_bounds error', { error: rpcErr.message });
      if (!listingsOn) return res.status(500).json({ error: 'Map query failed' });
      // The listings are on this server's own disk: they are shown without the businesses on Pantopus, and asked for again.
      rows = [];
    }
    let markersUnread = Boolean(rpcErr);

    // Which of the returned businesses Pantopus verified (a reviewed document or a registry check). An address
    // that was accepted says nothing about the business, and self_attested is the owner's own word.
    const businessIds = (rows || []).map(r => r.business_user_id);
    let verifiedSet = new Set();
    let homeBasedSet = new Set();
    let outsideDates = new Set();
    if (businessIds.length > 0) {
      const { readByIds } = require('../services/businessMoney/shared');
      let verifiedRows;
      try {
        // And which keep their address private (nobody comes to them): their point is near them, not at them, so the apps
        // give no directions to it.
        let homeRows;
        [verifiedRows, homeRows] = await Promise.all([
          readByIds(businessIds, (ids) => supabaseAdmin.from('BusinessProfile')
            .select('business_user_id, verification_status, business_type, active_from, active_until').in('business_user_id', ids)),
          listingsOn ? readByIds(businessIds, (ids) => supabaseAdmin.from('BusinessLocation')
            .select('business_user_id').eq('is_active', true).eq('is_primary', true).in('location_type', [...HIDDEN_ADDRESS_TYPES])
            .not('show_exact_location', 'is', true).in('business_user_id', ids)) : [],
        ]);
        homeBasedSet = new Set(homeRows.map(r => r.business_user_id));
      } catch (err) {
        // Unread, nobody is said to be unverified: the map goes without them, or fails when they are all it has.
        logger.error('business map verification read error', { error: err.message });
        if (!listingsOn) return res.status(500).json({ error: 'Map query failed' });
        rows = [];
        verifiedRows = [];
        markersUnread = true;
      }
      verifiedSet = new Set(verifiedRows
        .filter(r => PANTOPUS_VERIFIED_STATUSES.has(r.verification_status))
        .map(r => r.business_user_id));
      const now = new Date();
      outsideDates = new Set(verifiedRows.filter(r => !publicSearch.insideActiveWindow(r, now)).map(r => r.business_user_id));
    }

    // Compute pin tier and verified flag for each marker (a pop-up outside its dates has none)
    let markers = (rows || []).filter(row => !outsideDates.has(row.business_user_id)).map(row => {
      const gigs = parseInt(row.completed_gigs, 10) || 0;
      let pinTier = 'small';
      if (gigs >= 10) pinTier = 'large';
      else if (gigs >= 1) pinTier = 'medium';

      return {
        business_user_id: row.business_user_id,
        username: row.username,
        name: row.name,
        profile_picture_url: row.profile_picture_url,
        latitude: row.latitude,
        longitude: row.longitude,
        categories: row.categories || [],
        business_type: row.business_type,
        average_rating: parseFloat(row.average_rating) || null,
        review_count: parseInt(row.review_count, 10) || 0,
        completed_gigs: gigs,
        is_open_now: row.is_open_now,
        is_new_business: row.is_new_business || false,
        pin_tier: pinTier, // small | medium | large
        verified: verifiedSet.has(row.business_user_id),
      };
    });

    // The business map: each marker says the catalog listing it claimed and its group, and takes the map's chips.
    let listings = null;
    if (listingsOn) {
      const exclusions = require('../services/businessMap/exclusions');
      const ex = await exclusions.current().catch(() => null);
      markers = markers
        .map(marker => ({
          ...marker,
          listing_id: ex?.byBusiness.get(marker.business_user_id) || null,
          is_home_based: homeBasedSet.has(marker.business_user_id),
          group: businessGroups.groupOf(marker.categories) || 'other',
        }))
        .filter(marker => (!mapGroups || mapGroups.includes(marker.group))
          && (req.query.verified !== 'true' || marker.verified));
      // Their live Business Moments, as this viewer may see them (one batched read; CONTRACT §5), beside the listings.
      // And for each that takes orders the server's word that it showed it to them (saleOrigin).
      const marksPart = saleOrigin.marksOf(markers.map((marker) => marker.business_user_id), { channels: SHOWN_IN, userId: req.user?.id });
      let marks;
      [markers, listings, marks] = await Promise.all([
        require('../services/businessMap/live').withLiveMoments(markers, req.user?.id),
        listingsPart,
        marksPart,
      ]);
      if (marks.size) markers = markers.map((marker) => (marks.has(marker.business_user_id) ? { ...marker, origin_marks: marks.get(marker.business_user_id) } : marker));
      // A business on Pantopus and its listing nobody claimed are one, as in the search.
      if (markers.length && listings?.listings?.length) {
        const pins = require('../services/businessMap/closest').pinsBeside(listings.listings, markers);
        listings = { ...listings, listings: pins, listings_total: listings.listings_total - (listings.listings.length - pins.length) };
      }

      // Read-time OSM storefront fallback (Step 3; strict ODbL isolation, 100 ms fail-open):
      // fills missing commercial storefronts in non-truncated pin viewports at zoom >= 13.
      const onPantopusChip = req.query.on_pantopus === 'true';
      const verifiedFilter = req.query.verified === 'true';
      if (listings && listings.listings_mode === 'pins' && !listings.listings_truncated
        && !onPantopusChip && !verifiedFilter) {
        const businessMap = require('../services/businessMap/map');
        const osmFallback = require('../services/businessMap/osmFallback');
        const view = require('../services/businessCatalog').viewOf({ south, west, north, east });
        const maxAdd = businessMap.MAX_PINS - listings.listings.length;
        if (view && maxAdd > 0 && businessMap.zoomOf(view, req.query.zoom) >= businessMap.PINS_ZOOM) {
          const { pins: osmPins, pending } = await osmFallback.fallbackPinsForMap({
            view,
            groups: mapGroups,
            openNow,
            markers,
            ex,
            maxAdd,
          });
          if (osmPins.length) {
            listings = {
              ...listings,
              listings: [...listings.listings, ...osmPins],
              listings_total: (listings.listings_total || 0) + osmPins.length,
            };
          }
          // The first look at a place: some of its shops are still being read. The apps ask again in a moment.
          if (pending) listings = { ...listings, listings_pending: true };
        }
      }
    }

    // Nothing to show only because something couldn't be read: the apps offer to try again, not an empty area.
    if (listingsOn && markers.length === 0 && (listings === undefined || (markersUnread && !listings?.listings_total))) {
      return res.status(503).json({ error: "We couldn't load the businesses here. Please try again.", code: 'LISTINGS_UNAVAILABLE' });
    }

    // With q (Wave D): what each business in view sells that matches it. Without q the markers are today's.
    const itemText = storefrontItems.searchText(req.query.q);
    if (itemText && markers.length > 0) {
      try {
        const matched = await storefrontItems.matchedItemsFor(markers.map(marker => marker.business_user_id), itemText);
        markers = markers.map(marker => ({ ...marker, matched_items: matched.get(String(marker.business_user_id)) || [] }));
      } catch (itemErr) {
        logger.warn('business map: item match failed (non-critical)', { error: itemErr.message });
      }
    }

    // When viewport is empty, find the nearest activity center
    let nearest_activity_center = null;
    if (markers.length === 0) {
      const centerLat = (south + north) / 2;
      const centerLon = (west + east) / 2;
      const { data: nearestRows } = await supabaseAdmin.rpc('find_nearest_activity_center', {
        p_center_lat: centerLat,
        p_center_lon: centerLon,
        p_content_type: 'business',
      });
      if (nearestRows && nearestRows.length > 0) {
        nearest_activity_center = {
          latitude: nearestRows[0].latitude,
          longitude: nearestRows[0].longitude,
        };
      }
    }

    const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
    logger.info('viewport_response', {
      endpoint: '/api/businesses/map',
      status: 200,
      result_count: markers.length,
      response_time_ms: Math.round(elapsed * 100) / 100,
      bounds_area_sq_deg: Math.round(boundsArea * 10000) / 10000,
      zoom_level: zoomLevel,
    });

    if (listingsOn) {
      const businessMap = require('../services/businessMap/map');
      // Half of it couldn't be read: the apps ask again in a moment, as they do for shops still being read, and nobody keeps it.
      const halfRead = markersUnread || listings === undefined;
      res.set('Cache-Control', halfRead || listings?.listings_pending ? 'no-store' : 'private, max-age=30, stale-while-revalidate=120');
      return res.json({
        markers, count: markers.length, nearest_activity_center,
        ...(listings || {
          listings_mode: 'pins', listings: [], cells: [], listings_total: 0, listings_truncated: false,
          release: null, attribution: businessMap.ATTRIBUTION,
        }),
        ...(halfRead ? { listings_pending: true } : {}),
      });
    }
    res.json({ markers, count: markers.length, nearest_activity_center });
  } catch (err) {
    const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
    logger.error('Map endpoint error', {
      error: err.message,
      stack: err.stack,
      response_time_ms: Math.round(elapsed * 100) / 100,
    });
    res.status(500).json({ error: 'Map query failed' });
  }
});


const suggestLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || req.ip,
  message: { error: 'Too many suggestions requested. Wait a moment and try again.', code: 'rate_limited' },
});

/**
 * GET /suggest
 *
 * Fast unified typeahead for businesses (Pantopus + national catalog + OSM fallback),
 * categories, and optional street addresses/places (`include_addresses=1`).
 */
router.get('/suggest', verifyToken, suggestLimiter, async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (q.length < 2) {
      return res.json({ query: q, suggestions: [] });
    }

    const catalogOn = await businessMapOn(req.user);
    const mapGroups = businessGroups.parseGroups(req.query.groups);
    const view = require('../services/businessCatalog').viewOf({
      south: req.query.south, west: req.query.west, north: req.query.north, east: req.query.east,
    });

    let centerLat = parseFloat(req.query.lat) || parseFloat(req.query.latitude) || null;
    let centerLon = parseFloat(req.query.lng) || parseFloat(req.query.lon) || parseFloat(req.query.longitude) || null;
    if ((centerLat == null || centerLon == null) && view) {
      centerLat = (view.south + view.north) / 2;
      centerLon = (view.west + view.east) / 2;
    }
    if (centerLat == null || centerLon == null) {
      const homeId = await resolveViewerHomeId(req.user.id);
      if (homeId) {
        const homeLoc = await resolveHomeLocation(homeId);
        if (homeLoc?.lat != null && homeLoc?.lon != null) {
          centerLat = homeLoc.lat;
          centerLon = homeLoc.lon;
        }
      }
    }

    const center = Number.isFinite(centerLat) && Number.isFinite(centerLon)
      ? { lat: centerLat, lng: centerLon }
      : null;

    const { suggest } = require('../services/businessMap/suggest');
    const answer = await suggest({
      q,
      center,
      view,
      groups: mapGroups,
      openNow: req.query.open_now === 'true',
      onPantopus: req.query.on_pantopus === 'true',
      verified: req.query.verified === 'true',
      includeAddresses: req.query.include_addresses === '1' || req.query.include_addresses === 'true',
      catalogOn,
      limit: req.query.limit,
    });

    const named = (answer.suggestions || []).map((one) => one.business_user_id).filter(Boolean);
    const marks = await saleOrigin.marksOf(named, { channels: SHOWN_IN, userId: req.user.id });
    // On a copy: the answer itself may be kept for others.
    const suggestions = marks.size ? answer.suggestions.map((one) => (marks.has(one.business_user_id) ? { ...one, origin_marks: marks.get(one.business_user_id) } : one)) : answer.suggestions;

    res.set('Cache-Control', 'private, max-age=15');
    return res.json({ ...answer, suggestions });
  } catch (err) {
    logger.error('Business suggest error', { error: err.message });
    return res.status(500).json({ error: 'Suggest failed' });
  }
});

/** `expanded_near` for a headquarters, whose town has its state. */
function nearOf({ city, lat, lng }) {
  const [town, state] = String(city || '').split(', ');
  return { city: town || null, state: state || null, lat, lng };
}

/** The headquarters of a well-known company called this, and other places of its name; none when it is no such company. */
async function wellKnown(user, words, limit) {
  if (words.length < 2 || !await businessMapOn(user)) return [];
  try {
    const { ledByHeadquarters, listingsFor } = require('../services/businessMap/suggest');
    if (!(await ledByHeadquarters([], { q: words, limit })).length) return [];
    return await listingsFor({ q: words, limit });
  } catch (err) {
    logger.warn('business_map.search_known_failed', { error: err.message });
    return [];
  }
}

/**
 * GET /search
 *
 * Discovery search for businesses with composite ranking.
 *
 * Query params:
 *   q                      — text search (name, username, description, categories)
 *   lat / longitude        — center point (required if no home)
 *   lon / latitude         — center point
 *   radius_miles           — search radius (default 5, max 25)
 *   categories             — comma-separated category filter; any one matches, however
 *                            either side is spelled (SQL business_category_key)
 *   sort                   — Trust Lens: relevance | distance | rating | fastest_response
 *   rating_min             — minimum average rating (1-5)
 *   open_now               — boolean, filter to currently open businesses
 *   worked_nearby          — boolean, only businesses with verified local work
 *   accepts_gigs           — boolean, only businesses that accept gig requests
 *   new_on_pantopus        — boolean, only new businesses
 *   page                   — page number (1-based, default 1)
 *   page_size              — results per page (default 20, max 50)
 */
router.get('/search', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const queryWords = require('../services/businessMap/searchWords').typedText(req.query.q);

    // 1. Parse params
    let radiusMiles = parseFloat(req.query.radius_miles) || SEARCH_DEFAULT_RADIUS_MILES;
    radiusMiles = Math.min(Math.max(radiusMiles, 0.5), SEARCH_MAX_RADIUS_MILES);
    const radiusMeters = Math.round(radiusMiles * MILES_TO_METERS);

    const sort = req.query.sort || 'relevance';
    const ratingMin = req.query.rating_min ? parseFloat(req.query.rating_min) : null;
    const openNow = req.query.open_now === 'true';
    const workedNearby = req.query.worked_nearby === 'true';
    const acceptsGigs = req.query.accepts_gigs === 'true';
    const newOnly = req.query.new_on_pantopus === 'true';

    const categories = req.query.categories
      ? req.query.categories.split(',').map(c => c.trim()).filter(Boolean)
      : null;

    const entityTypes = req.query.entity_type
      ? req.query.entity_type.split(',').map(t => t.trim()).filter(Boolean)
      : null;

    const foundingOnly = req.query.founding_only === 'true';
    const verifiedOnly = req.query.verified_only === 'true';
    // Read when answering: a box changes the radius.
    const filtersActive = () => ({
      categories: categories || [],
      radius_miles: radiusMiles,
      open_now: openNow,
      worked_nearby: workedNearby,
      accepts_gigs: acceptsGigs,
      new_on_pantopus: newOnly,
      verified_only: verifiedOnly,
      rating_min: ratingMin,
      entity_type: entityTypes || [],
      founding_only: foundingOnly,
    });

    // Nearby counts in results follow neighbor-count's k-anonymity threshold for the category asked about OR any
    // sensitive category the business itself belongs to. The search has no home density for the area, so the default
    // threshold applies, never the lower one for dense areas.
    const querySensitiveCategory = sensitiveCategoryOf(categories);
    const searchKThresholdFor = (row) => calculateKThreshold(0, querySensitiveCategory || sensitiveCategoryOf(row?.categories));

    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(req.query.page_size, 10) || DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);

    // The business map (switch business_map, CONTRACT.md §7): catalog listings beside the results, `groups`, and a box
    // (south, west, north, east) as another way to say where. Off, none of these is read.
    const listingsOn = req.query.listings === '1' && await businessMapOn(req.user);
    const mapGroups = listingsOn ? businessGroups.parseGroups(req.query.groups) : null;
    const box = listingsOn
      ? require('../services/businessCatalog').viewOf({
        south: req.query.south, west: req.query.west, north: req.query.north, east: req.query.east,
      })
      : null;

    // 2. Resolve center point and viewer home
    let viewerHomeId = await resolveViewerHomeId(userId);
    let centerLat = parseFloat(req.query.lat) || parseFloat(req.query.latitude) || null;
    let centerLon = parseFloat(req.query.lon) || parseFloat(req.query.longitude) || parseFloat(req.query.lng) || null;
    if (box && (centerLat == null || centerLon == null)) {
      centerLat = (box.south + box.north) / 2;
      centerLon = (box.west + box.east) / 2;
      // The box's corner from its middle, as the radius the businesses are found in.
      const halfDiagonalMiles = Math.hypot((box.north - box.south) * 69 / 2,
        (box.east - box.west) * 69 * Math.cos(centerLat * Math.PI / 180) / 2);
      radiusMiles = Math.min(Math.max(halfDiagonalMiles, 0.5), SEARCH_MAX_RADIUS_MILES);
    } else if (box && !req.query.radius_miles) {
      // Around a point in it: as far as its farthest side, so a business there and its unclaimed listing are told as one.
      const reach = Math.max((box.north - centerLat) * 69, (centerLat - box.south) * 69,
        (box.east - centerLon) * 69 * Math.cos(centerLat * Math.PI / 180), (centerLon - box.west) * 69 * Math.cos(centerLat * Math.PI / 180));
      radiusMiles = Math.min(Math.max(reach, radiusMiles), SEARCH_MAX_RADIUS_MILES);
    }

    // If no explicit center, resolve from viewer's home
    if (centerLat == null || centerLon == null) {
      if (viewerHomeId) {
        const homeLocation = await resolveHomeLocation(viewerHomeId);
        if (homeLocation?.lat && homeLocation?.lon) {
          centerLat = homeLocation.lat;
          centerLon = homeLocation.lon;
        }
      }
    }

    if (centerLat == null || centerLon == null) {
      // "google" can be answered without a place, "pizza" can't: then the apps ask where to look.
      const known = page === 1 && !categories && !mapGroups && await wellKnown(req.user, queryWords, pageSize);
      if (known?.length) {
        return res.json({
          results: [],
          pagination: { page: 1, page_size: pageSize, total_count: 0, total_pages: 0, has_more: false },
          sort,
          sort_label: 'Best match',
          filters_active: filtersActive(),
          banner: null,
          // Not "nearby": nobody knows near what.
          ...(listingsOn ? {
            expanded_search: true, expanded_near: nearOf(known[0]),
            listings: known, listings_total: known.length, listings_page: 1, listings_has_more: false,
          } : {}),
        });
      }
      return res.status(400).json({
        error: 'Location required. Provide lat/lon or set up your home address.',
      });
    }

    // 3. The candidates near the centre that what was typed finds, by their own text or by an item they sell (Wave D):
    // the read this route shares with the public MCP server (services/businessDiscovery/publicSearch.js).
    const found = await publicSearch.findCandidates({
      lat: centerLat,
      lon: centerLon,
      radiusMeters: box ? Math.round(radiusMiles * MILES_TO_METERS) : radiusMeters,
      box,
      viewerHomeId,
      categories,
      ratingMin,
      // A Verified filter keeps few of them, so it reads as many of the nearest as one read answers.
      candidateLimit: req.query.verified_only === 'true' || (listingsOn && req.query.verified === 'true') ? 1000 : 200,
      entityTypes,
      q: queryWords,
    });
    let matchedItems = found.matchedItems;

    // 4. Apply JS-side filters
    // The map's Verified chip: the same tick its markers carry (Pantopus verified the business).
    const verifiedChip = listingsOn && req.query.verified === 'true';
    const now = new Date();
    const keep = (r) => (!openNow || r.is_open_now === true)
      && (!workedNearby || (parseInt(r.neighbor_count, 10) || 0) >= searchKThresholdFor(r))
      && (!acceptsGigs || r.accepts_gigs === true)
      && (!newOnly || isNewBusiness(r.completed_gigs, r.profile_created_at))
      && (!(verifiedOnly || verifiedChip) || PANTOPUS_VERIFIED_STATUSES.has(r.verification_status))
      && (!foundingOnly || r.founding_badge === true)
      && (!mapGroups || mapGroups.includes(businessGroups.groupOf(r.categories) || 'other'))
      // Pop-up businesses outside their active window
      && publicSearch.insideActiveWindow(r, now);
    let results = found.rows.filter(keep);

    // The listings beside them (the catalog's, and the storefronts it doesn't have). With words that nothing in view
    // holds, neither a business on Pantopus nor a listing, the answer is the closest that do, and says so.
    let listingsPart = {};
    let expanded = null;
    if (listingsOn) {
      const { besides, closestMatches } = require('../services/businessMap/closest');
      const onPantopus = req.query.on_pantopus === 'true';
      const center = { lat: centerLat, lng: centerLon };
      try {
        const { listingsForSearch } = require('../services/businessMap/reads');
        const halfLat = radiusMiles / 69;
        const halfLng = radiusMiles / (69 * Math.max(0.1, Math.cos(centerLat * Math.PI / 180)));
        const view = box || require('../services/businessCatalog').viewOf({
          south: centerLat - halfLat, north: centerLat + halfLat, west: centerLon - halfLng, east: centerLon + halfLng,
        });
        const inView = await listingsForSearch({
          q: queryWords, view, center, groups: mapGroups,
          page: req.query.listings_page, pageSize, openNow, onPantopus, verified: verifiedChip,
        });
        // A business on Pantopus and its unclaimed listing are one.
        const listings = besides(inView.listings, results);
        listingsPart = { ...inView, listings, listings_total: inView.listings_total - (inView.listings.length - listings.length) };
        // While some of the shops in view are still being read, one of them may be it: asked again in a moment.
        if (queryWords.length >= 2 && page === 1 && inView.listings_page === 1 && !results.length && !inView.listings_total
          && !inView.listings_pending) {
          expanded = await closestMatches({
            q: queryWords, center, businesses: (await found.further()).filter(keep), listingsToo: !onPantopus && !verifiedChip,
            limit: pageSize, groups: mapGroups, openNow, now,
          });
        }
      } catch (err) {
        logger.warn('business_map.search_listings_failed', { error: err.message });
        if (!results.length) {
          return res.status(503).json({ error: "We couldn't search the businesses here. Please try again.", code: 'LISTINGS_UNAVAILABLE' });
        }
        listingsPart = { listings: [], listings_total: 0, listings_page: 1, listings_has_more: false };
      }
    }
    if (expanded?.near) {
      results = expanded.businesses;
      listingsPart = {
        listings: expanded.listings, listings_total: expanded.listings.length, listings_page: 1, listings_has_more: false,
      };
      const itemText = storefrontItems.searchText(queryWords);
      if (itemText && results.length) {
        matchedItems = await storefrontItems.matchedItemsFor(results.map(r => r.business_user_id), itemText).catch(() => null);
      }
    } else {
      expanded = null;
    }
    // A well-known company is found wherever it is; in a box, the list is what the map shows.
    if (listingsOn && !box && queryWords.length >= 2 && page === 1 && listingsPart.listings_page === 1
      && !(mapGroups || categories || openNow || verifiedOnly || verifiedChip || req.query.on_pantopus === 'true')) {
      const { ledByHeadquarters } = require('../services/businessMap/suggest');
      const led = await ledByHeadquarters(listingsPart.listings, {
        q: queryWords, center: { lat: centerLat, lng: centerLon }, businesses: results, limit: pageSize, now,
      });
      if (led !== listingsPart.listings) {
        const { shown } = require('../services/businessMap/closest');
        const added = led.length - listingsPart.listings.length;
        // Nothing around here: "showing closest near Mountain View".
        if (led[0].headquarters && (expanded || !(results.length || listingsPart.listings.length))) {
          expanded = { near: nearOf(led[0]) };
        }
        listingsPart = { ...listingsPart, listings: led.map(shown), listings_total: listingsPart.listings_total + added };
      }
    }

    // 5–6. Scores, the Trust Lens order and the reserved new-business slot (publicSearch.rankRows). The closest ones are
    // in that order whatever was asked for.
    const order = expanded ? 'distance' : sort;
    results = publicSearch.rankRows(results, { matchedItems, sort: order, newOnly });

    // 7. Paginate
    const totalCount = results.length;
    const totalPages = Math.ceil(totalCount / pageSize);
    const startIdx = (page - 1) * pageSize;
    const pageResults = results.slice(startIdx, startIdx + pageSize);

    // 8. Format response
    const formattedResults = pageResults.map((row) => formatSearchResult(row, searchKThresholdFor(row)));

    // 9–10. What each result shows beside itself, read together: its top 2 catalog items, whether its address was
    // verified, its endorsements within the viewer's radius (Phase 7; non-critical), and whether people can order,
    // book or ask for a quote there.
    const businessIds = pageResults.map(r => r.business_user_id);
    const orderable = businessIds.length > 0 ? storefrontItems.takingOrders(businessIds).catch((err) => {
      logger.warn('Business search: who takes orders was not read', { error: err.message });
      return null;
    }) : null;
    const [{ data: catalogItems }, { data: verifiedLocs }, { data: endorseRows }, takingOrders, bookingPages, quotable, marks] = businessIds.length > 0 ? await Promise.all([
      supabaseAdmin
        .from('BusinessCatalogItem')
        .select('business_user_id, name, price_cents, price_unit, currency, kind')
        .in('business_user_id', businessIds)
        .eq('status', 'active')
        .eq('is_featured', true)
        .order('sort_order')
        .limit(businessIds.length * 2),
      supabaseAdmin
        .from('BusinessLocation')
        .select('business_user_id')
        .in('business_user_id', businessIds)
        .eq('is_primary', true)
        .eq('decision_status', 'ok'),
      viewerHomeId ? supabaseAdmin.rpc('batch_endorsement_counts', {
        p_business_user_ids: businessIds,
        p_viewer_home_id: viewerHomeId,
        p_radius_meters: Math.round(radiusMiles * MILES_TO_METERS),
      }).then((read) => read, (endorseErr) => {
        logger.warn('Batch endorsement count failed (non-critical)', { error: endorseErr.message });
        return { data: null };
      }) : { data: null },
      orderable,
      // Answers none when it can't be read.
      require('../services/scheduling/serviceBooking').bookingSlugs(businessIds),
      require('../services/quotes/askForQuote').quotableBusinesses(pageResults).catch((err) => {
        logger.warn('Business search: who can be asked for a quote was not read', { error: err.message });
        return null;
      }),
      saleOrigin.marksOf(businessIds, { channels: SHOWN_IN, userId, selling: orderable }),
    ]) : [{ data: null }, { data: null }, { data: null }, null, new Map(), null, new Map()];
    let catalogMap = {};
    if (businessIds.length > 0) {
      for (const item of (catalogItems || [])) {
        if (!catalogMap[item.business_user_id]) {
          catalogMap[item.business_user_id] = [];
        }
        if (catalogMap[item.business_user_id].length < 2) {
          catalogMap[item.business_user_id].push({
            name: item.name,
            price_cents: item.price_cents,
            price_unit: item.price_unit,
            currency: item.currency,
            kind: item.kind,
          });
        }
      }
    }

    // Batch-fetch verified address status for search results
    let searchVerifiedSet = new Set();
    if (verifiedLocs) searchVerifiedSet = new Set(verifiedLocs.map(r => r.business_user_id));

    // Attach catalog previews and verified address flag
    for (const result of formattedResults) {
      result.catalog_preview = catalogMap[result.business_user_id] || [];
      result.address_verified = searchVerifiedSet.has(result.business_user_id);
      // Left out when they couldn't be read: the apps promise "Order", "Book" and "Ask for a quote" only on a yes.
      const id = String(result.business_user_id);
      if (takingOrders) result.takes_orders = takingOrders.has(id);
      if (marks.has(id)) result.origin_marks = marks.get(id);
      result.booking_slug = bookingPages.get(id) || null;
      if (quotable) result.can_ask_quote = quotable.has(id);
      if (matchedItems) result.matched_items = matchedItems.get(String(result.business_user_id)) || [];
    }

    // Endorsements within the viewer's radius; left at 0 when they weren't read.
    if (endorseRows) {
      const endorseMap = {};
      for (const row of (Array.isArray(endorseRows) ? endorseRows : [])) {
        endorseMap[row.business_user_id] = parseInt(row.endorsement_count, 10) || 0;
      }
      for (const result of formattedResults) {
        const endorsements = endorseMap[result.business_user_id] || 0;
        result.endorsement_count = endorsements >= searchKThresholdFor(result) ? endorsements : 0;
      }
    }

    const sortLabel = {
      relevance: 'Most hired nearby',
      distance: 'Closest',
      rating: 'Best rated',
      fastest_response: 'Fastest response',
    }[order] || 'Most hired nearby';

    res.json({
      results: formattedResults,
      pagination: {
        page,
        page_size: pageSize,
        total_count: totalCount,
        total_pages: totalPages,
        has_more: page < totalPages,
      },
      sort,
      sort_label: sortLabel,
      filters_active: filtersActive(),
      banner: workedNearby ? 'Showing businesses with verified local work history' : null,
      ...(expanded ? { expanded_search: true, expanded_near: expanded.near } : {}),
      ...listingsPart,
    });
  } catch (err) {
    logger.error('Business search error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'Search failed' });
  }
});


/**
 * GET /:businessId/neighbor-count
 *
 * Returns the personalized neighbor trust count for a business.
 */
router.get('/:businessId/neighbor-count', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;
    const category = req.query.category || null;

    let radiusMiles = parseFloat(req.query.radius_miles) || DEFAULT_RADIUS_MILES;
    radiusMiles = Math.min(Math.max(radiusMiles, 0.25), MAX_RADIUS_MILES);

    let viewerHomeId = await resolveRequestedViewerHomeId(
      userId, req.query.viewer_home_id || null,
    );

    if (!viewerHomeId) {
      return res.json({
        count: 0, radius_miles: radiusMiles, label: null,
        show: false, is_new_business: false, category, reason: 'no_viewer_home',
      });
    }

    const business = await visibleBusiness(businessId, userId);
    if (!business) {
      return res.status(404).json({ error: 'Business not found' });
    }
    const thresholdCategory = (category && SENSITIVE_CATEGORIES.has(category))
      ? category
      : (sensitiveCategoryOf(business.categories) || category);

    const viewerHome = await getViewerHome(viewerHomeId);
    const newBizStatus = await getNewBusinessStatus(businessId);
    const radiusMeters = Math.round(radiusMiles * MILES_TO_METERS);

    const { data: trustResult, error: trustErr } = await supabaseAdmin.rpc(
      'get_neighbor_trust_count',
      {
        p_business_user_id: businessId,
        p_viewer_home_id: viewerHomeId,
        p_radius_meters: radiusMeters,
        p_category: category,
      },
    );

    if (trustErr) {
      logger.error('Error calling get_neighbor_trust_count', { error: trustErr.message });
      return res.status(500).json({ error: 'Failed to compute trust count' });
    }

    const row = Array.isArray(trustResult) ? trustResult[0] : trustResult;
    let neighborCount = parseInt(row?.neighbor_count, 10) || 0;
    const homeDensity = parseInt(row?.home_density, 10) || 0;
    const kThreshold = calculateKThreshold(homeDensity, thresholdCategory);
    let show = neighborCount >= kThreshold;
    let actualRadius = radiusMiles;
    let isBuildingLevel = false;

    // Building-level aggregation
    if (viewerHome?.parent_home_id) {
      const { data: buildingCount, error: bldgErr } = await supabaseAdmin.rpc(
        'get_building_trust_count',
        { p_business_user_id: businessId, p_parent_home_id: viewerHome.parent_home_id, p_category: category },
      );
      if (!bldgErr && buildingCount > 0) {
        const bldgVal = typeof buildingCount === 'number' ? buildingCount : parseInt(buildingCount, 10) || 0;
        if (bldgVal >= kThreshold) {
          neighborCount = bldgVal;
          isBuildingLevel = true;
          show = true;
        }
      }
    }

    // Rural fallback
    if (!show && radiusMiles <= 1) {
      const fallbackMeters = Math.round(RURAL_FALLBACK_MILES * MILES_TO_METERS);
      const { data: fbResult, error: fbErr } = await supabaseAdmin.rpc(
        'get_neighbor_trust_count',
        { p_business_user_id: businessId, p_viewer_home_id: viewerHomeId, p_radius_meters: fallbackMeters, p_category: category },
      );
      if (!fbErr) {
        const fbRow = Array.isArray(fbResult) ? fbResult[0] : fbResult;
        const fbCount = parseInt(fbRow?.neighbor_count, 10) || 0;
        const fbDensity = parseInt(fbRow?.home_density, 10) || 0;
        if (fbCount >= calculateKThreshold(fbDensity, thresholdCategory)) {
          neighborCount = fbCount;
          actualRadius = RURAL_FALLBACK_MILES;
          show = true;
        }
      }
    }

    const safeCategory = neighborCount >= 5 ? category : null;
    const label = show ? buildCountLabel(neighborCount, actualRadius, isBuildingLevel) : null;

    res.json({
      count: show ? neighborCount : 0,
      radius_miles: actualRadius,
      label, show,
      is_new_business: newBizStatus.is_new_business,
      category: safeCategory,
    });
  } catch (err) {
    logger.error('neighbor-count error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'Failed to compute nearby count' });
  }
});


/**
 * GET /:businessId/combined-trust
 *
 * Returns the combined trust score for a business.
 */
router.get('/:businessId/combined-trust', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    let radiusMiles = parseFloat(req.query.radius_miles) || DEFAULT_RADIUS_MILES;
    radiusMiles = Math.min(Math.max(radiusMiles, 0.25), MAX_RADIUS_MILES);

    let viewerHomeId = await resolveRequestedViewerHomeId(
      userId, req.query.viewer_home_id || null,
    );

    if (!viewerHomeId) {
      return res.json({
        transaction_count: 0, endorsement_count: 0,
        combined_trust_score: 0, display_label: null, is_new_business: false,
      });
    }

    const business = await visibleBusiness(businessId, userId);
    if (!business) {
      return res.status(404).json({ error: 'Business not found' });
    }

    const radiusMeters = Math.round(radiusMiles * MILES_TO_METERS);

    const { data: trustResult, error: trustErr } = await supabaseAdmin.rpc(
      'get_neighbor_trust_count',
      { p_business_user_id: businessId, p_viewer_home_id: viewerHomeId, p_radius_meters: radiusMeters, p_category: null },
    );

    if (trustErr) {
      logger.error('Error fetching trust count for combined-trust', { error: trustErr.message });
      return res.status(500).json({ error: 'Failed to compute combined trust' });
    }

    const row = Array.isArray(trustResult) ? trustResult[0] : trustResult;
    // Both counts follow neighbor-count's k-anonymity threshold for this area and business category: below it, a count reads 0.
    const kThreshold = calculateKThreshold(parseInt(row?.home_density, 10) || 0, sensitiveCategoryOf(business.categories));
    const hiredCount = parseInt(row?.neighbor_count, 10) || 0;
    const transactionCount = hiredCount >= kThreshold ? hiredCount : 0;

    // Fetch real endorsement count (Phase 7)
    let endorsementCount = 0;
    try {
      const { data: endorseResult, error: endorseErr } = await supabaseAdmin.rpc(
        'get_endorsement_count',
        {
          p_business_user_id: businessId,
          p_viewer_home_id: viewerHomeId,
          p_radius_meters: radiusMeters,
          p_category: null,
        },
      );
      if (!endorseErr) {
        const eRow = Array.isArray(endorseResult) ? endorseResult[0] : endorseResult;
        const endorsed = parseInt(eRow?.endorsement_count, 10) || 0;
        endorsementCount = endorsed >= kThreshold ? endorsed : 0;
      }
    } catch (endorseEx) {
      logger.warn('Endorsement count failed in combined-trust', { error: endorseEx.message });
    }

    const newBizStatus = await getNewBusinessStatus(businessId);
    const hasPlatformHistory = transactionCount > 0;

    const endorsementWeight = hasPlatformHistory ? 0.4 : 0.8;
    const combinedTrustScore =
      Math.log(1 + transactionCount) * 1.0
      + Math.log(1 + endorsementCount) * endorsementWeight;

    let displayLabel = null;
    if (transactionCount > 0 && endorsementCount > 0) {
      displayLabel = `${transactionCount} hired · ${endorsementCount} endorsed`;
    } else if (transactionCount > 0) {
      displayLabel = `Hired by ${transactionCount} verified home${transactionCount !== 1 ? 's' : ''}`;
    } else if (endorsementCount > 0) {
      displayLabel = `Endorsed by ${endorsementCount} verified home${endorsementCount !== 1 ? 's' : ''}`;
    } else if (newBizStatus.is_new_business) {
      displayLabel = 'New on Pantopus';
    }

    res.json({
      transaction_count: transactionCount,
      endorsement_count: endorsementCount,
      combined_trust_score: Math.round(combinedTrustScore * 1000) / 1000,
      display_label: displayLabel,
      is_new_business: newBizStatus.is_new_business,
    });
  } catch (err) {
    logger.error('combined-trust error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'Failed to compute combined trust' });
  }
});


// ============ ENDORSEMENTS (Phase 7) ============

// Endorsements are stored lowercased ("pet care"), while a business lists its categories its own way ("Pet care", or
// "home_services" from an earlier phone build), and the apps send and compare that spelling. So endorsement categories
// match by the key Discover's filters use (the SQL helper business_category_key): lowercase, with "_", "-" and runs of
// spaces read as one space, and the slugs earlier phone builds saved read as their names. Keep the two in step.
const LEGACY_PHONE_CATEGORY_NAMES = new Map([
  ['home_services', 'Home services'],
  ['personal_services', 'Personal services'],
  ['tech_repair', 'Tech & repair'],
  ['delivery_errands', 'Delivery & errands'],
  ['goods_retail', 'Goods & retail'],
  ['rentals', 'Rentals'],
  ['vehicles_rideshare', 'Vehicles & rideshare'],
  ['other', 'Other'],
]);

function businessCategoryKey(category) {
  const name = LEGACY_PHONE_CATEGORY_NAMES.get(category) ?? String(category);
  return name.toLowerCase().replace(/[\s_-]+/g, ' ').trim();
}

/** The categories a business lists, as it spells them. */
async function getListedCategories(businessId) {
  const { data, error } = await supabaseAdmin
    .from('BusinessProfile')
    .select('categories')
    .eq('business_user_id', businessId)
    .maybeSingle();
  if (error) logger.warn('Error reading business categories for endorsements', { error: error.message });
  return (data?.categories || []).filter((c) => typeof c === 'string');
}

/** A stored endorsement category in the business's own spelling, or as stored if it no longer lists it. */
function listedSpelling(category, listed) {
  const key = businessCategoryKey(category);
  return listed.find((c) => businessCategoryKey(c) === key) ?? category;
}

/**
 * The home a person endorses for: the first active home they're verified at or, where they're only a guest there, the
 * first one they live in. Endorsing, "mine" and taking back all ask here, so what one of them saves the others find,
 * whatever other homes the person has. `guestOnly`: they're a guest there, and verified at no home they live in.
 */
async function getEndorserHome(userId) {
  const { data, error } = await supabaseAdmin
    .from('HomeOccupancy')
    .select('home_id, role, role_base, verified_at')
    .eq('user_id', userId)
    .eq('is_active', true).or(notEndedYet())
    .eq('verification_status', 'verified')
    .order('created_at', { ascending: true });
  const homes = data || [];
  const occupancy = resolveHomeRole(homes[0]) === 'guest'
    ? homes.find((occ) => !NON_RESIDENT_ROLES.has(resolveHomeRole(occ)))
    : homes[0];
  return { occupancy, guestOnly: homes.length > 0 && !occupancy, error };
}

/**
 * GET /:businessId/endorsements
 *
 * Returns endorsement count and breakdown by category for a business.
 * Proximity-filtered to the viewer's neighborhood.
 */
router.get('/:businessId/endorsements', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    let radiusMiles = parseFloat(req.query.radius_miles) || DEFAULT_RADIUS_MILES;
    radiusMiles = Math.min(Math.max(radiusMiles, 0.25), MAX_RADIUS_MILES);

    let viewerHomeId = await resolveRequestedViewerHomeId(
      userId, req.query.viewer_home_id || null,
    );

    if (!viewerHomeId) {
      return res.json({ count: 0, by_category: [], show: false });
    }

    const radiusMeters = Math.round(radiusMiles * MILES_TO_METERS);
    const category = req.query.category || null;

    // Counted for every category, then grouped here by category key, so a category's endorsements count together
    // however each was stored.
    const [{ data: result, error }, listed] = await Promise.all([
      supabaseAdmin.rpc(
        'get_endorsement_count',
        {
          p_business_user_id: businessId,
          p_viewer_home_id: viewerHomeId,
          p_radius_meters: radiusMeters,
          p_category: null,
        },
      ),
      getListedCategories(businessId),
    ]);

    if (error) {
      logger.error('Error fetching endorsement count', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch endorsements' });
    }

    const row = Array.isArray(result) ? result[0] : result;
    const byKey = new Map();
    for (const entry of row?.by_category || []) {
      const key = businessCategoryKey(entry.category);
      const entryCount = parseInt(entry.count, 10) || 0;
      const same = byKey.get(key);
      if (same) same.count += entryCount;
      else byKey.set(key, { category: listedSpelling(entry.category, listed), count: entryCount });
    }
    let count = parseInt(row?.endorsement_count, 10) || 0;
    let byCategory = [...byKey.values()].sort((a, b) => b.count - a.count);
    if (category) {
      const wanted = byKey.get(businessCategoryKey(category));
      count = wanted ? wanted.count : 0;
      byCategory = wanted ? [wanted] : [];
    }

    res.json({
      count,
      by_category: byCategory,
      show: count > 0, // every app shows one as it is ("1 neighbor")
    });
  } catch (err) {
    logger.error('endorsements error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'Failed to fetch endorsements' });
  }
});


/**
 * POST /:businessId/endorsements
 *
 * Create a neighbor endorsement for a business.
 * Requires verified home address + active non-guest occupancy.
 */
router.post('/:businessId/endorsements', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;
    const { category } = req.body;

    if (!category || typeof category !== 'string') {
      return res.status(400).json({ error: 'category is required' });
    }

    // The business, the caller's place on its team (a team row or a seat) and the endorser's active home (verified
    // address, non-guest), read side by side.
    let businessUser;
    let onTeam;
    let occupancy;
    let guestOnly;
    let occErr;
    try {
      const [userRead, membership, seat, endorserHome] = await Promise.all([
        supabaseAdmin
          .from('User')
          .select('id, account_type')
          .eq('id', businessId)
          .eq('account_type', 'business')
          .maybeSingle(),
        getActiveMembership(businessId, userId, { throwOnError: true }),
        getSeatForUser(businessId, userId),
        getEndorserHome(userId),
      ]);
      businessUser = userRead.data;
      onTeam = Boolean(membership || seat);
      ({ occupancy, guestOnly, error: occErr } = endorserHome);
    } catch (readErr) {
      logger.warn('create endorsement: team check unavailable', { error: readErr.message });
      return res.status(503).json({ error: 'Could not check this endorsement right now. Please try again.' });
    }

    if (!businessUser) {
      return res.status(404).json({ error: 'Business not found' });
    }

    // Cannot endorse yourself: the business's own account, or anyone on its team
    if (businessId === userId || onTeam) {
      return res.status(400).json({ error: 'Cannot endorse your own business' });
    }

    // Must not be only a guest: someone who also lives in a home they're verified at endorses for that one.
    if (guestOnly) {
      return res.status(403).json({
        error: 'Guests cannot endorse businesses. Ask a household member.',
      });
    }

    if (occErr || !occupancy) {
      return res.status(403).json({
        error: 'You need a verified home address to endorse businesses',
      });
    }

    // The residency must have been verified at least 14 days ago (anti-gaming), however old the home is.
    // A verified occupancy without verified_at predates that column, so when it was verified is unknown:
    // it counts as not yet 14 days until it is verified again.
    const verifiedDays = verificationAge.ageInDays(occupancy.verified_at);
    if (verifiedDays === null || verifiedDays < 14) {
      return res.status(403).json({
        error: 'Your home address must be verified for at least 14 days before endorsing',
      });
    }

    // One endorsement per category, however it's spelled: "Home services" after "home_services" is a repeat.
    const { data: existing, error: existingErr } = await supabaseAdmin
      .from('NeighborEndorsement')
      .select('category')
      .eq('endorser_home_id', occupancy.home_id)
      .eq('business_user_id', businessId);

    if (existingErr) {
      logger.error('Error reading endorsements before endorsing', { error: existingErr.message });
      return res.status(500).json({ error: 'Failed to create endorsement' });
    }

    const key = businessCategoryKey(category);
    if ((existing || []).some((e) => businessCategoryKey(e.category) === key)) {
      return res.status(409).json({
        error: 'You have already endorsed this business for this category',
      });
    }

    // Insert endorsement (the unique constraint catches a concurrent duplicate)
    const { data: endorsement, error: insertErr } = await supabaseAdmin
      .from('NeighborEndorsement')
      .insert({
        endorser_home_id: occupancy.home_id,
        endorser_user_id: userId,
        business_user_id: businessId,
        category: category.trim().toLowerCase(),
      })
      .select('id, category, created_at')
      .single();

    if (insertErr) {
      if (insertErr.code === '23505') {
        // Unique constraint violation — already endorsed
        return res.status(409).json({
          error: 'You have already endorsed this business for this category',
        });
      }
      logger.error('Error creating endorsement', { error: insertErr.message });
      return res.status(500).json({ error: 'Failed to create endorsement' });
    }

    res.status(201).json({
      message: 'Endorsement created',
      endorsement,
    });
  } catch (err) {
    logger.error('create endorsement error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'Failed to create endorsement' });
  }
});


/**
 * DELETE /:businessId/endorsements/:category
 *
 * Retract an endorsement for a specific business + category.
 */
router.delete('/:businessId/endorsements/:category', verifyToken, async (req, res) => {
  try {
    const { businessId, category } = req.params;
    const userId = req.user.id;

    // The home they endorse for. A guest or service provider there doesn't speak for the household, so their access
    // never removes its endorsement.
    const { occupancy } = await getEndorserHome(userId);

    if (!occupancy || NON_RESIDENT_ROLES.has(resolveHomeRole(occupancy))) {
      return res.status(404).json({ error: 'No active home found' });
    }

    // The business's spelling ("Home services") finds the endorsement however it was stored ("home_services").
    const { data: endorsements, error: readErr } = await supabaseAdmin
      .from('NeighborEndorsement')
      .select('id, category')
      .eq('endorser_home_id', occupancy.home_id)
      .eq('business_user_id', businessId);

    if (readErr) {
      logger.error('Error reading endorsements to retract', { error: readErr.message });
      return res.status(500).json({ error: 'Failed to retract endorsement' });
    }

    const key = businessCategoryKey(category);
    const ids = (endorsements || []).filter((e) => businessCategoryKey(e.category) === key).map((e) => e.id);

    if (ids.length === 0) {
      return res.status(404).json({ error: 'Endorsement not found' });
    }

    const { error: delErr } = await supabaseAdmin
      .from('NeighborEndorsement')
      .delete()
      .eq('endorser_home_id', occupancy.home_id)
      .in('id', ids);

    if (delErr) {
      logger.error('Error deleting endorsement', { error: delErr.message });
      return res.status(500).json({ error: 'Failed to retract endorsement' });
    }

    res.json({ message: 'Endorsement retracted' });
  } catch (err) {
    logger.error('delete endorsement error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'Failed to retract endorsement' });
  }
});


/**
 * GET /:businessId/endorsements/mine
 *
 * Check which categories the current user has endorsed for this business.
 */
router.get('/:businessId/endorsements/mine', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const { occupancy } = await getEndorserHome(userId);

    if (!occupancy) {
      return res.json({ endorsed_categories: [] });
    }

    const [{ data: endorsements, error }, listed] = await Promise.all([
      supabaseAdmin
        .from('NeighborEndorsement')
        .select('category')
        .eq('endorser_home_id', occupancy.home_id)
        .eq('business_user_id', businessId),
      getListedCategories(businessId),
    ]);

    if (error) {
      logger.error('Error fetching user endorsements', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch endorsements' });
    }

    // In the business's own spelling, the one the apps list and compare.
    res.json({
      endorsed_categories: [...new Set((endorsements || []).map((e) => listedSpelling(e.category, listed)))],
    });
  } catch (err) {
    logger.error('my endorsements error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'Failed to fetch endorsements' });
  }
});


module.exports = router;
// For the item search (routes/businessItemSearch.js): where a search is centred when no point is given.
module.exports.helpers = { resolveViewerHomeId, resolveHomeLocation };
