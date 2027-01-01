'use strict';
// Washington: WaTech's Current Parcels (Washington State Geoportal), every county's tax parcels in one schema: situs address,
// the Department of Revenue's land use code, and the assessor's land and building values (Washington assesses at 100% of
// market value). Lots are measured from the parcels' shapes. The Geoportal's file geodatabase is read; it holds no owner columns. Since December 14, 2026 the state calls the layer open data, free to
// copy, change and redistribute for any purpose, commercial use included. Snohomish's own terms bar only commercial use of lists of individuals,
// which this isn't (both read December 22, 2026). King's own terms bar passing its data on without permission, and Spokane's
// downloads ask for a signed statement about commercial use; nothing is read from either county, and the founder decided on December 23, 2026 that the state's copy of both may be used. Homes in
// Seattle take their bedrooms, size, effective year and stories from the city's copy of King's building records (lib/local-rooms.cjs). Clark, Pierce, Skagit, Kitsap and Walla Walla keep their own connectors, which have building facts.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { download } = require('../lib/tables.cjs');
const { catalog, fieldNames, rows } = require('../lib/fgdb.cjs');
const { zipCode, realUnit, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { mapLot } = require('../lib/held.cjs');
const { measure } = require('../lib/parcel-points.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { addLocalRooms } = require('../lib/local-rooms.cjs');
const { log } = require('../lib/log.cjs');

const FILE = 'https://www.arcgis.com/sharing/rest/content/items/0f4c2ca4b589499c8df7779a01bef002/data';
const ITEM = 'https://www.arcgis.com/sharing/rest/content/items/0f4c2ca4b589499c8df7779a01bef002?f=json';
const COLUMNS = ['FIPS_NR', 'COUNTY_NM', 'PARCEL_ID_NR', 'ORIG_PARCEL_ID', 'SITUS_ADDRESS', 'SUB_ADDRESS', 'SITUS_CITY_NM', 'SITUS_ZIP_NR', 'LANDUSE_CD', 'VALUE_LAND', 'VALUE_BLDG', 'Shape', 'Shape_Area'];
const MEASURED = 'Measured from the Washington State Geoportal\u2019s parcel map';
const NAMES = {
  '001': 'Adams', '003': 'Asotin', '005': 'Benton', '007': 'Chelan', '009': 'Clallam', '011': 'Clark', '013': 'Columbia', '015': 'Cowlitz', '017': 'Douglas', '019': 'Ferry',
  '021': 'Franklin', '023': 'Garfield', '025': 'Grant', '027': 'Grays Harbor', '029': 'Island', '031': 'Jefferson', '033': 'King', '035': 'Kitsap', '037': 'Kittitas', '039': 'Klickitat',
  '041': 'Lewis', '043': 'Lincoln', '045': 'Mason', '047': 'Okanogan', '049': 'Pacific', '051': 'Pend Oreille', '053': 'Pierce', '055': 'San Juan', '057': 'Skagit', '059': 'Skamania',
  '061': 'Snohomish', '063': 'Spokane', '065': 'Stevens', '067': 'Thurston', '069': 'Wahkiakum', '071': 'Walla Walla', '073': 'Whatcom', '075': 'Whitman', '077': 'Yakima',
};
// Clark, Pierce, Skagit, Kitsap and Walla Walla have their own connectors.
const SKIPPED = new Set(['53011', '53053', '53057', '53035', '53071']);

// The Department of Revenue's land use codes: 11 single-family homes, 12 two to four units, 13 five or more, 14 condominiums,
// 18 other residential, 19 vacation homes and cabins, 91 undeveloped land.
const USES = {
  11: ['property', 'house', 'Single-family residence'], 12: ['building', 'multi_unit', 'Two to four units'], 13: ['building', 'apartment', 'Five or more units'],
  14: ['unit', 'condo', 'Residential condominium'], 18: ['property', null, 'Other residential'], 19: ['property', 'house', 'Vacation home or cabin'], 91: ['parcel', null, 'Undeveloped land'],
};
// 81 and 83 farms, 88, 92 and 95 forest, 94 open space, 91 and 99 undeveloped: many have a house, and none of these codes says so. With a building worth $20,000 or more,
// what stands there isn't said.
const OPEN_LAND = { 81: 'Farmland', 83: 'Farmland', 88: 'Forest land', 91: null, 92: 'Forest land', 94: 'Open space', 95: 'Forest land', 99: null };

// Chelan's and Asotin's situs is the whole mailing line, "<street> <town>, WA <ZIP>", and the reader stops at the comma, so
// the town read as the street's last word and nobody typing their street found their home. The town has its own column: it
// comes off the street when a street is left. On November 7 no other county's rows were written this way.
function streetLine(row) {
  const [street, ...after] = String(row.SITUS_ADDRESS ?? '').replace(/\s+/g, ' ').trim().split(',');
  const town = String(word(row.SITUS_CITY_NM) || '').toUpperCase();
  const upper = street.trim().toUpperCase();
  const left = after.length && town && upper.endsWith(` ${town}`) ? upper.slice(0, -town.length - 1) : null;
  return left && parse(left)?.name ? left : row.SITUS_ADDRESS;
}

function fromRow(row, fips, county) {
  const unit = realUnit(row.SUB_ADDRESS);
  const parsed = parse(streetLine(row), unit);
  const parcel = word(row.PARCEL_ID_NR) || word(row.ORIG_PARCEL_ID);
  if (!parsed || !parcel) return null;
  const code = Number(String(row.LANDUSE_CD ?? '').trim().slice(0, 2));
  const [land, building] = [positive(row.VALUE_LAND), positive(row.VALUE_BLDG)];
  let [kind, homeType, useWord] = USES[code] || ['other', null, OPEN_LAND[code]];
  if (code in OPEN_LAND && building >= 20000) [kind, useWord] = ['property', OPEN_LAND[code]];
  // A unit number on a single-family code is a condominium's unit, owned on its own.
  if (parsed.unit && kind === 'property' && !(code in OPEN_LAND)) [kind, homeType] = ['unit', 'condo'];
  const facts = { parcel_number: parcel, county, fips };
  put(facts, 'address_on_record', onRecord(row.SITUS_ADDRESS, unit));
  put(facts, 'land_use', useWord);
  put(facts, 'county_use_code', word(row.LANDUSE_CD));
  if (land || building) facts.market_value = (land || 0) + (building || 0);
  put(facts, 'market_land_value', land);
  put(facts, 'market_building_value', building);
  return { id: `pp:${kind}:${fips}:${parcel}`, kind, home_type: homeType, address: { ...parsed, city: String(word(row.SITUS_CITY_NM) || '').toUpperCase(), zip: zipCode(row.SITUS_ZIP_NR) }, facts };
}

function geodatabase(folder) {
  for (const name of fs.readdirSync(folder, { withFileTypes: true })) {
    if (name.isDirectory() && name.name.endsWith('.gdb')) return path.join(folder, name.name);
    if (name.isDirectory()) {
      const found = geodatabase(path.join(folder, name.name));
      if (found) return found;
    }
  }
  return null;
}

/** A parcel's shape: its area, by the file's own measure, and the middle of its box, in feet. `several` when it's drawn in more than one. */
function drawn(row, before) {
  const area = positive(row.Shape_Area);
  if (!row.Shape || !area) return before;
  const { box: [left, bottom, right, top] } = measure(row.Shape);
  const shape = { area, x: (left + right) / 2, y: (bottom + top) / 2, several: Boolean(before?.several) };
  return before && !sameShape(before, shape) ? { ...before, several: true } : shape;
}

/** Drawn over each other, though the copies' corners can differ by a hair: middles within 5 feet and areas within 2 in 100. */
const sameShape = (a, b) => Math.abs(a.x - b.x) < 5 && Math.abs(a.y - b.y) < 5 && Math.abs(a.area - b.area) < 0.02 * a.area;

/**
 * Lots from the map, in square feet (the state plane's, which stretches the state's north by less than two parts in a thousand). A parcel drawn in several
 * shapes gets none, and neither do parcels drawn as one and the same shape (homes on a complex's land): each would claim it all. Returns how many got one.
 */
function addLots(records, shapes) {
  const across = [...shapes.values()].sort((a, b) => a.x - b.x);
  across.forEach((shape, i) => {
    for (let j = i + 1; j < across.length && across[j].x - shape.x < 5; j += 1) if (sameShape(shape, across[j])) shape.shared = across[j].shared = true;
  });
  let count = 0;
  for (const record of records) {
    const shape = shapes.get(record.facts.parcel_number);
    if (record.kind === 'unit' || !shape || shape.several || shape.shared || shape.area <= 200) continue;
    record.facts.lot_sqft = Math.round(shape.area);
    Object.assign(record, mapLot(record.facts, 'lot_sqft'));
    count += 1;
  }
  return count;
}

async function* build({ work, compare = null }) {
  // A county build comparing its own record with this file (lib/agreement.cjs) asks for counties it otherwise leaves out.
  const only = compare || (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const about = await (await fetch(ITEM, { signal: AbortSignal.timeout(60000) })).json();
  if (!about.modified) throw new Error('The Geoportal\'s item no longer says when it changed');
  const asOf = new Date(about.modified).toISOString().slice(0, 10);
  const dir = path.join(work, 'wa-parcels');
  const zip = path.join(dir, 'parcels.zip');
  download(FILE, zip);
  execFileSync('unzip', ['-q', '-o', zip, '-d', dir], { maxBuffer: 1e9 });
  // The file's members come out read-only, and then nothing can remove them.
  execFileSync('chmod', ['-R', 'u+w', dir]);
  fs.rmSync(zip, { force: true });
  const gdb = geodatabase(dir);
  if (!gdb) throw new Error('The Geoportal\'s file has no geodatabase');
  const table = [...catalog(gdb)].find(([name, base]) => !name.startsWith('GDB_') && fieldNames(base).includes('SITUS_ADDRESS'));
  if (!table) throw new Error('The Geoportal\'s geodatabase has no parcel table');
  const counties = new Map();
  for (const row of rows(table[1], COLUMNS)) {
    // Asotin's rows have no FIPS_NR and its county number in COUNTY_NM (November 7).
    const named = String(row.COUNTY_NM ?? '').trim();
    const code = String(row.FIPS_NR ?? '').trim() || (/^\d{1,3}$/.test(named) ? named : '');
    const fips = `53${code.slice(-3).padStart(3, '0')}`;
    if (!/^53\d{3}$/.test(fips) || (SKIPPED.has(fips) && !compare) || (only.length && !only.includes(fips))) continue;
    if (!NAMES[fips.slice(2)]) continue;
    if (!counties.has(fips)) counties.set(fips, { name: `${NAMES[fips.slice(2)]} County`, records: new Map(), noAddress: 0, shapes: new Map() });
    const county = counties.get(fips);
    const parcel = word(row.PARCEL_ID_NR) || word(row.ORIG_PARCEL_ID);
    const shape = parcel && !compare && drawn(row, county.shapes.get(parcel));
    if (shape) county.shapes.set(parcel, shape);
    const record = fromRow(row, fips, county.name);
    if (!record) county.noAddress += 1;
    else if (!county.records.has(record.id)) county.records.set(record.id, record);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [fips, { name, records: byId, noAddress, shapes }] of [...counties].sort()) {
    const records = [...byId.values()];
    log(`${name}: ${records.length} records, ${noAddress} without a street number, ${addLots(records, shapes)} with a lot measured on the map`);
    if (!records.length) continue;
    for (const building of condoBuildings(records, { fips, county: name })) records.push(building);
    yield await addLocalRooms({
      fips, state: 'WA', name, publisher: `${name} Assessor, through the Washington State Geoportal (WaTech)`, dataset: 'Current Parcels', method: 'state', source: 'wa-parcels', title: 'State records', as_of: asOf, stale_after_days: 450,
      held_from: { mapped_lots: { lot_sqft: MEASURED, lot_acres: MEASURED } }, records,
    }, work);
    counties.set(fips, null);
  }
}

module.exports = { build };
