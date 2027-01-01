#!/usr/bin/env node
// Times the business map's read (backend/services/businessMap/map.js) against a search file, the way the API answers
// GET /api/businesses/map?listings=1, for a dense downtown, a suburb and a rural county at the zooms the apps ask, and
// counts what the map shows and leaves out (docs/product/business-discovery-map/README.md section 5, step 1).
//
//   node scripts/business-catalog/measure-map.cjs <catalog.sqlite> [--view name=lat,lng]... [--groups]
//     [--concurrency N] [--duration S] [--slo]
//
// With --concurrency N, runs N concurrent virtual users through the real worker pool (businessMap/reads.js) for S
// seconds (default 10) across pins, cells and search queries, reporting p50/p95/p99 and req/s. With --slo, exits
// non-zero if p95 misses the serving spec SLOs (cells <= 20 ms, pins <= 80 ms, search <= 100 ms, timeouts == 0).
//
// Prints counts and times only, never a business. --groups also prints how the kinds fold into the map's groups (the
// kinds' names and counts; local use).
'use strict';

process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'warn';
// Loaded with the OpenStreetMap shops, and asked for nothing here: the corrections are the empty ones below.
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://127.0.0.1:9';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'unused';
const catalog = require('../../backend/services/businessCatalog');
const { listingsForMap } = require('../../backend/services/businessMap/map');

const VIEWS = {
  'midtown-manhattan': [40.7549, -73.9840],
  'downtown-seattle': [47.6062, -122.3321],
  'suburb-levittown-ny': [40.7259, -73.5143],
  'suburb-hillsboro-or': [45.5229, -122.9898],
  'rural-hamilton-county-ny': [43.6600, -74.5000],
  'rural-wheeler-county-or': [44.7260, -120.0280],
};
const ZOOMS = [17, 16, 15, 14, 13, 12, 11, 10, 8, 6, 4];
const SCREEN = { width: 1280, height: 800 };
const VALUE_FLAGS = new Set(['--view', '--concurrency', '--duration']);
const SLO_P95_MS = { cells: 20, pins: 80, search: 100 };

/** The box a screen shows at a zoom (Web Mercator, 256-pixel tiles). */
function viewAt([lat, lng], zoom) {
  const degPerPx = 360 / (256 * 2 ** zoom);
  const halfLng = (SCREEN.width / 2) * degPerPx;
  const halfLat = (SCREEN.height / 2) * degPerPx * Math.cos((lat * Math.PI) / 180);
  return catalog.viewOf({ south: lat - halfLat, north: lat + halfLat, west: lng - halfLng, east: lng + halfLng });
}

async function timed(run) {
  const times = [];
  let out;
  for (let i = 0; i < 5; i += 1) {
    const t = process.hrtime.bigint();
    out = await run();
    times.push(Number(process.hrtime.bigint() - t) / 1e6);
  }
  return { out, first: times[0], best: Math.min(...times) };
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function runConcurrentLoad({ views, concurrency, durationSec, enforceSlo }) {
  const reads = require('../../backend/services/businessMap/reads');
  const cache = require('../../backend/services/businessMap/cache');
  const ex = { version: 1, claimed: new Map(), byBusiness: new Map(), suppressed: new Set(), overrides: new Map(), where: new Map() };
  const handle = catalog.mapHandle().handle;
  const populated = Object.entries(views).filter(([, at]) => catalog.roughCount(handle, viewAt(at, 15), 1) > 0);
  const entries = populated.length ? populated : Object.entries(views);
  // Realistic overlapping user pans: 8 distinct jittered viewports (~+/-350 m) around each center so geohash-5
  // quantization and prefix-cell caching are exercised across distinct bounding boxes, not identical URLs.
  const JITTER = [
    [0, 0], [0.002, 0.002], [-0.002, 0.003], [0.003, -0.002],
    [-0.003, -0.002], [0.001, -0.003], [-0.001, 0.002], [0.002, -0.001],
  ];
  const scenarios = [];
  for (const [, at] of entries) {
    for (const [dLat, dLng] of JITTER) {
      const shifted = [at[0] + dLat, at[1] + dLng];
      scenarios.push({ kind: 'cells', run: () => reads.listingsForMap({ view: viewAt(shifted, 12), zoom: 12, ex }) });
      scenarios.push({ kind: 'pins', run: () => reads.listingsForMap({ view: viewAt(shifted, 16), zoom: 16, ex }) });
      scenarios.push({ kind: 'search', run: () => reads.listingsForSearch({ q: 'coffee', view: viewAt(shifted, 15), center: { lat: shifted[0], lng: shifted[1] }, ex }) });
    }
  }
  cache.clearAll();
  // Prime worker pool & ex snapshot before measuring steady-state concurrent throughput.
  await Promise.all(scenarios.slice(0, Math.min(4, scenarios.length)).map((s) => s.run()));

  const samples = { cells: [], pins: [], search: [] };
  let errors = 0;
  let timeouts = 0;
  const endAt = Date.now() + durationSec * 1000;
  let cursor = 0;
  const started = performance.now();

  const workers = Array.from({ length: concurrency }, async () => {
    while (Date.now() < endAt) {
      const scenario = scenarios[cursor % scenarios.length];
      cursor += 1;
      const t0 = performance.now();
      try {
        await scenario.run();
        samples[scenario.kind].push(performance.now() - t0);
      } catch (err) {
        if (err.message?.includes('not answered in time')) timeouts += 1;
        else errors += 1;
      }
      // An answer from memory would otherwise keep the ones that wait for a reading thread or a file waiting to the end.
      await new Promise(setImmediate);
    }
  });
  await Promise.all(workers);

  const elapsedSec = (performance.now() - started) / 1000;
  const totalOk = samples.cells.length + samples.pins.length + samples.search.length;
  const stats = reads.poolStats();
  const cstats = cache.stats();
  console.log(`\nconcurrent load: concurrency=${concurrency}, duration=${elapsedSec.toFixed(1)}s, pool_size=${stats.size}, completed=${totalOk} (${(totalOk / elapsedSec).toFixed(1)} req/s), timeouts=${timeouts}, errors=${errors}`);
  console.log(`l1 cache: cells(hits=${cstats.cells.hits}, misses=${cstats.cells.misses}, entries=${cstats.cells.entries}) pins(hits=${cstats.pins.hits}, misses=${cstats.pins.misses}, coalesced=${cstats.pins.coalesced}, entries=${cstats.pins.entries}, rows=${cstats.pins.weight}) search(hits=${cstats.search.hits}, misses=${cstats.search.misses}, coalesced=${cstats.search.coalesced}, entries=${cstats.search.entries}, rows=${cstats.search.weight})`);
  console.log('mode      count    p50 ms    p95 ms    p99 ms    max ms');
  const breaches = [];
  for (const kind of ['cells', 'pins', 'search']) {
    const list = samples[kind].sort((a, b) => a - b);
    const p50 = percentile(list, 50);
    const p95 = percentile(list, 95);
    const p99 = percentile(list, 99);
    const max = list.length ? list[list.length - 1] : 0;
    console.log(`${kind.padEnd(8)} ${String(list.length).padStart(6)} ${p50.toFixed(1).padStart(9)} ${p95.toFixed(1).padStart(9)} ${p99.toFixed(1).padStart(9)} ${max.toFixed(1).padStart(9)}`);
    if (enforceSlo && p95 > SLO_P95_MS[kind]) breaches.push(`${kind} p95 ${p95.toFixed(1)} ms > ${SLO_P95_MS[kind]} ms`);
  }
  if (enforceSlo && (timeouts > 0 || errors > 0)) breaches.push(`timeouts=${timeouts}, errors=${errors}`);
  if (breaches.length) throw new Error(`SLO check failed: ${breaches.join('; ')}`);
}

async function main() {
  const args = process.argv.slice(2);
  let file = null;
  let concurrency = 0;
  let durationSec = 10;
  const enforceSlo = args.includes('--slo');
  const views = { ...VIEWS };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--view') {
      const [name, at] = String(args[++i] || '').split('=');
      views[name] = at.split(',').map(Number);
    } else if (a === '--concurrency') {
      concurrency = Math.max(0, Number.parseInt(args[++i], 10) || 0);
    } else if (a === '--duration') {
      durationSec = Math.max(1, Number.parseInt(args[++i], 10) || 10);
    } else if (a.startsWith('--')) {
      if (VALUE_FLAGS.has(a)) i += 1;
    } else if (!file) {
      file = a;
    }
  }
  if (!file) throw new Error('usage: measure-map.cjs <catalog.sqlite> [--view name=lat,lng] [--groups] [--concurrency N] [--duration S] [--slo]');
  const opened = catalog.openFile(file);
  const warmup = catalog.warmupHandle(opened);
  catalog.swap(opened);
  const map = catalog.mapHandle();
  const { db } = map.handle;
  console.log(`file ${map.release}, schema ${map.handle.schema}, category_group ${map.extras.group ? 'yes' : 'no'}, cell_counts ${map.extras.cellCounts ? map.extras.precisions.join('/') : 'no'} (warmup ${warmup.ms.toFixed(1)} ms)`);

  const v2 = map.handle.schema >= 2;
  const one = (sql) => db.prepare(sql).get().n;
  const listings = v2 ? one('SELECT count(*) AS n FROM places WHERE has_place_listing = 1') : one('SELECT count(*) AS n FROM places');
  const where = v2 ? 'has_place_listing = 1 AND is_individual = 0' : '1';
  const homeLike = one(`SELECT count(*) AS n FROM places WHERE ${where} AND is_home_like = 1 AND coalesce(open_status, 'open') <> 'closed'`);
  const closed = one(`SELECT count(*) AS n FROM places WHERE ${where} AND open_status = 'closed'`);
  const individuals = v2 ? one('SELECT count(*) AS n FROM places WHERE is_individual = 1') : 0;
  const pinnableRows = db.prepare(`SELECT category, categories_json${map.extras.group ? ', category_group' : ''} FROM places WHERE ${catalog.pinnable(map.handle)}`);
  const byGroup = {};
  const otherKinds = {};
  let pins = 0;
  for (const row of pinnableRows.iterate()) {
    const group = catalog.groupOfRow(map.handle, row);
    byGroup[group ?? 'never shown (not commercial)'] = (byGroup[group ?? 'never shown (not commercial)'] || 0) + 1;
    if (group) pins += 1;
    if (group === 'other') otherKinds[row.category || '(no kind)'] = (otherKinds[row.category || '(no kind)'] || 0) + 1;
  }
  const pct = (n, of) => `${((100 * n) / of).toFixed(1)}%`;
  console.log(`place listings ${listings}; home-like (no pin, no street) ${homeLike} = ${pct(homeLike, listings)}; closed ${closed}; individuals in file ${individuals}; pins ${pins} = ${pct(pins, listings)}`);
  console.log('groups of pinnable listings:');
  for (const [g, n] of Object.entries(byGroup).sort((a, b) => b[1] - a[1])) console.log(`  ${g.padEnd(30)} ${String(n).padStart(9)} ${pct(n, pins)}`);
  if (args.includes('--groups')) {
    console.log('top kinds left in "other":');
    for (const [k, n] of Object.entries(otherKinds).sort((a, b) => b[1] - a[1]).slice(0, 60)) console.log(`  ${k.padEnd(40)} ${n}`);
  }

  const ex = { version: 1, claimed: new Map(), byBusiness: new Map(), suppressed: new Set(), overrides: new Map(), where: new Map() };
  console.log('\nview                         zoom  mode     shown  total    first ms  best ms  rough rows');
  for (const [name, at] of Object.entries(views)) {
    for (const zoom of ZOOMS) {
      const view = viewAt(at, zoom);
      const { out, first, best } = await timed(() => listingsForMap({ view, zoom, ex }));
      const rough = zoom >= 12 ? catalog.roughCount(map.handle, view) : '';
      const shown = out.listings_mode === 'pins' ? out.listings.length : out.cells.length;
      console.log(`${name.padEnd(28)} ${String(zoom).padStart(4)}  ${out.listings_mode.padEnd(7)} ${String(shown).padStart(6)} ${String(out.listings_total).padStart(7)} ${first.toFixed(1).padStart(10)} ${best.toFixed(1).padStart(8)}  ${rough}`);
    }
  }
  if (concurrency > 0) {
    await runConcurrentLoad({ views, concurrency, durationSec, enforceSlo });
  }
  catalog.close();
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
