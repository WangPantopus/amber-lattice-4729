'use strict';

/**
 * A counter payment or a payment link that was opened from a shop order (BusinessInvoice.business_order_id): what may be paid, and how it is
 * billed. The order decides the amount and its sales tax, never the payer's note, so the monthly statement knows that the two are one sale
 * (services/businessStatement.js paidThroughPantopus). Only orders that are paid at pickup: every other one is paid by its own checkout.
 *
 * One payment at a time for an order (business_invoice_order_once): one that was closed unpaid, or given back in full, leaves room for the next.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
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
  const { data: order, error } = await supabaseAdmin.from('BusinessOrder').select('status, counter_paid_at, pickup_code_required').eq('id', invoice.business_order_id).maybeSingle();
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

module.exports = { billOf, checkOpen, atCounter, byLink };
