'use strict';

/**
 * How many verified homes a campaign would reach (Wave E, E-PR2), as a business may see it: k-anonymous.
 *
 *  - The count is of the audience the dispatcher would deliver to (audience.js), less the households that turned
 *    offers off or stopped this business.
 *  - Below the launch floor (25 homes) no number is returned at all, only "below the floor".
 *  - At or above it the number is rounded to the nearest ten, so a business can't watch one home come or go.
 *  - A ring is one of five fixed sizes around the business's own location, and ZIP codes are whole ZIP codes, so a
 *    campaign can't be narrowed onto a street.
 * The floor sits above services/place/densityReader's K_ANON_MIN (10), the k every aggregate here must clear.
 */

const directDb = require('../../config/directDb');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { K_ANON_MIN } = require('../place/densityReader');
const { readByIds } = require('../businessMoney/shared');
const { params, audienceWhere } = require('./audience');
const C = require('./constants');

// The floor may never fall under the k-anonymity minimum the rest of Pantopus uses.
const FLOOR = Math.max(C.REACH_FLOOR, K_ANON_MIN);

const dollars = (cents) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The raw count. Never leaves this file. `sql`: the caller's own database connection (the delivery worker's queue). */
async function countAudience(target, sql = null) {
  const p = params();
  const where = audienceWhere(target, p);
  const business = p.add(target.business_user_id);
  const query = `
    SELECT count(*)::int AS homes
    FROM "Home" h
    LEFT JOIN "HomeMailPreferences" p ON p.home_id = h.id
    WHERE ${where}
      AND p.allow_local_offers IS DISTINCT FROM false
      AND NOT (${business}::uuid = ANY(COALESCE(p.blocked_business_ids, '{}'::uuid[])))`;
  // A slow count is this estimate's own trouble: it never sets the other direct reads aside.
  const rows = sql ? await sql(query, p.values) : await directDb.read('mail_campaign_reach', query, p.values, { alone: true });
  return rows[0]?.homes || 0;
}

/** Whether an audience is under the launch floor right now: a campaign to it is neither paid for nor delivered. */
async function belowFloor(target, sql = null) {
  return (await countAudience(target, sql)) < FLOOR;
}

/** Both limits a campaign is held to when it is paid for: { below_floor, min_budget_cents } (as the estimate said it). */
async function limitsFor(target) {
  const count = await countAudience(target);
  return { below_floor: count < FLOOR, min_budget_cents: C.minBudgetCents(rounded(count)) };
}

function rounded(count) {
  return Math.round(count / C.REACH_ROUND) * C.REACH_ROUND;
}

/**
 * Of audiences from the narrowest to the widest, the first with at least `want` homes; when none has, the narrowest of
 * those with the most. Answers its place in the list.
 */
async function firstWith(targets, want) {
  let [best, most] = [0, 0];
  for (let index = 0; index < targets.length; index += 1) {
    const homes = rounded(await countAudience(targets[index]));
    if (homes > most) [best, most] = [index, homes];
    if (homes >= want) break;
  }
  return best;
}

/**
 * The reach card for a neighborhood campaign.
 * @param {object} target  what audience.js reads (audience_mode, lat/lng/radius_meters or zipcodes, segment, business)
 * @param {object} [opts]  { budget_total_cents } to compare a chosen budget with paper
 */
async function estimateNeighborhoodReach(target, { budget_total_cents: budget = null } = {}) {
  const count = await countAudience(target);
  if (count < FLOOR) {
    return {
      audience_mode: target.audience_mode,
      below_floor: true,
      can_launch: false,
      floor: FLOOR,
      reach: null,
      reach_text: null,
      message: `Your area has fewer than ${FLOOR} verified homes right now. Try a wider area, or send a free note to your own customers.`,
    };
  }
  const reach = rounded(count);
  const uspsCents = reach * C.USPS_PER_HOME_CENTS;
  const maxBudgetCents = reach * C.PRICE_PER_READ_CENTS;
  const chosen = Number.isInteger(budget) ? budget : maxBudgetCents;
  return {
    audience_mode: target.audience_mode,
    below_floor: false,
    can_launch: true,
    floor: FLOOR,
    reach,
    reach_text: `~${reach.toLocaleString('en-US')} verified homes`,
    estimated_reads: { low: Math.round(reach * C.READ_RATE_LOW), high: Math.round(reach * C.READ_RATE_HIGH) },
    usps: {
      per_home_cents: C.USPS_PER_HOME_CENTS,
      total_cents: uspsCents,
      total_text: `~${dollars(uspsCents)}`,
    },
    pantopus: {
      price_per_read_cents: C.PRICE_PER_READ_CENTS,
      // What it costs if every home reads it: the most this audience can spend.
      max_budget_cents: maxBudgetCents,
      max_budget_text: dollars(maxBudgetCents),
      // The least this area can be sent for, and the budgets the composer offers: what covers every home first.
      min_budget_cents: C.minBudgetCents(reach),
      min_budget_text: dollars(C.minBudgetCents(reach)),
      budget_choices_cents: budgetChoices(reach),
      budget_cents: chosen,
      budget_reads: Math.floor(chosen / C.PRICE_PER_READ_CENTS),
      savings_pct: uspsCents > 0 ? Math.max(0, Math.round((1 - chosen / uspsCents) * 100)) : 0,
    },
  };
}

const PRESETS = [5000, 10000, 20000];

/** A small area's own budgets (its least, and what covers every home); from 250 homes up, the usual three. */
function budgetChoices(reach) {
  const most = reach * C.PRICE_PER_READ_CENTS;
  if (most >= PRESETS[0]) return PRESETS;
  return [...new Set([C.minBudgetCents(reach), Math.max(most, C.BUDGET_FLOOR_CENTS), PRESETS[0]])].sort((a, b) => a - b);
}

/** The business's own customers and followers, never one who hid from it. */
async function knownPeople(businessUserId) {
  const [customers, followers] = await Promise.all([
    supabaseAdmin.from('BusinessCustomer').select('user_id').eq('business_user_id', businessUserId)
      .is('hidden_at', null).order('last_activity_at', { ascending: false }).limit(C.NOTE_MAX_RECIPIENTS),
    supabaseAdmin.from('BusinessFollow').select('user_id').eq('business_user_id', businessUserId)
      .order('created_at', { ascending: false }).limit(C.NOTE_MAX_RECIPIENTS),
  ]);
  if (customers.error) throw new Error(customers.error.message);
  if (followers.error) throw new Error(followers.error.message);
  const ids = [...new Set([...(customers.data || []), ...(followers.data || [])].map((r) => r.user_id))]
    .filter((id) => id && id !== businessUserId);
  if (ids.length === 0) return [];
  const hid = new Set((await readByIds(ids, (some) => supabaseAdmin.from('BusinessCustomer').select('user_id')
    .eq('business_user_id', businessUserId).not('hidden_at', 'is', null).in('user_id', some))).map((row) => row.user_id));
  return ids.filter((id) => !hid.has(id)).slice(0, C.NOTE_MAX_RECIPIENTS);
}

/** The people a free note goes to: its customers and followers, less the opt-outs the business is never told of. */
async function ownCustomerIds(businessUserId) {
  const ids = await knownPeople(businessUserId);
  if (ids.length === 0) return [];
  // The person's own opt-outs: ads off, this business stopped, or a block either way. In chunks, so a long list of ids
  // never makes the request too long (readByIds), and a block each way on its own for the same reason.
  const blocks = (theirs, ours) => readByIds(ids, (some) => supabaseAdmin.from('UserBlock').select(theirs)
    .eq(ours, businessUserId).in(theirs, some));
  const [prefs, blocked, blockers] = await Promise.all([
    readByIds(ids, (some) => supabaseAdmin.from('MailPreferences').select('user_id, receive_ads, blocked_senders').in('user_id', some)),
    blocks('blocked_user_id', 'blocker_user_id'),
    blocks('blocker_user_id', 'blocked_user_id'),
  ]);
  const out = new Set([
    ...prefs.filter((row) => row.receive_ads === false || (row.blocked_senders || []).map(String).includes(String(businessUserId)))
      .map((row) => row.user_id),
    ...blocked.map((row) => row.blocked_user_id),
    ...blockers.map((row) => row.blocker_user_id),
  ]);
  return ids.filter((id) => !out.has(id));
}

/** Free notes this business has sent (or has waiting) in the rolling window. */
async function noteSendsInWindow(businessUserId, now = new Date()) {
  const since = new Date(now.getTime() - C.NOTE_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { count, error } = await supabaseAdmin.from('AdCampaign').select('id', { count: 'exact', head: true })
    .eq('business_user_id', businessUserId).eq('audience_mode', 'own_customers')
    .not('status', 'in', '(draft,cancelled)').gte('starts_at', since);
  if (error) throw new Error(error.message);
  return count || 0;
}

/**
 * The reach card for a free note to the business's own customers and followers. The number is everyone it may write to,
 * before their own opt-outs: the number after them would say who opted out.
 */
async function estimateOwnCustomerReach(businessUserId) {
  const [ids, sent] = await Promise.all([knownPeople(businessUserId), noteSendsInWindow(businessUserId)]);
  const left = Math.max(0, C.NOTE_SENDS_PER_WINDOW - sent);
  return {
    audience_mode: 'own_customers',
    below_floor: false,
    can_launch: ids.length > 0 && left > 0,
    recipients: ids.length,
    recipients_text: `Up to ${ids.length.toLocaleString('en-US')} of your customers and followers`,
    max_recipients: C.NOTE_MAX_RECIPIENTS,
    sends_left: left,
    sends_per_window: C.NOTE_SENDS_PER_WINDOW,
    window_days: C.NOTE_WINDOW_DAYS,
    cost_cents: 0,
    message: left === 0
      ? `You've sent ${C.NOTE_SENDS_PER_WINDOW} notes in the last ${C.NOTE_WINDOW_DAYS} days. You can send another soon.`
      : (ids.length === 0 ? 'No customers or followers to send to yet.' : null),
  };
}

module.exports = { firstWith, belowFloor, limitsFor, estimateNeighborhoodReach, estimateOwnCustomerReach, knownPeople, ownCustomerIds, noteSendsInWindow, FLOOR };
