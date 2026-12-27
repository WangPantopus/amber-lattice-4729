'use strict';
// Orange County, North Carolina (Chapel Hill, Carrboro, Hillsborough): the county's own parcels and address points, the layers behind its public map, refreshed every day. No terms
// are stated on them or on the county's GIS download and legal notice pages (read December 22, 2026). Address, unit, what stands at each address, year built, size, the county's
// appraised values, lot and the last sale, whose price is worked out from the state's tax stamps. No bedrooms or baths. NC OneMap's file of these parcels gives them no addresses.
// The owner's columns, and the street, city and ZIP beside them, which are where the owner gets mail, are never asked for.

const path = require('node:path');
const { oneLayer } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressesByParcel } = require('../lib/address-lists.cjs');
const { positive, word } = require('../lib/values.cjs');

const LAYERS = 'https://services5.arcgis.com/VIBXA0MYUeufZ3XC/arcgis/rest/services/WebIdentifyServiceAnalysis/FeatureServer';

// The county's words for what stands at an address (the planners' Land-Based Classification Standards), as a kind of home and as people say it.
const HOMES = {
  'Res-Single Family': ['house', 'Single-family home'], 'Res-Townhouse': ['townhouse', 'Townhouse'], Condominium: ['condo', 'Condominium'], 'Res-MH-SW': ['mobile_home', 'Manufactured home'], 'Res-MH-DW-TW': ['mobile_home', 'Manufactured home'],
  'Res-Duplex': ['multi_unit', 'Duplex'], 'Multifamily Structure': ['apartment', 'Apartments'], 'Res-Single Apartment': [null, 'Apartment'], 'Res-RV': [null, null], 'Mobile Home Temp': ['mobile_home', 'Manufactured home'],
};
// Addresses of things nobody lives or works in: a well, a pole, a barn, a parking lot.
const THINGS = /^(?:Utility|Well$|Cable|Telephone|Communication Tower|Sign|Electric|Automobile Parking|Park$|Cemetery|Res-Accessory|Transportation-related|Sewer|Farm-related)/;

function kindOf(use, { shared, worth }, unit) {
  if (use === 'No Structure') return [worth >= 20000 ? 'property' : 'parcel', null];
  const [home] = HOMES[use] || [];
  if (use === 'Condominium' || (shared && HOMES[use])) return unit ? ['unit', 'condo'] : ['property', use === 'Condominium' ? null : home];
  if (home === 'apartment') return ['building', 'apartment'];
  // One side of a duplex on a lot of its own.
  if (home === 'multi_unit') return unit ? ['property', null] : ['building', 'multi_unit'];
  if (HOMES[use]) return ['property', home];
  return [use ? 'other' : 'property', null];
}

let addresses = null;
module.exports = oneLayer({
  fips: '37135', state: 'NC', name: 'Orange County', publisher: 'Orange County', dataset: 'parcels and address points', source: 'nc-orange',
  layer: `${LAYERS}/10`,
  columns: ['PIN', 'UOM', 'SIZE_', 'CALC_ACRES', 'LANDVALUE', 'BLDGVALUE', 'BLDGCNT', 'VALUATION', 'DATESOLD', 'STAMPVALUE', 'YEARBUILT', 'SQFT', 'Shape__Area'],
  read: { where: 'PINSTATUS=\'ACTIVE\'' },
  least: 45000,
  before: async (work) => {
    addresses = await addressesByParcel(path.join(work, 'nc-orange', 'addresses.jsonl.gz'), `${LAYERS}/20`, {
      columns: ['PIN', 'HouseNum', 'HouseNumExt', 'DirPrefix', 'Name', 'Type', 'DirSuffix', 'UnitNum', 'Post_Code', 'Post_Comm', 'LBCSDesc', 'PrimaryFlag'], read: { where: 'Status=101' }, parcel: (row) => row.PIN, least: 45000,
      address: (row) => (THINGS.test(row.LBCSDesc || '') || !positive(row.HouseNum) ? null : {
        line: [`${row.HouseNum}${/^[A-Z]$/i.test(word(row.HouseNumExt) || '') ? word(row.HouseNumExt) : ''}`, word(row.HouseNumExt) === '1/2' ? '1/2' : '', row.DirPrefix, row.Name, row.Type, row.DirSuffix].map(word).filter(Boolean).join(' '),
        unit: word(row.UnitNum) || '', city: word(row.Post_Comm) || '', zip: row.Post_Code, use: word(row.LBCSDesc) || '', first: row.PrimaryFlag === 'YES',
      }),
    });
  },
  key: (row) => row.PIN,
  record: (row, { today, pieces }) => {
    const here = addresses.get(String(row.PIN).trim()) || [];
    if (!here.length) return null;
    // The county marks one address of each parcel as its first. What it says of the parcel is of the home there, where the parcel has one building.
    const main = here.find(({ first }) => first) || here[0];
    const others = here.filter(({ line }) => line !== main.line);
    const shared = row.UOM === 'L';
    const worth = positive(row.BLDGVALUE);
    const alone = !(row.BLDGCNT > 1);
    const said = {
      fips: '37135', county: 'Orange County', number: row.PIN, shared, words: HOMES[main.use]?.[1] || (main.use === 'No Structure' && !(worth >= 20000) ? 'Vacant land' : null), kind: (unit) => kindOf(main.use, { shared, worth }, unit),
      year: alone ? row.YEARBUILT : null, sqft: alone ? row.SQFT : null, market: row.VALUATION, land: row.LANDVALUE, building: row.BLDGVALUE,
      acres: row.UOM === 'A' ? row.SIZE_ : null, drawnAcres: pieces === 1 ? row.CALC_ACRES : null, drawnSqft: pieces === 1 && !positive(row.CALC_ACRES) ? row.Shape__Area : null,
      sale: { price: row.STAMPVALUE, date: row.DATESOLD },
    };
    const records = parcelRecords(said, here.filter(({ line }) => line === main.line), today);
    for (const line of new Set(others.map((address) => address.line))) {
      const there = others.filter((address) => address.line === line);
      records.push(...parcelRecords({ ...said, id: `${row.PIN}-${line.replace(/[^A-Z0-9]+/gi, '-')}`, words: HOMES[there[0].use]?.[1], kind: (unit) => kindOf(there[0].use, { shared, worth: 0 }, unit), shared: true, year: null, sqft: null, market: undefined, sale: null, acres: null, drawnAcres: null, drawnSqft: null }, there, today));
    }
    return records;
  },
  facts: { year_built: 'YEARBUILT', living_sqft: 'SQFT', market_value: 'VALUATION', market_land_value: 'LANDVALUE', market_building_value: 'BLDGVALUE', lot_acres: ['SIZE_', 'CALC_ACRES'], lot_sqft: 'Shape__Area', land_use: 'LBCSDesc', sale_price: 'STAMPVALUE', sale_date: 'DATESOLD' },
});
