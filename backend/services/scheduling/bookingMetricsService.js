// ============================================================
// Calendarly — booking metrics for the Scheduling Hub stats card + Summary Card.
// Aggregates directly from the Booking table (no separate event-log table needed for v1).
// ============================================================

const supabaseAdmin = require('../../config/supabaseAdmin');
// Every booking of the window, however many: the database answers at most 1,000 rows a read, and a report that stopped at
// a round number read as if that were all of them.
const { readAllRows } = require('../businessMoney/shared');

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

// USD reporting boundaries only. One visit belongs to one band, including free and lower-priced work.
const TICKET_FLOORS = [0, 11000, 17500, 25000];

const VISIT_COUNTS = { pending: 0, confirmed: 0, completed: 0, no_show: 0, cancelled: 0, declined: 0 };

/**
 * Internal input for business reporting. The caller must apply finance access and small-group suppression before display.
 * Count visits by start time as Insights does, within the statement month. A completed ticket records the agreed price.
 * Collections, refunds, introductions and incremental net contribution require separate evidence.
 */
async function getTicketMix({ businessUserId, month }) {
  const { monthRange } = require('../businessStatement');
  const range = monthRange(month, await require('../businessInsights').timezoneOf(businessUserId));
  if (!range) return null;
  const monthClosed = Date.parse(range.to) <= Date.now();

  // The snapshot holds the discounted full price, even for a deposit or payment at the visit. Never use today's
  // catalog price or count separate payments. A quote owns its price and a package credit is not another sale.
  const rows = await readAllRows((from, to) => supabaseAdmin.from('Booking')
    .select('id, status, package_credit_id, quote_id:policy_snapshot->>quote_id, currency:policy_snapshot->>currency, '
      + 'total_cents:policy_snapshot->total_cents, price_cents:policy_snapshot->price_cents', { count: 'exact' })
    .eq('owner_type', 'business').eq('owner_id', businessUserId)
    .is('cohost_of_booking_id', null)
    .gte('start_at', range.from).lt('start_at', range.to)
    .order('id').range(from, to));

  const bands = TICKET_FLOORS.map((min_cents, i) => ({
    min_cents, max_exclusive_cents: TICKET_FLOORS[i + 1] ?? null, ...VISIT_COUNTS, completed_ticket_cents: 0,
  }));
  const separate = { quote: { ...VISIT_COUNTS }, package_credit: { ...VISIT_COUNTS }, unavailable: { ...VISIT_COUNTS } };
  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row.id)) throw new Error('Bookings changed while reading the report.');
    seen.add(row.id);
    if (!Object.hasOwn(VISIT_COUNTS, row.status)) throw new Error('Unknown booking status.');
    const cents = row.total_cents ?? row.price_cents;
    let counts;
    if (row.quote_id) counts = separate.quote;
    else if (row.package_credit_id) counts = separate.package_credit;
    else if (row.currency !== 'USD' || !Number.isSafeInteger(cents) || cents < 0) counts = separate.unavailable;
    else {
      counts = bands.find((band) => band.max_exclusive_cents === null || cents < band.max_exclusive_cents);
      if (row.status === 'completed') {
        counts.completed_ticket_cents += cents;
        if (!Number.isSafeInteger(counts.completed_ticket_cents)) throw new Error('Booking total is out of range.');
      }
    }
    counts[row.status] += 1;
  }
  return { ...range, month_closed: monthClosed, currency: 'USD', by_ticket_band: bands, separate };
}

module.exports = { getSummary, getNoShowReport, getTeamPerformance, getTicketMix };
