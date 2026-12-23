'use strict';
// Kentucky counties whose Property Valuation Administrator, or whose county, posts a parcel layer that anyone may use. Most of the state's administrators sell their data or keep it behind terms nobody could read.
//   Simpson (Franklin): the Administrator's own "Public Access Parcels" of 2026, "for general reference only" (read December 23, 2026), with year built, stories, the building's area, what kind of home it is and lot
//   Shelby (Shelbyville): the county's parcels as the Triple S Planning Commission posts them "for public use", with address, and lot measured on the map (read December 23, 2026)
//   Pulaski (Somerset): the Administrator's parcels of October 2025 as the county's 911 center posts them, no terms stated, with kind of home, year built, size, assessed value, last sale and lot (read
//     December 23, 2026)
//   Boyd (Ashland): the Administrator's parcels of October 2024 on the City of Ashland's account, about half the county, no terms stated, with use, year built and lot (read December 23, 2026)
//   Meade (Brandenburg): the county's lot lines and 911 addresses as its 911 center posts them, "as is", with address and lot (read December 23, 2026)
// Values and sales only in Pulaski, and no bedrooms or baths. Simpson's and Meade's name, address lines, city, state and ZIP are the owner's and are never asked for, nor Boyd's taxable value.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const SIMPSON = {
  'Single Family': ['property', 'house', 'Single-family home'], Townhouse: ['property', 'townhouse', 'Townhouse'], Duplex: ['building', 'multi_unit', 'Duplex'], '4 Plex': ['building', 'multi_unit', 'Fourplex'], '8+ Plex': ['building', 'apartment', 'Apartments'],
  Apartment: ['building', 'apartment', 'Apartments'], Church: ['other', null, null], Office: ['other', null, null], 'Garage/Storage': ['other', null, null],
};
/** "BELLE LANE   123": the house number ends the line. A road's own number ("KY HWY 53") is no house's. */
const numberLast = (column) => ({ columns: [column], of: (row) => {
  const [, street, number] = /^(.*[A-Z].*?)\s+(\d+[A-Z]?)$/.exec(String(row[column] ?? '').trim().toUpperCase()) || [];
  return number && !/\b(?:HWY|HIGHWAY|KY|US|ROUTE|RT|I)$/.test(street) ? `${number} ${street}` : '';
} });
/** Pulaski's own words for a building, over its land's use: "SINGLE FAMIL", "MOBILE HOME", "TRI-PLEX". */
const PULASKI = {
  'SINGLE FAMIL': ['property', 'house', 'Single-family home'], 'MOBILE HOME': ['property', 'mobile_home', 'Manufactured home'], TOWNHOUSE: ['property', 'townhouse', 'Townhouse'], DUPLEX: ['building', 'multi_unit', 'Duplex'], 'TRI-PLEX': ['building', 'multi_unit', 'Triplex'],
  FOURPLEX: ['building', 'multi_unit', 'Fourplex'], APARTMENT: ['building', 'apartment', 'Apartments'], APARTMENTS: ['building', 'apartment', 'Apartments'], SEASONAL: ['property', 'house', 'Seasonal home'], COTTAGE: ['property', 'house', 'Cottage'], CONDO: ['property', null, 'Condominium'],
  'GAR/LIV': ['property', null, null], 'NOT LIVEABLE': ['property', null, null], 'NOT LIVABLE': ['property', null, null], CAMPER: ['property', null, null], OTHER: ['property', null, null], '': ['property', null, null],
};
const pulaski = (row) => {
  if (/^Vacant/.test(row.ImprovedSt || '')) return ['parcel', null, 'Vacant land'];
  return PULASKI[String(row.BuildingTy ?? '').trim().toUpperCase()] || (/^(?:GARAGE|STORAGE|CARPORT|UTILITY BUIL)/i.test(row.BuildingTy || '') && /^[RF]\b/.test(row.LandUseCod || '') ? ['property', null, null] : ['other', null, null]);
};
const MEADE = 'https://services1.arcgis.com/ufOeQWjwz5JyJXKQ/arcgis/rest/services/Meade_Co_KY_Addresses_Roads_Lot_Lines_WFL1/FeatureServer/';
const simpson = (row) => SIMPSON[String(row.ResidenceT ?? '').trim()] || [String(row.Commercial ?? '').trim() ? 'other' : 'property', null, null];

module.exports = severalLayers('ky-counties', [
  mapped({
    fips: '21213', state: 'KY', name: 'Simpson County', publisher: 'Simpson County Property Valuation Administrator', dataset: 'public access parcels',
    layer: 'https://services6.arcgis.com/P3u2F80lQaN3sLkC/arcgis/rest/services/Public_Access_Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('421', '420', '422', '370'), least: 7100,
    number: 'PIDN', line: 'Property_L', acres: 'Acres', year: 'Year_Const', sqft: 'Area', stories: { columns: ['Structure'], of: (row) => ({ '1 Story': 1, '1 1/2 Story': 1.5, '2 Story': 2, '2 1/2 Story': 2.5, '3 Story': 3 }[String(row.Structure ?? '').trim()] || null) },
    kind: { columns: ['ResidenceT', 'Commercial'], of: (row) => simpson(row).slice(0, 2) }, words: { columns: ['ResidenceT'], of: (row) => simpson(row)[2] },
  }),
  mapped({
    fips: '21211', state: 'KY', name: 'Shelby County', publisher: 'Shelby County and the Triple S Planning Commission', dataset: 'parcels',
    layer: 'https://services2.arcgis.com/VqPd1Ybcc46AvijK/arcgis/rest/services/Parcels_Service/FeatureServer/0', read: { pageSize: 1000 }, zones: () => censusZones('400', '403', '406'), areas: '2246', least: 15200,
    number: 'PARCEL_ID', line: numberLast('Location'),
  }),
  // The Administrator's codes for a sale aren't explained. One of them, K, marks prices several times what the parcel is worth: several sold together, so it isn't read as this home's.
  mapped({
    fips: '21199', state: 'KY', name: 'Pulaski County', publisher: 'Pulaski County Property Valuation Administrator and Pulaski County 911', dataset: 'parcels of October 2025',
    layer: 'https://services9.arcgis.com/2rJXfGpU7WMGx1RV/arcgis/rest/services/Parcels_10_2025/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('425', '426', '404'), slow: true, asOf: () => '2025-10-31', least: 26000,
    number: 'PARCEL_ID', line: { columns: ['StreetNumb', 'StreetName'], of: (row) => (Number.parseInt(row.StreetNumb, 10) > 0 ? `${String(row.StreetNumb).trim()} ${row.StreetName ?? ''}` : '') },
    year: 'YearBuilt', sqft: 'TotalFinis', assessed: 'TotalValue', land: { columns: ['TotalLandV', 'TotalYardI'], of: (row) => (Number(row.TotalLandV) || 0) || null }, building: 'TotalBuild', drawnAcres: 'ACRES',
    kind: { columns: ['LandUseCod', 'BuildingTy', 'ImprovedSt'], of: (row) => pulaski(row).slice(0, 2) }, words: { columns: ['LandUseCod', 'BuildingTy', 'ImprovedSt'], of: (row) => pulaski(row)[2] },
    sale: { price: { columns: ['SalePrice', 'Instrument', 'NALCode'], of: (row) => (/^(?:WB|AD|CAD|DC|QC|CT)\b/.test(row.Instrument || '') || row.NALCode === 'K' ? null : row.SalePrice) }, date: 'SaleDate' },
  }),
  mapped({
    fips: '21019', state: 'KY', name: 'Boyd County', publisher: 'Boyd County Property Valuation Administrator and the City of Ashland', dataset: 'parcels of October 2024, in and around Ashland',
    layer: 'https://services5.arcgis.com/5FuqXDDWUwSxApN0/arcgis/rest/services/Ashland_Parcels/FeatureServer/137', zones: () => censusZones('411'), slow: true, least: 7500,
    number: 'PARCEL_ID', line: 'property_a', year: 'built', drawnAcres: 'Drawn_AC',
    kind: { columns: ['CLASS', 'built'], of: (row) => (/^(?:RES|FARM|MOBILE|UNKNOWN|$)/.test(String(row.CLASS ?? '').trim()) ? [Number(row.built) > 0 ? 'property' : 'parcel', null] : ['other', null]) },
    words: { columns: ['CLASS', 'built'], of: (row) => (/^RES/.test(row.CLASS || '') ? (Number(row.built) > 0 ? 'Residential' : 'Vacant land') : null) },
  }),
  mapped({
    fips: '21163', state: 'KY', name: 'Meade County', publisher: 'Meade County 911', dataset: 'lot lines and 911 addresses',
    layer: `${MEADE}5`, read: { oid: 'FID' }, zones: () => censusZones('401', '400', '402'), least: 11800,
    number: 'PIDN', drawnAcres: 'ACRES',
    list: {
      layer: `${MEADE}0`, columns: ['FULLADDRES', 'UNIT', 'Post_Comm', 'ZIPCODE', 'ADDTYPE'], line: (row) => row.FULLADDRES, unit: (row) => String(row.UNIT ?? '').replace(/^(?:APT|UNIT|LOT|STE)\.?\s*/i, ''), city: (row) => row.Post_Comm,
      use: (row) => (/^(?:RESIDENTIAL|SINGLE FAMILY|CONST SFD)$/.test(row.ADDTYPE || '') ? 'home' : 'other'), options: { oid: 'OBJECTID_12', where: "ADDTYPE <> 'OUTSIDE COUNTY'" },
    },
  }),
]);
