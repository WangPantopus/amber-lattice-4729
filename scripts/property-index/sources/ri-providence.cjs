'use strict';
// Providence County, Rhode Island: the cities of Providence and Cranston, from their own assessors' extracts (Rhode Island assesses by city and town). They cover those two cities and
// not the county's others, whose lookups get no record. Address, use, year built, living area, bedrooms, baths, stories, lot, full value and last sale.
//   Providence: the City's parcels with its assessment data for the 2024 roll, on its ArcGIS Online account with no terms stated, and the newest values from its 2026
//     Property Tax Roll, public domain on the City's open data site
//   Cranston: the City GIS's parcels in the state's schema, with its 2026 roll. No terms stated on them; the City calls its parcel data a general reference, not authoritative
// All read December 22, 2026. Owner, mailing and exemption columns are never asked for.

const path = require('node:path');
const { layerRows, socrataRows, cached } = require('../lib/services.cjs');
const { homeRecord } = require('../lib/one-layer.cjs');
const { placeNearby } = require('../lib/address-places.cjs');
const { censusZones, zoneRecords } = require('../lib/zip-zones.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { word } = require('../lib/values.cjs');
const { log } = require('../lib/log.cjs');

const [FIPS, COUNTY] = ['44007', 'Providence County'];
const PROVIDENCE = 'https://services6.arcgis.com/wv9mHoqblhTsnqdG/arcgis/rest/services/Parcels_with_CAMA/FeatureServer/0';
const CRANSTON = 'https://arcgisserver.cranstonri.org/arcgis/rest/services/Parcels/FeatureServer/54';
const FACTS = ['ParcAddress', 'MuniUseCode', 'MuniUseCodeDesc', 'YearBuilt', 'LivingArea', 'NumBathrooms', 'NumHalfBaths', 'NumFloors', 'NumBldgs', 'AreaSF', 'UnitNum'];

// Providence's use codes: 01 a house, 02 two to five homes, 03 apartments, 04 homes with a shop, 13 residential land, 14 business land, 23 a condominium, 24 a business one.
const PROVIDENCE_USES = { '01': ['property', 'house'], '02': ['building', 'multi_unit'], '03': ['building', 'apartment'], '04': ['building', null], 13: ['parcel', null], 14: ['parcel', null], 12: ['parcel', null], 23: ['unit', 'condo'] };
/** Cranston's words for a use: "SINGLE FAM MDL01", "RES CONDO MDL05". */
function cranstonUse(use) {
  if (/^SINGLE /.test(use)) return ['property', 'house'];
  if (/^(?:TWO|THREE|4|5) FAM/.test(use)) return ['building', 'multi_unit'];
  if (/^RES CONDO/.test(use)) return ['unit', 'condo'];
  if (/^APT/.test(use)) return ['building', 'apartment'];
  return /\bLD\b|\bLND\b|\bLAND\b/.test(use) ? ['parcel', null] : ['other', null];
}
const WORDS = { house: 'Single-family home', condo: 'Condominium', townhouse: 'Condominium', multi_unit: 'Two to five homes', apartment: 'Apartments' };
const bare = (text) => String(text ?? '').trim().replace(/^0+/, '');
const lotOf = (...parts) => parts.map(bare).join('|');

async function* build({ work, today }) {
  const dir = path.join(work, 'ri-providence');
  const day = today.toISOString().slice(0, 10);
  const roll = new Map();
  for await (const row of cached(path.join(dir, 'roll.jsonl.gz'), () => socrataRows('data.providenceri.gov', 'p9dd-mw2m', ['plat', 'lot', 'unit', 'land_value', 'bldg_value', 'total_assmt']))) roll.set(lotOf(row.plat, row.lot, row.unit), row);
  if (roll.size < 40000) throw new Error('Providence\'s tax roll is no longer all there');
  const records = [];
  const middles = new Map();
  const seen = new Set();
  const add = (row, said) => {
    if (!said.number || seen.has(said.number)) return;
    seen.add(said.number);
    // Its counts are the parcel's buildings' together.
    const alone = !(Number(row.NumBldgs) > 1);
    const [what, home] = said.use;
    const made = homeRecord({
      fips: FIPS, county: COUNTY, line: row.ParcAddress, unit: row.UnitNum, kind: (unit) => (home === 'condo' && !unit ? ['property', 'townhouse'] : [what, home]), words: WORDS[home] || (what === 'parcel' ? 'Vacant land' : null), shared: home === 'condo', sqftLot: Number(row.AreaSF),
      ...(alone ? { year: Number(row.YearBuilt), sqft: Number(row.LivingArea), stories: Number(row.NumFloors), beds: row.beds, full: Number(row.NumBathrooms), half: Number(row.NumHalfBaths) } : {}), ...said,
    }, day);
    if (!made) return;
    records.push(made);
    if (row.centroid) middles.set(made.id, row.centroid);
  };
  for await (const row of cached(path.join(dir, 'providence.jsonl.gz'), () => layerRows(PROVIDENCE, ['PlatNum', 'LotNum', 'NumBedRooms', 'ZIP_POSTAL', 'SalePrice', 'SaleDate', ...FACTS], { centroids: '4326' }))) {
    if (!word(row.PlatNum)) continue;
    const lot = lotOf(row.PlatNum, row.LotNum, row.UnitNum);
    const value = roll.get(lot) || {};
    add({ ...row, beds: Number(row.NumBedRooms) }, {
      number: `PVD ${[row.PlatNum, row.LotNum, row.UnitNum].map(bare).filter(Boolean).join('-')}`, city: 'PROVIDENCE', zip: row.ZIP_POSTAL, use: PROVIDENCE_USES[String(row.MuniUseCode || '').trim()] || ['other', null], code: row.MuniUseCode,
      market: Number(value.total_assmt), land: Number(value.land_value), building: Number(value.bldg_value), sale: { price: row.SalePrice, date: row.SaleDate },
    });
  }
  const providence = records.length;
  const own = (row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name.replace('CAMAExtract_', ''), value]));
  for await (const line of cached(path.join(dir, 'cranston.jsonl.gz'), () => layerRows(CRANSTON, ['PropID', 'NumBedrooms', 'AssessedValueTotal', 'AssessedValueLand', 'LastSalePrice', 'LastSaleDate', ...FACTS].map((name) => `CAMAExtract_${name}`), { where: 'Parcels_FeaType = \'PARCEL\'', centroids: '4326' }))) {
    const row = own(line);
    const use = String(row.MuniUseCodeDesc || '').trim();
    add({ ...row, beds: row.NumBedrooms }, {
      number: word(row.PropID) && `CRN ${word(row.PropID)}`, city: 'CRANSTON', use: cranstonUse(use), code: row.MuniUseCode, market: row.AssessedValueTotal, land: row.AssessedValueLand, building: row.AssessedValueTotal - row.AssessedValueLand, sale: { price: row.LastSalePrice, date: row.LastSaleDate },
    });
  }
  log(`${COUNTY}: ${providence} parcels in Providence and ${records.length - providence} in Cranston have an address`);
  if (providence < 40000 || records.length - providence < 24000) throw new Error('A city\'s parcels are no longer all there');
  const pointOf = ({ id }) => middles.get(id);
  placeNearby(records, pointOf, { work, fips: FIPS, state: 'RI', name: COUNTY });
  await zoneRecords(records, pointOf, { name: COUNTY, zones: await censusZones('028', '029') });
  for (const building of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(building);
  yield {
    fips: FIPS, state: 'RI', name: COUNTY, publisher: 'City of Providence and City of Cranston', dataset: 'parcels with assessment data', method: 'county', source: 'ri-providence', as_of: day, stale_after_days: 600, records,
  };
}

module.exports = {
  build,
  dictionary: {
    layer: [PROVIDENCE, CRANSTON],
    facts: {
      year_built: 'YearBuilt', living_sqft: 'LivingArea', gross_sqft: 'LivingArea', stories: 'NumFloors', bedrooms: ['NumBedRooms', 'NumBedrooms'], full_baths: 'NumBathrooms', half_baths: 'NumHalfBaths', lot_sqft: 'AreaSF', market_value: ['total_assmt', 'AssessedValueTotal'],
      market_land_value: ['land_value', 'AssessedValueLand'], market_building_value: 'bldg_value', county_use_code: 'MuniUseCode', sale_price: ['SalePrice', 'LastSalePrice'], sale_date: ['SaleDate', 'LastSaleDate'],
    },
  },
};
