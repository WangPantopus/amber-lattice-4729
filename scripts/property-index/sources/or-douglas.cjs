'use strict';
// Douglas County, Oregon (Roseburg): the county's tax accounts on its map server, with address, class, acres and the Assessor's real market values, and a second layer's years
// built, a snapshot whose newest home is from 2021. No terms stated on either; the county's web pages turn scripts away and aren't read (read December 22, 2026). No size,
// bedrooms, baths or prices. Owner and mailing columns are in the layers and never asked for.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { oregonKind, oregonWords } = require('../lib/oregon.cjs');

const [FIPS, COUNTY] = ['41019', 'Douglas County'];
const HOST = 'https://gis.co.douglas.or.us/server/rest/services/';

const years = new Map();
async function readYears(work) {
  years.clear();
  for await (const row of cached(path.join(work, 'or-douglas', 'years.jsonl.gz'), () => layerRows(`${HOST}YearBuilt/MapServer/10`, ['PROP_ID', 'YearBuilt'], { oid: 'OBJECTID_1', pageSize: 1000 }))) if (row.YearBuilt > 0) years.set(row.PROP_ID, row.YearBuilt);
  if (years.size < 30000) throw new Error('Douglas County\'s years built are no longer all there');
}

module.exports = oneLayer({
  fips: FIPS, state: 'OR', name: COUNTY, publisher: COUNTY, dataset: 'tax accounts', source: 'or-douglas',
  layer: `${HOST}Parcel/PlanParcels/MapServer/5`,
  columns: ['PROP_ID', 'LAND_MKT_VALUE', 'MARKET_VALUE', 'IMPRV_VALUE', 'PROPCLASS', 'TotalAcreage', 'SITEADDRESS', 'SITECITY', 'SITEZIP'],
  // An account has a row for each of its addresses, one of them its first.
  read: { where: 'FlagPrimary = 1', pageSize: 1000 },
  before: readYears,
  least: 42000,
  key: (row) => row.PROP_ID,
  record: (row, { today }) => {
    const year = years.get(row.PROP_ID);
    const kind = (unit) => oregonKind(row.PROPCLASS, unit, year || row.IMPRV_VALUE > 0);
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.PROP_ID, line: row.SITEADDRESS, city: row.SITECITY, zip: row.SITEZIP, kind, words: oregonWords(kind('')), code: /^\d{3}$/.test(row.PROPCLASS || '') && !/^9/.test(row.PROPCLASS) ? row.PROPCLASS : null,
      year, market: row.MARKET_VALUE, land: row.LAND_MKT_VALUE, building: row.IMPRV_VALUE, acres: row.TotalAcreage,
    }, today);
  },
  facts: { year_built: 'YearBuilt', market_value: 'MARKET_VALUE', market_land_value: 'LAND_MKT_VALUE', market_building_value: 'IMPRV_VALUE', lot_acres: 'TotalAcreage', county_use_code: 'PROPCLASS' },
});
