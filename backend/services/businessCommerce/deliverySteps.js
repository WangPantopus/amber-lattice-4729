'use strict';

/**
 * From "accepted" to the door: a shop brings an order itself (M18). Nothing can place such an order yet.
 *
 *  - The order's `status` stays accepted, preparing, ready until it is delivered; `delivery` on the order says the rest: on its way, came
 *    back, delivered, by whom and when. Every step is the database's (move_order_delivery), one at a time, under the order's lock.
 *  - Only the shop's word says "delivered": no clock, no place, no notice. Nobody signs for somebody who wasn't there; "left at the door"
 *    is said as that.
 *  - What goes wrong has one way out each. It comes back: bring it again, the customer collects it, or it is called off and everything goes
 *    back. Something is missing: it stands on the order as left out, then its money goes back; nothing else is put in its place. A wrong
 *    address: the customer puts it right on the order while it isn't on its way. None of it takes a second payment, and the fee stays.
 *  - Called off: from that moment it neither leaves nor counts as delivered, and whoever has it hears so before its money goes back.
 *  - The address is never here (orderAddress.js): not in a step, a notice, a log line or an answer of this file.
 *  - Its money is paid out 48 hours after it was delivered, no sooner (orderPayments.payoutTime). One that never arrives isn't paid out.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('../businessMoney/shared');
const tender = require('./orderTender');

const views = () => require('./orderViews');
const events = () => require('./orderEvents');
const msOf = (at) => require('./pickupSlots').msOf(at);
const proof = () => require('./deliveryProof');
const seal = () => require('./deliverySeal');
const shipped = () => require('./shippingSteps');

const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN = ['accepted', 'preparing', 'ready'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WHY = {
  nobody_there: 'Nobody was there', wrong_address: 'The address wasn’t right', not_taken: 'It wasn’t taken', not_left: 'It hasn’t left yet', other: 'It couldn’t be delivered',
};
const HOW = { handed: 'Handed over', at_door: 'Left at the door', collected: 'Collected at the shop' };
const STEPS = ['leave', 'hand_on', 'back', 'done'];

// Refusals that say nothing about this refund: another one is on its way, or somebody was faster. It is asked again.
const ASK_AGAIN = new Set(['refund_in_progress', 'REFUND_STATE_CHANGED', 'request_reused', 'payment_changed']);

const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, code, ...extra });
const invalid = (field, message) => fail(400, 'VALIDATION', message, { field });
const unavailable = () => fail(503, 'UNAVAILABLE', "We couldn't save that. Please try again.");
const iso = (at) => views().iso(at);

const WAYS = ['local_delivery', 'shipping'];
/** An order the shop brings or sends, placed with what that costs. A delivery from before orders carried that is as it always was. */
const isSent = (order) => Boolean(order?.fulfillment_terms) && WAYS.includes(order.fulfillment_mode);
/** One the shop brings itself. The steps of one that it ships are shippingSteps.js's; what was left out, calling off and the address are here for both. */
const isBrought = (order) => isSent(order) && order.fulfillment_mode === 'local_delivery';
const stateOf = (order) => order.delivery?.state || 'here';
const isOut = (order) => isBrought(order) && OPEN.includes(order.status) && stateOf(order) === 'out';

/** Until when it was promised (ms): the end of the time it was ordered for, else a day after the shop accepted it. Null before that. */
function dueMs(order) {
  if (!order.accepted_at) return null;
  return order.pickup_window_end_at ? msOf(order.pickup_window_end_at) : msOf(order.accepted_at) + DAY_MS;
}
const isLate = (order, now = Date.now()) => isBrought(order) && OPEN.includes(order.status) && now > dueMs(order);

// ── What both sides read ─────────────────────────────────────

/** Whether it is being called off at this moment: its money is being given back, or somebody has yet to see that it couldn't go. */
const isCalledOff = (order) => Boolean(order.delivery?.called_off_at);

/** Whether the customer changed where it goes, and nobody has left with it since. */
const isAddressNew = (order) => order.status !== 'placed' && order.delivery?.last?.step === 'address';

/** The one line about where a delivery stands. `null` where the order's own word says it (accepted, being prepared). */
function statusText(order) {
  if (shipped().isShipped(order)) return shipped().statusText(order);
  if (!isBrought(order)) return null;
  if (order.status === 'completed') return order.delivery?.how === 'collected' ? 'Collected' : 'Delivered';
  if (!OPEN.includes(order.status)) return null;
  if (isCalledOff(order)) return 'Being cancelled';
  const state = stateOf(order);
  if (state === 'out') return 'On its way';
  if (state === 'back') return 'Not delivered yet';
  return order.status === 'ready' ? 'Packed' : null;
}

const MONEY = {
  back: (one) => `${shared.money(one.cents)} back`, due: (one) => `${shared.money(one.cents)} is being given back`,
  part: (one) => `${shared.money(one.given)} of ${shared.money(one.cents)} back. Pantopus can help with the rest.`, none: () => 'Its money hasn’t gone back. Pantopus can help.',
};

/** What was left out of it: [{ items: [{ line_id, name, quantity }], cents, money, text }], one for each time somebody left something out. */
function leftOut(order, items) {
  const nameOf = new Map((items || []).map((item) => [item.id, item.name_snapshot]));
  return (order.delivery?.left_out || []).map((one) => ({
    items: one.items.map((item) => ({ line_id: item.line, name: nameOf.get(item.line) || 'An item', quantity: item.quantity })),
    cents: one.cents, money: one.money, text: one.cents > 0 ? MONEY[one.money](one) : null,
  }));
}

/** The `delivery` key both views share, or nothing for every other order. Once an order is over without being delivered, where it was says nothing. */
function keys(order, items, { now = Date.now() } = {}) {
  if (!isBrought(order)) return {};
  const d = order.delivery || {};
  const open = OPEN.includes(order.status);
  const state = open || order.status === 'completed' ? stateOf(order) : 'here';
  return { delivery: {
    state, left_at: state === 'here' ? null : iso(d.left_at), back_at: state === 'back' ? iso(d.back_at) : null,
    why: state === 'back' ? d.why : null, why_text: state === 'back' ? WHY[d.why] || WHY.other : null,
    how: d.how || null, how_text: HOW[d.how] || null, delivered_at: iso(d.done_at),
    is_late: isLate(order, now), is_called_off: open && isCalledOff(order), left_out: leftOut(order, items),
  } };
}

/** What the buyer reads on top: one sentence, and whether the address can still be put right. Asking for the money back here needs an account. */
function buyerKeys(order, items, businessName, { now = Date.now(), timeZone = null } = {}) {
  if (shipped().isShipped(order)) return shipped().buyerKeys(order, items, businessName, { now, timeZone });
  const out = keys(order, items, { now });
  if (!out.delivery) return {};
  const name = businessName || 'the shop';
  const { state } = out.delivery;
  const open = OPEN.includes(order.status) && !isCalledOff(order);
  const ask = order.customer_user_id ? `Message ${name} about another time, or ask for your money back.` : `Ask ${name} about another time, or for your money back.`;
  // Put right since it came back: nothing is wrong with it any more, as far as anybody knows.
  const fixed = state === 'back' && order.delivery.why === 'wrong_address' && isAddressNew(order);
  const line = OPEN.includes(order.status) && isCalledOff(order) ? `${name} is cancelling this order and giving you your money back.` : !open ? null
    : fixed ? `${name} has your new address. You'll hear when it leaves.`
    : state === 'back' ? { nobody_there: `Nobody was there. ${ask}`, wrong_address: `${name} couldn't find the address. Check it on your order.` }[order.delivery.why] || `${name} couldn't deliver it. ${ask}`
      : out.delivery.is_late ? `${order.pickup_window_end_at ? 'This is later than planned.' : `${name} accepted this more than a day ago and hasn't delivered it yet.`} ${ask}` : null;
  // Shown once it is delivered: until then it may still be another photo.
  return { delivery: { ...out.delivery, line, proof: order.status === 'completed' ? proof().outline(order) : null,
    seal: order.status === 'completed' ? seal().forBuyerOutline(order) : null, can_change_address: (open || order.status === 'placed') && state !== 'out' && Boolean(order.address_sealed) } };
}

/** The shop's own: who has it, and `rev`, which every step sends back as `seen`. `people`: user id → first name; `seals`: whether the shop seals every delivery. */
function shopKeys(order, items, { people = new Map(), now = Date.now(), seals = false, timeZone = null } = {}) {
  if (shipped().isShipped(order)) return shipped().shopKeys(order, items, { now, timeZone });
  const out = keys(order, items, { now });
  if (!out.delivery) return {};
  const d = order.delivery || {};
  return { delivery: { ...out.delivery, rev: d.rev || 0, trips: d.trips || 0, proof: proof().outline(order), seal: seal().outline(order),
    needs_seal: seals && OPEN.includes(order.status) && !isCalledOff(order) && !isOut(order) && !seal().stands(order),
    by: d.by ? { id: d.by, first_name: people.get(String(d.by)) || 'Somebody on your team' } : null,
    has_address: Boolean(order.address_sealed), address_changed: OPEN.includes(order.status) && isAddressNew(order),
    to_bring_back: order.status === 'cancelled' && stateOf(order) === 'out', address_removed_at: iso(order.address_cleared_at) } };
}

/** What a member of the team may do with a delivery now, in place of a pickup's actions. */
function actions(order, { refund }) {
  if (shipped().isShipped(order)) return shipped().actions(order, { refund });
  if (!OPEN.includes(order.status)) return [];
  const out = isOut(order);
  // Its money is going back: it only comes back to the shop. The same call-off again finishes one that got stuck.
  if (isCalledOff(order)) return [...(out ? ['delivery_back'] : []), ...(refund ? ['cancel'] : [])];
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
  NOT_A_DELIVERY: () => fail(409, 'NOT_A_DELIVERY', 'The shop doesn’t bring this order itself.'),
  PERSON_NOT_ALLOWED: () => fail(422, 'VALIDATION', "They can't run this shop's orders, so they can't bring it. Choose somebody else.", { field: 'by' }),
  ORDER_ALREADY_CLOSED: ({ current_status: now, order }) => fail(409, 'ORDER_ALREADY_CLOSED', now === 'cancelled' ? `This order was cancelled.${order?.delivery?.state === 'out' ? ' Please bring it back to the shop.' : ''}` : now === 'completed' ? 'This order was already delivered.' : 'This order is over.', { details: { current_status: now } }),
  DELIVERY_MOVED_ON: () => fail(409, 'DELIVERY_MOVED_ON', 'Somebody on your team was faster. Look at the order again.'),
  CALLED_OFF: ({ order }) => fail(409, 'ORDER_ALREADY_CLOSED', `This order is being cancelled.${order?.delivery?.state === 'out' ? ' Please bring it back to the shop.' : ''}`, { details: { current_status: 'cancelled' } }),
  NOT_IN_IT: () => fail(409, 'DELIVERY_MOVED_ON', 'Somebody on your team left something out at the same moment. Look at the order again.'),
  WRONG_STEP: () => fail(409, 'DELIVERY_MOVED_ON', 'That doesn’t fit where this order is now. Look at it again.'),
};

async function step(order, name, { seen = null, actorId = null, more = {} }) {
  const { data, error } = await supabaseAdmin.rpc('move_order_delivery', { p_order_id: order.id, p_step: name, p_seen: seen, p_actor: actorId, p_more: more });
  if (error || !data) {
    logger.warn('deliverySteps.step_failed', { orderId: order.id, step: name, code: error?.code });
    throw unavailable();
  }
  if (!data.ok) throw (REFUSED[data.error] || unavailable)(data);
  return { order: data.order, changed: data.changed };
}

/** Tells people about the step an order has just taken: whoever asks first for this step, and nobody a second time. Never throws. */
async function tell(order) {
  try {
    const claimed = await step(order, 'told', { seen: order.delivery.rev });
    if (claimed.changed) await events().deliveryStep(claimed.order);
  } catch (err) {
    logger.warn('deliverySteps.events_skipped', { orderId: order.id, error: err.message });
  }
}

/** One step of a delivery, as the team's screen sends it: { step, seen, by?, why?, how?, seal? }. Answers the order as it stands then. */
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
  if (name === 'done' && body.how === 'at_door' && OPEN.includes(order.status) && !proof().isKept(order)) throw fail(409, 'PHOTO_NEEDED', 'Take a photo of it at the door first.');
  if (name === 'leave' && OPEN.includes(order.status) && !isOut(order)) await seal().mayLeave(order);
  if (name === 'done' && ['handed', 'at_door'].includes(body.how) && isOut(order)) await seal().say(order, body.seal, seen);
  const more = { ...(by && ['leave', 'hand_on'].includes(name) ? { by } : {}), ...(name === 'back' ? { why: body.why } : {}), ...(name === 'done' ? { how: body.how } : {}) };
  const done = await step(order, name, { seen, actorId, more });
  if (name === 'done') {
    await require('./orderPayments').letPayoutRun(done.order);
    if (done.changed) require('./orders').countVisitAgain(done.order);
  }
  await tell(done.order);
  return done.order;
}

/** What could still go back of an order, in cents: { card, gift, all, parts }; `parts` is the most that parts of it can come to: a tip goes back only with everything. */
async function moneyLeft(order) {
  const payments = require('./orderPayments');
  const [payment, back, voided] = await Promise.all([order.payment_id ? payments.readPayment(order.payment_id) : null, tender.refundedOf([order]), tender.cardVoided(order)]);
  const card = payment && payments.wasTaken(payment.payment_status) ? payment.amount_total - (payment.refunded_amount || 0) : 0;
  const gift = voided ? 0 : (order.gift_card_applied_cents || 0) - (back.get(order.id) || 0);
  const tip = card > 0 ? payment.tip_cents || 0 : 0;
  // Exactly all of it would be a refund of the whole order.
  return { payment, given: (payment?.refunded_amount || 0) + (back.get(order.id) || 0), card, gift, all: card + gift, parts: card + gift - (tip || 1) };
}

/** Marks that a delivery is being called off, or that it isn't after all. Whoever has it with them hears so at once. */
async function callOff(order, { actorId = null, on }) {
  const done = await step(order, 'call_off', { actorId, more: { on } });
  if (done.changed) await tell(done.order);
  return done.order;
}

/** Whether a refund that was asked for with this id is there already: then it is only finished, whatever has gone back since. */
async function isKnownRefund(order, payment, request) {
  const [card, gift] = await Promise.all([
    payment ? supabaseAdmin.from('PaymentRefundRequest').select('id').eq('id', require('../businessMoney/refunds').requestIdFor(payment.id, request)).limit(1) : { data: [] },
    order.gift_card_id ? supabaseAdmin.from('BusinessGiftCardLedger').select('id').eq('order_id', order.id).eq('entry_kind', 'refund_credit').like('idempotency_key', `refund:${order.id}:${request}%`).limit(1) : { data: [] },
  ]);
  if (card.error || gift.error) throw unavailable();
  return card.data.length > 0 || gift.data.length > 0;
}

/**
 * Whether this new refund takes all that is left of an order that is still to be brought, and so ends it. Not one that will be refused anyway:
 * a mistyped amount, an old screen or a disputed payment calls nobody back.
 */
async function endsIt(order, { amountCents = null, expectedRefundedCents = null, clientRequestId }) {
  if (!isSent(order) || !OPEN.includes(order.status) || (amountCents !== null && !Number.isSafeInteger(amountCents))) return false;
  const left = await moneyLeft(order);
  if (left.all <= 0 || (amountCents !== null && amountCents !== left.all) || (expectedRefundedCents !== null && expectedRefundedCents !== left.given)) return false;
  if (left.card > 0 && !require('../businessMoney/refunds').refundableOf(left.payment).can_refund) return false;
  return !(await isKnownRefund(order, left.payment, String(clientRequestId).toLowerCase()));
}

/**
 * All of a delivery's money is about to go back (`refund` asks for it): first it stops leaving and counting as delivered, and whoever has it hears
 * so. A refund that is refused takes that back; one that is only slow doesn't (settleCalledOff).
 */
async function whileCalledOff(order, actorId, refund) {
  if (!isSent(order) || !OPEN.includes(order.status)) return refund();
  await callOff(order, { actorId, on: true });
  try {
    return await refund();
  } catch (err) {
    if (err?.statusCode && err.statusCode < 500 && !err.moneyWentBack && !err.partly && !ASK_AGAIN.has(err.code)) {
      await callOff(order, { actorId, on: false }).catch((e) => logger.warn('deliverySteps.call_off_kept', { orderId: order.id, error: e.message }));
    }
    throw err;
  }
}

/** One that has been "being called off" for minutes: with all of its money back it is cancelled; with none on its way it isn't called off, and the team hears so. */
async function settleCalledOff(order) {
  const left = await moneyLeft(order);
  if (left.all <= 0) return void await require('./orders').cancelRefunded(order);
  if (order.payment_id) {
    const { data, error } = await supabaseAdmin.from('PaymentRefundRequest').select('id').eq('payment_id', order.payment_id).in('status', require('../returnedRefunds').PENDING).limit(1);
    if (error || data.length) return;
  }
  const now = await callOff(order, { on: false });
  await events().notCalledOff(now);
}

/** Who on the team can bring an order: [{ id, first_name, is_you }]. */
async function people(businessUserId, readerId) {
  const { getTeamMembersWithPermissions } = require('../../utils/businessPermissions');
  const ids = [...new Set((await getTeamMembersWithPermissions(businessUserId, ['orders.manage'])).map(String))];
  const names = await shared.personNames(ids);
  const firsts = ids.map((id) => names.get(id)?.first);
  // Two of the same first name are told apart by the next letter.
  const nameOf = (id) => { const { first, short } = names.get(id) || {}; return first ? (firsts.filter((one) => one === first).length > 1 ? short : first) : 'Somebody on your team'; };
  return ids.map((id) => ({ id, first_name: nameOf(id), is_you: id === String(readerId) })).sort((a, b) => a.first_name.localeCompare(b.first_name));
}

/** The first names of whoever has these orders now, by user id. */
async function carriersOf(orders) {
  const ids = [...new Set(orders.map((order) => order.delivery?.by).filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const names = await shared.personNames(ids).catch(() => new Map());
  return new Map(ids.map((id) => [id, names.get(id)?.first]).filter(([, name]) => name));
}

// ── Something isn't in it ────────────────────────────────────

/** What of the goods after the discount, and of their tax, is each line's: { lines, goods, tax }, line by line. */
function sharesOf(order, items) {
  const lines = [...items].sort((a, b) => (a.id < b.id ? -1 : 1));
  const goodsTax = order.tax_terms?.goods_tax_cents;
  const goods = tender.shareOut(order.subtotal_cents - (order.discount_cents || 0), lines.map((line) => line.line_total_cents));
  return { lines, goods, tax: tender.shareOut(Number.isSafeInteger(goodsTax) ? goodsTax : order.tax_cents || 0, goods) };
}

/**
 * What goes back for lines that aren't in it: { items: [{ line, quantity, cents }], nothingLeft }. A line's part of the goods after the discount and
 * of their tax, shared out once over the whole order, so that all lines together are the goods to the cent and two halves of a line are the
 * line. The fee stays: the rest is still brought. What was returned since counts as gone too (orderReturns.js). `parts`: with each one's goods and tax.
 */
function priceOf(order, items, asked, { parts = false } = {}) {
  const { lines, goods, tax } = sharesOf(order, items);
  const gone = new Map();
  for (const one of (order.delivery?.left_out || []).flatMap((entry) => entry.items)) gone.set(one.line, (gone.get(one.line) || 0) + one.quantity);
  for (const [line, quantity] of require('./orderReturns').returnedOf(order)) gone.set(line, (gone.get(line) || 0) + quantity);
  const out = asked.map(({ id, quantity }) => {
    const i = lines.findIndex((line) => line.id === id);
    if (i < 0) throw invalid('items', "That isn't on this order.");
    const before = gone.get(id) || 0;
    const all = lines[i].quantity;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || before + quantity > all) throw invalid('items', `There ${all - before === 1 ? 'is' : 'are'} only ${all - before} left of ${lines[i].name_snapshot}.`);
    gone.set(id, before + quantity);
    const partOf = (whole) => Math.round((whole * (before + quantity)) / all) - Math.round((whole * before) / all);
    const [ofGoods, ofTax] = [partOf(goods[i]), partOf(tax[i])];
    return { line: id, quantity, cents: ofGoods + ofTax, ...(parts ? { goods: ofGoods, tax: ofTax } : {}) };
  });
  return { items: out, nothingLeft: lines.every((line) => (gone.get(line.id) || 0) >= line.quantity) };
}

const callItOff = (order) => `Cancel the order instead: everything goes back, the ${isBrought(order) ? 'delivery fee' : 'shipping'} too.`;

/**
 * Something of this order isn't there: it stands on the order first, under its lock, and then its money goes back. So nobody leaves the same
 * thing out twice, and what the refund doesn't get to, the same request again or the sweeper finishes. `body`: { items: [{ id, quantity }],
 * client_request_id, seen_left_out, preview? }. Answers { order, refund: { status: succeeded | pending | refused, amount_cents, amount_text, text? } | null }.
 */
async function leaveOut(order, body, { actorId, giftCards = false }) {
  if (!isSent(order)) throw REFUSED.NOT_A_DELIVERY();
  const request = String(body?.client_request_id || '').toLowerCase();
  if (!UUID.test(request)) throw invalid('client_request_id', 'This could not be started. Reload and try again.');
  const known = order.delivery?.left_out || [];
  let entry = known.find((one) => one.request === request);
  let now = order;
  const preview = body.preview === true;
  if (preview && entry) return { order, refund: { status: 'preview', amount_cents: entry.cents, amount_text: shared.money(entry.cents) } };
  if (!entry) {
    const asked = Array.isArray(body.items) ? body.items.slice(0, 50).map((one) => ({ id: String(one?.id || ''), quantity: Number(one?.quantity) })) : [];
    if (!asked.length || new Set(asked.map((one) => one.id)).size !== asked.length) throw invalid('items', 'Choose what isn’t in it.');
    if (!OPEN.includes(order.status)) throw REFUSED.ORDER_ALREADY_CLOSED({ current_status: order.status, order });
    if (isCalledOff(order)) throw REFUSED.CALLED_OFF({ order });
    // Two of the team with the same thing missing: the second one's screen doesn't show yet that it was left out.
    // A request that doesn't say what its screen showed counts as an old screen. Only asking what it comes to needs none.
    if (body.seen_left_out !== known.length && !(preview && body.seen_left_out === undefined)) throw REFUSED.NOT_IN_IT();
    const { items, nothingLeft } = priceOf(order, (await views().itemsOf([order.id])).get(order.id) || [], asked);
    if (nothingLeft) throw fail(409, 'NOTHING_LEFT', `Then nothing is left to ${isBrought(order) ? 'bring' : 'ship'}. ${callItOff(order)}`);
    let cents = items.reduce((sum, one) => sum + one.cents, 0);
    const left = await moneyLeft(order);
    // What was left out before and is still on its way back is as good as gone.
    const due = known.filter((one) => one.money === 'due').reduce((sum, one) => sum + one.cents, 0);
    // A card can't be given back less than fifty cents, so the least it can is given.
    const least = require('../businessMoney/refunds').MIN_REFUND_CENTS;
    // Not so where its card gets the tax back beside a gift card: that can be a few cents.
    const onCard = tender.holdsTaxBesideGift(order, left.payment) ? 0 : cents - Math.max(0, left.gift - due);
    if (onCard > 0 && onCard < least) cents += least - onCard;
    // All that is left would be a refund of the whole order, and end it, with something still to bring.
    if (cents > 0 && cents > left.parts - due) throw fail(409, 'NOTHING_LEFT', `That is all the money left to give back for a part of this order. ${callItOff(order)}`);
    // Only asked what it comes to: nothing is written, and nothing goes back.
    if (preview) return { order, refund: { status: 'preview', amount_cents: cents, amount_text: shared.money(cents) } };
    now = (await step(order, 'left_out', { actorId, more: { request, items, cents, known: known.length } })).order;
    entry = now.delivery.left_out.find((one) => one.request === request);
    await events().helpChanged(now).catch(() => null);
  }
  const refund = await payBack(now, entry, { giftCards });
  now = (await require('./orders').readOrder(order.id)) || now;
  await events().helpChanged(now).catch(() => null);
  return { order: now, refund };
}

/** The money of one entry that was left out, by the request it was made with: any number of times, once. */
async function payBack(order, entry, { giftCards = false } = {}) {
  const amount = { amount_cents: entry.cents, amount_text: shared.money(entry.cents) };
  if (entry.money !== 'due') return entry.cents > 0 ? { status: entry.money === 'back' ? 'succeeded' : 'refused', ...amount, ...(entry.money === 'back' ? {} : { text: MONEY[entry.money](entry) }) } : null;
  const settle = (how, given = null) => step(order, 'left_out_money', { more: { request: entry.request, how, ...(given ? { given } : {}) } });
  const left = await moneyLeft(order);
  // So much went back by hand since that this would be all of it, and end an order that is still to be brought: it waits until that is over.
  if (OPEN.includes(order.status) && left.all > 0 && entry.cents > left.parts && !(await isKnownRefund(order, left.payment, entry.request))) return { status: 'pending', ...amount };
  const names = (await views().itemsOf([order.id])).get(order.id)?.filter((item) => entry.items.some((one) => one.line === item.id)).map((item) => item.name_snapshot) || [];
  try {
    await require('./orders').refundIt(order, { amountCents: entry.cents, reason: 'other', note: `Not in it: ${names.join(', ')}`.slice(0, 180), clientRequestId: entry.request, actorId: entry.actor, giftCards });
  } catch (err) {
    if (!err?.statusCode || err.statusCode >= 500 || ASK_AGAIN.has(err.code) || err.again) {
      logger.info('deliverySteps.left_out_money_later', { orderId: order.id, code: err?.code });
      return { status: 'pending', ...amount };
    }
    // All of it went back since, by another way.
    if ((await moneyLeft(order)).all <= 0) {
      await settle('back');
      return { status: 'succeeded', ...amount };
    }
    // The gift card can have its part though the bank card's was refused.
    const { data, error } = order.gift_card_id ? await supabaseAdmin.from('BusinessGiftCardLedger').select('amount_cents').eq('order_id', order.id).eq('entry_kind', 'refund_credit')
      .like('idempotency_key', `refund:${order.id}:${entry.request}%`) : { data: [] };
    if (error) return { status: 'pending', ...amount };
    const given = data.reduce((sum, one) => sum + one.amount_cents, 0);
    await settle(given ? 'part' : 'none', given);
    return { status: 'refused', ...amount, text: err.message };
  }
  await settle('back');
  return { status: 'succeeded', ...amount };
}

// ── The address, put right by the customer ───────────────────

/** The customer puts the address right while the order isn't on its way: anything within the same building, and another one only where nothing else changes (orderAddress.correct). */
async function changeAddress(order, body) {
  if (!isSent(order)) throw REFUSED.NOT_A_DELIVERY();
  const now = await require('./orderAddress').correct(order, body);
  // The same address again is no news.
  if (now) await tell(now);
}

// Which late orders this process has told the team of, and on which day of being late: not worked out again every minute.
const lateTold = new Set();

// ── The clock ────────────────────────────────────────────────

/** Every order this query finds, page by page, so that however many lie forgotten none is out of reach. */
async function each(query, act, { size = 200 } = {}) {
  for (let after = null; ;) {
    let page = query().order('id').limit(size);
    if (after) page = page.gt('id', after);
    const { data, error } = await page; // eslint-disable-line no-await-in-loop -- page by page
    if (error) throw new Error(error.message);
    for (const order of data) {
      try {
        await act(order); // eslint-disable-line no-await-in-loop -- few
      } catch (err) {
        logger.warn('deliverySteps.sweep_item_failed', { orderId: order.id, error: err.message });
      }
    }
    if (data.length < size) return;
    after = data[data.length - 1].id;
  }
}

/**
 * What a delivery waits for from the clock, each thing once: its team hears once a day that it should be there by now (nobody else is told, and
 * nothing is closed); a step nobody was told of, as the server stopped in between; one that is being called off for minutes; the money of something left out that didn't go through; and the
 * payout of one that was delivered. Answers how many teams heard.
 */
async function sweep({ now = Date.now() } = {}) {
  const brought = (ways = WAYS) => supabaseAdmin.from('BusinessOrder').select('*').in('fulfillment_mode', ways).not('fulfillment_terms', 'is', null);
  const at = (ago) => new Date(now - ago).toISOString();
  if (lateTold.size > 20000) lateTold.clear();
  let told = 0;
  await each(() => brought(['local_delivery']).in('status', OPEN).or(`pickup_window_end_at.lt."${at(0)}",and(pickup_window_end_at.is.null,accepted_at.lt."${at(DAY_MS)}")`), async (order) => {
    // Counted from when it was due, and in the notice's own key, so nobody hears twice in a day, also from two servers.
    const day = Math.floor((now - dueMs(order)) / DAY_MS);
    if (isCalledOff(order) || lateTold.has(`${order.id}:${day}`)) return;
    await events().deliveryLate(order, day);
    lateTold.add(`${order.id}:${day}`);
    told += 1;
  });
  const once = (key, act) => async (order, day = 0) => {
    if (lateTold.has(`${order.id}:${key}:${day}`)) return;
    await act(order, day);
    lateTold.add(`${order.id}:${key}:${day}`);
    told += 1;
  };
  await shipped().due(each, { now, late: once('ship', events().shippingLate), quiet: once('ask', events().askArrived) });
  await each(() => brought().not('delivery', 'is', null).gte('updated_at', at(DAY_MS)).lte('updated_at', at(60 * 1000)), async (order) => {
    if ((order.delivery.told || 0) < order.delivery.rev) await tell(order);
  });
  await each(() => brought().in('status', OPEN).lt('delivery->>called_off_at', at(5 * 60 * 1000)), settleCalledOff);
  await each(() => brought().contains('delivery', { left_out: [{ money: 'due' }] }).lte('updated_at', at(2 * 60 * 1000)), async (order) => {
    for (const entry of (order.delivery.left_out || []).filter((one) => one.money === 'due')) await payBack(order, entry); // eslint-disable-line no-await-in-loop -- few
  });
  await require('./orderPayments').sweepDeliveredPayouts({ now });
  return told;
}

module.exports = { OPEN, WAYS, WHY, HOW, isSent, isBrought, isOut, isLate, isCalledOff, dueMs, stateOf, statusText, buyerKeys, shopKeys, actions, move, people, carriersOf, leftOut, tell, sharesOf, priceOf, moneyLeft, isKnownRefund, leaveOut, endsIt, whileCalledOff, changeAddress, sweep };
