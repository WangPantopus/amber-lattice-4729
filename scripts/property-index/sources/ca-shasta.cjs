'use strict';
// Shasta County, California (Redding, Anderson): the county's open data parcels with their addresses, published every week, and its address points with ZIPs. No terms stated on them; the
// county calls its maps "a public resource of general information for use 'as is'" and asks to be named as the source (read December 22, 2026). Lots are measured from the
// parcel map. No use, values, year built, size or sales. A third layer beside them carries the assessed owner and is never read.

const path = require('node:path');
const { oneLayer } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressesByParcel } = require('../lib/address-lists.cjs');

const [FIPS, COUNTY] = ['06089', 'Shasta County'];
const HOST = 'https://gis.shastacounty.gov/arcgis/rest/services/OpenData/';

let addresses = null;
module.exports = oneLayer({
  fips: FIPS, state: 'CA', name: COUNTY, publisher: 'County of Shasta GIS', dataset: 'parcels and address points', source: 'ca-shasta',
  layer: `${HOST}ParcelSitusAddress/FeatureServer/0`,
  columns: ['ASMT', 'Situs_Address'],
  areas: '2225',
  least: 65000,
  before: async (work) => {
    addresses = await addressesByParcel(path.join(work, 'ca-shasta', 'addresses.jsonl.gz'), `${HOST}Address_Points/MapServer/1`, {
      columns: ['APN', 'AddressLabel', 'SpaceApt', 'City', 'StreetZIP'], parcel: (row) => row.APN, least: 55000, read: { pageSize: 1000 },
      address: (row) => ({ line: row.AddressLabel, unit: row.SpaceApt, city: row.City, zip: row.StreetZIP }),
    });
  },
  key: (row) => row.ASMT,
  record: (row, { today }) => {
    // "123 MAIN ST, REDDING CA 96001"
    const [, line, city, zip] = /^(.*?),\s*(.*?)\s+CA\b\s*(\d{5})?/.exec(row.Situs_Address || '') || [];
    return parcelRecords({ fips: FIPS, county: COUNTY, number: row.ASMT, kind: () => ['property', null], drawnSqft: row.area }, addresses.get(row.ASMT) || [{ line, city, zip }], today);
  },
  facts: { lot_sqft: 'its shape' },
});
