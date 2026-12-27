'use strict';
// Linn County, Iowa (Cedar Rapids): "Real Estate Parcel", the county GIS office's own layer of the assessors' values, refreshed daily. Its terms: no warranty,
// no liability; no limit on use (read December 22, 2026). Address, class, assessed value (Iowa assesses homes at their full market value) and acres. No
// year built, size, bedrooms or baths. Deed holder, mailing, tax and tax credit columns are in the layer and never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['19113', 'Linn County'];

module.exports = oneLayer({
  fips: FIPS, state: 'IA', name: COUNTY, publisher: COUNTY, dataset: 'real estate parcels', source: 'ia-linn',
  layer: 'https://services.arcgis.com/i14SLLmXo7Hn9vNc/arcgis/rest/services/RealEstateParcel/FeatureServer/0',
  columns: ['GPN', 'SitusAddress', 'SitusCity', 'SitusZip', 'Class', 'AssessmentYear', 'ValueAssessedLand', 'ValueAssessedImproved', 'ValueAssessedTotal', 'Acres'],
  // One in seven addresses has no ZIP.
  place: true,
  least: 85000,
  key: (row) => row.GPN,
  record: (row, { today }) => {
    const use = String(row.Class || '');
    const built = row.ValueAssessedImproved > 0;
    const kind = (unit) => {
      if (/^RESIDENTIAL$|^AG DWELLING/.test(use) && built) return unit ? ['unit', 'condo'] : ['property', 'house'];
      if (use === 'RESIDENTIAL (MR R3+)' && built) return ['building', 'multi_unit'];
      // "COMMERCIAL, RESIDENTIAL": homes with a shop. And a farm with a building worth $20,000 or more: what stands there isn't said.
      if (built && /, (?:RESIDENTIAL|MR R3)/.test(use)) return ['building', null];
      if (/^AGRICULTURE/.test(use) && row.ValueAssessedImproved >= 20000) return ['property', null];
      return !built && /^(?:RESIDENTIAL|AGRICULTURE)/.test(use) ? ['parcel', null] : ['other', null];
    };
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.GPN, line: row.SitusAddress, city: row.SitusCity, zip: row.SitusZip, kind, words: use ? use[0] + use.slice(1).toLowerCase().replace(/\bmr r3\+/, 'three homes or more') : null,
      market: row.ValueAssessedTotal, land: row.ValueAssessedLand, building: row.ValueAssessedImproved, valueYear: row.AssessmentYear, acres: row.Acres,
    }, today);
  },
  facts: { market_value: 'ValueAssessedTotal', market_land_value: 'ValueAssessedLand', market_building_value: 'ValueAssessedImproved', value_year: 'AssessmentYear', lot_acres: 'Acres', land_use: 'Class' },
});
