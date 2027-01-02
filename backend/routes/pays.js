// ============================================================
// STRIPE PAYMENT ROUTES
// REST API endpoints for payments and Connect accounts
// ============================================================

const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const supabaseAdmin = require('../config/supabaseAdmin');
const stripeService = require('../stripe/stripeService');
const { payeeKeeps } = require('../services/walletSettlementService');
const taskFee = require('../services/taskFee');
const { isLaunchFeatureEnabled } = require('../utils/featureFlags');
const { publicPayment, payerPayment, payeePayment, paymentRowAmounts, publicGigFee, capturedFeeCents, statusForPayee } = require('../stripe/gigPaymentProof');
const verifyToken = require('../middleware/verifyToken');
const { requireAdmin } = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const Joi = require('joi');
const { serverUtcForm } = require('../utils/echoedTimestamps');
const logger = require('../utils/logger');
const { PAYMENT_STATES, isHoldGoingBack } = require('../stripe/paymentStateMachine');
const { getRequestSessionScope, requireExpectedSessionScope } = require('../utils/requestSessionScope');
const { loadChatPeople, chatPersonRow } = require('../services/chatPeople');
const { itemsOn } = require('../services/deals/switches');
const payoutSetup = require('../services/payoutSetup');
const { normalizeUsNumber } = require('../services/fastCheck/phoneProvider');
const itemFacts = require('../services/deals/items/facts');

// The other person on a payment goes by their Local Profile, as on the task or in the chat; a business, or anyone
// without one, by the account (services/chatPeople.js). The caller's own side keeps the account row.
//
// A customer who paid a business's invoice paid the business, even when the money went to its owner's wallet (a
// business without a payout account): they see the business as the payee, never the person behind it (identity
// firewall design §9.3).
function paidBusinessId(payment, userId) {
  const businessId = payment?.metadata?.type === 'invoice_payment' ? payment.metadata.business_user_id : null;
  return businessId && String(payment.payer_id) === String(userId) ? businessId : null;
}
async function paymentPeople(payments, userId) {
  return loadChatPeople((payments || []).map((p) => (String(p?.payer_id) === String(userId)
    ? paidBusinessId(p, userId) || p?.payee_id
    : p?.payer_id)));
}
function withNamedParties(visible, people, payment, userId) {
  const businessId = paidBusinessId(payment, userId);
  return {
    ...visible,
    payer: chatPersonRow(visible.payer, people),
    ...(businessId
      ? { payee_id: businessId, payee: chatPersonRow({ id: businessId }, people) }
      : { payee: chatPersonRow(visible.payee, people) }),
  };
}

const paymentHistoryReadLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || req.ip,
  message: { error: 'Too many payment history requests. Please try again shortly.' },
});

// `exact` is expensive on hot financial tables; use planner-based counts and
// mark totals as approximate in responses.
const COUNT_MODE = 'planned';

function sanitizeStripeErrorMessage(err, fallback = 'Payment service is temporarily unavailable. Please try again.') {
  const raw = String(err?.message || '');
  const normalized = raw.toLowerCase();
  if (
    normalized.includes('you did not provide an api key') ||
    normalized.includes('authorization header') ||
    normalized.includes('invalid api key')
  ) {
    return fallback;
  }
  return raw || fallback;
}

const SPENDING_PAID_STATUSES = new Set([
  'captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred',
  'refund_pending', 'refunded_partial', 'refunded_full', 'disputed',
  'succeeded', 'processing',
]);

function toIsoOrNull(dateValue) {
  if (!dateValue) return null;
  const dt = new Date(String(dateValue));
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
}

function normalizeSpending(raw) {
  const totalPayments = Number(raw?.totalPayments ?? raw?.total_payments ?? 0) || 0;
  const totalSpent = Number(raw?.totalSpent ?? raw?.total_spent ?? 0) || 0;
  const totalPaid = Number(raw?.totalPaid ?? raw?.total_paid ?? 0) || 0;
  const totalRefunded = Number(raw?.totalRefunded ?? raw?.total_refunded ?? 0) || 0;
  const currency = raw?.currency || 'USD';

  return {
    totalPayments,
    total_payments: totalPayments,
    totalSpent,
    total_spent: totalSpent,
    totalPaid,
    total_paid: totalPaid,
    totalRefunded,
    total_refunded: totalRefunded,
    currency,
  };
}

const AGGREGATE_SPENDING_LIMIT = 10000;

async function aggregateSpending(userId, startDate = null, endDate = null) {
  let query = supabaseAdmin
    .from('Payment')
    .select('amount_total, refunded_amount, payment_status, captured_at, created_at, metadata')
    .eq('payer_id', userId)
    .order('created_at', { ascending: false })
    .limit(AGGREGATE_SPENDING_LIMIT);

  if (startDate) query = query.gte('created_at', new Date(String(startDate)).toISOString());
  if (endDate) query = query.lte('created_at', new Date(String(endDate)).toISOString());

  const { data: rows, error: qErr } = await query;

  if (qErr) throw new Error(qErr.message);

  if (rows && rows.length >= AGGREGATE_SPENDING_LIMIT) {
    logger.warn('aggregateSpending fallback hit safety cap', { userId, limit: AGGREGATE_SPENDING_LIMIT });
  }

  let totalPayments = 0;
  let totalSpent = 0;
  let totalPaid = 0;
  let totalRefunded = 0;

  for (const row of (rows || [])) {
    const status = String(row?.payment_status || '');
    if (!SPENDING_PAID_STATUSES.has(status) || isHoldGoingBack(row)) continue;
    // A charged poster-fault fee spent only the captured fee, not the authorized amount.
    const amount = capturedFeeCents(row) ?? (Number(row?.amount_total || 0) || 0);
    const refunded = Number(row?.refunded_amount || 0) || 0;
    totalPayments += 1;
    totalSpent += amount;
    totalRefunded += refunded;
    totalPaid += Math.max(0, amount - refunded);
  }

  return normalizeSpending({
    totalPayments,
    totalSpent,
    totalPaid,
    totalRefunded,
    currency: 'USD',
  });
}

/**
 * The totals as the Payments screen shows them, where "Total spent" is `total_spent`: what they paid less what came back to
 * them. A refund that their bank sent back never reached them, so it counts as spent (services/returnedRefunds.js).
 */
async function spentAfterRefunds(userId, totals, startDate, endDate) {
  const returnedRefunds = require('../services/returnedRefunds');
  let { totalPaid, totalRefunded } = totals;
  if (totalRefunded > 0) {
    let query = supabaseAdmin
      .from('Refund')
      .select('payment:payment_id!inner(id, amount_total, refunded_amount, payment_status, created_at, metadata)')
      .eq('payment.payer_id', userId)
      .not('metadata->>returned', 'is', null);
    if (startDate) query = query.gte('payment.created_at', startDate);
    if (endDate) query = query.lte('payment.created_at', endDate);
    const { data, error } = await query;
    if (error) logger.warn('Returned refunds not read for total spent', { userId, error: error.message });
    const payments = [...new Map((data || []).map((row) => [row.payment?.id, row.payment])).values()]
      .filter((payment) => payment && SPENDING_PAID_STATUSES.has(payment.payment_status));
    const returned = await returnedRefunds.shownFor(payments.map((payment) => payment.id));
    for (const payment of payments) {
      const amount = capturedFeeCents(payment) ?? (Number(payment.amount_total || 0) || 0);
      const refunded = Number(payment.refunded_amount || 0) || 0;
      const reached = returnedRefunds.payerReads(refunded, returned.get(payment.id)).cents;
      totalPaid += Math.max(0, amount - reached) - Math.max(0, amount - refunded);
      totalRefunded += reached - refunded;
    }
  }
  return normalizeSpending({ ...totals, totalSpent: totalPaid, totalPaid, totalRefunded });
}

// ============ VALIDATION SCHEMAS ============

const createConnectAccountSchema = Joi.object({
  country: Joi.string().length(2).default('US'),
  businessType: Joi.string().valid('individual', 'company').default('individual')
});

const createPaymentSchema = Joi.object({
  gigId: Joi.string().uuid().optional(),
  listingId: Joi.string().uuid().optional(),
  offerId: Joi.string().uuid().optional(),
  description: Joi.string().max(500).optional(),
  paymentMethodId: Joi.string().optional(), // Stripe payment method ID
  metadata: Joi.object().optional()
})
  // The server must derive payee + amount from one authoritative order
  // reference. Listing checkouts are identified by the listing/offer pair.
  .xor('gigId', 'offerId')
  .with('listingId', 'offerId')
  .with('offerId', 'listingId');

const attachPaymentMethodSchema = Joi.object({
  paymentMethodId: Joi.string().pattern(/^pm_[A-Za-z0-9]+$/).max(255).required()
});

const createRefundSchema = Joi.object({
  requestId: Joi.string().uuid().optional(),
  amount: Joi.number().integer().min(50).optional(), // If not provided, full refund
  reason: Joi.string().valid(
    'duplicate', 'fraudulent', 'requested_by_customer', 
    'work_not_completed', 'other'
  ).required(),
  description: Joi.string().max(500).optional()
});

function paymentRouteError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function dollarsToCents(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.round(number * 100);
}

function assertPayableAmount(amount) {
  if (!Number.isInteger(amount) || amount < 50) {
    throw paymentRouteError(400, 'Order amount must be at least $0.50');
  }
}

const PAYABLE_GIG_STATUSES = new Set(['assigned', 'in_progress', 'completed']);
const ACCEPTED_BID_STATUSES = ['accepted', 'assigned', 'pending_payment'];
const REUSABLE_CHECKOUT_PAYMENT_STATUSES = new Set([
  PAYMENT_STATES.AUTHORIZE_PENDING,
  PAYMENT_STATES.AUTHORIZED,
  'pending',
  'requires_payment_method',
  'requires_confirmation',
  'processing',
]);
const RETRYABLE_CHECKOUT_PAYMENT_STATUSES = new Set([
  PAYMENT_STATES.AUTHORIZATION_FAILED,
]);
const IGNORED_CHECKOUT_PAYMENT_STATUSES = new Set([
  PAYMENT_STATES.CANCELED,
  'canceled',
  'failed',
]);
const BLOCKING_CHECKOUT_PAYMENT_STATUSES = new Set([
  PAYMENT_STATES.CAPTURE_PENDING,
  PAYMENT_STATES.CAPTURED_HOLD,
  PAYMENT_STATES.TRANSFER_SCHEDULED,
  PAYMENT_STATES.TRANSFER_PENDING,
  PAYMENT_STATES.TRANSFERRED,
  PAYMENT_STATES.REFUND_PENDING,
  PAYMENT_STATES.REFUNDED_PARTIAL,
  PAYMENT_STATES.REFUNDED_FULL,
  PAYMENT_STATES.DISPUTED,
  'succeeded',
  'refunded',
  'partially_refunded',
]);

function paymentStatus(payment) {
  return String(payment?.payment_status || '').toLowerCase();
}

function paymentHasSameTerms(payment, { payerId, checkout }) {
  return (
    String(payment?.payer_id) === String(payerId) &&
    String(payment?.payee_id) === String(checkout.payeeId) &&
    Number(payment?.amount_total) === Number(checkout.amount)
  );
}

function metadataMatches(metadata = {}, expected = {}) {
  return Object.entries(expected).every(([key, value]) => String(metadata?.[key] || '') === String(value));
}

function checkoutIdempotencyKey({ payerId, checkout, letGo = 0, fee = null }) {
  if (checkout.gigId) {
    // Stripe refuses the same key with anything else in it for a day: another fee is another key.
    return `payment-intent:gig:${checkout.gigId}:${payerId}:${checkout.amount}${fee?.version ? `:${fee.version}:${fee.basis}:${fee.platformFee}` : ''}`;
  }
  // Stripe answers the same key with the same intent: after a hold was let go, the next try needs one of its own.
  return `payment-intent:listing-offer:${checkout.listingId}:${checkout.offerId}:${payerId}:${checkout.amount}:${checkout.itemRate?.pct}+${checkout.itemRate?.fixed_cents}${letGo ? `:${letGo}` : ''}`;
}

async function resolveAcceptedGigBid({ gigId, acceptedBy }) {
  if (!acceptedBy) return null;

  const { data, error } = await supabaseAdmin
    .from('GigBid')
    .select('id, bid_amount, status')
    .eq('gig_id', gigId)
    .eq('user_id', acceptedBy)
    .in('status', ACCEPTED_BID_STATUSES)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  // The accepted bid sets the price. Read as "no bid", a failed lookup charged the
  // task's listed price instead of the amount the two people agreed.
  if (error) {
    logger.warn('Payment intent: accepted bid lookup failed', { gigId, acceptedBy, error: error.message });
    throw paymentRouteError(503, 'Payment details are unavailable. Please try again.');
  }
  return data || null;
}

async function resolveGigCheckout({ payerId, gigId }) {
  const { data: gig, error } = await supabaseAdmin
    .from('Gig')
    .select('id, user_id, accepted_by, title, status, price, origin_home_id, payment_id, payment_status')
    .eq('id', gigId)
    .single();

  if (error || !gig) {
    throw paymentRouteError(404, 'Gig not found');
  }
  if (gig.user_id !== payerId) {
    throw paymentRouteError(403, 'Only the gig requester can pay for this gig');
  }
  if (!gig.accepted_by) {
    throw paymentRouteError(409, 'Gig does not have an accepted worker');
  }
  if (!PAYABLE_GIG_STATUSES.has(gig.status)) {
    throw paymentRouteError(400, 'Gig is not payable');
  }

  const acceptedBid = await resolveAcceptedGigBid({ gigId, acceptedBy: gig.accepted_by });
  const amount = dollarsToCents(acceptedBid?.bid_amount ?? gig.price);
  assertPayableAmount(amount);

  const orderMetadata = {
    type: 'gig_checkout',
    gig_id: gigId,
  };
  if (acceptedBid?.id) orderMetadata.bid_id = acceptedBid.id;

  return {
    payeeId: gig.accepted_by,
    amount,
    gigId,
    listingId: null,
    offerId: null,
    homeId: gig.origin_home_id || null,
    description: `Pantopus gig: ${gig.title || gigId}`,
    orderMetadata,
    metadata: { ...orderMetadata },
  };
}

/** The same words as for a yes in that moment. (Read late: that service reads this one too.) */
const beingHeld = () => paymentRouteError(409, require('../services/marketplace/listingOfferService').BEING_HELD);
/** Pantopus is asking the bank for this very item right now, as its buyer allowed (services/deals/spend/hold.js): never a second hold beside it. */
async function assertNotBeingHeld(offer) {
  // Nearly every one: Pantopus never sent it, and nothing more is asked. (One that its buyer touched while the bank is asked looks the same. That one the database refuses, guard_item_payment.)
  if (!offer.sent_by_rule && offer.sent_by_revision == null && !offer.rule_told) return;
  const { data, error } = await supabaseAdmin.from('AgentAttempt').select('id').eq('provider_ref', offer.id).or('dispatch_state.eq.claiming,processor_payment_state.in.(authorized,settled)').limit(1);
  if (error) throw paymentRouteError(503, 'Payment status is unavailable. Please check the status and try again.');
  if (data.length) throw beingHeld();
}

async function resolveListingOfferCheckout({ payerId, listingId, offerId }) {
  // The shared intent endpoint also serves Tasks. Gate only a new listing checkout, before reading the offer.
  if (!isLaunchFeatureEnabled('marketplace')) throw paymentRouteError(404, 'Offer not found');

  const { data: offer, error: offerError } = await supabaseAdmin
    .from('ListingOffer')
    .select('*') // (Its newest columns are read only where they are there.)
    .eq('id', offerId)
    .single();

  if (offerError || !offer) {
    throw paymentRouteError(404, 'Offer not found');
  }
  if (offer.listing_id !== listingId) {
    throw paymentRouteError(400, 'Offer does not belong to this listing');
  }
  if (offer.buyer_id !== payerId) {
    throw paymentRouteError(403, 'Only the buyer can pay for this offer');
  }
  if (offer.status !== 'accepted') {
    // The buyer reads it: what became of the offer, and that their card has nothing to do with it.
    throw Object.assign(paymentRouteError(409, ['pending', 'countered'].includes(offer.status) ? 'The seller hasn’t accepted this offer yet. Nothing was held.' : offer.status === 'completed' ? 'This was bought already. Nothing more was held.' : 'This offer isn’t open any more. Nothing was held.'), { offerCode: 'OFFER_NOT_OPEN' });
  }

  const { data: listing, error: listingError } = await supabaseAdmin
    .from('Listing')
    .select('id, user_id, title, status, item_facts, handoff, price, is_free, facts_version, facts_changed, condition')
    .eq('id', listingId)
    .single();

  if (listingError || !listing) {
    throw paymentRouteError(404, 'Listing not found');
  }
  if (listing.user_id !== offer.seller_id) {
    throw paymentRouteError(409, 'Offer seller does not match listing owner');
  }
  // An accepted offer holds its listing as pending_pickup (never 'reserved'); listings
  // accepted before that fix are still active.
  if (!['active', 'pending_pickup'].includes(listing.status)) {
    throw paymentRouteError(409, 'Listing is not payable');
  }
  // Nobody pays for something other than they agreed to: they look at what the seller corrected first (07-items-contract.md, section 5).
  if (offer.facts_version != null && await itemsOn(payerId) && itemFacts.isOutdated(listing, offer)) {
    throw Object.assign(paymentRouteError(409, 'The seller corrected something about this item. Look at it before you pay.'), { offerCode: 'OFFER_OUTDATED' });
  }

  await assertNotBeingHeld(offer);

  const amount = dollarsToCents(offer.amount);
  assertPayableAmount(amount);

  const orderMetadata = {
    type: 'listing_offer_checkout',
    listing_id: listingId,
    // As the database writes it: the same offer typed another way would pass every question about it.
    offer_id: offer.id,
  };

  return {
    payeeId: offer.seller_id,
    amount,
    gigId: null,
    listingId,
    offerId,
    homeId: null,
    description: `Pantopus listing: ${listing.title || listingId}`,
    orderMetadata,
    metadata: { ...orderMetadata },
    itemRate: await stripeService.itemRate(offer.seller_id),
    // The parts of the price, for the page that charges it. They always add up to `amount` (keep_listing_offer_terms).
    breakdown: offer.terms ? { item_cents: offer.terms.item_cents, delivery_cents: offer.terms.delivery_cents, total_cents: amount } : null,
  };
}

async function resolveCheckoutPayment({ payerId, body }) {
  if (body.gigId) {
    return resolveGigCheckout({
      payerId,
      gigId: body.gigId,
    });
  }

  return resolveListingOfferCheckout({
    payerId,
    listingId: body.listingId,
    offerId: body.offerId,
  });
}

async function findExistingCheckoutPayments(checkout) {
  let query = supabaseAdmin
    .from('Payment')
    .select('*')
    .eq('payment_type', 'gig_payment')
    .order('created_at', { ascending: false })
    .limit(10);

  if (checkout.gigId) {
    query = query.eq('gig_id', checkout.gigId);
  } else {
    query = query
      .is('gig_id', null)
      .contains('metadata', checkout.orderMetadata);
  }

  const { data, error } = await query;
  if (error) {
    throw paymentRouteError(500, `Failed to check existing checkout payment: ${error.message}`);
  }

  return (data || []).filter((payment) => (
    checkout.gigId || metadataMatches(payment.metadata, checkout.orderMetadata)
  ));
}

async function resolveExistingCheckoutIntent({ payerId, checkout }) {
  const existingPayments = await findExistingCheckoutPayments(checkout);
  const activePayments = existingPayments.filter((payment) => (
    !IGNORED_CHECKOUT_PAYMENT_STATUSES.has(paymentStatus(payment))
  ));

  const conflictingPayment = activePayments.find((payment) => !paymentHasSameTerms(payment, { payerId, checkout }));
  if (conflictingPayment) {
    throw paymentRouteError(409, 'An existing checkout payment no longer matches this order');
  }

  const payment = activePayments.find((candidate) => paymentHasSameTerms(candidate, { payerId, checkout }));
  // One that was begun before keeps the fee it was begun with, also on a new hold for the same offer.
  if (!payment && checkout.gigId) return { earlier: existingPayments.find((one) => paymentHasSameTerms(one, { payerId, checkout })) || null };
  if (!payment) return checkout.listingId && existingPayments.length ? { letGo: existingPayments.length, feeAsBefore: existingPayments.some((one) => !one.metadata?.fee_rate) } : null;

  const status = paymentStatus(payment);
  if (BLOCKING_CHECKOUT_PAYMENT_STATUSES.has(status)) {
    throw paymentRouteError(409, `Checkout already has a payment in ${status} state`);
  }

  // A listing's declined card is replaced on its own open intent, below.
  const retryable = RETRYABLE_CHECKOUT_PAYMENT_STATUSES.has(status);
  if (retryable && !checkout.listingId) {
    return { existingPaymentId: payment.id };
  }

  if ((retryable || REUSABLE_CHECKOUT_PAYMENT_STATUSES.has(status)) && payment.stripe_payment_intent_id) {
    let clientSecret;
    if (checkout.listingId) {
      let intent;
      try {
        intent = await stripeService.readListingCheckoutIntent(payment);
      } catch (_error) {
        throw paymentRouteError(503, 'Payment status is unavailable. Please check the status and try again.');
      }
      if (!['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(intent.status)) {
        if (['requires_capture', 'processing', 'succeeded'].includes(intent.status)) {
          throw paymentRouteError(409, 'Payment confirmation is pending. Please check the payment status.');
        }
        throw paymentRouteError(503, 'Payment status is unavailable. Please check the status and try again.');
      }
      clientSecret = intent.client_secret;
      if (!clientSecret) throw paymentRouteError(503, 'Payment status is unavailable. Please check the status and try again.');
    } else {
      clientSecret = await stripeService.getPaymentIntentClientSecret(payment.stripe_payment_intent_id);
    }
    return {
      reused: true,
      result: {
        success: true,
        clientSecret,
        paymentIntentId: payment.stripe_payment_intent_id,
        paymentId: payment.id,
        payment,
      },
    };
  }

  throw paymentRouteError(409, `Checkout already has a payment in ${status || 'unknown'} state`);
}

/** Nobody is charged for a sale whose fee would leave its seller nothing. What the fee is stays the seller's: the buyer reads that it is too small. One that was begun before goes on. */
function assertLeavesSeller({ checkout, existing }) {
  if (!checkout.itemRate || existing?.result || existing?.feeAsBefore || stripeService.itemFee(checkout.amount, checkout.itemRate).you_receive_cents > 0) return;
  throw Object.assign(paymentRouteError(409, 'This is too small to pay by card. Agree with the seller on cash or another way.'), { offerCode: 'TOO_SMALL_FOR_CARD' });
}

async function linkGigCheckoutPayment({ checkout, result }) {
  if (!checkout.gigId || !result?.paymentId) return;

  const paymentStatus = result.payment?.payment_status || PAYMENT_STATES.AUTHORIZE_PENDING;
  const { error } = await supabaseAdmin
    .from('Gig')
    .update({
      payment_id: result.paymentId,
      payment_status: paymentStatus,
      updated_at: new Date().toISOString(),
    })
    .eq('id', checkout.gigId)
    .is('payment_id', null);

  if (error) {
    logger.warn('Payment intent: failed to link gig payment', {
      gigId: checkout.gigId,
      paymentId: result.paymentId,
      error: error.message,
    });
    // The task finds its payment through this link. A retry reuses the same
    // payment and links it again.
    throw paymentRouteError(503, 'Payment could not be saved. Please try again.');
  }
}

/** The seller may have taken the item back while Stripe was asked: a payment for an offer that ended is let go, not handed over. */
async function assertStillAccepted({ checkout, result }) {
  if (!checkout.offerId || !result?.paymentId) return;
  const { data: offer, error } = await supabaseAdmin.from('ListingOffer').select('status, ending').eq('id', checkout.offerId).maybeSingle();
  if (error || (offer?.status === 'accepted' && !offer.ending)) return;
  await stripeService.cancelAuthorization(result.paymentId).catch((err) => logger.error('A payment for an ended offer was not let go', { paymentId: result.paymentId, error: err.message }));
  throw Object.assign(paymentRouteError(409, 'This offer isn’t open any more. Nothing was charged.'), { offerCode: 'OFFER_NOT_OPEN' });
}

// ============ CONNECT ACCOUNT ROUTES ============

/** What a person gave us, as Stripe wants it. */
const personOf = (user) => ({ first_name: user.first_name, last_name: user.last_name, phone: normalizeUsNumber(user.phone_number) });

/**
 * POST /api/payments/connect/account
 * Create Stripe Connect account for user
 */
router.post('/connect/account', verifyToken, validate(createConnectAccountSchema), async (req, res) => {
  try {
    const userId = req.user.id;
    const { country, businessType } = req.body;
    
    // Get user email (use admin client — RLS restricts User reads)
    const { data: user } = await supabaseAdmin
      .from('User')
      .select('email, name, first_name, last_name, phone_number')
      .eq('id', userId)
      .single();

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    const result = await stripeService.createConnectAccount(userId, {
      email: user.email,
      country: country,
      business_type: businessType,
      // A person's own account. Whoever begins here may sell something, so nothing is said about what they do.
      ...(businessType === 'individual' ? { person: personOf(user) } : {}),
    });
    
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    
    res.status(201).json({
      message: 'Stripe Connect account created',
      account: result.account,
      stripeAccountId: result.stripeAccountId
    });
    
  } catch (err) {
    logger.error('Connect account creation error', { error: err.message, stack: err.stack });
    
    // Surface Stripe-specific errors clearly
    if (err.message?.includes('signed up for Connect')) {
      return res.status(503).json({ 
        error: 'Stripe Connect is not enabled',
        message: 'The platform needs to enable Stripe Connect in the Stripe Dashboard before accounts can be created. Visit https://dashboard.stripe.com/connect/overview to set it up.',
        code: 'connect_not_enabled'
      });
    }
    
    res.status(500).json({ error: 'Failed to create Connect account', message: err.message });
  }
});

/**
 * POST /api/payments/connect/onboarding
 * Create onboarding link for Connect account
 */
router.post('/connect/onboarding', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;

    // Stripe sends people back to these URLs from connect.stripe.com, so only
    // Pantopus's own pages are used. A caller's returnUrl/refreshUrl is ignored
    // (no client sends one): taking it made a lasting Stripe link that
    // redirected to any site.
    const pages = payoutSetup.returnPages(req.body?.platform, ['/app/settings/payments?onboarding=success', '/app/settings/payments?onboarding=refresh']);

    const result = await stripeService.createAccountLink(userId, ...pages);
    
    res.json({
      onboardingUrl: result.url,
      expiresAt: result.expiresAt
    });
    
  } catch (err) {
    logger.error('Onboarding link error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'Failed to create onboarding link', message: err.message });
  }
});

/**
 * POST /api/payments/payout-setup
 * The one button of "Add your bank account" (services/payoutSetup.js): makes the account when there is none, with what we know
 * filled in, and answers with Stripe's page. `gig_id`: the task it was pressed on, where Stripe leads back to on the website.
 */
router.post('/payout-setup', verifyToken, validate(Joi.object({ gig_id: Joi.string().uuid(), platform: Joi.string().valid('web', 'ios', 'android') })), async (req, res) => {
  try {
    const userId = req.user.id;
    const { data: user, error } = await supabaseAdmin.from('User')
      .select('email, name, first_name, last_name, phone_number').eq('id', userId).maybeSingle();
    if (error || !user) throw error || new Error('User not found');
    if (!(await payoutSetup.accountOf(userId))) {
      await stripeService.createConnectAccount(userId, {
        email: user.email, person: personOf(user), profile: payoutSetup.TASK_HELPER_PROFILE,
      });
    }
    const page = req.body.gig_id ? `/app/gigs/${req.body.gig_id}` : '/app/wallet';
    const link = await stripeService.createAccountLink(userId, ...payoutSetup.returnPages(req.body.platform, [`${page}?payout=back`, `${page}?payout=again`]));
    res.json({ url: link.url, expires_at: link.expiresAt });
  } catch (err) {
    logger.error('Payout setup could not be opened', { userId: req.user.id, error: err.message });
    res.status(503).json({ error: 'Stripe can’t be reached right now. Try again in a moment. Nothing is lost.', code: 'payout_setup_unavailable' });
  }
});

/**
 * GET /api/payments/payout-setup?gig_id=
 * Back from Stripe: asks it how things stand now. `payout_setup` is null once this person can be paid.
 */
router.get('/payout-setup', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    // The stored state is read when Stripe can't be asked: the page still opens.
    if (await payoutSetup.accountOf(userId)) await stripeService.getConnectAccount(userId).catch(() => null);
    const account = await payoutSetup.accountOf(userId);
    let view = payoutSetup.viewOf(account);
    if (view && req.query.gig_id) {
      if (Joi.string().uuid().validate(req.query.gig_id).error) return res.status(400).json({ error: 'That task isn’t known.' });
      const { data: gig } = await supabaseAdmin.from('Gig').select('id, accepted_by, status, payment_id').eq('id', req.query.gig_id).maybeSingle();
      view = (gig && await payoutSetup.forTask(gig, userId)) || view;
    } else if (view) {
      const wallet = await require('../services/walletService').getWallet(userId);
      view = await payoutSetup.forWallet(userId, Number(wallet?.balance) || 0) || view;
    }
    res.json({ ready: !view, payout_setup: view });
  } catch (err) {
    logger.error('Payout setup not read', { userId: req.user.id, error: err.message });
    res.status(503).json({ error: 'This could not be checked right now. Try again in a moment.' });
  }
});

/**
 * GET /api/payments/connect/account
 * Get user's Connect account status
 */
router.get('/connect/account', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    
    const result = await stripeService.getConnectAccount(userId).catch(async (err) => {
      // Disconnected from us: Stripe says nothing about it any more, and our own record says why. Anything else stays an error.
      const kept = await payoutSetup.accountOf(userId).catch(() => null);
      if (!payoutSetup.isDisconnected(kept) || !stripeService.refusedAccount(err)) throw err;
      return { success: true, account: { ...kept, charges_enabled: false } };
    });
    
    if (!result.success) {
      return res.status(404).json({ error: result.error });
    }
    
    // How an unfinished one stands, in the words of the wallet. Null once this person can be paid.
    res.json({ account: result.account, payout_setup: payoutSetup.viewOf(result.account) });
    
  } catch (err) {
    logger.error('Get Connect account error', { error: err.message });
    res.status(500).json({ error: 'Failed to get Connect account' });
  }
});

/**
 * POST /api/payments/connect/dashboard
 * Create login link to Stripe Express dashboard
 */
router.post('/connect/dashboard', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    
    const result = await stripeService.createLoginLink(userId);
    
    res.json({ dashboardUrl: result.url });
    
  } catch (err) {
    logger.error('Dashboard link error', { error: err.message });
    res.status(500).json({ error: 'Failed to create dashboard link' });
  }
});

// ============ PAYMENT INTENT ROUTES ============

/**
 * POST /api/payments/intent
 * Create mobile PaymentSheet params for a server-priced checkout.
 */
router.post('/intent', verifyToken, validate(createPaymentSchema), async (req, res) => {
  try {
    const payerId = req.user.id;
    const checkout = await resolveCheckoutPayment({ payerId, body: req.body });
    const existingIntent = await resolveExistingCheckoutIntent({ payerId, checkout });
    assertLeavesSeller({ checkout, existing: existingIntent });

    const begun = existingIntent?.result || existingIntent?.existingPaymentId;
    const fee = checkout.gigId && !begun ? await taskFee.taskFee({ posterId: payerId, helperId: checkout.payeeId, gigId: checkout.gigId, amountCents: checkout.amount, earlier: existingIntent?.earlier }) : null;

    const result = existingIntent?.result || await stripeService.createPaymentIntentForGig({
      payerId,
      payeeId: checkout.payeeId,
      amount: checkout.amount,
      gigId: checkout.gigId,
      homeId: checkout.homeId,
      paymentMethodId: req.body.paymentMethodId,
      existingPaymentId: existingIntent?.existingPaymentId,
      metadata: checkout.metadata,
      description: checkout.description,
      itemRate: checkout.itemRate && !existingIntent?.feeAsBefore ? checkout.itemRate : null,
      fee,
      idempotencyKey: existingIntent?.existingPaymentId ? undefined : checkoutIdempotencyKey({ payerId, checkout, letGo: existingIntent?.letGo, fee }),
    });

    await linkGigCheckoutPayment({ checkout, result });
    await assertStillAccepted({ checkout, result });

    // The mobile PaymentSheet needs the buyer's Stripe customer + a
    // short-lived ephemeral key to render saved cards (and save new ones).
    // The PaymentIntent was created against getOrCreateCustomer(payerId);
    // mint a key for that same customer. Non-fatal if it fails — the sheet
    // still works card-only against the client secret.
    let customer = null;
    let ephemeralKey = null;
    try {
      customer = await stripeService.getOrCreateCustomer(payerId);
      const ek = await stripeService.createEphemeralKey(customer);
      ephemeralKey = ek?.secret || null;
    } catch (ekErr) {
      logger.warn('Payment intent: ephemeral key creation failed (non-fatal)', { error: ekErr.message });
    }

    res.status(existingIntent?.reused ? 200 : 201).json({
      clientSecret: result.clientSecret,
      paymentIntentId: result.paymentIntentId,
      payment: payerPayment(result.payment),
      paymentId: result.paymentId,
      customer,
      ephemeralKey,
      publishableKey: process.env.STRIPE_PUBLISHABLE_KEY || null,
      amount: checkout.amount,
      ...(checkout.breakdown ? { breakdown: checkout.breakdown } : {}),
      reused: !!existingIntent?.reused,
    });

  } catch (caught) {
    // Pantopus began to hold the card for it in the same moment (guard_item_payment). What was made at Stripe was never shown to anybody.
    const err = /ITEM_BEING_HELD/.test(caught.message) ? beingHeld() : caught;
    logger.error('Payment intent creation error', { error: err.message });
    const status = err.status || 500;
    res.status(status).json({
      error: status >= 500 ? 'Failed to create payment intent' : err.message,
      message: err.message,
      ...(err.offerCode ? { code: err.offerCode } : {}),
    });
  }
});

/**
 * For the payer, where their bank sent a refund back: payment id → what became of it, in a sentence. Beside the amounts and the status,
 * which stay as they are: the apps check them against the refunds.
 */
async function refundNotes(payments, userId) {
  const returnedRefunds = require('../services/returnedRefunds');
  const mine = (payments || []).filter((payment) => String(payment.payer_id || '') === String(userId) && /^refunded/.test(payment.payment_status || ''));
  const returned = mine.length ? await returnedRefunds.shownFor(mine.map((payment) => payment.id)) : new Map();
  return new Map([...returned].map(([id, stand]) => [id, returnedRefunds.payerReads(stand.cents, stand).note]).filter(([, note]) => note).map(([id, note]) => [id, `${note}.`]));
}

/**
 * GET /api/payments
 * Get user's payment history
 * NOTE: /:paymentId moved to end of file to avoid catching named routes
 */
router.get('/', verifyToken, paymentHistoryReadLimiter, async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      type = 'all', // 'sent', 'received', 'all'
      status,
      limit = 50,
      offset = 0
    } = req.query;

    const parsedLimit = Math.min(100, Math.max(1, parseInt(String(limit), 10) || 50));
    const parsedOffset = Math.max(0, parseInt(String(offset), 10) || 0);
    const MAX_OFFSET = 5000;
    if (parsedOffset > MAX_OFFSET) {
      return res.status(400).json({
        error: `Offset too large. Maximum supported offset is ${MAX_OFFSET}.`,
      });
    }
    
    let query = supabaseAdmin
      .from('Payment')
      .select(`
        *,
        payer:payer_id(id, username, name, profile_picture_url),
        payee:payee_id(id, username, name, profile_picture_url),
        gig:gig_id(id, title, category)
      `, { count: COUNT_MODE });
    
    // Filter by type
    if (type === 'sent') {
      query = query.eq('payer_id', userId);
    } else if (type === 'received') {
      query = query.eq('payee_id', userId);
    } else {
      query = query.or(`payer_id.eq.${userId},payee_id.eq.${userId}`);
    }
    
    // Filter by status
    if (status) {
      query = query.eq('payment_status', status);
    }
    
    // Pagination
    query = query
      .order('created_at', { ascending: false })
      .range(parsedOffset, parsedOffset + parsedLimit - 1);
    
    const { data: payments, error, count } = await query;
    
    if (error) {
      logger.error('Error fetching payments', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch payments' });
    }
    
    const [people, notes] = await Promise.all([paymentPeople(payments, userId), refundNotes(payments, userId)]);
    const enrichedPayments = (payments || []).map((payment) => {
      const isSender = String(payment?.payer_id || '') === String(userId);
      const { payerCents: payerAmount, payeeCents: payeeAmount } = paymentRowAmounts(payment, payeeKeeps);
      return {
        ...withNamedParties(isSender ? payerPayment(payment) : payeePayment(payment), people, payment, userId),
        amount_cents: isSender ? payerAmount : payeeAmount,
        ...(notes.has(payment.id) ? { refund_note: notes.get(payment.id) } : {}),
        _isSender: isSender,
        direction: isSender ? 'debit' : 'credit',
      };
    });

    res.json({
      payments: enrichedPayments,
      total: count,
      total_is_approximate: true,
      count_mode: COUNT_MODE,
      limit: parsedLimit,
      offset: parsedOffset
    });
    
  } catch (err) {
    logger.error('Payments fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch payments' });
  }
});

/**
 * GET /api/payments/history
 * Combined payment + payout history for Payments & Payouts UI.
 */
router.get('/history', verifyToken, paymentHistoryReadLimiter, async (req, res) => {
  try {
    const userId = req.user.id;
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || 50), 10) || 50));
    const offset = Math.max(0, parseInt(String(req.query.offset || 0), 10) || 0);

    // Cap the total window to prevent expensive unbounded DB reads.
    const MAX_FETCH_SPAN = 500;
    if (offset >= MAX_FETCH_SPAN) {
      return res.status(400).json({
        error: `Offset too large. Maximum supported offset is ${MAX_FETCH_SPAN - 1}.`,
      });
    }
    const fetchSpan = Math.min(offset + limit, MAX_FETCH_SPAN);

    // Self-heal older stuck tip rows so history reflects their real Stripe
    // status instead of leaving successful tips as authorize_pending forever.
    await stripeService.reconcilePendingTipsForUser(userId);

    const [paymentsRes, payoutsRes] = await Promise.all([
      supabaseAdmin
        .from('Payment')
        .select(`
          id,
          payer_id,
          payee_id,
          amount_total,
          amount_to_payee,
          refunded_amount,
          currency,
          payment_status,
          payment_type,
          description,
          metadata,
          sold_type, tip_cents, fee_pct, amount_processing_fee, transfer_completed_at,
          created_at,
          updated_at,
          gig:gig_id(id, title, category),
          payer:payer_id(id, username, name, profile_picture_url),
          payee:payee_id(id, username, name, profile_picture_url)
        `, { count: COUNT_MODE })
        .or(`payer_id.eq.${userId},payee_id.eq.${userId}`)
        .order('created_at', { ascending: false })
        .range(0, Math.max(0, fetchSpan - 1)),
      supabaseAdmin
        .from('Payout')
        .select(`
          id,
          amount,
          currency,
          payout_status,
          destination_last4,
          destination_type,
          arrival_date,
          stripe_payout_id,
          created_at,
          updated_at
        `, { count: COUNT_MODE })
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .range(0, Math.max(0, fetchSpan - 1)),
    ]);

    if (paymentsRes.error) {
      logger.error('Error fetching payment history stream', {
        error: paymentsRes.error.message,
        userId,
      });
      return res.status(500).json({ error: 'Failed to fetch history' });
    }
    if (payoutsRes.error) {
      logger.error('Error fetching payout history stream', {
        error: payoutsRes.error.message,
        userId,
      });
      return res.status(500).json({ error: 'Failed to fetch history' });
    }

    const [people, notes, requests] = await Promise.all([paymentPeople(paymentsRes.data, userId), refundNotes(paymentsRes.data, userId),
      require('../services/dispatch/payments').titlesFor(paymentsRes.data, userId)]);
    const paymentRows = (paymentsRes.data || []).map((payment) => {
      const isSender = String(payment?.payer_id || '') === String(userId);
      const { payerCents: payerAmount, payeeCents: payeeAmount } = paymentRowAmounts(payment, payeeKeeps);
      // Read only to recognize a charged fee and to say what its payee keeps after a refund; this stream never returned them.
      const status = isSender ? payment?.payment_status : statusForPayee(payment);
      const { metadata: _metadata, sold_type: _sold, tip_cents: _tip, fee_pct: _pct, amount_processing_fee: _card, transfer_completed_at: _paidOut, ...visible } = isSender ? payerPayment(payment) : { ...publicPayment(payment), payment_status: status };
      return {
        ...withNamedParties(visible, people, payment, userId),
        id: payment.id,
        entry_type: 'payment',
        amount_cents: isSender ? payerAmount : payeeAmount,
        direction: isSender ? 'debit' : 'credit',
        status: status || null,
        ...(notes.has(payment.id) ? { refund_note: notes.get(payment.id) } : {}),
        // What a request's payment was for, in place of "A request on Pantopus".
        ...(requests.has(payment.id) ? { description: requests.get(payment.id) } : {}),
        _isSender: isSender,
      };
    });

    const payoutRows = (payoutsRes.data || []).map((payout) => ({
      id: `payout_${payout.id}`,
      payout_id: payout.id,
      entry_type: 'payout',
      amount: Number(payout?.amount || 0) || 0,
      amount_cents: Number(payout?.amount || 0) || 0,
      currency: payout?.currency || 'USD',
      payout_status: payout?.payout_status || 'pending',
      status: payout?.payout_status || 'pending',
      destination_last4: payout?.destination_last4 || null,
      destination_type: payout?.destination_type || null,
      arrival_date: payout?.arrival_date || null,
      stripe_payout_id: payout?.stripe_payout_id || null,
      direction: 'debit',
      description: `Payout${payout?.destination_last4 ? ` to bank ••••${payout.destination_last4}` : ''}`,
      created_at: payout?.created_at,
      updated_at: payout?.updated_at,
      _isSender: true,
    }));

    const merged = [...paymentRows, ...payoutRows].sort((a, b) => {
      const aTs = a?.created_at ? new Date(a.created_at).getTime() : 0;
      const bTs = b?.created_at ? new Date(b.created_at).getTime() : 0;
      return bTs - aTs;
    });

    const sliced = merged.slice(offset, offset + limit);
    const total = Number(paymentsRes.count || 0) + Number(payoutsRes.count || 0);

    return res.json({
      transactions: sliced,
      payments: sliced, // backwards compatibility for existing clients
      total,
      total_is_approximate: true,
      count_mode: COUNT_MODE,
      limit,
      offset,
    });
  } catch (err) {
    logger.error('Combined history fetch error', { error: err.message });
    return res.status(500).json({ error: 'Failed to fetch history' });
  }
});

// ============ REFUND ROUTES ============

/**
 * POST /api/payments/:paymentId/refund
 * Create refund
 */
function refundError(res, err) {
  // The Marketplace's own refusals say it as `status` (listingOfferService.js).
  return res.status(err.statusCode || err.status || 503).json({ error: err.message, code: err.code,
    ...(err.gift_card ? { gift_card: err.gift_card } : {}),
    ...(Number.isInteger(err.refundedCents) ? { already_refunded_cents: err.refundedCents } : {}),
    ...(err.refundRequest ? { refundRequest: err.refundRequest } : {}) });
}
router.get('/:paymentId/refunds', verifyToken, async (req, res) => {
  try {
    const refundService = require('../services/paymentRefundService');
    // The service rechecks the current persisted admin role. Token claims alone
    // never grant access to another payer's receipt history.
    const result = await refundService.history(req.params.paymentId, req.user.id, req.user.role === 'admin' ? 'admin' : 'payer');
    return res.json(result);
  } catch (err) { return refundError(res, err); }
});
router.post('/:paymentId/refund', verifyToken, validate(createRefundSchema), async (req, res) => {
  try {
    const result = await require('../services/paymentRefundService').create({
      amount: req.body.amount, reason: req.body.reason, description: req.body.description, requestId: req.body.requestId,
      paymentId: req.params.paymentId, actorId: req.user.id, actorMode: 'payer', selfService: true,
    });
    return res.status(result.success ? 200 : 202).json(result);
  } catch (err) { return refundError(res, err); }
});

/**
 * POST /api/payments/:paymentId/admin-refund
 * Admin-only refund that supports all payment states including post-transfer.
 * Delegates to createSmartRefund which handles Stripe refund + transfer reversal.
 */
const adminRefundSchema = Joi.object({
  requestId: Joi.string().uuid().optional(),
  amount: Joi.number().integer().min(50).optional(),
  reason: Joi.string().valid(
    'duplicate', 'fraudulent', 'requested_by_customer',
    'work_not_completed', 'other'
  ).required(),
  description: Joi.string().max(500).optional(),
  // A part: what had been given back before it, as whoever refunds read it. Left out, nothing had been (paymentRefundService.staffPartId).
  already_refunded_cents: Joi.number().integer().min(0),
  // A gift card of which part was spent: what is still on it, as whoever refunds read it (giftCards.giveBack).
  gift_card_left_cents: Joi.number().integer().min(1).optional()
});

router.post('/:paymentId/admin-refund', verifyToken, requireAdmin, validate(adminRefundSchema), async (req, res) => {
  try {
    // A card that is only held for a Marketplace item: the one row that decides how its sale ends comes first.
    const { data: payment, error: paymentError } = await supabaseAdmin.from('Payment').select('id, payment_status, metadata').eq('id', req.params.paymentId).maybeSingle();
    if (paymentError) return res.status(503).json({ error: 'This payment could not be checked. Try again.' });
    const ended = await require('../services/marketplace/listingOfferService').letGoByPantopus(payment, req.user.id);
    if (ended) return res.status(ended.settled ? 200 : 202).json({ success: ended.settled, released: ended.settled });
    // A gift card's purchase: what is still on the card goes back, no more, and the card ends.
    const gift = await require('../services/businessCommerce/giftCards').giveBack(payment, { leftCents: req.body.gift_card_left_cents, amount: req.body.amount,
      reason: req.body.reason, description: req.body.description, actorId: req.user.id });
    if (gift) return res.status(gift.success ? 200 : 202).json(gift);
    const result = await require('../services/paymentRefundService').create({
      amount: req.body.amount, reason: req.body.reason, description: req.body.description, requestId: req.body.requestId,
      paymentId: req.params.paymentId, actorId: req.user.id, actorMode: 'admin', staff: true, refundedBefore: req.body.already_refunded_cents,
    });
    if (result.repeated) result.message = `${require('../services/businessMoney/shared').money(result.refundRequest.amountCents)} was already given back by this request. Nothing more was given back now.`;
    return res.status(result.success ? 200 : 202).json(result);
  } catch (err) { return refundError(res, err); }
});

// ============ PAYMENT METHOD ROUTES ============

/**
 * GET /api/payments/methods
 * Get user's payment methods
 */
router.get('/methods', verifyToken, async (req, res) => {
  // Saved cards are never kept in a device's HTTP cache.
  res.set('Cache-Control', 'private, no-store');
  try {
    const userId = req.user.id;
    
    const { data: methods, error } = await supabaseAdmin
      .from('PaymentMethod')
      .select('*')
      .eq('user_id', userId)
      .order('is_default', { ascending: false })
      .order('created_at', { ascending: false });
    
    if (error) {
      logger.error('Error fetching payment methods', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch payment methods' });
    }
    
    res.json({ paymentMethods: methods || [] });
    
  } catch (err) {
    logger.error('Payment methods fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch payment methods' });
  }
});

/**
 * POST /api/payments/methods
 * Attach payment method to customer
 */
router.post('/methods', verifyToken, validate(attachPaymentMethodSchema), async (req, res) => {
  try {
    const userId = req.user.id;
    const { paymentMethodId } = req.body;
    
    const result = await stripeService.attachPaymentMethod(userId, paymentMethodId);
    
    res.status(201).json({
      message: 'Payment method added successfully',
      paymentMethod: result.paymentMethod
    });
    
  } catch (err) {
    const status = err.isAddCardError && err.statusCode === 404 ? 404 : 503;
    logger.error('Attach payment method error', { status });
    res.status(status).json({ error: status === 404 ? 'Payment method not found' : 'Failed to attach payment method. Please retry.' });
  }
});

/**
 * PUT /api/payments/methods/:methodId/default
 * Set default payment method
 */
router.put('/methods/:methodId/default', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { methodId } = req.params;
    
    await stripeService.setDefaultPaymentMethod(userId, methodId);
    
    res.json({ message: 'Default payment method updated' });
    
  } catch (err) {
    const status = err.isAddCardError && err.statusCode === 404 ? 404 : 503;
    logger.error('Set default payment method error', { status });
    res.status(status).json({ error: status === 404 ? 'Payment method not found' : 'Failed to set default payment method. Please retry.' });
  }
});

/**
 * DELETE /api/payments/methods/:methodId
 * Delete payment method
 */
router.delete('/methods/:methodId', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { methodId } = req.params;
    
    await stripeService.deletePaymentMethod(userId, methodId);
    
    res.json({ message: 'Payment method deleted successfully' });
    
  } catch (err) {
    const status = err.isAddCardError && err.statusCode === 404 ? 404 : 503;
    logger.error('Delete payment method error', { status });
    res.status(status).json({ error: status === 404 ? 'Payment method not found' : 'Failed to delete payment method. Please retry.' });
  }
});

// ============ EARNINGS & STATS ROUTES ============

/**
 * GET /api/payments/earnings
 * Get user's earnings summary
 */
router.get('/earnings', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { startDate, endDate } = req.query;
    const earningsService = require('../services/earningsService');
    const raw = await earningsService.getEarningsForUser(userId, startDate || null, endDate || null);
    const earnings = {
      totalPayments: raw.total_payments,
      total_payments: raw.total_payments,
      totalEarned: raw.total_earned,
      total_earned: raw.total_earned,
      totalPaid: raw.total_paid,
      total_paid: raw.total_paid,
      totalEscrowed: raw.total_escrowed,
      total_escrowed: raw.total_escrowed,
      totalAvailable: raw.total_available,
      total_available: raw.total_available,
      currency: raw.currency,
    };
    res.json({ earnings, ...earnings });
    
  } catch (err) {
    logger.error('Earnings fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch earnings' });
  }
});

/**
 * GET /api/payments/spending
 * Get user's spending summary
 */
router.get('/spending', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { startDate, endDate } = req.query;
    const rpcArgs = {
      p_user_id: userId,
      p_start_date: toIsoOrNull(startDate),
      p_end_date: toIsoOrNull(endDate),
    };
    const { data: rpcData, error: rpcErr } = await supabaseAdmin.rpc('get_user_spending', rpcArgs);
    if (!rpcErr && rpcData && typeof rpcData === 'object') {
      const spending = await spentAfterRefunds(userId, normalizeSpending(rpcData), rpcArgs.p_start_date, rpcArgs.p_end_date);
      return res.json({ spending, ...spending, source: 'rpc' });
    }

    if (rpcErr) {
      logger.warn('Spending RPC failed; falling back to JS aggregate', {
        userId,
        error: rpcErr.message,
      });
    } else {
      logger.warn('Spending RPC returned empty payload; falling back to JS aggregate', { userId });
    }

    const spending = await spentAfterRefunds(userId, await aggregateSpending(userId, startDate || null, endDate || null),
      rpcArgs.p_start_date, rpcArgs.p_end_date);
    return res.json({ spending, ...spending, source: 'aggregate' });
    
  } catch (err) {
    logger.error('Spending fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch spending' });
  }
});

// ============ TIP ROUTE ============

const tipSchema = Joi.object({
  requestId: Joi.string().uuid().required(),
  gigId: Joi.string().uuid().required(),
  amount: Joi.number().integer().min(50).max(99999999).required(),
  paymentMethodId: Joi.string().pattern(/^pm_[a-zA-Z0-9]+$/).allow(null).default(null),
  expectedActorId: Joi.string().uuid().required(),
  expectedSessionScope: Joi.string().pattern(/^[a-f0-9]{64}$/).required(),
  expectedTerms: Joi.object({ gigId: Joi.string().uuid().required(), payerId: Joi.string().uuid().required(),
    // Native encoders omit absent optional fields. Only legacy check/cancel
    // accepts an unknown date; new reservation still requires current terms.
    payeeId: Joi.string().uuid().required(), ownerConfirmedAt: Joi.string().isoDate().allow(null).default(null) }).required(),
  mode: Joi.string().valid('resume', 'check', 'cancel').required(),
});
function tipError(res, error) {
  return res.status(error.statusCode || 503).json({ code: error.code || 'TIP_UNKNOWN',
    error: error.statusCode ? error.message : 'The tip could not be checked. Keep the original request and try again.',
    ...(error.code === 'TIP_ACTIVE' ? { activeRequestId: error.activeRequestId } : {}) });
}

router.get('/tip-preview', verifyToken, async (req, res) => {
  if (Joi.string().uuid().required().validate(req.query.gigId, { convert: false }).error) {
    return res.status(400).json({ code: 'TIP_INVALID_REQUEST', error: 'A task ID is required.' });
  }
  try {
    const scope = getRequestSessionScope(req);
    const preview = await stripeService.previewTip({ gigId: req.query.gigId, payerId: scope.actor_id });
    return res.json({ ...preview, actorId: scope.actor_id, sessionScope: scope.session_scope });
  } catch (error) { return tipError(res, error); }
});

router.get('/tip-requests/:requestId', verifyToken, async (req, res) => {
  if (Joi.string().uuid().required().validate(req.params.requestId, { convert: false }).error) {
    return res.status(400).json({ code: 'TIP_INVALID_REQUEST', error: 'The original tip ID is required.' });
  }
  try {
    const scope = getRequestSessionScope(req);
    const progress = await stripeService.readTipRequest({ requestId: req.params.requestId, payerId: scope.actor_id });
    return res.json({ ...progress, actorId: scope.actor_id, sessionScope: scope.session_scope });
  } catch (error) { return tipError(res, error); }
});

// Existing endpoint, now bound to one durable original. Old clients cannot
// begin an untracked charge; matching clients obtain preview/session terms.
router.post('/tip', verifyToken, async (req, res) => {
  const parsed = tipSchema.validate(req.body, { convert: false });
  if (parsed.error) return res.status(409).json({ code: 'TIP_TERMS_REQUIRED', error: 'Refresh the tip preview before continuing.' });
  // Android echoes the preview's ownerConfirmedAt with Z for +00:00; the frozen terms compare as text.
  parsed.value.expectedTerms = { ...parsed.value.expectedTerms,
    ownerConfirmedAt: serverUtcForm(parsed.value.expectedTerms.ownerConfirmedAt) };
  if (parsed.value.expectedActorId !== req.user.id) {
    return res.status(409).json({ code: 'SESSION_SCOPE_CHANGED', error: 'Your account changed. Reopen the tip screen.' });
  }
  if (!requireExpectedSessionScope({ user: req.user, session: req.session, cookies: req.cookies,
    headers: { ...req.headers, 'x-pantopus-session-scope': parsed.value.expectedSessionScope } }, res, { required: true })) return;
  try {
    const scope = getRequestSessionScope(req);
    const progress = await stripeService.createTipPayment({ ...parsed.value, payerId: scope.actor_id, sessionScope: scope.session_scope });
    return res.status(['succeeded', 'canceled'].includes(progress.status) ? 200 : 202)
      .json({ ...progress, actorId: scope.actor_id, sessionScope: scope.session_scope });
  } catch (error) { return tipError(res, error); }
});

/**
 * POST /api/payments/tip/:paymentId/refresh-status
 * Best-effort status sync for tip payments after client-side confirmation.
 * Useful when mobile PaymentSheet succeeds before local webhook delivery.
 */
router.post('/tip/:paymentId/refresh-status', verifyToken, async (req, res) => {
  try {
    const { paymentId } = req.params;
    const userId = req.user.id;

    const { data: payment, error: paymentErr } = await supabaseAdmin
      .from('Payment')
      .select('id, payer_id, payee_id, payment_type, payment_status')
      .eq('id', paymentId)
      .single();

    if (paymentErr) {
      logger.error('Tip payment refresh fetch error', { error: paymentErr.message, paymentId, userId });
      return res.status(500).json({ error: 'Failed to fetch payment' });
    }

    if (!payment) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    if (payment.payment_type !== 'tip') {
      return res.status(400).json({ error: 'Only tip payments can be refreshed here' });
    }

    if (payment.payer_id !== userId && payment.payee_id !== userId) {
      return res.status(403).json({ error: 'Not authorized to refresh this payment' });
    }

    const beforeStatus = payment.payment_status;
    const reconciled = await stripeService.syncTipPaymentStatus(payment.id);
    const afterStatus = reconciled?.payment_status || beforeStatus;

    return res.json({
      paymentStatus: afterStatus,
      previousPaymentStatus: beforeStatus,
      changed: beforeStatus !== afterStatus,
      stripeStatus: reconciled?.stripe_status || null,
    });
  } catch (err) {
    logger.error('Tip payment refresh error', {
      error: err.message,
      paymentId: req.params.paymentId,
      userId: req.user?.id,
    });
    res.status(500).json({ error: 'Failed to refresh tip payment status' });
  }
});

// ============ WILDCARD ROUTE (must be LAST) ============

/**
 * GET /api/payments/:paymentId
 * Get payment details.
 * IMPORTANT: This must remain the LAST GET route to avoid
 * catching named routes like /connect/account, /methods, etc.
 */
router.get('/:paymentId', verifyToken, async (req, res) => {
  try {
    const { paymentId } = req.params;
    const userId = req.user.id;

    const { data: payment, error } = await supabaseAdmin
      .from('Payment')
      .select(`
        *,
        payer:payer_id(id, username, name, profile_picture_url),
        payee:payee_id(id, username, name, profile_picture_url),
        gig:gig_id(id, title, category)
      `)
      .eq('id', paymentId)
      .single();

    if (error || !payment) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    // Verify user is involved in payment
    if (payment.payer_id !== userId && payment.payee_id !== userId) {
      return res.status(403).json({ error: 'Access denied' });
    }

    // A charged poster-fault fee: the fee, the released rest and the worker share.
    const visible = payment.payer_id === userId ? payerPayment(payment) : payeePayment(payment);
    const [people, notes] = await Promise.all([paymentPeople([payment], userId), refundNotes([payment], userId)]);
    res.json({ payment: { ...withNamedParties(visible, people, payment, userId), gig_fee: publicGigFee(payment), ...(notes.has(payment.id) ? { refund_note: notes.get(payment.id) } : {}) } });

  } catch (err) {
    logger.error('Get payment error', { error: err.message });
    res.status(500).json({ error: 'Failed to get payment' });
  }
});

// ============ MOBILE PAYMENT SHEET ============

/**
 * POST /api/payments/payment-sheet-params
 * Returns params needed for Stripe mobile PaymentSheet.
 * Body: { gigId }
 */
router.post('/payment-sheet-params', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.body;
    if (!gigId) {
      return res.status(400).json({ error: 'gigId is required' });
    }

    const params = await stripeService.getPaymentSheetParams(gigId, req.user.id);
    res.json(params);
  } catch (err) {
    logger.error('Payment sheet params error', { error: err.message, gigId: req.body?.gigId });
    res.status(500).json({ error: sanitizeStripeErrorMessage(err, 'Failed to prepare payment sheet') });
  }
});

/**
 * POST /api/payments/payment-sheet-add-card
 * Returns params needed for Stripe mobile PaymentSheet (setup mode) to add a card.
 */
router.post('/payment-sheet-add-card', verifyToken, validate(Joi.object({
  setupIntentId: Joi.string().pattern(/^seti_[A-Za-z0-9]+$/).max(255).optional(),
}).default({})), async (req, res) => {
  try {
    const params = await stripeService.getAddCardSheetParams(req.user.id, req.body.setupIntentId);
    res.json(params);
  } catch (err) {
    const status = err.isAddCardError && err.statusCode === 404 ? 404 : 503;
    logger.warn('Payment sheet add-card preparation failed', { status });
    res.status(status).json({ error: status === 404 ? err.message : 'Could not prepare your saved card. Please try again.' });
  }
});


/**
 * POST /api/payments/payment-sheet-add-card/confirm
 * Reconcile one owned successful mobile SetupIntent; safe to repeat after a
 * lost response. Only the provider-confirmed card can become a saved method.
 */
router.post('/payment-sheet-add-card/confirm', verifyToken, validate(Joi.object({
  setupIntentId: Joi.string().pattern(/^seti_[A-Za-z0-9]+$/).max(255).required(),
})), async (req, res) => {
  try {
    const result = await stripeService.confirmAddCardSetup(req.user.id, req.body.setupIntentId);
    res.json({ confirmed: true, paymentMethod: result.paymentMethod });
  } catch (err) {
    const status = err.isAddCardError && [404, 409].includes(err.statusCode) ? err.statusCode : 503;
    logger.warn('Card setup reconciliation failed', { status });
    res.status(status).json({
      error: status === 503 ? 'Could not finish saving your card. Please try again.' : err.message,
    });
  }
});

module.exports = router;
