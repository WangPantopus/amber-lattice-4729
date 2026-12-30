'use strict';

/**
 * One other shop near a shop that has something like a thing that can't be ordered there now (GET /api/businesses/:businessId/items/:itemId/elsewhere).
 * Shown beside the thing, never in its place: the person chooses, and starts a bag of its own there.
 *
 * It is the item search, asked for the thing's own name around the shop: nobody's location is needed. "Like it" is a thing of the same kind whose name
 * has every word of it, that can really be picked up within a week. Rather none than one that doesn't fit. Nobody pays to be it.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../businessAddressService');
const { PICKED_UP, searchText, soughtIn, textRank } = require('../storefrontItems');
const publicItemSearch = require('./publicItemSearch');

const WITHIN_MILES = 10;
const LOOKED_AT = 10;

/** Where the shop is, as its page shows it: the place asked for, else its main one; null for one that shows no address. */
async function whereIs(businessId, locationId) {
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select(PUBLIC_LOCATION_COLUMNS).eq('business_user_id', businessId).eq('is_active', true)
    .order('is_primary', { ascending: false }).limit(50);
  if (error) throw new Error(error.message);
  const places = (data || []).map(toPublicBusinessLocation).filter((place) => place.address && place.location);
  return (places.find((place) => place.id === locationId) || places[0])?.location || null;
}

/** The place of a shop that has just one: the search names a place only where there are several. Null when that isn't sure. */
async function onlyPlace(businessId) {
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id').eq('business_user_id', businessId).eq('is_active', true).limit(2);
  return !error && data?.length === 1 ? data[0].id : null;
}

/**
 * @param {{ businessId: string, itemId: string, locationId?: string|null, userId?: string|null }} ask  `userId`: who asks, so that nobody they blocked is named
 * @returns {Promise<{ item: object, placeId: string|null }|null>}  one item as the search answers it (`distance_miles` from the shop), and the place of
 *   its shop it was found at; null for none
 * @throws when it can't be read
 */
async function elsewhere({ businessId, itemId, locationId = null, userId = null }) {
  const [{ data: item, error }, { data: page, error: unread }] = await Promise.all([
    supabaseAdmin.from('BusinessCatalogItem').select('id, name, kind').eq('id', itemId).eq('business_user_id', businessId).in('status', ['active', 'archived']).maybeSingle(),
    supabaseAdmin.from('BusinessProfile').select('is_published').eq('business_user_id', businessId).maybeSingle(),
  ]);
  if (error || unread) throw new Error((error || unread).message);
  if (!item || !page?.is_published || !PICKED_UP.includes(item.kind)) return null;
  // Its name as words: "Loaf, 2 lb." has no marks a search would read another way. A day in it is part of the name.
  const name = searchText(String(item.name).replace(/[^\p{L}\p{N}' ]+/gu, ' '));
  if (!name || soughtIn(name) !== name) return null;
  const from = await whereIs(businessId, locationId);
  if (!from) return null;
  const exclude = userId ? await publicItemSearch.viewerExclusions(userId) : new Set();
  const { items } = await publicItemSearch.searchItems({
    lat: from.latitude, lon: from.longitude, text: name, radiusMiles: WITHIN_MILES, kinds: PICKED_UP, orderableOnly: true, inStockOnly: true, withinDays: 7,
    pageSize: LOOKED_AT, exclude: new Set([...exclude, String(businessId)]),
  });
  const found = items.find((one) => textRank(one, name) === 3 && one.ready_text && one.business.username);
  return found ? { item: found, placeId: found.business.location?.id || await onlyPlace(found.business.id) } : null;
}

module.exports = { elsewhere };
