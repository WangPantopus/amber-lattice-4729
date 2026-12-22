'use strict';
// Idaho counties from parcel layers on their own ArcGIS Online accounts, with only disclaimers stated (both read December 22, 2026). Idaho keeps sale prices private, and Idaho Code 74-120
// bars using public records as a mailing or telephone list. Owner, mailing, homeowner's exemption and tax bill columns are never asked for.
//   Minidoka (Rupert): the county's parcels, with address, assessed value (full market value by law) and lot
//   Bonner (Sandpoint): the county's parcels and the addresses of its buildings, each matched to the parcel it stands on, with the lot measured from the map
// No year built, size, bedrooms or baths.

const path = require('node:path');
const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressPoints, addressesByPlace } = require('../lib/address-lists.cjs');

const BONNER = 'https://services3.arcgis.com/nr9kxNhUQUSKQoEO/arcgis/rest/services/Bonner_County_Base_Data/FeatureServer/';

let addresses = null;
module.exports = severalLayers('id-counties', [
  mapped({
    fips: '16067', state: 'ID', name: 'Minidoka County', publisher: 'Minidoka County', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/0PbkQ9BQ4T40skX2/arcgis/rest/services/EDITPARCELS_TSB_DE_PIN_ExportFeatures83/FeatureServer/0', zones: () => censusZones('833'), areas: '2242', least: 5000,
    number: 'PARCEL_ID', line: 'PropStr', city: 'PropCity', zip: 'PropZip', market: 'LastAsmValue', acres: 'LglAcres',
  }),
  {
    fips: '16017', state: 'ID', name: 'Bonner County', publisher: 'Bonner County', dataset: 'parcels and addresses of June 2025',
    layer: `${BONNER}3`,
    columns: ['pin'],
    read: { oid: 'objectid' },
    zones: () => censusZones('838'),
    areas: '2243',
    slow: true,
    least: 22000,
    before: async (work) => {
      const dir = path.join(work, 'id-counties', '16017');
      const points = await addressPoints(path.join(dir, 'points.jsonl.gz'), `${BONNER}0`, { columns: ['fulladdr'], options: { oid: 'objectid' }, line: (row) => row.fulladdr });
      addresses = await addressesByPlace(path.join(dir, 'shapes.jsonl.gz'), `${BONNER}3`, { field: 'pin', points, read: { oid: 'objectid' } });
    },
    key: (row) => row.pin,
    record: (row, { today }) => parcelRecords({ fips: '16017', county: 'Bonner County', number: row.pin, kind: () => ['property', null], drawnSqft: row.area }, addresses.get(String(row.pin).trim()) || [], today),
    facts: { lot_sqft: 'its shape' },
  },
]);
