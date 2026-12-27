'use strict';

/**
 * When a search finds nothing in view: the closest matches, however far, businesses on Pantopus and listings together
 * (GET /api/businesses/search). And the test that keeps a business on Pantopus and its unclaimed listing from being
 * shown as two, which the suggestions (suggest.js) use as well.
 */

const { namesAgree } = require('../../utils/businessTieRule');
const { fold } = require('../businessCatalog/format');
const reads = require('./reads');

const SAME_PLACE_M = 120;
// Without a point to hold against another, the same name in the same town this near is the same business.
const SAME_TOWN_M = 12000;

function metres(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a))));
}

/** A row of find_businesses_nearby or find_businesses_by_text, for sameBusiness. */
const ofBusiness = (row) => ({
  name: row.name || row.username, lat: row.shown_lat ?? null, lng: row.shown_lng ?? null, city: row.primary_city,
  far: row.distance_meters ?? null, hidden: !row.primary_address,
});

/** A listing of reads.js, for sameBusiness. */
const ofListing = (listing) => ({
  name: listing.name, lat: listing.lat ?? null, lng: listing.lng ?? null, city: listing.city,
  far: listing.rank_m ?? listing.distance_m ?? null, hidden: listing.serves_area === true,
});

/**
 * Are these two the same business: the same name at the same place? One that says no place (a private address, a listing
 * that serves an area) is held against the other by its town and how far away it is; when one doesn't say its town, as
 * many of OpenStreetMap's don't, by how far away alone.
 */
function sameBusiness(a, b) {
  if (a.lat !== null && b.lat !== null) return metres(a.lat, a.lng, b.lat, b.lng) <= SAME_PLACE_M && namesAgree(a.name, b.name);
  const measured = a.far !== null && b.far !== null;
  if (measured && Math.abs(a.far - b.far) > (a.hidden || b.hidden ? SAME_TOWN_M : SAME_PLACE_M)) return false;
  const sameTown = a.city && b.city ? fold(a.city) === fold(b.city) : measured;
  return sameTown && namesAgree(a.name, b.name);
}

/** The listings that are none of these businesses on Pantopus. */
function besides(listings, businesses) {
  const known = businesses.map(ofBusiness);
  return known.length ? listings.filter((listing) => !known.some((one) => sameBusiness(one, ofListing(listing)))) : listings;
}

// A cell of this grid is at least SAME_PLACE_M high and wide everywhere in the country, so a twin is in the same or the next one.
const GRID = 1 / 250;

/** The map's pins without those of the businesses whose own marker is in view: the same name at the same place. */
function pinsBeside(pins, markers) {
  const near = new Map();
  for (const { name, username, latitude: lat, longitude: lng } of markers) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const cell = `${Math.floor(lat / GRID)}:${Math.floor(lng / GRID)}`;
    if (!near.has(cell)) near.set(cell, []);
    near.get(cell).push({ name: name || username, lat, lng });
  }
  if (!near.size) return pins;
  return pins.filter((pin) => {
    const [y, x] = [Math.floor(pin.lat / GRID), Math.floor(pin.lng / GRID)];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const twin = (near.get(`${y + dy}:${x + dx}`) || [])
          .some((one) => metres(one.lat, one.lng, pin.lat, pin.lng) <= SAME_PLACE_M && namesAgree(one.name, pin.name));
        if (twin) return false;
      }
    }
    return true;
  });
}

/** A listing as the search has it (CONTRACT.md §7): what only helps to order it is left out. */
const shown = ({ id, name, group, category, city, lat, lng, serves_area, open_now, distance_m }) => ({
  id, name, group, category, city, lat, lng, serves_area, open_now, distance_m,
});

/**
 * @param {object} args
 * @param {string} args.q
 * @param {{ lat: number, lng: number }} args.center
 * @param {object[]} [args.businesses]  the matching businesses on Pantopus, wherever they are (find_businesses_by_text)
 * @param {boolean} [args.listingsToo]  whether listings are wanted at all
 * @param {number} args.limit  how many of both together
 * @returns {Promise<{ businesses: object[], listings: object[], near: { city, state, lat, lng }|null }>}  nearest first.
 *   `near`: the town of the nearest one, and its point when it shows one
 * @throws when the listings can't be read
 */
async function closestMatches({ q, center, businesses = [], listingsToo = true, limit, groups = null, openNow = false, now = new Date() }) {
  const placed = businesses.filter((row) => row.distance_meters !== null && row.distance_meters !== undefined);
  const found = listingsToo
    ? await reads.listingsMatching({ q, center, groups, openNow, loose: true, want: limit, patient: true, now })
    : { listings: [] };
  // A business on Pantopus has the words as they are typed: then no listing is found by others.
  const meant = found.listings.filter((listing) => !listing.guess && !(placed.length && listing.respelled));
  const all = [
    ...placed.map((row) => ({ far: row.distance_meters, business: row })),
    ...besides(meant, placed).map((listing) => ({ far: listing.rank_m, listing })),
  ].sort((a, b) => a.far - b.far).slice(0, limit);
  const first = all[0];
  return {
    businesses: all.filter((one) => one.business).map((one) => one.business),
    listings: all.filter((one) => one.listing).map((one) => shown(one.listing)),
    near: first ? {
      city: (first.business ? first.business.primary_city : first.listing.city) || null,
      state: (first.business ? first.business.primary_state : first.listing.state) || null,
      lat: (first.business ? first.business.shown_lat : first.listing.lat) ?? null,
      lng: (first.business ? first.business.shown_lng : first.listing.lng) ?? null,
    } : null,
  };
}

module.exports = { closestMatches, sameBusiness, besides, pinsBeside, shown };
