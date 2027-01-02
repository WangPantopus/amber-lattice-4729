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
const { listedAt } = require('./soldAt');

const text = (cents) => (cents === null ? null : shared.money(cents));

/**
 * @param {{ businessUserId: string, read: object, rows: object[], asksFirst: (item: object) => boolean }} input `read`: the settings, as settings.read()
 * gives them; `rows`: the page's items; `asksFirst`: whether an order with this one waits for the shop's yes also where it accepts by itself.
 * @returns {Promise<(item: object, soldAt: string[]|null) => object|null>} what one item says of it; `soldAt`: null for every location.
 */
async function forItems({ businessUserId, read, rows, asksFirst }) {
  const none = () => null;
  const orderDelivery = require('./orderDelivery');
  const ctx = { business: { id: businessUserId }, profile: read.profile, settings: read.settings, payoutReady: read.payoutReady };
  const goes = (item) => item.is_orderable === true && (item.fulfillment_modes || []).includes(orderDelivery.MODE) && !batches.batchOf(item);
  const brought = rows.filter(goes);
  if (!brought.length || settingsOf.pausedUntil(read.settings) || !orderDelivery.isOpen(ctx) || !(await require('./delivery').delivers(businessUserId, read.profile.commerce_settings))) return none;
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id, is_primary, timezone').eq('business_user_id', businessUserId).eq('is_active', true).limit(50);
  if (error) throw new Error(error.message);
  const main = (one) => (one.id === read.profile.primary_location_id ? 0 : one.is_primary ? 1 : 2);
  const places = [...(data || [])].sort((a, b) => main(a) - main(b));
  const way = orderDelivery.wayOf(ctx);
  const cost = { fee_text: way.feeCents === 0 ? 'Free' : text(way.feeCents), is_free: way.feeCents === 0,
    free_from_text: way.feeCents === 0 ? null : text(way.freeFromCents), min_order_text: text(way.minOrderCents) };
  const from = (soldAt) => places.find((one) => !soldAt?.length || soldAt.includes(one.id));
  // The hours of the places these start at: a time is only said that the shop can still answer an order for.
  const [byItself, asked] = [new Map(), new Map()];
  await Promise.all([...new Set(brought.map((item) => from(listedAt(item))).filter(Boolean))].map(async (place) => {
    byItself.set(place.id, await orderDelivery.openFor({ ctx, location: place }));
    asked.set(place.id, read.settings.auto_accept_prepaid && brought.some((item) => asksFirst(item))
      ? await orderDelivery.openFor({ ctx, location: place, asksFirst: true }) : byItself.get(place.id));
  }));
  // The first time hangs on where it comes from, how long it takes to make and whether the shop is asked: worked out once for each.
  const kept = new Map();
  const first = (place, prepMinutes, asks) => {
    const key = `${place.id}:${prepMinutes}:${asks}`;
    if (!kept.has(key)) kept.set(key, orderDelivery.times({ way, settings: read.settings, location: place, open: (asks ? asked : byItself).get(place.id), prepMinutes })[0] || null);
    return kept.get(key);
  };
  return (item, soldAt) => {
    if (!goes(item) || soldAt?.length === 0) return null;
    const place = from(soldAt);
    // A place that was changed while the page was read says nothing this time.
    const next = place && byItself.has(place.id) && first(place, Number.isSafeInteger(item.prep_minutes) ? item.prep_minutes : read.settings.default_prep_minutes, asksFirst(item));
    // No time in the next two weeks: it can't be brought.
    return next ? { ...cost, next: { text: next.text, timezone: next.timezone, scheduled_for_at: next.scheduled_for_at, order_by: next.order_by } } : null;
  };
}

/**
 * Shipping under "How you can get it", by the same rule: only for an item the shop ships, and only while a bag could be ordered that way this minute.
 * @returns {Promise<(item: object, soldAt: string[]|null) => object|null>} what it costs, and in `text` all the rest of it. No day of arrival: nobody has promised one.
 */
async function shippedItems({ businessUserId, read, rows }) {
  const none = () => null;
  const orderShipping = require('./orderShipping');
  const ctx = { business: { id: businessUserId }, profile: read.profile, settings: read.settings, payoutReady: read.payoutReady };
  const goes = (item) => item.is_orderable === true && (item.fulfillment_modes || []).includes(orderShipping.MODE) && !batches.batchOf(item);
  const shipping = require('./shipping');
  if (!rows.some(goes) || settingsOf.pausedUntil(read.settings) || !orderShipping.isOpen(ctx) || shipping.stillMissing().length) return none;
  const state = await shipping.homeState(businessUserId);
  // An order would be refused while the shop's own state isn't known.
  if (!state) return none;
  const way = orderShipping.wayOf(ctx);
  const isFree = way.feeCents === 0;
  const rest = [isFree || way.freeFromCents === null ? null : `Free from ${text(way.freeFromCents)}`, way.minOrderCents === null ? null : `${text(way.minOrderCents)} smallest order`];
  return (item, soldAt) => {
    if (!goes(item) || soldAt?.length === 0) return null;
    const big = item.big_item_cents > 0 ? `${text(item.big_item_cents)} more for each, as a big item` : null;
    return { fee_text: isFree ? 'Free' : text(way.feeCents), is_free: isFree,
      text: [`${orderShipping.leavesText(way.leavesWithinDays)}, only within ${state}`, big, ...rest].filter(Boolean).join(' \u00b7 ') };
  };
}

module.exports = { forItems, shippedItems };
