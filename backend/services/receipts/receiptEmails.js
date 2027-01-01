'use strict';

/**
 * One email receipt for each payment of a business's invoice, pay-link, counter payment, deposit, final bill, booking,
 * session package, plan spot or plan check (Phase A, PA-06), with the receipt's PDF attached. The Mail tab has no part
 * in it.
 *
 * Once, whoever finishes the payment: the payer's app, Stripe's webhook and the hourly job all call sendFor, and only the
 * one that claims the purchase's `receipt_emailed_at` sends. A claim whose email couldn't be sent is let go, and the
 * hourly job (sweep) tries again for a day. A spot left and paid for again is a new payment: a mark older than the
 * payment doesn't count.
 *
 * To the payer's account email, unless they turned off receipts or email; to a guest, always, at the address they paid
 * with, carrying the link that saves the purchase to an account (guestCheckout.saveLink, good for 30 days). A payment between two people has no seller and gets none; nor does one already given back in full.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { readAllRows, readByIds, money } = require('../businessMoney/shared');
const receiptData = require('./receiptData');
const receiptPdf = require('./receiptPdfService');

const TABLE = { invoice: 'BusinessInvoice', booking: 'Booking', package: 'PackageCredit', plan: 'PlanRequest' };
const SOLD = ['invoice', 'pay_link', 'booking', 'package', 'plan_spot', 'plan_bill'];
const SWEEP_SINCE_MS = 24 * 60 * 60 * 1000;
const SWEEP_AFTER_MS = 10 * 60 * 1000;

function webBase() {
  return String(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');
}

const linkOf = (doc) => `${webBase()}${{
  invoice: doc.row.plan_post_id ? `/plans/${doc.row.plan_post_id}` : `/app/invoice/${doc.row.id}`,
  booking: '/app/scheduling/my-bookings', package: '/app/scheduling/my-packages', plan: `/plans/${doc.row.post_id}`,
}[doc.kind]}`;

/**
 * Where this receipt goes: { to, link } for an account, { to, saveLink } for someone who paid without one, or null when
 * the payer asked for no such email. Throws when it can't be told.
 */
async function addressOf(doc) {
  const { row, payment } = doc;
  const guestEmail = row.guest_email || (row.guest_checkout_token_hash ? row.invitee_email : null);
  if (guestEmail) return { to: guestEmail, saveLink: require('../guestCheckout').saveLink({ kind: doc.kind, row }) };
  const payerId = payment.payer_id;
  if (!payerId) return null;
  const [user, prefs] = await Promise.all([
    supabaseAdmin.from('User').select('email').eq('id', payerId).maybeSingle(),
    supabaseAdmin.from('MailPreferences').select('email_receipts, email_notifications').eq('user_id', payerId).maybeSingle(),
  ]);
  if (user.error || prefs.error) throw new Error((user.error || prefs.error).message);
  if (!user.data?.email || prefs.data?.email_receipts === false || prefs.data?.email_notifications === false) return null;
  return { to: user.data.email, link: linkOf(doc) };
}

const marked = (row, payment) => Boolean(row.receipt_emailed_at)
  && !(Date.parse(row.receipt_emailed_at) < Date.parse(payment?.captured_at || 0));

/**
 * The receipt email of one purchase, if it is due and nobody has sent it. Answers true when there is nothing left to do,
 * false when it should be tried again. Never throws, and never holds up the payment.
 */
async function sendFor(kind, id) {
  let claimed = null;
  try {
    const doc = await receiptData.documentFor(kind, id);
    if (!doc?.paid || doc.state === 'refunded' || marked(doc.row, doc.payment)) return true;
    const address = await addressOf(doc);
    const now = new Date().toISOString();
    const before = doc.row.receipt_emailed_at || null;
    let claim = supabaseAdmin.from(TABLE[kind]).update({ receipt_emailed_at: now }).eq('id', id);
    claim = before ? claim.eq('receipt_emailed_at', before) : claim.is('receipt_emailed_at', null);
    const { data, error } = await claim.select('id');
    if (error) throw new Error(error.message);
    if (!data?.length || !address) return true;
    claimed = { now, before };
    const pdf = await receiptPdf.render(doc);
    const sent = await require('../emailService').sendReceiptEmail({
      toEmail: address.to, sellerName: doc.seller.name, amountText: money(doc.total_cents), dayText: doc.date_text, title: doc.title,
      items: doc.items, lines: doc.lines, refundedText: [doc.refunded_text, doc.returned_text].filter(Boolean).join(' · ') || null, reference: doc.reference, link: address.link || null, saveLink: address.saveLink || null,
      attachment: { filename: receiptPdf.fileName(doc), content: pdf, contentType: 'application/pdf' },
    });
    if (sent?.success !== true) throw new Error(sent?.error || 'EMAIL_UNAVAILABLE');
    return true;
  } catch (err) {
    logger.warn('receiptEmails.later', { kind, id, error: err.message });
    if (claimed) {
      const { error } = await supabaseAdmin.from(TABLE[kind]).update({ receipt_emailed_at: claimed.before }).eq('id', id).eq('receipt_emailed_at', claimed.now);
      if (error) logger.error('receiptEmails.claim_not_released', { kind, id, error: error.message });
    }
    return false;
  }
}

/**
 * Receipts the payment's own steps didn't send (the mail server was down, the process stopped): payments captured in the
 * last day, ten minutes ago or more. Run by the hourly payout job. Answers how many purchases it tried.
 */
async function sweep({ now = Date.now() } = {}) {
  const payments = await readAllRows((from, to) => supabaseAdmin.from('Payment').select('id, booking_id, payment_type, captured_at, metadata', { count: 'exact' })
    // Charged and not given back in full, also once its payout is on its way (a payout can be due within the day).
    .in('sold_type', SOLD).is('gig_id', null).in('payment_status', ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial'])
    .gte('captured_at', new Date(now - SWEEP_SINCE_MS).toISOString()).lte('captured_at', new Date(now - SWEEP_AFTER_MS).toISOString())
    .order('id').range(from, to));
  if (!payments.length) return 0;
  const paymentOf = { invoice: new Map(), booking: new Map(), plan: new Map(), package: new Map() };
  for (const p of payments) {
    const meta = p.metadata || {};
    if (meta.invoice_id || meta.check_id) paymentOf.invoice.set(meta.invoice_id || meta.check_id, p);
    else if (p.booking_id || meta.booking_id) paymentOf.booking.set(p.booking_id || meta.booking_id, p);
    else if (meta.type === 'plan_payment' && meta.request_id) paymentOf.plan.set(meta.request_id, p);
  }
  const packs = payments.filter((p) => p.payment_type === 'package_payment');
  const packOf = new Map(packs.map((p) => [p.id, p]));
  for (const credit of await readByIds(packs.map((p) => p.id), (ids) => supabaseAdmin.from('PackageCredit').select('id, payment_id').in('payment_id', ids))) {
    paymentOf.package.set(credit.id, packOf.get(credit.payment_id));
  }
  let tried = 0;
  for (const [kind, map] of Object.entries(paymentOf)) {
    const rows = await readByIds([...map.keys()], (ids) => supabaseAdmin.from(TABLE[kind]).select('id, receipt_emailed_at').in('id', ids));
    for (const row of rows.filter((r) => !marked(r, map.get(r.id)))) {
      await sendFor(kind, row.id);
      tried += 1;
    }
  }
  return tried;
}

module.exports = { sendFor, sweep };
