'use strict';
// The ZIP and town of a property whose county's file gives none, from a map of ZIP codes, by where the parcel stands: the county's own, or the Census
// Bureau's ZIP Code Tabulation Areas (public domain), which give each block the ZIP most of its addresses have. For a county with no address list that has
// ZIPs (address-places.cjs): a ZIP code's edge is drawn along streets, so a home beside one can fall on the wrong side, and the town a person types still
// finds it. The ZIP and town are how a property is looked up, never a fact on its record.

const { layerShapes } = require('./services.cjs');
const { inRings } = require('./counties.cjs');
const { zipCode } = require('./addresses.cjs');
const { word } = require('./values.cjs');
const { log } = require('./log.cjs');

// Fewer of a county's records with a ZIP than this, and one of the maps has changed.
const LEAST_PLACED = 0.9;

/**
 * A map of ZIP codes, read once for all the records it places.
 * @param {object} map  { layer, zip and city: its columns, options: layerShapes' }
 */
async function readZones({ layer, zip, city = null, options = {} }) {
  const zones = [];
  for await (const { attributes, rings } of layerShapes(layer, [zip, city].filter(Boolean), options)) {
    const code = zipCode(attributes[zip]);
    if (!code) continue;
    const xs = rings.flat().map(([x]) => x);
    const ys = rings.flat().map(([, y]) => y);
    const [least, most] = [(values) => values.reduce((a, b) => Math.min(a, b)), (values) => values.reduce((a, b) => Math.max(a, b))];
    // inRings reads each ring as one flat list of coordinates.
    zones.push({ code, town: (city && word(attributes[city])?.toUpperCase()) || '', rings: rings.map((ring) => ring.flat()), box: [least(xs), least(ys), most(xs), most(ys)] });
  }
  if (!zones.length) throw new Error('A map of ZIP codes is empty');
  return zones;
}

/** The Census Bureau's ZIP areas that start with one of these three digits or more, for a county or a state. */
const censusZones = (...starts) => readZones({ layer: 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/PUMA_TAD_TAZ_UGA_ZCTA/MapServer/1', zip: 'ZCTA5', options: { where: starts.map((start) => `ZCTA5 LIKE '${start}%'`).join(' OR '), pageSize: 25 } });

/**
 * Gives a county's records their ZIP, and a town where the county names none, changed in place.
 * @param {object[]} records   The county's records, condominium buildings and all
 * @param {(record: object) => [number, number]|null|undefined} pointOf  Its parcel's longitude and latitude
 * @param {object} map         { name: the county's, zones: what readZones read, or its own arguments }
 */
async function zoneRecords(records, pointOf, { name, zones: read = null, ...map }) {
  const zones = read || await readZones(map);
  const places = new Map();
  for (const record of records) {
    const [x, y] = pointOf(record) || [];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const zone = zones.find(({ box, rings }) => x >= box[0] && y >= box[1] && x <= box[2] && y <= box[3] && inRings(rings, x, y));
    if (zone) places.set(record.id, zone);
  }
  // A condominium building takes its first unit's.
  for (const { id, parent } of records) if (parent && places.has(id) && !places.has(parent)) places.set(parent, places.get(id));
  for (const { id, address } of records) {
    const zone = places.get(id);
    if (!zone) continue;
    address.zip ||= zone.code;
    address.city ||= zone.town;
  }
  const found = records.filter(({ address }) => address.zip).length;
  log(`${name}: ${found} of ${records.length} records have a ZIP, from ${read ? 'a' : 'its'} map of ${zones.length} ZIP code areas`);
  if (found < LEAST_PLACED * records.length) throw new Error(`Only ${found} of ${records.length} records for ${name} found a ZIP`);
}

module.exports = { readZones, censusZones, zoneRecords };
