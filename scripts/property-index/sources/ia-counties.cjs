'use strict';
// Iowa counties from their parcels' own map layer (read December 22, 2026). An Iowa assessment is the property's full market value, by law.
//   Cerro Gordo (Mason City, Clear Lake): the county GIS office's parcels from its Tyler tax system: only "as is" disclaimers are stated
//   Winneshiek (Decorah): the county's parcels, with class and acres, and no limit on use stated on them or on the county's own pages
// Address, value (Cerro Gordo) and acres. No year built, size, bedrooms, baths or sales. The deed and contract holders' columns are never asked for.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const sum = (...columns) => ({ columns, of: (row) => columns.reduce((total, name) => total + (Number(row[name]) || 0), 0) || null });

module.exports = severalLayers('ia-counties', [
  mapped({
    fips: '19033', state: 'IA', name: 'Cerro Gordo County', publisher: 'Cerro Gordo County', dataset: 'tax parcels',
    layer: 'https://services7.arcgis.com/qyyoWTywHfayX67L/arcgis/rest/services/Tax_Parcels_Feature_Service/FeatureServer/0', zones: () => censusZones('504', '506'), least: 18000,
    number: 'PARCELID', line: 'Tyler_FullSitus', city: 'Tyler_SitusCityName', zip: 'Tyler_SitusPostalCode', acres: 'Tyler_FullAcres',
    market: 'Tyler_AssessedTotalValue', land: 'Tyler_AssessedLandValue', building: sum('Tyler_AssessedDwellingValue', 'Tyler_AssessedBuildingValue'),
  }),
  // Its class is a letter: R homes, A farms, C business, I industry. Those with none are exempt.
  mapped({
    fips: '19191', state: 'IA', name: 'Winneshiek County', publisher: 'Winneshiek County', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/IwgfhtT0PgoXVtxM/arcgis/rest/services/WinneshiekParcels/FeatureServer/3', zones: () => censusZones('521', '520', '521'), areas: '102675', least: 7000,
    number: 'PIN', line: 'location', city: 'city', acres: 'grossacres',
    kind: { columns: ['class'], of: (row) => (/^[RA]$/.test(String(row.class ?? '').trim()) ? ['property', null] : ['other', null]) },
    words: { columns: ['class'], of: (row) => ({ R: 'Residential', A: 'Agricultural', C: 'Commercial', I: 'Industrial' }[String(row.class ?? '').trim()] || null) },
  }),
]);
