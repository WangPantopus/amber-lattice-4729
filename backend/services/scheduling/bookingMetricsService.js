// ============================================================
// Calendarly — booking metrics for the Scheduling Hub stats card + Summary Card.
// Aggregates directly from the Booking table (no separate event-log table needed for v1).
// ============================================================

const { createHash } = require('node:crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
// Every booking of the window, however many: the database answers at most 1,000 rows a read, and a report that stopped at
// a round number read as if that were all of them.
const { readAllRows } = require('../businessMoney/shared');
const { K_ANON_MIN } = require('../place/densityReader');

const DAY_MS = 24 * 60 * 60 * 1000;

function monthStart(d) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
}
function prevMonthStart(d) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString();
}

/**
 * Summary metrics for an owner over the current month + a 30-day sparkline.
 * @returns {Promise<{ bookingsThisMonth, bookingsLastMonth, deltaPct, upcomingCount, noShowCount, sparkline, byEventType }>}
 */
async function getSummary({ ownerType, ownerId, now }) {
  const nowDate = now ? new Date(now) : new Date();
  const nowIso = nowDate.toISOString();
  const thisMonth = monthStart(nowDate);
  const lastMonth = prevMonthStart(nowDate);
  const windowStart = new Date(nowDate.getTime() - 30 * DAY_MS).toISOString();

  // Collective co-host reservation shadows (cohost_of_booking_id) mirror a primary row with
  // the same owner — counting them would report one meeting N times.
  const base = () => supabaseAdmin.from('Booking').select('id', { count: 'exact', head: true }).eq('owner_type', ownerType).eq('owner_id', ownerId).is('cohost_of_booking_id', null);

  const [thisMonthRes, lastMonthRes, upcomingRes, noShowRes] = await Promise.all([
    base().gte('created_at', thisMonth).in('status', ['pending', 'confirmed', 'completed', 'no_show']),
    base().gte('created_at', lastMonth).lt('created_at', thisMonth).in('status', ['pending', 'confirmed', 'completed', 'no_show']),
    base().eq('status', 'confirmed').gt('start_at', nowIso),
    base().eq('status', 'no_show').gte('start_at', thisMonth),
  ]);

  const bookingsThisMonth = thisMonthRes.count || 0;
  const bookingsLastMonth = lastMonthRes.count || 0;
  const deltaPct = bookingsLastMonth > 0
    ? Math.round(((bookingsThisMonth - bookingsLastMonth) / bookingsLastMonth) * 100)
    : (bookingsThisMonth > 0 ? 100 : 0);

  // Rows for the 30-day sparkline + per-event-type breakdown (aggregate in JS).
  const rows = await readAllRows((from, to) => supabaseAdmin
    .from('Booking')
    .select('event_type_id, start_at, created_at, status', { count: 'exact' })
    .eq('owner_type', ownerType)
    .eq('owner_id', ownerId)
    .is('cohost_of_booking_id', null)
    .gte('created_at', windowStart)
    .in('status', ['pending', 'confirmed', 'completed', 'no_show'])
    .order('created_at').order('id').range(from, to));

  const sparkMap = new Map();
  const etMap = new Map();
  for (const r of rows) {
    const day = (r.created_at || '').slice(0, 10);
    if (day) sparkMap.set(day, (sparkMap.get(day) || 0) + 1);
    if (r.event_type_id) etMap.set(r.event_type_id, (etMap.get(r.event_type_id) || 0) + 1);
  }
  const sparkline = [];
  for (let i = 29; i >= 0; i--) {
    const day = new Date(nowDate.getTime() - i * DAY_MS).toISOString().slice(0, 10);
    sparkline.push({ date: day, count: sparkMap.get(day) || 0 });
  }
  const byEventType = [...etMap.entries()].map(([event_type_id, count]) => ({ event_type_id, count })).sort((a, b) => b.count - a.count);

  return {
    bookingsThisMonth,
    bookingsLastMonth,
    deltaPct,
    upcomingCount: upcomingRes.count || 0,
    noShowCount: noShowRes.count || 0,
    sparkline,
    byEventType,
  };
}

/** No-show & cancellation report over a window. */
async function getNoShowReport({ ownerType, ownerId, days = 90 }) {
  const since = new Date(Date.now() - days * DAY_MS).toISOString();
  const list = await readAllRows((from, to) => supabaseAdmin
    .from('Booking')
    .select('id, start_at, status, invitee_name, event_type_id', { count: 'exact' })
    .eq('owner_type', ownerType)
    .eq('owner_id', ownerId)
    .is('cohost_of_booking_id', null)
    .gte('start_at', since)
    .in('status', ['completed', 'no_show', 'cancelled'])
    .order('start_at', { ascending: false }).order('id').range(from, to));
  const completed = list.filter((r) => r.status === 'completed').length;
  const noShow = list.filter((r) => r.status === 'no_show').length;
  const cancelled = list.filter((r) => r.status === 'cancelled').length;
  const denom = completed + noShow;
  return {
    window_days: days,
    completed,
    no_show: noShow,
    cancelled,
    no_show_rate: denom > 0 ? Math.round((noShow / denom) * 100) : 0,
    recent_no_shows: list.filter((r) => r.status === 'no_show').slice(0, 20),
  };
}

/** Per-host performance for a business round-robin pool over a window. */
async function getTeamPerformance({ businessUserId, days = 90 }) {
  const since = new Date(Date.now() - days * DAY_MS).toISOString();
  const rows = await readAllRows((from, to) => supabaseAdmin
    .from('Booking')
    .select('host_user_id, status', { count: 'exact' })
    .eq('owner_type', 'business')
    .eq('owner_id', businessUserId)
    .is('cohost_of_booking_id', null)
    .gte('start_at', since)
    .order('start_at').order('id').range(from, to));
  const byHost = new Map();
  for (const r of rows) {
    if (!r.host_user_id) continue;
    const h = byHost.get(r.host_user_id) || { host_user_id: r.host_user_id, total: 0, confirmed: 0, completed: 0, no_show: 0, cancelled: 0 };
    h.total += 1;
    if (h[r.status] !== undefined) h[r.status] += 1;
    byHost.set(r.host_user_id, h);
  }
  return { window_days: days, hosts: [...byHost.values()].sort((a, b) => b.total - a.total) };
}

// Internal monthly reporting only. A free visit cannot make one paying customer's ticket safe to show.
const TICKET_MIN = Math.max(10, K_ANON_MIN);
// Keep the $250 comparison point distinct from tickets above the target range.
const TICKET_FLOORS = [0, 1, 11000, 17500, 25000, 25001];
const VISIT_STATUSES = new Set(['pending', 'confirmed', 'completed', 'no_show', 'cancelled', 'declined']);

async function requireFinance(businessUserId, actorUserId) {
  const { actingForBusiness } = require('../businessActing');
  const access = await actingForBusiness({ businessUserId, actorUserId, permission: 'finance.view' });
  if (!access.ok) throw Object.assign(new Error(access.error), { statusCode: access.status, code: access.code });
}

// Only distinct linked customers establish the floor. Never count visits, emails or anonymous guests as people.
function enoughCustomers(rows) {
  const customers = new Set();
  for (const row of rows) {
    if (row.invitee_user_id) customers.add(row.invitee_user_id);
    if (customers.size >= TICKET_MIN) return true;
  }
  return false;
}

// One disjoint hierarchy, with no parallel margins, arbitrary filters, ratios or previous-period deltas.
// Withholding just the small child would leave it recoverable by subtraction from its parent. Withhold the whole
// split instead, including labels. Null always means withheld, never a count of zero.
function breakdown(rows, keyOf, summarize) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  for (const group of groups.values()) if (!enoughCustomers(group)) return null;
  return [...groups.keys()].sort().map((key) => summarize(key, groups.get(key)));
}

// Database timestamps carry microseconds. Date.parse alone would assign a
// later edit in the same millisecond to an earlier booking.
function catalogMicros(value) {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const fraction = value.match(/\.(\d+)/)?.[1] || '';
  return BigInt(ms) * 1000n + BigInt(fraction.padEnd(6, '0').slice(3, 6));
}

// No historical category snapshot exists. Use only unchanged, same-business catalog links and exact category
// labels. Never return catalog text, infer from a customer's request or treat "repair" as proof of eligibility.
function ticketCategory(row, businessUserId) {
  const event = row.event;
  const item = event?.item;
  const category = item?.category;
  if (event?.owner_type !== 'business' || event.owner_id !== businessUserId
    || item?.business_user_id !== businessUserId || category?.business_user_id !== businessUserId) return 'unavailable';
  const booked = catalogMicros(row.created_at);
  for (const link of [event, item, category]) {
    const updated = catalogMicros(link.updated_at);
    if (booked === null || updated === null || updated > booked) return 'unverified_history';
  }
  const name = category.name?.trim().toLowerCase();
  // A generic cleaning label could mean a car, a storefront or a clinical visit.
  // This is a booked ticket category, never evidence of a paid first visit or a return.
  if (['residential cleaning', 'house cleaning', 'housecleaning', 'home cleaning'].includes(name)) return 'cleaning';
  if (['detailing', 'auto detailing', 'car detailing'].includes(name)) return 'detailing';
  if (['yard', 'yard work', 'yard care', 'lawn', 'lawn care', 'lawn and yard care'].includes(name)) return 'yard';
  if (['exterior', 'exterior cleaning', 'pressure washing', 'window washing', 'gutter cleaning'].includes(name)) return 'exterior';
  if (['repair', 'repairs', 'home repair', 'home repairs'].includes(name)) return 'repair';
  return name ? 'other_catalog' : 'unavailable';
}

// Full discounted ticket at booking, even for a deposit or payment at the visit. Never price a historical
// visit from today's catalog, count a package twice, or treat a quote's visit as a zero-dollar sale.
const ticketCents = (row) => row.total_cents ?? row.price_cents;
function ticketBand(row) {
  if (row.quote_id) return 'quote';
  if (row.package_credit_id) return 'package_credit';
  const cents = ticketCents(row);
  if (cents == null) return 'missing_price';
  if (!Number.isSafeInteger(cents) || cents < 0) return 'invalid_price';
  if (!row.currency) return 'missing_currency';
  if (row.currency !== 'USD') return 'unsupported_currency';
  return TICKET_FLOORS.findLastIndex((floor) => cents >= floor);
}

function ticketVolume(rows, priced) {
  if (!priced) return { visits: rows.length, ticket_value_cents: null };
  const cents = rows.reduce((sum, row) => sum + ticketCents(row), 0);
  if (!Number.isSafeInteger(cents)) throw new Error('Booking total is out of range.');
  return { visits: rows.length, ticket_value_cents: cents };
}

function monthlyVisits(rows, businessUserId) {
  if (!enoughCustomers(rows)) return null;
  const byStatus = breakdown(rows, (row) => row.status, (status, visits) => ({
    status,
    visits: visits.length,
    by_ticket: breakdown(visits, ticketBand, (band, tickets) => {
      const priced = typeof band === 'number';
      const terms = priced
        ? { min_cents: TICKET_FLOORS[band], max_exclusive_cents: TICKET_FLOORS[band + 1] ?? null }
        : { excluded_reason: band };
      return {
        ...terms,
        ...ticketVolume(tickets, priced),
        by_category: breakdown(tickets, (row) => ticketCategory(row, businessUserId), (category, group) => ({
          category, ...ticketVolume(group, priced),
        })),
      };
    }),
  }));
  return { visits: rows.length, by_status: byStatus };
}

/**
 * Finance-only statement input for one closed business month. One primary visit by start time, with the status
 * recorded now. A completed ticket is still only its agreed price. Before publishing, Insights must also protect
 * intersections with other reports, locations and later revisions of the same month.
 */
async function getTicketMix({ businessUserId, actorUserId, month }) {
  const report = await ticketReport({ businessUserId, actorUserId, month });
  return report?.value ?? null;
}

// Internal input to the combined comparison only. Never return facts from a route,
// store them or log them. The caller supplies the complete closed-month range.
async function readTicketMix({ businessUserId, actorUserId, range }) {
  if (typeof range?.month !== 'string' || !/^\d{4}-\d{2}$/.test(range.month)) return null;
  return ticketReport({ businessUserId, actorUserId, month: range.month }, range);
}

function ticketFact(row, businessUserId) {
  const band = ticketBand(row);
  const category = ticketCategory(row, businessUserId);
  const statusCell = 'booking:status:' + row.status;
  const ticketCell = statusCell + ':ticket:' + (typeof band === 'number' ? TICKET_FLOORS[band] : band);
  return {
    businessUserId,
    id: row.id,
    customerId: row.invitee_user_id,
    at: row.start_at,
    cells: ['booking:total', statusCell, ticketCell, ticketCell + ':category:' + category],
    // A price edit inside a band, including offsetting edits, must change the comparison.
    revision: createHash('sha256').update(JSON.stringify([
      row.status, row.total_cents, row.price_cents, row.currency, row.quote_id, row.package_credit_id, band, category,
    ])).digest('hex'),
  };
}

async function ticketReport({ businessUserId, actorUserId, month }, requested) {
  await requireFinance(businessUserId, actorUserId);
  const { monthRange } = require('../businessStatement');
  const zone = await require('../businessInsights').timezoneOf(businessUserId, { fresh: true });
  const range = monthRange(month, zone);
  if (!range || (requested && (requested.time_zone !== zone || requested.from !== range.from || requested.to !== range.to))) {
    return null;
  }
  const result = {
    ...range,
    month_closed: Date.parse(range.to) <= Date.now(),
    currency: 'USD',
    min_distinct_customers: TICKET_MIN,
    threshold_basis: 'linked_customer_accounts',
    price_basis: 'booking_snapshot',
    category_basis: 'unchanged_catalog_category',
    not_measured: ['slot_supply', 'matching', 'offer_outcomes', 'attribution', 'first_or_returning',
      'incremental_completions', 'displaced_visits', 'collections', 'refunds', 'losses', 'net_contribution'],
    mix: null,
  };
  // Don't let a caller poll a growing cohort for the contribution of the newest booking.
  if (!result.month_closed) return requested ? null : { value: result };

  let expected;
  const rows = await readAllRows(async (from, to) => {
    const page = await supabaseAdmin.from('Booking')
      .select('id, start_at, created_at, status, invitee_user_id, package_credit_id, quote_id:policy_snapshot->>quote_id, '
        + 'currency:policy_snapshot->>currency, total_cents:policy_snapshot->total_cents, price_cents:policy_snapshot->price_cents, '
        + 'event:EventType!event_type_id(owner_type, owner_id, updated_at, '
        + 'item:BusinessCatalogItem!catalog_item_id(business_user_id, updated_at, '
        + 'category:BusinessCatalogCategory!category_id(business_user_id, updated_at, name)))', { count: 'exact' })
      .eq('owner_type', 'business').eq('owner_id', businessUserId)
      .is('cohost_of_booking_id', null)
      .gte('start_at', range.from).lt('start_at', range.to)
      .order('id').range(from, to);
    if (page.error) return page;
    expected ??= page.count;
    if (page.count !== expected) throw new Error('Bookings changed while reading the report.');
    return page;
  });
  if (rows.length !== expected || new Set(rows.map((row) => row.id)).size !== rows.length) {
    throw new Error('Bookings changed while reading the report.');
  }
  if (rows.some((row) => !VISIT_STATUSES.has(row.status))) throw new Error('Unknown booking status.');
  const business = businessUserId.toLowerCase();
  result.mix = monthlyVisits(rows, business);
  await requireFinance(businessUserId, actorUserId);
  if (!requested) return { value: result };
  return { facts: rows.map((row) => ticketFact(row, business)), count: expected, value: result };
}

module.exports = { getSummary, getNoShowReport, getTeamPerformance, getTicketMix, readTicketMix };
