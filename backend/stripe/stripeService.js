// ============================================================
// STRIPE CONNECT SERVICE
// Handles all Stripe Connect operations using
// Separate Charges and Transfers with manual capture.
// ============================================================

const { getStripeClient } = require('./getStripeClient');
const { isNoAnswer } = require('./noAnswer');
const stripe = getStripeClient();
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { PAYMENT_STATES, transitionPaymentStatus, matchPaymentSnapshot } = require('./paymentStateMachine');
const { createNotification } = require('../services/notificationService');
const { NEVER_PAID, conflict, providerId, assertPaymentTerms, assertIntentBinding, assertAuthorizedIntent, assertCapturedIntent } = require('./gigPaymentProof');
const { readGigAuthorizationDeadline, requireLiveAuthorization } = require('./gigAuthorizationDeadline');
const { expectedTipLiveMode, readTipProof, verifyTipCustomer, originalTipRequest, projectTipOriginal,
  tipProviderParams, discoverOriginalTip } = require('./gigTipProof');
const { isDeepStrictEqual } = require('node:util');
const { createHash } = require('node:crypto');
const { REDUCED_FEE_BELOW_PCT, FOUNDING_FEE_CAP_PCT } = require('../utils/businessConstants');
const { hasFoundingCap, reducedFeeVerified } = require('../services/businessEntityService');
const taskFee = require('../services/taskFee');

// Default platform fee: 15%
const { isInternalBusinessEmail, businessContactEmail } = require('../services/businessClaim/internalEmail');

const DEFAULT_PLATFORM_FEE_PCT = 15;
const acceptedVisit = Symbol('acceptedVisit');
// Stripe read the request and refused it because of the customer or the card it names. Never a lost answer, a busy Stripe, or keys that it doesn't take (401, 403).
const refusedForCustomer = (err) => err?.type === 'StripeInvalidRequestError' && [400, 404].includes(err.statusCode) && ['customer', 'payment_method'].includes(err.param);
// How long a key that was used with the customer before this one may still be known at Stripe (a day at least).
const KEYS_KNOWN_MS = 48 * 60 * 60 * 1000;
/** The saved card that was named is gone: refused as a declined card is, and never another one in its place. */
const savedCardGone = () => Object.assign(new Error('This saved card can’t be used any more. Nothing was charged. Please pay with another card.'),
  { statusCode: 402, status: 402, code: 'SAVED_CARD_GONE', param: 'payment_method' });
// When a person sells a thing, to anybody or privately (the founder, December 25, 2026): 5% of what is paid by card and $2.50, once for each sale. Not for tasks,
// for renting something out or for a business, which keep their own rate.
const PERSON_ITEM_RATE = Object.freeze({ pct: 5, fixed_cents: 250 });

// The email Stripe gets for an account: a business made with its owner's own email has an internal account address
// that nothing is mailed to, so Stripe gets the business's public email instead (or none).
async function stripeContactEmail(userId, email) {
  if (!isInternalBusinessEmail(email)) return email;
  const { data: profile } = await supabaseAdmin.from('BusinessProfile')
    .select('public_email').eq('business_user_id', userId).maybeSingle();
  return businessContactEmail(email, profile?.public_email) || undefined;
}
// Cooling-off period before transfer (48 hours in ms)
const COOLING_OFF_MS = 48 * 60 * 60 * 1000;
// Authorization hold window (7 days in ms)
const AUTH_HOLD_MS = 7 * 24 * 60 * 60 * 1000;
// Maximum capture attempts before giving up (prevents infinite Stripe spam)
const MAX_CAPTURE_ATTEMPTS = 5;

/**
 * floor(cents × percent ÷ 100), worked in whole numbers. A rate can carry decimals (a business's own rate), and a
 * floating-point product such as cents × 4.35 can land a hair under a whole cent and lose it. The rate is read as
 * whole basis points first, so every step is an integer; a whole percent gives exactly what it always gave.
 */
function percentOfCents(cents, pct) {
  return Math.floor((cents * Math.round(Number(pct) * 100)) / 10000);
}

// What Pantopus takes on a sale to the business's own customer, and on one to a customer Pantopus brought where that is
// not the business's full rate. The public fee table (services/businessMoney/publicFees) is made from these.
const OWN_PCT = Object.freeze({ plan_spot: 5, plan_bill: 1, invoice: 2, pay_link: 1, booking: 5, package: 5, catalog_order: 2, gift_card: 2 });
const PANTOPUS_CEILING_PCT = Object.freeze({ plan_bill: 5, pay_link: 5 });

// Removing a coupon is permission to abandon this unpaid checkout only. In particular it must
// never use the ordinary cancellation path's permission to release an authorized card.
async function checkUnpaidBooking(payment, expected) {
  const { bookingId, payerId, paymentIntentId, redemptionId, reservedUntil } = expected || {};
  const meta = payment.metadata;
  if (!bookingId || !payerId || !paymentIntentId || !redemptionId || !payment.payee_id || !payment.stripe_customer_id
      || typeof reservedUntil !== 'string' || !Number.isFinite(Date.parse(reservedUntil))
      || payment.payment_type !== 'booking_payment' || payment.booking_id !== bookingId || payment.gig_id || payment.is_guest
      || payment.sold_type !== 'booking' || payment.sold_id !== bookingId || payment.payer_id !== payerId
      || payment.stripe_payment_intent_id !== paymentIntentId || meta?.kind !== 'booking' || meta.booking_id !== bookingId
      || meta.business_user_id !== payment.payee_id || meta.offer_redemption_id !== redemptionId
      || !Number.isSafeInteger(meta.coupon_discount_cents) || meta.coupon_discount_cents <= 0 || meta.booking_cancellation
      || payment.dispute_id || payment.payment_succeeded_at || payment.captured_at || payment.held_at
      || payment.stripe_charge_id || payment.stripe_transfer_id || payment.refunded_amount
      || ![PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED, PAYMENT_STATES.READY_TO_AUTHORIZE,
        PAYMENT_STATES.SETUP_PENDING, PAYMENT_STATES.CANCELED].includes(payment.payment_status)) {
    throw conflict('Booking payment changed');
  }
  const [booking, hold] = await Promise.all([
    supabaseAdmin.from('Booking').select('policy_snapshot').eq('id', bookingId).eq('payment_id', payment.id)
      .eq('status', 'pending').eq('invitee_user_id', payerId).eq('owner_type', 'business')
      .eq('owner_id', payment.payee_id).eq('owner_user_id', payment.payee_id).is('package_credit_id', null).maybeSingle(),
    supabaseAdmin.from('OfferRedemption').select('id').eq('id', redemptionId).eq('booking_id', bookingId)
      .eq('merchant_id', payment.payee_id).eq('status', 'reserved').eq('reserved_payment_intent_id', paymentIntentId)
      // Match the original Postgres timestamp without losing microseconds to a JS Date conversion.
      .eq('reserved_until', reservedUntil).maybeSingle(),
  ]);
  const policy = booking.data?.policy_snapshot;
  if (booking.error || hold.error || !hold.data || policy?.requires_approval !== false
      || policy.coupon?.redemption_id !== redemptionId || policy.coupon.discount_cents !== meta.coupon_discount_cents) {
    throw conflict('Booking checkout changed');
  }
}

function checkUnpaidIntent(payment, intent) {
  const meta = intent.metadata;
  if (!['requires_payment_method', 'requires_confirmation', 'requires_action', 'canceled'].includes(intent.status)
      || intent.amount_received !== 0 || intent.amount_capturable !== 0
      || meta?.kind !== 'booking' || meta.booking_id !== payment.booking_id || meta.business_user_id !== payment.payee_id
      || meta.offer_redemption_id !== payment.metadata.offer_redemption_id
      || meta.coupon_discount_cents !== String(payment.metadata.coupon_discount_cents)) {
    throw conflict('Unpaid booking intent not confirmed');
  }
}

// The scheduling writer uses the same snapshot when it creates a checkout.
// Keep the customer and policy on the server. The intent carries only the digest.
function bookingCheckoutTerms(booking) {
  const { created_at, updated_at, owner_type, owner_id, host_user_id, invitee_user_id,
    event_type_id, start_at, end_at, location_mode, policy_snapshot } = booking;
  const expected = { created_at, updated_at, owner_type, owner_id, host_user_id, invitee_user_id,
    event_type_id, start_at, end_at, location_mode, policy_snapshot };
  return { expected, attempt: createHash('sha256').update(JSON.stringify(expected)).digest('hex') };
}

// A checkout refused before its sheet opened has neither a booking link nor
// a coupon reservation to release. Only its original, still-unused intent may end.
async function checkRefusedBooking(payment, expected) {
  const { bookingId, paymentIntentId, attempt, refused } = expected || {};
  const meta = payment.metadata;
  if (!bookingId || !paymentIntentId || !payment.stripe_customer_id || !payment.payee_id
      || typeof attempt !== 'string' || !/^[a-f0-9]{64}$/.test(attempt)
      || !['ALREADY_REDEEMED', 'COUPON_IN_USE', 'BOOKING_EXPIRED'].includes(refused)
      || payment.payment_type !== 'booking_payment' || payment.gig_id || payment.booking_id
      || payment.sold_type !== 'booking' || payment.sold_id !== bookingId
      || payment.stripe_payment_intent_id !== paymentIntentId || meta?.kind !== 'booking'
      || meta.booking_id !== bookingId || meta.booking_attempt !== attempt || meta.booking_link_refused !== refused
      || 'booking_linked' in meta || 'booking_cancellation' in meta || payment.funded_from_wallet
      || payment.dispute_id || payment.payment_succeeded_at || payment.captured_at || payment.held_at
      || payment.stripe_charge_id || payment.stripe_transfer_id || payment.refunded_amount
      || ![PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.CANCELED].includes(payment.payment_status)) {
    throw conflict('Booking refusal changed');
  }

  const { data: booking, error } = await supabaseAdmin.from('Booking')
    .select('created_at, updated_at, owner_type, owner_id, owner_user_id, host_user_id, invitee_user_id, event_type_id, start_at, end_at, location_mode, policy_snapshot, guest_checkout_token_hash')
    .eq('id', bookingId).eq('status', 'pending').is('payment_id', null).is('package_credit_id', null).is('cohost_of_booking_id', null).maybeSingle();
  if (error || !booking || bookingCheckoutTerms(booking).attempt !== attempt
      || (booking.owner_user_id || booking.host_user_id) !== payment.payee_id
      || booking.event_type_id !== meta.event_type_id || booking.invitee_user_id !== payment.payer_id
      || payment.is_guest !== (booking.invitee_user_id === null)
      || (payment.is_guest && (!meta.guest_ref || booking.guest_checkout_token_hash?.slice(0, 32) !== meta.guest_ref))
      || (booking.owner_type === 'business' && (booking.owner_id !== payment.payee_id || meta.business_user_id !== booking.owner_id))) {
    throw conflict('Booking checkout changed');
  }
}

function checkRefusedIntent(payment, intent) {
  const fields = ['kind', 'booking_id', 'booking_attempt', 'event_type_id', 'business_user_id', 'offer_redemption_id', 'coupon_discount_cents'];
  if (!['requires_payment_method', 'canceled'].includes(intent.status) || intent.amount_received !== 0 || intent.amount_capturable !== 0
      || (payment.payment_status === PAYMENT_STATES.CANCELED && intent.status !== 'canceled')
      || fields.some(key => intent.metadata?.[key] !== (payment.metadata[key] == null ? undefined : String(payment.metadata[key])))) {
    throw conflict('Unused booking intent not confirmed');
  }
}

class StripeService {
  async _getGigInfo(gigId) {
    if (!gigId) return null;
    const { data } = await supabaseAdmin
      .from('Gig')
      .select('id, title')
      .eq('id', gigId)
      .single();
    return data || null;
  }

  /**
   * Best-effort reconciliation for tip payments after Stripe confirms the
   * PaymentIntent. This is used by both webhooks and the mobile post-sheet
   * success path so tips don't remain stuck in authorize_pending.
   */
  async syncTipPaymentStatus(paymentId) {
    if (!paymentId) throw new Error('Payment ID is required');

    const { data: payment } = await supabaseAdmin
      .from('Payment')
      .select('*')
      .eq('id', paymentId)
      .single();

    if (!payment) {
      throw new Error('Payment not found');
    }

    if (payment.payment_type !== 'tip') {
      return { payment_status: payment.payment_status, payment };
    }

    if (payment.metadata?.gig_tip_original_v1) {
      const original = payment.metadata.gig_tip_original_v1;
      const progress = await this.createTipPayment({ requestId: payment.id, payerId: payment.payer_id, gigId: payment.gig_id,
        amount: payment.amount_total, paymentMethodId: original.payment_method_id, expectedTerms: original.terms,
        sessionScope: original.original_session_scope, mode: 'check' });
      const saved = await this._tipRpc('read_gig_tip_original', { p_request_id: payment.id, p_actor_id: payment.payer_id });
      return { payment_status: saved.payment.payment_status, stripe_status: progress.providerStatus, payment: saved.payment };
    }

    const alreadySucceededStates = new Set([
      PAYMENT_STATES.CAPTURED_HOLD,
      PAYMENT_STATES.TRANSFER_SCHEDULED,
      PAYMENT_STATES.TRANSFER_PENDING,
      PAYMENT_STATES.TRANSFERRED,
      PAYMENT_STATES.REFUND_PENDING,
      PAYMENT_STATES.REFUNDED_PARTIAL,
      PAYMENT_STATES.REFUNDED_FULL,
      PAYMENT_STATES.DISPUTED,
    ]);

    if (!payment.stripe_payment_intent_id && payment.payment_status === PAYMENT_STATES.AUTHORIZE_PENDING) {
      return { payment_status: payment.payment_status, payment };
    }

    // Existing tip rows already own the amount, customer and provider ID. Read
    // current provider evidence even when a webhook/create callback supplied an
    // older object; local status or a bare succeeded flag is not capture proof.
    const livemode = expectedTipLiveMode();
    const original = { source: 'legacy', payment_id: payment.id, gig_id: payment.gig_id,
      payer_id: payment.payer_id, payee_id: payment.payee_id, amount_cents: payment.amount_total,
      currency: String(payment.currency).toLowerCase(), intent_id: payment.stripe_payment_intent_id, livemode };
    const { intent: paymentIntent, charge, proof } = await readTipProof(stripe, payment, original, livemode);

    if (alreadySucceededStates.has(payment.payment_status) && payment.payment_succeeded_at) {
      if (paymentIntent.status !== 'succeeded') throw Object.assign(new Error('The original tip outcome needs verification.'),
        { code: 'TIP_PROVIDER_REVIEW', statusCode: 409 });
      const { data: current, error } = await matchPaymentSnapshot(supabaseAdmin.from('Payment').select('*'), payment).single();
      if (error || !current) throw new Error('The tip changed during verification. Check the original payment again.');
      return { payment_status: current.payment_status, payment: current };
    }

    if (paymentIntent.status === 'canceled') {
      const saved = payment.payment_status === PAYMENT_STATES.CANCELED ? payment
        : await transitionPaymentStatus(payment.id, PAYMENT_STATES.CANCELED, {}, payment);
      return { payment_status: saved.payment_status, stripe_status: paymentIntent.status, payment: saved };
    }

    if (paymentIntent.status !== 'succeeded') {
      return {
        payment_status: payment.payment_status,
        stripe_status: paymentIntent.status,
        payment,
      };
    }

    const capturedAt = new Date(proof.captured_at);
    const coolingOffEnds = new Date(capturedAt.getTime() + COOLING_OFF_MS);
    const paymentMethodId =
      typeof paymentIntent.payment_method === 'string'
        ? paymentIntent.payment_method
        : paymentIntent.payment_method?.id || null;
    const cardUpdates = {
      stripe_charge_id:
        charge?.id ||
        (typeof paymentIntent.latest_charge === 'string'
          ? paymentIntent.latest_charge
          : payment.stripe_charge_id || null),
      stripe_payment_method_id: paymentMethodId || payment.stripe_payment_method_id || null,
      payment_method_type: charge?.payment_method_details?.type || payment.payment_method_type || null,
      payment_method_last4:
        charge?.payment_method_details?.card?.last4 ||
        charge?.payment_method_details?.us_bank_account?.last4 ||
        payment.payment_method_last4 ||
        null,
      payment_method_brand: charge?.payment_method_details?.card?.brand || payment.payment_method_brand || null,
    };

    if (payment.payment_status === PAYMENT_STATES.AUTHORIZE_PENDING) {
      await transitionPaymentStatus(payment.id, PAYMENT_STATES.CAPTURED_HOLD, {
        captured_at: capturedAt.toISOString(),
        cooling_off_ends_at: coolingOffEnds.toISOString(),
        payment_succeeded_at: capturedAt.toISOString(),
        ...cardUpdates,
      }, payment);
    } else if (alreadySucceededStates.has(payment.payment_status)) {
      const { data: saved, error } = await matchPaymentSnapshot(supabaseAdmin.from('Payment')
        .update({ ...cardUpdates, updated_at: new Date().toISOString() }), payment).select().single();
      if (error || !saved) throw new Error('The tip status could not be saved. Check the original payment again.');
    }

    const { data: refreshed, error: refreshError } = await supabaseAdmin
      .from('Payment')
      .select('*')
      .eq('id', payment.id)
      .single();

    if (refreshError || !refreshed || !alreadySucceededStates.has(refreshed.payment_status) || !refreshed.payment_succeeded_at) {
      throw new Error('The tip status is not confirmed. Check the original payment again.');
    }

    return {
      payment_status: refreshed.payment_status,
      stripe_status: paymentIntent.status,
      payment: refreshed,
    };
  }

  /**
   * Opportunistically reconcile any stuck authorize_pending tip payments that
   * belong to the given user. Used by read paths so older missed-webhook tips
   * self-heal when the user opens Payments & Payouts.
   */
  async reconcilePendingTipsForUser(userId, { payeeOnly = false } = {}) {
    if (!userId) return [];

    const query = supabaseAdmin
      .from('Payment')
      .select('id')
      .eq('payment_type', 'tip')
      .eq('payment_status', PAYMENT_STATES.AUTHORIZE_PENDING);

    if (payeeOnly) {
      query.eq('payee_id', userId);
    } else {
      query.or(`payer_id.eq.${userId},payee_id.eq.${userId}`);
    }

    const { data: pendingTips, error } = await query;
    if (error) {
      logger.warn('reconcilePendingTipsForUser: query failed', {
        userId,
        payeeOnly,
        error: error.message,
      });
      return [];
    }

    if (!pendingTips?.length) {
      return [];
    }

    const settled = await Promise.allSettled(
      pendingTips.map((tip) => this.syncTipPaymentStatus(tip.id))
    );

    return settled;
  }

  // ============ CONNECT ACCOUNTS ============

  /**
   * The account of somebody who wants to be paid themself, not of a business. What they gave us is filled in: name, email and phone.
   * Never a birthday, an address or a number, which only they can give Stripe. `profile`: what Stripe asks about a business,
   * answered for whoever helps with tasks. Asked twice at once, Stripe answers with the same account. Something of the
   * person's that Stripe doesn't take is left out, and they type it on Stripe's page.
   */
  async _createPersonAccount(userId, { email, country = 'US', person = {}, profile = null }) {
    const base = {
      type: 'express', country, email, business_type: 'individual',
      capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
      ...(profile ? { business_profile: profile } : {}),
      metadata: { user_id: userId, platform: 'pantopus' },
    };
    const known = Object.fromEntries(Object.entries({ ...person, email }).filter(([, value]) => value));
    const create = (params) => {
      const key = createHash('sha256').update(JSON.stringify(params)).digest('hex').slice(0, 24);
      return stripe.accounts.create(params, { idempotencyKey: `person-account:${userId}:${key}` });
    };
    try {
      return await create({ ...base, individual: known });
    } catch (err) {
      // Only an answer that something in the request isn't taken is worth another try with less in it: while the first try is still being
      // worked on, which has the same type, that would make a second account.
      if (err?.type !== 'StripeInvalidRequestError' || isNoAnswer(err)) throw err;
      logger.warn('Account not taken with what we know', { userId, param: err.param || null, error: err.message });
      return create(base);
    }
  }

  /**
   * Create Stripe Connect Express account for seller. `person`: what a person gave us, for their own account.
   */
  async createConnectAccount(userId, userData = {}) {
    try {
      const { data: existing, error: existingError } = await supabaseAdmin
        .from('StripeAccount')
        .select('stripe_account_id')
        .eq('user_id', userId)
        .maybeSingle();

      // A failed read is not "no account yet": creating one then would leave a
      // second Stripe account that nothing links to.
      if (existingError) throw new Error('Stripe account lookup failed');

      if (existing) {
        return {
          success: false,
          error: 'Stripe account already exists',
          accountId: existing.stripe_account_id
        };
      }

      // Asked twice at once, Stripe answers with the same account, as for a person's.
      const once = (params) => stripe.accounts.create(params, {
        idempotencyKey: `connect-account:${userId}:${createHash('sha256').update(JSON.stringify(params)).digest('hex').slice(0, 24)}` });
      const account = userData.person ? await this._createPersonAccount(userId, userData) : await once({
        type: 'express',
        country: userData.country || 'US',
        email: userData.email,
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true }
        },
        // null leaves the choice to Stripe's onboarding (a business can be a company or a sole proprietor).
        ...(userData.business_type === null ? {} : { business_type: userData.business_type || 'individual' }),
        metadata: {
          user_id: userId,
          platform: 'pantopus'
        }
      });

      logger.info('Stripe Connect account created', { userId, accountId: account.id });

      const { data: savedAccount, error: dbError } = await supabaseAdmin
        .from('StripeAccount')
        .insert({
          user_id: userId,
          stripe_account_id: account.id,
          account_type: 'express',
          country: account.country,
          business_type: account.business_type,
          charges_enabled: account.charges_enabled,
          payouts_enabled: account.payouts_enabled,
          details_submitted: account.details_submitted,
          requirements: account.requirements,
          last_synced_at: new Date().toISOString()
        })
        .select()
        .single();

      if (dbError) {
        logger.error('Error saving Stripe account', { error: dbError.message });
        // A concurrent request linked its account first: answer as the check above would.
        if (dbError.code === '23505') {
          const { data: linked } = await supabaseAdmin
            .from('StripeAccount')
            .select('stripe_account_id')
            .eq('user_id', userId)
            .maybeSingle();
          if (linked) return { success: false, error: 'Stripe account already exists', accountId: linked.stripe_account_id };
        }
        // Reporting success here left a payout account that nothing links to.
        throw new Error('Failed to save Stripe account');
      }

      return {
        success: true,
        account: savedAccount,
        stripeAccountId: account.id
      };

    } catch (err) {
      logger.error('Error creating Connect account', { error: err.message, userId });
      throw err;
    }
  }

  /**
   * Create onboarding link for Connect account.
   * If the stored account was created in Stripe test mode but we're now using live keys,
   * creates a new live Connect account and replaces the stored one, then returns the link.
   */
  async createAccountLink(userId, returnUrl, refreshUrl) {
    try {
      const { data: account } = await supabaseAdmin
        .from('StripeAccount')
        .select('stripe_account_id')
        .eq('user_id', userId)
        .single();

      if (!account) {
        throw new Error('Stripe account not found');
      }

      let accountId = account.stripe_account_id;

      try {
        const accountLink = await stripe.accountLinks.create({
          account: accountId,
          refresh_url: refreshUrl,
          return_url: returnUrl,
          type: 'account_onboarding'
        });

        logger.info('Account link created', { userId, accountId });
        return {
          success: true,
          url: accountLink.url,
          expiresAt: accountLink.expires_at
        };
      } catch (linkErr) {
        const msg = String(linkErr?.message || '');
        const isTestAccountWithLiveKeys = msg.includes('live mode') && msg.includes('test mode');
        if (!isTestAccountWithLiveKeys) {
          logger.error('Error creating account link', { error: linkErr.message, userId });
          throw linkErr;
        }

        logger.info('Replacing test-mode Connect account with new live account', { userId });
        const { data: user } = await supabaseAdmin
          .from('User')
          .select('email')
          .eq('id', userId)
          .single();
        const accountEmail = await stripeContactEmail(userId, user?.email);
        if (!accountEmail) {
          throw new Error('User email not found; cannot create new Connect account');
        }

        const newAccount = await stripe.accounts.create({
          type: 'express',
          country: 'US',
          email: accountEmail,
          capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
          business_type: 'individual',
          metadata: { user_id: userId, platform: 'pantopus' }
        });
        accountId = newAccount.id;

        const { error: updateError } = await supabaseAdmin
          .from('StripeAccount')
          .update({
            stripe_account_id: newAccount.id,
            charges_enabled: newAccount.charges_enabled,
            payouts_enabled: newAccount.payouts_enabled,
            details_submitted: newAccount.details_submitted,
            requirements: newAccount.requirements || {},
            last_synced_at: new Date().toISOString()
          })
          .eq('user_id', userId);

        if (updateError) {
          logger.error('Error updating StripeAccount with new live account', { error: updateError.message, userId });
          throw new Error(`Failed to save new Connect account: ${updateError.message}`);
        }

        const accountLink = await stripe.accountLinks.create({
          account: accountId,
          refresh_url: refreshUrl,
          return_url: returnUrl,
          type: 'account_onboarding'
        });

        logger.info('Account link created for new live account', { userId, accountId });
        return {
          success: true,
          url: accountLink.url,
          expiresAt: accountLink.expires_at
        };
      }
    } catch (err) {
      logger.error('Error creating account link', { error: err.message, userId });
      throw err;
    }
  }

  /** Whether Stripe refused to let us reach a connected account, as opposed to not answering. */
  refusedAccount(err) {
    return err?.code === 'account_invalid' || err?.type === 'StripePermissionError';
  }

  /** Whether Stripe still lets us reach a connected account: false once they disconnected from us or closed it. Throws when Stripe can't say. It only reads. */
  async reachesAccount(stripeAccountId) {
    try {
      await stripe.accounts.retrieve(stripeAccountId);
      return true;
    } catch (err) {
      if (this.refusedAccount(err)) return false;
      throw err;
    }
  }

  /** Throws unless Stripe lets our key read our own account: then a refusal elsewhere is about that account, and not about the key. It only reads. */
  async checkOwnAccount() {
    await stripe.accounts.retrieveCurrent();
  }

  /**
   * Get Connect account details
   */
  async getConnectAccount(userId) {
    try {
      const { data: account, error: accountError } = await supabaseAdmin
        .from('StripeAccount')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

      // A failed read must not answer "no account": the payout screens would offer
      // to set up a payout account that already exists.
      if (accountError) throw new Error('Stripe account lookup failed');

      if (!account) {
        return { success: false, error: 'No Stripe account found' };
      }

      const stripeAccount = await stripe.accounts.retrieve(account.stripe_account_id);

      const row = supabaseAdmin
        .from('StripeAccount')
        .update({
          charges_enabled: stripeAccount.charges_enabled,
          payouts_enabled: stripeAccount.payouts_enabled,
          details_submitted: stripeAccount.details_submitted,
          requirements: stripeAccount.requirements,
          card_payments_enabled: stripeAccount.capabilities?.card_payments === 'active',
          transfers_enabled: stripeAccount.capabilities?.transfers === 'active',
          last_synced_at: new Date().toISOString()
        })
        .eq('user_id', userId);
      // Only on the record as it was read: Stripe's own message, a disconnect above all, may have been written while Stripe was asked.
      const { data: written, error: writeError } = await (account.last_synced_at ? row.eq('last_synced_at', account.last_synced_at) : row.is('last_synced_at', null)).select('id');
      if (!writeError && !written.length) {
        const { data: now, error: nowError } = await supabaseAdmin.from('StripeAccount').select('*').eq('user_id', userId).maybeSingle();
        if (nowError) throw new Error('Stripe account lookup failed');
        return now ? { success: true, account: now } : { success: false, error: 'No Stripe account found' };
      }

      return {
        success: true,
        account: {
          ...account,
          charges_enabled: stripeAccount.charges_enabled,
          payouts_enabled: stripeAccount.payouts_enabled,
          details_submitted: stripeAccount.details_submitted,
          requirements: stripeAccount.requirements
        }
      };

    } catch (err) {
      logger.error('Error getting Connect account', { error: err.message, userId });
      throw err;
    }
  }

  /**
   * Create login link for Connect Express dashboard
   */
  async createLoginLink(userId) {
    try {
      const { data: account } = await supabaseAdmin
        .from('StripeAccount')
        .select('stripe_account_id')
        .eq('user_id', userId)
        .single();

      if (!account) {
        throw new Error('Stripe account not found');
      }

      const loginLink = await stripe.accounts.createLoginLink(account.stripe_account_id);

      return { success: true, url: loginLink.url };

    } catch (err) {
      logger.error('Error creating login link', { error: err.message, userId });
      throw err;
    }
  }

  /** A PaymentIntent as Stripe has it now (status, amount, client_secret). */
  /**
   * Cancels a customer's uncaptured payments made for one invoice that have no Payment row: Stripe placed the hold and the
   * server stopped, or failed, before writing it down (a street day's home, services/crewDay). Throws when Stripe can't say.
   * `taken(id)`: what the bank has taken of such a payment and not given back, in cents. Nothing left of it is as good as gone; else the error carries `taken_cents`.
   * @returns {Promise<number>} how many were cancelled
   */
  async cancelUnrecordedIntents({ customerId, invoiceId, since, taken = null, newer = [] }) {
    const created = Math.floor(Date.parse(since) / 1000) - 60;
    const unknown = (why) => new Error(`Unrecorded payments are not known: ${why}`);
    if (!customerId || !invoiceId || !Number.isFinite(created)) throw unknown('nothing to look for');
    let cancelled = 0;
    // Asked with the customer that this one has replaced since: looked up there as well.
    const before = await this._replacedBy(customerId, created * 1000);
    if (before) cancelled += await this.cancelUnrecordedIntents({ customerId: before, invoiceId, since, taken, newer: [...newer, customerId] });
    let after;
    const cursors = new Set();
    // Every page, and only an answer that is whole and certain: a payment left out would be a hold nobody asked about.
    for (let page = 0; page < 50; page += 1) {
      const batch = await this._intentsOf(customerId, { created: { gte: created }, limit: 100, ...(after ? { starting_after: after } : {}) });
      if (!Array.isArray(batch?.data) || typeof batch.has_more !== 'boolean') throw unknown('no list');
      for (const intent of batch.data) {
        if (typeof intent?.id !== 'string' || !intent.id || typeof intent.status !== 'string' || typeof intent.metadata !== 'object' || !intent.metadata) throw unknown('an entry that is no payment');
        if (intent.metadata.invoice_id !== invoiceId) continue;
        const { data: known, error } = await supabaseAdmin.from('Payment').select('id').eq('stripe_payment_intent_id', intent.id).maybeSingle();
        if (error) throw new Error('Could not look for the payment');
        if (known) continue;
        // Let go of already, whoever's it was: nothing of it stands.
        if (intent.status === 'canceled') continue;
        const whose = intent.customer?.id || intent.customer;
        // Stripe lists everybody's for a deleted customer (_intentsOf): one of the customer after it is looked at there.
        if (newer.includes(whose)) continue;
        if (whose !== customerId) throw unknown('another customer');
        if (intent.status === 'succeeded' && taken) {
          const left = await taken(intent.id);
          if (left === 0) continue;
          throw Object.assign(unknown('one is succeeded'), left ? { taken_cents: left } : {});
        }
        // Under way, taken, or a state we don't know, and nowhere written down: that isn't gone.
        if (!['requires_payment_method', 'requires_confirmation', 'requires_action', 'requires_capture'].includes(intent.status)) throw unknown(`one is ${intent.status}`);
        const gone = await stripe.paymentIntents.cancel(intent.id);
        if (gone?.id !== intent.id || gone.status !== 'canceled') throw unknown('a cancel was not confirmed');
        cancelled += 1;
      }
      if (!batch.has_more) return cancelled;
      after = batch.data.at(-1)?.id;
      if (!after || cursors.has(after)) throw unknown('the pages do not go on');
      cursors.add(after);
    }
    throw unknown('too many pages');
  }

  async retrievePaymentIntent(paymentIntentId, options = null) {
    return options ? stripe.paymentIntents.retrieve(paymentIntentId, {}, options) : stripe.paymentIntents.retrieve(paymentIntentId);
  }

  /**
   * Retrieve the client_secret for an existing PaymentIntent so the frontend
   * can resume an in-progress on-session authorization flow.
   */
  async getPaymentIntentClientSecret(paymentIntentId) {
    if (!paymentIntentId) {
      throw new Error('PaymentIntent ID is required');
    }
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (!paymentIntent?.client_secret) {
      throw new Error('PaymentIntent has no client secret');
    }
    return paymentIntent.client_secret;
  }

  // Read-only proof for an existing listing checkout. Webhooks remain the
  // authority for persisted payment transitions and authorization deadlines.
  async readListingCheckoutIntent(payment) {
    const metadata = payment?.metadata;
    if (payment?.payment_type !== 'gig_payment' || payment.gig_id
        || metadata?.type !== 'listing_offer_checkout' || !metadata.listing_id || !metadata.offer_id
        || !payment.stripe_payment_intent_id || !payment.stripe_customer_id
        || !Number.isSafeInteger(payment.amount_total) || payment.amount_total < 50
        || String(payment.currency).toLowerCase() !== 'usd') throw conflict();
    const intent = assertIntentBinding(payment, await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id));
    if (['type', 'listing_id', 'offer_id'].some(key => intent.metadata?.[key] !== metadata[key])) throw conflict();
    if (intent.status === 'requires_capture') assertAuthorizedIntent(payment, intent);
    return intent;
  }

  /**
   * Best-effort reconciliation for local/dev environments where webhook
   * delivery may be delayed. If Stripe already shows manual-capture auth
   * success (requires_capture), transition to AUTHORIZED.
   */
  async _readPayment(paymentId) {
    const { data, error } = await supabaseAdmin.from('Payment').select('*').eq('id', paymentId).single();
    if (error || !data) throw conflict('Payment could not be verified');
    return data;
  }

  async recoverGigPayment(attempt) {
    // `unsure`: nothing was learned about the payment. Every other conflict here is about one that Stripe has (reconcileGigAcceptance.js).
    const unsure = (message) => Object.assign(conflict(message), { unsure: true });
    // Provider recovery is scoped to the payer's durable customer, never a
    // global search or a caller-supplied intent. Absence is not creation proof.
    const { data: payer, error } = await supabaseAdmin.from('User').select('stripe_customer_id')
      .eq('id', attempt.payer_id).single();
    if (error || !payer) throw unsure('The payment customer could not be verified');
    if (!payer.stripe_customer_id) return null;
    const createdAt = Date.parse(attempt.created_at);
    if (!Number.isFinite(createdAt)) throw conflict('The payment operation time could not be verified');
    const matches = [];
    let after;
    for (let page = 0; page < 10; page += 1) {
      const batch = await this._intentsOf(payer.stripe_customer_id, {
        limit: 100,
        created: { gte: Math.max(0, Math.floor(createdAt / 1000) - 300) },
        ...(after ? { starting_after: after } : {}),
      });
      if (!Array.isArray(batch?.data)) throw unsure('Provider reconciliation is incomplete');
      for (const candidate of batch.data) {
        if (candidate.metadata?.acceptance_attempt_id === attempt.id) matches.push(candidate);
      }
      if (matches.length > 1) throw Object.assign(conflict('Multiple provider intents need reconciliation for this operation'), { several: true });
      if (!batch.has_more) break;
      after = batch.data.at(-1)?.id;
      if (!after || page === 9) throw unsure('Provider reconciliation is incomplete');
    }
    if (matches.length === 0) return null;
    // Retrieve again: list contents are candidates, not current provider proof.
    const intent = await stripe.paymentIntents.retrieve(matches[0].id);
    const platformFeeText = intent?.metadata?.platform_fee;
    if (!/^\d+$/.test(platformFeeText || '')) throw conflict('Provider fee terms could not be verified');
    const platformFee = Number(platformFeeText);
    if (!Number.isSafeInteger(platformFee) || platformFee > attempt.amount) throw conflict('Provider fee terms do not match the operation');
    // Why it is that much, as the acceptance kept it when the two agreed.
    const kept = attempt.fee_terms?.platformFee === platformFee ? taskFee.keptOn(attempt.fee_terms) : { columns: {}, metadata: {} };
    const expected = {
      gig_id: attempt.gig_id, payer_id: attempt.payer_id, payee_id: attempt.payee_id,
      amount_total: attempt.amount, currency: attempt.currency.toUpperCase(), payment_type: 'gig_payment',
      stripe_customer_id: payer.stripe_customer_id, stripe_payment_intent_id: intent.id,
      metadata: { acceptance_attempt_id: attempt.id, ...kept.metadata }, ...kept.columns,
    };
    assertPaymentTerms(expected, { gigId: attempt.gig_id, payerId: attempt.payer_id, payeeId: attempt.payee_id, amount: attempt.amount });
    assertIntentBinding(expected, intent);
    if (!['requires_payment_method', 'requires_confirmation', 'requires_action', 'requires_capture', 'canceled'].includes(intent.status)) {
      throw conflict('The provider intent requires explicit reconciliation');
    }
    const deadline = intent.status === 'requires_capture'
      ? requireLiveAuthorization(await readGigAuthorizationDeadline(stripe, expected, intent)) : null;
    const status = intent.status === 'canceled' ? PAYMENT_STATES.CANCELED
      : intent.status === 'requires_capture' ? PAYMENT_STATES.AUTHORIZED : PAYMENT_STATES.AUTHORIZE_PENDING;
    const { data: recovered, error: insertError } = await supabaseAdmin.from('Payment').insert({
      ...expected, amount_subtotal: attempt.amount, amount_platform_fee: platformFee,
      amount_to_payee: attempt.amount - platformFee,
      amount_processing_fee: this.calculateFees(attempt.amount).estimatedStripeFee,
      payment_status: status, is_escrowed: true,
      stripe_charge_id: providerId(intent.latest_charge) || null,
      authorization_expires_at: deadline?.expiresAt || null,
      payment_attempted_at: new Date(intent.created * 1000 || createdAt).toISOString(),
    }).select('*').single();
    if (insertError) {
      if (insertError.code !== '23505') throw Object.assign(new Error('Could not save recovered payment. Please retry.'), { statusCode: 503 });
      const { data: winner, error: winnerError } = await supabaseAdmin.from('Payment').select('*')
        .eq('stripe_payment_intent_id', intent.id).single();
      if (winnerError) throw unsure('Recovered payment could not be read');
      if (!winner || winner.metadata?.acceptance_attempt_id !== attempt.id) throw conflict('Recovered payment binding changed');
      assertPaymentTerms(winner, { gigId: attempt.gig_id, payerId: attempt.payer_id, payeeId: attempt.payee_id, amount: attempt.amount });
      assertIntentBinding(winner, intent);
      if (winner.amount_platform_fee !== platformFee || winner.amount_to_payee !== attempt.amount - platformFee) {
        throw conflict('Recovered payment fee terms changed');
      }
      return winner;
    }
    if (!recovered) throw conflict('Recovered payment receipt is missing');
    return recovered;
  }

  async resumeGigPayment(paymentId, terms) {
    let payment = assertPaymentTerms(await this._readPayment(paymentId), terms);
    if (!['authorize_pending', 'authorized'].includes(payment.payment_status)) throw conflict('Payment is no longer available for authorization');
    const intent = assertIntentBinding(payment, await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id));
    if (!['requires_payment_method', 'requires_confirmation', 'requires_action', 'requires_capture'].includes(intent.status)) {
      throw conflict('Payment is no longer available for authorization');
    }
    const authorizationReady = intent.status === 'requires_capture';
    if (authorizationReady) {
      // Return ready only after fresh exact proof and a saved authorized state.
      payment = (await this.verifyGigAuthorization(payment.id, terms)).payment;
    } else if (!intent.client_secret) {
      throw conflict('The payment sheet could not be prepared');
    }
    return { success: true, paymentId: payment.id, paymentIntentId: intent.id,
      clientSecret: authorizationReady ? null : intent.client_secret, payment, reused: true,
      authorizationReady, paymentStatus: payment.payment_status, providerStatus: intent.status,
      amountCents: payment.amount_total, currency: payment.currency.toLowerCase() };
  }

  async verifyGigAuthorization(paymentId, terms) {
    let payment = assertPaymentTerms(await this._readPayment(paymentId), terms);
    if (!['authorize_pending', 'authorization_failed', 'authorized'].includes(payment.payment_status)) throw conflict('Payment is not available for authorization');
    const intent = assertAuthorizedIntent(payment, await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id));
    const deadline = requireLiveAuthorization(await readGigAuthorizationDeadline(stripe, payment, intent));
    // A current read also repairs an old estimated expiry. It never starts a new
    // seven-day window, and a concurrent payment/identity transition cannot win this write.
    const { data, error } = await supabaseAdmin.from('Payment').update({
      payment_status: PAYMENT_STATES.AUTHORIZED,
      authorization_expires_at: deadline.expiresAt,
      stripe_charge_id: deadline.chargeId,
      updated_at: new Date().toISOString(),
    }).eq('id', payment.id).eq('payment_status', payment.payment_status)
      .eq('stripe_payment_intent_id', intent.id).eq('stripe_customer_id', payment.stripe_customer_id)
      .eq('payer_id', payment.payer_id).eq('payee_id', payment.payee_id).eq('amount_total', payment.amount_total)
      .select('*').maybeSingle();
    if (error) throw Object.assign(new Error('Could not save authorization. Please retry.'), { statusCode: 503 });
    payment = assertPaymentTerms(data || await this._readPayment(payment.id), terms);
    if (payment.payment_status !== PAYMENT_STATES.AUTHORIZED || payment.stripe_payment_intent_id !== intent.id
        || Date.parse(payment.authorization_expires_at) !== deadline.captureBefore * 1000
        || payment.stripe_charge_id !== deadline.chargeId) throw conflict('Authorization changed while it was being verified');
    requireLiveAuthorization(deadline);
    return { payment_status: payment.payment_status, payment };
  }

  async syncPaymentAuthorizationStatus(paymentId) {
    const payment = await this._readPayment(paymentId);
    if (payment.payment_type === 'gig_payment' && payment.gig_id) {
      return this.verifyGigAuthorization(paymentId, {
        gigId: payment.gig_id, payerId: payment.payer_id, payeeId: payment.payee_id, amount: payment.amount_total,
      });
    }
    // A declined card the payer replaced on the same intent (authorization_failed) is read the same way: Stripe says
    // whether the new card's hold is there. So is a business's booking that is cancelled here: a declined card used to
    // cancel it while Stripe still took another.
    const closedHere = payment.payment_status === PAYMENT_STATES.CANCELED && payment.payment_type === 'booking_payment'
      && Boolean(payment.metadata?.business_user_id);
    if ((!closedHere && ![PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED].includes(payment.payment_status))
      || !payment.stripe_payment_intent_id) {
      return { payment_status: payment.payment_status };
    }
    const intent = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id);
    if (closedHere) {
      if (intent.status === 'canceled') return { payment_status: payment.payment_status, stripe_status: intent.status };
      assertIntentBinding(payment, intent);
      const { error } = await supabaseAdmin.from('Payment').update({ payment_status: PAYMENT_STATES.AUTHORIZATION_FAILED })
        .eq('id', payment.id).eq('payment_status', PAYMENT_STATES.CANCELED);
      if (error) throw error;
      logger.warn('Payment cancelled here was still open at Stripe', { paymentId: payment.id, stripeStatus: intent.status });
      payment.payment_status = PAYMENT_STATES.AUTHORIZATION_FAILED;
    }
    if (intent.status === 'requires_capture') {
      assertAuthorizedIntent(payment, intent);
      const updated = await transitionPaymentStatus(paymentId, PAYMENT_STATES.AUTHORIZED, {
        authorization_expires_at: new Date(Date.now() + AUTH_HOLD_MS).toISOString(),
        stripe_charge_id: providerId(intent.latest_charge),
      });
      return { payment_status: updated.payment_status };
    }
    return { payment_status: payment.payment_status, stripe_status: intent.status };
  }

  // ============ CUSTOMERS ============

  /**
   * Get or create Stripe customer for a user.
   * Checks User.stripe_customer_id first, then PaymentMethod table,
   * then creates a new customer and persists the ID on User.
   */
  async getOrCreateCustomer(userId) {
    const { data: user, error: userError } = await supabaseAdmin.from('User')
      .select('stripe_customer_id, email, name, username').eq('id', userId).single();
    if (userError) throw new Error('Could not load payment customer');
    if (!user) throw this._addCardError(404, 'Payment customer not found');
    if (user.stripe_customer_id) return user.stripe_customer_id;

    const { data: existingMethod, error: methodError } = await supabaseAdmin.from('PaymentMethod')
      .select('stripe_customer_id').eq('user_id', userId).limit(1).maybeSingle();
    if (methodError) throw new Error('Could not load payment customer');
    let candidate = existingMethod?.stripe_customer_id;
    if (!candidate) {
      // Email/name can change, so a permanent user-scoped provider idempotency
      // key would conflict with later parameters. The CAS below always returns
      // the durable winner; a lost provider response may leave an unused
      // Customer object, but never an intent bound to an uncommitted customer.
      const customer = await stripe.customers.create(await this._customerDetails(userId, user));
      candidate = customer?.id;
    }
    if (!candidate) throw new Error('Could not create payment customer');
    const result = await this._paymentMethodRpc('bind_payment_customer', {
      p_user_id: userId, p_customer_id: candidate,
    });
    if (typeof result.customer_id !== 'string' || !result.customer_id) {
      throw new Error('Could not confirm payment customer');
    }
    return result.customer_id;
  }

  async _customerDetails(userId, user) {
    return { email: await stripeContactEmail(userId, user.email), name: user.name || user.username, metadata: { user_id: userId } };
  }

  /**
   * The customer to go on with after Stripe has deleted this one, or null when that isn't certain. Certain is only Stripe's own `deleted: true` for this very
   * number: one that it "can't find" may belong to another account or mode whose keys are used here by mistake, and no answer says nothing. Then nothing changes.
   * Asked only after a refusal. Of two requests at once both get the same new customer (the same key at Stripe, then the database's word), and so does a repeat
   * after a stop in between. The cards of the old one are removed in the same step. `userId` may be left out: a guest's customer then finds nobody, and stays.
   */
  async replaceGoneCustomer(customerId, userId = null) {
    try {
      const gone = await stripe.customers.retrieve(customerId);
      if (gone?.id !== customerId || gone.deleted !== true) return null;
      const people = supabaseAdmin.from('User').select('id, stripe_customer_id, email, name, username');
      const { data: user, error } = await (userId ? people.eq('id', userId) : people.eq('stripe_customer_id', customerId)).maybeSingle();
      if (error) throw new Error('Could not load payment customer');
      if (!user) return null;
      if (user.stripe_customer_id !== customerId) return user.stripe_customer_id || null; // somebody was faster
      const details = await this._customerDetails(user.id, user);
      const said = createHash('sha256').update(JSON.stringify([details.email, details.name])).digest('hex').slice(0, 16);
      const made = await stripe.customers.create({ ...details, metadata: { ...details.metadata, replaces: customerId } }, { idempotencyKey: `customer-after:${customerId}:${said}` });
      const result = await this._paymentMethodRpc('replace_payment_customer', { p_user_id: user.id, p_gone_customer_id: customerId, p_customer_id: made.id });
      if (result.replaced) logger.warn('A payment customer that Stripe had deleted was replaced', { userId: user.id, cardsRemoved: result.cards_removed });
      return result.customer_id || null;
    } catch (err) {
      logger.warn('A payment customer could not be checked or replaced; nothing changed', { userId, error: err.message });
      return null;
    }
  }

  /**
   * Asks Stripe for something with this person's customer. Refused because Stripe has deleted that one: once more, with a new one. `use` gets the customer, and
   * whether it is the second time (then a key needs another end). For what names no saved card.
   */
  async withCustomer(userId, use) {
    const customerId = await this.getOrCreateCustomer(userId);
    try {
      return await use(customerId, false);
    } catch (err) {
      const next = refusedForCustomer(err) ? await this.replaceGoneCustomer(customerId, userId) : null;
      if (!next || next === customerId) throw err;
      return use(next, true);
    }
  }

  /** A customer's payments. Stripe lists none for one it has deleted: then everybody's since then, to look through. Throws when that isn't certain, as an empty list would say "never asked". */
  async _intentsOf(customerId, query) {
    try {
      return await stripe.paymentIntents.list({ customer: customerId, ...query });
    } catch (err) {
      if (!refusedForCustomer(err)) throw err;
      const gone = await stripe.customers.retrieve(customerId).catch(() => null);
      if (gone?.id !== customerId || gone.deleted !== true) throw err;
      return stripe.paymentIntents.list(query);
    }
  }

  /** The deleted customer that this one took the place of, or null. `since`: only if that was later than this, in ms. Throws when Stripe can't say. */
  async _replacedBy(customerId, since = 0) {
    const customer = await stripe.customers.retrieve(customerId);
    return (customer?.id === customerId && customer.created * 1000 >= since && customer.metadata?.replaces) || null;
  }

  /** This customer, and the deleted ones it took the place of since then (ms): what was asked with one of those is still theirs. Throws when Stripe can't say. */
  async customersSince(customerId, since) {
    const all = [customerId];
    for (let one = customerId; one && all.length < 10;) {
      one = await this._replacedBy(one, since); // eslint-disable-line no-await-in-loop -- none, as a rule
      if (one && all.includes(one)) break;
      if (one) all.push(one);
    }
    return all;
  }

  /** A guest's own Stripe customer, the same one for the same purchase. A card is saved to it only for a Crew Day visit (crewDay/cards). */
  async _guestCustomer({ ref, email, name }) {
    const customer = await stripe.customers.create({ email, ...(name ? { name } : {}), metadata: { guest_ref: ref } },
      { idempotencyKey: `guest-customer:${ref}:${require('node:crypto').createHash('sha256').update(`${email}|${name || ''}`).digest('hex').slice(0, 16)}` });
    if (!customer?.id) throw new Error('Could not create payment customer');
    return customer.id;
  }

  /**
   * The customer to go on with after Stripe has deleted a guest's, or null when that isn't certain (as in replaceGoneCustomer: only Stripe's own `deleted: true`
   * for this very number). Two at once, and a repeat, get the same new one. It is kept nowhere here: whoever keeps a guest's customer puts it in the place of
   * this one, and the card that was saved to the old one is gone.
   */
  async replaceGoneGuestCustomer(customerId, { ref, email, name }) {
    try {
      const gone = await stripe.customers.retrieve(customerId);
      if (gone?.id !== customerId || gone.deleted !== true) return null;
      const said = createHash('sha256').update(JSON.stringify([ref, email, name || ''])).digest('hex').slice(0, 16);
      const made = await stripe.customers.create({ email, ...(name ? { name } : {}), metadata: { guest_ref: ref, replaces: customerId } },
        { idempotencyKey: `guest-customer-after:${customerId}:${said}` });
      if (!made?.id || made.id === customerId) return null;
      logger.warn("A guest's customer that Stripe had deleted was replaced", { customerId });
      return made.id;
    } catch (err) {
      logger.warn("A guest's customer could not be checked or replaced; nothing changed", { customerId, type: err.type, code: err.code, status: err.statusCode });
      return null;
    }
  }

  /** The email a guest paid with, as their own Stripe customer has it (it is kept nowhere else); null when there is none. */
  async guestCustomerEmail(customerId) {
    const customer = await stripe.customers.retrieve(customerId);
    return customer && !customer.deleted && customer.email ? customer.email : null;
  }

  /** A guest went back from paying to correct their email or name: their Stripe customer has the corrected ones. */
  async updateGuestCustomer(customerId, { email, name }) {
    await stripe.customers.update(customerId, { email, name: name || '' });
  }

  // ============ FEE CALCULATION ============

  /**
   * Calculate payment fee breakdown.
   * Estimate fees for display and record-keeping purposes.
   * The estimatedStripeFee is an approximation (2.9% + 30¢). Actual Stripe
   * processing fees vary by card type, country, and payment method, and are
   * determined at charge time. See Stripe BalanceTransaction objects for actuals.
   *
   * @param {number} amountCents - Total amount in cents
   * @param {number} platformFeePct - Platform fee percentage (default 15)
   * @returns {{ platformFee, amountToPayee, estimatedStripeFee }}
   */
  calculateFees(amountCents, platformFeePct = DEFAULT_PLATFORM_FEE_PCT) {
    const platformFee = percentOfCents(amountCents, platformFeePct);
    const amountToPayee = amountCents - platformFee;
    const estimatedStripeFee = Math.floor(amountCents * 0.029) + 30; // 2.9% + 30¢ estimate
    return { platformFee, amountToPayee, estimatedStripeFee };
  }

  /**
   * Get the effective platform fee rate for a business.
   * Returns the per-business override if set, else the platform default (15%). A reduced rate (under 10%) comes
   * from a type the owner picks, so it applies only once Pantopus has verified the business as that type; until
   * then the business pays the platform default, or its founding cap (founder rule 2026-10-22). Checked here, where
   * every invoice and payment is priced, so businesses that picked such a type earlier are covered too.
   *
   * @param {string} businessUserId - The business user ID (payee)
   * @param {boolean} [requireProfile] - Refuse an unresolved visit quote and honor any founding cap.
   * @returns {Promise<number>} - Fee percentage (0-100)
   */
  async getEffectiveFeeRate(businessUserId, requireProfile = false) {
    return (await this._businessFeeTerms(businessUserId, requireProfile)).rate;
  }

  // A visit's founding benefit and approved override must come from the same
  // profile read. Other payment paths keep their existing fallback.
  async _businessFeeTerms(businessUserId, requireProfile) {
    if (!businessUserId && requireProfile) throw new Error('Missing business fee terms');
    if (!businessUserId) return { rate: DEFAULT_PLATFORM_FEE_PCT };
    try {
      const { data: profile, error } = await supabaseAdmin
        .from('BusinessProfile')
        .select('fee_override_pct, business_type, verification_status, founding_badge, founding_benefit_expires_at')
        .eq('business_user_id', businessUserId)
        .maybeSingle();
      if (error) throw error;
      if (requireProfile && !profile) throw new Error('Missing business fee terms');
      const founding = hasFoundingCap(profile);
      const ceiling = requireProfile && founding ? FOUNDING_FEE_CAP_PCT : DEFAULT_PLATFORM_FEE_PCT;
      if (profile && profile.fee_override_pct !== null && profile.fee_override_pct !== undefined) {
        const rate = Number(profile.fee_override_pct);
        if (requireProfile && (!Number.isFinite(rate) || rate < 0 || rate > 100)) throw new Error('Invalid business fee terms');
        if (rate >= REDUCED_FEE_BELOW_PCT || await reducedFeeVerified(businessUserId, profile)) {
          return { founding, rate: requireProfile ? Math.min(rate, ceiling) : rate };
        }
        return { founding, rate: founding ? FOUNDING_FEE_CAP_PCT : DEFAULT_PLATFORM_FEE_PCT };
      }
      return { founding, rate: ceiling };
    } catch (err) {
      if (requireProfile) throw err;
      logger.warn('getEffectiveFeeRate: failed to fetch override, using default', {
        businessUserId, error: err.message,
      });
    }
    return { rate: DEFAULT_PLATFORM_FEE_PCT };
  }

  /** What a thing that this person or business sells costs them: { pct, fixed_cents }. Throws when nobody can say: a fee is never guessed. */
  async itemRate(sellerId) {
    const { data, error } = await supabaseAdmin.from('User').select('account_type').eq('id', sellerId).maybeSingle();
    if (error || !data) throw Object.assign(new Error('We couldn’t work out the fee. Please try again.'), { status: 503, statusCode: 503, code: 'FEE_UNAVAILABLE' });
    return data.account_type === 'business' ? { pct: await this.getEffectiveFeeRate(sellerId), fixed_cents: 0 } : PERSON_ITEM_RATE;
  }

  /** The fee for a thing sold at this price and what its seller receives, by itemRate's answer. Rounded down to the cent, never more than the price. Pure. */
  itemFee(amountCents, { pct, fixed_cents: fixed = 0 }) {
    const fee = amountCents > 0 ? Math.min(amountCents, percentOfCents(amountCents, pct) + fixed) : 0;
    return { fee_cents: fee, you_receive_cents: amountCents - fee };
  }

  /** Whether a thing sold at this price can be paid by card: not when the fee would take all of it and leave its seller nothing. Throws when nobody can say. */
  async cardPays(sellerId, amountCents) {
    const left = (rate) => this.itemFee(amountCents, rate).you_receive_cents > 0;
    // Nobody pays more than a person does: whose thing it is matters only for the smallest amounts.
    return left(PERSON_ITEM_RATE) || left(await this.itemRate(sellerId));
  }

  /**
   * What the card company is expected to charge for a card payment of this amount: 2.9% rounded to the cent, plus 30
   * cents. The fee it really took is read from the charge once captured (cardFeeOfCharge); this is shown before then.
   */
  estimateCardFeeCents(amountCents) {
    // 2.9% in whole numbers (cents × 29 ÷ 1000), so a half cent always rounds the same way.
    return Math.round((amountCents * 29) / 1000) + 30;
  }

  /** What a person who sells a thing by card pays, for the public pages (services/businessMoney/publicFees). */
  get personItemRate() {
    return PERSON_ITEM_RATE;
  }

  /** The full rate of a business with none of its own (getEffectiveFeeRate). */
  get standardRatePct() {
    return DEFAULT_PLATFORM_FEE_PCT;
  }

  /**
   * The rate in priceSale's table below for one kind of sale, and who pays its card fee. Pure: `businessRate` is the
   * business's own full rate (getEffectiveFeeRate), `founding` whether it is in its founding year.
   * @returns {{ feePct: number, cardFeeBorneBy: 'pantopus'|'business' }}
   */
  saleRate({ soldType, basis, businessRate, founding = false }) {
    const cap = basis === 'own' ? OWN_PCT[soldType] : PANTOPUS_CEILING_PCT[soldType];
    // Pantopus brought the customer (or this isn't a business sale): the full rate, card fee included.
    if (cap === undefined) return { feePct: businessRate, cardFeeBorneBy: 'pantopus' };
    if (basis === 'own' && founding) return { feePct: 0, cardFeeBorneBy: 'business' };
    return { feePct: Math.min(cap, businessRate), cardFeeBorneBy: 'business' };
  }

  /**
   * One way to price a sale (the business graph's shared piece 4, as Plans for the holidays' contract 10.1 and Wave A,
   * spec section 3, change it). `basis` is who brought the customer: 'pantopus' or 'own'.
   *
   *   sold_type   'pantopus'                               'own'                                    sale's card fee
   *   plan_spot   the business's rate                      5% or lower (0 in the founding year)     Pantopus / business
   *   plan_bill   5% or lower                              1% or lower (0 in the founding year)     business
   *   invoice     the business's rate                      2% or lower (0 in the founding year)     Pantopus / business
   *   pay_link    5% or lower                              1% or lower (0 in the founding year)     business
   *   booking,    the business's rate                      5% or lower (0 in the founding year)     Pantopus / business
   *   package
   *   catalog_order  the business's rate                   2% or lower (0 in the founding year)     Pantopus / business
   *   gift_card   as catalog_order: a business's gift card is a storefront sale paid for ahead of time (Phase C1)
   *   plan_tip, invoice_tip, booking_tip: nothing; the whole card fee is the business's
   *   anything else (a task, a cancellation fee): the business's rate, card fee by Pantopus; 'own' is refused
   *
   * `amountCents` is the sale alone: never the tip, never the pass-through tax. Pantopus's percent is taken on it only.
   * `tipCents` and `taxCents` ride beside it and only enter the charge (and so its card fee). A tip's share of the card
   * fee is always the business's, in proportion: round(card fee × tip ÷ charge) (WA L&I). Where Pantopus pays the sale's
   * card fee, the business pays only that tip share; where the business pays the card fee, it pays the whole fee.
   * `amountToPayeeCents` uses the 2.9% + 30¢ estimate until the charge's real fee is known (contract K9).
   *
   * `fulfillmentCents` is what the buyer pays to have an order brought or sent (a storefront order's delivery or shipping fee and its big
   * items' charges): like the tax, it only enters the charge. It is the business's, and Pantopus's percent is never on it.
   *
   *   charge          = sale + tax + tip, and what bringing or sending it costs
   *   platform fee    = floor(sale × rate ÷ 100)
   *   tip card fee    = round(whole card fee × tip ÷ charge)        (0 without a tip)
   *   business's fee  = whole card fee (business pays) or tip card fee (Pantopus pays the sale's)
   *   to the business = charge − platform fee − business's fee − tax withheld for remittance
   *
   * @returns {Promise<{ feePct: number, feeBasis: 'pantopus'|'own', platformFeeCents: number,
   *   cardFeeBorneBy: 'pantopus'|'business', amountToPayeeCents: number, cardFeeEstimateCents: number|null,
   *   chargeCents: number, businessCardFeeCents: number, tipCardFeeCents: number,
   *   taxCollectedBy?: string, withheldTaxCents?: number, wholeCardFeeCents?: number }>}
   */
  async priceSale({ businessUserId, soldType, amountCents, basis = 'pantopus', tipCents = 0, taxCents = 0, fulfillmentCents = 0, itemRate = null, taxCollectedBy, orderTaxHeld = false }) {
    // Only a resolved, single-service visit quote supplies a collector. Existing
    // sales retain their original shape and pass-through treatment.
    const visit = taxCollectedBy !== undefined;
    if (visit && (!['crew', 'pantopus'].includes(taxCollectedBy) || soldType !== 'invoice' || !businessUserId
      || itemRate || tipCents || !['own', 'pantopus'].includes(basis))) throw new Error('priceSale: invalid visit terms');
    if (!Number.isSafeInteger(amountCents) || amountCents < 0) throw new Error('priceSale: amountCents must be whole cents');
    if (!Number.isSafeInteger(tipCents) || tipCents < 0) throw new Error('priceSale: tipCents must be whole cents');
    if (!Number.isSafeInteger(taxCents) || taxCents < 0) throw new Error('priceSale: taxCents must be whole cents');
    if (!Number.isSafeInteger(fulfillmentCents) || fulfillmentCents < 0) throw new Error('priceSale: fulfillmentCents must be whole cents');
    // Pantopus collects this order's tax and sends it in, by the order's own stored terms: never the shop's.
    if (orderTaxHeld && (soldType !== 'catalog_order' || itemRate || visit)) throw new Error('priceSale: only a shop order has its tax held');
    if (fulfillmentCents && (soldType !== 'catalog_order' || itemRate)) throw new Error('priceSale: only a shop order has fulfillment charges');
    const feeBasis = basis === 'own' ? 'own' : 'pantopus';
    const tipKind = ['plan_tip', 'invoice_tip', 'booking_tip'].includes(soldType);
    const priced = ['plan_spot', 'plan_bill', 'invoice', 'pay_link', 'booking', 'package', 'catalog_order', 'gift_card'].includes(soldType);
    if (feeBasis === 'own' && !priced && !tipKind) throw new Error(`priceSale: the own basis is not for ${soldType}`);

    let feePct;
    let cardFeeBorneBy = 'business';
    if (itemRate) {
      // A thing that somebody sells (itemRate). A fee with a fixed part has no percent that it could be worked out from again: none is stored.
      feePct = itemRate.fixed_cents ? null : itemRate.pct;
      cardFeeBorneBy = 'pantopus';
    } else if (tipKind) {
      feePct = 0;
    } else {
      const terms = visit ? await this._businessFeeTerms(businessUserId, true) : null;
      const businessRate = terms ? terms.rate : await this.getEffectiveFeeRate(businessUserId);
      const founding = feeBasis === 'own' && priced && (terms ? terms.founding : await this._inFoundingYear(businessUserId));
      ({ feePct, cardFeeBorneBy } = this.saleRate({ soldType, basis: feeBasis, businessRate, founding }));
    }

    const chargeCents = amountCents + taxCents + tipCents + fulfillmentCents;
    if (!Number.isSafeInteger(chargeCents)) throw new Error('priceSale: charge must be whole cents');
    const platformFeeCents = itemRate ? this.itemFee(amountCents, itemRate).fee_cents : percentOfCents(amountCents, feePct);
    const wholeCardFeeCents = this.estimateCardFeeCents(chargeCents);
    const tipCardFeeCents = tipCents > 0 && chargeCents > 0 ? Math.round((wholeCardFeeCents * tipCents) / chargeCents) : 0;
    const withheldTaxCents = taxCollectedBy === 'pantopus' || orderTaxHeld ? taxCents : 0;
    const cardFeeShare = cardFeeBorneBy === 'business' ? wholeCardFeeCents : tipCardFeeCents;
    const businessCardFeeCents = orderTaxHeld ? Math.min(cardFeeShare, chargeCents - platformFeeCents - withheldTaxCents) : cardFeeShare;
    return {
      feePct, feeBasis, platformFeeCents, cardFeeBorneBy, chargeCents, businessCardFeeCents, tipCardFeeCents,
      ...(visit ? { taxCollectedBy, withheldTaxCents, wholeCardFeeCents } : orderTaxHeld ? { withheldTaxCents } : {}),
      amountToPayeeCents: chargeCents - platformFeeCents - businessCardFeeCents - withheldTaxCents,
      // The estimate stands in until the charge reports its fee, wherever the business pays any of it.
      cardFeeEstimateCents: businessCardFeeCents > 0 ? wholeCardFeeCents : null,
    };
  }

  /**
   * Where the business pays a card fee (the whole of it: metadata.card_fee_by 'business'; or a tip's share of it:
   * metadata.tip_card_fee_by 'business'), fixes its share once the card company has reported the charge's fee
   * (contract K9): amount_to_payee = total − Pantopus's fee − the business's fee, the tip's share being
   * round(fee × tip ÷ total). Answers the payment when the share is fixed (now or before), null while the fee isn't
   * reported yet. Any other payment is answered as it is, untouched.
   */
  async settleCardFeeShare(paymentId) {
    const payment = await this._readPayment(paymentId);
    if (require('../services/businessMoney/refunds').hasVisitTerms(payment.metadata)) {
      return require('../services/businessMoney/visitTax').settleVisit(payment, stripe.charges);
    }
    const whole = payment.metadata?.card_fee_by === 'business';
    const tipShare = !whole && payment.metadata?.tip_card_fee_by === 'business' && (payment.tip_cents || 0) > 0;
    if ((!whole && !tipShare) || payment.metadata?.card_fee_reported_at) return payment;
    if (!payment.stripe_charge_id) return null;
    const charge = await stripe.charges.retrieve(payment.stripe_charge_id, { expand: ['balance_transaction'] });
    const reported = charge?.balance_transaction?.fee;
    if (!Number.isSafeInteger(reported) || reported < 0 || charge.id !== payment.stripe_charge_id) return null;
    // A card charge always costs something. An account whose balance transactions carry no fee (fees billed apart, as
    // the Stripe test platform shows them) is charged the standard rate the payments design uses (2.9% + 30 cents),
    // and the payment says where the figure came from.
    const fee = reported > 0 ? reported : this.estimateCardFeeCents(payment.amount_total);
    const source = reported > 0 ? 'reported' : 'standard_rate';
    const tip = payment.tip_cents || 0;
    const tipFee = tip > 0 && payment.amount_total > 0 ? Math.round((fee * tip) / payment.amount_total) : 0;
    // Tax that Pantopus holds is nobody's share, and pays no card fee.
    const held = require('../services/businessMoney/shared').heldOrderTax(payment, 0);
    const most = payment.amount_total - payment.amount_platform_fee - (held ? held.heldCents : 0);
    const businessFee = held ? Math.min(whole ? fee : tipFee, most) : whole ? fee : tipFee;
    const toPayee = most - businessFee;
    if (toPayee < 0) throw new Error('Card fee exceeds the business share');
    const { data, error } = await supabaseAdmin.from('Payment').update({
      amount_processing_fee: fee,
      amount_to_payee: toPayee,
      metadata: { ...payment.metadata, card_fee_cents: fee, business_card_fee_cents: businessFee, tip_card_fee_cents: tipFee,
        card_fee_source: source, card_fee_reported_at: new Date().toISOString() },
    }).eq('id', paymentId).is('metadata->>card_fee_reported_at', null).select().maybeSingle();
    if (error) throw error;
    return data || this._readPayment(paymentId);
  }

  /** A founding business inside its founding year pays no Pantopus rate on its own customers (contract 10.1). */
  async _inFoundingYear(businessUserId) {
    if (!businessUserId) return false;
    const { data, error } = await supabaseAdmin.from('BusinessProfile')
      .select('founding_badge, founding_benefit_expires_at').eq('business_user_id', businessUserId).maybeSingle();
    if (error) throw error;
    return hasFoundingCap(data);
  }

  // ============ PAYMENT LIFECYCLE (Separate Charges & Transfers) ============

  /**
   * Get the payee's Stripe Connect account.
   * For Separate Charges & Transfers + wallet settlement, we only require
   * that the provider has a connected account record.
   */
  async _getPayeeAccount(payeeId) {
    const { data: payeeAccount } = await supabaseAdmin
      .from('StripeAccount')
      .select('stripe_account_id, charges_enabled, payouts_enabled')
      .eq('user_id', payeeId)
      .single();

    if (!payeeAccount) {
      throw new Error('Payee has no Stripe account. They must complete onboarding first.');
    }
    if (!payeeAccount.stripe_account_id) {
      throw new Error('Payee has no Stripe account. They must complete onboarding first.');
    }
    return payeeAccount;
  }

  /**
   * Non-throwing variant of _getPayeeAccount.
   * Returns the payee's StripeAccount or null if they haven't onboarded.
   * Used in flows where the payee's Stripe account is informational metadata,
   * not a hard requirement (e.g., wallet-based settlement).
   */
  async _getPayeeAccountOptional(payeeId) {
    try {
      return await this._getPayeeAccount(payeeId);
    } catch {
      return null;
    }
  }

  /**
   * Create a SetupIntent for saving a card for future authorization.
   * Used when the gig starts beyond 5 days from now.
   *
   * Flow: accept-bid → createSetupIntent → frontend confirms → card saved →
   *       T-24h job creates PaymentIntent off-session
   */
  async createSetupIntent({ payerId, payeeId, gigId, amount, homeId, metadata = {} }) {
    try {
      const payeeAccount = await this._getPayeeAccountOptional(payeeId);
      const fees = await taskFee.taskFee({ posterId: payerId, helperId: payeeId, gigId, amountCents: amount });
      const kept = taskFee.keptOn(fees);
      metadata = { ...metadata, ...kept.metadata };

      const siMetadata = {
        payer_id: payerId,
        payee_id: payeeId,
        gig_id: gigId || '',
        amount: String(amount),
        platform_fee: String(fees.platformFee),
        ...metadata,
      };
      if (payeeAccount?.stripe_account_id) {
        siMetadata.payee_stripe_account = payeeAccount.stripe_account_id;
      }

      const { setupIntent, customerId } = await this.withCustomer(payerId, async (customer) => ({ customerId: customer, setupIntent: await stripe.setupIntents.create({
        customer,
        payment_method_types: ['card'],
        metadata: siMetadata,
        usage: 'off_session',
      }) }));

      // Insert Payment record
      const { data: payment, error: dbError } = await supabaseAdmin
        .from('Payment')
        .insert({
          payer_id: payerId,
          payee_id: payeeId,
          gig_id: gigId,
          home_id: homeId || null,
          stripe_setup_intent_id: setupIntent.id,
          stripe_customer_id: customerId,
          amount_total: amount,
          amount_subtotal: amount,
          amount_platform_fee: fees.platformFee,
          amount_to_payee: fees.amountToPayee,
          amount_processing_fee: fees.estimatedStripeFee,
          payment_status: PAYMENT_STATES.SETUP_PENDING,
          payment_type: 'gig_payment',
          is_escrowed: true,
          metadata: metadata,
          ...kept.columns,
        })
        .select()
        .single();

      if (dbError) {
        logger.error('Error saving payment record for SetupIntent', { error: dbError.message });
        throw new Error(`Failed to save payment: ${dbError.message}`);
      }

      logger.info('SetupIntent created', {
        setupIntentId: setupIntent.id,
        paymentId: payment.id,
        amount,
        gigId,
      });

      return {
        success: true,
        clientSecret: setupIntent.client_secret,
        setupIntentId: setupIntent.id,
        paymentId: payment.id,
        payment,
      };

    } catch (err) {
      logger.error('Error creating SetupIntent', { error: err.message, gigId });
      throw err;
    }
  }

  /**
   * Called after frontend confirms the SetupIntent (card saved).
   * Retrieves the SetupIntent from Stripe, extracts the saved payment method,
   * and transitions payment to ready_to_authorize.
   */
  async confirmSetupAndSaveCard(paymentId) {
    try {
      const { data: payment } = await supabaseAdmin
        .from('Payment')
        .select('*')
        .eq('id', paymentId)
        .single();

      if (!payment) throw new Error('Payment not found');
      if (payment.payment_status !== PAYMENT_STATES.SETUP_PENDING) {
        throw new Error(`Cannot confirm setup: payment is in ${payment.payment_status} state`);
      }

      // Retrieve SetupIntent from Stripe to get the saved payment method
      const setupIntent = await stripe.setupIntents.retrieve(payment.stripe_setup_intent_id);

      if (setupIntent.status !== 'succeeded') {
        throw new Error(`SetupIntent not succeeded: ${setupIntent.status}`);
      }

      const paymentMethodId = setupIntent.payment_method;

      // Transition state
      await transitionPaymentStatus(paymentId, PAYMENT_STATES.READY_TO_AUTHORIZE, {
        stripe_payment_method_id: paymentMethodId,
      });

      logger.info('Setup confirmed, card saved', { paymentId, paymentMethodId });

      return { success: true, paymentMethodId };

    } catch (err) {
      logger.error('Error confirming setup', { error: err.message, paymentId });
      throw err;
    }
  }

  // A distinct entry point prevents an older payment writer from ignoring
  // new sale fields and paying out the tax with the crew's share.
  async createVisitPaymentIntent(input) {
    const terms = await require('../services/businessMoney/visitTax').paymentTerms(input);
    if (!terms) throw conflict('Visit terms changed');
    return this.createPaymentIntentForGig({ ...input, sale: { ...input.sale, [acceptedVisit]: terms } });
  }

  /**
   * Create a PaymentIntent with manual capture for gig payment.
   * Uses Separate Charges and Transfers — NO transfer_data on the PI.
   * Charge stays on the platform until explicit transfer.
   *
   * @param {object} opts
   * @param {string} opts.payerId - UUID of the payer (gig poster)
   * @param {string} opts.payeeId - UUID of the payee (worker)
   * @param {string} opts.gigId - UUID of the gig
   * @param {number} opts.amount - Amount in cents
   * @param {string} [opts.paymentMethodId] - Stripe pm_xxx (required for off-session)
   * @param {boolean} [opts.offSession=false] - If true, confirms immediately off-session
   * @param {string} [opts.existingPaymentId] - If updating an existing Payment record (e.g., from SetupIntent flow)
   * @param {string} [opts.homeId] - Optional home FK
   * @param {object} [opts.metadata] - Extra metadata
   * @param {string} [opts.description] - Stripe/Payment description
   * @param {string} [opts.idempotencyKey] - Stable Stripe idempotency key for this order
   */
  async createPaymentIntentForGig({
    payerId,
    payeeId,
    gigId,
    amount,
    // ISO 4217, lowercase for Stripe. Scheduling event types / packages are host-priced in
    // their own currency (design offers USD/EUR) — charging their magnitude as USD is wrong.
    currency = 'usd',
    paymentMethodId,
    offSession = false,
    existingPaymentId,
    homeId,
    metadata = {},
    // Noted on our own row only. Stripe refuses other content under one key, and two tries of one request can know different things of these.
    rowMetadata = {},
    description,
    idempotencyKey,
    // Whose platform fee rate prices this payment, when that is not the payee (an invoice is priced for its business
    // but paid to the business's owner).
    feeRateSubjectId,
    // What was sold, for a payment that records it (shared piece 4): { soldType, soldId, basis, tipCents, taxCents,
    // fulfillmentCents, payoutAfter }. The payment is then priced by priceSale for feeRateSubjectId (or the payee); without it, as before.
    // `amount` is the whole charge: the sale plus its tax plus its tip, and what bringing or sending an order costs.
    sale,
    // A thing that somebody sells: itemRate's answer. Its payment is priced by it, and says so (metadata.fee_rate).
    itemRate = null,
    // The Payment row's payment_type: 'gig_payment' unless a caller names its own (a paid plan spot is 'plan_payment').
    paymentType = 'gig_payment',
    // The end of the payer's card statement line ("PANTOPUS* <suffix>"), for a business's own payments.
    statementDescriptorSuffix = null,
    // Someone paying without an account (services/guestCheckout.js paymentGuest): { ref, email, name, emailHash }, with no
    // payerId. They get a Stripe customer of their own (`customerId` when they already have one,
    // with the card they saved), so a guest's payment is proven and refunded like any other.
    guest = null,
    // A task's fee as it was decided for this agreement already (services/taskFee): it isn't worked out again.
    fee = null,
  }) {
    try {
      // US dollars only: the wallet, every payout and every refund are in dollars, and nothing converts a currency.
      if (String(currency || 'usd').toLowerCase() !== 'usd') {
        throw Object.assign(new Error('Payments are in US dollars only.'), { statusCode: 422, code: 'CURRENCY_UNSUPPORTED' });
      }
      if (existingPaymentId) {
        const existing = await this._readPayment(existingPaymentId);
        if (existing.metadata?.acceptance_attempt_id) {
          throw conflict('Recover the existing bid authorization before changing its payment');
        }
        const { paymentChanged: _paymentChanged, ...result } = await require('../services/legacyGigAuthorization').recover({
          gigId, actorId: offSession ? null : payerId, scheduler: offSession, mode: 'resume',
          expectedPaymentId: existingPaymentId, expectedTerms: { payerId, payeeId, amount, currency },
        });
        return { ...result, success: result.authorizationReady,
          ...(!result.authorizationReady && result.recoveryState === 'action_required' ? { error: 'authentication_required' } : {}) };
      }
      const payeeAccount = await this._getPayeeAccountOptional(payeeId);
      if (!payerId && !guest) throw conflict('A payment needs its payer');
      // Only the server's priced sale can set the part excluded from commission.
      if (sale?.fulfillmentCents !== undefined || metadata?.item_charges_cents !== undefined || metadata?.fulfillment_cents !== undefined) {
        if (sale?.soldType !== 'catalog_order' || itemRate || metadata?.fulfillment_cents !== undefined) {
          throw new Error('Unexpected fulfillment charge');
        }
        require('../services/businessMoney/shared').orderFulfillment({
          sold_type: sale.soldType, amount_total: amount, tip_cents: sale.tipCents,
          metadata: { ...metadata, tax_cents: sale.taxCents, fulfillment_cents: sale.fulfillmentCents },
        });
      }
      if (guest) metadata = { ...metadata, guest_ref: guest.ref };
      let customerId = guest ? guest.customerId || await this._guestCustomer(guest) : await this.getOrCreateCustomer(payerId);
      let fees;
      let saleColumns = {};
      let visitAmounts;
      if (sale) {
        const tipCents = sale.tipCents || 0;
        const taxCents = sale.taxCents || 0;
        const fulfillmentCents = sale.fulfillmentCents ?? 0;
        const priced = await this.priceSale({ businessUserId: feeRateSubjectId || payeeId, soldType: sale.soldType,
          amountCents: amount - tipCents - taxCents - fulfillmentCents, basis: sale.basis, tipCents, taxCents, fulfillmentCents, itemRate,
          ...(sale.taxHeld ? { orderTaxHeld: true } : {}),
          ...(sale[acceptedVisit] ? { taxCollectedBy: sale[acceptedVisit].tax.tax_collected_by } : {}) });
        if (sale[acceptedVisit]) {
          visitAmounts = require('../services/businessMoney/visitTax').paymentMetadata(sale[acceptedVisit], priced);
          if (!visitAmounts || !metadata.crew_day_booking_id) throw conflict('Visit quote changed before payment');
        }
        fees = {
          platformFee: priced.platformFeeCents,
          amountToPayee: priced.amountToPayeeCents,
          // For a visit use the same whole-cent estimate for either fee bearer.
          // Reconcile the actual charge before transfer.
          estimatedStripeFee: visitAmounts?.card_fee_cents ?? priced.cardFeeEstimateCents ?? this.calculateFees(amount).estimatedStripeFee,
        };
        // Where the business pays the card fee (all of it, or a tip's share), its share is fixed once the charge
        // reports that fee (contract K9).
        if (visitAmounts) metadata = { ...metadata, card_fee_by: visitAmounts.card_fee_by };
        else if (priced.cardFeeBorneBy === 'business') metadata = { ...metadata, card_fee_by: 'business' };
        else if (priced.tipCardFeeCents > 0) metadata = { ...metadata, card_fee_by: 'pantopus', tip_card_fee_by: 'business' };
        if (taxCents > 0) metadata = { ...metadata, tax_cents: taxCents };
        if (sale.taxHeld) metadata = { ...metadata, tax_collected_by: 'pantopus', ...sale.taxHeld };
        // Kept at 0 as well: the big-item charges beside it are only readable with it.
        if (sale.fulfillmentCents !== undefined) metadata = { ...metadata, fulfillment_cents: fulfillmentCents };
        saleColumns = {
          sold_type: sale.soldType,
          sold_id: sale.soldId || null,
          fee_pct: priced.feePct,
          fee_basis: priced.feeBasis,
          tip_cents: tipCents || null,
          payout_after: sale.payoutAfter || null,
        };
      } else if (gigId && !itemRate && !feeRateSubjectId && paymentType === 'gig_payment') {
        // A task: what it costs is decided in one place, and its payment keeps what was decided.
        fees = fee || await taskFee.taskFee({ posterId: payerId, helperId: payeeId, gigId, amountCents: amount });
        const kept = taskFee.keptOn(fees);
        metadata = { ...metadata, ...kept.metadata };
        saleColumns = kept.columns;
      } else {
        fees = this.calculateFees(amount, itemRate ? 0 : await this.getEffectiveFeeRate(feeRateSubjectId || payeeId));
        if (itemRate) {
          const { fee_cents: platformFee, you_receive_cents: amountToPayee } = this.itemFee(amount, itemRate);
          fees = { ...fees, platformFee, amountToPayee };
        }
      }

      // Build PaymentIntent params — Separate Charges and Transfers
      // No transfer_data, no application_fee_amount
      if (itemRate) metadata = { ...metadata, fee_rate: `${itemRate.pct}%+${itemRate.fixed_cents}` };
      const piMetadata = {
        payer_id: guest ? `guest:${guest.ref}` : payerId,
        payee_id: payeeId,
        gig_id: gigId || '',
        platform_fee: String(fees.platformFee),
        ...metadata,
      };
      if (payeeAccount?.stripe_account_id) {
        piMetadata.payee_stripe_account = payeeAccount.stripe_account_id;
      }

      const piParams = {
        amount,
        currency: String(currency || 'usd').toLowerCase(),
        customer: customerId,
        // Cards only (Apple Pay, Google Pay and Link ride on them). The hold, the 48-hour release, refunds and
        // disputes are built and tested for cards; without this every payment sheet also offered whatever the
        // Stripe dashboard enables (Cash App Pay, Klarna, Affirm, Amazon Pay).
        payment_method_types: ['card'],
        capture_method: 'manual', // Hold, don't capture
        metadata: piMetadata,
        description: description || `Pantopus Gig Payment - ${gigId || 'unknown'}`,
      };

      // Never `receipt_email`: Stripe would send its own receipt beside ours (services/receipts/receiptEmails.js).
      if (paymentMethodId) {
        piParams.payment_method = paymentMethodId;
      }
      if (statementDescriptorSuffix) {
        piParams.statement_descriptor_suffix = statementDescriptorSuffix;
      }
      if (offSession) {
        piParams.off_session = true;
        piParams.confirm = true;
        piParams.metadata.off_session = 'true';
      }

      // Customer lookup can outlive the original quote. Re-read the accepted
      // invoice and its current payer and fee basis just before either attempt.
      const checkVisit = async () => {
        const terms = await require('../services/businessMoney/visitTax').paymentTerms({
          sale, metadata, feeRateSubjectId, amount, paymentMethodId, payerId, guest,
        }, sale[acceptedVisit]);
        if (!terms) throw conflict('Visit terms changed before authorization');
      };
      if (visitAmounts) await checkVisit();
      const create = async (key) => {
        try {
          return key ? await stripe.paymentIntents.create(piParams, { idempotencyKey: key }) : await stripe.paymentIntents.create(piParams);
        } catch (err) {
          // The statement line is a nicety: Stripe refuses a suffix that makes the account's descriptor too long or
          // otherwise invalid, and a payment must never fail for it. Retried once without it, under its own key.
          if (!piParams.statement_descriptor_suffix || !/statement_descriptor/i.test(`${err?.param || ''} ${err?.message || ''}`)) throw err;
          logger.warn('PaymentIntent statement suffix refused; creating without it', { error: err.message });
          delete piParams.statement_descriptor_suffix;
          if (visitAmounts) await checkVisit();
          return key ? stripe.paymentIntents.create(piParams, { idempotencyKey: `${key}:nodesc` }) : stripe.paymentIntents.create(piParams);
        }
      };
      let paymentIntent;
      try {
        paymentIntent = await create(idempotencyKey);
      } catch (err) {
        const next = await this._customerAfter(err, customerId, payerId, { named: Boolean(paymentMethodId || offSession), guest });
        // A card that was named is never changed for another: the person chooses.
        if (paymentMethodId && refusedForCustomer(err) && (next || err.param === 'payment_method')) throw savedCardGone();
        if (!next || offSession) throw err;
        customerId = next;
        piParams.customer = next;
        paymentIntent = await create(idempotencyKey && `${idempotencyKey}:${next}`);
      }

      // Determine initial status based on Stripe response
      let initialStatus = PAYMENT_STATES.AUTHORIZE_PENDING;
      if (paymentIntent.status === 'requires_capture') {
        initialStatus = PAYMENT_STATES.AUTHORIZED;
      }

      const now = new Date().toISOString();
      const authorizedDeadline = initialStatus === PAYMENT_STATES.AUTHORIZED
        ? requireLiveAuthorization(await readGigAuthorizationDeadline(stripe, {
          stripe_payment_intent_id: paymentIntent.id, stripe_customer_id: customerId,
          amount_total: amount, currency: String(currency).toLowerCase(),
          payer_id: payerId, payee_id: payeeId, gig_id: gigId, metadata, is_guest: Boolean(guest),
        }, paymentIntent)) : null;

      {
        // Insert new Payment record
        const { data: payment, error: dbError } = await supabaseAdmin
          .from('Payment')
          .insert({
            payer_id: payerId || null,
            ...(guest ? { is_guest: true } : {}),
            payee_id: payeeId,
            gig_id: gigId,
            home_id: homeId || null,
            stripe_payment_intent_id: paymentIntent.id,
            stripe_customer_id: customerId,
            stripe_payment_method_id: paymentMethodId || null,
            amount_total: amount,
            currency: String(currency || 'usd').toUpperCase(),
            amount_subtotal: amount,
            amount_platform_fee: fees.platformFee,
            amount_to_payee: fees.amountToPayee,
            amount_processing_fee: fees.estimatedStripeFee,
            payment_status: initialStatus,
            payment_type: paymentType,
            is_escrowed: true,
            authorization_expires_at: authorizedDeadline?.expiresAt || null,
            stripe_charge_id: authorizedDeadline?.chargeId || null,
            payment_attempted_at: now,
            payment_succeeded_at: initialStatus === PAYMENT_STATES.AUTHORIZED ? now : null,
            description: description || null,
            // The guest's name, as the business sees who paid, and what counts their payments: kept here, never at Stripe.
            metadata: { ...rowMetadata, ...metadata, ...visitAmounts,
              ...(guest ? { guest_name: guest.name || null, guest_email_hash: guest.emailHash } : {}) },
            ...saleColumns,
          })
          .select()
          .single();

        if (dbError) {
          if (dbError.code === '23505' && paymentIntent.id) {
            const { data: existingPayment } = await supabaseAdmin
              .from('Payment')
              .select('*')
              .eq('stripe_payment_intent_id', paymentIntent.id)
              .single();

            if (existingPayment) {
              if (visitAmounts && (existingPayment.sold_type !== 'invoice' || existingPayment.sold_id !== sale.soldId
                || existingPayment.payer_id !== (payerId || null) || existingPayment.payee_id !== payeeId
                || existingPayment.stripe_customer_id !== customerId || existingPayment.amount_total !== amount
                || existingPayment.fee_pct !== saleColumns.fee_pct || existingPayment.fee_basis !== saleColumns.fee_basis
                || existingPayment.metadata?.crew_day_booking_id !== metadata.crew_day_booking_id
                || Object.entries(visitAmounts).some(([k, v]) => existingPayment.metadata[k] !== v))) {
                throw conflict('The original visit payment needs review');
              }
              return {
                success: true,
                clientSecret: paymentIntent.client_secret,
                paymentIntentId: paymentIntent.id,
                paymentId: existingPayment.id,
                payment: existingPayment,
                reused: true,
              };
            }
          }

          logger.error('Error saving payment record', { error: dbError.message });
          throw new Error(`Failed to save payment: ${dbError.message}`);
        }

        logger.info('PaymentIntent created (new payment)', {
          paymentIntentId: paymentIntent.id,
          paymentId: payment.id,
          status: initialStatus,
          amount,
          gigId,
        });

        return {
          success: true,
          clientSecret: paymentIntent.client_secret,
          paymentIntentId: paymentIntent.id,
          paymentId: payment.id,
          payment,
        };
      }

    } catch (err) {
      logger.error('Error creating PaymentIntent', { error: err.message, gigId });
      throw err;
    }
  }

  /**
   * The customer to ask once more with after a refused payment, or null. Also where the key was used with the customer before (a stop between its refusal and
   * here): Stripe refuses a key with another customer in it. Nothing can be held under it then, as a request that names no card never holds anything by itself.
   */
  async _customerAfter(err, customerId, userId, { named, guest = null }) {
    if (refusedForCustomer(err)) {
      const next = guest ? await this.replaceGoneGuestCustomer(customerId, guest) : await this.replaceGoneCustomer(customerId, userId);
      return next === customerId ? null : next;
    }
    if (named || err?.type !== 'StripeIdempotencyError' || err.code === 'idempotency_key_in_use') return null;
    return await this._replacedBy(customerId, Date.now() - KEYS_KNOWN_MS).catch(() => null) ? customerId : null;
  }

  /**
   * Capture a previously authorized PaymentIntent.
   * Called when the requester confirms completion.
   * Transitions to captured_hold and starts the cooling-off timer.
   */
  async capturePayment(paymentId, expectedTerms, { recordOnly = false } = {}) {
    let payment = await this._readPayment(paymentId);
    const isGig = payment.payment_type === 'gig_payment' && Boolean(payment.gig_id);
    if (expectedTerms || isGig) assertPaymentTerms(payment, expectedTerms || {
      gigId: payment.gig_id, payerId: payment.payer_id, payeeId: payment.payee_id, amount: payment.amount_total,
    });
    if (!['authorized', 'capture_pending', 'captured_hold'].includes(payment.payment_status)
      && !(payment.payment_status === 'canceled' && payment.gig_completion_original?.state === 'pending')) {
      throw conflict(`Cannot capture: payment is in ${payment.payment_status} state`);
    }
    // Always read the provider first, including retries after an unknown capture
    // response or failed local commit. A canceled PI can never prove capture.
    let intent = assertIntentBinding(payment, await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id, { expand: ['latest_charge'] }));
    if (isGig && payment.gig_completion_original?.state === 'pending' && intent.status === 'canceled') {
      // A fresh canceled intent plus zero captured charge releases the existing
      // approval. Unknown provider outcomes keep it pending for the same retry.
      if (intent.amount_received !== 0 || intent.amount_capturable !== 0) throw conflict('Canceled payment needs reconciliation');
      const chargeId = providerId(intent.latest_charge) || null;
      if (chargeId) {
        const charge = await stripe.charges.retrieve(chargeId);
        if (charge?.id !== chargeId || providerId(charge.payment_intent) !== intent.id
          || providerId(charge.customer) !== payment.stripe_customer_id || charge.amount !== payment.amount_total
          || charge.currency !== String(payment.currency).toLowerCase() || charge.captured !== false
          || charge.refunded !== false || charge.amount_refunded !== 0 || charge.disputed !== false) throw conflict('Canceled charge needs reconciliation');
      }
      const { data, error } = await supabaseAdmin.rpc('record_gig_completion_canceled', {
        p_payment_id: payment.id, p_intent_id: intent.id, p_customer_id: providerId(intent.customer),
        p_amount: intent.amount, p_currency: intent.currency, p_charge_id: chargeId,
        p_received: intent.amount_received, p_capturable: intent.amount_capturable,
      });
      if (error || data?.error || data?.payment?.gig_completion_original?.state !== 'canceled') {
        throw Object.assign(new Error('Canceled authorization awaits local confirmation. Please retry.'), { statusCode: 503 });
      }
      return { success: false, canceled: true };
    }
    if (intent.status !== 'succeeded') {
      if (recordOnly) throw Object.assign(new Error('Capture is awaiting provider confirmation'), { statusCode: 503 });
      if (payment.payment_status === PAYMENT_STATES.CAPTURED_HOLD) throw conflict('Local capture requires provider reconciliation');
      assertAuthorizedIntent(payment, intent);
      // Check again after the provider read, including a stalled attempt
      // recovered without the original checkout's beforeCapture callback.
      if ((payment.metadata?.crew_day_booking_id || (payment.metadata?.tax_collected_by && payment.metadata?.way_in === 'crew_day'))
        && !await require('../services/businessMoney/visitTax').mayCapturePayment(payment)) {
        throw conflict('Visit terms need review before capture');
      }
      // A card that Pantopus held by itself is charged by its buyer's own yes alone, whoever calls this (docs/product/deal-agent/13-spending-rules.md, section 8).
      // And so is every card held for something on the Marketplace. (One whose charge had begun before that was written down is only finished.)
      // A task's has a better proof than that note: its prepared approval, which the poster's yes, their silence once they had opened the booking, or support's decision writes (21-hiring-hold-contract.md, 7.4).
      if (isGig ? payment.metadata?.agent_attempt_id && payment.gig_completion_original?.state !== 'pending' : !payment.metadata?.buyer_confirmed_at && (payment.metadata?.agent_attempt_id || (payment.metadata?.type === 'listing_offer_checkout' && payment.payment_status === PAYMENT_STATES.AUTHORIZED))) throw conflict('Its buyer has not confirmed this');
      if (isGig) {
        const { data, error } = await supabaseAdmin.rpc('prepare_paid_gig_capture', { p_payment_id: payment.id });
        if (error || !data?.payment || data.error) throw conflict('Capture could not be prepared. Please retry.');
        payment = data.payment;
      } else {
        if ((payment.capture_attempts || 0) >= MAX_CAPTURE_ATTEMPTS) {
          throw Object.assign(new Error('Capture attempt limit reached'), { code: 'capture_attempts_exhausted' });
        }
        // A cancellation can reserve its refund while the provider read above
        // is in flight. Claim only the state we read; the existing refund
        // reservation rejects a hold release once a capture attempt is saved.
        const { data: prepared, error } = await supabaseAdmin.from('Payment')
          .update({ capture_attempts: (payment.capture_attempts || 0) + 1, payment_status: PAYMENT_STATES.CAPTURE_PENDING })
          .eq('id', payment.id).eq('payment_status', payment.payment_status)
          .eq('capture_attempts', payment.capture_attempts || 0).select('id').maybeSingle();
        if (error || !prepared) throw conflict('Payment changed before capture. Check its status and retry.');
      }
      try {
        intent = await stripe.paymentIntents.capture(payment.stripe_payment_intent_id, {}, {
          // A storefront order (Wave D) is charged once per order, however many times its accept is tried.
          idempotencyKey: payment.metadata?.type === 'catalog_order' && payment.metadata.order_id
            ? `order-capture:${payment.metadata.order_id}` : `gig-capture:${payment.id}:${payment.stripe_payment_intent_id}`,
        });
      } catch (error) {
        // Even a network error can follow a successful provider capture. Only
        // exact retrieved success proves it; all other states remain retryable.
        const recovered = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id, { expand: ['latest_charge'] });
        if (recovered?.status !== 'succeeded') throw error;
        intent = recovered;
      }
    }
    assertCapturedIntent(payment, intent);
    let disputed = false;
    if (isGig && payment.gig_completion_original) {
      const chargeId = providerId(intent.latest_charge);
      const charge = await stripe.charges.retrieve(chargeId);
      assertCapturedIntent(payment, { ...intent, latest_charge: charge });
      if (charge?.id !== chargeId || providerId(charge.customer) !== payment.stripe_customer_id
        || charge.currency !== String(payment.currency).toLowerCase() || charge.refunded !== false
        || charge.amount_refunded !== 0 || typeof charge.disputed !== 'boolean') throw conflict('Captured charge needs reconciliation');
      // A charge can be disputed before its exact capture is recorded. Record
      // that capture, then apply the same hold as charge.dispute.created.
      disputed = charge.disputed;
    }
    const chargeId = providerId(intent.latest_charge);
    if (isGig) {
      const { data, error } = await supabaseAdmin.rpc('record_paid_gig_capture', {
        p_payment_id: payment.id, p_intent_id: intent.id, p_charge_id: chargeId,
        p_amount: intent.amount_received, p_customer_id: providerId(intent.customer), p_currency: intent.currency,
      });
      if (error || data?.error || !data?.payment?.captured_at || data.payment.payment_status !== PAYMENT_STATES.CAPTURED_HOLD) {
        throw Object.assign(new Error('Capture is awaiting local confirmation. Please retry.'), { statusCode: 503 });
      }
      if (payment.gig_completion_original && !data.confirmation?.gig?.owner_confirmed_at) {
        throw Object.assign(new Error('Capture is awaiting original completion confirmation. Please retry.'), { statusCode: 503 });
      }
      if (disputed) {
        try {
          await transitionPaymentStatus(payment.id, PAYMENT_STATES.DISPUTED);
        } catch (freezeError) {
          // The dispute event may have frozen it first. Otherwise that event
          // still freezes this captured payment during its cooling-off hold.
          const { data: current } = await supabaseAdmin.from('Payment').select('payment_status').eq('id', payment.id).maybeSingle();
          if (current?.payment_status !== PAYMENT_STATES.DISPUTED) {
            logger.error('Disputed capture could not be frozen', { paymentId: payment.id, error: freezeError.message });
          }
        }
      }
      return { success: true, alreadyCaptured: Boolean(data.reused), chargeId, confirmation: data.confirmation, disputed };
    }
    if (payment.payment_status !== PAYMENT_STATES.CAPTURED_HOLD) {
      const now = new Date();
      // Only a payment that still waits for its charge becomes "paid, waiting". A capture that comes second may find that the first
      // one was recorded, and that the card's bank disputes it since: it changes nothing, and the dispute keeps the payment.
      const { data: recorded, error } = await supabaseAdmin.from('Payment').update({
        payment_status: PAYMENT_STATES.CAPTURED_HOLD, updated_at: now.toISOString(),
        captured_at: now.toISOString(), cooling_off_ends_at: new Date(now.getTime() + COOLING_OFF_MS).toISOString(),
        stripe_charge_id: chargeId, payment_succeeded_at: now.toISOString(),
      }).eq('id', payment.id).in('payment_status', [PAYMENT_STATES.AUTHORIZED, PAYMENT_STATES.CAPTURE_PENDING]).select('id').maybeSingle();
      if (error) throw Object.assign(new Error('Capture is awaiting local confirmation. Please retry.'), { statusCode: 503 });
      if (!recorded) {
        const standing = await this._readPayment(payment.id);
        if (!standing.captured_at) throw conflict(`Captured charge needs reconciliation: payment is in ${standing.payment_status} state`);
        return { success: true, alreadyCaptured: true, chargeId };
      }
      logger.info('Payment status transitioned', { paymentId: payment.id, from: payment.payment_status, to: PAYMENT_STATES.CAPTURED_HOLD });
    }
    return { success: true, chargeId };
  }

  /**
   * A capture someone began and did not finish: the payment is 'capture_pending' because the capture call failed, or
   * the process stopped between Stripe's capture and saving it. Nothing else moves such a payment on, so without this
   * it stays there for good (never a task's payment: its own capture path and retry job keep it). Stripe says what
   * happened:
   *   - captured: it is recorded now (capturePayment reads Stripe first and records what it finds);
   *   - the hold is still there and the payment has stood untouched for `takeoverAfterMs`: it is captured again, under
   *     the same Stripe key, so two attempts are one capture. `beforeCapture`, when given, runs first; when it answers
   *     false the hold is left as it is. With `release` (what it pays for was called off) the hold is let go instead;
   *   - the hold is gone (cancelled, or lapsed after seven days): the payment is marked cancelled, so what it was for
   *     can be paid again.
   * Answers the payment's status now. Throws when Stripe or the database can't be read, or a capture failed again.
   */
  async resumeStalledCapture(paymentId, { takeoverAfterMs = 2 * 60 * 1000, beforeCapture = null, release = false } = {}) {
    const payment = await this._readPayment(paymentId);
    if (payment.payment_status !== PAYMENT_STATES.CAPTURE_PENDING || payment.gig_id || !payment.stripe_payment_intent_id) {
      return payment.payment_status;
    }
    const intent = assertIntentBinding(payment, await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id));
    // Another caller may finish the same step first; then where the payment stands now is the answer.
    const unlessMovedOn = async (step) => {
      try {
        await step();
      } catch (err) {
        if ((await this._readPayment(paymentId)).payment_status === PAYMENT_STATES.CAPTURE_PENDING) throw err;
      }
    };
    if (intent.status === 'succeeded') {
      // A conflicting second reading must never turn reconciliation into a fresh charge.
      await unlessMovedOn(() => this.capturePayment(paymentId, undefined, { recordOnly: true }));
    } else if (intent.status === 'canceled') {
      await unlessMovedOn(() => transitionPaymentStatus(paymentId, PAYMENT_STATES.CANCELED));
    } else if (intent.status === 'requires_capture') {
      const quietForMs = Date.now() - Date.parse(payment.updated_at);
      if (!(quietForMs >= takeoverAfterMs)) return payment.payment_status;
      if (release) {
        // A capture that lands first makes this fail, and the next call records it.
        logger.warn('Stalled capture let go', { paymentId });
        await stripe.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `gig-cancel:${payment.id}:${intent.id}` });
        await unlessMovedOn(() => transitionPaymentStatus(paymentId, PAYMENT_STATES.CANCELED));
        return (await this._readPayment(paymentId)).payment_status;
      }
      if (beforeCapture && (await beforeCapture()) === false) return payment.payment_status;
      logger.warn('Capture taken up again', { paymentId, captureAttempts: payment.capture_attempts || 0 });
      await unlessMovedOn(() => this.capturePayment(paymentId));
    }
    return (await this._readPayment(paymentId)).payment_status;
  }

  /**
   * Create an explicit transfer to the provider's Connect account.
   * Currently disabled; active settlement credits the Pantopus wallet.
   */
  async createTransfer(_paymentId) {
    // Active gig settlement uses the fenced wallet transaction. The historical
    // unused Connect helper issued an external transfer before reserving local
    // state, which could race a refund. Keep it closed until it has its own
    // durable transfer operation and exact unknown-response reconciliation.
    throw conflict('Direct Connect transfers require a durable settlement workflow.');
  }

  bookingCheckoutTerms(booking) {
    return bookingCheckoutTerms(booking);
  }

  // Call by name so an older service cannot silently ignore a new guard option.
  cancelRefusedBooking(paymentId, expectedRefusedBooking) {
    return this.cancelAuthorization(paymentId, { askStripe: true, expectedRefusedBooking });
  }

  /**
   * Cancel a PaymentIntent authorization (release the hold).
   * Used when a gig is cancelled before capture.
   * @param {{ askStripe?: boolean, expectedUnpaidBooking?: {
   *   bookingId: string, paymentIntentId: string, payerId: string, redemptionId: string, reservedUntil: string
   * }, expectedRefusedBooking?: { bookingId: string, paymentIntentId: string, attempt: string, refused: string } }} [options]
   * An unpaid booking always requires provider confirmation, even after a local cancellation.
   * `neverPaid: true`: only a checkout that its payer left (gigPaymentAcceptance.endLeft). Once Stripe says that it was paid, or is being, it is refused.
   * `newAnswer: true`: a clock asks, again and again. Without it Stripe answers a refusal with the same refusal for a day.
   */
  async cancelAuthorization(paymentId, options = {}) {
    const { askStripe = false, expectedUnpaidBooking } = options;
    const taskOnly = Object.hasOwn(options, 'expectedTaskAttempt');
    const refused = Object.hasOwn(options, 'expectedRefusedBooking');
    const linked = Object.hasOwn(options, 'expectedUnpaidBooking');
    const unpaidOnly = linked || refused;
    const checkBooking = refused ? checkRefusedBooking : checkUnpaidBooking;
    const checkIntent = refused ? checkRefusedIntent : checkUnpaidIntent;
    const expected = refused ? options.expectedRefusedBooking : expectedUnpaidBooking;
    try {
      const { data: payment } = await supabaseAdmin
        .from('Payment')
        .select('*')
        .eq('id', paymentId)
        .single();

      if (!payment) throw new Error('Payment not found');

      const cancellableStates = [
        PAYMENT_STATES.AUTHORIZED,
        PAYMENT_STATES.AUTHORIZE_PENDING,
        PAYMENT_STATES.AUTHORIZATION_FAILED,
        PAYMENT_STATES.SETUP_PENDING,
        PAYMENT_STATES.READY_TO_AUTHORIZE,
      ];

      if ((refused && linked) || (!refused && Object.hasOwn(payment.metadata || {}, 'booking_link_refused'))) {
        throw conflict('Explicit booking refusal required');
      }
      if (unpaidOnly) {
        if (askStripe !== true) throw conflict('Provider confirmation required');
        await checkBooking(payment, expected);
      }
      if (taskOnly && (!options.expectedTaskAttempt || !payment.stripe_payment_intent_id || unpaidOnly || !askStripe)) {
        throw conflict('Original Task hold required');
      }
      const cancelledHere = payment.payment_status === PAYMENT_STATES.CANCELED;
      if (cancelledHere && !askStripe) return { success: true, reused: true };
      if (!cancelledHere && !cancellableStates.includes(payment.payment_status)) {
        throw new Error(`Cannot cancel authorization: payment is in ${payment.payment_status} state`);
      }

      // Unknown cancellation outcomes retain the durable pending operation.
      // Never label a captured or still-authorized provider intent canceled.
      if (payment.stripe_payment_intent_id) {
        let intent = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id);
        assertIntentBinding(payment, intent);
        if (unpaidOnly) checkIntent(payment, intent);
        if (options.neverPaid && !NEVER_PAID.has(intent.status)) throw conflict('This payment was made meanwhile');
        if (unpaidOnly && intent.status !== 'canceled') {
          // The lookup can outlive a booking confirmation or replacement card.
          const { data: current, error } = await matchPaymentSnapshot(supabaseAdmin.from('Payment').select('*'), payment).maybeSingle();
          if (error || !current) throw conflict('Booking payment changed');
          await checkBooking(current, expected);
          // The card may have been authorized while we were checking the booking.
          intent = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id);
          assertIntentBinding(current, intent);
          checkIntent(current, intent);
        }
        if (taskOnly) {
          // Recheck the booking and any transfer to a manual renewal after the provider read.
          await require('../services/deals/spend/taskWatchman').assertUnbooked(options.expectedTaskAttempt, payment, intent);
        }
        if (intent.status !== 'canceled') {
          try {
            intent = await stripe.paymentIntents.cancel(intent.id, {}, ...(options.newAnswer ? [] : [{ idempotencyKey: `gig-cancel:${payment.id}:${intent.id}` }]));
          } catch (error) {
            intent = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id);
            if (intent.status !== 'canceled') throw error;
          }
        }
        assertIntentBinding(payment, intent);
        if (unpaidOnly) checkIntent(payment, intent);
        if (intent.status !== 'canceled') throw conflict('Provider cancellation has not been confirmed');
        if (taskOnly) await require('../services/deals/spend/taskWatchman').assertUnbooked(options.expectedTaskAttempt, payment, intent);
      } else if (payment.stripe_setup_intent_id) {
        let intent = await stripe.setupIntents.retrieve(payment.stripe_setup_intent_id);
        if (providerId(intent.customer) !== payment.stripe_customer_id) throw conflict();
        if (intent.status !== 'canceled') intent = await stripe.setupIntents.cancel(intent.id);
        if (intent.status !== 'canceled') throw conflict('Provider cancellation has not been confirmed');
      } else {
        throw conflict('Payment has no provider cancellation proof');
      }

      if (cancelledHere) return { success: true, reused: true };
      if (unpaidOnly || taskOnly) {
        await transitionPaymentStatus(paymentId, PAYMENT_STATES.CANCELED, {}, payment);
      } else {
        await transitionPaymentStatus(paymentId, PAYMENT_STATES.CANCELED);
      }

      logger.info('Authorization canceled', { paymentId });
      return { success: true };

    } catch (err) {
      // An interrupted lookup, cancellation or local write proves neither
      // success nor failure. Leave the booking and coupon for reconciliation.
      if (unpaidOnly) {
        if (err?.code === 'payment_proof_required' && err.statusCode === 409) throw err;
        logger.error('Booking cancellation not confirmed', { paymentId });
        throw Object.assign(new Error('We couldn’t confirm cancellation. Check the booking before trying again.'), {
          statusCode: 503, code: 'BOOKING_CANCELLATION_UNCONFIRMED',
        });
      }
      logger.error('Error canceling authorization', { error: err.message, paymentId });
      throw err;
    }
  }

  /**
   * Smart refund that handles three scenarios based on payment state:
   * 1. Before capture (authorized) → cancel PI (release hold)
   * 2. After capture, before transfer → normal Stripe refund
   * 3. After transfer → refund customer + transfer reversal
   *
   * @param {string} paymentId
   * @param {number|null} amount - Refund amount in cents (null = full refund)
   * @param {string} reason - Refund reason
   * @param {string} initiatedBy - UUID of who initiated
   */
  async createSmartRefund(paymentId, amount, reason, initiatedBy, options = {}) {
    // Existing internal cancellation callers retain policy authority. HTTP
    // routes explicitly use payer/admin modes in the dedicated service.
    const normalized = ['duplicate', 'fraudulent', 'requested_by_customer', 'work_not_completed', 'other'].includes(reason) ? reason : 'other';
    return require('../services/paymentRefundService').create({
      paymentId, amount: amount ?? null, reason: normalized, actorId: initiatedBy,
      actorMode: options.actorMode || 'policy', requestId: options.requestId,
      description: options.description || (normalized !== reason ? reason : null),
    });
  }

  /**
   * Create a tip payment (separate PaymentIntent, auto-capture).
   * Tips are charged immediately and transferred after a short delay.
   *
   * Tips go 100% to the worker — no Pantopus platform fee is deducted.
   * Pantopus also absorbs the Stripe processing fee on tips, so the worker's
   * wallet receives the full tip amount.
   */
  async _tipRpc(name, args) {
    const { data, error } = await supabaseAdmin.rpc(name, args);
    if (error || !data) throw Object.assign(new Error('Tip progress could not be saved. Keep the same request and check again.'),
      { code: 'TIP_RECEIPT_UNKNOWN', statusCode: 503 });
    if (data.error) {
      const failure = Object.assign(new Error('The original tip needs to be checked before continuing.'),
        { code: data.error.startsWith('TIP_') ? data.error : `TIP_${data.error}`, statusCode: data.error === 'FORBIDDEN' ? 403 : data.error === 'NOT_FOUND' ? 404 : 409 });
      if (data.error === 'TIP_ACTIVE') Object.assign(failure, { code: 'TIP_ACTIVE', activeRequestId: data.requestId || null });
      // Internal-only snapshot from the payer-authorized SQL read. It is never
      // included in an HTTP error or treated as a confirmed payment outcome.
      if (data.error === 'LEGACY_REVIEW') failure.legacyPayment = data.payment;
      throw failure;
    }
    return data;
  }

  async previewTip({ gigId, payerId }) {
    return this._tipRpc('preview_gig_tip', { p_gig_id: gigId, p_actor_id: payerId });
  }

  async readTipRequest({ requestId, payerId }) {
    return projectTipOriginal(await this._readTipData({ p_request_id: requestId, p_actor_id: payerId }));
  }

  async _readTipData(args) {
    try { return await this._tipRpc('read_gig_tip_original', args); }
    catch (error) {
      const payment = error.legacyPayment;
      if (error.code !== 'TIP_LEGACY_REVIEW' || payment?.id !== args.p_request_id
          || payment.payer_id !== args.p_actor_id || payment.payment_type !== 'tip') throw error;
      // A local historical read is only a candidate, never a capture/cancel
      // receipt. Unknown confirmation and original method stay unknown.
      return { payment, original: { version: 1, source: 'legacy', state: 'needs_review',
        terms: { gigId: payment.gig_id, payerId: payment.payer_id, payeeId: payment.payee_id, ownerConfirmedAt: null },
        payment_method_id: null, stripe_account_id: null, livemode: expectedTipLiveMode() } };
    }
  }

  async createTipPayment({ requestId, payerId, gigId, amount, paymentMethodId = null, sessionScope, expectedTerms, mode = 'resume' }) {
    if (!requestId || !expectedTerms || !/^[a-f0-9]{64}$/.test(sessionScope || '') || !['resume', 'check', 'cancel'].includes(mode)) {
      throw Object.assign(new Error('Refresh the tip preview before continuing.'), { code: 'TIP_TERMS_REQUIRED', statusCode: 409 });
    }
    const args = { p_request_id: requestId, p_actor_id: payerId };
    const live = expectedTipLiveMode();
    // A check cannot reserve a replacement. Explicit cancellation may reserve
    // the same UUID locally, so a late first submission sees its canceled receipt.
    if (expectedTerms.ownerConfirmedAt === null && mode === 'resume') {
      throw Object.assign(new Error('An earlier tip can only be checked or canceled.'), { code: 'TIP_LEGACY_CHECK_ONLY', statusCode: 409 });
    }
    let data = mode !== 'check' && expectedTerms.ownerConfirmedAt !== null
      ? await this._tipRpc('reserve_gig_tip_original', { ...args, p_gig_id: gigId, p_amount: amount,
        p_payment_method_id: paymentMethodId, p_expected: expectedTerms, p_session_scope: sessionScope, p_livemode: live })
      : await this._readTipData(args);
    const sameCommand = candidate => {
      const original = originalTipRequest(candidate);
      if (original.id !== requestId || original.gig_id !== gigId || original.payer_id !== payerId || original.amount_cents !== amount
          || original.livemode !== live || candidate.original.payment_method_id !== paymentMethodId
          || !isDeepStrictEqual(candidate.original.terms, expectedTerms)) {
        throw Object.assign(new Error('Keep the original tip amount, worker and request.'), { code: 'TIP_REQUEST_CONFLICT', statusCode: 409 });
      }
      return original;
    };
    sameCommand(data);
    const legacy = data.original.source === 'legacy';
    if (legacy && mode === 'resume') {
      throw Object.assign(new Error('An earlier tip can only be checked or canceled.'), { code: 'TIP_LEGACY_CHECK_ONLY', statusCode: 409 });
    }
    if (legacy && !data.payment.metadata?.gig_tip_original_v1) {
      try {
        const current = await readTipProof(stripe, data.payment, sameCommand(data), live);
        data = await this._tipRpc('register_legacy_gig_tip', { ...args, p_session_scope: sessionScope,
          p_livemode: live, p_expected_payment: data.payment, p_proof: current.proof });
        sameCommand(data);
      } catch (_) {
        // Lost adoption acknowledgement may have committed. Read only this
        // payment again; missing/mismatched evidence never frees its tip slot.
        const saved = await this._readTipData(args);
        sameCommand(saved);
        return { ...projectTipOriginal(saved), canRetry: false };
      }
    }
    if (['succeeded', 'canceled'].includes(data.original.state)) {
      if (mode === 'check' && data.payment.stripe_payment_intent_id) {
        const current = await readTipProof(stripe, data.payment, sameCommand(data), live);
        if (current.intent.status !== data.original.state) throw Object.assign(new Error('The saved tip outcome needs verification.'),
          { code: 'TIP_PROVIDER_REVIEW', statusCode: 409 });
      }
      return projectTipOriginal(data);
    }
    try { data = await this._tipRpc('claim_gig_tip_original', args); }
    catch (error) {
      if (error.code === 'TIP_BUSY') return { ...projectTipOriginal(data), canRetry: false };
      throw error;
    }
    sameCommand(data);
    if (['succeeded', 'canceled'].includes(data.original.state)) return projectTipOriginal(data);
    const leaseId = data.original.lease_id;
    const leased = { ...args, p_lease_id: leaseId };
    let checkoutProof = null;
    try {
      if (!legacy && mode === 'cancel' && !data.original.provider_started_at && !data.payment.stripe_payment_intent_id) {
        data = await this._tipRpc('cancel_unstarted_gig_tip', leased);
        return projectTipOriginal(data);
      }
      let intentId = data.payment.stripe_payment_intent_id || null;
      if (!legacy && !intentId && data.original.provider_started_at) intentId = await discoverOriginalTip(stripe, data);
      if (!legacy && !intentId && mode === 'resume') {
        // Reuse the existing durable customer CAS. No PaymentIntent exists
        // before Payment reservation and provider preparation commit.
        let customer = data.payment.stripe_customer_id || await this.getOrCreateCustomer(payerId);
        try { await verifyTipCustomer(stripe, payerId, customer, live); }
        catch (error) {
          // Stripe has deleted the customer and was never asked for this tip: it goes on with the new one. One with a named saved card ends, as that card is gone.
          const next = error.code === 'TIP_PROVIDER_REVIEW' && !data.original.provider_started_at ? await this.replaceGoneCustomer(customer, payerId) : null;
          if (!next || next === customer) throw error;
          if (paymentMethodId) {
            data = await this._tipRpc('cancel_unstarted_gig_tip', leased);
            return projectTipOriginal(data);
          }
          customer = next;
          await verifyTipCustomer(stripe, payerId, customer, live);
        }
        if (paymentMethodId) {
          const method = await stripe.paymentMethods.retrieve(paymentMethodId);
          if (method?.id !== paymentMethodId || providerId(method.customer) !== customer || method.livemode !== live) {
            throw Object.assign(new Error('The original saved method needs verification.'), { code: 'TIP_PROVIDER_REVIEW', statusCode: 409 });
          }
        }
        data = await this._tipRpc('prepare_gig_tip_provider', { ...leased, p_customer_id: customer });
        sameCommand(data);
        const params = tipProviderParams(data);
        const elapsed = Date.now() - Date.parse(data.original.provider_started_at);
        if (!Number.isFinite(elapsed) || elapsed < -60000 || elapsed >= 23 * 60 * 60 * 1000) {
          throw Object.assign(new Error('The original provider outcome needs recovery.'), { code: 'TIP_PROVIDER_OUTCOME_UNKNOWN', statusCode: 409 });
        }
        try {
          const created = await stripe.paymentIntents.create(params, { idempotencyKey: `gig-tip:${requestId}` });
          intentId = providerId(created);
        } catch (error) {
          // Card/SCA errors may name an existing intent. Its current state is
          // still independently retrieved and verified before binding it.
          intentId = providerId(error.payment_intent) || providerId(error.raw?.payment_intent)
            || await discoverOriginalTip(stripe, data);
          if (!intentId) throw error;
        }
      }
      if (!intentId) return projectTipOriginal(data);
      const readCurrent = () => readTipProof(stripe, data.payment, { ...sameCommand(data), intent_id: intentId }, live);
      checkoutProof = await readCurrent();
      data = await this._tipRpc('record_gig_tip_original', { ...leased, p_proof: checkoutProof.proof });
      sameCommand(data);
      if (mode === 'cancel' && !['succeeded', 'canceled'].includes(data.original.state)) {
        try {
          await stripe.paymentIntents.cancel(intentId, { cancellation_reason: 'requested_by_customer' },
            { idempotencyKey: `gig-tip-cancel:${requestId}:${intentId}` });
        } catch (_) { /* Read-only recovery decides whether cancellation actually happened. */ }
        checkoutProof = await readCurrent();
        data = await this._tipRpc('record_gig_tip_original', { ...leased, p_proof: checkoutProof.proof });
      }
      const result = projectTipOriginal(data);
      // Capture commits its existing Notification and retry state atomically.
      // The scheduled payment relay delivers it even if this response is lost.
      if (!legacy && mode !== 'cancel' && !['succeeded', 'canceled'].includes(result.status)
          && ['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(checkoutProof.intent.status)) {
        const secret = checkoutProof.intent.client_secret;
        if (typeof secret === 'string' && secret.startsWith(`${intentId}_secret_`)) {
          let ephemeralKey = null;
          try { ephemeralKey = (await this.createEphemeralKey(data.payment.stripe_customer_id)).secret; } catch (_) { /* Retry checkout on the same intent. */ }
          result.checkout = { paymentIntentId: intentId, clientSecret: secret, customer: data.payment.stripe_customer_id,
            ephemeralKey, publishableKey: process.env.STRIPE_PUBLISHABLE_KEY || null };
        }
      }
      return result;
    } catch (error) {
      // A failed provider call or lost database acknowledgement keeps the same
      // original. A fresh durable terminal receipt can recover a lost reply.
      const saved = await this._tipRpc('read_gig_tip_original', args);
      sameCommand(saved);
      const result = projectTipOriginal(saved);
      if (['succeeded', 'canceled'].includes(result.status)) return result;
      if (['TIP_PROVIDER_REVIEW', 'TIP_PROVIDER_OUTCOME_UNKNOWN', 'TIP_CUSTOMER_CHANGED', 'TIP_TERMS_CHANGED', 'TIP_PAYMENT_CHANGED', 'TIP_INVALID_PROOF'].includes(error.code)) {
        return { ...result, status: 'needs_review', canRetry: false };
      }
      return { ...result, canRetry: !legacy && error.code !== 'TIP_LEASE_LOST' };
    } finally {
      // Lease release cannot erase provider start, original identity or a
      // terminal receipt, including when another worker already recovered it.
      try { await this._tipRpc('release_gig_tip_original', leased); } catch (_) { /* Lease expires; keep original for recovery. */ }
    }
  }

  // ============ LEGACY METHODS (kept for backward compatibility) ============

  /**
   * @deprecated Use createPaymentIntentForGig instead.
   * Legacy createPaymentIntent using destination charges.
   */
  async createPaymentIntent(paymentData) {
    logger.warn('Deprecated: createPaymentIntent called. Use createPaymentIntentForGig instead.');
    return this.createPaymentIntentForGig({
      payerId: paymentData.payerId,
      payeeId: paymentData.payeeId,
      amount: paymentData.amount,
      gigId: paymentData.gigId,
      metadata: paymentData.metadata,
    });
  }

  /**
   * @deprecated Use createSmartRefund instead.
   */
  async createRefund(paymentId, amount, reason, initiatedBy) {
    return this.createSmartRefund(paymentId, amount, reason, initiatedBy);
  }

  // ============ PAYMENT METHODS ============

  /**
   * Sync the payment method from a Payment record to the local PaymentMethod table.
   * Reads the Stripe PaymentIntent to get the attached payment_method, fetches its
   * details, and upserts into the local table. Safe to call multiple times (idempotent).
   */
  async syncPaymentMethodToLocal(paymentId, userId) {
    const { data: payment, error } = await supabaseAdmin.from('Payment')
      .select('stripe_payment_intent_id, payer_id').eq('id', paymentId).single();
    if (error) throw new Error('Could not load payment');
    if (!payment?.stripe_payment_intent_id || payment.payer_id !== userId) return;
    const intent = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id);
    const methodId = this._stripeId(intent.payment_method);
    const customerId = this._stripeId(intent.customer);
    if (!methodId || !customerId) return;
    // Current provider state and the shared transaction fence delayed checkout
    // reconciliation after a removal; an expanded historical PI is not proof.
    const method = await stripe.paymentMethods.retrieve(methodId);
    return this._savePaymentMethod(userId, customerId, methodId, async () => method);
  }

  /**
   * Attach payment method to customer
   */
  async attachPaymentMethod(userId, paymentMethodId) {
    return this.withCustomer(userId, (customerId) => this._attachTo(customerId, userId, paymentMethodId));
  }

  async _attachTo(customerId, userId, paymentMethodId) {
    // A DB failure after attachment is retried without another attachment. A
    // method attached to a different customer can never be claimed by this API.
    const current = await stripe.paymentMethods.retrieve(paymentMethodId);
    const attachedCustomer = this._stripeId(current?.customer);
    if (attachedCustomer && attachedCustomer !== customerId) {
      throw this._addCardError(404, 'Payment method not found');
    }
    return this._savePaymentMethod(userId, customerId, paymentMethodId, () =>
      attachedCustomer ? current : stripe.paymentMethods.attach(paymentMethodId, { customer: customerId }));
  }

  // Shared durable save. PostgreSQL owns default selection and removal fences;
  // retries never write a stale snapshot into Stripe's invoice preferences.
  async _savePaymentMethod(userId, customerId, paymentMethodId, loadAttachedMethod) {
    const paymentMethod = await loadAttachedMethod();
    if (!paymentMethod || paymentMethod.id !== paymentMethodId ||
        this._stripeId(paymentMethod.customer) !== customerId ||
        !['card', 'us_bank_account'].includes(paymentMethod.type) ||
        !paymentMethod[paymentMethod.type]) {
      throw this._addCardError(404, 'Payment method not found');
    }
    const details = { payment_method_type: paymentMethod.type };
    if (paymentMethod.type === 'card') {
      details.card_brand = paymentMethod.card.brand;
      details.card_last4 = paymentMethod.card.last4;
      details.card_exp_month = paymentMethod.card.exp_month;
      details.card_exp_year = paymentMethod.card.exp_year;
      details.card_funding = paymentMethod.card.funding;
    } else {
      details.bank_name = paymentMethod.us_bank_account.bank_name;
      details.bank_last4 = paymentMethod.us_bank_account.last4;
      details.bank_account_type = paymentMethod.us_bank_account.account_type;
    }
    const result = await this._paymentMethodRpc('save_payment_method', {
      p_user_id: userId, p_customer_id: customerId, p_method_id: paymentMethodId, p_details: details,
    });
    const saved = result.payment_method;
    if (!saved?.id || saved.user_id !== userId || saved.stripe_customer_id !== customerId ||
        saved.stripe_payment_method_id !== paymentMethodId) {
      throw new Error('Could not confirm saved payment method');
    }
    return { success: true, paymentMethod: saved };
  }

  async _paymentMethodRpc(name, args) {
    const { data, error } = await supabaseAdmin.rpc(name, args);
    if (error || !data) throw new Error('Could not save payment method changes. Please retry.');
    if (data.error === 'NOT_FOUND' || data.error === 'REMOVED') {
      throw this._addCardError(404, 'Payment method not found');
    }
    if (data.error) throw new Error('Could not save payment method changes. Please retry.');
    return data;
  }

  _stripeId(value) {
    return typeof value === 'string' ? value : value?.id;
  }

  _addCardError(statusCode, message) {
    return Object.assign(new Error(message), { statusCode, isAddCardError: true });
  }

  // Preparation resume and post-sheet confirmation must share proof ownership.
  // A missing saved identifier never falls back to making a new setup/customer.
  async _getOwnedMobileCardSetup(userId, setupIntentId) {
    if (!/^seti_[A-Za-z0-9]+$/.test(setupIntentId || '')) {
      throw this._addCardError(404, 'Card setup not found');
    }
    const { data: user, error } = await supabaseAdmin.from('User')
      .select('id, stripe_customer_id').eq('id', userId).maybeSingle();
    if (error) throw new Error('Could not load card setup owner');
    if (!user?.stripe_customer_id) throw this._addCardError(404, 'Card setup not found');

    let setup;
    try {
      setup = await stripe.setupIntents.retrieve(setupIntentId);
    } catch (err) {
      if (err.code === 'resource_missing') throw this._addCardError(404, 'Card setup not found');
      throw err;
    }
    if (setup?.id !== setupIntentId || this._stripeId(setup.customer) !== user.stripe_customer_id ||
        setup.metadata?.source !== 'mobile_add_card' || setup.metadata?.user_id !== userId) {
      throw this._addCardError(404, 'Card setup not found');
    }
    if (setup.status === 'canceled') throw this._addCardError(404, 'Card setup is no longer available');
    return { setup, customerId: user.stripe_customer_id };
  }

  /** Verify the provider's owned completed setup before saving its attached card.
   * This path never creates a customer, confirms a setup, charges, or reattaches.
   */
  async confirmAddCardSetup(userId, setupIntentId) {
    const { setup, customerId } = await this._getOwnedMobileCardSetup(userId, setupIntentId);
    if (setup.status !== 'succeeded') {
      throw this._addCardError(409, 'Card setup has not completed. Please try again.');
    }
    const methodId = this._stripeId(setup.payment_method);
    if (!methodId) throw this._addCardError(409, 'Card setup has not completed. Please try again.');
    let method;
    try {
      method = await stripe.paymentMethods.retrieve(methodId);
    } catch (err) {
      if (err.code === 'resource_missing') throw this._addCardError(404, 'Saved card is no longer available');
      throw err;
    }
    // A stale setup must not re-add a card the user has since removed.
    if (method?.id !== methodId || this._stripeId(method.customer) !== customerId ||
        method.type !== 'card' || !method.card) {
      throw this._addCardError(404, 'Saved card is no longer available');
    }
    return this._savePaymentMethod(userId, customerId, methodId, async () => method);
  }

  /** Attachment events may race the post-sheet request or arrive after removal.
   * Read current provider ownership and share the same retryable durable save.
   */
  async reconcileAttachedPaymentMethod(eventMethod) {
    const customerId = this._stripeId(eventMethod.customer);
    if (!customerId) return;
    const { data: user, error } = await supabaseAdmin.from('User')
      .select('id').eq('stripe_customer_id', customerId).maybeSingle();
    if (error) throw new Error('Could not load payment method owner');
    if (!user) return; // This Stripe customer does not belong to the application.
    let method;
    try {
      method = await stripe.paymentMethods.retrieve(eventMethod.id);
    } catch (err) {
      if (err.code === 'resource_missing') return;
      throw err;
    }
    if (method?.id !== eventMethod.id || this._stripeId(method.customer) !== customerId) return;
    try {
      return await this._savePaymentMethod(user.id, customerId, method.id, async () => method);
    } catch (err) {
      if (err.isAddCardError && err.statusCode === 404) return;
      throw err;
    }
  }

  /** Select the app's preferred saved card. Explicit checkout choices and
   * already-authorized payment methods remain authoritative. */
  async setDefaultPaymentMethod(userId, paymentMethodId) {
    const result = await this._paymentMethodRpc('set_default_payment_method', {
      p_user_id: userId, p_method_id: paymentMethodId,
    });
    if (result.payment_method?.id !== paymentMethodId || result.payment_method.user_id !== userId) {
      throw new Error('Could not confirm default payment method');
    }
    return { success: true };
  }

  async _currentPaymentMethod(paymentMethodId) {
    try {
      return await stripe.paymentMethods.retrieve(paymentMethodId);
    } catch (err) {
      if (err.code === 'resource_missing') return null;
      throw err;
    }
  }

  async _completePaymentMethodRemoval(paymentMethodId) {
    const result = await this._paymentMethodRpc('complete_payment_method_removal', { p_method_id: paymentMethodId });
    if (result.completed !== true) throw new Error('Could not confirm payment method removal');
    return { success: true };
  }

  /** Admit a permanent removal fence before the external detach. Unknown
   * provider responses and DB failures can retry the original owned method ID. */
  async deletePaymentMethod(userId, paymentMethodId) {
    const result = await this._paymentMethodRpc('begin_payment_method_removal', {
      p_user_id: userId, p_method_id: paymentMethodId,
    });
    const removal = result.removal;
    if (removal?.user_id !== userId || removal.method_id !== paymentMethodId || !removal.stripe_payment_method_id) {
      throw new Error('Could not confirm payment method removal');
    }
    if (removal.completed_at) return { success: true };
    const methodId = removal.stripe_payment_method_id;
    const current = await this._currentPaymentMethod(methodId);
    if (current && current.id !== methodId) throw new Error('Could not confirm payment method removal');
    const customer = this._stripeId(current?.customer);
    if (customer && customer !== removal.stripe_customer_id) {
      throw this._addCardError(404, 'Payment method not found');
    }
    if (customer) {
      try {
        const detached = await stripe.paymentMethods.detach(methodId);
        if (detached?.id !== methodId || this._stripeId(detached.customer)) {
          throw new Error('Could not confirm payment method removal');
        }
      } catch (err) {
        // A concurrent request or a lost success response may already have
        // detached it. Otherwise preserve the tombstone and return failure.
        const after = await this._currentPaymentMethod(methodId);
        if (after && (after.id !== methodId || this._stripeId(after.customer))) throw err;
      }
    }
    return this._completePaymentMethodRemoval(methodId);
  }

  async reconcileDetachedPaymentMethod(eventMethod) {
    const current = await this._currentPaymentMethod(eventMethod.id);
    if (current && (current.id !== eventMethod.id || this._stripeId(current.customer))) return;
    return this._completePaymentMethodRemoval(eventMethod.id);
  }

  // ============ MOBILE PAYMENT SHEET ============

  /**
   * Create an ephemeral key for a Stripe customer.
   * Used by mobile PaymentSheet to access saved payment methods.
   */
  async createEphemeralKey(customerId, apiVersion = '2024-06-20') {
    try {
      const ephemeralKey = await stripe.ephemeralKeys.create(
        { customer: customerId },
        { apiVersion },
      );
      return ephemeralKey;
    } catch (err) {
      logger.error('Error creating ephemeral key', { error: err.message, customerId });
      // The sheet of a payment that stands works without saved cards. The next payment gets the person's new customer.
      if (refusedForCustomer(err)) await this.replaceGoneCustomer(customerId);
      throw err;
    }
  }

  /**
   * Get payment sheet params for a gig's pending payment.
   * Returns everything the mobile PaymentSheet needs.
   */
  async getPaymentSheetParams(gigId, userId) {
    try {
      // Look up the gig payment
      const { data: gig } = await supabaseAdmin
        .from('Gig')
        .select('id, payment_id, payment_status, user_id, price')
        .eq('id', gigId)
        .single();

      if (!gig) throw new Error('Gig not found');
      if (gig.user_id !== userId) throw new Error('Only the gig owner can set up payment');

      // Get the payment record
      const { data: payment } = await supabaseAdmin
        .from('Payment')
        .select('id, stripe_payment_intent_id, stripe_setup_intent_id, payment_status, amount_total')
        .eq('id', gig.payment_id)
        .single();

      if (!payment) throw new Error('No payment found for this gig');

      const { customerId, ephemeralKey } = await this.withCustomer(userId, async (customer) => ({ customerId: customer, ephemeralKey: await this.createEphemeralKey(customer) }));

      // Determine client secret
      let clientSecret = null;
      let isSetupIntent = false;

      if (payment.stripe_payment_intent_id) {
        const pi = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id);
        clientSecret = pi.client_secret;
      } else if (payment.stripe_setup_intent_id) {
        const si = await stripe.setupIntents.retrieve(payment.stripe_setup_intent_id);
        clientSecret = si.client_secret;
        isSetupIntent = true;
      }

      if (!clientSecret) throw new Error('No active payment intent found');

      return {
        paymentIntent: clientSecret,
        ephemeralKey: ephemeralKey.secret,
        customer: customerId,
        isSetupIntent,
        publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
      };
    } catch (err) {
      logger.error('Error getting payment sheet params', { error: err.message, gigId, userId });
      throw err;
    }
  }

  /**
   * Get Stripe mobile PaymentSheet params for adding/saving a card only.
   * This creates a standalone SetupIntent tied to the user Stripe customer.
   */
  async getAddCardSheetParams(userId, setupIntentId = null) {
    let customerId;
    let setupIntent;
    let ephemeralKey;
    if (setupIntentId != null) {
      const owned = await this._getOwnedMobileCardSetup(userId, setupIntentId);
      customerId = owned.customerId;
      setupIntent = owned.setup;
    } else {
      await this.withCustomer(userId, async (customer) => {
        customerId = customer;
        // Mint the key before creating the first setup, so a key outage cannot
        // leave an unreturned new setup behind. Resumes mint only when needed.
        ephemeralKey = await this.createEphemeralKey(customer);
        setupIntent = await stripe.setupIntents.create({
          customer,
          payment_method_types: ['card'],
          usage: 'off_session',
          metadata: { source: 'mobile_add_card', user_id: userId },
        });
      });
    }
    const resumable = ['requires_payment_method', 'requires_confirmation', 'requires_action'];
    if (!setupIntent?.id || ![...resumable, 'processing', 'succeeded'].includes(setupIntent.status)) {
      throw new Error('Could not prepare card setup');
    }
    if (resumable.includes(setupIntent.status)) {
      if (!setupIntent.client_secret) throw new Error('Could not resume card setup');
      ephemeralKey ||= await this.createEphemeralKey(customerId);
      if (!ephemeralKey?.secret) throw new Error('Could not prepare card setup');
    }
    // A succeeded setup needs durable reconciliation, not another PaymentSheet.
    // Processing must be rechecked later. Neither needs a new ephemeral key.
    return {
      setupIntent: setupIntent.client_secret || '',
      setupIntentId: setupIntent.id,
      setupStatus: setupIntent.status,
      ephemeralKey: resumable.includes(setupIntent.status) ? ephemeralKey.secret : '',
      customer: customerId,
      publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
    };
  }
}

module.exports = new StripeService();
