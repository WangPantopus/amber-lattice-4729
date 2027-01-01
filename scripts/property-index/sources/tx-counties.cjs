'use strict';
// A Texas county the state's own parcel file leaves out: Hunt (Greenville, Commerce), from its appraisal district's map service. The district's open data site offers the public "authoritative, freely available
// data", with the same columns as a table (read December 22, 2026). Address, market value and lot. No year built, size, bedrooms or baths. Mailing columns are never asked for. An account the district marks
// in its owner's column for a protected person (Tax Code 25.025) carries no facts: the service is asked which accounts those are, by number, and never for a name.
//   Other districts post the same service (Gillespie, Jim Wells and Jackson were here until that day), but the map each links to says the data "cannot be used without consent", so they wait for that.

const { severalLayers } = require('../lib/one-layer.cjs');
const { layerRows } = require('../lib/services.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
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

module.exports = severalLayers('tx-counties', [
  district({
    marked: 'file_as_name', fips: '48231', state: 'TX', name: 'Hunt County', publisher: 'Hunt County Appraisal District', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/GIIiqmeq0npieHV9/arcgis/rest/services/HuntCADWebService/FeatureServer/0', read: { oid: 'ObjectID_1' }, zones: () => censusZones('754', '751', '750'), areas: '2276', least: 45000,
    number: 'prop_id_text', line: ['situs_num', 'situs_street_prefx', 'situs_street', 'situs_street_sufix'], city: 'situs_city', zip: 'situs_zip', acres: 'legal_acreage', market: 'market', land: 'land_val', building: 'imprv_val',
  }),
]);
