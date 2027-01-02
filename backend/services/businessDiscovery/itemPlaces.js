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
 * @param {{ lat: number, lon: number, locations?: Map<string, Set<string>>|null, directory?: Map<string, object> }} from
 * @returns {Promise<(item: object) => object|null>}  { id, name, town, main, meters, timezone }, or { nowhere: true } when none of the
 *   shop's places sells it any more, { outside: true } when none in range sells it, or null to use its directory entry. Its `toPickUp(item)`: every place that sells it,
 *   the nearest first, also of a shop with one place or that shows no address. Throws when the places can't be read.
 */
async function placesOf(items, { lat, lon, locations = null, directory }) {
  // With a radius, read only the matching locations. A business with hundreds of
  // other branches must not crowd the seller out of a capped database response.
  const ids = [...new Set(items.map((item) => item.business_user_id))];
  const keys = locations ? ids.flatMap((id) => [...(locations.get(id) || [])]) : ids;
  const rows = await readByIds(keys, (some) => supabaseAdmin.from('BusinessLocation')
    .select(`business_user_id, is_customer_facing, ${PUBLIC_LOCATION_COLUMNS}`)
    .in(locations ? 'id' : 'business_user_id', some).eq('is_active', true).limit(1000), 50);
  const shops = new Map();
  for (const row of rows) {
    const shop = shops.get(String(row.business_user_id)) || { open: new Set(), places: [], main: null };
    shops.set(String(row.business_user_id), shop);
    if (locations && !locations.get(row.business_user_id)?.has(row.id)) continue;
    if (locations && !row.is_primary && (!row.is_customer_facing || row.location_type !== 'storefront')) continue;
    shop.open.add(row.id);
    const shown = toPublicBusinessLocation(row);
    if (row.is_primary === true || (!locations && !shop.main)) {
      shop.main = { id: row.id, main: true, timezone: row.timezone };
      // The point a home-based shop shows, measured as the directory does: to the nearest 100 m.
      if (shown.is_home_based && shown.location) {
        const meters = haversineMiles(lat, lon, shown.location.latitude, shown.location.longitude) * MILES_TO_METERS;
        Object.assign(shop.main, { name: placeName(shown), town: shown.city || null, meters: Math.round(meters / 100) * 100 });
      }
    }
    // Where somebody can go: an address that is shown, and its point.
    if (shown.address && shown.location) {
      const meters = haversineMiles(lat, lon, shown.location.latitude, shown.location.longitude) * MILES_TO_METERS;
      shop.places.push({ id: row.id, name: placeName(shown), town: shown.city || null, main: row.is_primary === true, meters, timezone: row.timezone });
    }
  }
  for (const { places } of shops.values()) places.sort((a, b) => a.meters - b.meters);
  const nearest = (item) => {
    const shop = shops.get(String(item.business_user_id));
    if (!shop) return locations ? { outside: true } : null;
    const at = soldAt(item, shop.open);
    if (locations) {
      // The directory says a shop's nearest place: its entry is about the main one only when that is the one.
      const listed = directory?.get(item.business_user_id);
      const listsMain = Boolean(listed) && listed.location_id === shop.main?.id;
      // Never fall back to the main address for a branch-only item. A shop's primary
      // location can still use its existing public distance when it has no street to show.
      const place = shop.places.find((one) => !at || at.includes(one.id));
      if (place) return place.main && shop.open.size === 1 && listsMain ? null : place;
      if (!shop.places.length && shop.main && listed && (!at || at.includes(shop.main.id))) return listsMain || shop.main.meters === undefined ? null : shop.main;
      return { outside: true };
    }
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
