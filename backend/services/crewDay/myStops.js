'use strict';

/**
 * A worker's own stops, for a phone that may lose its signal (docs/product/crew-day/README.md, D07): which there are, how far each is, what can stop it and
 * whether a report would be taken. Enough to stop work, to call the manager and to keep a report; for whose home it is, where and how to get in, the worker opens
 * the stop itself, with a signal.
 *
 *  - Nothing of a home is in it: no name, address, note, code, number or photo, and no word that a home or a crew typed. A stop is a place on the route and a kind of
 *    work in codes. So reading it hands nothing over, writes nothing down and marks nothing as read. No clock reads or sends it.
 *  - Only for whoever works that day's route, and only from when its access notes open for them: 5 PM the evening before, on that street (./access.js). A home that joined at the
 *    truck is in it at once. What its day left unreported stays for 24 hours, so that a phone can ask before it sends a late report.
 *  - It allows nothing: the server checks every press when it arrives, and takes an urgent stop whatever stands here.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const access = require('./access');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError, ON_ROUTE } = rules;
const UUID = /^[0-9a-f-]{36}$/i;
const VISIT = 'id, crew_day_id, status, service_date, window_start, started_at, done_at, missed_at, hold_state, cancel_reason, route_position, add_on_ids, line_items, extra, proposal, created_at, day:crew_day_id!inner(id, kind, business_user_id, service, timezone, confirmed_at, assigned_user_ids)';

/**
 * What would become of a report of finished work at this home right now (./dayOf.js, markDone): `now`; `late`, which Pantopus looks at first; `access`, when a way in
 * comes first; `wait`, when something else has to be settled before; `done`, when it was reported; `no`, when none is taken any more.
 */
function reportOf(b, day, now = Date.now()) {
  if (['done', 'paid', 'payment_failed'].includes(b.status) || rules.doneFree(b)) return 'done';
  if (b.status === 'new_dates') return 'wait';
  if (!ON_ROUTE.includes(b.status)) return 'no';
  const today = rules.todayIn(day.timezone, new Date(now));
  if (rules.stopped(b) || rules.extraOpen(b, now) || !day.confirmed_at || b.service_date > today) return 'wait';
  if (b.service_date < today && !b.started_at) return 'late';
  if (rules.skipped(b)) return 'access';
  return b.started_at || (b.hold_state === 'placed' && !rules.offRoute(b)) ? 'now' : 'wait';
}
const stateOf = (b) => (rules.stopped(b) ? 'stopped' : b.started_at ? 'started' : rules.skipped(b) ? 'skipped' : 'to_do');
/** Codes and nothing else; the words are the app's. */
const workOf = (b, day) => [rules.SERVICES[day.service] ? day.service : 'other', ...(b.add_on_ids?.length ? ['add_ons'] : []), ...((b.line_items || []).some((item) => item.kind === 'extra') ? ['extra_work'] : [])];
const byRoute = (a, b) => (a.route_position ?? 1e6) - (b.route_position ?? 1e6) || String(a.created_at).localeCompare(String(b.created_at));
/** That home's day, midnight to midnight on its street. */
const dayOf = (b, day) => { const from = DateTime.fromISO(b.service_date, { zone: day.timezone }).startOf('day'); return { from, until: from.plus({ days: 1 }), gone: from.plus({ days: 1 }).plus({ hours: access.LEFT_HOURS }) }; };

/** Whether this stop is this worker's now: its day is on or about to begin, or it is over since less than a day and nobody reported. */
function shown(b, day, now) {
  const { until, gone } = dayOf(b, day);
  if (now.toMillis() < until.toMillis()) return (access.awaited(b, day) || (rules.stopped(b) && Boolean(day.confirmed_at)) || Boolean(b.started_at && ON_ROUTE.includes(b.status))) && now >= access.eveningBefore(b.service_date, day.timezone);
  return now < gone && (b.started_at ? ON_ROUTE.includes(b.status) : reportOf(b, day, now.toMillis()) === 'late');
}
function view(b, day, n, now) {
  const { from, until, gone } = dayOf(b, day);
  const stops = require('./stops');
  const on = now < until && !rules.stopped(b);
  return { id: b.id, day_id: b.crew_day_id, n, date: b.service_date, timezone: day.timezone, work: workOf(b, day), state: stateOf(b), from: from.toUTC().toISO(), until: until.toUTC().toISO(), gone_at: gone.toUTC().toISO(),
    stop: on || (b.started_at && !rules.stopped(b)) ? Object.entries(stops.REASONS).filter(([, reason]) => b.started_at || reason.early).map(([key]) => key) : [], report: reportOf(b, day, now.toMillis()) };
}

/** Until when a list read now speaks: a stop whose day begins later isn't in it yet, and that says nothing about it. The earliest of the streets' clocks. */
const speaksUntil = (zones, now) => new Date(Math.min(...zones.map((zone) => { const here = now.setZone(zone); return here.startOf('day').plus({ days: here.hour >= access.EVENING_HOUR ? 2 : 1 }).toMillis(); }))).toISOString();

/** Pure. `rows`: this crew's visits around today, each with its day. */
function listOf(rows, { userId, canEdit, contact, now = DateTime.now() }) {
  const mine = rows.filter((b) => access.worksRoute(b.day, userId, canEdit) && !rules.asking(b));
  const routes = new Map();
  for (const b of mine.filter((one) => !one.missed_at || one.service_date < rules.todayIn(one.day.timezone, now.toJSDate()))) { const key = `${b.crew_day_id} ${b.service_date}`; if (!routes.has(key)) routes.set(key, []); routes.get(key).push(b); }
  const stops = [...routes.values()].flatMap((route) => route.sort(byRoute).map((b, i) => (shown(b, b.day, now) ? view(b, b.day, i + 1, now) : null)).filter(Boolean)).sort((a, b) => a.from.localeCompare(b.from) || a.day_id.localeCompare(b.day_id) || a.n - b.n);
  const zones = [...new Set([rules.DEFAULT_TIMEZONE, ...mine.map((b) => b.day.timezone)])];
  // A number to call is for the day itself.
  const list = { complete_until: speaksUntil(zones, now), contact: stops.some((one) => Date.parse(one.until) > now.toMillis()) ? contact : null, stops };
  return { revision: crypto.createHash('sha256').update(JSON.stringify([userId, list])).digest('hex').slice(0, 16), read_at: now.toUTC().toISO(), ...list };
}

/** GET /business/:id/my-stops, and `my_stops` in the crew's own list. Whoever isn't on that crew's team, and a crew that isn't there, read the same. */
async function forCrew(businessUserId, userId) {
  const days = require('./days');
  if (!UUID.test(String(businessUserId)) || !(await days.crewAccess(businessUserId, userId)).hasAccess) throw new CrewDayError(404, 'NOT_ON_TEAM', 'You aren\'t on this crew\'s team.');
  const { hasAccess: canEdit } = await days.crewAccess(businessUserId, userId, 'profile.edit');
  const now = DateTime.now();
  // Two days to each side cover every clock there is.
  const [first, last] = [now.toUTC().minus({ days: 2 }).toISODate(), now.toUTC().plus({ days: 2 }).toISODate()];
  const rows = await require('./clock').everyRow(() => supabaseAdmin.from('CrewDayBooking').select(VISIT).eq('day.business_user_id', businessUserId).eq('day.kind', 'offer')
    .gte('service_date', first).lte('service_date', last).in('status', [...ON_ROUTE, ...rules.WORK_DONE]), 'my_stops');
  return listOf(rows, { userId, canEdit, contact: rows.length ? await store.managerPhone(businessUserId) : null, now });
}

/**
 * GET /my-stops/:id: { id, mine, report } for one home, whatever its date: may this person's report or stop still be sent? By the rule a report itself goes by (./days.js,
 * requireRoute). A home that isn't there and one that isn't theirs read the same, and neither leaves a trace.
 */
async function one(bookingId, userId) {
  const no = { id: String(bookingId), mine: false, report: 'no' };
  if (!UUID.test(String(bookingId))) return no;
  const { data: b, error } = await supabaseAdmin.from('CrewDayBooking').select(VISIT).eq('id', bookingId).neq('status', 'unverified').maybeSingle();
  if (error) throw store.unavailable('my_stop', error);
  if (!b || rules.asking(b)) return no;
  try {
    await require('./days').requireRoute(b.day, userId);
  } catch (err) {
    // Only a clear no is one. What can't be read is said as that, or a phone would throw finished work away.
    if (err instanceof CrewDayError && [403, 404].includes(err.status)) return no;
    throw err;
  }
  return { id: b.id, mine: true, report: reportOf(b, b.day) };
}

module.exports = { reportOf, listOf, forCrew, one };
