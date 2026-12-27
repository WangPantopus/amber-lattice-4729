'use strict';
// A county whose records are one public map layer, a row to a parcel: read page by page, the columns named and no others, and handed to the connector's
// own `record`, which says what each column means there. The connector states its source's terms.

const path = require('node:path');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { getJson, layerRows, layerAreas, cached } = require('./services.cjs');
const { isoDate, year, zipCode, onRecord } = require('./addresses.cjs');
const { positive, put, word } = require('./values.cjs');
const { isHomeSale } = require('./sales.cjs');
const { mapLot } = require('./held.cjs');
const { condoBuildings } = require('./condos.cjs');
const { placeRecords, placeNearby } = require('./address-places.cjs');
const { zoneRecords } = require('./zip-zones.cjs');
const { settleHomeLots } = require('./home-lots.cjs');
const { log } = require('./log.cjs');

// Some counties redo their layer only now and then. It says what a home is worth and last sold for while it's under two years old, and what was built, and on how much land, until it's four.
const WORTH_DAYS = 731;
const BUILT_DAYS = 1461;
/** { aged: whether a layer of that date is too old for values and sales, stale_after_days: how long its records stand } */
function slowly(asOf, day) {
  const aged = (Date.parse(day) - Date.parse(asOf)) / 86400000 > WORTH_DAYS;
  return { aged, stale_after_days: aged ? BUILT_DAYS : WORTH_DAYS };
}
/** The same for a state's file, whose counties each send theirs in their own time: takes a too-old county's values and sales off its records, and says how long they stand. */
function standing(records, asOf, day) {
  const { aged, stale_after_days: days } = slowly(asOf, day);
  if (aged) for (const { facts } of records) for (const name of Object.keys(facts)) if (/^(?:market|assessed|sale)_|^value_year$/.test(name)) delete facts[name];
  return days;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A count, or null when it's none or more than a home has. */
const inRange = (value, most) => {
  const count = positive(value);
  return count && count <= most ? count : null;
};

/**
 * A property's record from what its county's row says, each thing checked the same way in every county: a zero, a blank or a number no home has is left
 * out, a building's facts stay off land and shops, and a lot the map measures says so. Null when the row has no street address.
 * @param {object} said
 *   fips, county, number: the parcel's number; id: what tells it apart, when the number alone doesn't
 *   line, unit, city, zip: the property's own address (never the owner's)
 *   kind: [kind, home_type]; words: its use, as people say it; code: the county's code for that
 *   year, effective, sqft, stories, beds, full, half, baths (a total, where the county gives only that)
 *   market or assessed, land, building, valueYear: the county's values, of the kind it says they are
 *   acres, sqftLot: the lot as the county states it; drawnAcres, drawnSqft: as its map measures it; shared: the land is a condominium's or its complex's
 *   zoning; sale: { price, date (or month, "2025-03", where that's all it says), deed, market, words: what the county calls the deed }; aged: the layer is too old for values and sales
 * @param {string} today  YYYY-MM-DD
 */
/**
 * "123-125 MAIN ST", "123 -25 MAIN ST" and "123 & 125 MAIN ST" are looked for by their first number. "74-123" in the Coachella Valley and Hawaii's "73-1234" are one number, whose second part is the longer.
 */
function firstNumber(line) {
  const [, first, sign, second] = /^(\d+) ?(-|&|AND\b) ?(\d+) (?=\S)/.exec(line) || [];
  if (!first || (sign === '-' && second.length > first.length)) return line;
  return `${first} ${line.replace(/^\d+ ?(?:-|&|AND) ?\d+ /, '')}`;
}

function homeRecord(said, today) {
  // A post office box written after a street isn't part of it, and what follows a comma is read as the town unless it's a unit: "123 MAIN ST, APT #B".
  const line = word(said.line)?.toUpperCase().replace(/\s+/g, ' ').replace(/[ ,]+(?:P\.? ?O\.? ?BOX\b|BOX \d).*$/, '').replace(/ ?, ?(?=(?:APT|UNIT|STE|SUITE|SPC|TRLR)\b|#)/g, ' ');
  // A telephone number someone typed where the address goes.
  if (/\b\d{3}[-.]\d{3}[-.]\d{4}\b/.test(line || '')) return null;
  // "0N456" is a number on the baseline's own mile west of Chicago; any other zero is no number at all.
  const address = /^(?:[1-9]|0[NSEW]\d)/.test(line || '') ? parse(/^15/.test(said.fips) ? line : firstNumber(line), word(said.unit) || '') : null;
  if (!address?.name) return null;
  const [kind, homeType] = said.kind(address.unit);
  const home = kind === 'property' || kind === 'unit';
  const facts = { parcel_number: String(said.number).trim(), county: said.county, fips: said.fips };
  put(facts, 'address_on_record', onRecord(line, word(said.unit) || ''));
  put(facts, 'land_use', word(said.words));
  put(facts, 'county_use_code', word(said.code));
  put(facts, 'zoning', word(said.zoning));
  if (home || kind === 'building') {
    put(facts, 'year_built', year(positive(said.year)));
    if (said.effective) put(facts, 'effective_year_built', year(positive(said.effective)));
    if (positive(said.sqft) >= 100) put(facts, home ? 'living_sqft' : 'gross_sqft', Math.round(positive(said.sqft)));
    const stories = positive(said.stories);
    if (stories && stories <= 120) facts.stories = stories;
  }
  if (home) {
    put(facts, 'bedrooms', inRange(said.beds, 15));
    const [full, half] = [inRange(said.full, 12), inRange(said.half, 6)];
    if (full) Object.assign(facts, { bathrooms: full + (half || 0) * 0.5, full_baths: full }, half ? { half_baths: half } : {});
    else if (!said.full && inRange(said.baths, 12) && Number.isInteger(Number(said.baths) * 4)) facts.bathrooms = Number(said.baths);
  }
  for (const type of said.aged ? [] : ['market', 'assessed']) {
    if (said[type] === undefined) continue;
    put(facts, `${type}_value`, positive(said[type]));
    put(facts, `${type}_land_value`, positive(said.land));
    put(facts, `${type}_building_value`, positive(said.building));
    if (facts[`${type}_value`]) put(facts, 'value_year', positive(said.valueYear));
  }
  let mapped = {};
  const [acres, sqft, drawnAcres, drawnSqft] = [said.acres, said.sqftLot, said.drawnAcres, said.drawnSqft].map(positive);
  if (kind !== 'unit' && !said.shared) {
    if (sqft > 200) facts.lot_sqft = Math.round(sqft);
    else if (acres > 0.005) facts.lot_acres = Math.round(acres * 10000) / 10000;
    else if (drawnAcres > 0.005) mapped = mapLot(Object.assign(facts, { lot_acres: Math.round(drawnAcres * 10000) / 10000 }), 'lot_acres');
    else if (drawnSqft > 200) mapped = mapLot(Object.assign(facts, { lot_sqft: Math.round(drawnSqft) }), 'lot_sqft');
  }
  const sold = isoDate(said.sale?.date);
  // Some counties give only the month.
  const month = sold ? null : /^(?:19|20)\d\d-(?:0[1-9]|1[0-2])$/.exec(said.sale?.month || '')?.[0];
  if ((sold || month) && !said.aged && (sold || month) <= today && isHomeSale(said.sale.price, ...(said.sale.words || []))) {
    facts.sale_price = Number(said.sale.price);
    if (sold) facts.sale_date = sold;
    else facts.sale_month = `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
    put(facts, 'sale_document', word(said.sale.deed));
    if (said.sale.market) facts.sale_market = true;
  }
  const city = (word(said.city) || '').toUpperCase();
  return { id: `pp:${kind}:${said.fips}:${said.id || facts.parcel_number}`, kind, home_type: homeType, address: { ...address, city, zip: zipCode(said.zip) || '' }, facts, ...mapped };
}

/**
 * @param {object} county
 *   fips, state, name, publisher, dataset, source      As every connector gives them
 *   layer, columns                                      The map layer (or `async () => ({ url, date })`, for one posted under a new name each time), and every
 *                                                       column it's asked for
 *   dir                                                 Where its rows are kept while a build runs, when a connector has several
 *   key: (row) => string                                The parcel's number: a parcel's first row is read, and later ones are pieces of its shape
 *   record: (row, { today, rows, pieces, aged }) => object|object[]|null   Its record (or its records, from parcel-addresses.cjs), or null when it has
 *                                                       no address; `today` as YYYY-MM-DD, `rows` every row by number, `pieces` how many shapes the parcel is drawn in,
 *                                                       `aged` for homeRecord
 *   least                                               Fewer records than this, and the layer has changed
 *   read                                                layerRows' options (oid, pageSize, where)
 *   asOf: (description) => string                       The day the data is from, where the layer's own edit date isn't it
 *   place                                               The layer has no ZIP, so it comes from a list of addresses, by the middle of the shape: true for the
 *                                                       address registry, or `async (work) => listed` for the county's own list
 *   pointOf: (row) => [lng, lat]|null                   Where a parcel is, for a table with no shapes
 *   zones                                               Or from a map of ZIP codes (zip-zones.cjs): the county's own, { layer, zip, city }, or `() => censusZones('836')`,
 *                                                       for what the address registry, asked first, doesn't list
 *   areas                                               The layer states no lot, so each is worked out from its shape, in this state plane system in feet, and comes to
 *                                                       `record` as row.area; a parcel drawn in several shapes has none
 *   before: async (work) => void                        Reads the county's other tables, which `record` joins
 *   finish: async (records, { work, today }) => void           What else the county needs, once every record is made
 *   homeLots                                            A home on several lots has a parcel for each, all with its address: the least one is worth there, for home-lots.cjs to tell the home from its other lots
 *   notice                                              The line its license asks to be shown with every record
 *   slow                                                The county redoes its layer only now and then: slowly() says for how long its records stand
 *   stale_after_days, title, method, parcelShapes, facts: the fact each column gives, for the dictionary
 */
function oneLayer(county) {
  const { fips, state, name, publisher, dataset, source, dir = source, layer: at, columns, key, record, least, read = {}, place = false, zones = null, areas = null, pointOf, asOf: dated, before, finish, stale_after_days: stale = 450, slow = false, homeLots = 0, notice, title, method = 'county', parcelShapes, facts } = county;
  async function* build({ work, today }) {
    const day = today.toISOString().slice(0, 10);
    // A layer that doesn't say when it changed is as of the day it's read.
    const { url: layer, date: posted } = typeof at === 'function' ? await at() : { url: at };
    const about = await getJson(`${layer}?f=json`, 'The parcel layer\'s description');
    const asOf = (dated && isoDate(dated(about, posted))) || isoDate(about.editingInfo?.dataLastEditDate || about.editingInfo?.lastEditDate) || day;
    const { aged, stale_after_days: stands } = slow ? slowly(asOf, day) : { aged: false, stale_after_days: stale };
    const { count } = await getJson(`${layer}/query?${new URLSearchParams({ where: read.where || '1=1', returnCountOnly: 'true', f: 'json' })}`, 'The parcel layer\'s count');
    const rows = new Map();
    const pieces = new Map();
    let total = 0;
    for await (const row of cached(path.join(work, dir, 'parcels.jsonl.gz'), () => layerRows(layer, columns, { ...read, ...((place || zones) && !pointOf ? { centroids: '4326' } : {}) }))) {
      total += 1;
      const number = String(key(row) ?? '').trim();
      if (!number) continue;
      if (!rows.has(number)) rows.set(number, row);
      pieces.set(number, (pieces.get(number) || 0) + 1);
    }
    // Some counties empty and refill their layer every day: one read while that goes on is a part of it (Maui's, December 22, 2026).
    if (count > 0 && total < 0.99 * count) throw new Error(`Only ${total} of ${name}'s ${count} rows were there to read`);
    if (before) await before(work);
    const drawn = new Map();
    if (areas) for await (const { OBJECTID: id, area } of cached(path.join(work, dir, 'areas.jsonl.gz'), () => layerAreas(layer, areas, { pageSize: read.pageSize || 1000, oid: read.oid, where: read.where }))) drawn.set(id, area);
    const records = [];
    const middles = new Map();
    for (const [number, row] of rows) {
      if (areas && pieces.get(number) === 1) row.area = drawn.get(row[read.oid || 'OBJECTID']);
      for (const made of [record(row, { today: day, rows, pieces: pieces.get(number), aged })].flat()) {
        if (!made) continue;
        records.push(made);
        const point = made.point || (pointOf ? pointOf(row) : row.centroid);
        delete made.point;
        if (point) middles.set(made.id, point);
      }
    }
    log(`${name}: ${records.length} addresses on ${rows.size} parcels`);
    if (records.length < least) throw new Error(`Only ${records.length} addresses on ${name}'s ${rows.size} parcels: the layer has changed`);
    for (const building of condoBuildings(records, { fips, county: name })) records.push(building);
    if (finish) await finish(records, { work, today: day });
    // Records it added bring their own points.
    for (const made of records) {
      if (made.point) middles.set(made.id, made.point);
      delete made.point;
    }
    if (place) placeRecords(records, ({ id }) => middles.get(id), { work, fips, state, name, listed: place === true ? null : await place(work) });
    if (typeof zones === 'function') placeNearby(records, ({ id }) => middles.get(id), { work, fips, state, name });
    if (zones) await zoneRecords(records, ({ id }) => middles.get(id), { name, ...(typeof zones === 'function' ? { zones: await zones() } : zones) });
    if (homeLots) log(`${name}: ${settleHomeLots(records, homeLots)} homes told from the other lots at their address`);
    yield {
      fips, state, name, publisher, dataset, method, source, as_of: asOf > day ? day : asOf, stale_after_days: stands, ...(title ? { title } : {}), ...(notice ? { notice } : {}), records,
    };
  }
  return { build, ...(parcelShapes ? { parcelShapes } : {}), dictionary: { layer: typeof at === 'function' ? 'the newest of its parcel layers' : at, facts } };
}

/**
 * Several counties with a layer each, in one connector. One failing leaves its last release standing and the others built; the run then ends failed, so
 * someone looks.
 * @param {string} source     The connector's name
 * @param {object[]} counties As oneLayer takes each, without `source`
 */
function severalLayers(source, counties) {
  const all = counties.map((county) => ({ fips: county.fips, name: county.name, ...oneLayer({ ...county, source, dir: path.join(source, county.fips) }) }));
  async function* build(options) {
    const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
    const wanted = all.filter(({ fips }) => !only.length || only.includes(fips));
    const failed = [];
    for (const { name, build: read } of wanted) {
      const releases = [];
      try {
        for await (const release of read(options)) releases.push(release);
      } catch (err) {
        if (err.constructor !== Error) throw err;
        log(`${name} wasn't built: ${err.message}`);
        failed.push(name);
      }
      yield* releases;
    }
    if (failed.length) throw new Error(`${failed.length} of ${wanted.length} counties weren't built: ${failed.join(', ')}`);
  }
  const facts = {};
  for (const { dictionary } of all) for (const [fact, columns] of Object.entries(dictionary.facts)) facts[fact] = [...new Set([...(facts[fact] || []), ...[columns].flat()])];
  return { build, dictionary: { layer: 'each county\'s parcel layer', facts } };
}

module.exports = { oneLayer, severalLayers, homeRecord, inRange, slowly, standing };
