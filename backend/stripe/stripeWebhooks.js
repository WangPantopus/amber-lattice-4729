// ============================================================
// STRIPE WEBHOOKS HANDLER
// Process Stripe Connect and payment webhooks.
//
// Supports Separate Charges and Transfers with manual capture:
//   - SetupIntent events (card saving for future gigs)
//   - PaymentIntent events (authorization + capture)
//   - Charge/Transfer events (escrow release)
//   - Dispute events (freeze, resolve)
// ============================================================

const express = require('express');
const router = express.Router();
const { getStripeClient } = require('./getStripeClient');
const stripe = getStripeClient();
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { PAYMENT_STATES, transitionPaymentStatus } = require('./paymentStateMachine');
const {
  createNotification,
  notifyPaymentCaptured,
  notifyTransferCompleted,
  notifyDisputeCreated,
  notifyDisputeResolved,
  notifySetupFailed,
} = require('../services/notificationService');
const { submitDisputeEvidence } = require('./disputeService');
const stripeService = require('./stripeService');
const walletSettlement = require('../services/walletSettlementService');
const { paymentSubject } = require('../services/paymentSubject');
const { capturedFeeCents } = require('./gigPaymentProof');
const { writeIdentityAuditLog } = require('../utils/identityAudit');
const shapes = require('./subscriptionShapes');
const {
  getAudienceIdentityById,
  getOrCreateAudienceIdentityForUser,
  audienceIdentityMembershipPayload,
} = require('../utils/identityProfiles');

// IMPORTANT: This route needs express.raw() middleware, NOT express.json()
// Configure in app.js:
// app.use('/api/webhooks/stripe', express.raw({type: 'application/json'}), stripeWebhooks);

/**
 * POST /api/webhooks/stripe
 * Handle Stripe webhook events
 */
router.post('/', async (req, res) => {
  const sig = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const rawBody = req.body;

  // ── Phase A: Signature verification ──
  let event;
  try {
    if (!webhookSecret) {
      throw new Error('STRIPE_WEBHOOK_SECRET is not configured');
    }

    if (!(Buffer.isBuffer(rawBody) || typeof rawBody === 'string')) {
      throw new Error(
        'Invalid webhook payload type. Expected raw body buffer; ensure express.raw() runs before JSON parsing.'
      );
    }

    event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
  } catch (err) {
    logger.error('Webhook signature verification failed', { error: err.message });
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  logger.info('Stripe webhook received', {
    type: event.type,
    eventId: event.id,
  });

  // ── Phase B: Idempotency & concurrency lease check ──
  const WEBHOOK_LEASE_MS = 120_000;
  const nowIso = new Date().toISOString();
  const leaseUntil = new Date(Date.now() + WEBHOOK_LEASE_MS).toISOString();
  let existingRow = null;
  const { error: insertError } = await supabaseAdmin
    .from('StripeWebhookEvent')
    .insert({
      stripe_event_id: event.id,
      event_type: event.type,
      event_data: event.data,
      api_version: event.api_version,
      processed: false,
      locked_until: leaseUntil,
    });

  if (insertError) {
    if (insertError.code !== '23505') {
      logger.error('Could not record Stripe webhook', { errorCode: insertError.code });
      return res.status(503).json({ error: 'Webhook handler failed' });
    }
    // Duplicate stripe_event_id — look up existing row
    const { data: existing, error: readError } = await supabaseAdmin
      .from('StripeWebhookEvent')
      .select('*')
      .eq('stripe_event_id', event.id)
      .single();

    if (readError || !existing) {
      return res.status(503).json({ error: 'Webhook handler failed' });
    }

    if (existing && existing.processed) {
      logger.info('Webhook event already processed, skipping', { eventId: event.id });
      return res.json({ received: true, eventId: event.id, duplicate: true });
    }

    // Atomically acquire the processing lease so concurrent Stripe redeliveries cannot
    // execute Phase C simultaneously while an earlier attempt is still in flight.
    const { data: claimed, error: claimError } = await supabaseAdmin
      .from('StripeWebhookEvent')
      .update({ locked_until: leaseUntil })
      .eq('stripe_event_id', event.id)
      .eq('processed', false)
      .or(`locked_until.is.null,locked_until.lt.${nowIso}`)
      .select('id, retry_count');

    if (claimError) {
      logger.error('Could not acquire Stripe webhook lease', { eventId: event.id, error: claimError.message });
      return res.status(503).json({ error: 'Webhook handler failed' });
    }
    if (!claimed || claimed.length === 0) {
      logger.info('Webhook event currently locked by another worker, deferring retry', { eventId: event.id });
      return res.status(503).json({ error: 'Webhook event is currently being processed' });
    }

    existingRow = existing;
    logger.info('Webhook event redelivered, reprocessing', { eventId: event.id });
  }

  // ── Phase C: Event processing ──
  try {
    switch (event.type) {
      // ============ CONNECT ACCOUNT EVENTS ============

      case 'account.updated':
        await handleAccountUpdated(event.data.object);
        break;

      case 'account.application.authorized':
        await handleAccountAuthorized(event.data.object);
        break;

      case 'account.application.deauthorized':
        await handleAccountDeauthorized(event.data.object);
        break;

      // ============ SETUP INTENT EVENTS ============

      case 'setup_intent.succeeded':
        await handleSetupIntentSucceeded(event.data.object);
        break;

      case 'setup_intent.setup_failed':
        await handleSetupIntentFailed(event.data.object);
        break;

      // ============ PAYMENT INTENT EVENTS ============

      case 'payment_intent.succeeded':
        // A mail campaign's prepaid budget (Wave E): a platform charge with no Payment row.
        if (await require('../services/campaignMoney/funding').stripePaymentIntentSucceeded(event.data.object)) break;
        await handlePaymentIntentSucceeded(event.data.object);
        break;

      case 'payment_intent.payment_failed':
        await handlePaymentIntentFailed(event.data.object, req);
        break;

      case 'payment_intent.canceled':
        await handlePaymentIntentCanceled(event.data.object, req);
        break;

      case 'payment_intent.requires_action':
        await handlePaymentIntentRequiresAction(event.data.object, req);
        break;

      case 'payment_intent.amount_capturable_updated':
        await handleAmountCapturableUpdated(event.data.object, req);
        break;

      // ============ CHARGE EVENTS ============

      case 'charge.succeeded':
        await handleChargeSucceeded(event.data.object);
        break;

      case 'charge.failed':
        await handleChargeFailed(event.data.object);
        break;

      case 'charge.refunded':
        if (await require('../services/mailStamps').stripeChargeChanged(event.data.object, event.account)) break;
        if (await require('../services/appealPacket').stripeChargeChanged(event.data.object, event.account)) break;
        await handleChargeRefunded(event.data.object);
        // P1.9 — persona-membership refund handling runs alongside
        // gig/marketplace refund handling. The persona handler is a
        // no-op when the charge isn't tied to a persona subscription.
        await handlePersonaChargeRefunded(event.data.object, event.account);
        break;

      // ============ DISPUTE EVENTS ============

      case 'charge.dispute.created':
        if (await require('../services/mailStamps').stripeChargeChanged(event.data.object, event.account)) break;
        if (await require('../services/appealPacket').stripeChargeChanged(event.data.object, event.account)) break;
        if (await require('../services/campaignMoney/settlement').stripeDisputeCreated(event.data.object, event.account)) break;
        await handleDisputeCreated(event.data.object);
        await returnedRefundsHear(event.data.object);
        await handlePersonaChargeDisputeCreated(event.data.object, event.account);
        break;

      case 'charge.dispute.updated':
        await handleDisputeUpdated(event.data.object);
        break;

      case 'charge.dispute.closed':
        if (await require('../services/campaignMoney/settlement').stripeDisputeClosed(event.data.object, event.account)) break;
        await handleDisputeClosed(event.data.object);
        await returnedRefundsHear(event.data.object);
        break;

      // ============ TRANSFER EVENTS ============

      case 'transfer.created':
        await handleTransferCreated(event.data.object);
        break;

      case 'transfer.paid':
        await handleTransferPaid(event.data.object);
        break;

      case 'transfer.failed':
        await handleTransferFailed(event.data.object);
        break;

      case 'transfer.reversed':
        await handleTransferReversed(event.data.object);
        break;

      // ============ PAYOUT EVENTS ============

      case 'payout.created':
      case 'payout.paid':
      case 'payout.failed':
        await handlePayout(event.data.object, event.account);
        break;

      // ============ REFUND EVENTS ============

      case 'refund.created':
      case 'refund.updated':
      case 'refund.failed':
      case 'charge.refund.updated':
        if (await require('../services/campaignMoney/settlement').stripeRefundChanged(event.data.object, event.type)) break;
        await handleRefundUpdated(event.data.object);
        // What has no row in "Refund". One of the messages about the same refund, so that it is told of once.
        if (event.type !== 'refund.failed') break;
        if (await require('../services/mailStamps').stripeRefundFailed(event.data.object, event.account)) break;
        if (await require('../services/appealPacket').stripeRefundFailed(event.data.object, event.account)) break;
        await handlePersonaRefundFailed(event.data.object, event.account);
        break;

      // ============ PAYMENT METHOD EVENTS ============

      case 'payment_method.attached':
        await handlePaymentMethodAttached(event.data.object);
        break;

      case 'payment_method.detached':
        await handlePaymentMethodDetached(event.data.object);
        break;

      // ============ CUSTOMER EVENTS ============

      case 'customer.updated':
        await handleCustomerUpdated(event.data.object);
        break;

      // ============ CAPABILITY EVENTS ============

      case 'capability.updated':
        await handleCapabilityUpdated(event.data.object);
        break;

      // ============ PERSONA SUBSCRIPTION EVENTS (P1.9) ============
      // Audience-profile design v2 §8.3. PersonaMembership lifecycle
      // is driven by these Stripe events; the routes never write a
      // membership row directly for paid tiers.

      case 'checkout.session.completed':
        if (event.data.object.metadata?.appeal_packet_home) {
          // The Home Money Check's appeal packet: the same check the web makes when the buyer comes back.
          await require('../services/appealPacket').confirm(event.data.object.id);
        } else if (event.data.object.metadata?.stamp_product) {
          await require('../services/mailStamps').confirm('stripe', event.data.object.id, event.data.object.metadata.stamp_user);
        } else await handlePersonaCheckoutCompleted(event.data.object);
        break;

      case 'customer.subscription.created':
        await handlePersonaSubscriptionCreated(event.data.object, event.account);
        break;

      case 'customer.subscription.updated':
        await handlePersonaSubscriptionUpdated(event.data.object, event.account);
        break;

      case 'customer.subscription.deleted':
        await handlePersonaSubscriptionDeleted(event.data.object, event.account);
        break;

      case 'invoice.paid':
        await handlePersonaInvoicePaid(event.data.object, event.account);
        break;

      case 'invoice.payment_failed':
        await handlePersonaInvoicePaymentFailed(event.data.object);
        break;

      default:
        logger.info('Unhandled webhook event type', { type: event.type });
    }
    // Money at Stripe that no payment of ours knows goes on the staff's list, and leaves it once Stripe lets it go. Neither throws.
    if (['payment_intent.succeeded', 'payment_intent.amount_capturable_updated'].includes(event.type)) await require('../services/moneyCases').noteUnknown(event.data.object);
    if (event.type === 'payment_intent.canceled') await require('../services/moneyCases').noteGone(event.data.object);

    // Mark event as processed and release the concurrency lease
    const { error: processedError } = await supabaseAdmin
      .from('StripeWebhookEvent')
      .update({
        processed: true,
        processed_at: new Date().toISOString(),
        locked_until: null,
      })
      .eq('stripe_event_id', event.id);
    if (processedError) throw new Error('Could not finish recording Stripe webhook');

    return res.json({ received: true, eventId: event.id });
  } catch (err) {
    logger.error('Webhook processing error', {
      error: err.message,
      eventType: event.type,
      eventId: event.id,
    });

    // Record error, release the lease, and increment retry_count so Stripe can retry cleanly.
    const currentRetry = existingRow ? (existingRow.retry_count || 0) : 0;
    try {
      await supabaseAdmin
        .from('StripeWebhookEvent')
        .update({
          processing_error: err.message,
          retry_count: currentRetry + 1,
          locked_until: null,
        })
        .eq('stripe_event_id', event.id);
    } catch (releaseErr) {
      logger.error('Failed to release Stripe webhook lease after error', {
        eventId: event.id,
        error: releaseErr.message,
      });
    }

    return res.status(err.statusCode === 503 ? 503 : 500).json({ error: 'Webhook handler failed' });
  }
});

// ============================================================
// HELPER: Look up Payment by various Stripe IDs
// ============================================================

// supabase-js returns a failed query as { error } and never throws. Read as "no
// matching row", a failed lookup answered 200 and marked the event processed, so
// Stripe never sent it again: a dispute never froze its payment. A failed read
// answers 503 and leaves the event unprocessed for Stripe's retry; only a real
// "not found" is acknowledged.
function lookupUnavailable(operation, metadata, error) {
  logger.error(operation, { ...metadata, errorCode: error?.code, error: error?.message });
  return Object.assign(new Error(`${operation}: ${error?.message || 'database unavailable'}`), { statusCode: 503 });
}

async function findPaymentByField(field, value) {
  if (!value) return null;
  const { data, error } = await supabaseAdmin
    .from('Payment')
    .select('*')
    .eq(field, value)
    .maybeSingle();
  if (error) throw lookupUnavailable('Payment lookup failed', { field }, error);
  return data;
}

// A transition this event could not apply is acknowledged only while the payment
// can still be read: then another writer moved it on, or a guard keeps it, and the
// log says so. When the read fails too, the transition may simply not have run, so
// the event answers 503 and Stripe sends it again.
async function requirePaymentReadable(paymentId) {
  await findPaymentByField('id', paymentId);
}

async function findPaymentByPI(paymentIntentId) {
  return findPaymentByField('stripe_payment_intent_id', paymentIntentId);
}

// Legacy assigned authorizations use fresh provider proof and their protected
// receipt. Late webhook payloads must not downgrade or replace that identity.
async function reconcileLegacyAuthorization(payment, req) {
  if (payment.payment_type !== 'gig_payment' || !payment.gig_id) return false;
  // A task taken from a bid has a receipt of its own, until its amount is held again.
  const { data: again, error: againError } = await supabaseAdmin.from('GigLegacyAuthorization').select('id')
    .eq('payment_id', payment.id).eq('superseded', false).maybeSingle();
  if (againError) throw new Error('Could not verify assigned authorization');
  const fromBid = Boolean(payment.metadata?.acceptance_attempt_id);
  if (fromBid && !again) return false;
  const { data: gig, error } = await supabaseAdmin.from('Gig').select('id, status, payment_id, owner_confirmed_at')
    .eq('id', payment.gig_id).maybeSingle();
  if (error) throw new Error('Could not verify assigned authorization');
  if (!gig || gig.payment_id !== payment.id) return true;
  // Work under way, or waiting for its confirmation, follows the hold that was made again. Its charge has its own handlers.
  if (gig.status !== 'assigned' && !(again && ['in_progress', 'completed'].includes(gig.status) && !gig.owner_confirmed_at)) return !fromBid;
  if (!['ready_to_authorize', 'authorize_pending', 'authorization_failed', 'authorized', 'canceled'].includes(payment.payment_status)) return !fromBid;
  const result = await require('../services/legacyGigAuthorization').recover({ gigId: gig.id, actorId: payment.payer_id,
    expectedPaymentId: payment.id, mode: 'check' });
  if (result.paymentChanged) {
    req?.app.get('io')?.to(`gig:${gig.id}`).emit('gig:payment-update', {
      gigId: gig.id, eventType: 'payment-update', timestamp: Date.now(),
    });
    // Attention follows the current verified receipt, never a stale webhook
    // type. Unchanged checks do not replay the existing legacy notice.
    if (!result.cancellationPending && result.paymentStatus === 'authorization_failed'
        && ['requires_action', 'requires_payment_method'].includes(result.providerStatus)) {
      const currentGig = await getGigInfo(gig.id);
      const action = result.providerStatus === 'requires_action';
      await createNotification({ userId: payment.payer_id, type: 'payment_auth_failed',
        title: action ? 'Payment needs your confirmation' : 'Payment authorization failed',
        body: `Your payment for "${currentGig?.title || 'a gig'}" needs your attention. Please open payment details to ${action ? 'complete verification' : 'update your payment method'}.`,
        icon: action ? '🔐' : '⚠️', link: `/gigs/${gig.id}`,
        metadata: { gig_id: gig.id, payment_id: payment.id },
        // The hourly job tells the same of the same attempt (legacyGigAuthorization.tellDeclined).
        idempotencyKey: require('../services/legacyGigAuthorization').declinedKey(result.authorizationAttemptId),
      });
    }
  }
  return true;
}

async function findPaymentByCharge(chargeId) {
  return findPaymentByField('stripe_charge_id', chargeId);
}

async function findPaymentBySetupIntent(setupIntentId) {
  return findPaymentByField('stripe_setup_intent_id', setupIntentId);
}

async function findPaymentByTransfer(transferId) {
  return findPaymentByField('stripe_transfer_id', transferId);
}

/**
 * Get gig info for notification text.
 */
async function getGigInfo(gigId) {
  if (!gigId) return null;
  const { data } = await supabaseAdmin
    .from('Gig')
    .select('id, title, user_id, accepted_by')
    .eq('id', gigId)
    .single();
  return data;
}

// ============================================================
// CONNECT ACCOUNT HANDLERS
// ============================================================

// A payment for a business invoice: a gig_payment with no gig, tagged by the invoice route.
/** A storefront order's card payment (Wave D, services/businessCommerce/orderPayments.js). */
function isOrderPayment(payment) {
  return payment?.payment_type === 'gig_payment' && !payment.gig_id && payment.metadata?.type === 'catalog_order';
}

function isInvoicePayment(payment) {
  return payment?.payment_type === 'gig_payment' && !payment.gig_id && payment.metadata?.type === 'invoice_payment';
}

/** The card payment a business's gift card was bought with (Phase C1, services/businessCommerce/giftCards.js). */
function isGiftCardPayment(payment) {
  return payment?.payment_type === 'gig_payment' && !payment.gig_id && payment.metadata?.type === 'gift_card';
}

async function handleAccountUpdated(account) {
  logger.info('Account updated', { accountId: account.id });

  // Read the prior charges_enabled value so we can detect a false→true
  // flip below and backfill persona Stripe Prices once onboarding
  // actually clears. P1.7: when a connected account first becomes
  // ready, every paid tier on the owner's persona gets a Stripe Price
  // created on the connected account.
  const { data: prior, error: priorError } = await supabaseAdmin
    .from('StripeAccount')
    .select('user_id, charges_enabled')
    .eq('stripe_account_id', account.id)
    .maybeSingle();
  if (priorError) throw lookupUnavailable('Connect account lookup failed', { accountId: account.id }, priorError);

  // Payouts and the payout screens read these flags: a lost update would show a
  // finished onboarding as unfinished until Stripe's next account event.
  assertSupabaseOk(await supabaseAdmin
    .from('StripeAccount')
    .update({
      charges_enabled: account.charges_enabled,
      payouts_enabled: account.payouts_enabled,
      details_submitted: account.details_submitted,
      card_payments_enabled: account.capabilities?.card_payments === 'active',
      transfers_enabled: account.capabilities?.transfers === 'active',
      requirements: account.requirements,
      last_synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('stripe_account_id', account.id), 'Connect account record failed', { accountId: account.id });

  // A claimed business whose verified legal name differs from its own goes to a reviewer (fast business onboarding).
  await require('../services/businessClaim/kyb').checkConnectLegalName(account, prior?.user_id || null)
    .catch((err) => logger.warn('business_claim.kyb_check_failed', { accountId: account.id, error: err.message }));

  const becameReady = !prior?.charges_enabled && !!account.charges_enabled
                      && !!account.details_submitted;
  if (becameReady && prior?.user_id) {
    try {
      const { data: persona } = await supabaseAdmin
        .from('PublicPersona')
        .select('id')
        .eq('user_id', prior.user_id)
        .maybeSingle();
      if (persona?.id) {
        const personaPayments = require('../services/personaPaymentsService');
        const synced = await personaPayments.syncAllPaidTiers(persona.id);
        logger.info('persona_payments.backfill_after_onboard', {
          personaId: persona.id, count: synced.length,
        });
      }
    } catch (err) {
      logger.warn('persona_payments.backfill_after_onboard_failed', {
        accountId: account.id, error: err.message,
      });
    }
  }
}

async function handleAccountAuthorized(application) {
  logger.info('Account authorized', { accountId: application.account });
}

async function handleAccountDeauthorized(application) {
  logger.info('Account deauthorized', { accountId: application.account });

  assertSupabaseOk(await supabaseAdmin
    .from('StripeAccount')
    .update({
      charges_enabled: false,
      payouts_enabled: false,
      onboarding_completed: false,
      updated_at: new Date().toISOString(),
    })
    .eq('stripe_account_id', application.account), 'Connect account deauthorization record failed', {
    accountId: application.account,
  });
}

// ============================================================
// SETUP INTENT HANDLERS (Phase 6a)
// For saving cards when gig start is > 5 days away.
// ============================================================

async function handleSetupIntentSucceeded(setupIntent) {
  logger.info('SetupIntent succeeded', {
    setupIntentId: setupIntent.id,
    paymentMethod: setupIntent.payment_method,
  });

  const payment = await findPaymentBySetupIntent(setupIntent.id);

  if (!payment) {
    logger.warn('SetupIntent succeeded but no matching Payment found', {
      setupIntentId: setupIntent.id,
    });
    return;
  }

  // Only process if still in setup_pending state
  if (payment.payment_status !== PAYMENT_STATES.SETUP_PENDING) {
    logger.info('SetupIntent succeeded but payment already advanced', {
      paymentId: payment.id,
      currentStatus: payment.payment_status,
    });
    return;
  }

  try {
    // Transition to ready_to_authorize and store the saved payment method
    await transitionPaymentStatus(payment.id, PAYMENT_STATES.READY_TO_AUTHORIZE, {
      stripe_payment_method_id: setupIntent.payment_method,
    });

    logger.info('SetupIntent: payment method saved, ready for future authorization', {
      paymentId: payment.id,
      paymentMethod: setupIntent.payment_method,
    });
  } catch (err) {
    await requirePaymentReadable(payment.id);
    logger.error('Error processing SetupIntent succeeded', {
      paymentId: payment.id,
      error: err.message,
    });
  }
}

async function handleSetupIntentFailed(setupIntent) {
  logger.warn('SetupIntent failed', {
    setupIntentId: setupIntent.id,
    error: setupIntent.last_setup_error?.message,
  });

  const payment = await findPaymentBySetupIntent(setupIntent.id);

  if (!payment) {
    logger.warn('SetupIntent failed but no matching Payment found', {
      setupIntentId: setupIntent.id,
    });
    return;
  }

  // Update payment record with failure info
  await supabaseAdmin
    .from('Payment')
    .update({
      failure_code: setupIntent.last_setup_error?.code,
      failure_message: setupIntent.last_setup_error?.message,
      updated_at: new Date().toISOString(),
    })
    .eq('id', payment.id);

  // Notify the payer
  const gig = await getGigInfo(payment.gig_id);
  notifySetupFailed({
    userId: payment.payer_id,
    gigId: payment.gig_id,
    gigTitle: gig?.title,
  });
}

// ============================================================
// PAYMENT INTENT HANDLERS (Phase 6c, 6e)
// ============================================================

/**
 * payment_intent.succeeded
 *
 * With manual capture (capture_method: 'manual'), this event fires
 * when capture() is called — meaning funds have actually been taken.
 * Transition to captured_hold and set cooling_off_ends_at.
 *
 * For auto-capture PIs (tips, cancellation fees), this means the
 * charge went through — keep legacy behavior.
 */
async function handlePaymentIntentSucceeded(paymentIntent) {
  logger.info('Payment intent succeeded', {
    paymentIntentId: paymentIntent.id,
    amount: paymentIntent.amount,
    captureMethod: paymentIntent.capture_method,
  });

  const payment = await findPaymentByPI(paymentIntent.id);
  if (!payment) {
    // Could be a PI not tracked in our system
    logger.info('PaymentIntent succeeded but no matching Payment found', {
      paymentIntentId: paymentIntent.id,
    });
    return;
  }

  const chargeId = paymentIntent.latest_charge;
  const nowIso = new Date().toISOString();

  // Extract card details from the charge
  const charge = paymentIntent.charges?.data?.[0];
  const cardUpdates = {};
  if (charge) {
    cardUpdates.stripe_charge_id = charge.id;
    cardUpdates.payment_method_type = charge.payment_method_details?.type;
    cardUpdates.payment_method_last4 =
      charge.payment_method_details?.card?.last4 ||
      charge.payment_method_details?.us_bank_account?.last4;
    cardUpdates.payment_method_brand = charge.payment_method_details?.card?.brand;
  }

  // Support Train gift fund contribution: atomically confirm contribution & increment total on capture
  if (paymentIntent.metadata?.type === 'support_train_gift_fund' && paymentIntent.metadata?.contribution_id) {
    const contributionId = paymentIntent.metadata.contribution_id;
    const { data: rpcResult, error: rpcErr } = await supabaseAdmin.rpc(
      'record_support_train_contribution_succeeded',
      { p_contribution_id: contributionId },
    );
    if (rpcErr) {
      logger.error('SupportTrainFundContribution record failed', {
        contributionId,
        error: rpcErr.message,
      });
      throw Object.assign(new Error('SupportTrainFundContribution record failed'), { statusCode: 503 });
    }
    if (rpcResult?.transitioned) {
      logger.info('Updated SupportTrainFundContribution on PI succeeded', { contributionId });
      // eslint-disable-next-line global-require
      const { giftReceiptLetter, emitSupportTrainEvent } = require('../services/supportTrainNotifications');
      void giftReceiptLetter(contributionId);
      const contrib = rpcResult.contribution;
      const supportTrainId = paymentIntent.metadata.support_train_id;
      if (supportTrainId && contrib) {
        const isAnon = Boolean(contrib.is_anonymous);
        void emitSupportTrainEvent({
          event: 'support_train.donation_received',
          supportTrainId,
          actorUserId: isAnon ? null : contrib.contributor_user_id,
          payload: {
            amount: contrib.amount,
            donor_name: isAnon ? 'Anonymous' : null,
          },
        }).catch((notifyErr) => {
          logger.warn('Support Train donation event skipped', { contributionId, error: notifyErr.message });
        });
      }
    }
  }

  // A storefront order (Wave D) is charged when its business accepts it. The charge is recorded from Stripe's own
  // reading; an order that was declined, expired or cancelled meanwhile gets all of it back at once. A failure throws,
  // so the event comes back.
  if (isOrderPayment(payment)) {
    await require('../services/businessCommerce/orderPayments').onCaptured(payment);
    return;
  }

  // A business's gift card (Phase C1) becomes active only now, from Stripe's own reading of its payment, and its code
  // is emailed. A failure throws, so the event comes back.
  if (isGiftCardPayment(payment)) {
    await require('../services/businessCommerce/giftCards').onPaymentEvent(payment);
    return;
  }

  if (paymentIntent.capture_method === 'manual') {
    // ─── Manual capture PI: this means capture() was called ───
    // The capturePayment() in stripeService already transitions to captured_hold,
    // but this webhook serves as a safety net / confirmation.
    if (payment.payment_type === 'gig_payment' && Number.isSafeInteger(paymentIntent.amount_received)
      && paymentIntent.amount_received < payment.amount_total) {
      // A partial capture is a poster-fault fee. Its own command records the
      // exact fee from fresh provider proof; a full-capture transition or a
      // "payment captured" notice would be false. Recover only a reserved
      // no-show fee here; a stop request's fee is finished by its reconciler.
      try {
        const gigStop = require('../services/gigStopService');
        if (!(await gigStop.reconcileNoShowFee(payment.id))) await gigStop.reconcileFeeStop(payment.id);
      } catch (feeErr) {
        // An unavailable database or provider read is retried by the provider's
        // redelivery; a definitive review outcome is logged, not retried forever.
        if (!feeErr.statusCode || feeErr.statusCode >= 500) throw feeErr;
        logger.warn('PI succeeded: partial gig capture awaits its fee command', { paymentId: payment.id, error: feeErr.message });
      }
      return;
    }
    if (payment.payment_status === PAYMENT_STATES.AUTHORIZED) {
      // capturePayment hasn't run its transition yet — do it here
      const COOLING_OFF_MS = 48 * 60 * 60 * 1000;
      const coolingOffEnds = new Date(Date.now() + COOLING_OFF_MS);

      try {
        await transitionPaymentStatus(payment.id, PAYMENT_STATES.CAPTURED_HOLD, {
          captured_at: nowIso,
          cooling_off_ends_at: coolingOffEnds.toISOString(),
          payment_succeeded_at: nowIso,
          ...cardUpdates,
        });
      } catch (transErr) {
        // Likely already transitioned by capturePayment() — that's fine
        await requirePaymentReadable(payment.id);
        logger.info('PI succeeded: transition to captured_hold skipped (likely already done)', {
          paymentId: payment.id,
          error: transErr.message,
        });
      }

      // Notify requester: payment captured
      const gig = await getGigInfo(payment.gig_id);
      notifyPaymentCaptured({
        userId: payment.payer_id,
        about: paymentSubject(payment, { gigTitle: gig?.title }),
        amount: payment.amount_total,
      });
    } else if (payment.payment_status === PAYMENT_STATES.CAPTURE_PENDING && !payment.gig_id) {
      // Recover an interrupted capture from Stripe's current reading. Only the ordinary
      // invoice path may retry a hold, after checking the current quote, booking or coupon.
      const invoice = isInvoicePayment(payment);
      const status = await stripeService.resumeStalledCapture(payment.id, invoice ? { beforeCapture: () => false } : {});
      if (invoice && status === PAYMENT_STATES.CAPTURE_PENDING) {
        throw Object.assign(new Error('Invoice payment capture still in progress'), { statusCode: 503 });
      }
      const recorded = await findPaymentByField('id', payment.id);
      if (isInvoicePayment(recorded)) {
        await require('../services/businessMoney/invoicePayments').finalize(recorded.metadata.invoice_id, { paymentId: recorded.id, source: 'webhook' });
      } else if (recorded?.metadata?.kind === 'package') {
        await require('../services/scheduling/packageService').onCaptured(recorded);
      } else if (isBusinessBooking(recorded)) {
        await settleBusinessBooking(recorded);
      } else if (recorded?.payment_type === 'plan_payment') {
        await require('../services/plans/planPaid').onPaymentAuthorized(recorded);
      }
    } else if (payment.payment_status === PAYMENT_STATES.CAPTURED_HOLD) {
      // Already captured — just update card details if missing
      await supabaseAdmin
        .from('Payment')
        .update({ ...cardUpdates, updated_at: nowIso })
        .eq('id', payment.id);
    } else {
      logger.info('PI succeeded (manual) but payment in unexpected state', {
        paymentId: payment.id,
        currentStatus: payment.payment_status,
      });
    }
  } else {
    // ─── Auto-capture PI (tips, cancellation fees, legacy) ───
    // Keep these aligned with transfer pipeline:
    // captured_hold + cooling_off_ends_at so processPendingTransfers can pick them up.
    if (payment.payment_type === 'tip') {
      await stripeService.syncTipPaymentStatus(payment.id, { paymentIntent });
      return;
    }

    const COOLING_OFF_MS = 48 * 60 * 60 * 1000;
    const capturedAt = charge?.created
      ? new Date(charge.created * 1000)
      : new Date();
    const coolingOffEnds = new Date(capturedAt.getTime() + COOLING_OFF_MS);

    try {
      await transitionPaymentStatus(payment.id, PAYMENT_STATES.CAPTURED_HOLD, {
        captured_at: capturedAt.toISOString(),
        cooling_off_ends_at: coolingOffEnds.toISOString(),
        payment_succeeded_at: capturedAt.toISOString(),
        ...cardUpdates,
      });
    } catch (transErr) {
      // createTipPayment may have already advanced it — fall back to direct update
      logger.warn('Auto-capture PI: transition to captured_hold failed, direct update', {
        paymentId: payment.id, currentStatus: payment.payment_status, error: transErr.message,
      });
      await fallbackPaymentWrite(payment.id, [...PRE_CAPTURE_STATES, PAYMENT_STATES.CAPTURED_HOLD], {
        payment_status: PAYMENT_STATES.CAPTURED_HOLD,
        captured_at: capturedAt.toISOString(),
        cooling_off_ends_at: coolingOffEnds.toISOString(),
        payment_succeeded_at: capturedAt.toISOString(),
        ...cardUpdates,
        updated_at: nowIso,
      }, 'Auto-capture payment record failed');
    }

  }

  // A Marketplace sale that waited for this answer ("Checking payment") has it now. The others are told apart there.
  await require('../services/marketplace/listingOfferService').onPaymentEvent(payment);
}

async function handlePaymentIntentFailed(paymentIntent, req) {
  logger.warn('Payment intent failed', {
    paymentIntentId: paymentIntent.id,
    error: paymentIntent.last_payment_error?.message,
  });

  const payment = await findPaymentByPI(paymentIntent.id);
  if (!payment) return;
  if (await reconcileLegacyAuthorization(payment, req)) return;

  if (takesAnotherCard(payment)) {
    await recordDeclinedCard(payment, {
      failure_code: paymentIntent.last_payment_error?.code,
      failure_message: paymentIntent.last_payment_error?.message,
    });
    return;
  }

  // Check if this is an off-session auth failure
  const isAuthFailure = [
    PAYMENT_STATES.AUTHORIZE_PENDING,
    PAYMENT_STATES.READY_TO_AUTHORIZE,
  ].includes(payment.payment_status);

  if (isAuthFailure) {
    try {
      await transitionPaymentStatus(payment.id, PAYMENT_STATES.AUTHORIZATION_FAILED, {
        failure_code: paymentIntent.last_payment_error?.code,
        failure_message: paymentIntent.last_payment_error?.message,
        off_session_auth_required: true,
      });
    } catch (transErr) {
      await requirePaymentReadable(payment.id);
      logger.error('PI failed: transition error', { paymentId: payment.id, error: transErr.message });
    }

    // Notify requester to retry
    const gig = await getGigInfo(payment.gig_id);
    createNotification({
      userId: payment.payer_id,
      type: 'payment_auth_failed',
      title: 'Payment authorization failed',
      body: `Your payment for "${gig?.title || 'a gig'}" needs your attention. Please update your payment method.`,
      icon: '⚠️',
      link: `/gigs/${payment.gig_id}`,
      metadata: { gig_id: payment.gig_id, payment_id: payment.id },
    });
  } else {
    // Generic payment failure
    const failureFields = {
      failure_code: paymentIntent.last_payment_error?.code,
      failure_message: paymentIntent.last_payment_error?.message,
    };

    const POST_CAPTURE_STATES = [
      PAYMENT_STATES.CAPTURED_HOLD,
      PAYMENT_STATES.TRANSFER_SCHEDULED,
      PAYMENT_STATES.TRANSFER_PENDING,
      PAYMENT_STATES.TRANSFERRED,
      PAYMENT_STATES.REFUND_PENDING,
      PAYMENT_STATES.REFUNDED_PARTIAL,
      PAYMENT_STATES.REFUNDED_FULL,
      PAYMENT_STATES.DISPUTED,
    ];

    if (POST_CAPTURE_STATES.includes(payment.payment_status)) {
      // Post-capture: don't change status, just record failure details
      logger.warn('PI failed in post-capture state, logging only', {
        paymentId: payment.id, currentStatus: payment.payment_status,
      });
      await supabaseAdmin
        .from('Payment')
        .update({ ...failureFields, updated_at: new Date().toISOString() })
        .eq('id', payment.id);
    } else {
      // Pre-capture → cancel
      try {
        await transitionPaymentStatus(payment.id, PAYMENT_STATES.CANCELED, failureFields);
      } catch (transErr) {
        logger.error('PI failed: transition to canceled error', {
          paymentId: payment.id, currentStatus: payment.payment_status, error: transErr.message,
        });
        await fallbackPaymentWrite(payment.id, [...PRE_CAPTURE_STATES, PAYMENT_STATES.CANCELED], {
          payment_status: PAYMENT_STATES.CANCELED,
          ...failureFields,
          updated_at: new Date().toISOString(),
        }, 'Payment cancel record failed');
      }
    }
  }
}

async function handlePaymentIntentCanceled(paymentIntent, req) {
  logger.info('Payment intent canceled', { paymentIntentId: paymentIntent.id });

  const payment = await findPaymentByPI(paymentIntent.id);
  if (!payment) return;
  if (await reconcileLegacyAuthorization(payment, req)) return;

  // A reserved poster no-show fee whose hold was canceled (expired or released)
  // records that nothing was charged and finishes the report. A transient error
  // is retried by the provider's redelivery. After a definitive review outcome the
  // payment still becomes canceled below, and the same record accepts that later.
  if (payment.payment_type === 'gig_payment' && payment.metadata?.gig_fee?.kind === 'poster_no_show'
    && payment.metadata.gig_fee.state === 'pending') {
    try {
      if (await require('../services/gigStopService').reconcileNoShowFee(payment.id)) return;
    } catch (feeErr) {
      if (!feeErr.statusCode || feeErr.statusCode >= 500) throw feeErr;
      logger.warn('PI canceled: reserved no-show fee needs review', { paymentId: payment.id, error: feeErr.message });
    }
  }

  // If still in a pre-canceled state, transition cleanly
  if (payment.payment_status !== PAYMENT_STATES.CANCELED) {
    try {
      await transitionPaymentStatus(payment.id, PAYMENT_STATES.CANCELED);
    } catch (transErr) {
      // Fall back to direct update
      await fallbackPaymentWrite(payment.id, [...PRE_CAPTURE_STATES, PAYMENT_STATES.CANCELED], {
        payment_status: PAYMENT_STATES.CANCELED,
        updated_at: new Date().toISOString(),
      }, 'Payment cancel record failed');
    }
  }
  // A storefront order (Wave D) whose hold is gone ends: its stock and coupon go back.
  if (isOrderPayment(payment)) await require('../services/businessCommerce/orderPayments').onCanceled(payment);
  // A gift card (Phase C1) whose payment was let go before it was charged was never issued and never can be: the
  // code it would have had is erased.
  if (isGiftCardPayment(payment)) await require('../services/businessCommerce/giftCards').onPaymentCanceled(payment);
  // A Marketplace item's hold is gone: a sale that waited for that answer is settled, and a hold the bank ended by itself is said.
  await require('../services/marketplace/listingOfferService').onPaymentEvent(payment);
}

async function handlePaymentIntentRequiresAction(paymentIntent, req) {
  logger.info('Payment intent requires action', {
    paymentIntentId: paymentIntent.id,
  });

  const payment = await findPaymentByPI(paymentIntent.id);
  if (!payment) return;
  if (await reconcileLegacyAuthorization(payment, req)) return;

  // This fires when SCA/3DS is required.
  // Distinguish off-session (autoAuth job) vs on-session (user in browser/app).
  const isOffSession = paymentIntent.metadata?.off_session === 'true';

  if (isOffSession && payment.payment_status === PAYMENT_STATES.AUTHORIZE_PENDING) {
    // Off-session: mark as authorization_failed so the user can retry on-session
    try {
      await transitionPaymentStatus(payment.id, PAYMENT_STATES.AUTHORIZATION_FAILED, {
        off_session_auth_required: true,
        failure_message: 'Strong Customer Authentication (SCA) required. Please complete payment on-session.',
      });
    } catch (transErr) {
      await requirePaymentReadable(payment.id);
      logger.error('PI requires_action: transition error', { paymentId: payment.id, error: transErr.message });
    }

    const gig = await getGigInfo(payment.gig_id);
    createNotification({
      userId: payment.payer_id,
      type: 'payment_auth_failed',
      title: 'Payment needs your confirmation',
      body: `Your bank requires additional verification for "${gig?.title || 'a gig'}". Please open the app to complete payment.`,
      icon: '🔐',
      link: `/gigs/${payment.gig_id}`,
      metadata: { gig_id: payment.gig_id, payment_id: payment.id },
    });
  } else {
    // On-session: leave payment in authorize_pending — frontend handles the 3DS challenge
    logger.info('PI requires_action: on-session flow, staying in authorize_pending', {
      paymentId: payment.id,
      currentStatus: payment.payment_status,
    });
  }
}

/** A payment for a business's booking (services/scheduling/schedulingPaymentsService.js). */
function isBusinessBooking(payment) {
  return payment?.payment_type === 'booking_payment' && Boolean(payment.metadata?.business_user_id);
}

/**
 * Everything but a task is paid at a card form (an invoice, a booking, a session package, a plan's spot, bill or tip, a
 * marketplace listing, a gift): after a declined card, the next one goes on the same PaymentIntent. Only a task's card is
 * also charged while its payer is away, and only a task's payment (a tip included) has a gig.
 */
function takesAnotherCard(payment) {
  return Boolean(payment) && !payment.gig_id;
}

/**
 * A card was declined on such a payment, which stays open for the next one; no notice, the payer is looking at the error.
 * Stripe sends charge.failed and payment_intent.payment_failed, in either order and sometimes late: one that comes after
 * another card worked, or after the payment was let go, changes nothing.
 */
async function recordDeclinedCard(payment, failureFields) {
  const untried = [PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.READY_TO_AUTHORIZE];
  if (untried.includes(payment.payment_status)) {
    try {
      await transitionPaymentStatus(payment.id, PAYMENT_STATES.AUTHORIZATION_FAILED, failureFields);
    } catch (err) {
      // The other event may have been first.
      const now = await findPaymentByField('id', payment.id);
      if (untried.includes(now?.payment_status)) throw err;
    }
  } else if (payment.payment_status === PAYMENT_STATES.AUTHORIZATION_FAILED) {
    assertSupabaseOk(await supabaseAdmin.from('Payment').update({ ...failureFields, updated_at: new Date().toISOString() })
      .eq('id', payment.id).eq('payment_status', PAYMENT_STATES.AUTHORIZATION_FAILED), 'Declined card record failed', { paymentId: payment.id });
  }
}

/** Charges and confirms the booking a payment is for. While someone else is mid-capture it throws, and the event comes back. */
async function settleBusinessBooking(payment) {
  const bookingId = payment.booking_id || payment.metadata?.booking_id;
  const settled = await require('../services/scheduling/bookingService').settlePaidBooking(bookingId);
  if (settled && !settled.paid && settled.booking.status === 'pending') {
    throw Object.assign(new Error('Booking payment capture still in progress'), { statusCode: 503 });
  }
}

/**
 * payment_intent.amount_capturable_updated (Phase 6c)
 *
 * Fires when a manual-capture PaymentIntent is authorized (hold placed).
 * This is the confirmation that the bank has approved the hold.
 */
async function handleAmountCapturableUpdated(paymentIntent, req) {
  logger.info('Amount capturable updated (auth hold placed)', {
    paymentIntentId: paymentIntent.id,
    amountCapturable: paymentIntent.amount_capturable,
    captureMethod: paymentIntent.capture_method,
  });

  if (paymentIntent.capture_method !== 'manual') return;

  const payment = await findPaymentByPI(paymentIntent.id);
  // A card that Pantopus asked for by itself, and that nobody wrote down (services/deals/spend/hold.js).
  if (!payment && paymentIntent.metadata?.agent_attempt_id) return require('../services/deals/spend/hold').turnedUp(paymentIntent);
  // A task's hold was renewed, and the page that did it may be closed.
  if (!payment && paymentIntent.metadata?.renews_hold) {
    const gigId = await require('../services/gigHoldRenewal').turnedUp(paymentIntent);
    if (gigId) req?.app.get('io')?.to(`gig:${gigId}`).emit('gig:payment-update', { gigId, eventType: 'payment-update', timestamp: Date.now() });
    return;
  }
  // A hold for a task whose answer was lost, or that came after its attempt had ended.
  if (!payment && paymentIntent.metadata?.legacy_authorization_id) {
    const held = await require('../services/legacyGigAuthorization').turnedUp(paymentIntent);
    if (held?.paymentChanged) req?.app.get('io')?.to(`gig:${held.gigId}`).emit('gig:payment-update', { gigId: held.gigId, eventType: 'payment-update', timestamp: Date.now() });
    return;
  }
  // The bank said yes only after the checkout was closed.
  if (!payment && paymentIntent.metadata?.acceptance_attempt_id) return require('../services/gigPaymentAcceptance').turnedUp(paymentIntent);
  if (!payment) return;
  if (await reconcileLegacyAuthorization(payment, req)) return;
  if (payment.payment_type === 'gig_payment' && payment.gig_id) {
    if (!['authorize_pending', 'authorization_failed', 'authorized'].includes(payment.payment_status)) return;
    // The webhook object may be old. Read exact current intent/charge proof and
    // its real capture deadline before assigning any paid-gig ready state.
    await stripeService.verifyGigAuthorization(payment.id, {
      gigId: payment.gig_id, payerId: payment.payer_id, payeeId: payment.payee_id, amount: payment.amount_total,
    });
    return;
  }

  // A business's invoice, pay-link or counter payment (Wave A): the hold is captured and the invoice marked paid at once,
  // as the payer's confirm does, so a payer whose app closed after approving the card is never left with a hold that
  // lapses unpaid after seven days. Only Stripe's own reading of the intent captures it (invoicePayments.finalize); a
  // capture still in progress elsewhere throws, and the event comes back.
  if (isInvoicePayment(payment)) {
    await require('../services/businessMoney/invoicePayments').onPaymentAuthorized(payment);
    return;
  }

  // A storefront order (Wave D): the hold is placed, so the order reaches the business, as the buyer's confirm does.
  // It is never charged here: only the business accepting it does that.
  if (isOrderPayment(payment)) {
    await require('../services/businessCommerce/orderPayments').onAuthorized(payment);
    return;
  }

  // A business's gift card (Phase C1): the buyer approved their card, so it is charged and the gift card issued at
  // once, as their confirm does.
  if (isGiftCardPayment(payment)) {
    await require('../services/businessCommerce/giftCards').onPaymentEvent(payment);
    return;
  }

  // A business's booking (Wave C): the guest approved their card, so it is charged and confirmed at once, or, when the
  // business approves each one, held and the business told. A person's or a home's booking waits for its host, below.
  if (isBusinessBooking(payment)) {
    await settleBusinessBooking(payment);
    return;
  }

  // A gift to a Support Train's gift fund is taken as soon as its hold is placed: nothing else captures it, and the
  // gift is recorded only when the payment company says the money moved (handlePaymentIntentSucceeded), so a hold left
  // alone stayed 'pending' until it lapsed. A failed capture throws, the event is sent again, and it comes back here
  // with the payment already authorized.
  // A session package is taken at once as well (services/scheduling/packageService.js marks it `kind: 'package'`):
  // nothing captured its hold either, so the business was never paid and the pack stopped working when the hold
  // lapsed after seven days.
  const isGiftFund = payment.metadata?.type === 'support_train_gift_fund' || payment.metadata?.kind === 'package';
  // A package's capture also fixes its card-fee share and records the buyer as the business's customer (Wave A).
  const captureAtOnce = async () => {
    if (payment.metadata?.kind !== 'package') {
      await stripeService.capturePayment(payment.id);
      return;
    }
    // The buyer's confirm may be taking it at this moment. Still not captured: the event comes back.
    const now = await require('../services/scheduling/packageService').captureHeld(payment.id);
    if (now?.payment_status === PAYMENT_STATES.CAPTURE_PENDING) {
      throw Object.assign(new Error('Capture still in progress'), { statusCode: 503 });
    }
  };
  if (isGiftFund && payment.payment_status === PAYMENT_STATES.AUTHORIZED) {
    await captureAtOnce();
    return;
  }
  // A capture that failed leaves the payment 'capture_pending', not authorized: this event, sent again, takes it up
  // (recorded if Stripe took it, captured again once it has stood a while). Still not captured: the event comes back.
  if (isGiftFund && payment.payment_status === PAYMENT_STATES.CAPTURE_PENDING) {
    const status = await stripeService.resumeStalledCapture(payment.id);
    if (status === PAYMENT_STATES.CAPTURE_PENDING) {
      throw Object.assign(new Error('Capture still in progress'), { statusCode: 503 });
    }
    if (payment.metadata?.kind === 'package') {
      await require('../services/scheduling/packageService').onCaptured(await findPaymentByField('id', payment.id));
    }
    return;
  }

  // Process if in authorize_pending or authorization_failed (retry after off-session SCA failure)
  const validSourceStates = [PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED];
  if (!validSourceStates.includes(payment.payment_status)) {
    logger.info('amount_capturable_updated: payment not in an actionable state', {
      paymentId: payment.id,
      currentStatus: payment.payment_status,
    });
    // A dispatch's hold already marked authorized (by the payer's own confirm call, or an earlier delivery of this
    // event that stopped): its dispatch still moves on. Safe to repeat; never throws.
    if (payment.metadata?.type === 'dispatch' && payment.payment_status === PAYMENT_STATES.AUTHORIZED) {
      await require('../services/dispatch/payments').onPaymentEvent(payment, 'authorized');
    }
    return;
  }

  const AUTH_HOLD_MS = 7 * 24 * 60 * 60 * 1000;
  const authExpiresAt = new Date(Date.now() + AUTH_HOLD_MS);

  try {
    await transitionPaymentStatus(payment.id, PAYMENT_STATES.AUTHORIZED, {
      authorization_expires_at: authExpiresAt.toISOString(),
      stripe_charge_id: paymentIntent.latest_charge,
    });

    logger.info('Payment authorized via webhook', {
      paymentId: payment.id,
      authExpiresAt: authExpiresAt.toISOString(),
    });
    // A paid plan spot is captured at once and the guest let in (Plans for the holidays B2), as the app's confirm does.
    if (payment.payment_type === 'plan_payment') {
      await require('../services/plans/planPaid').onPaymentAuthorized(payment);
    }
  } catch (transErr) {
    // Likely already transitioned by createPaymentIntentForGig
    await requirePaymentReadable(payment.id);
    logger.info('amount_capturable_updated: transition skipped (likely already done)', {
      paymentId: payment.id,
      error: transErr.message,
    });
  }
  // A dispatch's card hold (Real-World Dispatch): the hold only stands; the dispatch that waited on it moves on, as
  // the payer's own confirm call does. It is never charged here. Outside the try, and safe to repeat, so an event
  // sent again after a stop still moves the dispatch. Never throws.
  if (payment.metadata?.type === 'dispatch') {
    const held = await findPaymentByField('id', payment.id);
    if (held?.payment_status === PAYMENT_STATES.AUTHORIZED) await require('../services/dispatch/payments').onPaymentEvent(held, 'authorized');
  }
  // Outside the try above, so a capture that fails fails the event and is tried again.
  if (isGiftFund) await captureAtOnce();
}

// ============================================================
// CHARGE HANDLERS
// ============================================================

async function handleChargeSucceeded(charge) {
  logger.info('Charge succeeded', { chargeId: charge.id });

  // Look up by payment_intent (primary) or charge_id
  const payment = await findPaymentByPI(charge.payment_intent);
  if (!payment) return;

  const cardDetails = {
    payment_method_type: charge.payment_method_details?.type,
    payment_method_last4:
      charge.payment_method_details?.card?.last4 ||
      charge.payment_method_details?.us_bank_account?.last4,
    payment_method_brand: charge.payment_method_details?.card?.brand,
    updated_at: new Date().toISOString(),
  };
  // An original tip's charge is recorded only by its own tip transaction, from Stripe's proof
  // (protect_gig_tip_original refuses any other writer). This event often arrives before the
  // app's status check has run that transaction; writing the charge here then failed and the
  // event was answered 500 until Stripe retried it. Only the card details are saved for a tip.
  const update = payment.metadata?.gig_tip_original_v1 ? cardDetails : { stripe_charge_id: charge.id, ...cardDetails };
  assertSupabaseOk(await supabaseAdmin
    .from('Payment')
    .update(update)
    .eq('id', payment.id), 'Charge record failed', { paymentId: payment.id });
}

async function handleChargeFailed(charge) {
  logger.warn('Charge failed', {
    chargeId: charge.id,
    error: charge.failure_message,
  });

  const payment = await findPaymentByPI(charge.payment_intent);
  if (!payment) {
    logger.warn('handleChargeFailed: no payment found', { paymentIntent: charge.payment_intent });
    return;
  }

  const nowIso = new Date().toISOString();
  const failureFields = {
    failure_code: charge.failure_code,
    failure_message: charge.failure_message,
  };

  const POST_CAPTURE_STATES = [
    PAYMENT_STATES.CAPTURED_HOLD,
    PAYMENT_STATES.TRANSFER_SCHEDULED,
    PAYMENT_STATES.TRANSFER_PENDING,
    PAYMENT_STATES.TRANSFERRED,
    PAYMENT_STATES.REFUND_PENDING,
    PAYMENT_STATES.REFUNDED_PARTIAL,
    PAYMENT_STATES.REFUNDED_FULL,
    PAYMENT_STATES.DISPUTED,
  ];

  if (takesAnotherCard(payment)) {
    await recordDeclinedCard(payment, failureFields);
    return;
  }

  if ([PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.READY_TO_AUTHORIZE].includes(payment.payment_status)) {
    // Auth-phase failure → authorization_failed
    try {
      await transitionPaymentStatus(payment.id, PAYMENT_STATES.AUTHORIZATION_FAILED, failureFields);
    } catch (transErr) {
      logger.error('handleChargeFailed: transition to authorization_failed error', {
        paymentId: payment.id, error: transErr.message,
      });
      await fallbackPaymentWrite(payment.id, [
        PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.READY_TO_AUTHORIZE, PAYMENT_STATES.AUTHORIZATION_FAILED,
      ], {
        payment_status: PAYMENT_STATES.AUTHORIZATION_FAILED, ...failureFields, updated_at: nowIso,
      }, 'Authorization failure record failed');
    }
  } else if (POST_CAPTURE_STATES.includes(payment.payment_status)) {
    // Post-capture: don't change status, just record failure details
    logger.warn('handleChargeFailed: charge failure in post-capture state, logging only', {
      paymentId: payment.id, currentStatus: payment.payment_status,
    });
    await supabaseAdmin.from('Payment').update({
      ...failureFields, updated_at: nowIso,
    }).eq('id', payment.id);
  } else {
    // Other pre-capture states (setup_pending, authorized, etc.) → canceled
    try {
      await transitionPaymentStatus(payment.id, PAYMENT_STATES.CANCELED, failureFields);
    } catch (transErr) {
      logger.error('handleChargeFailed: transition to canceled error', {
        paymentId: payment.id, error: transErr.message,
      });
      await fallbackPaymentWrite(payment.id, [...PRE_CAPTURE_STATES, PAYMENT_STATES.CANCELED], {
        payment_status: PAYMENT_STATES.CANCELED, ...failureFields, updated_at: nowIso,
      }, 'Payment cancel record failed');
    }
  }
}

async function handleChargeRefunded(charge) {
  // Events may arrive out of order. Read current exact provider receipts and
  // atomically reconcile them; durable failures must retry the webhook.
  return require('../services/paymentRefundService').reconcileEvent({
    paymentIntentId: typeof charge.payment_intent === 'object' ? charge.payment_intent?.id : charge.payment_intent,
    chargeId: charge.id,
  });
}

// ============================================================
// DISPUTE HANDLERS (Phase 6b)
// ============================================================

/**
 * charge.dispute.created
 * CRITICAL: Freeze the payment. Stop pending transfers. Notify parties.
 */
/**
 * Who hears about a payment's payee side, and where their notice opens. A payment made to a business itself (its own
 * payout account) is followed by the business's primary owner on its Payments tab: a business account has no sign-in,
 * so nobody reads its notices.
 */
async function payeeNoticeTarget(payment) {
  const payeeId = payment.payee_id;
  const toPerson = { userId: payeeId, walletLink: undefined };
  // A person paid by a person (money loop) reads their own notices, in their wallet.
  if (['person_request', 'person_pay'].includes(payment.metadata?.way_in)) return toPerson;
  // Every kind a business is paid for (an invoice, a booking, a package, a plan's spot or bill, a sale). When the account
  // can't be read, the payment's own note of its business answers.
  const isBusiness = await require('../services/businessMoney/shared').isBusinessAccount(payeeId);
  if (!(isBusiness ?? payment.metadata?.business_user_id === payeeId)) return toPerson;
  const { getBusinessPrimaryOwnerId } = require('../utils/businessPermissions');
  const ownerId = await getBusinessPrimaryOwnerId(payeeId).catch(() => null);
  return { userId: ownerId || payeeId, walletLink: `/app/businesses/${payeeId}/dashboard?tab=payments` };
}

/** What a disputed payment was for, for its notices. */
async function disputeSubjectOf(payment) {
  return paymentSubject(payment, { gigTitle: (await getGigInfo(payment.gig_id))?.title });
}

/**
 * Where a payment goes back to once its dispute is won. Refunded before (or while) it was disputed, it is still refunded,
 * in part or in full: a business payment refunded in part is paid out only from refunded_partial, at its re-priced share,
 * and once that share was paid out it is transferred. Otherwise transferred when the payee already has the money, else the
 * hold, which the payout job takes up.
 */
async function stateAfterWonDispute(payment) {
  const refunded = payment.refunded_amount || 0;
  if (refunded >= (capturedFeeCents(payment) ?? payment.amount_total)) return PAYMENT_STATES.REFUNDED_FULL;
  if (refunded > 0) {
    const shareWasPaidOut = !payment.gig_id && payment.transfer_completed_at
      && String(payment.metadata?.repriced_refunded_amount ?? '') === String(refunded);
    return shareWasPaidOut ? PAYMENT_STATES.TRANSFERRED : PAYMENT_STATES.REFUNDED_PARTIAL;
  }
  // An order that left its shop nothing was ended without a wallet line (business_payment_close_without_share).
  if (payment.sold_type === 'catalog_order' && payment.amount_to_payee === 0 && payment.transfer_completed_at) return PAYMENT_STATES.TRANSFERRED;
  if (payment.stripe_transfer_id
    || (await walletSettlement.readProjection(payment)).payee_release_status === 'wallet_credited') {
    return PAYMENT_STATES.TRANSFERRED;
  }
  return PAYMENT_STATES.CAPTURED_HOLD;
}

/**
 * What has come back to the payer in all once a dispute is lost: the refunds made before it plus what the bank took, never
 * more than was charged. While the payment is frozen, refunded_amount is its refunds alone. In any other state this event
 * may already have added its part (it is sent again when a later step failed), so the refunds are read from their own
 * receipts, and the same event always comes to the same total.
 */
async function refundedAfterLostDispute(payment, dispute) {
  const recorded = payment.refunded_amount || 0;
  let refunds = recorded;
  if (payment.payment_status !== PAYMENT_STATES.DISPUTED) {
    const { data, error } = await supabaseAdmin.from('PaymentRefundReceipt').select('amount_cents')
      .eq('payment_id', payment.id).eq('status', 'succeeded');
    if (error) throw lookupUnavailable('Refund receipt lookup failed', { paymentId: payment.id }, error);
    refunds = (data || []).reduce((sum, r) => sum + r.amount_cents, 0);
  }
  const charged = capturedFeeCents(payment) ?? payment.amount_total;
  const refundedAmount = Math.max(recorded, Math.min(charged, refunds + dispute.amount));
  // What the bank took beyond that: money the payer had back already, or a refund that their bank had sent back (returnedRefunds.js).
  return { refundedAmount, excess: Math.max(0, refunds + dispute.amount - charged), status: refundedAmount >= charged ? PAYMENT_STATES.REFUNDED_FULL : PAYMENT_STATES.REFUNDED_PARTIAL };
}

/** Kept on the payment, so that a refund that came back, or comes back later, isn't owed a second time. Throws: Stripe sends the message again. */
async function keepDisputeExcess(paymentId, cents) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { data: now, error } = await supabaseAdmin.from('Payment').select('metadata, updated_at').eq('id', paymentId).single();
    if (error) throw lookupUnavailable('Lost dispute payment lookup failed', { paymentId }, error);
    if (now.metadata?.dispute_excess_cents === cents) return;
    // Only on the row as it was read: other steps write to its metadata too.
    const { data: saved } = assertSupabaseOk(await supabaseAdmin.from('Payment').update({ metadata: { ...now.metadata, dispute_excess_cents: cents } })
      .eq('id', paymentId).eq('updated_at', now.updated_at).select('id'), 'Lost dispute note failed', { paymentId });
    if (saved?.length) return;
  }
  throw new Error('Lost dispute note failed: the payment kept changing');
}

/** A dispute changes what the admins should do about a refund of the same payment that the bank sent back. Never throws. */
async function returnedRefundsHear(dispute) {
  try {
    const payment = (await findPaymentByCharge(dispute.charge)) || (dispute.payment_intent && await findPaymentByPI(dispute.payment_intent));
    if (payment) await require('../services/paymentRefundService').tellReturned(payment.id);
  } catch (err) {
    logger.warn('A returned refund was not told of after a dispute', { disputeId: dispute.id, error: err.message });
  }
}

async function handleDisputeCreated(dispute) {
  const paymentIntentId = dispute.payment_intent;
  const chargeId = dispute.charge;

  logger.warn('DISPUTE CREATED', {
    disputeId: dispute.id,
    paymentIntentId,
    chargeId,
    reason: dispute.reason,
    amount: dispute.amount,
  });

  // Find the payment — try charge first (more reliable for separate charges)
  let payment = await findPaymentByCharge(chargeId);
  if (!payment) payment = await findPaymentByPI(paymentIntentId);

  if (!payment) {
    logger.error('Dispute received but no matching Payment found', {
      disputeId: dispute.id,
      paymentIntentId,
      chargeId,
    });
    return;
  }

  // A provider-captured gig payment can still await its local capture record.
  // Record it first (that path applies the hold), since a stored dispute
  // blocks the record and would leave the charge uncaptured locally.
  if (payment.payment_type === 'gig_payment' && payment.payment_status === PAYMENT_STATES.CAPTURE_PENDING
    && payment.gig_completion_original?.state === 'pending') {
    try {
      await stripeService.capturePayment(payment.id);
    } catch (captureErr) {
      logger.error('Dispute: pending capture could not be recorded', { paymentId: payment.id, error: captureErr.message });
    }
    payment = (await findPaymentByField('id', payment.id)) || payment;
  } else if (payment.payment_type === 'gig_payment' && ((payment.payment_status === PAYMENT_STATES.CAPTURE_PENDING
    && payment.metadata?.gig_fee?.state === 'pending') || payment.payment_status === PAYMENT_STATES.AUTHORIZED)) {
    // The same order for a poster-fault fee captured from the hold: record its
    // exact capture as captured_hold, which the freeze below marks disputed.
    try {
      const gigStop = require('../services/gigStopService');
      if (!(await gigStop.reconcileNoShowFee(payment.id))) await gigStop.reconcileFeeStop(payment.id);
    } catch (feeErr) {
      // A transient failure is retried by the provider's redelivery before the
      // dispute is stored; a definitive review outcome is logged and stored below.
      if (!feeErr.statusCode || feeErr.statusCode >= 500) throw feeErr;
      logger.error('Dispute: pending fee capture could not be recorded', { paymentId: payment.id, error: feeErr.message });
    }
    payment = (await findPaymentByField('id', payment.id)) || payment;
  }

  // Store dispute info
  const disputeUpdates = {
    dispute_id: dispute.id,
    dispute_status: dispute.status, // 'warning_needs_response', 'needs_response', etc.
    updated_at: new Date().toISOString(),
  };

  // Transition to disputed state if possible
  const freezableStates = [
    PAYMENT_STATES.CAPTURED_HOLD,
    PAYMENT_STATES.TRANSFER_SCHEDULED,
    PAYMENT_STATES.TRANSFER_PENDING,
    PAYMENT_STATES.TRANSFERRED,
    PAYMENT_STATES.REFUNDED_PARTIAL,
  ];

  if (freezableStates.includes(payment.payment_status)) {
    try {
      await transitionPaymentStatus(payment.id, PAYMENT_STATES.DISPUTED, disputeUpdates);
    } catch (transErr) {
      logger.error('Dispute: transition failed, direct update', {
        paymentId: payment.id,
        error: transErr.message,
      });
      await fallbackPaymentWrite(payment.id, [...freezableStates, PAYMENT_STATES.DISPUTED],
        { ...disputeUpdates, payment_status: PAYMENT_STATES.DISPUTED }, 'Dispute freeze record failed');
    }
  } else {
    // Already in a non-freezable state — just store dispute info
    assertSupabaseOk(await supabaseAdmin
      .from('Payment')
      .update(disputeUpdates)
      .eq('id', payment.id), 'Dispute record failed', { paymentId: payment.id });
  }

  // A dispatch's payment (Real-World Dispatch): its dispatch is paused with it. Never throws.
  if (payment.metadata?.type === 'dispatch') {
    await require('../services/dispatch/payments').onPaymentEvent(payment, 'disputed');
  }

  // Check if we already transferred funds to the provider
  const alreadyTransferred = payment.payment_status === PAYMENT_STATES.TRANSFERRED || Boolean(payment.transfer_completed_at);

  if (alreadyTransferred) {
    logger.error('CRITICAL: Dispute on already-transferred payment. Provider may owe platform.', {
      paymentId: payment.id,
      transferId: payment.stripe_transfer_id,
      amount: dispute.amount,
    });
  }

  // Notify both parties
  const about = await disputeSubjectOf(payment);

  // Notify requester (payer); a guest has no account to notify
  notifyDisputeCreated({ userId: payment.payer_id, about, role: 'requester' });

  // Notify provider (payee)
  const payeeTarget = await payeeNoticeTarget(payment);
  notifyDisputeCreated({
    userId: payeeTarget.userId,
    about,
    role: 'provider',
    walletLink: payeeTarget.walletLink,
  });

  // Auto-submit evidence if we have completion proof
  // Run asynchronously — don't block the webhook response
  submitDisputeEvidence(payment.id, false).then(result => {
    logger.info('Auto-drafted dispute evidence', {
      paymentId: payment.id,
      disputeId: dispute.id,
      ...result,
    });
  }).catch(async (err) => {
    logger.error('Failed to auto-draft dispute evidence', {
      paymentId: payment.id,
      disputeId: dispute.id,
      error: err.message,
    });

    // Guard against transient DB/AbortError inside this detached async handler so
    // an unhandledRejection can never crash the API process.
    try {
      // Flag the payment so an admin dashboard can query for failed evidence drafts
      await supabaseAdmin
        .from('Payment')
        .update({
          metadata: {
            ...(payment.metadata || {}),
            evidence_auto_draft_failed: true,
            evidence_failure_reason: err.message,
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', payment.id);

      // Notify the payer so a human is aware (a guest has no account). Like the other dispute notices, this one
      // names and opens what was paid for.
      if (!payment.payer_id) return;
      await createNotification({
        userId: payment.payer_id,
        type: 'dispute_evidence_failed',
        title: 'Action may be needed on your dispute',
        body: `A dispute was filed on your payment for ${about.words}. Our team has been alerted, but you may want to check your email for any communication from your bank.`,
        icon: '⚠️',
        link: about.link,
        metadata: { payment_id: payment.id, dispute_id: dispute.id, ...about.ids },
      });
    } catch (fallbackErr) {
      logger.error('Failed to record dispute evidence fallback', {
        paymentId: payment.id,
        disputeId: dispute.id,
        error: fallbackErr.message,
      });
    }
  });
}

/**
 * charge.dispute.updated
 * Track dispute status changes.
 */
async function handleDisputeUpdated(dispute) {
  logger.info('Dispute updated', {
    disputeId: dispute.id,
    status: dispute.status,
  });

  // Find payment by dispute ID
  const payment = await findPaymentByField('dispute_id', dispute.id);

  if (!payment) {
    logger.warn('Dispute updated but no matching Payment found', { disputeId: dispute.id });
    return;
  }

  assertSupabaseOk(await supabaseAdmin
    .from('Payment')
    .update({
      dispute_status: dispute.status,
      updated_at: new Date().toISOString(),
    })
    .eq('id', payment.id), 'Dispute status record failed', { paymentId: payment.id });
}

/**
 * charge.dispute.closed
 * Resolve dispute: if won (or an inquiry that ended without a dispute) → restore previous state; if lost → finalize.
 */
async function handleDisputeClosed(dispute) {
  const status = dispute.status; // 'won', 'lost', 'warning_closed'

  logger.info('Dispute closed', {
    disputeId: dispute.id,
    status,
  });

  const payment = await findPaymentByField('dispute_id', dispute.id);

  if (!payment) {
    logger.warn('Dispute closed but no matching Payment found', { disputeId: dispute.id });
    return;
  }

  const about = await disputeSubjectOf(payment);
  const nowIso = new Date().toISOString();

  // A bank's inquiry that ended without a dispute (warning_closed) took nothing: its payment goes back like a won one, and
  // is stored as won, the only closed status the payout and the wallet let through.
  if (status === 'won' || status === 'warning_closed') {
    logger.info('Dispute WON — restoring payment state', {
      paymentId: payment.id,
      disputeId: dispute.id,
      status,
    });

    const restoreState = await stateAfterWonDispute(payment);

    let restored = true;
    try {
      await transitionPaymentStatus(payment.id, restoreState, {
        dispute_status: 'won',
        dispute_evidence_submitted_at: nowIso,
      });
    } catch (transErr) {
      // Direct update fallback: only out of the dispute freeze (or a redelivery
      // that already restored it), never back out of a refund or a payout.
      const { data: updatedRows, error: updateError } = await supabaseAdmin
        .from('Payment')
        .update({
          payment_status: restoreState,
          dispute_status: 'won',
          updated_at: nowIso,
        })
        .eq('id', payment.id)
        .in('payment_status', [PAYMENT_STATES.DISPUTED, restoreState])
        .select('id');
      if (updateError) throw new Error('Won dispute payment update failed');
      restored = Array.isArray(updatedRows) ? updatedRows.length > 0 : !!updatedRows;
      if (!restored) {
        logger.warn('Dispute won: payment has moved on, status left as it is', { paymentId: payment.id });
        // That it was won is kept all the same: one with an open refund waits for it (paymentRefundService.closeByHand), and the payout after it.
        assertSupabaseOk(await supabaseAdmin.from('Payment').update({ dispute_status: 'won', updated_at: nowIso })
          .eq('id', payment.id).eq('dispute_id', dispute.id), 'Won dispute record failed', { paymentId: payment.id });
      }
    }

    // A redelivered event can take the fallback after Payment already changed.
    // Keep the current gig's mirror consistent before acknowledging that retry.
    if (restored && payment.gig_id) {
      const { error: gigError } = await supabaseAdmin
        .from('Gig')
        .update({ payment_status: restoreState, updated_at: nowIso })
        .eq('id', payment.gig_id)
        .eq('payment_id', payment.id);
      if (gigError) throw new Error('Won dispute gig update failed');
    }
    // A refund recorded while the payment was frozen is settled on its invoice now (nothing changes when it already was).
    if (restored && payment.refunded_amount > 0) {
      await require('../services/paymentRefundService').settleInvoiceAfterRefund({ ...payment, dispute_status: 'won', payment_status: restoreState });
    }

    // Notify both parties — dispute won
    notifyDisputeResolved({ userId: payment.payer_id, about, won: false });
    const wonPayeeTarget = await payeeNoticeTarget(payment);
    notifyDisputeResolved({ userId: wonPayeeTarget.userId, about, won: true, isProvider: true, walletLink: wonPayeeTarget.walletLink });
    // A dispatch the dispute paused goes on where it stood, and its held payout with it. Never throws.
    if (restored && payment.metadata?.type === 'dispatch') {
      await require('../services/dispatch/payments').onPaymentEvent({ ...payment, dispute_status: 'won', payment_status: restoreState }, 'dispute_won');
    }

  } else if (status === 'lost') {
    logger.error('Dispute LOST — funds are gone', {
      paymentId: payment.id,
      disputeId: dispute.id,
      amount: dispute.amount,
    });

    // The bank took the money: refunded in full, or in part when the dispute was over less than was left.
    const { refundedAmount, status: refundedStatus, excess } = await refundedAfterLostDispute(payment, dispute);
    if (excess > 0) await keepDisputeExcess(payment.id, excess);
    try {
      // disputed → refund_pending → refunded_full or refunded_partial
      await transitionPaymentStatus(payment.id, PAYMENT_STATES.REFUND_PENDING, {
        dispute_status: 'lost',
      });
      await transitionPaymentStatus(payment.id, refundedStatus, {
        refunded_amount: refundedAmount,
      });
    } catch (transErr) {
      const { error: updateError } = await supabaseAdmin
        .from('Payment')
        .update({
          payment_status: refundedStatus,
          dispute_status: 'lost',
          refunded_amount: refundedAmount,
          updated_at: nowIso,
        })
        .eq('id', payment.id)
        .select('id')
        .single();
      if (updateError) throw new Error('Lost dispute payment update failed');
    }

    // The same locked, idempotent recovery used by refunds also covers income
    // already released to a wallet. It records debt if funds cannot be debited.
    // Do not acknowledge the event until this accounting is durable.
    const { data: recovery, error: recoveryError } = await supabaseAdmin.rpc(
      'settle_payment_refund_wallet', { p_payment_id: payment.id }
    );
    if (recoveryError || !recovery || recovery.error) {
      throw new Error('Lost dispute wallet recovery failed');
    }
    // What the wallet couldn't cover is owed: what is there now pays toward it, the rest comes out of the payee's
    // next income, and withdrawals wait until it's paid (founder decision 2026-10-09). The accounting above is
    // durable either way; a failed collection is retried by the next income or withdrawal.
    let owedCents = Number(recovery.debt) || 0;
    let collectedCents = 0;
    if (owedCents > 0) {
      try {
        // The dispute notice below says what was taken and what is left, so this collection sends no notice of its own.
        ({ remaining: owedCents, collected: collectedCents } = await require('../services/walletService')
          .collectDebts(payment.payee_id, { notify: false }));
      } catch (collectErr) {
        logger.warn('Lost dispute: debt collection deferred', { paymentId: payment.id, error: collectErr.message });
      }
    }

    // The bank took the money back, so an invoice that was paid is not (or is paid less what was taken).
    await require('../services/paymentRefundService')
      .settleInvoiceAfterRefund({ ...payment, dispute_status: 'lost', payment_status: refundedStatus, refunded_amount: refundedAmount });
    // A street day's home says so too, as after any refund.
    if (payment.metadata?.crew_day_booking_id) {
      await require('../services/crewDay/money').onRefundRecorded({ ...payment, refunded_amount: refundedAmount });
    }
    // A gift card whose whole purchase the bank took back is voided now, not at the next hourly run (Phase C1; never
    // throws, and the hourly run asks again for one an order still holds part of).
    if (payment.metadata?.type === 'gift_card') {
      await require('../services/businessCommerce/giftCards')
        .onPurchaseRefunded({ ...payment, dispute_status: 'lost', payment_status: refundedStatus, refunded_amount: refundedAmount });
    }
    // A dispatch the dispute paused ends as refunded (all of it went back), or goes on with what is left. Never throws.
    if (payment.metadata?.type === 'dispatch') {
      await require('../services/dispatch/payments')
        .onPaymentEvent({ ...payment, dispute_status: 'lost', payment_status: refundedStatus, refunded_amount: refundedAmount }, 'dispute_lost');
    }
    // What is left of a business payment not paid out yet is re-priced now, so its page and the statement show the share
    // that will be paid. A share already paid out never changes. If this can't be done yet, the payout does it first.
    if (refundedStatus === PAYMENT_STATES.REFUNDED_PARTIAL && !payment.transfer_completed_at && !payment.stripe_transfer_id) {
      await require('../services/businessMoney/refunds').repriceAfterPartialRefund(payment.id).catch((err) => {
        logger.warn('Lost dispute: what is left is re-priced at the payout', { paymentId: payment.id, error: err.message });
      });
    }

    // If we already paid the provider, they now owe us
    if (payment.stripe_transfer_id) {
      logger.error('ADMIN ACTION REQUIRED: Provider owes platform after lost dispute', {
        paymentId: payment.id,
        payeeId: payment.payee_id,
        transferId: payment.stripe_transfer_id,
        amount: dispute.amount,
      });
    }

    // Notify both parties — dispute lost
    notifyDisputeResolved({ userId: payment.payer_id, about, won: true });
    const lostPayeeTarget = await payeeNoticeTarget(payment);
    notifyDisputeResolved({ userId: lostPayeeTarget.userId, about, won: false, isProvider: true, owedCents, collectedCents, walletLink: lostPayeeTarget.walletLink });

  } else {
    // any other status
    assertSupabaseOk(await supabaseAdmin
      .from('Payment')
      .update({
        dispute_status: status,
        updated_at: nowIso,
      })
      .eq('id', payment.id), 'Dispute status record failed', { paymentId: payment.id });
  }
}

// ============================================================
// TRANSFER HANDLERS (Phase 6d, 6f)
// In Separate Charges + Transfers, transfer.source_transaction
// is the CHARGE ID, not the PaymentIntent ID.
// ============================================================

async function handleTransferCreated(transfer) {
  logger.info('Transfer created', {
    transferId: transfer.id,
    destination: transfer.destination,
    sourceTransaction: transfer.source_transaction,
  });

  // A wallet withdrawal's transfer belongs to its ledger row, not to a payment: the row records it, so a withdrawal
  // whose reply was lost is settled by Stripe's own word (walletService.recordWithdrawalTransfer).
  if (transfer.metadata?.type === 'wallet_withdrawal' && transfer.metadata?.wallet_tx_id) {
    await require('../services/walletService').recordWithdrawalTransfer(transfer);
    return;
  }

  // Look up by charge ID (source_transaction) — correct for Separate Charges + Transfers
  let payment = null;
  if (transfer.source_transaction) {
    payment = await findPaymentByCharge(transfer.source_transaction);
  }
  // Fallback: look up by transfer ID if already stored
  if (!payment) {
    payment = await findPaymentByTransfer(transfer.id);
  }
  // Fallback: check metadata
  if (!payment && transfer.metadata?.payment_id) {
    payment = await findPaymentByField('id', transfer.metadata.payment_id);
  }

  if (!payment) {
    logger.warn('Transfer created but no matching Payment found', {
      transferId: transfer.id,
      sourceTransaction: transfer.source_transaction,
    });
    return;
  }

  assertSupabaseOk(await supabaseAdmin
    .from('Payment')
    .update({
      stripe_transfer_id: transfer.id,
      transfer_status: 'in_transit',
      updated_at: new Date().toISOString(),
    })
    .eq('id', payment.id), 'Transfer record failed', { paymentId: payment.id });
}

async function handleTransferPaid(transfer) {
  logger.info('Transfer paid', { transferId: transfer.id });

  // Find payment by transfer ID
  const payment = await findPaymentByTransfer(transfer.id);
  if (!payment) {
    logger.warn('Transfer paid but no matching Payment found', { transferId: transfer.id });
    return;
  }

  // Transition to transferred
  if (payment.payment_status === PAYMENT_STATES.TRANSFER_PENDING) {
    try {
      await transitionPaymentStatus(payment.id, PAYMENT_STATES.TRANSFERRED, {
        transfer_status: 'paid',
        transfer_completed_at: new Date().toISOString(),
      });
    } catch (transErr) {
      // Direct update fallback
      await fallbackPaymentWrite(payment.id, [
        PAYMENT_STATES.TRANSFER_SCHEDULED, PAYMENT_STATES.TRANSFER_PENDING, PAYMENT_STATES.TRANSFERRED,
      ], {
        payment_status: PAYMENT_STATES.TRANSFERRED,
        transfer_status: 'paid',
        transfer_completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }, 'Transfer paid record failed');
    }

    // Notify provider: payout received
    const gig = await getGigInfo(payment.gig_id);
    notifyTransferCompleted({
      userId: payment.payee_id,
      gigId: payment.gig_id,
      gigTitle: gig?.title,
      amount: payment.amount_to_payee,
    });
  } else {
    // Fallback update
    assertSupabaseOk(await supabaseAdmin
      .from('Payment')
      .update({
        transfer_status: 'paid',
        transfer_completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('stripe_transfer_id', transfer.id), 'Transfer paid record failed', { transferId: transfer.id });
  }
}

async function handleTransferFailed(transfer) {
  logger.warn('Transfer failed', {
    transferId: transfer.id,
    error: transfer.failure_message,
  });

  const payment = await findPaymentByTransfer(transfer.id);
  if (!payment) return;

  assertSupabaseOk(await supabaseAdmin
    .from('Payment')
    .update({
      transfer_status: 'failed',
      failure_message: transfer.failure_message,
      updated_at: new Date().toISOString(),
    })
    .eq('id', payment.id), 'Transfer failure record failed', { paymentId: payment.id });

  // Notify provider about failed transfer
  const gig = await getGigInfo(payment.gig_id);
  createNotification({
    userId: payment.payee_id,
    type: 'payout_failed',
    title: 'Payout failed',
    body: `Your payout for "${gig?.title || 'a gig'}" failed to process. Please check your Stripe account settings.`,
    icon: '❌',
    link: '/app/settings/payments',
    metadata: { gig_id: payment.gig_id, payment_id: payment.id },
  });
}

/**
 * transfer.reversed (Phase 6d)
 * Handles transfer reversals (e.g., post-transfer refund clawback).
 */
async function handleTransferReversed(transfer) {
  logger.warn('Transfer reversed', {
    transferId: transfer.id,
    amountReversed: transfer.amount_reversed,
    reversals: transfer.reversals?.data?.length,
  });

  const payment = await findPaymentByTransfer(transfer.id);
  if (!payment) {
    logger.warn('Transfer reversed but no matching Payment found', { transferId: transfer.id });
    return;
  }

  // Get the latest reversal
  const latestReversal = transfer.reversals?.data?.[0];

  assertSupabaseOk(await supabaseAdmin
    .from('Payment')
    .update({
      stripe_transfer_reversal_id: latestReversal?.id || null,
      transfer_status: transfer.amount_reversed >= transfer.amount ? 'reversed' : 'partially_reversed',
      updated_at: new Date().toISOString(),
    })
    .eq('id', payment.id), 'Transfer reversal record failed', { paymentId: payment.id });

  // Notify provider about reversal
  const gig = await getGigInfo(payment.gig_id);
  createNotification({
    userId: payment.payee_id,
    type: 'payout_reversed',
    title: 'Payout reversed',
    body: `A payout of $${(transfer.amount_reversed / 100).toFixed(2)} for "${gig?.title || 'a gig'}" has been reversed due to a refund or dispute.`,
    icon: '↩️',
    link: `/gigs/${payment.gig_id}`,
    metadata: {
      gig_id: payment.gig_id,
      payment_id: payment.id,
      amount_reversed: transfer.amount_reversed,
    },
  });
}

// ============================================================
// PAYOUT HANDLERS
// ============================================================

// How far a payout has come. It only goes forward: one that was paid can still come back as failed, and nothing follows
// after failed or canceled.
const PAYOUT_ORDER = { pending: 0, in_transit: 1, paid: 2, failed: 3, canceled: 3 };

/**
 * payout.created, payout.paid and payout.failed. Stripe promises no order, and may send each more than once, also two at
 * the same moment. So a message only says which payout to look at: how it stands is what the bank answers now, asked with
 * the payee's own account. The row is made by whichever message comes first, and only ever moves forward.
 */
async function handlePayout(message, connectedAccountId) {
  // The account the message names. Only a message that names none goes by payout.destination (an automatic payout to a
  // Connect account ID, not a bank account ID like ba_xxx): never one account's news on another's row.
  // A failed read is not "no account": acknowledging it would leave the payout out
  // of the payee's history for good.
  const findAccount = async (stripeAccountId) => {
    if (!stripeAccountId || typeof stripeAccountId !== 'string') return null;
    const { data, error } = await supabaseAdmin
      .from('StripeAccount')
      .select('id, user_id')
      .eq('stripe_account_id', stripeAccountId)
      .maybeSingle();
    if (error) throw lookupUnavailable('Payout account lookup failed', { payoutId: message.id }, error);
    return data;
  };
  const stripeAccount = connectedAccountId || message.destination;
  const account = await findAccount(stripeAccount);
  // Not a payee of ours: there is nothing to record.
  if (!account) return;

  // Not answered, or older than its own message: the event stays unprocessed, and Stripe sends it again.
  const payout = await stripe.payouts.retrieve(message.id, {}, { stripeAccount })
    .catch((err) => { throw lookupUnavailable('Payout could not be read at the bank', { payoutId: message.id }, err); });
  if (payout?.id !== message.id) throw lookupUnavailable('The bank answered about another payout', { payoutId: message.id }, new Error(`answered ${payout?.id}`));
  const rank = PAYOUT_ORDER[payout.status];
  if (rank === undefined || rank < (PAYOUT_ORDER[message.status] ?? 0)) {
    throw lookupUnavailable('Payout is not up to date at the bank', { payoutId: message.id }, new Error(`message ${message.status}, bank ${payout.status}`));
  }
  logger[payout.status === 'failed' ? 'warn' : 'info']('Payout recorded', { payoutId: payout.id, connectedAccountId, status: payout.status, error: payout.failure_message || undefined });

  const stands = { payout_status: payout.status, ...(payout.status === 'failed' ? { failure_code: payout.failure_code, failure_message: payout.failure_message } : {}) };
  // One row for this payout, and only as this account's and this payee's.
  const itsRow = (query) => query.eq('stripe_payout_id', payout.id).eq('stripe_account_id', account.id).eq('user_id', account.user_id);
  const earlier = Object.keys(PAYOUT_ORDER).filter((status) => PAYOUT_ORDER[status] < rank);
  // Another message may make the row in between: then the second round moves that one forward.
  for (let round = 0; round < 2; round += 1) {
    /* eslint-disable no-await-in-loop -- the second round only when another message was quicker */
    if (earlier.length) {
      const moved = await itsRow(supabaseAdmin
        .from('Payout')
        .update({ ...stands, updated_at: new Date().toISOString() }))
        .or(`payout_status.is.null,payout_status.in.(${earlier.join(',')})`)
        .select('id');
      assertSupabaseOk(moved, 'Payout state record failed', { payoutId: payout.id });
      if (moved.data.length) break;
    }
    const inserted = await supabaseAdmin.from('Payout').insert({
      stripe_account_id: account.id,
      user_id: account.user_id,
      stripe_payout_id: payout.id,
      amount: payout.amount,
      currency: payout.currency,
      destination_type: payout.type,
      destination_last4: (typeof payout.destination === 'object' && payout.destination?.last4) || null,
      arrival_date: new Date(payout.arrival_date * 1000).toISOString().split('T')[0],
      ...stands,
    });
    if (!inserted.error) break;
    // Recorded already: by another message, or as far as this. Whose it is, is read below.
    if (inserted.error.code !== '23505') assertSupabaseOk(inserted, 'Payout record failed', { payoutId: payout.id });
    /* eslint-enable no-await-in-loop */
  }

  // Read back, before anybody is told: it is there, and this account's and this payee's. Else the event stays unprocessed.
  const kept = await itsRow(supabaseAdmin.from('Payout').select('payout_status')).maybeSingle();
  assertSupabaseOk(kept, 'Payout read-back failed', { payoutId: payout.id });
  if (!kept.data) throw lookupUnavailable('Payout is recorded for another account', { payoutId: payout.id, accountId: account.id }, new Error('not this payee\'s'));
  // A business that runs Crew Days hears once that a payout was refused, whichever message says so first. Staff read it in
  // the money check.
  if (kept.data.payout_status === 'failed') await require('../services/crewDay/notices').payoutRefused(account.user_id, payout.id);
}

// ============================================================
// REFUND / PAYMENT METHOD / CUSTOMER / CAPABILITY HANDLERS
// ============================================================

async function handleRefundUpdated(refund) {
  return require('../services/paymentRefundService').reconcileEvent({
    paymentIntentId: typeof refund.payment_intent === 'object' ? refund.payment_intent?.id : refund.payment_intent,
    chargeId: typeof refund.charge === 'object' ? refund.charge?.id : refund.charge,
  });
}

async function handlePaymentMethodAttached(paymentMethod) {
  // Do not acknowledge a failed durable save. The shared service also handles
  // duplicate/post-sheet races and ignores an old event after card removal.
  await stripeService.reconcileAttachedPaymentMethod(paymentMethod);
}

async function handlePaymentMethodDetached(paymentMethod) {
  await stripeService.reconcileDetachedPaymentMethod(paymentMethod);
}

async function handleCustomerUpdated(_customer) {
  // The saved-card preference belongs to the app. Invoice-default snapshots
  // can arrive out of order and must not replace an explicit app selection.
}

async function handleCapabilityUpdated(capability) {
  logger.info('Capability updated', {
    account: capability.account,
    capability: capability.id,
    status: capability.status,
  });

  const updates = {};

  if (capability.id === 'card_payments') {
    updates.card_payments_enabled = capability.status === 'active';
  }

  if (capability.id === 'transfers') {
    updates.transfers_enabled = capability.status === 'active';
  }

  if (Object.keys(updates).length > 0) {
    updates.updated_at = new Date().toISOString();

    assertSupabaseOk(await supabaseAdmin
      .from('StripeAccount')
      .update(updates)
      .eq('stripe_account_id', capability.account), 'Capability record failed', { accountId: capability.account });
  }
}

// ============================================================
// P1.9 — PERSONA SUBSCRIPTION HANDLERS
// Audience Profile design v2 §7.3 + §8.3. PersonaMembership lifecycle
// is driven entirely by Stripe events: the route layer never inserts
// a paid-tier membership directly. Each handler is idempotent — safe
// to re-process the same event without creating duplicates or
// regressing state.
// ============================================================

// Translate Stripe's subscription.status to PersonaMembership.status.
// Audience-profile §7.3: incomplete / unpaid → past_due, trialing
// counts as active, paused stays paused, incomplete_expired → expired.
function mapSubscriptionStatus(stripeStatus) {
  const map = {
    active: 'active',
    trialing: 'active',
    past_due: 'past_due',
    unpaid: 'past_due',
    incomplete: 'past_due',
    incomplete_expired: 'expired',
    canceled: 'canceled',
    paused: 'paused',
  };
  return map[stripeStatus] || 'past_due';
}

// Convert a Stripe Unix timestamp (seconds) to ISO string. Returns
// null for missing values so callers can keep nullable columns null.
function tsToIso(ts) {
  if (ts == null) return null;
  return new Date(ts * 1000).toISOString();
}

// A membership's dates for a period of Stripe's; none when it isn't known, so
// that what is stored stays.
function periodColumns(period) {
  return period ? { current_period_start: tsToIso(period.start), current_period_end: tsToIso(period.end) } : {};
}

function stripeAccountOpts(stripeAccountId) {
  return stripeAccountId ? { stripeAccount: stripeAccountId } : {};
}

function assertSupabaseOk(result, operation, metadata = {}) {
  if (!result?.error) return result;
  logger.error(operation, { ...metadata, error: result.error.message });
  throw new Error(`${operation}: ${result.error.message}`);
}

function assertSupabaseRows(result, operation, metadata = {}) {
  assertSupabaseOk(result, operation, metadata);
  const rows = Array.isArray(result?.data)
    ? result.data
    : result?.data
      ? [result.data]
      : [];
  if (rows.length > 0) return result;
  logger.error(operation, { ...metadata, error: 'no rows affected' });
  throw new Error(`${operation}: no rows affected`);
}

// Persona subscriptions are created by Checkout directly on the Beacon
// owner's connected account (personaPaymentsService.createCheckoutSession),
// so their events arrive with event.account set to that account.
async function personaOwnerStripeAccountId(personaId) {
  const personaResult = await supabaseAdmin
    .from('PublicPersona')
    .select('user_id')
    .eq('id', personaId)
    .maybeSingle();
  assertSupabaseOk(personaResult, 'persona.subscription.owner_lookup_error', { personaId });
  const ownerUserId = personaResult.data?.user_id;
  if (!ownerUserId) return null;
  const accountResult = await supabaseAdmin
    .from('StripeAccount')
    .select('stripe_account_id')
    .eq('user_id', ownerUserId)
    .maybeSingle();
  assertSupabaseOk(accountResult, 'persona.subscription.account_lookup_error', { personaId });
  return accountResult.data?.stripe_account_id || null;
}

// A failed read throws, so Stripe redelivers instead of the event granting
// access to a fan the Beacon blocked.
async function isPersonaFanBlocked(personaId, fanUserId) {
  return !!await personaBlockOf(personaId, fanUserId);
}

async function personaBlockOf(personaId, fanUserId) {
  const result = await supabaseAdmin
    .from('PersonaBlock')
    .select('id, created_at')
    .eq('persona_id', personaId)
    .eq('blocked_user_id', fanUserId)
    .maybeSingle();
  assertSupabaseOk(result, 'persona.subscription.block_lookup_error', { personaId });
  return result.data || null;
}

// What customer.subscription.created decides about a persona subscription:
// `bound` when its metadata names a fan and a tier of the Beacon it names
// and, coming from a connected account, it sits on that Beacon owner's
// account; `blocked` when the Beacon has blocked that fan. A membership is
// recorded only for a bound subscription of a fan who isn't blocked.
async function personaSubscriptionBinding(subscription, stripeAccountId, operation) {
  const meta = subscription?.metadata || {};
  if (!meta.persona_id || !meta.persona_tier_id || !meta.fan_user_id) {
    return { bound: false, blocked: false };
  }
  const [tierResult, ownerAccountId, blocked] = await Promise.all([
    supabaseAdmin.from('PersonaTier').select('persona_id').eq('id', meta.persona_tier_id).maybeSingle(),
    stripeAccountId ? personaOwnerStripeAccountId(meta.persona_id) : Promise.resolve(null),
    isPersonaFanBlocked(meta.persona_id, meta.fan_user_id),
  ]);
  assertSupabaseOk(tierResult, `${operation}.tier_lookup_error`, {
    subscriptionId: subscription.id,
    personaId: meta.persona_id,
  });
  const bound = tierResult.data?.persona_id === meta.persona_id
    && (!stripeAccountId || stripeAccountId === ownerAccountId);
  return { bound, blocked };
}

// True when the Beacon or the fan a subscription names has no account any
// more: both reads succeeded and one found nobody. Nobody can have this
// membership. Missing metadata says nothing about who is gone.
async function personaSubscriptionOrphaned(meta, operation) {
  if (!meta?.persona_id || !meta?.fan_user_id) return false;
  const [persona, fan] = await Promise.all([
    supabaseAdmin.from('PublicPersona').select('id').eq('id', meta.persona_id).maybeSingle(),
    supabaseAdmin.from('User').select('id').eq('id', meta.fan_user_id).maybeSingle(),
  ]);
  assertSupabaseOk(persona, `${operation}.persona_lookup_error`, { personaId: meta.persona_id });
  assertSupabaseOk(fan, `${operation}.fan_lookup_error`, { personaId: meta.persona_id });
  return !persona.data || !fan.data;
}

const PERSONA_SUBSCRIPTION_OVER = ['canceled', 'incomplete_expired'];
// Written into the cancellation at Stripe when it is ended here because nobody
// can have the membership. So a later event still knows that its money goes back.
const NOBODY_HAS_IT = 'nobody_has_it';

// Ends a subscription nobody can have: its fan or creator is gone, or the fan
// was blocked before they had a membership. Returns from when on (ms) a payment
// on it goes back: always, if it is ended for this. If it was over already (the
// fan ended it, or the deletion of their account did), only one that came after.
// Asks Stripe how it is now: an event tells how it was, and can come days later.
async function endSubscriptionOfNobody(told, stripeAccountId, operation) {
  let subscription = told;
  if (stripeAccountId) {
    try {
      subscription = await stripe.subscriptions.retrieve(told.id, stripeAccountOpts(stripeAccountId));
    } catch (err) {
      if (err?.code !== 'resource_missing') throw err;
      return Infinity;
    }
  }
  if (PERSONA_SUBSCRIPTION_OVER.includes(subscription.status)) {
    if (subscription.cancellation_details?.comment === NOBODY_HAS_IT) return 0;
    return (subscription.ended_at || Infinity) * 1000;
  }
  await cancelPersonaSubscription(subscription.id, stripeAccountId, subscription.metadata?.persona_id, { cancellation_details: { comment: NOBODY_HAS_IT } });
  logger.info('persona.subscription.of_nobody', { subscriptionId: subscription.id, operation });
  return 0;
}

// A payment that came after the membership was over (`sinceMs`) goes back
// whole: an invoice still a draft at a block or at the deletion of an account
// (the first hour after a renewal), a checkout opened before it. One paid
// earlier, or just then, is left: that was decided when the membership ended.
// A failure throws, so the event comes again; staff hear of a refusal once.
async function givePaidAfterEndBack(invoice, stripeAccountId, sinceMs, { subscriptionId, membershipId = null }) {
  const paidAt = invoice.status_transitions?.paid_at;
  if (!stripeAccountId || !paidAt || !(paidAt * 1000 > sinceMs)) return;
  const lifecycle = require('../services/personaSubscriptionLifecycleService');
  try {
    const refund = await lifecycle.refundInvoice(invoice, { stripeAccountId, reason: 'paid_after_end' });
    logger.info('persona.invoice_paid.given_back', { invoiceId: invoice.id, subscriptionId, refundId: refund?.id || null });
  } catch (err) {
    // Nothing is left to give back, or the bank takes it back already.
    if (['charge_already_refunded', 'charge_disputed'].includes(err.code)) return;
    if (err.code === 'PAYMENT_NOT_FOUND' || lifecycle.refused(err)) {
      await lifecycle.tellStaffRefundNotMade({ id: membershipId, stripe_subscription_id: subscriptionId }, `paid_after_end:${invoice.id}`, err);
    }
    throw err;
  }
}

// The same from a subscription's created event: the payment page was still open
// when the account was deleted, or when the fan was blocked.
async function giveFirstPaymentBack(subscription, stripeAccountId, sinceMs) {
  const latest = subscription.latest_invoice;
  const invoiceId = typeof latest === 'string' ? latest : latest?.id;
  if (!stripeAccountId || !invoiceId) return;
  await givePaidAfterEndBack(await stripe.invoices.retrieve(invoiceId, stripeAccountOpts(stripeAccountId)), stripeAccountId, sinceMs, { subscriptionId: subscription.id });
}

/** How long a paid membership may take to be recorded before staff hear of it. */
const MEMBERSHIP_LATE_MS = 60 * 60 * 1000;

// Somebody pays for a membership Pantopus hasn't got: staff read it once for each
// payment. It is the only trace, so it throws when it couldn't be written.
async function tellStaffUnknownMembership(invoice, subscriptionId, stripeAccountId) {
  logger.error('persona.invoice_paid.membership_unknown', { invoiceId: invoice.id, subscriptionId });
  await require('../services/personaSubscriptionLifecycleService').tellStaff(`membership-unknown:${invoice.id}`, {
    type: 'membership_unknown',
    title: 'A member paid and has no membership',
    body: `They paid $${(invoice.amount_paid / 100).toFixed(2)} and nothing was given back. If the membership still isn't there, give the payment back at Stripe and end the subscription, or set the membership right: subscription ${subscriptionId}, account ${stripeAccountId}.`,
    metadata: { invoice_id: invoice.id },
  }, { orThrow: true });
}

// An invoice was paid on a subscription no membership here has. If nobody can
// have it, the subscription is ended and this payment goes back. If its fan and
// Beacon are both there, its created event is still on its way: this throws, so
// that Stripe sends the payment again.
async function paidForNobody(invoice, stripeAccountId) {
  if (!stripeAccountId || !(invoice.amount_paid > 0)) return;
  const operation = 'persona.invoice_paid';
  const subscription = await stripe.subscriptions.retrieve(shapes.subscriptionOf(invoice), stripeAccountOpts(stripeAccountId));
  const meta = subscription?.metadata || {};
  if (!meta.persona_id && !meta.fan_user_id) return; // the creator's own, not a membership
  if (!meta.persona_id || !meta.fan_user_id) {
    await tellStaffUnknownMembership(invoice, subscription.id, stripeAccountId);
    return;
  }
  if (!await personaSubscriptionOrphaned(meta, operation)) {
    const { bound, blocked } = await personaSubscriptionBinding(subscription, stripeAccountId, operation);
    // Its created event never writes a membership: not this Beacon's tier, or not its account.
    if (!bound) {
      await tellStaffUnknownMembership(invoice, subscription.id, stripeAccountId);
      return;
    }
    if (!blocked) {
      // Over at Stripe, and the person may have a new membership since: what was collected after that end goes back.
      if (PERSONA_SUBSCRIPTION_OVER.includes(subscription.status)) {
        await givePaidAfterEndBack(invoice, stripeAccountId, (subscription.ended_at || Infinity) * 1000, { subscriptionId: subscription.id });
        return;
      }
      // Stripe goes on sending it for about three days, and a later try can still succeed.
      if (Date.now() - (invoice.status_transitions?.paid_at || 0) * 1000 > MEMBERSHIP_LATE_MS) {
        await tellStaffUnknownMembership(invoice, subscription.id, stripeAccountId);
      }
      throw new Error(`${operation}: the membership isn't here yet`);
    }
  }
  const since = await endSubscriptionOfNobody(subscription, stripeAccountId, operation);
  await givePaidAfterEndBack(invoice, stripeAccountId, since, { subscriptionId: subscription.id });
}

// Later events find a persona subscription's membership by its id. When no
// membership has it, the event is acknowledged without a write only if
// customer.subscription.created never records one for this subscription
// (the fan is blocked, or the subscription isn't bound to the Beacon it
// names). Otherwise it throws as before, so Stripe redelivers the event
// after the created event has written the membership. One whose Beacon or
// fan is gone is ended.
async function acknowledgeUnrecordedPersonaSubscription(subscription, stripeAccountId, operation, metadata) {
  if (await personaSubscriptionOrphaned(subscription?.metadata, operation)) {
    await endSubscriptionOfNobody(subscription, stripeAccountId, operation);
    return;
  }
  const { bound, blocked } = await personaSubscriptionBinding(subscription, stripeAccountId, operation);
  if (bound && !blocked) {
    logger.error(operation, { ...metadata, error: 'no rows affected' });
    throw new Error(`${operation}: no rows affected`);
  }
  logger.info('persona.subscription.no_membership', {
    ...metadata, operation, reason: blocked ? 'blocked_fan' : 'not_bound',
  });
}

function subscriptionPriceId(subscription) {
  const price = subscription?.items?.data?.[0]?.price;
  return (typeof price === 'string' ? price : price?.id) || null;
}

// Ends a persona subscription at once on the connected account that holds
// it. One already canceled or gone counts as ended. Returns false when no
// account is known to cancel it on; other failures throw.
async function cancelPersonaSubscription(subscriptionId, stripeAccountId, personaId, details = {}) {
  const accountId = stripeAccountId || await personaOwnerStripeAccountId(personaId);
  if (!accountId) {
    logger.error('persona.subscription.cancel_no_account', { subscriptionId, personaId });
    return false;
  }
  try {
    await stripe.subscriptions.cancel(subscriptionId, details, stripeAccountOpts(accountId));
  } catch (err) {
    if (err?.code === 'resource_missing'
      || /already.*cancel|No such subscription/i.test(String(err?.message || ''))) return true;
    throw err;
  }
  logger.info('persona.subscription.canceled_for_block', { subscriptionId, personaId });
  return true;
}

// Payment states before any money was captured.
const PRE_CAPTURE_STATES = [
  PAYMENT_STATES.NONE,
  PAYMENT_STATES.SETUP_PENDING,
  PAYMENT_STATES.READY_TO_AUTHORIZE,
  PAYMENT_STATES.AUTHORIZE_PENDING,
  PAYMENT_STATES.AUTHORIZED,
  PAYMENT_STATES.AUTHORIZATION_FAILED,
  PAYMENT_STATES.CAPTURE_PENDING,
];

// The direct write a handler falls back to when transitionPaymentStatus
// refuses or fails. It moves the payment only from `fromStates`, the states
// this event may follow, so a late or redelivered event never takes a payment
// back out of a disputed, refunded, transferred or canceled state. Returns
// whether the payment was written; a read or write failure throws so Stripe
// retries.
async function fallbackPaymentWrite(paymentId, fromStates, updates, operation) {
  const result = assertSupabaseOk(await supabaseAdmin
    .from('Payment')
    .update(updates)
    .eq('id', paymentId)
    .in('payment_status', fromStates)
    .select('id'), operation, { paymentId });
  const written = Array.isArray(result?.data) ? result.data.length > 0 : !!result?.data;
  if (!written) {
    logger.warn('Payment fallback write skipped: the payment has moved past this event', {
      paymentId, operation, target: updates.payment_status,
    });
  }
  return written;
}

// checkout.session.completed — informational. The membership row is
// created by customer.subscription.created which fires alongside.
async function handlePersonaCheckoutCompleted(session) {
  if (session?.mode !== 'subscription') return;
  logger.info('persona.checkout.completed', {
    sessionId: session.id,
    subscriptionId: session.subscription,
    personaId: session.metadata?.persona_id,
  });
}

// customer.subscription.created — the canonical write path for a paid
// PersonaMembership. The handshake metadata (fan_handle, etc.) is
// pulled from subscription.metadata, NOT from anywhere on the customer
// record (Stripe customer.email could be a real email address that
// must never enter the creator-facing graph).
//
// Idempotent: if a membership already exists for (persona_id,
// fan_user_id) we update it; otherwise insert.
// P2.10 / audience-profile §6.3 — audience-zone subscription emails.
// Loaded lazily so the webhook stays testable without forcing every
// stripe-mock-driven test to also stub nodemailer.
function getEmailService() {
  // eslint-disable-next-line global-require
  return require('../services/emailService');
}

// Best-effort send. Email delivery failures must NEVER bubble out of
// a Stripe webhook handler; the webhook contract is to ack the event
// even when downstream side-effects fail. We log and continue.
async function safeSendPersonaEmail(method, args, logCtx) {
  try {
    const email = getEmailService();
    if (typeof email[method] !== 'function') return;
    await email[method](args);
  } catch (err) {
    logger.warn('persona.email_send_failed', { method, error: err.message, ...logCtx });
  }
}

// Look up the (fan email, persona display name + handle, tier name)
// triple needed for any audience-zone subscription email. Returns
// null if any piece is missing — the email skips silently in that
// case (the DB update still succeeds; an email is best-effort UX).
async function resolvePersonaEmailContext({ subscriptionId, personaId, fanUserId, tierId, fanHandle }) {
  if (!fanUserId || !personaId) return null;
  const [userRes, personaRes] = await Promise.all([
    supabaseAdmin.from('User').select('email').eq('id', fanUserId).maybeSingle(),
    supabaseAdmin.from('PublicPersona').select('handle, display_name').eq('id', personaId).maybeSingle(),
  ]);
  const toEmail = userRes?.data?.email;
  const persona = personaRes?.data;
  if (!toEmail || !persona) return null;

  let tierName = null;
  if (tierId) {
    const tierRes = await supabaseAdmin.from('PersonaTier').select('name').eq('id', tierId).maybeSingle();
    tierName = tierRes?.data?.name || null;
  }

  return {
    toEmail,
    fanHandle: fanHandle || null,
    personaHandle: persona.handle,
    personaDisplayName: persona.display_name || persona.handle,
    tierName,
    subscriptionId,
  };
}

async function resolveAudienceIdentityForSubscriptionMetadata(meta) {
  let identity = null;
  if (meta.audience_identity_id) {
    identity = await getAudienceIdentityById(meta.audience_identity_id);
    if (identity && identity.user_id !== meta.fan_user_id) {
      logger.warn('persona.subscription.audience_identity_user_mismatch', {
        audienceIdentityId: meta.audience_identity_id,
        fanUserId: meta.fan_user_id,
      });
      identity = null;
    }
  }

  if (!identity) {
    try {
      identity = await getOrCreateAudienceIdentityForUser(meta.fan_user_id, {
        preferredHandle: meta.fan_handle || null,
        displayName: meta.fan_display_name || meta.fan_handle || null,
        avatarUrl: meta.fan_avatar_url || null,
      });
    } catch (err) {
      if (err.code !== 'fan_handle_taken' || meta.audience_identity_id) throw err;
      logger.warn('persona.subscription.legacy_fan_handle_collision', {
        fanUserId: meta.fan_user_id,
        personaId: meta.persona_id,
      });
      identity = await getOrCreateAudienceIdentityForUser(meta.fan_user_id);
    }
  }

  return {
    identity,
    fanSnapshot: audienceIdentityMembershipPayload(identity),
  };
}

async function handlePersonaSubscriptionCreated(subscription, stripeAccountId = null) {
  const meta = subscription?.metadata || {};
  if (!meta.persona_id || !meta.persona_tier_id || !meta.fan_user_id) return;

  // Its payment page was still open when the fan's or the creator's account was deleted.
  if (await personaSubscriptionOrphaned(meta, 'persona.subscription.created')) {
    await giveFirstPaymentBack(subscription, stripeAccountId, await endSubscriptionOfNobody(subscription, stripeAccountId, 'persona.subscription.created'));
    return;
  }

  // The subscription must name a tier of the Beacon it names and, when it
  // comes from a connected account, sit on that Beacon owner's account.
  const { bound, blocked } = await personaSubscriptionBinding(
    subscription, stripeAccountId, 'persona.subscription.created',
  );
  if (!bound) {
    logger.warn('persona.subscription.created.binding_mismatch', {
      subscriptionId: subscription.id,
      personaId: meta.persona_id,
    });
    return;
  }
  // A fan the Beacon blocked (a chargeback or the creator) never gets a
  // membership from a checkout they opened before the block; the
  // subscription is ended instead.
  if (blocked) {
    const since = await endSubscriptionOfNobody(subscription, stripeAccountId, 'persona.subscription.created');
    logger.info('persona.subscription.created.blocked_fan', {
      subscriptionId: subscription.id,
      personaId: meta.persona_id,
    });
    await giveFirstPaymentBack(subscription, stripeAccountId, since);
    return;
  }

  const existingResult = await supabaseAdmin
    .from('PersonaMembership')
    .select('id, joined_at, stripe_subscription_id')
    .eq('persona_id', meta.persona_id)
    .eq('user_id', meta.fan_user_id)
    .maybeSingle();
  assertSupabaseOk(existingResult, 'persona.subscription.created.lookup_error', {
    subscriptionId: subscription.id,
    personaId: meta.persona_id,
  });
  const { data: existing } = existingResult;

  const { identity: audienceIdentity, fanSnapshot } =
    await resolveAudienceIdentityForSubscriptionMetadata(meta);
  const fanHandle = String(fanSnapshot.fan_handle || meta.fan_handle || '');
  const payload = {
    persona_id: meta.persona_id,
    user_id: meta.fan_user_id,
    tier_id: meta.persona_tier_id,
    audience_identity_id: audienceIdentity?.id || null,
    fan_handle: fanSnapshot.fan_handle || fanHandle,
    fan_handle_normalized: fanSnapshot.fan_handle_normalized || fanHandle.toLowerCase(),
    fan_display_name: fanSnapshot.fan_display_name || meta.fan_display_name || null,
    fan_avatar_url: fanSnapshot.fan_avatar_url || meta.fan_avatar_url || null,
    relationship_type: 'subscriber',
    status: mapSubscriptionStatus(subscription.status),
    stripe_customer_id: subscription.customer || null,
    stripe_subscription_id: subscription.id,
    ...periodColumns(shapes.periodOf(subscription)),
    cancel_at_period_end: !!subscription.cancel_at_period_end,
    trial_end: tsToIso(subscription.trial_end),
    updated_at: new Date().toISOString(),
  };
  // New subscriptions opt into Beacon updates; Stripe retries for the same
  // subscription must not undo a later user mute.
  const shouldDefaultNotificationsOn = !existing || existing.stripe_subscription_id !== subscription.id;
  if (shouldDefaultNotificationsOn) {
    payload.notification_level = 'all';
  }

  let isFirstTime = false;
  if (existing) {
    assertSupabaseRows(await supabaseAdmin
      .from('PersonaMembership')
      .update(payload)
      .eq('id', existing.id)
      .select('id'), 'persona.subscription.created.update_error', {
        subscriptionId: subscription.id,
        membershipId: existing.id,
      });
  } else {
    assertSupabaseRows(await supabaseAdmin
      .from('PersonaMembership')
      .insert({ ...payload, joined_at: new Date().toISOString() })
      .select('id'),
    'persona.subscription.created.insert_error', {
      subscriptionId: subscription.id,
      personaId: meta.persona_id,
    });
    isFirstTime = true;
  }

  logger.info('persona.subscription.created', {
    subscriptionId: subscription.id,
    personaId: meta.persona_id,
  });

  // P2.10 — send welcome email ONLY on the insert path. An update path
  // means we're replaying an event Stripe already sent us; firing the
  // welcome email twice for the same membership would be a UX bug.
  if (isFirstTime) {
    const ctx = await resolvePersonaEmailContext({
      subscriptionId: subscription.id,
      personaId: meta.persona_id,
      fanUserId: meta.fan_user_id,
      tierId: meta.persona_tier_id,
      fanHandle: fanHandle,
    });
    if (ctx) {
      await safeSendPersonaEmail('sendPersonaSubscriptionWelcomeEmail', {
        toEmail: ctx.toEmail,
        fanHandle: ctx.fanHandle,
        personaDisplayName: ctx.personaDisplayName,
        personaHandle: ctx.personaHandle,
        tierName: ctx.tierName || 'paid',
        periodEndDate: payload.current_period_end
          ? new Date(payload.current_period_end).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
          : '',
      }, { subscriptionId: subscription.id, personaId: meta.persona_id });
    }
  }
}

// customer.subscription.updated — keeps period dates, status, tier and
// cancel_at_period_end in sync. Audience-profile §7.3: cancel and
// downgrade both surface here when the Stripe state changes. The tier
// follows the price Stripe bills: a scheduled downgrade lands here when
// its phase starts, and its pending change is then cleared.
async function handlePersonaSubscriptionUpdated(subscription, stripeAccountId = null) {
  const meta = subscription?.metadata || {};
  if (!meta.persona_id) return;

  const membershipResult = await supabaseAdmin
    .from('PersonaMembership')
    .select('id, persona_id, user_id, tier_id, scheduled_tier_change_id')
    .eq('stripe_subscription_id', subscription.id);
  assertSupabaseOk(membershipResult, 'persona.subscription.updated.update_error', {
    subscriptionId: subscription.id,
  });
  const membership = (Array.isArray(membershipResult.data)
    ? membershipResult.data : [membershipResult.data])[0];
  if (!membership) {
    await acknowledgeUnrecordedPersonaSubscription(subscription, stripeAccountId,
      'persona.subscription.updated.update_error', { subscriptionId: subscription.id });
    return;
  }

  const status = mapSubscriptionStatus(subscription.status);
  const updates = {
    cancel_at_period_end: !!subscription.cancel_at_period_end,
    ...periodColumns(shapes.periodOf(subscription)),
    updated_at: new Date().toISOString(),
  };
  if (subscription.canceled_at) {
    updates.canceled_at = tsToIso(subscription.canceled_at);
  }

  const priceId = subscriptionPriceId(subscription);
  const [blocked, tierResult] = await Promise.all([
    isPersonaFanBlocked(membership.persona_id, membership.user_id),
    priceId
      ? supabaseAdmin.from('PersonaTier').select('id')
        .eq('persona_id', membership.persona_id).eq('stripe_price_id', priceId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  assertSupabaseOk(tierResult, 'persona.subscription.updated.tier_lookup_error', {
    subscriptionId: subscription.id,
  });
  // A blocked fan's membership stays as the block left it; a billing event
  // never gives the access back.
  const keepBlocked = blocked && ['active', 'past_due'].includes(status);
  if (!keepBlocked) {
    updates.status = status;
    // Access never runs ahead of the bill: the tier follows the billed
    // price even when no change was scheduled here (an upgrade whose
    // release of the old downgrade schedule failed keeps that change on
    // the membership, so the fan was shown it).
    const tier = tierResult.data;
    if (tier) {
      updates.tier_id = tier.id;
      if (membership.scheduled_tier_change_id === tier.id) {
        updates.scheduled_tier_change_id = null;
      } else if (tier.id !== membership.tier_id) {
        logger.info('persona.subscription.updated.unscheduled_tier_change', {
          subscriptionId: subscription.id, fromTierId: membership.tier_id, toTierId: tier.id,
        });
      }
    }
  }

  assertSupabaseRows(await supabaseAdmin
    .from('PersonaMembership')
    .update(updates)
    .eq('stripe_subscription_id', subscription.id)
    .select('id'),
  'persona.subscription.updated.update_error', {
    subscriptionId: subscription.id,
  });

  if (keepBlocked && !['canceled', 'incomplete_expired'].includes(subscription.status)) {
    await cancelPersonaSubscription(subscription.id, stripeAccountId, membership.persona_id);
  }

  logger.info('persona.subscription.updated', {
    subscriptionId: subscription.id, status: updates.status || 'kept_blocked',
  });
}

// customer.subscription.deleted — terminal transition. If the user
// canceled at period end (cancel_at_period_end was set), Stripe fires
// this when the period actually elapses; we mark canceled. Otherwise
// the subscription was hard-deleted (refund, dunning exhaustion) and
// we mark expired.
async function handlePersonaSubscriptionDeleted(subscription, stripeAccountId = null) {
  const meta = subscription?.metadata || {};
  if (!meta.persona_id) return;

  const status = subscription.cancel_at_period_end ? 'canceled' : 'expired';
  // One ended at once leaves no access until the end of its period, so the email names no day.
  const periodEnd = shapes.periodOf(subscription)?.end;
  const periodEndIso = subscription.ended_at && subscription.ended_at < periodEnd ? null : tsToIso(periodEnd);
  const deletedResult = assertSupabaseOk(await supabaseAdmin
    .from('PersonaMembership')
    .update({
      status,
      canceled_at: subscription.canceled_at
        ? tsToIso(subscription.canceled_at)
        : new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('stripe_subscription_id', subscription.id)
    .select('id, persona_id, user_id, tier_id, fan_handle'),
  'persona.subscription.deleted.update_error', {
    subscriptionId: subscription.id,
  });
  // The email goes to the fan the stored membership belongs to.
  const stored = (Array.isArray(deletedResult.data) ? deletedResult.data : [deletedResult.data])[0];
  if (!stored) {
    await acknowledgeUnrecordedPersonaSubscription(subscription, stripeAccountId,
      'persona.subscription.deleted.update_error', { subscriptionId: subscription.id });
    return;
  }

  logger.info('persona.subscription.deleted', {
    subscriptionId: subscription.id, status,
  });

  // P2.10 — cancellation email. Audience-zone; the body never names
  // the underlying creator.
  const ctx = await resolvePersonaEmailContext({
    subscriptionId: subscription.id,
    personaId: stored.persona_id || meta.persona_id,
    fanUserId: stored.user_id || meta.fan_user_id,
    tierId: stored.tier_id || meta.persona_tier_id,
    fanHandle: stored.fan_handle || meta.fan_handle,
  });
  if (ctx) {
    await safeSendPersonaEmail('sendPersonaSubscriptionCanceledEmail', {
      toEmail: ctx.toEmail,
      fanHandle: ctx.fanHandle,
      personaDisplayName: ctx.personaDisplayName,
      periodEndDate: periodEndIso
        ? new Date(periodEndIso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
        : '',
    }, { subscriptionId: subscription.id, personaId: meta.persona_id });
  }
}

// invoice.paid — rolls the period window forward. PersonaQuotaUsage
// entries live in the previous period's window; rolling means the
// usage-counting query (P1.5 / P1.11 / P1.12) returns 0 used in the
// new period without deleting any rows. Audience-profile §7.3 step 1.
async function handlePersonaInvoicePaid(invoice, stripeAccountId = null) {
  const subscriptionId = shapes.subscriptionOf(invoice);
  if (!subscriptionId) return;
  const membershipResult = await supabaseAdmin
    .from('PersonaMembership')
    .select('id, persona_id, user_id, tier_id, status')
    .eq('stripe_subscription_id', subscriptionId)
    .maybeSingle();
  assertSupabaseOk(membershipResult, 'persona.invoice_paid.lookup_error', {
    invoiceId: invoice.id,
    subscriptionId,
  });
  const { data: membership } = membershipResult;
  if (!membership) {
    await paidForNobody(invoice, stripeAccountId);
    return;
  }

  // A payment never gives a blocked fan their membership back; the
  // subscription is ended so it stops billing.
  const block = await personaBlockOf(membership.persona_id, membership.user_id);
  if (block) {
    await cancelPersonaSubscription(subscriptionId, stripeAccountId, membership.persona_id);
    logger.info('persona.invoice_paid.blocked_fan', {
      invoiceId: invoice.id, membershipId: membership.id,
    });
    await givePaidAfterEndBack(invoice, stripeAccountId, Date.parse(block.created_at), { subscriptionId, membershipId: membership.id });
    return;
  }
  // Over here: active again only if the subscription still runs at Stripe.
  if (stripeAccountId && ['expired', 'canceled', 'removed', 'blocked'].includes(membership.status)) {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId, stripeAccountOpts(stripeAccountId));
    if (PERSONA_SUBSCRIPTION_OVER.includes(subscription.status)) {
      await givePaidAfterEndBack(invoice, stripeAccountId, (subscription.ended_at || Infinity) * 1000, { subscriptionId, membershipId: membership.id });
      return;
    }
  }

  assertSupabaseRows(await supabaseAdmin
    .from('PersonaMembership')
    .update({
      ...periodColumns(shapes.periodPaid(invoice)),
      status: 'active',
      updated_at: new Date().toISOString(),
    })
    .eq('id', membership.id)
    .select('id'),
  'persona.invoice_paid.update_error', {
    invoiceId: invoice.id,
    membershipId: membership.id,
  });
}

// invoice.payment_failed — initial dunning state. Audience-profile
// §7.3: capabilities still work for a few days while Stripe retries;
// after retry exhaustion subscription.deleted fires.
async function handlePersonaInvoicePaymentFailed(invoice) {
  const subscriptionId = shapes.subscriptionOf(invoice);
  if (!subscriptionId) return;
  const membershipResult = await supabaseAdmin
    .from('PersonaMembership')
    .select('id, persona_id, user_id, tier_id, fan_handle')
    .eq('stripe_subscription_id', subscriptionId)
    .maybeSingle();
  assertSupabaseOk(membershipResult, 'persona.invoice_payment_failed.lookup_error', {
    invoiceId: invoice.id,
    subscriptionId,
  });
  const { data: membership } = membershipResult;
  if (!membership) return;

  assertSupabaseRows(await supabaseAdmin
    .from('PersonaMembership')
    .update({
      status: 'past_due',
      updated_at: new Date().toISOString(),
    })
    .eq('id', membership.id)
    .select('id'),
  'persona.invoice_payment_failed.update_error', {
    invoiceId: invoice.id,
    membershipId: membership.id,
  });

  // P2.10 — payment-failed email. NO dedupe yet; Stripe Smart Retries
  // can fire this multiple times. Flagged as a follow-up in
  // docs/email-firewall-audit-2026-05-08.md §6.
  const ctx = await resolvePersonaEmailContext({
    subscriptionId,
    personaId: membership.persona_id,
    fanUserId: membership.user_id,
    tierId: membership.tier_id,
    fanHandle: membership.fan_handle,
  });
  if (ctx) {
    await safeSendPersonaEmail('sendPersonaPaymentFailedEmail', {
      toEmail: ctx.toEmail,
      fanHandle: ctx.fanHandle,
      personaDisplayName: ctx.personaDisplayName,
    }, { subscriptionId, personaId: membership.persona_id });
  }
}

// The membership's subscription behind a charge an event names, or null. No
// answer from Stripe throws, so that the event comes again; what Stripe doesn't
// know is logged and passed over. The platform's own charges aren't looked up.
async function subscriptionOfEventCharge(charge, stripeAccountId, operation, metadata) {
  if (!stripeAccountId) return null;
  const opts = stripeAccountOpts(stripeAccountId);
  try {
    return await shapes.subscriptionOfCharge(stripe,
      typeof charge === 'string' ? await stripe.charges.retrieve(charge, opts) : charge, opts);
  } catch (err) {
    logger.warn(operation, { ...metadata, error: err.message });
    if (err?.code === 'resource_missing') return null;
    throw err;
  }
}

// charge.refunded — co-called from the existing case branch. The
// branch chases charge → invoice → subscription to find a persona
// membership; if none, this is a gig/marketplace refund and we leave
// it to the existing handler. Only a charge given back whole ends the
// membership, and only one of the running period: after a part (unused days for
// a missed reply) the fan keeps the access they paid for, and the subscription
// says when it ends.
async function handlePersonaChargeRefunded(charge, stripeAccountId = null) {
  if (!(charge?.refunded ?? charge?.amount_refunded >= charge?.amount)) return;
  const subscription = await subscriptionOfEventCharge(charge, stripeAccountId,
    'persona.charge_refunded.subscription_lookup_failed', { chargeId: charge.id });
  if (!subscription?.metadata?.persona_id) return;
  // An earlier month given back whole leaves this one, which is paid for. (The
  // first payment may be a little older than the period it begins.)
  const period = shapes.periodOf(subscription);
  if (period && charge.created < period.start - 60 * 60) {
    logger.info('persona.charge_refunded.earlier_period', { chargeId: charge.id, subscriptionId: subscription.id });
    return;
  }

  const refundedResult = assertSupabaseOk(await supabaseAdmin
    .from('PersonaMembership')
    .update({
      status: 'expired',
      canceled_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('stripe_subscription_id', subscription.id)
    .select('id'),
  'persona.charge_refunded.update_error', {
    chargeId: charge.id,
    subscriptionId: subscription.id,
  });
  const refundedRows = Array.isArray(refundedResult.data)
    ? refundedResult.data : refundedResult.data ? [refundedResult.data] : [];
  if (refundedRows.length === 0) {
    await acknowledgeUnrecordedPersonaSubscription(subscription, stripeAccountId,
      'persona.charge_refunded.update_error', { chargeId: charge.id, subscriptionId: subscription.id });
    return;
  }

  // Stripe would go on billing, and the next paid invoice would make the
  // membership active again. A failure throws, so the event comes again:
  // unlike after a chargeback, no block catches it later.
  if (!['canceled', 'incomplete_expired'].includes(subscription.status)) {
    await cancelPersonaSubscription(subscription.id, stripeAccountId, subscription.metadata.persona_id);
  }

  logger.info('persona.charge_refunded', {
    chargeId: charge.id, subscriptionId: subscription.id,
  });
}

// refund.failed — the member's bank sent back the refund of a membership.
// The charge and its refund are the creator's own at Stripe, so the money
// is with them; nothing here can repay it. The admins hear of it. Same
// chase as above.
async function handlePersonaRefundFailed(refund, stripeAccountId = null) {
  const chargeId = typeof refund?.charge === 'object' ? refund.charge?.id : refund?.charge;
  if (!stripeAccountId || !chargeId) return;
  const opts = stripeAccountOpts(stripeAccountId);
  let subscription = null;
  try {
    const charge = await stripe.charges.retrieve(chargeId, opts);
    subscription = await shapes.subscriptionOfCharge(stripe, charge, opts);
  } catch (err) {
    logger.error('persona.refund_failed.lookup_failed', { refundId: refund.id, chargeId, error: err.message });
    return;
  }
  if (!subscription?.metadata?.persona_id) return;

  const told = await require('../services/adminAlerts').notifyOwnRefundSentBack({
    refundId: refund.id,
    cents: refund.amount,
    forWhat: 'a membership with a creator',
    who: 'member',
    stands: "Pantopus hasn't told the member that it failed. If they asked for the refund themselves, they can't ask for it a second time there.",
    creatorAccount: stripeAccountId,
    ids: [['Subscription at Stripe', subscription.id], ['Persona in Pantopus', subscription.metadata.persona_id]],
  });
  if (!told) logger.error('persona.refund_failed.admins_not_told', { refundId: refund.id });
}

// charge.dispute.created — chargeback handling. Audience-profile
// §7.3 + §9: we expire the membership AND auto-block re-subscription
// via PersonaBlock(source='chargeback'). Same chase pattern as
// refunds: charge → invoice → subscription.
async function handlePersonaChargeDisputeCreated(dispute, stripeAccountId = null) {
  if (!dispute?.charge) return;
  const subscription = await subscriptionOfEventCharge(dispute.charge, stripeAccountId,
    'persona.dispute.subscription_lookup_failed', { disputeId: dispute.id });
  let personaId = subscription?.metadata?.persona_id;
  let fanUserId = subscription?.metadata?.fan_user_id;
  if (!personaId || !fanUserId) return;

  const membershipUpdate = assertSupabaseOk(await supabaseAdmin
    .from('PersonaMembership')
    .update({
      status: 'expired',
      canceled_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('stripe_subscription_id', subscription.id)
    .select('id, persona_id, user_id'),
  'persona.dispute.membership_update_error', {
    disputeId: dispute.id,
    subscriptionId: subscription.id,
  });
  const disputedRows = Array.isArray(membershipUpdate.data)
    ? membershipUpdate.data : membershipUpdate.data ? [membershipUpdate.data] : [];
  if (disputedRows.length === 0) {
    // A subscription with no membership is one of a fan already blocked, or
    // one whose metadata doesn't bind to a Beacon and so names no fan to block.
    await acknowledgeUnrecordedPersonaSubscription(subscription, stripeAccountId,
      'persona.dispute.membership_update_error', { disputeId: dispute.id, subscriptionId: subscription.id });
    return;
  }
  // The block names the Beacon and fan of the stored membership, which the
  // verified subscription.created event wrote; metadata can change later.
  const disputedMembership = (Array.isArray(membershipUpdate?.data)
    ? membershipUpdate.data : [membershipUpdate?.data])[0] || {};
  if (disputedMembership.persona_id && disputedMembership.user_id
    && (disputedMembership.persona_id !== personaId || disputedMembership.user_id !== fanUserId)) {
    logger.warn('persona.dispute.metadata_mismatch', { disputeId: dispute.id, subscriptionId: subscription.id });
    personaId = disputedMembership.persona_id;
    fanUserId = disputedMembership.user_id;
  }

  const blockUpsert = assertSupabaseRows(await supabaseAdmin
    .from('PersonaBlock')
    .upsert({
      persona_id: personaId,
      blocked_user_id: fanUserId,
      source: 'chargeback',
      reason: `Stripe dispute ${dispute.id}`,
    }, { onConflict: 'persona_id,blocked_user_id' })
    .select('id'),
  'persona.dispute.block_upsert_error', {
    disputeId: dispute.id,
    personaId,
    fanUserId,
  });

  const blockRows = Array.isArray(blockUpsert?.data)
    ? blockUpsert.data
    : blockUpsert?.data ? [blockUpsert.data] : [];
  const membershipRows = Array.isArray(membershipUpdate?.data)
    ? membershipUpdate.data
    : membershipUpdate?.data ? [membershipUpdate.data] : [];
  await writeIdentityAuditLog({
    actorUserId: null,
    personaId,
    targetUserId: fanUserId,
    action: 'persona_block.created',
    targetType: 'PersonaBlock',
    targetId: blockRows[0]?.id || null,
    metadata: {
      source: 'chargeback',
      dispute_id: dispute.id,
      subscription_id: subscription.id,
      membership_ids: membershipRows.map((row) => row.id).filter(Boolean),
    },
  });

  // Stripe would keep billing the disputed subscription. The cancel is
  // best effort here: should it fail, the block makes the next billing
  // event for this subscription cancel it.
  if (!['canceled', 'incomplete_expired'].includes(subscription.status)) {
    try {
      await cancelPersonaSubscription(subscription.id, stripeAccountId, personaId);
    } catch (err) {
      logger.warn('persona.dispute.cancel_failed', {
        disputeId: dispute.id, subscriptionId: subscription.id, error: err.message,
      });
    }
  }

  logger.info('persona.dispute.created', {
    disputeId: dispute.id,
    subscriptionId: subscription.id,
    personaId,
  });
}

module.exports = router;

// P1.9 test-surface export. The persona handlers run under the Stripe
// webhook signature-verification flow in production (router middleware
// at the top of this file), but unit tests need to call them directly
// against fixture event payloads. Express routers are functions, so
// attaching named exports here is a no-op in production and a clean
// import path in tests.
module.exports.personaWebhookHandlers = {
  handlePersonaCheckoutCompleted,
  handlePersonaSubscriptionCreated,
  handlePersonaSubscriptionUpdated,
  handlePersonaSubscriptionDeleted,
  handlePersonaInvoicePaid,
  handlePersonaInvoicePaymentFailed,
  handlePersonaChargeRefunded,
  handlePersonaRefundFailed,
  handlePersonaChargeDisputeCreated,
  mapSubscriptionStatus,
};
