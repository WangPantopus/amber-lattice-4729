'use strict';

/**
 * A business's mail campaigns added up (docs/product/insights-2026-12-25, part 2). Reads the rolled-up columns and two
 * counting functions; totalsPage.js puts them in words and decides what is withheld. No home and no person ever leaves here.
 *
 *   listed(businessId, ids)      what the list adds to each of these campaigns, and the 90-day card on top
 *   pageOf(businessId, period)   the page of 90-day ('90') or all-time ('all') totals
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const totalsPage = require('./totalsPage');

const DAY_MS = 24 * 60 * 60 * 1000;
const PERIOD_DAYS = 90;
const PAGE = 500;

const must = ({ data, error }, what) => {
  if (error) {
    logger.error('campaignMoney.totals_unreadable', { what, error: error.message });
    throw Object.assign(new Error("We couldn't add up your mail just now. Please try again."), { statusCode: 503, code: 'MAIL_TOTALS_UNAVAILABLE' });
  }
  return data;
};

const sinceOf = (period, now) => (period === 'all' ? null : new Date(now.getTime() - PERIOD_DAYS * DAY_MS).toISOString());

/** The business's campaigns that were sent, newest first; those that arrived since `since` when it is given. */
async function sentCampaigns(businessId, since) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    let query = supabaseAdmin.from('AdCampaign').select('*').eq('business_user_id', businessId)
      .not('status', 'in', '(draft,funding_pending)').order('starts_at', { ascending: false }).order('id', { ascending: false });
    if (since) query = query.gte('starts_at', since);
    const page = must(await query.range(from, from + PAGE - 1), 'campaigns') || [];
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

/** Paid campaigns with what they cost: { campaign, budget }, where budget holds what a line or a total needs of it. */
async function withCost(campaigns) {
  const paid = campaigns.filter((c) => c.funded_at && c.audience_mode !== 'own_customers');
  const billed = new Map();
  for (let i = 0; i < paid.length; i += PAGE) {
    const rows = must(await supabaseAdmin.rpc('mail_campaign_billed_reads', { p_campaign_ids: paid.slice(i, i + PAGE).map((c) => c.id) }), 'reads') || [];
    for (const row of rows) billed.set(row.campaign_id, Number(row.billed_reads) || 0);
  }
  return campaigns.map((campaign) => {
    if (!paid.includes(campaign)) return { campaign, budget: null };
    const reads = billed.get(campaign.id) || 0;
    return { campaign, budget: {
      billed_reads: reads, spent_cents: reads * (Number(campaign.price_per_read_cents) || 0), funded_cents: Number(campaign.budget_total_cents) || 0,
    } };
  });
}

async function people(businessId, since) {
  const counts = must(await supabaseAdmin.rpc('business_mail_people', { p_business_user_id: businessId, p_since: since }), 'people') || {};
  return Object.fromEntries(['online', 'in_store', 'new_people', 'known_people', 'd30_people', 'd30_back', 'd30_plain', 'd30_spent_cents',
    'd60_people', 'd60_back', 'd90_people', 'd90_back'].map((key) => [key, Number(counts[key]) || 0]));
}

/** Answers { lines: Map<id, line>, card } for a page of the business's campaigns; the list stands without it. */
async function listed(businessId, ids, { withCard = false, now = new Date() } = {}) {
  try {
    const since = sinceOf('90', now);
    const rows = ids.length ? must(await supabaseAdmin.from('AdCampaign').select('*').eq('business_user_id', businessId).in('id', ids), 'listed') || [] : [];
    const [here, recent, counted] = await Promise.all([
      withCost(rows), withCard ? sentCampaigns(businessId, since).then(withCost) : null, withCard ? people(businessId, since) : null,
    ]);
    const lines = new Map(here.map(({ campaign, budget }) => [campaign.id, totalsPage.lineFor(campaign, budget, now)]));
    return { lines, card: withCard ? totalsPage.cardFor(recent, counted, now) : null };
  } catch (err) {
    logger.warn('campaignMoney.list_totals_skipped', { businessId, error: err.message });
    return { lines: new Map(), card: null };
  }
}

async function pageOf(businessId, period, now = new Date()) {
  const since = sinceOf(period, now);
  // The other tab's customers too, so neither can be taken from the other.
  const [campaigns, counted, recent] = await Promise.all([
    sentCampaigns(businessId, since).then(withCost), people(businessId, since), since ? null : people(businessId, sinceOf('90', now)),
  ]);
  return totalsPage.pageFor(campaigns, counted, period, now, recent);
}

module.exports = { listed, pageOf };
