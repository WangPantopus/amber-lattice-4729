'use strict';
// Orange County, Virginia: the parcels its GIS office and Commissioner of the Revenue keep on the county's own open data service, from the county's appraisal system, "as is" and "for reference only" (read December 22, 2026; an older copy
// of 2018 was marked for internal use). Address, class, the county's appraised values (full market value by law), lot and the last sale; and, since December 23, 2026, the year built, size and bedrooms of its parcel viewer's table of main buildings. No baths. The owner's column is never asked for.

const { oneLayer } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { buildingTable } = require('../lib/building-table.cjs');

const sum = (...columns) => ({ columns, of: (row) => columns.reduce((total, name) => total + (Number(row[name]) || 0), 0) || null });
// The state's classes: 1 and 2 are single-family homes in town and in the country, 3 more than one family, 5 and 6 farmland and undeveloped land with or without a house.
function kindOf(row) {
  const said = String(row.StateClass ?? '').toUpperCase();
  if (/^SINGLE FAMILY/.test(said)) return row.CrtMainStructures > 0 ? ['property', null] : ['parcel', null];
  if (/^MULT FAMILY/.test(said)) return ['building', 'multi_unit'];
  return /^AGR/.test(said) ? [row.CrtMainStructures > 0 ? 'property' : 'parcel', null] : ['other', null];
}

// The county's public parcel viewer has a table of the main buildings: year, heated square feet and bedrooms.
const homes = buildingTable({ fips: '51137', layer: 'https://gis.orangecountyva.gov/arcgis/rest/services/OrangeGIS/Orange_ParcelViewer/MapServer/64', columns: ['HeatedSqrFeet', 'BedRooms', 'YearBuilt'], parcel: 'PRN', key: 'PRN', least: 13000 });

module.exports = oneLayer({
  source: 'va-orange',
  ...mapped({
    fips: '51137', state: 'VA', name: 'Orange County', publisher: 'Orange County, Virginia', dataset: 'tax parcels',
    layer: 'https://gis.orangecountyva.gov/arcgis/rest/services/PublicOpenData/OCVA_PublicFacing_Parcels_SPNAD83_2011/MapServer/17', read: { outlines: true, pageSize: 1000 }, zones: () => censusZones('225', '229', '227', '230'), areas: '2283', least: 13000, before: homes.before,
    number: 'PIN', line: 'ParcelAddress1', acres: 'TotalAcres', market: 'CrtTotal', land: 'CrtLand', building: sum('CrtMainStructures', 'CrtOtherStructures'), valueYear: 'AssessmentYear', year: homes.says('YearBuilt'), sqft: homes.says('HeatedSqrFeet'), beds: homes.says('BedRooms'), sale: { price: 'LatestSalePrice', date: 'LatestSaleDate' },
    kind: { columns: ['StateClass', 'CrtMainStructures'], of: kindOf },
    words: { columns: ['StateClass', 'CrtMainStructures'], of: (row) => (kindOf(row)[0] === 'parcel' ? 'Vacant land' : /^SINGLE/i.test(row.StateClass || '') ? 'Residential' : /^MULT/i.test(row.StateClass || '') ? 'Multi-family' : /^AGR/i.test(row.StateClass || '') ? 'Farm or undeveloped land' : null) },
  }),
});
