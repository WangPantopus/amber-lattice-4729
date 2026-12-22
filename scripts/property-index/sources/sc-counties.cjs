'use strict';
// South Carolina counties from parcel layers on their own, or their county seat's, ArcGIS Online accounts (all read December 22, 2026). Owner and mailing columns are never asked for, nor
// the assessed and taxable values, class counts and class words, which say whether the owner lives there (South Carolina assesses those homes at 4%, others at 6%).
//   Florence: the county's tax parcels, on the City of Florence's account, with lot
//   Newberry: the county's parcels, with lot, and market value and year built on part of them
//   Barnwell: the county's parcel data, with market values, and size and year built on part of it. Its columns for rooms are empty
//   Hampton: the county's parcels, with market value
// No limit on use is stated on any of them or on the county's own pages. No bedrooms, baths or sales.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

/** "26,900" as a number. */
const plain = (column) => ({ columns: [column], of: (row) => Number(String(row[column] ?? '').replace(/,/g, '')) || null });
const sum = (...columns) => ({ columns, of: (row) => columns.reduce((total, name) => total + (Number(row[name]) || 0), 0) || null });

module.exports = severalLayers('sc-counties', [
  mapped({
    fips: '45041', state: 'SC', name: 'Florence County', publisher: 'Florence County and the City of Florence', dataset: 'tax parcels',
    layer: 'https://services1.arcgis.com/40L6yX6OtdCifNez/arcgis/rest/services/County_Tax_Parcel/FeatureServer/0', zones: () => censusZones('295', '291'), least: 40000,
    number: 'TMS', line: { columns: ['ADDR_SITE'], of: (row) => String(row.ADDR_SITE ?? '').split(';')[0] }, drawnAcres: 'CALCULATED_ACREAGE', kind: { columns: ['TOTBDGVAL'], of: (row) => [Number(row.TOTBDGVAL) > 0 ? 'property' : 'parcel', null] },
  }),
  mapped({
    fips: '45071', state: 'SC', name: 'Newberry County', publisher: 'Newberry County', dataset: 'parcels',
    layer: 'https://services.arcgis.com/79iRfY7qdh2smreu/arcgis/rest/services/Newberry_Parcels/FeatureServer/1', read: { oid: 'OBJECTID_1' }, zones: () => censusZones('291', '290', '296'), least: 14000,
    number: 'TMS', line: ['Street_Num', 'Street_Nam'], market: 'Tot_Market', year: 'Year_Built', drawnAcres: 'GIS_ACRES',
  }),
  mapped({
    fips: '45011', state: 'SC', name: 'Barnwell County', publisher: 'Barnwell County', dataset: 'parcel data',
    layer: 'https://services8.arcgis.com/qqnlHdXochyJPfSY/arcgis/rest/services/Parcel_Data_Cama/FeatureServer/0', zones: () => censusZones('298', '290'), areas: '2273', least: 6000,
    number: 'Map_Number', line: ['Street_Number_E911', 'Street_Name_E911'], year: 'Year_Built', sqft: 'SqFt_Total', acres: 'Tot_Number_Acres', market: sum('Tot_Market_Acres', 'Tot_Market_Lots', 'Tot_Market_Bldgs'), land: sum('Tot_Market_Acres', 'Tot_Market_Lots'),
    building: 'Tot_Market_Bldgs',
  }),
  mapped({
    fips: '45049', state: 'SC', name: 'Hampton County', publisher: 'Hampton County', dataset: 'parcels',
    layer: 'https://services8.arcgis.com/6eabNhFouHU5vuYk/arcgis/rest/services/AGOL_gdb/FeatureServer/1', zones: () => censusZones('299'), areas: '2273', least: 7000,
    number: 'TMS', line: ['Street_Number_E911', 'Street_Name_E911'], market: plain('Tot_Market_Appr'), acres: plain('Tot_Number_Acres'),
  }),
]);
