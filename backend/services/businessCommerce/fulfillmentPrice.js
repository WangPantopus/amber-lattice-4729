'use strict';

/**
 * What it costs to get an order: pickup, the shop's own delivery, or shipping (docs/product/buying-journey/pricing.md; the founder,
 * December 28, 2026). The one place that works it out; nobody else adds, compares or guesses.
 *
 *  - Free delivery and free shipping look at the items' prices after the shop's specials and before coupons and rewards. So a coupon or a
 *    reward never takes them away. Tax, tips and the charges themselves don't count, and a gift card is only a way to pay.
 *  - Each shop sets one flat fee and one line for each way, or no line.
 *  - A big item's charge stands by itself, by name, also when shipping is free.
 *  - None of it is in what Pantopus takes its percentage of: that stays the sale (pricing.js), after coupons and rewards.
 *
 * Nothing offers delivery or shipping yet: the shop can't set these keys, an order can't be placed with them, and no screen reads this.
 * All in whole cents.
 */

const shared = require('../businessMoney/shared');

const MODES = ['pickup', 'local_delivery', 'shipping'];
const FEE_MAX = 10000;
const LINE_MAX = 1000000;
const whole = (value, min, max) => (Number.isSafeInteger(value) && value >= min && value <= max ? value : null);

/**
 * The ways a shop offers, from its stored settings (`delivery` and `shipping` in commerce_settings): { local_delivery, shipping }, null for
 * one that is off or not whole. A fee that isn't a number means not offered, never free.
 */
function waysOf(stored) {
  const way = (raw) => {
    if (!raw || typeof raw !== 'object' || raw.enabled !== true) return null;
    const fee = whole(raw.fee_cents, 0, FEE_MAX);
    return fee === null ? null : { feeCents: fee, freeFromCents: whole(raw.free_from_cents, 1, LINE_MAX), minOrderCents: whole(raw.min_order_cents, 1, LINE_MAX) };
  };
  return { local_delivery: way(stored?.delivery), shipping: way(stored?.shipping) };
}

/**
 * One way for one bag.
 * @param {{ mode: string, way?: object|null, lines: Array<{ catalog_item_id, name, quantity, line_total_cents, ships?: boolean, delivers?: boolean,
 *   big_item_cents?: number }>, saleCents: number, taxCents: number, tipCents: number }} input `lines` as pricing.price() makes them: today's prices,
 *   options included, before coupons. `saleCents`: after them.
 */
function priceWay({ mode, way = null, lines, saleCents, taxCents, tipCents }) {
  if (!MODES.includes(mode)) throw new Error(`fulfillmentPrice: ${mode} is no way to get an order`);
  if (mode !== 'pickup' && !way) throw new Error(`fulfillmentPrice: this shop has no ${mode}`);
  for (const cents of [saleCents, taxCents, tipCents, ...lines.map((line) => line.line_total_cents)]) if (whole(cents, 0, Number.MAX_SAFE_INTEGER) === null) throw new Error('fulfillmentPrice: whole cents are required');
  const goes = (line) => mode === 'pickup' || (mode === 'shipping' ? line.ships !== false : line.delivers !== false);
  const eligible = lines.filter(goes).reduce((sum, line) => sum + line.line_total_cents, 0);
  const line = mode === 'pickup' ? null : way.freeFromCents;
  const fee = mode === 'pickup' || (line !== null && eligible >= line) ? 0 : way.feeCents;
  const bigItems = mode !== 'shipping' ? [] : lines.filter((one) => goes(one) && whole(one.big_item_cents, 1, LINE_MAX) !== null)
    .map((one) => ({ catalog_item_id: one.catalog_item_id, name: one.name, charge_cents: one.big_item_cents * one.quantity, charge_text: shared.money(one.big_item_cents * one.quantity) }));
  const big = bigItems.reduce((sum, one) => sum + one.charge_cents, 0);
  const total = saleCents + fee + big + taxCents + tipCents;
  const remaining = line === null ? null : Math.max(0, line - eligible);
  const blocked = lines.filter((one) => !goes(one)).map((one) => one.catalog_item_id);
  const reason = blocked.length ? (mode === 'shipping' ? 'item_not_shippable' : 'item_not_deliverable')
    : mode !== 'pickup' && way.minOrderCents !== null && eligible < way.minOrderCents ? 'below_minimum' : null;
  return {
    mode, available: reason === null, reason, blocked_item_ids: blocked,
    fee_cents: fee, fee_text: mode !== 'pickup' && fee === 0 ? 'Free' : shared.money(fee), is_free: fee === 0,
    free_from_cents: line, eligible_cents: eligible, remaining_cents: remaining, remaining_text: remaining === null ? null : shared.money(remaining),
    // What is missing up to the shop's smallest order, counted the same way: before coupons.
    to_minimum_cents: reason === 'below_minimum' ? way.minOrderCents - eligible : 0,
    big_items: bigItems, big_items_cents: big, total_cents: total, total_text: shared.money(total),
  };
}

/** Every way this shop offers, priced for the same bag; pickup first. */
function options({ stored, pickup = true, ...bag }) {
  const ways = waysOf(stored);
  return [...(pickup ? [priceWay({ ...bag, mode: 'pickup' })] : []),
    ...['local_delivery', 'shipping'].filter((mode) => ways[mode]).map((mode) => priceWay({ ...bag, mode, way: ways[mode] }))];
}

module.exports = { MODES, waysOf, priceWay, options };
