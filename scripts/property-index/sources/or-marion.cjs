'use strict';
// Marion County, Oregon (Salem): "Marion County Parcels", the county's own open data view of its tax lots, from which it took the owners' names. Its
// terms: not legally recorded data or a survey, and used at one's own risk; no limit on reuse (read December 22, 2026). Address, class, acres,
// zoning, year built and real market value. No size (its "building area" is every building's ground floor), bedrooms or baths.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { oregonKind, oregonWords } = require('../lib/oregon.cjs');

const [FIPS, COUNTY] = ['41047', 'Marion County'];

module.exports = oneLayer({
  fips: FIPS, state: 'OR', name: COUNTY, publisher: COUNTY, dataset: 'tax lots', source: 'or-marion',
  layer: 'https://services1.arcgis.com/sYGZnQPdJ0azuLyn/arcgis/rest/services/Parcels_OpenDataView/FeatureServer/0',
  columns: ['TAXLOT', 'SITUS', 'SITUSCSZ', 'ACRES', 'ZONECODE', 'YEARBUILT', 'PROPCLASS', 'RMVLND', 'RMVIMP', 'RMVTOTAL'],
  least: 90000,
  key: (row) => row.TAXLOT,
  record: (row, { today }) => {
    // "SALEM, OR, 97301"
    const [, city, zip] = /^([^,]+), *OR,? *(\d{5})?/i.exec(row.SITUSCSZ || '') || [];
    const kind = (unit) => oregonKind(row.PROPCLASS, unit, row.YEARBUILT > 0, row.RMVIMP);
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.TAXLOT, line: row.SITUS, city, zip, kind, words: oregonWords(kind()), code: row.PROPCLASS,
      year: row.YEARBUILT, zoning: String(row.ZONECODE || '').split(/[,;]/)[0], market: row.RMVTOTAL, land: row.RMVLND, building: row.RMVIMP, acres: row.ACRES, shared: /^1\d2$/.test(row.PROPCLASS || ''),
    }, today);
  },
  facts: { year_built: 'YEARBUILT', market_value: 'RMVTOTAL', market_land_value: 'RMVLND', market_building_value: 'RMVIMP', lot_acres: 'ACRES', zoning: 'ZONECODE', county_use_code: 'PROPCLASS' },
});
