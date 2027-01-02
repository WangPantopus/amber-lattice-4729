'use strict';

/**
 * Paying a business (Wave A): a named invoice, a single-use pay-link and a counter-QR charge are all one
 * "BusinessInvoice" row paid by one Payment (payment_type 'gig_payment' with no gig, metadata.type 'invoice_payment',
 * sold_type 'invoice' or 'pay_link'), so every existing invoice path (the payout, refunds, disputes, the wallet's
 * history) carries all three.
 *
 * Money rules (spec section 1):
 *  - Every amount is the server's, in whole cents: the lines, the tip choices and the total come from quote(); the
 *    payment is made for the quote the payer chose, and a total that no longer matches is refused.
 *  - Only Stripe says an invoice is paid. finalize() reads the PaymentIntent from Stripe, captures a placed hold, and
 *    marks the invoice paid only once the money is captured. It is called by the payer's app (/confirm), by the
 *    webhook when the hold is placed (a payer whose app closed is still paid for), and by the hourly sweep; any order,
 *    any number of times, one paid invoice and one set of notices.
 *  - One live payment per invoice. A payment for another total (the payer changed the tip) is cancelled at Stripe
 *    before a new one is made; when it can't be cancelled the payer is told it is still processing, never charged
 *    twice. A captured payment that turns out to belong to a voided invoice is refunded in full.
 *  - A quote's deposit and final bill (Wave C, services/quotes) are invoices here too. A deposit is taken only while its
 *    quote is open; what follows a paid one (the quote accepted, or done) is part of the follow-ups below.
 *  - A mail coupon (Wave E, services/coupons) comes off the sale: the payer pays the net sale, the tax on it and the
 *    tip, and Pantopus's fee is taken on the net sale only. The coupon is held for the checkout's PaymentIntent when
 *    the payment starts, let go when that payment is let go, and used up when it is captured.
 *  - Nobody pays their own business (the business's team and seats are refused), and a business is paid only into its
 *    own Stripe payout account (W4); an invoice sent before Wave A keeps paying its owner's wallet until then.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { PAYMENT_STATES, isHoldGoingBack } = require('../../stripe/paymentStateMachine');
const shared = require('./shared');
const orderPayment = require('./orderPayment');
const guestCheckout = require('../guestCheckout');
const { asSold } = require('./feeCorrection');

const stripeService = () => require('../../stripe/stripeService');

const MIN_CARD_CENTS = 50;
const MAX_INVOICE_CENTS = 99_999_999;
const TIP_PERCENTS = [18, 20, 25];
const CUSTOM_TIP_MIN = 50;
const CUSTOM_TIP_FLOOR_MAX = 2000;

// A captured payment (held, then on its way to the business) is money received.
const PAID_STATES = new Set([
  PAYMENT_STATES.CAPTURED_HOLD, PAYMENT_STATES.TRANSFER_SCHEDULED, PAYMENT_STATES.TRANSFER_PENDING, PAYMENT_STATES.TRANSFERRED,
  PAYMENT_STATES.REFUNDED_PARTIAL, PAYMENT_STATES.REFUND_PENDING,
]);
// The payer's money was taken for the invoice, all of it given back since or not: the invoice was paid.
const wasTaken = (status) => PAID_STATES.has(status) || status === PAYMENT_STATES.REFUNDED_FULL;
// Not captured yet, and no card hold either: nothing to give back but the intent.
const PRE_CAPTURE_STATES = new Set([
  PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED, PAYMENT_STATES.AUTHORIZED,
]);
// Someone is mid-capture: a webhook retries later rather than giving up.
const RETRY_STATES = new Set([PAYMENT_STATES.CAPTURE_PENDING, PAYMENT_STATES.AUTHORIZED]);
// A PaymentIntent the payer hasn't completed yet; the same one is handed back for the same total.
const RESUMABLE_INTENT_STATUSES = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action']);

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });

function uuidFrom(key) {
  const h = crypto.createHash('sha256').update(key).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** 'invoice' | 'pay_link' | 'counter_qr' | 'person_request' | 'person_pay' (a person's, money loop) */
function wayOf(invoice) {
  if (invoice.way_in) return invoice.way_in;
  return invoice.pay_link_token ? 'pay_link' : 'invoice';
}
/** The deposit of a quote (Wave C): a step of accepting it, with no card, bill or email of its own. */
function isDeposit(invoice) {
  return invoice.quote_part === 'deposit';
}
const quotes = () => require('../quotes/quotes');
const coupons = () => require('../coupons/offerRedemptions');

/** A person asked a person, or a person paid a person (money loop): business_user_id is the person who is paid. */
function isPersonWay(invoice) {
  return ['person_request', 'person_pay'].includes(wayOf(invoice));
}
/** A house's payment on a Crew Day's link (crewDayLinks): a row of its own, as at the counter. */
function isCrewDay(invoice) {
  return Boolean(invoice.crew_day_link_id);
}
/** A home on a crew's street day (services/crewDay): its card is held before the visit and charged after the work. */
function isCrewDayVisit(invoice) {
  return Boolean(invoice.crew_day_booking_id || invoice.crew_visit_terms);
}
/** How a payment came in, for what is kept and said about it: a Crew Day's house never paid at a counter. */
function cameBy(invoice) {
  return isCrewDay(invoice) || isCrewDayVisit(invoice) ? 'crew_day' : wayOf(invoice);
}
function soldTypeOf(invoice) {
  // A person's request is priced as a business's invoice to its own customer: 2% plus the card fee. A Crew Day's house
  // is priced as the invoice the crew would have sent it.
  return wayOf(invoice) === 'invoice' || isPersonWay(invoice) || isCrewDay(invoice) ? 'invoice' : 'pay_link';
}

// ── The server's quote ───────────────────────────────────────

function tipChoices(subtotalCents) {
  return TIP_PERCENTS.map((pct) => ({ key: String(pct), pct, tip_cents: Math.round((subtotalCents * pct) / 100) }));
}

/** What a tip is a share of: the line items less any discount (the quote's subtotal). */
function tipBase(invoice) {
  return Math.max(0, (invoice.subtotal_cents || 0) - (invoice.discount_cents || 0));
}

/** The most a custom tip can be: the subtotal, but never less than $20. */
function customTipMax(subtotalCents) {
  return Math.max(CUSTOM_TIP_FLOOR_MAX, subtotalCents);
}

/**
 * A tip the payer may choose: 0, one of the presets (18/20/25% of the subtotal), or a custom $0.50 up to
 * max($20, subtotal). Throws 422 otherwise, or when the invoice takes no tip.
 */
function checkedTip(invoice, value) {
  if (value === undefined || value === null || value === '' || Number(value) === 0) return 0;
  const tip = Number(value);
  if (!invoice.tips_on) throw fail(422, 'TIPS_OFF', 'This payment takes no tip.', { field: 'tip_cents' });
  if (!Number.isSafeInteger(tip) || tip < 0) throw fail(422, 'VALIDATION', 'Choose a tip.', { field: 'tip_cents' });
  const base = tipBase(invoice);
  if (tipChoices(base).some((c) => c.tip_cents === tip)) return tip;
  if (tip < CUSTOM_TIP_MIN || tip > customTipMax(base)) {
    throw fail(422, 'VALIDATION', `A custom tip can be ${shared.money(CUSTOM_TIP_MIN)} up to ${shared.money(customTipMax(base))}.`, { field: 'tip_cents' });
  }
  return tip;
}

function tipLabel(invoice, tip) {
  if (!tip) return null;
  const preset = tipChoices(tipBase(invoice)).find((c) => c.tip_cents === tip);
  return preset ? `${preset.pct}%` : null;
}

/** Paid, also when all of it was refunded since: that leaves the invoice void, with when it was paid kept. */
const wasPaid = (invoice) => invoice.status === 'paid' || (invoice.status === 'void' && Boolean(invoice.paid_at));

/**
 * What the payer pays: { lines, total_cents, total_text, ... }. The subtotal is the line items (less any discount),
 * then the pass-through tax, then the tip. A paid invoice answers what was paid.
 * `coupon` (couponFor's answer) takes a mail coupon off an unpaid one: the subtotal as billed, the coupon's line, and
 * from there on the net sale (`subtotal_cents`), the tax on it and the tip choices worked out from it.
 */
function quote(invoice, businessName, { tipCents = 0, coupon = null } = {}) {
  const paid = wasPaid(invoice);
  const applied = paid ? null : coupon;
  const billed = tipBase(invoice);
  const tax = applied ? applied.taxCents : invoice.tax_cents || 0;
  const tip = paid ? (invoice.tip_cents || 0) : tipCents;
  // One paid with a mail coupon was charged less than it billed: what was paid, less its tax and tip, is the net sale.
  // (An invoice keeps no coupon column; the coupon's amount is on its payment and its "OfferRedemption".)
  const paidNet = paid && Number.isSafeInteger(invoice.total_cents) ? Math.max(0, invoice.total_cents - tax - tip) : billed;
  const subtotal = applied ? applied.netSaleCents : Math.min(billed, paidNet);
  const total = subtotal + tax + tip;
  const lines = [{ key: 'subtotal', label: 'Subtotal', cents: billed, text: shared.money(billed) }];
  if (applied) {
    lines.push({ key: 'coupon', label: `Pantopus coupon, ${applied.label}`, cents: -applied.discountCents, text: shared.money(-applied.discountCents) });
  } else if (subtotal < billed) {
    lines.push({ key: 'coupon', label: 'Pantopus coupon', cents: subtotal - billed, text: shared.money(subtotal - billed) });
  }
  if (tax > 0) lines.push({ key: 'tax', label: 'Sales tax', cents: tax, text: shared.money(tax) });
  if (tip > 0) {
    const label = tipLabel(invoice, tip);
    lines.push({ key: 'tip', label: label ? `Tip, ${label}` : 'Tip', cents: tip, text: shared.money(tip) });
  }
  lines.push({ key: 'total', label: paid ? 'Paid' : 'You pay', cents: total, text: shared.money(total) });
  const out = {
    lines, subtotal_cents: subtotal, tax_cents: tax, tip_cents: tip, total_cents: total, total_text: shared.money(total),
    tips_on: Boolean(invoice.tips_on),
    // Said under the total (money loop): the payer never pays a fee on top.
    no_fee_text: `No fee is added. You ${paid ? 'paid' : 'pay'} ${shared.money(total)}${tip > 0 ? ' with your tip' : ''}.`,
  };
  if (applied) {
    out.coupon = { redemption_id: applied.redemption.id, label: applied.label, discount_cents: applied.discountCents,
      discount_text: shared.money(applied.discountCents), billed_subtotal_cents: billed };
  }
  if (invoice.tips_on && !paid) {
    out.tip_choices = tipChoices(subtotal).map((c) => ({
      key: c.key, label: `${c.pct}%`, tip_cents: c.tip_cents, tip_text: shared.money(c.tip_cents),
      total_cents: subtotal + tax + c.tip_cents, total_text: shared.money(subtotal + tax + c.tip_cents),
    }));
    out.no_tip = { tip_cents: 0, total_cents: subtotal + tax, total_text: shared.money(subtotal + tax) };
    out.custom_tip = { min_cents: CUSTOM_TIP_MIN, max_cents: customTipMax(subtotal) };
    out.tip_note = `100% of your tip goes to ${businessName || 'the business'}; Pantopus takes no cut.`;
  }
  return out;
}

/**
 * The payer's mail coupon on this invoice: what it takes off (services/coupons couponForSale; nothing is written), or
 * the refusal the payer is shown. A coupon comes off a business's invoice, pay-link or counter payment; never a person's
 * request, a plan's check, a quote's deposit or bill, a shop order that was priced already, or the price a street was given for its Crew Day.
 * @returns {Promise<null | { redemption: object, discountCents: number, netSaleCents: number, taxCents: number, label: string }>}
 */
async function couponFor(invoice, payerId, offerRedemptionId) {
  if (!offerRedemptionId) return null;
  if (isPersonWay(invoice) || isCrewDay(invoice) || isCrewDayVisit(invoice) || invoice.plan_post_id || invoice.quote_id || invoice.business_order_id) {
    throw fail(409, 'COUPON_NOT_APPLICABLE', "A coupon can't be used on this payment.");
  }
  return coupons().couponForSale({
    redemptionId: offerRedemptionId, buyerId: payerId, businessUserId: invoice.business_user_id,
    subtotalCents: tipBase(invoice), taxCents: invoice.tax_cents || 0, lineItems: invoice.line_items,
    paymentIntentId: invoice.stripe_payment_intent_id || null,
  });
}

/** The invoice as its tip is checked once a coupon is off it: the tip is a share of the net sale. */
function withCoupon(invoice, coupon) {
  return coupon ? { ...invoice, discount_cents: (invoice.discount_cents || 0) + coupon.discountCents } : invoice;
}

/** The coupon a payment was made with (its id), or null. */
function couponOf(payment) {
  return payment?.metadata?.offer_redemption_id || null;
}

/** A payment that was let go no longer holds its coupon. Never throws. */
async function releaseCouponOf(payment) {
  if (!couponOf(payment)) return;
  await coupons().release({ redemptionId: couponOf(payment), paymentIntentId: payment.stripe_payment_intent_id })
    .catch((err) => logger.warn('invoicePayments.coupon_not_released', { paymentId: payment.id, error: err.message }));
}

async function businessNameOf(businessUserId) {
  const { data } = await supabaseAdmin.from('User').select('name, username').eq('id', businessUserId).maybeSingle();
  return (data?.name || data?.username || 'the business').trim();
}

// ── Who is paid ──────────────────────────────────────────────

/**
 * Whose account receives the payment: the business's own payout account once Stripe has enabled its charges and
 * payouts. A named invoice sent before Wave A (no way_in) keeps its old fallback, the primary owner's wallet, until
 * then (W4), but not once the business's own account was disconnected: then the money is the business's, and waits for
 * it. Null: nobody can receive it. `begun`: whose a payment is that was begun before the disconnect; it keeps its payee.
 */
async function payeeFor(invoice, { begun = false } = {}) {
  if (await shared.payoutAccountReady(invoice.business_user_id)) return invoice.business_user_id;
  // A person is paid only once Stripe has enabled their charges and payouts: never into a wallet they can't empty.
  if (isPersonWay(invoice)) return null;
  if (!invoice.way_in && !invoice.pay_link_token) {
    const { getBusinessPayoutAccount, getBusinessPrimaryOwnerId } = require('../../utils/businessPermissions');
    const account = await getBusinessPayoutAccount(invoice.business_user_id);
    if (account?.payouts_enabled) return invoice.business_user_id;
    const { accountOf, isDisconnected } = require('../payoutSetup');
    if (account && !begun && isDisconnected(await accountOf(invoice.business_user_id))) return null;
    return getBusinessPrimaryOwnerId(invoice.business_user_id);
  }
  return null;
}

/** "PANTOPUS* <BUSINESS>" on the payer's card statement: a short ASCII suffix with at least one letter, or none. */
function statementSuffix(name) {
  const clean = String(name || '').normalize('NFKD').replace(/[^A-Za-z0-9 .-]/g, '').replace(/\s+/g, ' ').trim()
    .toUpperCase().slice(0, 10).trim();
  return /[A-Z]/.test(clean) ? clean : null;
}

// ── Starting (or resuming) a payment ─────────────────────────

async function readPayment(paymentId) {
  const { data, error } = await supabaseAdmin.from('Payment').select('*').eq('id', paymentId).maybeSingle();
  if (error) throw fail(503, 'PAYMENT_CHECK_FAILED', "We couldn't check this payment. Please try again in a moment.");
  return data;
}

async function readInvoice(invoiceId) {
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('*').eq('id', invoiceId).maybeSingle();
  if (error) throw fail(503, 'INVOICE_UNAVAILABLE', "We couldn't load this payment. Please try again.");
  return data;
}

/**
 * The payment sheet for `viewer` paying `invoice` with `tipCents`. Resumes the invoice's own unfinished payment when it
 * is for the same total; otherwise cancels it at Stripe first (refusing to go on when Stripe can't confirm that), and
 * makes a new one. `expectedTotalCents`, when the client sends it, must match the server's total. `offSession`: the card
 * the payer saved and agreed to is asked now, with nobody at the screen (a Crew Day home's hold); `attemptKey` tells that
 * try from any other.
 */
async function startPayment(invoice, viewer, { tipCents = 0, expectedTotalCents = null, paymentMethodId = null, offerRedemptionId = null,
  offSession = false, attemptKey = null } = {}) {
  // Only the visit writer can start this payment. A partial rollout or an
  // earlier attempt must never fall through to the ordinary invoice path.
  const visit = invoice.crew_visit_terms != null;
  if (visit && (!invoice.crew_day_booking_id || !invoice.id || attemptKey !== invoice.id || invoice.payment_id
    || invoice.stripe_payment_intent_id || tipCents || offerRedemptionId || expectedTotalCents !== invoice.total_cents
    || typeof stripeService().createVisitPaymentIntent !== 'function')) {
    throw fail(409, 'VISIT_TERMS_REQUIRED', 'Check this visit with the crew before paying.');
  }
  if (invoice.plan_post_id) throw fail(409, 'PLAN_CHECK', 'Pay this check from its plan.');
  if (invoice.status === 'void') {
    if (!isDeposit(invoice)) throw fail(400, 'INVOICE_VOID', 'This payment request has been cancelled.');
    // Its payment is let go now (as confirming does), so the answer can say what became of it.
    if (invoice.payment_id) {
      await finalize(invoice.id, { source: 'pay' }).catch((err) => logger.warn('invoicePayments.void_deposit_not_let_go', { invoiceId: invoice.id, error: err.message }));
    }
    throw await quotes().depositCalledOff(invoice);
  }
  if (invoice.status === 'paid') throw fail(400, 'ALREADY_PAID', 'This has already been paid.');
  if (!['sent', 'viewed', 'overdue'].includes(invoice.status)) throw fail(400, 'NOT_PAYABLE', 'This is not payable.');
  // No recipient means "whoever opens it" only for a link: whoever this one was for is gone, and nobody else pays it.
  if (invoice.recipient_left_at) throw fail(409, 'NOT_PAYABLE', "This can't be paid through Pantopus any more.");
  if (invoice.recipient_user_id && invoice.recipient_user_id !== viewer.id) {
    throw fail(403, 'NOT_RECIPIENT', 'Only the person this was sent to can pay it.');
  }
  if (await shared.isBusinessInsider(invoice.business_user_id, viewer.id)) {
    throw fail(shared.OWN_BUSINESS.status, shared.OWN_BUSINESS.code, shared.OWN_BUSINESS.error);
  }
  if (isCrewDay(invoice)) await checkStreetOpen(invoice);
  if (invoice.business_order_id && !invoice.payment_id) await orderPayment.checkOpen(invoice);
  // A single-use pay-link is paid only by whoever holds its checkout (claim_pay_link_invoice), while they hold it.
  const holdOnly = Boolean(invoice.pay_link_token) && !invoice.recipient_user_id;
  const guest = viewer.guest || null;
  // A guest's invoice (the counter's, or a pay-link while they hold it) is paid only with their own token.
  if (guest && invoice.guest_token_hash !== guest.hash) throw fail(403, 'NOT_RECIPIENT', 'Only the person this was sent to can pay it.');
  const holds = guest ? !invoice.checkout_payer_id : invoice.checkout_payer_id === viewer.id;
  if (holdOnly && (!holds || !(Date.parse(invoice.checkout_hold_until) > Date.now()))) {
    throw fail(409, 'checkout_in_progress', 'Someone else is completing this payment right now. Try again in a few minutes.');
  }
  const person = isPersonWay(invoice);
  // A quote's deposit: the quote is still open.
  const depositOf = isDeposit(invoice) ? await quotes().checkDepositPayable(invoice) : null;
  // A person's request: the payer may still pay it (no block since, an adult, the person can take payments).
  if (person && wayOf(invoice) === 'person_request') await require('../moneyRequests').checkPayable(invoice, viewer.id);
  // The payer's mail coupon, when they pay with one (Wave E): refused here if it can't come off this sale.
  const coupon = await couponFor(invoice, viewer.id, offerRedemptionId);
  const tip = checkedTip(withCoupon(invoice, coupon), tipCents);
  // A person goes by their chat name, never the private account's.
  const businessName = person ? await require('../moneyRequests').nameOf(invoice.business_user_id) : await businessNameOf(invoice.business_user_id);
  const priced = quote(invoice, businessName, { tipCents: tip, coupon });
  if (expectedTotalCents !== null && expectedTotalCents !== undefined && Number(expectedTotalCents) !== priced.total_cents) {
    throw fail(409, 'QUOTE_CHANGED', 'The total changed. Check it and pay again.', { quote: priced });
  }
  if (priced.total_cents < MIN_CARD_CENTS || priced.total_cents > MAX_INVOICE_CENTS) {
    throw fail(409, 'INVOICE_AMOUNT_UNPAYABLE', "This amount is outside what a card payment can cover. Ask the business for a new request.");
  }

  const svc = stripeService();
  // A Crew Day's house: who brought it depends on who pays, so a guest who corrects their email may be priced anew.
  const crewDayBasis = isCrewDay(invoice) ? await require('./crewDayLinks').basisFor(invoice, viewer) : null;
  // Check a booking's deposit before reusing a sheet as well as before making
  // one. An uncertain price never authorizes cancelling or recapturing a hold.
  const way = wayOf(invoice);
  const booked = ['invoice', 'pay_link'].includes(way) && !invoice.quote_id
    ? await require('../scheduling/bookingMoney').saleOfBill(invoice.id, invoice.fee_basis) : null;
  const depositBasis = shared.bookingBasis(booked?.soldType, booked?.basis);
  // One live payment per invoice.
  if (invoice.payment_id) {
    const existing = await readPayment(invoice.payment_id);
    if (existing && !guestCheckout.isPayerOf(existing, viewer)) {
      throw fail(409, 'checkout_in_progress', 'Someone else is completing this payment right now. Try again in a few minutes.');
    }
    if (depositBasis && (!existing || existing.sold_type !== 'booking' || asSold(existing).fee_basis !== depositBasis)) {
      throw shared.paymentCheckFailed();
    }
    if (existing) {
      let status;
      try {
        status = await captureNow(existing.id, { beforeCapture: captureGate(invoice) });
      } catch (err) {
        // Over a person's totals: the hold is let go, and the payer is told why. A deposit whose quote closed this
        // moment: what became of the quote and of their money, as confirming answers.
        if (err.captureRefused) {
          await undoPayment(existing.id, 'refused');
          throw isDeposit(invoice) ? await quotes().depositCalledOff(invoice, err) : err;
        }
        logger.warn('invoicePayments.pay_check_failed', { invoiceId: invoice.id, error: err.message });
        throw fail(503, 'PAYMENT_CHECK_FAILED', "We couldn't check this payment. Please try again in a moment.");
      }
      if (wasTaken(status)) {
        // The payer already paid (their app closed before it confirmed): it is paid now.
        await finalize(invoice.id, { paymentId: existing.id, source: 'pay' });
        throw fail(409, 'ALREADY_PAID', 'This has already been paid.');
      }
      if (invoice.business_order_id) await orderPayment.checkOpen(invoice);
      let intent = null;
      if (existing.stripe_payment_intent_id && status !== PAYMENT_STATES.CANCELED) {
        intent = await svc.retrievePaymentIntent(existing.stripe_payment_intent_id).catch(() => null);
        if (!intent) throw fail(503, 'PAYMENT_CHECK_FAILED', "We couldn't check this payment. Please try again in a moment.");
      }
      if (intent && RESUMABLE_INTENT_STATUSES.has(intent.status)) {
        if (intent.amount === priced.total_cents && (existing.tip_cents || 0) === tip && intent.client_secret
          && couponOf(existing) === (coupon?.redemption.id || null) && (!crewDayBasis || existing.fee_basis === crewDayBasis)) {
          if (guest) await guestCheckout.correctPayment(existing.id, guest);
          // Reopening a sheet keeps its original coupon deadline and version.
          const version = await holdCoupon(coupon, { paymentId: existing.id, paymentIntentId: existing.stripe_payment_intent_id }, invoice, viewer, { letGo: false });
          return sheetFor(existing, intent.client_secret, priced, invoice, version);
        }
        // Another total or rate: this intent is let go at Stripe before another is made, or nothing is made.
        try {
          await svc.cancelAuthorization(existing.id);
        } catch (err) {
          logger.warn('invoicePayments.stale_intent_not_released', { invoiceId: invoice.id, paymentId: existing.id, error: err.message });
          throw fail(409, 'PAYMENT_IN_PROGRESS', 'This payment is still being processed. Check back in a moment.');
        }
        await releaseCouponOf(existing);
      } else if (intent && intent.status !== 'canceled') {
        // Authorized, processing or taken: never start a second payment beside it.
        throw fail(409, 'PAYMENT_IN_PROGRESS', 'This payment is still being processed. Check back in a moment.');
      }
    }
  }

  const payeeId = await payeeFor(invoice);
  if (!payeeId && person) throw fail(409, 'THEY_CANNOT_RECEIVE', `${businessName} can't take payments yet.`);
  if (!payeeId) throw fail(shared.CANNOT_RECEIVE.status, shared.CANNOT_RECEIVE.code, shared.CANNOT_RECEIVE.error);
  // Who brought the customer (W1): a named invoice tied to a Pantopus lead, or a customer Pantopus brought making their
  // first purchase, is Pantopus's; a pay-link or the counter is the business's own. A quote's final bill is charged as
  // its deposit was when the bill was made: one sale, so a small deposit never buys the rest a lower rate. A quote's
  // invoice without that (its deposit, or the bill of a quote with no deposit) has its own basis too (quotes.quoteFeeBasis, as
  // its preview showed): it never changes between the quote and the payment. Any other invoice sent at the business's own
  // rate keeps it too: its form showed that rate, and a customer marked since as one Pantopus brought (crewDayHouseholds)
  // never makes it dearer. A house on a Crew Day's link is one Pantopus brought, unless it had bought from the crew before.
  const quoteBasis = invoice.quote_id
    ? invoice.fee_basis || (!isDeposit(invoice) && await quotes().feeBasisOf(invoice.quote_id)) || null
    : null;
  // A home on a street day is priced at the basis its invoice was made with (crewDay/money.basisFor).
  const visitBasis = isCrewDayVisit(invoice) ? invoice.fee_basis : null;
  let basis = depositBasis || crewDayBasis || quoteBasis || visitBasis || 'own';
  if (!depositBasis && !crewDayBasis && !quoteBasis && !visitBasis && way === 'invoice' && invoice.fee_basis !== 'own') {
    basis = await shared.feeBasisFor({ businessUserId: invoice.business_user_id, customerUserId: viewer.id, gigId: invoice.gig_id });
  }
  // A person's name never goes on the payer's card statement.
  const suffix = person ? null : statementSuffix(businessName);
  const prior = invoice.stripe_payment_intent_id || 'first';
  // Each payment this payer started for this invoice counts: one that was let go (a lost claim, an expired hold) is
  // never handed back by Stripe's idempotency for the next try, while two identical taps at once still share one.
  const [{ count: attempts, error: attemptsError }, billHeldUntil] = await Promise.all([
    (guest ? supabaseAdmin.from('Payment').select('id', { count: 'exact', head: true }).eq('metadata->>guest_ref', guest.ref)
      : supabaseAdmin.from('Payment').select('id', { count: 'exact', head: true }).eq('payer_id', viewer.id)).eq('metadata->>invoice_id', invoice.id),
    // A quote's final bill paid before its visit is paid out when its deposit is: 48 hours after the visit.
    invoice.quote_id && !isDeposit(invoice) ? quotes().billPayoutAfter(invoice.quote_id) : null,
  ]);
  if (attemptsError) throw fail(503, 'PAYMENT_CHECK_FAILED', "We couldn't check this payment. Please try again in a moment.");
  if (guest) await guestCheckout.checkLimits({ email: guest.email, businessId: invoice.business_user_id });
  const createIntent = visit ? svc.createVisitPaymentIntent : svc.createPaymentIntentForGig;
  const made = await createIntent.call(svc, {
    payerId: viewer.id,
    guest: guestCheckout.paymentGuest(viewer),
    payeeId,
    // An invoice is never a task's payment, even when it came from one: the task stays in metadata, so the task's
    // own settlement (gig_id set) never takes it.
    gigId: null,
    feeRateSubjectId: invoice.business_user_id,
    amount: priced.total_cents,
    paymentMethodId: paymentMethodId || undefined,
    ...(offSession ? { offSession: true } : {}),
    metadata: {
      type: 'invoice_payment', invoice_id: invoice.id, business_user_id: invoice.business_user_id, way_in: cameBy(invoice),
      ...(isCrewDay(invoice) ? { crew_day_link_id: invoice.crew_day_link_id } : {}),
      ...(isCrewDayVisit(invoice) ? { crew_day_booking_id: invoice.crew_day_booking_id } : {}),
      ...(priced.tax_cents ? { tax_cents: priced.tax_cents } : {}),
      ...(invoice.gig_id ? { lead_gig_id: invoice.gig_id } : {}),
      ...(coupon ? { offer_redemption_id: coupon.redemption.id, coupon_discount_cents: coupon.discountCents, coupon_campaign_id: coupon.campaignId } : {}),
    },
    description: (person ? `Payment to ${businessName} via Pantopus` : `${businessName} via Pantopus`).slice(0, 200),
    statementDescriptorSuffix: suffix,
    idempotencyKey: `invoice-pay:${invoice.id}:${guest ? `guest-${guest.ref}` : viewer.id}:${priced.total_cents}:${tip}:${prior}:${attempts || 0}${coupon ? `:${coupon.redemption.id}` : ''}${attemptKey ? `:${attemptKey}` : ''}`,
    sale: { soldType: booked?.soldType || soldTypeOf(invoice), soldId: invoice.id, basis, tipCents: tip, taxCents: priced.tax_cents,
      payoutAfter: depositOf ? quotes().depositPayoutAfter(depositOf) : booked?.payoutAfter || billHeldUntil || null },
  });
  if (!made?.success) throw fail(500, 'PAYMENT_FAILED', 'The payment could not be started.');

  // The invoice points at its one live payment; a concurrent start that got there first wins and this one is let go.
  let claim = supabaseAdmin.from('BusinessInvoice').update({
    payment_id: made.paymentId, stripe_payment_intent_id: made.paymentIntentId, fee_basis: basis,
    fee_cents: Number.isInteger(made.payment?.amount_platform_fee) ? made.payment.amount_platform_fee : invoice.fee_cents,
    status: invoice.status === 'sent' ? 'viewed' : invoice.status,
  }).eq('id', invoice.id).in('status', ['sent', 'viewed', 'overdue']);
  claim = invoice.stripe_payment_intent_id ? claim.eq('stripe_payment_intent_id', invoice.stripe_payment_intent_id)
    : claim.is('stripe_payment_intent_id', null);
  if (holdOnly) claim = (guest ? claim.eq('guest_token_hash', guest.hash) : claim.eq('checkout_payer_id', viewer.id)).gt('checkout_hold_until', new Date().toISOString());
  const { data: claimed, error: claimError } = await claim.select('id');
  if (claimError || !claimed || claimed.length === 0) {
    // The same tap twice at once gets the same intent (one idempotency key): the one that claimed it is this one too.
    const now = claimError ? null : await readInvoice(invoice.id);
    if (now && now.payment_id === made.paymentId && now.stripe_payment_intent_id === made.paymentIntentId) {
      const version = await holdCoupon(coupon, made, invoice, viewer);
      return sheetFor(made.payment || { id: made.paymentId, stripe_customer_id: null }, made.clientSecret, priced, now, version);
    }
    await svc.cancelAuthorization(made.paymentId).catch((err) => logger.warn('invoicePayments.raced_intent_not_released', {
      invoiceId: invoice.id, paymentId: made.paymentId, error: err.message,
    }));
    throw fail(409, 'PAYMENT_IN_PROGRESS', 'This payment changed while it was starting. Try again.');
  }
  const version = await holdCoupon(coupon, made, invoice, viewer);
  return sheetFor(made.payment || { id: made.paymentId, stripe_customer_id: null }, made.clientSecret, priced, invoice, version);
}

/**
 * Holds the coupon for this checkout's PaymentIntent (ten minutes; replaying a live hold keeps the original deadline).
 * Another checkout got it first: this payment is let go at Stripe (unless `letGo` is false: a sheet already open
 * keeps its payment) and the payer is told. One coupon, one checkout.
 */
async function holdCoupon(coupon, made, invoice, _viewer, { letGo = true } = {}) {
  if (!coupon) return;
  const kept = await coupons().reserve({
    redemptionId: coupon.redemption.id, paymentIntentId: made.paymentIntentId, attach: { business_invoice_id: invoice.id },
  });
  if (kept.ok) return kept.reservation_version;
  if (letGo) {
    await stripeService().cancelAuthorization(made.paymentId).catch((err) => logger.warn('invoicePayments.couponless_intent_not_released', {
      invoiceId: invoice.id, paymentId: made.paymentId, error: err.message,
    }));
  }
  if (kept.error === 'unavailable') throw fail(503, 'COUPON_UNAVAILABLE', "We couldn't check your coupon. Please try again.");
  if (kept.error === 'redeemed') throw fail(409, 'ALREADY_REDEEMED', 'This coupon has already been used.', { redeemed_at: kept.redeemed_at });
  if (kept.error === 'expired') throw fail(410, 'COUPON_EXPIRED', 'This coupon has expired.');
  throw fail(409, 'COUPON_IN_USE', 'This coupon is being used in another checkout right now.', { reserved_until: kept.reserved_until || null });
}

/**
 * A house on a Crew Day's link pays only while the street takes payments. While it doesn't, a payment prepared earlier is
 * settled first, and the answer is what is known of it: paid after all, let go (nothing was charged), or not known yet.
 */
async function checkStreetOpen(invoice) {
  const links = require('./crewDayLinks');
  try {
    await links.mustTakePayments(invoice.total_cents);
  } catch (err) {
    if (err.code !== 'PAID_ROUTES_PAUSED' || !invoice.payment_id) throw err;
    const isPaid = () => finalize(invoice.id, { paymentId: invoice.payment_id, source: 'pay' }).then(({ outcome }) => outcome === 'paid', (failed) => {
      logger.warn('invoicePayments.street_payment_unread', { invoiceId: invoice.id, error: failed.message });
      return false;
    });
    if (await isPaid()) throw fail(409, 'ALREADY_PAID', 'This has already been paid.');
    if (await links.letGo(invoice.payment_id)) throw err;
    // A capture that got there first is recorded now; anything else is still open, and said so.
    if (await isPaid()) throw fail(409, 'ALREADY_PAID', 'This has already been paid.');
    throw fail(409, 'PAYMENT_IN_PROGRESS', 'This payment is still being processed. Check back in a moment.');
  }
}

async function sheetFor(payment, clientSecret, priced, invoice, couponVersion) {
  let ephemeral = null;
  // A guest's sheet has no customer: there are no saved cards to show, and none is saved.
  if (payment.is_guest) payment = { ...payment, stripe_customer_id: null };
  if (payment.stripe_customer_id) {
    try { ephemeral = (await stripeService().createEphemeralKey(payment.stripe_customer_id))?.secret || null; } catch (_) { /* optional */ }
  }
  return {
    client_secret: clientSecret,
    ...(couponVersion ? { coupon_reservation_version: couponVersion } : {}),
    payment_intent_id: payment.stripe_payment_intent_id || null,
    payment_id: payment.id,
    amount_cents: priced.total_cents,
    fee_cents: Number.isInteger(payment.amount_platform_fee) ? payment.amount_platform_fee : invoice.fee_cents,
    customer_id: payment.stripe_customer_id || null,
    ephemeral_key: ephemeral,
    publishable_key: process.env.STRIPE_PUBLISHABLE_KEY || null,
    quote: priced,
  };
}

// ── Capturing and finalizing ─────────────────────────────────

/**
 * Syncs the payment with Stripe, captures a placed hold, and answers its status. Only Stripe says it is paid.
 *
 * The payer's confirm, the webhook and the sweep can all be here for one payment at once. Only one of them moves each
 * step (authorize_pending → authorized → capture_pending → captured_hold); the others' step is refused. A caller whose
 * step was taken by another answers where the payment stands now (being captured, or captured) instead of failing, so
 * a payer never sees an error for a payment that went through. An error with the payment still where it was is thrown.
 * `beforeCapture` runs once the hold is there and before the money moves; when it answers false the hold is left as it is.
 */
async function captureNow(paymentId, { beforeCapture = null } = {}) {
  const svc = stripeService();
  const statusNow = async () => {
    const { data, error } = await supabaseAdmin.from('Payment').select('payment_status, captured_at').eq('id', paymentId).maybeSingle();
    if (error) throw error;
    // Never charged, and never will be: for whoever waits for the money it is gone, also while Stripe hasn't said so yet.
    return isHoldGoingBack(data) ? PAYMENT_STATES.CANCELED : data?.payment_status || null;
  };
  let status;
  try {
    status = (await svc.syncPaymentAuthorizationStatus(paymentId))?.payment_status;
  } catch (err) {
    status = await statusNow();
    if (status !== PAYMENT_STATES.AUTHORIZED && status !== PAYMENT_STATES.CAPTURE_PENDING && !PAID_STATES.has(status)) throw err;
  }
  if (status === PAYMENT_STATES.AUTHORIZED) {
    // What must hold before the money is taken (a person's totals): a refusal is thrown to the caller, hold untouched.
    if (beforeCapture && (await beforeCapture()) === false) return status;
    try {
      await svc.capturePayment(paymentId);
    } catch (err) {
      status = await statusNow();
      if (status !== PAYMENT_STATES.CAPTURE_PENDING && !PAID_STATES.has(status)) throw err;
      logger.info('invoicePayments.capture_in_other_hands', { paymentId, status, error: err.message });
      return status;
    }
  } else if (status === PAYMENT_STATES.CAPTURE_PENDING) {
    // A capture that began and never finished (its call failed, or the process stopped before saving it) is taken up
    // again: recorded when Stripe says it went through, tried again once it has stood a while, let go when the hold
    // is gone. Without this nothing ever moved it on. A failure here leaves it for the next caller.
    try {
      await svc.resumeStalledCapture(paymentId, { beforeCapture });
    } catch (err) {
      if (err.captureRefused) throw err;
      logger.warn('invoicePayments.stalled_capture_not_resumed', { paymentId, error: err.message });
    }
  }
  return statusNow();
}

// A capture another caller has under way is usually saved within a second: how long to wait for it, in all under four.
const SETTLE_WAITS_MS = [250, 500, 1000, 2000];

/**
 * captureNow, then, while another caller has the capture under way, what came of it: a payer whose confirm and whose
 * webhook arrive together is told it went through. Still 'capture_pending' only when that capture takes longer.
 */
async function captureAndSettle(paymentId, options = {}) {
  let status = await captureNow(paymentId, options);
  for (const wait of SETTLE_WAITS_MS) {
    if (status !== PAYMENT_STATES.CAPTURE_PENDING) break;
    await new Promise((resolve) => setTimeout(resolve, wait));
    status = await captureNow(paymentId, options);
  }
  return status;
}

/**
 * What must hold before a payment for `invoice` is captured: a person's totals (money between people), a deposit's quote
 * still open, a street day's work done and reviewed, a street's link still taking payments, a shop order nobody took the money for; else nothing.
 */
function captureGate(invoice) {
  if (isCrewDay(invoice)) return () => require('./crewDayLinks').mayCapture(invoice);
  if (isCrewDayVisit(invoice)) return () => require('../crewDay/money').mayCapture(invoice);
  if (isDeposit(invoice)) return () => quotes().checkDepositCapture(invoice);
  if (isPersonWay(invoice)) return () => require('../moneyRequests').reserveForCapture(invoice);
  if (invoice.business_order_id) return () => orderPayment.checkOpen(invoice);
  // A business's invoice, pay-link or counter payment may carry a mail coupon.
  return invoice.plan_post_id || invoice.quote_id ? null : () => checkCouponCapture(invoice);
}

/**
 * Before a payment made with a mail coupon is captured, the coupon must still be this checkout's: its hold is taken
 * again (a hold that ran out is taken back if nobody else took the coupon). Used elsewhere meanwhile: the capture is
 * refused, so the card is never charged a discounted total for a coupon that was spent on another sale. A payment
 * without a coupon passes untouched.
 */
async function checkCouponCapture(invoice) {
  const payment = invoice.payment_id ? await readPayment(invoice.payment_id) : null;
  if (!couponOf(payment)) return;
  const kept = await coupons().reserve({ redemptionId: couponOf(payment), paymentIntentId: payment.stripe_payment_intent_id });
  if (kept.ok) return;
  if (kept.error === 'unavailable') throw fail(503, 'COUPON_UNAVAILABLE', "We couldn't check your coupon. Please try again.");
  throw couponGone();
}

const couponGone = () => Object.assign(fail(409, 'COUPON_NO_LONGER_AVAILABLE', "Your coupon was used on another purchase, so this payment wasn't taken. Start again without it."),
  { captureRefused: true });

/**
 * Whether a payment was let go because its coupon went to another purchase, for whoever asks after it was refused (the
 * webhook often gets there before the payer's app). Null when it wasn't, or it can't be read.
 */
async function letGoForCoupon(paymentId) {
  const payment = await readPayment(paymentId).catch(() => null);
  if ((payment?.payment_status !== PAYMENT_STATES.CANCELED && !isHoldGoingBack(payment)) || !couponOf(payment)) return null;
  const coupon = await coupons().readRedemption(couponOf(payment)).catch(() => null);
  if (!coupon) return null;
  const elsewhere = (coupon.status === 'redeemed' && coupon.payment_id !== paymentId)
    || (coupons().held(coupon) && coupon.reserved_payment_intent_id !== payment.stripe_payment_intent_id);
  return elsewhere ? couponGone() : null;
}

/**
 * A payment that must not stand: one for a voided invoice, or one the invoice no longer points at. Not captured: its
 * hold is let go. Captured: it is refunded in full when the invoice was voided; any other captured stray is left for a
 * person (an alert), never moved by guesswork. A capture that began and never finished: Stripe says which of the two it
 * is (a hold is let go only once nobody can still be capturing it; until then the next call asks again).
 */
async function undoPayment(paymentId, why) {
  let payment = await readPayment(paymentId);
  if (payment?.payment_status === PAYMENT_STATES.CAPTURE_PENDING) {
    await stripeService().resumeStalledCapture(paymentId, { release: true }).catch((err) => {
      logger.warn('invoicePayments.undo_stalled_capture_failed', { paymentId, why, error: err.message });
    });
    payment = await readPayment(paymentId);
  }
  if (!payment) return;
  if (PRE_CAPTURE_STATES.has(payment.payment_status)) {
    let letGo = true;
    await stripeService().cancelAuthorization(paymentId).catch((err) => {
      letGo = false;
      logger.warn('invoicePayments.undo_release_failed', { paymentId, why, error: err.message });
    });
    // Its hold on a mail coupon goes with it.
    if (letGo) await releaseCouponOf(payment);
    return;
  }
  if (payment.payment_status === PAYMENT_STATES.CAPTURED_HOLD && why === 'void') {
    await refundVoided(paymentId);
    return;
  }
  if (PAID_STATES.has(payment.payment_status) && !isHoldGoingBack(payment)) {
    const { sendAlert, SEVERITY } = require('../alertingService');
    await sendAlert({
      severity: SEVERITY.CRITICAL, title: 'Business payment captured for the wrong invoice',
      message: `Payment ${paymentId} was captured but its invoice no longer points at it (${why}). Review and refund by hand.`,
      metadata: { paymentId, why }, dedup_key: `invoice-stray-capture:${paymentId}`,
    }).catch(() => null);
  }
}

const VOID_REFUND_ATTEMPTS = 3;

/**
 * Refunds in full a payment captured for an invoice the business voided. Each attempt has its own request id, so every
 * retry of an attempt (the next confirm, the hourly payout run) finishes that one refund, never a second; an attempt
 * Stripe refused for good is followed by the next, up to three, then left for a person (a critical alert). Until it is
 * refunded the payment is never paid out (its invoice is void).
 */
async function refundVoided(paymentId) {
  const ids = Array.from({ length: VOID_REFUND_ATTEMPTS }, (_, n) => uuidFrom(`invoice-void-refund:${paymentId}${n ? `:${n}` : ''}`));
  const { data: earlier, error } = await supabaseAdmin.from('PaymentRefundRequest').select('id, status').in('id', ids);
  if (error) {
    logger.warn('invoicePayments.void_refund_unchecked', { paymentId, error: error.message });
    return;
  }
  const statusOf = new Map((earlier || []).map((r) => [r.id, r.status]));
  if (ids.some((id) => statusOf.get(id) === 'succeeded')) return;
  const requestId = ids.find((id) => !['failed', 'canceled'].includes(statusOf.get(id)));
  const alert = async (detail) => {
    const { sendAlert, SEVERITY } = require('../alertingService');
    await sendAlert({
      severity: SEVERITY.CRITICAL, title: 'Voided invoice payment not refunded',
      message: `Payment ${paymentId} was captured for a voided invoice and could not be refunded (${detail}). It is never paid out; refund it by hand.`,
      metadata: { paymentId, detail }, dedup_key: `invoice-void-refund:${paymentId}`,
    }).catch(() => null);
  };
  if (!requestId) {
    await alert(`${VOID_REFUND_ATTEMPTS} refund attempts failed`);
    return;
  }
  const refunds = require('../paymentRefundService');
  const result = await refunds.create({
    paymentId, amount: null, reason: 'other', description: 'Invoice voided before its payment completed',
    actorId: null, actorMode: 'policy', requestId,
  }).catch((err) => ({ success: false, error: err, refundRequest: err.refundRequest }));
  if (result?.success) {
    // What the customer has paid the business is counted net of refunds.
    const payment = await readPayment(paymentId);
    const businessId = payment?.metadata?.business_user_id;
    if (businessId) await require('../businessCustomers').recountBusinessCustomer(businessId, payment.payer_id);
    // A guest's email that the money is coming back went out as the refund was recorded (refunds.onRefundRecorded).
    return;
  }
  const status = result?.refundRequest?.status;
  logger.error('invoicePayments.void_refund_failed', { paymentId, requestId, refundStatus: status,
    error: result?.error?.message, statusCode: result?.error?.statusCode });
  // Still with Stripe (or not saved yet): the same request finishes it on the next try. Refused: the next attempt runs then.
  if (!['pending', 'requires_action'].includes(status) && requestId === ids[ids.length - 1]) {
    await alert(`${VOID_REFUND_ATTEMPTS} refund attempts failed`);
  } else if (!status && result?.error?.statusCode >= 400 && result.error.statusCode < 500) {
    // Refused outright (a dispute, a support-only payment): no retry will change that.
    await alert(result.error.message || 'the refund was refused');
  }
}

/**
 * The payment went through: the invoice is paid, once. Answers { outcome, invoice }: 'paid', 'not_paid' (Stripe says
 * not yet; paymentStatus says where it is), 'void' (the business voided it: the hold is let go, or a capture refunded),
 * 'stale' (not this invoice's payment any more), 'refused' (a person's totals would be passed, or its coupon went to
 * another purchase: the hold is let go and `error` says why) or 'gone'. Safe to call from anywhere, at once, any number of times.
 */
async function finalize(invoiceId, { paymentId = null, source = 'confirm' } = {}) {
  const invoice = await readInvoice(invoiceId);
  if (!invoice) {
    if (paymentId) await undoPayment(paymentId, 'gone');
    return { outcome: 'gone', invoice: null };
  }
  if (invoice.plan_post_id) return { outcome: 'gone', invoice };
  const pid = paymentId || invoice.payment_id;
  if (!pid) return { outcome: 'not_paid', invoice, paymentStatus: null };
  if (invoice.payment_id !== pid) {
    await undoPayment(pid, 'stale');
    return { outcome: 'stale', invoice };
  }
  if (invoice.status === 'paid') return { outcome: 'paid', invoice };
  if (invoice.status === 'void') {
    await undoPayment(pid, 'void');
    return { outcome: 'void', invoice };
  }
  let status;
  try {
    status = await captureNow(pid, { beforeCapture: captureGate(invoice) });
  } catch (err) {
    if (!err.captureRefused) throw err;
    // Over a person's totals (money between people): nothing is taken, the hold is let go, and the row stays unpaid.
    logger.warn('invoicePayments.capture_refused', { invoiceId: invoice.id, paymentId: pid, code: err.code, source });
    await undoPayment(pid, 'refused');
    return { outcome: 'refused', invoice, error: err };
  }
  if (!wasTaken(status)) {
    const gone = isCrewDay(invoice) ? (status === PAYMENT_STATES.CANCELED ? await require('./crewDayLinks').whyLetGo() : null)
      : !isDeposit(invoice) ? await letGoForCoupon(pid)
      : status === PAYMENT_STATES.CANCELED ? await quotes().letGoForVisit(invoice) : null;
    return gone ? { outcome: 'refused', invoice, error: gone } : { outcome: 'not_paid', invoice, paymentStatus: status };
  }
  return markPaid(invoice, pid, source);
}

async function markPaid(invoice, paymentId, source) {
  const payment = await readPayment(paymentId);
  if (!payment || (invoice.recipient_user_id && payment.payer_id !== invoice.recipient_user_id)) {
    logger.error('invoicePayments.payer_mismatch', { invoiceId: invoice.id, paymentId });
    await undoPayment(paymentId, 'payer_mismatch');
    return { outcome: 'stale', invoice };
  }
  const stamp = payment.captured_at || new Date().toISOString();
  const { data: rows, error } = await supabaseAdmin.from('BusinessInvoice').update({
    status: 'paid',
    paid_at: stamp,
    // A pay-link belongs to whoever paid it, only now. One whose person left stays without.
    recipient_user_id: invoice.recipient_left_at ? null : invoice.recipient_user_id || payment.payer_id,
    // What was paid, from the captured payment: the subtotal and tax as sent, plus the tip chosen.
    tip_cents: payment.tip_cents || 0,
    total_cents: payment.amount_total,
    fee_cents: payment.amount_platform_fee ?? invoice.fee_cents,
    fee_basis: payment.fee_basis || invoice.fee_basis || null,
    checkout_hold_until: null,
    // Paid with a mail coupon: the tax is the tax that was charged (the tax on the net sale). What the coupon took off
    // stays on the payment and its "OfferRedemption": an invoice outside a plan keeps no discount of its own.
    ...(couponOf(payment) ? { tax_cents: Number(payment.metadata.tax_cents) || 0 } : {}),
  }).eq('id', invoice.id).eq('payment_id', paymentId).in('status', ['sent', 'viewed', 'overdue']).select();
  if (error) throw error;
  const paid = rows?.[0];
  if (!paid) {
    const now = await readInvoice(invoice.id);
    if (now?.status === 'void') {
      // Voided while its capture was in flight: the customer gets it all back.
      await undoPayment(paymentId, 'void');
      return { outcome: 'void', invoice: now };
    }
    return { outcome: now?.status === 'paid' ? 'paid' : 'not_paid', invoice: now };
  }
  // Only the call that marked it paid does what follows; none of it fails the payment.
  await afterPaid(paid, payment, source);
  return { outcome: 'paid', invoice: paid };
}

/**
 * What follows a paid invoice: the card fee's share, the card in the chat, the receipt, the customer record, the
 * notices. Every step can be done again without doing it twice (each finds its first run by key), so the steps that
 * matter most are checked, and only then is the invoice marked done (after_paid_at). One left unmarked (the request
 * died after 'paid' was saved, or a step failed) is picked up by the hourly job (sweepAfterPaid). Never fails the payment.
 */
async function afterPaid(invoice, payment, source) {
  const svc = stripeService();
  let done = true;
  await svc.settleCardFeeShare(payment.id).catch((err) => logger.warn('invoicePayments.card_fee_later', { paymentId: payment.id, error: err.message }));
  await saveMethod(payment.id);
  if (isPersonWay(invoice)) {
    // A person's request: no bill or receipt in Mail, no customer record; the card and the person paid hear of it.
    // A Pay's card in the chat is its only record anywhere, so it must be there.
    done = (await require('../moneyRequests').afterPersonPaid(invoice, payment)) !== false;
  } else {
    // A mail coupon it was paid with is used up now, before the receipt (which names it) and the customer record
    // (a customer the coupon brought is one Pantopus brought).
    if (couponOf(payment) && !(await burnCoupon(invoice, payment))) done = false;
    const invoiceBills = require('../invoiceBills');
    // A named invoice's bill in Mail shows Paid and moves to Receipts; a pay-link, a counter payment or a quote's deposit
    // has no bill, so its receipt is filed in the payer's Receipts instead.
    if (wayOf(invoice) === 'invoice' && !isDeposit(invoice)) await invoiceBills.onInvoicePaid(invoice.id);
    else if (payment.payer_id) await fileReceipt(invoice, payment);
    // The payer's email receipt, once; one that can't go now goes with the hourly job (receiptEmails.sweep).
    void require('../receipts/receiptEmails').sendFor('invoice', invoice.id);
    // The customer record sets what the business pays on this customer's next sale (who brought them, first sale). A
    // quote's invoice came by the quote: its way in is where the customer opened that conversation, when they said.
    const quoteWay = invoice.quote_id ? await quotes().wayInOf(invoice.quote_id).catch(() => null) : null;
    // A guest is no customer on record until they save the purchase to an account (guestCheckout.afterClaim).
    const customer = !payment.payer_id || await require('../businessCustomers').recordBusinessContact({
      businessUserId: invoice.business_user_id, userId: payment.payer_id, feature: 'invoice', wayIn: quoteWay || cameBy(invoice),
      basis: payment.fee_basis || 'own', at: invoice.paid_at,
    });
    if (!customer) done = false;
    // A counter or pay-link payment by someone signed in earns a stamp on the business's punch card (Phase C1), for
    // the sale alone and once a payment, whoever finishes it. Never fails the payment; one that can't be credited
    // now is tried again with the rest of what follows (sweepAfterPaid).
    if (soldTypeOf(invoice) === 'pay_link' && !isDeposit(invoice) && payment.payer_id) {
      const credited = await require('../businessCommerce/loyalty').credit({
        businessUserId: invoice.business_user_id, userId: payment.payer_id, sourceRef: `payment:${payment.id}`,
        saleCents: payment.amount_total - (payment.tip_cents || 0) - (Number(payment.metadata?.tax_cents) || 0),
      });
      if (!credited) done = false;
    }
    // The quote it belongs to is accepted (its deposit) or done (its final bill). A deposit's notice says both.
    if (invoice.quote_id && !(await quotes().onInvoicePaid(invoice))) done = false;
    // The home on a street day is paid with it.
    if (isCrewDayVisit(invoice)) await require('../crewDay/money').onInvoicePaid(invoice);
    if (!isDeposit(invoice)) await notifyPaid(invoice, payment).catch((err) => {
      done = false;
      logger.warn('invoicePayments.paid_notice_skipped', { invoiceId: invoice.id, error: err.message });
    });
  }
  // A refund recorded before the invoice was saved as paid is settled now (all of it back makes the invoice void).
  try {
    const now = await readPayment(payment.id);
    if (now?.refunded_amount > 0) await require('../paymentRefundService').afterRecorded(now);
  } catch (err) {
    done = false;
    logger.warn('invoicePayments.refund_not_settled', { invoiceId: invoice.id, error: err.message });
  }
  if (done) {
    const { error } = await supabaseAdmin.from('BusinessInvoice').update({ after_paid_at: new Date().toISOString() })
      .eq('id', invoice.id).is('after_paid_at', null);
    if (error) logger.warn('invoicePayments.after_paid_not_marked', { invoiceId: invoice.id, error: error.message });
  }
  logger.info('invoicePayments.paid', { invoiceId: invoice.id, paymentId: payment.id, source, way: wayOf(invoice), done });
}

/**
 * Uses up the mail coupon a captured payment was made with (once: a repeat finds it already used by this payment),
 * then what follows a burn. Answers false when it should be tried again. A coupon that turns out to have been used by
 * something else is left for a person: the sale stands, and nothing here can undo either use.
 */
async function burnCoupon(invoice, payment) {
  const redemptionId = couponOf(payment);
  const discountCents = Number(payment.metadata.coupon_discount_cents) || 0;
  const netSaleCents = payment.amount_total - (payment.tip_cents || 0) - (Number(payment.metadata.tax_cents) || 0);
  try {
    const burned = await coupons().burn({ redemptionId, paymentId: payment.id, orderTotalCents: netSaleCents, discountCents });
    const row = await coupons().readRedemption(redemptionId);
    if (!burned.ok && burned.error === 'unavailable') return false;
    if (!row || row.status !== 'redeemed' || row.payment_id !== payment.id) {
      logger.error('invoicePayments.coupon_not_burned', { invoiceId: invoice.id, paymentId: payment.id, redemptionId, error: burned.error });
      const { sendAlert, SEVERITY } = require('../alertingService');
      await sendAlert({
        severity: SEVERITY.WARNING, title: 'Mail coupon not used up by its payment',
        message: `Payment ${payment.id} was captured with coupon ${redemptionId} (${shared.money(discountCents)} off), but the coupon could not be marked used (${burned.error || row?.status}).`,
        metadata: { paymentId: payment.id, redemptionId }, dedup_key: `coupon-not-burned:${payment.id}`,
      }).catch(() => null);
      return true;
    }
    return await coupons().afterBurn({ redemption: row, where: 'online', payerId: payment.payer_id, at: invoice.paid_at });
  } catch (err) {
    logger.warn('invoicePayments.coupon_burn_later', { invoiceId: invoice.id, paymentId: payment.id, error: err.message });
    return false;
  }
}

/**
 * Paid invoices whose follow-ups never finished (see afterPaid): done now. Run by the hourly payout job; looks back
 * three days, oldest first. Answers how many were finished.
 */
async function sweepAfterPaid({ olderThanMs = 10 * 60 * 1000, sinceMs = 3 * 24 * 60 * 60 * 1000, limit = 50 } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('*')
    .eq('status', 'paid').is('after_paid_at', null).is('plan_post_id', null).not('payment_id', 'is', null)
    .lte('paid_at', new Date(Date.now() - olderThanMs).toISOString())
    .gte('paid_at', new Date(Date.now() - sinceMs).toISOString())
    .order('paid_at', { ascending: true }).limit(limit);
  if (error) {
    logger.warn('invoicePayments.after_paid_sweep_unread', { error: error.message });
    return 0;
  }
  let finished = 0;
  for (const invoice of data || []) {
    try {
      const payment = await readPayment(invoice.payment_id);
      if (!payment) continue;
      await afterPaid(invoice, payment, 'after_paid_sweep');
      const now = await readInvoice(invoice.id);
      if (now?.after_paid_at) finished += 1;
    } catch (err) {
      logger.warn('invoicePayments.after_paid_sweep_item_failed', { invoiceId: invoice.id, error: err.message });
    }
  }
  return finished;
}

/** "Apple Pay", "Google Pay" or "Card", from the charge, kept on the payment for the paid screen. Never fails. */
async function saveMethod(paymentId) {
  try {
    const { data: payment } = await supabaseAdmin.from('Payment').select('stripe_charge_id, metadata').eq('id', paymentId).maybeSingle();
    if (!payment?.stripe_charge_id || payment.metadata?.method_text) return;
    const charge = await require('../../stripe/getStripeClient').getStripeClient().charges.retrieve(payment.stripe_charge_id);
    const wallet = charge?.payment_method_details?.card?.wallet?.type;
    const method = wallet === 'apple_pay' ? 'Apple Pay' : wallet === 'google_pay' ? 'Google Pay' : 'Card';
    const { data: fresh } = await supabaseAdmin.from('Payment').select('metadata').eq('id', paymentId).maybeSingle();
    await supabaseAdmin.from('Payment').update({ metadata: { ...(fresh?.metadata || {}), method_text: method } }).eq('id', paymentId);
  } catch (err) {
    logger.warn('invoicePayments.method_skipped', { paymentId, error: err.message });
  }
}

/** A pay-link's or counter payment's receipt, in the payer's Mail under Receipts. Nothing while the mailbox is off. */
async function fileReceipt(invoice, payment) {
  try {
    const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
    if (!isLaunchFeatureEnabled('mailbox')) return null;
    const { ensureSystemFolders } = require('../mailVault');
    const { getAccessibleHomeIds } = require('../../utils/homeMailAccess');
    const mailDelivery = require('../mailDelivery');
    const userId = payment.payer_id;
    await ensureSystemFolders(userId, await getAccessibleHomeIds(userId));
    const { data: receipts } = await supabaseAdmin.from('VaultFolder').select('id').eq('user_id', userId)
      .eq('drawer', 'personal').eq('label', 'Receipts').eq('system', true).order('created_at').limit(1);
    const seller = (await businessNameOf(invoice.business_user_id)).slice(0, 120);
    const zone = (await mailDelivery.personTimeZone(userId)) || mailDelivery.FALLBACK_TIME_ZONE;
    const day = new Date(invoice.paid_at || Date.now()).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: zone });
    const priced = quote(invoice, seller);
    const couponCents = couponOf(payment) ? Number(payment.metadata.coupon_discount_cents) || 0 : 0;
    const items = (Array.isArray(invoice.line_items) ? invoice.line_items : []).slice(0, 30).map((item) => {
      const qty = Number(item?.quantity || 1);
      return `${String(item?.description || 'Item').slice(0, 200)}${qty > 1 ? ` × ${qty}` : ''}: ${shared.money(Number(item?.amount_cents || 0) * qty)}`;
    });
    const made = await require('../pantopusLetters').sendSafe(`business-pay:${invoice.id}:${payment.id}`, {
      recipient_user_id: userId,
      subject: `Your receipt from ${seller}`,
      content: [
        `You paid ${shared.money(payment.amount_total)} to ${seller} on ${day}.`, '',
        ...items, ...(items.length ? [''] : []),
        ...priced.lines.map((line) => `${line.label}: ${line.text}`), '',
        ...(couponCents ? [`You saved ${shared.money(couponCents)} with a Pantopus coupon.`, ''] : []),
        ...(invoice.memo ? [String(invoice.memo).slice(0, 500), ''] : []),
        `${seller} is the seller. Pantopus took the payment for ${seller}${invoice.tip_cents ? `; the tip goes to ${seller}` : ''}.`, '',
        'This is your receipt. Pantopus keeps it in your Vault, under Receipts.', '', 'Your Pantopus carrier',
      ].join('\n'),
      summary: `You paid ${shared.money(payment.amount_total)} to ${seller} on ${day}.`,
      key_facts: [{ label: 'Amount', value: shared.money(payment.amount_total) }, { label: 'Date', value: day }, { label: 'Seller', value: seller },
        ...(invoice.tip_cents ? [{ label: 'Tip', value: shared.money(invoice.tip_cents) }] : []),
        ...(couponCents ? [{ label: 'Coupon savings', value: shared.money(couponCents) }] : [])],
      category: 'receipt',
      filed_folder_id: receipts?.[0]?.id || null,
      immediate: true,
    });
    if (!made?.id) return null;
    // A coupon order's receipt is a receipt by type too, and says which Local Offer it came from (Wave E).
    if (couponCents) {
      const { data: used } = await supabaseAdmin.from('OfferRedemption').select('delivery_id').eq('id', couponOf(payment)).maybeSingle();
      const { error: stampError } = await supabaseAdmin.from('Mail')
        .update({ type: 'receipt', campaign_id: payment.metadata.coupon_campaign_id || null, campaign_delivery_id: used?.delivery_id || null })
        .eq('id', made.id);
      if (stampError) logger.warn('invoicePayments.coupon_receipt_not_stamped', { invoiceId: invoice.id, error: stampError.message });
    }
    const { data: fresh } = await supabaseAdmin.from('Payment').select('metadata').eq('id', payment.id).maybeSingle();
    if (fresh?.metadata?.receipt_mail_id !== made.id) {
      await supabaseAdmin.from('Payment').update({ metadata: { ...(fresh?.metadata || {}), receipt_mail_id: made.id } }).eq('id', payment.id);
    }
    return made.id;
  } catch (err) {
    logger.warn('invoicePayments.receipt_skipped', { invoiceId: invoice?.id, error: err.message });
    return null;
  }
}

/**
 * The business's money people hear of it at once (its finance staff and owners): "Dana L. paid $42.00 + $8.00 tip".
 * Staff identities and the payer's last name beyond an initial stay out of it.
 */
async function notifyPaid(invoice, payment) {
  const { getTeamMembersWithPermissions } = require('../../utils/businessPermissions');
  const staff = await getTeamMembersWithPermissions(invoice.business_user_id, ['finance.view']);
  if (!staff.length) return;
  const name = payment.payer_id ? await shared.payerShortName(payment.payer_id) : guestCheckout.guestShortName(invoice.guest_name);
  // Which house it was is for those who open homes: with the street it is the address.
  const open = invoice.crew_day_link_id ? new Set((await getTeamMembersWithPermissions(invoice.business_user_id, ['profile.edit'])).map(String)) : new Set();
  const tip = payment.tip_cents || 0;
  const base = payment.amount_total - tip;
  const titleFor = (who) => (tip > 0 ? `${who} paid ${shared.money(base)} + ${shared.money(tip)} tip` : `${who} paid ${shared.money(payment.amount_total)}`);
  const toBusiness = payment.payee_id === invoice.business_user_id;
  // Crew Day may set or pause a payout after this payment was read. Never promise
  // a fixed delay or bank arrival from the earlier snapshot.
  let body;
  if (cameBy(invoice) === 'crew_day') {
    body = 'Crew Day payment received. Check Money for payout status.';
  } else {
    const waits = Date.parse(payment.payout_after) > Date.parse(payment.cooling_off_ends_at || payment.captured_at);
    const when = waits ? `after ${shared.dayText(payment.payout_after, await shared.businessTimeZone(invoice.business_user_id))}, 48 hours after the visit`
      : 'after a 48-hour review';
    const where = toBusiness && cameBy(invoice) === 'counter_qr' ? 'At your counter. ' : '';
    body = `${where}It reaches your ${toBusiness ? 'payout account' : 'wallet'} ${when}.`;
  }
  const { createNotification } = require('../notificationService');
  await Promise.all(staff.map((userId) => createNotification({
    userId,
    type: 'invoice_paid',
    title: titleFor(open.has(String(userId)) ? shared.withHouse(invoice, name) : name),
    body,
    link: `/app/businesses/${invoice.business_user_id}/dashboard?tab=money`,
    metadata: { invoice_id: invoice.id, business_id: invoice.business_user_id, amount_cents: payment.amount_total, tip_cents: tip, way_in: cameBy(invoice) },
    context: 'personal',
    idempotencyKey: `invoice-paid:${invoice.id}:${userId}`,
  }).catch((err) => logger.warn('invoicePayments.paid_notice_failed', { invoiceId: invoice.id, error: err.message }))));
}

// ── The webhook and the sweep ────────────────────────────────

/**
 * The card hold was placed (payment_intent.amount_capturable_updated): capture it and mark the invoice paid, as the
 * payer's confirm would. Throws while someone else is mid-capture, so Stripe sends the event again.
 */
async function onPaymentAuthorized(payment) {
  const invoiceId = payment?.metadata?.invoice_id;
  if (payment?.metadata?.type !== 'invoice_payment' || !invoiceId) return null;
  // A street day's hold stands until its work is done and reviewed: only where it stands is looked at.
  if (payment.metadata.crew_day_booking_id) return require('../crewDay/money').checkCard(payment.metadata.crew_day_booking_id);
  const result = await finalize(invoiceId, { paymentId: payment.id, source: 'webhook' });
  if (result.outcome === 'not_paid' && RETRY_STATES.has(result.paymentStatus)) {
    throw fail(503, 'CAPTURE_IN_PROGRESS', 'Invoice payment capture still in progress');
  }
  return result;
}

/**
 * Invoice payments nobody finished, asked about again (run by the hourly payout job; answers how many were paid):
 *  - a hold someone saw placed ('authorized'), or a capture that began and never finished ('capture_pending');
 *  - a payment sheet whose hold may have been placed with nobody told: the payer approved the card and closed the app,
 *    and the webhook never got through. Such a payment is still 'authorize_pending' here, and only Stripe knows. A
 *    hold lasts seven days, so nothing older is asked about; newest first.
 * Each is settled the one way every path settles it (finalize): captured and marked paid, as its payer approved.
 */
async function sweepAuthorized({ olderThanMs = 10 * 60 * 1000, limit = 50 } = {}) {
  const before = new Date(Date.now() - olderThanMs).toISOString();
  const holdsSince = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  const base = () => supabaseAdmin.from('Payment').select('id, metadata')
    .eq('metadata->>type', 'invoice_payment').is('gig_id', null).lte('updated_at', before)
    // A street day's holds have their own clock (crewDay/money.runHolds and runCharges).
    .is('metadata->>crew_day_booking_id', null);
  const [seen, unseen] = await Promise.all([
    base().in('payment_status', [PAYMENT_STATES.AUTHORIZED, PAYMENT_STATES.CAPTURE_PENDING]).order('updated_at').limit(limit),
    base().in('payment_status', [PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED])
      .gte('created_at', holdsSince).order('created_at', { ascending: false }).limit(limit),
  ]);
  if (seen.error || unseen.error) {
    logger.warn('invoicePayments.sweep_unread', { error: (seen.error || unseen.error).message });
    if (seen.error && unseen.error) return 0;
  }
  let paid = 0;
  for (const payment of [...(seen.data || []), ...(unseen.data || [])]) {
    try {
      const result = await finalize(payment.metadata.invoice_id, { paymentId: payment.id, source: 'sweep' });
      if (result.outcome === 'paid') paid += 1;
    } catch (err) {
      logger.warn('invoicePayments.sweep_item_failed', { paymentId: payment.id, error: err.message });
    }
  }
  return paid;
}

/**
 * Counter payments a customer started and left a day ago (they backed out of the card form, or changed the amount and
 * paid another): closed, and their unfinished payment let go at Stripe. Such a row is never listed while it waits (the
 * invoice lists leave unpaid counter rows out); this keeps them from piling up, each with a payment that could still
 * be completed by its id. Stripe says first whether it was paid after all; one being captured right now is left for
 * the next run. Run by the hourly payout job. Answers how many were closed.
 */
async function sweepAbandonedCounter({ olderThanMs = 24 * 60 * 60 * 1000, limit = 50 } = {}) {
  // A person's Pay the payer left unpaid (money loop) is the same: nobody's to list, closed after a day.
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('id, payment_id')
    .in('way_in', ['counter_qr', 'person_pay']).in('status', ['sent', 'viewed', 'overdue']).is('paid_at', null).is('plan_post_id', null)
    .lte('created_at', new Date(Date.now() - olderThanMs).toISOString()).order('created_at').limit(limit);
  if (error) {
    logger.warn('invoicePayments.counter_sweep_unread', { error: error.message });
    return 0;
  }
  let closed = 0;
  for (const invoice of data || []) {
    try {
      if (invoice.payment_id) {
        const check = await finalize(invoice.id, { source: 'counter_sweep' });
        if (check.outcome === 'paid') continue;
        if (check.outcome === 'not_paid' && RETRY_STATES.has(check.paymentStatus)) continue;
      }
      // Conditional on it still being unpaid: a payment confirmed meanwhile keeps it paid.
      const { data: rows, error: closeError } = await supabaseAdmin.from('BusinessInvoice').update({ status: 'void' })
        .eq('id', invoice.id).in('way_in', ['counter_qr', 'person_pay']).in('status', ['sent', 'viewed', 'overdue']).select('id, payment_id');
      if (closeError || !rows?.length) continue;
      closed += 1;
      // Its unfinished payment is let go; a capture that lands anyway is refunded in full (finalize, as a void does).
      if (rows[0].payment_id) await finalize(invoice.id, { paymentId: rows[0].payment_id, source: 'void' });
    } catch (err) {
      logger.warn('invoicePayments.counter_sweep_item_failed', { invoiceId: invoice.id, error: err.message });
    }
  }
  return closed;
}

module.exports = {
  wasPaid,
  TIP_PERCENTS, MIN_CARD_CENTS, MAX_INVOICE_CENTS, PAID_STATES,
  wayOf, cameBy, soldTypeOf, isPersonWay, isDeposit, isCrewDay, isCrewDayVisit, checkedTip, quote, couponFor, withCoupon, couponOf, businessNameOf, payeeFor, statementSuffix,
  startPayment, captureNow, captureAndSettle, finalize, fileReceipt, onPaymentAuthorized, sweepAuthorized, sweepAbandonedCounter, sweepAfterPaid, undoPayment,
  readInvoice, readPayment, uuidFrom,
};
