'use strict';

/**
 * A storefront order as each side reads it (wire contract 5.3 and the addendum's O3).
 *
 *  - The buyer's view names the business and where to pick up; never anything of the business's team.
 *  - The business's view names the customer by first name only (money invariant 8): never a last name, an email, a
 *    phone or an address, and for a guest only the first word of the name they typed. Staff who run the queue see the
 *    order's totals (they hand it over, or take the money at the counter) and nothing else of the business's money:
 *    what was refunded is for finance.view, and for finance.manage, which refunds: nobody refunds without seeing what went back.
 *  - An order for a later pickup time (Phase C1) says so on both views, in the pickup location's own time zone.
 *  - What a gift card paid (Phase C1) is on a view only for a reader gift cards are on for (`giftCards`); what is
 *    left for a card to pay (`amount_due_cents`) and whether the discount is a reward are on every view.
 *  - A refund the customer's bank sent back (services/returnedRefunds.js) never reached the buyer: their view says what did, with
 *    `refund`, and the business's keeps what it gave back, with `returned_note`.
 *  - "Something was wrong" (orderHelp.js) adds `help`, `paid_with` and `receipt_line` to the buyer's view while it is on for
 *    them, and `refund_ask` to the business's for staff who may refund an order somebody asked about.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { pickupNames } = require('./soldAt');
const returnedRefunds = require('../returnedRefunds');
const { isHoldGoingBack } = require('../../stripe/paymentStateMachine');
const shared = require('../businessMoney/shared');
const { endedText } = require('./endedWords');
const carSide = require('./carSide');

const OPEN = ['placed', 'accepted', 'preparing', 'ready'];
const CLOSED = ['completed', 'declined', 'cancelled', 'expired', 'no_show'];
const RELEASED = ['declined', 'cancelled', 'expired'];
const CAPTURED = new Set(['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refund_pending', 'disputed']);
// The card's side of an ended order is over, for certain. Any other word, an unknown one too, is still being settled.
const NOTHING_HELD = new Set(['canceled', 'none', 'setup_pending', 'ready_to_authorize']);
const NO_SHOW_GRACE_MS = 30 * 60 * 1000;

const money = (cents) => shared.money(cents);
/** A time as the wire carries it (contract 1.3): ISO-8601 UTC with milliseconds and Z; null for none. */
const iso = (at) => {
  const t = at ? new Date(at) : null;
  return t && !Number.isNaN(t.getTime()) ? t.toISOString() : null;
};
const discountText = (cents) => (cents > 0 ? `-${money(cents)}` : money(0));
const ms = (at) => pickupSlots().msOf(at);
const pickupSlots = () => require('./pickupSlots');
const tender = () => require('./orderTender');
const delivery = () => require('./deliverySteps');
// The zone a location's pickup times are worked out in, so its words are always in that same one.
const locationZone = (location) => require('../scheduling/businessHours').locationZone(location);

/**
 * From when an order nobody came for may be marked a no-show (ms): 30 minutes after it was ready, and never before 30
 * minutes past the time it was promised for or the end of the pickup window it was placed for. Null for an order that was
 * neither ready nor promised for a time.
 */
function noShowFromMs(order) {
  const ready = [ms(order.ready_at), ms(order.ready_by_at)].filter((at) => !Number.isNaN(at));
  if (!ready.length) return null;
  const windowEnd = ms(order.pickup_window_end_at);
  return Math.max(...ready, ...(Number.isNaN(windowEnd) ? [] : [windowEnd])) + NO_SHOW_GRACE_MS;
}

/** The pickup time an order was placed for, as both views carry it. `timeZone`: the pickup location's. */
function scheduleKeys(order, timeZone) {
  const scheduled = Boolean(order.scheduled_for_at);
  const zone = scheduled ? timeZone || 'America/Los_Angeles' : null;
  return {
    is_scheduled: scheduled,
    scheduled_for_at: iso(order.scheduled_for_at),
    pickup_window_end_at: iso(order.pickup_window_end_at),
    scheduled_pickup_text: scheduled ? pickupSlots().pickupText(order.scheduled_for_at, order.pickup_window_end_at, zone) : null,
    pickup_timezone: zone,
  };
}

const dueOf = (order) => order.total_cents - (order.gift_card_applied_cents || 0);

/**
 * Whether an order is over because the clock closed it (orders.sweepStale), with nobody's word that it was picked up: neither the
 * customer's code nor the shop's tap. The clock never closes one within a day of when it was accepted or its pickup window ended.
 * An order from before the tap was recorded counts by that day alone.
 */
function unconfirmed(order) {
  if (order.pickup_proof === 'unconfirmed') return true;
  // Said by its own step, also when whoever said it has left Pantopus since.
  if (order.delivery?.state === 'done') return false;
  if (order.status !== 'completed' || order.pickup_proof === 'code' || order.handed_over_by_user_id || !order.completed_at) return false;
  // A minute less than the day: the clock that looks and the one that writes the time are two.
  return !(ms(order.completed_at) < Math.max(...[order.accepted_at, order.pickup_window_end_at].filter(Boolean).map(ms)) + DAY_MS - 60 * 1000);
}

/**
 * Where the order's money stands: see the addendum's O3 for the values. `gift`: what its gift card paid and got back
 * ({ paidCents, backCents }), or null.
 */
function paymentState(order, payment, gift = null) {
  if (order.payment_mode === 'pay_at_pickup') {
    // With a pickup code the money is recorded on its own; without one, "Picked up" says both.
    if (order.counter_paid_at || (order.status === 'completed' && !order.pickup_code_required)) return 'collected_at_pickup';
    return CLOSED.includes(order.status) ? 'not_collected' : 'due_at_pickup';
  }
  const giftPaid = gift?.paidCents || 0;
  const giftBack = gift?.backCents || 0;
  if (!payment && dueOf(order) === 0) {
    // Nothing was ever asked of a card: a gift card (or a reward) covered it all.
    if (order.status === 'pending_payment') return 'unpaid';
    // Its gift card's money is set aside until the business accepts.
    if (order.status === 'placed') return 'authorized';
    // What a gift card paid of an accepted order isn't back before its ledger says so.
    if (RELEASED.includes(order.status)) return !order.accepted_at || !giftPaid ? 'released' : giftBack >= giftPaid || gift.voided ? 'refunded' : 'releasing';
    if (giftPaid > 0 && giftBack >= giftPaid) return 'refunded';
    return giftBack > 0 ? 'partially_refunded' : 'paid';
  }
  const status = payment?.payment_status || null;
  if (isHoldGoingBack(payment)) return 'releasing';
  if (status === 'refunded_full') return giftBack < giftPaid && !RELEASED.includes(order.status) ? 'partially_refunded' : 'refunded';
  if (status === 'refunded_partial' || (CAPTURED.has(status) && ((payment.refunded_amount || 0) > 0 || giftBack > 0))) return 'partially_refunded';
  if (CAPTURED.has(status)) return 'paid';
  // It ended, and the card's side hasn't been confirmed yet: said as it is, never as done.
  if (RELEASED.includes(order.status)) return !order.payment_id || NOTHING_HELD.has(status) ? 'released' : 'releasing';
  if (status === 'authorized' || status === 'capture_pending' || order.status === 'placed') return 'authorized';
  return 'unpaid';
}

const PAYMENT_WORDS = {
  unpaid: 'Not paid yet', authorized: 'Card authorized', paid: 'Paid', partially_refunded: 'Partly refunded', refunded: 'Refunded',
  released: 'Card hold released', releasing: 'Card hold being released', due_at_pickup: 'Pay at pickup', collected_at_pickup: 'Paid at pickup', not_collected: 'Not paid',
};

const NO_CARD_WORDS = { authorized: 'Nothing charged yet', released: 'Not charged', releasing: 'Going back to your gift card' };

function buyerStatusText(order, businessName, pickupText = null) {
  const name = businessName || 'the business';
  if (unconfirmed(order)) return 'Closed';
  const brought = delivery().statusText(order);
  if (brought) return brought;
  switch (order.status) {
    case 'pending_payment': return 'Finish paying to send your order';
    case 'placed': return `Waiting for ${name} to accept`;
    case 'accepted': return pickupText ? `Accepted for ${pickupText}` : 'Accepted';
    case 'preparing': return 'Being prepared';
    case 'ready': return 'Ready for pickup';
    case 'completed': return 'Picked up';
    case 'declined': return `${name} couldn't take this order`;
    case 'expired': return order.placed_at ? `${name} didn't answer in time` : 'This checkout ran out of time';
    case 'cancelled': return 'Cancelled';
    case 'no_show': return 'Not picked up';
    default: return order.status;
  }
}

function clock(at, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: timeZone || 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' }).format(new Date(at));
  } catch (_) {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' }).format(new Date(at));
  }
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** status → [the card's step, its title, what it adds]. A step the apps don't know is drawn as its words alone. */
const CARD_WORDS = {
  placed: ['sent', 'Order sent', 'Waiting for them to accept'],
  accepted: ['accepted', 'Accepted'],
  preparing: ['preparing', 'Being prepared'],
  ready: ['ready', 'Ready for pickup'],
  completed: ['picked_up', 'Picked up'],
  declined: ['ended', "They couldn't take this order"],
  expired: ['ended', "They didn't answer in time"],
  cancelled: ['ended', 'Order cancelled'],
  no_show: ['ended', 'Not picked up'],
};

/** The card's words for an order the shop brings, where a pickup's would be untrue: never where it goes, and never that it stands at the door. */
function deliveryCard(order) {
  if (!delivery().isSent(order)) return null;
  if (order.status === 'completed') return ['picked_up', delivery().statusText(order)];
  if (delivery().isCalledOff(order) && OPEN.includes(order.status)) return ['preparing', 'Being cancelled'];
  if (order.status !== 'ready') return null;
  if (!delivery().isBrought(order)) return delivery().stateOf(order) === 'out' ? ['on_its_way', 'Shipped'] : ['preparing', delivery().statusText(order)];
  return { out: ['on_its_way', 'On its way'], back: ['preparing', 'Not delivered yet'] }[delivery().stateOf(order)] || ['preparing', 'Packed'];
}

/**
 * What the live card on the buyer's phone says (services/liveCards.js; the apps draw these words as they are). The Lock
 * Screen shows it to anyone near the phone, so it has the step and the time, and never what was ordered, what it cost
 * or where it is. `stale_at`: with no word by then, the card says it may be out of date. `over`: nothing more will come.
 * Null for an order that was never sent.
 */
function liveCard(order, timeZone) {
  const words = !order.placed_at ? null : unconfirmed(order) ? ['ended', 'Order closed'] : deliveryCard(order) || CARD_WORDS[order.status];
  if (!words) return null;
  const [step, title, said = null] = words;
  const coming = step === 'accepted' || step === 'preparing';
  const pickup = coming ? scheduleKeys(order, timeZone).scheduled_pickup_text : null;
  const at = coming ? order.scheduled_for_at || order.ready_by_at : null;
  const quietFrom = {
    sent: ms(order.accept_deadline_at) + HOUR_MS / 12,
    accepted: ms(order.pickup_window_end_at || at || order.accepted_at) + HOUR_MS,
    ready: ms(order.ready_at) + 4 * HOUR_MS,
    // A parcel is days on its way.
    on_its_way: ms(order.delivery?.left_at) + (delivery().isBrought(order) ? 4 * HOUR_MS : 7 * DAY_MS),
  }[coming ? 'accepted' : step];
  return {
    over: step === 'picked_up' || step === 'ended',
    stale_at: quietFrom ? iso(quietFrom) : null,
    state: {
      step,
      title,
      line: pickup ? `${delivery().isSent(order) ? 'Delivery' : 'Pickup'} ${pickup}` : delivery().isSent(order) ? said : at ? `Ready around ${clock(at, timeZone)}` : said,
      time: at && !delivery().isSent(order) ? clock(at, timeZone) : null,
    },
  };
}

const BUSINESS_STATUS_WORDS = {
  pending_payment: 'Paying', placed: 'New', accepted: 'Accepted', preparing: 'Preparing', ready: 'Ready', completed: 'Picked up',
  declined: 'Declined', expired: 'Expired', cancelled: 'Cancelled', no_show: 'No-show',
};

function itemView(item) {
  const selected = Array.isArray(item.selected_modifiers) ? item.selected_modifiers : [];
  return {
    id: item.id,
    catalog_item_id: item.catalog_item_id || null,
    name: item.name_snapshot,
    quantity: item.quantity,
    unit_price_cents: item.unit_price_cents,
    modifiers_cents: item.modifiers_cents || 0,
    modifiers_summary: selected.map((m) => m.option_name).filter(Boolean).join(', ') || null,
    selected_modifiers: selected.map((m) => ({ group_id: m.group_id, group_name: m.group_name, option_id: m.option_id,
      option_name: m.option_name, price_delta_cents: m.price_delta_cents || 0 })),
    modifier_option_ids: selected.map((m) => m.option_id),
    line_total_cents: item.line_total_cents,
    line_total_text: money(item.line_total_cents),
    item_note: item.item_note || null,
  };
}

/** What each way of bringing an order to its buyer is called on a receipt. */
const WAY_WORDS = { local_delivery: 'Delivery', shipping: 'Shipping' };

/**
 * What it cost to bring or send an order, line by line, as a receipt names it: the shop's fee ("Free" where the shop asked none), then
 * each big item's own charge. Read from the order as it was placed, never from the shop's settings of today. Empty for a pickup, and for
 * a delivery from before orders carried what it costs.
 * @returns {Array<{ key: 'fulfillment_fee'|'big_item:<line id>', label: string, cents: number, text: string, item?: object }>}
 */
function fulfillmentLines(order, items) {
  const label = WAY_WORDS[order.fulfillment_mode];
  if (!label || !order.fulfillment_terms) return [];
  const fee = order.fulfillment_fee_cents || 0;
  return [{ key: 'fulfillment_fee', label, cents: fee, text: fee > 0 ? money(fee) : 'Free' },
    ...(items || []).filter((item) => item.fulfillment_charge_cents > 0).map((item) => ({ key: `big_item:${item.id}`, label: `Big item: ${item.name_snapshot}`,
      cents: item.fulfillment_charge_cents, text: money(item.fulfillment_charge_cents), item }))];
}

/**
 * The `fulfillment` key of an order's view, or nothing (as fulfillmentLines). `back`: orderTender.backOf's answer, for whoever may see
 * what was refunded: how much of it was goods, how much the fee and the charges, and how much tax and tip, which together are all of it.
 */
function fulfillmentKeys(order, items, back = null) {
  const [fee, ...big] = fulfillmentLines(order, items);
  if (!fee) return {};
  const seen = (key) => (Number.isSafeInteger(order.fulfillment_terms[key]) ? order.fulfillment_terms[key] : null);
  const part = (key, cents) => ({ [`${key}_cents`]: cents, [`${key}_text`]: cents > 0 ? money(cents) : null });
  return { fulfillment: {
    mode: order.fulfillment_mode, label: fee.label,
    fee_cents: fee.cents, fee_text: fee.text, is_free: fee.cents === 0,
    free_from_cents: seen('free_from_cents'), eligible_cents: seen('eligible_cents'),
    big_items: big.map((line) => ({ catalog_item_id: line.item.catalog_item_id || null, name: line.item.name_snapshot, label: line.label, charge_cents: line.cents, charge_text: line.text })),
    ...(back ? { ...part('goods_refunded', back.sale), ...part('refunded', back.fee + back.charges), ...part('tax_refunded', back.tax), ...part('tip_refunded', back.tip) } : {}),
  } };
}

/**
 * The keys both views share. `timeZone`: the pickup location's, for an order placed for a later time; `gift`: giftOf()'s
 * answer for this order, or null; `giftCards`: whether the reader may see it.
 */
function core(order, items, payment, { timeZone = null, gift = null, giftCards = false } = {}) {
  const closed = unconfirmed(order);
  const said = paymentState(order, payment, gift);
  const app = appMoney(order);
  // Without a code "Picked up" says that the money was taken too. The clock says neither.
  const state = app?.state || (closed && said === 'collected_at_pickup' && !order.counter_paid_at ? 'not_collected' : said);
  const due = dueOf(order);
  return {
    id: order.id,
    order_number: order.order_number,
    status: order.status,
    payment_mode: order.payment_mode,
    // An order brought out to the car is a pickup to an app that doesn't know better; `car_side` says the rest.
    fulfillment_mode: carSide.isPickup(order) ? 'pickup' : order.fulfillment_mode,
    items: (items || []).map(itemView),
    subtotal_cents: order.subtotal_cents, subtotal_text: money(order.subtotal_cents),
    discount_cents: order.discount_cents || 0, discount_text: discountText(order.discount_cents || 0),
    ...fulfillmentKeys(order, items),
    tax_cents: order.tax_cents || 0, tax_text: money(order.tax_cents || 0),
    tip_cents: order.tip_cents || 0, tip_text: money(order.tip_cents || 0),
    total_cents: order.total_cents, total_text: money(order.total_cents),
    loyalty_reward_applied: order.loyalty_reward_applied === true,
    amount_due_cents: due, amount_due_text: money(due),
    ...(giftCards && gift ? { gift_card: { last4: gift.last4, applied_cents: gift.paidCents, applied_text: money(gift.paidCents),
      refunded_cents: gift.backCents, refunded_text: gift.backCents > 0 ? money(gift.backCents) : null,
      // Said only where it isn't the gift card first, as everywhere else.
      ...(tender().holdsTaxBesideGift(order, payment) ? { refund_text: 'What is refunded goes to the card first, then to the gift card. The sales tax always goes to the card.' } : {}) } } : {}),
    prep_minutes: order.prep_minutes || null,
    ready_by_at: iso(order.ready_by_at),
    accept_deadline_at: iso(order.accept_deadline_at),
    placed_at: iso(order.placed_at),
    accepted_at: iso(order.accepted_at),
    ready_at: iso(order.ready_at),
    completed_at: iso(order.completed_at),
    closed_at: iso(order.closed_at),
    // "Refunded" is what became of it, and the line about the money says that.
    decline_reason: order.decline_reason === 'Refunded' ? null : order.decline_reason || null,
    customer_note: order.customer_note || null,
    ...scheduleKeys(order, timeZone),
    payment_state: state,
    // An order no card was asked for has no card hold to speak of.
    payment_state_text: app?.text || (order.payment_mode === 'prepaid' && !payment && due === 0 && (order.total_cents === 0 && state === 'paid' ? 'Nothing to pay' : NO_CARD_WORDS[state]))
      || (closed && state === 'not_collected' ? 'Payment not recorded' : PAYMENT_WORDS[state]),
    // Handed over with the customer's four digits (pickupCode.js), and how it was in the end: code, none, unconfirmed.
    pickup_code_required: order.pickup_code_required === true,
    pickup_proof: closed ? 'unconfirmed' : order.pickup_proof || null,
    ...(app ? { app_payment: app.view } : {}),
  };
}

// Of a refund that Stripe doesn't have (orderPayment.withPayments).
const REFUND_WORDS = { support: 'Refund not sent. Pantopus support has to finish it', again: 'Refund not through yet. It is tried again by itself' };
/**
 * An order that is paid at pickup, paid by card at the counter's QR code or by a payment link opened from it (businessMoney/orderPayment.js withPayments):
 * { state, text, view }, or null. Its `payment_state` is the one that every app reads as paid at pickup; the words say how, and `app_payment` which payment.
 */
function appMoney(order) {
  const one = order.app_payment;
  if (!one) return null;
  const view = { payment_id: one.payment_id, state: one.state, amount_cents: one.amount_cents, amount_text: money(one.amount_cents), paid_at: iso(one.paid_at) };
  if (one.state === 'paid') return { state: 'collected_at_pickup', text: one.refunded_cents > 0 ? 'Paid by card, partly refunded' : 'Paid by card', view };
  if (one.state === 'moving') return { state: 'due_at_pickup', text: 'Card payment going through', view };
  if (one.state === 'going_back') return one.paid_at ? { state: 'collected_at_pickup', text: REFUND_WORDS[one.refund_unsent] || 'Refund going through', view } : { state: 'due_at_pickup', text: 'Card hold being released', view };
  // All of it went back: an open order is to be paid again, and money the shop took after that is its own.
  const took = order.counter_paid_at || (order.status === 'completed' ? order.completed_at : null);
  if (OPEN.includes(order.status) && !took) return null;
  return took && ms(took) > ms(one.back_at) ? null : { state: 'refunded', text: 'Refunded', view };
}

/** How its card payment stands while that isn't over: paid, moving or going_back; else null. A hold that is being let go is never charged: the first step ends it. */
const standing = ({ app_payment: one }) => (one && one.state !== 'back' && !(one.state === 'going_back' && !one.paid_at) ? one.state : null);

/** What `refundedOf` reads of an order: its own card payment, or the one it was paid by at the counter or by its link. */
const cardOf = (order, payment) => payment || (appMoney(order) ? { refunded_amount: order.app_payment.refunded_cents } : null);

function refundedOf(payment, gift = null) {
  // What went back to the buyer: to their card, and onto the gift card that paid part of it.
  const cents = (payment?.refunded_amount || 0) + (gift?.backCents || 0);
  return { refunded_cents: cents, refunded_text: cents > 0 ? money(cents) : null };
}

/** What a row in the buyer's list of orders says of the money: what came back, or that nothing was charged, else the total. */
function rowAmount(order, state, back) {
  if (back.refunded_cents >= order.total_cents && back.refunded_cents > 0) return `${back.refunded_text} refunded`;
  if (back.refunded_cents > 0) return `${money(order.total_cents)}, ${back.refunded_text} refunded`;
  return ['released', 'not_collected'].includes(state) && !unconfirmed(order) ? 'Not charged' : money(order.total_cents);
}

/** The same for the business: what it gave back stays what it gave back, with words beside it that hold in every app. */
function givenBack(payment, gift) {
  const out = refundedOf(payment, gift);
  const owed = payment?.returned?.owed || 0;
  return owed > 0 ? { ...out, refunded_text: `${out.refunded_text} (${owed < out.refunded_cents ? `${money(owed)} of it ` : ''}sent back by the bank)` } : out;
}

/**
 * What the buyer's own view says of a refund their bank sent back: the order's words in every app, and `refund` for those that draw it.
 * Nothing when none came back.
 */
function returnedKeys(order, payment, refunded) {
  const { returned } = payment || {};
  if (!returned) return {};
  const { words: note, ...refund } = returnedRefunds.customerLines(returned, refunded);
  const all = refunded === 0;
  const text = all && returned.owed + returned.again + returned.settled > 0 ? returnedRefunds.stateText(returned) : null;
  // "Refunded" is the reason of an order that ended with its refund (orders.cancelRefunded); with the money back it isn't true.
  const said = order.decline_reason === 'Refunded' && all ? null : order.decline_reason;
  return {
    refund,
    ...(text ? { payment_state_text: text } : {}),
    ...(order.decline_reason && note ? { decline_reason: said ? `${said.replace(/\.$/, '')}. ${note}` : note } : {}),
  };
}

/**
 * @param {{ order: object, items: object[], payment: object|null, business: object, review?: object|null }} parts
 *   `business`: businessCard()'s answer; `review`: what the buyer can review now (reviewFor), or null
 */
function buyerView({ order, items, payment: paid, business, review = null, gift = null, giftCards = false, withCode = false }) {
  const payment = returnedRefunds.asReached(paid, paid?.returned);
  const shared = core(order, items, payment, { timeZone: business?.timezone, gift, giftCards });
  const back = refundedOf(cardOf(order, payment), gift);
  return {
    ...shared,
    status_text: buyerStatusText(order, business?.name, shared.scheduled_pickup_text),
    business: {
      id: order.business_user_id,
      name: business?.name || 'A business',
      username: business?.username || null,
      logo_url: business?.logo_url || null,
      location_address: business?.location_address || null,
      latitude: business?.latitude ?? null,
      longitude: business?.longitude ?? null,
      pickup_instructions: delivery().isSent(order) ? null : carSide.whereToCome(order, business),
    },
    ...delivery().buyerKeys(order, items, business?.name, { timeZone: business?.timezone }),
    ...back,
    ...fulfillmentKeys(order, items, tender().backOf(order, payment, gift?.backCents || 0)),
    amount_text: rowAmount(order, shared.payment_state, back),
    ...returnedKeys(order, payment, back.refunded_cents),
    is_guest: !order.customer_user_id,
    // Only on the order's own page, for its proven buyer, once it is ready: never in a list, a notice or an answer about something else.
    ...(withCode && require('./pickupCode').codeFor(order) ? { pickup_code: require('./pickupCode').codeFor(order) } : {}),
    ...(withCode ? carSide.buyerKeys(order, business) : {}),
    ...(order.customer_user_id ? { card: liveCard(order, business?.timezone) } : {}),
    can_cancel: ['pending_payment', 'placed'].includes(order.status),
    can_review: Boolean(review),
    review_paid_badge: order.payment_mode === 'prepaid',
    ...(review ? { review } : {}),
  };
}

/**
 * An order as its link alone shows it (guestProof.js): the shop, and how far it is. Nothing of what was bought, what it cost,
 * its number, when it is for, or where to pick it up.
 */
function guestOutline(order, business) {
  return {
    id: order.id,
    status: order.status,
    status_text: buyerStatusText(order, business?.name),
    // Only what "Closed" says already, for the page not to draw it as picked up.
    pickup_proof: unconfirmed(order) ? 'unconfirmed' : null,
    payment_mode: order.payment_mode,
    placed_at: iso(order.placed_at),
    accept_deadline_at: order.status === 'placed' ? iso(order.accept_deadline_at) : null,
    business: { id: order.business_user_id, name: business?.name || 'A business', username: business?.username || null, logo_url: business?.logo_url || null },
    // One the shop brings goes another way than one that is picked up: only how far it is, never where to.
    ...(delivery().isSent(order) ? { [delivery().isBrought(order) ? 'delivery' : 'shipping']: { state: delivery().stateOf(order), is_called_off: OPEN.includes(order.status) && delivery().isCalledOff(order), collected: order.delivery?.how === 'collected' } } : {}),
    is_guest: !order.customer_user_id,
  };
}

/** A buyer's view without where to pick up: for a guest's page before their email is proven. */
const withoutPickup = (view) => ({ ...view, ...(view.shipping ? { shipping: { ...view.shipping, tracking_number: null, tracking_url: null } } : {}), business: { ...view.business, location_address: null, latitude: null, longitude: null, pickup_instructions: null } });

/** What a member of the team may do with the order now. `perms`: { manage (orders.manage), refund (finance.manage) }. */
function allowedActions(order, payment, perms, nowMs = Date.now(), gift = null) {
  const out = [];
  if (!perms.manage) return out;
  // One the shop brings or ships has its own steps (deliverySteps.js, shippingSteps.js); before it is accepted it is answered like any other.
  if (delivery().isSent(order) && order.status !== 'placed') return [...delivery().actions(order, perms), ...(canRefund(order, payment, perms, gift) && !delivery().isCalledOff(order) ? ['refund'] : [])];
  const prepaid = order.payment_mode === 'prepaid';
  const coded = order.pickup_code_required === true;
  const byCard = standing(order);
  if (order.status === 'placed') out.push('accept', 'decline');
  if (order.status === 'accepted') out.push('preparing', 'ready', ...(coded ? [] : ['completed']));
  if (order.status === 'preparing') out.push('ready', ...(coded ? [] : ['completed']));
  // Paid by card, its money isn't taken again; what was recorded on top of it before can still be taken off.
  if (coded && !prepaid && ['accepted', 'preparing', 'ready'].includes(order.status) && (order.counter_paid_at || !byCard)) out.push(order.counter_paid_at ? 'remove_payment' : 'record_payment');
  if (coded && order.status === 'ready' && (prepaid || order.counter_paid_at || byCard === 'paid')) out.push('hand_over');
  if (order.status === 'ready') {
    // For an order with a code this only reaches an app from before codes, whose button then says what is needed.
    out.push('completed');
    if (!prepaid && !order.counter_paid_at && !byCard && noShowFromMs(order) !== null && nowMs >= noShowFromMs(order)) out.push('no_show');
  }
  if (['accepted', 'preparing', 'ready'].includes(order.status) && (!prepaid || perms.refund) && !order.counter_paid_at) out.push('cancel');
  if (canRefund(order, payment, perms, gift)) out.push('refund');
  return out;
}

/**
 * The line on the refund screen of an order that is over and used a punch-card reward: whether it comes back too. It is for a refund
 * of `all_back_cents`, all that can still go back; with less than that a screen leaves it out.
 */
function rewardLine(reward, payment, gift) {
  const onGift = gift && !gift.voided ? gift.paidCents - gift.backCents : 0;
  return {
    title: `Give their ${reward.name} reward back too`,
    text: reward.ranOut ? 'They used it on this order. It has run out since, so it can’t come back.' : 'They used it on this order. They can use it again on another one.',
    can_give: !reward.ranOut, all_back_cents: Math.max(0, onGift) + Math.max(0, cardLeft(payment)),
  };
}

const cardLeft = (payment) => (payment ? payment.amount_total - (payment.refunded_amount || 0) : 0);

/** Whether what is left on the buyer's card can go back from here: not once it is in dispute or paid out. */
const cardOpen = (payment) => ['captured_hold', 'refunded_partial'].includes(payment.payment_status) && !payment.transfer_completed_at && !payment.dispute_id;

function canRefund(order, payment, perms, gift = null) {
  if (!perms.refund || order.payment_mode !== 'prepaid') return false;
  // What a gift card paid of an accepted order can go back onto it, whatever became of the card's part.
  if (gift && !gift.voided && order.accepted_at && !RELEASED.includes(order.status) && gift.paidCents - gift.backCents > 0) return true;
  if (!payment) return false;
  return cardOpen(payment) && cardLeft(payment) > 0;
}

/**
 * What the ticket says of the shop's own register: that it has the order, why it doesn't, or, once the order ended without a pickup, that somebody has
 * to cancel it there: Pantopus only ever makes orders there. `todo` is that sentence.
 */
function registerLine(order) {
  if (!order.external_provider) return null;
  const line = { provider: order.external_provider, external_order_id: order.external_order_id || null, error: order.external_sync_error || null };
  if (![...RELEASED, 'no_show'].includes(order.status)) return line;
  const label = order.external_provider === 'shopify' ? 'Shopify' : 'Square';
  const maybe = !line.external_order_id && require('../posSync/orderPush').mayBeThere(line.error);
  // Nobody enters an ended order by hand any more.
  return { ...line, error: null, todo: line.external_order_id ? `Cancel ${order.order_number} in ${label} too, if nobody has yet.`
    : maybe ? `Look for ${order.order_number} in ${label}. If it’s there, cancel it too.` : null };
}

/**
 * @param {{ order: object, items: object[], payment: object|null, customer: object, perms: object, payoutReady?: boolean }} parts
 *   `pickupPlace`: which location it is picked up at, for a business with several;
 *   `customer`: customerCard()'s answer; `perms`: { manage, refund, finance (finance.view), payouts (sets up the payout account) }; `timeZone`: the pickup location's
 */
function businessView({ order, items, payment, customer, perms = {}, payoutReady = true, nowMs = Date.now(), timeZone = null, gift = null, giftCards = false, pickupPlace = null, reward = null, carriers = new Map(), seals = false }) {
  const prepStart = pickupSlots().prepStartMs(order);
  const out = {
    ...core(order, items, payment, { timeZone, gift, giftCards }),
    pickup_place: pickupPlace,
    ...carSide.shopKeys(order, perms),
    // When preparing must start, and whether there is nothing to do yet (more than the reminder's 30 minutes before it).
    start_prep_at: prepStart === null ? null : new Date(prepStart).toISOString(),
    scheduled_hold: prepStart !== null && order.status === 'accepted' && nowMs < prepStart - pickupSlots().PREP_ALERT_MINUTES * 60 * 1000,
    status_text: unconfirmed(order) ? 'Closed' : delivery().statusText(order) || BUSINESS_STATUS_WORDS[order.status] || order.status,
    ...delivery().shopKeys(order, items, { people: carriers, now: nowMs, seals, timeZone }),
    customer: {
      first_name: customer?.first_name || (order.customer_user_id ? 'Customer' : 'Guest'),
      is_guest: !order.customer_user_id,
      verified_home: Boolean(customer?.verified_home),
      past_orders_count: customer?.past_orders_count || 0,
    },
    can_refund: canRefund(order, payment, perms, gift),
    allowed_actions: allowedActions(order, payment, perms, nowMs, gift),
    accept_seconds_left: order.status === 'placed' && order.accept_deadline_at
      ? Math.max(0, Math.round((Date.parse(order.accept_deadline_at) - nowMs) / 1000)) : null,
    pickup_code_locked_until: order.status === 'ready' && ms(order.pickup_code_locked_until) > nowMs ? iso(order.pickup_code_locked_until) : null,
    counter_paid_at: iso(order.counter_paid_at),
    no_show_available_at: order.payment_mode === 'pay_at_pickup' && order.status === 'ready' && !order.counter_paid_at && !standing(order) && noShowFromMs(order) !== null
      ? new Date(noShowFromMs(order)).toISOString() : null,
    external_sync: registerLine(order),
    // Setting up payouts is suggested only to whoever can do it.
    show_stripe_unlock_prompt: perms.payouts === true && order.payment_mode === 'pay_at_pickup' && order.status === 'completed' && !payoutReady,
  };
  const seesRefunds = perms.finance || perms.refund;
  if (seesRefunds && payment?.returned) out.returned_note = returnedRefunds.shopNote(payment.returned, out.customer.first_name);
  if (seesRefunds) {
    Object.assign(out, givenBack(cardOf(order, payment), gift));
    // Not told apart while some of it was sent back by the bank: the words beside the whole amount say how that stands.
    if (!payment?.returned) Object.assign(out, fulfillmentKeys(order, items, tender().backOf(order, payment, gift?.backCents || 0)));
  } else if (out.gift_card) {
    // What went back isn't for everyone who runs the queue, to a gift card as to a card.
    const { refunded_cents: _cents, refunded_text: _text, ...paid } = out.gift_card;
    out.gift_card = paid;
  }
  // It takes a refund of everything: not offered where the card's part can't go back, though the gift card's still can.
  if (reward && out.can_refund && (cardLeft(payment) <= 0 || cardOpen(payment))) out.reward_back = { ...rewardLine(reward, payment, gift), picked_up: require('./orderTender').wasPickedUp(order) };
  return out;
}

// ── What the views are built from ────────────────────────────

/** The first word of what a guest typed as their name; "Guest" when they typed none. */
function guestFirstName(name) {
  const first = String(name || '').trim().split(/\s+/)[0];
  return first ? first.slice(0, 40) : 'Guest';
}

/** Rows read a hundred ids at a time, keyed by `key`. */
async function byIds(table, columns, column, ids, key = column) {
  const rows = await shared.readByIds(ids, (some) => supabaseAdmin.from(table).select(columns).in(column, some));
  const out = new Map();
  for (const row of rows) {
    if (!out.has(row[key])) out.set(row[key], []);
    out.get(row[key]).push(row);
  }
  return out;
}

async function itemsOf(orderIds) {
  const rows = await shared.readByIds(orderIds, (some) => supabaseAdmin.from('BusinessOrderItem').select('*').in('order_id', some).order('created_at').order('id'));
  const out = new Map();
  for (const row of rows) {
    if (!out.has(row.order_id)) out.set(row.order_id, []);
    out.get(row.order_id).push(row);
  }
  return out;
}

/** The orders' payments by id, each with `returned`: how the refunds a bank sent back stand, or null. */
async function paymentsOf(orders) {
  const ids = orders.map((o) => o.payment_id).filter(Boolean);
  const rows = await shared.readByIds(ids, (some) => supabaseAdmin.from('Payment')
    .select('id, payer_id, payment_status, sold_type, amount_total, refunded_amount, tip_cents, captured_at, transfer_completed_at, dispute_id, stripe_payment_intent_id, stripe_customer_id, is_guest, metadata')
    .in('id', some));
  const returned = await returnedRefunds.ofPayments(rows);
  return new Map(rows.map((row) => [row.id, { ...row, returned: returned.get(row.id) || null }]));
}

/**
 * What a gift card paid of these orders and got back since: order id → { last4, paidCents, backCents, voided } (voided:
 * its own purchase was refunded since, so nothing more can go back to it). Orders with no
 * gift card are left out, and nothing is read when none has one. Never throws: unread is left out (the order then
 * reads as if its gift card's part had not come back yet).
 */
async function giftOf(orders) {
  const out = new Map();
  const mine = orders.filter((o) => o.gift_card_id && o.gift_card_applied_cents > 0);
  if (!mine.length) return out;
  try {
    const [cards, back] = await Promise.all([
      shared.readByIds(mine.map((o) => o.gift_card_id), (some) => supabaseAdmin.from('BusinessGiftCard').select('id, code_last4, status').in('id', some)),
      require('./orderTender').refundedOf(mine),
    ]);
    const cardById = new Map(cards.map((c) => [c.id, c]));
    for (const o of mine) {
      const card = cardById.get(o.gift_card_id);
      out.set(o.id, { last4: card?.code_last4 || null, paidCents: o.gift_card_applied_cents, backCents: back.get(o.id) || 0, voided: card?.status === 'voided' });
    }
  } catch (err) {
    logger.warn('businessOrders.gift_cards_unread', { error: err.message });
  }
  return out;
}

/**
 * Which of these people have a verified home (the check that draws "Verified home"). Unread is false, and never
 * throws, unless `throwOnError`: then a read that failed throws, for a caller that must not take it for "no home".
 */
async function verifiedHomes(userIds, { throwOnError = false } = {}) {
  const out = new Set();
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return out;
  try {
    const rows = await shared.readByIds(ids, (some) => supabaseAdmin.from('HomeOccupancy').select('*').in('user_id', some).is('end_at', null));
    const { verifiedRows } = require('../../utils/homePermissions');
    const isVerified = await verifiedRows(rows);
    for (const row of rows) if (isVerified(row)) out.add(row.user_id);
  } catch (err) {
    logger.warn('businessCommerce.verified_homes_unread', { error: err.message });
    if (throwOnError) throw err;
  }
  return out;
}

/** The customers of these orders as the business may see them: order id → { first_name, verified_home, past_orders_count }. */
async function customerCards(businessUserId, orders) {
  const userIds = [...new Set(orders.map((o) => o.customer_user_id).filter(Boolean))];
  const [names, homes, past] = await Promise.all([
    shared.personNames(userIds),
    verifiedHomes(userIds),
    // Counted by the database, for each of them: the orders themselves, read for all of them at once, stop at 1,000 together.
    shared.readByIds(userIds, (some) => supabaseAdmin.from('User').select('id, orders:BusinessOrder!BusinessOrder_customer_user_id_fkey(count)')
      .in('id', some).eq('orders.business_user_id', businessUserId).eq('orders.status', 'completed')),
  ]);
  const completed = new Map(past.map((person) => [person.id, person.orders?.[0]?.count || 0]));
  const out = new Map();
  for (const order of orders) {
    if (!order.customer_user_id) {
      out.set(order.id, { first_name: guestFirstName(order.guest_name), verified_home: false, past_orders_count: 0 });
      continue;
    }
    out.set(order.id, {
      first_name: names.get(String(order.customer_user_id))?.first || 'Customer',
      verified_home: homes.has(order.customer_user_id),
      // Earlier ones: this order, once completed, is not its own past.
      past_orders_count: Math.max(0, (completed.get(order.customer_user_id) || 0) - (order.status === 'completed' ? 1 : 0)),
    });
  }
  return out;
}

/**
 * The business as a buyer's order shows it: name, logo, and where to pick up. A home-based business that keeps its
 * address private shows no street and no point (services/businessAddressService). An order keeps the place it is picked up at, also once
 * the business has switched that one off: another address would send its buyer to the wrong door.
 */
async function businessCards(orders) {
  const businessIds = [...new Set(orders.map((o) => o.business_user_id))];
  if (!businessIds.length) return new Map();
  const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../businessAddressService');
  const [users, profiles, locations] = await Promise.all([
    shared.readByIds(businessIds, (some) => supabaseAdmin.from('User').select('id, name, username, profile_picture_url').in('id', some)),
    shared.readByIds(businessIds, (some) => supabaseAdmin.from('BusinessProfile').select('business_user_id, primary_location_id, commerce_settings').in('business_user_id', some)),
    shared.readByIds(businessIds, (some) => supabaseAdmin.from('BusinessLocation').select(`business_user_id, is_active, ${PUBLIC_LOCATION_COLUMNS}`)
      .in('business_user_id', some)),
  ]);
  const settings = require('./settings');
  const userOf = new Map(users.map((u) => [u.id, u]));
  const profileOf = new Map(profiles.map((p) => [p.business_user_id, p]));
  const out = new Map();
  for (const order of orders) {
    const user = userOf.get(order.business_user_id);
    const profile = profileOf.get(order.business_user_id);
    const all = locations.filter((l) => l.business_user_id === order.business_user_id);
    const mine = all.filter((l) => l.is_active);
    const raw = all.find((l) => l.id === order.location_id) || mine.find((l) => l.id === profile?.primary_location_id)
      || mine.find((l) => l.is_primary) || mine[0] || null;
    const place = raw ? toPublicBusinessLocation(raw) : null;
    const hidden = place && place.address === null;
    out.set(order.id, {
      name: (user?.name || user?.username || 'A business').trim(),
      username: user?.username || null,
      logo_url: user?.profile_picture_url || null,
      timezone: raw ? locationZone(raw) : null,
      location_address: place && !hidden ? [[place.address, place.address2].filter(Boolean).join(' '), place.city, place.state].filter(Boolean).join(', ') || null : null,
      latitude: place && !hidden ? place.location?.latitude ?? null : null,
      longitude: place && !hidden ? place.location?.longitude ?? null : null,
      // Those of the location it was placed for, else the shop's. Where to park also once the shop turned it off.
      ...require('./placeWords').at(settings.resolve(profile?.commerce_settings), raw?.id),
    });
  }
  return out;
}

/**
 * Whether the buyer may review the business for this order now: { post, prompt, paid_customer }, or null. Never throws.
 * `asked` keeps what was already read for a buyer at a business, so a list of their orders there asks once.
 */
async function reviewFor(order, businessName, asked = new Map()) {
  if (order.status !== 'completed' || !order.customer_user_id) return null;
  try {
    const key = `${order.customer_user_id}:${order.business_user_id}`;
    if (!asked.has(key)) asked.set(key, require('../businessReviews').eligible({ userId: order.customer_user_id, businessUserId: order.business_user_id }));
    const found = await asked.get(key);
    const opening = found?.status === 200 ? (found.body?.eligible || []).find((item) => item?.post?.order_id === String(order.id)) : null;
    return opening ? { post: opening.post, prompt: opening.prompt || `How was ${businessName || 'this business'}?`, paid_customer: Boolean(opening.paid_customer) } : null;
  } catch (err) {
    logger.warn('businessCommerce.review_unread', { orderId: order.id, error: err.message });
    return null;
  }
}

/**
 * Buyer views of these orders, in order. `withReview`: also ask what each completed one can review (one read each).
 * `viewerId`: the signed-in person who is looking; none for a guest's receipt link.
 */
const CARD_ENDS = { released: 'released', releasing: 'pending', authorized: 'pending', refunded: 'refunded', partially_refunded: 'part', paid: 'paid' };

/**
 * What became of what paid for the orders that ended without being picked up, as it stands now: order id → text (endedWords.js, as their notice says it).
 * Not for one whose refund a bank sent back: that has words of its own. Never throws: what can't be read is left to the app's own words.
 */
async function endedTexts(orders, payments, gifts) {
  const out = new Map();
  // Paid by card at the counter or by its link, and given back before it was called off.
  for (const order of orders) if (RELEASED.includes(order.status) && order.app_payment?.state === 'back') out.set(order.id, endedText({ card: 'refunded' }));
  const ended = orders.filter((order) => order.payment_mode === 'prepaid' && RELEASED.includes(order.status) && !payments.get(order.payment_id)?.returned);
  if (!ended.length) return out;
  try {
    const tender = require('./orderTender');
    // Whether its gift card can be used at all, as the notice asks it (orderEvents.closed).
    const gone = new Set((await Promise.all(ended.filter((order) => order.gift_card_applied_cents > 0)
      .map(async (order) => (await (order.accepted_at ? tender.cardVoided(order) : tender.cardEnded(order)) ? order.id : null)))).filter(Boolean));
    const [held, rewards] = await Promise.all([tender.stillHeld(ended), require('./loyalty').endedRewards(ended)]);
    for (const order of ended) {
      const paid = order.gift_card_applied_cents || 0;
      const gift = gifts.get(order.id);
      if (paid > 0 && !gift) continue;
      const back = order.accepted_at ? gift?.backCents >= paid : !held.has(order.id);
      out.set(order.id, endedText({
        card: dueOf(order) > 0 ? CARD_ENDS[paymentState(order, payments.get(order.payment_id) || null)] || 'pending' : null,
        gift: !paid ? null : gone.has(order.id) ? 'gone' : back ? 'back' : 'later', giftText: shared.money(paid), reward: rewards.get(order.id) || null,
      }));
    }
  } catch (err) {
    logger.warn('businessOrders.ended_unread', { error: err.message });
  }
  return out;
}

async function buyerViews(orders, { withReview = false, giftCards = false, viewerId = null, withCode = false } = {}) {
  if (!orders.length) return [];
  orders = await require('../businessMoney/orderPayment').withPayments(orders);
  const [items, payments, businesses, gifts] = await Promise.all([itemsOf(orders.map((o) => o.id)), paymentsOf(orders), businessCards(orders), giftOf(orders)]);
  const asked = new Map();
  const [helped, ended] = await Promise.all([require('./orderHelp').forBuyer(orders, businesses, viewerId), endedTexts(orders, payments, gifts)]);
  return Promise.all(orders.map(async (order) => ({ ...buyerView({
    order, items: items.get(order.id) || [], payment: payments.get(order.payment_id) || null, business: businesses.get(order.id),
    gift: gifts.get(order.id) || null, giftCards, withCode,
    review: withReview ? await reviewFor(order, businesses.get(order.id)?.name, asked) : null,
  }), ...(ended.has(order.id) ? { ended_text: ended.get(order.id) } : {}), ...helped.get(order.id) })));
}

/** The time zone of each scheduled order's pickup location: location id → zone. Never throws: unread is none. */
async function pickupZones(orders) {
  const ids = [...new Set(orders.filter((o) => o.scheduled_for_at && o.location_id).map((o) => o.location_id))];
  if (!ids.length) return new Map();
  try {
    const rows = await shared.readByIds(ids, (some) => supabaseAdmin.from('BusinessLocation').select('id, timezone, location').in('id', some));
    return new Map(rows.map((row) => [row.id, locationZone(row)]));
  } catch (err) {
    logger.warn('businessCommerce.pickup_zones_unread', { error: err.message });
    return new Map();
  }
}

/** Business views of these orders (all one business's), in order. */
async function businessViews(businessUserId, orders, { perms = {}, payoutReady = true, giftCards = false } = {}) {
  if (!orders.length) return [];
  orders = await require('../businessMoney/orderPayment').withPayments(orders);
  const [items, payments, customers, zones, gifts, places, carriers, seals] = await Promise.all([itemsOf(orders.map((o) => o.id)), paymentsOf(orders),
    customerCards(businessUserId, orders), pickupZones(orders), giftOf(orders), pickupNames(businessUserId), delivery().carriersOf(orders),
    orders.some((o) => delivery().isBrought(o)) ? require('./deliverySeal').isOn(businessUserId).catch(() => false) : false]);
  const [asked, returned] = perms.refund ? await Promise.all([require('./orderHelp').forShop(orders, customers), require('./orderReturns').forShop(orders, customers, { finance: Boolean(perms.finance) })]) : [new Map(), new Map()];
  const usedOne = perms.refund ? orders.filter(require('./orderTender').rewardMayComeBack) : [];
  const rewards = await require('./loyalty').usedRewards(businessUserId, usedOne);
  // While something comes back, its refund is made there, once it was looked at: no other refund button beside it.
  const comesBack = (order) => ['asked', 'accepted', 'sent', 'refunding'].includes(returned.get(order.id)?.state);
  const oneRefund = (view, order) => (comesBack(order) ? { ...view, can_refund: false, allowed_actions: view.allowed_actions.filter((one) => one !== 'refund') } : view);
  return orders.map((order) => ({ ...oneRefund(businessView({
    order, items: items.get(order.id) || [], payment: payments.get(order.payment_id) || null, customer: customers.get(order.id), perms, payoutReady,
    timeZone: zones.get(order.location_id) || null, pickupPlace: places.get(order.location_id) || null,
    gift: gifts.get(order.id) || null, giftCards, reward: rewards.get(order.id) || null, carriers, seals,
  }), order), ...(asked.has(order.id) ? { refund_ask: asked.get(order.id) } : {}), ...(returned.has(order.id) ? { order_return: returned.get(order.id) } : {}) }));
}

module.exports = {
  OPEN, CLOSED, RELEASED, NO_SHOW_GRACE_MS, iso, paymentState, buyerView, guestOutline, withoutPickup, businessView, buyerViews, businessViews, allowedActions, canRefund,
  noShowFromMs, scheduleKeys, pickupZones, clock, liveCard, unconfirmed,
  fulfillmentLines, itemsOf, paymentsOf, customerCards, businessCards, reviewFor, guestFirstName, verifiedHomes, byIds, itemView, giftOf, dueOf,
};
