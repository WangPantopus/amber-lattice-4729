'use strict';
// Ohio's address points, and its counties' address lines read against them, for the connectors that read many of its counties at once (oh-parcels,
// oh-auditors) and oh-licking. The points are the state's (OGRIP's Location Based Response System), published for public use at the user's own risk,
// as is (read December 22, 2026): 5.6 million addresses with the ZIP and postal town most counties' own files leave out.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { download } = require('./tables.cjs');
const { catalog, rows } = require('./fgdb.cjs');
const { getJson, layerRows, cached } = require('./services.cjs');
const { streetParts, zipCode, onRecord } = require('./addresses.cjs');
const { positive, word } = require('./values.cjs');
const { addressFinder } = require('./parcel-points.cjs');

const POINTS = 'https://www.arcgis.com/sharing/rest/content/items/fac474ddf27c4386955a5bdc0e91c7e7/data';
// The state's parcel file, put together from its counties' own.
const PARCELS = 'https://services2.arcgis.com/MlJ0G8iWUyC7jAmu/arcgis/rest/services/OhioStatewidePacels_full_view/FeatureServer/0';
const POINT_COLUMNS = ['COUNTY', 'HOUSENUM', 'UNITNUM', 'ST_PREFIX', 'ST_NAME', 'ST_TYPE', 'ST_SUFFIX', 'ZIPCODE', 'USPS_CITY', 'X', 'Y'];

// Ohio's numbered roads by one name each, however a county writes them: "S R 56", "STATE RTE 56", "56 SR", "CO 9 RD", "JACKSON TWP RD 7".
const KIND = '(?:RD|ROAD|HWY|HIGHWAY|RT|RTE|ROUTE)';
const NUMBER = '(\\d+[A-Z]?(?:-\\d+[A-Z]?)?|[A-Z](?:-?\\d+[A-Z]?)?)(?![A-Z0-9])';
const ROADS = [
  [new RegExp(`^U ?S[ -](?:${KIND} )?(\\d+[A-Z]?)(?![A-Z0-9])`), 'US HIGHWAY $1'],
  [new RegExp(`^(?:S ?[RH]|ST(?:ATE)? ${KIND}|STATE)[ -](\\d+[A-Z]?)(?![A-Z0-9])(?: HWY)?`), 'STATE ROUTE $1'],
  [/^(?:RT|RTE|ROUTE|HWY|HIGHWAY) (\d+[A-Z]?)(?![A-Z0-9])(?: ST)?/, 'ROUTE $1'],
  [new RegExp(`^(?:[A-Z]+ ){0,2}(?:CO|COUNTY|CNTY) ${KIND} ${NUMBER}`), 'COUNTY ROAD $1'],
  [/^(?:C ?[RH]|CO|COUNTY)[ -](\d+[A-Z]?)(?![A-Z0-9])(?: RD)?/, 'COUNTY ROAD $1'],
  [new RegExp(`^(?:[A-Z]+ ){0,2}(?:TWP|TWSP|TOWNSHIP) ${KIND} ${NUMBER}`), 'TOWNSHIP ROAD $1'],
  [/^(?:T ?[RH]|TWP|TOWNSHIP)[ -](\d+[A-Z]?)(?![A-Z0-9])(?: RD)?/, 'TOWNSHIP ROAD $1'],
  // Lawrence's private drives are written with the road they're off: "PVT DR 12 CO RD 7".
  [/^(?:PVT|PRIVATE) (DR|RD|LN) (\d+[A-Z]?)(?![A-Z0-9])(?: (?:CO|TWP|ST|STATE|US)\b.*)?/, 'PRIVATE $1 $2'],
];
const DIRECTION = /^(?:[NSEW]|[NS][EW]|NORTH|SOUTH|EAST|WEST) /;

/** A street with its numbered road renamed, and how many of its words that took: [street, words], or null for any other street. */
function numberedRoad(street) {
  const turned = street.replace(/^((?:[NSEW] )?)(\d+[A-Z]?) (US|S ?R|C ?R|T ?R)$/, '$1$3 $2');
  const direction = DIRECTION.exec(turned)?.[0] || '';
  for (const before of direction ? ['', direction] : ['']) {
    const road = turned.slice(before.length);
    for (const [pattern, name] of ROADS) if (pattern.test(road)) return [before + road.replace(pattern, name), before.split(' ').length - 1 + name.split(' ').length];
  }
  return null;
}

/** What tells one road from another: a numbered road's number, whatever kind of road it's called; any other's name without its spaces. */
function roadKey({ name, suffix }) {
  const [, kind, number] = /^(US|SR|ROUTE|CR|TOWNSHIP RD|RD) (\S.*)$/.exec(name) || [];
  if (number) return `${/^(?:US|SR|ROUTE)$/.test(kind) ? 'HWY' : 'RD'} ${number}`;
  return suffix === 'RD' && /^(?:\d+[A-Z]?|[A-Z])(?: \d+[A-Z]?)?$/.test(name) ? `RD ${name}` : name.replace(/ /g, '');
}

/** The other ways to read a street: "SNOW HILL NE RD" with its direction after its type, "PARK BV" with its type written out. */
const TYPES = { AV: 'AVE', BV: 'BLVD', CI: 'CIR', CR: 'CIR', HY: 'HWY', LA: 'LN', PK: 'PIKE', PW: 'PKWY', TE: 'TER', TL: 'TRL' };
function otherwise(address) {
  const [, name, last] = /^(.+) ([A-Z]+)$/.exec(address.name) || [];
  if (!name) return null;
  if (address.suffix && !address.post && /^(?:[NSEW]|[NS][EW])$/.test(last)) return { ...address, name, post: last };
  return !address.suffix && TYPES[last] ? { ...address, name, suffix: TYPES[last] } : null;
}

const NO_NAME = /^(?:RD|LOT|SR|CR|TR|TRL|US|ROUTE|HIGHWAY|[NSEW]|[NS][EW])$/;
const NO_NAME_ALONE = /^(?:STATE|COUNTY|TOWNSHIP)$/;
const parted = ({ pre, suffix, post }) => `${pre}|${suffix}|${post}`;
const agree = (a, b) => ['pre', 'suffix', 'post'].every((part) => !a[part] || !b[part] || a[part] === b[part]);

/**
 * Reads the counties' address lines against the list of address points. The state joined each county's columns with a space, blank ones too, so a line
 * runs on into whatever came next, a town, a ZIP, a lot's number: "123  MAIN ST  SPRINGFIELD 45503", "123 N HIGH ST UNION TWP". The street is
 * the longest start of the line that the list knows, best of all with that house on it.
 */
function lineReader(points) {
  const houses = new Map();
  const streets = new Map();
  const towns = new Set(['OH', 'OHIO']);
  const add = (map, key, point) => (map.has(key) ? map.get(key).push(point) : map.set(key, [point]));
  for (const point of points) {
    const road = roadKey(point);
    add(houses, `${point.number}|${road}`, point);
    if (!streets.has(road)) streets.set(road, new Map());
    streets.get(road).set(parted(point), point);
    if (point.city) towns.add(point.city);
  }
  const lookUp = (address) => {
    const road = roadKey(address);
    const alike = (list) => {
      const exact = list.find((point) => parted(point) === parted(address));
      return [exact || list.find((point) => agree(point, address)), Boolean(exact)];
    };
    const [house, houseExact] = alike(houses.get(`${address.number}|${road}`) || []);
    if (house) return { address, point: house, rank: houseExact ? 4 : 3, exact: houseExact };
    const [street, streetExact] = alike([...(streets.get(road)?.values() || [])]);
    return street ? { address, point: street, rank: streetExact ? 2 : 1, exact: streetExact } : null;
  };
  const known = (address) => {
    const other = otherwise(address);
    return lookUp(address) || (other && lookUp(other));
  };
  /** @returns {{ address: object, line: string, zip: string } | null} */
  return (text, { condo = false } = {}) => {
    const written = String(text ?? '').toUpperCase().replace(/\./g, '').replace(/\([^)]*\)?/g, ' ').replace(/,/g, '  ').trim().replace(/(\s)\s+/g, '$1$1');
    const [zip = ''] = /\b4[345]\d{3}(?=(?:-\d{4})?$)/.exec(written) || [];
    const [, number, rest = ''] = /^([1-9]\d*[A-Z]?(?:-\d+[A-Z]?)?(?:\s+\d\/\d)?)\s+(\S.*)$/.exec(written) || [];
    if (!number) return null;
    // Where a gap comes before a word, counted from the line's end, so a road's new name doesn't move it.
    const pieces = rest.split(' ');
    const gaps = new Set();
    for (let at = pieces.length - 1, after = 0; at >= 0; at -= 1) if (pieces[at]) after += 1; else gaps.add(after);
    const street = pieces.filter(Boolean).join(' ').replace(/^(N|S)O (?=\d+(?:ST|ND|RD|TH)\b)/, '$1 ').replace(/ \d+ LOT\b.*$/, '');
    const road = numberedRoad(street);
    const [named, taken] = road || [street, 1];
    const words = named.split(' ');
    const endsWell = (end) => {
      // A numbered road ends at its number.
      if (gaps.has(words.length - end) || (road && end === taken)) return true;
      let next = end + 1;
      while (next < words.length && !gaps.has(words.length - next)) next += 1;
      const tail = words.slice(end, next).join(' ').replace(/ ?\b4[345]\d{3}(?:-\d{4})?$/, '').replace(/ (?:OH|OHIO)$/, '').replace(/^(?:[A-Z]-)?\d{1,3} /, '');
      return !tail || towns.has(tail) || /^(?:SD|WH LOT)$/.test(tail) || /^[A-Z]+(?: [A-Z]+)? (?:(?:TWP|TOWNSHIP)\b|(?:CITY|VILLAGE)$)/.test(tail);
    };
    let best = null;
    let plain = null;
    for (let end = words.length; end >= taken; end -= 1) {
      const line = `${number} ${words.slice(0, end).join(' ')}`;
      const address = parse(line);
      if (!address || !address.name || NO_NAME.test(address.name) || (!address.suffix && NO_NAME_ALONE.test(address.name))) continue;
      // A number after the street is a unit where the line says so, or the home is a condominium.
      if (address.unit && (address.unit.length > 6 || /^4[345]\d{3}$/.test(address.unit) || !(condo || / (?:APT|UNIT|STE|SUITE|#) ?\S+$/.test(line)))) continue;
      const found = known(address);
      if (found && found.rank > (best?.rank || 0) && ((found.exact && found.address.suffix) || endsWell(end))) best = { ...found, line };
      if (endsWell(end)) plain = { address, line };
    }
    if (!best) return plain && { ...plain, zip };
    // The list's name for the road: a county that calls every highway a state route is put right.
    const { point: { name, suffix }, address, line } = best;
    return { address: address.name === name ? address : { ...address, name, suffix: suffix || address.suffix }, line, zip };
  };
}

function pointOf(row) {
  const zip = zipCode(row.ZIPCODE);
  const number = String(row.HOUSENUM ?? '').trim();
  // Delaware writes these in feet.
  if (!/^[1-9]/.test(number) || !zip || !(Math.abs(row.X) <= 180) || !(Math.abs(row.Y) <= 90) || !row.X) return null;
  const [pre, name, suffix, post, unit] = [row.ST_PREFIX, row.ST_NAME, row.ST_TYPE, row.ST_SUFFIX, row.UNITNUM].map((value) => (word(value) || '').toUpperCase());
  if (!name) return null;
  const road = numberedRoad([name, suffix].filter(Boolean).join(' ').replace(/\./g, ''));
  const line = [number, pre, road ? road[0] : [name, suffix].filter(Boolean).join(' '), post].filter(Boolean).join(' ');
  const address = road ? parse(line, unit) : streetParts({ number, pre, name, suffix, post, unit });
  return address && { ...address, zip, city: (word(row.USPS_CITY) || '').toUpperCase(), on: [row.X, row.Y], x: row.X, y: row.Y, line: onRecord(line) };
}

/**
 * The state's address points for some counties.
 * @param {string} dir                 Where the file is kept while the build runs
 * @param {Record<string, string>} counties  Their names by county code, as the state spells them
 * @returns {Map<string, object[]>} By county code, as addressFinder reads them
 */
function ohioPoints(dir, counties) {
  const folder = path.join(dir, 'points');
  if (!fs.existsSync(folder)) {
    const zip = path.join(dir, 'points.zip');
    download(POINTS, zip);
    execFileSync('unzip', ['-q', '-o', zip, '-d', folder], { maxBuffer: 1e9 });
    execFileSync('chmod', ['-R', 'u+w', folder]);
  }
  const table = catalog(path.join(folder, fs.readdirSync(folder).find((file) => file.endsWith('.gdb')))).get('Statewide_LBRS_Address_Points');
  if (!table) throw new Error('Ohio\'s address point file no longer has its table');
  const letters = (name) => String(name || '').toUpperCase().replace(/[^A-Z]/g, '');
  const codes = new Map(Object.entries(counties).map(([fips, name]) => [letters(name), fips]));
  if (codes.has('PUTNAM')) codes.set('PUTNUM', codes.get('PUTNAM')); // as the file spells it
  const points = new Map(Object.keys(counties).map((fips) => [fips, []]));
  for (const row of rows(table, POINT_COLUMNS)) {
    const fips = codes.get(letters(row.COUNTY));
    const point = fips && pointOf(row);
    if (point) points.get(fips).push(point);
  }
  return points;
}

// Working out where every parcel of a county stands takes a map server up to an hour, so it's asked only for the homes that need it.
const AT_ONCE = 200; // a longer address than that many numbers make is refused
async function* middlesOf(layer, oid, ids) {
  for (let at = 0; at < ids.length; at += AT_ONCE) {
    const { features = [] } = await getJson(`${layer}/query?outFields=${oid}&returnGeometry=false&returnCentroid=true&outSR=4326&f=json&objectIds=${ids.slice(at, at + AT_ONCE).join(',')}`, 'Where parcels stand');
    for (const { attributes, centroid } of features) if (centroid) yield { id: attributes[oid], middle: [centroid.x, centroid.y] };
  }
}

/**
 * Gives a county's parcels their addresses, with the ZIP and town of the state's list. A home whose address the list has in two places, or in none, and
 * whose line names no ZIP, is asked for on its map (`layer`): the nearest address there says which town it's in.
 * @param {object[]} parcels  Changed in place: each has `text` (its line as the county writes it) or `own` (its address, already read, with any `zip`),
 *   `home`, `condo`, `id` (its number on the map layer), and may have `middle` ([longitude, latitude]) and `here` (the points inside it); each gets
 *   `place`: { address, matched, line }
 * @param {object[]} points   The county's address points
 * @param {object} map        { layer, oid: its number column, file: where the answers are kept while the build runs }
 * @returns {Promise<{ theirs: number, matched: number, points: number, none: number, asked: number }>}
 */
async function placeParcels(parcels, points, { layer, oid, file }) {
  const { complete, onlyPlace, unmapped, standing } = addressFinder(points, { degrees: true });
  const read = lineReader(points);
  const unsure = new Map();
  for (const parcel of parcels) {
    if (!parcel.own) {
      const { address, line, zip } = read(parcel.text, { condo: parcel.condo }) || {};
      Object.assign(parcel, { own: address, line, zip });
    }
    const { own, zip } = parcel;
    if (!own || parcel.middle) continue;
    parcel.place = onlyPlace(own, zip) || unmapped({ ...own, zip });
    if (!parcel.place && parcel.home && parcel.id) unsure.set(parcel.id, parcel);
  }
  for await (const { id, middle } of cached(file, () => middlesOf(layer, oid, [...unsure.keys()]))) if (unsure.has(id)) unsure.get(id).middle = middle;
  const count = { theirs: 0, matched: 0, points: 0, none: 0, asked: unsure.size };
  for (const parcel of parcels) {
    const { own, line, here = [], alone, middle } = parcel;
    if (!parcel.place) parcel.place = own ? complete(own, here, middle) : alone && standing(alone);
    if (!parcel.place) {
      count.none += 1;
      continue;
    }
    if (own && line) parcel.place.line = onRecord(line);
    count[own ? 'theirs' : 'points'] += 1;
    if (parcel.place.matched) count.matched += 1;
  }
  return count;
}

/** A county's parcels on the state's map: Map(number, letters and digits only -> { id, sqft }), a parcel's area its pieces' together. */
async function mapParcels(file, name) {
  const parcels = new Map();
  for await (const row of cached(file, () => layerRows(PARCELS, ['LocalParcelID', 'Shape__Area'], { where: `County='${name}'`, pageSize: 32000, standard: true }))) {
    const key = parcelKey(row.LocalParcelID);
    if (!key) continue;
    if (parcels.has(key)) parcels.get(key).sqft += positive(row.Shape__Area) || 0;
    else parcels.set(key, { id: row.OBJECTID, sqft: positive(row.Shape__Area) || 0 });
  }
  return parcels;
}
const parcelKey = (number) => String(number ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Ohio's land use codes (Ohio Administrative Code 5703-25-10): 510-519 a one-family dwelling (by lot size, in some counties), 520-539 two and three
 * families, 540-549 and 560-567 a manufactured home, 550-555 a condominium unit, 401-403 apartments, 500-505 residential vacant land. `dwelling`:
 * the county describes a dwelling there, which on farmland is the farmhouse, and under another residential code a home whose kind isn't said.
 * @returns {[string, string|null]} The record's kind and home type
 */
function landUse(code, { unit = '', dwelling = false, worth = 0 } = {}) {
  if (/^51\d$/.test(code)) return ['property', 'house'];
  if (/^55[0-5]$/.test(code)) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/^(?:54\d|56[0-7])$/.test(code)) return ['property', 'mobile_home'];
  if (/^5[23]\d$/.test(code)) return ['building', 'multi_unit'];
  if (/^40[1-3]$/.test(code)) return ['building', 'apartment'];
  // A farm, or a lot coded vacant, with a building worth $20,000 or more: what stands there isn't said.
  if (!dwelling && worth >= 20000 && /^(?:1\d\d|50[0-5])$/.test(code)) return ['property', null];
  if (/^50[0-5]$/.test(code)) return ['parcel', null];
  if (dwelling && /^1\d\d$/.test(code)) return ['property', 'house'];
  if (dwelling && /^5\d\d$/.test(code)) return ['property', null];
  return ['other', null];
}
const USES = { 50: 'Residential vacant land', 51: 'One-family dwelling', 52: 'Two-family dwelling', 53: 'Three-family dwelling', 54: 'Manufactured home', 55: 'Condominium unit', 56: 'Manufactured home' };
/** What a code is called, for the codes every county uses one way. */
const useName = (code) => (/^56[89]$/.test(code) ? null : USES[String(code).slice(0, 2)] || null);

module.exports = { PARCELS, ohioPoints, placeParcels, mapParcels, parcelKey, landUse, useName, lineReader, pointOf };
