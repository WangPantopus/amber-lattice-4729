'use strict';

/**
 * From "accepted" to the door: a shop brings an order itself (M18). Nothing can place such an order yet.
 *
 *  - The order's `status` stays accepted, preparing, ready until it is delivered; `delivery` on the order says the rest: on its way, came
 *    back, delivered, by whom and when. Every step is the database's (move_order_delivery), one at a time, under the order's lock.
 *  - Only the shop's word says "delivered": no clock, no place, no notice. Nobody signs for somebody who wasn't there; "left at the door"
 *    is said as that.
 *  - What goes wrong has one way out each. It comes back: bring it again, the customer collects it, or it is called off and everything goes
 *    back. Something is missing: it is left out and its money goes back; nothing else is put in its place. A wrong address: the customer puts
 *    it right on the order while it isn't on its way. None of it takes a second payment, and the fee stays what it was.
 *  - The address is never here (orderAddress.js): not in a step, a notice, a log line or an answer of this file.
 *  - Its money is paid out 48 hours after it was delivered, no sooner (orderPayments.payoutTime). One that never arrives isn't paid out.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('../businessMoney/shared');
const tender = require('./orderTender');

const views = () => require('./orderViews');
const events = () => require('./orderEvents');

const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN = ['accepted', 'preparing', 'ready'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WHY = {
  nobody_there: 'Nobody was there', wrong_address: 'The address wasn’t right', not_taken: 'It wasn’t taken', not_left: 'It hasn’t left yet', other: 'It couldn’t be delivered',
};
const HOW = { handed: 'Handed over', at_door: 'Left at the door', collected: 'Collected at the shop' };
const STEPS = ['leave', 'hand_on', 'back', 'done'];

const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, code, ...extra });
const invalid = (field, message) => fail(400, 'VALIDATION', message, { field });
const unavailable = () => fail(503, 'UNAVAILABLE', "We couldn't save that. Please try again.");
const iso = (at) => views().iso(at);

/** An order the shop brings or sends, placed with what that costs. A delivery from before orders carried that is as it always was. */
const isSent = (order) => Boolean(order?.fulfillment_terms) && ['local_delivery', 'shipping'].includes(order.fulfillment_mode);
/** One the shop brings itself: the steps here are for it alone. */
const isBrought = (order) => isSent(order) && order.fulfillment_mode === 'local_delivery';
const stateOf = (order) => order.delivery?.state || 'here';
const isOut = (order) => isBrought(order) && OPEN.includes(order.status) && stateOf(order) === 'out';

/** Until when it was promised (ms): the end of the time it was ordered for, else a day after the shop accepted it. Null before that. */
function dueMs(order) {
  if (!order.accepted_at) return null;
  return order.pickup_window_end_at ? Date.parse(order.pickup_window_end_at) : Date.parse(order.accepted_at) + DAY_MS;
}
const isLate = (order, now = Date.now()) => isBrought(order) && OPEN.includes(order.status) && now > dueMs(order);

// ── What both sides read ─────────────────────────────────────

/** The one line about where a delivery stands. `null` where the order's own word says it (accepted, being prepared). */
function statusText(order) {
  if (!isBrought(order)) return null;
  if (order.status === 'completed') return order.delivery?.how === 'collected' ? 'Collected' : 'Delivered';
  if (!OPEN.includes(order.status)) return null;
  const state = stateOf(order);
  if (state === 'out') return 'On its way';
  if (state === 'back') return 'Not delivered yet';
  return order.status === 'ready' ? 'Packed' : null;
}

/** What was left out of it: [{ name, quantity, cents, text }], by the order's own lines. */
function leftOut(order, items) {
  const nameOf = new Map((items || []).map((item) => [item.id, item.name_snapshot]));
  return (order.delivery?.left_out || []).map((one) => ({ line_id: one.line, name: nameOf.get(one.line) || 'An item', quantity: one.quantity, cents: one.cents, text: `${shared.money(one.cents)} back` }));
}

/** The `delivery` key both views share, or nothing for every other order. */
function keys(order, items, { now = Date.now() } = {}) {
  if (!isBrought(order)) return {};
  const d = order.delivery || {};
  const state = stateOf(order);
  return { delivery: {
    state, left_at: iso(d.left_at), back_at: state === 'back' ? iso(d.back_at) : null,
    why: state === 'back' ? d.why : null, why_text: state === 'back' ? WHY[d.why] || WHY.other : null,
    how: d.how || null, how_text: HOW[d.how] || null, delivered_at: iso(d.done_at),
    is_late: isLate(order, now), left_out: leftOut(order, items),
  } };
}

/** What the buyer reads on top: one sentence, and whether the address can still be put right. */
function buyerKeys(order, items, businessName, { now = Date.now() } = {}) {
  const out = keys(order, items, { now });
  if (!out.delivery) return {};
  const name = businessName || 'the shop';
  const { state } = out.delivery;
  const open = OPEN.includes(order.status);
  const line = !open ? null
    : state === 'back' ? { nobody_there: `Nobody was there. Message ${name} about another time.`, wrong_address: `${name} couldn't find the address. Check it below.` }[order.delivery.why] || `${name} couldn't bring it. Message them about another time.`
      : out.delivery.is_late ? `This is later than planned. Message ${name}, or ask for your money back.` : null;
  return { delivery: { ...out.delivery, line, can_change_address: open && state !== 'out' && Boolean(order.address_sealed) } };
}

/** The shop's own: who has it, and `rev`, which every step sends back as `seen`. `people`: user id → first name. */
function shopKeys(order, items, { people = new Map(), now = Date.now() } = {}) {
  const out = keys(order, items, { now });
  if (!out.delivery) return {};
  const d = order.delivery || {};
  return { delivery: { ...out.delivery, rev: d.rev || 0, trips: d.trips || 0,
    by: d.by ? { id: d.by, first_name: people.get(String(d.by)) || 'Somebody on your team' } : null,
    has_address: Boolean(order.address_sealed), address_removed_at: iso(order.address_cleared_at) } };
}

/** What a member of the team may do with a delivery now, in place of a pickup's actions. */
function actions(order, { refund }) {
  if (!OPEN.includes(order.status)) return [];
  const out = isOut(order);
  return [
    ...(order.status === 'accepted' ? ['preparing'] : []), ...(['accepted', 'preparing'].includes(order.status) ? ['ready'] : []),
    ...(out ? ['delivery_done', 'delivery_back', 'delivery_hand_on'] : ['delivery_leave', 'delivery_collected']),
    ...(refund ? ['delivery_leave_out', 'cancel'] : []),
  ];
}

// ── The steps ────────────────────────────────────────────────

const REFUSED = {
  ORDER_NOT_FOUND: () => fail(404, 'NOT_FOUND', 'Not found'),
  NOT_ALLOWED: () => fail(403, 'not_allowed', "You can't do this for this shop any more."),
  NOT_A_DELIVERY: () => fail(409, 'NOT_A_DELIVERY', 'This order is picked up, not delivered.'),
  PERSON_NOT_ALLOWED: () => fail(422, 'VALIDATION', "They can't run this shop's orders, so they can't bring it. Choose somebody else.", { field: 'by' }),
  ORDER_ALREADY_CLOSED: ({ current_status: now }) => fail(409, 'ORDER_ALREADY_CLOSED', now === 'cancelled' ? 'This order was called off. Please bring it back to the shop.' : now === 'completed' ? 'This order was already delivered.' : 'This order is over.', { details: { current_status: now } }),
  DELIVERY_MOVED_ON: () => fail(409, 'DELIVERY_MOVED_ON', 'Somebody on your team was faster. Look at the order again.'),
  WRONG_STEP: () => fail(409, 'DELIVERY_MOVED_ON', 'That doesn’t fit where this order is now. Look at it again.'),
};

async function step(order, name, { seen, actorId, more = {} }) {
  const { data, error } = await supabaseAdmin.rpc('move_order_delivery', { p_order_id: order.id, p_step: name, p_seen: seen, p_actor: actorId, p_more: more });
  if (error || !data) {
    logger.warn('orderDelivery.step_failed', { orderId: order.id, step: name, code: error?.code });
    throw unavailable();
  }
  if (!data.ok) throw (REFUSED[data.error] || unavailable)(data);
  return { order: data.order, changed: data.changed };
}

/** One step of a delivery, as the team's screen sends it: { step, seen, by?, why?, how? }. Answers the order as it stands then. */
async function move(order, body, { actorId }) {
  const name = body?.step;
  if (!isBrought(order)) throw REFUSED.NOT_A_DELIVERY();
  if (!STEPS.includes(name)) throw invalid('step', 'Choose the next step.');
  const seen = Number(body.seen);
  if (!Number.isSafeInteger(seen) || seen < 0) throw invalid('seen', 'Open the order again.');
  const by = body.by === undefined || body.by === null ? null : String(body.by);
  if (by !== null && !UUID.test(by)) throw invalid('by', 'Choose who brings it.');
  if (name === 'hand_on' && !by) throw invalid('by', 'Choose who takes it from here.');
  if (name === 'back' && !WHY[body.why]) throw invalid('why', 'Say what happened.');
  if (name === 'done' && !HOW[body.how]) throw invalid('how', 'Say how it was delivered.');
  const more = { ...(by && ['leave', 'hand_on'].includes(name) ? { by } : {}), ...(name === 'back' ? { why: body.why } : {}), ...(name === 'done' ? { how: body.how } : {}) };
  const done = await step(order, name, { seen, actorId, more });
  if (done.changed) {
    if (name === 'done') await require('./orderPayments').letPayoutRun(done.order);
    await events().deliveryStep(done.order, name, { before: order, actorId }).catch((err) => logger.warn('orderDelivery.events_skipped', { orderId: order.id, error: err.message }));
  }
  return done.order;
}

/** Who on the team can bring an order: [{ id, first_name }]. */
async function people(businessUserId) {
  const { getTeamMembersWithPermissions } = require('../../utils/businessPermissions');
  const ids = [...new Set((await getTeamMembersWithPermissions(businessUserId, ['orders.manage'])).map(String))];
  const names = await shared.personNames(ids);
  return ids.map((id) => ({ id, first_name: names.get(id)?.first || 'Somebody on your team' })).sort((a, b) => a.first_name.localeCompare(b.first_name));
}

/** The first names of whoever has these orders now, by user id. */
async function carriersOf(orders) {
  const ids = [...new Set(orders.map((order) => order.delivery?.by).filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const names = await shared.personNames(ids).catch(() => new Map());
  return new Map(ids.map((id) => [id, names.get(id)?.first]).filter(([, name]) => name));
}

// ── Something isn't in it ────────────────────────────────────

/**
 * What goes back for lines that aren't in it: [{ line, quantity, cents }]. A line's part of the goods after the discount, of their tax, and of
 * its own charge, each shared out once over the whole order, so that all lines together are the order to the cent and two halves of a line are
 * the line. The fee stays: the rest is still brought.
 */
function priceOf(order, items, asked) {
  const lines = [...items].sort((a, b) => (a.id < b.id ? -1 : 1));
  const terms = order.tax_terms || {};
  const taxOf = (key, all) => (Number.isSafeInteger(terms[key]) ? terms[key] : all);
  const goods = tender.shareOut(order.subtotal_cents - (order.discount_cents || 0), lines.map((line) => line.line_total_cents));
  const tax = tender.shareOut(taxOf('goods_tax_cents', order.tax_cents || 0), goods);
  const charges = lines.map((line) => line.fulfillment_charge_cents || 0);
  const chargeTax = tender.shareOut(taxOf('item_charges_tax_cents', 0), charges);
  const gone = new Map();
  for (const one of order.delivery?.left_out || []) gone.set(one.line, (gone.get(one.line) || 0) + one.quantity);
  const out = asked.map(({ id, quantity }) => {
    const i = lines.findIndex((line) => line.id === id);
    if (i < 0) throw invalid('items', "That isn't on this order.");
    const before = gone.get(id) || 0;
    const all = lines[i].quantity;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || before + quantity > all) throw invalid('items', `There ${all - before === 1 ? 'is' : 'are'} only ${all - before} left of ${lines[i].name_snapshot}.`);
    gone.set(id, before + quantity);
    const upTo = (n) => [goods[i], tax[i], charges[i], chargeTax[i]].reduce((sum, cents) => sum + Math.round((cents * n) / all), 0);
    return { line: id, quantity, cents: upTo(before + quantity) - upTo(before) };
  });
  return { items: out, nothingLeft: lines.every((line) => (gone.get(line.id) || 0) >= line.quantity) };
}

/**
 * Something of this order isn't there: its money goes back, then it stands on the order. `body`: { items: [{ id, quantity }], client_request_id }.
 * The same request again finishes the same refund. Answers { order, refund }.
 */
async function leaveOut(order, body, { actorId, giftCards = false }) {
  if (!isBrought(order)) throw REFUSED.NOT_A_DELIVERY();
  const request = String(body?.client_request_id || '').toLowerCase();
  if (!UUID.test(request)) throw invalid('client_request_id', 'This could not be started. Reload and try again.');
  const asked = Array.isArray(body.items) ? body.items.slice(0, 50).map((one) => ({ id: String(one?.id || ''), quantity: Number(one?.quantity) })) : [];
  if (!asked.length || new Set(asked.map((one) => one.id)).size !== asked.length) throw invalid('items', 'Choose what isn’t in it.');
  if ((order.delivery?.left_out || []).some((one) => one.request === request)) return { order, refund: null };
  if (!OPEN.includes(order.status)) throw REFUSED.ORDER_ALREADY_CLOSED({ current_status: order.status });
  const items = (await views().itemsOf([order.id])).get(order.id) || [];
  const { items: priced, nothingLeft } = priceOf(order, items, asked);
  if (nothingLeft) throw fail(409, 'NOTHING_LEFT', 'Then nothing is left to bring. Call the order off instead: everything goes back, the delivery fee too.');
  const cents = priced.reduce((sum, one) => sum + one.cents, 0);
  // What has gone back so far, so that two people who leave out the same thing at once don't give its money back twice.
  const [payment, back] = await Promise.all([order.payment_id ? require('./orderPayments').readPayment(order.payment_id) : null, tender.refundedOf([order])]);
  const names = priced.map((one) => items.find((item) => item.id === one.line).name_snapshot);
  // Free (a reward covered it all): there is nothing to give back, and it still stands on the order.
  const done = cents > 0 ? await require('./orders').refund(order, { amountCents: cents, reason: 'other', note: `Not in it: ${names.join(', ')}`.slice(0, 180), clientRequestId: request, actorId, giftCards,
    expectedRefundedCents: (payment?.refunded_amount || 0) + (back.get(order.id) || 0) }) : null;
  const kept = await step(order, 'left_out', { seen: null, actorId, more: { request, items: priced } });
  await events().helpChanged(kept.order).catch(() => null);
  return { order: kept.order, refund: done?.refund || null };
}

// ── The address, put right by the customer ───────────────────

/** The customer puts the address right while the order isn't on its way. The same ZIP code only: another one can change the tax and the way. */
async function changeAddress(order, body) {
  if (!isBrought(order) || !OPEN.includes(order.status)) throw fail(409, 'ORDER_MOVED_ON', "This order's address can't be changed any more.");
  if (isOut(order)) throw fail(409, 'ON_ITS_WAY', 'It is on its way, so the address can’t be changed now. Message the shop.');
  await require('./orderAddress').correct(order, body);
  await events().addressChanged(order).catch((err) => logger.warn('orderDelivery.events_skipped', { orderId: order.id, error: err.message }));
}

// Which late orders this process has told the team of, and on which day of being late: not worked out again every minute.
const lateTold = new Set();

// ── The clock ────────────────────────────────────────────────

/**
 * Deliveries that should be there by now: the team hears it once a day, and nobody else is told and nothing is closed. And the payout of one that
 * was delivered while its payment couldn't be written. Answers how many the team heard of.
 */
async function sweep({ now = Date.now(), limit = 200 } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('*').eq('fulfillment_mode', 'local_delivery').not('fulfillment_terms', 'is', null)
    .in('status', OPEN).or(`pickup_window_end_at.lt."${new Date(now).toISOString()}",and(pickup_window_end_at.is.null,accepted_at.lt."${new Date(now - DAY_MS).toISOString()}")`)
    .order('accepted_at').limit(limit);
  if (error) throw new Error(error.message);
  if (lateTold.size > 20000) lateTold.clear();
  let told = 0;
  for (const order of data || []) {
    // Counted from when it was due, and in the notice's own key, so nobody hears twice in a day, also from two servers.
    const day = Math.floor((now - dueMs(order)) / DAY_MS);
    if (lateTold.has(`${order.id}:${day}`)) continue;
    try {
      // eslint-disable-next-line no-await-in-loop -- few
      await events().deliveryLate(order, day);
      lateTold.add(`${order.id}:${day}`);
      told += 1;
    } catch (err) {
      logger.warn('orderDelivery.late_not_told', { orderId: order.id, error: err.message });
    }
  }
  await require('./orderPayments').sweepDeliveredPayouts({ now });
  return told;
}

module.exports = { OPEN, WHY, HOW, isSent, isBrought, isOut, isLate, dueMs, stateOf, statusText, buyerKeys, shopKeys, actions, move, people, carriersOf, priceOf, leaveOut, changeAddress, sweep };
