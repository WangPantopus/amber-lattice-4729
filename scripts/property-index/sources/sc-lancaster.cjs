'use strict';
// Lancaster County, South Carolina (Lancaster, Indian Land): the county GIS office's parcels, refreshed every day, with address, acres and last sale; its address points, each read onto the
// parcel it stands on, since half of the parcels name a street and no number; and an older copy of the roll, whose newest home is from 2019, for the year built, finished area and baths it has on half of the parcels. All "AS IS", for the user to judge, and the
// county expects products made from them (read December 22, 2026). No values (the older copy's are stale) or bedrooms. Owner, billing and occupancy columns, and the
// class column, which looks like the residence ratio, are never asked for.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { oneLayer } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressPoints, addressesByPlace } = require('../lib/address-lists.cjs');
const { positive } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['45057', 'Lancaster County'];
const HOST = 'https://services3.arcgis.com/rJcpRneDUBgTeCT3/arcgis/rest/services/';

const homes = new Map();
let points = [];
let addresses = new Map();
async function readHomes(work) {
  const dir = path.join(work, 'sc-lancaster');
  points = await addressPoints(path.join(dir, 'points.jsonl'), `${HOST}LC_Addresses/FeatureServer/0`, { columns: ['WHOLE_ADDR', 'POSTAL_TOW', 'POSTAL_ZIP'], line: (row) => row.WHOLE_ADDR, city: (row) => row.POSTAL_TOW, zip: (row) => row.POSTAL_ZIP, options: { oid: 'FID' } });
  addresses = await addressesByPlace(path.join(dir, 'shapes.jsonl.gz'), `${HOST}LC_Parcels/FeatureServer/0`, { field: 'PIN', points, read: { oid: 'FID' } });
  homes.clear();
  for await (const row of cached(path.join(work, 'sc-lancaster', 'homes.jsonl.gz'), () => layerRows(`${HOST}SDE_County_Parcels_Patriot_View/FeatureServer/0`, ['PIN', 'YearBuilt', 'FinArea', 'FullBaths', 'HalBbaths']))) {
    // Two rows are two buildings: whose figures are the home's isn't said.
    homes.set(row.PIN, homes.has(row.PIN) ? {} : row);
  }
  if (homes.size < 28000) throw new Error('Lancaster\'s older roll is no longer all there');
}

module.exports = oneLayer({
  fips: FIPS, state: 'SC', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'sc-lancaster',
  layer: `${HOST}LC_Parcels/FeatureServer/0`,
  columns: ['PIN', 'PROP_LOCAT', 'SALE_PRICE', 'SALE_MONTH', 'SALE_DAY', 'SALE_YEAR', 'GIS_Acres', 'Deed_Acres'],
  read: { oid: 'FID' },
  before: readHomes,
  least: 35000,
  place: () => points,
  key: (row) => row.PIN,
  record: (row, { today, pieces }) => {
    const home = homes.get(row.PIN) || {};
    const lived = positive(home.FinArea) > 0;
    // Years before 2000 have two digits.
    const year = row.SALE_YEAR > 1900 ? row.SALE_YEAR : row.SALE_YEAR >= 40 && row.SALE_YEAR < 100 ? 1900 + row.SALE_YEAR : null;
    const [month, day] = [row.SALE_MONTH, row.SALE_DAY];
    return parcelRecords({
      fips: FIPS, county: COUNTY, number: row.PIN, kind: () => ['property', null], year: lived ? home.YearBuilt : null, sqft: home.FinArea, full: home.FullBaths, half: home.HalBbaths,
      acres: row.Deed_Acres, drawnAcres: pieces === 1 ? row.GIS_Acres : null, sale: year && month && day ? { price: row.SALE_PRICE, date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` } : null,
    }, addresses.get(row.PIN) || [{ line: row.PROP_LOCAT }], today);
  },
  facts: { year_built: 'YearBuilt', living_sqft: 'FinArea', full_baths: 'FullBaths', half_baths: 'HalBbaths', lot_acres: ['Deed_Acres', 'GIS_Acres'], sale_price: 'SALE_PRICE', sale_date: 'SALE_YEAR' },
});
