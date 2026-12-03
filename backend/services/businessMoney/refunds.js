'use strict';

/**
 * A business refunds what it was paid (Wave A, spec section 5): a named invoice, a pay-link or counter payment, a
 * booking or a session package, in full or in part, until the payment is paid out. Plans keep their own refund route
 * (planChecks.refund), which ends in the same engine. A task's payment (gig_id set) never comes here.
 *
 *   - Only the business's finance staff (finance.manage) refund, and only a payment made to or for this business.
 *   - Until the payout: once the money has gone to the business (transfer_completed_at), a refund is Pantopus support's
 *     (W3), so no business is left owing Pantopus.
 *   - Never while the payment is disputed (unless the business won the dispute).
 *   - A part leaves the tip alone: up to what is left less the tip. All that is left returns the tip too.
 *   - A package: all of it only while no session was used; a part only up to the unused sessions' value, and those
 *     sessions are taken back under the credit's row lock before the money moves (given back if the refund fails).
 *   - Every refund goes through paymentRefundService (one frozen operation per request id, recorded only from Stripe's
 *     own receipt). A part re-prices the business's share on what the customer paid in the end
 *     (repriceAfterPartialRefund) before any payout may take it.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('./shared');

const stripeService = () => require('../../stripe/stripeService');

const REPRICEABLE = ['plan_spot', 'plan_bill', 'invoice', 'pay_link', 'booking', 'package'];
const REFUNDABLE_KINDS = ['invoice', 'pay_link', 'booking', 'package'];
const OPEN_STATES = ['captured_hold', 'refunded_partial'];
const MIN_REFUND_CENTS = 50;

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });

function uuidFrom(key) {
  const h = crypto.createHash('sha256').update(key).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** A business payment whose share is re-priced after a partial refund: never a task's (gig_id set). */
function isBusinessRepriceablePayment(payment) {
  return Boolean(payment) && !payment.gig_id && REPRICEABLE.includes(payment.sold_type);
}

/** What was sold: the sold_type, or what older rows say about themselves. */
function kindOf(payment) {
  if (payment.sold_type) return payment.sold_type;
  if (payment.payment_type === 'booking_payment') return 'booking';
  if (payment.payment_type === 'package_payment') return 'package';
  if (payment.metadata?.type === 'invoice_payment') return 'invoice';
  return null;
}

function businessOf(payment) {
  return payment.metadata?.business_user_id || payment.payee_id;
}

/**
 * The business's share of a payment refunded in part, re-priced on what the customer paid in the end (spec 3C,
 * contract 10.4). Pure. The tip and the pass-through tax stay whole (a part never takes them back), so the sale left is
 * what was paid less the tip and the tax. Pantopus's percent is on that sale (fee_pct; on an older row that never
 * stored it, the fee it took, in proportion). Where the business pays the card fee, its share follows what was paid:
 * round(fee × paid ÷ charged); where Pantopus pays the sale's fee, the business keeps paying only the tip's share,
 * round(fee × tip ÷ charged). Pantopus absorbs the rest.
 */
function repricedShare(payment) {
  const charged = payment.amount_total;
  const paidEnd = charged - (payment.refunded_amount || 0);
  const tip = Math.min(payment.tip_cents || 0, paidEnd);
  const tax = Math.min(Number(payment.metadata?.tax_cents || 0), paidEnd - tip);
  const saleEnd = paidEnd - tip - tax;
  let platformFeeCents;
  if (payment.fee_pct !== null && payment.fee_pct !== undefined) {
    platformFeeCents = Math.floor((saleEnd * Number(payment.fee_pct)) / 100);
  } else {
    const originalFee = Number(payment.metadata?.original_platform_fee_cents ?? payment.amount_platform_fee ?? 0);
    const originalSale = charged - (payment.tip_cents || 0) - Number(payment.metadata?.tax_cents || 0);
    platformFeeCents = originalSale > 0 ? Math.floor((originalFee * saleEnd) / originalSale) : 0;
  }
  const cardFee = Number(payment.metadata?.card_fee_cents ?? payment.amount_processing_fee ?? 0);
  let businessCardFeeCents = 0;
  if (payment.metadata?.card_fee_by === 'business') businessCardFeeCents = Math.round((cardFee * paidEnd) / charged);
  else if (payment.metadata?.tip_card_fee_by === 'business' && tip > 0) businessCardFeeCents = Math.round((cardFee * tip) / charged);
  const toPayeeCents = paidEnd - platformFeeCents - businessCardFeeCents;
  if (toPayeeCents < 0) throw new Error('The re-priced share is below zero');
  return { paidEndCents: paidEnd, saleEndCents: saleEnd, platformFeeCents, businessCardFeeCents, toPayeeCents };
}

function cardFeeOwedByBusiness(payment) {
  return payment.metadata?.card_fee_by === 'business'
    || (payment.metadata?.tip_card_fee_by === 'business' && (payment.tip_cents || 0) > 0);
}

/**
 * After part of a business payment came back, its share is re-priced for exactly the amount refunded
 * (metadata.repriced_refunded_amount), and only such a share is ever paid out
 * (business_payment_release_after_partial_refund). Answers the payment. Throws while the card fee isn't reported yet;
 * the payout job tries again next hour.
 */
async function repriceAfterPartialRefund(paymentId) {
  let { data: payment } = await supabaseAdmin.from('Payment').select('*').eq('id', paymentId).maybeSingle();
  if (!isBusinessRepriceablePayment(payment)) return payment;
  if (payment.payment_status !== 'refunded_partial' || !(payment.refunded_amount > 0)) return payment;
  if (String(payment.metadata?.repriced_refunded_amount ?? '') === String(payment.refunded_amount)) return payment;
  if (cardFeeOwedByBusiness(payment) && !payment.metadata?.card_fee_reported_at) {
    payment = (await stripeService().settleCardFeeShare(paymentId)) || payment;
    if (!payment.metadata?.card_fee_reported_at) throw new Error('The card fee is not reported yet');
  }
  const priced = repricedShare(payment);
  const { data, error } = await supabaseAdmin.from('Payment').update({
    amount_platform_fee: priced.platformFeeCents,
    amount_to_payee: priced.toPayeeCents,
    metadata: {
      ...(payment.metadata || {}),
      repriced_refunded_amount: payment.refunded_amount,
      business_card_fee_cents: priced.businessCardFeeCents,
      original_platform_fee_cents: payment.metadata?.original_platform_fee_cents ?? payment.amount_platform_fee,
      original_to_payee_cents: payment.metadata?.original_to_payee_cents ?? payment.amount_to_payee,
    },
  }).eq('id', paymentId).eq('refunded_amount', payment.refunded_amount).select().maybeSingle();
  if (error) throw new Error(`Failed to re-price the payment: ${error.message}`);
  return data || payment;
}

// ── What can be refunded ─────────────────────────────────────

async function packageCreditOf(payment) {
  if (kindOf(payment) !== 'package') return null;
  const { data, error } = await supabaseAdmin.from('PackageCredit').select('*').eq('payment_id', payment.id).maybeSingle();
  if (error) throw fail(503, 'REFUND_CHECK_UNAVAILABLE', "We couldn't check this package. Please try again.");
  return data;
}

/** Sessions taken back by this payment's earlier refunds (kept on the payment, one entry a refund request). */
function revokedSessions(payment) {
  return Object.values(payment.metadata?.package_refund_holds || {})
    .filter((h) => h && h.state !== 'restored').reduce((n, h) => n + Number(h.sessions || 0), 0);
}

/**
 * What the business may refund now: { can_refund, closed_reason?, left_cents, tip_cents, max_partial_cents,
 * can_partial, full_allowed, package? }. Pure over the rows read.
 */
function refundableOf(payment, credit = null) {
  const kind = kindOf(payment);
  const left = payment.amount_total - (payment.refunded_amount || 0);
  const tip = payment.tip_cents || 0;
  const base = { kind, left_cents: Math.max(0, left), tip_cents: tip };
  const closed = (reason, text) => ({ ...base, can_refund: false, can_partial: false, full_allowed: false, max_partial_cents: 0,
    closed_reason: reason, closed_text: text });
  if (payment.gig_id || !REFUNDABLE_KINDS.includes(kind)) return closed('not_business_payment', 'This payment is refunded from where it was made.');
  if (left <= 0 || payment.payment_status === 'refunded_full') return closed('refunded', 'This payment is already refunded.');
  // A disputed payment (even one the business won) is refunded by Pantopus support: the bank has been involved.
  if (payment.dispute_id) return closed('disputed', 'This payment was disputed, so a refund goes through Pantopus support.');
  if (payment.transfer_completed_at || !OPEN_STATES.includes(payment.payment_status)) {
    return closed('refund_window_closed', 'This payment has already been paid out. Contact Pantopus support to issue a post-payout refund.');
  }
  // A part needs a re-priceable row (one made with what it sold).
  let maxPartial = isBusinessRepriceablePayment(payment) ? left - tip : 0;
  let fullAllowed = true;
  let pkg = null;
  if (kind === 'package') {
    if (!credit) return closed('package_missing', 'This package can\'t be found. Contact Pantopus support.');
    const revoked = revokedSessions(payment);
    const used = Math.max(0, credit.total - credit.remaining - revoked);
    fullAllowed = used === 0;
    maxPartial = Math.min(maxPartial, Math.floor((payment.amount_total * credit.remaining) / credit.total));
    pkg = { total: credit.total, remaining: credit.remaining, used };
  }
  const canPartial = maxPartial >= MIN_REFUND_CENTS;
  if (!fullAllowed && !canPartial) return closed('sessions_used', 'Every session of this package was used.');
  return { ...base, can_refund: true, can_partial: canPartial, full_allowed: fullAllowed, max_partial_cents: canPartial ? maxPartial : 0,
    ...(pkg ? { package: pkg } : {}) };
}

/**
 * Sessions a package refund of `amount` takes back: every remaining one for all of it, else the sessions it is worth,
 * to the nearest whole session (never more than remain; a refund worth less than half a session takes none back).
 */
function sessionsFor(payment, credit, amount, full) {
  if (full) return credit.remaining;
  return Math.min(credit.remaining, Math.round((amount * credit.total) / payment.amount_total));
}

async function readPayment(paymentId) {
  const { data, error } = await supabaseAdmin.from('Payment').select('*').eq('id', paymentId).maybeSingle();
  if (error) throw fail(503, 'REFUND_CHECK_UNAVAILABLE', "We couldn't check this payment. Please try again.");
  return data;
}

async function saveHold(paymentId, requestId, hold) {
  const { data: fresh } = await supabaseAdmin.from('Payment').select('metadata').eq('id', paymentId).maybeSingle();
  const holds = { ...(fresh?.metadata?.package_refund_holds || {}), [requestId]: hold };
  const metadata = { ...(fresh?.metadata || {}), package_refund_holds: holds };
  // Once a refund recorded every revoked session, a partly refunded pack's credits stay usable for the rest.
  if (hold.state === 'done') metadata.package_revoked_for_refunded = hold.refunded_after;
  await supabaseAdmin.from('Payment').update({ metadata }).eq('id', paymentId);
}

/** A package refund went through: what was refunded is what its taken-back sessions cover (see paymentCoversCredit). */
async function stampRevoked(paymentId, refundedAfter) {
  const { data: fresh } = await supabaseAdmin.from('Payment').select('metadata').eq('id', paymentId).maybeSingle();
  await supabaseAdmin.from('Payment').update({ metadata: { ...(fresh?.metadata || {}), package_revoked_for_refunded: refundedAfter } })
    .eq('id', paymentId);
}

const HOLD_ORPHAN_MS = 10 * 60 * 1000;

/**
 * Sessions held for a package refund whose outcome is now known: a refund Stripe confirmed keeps them taken back; one
 * that failed, was cancelled, or was never reserved (10 minutes on) gives them back. Run before a refund and when the
 * business opens the payment, so a session is never lost to a refund that didn't happen. Never throws.
 */
async function settlePackageHolds(payment) {
  try {
    const holds = Object.entries(payment?.metadata?.package_refund_holds || {}).filter(([, h]) => h?.state === 'held');
    for (const [requestId, hold] of holds) {
      const { data: request } = await supabaseAdmin.from('PaymentRefundRequest').select('status').eq('id', requestId).maybeSingle();
      if (request?.status === 'succeeded') {
        const { data: now } = await supabaseAdmin.from('Payment').select('refunded_amount').eq('id', payment.id).maybeSingle();
        await saveHold(payment.id, requestId, { ...hold, state: 'done', refunded_after: now?.refunded_amount || 0 });
      } else if (['failed', 'canceled'].includes(request?.status) || (!request && Date.now() - Date.parse(hold.at) > HOLD_ORPHAN_MS)) {
        await giveBackSessions(payment.id, requestId, hold);
      }
    }
  } catch (err) {
    logger.warn('businessRefunds.holds_not_settled', { paymentId: payment?.id, error: err.message });
  }
}

// ── Refunding ────────────────────────────────────────────────

/**
 * Refunds a business payment. `amountCents` null (or all that is left) is all of it. Answers { refund, payment,
 * refundable }. Throws errors with statusCode/code/message safe to show.
 */
async function refundBusinessPayment({ businessId, paymentId, amountCents = null, reason = 'requested_by_customer', note = null,
  clientRequestId, actorId, expectedRefundedCents = null }) {
  let payment = await readPayment(paymentId);
  if (!payment || String(businessOf(payment)).toLowerCase() !== String(businessId).toLowerCase()) {
    throw fail(404, 'NOT_FOUND', 'Payment not found.');
  }
  if (payment.metadata?.package_refund_holds) {
    await settlePackageHolds(payment);
    payment = await readPayment(paymentId);
  }
  // A refund already made with this request id answers again (the same frozen operation), whatever happened since.
  const requestId = uuidFrom(`business-refund:v1:${payment.id}:${String(clientRequestId).toLowerCase()}`);
  const { data: priorRequest } = await supabaseAdmin.from('PaymentRefundRequest')
    .select('id, status, requested_amount, reason, description').eq('id', requestId).maybeSingle();
  // A new refund asked from a screen that no longer shows what was refunded (one went through, then its answer was
  // lost) is refused, so a retry under a fresh id can't refund twice. A retry of the same request is answered as above.
  if (!priorRequest && expectedRefundedCents !== null && expectedRefundedCents !== undefined
    && Number(expectedRefundedCents) !== (payment.refunded_amount || 0)) {
    throw fail(409, 'REFUND_STATE_CHANGED', 'This payment changed since you opened it. Check what was refunded and try again.');
  }
  const credit = await packageCreditOf(payment);
  const refundable = refundableOf(payment, credit);
  if (!priorRequest && !refundable.can_refund) {
    const status = refundable.closed_reason === 'refund_window_closed' || refundable.closed_reason === 'disputed' ? 409 : 422;
    throw fail(status, refundable.closed_reason, refundable.closed_text);
  }

  const left = refundable.left_cents;
  // A retry repeats the first attempt exactly (its amount, reason and note), whatever was refunded since.
  let amount = priorRequest ? priorRequest.requested_amount
    : (amountCents === null || amountCents === undefined ? null : Number(amountCents));
  if (!priorRequest && amount !== null) {
    if (!Number.isSafeInteger(amount) || amount < MIN_REFUND_CENTS || amount > left) {
      throw fail(422, 'VALIDATION', `Refund ${shared.money(MIN_REFUND_CENTS)} up to ${shared.money(left)}.`, { field: 'amount_cents' });
    }
    if (amount === left) amount = null;
  }
  if (!priorRequest && amount !== null) {
    if (!refundable.can_partial) {
      throw fail(422, 'PARTIAL_UNAVAILABLE', refundable.kind === 'package' ? 'Every unused session of this package is spoken for.'
        : 'This payment can be refunded in full only.', { field: 'amount_cents' });
    }
    if (amount > refundable.max_partial_cents) {
      throw fail(422, 'VALIDATION', refundable.kind === 'package'
        ? `A part can be up to ${shared.money(refundable.max_partial_cents)}, the value of the unused sessions.`
        : `A partial refund can be up to ${shared.money(refundable.max_partial_cents)}; the tip stays with the business unless you refund the payment in full.`,
      { field: 'amount_cents' });
    }
  }
  if (!priorRequest && amount === null && !refundable.full_allowed) {
    throw fail(422, 'SESSIONS_USED', 'Some sessions of this package were used, so it can be refunded only for the unused ones.', { field: 'amount_cents' });
  }

  // A package's sessions are taken back first, under the credit's row lock.
  const holdOf = payment.metadata?.package_refund_holds?.[requestId] || null;
  let hold = holdOf;
  if (credit && !hold && !priorRequest) {
    const sessions = sessionsFor(payment, credit, amount ?? left, amount === null);
    if (sessions > 0) {
      const { data, error } = await supabaseAdmin.rpc('lock_package_credit_for_refund', { p_credit_id: credit.id, p_sessions_to_revoke: sessions });
      if (error) throw fail(503, 'REFUND_CHECK_UNAVAILABLE', "We couldn't hold this package's sessions. Please try again.");
      if (data?.error === 'sessions_used') throw fail(409, 'SESSIONS_USED', 'Those sessions were just used. Open the payment again.');
      if (data?.error) throw fail(409, 'PACKAGE_CHANGED', 'This package changed. Open the payment again.');
      hold = { credit_id: credit.id, sessions, state: 'held', at: new Date().toISOString() };
      await saveHold(payment.id, requestId, hold);
    }
  }

  const refunds = require('../paymentRefundService');
  let result;
  try {
    result = await refunds.create({
      paymentId: payment.id, amount,
      reason: priorRequest ? priorRequest.reason : (['requested_by_customer', 'duplicate', 'other'].includes(reason) ? reason : 'requested_by_customer'),
      description: priorRequest ? priorRequest.description : (note ? `Business refund: ${String(note).slice(0, 200)}` : 'Business refund'),
      actorId, actorMode: 'policy', requestId, businessPartial: true, beforePayout: true,
    });
  } catch (err) {
    // Still with Stripe only when it is this request that is pending (another refund's pending request is not ours).
    const pending = err.refundRequest?.requestId === requestId && ['pending', 'requires_action'].includes(err.refundRequest.status);
    if (hold?.state === 'held' && !pending) await giveBackSessions(payment.id, requestId, hold);
    if (err.statusCode && err.statusCode < 500) {
      const map = { DISPUTED: [409, 'disputed', 'This payment was disputed, so a refund goes through Pantopus support.'],
        PAID_OUT: [409, 'refund_window_closed', 'This payment has already been paid out. Contact Pantopus support to issue a post-payout refund.'],
        REFUND_ACTIVE: [409, 'refund_in_progress', 'Another refund of this payment is still going through. Try again in a moment.'],
        PROVIDER_REFUND_PENDING: [409, 'refund_in_progress', 'Another refund of this payment is still going through. Try again in a moment.'],
        REQUEST_CONFLICT: [409, 'request_reused', 'This refund request was already used for a different amount.'],
        PAYMENT_CHANGED: [409, 'payment_changed', 'This payment just changed. Open it again.'] };
      const [status, code, message] = map[err.code] || [err.statusCode, err.code, err.message];
      throw fail(status, code, message);
    }
    throw fail(503, 'refund_pending', "The refund hasn't gone through yet. Try again in a moment; it won't be refunded twice.");
  }
  if (!result?.success) {
    if (['failed', 'canceled'].includes(result?.refundRequest?.status)) {
      // Stripe refused it for good: nothing came back, so neither do the sessions stay taken.
      if (hold?.state === 'held') await giveBackSessions(payment.id, requestId, hold);
      throw fail(409, 'refund_failed', "Stripe couldn't make this refund. Nothing was refunded; contact Pantopus support.");
    }
    // Still with Stripe: the same request finishes it (a retry with the same client_request_id, or the webhook).
    throw fail(503, 'refund_pending', "The refund hasn't gone through yet. Try again in a moment; it won't be refunded twice.",
      { refundRequest: result?.refundRequest });
  }

  payment = await readPayment(payment.id);
  if (hold && hold.state === 'held') {
    await saveHold(payment.id, requestId, { ...hold, state: 'done', refunded_after: payment.refunded_amount });
  } else if (kindOf(payment) === 'package') {
    // A part worth less than half a session took none back; the pack still covers its sessions.
    await stampRevoked(payment.id, payment.refunded_amount);
    payment = await readPayment(payment.id);
  }
  if (payment.payment_status === 'refunded_partial') {
    try {
      payment = await repriceAfterPartialRefund(payment.id);
    } catch (err) {
      // The payout job re-prices it before any payout; a share is never paid out stale.
      logger.warn('businessRefunds.reprice_later', { paymentId: payment.id, error: err.message });
    }
  }
  await afterRefund(payment, { businessId, actorId, amount: result.refundRequest?.amountCents ?? amount ?? left, requestId });
  return { refund: result.refundRequest, payment, refundable: refundableOf(payment, await packageCreditOf(payment)) };
}

async function giveBackSessions(paymentId, requestId, hold) {
  const { error } = await supabaseAdmin.rpc('restore_package_credit_after_refund', { p_credit_id: hold.credit_id, p_sessions: hold.sessions });
  if (error) {
    logger.error('businessRefunds.sessions_not_restored', { paymentId, requestId, error: error.message });
    return;
  }
  await saveHold(paymentId, requestId, { ...hold, state: 'restored' });
}

async function afterRefund(payment, { businessId, actorId, amount, requestId }) {
  const invoiceId = payment.metadata?.type === 'invoice_payment' ? payment.metadata.invoice_id : null;
  if (invoiceId) {
    await supabaseAdmin.from('BusinessInvoice').update({ refunded_cents: payment.refunded_amount || 0 })
      .eq('id', invoiceId).eq('payment_id', payment.id);
    // The payer's filed bill (their receipt) says what came back.
    await require('../invoiceBills').onInvoiceRefunded(invoiceId);
  }
  await require('../businessCustomers').recountBusinessCustomer(businessId, payment.payer_id);
  await require('../businessActing').audit({
    businessUserId: businessId, actorUserId: actorId, action: 'finance.refund', targetType: 'Payment', targetId: payment.id,
    metadata: { amount_cents: amount, refunded_total_cents: payment.refunded_amount, request_id: requestId, kind: kindOf(payment) },
  }).catch(() => null);
  const name = await require('./invoicePayments').businessNameOf(businessId);
  await require('../notificationService').createNotification({
    userId: payment.payer_id,
    type: 'payment_refunded',
    title: `${name} refunded ${shared.money(amount)}`,
    body: 'Your bank can take a few days to show it.',
    link: invoiceId ? `/app/invoice/${invoiceId}` : '/app/wallet',
    metadata: { payment_id: payment.id, business_id: businessId, amount_cents: amount, invoice_id: invoiceId },
    context: 'personal',
    idempotencyKey: `business-refund:${requestId}`,
  }).catch((err) => logger.warn('businessRefunds.notice_skipped', { paymentId: payment.id, error: err.message }));
}

module.exports = {
  REPRICEABLE, isBusinessRepriceablePayment, kindOf, businessOf, repricedShare, repriceAfterPartialRefund, refundableOf,
  packageCreditOf, refundBusinessPayment, cardFeeOwedByBusiness, revokedSessions, settlePackageHolds, uuidFrom,
};
