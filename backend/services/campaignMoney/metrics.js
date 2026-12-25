'use strict';

/**
 * A campaign's numbers (Wave E, E-PR4).
 *
 * `rollupDirty` is the 60-second job: residents' opens, reads, clips and redemptions touch only their own
 * CampaignDelivery / OfferRedemption row and set `AdCampaign.metrics_dirty`; this adds them up into the campaign's
 * count columns, so the campaign row is never locked by a read.
 *
 * `metricsFor` is what the business sees. It is aggregate only: no home, person, address or timestamp of any one
 * read ever leaves here, and a funnel cell smaller than 10 is withheld (`null`, `suppressed: true`). The budget
 * figures are the business's own bill, so they are exact.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('./shared');
const { slotsOf } = require('./funding');
const { customerLines } = require('../returnedRefunds');

const { must, money, K_ANON_MIN } = shared;
const PAGE = 1000;

async function count(query, what) {
  const { count: n, error } = await query;
  if (error) throw Object.assign(new Error(`${what}: ${error.message}`), { statusCode: 503, code: 'CAMPAIGN_MONEY_UNAVAILABLE' });
  return n || 0;
}

const deliveries = (campaignId) => supabaseAdmin.from('CampaignDelivery')
  .select('id', { count: 'exact', head: true }).eq('campaign_id', campaignId);

/**
 * A campaign's used coupons, added up a page at a time: one read answers at most 1,000 rows (the API's own cap), so a
 * bigger campaign would otherwise lose the sales past the first page.
 */
async function redemptionTotals(campaignId) {
  const totals = { online: 0, inStore: 0, salesCents: 0 };
  let after = null;
  for (;;) {
    let query = supabaseAdmin.from('OfferRedemption').select('id, verified_by_user_id, order_total_cents')
      .eq('campaign_id', campaignId).eq('status', 'redeemed').order('id', { ascending: true }).limit(PAGE);
    if (after) query = query.gt('id', after);
    const rows = must(await query, 'rollup.redemptions') || [];
    for (const row of rows) {
      if (row.verified_by_user_id) totals.inStore += 1; else totals.online += 1;
      totals.salesCents += Number(row.order_total_cents) || 0;
    }
    if (rows.length < PAGE) return totals;
    after = rows[rows.length - 1].id;
  }
}

/** Adds one campaign's deliveries and redemptions up into its count columns. */
async function rollupCampaign(campaignId) {
  const nowIso = new Date().toISOString();
  // The mark comes off first: a read that lands while this is counting marks the campaign again for the next run.
  must(await supabaseAdmin.from('AdCampaign').update({ metrics_dirty: false }).eq('id', campaignId), 'rollup.unmark');
  const [delivered, opened, read, clipped, optOut, redeemed] = await Promise.all([
    count(deliveries(campaignId).lte('deliver_at', nowIso).neq('status', 'suppressed'), 'delivered'),
    count(deliveries(campaignId).not('opened_at', 'is', null), 'opened'),
    count(deliveries(campaignId).not('verified_read_at', 'is', null), 'read'),
    count(deliveries(campaignId).not('clipped_at', 'is', null), 'clipped'),
    count(deliveries(campaignId).in('status', ['dismissed', 'suppressed']), 'opt_out'),
    redemptionTotals(campaignId),
  ]);
  const fields = {
    delivered_count: delivered,
    viewed_count: opened, // "Opened": the table had this column before Wave E; the spec adds no opened_count.
    verified_read_count: read,
    clipped_count: clipped,
    redeemed_online_count: redeemed.online,
    redeemed_instore_count: redeemed.inStore,
    attributed_sales_cents: redeemed.salesCents,
    opt_out_count: optOut,
  };
  must(await supabaseAdmin.from('AdCampaign').update(fields).eq('id', campaignId), 'rollup.write');
  return fields;
}

/** The 60-second job: every campaign marked dirty (funded campaigns and free customer notes alike). */
async function rollupDirty() {
  const dirty = must(await supabaseAdmin.from('AdCampaign').select('id').eq('metrics_dirty', true)
    .or(shared.OURS).limit(200), 'rollup.dirty') || [];
  // One whose morning has come since it was got ready was counted before anything had arrived.
  const arrived = must(await supabaseAdmin.from('AdCampaign').select('id').eq('delivered_count', 0).eq('metrics_dirty', false)
    .not('dispatch_completed_at', 'is', null).lte('starts_at', new Date().toISOString())
    .gte('starts_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()).or(shared.OURS).limit(200), 'rollup.arrived') || [];
  const rows = [...dirty, ...arrived];
  let failed = 0;
  for (const row of rows) {
    try { await rollupCampaign(row.id); } catch (err) {
      failed += 1;
      logger.warn('campaignMoney.rollup_failed', { campaignId: row.id, error: err.message });
      await supabaseAdmin.from('AdCampaign').update({ metrics_dirty: true }).eq('id', row.id);
    }
  }
  return { rolled: rows.length - failed, failed };
}

// ─── What the business sees ────────────────────────────────────────────────

/** A count as the business may see it: withheld under the k-anonymity floor. */
function cell(n) {
  const value = Number(n) || 0;
  return value >= K_ANON_MIN ? { count: value, suppressed: false } : { count: null, suppressed: true };
}

/**
 * Where the coupons were used, next to their total. The total is shown, so one withheld side could be worked out from
 * the other: both show or neither does. A side nobody used says nothing about anyone and is shown as 0.
 */
function splitCells(online, inStore) {
  const hidden = { count: null, suppressed: true };
  const small = (n) => n > 0 && n < K_ANON_MIN;
  if (online + inStore < K_ANON_MIN || small(online) || small(inStore)) return { online: hidden, in_store: { ...hidden } };
  return { online: { count: online, suppressed: false }, in_store: { count: inStore, suppressed: false } };
}

function rate(part, whole) {
  return part.count != null && whole.count ? Math.round((part.count / whole.count) * 1000) / 10 : null;
}

/** The budget, from the ledger and the shards: exact cents, and the conservation identity's drift (0). */
async function budgetOf(campaign) {
  const price = Number(campaign.price_per_read_cents) || 0;
  const [shards, fundedRows, refundRows, reserved, settled, released] = await Promise.all([
    shared.shardTotals(campaign.id),
    shared.ledgerRows(campaign.id, ['funded']),
    shared.ledgerRows(campaign.id, ['unspent_refund_pending', 'unspent_refunded', 'refund_returned', 'refund_repaid']),
    shared.ledgerCount(campaign.id, 'read_reserved'),
    shared.ledgerCount(campaign.id, 'read_settled'),
    shared.ledgerCount(campaign.id, 'read_released_fraud'),
  ]);
  const funded = fundedRows.reduce((sum, row) => sum + Number(row.amount_cents), 0);
  const sumOf = (type) => refundRows.filter((row) => row.entry_type === type).reduce((sum, row) => sum + Number(row.amount_cents), 0);
  const refundOwed = sumOf('unspent_refund_pending');
  const refundSent = sumOf('unspent_refunded');
  // What the business's bank sent back, less what was refunded in its place (settlement.noteReturned): owed to them again.
  const back = Math.max(0, sumOf('refund_returned') - sumOf('refund_repaid'));
  const fee = refundRows.filter((row) => row.entry_type === 'unspent_refunded')
    .reduce((sum, row) => sum + (Number(row.metadata?.cancellation_fee_cents) || 0), 0);
  const billedReads = reserved - released;
  const spent = billedReads * price;
  const pending = (reserved - settled - released) * price;
  return {
    funded_cents: funded,
    funded_text: money(funded),
    price_per_read_cents: price,
    total_reads: funded > 0 ? Math.floor(funded / price) : slotsOf(campaign),
    billed_reads: billedReads,
    released_reads: released,
    spent_cents: spent,
    spent_text: money(spent),
    remaining_cents: shards.remaining_cents,
    remaining_text: money(shards.remaining_cents),
    remaining_reads: shards.remaining_slots,
    reserved_pending_cents: pending,
    settled_cents: settled * price,
    /** What reached the card. */
    refunded_cents: Math.max(0, refundSent - back),
    refund_pending_cents: Math.max(0, refundOwed - refundSent - fee) + back,
    /** Shown in place of the line about the refund: "Your bank sent $12.00 back, and Pantopus has to look at it." */
    refund_note: back > 0 ? customerLines({ owed: back, again: 0, settled: 0 }, 0).note : null,
    /** Kept from the refund of a campaign ended within an hour of funding with nothing spent ($1.00; one free per 30 days). */
    cancellation_fee_cents: fee,
    /** What goes back to the card if the campaign ended now. */
    refundable_cents: shards.remaining_cents,
    drift_cents: funded - (shards.remaining_cents + pending + settled * price + refundOwed),
  };
}

/**
 * GET /mail-campaigns/:campaignId/metrics. Reads the rolled-up columns (at most a minute old), never a delivery row.
 */
async function metricsFor(campaign) {
  const budget = campaign.funded_at ? await budgetOf(campaign) : null;
  // A customer note says how many it was sent to, before their own opt-outs (mailCampaigns/campaigns.js).
  const note = campaign.audience_mode === 'own_customers';
  const delivered = cell(note ? campaign.creative_payload?.sent_to : campaign.delivered_count);
  const opened = cell(campaign.viewed_count);
  const read = cell(campaign.verified_read_count);
  const clipped = cell(campaign.clipped_count);
  const online = Number(campaign.redeemed_online_count) || 0;
  const inStore = Number(campaign.redeemed_instore_count) || 0;
  const redeemed = cell(online + inStore);
  const step = (key, label, value) => ({ key, label, ...value, rate_of_delivered: key === 'delivered' ? null : rate(value, delivered) });

  // Sales and what they are divided by show only when the redemptions behind them are not a small cell.
  const salesShown = !redeemed.suppressed;
  const sales = salesShown ? Number(campaign.attributed_sales_cents) || 0 : null;
  const spent = budget ? budget.spent_cents : 0;
  const paper = delivered.count != null ? delivered.count * shared.PAPER_COST_PER_HOME_CENTS : null;

  return {
    campaign: {
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      format: campaign.format || null,
      starts_at: campaign.starts_at || null,
      ends_at: campaign.ends_at || null,
      funded_at: campaign.funded_at || null,
      settled_at: ['completed', 'cancelled'].includes(campaign.status) ? campaign.settled_at || null : null,
      can_pause: campaign.status === 'active',
      can_resume: campaign.status === 'paused' && (!campaign.ends_at || new Date(campaign.ends_at) > new Date()),
      can_end: ['funded', 'scheduled', 'dispatching', 'active', 'paused', 'budget_exhausted'].includes(campaign.status),
    },
    k_anonymity_min: K_ANON_MIN,
    funnel: [
      step('delivered', note ? 'Sent to up to' : 'Delivered', delivered),
      step('opened', 'Opened', opened),
      step('verified_read', 'Read 8 seconds or more', read),
      step('clipped', 'Clipped', clipped),
      step('redeemed', 'Redeemed', redeemed),
    ],
    redeemed: splitCells(online, inStore),
    sales: {
      attributed_cents: sales,
      attributed_text: sales != null ? money(sales) : null,
      roas: sales != null && spent > 0 ? Math.round((sales / spent) * 10) / 10 : null,
      cost_per_customer_cents: salesShown && redeemed.count ? Math.round(spent / redeemed.count) : null,
      suppressed: !salesShown,
    },
    budget,
    paper_comparison: {
      per_home_cents: shared.PAPER_COST_PER_HOME_CENTS,
      paper_cost_cents: paper,
      paper_cost_text: paper != null ? money(paper) : null,
      saved_cents: paper != null ? Math.max(0, paper - spent) : null,
      saved_text: paper != null ? money(Math.max(0, paper - spent)) : null,
      suppressed: paper == null,
    },
    updated_at: campaign.updated_at || null,
  };
}

module.exports = { rollupCampaign, rollupDirty, metricsFor, budgetOf, cell };
