'use strict';

/**
 * A business refunds what it was paid (Wave A, spec section 5): a named invoice, a pay-link or counter payment, a
 * booking, a session package or a storefront order (Wave D), in full or in part, until the payment is paid out. Plans keep their own refund route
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
const paidOut = require('./afterPayout');

const stripeService = () => require('../../stripe/stripeService');

const REPRICEABLE = ['plan_spot', 'plan_bill', 'invoice', 'pay_link', 'booking', 'package', 'catalog_order', 'gift_card'];
const REFUNDABLE_KINDS = ['invoice', 'pay_link', 'booking', 'package', 'catalog_order'];
const OPEN_STATES = ['captured_hold', 'refunded_partial'];
const MIN_REFUND_CENTS = 50;
/** A hold no refund was ever reserved for, as old as this, was left behind. */
const LEFT_BEHIND_MINUTES = 60;
/** How the description of every refund a business makes itself starts (refundBusinessPayment). */
const BUSINESS_REFUND = 'Business refund';
/**
 * The same, for a refund of all of a storefront order with which the shop chose to give its customer's punch-card reward back too.
 * It stands before the note's colon, so no note can say it, and is frozen with the request: a slow refund ends with the choice it
 * was made with.
 */
const WITH_REWARD = `${BUSINESS_REFUND}, reward back`;
/** The words alone say nothing: only on the business's own refund of all that was left. */
const givesRewardBack = (request) => request?.actor_mode === 'policy' && request.operation === 'refund' && request.requested_amount === null
  && (request.description === WITH_REWARD || String(request.description || '').startsWith(`${WITH_REWARD}:`));
/** Whether this is the payment of that storefront order, as both say. */
const isPaymentOfOrder = (payment, order) => Boolean(payment?.id && order?.id) && payment.metadata?.type === 'catalog_order'
  && String(payment.metadata.order_id) === String(order.id) && order.payment_id === payment.id;
/** How far back a refund is still news: an older one, recorded again, is told to nobody. */
const NEWS_MS = 7 * 24 * 60 * 60 * 1000;
/** How long one run has to say it: past that it was cut off, and another may. Under the webhook's lease (2 minutes). */
const TELLING_MS = 90 * 1000;

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });

function uuidFrom(key) {
  const h = crypto.createHash('sha256').update(key).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The id of the one refund of this payment that `clientRequestId` asks for, however often it is asked. */
const requestIdFor = (paymentId, clientRequestId) => uuidFrom(`business-refund:v1:${paymentId}:${String(clientRequestId).toLowerCase()}`);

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

function hasVisitTerms(terms) {
  return Boolean(terms?.crew_day_booking_id && ['tax_collected_by', 'tax_rate_bp', 'pretax_cents'].some(key => Object.hasOwn(terms, key)));
}

/**
 * The work and the sales tax inside a visit's price, in cents: the work to the nearest cent, and the tax is the rest. Not every price is some whole
 * amount and its tax rounded ($40.00 at 8.8% is $36.76 and $3.24, and 8.8% of $36.76 is $3.23), so nobody may ask that of a price. Where one is, this is it.
 */
function splitVisit(total, rate) {
  const work = Math.round((total * 10000) / (10000 + rate));
  return { work, tax: total - work };
}

// A separately determined visit retains its original processing cost after
// capture. Rebuild the remaining service from the cumulative inclusive amount, to
// the nearest cent. The tax is the rest of it: a refund need not leave a sum that
// some whole price and its tax add up to ($58.79 at 8.9% is $53.99 and $4.80).
function visitShare({ total, remaining, pretax, taxCents, rate, collector, feePct, card, cardBy }) {
  const cents = n => Number.isSafeInteger(n) && n >= 0 && n <= 99999999;
  if (![total, remaining, pretax, taxCents, card].every(cents) || !total || remaining > total
    || !Number.isInteger(rate) || rate < 0 || rate > 10000
    || !['crew', 'pantopus'].includes(collector) || !['business', 'pantopus'].includes(cardBy)
    || !Number.isFinite(feePct) || feePct < 0 || feePct > 100
    || pretax + taxCents !== total || splitVisit(total, rate).work !== pretax) return null;
  const { work: saleEndCents, tax: taxEndCents } = splitVisit(remaining, rate);
  const withheldTaxCents = collector === 'pantopus' ? taxEndCents : 0;
  const platformFeeCents = Math.floor((saleEndCents * Math.round(feePct * 100)) / 10000);
  const businessCardFeeCents = cardBy === 'business' && remaining > 0 ? card : 0;
  const toPayeeCents = remaining - platformFeeCents - businessCardFeeCents - withheldTaxCents;
  // Do not pay the processing cost out of tax, invent a debt or collect again.
  if (saleEndCents < platformFeeCents + businessCardFeeCents) return null;
  return { paidEndCents: remaining, saleEndCents, taxEndCents, withheldTaxCents, platformFeeCents, businessCardFeeCents, toPayeeCents };
}

/**
 * The business's share of a payment refunded in part, re-priced on what the customer paid in the end (spec 3C,
 * contract 10.4). Pure. The tip and the pass-through tax stay whole (a part never takes them back), so the sale left is
 * what was paid less the tip and the tax, and less what bringing or sending a storefront order cost (metadata.fulfillment_cents), which
 * goes back only once no goods are left. Pantopus's percent is on that sale (fee_pct; on an older row that never
 * stored it, the fee it took, in proportion). Where the business pays the card fee, its share follows what was paid:
 * round(fee × paid ÷ charged); where Pantopus pays the sale's fee, the business keeps paying only the tip's share,
 * round(fee × tip ÷ charged). Pantopus absorbs the rest.
 * An order whose tax Pantopus collects gives the tax of a part back too, out of what is held (shared.heldOrderTax), and the card fee never comes
 * out of the tax.
 */
function repricedShare(payment) {
  const charged = payment.amount_total;
  const paidEnd = charged - (payment.refunded_amount || 0);
  const terms = payment.metadata;
  // Existing days without a destination decision keep the historical split.
  if (hasVisitTerms(terms)) {
    const priced = visitShare({
      total: charged, remaining: paidEnd, pretax: terms.pretax_cents, taxCents: terms.tax_cents,
      rate: terms.tax_rate_bp, collector: terms.tax_collected_by, feePct: payment.fee_pct,
      card: terms.card_fee_cents, cardBy: terms.card_fee_by,
    });
    if (!priced || !Number.isSafeInteger(payment.refunded_amount) || payment.tip_cents || payment.sold_type !== 'invoice'
      || !terms.card_fee_reported_at || terms.card_fee_source !== 'reported') {
      // `cost_open`: the bank hasn't said yet what the card cost, and the share is known once it has (visitTax.settleVisit asks the same). `cant_add_up`: nothing that is still to come settles it,
      // so a person has to.
      const waits = !payment.transfer_completed_at && !payment.stripe_transfer_id && require('./visitTax').noOpenDispute(payment) && !(terms.card_fee_reported_at && terms.card_fee_source === 'reported');
      throw Object.assign(new Error('The visit needs a verified tax and card settlement'), { code: 'SHARE_NOT_KNOWN', reason: waits ? 'cost_open' : 'cant_add_up' });
    }
    return priced;
  }
  const held = shared.heldOrderTax(payment);
  const tip = Math.min(payment.tip_cents || 0, paidEnd);
  const tax = held ? held.heldCents : Math.min(Number(payment.metadata?.tax_cents || 0), paidEnd - tip);
  const { total: fulfillment } = shared.orderFulfillment(payment);
  const sent = Math.min(fulfillment, paidEnd - tip - tax);
  const saleEnd = paidEnd - tip - tax - sent;
  let platformFeeCents;
  if (payment.fee_pct !== null && payment.fee_pct !== undefined) {
    // In whole numbers (the rate as basis points), as the sale was priced (stripeService.priceSale).
    platformFeeCents = Math.floor((saleEnd * Math.round(Number(payment.fee_pct) * 100)) / 10000);
  } else {
    const originalFee = Number(payment.metadata?.original_platform_fee_cents ?? payment.amount_platform_fee ?? 0);
    const originalSale = charged - (payment.tip_cents || 0) - Number(payment.metadata?.tax_cents || 0) - fulfillment;
    platformFeeCents = originalSale > 0 ? Math.floor((originalFee * saleEnd) / originalSale) : 0;
  }
  const cardFee = Number(payment.metadata?.card_fee_cents ?? payment.amount_processing_fee ?? 0);
  let businessCardFeeCents = 0;
  if (payment.metadata?.card_fee_by === 'business') businessCardFeeCents = Math.round((cardFee * paidEnd) / charged);
  else if (payment.metadata?.tip_card_fee_by === 'business' && tip > 0) businessCardFeeCents = Math.round((cardFee * tip) / charged);
  if (held) businessCardFeeCents = Math.min(businessCardFeeCents, paidEnd - platformFeeCents - held.heldCents);
  const toPayeeCents = paidEnd - platformFeeCents - businessCardFeeCents - (held ? held.heldCents : 0);
  if (toPayeeCents < 0) throw new Error('The re-priced share is below zero');
  return { paidEndCents: paidEnd, saleEndCents: saleEnd, platformFeeCents, businessCardFeeCents, toPayeeCents,
    ...(held ? { taxEndCents: held.heldCents, withheldTaxCents: held.heldCents } : {}) };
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
  // A payment may have moved on since the refund was requested. Recovery
  // needs the original paid share, even if only the transfer ID is known.
  const visit = hasVisitTerms(payment.metadata);
  // So does an order's: a share that was paid out is never priced anew, or its wallet would refuse this refund and every later one.
  if ((visit || kindOf(payment) === 'catalog_order') && (payment.transfer_completed_at || payment.stripe_transfer_id)) return payment;
  if (String(payment.metadata?.repriced_refunded_amount ?? '') === String(payment.refunded_amount)) return payment;
  if ((visit || cardFeeOwedByBusiness(payment)) && !payment.metadata?.card_fee_reported_at) {
    payment = (await stripeService().settleCardFeeShare(paymentId)) || payment;
    if (!payment.metadata?.card_fee_reported_at) throw new Error('The card fee is not reported yet');
  }
  const priced = repricedShare(payment);
  let update = supabaseAdmin.from('Payment').update({
    amount_platform_fee: priced.platformFeeCents,
    amount_to_payee: priced.toPayeeCents,
    metadata: {
      ...(payment.metadata || {}),
      repriced_refunded_amount: payment.refunded_amount,
      ...(priced.taxEndCents == null ? {} : {
        repriced_tax_cents: priced.taxEndCents, repriced_withheld_tax_cents: priced.withheldTaxCents,
      }),
      business_card_fee_cents: priced.businessCardFeeCents,
      original_platform_fee_cents: payment.metadata?.original_platform_fee_cents ?? payment.amount_platform_fee,
      original_to_payee_cents: payment.metadata?.original_to_payee_cents ?? payment.amount_to_payee,
    },
  }).eq('id', paymentId).eq('refunded_amount', payment.refunded_amount);
  if (visit) {
    if (!payment.updated_at) throw new Error('Could not verify the current visit payment');
    update = update.eq('updated_at', payment.updated_at).eq('payment_status', 'refunded_partial')
      .is('transfer_completed_at', null).is('stripe_transfer_id', null);
  }
  const { data, error } = await update.select().maybeSingle();
  if (error) throw new Error(`Failed to re-price the payment: ${error.message}`);
  if (visit && !data) {
    const current = await readPayment(paymentId);
    if (current && (current.transfer_completed_at || current.stripe_transfer_id
      || (current.refunded_amount > 0 && current.metadata?.repriced_refunded_amount === current.refunded_amount))) return current;
    throw new Error('The visit payment changed before it could be re-priced');
  }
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

const LOOKED_AT = "A refund of this payment hasn't gone through, and Pantopus is looking at it.";
/** `refundable` with the words for a refund that nothing more is sent of by itself. Its words for one that goes on stay when that can't be read. */
async function withWhoLooks(payment, refundable) {
  if (refundable.closed_reason !== 'refund_in_progress') return refundable;
  const { data } = await supabaseAdmin.from('PaymentRefundRequest').select('status, provider_status').eq('payment_id', payment.id).eq('status', 'pending');
  // eslint-disable-next-line global-require
  return (data || []).some(require('../paymentRefundService').waitsForPerson) ? { ...refundable, closed_text: LOOKED_AT } : refundable;
}

/**
 * What the business may refund now: { can_refund, closed_reason?, left_cents, tip_cents, max_partial_cents,
 * can_partial, full_allowed, package? }. Pure over the rows read. `afterPayout`: for a return the shop has back, also once it was paid out (afterPayout.js).
 */
function refundableOf(payment, credit = null, { afterPayout = false } = {}) {
  const kind = kindOf(payment);
  const left = payment.amount_total - (payment.refunded_amount || 0);
  const tip = payment.tip_cents || 0;
  const base = { kind, left_cents: Math.max(0, left), tip_cents: tip };
  const closed = (reason, text) => ({ ...base, can_refund: false, can_partial: false, full_allowed: false, max_partial_cents: 0,
    closed_reason: reason, closed_text: text });
  if (payment.sold_type === 'gift_card') return closed('gift_card', 'A gift card can’t be refunded here. Write to Pantopus and we’ll look at it with you.');
  if (payment.gig_id || !REFUNDABLE_KINDS.includes(kind)) return closed('not_business_payment', 'This payment is refunded from where it was made.');
  if (left <= 0 || payment.payment_status === 'refunded_full') return closed('refunded', 'This payment is already refunded.');
  // A disputed payment (even one the business won) is refunded by Pantopus support: the bank has been involved.
  if (payment.dispute_id) return closed('disputed', 'This payment was disputed, so a refund goes through Pantopus support.');
  if (payment.payment_status === 'refund_pending') {
    return closed('refund_in_progress', 'A refund of this payment is still going through. Check again in a moment.');
  }
  if ((payment.transfer_completed_at || !OPEN_STATES.includes(payment.payment_status)) && !(afterPayout && paidOut.isPaidOut(payment))) {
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

/**
 * Marks a package refunded in part as good for its remaining sessions (see paymentCoversCredit): money returned with no
 * sessions held for it (a refund made at Stripe, or one reserved before holds were kept). Never while a hold is open:
 * settling that one marks it. The mark is all that was refunded, so several refunds add up; a package refunded in full
 * gets none. Saved only over the metadata that was read, so a hold taken meanwhile is never lost.
 */
async function stampRevoked(paymentId) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data: now, error } = await supabaseAdmin.from('Payment').select('payment_status, refunded_amount, metadata').eq('id', paymentId).maybeSingle();
    if (error) throw new Error(error.message);
    const refunded = now?.refunded_amount || 0;
    if (!refunded || now.payment_status === 'refunded_full') return;
    if (String(now.metadata?.package_revoked_for_refunded ?? '') === String(refunded)) return;
    if (Object.values(now.metadata?.package_refund_holds || {}).some((h) => h?.state === 'held')) return;
    const { data: saved, error: saveError } = await supabaseAdmin.from('Payment')
      .update({ metadata: { ...(now.metadata || {}), package_revoked_for_refunded: refunded } })
      .eq('id', paymentId).eq('refunded_amount', refunded).eq('metadata', JSON.stringify(now.metadata || {})).select('id');
    if (saveError) throw new Error(saveError.message);
    if (saved?.length) return;
  }
}

/**
 * Settles the sessions held for one package refund (settle_package_refund_hold: one transaction under the payment's
 * row lock, decided from the refund request's own row). A refund Stripe confirmed keeps them taken back and marks the
 * pack good for its other sessions; one that failed or was cancelled gives them back; one still going through leaves
 * them held. With no request row they are given back when `giveBackNow` (the caller knows none was reserved) or once
 * the hold is `orphanMinutes` old. Answers the hold as it now stands, or null when it couldn't be settled. Never throws.
 */
async function settleHold(paymentId, requestId, { giveBackNow = false, orphanMinutes = 10 } = {}) {
  try {
    const { data, error } = await supabaseAdmin.rpc('settle_package_refund_hold', {
      p_payment_id: paymentId, p_request_id: requestId, p_give_back_now: giveBackNow, p_orphan_minutes: orphanMinutes,
    });
    if (error || !data || data.error) {
      logger.error('businessRefunds.hold_not_settled', { paymentId, requestId, error: error?.message || data?.error || 'no answer' });
      return null;
    }
    return data.hold;
  } catch (err) {
    logger.error('businessRefunds.hold_not_settled', { paymentId, requestId, error: err.message });
    return null;
  }
}

/**
 * Sessions held for a package refund whose outcome is now known are settled (see settleHold), and the package is good for
 * the sessions left (stampRevoked). Run before a refund, whenever one is recorded, and when the business opens the
 * payment, so a session is never lost to a refund that didn't happen. Never throws.
 */
async function settlePackageHolds(payment, { orphanMinutes } = {}) {
  const held = Object.entries(payment?.metadata?.package_refund_holds || {}).filter(([, h]) => h?.state === 'held');
  for (const [requestId] of held) await settleHold(payment.id, requestId, { orphanMinutes });
  try {
    await stampRevoked(payment.id);
  } catch (err) {
    logger.error('businessRefunds.package_not_marked', { paymentId: payment.id, error: err.message });
  }
}

// ── Refunding ────────────────────────────────────────────────

/** The refusal for a payment that can't be refunded. */
function closedRefund(refundable) {
  const status = ['refund_window_closed', 'refund_in_progress', 'disputed'].includes(refundable.closed_reason) ? 409 : 422;
  return fail(status, refundable.closed_reason, refundable.closed_text);
}

/**
 * Why a refund of `amountCents` (null: all that is left) is not one this payment takes now, as the error to throw, or
 * null when it is: the smallest refund, the tip that stays unless all of it goes back, a package's used sessions. The
 * one rule for it: refundBusinessPayment asks it, and so does a caller that gives something else back first (a
 * storefront order's gift card). `refundable`: refundableOf's answer, with can_refund true. Pure.
 */
function amountRefusal(refundable, amountCents = null, { small = false } = {}) {
  const left = refundable.left_cents;
  if (small && Number.isSafeInteger(amountCents) && amountCents > 0 && amountCents <= left - refundable.tip_cents) return null;
  if (amountCents !== null) {
    if (!Number.isSafeInteger(amountCents) || amountCents < MIN_REFUND_CENTS || amountCents > left) {
      return fail(422, 'VALIDATION', `Refund ${shared.money(MIN_REFUND_CENTS)} up to ${shared.money(left)}.`, { field: 'amount_cents' });
    }
    if (amountCents !== left) {
      if (!refundable.can_partial) {
        return fail(422, 'PARTIAL_UNAVAILABLE', refundable.kind === 'package' ? 'Every unused session of this package is spoken for.'
          : 'This payment can be refunded in full only.', { field: 'amount_cents' });
      }
      if (amountCents > refundable.max_partial_cents) {
        return fail(422, 'VALIDATION', refundable.kind === 'package'
          ? `A part can be up to ${shared.money(refundable.max_partial_cents)}, the value of the unused sessions.`
          : `A partial refund can be up to ${shared.money(refundable.max_partial_cents)}; the tip stays with the business unless you refund the payment in full.`,
        { field: 'amount_cents' });
      }
      return null;
    }
  }
  return refundable.full_allowed ? null
    : fail(422, 'SESSIONS_USED', 'Some sessions of this package were used, so it can be refunded only for the unused ones.', { field: 'amount_cents' });
}

const refundedSince = () => fail(409, 'REFUND_STATE_CHANGED', 'This payment changed since you opened it. Check what was refunded and try again.');

/**
 * Refunds a business payment. `amountCents` null (or all that is left) is all of it. Answers { refund, payment,
 * refundable }. Throws errors with statusCode/code/message safe to show.
 */
async function refundBusinessPayment({ businessId, paymentId, amountCents = null, reason = 'requested_by_customer', note = null,
  clientRequestId, actorId, expectedRefundedCents = null, rewardBack = false, small = false, pressed = null, afterPayout = false }) {
  let payment = await readPayment(paymentId);
  if (!payment || String(businessOf(payment)).toLowerCase() !== String(businessId).toLowerCase()) {
    throw fail(404, 'NOT_FOUND', 'Payment not found.');
  }
  if (payment.metadata?.package_refund_holds) {
    await settlePackageHolds(payment);
    payment = await readPayment(paymentId);
  }
  // A refund already made with this request id answers again (the same frozen operation), whatever happened since.
  const requestId = requestIdFor(payment.id, clientRequestId);
  const { data: priorRequest } = await supabaseAdmin.from('PaymentRefundRequest')
    .select('id, status, requested_amount, reason, description, actor_id').eq('id', requestId).maybeSingle();
  // A new refund asked from a screen that no longer shows what was refunded (one went through, then its answer was
  // lost) is refused, so a retry under a fresh id can't refund twice. A retry of the same request is answered as above.
  // It is compared once more while the payment is locked (reserve_business_payment_refund).
  const refundedBefore = priorRequest || expectedRefundedCents === null || expectedRefundedCents === undefined ? null : Number(expectedRefundedCents);
  if (refundedBefore !== null && refundedBefore !== (payment.refunded_amount || 0)) throw refundedSince();
  const credit = await packageCreditOf(payment);
  const refundable = await withWhoLooks(payment, refundableOf(payment, credit, { afterPayout }));
  if (!priorRequest && !refundable.can_refund) throw closedRefund(refundable);

  const left = refundable.left_cents;
  // A retry repeats the first attempt exactly (its amount, reason and note), whatever was refunded since.
  let amount = priorRequest ? priorRequest.requested_amount
    : (amountCents === null || amountCents === undefined ? null : Number(amountCents));
  if (!priorRequest) {
    const refusal = amountRefusal(refundable, amount, { small });
    if (refusal) throw refusal;
    // More was refunded by hand at Stripe than could be recorded (returnedRefunds.js): so much isn't left there any more, and a
    // refund of it would wait for ever.
    const gone = (await require('../returnedRefunds').ofPayments([payment])).get(payment.id)?.gone || 0;
    if (gone > 0 && (amount ?? left) > left - gone) {
      throw fail(409, 'REFUND_NEEDS_PANTOPUS', "Pantopus already refunded more of this payment, so it can't be refunded here. Write to Pantopus.");
    }
    if (amount === left) amount = null;
  }

  // A package's sessions are taken back first: taken and noted on the payment in one transaction, under the payment's
  // and the credit's row locks (hold_package_sessions_for_refund). The same request answers its own hold again.
  let hold = payment.metadata?.package_refund_holds?.[requestId] || null;
  if (credit && !hold && !priorRequest) {
    const sessions = sessionsFor(payment, credit, amount ?? left, amount === null);
    const { data, error } = await supabaseAdmin.rpc('hold_package_sessions_for_refund', {
      p_payment_id: payment.id, p_request_id: requestId, p_credit_id: credit.id, p_sessions: sessions,
    });
    // An answer that was lost may have taken them: the same request (a retry) finds its hold, and a hold no refund
    // was ever reserved for gives its sessions back after 10 minutes (settlePackageHolds).
    if (error || !data) throw fail(503, 'REFUND_CHECK_UNAVAILABLE', "We couldn't hold this package's sessions. Please try again.");
    if (data.error === 'sessions_used') throw fail(409, 'SESSIONS_USED', 'Those sessions were just used. Open the payment again.');
    if (data.error) throw fail(409, 'PACKAGE_CHANGED', 'This package changed. Open the payment again.');
    hold = data.hold;
  }
  // This request's sessions were given back since (no refund was ever made for it): a new refund takes them again.
  if (hold?.state === 'restored' && !priorRequest) throw fail(409, 'PACKAGE_CHANGED', 'This package changed. Open the payment again.');

  const refunds = require('../paymentRefundService');
  // Only with all that is left (no amount): a part never brings a reward back.
  const words = rewardBack && amount === null ? WITH_REWARD : BUSINESS_REFUND;
  // The same refund, as a payment that waits for its payout or as one that was paid out.
  const create = (beforePayout) => refunds.create({
      paymentId: payment.id, amount,
      reason: priorRequest ? priorRequest.reason : (['requested_by_customer', 'duplicate', 'other'].includes(reason) ? reason : 'requested_by_customer'),
      description: priorRequest ? priorRequest.description : (note ? `${words}: ${String(note).slice(0, 200)}` : words),
      // The same refund is finished as it was started, also when a colleague sends it again: it stays the first person's.
      actorId: priorRequest ? priorRequest.actor_id : actorId, actorMode: 'policy', requestId, businessPartial: true, beforePayout, refundedBefore, pressed,
    });
  let result;
  try {
    result = await create(true).catch(async (err) => {
      if (!afterPayout || err.code !== 'PAID_OUT') throw err;
      // Paid out, perhaps this very second: only from money the shop's wallet has, and never without saying what was refunded before.
      const now = await readPayment(payment.id);
      if (!paidOut.isPaidOut(now)) throw err;
      await paidOut.assertCovered(now, amount ?? left, { returnId: afterPayout });
      if (refundedBefore === null) throw refundedSince();
      return create(false);
    });
  } catch (err) {
    if (err.code === 'RETURN_WAITS' || err.code === 'REFUND_NEEDS_PANTOPUS') throw err;
    // The held sessions follow this request's own row: given back when it failed, kept held while it is still going
    // through (a reply lost after it was reserved included), and given back at once when it was refused outright (a
    // 4xx) and no row was made. After an error that says nothing either way (a 5xx, a timeout) they stay held until
    // the request's row, or 10 minutes without one, says which.
    const refused = Boolean(err.statusCode && err.statusCode < 500);
    if (hold?.state === 'held') await settleHold(payment.id, requestId, { giveBackNow: refused });
    if (refused && !shared.isStripeFault(err)) {
      const map = { DISPUTED: [409, 'disputed', 'This payment was disputed, so a refund goes through Pantopus support.'],
        PAID_OUT: [409, 'refund_window_closed', 'This payment has already been paid out. Contact Pantopus support to issue a post-payout refund.'],
        REFUND_ACTIVE: [409, 'refund_in_progress', err.refundRequest?.waitsForPerson ? LOOKED_AT : 'Another refund of this payment is still going through. Try again in a moment.'],
        PROVIDER_REFUND_PENDING: [409, 'refund_in_progress', 'Another refund of this payment is still going through. Try again in a moment.'],
        // Two people sent the same one at the same moment: from the next look on it is known, and answered.
        REQUEST_CONFLICT: [409, 'request_reused', 'Somebody on your team just started this refund. Look again in a moment.'],
        REFUNDED_SINCE: [409, refundedSince().code, refundedSince().message],
        PAYMENT_CHANGED: [409, 'payment_changed', 'This payment just changed. Open it again.'] };
      const [status, code, message] = map[err.code] || [err.statusCode, err.code, err.message];
      throw fail(status, code, message, { refundRequest: err.refundRequest });
    }
    throw fail(503, 'refund_pending', err.code === 'refund_refused' ? "Stripe refused it for now. Nothing went back yet. We'll try again, and you can too."
      : "The refund hasn't gone through yet. Try again in a moment; it won't be refunded twice.", { refundRequest: err.refundRequest });
  }
  if (!result?.success) {
    // Stripe refused it for good: nothing came back, so neither do the sessions stay taken. Still with Stripe: held.
    if (hold?.state === 'held') await settleHold(payment.id, requestId);
    if (['failed', 'canceled'].includes(result?.refundRequest?.status)) {
      throw fail(409, 'refund_failed', "Stripe couldn't make this refund. Nothing was refunded; contact Pantopus support.");
    }
    // Still with Stripe: the same request finishes it (a retry with the same client_request_id, or the webhook).
    throw fail(503, 'refund_pending', "The refund hasn't gone through yet. Try again in a moment; it won't be refunded twice.",
      { refundRequest: result?.refundRequest });
  }

  payment = await readPayment(payment.id);
  if (kindOf(payment) === 'package') {
    // The refund is recorded: its sessions stay taken, and the pack is good for the rest (a hold for no sessions, a
    // part worth less than half of one, is settled the same way).
    await settlePackageHolds(payment);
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
  // Its invoice, the customer's record and their notice were settled as the refund was recorded (onRefundRecorded).
  await require('../businessActing').audit({
    businessUserId: businessId, actorUserId: actorId, action: 'finance.refund', targetType: 'Payment', targetId: payment.id,
    metadata: { amount_cents: result.refundRequest?.amountCents ?? amount ?? left, refunded_total_cents: payment.refunded_amount,
      request_id: requestId, kind: kindOf(payment) },
  }).catch(() => null);
  return { refund: result.refundRequest, payment, refundable: refundableOf(payment, await packageCreditOf(payment)) };
}

/**
 * Whether the customer hears of this refund from here. A refund made at Stripe or by Pantopus support has nobody else to
 * say so. Of the app's own, the business's refund does, and a guest's payment that landed on an invoice already voided
 * (invoicePayments.refundVoided). Every other flow says it in its own words: a booking cancelled, declined or missed,
 * a plan's leave, removal, group price or check. One person paying another is refunded in full, and hears it in the
 * money request's own words (moneyRequests.tellRefunded).
 */
function tellsPayer(payment, request) {
  if (['person_request', 'person_pay'].includes(payment.metadata?.way_in)) return payment.payment_status === 'refunded_full';
  if (String(request?.description || '').startsWith(BUSINESS_REFUND)) return true;
  if (!payment.metadata?.business_user_id) return false;
  if (!request || request.actor_mode === 'admin') return true;
  return !payment.payer_id && request.actor_mode === 'policy' && payment.metadata.type === 'invoice_payment';
}

/**
 * The customer hears of each refund of their payment that went through, once: a guest by email, anyone else by a notice.
 * The refund's own row says someone is telling them, by one update only one caller can win, and then that they were
 * told. One that couldn't be sent, or whose run was cut off (TELLING_MS), is told by the next run; one the bank has
 * sent back since (paymentRefundService) isn't told.
 */
async function tellPayer(payment) {
  const { data: rows, error } = await supabaseAdmin.from('Refund').select('id, stripe_refund_id, amount, metadata').eq('payment_id', payment.id)
    .eq('refund_status', 'succeeded').is('metadata->>returned', null).is('metadata->>payer_told_at', null).gte('refund_succeeded_at', new Date(Date.now() - NEWS_MS).toISOString());
  if (error) throw new Error(error.message);
  if (!rows?.length) return;
  const ids = rows.map((r) => r.metadata?.refund_request_id).filter(Boolean);
  const { data: requests, error: unread } = ids.length
    ? await supabaseAdmin.from('PaymentRefundRequest').select('id, payment_id, actor_mode, operation, requested_amount, description').in('id', ids).eq('payment_id', payment.id) : { data: [] };
  if (unread) throw new Error(unread.message);
  const requestOf = new Map((requests || []).map((r) => [r.id, r]));
  const telling = rows.filter((r) => tellsPayer(payment, requestOf.get(r.metadata?.refund_request_id)));
  if (!telling.length) return;
  const businessId = businessOf(payment);
  const name = await require('./invoicePayments').businessNameOf(businessId);
  for (const refund of telling) {
    const more = givesRewardBack(requestOf.get(refund.metadata?.refund_request_id)) ? await require('../businessCommerce/orderPayments').rewardBackWords(payment) : '';
    const { payer_telling_at: _cutOff, ...metadata } = refund.metadata || {};
    const { data: mine, error: unmarked } = await supabaseAdmin.from('Refund')
      .update({ metadata: { ...metadata, payer_telling_at: new Date().toISOString() } })
      .eq('id', refund.id).is('metadata->>returned', null).is('metadata->>payer_told_at', null)
      .or(`metadata->>payer_telling_at.is.null,metadata->>payer_telling_at.lt.${new Date(Date.now() - TELLING_MS).toISOString()}`)
      .select('id');
    if (unmarked) throw new Error(unmarked.message);
    if (!mine?.length) continue;
    const told = ['person_request', 'person_pay'].includes(payment.metadata?.way_in)
      ? await require('../moneyRequests').tellRefunded(payment.metadata.invoice_id)
      : payment.payer_id ? await noticeRefund(payment, refund, { businessId, name, more })
      : await require('../guestCheckout').tellGuestRefunded(payment, { businessName: name, amount: refund.amount });
    const { error: unsaved } = await supabaseAdmin.from('Refund')
      .update({ metadata: told ? { ...metadata, payer_told_at: new Date().toISOString() } : metadata }).eq('id', refund.id).is('metadata->>returned', null);
    if (unsaved) logger.warn('businessRefunds.told_not_saved', { paymentId: payment.id, refundId: refund.id, told, error: unsaved.message });
  }
}

/** The notice a signed-in customer gets of a refund. Answers false when it couldn't be saved. */
async function noticeRefund(payment, refund, { businessId, name, more = '' }) {
  const invoiceId = payment.metadata?.type === 'invoice_payment' ? payment.metadata.invoice_id : null;
  const planId = payment.payment_type === 'plan_payment' ? payment.metadata?.plan_id : null;
  // A storefront order (Wave D): the notice opens the order.
  const orderId = payment.metadata?.type === 'catalog_order' ? payment.metadata.order_id : null;
  try {
    await require('../notificationService').createNotification({
      userId: payment.payer_id,
      type: 'payment_refunded',
      title: `${name} refunded ${shared.money(refund.amount)}`,
      body: ['Your bank can take a few days to show it.', more].filter(Boolean).join(' '),
      link: invoiceId ? `/app/invoice/${invoiceId}` : planId ? `/plans/${planId}` : orderId ? `/order/${orderId}` : '/app/wallet',
      metadata: { payment_id: payment.id, business_id: businessId, amount_cents: refund.amount, invoice_id: invoiceId,
        ...(orderId ? { order_id: orderId, deep_link: `pantopus://order/${orderId}` } : {}) },
      context: 'personal',
      idempotencyKey: `business-refund:${refund.metadata?.refund_request_id || refund.stripe_refund_id}`,
      orThrow: true,
    });
    return true;
  } catch (err) {
    logger.warn('businessRefunds.notice_skipped', { paymentId: payment.id, error: err.message });
    return false;
  }
}

/**
 * What a business's payment needs once its refunds are recorded, whoever made them and whenever Stripe settled them
 * (paymentRefundService.afterRecorded; an invoice is settled there). Safe to run again.
 */
async function onRefundRecorded(payment) {
  // A gift card's purchase back to its buyer (a dispute, or a refund Pantopus made; a business can't refund one here) ends
  // the card (Phase C1; never throws). What was spent of it stays the business's: its share is worked out anew.
  if (payment?.metadata?.type === 'gift_card') {
    await require('../businessCommerce/giftCards').onPurchaseRefunded(payment);
    if (payment.payment_status === 'refunded_partial' && !payment.transfer_completed_at && !payment.stripe_transfer_id) {
      await repriceAfterPartialRefund(payment.id).catch((err) => logger.warn('businessRefunds.reprice_later', { paymentId: payment.id, error: err.message }));
    }
    if (payment.payer_id) await require('../businessCustomers').recountBusinessCustomer(payment.payee_id, payment.payer_id);
    return;
  }
  // A home on a street day shows its refund, whoever made it.
  if (payment?.metadata?.crew_day_booking_id) await require('../crewDay/money').onRefundRecorded(payment);
  // A task's payment is priced and paid out by the wallet: only what its customer paid in all is counted again.
  if (payment?.gig_id && payment.payer_id) await require('../businessCustomers').recountBusinessCustomer(businessOf(payment), payment.payer_id);
  if (!payment || payment.gig_id || !REPRICEABLE.includes(kindOf(payment))) return;
  // A hold with no refund request yet may be the one about to be reserved: only one left behind is given back here.
  if (kindOf(payment) === 'package') await settlePackageHolds(payment, { orphanMinutes: LEFT_BEHIND_MINUTES });
  if (!(payment.refunded_amount > 0)) return;
  // All of a storefront order's money back before it was picked up cancels the order (Wave D). Never throws.
  if (kindOf(payment) === 'catalog_order') await require('../businessCommerce/orderPayments').onRefundRecorded(payment);
  // What a counter or pay-link payment counts for on the customer's punch card (Phase C1; never throws, any number of times).
  await require('../businessCommerce/loyalty').afterPaymentRefund(payment, { kind: kindOf(payment), businessUserId: businessOf(payment) });
  // What the business keeps of the rest is shown at once, whoever gave the money back (a customer who cancels late, too).
  // A share already paid out never changes; one that can't be priced yet is priced before its payout.
  // For every kind that the payout job prices, a plan's spot and bill too, so that nobody reads the old share meanwhile.
  if (payment.payment_status === 'refunded_partial' && !payment.transfer_completed_at && !payment.stripe_transfer_id) {
    await repriceAfterPartialRefund(payment.id)
      .catch((err) => logger.warn('businessRefunds.reprice_later', { paymentId: payment.id, error: err.message }));
  }
  if (payment.metadata?.type !== 'invoice_payment') {
    await require('../businessCustomers').recountBusinessCustomer(businessOf(payment), payment.payer_id);
  }
  await tellPayer(payment);
}

// A refund the business made itself, of all that was left of the payment, that Stripe's own receipt says went through.
const REWARD_REFUND = 'id, payment_id, actor_mode, operation, requested_amount, description, receipt:PaymentRefundReceipt!inner(status)';
const rewardRefunds = (columns, options) => supabaseAdmin.from('PaymentRefundRequest').select(columns, options).eq('actor_mode', 'policy').eq('operation', 'refund')
  .eq('status', 'succeeded').is('requested_amount', null).like('description', `${WITH_REWARD}%`).eq('receipt.status', 'succeeded');

/** Whether this very payment of this very order was refunded with the choice to give the customer's reward back. */
async function rewardChosen(payment, order) {
  if (!isPaymentOfOrder(payment, order)) return false;
  const { data, error } = await rewardRefunds(REWARD_REFUND).eq('payment_id', payment.id);
  if (error) throw new Error(error.message);
  return (data || []).some(givesRewardBack);
}

/** The payments with such a refund since then, however many. */
async function rewardRefundsSince(since) {
  const rows = await shared.readAllRows((a, b) => rewardRefunds(REWARD_REFUND, { count: 'exact' }).gte('updated_at', since).order('id').range(a, b));
  return [...new Set(rows.filter(givesRewardBack).map((row) => row.payment_id))];
}

/**
 * Throws the refusal refundBusinessPayment would give this request before any money moves (its window closed, a dispute,
 * nothing left), for a caller with something of its own to do first. Says nothing for a request already made.
 */
async function assertRefundable(paymentId, clientRequestId, { afterPayout = false } = {}) {
  const payment = await readPayment(paymentId);
  if (!payment) throw fail(404, 'NOT_FOUND', 'Payment not found.');
  const { data: prior } = await supabaseAdmin.from('PaymentRefundRequest').select('id')
    .eq('id', requestIdFor(payment.id, clientRequestId)).maybeSingle();
  if (prior) return;
  const refundable = await withWhoLooks(payment, refundableOf(payment, await packageCreditOf(payment), { afterPayout }));
  if (!refundable.can_refund) throw closedRefund(refundable);
}

module.exports = {
  hasVisitTerms, splitVisit, visitShare,
  REPRICEABLE, isBusinessRepriceablePayment, kindOf, businessOf, repricedShare, repriceAfterPartialRefund, refundableOf, withWhoLooks,
  packageCreditOf, assertRefundable, amountRefusal, MIN_REFUND_CENTS, refundBusinessPayment, cardFeeOwedByBusiness, revokedSessions, settlePackageHolds, onRefundRecorded, rewardChosen, rewardRefundsSince, isPaymentOfOrder, requestIdFor, uuidFrom,
};
