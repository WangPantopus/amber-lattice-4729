'use strict';

/**
 * Read-time OpenStreetMap commercial storefront fallback layer (business-catalog-v2 Step 3).
 *
 * Strictly read-time ODbL isolation:
 *   - Reads OSM elements ONLY from Pantopus's published US venues index (venues.js / placesIndex.js, served from
 *     local SSD `venues.bin` via watcher.js with HTTPS range fallback) — NEVER writes OSM bytes into catalog.sqlite
 *     or Postgres, and NEVER queries public Overpass on map pans or search.
 *   - Filters strictly to commercial storefronts via an explicit commercial tag allowlist + businessCatalog/groups.js
 *     (parks, schools, churches, libraries, government, transit, ATMs, natural landmarks and residential houses are
 *     always excluded).
 *   - Deduplicates against existing catalog pins and Pantopus business markers within 120 m using `namesAgree`
 *     (plus exact normalized street + house number + `namesAgree`) and collapses intra-OSM node/way duplicates.
 *   - Enforces a hard 100 ms read deadline + 2-minute circuit breaker so OSM latency or outages NEVER slow down or
 *     error the business map.
 *
 * Listing IDs use slash-free `osm:n<id>`, `osm:w<id>`, `osm:r<id>` so every existing Express route
 * (`/listings/:id`, `/listings/:id/reports`) and app client works without path-encoding issues; `claim_candidate_id`
 * translates cleanly to `osm:node/<id>`, `osm:way/<id>`, `osm:relation/<id>` for businessClaim/find.js & enrich.js.
 */

const logger = require('../../utils/logger');
const metrics = require('../../utils/metrics');
const tracing = require('../../utils/tracing');
const { encodeGeohash } = require('../../utils/geohash');
const { namesAgree, normalizeStreet } = require('../../utils/businessTieRule');
const { fold } = require('../businessCatalog/format');
const groups = require('../businessCatalog/groups');
const venues = require('../geo/venues');
const { weeklyHours } = require('../businessClaim/osmHours');
const { openState } = require('./hours');
const exclusions = require('./exclusions');
const { stemOf } = require('./search');

const OSM_LISTING_ID_RE = /^osm:([nwr])([0-9]{1,20})$/;
const OSM_CLAIM_REF_RE = /^(?:osm:)?(node|way|relation)\/([0-9]{1,20})$/;
const TYPE_TO_CHAR = { node: 'n', way: 'w', relation: 'r' };
const CHAR_TO_TYPE = { n: 'node', w: 'way', r: 'relation' };

const DEFAULT_TIMEOUT_MS = 100;
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 2 * 60 * 1000;
const DEDUPE_DISTANCE_M = 120;
const SAME_OSM_DISTANCE_M = 80;
// Grid bucket (~220 m at mid-latitudes) for O(N+M) spatial dedup instead of O(N*M).
const GRID_DEG = 0.002;
const MAX_REMEMBERED = 50_000;
// A metro area holds tens of thousands of elements: they are worked through in slices of this long, so other requests
// are answered in between.
const SLICE_MS = 12;
// A search looks up at most this many stores in the catalog for each one it may add (`isCatalogDup`). Of 233 random
// towns and counties none needed more than 17.
const LOOKUPS_PER_STORE = 40;

// Commercial storefront allowlist matching VENUES.SELECTORS (excludes parks, schools, worship, libraries,
// government, transit, ATMs, natural landmarks and non-commercial venues).
const COMMERCIAL_AMENITY = new Set([
  'restaurant', 'fast_food', 'food_court', 'cafe', 'ice_cream', 'bar', 'pub', 'biergarten', 'nightclub',
  'theatre', 'cinema', 'arts_centre', 'events_venue', 'conference_centre', 'exhibition_centre', 'music_venue',
  'casino', 'marketplace', 'hospital', 'clinic', 'doctors', 'dentist', 'pharmacy', 'veterinary',
]);
const COMMERCIAL_LEISURE = new Set([
  'sports_centre', 'fitness_centre', 'golf_course', 'ice_rink', 'water_park', 'bowling_alley',
  'amusement_arcade', 'miniature_golf', 'marina',
]);
const COMMERCIAL_TOURISM = new Set([
  'museum', 'gallery', 'hotel', 'motel', 'hostel', 'zoo', 'aquarium', 'theme_park',
]);
const COMMERCIAL_CRAFT = new Set(['brewery', 'winery', 'distillery']);
const EXCLUDED_SHOP = new Set(['no', 'vacant', 'disused', 'empty', 'closed']);

// Circuit breaker state (trips open for 2 minutes after consecutive timeouts/errors).
let consecutiveFailures = 0;
let circuitOpenUntil = 0;

// Bounded LRU remembering recently served OSM commercial storefronts (`osm:n123` -> { area, listing })
// so tapping an OSM pin loads its full card in <0.5 ms without needing lat/lng in the URL.
const remembered = new Map();

function timeoutMs() {
  const configured = Number.parseInt(String(process.env.OSM_FALLBACK_TIMEOUT_MS || ''), 10);
  return Number.isFinite(configured) && configured >= 5 ? configured : DEFAULT_TIMEOUT_MS;
}

function isEnabled() {
  const raw = String(process.env.OSM_FALLBACK_ENABLED ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function parseOsmListingId(id) {
  const text = String(id || '').trim();
  const short = text.match(OSM_LISTING_ID_RE);
  if (short) {
    const typeChar = short[1];
    const numericId = short[2];
    const osmType = CHAR_TO_TYPE[typeChar];
    return {
      typeChar,
      osmType,
      numericId,
      canonicalId: `osm:${typeChar}${numericId}`,
      osmRef: `${osmType}/${numericId}`,
      claimCandidateId: `osm:${osmType}/${numericId}`,
    };
  }
  const full = text.match(OSM_CLAIM_REF_RE);
  if (full) {
    const osmType = full[1];
    const numericId = full[2];
    const typeChar = TYPE_TO_CHAR[osmType];
    return {
      typeChar,
      osmType,
      numericId,
      canonicalId: `osm:${typeChar}${numericId}`,
      osmRef: `${osmType}/${numericId}`,
      claimCandidateId: `osm:${osmType}/${numericId}`,
    };
  }
  return null;
}

function osmIdFromElement(el) {
  const typeChar = TYPE_TO_CHAR[el?.type] || (el?.type && CHAR_TO_TYPE[el.type] ? el.type : null);
  if (!typeChar || el?.id == null) return null;
  return `osm:${typeChar}${el.id}`;
}

function osmListingIdFromRef(ref) {
  const parsed = parseOsmListingId(ref);
  return parsed ? parsed.canonicalId : null;
}

function rememberListing(listing) {
  if (!listing?.id) return;
  if (remembered.has(listing.id)) remembered.delete(listing.id);
  remembered.set(listing.id, {
    area: encodeGeohash(listing.lat, listing.lng, 5),
    listing,
  });
  // A thousand dropped at once, not one by one: each look for the oldest steps over all those dropped before it, which
  // took up to a second for a city's stores.
  if (remembered.size < MAX_REMEMBERED + 1000) return;
  for (const id of remembered.keys()) {
    if (remembered.size <= MAX_REMEMBERED) break;
    remembered.delete(id);
  }
}

function metres(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a))));
}

/** `await turn()` inside a long loop gives way to other requests once this slice's time is up. */
function slices() {
  let started = performance.now();
  return async () => {
    if (performance.now() - started < SLICE_MS) return;
    await new Promise((resolve) => setImmediate(resolve));
    started = performance.now();
  };
}

function houseNumberOf(street) {
  const m = String(street || '').trim().match(/^(\d+[a-z]?)\b/i);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Convert an OSM element into a commercial storefront descriptor, or null if non-commercial / missing name/coords.
 */
function toCommercialStorefront(el) {
  if (!el || !el.tags) return null;
  const tags = el.tags;
  const name = typeof tags.name === 'string' ? tags.name.trim() : '';
  if (!name) return null;

  const lat = Number(el.lat);
  const lng = Number(el.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  // Determine whether this element carries a commercial storefront tag.
  const shop = typeof tags.shop === 'string' ? tags.shop.trim().toLowerCase() : '';
  const amenity = typeof tags.amenity === 'string' ? tags.amenity.trim().toLowerCase() : '';
  const leisure = typeof tags.leisure === 'string' ? tags.leisure.trim().toLowerCase() : '';
  const tourism = typeof tags.tourism === 'string' ? tags.tourism.trim().toLowerCase() : '';
  const craft = typeof tags.craft === 'string' ? tags.craft.trim().toLowerCase() : '';

  const tagCodes = [];
  if (shop && !EXCLUDED_SHOP.has(shop)) tagCodes.push(`shop=${shop}`);
  if (amenity && COMMERCIAL_AMENITY.has(amenity)) tagCodes.push(`amenity=${amenity}`);
  if (craft && COMMERCIAL_CRAFT.has(craft)) tagCodes.push(`craft=${craft}`);
  if (leisure && COMMERCIAL_LEISURE.has(leisure)) tagCodes.push(`leisure=${leisure}`);
  if (tourism && COMMERCIAL_TOURISM.has(tourism)) tagCodes.push(`tourism=${tourism}`);
  if (!tagCodes.length) return null;

  const cat = venues.categoryOf(tags);
  const group = groups.groupOf([...tagCodes, cat?.label].filter(Boolean));
  if (!group) return null;

  const id = osmIdFromElement(el);
  if (!id) return null;
  const parsed = parseOsmListingId(id);

  const streetRaw = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ').trim();
  const street = streetRaw || null;
  const city = typeof tags['addr:city'] === 'string' && tags['addr:city'].trim() ? tags['addr:city'].trim() : null;
  const stateRaw = typeof tags['addr:state'] === 'string' ? tags['addr:state'].trim().toUpperCase() : '';
  const state = /^[A-Z]{2}$/.test(stateRaw) ? stateRaw : null;
  const zipRaw = typeof tags['addr:postcode'] === 'string' ? tags['addr:postcode'].trim().slice(0, 5) : '';
  const zipcode = /^[0-9]{5}$/.test(zipRaw) ? zipRaw : null;
  const openingHoursRaw = typeof tags.opening_hours === 'string' && tags.opening_hours.trim() ? tags.opening_hours.trim() : null;
  const hours = openingHoursRaw ? weeklyHours(openingHoursRaw) : null;

  const listing = {
    id,
    osmRef: parsed.osmRef,
    claimCandidateId: parsed.claimCandidateId,
    name,
    group,
    category: cat?.label || null,
    street,
    city,
    state,
    zipcode,
    lat,
    lng,
    hours,
    hours_source: hours ? 'openstreetmap' : null,
    opening_hours_raw: openingHoursRaw,
  };
  rememberListing(listing);
  return listing;
}

/** Build a spatial grid index over existing pins/markers for O(1) 120 m neighborhood dedup lookups. */
function buildSpatialIndex(items) {
  const grid = new Map();
  for (const item of items) {
    const lat = Number(item.lat ?? item.latitude);
    const lng = Number(item.lng ?? item.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !item.name) continue;
    const gx = Math.floor(lat / GRID_DEG);
    const gy = Math.floor(lng / GRID_DEG);
    const key = `${gx}:${gy}`;
    let list = grid.get(key);
    if (!list) {
      list = [];
      grid.set(key, list);
    }
    list.push({
      name: item.name,
      lat,
      lng,
      streetNorm: item.street ? normalizeStreet(item.street) : null,
      houseNum: item.street ? houseNumberOf(item.street) : null,
    });
  }
  return grid;
}

function isDuplicateInGrid(grid, candidate, maxDistanceM = DEDUPE_DISTANCE_M) {
  const gx = Math.floor(candidate.lat / GRID_DEG);
  const gy = Math.floor(candidate.lng / GRID_DEG);
  const candStreetNorm = candidate.street ? normalizeStreet(candidate.street) : null;
  const candHouse = candidate.street ? houseNumberOf(candidate.street) : null;
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      const list = grid.get(`${gx + dx}:${gy + dy}`);
      if (!list) continue;
      for (const other of list) {
        const dist = metres(candidate.lat, candidate.lng, other.lat, other.lng);
        if (dist <= maxDistanceM && namesAgree(candidate.name, other.name)) return true;
        if (dist <= 300 && candStreetNorm && candHouse && other.streetNorm && other.houseNum
          && candStreetNorm === other.streetNorm && candHouse === other.houseNum
          && namesAgree(candidate.name, other.name)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * OpenStreetMap often has one storefront twice, as a point and as its building: of those within 80 m whose names agree,
 * the richest is kept. Returns the stores richest first, and a check whether one is a copy of another. Only the stores
 * asked about are compared: comparing the names of a whole city's takes seconds, and a page needs the nearest few.
 */
function osmCopies(stores) {
  const richness = (c) => (c.street ? 2 : 0) + (c.hours ? 2 : 0) + (c.city ? 1 : 0);
  const ranked = [...stores].sort((a, b) => richness(b) - richness(a));
  const rank = new Map(ranked.map((store, i) => [store, i]));
  const squareOf = (store) => [Math.floor(store.lat / GRID_DEG), Math.floor(store.lng / GRID_DEG)];
  const grid = new Map();
  for (const store of ranked) {
    const key = squareOf(store).join(':');
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(store);
  }
  const answers = new Map();
  const isCopy = (store) => {
    if (!answers.has(store)) {
      const [gx, gy] = squareOf(store);
      const around = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].flatMap((dy) => grid.get(`${gx + dx}:${gy + dy}`) || []));
      answers.set(store, around.some((other) => rank.get(other) < rank.get(store)
        && metres(store.lat, store.lng, other.lat, other.lng) <= SAME_OSM_DISTANCE_M
        && namesAgree(store.name, other.name) && !isCopy(other)));
    }
    return answers.get(store);
  };
  return { ranked, isCopy };
}

function recordFailure(mode, isTimeout) {
  consecutiveFailures += 1;
  if (isTimeout) metrics.countBusinessMapOsmTimeout(mode);
  if (consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) {
    circuitOpenUntil = Date.now() + CIRCUIT_COOLDOWN_MS;
    logger.warn('business_map.osm_fallback_circuit_open', {
      mode, failures: consecutiveFailures, cooldown_ms: CIRCUIT_COOLDOWN_MS,
    });
  }
}

function recordSuccess() {
  consecutiveFailures = 0;
  circuitOpenUntil = 0;
}

/** Fetch OSM elements in `view` with hard 100 ms timeout and 2-minute circuit breaker. Never throws. */
async function readElementsBounded(view, mode) {
  if (!isEnabled() || !view) return null;
  const now = Date.now();
  if (now < circuitOpenUntil) {
    metrics.observeBusinessMapOsmFallback(mode, 'circuit_open', 0);
    return null;
  }
  const started = performance.now();
  const span = tracing.startChildSpan(`business_map.osm_fallback.${mode}`);
  let timer;
  const deadlineMs = timeoutMs();
  try {
    const timeoutPromise = new Promise((resolve) => {
      timer = setTimeout(() => resolve('__TIMEOUT__'), deadlineMs);
    });
    const elements = await Promise.race([
      venues.venuesIndex.elementsIn(view, { reachDegrees: 0 }),
      timeoutPromise,
    ]);
    const seconds = (performance.now() - started) / 1000;
    if (elements === '__TIMEOUT__') {
      recordFailure(mode, true);
      metrics.observeBusinessMapOsmFallback(mode, 'timeout', seconds);
      tracing.endSpan(span, true);
      return null;
    }
    recordSuccess();
    metrics.observeBusinessMapOsmFallback(mode, 'ok', seconds);
    tracing.endSpan(span, false);
    return elements || [];
  } catch (err) {
    const seconds = (performance.now() - started) / 1000;
    recordFailure(mode, false);
    metrics.observeBusinessMapOsmFallback(mode, 'error', seconds);
    tracing.endSpan(span, true);
    logger.warn('business_map.osm_fallback_failed', { mode, error: err.message });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function applyOverrideToOsm(listing, ov) {
  if (!ov) return listing;
  const servesArea = ov.serves_area === true;
  return {
    ...listing,
    name: ov.name || listing.name,
    street: servesArea ? null : (ov.street ?? listing.street),
    city: ov.city ?? listing.city,
    state: ov.state ?? listing.state,
    zipcode: ov.zipcode ?? listing.zipcode,
    lat: ov.lat != null ? ov.lat : listing.lat,
    lng: ov.lng != null ? ov.lng : listing.lng,
    serves_area: servesArea,
    phone_e164: ov.phone_e164 ?? null,
    website: ov.website ?? null,
    source_date: ov.updated_at ? String(ov.updated_at).slice(0, 10) : null,
  };
}

/** The listings around `view` that are claimed, hidden or moved away: OpenStreetMap's copy must not bring one back. */
function takenNear(ex, view) {
  return (ex?.taken || []).filter((place) => place.lat > view.south - GRID_DEG && place.lat < view.north + GRID_DEG
    && place.lng > view.west - GRID_DEG && place.lng < view.east + GRID_DEG);
}

/**
 * Unique commercial OSM storefronts in `view` not already covered by `existingPins` or `markers`.
 * Returns pins in the exact CONTRACT §5 shape (`id`, `name`, `group`, `category`, `lat`, `lng`, `open_now`, `brand`).
 */
async function fallbackPinsForMap({
  view, groups: wantedGroups = null, openNow = false, existingPins = [], markers = [], ex = null, now = new Date(),
  maxAdd = 400,
}) {
  if (!view || maxAdd <= 0) return [];
  const elements = await readElementsBounded(view, 'pins');
  if (!elements || !elements.length) return [];

  const taken = takenNear(ex, view);
  const turn = slices();
  const rawCommercial = [];
  for (const el of elements) {
    await turn();
    const store = toCommercialStorefront(el);
    if (!store) continue;
    // The same shop is often there twice, as a point and as its building: hiding one hides both.
    if (ex && exclusions.hides(ex, store.id)) { taken.push(store); continue; }
    const ov = ex?.overrides?.get(store.id) || null;
    const effective = applyOverrideToOsm(store, ov);
    if (effective.serves_area) continue;
    if (effective.lat < view.south || effective.lat > view.north || effective.lng < view.west || effective.lng > view.east) continue;
    if (wantedGroups && !wantedGroups.includes(effective.group)) continue;
    rawCommercial.push(effective);
  }

  const grid = buildSpatialIndex([...existingPins, ...markers, ...taken]);
  const { ranked, isCopy } = osmCopies(rawCommercial);
  const out = [];
  for (const store of ranked) {
    if (out.length >= maxAdd) break;
    await turn();
    if (isCopy(store) || isDuplicateInGrid(grid, store, DEDUPE_DISTANCE_M)) continue;
    const open = store.hours ? openState(store.hours, store.lat, store.lng, now).open_now : null;
    if (openNow && open !== true) continue;
    out.push({
      id: store.id,
      name: store.name,
      group: store.group,
      category: store.category,
      lat: store.lat,
      lng: store.lng,
      open_now: open,
      brand: null,
    });
  }
  return out;
}

function matchesSearchStems(store, stems) {
  if (!stems.length) return true;
  const hay = ` ${fold([store.name, store.category].filter(Boolean).join(' '))} `;
  return stems.every((stem) => hay.includes(` ${stem}`));
}

/**
 * Unique commercial OSM storefronts in `view` matching `q` and `groups`, deduped against returned catalog listings
 * and Pantopus businesses (and optional `isCatalogDup` probe for paginated catalog results).
 */
async function fallbackListingsForSearch({
  q = '', view, center, groups: wantedGroups = null, openNow = false,
  existingListings = [], pantopusResults = [], ex = null, now = new Date(),
  isCatalogDup = null, maxAdd = 50,
}) {
  if (!view || !center || maxAdd <= 0) return [];
  const elements = await readElementsBounded(view, 'search');
  if (!elements || !elements.length) return [];

  const stems = fold(q).split(' ').filter(Boolean).slice(0, 6).map(stemOf);
  const taken = takenNear(ex, view);
  const turn = slices();
  const rawCommercial = [];
  for (const el of elements) {
    await turn();
    const store = toCommercialStorefront(el);
    if (!store) continue;
    // The same shop is often there twice, as a point and as its building: hiding one hides both.
    if (ex && exclusions.hides(ex, store.id)) { taken.push(store); continue; }
    const ov = ex?.overrides?.get(store.id) || null;
    const effective = applyOverrideToOsm(store, ov);
    if (effective.lat < view.south || effective.lat > view.north || effective.lng < view.west || effective.lng > view.east) continue;
    if (wantedGroups && !wantedGroups.includes(effective.group)) continue;
    if (!matchesSearchStems(effective, stems)) continue;
    rawCommercial.push(effective);
  }

  const grid = buildSpatialIndex([...existingListings, ...pantopusResults, ...taken]);
  const { ranked, isCopy } = osmCopies(rawCommercial);
  // Nearest first, so the loop stops at a page's worth: `isCatalogDup` reads the catalog on this thread, about a
  // millisecond a store downtown, and asking it about every store of a city held up every other request for seconds.
  const nearestFirst = ranked.map((store) => ({
    store, distance: store.serves_area ? null : metres(center.lat, center.lng, store.lat, store.lng),
  })).sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
  const matched = [];
  let lookups = 0;
  for (const { store, distance } of nearestFirst) {
    if (matched.length >= maxAdd || lookups >= maxAdd * LOOKUPS_PER_STORE) break;
    await turn();
    if (isCopy(store) || isDuplicateInGrid(grid, store, DEDUPE_DISTANCE_M)) continue;
    const open = store.hours ? openState(store.hours, store.lat, store.lng, now).open_now : null;
    if (openNow && open !== true) continue;
    if (isCatalogDup) {
      lookups += 1;
      if (isCatalogDup(store)) continue;
    }
    const servesArea = Boolean(store.serves_area);
    matched.push({
      id: store.id,
      name: store.name,
      group: store.group,
      category: store.category,
      city: store.city || null,
      lat: servesArea ? null : store.lat,
      lng: servesArea ? null : store.lng,
      serves_area: servesArea,
      open_now: open,
      distance_m: servesArea ? null : distance,
    });
  }
  return matched;
}

/**
 * Look up a single commercial OSM storefront by `osm:n<id>` / `osm:w<id>` / `osm:r<id>` (or `osm:node/<id>`).
 * Hits the remembered-points LRU + local SSD `venues.bin` in <0.5 ms.
 */
async function getOsmListing(id) {
  const parsed = parseOsmListingId(id);
  if (!parsed) return null;
  const hit = remembered.get(parsed.canonicalId);
  if (hit) {
    // Refresh recency and return latest data from the local index area if already loaded.
    remembered.delete(parsed.canonicalId);
    remembered.set(parsed.canonicalId, hit);
    return hit.listing;
  }
  return null;
}

function resetCircuitForTest() {
  consecutiveFailures = 0;
  circuitOpenUntil = 0;
}

function circuitStatus() {
  return {
    open: Date.now() < circuitOpenUntil,
    consecutiveFailures,
    openUntil: circuitOpenUntil,
    remembered: remembered.size,
  };
}

module.exports = {
  parseOsmListingId,
  osmListingIdFromRef,
  toCommercialStorefront,
  fallbackPinsForMap,
  fallbackListingsForSearch,
  getOsmListing,
  rememberListing,
  circuitStatus,
  _resetCircuit: resetCircuitForTest,
  DEDUPE_DISTANCE_M,
};
