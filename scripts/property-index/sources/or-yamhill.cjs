'use strict';
// Yamhill County, Oregon (McMinnville, Newberg): Assessment & Taxation's tax lots, refreshed every week by the county's own account on ArcGIS Online, with no terms stated (read
// December 22, 2026; the county's website asks scripts to stay out and isn't read, and lists a price for its GIS layers). Address, class, year built, bedrooms, baths, lot and
// last sale. No size (`sqft` is the lot's) and no values. Owner and mailing columns are in the layer and never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { oregonKind, oregonWords } = require('../lib/oregon.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const [FIPS, COUNTY] = ['41071', 'Yamhill County'];

module.exports = oneLayer({
  fips: FIPS, state: 'OR', name: COUNTY, publisher: 'Yamhill County Assessment & Taxation', dataset: 'tax lots', source: 'or-yamhill',
  layer: 'https://services6.arcgis.com/toubSXwoan3LMhOW/arcgis/rest/services/AT_Taxlots/FeatureServer/1',
  columns: ['acctnbr', 'situs1', 'situscity', 'situszip', 'account_acres', 'deedtype', 'saledate', 'saleprice', 'yearbuilt', 'bedrms', 'bathrms', 'halfbaths', 'pca'],
  read: { oid: 'objectid' },
  zones: () => censusZones('971', '972', '973'),
  least: 35000,
  key: (row) => row.acctnbr,
  record: (row, { today }) => {
    const kind = (unit) => oregonKind(row.pca, unit, row.yearbuilt > 0);
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.acctnbr, line: row.situs1, city: row.situscity, zip: row.situszip, kind, words: oregonWords(kind('')), code: row.pca,
      year: row.yearbuilt, beds: row.bedrms, full: row.bathrms, half: row.halfbaths, acres: row.account_acres, sale: { price: row.saleprice, date: row.saledate, words: [row.deedtype] },
    }, today);
  },
  facts: { year_built: 'yearbuilt', bedrooms: 'bedrms', full_baths: 'bathrms', half_baths: 'halfbaths', lot_acres: 'account_acres', county_use_code: 'pca', sale_price: 'saleprice', sale_date: 'saledate' },
});
