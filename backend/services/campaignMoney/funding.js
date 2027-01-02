'use strict';

/**
 * Funding a campaign (Wave E, E-PR4): the prepaid card payment, the read slots, and the content gate.
 *
 *   draft ──/fund──▶ funding_pending ──card captured──▶ funded ──slots + content gate──▶ (dispatch: scheduled)
 *                                                          └─ gate rejects ──▶ refunded in full, cancelled
 *
 * The card payment is a platform charge for advertising: no Payment row, no Connect account, no wallet. It is
 * confirmed twice over, by POST /confirm-funding when the payment sheet closes and by Stripe's
 * payment_intent.succeeded webhook; both run `confirmFunding`, which is safe to run any number of times.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const shared = require('./shared');
const moderation = require('./moderation');
const earnGate = require('./earnGate');

const { fail, stripe, must, money } = shared;

const OPEN_INTENT = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action']);
/** A checkout nobody finished: after this long the campaign is a draft again. */
const ABANDONED_MS = 24 * 60 * 60 * 1000;

function slotsOf(campaign) {
  const price = Number(campaign.price_per_read_cents) || 0;
  return price > 0 ? Math.floor(Number(campaign.budget_total_cents || 0) / price) : 0;
}

function checkFundable(campaign) {
  const budget = Number(campaign.budget_total_cents || 0);
  const price = Number(campaign.price_per_read_cents || 0);
  if (campaign.format === 'customer_note' || campaign.audience_mode === 'own_customers') {
    throw fail(409, 'CAMPAIGN_IS_FREE', 'A note to your own customers is free: there is nothing to fund.');
  }
  if (!Number.isInteger(budget) || budget < shared.MIN_BUDGET_CENTS || budget > shared.MAX_BUDGET_CENTS) {
    throw fail(400, 'CAMPAIGN_BUDGET_INVALID',
      `A campaign's budget is between ${money(shared.MIN_BUDGET_CENTS)} and ${money(shared.MAX_BUDGET_CENTS)}.`);
  }
  if (!Number.isInteger(price) || price <= 0 || price > budget) {
    throw fail(400, 'CAMPAIGN_PRICE_INVALID', "This campaign's price per read isn't set.");
  }
}

/**
 * The 25-home floor, counted again when the campaign is paid for, where it would be delivered (its saved point, not the
 * business's pin as it is now). The apps hide Pay under it; this is what holds it, since the bill and the counts of a
 * campaign to one home would say whether that home read it.
 */
async function checkFloor(campaign) {
  const point = campaign.audience_mode === 'radius' ? parsePostGISPoint(campaign.target_location) : null;
  // eslint-disable-next-line global-require
  const limits = await require('../mailCampaigns/reach').limitsFor({
    audience_mode: campaign.audience_mode, lat: point?.latitude, lng: point?.longitude, radius_meters: campaign.target_radius_meters,
    zipcodes: campaign.target_zipcodes || [], audience_segment: campaign.audience_segment, business_user_id: campaign.business_user_id,
  });
  if (limits.below_floor) {
    throw fail(409, 'CAMPAIGN_BELOW_FLOOR', 'Your area has too few verified homes right now. Try a wider area, or send a free note to your own customers.');
  }
  if (Number(campaign.budget_total_cents) < limits.min_budget_cents) {
    throw fail(400, 'CAMPAIGN_BUDGET_INVALID', `A budget for this area starts at ${money(limits.min_budget_cents)}.`);
  }
}

async function sheetFor(campaign, intent, customerId) {
  let ephemeral = null;
  if (customerId) {
    // eslint-disable-next-line global-require
    try { ephemeral = (await require('../../stripe/stripeService').createEphemeralKey(customerId))?.secret || null; } catch (_) { /* optional */ }
  }
  return {
    campaign: { id: campaign.id, status: campaign.status },
    client_secret: intent.client_secret,
    payment_intent_id: intent.id,
    amount_cents: intent.amount,
    amount_text: money(intent.amount),
    price_per_read_cents: campaign.price_per_read_cents,
    reads: slotsOf(campaign),
    customer_id: customerId || null,
    ephemeral_key: ephemeral,
    publishable_key: process.env.STRIPE_PUBLISHABLE_KEY || null,
  };
}

/**
 * The payment sheet for a campaign's budget. One PaymentIntent per campaign: a second call (any client_request_id)
 * while the first intent can still be paid returns that intent; the same client_request_id always returns the same
 * one (Stripe idempotency key `campaign_fund:<campaign>:<client_request_id>`).
 */
async function fund({ campaign, businessId, clientRequestId }) {
  if (!['draft', 'funding_pending'].includes(campaign.status)) {
    if (campaign.funded_at) throw fail(409, 'CAMPAIGN_ALREADY_FUNDED', 'This campaign is already funded.');
    throw fail(409, 'CAMPAIGN_NOT_FUNDABLE', "This campaign can't be funded now.");
  }
  checkFundable(campaign);
  if (!process.env.STRIPE_SECRET_KEY) throw fail(503, 'PAYMENTS_UNAVAILABLE', 'Card payments are not set up here.');
  await checkFloor(campaign);

  // eslint-disable-next-line global-require
  const people = require('../../stripe/stripeService');

  if (campaign.stripe_payment_intent_id) {
    const existing = await stripe().paymentIntents.retrieve(campaign.stripe_payment_intent_id);
    if (existing.status === 'succeeded' || existing.status === 'processing') {
      const result = await confirmFunding(campaign.id);
      throw fail(409, 'CAMPAIGN_ALREADY_FUNDED', 'This campaign is already paid for.', { campaign: result.campaign });
    }
    if (OPEN_INTENT.has(existing.status) && existing.amount === Number(campaign.budget_total_cents)) {
      const row = campaign.status === 'draft'
        ? (await shared.moveCampaign(campaign.id, 'draft', 'funding_pending')) || campaign : campaign;
      return sheetFor(row, existing, await people.getOrCreateCustomer(businessId));
    }
    if (OPEN_INTENT.has(existing.status)) {
      await stripe().paymentIntents.cancel(existing.id).catch((err) => {
        // It may be paid this very moment: a second one isn't made beside it.
        logger.warn('campaignMoney.stale_intent_not_cancelled', { campaignId: campaign.id, error: err.message });
        throw fail(409, 'CAMPAIGN_PAYMENT_STARTED', "This campaign's payment is still going through. Check back in a moment.");
      });
    }
  }

  const prevIntentId = campaign.stripe_payment_intent_id || null;
  const intent = await people.withCustomer(businessId, (customer, again) => stripe().paymentIntents.create({
    amount: Number(campaign.budget_total_cents),
    currency: 'usd',
    customer,
    capture_method: 'automatic',
    automatic_payment_methods: { enabled: true },
    description: `Pantopus local mail campaign: ${String(campaign.name || '').slice(0, 120)}`,
    statement_descriptor_suffix: 'MAIL AD',
    metadata: { type: shared.FUNDING_TYPE, campaign_id: campaign.id, business_user_id: businessId },
  }, { idempotencyKey: `campaign_fund:${campaign.id}:${clientRequestId}${again ? `:${customer}` : ''}` }));
  const customerId = typeof intent.customer === 'string' ? intent.customer : intent.customer?.id;

  // Atomic compare-and-swap on stripe_payment_intent_id so two concurrent /fund calls with different clientRequestIds
  // cannot overwrite each other's PaymentIntent and orphan or double-charge the business.
  let claimQuery = supabaseAdmin.from('AdCampaign')
    .update({
      stripe_payment_intent_id: intent.id,
      status: 'funding_pending',
      metrics_dirty: true,
      updated_at: new Date().toISOString(),
    })
    .eq('id', campaign.id)
    .in('status', ['draft', 'funding_pending']);
  claimQuery = prevIntentId
    ? claimQuery.eq('stripe_payment_intent_id', prevIntentId)
    : claimQuery.is('stripe_payment_intent_id', null);
  const claimed = must(await claimQuery.select('*'), 'campaign.fund_claim');
  const row = claimed?.[0] || null;
  if (!row) {
    const latest = await shared.loadCampaign(campaign.id);
    // Same clientRequestId raced with itself: Stripe returned the winning intent; verify live state before reusing.
    if (latest?.stripe_payment_intent_id === intent.id) {
      if (latest.funded_at) throw fail(409, 'CAMPAIGN_ALREADY_FUNDED', 'This campaign is already paid for.', { campaign: latest });
      if (latest.status === 'funding_pending') {
        const current = await stripe().paymentIntents.retrieve(intent.id);
        if (current.status === 'succeeded' || current.status === 'processing') {
          const result = await confirmFunding(latest.id);
          throw fail(409, 'CAMPAIGN_ALREADY_FUNDED', 'This campaign is already paid for.', { campaign: result.campaign });
        }
        if (OPEN_INTENT.has(current.status) && current.amount === Number(latest.budget_total_cents)) {
          return sheetFor(latest, current, customerId);
        }
      }
      throw fail(409, 'CAMPAIGN_NOT_FUNDABLE', 'This campaign changed while the payment was starting. Try again.');
    }
    // Another request won the slot or changed the campaign: cancel our extra intent immediately.
    await stripe().paymentIntents.cancel(intent.id).catch(() => {});
    if (latest?.status === 'funding_pending' && latest.stripe_payment_intent_id) {
      const winner = await stripe().paymentIntents.retrieve(latest.stripe_payment_intent_id);
      if (winner.status === 'succeeded' || winner.status === 'processing') {
        const result = await confirmFunding(latest.id);
        throw fail(409, 'CAMPAIGN_ALREADY_FUNDED', 'This campaign is already paid for.', { campaign: result.campaign });
      }
      if (OPEN_INTENT.has(winner.status) && winner.amount === Number(latest.budget_total_cents)) {
        return sheetFor(latest, winner, customerId);
      }
    }
    throw fail(409, 'CAMPAIGN_NOT_FUNDABLE', 'This campaign changed while the payment was starting. Try again.');
  }
  return sheetFor(row, intent, customerId);
}

// ─── After the card is charged ─────────────────────────────────────────────

/**
 * ══ THE ONE SEAM TO DISPATCH ══ e-delivery's dispatcher (services/mailCampaigns/dispatch.js, E-PR2) plans the
 * delivery batches of a `scheduled` campaign. It never throws; when this process has no queue (or it answers a
 * refusal) the campaign stays `scheduled` and the dispatcher's own 5-minute sweep plans it.
 */
async function handOffToDispatch(campaignId) {
  // eslint-disable-next-line global-require
  const result = await require('../mailCampaigns/dispatch').scheduleCampaignDispatch(campaignId);
  if (!result?.ok) logger.warn('campaignMoney.dispatch_refused', { campaignId, code: result?.code });
  return result || { ok: false, code: 'no_answer' };
}

/** The whole budget back to the card and the campaign closed: the content gate said no. */
async function refundRejected(campaign, reasons) {
  // eslint-disable-next-line global-require
  const settlement = require('./settlement');
  const closed = await shared.moveCampaign(campaign.id, 'funded', 'settling', {
    ends_at: new Date().toISOString(),
    close_reason: 'moderation_rejected',
  });
  if (!closed) return shared.loadCampaign(campaign.id);
  logger.warn('campaignMoney.creative_rejected', { campaignId: campaign.id, reasons });
  return settlement.settleCampaign(closed, { finalStatus: 'cancelled', reason: 'moderation_rejected', reasons });
}

/** Slots, then the content gate, then dispatch; for a campaign that is `funded`. Safe to repeat. */
async function afterFunded(campaign) {
  await shared.rpc('initialize_campaign_budget_shards', {
    p_campaign_id: campaign.id,
    p_funded_cents: Number(campaign.budget_total_cents),
    p_price_per_read_cents: Number(campaign.price_per_read_cents),
    p_stripe_pi_id: campaign.stripe_payment_intent_id,
  });

  const verdict = await moderation.checkCreative(campaign);
  if (verdict.status === 'rejected') return { campaign: await refundRejected(campaign, verdict.reasons), review: 'rejected' };
  if (verdict.status === 'unchecked') return { campaign, review: 'pending' };
  // `scheduled` means: paid, slots ready, creative passed. Dispatch takes it from there.
  await shared.moveCampaign(campaign.id, 'funded', 'scheduled');
  await handOffToDispatch(campaign.id);
  return { campaign: (await shared.loadCampaign(campaign.id)) || campaign, review: 'passed' };
}

/**
 * Reads the campaign's PaymentIntent from Stripe and, once it has succeeded, records the funding and runs what
 * follows. Called by POST /confirm-funding, by the payment_intent.succeeded webhook and by the lifecycle job.
 * @returns {Promise<{ campaign: object, funding: 'funded'|'processing'|'unpaid', review?: 'passed'|'pending'|'rejected' }>}
 */
async function confirmFunding(campaignId) {
  let campaign = await shared.loadCampaign(campaignId);
  if (!campaign) throw fail(404, 'CAMPAIGN_NOT_FOUND', "That campaign isn't here.");
  if (campaign.status === 'funded') return { funding: 'funded', ...(await afterFunded(campaign)) };
  if (campaign.funded_at) return { campaign, funding: 'funded', review: campaign.status === 'cancelled' ? 'rejected' : 'passed' };
  if (campaign.status !== 'funding_pending' || !campaign.stripe_payment_intent_id) return { campaign, funding: 'unpaid' };

  const intent = await stripe().paymentIntents.retrieve(campaign.stripe_payment_intent_id);
  if (intent.metadata?.campaign_id !== campaign.id || intent.metadata?.type !== shared.FUNDING_TYPE) {
    throw fail(409, 'CAMPAIGN_PAYMENT_MISMATCH', "This payment doesn't belong to the campaign.");
  }
  if (intent.status === 'processing') return { campaign, funding: 'processing', intentStatus: intent.status, intentCreatedMs: intent.created ? intent.created * 1000 : null };
  if (intent.status !== 'succeeded') return { campaign, funding: 'unpaid', intentStatus: intent.status, intentCreatedMs: intent.created ? intent.created * 1000 : null };

  const received = Number(intent.amount_received);
  const price = Number(campaign.price_per_read_cents);
  if (!Number.isInteger(received) || received <= 0 || !(price > 0)) {
    throw fail(409, 'CAMPAIGN_PAYMENT_MISMATCH', "This payment's amount couldn't be read.");
  }
  const chargeId = typeof intent.latest_charge === 'string' ? intent.latest_charge : intent.latest_charge?.id || null;
  // The creative and the price lock here. What the card paid is the budget, whatever the draft said meanwhile.
  const terms = await earnGate.earnTermsForCampaign(campaign);
  const funded = await shared.moveCampaign(campaign.id, 'funding_pending', 'funded', {
    budget_total_cents: received,
    stripe_charge_id: chargeId,
    funded_at: new Date().toISOString(),
    earn_enabled: terms.earn_enabled,
    resident_reward_cents: terms.resident_reward_cents,
  });
  campaign = funded || await shared.loadCampaign(campaign.id);
  if (campaign.status !== 'funded') return { campaign, funding: campaign.funded_at ? 'funded' : 'unpaid' };
  logger.info('campaignMoney.funded', { campaignId: campaign.id, cents: received, earn: terms.earn_enabled });
  return { funding: 'funded', ...(await afterFunded(campaign)) };
}

/**
 * Lifecycle job: campaigns left `funded` (the gate could not run, dispatch was not installed, or a crash) get
 * another go, and checkouts abandoned for a day go back to `draft`.
 */
async function sweepFunding() {
  const out = { retried: 0, confirmed: 0, abandoned: 0 };
  const toBack = (id, status) => supabaseAdmin.from('AdCampaign')
    .update({ updated_at: new Date().toISOString() }).eq('id', id).eq('status', status);
  const waiting = must(await supabaseAdmin.from('AdCampaign').select('id')
    .eq('status', 'funded').order('updated_at', { ascending: true }).limit(25), 'funding.sweep.funded') || [];
  for (const row of waiting) {
    try {
      const result = await confirmFunding(row.id);
      out.retried += 1;
      if (result?.campaign?.status === 'funded') await toBack(row.id, 'funded');
    } catch (err) {
      logger.warn('campaignMoney.funded_retry_failed', { campaignId: row.id, error: err.message });
      await toBack(row.id, 'funded');
    }
  }
  const pending = must(await supabaseAdmin.from('AdCampaign').select('id, stripe_payment_intent_id, created_at, updated_at')
    .eq('status', 'funding_pending').order('updated_at', { ascending: true }).limit(25), 'funding.sweep.pending') || [];
  for (const row of pending) {
    try {
      const result = await confirmFunding(row.id);
      if (result.funding === 'funded') { out.confirmed += 1; continue; }
      if (result.funding === 'processing') { await toBack(row.id, 'funding_pending'); continue; }
      // Use the PaymentIntent's immutable creation timestamp (falling back to campaign created_at) so toBack()
      // rotation never resets the 24-hour abandonment clock.
      const startedMs = result.intentCreatedMs || new Date(row.created_at).getTime();
      if (result.intentStatus !== 'canceled' && Date.now() - startedMs < ABANDONED_MS) {
        await toBack(row.id, 'funding_pending');
        continue;
      }
      if (row.stripe_payment_intent_id && result.intentStatus !== 'canceled') {
        const cancelled = await stripe().paymentIntents.cancel(row.stripe_payment_intent_id).then(() => true, (err) => {
          logger.warn('campaignMoney.abandoned_intent_not_cancelled', { campaignId: row.id, error: err.message });
          return false;
        });
        if (!cancelled) { await toBack(row.id, 'funding_pending'); continue; } // It may have just been paid: look again next run.
      }
      if (await shared.moveCampaign(row.id, 'funding_pending', 'draft', { stripe_payment_intent_id: null })) out.abandoned += 1;
    } catch (err) {
      logger.warn('campaignMoney.pending_sweep_failed', { campaignId: row.id, error: err.message });
      await toBack(row.id, 'funding_pending');
    }
  }
  return out;
}

// ─── Stripe webhook hooks (stripe/stripeWebhooks.js) ───────────────────────

/** payment_intent.succeeded: true when the intent was a campaign's funding (and nothing else should handle it). */
async function stripePaymentIntentSucceeded(intent) {
  if (intent?.metadata?.type !== shared.FUNDING_TYPE || !intent.metadata.campaign_id) return false;
  const campaign = await shared.loadCampaign(intent.metadata.campaign_id);
  if (campaign && campaign.stripe_payment_intent_id !== intent.id) await settleStrayPayment(campaign, intent);
  else await confirmFunding(intent.metadata.campaign_id);
  return true;
}

/**
 * A payment that went through although the campaign had moved on to another: a campaign still waiting to be paid takes
 * it, and one already paid for gives it back in full. Safe to repeat.
 */
async function settleStrayPayment(campaign, intent) {
  if (!campaign.funded_at) {
    const taken = await shared.moveCampaign(campaign.id, ['draft', 'funding_pending'], 'funding_pending', {
      stripe_payment_intent_id: intent.id,
    }, { stripe_payment_intent_id: campaign.stripe_payment_intent_id || null });
    if (taken) { await confirmFunding(campaign.id); return; }
  }
  const refund = await stripe().refunds.create({
    payment_intent: intent.id, reason: 'duplicate', metadata: { type: 'mail_campaign_duplicate', campaign_id: campaign.id },
  }, { idempotencyKey: `campaign_duplicate_refund:${intent.id}` });
  logger.error('campaignMoney.duplicate_payment_refunded', { campaignId: campaign.id, paymentIntentId: intent.id, refundId: refund.id });
}

module.exports = { fund, confirmFunding, afterFunded, handOffToDispatch, sweepFunding, stripePaymentIntentSucceeded, slotsOf };
