'use strict';
// Missouri counties from their parcels' own map layer (all read December 22, 2026):
//   Platte (Kansas City north of the river, Platte City, Parkville): the county GIS office's parcels
//   Newton (Neosho, Joplin's south): the county's parcels on the City of Joplin's account. Its assessments are from before the 2025 reassessment, so they're left out
// Neither limits use, on the layer or on the county's own pages. Address and acres, and nothing about the house. The owner's columns are never asked for.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

module.exports = severalLayers('mo-counties', [
  mapped({
    fips: '29165', state: 'MO', name: 'Platte County', publisher: 'Platte County', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/KmJDXpGrpwi7VXID/arcgis/rest/services/GovBuilt_Parcels/FeatureServer/30', zones: () => censusZones('640', '641', '644'), least: 34000,
    number: 'PARCELNUM', line: 'SITUS_Address', acres: 'LANDACRES', drawnAcres: 'CALCACRES',
  }),
  mapped({
    fips: '29145', state: 'MO', name: 'Newton County', publisher: 'Newton County and the City of Joplin', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/5olyYd7fCfTTiVp8/arcgis/rest/services/Newton_Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('648', '657', '658'), least: 14000, slow: true,
    number: 'parcel_no', line: 'sit_stnm', acres: 'acres',
  }),
]);
