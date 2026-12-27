'use strict';
// Johnson County, Texas: the Johnson Central Appraisal District's certified records, on its Downloads page: as certified, no warranty, no limit on use stated.

const { tabCounty } = require('../lib/tab-county.cjs');

module.exports = tabCounty({
  fips: '48251',
  county: 'Johnson County',
  publisher: 'Johnson Central Appraisal District',
  source: 'tx-johnson',
  page: 'https://johnsoncad.com/downloads',
  pattern: String.raw`href="([^"]*\.zip)"[^>]*>\s*20\d\d Certified Records`,
  columns: { account: 'ACCOUNT' },
  // ACCOUNT is R000000128 where the other tables say 128.
  keyOf: (account) => account.replace(/^[A-Z]0*/, ''),
  uses: { A3: 'house', A4: 'condo', B4: 'multi_unit', E3: 'other', M3: 'mobile_home' },
  // The district's own parcel map, for where each account's land is.
  map: { url: 'https://services5.arcgis.com/SNQMi91A9RRB0qcO/arcgis/rest/services/JohnsonCADWebService/FeatureServer/0', account: 'prop_id', oid: 'ObjectID_1' },
  // Live: a bath total keeps the full and half baths its page showed until its bath_totals switch is on.
  keepsSplit: true,
});
