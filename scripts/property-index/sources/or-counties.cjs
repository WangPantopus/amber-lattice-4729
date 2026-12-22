'use strict';
// Oregon counties from their own tax lot layers (read December 22, 2026). Real market values; owner and mailing columns are never asked for.
//   Josephine (Grants Pass): the county GIS office's tax lots of April 2025, with only disclaimers stated, with the building's year, living area and bedrooms and the last sale

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { oregonKind, oregonWords } = require('../lib/oregon.cjs');

const classed = (code, year) => ({ columns: year ? [code, year] : [code], of: (row, unit) => oregonKind(row[code], unit, year ? row[year] > 0 : /[19]$/.test(String(row[code] || '').trim())) });
const said = (code, year) => ({ columns: [code], of: (row) => oregonWords(classed(code, year).of(row, '')) });

module.exports = severalLayers('or-counties', [
  mapped({
    fips: '41033', state: 'OR', name: 'Josephine County', publisher: 'Josephine County', dataset: 'tax lots',
    layer: 'https://services3.arcgis.com/qwqIu50nUr6wRrbz/arcgis/rest/services/JoCo_Taxlot/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('975', '974'), least: 28000, slow: true,
    number: 'ACCOUNT', line: ['ST_NO', 'SITUS_PREF', 'ST_NAME', 'SITUS_SUFF'], city: 'SITUS_CITY', zip: 'SITUS_ZIP', market: 'RMV', land: 'LAND_MKT', building: 'IMP_VALUE', acres: 'LEGAL_ACRE', code: 'PROP_CLASS', year: 'YR_BLT', sqft: 'LIVING_ARE', beds: 'BEDRMS',
    sale: { price: 'SALE_PRICE', date: 'SALE_DATE', words: ['DEED_TYPE', 'SALE_TYPE'] }, kind: classed('PROP_CLASS', 'YR_BLT'), words: said('PROP_CLASS', 'YR_BLT'),
  }),
]);
