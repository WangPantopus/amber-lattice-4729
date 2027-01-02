'use strict';

/**
 * The four digits a customer says to collect their order (V2.1 M05; the founder, December 28, 2026).
 *
 *  - Which orders have one is this server's decision alone, fixed as they are placed (`pickup_code_required`): never the buyer's or the
 *    shop's app's. Such an order is picked up by its code and in no other way, whichever app or endpoint asks; a buyer whose app can't
 *    show it reads it on pantopus.com. Any other order keeps "Picked up" with a tap.
 *  - The code is not in the database: it is worked out here from the order, `pickup_code_version` and the server's key. So nothing the shop's
 *    team can read has it, and no notice, email or log line does either. The buyer's own page shows it once the order is ready.
 *  - Five wrong tries close the order's handover for 15 minutes (hand_over_business_order counts them under the row lock).
 *  - A new code ends the one before. The buyer may ask for one, and Pantopus support too (routes/adminOrders.js); the 15 minutes go on all the same.
 *  - Money taken at the counter is recorded on its own, once, before the handover (record_counter_payment). Pantopus moves none of it.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('../businessMoney/shared');
const { keys } = require('../guestCheckout');

const fail = (status, code, message, details = null) => Object.assign(new Error(message), { statusCode: status, code, ...(details ? { details } : {}) });

// Not yet: the shop's side reaches web, iOS and Android first. Turning this on is one change here, for every new order at once.
const NEW_ORDERS_HAVE_ONE = false;
/** Whether an order placed now gets a pickup code. */
const forNewOrders = () => NEW_ORDERS_HAVE_ONE;

function digits(order, key) {
  const made = crypto.createHmac('sha256', key).update(`pantopus:pickup-code:v1:${order.id}:${order.pickup_code_version}`).digest();
  return String(made.readUInt32BE(0) % 10000).padStart(4, '0');
}
/** The code to show the buyer now, or null: only an order that has one, and only while it is ready. */
const codeFor = (order) => (order.pickup_code_required && order.status === 'ready' ? digits(order, keys()[0]) : null);
// Shown under the key before this one, when the server's key has just changed: still theirs.
const matches = (order, typed) => keys().reduce((yes, key) => crypto.timingSafeEqual(Buffer.from(digits(order, key)), Buffer.from(typed)) || yes, false);

const SAID = { completed: 'was already picked up', cancelled: 'was cancelled', declined: 'was turned down', expired: 'ran out of time', no_show: 'was closed as not picked up' };
function refusal(answer, order) {
  const number = order.order_number;
  const byCard = require('../businessMoney/orderPayment').refusalOf(answer);
  if (byCard) return byCard;
  switch (answer.error) {
    case 'ORDER_NOT_FOUND': return fail(404, 'NOT_FOUND', 'Not found');
    case 'NOT_ALLOWED': return fail(403, 'not_allowed', "Your role on this business's team doesn't allow that.");
    case 'NO_CODE': return fail(409, 'NO_PICKUP_CODE', `Order ${number} has no pickup code. Mark it picked up instead.`);
    case 'NOT_READY': return fail(409, 'NOT_READY', `Mark order ${number} ready first. The customer gets their code then.`);
    case 'PAYMENT_NOT_RECORDED': return fail(409, 'PAYMENT_NOT_RECORDED', `Take the ${shared.money(order.total_cents)} and record it first.`);
    case 'NOT_AT_PICKUP': return fail(409, 'NOT_AT_PICKUP', `Order ${number} was paid online.`);
    case 'WRONG_CODE': return fail(422, 'WRONG_CODE', `That isn't the code for order ${number}. ${answer.tries_left} ${answer.tries_left === 1 ? 'try' : 'tries'} left.`,
      { tries_left: answer.tries_left });
    case 'CODE_LOCKED': return fail(429, 'CODE_LOCKED', 'Too many wrong codes. This order can be handed over again in a few minutes.',
      { locked_until: new Date(answer.locked_until).toISOString() });
    case 'TOO_MANY': return fail(429, 'TOO_MANY_CODES', "This order can't get another code.");
    default: return fail(409, 'ORDER_ALREADY_CLOSED', `Order ${number} ${SAID[answer.current_status] || 'already moved on'}.`, { current_status: answer.current_status });
  }
}

async function ask(name, order, params, again = false) {
  const { data, error } = await supabaseAdmin.rpc(name, { p_order_id: order.id, ...params });
  if (error || !data) {
    logger.error('pickupCode.failed', { orderId: order.id, name, error: error?.message });
    throw fail(503, 'UNAVAILABLE', "We couldn't do that right now. Please try again in a moment.");
  }
  // The customer's card is being charged for it this moment, or let go (businessMoney/orderPayment.js): that is brought to its end, and it is asked once more.
  const card = require('../businessMoney/orderPayment');
  if (card.UNDER_WAY.includes(data.error) && !again) {
    await card.finish(order.id);
    return ask(name, order, params, true);
  }
  if (data.error === 'REFUND_IN_PROGRESS') throw await card.refundRefusal(order.id);
  if (!data.ok) throw Object.assign(refusal(data, order), data.just_now ? { justLocked: true } : {});
  return data;
}

const audit = (order, actorId, action, more = {}) => require('../businessActing').audit({ businessUserId: order.business_user_id, actorUserId: actorId, action,
  targetType: 'BusinessOrder', targetId: order.id, metadata: { order_number: order.order_number, ...more } }).catch(() => null);

/** Staff typed what the customer said. Right: the order is picked up, once. Answers { order, changed }; throws why not. */
async function handOver(order, typed, actorId) {
  const said = String(typed ?? '').replace(/\s/g, '');
  if (!/^\d{4}$/.test(said)) throw Object.assign(fail(422, 'VALIDATION', "Type the customer's four digits."), { field: 'code' });
  try {
    const done = await ask('hand_over_business_order', order, {
      p_matches: Boolean(order.pickup_code_required) && matches(order, said), p_code_version: order.pickup_code_version, p_actor: actorId });
    if (done.changed) await audit(order, actorId, 'orders.completed', { proof: 'code' });
    return { order: done.order, changed: done.changed };
  } catch (err) {
    if (err.justLocked) await audit(order, actorId, 'orders.code_locked');
    throw err;
  }
}

/** The money taken at the counter: recorded once, or (`paid` false) taken off again before the handover. */
async function counterPayment(order, paid, actorId) {
  if (typeof paid !== 'boolean') throw Object.assign(fail(422, 'VALIDATION', 'Say whether it was paid.'), { field: 'paid' });
  const done = await ask('record_counter_payment', order, { p_actor: actorId, p_paid: paid });
  if (done.changed) await audit(order, actorId, paid ? 'orders.counter_paid' : 'orders.counter_payment_removed', { amount_cents: order.total_cents });
  return { order: done.order, changed: done.changed };
}

/** A new code; the one before stops working. The 15 minutes after five wrong tries go on. */
const replace = async (order) => (await ask('replace_pickup_code', order, {})).order;

/** What a tap on "Picked up" is told for an order that has a code. Said by the server, so that an older app says it too. */
const codeNeeded = (order) => fail(409, 'PICKUP_CODE_REQUIRED', order.status === 'ready'
  ? "This order needs the customer's 4-digit code. Type it in the newest Pantopus app or on pantopus.com."
  : 'Mark this order ready first. The customer gets a 4-digit code to say at pickup.');

module.exports = { forNewOrders, codeFor, handOver, counterPayment, replace, codeNeeded };
