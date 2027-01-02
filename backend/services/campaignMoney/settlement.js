'use strict';

/**
 * A funded campaign's life after funding (Wave E, E-PR4): pause, resume, end, running out of budget, closing 48
 * hours after the end with the unspent budget sent back to the card, chargebacks, and the hourly check that every
 * cent is accounted for.
 *
 *   scheduled → dispatching → active ⇄ paused            (dispatching and active are e-delivery's moves)
 *   active → budget_exhausted                             (no read slots left; back to active if one is released)
 *   any of those → settling                               (ends_at reached, or the business ended it)
 *   settling → completed                                  (48 hours later: reads settled, the rest refunded)
 *   any → disputed                                        (the business's bank disputed the funding charge)
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('./shared');

const { readByIds } = require('../businessMoney/shared');

const { fail, stripe, must } = shared;

const ENDABLE = ['funded', 'scheduled', 'dispatching', 'active', 'paused', 'budget_exhausted'];
const PAGE = 1000;

// ─── The business's buttons ────────────────────────────────────────────────

async function pause(campaign) {
  if (campaign.status === 'paused') return campaign;
  const row = await shared.moveCampaign(campaign.id, 'active', 'paused');
  if (!row) throw fail(409, 'CAMPAIGN_NOT_ACTIVE', 'Only a campaign that is running can be paused.');
  return row;
}

async function resume(campaign) {
  if (campaign.status === 'active') return campaign;
  if (campaign.status !== 'paused') throw fail(409, 'CAMPAIGN_NOT_PAUSED', "This campaign isn't paused.");
  if (campaign.ends_at && new Date(campaign.ends_at).getTime() <= Date.now()) {
    throw fail(409, 'CAMPAIGN_ENDED', 'This campaign has reached its end date.');
  }
  // Resumed with its item still sold out, it would only be paused again.
  const { sell_item_id: itemId, pause_when_sold_out: pauses } = campaign.creative_payload || {};
  if (pauses && itemId) {
    const remaining = require('../mailCampaigns/remaining');
    const item = await remaining.itemFor(campaign.business_user_id, itemId);
    if (!item || item.sold_out) throw fail(409, 'ITEM_SOLD_OUT', `${item?.name || 'Its item'} ${remaining.gone(item).why}. ${remaining.gone(item).todo} first, then resume.`);
  }
  const row = await shared.moveCampaign(campaign.id, 'paused', 'active');
  if (!row) throw fail(409, 'CAMPAIGN_NOT_PAUSED', "This campaign isn't paused.");
  return row;
}

/**
 * Takes an ended campaign's mail back: every live piece nobody clipped leaves its shelf, and one whose morning hasn't
 * come is never delivered (suppressed, so it isn't counted as delivered or toward the household's week). A clipped
 * coupon stays the household's until it expires. Safe to repeat.
 */
async function withdrawUnclipped(campaignId) {
  const nowIso = new Date().toISOString();
  const { data: live, error: checkError } = await supabaseAdmin.from('CampaignDelivery').select('id')
    .eq('campaign_id', campaignId).in('status', ['scheduled', 'delivered', 'opened', 'verified_read'])
    .is('clipped_at', null).gt('expires_at', nowIso).limit(1);
  if (checkError) must({ error: checkError }, 'withdraw.check');
  if (!live || live.length === 0) return;
  const pieces = (fields) => supabaseAdmin.from('CampaignDelivery').update(fields).eq('campaign_id', campaignId)
    .in('status', ['scheduled', 'delivered', 'opened', 'verified_read']).is('clipped_at', null);
  must(await pieces({ status: 'suppressed', dismissed_at: nowIso }).gt('deliver_at', nowIso), 'withdraw.waiting');
  must(await pieces({ status: 'expired' }).lte('deliver_at', nowIso).gt('expires_at', nowIso), 'withdraw.delivered');
}

/**
 * Ends a campaign now. Its reads stop being billed at once and its mail leaves the shelves, but for coupons already
 * clipped; what is unspent goes back to the card 48 hours later. `reason`: why we ended it, not the business (its area
 * fell under the 25-home floor before delivery), so nothing is kept from the refund.
 */
async function end(campaign, { reason = null } = {}) {
  if (['settling', 'completed', 'cancelled'].includes(campaign.status)) return campaign;
  const now = new Date();
  const endsAt = campaign.ends_at && new Date(campaign.ends_at) < now ? campaign.ends_at : now.toISOString();
  const fields = { ends_at: endsAt, ...(reason ? { close_reason: reason } : {}) };
  const row = await shared.moveCampaign(campaign.id, ENDABLE, 'settling', fields);
  if (!row) throw fail(409, 'CAMPAIGN_NOT_RUNNING', "This campaign isn't running, so there is nothing to end.");
  // Not now, then at the next settlement run (sweepSettlements), which also catches a delivery chunk still being written.
  await withdrawUnclipped(row.id).catch((err) => logger.warn('campaignMoney.mail_not_withdrawn', { campaignId: row.id, error: err.message }));
  return row;
}

// ─── The ledger, added up ──────────────────────────────────────────────────

/** Every ledger row of a campaign added up by type: { [type]: { count, cents } }, exact. */
async function ledgerSums(campaignId) {
  const sums = {};
  for (let from = 0; ; from += PAGE) {
    const rows = must(await supabaseAdmin.from('CampaignLedgerEntry').select('entry_type, amount_cents')
      .eq('campaign_id', campaignId).order('created_at', { ascending: true }).order('id', { ascending: true })
      .range(from, from + PAGE - 1), 'ledger.sums') || [];
    for (const row of rows) {
      const sum = sums[row.entry_type] || (sums[row.entry_type] = { count: 0, cents: 0 });
      sum.count += 1;
      sum.cents += Number(row.amount_cents);
    }
    if (rows.length < PAGE) break;
  }
  return sums;
}

/**
 * The conservation identity for one campaign, to the cent:
 *   funded = left in the shards + reads waiting (reserved, not yet settled or released) + reads settled + refunded
 * `drift_cents` is funded minus the right-hand side; anything but 0 is a bug.
 */
async function balanceOf(campaignId) {
  const [sums, shards, sent] = await Promise.all([ledgerSums(campaignId), shared.shardTotals(campaignId),
    shared.ledgerRows(campaignId, ['unspent_refunded'])]);
  const fee = sent.reduce((sum, row) => sum + (Number(row.metadata?.cancellation_fee_cents) || 0), 0);
  const cents = (type) => sums[type]?.cents || 0;
  const funded = cents('funded');
  const settled = cents('read_settled');
  const released = cents('read_released_fraud');
  const pending = cents('read_reserved') - settled - released;
  const refunded = cents('unspent_refund_pending');
  return {
    funded_cents: funded,
    shards_remaining_cents: shards.remaining_cents,
    shards_remaining_slots: shards.remaining_slots,
    reserved_pending_cents: pending,
    settled_spent_cents: settled,
    released_cents: released,
    unspent_refunded_cents: refunded,
    refund_confirmed_cents: cents('unspent_refunded'),
    /** Kept under the refund floor (an untouched campaign ended within the hour); the rest of `unspent` went back. */
    cancellation_fee_cents: fee,
    reads_reserved: sums.read_reserved?.count || 0,
    reads_settled: sums.read_settled?.count || 0,
    reads_released: sums.read_released_fraud?.count || 0,
    drift_cents: funded - (shards.remaining_cents + pending + settled + refunded),
  };
}

// ─── Closing a campaign ────────────────────────────────────────────────────

async function ledgerPages(campaignId, types) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const rows = must(await supabaseAdmin.from('CampaignLedgerEntry')
      .select('id, entry_type, amount_cents, delivery_id, earn_transaction_id')
      .eq('campaign_id', campaignId).in('entry_type', types)
      .order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, from + PAGE - 1), 'ledger.pages') || [];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

/** Reads that were reserved and never settled or released become settled: Pantopus's ad revenue for the campaign. */
async function settleReservedReads(campaign) {
  const rows = await ledgerPages(campaign.id, ['read_reserved', 'read_settled', 'read_released_fraud']);
  const keyOf = (row) => row.delivery_id || row.earn_transaction_id || row.id;
  const done = new Set(rows.filter((row) => row.entry_type !== 'read_reserved').map(keyOf));
  const open = rows.filter((row) => row.entry_type === 'read_reserved' && !done.has(keyOf(row)));
  for (let i = 0; i < open.length; i += 500) {
    const batch = open.slice(i, i + 500).map((row) => ({
      campaign_id: campaign.id,
      entry_type: 'read_settled',
      amount_cents: row.amount_cents,
      direction: 'debit',
      delivery_id: row.delivery_id,
      earn_transaction_id: row.earn_transaction_id,
      idempotency_key: `read_settled:${keyOf(row)}`,
      metadata: { resident_reward_cents: 0, pantopus_ad_revenue_cents: Number(row.amount_cents) },
    }));
    must(await supabaseAdmin.from('CampaignLedgerEntry')
      .upsert(batch, { onConflict: 'idempotency_key', ignoreDuplicates: true }), 'ledger.settle_reads');
  }
  return open.length;
}

/**
 * The cents to send back. The RPC zeroes the shards, writes `unspent_refund_pending` and stamps `settled_at`; it
 * refuses while a resident reward is still pending, and answers the same cents when it already ran.
 */
async function unspentCents(campaign) {
  const [pending] = await shared.ledgerRows(campaign.id, ['unspent_refund_pending']);
  if (pending) return Number(pending.amount_cents);
  const data = await shared.rpc('settle_campaign_unspent_budget', { p_campaign_id: campaign.id });
  const cents = shared.rpcNumber(data, ['refund_cents']);
  if (cents == null || cents < 0) throw fail(503, 'CAMPAIGN_MONEY_UNAVAILABLE', "The unspent budget couldn't be read.");
  return cents;
}

/** A campaign ended this soon after funding, with nothing spent, is "untouched" (spec 4A, refund-fee note). */
const UNTOUCHED_WINDOW_MS = 60 * 60 * 1000;
const UNTOUCHED_FEE_CENTS = 100;
const FREE_REFUND_EVERY_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The refund floor (spec 4A): Stripe keeps its card fee on a refund, so a business that funds a campaign and ends
 * it within an hour with nothing spent gets one such refund in full per 30 days; after that Pantopus keeps $1.00 of
 * each. Never applies to a campaign that had a billed read, ran longer, or was refunded by the content gate.
 *
 * `at` is the moment the decision is anchored to (the campaign's settled_at once its budget is closed), so a retry
 * always decides the same way.
 * @returns {Promise<{ fee_cents: number, free_untouched_refund: boolean }>}
 */
async function untouchedRefundTerms(campaign, cents, reason, at) {
  const none = { fee_cents: 0, free_untouched_refund: false };
  if (reason !== 'campaign_closed' || cents <= 0 || !campaign.funded_at || !campaign.ends_at) return none;
  if (cents !== Number(campaign.budget_total_cents) || cents <= UNTOUCHED_FEE_CENTS) return none;
  if (new Date(campaign.ends_at).getTime() - new Date(campaign.funded_at).getTime() > UNTOUCHED_WINDOW_MS) return none;
  const others = must(await supabaseAdmin.from('AdCampaign').select('id')
    .eq('business_user_id', campaign.business_user_id).not('funded_at', 'is', null).neq('id', campaign.id)
    .order('funded_at', { ascending: false }).limit(500), 'refund_floor.campaigns') || [];
  let usedFree = false;
  if (others.length > 0) {
    const atMs = new Date(at || Date.now()).getTime();
    const prior = await readByIds(others.map((row) => row.id), (ids) => supabaseAdmin.from('CampaignLedgerEntry').select('id')
      .in('campaign_id', ids).eq('entry_type', 'unspent_refunded')
      .contains('metadata', { free_untouched_refund: true })
      .gte('created_at', new Date(atMs - FREE_REFUND_EVERY_MS).toISOString()).lt('created_at', new Date(atMs).toISOString())
      .limit(1));
    usedFree = prior.length > 0;
  }
  return usedFree
    ? { fee_cents: UNTOUCHED_FEE_CENTS, free_untouched_refund: false }
    : { fee_cents: 0, free_untouched_refund: true };
}

/** A refund the bank turned down is sent again a day later, this many times at most. */
const MAX_REFUND_RETRIES = 2;
const REFUND_RETRY_MS = 24 * 60 * 60 * 1000;
const refusedByBank = (refund) => refund.status === 'failed' || refund.status === 'canceled';
const refundExhaustedAlerted = new Map();
const REFUND_ALERT_COOLDOWN_MS = 6 * 60 * 60 * 1000;

/**
 * The Stripe refund of the unspent budget (deterministic idempotency key), less the refund-floor fee if one applies.
 * Nothing to send answers done.
 */
async function refundUnspent(campaign, cents, reason) {
  if (cents <= 0) return { refund: null, done: true, fee: 0, reason };
  const terms = await untouchedRefundTerms(campaign, cents, reason, campaign.settled_at);
  const amount = cents - terms.fee_cents;
  const createRefund = async (attempt, retryOf) => {
    const idempotencyKey = retryOf
      ? `campaign_unspent_refund:${campaign.id}:retry:${retryOf}`
      : `campaign_unspent_refund:${campaign.id}`;
    const created = await stripe().refunds.create({
      payment_intent: campaign.stripe_payment_intent_id,
      amount,
      reason: 'requested_by_customer',
      metadata: {
        type: 'mail_campaign_unspent',
        campaign_id: campaign.id,
        why: reason,
        fee_cents: String(terms.fee_cents),
        free_untouched_refund: String(terms.free_untouched_refund),
        attempt: String(attempt),
      },
    }, { idempotencyKey });
    must(await supabaseAdmin.from('AdCampaign').update({ stripe_unspent_refund_id: created.id })
      .eq('id', campaign.id), 'campaign.refund_id');
    return created;
  };

  let refund = null;
  if (campaign.stripe_unspent_refund_id) {
    refund = await stripe().refunds.retrieve(campaign.stripe_unspent_refund_id);
    if (refusedByBank(refund)) {
      const attempt = Number(refund.metadata?.attempt) || 0;
      logger.error('campaignMoney.unspent_refund_failed', { campaignId: campaign.id, refundId: refund.id, status: refund.status, attempt });
      if (attempt < MAX_REFUND_RETRIES) {
        // A bank that has just said no says it again: the next try waits a day.
        if (Date.now() - Number(refund.created) * 1000 < REFUND_RETRY_MS) return { refund, done: false, fee: terms.fee_cents, reason };
        refund = await createRefund(attempt + 1, refund.id);
      } else {
        const lastAlertAt = refundExhaustedAlerted.get(campaign.id) || 0;
        if (Date.now() - lastAlertAt >= REFUND_ALERT_COOLDOWN_MS) {
          refundExhaustedAlerted.set(campaign.id, Date.now());
          if (refundExhaustedAlerted.size > 500) refundExhaustedAlerted.delete(refundExhaustedAlerted.keys().next().value);
          // eslint-disable-next-line global-require
          const { sendAlert, SEVERITY } = require('../alertingService');
          await sendAlert({
            severity: SEVERITY.CRITICAL,
            title: 'Campaign unspent budget refund failed repeatedly',
            message: `Campaign ${campaign.id} unspent refund ${refund.id} ended as ${refund.status} after ${attempt + 1} attempts.`,
            metadata: { campaignId: campaign.id, refundId: refund.id, status: refund.status, cents },
            dedup_key: `campaign-refund-failed:${campaign.id}`,
          }).catch(() => {});
        }
        return { refund, done: false, fee: terms.fee_cents, reason };
      }
    }
  } else {
    refund = await createRefund(0, null);
  }
  if (refusedByBank(refund)) {
    logger.error('campaignMoney.unspent_refund_failed', { campaignId: campaign.id, refundId: refund.id, status: refund.status });
    return { refund, done: false, fee: terms.fee_cents, reason };
  }
  // A card refund is `succeeded` at once; a bank debit's can be `pending` for days. Either way it is on its way.
  if (refund.status !== 'succeeded') return { refund, done: false, fee: terms.fee_cents, reason };
  // Record the exact amount and terms Stripe refunded (even if retrieved on a later retry).
  const refundedAmount = Number(refund.amount) > 0 ? Number(refund.amount) : amount;
  const actualReason = refund.metadata?.why || reason;
  const actualFee = refund.metadata?.fee_cents != null
    ? Number(refund.metadata.fee_cents)
    : Math.max(0, cents - refundedAmount);
  const actualFree = refund.metadata?.free_untouched_refund != null
    ? refund.metadata.free_untouched_refund === 'true'
    : terms.free_untouched_refund;
  await shared.writeLedger({
    campaign_id: campaign.id, entry_type: 'unspent_refunded', amount_cents: Math.max(1, refundedAmount), direction: 'debit',
    stripe_ref: refund.id, idempotency_key: `unspent_refunded:${campaign.id}`,
    metadata: { reason: actualReason, cancellation_fee_cents: actualFee, free_untouched_refund: actualFree },
  });
  return { refund, done: true, fee: actualFee, reason: actualReason };
}

/**
 * Closes a `settling` campaign: resident rewards cleared, the remaining reads settled, the unspent budget refunded,
 * then `completed` (or `cancelled` after a content-gate or below-floor refund). Safe to repeat; a step that can't
 * finish leaves the campaign `settling` for the next run.
 */
async function settleCampaign(campaign, { finalStatus = null, reason = null, reasons = [] } = {}) {
  if (campaign.status !== 'settling') return campaign;
  const effectiveReason = reason || campaign.close_reason || 'campaign_closed';
  let targetStatus = finalStatus || (['moderation_rejected', 'below_floor'].includes(effectiveReason) ? 'cancelled' : 'completed');
  // A free note was never paid for: there is no budget to settle or refund, so it just closes.
  if (!campaign.funded_at) {
    return (await shared.moveCampaign(campaign.id, 'settling', targetStatus, { settled_at: new Date().toISOString() }))
      || (await shared.loadCampaign(campaign.id)) || campaign;
  }
  // eslint-disable-next-line global-require
  const earn = require('./earn');
  const rewards = await earn.settleCampaignRewards(campaign.id);
  if (rewards.pending > 0) {
    logger.info('campaignMoney.settle_waits_for_rewards', { campaignId: campaign.id, pending: rewards.pending });
    return campaign;
  }
  // Confirm zero pending rewards remain before settling reserved reads as ad revenue.
  const { count: stillPending, error: pendingErr } = await supabaseAdmin.from('EarnTransaction')
    .select('id', { count: 'exact', head: true })
    .eq('campaign_id', campaign.id).in('status', ['pending', 'verified', 'under_review']);
  if (pendingErr) must({ error: pendingErr }, 'settlement.pending_check');
  if ((stillPending || 0) > 0) {
    logger.info('campaignMoney.settle_waits_for_rewards', { campaignId: campaign.id, pending: stillPending });
    return campaign;
  }
  // Run unspentCents (which acquires FOR UPDATE on AdCampaign and stamps settled_at) BEFORE settleReservedReads so no
  // in-flight read holding FOR KEY SHARE can commit a new read_reserved after settleReservedReads has finished.
  const cents = await unspentCents(campaign);
  await settleReservedReads(campaign);
  // Reloaded: the RPC stamped settled_at, which anchors the refund-floor decision.
  const closing = (await shared.loadCampaign(campaign.id)) || campaign;
  const { refund, done, fee, reason: refundReason } = await refundUnspent(closing, cents, effectiveReason);
  if (!done) return (await shared.loadCampaign(campaign.id)) || campaign;
  // A content-gate or below-floor refund that was still pending when first tried closes as `cancelled` here too.
  const finalReason = refund?.metadata?.why || refundReason || effectiveReason;
  if (['moderation_rejected', 'below_floor'].includes(finalReason)) targetStatus = 'cancelled';
  // eslint-disable-next-line global-require
  await require('./metrics').rollupCampaign(campaign.id).catch(() => {});
  const closed = await shared.moveCampaign(campaign.id, 'settling', targetStatus, { settled_at: new Date().toISOString() });
  if (closed) {
    logger.info('campaignMoney.settled', { campaignId: campaign.id, refundCents: cents - fee, feeCents: fee, refundId: refund?.id || null, finalStatus: targetStatus, reason: finalReason, reasons });
    notifyClosed(closed, cents - fee, targetStatus, fee, finalReason).catch(() => {});
    // eslint-disable-next-line global-require
    await require('./statement').fileStatement(closed);
  }
  return closed || (await shared.loadCampaign(campaign.id)) || campaign;
}

/** Tells the business's primary owner the campaign closed and what went back to the card. Best effort. */
async function notifyClosed(campaign, refundCents, finalStatus, feeCents = 0, reason = 'campaign_closed') {
  // eslint-disable-next-line global-require
  const ownerId = await require('../../utils/businessPermissions').getBusinessPrimaryOwnerId(campaign.business_user_id);
  if (!ownerId) return;
  // eslint-disable-next-line global-require
  const { createNotification } = require('../notificationService');
  const rejected = finalStatus === 'cancelled';
  const belowFloor = reason === 'below_floor';
  await createNotification({
    userId: ownerId,
    type: 'business_mail_campaign',
    title: rejected ? "Your mail campaign wasn't sent" : 'Your mail campaign is closed',
    body: belowFloor
      ? `"${campaign.name}" wasn't sent because the area dropped below 25 verified homes before delivery. ${shared.money(refundCents)} is on its way back to your card.`
      : (rejected
        ? `"${campaign.name}" didn't pass our content check, so nothing was sent. ${shared.money(refundCents)} is on its way back to your card.`
        : (refundCents > 0
          ? `"${campaign.name}" has closed. ${shared.money(refundCents)} of unspent budget is on its way back to your card.`
            + (feeCents > 0 ? ` ${shared.money(feeCents)} was kept: it was ended within an hour of funding with nothing spent, and one such refund in full is free every 30 days.` : '')
          : `"${campaign.name}" has closed. Its whole budget was used.`)),
    icon: '✉️',
    link: `/app/businesses/${campaign.business_user_id}/dashboard?tab=mail`,
    metadata: { campaign_id: campaign.id, business_id: campaign.business_user_id, refund_cents: refundCents },
    idempotencyKey: `mail_campaign_closed:${campaign.id}`,
  });
}

// ─── Jobs ──────────────────────────────────────────────────────────────────

/** Campaigns that reached their end date, ran out of slots, got a slot back, or sold out of what they are about. */
async function sweepLifecycle() {
  const out = { ended: 0, exhausted: 0, reopened: 0, sold_out: 0 };
  const nowIso = new Date().toISOString();
  const due = must(await supabaseAdmin.from('AdCampaign').select('id')
    .in('status', ['scheduled', 'dispatching', 'active', 'paused', 'budget_exhausted'])
    .or(shared.OURS).lte('ends_at', nowIso).limit(100), 'lifecycle.due') || [];
  for (const row of due) {
    if (await shared.moveCampaign(row.id, ['scheduled', 'dispatching', 'active', 'paused', 'budget_exhausted'], 'settling')) out.ended += 1;
  }
  const running = must(await supabaseAdmin.from('AdCampaign').select('id, status')
    .in('status', ['active', 'budget_exhausted']).not('funded_at', 'is', null).limit(200), 'lifecycle.running') || [];
  for (const row of running) {
    const { shards, remaining_slots: slots } = await shared.shardTotals(row.id);
    if (shards === 0) continue;
    if (row.status === 'active' && slots === 0) {
      if (await shared.moveCampaign(row.id, 'active', 'budget_exhausted')) out.exhausted += 1;
    } else if (row.status === 'budget_exhausted' && slots > 0) {
      if (await shared.moveCampaign(row.id, 'budget_exhausted', 'active')) out.reopened += 1;
    }
  }
  out.sold_out = await require('../mailCampaigns/remaining').pauseSoldOut();
  return out;
}

/**
 * Campaigns whose 48 hours after the end have passed (or that never had a read): close them. The one looked at longest
 * ago goes first, and one that isn't closed goes to the back, so campaigns that can't close never keep others waiting.
 */
async function sweepSettlements() {
  const out = { settled: 0, waiting: 0, failed: 0 };
  const rows = must(await supabaseAdmin.from('AdCampaign').select('*')
    .eq('status', 'settling').order('updated_at', { ascending: true }).limit(50), 'settlement.due') || [];
  const cutoff = Date.now() - shared.CLEARING_MS;
  const toBack = (id) => supabaseAdmin.from('AdCampaign').update({ updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'settling');
  for (const campaign of rows) {
    try {
      await withdrawUnclipped(campaign.id);
      const due = new Date(campaign.ends_at || campaign.updated_at).getTime() <= cutoff
        || (await shared.ledgerCount(campaign.id, 'read_reserved')) === 0;
      const after = due ? await settleCampaign(campaign) : campaign;
      if (after.status === 'completed' || after.status === 'cancelled') out.settled += 1;
      else { out.waiting += 1; await toBack(campaign.id); }
    } catch (err) {
      out.failed += 1;
      logger.error('campaignMoney.settlement_failed', { campaignId: campaign.id, error: err.message });
      await toBack(campaign.id);
    }
  }
  return out;
}

/** The hourly conservation check over every campaign that holds money or closed in the last week. */
async function reconcile() {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const [holding, closed] = await Promise.all([
    supabaseAdmin.from('AdCampaign').select('id, status').in('status', shared.HOLDING).not('funded_at', 'is', null).limit(500),
    supabaseAdmin.from('AdCampaign').select('id, status').in('status', ['completed', 'cancelled'])
      .not('funded_at', 'is', null).gte('settled_at', weekAgo).limit(500),
  ]);
  const rows = [...(must(holding, 'reconcile.holding') || []), ...(must(closed, 'reconcile.closed') || [])];
  const drifted = [];
  for (const row of rows) {
    try {
      const balance = await balanceOf(row.id);
      // `funded` and still waiting for its slots: nothing to add up yet.
      if (balance.funded_cents === 0 && row.status === 'funded') continue;
      const closedShort = ['completed', 'cancelled'].includes(row.status)
        && (balance.shards_remaining_cents !== 0 || balance.reserved_pending_cents !== 0
          || balance.refund_confirmed_cents + balance.cancellation_fee_cents !== balance.unspent_refunded_cents);
      if (balance.drift_cents !== 0 || closedShort) {
        drifted.push({ campaign_id: row.id, status: row.status, ...balance });
        logger.error('campaignMoney.conservation_drift', { campaignId: row.id, status: row.status, ...balance });
      }
    } catch (err) {
      logger.warn('campaignMoney.reconcile_failed', { campaignId: row.id, error: err.message });
    }
  }
  return { checked: rows.length, drifted };
}

// ─── Stripe webhook hooks (stripe/stripeWebhooks.js) ───────────────────────

/**
 * The campaign a Stripe charge or PaymentIntent funded, or null (and null before the columns exist). Throws when it
 * can't be read, so Stripe sends the event again: a disputed campaign is never left running.
 */
async function campaignForCharge({ chargeId, paymentIntentId }) {
  for (const [column, value] of [['stripe_charge_id', chargeId], ['stripe_payment_intent_id', paymentIntentId]]) {
    if (!value) continue;
    const result = await supabaseAdmin.from('AdCampaign').select('*').eq(column, value).limit(1).maybeSingle();
    if (['42703', '42P01', 'PGRST204', 'PGRST205'].includes(result.error?.code)) return null;
    const data = must(result, 'campaign.for_charge');
    if (data) return data;
  }
  return null;
}

// eslint-disable-next-line global-require -- the desk reads a campaign's numbers, and needs this folder for that
const disputeDesk = () => require('../disputeDesk');
const idOf = (value) => (typeof value === 'string' ? value : value?.id || null);

/** A dispute that came back after its end is in the books once more: what comes since then has keys of its own. */
const since = (dispute, note, seconds) => (note?.id === dispute.id && note.grown_at && (!seconds || seconds * 1000 >= Date.parse(note.grown_at)) ? `:${Date.parse(note.grown_at)}` : '');
/** After a move that found nothing: throws when the note isn't `said` anymore, so that Stripe sends the event again (disputeDesk.onlyWhile). */
async function stillSaid(campaignId, said) {
  const now = await shared.loadCampaign(campaignId);
  if (said && now && !disputeDesk().says(now.dispute, said)) throw new Error('The dispute changed while this event was handled');
  return now;
}

/** charge.dispute.created: the campaign freezes; pending resident rewards stay pending until the bank decides. */
async function stripeDisputeCreated(dispute, connectedAccount, seconds) {
  if (connectedAccount) return false;
  let campaign = await campaignForCharge({ chargeId: idOf(dispute.charge), paymentIntentId: idOf(dispute.payment_intent) });
  if (!campaign) return false;
  const { note } = await disputeDesk().record('AdCampaign', campaign, dispute, seconds);
  // Another event of it may have ended or frozen it since it was read.
  campaign = (await shared.loadCampaign(campaign.id)) || campaign;
  const again = since(dispute, note, seconds);
  // Frozen already: then its hold is in the books.
  const fresh = !(again && campaign.status === 'disputed') && await shared.writeLedger({
    campaign_id: campaign.id, entry_type: 'dispute_hold', amount_cents: Math.max(1, Number(dispute.amount) || 1),
    direction: 'debit', stripe_ref: dispute.id, idempotency_key: `dispute_hold:${dispute.id}${again}`,
    metadata: { previous_status: campaign.status, reason: dispute.reason || null },
  });
  // This event came after the one that ended it: the books have both, and the campaign stays where that end put it. A lost one is frozen
  // all the same: the bank can open and decide at once, and its "closed" settles the rest.
  if (note?.id === dispute.id && disputeDesk().isClosed(note.status) && note.status !== 'lost') return true;
  // The admins hear of it, once. Not waited for: one that fails goes out with the next payment check.
  if (disputeDesk().noticeDue(note)) disputeDesk().tell('AdCampaign', campaign.id);
  const said = note?.id === dispute.id ? note : null;
  const moved = await shared.moveCampaign(campaign.id, shared.HOLDING, 'disputed', {}, disputeDesk().onlyWhile(said));
  logger.warn('campaignMoney.disputed', { campaignId: campaign.id, disputeId: dispute.id, cents: dispute.amount, status: campaign.status });
  if (!moved) {
    // Reload to distinguish a concurrent duplicate dispute webhook (already 'disputed') from a genuine post-settlement chargeback.
    const current = await stillSaid(campaign.id, said);
    if (fresh && current && current.status !== 'disputed') {
      // eslint-disable-next-line global-require
      const { sendAlert, SEVERITY } = require('../alertingService');
      await sendAlert({
        severity: SEVERITY.CRITICAL,
        title: 'Post-settlement campaign chargeback received',
        message: `Dispute ${dispute.id} (${shared.money(dispute.amount)}) opened on ${current.status} campaign ${campaign.id}.`,
        metadata: { campaignId: campaign.id, disputeId: dispute.id, previousStatus: current.status, cents: dispute.amount },
        dedup_key: `campaign-post-settlement-dispute:${dispute.id}`,
      }).catch(() => {});
    }
  }
  return true;
}

/**
 * charge.dispute.updated: what the bank says now is kept for the dispute desk. An open one freezes the
 * campaign as "created" does, when that hasn't come yet or the bank's first question had ended.
 */
async function stripeDisputeUpdated(dispute, connectedAccount, seconds) {
  if (connectedAccount) return false;
  let campaign = await campaignForCharge({ chargeId: idOf(dispute.charge), paymentIntentId: idOf(dispute.payment_intent) });
  if (!campaign) return false;
  if (disputeDesk().isClosed(dispute.status)) return true;
  const { note } = await disputeDesk().record('AdCampaign', campaign, dispute, seconds);
  // "closed" may have put it back since it was read.
  campaign = (await shared.loadCampaign(campaign.id)) || campaign;
  if (note?.id === dispute.id && !disputeDesk().isClosed(note.status) && campaign.status !== 'disputed') return stripeDisputeCreated(dispute, connectedAccount, seconds);
  return true;
}

/**
 * charge.dispute.closed: won puts the campaign back where it was, and so does an inquiry that closed without becoming a
 * dispute (no money moved); lost ends it, zeroes shards, and rejects what was pending.
 */
async function stripeDisputeClosed(dispute, connectedAccount, seconds) {
  if (connectedAccount) return false;
  const campaign = await campaignForCharge({ chargeId: idOf(dispute.charge), paymentIntentId: idOf(dispute.payment_intent) });
  if (!campaign) return false;
  const told = await disputeDesk().record('AdCampaign', campaign, dispute, seconds);
  // The bank went on after this end: an inquiry became a dispute, or it opened the dispute again.
  if (!(await disputeDesk().stillEnds('AdCampaign', campaign, dispute, told))) return true;
  if (dispute.status === 'won' || dispute.status === 'warning_closed') {
    const holds = await shared.ledgerRows(campaign.id, ['dispute_hold']);
    const hold = holds.filter((row) => row.stripe_ref === dispute.id).pop() || holds[0];
    const before = told.note?.frozen_from || hold?.metadata?.previous_status;
    const ended = campaign.ends_at && new Date(campaign.ends_at).getTime() <= Date.now();
    const back = !before || ended || !shared.HOLDING.includes(before) ? 'settling' : before;
    const said = told.note?.id === dispute.id ? { id: dispute.id, status: dispute.status } : null;
    if (!(await shared.moveCampaign(campaign.id, 'disputed', back, {}, disputeDesk().onlyWhile(said)))) await stillSaid(campaign.id, said);
    await shared.writeLedger({
      campaign_id: campaign.id, entry_type: 'dispute_reversed', amount_cents: Math.max(1, Number(dispute.amount) || 1),
      direction: 'credit', stripe_ref: dispute.id, idempotency_key: `dispute_reversed:${dispute.id}${since(dispute, told.note, seconds)}`, metadata: {},
    });
  } else if (dispute.status === 'lost') {
    // Guard against out-of-order webhooks where dispute.closed arrives before dispute.created moved the campaign out of HOLDING.
    await shared.moveCampaign(campaign.id, shared.HOLDING, 'disputed');
    // It stays `disputed`, as nothing is left to settle; why says that the bank has decided (resultsPage).
    must(await supabaseAdmin.from('AdCampaign').update({ close_reason: shared.DISPUTE_LOST }).eq('id', campaign.id).eq('status', 'disputed'), 'dispute.lost');
    // eslint-disable-next-line global-require
    await require('./earn').rejectPendingForCampaign(campaign.id, 'campaign_disputed');
    must(await supabaseAdmin.from('CampaignBudgetShard')
      .update({ remaining_slots: 0, remaining_cents: 0, updated_at: new Date().toISOString() })
      .eq('campaign_id', campaign.id), 'dispute.zero_shards');
    await withdrawUnclipped(campaign.id).catch((err) => logger.warn('campaignMoney.dispute_withdraw_failed', {
      campaignId: campaign.id, error: err.message,
    }));
    // eslint-disable-next-line global-require
    const { sendAlert, SEVERITY } = require('../alertingService');
    await sendAlert({
      severity: SEVERITY.WARNING,
      title: 'Campaign funding dispute lost',
      message: `Dispute ${dispute.id} (${shared.money(dispute.amount)}) lost for campaign ${campaign.id}; remaining shards zeroed and pending rewards rejected.`,
      metadata: { campaignId: campaign.id, disputeId: dispute.id, cents: dispute.amount },
      dedup_key: `campaign-dispute-lost:${dispute.id}`,
    }).catch(() => {});
  }
  return true;
}

/** The bank turned a campaign's refund down: a person hears of it, as the business's money is still here. Never throws. */
async function tellSupport(campaign, refund) {
  // eslint-disable-next-line global-require
  const { sendAlert, SEVERITY } = require('../alertingService');
  // Turned down after it had gone through: the campaign closed on it, and nothing looks at a closed one again.
  const next = campaign.status === 'settling' ? `It is sent again a day later, up to ${MAX_REFUND_RETRIES + 1} times in all.`
    : 'The campaign is already closed, so nothing sends it again: refund it by hand in Stripe.';
  await sendAlert({
    severity: SEVERITY.WARNING, title: 'A mail campaign refund failed',
    message: `Refund ${refund.id} (${shared.money(refund.amount)}) of campaign ${campaign.id} ${refund.status}: ${refund.failure_reason || 'no reason given'}. ${next}`,
    metadata: { campaignId: campaign.id, refundId: refund.id }, dedup_key: `campaign-refund-failed:${refund.id}`,
  }).catch(() => null);
}

/**
 * A refund the ledger counts as sent came back from the business's bank, or another of the same payment went through in its place
 * (by hand in Stripe, or by a campaign that settled again): noted once each, so that the campaign's page says what reached the card
 * (metrics.budgetOf). It moves no money. Messages can arrive late and out of order, so it goes by how the refund stands at Stripe now.
 */
async function noteReturned(campaign, { id }) {
  const rows = await shared.ledgerRows(campaign.id, ['unspent_refunded', 'refund_returned', 'refund_repaid']);
  const counted = rows.some((row) => row.entry_type !== 'refund_returned' && row.stripe_ref === id);
  if (!counted && !rows.some((row) => row.entry_type === 'refund_returned')) return;
  const refund = await stripe().refunds.retrieve(id);
  const back = counted && refusedByBank(refund);
  if (!back && (counted || refund.status !== 'succeeded')) return;
  const type = back ? 'refund_returned' : 'refund_repaid';
  const first = await shared.writeLedger({
    campaign_id: campaign.id, entry_type: type, amount_cents: Math.max(1, Number(refund.amount)), direction: back ? 'credit' : 'debit',
    stripe_ref: id, idempotency_key: `${type}:${id}`, metadata: back ? { failure_reason: refund.failure_reason || null } : {},
  });
  // One that is still settling sends it again by itself: support was told so (tellSupport), and nobody should repay it as well.
  if (!back || !first || campaign.status === 'settling') return;
  await tellAdmins(refund, 'the unspent budget of a mail campaign', 'The campaign is closed, so nothing sends it again. Its page tells the business that their bank sent the money back, and that Pantopus has to look at it. That goes away once a refund of the same payment goes through at Stripe. If you pay them another way, it stays: tell them.', campaign.id);
}

/** The admins hear by email of money that is owed to a business. Never throws: the ledger has it already. */
async function tellAdmins(refund, forWhat, stands, campaignId) {
  // eslint-disable-next-line global-require
  const told = await require('../adminAlerts').notifyOwnRefundSentBack({
    refundId: refund.id, cents: refund.amount, forWhat, who: 'business', stands, ids: [['Campaign in Pantopus', campaignId]],
  }).catch(() => false);
  if (!told) logger.error('campaignMoney.returned_refund_not_told', { campaignId, refundId: refund.id });
}

/**
 * refund.updated and friends: a pending unspent-budget refund that has now gone through closes its campaign, and one that came back
 * after that is noted. True when the refund was a campaign's.
 */
async function stripeRefundChanged(refund, eventType) {
  const type = refund?.metadata?.type;
  if (type === 'mail_campaign_duplicate') {
    // The second payment for one campaign (funding.settleStrayPayment). One of the messages about it, so that it is told of once.
    if (eventType === 'refund.failed') {
      await tellAdmins(refund, 'a mail campaign that was paid twice', "It was the second payment, given back in full. Nothing in Pantopus tells the business that the money didn't reach them.", refund.metadata.campaign_id);
    }
    return true;
  }
  if (type !== 'mail_campaign_unspent' || !refund.metadata.campaign_id) {
    // Made by hand in Stripe: it matters only in place of one that came back. (`payment_id`: a refund of one of our own payments.)
    if (type || refund?.metadata?.payment_id || !refund?.payment_intent) return false;
    const paidFor = await campaignForCharge({ paymentIntentId: idOf(refund.payment_intent) });
    if (paidFor) await noteReturned(paidFor, refund);
    return Boolean(paidFor);
  }
  const campaign = await shared.loadCampaign(refund.metadata.campaign_id);
  if (campaign && refusedByBank(refund)) await tellSupport(campaign, refund);
  if (campaign) await noteReturned(campaign, refund);
  if (campaign?.status === 'settling') {
    const why = refund.metadata.why || campaign.close_reason || null;
    const cancelled = ['moderation_rejected', 'below_floor'].includes(why);
    await settleCampaign(campaign, cancelled ? { finalStatus: 'cancelled', reason: why } : {});
  }
  return true;
}

/** A closed business's campaign waiting to be paid can't be paid any more; one being paid this moment is funded, to be ended. */
async function closeUnpaid(row) {
  if (row.stripe_payment_intent_id) {
    const cancelled = await stripe().paymentIntents.cancel(row.stripe_payment_intent_id).then(() => true, () => false);
    if (!cancelled) {
      // eslint-disable-next-line global-require
      const { funding } = await require('./funding').confirmFunding(row.id);
      if (funding !== 'unpaid') return;
    }
  }
  await shared.moveCampaign(row.id, 'funding_pending', 'draft', { stripe_payment_intent_id: null }, { stripe_payment_intent_id: row.stripe_payment_intent_id });
}

/**
 * A business account was closed: its campaigns end, its drafts stay. Never throws; one that couldn't be ended is logged
 * and ends at its own date.
 */
async function endAllOf(businessUserId) {
  try {
    const unpaid = must(await supabaseAdmin.from('AdCampaign').select('id, stripe_payment_intent_id').eq('business_user_id', businessUserId)
      .eq('status', 'funding_pending'), 'end_all.unpaid') || [];
    for (const row of unpaid) {
      await closeUnpaid(row).catch((err) => logger.error('campaignMoney.closed_business_campaign_still_payable', { campaignId: row.id, error: err.message }));
    }
    const rows = must(await supabaseAdmin.from('AdCampaign').select('*').eq('business_user_id', businessUserId)
      .in('status', ENDABLE).or(shared.OURS), 'end_all.read') || [];
    for (const row of rows) {
      await end(row).catch((err) => logger.error('campaignMoney.closed_business_campaign_not_ended', { campaignId: row.id, error: err.message }));
    }
  } catch (err) {
    logger.error('campaignMoney.closed_business_campaigns_unread', { businessUserId, error: err.message });
  }
}

module.exports = {
  pause, resume, end, endAllOf, ledgerSums, balanceOf, untouchedRefundTerms, settleCampaign, sweepLifecycle, sweepSettlements, reconcile,
  stripeDisputeCreated, stripeDisputeUpdated, stripeDisputeClosed, stripeRefundChanged,
};
