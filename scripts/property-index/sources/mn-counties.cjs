'use strict';
// Minnesota counties the state's own parcel map leaves out, from the counties' layers (all read December 22, 2026). The Assessors' "estimated market value" is the property's market value.
//   Beltrami (Bemidji): the county's open data tax parcels, with use, value, year built and the last sale
//   Kandiyohi (Willmar): the county's parcels, with value
//   Todd (Long Prairie): the county's parcels, with values
//   Brown (New Ulm): the county's tax parcels, with use and the last sale
//   Meeker (Litchfield): the county's open data parcels, whose lots are measured on the map
//   Nicollet (North Mankato, St. Peter): the county's parcels, "no credits required"
//   Faribault (Blue Earth): the county's public tax parcels, to be used and passed on freely, commercially too; it encourages credit, given on the data sources page
// None of them limits use, on the layer or on the county's own pages. No size, bedrooms or baths. Taxpayer, mailing and homestead columns are never asked for, and a class that would say
// whether a home is someone's homestead is left unsaid.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { kindInWords } = require('../lib/state-classes.cjs');

// "1A/1B/4BB RESIDENTIAL SINGLE UNIT": the words after the class.
const use = (row) => String(row.USE1_DESC ?? '').trim().replace(/^[0-9][0-9A-Z/]*\s+/, '');
const BELTRAMI = [
  [/VACANT|UNIMPROVED/, 'Vacant land'], [/^SEASONAL RES/, 'Seasonal residential'], [/1-3 UNITS|DUPLEX/, 'Two or three homes'], [/^APARTMENT/, 'Apartments'], [/SINGLE UNIT|^RES/, 'Residential'], [/^AG\b|^AGRI|FARMING/, 'Agricultural'],
  [/^COMMERCIAL/, 'Commercial'], [/^INDUSTRIAL/, 'Industrial'],
];
const beltrami = (row, unit) => (/^AG\b/.test(use(row)) && !/DUPLEX/.test(use(row)) ? ['property', null] : kindInWords(use(row), unit));
/** Brown's words: AG 2A is farmland and AG HGA the house on it, R RES a home in the country, RVL and VAC vacant land, GAR/STRG and STGE sheds. */
function brown(row, unit) {
  const said = String(row.LAND_USE_DESC ?? '').toUpperCase();
  if (/\bVAC\b|^RVL|BARE LAND|^AG 2A/.test(said)) return ['parcel', null];
  if (/GAR\/STRG|^STGE|STORAGE/.test(said)) return ['other', null];
  if (/HGA|^R RES|^AG ?(?:W\/|&)/.test(said)) return ['property', null];
  return /TWINHOME/.test(said) ? ['property', 'townhouse'] : kindInWords(said, unit);
}
const BROWN = [[/SINGLE FAMILY/, 'Single-family home'], [/TWINHOME/, 'Twin home'], [/CONDO/, 'Condominium'], [/DUPLEX/, 'Duplex or triplex'], [/\bVAC\b|^RVL|BARE LAND/, 'Vacant land'], [/^AG 2A/, 'Farmland'], [/HGA|^AG ?(?:W\/|&)/, 'Farm'], [/^R RES/, 'Rural home']];
/** The first five digits of a ZIP code kept as nine. */
const fiveOf = (column) => ({ columns: [column], of: (row) => /^(5[56]\d{3})/.exec(String(row[column] ?? ''))?.[1] || '' });

module.exports = severalLayers('mn-counties', [
  mapped({
    fips: '27007', state: 'MN', name: 'Beltrami County', publisher: 'Beltrami County', dataset: 'tax parcels',
    layer: 'https://arcgis.co.beltrami.mn.us/arcgis/rest/services/BeltramiData/BeltramiOpenData/MapServer/2', read: { outlines: true, pageSize: 1000 }, zones: () => censusZones('566', '567'), least: 15000,
    number: 'PIN', line: 'PROP_ADD1', city: 'PROP_CITY', zip: 'PROP_ZIP', acres: 'ACRES_DEED', drawnAcres: 'ACRES_POLY', market: 'EMV_TTL', land: 'EMV_LAND', building: 'EMV_BLDG', valueYear: 'PARCEL_YR', year: 'YEAR_BUILT', effective: 'EFFECTIVE_YR',
    sale: { price: 'SALE_VALUE', date: 'SALE_DATE' }, kind: { columns: ['USE1_DESC'], of: beltrami },
    words: { columns: ['USE1_DESC'], of: (row) => BELTRAMI.find(([said]) => said.test(use(row)))?.[1] || null },
  }),
  mapped({
    fips: '27067', state: 'MN', name: 'Kandiyohi County', publisher: 'Kandiyohi County', dataset: 'parcels',
    layer: 'https://gis.kcmn.us/arcgis/rest/services/Kandiyohi/PublicMailingKandi/FeatureServer/0', read: { oid: 'FID', pageSize: 1000 }, zones: () => censusZones('562', '563'), least: 14000,
    number: 'PIN', line: ['PROPHSENUM', 'PROPDIR', 'PROPROAD'], zip: fiveOf('PROPZIP'), acres: 'DEEDACRES', drawnAcres: 'GISAcres', market: 'EMV',
  }),
  mapped({
    fips: '27153', state: 'MN', name: 'Todd County', publisher: 'Todd County', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/rtnOAlmDm3Ccekyo/arcgis/rest/services/MapLayers/FeatureServer/80', zones: () => censusZones('563', '564'), least: 9000,
    number: 'PARCEL', line: 'PHYSADD', zip: fiveOf('AD911ZIP'), drawnAcres: 'acres', market: 'AVTMKT', land: 'AVLAND', building: 'AVBLDG',
  }),
  mapped({
    fips: '27015', state: 'MN', name: 'Brown County', publisher: 'Brown County', dataset: 'tax parcels',
    layer: 'https://services.arcgis.com/xwhZolRETyWmgB03/arcgis/rest/services/BrownCountyTaxParcel/FeatureServer/0', zones: () => censusZones('560', '562'), areas: '102693', least: 10000,
    number: 'PARCEL_NUM', line: ['LOC_HSE_NUM', 'LOC_STR', 'LOC_SUF', 'LOC_SUF2'], city: 'LOC_CITY', zip: 'ZIP', acres: 'ACRES', sale: { price: 'LST_SAL_PRI', date: 'LST_SALE_DTE' },
    kind: { columns: ['LAND_USE_DESC'], of: brown }, words: { columns: ['LAND_USE_DESC'], of: (row) => BROWN.find(([said]) => said.test(row.LAND_USE_DESC || ''))?.[1] || null },
  }),
  mapped({
    fips: '27093', state: 'MN', name: 'Meeker County', publisher: 'Meeker County', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/pHb2Lre5eSy5plfE/arcgis/rest/services/Parcels_hub/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('553', '562'), areas: '102693', least: 8000,
    number: 'PID', line: ['HOUSENUM', 'DIRECTION', 'STREET'], zip: fiveOf('ZIP'),
  }),
  mapped({
    fips: '27103', state: 'MN', name: 'Nicollet County', publisher: 'Nicollet County', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/lW9hodRNvYTND4RK/arcgis/rest/services/ParcelsTaxData/FeatureServer/55', read: { oid: 'OBJECTID_1' }, zones: () => censusZones('560', '553', '562'), least: 10000, slow: true,
    number: 'PARCELID', line: 'SITEADDRESS', city: 'SITEADDR_CITY', zip: 'SITEADDR_ZIP', acres: 'DEEDEDAC', drawnAcres: 'GISACRES',
  }),
  mapped({
    fips: '27043', state: 'MN', name: 'Faribault County', publisher: 'Faribault County GIS', dataset: 'tax parcels, public',
    layer: 'https://services2.arcgis.com/fxB2C8mQfjMb1848/arcgis/rest/services/Tax_Parcels_(Public)/FeatureServer/0', zones: () => censusZones('560', '561'), least: 5500,
    number: 'COUNTY_PIN', line: 'PropAddr', city: 'POSTCOMM', acres: 'ACRES_DEED', drawnAcres: 'ACRES_POLY',
  }),
]);
