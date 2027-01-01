'use strict';
// Marion County, Florida (Ocala): the state's roll (fl-roll.cjs), with each home's living area, bedrooms, baths, floors, well and septic from the
// Property Appraiser's parcels as the City of Ocala publishes them for the whole county, a public layer it updates weekly, with the people Florida law
// protects taken out. The city states no terms and asks that both offices be named, as the data sources page does. The Appraiser's terms of use give
// the data without warranty and set no limit on use (read December 22, 2026, in the Internet Archive's February copy: its site asks scripts to stay
// out and is never read). Owner, mailing and homestead columns are in the layer and never asked for. Only parcels already on the roll take a fact.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { isoDate } = require('../lib/addresses.cjs');
const { positive, number } = require('../lib/values.cjs');
const { fillHomes, bathFacts, describe, monthOf } = require('../lib/fill.cjs');
const { log } = require('../lib/log.cjs');
const { countyRoll } = require('./fl-roll.cjs');

const FIPS = '12083';
const COUNTY = 'Marion County';
const LAYER = 'https://gis.ocalafl.org/arcgis/rest/services/Public/Parcels/FeatureServer/0';
// Each is the sum over a parcel's homes, so only a parcel with one gives any; the baths are a total, a half bath .5.
const COLUMNS = ['parcel', 'resblds', 'beds', 'baths', 'stry', 'resusesf', 'well', 'septic', 'app_date'];

const count = (value, most) => {
  const n = positive(value);
  return n && n <= most && Number.isInteger(n) ? n : null;
};

async function* build({ work, today }) {
  const dwellings = new Map();
  let newest = 0;
  for await (const row of cached(path.join(work, 'fl-marion', 'parcels.jsonl.gz'), () => layerRows(LAYER, COLUMNS))) {
    newest = Math.max(newest, Number(row.app_date) || 0);
    if (!/\d/.test(row.parcel || '') || Number(row.resblds) !== 1 || !positive(row.beds)) continue;
    // Floors are an average over the building's parts ("1.71"); only a whole or half one is how many it has.
    const floors = positive(row.stry);
    dwellings.set(row.parcel, [{
      bedrooms: count(row.beds, 15),
      ...bathFacts(number(row.baths), 20),
      stories: floors >= 1 && floors <= 5 && (floors * 2) % 1 === 0 ? floors : null,
      living_sqft: positive(row.resusesf) < 30000 ? positive(row.resusesf) : null,
      water_source: row.well === 'Y' ? 'Well' : null,
      sewer: row.septic === 'Y' ? 'Septic' : null,
    }]);
  }
  if (!dwellings.size) throw new Error('The parcel layer no longer describes any dwelling');
  const roll = await countyRoll(work, FIPS, today);
  log(describe(COUNTY, fillHomes(roll.records, dwellings)));
  yield {
    ...roll,
    name: COUNTY,
    publisher: 'Florida Department of Revenue, the Marion County Property Appraiser and the City of Ocala',
    dataset: `${roll.dataset} and ${monthOf(isoDate(String(newest)))} building data`,
    method: 'county',
    source: 'fl-marion',
    title: 'County records',
  };
}

module.exports = {
  build,
  dictionary: { layer: LAYER, facts: { bedrooms: 'beds', bathrooms: 'baths', stories: 'stry', living_sqft: 'resusesf', water_source: 'well', sewer: 'septic' } },
};
