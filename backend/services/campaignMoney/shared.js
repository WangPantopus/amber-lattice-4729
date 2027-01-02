'use strict';

/**
 * A business mail campaign's money (Wave E, tiers E2 and E3): the pieces every file here shares.
 *
 * The money is prepaid advertising, paid to Pantopus by card and kept per campaign in `CampaignBudgetShard` rows
 * (read slots). A verified read takes one slot (the read RPC, not this code); what is left when the campaign closes
 * goes back to the card. `CampaignLedgerEntry` is the append-only record, and at any moment
 *
 *   funded = left in the shards + reads waiting out their 48 hours + reads settled + sent back to the card
 *
 * Everything here is behind the `business_mail_campaigns` FeatureFlag row (off unless the row says otherwise), and
 * the resident reward (Earn) behind `mailbox_earn_rewards`.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getFlag, isFeatureEnabled } = require('../featureFlagService');
const { getStripeClient } = require('../../stripe/getStripeClient');

const CAMPAIGNS_FLAG = 'business_mail_campaigns';
const EARN_FLAG = 'mailbox_earn_rewards';

/** PaymentIntent metadata.type of a campaign's funding payment; the webhook hooks look for it. */
const FUNDING_TYPE = 'mail_campaign_funding';

// The composer offers from $5, or what the area needs, to $5,000 (the draft routes and checkFloor hold that line); funding itself only needs a chargeable amount.
const MIN_BUDGET_CENTS = 100;
const MAX_BUDGET_CENTS = 500000;
/** The anti-fraud window: a read clears, and a closed campaign settles, this long after the fact. */
const CLEARING_MS = 48 * 60 * 60 * 1000;
/** Aggregate cells smaller than this are never shown to a business (the same floor as place/densityReader). */
const K_ANON_MIN = require('../place/densityReader').K_ANON_MIN || 10;
/** What a paper postcard costs per home, printed and posted (the composer's comparison uses the same figure). */
const PAPER_COST_PER_HOME_CENTS = 85;

/** `close_reason` of a campaign whose card payment the business's bank took back for good. */
const DISPUTE_LOST = 'dispute_lost';
/** The same after the bank decided the other way in the end: the campaign was emptied, so it stays over (settle_campaign_dispute). */
const DISPUTE_RETURNED = 'dispute_returned';

/** Statuses in which a campaign holds money that is not settled yet. */
const HOLDING = ['funded', 'scheduled', 'dispatching', 'active', 'paused', 'budget_exhausted', 'settling'];

/** The campaigns made here: paid for, or a free note (an older AdCampaign row is neither). */
const OURS = 'funded_at.not.is.null,audience_mode.eq.own_customers';

let stripeClient = null;
function stripe() {
  if (!stripeClient) stripeClient = getStripeClient();
  return stripeClient;
}

function fail(statusCode, code, message, extra = {}) {
  return Object.assign(new Error(message), { statusCode, code, ...extra });
}

/** True when the campaigns switch is on for this person ({ id, role } or an id). */
function campaignsOn(user) {
  return isFeatureEnabled(CAMPAIGNS_FLAG, user);
}

/** True when the campaigns switch is on for anyone at all: the jobs and webhook hooks do nothing otherwise. */
async function campaignsAnywhere() {
  const flag = await getFlag(CAMPAIGNS_FLAG);
  return Boolean(flag) && (flag.enabled_globally || flag.enabled_for_internal_team || (flag.beta_user_ids || []).length > 0);
}

function money(cents) {
  return `$${(Number(cents || 0) / 100).toFixed(2)}`;
}

function must(result, what) {
  if (result.error) {
    logger.error('campaignMoney.db_error', { what, error: result.error.message, code: result.error.code });
    throw fail(503, 'CAMPAIGN_MONEY_UNAVAILABLE', "We couldn't reach the campaign's records. Please try again.");
  }
  return result.data;
}

async function loadCampaign(campaignId) {
  return must(await supabaseAdmin.from('AdCampaign').select('*').eq('id', campaignId).maybeSingle(), 'campaign.read');
}

/**
 * Moves a campaign from one of `from` to `to` (plus `fields`), and answers the new row, or null when the campaign
 * was no longer in one of those statuses (someone else moved it first). `match`: columns that must still hold these
 * values too.
 */
async function moveCampaign(campaignId, from, to, fields = {}, match = {}) {
  let move = supabaseAdmin.from('AdCampaign')
    .update({ ...fields, status: to, metrics_dirty: true, updated_at: new Date().toISOString() })
    .eq('id', campaignId).in('status', Array.isArray(from) ? from : [from]);
  for (const [column, value] of Object.entries(match)) move = value == null ? move.is(column, null) : move.eq(column, value);
  const rows = must(await move.select('*'), `campaign.move.${to}`);
  return rows?.[0] || null;
}

/** One ledger row; a repeat with the same idempotency key is a no-op. Answers true when this call wrote it. */
async function writeLedger(entry) {
  const { error } = await supabaseAdmin.from('CampaignLedgerEntry').insert(entry);
  if (!error) return true;
  if (error.code === '23505') return false;
  logger.error('campaignMoney.ledger_write_failed', { type: entry.entry_type, error: error.message });
  throw fail(503, 'CAMPAIGN_MONEY_UNAVAILABLE', "We couldn't reach the campaign's records. Please try again.");
}

async function ledgerRows(campaignId, types) {
  return must(await supabaseAdmin.from('CampaignLedgerEntry')
    .select('id, entry_type, amount_cents, direction, delivery_id, earn_transaction_id, stripe_ref, idempotency_key, metadata, created_at')
    .eq('campaign_id', campaignId).in('entry_type', types).order('created_at', { ascending: true }).limit(1000), 'ledger.read') || [];
}

async function ledgerCount(campaignId, type) {
  const { count, error } = await supabaseAdmin.from('CampaignLedgerEntry')
    .select('id', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('entry_type', type);
  if (error) throw fail(503, 'CAMPAIGN_MONEY_UNAVAILABLE', "We couldn't reach the campaign's records. Please try again.");
  return count || 0;
}

async function shardTotals(campaignId) {
  const rows = must(await supabaseAdmin.from('CampaignBudgetShard')
    .select('shard_idx, remaining_slots, remaining_cents').eq('campaign_id', campaignId), 'shards.read') || [];
  return {
    shards: rows.length,
    remaining_slots: rows.reduce((sum, row) => sum + Number(row.remaining_slots || 0), 0),
    remaining_cents: rows.reduce((sum, row) => sum + Number(row.remaining_cents || 0), 0),
  };
}

/**
 * One of the Wave E money RPCs (jsonb `{ success, error?, changed?, ... }`). A refusal (`success: false`) throws
 * with the RPC's own error code, so no caller mistakes it for done.
 */
async function rpc(name, args) {
  const data = must(await supabaseAdmin.rpc(name, args), `rpc.${name}`);
  const answer = Array.isArray(data) ? data[0] : data;
  if (answer && typeof answer === 'object' && answer.success === false) {
    throw fail(409, `RPC_${answer.error || 'REFUSED'}`, `The campaign's records refused that (${answer.error || 'refused'}).`, { rpc: answer });
  }
  return answer;
}

/** A number out of an RPC answer that may be a bare number, a row, or jsonb with one of `keys`. */
function rpcNumber(data, keys) {
  const value = Array.isArray(data) ? data[0] : data;
  if (value == null) return null;
  if (typeof value === 'number' || (typeof value === 'string' && /^-?\d+$/.test(value))) return Number(value);
  for (const key of keys) {
    if (value[key] != null && Number.isFinite(Number(value[key]))) return Number(value[key]);
  }
  return null;
}

module.exports = {
  CAMPAIGNS_FLAG, EARN_FLAG, FUNDING_TYPE, MIN_BUDGET_CENTS, MAX_BUDGET_CENTS, CLEARING_MS, K_ANON_MIN,
  PAPER_COST_PER_HOME_CENTS, HOLDING, OURS, DISPUTE_LOST, DISPUTE_RETURNED,
  stripe, fail, campaignsOn, campaignsAnywhere, money, must, loadCampaign, moveCampaign, writeLedger, ledgerRows,
  ledgerCount, shardTotals, rpc, rpcNumber,
};
