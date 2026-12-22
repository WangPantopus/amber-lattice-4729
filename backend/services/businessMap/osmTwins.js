'use strict';

/**
 * Which OpenStreetMap storefronts of one map cell the catalog already has (osmFallback.js shows only the others). Asked
 * once for a cell and a catalog file, in a reading thread (readsWorker.js).
 *
 * The catalog has a storefront when one of its listings
 *   - is within 120 m under an agreeing name (utils/businessTieRule.js), or
 *   - is at the same street address under an agreeing name, wherever its point was put, or
 *   - is within 300 m under the same name, unless it is a chain's: two of those can stand that close.
 * Listings the map itself doesn't show count too. One that closed is closed; and one that serves an area from a home stays
 * without a point, so for those (kept at their ZIP's middle) the same name in the same ZIP is enough, or within 12 km when
 * a ZIP isn't known.
 */

const catalog = require('../businessCatalog');
const { namesAgree, normalizeStreet, foldName } = require('../../utils/businessTieRule');
const { decodeGeohashBbox } = require('../../utils/geohash');

const NEAR_M = 120;
const BESIDE_M = 300;
const HOME_M = 12000;
const M_PER_DEGREE = 111320;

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

/**
 * @param {object} handle  an open catalog file
 * @param {string} cell    a geohash-5 cell
 * @param {Array<{ id, name, lat, lng, street, zipcode }>} stores  the cell's storefronts
 * @returns {string[]} the ids of the ones the catalog has
 */
function twinsIn(handle, cell, stores) {
  const box = decodeGeohashBbox(cell);
  const h = box.maxLat - box.minLat;
  const w = box.maxLng - box.minLng;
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
    const at = streetKey(row.street);
    if (at) into(streets, at, place);
    if (!row.brand) into(starts, place.start, place);
  }
  const homes = new Map();
  const around = catalog.viewOf({ south: box.minLat - h, north: box.maxLat + h, west: box.minLng - w, east: box.maxLng + w });
  for (const row of catalog.everyPlaceIn(handle, around, { homeLike: true })) into(homes, foldName(row.name).replace(/ /g, ''), row);

  const has = (raw) => {
    const store = told(raw);
    if ((homes.get(store.joined) || []).some((row) => (row.zipcode && raw.zipcode ? row.zipcode === raw.zipcode
      : metres(row, raw) <= HOME_M))) return true;
    const agrees = (place) => mayAgree(store, place) && namesAgree(store.name, place.name);
    if ((streets.get(streetKey(raw.street)) || []).some(agrees)) return true;
    if ((starts.get(store.start) || []).some((place) => sameStart(store, place) && metres(place, store) <= BESIDE_M)) return true;
    const y = Math.floor(raw.lat / dLat);
    const x = Math.floor(raw.lng / dLng);
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const near = squares.get(`${y + dy}:${x + dx}`);
        if (near && near.some((place) => mayAgree(store, place) && metres(place, store) <= NEAR_M && namesAgree(store.name, place.name))) return true;
      }
    }
    return false;
  };
  return stores.filter(has).map((store) => store.id);
}

module.exports = { twinsIn, told, mayAgree };
