/**
 * Where a point is, for Around you's four tiers (Around you Magazine build, December 2, 2026; contract
 * ~/pantopus-around-you/magazine/CONTRACT.md section 0): its place, its county, its metro and its state.
 *
 * Every lookup is answered from files in this repository, built from the U.S. Census Bureau's public-domain data by
 * scripts/build-around-you-geo.js: each county's outline (data/countyShapes.json.gz, simplified to about 40 m), its
 * name, state and Core-Based Statistical Area (data/countyMetro.json) and each metro or micro area (data/metros.json).
 * Nothing calls an outside service, and no point is ever logged or stored: a point is held in memory only, rounded to
 * three decimals (about 100 m), to answer the next read of the same spot.
 *
 * The metro tier is the Census CBSA (`metro:<5-digit CBSA code>`; Portland-Vancouver-Hillsboro is `metro:38900`), not a
 * media market. A county outside every CBSA has no metro; its state covers it.
 *
 *   resolveGeo({ latitude, longitude })
 *     -> { county: { fips, name, state, label }, metro: { code, title, short, kind, label } | null,
 *          state: { code, fips, name }, keys: ['county:53011', 'metro:38900', 'state:WA'] } | null (not in a US county)
 *   resolveAroundRegions({ latitude, longitude })
 *     -> Promise<the active seeder_config rows that cover the point, in reading order: place, county, metro, state>.
 *        Each row carries its columns and `tier` ('place' | 'county' | 'metro' | 'state') and `matched_by` ('key': the
 *        region's geo_key is the point's; 'circle': a region from before the tiers, matched by its circle as before).
 *        A point outside every US county reads the regions whose circles hold it, nearest first, as before the tiers.
 *   resolveAround({ latitude, longitude }) -> Promise<{ geo, regions }>: both at once.
 *   resetRegionCache()   forget the active regions (a region was made or turned on); the next read loads them again.
 *   markRegionsOpened(regionIds)  stamps seeder_config.last_opened_at, at most once an hour per region per process.
 *   touchRegions(regionIds)  a region, or which of its sources are on, changed: its seeder_config.updated_at moves, so
 *                         every process (API servers, the worker) reloads its regions within VERSION_CHECK_MS.
 *   onRegionsChanged(fn)  fn() runs in this process whenever its regions are reloaded after such a change (Around
 *                         you's page cache clears itself with it).
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const CELL_DEG = 0.5; // the outline index's grid
const NEAR_KM = 3; // a point in no outline (on the shore, between two simplified borders) takes a county this close
const REGION_TTL_MS = 300_000;
// How often a process asks whether any region changed elsewhere (one row read).
const VERSION_CHECK_MS = 30_000;
const DEFAULT_RADIUS_M = 25_000;
const POINT_MEMO_MAX = 20_000;
const OPENED_EVERY_MS = 3_600_000;
const PAGE = 1000;
const REGION_COLUMNS = 'region, lat, lng, radius_meters, display_name, curator_user_id, timezone, state, county_fips, '
  + 'county_name, provisioned_by, geo_tier, geo_key, metro_code, last_opened_at, sources_checked_at, created_at';
const TIER_ORDER = ['place', 'county', 'metro', 'state'];

// ── Reference data ──────────────────────────────────────────────────────────

let tables = null;
function referenceTables() {
  if (tables) return tables;
  const countyMetro = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'countyMetro.json'), 'utf8'));
  const metros = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'metros.json'), 'utf8'));
  tables = { counties: countyMetro.counties, states: countyMetro.states, metros: metros.metros };
  return tables;
}

/**
 * A county by its 5-digit FIPS code: { fips, name, state, lat, lng, metro_code, reach_km, label } or null. `lat`/`lng`
 * is the Census internal point; `reach_km` how far its outline reaches from there.
 */
function countyInfo(fips) {
  const row = referenceTables().counties[String(fips || '')];
  if (!row) return null;
  const [name, state, lat, lng, cbsa, reachKm] = row;
  return {
    fips: String(fips), name, state, lat, lng, metro_code: cbsa || null, reach_km: reachKm || null, label: `${name}, ${state}`,
  };
}

/** A metro or micro area by its CBSA code: { code, title, short, kind, states, lat, lng, radius_km, counties, label }. */
function metroInfo(code) {
  const row = referenceTables().metros[String(code || '')];
  if (!row) return null;
  const [title, short, kind, states, lat, lng, radiusKm, counties] = row;
  return {
    code: String(code), title, short, kind, states, lat, lng, radius_km: radiusKm, counties,
    // What a person reads: "Portland area" (UI copy says "metro" or "area", never a media market's name).
    label: `${short} area`,
  };
}

/** A state by its two-letter code: { code, fips, name, lat, lng, radius_km } or null. */
function stateInfo(code) {
  const key = String(code || '').trim().toUpperCase();
  const row = referenceTables().states[key];
  if (!row) return null;
  const [fips, name, lat, lng, radiusKm] = row;
  return { code: key, fips, name, lat, lng, radius_km: radiusKm };
}

/** The counties of a state (two-letter code), as countyInfo gives them. */
function countiesInState(code) {
  const key = String(code || '').trim().toUpperCase();
  return Object.keys(referenceTables().counties)
    .filter((fips) => referenceTables().counties[fips][1] === key)
    .map(countyInfo);
}

let placeTables = null; // { byGeoid: Map, byName: Map("name|ST" -> geoid), reach: {} }
function placeData() {
  if (placeTables) return placeTables;
  const byGeoid = new Map();
  const byName = new Map();
  for (const [geoid, name, state, lat, lng, rank, alias] of require('../../data/travelTowns.json').places) {
    byGeoid.set(geoid, { geoid, name, state, lat, lng, rank: rank || 0 });
    for (const key of [name, alias].filter(Boolean).map((n) => `${n.toLowerCase()}|${state}`)) {
      const kept = byName.get(key);
      if (!kept || (rank || 0) > byGeoid.get(kept).rank) byName.set(key, geoid);
    }
  }
  placeTables = { byGeoid, byName, reach: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'placeReach.json'), 'utf8')).reach_km };
  return placeTables;
}

/**
 * A town by its 7-digit Census place GEOID: { geoid, name, state, lat, lng, reach_km, county_fips, metro_code, label,
 * incorporated } or null. Its point is the Census internal point; reach_km its land area as a circle, widened (an
 * incorporated place only; a census-designated place gets 3 km).
 */
function placeInfo(geoid) {
  const { byGeoid, reach } = placeData();
  const place = byGeoid.get(String(geoid || ''));
  if (!place) return null;
  const fips = countyAt(place.lat, place.lng);
  const county = fips ? countyInfo(fips) : null;
  return {
    geoid: place.geoid, name: place.name, state: place.state, lat: place.lat, lng: place.lng,
    reach_km: reach[place.geoid] || 3, incorporated: Boolean(reach[place.geoid]),
    county_fips: county?.fips || null, county_name: county?.name || null, metro_code: county?.metro_code || null,
    label: `${place.name}, ${place.state}`,
  };
}

/** The GEOID of the town of that name in that state (the largest, when two share it), or null. */
function placeIdFor(city, state) {
  return placeData().byName.get(`${String(city || '').trim().toLowerCase()}|${String(state || '').trim().toUpperCase()}`) || null;
}

// People write "Saint Paul", "Ft Worth" or "Mt. Vernon"; the Census writes "St. Paul", "Fort Worth", "Mount Vernon".
const TOWN_SPELLINGS = [[/^(saint|st) /i, 'St. '], [/^(ft\.?) /i, 'Fort '], [/^(mt\.?) /i, 'Mount ']];

/** The Census point of the town of that name in that state as { latitude, longitude }, or null: names only, no outlines read. */
function placePoint(city, state) {
  const name = String(city || '').trim().replace(/\s+/g, ' ');
  const spelled = TOWN_SPELLINGS.reduce((text, [from, to]) => text.replace(from, to), name);
  const place = placeData().byGeoid.get(placeIdFor(name, state) || placeIdFor(spelled, state));
  return place ? { latitude: place.lat, longitude: place.lng } : null;
}

/** Every state, DC and Puerto Rico in the reference data, by code. */
function stateCodes() {
  return Object.keys(referenceTables().states);
}

// ── County outlines ─────────────────────────────────────────────────────────

let outlines = null; // { rings: [{ fips, points: Int32Array, minLat, maxLat, minLng, maxLng }], cells, byFips, factor }

function decodeRing(encoded, factor) {
  const values = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    for (const axis of [0, 1]) {
      let shift = 0;
      let result = 0;
      let byte;
      do {
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += delta; else lng += delta;
    }
    values.push(lat, lng);
  }
  return { points: Int32Array.from(values), factor };
}

function cellKey(latCell, lngCell) {
  return `${latCell}:${lngCell}`;
}

// Outlines from one bundled file: { rings, cells, byFips (by the file's own key), factor }.
function readShapes(fileName) {
  const started = Date.now();
  const file = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(DATA_DIR, fileName))).toString('utf8'));
  const factor = 10 ** (file.precision || 5);
  const rings = [];
  const cells = new Map();
  const byFips = new Map(); // fips -> its rings
  for (const [fips, encodedRings] of Object.entries(file.shapes)) {
    byFips.set(fips, []);
    for (const encoded of encodedRings) {
      const { points } = decodeRing(encoded, factor);
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLng = Infinity;
      let maxLng = -Infinity;
      for (let i = 0; i < points.length; i += 2) {
        if (points[i] < minLat) minLat = points[i];
        if (points[i] > maxLat) maxLat = points[i];
        if (points[i + 1] < minLng) minLng = points[i + 1];
        if (points[i + 1] > maxLng) maxLng = points[i + 1];
      }
      const ring = { fips, points, minLat, maxLat, minLng, maxLng };
      const at = rings.push(ring) - 1;
      byFips.get(fips).push(ring);
      for (let la = Math.floor(minLat / factor / CELL_DEG); la <= Math.floor(maxLat / factor / CELL_DEG); la += 1) {
        for (let ln = Math.floor(minLng / factor / CELL_DEG); ln <= Math.floor(maxLng / factor / CELL_DEG); ln += 1) {
          const key = cellKey(la, ln);
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(at);
        }
      }
    }
  }
  logger.info('Around you geography loaded', { file: fileName, rings: rings.length, cells: cells.size, ms: Date.now() - started });
  return { rings, cells, byFips, factor };
}

function loadOutlines() {
  if (!outlines) outlines = readShapes('countyShapes.json.gz');
  return outlines;
}

let townOutlines = null; // the incorporated towns with their own government site (placeShapes.json.gz)
function loadTownOutlines() {
  if (!townOutlines) townOutlines = readShapes('placeShapes.json.gz');
  return townOutlines;
}

/** The GEOID of the incorporated town (one with a government site) whose outline holds the point, or null. */
function placeAt(latitude, longitude) {
  const { rings, cells, factor } = loadTownOutlines();
  const lat = Math.round(latitude * factor);
  const lng = Math.round(longitude * factor);
  const holding = new Map();
  for (const at of cells.get(cellKey(Math.floor(latitude / CELL_DEG), Math.floor(longitude / CELL_DEG))) || []) {
    const ring = rings[at];
    if (ringHolds(ring, lat, lng)) holding.set(ring.fips, (holding.get(ring.fips) || 0) + 1);
  }
  const inside = [...holding].filter(([, count]) => count % 2 === 1).map(([geoid]) => geoid);
  return inside[0] || null;
}

/** Whether the bundled outlines include this town (else its region is matched by its circle). */
function hasTownOutline(geoid) {
  return loadTownOutlines().byFips.has(String(geoid || ''));
}

// Even-odd ray cast on one ring, in the file's integer units.
function ringHolds(ring, lat, lng) {
  if (lat < ring.minLat || lat > ring.maxLat || lng < ring.minLng || lng > ring.maxLng) return false;
  const p = ring.points;
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const yi = p[i];
    const xi = p[i + 1];
    const yj = p[j];
    const xj = p[j + 1];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Kilometres from a point to a ring's nearest edge (flat-earth over a few kilometres is close enough).
function kmToRing(ring, lat, lng, factor) {
  const kmPerLat = 111.32 / factor;
  const kmPerLng = (111.32 * Math.cos((lat / factor) * (Math.PI / 180))) / factor;
  const p = ring.points;
  let best = Infinity;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const ay = (p[j] - lat) * kmPerLat;
    const ax = (p[j + 1] - lng) * kmPerLng;
    const by = (p[i] - lat) * kmPerLat;
    const bx = (p[i + 1] - lng) * kmPerLng;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best) best = d;
  }
  return best;
}

/** The 5-digit FIPS code of the county holding the point, or null. */
function countyAt(latitude, longitude) {
  const { rings, cells, factor } = loadOutlines();
  const lat = Math.round(latitude * factor);
  const lng = Math.round(longitude * factor);
  const latCell = Math.floor(latitude / CELL_DEG);
  const lngCell = Math.floor(longitude / CELL_DEG);
  const holding = new Map(); // fips -> rings holding the point
  for (const at of cells.get(cellKey(latCell, lngCell)) || []) {
    const ring = rings[at];
    if (ringHolds(ring, lat, lng)) holding.set(ring.fips, (holding.get(ring.fips) || 0) + 1);
  }
  const inside = [...holding].filter(([, count]) => count % 2 === 1).map(([fips]) => fips);
  if (inside.length === 1) return inside[0];
  if (inside.length > 1) {
    // Two simplified outlines overlap by a few metres: the smaller county (an independent city inside a county's hole).
    const size = (fips) => rings.filter((ring) => ring.fips === fips)
      .reduce((sum, ring) => sum + (ring.maxLat - ring.minLat) * (ring.maxLng - ring.minLng), 0);
    return inside.sort((a, b) => size(a) - size(b))[0];
  }
  // In no outline: the nearest county within NEAR_KM (a home on the shore, or between two simplified borders).
  let best = null;
  const seen = new Set();
  const marginLat = (NEAR_KM / 111.32) * factor;
  const marginLng = marginLat / Math.max(Math.cos(latitude * (Math.PI / 180)), 0.2);
  for (let la = latCell - 1; la <= latCell + 1; la += 1) {
    for (let ln = lngCell - 1; ln <= lngCell + 1; ln += 1) {
      for (const at of cells.get(cellKey(la, ln)) || []) {
        if (seen.has(at)) continue;
        seen.add(at);
        const ring = rings[at];
        if (lat < ring.minLat - marginLat || lat > ring.maxLat + marginLat
          || lng < ring.minLng - marginLng || lng > ring.maxLng + marginLng) continue;
        const d = kmToRing(ring, lat, lng, factor);
        if (d <= NEAR_KM && (!best || d < best.d)) best = { fips: ring.fips, d };
      }
    }
  }
  return best ? best.fips : null;
}

/**
 * Kilometres from a point to a county: 0 inside it, else to its nearest outline edge (simplified to about 40 m).
 * Infinity for an unknown county. Used to keep a county region's wildfires and road work to the county and its edge.
 */
const countyBoxes = new Map(); // fips -> { minLat, maxLat, minLng, maxLng } in file units
const FAR_KM = 100; // past this far outside a county's box, the box's distance is answer enough

// A county's outline box in the file's units, or null for an unknown county.
function boxInUnits(fips) {
  const key = String(fips || '');
  const own = loadOutlines().byFips.get(key);
  if (!own || !own.length) return null;
  if (!countyBoxes.has(key)) {
    countyBoxes.set(key, {
      minLat: Math.min(...own.map((ring) => ring.minLat)),
      maxLat: Math.max(...own.map((ring) => ring.maxLat)),
      minLng: Math.min(...own.map((ring) => ring.minLng)),
      maxLng: Math.max(...own.map((ring) => ring.maxLng)),
    });
  }
  return countyBoxes.get(key);
}

/** A county's bounding box in degrees ({ minLat, maxLat, minLng, maxLng }), or null for an unknown county. */
function countyBox(fips) {
  const box = boxInUnits(fips);
  if (!box) return null;
  const { factor } = loadOutlines();
  return { minLat: box.minLat / factor, maxLat: box.maxLat / factor, minLng: box.minLng / factor, maxLng: box.maxLng / factor };
}

function kmFromCounty(fips, latitude, longitude) {
  const { byFips, factor } = loadOutlines();
  const own = byFips.get(String(fips || ''));
  if (!own || !own.length) return Infinity;
  const lat = Math.round(Number(latitude) * factor);
  const lng = Math.round(Number(longitude) * factor);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return Infinity;
  // A point far outside the county's box: the distance to the box (never more than the real distance).
  const box = boxInUnits(fips);
  const kmPerUnit = 111.32 / factor;
  const outLat = Math.max(box.minLat - lat, 0, lat - box.maxLat) * kmPerUnit;
  const outLng = Math.max(box.minLng - lng, 0, lng - box.maxLng) * kmPerUnit
    * Math.cos(Number(latitude) * (Math.PI / 180));
  const boxKm = Math.hypot(outLat, outLng);
  if (boxKm > FAR_KM) return boxKm;
  const holdingRings = own.filter((ring) => ringHolds(ring, lat, lng)).length;
  if (holdingRings % 2 === 1) return 0;
  return Math.min(...own.map((ring) => kmToRing(ring, lat, lng, factor)));
}

// ── Points ──────────────────────────────────────────────────────────────────

function usablePoint(latitude, longitude) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null; // where a phone with no fix says it is
  return { lat, lng };
}

const pointMemo = new Map(); // "lat,lng" rounded to 3 decimals -> geo or null; in memory only

/**
 * The point's county, metro and state from the bundled Census files, or null when no US county holds it.
 * Synchronous, no outside call; the point is rounded to three decimals for the memo and never logged. `keep` false: not
 * even the memo has it (a place someone gave for one answer, services/ideas).
 */
function resolveGeo({ latitude, longitude, keep = true } = {}) {
  const point = usablePoint(latitude, longitude);
  if (!point) return null;
  const key = `${point.lat.toFixed(3)},${point.lng.toFixed(3)}`;
  if (pointMemo.has(key)) {
    const kept = pointMemo.get(key);
    pointMemo.delete(key); // most recently used last
    pointMemo.set(key, kept);
    return kept;
  }
  const fips = countyAt(point.lat, point.lng);
  const county = fips ? countyInfo(fips) : null;
  let geo = null;
  if (county) {
    const metro = county.metro_code ? metroInfo(county.metro_code) : null;
    const state = stateInfo(county.state);
    geo = {
      county: { fips: county.fips, name: county.name, state: county.state, label: county.label },
      metro: metro ? { code: metro.code, title: metro.title, short: metro.short, kind: metro.kind, label: metro.label } : null,
      state: state ? { code: state.code, fips: state.fips, name: state.name } : null,
      keys: [`county:${county.fips}`, ...(metro ? [`metro:${metro.code}`] : []), ...(state ? [`state:${state.code}`] : [])],
    };
  }
  if (!keep) return geo;
  pointMemo.set(key, geo);
  if (pointMemo.size > POINT_MEMO_MAX) pointMemo.delete(pointMemo.keys().next().value);
  return geo;
}

// ── Regions ─────────────────────────────────────────────────────────────────

let regionCache = { index: null, expires: 0, loading: null, version: null, checkedAt: 0 };
const changeListeners = new Set();

// The newest seeder_config.updated_at: every writer that makes, keys or turns on a region, or turns a region's source
// on or off, moves it (touchRegions).
// The regions' version: how many there are and the newest change, so a region added, changed (writers bump updated_at
// through touchRegions) or deleted all count.
async function regionsVersion() {
  const { data, count, error } = await supabaseAdmin.from('seeder_config').select('updated_at', { count: 'exact' })
    .order('updated_at', { ascending: false }).limit(1);
  if (error) throw error;
  return `${count ?? 0}:${data?.[0]?.updated_at || ''}`;
}

async function loadActiveRegions() {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin
      .from('seeder_config')
      .select(REGION_COLUMNS)
      .eq('active', true)
      .order('region', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  const byKey = new Map();
  const circles = []; // regions without a key, matched by their circles as before the tiers
  const places = []; // place regions, matched by their circles (a city's extent)
  for (const row of rows) {
    if (!Number.isFinite(Number(row.lat)) || !Number.isFinite(Number(row.lng))) continue;
    if (row.geo_key) byKey.set(row.geo_key, row);
    if (row.geo_tier === 'place') places.push(row);
    else if (!row.geo_key) circles.push(row);
  }
  return { rows, byKey, circles, places };
}

async function regionIndex() {
  const now = Date.now();
  if (regionCache.index && now < regionCache.expires) {
    if (now - regionCache.checkedAt < VERSION_CHECK_MS) return regionCache.index;
    // Another process may have changed a region: one row tells.
    regionCache.checkedAt = now;
    const version = await regionsVersion().catch(() => regionCache.version);
    if (version === regionCache.version) return regionCache.index;
    regionCache.expires = 0;
  }
  if (regionCache.loading) return regionCache.loading;
  const hadIndex = Boolean(regionCache.index);
  const loading = Promise.all([loadActiveRegions(), regionsVersion().catch(() => null)])
    .then(([index, version]) => {
      if (regionCache.loading === loading) {
        regionCache = { index, expires: Date.now() + REGION_TTL_MS, loading: null, version, checkedAt: Date.now() };
      }
      if (hadIndex) {
        for (const listener of changeListeners) {
          try { listener(); } catch (err) { logger.warn('Around you region listener failed', { error: err.message }); }
        }
      }
      return index;
    })
    .catch((error) => {
      if (regionCache.loading === loading) regionCache.loading = null;
      throw error;
    });
  regionCache.loading = loading;
  return loading;
}

/** Forget the active regions; the next read loads them again (call after a region is made, keyed or turned on). */
function resetRegionCache() {
  regionCache = { index: null, expires: 0, loading: null, version: null, checkedAt: 0 };
}

/** Runs `fn` in this process whenever its regions are reloaded after a change. Returns a function that stops it. */
function onRegionsChanged(fn) {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

/**
 * A region changed, or one of its sources was turned on or off: its updated_at moves so every process notices within
 * VERSION_CHECK_MS, and this process forgets its regions now.
 */
async function touchRegions(regionIds) {
  const ids = [...new Set((regionIds || []).filter(Boolean))];
  if (!ids.length) return;
  const { error } = await supabaseAdmin.from('seeder_config').update({ updated_at: new Date().toISOString() }).in('region', ids);
  if (error) logger.warn('Around you regions not touched', { error: error.message });
  resetRegionCache();
}

function metersTo(row, lat, lng) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(Number(row.lat) - lat);
  const dLng = toRad(Number(row.lng) - lng);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat)) * Math.cos(toRad(Number(row.lat))) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function holding(rows, lat, lng) {
  return rows
    .map((row) => ({ row, meters: metersTo(row, lat, lng) }))
    .filter(({ row, meters }) => Number.isFinite(meters) && meters <= (Number(row.radius_meters) || DEFAULT_RADIUS_M))
    .sort((a, b) => a.meters - b.meters)
    .map(({ row }) => row);
}

function tagged(row, tier, matchedBy) {
  return { ...row, tier, matched_by: matchedBy };
}

/**
 * The regions Around you reads for a point, in order: place, county, metro, state. See the file's comment.
 */
async function resolveAround({ latitude, longitude, keep = true } = {}) {
  const point = usablePoint(latitude, longitude);
  if (!point) return { geo: null, regions: [] };
  const geo = resolveGeo({ latitude: point.lat, longitude: point.lng, keep });
  const index = await regionIndex();
  const { lat, lng } = point;
  if (!geo) {
    // Not in a US county: the circles that hold it, as before the tiers.
    const regions = holding(index.circles, lat, lng).slice(0, 2)
      .map((row) => tagged(row, row.geo_tier || 'county', 'circle'));
    return { geo: null, regions };
  }
  const out = [];
  const used = new Set();
  const add = (row, tier, matchedBy) => {
    if (!row || used.has(row.region)) return;
    used.add(row.region);
    out.push(tagged(row, tier, matchedBy));
  };
  // A town's region: the town whose outline holds the point; a town the outlines lack, by its circle.
  if (index.places.length) {
    const town = placeAt(lat, lng);
    const byOutline = town ? index.byKey.get(`place:${town}`) : null;
    if (byOutline) add(byOutline, 'place', 'key');
    else {
      const byCircle = holding(index.places.filter((row) => !hasTownOutline(String(row.geo_key || '').slice(6))), lat, lng)
        .find((row) => !row.county_fips || row.county_fips === geo.county.fips);
      add(byCircle, 'place', 'circle');
    }
  }
  // The county's region, then one region from before the tiers whose circle holds the point in this county.
  add(index.byKey.get(`county:${geo.county.fips}`), 'county', 'key');
  const legacy = holding(index.circles, lat, lng)
    .find((row) => (!row.county_fips || row.county_fips === geo.county.fips)
      && row.geo_tier !== 'metro' && row.geo_tier !== 'state');
  add(legacy, 'county', 'circle');
  if (geo.metro) add(index.byKey.get(`metro:${geo.metro.code}`), 'metro', 'key');
  if (geo.state) add(index.byKey.get(`state:${geo.state.code}`), 'state', 'key');
  out.sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier));
  return { geo, regions: out };
}

/** The active regions for a point, in reading order (place, county, metro, state). */
async function resolveAroundRegions({ latitude, longitude } = {}) {
  return (await resolveAround({ latitude, longitude })).regions;
}

const openedAt = new Map(); // region id -> when this process last stamped it

/** Stamps seeder_config.last_opened_at for regions someone just read, at most once an hour per region. */
async function markRegionsOpened(regionIds) {
  const now = Date.now();
  const due = [...new Set(regionIds || [])].filter((id) => id && now - (openedAt.get(id) || 0) >= OPENED_EVERY_MS);
  if (!due.length) return 0;
  due.forEach((id) => openedAt.set(id, now));
  if (openedAt.size > 10_000) {
    for (const [id, at] of openedAt) if (now - at >= OPENED_EVERY_MS) openedAt.delete(id);
  }
  const { error } = await supabaseAdmin.from('seeder_config')
    .update({ last_opened_at: new Date(now).toISOString() }).in('region', due);
  if (error) {
    due.forEach((id) => openedAt.delete(id));
    logger.warn('Around you: last opened not recorded', { error: error.message });
    return 0;
  }
  return due.length;
}

module.exports = {
  resolveGeo,
  resolveAround,
  resolveAroundRegions,
  resetRegionCache,
  touchRegions,
  onRegionsChanged,
  markRegionsOpened,
  countyInfo,
  metroInfo,
  stateInfo,
  stateCodes,
  countiesInState,
  placeInfo,
  placeIdFor,
  placePoint,
  countyAt,
  placeAt,
  kmFromCounty,
  countyBox,
  TIER_ORDER,
};
