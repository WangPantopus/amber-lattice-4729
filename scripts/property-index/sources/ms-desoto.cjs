'use strict';
// DeSoto County, Mississippi (Southaven, Olive Branch): "Parcels 2026", which the county's GIS department posts for free download with no terms (read December
// 22, 2026). Address, acres, zoning and the assessor's appraised value. No use, year built, size, bedrooms or baths. The layer's city and ZIP
// are the owner's, so ZIPs come from Pantopus's address registry. Its split of a building's value into class 1 and class 2, and its assessed value, say
// whether the owner lives there (Mississippi taxes those homes in a class of their own), so neither is asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { positive } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['28033', 'DeSoto County'];

module.exports = oneLayer({
  fips: FIPS, state: 'MS', name: COUNTY, publisher: COUNTY, dataset: '2026 parcels', source: 'ms-desoto',
  layer: 'https://services6.arcgis.com/4Zxj9BGpFPVGgwpo/arcgis/rest/services/Parcels_2026/FeatureServer/11',
  columns: ['PIN', 'FULL_ADDR', 'ACREAGE', 'LANDVALUE', 'TOT_APVAL', 'Zoning'],
  place: true,
  least: 65000,
  // The year's parcels are posted as a new layer.
  stale_after_days: 730,
  key: (row) => String(row.PIN || '').replace(/\s+/g, ' ').trim(),
  record: (row, { today, pieces }) => {
    const [total, land] = [positive(row.TOT_APVAL), positive(row.LANDVALUE)];
    const building = total && land && total > land ? total - land : null;
    // Nothing here says what a building is for, but its zoning: homes and farms, or C and M, shops and works.
    const kind = building ? [/^(?:C-|M-|O|PBP)/.test(row.Zoning || '') ? 'other' : 'property', null] : ['parcel', null];
    return homeRecord({
      fips: FIPS, county: COUNTY, number: String(row.PIN).replace(/\s+/g, ' ').trim(), line: row.FULL_ADDR, kind: () => kind, zoning: row.Zoning, market: total, land, building, drawnAcres: pieces === 1 ? row.ACREAGE : null,
    }, today);
  },
  facts: { market_value: 'TOT_APVAL', market_land_value: 'LANDVALUE', market_building_value: ['TOT_APVAL', 'LANDVALUE'], lot_acres: 'ACREAGE', zoning: 'Zoning' },
});
