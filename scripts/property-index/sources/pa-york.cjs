'use strict';
// York County, Pennsylvania: the Assessment Office's parcels on the county's open data server, updated weekly. Its terms: as is, for illustration, made for
// the county's own use; no limit on reuse (read December 22, 2026). Address, kind of home, year built, living area, stories, acres, appraised value (of the last
// reassessment, not today's market) and last sale. No bedrooms or baths. ZIPs come from the county's own map of them. Owner, mailing and
// previous owner columns are in the layer and never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { positive, word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['42133', 'York County'];
const HOST = 'https://arcweb1.ycpc.org/server/rest/services/OPEN_DATA/';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** "12-JUN-2020" as an ISO date. */
function saleDay(text) {
  const [, day, month, year] = /^(\d{1,2})-([A-Z]{3})-(\d{4})/.exec(String(text || '').toUpperCase().trim()) || [];
  return MONTHS.includes(month) ? `${year}-${String(MONTHS.indexOf(month) + 1).padStart(2, '0')}-${day.padStart(2, '0')}` : null;
}

// The house's style says what it is: SW and DW a single- and a double-wide, TH and RW a townhouse and a row house, HD half of a double, DP a duplex. Land
// use 122 to 126 is two homes and more, 100 a vacant lot, 900 and 901 farmland.
function kindOf({ CLASS: type, LUC: use, STYLE: style, RES_LIVING_AREA: sqft }) {
  if (!(positive(sqft) > 0)) return [/^(?:100|900|901)$/.test(use) ? 'parcel' : 'other', null];
  if (/^12[2-6]$/.test(use) || style === 'DP') return ['building', 'multi_unit'];
  if (/^[SD]W$/.test(style || '')) return ['property', 'mobile_home'];
  if (/^(?:TH|RW|HD)$/.test(style || '')) return ['property', 'townhouse'];
  return /^[RFEA]$/.test(type || '') ? ['property', 'house'] : ['other', null];
}
const WORDS = { house: 'Single-family home', townhouse: 'Townhouse or half of a double', mobile_home: 'Manufactured home', multi_unit: 'Two homes or more' };

module.exports = oneLayer({
  fips: FIPS, state: 'PA', name: COUNTY, publisher: 'York County Assessment Office', dataset: 'parcels', source: 'pa-york',
  layer: `${HOST}Parcels/MapServer/0`,
  columns: ['PIDN', 'SITE_ST_NO', 'SITE_ST_DIR', 'SITE_ST_NAME', 'SITE_ST_SUF', 'YRBLT', 'RES_LIVING_AREA', 'NUM_STORIE', 'STYLE', 'ACRES', 'APRTOTAL', 'APRLAND', 'APRBLDG', 'CLASS', 'LUC', 'PRICE', 'SALEDT'],
  read: { outlines: true },
  zones: { layer: `${HOST}Zipcodes/MapServer/0`, zip: 'ZIPCODE', city: 'PO_NAME' },
  least: 140000,
  key: (row) => row.PIDN,
  record: (row, { today, pieces }) => {
    const said = { ...row, CLASS: word(row.CLASS), LUC: String(row.LUC ?? '').trim(), STYLE: word(row.STYLE) };
    const [kind, home] = kindOf(said);
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.PIDN, line: [Number(row.SITE_ST_NO) || '', word(row.SITE_ST_DIR), word(row.SITE_ST_NAME), word(row.SITE_ST_SUF)].filter(Boolean).join(' '), kind: () => [kind, home], words: WORDS[home] || (kind === 'parcel' ? 'Vacant land' : null), code: said.LUC,
      year: row.YRBLT, sqft: row.RES_LIVING_AREA, stories: row.NUM_STORIE, assessed: row.APRTOTAL, land: row.APRLAND, building: row.APRBLDG, acres: pieces === 1 ? row.ACRES : null, sale: { price: row.PRICE, date: saleDay(row.SALEDT) },
    }, today);
  },
  facts: { year_built: 'YRBLT', living_sqft: 'RES_LIVING_AREA', gross_sqft: 'RES_LIVING_AREA', stories: 'NUM_STORIE', assessed_value: 'APRTOTAL', assessed_land_value: 'APRLAND', assessed_building_value: 'APRBLDG', lot_acres: 'ACRES', county_use_code: 'LUC', sale_price: 'PRICE', sale_date: 'SALEDT' },
});
