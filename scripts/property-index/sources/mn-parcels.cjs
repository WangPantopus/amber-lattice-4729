'use strict';
// Minnesota: MnGeo's compilation of the counties that opted in to open parcels. What each county supplies varies. A
// county here is only read if the state's own table says the Geospatial Advisory Council's open approval is on. The
// homestead flag says something about a person and isn't asked for; neither are the owner and taxpayer columns.

const path = require('node:path');
const { parse, parts } = require('../../../backend/services/propertyRecords/addressKey');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { year, isoDate, zipCode, realUnit } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { mapLot } = require('../lib/held.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { addLocalRooms } = require('../lib/local-rooms.cjs');
const { alsoAtOwnLine } = require('../lib/own-line.cjs');
const { typed } = require('../lib/self-find.cjs');
const { log } = require('../lib/log.cjs');

const SERVICE = 'https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer';

// The service's own list says which layer is which: MnGeo renumbered them in November 2026 (the parcels went from 1 to 0).
async function stateLayers() {
  const { layers = [] } = await getJson(`${SERVICE}?f=json`, 'The state\'s layer list');
  const find = (test, what) => {
    const layer = layers.find(({ name }) => test(String(name || '')));
    if (!layer) throw new Error(`The state's service no longer lists ${what}`);
    return `${SERVICE}/${layer.id}`;
  };
  return {
    table: find((name) => /metadata/i.test(name), 'its county table'),
    parcels: find((name) => /parcel/i.test(name) && !/metadata/i.test(name), 'its parcels'),
  };
}

// Counties read by their own connector.
const OWN_CONNECTOR = new Set(['27037', '27123', '27139', '27171']);
const COLUMNS = ['county_pin', 'state_pin', 'anumberpre', 'anumber', 'anumbersuf', 'st_pre_dir', 'st_pre_typ', 'st_name', 'st_pos_typ', 'st_pos_dir', 'sub_type1', 'sub_id1', 'sub_id2', 'zip', 'ctu_name', 'postcomm', 'co_name', 'acres_deed', 'acres_poly',
  'emv_land', 'emv_bldg', 'emv_total', 'tax_year', 'mkt_year', 'useclass1', 'dwell_type', 'home_style', 'fin_sq_ft', 'garage', 'garagesqft', 'basement', 'heating', 'cooling', 'year_built', 'num_units', 'sale_date', 'sale_value', 'school_dst', 'plat_name'];
// Grant's October 2026 rows have no polygon acres any more: its shapes' own areas are read for them, which is what MnGeo's polygon acres are
// (within 1% on all but one of 3,678 parcels checked in Dakota and Anoka). Counties that never had any stay as they are.
const NO_POLYGON_ACRES = new Set(['27051']);
const SQUARE_METERS_PER_ACRE = 4046.8564;
// "123 North St W" reads as a Saint West Street north, so nobody found Waseca's homes on such streets. They are also filed where the address a
// person types leads.
const ALSO_AS_TYPED = new Set(['27161']);

function useOf(row, unit) {
  const use = `${row.useclass1 || ''} ${row.dwell_type || ''}`.toUpperCase();
  if (/GARAGE|MISCELL/.test(use) && /CONDO/.test(use)) return ['other', null];
  if (/CONDO|CO-OP|COOP/.test(use)) return ['unit', 'condo'];
  if (/TOWN ?H|TWIN/.test(use)) return ['property', 'townhouse'];
  if (/MANUF|MOBILE/.test(use)) return ['property', 'mobile_home'];
  if (/DOUBLE BUNG|DUPLEX|TRIPLEX|2-3 UNIT|TWO|THREE/.test(use)) return ['building', 'multi_unit'];
  if (/APART/.test(use)) return ['building', 'apartment'];
  if (/VACANT/.test(use)) return ['parcel', null];
  if (/RESID|S\.FAM|\bRES\b|SINGLE/.test(use)) return unit ? ['unit', 'condo'] : ['property', 'house'];
  // Some counties send the state's class number alone. 100 and 151 are land or a home: a building says which.
  const code = String(row.useclass1 ?? '').trim();
  const built = positive(row.emv_bldg) || year(row.year_built);
  if (code === '201' || ((code === '100' || code === '151') && built)) return unit ? ['unit', 'condo'] : ['property', 'house'];
  if (code === '100' || code === '151') return ['parcel', null];
  return ['other', null];
}
const said = (text) => {
  const value = word(text);
  return value && !/^(unknown|none|no|n|u|0)$/i.test(value) ? value : null;
};
// "Two Story", "1-1/2 Stry": a style that also says the stories.
const STORY_WORDS = { ONE: 1, TWO: 2, THREE: 3 };
function storiesFrom(style) {
  const text = String(style ?? '').toUpperCase();
  const fraction = /^(\d)-(\d)\/(\d)\s*ST/.exec(text);
  if (fraction) return Number(fraction[1]) + Number(fraction[2]) / Number(fraction[3]);
  const named = /^(ONE|TWO|THREE)\s+STORY$/.exec(text);
  return named ? STORY_WORDS[named[1]] : null;
}

// Some counties (St. Louis: 21,414 addresses) put the street's own direction in the house number's prefix or suffix as well, "E"
// beside "East": those letters are the street's, and glued to the number they leave an address nobody types. A prefix or suffix
// that names another direction, or none, stays part of the number.
const DIRECTIONS = { N: 'NORTH', S: 'SOUTH', E: 'EAST', W: 'WEST', NE: 'NORTHEAST', NW: 'NORTHWEST', SE: 'SOUTHEAST', SW: 'SOUTHWEST' };
function streetsOwn(letters, direction) {
  const short = String(letters ?? '').trim().toUpperCase();
  const street = String(direction ?? '').toUpperCase().replace(/[\s.-]/g, '');
  return Boolean(DIRECTIONS[short]) && (street === short || street === DIRECTIONS[short]);
}

function fromRow(row, fips, county) {
  const unit = realUnit(row.sub_id1) ? [row.sub_type1, row.sub_id1].map((part) => String(part ?? '').trim()).filter(Boolean).join(' ') : '';
  const prefix = streetsOwn(row.anumberpre, row.st_pre_dir) ? '' : row.anumberpre || '';
  const numberSuffix = streetsOwn(row.anumbersuf, row.st_pos_dir) ? '' : row.anumbersuf || '';
  const parsed = parts({ number: `${prefix}${row.anumber || ''}`, numberSuffix, pre: row.st_pre_dir || '', name: [row.st_pre_typ, row.st_name].filter(Boolean).join(' '), suffix: row.st_pos_typ || '', post: row.st_pos_dir || '', unit });
  const parcel = word(row.county_pin) || word(row.state_pin);
  if (!parsed || !parcel) return null;
  const [kind, homeType] = useOf(row, parsed.unit);
  const facts = { parcel_number: parcel, county, fips };
  const on = kind === 'property' || kind === 'unit' || kind === 'building';
  const home = kind === 'property' || kind === 'unit';
  put(facts, 'municipality', word(row.ctu_name));
  put(facts, 'year_built', on ? year(row.year_built) : null);
  put(facts, 'living_sqft', home ? positive(row.fin_sq_ft) : null);
  const style = said(row.home_style);
  put(facts, 'style', on ? style : null);
  put(facts, 'stories', on ? storiesFrom(style) : null);
  if (kind === 'building') put(facts, 'units', positive(row.num_units));
  if (home) {
    put(facts, 'heating', said(row.heating));
    put(facts, 'cooling', said(row.cooling));
    put(facts, 'garage', said(row.garage));
    put(facts, 'garage_sqft', positive(row.garagesqft));
  }
  // MnGeo's polygon acres stand in where the county gives no deeded acres: the parcel map's (lib/held.cjs mapLot).
  const shape = positive(row.Shape__Area) ? positive((row.Shape__Area / SQUARE_METERS_PER_ACRE).toFixed(4)) : null;
  if (kind !== 'unit') put(facts, 'lot_acres', positive(row.acres_deed) || positive(row.acres_poly) || shape);
  const mapped = positive(row.acres_deed) ? null : 'lot_acres';
  put(facts, 'subdivision', word(row.plat_name));
  put(facts, 'school_district', word(row.school_dst));
  // A class number isn't a word for a screen, and "homestead" says something about a person.
  put(facts, 'land_use', /[a-z]{3}/i.test(row.useclass1 || '') && !/homestead/i.test(row.useclass1) ? word(row.useclass1) : null);
  put(facts, 'value_year', positive(row.mkt_year) || positive(row.tax_year));
  put(facts, 'market_value', positive(row.emv_total));
  put(facts, 'market_land_value', positive(row.emv_land));
  put(facts, 'market_building_value', positive(row.emv_bldg));
  const sold = isoDate(row.sale_date);
  if (positive(row.sale_value) > 100 && sold) {
    facts.sale_price = positive(row.sale_value);
    facts.sale_date = sold;
  }
  return { id: `pp:${kind}:${fips}:${parcel}`, kind, home_type: homeType, address: { ...parsed, city: String(word(row.postcomm) || word(row.ctu_name) || '').toUpperCase(), zip: zipCode(row.zip) }, facts, ...mapLot(facts, mapped) };
}

/** The counties the state's own table marks open, and its layers. */
async function openCounties() {
  const layers = await stateLayers();
  const table = await getJson(`${layers.table}/query?${new URLSearchParams({ where: '1=1', outFields: 'countyfips,countyname,acqdate,gac_open_approval', returnGeometry: 'false', f: 'json' })}`, 'The county table');
  const counties = (table.features || []).map((feature) => feature.attributes).filter((row) => String(row.gac_open_approval).toLowerCase() === 'true');
  log(`${counties.length} counties opted in`);
  if (counties.length < 40) throw new Error(`Only ${counties.length} counties are marked open`);
  return { layers, counties: counties.sort((a, b) => a.countyfips.localeCompare(b.countyfips)) };
}

/** One open county's entry, or null when its file has no street numbers. */
async function countyEntry(work, layers, { countyfips: code, countyname: name, acqdate: acquired }) {
  const fips = `27${code}`;
  const county = `${name} County`;
  const records = [];
  const seen = new Set();
  let noAddress = 0;
  const area = NO_POLYGON_ACRES.has(fips) ? ['Shape__Area'] : [];
  const rows = cached(path.join(work, 'mn-parcels', `${fips}.jsonl.gz`), () => layerRows(layers.parcels, [...COLUMNS, ...area], { where: `co_name = '${name.replace(/'/g, "''")}'`, oid: 'objectid', optional: area }));
  for await (const row of rows) {
    const record = fromRow(row, fips, county);
    if (!record) noAddress += 1;
    else if (!seen.has(record.id)) {
      seen.add(record.id);
      records.push(record);
    }
  }
  log(`${county}: ${records.length} records, ${noAddress} without a street number`);
  const asOf = isoDate(acquired);
  if (!asOf) throw new Error(`${county}'s row no longer says when it was acquired`);
  // A county whose file has no street numbers has nothing to look up.
  if (!records.length) return null;
  for (const building of condoBuildings(records, { fips, county })) records.push(building);
  return {
    fips, state: 'MN', name: county, publisher: `${county} and MnGeo`, dataset: 'open county parcels', method: 'state', source: 'mn-parcels', title: 'State records', as_of: asOf, stale_after_days: 730, records,
  };
}

async function* build({ work }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const { layers, counties } = await openCounties();
  for (const row of counties) {
    const fips = `27${row.countyfips}`;
    if (OWN_CONNECTOR.has(fips) || (only.length && !only.includes(fips))) continue;
    const entry = await countyEntry(work, layers, row);
    if (!entry) continue;
    if (ALSO_AS_TYPED.has(fips)) {
      const twins = alsoAtOwnLine(entry.records, { read: ({ address }) => {
        const { line1, unit } = typed(address);
        return parse(line1, unit, { state: 'MN', zip: address.zip || '' });
      } });
      log(`${entry.name}: ${twins.length} homes also filed where their typed address leads`);
      entry.records.push(...twins);
    }
    yield await addLocalRooms(entry, work);
  }
}

/** One county's entry from the state's open parcels, for a connector that adds the county's own facts to it. */
async function countyParcels(work, fips) {
  const { layers, counties } = await openCounties();
  const row = counties.find(({ countyfips }) => `27${countyfips}` === fips);
  if (!row) throw new Error(`The state's table no longer marks ${fips} open`);
  const entry = await countyEntry(work, layers, row);
  if (!entry) throw new Error(`${fips}'s open parcels have no street numbers`);
  return entry;
}

module.exports = { build, stateLayers, countyParcels };
