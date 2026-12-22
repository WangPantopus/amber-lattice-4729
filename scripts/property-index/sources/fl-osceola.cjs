'use strict';
// Osceola County, Florida: the state's roll (fl-roll.cjs), with each home's bedrooms, baths, floors and heated area from the
// Property Appraiser's GIS parcel file, a free download on its Data page, which states no limit on use. Until October 2026 they
// came from its certified roll's building tables, which it no longer offers. Mailing, seller and exemption columns are never read.
// The Appraiser leaves the owner blank on a record Florida law exempts from disclosure: that column is only asked whether it is
// blank, then dropped, and such a parcel takes no fact. Only parcels already on the roll (protected people removed) take one.

const path = require('node:path');
const { download, zipDates } = require('../lib/tables.cjs');
const { dbfRows } = require('../lib/dbf.cjs');
const { positive } = require('../lib/values.cjs');
const { fillHomes, bathFacts, describe, monthOf } = require('../lib/fill.cjs');
const { log } = require('../lib/log.cjs');
const { countyRoll } = require('./fl-roll.cjs');

const FIPS = '12097';
const COUNTY = 'Osceola County';
const PAGE = 'https://www.property-appraiser.org/data/';
// The file in the share the Data page links for its GIS data, which the Appraiser refreshes. The page itself refuses requests from
// GitHub's runners, so it is never read by the build: if the Appraiser moves the share, the new link from the page replaces this one.
const FILE = 'https://files.property-appraiser.org/web/client/pubshares/N8hV6WGKtKecBeMUbDsPUH/browse?path=%2FOsceolaTaxParcels.zip';
const TABLE = 'OsceolaTaxParcels.dbf';
// The rooms, floors and area columns describe a parcel's first building.
const COLUMNS = ['STRAP', 'OWNER1', 'BLDCODE', 'NUMOFBUILD', 'LIVUNITS', 'STORYHEIGH', 'BEDROOMS', 'FULLBATHS', 'HALFBATHS', 'FINAREA'];
// Building types: 01xx houses and villas, 0300 and 0400 duplexes to fourplexes, 5000 townhouses, 5100 mobile homes, 6000 and 6100 condos.
const DWELLING = /^(?:01\d\d|0300|0400|5000|5100|6000|6100)$/;

const count = (text, most) => {
  const value = positive(text);
  return value && value <= most && Number.isInteger(value) ? value : null;
};

async function* build({ work, today }) {
  const zip = path.join(work, 'fl-osceola', 'parcels.zip');
  download(FILE, zip);
  const dwellings = new Map();
  let withheld = 0;
  for await (const row of dbfRows(zip, TABLE, COLUMNS)) {
    if (!DWELLING.test(row.BLDCODE)) continue;
    if (!row.OWNER1) {
      withheld += 1;
      continue;
    }
    // A parcel with a second building, or a building with more than one living unit (a duplex or more): its rooms are no one home's.
    const units = positive(row.LIVUNITS);
    if (Number(row.NUMOFBUILD) !== 1 || units > 1 || !(units || positive(row.BEDROOMS))) continue;
    const full = count(row.FULLBATHS, 20);
    const half = count(row.HALFBATHS, 10);
    const heated = positive(row.FINAREA);
    dwellings.set(row.STRAP, [{
      bedrooms: count(row.BEDROOMS, 15),
      ...(full ? bathFacts(full + (half || 0) * 0.5, 30) : {}),
      // The file's own counts (bathFacts gives the total only): a total of 3 from 2 full and 2 half baths is still 2 full baths.
      ...(full ? { full_baths: full, ...(half ? { half_baths: half } : {}) } : {}),
      stories: count(row.STORYHEIGH, 6),
      living_sqft: heated && heated < 30000 ? heated : null,
    }]);
  }
  if (!dwellings.size) throw new Error('The parcel file no longer describes any dwelling');
  log(`${COUNTY}: ${dwellings.size} parcels with one dwelling in the Property Appraiser's parcel file, ${withheld} with a withheld owner left out`);
  const roll = await countyRoll(work, FIPS, today);
  const counts = fillHomes(roll.records, dwellings);
  log(describe(COUNTY, counts));
  yield {
    ...roll,
    name: COUNTY,
    publisher: 'Florida Department of Revenue and the Osceola County Property Appraiser',
    dataset: `${roll.dataset} and ${monthOf(zipDates(zip).get(TABLE))} building data`,
    method: 'county',
    source: 'fl-osceola',
    title: 'County records',
  };
}

module.exports = {
  build,
  dictionary: {
    page: PAGE,
    // As the Appraiser's guide to the file describes them, each for the first building.
    columns: { Bedrooms: 'bedrooms', Fullbaths: 'full baths', HalfBaths: 'half baths', StoryHeigh: 'number of stories', FinArea: 'heated (finished) area, sq ft' },
    facts: { bedrooms: 'Bedrooms', full_baths: 'Fullbaths', half_baths: 'HalfBaths', bathrooms: ['Fullbaths', 'HalfBaths'], stories: 'StoryHeigh', living_sqft: 'FinArea' },
  },
};
