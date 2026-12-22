'use strict';
// Georgia counties with an open parcel layer and an open address list, and nothing else in either (read December 22, 2026). Their assessors post values, buildings and sales one home at
// a time, on a site that turns scripts away.
//   Muscogee (Columbus): the Columbus Consolidated Government's own map server, "made available ... as a public resource ... for reference purposes only". Its addresses don't
//     say which parcel they're on, so each is matched to the parcel it stands on. A table on that server named as internal isn't read
// Address, ZIP and lot, measured from the map.

const path = require('node:path');
const { severalLayers } = require('../lib/one-layer.cjs');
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
]);
