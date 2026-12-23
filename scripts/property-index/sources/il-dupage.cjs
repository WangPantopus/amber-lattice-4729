'use strict';
// DuPage County, Illinois (Naperville, Wheaton, Downers Grove): the county GIS division's parcels joined every week to the Supervisor of Assessments' real estate
// file. The Open Geo-Spatial Data License - DuPage County (approved by the County Board April 14, 2015; read December 22, 2026) grants everyone a perpetual,
// royalty-free license to copy, publish and distribute it for any lawful purpose, commercial too, with one line of credit, which every record carries. Address, assessed
// value and lot. What the layer calls "fair cash value" is a third of it, the value Illinois assesses. No year built, size, bedrooms, baths or sales. The billing name and
// address and the exemption codes are never asked for. The county doesn't say what its class letters mean, so none is shown.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['17043', 'DuPage County'];

// Read from what each letter's parcels are: R and L are homes, A apartments, N a condominium's parking spaces and shared land, F farmland, S land with nothing on it, C shops and
// offices, I works. What a building with another letter is isn't said.
function kindOf(letter, built, unit) {
  if (letter === 'R' || letter === 'L') {
    if (!built) return ['parcel', null];
    return unit ? ['unit', 'condo'] : ['property', null];
  }
  if (letter === 'A') return built ? ['building', 'apartment'] : ['parcel', null];
  if (built && !/^[CIN]$/.test(letter)) return [unit ? 'unit' : 'property', null];
  return letter === 'F' || letter === 'S' ? ['parcel', null] : ['other', null];
}

module.exports = oneLayer({
  fips: FIPS, state: 'IL', name: COUNTY, publisher: COUNTY, dataset: 'parcels with real estate', source: 'il-dupage',
  notice: 'Contains information licensed under the Open Geo-Spatial Data License \u2013 DuPage County.',
  layer: 'https://gis.dupageco.org/arcgis/rest/services/DuPage_County_IL/ParcelsWithRealEstateCC/FeatureServer/0',
  columns: ['PIN', 'PROPADDRL1', 'PROPCITY', 'PROPZIP', 'REA017_FCV_TOTAL', 'REA017_FCV_LAND', 'REA017_FCV_IMP', 'REA017_PROP_CLASS', 'ACREAGE', 'ACRE_SOURCE'],
  read: { pageSize: 1000 },
  least: 310000,
  key: (row) => row.PIN,
  record: (row, { today, pieces }) => {
    // "123 MAIN ST # 4B"; "25W123 GENEVA RD" is how the county numbers its country roads.
    const [line, unit] = String(row.PROPADDRL1 || '').split('#');
    const built = row.REA017_FCV_IMP > 0;
    const letter = String(row.REA017_PROP_CLASS || '').trim();
    const [kind, home] = kindOf(letter, built, unit);
    const deeded = /^Legal/.test(row.ACRE_SOURCE || '');
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.PIN, line, unit, city: row.PROPCITY, zip: row.PROPZIP, kind: () => [kind, home],
      words: kind === 'parcel' ? 'Vacant land' : { R: unit ? 'Condominium' : 'Residential', L: unit ? 'Condominium' : 'Residential', A: 'Apartments' }[letter],
      assessed: row.REA017_FCV_TOTAL, land: row.REA017_FCV_LAND, building: row.REA017_FCV_IMP, acres: deeded ? row.ACREAGE : null, drawnAcres: pieces === 1 ? row.ACREAGE : null,
    }, today);
  },
  facts: { assessed_value: 'REA017_FCV_TOTAL', assessed_land_value: 'REA017_FCV_LAND', assessed_building_value: 'REA017_FCV_IMP', lot_acres: 'ACREAGE' },
});
