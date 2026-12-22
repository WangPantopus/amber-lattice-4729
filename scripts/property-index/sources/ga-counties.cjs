'use strict';
// Georgia counties with an open parcel layer (all read December 22, 2026). Their assessors post buildings and sales one home at a time, on a site that turns scripts away.
//   Muscogee (Columbus): the Columbus Consolidated Government's own map server, "made available ... as a public resource ... for reference purposes only". Its addresses don't
//     say which parcel they're on, so each is matched to the parcel it stands on. A table on that server named as internal isn't read
//   Carroll (Carrollton, Villa Rica): the county's parcels on the City of Carrollton's account, with market value
//   Walton (Monroe, Loganville): the county's parcels on the City of Monroe's account, with market value
//   Bulloch (Statesboro), Spalding (Griffin): each county's own parcels
//   No limit on use is stated on the last four or on their counties' own pages
// Address, ZIP and lot, measured from the map in Muscogee and Spalding. Columns that say whether a home has its owner's homestead exemption are never asked for.

const path = require('node:path');
const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressPoints, addressesByPlace } = require('../lib/address-lists.cjs');

const COLUMBUS = 'https://ccggisprod.columbusga.org/server/rest/services/';

let addresses = null;
module.exports = severalLayers('ga-counties', [
  {
    fips: '13215', state: 'GA', name: 'Muscogee County', publisher: 'Columbus Consolidated Government', dataset: 'parcels and addresses',
    layer: `${COLUMBUS}TaxAssessors/CurrentYear/MapServer/20`,
    columns: ['TaxPIN', 'GISAcreage'],
    least: 55000,
    before: async (work) => {
      const dir = path.join(work, 'ga-counties', '13215');
      const points = await addressPoints(path.join(dir, 'points.jsonl.gz'), `${COLUMBUS}Base/MapServer/0`, {
        // The line has the unit in it: "123 MAIN ST APT 4".
        columns: ['Address', 'ZipCode', 'ZipCodeCity'], line: (row) => row.Address, city: (row) => row.ZipCodeCity, zip: (row) => row.ZipCode,
      });
      addresses = await addressesByPlace(path.join(dir, 'shapes.jsonl.gz'), `${COLUMBUS}TaxAssessors/CurrentYear/MapServer/20`, { field: 'TaxPIN', points });
    },
    key: (row) => row.TaxPIN,
    record: (row, { today, pieces }) => parcelRecords({ fips: '13215', county: 'Muscogee County', number: row.TaxPIN, kind: () => ['property', null], drawnAcres: pieces === 1 ? row.GISAcreage : null }, addresses.get(String(row.TaxPIN).trim()) || [], today),
    facts: { lot_acres: 'GISAcreage' },
  },
  mapped({
    fips: '13045', state: 'GA', name: 'Carroll County', publisher: 'Carroll County and the City of Carrollton', dataset: 'parcels',
    layer: 'https://services1.arcgis.com/T9kPZugHsZ2SNOXt/arcgis/rest/services/COUNTY_PARCEL/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('301', '302'), least: 35000,
    number: 'Parcel_no', line: ['HOUSE_NO', 'STDIRECT', 'STREET_NAM', 'STTYPE'], unit: 'UNIT', market: 'CURR_VAL', acres: 'TOTALACRES',
  }),
  mapped({
    fips: '13297', state: 'GA', name: 'Walton County', publisher: 'Walton County and the City of Monroe', dataset: 'parcels',
    layer: 'https://services9.arcgis.com/tX7O9qMhrJRPSGto/arcgis/rest/services/County_Parcels/FeatureServer/1', read: { oid: 'FID' }, zones: () => censusZones('300', '306'), least: 28000,
    number: 'Parcel_No', line: ['house_no', 'stdirect', 'street_nam', 'sttype'], market: 'curr_val', acres: 'totalacres',
  }),
  mapped({
    fips: '13031', state: 'GA', name: 'Bulloch County', publisher: 'Bulloch County', dataset: 'parcels',
    layer: 'https://services6.arcgis.com/XxfLDid4CNOqpdhy/arcgis/rest/services/Bullochparcels_CAMA/FeatureServer/1325', read: { oid: 'OBJECTID_12' }, zones: () => censusZones('304', '303'), least: 20000,
    number: 'PARCEL_NO', line: ['HOUSE_NO', 'STREET_NAM', 'STTYPE'], acres: 'ACRES',
  }),
  mapped({
    fips: '13255', state: 'GA', name: 'Spalding County', publisher: 'Spalding County', dataset: 'parcels',
    layer: 'https://services5.arcgis.com/IBG8fFojdkoiHAvQ/arcgis/rest/services/Parcels_Public_View/FeatureServer/1', zones: () => censusZones('302'), areas: '2240', least: 18000,
    number: 'PARCEL_ID', line: 'ADDRESS',
  }),
]);
