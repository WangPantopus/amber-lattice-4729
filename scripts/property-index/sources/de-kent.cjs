'use strict';
// Kent County, Delaware (Dover): the parcels on the county's public map server, which the state's open data site lists with a disclaimer of accuracy and no
// limit on use (read December 22, 2026). Address, use, year built, deeded acres and assessed value (the county reassessed every property at full value for
// 2024). No size, bedrooms or baths. No ZIP: that comes from Pantopus's address registry. Owner, mailing and code violation columns are in the
// layer and never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['10001', 'Kent County'];

function kindOf(use, unit) {
  if (/^(?:Single Family Dwelling|Agricultural w\/ Residential)$/.test(use)) return ['property', 'house'];
  if (use === 'Mobile Home') return ['property', 'mobile_home'];
  if (/^Residential - Condo(?!minium Amen| Amen)/.test(use)) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (use === 'Multi Family Dwelling') return ['building', 'multi_unit'];
  if (/^Apartment \(/.test(use)) return ['building', 'apartment'];
  return /^(?:Residential|Agricultural) - Vacant Land$/.test(use) ? ['parcel', null] : ['other', null];
}

module.exports = oneLayer({
  fips: FIPS, state: 'DE', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'de-kent',
  layer: 'https://gis.kentcountyde.gov/server/rest/services/Parcels/Parcels/FeatureServer/0',
  // `Name` is the parcel's number.
  columns: ['Name', 'LOCATION', 'DEEDACREAGE', 'LANDASSESSMENT', 'IMPROVE', 'TOTALASSESSMENT', 'YearBuilt', 'PropertyUse'],
  place: true,
  least: 60000,
  key: (row) => row.Name,
  record: (row, { today }) => {
    const use = String(row.PropertyUse || '').trim();
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.Name, line: row.LOCATION, kind: (unit) => kindOf(use, unit), words: use,
      year: row.YearBuilt, assessed: row.TOTALASSESSMENT, land: row.LANDASSESSMENT, building: row.IMPROVE, acres: row.DEEDACREAGE,
    }, today);
  },
  facts: { year_built: 'YearBuilt', assessed_value: 'TOTALASSESSMENT', assessed_land_value: 'LANDASSESSMENT', assessed_building_value: 'IMPROVE', lot_acres: 'DEEDACREAGE', land_use: 'PropertyUse' },
});
