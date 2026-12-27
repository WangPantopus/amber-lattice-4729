'use strict';
// Fairbanks North Star Borough, Alaska (Fairbanks, North Pole): the borough's tax parcels with its Assessing Department's 2026 values and use, and its street addresses, both edited daily,
// for information and not as legal documentation, with no limit on use (read December 22, 2026). Alaska assesses at full market value. No year built, size,
// bedrooms or sales. ZIPs come from the Census Bureau's ZIP areas. Owner and mailing columns are never asked for, nor is a parcel's tax status.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { oneLayer } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const [FIPS, COUNTY] = ['02090', 'Fairbanks North Star Borough'];
const HOST = 'https://services.arcgis.com/f4rR7WnIfGBdVYFd/arcgis/rest/services/';
// Land with no account of its own.
const NO_ACCOUNT = 9999999;

const addresses = new Map();
async function readAddresses(work) {
  addresses.clear();
  for await (const row of cached(path.join(work, 'ak-fairbanks', 'addresses.jsonl.gz'), () => layerRows(`${HOST}FNSB_Addresses/FeatureServer/123`, ['PAN', 'FULL_ADDRESS', 'SUB_ADD_ID']))) {
    if (!addresses.has(row.PAN)) addresses.set(row.PAN, []);
    addresses.get(row.PAN).push({ line: row.FULL_ADDRESS, unit: row.SUB_ADD_ID });
  }
  if (addresses.size < 28000) throw new Error('Fairbanks\'s address list is no longer all there');
}

function kindOf(use, built, unit) {
  if (use === 'Mobile Home') return ['property', 'mobile_home'];
  if (/^(?:Multi-Family|LIHTC)/.test(use)) return ['building', 'multi_unit'];
  if (use === 'Resi-Condo') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/^(?:Residential|Recreational|A Planned Community Unit)$/.test(use)) return built ? ['property', null] : ['parcel', null];
  return use === 'Vacant Land' ? ['parcel', null] : ['other', null];
}

module.exports = oneLayer({
  fips: FIPS, state: 'AK', name: COUNTY, publisher: COUNTY, dataset: 'tax parcels and addresses', source: 'ak-fairbanks',
  layer: `${HOST}Tax_Parcels/FeatureServer/0`,
  columns: ['PAN', 'LRM_GEOM_DOC_AREA', 'LRM_GEOM_DOC_UNITS', 'Tax_Year', 'Land_Value', 'Improvements', 'Total_Value', 'Assessing_Primary_Use'],
  // Alaska's third state plane zone, in feet, as Esri numbers it.
  areas: '102633',
  before: readAddresses,
  zones: () => censusZones('997'),
  least: 28000,
  key: (row) => (row.PAN === NO_ACCOUNT ? null : row.PAN),
  record: (row, { today }) => {
    const use = String(row.Assessing_Primary_Use || '').trim();
    const [recorded, units] = [row.LRM_GEOM_DOC_AREA, String(row.LRM_GEOM_DOC_UNITS || '').toLowerCase()];
    return parcelRecords({
      fips: FIPS, county: COUNTY, number: row.PAN, kind: (unit) => kindOf(use, row.Improvements > 0, unit), words: /Exempt|Assembled|None|LIHTC/.test(use) ? null : use.replace('Resi-Condo', 'Condominium'),
      market: row.Total_Value, land: row.Land_Value, building: row.Improvements, valueYear: row.Tax_Year, acres: units === 'acres' ? recorded : null, sqftLot: /^sq ?ft$/.test(units) ? recorded : null, drawnSqft: row.area,
    }, addresses.get(row.PAN) || [], today);
  },
  facts: { market_value: 'Total_Value', market_land_value: 'Land_Value', market_building_value: 'Improvements', value_year: 'Tax_Year', lot_acres: 'LRM_GEOM_DOC_AREA' },
});
