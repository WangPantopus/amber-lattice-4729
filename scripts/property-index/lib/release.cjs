'use strict';
// Writes one county's release (backend/services/propertyRecords/format.js says what's in it) and measures it.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { FORMAT, BLOCK_RAW_BYTES, KINDS, releasePath } = require('../../../backend/services/propertyRecords/format');
const { sortKey } = require('../../../backend/services/propertyRecords/addressKey');
const { log } = require('./log.cjs');
const { KINDS: LEDGER_KINDS, kindOf, gapsOf } = require('./gaps.cjs');

/** The share of `records` of each kind and home type holding each fact: counts only, safe for a public log. */
function fillReport(records) {
  const groups = new Map();
  for (const record of records) {
    const name = `${record.kind}:${record.home_type || '-'}`;
    if (!groups.has(name)) groups.set(name, { records: 0, facts: {} });
    const group = groups.get(name);
    group.records += 1;
    for (const fact of Object.keys(record.facts || {})) group.facts[fact] = (group.facts[fact] || 0) + 1;
    // Facts held off a live county's screens until its switch is on (format.js `held`), by list.
    for (const [list, facts] of Object.entries(record.held || {})) {
      group.held = group.held || {};
      group.held[list] = group.held[list] || {};
      for (const fact of Object.keys(facts)) group.held[list][fact] = (group.held[list][fact] || 0) + 1;
    }
  }
  return Object.fromEntries([...groups].sort((a, b) => b[1].records - a[1].records));
}

/**
 * The page score (full-page-plan.md section 6): for each kind and home type, how many of the Property details rows that
 * apply to that kind of home (lib/gaps.cjs, the missing-facts ledger's rule) each home's page fills, as its page shows
 * them; a unit's page counts its building's own figures too. Counts only.
 */
function pageReport(records) {
  const buildings = new Map(records.filter((record) => record.kind === 'building').map((record) => [record.id, record]));
  const groups = new Map();
  for (const record of records) {
    const kind = !record.restricted && kindOf(record);
    if (!kind) continue;
    const name = `${record.kind}:${record.home_type || '-'}`;
    if (!groups.has(name)) groups.set(name, { rows: LEDGER_KINDS[kind].fields.length, filled: [], withHeld: [] });
    const group = groups.get(name);
    const building = record.parent ? buildings.get(record.parent) : null;
    group.filled.push(group.rows - gapsOf(record, building).missing.length);
    // The same page once its county shows every list of held facts (format.js `held`).
    const shown = (one) => (one?.held ? { ...one, facts: Object.assign({}, one.facts, ...Object.values(one.held)) } : one);
    if (record.held || building?.held) group.withHeld.push(group.rows - gapsOf(shown(record), shown(building)).missing.length);
    else group.withHeld.push(group.filled[group.filled.length - 1]);
  }
  const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
  const summary = (filled) => {
    const sorted = [...filled].sort((a, b) => a - b);
    const mean = sorted.reduce((sum, n) => sum + n, 0) / sorted.length;
    return { mean: Number(mean.toFixed(2)), p10: at(sorted, 0.1), median: at(sorted, 0.5), p90: at(sorted, 0.9) };
  };
  return Object.fromEntries([...groups].sort((a, b) => b[1].filled.length - a[1].filled.length).map(([name, { rows, filled, withHeld }]) => {
    const now = summary(filled);
    const later = summary(withHeld);
    return [name, { homes: filled.length, rows, ...now, ...(later.mean !== now.mean ? { with_held: later } : {}) }];
  }));
}

/**
 * Writes a release's blocks and manifest, key by key: records come in sorted, and all of one key stay in one block.
 * @param {number} [blockBytes]  A block closes at the first new key past this many bytes of JSON
 * @returns {{ add: (key: string, json: string) => void, close: (records: number, fill: object) => object }}
 */
function blockWriter(out, county, blockBytes = BLOCK_RAW_BYTES) {
  const dir = path.join(out, releasePath(county.fips, county.release));
  fs.mkdirSync(dir, { recursive: true });
  const keys = [];
  const lengths = [];
  const fd = fs.openSync(path.join(dir, 'data.bin'), 'w');
  let bytes = 0;
  let current = [];
  let raw = 0;
  let largest = 0;
  const flush = () => {
    if (!current.length) return;
    const block = zlib.gzipSync(`[${current.join(',')}]`, { level: 9 });
    fs.writeSync(fd, block);
    lengths.push(block.length);
    bytes += block.length;
    largest = Math.max(largest, block.length);
    current = [];
    raw = 0;
  };
  let previousKey = null;
  return {
    add(key, json) {
      // A block closes only between keys: all of one street name and number stay together.
      if (key !== previousKey && raw >= blockBytes) flush();
      if (!current.length) keys.push(key);
      current.push(json);
      raw += json.length + 1;
      previousKey = key;
    },
    close(records, fill, page) {
      flush();
      fs.closeSync(fd);
      const report = {
        fips: county.fips,
        release: county.release,
        records,
        blocks: keys.length,
        bytes,
        largest_block_bytes: largest,
        bytes_per_record: records ? Math.round(bytes / records) : 0,
        fill,
        ...(page ? { page } : {}),
      };
      fs.writeFileSync(path.join(dir, 'manifest.json.gz'), zlib.gzipSync(JSON.stringify({ v: FORMAT, fips: county.fips, release: county.release, keys, lengths })));
      fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report));
      log(`${county.fips} ${county.release}: ${records} records, ${keys.length} blocks, ${(bytes / 1e6).toFixed(1)} MB, ${report.bytes_per_record} B/record, largest block ${(largest / 1e3).toFixed(0)} KB`);
      return report;
    },
  };
}

/**
 * @param {string} out      The build's output directory
 * @param {object} county   { fips, release, ... } the state file's entry for it, without its `path`
 * @param {object[]} records  A county's records; each gets its sort key here
 * @returns the release's report
 */
function writeRelease(out, county, records) {
  for (const record of records) {
    if (!KINDS.has(record.kind)) throw new Error(`A record of unknown kind ${record.kind}`);
    record.key = sortKey(record.address);
  }
  records.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const writer = blockWriter(out, county);
  for (const record of records) writer.add(record.key, JSON.stringify(record));
  return writer.close(records.length, fillReport(records), pageReport(records));
}

// How far back from the file's date a release's list of sales goes: a year before the day its values are for, and a file can
// be more than a year past that day before the next values reach it.
const SALES_KEPT_YEARS = 3;
// What a comparison with a sale reads (backend/services/propertyRecords/similarHomes.js `sold`), and nothing else: the seven a server
// before December 26, 2026 knows, and the lines of a board's own worksheet that asks for sales side by side (Clark County's
// Comparable Property Sales Worksheet), with where the house is. Never who owns it, what it is taxed or what the county values it at.
const SALE_FACTS = [
  'parcel_number', 'living_sqft', 'usable_sqft', 'lot_sqft', 'year_built', 'sale_date', 'sale_price',
  'address_on_record', 'subdivision', 'lot_acres', 'zoning', 'effective_year_built', 'quality', 'condition', 'style', 'stories',
  'basement_sqft', 'basement_finished_sqft', 'bedrooms', 'bathrooms', 'full_baths', 'three_quarter_baths', 'half_baths',
  'garage', 'garage_sqft', 'carport_sqft', 'other_structures', 'pool', 'buildings_on_parcel', 'percent_complete',
];

// How much JSON a block of sales holds. The server reads the block a day falls in and one on each side (reader.js recordsNear), and a
// comparison wants every sale of a neighborhood within a year of that day. Clark County's busiest neighborhood has under 200 sales a
// year, and a sale takes about 700 bytes here.
const SALES_BLOCK_BYTES = 8 * BLOCK_RAW_BYTES;

// A price this far from the county's value of the home wasn't for the home as it stands: the bare lot before the house was
// built, a token, a share, a slip. Of Clark County's market sales since 2024, 95 in 100 are at 0.9 of it or more.
const PRICE_LOW = 0.5;
const PRICE_HIGH = 4;

/** Whether a house's last sale can be set beside another house: at market value, and for a house that stood by then. */
function comparableSale({ sale_market: market, sale_date: date, sale_price: price, market_value: value, year_built: built }) {
  return Boolean(market && date && value > 0 && price >= value * PRICE_LOW && price <= value * PRICE_HIGH && built <= Number(date.slice(0, 4)));
}

/**
 * The same release's houses whose last sale was at market value by the county's file (facts.js `sale_market`), once more, by
 * the county's own neighborhood and then by date, in the same format under <release>/sales. The server's recordsNear reads a
 * neighborhood's sales around a date from it the way it reads a street around a house number: three small blocks at most,
 * where reading every street of a neighborhood would take dozens. Returns how many it wrote; none writes nothing.
 * @param {string} out      The build's output directory
 * @param {object} county   { fips, release, as_of }
 * @param {object[]} records  The county's records
 */
function writeSales(out, county, records) {
  const since = `${Number(county.as_of.slice(0, 4)) - SALES_KEPT_YEARS}${county.as_of.slice(4)}`;
  const sales = new Map();
  for (const { id, kind, home_type: homeType, address, facts } of records) {
    // A house filed at two of its addresses is one sale.
    if (kind !== 'property' || !facts?.neighborhood || !comparableSale(facts) || !(facts.sale_date >= since) || sales.has(id)) continue;
    const kept = Object.fromEntries(SALE_FACTS.filter((name) => facts[name] !== undefined).map((name) => [name, facts[name]]));
    sales.set(id, { id, kind, home_type: homeType, address, facts: kept, key: `${facts.neighborhood}\u0000${facts.sale_date}` });
  }
  if (!sales.size) return 0;
  const sorted = [...sales.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const writer = blockWriter(out, { fips: county.fips, release: `${county.release}/sales` }, SALES_BLOCK_BYTES);
  for (const sale of sorted) writer.add(sale.key, JSON.stringify(sale));
  writer.close(sorted.length, {});
  return sorted.length;
}

module.exports = { writeRelease, writeSales, blockWriter, pageReport };
