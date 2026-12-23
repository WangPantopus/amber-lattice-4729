'use strict';
// A county's own list of addresses, read once for a connector: by parcel number, for parcel-addresses.cjs, where the list gives one or by the parcel each stands on; or as
// points with a ZIP, for address-places.cjs.

const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { layerRows, layerShapes, cached } = require('./services.cjs');
const { cachedLayer } = require('./tables.cjs');
const { zipCode } = require('./addresses.cjs');
const { measure, pointFinder, pointsAlone } = require('./parcel-points.cjs');
const { word } = require('./values.cjs');

// About 200 meters, in degrees: how finely points are kept while they're looked for.
const SQUARE = 0.002;

/**
 * Each parcel's addresses: Map(parcel number -> [{ line, unit, city, zip, … }]).
 * @param {string} file     Where the rows are kept while a build runs
 * @param {string} layer    The address layer, ending in its number
 * @param {object} said     { columns, parcel: (row) => its parcel's number, address: (row) => { line, unit, city, zip }, least: fewer parcels than this and the list has changed, read: layerRows' options }
 */
async function addressesByParcel(file, layer, { columns, parcel, address, least, read = {} }) {
  const parcels = new Map();
  for await (const row of cached(file, () => layerRows(layer, columns, read))) {
    const number = String(parcel(row) ?? '').trim();
    const here = number && address(row);
    if (!here) continue;
    if (!parcels.has(number)) parcels.set(number, []);
    parcels.get(number).push(here);
  }
  if (parcels.size < least) throw new Error(`A county's address list has only ${parcels.size} parcels: it has changed`);
  return parcels;
}

/**
 * The list's addresses that have a ZIP, as placeRecords and addressesByPlace read them. `said`: { columns, line, unit, city, zip: (row) => each; use: (row) => what
 * the list says stands there }. A list with no ZIPs at all (`zip` not given) keeps every address, with its `point` for the county's ZIP map; so do the addresses of
 * a list that leaves some blank, where the county has such a map (`mapped`).
 */
async function addressPoints(file, layer, { columns, line, unit = () => '', city = () => '', zip = null, use = null, mapped = false, options = {} }) {
  const listed = [];
  for await (const row of cachedLayer(file, layer, columns, { points: true, ...options })) {
    const text = String(line(row) || '').trim();
    const address = parse(text, String(unit(row) || ''));
    const code = zip ? zipCode(zip(row)) : '';
    if (address?.name && (code || !zip || mapped) && Number.isFinite(row._lng) && Number.isFinite(row._lat)) listed.push({ ...address, line: text, zip: code, city: word(city(row))?.toUpperCase(), x: row._lng, y: row._lat, ...(code ? {} : { point: [row._lng, row._lat] }), ...(use ? { use: use(row) } : {}) });
  }
  return listed;
}

/**
 * Each parcel's addresses, by the parcel each stands on, for a list that names none: Map(parcel number -> [{ line, unit, city, zip, … }]). Where parcels lie on
 * one another, a point in more than one says which building and not whose, and is left out.
 * @param {string} file    Where the parcels' shapes are kept while a build runs
 * @param {string} layer   The parcel layer, ending in its number
 * @param {object} said    { field: its parcel number column, points: [{ line, unit, city, zip, x, y }] in longitude and latitude, read: layerShapes' options }
 */
async function addressesByPlace(file, layer, { field, points, read = {} }) {
  const pointsIn = pointFinder(points.map(({ x, y }) => ({ on: [x, y] })), SQUARE);
  const parcels = new Map();
  for await (const { number, rings } of cached(file, async function* shapes() {
    for await (const { attributes, rings: drawn } of layerShapes(layer, [field], read)) yield { number: attributes[field], rings: drawn };
  })) {
    const key = String(number ?? '').trim();
    if (!key) continue;
    const here = pointsIn(rings, measure(rings).box);
    if (parcels.has(key)) parcels.get(key).here.push(...here);
    else parcels.set(key, { here });
  }
  pointsAlone([...parcels.values()]);
  return new Map([...parcels].filter(([, { alone }]) => alone.length).map(([key, { alone }]) => [key, [...new Set(alone)].map((at) => points[at])]));
}

module.exports = { addressesByParcel, addressPoints, addressesByPlace };
