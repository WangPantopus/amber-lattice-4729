'use strict';

/**
 * A counter payment or a payment link that was opened from a shop order (BusinessInvoice.business_order_id): what may be paid, and how it is
 * billed. The order decides the amount and its sales tax, never the payer's note, so the monthly statement knows that the two are one sale
 * (services/businessStatement.js paidThroughPantopus). Only orders that are paid at pickup: every other one is paid by its own checkout.
 *
 * One payment at a time for an order (business_invoice_order_once): one that was closed unpaid, or given back in full, leaves room for the next.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('./shared');

const fail = (statusCode, code, message, extra = {}) => Object.assign(new Error(message), { statusCode, code, ...extra });
// From "Accept" on.
const PAYABLE = ['accepted', 'preparing', 'ready'];
/** Its money was taken by the shop: recorded, or, without a pickup code, said by "Picked up" itself (businessCommerce/orderViews.js paymentState). */
const isCollected = (order) => Boolean(order.counter_paid_at) || (order.status === 'completed' && !order.pickup_code_required);
/** A link can still ask for an order that was picked up without its money. */
const isOpen = (order) => PAYABLE.includes(order.status) || order.status === 'completed';

/**
 * The order as a bill: { business_order_id, line_items, subtotal_cents, tax_cents, total_cents, memo }.
 * @param {{ businessId: string, orderId: string, customerId?: string }} ask  `customerId`: who pays it at the counter; only the order's own customer does
 */
async function billOf({ businessId, orderId, customerId = null }) {
  let query = supabaseAdmin.from('BusinessOrder').select('id, order_number, status, payment_mode, payment_id, counter_paid_at, pickup_code_required, tax_cents, total_cents')
    .eq('id', orderId).eq('business_user_id', businessId);
  if (customerId) query = query.eq('customer_user_id', customerId);
  const { data: order, error } = await query.maybeSingle();
  if (error) throw fail(503, 'ORDER_UNREAD', "We couldn't read this order. Please try again.");
  if (!order) throw fail(404, 'ORDER_NOT_FOUND', 'This order could not be found.');
  if (isCollected(order)) throw fail(409, 'ALREADY_PAID', 'This order is already marked as paid.');
  if (order.payment_mode !== 'pay_at_pickup' || order.payment_id || !(order.total_cents > 0)
    || !(customerId ? PAYABLE.includes(order.status) : isOpen(order))) throw fail(409, 'ORDER_NOT_PAYABLE', "This order can't be paid this way right now.");
  const memo = `Order ${order.order_number}`;
  const subtotal = order.total_cents - order.tax_cents;
  return { business_order_id: order.id, line_items: [{ description: memo, amount_cents: subtotal, quantity: 1 }], subtotal_cents: subtotal, tax_cents: order.tax_cents,
    total_cents: order.total_cents, memo };
}

/**
 * Asked before the card is asked and again right before it is charged: a link lives on while the shop takes cash for the order or calls it off.
 * Refused, nothing is charged and a hold is let go (invoicePayments.captureGate).
 */
async function checkOpen(invoice) {
  // Under the order's lock: whoever calls it off or records its money this moment is seen here, or sees this payment.
  const { data: order, error } = await supabaseAdmin.rpc('order_for_its_card', { p_order_id: invoice.business_order_id });
  if (error) throw fail(503, 'ORDER_UNREAD', "We couldn't read this order. Please try again.");
  if (!order || (!isCollected(order) && isOpen(order))) return;
  throw isCollected(order) ? fail(409, 'ALREADY_PAID', "The shop has marked this order as paid, so your card isn't charged.", { captureRefused: true })
    : fail(409, 'ORDER_NOT_PAYABLE', "This order was called off, so your card isn't charged.", { captureRefused: true });
}

/** The payment that stands for this order now, paid or not: its whole BusinessInvoice row, or null. One that is paid is refused. */
async function standing(orderId) {
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('*').eq('business_order_id', orderId).neq('status', 'void').maybeSingle();
  if (error) throw fail(503, 'ORDER_UNREAD', "We couldn't read this order. Please try again.");
  if (data?.status === 'paid') throw fail(409, 'ALREADY_PAID', 'This order has already been paid.', { invoice_id: data.id });
  return data;
}

/** The customer's own counter payment for an order that is there already, or null. A link the shop made is paid by the link. */
async function atCounter(orderId, customerId) {
  const row = await standing(orderId);
  if (row && (row.way_in !== 'counter_qr' || row.recipient_user_id !== customerId)) throw fail(409, 'ORDER_HAS_LINK', `${shared.money(row.total_cents)} for this order is asked by a payment link. Pay with that link.`);
  return row;
}
/** The link that is there already for an order, or null. */
async function byLink(orderId) {
  const row = await standing(orderId);
  if (row && row.way_in !== 'pay_link') throw fail(409, 'ORDER_BEING_PAID', 'The customer started paying this order. Check with them before you send a link.');
  return row;
}

/**
 * The card payments that were opened from these orders: order id → [{ payment_id, invoice_id, state, paid_at, amount_cents, refunded_cents, back_at }].
 * `state` (order_app_payments): 'moving' held or being charged, 'paid' in and something of it stays, 'going_back' all that is left is on its way back (or
 * a hold is being let go), 'back' all returned. Orders without one are left out.
 */
async function paymentsOf(orders) {
  const rows = await shared.readByIds(orders.filter((order) => order.payment_mode === 'pay_at_pickup').map((order) => order.id),
    (some) => supabaseAdmin.rpc('order_app_payments', { p_order_ids: some }));
  const out = new Map();
  for (const row of rows) out.set(row.order_id, [...(out.get(row.order_id) || []), row]);
  return out;
}

/** The one of them that says how the order's money stands: what is in, else what is on its way, else what was given back last. */
const standingOf = (own = []) => ['paid', 'moving', 'going_back'].map((state) => own.find((one) => one.state === state)).find(Boolean)
  || [...own].sort((a, b) => Date.parse(b.back_at) - Date.parse(a.back_at))[0] || null;

/**
 * The payment that is this order's money, when the shop says at `at` that it has it; null when the shop took money itself. Given back in full, only
 * what the shop took after that is its own. The same rule as the database's sums (20261231130735).
 */
const moneyOf = (own = [], at = null) => own.find((one) => one.state === 'paid') || own.find((one) => one.state === 'going_back' && one.paid_at)
  || own.find((one) => one.state === 'back' && (!at || Date.parse(one.back_at) >= Date.parse(at))) || null;

// So long a refund is sent to Stripe, and sent again (paymentRefundService.create). After that only a person can finish it.
const SENT_WITHIN_MS = 10 * 60 * 1000;
/**
 * Of these payments (paymentsOf) that are on their way back, the ones whose refund Stripe doesn't have: payment id → 'support', never answered and not sent
 * any more, or 'again', refused or ended by Stripe's own error, and tried again by itself (`provider_status`, paymentRefundService.countTry).
 */
async function unsent(own, states = ['going_back']) {
  const ids = own.filter((one) => states.includes(one.state) && one.paid_at).map((one) => one.payment_id);
  const out = new Map();
  if (!ids.length) return out;
  const rows = await shared.readByIds(ids, (some) => supabaseAdmin.from('PaymentRefundRequest').select('payment_id, provider_status, provider_started_at')
    .in('payment_id', some).eq('operation', 'refund').eq('status', 'pending').is('provider_refund_id', null));
  for (const row of rows) {
    if (/(^| )person$/.test(row.provider_status || '') || Date.parse(row.provider_started_at) < Date.now() - SENT_WITHIN_MS) out.set(row.payment_id, 'support');
    else if (/^(refused|unknown):/.test(row.provider_status || '')) out.set(row.payment_id, 'again');
  }
  return out;
}

/** The orders, each with `app_payment`: standingOf its payments. Never throws: what can't be read is left out, and every step asks the database again. */
async function withPayments(orders) {
  try {
    const own = await paymentsOf(orders);
    const late = await unsent([...own.values()].flat()).catch(() => new Map());
    for (const one of [...own.values()].flat()) if (late.has(one.payment_id)) one.refund_unsent = late.get(one.payment_id);
    return own.size ? orders.map((order) => (own.has(order.id) ? { ...order, app_payment: standingOf(own.get(order.id)) } : order)) : orders;
  } catch (err) {
    logger.warn('orderPayment.unread', { error: err.message });
    return orders;
  }
}

/**
 * Why an order can't be handed over, or its money be recorded, over its card payment: the database's answer as an error, or null for any other answer
 * (REFUND_IN_PROGRESS: refundRefusal).
 * `first`: what has to come first when it can't be closed (endingRefusal).
 */
function refusalOf(answer, { first = null } = {}) {
  if (answer.error === 'PAYMENT_IN_PROGRESS') return fail(409, 'PAYMENT_IN_PROGRESS', "The customer's card payment for this order is going through right now. Try again in a moment.");
  if (answer.error !== 'PAID_IN_APP') return null;
  const { payment_id: paymentId, invoice_id: invoiceId, amount_cents: cents, refunded_cents: back } = answer.app_payment;
  const amount = shared.money(cents - back);
  return fail(409, 'PAID_IN_APP', first ? `The customer paid ${amount} of this order by card. ${first}`
    : `The customer already paid this order by card (${amount}). Don't take the money again.`, { details: { payment_id: paymentId, invoice_id: invoiceId, paid_cents: cents - back } });
}

/** The same while its money is on its way back: what is waited for, and who has to act where waiting doesn't help. */
async function refundRefusal(orderId) {
  const own = await rowsOf(orderId);
  const going = own.filter((one) => one.state === 'going_back');
  const why = [...(await unsent(going).catch(() => new Map())).values()];
  if (why.length) {
    return fail(409, 'REFUND_IN_PROGRESS', !why.includes('support')
      ? "Stripe hasn't taken this refund yet. It is tried again by itself. If this doesn't change, contact Pantopus support. Once it went back, this order can be paid again or closed."
      : "The refund didn't reach the customer's bank, and it isn't sent again by itself. Contact Pantopus support to finish it. After that this order can be paid again or closed.");
  }
  return fail(409, 'REFUND_IN_PROGRESS', going.length && going.every((one) => !one.paid_at) ? "The hold on the customer's card is still being released. Try again in a moment."
    : 'The refund is still going through. Try again once it is done.');
}

/** The same for an order that is to be closed: the money goes back first, by the shop, or by Pantopus support where the shop can't (refunds.refundableOf). */
async function endingRefusal(answer) {
  if (answer.error === 'REFUND_IN_PROGRESS') return refundRefusal(answer.order.id);
  if (answer.error !== 'PAID_IN_APP') return refusalOf(answer);
  // A refund of a part of it.
  const [part] = (await unsent([answer.app_payment], ['paid']).catch(() => new Map())).values();
  if (part) {
    return refusalOf(answer, { first: part === 'again' ? "Stripe hasn't taken a refund of it yet. It is tried again by itself. If this doesn't change, contact Pantopus support."
      : "A refund of it didn't reach their bank. Contact Pantopus support to finish it. Then refund the rest, and this order can be closed." });
  }
  const { data: payment } = await supabaseAdmin.from('Payment').select('*').eq('id', answer.app_payment.payment_id).maybeSingle();
  const can = payment ? require('./refunds').refundableOf(payment) : null;
  return refusalOf(answer, { first: can && !can.can_refund ? can.closed_text : 'Refund it first: open that payment under Money. Then the order can be closed.' });
}

/** The database's answers that `finish` can change: the order is asked once more after it. */
const UNDER_WAY = ['PAYMENT_IN_PROGRESS', 'REFUND_IN_PROGRESS'];
const rowsOf = async (orderId) => (await paymentsOf([{ id: orderId, payment_mode: 'pay_at_pickup' }]).catch(() => new Map())).get(orderId) || [];

/**
 * Brings what is under way with an order's card payments to its end: a payment, paid or let go; a hold that is being let go; and a refund that isn't
 * sent any more, when Stripe has it after all. Never throws.
 */
async function finish(orderId) {
  const own = await rowsOf(orderId);
  const late = await unsent(own).catch(() => new Map());
  for (const one of own) {
    const step = one.state === 'moving' ? () => require('./invoicePayments').finalize(one.invoice_id, { source: 'order' })
      : one.state === 'going_back' && !one.paid_at ? () => releaseHold(one.payment_id)
        : late.has(one.payment_id) ? () => require('../paymentRefundService').reconcile(one.payment_id) : null;
    // eslint-disable-next-line no-await-in-loop -- one or two
    if (step) await step().catch((err) => logger.warn('orderPayment.still_moving', { orderId, state: one.state, error: err.message }));
  }
}

/**
 * A hold its customer let go, before or after the card was approved. Pantopus never charges it any more, but it keeps the order only until Stripe has
 * ended it: after ten minutes the release isn't sent again by itself, and a card that was never approved doesn't run out either. Ending a hold twice
 * does no harm, so it is ended here, and recorded only as Stripe says it stands (recoverRequest).
 */
async function releaseHold(paymentId) {
  const { data: request, error } = await supabaseAdmin.from('PaymentRefundRequest').select('*').eq('payment_id', paymentId).eq('operation', 'release')
    .eq('status', 'pending').maybeSingle();
  if (error) throw error;
  if (!request) return;
  const refunds = require('../paymentRefundService');
  // Any other error: it isn't this payment at Stripe, something of it was charged, or Stripe doesn't answer. Nothing is ended then.
  const now = await refunds.recoverRequest(request, { pressed: true }).catch((err) => { if (err.code !== 'refund_reconciliation_required') throw err; });
  if (now && now.refundRequest.status !== 'pending') return;
  // Still sent by itself, or by somebody else this moment.
  if (!(Date.parse(request.provider_started_at) < Date.now() - SENT_WITHIN_MS)) return;
  await require('../../stripe/getStripeClient').getStripeClient().paymentIntents.cancel(request.frozen_payment.intent_id)
    .catch((err) => logger.warn('orderPayment.hold_not_ended', { paymentId, error: err.message }));
  await refunds.recoverRequest(request);
}

/** The payments of an order that has ended, closed with it: a card that was asked is let go, and one charged meanwhile is given back. Never throws. */
async function letGo(closed) {
  for (const one of (closed || []).filter((row) => row.payment_id)) {
    // eslint-disable-next-line no-await-in-loop -- one at most
    await require('./invoicePayments').finalize(one.id, { paymentId: one.payment_id, source: 'void' }).catch((err) => logger.warn('orderPayment.hold_not_released', { invoiceId: one.id, error: err.message }));
  }
}

module.exports = { billOf, checkOpen, atCounter, byLink, paymentsOf, standingOf, moneyOf, withPayments, refusalOf, refundRefusal, endingRefusal, UNDER_WAY, finish, letGo };
