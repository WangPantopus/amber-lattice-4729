/**
 * marketplaceService.js — Unified marketplace query logic for browse, discover,
 * search, and autocomplete.
 *
 * Replaces the fragmented RPC-based listing queries (find_listings_nearby_v2,
 * find_listings_in_bounds_v2) with direct Supabase queries. Returns lat/lng
 * directly — no enrichWithCoordinates double-query.
 *
 * All queries use keyset (cursor) pagination instead of offset pagination.
 * The cursor is an opaque base64-encoded JSON string; the client passes it
 * back verbatim.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { GeoCache } = require('../../utils/geoCache');
const { ilikeContains } = require('../../utils/escapeIlike');
const { typedWords, holdingWords } = require('../../utils/typedWords');
const { isUuid, isIsoTime, finiteNumber, invalidPosition } = require('../../utils/pagingValues');
const s3 = require('../s3Service');
const { smallOnes } = require('./listingPhotos');
const {
  applyLocationPrivacyBatch,
  applyLocationPrivacyWithSearchPoints,
  isPointInBounds,
  widenBounds,
} = require('./locationPrivacy');
const { LISTING_CATEGORIES } = require('../../constants/marketplace');
const { hydrateListingCreatorIdentities } = require('../../utils/listingCreatorIdentity');
const { budgetOf } = require('../../utils/wantedBudget');
const {
  SAFE_CREATOR_SELECT,
  serializeUserAsLocalIdentity,
} = require('../../serializers/identitySerializers');

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// P0.3: legacy creator-select constant replaced by SAFE_CREATOR_SELECT.
// See Audience Profile design v2 §16 item 2.
const METERS_PER_MILE = 1609.34;
const DEFAULT_DISCOVERY_RADIUS_METERS = Math.round(100 * METERS_PER_MILE);
const GLOBAL_RADIUS_METERS = Math.round(25000 * METERS_PER_MILE);
const WORLD_BOUNDS = { south: -90, west: -180, north: 90, east: 180 };

// Area searches read stored points from a widened area and then decide on the
// point each viewer is shown (locationPrivacy.js), so they read up to this many
// candidates, newest first. PostgREST returns at most 1000 rows.
const AREA_SEARCH_CANDIDATE_LIMIT = 500;
const AREA_COUNT_CANDIDATE_LIMIT = 1000;

const LISTING_BROWSE_SELECT = `
  id, user_id, title, description, price, is_free,
  category, subcategory, condition, quantity, status,
  media_urls, media_types, media_thumbnails, location_name,
  latitude, longitude, location_precision, visibility_scope,
  meetup_preference, delivery_available, tags,
  view_count, save_count, message_count,
  layer, listing_type, home_id, is_address_attached,
  quality_score, context_tags, is_wanted, budget_max, expires_at,
  open_to_trades, trade_preferences,
  created_at, updated_at,
  creator:user_id (${SAFE_CREATOR_SELECT})
`.replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------
// In-memory caches
// ---------------------------------------------------------------------------

// Mute/block filter cache (60s TTL, same pattern as feedService)
const _filterCache = new GeoCache(1000); // userId → filters
const FILTER_CACHE_TTL = 60_000;

// Total-in-bounds count cache (30s TTL). Keyed by the exact bounds plus filters, so every
// new map pan adds a key: the LRU keeps it bounded.
const _countCache = new GeoCache(2000);
const COUNT_CACHE_TTL = 30_000;

// ---------------------------------------------------------------------------
// Media URL helpers (same as feedService)
// ---------------------------------------------------------------------------

function resolveStoredMediaUrl(url) {
  const cleanUrl = typeof url === 'string' ? url.trim() : '';
  if (!cleanUrl) return '';
  if (/^(https?:)?\/\//i.test(cleanUrl)) return cleanUrl;
  if (/^(data:|blob:)/i.test(cleanUrl)) return cleanUrl;
  return s3.getPublicUrl(cleanUrl.replace(/^\/+/, ''));
}

function normalizeMediaUrls(mediaUrls) {
  if (!Array.isArray(mediaUrls)) return [];
  return mediaUrls.map(resolveStoredMediaUrl).filter(Boolean);
}

// ---------------------------------------------------------------------------
// Row normalizer
// ---------------------------------------------------------------------------

function normalizeListingRow(row, savedIds = new Set()) {
  const mediaUrls = normalizeMediaUrls(row.media_urls);
  const firstImage = mediaUrls.length > 0 ? mediaUrls[0] : null;

  return {
    id: row.id,
    user_id: row.user_id,
    title: row.title,
    description: row.description,
    price: row.price,
    is_free: row.is_free,
    category: row.category,
    subcategory: row.subcategory || null,
    condition: row.condition,
    quantity: row.quantity,
    status: row.status,
    media_urls: mediaUrls,
    media_types: row.media_types || [],
    media_thumbnails: normalizeMediaUrls(smallOnes(row.media_urls, row.media_thumbnails)),
    first_image: firstImage,
    latitude: row.latitude || null,
    longitude: row.longitude || null,
    location_name: row.location_name || null,
    location_precision: row.location_precision || 'approx_area',
    visibility_scope: row.visibility_scope || 'city',
    meetup_preference: row.meetup_preference || null,
    delivery_available: row.delivery_available || false,
    tags: row.tags || [],
    view_count: row.view_count || 0,
    save_count: row.save_count || 0,
    message_count: row.message_count || 0,
    layer: row.layer || 'goods',
    listing_type: row.listing_type || 'sell_item',
    home_id: row.home_id || null,
    is_address_attached: row.is_address_attached || false,
    quality_score: row.quality_score || 0,
    context_tags: row.context_tags || [],
    is_wanted: row.is_wanted || false,
    budget_max: (row.is_wanted ? budgetOf(row) : row.budget_max) || null,
    open_to_trades: Boolean(row.open_to_trades),
    trade_preferences: row.trade_preferences || null,
    expires_at: row.expires_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    // Measured from the point the viewer is shown, after location privacy.
    distance_meters: null,
    userHasSaved: savedIds.has(row.id),
    // Project the raw/enriched User row through the serializer wall so only
    // the public identity shape reaches clients.
    creator: row.creator ? serializeUserAsLocalIdentity(row.creator) : null,
  };
}

// ---------------------------------------------------------------------------
// Haversine distance (meters)
// ---------------------------------------------------------------------------

function haversineDistance(lat1, lng1, lat2, lng2) {
  const R = 6371000; // Earth radius in meters
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Meters from (lat, lng) to the point a shown listing displays, or null without one. */
function shownDistanceMeters(listing, lat, lng) {
  if (listing.latitude == null || listing.longitude == null || lat == null || lng == null) return null;
  return haversineDistance(lat, lng, listing.latitude, listing.longitude);
}

// ---------------------------------------------------------------------------
// Bounding box from center + radius
// ---------------------------------------------------------------------------

function boundingBoxFromCenter(lat, lng, radiusMeters) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return WORLD_BOUNDS;

  const radius = Number.isFinite(radiusMeters) && radiusMeters > 0
    ? radiusMeters
    : DEFAULT_DISCOVERY_RADIUS_METERS;
  if (radius >= GLOBAL_RADIUS_METERS) return WORLD_BOUNDS;

  const latDelta = radius / 111000;
  const cosLat = Math.max(Math.abs(Math.cos(lat * Math.PI / 180)), 0.01);
  const lngDelta = radius / (111000 * cosLat);
  const west = lng - lngDelta;
  const east = lng + lngDelta;

  return {
    south: Math.min(Math.max(lat - latDelta, -90), 90),
    north: Math.min(Math.max(lat + latDelta, -90), 90),
    west: west < -180 || east > 180 || lngDelta >= 180 ? -180 : west,
    east: west < -180 || east > 180 || lngDelta >= 180 ? 180 : east,
  };
}

// ---------------------------------------------------------------------------
// Mute / block filters (same pattern as feedService)
// ---------------------------------------------------------------------------

async function getMuteAndBlockFilters(userId) {
  if (!userId) return null;

  const cached = _filterCache.get(userId);
  if (cached?.data) {
    return cached.data;
  }

  // A block, unblock or mute can invalidate this read while its database response is pending.
  const pendingEntry = { data: null };
  _filterCache.set(userId, pendingEntry, FILTER_CACHE_TTL);

  // ListingHide table may not exist yet — query it safely (Supabase builder is thenable but has no .catch)
  const hidesPromise = Promise.resolve(
    supabaseAdmin.from('ListingHide').select('listing_id').eq('user_id', userId)
  ).catch(err => {
    logger.warn('marketplace.hides_fetch.error', { error: err.message });
    return { data: [] };
  });

  const [
    { data: mutes, error: mutesError },
    { data: blocks, error: blocksError },
    { data: userBlocks, error: userBlocksError },
    hidesResult,
  ] = await Promise.all([
    supabaseAdmin.from('PostMute').select('muted_entity_id, muted_entity_type, surface').eq('user_id', userId),
    supabaseAdmin.from('Relationship')
      .select('requester_id, addressee_id')
      .eq('status', 'blocked')
      .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`),
    // Profile blocks (UserBlock) hide listings in both directions, like the feed and messaging.
    supabaseAdmin.from('UserBlock')
      .select('blocker_user_id, blocked_user_id')
      .or(`blocker_user_id.eq.${userId},blocked_user_id.eq.${userId}`),
    hidesPromise,
  ]);

  // A failed mute or block read must not show listings unfiltered.
  const filterError = mutesError || blocksError || userBlocksError;
  if (filterError) throw new Error(`Failed to load marketplace filters: ${filterError.message}`);
  const hides = hidesResult.data;

  const blockedUserIds = new Set();
  if (blocks) {
    for (const b of blocks) {
      if (b.requester_id === userId) blockedUserIds.add(b.addressee_id);
      else blockedUserIds.add(b.requester_id);
    }
  }
  if (userBlocks) {
    for (const b of userBlocks) {
      blockedUserIds.add(b.blocker_user_id === userId ? b.blocked_user_id : b.blocker_user_id);
    }
  }

  const result = {
    // A Moments-only mute ("Mute this person's Moments") leaves their listings alone.
    mutedUserIds: new Set(
      (mutes || []).filter(m => m.muted_entity_type === 'user' && m.surface !== 'moments').map(m => m.muted_entity_id)
    ),
    blockedUserIds,
    hiddenListingIds: new Set((hides || []).map(h => h.listing_id)),
  };

  if (_filterCache.get(userId) === pendingEntry) {
    pendingEntry.data = result;
    _filterCache.set(userId, pendingEntry, FILTER_CACHE_TTL);
  }
  return result;
}

function applyListingExclusions(listings, filters) {
  if (!filters) return listings;
  return listings.filter(l => {
    if (filters.hiddenListingIds.has(l.id)) return false;
    if (filters.mutedUserIds.has(l.user_id)) return false;
    if (filters.blockedUserIds.has(l.user_id)) return false;
    return true;
  });
}

/** Leaves out the listings browse doesn't show this viewer (null: signed out, nothing left out). */
async function applyMuteAndBlockFilters(listings, userId) {
  return applyListingExclusions(listings, await getMuteAndBlockFilters(userId));
}

function invalidateFilterCache(userId) {
  _filterCache.delete(userId);
}

// ---------------------------------------------------------------------------
// Save status enrichment
// ---------------------------------------------------------------------------

async function getSavedListingIds(userId, listingIds) {
  if (!userId || !listingIds.length) return new Set();
  const { data: saves } = await supabaseAdmin
    .from('ListingSave')
    .select('listing_id')
    .eq('user_id', userId)
    .in('listing_id', listingIds);
  return new Set((saves || []).map(s => s.listing_id));
}

// ---------------------------------------------------------------------------
// Cursor helpers
// ---------------------------------------------------------------------------

function encodeCursor(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64');
}

// A position as buildNextCursor wrote it for this sort: an id with a time, a price or a distance. Null without one;
// throws (400) when it isn't one this list handed out.
function decodeCursor(cursorStr, sort) {
  if (!cursorStr) return null;
  let raw;
  try {
    raw = JSON.parse(Buffer.from(String(cursorStr), 'base64').toString('utf8'));
  } catch {
    throw invalidPosition();
  }
  if (!raw || typeof raw !== 'object' || !isUuid(raw.id)) throw invalidPosition();
  if (sort === 'price_low' || sort === 'price_high') {
    const price = raw.price == null ? null : finiteNumber(raw.price);
    if (raw.price != null && price === null) throw invalidPosition();
    return { id: raw.id, price };
  }
  if (sort === 'nearest') {
    const distance = raw.distance_meters == null ? null : finiteNumber(raw.distance_meters);
    if (raw.distance_meters != null && distance === null) throw invalidPosition();
    return { id: raw.id, distance_meters: distance };
  }
  if (!isIsoTime(raw.created_at)) throw invalidPosition();
  return { id: raw.id, created_at: raw.created_at };
}

function buildNextCursor(lastItem, sort, refLat, refLng) {
  if (!lastItem) return null;

  switch (sort) {
    case 'price_low':
    case 'price_high':
      return encodeCursor({ price: lastItem.price, id: lastItem.id });
    case 'nearest':
      return encodeCursor({ distance_meters: lastItem.distance_meters, id: lastItem.id });
    case 'newest':
    default:
      return encodeCursor({ created_at: lastItem.created_at, id: lastItem.id });
  }
}

// ---------------------------------------------------------------------------
// Count cache helpers
// ---------------------------------------------------------------------------

function countCacheKey(south, west, north, east, filters) {
  return `${south},${west},${north},${east}|${JSON.stringify(filters || {})}`;
}

// ---------------------------------------------------------------------------
// browseListings — the core unified query
// ---------------------------------------------------------------------------

/**
 * Browse listings within a bounding box with filtering, sorting, and keyset
 * cursor pagination. This is the single source of truth for both map pins and
 * grid cards in Browse Mode.
 */
async function browseListings({
  south, west, north, east,
  category, listingType, isFree, isWanted, condition,
  minPrice, maxPrice, layer, trustOnly,
  search,
  sort = 'newest',
  cursor,
  limit = 30,
  userId,
  refLat, refLng,
  // Internal options
  _createdAfter, // ISO string — for "just listed" section
  // Remote listing control
  remoteOnly = false,    // true → only NULL-coordinate listings
  includeRemote = true,  // false → exclude NULL-coordinate listings
}) {
  const parsedLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const bounds = { south: Number(south), west: Number(west), north: Number(north), east: Number(east) };
  const searchBounds = widenBounds(bounds);
  const sortByDistance = sort === 'nearest' && refLat != null && refLng != null && !remoteOnly;

  // 1. Build base query
  let query = supabaseAdmin
    .from('Listing')
    .select(LISTING_BROWSE_SELECT)
    .eq('status', 'active')
    .is('archived_at', null);

  // 2. Location filtering
  if (remoteOnly) {
    // Only remote (NULL-coordinate) listings
    query = query.is('latitude', null);
  } else {
    // Stored points in the widened box; the box itself is tested on the point
    // each viewer is shown (step 6a).
    query = query
      .gte('latitude', searchBounds.south)
      .lte('latitude', searchBounds.north)
      .gte('longitude', searchBounds.west)
      .lte('longitude', searchBounds.east);

    // Exclude remote listings when explicitly asked (e.g. "nearby" pill)
    query = query.not('latitude', 'is', null).not('longitude', 'is', null);
  }

  // 3. Optional filters
  if (category) query = query.eq('category', category);
  if (listingType) query = query.eq('listing_type', listingType);
  if (isFree === true || isFree === 'true') query = query.eq('is_free', true);
  if (isFree === false || isFree === 'false') query = query.eq('is_free', false);
  if (isWanted === true || isWanted === 'true') query = query.eq('is_wanted', true);
  if (condition) query = query.eq('condition', condition);
  if (layer) query = query.eq('layer', layer);
  if (trustOnly === true || trustOnly === 'true') query = query.eq('is_address_attached', true);

  if (minPrice != null) query = query.gte('price', parseFloat(minPrice));
  if (maxPrice != null) query = query.lte('price', parseFloat(maxPrice));

  // Filter out expired listings
  query = query.or('expires_at.is.null,expires_at.gt.' + new Date().toISOString());

  // Internal: created after (for "just listed" section)
  if (_createdAfter) query = query.gte('created_at', _createdAfter);

  // 4. Text search
  if (search && search.trim()) {
    query = query.textSearch('search_vector', search.trim(), { type: 'websearch' });
  }

  // 5. Keyset cursor pagination
  const decodedCursor = decodeCursor(cursor, sort || 'newest');

  if (sort === 'newest' || !sort) {
    // ORDER BY created_at DESC, id DESC
    if (decodedCursor) {
      query = query.or(
        `created_at.lt.${decodedCursor.created_at},and(created_at.eq.${decodedCursor.created_at},id.lt.${decodedCursor.id})`
      );
    }
    query = query.order('created_at', { ascending: false }).order('id', { ascending: false });
  } else if (sort === 'price_low') {
    // ORDER BY price ASC NULLS LAST, id ASC
    if (decodedCursor) {
      if (decodedCursor.price != null) {
        query = query.or(
          `price.gt.${decodedCursor.price},and(price.eq.${decodedCursor.price},id.gt.${decodedCursor.id}),price.is.null`
        );
      } else {
        // Cursor was at a null-price item, only advance by id
        query = query.filter('price', 'is', null).gt('id', decodedCursor.id);
      }
    }
    query = query.order('price', { ascending: true, nullsFirst: false }).order('id', { ascending: true });
  } else if (sort === 'price_high') {
    // ORDER BY price DESC NULLS LAST, id DESC
    if (decodedCursor) {
      if (decodedCursor.price != null) {
        query = query.or(
          `price.lt.${decodedCursor.price},and(price.eq.${decodedCursor.price},id.lt.${decodedCursor.id})`
        );
      } else {
        query = query.filter('price', 'is', null).lt('id', decodedCursor.id);
      }
    }
    query = query.order('price', { ascending: false, nullsFirst: false }).order('id', { ascending: false });
  } else if (sort === 'nearest') {
    // Nearest is ordered by the distance to each shown point (step 6a), so the
    // candidates are read newest first; without a reference point it stays that way.
    query = query.order('created_at', { ascending: false }).order('id', { ascending: false });
  }

  // 6. Limit (fetch extra to determine hasMore). Located rows are tested on
  //    shown points after the query, so read up to the candidate limit. So is
  //    whatever this viewer's mutes, blocks and hides leave out: counted after
  //    it, a page isn't the last one because some of its items were left out.
  const filters = userId ? await getMuteAndBlockFilters(userId) : null;
  const fetchLimit = parsedLimit + 1;
  const leavesOut = filters && (filters.hiddenListingIds.size || filters.mutedUserIds.size || filters.blockedUserIds.size);
  const queryLimit = remoteOnly && !leavesOut ? fetchLimit : AREA_SEARCH_CANDIDATE_LIMIT;
  query = query.limit(queryLimit);

  // Execute query
  let listings;
  let fuzzyMatch = false;
  const { data: rawListings, error } = await query;
  if (error) {
    logger.error('marketplace.browse.query_error', {
      error: error.message,
      details: error.details,
      hint: error.hint,
      errorCode: error.code,
      sort,
      search,
    });
    throw new Error(`Browse query failed: ${error.message}`);
  }
  listings = rawListings || [];

  // Fuzzy fallback: if full-text search returned 0 results, try ilike matching
  if (listings.length === 0 && search && search.trim()) {
    const trimmed = search.trim();
    let fuzzyQuery = supabaseAdmin
      .from('Listing')
      .select(LISTING_BROWSE_SELECT)
      .eq('status', 'active')
      .is('archived_at', null)
      .or(`title.ilike.${ilikeContains(trimmed)},description.ilike.${ilikeContains(trimmed)}`);

    // Re-apply bounding box
    if (south != null) fuzzyQuery = fuzzyQuery.gte('latitude', searchBounds.south);
    if (north != null) fuzzyQuery = fuzzyQuery.lte('latitude', searchBounds.north);
    if (west != null) fuzzyQuery = fuzzyQuery.gte('longitude', searchBounds.west);
    if (east != null) fuzzyQuery = fuzzyQuery.lte('longitude', searchBounds.east);

    // Re-apply filters
    if (category) fuzzyQuery = fuzzyQuery.eq('category', category);
    if (listingType) fuzzyQuery = fuzzyQuery.eq('listing_type', listingType);
    if (isFree === true || isFree === 'true') fuzzyQuery = fuzzyQuery.eq('is_free', true);
    if (isFree === false || isFree === 'false') fuzzyQuery = fuzzyQuery.eq('is_free', false);
    if (isWanted === true || isWanted === 'true') fuzzyQuery = fuzzyQuery.eq('is_wanted', true);
    if (condition) fuzzyQuery = fuzzyQuery.eq('condition', condition);
    if (layer) fuzzyQuery = fuzzyQuery.eq('layer', layer);
    if (trustOnly === true || trustOnly === 'true') fuzzyQuery = fuzzyQuery.eq('is_address_attached', true);
    if (minPrice != null) fuzzyQuery = fuzzyQuery.gte('price', parseFloat(minPrice));
    if (maxPrice != null) fuzzyQuery = fuzzyQuery.lte('price', parseFloat(maxPrice));
    fuzzyQuery = fuzzyQuery.or('expires_at.is.null,expires_at.gt.' + new Date().toISOString());

    fuzzyQuery = fuzzyQuery
      .order('created_at', { ascending: false })
      .limit(queryLimit);

    const { data: fuzzyData } = await fuzzyQuery;
    if (fuzzyData && fuzzyData.length > 0) {
      listings = fuzzyData;
      fuzzyMatch = true;
    }
  }

  listings = applyListingExclusions(listings, filters);
  if (remoteOnly) listings = listings.slice(0, fetchLimit);

  // 6a. Keep the located listings whose point, as this viewer is shown it, is
  //     in the box, and order "nearest" by the distance to that point, so neither
  //     depends on a stored point (locationPrivacy.js).
  if (!remoteOnly) {
    const placed = await applyLocationPrivacyWithSearchPoints(listings, userId);
    let located = listings
      .map((row, i) => ({
        row,
        point: placed[i].point,
        distance: sortByDistance ? shownDistanceMeters(placed[i].listing, refLat, refLng) : null,
      }))
      .filter(({ point }) => isPointInBounds(point, bounds));
    if (sortByDistance) {
      // ORDER BY distance ASC NULLS LAST, id ASC, with a (distance_meters, id) cursor
      const key = ({ distance, row }) => [distance ?? Infinity, String(row.id)];
      const compare = (a, b) => (a[0] - b[0]) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
      located.sort((a, b) => compare(key(a), key(b)));
      if (decodedCursor) {
        const after = [decodedCursor.distance_meters ?? Infinity, String(decodedCursor.id)];
        located = located.filter(c => compare(key(c), after) > 0);
      }
    }
    listings = located.slice(0, fetchLimit).map(({ row }) => row);
  }

  // 6b. Fetch remote (NULL-coordinate) listings when includeRemote is true
  if (includeRemote && !remoteOnly) {
    let remoteQuery = supabaseAdmin
      .from('Listing')
      .select(LISTING_BROWSE_SELECT)
      .eq('status', 'active')
      .is('archived_at', null)
      .is('latitude', null);

    // Apply the same filters
    if (category) remoteQuery = remoteQuery.eq('category', category);
    if (listingType) remoteQuery = remoteQuery.eq('listing_type', listingType);
    if (isFree === true || isFree === 'true') remoteQuery = remoteQuery.eq('is_free', true);
    if (isFree === false || isFree === 'false') remoteQuery = remoteQuery.eq('is_free', false);
    if (isWanted === true || isWanted === 'true') remoteQuery = remoteQuery.eq('is_wanted', true);
    if (condition) remoteQuery = remoteQuery.eq('condition', condition);
    if (layer) remoteQuery = remoteQuery.eq('layer', layer);
    if (trustOnly === true || trustOnly === 'true') remoteQuery = remoteQuery.eq('is_address_attached', true);
    if (minPrice != null) remoteQuery = remoteQuery.gte('price', parseFloat(minPrice));
    if (maxPrice != null) remoteQuery = remoteQuery.lte('price', parseFloat(maxPrice));
    remoteQuery = remoteQuery.or('expires_at.is.null,expires_at.gt.' + new Date().toISOString());
    if (_createdAfter) remoteQuery = remoteQuery.gte('created_at', _createdAfter);
    if (search && search.trim()) {
      remoteQuery = remoteQuery.textSearch('search_vector', search.trim(), { type: 'websearch' });
    }

    remoteQuery = remoteQuery
      .order('created_at', { ascending: false })
      .limit(parsedLimit);

    const { data: remoteListings, error: remoteErr } = await remoteQuery;
    let remoteFinal = (!remoteErr && remoteListings) ? remoteListings : [];

    // Fuzzy fallback for remote query
    if (remoteFinal.length === 0 && search && search.trim()) {
      const trimmed = search.trim();
      let fuzzyRemote = supabaseAdmin
        .from('Listing')
        .select(LISTING_BROWSE_SELECT)
        .eq('status', 'active')
        .is('archived_at', null)
        .is('latitude', null)
        .or(`title.ilike.${ilikeContains(trimmed)},description.ilike.${ilikeContains(trimmed)}`);

      if (category) fuzzyRemote = fuzzyRemote.eq('category', category);
      if (listingType) fuzzyRemote = fuzzyRemote.eq('listing_type', listingType);
      if (isFree === true || isFree === 'true') fuzzyRemote = fuzzyRemote.eq('is_free', true);
      if (isFree === false || isFree === 'false') fuzzyRemote = fuzzyRemote.eq('is_free', false);
      if (isWanted === true || isWanted === 'true') fuzzyRemote = fuzzyRemote.eq('is_wanted', true);
      if (condition) fuzzyRemote = fuzzyRemote.eq('condition', condition);
      if (layer) fuzzyRemote = fuzzyRemote.eq('layer', layer);
      if (trustOnly === true || trustOnly === 'true') fuzzyRemote = fuzzyRemote.eq('is_address_attached', true);
      if (minPrice != null) fuzzyRemote = fuzzyRemote.gte('price', parseFloat(minPrice));
      if (maxPrice != null) fuzzyRemote = fuzzyRemote.lte('price', parseFloat(maxPrice));
      fuzzyRemote = fuzzyRemote.or('expires_at.is.null,expires_at.gt.' + new Date().toISOString());

      fuzzyRemote = fuzzyRemote
        .order('created_at', { ascending: false })
        .limit(parsedLimit);

      const { data: fuzzyRemoteData } = await fuzzyRemote;
      if (fuzzyRemoteData && fuzzyRemoteData.length > 0) {
        remoteFinal = fuzzyRemoteData;
        fuzzyMatch = true;
      }
    }

    listings = listings.concat(applyListingExclusions(remoteFinal, filters));
  }

  // 7. Name the sellers
  await hydrateListingCreatorIdentities(listings);

  // 8. Get saved status
  const listingIds = listings.map(l => l.id);
  const savedIds = await getSavedListingIds(userId, listingIds);

  // 9. Normalize all rows
  listings = listings.map(row => normalizeListingRow(row, savedIds));

  // 10. Apply location privacy, then measure distances from the shown points
  listings = await applyLocationPrivacyBatch(listings, userId);
  if (refLat != null && refLng != null) {
    for (const listing of listings) listing.distance_meters = shownDistanceMeters(listing, refLat, refLng);
  }

  // 11. Determine hasMore and trim
  const hasMore = listings.length > parsedLimit;
  if (hasMore) listings = listings.slice(0, parsedLimit);

  // 12. Build next cursor
  const lastItem = listings.length > 0 ? listings[listings.length - 1] : null;
  const nextCursor = hasMore ? buildNextCursor(lastItem, sort, refLat, refLng) : null;

  // 13. Count (cached, run in background for first request)
  const cKey = countCacheKey(south, west, north, east, {
    category, listingType, isFree, isWanted, condition, minPrice, maxPrice, layer, trustOnly, search,
  });
  let totalInBounds = 0;
  let freeCount = 0;

  const cachedCount = _countCache.get(cKey);
  if (cachedCount) {
    totalInBounds = cachedCount.total;
    freeCount = cachedCount.free;
  } else {
    // Run count query asynchronously — don't block the response
    runCountQuery(south, west, north, east, {
      category, listingType, isFree, isWanted, condition, minPrice, maxPrice, layer, trustOnly, search,
    }, cKey).catch(err => logger.warn('marketplace.browse.count_error', { error: err.message }));

    // Use the number of items as a rough estimate for now
    totalInBounds = listings.length + (hasMore ? 1 : 0);
  }

  return {
    listings,
    pagination: {
      next_cursor: nextCursor,
      has_more: hasMore,
    },
    meta: {
      total_in_bounds: totalInBounds,
      free_count: freeCount,
      bounds_used: { south, west, north, east },
      fuzzy_match: fuzzyMatch,
    },
  };
}

// Background count query. It counts the listings whose point, as a signed-out
// viewer is shown it, is in the box: the cached counts are served to everyone.
async function runCountQuery(south, west, north, east, filterOpts, cacheKey) {
  const bounds = { south: Number(south), west: Number(west), north: Number(north), east: Number(east) };
  const searchBounds = widenBounds(bounds);
  const countShownInBounds = async (candidates) => {
    const { data, error } = await candidates.limit(AREA_COUNT_CANDIDATE_LIMIT);
    if (error) throw error;
    const placed = await applyLocationPrivacyWithSearchPoints(data || [], null);
    return placed.filter(({ point }) => isPointInBounds(point, bounds)).length;
  };

  let query = supabaseAdmin
    .from('Listing')
    .select('id, latitude, longitude, location_precision')
    .eq('status', 'active')
    .is('archived_at', null)
    .not('latitude', 'is', null)
    .not('longitude', 'is', null)
    .gte('latitude', searchBounds.south)
    .lte('latitude', searchBounds.north)
    .gte('longitude', searchBounds.west)
    .lte('longitude', searchBounds.east)
    .or('expires_at.is.null,expires_at.gt.' + new Date().toISOString());

  if (filterOpts.category) query = query.eq('category', filterOpts.category);
  if (filterOpts.listingType) query = query.eq('listing_type', filterOpts.listingType);
  if (filterOpts.isFree === true || filterOpts.isFree === 'true') query = query.eq('is_free', true);
  if (filterOpts.isFree === false || filterOpts.isFree === 'false') query = query.eq('is_free', false);
  if (filterOpts.isWanted === true || filterOpts.isWanted === 'true') query = query.eq('is_wanted', true);
  if (filterOpts.condition) query = query.eq('condition', filterOpts.condition);
  if (filterOpts.layer) query = query.eq('layer', filterOpts.layer);
  if (filterOpts.trustOnly === true || filterOpts.trustOnly === 'true') query = query.eq('is_address_attached', true);
  if (filterOpts.minPrice != null) query = query.gte('price', parseFloat(filterOpts.minPrice));
  if (filterOpts.maxPrice != null) query = query.lte('price', parseFloat(filterOpts.maxPrice));
  if (filterOpts.search && filterOpts.search.trim()) {
    query = query.textSearch('search_vector', filterOpts.search.trim(), { type: 'websearch' });
  }

  const total = await countShownInBounds(query);

  // Free count
  let freeQuery = supabaseAdmin
    .from('Listing')
    .select('id, latitude, longitude, location_precision')
    .eq('status', 'active')
    .is('archived_at', null)
    .eq('is_free', true)
    .not('latitude', 'is', null)
    .not('longitude', 'is', null)
    .gte('latitude', searchBounds.south)
    .lte('latitude', searchBounds.north)
    .gte('longitude', searchBounds.west)
    .lte('longitude', searchBounds.east)
    .or('expires_at.is.null,expires_at.gt.' + new Date().toISOString());

  const free = await countShownInBounds(freeQuery);

  _countCache.set(cacheKey, {
    total: total || 0,
    free: free || 0,
  }, COUNT_CACHE_TTL);
}

// ---------------------------------------------------------------------------
// discoverListings — curated sections for Discovery Mode
// ---------------------------------------------------------------------------

/**
 * Returns curated sections for the marketplace landing experience.
 * Runs multiple targeted queries in parallel.
 */
async function discoverListings({ lat, lng, radius = DEFAULT_DISCOVERY_RADIUS_METERS, userId }) {
  if (lat == null || lng == null) {
    throw new Error('lat and lng are required for discover');
  }

  const bounds = boundingBoxFromCenter(parseFloat(lat), parseFloat(lng), radius);
  const now = new Date();
  const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();

  const [freeNearby, justListed, nearbyDeals, byCategory, wantedNearby] = await Promise.all([
    // Free items nearby, sorted by distance — exclude remote
    browseListings({
      ...bounds,
      isFree: true,
      sort: 'nearest',
      limit: 8,
      userId,
      refLat: parseFloat(lat),
      refLng: parseFloat(lng),
      includeRemote: false,
    }),

    // Just listed (last 24h), sorted by newest — include remote
    browseListings({
      ...bounds,
      sort: 'newest',
      limit: 8,
      userId,
      refLat: parseFloat(lat),
      refLng: parseFloat(lng),
      _createdAfter: twentyFourHoursAgo,
      includeRemote: true,
    }),

    // Nearby deals (priced items, by distance) — exclude remote
    browseListings({
      ...bounds,
      isFree: false,
      sort: 'nearest',
      limit: 8,
      userId,
      refLat: parseFloat(lat),
      refLng: parseFloat(lng),
      includeRemote: false,
    }),

    // Category clusters
    buildCategoryClusters(bounds),

    // Wanted nearby — include remote
    browseListings({
      ...bounds,
      isWanted: true,
      sort: 'newest',
      limit: 5,
      userId,
      refLat: parseFloat(lat),
      refLng: parseFloat(lng),
      includeRemote: true,
    }),
  ]);

  // Get total active and free counts from the free query meta
  const totalActive = nearbyDeals.meta.total_in_bounds + freeNearby.meta.total_in_bounds;
  const freeCount = freeNearby.meta.free_count || freeNearby.listings.length;

  return {
    sections: {
      free_nearby: freeNearby.listings,
      just_listed: justListed.listings,
      nearby_deals: nearbyDeals.listings,
      by_category: byCategory,
      wanted_nearby: wantedNearby.listings,
    },
    total_active: totalActive,
    free_count: freeCount,
  };
}

/**
 * Build category cluster data: GROUP BY category with count, price range,
 * newest timestamp, and a representative image.
 */
async function buildCategoryClusters({ south, west, north, east }) {
  // Supabase JS client doesn't support GROUP BY, so we fetch a sample and
  // aggregate in JS: up to 200 recent active listings whose point, as a
  // signed-out viewer is shown it, is in bounds (the sections are cached for everyone).
  const bounds = { south, west, north, east };
  const searchBounds = widenBounds(bounds);
  const { data: candidates, error } = await supabaseAdmin
    .from('Listing')
    .select('id, latitude, longitude, location_precision, category, price, created_at, media_urls')
    .eq('status', 'active')
    .is('archived_at', null)
    .not('latitude', 'is', null)
    .not('longitude', 'is', null)
    .gte('latitude', searchBounds.south)
    .lte('latitude', searchBounds.north)
    .gte('longitude', searchBounds.west)
    .lte('longitude', searchBounds.east)
    .or('expires_at.is.null,expires_at.gt.' + new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(AREA_SEARCH_CANDIDATE_LIMIT);

  if (error) {
    logger.warn('marketplace.discover.cluster_error', { error: error.message });
    return [];
  }
  const placed = await applyLocationPrivacyWithSearchPoints(candidates || [], null);
  const listings = (candidates || []).filter((_, i) => isPointInBounds(placed[i].point, bounds)).slice(0, 200);

  // Aggregate by category
  const catMap = {};
  for (const l of (listings || [])) {
    if (!l.category) continue;
    if (!catMap[l.category]) {
      catMap[l.category] = {
        category: l.category,
        count: 0,
        price_min: null,
        price_max: null,
        newest_at: l.created_at,
        representative_image: null,
      };
    }
    const c = catMap[l.category];
    c.count++;

    if (l.price != null) {
      if (c.price_min === null || l.price < c.price_min) c.price_min = l.price;
      if (c.price_max === null || l.price > c.price_max) c.price_max = l.price;
    }

    if (l.created_at > c.newest_at) c.newest_at = l.created_at;

    if (!c.representative_image && Array.isArray(l.media_urls) && l.media_urls.length > 0) {
      c.representative_image = resolveStoredMediaUrl(l.media_urls[0]);
    }
  }

  // Return sorted by count descending, top 6
  return Object.values(catMap)
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);
}

// ---------------------------------------------------------------------------
// searchListings — location-aware search with auto-expand
// ---------------------------------------------------------------------------

/**
 * Search listings within bounds. If 0 results, auto-expands bounds by 2x
 * and retries once.
 */
async function searchListings({
  query: searchQuery,
  south, west, north, east,
  category, listingType, isFree, isWanted, condition,
  minPrice, maxPrice, layer, trustOnly,
  sort = 'newest',
  cursor,
  limit = 30,
  userId,
  refLat, refLng,
}) {
  if (!searchQuery || searchQuery.trim().length < 2) {
    throw new Error('Search query must be at least 2 characters');
  }

  const result = await browseListings({
    south, west, north, east,
    category, listingType, isFree, isWanted, condition,
    minPrice, maxPrice, layer, trustOnly,
    search: searchQuery,
    sort, cursor, limit, userId, refLat, refLng,
  });

  // Auto-expand if zero results and no cursor (first page only)
  if (result.listings.length === 0 && !cursor) {
    const latCenter = (parseFloat(south) + parseFloat(north)) / 2;
    const lngCenter = (parseFloat(west) + parseFloat(east)) / 2;
    const latSpan = parseFloat(north) - parseFloat(south);
    const lngSpan = parseFloat(east) - parseFloat(west);

    const expandedResult = await browseListings({
      south: latCenter - latSpan,
      west: lngCenter - lngSpan,
      north: latCenter + latSpan,
      east: lngCenter + lngSpan,
      category, listingType, isFree, isWanted, condition,
      minPrice, maxPrice, layer, trustOnly,
      search: searchQuery,
      sort, cursor, limit, userId, refLat, refLng,
    });

    expandedResult.meta.expanded = true;
    return expandedResult;
  }

  return result;
}

// ---------------------------------------------------------------------------
// autocompleteListings — lightweight title + category matches
// ---------------------------------------------------------------------------

/**
 * Fast autocomplete for the search dropdown. Returns distinct matching titles
 * and matching categories.
 */
async function autocompleteListings({ query: searchQuery, lat, lng, limit = 5 }) {
  if (!searchQuery || searchQuery.trim().length < 1) {
    return { titles: [], categories: [] };
  }

  const cleanQuery = searchQuery.trim();
  const parsedLimit = Math.min(Number(limit) || 5, 10);

  // Title matches
  let titleQuery = holdingWords(supabaseAdmin
    .from('Listing')
    .select('title, id, latitude, longitude, location_precision')
    .eq('status', 'active')
    .is('archived_at', null), typedWords(cleanQuery), ['title'])
    .or('expires_at.is.null,expires_at.gt.' + new Date().toISOString());

  // If location provided, prefer nearby results: listings whose point, as a
  // signed-out viewer is shown it, is in the box (read from the widened box).
  let bounds = null;
  if (lat != null && lng != null) {
    bounds = boundingBoxFromCenter(parseFloat(lat), parseFloat(lng), 16000);
    const searchBounds = widenBounds(bounds);
    titleQuery = titleQuery
      .gte('latitude', searchBounds.south)
      .lte('latitude', searchBounds.north)
      .gte('longitude', searchBounds.west)
      .lte('longitude', searchBounds.east);
  }
  // Fetch extra for deduplication
  titleQuery = titleQuery.limit(bounds ? AREA_SEARCH_CANDIDATE_LIMIT : parsedLimit * 3);

  const { data: candidates, error: titleErr } = await titleQuery;

  if (titleErr) {
    logger.warn('marketplace.autocomplete.title_error', { error: titleErr.message });
  }
  let titleRows = candidates || [];
  if (bounds) {
    const placed = await applyLocationPrivacyWithSearchPoints(titleRows, null);
    titleRows = titleRows.filter((_, i) => isPointInBounds(placed[i].point, bounds));
  }

  // Deduplicate titles (case-insensitive)
  const seen = new Set();
  const titles = [];
  for (const row of (titleRows || [])) {
    const lower = row.title.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      titles.push(row.title);
      if (titles.length >= parsedLimit) break;
    }
  }

  // Category matches — uses shared LISTING_CATEGORIES from constants/marketplace
  const matchingCategories = LISTING_CATEGORIES.filter(cat =>
    cat.replace(/_/g, ' ').includes(cleanQuery.toLowerCase()) ||
    cleanQuery.toLowerCase().includes(cat.replace(/_/g, ' '))
  );

  return { titles, categories: matchingCategories };
}

// ---------------------------------------------------------------------------
// Area searches for the RPC-backed routes (routes/listings.js)
// ---------------------------------------------------------------------------

/**
 * Applies location privacy for the viewer to stored rows read from a widened
 * box (locationPrivacy.widenBounds) and keeps those whose search point is inside
 * `bounds`, in their order. As in browse, it leaves out what the viewer hid and
 * the listings of people they muted or are blocked from (either way).
 */
async function showListingsInBounds(rows, viewerUserId, bounds) {
  const shown = await applyMuteAndBlockFilters(rows, viewerUserId);
  const placed = await applyLocationPrivacyWithSearchPoints(shown, viewerUserId);
  return placed.filter(({ point }) => isPointInBounds(point, bounds)).map(({ listing }) => listing);
}

/**
 * Picks, from stored rows read from a widened radius (locationPrivacy.widenRadiusMeters),
 * remote listings and those whose search point, as the viewer is shown it, is
 * within radiusMeters of (latitude, longitude). Each comes with the distance to
 * its shown point (null without one). sortByDistance orders by that distance
 * (none last), then newest; otherwise the rows keep their order. The rows are
 * returned as stored: normalize them, then apply location privacy. As in browse,
 * it leaves out what the viewer hid and the listings of people they muted or are
 * blocked from (either way).
 *
 * @returns {Promise<Array<{ row: object, distanceMeters: ?number }>>}
 */
async function pickListingsWithinRadius(rows, viewerUserId, { latitude, longitude, radiusMeters, sortByDistance = false }) {
  const shown = await applyMuteAndBlockFilters(rows, viewerUserId);
  const placed = await applyLocationPrivacyWithSearchPoints(shown, viewerUserId);
  const picked = [];
  placed.forEach(({ listing, point }, i) => {
    if (point && haversineDistance(latitude, longitude, point.latitude, point.longitude) > radiusMeters) return;
    const distance = shownDistanceMeters(listing, latitude, longitude);
    picked.push({ row: shown[i], distanceMeters: distance == null ? null : Math.round(distance) });
  });
  if (sortByDistance) {
    picked.sort((a, b) => ((a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity))
      || String(b.row.created_at).localeCompare(String(a.row.created_at))
      || String(a.row.id).localeCompare(String(b.row.id)));
  }
  return picked;
}

// Boxes searched, in degrees either side of the center, for the point to
// suggest when an area has no listings.
const NEAREST_LISTING_SEARCH_SPANS = [0.1, 0.5, 2, 10];

/**
 * The point to suggest when a map area has no listings: the shown point nearest
 * to (latitude, longitude) among listings shown on a map, or null. It is chosen
 * by shown points only, so the answer says nothing about a stored point.
 */
async function findNearestListingPoint({ latitude, longitude, viewerUserId }) {
  for (const span of NEAREST_LISTING_SEARCH_SPANS) {
    const bounds = {
      south: Math.max(latitude - span, -90),
      west: longitude - span,
      north: Math.min(latitude + span, 90),
      east: longitude + span,
    };
    const searchBounds = widenBounds(bounds);
    const { data, error } = await supabaseAdmin
      .from('Listing')
      .select('id, user_id, latitude, longitude, location_precision')
      .eq('status', 'active')
      .is('archived_at', null)
      .in('location_precision', ['exact_place', 'approx_area'])
      .gte('latitude', searchBounds.south)
      .lte('latitude', searchBounds.north)
      .gte('longitude', searchBounds.west)
      .lte('longitude', searchBounds.east)
      .or('expires_at.is.null,expires_at.gt.' + new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(AREA_SEARCH_CANDIDATE_LIMIT);
    if (error) {
      logger.warn('marketplace.nearest_listing.error', { error: error.message });
      return null;
    }

    let nearest = null;
    let nearestDistance = Infinity;
    for (const listing of await showListingsInBounds(data || [], viewerUserId, bounds)) {
      const distance = shownDistanceMeters(listing, latitude, longitude);
      if (distance != null && distance < nearestDistance) {
        nearest = listing;
        nearestDistance = distance;
      }
    }
    if (nearest) return { latitude: nearest.latitude, longitude: nearest.longitude };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  resolveStoredMediaUrl,
  AREA_SEARCH_CANDIDATE_LIMIT,
  browseListings,
  discoverListings,
  searchListings,
  autocompleteListings,
  findNearestListingPoint,
  pickListingsWithinRadius,
  showListingsInBounds,
  // Exported for testing / reuse
  normalizeListingRow,
  boundingBoxFromCenter,
  invalidateFilterCache,
  haversineDistance,
  getSavedListingIds,
  getMuteAndBlockFilters,
  applyListingExclusions,
  applyMuteAndBlockFilters,
};
