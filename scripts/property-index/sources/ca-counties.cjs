'use strict';
// California counties from parcel layers on their own ArcGIS Online accounts, with only disclaimers stated (all read December 22, 2026). Assessed values are Proposition 13's: a home's price
// when it was last bought, raised by at most 2% a year. Owner and mailing columns and the homeowner's exemption, which says who lives there, are never asked for.
//   Imperial (El Centro, Brawley): the county's parcels with the Assessor's roll
//   Del Norte (Crescent City): the county's parcels with the Assessor's roll, "for public and private use"
//   Trinity (Weaverville): the county's parcels, "available for use by anyone"
// Address, lot and, in the first two, value. No year built, size, bedrooms, baths or sales.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

/** Land and building, added up. */
const both = (land, building) => ({ columns: [land, building], of: (row) => (Number(row[land]) || 0) + (Number(row[building]) || 0) || null });

module.exports = severalLayers('ca-counties', [
  mapped({
    fips: '06025', state: 'CA', name: 'Imperial County', publisher: 'County of Imperial', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/RomaVqqozKczDNgd/arcgis/rest/services/Parcels_07272022/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('922'), areas: '2230', least: 40000,
    number: 'APN', line: ['SitusNum', 'Situs_Dirx', 'Situs_St'], unit: 'SitusApt', zip: 'Sit_Zip', assessed: both('Land', 'Imp_'), land: 'Land', building: 'Imp_', acres: 'Acres', code: 'LandUse1',
  }),
  mapped({
    fips: '06105', state: 'CA', name: 'Trinity County', publisher: 'County of Trinity', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/32siQkg0O6da8zFF/arcgis/rest/services/Parcel_Service/FeatureServer/0', zones: () => censusZones('960', '955'), least: 6000,
    number: 'APN', line: ['STREET_NUMBER', 'STREET_NAME', 'STREET_TYPE'], city: 'POST_OFFICE', zip: 'ZIP_CODE', acres: 'LOT_ACRES', drawnAcres: 'GIS_ACRES', zoning: 'ZONING',
  }),
  mapped({
    fips: '06015', state: 'CA', name: 'Del Norte County', publisher: 'County of Del Norte', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/IkUDY1vRIUWiVvcz/arcgis/rest/services/Parcels_20241125/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('955'), areas: '2225', least: 7000,
    // AddressStr, AddressCit and AddressZip are where the tax bill goes.
    number: 'Asmt', line: ['StreetNum', 'StreetDire', 'Street', 'StreetType'], city: 'Community', zip: 'Zip', assessed: 'TotalAsses', land: 'Land', building: 'Structure',
  }),
]);
