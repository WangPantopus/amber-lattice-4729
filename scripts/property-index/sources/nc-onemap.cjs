'use strict';
// North Carolina: NC OneMap's standardized parcels from all 100 counties, one file per county, under OneMap's free and
// unrestricted use policy, joined by parcel number to the statewide building layer OneMap lists (Floodplain Mapping
// Program, NC Emergency Management). That layer says where each figure came from: only what it marks as derived from
// the parcel or an appraisal is taken, never its modeled half (HAZUS, "estimated"). Values are whatever the county's
// valuation type says, so an assessment is only ever labeled one. The Eastern Band of Cherokee Indians' lands have their
// own file and aren't read here: their data is theirs. Owner and mailing columns are never decoded. A few counties' newest
// files have lost their street numbers (and sometimes values), while an older file of OneMap's still has them: those parcels
// read the older file's columns wherever the newest is blank, by parcel number. Where the newest file gives a lost column another way, that is
// read instead: acres from a parcel's shape, a total from its land and building, a use's name or code from the last file that had both.
// Most files give a property no ZIP or town: it is looked up by those of the nearest address on the state's own list (lib/nc-addresses.cjs).
// Three counties' files have never given a street number: each of their parcels takes the address on that list that stands on it.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { download, USER_AGENT } = require('../lib/tables.cjs');
const { dbfRows } = require('../lib/dbf.cjs');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { year, isoDate, zipCode, realUnit, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { mapLot } = require('../lib/held.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { addressList, addressPoints, fillPlaces } = require('../lib/nc-addresses.cjs');
const { shapeRings } = require('../lib/counties.cjs');
const { measure, pointFinder, pointsAlone } = require('../lib/parcel-points.cjs');
const { log } = require('../lib/log.cjs');

const BUCKET = 'https://dit-cgia-gis-data.s3.amazonaws.com';
const BUILDINGS = 'https://services1.arcgis.com/YBWrN5qiESVpqi92/arcgis/rest/services/NC_Risk_Building_Footprints/FeatureServer/0';
const BUILDING_COLUMNS = ['PID', 'OCCUP_TYPE', 'YEAR_BUILT', 'YRBUILTSRC', 'HTD_SQ_FT', 'HTDSQFTSRC', 'NUM_STORY', 'FOUND_TYPE', 'BUILD_TYPE'];
const COUNTY_SOURCED = new Set(['1000', '2000', '2010']);
const COLUMNS = ['PARNO', 'ALTPARNO', 'GISACRES', 'IMPROVVAL', 'LANDVAL', 'PARVAL', 'PARVALTYPE', 'SITEADD', 'SUNIT', 'SCITY', 'SZIP', 'STRUCTYEAR', 'SALEDATE', 'SUBDIVISIO', 'PARUSEDESC', 'PARUSECODE', 'REVISEYEAR', 'ST_AREA(SH'];

// The state's counties in FIPS order: the file names, and each one's code is its place times two, minus one.
const COUNTY_FILES = [
  'alamance', 'alexander', 'alleghany', 'anson', 'ashe', 'avery', 'beaufort', 'bertie', 'bladen', 'brunswick', 'buncombe', 'burke', 'cabarrus',
  'caldwell', 'camden', 'carteret', 'caswell', 'catawba', 'chatham', 'cherokee', 'chowan', 'clay', 'cleveland', 'columbus', 'craven', 'cumberland',
  'currituck', 'dare', 'davidson', 'davie', 'duplin', 'durham', 'edgecombe', 'forsyth', 'franklin', 'gaston', 'gates', 'graham', 'granville',
  'greene', 'guilford', 'halifax', 'harnett', 'haywood', 'henderson', 'hertford', 'hoke', 'hyde', 'iredell', 'jackson', 'johnston', 'jones', 'lee',
  'lenoir', 'lincoln', 'mcdowell', 'macon', 'madison', 'martin', 'mecklenburg', 'mitchell', 'montgomery', 'moore', 'nash', 'new-hanover',
  'northampton', 'onslow', 'orange', 'pamlico', 'pasquotank', 'pender', 'perquimans', 'person', 'pitt', 'polk', 'randolph', 'richmond', 'robeson',
  'rockingham', 'rowan', 'rutherford', 'sampson', 'scotland', 'stanly', 'stokes', 'surry', 'swain', 'transylvania', 'tyrrell', 'union', 'vance',
  'wake', 'warren', 'washington', 'watauga', 'wayne', 'wilkes', 'wilson', 'yadkin', 'yancey',
];

// A building worth more than this is something a person could live in, whatever the county's word for the parcel: half of Surry's "vacant" parcels have
// one worth over $100,000.
const BUILT = 20000;
// Words that say no more than that something stands there, or that a farm does.
const NO_USE_SAID = /IMPROVED|OCCUPIED|RURAL|WATER ?FRONT|\bAG(RI\w*)?\b|(GENERAL )?\bFARM\b|PRESENT|\bUSE\b|VALUED?|MARKET|DEFERRED|QUALIFIED/g;

// Counties word their uses their own way, or use a letter of their own. What the building layer calls the building decides when the words don't.
// `improved` is a building's value or its year, `worth` the value.
function useOf(text, unit, occupancy, improved, worth) {
  const use = String(text ?? '').toUpperCase();
  const house = unit ? ['unit', 'condo'] : ['property', 'house'];
  // A county that only says R for residential: a house where something's built, land where nothing is.
  if (/^\s*R\s*$/.test(use) && !occupancy) return improved ? house : ['parcel', null];
  // Dare's word for a home whose owner pays less tax is the reason, an age or a disability. The build leaves such words out (lib/about-people.cjs).
  if (/ELDERLY|DISABLED|LOW INCOME/.test(use)) return /APART/.test(use) ? ['building', 'apartment'] : ['property', null];
  // Not homes, whatever home their words name: an office condo, a mini-warehouse, a house turned shop, a lot with only a shed.
  if (/WARE ?HOUSE|WHSE|AUTOMOB|MANUFACTURING|NON-DWELL|AUXILIARY|OBY ONLY|CONVERTED|MULTI-? ?USE|(BOAT|CLUB) ?HOUSE|TENANT/.test(use)) return ['other', null];
  if (/COND/.test(use) && /\bCOMM?\b|COMMERCIAL|OFFICE|STORAGE/.test(use)) return ['other', null];
  const land = /\bVAC(?!ATION)|VACANT|UNDEVELOPED|\bLAND\b|WOODED|FARM WITH NO|\bLOT\b/.test(use) && !/W\/ LA?ND|HOUSE/.test(use);
  if (land && !(worth >= BUILT)) return ['parcel', null];
  if (!land) {
    if (/COND\/TWN/.test(use)) return unit ? ['unit', 'condo'] : ['property', null];
    if (/CONDO/.test(use)) return ['unit', 'condo'];
    if (/APART|\bAPT\b|APT\)/.test(use)) return ['building', 'apartment'];
    if (/TOWN ?H|\bTWNH\b/.test(use)) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
    if (/PARK|\bPKS\b/.test(use) && /MOBILE|MANU|MFG|TRAILER/.test(use)) return ['other', null];
    if (/MOBILE|MANUFACTURED|MAN[UF]+ ?H|\bMFG ?H|\bMH\b/.test(use)) return ['property', 'mobile_home'];
    if (/DUPLEX|TRIPLEX|QUADR?A?PLEX|(TWO|THREE|FOUR|[2-4])[ -]FAM|MULTI|\bMF\b/.test(use)) return ['building', 'multi_unit'];
    if (/COMMERCIAL/.test(use) && /\bRES(ID|\b)/.test(use)) return ['property', null];
    if (/SINGLE|\bSINGE\b|RESID|DWELLING|\bHOUSES?\b|\bRHS\b|\b1[ -]FAM|\bSFR\b|MODULAR|PATIO HOME|^\s*RES\b/.test(use)) return house;
  }
  if (occupancy === 'RES1') return house;
  if (occupancy === 'RES2') return ['property', 'mobile_home'];
  if (/^RES3[A-C]$/.test(occupancy || '')) return ['building', 'multi_unit'];
  if (/^RES3[D-F]$/.test(occupancy || '')) return ['building', 'apartment'];
  // No use said, or only a code or a zone of the county's own: what stands there may be a home or not.
  return land || !/[A-Z]{4}/.test(use.replace(NO_USE_SAID, '')) ? ['property', null] : ['other', null];
}

/** "2 - PARCEL DERIVED - HIGH CONFIDENCE": the value, when the layer says the parcel is where it came from. */
function parcelWords(field) {
  const words = new Map();
  for (const { code, name } of field?.domain?.codedValues || []) {
    const match = /^(.+?) - PARCEL DERIVED/.exec(name);
    if (match) words.set(String(code), match[1].trim());
  }
  return words;
}
/** Every occupancy code's class, whatever the layer says the class came from: "RES1 - HAZUS DERIVED" is RES1. */
function occupancyWords(field) {
  return new Map((field?.domain?.codedValues || []).map(({ code, name }) => [String(code), String(name).split(' ')[0]]));
}
const STORIES = { 1: 1, '1 1/2': 1.5, 2: 2, 3: 3, 4: 4, 5: 5 };
const WALLS = { CONCRETE: 'Concrete', MANUFCHOME: 'Manufactured', MASONRY: 'Masonry', STEEL: 'Steel', WOOD: 'Wood' };
const FOOTINGS = { BASEMENT: 'Basement', 'CRAWL SPACE': 'Crawl space', FILL: 'Fill', PIER: 'Pier', PILE: 'Pile', 'SLAB ON GRADE': 'Slab', 'SOLID WALL': 'Solid wall' };

// Each parcel's largest building, in the county's own figures. How many it has goes on the record too.
// Counties with a connector of their own, for the bedrooms and baths these parcels lack.
const OWN_CONNECTOR = new Set(['37019', '37031', '37051', '37081', '37097', '37101', '37107', '37109', '37119', '37129', '37133', '37135', '37163', '37183']);

async function buildingsOf(work, fips, lists) {
  const parcels = new Map();
  const rows = cached(path.join(work, 'nc-onemap', `buildings-${fips}.jsonl.gz`), () => layerRows(BUILDINGS, BUILDING_COLUMNS, { where: `BLDG_ID LIKE '${fips}%'` }));
  for await (const row of rows) {
    const parcel = word(row.PID);
    if (!parcel) continue;
    if (!parcels.has(parcel)) parcels.set(parcel, { count: 0 });
    const held = parcels.get(parcel);
    held.count += 1;
    const area = COUNTY_SOURCED.has(String(row.HTDSQFTSRC)) ? positive(row.HTD_SQ_FT) : null;
    if (held.count > 1 && !(area > (held.area || 0))) continue;
    held.occupancy = lists.occupancy.get(String(row.OCCUP_TYPE)) || null;
    held.area = area;
    held.built = COUNTY_SOURCED.has(String(row.YRBUILTSRC)) ? year(row.YEAR_BUILT) : null;
    held.stories = STORIES[lists.stories.get(String(row.NUM_STORY))] || null;
    held.frame = WALLS[lists.frame.get(String(row.BUILD_TYPE))] || null;
    held.foundation = FOOTINGS[lists.foundation.get(String(row.FOUND_TYPE))] || null;
  }
  // Some counties' parcel numbers carry the layer's PIN without its punctuation and suffix: 4907-83-01270000 is 4907830127.
  // Only when that reading names one parcel.
  const bare = new Map();
  for (const [parcel, held] of parcels) {
    const key = pinOf(parcel);
    bare.set(key, bare.has(key) ? null : held);
  }
  for (const [key, held] of bare) if (held && !parcels.has(key)) parcels.set(key, held);
  return parcels;
}

const pinOf = (parcel) => String(parcel).toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/0+$/, '');

function fromRow(row, fips, county, buildings, unbuilt) {
  const unit = realUnit(row.SUNIT);
  const parsed = parse(row.SITEADD, unit);
  // Some counties' newest files leave PARNO blank and put the same number here, the one the building layer uses.
  const parcel = word(row.PARNO) || word(row.ALTPARNO);
  if (!parsed || !parcel) return null;
  const improved = positive(row.IMPROVVAL) || year(row.STRUCTYEAR);
  // The building layer keys some counties by the other parcel number OneMap carries.
  const building = [parcel, word(row.ALTPARNO)].filter(Boolean).flatMap((id) => [buildings.get(id), buildings.get(pinOf(id))]).find(Boolean);
  const [kind, homeType] = useOf(`${row.PARUSEDESC || ''} ${row.PARUSECODE || ''}`, parsed.unit, building?.occupancy, improved, positive(row.IMPROVVAL));
  const facts = { parcel_number: parcel, county, fips };
  const on = kind === 'property' || kind === 'unit' || kind === 'building';
  put(facts, 'address_on_record', onRecord(row.SITEADD, unit));
  put(facts, 'year_built', on ? (year(row.STRUCTYEAR) || building?.built || null) : null);
  if (on && building) {
    put(facts, 'living_sqft', kind !== 'building' ? building.area : null);
    put(facts, 'gross_sqft', kind === 'building' ? building.area : null);
    put(facts, 'stories', building.stories);
    put(facts, 'frame', building.frame);
    put(facts, 'foundation', building.foundation);
    if (building.count > 1) facts.buildings_on_parcel = building.count;
  }
  if (kind !== 'unit') put(facts, 'lot_acres', positive(row.GISACRES));
  put(facts, 'subdivision', word(row.SUBDIVISIO));
  // A bare letter is the county's own code, not a word for a screen.
  put(facts, 'land_use', String(row.PARUSEDESC ?? '').trim().length > 2 ? word(row.PARUSEDESC) : null);
  put(facts, 'county_use_code', word(row.PARUSECODE));
  const valueType = String(row.PARVALTYPE ?? '').trim().toUpperCase();
  put(facts, valueType.startsWith('MARKET') || valueType.startsWith('APPRAIS') ? 'market_value' : 'assessed_value', positive(row.PARVAL));
  // Usually a year, but Caswell's is a whole date ("20221207") and Washington's too ("2006 DEC 13").
  if (positive(row.PARVAL)) put(facts, 'value_year', positive(/^(?:19|20)\d\d/.exec(String(row.REVISEYEAR ?? '').trim())?.[0]));
  const sold = isoDate(row.SALEDATE);
  if (sold && sold > '1800') facts.sale_date = sold;
  // Land with a value, and no building with one, where the words name no home or only a house: is it bare? Its county's other parcels say (countyEntry).
  if (!improved && !building && positive(row.LANDVAL) && kind === 'property' && (!homeType || homeType === 'house' || homeType === 'townhouse')) unbuilt.add(`pp:${kind}:${fips}:${parcel}`);
  return { id: `pp:${kind}:${fips}:${parcel}`, kind, home_type: homeType, address: { ...parsed, city: String(word(row.SCITY) || '').toUpperCase(), zip: zipCode(row.SZIP) }, facts, ...mapLot(facts, 'lot_acres') };
}

// OneMap runs this county's two words together, so its file was passed over until December 2026.
const FILE_SPELLED = { newhanover: 'new-hanover' };

/** Each county's newest file, with its older ones, newest first, from the bucket's listing. */
async function newestFiles() {
  const listed = new Map();
  let token = null;
  do {
    const query = new URLSearchParams({ 'list-type': '2', prefix: 'NCOM-data/parcels/', 'max-keys': '1000' });
    if (token) query.set('continuation-token', token);
    const response = await fetch(`${BUCKET}/?${query}`, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error(`The file list answered ${response.status}`);
    const listing = await response.text();
    for (const [, key, spelled, month, day, yearText] of listing.matchAll(/<Key>(NCOM-data\/parcels\/([a-z-]+)-parcels-(\d\d)-(\d\d)-(\d{4})\.zip)<\/Key>/g)) {
      const date = `${yearText}-${month}-${day}`;
      const name = FILE_SPELLED[spelled] || spelled;
      if (!listed.has(name)) listed.set(name, []);
      listed.get(name).push({ key, date });
    }
    token = /<NextContinuationToken>([^<]+)/.exec(listing)?.[1] || null;
  } while (token);
  const newest = new Map();
  for (const [name, files] of listed) {
    files.sort((a, b) => (a.date < b.date ? 1 : -1));
    newest.set(name, { ...files[0], older: files.slice(1) });
  }
  return newest;
}

function tableOf(zip, name) {
  const member = execFileSync('unzip', ['-Z1', zip], { encoding: 'latin1', maxBuffer: 1e7 }).split('\n').find((entry) => /_pt\.dbf$/i.test(entry));
  if (!member) throw new Error(`The file for ${name} has no table`);
  return member;
}

/** Each row's parcel as a point, from the shapefile the table belongs to: a 100-byte header, then every row's length, type (1 is a point) and x and y. */
function pointsOf(zip, member) {
  const bytes = execFileSync('unzip', ['-p', zip, member.replace(/\.dbf$/i, '.shp')], { maxBuffer: 2 ** 31 - 1 });
  const points = [];
  for (let at = 100; at < bytes.length; at += 8 + bytes.readUInt32BE(at + 4) * 2) points.push(bytes.readInt32LE(at + 8) === 1 ? [bytes.readDoubleLE(at + 12), bytes.readDoubleLE(at + 20)] : null);
  return points;
}

const parcelOf = (row) => word(row.PARNO) || word(row.ALTPARNO);
const OPTIONAL = { optional: ['ALTPARNO', 'ST_AREA(SH'] };
// Granville's December 2026 file has no acres. Its shapes' own areas, in square feet, are within 1% of the acres its April file gave on 96% of parcels.
const NO_ACRES = new Set(['granville']);
// Craven's November 2026 file has no totals, and use code 0 on every parcel. In its May file the total is the land plus the building on every
// parcel but one, and each use has one code.
const NO_TOTALS = new Set(['craven']);
// Haywood's December 2026 file names no uses, and Craven's gives no codes: their May files pair the two.
const USES_IN_OLDER_FILE = new Set(['craven', 'haywood']);
// Fewer of its parcels than this with a street number and an older file isn't one that still has them.
const OLDER_FILE_SHARE = 0.3;
// No file OneMap holds for these has street numbers, back to 2015 (checked November 2026), nor has Orange's, which has a connector of its own.
const NEVER_NUMBERED = new Set(['franklin', 'perquimans', 'richmond']);
// Feet: how wide a square addresses are kept in while they're looked for.
const SQUARE = 660;

/**
 * Each parcel's address, for a county whose file gives none: that of the state's address points standing on it. Map(parcel number -> { line, unit, zip, city }). A parcel with
 * points of several street lines is left out, since nothing says which of them its facts are about; several units of one line are the building they share.
 */
async function standingAddresses(work, zip, name) {
  const member = tableOf(zip, name).replace(/_pt\.dbf$/i, '_poly.dbf');
  const points = addressPoints(work, name);
  // Franklin's list gives four houses in ten a "unit" of their own: a unit is one only where others share its street line.
  const units = new Map();
  for (const { line, unit } of points) units.set(line, (units.get(line) || new Set()).add(unit));
  const pointsIn = pointFinder(points, SQUARE);
  const shapes = shapeRings(execFileSync('unzip', ['-p', zip, member.replace(/\.dbf$/i, '.shp')], { maxBuffer: 2 ** 31 - 1 }));
  const parcels = new Map();
  for await (const row of dbfRows(zip, member, ['PARNO', 'ALTPARNO'], { ...OPTIONAL, includeDeleted: true })) {
    const { value: flat } = shapes.next();
    const number = row && parcelOf(row);
    if (!number || !flat?.length) continue;
    const rings = flat.map((ring) => Array.from({ length: ring.length / 2 }, (_, i) => [ring[i * 2], ring[i * 2 + 1]]));
    const here = pointsIn(rings, measure(rings).box);
    if (parcels.has(number)) parcels.get(number).here.push(...here);
    else parcels.set(number, { here });
  }
  pointsAlone([...parcels.values()]);
  const standing = new Map();
  let several = 0;
  for (const [number, { alone }] of parcels) {
    const on = [...new Set(alone)].map((at) => points[at]);
    const lines = new Set(on.map(({ line }) => line.toUpperCase()));
    if (lines.size > 1) several += 1;
    if (lines.size === 1) standing.set(number, { ...on[0], unit: on.length === 1 && units.get(on[0].line).size > 1 ? on[0].unit : '' });
  }
  log(`${name}: ${standing.size} of ${parcels.size} parcels take the address standing on them; ${several} have several`);
  return standing;
}

/** The newest older file that still has street numbers, as its rows by parcel number. Null when none does. */
async function olderRows(work, name, older) {
  for (const { key, date } of older) {
    const zip = path.join(work, 'nc-onemap', `${name}-older.zip`);
    download(`${BUCKET}/${key}`, zip);
    const rows = new Map();
    let total = 0;
    for await (const row of dbfRows(zip, tableOf(zip, name), COLUMNS, OPTIONAL)) {
      total += 1;
      const parcel = parcelOf(row);
      if (parcel && parse(row.SITEADD, realUnit(row.SUNIT))) rows.set(parcel, row);
    }
    fs.rmSync(zip, { force: true });
    if (rows.size >= total * OLDER_FILE_SHARE) {
      log(`${name}: ${rows.size} of ${total} parcels have street numbers in its ${date} file`);
      return rows;
    }
  }
  return null;
}

/** Each use code's name and each name's code, from a county's newest older file that has both. A code with two names, or a name with two codes, is left out. */
async function olderUses(work, name, older) {
  const [names, codes] = [new Map(), new Map()];
  const pair = (map, key, value) => map.set(key, map.has(key) && map.get(key) !== value ? null : value);
  for (const { key, date } of older) {
    const zip = path.join(work, 'nc-onemap', `${name}-uses.zip`);
    download(`${BUCKET}/${key}`, zip);
    for await (const { PARUSEDESC: use, PARUSECODE: code } of dbfRows(zip, tableOf(zip, name), ['PARUSEDESC', 'PARUSECODE'])) {
      if (!use || !code || code === '0') continue;
      pair(names, code, use);
      pair(codes, use, code);
    }
    fs.rmSync(zip, { force: true });
    if (names.size) {
      log(`${name}: ${names.size} use codes and their names in its ${date} file`);
      break;
    }
  }
  return { names, codes };
}

/** A row of the newest file, with what it says another way put back in its own column. */
function mended(row, fips, name, uses) {
  // Beaufort's November 2026 file puts the county's own code in front of every number ("37013_").
  for (const column of ['PARNO', 'ALTPARNO']) if (row[column]?.startsWith(`${fips}_`)) row[column] = row[column].slice(fips.length + 1).trim();
  if (NO_ACRES.has(name) && !positive(row.GISACRES) && positive(row['ST_AREA(SH'])) row.GISACRES = (row['ST_AREA(SH'] / 43560).toFixed(4);
  if (NO_TOTALS.has(name) && !positive(row.PARVAL)) row.PARVAL = String((positive(row.LANDVAL) || 0) + (positive(row.IMPROVVAL) || 0));
  if (uses) {
    if (row.PARUSECODE === '0') row.PARUSECODE = '';
    if (!row.PARUSEDESC) row.PARUSEDESC = uses.names.get(row.PARUSECODE) || '';
    else if (!row.PARUSECODE) row.PARUSECODE = uses.codes.get(row.PARUSEDESC) || '';
  }
  return row;
}

const filled = (row) => Object.fromEntries(Object.entries(row).filter(([, value]) => String(value ?? '').trim()));

/** The bucket's county files and the building layer's code lists, which every county's entry reads. */
async function stateFiles() {
  const files = await newestFiles();
  log(`${files.size} county files listed`);
  const about = await getJson(`${BUILDINGS}?f=json`, 'The building layer\'s description');
  const field = (name) => (about.fields || []).find((entry) => entry.name === name);
  const lists = { stories: parcelWords(field('NUM_STORY')), frame: parcelWords(field('BUILD_TYPE')), foundation: parcelWords(field('FOUND_TYPE')), occupancy: occupancyWords(field('OCCUP_TYPE')) };
  if (!lists.stories.size || !lists.frame.size) throw new Error('The building layer no longer says what its codes mean');
  if (files.size < 95) throw new Error(`Only ${files.size} county files are listed`);
  return { files, lists };
}

const fipsOfFile = (name) => {
  const place = COUNTY_FILES.indexOf(name);
  return place < 0 ? null : `37${String(place * 2 + 1).padStart(3, '0')}`;
};

/** One county's entry from its newest file (or an older one that still has street numbers). Null when no parcel has a street number. */
async function countyEntry(work, lists, name, { key, date, older }, { useDescriptions = null, addresses = null } = {}) {
  const fips = fipsOfFile(name);
  const buildings = await buildingsOf(work, fips, lists);
  const zip = path.join(work, 'nc-onemap', `${name}.zip`);
  download(`${BUCKET}/${key}`, zip);
  const member = tableOf(zip, name);
  const byCounty = [];
  const seen = new Set();
  const unbuilt = new Set();
  let valued = 0;
  const county = `${name.replace(/-/g, ' ').replace(/(^|\s)\S/g, (first) => first.toUpperCase()).replace(/^Mc(\w)/, (_, next) => `Mc${next.toUpperCase()}`)} County`;
  let noAddress = 0;
  const uses = USES_IN_OLDER_FILE.has(name) ? await olderUses(work, name, older) : null;
  const points = addresses ? pointsOf(zip, member) : null;
  const standing = addresses && NEVER_NUMBERED.has(name) ? await standingAddresses(work, zip, name) : null;
  const nearby = new Map();
  const read = async (earlier) => {
    const columns = useDescriptions ? [...COLUMNS, 'PARUSEDSC2'] : COLUMNS;
    const options = useDescriptions ? { optional: [...OPTIONAL.optional, 'PARUSEDSC2'] } : OPTIONAL;
    let at = -1;
    for await (const line of dbfRows(zip, member, columns, { ...options, includeDeleted: true })) {
      at += 1;
      if (!line) continue;
      const row = mended(line, fips, name, uses);
      // Lenoir's November export moved the primary description into its secondary column.
      // Older files used that column for a different classification. Only use words the county confirms for this primary code.
      if (useDescriptions && !row.PARUSEDESC) {
        const code = positive(row.PARUSECODE);
        if (code && row.PARUSEDSC2 && useDescriptions.get(code) === row.PARUSEDSC2) {
          row.PARUSEDESC = row.PARUSEDSC2;
          row.PARUSECODE = row.PARUSECODE.padStart(2, '0');
        } else if (row.PARUSECODE === '0' && !row.PARUSEDSC2) {
          row.PARUSECODE = '';
        }
      }
      const whole = earlier ? { ...earlier.get(parcelOf(row)), ...filled(row) } : row;
      const own = standing?.get(parcelOf(row));
      if (own) Object.assign(whole, { SITEADD: own.line, SUNIT: own.unit, SCITY: own.city, SZIP: own.zip });
      if (addresses) whole.SITEADD = addresses.street(whole.SITEADD);
      if (positive(whole.IMPROVVAL)) valued += 1;
      const record = fromRow(whole, fips, county, buildings, unbuilt);
      if (!record) noAddress += 1;
      else if (!seen.has(record.id)) {
        seen.add(record.id);
        byCounty.push(record);
        if (addresses) nearby.set(record.id, addresses.placeOf(record.address, points[at]));
      }
    }
    if (points && points.length !== at + 1) throw new Error(`${county}'s parcel points no longer match its table`);
  };
  await read(null);
  if (!byCounty.length && !NEVER_NUMBERED.has(name)) {
    const earlier = await olderRows(work, name, older);
    if (earlier) {
      noAddress = 0;
      await read(earlier);
    }
  }
  fs.rmSync(zip, { force: true });
  log(`${county}: ${byCounty.length} records, ${noAddress} without a street number`);
  // A county whose file has no street numbers has nothing to look up.
  if (!byCounty.length) return null;
  for (const building of condoBuildings(byCounty, { fips, county })) byCounty.push(building);
  fillPlaces(byCounty, nearby);
  // Where the county values buildings, a parcel with a land value and no building's is a lot, though the county calls it residential. Chowan, Camden and
  // Martin value none.
  if (valued > byCounty.length / 20) for (const record of byCounty) if (unbuilt.has(record.id)) Object.assign(record, { id: record.id.replace(':property:', ':parcel:'), kind: 'parcel', home_type: null });
  return {
    fips, state: 'NC', name: county, publisher: 'NC OneMap', dataset: 'county parcels and building layer', method: 'state', source: 'nc-onemap', title: 'State records', as_of: date, stale_after_days: 400, records: byCounty,
  };
}

async function* build({ work, compare = null }) {
  // A county build comparing its own record with this file (lib/agreement.cjs) asks for counties it otherwise leaves out.
  const only = compare || (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const { files, lists } = await stateFiles();
  for (const [name, file] of [...files].sort()) {
    const fips = fipsOfFile(name);
    if (!fips) {
      log('A file that is not one of the 100 counties isn\'t read');
      continue;
    }
    if ((OWN_CONNECTOR.has(fips) && !compare) || (only.length && !only.includes(fips))) continue;
    const entry = await countyEntry(work, lists, name, file, { addresses: compare ? null : addressList(work, name) });
    if (entry) yield entry;
  }
}

/** One county's entry from OneMap's parcels, for a connector that adds the county's own building facts to it. */
async function countyParcels(work, fips, useDescriptions) {
  const { files, lists } = await stateFiles();
  const name = [...files.keys()].find((file) => fipsOfFile(file) === fips);
  if (!name) throw new Error(`OneMap no longer lists a file for ${fips}`);
  const entry = await countyEntry(work, lists, name, files.get(name), { useDescriptions });
  if (!entry) throw new Error(`${fips}'s OneMap parcels have no street numbers`);
  return entry;
}

module.exports = { build, countyParcels };
