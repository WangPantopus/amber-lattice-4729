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
 *   - Shows only what the catalog doesn't have: a storefront the whole catalog knows near its place under an agreeing
 *     name (osmTwins.js) is left out, whatever the map or a list happens to be showing. So a listing that closed, that a
 *     report took down, that a business claimed and keeps private, or that serves an area from a home never comes back
 *     as its OpenStreetMap copy. A cell that hasn't been compared yet is not shown. The name OpenStreetMap has for one of
 *     ours still finds our listing.
 *   - Enforces a hard 100 ms read deadline + 2-minute circuit breaker so OSM latency or outages NEVER slow down or
 *     error the business map: past the deadline the cells that are ready answer, and the rest are ready for the next ask.
 *     Only a search that found nothing waits longer (reads.js, FIRST_LOOK_MS), and a search has just the cells compared
 *     that hold a storefront with its words.
 *
 * Both files change once a month, so each cell's storefronts are worked out and compared once and kept in memory.
 *
 * Listing IDs use slash-free `osm:n<id>`, `osm:w<id>`, `osm:r<id>` so every existing Express route
 * (`/listings/:id`, `/listings/:id/reports`) and app client works without path-encoding issues; `claim_candidate_id`
 * translates cleanly to `osm:node/<id>`, `osm:way/<id>`, `osm:relation/<id>` for businessClaim/find.js & enrich.js.
 */

const logger = require('../../utils/logger');
const metrics = require('../../utils/metrics');
const tracing = require('../../utils/tracing');
const { encodeGeohash, decodeGeohashBbox } = require('../../utils/geohash');
const { namesAgree } = require('../../utils/businessTieRule');
const catalog = require('../businessCatalog');
const groups = require('../businessCatalog/groups');
const venues = require('../geo/venues');
const { weeklyHours } = require('../businessClaim/osmHours');
const { openState } = require('./hours');
const exclusions = require('./exclusions');
const searchWords = require('./searchWords');
const { told, mayAgree } = require('./osmTwins');

const OSM_LISTING_ID_RE = /^osm:([nwr])([0-9]{1,20})$/;
const OSM_CLAIM_REF_RE = /^(?:osm:)?(node|way|relation)\/([0-9]{1,20})$/;
const TYPE_TO_CHAR = { node: 'n', way: 'w', relation: 'r' };
const CHAR_TO_TYPE = { n: 'node', w: 'way', r: 'relation' };

const DEFAULT_TIMEOUT_MS = 100;
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 2 * 60 * 1000;
// The venues index is in trouble when it errs, or gives none of a view's cells in this long. A look that ended before it
// is no sign of that: the first look at a place is read and compared behind it, for the next one.
const INDEX_SLOW_MS = 2_000;
const DEDUPE_DISTANCE_M = 120;
const SAME_OSM_DISTANCE_M = 80;
// Grid bucket (~220 m at mid-latitudes) for O(N+M) spatial dedup instead of O(N*M).
const GRID_DEG = 0.002;
// The map cells the venues index is kept in (~4.9 km), and how many of them one read takes, the nearest first.
const CELL_PRECISION = 5;
const MOST_CELLS = 49;
const NEAR_CELLS_DEG = 0.5;
const MAX_REMEMBERED = 200_000;
const MAX_COMPARED_CELLS = 2_000;
// A big city holds tens of thousands of elements: they are worked through in slices of this long, so other requests are
// answered in between.
const SLICE_MS = 12;
const SLICE_CHECK_EVERY = 32;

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

// Circuit breaker state (trips open for 2 minutes after the index erred or was silent three looks in a row).
let consecutiveFailures = 0;
let circuitOpenUntil = 0;

// Where each storefront met so far is (`osm:n123` → its cell), so opening one finds it again without its place in the URL.
const remembered = new Map();
// One cell's elements, as the index keeps them → a promise of its storefronts.
const storefronts = new WeakMap();
// `${catalog release}|${venues file}|${cell}` → the storefronts the catalog doesn't have.
const compared = new Map();
const comparing = new Map();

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

function rememberCell(id, cell) {
  if (remembered.has(id)) remembered.delete(id);
  remembered.set(id, cell);
  // The oldest go ten thousand at a time: one by one, each look for the oldest steps over all those dropped before it.
  if (remembered.size < MAX_REMEMBERED + 10_000) return;
  for (const oldest of remembered.keys()) {
    if (remembered.size <= MAX_REMEMBERED) break;
    remembered.delete(oldest);
  }
}

function metres(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a))));
}

/**
 * `await turn()` inside a long loop gives way to other requests once this slice's time is up. Loops with the same `turn`
 * share the time: a look's many cells hold the thread no longer than one.
 */
function slices() {
  let started = performance.now();
  let next = null;
  return async () => {
    while (performance.now() - started >= SLICE_MS) {
      next = next || new Promise((resolve) => {
        setImmediate(() => { started = performance.now(); next = null; resolve(); });
      });
      await next;
    }
  };
}

/** `list.some(visit)` in slices. */
async function someInTurn(list, turn, visit) {
  for (let i = 0; i < list.length; i += 1) {
    if (i % SLICE_CHECK_EVERY === 0) await turn();
    if (visit(list[i])) return true;
  }
  return false;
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

  // Worked out when they are asked for: a cell holds thousands of storefronts and a screen shows a few.
  let hours;
  let text;
  return {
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
    get hours() {
      if (hours === undefined) hours = openingHoursRaw ? weeklyHours(openingHoursRaw) : null;
      return hours;
    },
    get hours_source() { return this.hours ? 'openstreetmap' : null; },
    get text() { return text || (text = searchWords.textOf(this)); },
    opening_hours_raw: openingHoursRaw,
  };
}

/** Build a spatial grid index over existing pins/markers for O(1) 120 m dedup lookups. */
function buildSpatialIndex(items) {
  const grid = new Map();
  for (const item of items) {
    const lat = Number(item.lat ?? item.latitude);
    const lng = Number(item.lng ?? item.longitude);
    if (item.lat === null || item.latitude === null || !Number.isFinite(lat) || !Number.isFinite(lng) || !item.name) continue;
    const key = `${Math.floor(lat / GRID_DEG)}:${Math.floor(lng / GRID_DEG)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(told({ name: item.name, lat, lng }));
  }
  return grid;
}

/** The same shop among a grid's, or null. A name's telling words are worked out (osmTwins.js) only when something is near. */
function sameInGrid(grid, candidate, maxDistanceM = DEDUPE_DISTANCE_M) {
  const gx = Math.floor(candidate.lat / GRID_DEG);
  const gy = Math.floor(candidate.lng / GRID_DEG);
  let named = candidate.words ? candidate : null;
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (const other of grid.get(`${gx + dx}:${gy + dy}`) || []) {
        if (metres(candidate.lat, candidate.lng, other.lat, other.lng) > maxDistanceM) continue;
        named = named || told(candidate);
        if (mayAgree(named, other) && namesAgree(named.name, other.name)) return other;
      }
    }
  }
  return null;
}

/** Collapse OSM node + building-way duplicates for the same storefront (within 80 m + namesAgree). `same`: the ids left out. */
async function dedupeOsmSelf(candidates, turn) {
  const richness = (c) => (c.street ? 2 : 0) + (c.opening_hours_raw ? 2 : 0) + (c.city ? 1 : 0);
  const sorted = [...candidates].sort((a, b) => richness(b) - richness(a));
  const kept = [];
  const grid = new Map();
  await someInTurn(sorted, turn, (cand) => {
    const named = told(cand);
    const twin = sameInGrid(grid, named, SAME_OSM_DISTANCE_M);
    if (twin) { twin.store.same.push(cand.id); return; }
    cand.same = [];
    kept.push(cand);
    const key = `${Math.floor(cand.lat / GRID_DEG)}:${Math.floor(cand.lng / GRID_DEG)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push({ ...named, store: cand });
  });
  return kept;
}

// Whoever asked for them, the cells are made into storefronts in one line.
const cellTurn = slices();

async function toStorefronts(elements, cell) {
  const found = [];
  await someInTurn(elements, cellTurn, (el) => {
    const store = toCommercialStorefront(el);
    if (store) found.push(store);
  });
  const stores = await dedupeOsmSelf(found, cellTurn);
  for (const store of stores) rememberCell(store.id, cell);
  return stores;
}

/** Every commercial storefront of one map cell, one for each; null when the index can't be read just now. */
async function storefrontsIn(cell) {
  const elements = await venues.venuesIndex.elementsInArea(cell);
  if (!elements) return null;
  if (!storefronts.has(elements)) {
    storefronts.set(elements, toStorefronts(elements, cell).catch((err) => { storefronts.delete(elements); throw err; }));
  }
  return storefronts.get(elements);
}

// Cells wait here to be compared with the catalog, one at a time: a dense one takes a second, and it takes it from the
// threads that answer the map. The latest look goes first, and of a look's cells the nearest.
const line = [];
const MOST_WAITING = 400;
let looks = 0;
let comparingNow = false;

const isSooner = (a, b) => (a.look === b.look ? a.away < b.away : a.look > b.look);

async function compareNext() {
  if (comparingNow || !line.length) return;
  comparingNow = true;
  const [{ cell, stores, resolve, reject }] = line.splice(line.reduce((best, item, i) => (isSooner(item, line[best]) ? i : best), 0), 1);
  try {
    // eslint-disable-next-line global-require -- reads.js holds the reading threads and adds these storefronts to its lists
    const { had, renamed } = await require('./reads').catalogHas(cell, stores);
    const gone = new Set(had);
    const listings = new Map(renamed);
    resolve(stores.filter((store) => !gone.has(store.id))
      .map((store) => (listings.has(store.id) ? { ...store, listing: listings.get(store.id) } : store)));
  } catch (err) {
    reject(err);
  } finally {
    comparingNow = false;
    compareNext();
  }
}

function compare(cell, stores, { look, away }) {
  return new Promise((resolve, reject) => {
    line.push({ cell, stores, resolve, reject, look, away });
    if (line.length > MOST_WAITING) line.shift().reject(new Error('Too many map cells are waiting to be compared'));
    compareNext();
  });
}

/**
 * One map cell's storefronts that the catalog doesn't have (osmTwins.js), compared once and kept; and, with `listing`, our
 * listing's id, those it has under a name that OpenStreetMap's doesn't find. Null when the cell can't be read. Throws when
 * it couldn't be compared.
 * `wanted`: what a search could show; a cell with none of those needs no comparing for it. `look` and `away`: whose turn
 * it is (compareNext). `onRead` is called once the index gave the cell. `turn`: the look's slices.
 */
async function newStorefrontsIn(cell, { wanted = null, look = 0, away = 0, onRead = null, turn = slices() } = {}) {
  const map = catalog.mapHandle();
  const stores = await storefrontsIn(cell);
  if (stores && onRead) onRead();
  if (!stores || !map || !stores.length) return stores;
  const key = `${map.release || 'none'}|${venues.indexStatus().data}|${cell}`;
  if (wanted && !compared.has(key) && !await someInTurn(stores, turn, wanted)) return [];
  const known = compared.get(key);
  if (known) {
    compared.delete(key);
    compared.set(key, known);
    return known;
  }
  const waiting = line.find((item) => item.cell === cell && item.look < look);
  if (waiting) Object.assign(waiting, { look, away });
  if (!comparing.has(key)) {
    comparing.set(key, compare(cell, stores, { look, away })
      .then((fresh) => {
        compared.set(key, fresh);
        while (compared.size > MAX_COMPARED_CELLS) compared.delete(compared.keys().next().value);
        return fresh;
      })
      .finally(() => comparing.delete(key)));
  }
  return comparing.get(key);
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

/** Judge the index by a look that ended before it gave anything: by how its reading ends, or by INDEX_SLOW_MS of silence. */
function judgeLater(mode, reading, { hasRead, hasFailed }) {
  let judged = false;
  let timer;
  const judge = (well, isTimeout) => {
    if (judged) return;
    judged = true;
    clearTimeout(timer);
    if (well) recordSuccess();
    else recordFailure(mode, isTimeout);
  };
  timer = setTimeout(() => judge(hasRead(), true), INDEX_SLOW_MS);
  timer.unref?.();
  reading.then(() => judge(!hasFailed(), false));
}

/** The cells of a view, nearest `center` first, MOST_CELLS at most. Only those around it are listed: a country has 750,000. */
function cellsOf(view, center) {
  const within = (x, least, most) => Math.min(most, Math.max(least, x));
  const from = {
    lat: within(center ? center.lat : (view.south + view.north) / 2, view.south, view.north),
    lng: within(center ? center.lng : (view.west + view.east) / 2, view.west, view.east),
  };
  const cells = catalog.cellsCovering({
    south: Math.max(view.south, from.lat - NEAR_CELLS_DEG),
    north: Math.min(view.north, from.lat + NEAR_CELLS_DEG),
    west: Math.max(view.west, from.lng - NEAR_CELLS_DEG),
    east: Math.min(view.east, from.lng + NEAR_CELLS_DEG),
  }, CELL_PRECISION);
  const away = new Map(cells.map((cell) => {
    const box = decodeGeohashBbox(cell);
    return [cell, metres(from.lat, from.lng, (box.minLat + box.maxLat) / 2, (box.minLng + box.maxLng) / 2)];
  }));
  return cells.sort((a, b) => away.get(a) - away.get(b)).slice(0, MOST_CELLS);
}

/**
 * The storefronts in a view that newStorefrontsIn gives, within the 100 ms deadline (or `waitMs`, when that is longer)
 * and behind the 2-minute circuit breaker. Never throws. `complete` is false when some cells weren't ready; `pending` says
 * that those are being read now, for the next ask.
 * @param {{ center?: object, wanted?: (store) => boolean, waitMs?: number, turn?: () => Promise<void> }} [how]
 *   `wanted`: newStorefrontsIn; `turn`: slices
 * @returns {Promise<{ stores: object[], complete: boolean, pending: boolean }>}
 */
async function readBounded(view, mode, { center = null, wanted = null, waitMs = 0, turn = slices() } = {}) {
  if (!isEnabled() || !view || !catalog.mapHandle()) return { stores: [], complete: true, pending: false };
  if (Date.now() < circuitOpenUntil) {
    metrics.observeBusinessMapOsmFallback(mode, 'circuit_open', 0);
    return { stores: [], complete: false, pending: false };
  }
  const started = performance.now();
  const span = tracing.startChildSpan(`business_map.osm_fallback.${mode}`);
  const cells = cellsOf(view, center);
  const stores = [];
  let read = 0;
  let failed = null;
  let timer;
  looks += 1;
  const look = looks;
  const all = Promise.all(cells.map((cell, away) => newStorefrontsIn(cell, { wanted, look, away, turn, onRead: () => { read += 1; } }).then((list) => {
    if (!list) { failed = failed || new Error('The venues index could not be read'); return; }
    for (const store of list) stores.push(store);
  }, (err) => { failed = err; })));
  const onTime = await Promise.race([
    all.then(() => true),
    new Promise((resolve) => { timer = setTimeout(() => resolve(false), Math.max(timeoutMs(), waitMs)); }),
  ]);
  clearTimeout(timer);
  const seconds = (performance.now() - started) / 1000;
  const outcome = failed ? 'error' : onTime ? 'ok' : 'timeout';
  if (failed) {
    recordFailure(mode, false);
    logger.warn('business_map.osm_fallback_failed', { mode, error: failed.message });
  } else if (onTime || read) {
    recordSuccess();
  } else {
    judgeLater(mode, all, { hasRead: () => read > 0, hasFailed: () => Boolean(failed) });
  }
  metrics.observeBusinessMapOsmFallback(mode, outcome, seconds);
  tracing.endSpan(span, outcome === 'error');
  return { stores: stores.slice(), complete: onTime && !failed, pending: !onTime && !failed };
}

function applyOverrideToOsm(listing, ov) {
  if (!ov) return listing;
  const servesArea = ov.serves_area === true;
  const at = { lat: ov.lat != null ? ov.lat : listing.lat, lng: ov.lng != null ? ov.lng : listing.lng };
  return {
    ...listing,
    text: null,
    name: ov.name || listing.name,
    street: servesArea ? null : (ov.street ?? listing.street),
    city: ov.city ?? listing.city,
    state: ov.state ?? listing.state,
    zipcode: ov.zipcode ?? listing.zipcode,
    // One that serves an area is put at its area's point (exclusions.js); `at` is its own, to tell the same shop by.
    ...(servesArea ? exclusions.areaPoint(at.lat, at.lng) : at),
    at,
    serves_area: servesArea,
    phone_e164: ov.phone_e164 ?? null,
    website: ov.website ?? null,
    source_date: ov.updated_at ? String(ov.updated_at).slice(0, 10) : null,
  };
}

const inView = ({ lat, lng }, view) => lat >= view.south && lat <= view.north && lng >= view.west && lng <= view.east;

/** The listings around `view` that are claimed, hidden or moved away: OpenStreetMap's copy must not bring one back. */
function takenNear(ex, view) {
  return (ex?.taken || []).filter((place) => place.lat > view.south - GRID_DEG && place.lat < view.north + GRID_DEG
    && place.lng > view.west - GRID_DEG && place.lng < view.east + GRID_DEG);
}

/**
 * Was a storefront's business added or corrected since the catalog was made? A listing somebody moved or renamed to what
 * OpenStreetMap has, or added, is shown by its own row.
 */
function addedSince(ex, store) {
  const cell = encodeGeohash(store.lat, store.lng, CELL_PRECISION);
  const near = [
    ...(exclusions.indexSubmissions(ex).get(cell) || []).map((sub) => {
      const ov = ex.overrides?.get(sub.pantopus_id);
      return { name: ov?.name || sub.name, lat: ov?.lat ?? sub.lat, lng: ov?.lng ?? sub.lng };
    }),
    ...(exclusions.indexOverrides(ex).get(cell) || []).filter((ov) => ov.lat != null && !parseOsmListingId(ov.pantopus_id))
      .map((ov) => (ov.name ? ov : { ...ov, name: catalog.rawById(ov.pantopus_id)?.row.name })),
  ];
  return near.some((other) => other.name && metres(store.lat, store.lng, other.lat, other.lng) <= DEDUPE_DISTANCE_M
    && namesAgree(store.name, other.name));
}

const isNew = (store) => !store.listing;

/** Our listing that a storefront is, as the lists have it; null when it isn't to be shown. */
function ourListing(id, ex) {
  const found = catalog.rawById(id);
  if (!found || !found.group || found.row.open_status === 'closed' || !catalog.onMap(found.handle, found.row)
    || exclusions.hides(ex, id)) return null;
  return { row: exclusions.applyOverrideToRow(found.row, ex?.overrides?.get(id)), group: found.group };
}

/** The storefronts of a view as they are to be shown: hidden ones left out, corrected ones as corrected. */
async function shown(stores, { view, groups: wantedGroups, ex, keep = null, turn }) {
  const taken = buildSpatialIndex(takenNear(ex, view));
  const out = [];
  await someInTurn(stores, turn, (store) => {
    // The same shop is often there twice, as a point and as its building: hiding one hides both.
    if (ex && [store.id, ...store.same].some((id) => exclusions.hides(ex, id))) return;
    const ov = ex?.overrides?.get(store.id) || null;
    const effective = ov ? applyOverrideToOsm(store, ov) : store;
    if (!inView(effective, view)) return;
    if (wantedGroups && !wantedGroups.includes(effective.group)) return;
    if (keep && !keep(effective)) return;
    const own = ov ? { name: effective.name, ...effective.at } : store;
    if (ex && (sameInGrid(taken, own) || addedSince(ex, own))) return;
    out.push(effective);
  });
  return out;
}

/**
 * Commercial OSM storefronts in `view` that neither the catalog nor a Pantopus business there (`markers`) stands for.
 * Returns pins in the exact CONTRACT §5 shape (`id`, `name`, `group`, `category`, `lat`, `lng`, `open_now`, `brand`).
 */
async function fallbackPinsForMap({
  view, groups: wantedGroups = null, openNow = false, markers = [], ex = null, now = new Date(), maxAdd = 400,
}) {
  if (!view || maxAdd <= 0) return { pins: [], pending: false };
  const turn = slices();
  const { stores, pending } = await readBounded(view, 'pins', { turn });
  const grid = buildSpatialIndex(markers);
  const out = [];
  await someInTurn(await shown(stores.filter(isNew), { view, groups: wantedGroups, ex, turn }), turn, (store) => {
    if (store.serves_area || sameInGrid(grid, store)) return false;
    const open = store.hours ? openState(store.hours, store.lat, store.lng, now).open_now : null;
    if (openNow && open !== true) return false;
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
    return out.length >= maxAdd;
  });
  return { pins: out, pending };
}

/**
 * The storefronts in `view` that hold the typed words, as the rows the lists are made of (search.js), for reads.js to put
 * among the catalog's own; for one that is ours under another name, our own row, which may be among those already.
 * @param {{ view, center, terms: string[][], street?: boolean, groups?: string[]|null, ex, waitMs?: number }} want
 *   `terms`: searchWords; `waitMs`: readBounded
 * @returns {Promise<{ rows: Array<{ row: object, group: string }>, complete: boolean, pending: boolean }>}  readBounded
 */
async function rowsForLists({ view, center = null, terms = [], street = false, groups: wantedGroups = null, ex = null, waitMs = 0 }) {
  if (!view) return { rows: [], complete: true, pending: false };
  const keep = terms.length
    ? (store) => searchWords.matches(store.text ? store : { ...store, is_home_like: store.serves_area ? 1 : 0 }, terms, { street, text: store.text })
    : null;
  // One that was corrected may hold the words now.
  const wanted = keep && ((store) => keep(store) || Boolean(ex?.overrides?.has(store.id)));
  const turn = slices();
  const { stores, complete, pending } = await readBounded(view, 'search', { center, wanted, waitMs, turn });
  const rows = [];
  for (const store of keep ? stores : []) {
    const ours = store.listing && keep(store) ? ourListing(store.listing, ex) : null;
    if (ours && inView(ours.row, view) && (!wantedGroups || wantedGroups.includes(ours.group))) rows.push(ours);
  }
  await someInTurn(await shown(stores.filter(isNew), { view, groups: wantedGroups, ex, keep, turn }), turn, (store) => {
    rows.push({
      row: {
        pantopus_id: store.id,
        name: store.name,
        brand: null,
        category: store.category,
        street: store.street,
        city: store.city,
        state: store.state,
        zipcode: store.zipcode,
        lat: store.lat,
        lng: store.lng,
        is_home_like: store.serves_area ? 1 : 0,
        hours: store.hours,
        confidence: 0.5,
      },
      group: store.group,
    });
  });
  return { rows, complete, pending };
}

/** A cell and the eight around it. */
function cellsAround(cell) {
  const box = decodeGeohashBbox(cell);
  const h = box.maxLat - box.minLat;
  const w = box.maxLng - box.minLng;
  const lat = (box.minLat + box.maxLat) / 2;
  const lng = (box.minLng + box.maxLng) / 2;
  return [...new Set([0, -1, 1].flatMap((dy) => [0, -1, 1].map((dx) => encodeGeohash(lat + dy * h, lng + dx * w, CELL_PRECISION))))];
}

/**
 * Look up a single commercial OSM storefront by `osm:n<id>` / `osm:w<id>` / `osm:r<id>` (or `osm:node/<id>`): in the cell
 * it was last met in, or, after a restart or on another server, around `near`, the point the app had it at.
 * @param {string} id
 * @param {{ lat: number, lng: number }|null} [near]
 */
async function getOsmListing(id, near = null) {
  const parsed = parseOsmListingId(id);
  if (!parsed) return null;
  const cell = remembered.get(parsed.canonicalId);
  const cells = cell ? [cell] : near && Number.isFinite(near.lat) && Number.isFinite(near.lng)
    ? cellsAround(encodeGeohash(near.lat, near.lng, CELL_PRECISION)) : [];
  for (const at of cells) {
    try {
      const found = (await newStorefrontsIn(at) || []).find((store) => store.id === parsed.canonicalId && isNew(store));
      if (found) return found;
    } catch (err) {
      logger.warn('business_map.osm_listing_unread', { error: err.message });
    }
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
  fallbackPinsForMap,
  rowsForLists,
  getOsmListing,
  circuitStatus,
  _resetCircuit: resetCircuitForTest,
  DEDUPE_DISTANCE_M,
};
