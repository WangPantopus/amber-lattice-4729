'use strict';

// The listings the business map leaves out or corrects beyond the catalog's own rules (CONTRACT.md §4, §8;
// business-catalog-v2 Step 2):
//   - claimed: a Pantopus business holds the listing's id (attributes.catalog_ids.pantopus_id, after a claim); its own
//     marker stands for it. While that business has no marker (a draft, an unpublished page, no point yet) the listing stays,
//     unless the business keeps an address private (`waiting`). A deleted business claims nothing any more.
//   - suppressed: an admin accepted a report of kind closed, not_a_business, duplicate or remove_my_listing, or a
//     Pantopus home is at the address of a storefront pinned from a public permit, a suggestion or a correction (./homesAt.js).
//   - overrides: an admin accepted a wrong_place report with corrected fields or saved a direct listing override.
// All three are read whole and kept a minute (with <1 s cross-instance invalidation via Postgres LISTEN/NOTIFY on the
// shared sync_changed channel), and every id is followed through the live catalog file's aliases so claims,
// suppressions and overrides outlive monthly rebuilds.

const crypto = require('node:crypto');
const logger = require('../../utils/logger');
const { encodeGeohash, decodeGeohashBbox } = require('../../utils/geohash');
const catalog = require('../businessCatalog');
const { fold } = require('../businessCatalog/format');
const cache = require('./cache');
const { shapeSubmission } = require('./submissions');
const { listingsAtHomes } = require('./homesAt');

const TTL_MS = 60 * 1000;
const RETRY_MS = 5 * 1000;
// A copy this old, on a server nobody asked for a while, is waited for like the first.
const MOST_OLD_MS = 10 * 60 * 1000;
const HIDING_KINDS = ['closed', 'not_a_business', 'duplicate', 'remove_my_listing'];
const PAGE = 1000;
const OVERRIDE_SELECT = [
  'id', 'pantopus_id', 'note', 'reviewed_at', 'reviewed_by',
  'override_name', 'override_street', 'override_city', 'override_state', 'override_zipcode',
  'override_lat', 'override_lng', 'override_serves_area', 'override_phone_e164',
  'override_website', 'override_source', 'override_updated_at',
].join(', ');

const SUBMISSION_SELECT = [
  'id', 'pantopus_id', 'name', 'category_group', 'category',
  'street', 'city', 'state', 'zipcode', 'lat', 'lng', 'geohash6',
  'phone_e164', 'website', 'created_at', 'reviewed_at',
].join(', ');

// { version, at, release, claimed: Map(id → business_user_id), byBusiness: Map(business_user_id → id),
//   waiting: Set(id) (claimed, with no marker of the business to stand for it), suppressed: Set(id), twice: Set(id) (suppressed only as another row's double), overrides: Map(id → Override), submissions: Map(id → Submission),
//   where: Map(id → { geohash6, group, pinnable }), taken: [{ name, street, lat, lng }] }
let state = null;
let loading = null;
// Raised by invalidate(): what was read before it is no longer enough, and stays only for when the next read fails.
let generation = 0;
let failedAt = 0;
let syncSubscribed = false;

async function readAll(build) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < PAGE) return out;
  }
}

function shapeOverride(row, liveId) {
  const hasCoords = Number.isFinite(Number(row.override_lat)) && Number.isFinite(Number(row.override_lng))
    && row.override_lat != null && row.override_lng != null;
  const lat = hasCoords ? Number(row.override_lat) : null;
  const lng = hasCoords ? Number(row.override_lng) : null;
  const geohash6 = hasCoords ? encodeGeohash(lat, lng, 6) : null;
  return {
    pantopus_id: liveId,
    name: row.override_name || null,
    street: row.override_street || null,
    city: row.override_city || null,
    state: row.override_state || null,
    zipcode: row.override_zipcode || null,
    lat,
    lng,
    geohash6,
    geohash5: geohash6 ? geohash6.slice(0, 5) : null,
    serves_area: typeof row.override_serves_area === 'boolean' ? row.override_serves_area : null,
    phone_e164: row.override_phone_e164 || null,
    website: row.override_website || null,
    source: row.override_source || 'admin',
    source_report_id: row.id || null,
    note: row.note || null,
    updated_at: row.override_updated_at || row.reviewed_at || null,
    updated_by: row.reviewed_by || null,
  };
}

async function readOverrides(supabaseAdmin) {
  try {
    return await readAll(() => supabaseAdmin.from('BusinessListingReport')
      .select(OVERRIDE_SELECT)
      .eq('status', 'accepted')
      .not('override_source', 'is', null)
      .order('override_updated_at', { ascending: false, nullsFirst: false })
      .order('reviewed_at', { ascending: false, nullsFirst: false }));
  } catch (err) {
    // Backwards-compatible during rolling deploys before the additive override columns are migrated.
    if (err && (err.code === '42703' || /override_source/i.test(String(err.message || '')))) {
      logger.warn('business_map.override_columns_unavailable', { error: err.message });
      return [];
    }
    throw err;
  }
}

function osmRefToListingId(ref) {
  const m = String(ref || '').trim().match(/^(node|way|relation)\/([0-9]{1,20})$/);
  if (!m) return null;
  return `osm:${m[1][0]}${m[2]}`;
}

async function readApprovedSubmissions(supabaseAdmin) {
  try {
    return await readAll(() => supabaseAdmin.from('BusinessListingSubmission')
      .select(SUBMISSION_SELECT)
      .eq('status', 'approved')
      .order('reviewed_at', { ascending: false, nullsFirst: false }));
  } catch (err) {
    // Backwards-compatible during rolling deploys before BusinessListingSubmission is migrated.
    if (err && (err.code === '42P01' || /BusinessListingSubmission/i.test(String(err.message || '')))) {
      logger.warn('business_map.submissions_table_unavailable', { error: err.message });
      return [];
    }
    throw err;
  }
}

async function load() {
  // eslint-disable-next-line global-require
  const supabaseAdmin = require('../../config/supabaseAdmin');
  const [allClaims, reports, overrideRows, submissionRows] = await Promise.all([
    readAll(() => supabaseAdmin.rpc('business_map_claims')),
    readAll(() => supabaseAdmin.from('BusinessListingReport')
      .select('pantopus_id, kind')
      .eq('status', 'accepted')
      .in('kind', HIDING_KINDS)
      .order('pantopus_id')),
    readOverrides(supabaseAdmin),
    readApprovedSubmissions(supabaseAdmin),
  ]);
  // A deleted business holds nothing, but an address it kept private stays private.
  // Of two that hold one listing, the one that is on the map stands for it.
  const kept = allClaims.filter((c) => c.live || c.address_private).sort((a, b) => Number(b.on_map) - Number(a.on_map));
  const claims = kept.filter((c) => c.pantopus_id);
  const osmClaims = kept.filter((c) => c.osm_ref);
  const atHomes = await listingsAtHomes([...submissionRows, ...overrideRows.map((o) => ({
    pantopus_id: o.pantopus_id, street: o.override_street, state: o.override_state, zipcode: o.override_zipcode,
  }))]);
  const rawIds = [...new Set([
    ...claims.map((c) => c.pantopus_id),
    ...reports.map((r) => r.pantopus_id),
    ...overrideRows.map((o) => o.pantopus_id),
    ...atHomes,
  ].filter(Boolean))];
  const resolved = await catalog.resolveIds(rawIds);
  const idOf = (raw) => resolved.get(raw)?.id || raw;
  const claimed = new Map();
  const waiting = new Set();
  const claim = (id, c) => {
    if (claimed.has(id)) return;
    claimed.set(id, c.business_user_id);
    if (!c.on_map && !c.address_private) waiting.add(id);
  };
  for (const c of claims) claim(idOf(c.pantopus_id), c);
  const byBusiness = new Map([...claimed].map(([id, business]) => [business, id]));
  for (const c of osmClaims) {
    const osmId = osmRefToListingId(c.osm_ref);
    if (!osmId) continue;
    claim(osmId, c);
    if (!byBusiness.has(c.business_user_id)) byBusiness.set(c.business_user_id, osmId);
  }
  const suppressed = new Set([...reports.map((r) => r.pantopus_id), ...atHomes].map(idOf));
  // The double of a listing that stays: the business is still there.
  const ended = new Set([...reports.filter((r) => r.kind !== 'duplicate').map((r) => r.pantopus_id), ...atHomes].map(idOf));
  const twice = new Set([...suppressed].filter((id) => !ended.has(id)));
  const overrides = new Map();
  for (const row of overrideRows) {
    if (!row.pantopus_id) continue;
    const liveId = idOf(row.pantopus_id);
    // Rows are ordered newest-first, so the first active override per live id wins.
    if (!overrides.has(liveId)) overrides.set(liveId, shapeOverride(row, liveId));
  }
  const submissions = new Map();
  for (const row of submissionRows) {
    if (!row.pantopus_id) continue;
    submissions.set(row.pantopus_id, shapeSubmission(row));
  }
  const where = new Map();
  for (const value of resolved.values()) {
    where.set(value.id, { geohash6: value.geohash6, group: value.group, pinnable: value.pinnable });
  }
  // Where the listings kept off the map are, and where the corrected ones were: OpenStreetMap's copy of one mustn't
  // bring it back (./osmFallback.js).
  const taken = [...resolved.values()].filter((place) => place.pinnable).map(({ id, name, street, lat, lng }) => ({ id, name, street, lat, lng }));
  for (const [id, place] of submissions) {
    if (suppressed.has(id) || claimed.has(id) || overrides.has(id)) taken.push({ id, name: place.name, street: place.street, lat: place.lat, lng: place.lng });
  }
  const says = { claimed, byBusiness, waiting, suppressed, twice, overrides, submissions, where, taken };
  return { version: versionOf(says), at: Date.now(), release: catalog.status().release, ...says };
}

/** The same for the same content, on every server and after a reload that found nothing new: what the caches' keys carry. */
function versionOf(says) {
  const content = Object.values(says).map((part) => [...part].map((entry) => JSON.stringify(entry)).sort());
  return crypto.createHash('sha256').update(JSON.stringify(content)).digest('base64url').slice(0, 16);
}

/**
 * Subscribe once to the shared Postgres LISTEN/NOTIFY channel (syncChangedService) so admin overrides,
 * accepted hiding reports and business claims invalidate every API instance in <1 s.
 */
function ensureSyncListener() {
  if (syncSubscribed || process.env.NODE_ENV === 'test') return;
  syncSubscribed = true;
  try {
    // eslint-disable-next-line global-require
    const syncChanged = require('../syncChangedService');
    if (typeof syncChanged.onChange === 'function') {
      syncChanged.onChange((change) => {
        if (!change) return;
        if (change.t === 'BusinessListingReport' || change.t === 'BusinessClaim' || change.t === 'BusinessListingSubmission') {
          invalidate(typeof change.b === 'string' && change.b ? change.b : null);
        }
      });
    }
  } catch (err) {
    logger.debug('business_map.sync_listener_skipped', { error: err.message });
  }
}

function reload() {
  if (!loading) {
    const asked = generation;
    loading = load()
      .then((next) => { state = { ...next, generation: asked }; failedAt = 0; return state; })
      .catch((err) => {
        failedAt = Date.now();
        logger.warn('business_map.exclusions_failed', { error: err.message });
        // Keep what was known; with nothing known yet, fail rather than show a listing a report took down.
        if (state) return state;
        throw err;
      })
      .finally(() => { loading = null; });
  }
  return loading;
}

/**
 * The current exclusions & overrides. A copy a few minutes old is answered at once while the next one is read; only the first
 * read, a change somebody just made (invalidate), a new catalog file and a copy older than that are waited for.
 */
async function current() {
  ensureSyncListener();
  const release = catalog.status().release;
  const usable = () => state && state.generation === generation && state.release === release;
  if (usable() && Date.now() - state.at < MOST_OLD_MS) {
    if (Date.now() - state.at >= TTL_MS && Date.now() - failedAt >= RETRY_MS) reload().catch(() => {});
    return state;
  }
  // The database didn't answer a moment ago: what was known then, without making every request wait for it again.
  if (state && Date.now() - failedAt < RETRY_MS) return state;
  const read = await reload();
  // A read that began before the change doesn't have it.
  return usable() || Date.now() - failedAt < RETRY_MS ? state || read : reload();
}

/** Forget the exclusions snapshot and evict affected L1 caches (claim, accepted report, override or catalog swap). */
function invalidate(pantopusId = null) {
  generation += 1;
  cache.invalidateCard(pantopusId);
  cache.clearMapCaches();
}

/** Is this live id hidden from the map's listings (its business's own marker stands for it, or it is suppressed)? */
const hides = (ex, id) => Boolean((ex?.claimed?.has(id) && !ex.waiting?.has(id)) || ex?.suppressed?.has(id));

/**
 * Spatial index of active non-hidden overrides with coordinates, grouped by geohash-5 prefix.
 * Built once per snapshot (in readsWorker on sync_ex and lazily on main-thread calls) so viewport
 * injection is O(cells in view) rather than scanning every override nationwide.
 */
function indexOverrides(ex) {
  if (!ex) return new Map();
  if (ex.overridesByCell5) return ex.overridesByCell5;
  const byCell5 = new Map();
  if (ex.overrides && ex.overrides.size > 0) {
    for (const [id, ov] of ex.overrides) {
      if (hides(ex, id)) continue;
      const g5 = ov.geohash5
        || (ov.lat != null && ov.lng != null ? encodeGeohash(ov.lat, ov.lng, 5) : null)
        || ex.where?.get(id)?.geohash6?.slice(0, 5)
        || null;
      if (!g5) continue;
      if (!byCell5.has(g5)) byCell5.set(g5, []);
      byCell5.get(g5).push(ov);
    }
  }
  ex.overridesByCell5 = byCell5;
  return byCell5;
}

/**
 * Spatial index of approved non-hidden neighbor submissions grouped by effective geohash-5 prefix
 * (accounting for any admin override that moved the pin). One corrected to serve an area is among them: it has no pin
 * (map.js) and is in the lists (search.js). Built once per snapshot like indexOverrides().
 */
function indexSubmissions(ex) {
  if (!ex) return new Map();
  if (ex.submissionsByCell5) return ex.submissionsByCell5;
  const byCell5 = new Map();
  if (ex.submissions && ex.submissions.size > 0) {
    for (const [id, sub] of ex.submissions) {
      if (hides(ex, id)) continue;
      const ov = ex.overrides?.get(id);
      const g5 = ov?.geohash5 || sub.geohash5 || (sub.geohash6 ? sub.geohash6.slice(0, 5) : null);
      if (!g5) continue;
      if (!byCell5.has(g5)) byCell5.set(g5, []);
      byCell5.get(g5).push(sub);
    }
  }
  ex.submissionsByCell5 = byCell5;
  return byCell5;
}

/**
 * The geohash-5 cells of an index (indexOverrides, indexSubmissions) that a view touches, south to north and west to
 * east. The view's own cells are listed only when they are fewer than the index's; otherwise the index is walked, so
 * a view of the whole world costs no more than the overrides or submissions there are.
 */
function indexedCellsIn(byCell5, view) {
  const covering = catalog.cellsCovering(view, 5, byCell5.size);
  if (covering) return covering.filter((cell) => byCell5.has(cell));
  return [...byCell5.keys()]
    .map((cell) => ({ cell, box: decodeGeohashBbox(cell) }))
    .filter(({ box }) => box.minLat <= view.north && box.maxLat > view.south
      && box.minLng <= view.east && box.maxLng > view.west)
    .sort((a, b) => a.box.minLat - b.box.minLat || a.box.minLng - b.box.minLng)
    .map(({ cell }) => cell);
}

/** The brand of a listing somebody gave a name: none when the name no longer says it, as after a shop changed hands. */
function brandAs(name, brand) {
  if (!name || !brand) return brand;
  const said = ` ${fold(name)} `;
  return fold(brand).split(' ').every((word) => said.includes(` ${word}`)) ? brand : null;
}

/** Where a listing that serves an area is said to be: the middle of its map cell, about 5 km wide, never its own point. */
function areaPoint(lat, lng) {
  const box = decodeGeohashBbox(encodeGeohash(lat, lng, 5));
  return { lat: (box.minLat + box.maxLat) / 2, lng: (box.minLng + box.maxLng) / 2 };
}

/**
 * Overlay non-null override fields onto a raw catalog SQLite row (for map.js / search.js). The file has a listing that
 * serves an area at its ZIP's middle; one corrected to serve an area, or given a point, is put at its area's (areaPoint):
 * a search of a small box would find its own.
 */
function applyOverrideToRow(row, ov) {
  if (!ov) return row;
  const moved = ov.lat != null && ov.lng != null;
  const nextHomeLike = ov.serves_area === true ? 1 : (ov.serves_area === false ? 0 : row.is_home_like);
  let at = { lat: ov.lat != null ? ov.lat : row.lat, lng: ov.lng != null ? ov.lng : row.lng };
  let geohash6 = ov.geohash6 || (moved ? encodeGeohash(at.lat, at.lng, 6) : row.geohash6);
  if (nextHomeLike === 1 && (moved || row.is_home_like !== 1) && Number.isFinite(at.lat) && Number.isFinite(at.lng)) {
    at = areaPoint(at.lat, at.lng);
    geohash6 = encodeGeohash(at.lat, at.lng, 6);
  }
  return {
    ...row,
    name: ov.name || row.name,
    brand: brandAs(ov.name, row.brand),
    street: nextHomeLike === 1 ? null : (ov.street !== null && ov.street !== undefined ? ov.street : row.street),
    city: ov.city !== null && ov.city !== undefined ? ov.city : row.city,
    state: ov.state !== null && ov.state !== undefined ? ov.state : row.state,
    zipcode: ov.zipcode !== null && ov.zipcode !== undefined ? ov.zipcode : row.zipcode,
    ...at,
    geohash6,
    is_home_like: nextHomeLike,
    phone_e164: ov.phone_e164 || row.phone_e164,
    phone_is_registry: ov.phone_e164 ? 0 : row.phone_is_registry,
    website: ov.website || row.website,
    address_status: (ov.street != null || moved) ? 'verified' : row.address_status,
    source_date: ov.updated_at ? String(ov.updated_at).slice(0, 10) : row.source_date,
  };
}

/** Overlay non-null override fields onto a shaped CatalogPlace (for listing.js / businessClaim/enrich.js). */
function applyOverrideToPlace(place, ov) {
  if (!ov || !place) return place;
  const homeLike = ov.serves_area === true ? true : (ov.serves_area === false ? false : Boolean(place.home_like));
  return {
    ...place,
    name: ov.name || place.name,
    brand: brandAs(ov.name, place.brand),
    street: homeLike ? null : (ov.street !== null && ov.street !== undefined ? ov.street : place.street),
    city: ov.city !== null && ov.city !== undefined ? ov.city : place.city,
    state: ov.state !== null && ov.state !== undefined ? ov.state : place.state,
    zipcode: ov.zipcode !== null && ov.zipcode !== undefined ? ov.zipcode : place.zipcode,
    lat: homeLike ? null : (ov.lat != null ? ov.lat : place.lat),
    lng: homeLike ? null : (ov.lng != null ? ov.lng : place.lng),
    phone_e164: ov.phone_e164 || place.phone_e164,
    website: ov.website || place.website,
    home_like: homeLike,
    source_date: ov.updated_at ? String(ov.updated_at).slice(0, 10) : place.source_date,
  };
}

module.exports = {
  current,
  invalidate,
  hides,
  indexOverrides,
  indexedCellsIn,
  indexSubmissions,
  areaPoint,
  applyOverrideToRow,
  applyOverrideToPlace,
  shapeOverride,
  HIDING_KINDS,
};
