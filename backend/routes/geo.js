// CST-01: every endpoint here proxies a per-request billed geocoding API.
// They were previously mounted unauthenticated and unmetered, so anyone with
// curl could run up the bill indefinitely. All of them are now metered.
//
// Authentication is deliberately NOT the control on /autocomplete and
// /resolve. The signed-out acquisition funnel runs on exactly those two:
// /start renders StartFunnel -> components/place/AddressAutocomplete ("public
// typeahead for the signed-out funnel"), and the iOS and Android launch
// screens do the same. Requiring a session there 401s every keystroke on the
// public landing page — and on web the 401 triggers the client's
// refresh-then-redirect, throwing anonymous visitors to /login. The
// denial-of-wallet control is the meter, so anonymous callers keep access at a
// tighter per-IP daily budget, and their Mapbox calls together share an hourly
// one (services/geo/signedOutBudget.js). /reverse has no signed-out caller and
// still requires a session, and so do the place-tag routes (/places/nearby,
// /places/search): only the signed-in composers call them.
const express = require('express');
const crypto = require('crypto');
const logger = require('../utils/logger');
const { geoCache } = require('../utils/geoCache');
const geoProvider = require('../services/geo');
const signedOutBudget = require('../services/geo/signedOutBudget');
const venues = require('../services/geo/venues');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const { geocodeLimiter } = require('../middleware/rateLimiter');
const { namesAgree } = require('../utils/businessTieRule');
const { HIDDEN_ADDRESS_TYPES } = require('../utils/businessConstants');
const supabaseAdmin = require('../config/supabaseAdmin');
const router = express.Router();

/** Label for geo provider in log events. */
const providerLabel = 'geo_provider';

/**
 * Hash an IP address for privacy-safe logging.
 */
function hashIp(req) {
  const raw = req.ip || req.connection?.remoteAddress || 'unknown';
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12);
}

/**
 * Redact a query string to first 3 characters for privacy.
 */
function redactQuery(q) {
  if (!q || typeof q !== 'string') return '';
  return q.slice(0, 3) + (q.length > 3 ? '***' : '');
}

/**
 * Log a geo response and return elapsed ms.
 */
function logResponse(startTime, fields) {
  const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
  const responseTimeMs = Math.round(elapsed * 100) / 100;
  logger.info('geo_response', { response_time_ms: responseTimeMs, ...fields });
  return responseTimeMs;
}

// ── GET /geo/autocomplete?q=...[&lat=..&lng=..][&kind=address] ──
// lat/lng (optional) favor suggestions near a point, e.g. the caller's own home;
// a typed street address lists the nearest first. They are rounded to about a
// kilometer before they reach the cache key or the provider: a bias needs no
// more, and the exact point stays here. kind=address (optional) keeps street
// addresses only, for fields that hold a house number and street.

router.get('/autocomplete', optionalAuth, geocodeLimiter, async (req, res) => {
  const startTime = process.hrtime.bigint();
  const ipHash = hashIp(req);
  const q = (req.query.q || '').toString().trim();
  const lat = parseFloat(req.query.lat);
  const lng = parseFloat(req.query.lng ?? req.query.lon);
  const near = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { lat: Number(lat.toFixed(2)), lng: Number(lng.toFixed(2)) }
    : null;
  const addressOnly = req.query.kind === 'address';

  logger.info('geo_request', {
    endpoint: '/geo/autocomplete',
    method: 'GET',
    query_redacted: redactQuery(q),
    ip_hash: ipHash,
  });

  try {
    if (q.length < 3) {
      logResponse(startTime, {
        endpoint: '/geo/autocomplete',
        status: 200,
        result_count: 0,
        provider: 'none',
        cache_hit: false,
      });
      return res.json({ suggestions: [] });
    }

    // Check route-level cache
    const cacheKey = 'ac:' + q.toLowerCase()
      + (addressOnly ? ':address' : '')
      + (near ? `:${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : '');
    const cached = geoCache.get(cacheKey);
    if (cached) {
      logResponse(startTime, {
        endpoint: '/geo/autocomplete',
        status: 200,
        result_count: cached.suggestions.length,
        provider: providerLabel,
        cache_hit: true,
      });
      return res.json(cached);
    }

    if (!req.user && !signedOutBudget.take()) {
      logResponse(startTime, {
        endpoint: '/geo/autocomplete',
        status: 429,
        result_count: 0,
        provider: 'none',
        cache_hit: false,
      });
      return signedOutBudget.refuse(res, 'Address suggestions are busy right now. Please try again in a few minutes.');
    }

    const result = await geoProvider.autocomplete(q, {
      limit: 6,
      country: 'us',
      ...(near ? { proximity: near } : {}),
      ...(addressOnly ? { types: 'address' } : {}),
    });

    // Back-compat: map NormalizedSuggestion → legacy shape so existing
    // clients that expect { place_id, label, center: [lng,lat], context, ... }
    // continue to work during the migration window.
    const { nearestFirst } = require('../services/businessMap/suggest');
    const legacySuggestions = nearestFirst(result.suggestions, { q, near }).map((s) => ({
      place_id: s.suggestion_id,
      label: s.label,
      center: s.center ? [s.center.lng, s.center.lat] : undefined,
      text: s.primary_text,
      // New fields available for updated clients:
      suggestion_id: s.suggestion_id,
      primary_text: s.primary_text,
      secondary_text: s.secondary_text,
      kind: s.kind,
    }));

    const responseBody = { suggestions: legacySuggestions };
    geoCache.set(cacheKey, responseBody, 60_000); // 60s TTL

    logResponse(startTime, {
      endpoint: '/geo/autocomplete',
      status: 200,
      result_count: legacySuggestions.length,
      provider: providerLabel,
      cache_hit: false,
    });

    res.json(responseBody);
  } catch (e) {
    logResponse(startTime, {
      endpoint: '/geo/autocomplete',
      status: 500,
      result_count: 0,
      provider: providerLabel,
      cache_hit: false,
    });
    // The provider's detail (a missing key, an upstream error) stays in the log.
    logger.warn('geo_failure', { endpoint: '/geo/autocomplete', error: e.message });
    res.status(500).json({ error: 'Server error' });
  }
});

// ── POST /geo/resolve { suggestion_id } ──────────────────────

router.post('/resolve', optionalAuth, geocodeLimiter, async (req, res) => {
  const startTime = process.hrtime.bigint();
  const ipHash = hashIp(req);
  const suggestionId = (req.body?.suggestion_id || '').toString().trim();

  logger.info('geo_request', {
    endpoint: '/geo/resolve',
    method: 'POST',
    query_redacted: redactQuery(suggestionId),
    ip_hash: ipHash,
  });

  try {
    if (!suggestionId) {
      logResponse(startTime, {
        endpoint: '/geo/resolve',
        status: 400,
        result_count: 0,
        provider: 'none',
        cache_hit: false,
      });
      return res.status(400).json({ error: 'suggestion_id is required' });
    }

    // Check route-level cache
    const cacheKey = 'rs:' + suggestionId;
    const cached = geoCache.get(cacheKey);
    if (cached) {
      logResponse(startTime, {
        endpoint: '/geo/resolve',
        status: 200,
        result_count: 1,
        provider: providerLabel,
        cache_hit: true,
      });
      return res.json(cached);
    }

    // Counted whenever this route's cache misses, though the provider usually
    // answers from its own copy of the suggestion: only signed-in screens call
    // /resolve, so a signed-out caller here is a script.
    if (!req.user && !signedOutBudget.take()) {
      logResponse(startTime, {
        endpoint: '/geo/resolve',
        status: 429,
        result_count: 0,
        provider: 'none',
        cache_hit: false,
      });
      return signedOutBudget.refuse(res, 'Address lookups are busy right now. Please try again in a few minutes.');
    }

    const normalized = await geoProvider.resolve(suggestionId);
    const responseBody = { normalized };
    geoCache.set(cacheKey, responseBody, 600_000); // 600s TTL

    logResponse(startTime, {
      endpoint: '/geo/resolve',
      status: 200,
      result_count: 1,
      provider: providerLabel,
      cache_hit: false,
    });

    res.json(responseBody);
  } catch (e) {
    logResponse(startTime, {
      endpoint: '/geo/resolve',
      status: 500,
      result_count: 0,
      provider: providerLabel,
      cache_hit: false,
    });
    // The provider's detail (a missing key, an upstream error) stays in the log.
    logger.warn('geo_failure', { endpoint: '/geo/resolve', error: e.message });
    res.status(500).json({ error: 'Server error' });
  }
});

// ── GET /geo/reverse?lat=..&lon=.. ───────────────────────────

router.get('/reverse', verifyToken, geocodeLimiter, async (req, res) => {
  const startTime = process.hrtime.bigint();
  const ipHash = hashIp(req);

  logger.info('geo_request', {
    endpoint: '/geo/reverse',
    method: 'GET',
    query_redacted: `lat=${redactQuery(req.query.lat)}&lon=${redactQuery(req.query.lon)}`,
    ip_hash: ipHash,
  });

  try {
    const lat = parseFloat(req.query.lat);
    const lon = parseFloat(req.query.lon);

    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      logResponse(startTime, {
        endpoint: '/geo/reverse',
        status: 400,
        result_count: 0,
        provider: 'none',
        cache_hit: false,
      });
      return res.status(400).json({ error: 'lat and lon are required numbers' });
    }

    // Check cache — round to 4 decimal places (~11m precision)
    const cacheKey = 'rv:' + lat.toFixed(4) + ':' + lon.toFixed(4);
    const cached = geoCache.get(cacheKey);
    if (cached) {
      logResponse(startTime, {
        endpoint: '/geo/reverse',
        status: 200,
        result_count: 1,
        provider: providerLabel,
        cache_hit: true,
      });
      return res.json(cached);
    }

    const normalized = await geoProvider.reverseGeocode(lat, lon);
    const responseBody = { normalized };
    geoCache.set(cacheKey, responseBody, 300_000); // 300s TTL

    logResponse(startTime, {
      endpoint: '/geo/reverse',
      status: 200,
      result_count: 1,
      provider: providerLabel,
      cache_hit: false,
    });

    res.json(responseBody);
  } catch (e) {
    const status = e.message?.includes('No address found') ? 404 : 500;
    logResponse(startTime, {
      endpoint: '/geo/reverse',
      status,
      result_count: 0,
      provider: providerLabel,
      cache_hit: false,
    });
    if (status === 500) logger.warn('geo_failure', { endpoint: '/geo/reverse', error: e.message });
    res.status(status).json({ error: status === 404 ? e.message : 'Server error' });
  }
});

/** Of these businesses, the ones that keep their address to themselves; all of them when that can't be read. */
async function keepingTheirAddress(businessIds) {
  if (!businessIds.length) return new Set();
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('business_user_id, location_type, show_exact_location')
    .in('business_user_id', businessIds).eq('is_active', true);
  if (error) logger.warn('geo_failure', { endpoint: '/geo/places', source: 'private addresses', error: error.message });
  return new Set(error ? businessIds
    : (data || []).filter((l) => HIDDEN_ADDRESS_TYPES.has(l.location_type) && l.show_exact_location !== true).map((l) => l.business_user_id));
}

/**
 * The venues without the shops the business map hides (closed, no business), knows by another name or elsewhere by now,
 * or whose business serves an area or keeps its address to itself. All of them when that can't be read.
 */
async function stillThere(places) {
  const { osmListingIdFromRef } = require('../services/businessMap/osmFallback');
  const ex = await require('../services/businessMap/exclusions').current().catch(() => null);
  if (!ex || !places.length) return places;
  const around = (ex.taken || []).filter((was) => places.some((place) => metersApart(was, place.center) < SAME_PLACE_M));
  const venuesHere = places.map((place) => ({ id: osmListingIdFromRef(place.place_id), name: place.name, ...place.center }));
  const claimedBy = [...around, ...venuesHere].map(({ id }) => ex.claimed.get(id)).filter(Boolean);
  const theirOwn = await keepingTheirAddress([...new Set(claimedBy)]);
  // One listed twice is still there: its other listing says so.
  const isGone = (was) => {
    const now = ex.overrides.get(was.id);
    return (ex.suppressed.has(was.id) && !ex.twice?.has(was.id)) || theirOwn.has(ex.claimed.get(was.id)) || now?.serves_area === true
      || Boolean(now?.name && !namesAgree(now.name, was.name)) || (now?.lat != null && metersApart(was, now) > SAME_PLACE_M);
  };
  const gone = around.filter(isGone);
  return places.filter((place, i) => !isGone(venuesHere[i])
    && !gone.some((was) => metersApart(was, place.center) < SAME_PLACE_M && namesAgree(was.name, place.name)));
}

// ── GET /geo/places/nearby?lat=..&lng=.. ─────────────────────
// The place-tag picker's NEARBY list: named venues around the point (OpenStreetMap, services/geo/venues.js)
// and the town or city it's in (Mapbox) as the fallback row. `loading: true` while a new area's venues are
// still on their way (the app asks again); `attribution` is the credit the picker shows under OSM rows.

router.get('/places/nearby', verifyToken, geocodeLimiter, async (req, res) => {
  const startTime = process.hrtime.bigint();
  const ipHash = hashIp(req);
  const rawLng = req.query.lng ?? req.query.lon; // accept `lon` alias

  logger.info('geo_request', {
    endpoint: '/geo/places/nearby',
    method: 'GET',
    query_redacted: `lat=${redactQuery(req.query.lat)}&lng=${redactQuery(rawLng)}`,
    ip_hash: ipHash,
  });

  try {
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(rawLng);

    // Range-check too: out-of-range coords would burn a billable Mapbox call
    // and an Overpass query only to surface an upstream error as a 500.
    if (!Number.isFinite(lat) || !Number.isFinite(lng)
      || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      logResponse(startTime, {
        endpoint: '/geo/places/nearby',
        status: 400,
        result_count: 0,
        provider: 'none',
        cache_hit: false,
      });
      return res.status(400).json({ error: 'lat and lng are required numbers' });
    }

    // Check cache — round to 4 decimal places (~11m precision)
    const cacheKey = 'pn:' + lat.toFixed(4) + ':' + lng.toFixed(4);
    const cached = geoCache.get(cacheKey);
    if (cached) {
      logResponse(startTime, {
        endpoint: '/geo/places/nearby',
        status: 200,
        result_count: cached.places.length,
        provider: providerLabel,
        cache_hit: true,
      });
      return res.json(cached);
    }

    const [found, town] = await Promise.allSettled([
      venues.venuesNear({ latitude: lat, longitude: lng }),
      geoProvider.localityAt(lat, lng),
    ]);
    // The provider's detail (a missing key, an upstream error) stays in the log.
    if (found.status === 'rejected') {
      logger.warn('geo_failure', { endpoint: '/geo/places/nearby', source: 'venues', error: found.reason?.message });
    }
    if (town.status === 'rejected') {
      logger.warn('geo_failure', { endpoint: '/geo/places/nearby', source: 'locality', error: town.reason?.message });
    }
    if (found.status === 'rejected' && town.status === 'rejected') throw found.reason;

    const nearby = found.status === 'fulfilled' ? found.value : { places: [], loading: false, attribution: null };
    const responseBody = {
      places: await stillThere(nearby.places),
      locality: town.status === 'fulfilled' ? town.value ?? null : null,
      loading: nearby.loading,
      attribution: nearby.attribution,
    };
    // A list still loading is asked again in a moment and must not be served from the cache.
    if (!nearby.loading) geoCache.set(cacheKey, responseBody, 120_000); // 120s TTL

    logResponse(startTime, {
      endpoint: '/geo/places/nearby',
      status: 200,
      result_count: responseBody.places.length,
      provider: providerLabel,
      cache_hit: false,
    });

    res.json(responseBody);
  } catch (e) {
    logResponse(startTime, {
      endpoint: '/geo/places/nearby',
      status: 500,
      result_count: 0,
      provider: providerLabel,
      cache_hit: false,
    });
    logger.warn('geo_failure', { endpoint: '/geo/places/nearby', error: e?.message });
    res.status(500).json({ error: 'Server error' });
  }
});

// ── GET /geo/places/search?q=..&lat=..&lng=.. ────────────────
// Place-tag picker search: the first venues near the point whose name matches (services/geo/venues.js) and the
// businesses there that hold the words (on Pantopus, and the listings: businessMap/suggest.js, placesToTag), then
// Mapbox's towns, addresses and any points of interest it still has, then the rest of the venues. lat/lng are
// optional proximity hints; without them only Mapbox answers.

const SAME_PLACE_M = 150;
const SIDE_BY_SIDE_M = 60;
// A business farther than this (about 31 miles) isn't where somebody is.
const TAG_WITHIN_M = 50_000;
// How many venues a search lists ahead of Mapbox's towns and addresses (all a search listed until November 17, 2026).
const VENUES_BEFORE_MAPBOX = 8;

function metersApart(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

router.get('/places/search', verifyToken, geocodeLimiter, async (req, res) => {
  const startTime = process.hrtime.bigint();
  const ipHash = hashIp(req);
  const q = (req.query.q || '').toString().trim();

  logger.info('geo_request', {
    endpoint: '/geo/places/search',
    method: 'GET',
    query_redacted: redactQuery(q),
    ip_hash: ipHash,
  });

  try {
    if (q.length < 2) {
      logResponse(startTime, {
        endpoint: '/geo/places/search',
        status: 200,
        result_count: 0,
        provider: 'none',
        cache_hit: false,
      });
      return res.json({ places: [] });
    }

    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng ?? req.query.lon); // accept `lon` alias
    // Proximity is an optional hint — silently drop out-of-range coords
    // instead of forwarding them to Mapbox (which would 4xx the search).
    const hasProximity = Number.isFinite(lat) && Number.isFinite(lng)
      && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

    const cacheKey = 'ps:' + q.toLowerCase()
      + ':' + (hasProximity ? lat.toFixed(4) : '_')
      + ':' + (hasProximity ? lng.toFixed(4) : '_');
    const cached = geoCache.get(cacheKey);
    if (cached) {
      logResponse(startTime, {
        endpoint: '/geo/places/search',
        status: 200,
        result_count: cached.places.length,
        provider: providerLabel,
        cache_hit: true,
      });
      return res.json(cached);
    }

    const { placesToTag, nearestFirst } = require('../services/businessMap/suggest');
    const [named, mapbox, businesses] = await Promise.allSettled([
      hasProximity ? venues.searchVenues({ q, latitude: lat, longitude: lng }) : { places: [], attribution: null },
      geoProvider.searchPlaces(q, hasProximity ? { lat, lng, limit: 8 } : { limit: 8 }),
      hasProximity ? placesToTag({ q, center: { lat, lng }, withinM: TAG_WITHIN_M }) : { places: [], complete: true },
    ]);
    if (named.status === 'rejected') {
      logger.warn('geo_failure', { endpoint: '/geo/places/search', source: 'venues', error: named.reason?.message });
    }
    if (mapbox.status === 'rejected') {
      logger.warn('geo_failure', { endpoint: '/geo/places/search', source: 'mapbox', error: mapbox.reason?.message });
    }
    if (businesses.status === 'rejected') {
      logger.warn('geo_failure', { endpoint: '/geo/places/search', source: 'businesses', error: businesses.reason?.message });
    }
    // Mapbox failing is an error unless the venues search ran and answered.
    if (mapbox.status === 'rejected' && (!hasProximity || named.status === 'rejected')) throw mapbox.reason;

    const baseVenues = named.status === 'fulfilled' ? await stillThere(named.value.places) : [];
    // One shop under two spellings ("Starbucks", "Starbucks Coffee Company") is one row, when they stand side by side.
    const more = (businesses.status === 'fulfilled' ? businesses.value.places : []).filter((b) => !baseVenues.some((v) => {
      const apart = metersApart(v.center, b.center);
      return (apart < SAME_PLACE_M && v.name.toLowerCase() === String(b.name).toLowerCase())
        || (apart < SIDE_BY_SIDE_M && namesAgree(v.name, b.name));
    }));
    const venueRows = [...baseVenues, ...more]
      .sort((a, b) => (a.distance_m ?? Infinity) - (b.distance_m ?? Infinity));
    // A Mapbox point of interest the venues already list (same name, a few doors away) is shown once, and a
    // street address reads as one ("Address · Portland, Oregon 97205", a house icon), never like a venue.
    const mapboxPlaces = nearestFirst(mapbox.status === 'fulfilled' ? mapbox.value.places : [], { q, near: hasProximity ? { lat, lng } : null });
    const mapboxRows = mapboxPlaces.filter((place) => !(
      place.kind === 'poi' && venueRows.some((venue) => venue.name.toLowerCase() === String(place.name).toLowerCase()
        && metersApart(venue.center, place.center) < SAME_PLACE_M)))
      .map((place) => (place.kind === 'address' ? { ...place, category: 'Address', icon: 'address' } : place));
    // The first venues, then Mapbox's rows, then the rest of the venues: a town or an address stays where it was
    // while a search listed 8 venues at most ("camas" finds 25 venues, and the town itself must not be row 26).
    const responseBody = {
      places: [...venueRows.slice(0, VENUES_BEFORE_MAPBOX), ...mapboxRows, ...venueRows.slice(VENUES_BEFORE_MAPBOX)],
    };
    if (venueRows.length > 0) responseBody.attribution = named.value?.attribution ?? null;
    // Businesses that came too late are there for the next ask.
    if (businesses.status === 'fulfilled' && businesses.value.complete) geoCache.set(cacheKey, responseBody, 60_000); // 60s TTL

    logResponse(startTime, {
      endpoint: '/geo/places/search',
      status: 200,
      result_count: responseBody.places.length,
      provider: providerLabel,
      cache_hit: false,
    });

    res.json(responseBody);
  } catch (e) {
    logResponse(startTime, {
      endpoint: '/geo/places/search',
      status: 500,
      result_count: 0,
      provider: providerLabel,
      cache_hit: false,
    });
    // The provider's detail (a missing key, an upstream error) stays in the log.
    logger.warn('geo_failure', { endpoint: '/geo/places/search', error: e?.message });
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
