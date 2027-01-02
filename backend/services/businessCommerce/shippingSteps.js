'use strict';

/**
 * From "accepted" until a parcel is there: an order the shop ships (M19). Nothing can place such an order yet.
 *
 *  - As for one the shop brings (deliverySteps.js), `status` stays accepted, preparing, ready until it arrived, and `delivery` on the order says the
 *    rest: shipped, with which carrier and number, came back, lost, arrived. Every step is the database's (move_order_shipping), under the order's lock.
 *  - It arrived when its buyer says so, or when Pantopus's staff read it on the carrier's own page. The shop's word only asks the buyer. No clock and
 *    no silence says it: after seven days the buyer is asked, and it stands on the staff's list (waiting).
 *  - It comes back, or is lost: the shop ships it again or cancels it, and then everything goes back. What is missing of it is left out, as of a delivery.
 *  - The shop sees the address until it shipped it, and again only if it came back or was lost (orderAddress.forShop). The tracking number opens a page
 *    about somebody's home: it is for the shop and the proven buyer, and in no notice, email or log line.
 *  - Its money is paid out 48 hours after it arrived (orderPayments.payoutTime).
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');

const views = () => require('./orderViews');
const steps = () => require('./deliverySteps');
const iso = (at) => views().iso(at);
const msOf = (at) => require('./pickupSlots').msOf(at);

const MODE = 'shipping';
const DAY_MS = 24 * 60 * 60 * 1000;
/** So long after it left without a word, its buyer is asked and the staff look. */
const ASK_AFTER_MS = 7 * DAY_MS;
const OPEN = ['accepted', 'preparing', 'ready'];
const STEPS = ['ship', 'number', 'said', 'back', 'lost'];
const CARRIERS = {
  usps: { name: 'USPS', page: 'https://tools.usps.com/go/TrackConfirmAction?tLabels=' },
  ups: { name: 'UPS', page: 'https://www.ups.com/track?tracknum=' },
  fedex: { name: 'FedEx', page: 'https://www.fedex.com/fedextrack/?trknbr=' },
  dhl: { name: 'DHL', page: 'https://www.dhl.com/us-en/home/tracking.html?tracking-id=' },
  other: { name: 'another carrier', page: null },
};
const WHY = {
  undeliverable: 'The carrier couldn’t deliver it', refused: 'It wasn’t taken', wrong_address: 'The address wasn’t right', damaged: 'It was damaged on the way', not_sent: 'It hasn’t left yet', other: 'It came back',
};

const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, code, ...extra });
const invalid = (field, message) => fail(400, 'VALIDATION', message, { field });
const unavailable = () => fail(503, 'UNAVAILABLE', "We couldn't save that. Please try again.");

const isShipped = (order) => Boolean(order?.fulfillment_terms) && order.fulfillment_mode === MODE;
const stateOf = (order) => order.delivery?.state || 'here';
const calledOff = (order) => Boolean(order.delivery?.called_off_at);

/** The end of the last business day it should leave by (ms), counted from when the shop accepted it. Null before that. */
function leavesBy(order, timeZone) {
  const days = order.fulfillment_terms?.leaves_within_days;
  if (!order.accepted_at || !Number.isSafeInteger(days)) return null;
  let day = DateTime.fromMillis(msOf(order.accepted_at), { zone: timeZone || 'America/Los_Angeles' });
  for (let left = days; left > 0;) { day = day.plus({ days: 1 }); if (day.weekday <= 5) left -= 1; }
  return day.endOf('day');
}
const isLate = (order, { now = Date.now(), timeZone } = {}) => OPEN.includes(order.status) && stateOf(order) === 'here' && now > (leavesBy(order, timeZone)?.toMillis() ?? Infinity);
const isQuiet = (order, now = Date.now()) => OPEN.includes(order.status) && stateOf(order) === 'out' && now > msOf(order.delivery.left_at) + ASK_AFTER_MS;

const trackingUrl = ({ carrier, number }) => (number && CARRIERS[carrier]?.page ? `${CARRIERS[carrier].page}${encodeURIComponent(number)}` : null);

// ── What both sides read ─────────────────────────────────────

/** The one line about where it stands; null where the order's own word says it. */
function statusText(order) {
  if (order.status === 'completed') return 'Delivered';
  if (!OPEN.includes(order.status)) return null;
  if (calledOff(order)) return 'Being cancelled';
  return { out: 'Shipped', back: 'Came back to the shop', lost: 'Lost on the way' }[stateOf(order)] || (order.status === 'ready' ? 'Packed' : null);
}

/** The `shipping` key both views share. Once an order is over without having arrived, where it was says nothing. */
function keys(order, items, { now = Date.now(), timeZone } = {}) {
  const d = order.delivery || {};
  const open = OPEN.includes(order.status);
  const state = open || order.status === 'completed' ? stateOf(order) : 'here';
  const sent = state !== 'here' && state !== 'back';
  const by = open && state === 'here' ? leavesBy(order, timeZone) : null;
  return {
    state, leaves_by: by ? by.toUTC().toISO() : null, leaves_by_text: by ? `Leaves by ${by.setLocale('en-US').toFormat('ccc, LLL d')}` : null, is_late: isLate(order, { now, timeZone }),
    shipped_at: sent ? iso(d.left_at) : null, carrier: sent ? d.carrier : null, carrier_name: sent ? CARRIERS[d.carrier]?.name || null : null,
    tracking_number: sent ? d.number || null : null, tracking_url: sent ? trackingUrl(d) : null, said_delivered_at: state === 'out' ? iso(d.said_at) : null,
    back_at: state === 'back' ? iso(d.back_at) : null, why: state === 'back' ? d.why : null, why_text: state === 'back' ? WHY[d.why] || WHY.other : null,
    lost_at: state === 'lost' ? iso(d.lost_at) : null, delivered_at: iso(d.done_at), is_called_off: open && calledOff(order), left_out: steps().leftOut(order, items),
  };
}

/** What the buyer reads on top: one sentence, whether they can say that it came, and whether the address can still be put right. */
function buyerKeys(order, items, businessName, { now = Date.now(), timeZone } = {}) {
  const out = keys(order, items, { now, timeZone });
  const name = businessName || 'the shop';
  const open = OPEN.includes(order.status) && !calledOff(order);
  const ask = order.customer_user_id ? `Message ${name}, or ask for your money back.` : `Ask ${name}, or ask them for your money back.`;
  const fixed = out.state === 'back' && order.delivery.why === 'wrong_address' && order.delivery.last?.step === 'address';
  const line = OPEN.includes(order.status) && calledOff(order) ? `${name} is cancelling this order and giving you your money back.` : !open ? null
    : fixed ? `${name} has your new address. You'll hear when it ships.`
    : out.state === 'back' ? (order.delivery.why === 'wrong_address' ? 'It came back: the address wasn’t right. Check it on your order.' : `${out.why_text}. ${ask}`)
      : out.state === 'lost' ? `${name} says it was lost on the way. ${ask}`
        : out.said_delivered_at ? `${name} says it was delivered. Did it arrive?`
          : isQuiet(order, now) ? `It shipped more than a week ago. Did it arrive? If not: ${ask.charAt(0).toLowerCase()}${ask.slice(1)}`
            : out.is_late ? `${name} should have shipped this by now. ${ask}` : null;
  return { shipping: { ...out, line, can_confirm: open && ['out', 'lost'].includes(out.state),
    can_change_address: (open || order.status === 'placed') && out.state !== 'out' && Boolean(order.address_sealed) } };
}

/** The shop's own; `rev` goes back with every step as `seen`. */
function shopKeys(order, items, { now = Date.now(), timeZone } = {}) {
  const out = keys(order, items, { now, timeZone });
  const d = order.delivery || {};
  const open = OPEN.includes(order.status);
  return { shipping: { ...out, rev: d.rev || 0, trips: d.trips || 0, how: d.how || null,
    has_address: Boolean(order.address_sealed) && out.state !== 'out' && open, address_changed: open && order.status !== 'placed' && d.last?.step === 'address', address_removed_at: iso(order.address_cleared_at),
    // Said, and the buyer hasn't answered: nothing more is the shop's to do.
    waits_for_buyer: Boolean(open && out.said_delivered_at) } };
}

/** What a member of the team may do with it now, in place of a pickup's actions. */
function actions(order, { refund }) {
  if (!OPEN.includes(order.status)) return [];
  const out = stateOf(order) === 'out';
  if (calledOff(order)) return [...(out || stateOf(order) === 'lost' ? ['shipping_back'] : []), ...(refund ? ['cancel'] : [])];
  return [
    ...(order.status === 'accepted' ? ['preparing'] : []), ...(['accepted', 'preparing'].includes(order.status) ? ['ready'] : []),
    ...(out ? ['shipping_number', ...(order.delivery.number && !order.delivery.said_at ? ['shipping_said'] : []), 'shipping_back', 'shipping_lost'] : ['shipping_ship', ...(stateOf(order) === 'lost' ? ['shipping_back'] : [])]),
    ...(refund ? ['delivery_leave_out', 'cancel'] : []),
  ];
}

// ── The steps ────────────────────────────────────────────────

const moved = (message) => fail(409, 'SHIPPING_MOVED_ON', message);
const REFUSED = {
  ORDER_NOT_FOUND: () => fail(404, 'NOT_FOUND', 'Not found'),
  NOT_ALLOWED: () => fail(403, 'not_allowed', "You can't do this for this order."),
  NOT_SHIPPED: () => fail(409, 'NOT_SHIPPED', 'This order isn’t shipped.'),
  ORDER_ALREADY_CLOSED: ({ current_status: now }) => fail(409, 'ORDER_ALREADY_CLOSED', now === 'completed' ? 'This order was delivered already.' : now === 'placed' ? 'Accept this order first.' : 'This order is over.', { details: { current_status: now } }),
  CALLED_OFF: () => fail(409, 'ORDER_ALREADY_CLOSED', 'This order is being cancelled. Don’t ship it.', { details: { current_status: 'cancelled' } }),
  SHIPPING_MOVED_ON: () => moved('Somebody on your team was faster. Look at the order again.'),
  WRONG_STEP: () => moved('That doesn’t fit where this order is now. Look at it again.'),
  NUMBER_NEEDED: () => fail(409, 'NUMBER_NEEDED', 'Add the tracking number first.'),
  LOOK_FIRST: () => fail(409, 'LOOK_FIRST', 'Open the carrier’s page for this parcel first.'),
  NO_ADDRESS: () => fail(409, 'NO_ADDRESS', 'This order has no address any more, so it can’t be shipped.'),
};

async function step(order, name, { seen = null, actorId = null, more = {} }) {
  const { data, error } = await supabaseAdmin.rpc('move_order_shipping', { p_order_id: order.id, p_step: name, p_seen: seen, p_actor: actorId, p_more: more });
  if (error || !data) {
    logger.warn('shippingSteps.step_failed', { orderId: order.id, step: name, code: error?.code });
    throw unavailable();
  }
  if (!data.ok) throw (REFUSED[data.error] || unavailable)(data);
  return { order: data.order, changed: data.changed };
}

/** A tracking number as it is kept: without the spaces and dashes of a label. Null for none. */
function numberFrom(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const number = String(value).replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z0-9]{6,40}$/.test(number)) throw invalid('number', 'A tracking number has 6 to 40 letters and digits. Check it on the label.');
  return number;
}

/** One step, as the team's screen sends it: { step, seen, carrier?, number?, why? }. Answers the order as it stands then. */
async function move(order, body, { actorId }) {
  const name = body?.step;
  if (!isShipped(order)) throw REFUSED.NOT_SHIPPED();
  if (!STEPS.includes(name)) throw invalid('step', 'Choose the next step.');
  const seen = Number(body.seen);
  if (!Number.isSafeInteger(seen) || seen < 0) throw invalid('seen', 'Open the order again.');
  let more = {};
  if (name === 'ship' || name === 'number') {
    if (!Object.hasOwn(CARRIERS, body.carrier)) throw invalid('carrier', 'Choose who carries it.');
    const number = numberFrom(body.number);
    if (!number && name === 'number') throw invalid('number', 'Enter the tracking number.');
    more = { carrier: body.carrier, ...(number ? { number } : {}) };
  }
  if (name === 'back') {
    if (!Object.hasOwn(WHY, body.why ?? '')) throw invalid('why', 'Say what happened.');
    more = { why: body.why };
  }
  const done = await step(order, name, { seen, actorId, more });
  await steps().tell(done.order);
  return done.order;
}

/**
 * It is there. `how`: 'buyer' (`actorId` is who ordered it), 'guest' (the route has proven this order's own email now) or 'staff' (`actorId` read it on
 * the carrier's page, which the same person has opened here since it was shipped). Its payout waits 48 hours from here. Any number of times, once.
 */
async function arrived(order, { how, actorId = null }) {
  if (!isShipped(order)) throw REFUSED.NOT_SHIPPED();
  if (how === 'staff' && order.status !== 'completed' && order.delivery?.number && !(await hasLooked(order, actorId))) throw REFUSED.LOOK_FIRST();
  const done = await step(order, 'arrived', { actorId, more: { how } });
  await require('./orderPayments').letPayoutRun(done.order);
  if (done.changed) require('./orders').countVisitAgain(done.order);
  await steps().tell(done.order);
  return done.order;
}

// ── Pantopus's staff ─────────────────────────────────────────

/** Parcels nobody confirmed: the shop says they were delivered, they left seven days ago, or they are lost. Without who ordered, where to, or the number. */
async function waiting({ now = Date.now(), limit = 200 } = {}) {
  const quiet = new Date(now - ASK_AFTER_MS).toISOString();
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('id, business_user_id, order_number, status, delivery, total_cents').eq('fulfillment_mode', MODE).in('status', OPEN)
    .or(`delivery->>said_at.not.is.null,and(delivery->>state.eq.out,delivery->>left_at.lt."${quiet}"),delivery->>state.eq.lost`).order('updated_at').limit(limit);
  if (error) throw new Error(error.message);
  return data.map((order) => ({ id: order.id, business_id: order.business_user_id, order_number: order.order_number, total_cents: order.total_cents, state: stateOf(order),
    carrier_name: CARRIERS[order.delivery.carrier]?.name || null, has_number: Boolean(order.delivery.number), shipped_at: iso(order.delivery.left_at), said_delivered_at: iso(order.delivery.said_at), lost_at: iso(order.delivery.lost_at) }));
}

/** Whether this person opened the carrier's page for this parcel (trackingFor) after it was last shipped. */
async function hasLooked(order, userId) {
  const { data, error } = await supabaseAdmin.from('BusinessAuditLog').select('id').eq('business_user_id', order.business_user_id).eq('actor_user_id', userId)
    .eq('action', 'order.tracking_shown').eq('target_id', order.id).gte('created_at', iso(order.delivery?.left_at) || iso(Date.now())).limit(1);
  if (error) throw unavailable();
  return data.length > 0;
}

/** The carrier's page for one of them. That somebody looked is noted first; without the note nothing is shown. */
async function trackingFor(order, { userId }) {
  if (!isShipped(order) || !OPEN.includes(order.status)) throw REFUSED.NOT_SHIPPED();
  const { error } = await supabaseAdmin.from('BusinessAuditLog').insert({ business_user_id: order.business_user_id, actor_user_id: userId, action: 'order.tracking_shown', target_type: 'BusinessOrder', target_id: order.id, metadata: { as: 'staff' } });
  if (error) throw unavailable();
  const d = order.delivery || {};
  return { carrier_name: CARRIERS[d.carrier]?.name || null, tracking_number: d.number || null, tracking_url: trackingUrl(d) };
}

// ── The clock ────────────────────────────────────────────────

/** Orders that should have left, and parcels without a word for seven days: { late, quiet }, each with its day, for notices that go once. */
async function due(each, { now = Date.now(), late, quiet }) {
  const from = () => supabaseAdmin.from('BusinessOrder').select('*').eq('fulfillment_mode', MODE).not('fulfillment_terms', 'is', null).in('status', OPEN);
  const zones = new Map();
  await each(() => from().lt('accepted_at', new Date(now - DAY_MS).toISOString()), async (order) => {
    if (calledOff(order)) return;
    if (!zones.has(order.location_id)) zones.set(order.location_id, (await views().pickupZones([order])).get(order.location_id) || null);
    const timeZone = zones.get(order.location_id);
    if (isLate(order, { now, timeZone })) await late(order, Math.floor((now - leavesBy(order, timeZone).toMillis()) / DAY_MS));
    else if (isQuiet(order, now)) await quiet(order);
  });
}

module.exports = { MODE, CARRIERS, WHY, OPEN, isShipped, stateOf, isLate, isQuiet, leavesBy, statusText, buyerKeys, shopKeys, actions, move, arrived, waiting, trackingFor, due, numberFrom, trackingUrl };
