'use strict';
// Volusia County, Florida (Daytona Beach): the state's roll (fl-roll.cjs), with each home's living area, bedrooms, baths, floors, walls, roof, foundation
// and heating from the Property Appraiser's own database, a free download refreshed every week. The download page and the site state no limit on
// use (read December 22, 2026). The roll gives no lot for a home whose land is valued by the lot, one in ten; the database's own estimate from the parcel
// map stands there, marked as the map's (where a parcel has both, the middle ratio is 1.00). Three of the database's tables are opened; its owner,
// exemption and sales tables never are. Only parcels already on the roll (protected people removed) take a fact.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { download, zipDates } = require('../lib/tables.cjs');
const { tableRows } = require('../lib/mdb.cjs');
const { positive, word } = require('../lib/values.cjs');
const { fillHomes, describe, monthOf } = require('../lib/fill.cjs');
const { markMapLot } = require('../lib/held.cjs');
const { log } = require('../lib/log.cjs');
const { countyRoll } = require('./fl-roll.cjs');

const FIPS = '12127';
const COUNTY = 'Volusia County';
const FILE = 'https://vcpa.vcgov.org/files/database/CAMA_DATA_EXPORT.zip';
const MEMBER = 'CAMA_DATA_EXPORT_WEB.accdb';
// A bathroom by how many fixtures it has: three or more make it full, two (FIXHALF) a half bath.
const FULL = ['FIXBATH', 'FIXBATH4', 'FIXBATH5', 'FIXBATH6', 'FIXBATH7'];
const COLUMNS = ['PARID', 'YRBLT', 'RMBED', 'FIXHALF', ...FULL, 'STORIES', 'SFLA', 'EXTWALL_DESC', 'ROOF_STYLE_DESC', 'ROOF_COVER_DESC', 'FOUNDATION_DESC', 'HEAT_METHOD_DESC', 'FUEL_DESC'];

const count = (value, most) => {
  const n = positive(value);
  return n && n <= most && Number.isInteger(n) ? n : null;
};

function dwelling(row) {
  const full = FULL.reduce((sum, name) => sum + (count(row[name], 20) || 0), 0);
  // A blank here means none: on all 16,609 such cards (December 2026) the total of fixtures leaves no room for one.
  const half = count(row.FIXHALF, 10);
  return {
    bedrooms: count(row.RMBED, 15),
    ...(full ? { bathrooms: full + (half || 0) / 2, full_baths: full, ...(half ? { half_baths: half } : {}) } : {}),
    stories: positive(row.STORIES) <= 5 ? positive(row.STORIES) : null,
    living_sqft: positive(row.SFLA) < 30000 ? positive(row.SFLA) : null,
    exterior_walls: word(row.EXTWALL_DESC),
    roof_shape: word(row.ROOF_STYLE_DESC),
    roof_cover: word(row.ROOF_COVER_DESC),
    foundation: word(row.FOUNDATION_DESC),
    heating: word(row.HEAT_METHOD_DESC),
    heating_fuel: word(row.FUEL_DESC),
  };
}

async function* build({ work, today }) {
  const dir = path.join(work, 'fl-volusia');
  const zip = path.join(dir, 'database.zip');
  const file = path.join(dir, MEMBER);
  download(FILE, zip);
  if (!fs.existsSync(file)) execFileSync('unzip', ['-q', '-o', zip, MEMBER, '-d', dir]);
  // The database's own parcel numbers beside the ones the state's roll carries.
  const states = new Map();
  for (const row of tableRows(file, 'VCPA_CAMA_PARCEL', ['PARID', 'ALT_ID'])) if (word(row.ALT_ID)) states.set(String(row.PARID), word(row.ALT_ID));
  const mapped = new Map();
  for (const row of tableRows(file, 'VCPA_CAMA_LEGAL', ['PARID', 'GIS_EST_AC'])) if (positive(row.GIS_EST_AC)) mapped.set(states.get(String(row.PARID)), positive(row.GIS_EST_AC));
  const dwellings = new Map();
  for (const row of tableRows(file, 'VCPA_CAMA_RES_BLDG', COLUMNS)) {
    const parcel = states.get(String(row.PARID));
    if (!parcel || !positive(row.YRBLT)) continue;
    if (!dwellings.has(parcel)) dwellings.set(parcel, []);
    dwellings.get(parcel).push(dwelling(row));
  }
  if (!dwellings.size) throw new Error('The Property Appraiser\'s database no longer describes any dwelling');
  const roll = await countyRoll(work, FIPS, today);
  log(describe(COUNTY, fillHomes(roll.records, dwellings)));
  let lots = 0;
  for (const record of roll.records) {
    const { kind, home_type: type, facts, restricted } = record;
    if (kind !== 'property' || type === 'townhouse' || restricted || facts.lot_acres || facts.lot_sqft || !mapped.has(facts.parcel_number)) continue;
    facts.lot_acres = mapped.get(facts.parcel_number);
    markMapLot(record, 'lot_acres');
    lots += 1;
  }
  log(`${COUNTY}: ${lots} lots from the parcel map`);
  yield {
    ...roll,
    name: COUNTY,
    publisher: 'Florida Department of Revenue and the Volusia County Property Appraiser',
    dataset: `${roll.dataset} and ${monthOf(zipDates(zip).get(MEMBER))} building data`,
    method: 'county',
    source: 'fl-volusia',
    title: 'County records',
    held_from: { mapped_lots: { lot_acres: 'Estimated by the Property Appraiser from Volusia County\u2019s parcel map', lot_sqft: 'Estimated by the Property Appraiser from Volusia County\u2019s parcel map' } },
  };
}

module.exports = {
  build,
  dictionary: {
    file: FILE,
    facts: {
      bedrooms: 'RMBED', full_baths: FULL.join(' + '), half_baths: 'FIXHALF', bathrooms: 'full baths + FIXHALF / 2', stories: 'STORIES', living_sqft: 'SFLA', exterior_walls: 'EXTWALL_DESC',
      roof_shape: 'ROOF_STYLE_DESC', roof_cover: 'ROOF_COVER_DESC', foundation: 'FOUNDATION_DESC', heating: 'HEAT_METHOD_DESC', heating_fuel: 'FUEL_DESC',
    },
  },
};
