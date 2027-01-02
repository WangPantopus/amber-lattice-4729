'use strict';

/**
 * Resident rewards for verified reads (Wave E tier E3, E-PR5), behind `mailbox_earn_rewards` and the saturation
 * gate (earnGate.js).
 *
 * A reward is born inside the read RPC (complete_campaign_read_session): one EarnTransaction per home per campaign,
 * already backed by a read slot taken from the campaign's budget, clearing 48 hours later. This file does the rest:
 *
 *   verified, 48h passed, risk under 60, reader not suspended, campaign not disputed
 *       → wallet_credit('earn_ad_income', key `earn_read:<id>`), ledger `read_settled`, status `paid`
 *   under review at 48h, or the reader is suspended
 *       → release_campaign_read_slot: the slot and its cents go back to the business's budget, ledger
 *         `read_released_fraud`, status `rejected`
 *
 * The wallet stays earnings-only: a reward can only be withdrawn to the resident's bank (walletService.withdraw).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('./shared');
const earnGate = require('./earnGate');

const { readByIds } = require('../businessMoney/shared');
const { DateTime } = require('luxon');
const { OPENS_A_MINUTE } = require('../coupons/readSessions');

const { must, money } = shared;

const PENDING = ['pending', 'verified', 'under_review'];
const REVIEW_AT = 60;
const SUSPEND_AT = 85;
const SUSPENSION_DAYS = 7;
/** From here in a calendar year, rewards wait for a tax ID on the payout account. In cents. */
const TAX_THRESHOLD_CENTS = 60000;
/** The Earn screen offers cash-out from here (spec surface 4). The wallet's own minimum still applies below it. */
const CASH_OUT_MIN_CENTS = 1000;
const TX_COLUMNS = 'id, user_id, campaign_id, delivery_id, home_id, amount_cents, status, risk_score, risk_flags, dwell_ms, opened_at, verified_at, clearing_ends_at, created_at';

// ─── Settling rewards ──────────────────────────────────────────────────────

async function suspended(userId) {
  const nowIso = new Date().toISOString();
  const [{ data: rows }, { data: user }] = await Promise.all([
    supabaseAdmin.from('EarnSuspension').select('id, expires_at').eq('user_id', userId).eq('resolved', false).limit(5),
    supabaseAdmin.from('User').select('earn_suspended_until').eq('id', userId).maybeSingle(),
  ]);
  return (rows || []).some((row) => !row.expires_at || row.expires_at > nowIso)
    || Boolean(user?.earn_suspended_until && user.earn_suspended_until > nowIso);
}

/** The slot and its cents back to the business, the reward rejected. True when the read is no longer pending. */
async function release(tx, reason) {
  try {
    await shared.rpc('release_campaign_read_slot', { p_delivery_id: tx.delivery_id, p_reason: reason });
    return true;
  } catch (err) {
    // Nothing reserved (or the budget already went back to the card, or the read was already settled as ad revenue):
    // there is no slot to return, only a reward to turn down so the campaign never deadlocks on a rejected reward.
    if (['RPC_READ_NOT_RESERVED', 'RPC_CAMPAIGN_SETTLED', 'RPC_DELIVERY_NOT_FOUND', 'RPC_READ_ALREADY_SETTLED'].includes(err.code)) {
      if (err.code === 'RPC_READ_ALREADY_SETTLED') {
        // Guard against a crash between wallet_credit and updating EarnTransaction: if the wallet was already credited,
        // reconcile EarnTransaction as 'paid' instead of wrongly flipping it to 'rejected'.
        const { data: existingWalletTx, error: walletLookupErr } = await supabaseAdmin.from('WalletTransaction')
          .select('id').eq('idempotency_key', `earn_read:${tx.id}`).maybeSingle();
        if (walletLookupErr) {
          logger.warn('campaignMoney.earn_release_wallet_lookup_failed', { earnTransactionId: tx.id, error: walletLookupErr.message });
          return false;
        }
        if (existingWalletTx?.id) {
          must(await supabaseAdmin.from('EarnTransaction')
            .update({ status: 'paid', wallet_tx_id: existingWalletTx.id, reviewed_at: new Date().toISOString() })
            .eq('id', tx.id).in('status', PENDING), 'earn.paid_reconcile');
          return true;
        }
      }
      must(await supabaseAdmin.from('EarnTransaction')
        .update({ status: 'rejected', review_reason: reason, reviewed_at: new Date().toISOString() })
        .eq('id', tx.id).in('status', PENDING), 'earn.reject');
      return true;
    }
    logger.warn('campaignMoney.earn_release_failed', { earnTransactionId: tx.id, code: err.code, error: err.message });
    return false;
  }
}

async function markPaid(tx, walletTxId) {
  must(await supabaseAdmin.from('EarnTransaction')
    .update({ status: 'paid', wallet_tx_id: walletTxId, reviewed_at: new Date().toISOString() })
    .eq('id', tx.id).in('status', PENDING), 'earn.paid');
  return true;
}

/** A reward a wallet can't take (a frozen one, say) is tried for this long, then turned down. */
const CREDIT_TRIES_MS = 7 * 24 * 60 * 60 * 1000;

/** When a reward was first tried: its ledger row, written just before. Not when it cleared, as a dispute can come between. */
async function firstTriedAt(tx) {
  const row = must(await supabaseAdmin.from('CampaignLedgerEntry').select('created_at')
    .eq('idempotency_key', `read_settled:${tx.delivery_id}`).maybeSingle(), 'earn.first_tried');
  return row ? Date.parse(row.created_at) : Date.now();
}

async function pay(tx, campaign) {
  const cents = Number(tx.amount_cents);
  const price = Number(campaign.price_per_read_cents);
  if (!(cents > 0) || cents > price) return (await release(tx, 'reward_amount_invalid')) ? 'rejected' : false;
  // The ledger row goes first: once it exists the slot can no longer be released, so a read is never both paid and
  // returned. Every step repeats safely after a crash.
  await shared.writeLedger({
    campaign_id: campaign.id, entry_type: 'read_settled', amount_cents: price, direction: 'debit',
    delivery_id: tx.delivery_id, earn_transaction_id: tx.id, idempotency_key: `read_settled:${tx.delivery_id}`,
    metadata: { resident_reward_cents: cents, pantopus_ad_revenue_cents: price - cents },
  });
  const { data: walletTx, error } = await supabaseAdmin.rpc('wallet_credit', {
    p_user_id: tx.user_id,
    p_amount: cents,
    p_type: 'earn_ad_income',
    p_description: 'Reward for reading local mail',
    p_counterparty_id: campaign.business_user_id,
    p_idempotency_key: `earn_read:${tx.id}`,
    p_metadata: { campaign_id: campaign.id, delivery_id: tx.delivery_id, home_id: tx.home_id, earn_transaction_id: tx.id },
  });
  if (error || !walletTx?.id) {
    logger.error('campaignMoney.earn_credit_failed', { earnTransactionId: tx.id, error: error?.message });
    // One wallet never keeps a campaign from closing, or a business from its refund.
    if (Date.now() - await firstTriedAt(tx) < CREDIT_TRIES_MS) return false;
    return (await release(tx, 'wallet_unavailable')) ? 'rejected' : false;
  }
  return markPaid(tx, walletTx.id);
}

/** One pending reward: 'paid' | 'rejected' | 'pending'. */
async function settleOne(tx, campaign) {
  if (!campaign || campaign.status === 'disputed') return 'pending';
  if (!tx.clearing_ends_at || new Date(tx.clearing_ends_at).getTime() > Date.now()) return 'pending';
  if (!tx.delivery_id) return 'pending';
  if (await suspended(tx.user_id)) return (await release(tx, 'reader_suspended')) ? 'rejected' : 'pending';
  if (tx.status === 'under_review' || Number(tx.risk_score) >= REVIEW_AT) {
    return (await release(tx, 'risk_review_failed')) ? 'rejected' : 'pending';
  }
  const paid = await pay(tx, campaign);
  return paid === 'rejected' ? 'rejected' : paid ? 'paid' : 'pending';
}

async function settleRows(rows) {
  const out = { paid: 0, rejected: 0, pending: 0 };
  if (rows.length === 0) return out;
  const ids = [...new Set(rows.map((row) => row.campaign_id))];
  const campaigns = await readByIds(ids, (some) => supabaseAdmin.from('AdCampaign')
    .select('id, status, business_user_id, price_per_read_cents').in('id', some));
  const byId = new Map(campaigns.map((row) => [row.id, row]));
  for (const tx of rows) {
    try {
      out[await settleOne(tx, byId.get(tx.campaign_id))] += 1;
    } catch (err) {
      out.pending += 1;
      logger.error('campaignMoney.earn_settle_failed', { earnTransactionId: tx.id, error: err.message });
    }
  }
  return out;
}

/** Every pending reward of one campaign; `pending` is how many are still not settled afterwards. */
async function settleCampaignRewards(campaignId) {
  const out = { paid: 0, rejected: 0, pending: 0 };
  const PAGE = 1000;
  let afterId = null;
  for (;;) {
    let query = supabaseAdmin.from('EarnTransaction').select(TX_COLUMNS)
      .eq('campaign_id', campaignId).in('status', PENDING)
      .order('id', { ascending: true }).limit(PAGE);
    if (afterId) query = query.gt('id', afterId);
    const rows = must(await query, 'earn.campaign_rows') || [];
    if (rows.length === 0) break;
    const res = await settleRows(rows);
    out.paid += res.paid;
    out.rejected += res.rejected;
    out.pending += res.pending;
    if (rows.length < PAGE) break;
    afterId = rows[rows.length - 1].id;
  }
  return out;
}

/** The hourly job: every reward whose 48 hours have passed. A disputed campaign's wait for the bank, out of the way. */
async function settleVerifiedEarnRewards() {
  const rows = must(await supabaseAdmin.from('EarnTransaction').select(`${TX_COLUMNS}, campaign:campaign_id!inner(status)`)
    .neq('campaign.status', 'disputed').in('status', PENDING).lte('clearing_ends_at', new Date().toISOString())
    .order('clearing_ends_at', { ascending: true }).limit(500), 'earn.due_rows') || [];
  return settleRows(rows);
}

/** A lost chargeback: the campaign's money went back through the bank, so its pending rewards are turned down. */
async function rejectPendingForCampaign(campaignId, reason) {
  must(await supabaseAdmin.from('EarnTransaction')
    .update({ status: 'rejected', review_reason: reason, reviewed_at: new Date().toISOString() })
    .eq('campaign_id', campaignId).in('status', PENDING), 'earn.reject_campaign');
}

// ─── The 15-minute risk review ─────────────────────────────────────────────

/** What a person's pending reads look like together: the signals one read alone can't show. */
function reviewSignals(rows, interacted) {
  const flags = [];
  let score = 0;
  const times = rows.map((row) => new Date(row.opened_at || row.created_at).getTime()).sort((a, b) => a - b);
  // More opens inside any 60 seconds than one person can read one after another (a verified read takes 8 seconds).
  if (times.some((time, i) => i + OPENS_A_MINUTE < times.length && times[i + OPENS_A_MINUTE] - time <= 60 * 1000)) { score += 45; flags.push('open_velocity'); }
  // The same dwell, to within a tenth of a second, five times: a clock, not a person.
  const dwells = rows.map((row) => Number(row.dwell_ms)).filter((ms) => ms > 0).sort((a, b) => a - b);
  if (dwells.some((ms, i) => i + 4 < dwells.length && dwells[i + 4] - ms <= 100)) { score += 35; flags.push('dwell_regular'); }
  // Fifteen paid reads in a row and never a clip or a redemption.
  if (rows.length >= 15 && !rows.some((row) => interacted.has(row.delivery_id))) { score += 20; flags.push('no_interaction'); }
  return { score: Math.min(100, score), flags };
}

async function suspend(userId, score, flags) {
  if (await suspended(userId)) return false;
  const expiresAt = new Date(Date.now() + SUSPENSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  must(await supabaseAdmin.from('EarnSuspension').insert({
    user_id: userId, reason: `Risk score ${score}: ${flags.join(', ') || 'review'}`, risk_score: score,
    duration_days: SUSPENSION_DAYS, expires_at: expiresAt,
  }), 'earn.suspend');
  must(await supabaseAdmin.from('User').update({ earn_suspended_until: expiresAt }).eq('id', userId), 'earn.suspend_user');
  logger.warn('campaignMoney.earn_suspended', { userId, score, flags });
  return true;
}

/**
 * Looks at every person's pending campaign rewards together, raises the risk score of the ones that look farmed,
 * holds them for review at 60, and at 85 suspends the person's Earn for 7 days and returns their pending reads'
 * slots to the businesses. (The per-read signals, shared device and address included, are scored when the read
 * closes, by the read-session code.)
 */
async function reviewRisk() {
  const out = { people: 0, held: 0, suspended: 0, released: 0 };
  const PAGE = 1000;
  const MAX_ROWS = 25000;
  const rows = [];
  let afterId = null;
  while (rows.length < MAX_ROWS) {
    let query = supabaseAdmin.from('EarnTransaction').select(TX_COLUMNS)
      .not('campaign_id', 'is', null).in('status', PENDING)
      .order('id', { ascending: true }).limit(PAGE);
    if (afterId) query = query.gt('id', afterId);
    const page = must(await query, 'earn.review_rows') || [];
    rows.push(...page);
    if (page.length < PAGE) break;
    afterId = page[page.length - 1].id;
  }
  if (rows.length === 0) return out;
  const byUser = new Map();
  for (const row of rows) {
    const list = byUser.get(row.user_id);
    if (list) list.push(row);
    else byUser.set(row.user_id, [row]);
  }
  const deliveryIds = rows.map((row) => row.delivery_id).filter(Boolean);
  const interacted = new Set();
  for (let i = 0; i < deliveryIds.length; i += 200) {
    const found = must(await supabaseAdmin.from('CampaignDelivery').select('id')
      .in('id', deliveryIds.slice(i, i + 200)).or('clipped_at.not.is.null,redeemed_at.not.is.null'), 'earn.review_deliveries') || [];
    found.forEach((row) => interacted.add(row.id));
  }
  for (const [userId, own] of byUser) {
    out.people += 1;
    const signals = reviewSignals(own, interacted);
    const worst = Math.max(signals.score, ...own.map((row) => Number(row.risk_score) || 0));
    for (const tx of own) {
      const score = Math.max(Number(tx.risk_score) || 0, signals.score);
      const flags = [...new Set([...(Array.isArray(tx.risk_flags) ? tx.risk_flags : []), ...signals.flags])];
      const hold = score >= REVIEW_AT && tx.status !== 'under_review';
      const sameFlags = flags.length === (Array.isArray(tx.risk_flags) ? tx.risk_flags.length : 0);
      if (score === Number(tx.risk_score) && !hold && sameFlags) continue;
      must(await supabaseAdmin.from('EarnTransaction')
        .update({ risk_score: score, risk_flags: flags, ...(hold ? { status: 'under_review' } : {}) })
        .eq('id', tx.id).in('status', PENDING), 'earn.review_write');
      if (hold) out.held += 1;
    }
    if (worst >= SUSPEND_AT) {
      const flags = [...new Set(own.flatMap((row) => (Array.isArray(row.risk_flags) ? row.risk_flags : [])).concat(signals.flags))];
      if (await suspend(userId, worst, flags)) out.suspended += 1;
      for (const tx of own) {
        if (tx.delivery_id && await release(tx, 'auto_suspended')) out.released += 1;
      }
    }
  }
  return out;
}

// ─── The $600 tracker ──────────────────────────────────────────────────────

async function sumEarnCents(userId, sinceIso) {
  let total = 0;
  for (let from = 0; from < 50000; from += 1000) {
    let query = supabaseAdmin.from('WalletTransaction').select('amount')
      .eq('user_id', userId).eq('type', 'earn_ad_income').eq('direction', 'credit').eq('status', 'completed');
    if (sinceIso) query = query.gte('created_at', sinceIso);
    const rows = must(await query.order('created_at', { ascending: true }).range(from, from + 999), 'earn.sum') || [];
    total += rows.reduce((sum, row) => sum + Number(row.amount), 0);
    if (rows.length < 1000) break;
  }
  return total;
}

const taxInfoCache = new Map();
const TAX_INFO_CACHE_MAX = 2000;
const TAX_INFO_TRUE_TTL_MS = 5 * 60 * 1000;
const TAX_INFO_FALSE_TTL_MS = 60 * 1000;
const EARN_PAID_YEAR_TTL_MS = 5 * 60 * 1000;
let earnPaidYearCache = { year: 0, value: false, until: 0 };

/** The year and the month of a reward turn at midnight Pacific, where the rewards are. */
const pacific = (unit) => DateTime.now().setZone('America/Los_Angeles').startOf(unit);

/** True when any reward was paid this year (cached 5m, so pausing Earn never lets go of what waits for a tax ID). */
async function anyEarnPaidThisYear() {
  const start = pacific('year');
  const { year } = start;
  const now = Date.now();
  if (earnPaidYearCache.year === year && earnPaidYearCache.until > now) return earnPaidYearCache.value;
  const { data, error } = await supabaseAdmin.from('WalletTransaction').select('id')
    .eq('type', 'earn_ad_income').gte('created_at', start.toUTC().toISO()).limit(1);
  if (error) throw new Error(error.message);
  const value = Array.isArray(data) && data.length > 0;
  earnPaidYearCache = { year, value, until: now + EARN_PAID_YEAR_TTL_MS };
  return value;
}

/** Whether the person's Stripe payout account has a tax ID on file. Null when it can't be told right now. */
async function taxInfoOnFile(userId, { fresh = false } = {}) {
  const hit = taxInfoCache.get(userId);
  if (hit && hit.until > Date.now() && (hit.value === true || !fresh)) return hit.value;
  const { data: account } = await supabaseAdmin.from('StripeAccount').select('stripe_account_id').eq('user_id', userId).maybeSingle();
  if (!account?.stripe_account_id) return false;
  try {
    const stripeAccount = await shared.stripe().accounts.retrieve(account.stripe_account_id);
    const hasTax = Boolean(stripeAccount.individual?.id_number_provided || stripeAccount.company?.tax_id_provided);
    if (taxInfoCache.size >= TAX_INFO_CACHE_MAX) taxInfoCache.delete(taxInfoCache.keys().next().value);
    taxInfoCache.set(userId, { value: hasTax, until: Date.now() + (hasTax ? TAX_INFO_TRUE_TTL_MS : TAX_INFO_FALSE_TTL_MS) });
    return hasTax;
  } catch (err) {
    logger.warn('campaignMoney.tax_info_unreadable', { error: err.message });
    // Screens don't ask Stripe again at every opening; a withdrawal always does.
    taxInfoCache.set(userId, { value: null, until: Date.now() + TAX_INFO_FALSE_TTL_MS });
    return null;
  }
}

/** This calendar year's rewards against the $600 line. */
async function taxStatus(userId, { fresh = false } = {}) {
  const start = pacific('year');
  const ytd = await sumEarnCents(userId, start.toUTC().toISO());
  const reached = ytd >= TAX_THRESHOLD_CENTS;
  const onFile = reached ? await taxInfoOnFile(userId, { fresh }) : null;
  return {
    year: start.year,
    ytd_cents: ytd,
    ytd_text: money(ytd),
    threshold_cents: TAX_THRESHOLD_CENTS,
    remaining_to_threshold_cents: Math.max(0, TAX_THRESHOLD_CENTS - ytd),
    threshold_reached: reached,
    tax_info_required: reached && onFile !== true,
  };
}

/**
 * What is left of a person's rewards in their wallet. The wallet is one sum, so its history is gone through in order: money going out
 * takes other income first and rewards last. A withdrawal that came back is as if it had never left.
 */
async function rewardsLeft(userId) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    if (from >= 50000) throw new Error('This wallet has too many entries to go through');
    // eslint-disable-next-line no-await-in-loop -- page after page
    const page = must(await supabaseAdmin.from('WalletTransaction').select('id, type, direction, amount, metadata')
      .eq('user_id', userId).order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, from + 999), 'earn.history') || [];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  const cameBack = new Set(rows.filter((row) => row.type === 'withdrawal_reversal' && row.metadata?.original_tx_id)
    .flatMap((row) => [row.id, row.metadata.original_tx_id]));
  let other = 0;
  let rewards = 0;
  for (const row of rows.filter(({ id }) => !cameBack.has(id))) {
    const amount = Number(row.amount);
    if (row.direction === 'credit') {
      if (row.type === 'earn_ad_income') rewards += amount; else other += amount;
    } else {
      const fromOther = Math.min(other, amount);
      other -= fromOther;
      rewards = Math.max(0, rewards - (amount - fromOther));
    }
  }
  return rewards;
}

/**
 * The rewards that stay in the wallet until there is a tax ID on the payout account: none below the yearly amount, or for anyone who has
 * no rewards. Other income never waits for it.
 * @returns {Promise<{cents: number}>}
 */
async function rewardHold(userId, { fresh = false } = {}) {
  try {
    if (!(await earnGate.earnAnywhere()) && !(await anyEarnPaidThisYear())) return { cents: 0 };
    if (!(await taxStatus(userId, { fresh })).tax_info_required) return { cents: 0 };
  } catch (err) {
    // Whether anything waits couldn't be told. That must not stop everyone's withdrawals: the wallet's own rules still apply, and the
    // next withdrawal is checked again.
    logger.warn('campaignMoney.tax_hold_unreadable', { error: err.message });
    return { cents: 0 };
  }
  // Something does wait. How much is never guessed too low: without the history it is all they ever got, and without that nothing leaves.
  try {
    return { cents: await rewardsLeft(userId) };
  } catch (err) {
    logger.warn('campaignMoney.tax_hold_from_sum', { error: err.message });
    return { cents: await sumEarnCents(userId, null) };
  }
}

// ─── GET /api/mailbox/v2/earn/summary ──────────────────────────────────────

/** The Earn screen's numbers, or null when Earn isn't open where this person lives (the route answers 404). */
async function summary(userId) {
  const area = await earnGate.openAreaForUser(userId);
  if (!area) return null;
  // eslint-disable-next-line global-require
  const walletService = require('../walletService');
  const monthStart = pacific('month').toUTC().toISO();
  const [optedIn, wallet, hold, owed, clearingRows, paidRows, month, lifetime, tax, waiting] = await Promise.all([
    earnGate.earnOptedIn(userId),
    walletService.getWallet(userId),
    walletService.getDisputeHold(userId),
    walletService.getOpenDebt(userId),
    supabaseAdmin.from('EarnTransaction').select('id, campaign_id, amount_cents, clearing_ends_at, created_at')
      .eq('user_id', userId).not('campaign_id', 'is', null).in('status', PENDING).order('created_at', { ascending: false }).limit(50),
    supabaseAdmin.from('EarnTransaction').select('id, campaign_id, amount_cents, reviewed_at, created_at')
      .eq('user_id', userId).not('campaign_id', 'is', null).eq('status', 'paid').order('reviewed_at', { ascending: false }).limit(20),
    sumEarnCents(userId, monthStart),
    sumEarnCents(userId, null),
    taxStatus(userId),
    rewardHold(userId),
  ]);
  const clearing = must(clearingRows, 'earn.summary_clearing') || [];
  const paid = must(paidRows, 'earn.summary_paid') || [];
  const campaignIds = [...new Set([...clearing, ...paid].map((row) => row.campaign_id))];
  const names = new Map();
  if (campaignIds.length > 0) {
    const campaigns = must(await supabaseAdmin.from('AdCampaign').select('id, business_user_id').in('id', campaignIds), 'earn.summary_campaigns') || [];
    const businesses = must(await supabaseAdmin.from('User').select('id, name')
      .in('id', [...new Set(campaigns.map((row) => row.business_user_id))]), 'earn.summary_businesses') || [];
    const nameOf = new Map(businesses.map((row) => [row.id, row.name || 'A local business']));
    campaigns.forEach((row) => names.set(row.id, nameOf.get(row.business_user_id) || 'A local business'));
  }
  const available = Math.max(0, Number(wallet?.balance || 0) - hold.cents - owed - waiting.cents);
  const clearingCents = clearing.reduce((sum, row) => sum + Number(row.amount_cents || 0), 0);
  const item = (row, when) => ({
    id: row.id, business_name: names.get(row.campaign_id) || 'A local business',
    amount_cents: Number(row.amount_cents || 0), amount_text: money(row.amount_cents), ...when,
  });
  return {
    area: { zipcode: area.zipcode || null, city: area.city || null, state: area.state || null },
    reward_cents: area.reward_cents,
    // The person's own switch. Off: offers still arrive and work; their reads create no reward.
    opted_in: optedIn,
    wallet: {
      available_cents: available,
      available_text: money(available),
      currency: wallet?.currency || 'usd',
      frozen: Boolean(wallet?.frozen),
      cash_out_min_cents: CASH_OUT_MIN_CENTS,
      // Rewards that wait for a tax ID; everything else in the wallet can be cashed out.
      waiting_for_tax_id_cents: waiting.cents,
      can_cash_out: available >= CASH_OUT_MIN_CENTS && !wallet?.frozen,
    },
    clearing: {
      total_cents: clearingCents,
      total_text: money(clearingCents),
      count: clearing.length,
      hours: shared.CLEARING_MS / 3600000,
      items: clearing.map((row) => item(row, { read_at: row.created_at, clears_at: row.clearing_ends_at })),
    },
    recent: paid.map((row) => item(row, { paid_at: row.reviewed_at || row.created_at })),
    this_month_cents: month,
    this_month_text: money(month),
    lifetime_cents: lifetime,
    lifetime_text: money(lifetime),
    tax,
  };
}

/**
 * PATCH /api/mailbox/v2/earn/preference: the person's switch. Null when Earn isn't open where they live (404).
 */
async function setOptIn(userId, optedIn) {
  if (!(await earnGate.openAreaForUser(userId))) return null;
  must(await supabaseAdmin.from('MailPreferences')
    .upsert({ user_id: userId, earn_from_local_mail: optedIn, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }), 'earn.opt_in');
  return { opted_in: optedIn };
}

module.exports = {
  setOptIn,
  settleCampaignRewards, settleVerifiedEarnRewards, rejectPendingForCampaign, reviewRisk, reviewSignals,
  taxStatus, rewardHold, summary, TAX_THRESHOLD_CENTS, CASH_OUT_MIN_CENTS,
};
