'use strict';
// The ZIP and town of a property whose county's file gives none, from a list of addresses that have them: Pantopus's own address registry, or a
// county's or state's list. With no ZIP a record answers for every ZIP its county reaches, so where one number and street stands in two towns, or on
// both sides of the county line, a person is shown a stranger's home (at least 4,916 addresses in 14 counties, December 2026). The ZIP and town are
// how a property is looked up, never a fact on its record.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const { statePath, releasePath } = require('../../../backend/services/propertyRecords/format');
const { log } = require('./log.cjs');

// Distances are in feet. Addresses are kept in squares an eighth of a mile wide and looked for up to five miles away.
const SQUARE = 660;
const SQUARES_AWAY = 40;
const MILE = 5280;
const FEET_A_DEGREE = 364813;
// Two listings of one line nearer than this are one place listed twice (Camden's draft list has 568, all but five within 50 feet). Farther apart
// they're two places.
const ONE_PLACE = 500;
// Two houses apart, or three: an address this near a parcel is on its street, and its ZIP is the parcel's (placeNearby).
const NEXT_DOOR = 500;
// Fewer of a county's records with a ZIP than this, and its map or its list has changed (December 2026: 96% in Johnson, Texas, to all of them).
const LEAST_PLACED = 0.9;

// How the server matches a line to a record (identity.js onStreet): the number without the zeros some counties pad it with (Carteret's "000123"), the
// street's name, and its direction and type the same or one side not saying.
const lineKey = ({ number, name }) => `${String(number ?? '').replace(/^0+(?=\d)/, '')}|${name}`;
const sameStreet = (a, b) => ['pre', 'suffix', 'post'].every((part) => !a[part] || !b[part] || a[part] === b[part]);

/**
 * Finds a property's ZIP and town on a list of addresses.
 * @param {Iterable<object>} listed  Addresses as addressKey reads them, each with its `zip`, its `city` if the list names one, and point (`x`, `y`)
 * @param {object} [options] { degrees: points are longitude and latitude, not feet }
 * @returns {{ size: number, placeOf: Function, listingOf: Function, isElsewhere: Function, zipOfLine: Function }}
 *   listingOf(address, point): a parsed address's own listing when that stands within a mile of its parcel's point, else the nearest address's
 *   isElsewhere(address, listing, town): whether the line also stands in another place under another ZIP, in `town` or, with none given, anywhere
 *   placeOf(address, point): the listing's { zip, city }, the town left out where the line stands twice in it
 *   feetFrom(listing, point): how far a listing stands from a point
 *   zipOfLine(address): for a parcel with no point: the ZIP its line is listed in, when that's one. Where both name a town, it has to be the same
 */
function placeFinder(listed, { degrees = false } = {}) {
  const squares = new Map();
  const lines = new Map();
  let size = 0;
  const file = (map, key, entry) => (map.has(key) ? map.get(key).push(entry) : map.set(key, [entry]));
  // Degrees are read as feet at the list's own latitude: near enough for distances within a county.
  let [across, up] = [1, 1];
  const inFeet = ([x, y]) => [x * across, y * up];
  for (const { x: lng, y: lat, zip, city, number, name, pre, suffix, post } of listed) {
    if (degrees && !size) [across, up] = [FEET_A_DEGREE * Math.cos((lat * Math.PI) / 180), FEET_A_DEGREE];
    const [x, y] = inFeet([lng, lat]);
    const entry = { x, y, zip, city, pre, suffix, post };
    size += 1;
    file(squares, `${Math.floor(x / SQUARE)},${Math.floor(y / SQUARE)}`, entry);
    file(lines, lineKey({ number, name }), entry);
  }

  const feet = (entry, [x, y]) => Math.hypot(entry.x - x, entry.y - y);
  const nearest = (point) => {
    const [column, row] = point.map((value) => Math.floor(value / SQUARE));
    let best = null;
    // Outward a ring of squares at a time: once an address is nearer than the next ring can be, it's the nearest.
    for (let ring = 0; ring <= SQUARES_AWAY && !(best && feet(best, point) <= (ring - 1) * SQUARE); ring += 1) {
      for (let sideways = -ring; sideways <= ring; sideways += 1) {
        for (let upward = -ring; upward <= ring; upward += Math.abs(sideways) === ring ? 1 : 2 * ring) {
          for (const entry of squares.get(`${column + sideways},${row + upward}`) || []) if (!best || feet(entry, point) < feet(best, point)) best = entry;
        }
      }
    }
    return best;
  };
  const onLine = (address) => (lines.get(lineKey(address)) || []).filter((entry) => sameStreet(entry, address));
  const listingOf = (address, at) => {
    if (!at) return null;
    const point = inFeet(at);
    const [own] = onLine(address).sort((a, b) => feet(a, point) - feet(b, point));
    return own && feet(own, point) < MILE ? own : nearest(point);
  };
  const isElsewhere = (address, listing, town = null) => onLine(address)
    .some((entry) => (!town || entry.city === town) && entry.zip !== listing.zip && feet(entry, [listing.x, listing.y]) > ONE_PLACE);
  const placeOf = (address, at) => {
    const listing = listingOf(address, at);
    // The same line somewhere else in the same town, under another ZIP (around Hickory, 221 times): only the ZIP tells them apart, and a town would
    // answer for either (identity.js inZip).
    return listing && { zip: listing.zip, city: isElsewhere(address, listing, listing.city) ? '' : listing.city };
  };
  const zipOfLine = (address) => {
    const same = onLine(address).filter((entry) => !address.city || !entry.city || entry.city === address.city);
    return same.length && same.every(({ zip }) => zip === same[0].zip) ? same[0].zip : null;
  };
  return { size, placeOf, listingOf, isElsewhere, zipOfLine, feetFrom: (listing, at) => feet(listing, inFeet(at)) };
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

/**
 * What the address registry holds for a county (registryFormat.js), record by record. Null where there's no storage to read (a local run) or the
 * county has no release; a copy that fails throws.
 */
function registryRecords(work, { fips, state }) {
  const bucket = process.env.PROPERTY_INDEX_BUCKET;
  if (!bucket) return null;
  const dir = path.join(work, 'registry', fips);
  fs.mkdirSync(dir, { recursive: true });
  const read = (name) => {
    const file = path.join(dir, path.basename(name));
    try {
      execFileSync('aws', ['s3', 'cp', `s3://${bucket}/index/registry/${name}`, file, '--only-show-errors'], { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (err) {
      // The registry holds no file for a state it has no addresses in (New Hampshire): storage says it isn't there, or that it can't be listed.
      if (name === statePath(state) && /\(40[34]\)/.test(String(err.stderr))) return null;
      // The command's own message names the storage, and the logs are public.
      throw new Error('The address registry can\'t be read');
    }
    return fs.readFileSync(file);
  };
  const holds = read(statePath(state));
  const county = holds && JSON.parse(holds.toString('utf8')).jurisdictions?.[fips];
  if (!county?.release || county.status === 'withdrawn') return null;
  const release = releasePath(fips, county.release);
  const { lengths } = JSON.parse(zlib.gunzipSync(read(`${release}/manifest.json.gz`)).toString('utf8'));
  const bytes = read(`${release}/data.bin`);
  fs.rmSync(dir, { recursive: true, force: true });
  return (function* blocks() {
    let at = 0;
    for (const length of lengths) {
      yield* JSON.parse(zlib.gunzipSync(bytes.subarray(at, at + length)).toString('utf8'));
      at += length;
    }
  }());
}

// A source can name a government where the town goes: "CITY OF MADISON" is Madison, and "UNINCORPORATED" is no town at all.
const townOf = (city) => (/^UNINCORPORATED/.test(city || '') ? undefined : city?.replace(/^(?:CITY|TOWN|VILLAGE|BOROUGH) OF /, ''));

/** The registry's street addresses with a ZIP, for placeFinder: a building stands for its units. */
function* registryList(records) {
  for (const { kind, address, point } of records) if (kind !== 'unit' && address.zip && point) yield { ...address, city: townOf(address.city), x: point[0], y: point[1] };
}

/**
 * Gives a county's records their ZIP, and a town where the county names none, once condoBuildings has run (fillPlaces): from `listed`, or else the
 * address registry. A county that needs them isn't built without them, so its last release stands. A run with no registry to read (no storage key)
 * says so and leaves them out.
 * @param {object[]} records                          The county's records, changed in place
 * @param {(record: object) => [number, number]|null|undefined} pointOf  Its parcel's longitude and latitude
 * @param {object} county                             { work, fips, state, name, listed: another list, as placeFinder reads it }
 */
function placeRecords(records, pointOf, { work, fips, state, name, listed = null }) {
  if (!listed && !process.env.PROPERTY_INDEX_BUCKET) {
    log(`${name}: no address registry here, so its records take no ZIP from it`);
    return;
  }
  const { size, listingOf, isElsewhere, zipOfLine } = placeFinder(listed || registryList(registryRecords(work, { fips, state }) || []), { degrees: true });
  if (!size) throw new Error(`The address list for ${name} has no ZIP codes`);
  // A condo building isn't looked for: it takes its first unit's place.
  const complexes = new Set(records.map(({ parent }) => parent));
  const homes = records.filter(({ id }) => !complexes.has(id));
  const places = new Map();
  for (const record of homes) {
    const listing = listingOf(record.address, pointOf(record));
    // A ZIP that names no home here falls back to the person's town (identity.js inZip), so where the line also stands under another ZIP the
    // record names none. Otherwise the county's own town stays: a list's can be a government's, not the one people write.
    if (listing) places.set(record.id, { zip: listing.zip, city: isElsewhere(record.address, listing) ? '' : record.address.city || listing.city || '' });
  }
  // A property with no place on the map (a mobile home on another's land, say) takes the ZIP of the land's record, or of its line on the list.
  const placed = placeFinder(homes.filter(({ id }) => places.has(id)).map(({ id, address }) => ({ ...address, zip: places.get(id).zip, x: 0, y: 0 })));
  for (const { id, address } of homes) {
    const zip = places.has(id) ? null : placed.zipOfLine(address) || zipOfLine(address);
    if (zip) places.set(id, { zip, city: address.city });
  }
  // Properties at one address that the county's towns tell apart and ZIPs wouldn't stay as the county wrote them: once a record has a ZIP, the
  // server no longer asks the town (identity.js inTown).
  const sites = new Map();
  for (const { id, address } of homes) {
    const site = ['number', 'pre', 'name', 'suffix', 'post', 'unit', 'building'].map((part) => address[part] || '').join('|');
    if (!sites.has(site)) sites.set(site, []);
    sites.get(site).push({ id, town: address.city, zip: places.get(id)?.zip });
  }
  for (const here of sites.values()) {
    if (new Set(here.map(({ town }) => town)).size > new Set(here.map(({ zip }) => zip)).size) for (const { id } of here) places.delete(id);
  }
  fillPlaces(records, places);
  const found = records.filter(({ address }) => address.zip).length;
  log(`${name}: ${found} of ${records.length} records have a ZIP, from a list of ${size} addresses`);
  if (found < LEAST_PLACED * records.length) throw new Error(`Only ${found} of ${records.length} records for ${name} found a ZIP`);
}

/**
 * For a county whose addresses the registry holds only in part, before a map of ZIP codes places the rest (zip-zones.cjs): the ZIP of each record the
 * registry lists, or lists a neighbor of, and its town where the county names none. A run with no registry, or a county it doesn't hold, places none.
 * Arguments as placeRecords'.
 */
function placeNearby(records, pointOf, { work, fips, state, name }) {
  const { size, listingOf, isElsewhere, feetFrom } = placeFinder(registryList(registryRecords(work, { fips, state }) || []), { degrees: true });
  let placed = 0;
  for (const record of size ? records : []) {
    const at = record.address.zip ? null : pointOf(record);
    const listing = at && listingOf(record.address, at);
    if (!listing || feetFrom(listing, at) > NEXT_DOOR) continue;
    record.address.zip = listing.zip;
    record.address.city = isElsewhere(record.address, listing) ? '' : record.address.city || listing.city || '';
    placed += 1;
  }
  log(`${name}: ${placed} of ${records.length} records take their ZIP from ${size} listed addresses`);
}

module.exports = { placeFinder, fillPlaces, registryRecords, placeRecords, placeNearby };
