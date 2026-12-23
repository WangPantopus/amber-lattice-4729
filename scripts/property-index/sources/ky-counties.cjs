'use strict';
// Kentucky counties whose Property Valuation Administrator, or whose county, posts a parcel layer that anyone may use. Most of the state's administrators sell their data or keep it behind terms nobody could read.
//   Simpson (Franklin): the Administrator's own "Public Access Parcels" of 2026, "for general reference only" (read December 23, 2026), with year built, stories, the building's area, what kind of home it is and lot
// No values, bedrooms, baths or sales. Its name, address lines, city, state and ZIP are the owner's and are never asked for.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const SIMPSON = {
  'Single Family': ['property', 'house', 'Single-family home'], Townhouse: ['property', 'townhouse', 'Townhouse'], Duplex: ['building', 'multi_unit', 'Duplex'], '4 Plex': ['building', 'multi_unit', 'Fourplex'], '8+ Plex': ['building', 'apartment', 'Apartments'],
  Apartment: ['building', 'apartment', 'Apartments'], Church: ['other', null, null], Office: ['other', null, null], 'Garage/Storage': ['other', null, null],
};
const simpson = (row) => SIMPSON[String(row.ResidenceT ?? '').trim()] || [String(row.Commercial ?? '').trim() ? 'other' : 'property', null, null];

module.exports = severalLayers('ky-counties', [
  mapped({
    fips: '21213', state: 'KY', name: 'Simpson County', publisher: 'Simpson County Property Valuation Administrator', dataset: 'public access parcels',
    layer: 'https://services6.arcgis.com/P3u2F80lQaN3sLkC/arcgis/rest/services/Public_Access_Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('421', '420', '422', '370'), least: 7100,
    number: 'PIDN', line: 'Property_L', acres: 'Acres', year: 'Year_Const', sqft: 'Area', stories: { columns: ['Structure'], of: (row) => ({ '1 Story': 1, '1 1/2 Story': 1.5, '2 Story': 2, '2 1/2 Story': 2.5, '3 Story': 3 }[String(row.Structure ?? '').trim()] || null) },
    kind: { columns: ['ResidenceT', 'Commercial'], of: (row) => simpson(row).slice(0, 2) }, words: { columns: ['ResidenceT'], of: (row) => simpson(row)[2] },
  }),
]);
