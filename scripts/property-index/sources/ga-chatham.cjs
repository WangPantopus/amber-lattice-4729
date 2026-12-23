'use strict';
// Chatham County, Georgia (Savannah): the county's 2025 tax digest on its ArcGIS Online, posted by its own staff; no terms stated (read December 22, 2026).
// Address, fair market value, year built, acres, zoning class and last sale with the Assessor's word on whether it was a qualified one. No living
// area, bedrooms or baths. Owner and mailing columns, and the homestead freeze's, are in the layer and never asked for.

const { streetParts, year, zipCode, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { isHomeSale } = require('../lib/sales.cjs');
const { oneLayer } = require('../lib/one-layer.cjs');

const FIPS = '13051';
const COUNTY = 'Chatham County';
const TOWNS = { SAVANAH: 'SAVANNAH', PSAVANNAH: 'SAVANNAH', BLOOMINDALE: 'BLOOMINGDALE', POOLERE: 'POOLER' };
const two = (value) => String(value).padStart(2, '0');

module.exports = oneLayer({
  fips: FIPS, state: 'GA', name: COUNTY, publisher: COUNTY, dataset: '2025 tax digest', source: 'ga-chatham',
  layer: 'https://services5.arcgis.com/CEpuXecVrKGiDoOH/arcgis/rest/services/Chatham_County_Tax_Digest_2025_WFL1/FeatureServer/0',
  columns: ['PIN', 'PropAddress_Num', 'PropAddress_PreDir', 'PropAddress_StreetName', 'PropAddress_StreetType', 'PropAddress_PostDir', 'PropAddress_UnitNum', 'PropAddress_City', 'PropAddress_Zip', 'FairMarketValue', 'FMV_Land', 'FMV_Building', 'Property_Use', 'Acres',
    'YearBuilt', 'Effective_YB', 'Sale_Price', 'Sale_YY', 'Sale_MM', 'Sale_DD', 'Sale_Quality', 'Sale_Book', 'Sale_Page'],
  least: 90000,
  // The digest is a year's: the next one is posted as a new layer.
  stale_after_days: 730,
  key: (row) => row.PIN,
  record: (row, { today }) => {
    const [number, pre, name, suffix, post] = ['PropAddress_Num', 'PropAddress_PreDir', 'PropAddress_StreetName', 'PropAddress_StreetType', 'PropAddress_PostDir'].map((column) => word(row[column]) || '');
    const unit = (word(row.PropAddress_UnitNum) || '').replace(/^#\s*/, '');
    const address = name && /^[1-9]/.test(number) ? streetParts({ number, pre, name, suffix, post, unit }) : null;
    if (!address) return null;
    // Georgia's digest classes: R residential, A, J and V farm and forest, H historic, C commercial, I industrial, E exempt.
    const residential = /^R/.test(row.Property_Use || '');
    const built = year(row.YearBuilt);
    // The digest gives a house's year and hardly ever another building's, so one with a year is a home whatever its class, and so may a farm's or a historic building be.
    const building = positive(row.FMV_Building);
    const lived = residential || (building && built) || (/^[AHJV]/.test(row.Property_Use || '') && building >= 20000);
    const kind = !lived ? 'other' : address.unit && built ? 'unit' : built || building ? 'property' : 'parcel';
    const homeType = !residential ? null : kind === 'unit' ? 'condo' : kind === 'property' && built ? 'house' : null;
    const facts = { parcel_number: String(row.PIN).replace(/\s+/g, ' ').trim(), county: COUNTY, fips: FIPS };
    put(facts, 'address_on_record', onRecord([number, pre, name, suffix, post].filter(Boolean).join(' '), unit));
    if (residential) put(facts, 'land_use', kind === 'parcel' ? 'Vacant residential land' : 'Residential');
    if (lived) {
      put(facts, 'year_built', built);
      put(facts, 'effective_year_built', year(row.Effective_YB));
    }
    if (kind !== 'unit') put(facts, 'lot_acres', positive(row.Acres));
    put(facts, 'market_value', positive(row.FairMarketValue));
    put(facts, 'market_land_value', positive(row.FMV_Land));
    put(facts, 'market_building_value', positive(row.FMV_Building));
    if (facts.market_value) facts.value_year = 2025;
    const sold = positive(row.Sale_YY) && positive(row.Sale_MM) && positive(row.Sale_DD) ? `${row.Sale_YY}-${two(row.Sale_MM)}-${two(row.Sale_DD)}` : null;
    if (sold && sold <= today && isHomeSale(row.Sale_Price)) {
      facts.sale_price = Number(row.Sale_Price);
      facts.sale_date = sold;
      const [book, page] = [word(row.Sale_Book), word(row.Sale_Page)];
      if (book && page) facts.sale_document = `${book}/${page}`;
      if (row.Sale_Quality === 'Q') facts.sale_market = true;
    }
    const city = (word(row.PropAddress_City) || '').toUpperCase();
    return { id: `pp:${kind}:${FIPS}:${facts.parcel_number}`, kind, home_type: homeType, address: { ...address, city: TOWNS[city] || city, zip: zipCode(row.PropAddress_Zip) || '' }, facts };
  },
  facts: { year_built: 'YearBuilt', effective_year_built: 'Effective_YB', market_value: 'FairMarketValue', market_land_value: 'FMV_Land', market_building_value: 'FMV_Building', lot_acres: 'Acres', sale_price: 'Sale_Price', sale_date: ['Sale_YY', 'Sale_MM', 'Sale_DD'] },
});
