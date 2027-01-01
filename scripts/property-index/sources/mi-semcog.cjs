'use strict';
// Livingston, Macomb, Monroe, St. Clair and Washtenaw counties, Michigan, from SEMCOG's buildings (lib/semcog.cjs, which has its terms). Macomb's county open
// data layer adds each parcel's assessed value, half of market value by law; it states no terms, and the county's website asks scripts to stay out
// and isn't read (December 22, 2026). Its owner columns are never asked for.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { semcogRecords, NOTICE, AS_OF, BUILDINGS } = require('../lib/semcog.cjs');
const { log } = require('../lib/log.cjs');

// SEMCOG numbers a county as the Census does.
const COUNTIES = { 26093: ['Livingston', 93, 60000], 26099: ['Macomb', 99, 270000], 26115: ['Monroe', 115, 50000], 26147: ['St. Clair', 147, 55000], 26161: ['Washtenaw', 161, 95000] };
const MACOMB = 'https://services6.arcgis.com/K0qS4r8AEJxrE8em/arcgis/rest/services/Macomb_County_Parcel_Data/FeatureServer/10';

/** Macomb's parcels by number: SEMCOG puts two digits before the county's own. */
async function macombParcels(dir) {
  const parcels = new Map();
  for await (const row of cached(path.join(dir, 'parcels.jsonl.gz'), () => layerRows(MACOMB, ['TAX_ID', 'propertyCityStateZip', 'mborsev_0']))) parcels.set(row.TAX_ID, row);
  if (parcels.size < 280000) throw new Error('Macomb\'s parcels are no longer all there');
  return (apn) => {
    const row = parcels.get(apn.slice(3));
    return row ? { city: /^(.*?),? MI\b/.exec(row.propertyCityStateZip || '')?.[1], assessed: row.mborsev_0 } : {};
  };
}

async function* build({ work, today }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const wanted = Object.keys(COUNTIES).filter((fips) => !only.length || only.includes(fips));
  const failed = [];
  for (const fips of wanted) {
    const [short, number, least] = COUNTIES[fips];
    const [name, dir] = [`${short} County`, path.join(work, 'mi-semcog', fips)];
    let county = null;
    try {
      const more = fips === '26099' ? await macombParcels(dir) : undefined;
      const records = await semcogRecords({ dir, fips, name, number, today: today.toISOString().slice(0, 10), more });
      log(`${name}: ${records.length} homes in SEMCOG's buildings`);
      if (records.length < least) throw new Error(`SEMCOG lists only ${records.length} homes in ${name}`);
      for (const building of condoBuildings(records, { fips, county: name })) records.push(building);
      county = {
        fips, state: 'MI', name, publisher: more ? `SEMCOG and ${name}` : 'SEMCOG', dataset: 'Southeast Michigan Council of Governments\' 2024 buildings', method: 'county', source: 'mi-semcog', as_of: AS_OF,
        // SEMCOG redoes them every one to five years, and a home's year and size don't age.
        stale_after_days: 1200, notice: NOTICE, records,
      };
    } catch (err) {
      if (err.constructor !== Error) throw err;
      log(`${name} wasn't built: ${err.message}`);
      failed.push(short);
    }
    if (county) yield county;
  }
  if (failed.length) throw new Error(`${failed.length} of ${wanted.length} counties weren't built: ${failed.join(', ')}`);
}

module.exports = {
  build,
  dictionary: { layer: BUILDINGS, facts: { year_built: 'year_built', living_sqft: 'res_sqft', gross_sqft: 'res_sqft', stories: 'stories', assessed_value: 'mborsev_0' } },
};
