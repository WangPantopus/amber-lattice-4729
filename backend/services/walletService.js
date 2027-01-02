// ============================================================
// WALLET SERVICE
// Manages user earnings wallet with atomic operations.
//
// REGULATORY NOTE — This is an "earnings-only" wallet:
//   - Users CANNOT deposit funds from a card (no stored value)
//   - Users CANNOT pay for gigs from wallet (no money transmission)
//   - Balance comes ONLY from: gig income, tips, refunds
//   - Users CAN withdraw earned funds to their bank
//   - This keeps Pantopus out of MSB / money transmitter territory
//
// All balance mutations go through Postgres functions that
// lock the wallet row, validate, update, and insert a ledger
// entry in a single transaction.
// ============================================================

const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { withOrigins } = require('./walletOrigins');
const { payeeKeeps, KEPT_COLUMNS } = require('./walletSettlementService');
const { walletCents } = require('./businessMoney/feeCorrection');
const { isNoAnswer } = require('../stripe/noAnswer');

function getStripeClient() {
  const stripeModule = require('stripe');

  // Test environments may provide an already-instantiated mock client object.
  if (stripeModule && typeof stripeModule === 'object' && stripeModule.transfers?.create) {
    return stripeModule;
  }

  const stripeCtor = typeof stripeModule === 'function' ? stripeModule : stripeModule?.default;
  if (typeof stripeCtor !== 'function') {
    throw new TypeError('Stripe SDK module did not export a constructor');
  }

  return stripeCtor(process.env.STRIPE_SECRET_KEY);
}

// A withdrawal's outcome is final: nothing moved, or the request can't go ahead. The client
// should start a new withdrawal (with a new key) next time.
const WITHDRAWAL_NOT_COMPLETED = "The withdrawal didn't go through, and your balance wasn't charged. Please try again later or contact support if it keeps happening.";
// Stripe moves a payment's money into the platform's available balance a few days after the charge (longer for a new
// account); a transfer made before then is refused. The wallet credit comes sooner than that, so say what is going on.
const WITHDRAWAL_FUNDS_CLEARING = "Funds from recent payments are still clearing, so this withdrawal can't go through yet, and your balance wasn't charged. Please try again in a day or two.";

function withdrawalError(code, message) {
  return Object.assign(new Error(message), { code });
}

const WITHDRAWAL_PENDING = 'This withdrawal is still being processed. Check your wallet in a moment.';
// Stripe may prune idempotency keys after 24 hours. Keep unresolved older attempts for review.
const MAX_WITHDRAWAL_RETRY_AGE_MS = 23 * 60 * 60 * 1000;

// Stripe refused the transfer request itself, so the same key and parameters get the same refusal:
// no transfer exists, and none can be made with this key. Any other error (no reply, a timeout, a
// 5xx, rate limiting, the key in use by another request) leaves the transfer's outcome unknown: the last one has
// the type of a refusal too (stripe/noAnswer.js).
const DEFINITE_TRANSFER_FAILURES = new Set([
  'StripeInvalidRequestError',
  'StripeCardError',
  'StripePermissionError',
  'StripeAuthenticationError',
]);
// Our key wasn't let in. That refuses this request, and says nothing about an earlier one under the same key.
const NOT_LET_IN = new Set(['StripePermissionError', 'StripeAuthenticationError']);

/**
 * Settle a withdrawal whose transfer call failed. A request with the same key may have completed
 * the transfer meanwhile: then the withdrawal is paid out. A refusal for good reverses the debit
 * (the reversal credit has its own key, so it credits once). `repeated`: an earlier request went out
 * under this key, and its outcome isn't known. Anything else keeps the debit: the
 * outcome is unknown, and the next request with this key settles it (503, the client keeps the key).
 */
async function settleFailedTransfer(tx, stripeErr, { userId, amount, idempotencyKey, repeated = false }) {
  const { data: current, error: readErr } = await supabaseAdmin
    .from('WalletTransaction')
    .select('*')
    .eq('id', tx.id)
    .maybeSingle();
  if (readErr) {
    logger.error('withdrawal transfer outcome unknown', { userId, txId: tx.id, error: readErr.message });
    throw withdrawalError('WITHDRAWAL_PENDING', WITHDRAWAL_PENDING);
  }
  if (current?.stripe_transfer_id) return current;
  if (current?.status === 'reversed') throw withdrawalError('WITHDRAWAL_NOT_COMPLETED', WITHDRAWAL_NOT_COMPLETED);
  if (!DEFINITE_TRANSFER_FAILURES.has(stripeErr?.type) || isNoAnswer(stripeErr) || (repeated && NOT_LET_IN.has(stripeErr.type))) {
    logger.error('withdrawal transfer outcome unknown', {
      userId, amount, txId: tx.id, errorType: stripeErr?.type || null, error: stripeErr?.message,
    });
    throw withdrawalError('WITHDRAWAL_PENDING', WITHDRAWAL_PENDING);
  }

  // supabase-js reports a failed RPC in `error` rather than throwing; only a recorded credit may
  // mark the debit reversed. A credit already recorded under the reversal key (an earlier request
  // reversed it) is refused by the unique key, which also counts as reversed.
  const reversalKey = `${idempotencyKey}:reversal`;
  const { error: reversalError } = await supabaseAdmin.rpc('wallet_credit', {
    p_user_id: userId,
    p_amount: amount,
    p_type: 'withdrawal_reversal',
    // Stripe's own wording stays in the metadata for support; the person sees a plain line in their history.
    p_description: "Reversal: the withdrawal didn't go through",
    p_idempotency_key: reversalKey,
    p_metadata: { original_tx_id: tx.id, error: stripeErr.message },
  });
  if (reversalError) {
    const keyTaken = reversalError.code === '23505' || /WalletTransaction_idempotency_key/.test(reversalError.message || '');
    const earlierReversal = keyTaken ? await findWithdrawalByKey(reversalKey).catch(() => null) : null;
    if (!earlierReversal) {
      // CRITICAL: the debit stands and nothing was paid out. The client keeps its key, and its next
      // request reaches this reversal again.
      logger.error('CRITICAL: Failed to reverse wallet debit after failed withdrawal', {
        userId, amount, txId: tx.id, error: reversalError.message,
      });
      throw withdrawalError('WITHDRAWAL_PENDING', WITHDRAWAL_PENDING);
    }
  }

  const { error: reverseUpdateErr } = await supabaseAdmin
    .from('WalletTransaction')
    .update({ status: 'reversed' })
    .eq('id', tx.id);
  if (reverseUpdateErr) {
    logger.error('Failed to mark WalletTransaction as reversed', { txId: tx.id, error: reverseUpdateErr.message });
  }
  if (stripeErr?.code === 'balance_insufficient') {
    throw withdrawalError('FUNDS_CLEARING', WITHDRAWAL_FUNDS_CLEARING);
  }
  throw withdrawalError('WITHDRAWAL_NOT_COMPLETED', WITHDRAWAL_NOT_COMPLETED);
}

/**
 * Settle a withdrawal request whose key an earlier request already used. wallet_debit returned
 * that earlier attempt's ledger row instead of debiting again, so this request reports that
 * attempt's outcome and never moves money a second time.
 */
async function settleRepeatedWithdrawal(tx, { userId, amount, stripe, stripeAccount, idempotencyKey }) {
  if (Number(tx.amount) !== Number(amount)) {
    throw withdrawalError('WITHDRAWAL_KEY_REUSED', 'This withdrawal request was already used for a different amount. Please start a new withdrawal.');
  }
  if (tx.status === 'reversed') throw withdrawalError('WITHDRAWAL_NOT_COMPLETED', WITHDRAWAL_NOT_COMPLETED);
  if (tx.stripe_transfer_id) return tx;
  // A refused withdrawal is given back by its reversal credit, then marked 'reversed' in a second write that can fail.
  // The credit is the proof: a withdrawal that was given back is never sent, whatever its mark says.
  if (await findWithdrawalByKey(`${idempotencyKey}:reversal`)) {
    await markReversed(tx.id);
    throw withdrawalError('WITHDRAWAL_NOT_COMPLETED', WITHDRAWAL_NOT_COMPLETED);
  }

  const createdAt = typeof tx.created_at === 'string' ? Date.parse(tx.created_at) : NaN;
  const age = Date.now() - createdAt;
  if (!Number.isFinite(age) || age < 0 || age >= MAX_WITHDRAWAL_RETRY_AGE_MS) {
    throw withdrawalError('WITHDRAWAL_PENDING', 'This withdrawal needs support review before it can be retried. Please contact support.');
  }

  // The earlier attempt debited the wallet but hasn't recorded its transfer: it is still running,
  // or it stopped between the two steps. The same transfer call with the same key returns that
  // attempt's transfer, or makes the one it never made.
  try {
    const transfer = await stripe.transfers.create({
      amount,
      currency: 'usd',
      destination: stripeAccount.stripe_account_id,
      metadata: {
        type: 'wallet_withdrawal',
        user_id: userId,
        wallet_tx_id: tx.id,
      },
    }, {
      idempotencyKey,
    });
    const { error: updateErr } = await supabaseAdmin
      .from('WalletTransaction')
      .update({
        stripe_transfer_id: transfer.id,
        metadata: { ...tx.metadata, stripe_transfer_id: transfer.id },
      })
      .eq('id', tx.id);
    if (updateErr) {
      logger.error('Failed to update WalletTransaction with Stripe transfer ID', {
        txId: tx.id, transferId: transfer.id, error: updateErr.message,
      });
    }
    return { ...tx, stripe_transfer_id: transfer.id };
  } catch (stripeErr) {
    logger.warn('Repeated withdrawal request could not settle yet', { userId, txId: tx.id, errorType: stripeErr?.type || null, error: stripeErr.message });
    return settleFailedTransfer(tx, stripeErr, { userId, amount, idempotencyKey, repeated: true });
  }
}

/** The withdrawal ledger row an earlier request made with this key, if any. */
async function findWithdrawalByKey(idempotencyKey) {
  const { data, error } = await supabaseAdmin
    .from('WalletTransaction')
    .select('*')
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();
  if (error) {
    logger.error('Failed to look up withdrawal by key', { error: error.message });
    throw new Error('Failed to check the withdrawal');
  }
  return data;
}

async function markReversed(txId) {
  const { error } = await supabaseAdmin.from('WalletTransaction').update({ status: 'reversed' }).eq('id', txId);
  if (error) logger.error('Failed to mark WalletTransaction as reversed', { txId, error: error.message });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The transfer Stripe made for this withdrawal, found in Stripe's own list by the ledger row's id (every withdrawal's
 * transfer carries it). Answers the transfer, null when Stripe's whole list for the time has none, or undefined when
 * the list could not be read to its end.
 */
async function findWithdrawalTransfer(stripe, tx, accountId) {
  const created = Math.floor(Date.parse(tx.created_at) / 1000);
  if (!Number.isFinite(created)) return undefined;
  let after;
  for (let page = 0; page < 20; page += 1) {
    const batch = await stripe.transfers.list({
      destination: accountId, limit: 100,
      // A withdrawal can be sent only within the day its Stripe key lasts (MAX_WITHDRAWAL_RETRY_AGE_MS).
      created: { gte: created - 600, lte: created + 26 * 60 * 60 },
      ...(after ? { starting_after: after } : {}),
    });
    if (!Array.isArray(batch?.data)) return undefined;
    const hit = batch.data.find((transfer) => transfer?.metadata?.wallet_tx_id === tx.id);
    if (hit) return hit;
    if (!batch.has_more) return null;
    after = batch.data.at(-1)?.id;
    if (!after) return undefined;
  }
  return undefined;
}

/** One withdrawal with no transfer recorded: 'sent', 'reversed', or 'waiting' when its outcome is still unknown. */
async function settleOneUnsettledWithdrawal(stripe, tx) {
  const key = tx.idempotency_key;
  const accountId = tx.metadata?.stripe_account_id;
  const amount = Number(tx.amount);
  if (typeof key !== 'string' || !key.startsWith(`withdraw:${tx.user_id}:`) || typeof accountId !== 'string' || !accountId
    || !Number.isSafeInteger(amount) || amount < 1) return 'waiting';
  if (await findWithdrawalByKey(`${key}:reversal`)) {
    await markReversed(tx.id);
    return 'reversed';
  }
  const age = Date.now() - Date.parse(tx.created_at);
  if (Number.isFinite(age) && age >= 0 && age < MAX_WITHDRAWAL_RETRY_AGE_MS) {
    // Stripe still keeps the first request's key: the same call answers with that transfer, or makes the one that
    // was never made; a refusal for good gives the money back.
    try {
      const settled = await settleRepeatedWithdrawal(tx, {
        userId: tx.user_id, amount, stripe, stripeAccount: { stripe_account_id: accountId }, idempotencyKey: key,
      });
      return settled?.stripe_transfer_id ? 'sent' : 'waiting';
    } catch (err) {
      return ['WITHDRAWAL_NOT_COMPLETED', 'FUNDS_CLEARING'].includes(err.code) ? 'reversed' : 'waiting';
    }
  }
  // Past the time Stripe keeps a key, the transfer is never sent again. Stripe's own list says whether it was made.
  const transfer = await findWithdrawalTransfer(stripe, tx, accountId);
  if (transfer === undefined) return 'waiting';
  if (transfer) {
    const { error } = await supabaseAdmin.from('WalletTransaction')
      .update({ stripe_transfer_id: transfer.id, metadata: { ...(tx.metadata || {}), stripe_transfer_id: transfer.id } })
      .eq('id', tx.id).is('stripe_transfer_id', null);
    if (error) return 'waiting';
    return 'sent';
  }
  // No such transfer exists: nothing left the platform, so the money goes back to the wallet (credited once, by key).
  const { error: creditError } = await supabaseAdmin.rpc('wallet_credit', {
    p_user_id: tx.user_id,
    p_amount: amount,
    p_type: 'withdrawal_reversal',
    p_description: "Reversal: the withdrawal didn't go through",
    p_idempotency_key: `${key}:reversal`,
    p_metadata: { original_tx_id: tx.id, settled_by: 'withdrawal_settlement', reason: 'no_transfer_at_stripe' },
  });
  if (creditError && !(await findWithdrawalByKey(`${key}:reversal`).catch(() => null))) return 'waiting';
  await markReversed(tx.id);
  return 'reversed';
}

/**
 * Withdrawals that took the money out of a wallet and never recorded a transfer: Stripe did not answer (a timeout, a
 * restart), so nobody knows whether the money was sent. A person's app can try the same request again for a day; a
 * business has no app, and its automatic payout forgets the request. Run by the hourly payout job: each one is sent
 * (the same Stripe key, so never twice), found at Stripe and recorded, or given back when Stripe has no such transfer.
 * One still unknown waits for the next run, and is reported. Answers { sent, reversed, waiting }.
 */
async function settleUnsettledWithdrawals({ olderThanMs = 5 * 60 * 1000, limit = 50 } = {}) {
  const { data, error } = await supabaseAdmin.from('WalletTransaction').select('*')
    .eq('type', 'withdrawal').is('stripe_transfer_id', null).neq('status', 'reversed')
    .lte('created_at', new Date(Date.now() - olderThanMs).toISOString())
    .order('created_at', { ascending: true }).limit(limit);
  if (error) throw new Error(`Unsettled withdrawals could not be read: ${error.message}`);
  const result = { sent: 0, reversed: 0, waiting: 0 };
  if (!data?.length) return result;
  const stripe = getStripeClient();
  const waitingIds = [];
  for (const tx of data) {
    let outcome = 'waiting';
    try {
      outcome = await settleOneUnsettledWithdrawal(stripe, tx);
    } catch (err) {
      logger.warn('Unsettled withdrawal not settled', { txId: tx.id, error: err.message });
    }
    result[outcome] += 1;
    if (outcome === 'waiting') waitingIds.push(tx.id);
    else logger.info('Unsettled withdrawal settled', { txId: tx.id, userId: tx.user_id, amount: Number(tx.amount), outcome });
  }
  if (waitingIds.length > 0) {
    const { sendAlert, SEVERITY } = require('./alertingService');
    await sendAlert({
      severity: SEVERITY.WARNING,
      title: 'Withdrawals waiting to be settled',
      message: `${waitingIds.length} withdrawal(s) took money from a wallet and have no transfer recorded yet. The payout job tries again each hour; look at any that stay.`,
      metadata: { count: waitingIds.length, wallet_transaction_ids: waitingIds.slice(0, 20) },
      dedup_key: 'pantopus-withdrawals-unsettled',
    }).catch(() => null);
  }
  return result;
}

/**
 * A transfer Stripe reports for a wallet withdrawal (the transfer.created event): its ledger row records it, so a
 * withdrawal whose reply was lost is settled by Stripe's own word. One that was already given back is reported at
 * once: the money would have gone out twice.
 */
async function recordWithdrawalTransfer(transfer) {
  const txId = transfer?.metadata?.wallet_tx_id;
  if (!transfer?.id || !UUID.test(String(txId || ''))) return;
  const { data: tx, error } = await supabaseAdmin.from('WalletTransaction')
    .select('id, user_id, type, amount, status, stripe_transfer_id, metadata').eq('id', txId).maybeSingle();
  if (error) throw Object.assign(new Error('Withdrawal lookup failed'), { statusCode: 503 });
  if (!tx || tx.type !== 'withdrawal' || tx.stripe_transfer_id === transfer.id) return;
  if (tx.status === 'reversed' || tx.stripe_transfer_id) {
    const { sendAlert, SEVERITY } = require('./alertingService');
    await sendAlert({
      severity: SEVERITY.CRITICAL,
      title: 'A withdrawal was sent after it was given back',
      message: `Stripe transfer ${transfer.id} belongs to wallet withdrawal ${tx.id}, which is ${tx.status === 'reversed' ? 'marked given back' : `recorded with ${tx.stripe_transfer_id}`}. Check the wallet and take the extra back.`,
      metadata: { wallet_transaction_id: tx.id, transfer_id: transfer.id, user_id: tx.user_id, amount: Number(tx.amount) },
      dedup_key: `pantopus-withdrawal-double:${tx.id}`,
    }).catch(() => null);
    return;
  }
  const { error: updateError } = await supabaseAdmin.from('WalletTransaction')
    .update({ stripe_transfer_id: transfer.id, metadata: { ...(tx.metadata || {}), stripe_transfer_id: transfer.id } })
    .eq('id', tx.id).is('stripe_transfer_id', null);
  if (updateError) throw Object.assign(new Error('Withdrawal transfer record failed'), { statusCode: 503 });
}

/**
 * What the platform can send from its Stripe balance now, in cents (US dollars); null when it can't be read. A
 * transfer comes out of this, so one larger than it is refused until the payments behind it have cleared.
 */
async function platformAvailableCents() {
  return (await platformBalance())?.availableCents ?? null;
}

/** The platform's Stripe balance in US dollars: { availableCents, pendingCents }, or null when it can't be read. */
async function platformBalance() {
  try {
    const balance = await getStripeClient().balance.retrieve();
    const usd = (entries) => (entries || []).filter((entry) => String(entry?.currency).toLowerCase() === 'usd');
    const available = usd(balance?.available);
    if (available.length === 0) return null;
    const sum = (entries) => entries.reduce((total, entry) => total + Number(entry.amount || 0), 0);
    const availableCents = sum(available);
    const pendingCents = sum(usd(balance?.pending));
    return Number.isFinite(availableCents) && Number.isFinite(pendingCents) ? { availableCents, pendingCents } : null;
  } catch (err) {
    logger.warn('Stripe balance unread', { error: err.message });
    return null;
  }
}

const money = (cents) => `$${(cents / 100).toFixed(2)}`;

/**
 * Tells the person that money in their wallet went toward what they still owed for a payment refunded or taken back
 * by the payer's bank after it reached the wallet.
 */
async function notifyDebtCollected(userId, { collected, remaining }) {
  const { createNotification } = require('./notificationService');
  // A business's wallet: its primary owner hears of it (a business account has no sign-in).
  const { data: account } = await supabaseAdmin.from('User').select('account_type').eq('id', userId).maybeSingle();
  const businessId = account?.account_type === 'business' ? userId : null;
  const ownerId = businessId ? await require('../utils/businessPermissions').getBusinessPrimaryOwnerId(businessId) : null;
  if (businessId && !ownerId) return;
  await createNotification({
    userId: ownerId || userId,
    type: 'dispute_resolved',
    title: businessId
      ? (remaining > 0 ? `${money(collected)} went toward what the business owes` : 'What the business owed is paid off')
      : (remaining > 0 ? `${money(collected)} went toward what you owe` : 'What you owed is paid off'),
    body: businessId
      ? (remaining > 0
        ? `${money(collected)} of the business's invoice money went toward a payment that was refunded or disputed. `
          + `${money(remaining)} is still owed and comes out of its next invoice payments before they go to its payout account.`
        : `${money(collected)} of the business's invoice money paid off what it owed for a refunded or disputed payment. `
          + 'Its invoice payments go to its payout account again.')
      : (remaining > 0
        ? `${money(collected)} from your wallet went toward a payment that was refunded or disputed after it reached you. `
          + `${money(remaining)} is still owed and comes out of your next earnings; withdrawals wait until then.`
        : `${money(collected)} from your wallet paid off what you owed for a payment that was refunded or disputed after `
          + 'it reached you. You can withdraw again.'),
    icon: '📋',
    link: businessId ? `/app/businesses/${businessId}/dashboard?tab=payments` : '/app/wallet',
    metadata: { collected_cents: collected, remaining_cents: remaining, ...(businessId ? { business_id: businessId } : {}) },
  });
}

class WalletService {

  // ============ WALLET LIFECYCLE ============

  /**
   * Get or create wallet for a user.
   * Returns the wallet object with current balance.
   */
  async getOrCreateWallet(userId) {
    const { data, error } = await supabaseAdmin.rpc('get_or_create_wallet', {
      p_user_id: userId,
    });

    if (error) {
      logger.error('Failed to get/create wallet', { userId, error: error.message });
      throw new Error('Failed to get wallet');
    }

    return data;
  }

  /**
   * Get wallet balance for a user.
   * Returns null if no wallet exists.
   */
  async getWallet(userId) {
    const { data: wallet, error } = await supabaseAdmin
      .from('Wallet')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      logger.error('Failed to fetch wallet', { userId, error: error.message });
      throw new Error('Failed to fetch wallet');
    }

    return wallet;
  }

  /**
   * Income already credited to this wallet for a payment the payer's bank has since disputed. It leaves the wallet
   * if the dispute is lost, so it stays put until the dispute is settled (a won dispute puts the payment back as
   * released, and the money is free again). A dispute opened before the money reached the wallet holds nothing
   * here: nothing was credited yet.
   * @returns {Promise<{cents: number, count: number}>}
   */
  async getDisputeHold(userId) {
    const { held } = await this.getDisputedPayments(userId);
    return { cents: [...held.values()].reduce((sum, cents) => sum + cents, 0), count: held.size };
  }

  /**
   * Income under an open payment dispute wherever it sits: already credited to this wallet (the hold above) or still
   * waiting for release, which the dispute stops. Neither is pending or withdrawable; the wallet lists it on its own
   * line until the bank decides.
   * @returns {Promise<{cents: number, count: number}>}
   */
  async getDisputedIncome(userId) {
    const { disputed, held } = await this.getDisputedPayments(userId);
    let cents = 0;
    for (const payment of disputed) {
      cents += held.has(payment.id) ? held.get(payment.id) : Math.max(0, payeeKeeps(payment));
    }
    return { cents, count: disputed.length };
  }

  /**
   * The payments this user is owed that are under an open dispute, and (per payment id) what is in their wallet for
   * each: what was credited, less what an earlier refund already took back.
   * @returns {Promise<{disputed: Array<{id: string, amount_to_payee: number}>, held: Map<string, number>}>}
   */
  async getDisputedPayments(userId) {
    const { data, error } = await supabaseAdmin
      .from('Payment')
      .select(`id, ${KEPT_COLUMNS}`)
      .eq('payee_id', userId)
      .eq('payment_status', 'disputed');
    if (error) {
      logger.error('Failed to read disputed payments', { userId, error: error.message });
      throw new Error('Failed to check funds on hold');
    }
    const disputed = data || [];
    const held = new Map();
    if (disputed.length === 0) return { disputed, held };

    const { data: credits, error: creditError } = await supabaseAdmin
      .from('WalletTransaction')
      .select('payment_id, amount')
      .eq('user_id', userId)
      .eq('direction', 'credit')
      .in('type', ['gig_income', 'tip_income'])
      .in('payment_id', disputed.map((payment) => payment.id));
    if (creditError) {
      logger.error('Failed to read credits of disputed payments', { userId, error: creditError.message });
      throw new Error('Failed to check funds on hold');
    }
    for (const credit of credits || []) {
      held.set(credit.payment_id, (held.get(credit.payment_id) || 0) + Number(credit.amount || 0));
    }
    // A fee that was corrected after the payout came into the wallet too (fee_case_decide), and a lost dispute takes it back with the rest.
    for (const payment of disputed) {
      const corrected = walletCents(payment);
      if (corrected > 0) held.set(payment.id, (held.get(payment.id) || 0) + corrected);
    }
    if (held.size === 0) return { disputed, held };

    const { data: recoveries, error: recoveryError } = await supabaseAdmin
      .from('PaymentRefundRecovery')
      .select('payment_id, recovered_amount')
      .eq('kind', 'wallet')
      .in('payment_id', [...held.keys()]);
    if (recoveryError) {
      logger.error('Failed to read what refunds took back', { userId, error: recoveryError.message });
      throw new Error('Failed to check funds on hold');
    }
    for (const recovery of recoveries || []) {
      held.set(recovery.payment_id, Math.max(0, (held.get(recovery.payment_id) || 0) - Number(recovery.recovered_amount || 0)));
    }
    return { disputed, held };
  }

  // ============ WHAT IS OWED (refunded or disputed income) ============

  /**
   * Pays what this user still owes for payments refunded, or lost to a dispute, after the income reached their
   * wallet (PaymentRefundRecovery debts), from the wallet's balance, oldest first. While anything is owed, nothing is
   * withdrawable (founder decision 2026-10-09). The person hears when money went to it, unless the caller says so itself.
   * @returns {Promise<{collected: number, remaining: number, cleared: number}>} cents
   */
  async collectDebts(userId, { notify = true } = {}) {
    const { data, error } = await supabaseAdmin.rpc('collect_wallet_refund_debts', { p_user_id: userId });
    if (error || !data || data.error) {
      logger.error('Wallet debt collection failed', { userId, error: error?.message || data?.error });
      throw new Error('Failed to settle what is owed');
    }
    const result = {
      collected: Number(data.collected) || 0,
      remaining: Number(data.remaining) || 0,
      cleared: Number(data.cleared) || 0,
    };
    if (result.collected > 0) {
      logger.info('Wallet debt collected', { userId, ...result });
      if (notify) {
        notifyDebtCollected(userId, result).catch((err) => {
          logger.warn('Debt collection notice skipped', { userId, error: err.message });
        });
      }
    }
    return result;
  }

  /**
   * What this user still owes for payments refunded, or lost to a dispute, after the income reached their wallet.
   * It comes out of their next income first, so it is not withdrawable. Read-only: collectDebts takes it.
   * @returns {Promise<number>} cents
   */
  async getOpenDebt(userId) {
    const { data, error } = await supabaseAdmin
      .from('PaymentRefundRecovery')
      .select('debt_amount, Payment!inner(payee_id)')
      .eq('kind', 'wallet')
      .gt('debt_amount', 0)
      .eq('Payment.payee_id', userId);
    if (error) {
      logger.error('Failed to read what is owed', { userId, error: error.message });
      throw new Error('Failed to check what is owed');
    }
    return (data || []).reduce((sum, row) => sum + Number(row.debt_amount || 0), 0);
  }

  // ============ WITHDRAWALS (Earned funds → Bank) ============

  /**
   * Withdraw earned funds from wallet to user's bank account via Stripe.
   *
   * Flow:
   *   1. Debit wallet (atomic, checks balance)
   *   2. Create Stripe Transfer to user's Connect account
   *   3. Stripe handles payout to bank per their schedule
   *
   * @param {string} userId
   * @param {number} amount - Amount in cents (min 100 = $1.00)
   * @returns {WalletTransaction}
   */
  async withdraw(userId, amount, { idempotencyKey: clientKey } = {}) {
    if (amount < 100) throw new Error('Minimum withdrawal is $1.00');
    const stripe = getStripeClient();

    // Check user has a Connect account with payouts enabled
    const { data: stripeAccount, error: accountError } = await supabaseAdmin
      .from('StripeAccount')
      .select('stripe_account_id, payouts_enabled, details_submitted, requirements')
      .eq('user_id', userId)
      .maybeSingle();

    if (accountError) {
      logger.error('Failed to fetch Stripe account', { userId, error: accountError.message });
      throw new Error('Failed to verify payout account');
    }

    const setup = require('./payoutSetup').viewOf(stripeAccount, { waiting: true });
    if (setup) throw Object.assign(new Error(setup.title), { code: 'PAYOUT_SETUP', setup });

    // Use client-provided key (deduplicates double-taps) or generate a unique one per request
    const requestId = clientKey || crypto.randomUUID();
    const idempotencyKey = `withdraw:${userId}:${requestId}`;
    // Marks the ledger row this request creates. For a key used before, wallet_debit returns the
    // earlier row instead, and this request settles on that attempt's outcome.
    const requestNonce = crypto.randomUUID();

    // wallet_debit's own replay check doesn't find an earlier row (`v_tx IS NOT NULL` is false when any
    // column is null), so a repeated key would hit the unique key and fail. Look the row up first.
    const earlier = await findWithdrawalByKey(idempotencyKey);
    if (earlier) return settleRepeatedWithdrawal(earlier, { userId, amount, stripe, stripeAccount, idempotencyKey });

    // What is still owed for refunded or disputed income is paid from the balance first; while any is owed, nothing
    // can be withdrawn.
    const debt = await this.collectDebts(userId);
    if (debt.remaining > 0) {
      throw Object.assign(new Error('Withdrawals wait until what is owed is paid'), {
        code: 'DEBT_OPEN', owedCents: debt.remaining,
      });
    }

    // Money the payer's bank is disputing stays in the wallet until the dispute is settled. The debit below checks it
    // again under the wallet's lock, so withdrawals made at once can't each take it.
    // Mail rewards that wait for a tax ID stay there the same way; everything else can leave.
    const hold = await this.getDisputeHold(userId);
    const rewards = await require('./campaignMoney/earn').rewardHold(userId, { fresh: true });
    // What a returned order is to be refunded from stays too, until it is refunded.
    const returns = await require('./businessMoney/afterPayout').heldForReturns(userId);
    const keptCents = hold.cents + rewards.cents + returns.cents;
    const onHold = (availableCents) => (hold.cents > 0
      ? Object.assign(new Error('Funds are on hold for a payment dispute'), { code: 'FUNDS_ON_HOLD', holdCents: hold.cents, waitingCents: rewards.cents, returnCents: returns.cents, availableCents })
      : returns.cents > 0 ? Object.assign(new Error('Funds are kept for a return'), { code: 'RETURN_ON_HOLD', returnCents: returns.cents, holdCents: 0, waitingCents: rewards.cents, availableCents })
      : Object.assign(new Error('Mail rewards wait for a tax ID'), { code: 'TAX_INFO_REQUIRED', waitingCents: rewards.cents, availableCents }));
    if (keptCents > 0) {
      const wallet = await this.getWallet(userId);
      const availableCents = Math.max(0, Number(wallet?.balance || 0) - keptCents);
      if (amount > availableCents) {
        // The same key sent again while its first request was debiting: that debit is why less is free now. Its
        // answer is that first withdrawal (the lookup above ran before the row was there).
        const raced = await findWithdrawalByKey(idempotencyKey);
        if (raced) return settleRepeatedWithdrawal(raced, { userId, amount, stripe, stripeAccount, idempotencyKey });
        throw onHold(availableCents);
      }
    }

    // Debit wallet first (atomic, will throw if insufficient balance)
    const { data: tx, error } = await supabaseAdmin.rpc('wallet_debit', {
      p_user_id: userId,
      p_amount: amount,
      p_type: 'withdrawal',
      p_description: `Withdrawal of $${(amount / 100).toFixed(2)} to bank account`,
      p_stripe_transfer: null,
      p_idempotency_key: idempotencyKey,
      p_metadata: { stripe_account_id: stripeAccount.stripe_account_id, request_nonce: requestNonce },
      // With a hold, the wallet_debit that keeps it in the wallet (20261210040000); it takes every parameter.
      ...(keptCents > 0 ? {
        p_payment_id: null, p_gig_id: null, p_counterparty_id: null, p_min_remaining_balance: keptCents,
      } : {}),
    });

    if (error) {
      // A concurrent request with the same key inserted first (unique idempotency_key).
      if (error.code === '23505' || /WalletTransaction_idempotency_key/.test(error.message || '')) {
        const raced = await findWithdrawalByKey(idempotencyKey);
        if (raced) return settleRepeatedWithdrawal(raced, { userId, amount, stripe, stripeAccount, idempotencyKey });
      }
      // Another withdrawal took the balance first and the rest is held: 'Funds on hold. Available: <cents>, ...'.
      if (/funds on hold/i.test(error.message || '')) {
        // The same key sent twice at once: the first took the balance, so the second meets the hold before the
        // unique key. Its answer is that first withdrawal.
        const raced = await findWithdrawalByKey(idempotencyKey);
        if (raced) return settleRepeatedWithdrawal(raced, { userId, amount, stripe, stripeAccount, idempotencyKey });
        const available = Number((error.message.match(/Available:\s*(-?\d+)/) || [])[1]);
        throw onHold(Number.isFinite(available) ? Math.max(available, 0) : 0);
      }
      logger.error('Failed to debit wallet for withdrawal', { userId, amount, error: error.message });
      throw new Error(error.message || 'Insufficient balance');
    }

    if (tx.metadata?.request_nonce !== requestNonce) {
      return settleRepeatedWithdrawal(tx, { userId, amount, stripe, stripeAccount, idempotencyKey });
    }

    // Create Stripe Transfer to their Connect account
    try {
      const transfer = await stripe.transfers.create({
        amount,
        currency: 'usd',
        destination: stripeAccount.stripe_account_id,
        metadata: {
          type: 'wallet_withdrawal',
          user_id: userId,
          wallet_tx_id: tx.id,
        },
      }, {
        idempotencyKey,
      });

      // Update the transaction with the Stripe transfer ID
      const { error: updateErr } = await supabaseAdmin
        .from('WalletTransaction')
        .update({
          stripe_transfer_id: transfer.id,
          metadata: { ...tx.metadata, stripe_transfer_id: transfer.id },
        })
        .eq('id', tx.id);

      if (updateErr) {
        logger.error('Failed to update WalletTransaction with Stripe transfer ID', {
          txId: tx.id, transferId: transfer.id, error: updateErr.message,
        });
      }

      logger.info('Wallet withdrawal completed', {
        userId,
        amount,
        transferId: transfer.id,
        txId: tx.id,
      });

      return { ...tx, stripe_transfer_id: transfer.id };

    } catch (stripeErr) {
      // Reverse only when Stripe refused the transfer for good; never when it might exist.
      logger.error('Stripe transfer failed', {
        userId, amount, txId: tx.id, errorType: stripeErr?.type || null, error: stripeErr.message,
      });
      return settleFailedTransfer(tx, stripeErr, { userId, amount, idempotencyKey });
    }
  }

  /** See settleUnsettledWithdrawals above: withdrawals with no transfer recorded are sent, recorded or given back. */
  settleUnsettledWithdrawals(options) {
    return settleUnsettledWithdrawals(options);
  }

  /** See above: reads Stripe's list, and changes nothing. */
  findWithdrawalTransfer(stripe, tx, accountId) {
    return findWithdrawalTransfer(stripe, tx, accountId);
  }

  /** See recordWithdrawalTransfer above: Stripe's transfer.created for a wallet withdrawal. */
  recordWithdrawalTransfer(transfer) {
    return recordWithdrawalTransfer(transfer);
  }

  /** See platformAvailableCents above. */
  platformAvailableCents() {
    return platformAvailableCents();
  }

  /** See platformBalance above. */
  platformBalance() {
    return platformBalance();
  }

  // ============ INCOME CREDITS (Platform → Wallet) ============

  /**
   * Credit gig income to provider's wallet.
   * Called by processPendingTransfers job after cooling-off period.
   *
   * @param {string} payeeId - Provider user ID
   * @param {number} amount - Amount in cents (after platform fee)
   * @param {string} gigId
   * @param {string} paymentId
   * @param {string} payerId - For counterparty tracking
   * @param {{ description?: string }} [options] - Wording for the wallet history line (an invoice says so)
   * @returns {WalletTransaction}
   */
  async creditGigIncome(payeeId, amount, gigId, paymentId, payerId, { description } = {}) {
    const idempotencyKey = `gig_income:${paymentId}`;

    const { data: tx, error } = await supabaseAdmin.rpc('wallet_credit', {
      p_user_id: payeeId,
      p_amount: amount,
      p_type: 'gig_income',
      p_description: description || `Income from completed gig`,
      p_payment_id: paymentId,
      p_gig_id: gigId,
      p_counterparty_id: payerId,
      p_idempotency_key: idempotencyKey,
    });

    if (error) {
      logger.error('Failed to credit gig income', { payeeId, amount, gigId, error: error.message });
      throw new Error(`Failed to credit wallet: ${error.message}`);
    }

    logger.info('Gig income credited to wallet', { payeeId, amount, gigId, paymentId, txId: tx.id });
    return tx;
  }

  /**
   * Credit a tip to provider's wallet.
   */
  async creditTipIncome(payeeId, amount, gigId, paymentId, payerId) {
    const idempotencyKey = `tip_income:${paymentId}`;

    const { data: tx, error } = await supabaseAdmin.rpc('wallet_credit', {
      p_user_id: payeeId,
      p_amount: amount,
      p_type: 'tip_income',
      p_description: `Tip received`,
      p_payment_id: paymentId,
      p_gig_id: gigId,
      p_counterparty_id: payerId,
      p_idempotency_key: idempotencyKey,
    });

    if (error) {
      logger.error('Failed to credit tip', { payeeId, amount, error: error.message });
      throw new Error(`Failed to credit tip: ${error.message}`);
    }

    return tx;
  }

  /**
   * Refund funds back to user's wallet.
   * Used when a gig is cancelled or a dispute is resolved in user's favor.
   */
  async refundToWallet(userId, amount, gigId, paymentId, description = 'Refund') {
    const idempotencyKey = `refund:${paymentId}`;

    const { data: tx, error } = await supabaseAdmin.rpc('wallet_credit', {
      p_user_id: userId,
      p_amount: amount,
      p_type: 'refund',
      p_description: description,
      p_payment_id: paymentId,
      p_gig_id: gigId,
      p_idempotency_key: idempotencyKey,
    });

    if (error) {
      logger.error('Failed to refund to wallet', { userId, amount, error: error.message });
      throw new Error(`Failed to refund: ${error.message}`);
    }

    logger.info('Refund credited to wallet', { userId, amount, paymentId, txId: tx.id });
    return tx;
  }

  // ============ TRANSACTION HISTORY ============

  /**
   * Get paginated transaction history for a user. Each entry has its `origin`: what was sold (services/walletOrigins.js).
   */
  async getTransactions(userId, { type, unsettledWithdrawal = false, limit = 50, offset = 0, startDate, endDate } = {}) {
    let query = supabaseAdmin
      .from('WalletTransaction')
      .select(unsettledWithdrawal ? 'amount,idempotency_key,created_at' : '*', { count: 'exact' })
      .eq('user_id', userId);

    if (unsettledWithdrawal) {
      query = query.eq('type', 'withdrawal').is('stripe_transfer_id', null).neq('status', 'reversed')
        .order('created_at', { ascending: true, nullsFirst: true });
    } else {
      query = query.order('created_at', { ascending: false });
    }
    query = query.range(offset, offset + limit - 1);

    if (type) query = query.eq('type', type);
    if (startDate) query = query.gte('created_at', startDate);
    if (endDate) query = query.lte('created_at', endDate);

    const { data, error, count } = await query;

    if (error) {
      logger.error('Failed to fetch wallet transactions', { userId, error: error.message });
      throw new Error('Failed to fetch transactions');
    }

    const result = { transactions: unsettledWithdrawal ? [] : await withOrigins(data || []), total: count || 0 };
    if (unsettledWithdrawal) {
      const pending = data?.[0];
      result.withdrawalRecovery = null;
      if (pending) {
        const prefix = `withdraw:${userId}:`;
        const key = typeof pending.idempotency_key === 'string' && pending.idempotency_key.startsWith(prefix)
          ? pending.idempotency_key.slice(prefix.length) : null;
        const validKey = key && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key);
        const age = Date.now() - (typeof pending.created_at === 'string' ? Date.parse(pending.created_at) : NaN);
        result.withdrawalRecovery = {
          amountCents: Number(pending.amount),
          idempotencyKey: validKey ? key : null,
          createdAt: pending.created_at || null,
          retryable: Boolean(validKey && Number.isSafeInteger(Number(pending.amount)) && Number(pending.amount) >= 100
            && Number.isFinite(age) && age >= 0 && age < MAX_WITHDRAWAL_RETRY_AGE_MS),
        };
      }
    }
    return result;
  }

  // ============ ADMIN OPERATIONS ============

  /**
   * Admin adjustment (credit or debit).
   * For support tickets, corrections, promotions, etc.
   */
  async adminAdjustment(userId, amount, description, adminUserId) {
    const direction = amount > 0 ? 'credit' : 'debit';
    const absAmount = Math.abs(amount);
    const idempotencyKey = `admin_adj:${userId}:${crypto.randomUUID()}`;

    let result;
    if (direction === 'credit') {
      result = await supabaseAdmin.rpc('wallet_credit', {
        p_user_id: userId,
        p_amount: absAmount,
        p_type: 'adjustment',
        p_description: description,
        p_idempotency_key: idempotencyKey,
        p_metadata: { admin_user_id: adminUserId },
      });
    } else {
      result = await supabaseAdmin.rpc('wallet_debit', {
        p_user_id: userId,
        p_amount: absAmount,
        p_type: 'adjustment',
        p_description: description,
        p_idempotency_key: idempotencyKey,
        p_metadata: { admin_user_id: adminUserId },
      });
    }

    if (result.error) {
      throw new Error(`Admin adjustment failed: ${result.error.message}`);
    }

    logger.info('Admin wallet adjustment', { userId, amount, description, adminUserId });
    return result.data;
  }
}

module.exports = new WalletService();
