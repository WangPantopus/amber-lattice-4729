'use strict';
// New Hampshire, all ten counties: the Department of Revenue Administration's parcel mosaic, published by the state's clearinghouse, NH GRANIT, "for estimation/planning
// purposes only", with no limit on use (read December 22, 2026). The towns' assessing records in one table: address, unit and kind of home, a row to a home, and
// each parcel's shape, whose area is its lot. No year built, size, rooms or values. ZIPs come from the Census Bureau's ZIP areas; the town is the city or town that
// assesses it. The table's `name` column isn't explained and is never asked for.

const path = require('node:path');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { homeRecord } = require('../lib/one-layer.cjs');
const { isoDate } = require('../lib/addresses.cjs');
const { word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { censusZones, zoneRecords } = require('../lib/zip-zones.cjs');
const { log } = require('../lib/log.cjs');

// Its page in the clearinghouse, which says when it was last updated; the service doesn't.
const ITEM = 'https://www.arcgis.com/sharing/rest/content/items/46ef5d95fd1848498d8bfb95b1010a34?f=json';
const HOST = 'https://nhgeodata.unh.edu/hosting/rest/services/Hosted/CAD_ParcelMosaic/FeatureServer/';
const COUNTIES = { Belknap: '33001', Carroll: '33003', Cheshire: '33005', Coos: '33007', Grafton: '33009', Hillsborough: '33011', Merrimack: '33013', Rockingham: '33015', Strafford: '33017', Sullivan: '33019' };

// The state's use codes.
const KINDS = {
  11: ['property', 'house'], 12: ['building', 'multi_unit'], 13: ['building', 'apartment'], 14: ['unit', 'condo'], 15: ['building', 'multi_unit'], 17: ['property', 'mobile_home'], 18: ['property', 'mobile_home'],
  19: ['property', null], 20: ['property', null], 22: ['parcel', null], 23: ['parcel', null], 24: ['parcel', null], 25: ['parcel', null], 26: ['parcel', null], 27: ['parcel', null],
};
const WORDS = { 11: 'Single-family home', 12: 'Two to four homes', 13: 'Apartments', 14: 'Condominium', 15: 'Condominium, two to four homes', 17: 'Manufactured home', 18: 'Manufactured home', 19: 'Residential', 20: 'Residential', 22: 'Residential land' };

async function* build({ work, today }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const dir = path.join(work, 'nh-parcels');
  const day = today.toISOString().slice(0, 10);
  const asOf = isoDate((await getJson(ITEM, 'The mosaic\'s page')).modified);
  if (!asOf) throw new Error('The mosaic\'s page no longer says when it was updated');
  const byCounty = new Map();
  const homesOn = new Map();
  for await (const row of cached(path.join(dir, 'homes.jsonl.gz'), () => layerRows(`${HOST}3`, ['u_id', 'displayid', 'parceloid', 'townname', 'countyname', 'sluc', 'sluc_desc', 'streetaddress', 'unit'], { oid: 'objectid' }))) {
    const fips = COUNTIES[row.countyname];
    if (!fips) continue;
    if (!byCounty.has(fips)) byCounty.set(fips, []);
    byCounty.get(fips).push(row);
    if (row.parceloid) homesOn.set(row.parceloid, (homesOn.get(row.parceloid) || 0) + 1);
  }
  const shapes = new Map();
  for await (const row of cached(path.join(dir, 'shapes.jsonl.gz'), () => layerRows(`${HOST}1`, ['parceloid', 'SHAPE__Area'], { oid: 'objectid', centroids: '4326' }))) {
    shapes.set(row.parceloid, shapes.has(row.parceloid) ? { ...shapes.get(row.parceloid), area: null } : { middle: row.centroid, area: row.SHAPE__Area });
  }
  if (byCounty.size !== 10 || shapes.size < 550000) throw new Error('New Hampshire\'s mosaic is no longer all there');
  const zones = await censusZones('03');
  for (const [name, fips] of Object.entries(COUNTIES)) {
    if (only.length && !only.includes(fips)) continue;
    const records = [];
    const middles = new Map();
    const seen = new Set();
    for (const row of byCounty.get(fips)) {
      const id = word(row.u_id);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const shape = shapes.get(row.parceloid);
      const code = Number(row.sluc);
      const [what, home] = KINDS[code] || ['other', null];
      const made = homeRecord({
        fips, county: `${name} County`, number: word(row.displayid) || id, id, line: row.streetaddress, unit: row.unit, city: row.townname, kind: (unit) => (home === 'condo' && !unit ? ['property', 'townhouse'] : [what, home]),
        words: WORDS[code] || (what === 'parcel' ? 'Vacant land' : row.sluc_desc), code: row.sluc,
        // The shapes are drawn in the state plane system, in feet.
        drawnSqft: homesOn.get(row.parceloid) === 1 ? shape?.area : null, shared: home === 'condo',
      }, day);
      if (!made) continue;
      records.push(made);
      if (shape?.middle) middles.set(made.id, shape.middle);
    }
    log(`${name} County: ${records.length} of ${byCounty.get(fips).length} rows have an address`);
    await zoneRecords(records, ({ id }) => middles.get(id), { name: `${name} County`, zones });
    for (const building of condoBuildings(records, { fips, county: `${name} County` })) records.push(building);
    yield {
      fips, state: 'NH', name: `${name} County`, publisher: 'New Hampshire Department of Revenue Administration', dataset: 'statewide parcel mosaic', method: 'state', source: 'nh-parcels', title: 'State records', as_of: asOf > day ? day : asOf, stale_after_days: 800, records,
    };
  }
}

module.exports = { build, dictionary: { layer: [`${HOST}3`, `${HOST}1`], facts: { lot_sqft: 'SHAPE__Area', county_use_code: 'sluc' } } };
