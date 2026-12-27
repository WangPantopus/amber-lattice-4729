'use strict';
// Comanche County, Oklahoma (Lawton, Fort Sill): the County Assessor's records as the City of Lawton shares them on its public map account, the whole county and not
// only the city, with no terms stated (read December 22, 2026). Address, class, kind, year built, size, bedrooms, baths and, in the country, a lot in acres. Every
// other lot is measured from the city's map of the county's parcels, and says so. The newest homes in it were built in early 2024, so what it says is dated March 31, 2024, whatever day the city last touched the layer; its values are left out, since they'd
// be that old and it gives land's alone. ZIPs and towns come from the address registry. Owner and mailing columns are in the table and never asked for.

const path = require('node:path');
const { layerAreas, cached } = require('../lib/services.cjs');
const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['40031', 'Comanche County'];
const AS_OF = '2024-03-31';
const HOST = 'https://services2.arcgis.com/baoUryRiOxhCY0yb/arcgis/rest/services/ENERGOV_SERVICE/FeatureServer/';

const DWELLINGS = {
  'Single Family Residence': ['property', 'house'], 'Modular Home': ['property', 'house'], 'Recreational Dwelling': ['property', 'house'], 'Mobile Home': ['property', 'mobile_home'],
  'Townhouse, End Unit': ['property', 'townhouse'], 'Townhouse , Inside Unit': ['property', 'townhouse'], Duplex: ['building', 'multi_unit'], 'Low Rise Multi-Family': ['building', 'apartment'],
};
// "000123 S MAIN ST": the Assessor pads a number to six places.
const unpadded = (line) => String(line || '').trim().replace(/^0+(?=[1-9])/, '');
const WORDS = { house: 'Single-family home', mobile_home: 'Manufactured home', townhouse: 'Townhouse', multi_unit: 'Duplex', apartment: 'Apartments' };

/** Each parcel's area by the number the Assessor's table gives it, in the state plane system's feet: none for one drawn in several shapes. */
const drawn = new Map();
async function readAreas(work) {
  drawn.clear();
  for await (const { CAMAKey: id, area } of cached(path.join(work, 'ok-comanche', 'areas.jsonl.gz'), () => layerAreas(`${HOST}3`, '2268', { fields: ['CAMAKey'] }))) drawn.set(String(id), drawn.has(String(id)) ? null : area);
}

module.exports = oneLayer({
  fips: FIPS, state: 'OK', name: COUNTY, publisher: 'Comanche County Assessor and the City of Lawton', dataset: 'assessor data', source: 'ok-comanche',
  layer: `${HOST}14`,
  columns: ['Asmnt_Parcel_Account', 'PARCEL_ACCT_ID', 'Situs', 'PropClassDesc', 'Asmnt_Parcel_LotSize', 'LotSizeType', 'TypeDesc', 'BaseArea', 'Bedrooms', 'Bathrooms', 'HalfBaths', 'YearBuilt', 'Latitude', 'Longitude'],
  asOf: () => AS_OF,
  // A home's year, size and rooms don't age, and nothing newer is open.
  stale_after_days: 1500,
  least: 40000,
  place: true,
  before: readAreas,
  // The table has no shapes, but says where each parcel is.
  pointOf: (row) => (row.Latitude > 30 && row.Longitude < -90 ? [row.Longitude, row.Latitude] : null),
  key: (row) => row.Asmnt_Parcel_Account,
  record: (row, { today, pieces }) => {
    const about = String(row.PropClassDesc || '').toUpperCase();
    const homely = /RESIDENTIAL|MOBILE HOME|AGRICULTURAL|\bAG\b/.test(about);
    const kind = DWELLINGS[row.TypeDesc] || (homely ? ['parcel', null] : ['other', null]);
    // Several rows are several buildings: whose figures are the home's isn't said.
    const alone = pieces === 1;
    const [full, half] = [row.Bathrooms, row.HalfBaths];
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.Asmnt_Parcel_Account, line: unpadded(row.Situs), kind: () => kind, words: WORDS[kind[1]] || (kind[0] === 'parcel' ? 'Vacant land' : null),
      ...(alone ? { year: row.YearBuilt, sqft: row.BaseArea, beds: Number.isInteger(row.Bedrooms) ? row.Bedrooms : null, ...(Number.isInteger(full) ? { full, half } : { baths: full }) } : {}),
      acres: row.LotSizeType === 'Acres' ? row.Asmnt_Parcel_LotSize : null, drawnSqft: drawn.get(String(row.PARCEL_ACCT_ID)),
    }, today);
  },
  facts: { year_built: 'YearBuilt', living_sqft: 'BaseArea', gross_sqft: 'BaseArea', bedrooms: 'Bedrooms', full_baths: 'Bathrooms', half_baths: 'HalfBaths', lot_acres: 'Asmnt_Parcel_LotSize' },
});
