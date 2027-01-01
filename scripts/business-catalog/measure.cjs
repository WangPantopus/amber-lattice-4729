#!/usr/bin/env node
// Times the catalog reader (backend/services/businessCatalog) against a search file, the way the API asks it, and
// prints what each kind of question takes (the fastest of five runs, and the first). For the plan's limits: a name
// near a place 0.2-28 ms, a name anywhere 2-31 ms, a phone or a website under 1 ms.
//
//   node scripts/business-catalog/measure.cjs <catalog.sqlite> [--at lat,lng] [--name words]...
//
// Prints counts and times only; with --show it also prints the names found (local use only: they are public
// listings, but keep them out of logs that get shared).
'use strict';

const path = require('node:path');

process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'warn';
const catalog = require('../../backend/services/businessCatalog');

const POINTS = {
  camas: [45.5871, -122.3995],
  portland: [45.5191, -122.6795],
  seattle: [47.6097, -122.3331],
};
const NAMES = ['coffee', 'cafe', 'salon', 'gym', 'pizza', 'hardware', 'starbucks', 'dentist', 'bar', 'nail'];

function ms(fn) {
  const t = process.hrtime.bigint();
  const out = fn();
  return { out, ms: Number(process.hrtime.bigint() - t) / 1e6 };
}

async function timed(label, run, show) {
  const times = [];
  let out;
  for (let i = 0; i < 5; i += 1) {
    const t = process.hrtime.bigint();
    out = await run();
    times.push(Number(process.hrtime.bigint() - t) / 1e6);
  }
  const best = Math.min(...times);
  const found = Array.isArray(out) ? out.length : out ? 1 : 0;
  const shown = show && Array.isArray(out) ? `  ${out.slice(0, 3).map((p) => `${p.name} (${p.city}${p.distance_m != null ? `, ${p.distance_m} m` : ''})`).join('; ')}` : '';
  console.log(`${label.padEnd(44)} ${String(found).padStart(2)} found  best ${best.toFixed(2).padStart(7)} ms  first ${times[0].toFixed(2).padStart(7)} ms${shown}`);
  return { label, best, first: times[0], found };
}

async function main() {
  const args = process.argv.slice(2);
  const file = args[0];
  if (!file) throw new Error('usage: measure.cjs <catalog.sqlite> [--show]');
  const show = args.includes('--show');
  // The file's privacy rules (07-data-design.md section 8), read straight from it: a failure stops the check.
  const fs = require('node:fs');
  const { DatabaseSync } = require('node:sqlite');
  const resolved = path.resolve(file);
  const siblingReg = path.join(path.dirname(resolved), 'registries.sqlite');
  const filesToCheck = fs.existsSync(siblingReg) && siblingReg !== resolved ? [resolved, siblingReg] : [resolved];
  let homeLike = 0;
  let streetOnHomeLike = 0;
  let streetOnIndividual = 0;
  let pointOnRegistryOnly = 0;
  let individualWithFold = 0;
  let storefronts = 0;
  let storefrontPhones = 0;
  let sampleNumber = null;
  let sampleIndividual = null;
  let colCount = 0;
  for (const f of filesToCheck) {
    const raw = new DatabaseSync(f, { readOnly: true });
    const columns = raw.prepare("SELECT name FROM pragma_table_info('places')").all().map((r) => r.name);
    colCount = columns.length;
    if (columns.some((name) => /email|people|owner/i.test(name))) {
      raw.close();
      throw new Error(`the search file ${path.basename(f)} breaks a privacy rule`);
    }
    streetOnHomeLike += raw.prepare('SELECT count(*) AS n FROM places WHERE is_home_like = 1 AND street IS NOT NULL').get().n;
    homeLike += raw.prepare('SELECT count(*) AS n FROM places WHERE is_home_like = 1').get().n;
    if (columns.includes('is_individual')) {
      streetOnIndividual += raw.prepare('SELECT count(*) AS n FROM places WHERE is_individual = 1 AND street IS NOT NULL').get().n;
      // The only registry records with a point are storefronts pinned from a public permit (lib/storefronts.cjs).
      const storefront = columns.includes('permit_key') ? 'permit_key IS NOT NULL AND is_home_like = 0 AND is_individual = 0 AND street IS NOT NULL' : '0';
      pointOnRegistryOnly += raw.prepare(`SELECT count(*) AS n FROM places WHERE has_place_listing = 0 AND NOT (${storefront})
        AND (lat IS NOT NULL OR lng IS NOT NULL OR geohash6 IS NOT NULL)`).get().n;
      if (columns.includes('permit_key')) {
        // A listing can have a permit's key too (its address is shown because of the permit); its phone is its own.
        const pins = raw.prepare(`SELECT count(*) AS n, coalesce(sum(phone_e164 IS NOT NULL AND phone_is_registry = 0), 0) AS phones FROM places
          WHERE permit_key IS NOT NULL AND has_place_listing = 0`).get();
        storefronts += pins.n;
        storefrontPhones += pins.phones;
      }
      individualWithFold += raw.prepare('SELECT count(*) AS n FROM places WHERE is_individual = 1 AND name_fold IS NOT NULL').get().n;
      if (!sampleNumber) {
        const numRow = raw.prepare('SELECT num FROM business_numbers LIMIT 1').get();
        sampleNumber = numRow ? numRow.num : null;
      }
      if (!sampleIndividual) {
        const indRow = raw.prepare('SELECT p.name, b.num FROM places p JOIN business_numbers b ON b.rid = p.rid WHERE p.is_individual = 1 LIMIT 1').get();
        sampleIndividual = indRow || null;
      }
    }
    raw.close();
  }
  console.log(`privacy (${filesToCheck.map((f) => path.basename(f)).join(' + ')}): ${homeLike} home-like rows (${streetOnHomeLike} with street), ${streetOnIndividual} individual with street, `
    + `${storefronts} storefronts from permits (${storefrontPhones} with a phone shown), ${pointOnRegistryOnly} other registry-only with map point, `
    + `${individualWithFold} individual with name_fold; columns ${colCount}`);
  if (streetOnHomeLike > 0 || streetOnIndividual > 0 || pointOnRegistryOnly > 0 || individualWithFold > 0 || storefrontPhones > 0) {
    throw new Error('the search file breaks a privacy rule');
  }
  const { out: opened, ms: openMs } = ms(() => ({
    primary: catalog.openFile(resolved),
    registries: catalog.openSiblingRegistries(resolved),
  }));
  catalog.swap(opened.primary, opened.registries);
  console.log(`opened ${catalog.status().release}, ${catalog.status().rows} rows (registries=${catalog.status().registries_rows}), in ${openMs.toFixed(1)} ms`);
  const results = [];
  for (const [place, [lat, lng]] of Object.entries(POINTS)) {
    for (const q of NAMES) results.push(await timed(`near ${place}: "${q}"`, () => catalog.search({ q, lat, lng }), show));
    for (const q of ['co', 'sal', 'joe']) results.push(await timed(`near ${place}: "${q}" (typing)`, () => catalog.search({ q, lat, lng }), show));
  }
  for (const q of ['starbucks', 'coffee', 'construction', 'pizza hut', 'burgerville', 'powells books', 'zzzqx']) {
    results.push(await timed(`anywhere: "${q}"`, () => catalog.search({ q }), show));
    results.push(await timed(`in OR: "${q}"`, () => catalog.search({ q, state: 'OR' }), show));
  }
  // A phone and a domain taken from the file itself, so the measure works on any slice.
  const sample = await catalog.search({ q: 'coffee', lat: POINTS.portland[0], lng: POINTS.portland[1], limit: 20 });
  const withPhone = sample.find((p) => p.phone_e164);
  const withDomain = sample.find((p) => p.website_domain);
  if (withPhone) results.push(await timed('by phone', () => catalog.byPhone(withPhone.phone_e164), false));
  if (withDomain) results.push(await timed('by website domain', () => catalog.byDomain(`https://www.${withDomain.website_domain}/x`), false));
  if (sample[0]) {
    results.push(await timed('by Pantopus id', () => catalog.byId(sample[0].pantopus_id), false));
    if (sample[0].ids.overture_id) results.push(await timed('by Overture id', () => catalog.byId(`ovt:${sample[0].ids.overture_id}`), false));
  }
  if (sampleNumber) {
    results.push(await timed('by business number', () => catalog.byNumber(sampleNumber), false));
  }
  if (sampleIndividual) {
    const byNum = await catalog.byNumber(sampleIndividual.num);
    const byName = await catalog.search({ q: sampleIndividual.name, limit: 20 });
    const leaked = byName.some((p) => p.is_individual);
    console.log(`individual privacy: byNumber found ${byNum.length}, search returned individual=${leaked}`);
    if (byNum.length < 1 || leaked) throw new Error('individual privacy check failed');
  }
  const groups = { near: [], anywhere: [], state: [], exact: [] };
  for (const r of results) {
    if (r.label.startsWith('near')) groups.near.push(r.best);
    else if (r.label.startsWith('anywhere')) groups.anywhere.push(r.best);
    else if (r.label.startsWith('in ')) groups.state.push(r.best);
    else groups.exact.push(r.best);
  }
  const range = (xs) => (xs.length ? `${Math.min(...xs).toFixed(2)}-${Math.max(...xs).toFixed(2)} ms` : '-');
  console.log(`\nnear a place ${range(groups.near)} · anywhere ${range(groups.anywhere)} · in a state ${range(groups.state)} · phone/website/id ${range(groups.exact)}`);
  catalog.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
