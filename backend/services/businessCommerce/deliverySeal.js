'use strict';

/**
 * A photo of the packed order and the number of its seal (M18; the founder, December 30, 2026). A shop turns it on for itself
 * (`delivery.seal` in its settings); off, nothing here happens.
 *
 *  - Before it leaves: a photo of the order while it is still open, so that what is in it shows, and the number on the seal it is closed with.
 *    Something left out after that opens it again: it is sealed anew. The database holds to both (order_seal_guard).
 *  - At the door whoever brings it says whether the seal is unbroken. Broken is no failure; it is written down.
 *  - Once it is delivered the customer sees the photo, the number and what was said, and can report item by item what was missing for a day.
 *    That is the note or the request they have for every order (orderHelp.js), so it is held, answered and closed as one.
 *  - The shop reads such a report beside both photos. Whoever may manage its money also reads how many deliveries the same person brought and
 *    the same customer got there, and with how many something was reported missing: from ten on, for this shop alone, and nothing follows from it.
 *  - The photo is private and has no data of its own, as the one at the door (deliveryProof.js). It goes with the address, and so does everything
 *    else that is kept of the seal: from then on this order never had one.
 *
 * It doesn't prove that nothing was taken before it was sealed, or that a seal wasn't replaced. No word here says so.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('../businessMoney/shared');

const steps = () => require('./deliverySteps');
const photos = () => require('./deliveryProof');
const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, code, ...extra });
const unavailable = () => fail(503, 'UNAVAILABLE', "We couldn't save that. Please try again.");
const sealedAlready = () => fail(409, 'DELIVERY_MOVED_ON', 'Somebody on your team sealed it already. Look at the order again.');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMBER = /^[A-Z0-9-]{1,20}$/;
const SAID = { unbroken: 'The seal was unbroken', broken: 'The seal was broken' };
const REPORT_MS = 24 * 60 * 60 * 1000;

/** Whether this shop seals every delivery. */
async function isOn(businessUserId) {
  const { data, error } = await supabaseAdmin.from('BusinessProfile').select('commerce_settings').eq('business_user_id', businessUserId).maybeSingle();
  if (error) throw unavailable();
  return data?.commerce_settings?.delivery?.seal === true;
}

const timesLeftOut = (order) => (order.delivery?.left_out || []).length;
const isKept = (order) => Boolean(order?.delivery_seal?.path) && !order.address_cleared_at;
/** Whether it can leave with the seal it has: nothing was left out since. */
const stands = (order) => isKept(order) && Number(order.delivery_seal.left_out) === timesLeftOut(order);
/** Whether it left with its seal on this very trip. */
const isCarried = (order) => Boolean(order?.delivery_seal) && order.delivery_seal.trip !== undefined && Number(order.delivery_seal.trip) === Number(order.delivery?.trips || 0);

/** "Leave" at a shop that seals: not without a seal that stands. */
async function mayLeave(order) {
  if (stands(order) || !(await isOn(order.business_user_id))) return;
  throw fail(409, 'SEAL_NEEDED', isKept(order) ? 'Something was left out since it was sealed. Take a new photo and seal it again.' : 'Take a photo of the packed order and seal it first.');
}

/** What is said of the seal at the door, before the order counts as delivered. One without a seal needs nothing. */
async function say(order, said, seen) {
  if (!isCarried(order)) return;
  if (!Object.hasOwn(SAID, said)) throw fail(409, 'SEAL_CHECK_NEEDED', `Look at the seal first. Is ${order.delivery_seal.number} unbroken?`, { field: 'seal' });
  const { data, error } = await supabaseAdmin.rpc('say_delivery_seal', { p_order_id: order.id, p_seen: seen, p_said: said });
  if (error || !data) throw unavailable();
  // The same tap again, whose first one is through: the step itself answers that. Anything else has moved on, and the step says so.
}

/**
 * Seals an order that is still at the shop; one sealed before is sealed anew. `body`: { client_request_id, seen, seen_left_out, seen_seal, number };
 * `seen_seal`: the `at` of the seal this screen showed, empty for none. The same request again changes nothing. Answers the order as it is then.
 */
async function keep(order, body, buffer, { actorId }) {
  const S = steps();
  if (!S.isBrought(order)) throw fail(409, 'NOT_A_DELIVERY', 'This order is picked up, not delivered.');
  const request = String(body?.client_request_id || '').toLowerCase();
  if (!UUID.test(request)) throw fail(400, 'VALIDATION', 'This photo could not be sent. Take it again.', { field: 'client_request_id' });
  if ([order.delivery_seal?.request, ...(order.delivery_seal?.past || [])].includes(request)) return order;
  const number = String(body.number ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!NUMBER.test(number)) throw fail(400, 'VALIDATION', number ? 'Use up to 20 letters and digits, as they are on the seal.' : 'Type the number on the seal.', { field: 'number' });
  if (!S.OPEN.includes(order.status) || S.isOut(order) || S.isCalledOff(order)) throw fail(409, 'DELIVERY_MOVED_ON', 'This order isn’t at the shop any more. Look at it again.');
  if (Number(body.seen) !== (order.delivery?.rev || 0) || Number(body.seen_left_out) !== timesLeftOut(order)) throw fail(409, 'DELIVERY_MOVED_ON', 'Somebody on your team was faster. Look at the order again.');
  const over = String(body.seen_seal ?? '').trim() || null;
  if (order.delivery_seal && over !== order.delivery_seal.at) throw sealedAlready();
  const clean = await photos().cleaned(buffer);
  const path = await photos().store(order.id, 'packed', clean);
  if (!path) throw fail(409, 'DELIVERY_MOVED_ON', 'This order isn’t at the shop any more. Look at it again.');
  // Never the time of the one before, whatever this server's clock says: screens tell two seals apart by it.
  const at = new Date(Math.max(Date.now(), (Date.parse(order.delivery_seal?.at) || 0) + 1)).toISOString();
  const { data, error } = await supabaseAdmin.rpc('keep_delivery_seal', { p_order_id: order.id, p_seen: Number(body.seen),
    p_seal: { number, path, request, at, by: actorId, left_out: timesLeftOut(order), over } });
  // Not known whether it was kept: nothing is deleted here. If it wasn't, it is still written down as due.
  if (error || !data) throw unavailable();
  if (!data.ok || !data.changed) await photos().drop(order.id, path);
  if (data.error === 'TOO_MANY_PHOTOS') throw fail(409, 'TOO_MANY_PHOTOS', 'That’s many photos of one order. Use the last one.');
  if (data.error === 'SEALED_ALREADY') throw sealedAlready();
  if (!data.ok) throw fail(409, 'DELIVERY_MOVED_ON', 'Somebody on your team was faster. Look at the order again.');
  // The rest of the team sees at once that it is sealed.
  if (data.changed) await require('./orderEvents').helpChanged(data.order).catch(() => null);
  await photos().dropReplaced(data.order);
  return data.order;
}

// ── What both sides read ─────────────────────────────────────

const saidOf = (order) => (isCarried(order) && order.delivery_seal.said ? { said: order.delivery_seal.said, said_text: SAID[order.delivery_seal.said] } : { said: null, said_text: null });

/** The shop's, without asking for the photo: `stands` is false once something was left out since; `check`: whether the door has to say how it is. */
function outline(order) {
  const one = order.delivery_seal;
  if (!one) return null;
  const out = steps().isOut(order);
  return { number: one.number, at: one.at, stands: stands(order), has_photo: isKept(order), check: out && isCarried(order), ...saidOf(order) };
}

/** The customer's: only one it was really delivered with. */
function forBuyerOutline(order) {
  if (!order.delivery_seal || !isCarried(order) || !order.delivery_seal.said) return null;
  return { number: order.delivery_seal.number, at: order.delivery_seal.at, has_photo: isKept(order), ...saidOf(order) };
}

/** Until when (ms) this customer can report item by item what was missing, or null: a day after a sealed order was delivered. */
function reportUntil(order, now = Date.now()) {
  if (order.status !== 'completed' || !forBuyerOutline(order)) return null;
  const until = Date.parse(order.completed_at) + REPORT_MS;
  return until > now ? until : null;
}

/** What was reported missing of an order: { items: [{ line_id, name, quantity }], words, at, asks_money } or null. `words`: what they added in their own; a report without items has its whole sentence. Taken back: null. */
function reportOf(outcome, items) {
  if (!outcome) return null;
  const asked = outcome.reason === 'missing' && outcome.state !== 'taken_back' ? { ...outcome, at: outcome.asked_at, asks_money: true } : null;
  const one = asked || (outcome.told?.reason === 'missing' ? { ...outcome.told, asks_money: false } : null);
  if (!one) return null;
  const nameOf = new Map((items || []).map((item) => [item.id, item.name_snapshot]));
  return { items: (one.missing || []).map((m) => ({ line_id: m.line, name: nameOf.get(m.line) || 'An item', quantity: m.quantity })), words: one.missing ? one.own || null : one.words, at: one.at, asks_money: one.asks_money };
}

const COUNT = { by: (who, n) => `${who} brought ${n.deliveries} deliveries in the last year. Something was reported missing with ${n.reported}.`,
  customer: (who, n) => `${who} got ${n.deliveries} deliveries from you in the last year and reported something missing with ${n.reported}.` };

/** The counts beside a report, or null: for whoever may manage this shop's money, asked anew each time (delivery_report_counts). */
async function countsOf(order, readerId) {
  const { data, error } = await supabaseAdmin.rpc('delivery_report_counts', { p_business_user_id: order.business_user_id, p_actor: readerId, p_by: order.delivery?.by || null, p_customer: order.customer_user_id || null });
  if (error) {
    logger.warn('deliverySeal.counts_unread', { orderId: order.id, code: error.code });
    return null;
  }
  if (!data?.by && !data?.customer) return null;
  const names = await shared.personNames([order.delivery?.by, order.customer_user_id].filter(Boolean).map(String)).catch(() => new Map());
  const first = (id, other) => names.get(String(id))?.first || other;
  return {
    by: data.by ? { ...data.by, text: COUNT.by(first(order.delivery.by, 'This person'), data.by) } : null,
    customer: data.customer ? { ...data.customer, text: COUNT.customer(first(order.customer_user_id, 'This customer'), data.customer) } : null,
    note: 'This says how often, not why.',
  };
}

/** The shop's: the photo by a link that ends, who sealed it, and what was reported missing. */
async function forShop(order, { readerId }) {
  const one = outline(order);
  if (!one) throw fail(404, 'NOT_FOUND', 'This order has no seal.');
  const report = order.status === 'completed' ? reportOf(await require('./orderHelp').outcomeOf(order), (await require('./orderViews').itemsOf([order.id])).get(order.id)) : null;
  const names = order.delivery_seal.by ? await shared.personNames([String(order.delivery_seal.by)]).catch(() => new Map()) : new Map();
  return { ...one, sealed_by: names.get(String(order.delivery_seal.by))?.first || null, photo_url: isKept(order) ? await photos().linkOf(order.delivery_seal.path) : null,
    report, counts: report ? await countsOf(order, readerId) : null };
}

/** The customer's own, once it is delivered. The route has proven that this is them. */
async function forBuyer(order) {
  const one = order.status === 'completed' ? forBuyerOutline(order) : null;
  if (!one || !isKept(order)) throw fail(404, 'NOT_FOUND', 'There is no photo.');
  return { ...one, photo_url: await photos().linkOf(order.delivery_seal.path) };
}

module.exports = { isOn, stands, isCarried, mayLeave, say, keep, outline, forBuyerOutline, reportUntil, reportOf, forShop, forBuyer };
