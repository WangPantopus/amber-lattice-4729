'use strict';
// Texas counties the state's own parcel file leaves out, from their appraisal districts' public map services (all read December 22, 2026). No limit on use is stated on them or on the districts' own pages.
//   Gillespie (Fredericksburg): address, market value and lot
//   Jim Wells (Alice): address and lot
// No year built, size, bedrooms or baths. Owner and mailing columns are never asked for.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped, wholeAddress } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const suite = (row) => /^ST #?([A-Z0-9]+)$/.exec(String(row.situs_street_sufix ?? '').trim())?.[1] || '';

module.exports = severalLayers('tx-counties', [
  mapped({
    fips: '48171', state: 'TX', name: 'Gillespie County', publisher: 'Gillespie Central Appraisal District', dataset: 'parcels',
    layer: 'https://services.arcgis.com/Jt5Ms9iSpiRKiydw/arcgis/rest/services/GillespieCADWebService/FeatureServer/0', read: { oid: 'ObjectID_1' }, zones: () => censusZones('786', '780'), areas: '2277', least: 15000,
    // "situs_city" holds directions ("OFF RANCH ROAD 1631"), not a town.
    // "ST 101" there is a suite.
    number: 'prop_id_text', line: { columns: ['situs_num', 'situs_street_prefx', 'situs_street', 'situs_street_sufix'], of: (row) => [row.situs_num, row.situs_street_prefx, row.situs_street, suite(row) ? '' : row.situs_street_sufix].map((part) => String(part ?? '').trim()).filter(Boolean).join(' ') },
    unit: { columns: ['situs_street_sufix'], of: suite }, acres: 'legal_acreage', market: 'market', land: 'land_val', building: 'imprv_val',
  }),
  mapped({
    fips: '48249', state: 'TX', name: 'Jim Wells County', publisher: 'Jim Wells County Appraisal District', dataset: 'parcels',
    layer: 'https://services8.arcgis.com/36tOt5wOeEMz3tyS/arcgis/rest/services/JimWellsCADWebService/FeatureServer/0', zones: () => censusZones('783'), areas: '2279', least: 13000,
    number: 'pid', ...wholeAddress('situsAddre', 'TX'), acres: 'legalAcrea',
  }),
]);
