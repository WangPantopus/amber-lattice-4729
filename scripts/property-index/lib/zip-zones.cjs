'use strict';
// The ZIP and town of a property whose county's file gives none, from the county's own map of its ZIP codes, by where the parcel stands. For a county
// that publishes such a map and no address list with ZIPs (address-places.cjs): a ZIP code's edge is drawn along streets, so a home beside one can
// fall on the wrong side, and the town a person types still finds it. The ZIP and town are how a property is looked up, never a fact on its record.

const { layerShapes } = require('./services.cjs');
const { inRings } = require('./counties.cjs');
const { zipCode } = require('./addresses.cjs');
const { word } = require('./values.cjs');
const { log } = require('./log.cjs');

// Fewer of a county's records with a ZIP than this, and one of the maps has changed.
const LEAST_PLACED = 0.9;

/**
 * Gives a county's records their ZIP, and a town where the county names none, changed in place.
 * @param {object[]} records   The county's records, condominium buildings and all
 * @param {(record: object) => [number, number]|null|undefined} pointOf  Its parcel's longitude and latitude
 * @param {object} zones       { name: the county's, layer: its ZIP code map, zip and city: that map's columns, options: layerShapes' }
 */
async function zoneRecords(records, pointOf, { name, layer, zip, city = null, options = {} }) {
  const zones = [];
  for await (const { attributes, rings } of layerShapes(layer, [zip, city].filter(Boolean), options)) {
    const code = zipCode(attributes[zip]);
    if (!code) continue;
    const xs = rings.flat().map(([x]) => x);
    const ys = rings.flat().map(([, y]) => y);
    // inRings reads each ring as one flat list of coordinates.
    zones.push({ code, town: (city && word(attributes[city])?.toUpperCase()) || '', rings: rings.map((ring) => ring.flat()), box: [xs.reduce((a, b) => Math.min(a, b)), ys.reduce((a, b) => Math.min(a, b)), xs.reduce((a, b) => Math.max(a, b)), ys.reduce((a, b) => Math.max(a, b))] });
  }
  if (!zones.length) throw new Error(`${name}'s map of ZIP codes is empty`);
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
  log(`${name}: ${found} of ${records.length} records have a ZIP, from its map of ${zones.length} ZIP code areas`);
  if (found < LEAST_PLACED * records.length) throw new Error(`Only ${found} of ${records.length} records for ${name} found a ZIP`);
}

module.exports = { zoneRecords };
