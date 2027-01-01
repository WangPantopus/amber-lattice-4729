'use strict';
// New Castle County, Delaware (Wilmington, Newark, Bear): the county GIS office's map server, which its own map app offers "freely for public consumption" with "No Restrictions or
// terms of use" (read December 22, 2026; the county's website turns scripts away and isn't read): every parcel with its address, class and acres; its list of addresses; and
// its residential sales of each year since 2013, each with the house's style, year built, living area, bedrooms and baths. So a home sold since 2013 has its facts and last sale, and
// the rest have an address and a lot. No values. Owner, contact and mailing columns are never asked for.

const path = require('node:path');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { isoDate } = require('../lib/addresses.cjs');
const { oneLayer } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressesByParcel } = require('../lib/address-lists.cjs');
const { word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['10003', 'New Castle County'];
const HOST = 'https://gis.nccde.org/agsserver/rest/services/BaseMaps/';

/** Each parcel's newest sale, from the layers called "2026 Residential Sales" and so on, with what the house was then. */
async function newestSales(work) {
  const { layers = [] } = await getJson(`${HOST}PropertySales/MapServer?f=json`, 'The list of sales layers');
  const years = layers.map(({ id, name }) => [id, /^(20\d\d) Residential Sales$/.exec(name)?.[1]]).filter(([, year]) => year).sort(([, a], [, b]) => (a < b ? 1 : -1));
  if (years.length < 10) throw new Error('New Castle\'s sales layers are no longer all there');
  const sales = new Map();
  for (const [id, year] of years) {
    for await (const row of cached(path.join(work, 'de-new-castle', `sales-${year}.jsonl.gz`), () => layerRows(`${HOST}PropertySales/MapServer/${id}`, ['PARCELID', 'SALESAMT', 'SALESDTTM', 'MULTIDEED', 'YEAR_BUILT', 'TOT_SQF_L_AREA', 'NUM_BEDROOMS', 'FULL_BATHS', 'HALF_BATHS', 'Style'], { oid: 'NEW_OID', pageSize: 1000 }))) {
      const day = isoDate(row.SALESDTTM);
      const held = sales.get(row.PARCELID);
      if (row.PARCELID && (!held || (day && day > (held.day || '')))) sales.set(row.PARCELID, { ...row, day });
    }
  }
  return sales;
}

/** The county's words for a class and a house's style. */
function kindOf(use, style, unit) {
  if (/APARTMENT/.test(use)) return ['building', 'apartment'];
  if (!/RESIDENTIAL|FARM/.test(use)) return ['other', null];
  if (/^Condo/i.test(style || '')) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/Townhouse|Row|Duplex/i.test(style || '')) return ['property', 'townhouse'];
  return ['property', style ? 'house' : null];
}

let sales = new Map();
let addresses = null;
module.exports = oneLayer({
  fips: FIPS, state: 'DE', name: COUNTY, publisher: COUNTY, dataset: 'parcels, addresses and residential sales', source: 'de-new-castle',
  layer: `${HOST}Base_Layers/MapServer/0`,
  columns: ['PARCELNO', 'ADDRESS', 'PROPCITY', 'PROPZIP', 'LOTSZ', 'PROPCLASS'],
  read: { oid: 'NEW_OID', pageSize: 1000 },
  least: 170000,
  before: async (work) => {
    sales = await newestSales(work);
    addresses = await addressesByParcel(path.join(work, 'de-new-castle', 'addresses.jsonl.gz'), `${HOST}Addresses/MapServer/2`, {
      columns: ['PARCELID', 'ADDRESS', 'CITY', 'ZIPCODE'], parcel: (row) => row.PARCELID, least: 170000, read: { pageSize: 1000 }, address: (row) => ({ line: row.ADDRESS, city: row.CITY, zip: row.ZIPCODE }),
    });
  },
  key: (row) => row.PARCELNO,
  record: (row, { today }) => {
    const number = String(row.PARCELNO).trim();
    const [use, sale] = [String(row.PROPCLASS || '').toUpperCase(), sales.get(number) || {}];
    const style = word(sale.Style);
    // An exempt parcel says only what it's used for.
    return parcelRecords({
      fips: FIPS, county: COUNTY, number, kind: (unit) => kindOf(use, style, unit), words: word(row.PROPCLASS)?.replace(/^EXEMPT /i, ''), acres: row.LOTSZ, shared: /^Condo/i.test(style || ''),
      year: sale.YEAR_BUILT, sqft: sale.TOT_SQF_L_AREA, beds: sale.NUM_BEDROOMS, full: sale.FULL_BATHS, half: sale.HALF_BATHS, sale: sale.MULTIDEED === 'N' ? { price: sale.SALESAMT, date: sale.SALESDTTM } : null,
    }, addresses.get(number) || [{ line: row.ADDRESS, city: row.PROPCITY, zip: row.PROPZIP }], today);
  },
  facts: { year_built: 'YEAR_BUILT', living_sqft: 'TOT_SQF_L_AREA', bedrooms: 'NUM_BEDROOMS', full_baths: 'FULL_BATHS', half_baths: 'HALF_BATHS', lot_acres: 'LOTSZ', sale_price: 'SALESAMT', sale_date: 'SALESDTTM' },
});
