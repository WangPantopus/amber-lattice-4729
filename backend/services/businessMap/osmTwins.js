'use strict';

/**
 * Which OpenStreetMap storefronts of one map cell the catalog already has (osmFallback.js shows only the others, and lets
 * the name OpenStreetMap has for one of ours find our listing). Asked once for a cell and a catalog file, in a reading
 * thread (readsWorker.js).
 *
 * The catalog has a storefront when one of its listings
 *   - is within 120 m under an agreeing name (utils/businessTieRule.js), or
 *   - is at the same street address under an agreeing name, wherever its point was put, or
 *   - is at the same street address, the same kind of shop, and nearly the same name ("Jones Creek Brewery" and "Jones Creek
 *     Brewing"). Not in health care, where a hospital's departments share its door and its name, or
 *   - is within 300 m under the same name, unless it is a chain's: two of those can stand that close.
 * Listings the map itself doesn't show count too. One that closed is closed; and one that serves an area from a home stays
 * without a point, so for those (kept at their ZIP's middle) the same name in the same ZIP is enough, or within 12 km when
 * a ZIP isn't known. A chain's branch without a street number is kept that way too and is nobody's home: it says nothing
 * about the chain's other branches.
 */

const catalog = require('../businessCatalog');
const { namesAgree, insideOther, normalizeStreet, foldName } = require('../../utils/businessTieRule');
const { nearlySameName } = require('../../utils/businessNameMatch');
const searchWords = require('./searchWords');
const { decodeGeohashBbox } = require('../../utils/geohash');

const NEAR_M = 120;
const BESIDE_M = 300;
const HOME_M = 12000;
const M_PER_DEGREE = 111320;
// Where the home-like listings around are few, ZIPs are wide: they are read from farther out.
const HOMES_FEW = 3000;
const HOME_FARTHER_M = [24000, 48000];
// Home-like listings a reading thread remembers, by map cell: the cells around one are almost those around the next.
const HOMES_KEPT = 60_000;

function metres(a, b) {
  const x = (a.lng - b.lng) * Math.cos(a.lat * (Math.PI / 180));
  return Math.hypot(a.lat - b.lat, x) * M_PER_DEGREE;
}

/** A name with its telling words worked out: `start`, its first two, is what one written with more words shares. */
function told(item) {
  const words = foldName(item.name).split(' ').filter(Boolean);
  return { name: item.name, brand: item.brand, lat: item.lat, lng: item.lng, words, joined: words.join(''), start: words.slice(0, 2).join('') };
}

/** Quickly: can these two names agree at all? Most neighbours' can't. */
function mayAgree(a, b) {
  for (const word of a.words) if (b.words.includes(word)) return true;
  // One written with a letter or two off begins or ends the same.
  if (Math.abs(a.joined.length - b.joined.length) <= 2
    && (a.joined.slice(0, 2) === b.joined.slice(0, 2) || a.joined.slice(-2) === b.joined.slice(-2))) return true;
  // Shortened words begin with the letters of the long ones.
  const [fewer, more] = a.words.length <= b.words.length ? [a, b] : [b, a];
  return fewer.words.length >= 2 && fewer.words.every((word) => more.words.some((other) => other[0] === word[0]));
}

/** Is one name the other with words added? */
function sameStart(a, b) {
  const [fewer, more] = a.words.length <= b.words.length ? [a, b] : [b, a];
  return fewer.words.length > 0 && fewer.words.every((word) => more.words.includes(word));
}

// Any ZIP will do: two addresses this close share theirs, and one of the two often doesn't say it.
const streetKey = (street) => (street ? normalizeStreet(street, '00000') : null);

function into(map, key, value) {
  const list = map.get(key);
  if (list) list.push(value); else map.set(key, [value]);
}

/** A name's telling words in one, as told() has them. */
const joinedName = (name) => foldName(name).replace(/ /g, '');

const homes = new Map(); // `${file}|${geohash-5 cell}` → { names: Map(joined name → its home-like listings there), n }
let homesKept = 0;

function homesIn(handle, cell) {
  const key = `${handle.file}|${cell}`;
  let known = homes.get(key);
  if (known) {
    homes.delete(key);
  } else {
    known = { names: new Map(), n: 1 };
    for (const { name, brand, zipcode, lat, lng } of catalog.homeLikeIn(handle, cell)) {
      into(known.names, joinedName(name), { brand, zipcode, lat, lng });
      known.n += 1;
    }
    homesKept += known.n;
  }
  homes.set(key, known);
  for (const [oldest, { n }] of homes) {
    if (homesKept <= HOMES_KEPT || oldest === key) break;
    homes.delete(oldest);
    homesKept -= n;
  }
  return known;
}

/** The home-like listings around a map cell, as homesIn has each cell's. */
function homesAround(handle, box, cos) {
  const around = new Map();
  let n = 0;
  for (const m of [HOME_M, ...HOME_FARTHER_M]) {
    const view = catalog.viewOf({ south: box.minLat - m / M_PER_DEGREE, north: box.maxLat + m / M_PER_DEGREE,
      west: box.minLng - m / (M_PER_DEGREE * cos), east: box.maxLng + m / (M_PER_DEGREE * cos) });
    for (const cell of catalog.cellsCovering(view, 5)) {
      if (around.has(cell)) continue;
      const there = homesIn(handle, cell);
      around.set(cell, there.names);
      n += there.n;
    }
    if (n > HOMES_FEW) break;
  }
  return [...around.values()];
}

/**
 * @param {object} handle  an open catalog file
 * @param {string} cell    a geohash-5 cell
 * @param {Array<{ id, name, group, lat, lng, street, city, zipcode }>} stores  the cell's storefronts
 * @returns {{ had: string[], renamed: Array<[string, string]> }}  the ids of the ones the catalog has: `had`, those whose
 *   name finds the listing; `renamed`, those whose name doesn't ("Shanghai", our "Shang Hai Restaurant"), each with its
 *   listing's id
 */
function twinsIn(handle, cell, stores) {
  const box = decodeGeohashBbox(cell);
  const cos = Math.cos(((box.minLat + box.maxLat) / 2) * (Math.PI / 180));
  // Squares of NEAR_M: everything that near is in a storefront's own or one beside it.
  const dLat = NEAR_M / M_PER_DEGREE;
  const dLng = dLat / cos;

  const squares = new Map();
  const streets = new Map();
  const starts = new Map();
  const beside = catalog.viewOf({ south: box.minLat - BESIDE_M / M_PER_DEGREE, north: box.maxLat + BESIDE_M / M_PER_DEGREE,
    west: box.minLng - BESIDE_M / (M_PER_DEGREE * cos), east: box.maxLng + BESIDE_M / (M_PER_DEGREE * cos) });
  for (const row of catalog.everyPlaceIn(handle, beside)) {
    const place = told(row);
    into(squares, `${Math.floor(row.lat / dLat)}:${Math.floor(row.lng / dLng)}`, place);
    Object.assign(place, { rid: row.rid, group: row.category_group });
    const at = streetKey(row.street);
    if (at) into(streets, at, place);
    if (!row.brand) into(starts, place.start, place);
  }
  const around = homesAround(handle, box, cos);

  /** The listing a storefront is, `true` when that one serves an area, or undefined. */
  const twinOf = (raw, store) => {
    const isOneOf = (row) => (row.zipcode && raw.zipcode ? row.zipcode === raw.zipcode : metres(row, raw) <= HOME_M)
      && !(row.brand && catalog.isChain(handle, row.brand));
    if (around.some((there) => (there.get(store.joined) || []).some(isOneOf))) return true;
    const agrees = (place) => mayAgree(store, place) && namesAgree(store.name, place.name);
    const sameDoor = streets.get(streetKey(raw.street)) || [];
    const alike = (place) => raw.group === place.group && metres(place, store) <= BESIDE_M && !insideOther(store.name, place.name)
      && nearlySameName(store.name, place.name,
        `${raw.street.replace(/^\S+/, '')} ${raw.city || catalog.textByRid(handle, place.rid).city || ''}`);
    const found = sameDoor.find(agrees) || (raw.group !== 'health' && sameDoor.find(alike))
      || (starts.get(store.start) || []).find((place) => sameStart(store, place) && metres(place, store) <= BESIDE_M);
    if (found) return found;
    const y = Math.floor(raw.lat / dLat);
    const x = Math.floor(raw.lng / dLng);
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const near = (squares.get(`${y + dy}:${x + dx}`) || [])
          .find((place) => mayAgree(store, place) && metres(place, store) <= NEAR_M && namesAgree(store.name, place.name));
        if (near) return near;
      }
    }
    return undefined;
  };

  const had = [];
  const renamed = [];
  for (const raw of stores) {
    const store = told(raw);
    const twin = twinOf(raw, store);
    if (!twin) continue;
    const listing = twin === true || twin.joined === store.joined ? null : catalog.textByRid(handle, twin.rid);
    if (!listing || searchWords.matches(listing, searchWords.termsOf(raw.name))) had.push(raw.id);
    else renamed.push([raw.id, listing.pantopus_id]);
  }
  return { had, renamed };
}

module.exports = { twinsIn, told, mayAgree };
