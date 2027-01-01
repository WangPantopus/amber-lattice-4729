'use strict';
// Yolo County, California (Davis, Woodland, West Sacramento): the county GIS office's public parcels with the Assessor's roll, refreshed on Mondays, "provided to the public as a
// courtesy", with no limit on use (read December 22, 2026). Address, use, lot and the roll's land and building values (Proposition 13's). No year built, size,
// bedrooms or sales. The layer's `Name` column isn't explained and is never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['06113', 'Yolo County'];

// The Assessor's use codes.
const HOMES = {
  '010': ['property', 'house'], '013': ['property', 'house'], '014': ['property', 'house'], '490': ['property', 'house'], '016': ['property', 'townhouse'], '011': ['unit', 'condo'], '017': ['property', 'mobile_home'],
  '020': ['building', 'multi_unit'], '021': ['property', null], '491': ['property', null], '030': ['building', 'multi_unit'], '031': ['building', 'multi_unit'], '032': ['building', 'multi_unit'],
};
function kindOf(code, unit) {
  const home = HOMES[code];
  if (home) return home[1] === 'condo' && !unit ? ['property', 'townhouse'] : home;
  if (/^16\d$/.test(code)) return ['building', 'apartment'];
  return /^(?:80\d|49[2-9]|93\d)$/.test(code) ? ['parcel', null] : ['other', null];
}

module.exports = oneLayer({
  fips: FIPS, state: 'CA', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'ca-yolo',
  layer: 'https://gis.yolocounty.gov/ext/rest/services/Public/Parcels_Public/FeatureServer/0',
  columns: ['MPTS_ASMT_NUMBER', 'Situs_Address', 'Situs_SpaceApt', 'CITY', 'ZIP', 'LU_LandUseCode', 'LU_Descr', 'Roll_Land', 'Roll_Structure', 'GIS_Acres', 'Deed_Acres'],
  least: 52000,
  key: (row) => row.MPTS_ASMT_NUMBER,
  record: (row, { today, pieces }) => {
    const code = String(row.LU_LandUseCode || '').trim();
    const [land, building] = [Number(row.Roll_Land) || 0, Number(row.Roll_Structure) || 0];
    const known = Boolean(code);
    const kind = (unit) => (known ? kindOf(code, unit) : building ? ['property', null] : ['parcel', null]);
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.MPTS_ASMT_NUMBER, line: row.Situs_Address, unit: row.Situs_SpaceApt, city: row.CITY, zip: row.ZIP, kind, words: /^Identifier$/.test(row.LU_Descr || '') ? null : row.LU_Descr, code,
      assessed: land + building, land, building, acres: row.Deed_Acres, drawnAcres: pieces === 1 ? row.GIS_Acres : null, shared: code === '011',
    }, today);
  },
  facts: { assessed_value: ['Roll_Land', 'Roll_Structure'], assessed_land_value: 'Roll_Land', assessed_building_value: 'Roll_Structure', lot_acres: ['Deed_Acres', 'GIS_Acres'], county_use_code: 'LU_LandUseCode' },
});
