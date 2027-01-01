'use strict';
// Coconino County, Arizona (Flagstaff, Page): the county GIS office's open parcels, which it publishes with a number and an address and nothing else, and its address points, both edited
// every day. Its disclaimer foresees products made from the data and sets no limit on use (read December 22, 2026). Lots are measured from the parcel map. No use, values,
// year built, size or sales.

const path = require('node:path');
const { oneLayer } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressesByParcel } = require('../lib/address-lists.cjs');

const [FIPS, COUNTY] = ['04005', 'Coconino County'];
const HOST = 'https://services1.arcgis.com/Rlvx5g8pKeK13apH/arcgis/rest/services/';

let addresses = null;
module.exports = oneLayer({
  fips: FIPS, state: 'AZ', name: COUNTY, publisher: COUNTY, dataset: 'parcels and addresses', source: 'az-coconino',
  layer: `${HOST}Coconino_County_Parcels_Open_Data/FeatureServer/0`,
  columns: ['APN', 'SITUS', 'SITUS_CITY', 'SITUS_ZIP'],
  // The state plane system Arizona measures in is in international feet.
  areas: '2223',
  least: 55000,
  before: async (work) => {
    addresses = await addressesByParcel(path.join(work, 'az-coconino', 'addresses.jsonl.gz'), `${HOST}Coconino_County_Addresses/FeatureServer/0`, {
      columns: ['APN', 'CurrentAddress', 'UnitType', 'Suite', 'Unit', 'Post_Comm', 'Post_Code'], parcel: (row) => row.APN, least: 55000,
      address: (row) => ({ line: row.CurrentAddress, unit: row.Suite || row.Unit, city: row.Post_Comm, zip: row.Post_Code }),
    });
  },
  key: (row) => row.APN,
  record: (row, { today }) => {
    const own = [{ line: row.SITUS, city: row.SITUS_CITY, zip: row.SITUS_ZIP }];
    return parcelRecords({ fips: FIPS, county: COUNTY, number: row.APN, kind: () => ['property', null], drawnSqft: row.area }, addresses.get(row.APN) || own, today);
  },
  facts: { lot_sqft: 'its shape' },
});
