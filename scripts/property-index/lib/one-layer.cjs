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
const { placeRecords } = require('./address-places.cjs');
const { zoneRecords } = require('./zip-zones.cjs');
const { log } = require('./log.cjs');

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
 *   zoning; sale: { price, date, deed, market, words: what the county calls the deed }
 * @param {string} today  YYYY-MM-DD
 */
function homeRecord(said, today) {
  const line = word(said.line)?.toUpperCase().replace(/\s+/g, ' ');
  // "0N456" is a number on the baseline's own mile west of Chicago; any other zero is no number at all.
  const address = /^(?:[1-9]|0[NSEW]\d)/.test(line || '') ? parse(line, word(said.unit) || '') : null;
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
  for (const type of ['market', 'assessed']) {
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
  if (sold && sold <= today && isHomeSale(said.sale.price, ...(said.sale.words || []))) {
    facts.sale_price = Number(said.sale.price);
    facts.sale_date = sold;
    put(facts, 'sale_document', word(said.sale.deed));
    if (said.sale.market) facts.sale_market = true;
  }
  const city = (word(said.city) || '').toUpperCase();
  return { id: `pp:${kind}:${said.fips}:${said.id || facts.parcel_number}`, kind, home_type: homeType, address: { ...address, city, zip: zipCode(said.zip) || '' }, facts, ...mapped };
}

/**
 * @param {object} county
 *   fips, state, name, publisher, dataset, source      As every connector gives them
 *   layer, columns                                      The map layer, and every column it's asked for
 *   key: (row) => string                                The parcel's number: a parcel's first row is read, and later ones are pieces of its shape
 *   record: (row, { today, rows, pieces }) => object|null   Its record, or null when it has no address; `today` as YYYY-MM-DD, `rows` every row by
 *                                                       number, `pieces` how many shapes the parcel is drawn in
 *   least                                               Fewer records than this, and the layer has changed
 *   read                                                layerRows' options (oid, pageSize, where)
 *   asOf: (description) => string                       The day the data is from, where the layer's own edit date isn't it
 *   place                                               The layer has no ZIP, so it comes from a list of addresses, by the middle of the shape: true for the
 *                                                       address registry, or `async (work) => listed` for the county's own list
 *   pointOf: (row) => [lng, lat]|null                   Where a parcel is, for a table with no shapes
 *   zones                                               Or from the county's own map of its ZIP codes: { layer, zip, city } (zip-zones.cjs)
 *   areas                                               The layer states no lot, so each is worked out from its shape, in this state plane system in feet, and comes to
 *                                                       `record` as row.area; a parcel drawn in several shapes has none
 *   before: async (work) => void                        Reads the county's other tables, which `record` joins
 *   finish: async (records, { work, today }) => void           What else the county needs, once every record is made
 *   notice                                              The line its license asks to be shown with every record
 *   stale_after_days, title, method, parcelShapes, facts: the fact each column gives, for the dictionary
 */
function oneLayer(county) {
  const { fips, state, name, publisher, dataset, source, layer, columns, key, record, least, read = {}, place = false, zones = null, areas = null, pointOf, asOf: dated, before, finish, stale_after_days: stale = 450, notice, title, method = 'county', parcelShapes, facts } = county;
  async function* build({ work, today }) {
    const day = today.toISOString().slice(0, 10);
    // A layer that doesn't say when it changed is as of the day it's read.
    const about = await getJson(`${layer}?f=json`, 'The parcel layer\'s description');
    const asOf = (dated && isoDate(dated(about))) || isoDate(about.editingInfo?.dataLastEditDate || about.editingInfo?.lastEditDate) || day;
    const { count } = await getJson(`${layer}/query?${new URLSearchParams({ where: read.where || '1=1', returnCountOnly: 'true', f: 'json' })}`, 'The parcel layer\'s count');
    const rows = new Map();
    const pieces = new Map();
    let total = 0;
    for await (const row of cached(path.join(work, source, 'parcels.jsonl.gz'), () => layerRows(layer, columns, { ...read, ...((place || zones) && !pointOf ? { centroids: '4326' } : {}) }))) {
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
    if (areas) for await (const { OBJECTID: id, area } of cached(path.join(work, source, 'areas.jsonl.gz'), () => layerAreas(layer, areas, { pageSize: read.pageSize || 1000 }))) drawn.set(id, area);
    const records = [];
    const middles = new Map();
    for (const [number, row] of rows) {
      if (areas && pieces.get(number) === 1) row.area = drawn.get(row.OBJECTID);
      const made = record(row, { today: day, rows, pieces: pieces.get(number) });
      if (!made) continue;
      records.push(made);
      const point = pointOf ? pointOf(row) : row.centroid;
      if (point) middles.set(made.id, point);
    }
    log(`${name}: ${records.length} of ${rows.size} parcels have an address`);
    if (records.length < least) throw new Error(`Only ${records.length} of ${name}'s parcels have an address: the layer has changed`);
    for (const building of condoBuildings(records, { fips, county: name })) records.push(building);
    if (finish) await finish(records, { work, today: day });
    if (place) placeRecords(records, ({ id }) => middles.get(id), { work, fips, state, name, listed: place === true ? null : await place(work) });
    if (zones) await zoneRecords(records, ({ id }) => middles.get(id), { name, ...zones });
    yield {
      fips, state, name, publisher, dataset, method, source, as_of: asOf > day ? day : asOf, stale_after_days: stale, ...(title ? { title } : {}), ...(notice ? { notice } : {}), records,
    };
  }
  return { build, ...(parcelShapes ? { parcelShapes } : {}), dictionary: { layer, facts } };
}

module.exports = { oneLayer, homeRecord, inRange };
