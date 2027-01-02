'use strict';

/**
 * Single-use pay-links and the standing counter QR (Wave A, spec section 4, modes 2 and 3). Both are "BusinessInvoice"
 * rows paid through invoicePayments, so capture, refunds, payouts and disputes are the invoices' own.
 *
 *  - A pay-link (https://pantopus.com/pay/<token>) is made by the business's finance staff for an amount, optionally
 *    emailed once to an address they typed. Its public page shows only the business and what is asked for: never the
 *    staff's label, the address it was sent to, or who (if anyone) is paying it. The payer signs in, then holds its
 *    checkout for 10 minutes (claim_pay_link_invoice): one payer at a time, and another payer's payment that could still
 *    go through is captured (if its card was approved) or cancelled at Stripe before anyone else may pay.
 *  - The counter QR (https://pantopus.com/pay/b/<username>) never writes a shared row: each signed-in customer who scans
 *    it starts a fresh invoice of their own for the amount they type, so two customers paying at once never meet.
 *  - Both can be paid without an account (services/guestCheckout.js): the same checkout and the same one payer at a time,
 *    with the guest known by their receipt token instead of an account.
 *  - A Crew Day's link (crewDayLinks) is at a pay-link's address and is paid as the counter is: by many, each in a row
 *    of their own.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { PANTOPUS_VERIFIED_STATUSES } = require('../../utils/businessConstants');
const shared = require('./shared');
const invoicePayments = require('./invoicePayments');
const orderPayment = require('./orderPayment');
const guestCheckout = require('../guestCheckout');

const stripeService = () => require('../../stripe/stripeService');

const PAY_LINK_MIN = 100;
const PAY_LINK_MAX = 1_000_000;
const COUNTER_MIN = 100;
const COUNTER_MAX = 200_000;
const HOLD_MINUTES = 10;
const EMAILS_PER_ADDRESS_PER_DAY = 5;
const EMAILS_PER_BUSINESS_PER_DAY = 40;
const DAY_MS = 24 * 60 * 60 * 1000;

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });

function webBase() {
  return String(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');
}
function payLinkUrl(token) {
  return `${webBase()}/pay/${token}`;
}
function counterUrl(username) {
  return `${webBase()}/pay/b/${encodeURIComponent(username)}`;
}

function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}
function hashEmail(email) {
  return crypto.createHash('sha256').update(normalizeEmail(email)).digest('hex');
}

// ── The business as a payer sees it ──────────────────────────

/** { id, name, username, logo_url, verified, place } for the public pages: never the owner, staff or an address. */
async function publicBusiness(businessUserId) {
  const [{ data: user }, { data: profile }] = await Promise.all([
    supabaseAdmin.from('User').select('id, name, username, profile_picture_url, account_type').eq('id', businessUserId).maybeSingle(),
    supabaseAdmin.from('BusinessProfile').select('verification_status, is_published, primary_location_id, counter_qr_tips_on')
      .eq('business_user_id', businessUserId).maybeSingle(),
  ]);
  if (!user || user.account_type !== 'business') return null;
  let place = null;
  let timezone = null;
  const { data: locations } = await supabaseAdmin.from('BusinessLocation').select('id, city, state, timezone, is_primary')
    .eq('business_user_id', businessUserId).eq('is_active', true).limit(10);
  const primary = (locations || []).find((l) => l.id === profile?.primary_location_id) || (locations || []).find((l) => l.is_primary) || (locations || [])[0];
  if (primary?.city) place = [primary.city, primary.state].filter(Boolean).join(', ');
  timezone = primary?.timezone || null;
  return {
    id: user.id,
    name: (user.name || user.username || 'A business').trim(),
    username: user.username || null,
    logo_url: user.profile_picture_url || null,
    verified: PANTOPUS_VERIFIED_STATUSES.has(profile?.verification_status),
    published: profile?.is_published === true,
    place,
    timezone,
    counter_qr_tips_on: profile?.counter_qr_tips_on === true,
  };
}

function publicStatus(invoice) {
  if (invoice.status === 'paid') return 'paid';
  if (invoice.status === 'void') return 'void';
  if (['sent', 'viewed', 'overdue'].includes(invoice.status)) return 'open';
  return 'unavailable';
}

/**
 * The pay page's preview of a pay-link, for anyone holding the link: the business, the lines, subtotal, tax, whether
 * it takes a tip, the due date and its status. With a signed-in viewer, also whether they can pay it now (and, if they
 * paid it, their paid screen). Never the staff's label, the address it was emailed to, or who else is paying it.
 */
async function preview(invoice, viewer = null, known = null) {
  const business = known || await publicBusiness(invoice.business_user_id);
  if (!business) return null;
  const status = publicStatus(invoice);
  const out = {
    business: { name: business.name, username: business.username, logo_url: business.logo_url, verified: business.verified, place: business.place },
    line_items: (Array.isArray(invoice.line_items) ? invoice.line_items : []).map((item) => ({
      description: String(item?.description || 'Item').slice(0, 255), quantity: Number(item?.quantity || 1),
      amount_cents: Number(item?.amount_cents || 0), amount_text: shared.money(Number(item?.amount_cents || 0) * Number(item?.quantity || 1)),
    })),
    subtotal_cents: invoice.subtotal_cents,
    subtotal_text: shared.money(invoice.subtotal_cents),
    tax_cents: invoice.tax_cents || 0,
    tax_text: invoice.tax_cents ? shared.money(invoice.tax_cents) : null,
    // What is asked before any tip: the subtotal and its tax.
    total_cents: invoice.subtotal_cents + (invoice.tax_cents || 0),
    total_text: shared.money(invoice.subtotal_cents + (invoice.tax_cents || 0)),
    tips_on: Boolean(invoice.tips_on),
    memo: invoice.memo || null,
    due_date: invoice.due_date ? String(invoice.due_date).slice(0, 10) : null,
    status,
    // Void because what was paid went back, not because it was called off.
    ...(status === 'void' && invoicePayments.wasPaid(invoice) ? { refunded: true } : {}),
  };
  if (!viewer) {
    // `sign_in_required` is what pages made before guest checkout read; `guest_checkout` says whether it is still so.
    return { ...out, sign_in_required: status === 'open', ...(status === 'open' ? {
      guest_checkout: { available: guestCheckout.available() && !invoice.recipient_user_id }, pay: invoicePayments.quote(invoice, business.name),
    } : {}) };
  }
  if (invoicePayments.wasPaid(invoice)) {
    if (invoice.recipient_user_id === viewer.id) out.paid_screen = await paidScreen(invoice, business);
    return out;
  }
  if (status !== 'open') return out;
  out.pay = invoicePayments.quote(invoice, business.name);
  const heldByOther = (invoice.checkout_payer_id || invoice.guest_token_hash) && invoice.checkout_payer_id !== viewer.id
    && Date.parse(invoice.checkout_hold_until) > Date.now();
  out.checkout = heldByOther
    ? { state: 'held_by_someone_else', text: 'Someone else is completing this payment right now. Try again in a few minutes.' }
    : { state: 'available' };
  if (await shared.isBusinessInsider(invoice.business_user_id, viewer.id)) {
    out.checkout = { state: 'own_business', text: shared.OWN_BUSINESS.error };
  }
  return out;
}

/**
 * What the payer of a paid invoice can do about a review of the business (Growth G2.3): `eligible` with the `post` to
 * send back to POST /api/reviews, or `already_reviewed`. Null when there is nothing to say, or it couldn't be read.
 * The paid screen and the payer's own invoice read (the apps) carry it.
 */
async function reviewFor(invoice, businessName = null) {
  let review = null;
  if (!invoice?.recipient_user_id || !invoice.id) return review;
  try {
    const businessReviews = require('../businessReviews');
    const elig = await businessReviews.eligible({
      userId: invoice.recipient_user_id,
      businessUserId: invoice.business_user_id,
    });
    if (elig?.status === 200 && elig.body) {
      const openings = elig.body.eligible || [];
      const opening = openings.find((item) => item?.post?.invoice_id === String(invoice.id))
        || (invoice.quote_id ? openings.find((item) => item?.post?.quote_id === String(invoice.quote_id)) : null);
      if (opening && opening.post) {
        review = {
          eligible: true,
          post: opening.post,
          invoice_id: String(invoice.id),
          prompt: opening.prompt || `How was ${businessName || 'this business'}?`,
          detail_text: opening.detail_text || null,
          paid_customer: Boolean(opening.paid_customer),
          already_reviewed: false,
        };
      } else if (elig.body.my_review?.paid_customer) {
        // Only a review marked as a paying customer's: the screens say "Your verified paying-customer review is live".
        review = {
          eligible: false,
          post: null,
          invoice_id: String(invoice.id),
          prompt: null,
          detail_text: null,
          paid_customer: true,
          already_reviewed: true,
        };
      }
    }
  } catch (err) {
    logger.warn('payLinks.review_check_failed', { invoiceId: invoice.id, error: err.message });
  }
  return review;
}

/** Where a guest writes when something is wrong: the business's own public email, or Pantopus support when it has none. */
async function problemMailto(businessUserId, businessName, reference) {
  const { data } = await supabaseAdmin.from('BusinessProfile').select('public_email').eq('business_user_id', businessUserId).maybeSingle();
  const { businessContactEmail } = require('../businessClaim/internalEmail');
  const to = businessContactEmail(null, data?.public_email) || process.env.SUPPORT_EMAIL || 'support@pantopus.com';
  return `mailto:${to}?subject=${encodeURIComponent(`Payment to ${businessName || 'your business'}, reference ${reference}`)}`;
}

/** C2, the green paid screen: what was paid, by whom (first name and initial), when, and the receipt. */
async function paidScreen(invoice, business = null) {
  const biz = business || await publicBusiness(invoice.business_user_id);
  const { data: payment } = invoice.payment_id
    ? await supabaseAdmin.from('Payment').select('amount_total, refunded_amount, payment_status, captured_at, metadata').eq('id', invoice.payment_id).maybeSingle()
    : { data: null };
  const when = new Date(invoice.paid_at || payment?.captured_at || Date.now());
  const zone = biz?.timezone || 'America/Los_Angeles';
  let paidText;
  try {
    const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' }).format(when);
    const time = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(when);
    paidText = `${day} · ${time}`;
  } catch (_) {
    paidText = when.toISOString().slice(0, 16).replace('T', ' ');
  }
  const returnedRefunds = require('../returnedRefunds');
  // What reached them, when their bank sent a refund back.
  const back = returnedRefunds.payerReads(payment?.refunded_amount, payment?.refunded_amount > 0 ? (await returnedRefunds.shownFor([invoice.payment_id])).get(invoice.payment_id) : null);
  const state = payment?.payment_status === 'refunded_full' ? 'refunded' : 'paid';
  const priced = invoicePayments.quote(invoice, biz?.name);
  const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
  const receiptId = payment?.metadata?.receipt_mail_id || null;
  const review = state === 'paid' ? await reviewFor(invoice, biz?.name) : null;
  const reference = String(invoice.id).slice(0, 8).toUpperCase();
  // A guest has no account to file a receipt in, review from or chat with: theirs says who paid, and writes by email.
  const guest = !invoice.recipient_user_id && Boolean(invoice.guest_token_hash);
  const payer = guest ? guestCheckout.guestShortName(invoice.guest_name).replace(/^A guest$/, 'Guest') : await shared.payerShortName(invoice.recipient_user_id);
  return {
    state,
    amount_cents: invoice.total_cents,
    amount_text: `Paid ${shared.money(invoice.total_cents)}`,
    payer: shared.withHouse(invoice, payer),
    paid_text: paidText,
    business_name: biz?.name || 'the business',
    method_text: payment?.metadata?.method_text || 'Card',
    lines: priced.lines,
    show_staff_text: invoicePayments.isCrewDay(invoice) ? 'Show this to the crew' : 'Show this to the staff',
    receipt: isLaunchFeatureEnabled('mailbox') && !guest ? { text: 'Receipt saved in Pantopus Mail', link: receiptId ? `/app/mailbox/${receiptId}` : null } : null,
    ...(review ? { review } : {}),
    ...(back.cents || back.note ? { refunded_cents: back.cents,
      refunded_text: [back.cents ? `${biz?.name || 'The business'} refunded ${shared.money(back.cents)}` : null, back.note].filter(Boolean).join('. ') } : {}),
    problem: {
      text: "Something's wrong with this payment",
      business_user_id: invoice.business_user_id,
      business_username: biz?.username || null,
      ...(guest ? { mailto: await problemMailto(invoice.business_user_id, biz?.name, reference) } : {}),
      prefill: `Hi, about my payment of ${shared.money(invoice.total_cents)} on ${paidText} (reference ${reference}): `,
    },
    reference,
    // What the signed-in payer opens its receipt with.
    ...(guest ? {} : { invoice_id: invoice.id }),
  };
}

// ── Finding a pay-link ───────────────────────────────────────

async function byToken(token) {
  const value = String(token || '');
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(value)) return null;
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('*').eq('pay_link_token', value).maybeSingle();
  if (error) throw fail(503, 'PAY_LINK_UNAVAILABLE', "We couldn't load this payment link. Please try again.");
  if (!data || data.plan_post_id) return null;
  return data;
}

// ── Holding the checkout ─────────────────────────────────────

const CLAIM_REFUSALS = {
  already_paid: [409, 'already_paid', 'This has already been paid.'],
  void: [410, 'void', 'This payment request was cancelled by the business.'],
  checkout_in_progress: [409, 'checkout_in_progress', 'Someone else is completing this payment right now. Try again in a few minutes.'],
  own_business: [400, 'OWN_BUSINESS', "You can't pay your own business."],
  blocked: [404, 'unavailable', "This payment link isn't available."],
  unavailable: [404, 'unavailable', "This payment link isn't available."],
  not_found: [404, 'unavailable', "This payment link isn't available."],
  invalid: [400, 'invalid', "This payment link isn't available."],
};

/**
 * The viewer holds the pay-link's checkout for 10 minutes (or refreshes their hold). Another payer's payment that could
 * still go through is settled with Stripe first: captured if its card was approved (then this one is already paid), or
 * cancelled. Answers the invoice as it now stands.
 */
async function claim(invoiceId, viewer) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = viewer.guest ? await supabaseAdmin.rpc('claim_pay_link_invoice_guest', {
      p_invoice_id: invoiceId, p_token_hash: viewer.guest.hash, p_email: viewer.guest.email, p_name: viewer.guest.name, p_hold_minutes: HOLD_MINUTES,
    }) : await supabaseAdmin.rpc('claim_pay_link_invoice', {
      p_invoice_id: invoiceId, p_payer_id: viewer.id, p_hold_minutes: HOLD_MINUTES,
    });
    if (error || !data) throw fail(503, 'PAY_LINK_UNAVAILABLE', "We couldn't start this payment. Please try again.");
    if (data.ok) return data.invoice;
    if (data.error !== 'release_required') {
      const [status, code, message] = CLAIM_REFUSALS[data.error] || CLAIM_REFUSALS.unavailable;
      throw fail(status, code, message);
    }
    // Another payer's payment is still alive, and their hold ran out. Stripe says what it is.
    const result = await invoicePayments.finalize(invoiceId, { source: 'claim' });
    if (result.outcome === 'paid') throw fail(...CLAIM_REFUSALS.already_paid);
    const { data: other } = await supabaseAdmin.from('Payment').select('id, payment_status').eq('id', data.payment_id).maybeSingle();
    if (other && ['authorize_pending', 'authorization_failed'].includes(other.payment_status)) {
      try {
        await stripeService().cancelAuthorization(other.id);
      } catch (err) {
        logger.warn('payLinks.other_payment_not_released', { invoiceId, paymentId: other.id, error: err.message });
        throw fail(...CLAIM_REFUSALS.checkout_in_progress);
      }
    } else if (other && other.payment_status !== 'canceled') {
      throw fail(...CLAIM_REFUSALS.checkout_in_progress);
    }
  }
  throw fail(...CLAIM_REFUSALS.checkout_in_progress);
}

// ── Making a pay-link ────────────────────────────────────────

/**
 * Whether an email may go to this address now: 'opted_out' (it asked this business for no payment requests),
 * 'too_many' (5 a day from every business together, or 40 a day from this one), or null.
 */
async function emailHeld(email, businessId) {
  const dayAgo = new Date(Date.now() - DAY_MS).toISOString();
  const [suppressed, toAddress, fromBusiness] = await Promise.all([
    supabaseAdmin.from('EmailSuppression').select('id').eq('email_hash', hashEmail(email))
      .eq('owner_type', 'business').eq('owner_id', businessId).maybeSingle(),
    supabaseAdmin.from('BusinessInvoice').select('id', { count: 'exact', head: true })
      .eq('recipient_email', normalizeEmail(email)).gt('created_at', dayAgo),
    supabaseAdmin.from('BusinessInvoice').select('id', { count: 'exact', head: true })
      .eq('business_user_id', businessId).not('recipient_email', 'is', null).gt('created_at', dayAgo),
  ]);
  const failed = suppressed.error || toAddress.error || fromBusiness.error;
  if (failed) throw new Error(`Failed to check the address: ${failed.message}`);
  if (suppressed.data) return 'opted_out';
  if ((toAddress.count || 0) >= EMAILS_PER_ADDRESS_PER_DAY || (fromBusiness.count || 0) >= EMAILS_PER_BUSINESS_PER_DAY) return 'too_many';
  return null;
}

/**
 * Who a link is for, as the business wrote it, else the address that was typed for it. It stays when the email didn't go, so a link that was ever made
 * for one person never reads as one for everybody (moments/businessMoments.js madeForSomeone). Only the business sees it.
 */
const labelOf = (name, typed = null) => String(name || '').trim().slice(0, 120) || (typed ? String(typed).slice(0, 120) : null);
/** The label is an address, not a name somebody gave: another address takes its place. */
const isAddress = (label) => /^[^\s@]+@[^\s@]+$/.test(label || '');

/**
 * Makes a single-use pay-link for the business (the route has checked the switch, the staff member's finance.manage
 * and that the business is verified with a published page). Answers { invoice, email: { sent, reason? } }.
 * @param {{ id: string, bookingId: string, guestName?: string, balanceCents: number, soldType?: string, basis?: string, onMade: (invoice: object) => Promise<void> }} [bill]  the link is a booking's bill
 *   (scheduling/bookingMoney.payLinkBill): made with its id, so two taps make one, and put on its booking before it is sent
 * @param {string} [orderId]  the link asks for a shop order that is paid at pickup (orderPayment.js): the order says what, and a second ask answers the same link
 */
async function createPayLink({ businessId, actorId, lineItems, taxCents = 0, tipsOn = false, memo = null, dueDate = null,
  customerLabel = null, recipientEmail = null, clientRequestId = null, bill = null, orderId = null }) {
  const order = orderId ? await orderPayment.billOf({ businessId, orderId }) : null;
  const existingLink = order && await orderPayment.byLink(orderId);
  if (existingLink) return sendAgain(existingLink, recipientEmail);
  if (order) ({ line_items: lineItems, tax_cents: taxCents, memo } = order);
  const subtotal = lineItems.reduce((sum, item) => sum + item.amount_cents * (item.quantity || 1), 0);
  const total = subtotal + taxCents;
  if (total < PAY_LINK_MIN || total > PAY_LINK_MAX) {
    throw fail(422, 'VALIDATION', `A payment link can be ${shared.money(PAY_LINK_MIN)} to ${shared.money(PAY_LINK_MAX)}.`, { field: 'line_items' });
  }
  if (!(await shared.payoutAccountReady(businessId))) {
    throw fail(409, 'PAYOUTS_NOT_READY', 'Set up payouts for this business before sending payment links.');
  }
  const email = recipientEmail ? normalizeEmail(recipientEmail) : null;
  const id = bill ? bill.id : clientRequestId ? crypto.createHash('sha256')
    .update(`pantopus:business-pay-link:v1:${String(businessId).toLowerCase()}:${String(actorId).toLowerCase()}:${String(clientRequestId).toLowerCase()}`)
    .digest('hex').slice(0, 32) : null;
  const itemsKey = (items) => JSON.stringify((items || []).map((item) => [item.description, item.amount_cents, item.quantity || 1]));
  const sameRequest = (row) => itemsKey(row.line_items) === itemsKey(lineItems) && (row.tax_cents || 0) === taxCents
    && Boolean(row.tips_on) === Boolean(tipsOn) && (row.memo || null) === (memo || null)
    // Without an address: nothing was emailed yet, or it didn't go. Asked with one, it goes there now (sendAgain).
    && (!row.recipient_email || row.recipient_email === email);
  if (id && !bill) {
    const { data: existing } = await supabaseAdmin.from('BusinessInvoice').select('*').eq('id', id).maybeSingle();
    if (existing) {
      if (!sameRequest(existing)) throw fail(409, 'PAY_LINK_REQUEST_REUSED', 'This request was already used for a different payment link.');
      return sendAgain(existing, recipientEmail);
    }
  }
  const depositBasis = bill && shared.bookingBillBasis(bill);
  const basis = depositBasis || 'own';
  const held = email ? await emailHeld(email, businessId) : null;
  const priced = await stripeService().priceSale({
    businessUserId: businessId, soldType: depositBasis ? 'booking' : 'pay_link', amountCents: subtotal, basis, taxCents,
  }).catch(() => {
    if (bill) throw shared.paymentCheckFailed();
    return null;
  });
  const row = {
    business_user_id: businessId,
    recipient_user_id: null,
    line_items: lineItems,
    subtotal_cents: subtotal,
    tax_cents: taxCents,
    tips_on: Boolean(tipsOn),
    fee_cents: priced?.platformFeeCents ?? 0,
    fee_basis: basis,
    total_cents: total,
    currency: 'usd',
    status: 'sent',
    due_date: dueDate || null,
    memo: memo || null,
    customer_label: labelOf(customerLabel, email || bill?.guestName),
    // The address it went to, or is going to now.
    recipient_email: held ? null : email,
    pay_link_token: newToken(),
    way_in: 'pay_link',
    started_by: 'business',
    ...(order ? { business_order_id: order.business_order_id } : {}),
  };
  const { data: invoice, error } = await (id
    ? supabaseAdmin.from('BusinessInvoice').upsert({ ...row, id }, { onConflict: 'id', ignoreDuplicates: true })
    : supabaseAdmin.from('BusinessInvoice').insert(row)).select().maybeSingle();
  // Asked twice at once for one order: the other one made the link.
  const other = order && error?.code === '23505' ? await orderPayment.byLink(orderId) : null;
  if (other) return sendAgain(other, recipientEmail);
  if (error) throw new Error(`Failed to make the payment link: ${error.message}`);
  if (!invoice) {
    const { data: raced } = await supabaseAdmin.from('BusinessInvoice').select('*').eq('id', id).maybeSingle();
    if (bill && raced && raced.status !== 'void') {
      await bill.onMade(raced);
      return { invoice: raced, email: { sent: Boolean(raced.recipient_email), repeated: true } };
    }
    if (bill) throw fail(409, 'BOOKING_CHANGED', 'This booking just changed. Reload to see it.');
    if (raced && sameRequest(raced)) return sendAgain(raced, recipientEmail);
    throw fail(409, 'PAY_LINK_REQUEST_REUSED', 'This request was already used for a different payment link.');
  }
  if (bill) {
    try {
      await bill.onMade(invoice);
    } catch (err) {
      await shared.voidUnlinkedBookingBill(bill.bookingId, businessId, invoice.id);
      throw err;
    }
  }
  if (!email) return { invoice, email: { sent: false } };
  if (held) return { invoice, email: { sent: false, reason: held, text: NOT_EMAILED[held] || NOT_EMAILED.limit } };
  return firstEmail(invoice);
}

const UNPAID_LINK = ['sent', 'viewed', 'overdue'];
const NOT_EMAILED = {
  opted_out: 'Not emailed: that address asked not to get payment requests from this business. Share the link another way.',
  sent_elsewhere: 'Not emailed: this link already went to another address. Share the link another way.',
  limit: 'Not emailed: that address has had enough payment requests today. Share the link another way.',
};

/**
 * Emails a link to the address that was just put on it. When it didn't go, the address is taken off again, so that the next press tries it, or
 * another address. Until then nobody else sends this link: sendAgain takes only one without an address.
 */
async function firstEmail(invoice) {
  const email = await sendPayLinkEmail(invoice);
  if (email.sent) return { invoice, email };
  const { data: was, error } = await supabaseAdmin.from('BusinessInvoice').update({ recipient_email: null })
    .eq('id', invoice.id).eq('recipient_email', invoice.recipient_email).select().maybeSingle();
  if (error) logger.warn('payLinks.address_kept', { invoiceId: invoice.id, error: error.message });
  return { invoice: was || invoice, email };
}

/**
 * A link that is there already, asked for again. With an address, one that went nowhere yet is sent there now, once however often it is
 * asked. It goes to one address only, so that asking again never mails people anew. Answers as createPayLink.
 */
async function sendAgain(invoice, typed) {
  const email = typed ? String(typed).trim().toLowerCase() : null;
  if (!email || email === invoice.recipient_email) return { invoice, email: { sent: Boolean(invoice.recipient_email), repeated: true } };
  const held = invoice.recipient_email ? 'sent_elsewhere' : await emailHeld(email, invoice.business_user_id);
  if (held) {
    if (!invoice.customer_label) {
      const { error } = await supabaseAdmin.from('BusinessInvoice').update({ customer_label: labelOf(null, email) }).eq('id', invoice.id).is('customer_label', null);
      if (error) throw new Error(`Failed to save who the link is for: ${error.message}`);
    }
    return { invoice, email: { sent: false, repeated: true, reason: held, text: NOT_EMAILED[held] || NOT_EMAILED.limit } };
  }
  const { data, error } = await supabaseAdmin.from('BusinessInvoice')
    .update({ recipient_email: email, ...(!invoice.customer_label || isAddress(invoice.customer_label) ? { customer_label: labelOf(null, email) } : {}) }).eq('id', invoice.id)
    .in('status', UNPAID_LINK).is('recipient_email', null).select().maybeSingle();
  if (error) throw new Error(`Failed to save the link's address: ${error.message}`);
  if (!data) {
    const now = (invoice.business_order_id ? await orderPayment.byLink(invoice.business_order_id)
      : (await supabaseAdmin.from('BusinessInvoice').select('*').eq('id', invoice.id).maybeSingle()).data) || invoice;
    // Another press was first, and whether its e-mail goes isn't known yet; or the link asks for nothing any more.
    return { invoice: now, email: { sent: false, repeated: true, ...(UNPAID_LINK.includes(now.status) ? { reason: 'sending', text: 'This link is being emailed right now.' } : {}) } };
  }
  const made = await firstEmail(data);
  return { ...made, email: { ...made.email, repeated: true } };
}

async function sendPayLinkEmail(invoice, { isReminder = false } = {}) {
  try {
    const business = await publicBusiness(invoice.business_user_id);
    const link = payLinkUrl(invoice.pay_link_token);
    const sent = await require('../emailService').sendPayLinkEmail({
      toEmail: invoice.recipient_email,
      businessName: business?.name,
      verified: business?.verified,
      amountText: shared.money(invoice.total_cents),
      memo: invoice.memo,
      dueText: invoice.due_date ? new Date(invoice.due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : null,
      isReminder,
      link,
      stopLink: `${link}?stop_emails=1`,
      oneClickStopLink: `${webBase()}/api/pay-links/${invoice.pay_link_token}/stop-emails`,
    });
    return sent?.success ? { sent: true } : { sent: false, reason: 'email_unavailable', text: "We couldn't email it right now. Share the link instead." };
  } catch (err) {
    logger.warn('payLinks.email_failed', { invoiceId: invoice.id, error: err.message });
    return { sent: false, reason: 'email_unavailable', text: "We couldn't email it right now. Share the link instead." };
  }
}

/**
 * "Don't send me payment requests": the address this link was emailed to gets no more from this business. Answers
 * true whether it was just added or already there; false for a link that was never emailed.
 */
async function stopEmails(invoice) {
  if (!invoice?.recipient_email) return false;
  const scope = { email_hash: hashEmail(invoice.recipient_email), owner_type: 'business', owner_id: invoice.business_user_id };
  const { data: existing } = await supabaseAdmin.from('EmailSuppression').select('id')
    .eq('email_hash', scope.email_hash).eq('owner_type', 'business').eq('owner_id', scope.owner_id).maybeSingle();
  if (!existing) await supabaseAdmin.from('EmailSuppression').insert({ ...scope, reason: 'pay_link_unsubscribe' });
  return true;
}

// ── The counter QR ───────────────────────────────────────────

async function businessByUsername(username) {
  const value = String(username || '').trim();
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(value)) return null;
  const { data } = await supabaseAdmin.from('User').select('id, account_type').ilike('username', value.replace(/[%_]/g, '\\$&'))
    .eq('account_type', 'business').limit(2);
  return data?.length === 1 ? data[0].id : null;
}

/** Whether a business takes counter payments now: its switch, verified with a published page, payouts ready. */
async function counterOpen(businessId, business) {
  const { isFeatureEnabled } = require('../featureFlagService');
  if (!(await isFeatureEnabled('business_pay_links', String(businessId)))) return false;
  if (!business?.verified || !business.published) return false;
  return Boolean(await shared.payoutAccountReady(businessId));
}

/** Of these published, verified businesses, which take counter payments now: counterOpen for a page of them, in a few reads. */
async function countersOpen(businessIds) {
  const open = new Set();
  if (!businessIds.length) return open;
  const { getFlag, isFeatureEnabled } = require('../featureFlagService');
  const flag = await getFlag('business_pay_links');
  if (!flag) return open;
  const accounts = await shared.readByIds(businessIds, (ids) => supabaseAdmin.from('StripeAccount').select('user_id, stripe_account_id')
    .in('user_id', ids).eq('charges_enabled', true).eq('payouts_enabled', true));
  const ready = accounts.filter((account) => account.stripe_account_id).map((account) => account.user_id);
  if (flag.enabled_globally) return new Set(ready);
  const users = await shared.readByIds(ready, (ids) => supabaseAdmin.from('User').select('id, role').in('id', ids));
  for (const user of users) if (await isFeatureEnabled('business_pay_links', user)) open.add(user.id);
  return open;
}

async function counterTipsOn(businessId, business) {
  if (!business?.counter_qr_tips_on) return false;
  const { isFeatureEnabled } = require('../featureFlagService');
  return isFeatureEnabled('business_invoice_tips', String(businessId));
}

function counterAmount(value) {
  const cents = Number(value);
  if (!Number.isSafeInteger(cents) || cents < COUNTER_MIN || cents > COUNTER_MAX) {
    throw fail(422, 'VALIDATION', `Enter ${shared.money(COUNTER_MIN)} to ${shared.money(COUNTER_MAX)}.`, { field: 'amount_cents' });
  }
  return cents;
}

/**
 * Whether a published business takes counter payments now, for its public page: the page can then show Pay without asking
 * for the counter. Null when it can't be read, so a page can still ask. Never throws.
 * @param {{ verification_status?: string, is_published?: boolean }} profile  its BusinessProfile row
 */
async function takesPayments(businessId, profile) {
  try {
    return await counterOpen(businessId, { verified: PANTOPUS_VERIFIED_STATUSES.has(profile?.verification_status), published: profile?.is_published === true });
  } catch (err) {
    logger.warn('payLinks.counter_unread', { businessId, error: err.message });
    return null;
  }
}

/** The counter page: the business, whether it takes payments now, its limits and whether it asks for a tip. */
async function counterPage(username, viewer = null) {
  const businessId = await businessByUsername(username);
  const business = businessId ? await publicBusiness(businessId) : null;
  if (!business) return null;
  const open = await counterOpen(businessId, business);
  const out = {
    business: { id: business.id, name: business.name, username: business.username, logo_url: business.logo_url, verified: business.verified, place: business.place },
    open,
    min_cents: COUNTER_MIN,
    max_cents: COUNTER_MAX,
    tips_on: open ? await counterTipsOn(businessId, business) : false,
    sign_in_required: open && !viewer,
    ...(viewer ? {} : { guest_checkout: { available: open && guestCheckout.available() } }),
  };
  if (open && viewer && await shared.isBusinessInsider(businessId, viewer.id)) {
    out.checkout = { state: 'own_business', text: shared.OWN_BUSINESS.error };
  }
  return out;
}

/** The bill of the customer's own order, if they pay one (orderPayment.js); what they were shown has to be its total. */
async function orderBill(businessId, orderId, customerId, amount) {
  const order = await orderPayment.billOf({ businessId, orderId, customerId });
  if (order.total_cents !== amount) throw fail(409, 'ORDER_TOTAL', `This order is ${shared.money(order.total_cents)}. Check it and pay again.`);
  return order;
}

/** The counter's quote for an amount the customer typed, or for their order (nothing saved): the server's lines and tip choices. */
async function counterQuote(businessId, { amountCents, tipCents = 0, offerRedemptionId = null, viewerId = null, orderId = null }) {
  const business = await publicBusiness(businessId);
  if (!business || !(await counterOpen(businessId, business))) throw fail(404, 'unavailable', "This business isn't taking payments here right now.");
  const amount = counterAmount(amountCents);
  const order = orderId && await orderBill(businessId, orderId, viewerId, amount);
  const draft = { subtotal_cents: amount, tax_cents: 0, ...(order || {}), discount_cents: 0, tips_on: await counterTipsOn(businessId, business), status: 'sent' };
  // A mail coupon the customer brought (Wave E): priced as the payment will be, nothing held yet.
  const coupon = offerRedemptionId && viewerId ? await invoicePayments.couponFor({
    line_items: [{ description: 'Payment', amount_cents: amount, quantity: 1 }], ...draft, business_user_id: businessId, way_in: 'counter_qr',
  }, viewerId, offerRedemptionId) : null;
  const tip = invoicePayments.checkedTip(invoicePayments.withCoupon(draft, coupon), tipCents);
  return invoicePayments.quote(draft, business.name, { tipCents: tip, coupon });
}

/**
 * Pays a row of the customer's own, made once for its id: the counter's, or a house's on a Crew Day's link
 * (crewDayLinks). Answers the payment sheet. `viewer` is their account, or a guest (guestCheckout.guestPayer), whose
 * invoice names nobody's account and is theirs by their receipt token. `reused` says whether the row already there is for
 * another payment; `corrected` is what they may put right by going back before they have paid.
 */
async function payOwnRow(row, viewer, { reused = () => false, corrected = {}, ...payment }) {
  const read = async () => (await supabaseAdmin.from('BusinessInvoice').select('*').eq('id', row.id).maybeSingle()).data;
  let invoice = await read();
  if (invoice && reused(invoice)) {
    throw fail(409, 'COUNTER_REQUEST_REUSED', 'This payment was already started for another amount. Start again.');
  }
  if (!invoice) {
    const { data, error } = await supabaseAdmin.from('BusinessInvoice').upsert({
      ...row,
      recipient_user_id: viewer.id,
      ...(viewer.guest ? { guest_email: viewer.guest.email, guest_name: viewer.guest.name, guest_token_hash: viewer.guest.hash } : {}),
      currency: 'usd',
      status: 'viewed',
      way_in: 'counter_qr',
      started_by: 'customer',
    }, { onConflict: 'id', ignoreDuplicates: true }).select().maybeSingle();
    if (error?.code === '23505' && row.business_order_id) throw fail(409, 'PAYMENT_IN_PROGRESS', 'This order is being paid right now. Check back in a moment.');
    if (error) throw new Error(`Failed to start the counter payment: ${error.message}`);
    invoice = data || await read();
  }
  if (invoice.status === 'paid') throw fail(409, 'ALREADY_PAID', 'This payment already went through.', { invoice_id: invoice.id });
  const sheet = await invoicePayments.startPayment(invoice, viewer, payment);
  // They went back to correct their email: the receipt, and the link that saves it, go to the new one.
  const now = { ...corrected, ...(viewer.guest ? { guest_email: viewer.guest.email, guest_name: viewer.guest.name } : {}) };
  if (Object.keys(now).some((key) => (invoice[key] || null) !== (now[key] || null))) {
    let save = supabaseAdmin.from('BusinessInvoice').update(now).eq('id', invoice.id).is('paid_at', null);
    save = viewer.guest ? save.eq('guest_token_hash', viewer.guest.hash) : save.eq('recipient_user_id', viewer.id);
    const { error } = await save;
    if (error) throw new Error(`Failed to save the payer's details: ${error.message}`);
  }
  return { ...sheet, invoice_id: invoice.id };
}

/**
 * A customer pays the business at its counter: a fresh invoice of their own (never a shared row), then the payment sheet.
 * A retry with the same client_request_id answers the same invoice; for an order of theirs (`orderId`), every try does.
 */
async function startCounter({ businessId, viewer, amountCents, memo = null, tipCents = 0, expectedTotalCents = null, clientRequestId, offerRedemptionId = null, orderId = null }) {
  const business = await publicBusiness(businessId);
  if (!business || !(await counterOpen(businessId, business))) throw fail(404, 'unavailable', "This business isn't taking payments here right now.");
  if (await shared.isBusinessInsider(businessId, viewer.id)) throw fail(400, shared.OWN_BUSINESS.code, shared.OWN_BUSINESS.error);
  const { isBlocked } = require('../blockService');
  if (viewer.id && await isBlocked(viewer.id, businessId)) throw fail(404, 'unavailable', "This business isn't taking payments here right now.");
  const amount = counterAmount(amountCents);
  const order = orderId && await orderBill(businessId, orderId, viewer.id, amount);
  const begun = order && await orderPayment.atCounter(orderId, viewer.id);
  const note = order ? order.memo : memo ? String(memo).trim().slice(0, 60) : '';
  const id = begun ? begun.id : crypto.createHash('sha256')
    .update(`pantopus:counter-pay:v1:${String(businessId).toLowerCase()}:${viewer.guest ? `guest-${viewer.guest.ref}` : String(viewer.id).toLowerCase()}:${String(clientRequestId).toLowerCase()}`)
    .digest('hex').slice(0, 32);
  return payOwnRow({
    id,
    business_user_id: businessId,
    line_items: [{ description: note || 'Payment', amount_cents: amount, quantity: 1 }],
    subtotal_cents: amount,
    tax_cents: 0,
    tips_on: await counterTipsOn(businessId, business),
    fee_cents: 0,
    fee_basis: 'own',
    total_cents: amount,
    memo: note || null,
    ...(order || {}),
  }, viewer, {
    tipCents, expectedTotalCents, offerRedemptionId, reused: (invoice) => invoice.subtotal_cents + (invoice.tax_cents || 0) !== amount || (invoice.memo || '') !== note || (invoice.business_order_id || null) !== (orderId || null),
  });
}

module.exports = {
  PAY_LINK_MIN, PAY_LINK_MAX, COUNTER_MIN, COUNTER_MAX, HOLD_MINUTES, takesPayments,
  payLinkUrl, counterUrl, newToken, publicBusiness, preview, paidScreen, problemMailto, reviewFor, byToken, claim, createPayLink, sendAgain, isAddress, sendPayLinkEmail, stopEmails,
  counterPage, counterOpen, countersOpen, counterQuote, startCounter, payOwnRow, businessByUsername, emailHeld,
};
