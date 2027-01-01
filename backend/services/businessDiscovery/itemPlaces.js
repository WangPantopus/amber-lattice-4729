'use strict';

/**
 * Which of its places a shop with several sells a thing at, and which of those is nearest: item search says how far that one
 * is and whether it is open, not the shop's main place. A shop with one place to go to isn't here: it is where it is.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { haversineMiles } = require('../../utils/geo');
const { MILES_TO_METERS } = require('../../utils/discoveryScoring');
const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../businessAddressService');
const { placeName, soldAt } = require('../businessCommerce/soldAt');
const { readByIds } = require('../businessMoney/shared');
const { publicHours } = require('../scheduling/businessHours');

/**
 * @param {object[]} items  catalog rows with `business_user_id` and `available_at_location_ids`
 * @param {{ lat: number, lon: number }} from
 * @returns {Promise<(item: object) => object|null>}  { id, name, town, main, meters, timezone }, or { nowhere: true } when none of the
 *   shop's places sells it any more; null for a shop with one place to go to. Its `toPickUp(item)`: every place that sells it,
 *   the nearest first, also of a shop with one place or that shows no address. Throws when the places can't be read.
 */
async function placesOf(items, { lat, lon }) {
  const rows = await readByIds(items.map((item) => item.business_user_id), (ids) => supabaseAdmin.from('BusinessLocation')
    .select(`business_user_id, ${PUBLIC_LOCATION_COLUMNS}`).in('business_user_id', ids).eq('is_active', true).limit(1000), 50);
  const shops = new Map();
  for (const row of rows) {
    const shop = shops.get(String(row.business_user_id)) || { open: new Set(), places: [], main: null };
    shops.set(String(row.business_user_id), shop);
    shop.open.add(row.id);
    if (row.is_primary === true || !shop.main) shop.main = { id: row.id, main: true, timezone: row.timezone };
    const shown = toPublicBusinessLocation(row);
    // Where somebody can go: an address that is shown, and its point.
    if (shown.address && shown.location) {
      const meters = haversineMiles(lat, lon, shown.location.latitude, shown.location.longitude) * MILES_TO_METERS;
      shop.places.push({ id: row.id, name: placeName(shown), town: shown.city || null, main: row.is_primary === true, meters, timezone: row.timezone });
    }
  }
  for (const { places } of shops.values()) places.sort((a, b) => a.meters - b.meters);
  const nearest = (item) => {
    const shop = shops.get(String(item.business_user_id));
    if (!shop) return null;
    const at = soldAt(item, shop.open);
    if (at && !at.length) return { nowhere: true };
    return shop.places.length < 2 ? null : shop.places.find((place) => !at || at.includes(place.id)) || null;
  };
  const toPickUp = (item) => {
    const shop = shops.get(String(item.business_user_id));
    const at = shop && soldAt(item, shop.open);
    const places = shop?.places.length ? shop.places : [shop?.main].filter(Boolean);
    return places.filter((place) => !at || at.includes(place.id));
  };
  return Object.assign(nearest, { toPickUp });
}

/** Whether each of these places is open now, by its own hours (place id → true, false or null). */
async function openAt(places) {
  const once = [...new Map(places.map((place) => [place.id, place])).values()];
  if (!once.length) return new Map();
  return new Map((await publicHours(once)).locations.map((place) => [place.id, place.is_open_now]));
}

module.exports = { placesOf, openAt };
