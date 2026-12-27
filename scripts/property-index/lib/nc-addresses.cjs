'use strict';
// North Carolina's own address list (AddressNC, the counties' 911 address points), which NC OneMap publishes a county at a time beside its parcels.
// Most of those parcel files give a property no ZIP or town. Without one a person's ZIP can't find the county, and the same number and street in two
// towns can't be told apart: the counties read from the state's file have 5,138 street addresses in two places over a mile apart (December 2026).
// Each property takes the ZIP and town of the listed address nearest to it. They are how it is looked up, never a fact on its record.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parse, city } = require('../../../backend/services/propertyRecords/addressKey');
const { download } = require('./tables.cjs');
const { catalog, tableRows } = require('./fgdb.cjs');
const { placeFinder, fillPlaces } = require('./address-places.cjs');

const BUCKET = 'https://dit-cgia-gis-data.s3.amazonaws.com';
// The state plane's code, for a layer asked where its parcels are in it. The list and the parcels share it, in feet.
const STATE_PLANE_FEET = '2264';

/** The county's newest list, unzipped. `name` is the county's as the bucket writes it: BEAUFORT, NEWHANOVER. */
function newestList(work, name) {
  const dir = path.join(work, 'nc-addresses', name);
  // Asked with the downloader, which tries again: one dropped connection would stop all the counties.
  download(`${BUCKET}/?${new URLSearchParams({ 'list-type': '2', prefix: `NCOM-data/addresses/${name}-addresses-`, 'max-keys': '1000' })}`, `${dir}.xml`);
  const [newest] = [...fs.readFileSync(`${dir}.xml`, 'utf8').matchAll(/<Key>([^<]+-(\d\d)-(\d\d)-(\d{4})\.zip)<\/Key>/g)]
    .map(([, key, month, day, year]) => ({ key, date: `${year}-${month}-${day}` })).sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!newest) throw new Error(`The state no longer lists ${name}'s addresses`);
  download(`${BUCKET}/${newest.key}`, `${dir}.zip`);
  execFileSync('unzip', ['-q', '-o', `${dir}.zip`, '-d', dir], { maxBuffer: 1e9 });
  fs.rmSync(`${dir}.zip`, { force: true });
  return dir;
}

/**
 * A county's address list, for its parcels.
 * @param {string} county  The county's name, as nc-onemap.cjs writes it ("new-hanover")
 * @returns {{ street: (line: string) => string, placeOf: (address: object, point: [number, number]|null) => ({ zip: string, city: string }|null) }}
 *   street: a county's line as people write it, without the town some end it with ("123 MAIN ST DUNN" in Harnett and Anson, "... CANTON NC 28716"
 *     in Haywood) or its start said twice ("123 MAIN 123 MAIN ST" in Hyde)
 *   placeOf: a parsed address's ZIP and town, from its parcel's point (address-places.cjs)
 */
function addressList(work, county) {
  const dir = newestList(work, county.toUpperCase().replace(/[^A-Z]/g, ''));
  const gdb = path.join(dir, fs.readdirSync(dir).find((entry) => entry.endsWith('.gdb')));
  const table = [...catalog(gdb).keys()].find((name) => !name.startsWith('GDB_'));
  const listed = [];
  const towns = new Set();
  const streets = new Set();
  for (const row of tableRows(gdb, table, ['St_Address', 'Post_Code', 'Post_Comm', 'Long', 'Lat'])) {
    const { Long: x, Lat: y } = row;
    const zip = /^\d{5}/.exec(row.Post_Code || '')?.[0];
    const town = city(row.Post_Comm || '');
    if (!zip || !town || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    towns.add(town);
    const { number, name, pre, suffix, post } = parse(row.St_Address || '') || {};
    if (name) streets.add(name);
    listed.push({ x, y, zip, city: town, number, name, pre, suffix, post });
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (!listed.length) throw new Error(`The state's list for ${county} has no ZIP codes`);

  const town = `\\s+(?:${[...towns].sort((a, b) => b.length - a.length).map((name) => name.replace(/ /g, '[ -]+')).join('|')})`;
  const [townAtEnd, townStateZip] = [new RegExp(`${town}$`, 'i'), new RegExp(`${town},?\\s+NC,?\\s+\\d{5}(?:-\\d{4})?$`, 'i')];
  const street = (text) => {
    const line = String(text ?? '').trim().replace(townStateZip, '').replace(/^(\d+ .+) \1(?= |$)/, '$1');
    // Some streets are named for a town, so a town alone goes only when the list has the street without it and not with it.
    const bare = line.replace(townAtEnd, '');
    return bare !== line && streets.has(parse(bare)?.name) && !streets.has(parse(line)?.name) ? bare : line;
  };
  const { placeOf } = placeFinder(listed);
  return { street, placeOf };
}

/** Every address on a county's list, as written, with its unit and where it stands (`on`, in state plane feet): for parcels whose own file gives no street number. */
function addressPoints(work, county) {
  const dir = newestList(work, county.toUpperCase().replace(/[^A-Z]/g, ''));
  const gdb = path.join(dir, fs.readdirSync(dir).find((entry) => entry.endsWith('.gdb')));
  const table = [...catalog(gdb).keys()].find((name) => !name.startsWith('GDB_'));
  const points = [];
  for (const row of tableRows(gdb, table, ['St_Address', 'Unit', 'Post_Code', 'Post_Comm', 'Long', 'Lat'])) {
    const zip = /^\d{5}/.exec(row.Post_Code || '')?.[0];
    const line = String(row.St_Address || '').trim().replace(/\s+/g, ' ');
    if (zip && /^[1-9]/.test(line) && Number.isFinite(row.Long) && Number.isFinite(row.Lat)) points.push({ line, unit: String(row.Unit || '').trim(), zip, city: city(row.Post_Comm || ''), on: [row.Long, row.Lat] });
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (!points.length) throw new Error(`The state's list for ${county} has no addresses`);
  return points;
}

module.exports = { addressList, addressPoints, fillPlaces, STATE_PLANE_FEET };
