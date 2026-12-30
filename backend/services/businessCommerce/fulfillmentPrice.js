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
 * Nothing offers delivery or shipping yet: an order can't be placed with them, and no customer sees them. A shop can fill in its own delivery
 * (delivery.js), which asks this for its example order.
 * All in whole cents.
 */

const shared = require('../businessMoney/shared');

const MODES = ['pickup', 'local_delivery', 'shipping'];
const FEE_MAX = 10000;
const LINE_MAX = 1000000;
const whole = (value, min, max) => (Number.isSafeInteger(value) && value >= min && value <= max ? value : null);

/**
 * The ways a shop offers, from its stored settings (`delivery` and `shipping` in commerce_settings): { local_delivery, shipping }, null for
 * one that is off. A line or a smallest order that was never set is none; any amount that is there and isn't whole cents in its bounds means
 * the way isn't offered at all, so that nobody is charged by a broken setting, or gets anything free by one.
 */
function waysOf(stored) {
  const way = (raw) => {
    if (!raw || typeof raw !== 'object' || raw.enabled !== true) return null;
    const optional = (value) => (value === undefined || value === null ? null : whole(value, 1, LINE_MAX) ?? NaN);
    const [fee, line, least] = [whole(raw.fee_cents, 0, FEE_MAX), optional(raw.free_from_cents), optional(raw.min_order_cents)];
    return fee === null || Number.isNaN(line) || Number.isNaN(least) ? null : { feeCents: fee, freeFromCents: line, minOrderCents: least };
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
  // A big item whose charge isn't whole cents can't be shipped: its charge never just goes missing.
  const noCharge = (line) => line.big_item_cents === undefined || line.big_item_cents === null;
  const charged = (line) => noCharge(line) || whole(line.big_item_cents, 1, LINE_MAX) !== null;
  const goes = (line) => mode === 'pickup' || (mode === 'shipping' ? line.ships !== false && charged(line) : line.delivers !== false);
  const eligible = lines.filter(goes).reduce((sum, line) => sum + line.line_total_cents, 0);
  if (lines.some((one) => whole(one.quantity, 1, 1000) === null)) throw new Error('fulfillmentPrice: whole quantities are required');
  const line = mode === 'pickup' ? null : way.freeFromCents;
  const fee = mode === 'pickup' || (line !== null && eligible >= line) ? 0 : way.feeCents;
  const bigItems = mode !== 'shipping' ? [] : lines.filter((one) => goes(one) && !noCharge(one))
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
