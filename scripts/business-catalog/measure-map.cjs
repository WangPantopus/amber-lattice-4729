#!/usr/bin/env node
// Times the business map's read (backend/services/businessMap/map.js) against a search file, the way the API answers
// GET /api/businesses/map?listings=1, for a dense downtown, a suburb and a rural county at the zooms the apps ask, and
// counts what the map shows and leaves out (docs/product/business-discovery-map/README.md section 5, step 1).
//
//   node scripts/business-catalog/measure-map.cjs <catalog.sqlite> [--view name=lat,lng]... [--groups]
//
// Prints counts and times only, never a business. --groups also prints how the kinds fold into the map's groups (the
// kinds' names and counts; local use).
'use strict';

process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'warn';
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

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--') && !args[args.indexOf(a) - 1]?.startsWith('--view'));
  if (!file) throw new Error('usage: measure-map.cjs <catalog.sqlite> [--view name=lat,lng] [--groups]');
  const views = { ...VIEWS };
  args.forEach((a, i) => {
    if (a === '--view') {
      const [name, at] = String(args[i + 1]).split('=');
      views[name] = at.split(',').map(Number);
    }
  });
  catalog.swap(catalog.openFile(file));
  const map = catalog.mapHandle();
  const { db } = map.handle;
  console.log(`file ${map.release}, schema ${map.handle.schema}, category_group ${map.extras.group ? 'yes' : 'no'}, cell_counts ${map.extras.cellCounts ? map.extras.precisions.join('/') : 'no'}`);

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

  const ex = { claimed: new Map(), byBusiness: new Map(), suppressed: new Set(), where: new Map() };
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
  catalog.close();
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
