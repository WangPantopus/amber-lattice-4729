'use strict';
// Oregon counties from their own tax lot layers (read December 22, 2026). Real market values; owner and mailing columns are never asked for.
//   Josephine (Grants Pass): the county GIS office's tax lots of April 2025, with only disclaimers stated, with the building's year, living area and bedrooms and the last sale
//   Benton (Corvallis, Philomath): the county's tax lots with the Assessor's facts as the City of Corvallis's map server gives them, no terms stated; the county lets the public retrieve its information and
//     sets no limit on it. Living area, bedrooms, baths and the last sale, and year built on part of them
//   Umatilla (Pendleton, Hermiston): the county's open data tax lots with address, class and lot, credited on the data sources page as it asks
//   Curry (Brookings, Gold Beach): the county's tax lots with the Assessor's facts on the region's map server, "as is": year built, living area, value and the last sale. The county also sells them, with no words
//     on their use
//   Morrow (Boardman, Heppner): the county's tax lots with the Assessor's facts, no terms stated. Year built, bedrooms, baths and the last sale
//   Coos (Coos Bay, North Bend): the county's tax lots of February 2025 as the City of Coos Bay posts them, no terms stated on them or on the county's pages. Year built, bedrooms, baths and the last sale

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { oregonKind, oregonWords } = require('../lib/oregon.cjs');

const CURRY = 'CurryAssessmentRollExport_';

const classed = (code, year) => ({ columns: year ? [code, year] : [code], of: (row, unit) => oregonKind(row[code], unit, year ? row[year] > 0 : /[19]$/.test(String(row[code] || '').trim())) });
/** The same where a building's year is often missing: bedrooms say it's lived in, and what it's worth that something stands there. */
const lived = (code, beds, worth) => ({ columns: [code, beds, worth], of: (row, unit) => oregonKind(row[code], unit, row[beds] > 0, Number(row[worth]) || 0) });
const saying = (code, beds, worth) => ({ columns: [code], of: (row) => oregonWords(lived(code, beds, worth).of(row, '')) });
const said = (code, year) => ({ columns: [code], of: (row) => oregonWords(classed(code, year).of(row, '')) });

module.exports = severalLayers('or-counties', [
  mapped({
    fips: '41033', state: 'OR', name: 'Josephine County', publisher: 'Josephine County', dataset: 'tax lots',
    layer: 'https://services3.arcgis.com/qwqIu50nUr6wRrbz/arcgis/rest/services/JoCo_Taxlot/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('975', '974'), least: 28000, slow: true,
    number: 'ACCOUNT', line: ['ST_NO', 'SITUS_PREF', 'ST_NAME', 'SITUS_SUFF'], city: 'SITUS_CITY', zip: 'SITUS_ZIP', market: 'RMV', land: 'LAND_MKT', building: 'IMP_VALUE', acres: 'LEGAL_ACRE', code: 'PROP_CLASS', year: 'YR_BLT', sqft: 'LIVING_ARE', beds: 'BEDRMS',
    sale: { price: 'SALE_PRICE', date: 'SALE_DATE', words: ['DEED_TYPE', 'SALE_TYPE'] }, kind: classed('PROP_CLASS', 'YR_BLT'), words: said('PROP_CLASS', 'YR_BLT'),
  }),
  mapped({
    fips: '41003', state: 'OR', name: 'Benton County', publisher: 'Benton County and the City of Corvallis', dataset: 'tax lots',
    layer: 'https://gis.corvallisoregon.gov/pub2/rest/services/Base/TXLTSBC/MapServer/0', read: { where: "ACCOUNT_STATUS = 'A'" }, zones: () => censusZones('973', '974'), least: 28000,
    number: 'ACCOUNT_NUM', line: 'SITUS_ADDR', zip: 'SITUS_ZIP', market: 'MARKET_VAL_TOTAL', land: 'MARKET_LAND_TOTAL', building: 'STRUCT_VAL_TOTAL', acres: 'ACRES', code: 'PROP_CLASS', year: 'YEAR_BUILT', sqft: 'TOTAL_FIN_AREA', beds: 'NUM_BEDROOMS', baths: 'TOTAL_BATHROOMS',
    sale: { price: 'CONSIDERATION', date: 'INSTRUMENT_DATE', words: 'INSTRUMENT_TYPE' }, kind: lived('PROP_CLASS', 'NUM_BEDROOMS', 'STRUCT_VAL_TOTAL'), words: saying('PROP_CLASS', 'NUM_BEDROOMS', 'STRUCT_VAL_TOTAL'),
  }),
  mapped({
    fips: '41011', state: 'OR', name: 'Coos County', publisher: 'Coos County and the City of Coos Bay', dataset: 'tax lots of February 2025',
    layer: 'https://services1.arcgis.com/1ImxIkTGl8I2AWzX/arcgis/rest/services/CoosCo_Parcels_FEB2025/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('974'), areas: '2270', least: 24000, slow: true,
    number: 'TXID', line: { columns: ['SITUSSTR'], of: (row) => String(row.SITUSSTR ?? '').replace(/"/g, '') }, city: 'SITUSCITY', zip: 'SITUSZIP', market: { columns: ['RMVLAND', 'RMVIMPR'], of: (row) => (Number(row.RMVLAND) || 0) + (Number(row.RMVIMPR) || 0) || null }, land: 'RMVLAND', building: 'RMVIMPR', acres: 'ACRES', code: 'PCLS', year: 'YRBLT', beds: 'BEDRMS',
    baths: 'BATH', sale: { price: 'SALEPR', month: { columns: ['YRSOLD', 'MOSOLD'], of: (row) => (Number(row.MOSOLD) >= 1 && Number(row.MOSOLD) <= 12 ? `${row.YRSOLD}-${String(row.MOSOLD).padStart(2, '0')}` : null) }, words: 'INSTRTYP' },
    kind: lived('PCLS', 'BEDRMS', 'RMVIMPR'), words: saying('PCLS', 'BEDRMS', 'RMVIMPR'),
  }),
  mapped({
    fips: '41049', state: 'OR', name: 'Morrow County', publisher: 'Morrow County', dataset: 'tax lots of October 2026',
    layer: 'https://services6.arcgis.com/MQGnkVpUbcAxMorv/arcgis/rest/services/2026_10_16_Assessment_Taxlot_Merge_shp/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('978'), least: 3500,
    number: 'TXID', line: 'SITUSSTR', city: 'SITUSCITY', zip: 'SITUSZIP', market: { columns: ['RMVLAND', 'RMVIMPR'], of: (row) => (Number(row.RMVLAND) || 0) + (Number(row.RMVIMPR) || 0) || null }, land: 'RMVLAND', building: 'RMVIMPR', acres: 'ACRES', code: 'PCLS', year: { columns: ['YRBLT'], of: (row) => Math.trunc(Number(row.YRBLT)) || null },
    beds: 'BEDRMS', baths: 'BATH', sale: { price: 'SALEPR', month: { columns: ['YRSOLD', 'MOSOLD'], of: (row) => (Number(row.MOSOLD) >= 1 && Number(row.MOSOLD) <= 12 ? `${Math.trunc(Number(row.YRSOLD))}-${String(Math.trunc(Number(row.MOSOLD))).padStart(2, '0')}` : null) }, words: 'INSTRTYP' },
    kind: lived('PCLS', 'BEDRMS', 'RMVIMPR'), words: saying('PCLS', 'BEDRMS', 'RMVIMPR'),
  }),
  mapped({
    fips: '41059', state: 'OR', name: 'Umatilla County', publisher: 'Umatilla County', dataset: 'tax lots',
    layer: 'https://services3.arcgis.com/tNPgIZWOB0Efvm0g/arcgis/rest/services/Tax_Lots/FeatureServer/0', read: { oid: 'FID', where: "ACCOUNT_ST = 'A'" }, zones: () => censusZones('978'), least: 26000,
    number: 'TLID', line: ['SITUS_HOUS', 'SITUS_PRE_', 'SITUS_STRE', 'SITUS_ST_1', 'SITUS_DIRE'], unit: 'SITUS_UNIT', city: 'SITUS_CITY', zip: 'SITUS_ZIP', acres: 'SUM_OF_ACR', sqftLot: 'SUM_OF_SQF', code: 'PROPERTY_C',
    // No year or building value of its own, so the class says whether it's improved.
    kind: classed('PROPERTY_C'), words: said('PROPERTY_C'),
  }),
  mapped({
    fips: '41015', state: 'OR', name: 'Curry County', publisher: 'Curry County and the Lane Council of Governments', dataset: 'tax lots',
    layer: 'https://gateway.maps.rlid.org/maps1/rest/services/Curry/GeneralMap/MapServer/20', read: { pageSize: 1000, outlines: true }, zones: () => censusZones('974', '975'), least: 8000,
    number: `${CURRY}Property`, line: `${CURRY}Situs_addr`, city: `${CURRY}Situs_City`, zip: `${CURRY}Situs_Zip`, market: `${CURRY}Roll_Rmv_Value`, land: `${CURRY}Roll_Land_Mkt`, building: `${CURRY}Roll_Total_Imp`, acres: `${CURRY}Tot_Acres`, code: `${CURRY}P_class`, year: `${CURRY}Yrblt`,
    sqft: `${CURRY}Living_Area`, sale: { price: `${CURRY}Sale_Price`, date: `${CURRY}Deed_Date`, words: `${CURRY}Deed_Type_` }, kind: lived(`${CURRY}P_class`, `${CURRY}Yrblt`, `${CURRY}Roll_Total_Imp`), words: saying(`${CURRY}P_class`, `${CURRY}Yrblt`, `${CURRY}Roll_Total_Imp`),
  }),
]);
