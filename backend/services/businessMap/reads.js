'use strict';

/**
 * The business map's reads of the catalog (map.js, search.js) in a bounded pool of read-only worker threads
 * (readsWorker.js), fronted by bounded L1 caches and single-flight request coalescing (cache.js):
 *   - Zoomed-out `cells` mode runs directly on the fast-lane with L1 prefix-cell caching (<1 ms on hit).
 *   - Zoomed-in `pins` mode (`openNow=false`) caches quantized geohash-5 cells in L1 (60 s TTL), trimming to exact
 *     viewport bounds, spreading to MAX_PINS, and computing live `open_now` in memory (<2 ms on hit).
 *   - Exclusions & overrides snapshots (`ex`) are pushed to each worker only when `ex.version` changes.
 */

const os = require('node:os');
const path = require('node:path');
const catalog = require('../businessCatalog');
const { poolFor } = require('../businessCatalog/thread');
const mapMod = require('./map');
const searchMod = require('./search');
const searchWords = require('./searchWords');
const exclusions = require('./exclusions');
const osmFallback = require('./osmFallback');
const venues = require('../geo/venues');
const cache = require('./cache');
const { openState } = require('./hours');
const metrics = require('../../utils/metrics');
const tracing = require('../../utils/tracing');

// How long a person waits for the listings; the businesses on Pantopus are answered either way.
const ANSWER_MS = 4000;
// Max geohash-5 cells assembled from the L1 pin cache for one viewport (~4.9 x 4.9 km each).
const MAX_CACHED_PIN_CELLS = 16;

function workerCount() {
  if (process.env.NODE_ENV === 'test') return 1;
  const configured = Number.parseInt(String(process.env.BUSINESS_CATALOG_WORKERS || ''), 10);
  if (Number.isFinite(configured)) return Math.max(1, Math.min(8, configured));
  const cpus = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  return Math.min(4, Math.max(2, cpus - 1));
}

const SIZE = workerCount();
const pool = poolFor(path.join(__dirname, 'readsWorker.js'), {
  name: 'business_map.read',
  size: SIZE,
  mostWaiting: Math.max(128, SIZE * 32),
  onEvent(event) {
    if (event.type === 'enqueue' || event.type === 'dispatch' || event.type === 'done' || event.type === 'rejected') {
      metrics.setBusinessCatalogPoolQueue('map', event.queueDepth);
    }
    if (event.type === 'dispatch') {
      metrics.observeBusinessCatalogPoolWait('map', event.waitMs / 1000);
    }
  },
});

function buildSync(ex) {
  return ex?.version
    ? { version: ex.version, message: { type: 'sync_ex', version: ex.version, ex } }
    : null;
}

async function askPool(kind, file, params, ex, deadline) {
  const sync = buildSync(ex);
  const message = sync ? { kind, file, params } : { kind, file, params, ex };
  const answer = await pool.ask(message, deadline, { sync });
  if (!answer) throw new Error('The map read was not answered in time');
  return answer;
}

/**
 * Assemble a `pins` response from L1 geohash-5 cell caches, fetching only cold cells through the worker pool
 * with single-flight coalescing. Returns null if any covering cell overflows `READ_MOST` or the combined view
 * exceeds `READ_MOST` (so the caller falls through to exact-view / bubble handling).
 */
async function pinsFromCellCache(map, restParams, ex, deadline) {
  const { view, groups = null, now = new Date() } = restParams;
  const cells5 = catalog.cellsCovering(view, 5, MAX_CACHED_PIN_CELLS);
  if (!cells5?.length) return null;

  let cellResults = new Array(cells5.length);
  let missing = null;
  for (let i = 0; i < cells5.length; i += 1) {
    const cell = cells5[i];
    const key = cache.pinsCellKey(map.release, ex.version, cell, groups);
    const hit = cache.pins.get(key);
    if (hit !== undefined) {
      cellResults[i] = hit;
    } else {
      if (!missing) missing = [];
      missing.push({ i, cell, key });
    }
  }
  if (missing) {
    const fetched = await Promise.all(missing.map(({ cell, key }) => cache.fill(
      'pins', key, () => askPool('cell5', map.handle.file, { cell, groups }, ex, deadline),
    )));
    for (let j = 0; j < missing.length; j += 1) cellResults[missing[j].i] = fetched[j];
  }

  if (cellResults.some((r) => r.overflow)) return null;

  // Distinct geohash-5 cells and geohash-6 sub-cells are spatially disjoint, so out-of-view sub-cells are skipped in
  // O(32) without scanning their rows, and every precision >= 6 spread bucket is already sorted descending by score.
  const kept = [];
  let subCellCount = 0;
  for (const res of cellResults) {
    for (const sub of res.subCells) {
      if (sub.maxLat < view.south || sub.minLat > view.north || sub.maxLng < view.west || sub.minLng > view.east) continue;
      subCellCount += 1;
      const whollyInside = sub.minLat >= view.south && sub.maxLat <= view.north
        && sub.minLng >= view.west && sub.maxLng <= view.east;
      if (whollyInside) {
        if (kept.length + sub.entries.length > mapMod.READ_MOST) return null;
        for (let i = 0; i < sub.entries.length; i += 1) kept.push(sub.entries[i]);
      } else {
        for (let i = 0; i < sub.entries.length; i += 1) {
          const entry = sub.entries[i];
          const { lat, lng } = entry.row;
          if (lat < view.south || lat > view.north || lng < view.west || lng > view.east) continue;
          kept.push(entry);
          if (kept.length > mapMod.READ_MOST) return null;
        }
      }
    }
  }

  const singleSub = subCellCount <= 1;
  const picked = kept.length > mapMod.MAX_PINS
    ? mapMod.spread(kept, view, mapMod.MAX_PINS, { alreadySorted: singleSub, sortedByCell6: true })
    : (singleSub ? kept : kept.sort((a, b) => b.score - a.score));
  const listings = picked.map((entry) => {
    const open = entry.row.hours_json
      ? openState(mapMod.hoursOf(entry.row), entry.row.lat, entry.row.lng, now)
      : { open_now: null };
    return mapMod.pinOf({ row: entry.row, group: entry.group, open });
  });

  return {
    listings_mode: 'pins',
    listings,
    cells: [],
    listings_total: kept.length,
    listings_truncated: kept.length > mapMod.MAX_PINS,
    release: map.release,
    attribution: mapMod.ATTRIBUTION,
  };
}

/**
 * Assemble an exact `search` response from geohash-5 quantized L1 candidate caches when `!openNow`:
 * matching rows depend only on `(release, ex.version, stems, cells5, groups)`, while exact `view` clipping,
 * exact `distance_m` from `center`, fresh `open_now` and paging run in memory (<1 ms). Falls through to the
 * worker pool's expanding-ring search if the cells overflow `READ_MOST`.
 */
async function searchFromCellsCache(map, restParams, extra, ex, deadline) {
  const { q = '', view, center, groups = null, page = 1, pageSize = 20, now = new Date() } = restParams;
  const cells5 = catalog.cellsCovering(view, 5, MAX_CACHED_PIN_CELLS)?.sort();
  if (!cells5?.length) return null;
  const { stems, street } = searchMod.wordsOf(q);
  const key = cache.searchCellsKey(map.release, ex.version, street ? ['@street', ...stems] : stems, cells5, groups);
  let res = cache.search.get(key);
  if (res === undefined) {
    res = await cache.fill('search', key, () => askPool('search_cells', map.handle.file, { cells: cells5, stems, street, groups }, ex, deadline));
  }
  if (res.overflow) return null;
  return searchMod.finishSearchFromEntries(res.entries, { view, center, page, pageSize, now, extra: await extra });
}

function searchFlightKey(release, exVersion, params) {
  const { q = '', view, center, groups = null, page = 1, pageSize = 20, openNow = false, onPantopus = false, verified = false } = params;
  const v = view ? `${view.south.toFixed(4)},${view.west.toFixed(4)},${view.north.toFixed(4)},${view.east.toFixed(4)}` : '';
  const c = center ? `${Number(center.lat).toFixed(4)},${Number(center.lng).toFixed(4)}` : '';
  return `search:${release || 'none'}:${exVersion || 0}:${q}:${v}:${c}:${cache.groupsKey(groups)}:${page}:${pageSize}:${openNow ? 1 : 0}:${onPantopus ? 1 : 0}:${verified ? 1 : 0}`;
}

async function read(kind, params) {
  const started = performance.now();
  const map = catalog.mapHandle();
  // No search file set up here: the answer is the empty one, at once. One that should be here and isn't is an error.
  if (!map) catalog.assertLoaded();
  if (!map) return kind === 'map' ? mapMod.listingsForMap(params) : searchMod.listingsForSearch(params);
  // `extra`: a promise of the rows a list takes from beside the catalog (listingsForSearch).
  const { ex: givenEx, extra = [], ...restParams } = params || {};
  const ex = givenEx || await exclusions.current();

  if (kind === 'map' && (restParams.onPantopus || restParams.verified)) {
    return mapMod.listingsForMap({ ...restParams, ex });
  }

  const isMapWithView = kind === 'map' && Boolean(restParams.view);
  const effectiveZoom = isMapWithView ? mapMod.zoomOf(restParams.view, restParams.zoom) : null;

  // Fast-lane 1: zoomed-out count bubbles (`cells` mode) hit L1 prefix cache or pre-warmed `cell_counts` (<1 ms).
  const isFastCells = isMapWithView
    && !restParams.openNow
    && Boolean(map.extras?.cellCounts)
    && effectiveZoom < mapMod.PINS_ZOOM;
  if (isFastCells) {
    const span = tracing.startChildSpan('business_map.cells_fast');
    try {
      // Zero-await L1 fast path for zoomed-out bubble counts before falling back to SQLite cell_counts.
      const precision = mapMod.bubblePrecision(effectiveZoom);
      const plan = catalog.countsPlan(map.handle, restParams.view, precision);
      let answer = null;
      if (plan) {
        const key = cache.cellsKey(map.release, ex.version, precision, plan.prefixes, restParams.groups || null);
        let adjusted = cache.cells.get(key);
        if (adjusted === undefined) {
          adjusted = await catalog.withReader(map.handle, () => cache.fill('cells', key, () => {
            const raw = catalog.countsInPrefixes(map.handle, plan.prefixes, plan.stored, precision, { groups: restParams.groups || null });
            return mapMod.adjustCells(raw, plan.prefixes, precision, restParams.groups || null, ex);
          }));
        }
        answer = mapMod.cellsAnswerFromAdjusted(adjusted, restParams.view, map.release);
      } else {
        answer = await mapMod.listingsForMap({ ...restParams, ex });
      }
      metrics.observeBusinessMap('map', answer.listings_mode || 'cells', 'ok', (performance.now() - started) / 1000);
      tracing.endSpan(span, false);
      return answer;
    } catch (err) {
      metrics.observeBusinessMap('map', 'cells', 'error', (performance.now() - started) / 1000);
      tracing.endSpan(span, true);
      throw err;
    }
  }

  const deadline = Date.now() + ANSWER_MS;

  // Fast-lane 2: zoomed-in `pins` mode (`openNow=false`) served from geohash-5 quantized L1 cache + single-flight.
  const canUsePinCache = isMapWithView
    && !restParams.openNow
    && effectiveZoom >= mapMod.PINS_ZOOM;
  if (canUsePinCache) {
    const span = tracing.startChildSpan('business_map.pins_cached');
    try {
      const cachedAnswer = await pinsFromCellCache(map, restParams, ex, deadline);
      if (cachedAnswer) {
        metrics.observeBusinessMap('map', 'pins', 'ok', (performance.now() - started) / 1000);
        tracing.endSpan(span, false);
        return cachedAnswer;
      }
      tracing.endSpan(span, false);
    } catch (err) {
      const isTimeout = err.message?.includes('not answered in time');
      metrics.observeBusinessMap('map', 'pins', isTimeout ? 'timeout' : 'error', (performance.now() - started) / 1000);
      tracing.endSpan(span, true);
      throw err;
    }
  }

  const canUseSearchCache = kind === 'search'
    && Boolean(restParams.view)
    && Boolean(restParams.center)
    && !restParams.openNow
    && !restParams.onPantopus
    && !restParams.verified;
  if (canUseSearchCache) {
    const span = tracing.startChildSpan('business_map.search_cached');
    try {
      const cachedSearch = await searchFromCellsCache(map, restParams, extra, ex, deadline);
      if (cachedSearch) {
        metrics.observeBusinessMap('search', 'search', 'ok', (performance.now() - started) / 1000);
        tracing.endSpan(span, false);
        return cachedSearch;
      }
      tracing.endSpan(span, false);
    } catch (err) {
      const isTimeout = err.message?.includes('not answered in time');
      metrics.observeBusinessMap('search', 'search', isTimeout ? 'timeout' : 'error', (performance.now() - started) / 1000);
      tracing.endSpan(span, true);
      throw err;
    }
  }

  const span = tracing.startChildSpan(`business_map.${kind}`);
  try {
    let answer;
    if (kind === 'search') {
      const key = searchFlightKey(map.release, ex.version, restParams);
      answer = await cache.flights.search.run(
        key,
        async () => askPool(kind, map.handle.file, { ...restParams, extra: await extra }, ex, deadline),
        { onCoalesced: () => metrics.countBusinessCatalogCache('l1', 'search', 'coalesced') },
      );
    } else {
      answer = await askPool(kind, map.handle.file, restParams, ex, deadline);
    }
    const seconds = (performance.now() - started) / 1000;
    const mode = kind === 'map' ? (answer.listings_mode || 'pins') : 'search';
    metrics.observeBusinessMap(kind, mode, 'ok', seconds);
    tracing.endSpan(span, false);
    return answer;
  } catch (err) {
    const isTimeout = err.message?.includes('not answered in time');
    metrics.observeBusinessMap(kind, kind, isTimeout ? 'timeout' : 'error', (performance.now() - started) / 1000);
    tracing.endSpan(span, true);
    throw err;
  }
}

// An answer some storefronts weren't ready for is kept only this long.
const PARTLY_MS = 2000;
// The first time anyone looks around a place, its storefronts are still to be compared with the catalog (osmFallback.js).
// The ones that may hold the typed words get this long.
const FIRST_LOOK_MS = 400;
// And longer when nothing holds the words yet: one of those shops may be it, and without it the search looks further out.
const NOTHING_YET_MS = 1500;

/** map.listingsForMap, off the main thread. Throws when it can't be answered. */
const listingsForMap = (params) => read('map', params);

/**
 * search.listingsForSearch, off the main thread, with the OpenStreetMap storefronts the catalog doesn't have in their
 * places among its listings. `listings_pending: true` when some of those here are still being read: asked again in a
 * moment, the answer has them. Throws when it can't be answered.
 */
async function listingsForSearch(params) {
  const ex = params.ex || (catalog.mapHandle() ? await exclusions.current() : null);
  let pending = false;
  const told = (answer) => (pending ? { ...answer, listings_pending: true } : answer);
  const ask = (q, waitMs = 0) => {
    const { terms, street } = searchMod.wordsOf(q);
    const extra = params.view && !params.onPantopus && !params.verified
      ? osmFallback.rowsForLists({ view: params.view, center: params.center, terms, street, groups: params.groups || null, ex, waitMs })
        .then((beside) => { pending = beside.pending; return beside.rows; })
      : [];
    return read('search', { ...params, q, ex, extra });
  };
  let answer = await ask(params.q || '');
  if (params.q && pending) answer = await ask(params.q, answer.listings_total ? FIRST_LOOK_MS : NOTHING_YET_MS);
  if (!params.q || answer.listings_total) return told(answer);
  // "best pizza in camas": with nothing found for every word, the ones that say nothing about a business are left out.
  const plain = searchWords.withoutFiller(params.q);
  const again = plain ? await ask(plain) : answer;
  if (again.listings_total || !params.view || !params.center || params.onPantopus || params.verified) return told(again);
  // "starbuks": words no listing holds are read as the closest ones used around here, when those are in view.
  const { center, groups = null, openNow = false, now, pageSize = 20 } = params;
  const near = await listingsNear({ q: params.q, center, groups, openNow, loose: true, want: pageSize, now, ex });
  if (near.q === params.q || near.q === plain) return told(again);
  const meant = await ask(near.q);
  return told(meant.listings_total ? meant : again);
}

// How far from the point OpenStreetMap storefronts are looked for, and how far when few places match close by.
const OSM_NEAR_M = 8000;
const OSM_FURTHER_M = 16000;

/**
 * search.listingsNear, off the main thread, with the OpenStreetMap storefronts the catalog doesn't have, and kept a
 * moment: what is typed letter by letter is asked again and again. `patient`: this is asked once, so on the first look
 * at a place its storefronts are waited for.
 */
async function listingsNear(params) {
  const map = catalog.mapHandle();
  if (!map) catalog.assertLoaded();
  if (!map || !params?.center) return { q: params?.q || '', meant: params?.q || '', listings: [] };
  const started = performance.now();
  const { ex: givenEx, patient = false, ...rest } = params;
  const ex = givenEx || await exclusions.current();
  const { q, center, groups = null, openNow = false, typing = false, loose = false, want = 40, now = new Date() } = rest;
  const key = ['near:v2', map.release || 'none', ex.version || 0, center.lat.toFixed(4), center.lng.toFixed(4),
    cache.groupsKey(groups), openNow ? 1 : 0, typing ? 1 : 0, loose ? 1 : 0, want, String(q).trim().toLowerCase()].join(':');
  // An answer that some storefronts weren't ready for won't do for one who waits for them.
  const kept = cache.search.get(key);
  if (kept !== undefined && !(patient && kept.partly)) return kept;
  const beside = (text, radius, waitMs = 0) => osmFallback.rowsForLists({
    view: searchMod.boxAround(center, radius), center, ...searchMod.wordsOf(text, { typing }), groups, ex, waitMs,
  });
  try {
    const answer = await cache.flights.search.run(patient ? `${key}:patient` : key, async () => {
      const [fresh, first] = await Promise.all([
        askPool('near', map.handle.file, rest, ex, Date.now() + ANSWER_MS),
        beside(q, OSM_NEAR_M, patient ? FIRST_LOOK_MS : 0),
      ]);
      let osm = first;
      if (fresh.listings.length + osm.rows.length < want) {
        osm = await beside(q, OSM_FURTHER_M, patient || fresh.q !== q || !fresh.listings.length ? FIRST_LOOK_MS : 0);
      }
      if (fresh.q !== q) {
        const meant = await beside(fresh.q, OSM_FURTHER_M);
        osm = { rows: [...osm.rows, ...meant.rows], complete: osm.complete && meant.complete };
      }
      const whole = {
        q: fresh.q, meant: fresh.meant, partly: !osm.complete,
        listings: searchMod.withExtra(fresh.listings, osm.rows, { center, want, openNow, now }),
      };
      cache.search.set(key, whole, { weight: Math.max(1, whole.listings.length), ttlMs: osm.complete ? undefined : PARTLY_MS });
      return whole;
    }, { onCoalesced: () => cache.search.noteCoalesced() });
    metrics.observeBusinessMap('near', 'search', 'ok', (performance.now() - started) / 1000);
    return answer;
  } catch (err) {
    metrics.observeBusinessMap('near', 'search', err.message?.includes('not answered in time') ? 'timeout' : 'error', (performance.now() - started) / 1000);
    throw err;
  }
}

/**
 * Every listing that holds the typed words, the nearest ones when a point is known (search.listingsNear), else the
 * country's by name (search.listingsAnywhere).
 * @returns {Promise<{ q: string, meant: string, listings: object[] }>}
 */
const listingsMatching = (params) => (params.center ? listingsNear(params) : searchMod.listingsAnywhere(params));

// Nobody waits for this one: whoever asked was answered with the cells that were ready.
const COMPARE_MS = 30000;

/** Which of a map cell's OpenStreetMap storefronts the catalog has (osmTwins.js), off the main thread. */
function catalogHas(cell, stores) {
  const asked = stores.map(({ id, name, group, lat, lng, street, city, zipcode }) => ({ id, name, group, lat, lng, street, city, zipcode }));
  return askPool('osm_twins', catalog.mapHandle().handle.file, { cell, stores: asked }, null, Date.now() + COMPARE_MS);
}

/**
 * At the server's start, so nobody's first search waits for it: the reader threads load their code, and what was hidden,
 * corrected and added, and OpenStreetMap's index, are read. Nothing without a catalog.
 */
function warm() {
  if (!process.env.BUSINESS_CATALOG_PATH && !process.env.BUSINESS_CATALOG_BUCKET) return;
  pool.warm();
  exclusions.current().catch(() => {});
  venues.venuesIndex.elementsInArea('').catch(() => {}); // No area's shops, only its list of areas.
}

module.exports = { listingsForMap, listingsForSearch, listingsMatching, catalogHas, warm, poolStats: () => pool.stats() };
