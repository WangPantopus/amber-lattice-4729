'use strict';
// Fresno County, California (Fresno, Clovis): the county GIS office's regional address list, CC0, with the parcel each address is on, and its regional parcels, no terms stated, for
// each lot, measured from the parcel map (read December 22, 2026). A few addresses say what kind of home they are. No values, year built, size, bedrooms or sales: the Assessor posts
// its roll as a free PDF, and sells the rest.

const path = require('node:path');
const { oneLayer } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressesByParcel } = require('../lib/address-lists.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['06019', 'Fresno County'];
const HOST = 'https://services3.arcgis.com/ibgDyuD2DLBge82s/arcgis/rest/services/';

const kindOf = (use) => {
  if (/Mobile/i.test(use || '')) return ['property', 'mobile_home'];
  if (/^Single Family/i.test(use || '')) return ['property', 'house'];
  if (/^Multiple Family/i.test(use || '')) return ['building', 'multi_unit'];
  return !use || /RESIDENTIAL|CABIN|Accessory/.test(use) ? ['property', null] : ['other', null];
};
const WORDS = { mobile_home: 'Manufactured home', house: 'Single-family home' };

let addresses = null;
module.exports = oneLayer({
  fips: FIPS, state: 'CA', name: COUNTY, publisher: 'County of Fresno', dataset: 'regional addresses and parcels', source: 'ca-fresno',
  layer: `${HOST}REGIONAL_PARCELS_VW/FeatureServer/11`,
  columns: ['APN'],
  areas: '2228',
  least: 230000,
  before: async (work) => {
    addresses = await addressesByParcel(path.join(work, 'ca-fresno', 'addresses.jsonl.gz'), `${HOST}REGIONAL_ADDRESS_VW/FeatureServer/1`, {
      columns: ['ADDRESS_NUMBER', 'ADDRESS_FRACTION', 'STREET_DIRECTION', 'STREET_NAME', 'STREET_TYPE', 'STREET_POST_DIRECTION', 'ADDRESS_UNIT', 'ADDRESS_ZIP5', 'ADDRESS_ZIPCITY', 'ADDRESS_STATUS', 'ADDRESS_USE', 'ADDRESS_PARCEL_LAYER'], parcel: (row) => row.ADDRESS_PARCEL_LAYER, least: 220000,
      address: (row) => (/NOT ACTIVE/i.test(row.ADDRESS_STATUS || '') ? null : {
        line: [row.ADDRESS_NUMBER, row.ADDRESS_FRACTION, row.STREET_DIRECTION, row.STREET_NAME, row.STREET_TYPE, row.STREET_POST_DIRECTION].map(word).filter(Boolean).join(' '), unit: row.ADDRESS_UNIT, city: row.ADDRESS_ZIPCITY, zip: row.ADDRESS_ZIP5, use: word(row.ADDRESS_USE),
      }),
    });
  },
  zones: () => censusZones('936', '937', '932'),
  key: (row) => row.APN,
  record: (row, { today }) => {
    const here = addresses.get(String(row.APN).trim());
    if (!here) return null;
    const use = here.find((address) => address.use)?.use;
    const kind = kindOf(use);
    return parcelRecords({ fips: FIPS, county: COUNTY, number: row.APN, kind: () => kind, words: WORDS[kind[1]], drawnSqft: row.area }, here, today);
  },
  facts: { lot_sqft: 'its shape' },
});
