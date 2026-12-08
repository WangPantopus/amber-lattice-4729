'use strict';

// ============================================================
// The money of a business's booking, in words (Wave C): its price, what was paid when it was booked, and what is left.
// Every amount is the server's; the apps draw what is here.
// ============================================================

const supabaseAdmin = require('../../config/supabaseAdmin');
const { money, readByIds } = require('../businessMoney/shared');
const { MIN_CARD_CENTS } = require('./schedulingPaymentsService');

// Charged at some point, whatever was given back since.
const CHARGED = new Set(['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refund_pending', 'refunded_partial', 'refunded_full', 'disputed']);
const HELD = new Set(['authorized', 'capture_pending']);

/** The booking's whole price, as it was when it was booked. */
const priceOf = (booking) => booking.policy_snapshot?.total_cents ?? booking.policy_snapshot?.price_cents ?? 0;

/** One booking's money, for its customer or its business (pure). Null when there is none to speak of. */
function describe(booking, payment, invoice, viewer) {
  const price = priceOf(booking);
  // A visit made from a quote: the quote has its money. A session from a package is already paid for.
  if (booking.owner_type !== 'business' || booking.policy_snapshot?.quote_id || booking.package_credit_id) return null;
  if (!payment && price < MIN_CARD_CENTS) return null;
  const mine = viewer === 'business';
  const charged = payment ? payment.amount_total : 0;
  const paid = payment && CHARGED.has(payment.payment_status) ? charged : 0;
  const refunded = payment?.refunded_amount || 0;
  const closed = ['cancelled', 'declined', 'no_show'].includes(booking.status);
  const bill = invoice && invoice.status !== 'void' ? invoice : null;
  const left = Math.max(0, price - charged);

  let balanceState = 'none';
  if (bill) balanceState = bill.status === 'paid' ? 'paid' : 'billed';
  else if (!closed && left >= MIN_CARD_CENTS) balanceState = 'not_billed';
  const balance = bill ? bill.total_cents : balanceState === 'not_billed' ? left : 0;

  const parts = [];
  const billPaid = balanceState === 'paid' ? balance : 0;
  if (paid && left >= MIN_CARD_CENTS && !billPaid) parts.push(`${money(paid)} deposit paid`);
  else if (paid + billPaid > 0) parts.push(`${money(paid + billPaid)} paid`);
  else if (payment && !closed) {
    if (HELD.has(payment.payment_status)) parts.push(mine ? `${money(charged)} held until you approve` : `${money(charged)} held on your card until they approve`);
    else parts.push(mine ? `Waiting for ${money(charged)}` : `${money(charged)} to pay now`);
  }
  if (refunded > 0) parts.push(`${money(refunded)} refunded`);
  if (balanceState === 'not_billed') parts.push(mine ? `${money(balance)} to collect` : `${money(balance)} to pay after`);
  if (balanceState === 'billed') parts.push(mine ? `${money(balance)} bill sent` : `${money(balance)} to pay`);
  if (!parts.length) return null;

  return {
    price_cents: price,
    price_text: money(price),
    paid_cents: paid,
    paid_text: money(paid),
    refunded_cents: refunded,
    refunded_text: refunded > 0 ? money(refunded) : null,
    balance_cents: balance,
    balance_text: money(balance),
    balance_state: balanceState,
    balance_invoice_id: bill ? bill.id : null,
    text: parts.join(' · '),
  };
}

/**
 * The money of these bookings: a Map of booking id → money, without the ones that have none. Two reads together,
 * however many bookings; none when none of them has a payment or a bill.
 * @param {Object[]} bookings  whole Booking rows
 * @param {'customer'|'business'} viewer
 */
async function moneyFor(bookings, viewer) {
  const rows = (bookings || []).filter((b) => b.owner_type === 'business' && !b.cohost_of_booking_id);
  const [payments, invoices] = await Promise.all([
    readByIds(rows.map((b) => b.payment_id), (ids) => supabaseAdmin.from('Payment').select('id, amount_total, refunded_amount, payment_status').in('id', ids)),
    readByIds(rows.map((b) => b.balance_invoice_id), (ids) => supabaseAdmin.from('BusinessInvoice').select('id, status, total_cents').in('id', ids)),
  ]);
  const paymentOf = new Map(payments.map((p) => [p.id, p]));
  const invoiceOf = new Map(invoices.map((i) => [i.id, i]));
  const out = new Map();
  for (const b of rows) {
    const found = describe(b, paymentOf.get(b.payment_id) || null, invoiceOf.get(b.balance_invoice_id) || null, viewer);
    if (found) out.set(b.id, found);
  }
  return out;
}

/**
 * What cancelling a booking gives its customer, said to the business before it does ("Priya gets $60.00 back."). Null
 * when no money is involved, or the booking can no longer be cancelled.
 */
async function cancelText(booking) {
  if (booking.owner_type !== 'business' || !booking.payment_id || !['pending', 'confirmed'].includes(booking.status)) return null;
  const { data: payment, error } = await supabaseAdmin.from('Payment').select('amount_total, refunded_amount, payment_status').eq('id', booking.payment_id).maybeSingle();
  if (error || !payment) return null;
  const who = String(booking.invitee_name || '').trim().split(/\s+/)[0] || 'The customer';
  if (HELD.has(payment.payment_status)) return `${who}'s card won't be charged.`;
  const back = payment.amount_total - (payment.refunded_amount || 0);
  return CHARGED.has(payment.payment_status) && back > 0 ? `${who} gets ${money(back)} back.` : null;
}

module.exports = { moneyFor, priceOf, cancelText };
