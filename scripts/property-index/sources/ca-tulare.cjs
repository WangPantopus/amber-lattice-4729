'use strict';
// Tulare County, California (Visalia, Porterville, Tulare): the county GIS office's parcels, refreshed every week, with each one's use and acres, and its list of addresses by
// parcel number (March 2025), with ZIPs. Neither limits use; the county asks that legal questions go to the source (read December 22, 2026). Since 2022 it publishes parcels
// "without ownership or assessed values", so no values, year built, size, bedrooms or sales.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { oneLayer } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['06107', 'Tulare County'];
const HOST = 'https://services2.arcgis.com/bYBANhmQGwSSLC0l/arcgis/rest/services/';

const addresses = new Map();
async function readAddresses(work) {
  addresses.clear();
  for await (const row of cached(path.join(work, 'ca-tulare', 'addresses.jsonl.gz'), () => layerRows(`${HOST}t07_Addresses/FeatureServer/0`, ['APN_Dash', 'o_Address', 'o_City', 'o_ZIP5']))) {
    if (!row.APN_Dash) continue;
    if (!addresses.has(row.APN_Dash)) addresses.set(row.APN_Dash, []);
    addresses.get(row.APN_Dash).push({ line: row.o_Address, city: row.o_City, zip: row.o_ZIP5 });
  }
  if (addresses.size < 120000) throw new Error('Tulare\'s address list is no longer all there');
}

/** The county's words for a use: "SINGLE FAMILY RESIDENTIAL (RES)". */
function kindOf(use, unit) {
  if (/VACANT|\(VAC/.test(use)) return ['parcel', null];
  if (/CONDO/.test(use)) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/M\/H|MOBILE ?HOME(?! PARK)|MANUFACTURED/.test(use)) return ['property', 'mobile_home'];
  if (/DUPLEX|TRIPLEX|FOURPLEX|QUAD|\b[234] UNITS/.test(use)) return ['building', 'multi_unit'];
  if (/APART|MULTI/.test(use)) return ['building', 'apartment'];
  if (/^SINGLE FAMILY|ESTATE HOME|RECREATIONAL HOME/.test(use)) return ['property', 'house'];
  return /\(RES\)/.test(use) ? ['property', null] : ['other', null];
}

module.exports = oneLayer({
  fips: FIPS, state: 'CA', name: COUNTY, publisher: COUNTY, dataset: 'parcels and addresses', source: 'ca-tulare',
  layer: `${HOST}Parcels_(Public_View)/FeatureServer/0`,
  columns: ['APNFormatted', 'UseCode', 'UseCodeDescription', 'AcresAssessor', 'AcresGIS'],
  read: { pageSize: 1000 },
  before: readAddresses,
  least: 115000,
  key: (row) => row.APNFormatted,
  record: (row, { today, pieces }) => {
    const use = String(row.UseCodeDescription || '').toUpperCase();
    return parcelRecords({
      fips: FIPS, county: COUNTY, number: row.APNFormatted, kind: (unit) => kindOf(use, unit), words: word(row.UseCodeDescription)?.replace(/\s*\([A-Z/]+\)$/, ''), code: row.UseCode, acres: row.AcresAssessor, drawnAcres: pieces === 1 ? row.AcresGIS : null, shared: /CONDO/.test(use),
    }, addresses.get(row.APNFormatted) || [], today);
  },
  facts: { lot_acres: ['AcresAssessor', 'AcresGIS'], county_use_code: 'UseCode' },
});
