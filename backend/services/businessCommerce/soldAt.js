'use strict';

/**
 * Which of its locations a business sells an item at: BusinessCatalogItem.available_at_location_ids. An empty list is all
 * of them, the ones it opens later too. A location taken down since keeps its id in the list, and nothing is sold there.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { hidesAddress } = require('../businessLocations');

const MAX_LOCATIONS = 500;
// Locations nobody comes to.
const NOT_VISITED = new Set(['service_area_only', 'mailing_only']);

/** Somewhere an order can be picked up. */
const isVisited = (row) => Boolean(row.address) && !NOT_VISITED.has(row.location_type);

const listedAt = (item) => (Array.isArray(item?.available_at_location_ids) ? item.available_at_location_ids : []);

async function openLocations(businessId) {
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id, is_primary, address, location_type, show_exact_location')
    .eq('business_user_id', businessId).eq('is_active', true).limit(1000);
  if (error) throw new Error(error.message);
  return data || [];
}

/** The ids of the business's locations that are there now. */
const openLocationIds = async (businessId) => new Set((await openLocations(businessId)).map((row) => row.id));

/** For customers: null when it is sold at every location, else the ones it is sold at now ([]: none any more). */
function soldAt(item, open) {
  const listed = listedAt(item);
  if (!listed.length || !open.size) return null;
  const now = listed.filter((id) => open.has(id));
  return now.length === open.size ? null : now;
}

/** The items' own locations, for a list of them. Reads the business's locations only when some item names any. */
async function soldAtOf(businessId, items) {
  if (!items.some((item) => listedAt(item).length)) return () => null;
  const open = await openLocationIds(businessId);
  return (item) => soldAt(item, open);
}

/** Why these locations can't be saved on an item, as a 400's body; null when they can. */
async function locationsProblem(businessId, asked) {
  if (!asked?.length) return null;
  const open = await openLocationIds(businessId);
  return asked.every((id) => open.has(id)) ? null
    : { error: "One of those locations isn't there any more. Choose where it's sold again.", code: 'VALIDATION', field: 'available_at_location_ids' };
}

/** How many items on the page, or kept as drafts, are now sold nowhere because `removedId`, just taken down, was their last location. */
async function leftWithout(businessId, removedId) {
  const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').select('available_at_location_ids')
    .eq('business_user_id', businessId).in('status', ['active', 'draft']).contains('available_at_location_ids', [removedId]).limit(1000);
  if (error) throw new Error(error.message);
  if (!data?.length) return 0;
  const open = await openLocationIds(businessId);
  return data.filter((item) => !listedAt(item).some((id) => open.has(id))).length;
}

/** How many orders are still to be made and picked up at a location. */
async function openOrdersAt(businessId, locationId) {
  const { count, error } = await supabaseAdmin.from('BusinessOrder').select('id', { count: 'exact', head: true })
    .eq('business_user_id', businessId).eq('location_id', locationId).in('fulfillment_mode', require('./carSide').PICKUP_MODES)
    .in('status', ['placed', 'accepted', 'preparing', 'ready']);
  if (error) throw new Error(error.message);
  return count || 0;
}

/**
 * Where a service that is booked at `current` (null: the main location) is booked from now on: there, while it is offered
 * there, else at the first location it is offered at.
 */
async function bookedAt(item, current) {
  const listed = listedAt(item);
  if (!listed.length) return current;
  const open = await openLocations(item.business_user_id);
  if (listed.includes(current || open.find((row) => row.is_primary)?.id)) return current;
  return listed.find((id) => open.some((row) => row.id === id)) || current;
}

/** Whether customers are shown this location's street. Not a home kept private, nor a van or a mailbox (as toPublicBusinessLocation). */
const isShown = (row) => Boolean(row.address) && (!hidesAddress(row.location_type) || row.show_exact_location === true);

/**
 * Where a pickup is when nobody named a place: the main one of the business's open locations. Where that one shows no street, as somebody's
 * home doesn't, and exactly one other does, it is that other: the place every page shows (`pickupPlaces` on the web). With several others
 * nothing is guessed. For what is picked up alone, never for where a delivery starts. `rows`: raw, or as customers see them.
 */
function pickupAt(rows, primaryId) {
  const main = rows.find((row) => row.id === primaryId) || rows.find((row) => row.is_primary) || rows[0] || null;
  if (!main || isShown(main)) return main;
  const others = rows.filter((row) => row.id !== main.id && isShown(row));
  return others.length === 1 ? others[0] : main;
}

/** "Downtown, Camas": a location as the team and its customers tell it from the others. */
function placeName({ label, address, city }) {
  const name = String(label || '').trim();
  const town = String(city || '').trim();
  if (!name) return String(address || '').trim() || town || null;
  return town && !name.toLowerCase().includes(town.toLowerCase()) ? `${name}, ${town}` : name;
}

/**
 * The business's locations by name (id → "Downtown, Camas"), for saying which one an order is for. Empty for a business with
 * one place to pick up at, which needn't be told, but for one it has switched off: an order still open there is not for the one it has.
 * Never throws: unread is empty.
 */
async function pickupNames(businessId) {
  try {
    const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id, label, address, city, is_active, location_type')
      .eq('business_user_id', businessId).limit(1000);
    if (error) throw new Error(error.message);
    const rows = data || [];
    const open = rows.filter((row) => row.is_active && isVisited(row));
    return new Map(rows.filter((row) => open.length > 1 || !row.is_active).map((row) => [row.id, placeName(row)]));
  } catch (err) {
    logger.warn('businessCommerce.pickup_names_unread', { businessId, error: err.message });
    return new Map();
  }
}

module.exports = { NOT_VISITED, isShown, isVisited, pickupAt, pickupNames, placeName, MAX_LOCATIONS, openLocations, listedAt, soldAt, soldAtOf, locationsProblem, leftWithout, openOrdersAt, bookedAt };
