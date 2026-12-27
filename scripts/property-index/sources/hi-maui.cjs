'use strict';
// Maui County, Hawaii: the parcels the county's Development Services Administration publishes on its ArcGIS Online, refreshed daily. The county disclaims
// liability for its parcel maps and states no limit on use (read December 22, 2026). Address, year built, number of dwellings, and assessed land and
// building values. No size, bedrooms or baths. Owner and mailing columns are in the layer and never asked for, nor the taxable total, which gives
// away a home exemption.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { positive } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['15009', 'Maui County'];

module.exports = oneLayer({
  fips: FIPS, state: 'HI', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'hi-maui',
  layer: 'https://services3.arcgis.com/fsrDo0QMPlK9CkZD/arcgis/rest/services/Forerunner_Parcels/FeatureServer/0',
  columns: ['PARCELNUMBER', 'Address', 'CITY', 'ZipCode', 'ImprovementValue', 'LandValue', 'YearBuilt', 'DwellingCount', 'Shape__Area'],
  least: 60000,
  // A parcel with several dwellings has a row for each one's address.
  key: (row) => `${row.PARCELNUMBER}|${String(row.Address || '').toUpperCase().trim()}`,
  record: (row, { today, rows }) => {
    rows.parcels ||= new Set();
    const again = rows.parcels.has(row.PARCELNUMBER);
    const [land, building] = [positive(row.LandValue), positive(row.ImprovementValue)];
    const homes = Number(row.DwellingCount) || 0;
    const kind = (unit) => {
      if (homes === 1) return unit ? ['unit', 'condo'] : ['property', 'house'];
      if (homes > 1) return homes > 4 ? ['building', 'apartment'] : ['property', 'house'];
      return building ? ['other', null] : ['parcel', null];
    };
    const [what] = kind();
    const made = homeRecord({
      fips: FIPS, county: COUNTY, number: row.PARCELNUMBER, id: again ? `${row.PARCELNUMBER}-${String(row.Address).toUpperCase().replace(/[^A-Z0-9]+/g, '-')}` : null, line: row.Address, city: row.CITY, zip: row.ZipCode, kind, words: { property: 'Residential', building: 'Several homes', parcel: 'Vacant land' }[what],
      // One year for several dwellings isn't said to be any one's.
      year: homes === 1 ? row.YearBuilt : null, assessed: (land || 0) + (building || 0), land, building,
    }, today);
    if (made) rows.parcels.add(row.PARCELNUMBER);
    return made;
  },
  facts: { year_built: 'YearBuilt', assessed_value: ['LandValue', 'ImprovementValue'], assessed_land_value: 'LandValue', assessed_building_value: 'ImprovementValue' },
});
