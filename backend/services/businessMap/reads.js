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
const exclusions = require('./exclusions');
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
  return Number.isFinite(ex?.version) && ex.version > 0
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
  const cells5 = catalog.cellsCovering(view, 5);
  if (!cells5.length || cells5.length > MAX_CACHED_PIN_CELLS) return null;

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
    const fetched = await Promise.all(missing.map(({ cell, key }) => cache.flights.pins.run(key, async () => {
      const fresh = await askPool('cell5', map.handle.file, { cell, groups }, ex, deadline);
      cache.pins.set(key, fresh, { weight: Math.max(1, fresh.totalRows || 0) });
      return fresh;
    }, { onCoalesced: () => cache.pins.noteCoalesced() })));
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
async function searchFromCellsCache(map, restParams, ex, deadline) {
  const { q = '', view, center, groups = null, page = 1, pageSize = 20, now = new Date() } = restParams;
  const cells5 = catalog.cellsCovering(view, 5).sort();
  if (!cells5.length || cells5.length > MAX_CACHED_PIN_CELLS) return null;
  const stems = searchMod.stemsOf(q);
  const key = cache.searchCellsKey(map.release, ex.version, stems, cells5, groups);
  let res = cache.search.get(key);
  if (res === undefined) {
    res = await cache.flights.search.run(key, async () => {
      const fresh = await askPool('search_cells', map.handle.file, { cells: cells5, stems, groups }, ex, deadline);
      cache.search.set(key, fresh, { weight: Math.max(1, fresh.entries.length) });
      return fresh;
    }, { onCoalesced: () => cache.search.noteCoalesced() });
  }
  if (res.overflow) return null;
  return searchMod.finishSearchFromEntries(res.entries, { view, center, page, pageSize, now });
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
  // No search file here: the answer is the empty one, at once.
  if (!map) return kind === 'map' ? mapMod.listingsForMap(params) : require('./search').listingsForSearch(params);
  const { ex: givenEx, ...restParams } = params || {};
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
          adjusted = await cache.flights.cells.run(key, () => catalog.withReader(map.handle, () => {
            const raw = catalog.countsInPrefixes(map.handle, plan.prefixes, plan.stored, precision, { groups: restParams.groups || null });
            const computed = mapMod.adjustCells(raw, plan.prefixes, precision, restParams.groups || null, ex);
            cache.cells.set(key, computed);
            return computed;
          }), { onCoalesced: () => cache.cells.noteCoalesced() });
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
      const cachedSearch = await searchFromCellsCache(map, restParams, ex, deadline);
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
        () => askPool(kind, map.handle.file, restParams, ex, deadline),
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

/** map.listingsForMap and search.listingsForSearch, off the main thread. Throw when they can't be answered. */
const listingsForMap = (params) => read('map', params);
const listingsForSearch = (params) => read('search', params);

module.exports = { listingsForMap, listingsForSearch, poolStats: () => pool.stats() };
