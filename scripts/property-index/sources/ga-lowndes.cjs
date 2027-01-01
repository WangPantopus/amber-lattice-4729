'use strict';
// Lowndes County, Georgia (Valdosta): the Valdosta-Lowndes Regional GIS (VALOR)'s tax parcels on ArcGIS Online, edited every day, with the Assessors' class, year built, heated area,
// fair market value and acres, and its address points for ZIPs. No terms stated on them (read December 22, 2026). No bedrooms, baths or sales. VALOR's older server has more, in a
// layer with columns about people, and is never read. Owner and occupancy columns are never asked for.

const path = require('node:path');
const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { addressPoints } = require('../lib/address-lists.cjs');
const { word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['13185', 'Lowndes County'];
const HOST = 'https://services3.arcgis.com/fYt1jp3hqamxgSvI/arcgis/rest/services/';
const WORDS = { R: 'Residential', A: 'Agricultural', C: 'Commercial', I: 'Industrial', U: 'Utility' };

module.exports = oneLayer({
  fips: FIPS, state: 'GA', name: COUNTY, publisher: 'Valdosta-Lowndes Regional GIS', dataset: 'tax parcels', source: 'ga-lowndes',
  layer: `${HOST}TaxParcel/FeatureServer/0`,
  columns: ['REALKEY', 'PARCEL_NO', 'HOUSE_NO', 'STDIRECT', 'STREET_NAM', 'STTYPE', 'CURR_VAL', 'DIGCLASS', 'TOTALACRES', 'YR_BUILT', 'HEATEDAREA', 'TIMP_VAL'],
  read: { oid: 'FID' },
  least: 38000,
  place: (work) => addressPoints(path.join(work, 'ga-lowndes', 'points.jsonl'), `${HOST}Address_Public/FeatureServer/5`, { columns: ['ADDRESS', 'CITY', 'ZIPCODE'], line: (row) => row.ADDRESS, city: (row) => row.CITY, zip: (row) => row.ZIPCODE }),
  key: (row) => row.PARCEL_NO,
  record: (row, { today }) => {
    const use = word(row.DIGCLASS) || '';
    const built = row.TIMP_VAL > 0;
    const kind = !/^[RAV]$/.test(use) ? ['other', null] : row.HEATEDAREA > 0 || row.TIMP_VAL >= 20000 ? ['property', null] : built ? ['other', null] : ['parcel', null];
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.PARCEL_NO, line: [row.HOUSE_NO, row.STDIRECT, row.STREET_NAM, row.STTYPE].map(word).filter(Boolean).join(' '), kind: () => kind, words: kind[0] === 'parcel' ? 'Vacant land' : WORDS[use], code: WORDS[use] ? use : null,
      year: row.YR_BUILT, sqft: row.HEATEDAREA, market: row.CURR_VAL, building: row.TIMP_VAL, acres: row.TOTALACRES,
    }, today);
  },
  facts: { year_built: 'YR_BUILT', living_sqft: 'HEATEDAREA', market_value: 'CURR_VAL', market_building_value: 'TIMP_VAL', lot_acres: 'TOTALACRES', county_use_code: 'DIGCLASS' },
});
