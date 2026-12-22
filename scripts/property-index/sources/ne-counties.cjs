'use strict';
// Nebraska counties from their parcels' own map layer (read December 22, 2026). Nebraska values a home at its full market value.
//   Cass (Plattsmouth): the county's parcels from its Assessor's records, with class, values, size and the last sale, and no limit on use stated on them or on the county's own pages
// No year built, bedrooms or baths. The owner's columns are never asked for.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

// The state's property classes (350 NAC 10-004): what stands on the land, and what it's used for.
const USES = { '01': 'Residential', '02': 'Multi-family', '03': 'Commercial', '04': 'Industrial', '05': 'Agricultural', '06': 'Recreational', '07': 'Mobile home' };
function classOf(status, use) {
  if (status === '02') return ['parcel', null];
  if (use === '07') return ['property', 'mobile_home'];
  if (use === '02') return ['building', 'multi_unit'];
  return ['01', '05', '06'].includes(use) ? ['property', null] : ['other', null];
}
const sum = (...columns) => ({ columns, of: (row) => columns.reduce((total, name) => total + (Number(row[name]) || 0), 0) || null });

module.exports = severalLayers('ne-counties', [
  mapped({
    fips: '31025', state: 'NE', name: 'Cass County', publisher: 'Cass County', dataset: 'tax parcels',
    layer: 'https://services3.arcgis.com/oIhWXTph9P1clNT3/arcgis/rest/services/Tax_Parcel/FeatureServer/0', zones: () => censusZones('680', '683', '684'), least: 10000,
    number: 'PID', line: 'SitusAddress', city: 'SitusCity', zip: 'SitusZipcode', drawnAcres: 'GISAcres', market: 'PropertyValue', land: sum('LandValue', 'AgLandValue'), building: sum('BuildingValue', 'ImprovementValue'), sqft: 'FloorArea',
    sale: { price: 'SaleAmount', date: 'SaleDate', good: { columns: ['Usability'], of: (row) => Number(row.Usability) === 1 } },
    kind: { columns: ['ClassCodeStatus', 'ClassCodeUse', 'MobileHome'], of: (row) => (row.MobileHome === 'Y' ? ['property', 'mobile_home'] : classOf(row.ClassCodeStatus, row.ClassCodeUse)) },
    words: { columns: ['ClassCodeStatus', 'ClassCodeUse'], of: (row) => (row.ClassCodeStatus === '02' ? 'Vacant land' : USES[row.ClassCodeUse] || null) },
  }),
]);
