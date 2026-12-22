'use strict';
// Bay County, Florida (Panama City): the state's roll (fl-roll.cjs), with each home's heated area, bedrooms, baths and floors from the Property
// Appraiser's parcels as the county's GIS division publishes them on its ArcGIS Online, updated through the week. Its notice says the user is
// responsible for conclusions drawn from the data and that it isn't a legal representation, and states no limit on use; the Appraiser's site refuses
// scripts, is never read, and states none in the Internet Archive's copy (read December 22, 2026). Owner, mailing, buyer and seller columns are in
// the layer and never asked for. Only parcels already on the roll (protected people removed) take a fact.

const path = require('node:path');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { isoDate } = require('../lib/addresses.cjs');
const { positive, number } = require('../lib/values.cjs');
const { fillHomes, bathFacts, describe, monthOf } = require('../lib/fill.cjs');
const { log } = require('../lib/log.cjs');
const { countyRoll } = require('./fl-roll.cjs');

const FIPS = '12005';
const COUNTY = 'Bay County';
const LAYER = 'https://services1.arcgis.com/QB0VWfqR9MD4lF0F/arcgis/rest/services/Parcels/FeatureServer/0';
// The rooms, floors and area are the parcel's first building's; the baths are a total, a half bath .5.
const COLUMNS = ['A1RENUM', 'BLDCNT', 'S1BEDRMS', 'S1BATHRMS', 'S1STORIES', 'S1AREAHEAT'];

const count = (value, most) => {
  const n = positive(value);
  return n && n <= most && Number.isInteger(n) ? n : null;
};

async function* build({ work, today }) {
  const info = await getJson(`${LAYER}?f=json`, 'The parcel layer\'s description');
  const edited = isoDate(info.editingInfo?.dataLastEditDate || info.editingInfo?.lastEditDate);
  if (!edited) throw new Error('The parcel layer no longer says when it changed');
  const dwellings = new Map();
  for await (const row of cached(path.join(work, 'fl-bay', 'parcels.jsonl.gz'), () => layerRows(LAYER, COLUMNS))) {
    // A parcel with a second building: its rooms are no one home's.
    if (!/\d/.test(row.A1RENUM || '') || Number(row.BLDCNT) !== 1 || !positive(row.S1BEDRMS)) continue;
    // The state's roll writes the number without its dashes.
    dwellings.set(row.A1RENUM.replace(/-/g, ''), [{
      bedrooms: count(row.S1BEDRMS, 15),
      ...bathFacts(number(row.S1BATHRMS), 20),
      stories: positive(row.S1STORIES) >= 1 && positive(row.S1STORIES) <= 5 ? positive(row.S1STORIES) : null,
      living_sqft: positive(row.S1AREAHEAT) < 30000 ? positive(row.S1AREAHEAT) : null,
    }]);
  }
  if (!dwellings.size) throw new Error('The parcel layer no longer describes any dwelling');
  const roll = await countyRoll(work, FIPS, today);
  log(describe(COUNTY, fillHomes(roll.records, dwellings)));
  yield {
    ...roll,
    name: COUNTY,
    publisher: 'Florida Department of Revenue, the Bay County Property Appraiser and Bay County GIS',
    dataset: `${roll.dataset} and ${monthOf(edited)} building data`,
    method: 'county',
    source: 'fl-bay',
    title: 'County records',
  };
}

module.exports = {
  build,
  dictionary: { layer: LAYER, facts: { bedrooms: 'S1BEDRMS', bathrooms: 'S1BATHRMS', stories: 'S1STORIES', living_sqft: 'S1AREAHEAT' } },
};
