// ============================================================
// JOB: Expire Stale pending_payment Bids
// Reverts bids that have been in pending_payment state past
// their expiry time. Cancels associated Stripe intents.
// A checkout with a durable attempt ends only with Stripe's own
// proof (gigPaymentAcceptance.endLeft); a reservation's has a
// clock of its own (deals/reserve.js, endLeftCheckouts).
// Runs every 2 minutes.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const stripeService = require('../stripe/stripeService');
const acceptance = require('../services/gigPaymentAcceptance');
const reserve = require('../services/deals/reserve');

/** A checkout that its payer left. Answers whether it ended now. */
async function endLeft(bidId) {
  if ((await reserve.payingReserved([bidId])).size) return false;
  // As it is now: the bank's question may have begun their time again since the list was read.
  const { data: bid, error } = await supabaseAdmin.from('GigBid')
    .select('id, gig_id, user_id, status, pending_payment_expires_at, gig:Gig!GigBid_gig_id_fkey(id, user_id, status)').eq('id', bidId).maybeSingle();
  if (error) throw new Error(error.message);
  // A private visit whose money is being held is a draft, and has its own clock as well (services/gig/bookAgain.js).
  if (bid?.status !== 'pending_payment' || bid.gig?.status !== 'open' || !(Date.parse(bid.pending_payment_expires_at) <= Date.now())) return false;
  return Boolean(await acceptance.endLeft(bid.gig, bid));
}
/** Both sides hear of each that ended, also when the server had stopped right after. The notices carry a key of their own, so none comes twice. */
async function tellEnded() {
  for (const attempt of await acceptance.endedUntold()) {
    try {
      if (!(await reserve.wasReserved(attempt))) await reserve.tellLeft(attempt);
      await acceptance.markTold(attempt.id);
    } catch (err) { logger.warn('[expirePendingPaymentBids] Nobody was told', { attemptId: attempt.id, error: err.message }); }
  }
}

async function expirePendingPaymentBids() {
  const now = new Date().toISOString();

  const staleBids = [];
  const pageSize = 500;
  let afterId = null;
  // Durable checkouts remain in this result set. Read beyond PostgREST's row
  // cap so a full page of retained attempts cannot starve later legacy bids.
  // A stable ID cursor also avoids skipping rows if another worker reverts bids.
  while (true) {
    let query = supabaseAdmin
      .from('GigBid')
      .select('id, pending_payment_intent_id')
      .eq('status', 'pending_payment')
      .not('pending_payment_expires_at', 'is', null)
      .lt('pending_payment_expires_at', now)
      .order('id')
      .limit(pageSize);
    if (afterId) query = query.gt('id', afterId);
    const { data, error } = await query;
    if (error || !Array.isArray(data)) {
      logger.error('[expirePendingPaymentBids] Failed to query stale bids', { error: error?.message || 'Missing bid page' });
      return;
    }
    staleBids.push(...data);
    if (data.length < pageSize) break;
    afterId = data[data.length - 1].id;
  }

  let revertedCount = 0;

  for (const bid of staleBids) {
    try {
      // Durable checkouts are resumed or explicitly aborted with provider proof.
      // A timer must not discard their identity after an SDK/network interruption.
      const { data: active, error: attemptError } = await supabaseAdmin.from('GigPaymentAcceptance')
        .select('id').eq('bid_id', bid.id).in('state', ['initializing', 'pending', 'canceling']).maybeSingle();
      if (attemptError) continue;
      if (active) {
        if (await endLeft(bid.id)) revertedCount++;
        continue;
      }
      // No attempt is open. Its payer may have finished since the list was read: then the offer is booked, in the same step as the attempt was
      // closed, and its hold must stay. Only an offer that still waits without an attempt is one from before there were any.
      const { data: still, error: stillError } = await supabaseAdmin.from('GigBid').select('status, pending_payment_intent_id').eq('id', bid.id).maybeSingle();
      if (stillError || still?.status !== 'pending_payment' || still.pending_payment_intent_id !== bid.pending_payment_intent_id) continue;
      // Cancel the Stripe intent if one exists
      if (bid.pending_payment_intent_id) {
        try {
          await stripeService.cancelAuthorization(bid.pending_payment_intent_id);
        } catch (cancelErr) {
          logger.error('[expirePendingPaymentBids] Failed to cancel Stripe intent', {
            bidId: bid.id,
            intentId: bid.pending_payment_intent_id,
            error: cancelErr.message,
          });
          continue;
        }
      }

      // Revert bid to pending
      await supabaseAdmin
        .from('GigBid')
        .update({
          status: 'pending',
          pending_payment_expires_at: null,
          pending_payment_intent_id: null,
          updated_at: now,
        })
        .eq('id', bid.id)
        .eq('status', 'pending_payment'); // optimistic lock

      revertedCount++;
    } catch (err) {
      logger.error('[expirePendingPaymentBids] Failed to revert bid', {
        bidId: bid.id,
        error: err.message,
      });
    }
  }

  if (revertedCount > 0) {
    logger.info('[expirePendingPaymentBids] Reverted stale bids', {
      count: revertedCount,
      bid_ids: staleBids.map((b) => b.id),
    });
  }
  await tellEnded().catch((err) => logger.warn('[expirePendingPaymentBids] The ended ones could not be read', { error: err.message }));
}

module.exports = expirePendingPaymentBids;
