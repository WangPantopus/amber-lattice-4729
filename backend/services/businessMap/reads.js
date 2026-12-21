'use strict';

/**
 * The business map's reads of the catalog (map.js, search.js) in a bounded pool of read-only worker threads
 * (readsWorker.js): SQLite allows lock-free concurrent readers across threads, so dense views and "Open now" queries
 * run in parallel off the main thread. Exclusions snapshots (`ex`) are pushed to each worker only when `ex.version`
 * changes, avoiding per-request structured cloning of Maps/Sets.
 */

const os = require('node:os');
const path = require('node:path');
const catalog = require('../businessCatalog');
const { poolFor } = require('../businessCatalog/thread');
const mapMod = require('./map');
const exclusions = require('./exclusions');
const metrics = require('../../utils/metrics');
const tracing = require('../../utils/tracing');

// How long a person waits for the listings; the businesses on Pantopus are answered either way.
const ANSWER_MS = 4000;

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

async function read(kind, params) {
  const started = performance.now();
  const map = catalog.mapHandle();
  // No search file here: the answer is the empty one, at once.
  if (!map) return kind === 'map' ? require('./map').listingsForMap(params) : require('./search').listingsForSearch(params);
  const { ex: givenEx, ...restParams } = params || {};
  const ex = givenEx || await exclusions.current();

  // Fast-lane: zoomed-out count bubbles (`cells` mode) read only the pre-warmed `cell_counts` table (<1 ms), so
  // run directly instead of queuing behind multi-millisecond `pins` / `search` scans in the worker pool.
  const isFastCells = kind === 'map'
    && !restParams.openNow
    && !restParams.onPantopus
    && !restParams.verified
    && Boolean(map.extras?.cellCounts)
    && Boolean(restParams.view)
    && mapMod.zoomOf(restParams.view, restParams.zoom) < mapMod.PINS_ZOOM;
  if (isFastCells) {
    const span = tracing.startChildSpan('business_map.cells_fast');
    try {
      const answer = await mapMod.listingsForMap({ ...restParams, ex });
      metrics.observeBusinessMap('map', answer.listings_mode || 'cells', 'ok', (performance.now() - started) / 1000);
      tracing.endSpan(span, false);
      return answer;
    } catch (err) {
      metrics.observeBusinessMap('map', 'cells', 'error', (performance.now() - started) / 1000);
      tracing.endSpan(span, true);
      throw err;
    }
  }

  const sync = Number.isFinite(ex?.version) && ex.version > 0
    ? { version: ex.version, message: { type: 'sync_ex', version: ex.version, ex } }
    : null;
  const message = sync
    ? { kind, file: map.handle.file, params: restParams }
    : { kind, file: map.handle.file, params: restParams, ex };

  const span = tracing.startChildSpan(`business_map.${kind}`);
  try {
    const answer = await pool.ask(message, Date.now() + ANSWER_MS, { sync });
    const seconds = (performance.now() - started) / 1000;
    if (!answer) {
      metrics.observeBusinessMap(kind, kind, 'timeout', seconds);
      tracing.endSpan(span, true);
      throw new Error('The map read was not answered in time');
    }
    const mode = kind === 'map' ? (answer.listings_mode || 'pins') : 'search';
    metrics.observeBusinessMap(kind, mode, 'ok', seconds);
    tracing.endSpan(span, false);
    return answer;
  } catch (err) {
    if (!err.message?.includes('not answered in time')) {
      metrics.observeBusinessMap(kind, kind, 'error', (performance.now() - started) / 1000);
      tracing.endSpan(span, true);
    }
    throw err;
  }
}

/** map.listingsForMap and search.listingsForSearch, off the main thread. Throw when they can't be answered. */
const listingsForMap = (params) => read('map', params);
const listingsForSearch = (params) => read('search', params);

module.exports = { listingsForMap, listingsForSearch, poolStats: () => pool.stats() };
