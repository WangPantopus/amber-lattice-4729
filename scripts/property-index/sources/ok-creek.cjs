'use strict';
// Creek County, Oklahoma (Sapulpa, Bristow): the public copy of the Assessor's records that the office's own maps use, with property research among its stated uses and
// no terms (read December 22, 2026): address, class, the Assessor's fair market values, acres, each building's kind, year, size, bedrooms and baths, and sales.
// ZIPs and towns come from the address registry. Owner, seller, homestead, freeze, exemption and capped-value columns are in the layers and never asked for.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { isoDate } = require('../lib/addresses.cjs');
const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['40037', 'Creek County'];
const HOST = 'https://services9.arcgis.com/VmD080l0BEMle6aa/arcgis/rest/services/CAMAData_v2/FeatureServer/';

// The Assessor's words for a building people live in.
const DWELLINGS = {
  'Single Family Residence': ['property', 'house'], 'Modular Home': ['property', 'house'], 'Mobile Home': ['property', 'mobile_home'], 'Townhouse, End Unit': ['property', 'townhouse'], 'Townhouse, Inside Unit': ['property', 'townhouse'],
  Duplex: ['building', 'multi_unit'], 'Low Rise Multi-Family': ['building', 'apartment'], 'Multiple Res (Low Rise)': ['building', 'apartment'], Apartment: ['building', 'apartment'],
};
// "000123 S MAIN ST": the Assessor pads a number to six places.
const unpadded = (line) => String(line || '').trim().replace(/^0+(?=[1-9])/, '');
const WORDS = { house: 'Single-family home', mobile_home: 'Manufactured home', townhouse: 'Townhouse', multi_unit: 'Duplex', apartment: 'Apartments' };

/** Each account's dwellings and its last sale. */
async function facts(work) {
  const dir = path.join(work, 'ok-creek');
  const [homes, sales] = [new Map(), new Map()];
  for await (const row of cached(path.join(dir, 'homes.jsonl.gz'), () => layerRows(`${HOST}1`, ['Account', 'TypeDesc', 'YearBuilt', 'BaseArea', 'Bedrooms', 'Bathrooms', 'HalfBaths', 'Storys']))) {
    if (!homes.has(row.Account)) homes.set(row.Account, []);
    homes.get(row.Account).push({ ...row, kind: DWELLINGS[row.TypeDesc] || null });
  }
  for await (const row of cached(path.join(dir, 'sales.jsonl.gz'), () => layerRows(`${HOST}4`, ['Account', 'SaleDate', 'SalePrice', 'QualificationCode']))) {
    const date = isoDate(row.SaleDate);
    if (date && row.SalePrice > 1000 && !(sales.get(row.Account)?.date > date)) sales.set(row.Account, { price: row.SalePrice, date, market: /^QV?$/.test(row.QualificationCode || '') });
  }
  if (homes.size < 25000 || sales.size < 20000) throw new Error('Creek County\'s building and sales tables are no longer all there');
  return { homes, sales };
}

let held = null;
module.exports = oneLayer({
  fips: FIPS, state: 'OK', name: COUNTY, publisher: 'Creek County Assessor', dataset: 'parcels, buildings and sales', source: 'ok-creek',
  layer: `${HOST}0`,
  columns: ['account', 'situs', 'propclass', 'acres', 'landvalue', 'imprvalue', 'mobhvalue', 'totalvalue'],
  least: 28000,
  place: true,
  before: async (work) => { held = await facts(work); },
  key: (row) => row.account,
  record: (row, { today }) => {
    const here = held.homes.get(row.account) || [];
    const living = here.filter(({ kind }) => kind);
    // Where an account has several dwellings, whose figures are whose isn't said.
    const [home] = living.length === 1 ? living : [];
    // UR and RR: residential in and out of town, RA: farm. Anything else is a business, or public or church land.
    const own = /^[UR][RA]$/.test(String(row.propclass || '').trim());
    const kind = living[0]?.kind || (here.length || !own ? ['other', null] : row.imprvalue > 0 || row.mobhvalue > 0 ? ['property', null] : ['parcel', null]);
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.account, line: unpadded(row.situs), kind: () => kind, words: WORDS[kind[1]] || (kind[0] === 'parcel' ? 'Vacant land' : null), code: row.propclass,
      year: home?.YearBuilt, sqft: home?.BaseArea, stories: home?.Storys, beds: home?.Bedrooms, ...(Number.isInteger(home?.Bathrooms) ? { full: home.Bathrooms, half: home.HalfBaths } : { baths: home?.Bathrooms }),
      market: row.totalvalue, land: row.landvalue, building: (row.imprvalue || 0) + (row.mobhvalue || 0), acres: row.acres, sale: held.sales.get(row.account),
    }, today);
  },
  facts: {
    year_built: 'YearBuilt', living_sqft: 'BaseArea', gross_sqft: 'BaseArea', stories: 'Storys', bedrooms: 'Bedrooms', full_baths: 'Bathrooms', half_baths: 'HalfBaths', market_value: 'totalvalue', market_land_value: 'landvalue', market_building_value: ['imprvalue', 'mobhvalue'],
    lot_acres: 'acres', county_use_code: 'propclass', sale_price: 'SalePrice', sale_date: 'SaleDate',
  },
});
