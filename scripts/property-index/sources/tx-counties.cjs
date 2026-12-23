'use strict';
// Texas counties the state's own parcel file leaves out, from their appraisal districts' public map services (all read December 22, 2026). No limit on use is stated on them or on the districts' own pages.
//   Gillespie (Fredericksburg): address, market value and lot
//   Jim Wells (Alice): address and lot
//   Jackson (Edna): address, market values and lot
// No year built, size, bedrooms or baths. Mailing columns are never asked for. An account a district marks in its owner's column for a protected person (Tax Code 25.025) carries no facts: the
// service is asked which accounts those are, by number, and never for a name.

const { severalLayers } = require('../lib/one-layer.cjs');
const { layerRows } = require('../lib/services.cjs');
const { mapped, wholeAddress } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { protectedWhere } = require('../lib/texas.cjs');

/** A district's parcels, without what they say of the accounts it marks protected in `marked`, its owner's column. */
function district({ marked, ...about }) {
  const hidden = new Set();
  return mapped({
    ...about,
    before: async () => {
      for await (const row of layerRows(about.layer, [about.number], { ...about.read, where: protectedWhere(marked) })) hidden.add(String(row[about.number] ?? '').trim());
    },
    finish: async (records) => {
      for (const record of records) {
        if (!hidden.has(record.facts.parcel_number)) continue;
        delete record.held;
        Object.assign(record, { id: record.id.replace(/^pp:\w+:/, 'pp:property:'), kind: 'property', home_type: null, facts: {}, restricted: true });
      }
    },
  });
}

const suite = (row) => /^ST #?([A-Z0-9]+)$/.exec(String(row.situs_street_sufix ?? '').trim())?.[1] || '';

module.exports = severalLayers('tx-counties', [
  district({
    marked: 'file_as_name', fips: '48171', state: 'TX', name: 'Gillespie County', publisher: 'Gillespie Central Appraisal District', dataset: 'parcels',
    layer: 'https://services.arcgis.com/Jt5Ms9iSpiRKiydw/arcgis/rest/services/GillespieCADWebService/FeatureServer/0', read: { oid: 'ObjectID_1' }, zones: () => censusZones('786', '780'), areas: '2277', least: 15000,
    // "situs_city" holds directions ("OFF RANCH ROAD 1631"), not a town.
    // "ST 101" there is a suite.
    number: 'prop_id_text', line: { columns: ['situs_num', 'situs_street_prefx', 'situs_street', 'situs_street_sufix'], of: (row) => [row.situs_num, row.situs_street_prefx, row.situs_street, suite(row) ? '' : row.situs_street_sufix].map((part) => String(part ?? '').trim()).filter(Boolean).join(' ') },
    unit: { columns: ['situs_street_sufix'], of: suite }, acres: 'legal_acreage', market: 'market', land: 'land_val', building: 'imprv_val',
  }),
  district({
    marked: 'name', fips: '48249', state: 'TX', name: 'Jim Wells County', publisher: 'Jim Wells County Appraisal District', dataset: 'parcels',
    layer: 'https://services8.arcgis.com/36tOt5wOeEMz3tyS/arcgis/rest/services/JimWellsCADWebService/FeatureServer/0', zones: () => censusZones('783'), areas: '2279', least: 13000,
    number: 'pid', ...wholeAddress('situsAddre', 'TX'), acres: 'legalAcrea',
  }),
  district({
    marked: 'file_as_name', fips: '48239', state: 'TX', name: 'Jackson County', publisher: 'Jackson County Appraisal District', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/O5g7RhdX0pelDe2J/arcgis/rest/services/JacksonCADWebService/FeatureServer/0', read: { oid: 'ObjectID_1' }, zones: () => censusZones('779', '774'), areas: '2279', least: 5000,
    number: 'prop_id', line: ['situs_num', 'situs_street_prefx', 'situs_street', 'situs_street_sufix'], acres: 'legal_acreage', land: 'land_val', building: 'imprv_val',
    market: { columns: ['land_val', 'imprv_val'], of: (row) => (Number(row.land_val) || 0) + (Number(row.imprv_val) || 0) || null },
  }),
]);
