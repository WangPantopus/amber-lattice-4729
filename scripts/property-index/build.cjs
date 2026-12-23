#!/usr/bin/env node
// Builds county releases of the property index (backend/services/propertyRecords/format.js) from public county and
// state files: one connector per source in sources/. .github/workflows/property-index.yml runs it and publishes the
// result to private storage (publish.cjs). Writes <out>/releases/<fips>/<release>/ and <out>/counties/<fips>.json.
//
//   node scripts/property-index/build.cjs --source wa-clark --out <dir> [--work <dir>]
//     --work  where downloads go (default: <out>/work); a file already there isn't downloaded again
//
// The repository is public, so its job logs are too: this prints counts only, and a failure prints what kind of error
// it was and where in this code, never what row it was reading. No packages: Node, curl and unzip.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { FACTS } = require('../../backend/services/propertyRecords/facts');
const { writeRelease, writeSales } = require('./lib/release.cjs');
const { buildModel } = require('./lib/value-model.cjs');
const { markSharedDeeds } = require('./lib/shared-deeds.cjs');
const { deriveFacts } = require('./lib/derive.cjs');
const { measureFacts } = require('./lib/measure.cjs');
const { holdLotRings } = require('./lib/lot-rings.cjs');
const { STATE_FILES, compareRecords } = require('./lib/agreement.cjs');
const { dropPlaceholders } = require('./lib/placeholders.cjs');
const { dropAboutPeople } = require('./lib/about-people.cjs');
const { settleUnsaidSizes } = require('./lib/unsaid-homes.cjs');
const { settleMapLots } = require('./lib/held.cjs');
const { log } = require('./lib/log.cjs');

const RECORD_KEYS = new Set(['id', 'kind', 'home_type', 'address', 'facts', 'held', 'parent', 'roster', 'restricted', 'key']);
// The lists a record's held facts may sit under (format.js `held`, router.js), and measured_rows' years beside them;
// bath_totals marks facts the record states as well, which leave its screens once the county is on that list; mapped_lots
// marks a lot it states that the county's parcel map measured, which says so once the county is on that list (lib/held.cjs).
const HELD_LISTS = new Set(['new_columns', 'derived_rows', 'measured_rows', 'measured_years', 'bath_totals', 'mapped_lots', 'lot_rings']);
// The lists a county may say where facts come from, in words (format.js `held_from`).
const WORDED_LISTS = new Set(['new_columns', 'derived_rows', 'measured_rows', 'mapped_lots']);
const LOT_FACTS = new Set(['lot_acres', 'lot_sqft']);
// `listed_unit`: a unit number an address list gives a record whose own file has none. The server reads it only for a county
// on its switch file's listed_units list (backend/services/propertyRecords/router.js).
const ADDRESS_KEYS = new Set(['number', 'pre', 'name', 'suffix', 'post', 'unit', 'building', 'urbanization', 'city', 'zip', 'listed_unit']);

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--source') opts.source = argv[++i];
    else if (argv[i] === '--out') opts.out = argv[++i];
    else if (argv[i] === '--work') opts.work = argv[++i];
    else throw new Error('usage: build.cjs --source <id> --out <dir> [--work <dir>]');
  }
  if (!opts.source || !opts.out) throw new Error('usage: build.cjs --source <id> --out <dir> [--work <dir>]');
  return opts;
}

/** Nothing but the allowlisted facts goes in a release: a mapping mistake stops the build instead of publishing it. */
function assertAllowed(records) {
  for (const record of records) {
    for (const key of Object.keys(record)) if (!RECORD_KEYS.has(key)) throw new Error(`A record has the field ${key}`);
    for (const key of Object.keys(record.address)) if (!ADDRESS_KEYS.has(key)) throw new Error(`An address has the field ${key}`);
    for (const key of Object.keys(record.facts || {})) if (!FACTS[key]) throw new Error(`A record has the fact ${key}`);
    if (record.restricted && Object.keys(record.facts || {}).length) throw new Error('A restricted record carries facts');
    for (const [list, facts] of Object.entries(record.held || {})) {
      if (!HELD_LISTS.has(list)) throw new Error(`A record holds facts under ${list}`);
      if (record.restricted) throw new Error('A restricted record holds facts');
      for (const key of Object.keys(facts)) if (!FACTS[key]) throw new Error(`A record holds the fact ${key}`);
      if (list === 'measured_years') for (const year of Object.values(facts)) if (!Number.isInteger(year)) throw new Error('A measured year isn\'t a year');
      if (list === 'bath_totals') for (const [key, value] of Object.entries(facts)) if (record.facts?.[key] !== value) throw new Error('A record marks a bath count it doesn\'t state');
      if (list === 'mapped_lots') for (const [key, value] of Object.entries(facts)) if (!LOT_FACTS.has(key) || record.facts?.[key] !== value) throw new Error('A record marks a lot it doesn\'t state');
      if (list === 'lot_rings' && (Object.keys(facts).join() !== 'lot_ring' || !Array.isArray(facts.lot_ring) || facts.lot_ring.length < 4
        || !facts.lot_ring.every((point) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)))) throw new Error('A record holds a lot outline that isn\'t a ring');
    }
  }
}

/** A county's `held_from`: words for facts of a known list, never anything else. */
function assertHeldFrom(heldFrom) {
  for (const [list, words] of Object.entries(heldFrom || {})) {
    if (!WORDED_LISTS.has(list)) throw new Error(`A county says where facts under ${list} come from`);
    for (const [key, text] of Object.entries(words)) if (!FACTS[key] || typeof text !== 'string') throw new Error(`A county's held_from names ${key}`);
  }
}

const REPO = path.resolve(__dirname, '..', '..');

/**
 * Which reader made a release (`reader` in its county's state entry): a hash of this repository's code the build had loaded
 * when its source gave a county, the connector, its libraries and the backend files they share. Two releases with the same
 * reader read their county's files the same way, so what differs between them is the county's (homeRecord.js keeps such
 * differences on a Home's copy for "Worth a look"). Any change to that code is a new reader, and a refresh across it says
 * nothing. Files read as data rather than required aren't in it.
 */
function readerStamp() {
  const files = Object.keys(require.cache).filter((file) => file.startsWith(REPO + path.sep) && !file.includes(`${path.sep}node_modules${path.sep}`)).sort();
  const hash = crypto.createHash('sha256');
  for (const file of files) hash.update(path.relative(REPO, file)).update('\0').update(fs.readFileSync(file)).update('\0');
  return hash.digest('hex').slice(0, 16);
}

function releaseId(asOf, built) {
  return `${asOf.replace(/-/g, '')}-${built.toISOString().slice(0, 16).replace(/[-:T]/g, '').slice(4)}`;
}

function addDays(date, days) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
}

/**
 * The agreement score: the county's records against its state file's for the same county, built here only to compare
 * and never published (lib/agreement.cjs). A comparison that fails leaves the release as it is, without one.
 * PROPERTY_INDEX_COMPARE=off skips it.
 */
async function agreementOf(fips, records, { work, built, source }) {
  const pair = STATE_FILES[fips];
  if (!pair || pair === source || process.env.PROPERTY_INDEX_COMPARE === 'off') return null;
  try {
    // eslint-disable-next-line global-require
    const other = require(`./sources/${pair}.cjs`);
    for await (const county of await other.build({ work: path.join(work, `compare-${pair}`), today: built, compare: [fips] })) {
      if (county.fips !== fips) continue;
      deriveFacts(county.records);
      const agreement = compareRecords(records, county.records, county, fips);
      log(`${fips}: ${agreement.matched} of ${agreement.homes} homes found in ${pair} (${county.as_of}); ${Object.keys(agreement.rows).length} rows compared`);
      return agreement;
    }
    log(`${fips}: ${pair} has no records for it to compare`);
  } catch (err) {
    const ours = err.constructor === Error && !/JSON|Unexpected/.test(err.message);
    log(`${fips}: the comparison with ${pair} was skipped: ${ours ? err.message : err.name}`);
  }
  return null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const work = opts.work || path.join(opts.out, 'work');
  fs.mkdirSync(path.join(opts.out, 'counties'), { recursive: true });
  fs.mkdirSync(work, { recursive: true });
  // eslint-disable-next-line global-require
  const source = require(`./sources/${path.basename(opts.source)}.cjs`);
  const built = new Date();

  // Taken as the source gives its first county, before a comparison loads another connector (agreementOf).
  let reader = null;
  for await (const county of await source.build({ work, today: built })) {
    reader = reader || readerStamp();
    const { records, stale_after_days: staleAfterDays, extra_zips: extraZips = [], ...about } = county;
    // parse() also says which form an address came in (addressKey.js). A record keeps only its parts.
    for (const { address } of records) delete address.form;
    // A county's placeholder text ("[NONE]", "N/A", a lone "-") is no answer: read as empty before anything uses it.
    const placeholders = dropPlaceholders(records);
    if (Object.keys(placeholders).length) log(`${about.fips}: placeholder text read as empty: ${Object.entries(placeholders).map(([fact, n]) => `${fact} ${n}`).join(', ')}`);
    // Use words that say something about the people in a home ("Disabled", "Homestead") aren't kept (lib/about-people.cjs).
    const aboutPeople = dropAboutPeople(records);
    if (Object.keys(aboutPeople).length) log(`${about.fips}: words about people left out: ${Object.entries(aboutPeople).map(([fact, n]) => `${fact} ${n}`).join(', ')}`);
    // The size of a church or a shop with a home in it isn't the home's (lib/unsaid-homes.cjs).
    const buildings = settleUnsaidSizes(records);
    if (buildings) log(`${about.fips}: ${buildings} sizes given as the building's, not a home's`);
    // deriveFacts may say, per list of held facts, where each came from in words (format.js `held_from`).
    // The rows the record implies, held off screens until the county's derived_rows switch is on (lib/derive.cjs).
    const derived = deriveFacts(records, { source: path.basename(opts.source), ...about }, { work });
    // Lots the county's parcel map measured (lib/held.cjs mapLot), now with both units marked: said so once the county is on
    // the switch file's mapped_lots list, in the connector's words or "Measured from <county>'s parcel map".
    const mapLots = settleMapLots(records);
    const mapWords = mapLots && !about.held_from?.mapped_lots ? { mapped_lots: { lot_acres: `Measured from ${about.name}\u2019s parcel map`, lot_sqft: `Measured from ${about.name}\u2019s parcel map` } } : null;
    if (mapLots) log(`${about.fips}: ${mapLots} records' lot sizes are the parcel map's, marked`);
    // Figures measured from building outlines and the county's open parcel map, for rows its record leaves empty, held off
    // screens until the county's measured_rows switch is on (lib/measure.cjs). PROPERTY_INDEX_MEASURE=off skips them.
    const shapes = typeof source.parcelShapes === 'function' ? source.parcelShapes(about.fips) : source.parcelShapes || null;
    // A measurement that fails leaves the release as it is, without measured rows: it never stops the county's publish.
    let measured = null;
    if (process.env.PROPERTY_INDEX_MEASURE !== 'off') {
      try {
        measured = await measureFacts(records, about, { work, parcelShapes: shapes, year: built.getUTCFullYear() });
      } catch (err) {
        for (const record of records) if (record.held) { delete record.held.measured_rows; delete record.held.measured_years; if (!Object.keys(record.held).length) delete record.held; }
        log(`${about.fips}: measured rows skipped: ${err.constructor === Error && !/JSON|Unexpected/.test(err.message) ? err.message : err.name}`);
      }
    }
    // Each house's lot as a simplified ring from the same parcel map, held off screens until the county's lot_rings switch is on
    // (lib/lot-rings.cjs), for the home record's photo from above. PROPERTY_INDEX_LOT_RINGS=off skips them; a map that can't
    // be read leaves the release without them.
    if (shapes && process.env.PROPERTY_INDEX_LOT_RINGS !== 'off') await holdLotRings(records, about, { work, parcelShapes: shapes });
    const heldFrom = derived?.held_from || about.held_from || measured || mapWords ? { ...about.held_from, ...mapWords, ...derived?.held_from, ...measured } : null;
    assertHeldFrom(heldFrom);
    const shared = markSharedDeeds(records);
    if (shared) log(`${about.fips}: ${shared} homes' last sales are one deed for several homes`);
    assertAllowed(records);
    const release = releaseId(about.as_of, built);
    const report = writeRelease(opts.out, { fips: about.fips, release }, records);
    // Where the county says which sales were at market value, the same houses by neighborhood and date, for the appeal packet.
    const marketSales = writeSales(opts.out, { fips: about.fips, release, as_of: about.as_of }, records);
    const agreement = await agreementOf(about.fips, records, { work, built, source: path.basename(opts.source) });
    if (agreement) {
      report.agreement = agreement;
      fs.writeFileSync(path.join(opts.out, 'releases', about.fips, release, 'report.json'), JSON.stringify(report));
    }
    // What this file's sales say about its values, measured here so it moves with the release (lib/value-model.cjs).
    const valueModel = buildModel(records, about.fips, about.as_of);
    // A source with no property ZIP says which ZIP codes reach its county (lib/zcta.cjs).
    const zips = new Set(extraZips);
    const cities = new Set();
    for (const { address } of records) {
      if (address.zip) zips.add(address.zip);
      if (address.city) cities.add(address.city);
    }
    for (const roll of Object.values(about.municipal_rolls || {})) {
      roll.stale_after = addDays(roll.file_revised, staleAfterDays);
    }
    fs.writeFileSync(path.join(opts.out, 'counties', `${about.fips}.json`), JSON.stringify({
      ...about,
      release,
      imported_at: built.toISOString(),
      stale_after: addDays(about.as_of, staleAfterDays),
      status: 'active',
      zips: [...zips].sort(),
      cities: [...cities].sort(),
      records: report.records,
      reader,
      ...(marketSales ? { market_sales: marketSales } : {}),
      ...(heldFrom ? { held_from: heldFrom } : {}),
      ...(valueModel ? { value_model: valueModel } : {}),
    }));
    // Which accounts it holds, for the next release's retention check.
    fs.writeFileSync(path.join(opts.out, 'releases', about.fips, release, 'ids.json.gz'),
      zlib.gzipSync(JSON.stringify([...new Set(records.map((record) => record.id))].sort())));
    for (const [group, { records: count, facts }] of Object.entries(report.fill).slice(0, 8)) {
      const top = Object.entries(facts).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([fact, n]) => `${fact} ${Math.round((100 * n) / count)}%`);
      log(`${about.fips} ${group}: ${count}; ${top.join(', ')}`);
    }
  }
}

main().catch((err) => {
  // Error messages can quote what was being parsed. Ours name a column or a count; anything else prints its kind only.
  const ours = err.constructor === Error && !/JSON|Unexpected/.test(err.message);
  console.error(`The build failed: ${ours ? err.message : err.name}`);
  console.error((err.stack || '').split('\n').slice(1, 6).filter((line) => line.includes('property-index')).join('\n'));
  process.exit(1);
});
