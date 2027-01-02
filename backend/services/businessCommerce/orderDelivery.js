'use strict';

/**
 * An order the shop brings itself (M44; the founder, December 28 and 30, 2026): whether it can be had, when, what it costs with its sales
 * tax, and what is stored with the order. fulfillmentPrice.js adds up, orderAddress.js keeps the address, shared.orderTaxTerms checks the
 * tax; this puts them together for orders.js and decides nothing they decide.
 *
 * Closed, and closed twice. Two answers are needed: how much tax and who collects it (taxDecision), which has no source yet, and whether the
 * shop goes as far as an address (reaches), known for the person's own home alone. Until both are given, and while no key keeps an address, no
 * such order can be placed. Nothing here takes a missing answer for a yes, for zero, or for near enough.
 *
 * The shop's settings are `delivery` in commerce_settings: { enabled, fee_cents, free_from_cents, min_order_cents, max_miles,
 * times: [{ day: 0 (Sunday) to 6, from: '11:00', to: '13:00' }], notice_minutes }, the last one a day where it isn't set.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');
const shared = require('../businessMoney/shared');
const fulfillment = require('./fulfillmentPrice');
const orderAddress = require('./orderAddress');

// Read when it is needed: it reads the settings, which this is read with.
const slots = () => require('./pickupSlots');
const ships = () => require('./orderShipping');

const MINUTE = 60 * 1000;
const DAYS_AHEAD = 14;
const TERMS_VERSION = 1;
const MODE = 'local_delivery';
const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, code, ...extra });

/**
 * The two answers that come from elsewhere. Each gets what it needs and answers null for "not known".
 *  taxDecision({ order, lines, destination }) - the shared contract's decision for exactly this order, with its tax_cents and total_cents.
 *  reaches({ businessUserId, stored, address, userId }) - whether the shop goes that far from its own place: true or false, never the miles.
 *    Known for the person's own home (addressPoint.js); any other address isn't, yet.
 */
const sources = {
  taxDecision: async () => null,
  reaches: async ({ businessUserId, stored, address, userId }) => {
    const to = await require('./addressPoint').ofOwnHome(userId, address);
    return to ? require('./delivery').reaches({ businessUserId, stored, to }) : null;
  },
};

/** Which way a request asks for: 'pickup' (at the counter or at the car, carSide.js), 'local_delivery', or 'shipping' (orderShipping.js). */
function asked(body) {
  const mode = body?.fulfillment_mode;
  if (mode === undefined || mode === null || require('./carSide').PICKUP_MODES.includes(mode)) return 'pickup';
  if (mode === MODE || mode === ships().MODE) return mode;
  throw fail(400, 'VALIDATION', 'Choose how you want to get it.', { field: 'fulfillment_mode' });
}

const CLOSED = { status: 409, code: 'DELIVERY_UNAVAILABLE', message: "This shop isn't delivering right now. You can pick it up instead.", details: { reason: 'closed' } };
const REFUSALS = {
  closed: () => CLOSED,
  item_not_deliverable: (way, names) => ({ ...CLOSED, message: `${names.join(', ')} can't be delivered. Pick it up instead, or take it out of your bag.` }),
  below_minimum: (way) => ({ ...CLOSED, message: `Delivery starts at ${shared.money(way.minOrderCents)}. Add ${shared.money(way.missing)} more, or pick it up instead.` }),
  too_far: (way) => ({ ...CLOSED, message: `That address is outside the ${way.miles} miles this shop delivers to. You can pick it up instead.` }),
  distance_unknown: () => ({ ...CLOSED, message: "We couldn't tell whether this shop delivers to that address. Check it, or pick it up instead." }),
  tax_undecided: () => ({ ...CLOSED, message: "We can't work out the sales tax for that address yet, so it can't be delivered. You can pick it up instead." }),
  later: (words) => ({ ...CLOSED, message: `A delivery can be ordered here again ${words}.` }),
  time: () => ({ status: 409, code: 'SLOT_UNAVAILABLE', message: 'That delivery time is no longer available. Choose another time.' }),
};
const refusal = (reason, ...given) => ({ ...REFUSALS[reason](...given), details: { reason } });
const refused = (one) => fail(one.status, one.code, one.message, { details: one.details });

const whole = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * What the shop set for bringing orders, or null while it doesn't bring any: any part of it that can't be read means it doesn't.
 * { feeCents, freeFromCents, minOrderCents, miles, days, noticeMinutes }
 */
function wayOf(ctx) {
  const raw = ctx.profile?.commerce_settings?.delivery;
  const price = fulfillment.waysOf({ delivery: raw }).local_delivery;
  if (!price || !ctx.settings.ordering_enabled || !whole(raw.max_miles, 1, 50)) return null;
  const days = Array.isArray(raw.times) ? raw.times : [];
  if (!days.length || days.length > 21 || !days.every((d) => whole(d?.day, 0, 6) && CLOCK.test(d.from) && CLOCK.test(d.to) && d.from < d.to)) return null;
  const notice = raw.notice_minutes === undefined || raw.notice_minutes === null ? 24 * 60 : raw.notice_minutes;
  if (!whole(notice, 60, 7 * 24 * 60)) return null;
  return { ...price, miles: raw.max_miles, days, noticeMinutes: notice };
}

/** Whether this shop brings orders at this moment. */
const isOpen = (ctx) => Boolean(wayOf(ctx) && orderAddress.configured() && ctx.settings.prepaid_enabled && ctx.payoutReady);

// ── When ─────────────────────────────────────────────────────

const text = (start, end) => {
  const half = start.toFormat('a') === end.toFormat('a') ? 'h:mm' : 'h:mm a';
  return `${start.toFormat('ccc, LLL d')} · ${start.toFormat(half)}–${end.toFormat('h:mm a')}`;
};

/** How far ahead the shop's hours are read: what can be chosen now, and as far again for when a delivery can be ordered next. */
const HOURS_AHEAD = 2 * DAYS_AHEAD + 1;

/**
 * The shop's hours as times() and nextOrder() need them: null where it accepts by itself, or keeps none. `asksFirst`: such a shop is asked all
 * the same, as something in the bag was counted too long ago (stockCheck.js), so somebody has to be there to answer.
 */
const openFor = ({ ctx, location, asksFirst = false }) => (ctx.settings.auto_accept_prepaid && !asksFirst ? null : slots().openAhead(ctx.business.id, location, { days: HOURS_AHEAD }));

/** The windows the shop brings orders in, each with when it can be ordered for: [{ start, end, askable: [{ from, until }] }], times as luxon has them. */
function windowsAhead({ way, settings, location, open, prepMinutes, nowMs, days }) {
  // Told by whoever asks, never left out: without the hours a time would be offered that nobody can answer in time.
  if (open === undefined) throw new Error('orderDelivery: the shop’s hours are missing');
  if (!location?.timezone) return [];
  const today = DateTime.fromMillis(nowMs, { zone: location.timezone, locale: 'en-US' }).startOf('day');
  if (!today.isValid) return [];
  const out = [];
  for (let i = 0; i <= days; i += 1) {
    const day = today.plus({ days: i });
    for (const one of way.days.filter((d) => d.day === day.weekday % 7)) {
      const [start, end] = [one.from, one.to].map((clock) => day.set({ hour: Number(clock.slice(0, 2)), minute: Number(clock.slice(3)) }));
      if (end <= start) continue;
      const [notice, earliest] = [start.toMillis() - way.noticeMinutes * MINUTE, day.minus({ days: DAYS_AHEAD }).toMillis()];
      out.push({ start, end, askable: slots().deliveryAskable({ open, settings, startMs: start.toMillis(), prepMinutes })
        .map((one) => ({ from: Math.max(one.from, earliest), until: Math.min(one.until, notice) })).filter((one) => one.until > one.from) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * The times somebody can choose now, soonest first: [{ scheduled_for_at, pickup_window_end_at, order_by, text, order_by_text }]. Until its
 * notice, and only while the shop can still answer it in time (pickupSlots.deliveryAskable). Days are the shop's own, where it is.
 * `open`: openFor()'s answer.
 */
function times({ nowMs = Date.now(), ...rest }) {
  return windowsAhead({ ...rest, nowMs, days: DAYS_AHEAD }).flatMap(({ start, end, askable }) => {
    const now = askable.find((one) => one.from <= nowMs && nowMs < one.until);
    if (!now) return [];
    const by = DateTime.fromMillis(now.until, { zone: start.zone, locale: 'en-US' });
    return [{ scheduled_for_at: start.toUTC().toISO(), pickup_window_end_at: end.toUTC().toISO(), timezone: rest.location.timezone, text: text(start, end),
      order_by: by.toUTC().toISO(), order_by_text: by.toFormat("ccc, LLL d 'at' h:mm a") }];
  });
}

/** Where there is no time now: from when a delivery can be ordered again, in words ("from Sunday, January 3 at 9:15 AM"). Null when that isn't known. */
function nextOrder({ nowMs = Date.now(), ...rest }) {
  const next = Math.min(...windowsAhead({ ...rest, nowMs, days: HOURS_AHEAD - 1 }).flatMap(({ askable }) => askable.map((one) => one.from).filter((from) => from > nowMs)));
  if (!Number.isFinite(next)) return null;
  const [at, today] = [next, nowMs].map((ms) => DateTime.fromMillis(ms, { zone: rest.location.timezone, locale: 'en-US' }));
  const days = Math.round(at.startOf('day').diff(today.startOf('day'), 'days').days);
  return `from ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : at.toFormat('cccc, LLLL d')} at ${at.toFormat('h:mm a')}`;
}

/** The time a request asks for, if it can be had: { slot } or { refusal }. */
function check({ want, ...rest }) {
  const slot = want && times(rest).find((t) => Date.parse(t.scheduled_for_at) === want.startMs && (want.endMs === null || Date.parse(t.pickup_window_end_at) === want.endMs));
  return slot ? { slot } : { refusal: refusal('time') };
}

// ── What it costs ────────────────────────────────────────────

/**
 * What pricing.price() asks for a bag that is brought: { feeCents, chargesCents, taxCents, taxKnown, terms, taxTerms, price, refusal }.
 * `address`: checked, or null while nobody has given one. Without a decision about the tax there is none (taxKnown false), never zero.
 */
function pricer({ ctx, way, location, address, day, userId = null }) {
  return async ({ lines, subtotalCents, discountCents, saleCents, tipCents }) => {
    const price = fulfillment.priceWay({ mode: MODE, way, lines, saleCents, taxCents: 0, tipCents });
    const out = { mode: MODE, feeCents: price.fee_cents, chargesCents: price.big_items_cents, taxCents: 0, taxKnown: false, taxTerms: null, price, refusal: null,
      terms: { version: TERMS_VERSION, mode: MODE, fee_cents: way.feeCents, free_from_cents: way.freeFromCents, eligible_cents: price.eligible_cents } };
    if (!price.available) {
      out.refusal = price.reason === 'below_minimum' ? refusal('below_minimum', { ...way, missing: price.to_minimum_cents })
        : refusal('item_not_deliverable', way, [...new Set(lines.filter((l) => price.blocked_item_ids.includes(l.catalog_item_id)).map((l) => l.name))]);
    }
    if (!address) return out;
    const near = await sources.reaches({ businessUserId: ctx.business.id, stored: ctx.profile.commerce_settings, address, userId }).catch(() => null);
    if (near !== true && near !== false) { out.refusal = out.refusal || refusal('distance_unknown'); return out; }
    if (!near) { out.refusal = out.refusal || refusal('too_far', way); return out; }
    // A new number for every decision: another bag, discount, tip or address never meets an earlier one.
    const order = { quote_id: crypto.randomUUID(), business_user_id: ctx.business.id, location_id: location.id, order_day: day, payment_mode: 'prepaid', fulfillment_mode: MODE,
      subtotal_cents: subtotalCents, discount_cents: discountCents, fulfillment_fee_cents: out.feeCents, item_charges_cents: out.chargesCents, tip_cents: tipCents };
    const decision = await sources.taxDecision({ order: { ...order }, lines, destination: address }).catch(() => null);
    const tax = decision?.tax_cents;
    const terms = whole(tax, 0, 100000000) ? shared.orderTaxTerms({ ...order, tax_cents: tax,
      total_cents: subtotalCents - discountCents + out.feeCents + out.chargesCents + tipCents + tax }, decision) : null;
    if (!terms) { out.refusal = out.refusal || refusal('tax_undecided'); return out; }
    return { ...out, taxCents: tax, taxKnown: true, taxTerms: terms };
  };
}

/**
 * Whether an order that was placed for one address may go to another one: the shop goes there too, and its sales tax comes out the same,
 * for the same place, collected by the same side and divided the same way. Both are asked again for exactly this order. Not known is no.
 * Nothing on the order changes: its terms are those it was placed with.
 */
async function stillFits({ id: orderId }, address) {
  const supabaseAdmin = require('../../config/supabaseAdmin');
  const [{ data: order, error }, { data: lines, error: linesError }] = await Promise.all([
    supabaseAdmin.from('BusinessOrder').select('id, business_user_id, customer_user_id, location_id, order_day, payment_mode, fulfillment_mode, subtotal_cents, discount_cents, '
      + 'fulfillment_fee_cents, item_charges_cents, tip_cents, tax_cents, total_cents, tax_terms').eq('id', orderId).maybeSingle(),
    supabaseAdmin.from('BusinessOrderItem').select('catalog_item_id, name_snapshot, quantity, unit_price_cents, modifiers_cents, line_total_cents').eq('order_id', orderId),
  ]);
  if (error || linesError || !order?.tax_terms || ![MODE, ships().MODE].includes(order.fulfillment_mode)) return false;
  const { data: profile } = await supabaseAdmin.from('BusinessProfile').select('commerce_settings').eq('business_user_id', order.business_user_id).maybeSingle();
  if (!profile) return false;
  const near = order.fulfillment_mode === ships().MODE ? await require('./shipping').homeState(order.business_user_id).then((home) => home !== null && home === address.state).catch(() => null)
    : await sources.reaches({ businessUserId: order.business_user_id, stored: profile.commerce_settings, address, userId: order.customer_user_id }).catch(() => null);
  if (near !== true) return false;
  const { id: _id, customer_user_id: _buyer, tax_terms: before, ...amounts } = order;
  const asking = { ...amounts, quote_id: crypto.randomUUID() };
  const { tax_cents: _tax, total_cents: _total, ...open } = asking;
  const decision = await sources.taxDecision({ order: open, lines: (lines || []).map(({ name_snapshot: name, ...line }) => ({ ...line, name })), destination: address }).catch(() => null);
  const now = shared.orderTaxTerms(asking, decision);
  return Boolean(now) && ['jurisdiction_code', 'tax_collected_by', 'goods_tax_cents', 'fulfillment_fee_tax_cents', 'item_charges_tax_cents', 'zero_tax_confirmed']
    .every((key) => now[key] === before[key]);
}

/** What an order for this bag stores beside its amounts. Only for a priced one that nothing stands in the way of. */
function orderKeys(bring) {
  return { fulfillment_mode: MODE, fulfillment_fee_cents: bring.feeCents, item_charges_cents: bring.chargesCents, fulfillment_terms: bring.terms, tax_terms: bring.taxTerms };
}

/**
 * Each way of getting this bag, with its whole price, whichever one is asked for: [{ mode, available, total_cents, total_text, tax_known, reason }].
 * Null while the shop neither brings nor ships orders: then there is nothing to choose, and nothing says that there could be. A total whose tax isn't
 * known is without it (tax_known false). An address or a time that is still missing is no reason. For delivery also what hangs on the bag alone:
 * what is missing to the smallest order, and what in it can't be brought.
 * A coupon comes off a pickup alone (pricing.couponFor), whichever way is asked for. `pickupCouponCents`: what it takes off the pickup, where
 * another way is asked for.
 */
function options({ ctx, priced, pickupCouponCents = 0 }) {
  const [brings, shipped] = [isOpen(ctx), ships().isOpen(ctx)];
  if (!brings && !shipped) return null;
  const { lines, saleCents, tipCents, bring = null } = priced;
  const pickupSale = saleCents - (bring ? pickupCouponCents : 0);
  const broughtSale = saleCents + (!bring && priced.coupon?.applied ? priced.coupon.discountCents : 0);
  const one = (mode, reason, total, taxKnown) => ({ mode, available: reason === null, total_cents: total, total_text: shared.money(total), tax_known: taxKnown, reason });
  const delivered = () => {
    const way = wayOf(ctx);
    const asks = bring?.mode === MODE ? bring : null;
    const price = asks?.price || fulfillment.priceWay({ mode: MODE, way, lines, saleCents: broughtSale, taxCents: 0, tipCents });
    return { ...one(MODE, asks ? (asks.refusal && asks.refusal.details.reason !== 'later' ? asks.refusal.details.reason : null) : price.reason, price.total_cents + (asks?.taxCents || 0), Boolean(asks?.taxKnown)),
      min_order_cents: way.minOrderCents, to_minimum_cents: price.to_minimum_cents, blocked_item_ids: price.blocked_item_ids };
  };
  return [
    one('pickup', lines.every((line) => line.picks) ? null : 'item_not_pickup', pickupSale + Math.round((pickupSale * ctx.settings.tax_rate_bps) / 10000) + tipCents, true),
    ...(brings ? [delivered()] : []),
    ...(shipped ? [ships().option({ ctx, lines, saleCents: broughtSale, tipCents, bring: bring?.mode === ships().MODE ? bring : null })] : []),
  ];
}

/** What a bag shows of it. No amount that isn't known, and never the address or how far it is. */
function view(bring, way, slots) {
  const { price } = bring;
  return { mode: MODE, available: bring.refusal === null, reason: bring.refusal?.details.reason || null, fee_cents: price.fee_cents, fee_text: price.fee_text, is_free: price.is_free,
    free_from_cents: price.free_from_cents, eligible_cents: price.eligible_cents, remaining_cents: price.remaining_cents, remaining_text: price.remaining_text,
    min_order_cents: way.minOrderCents, max_miles: way.miles, to_minimum_cents: price.to_minimum_cents, blocked_item_ids: price.blocked_item_ids, tax_known: bring.taxKnown, times: slots };
}

module.exports = { MODE, sources, asked, wayOf, isOpen, openFor, times, nextOrder, check, pricer, stillFits, orderKeys, options, view, refusal, refused };
