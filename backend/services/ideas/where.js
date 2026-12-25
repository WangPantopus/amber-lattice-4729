'use strict';

/**
 * The place one idea is looked for around (docs/product/autopilot-v2/11-finding-things-contract.md, section 5): where the
 * person says they are, or the place Today shows them.
 *
 * A place given for an answer is used for that answer and forgotten. Nothing in services/ideas saves it, logs it or
 * passes it on: whatever leaves this process, or is kept in its memory, carries at most a square of about 3 miles
 * (`square`), and a read of the database a box on a grid of a tenth of a degree (`gridBox`). A place the person already
 * keeps on Pantopus (their home, a saved place) follows the rules it has everywhere else.
 */

const { encodeGeohash, decodeGeohashBbox } = require('../../utils/geohash');
const { timezoneFromCoordinates } = require('../../utils/timezone');
const { stateName } = require('../../utils/usState');
const { haversineMeters } = require('../../utils/geo');
const { resolveLocation } = require('../context/locationResolver');
const { countyAt, placeAt, placeInfo } = require('../aroundYou/geoResolver');
const { searchTowns, townById, nearestTown } = require('../cardTravel');

const MILE_M = 1609.344;
const MAX_TOWNS = 6;
const GRID_DEGREES = 0.1;

const round3 = (degrees) => Math.round(Number(degrees) * 1000) / 1000;
const plain = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/\b(saint|st\.)(?=\s)/g, 'st').replace(/[^a-z0-9]+/g, ' ').trim();

/** The middle of the ~3 mile square a point is in: what the weather service and the memory of this process may know. */
function square(point) {
  const cell = encodeGeohash(point.latitude, point.longitude, 5);
  const box = decodeGeohashBbox(cell);
  return { cell, latitude: (box.minLat + box.maxLat) / 2, longitude: (box.minLng + box.maxLng) / 2 };
}

/** A box around a point, widened to a grid, so that its middle doesn't say where the point is. */
function gridBox(point, meters) {
  const dLat = meters / 111320;
  const dLng = meters / (111320 * Math.max(Math.cos((point.latitude * Math.PI) / 180), 0.01));
  const down = (value) => Number((Math.floor(value / GRID_DEGREES) * GRID_DEGREES).toFixed(1));
  const up = (value) => Number((Math.ceil(value / GRID_DEGREES) * GRID_DEGREES).toFixed(1));
  return {
    south: Math.max(-90, down(point.latitude - dLat)), north: Math.min(90, up(point.latitude + dLat)),
    west: Math.max(-180, down(point.longitude - dLng)), east: Math.min(180, up(point.longitude + dLng)),
  };
}

const metersBetween = (a, b) => haversineMeters(a.latitude, a.longitude, b.latitude, b.longitude);

/** The town a point is in, or the nearest: { name, label } ("Vancouver", "Vancouver, WA"), from our own outlines. */
function townAt(point) {
  const inside = placeInfo(placeAt(point.latitude, point.longitude));
  if (inside) return { name: inside.name, label: inside.label };
  const near = nearestTown(point.latitude, point.longitude);
  return near ? { name: near.town, label: near.label } : null;
}

function found(point, { basis, town, kept }) {
  // Not in, or right beside, a US county: there is no list of places there.
  if (!countyAt(point.latitude, point.longitude)) return { outside: true };
  const named = town || townAt(point);
  return {
    point, basis, kept, town: named?.name || null, townLabel: named?.label || null, label: named ? `Near ${named.label}` : null,
    timeZone: timezoneFromCoordinates(point.latitude, point.longitude, 'America/Los_Angeles'),
  };
}

/** What someone typed as a town or ZIP code: { town } for one, { towns } for several, or {} for none. */
function typedTown(text) {
  const asked = plain(text);
  if (/^\d{5}$/.test(asked)) {
    const [zip] = searchTowns(asked, { limit: 1 });
    return zip ? { town: zip } : {};
  }
  const towns = searchTowns(text, { limit: 60 });
  // The Census calls some cities in Massachusetts "Franklin Town"; nobody there does.
  const namesOf = ({ town, state }) => (state === 'MA' && / Town$/.test(town) ? [town, town.replace(/ Town$/, '')] : [town]);
  const exact = towns.filter((town) => namesOf(town).flatMap((name) => [name, `${name} ${town.state}`, `${name} ${stateName(town.state) || town.state}`])
    .some((name) => plain(name) === asked));
  const among = exact.length ? exact : towns;
  if (among.length === 1) return { town: among[0] };
  return among.length ? { towns: among.slice(0, MAX_TOWNS) } : {};
}

function townPlace(town) {
  return found({ latitude: town.lat, longitude: town.lon }, {
    basis: 'town', town: { name: town.town, label: town.state ? `${town.town}, ${town.state}` : town.town }, kept: false,
  });
}

/**
 * @param {{ id: string }|null} user
 * @param {object|null} where  As the app sent it, already checked by the route.
 * @returns {Promise<object>} a place { point, basis, kept, town, label, timeZone }, or { outside: true }, { missing: true }
 *   (nobody said), { unknown: true } (no such town) or { towns: [{ id, label }] }.
 * @throws when the person's own place can't be read
 */
async function placeFor(user, where) {
  if (where?.kind === 'point') {
    return found({ latitude: round3(where.latitude), longitude: round3(where.longitude) }, { basis: 'here', kept: false });
  }
  if (where?.kind === 'picked') {
    const town = townById(String(where.id).replace(/^town:/, ''));
    return town ? townPlace(town) : { unknown: true };
  }
  if (where?.kind === 'typed') {
    const { town, towns } = typedTown(where.text);
    if (towns) return { towns: towns.map((one) => ({ id: `town:${one.id}`, label: one.label })) };
    return town ? townPlace(townById(town.id)) : { unknown: true };
  }
  if (!user) return { missing: true };
  const report = { degraded: false };
  const own = await resolveLocation(user.id, report);
  if (own.source === 'none') {
    if (report.degraded) throw new Error('Their place could not be read');
    return { missing: true };
  }
  const point = { latitude: own.latitude, longitude: own.longitude };
  const home = ['primary_home', 'home'].includes(own.source);
  return { ...found(point, { basis: home ? 'home' : 'saved', kept: true }), source: own.source };
}

// ─── How far ───────────────────────────────────────────────────────────────

function milesWords(meters) {
  const miles = meters / MILE_M;
  if (miles < 0.95) return `about ${Math.max(0.1, miles).toFixed(1)} miles`;
  const whole = Math.round(miles);
  return `about ${whole} ${whole === 1 ? 'mile' : 'miles'}`;
}

/**
 * How far something is, in a straight line and never as a time: ", about 0.4 miles away", ", about 0.4 miles from home".
 * From a town somebody typed there is no distance to give, only which town it is in: " in Camas", " near Camas".
 * @param {{ latitude: number, longitude: number }} there
 */
function whereWords(there, place) {
  const meters = metersBetween(place.point, there);
  if (place.basis !== 'town') return `, ${awayWords(meters, place)}`;
  const its = placeInfo(placeAt(there.latitude, there.longitude));
  if (its?.label === place.townLabel) return ` in ${place.town}`;
  const far = meters >= 3 * MILE_M ? `, ${milesWords(meters)} from ${place.town}` : ` near ${place.town}`;
  return its && meters >= 3 * MILE_M ? ` in ${its.name}${far}` : far;
}

function awayWords(meters, place) {
  const near = meters < 0.1 * MILE_M;
  if (place.basis === 'home') return near ? 'very close to home' : `${milesWords(meters)} from home`;
  if (place.source === 'saved_place') return near ? 'very close to your saved place' : `${milesWords(meters)} from your saved place`;
  return near ? 'very close' : `${milesWords(meters)} away`;
}

module.exports = { placeFor, square, gridBox, metersBetween, whereWords, MILE_M };
