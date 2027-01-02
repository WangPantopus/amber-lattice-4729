// ============================================================
// Calendarly — session packages: purchase, credit redemption against a booking, and credit restore on cancel.
//
// Money (Wave A): a business's package is paid only into the business's own Stripe payout account (W4), never by
// its own team, and priced as a 'package' sale (sold_type, fee_pct, fee_basis, metadata.business_user_id). The hold is
// captured as soon as it is placed (the webhook, confirmPurchase, or the hourly sweep), and only a captured payment
// lets a session be used. The payout follows the other business payments (processPendingTransfers).
// ============================================================

const { createHash } = require('node:crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const stripeService = require('../../stripe/stripeService');
const { getStripeClient } = require('../../stripe/getStripeClient');
const { PAYMENT_STATES } = require('../../stripe/paymentStateMachine');

// A retried purchase offers a priced pack's checkout again only while the buyer still owes it.
const OWED_PAYMENT_STATES = [PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED];
// The buyer approved the card: the pack is theirs (a held payment is captured before a session is used).
const PAID_PAYMENT_STATES = [
  PAYMENT_STATES.AUTHORIZED,
  PAYMENT_STATES.CAPTURE_PENDING,
  PAYMENT_STATES.CAPTURED_HOLD,
  PAYMENT_STATES.TRANSFER_SCHEDULED,
  PAYMENT_STATES.TRANSFER_PENDING,
  PAYMENT_STATES.TRANSFERRED,
];
// The money moved: only these let a session be used, and count as sold.
const CAPTURED_PAYMENT_STATES = [
  PAYMENT_STATES.CAPTURED_HOLD,
  PAYMENT_STATES.TRANSFER_SCHEDULED,
  PAYMENT_STATES.TRANSFER_PENDING,
  PAYMENT_STATES.TRANSFERRED,
];

/** A dispute the business has not won: open, or lost. */
const disputeStands = (payment) => Boolean(payment.dispute_id) && payment.dispute_status !== 'won';

/**
 * True when a package payment still pays for its unused sessions: captured, no dispute standing, and either never refunded
 * or refunded in part by the business's refund, which took back the sessions it paid for (Wave A: the payment's
 * package_revoked_for_refunded matches what was refunded).
 */
function paymentCoversCredit(payment) {
  if (!payment || disputeStands(payment)) return false;
  const refunded = payment.refunded_amount || 0;
  if (CAPTURED_PAYMENT_STATES.includes(payment.payment_status) && !(refunded > 0)) return true;
  // Refunded in part by the business's refund (which took back the sessions it paid for): still good for the rest,
  // before its payout and after it (the payout moves a refunded_partial payment to transferred).
  return [PAYMENT_STATES.REFUNDED_PARTIAL, ...CAPTURED_PAYMENT_STATES].includes(payment.payment_status) && refunded > 0
    && String(payment.metadata?.package_revoked_for_refunded ?? '') === String(refunded);
}

async function readCredit(creditId) {
  const { data, error } = await supabaseAdmin.from('PackageCredit').select('*').eq('id', creditId).maybeSingle();
  if (error) throw error;
  return data;
}

/** The answer for a purchase whose credit already exists: the first attempt's credit. */
async function answerRetry(credit, pkg, buyerUserId, guest = null, expectedPriceCents = null) {
  const theirs = guest ? credit.guest_token_hash === guest.hash : credit.buyer_user_id === buyerUserId;
  if (credit.package_id !== pkg.id || !theirs) {
    return { success: false, error: 'PURCHASE_REQUEST_REUSED', message: 'This purchase request was already used. Open the package again to buy it.' };
  }
  if (!credit.payment_id) return { success: true, credit, clientSecret: null };
  const { data: payment, error } = await supabaseAdmin
    .from('Payment')
    .select('payment_status, stripe_payment_intent_id, amount_total')
    .eq('id', credit.payment_id)
    .maybeSingle();
  if (error || !payment) return { success: false, error: 'PAYMENT_UNAVAILABLE', message: 'Could not load this purchase. Please try again.' };
  if (PAID_PAYMENT_STATES.includes(payment.payment_status)) {
    return { success: true, credit, clientSecret: null, paymentId: credit.payment_id };
  }
  if (!OWED_PAYMENT_STATES.includes(payment.payment_status)) {
    return { success: false, error: 'PURCHASE_CLOSED', message: "This purchase didn't go through. Open the package again to buy it." };
  }
  // Started at another price than the one the buyer sees now: not this purchase. They start it again.
  if (expectedPriceCents !== null && payment.amount_total !== expectedPriceCents) return priceChanged(pkg);
  const clientSecret = await stripeService.getPaymentIntentClientSecret(payment.stripe_payment_intent_id);
  // Not paid yet, and the guest may have come back to correct their email: the receipt, and the link that saves it, go there.
  if (guest && (credit.guest_email !== guest.email || (credit.guest_name || null) !== guest.name)) {
    try {
      await require('../guestCheckout').correctPayment(credit.payment_id, guest);
    } catch (err) {
      return { success: false, status: err.statusCode, error: err.code, message: err.message };
    }
    const { data: corrected, error: saveError } = await supabaseAdmin.from('PackageCredit')
      .update({ guest_email: guest.email, guest_name: guest.name })
      .eq('id', credit.id).eq('guest_token_hash', guest.hash).is('receipt_emailed_at', null).select('*').maybeSingle();
    if (saveError || !corrected) return { success: false, error: 'PAYMENT_UNAVAILABLE', message: 'Could not load this purchase. Please try again.' };
    credit = corrected;
  }
  return { success: true, credit, clientSecret, paymentId: credit.payment_id };
}

// An unfinished checkout answers a purchase without a key for this long; the newest one only.
const OPEN_CHECKOUT_MS = 24 * 60 * 60 * 1000;
// Somebody who paid, or got a free one, this moment ago didn't ask for a second package: it is the same press, arriving late.
const JUST_PAID_MS = 5 * 1000;

const idFrom = (text) => createHash('sha256').update(text).digest('hex').slice(0, 32);

/** What an account bought last of this package, whatever became of it, with its payment; or null. Throws when unread. */
async function lastPurchase(pkg, buyerUserId) {
  const { data, error } = await supabaseAdmin.from('PackageCredit')
    .select('*, Payment:payment_id ( id, payee_id, payment_status, stripe_payment_intent_id, amount_total, amount_platform_fee, amount_to_payee, fee_pct, fee_basis, metadata, captured_at )')
    .eq('package_id', pkg.id).eq('buyer_user_id', buyerUserId)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1);
  if (error) throw error;
  return data?.[0] || null;
}

/**
 * The id of a purchase without a key: from who buys what on which terms, and what they bought before it. Two presses at
 * the same moment come to the same id, so the primary key lets one in and Stripe gets one key; the next purchase is another.
 */
const nextId = (pkg, buyerUserId, last, terms) => idFrom(JSON.stringify(['pantopus:package-credit:v2', pkg.id, buyerUserId, last?.id || null, ...terms]));

/** Whether an unpaid checkout is for exactly what is sold now: the price, the sessions, who is paid, the fee and the way in. */
function sameOffer({ Payment: payment, total }, pkg, { payeeId, way, priced }) {
  return total === pkg.sessions_count && payment.payee_id === payeeId && payment.metadata?.way_in === way
    && payment.amount_total === pkg.price_cents && payment.fee_basis === priced.feeBasis && Number(payment.fee_pct) === Number(priced.feePct)
    && payment.amount_platform_fee === priced.platformFeeCents && payment.amount_to_payee === priced.amountToPayeeCents;
}

/**
 * The answer for a purchase without a key when the buyer's last one is still it: an unpaid checkout for the same offer, or
 * one paid at this moment. Null: a new one is made. Stripe says where the checkout stands, so a dead one is never offered
 * again and a paid one never gets a second sheet. Throws when that can't be read.
 */
async function answerOpen(last, pkg, terms) {
  const { Payment: payment, ...credit } = last || {};
  if (!payment) return null;
  const age = (at) => Date.now() - Date.parse(at);
  const paid = { success: true, credit, clientSecret: null, paymentId: payment.id };
  if (PAID_PAYMENT_STATES.includes(payment.payment_status)) {
    return age(payment.captured_at || credit.created_at) < (payment.captured_at ? JUST_PAID_MS : OPEN_CHECKOUT_MS) ? paid : null;
  }
  if (!OWED_PAYMENT_STATES.includes(payment.payment_status) || !payment.stripe_payment_intent_id
    || age(credit.created_at) > OPEN_CHECKOUT_MS) return null;
  let intent;
  try {
    intent = await getStripeClient().paymentIntents.retrieve(payment.stripe_payment_intent_id);
  } catch (err) {
    if (err.code === 'resource_missing') return null;
    throw err;
  }
  if (['requires_capture', 'processing', 'succeeded'].includes(intent.status)) return paid; // the webhook is on its way
  if (intent.status === 'canceled' || !intent.client_secret || !sameOffer(last, pkg, terms)) return null;
  return { ...paid, clientSecret: intent.client_secret };
}

/** Nothing is charged at a price the buyer wasn't shown. */
function priceChanged(pkg) {
  const { money } = require('../businessMoney/shared');
  return { success: false, status: 409, error: 'PRICE_CHANGED', price_cents: pkg.price_cents || 0,
    message: `This package is ${pkg.price_cents > 0 ? `${money(pkg.price_cents)} now` : 'free now'}. Check it and try again.` };
}

/**
 * Buy a package: grant credits immediately for free packages, else create a PaymentIntent and
 * grant credits tied to that Payment. Bought by an account, or a business's priced one by a guest (`guest`,
 * guestCheckout.guestPayer's): theirs by its token's hash, and used once they save it to an account.
 * A purchase keeps its identity through an uncertain reply: a retry with the same
 * `clientRequestId` answers with the credit the first attempt granted (and a priced pack's
 * unpaid checkout) instead of granting another pack. Scoped to the package and the buyer,
 * using the existing primary key for races. Installed apps send no key: then the buyer's own unfinished checkout for
 * the same offer is the retry (answerOpen).
 * `expectedPriceCents` is the price the buyer was shown: another one answers PRICE_CHANGED and nothing starts.
 * @returns {Promise<{ success, credit?, clientSecret?, paymentId?, error?, message? }>}
 */
async function purchasePackage({ pkg, buyerUserId, clientRequestId, wayIn = null, guest = null, expectedPriceCents = null }) {
  if (!buyerUserId && !guest) return { success: false, error: 'SIGNIN_REQUIRED', message: 'Sign in to buy a package.' };
  if (!pkg || !pkg.is_active) return { success: false, error: 'PACKAGE_UNAVAILABLE' };
  const businessMoney = require('../businessMoney/shared');
  const businessId = pkg.owner_type === 'business' ? pkg.owner_user_id || pkg.owner_id : null;
  if (guest && !(businessId && pkg.price_cents > 0)) {
    return { success: false, status: 403, error: 'PACKAGE_NEEDS_ACCOUNT', message: 'Sign in to get this package.' };
  }
  // Nobody buys from their own business (its team and seats included).
  if (businessId && buyerUserId && await businessMoney.isBusinessInsider(businessId, buyerUserId)) {
    return { success: false, error: businessMoney.OWN_BUSINESS.code, message: businessMoney.OWN_BUSINESS.error };
  }

  let creditId = clientRequestId
    ? idFrom(`pantopus:package-credit:v1:${pkg.id.toLowerCase()}:${guest ? `guest-${guest.ref}` : buyerUserId.toLowerCase()}:${clientRequestId.toLowerCase()}`)
    : null;
  if (creditId) {
    const existing = await readCredit(creditId);
    if (existing) return answerRetry(existing, pkg, buyerUserId, guest, expectedPriceCents);
  }
  // A block, either way, with the business or an owner of it: nothing new is bought, as nothing is booked. One already
  // started is answered above.
  if (businessId && buyerUserId) {
    try {
      if (await require('../blockService').isBlockedWithBusiness(buyerUserId, businessId)) {
        return { success: false, status: 422, error: 'UNABLE_TO_BOOK', message: "You can't book with this business." };
      }
    } catch (_) {
      return { success: false, status: 503, error: 'PAYMENT_UNAVAILABLE', message: 'Could not load this purchase. Please try again.' };
    }
  }
  if (expectedPriceCents !== null && expectedPriceCents !== (pkg.price_cents || 0)) return priceChanged(pkg);
  const grantCredit = (paymentId) => {
    const row = { package_id: pkg.id, buyer_user_id: buyerUserId || null, total: pkg.sessions_count, remaining: pkg.sessions_count,
      ...(guest ? { guest_email: guest.email, guest_name: guest.name, guest_token_hash: guest.hash } : {}) };
    if (paymentId) row.payment_id = paymentId;
    return (creditId
      ? supabaseAdmin.from('PackageCredit').upsert({ ...row, id: creditId }, { onConflict: 'id', ignoreDuplicates: true })
      : supabaseAdmin.from('PackageCredit').insert(row))
      .select('*')
      .maybeSingle();
  };
  // No row back: a concurrent retry of the same purchase granted it first.
  const answerConcurrentRetry = async () => {
    const existing = creditId ? await readCredit(creditId) : null;
    if (existing) return answerRetry(existing, pkg, buyerUserId, guest, expectedPriceCents);
    return { success: false, error: 'GRANT_FAILED', message: 'Could not grant the package.' };
  };

  // Free package — grant credits directly.
  if (!pkg.price_cents || pkg.price_cents <= 0) {
    if (!creditId) {
      let last;
      try {
        last = await lastPurchase(pkg, buyerUserId);
      } catch (err) {
        logger.warn('[packageService] last purchase not read', { packageId: pkg.id, error: err.message });
        return { success: false, error: 'GRANT_FAILED', message: 'Could not grant the package.' };
      }
      // The free one they got a few seconds ago is this press, arriving twice.
      if (last && !last.payment_id && last.total === pkg.sessions_count && Date.now() - Date.parse(last.created_at) < JUST_PAID_MS) {
        const { Payment: _none, ...credit } = last;
        return { success: true, credit, clientSecret: null };
      }
      creditId = nextId(pkg, buyerUserId, last, [0]);
    }
    const { data: credit, error } = await grantCredit(null);
    if (error) return { success: false, error: 'GRANT_FAILED', message: error.message };
    if (!credit) return answerConcurrentRetry();
    return { success: true, credit, clientSecret: null };
  }

  // Wallets, payouts and refunds are in US dollars: a pack priced in another currency is never charged.
  if (String(pkg.currency || 'USD').toUpperCase() !== 'USD') {
    return { success: false, error: 'CURRENCY_UNSUPPORTED', message: "This package can't be bought right now: its price isn't in US dollars." };
  }
  const payeeId = pkg.owner_user_id;
  if (!payeeId) return { success: false, error: 'NO_PAYEE', message: 'This package has no payee configured.' };
  // A business is paid only into its own payout account (W4): never a business wallet nobody can open.
  if (businessId && !(await businessMoney.payoutAccountReady(businessId))) {
    return { success: false, error: businessMoney.CANNOT_RECEIVE.code, message: businessMoney.CANNOT_RECEIVE.error };
  }
  const way = wayIn === 'directory' ? 'directory' : 'package_link';
  const basis = businessId
    ? await businessMoney.feeBasisFor({ businessUserId: businessId, customerUserId: buyerUserId, discovered: way === 'directory' })
    : 'pantopus';

  const guestCheckout = require('../guestCheckout');
  if (guest) {
    try {
      await guestCheckout.checkLimits({ email: guest.email, businessId });
    } catch (err) {
      return { success: false, status: err.statusCode, error: err.code, message: err.message };
    }
  }
  if (!creditId) { // an app from before the key, and never a guest
    const priced = await stripeService.priceSale({ businessUserId: businessId || payeeId, soldType: 'package', amountCents: pkg.price_cents, basis });
    let last;
    try {
      last = await lastPurchase(pkg, buyerUserId);
      const open = await answerOpen(last, pkg, { payeeId, way, priced });
      if (open) return open;
    } catch (err) {
      logger.warn('[packageService] open purchase not read', { packageId: pkg.id, error: err.message });
      return { success: false, status: 503, error: 'PAYMENT_UNAVAILABLE', message: 'Could not load this purchase. Please try again.' };
    }
    creditId = nextId(pkg, buyerUserId, last, [pkg.price_cents, pkg.sessions_count, payeeId, way, priced.feeBasis, priced.feePct, priced.amountToPayeeCents]);
  }
  const res = await stripeService.createPaymentIntentForGig({
    payerId: buyerUserId || null,
    guest: guest ? guestCheckout.paymentGuest({ guest }) : null,
    payeeId,
    gigId: null,
    amount: pkg.price_cents,
    currency: pkg.currency || 'USD',
    feeRateSubjectId: businessId || payeeId,
    metadata: { kind: 'package', package_id: pkg.id, way_in: way, ...(businessId ? { business_user_id: businessId } : {}) },
    description: `Pantopus package — ${pkg.name || 'Sessions'}`,
    // What was sold (shared piece 4).
    sale: { soldType: 'package', soldId: pkg.id, basis },
    paymentType: 'package_payment',
    // One intent per purchase: Stripe answers a retry of this create with the same intent.
    ...(creditId ? { idempotencyKey: `package-buy:${creditId}` } : {}),
  });
  if (!res || !res.success) return { success: false, error: 'PAYMENT_INTENT_FAILED', message: (res && res.error) || 'Could not start payment.' };

  const { data: credit, error: cErr } = await grantCredit(res.paymentId);
  if (cErr) return { success: false, error: 'GRANT_FAILED', message: cErr.message };
  if (!credit) return answerConcurrentRetry();

  return { success: true, credit, clientSecret: res.clientSecret, paymentId: res.paymentId };
}

/**
 * Verify that a package credit is either free (payment_id is null) or backed by a
 * confirmed, un-refunded, un-disputed Stripe payment. When the local row is still
 * waiting on its hold (webhook lag right after checkout), ask Stripe once and record
 * a placed hold the way its webhook does before refusing.
 */
async function readPackagePayment(paymentId) {
  const { data, error } = await supabaseAdmin.from('Payment')
    .select('id, payer_id, payee_id, payment_status, stripe_payment_intent_id, refunded_amount, dispute_id, dispute_status, metadata, captured_at, payment_type')
    .eq('id', paymentId).maybeSingle();
  if (error) throw error;
  return data;
}

// Not captured yet, and still may be.
const UNSETTLED_PAYMENT_STATES = [
  PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED, PAYMENT_STATES.AUTHORIZED, PAYMENT_STATES.CAPTURE_PENDING,
];

/**
 * Only Stripe says a pack is paid: its payment is synced with the intent and a placed hold captured (the buyer approved
 * it), as every business payment is (invoicePayments.captureAndSettle): the buyer's confirm and the webhook can both be
 * here at once, and both answer where the payment stands. Throws when Stripe can't be read.
 */
async function captureHeld(paymentId) {
  const payment = await readPackagePayment(paymentId);
  if (!payment || !UNSETTLED_PAYMENT_STATES.includes(payment.payment_status)) return payment;
  await require('../businessMoney/invoicePayments').captureAndSettle(paymentId);
  const now = await readPackagePayment(paymentId);
  await onCaptured(now); // each step once, whoever gets here first
  return now;
}

/**
 * A pack's payment was captured: its card-fee share is fixed when the business pays it, and the business now knows
 * the buyer as a customer (feature 'package'). Never fails the purchase.
 */
async function onCaptured(payment) {
  try {
    if (!payment || !CAPTURED_PAYMENT_STATES.includes(payment.payment_status)) return;
    await stripeService.settleCardFeeShare(payment.id).catch(() => null);
    const businessId = payment.metadata?.business_user_id;
    if (!businessId) return;
    // The buyer's email receipt, once, whoever gets here first.
    const { data: credit } = await supabaseAdmin.from('PackageCredit').select('id').eq('payment_id', payment.id).maybeSingle();
    if (credit) void require('../receipts/receiptEmails').sendFor('package', credit.id);
    const { data: full } = await supabaseAdmin.from('Payment').select('fee_basis').eq('id', payment.id).maybeSingle();
    await require('../businessCustomers').recordBusinessContact({
      businessUserId: businessId, userId: payment.payer_id, feature: 'package',
      wayIn: payment.metadata?.way_in || 'package_link', basis: full?.fee_basis || 'own', at: payment.captured_at,
    });
  } catch (err) {
    logger.warn('[packageService] captured package follow-up skipped', { paymentId: payment?.id, error: err.message });
  }
}

/**
 * Verify that a package credit is either free (payment_id is null) or backed by a captured, un-disputed Stripe
 * payment that still pays for its unused sessions. A held payment (the buyer approved the card, and nothing captured
 * it yet) is captured first; one still waiting on its hold is read from Stripe once.
 */
async function verifyCreditPayment(credit) {
  if (!credit?.payment_id) return { paid: true };
  let payment;
  try {
    payment = await readPackagePayment(credit.payment_id);
  } catch (_) {
    payment = null;
  }
  if (!payment) {
    return { paid: false, error: 'PAYMENT_UNAVAILABLE', message: 'Could not verify payment for this package.' };
  }
  if (paymentCoversCredit(payment)) return { paid: true };
  if (disputeStands(payment) || (payment.refunded_amount || 0) > 0) {
    return { paid: false, error: 'PAYMENT_NOT_CONFIRMED', message: 'This package payment is no longer active.' };
  }
  if (UNSETTLED_PAYMENT_STATES.includes(payment.payment_status)) {
    try {
      const now = await captureHeld(payment.id);
      if (paymentCoversCredit(now)) return { paid: true };
    } catch (err) {
      logger.warn('[packageService] Stripe reconcile failed while verifying package credit', {
        creditId: credit.id,
        paymentId: payment.id,
        error: err.message,
      });
    }
  }
  return {
    paid: false,
    error: 'PAYMENT_NOT_CONFIRMED',
    message: 'Complete payment for this package before using its credits.',
  };
}

/**
 * POST /api/scheduling/packages/credits/:creditId/confirm — the buyer's payment sheet closed: the hold is captured
 * once Stripe says it was placed. Answers { credit, paid, payment_status } or { error }.
 */
async function confirmPurchase({ creditId, buyerUserId, guestToken = null }) {
  const credit = await readCredit(creditId);
  const theirs = credit && (buyerUserId ? credit.buyer_user_id === buyerUserId : require('../guestCheckout').opens('package', credit, guestToken));
  if (!theirs) return { success: false, error: 'CREDIT_NOT_FOUND' };
  if (!credit.payment_id) return { success: true, credit, paid: true, payment_status: null };
  let payment;
  // Stripe can take a moment to place the hold once the sheet has closed: asked once more, then whoever waits asks again.
  for (let check = 0; check < 2; check++) {
    if (check) await new Promise((resolve) => setTimeout(resolve, 1000));
    payment = await captureHeld(credit.payment_id);
    if (payment?.payment_status !== PAYMENT_STATES.AUTHORIZE_PENDING) break;
  }
  return { success: true, credit, paid: paymentCoversCredit(payment), payment_status: payment?.payment_status || null };
}

/**
 * Package payments nobody finished, asked about again (answers how many were captured): a hold someone saw placed or a
 * capture that never finished; and a checkout whose hold may have been placed with nobody told (the app closed and the
 * webhook was missed), which is still 'authorize_pending' here. A hold lasts seven days, so nothing older is asked about.
 */
async function sweepAuthorized({ olderThanMs = 10 * 60 * 1000, limit = 50 } = {}) {
  const before = new Date(Date.now() - olderThanMs).toISOString();
  const holdsSince = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  const base = () => supabaseAdmin.from('Payment').select('id').eq('payment_type', 'package_payment').lte('updated_at', before);
  const [seen, unseen] = await Promise.all([
    base().in('payment_status', [PAYMENT_STATES.AUTHORIZED, PAYMENT_STATES.CAPTURE_PENDING]).order('updated_at').limit(limit),
    base().in('payment_status', [PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED])
      .gte('created_at', holdsSince).order('created_at', { ascending: false }).limit(limit),
  ]);
  if (seen.error && unseen.error) throw seen.error;
  let taken = 0;
  for (const row of [...(seen.data || []), ...(unseen.data || [])]) {
    try {
      const now = await captureHeld(row.id);
      if (CAPTURED_PAYMENT_STATES.includes(now?.payment_status)) taken += 1;
    } catch (err) {
      logger.warn('[packageService] package hold sweep item failed', { paymentId: row.id, error: err.message });
    }
  }
  return taken;
}

/**
 * Why this person's credit can't be used for this owner's service: { status, error, message }; null when it can. The
 * credit must come from a package sold by the same owner and, when the package is for one event type, for that one.
 * @param {{ owner_type: string, owner_id: string, event_type_id: string }} target  a booking, or what is being booked
 */
async function creditRefusal({ creditId, userId, target }) {
  const { data: credit, error } = await supabaseAdmin.from('PackageCredit')
    .select('id, buyer_user_id, remaining, expires_at, payment_id, BookingPackage:package_id ( owner_type, owner_id, event_type_id )')
    .eq('id', creditId).maybeSingle();
  if (error) return { status: 503, error: 'PAYMENT_UNAVAILABLE', message: "We couldn't check your package. Please try again." };
  if (!credit || credit.buyer_user_id !== userId) return { status: 404, error: 'CREDIT_NOT_FOUND', message: "We couldn't find that package." };
  const pkg = credit.BookingPackage;
  if (pkg && (pkg.owner_type !== target.owner_type || pkg.owner_id !== target.owner_id)) {
    return { status: 400, error: 'CREDIT_WRONG_OWNER', message: 'This credit cannot be used here.' };
  }
  if (pkg && pkg.event_type_id && pkg.event_type_id !== target.event_type_id) {
    return { status: 400, error: 'CREDIT_WRONG_EVENT_TYPE', message: 'This credit is for a different appointment type.' };
  }
  if (credit.expires_at && Date.parse(credit.expires_at) <= Date.now()) {
    return { status: 409, error: 'CREDIT_EXPIRED', message: 'This package has expired.' };
  }
  if (credit.remaining <= 0) return { status: 409, error: 'NO_CREDIT_REMAINING', message: 'This package has no sessions left.' };
  return null;
}

/** Whether this credit is this person's to use for this business's service, and was bought before any block standing between them. Throws when unread. */
async function boughtBeforeBlock({ creditId, userId, target }) {
  const refusal = await creditRefusal({ creditId, userId, target });
  if (refusal?.status === 503) throw new Error(refusal.message);
  if (refusal) return false;
  const [credit, since] = await Promise.all([readCredit(creditId), require('../blockService').blockedWithBusinessSince(userId, target.owner_id)]);
  return Boolean(credit) && (!since || Date.parse(credit.created_at) < Date.parse(since));
}

/**
 * Where a person's packages can be used, for their list of them (each already known to be paid for): `usable` (sessions
 * left and not expired, as creditRefusal asks), and for a business's package `owner_name`, `page_slug` (its live booking
 * page; null when there is none, the business isn't published or booking is off) and `event_type_slug` (when the package
 * is for one service that is still offered). Never throws: what couldn't be read is null.
 */
async function describeCredits(credits) {
  const ofBusiness = (credit) => (credit.BookingPackage?.owner_type === 'business' ? credit.BookingPackage.owner_id : null);
  const owners = [...new Set(credits.map(ofBusiness).filter(Boolean))];
  const services = [...new Set(credits.map((credit) => ofBusiness(credit) && credit.BookingPackage.event_type_id).filter(Boolean))];
  const names = new Map();
  const pages = new Map();
  const offered = new Map();
  try {
    const { schedulingOn } = require('./schedulingShared');
    const { isUnpublishedBusiness } = require('../../utils/visibilityPolicy');
    const none = { data: [], error: null };
    const [users, live, types, hidden] = await Promise.all([
      owners.length ? supabaseAdmin.from('User').select('id, name').in('id', owners) : none,
      owners.length && schedulingOn() ? supabaseAdmin.from('BookingPage').select('id, slug, owner_id').eq('owner_type', 'business').eq('is_live', true)
        .in('owner_id', owners).order('created_at', { ascending: true }) : none,
      services.length ? supabaseAdmin.from('EventType').select('id, slug, page_id, owner_id')
        .eq('owner_type', 'business').eq('is_active', true).in('id', services) : none,
      Promise.all(owners.map(async (id) => ((await isUnpublishedBusiness(id)) ? id : null))),
    ]);
    for (const { error } of [users, live, types]) if (error) throw error;
    for (const user of users.data) names.set(user.id, user.name || null);
    for (const page of live.data) if (!hidden.includes(page.owner_id)) pages.set(page.owner_id, [...(pages.get(page.owner_id) || []), page]);
    for (const type of types.data) offered.set(type.id, type);
  } catch (err) {
    logger.warn('packages.where_used_unread', { error: err.message });
  }
  return credits.map((credit) => {
    const owner = ofBusiness(credit);
    const service = owner ? offered.get(credit.BookingPackage.event_type_id) : null;
    const open = pages.get(owner) || [];
    // A package for one service opens the page that service is on.
    const page = credit.BookingPackage?.event_type_id ? open.find((p) => p.id === service?.page_id && service.owner_id === owner) : open[0];
    return {
      ...credit,
      usable: credit.remaining > 0 && !(credit.expires_at && Date.parse(credit.expires_at) <= Date.now()),
      owner_name: names.get(owner) || null,
      page_slug: page?.slug || null,
      event_type_slug: page && service ? service.slug : null,
    };
  });
}

/**
 * Redeem one session credit against a booking (atomic optimistic decrement). A booking billed meanwhile takes none;
 * `oldBillId` is the cancelled bill it may have.
 */
async function redeemForBooking({ bookingId, creditId, userId, oldBillId = null }) {
  const { data: credit } = await supabaseAdmin.from('PackageCredit').select('*').eq('id', creditId).maybeSingle();
  if (!credit || credit.buyer_user_id !== userId) return { success: false, error: 'CREDIT_NOT_FOUND' };
  const paidCheck = await verifyCreditPayment(credit);
  if (!paidCheck.paid) {
    return { success: false, error: paidCheck.error, message: paidCheck.message };
  }
  if (credit.remaining <= 0) return { success: false, error: 'NO_CREDIT_REMAINING' };
  // Guarded decrement (remaining unchanged since read) — prevents double-spend under concurrency.
  const { data: dec } = await supabaseAdmin
    .from('PackageCredit')
    .update({ remaining: credit.remaining - 1 })
    .eq('id', creditId)
    .eq('remaining', credit.remaining)
    .select('id');
  if (!dec || !dec.length) return { success: false, error: 'REDEEM_CONFLICT', message: 'Please try again.' };
  // `.is('package_credit_id', null)` makes this write the serialization point for the
  // booking↔credit link. Without it, two concurrent applies both link (the second
  // silently overwrites the first) while both decrements stand — one credit is lost.
  const { data: linked, error: bErr } = await supabaseAdmin
    .from('Booking')
    .update({ package_credit_id: creditId })
    .eq('id', bookingId)
    .is('package_credit_id', null)
    .or(`balance_invoice_id.is.null${oldBillId ? `,balance_invoice_id.eq.${oldBillId}` : ''}`)
    .select('id');
  if (bErr || !linked || !linked.length) {
    // Booking gone, billed meanwhile, or a credit is already applied — give back this request's session. An increment, never a write of
    // the count read earlier: sibling bookings may have used sessions of this pack since.
    await restoreCredit(creditId, bookingId);
    return { success: false, error: 'BOOKING_CHANGED', message: 'This booking just changed. Please try again.' };
  }
  return { success: true, remaining: credit.remaining - 1 };
}

/** Give one session back to a credit row (never above its total). Best-effort. */
async function restoreCredit(creditId, bookingId) {
  // One credit row is a pack of N sessions shared by many bookings, so concurrent restores
  // (decline + cancel on sibling bookings) are ordinary. CAS + bounded retry mirrors
  // redeemForBooking's guarded decrement; a plain read-add-write drops increments.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data: credit } = await supabaseAdmin.from('PackageCredit').select('id, remaining, total').eq('id', creditId).maybeSingle();
    if (!credit || credit.remaining >= credit.total) return;
    const { data: bumped } = await supabaseAdmin
      .from('PackageCredit')
      .update({ remaining: credit.remaining + 1 })
      .eq('id', credit.id)
      .eq('remaining', credit.remaining)
      .select('id');
    if (bumped && bumped.length) return;
  }
  logger.warn('[packageService] credit restore lost CAS race 3x — leaving un-restored', { creditId, bookingId });
}

/** Restore a session credit when a credit-redeemed booking is cancelled. Best-effort. */
async function restoreForBooking(booking) {
  if (!booking || !booking.package_credit_id) return;
  await restoreCredit(booking.package_credit_id, booking.id);
}

module.exports = {
  purchasePackage,
  creditRefusal,
  boughtBeforeBlock,
  describeCredits,
  redeemForBooking,
  restoreForBooking,
  verifyCreditPayment,
  confirmPurchase,
  captureHeld,
  onCaptured,
  sweepAuthorized,
  paymentCoversCredit,
  PAID_PAYMENT_STATES,
  OWED_PAYMENT_STATES,
  CAPTURED_PAYMENT_STATES,
};
