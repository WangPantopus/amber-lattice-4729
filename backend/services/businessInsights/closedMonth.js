'use strict';

/**
 * Finance-only comparison of a closed month. One server-defined report for every reader,
 * product and location together. A different slice, correction or change in participants
 * must not reveal the difference from a previous answer. Ordinary statements remain live.
 *
 * A business reads it through monthReport alone, behind closed_month_report. All participating
 * reports must use the same reader (readBusinessMonth) and keep the receipts for as long as the
 * month can be requested: nothing may ever delete these AnalyticsEvent rows. Never accept report
 * contents, grouping, timestamps or a revision from the client.
 */
const { createHash } = require('node:crypto');
const { DateTime } = require('luxon');
const { isUuid, isIsoTime } = require('../../utils/pagingValues');
const db = require('../../config/supabaseAdmin');
const { actingForBusiness } = require('../businessActing');
const { monthRange } = require('../businessStatement');
const { K_ANON_MIN } = require('../place/densityReader');

const EVENT = 'insights.closed_comparison';
const FLOOR = Math.max(10, K_ANON_MIN);
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const text = value => typeof value === 'string' && Boolean(value.trim());

async function requireFinance(businessUserId, actorUserId) {
  const access = await actingForBusiness({ businessUserId, actorUserId, permission: 'finance.view' });
  if (!access.ok) throw Object.assign(new Error(access.error), { statusCode: access.status, code: access.code });
}

async function zoneOf(businessUserId) {
  return require('./index').timezoneOf(businessUserId, { fresh: true });
}

// Each fact contributes to a set of cells across ALL views, including totals and complements.
// Partition by the entire set. Ten customers in each of two cells can still leave one in
// their intersection, or only one in either remainder. Protect overlapping customers too.
function safeRevision(business, range, report) {
  const { facts, count, value } = report || {};
  if (value == null || !Array.isArray(facts) || !facts.length || count !== facts.length) return null;
  const ids = new Set();
  const groups = new Map();
  const people = new Map();
  const rows = [];
  const from = Date.parse(range.from);
  const to = Date.parse(range.to);
  for (const fact of facts) {
    if (!fact || fact.businessUserId !== business) return null;
    const { id, customerId, at, cells, revision } = fact;
    if (!text(id) || ids.has(id.trim().toLowerCase()) || !text(revision) || !isIsoTime(at)
      || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(at) || (customerId != null && !isUuid(customerId))
      || !(Date.parse(at) >= from && Date.parse(at) < to)
      || !Array.isArray(cells) || !cells.length || !cells.every(text)) return null;
    ids.add(id.trim().toLowerCase());
    const group = JSON.stringify([...new Set(cells)].sort());
    if (!groups.has(group)) groups.set(group, new Set());
    // Guests and unlinked accounts never establish the minimum.
    const customer = customerId?.toLowerCase() ?? null;
    if (customer) {
      groups.get(group).add(customer);
      if (!people.has(customer)) people.set(customer, new Set());
      people.get(customer).add(group);
    }
    rows.push(digest([id, revision, at, customer, group]));
  }
  for (const customers of groups.values()) if (customers.size < FLOOR) return null;
  const overlaps = new Map();
  for (const membership of people.values()) {
    const key = JSON.stringify([...membership].sort());
    overlaps.set(key, (overlaps.get(key) || 0) + 1);
  }
  for (const size of overlaps.values()) if (size < FLOOR) return null;
  return digest([range, rows.sort(), value]);
}

// The existing analytics primary key arbitrates competing readers across processes.
// Save only a digest under the business. No customer, actor, sale or measured amount.
// A shared midnight also prevents overlapping adjacent months after a zone change.
async function remember(businessUserId, key, revision) {
  const id = digest([EVENT, businessUserId, key]).slice(0, 32);
  const { error } = await db.from('AnalyticsEvent').upsert({
    id, user_id: businessUserId, event: EVENT, properties: { revision },
  }, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw new Error('Could not record this comparison.');
  const found = await db.from('AnalyticsEvent').select('properties').eq('id', id)
    .eq('user_id', businessUserId).eq('event', EVENT).maybeSingle();
  if (found.error) throw new Error('Could not check this comparison.');
  return found.data?.properties?.revision === revision;
}

/**
 * read(range) returns the aggregate value plus the complete contributing facts and an
 * independent exact count. Read in stable order and include outcome changes in revision.
 * Never serve a cached comparison or an earlier answer on a failed check.
 */
async function recordClosedComparison({ businessUserId, actorUserId, month }, read) {
  await requireFinance(businessUserId, actorUserId);
  if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) return null;
  const business = businessUserId.toLowerCase();
  const zone = await zoneOf(business);
  const range = monthRange(month, zone);
  if (!range || !(Date.parse(range.to) <= Date.now())) return null;
  const revision = safeRevision(business, range, await read({ ...range }));
  if (!revision) return null;
  const again = await read({ ...range });
  if (safeRevision(business, range, again) !== revision || await zoneOf(business) !== zone) return null;
  await requireFinance(business, actorUserId);
  for (const at of [range.from, range.to]) {
    const boundary = DateTime.fromISO(at, { zone }).toFormat('yyyy-MM');
    if (!await remember(business, ['boundary', boundary], digest([zone, at]))) return null;
  }
  if (!await remember(business, ['month', month], revision)) return null;
  await requireFinance(business, actorUserId);
  if (await zoneOf(business) !== zone || safeRevision(business, range, again) !== revision) return null;
  return again.value;
}

// A missing or suppressed input must not turn into a smaller comparison. Require all
// independent counts, even when one product had no activity. Ticket values describe
// prices at booking. They are never added to payments or called seller margin.
function complete(report, range, rows) {
  const { count, facts, value } = report || {};
  return Array.isArray(facts) && count === facts.length && value?.month === range.month
    && value.time_zone === range.time_zone && value.currency === 'USD'
    && value.threshold_basis === 'linked_customer_accounts' && value.min_distinct_customers >= FLOOR
    && (count === 0 ? rows === null : rows === count);
}

/**
 * Internal wiring for the closed month. Supply all three readers on the
 * server, never a product selector or a callback from a route. One revision covers every
 * location, all product payments (including Crew Day), the primary booking mix and confirmed quotes.
 * A service dispatch can also have a booking and payments. Keep it a separate
 * operational count. Confirmation does not establish completion or attribution.
 */
async function readBusinessMonth({ businessUserId, actorUserId, month }, { readTicketMix, readClosedMonth, readDispatchMonth }) {
  if (![readTicketMix, readClosedMonth, readDispatchMonth].every(read => typeof read === 'function')) return null;
  return recordClosedComparison({ businessUserId, actorUserId, month }, async (range) => {
    const input = { businessUserId, actorUserId, range };
    const [tickets, money, dispatch] = await Promise.all([
      readTicketMix(input), readClosedMonth(input), readDispatchMonth(input),
    ]);
    const visits = tickets?.value?.mix;
    const payments = money?.value?.payments;
    if (!complete(tickets, range, visits === null ? null : visits?.visits)
      || !complete(money, range, payments === null ? null : payments?.payments)
      || !complete(dispatch, range, dispatch?.value?.dispatches)
      || tickets.value.month_closed !== true || tickets.value.from !== range.from || tickets.value.to !== range.to
      || dispatch.value.month_closed !== true || dispatch.value.from !== range.from || dispatch.value.to !== range.to
      || dispatch.value.counted !== 'confirmed_service_dispatches' || dispatch.value.time_basis !== 'confirmed_at'
      || money.value.counted !== 'payments') return null;
    return {
      count: tickets.count + money.count + dispatch.count,
      facts: [...tickets.facts, ...money.facts, ...dispatch.facts],
      value: { bookings: tickets.value, statement: money.value, dispatch: dispatch.value },
    };
  });
}

const VISITS = { pending: 'Waiting for your answer', confirmed: 'Confirmed', completed: 'Completed', no_show: 'Did not come', cancelled: 'Canceled', declined: 'Declined' };

/**
 * The closed month as the statement's page shows it. The readers are fixed here; a client gives only the month.
 * `report` is null whenever it can't be shown, without the reason: which one it was could tell something about a customer.
 */
async function monthReport({ businessUserId, actorUserId, month }) {
  const places = require('../businessPlans/comparison');
  const value = await readBusinessMonth({ businessUserId, actorUserId, month }, {
    readTicketMix: require('../scheduling/bookingMetricsService').readTicketMix,
    readClosedMonth: places.readClosedMonth,
    readDispatchMonth: require('../dispatch/quoteLink').readDispatchMonth,
  });
  const answer = { month, min_distinct_customers: FLOOR, report: null };
  if (!value) return answer;
  const names = new Map((await places.locationsOf(businessUserId)).map(location => [location.id, places.nameOf(location)]));
  const nameOf = row => ({ closed: 'Locations you closed', elsewhere: 'No location' }[row.group] || names.get(row.location_id) || 'A location');
  // Null inside a complete report means that there was nothing of that kind.
  const { payments } = value.statement;
  const visits = value.bookings.mix;
  answer.report = {
    payments: payments?.payments || 0,
    after_refunds_and_fees_cents: payments?.after_refunds_and_fees_cents || 0,
    by_location: (payments?.by_location || []).map(row => ({
      name: nameOf(row), payments: row.payments, after_refunds_and_fees_cents: row.after_refunds_and_fees_cents,
      by_product: row.by_product.map(one => ({ label: places.PRODUCTS[one.product], payments: one.payments, after_refunds_and_fees_cents: one.after_refunds_and_fees_cents })),
    })),
    visits: visits?.visits || 0,
    visits_by_status: (visits?.by_status || []).map(one => ({ label: VISITS[one.status], visits: one.visits })),
    confirmed_requests: value.dispatch.dispatches || 0,
  };
  return answer;
}

module.exports = { recordClosedComparison, readBusinessMonth, monthReport };
