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

const BUCKET = 'https://dit-cgia-gis-data.s3.amazonaws.com';
// The state plane's code, for a layer asked where its parcels are in it.
const STATE_PLANE_FEET = '2264';
// The list and the parcels share the state plane, in feet. Addresses are kept in squares an eighth of a mile wide and looked for up to five miles away.
const SQUARE = 660;
const SQUARES_AWAY = 40;
const MILE = 5280;
// Two listings of one line nearer than this are one place listed twice (Camden's draft list has 568, all but five within 50 feet). Farther apart
// they're two places.
const ONE_PLACE = 500;

// How the server matches a line to a record (identity.js onStreet): the number without the zeros some counties pad it with (Carteret's "000123"), the
// street's name, and its direction and type the same or one side not saying.
const lineKey = ({ number, name }) => `${String(number ?? '').replace(/^0+(?=\d)/, '')}|${name}`;
const sameStreet = (a, b) => ['pre', 'suffix', 'post'].every((part) => !a[part] || !b[part] || a[part] === b[part]);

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
 *   placeOf: a parsed address's ZIP and town: its own on the list when that stands within a mile of its parcel's point, else the nearest address's
 */
function addressList(work, county) {
  const dir = newestList(work, county.toUpperCase().replace(/[^A-Z]/g, ''));
  const gdb = path.join(dir, fs.readdirSync(dir).find((entry) => entry.endsWith('.gdb')));
  const table = [...catalog(gdb).keys()].find((name) => !name.startsWith('GDB_'));
  const squares = new Map();
  const towns = new Set();
  const streets = new Set();
  const lines = new Map();
  for (const row of tableRows(gdb, table, ['St_Address', 'Post_Code', 'Post_Comm', 'Long', 'Lat'])) {
    const { Long: x, Lat: y } = row;
    const zip = /^\d{5}/.exec(row.Post_Code || '')?.[0];
    const town = city(row.Post_Comm || '');
    if (!zip || !town || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    towns.add(town);
    const { number, name, pre, suffix, post } = parse(row.St_Address || '') || {};
    if (name) streets.add(name);
    const listed = { x, y, zip, city: town, pre, suffix, post };
    for (const [map, key] of [[squares, `${Math.floor(x / SQUARE)},${Math.floor(y / SQUARE)}`], [lines, lineKey({ number, name })]]) {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(listed);
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (!squares.size) throw new Error(`The state's list for ${county} has no ZIP codes`);

  const town = `\\s+(?:${[...towns].sort((a, b) => b.length - a.length).map((name) => name.replace(/ /g, '[ -]+')).join('|')})`;
  const [townAtEnd, townStateZip] = [new RegExp(`${town}$`, 'i'), new RegExp(`${town},?\\s+NC,?\\s+\\d{5}(?:-\\d{4})?$`, 'i')];
  const street = (text) => {
    const line = String(text ?? '').trim().replace(townStateZip, '').replace(/^(\d+ .+) \1(?= |$)/, '$1');
    // Some streets are named for a town, so a town alone goes only when the list has the street without it and not with it.
    const bare = line.replace(townAtEnd, '');
    return bare !== line && streets.has(parse(bare)?.name) && !streets.has(parse(line)?.name) ? bare : line;
  };
  const feet = (listed, [x, y]) => Math.hypot(listed.x - x, listed.y - y);
  const nearest = (point) => {
    const [column, row] = point.map((value) => Math.floor(value / SQUARE));
    let best = null;
    // Outward a ring of squares at a time: once an address is nearer than the next ring can be, it's the nearest.
    for (let ring = 0; ring <= SQUARES_AWAY && !(best && feet(best, point) <= (ring - 1) * SQUARE); ring += 1) {
      for (let across = -ring; across <= ring; across += 1) {
        for (let up = -ring; up <= ring; up += Math.abs(across) === ring ? 1 : 2 * ring) {
          for (const listed of squares.get(`${column + across},${row + up}`) || []) if (!best || feet(listed, point) < feet(best, point)) best = listed;
        }
      }
    }
    return best;
  };
  const placeOf = (address, point) => {
    if (!point) return null;
    const same = (lines.get(lineKey(address)) || []).filter((listed) => sameStreet(listed, address)).sort((a, b) => feet(a, point) - feet(b, point));
    const own = same.length && feet(same[0], point) < MILE ? same[0] : nearest(point);
    if (!own) return null;
    // The same line somewhere else in the same town, under another ZIP (around Hickory, 221 times): only the ZIP tells them apart, and a town would
    // answer for either (identity.js inZip).
    const twice = same.some((listed) => listed.city === own.city && listed.zip !== own.zip && feet(listed, [own.x, own.y]) > ONE_PLACE);
    return { zip: own.zip, city: twice ? '' : own.city };
  };
  return { street, placeOf };
}

/**
 * Gives the records with no ZIP the places found for them (`places`, by record id), once condoBuildings has run: a condo building's id is made from
 * its address, and must stay what it was. The building takes its first unit's place.
 */
function fillPlaces(records, places) {
  for (const { id, parent } of records) if (parent && !places.has(parent)) places.set(parent, places.get(id));
  // A file with no ZIP that names a town names a township or a municipality (Jackson, Alamance), not the town people write: both come from the list.
  for (const { id, address } of records) {
    const place = places.get(id);
    if (place && !address.zip) Object.assign(address, place);
    else if (place && !address.city) address.city = place.city;
  }
}

module.exports = { addressList, fillPlaces, STATE_PLANE_FEET };
