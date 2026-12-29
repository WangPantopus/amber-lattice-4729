'use strict';

/**
 * How a crew's finished Crew Days went, for whoever may see money there (docs/product/crew-day/README.md).
 *
 *  - What came in is the statement's own sum (./statement.js), what waits for a case or a bank included in none of it.
 *  - Sales tax comes off first: the crew reports and pays it, so it is never "left".
 *  - What the day cost is what the crew says, if it says anything: work, the trip and hours. It is kept with the day for the
 *    crew alone. No household, nobody at Pantopus and no price or fee ever reads it, and taking it back leaves nothing.
 *  - Hours the crew didn't say are the time its homes took, and are called that.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const KIND = 'own_costs';
const PRIVATE = 'Only people who see money here can read this. Pantopus doesn\'t use it.';
const DAYS_AT_ONCE = 12;
const CURSOR = /^(\d{4}-\d{2}-\d{2})(?:_([0-9a-f-]{36}))?$/;
const MOST_CENTS = 10000000;
const MOST_MINUTES = 100 * 60;
const m = rules.formatReceipt;
const signed = (cents) => (cents < 0 ? `-${m(-cents)}` : m(cents));

const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, { field });

// ── What a day cost the crew ───────────────────────────────────

/** The newest word for each of these days: Map of id → { work_cents, trip_cents, minutes, note }. */
async function costsOf(dayIds) {
  const { data, error } = dayIds.length ? await supabaseAdmin.from('CrewDayEvent').select('crew_day_id, data').in('crew_day_id', dayIds).eq('kind', KIND).order('created_at').order('id') : { data: [] };
  if (error) throw store.unavailable(KIND, error);
  return new Map((data || []).map((e) => [String(e.crew_day_id), { work_cents: e.data.work_cents, trip_cents: e.data.trip_cents, minutes: e.data.minutes, note: e.data.note }]));
}

function parse(body = {}) {
  const whole = (field, most, words) => {
    const value = body[field];
    if (value === undefined || value === null) return null;
    if (!Number.isInteger(value) || value < 0 || value > most) throw invalid(words, field);
    return value;
  };
  const said = { work_cents: whole('work_cents', MOST_CENTS, 'Enter what the work cost you, from $0 to $100,000.'), trip_cents: whole('trip_cents', MOST_CENTS, 'Enter what the trip cost you, from $0 to $100,000.'),
    minutes: whole('minutes', MOST_MINUTES, 'Enter the hours your crew worked, up to 100.'), note: require('./bookings').text(body.note, 200) || null };
  return Object.values(said).every((value) => value === null) ? null : said;
}

async function open(dayId, userId) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await require('./days').requireCrew(day, userId);
  await require('./statement').mustSeeMoney(day.business_user_id, userId);
  const appWords = require('./appWords');
  appWords.mustBeRightFor(day, appWords.paths.crew(day));
  return day;
}

/** PUT /:id/own-costs { work_cents, trip_cents, minutes, note }: all of it at once. Nothing in it takes away what was there. */
async function setCosts(dayId, userId, body) {
  const day = await open(dayId, userId);
  const said = parse(body);
  const { data: before, error } = await supabaseAdmin.from('CrewDayEvent').select('id').eq('crew_day_id', day.id).eq('kind', KIND);
  if (error) throw store.unavailable(KIND, error);
  if (said) {
    const { error: unsaved } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: day.id, actor_user_id: userId, actor_role: 'crew', kind: KIND, data: said, visible_to: 'crew' });
    if (unsaved) throw store.unavailable(KIND, unsaved);
  }
  // What it said before is gone, not kept behind it.
  if (before?.length) {
    const { error: kept } = await supabaseAdmin.from('CrewDayEvent').delete().in('id', before.map((e) => e.id));
    if (kept) throw store.unavailable(KIND, kept);
  }
  return day.id;
}

// ── How a day went ─────────────────────────────────────────────

/** Minutes between start and report at each home, together; null when none was timed. */
function measured(rows) {
  const spans = rows.filter((b) => b.started_at && b.done_at).map((b) => Math.max(0, Math.round((Date.parse(b.done_at) - Date.parse(b.started_at)) / 60000)));
  return spans.length ? spans.reduce((sum, one) => sum + one, 0) : null;
}
const countText = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** "$425.00 of work and $150.00 for the trip"; what cost nothing isn't named. */
const costText = ({ work_cents: work, trip_cents: trip }) => [work ? `${m(work)} of work` : null, trip ? `${m(trip)} for the trip` : null].filter(Boolean).join(' and ');
const lineOf = (left, costs) => (costText(costs) ? `${left < 0 ? 'less than it cost you' : 'left for you'}, after ${costText(costs)}` : 'left for you, with no costs of your own');

/** Pure: one day's result from its statement, its homes and its costs. */
function resultOf(day, rows, statement, costs) {
  const estimate = statement.state.key === 'estimate';
  const net = statement.state.amount_cents;
  // Of the homes whose money is in that sum: none that waits, and none that got a part back, whose tax isn't worked out anew.
  const waits = new Set(statement.delayed?.homes || []);
  const tax = statement.homes.filter((h) => (estimate ? h.net_cents !== null : h.counted) && !waits.has(h.id)).reduce((sum, h) => sum + (h.tax_cents || 0), 0);
  const spent = costs && (costs.work_cents !== null || costs.trip_cents !== null) ? (costs.work_cents || 0) + (costs.trip_cents || 0) : null;
  const before = net - tax;
  const left = spent === null ? null : before - spent;
  const minutes = costs?.minutes ?? measured(rows);
  const kept = left ?? before;
  const gone = rows.filter((b) => b.status === 'cancelled' && b.cancelled_by === 'household' && b.cancelled_at && day.confirmed_at && b.cancelled_at > day.confirmed_at).length;
  const paid = statement.homes.filter((h) => h.counted).length;
  const notes = [
    estimate ? 'Nothing is paid yet. These are estimates.' : statement.open?.text,
    statement.delayed?.text,
    !estimate && statement.homes.some((h) => h.counted && h.refunded_cents > 0 && h.net_cents > 0) ? 'Homes that got part of their money back have sales tax inside that isn\'t taken off here.' : null,
    gone ? `${countText(gone, 'home', 'homes')} canceled after you confirmed.` : null,
  ].filter(Boolean);
  return {
    id: day.id, business_user_id: day.business_user_id, title: day.title, street_text: day.street_label, date: day.service_date, date_text: rules.formatDay(day.service_date, { long: true }),
    homes: paid || statement.homes.length, homes_text: countText(paid || statement.homes.length, 'home', 'homes'), estimate, settled: !estimate && !statement.open && !statement.delayed,
    net_cents: net, tax_cents: tax, before_costs_cents: before,
    own_costs: { work_cents: costs?.work_cents ?? null, trip_cents: costs?.trip_cents ?? null, minutes: costs?.minutes ?? null, note: costs?.note ?? null, text: PRIVATE },
    left_cents: left, result_cents: kept, result_text: signed(kept),
    result_line: left === null ? `${tax ? 'after sales tax, ' : ''}before your own costs` : lineOf(left, costs),
    crew_minutes: minutes, minutes_text: minutes === null ? null : costs?.minutes != null ? 'Hours for the crew' : 'Time at the homes',
    per_hour_cents: minutes ? Math.round((kept * 60) / minutes) : null, notes,
  };
}

/** GET /business/:id/results?before=: days with work done that are over, the newest first. */
async function list(businessId, userId, before = null) {
  const statement = require('./statement');
  await statement.mustSeeMoney(businessId, userId);
  // Where the last page ended: a date, and the day on it. Several days on one date may lie on two pages, and none is lost between them.
  const [, date, id] = CURSOR.exec(String(before || '')) || [];
  const last = date || DateTime.now().plus({ days: 1 }).toISODate();
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*, work:CrewDayBooking!inner(id)').not('work.done_at', 'is', null).eq('kind', 'offer').eq('business_user_id', businessId).in('status', ['open', 'in_progress', 'done']).or(id ? `service_date.lt.${last},and(service_date.eq.${last},id.gt.${id})` : `service_date.lt.${last}`).order('service_date', { ascending: false }).order('id').limit(DAYS_AT_ONCE + 1);
  if (error) throw store.unavailable('results_days', error);
  const found = (data || []).map(({ work: _work, ...day }) => day);
  const more = found.length > DAYS_AT_ONCE;
  const whole = found.slice(0, DAYS_AT_ONCE);
  const appWords = require('./appWords');
  if (whole.some(appWords.since)) appWords.mustBeRight(appWords.paths.crews(businessId));
  const [rowsOf, costs] = await Promise.all([store.bookingsByDay(whole.map((day) => day.id)), costsOf(whole.map((day) => day.id))]);
  const days = [];
  for (const day of whole) {
    const rows = rowsOf.get(String(day.id)) || [];
    // Over: its work was done at a home at least, and nobody is still to be visited.
    const over = rows.some((b) => rules.workDone(b) || b.status === 'refunded') && !rows.some((b) => rules.ON_ROUTE.includes(b.status) && !b.missed_at);
    if (over) days.push(resultOf(day, rows, await statement.of(day, rows), costs.get(String(day.id)) || null)); // eslint-disable-line no-await-in-loop -- a dozen
  }
  return { days, next_before: more ? `${whole[whole.length - 1].service_date}_${whole[whole.length - 1].id}` : null, empty_text: days.length || more ? null : 'Your finished Crew Days show up here.', text: 'Estimates turn into real amounts when payments settle.' };
}

/** One day's, whether it is over or not. */
async function ofDay(dayId, userId) {
  const day = await open(dayId, userId);
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id));
  return { result: resultOf(day, rows, await require('./statement').of(day, rows), (await costsOf([day.id])).get(String(day.id)) || null) };
}

module.exports = { setCosts, resultOf, list, ofDay };
