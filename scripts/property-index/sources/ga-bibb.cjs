'use strict';
// Macon-Bibb County, Georgia: the consolidated government's parcels joined to the Tax Assessors' records, on its ArcGIS Online; no terms stated (read
// December 22, 2026). Address, digest class, fair market value, acres, zoning and last sale with the Assessors' reason for it. No year built, size,
// bedrooms or baths. The owner's name and address lines are in the layer and never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { positive, word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['13021', 'Bibb County'];

module.exports = oneLayer({
  fips: FIPS, state: 'GA', name: COUNTY, publisher: 'Macon-Bibb County Board of Tax Assessors', dataset: 'parcels', source: 'ga-bibb',
  layer: 'https://services2.arcgis.com/zPFLSOZ5HzUzzTQb/arcgis/rest/services/ParcelCAMA_Current_2025/FeatureServer/0',
  columns: ['MAP_ROUTE_1', 'HOUSE_NO', 'EXTENSION', 'STDIRECT', 'STREET_NAM', 'STTYPE', 'UNIT', 'SITE_ZIP', 'ZONINGCODE', 'TOTALACRES_1', 'CALC_ACRE', 'FMVRES', 'FMVCOM', 'LANDVAL', 'CURR_VAL', 'DIGCLASS', 'SALEPRICE', 'SALEDATE', 'REASON', 'DEEDPAGE'],
  least: 60000,
  slow: true,
  // "ParcelCAMA_Current_20250106"
  asOf: ({ name }) => /_(\d{4})(\d{2})(\d{2})$/.exec(name || '')?.slice(1).join('-'),
  key: (row) => word(row.MAP_ROUTE_1),
  record: (row, { today, pieces, aged }) => {
    const code = word(row.DIGCLASS);
    const lived = positive(row.FMVRES);
    // The digest's classes: R residential, A and V farmland, H and J historic and like it. FMVRES is what a home on the land is worth.
    const kind = /^[RAVHJ]$/.test(code || '') ? (lived ? ['property', 'house'] : [positive(row.FMVCOM) ? 'other' : 'parcel', null]) : ['other', null];
    return homeRecord({
      fips: FIPS, county: COUNTY, number: word(row.MAP_ROUTE_1), line: [Number(row.HOUSE_NO) || '', word(row.EXTENSION), word(row.STDIRECT), word(row.STREET_NAM), word(row.STTYPE)].filter(Boolean).join(' '), unit: row.UNIT, zip: row.SITE_ZIP, kind: () => kind, words: kind[1] ? 'Residential' : kind[0] === 'parcel' ? 'Vacant land' : null, code,
      zoning: row.ZONINGCODE, market: row.CURR_VAL, land: row.LANDVAL, building: (lived || 0) + (positive(row.FMVCOM) || 0), acres: row.TOTALACRES_1, drawnAcres: pieces === 1 ? row.CALC_ACRE : null,
      // FM: a fair market sale. GF: a gift.
      sale: { price: row.SALEPRICE, date: row.SALEDATE, deed: row.DEEDPAGE, market: word(row.REASON) === 'FM', words: [word(row.REASON) === 'GF' ? 'GIFT' : ''] }, aged,
    }, today);
  },
  facts: { market_value: 'CURR_VAL', market_land_value: 'LANDVAL', market_building_value: ['FMVRES', 'FMVCOM'], lot_acres: ['TOTALACRES_1', 'CALC_ACRE'], zoning: 'ZONINGCODE', county_use_code: 'DIGCLASS', sale_price: 'SALEPRICE', sale_date: 'SALEDATE' },
});
