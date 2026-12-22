'use strict';
// Wyoming, all 23 counties: the Department of Revenue's yearly parcel layer, with each account's address, the assessor's market value for 2026 and its land. The layer states
// no terms; the state's viewer drawn from it gives the data without warranty (read December 22, 2026). What a property is used for isn't said, nor its year, size or rooms:
// the state's full assessing file has those, behind a sign-up a person makes. ZIPs come from the address registry where it lists the county, and else
// from the Census Bureau's ZIP areas. Owner and mailing columns are never asked for.

const path = require('node:path');
const { getJson, layerRows, newestService, cached } = require('../lib/services.cjs');
const { homeRecord } = require('../lib/one-layer.cjs');
const { isoDate } = require('../lib/addresses.cjs');
const { word } = require('../lib/values.cjs');
const { placeNearby } = require('../lib/address-places.cjs');
const { censusZones, zoneRecords } = require('../lib/zip-zones.cjs');
const { log } = require('../lib/log.cjs');

// A new layer each year: Wyoming_Parcels_for_2026.
const HOST = 'https://services3.arcgis.com/r0iJ85SKZ4zAzz3P/arcgis/rest/services';
// The counties in the Census's order: each one's code is its place times two, minus one.
const COUNTIES = ['Albany', 'Big Horn', 'Campbell', 'Carbon', 'Converse', 'Crook', 'Fremont', 'Goshen', 'Hot Springs', 'Johnson', 'Laramie', 'Lincoln', 'Natrona', 'Niobrara', 'Park', 'Platte', 'Sheridan', 'Sublette', 'Sweetwater', 'Teton', 'Uinta', 'Washakie', 'Weston'];

async function* build({ work, today }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const day = today.toISOString().slice(0, 10);
  const layer = `${(await newestService(HOST, (name) => /^Wyoming_Parcels_for_(\d{4})$/.exec(name)?.[1])).url}/0`;
  const about = await getJson(`${layer}?f=json`, 'The parcel layer\'s description');
  const asOf = isoDate(about.editingInfo?.dataLastEditDate || about.editingInfo?.lastEditDate) || day;
  const byCounty = new Map();
  let total = 0;
  for await (const row of cached(path.join(work, 'wy-parcels', 'parcels.jsonl.gz'), () => layerRows(layer, ['taxyear', 'parcelnb', 'accountno', 'jurisdicti', 'locationad', 'actualvalu', 'landgrossa', 'landgrosss'], { oid: 'FID', centroids: '4326' }))) {
    total += 1;
    const county = String(row.jurisdicti || '').replace(/[^A-Z]/gi, '').toUpperCase();
    if (!byCounty.has(county)) byCounty.set(county, []);
    byCounty.get(county).push(row);
  }
  if (total < 340000 || byCounty.size < 23) throw new Error('Wyoming\'s layer is no longer all there');
  const zones = await censusZones('82', '830', '831');
  for (const [i, short] of COUNTIES.entries()) {
    const [fips, name] = [`56${String(i * 2 + 1).padStart(3, '0')}`, `${short} County`];
    if (only.length && !only.includes(fips)) continue;
    const rows = byCounty.get(short.replace(/ /g, '').toUpperCase()) || [];
    const records = [];
    const middles = new Map();
    const seen = new Set();
    for (const row of rows) {
      const number = word(row.accountno) || word(row.parcelnb);
      if (!number || seen.has(number)) continue;
      seen.add(number);
      // "123 E MAIN ST @ GOLF ESTATES": Teton County ends some with the place's name.
      const made = homeRecord({
        fips, county: name, number, line: String(row.locationad || '').replace(/\s*@.*$/, ''), kind: () => ['property', null], market: row.actualvalu, valueYear: row.taxyear, sqftLot: row.landgrosss, acres: row.landgrossa,
      }, day);
      if (!made) continue;
      records.push(made);
      if (row.centroid) middles.set(made.id, row.centroid);
    }
    log(`${name}: ${records.length} of ${seen.size} accounts have an address`);
    placeNearby(records, ({ id }) => middles.get(id), { work, fips, state: 'WY', name });
    await zoneRecords(records, ({ id }) => middles.get(id), { name, zones });
    yield {
      fips, state: 'WY', name, publisher: 'Wyoming Department of Revenue', dataset: 'statewide parcels', method: 'state', source: 'wy-parcels', title: 'State records', as_of: asOf > day ? day : asOf, stale_after_days: 600, records,
    };
  }
}

module.exports = { build, dictionary: { layer: 'the newest of the state\'s yearly parcel layers', facts: { market_value: 'actualvalu', value_year: 'taxyear', lot_sqft: 'landgrosss', lot_acres: 'landgrossa' } } };
