'use strict';
// Hamilton County, Tennessee (Chattanooga): the two files the Assessor of Property posts for anyone to download, rebuilt every weekend: the parcels, with
// address, use, acres, appraised values (full market value) and the latest sale, and the buildings, with kind, year, size, stories and baths. The
// page and the files' layout state no terms (read December 22, 2026). No bedrooms. The parcels' file has owner and mailing columns, never read.
// Neither file has a ZIP, so those come from the 911 address points on the county's public map server, which carry the parcel's number. The Assessor states
// acres for one house in eight; every other lot is measured from the parcel map on that server, and says so.

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { parts } = require('../../../backend/services/propertyRecords/addressKey');
const { download, streamLines, splitQuoted, zipDates, cachedLayer } = require('../lib/tables.cjs');
const { streetParts, year, zipCode, isoDate, onRecord, realUnit } = require('../lib/addresses.cjs');
const { layerRows, cached } = require('../lib/services.cjs');
const { markMapLot } = require('../lib/held.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { isHomeSale } = require('../lib/sales.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { placeRecords } = require('../lib/address-places.cjs');
const { log } = require('../lib/log.cjs');

const FIPS = '47065';
const COUNTY = 'Hamilton County';
const FILES = 'https://www.hamiltontn.gov/_downloadsAssessor/';
const ADDRESSES = 'https://gis.hamiltontn.gov/server/rest/services/Addressing/MapServer/0';
// Its shapes are drawn in the state plane system, in feet.
const PARCEL_MAP = 'https://gis.hamiltontn.gov/server/rest/services/Parcels/MapServer/0';
const ADDRESS_COLUMNS = ['STNUM', 'DIRPFX', 'PRETYPE', 'STNAME', 'TYPESFX', 'DIRSFX', 'TAX_MAP_NO', 'CITY', 'ZIPCODE'];

// Where each column stands. The file is sorted with its header among the rows, so the header is checked wherever it comes.
const COLUMNS = {
  ST_NUM: 4, ST_DIR_PFX: 5, ST_NAME: 6, ST_TYPE_SFX: 7, ST_ADDR_UNIT: 8, MAP: 10, GROUP: 11, PARCEL: 12, CALC_ACRES: 21, LAND_USE_CODE: 22, LAND_VALUE: 26, BUILD_VALUE: 27, APPRAISED_VALUE: 29, DISTRICT_DESC: 32, ZONING: 33,
  SALE_1_DATE: 43, SALE_1_CONSIDERATION: 44, SALE_1_BOOK: 45, SALE_1_PAGE: 46, SALE_1_TYPE: 47,
};

async function* linesOf(zip, member) {
  const unzip = spawn('unzip', ['-p', zip, member], { stdio: ['ignore', 'pipe', 'inherit'] });
  const done = new Promise((resolve, reject) => { unzip.on('error', reject); unzip.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`unzip ${path.basename(zip)}: ${code}`)))); });
  unzip.stdout.setEncoding('latin1');
  yield* streamLines(unzip.stdout);
  await done;
}

async function* parcelRows(zip) {
  let checked = false;
  for await (const line of linesOf(zip, 'AssessorExport.csv')) {
    const fields = splitQuoted(line, ',').map((field) => field.trim());
    if (fields[COLUMNS.ST_NUM] === 'ST_NUM') {
      const moved = Object.entries(COLUMNS).filter(([name, at]) => fields[at] !== name).map(([name]) => name);
      if (moved.length) throw new Error(`Hamilton's columns have moved: ${moved.join(', ')}`);
      checked = true;
    } else if (fields.length > COLUMNS.SALE_1_TYPE) yield Object.fromEntries(Object.entries(COLUMNS).map(([name, at]) => [name, fields[at]]));
  }
  if (!checked) throw new Error('Hamilton\'s file no longer names its columns');
}

// The Assessor's building types that people live in. The rest are shops, sheds and the like.
const DWELLINGS = {
  'Single - Family Residence': 'house', 'Log Home': 'house', 'LOG STRCTURE': 'house', 'High-Value Residence (Luxury)': 'house', 'Converted Residence': 'house', 'Guest Cottage': 'house', 'Garage Apartment': 'house', 'ADU - Accessory Dwelling Unit': 'house',
  'Town Home': 'townhouse', Condominium: 'condo', 'Manufactured Home': 'mobile_home', Duplex: 'multi_unit', Triplex: 'multi_unit', Quadraplex: 'multi_unit', 'Apartment - High Rise': 'apartment', 'Multiple Residences - General': 'apartment',
};
const USES = { house: 'Single-family home', townhouse: 'Townhouse', condo: 'Condominium', mobile_home: 'Manufactured home', multi_unit: 'Two to four homes', apartment: 'Apartments' };

/** The dwellings on each parcel, by its map, group and number. */
async function dwellings(zip) {
  const found = new Map();
  for await (const line of linesOf(zip, 'AssessorBuildingExport.txt')) {
    const at = (from, to) => line.slice(from - 1, to).trim();
    const type = DWELLINGS[at(47, 96)];
    if (!type) continue;
    const key = [at(1, 12), at(13, 24), at(25, 36)].join('|');
    if (!found.has(key)) found.set(key, []);
    // The size has five decimal places with the point left out.
    found.get(key).push({ type, built: at(157, 160), sqft: Number(at(181, 200)) / 100000, stories: at(201, 210), roof: at(281, 330), wall: at(341, 390), heat: at(461, 510), full: Number(at(946, 949)), threeQuarter: Number(at(950, 953)), half: Number(at(954, 957)) });
  }
  return found;
}

// The county's land use codes, for a parcel with no dwelling in the buildings' file.
function useOf(code) {
  if (code === '111') return ['property', 'house'];
  if (code === '116' || code === '118') return ['property', 'townhouse'];
  if (code === '141') return ['property', 'mobile_home'];
  if (/^11[2-5]$/.test(code)) return ['building', 'multi_unit'];
  if (code === '117') return ['building', 'apartment'];
  return /^91[0128]$/.test(code) ? ['parcel', null] : ['other', null];
}

function recordOf(row, homes, today) {
  const unit = realUnit(row.ST_ADDR_UNIT.replace(/^#/, ''));
  const address = /^[1-9]/.test(row.ST_NUM) && row.ST_NAME ? parts({ number: row.ST_NUM, name: [row.ST_DIR_PFX, row.ST_NAME, row.ST_TYPE_SFX].filter(Boolean).join(' '), unit }) : null;
  if (!address?.name) return null;
  const code = String(Math.round(Number(row.LAND_USE_CODE)) || '');
  const [home] = homes;
  let [kind, homeType] = useOf(code);
  if (home) {
    kind = home.type === 'multi_unit' || home.type === 'apartment' ? 'building' : 'property';
    homeType = home.type;
    if (homes.length > 1 && kind === 'property') homeType = 'house';
  }
  if (homeType === 'condo' || (code === '116' && homeType !== 'townhouse')) [kind, homeType] = address.unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  const number = [row.MAP, row.GROUP, row.PARCEL].filter(Boolean).join(' ');
  const facts = { parcel_number: number, county: COUNTY, fips: FIPS };
  put(facts, 'address_on_record', onRecord([row.ST_NUM, row.ST_DIR_PFX, row.ST_NAME, row.ST_TYPE_SFX].filter(Boolean).join(' '), unit));
  put(facts, 'land_use', USES[homeType] || (kind === 'parcel' ? 'Vacant land' : null));
  put(facts, 'county_use_code', code || null);
  put(facts, 'zoning', word(row.ZONING));
  // Where a parcel has several dwellings, which one the address means isn't said.
  if (homes.length === 1) {
    put(facts, 'year_built', year(home.built));
    put(facts, 'stories', positive(home.stories));
    put(facts, kind === 'building' ? 'gross_sqft' : 'living_sqft', positive(Math.round(home.sqft)));
    if (kind !== 'building' && home.full > 0 && home.full <= 12) {
      facts.bathrooms = home.full + home.threeQuarter * 0.75 + home.half * 0.5;
      facts.full_baths = home.full;
      if (home.threeQuarter) facts.three_quarter_baths = home.threeQuarter;
      if (home.half) facts.half_baths = home.half;
    }
  }
  put(facts, 'market_value', positive(row.APPRAISED_VALUE));
  put(facts, 'market_land_value', positive(row.LAND_VALUE));
  put(facts, 'market_building_value', positive(row.BUILD_VALUE));
  // Every parcel's acres are 1 where the Assessor hasn't measured it.
  const acres = positive(row.CALC_ACRES);
  if (kind !== 'unit' && code !== '116' && acres && acres !== 1) facts.lot_acres = acres;
  const sold = isoDate(row.SALE_1_DATE);
  // D: a deed of correction, G: a divorce, H: within a family, Q: a will, S: a quitclaim.
  if (sold && sold > '1900-01-01' && sold <= today && isHomeSale(row.SALE_1_CONSIDERATION) && !/^[DGHQS]$/.test(row.SALE_1_TYPE)) {
    facts.sale_price = Number(row.SALE_1_CONSIDERATION);
    facts.sale_date = sold;
    if (row.SALE_1_BOOK && row.SALE_1_PAGE) facts.sale_document = `${row.SALE_1_BOOK}/${row.SALE_1_PAGE}`;
  }
  const town = row.DISTRICT_DESC.toUpperCase();
  return { id: `pp:${kind}:${FIPS}:${number.replace(/\s+/g, '-')}`, kind, home_type: homeType, address: { ...address, city: /^COUNTY\b/.test(town) ? '' : town, zip: '' }, facts };
}

/** The county's address points, for placeRecords, and where each parcel's first one stands. */
async function addressPoints(file) {
  const listed = [];
  const middles = new Map();
  for await (const row of cachedLayer(file, ADDRESSES, ADDRESS_COLUMNS, { points: true })) {
    const zip = zipCode(row.ZIPCODE);
    const name = [row.PRETYPE, row.STNAME].map(word).filter(Boolean).join(' ');
    const address = name && streetParts({ number: row.STNUM, pre: row.DIRPFX, name, suffix: row.TYPESFX, post: row.DIRSFX });
    if (!zip || !address || !Number.isFinite(row._lng) || !Number.isFinite(row._lat)) continue;
    const town = word(row.CITY)?.toUpperCase();
    listed.push({ ...address, zip, city: town === 'HAMILTON COUNTY' ? undefined : town, x: row._lng, y: row._lat });
    const parcel = word(row.TAX_MAP_NO)?.replace(/\s+/g, ' ');
    if (parcel && !middles.has(parcel)) middles.set(parcel, [row._lng, row._lat]);
  }
  return { listed, middles };
}

/** Lots the Assessor doesn't state, from the area each parcel is drawn with: never a condominium's, or a parcel drawn in several shapes. */
async function measureLots(records, dir) {
  const areas = new Map();
  for await (const row of cached(path.join(dir, 'areas.jsonl.gz'), () => layerRows(PARCEL_MAP, ['TAX_MAP_NO', 'Shape.STArea()'], { pageSize: 1000 }))) {
    const parcel = word(row.TAX_MAP_NO)?.replace(/\s+/g, ' ');
    if (parcel) areas.set(parcel, areas.has(parcel) ? null : row['Shape.STArea()']);
  }
  let filled = 0;
  for (const record of records) {
    const { facts } = record;
    const area = areas.get(facts.parcel_number);
    if (record.kind === 'unit' || record.home_type === 'condo' || facts.lot_acres || facts.lot_sqft || !(area > 200)) continue;
    facts.lot_sqft = Math.round(area);
    markMapLot(record, 'lot_sqft');
    filled += 1;
  }
  log(`${COUNTY}: ${filled} lots measured from the parcel map`);
}

async function* build({ work, today }) {
  const dir = path.join(work, 'tn-hamilton');
  fs.mkdirSync(dir, { recursive: true });
  const [parcels, buildings] = ['AssessorExportCSV.zip', 'AssessorBuildingExport.zip'].map((name) => path.join(dir, name));
  download(`${FILES}AssessorExportCSV.zip`, parcels);
  download(`${FILES}AssessorBuildingExport.zip`, buildings);
  const asOf = zipDates(parcels).get('AssessorExport.csv');
  const homes = await dwellings(buildings);
  const day = today.toISOString().slice(0, 10);
  const records = [];
  let total = 0;
  for await (const row of parcelRows(parcels)) {
    total += 1;
    const record = recordOf(row, homes.get([row.MAP, row.GROUP, row.PARCEL].join('|')) || [], day);
    if (record) records.push(record);
  }
  log(`${COUNTY}: ${records.length} of ${total} parcels have an address; ${homes.size} have a dwelling`);
  if (records.length < 130000 || homes.size < 110000) throw new Error('Hamilton\'s files no longer hold its homes');
  await measureLots(records, dir);
  for (const building of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(building);
  const { listed, middles } = await addressPoints(path.join(dir, 'addresses.jsonl'));
  placeRecords(records, ({ facts }) => middles.get(facts.parcel_number), { work, fips: FIPS, state: 'TN', name: COUNTY, listed });
  yield {
    fips: FIPS, state: 'TN', name: COUNTY, publisher: `${COUNTY} Assessor of Property`, dataset: 'parcels and buildings', method: 'county', source: 'tn-hamilton', as_of: asOf || day, stale_after_days: 400, records,
  };
}

module.exports = {
  build,
  dictionary: {
    layer: `${FILES}AssessorExportCSV.zip`,
    facts: { year_built: 'YearBuilt', living_sqft: 'SizeArea', gross_sqft: 'SizeArea', stories: 'Storys', bathrooms: ['FullBath', 'ThreeQuarterBath', 'HalfBath'], market_value: 'APPRAISED_VALUE', market_land_value: 'LAND_VALUE', market_building_value: 'BUILD_VALUE', lot_acres: 'CALC_ACRES', zoning: 'ZONING', county_use_code: 'LAND_USE_CODE', sale_price: 'SALE_1_CONSIDERATION', sale_date: 'SALE_1_DATE' },
  },
};
