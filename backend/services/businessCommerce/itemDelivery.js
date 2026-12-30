'use strict';

/**
 * Delivery under "How you can get it" on an item's page: what it costs, from when it is free, the smallest order and the first time it can come
 * (docs/product/buying-journey). Only for an item the shop brings, and only while the shop really delivers: its own settings stand
 * (delivery.delivers) and a bag could be ordered that way this minute (orderDelivery.isOpen, and no pause). Otherwise an item says nothing of it,
 * and nobody learns that a shop is setting it up. Whether the item itself can be had, sold out or not, is storefront.js's to ask.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const shared = require('../businessMoney/shared');
const batches = require('./batch');
const settingsOf = require('./settings');

const text = (cents) => (cents === null ? null : shared.money(cents));

/**
 * @param {{ businessUserId: string, read: object }} input `read`: the settings, as settings.read() gives them.
 * @returns {Promise<(item: object, soldAt: string[]|null) => object|null>} what one item says of it; `soldAt`: null for every location.
 */
async function forItems({ businessUserId, read }) {
  const none = () => null;
  const orderDelivery = require('./orderDelivery');
  const ctx = { profile: read.profile, settings: read.settings, payoutReady: read.payoutReady };
  if (settingsOf.pausedUntil(read.settings) || !orderDelivery.isOpen(ctx) || !(await require('./delivery').delivers(businessUserId, read.profile.commerce_settings))) return none;
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id, is_primary, timezone').eq('business_user_id', businessUserId).eq('is_active', true).limit(50);
  if (error) throw new Error(error.message);
  const main = (one) => (one.id === read.profile.primary_location_id ? 0 : one.is_primary ? 1 : 2);
  const places = [...(data || [])].sort((a, b) => main(a) - main(b));
  const way = orderDelivery.wayOf(ctx);
  const cost = { fee_text: way.feeCents === 0 ? 'Free' : text(way.feeCents), is_free: way.feeCents === 0,
    free_from_text: way.feeCents === 0 ? null : text(way.freeFromCents), min_order_text: text(way.minOrderCents) };
  // The first time hangs on where it comes from and how long it takes to make: worked out once for each.
  const kept = new Map();
  const first = (place, prepMinutes) => {
    const key = `${place.timezone}:${prepMinutes}`;
    if (!kept.has(key)) kept.set(key, orderDelivery.times({ way, settings: read.settings, location: place, prepMinutes })[0] || null);
    return kept.get(key);
  };
  return (item, soldAt) => {
    if (item.is_orderable !== true || !(item.fulfillment_modes || []).includes(orderDelivery.MODE) || batches.batchOf(item)) return null;
    const place = places.find((one) => !soldAt || soldAt.includes(one.id));
    const next = place && first(place, Number.isSafeInteger(item.prep_minutes) ? item.prep_minutes : read.settings.default_prep_minutes);
    // No time in the next two weeks: it can't be brought.
    return next ? { ...cost, next: { text: next.text, timezone: next.timezone, scheduled_for_at: next.scheduled_for_at, order_by: next.order_by } } : null;
  };
}

module.exports = { forItems };
