'use strict';
// Arizona counties from parcel layers on their own ArcGIS Online accounts (all read December 22, 2026). The full cash value is the assessor's market value; Arizona's legal class and
// limited value, which say how a home is lived in and taxed, are never asked for, nor owner and mailing columns. No year built, size, bedrooms or baths.
//   Cochise (Sierra Vista): the county GIS office's parcels with their tax roll, "as is"
//   Navajo (Show Low, Winslow): the county's parcels, CC BY 4.0, credited on the data sources page
//   Santa Cruz (Nogales): the Assessor's parcels, with no limit on use stated on them or on the county's own pages

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped, wholeAddress } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

module.exports = severalLayers('az-counties', [
  mapped({
    fips: '04003', state: 'AZ', name: 'Cochise County', publisher: 'Cochise County', dataset: 'parcels and tax roll',
    layer: 'https://services6.arcgis.com/Yxem0VOcqSy8T6TE/arcgis/rest/services/Cad_Parcel_TaxInfo/FeatureServer/0', zones: () => censusZones('856'), least: 40000,
    number: 'apn', line: 'situs_address', market: 'fcv', valueYear: 'tax_year', acres: 'acres',
  }),
  mapped({
    fips: '04017', state: 'AZ', name: 'Navajo County', publisher: 'Navajo County', dataset: 'parcels (CC BY 4.0)',
    layer: 'https://services.arcgis.com/cghC2lEIpJ2TRrs5/arcgis/rest/services/Parcels/FeatureServer/0', zones: () => censusZones('859', '860', '865'), least: 35000,
    number: 'APN', line: 'SitusAddress', acres: 'Acreage',
    kind: { columns: ['BuildingCount'], of: (row) => [row.BuildingCount > 0 ? 'property' : 'parcel', null] },
  }),
  mapped({
    fips: '04023', state: 'AZ', name: 'Santa Cruz County', publisher: 'Santa Cruz County Assessor', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/ZrefO5k0ipEAOFhn/arcgis/rest/services/Parcels_Tile/FeatureServer/0', zones: () => censusZones('856'), least: 12000,
    number: 'APN', ...wholeAddress('SITEADDR', 'AZ', ['Rio Rico', 'Nogales', 'Tubac', 'Patagonia', 'Sonoita', 'Elgin', 'Tumacacori', 'Amado']), land: 'LANDVAL', building: 'IMPVAL', market: { columns: ['LANDVAL', 'IMPVAL'], of: (row) => (Number(row.LANDVAL) || 0) + (Number(row.IMPVAL) || 0) || null }, valueYear: 'TaxYear', acres: 'Acreage',
  }),
]);
