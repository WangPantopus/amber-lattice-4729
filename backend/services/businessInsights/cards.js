'use strict';

/**
 * What the newer cards of the Insights page are written from (page.js): each one database function that answers totals, with
 * how many people a group of customers is so that a small one can be withheld. Never sent to an app as they are.
 *
 *   story     the window's sales by day, by new and returning buyers and by how they first came; customers met; taps by
 *             place; what mail cost (business_insights_story)
 *   sellers   what was sold, and what regulars buy most (business_insights_sellers)
 *   missed    orders started and sent, and those turned down as sold out (business_insights_missed); and, while online
 *             booking is on, times people asked for and there were none (business_insights_no_times)
 *   busy      when people come, who was turned away, and the opening hours (business_insights_busy)
 *   loyal     regulars, those away 45 days, and who came back within 30 days of a first visit (business_insights_loyal)
 *   loyalty   the punch card's members and rewards used (business_loyalty_stats)
 *   reply_minutes   the average first reply to a new message (BusinessProfile.avg_response_minutes, kept by its job)
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { schedulingOn } = require('../scheduling/schedulingShared');
const { rpc } = require('./db');

const NAMES = ['story', 'sellers', 'missed', 'busy', 'loyal', 'loyalty', 'reply_minutes'];

async function read(fn, args) {
  const { data, error } = await rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

const n = (value) => Number(value) || 0;
const group = (g) => ({ people: n(g?.people), cents: n(g?.cents) });

async function storySection(businessId, w) {
  const d = await read('business_insights_story', { p_business_user_id: businessId, p_from: w.from, p_to: w.to, p_tz: w.timezone });
  return {
    by_day: d?.by_day || {}, fresh: group(d?.fresh), known: group(d?.known), guests: group(d?.guests), buyers: n(d?.buyers),
    sales_by_way: (d?.sales_by_way || []).map((x) => ({ way: x.way || '', ...group(x) })),
    met_by_way: (d?.met_by_way || []).map((x) => ({ way: x.way || '', people: n(x.people) })),
    taps_by_source: d?.taps_by_source || {}, mail_cents: n(d?.mail_cents),
  };
}

async function sellersSection(businessId, w) {
  const d = await read('business_insights_sellers', { p_business_user_id: businessId, p_from: w.from, p_to: w.to });
  const list = (rows) => (rows || []).map((x) => ({ ...x, sold: n(x.sold), cents: n(x.cents) }));
  return { items: list(d?.items), services: list(d?.services), regulars: n(d?.regulars),
    regulars_buy: d?.regulars_buy ? { name: d.regulars_buy.name, people: n(d.regulars_buy.people) } : null };
}

async function missedSection(businessId, w) {
  const range = { p_business_user_id: businessId, p_from: w.from, p_to: w.to };
  const [d, t] = await Promise.all([read('business_insights_missed', range), schedulingOn() ? read('business_insights_no_times', range) : null]);
  return { started: n(d?.started), started_cents: n(d?.started_cents), sent: n(d?.sent), sent_cents: n(d?.sent_cents), sold_out: n(d?.sold_out),
    top: d?.top ? { ...d.top, orders: n(d.top.orders) } : null,
    no_times: n(t?.asked), wanted: t?.top || null };
}

/** As many days as the window has, all of them over: today's afternoon isn't quiet because it is still morning. */
function wholeDays(w) {
  const last = DateTime.fromISO(w.dates[w.dates.length - 1], { zone: w.timezone });
  if (DateTime.fromISO(w.to) >= last.plus({ days: 1 })) return w;
  return { from: DateTime.fromISO(w.from, { zone: w.timezone }).minus({ days: 1 }).toUTC().toISO(), to: last.toUTC().toISO(),
    dates: w.dates.map((date) => DateTime.fromISO(date, { zone: 'utc' }).minus({ days: 1 }).toISODate()) };
}

async function busySection(businessId, w) {
  const { from, to, dates } = wholeDays(w);
  const d = await read('business_insights_busy', { p_business_user_id: businessId, p_from: from, p_to: to, p_tz: w.timezone });
  return { came: d?.came || [], away: d?.away || [], hours: d?.hours || [], dates };
}

async function loyalSection(businessId, w) {
  const d = await read('business_insights_loyal', { p_business_user_id: businessId, p_now: w.to });
  return { regulars: n(d?.regulars), quiet: n(d?.quiet), cohort: n(d?.cohort), back: n(d?.back) };
}

async function loyaltySection(businessId) {
  const d = await read('business_loyalty_stats', { p_business_user_id: businessId });
  return { members: n(d?.enrolled_count), used: n(d?.rewards_redeemed) };
}

async function replyMinutes(businessId) {
  const { data, error } = await supabaseAdmin.from('BusinessProfile').select('avg_response_minutes').eq('business_user_id', businessId).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.avg_response_minutes ?? null;
}

/** The sections by name, for index.js to run beside its own. */
function jobs(businessId, w) {
  return {
    story: () => storySection(businessId, w),
    sellers: () => sellersSection(businessId, w),
    missed: () => missedSection(businessId, w),
    busy: () => busySection(businessId, w),
    loyal: () => loyalSection(businessId, w),
    loyalty: () => loyaltySection(businessId),
    reply_minutes: () => replyMinutes(businessId),
  };
}

module.exports = { NAMES, jobs };
