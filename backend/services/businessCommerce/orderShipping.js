'use strict';

/**
 * An order the shop ships (M19, M45): whether it can be had, what it costs with its sales tax, until when the shop answers, and what is stored
 * with the order. What an order the shop brings itself is for orderDelivery.js. fulfillmentPrice.js adds up, orderAddress.js keeps the address,
 * shared.orderTaxTerms checks the tax; what happens after it is accepted is shippingSteps.js.
 *
 * Closed, as delivery is: the answer about sales tax has no source yet (orderDelivery.sources.taxDecision), and without it, or without the key
 * that keeps an address, no such order can be placed. A missing answer is never taken for a yes or for zero.
 *
 * It goes within the shop's own state only, and only what the shop chose to ship: nothing prepared, and nothing of a batch.
 */

const crypto = require('crypto');
const shared = require('../businessMoney/shared');
const fulfillment = require('./fulfillmentPrice');
const orderAddress = require('./orderAddress');
const shipping = require('./shipping');

const MODE = 'shipping';
const TERMS_VERSION = 1;
// From when the order reaches the shop. Fixed on the order then; a card is held for longer than that.
const ACCEPT_MS = 48 * 60 * 60 * 1000;
const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, code, ...extra });

const CLOSED = { status: 409, code: 'SHIPPING_UNAVAILABLE', message: "This shop isn't shipping right now. You can pick it up instead." };
const WORDS = {
  closed: () => CLOSED.message,
  item_not_shippable: (names) => `${names.join(', ')} can't be shipped. Take it out of your bag, or get your order another way.`,
  other_state: (state) => `This shop only ships within ${state}. You can pick it up instead.`,
  state_unknown: () => "We couldn't tell whether this shop ships to that address. Try again, or pick it up instead.",
  tax_undecided: () => "We can't work out the sales tax for that address yet, so it can't be shipped. You can pick it up instead.",
};
const refusal = (reason, ...given) => ({ ...CLOSED, message: WORDS[reason](...given), details: { reason } });
const refused = (one) => fail(one.status, one.code, one.message, { details: one.details });

/** What the shop set for shipping, or null while it doesn't ship: { feeCents, freeFromCents, minOrderCents, leavesWithinDays }. */
function wayOf(ctx) {
  const stored = ctx.profile?.commerce_settings;
  if (!ctx.settings.ordering_enabled || !shipping.stands(stored)) return null;
  return { ...fulfillment.waysOf(stored).shipping, leavesWithinDays: stored.shipping.leaves_within_days };
}

/** Whether this shop ships orders at this moment. */
const isOpen = (ctx) => Boolean(wayOf(ctx) && orderAddress.configured() && ctx.settings.prepaid_enabled && ctx.payoutReady);

/** "Leaves within 2 business days". No day of arrival: nobody has promised one. */
const leavesText = (days) => `Leaves within ${days} business day${days === 1 ? '' : 's'}`;

/** Until when the shop answers an order that reaches it at `nowMs`. */
const acceptDeadline = (nowMs = Date.now()) => new Date(nowMs + ACCEPT_MS).toISOString();

/** A big item's own charge, for all of a line. */
const lineCharge = (line) => (Number.isSafeInteger(line.big_item_cents) ? line.big_item_cents * line.quantity : 0);

/** What pricing.price() asks for a bag that is shipped; the same answer as orderDelivery.pricer gives. */
function pricer({ ctx, way, location, address, day }) {
  return async ({ lines, subtotalCents, discountCents, saleCents, tipCents }) => {
    const price = fulfillment.priceWay({ mode: MODE, way, lines, saleCents, taxCents: 0, tipCents });
    const out = { mode: MODE, feeCents: price.fee_cents, chargesCents: price.big_items_cents, taxCents: 0, taxKnown: false, taxTerms: null, price, refusal: null,
      terms: { version: TERMS_VERSION, mode: MODE, fee_cents: way.feeCents, free_from_cents: way.freeFromCents, eligible_cents: price.eligible_cents, leaves_within_days: way.leavesWithinDays } };
    if (!price.available) out.refusal = refusal('item_not_shippable', [...new Set(lines.filter((l) => price.blocked_item_ids.includes(l.catalog_item_id)).map((l) => l.name))]);
    if (!address) return out;
    const home = await shipping.homeState(ctx.business.id).catch(() => null);
    if (!home || home !== address.state) { out.refusal = out.refusal || (home ? refusal('other_state', home) : refusal('state_unknown')); return out; }
    // A new number for every decision: another bag, discount, tip or address never meets an earlier one.
    const order = { quote_id: crypto.randomUUID(), business_user_id: ctx.business.id, location_id: location.id, order_day: day, payment_mode: 'prepaid', fulfillment_mode: MODE,
      subtotal_cents: subtotalCents, discount_cents: discountCents, fulfillment_fee_cents: out.feeCents, item_charges_cents: out.chargesCents, tip_cents: tipCents };
    const decision = await require('./orderDelivery').sources.taxDecision({ order: { ...order }, lines, destination: address }).catch(() => null);
    const tax = decision?.tax_cents;
    const terms = Number.isSafeInteger(tax) && tax >= 0 && tax <= 100000000 ? shared.orderTaxTerms({ ...order, tax_cents: tax,
      total_cents: subtotalCents - discountCents + out.feeCents + out.chargesCents + tipCents + tax }, decision) : null;
    if (!terms) { out.refusal = out.refusal || refusal('tax_undecided'); return out; }
    return { ...out, taxCents: tax, taxKnown: true, taxTerms: terms };
  };
}

/** What an order for this bag stores beside its amounts. Only for a priced one that nothing stands in the way of. */
function orderKeys(bring) {
  return { fulfillment_mode: MODE, fulfillment_fee_cents: bring.feeCents, item_charges_cents: bring.chargesCents, fulfillment_terms: bring.terms, tax_terms: bring.taxTerms };
}

/** This way of getting the bag beside the others (orderDelivery.options). `bring`: this bag priced for shipping, where it is the one asked for. */
function option({ ctx, lines, saleCents, tipCents, bring }) {
  const way = wayOf(ctx);
  const price = bring?.price || fulfillment.priceWay({ mode: MODE, way, lines, saleCents, taxCents: 0, tipCents });
  const total = price.total_cents + (bring?.taxCents || 0);
  const reason = bring ? bring.refusal?.details.reason || null : price.reason;
  return { mode: MODE, available: reason === null, total_cents: total, total_text: shared.money(total), tax_known: Boolean(bring?.taxKnown), reason,
    blocked_item_ids: price.blocked_item_ids, leaves_text: leavesText(way.leavesWithinDays) };
}

/** What a bag shows of it. No amount that isn't known, no day of arrival, and never the address. */
function view(bring, way) {
  const { price } = bring;
  return { mode: MODE, available: bring.refusal === null, reason: bring.refusal?.details.reason || null, fee_cents: price.fee_cents, fee_text: price.fee_text, is_free: price.is_free,
    free_from_cents: price.free_from_cents, eligible_cents: price.eligible_cents, remaining_cents: price.remaining_cents, remaining_text: price.remaining_text,
    big_items: price.big_items, big_items_cents: price.big_items_cents, blocked_item_ids: price.blocked_item_ids, tax_known: bring.taxKnown,
    leaves_within_days: way.leavesWithinDays, leaves_text: leavesText(way.leavesWithinDays), accept_within_minutes: ACCEPT_MS / 60000 };
}

module.exports = { MODE, ACCEPT_MS, wayOf, isOpen, leavesText, acceptDeadline, lineCharge, pricer, orderKeys, option, view, refusal, refused };
