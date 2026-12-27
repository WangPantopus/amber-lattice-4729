'use strict';
// Nebraska counties from their parcels' own map layer (read December 22, 2026). Nebraska values a home at its full market value.
//   Cass (Plattsmouth): the county's parcels from its Assessor's records, with class, values, size and the last sale, and no limit on use stated on them or on the county's own pages
//   Washington (Blair, Fort Calhoun): the county's parcels as the Papio-Missouri River Natural Resources District posts them, with class, values, year built and size, and no limit on use stated either
// Cass's years built and Washington's last sales come from the state's yearly file of the same parcels, by parcel number. The rest of Nebraska is read from that file (ne-parcels.cjs).
// No bedrooms or baths. The owner's columns are never asked for.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { countyRows } = require('./ne-parcels.cjs');

// The state's property classes (350 NAC 10-004): what stands on the land, and what it's used for.
const USES = { '01': 'Residential', '02': 'Multi-family', '03': 'Commercial', '04': 'Industrial', '05': 'Agricultural', '06': 'Recreational', '07': 'Mobile home' };
function classOf(status, use) {
  if (status === '02') return ['parcel', null];
  if (use === '07') return ['property', 'mobile_home'];
  if (use === '02') return ['building', 'multi_unit'];
  return ['01', '05', '06'].includes(use) ? ['property', null] : ['other', null];
}
const two = (code) => String(code ?? '').padStart(2, '0');
const sum = (...columns) => ({ columns, of: (row) => columns.reduce((total, name) => total + (Number(row[name]) || 0), 0) || null });

// The state's rows for the county being built, by parcel number: what one of its columns says of a row here.
let held = null;
const holds = (code) => async (work) => { held = (await countyRows(work, code, new Date().toISOString().slice(0, 10))).rows; };
const state = (name, id) => ({ columns: [id], from: [name], of: (row) => held.get(String(row[id] ?? '').trim())?.[name] });

module.exports = severalLayers('ne-counties', [
  mapped({
    fips: '31025', state: 'NE', name: 'Cass County', publisher: 'Cass County', dataset: 'tax parcels',
    layer: 'https://services3.arcgis.com/oIhWXTph9P1clNT3/arcgis/rest/services/Tax_Parcel/FeatureServer/0', zones: () => censusZones('680', '683', '684'), least: 10000, before: holds('025'),
    number: 'PID', line: 'SitusAddress', city: 'SitusCity', zip: 'SitusZipcode', drawnAcres: 'GISAcres', market: 'PropertyValue', land: sum('LandValue', 'AgLandValue'), building: sum('BuildingValue', 'ImprovementValue'), year: state('BuildingYear', 'PID'), sqft: 'FloorArea',
    sale: { price: 'SaleAmount', date: 'SaleDate', good: { columns: ['Usability'], of: (row) => Number(row.Usability) === 1 } },
    kind: { columns: ['ClassCodeStatus', 'ClassCodeUse', 'MobileHome'], of: (row) => (row.MobileHome === 'Y' ? ['property', 'mobile_home'] : classOf(row.ClassCodeStatus, row.ClassCodeUse)) },
    words: { columns: ['ClassCodeStatus', 'ClassCodeUse'], of: (row) => (row.ClassCodeStatus === '02' ? 'Vacant land' : USES[row.ClassCodeUse] || null) },
  }),
  mapped({
    fips: '31177', state: 'NE', name: 'Washington County', publisher: 'Washington County and the Papio-Missouri River Natural Resources District', dataset: 'tax parcels',
    layer: 'https://services1.arcgis.com/VthbbMDEQLq4F9GE/arcgis/rest/services/WashingtonParcels/FeatureServer/0', read: { oid: 'FID', pageSize: 1000 }, zones: () => censusZones('680', '681'), areas: '102704', least: 8500, before: holds('177'),
    number: 'ParcelID', line: ['SITUS_Num', 'SITUS_Dir', 'SITUS_St', 'SITUS_Suf'], city: 'SITUS_City', zip: 'SITUS_Zip', acres: 'LegalAcres', market: 'TotalVal', land: 'LandVal', building: sum('BuildVal', 'ImproveVal'), year: 'Year_Built', sqft: 'Floor_Area',
    sale: { price: state('Sales_Value', 'ParcelID'), date: state('Sales_Date', 'ParcelID') },
    kind: { columns: ['CC_Status', 'CC_Use', 'MobileHome'], of: (row) => (row.MobileHome === 'Y' ? ['property', 'mobile_home'] : row.CC_Use ? classOf(two(row.CC_Status), two(row.CC_Use)) : ['property', null]) },
    words: { columns: ['CC_Status', 'CC_Use'], of: (row) => (two(row.CC_Status) === '02' ? 'Vacant land' : USES[two(row.CC_Use)] || null) },
  }),
]);
