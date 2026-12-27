'use strict';
// Monterey County, California (Salinas, Monterey): tables of the county's tax system on its public map server, updated every weekday: each parcel's address, its
// buildings (kind, year, size, bedrooms, baths) and the roll's land and building values (Proposition 13's). The tables state no terms; the county's
// GIS disclaimer says as is and at the user's own risk, with no limit on use (read December 22, 2026). The Assessor also sells attribute files by
// subscription. Most addresses have no ZIP, so it comes from the county's own address points. The table's taxability and exemption columns, which can
// say who is excused a tax, are never asked for.

const path = require('node:path');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { layerRows, layerAreas, layerMiddles, cached } = require('../lib/services.cjs');
const { cachedLayer } = require('../lib/tables.cjs');
const { zipCode } = require('../lib/addresses.cjs');
const { homeRecord } = require('../lib/one-layer.cjs');
const { positive, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { placeRecords } = require('../lib/address-places.cjs');
const { log } = require('../lib/log.cjs');

const [FIPS, COUNTY] = ['06053', 'Monterey County'];
const TABLES = 'https://maps.co.monterey.ca.us/server/rest/services/Land_Records/';
const POINTS = 'https://maps.co.monterey.ca.us/server/rest/services/Locations/Addresses/FeatureServer/0';
const SHAPES = 'https://services2.arcgis.com/nOGTdfb4kF4dZljH/arcgis/rest/services/Parcels/FeatureServer/0';
const BUILDING_COLUMNS = ['ASMTNUM', 'YEAR_BUILT', 'EFF_YEAR', 'BLDG_SQFT', 'NUM_BDRM', 'NUM_BATH_F', 'NUM_BATH_H', 'LAND_SQFT', 'ACRES', 'BLDNG_TYPE', 'LAND_USE'];

// The county's own words for a building. Those of a single-family lot (1C) and of a condominium (2G) are often left unnamed.
function kindOf(type, use, bedrooms) {
  if (type === 'Single Family Residence' || (!type && /^1C/.test(use))) return ['property', 'house'];
  if (type === 'Condo SFR' || (!type && /^2G/.test(use))) return ['unit', 'condo'];
  if (type === 'Mobile Home SFR' || type === 'MH') return ['property', 'mobile_home'];
  if (/^(?:Duplex|Triplex|Fourplex)$/.test(type)) return ['building', 'multi_unit'];
  if (/^Multi-Res/.test(type)) return ['building', 'apartment'];
  // Any other building with bedrooms is a home whose kind isn't said.
  return bedrooms > 0 ? ['property', null] : ['other', null];
}
const WORDS = { house: 'Single-family home', condo: 'Condominium', townhouse: 'Condominium', mobile_home: 'Manufactured home', multi_unit: 'Two to four homes', apartment: 'Apartments' };

async function* build({ work, today }) {
  const dir = path.join(work, 'ca-monterey');
  const table = (file, name, columns) => cached(path.join(dir, `${file}.jsonl.gz`), () => layerRows(`${TABLES}${name}/MapServer/1`, columns));
  const day = today.toISOString().slice(0, 10);
  const buildings = new Map();
  for await (const row of table('buildings', 'PARCEL_PHYS_CHARS', BUILDING_COLUMNS)) {
    if (!buildings.has(row.ASMTNUM)) buildings.set(row.ASMTNUM, []);
    buildings.get(row.ASMTNUM).push(row);
  }
  const values = new Map();
  for await (const row of table('values', 'PARCEL_ASSESSMENT', ['ASMTNUM', 'LAND_VAL', 'STRUCT_VALUE', 'MFG_HOME_VAL'])) values.set(row.ASMTNUM, row);
  // Where the tables state no lot, it's measured from the county's parcel map (state plane feet), for a parcel drawn in one shape.
  const drawn = new Map();
  for await (const { APN, area } of cached(path.join(dir, 'areas.jsonl.gz'), () => layerAreas(SHAPES, '2228', { fields: ['APN'] }))) drawn.set(APN, drawn.has(APN) ? null : area);
  const records = new Map();
  let total = 0;
  for await (const row of table('addresses', 'PARCEL_SITUS_ADDRESS', ['APN', 'ASMTNUM', 'SITUS_ST_NUM', 'SITUS_ST_DIRX', 'STREET', 'SITUS_ST_TYPE', 'SITUS_APT', 'SITUS_CITY', 'SITUS_ZIP'])) {
    total += 1;
    if (records.has(row.ASMTNUM)) continue;
    const here = (buildings.get(row.ASMTNUM) || []).map((building) => ({ ...building, kind: kindOf(word(building.BLDNG_TYPE) || '', word(building.LAND_USE) || '', building.NUM_BDRM) }));
    const named = here.filter(({ kind }) => kind[1]);
    const homes = named.length ? named : here.filter(({ kind }) => kind[0] === 'property');
    // Where a parcel has several homes, which one the address means isn't said.
    const [home] = homes.length === 1 ? homes : [];
    const value = values.get(row.ASMTNUM) || {};
    const [land, building] = [positive(value.LAND_VAL), (positive(value.STRUCT_VALUE) || 0) + (positive(value.MFG_HOME_VAL) || 0) || null];
    // One account in six with a building value has no row in the table of buildings: a manufactured home has a value of its own, and what the others are isn't said.
    const unlisted = positive(value.MFG_HOME_VAL) ? ['property', 'mobile_home'] : [building ? 'property' : 'parcel', null];
    const kind = homes[0]?.kind || (here.length ? ['other', null] : unlisted);
    const made = homeRecord({
      fips: FIPS, county: COUNTY, number: row.ASMTNUM, line: [row.SITUS_ST_NUM, row.SITUS_ST_DIRX, row.STREET, row.SITUS_ST_TYPE].map(word).filter(Boolean).join(' '), unit: row.SITUS_APT, city: row.SITUS_CITY, zip: row.SITUS_ZIP,
      kind: (unit) => (kind[1] === 'condo' && !unit ? ['property', 'townhouse'] : unit && kind[0] === 'property' && !kind[1] ? ['unit', null] : kind), words: WORDS[kind[1]] || (kind[0] === 'parcel' ? 'Vacant land' : null), code: here[0]?.LAND_USE,
      year: home?.YEAR_BUILT, effective: home?.EFF_YEAR, sqft: home?.BLDG_SQFT, beds: home?.NUM_BDRM, full: home?.NUM_BATH_F, half: home?.NUM_BATH_H,
      assessed: (land || 0) + (building || 0), land, building, acres: here[0]?.ACRES, sqftLot: here[0]?.LAND_SQFT, drawnSqft: drawn.get(row.APN), shared: kind[1] === 'condo',
    }, day);
    if (made) records.set(row.ASMTNUM, { made, apn: row.APN });
  }
  log(`${COUNTY}: ${records.size} of ${total} rows have an address; ${buildings.size} accounts have a building`);
  if (records.size < 110000 || buildings.size < 80000) throw new Error('Monterey\'s tables no longer hold its homes');
  const listed = [];
  for await (const row of cachedLayer(path.join(dir, 'points.jsonl'), POINTS, ['ADDRESS_FULL', 'CITY', 'ZIP'], { points: true })) {
    const address = parse(row.ADDRESS_FULL || '');
    if (address?.name && zipCode(row.ZIP) && Number.isFinite(row._lng) && Number.isFinite(row._lat)) listed.push({ ...address, zip: zipCode(row.ZIP), city: word(row.CITY)?.toUpperCase(), x: row._lng, y: row._lat });
  }
  const middles = await layerMiddles(SHAPES, 'APN');
  const apns = new Map([...records.values()].map(({ made, apn }) => [made.id, apn]));
  const list = [...records.values()].map(({ made }) => made);
  for (const building of condoBuildings(list, { fips: FIPS, county: COUNTY })) list.push(building);
  placeRecords(list, ({ id }) => middles.get(apns.get(id)), { work, fips: FIPS, state: 'CA', name: COUNTY, listed });
  yield { fips: FIPS, state: 'CA', name: COUNTY, publisher: COUNTY, dataset: 'parcel tables of the tax system', method: 'county', source: 'ca-monterey', as_of: day, stale_after_days: 450, records: list };
}

module.exports = {
  build,
  dictionary: {
    layer: `${TABLES}PARCEL_PHYS_CHARS/MapServer/1`,
    facts: { year_built: 'YEAR_BUILT', effective_year_built: 'EFF_YEAR', living_sqft: 'BLDG_SQFT', gross_sqft: 'BLDG_SQFT', bedrooms: 'NUM_BDRM', bathrooms: ['NUM_BATH_F', 'NUM_BATH_H'], lot_acres: 'ACRES', lot_sqft: 'LAND_SQFT', assessed_value: ['LAND_VAL', 'STRUCT_VALUE', 'MFG_HOME_VAL'], assessed_land_value: 'LAND_VAL', assessed_building_value: 'STRUCT_VALUE', county_use_code: 'LAND_USE' },
  },
};
