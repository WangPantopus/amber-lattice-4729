'use strict';

/**
 * How a crew's finished Crew Days went, for whoever may see money there (docs/product/crew-day/README.md).
 *
 *  - What came in is the statement's own sum (./statement.js), what waits for a case or a bank included in none of it.
 *  - Sales tax comes off first, so it is never "left": here where the crew collects it, and in the statement already where Pantopus does.
 *  - What the day cost is what the crew says, if it says anything: work, the trip and hours. It is kept with the day for the
 *    crew alone. No household, nobody at Pantopus and no price or fee ever reads it, and taking it back leaves nothing.
 *  - Hours the crew didn't say are the time its homes took, and the time between them, and are called that. They are said only when
 *    every home was started and reported in the app.
 *  - What else a day was worth, its failed tries and staying home beside it, is ./worth.js.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');
const worth = require('./worth');

const { CrewDayError } = rules;
const KIND = 'own_costs';
const PRIVATE = 'Only people who see money here can read this. Pantopus doesn\'t use it.';
const DAYS_AT_ONCE = 12;
const READ_AT_ONCE = 4;
const SEASON_DAYS = 120;
const SEASON_YEARS = 2;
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

const countText = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** "$425.00 of work and $150.00 for the trip"; what cost nothing isn't named. */
const costText = ({ work_cents: work, trip_cents: trip }) => [work ? `${m(work)} of work` : null, trip ? `${m(trip)} for the trip` : null].filter(Boolean).join(' and ');
const lineOf = (left, costs) => (costText(costs) ? `${left < 0 ? 'less than it cost you' : 'left for you'}, after ${costText(costs)}` : 'left for you, with no costs of your own');

/**
 * Pure: one day's result from its statement, its homes, its costs and the records of ./worth.js. `opens`: whether the reader may open the day's
 * homes (./days.js). Without it, what waits is said as in their statement and never what for, and nothing tells how a visit went or how long it
 * took: on a day with one home that would be this home's. Hours the crew said itself stay, and what is worked out from them.
 * While no home's share is known (`working.all`) the day has no result: its words are empty, and its numbers say nothing. While only some are, it says what these came to so far:
 * nothing is taken off for costs of the whole day, and nothing is compared.
 */
function resultOf(day, rows, statement, costs, events = [], opens = false) {
  const { neverPaid } = require('./statement');
  const estimate = statement.state.key === 'estimate';
  const net = statement.state.amount_cents;
  // Of the homes whose money is in that sum: none that waits, and none that got a part back, whose tax isn't worked out anew.
  const waits = new Set(statement.delayed?.homes || []);
  const inside = require('./statement').inSums(statement.homes, estimate).filter((h) => !waits.has(h.id));
  const tax = inside.reduce((sum, h) => sum + (h.tax_by === 'pantopus' ? 0 : h.tax_cents || 0), 0);
  const taxed = inside.filter((h) => h.tax_cents > 0 || h.tax_withheld_cents > 0);
  const spent = costs && (costs.work_cents !== null || costs.trip_cents !== null) ? (costs.work_cents || 0) + (costs.trip_cents || 0) : null;
  const before = net - tax;
  const unknown = statement.working?.all === true;
  const left = spent === null || statement.working ? null : before - spent;
  const minutes = costs?.minutes ?? (opens ? worth.measured(rows, day) : null);
  const kept = left ?? before;
  const gone = rows.filter((b) => b.status === 'cancelled' && b.cancelled_by === 'household' && b.cancelled_at && day.confirmed_at && b.cancelled_at > day.confirmed_at).length;
  // Where the payments of all of them aren't coming, the homes the day had: never that it had none.
  const homes = statement.homes.filter((h) => h.counted).length || statement.homes.filter((h) => !h.moved_text && !h.not_on_route && !h.not_coming).length || statement.homes.filter((h) => h.not_coming).length;
  const notes = [
    estimate ? ['Nothing is paid yet. These are estimates.', neverPaid(statement.homes)?.text].filter(Boolean).join(' ') : statement.open?.text,
    statement.delayed && (opens ? statement.delayed.text : require('./statement').waitsOnly(statement.delayed)),
    !estimate && statement.homes.some((h) => h.counted && h.refunded_cents > 0 && h.net_cents > 0 && h.tax_by !== 'pantopus') ? 'Homes that got part of their money back have sales tax inside that isn\'t taken off here.' : null,
    gone ? `${countText(gone, 'home', 'homes')} canceled after you confirmed.` : null,
  ].filter(Boolean);
  return {
    id: day.id, business_user_id: day.business_user_id, title: day.title, street_text: day.street_label, date: day.service_date, date_text: rules.formatDay(day.service_date, { long: true }),
    homes, homes_text: countText(homes, 'home', 'homes'), estimate, settled: !estimate && !statement.open?.homes && !statement.working && !statement.delayed,
    net_cents: net, tax_cents: tax, tax_note: taxed.length ? require('./workTax').note(taxed.map((h) => h.tax_by)) : null, before_costs_cents: before,
    own_costs: { work_cents: costs?.work_cents ?? null, trip_cents: costs?.trip_cents ?? null, minutes: costs?.minutes ?? null, note: costs?.note ?? null, text: PRIVATE },
    left_cents: left, result_cents: kept, result_text: unknown ? '' : signed(kept), working: statement.working,
    result_line: unknown ? '' : left === null ? `${statement.working ? 'so far, ' : ''}${tax ? 'after sales tax, ' : ''}before your own costs` : lineOf(left, costs),
    crew_minutes: minutes, minutes_text: minutes === null ? null : costs?.minutes != null ? 'Hours for the crew' : worth.between(rows, day)?.minutes ? 'Time at the homes and between them' : 'Time at the homes',
    per_hour_cents: minutes && !statement.working ? Math.round((kept * 60) / minutes) : null, notes,
    ...worth.ofDay(day, rows, events, { statement, estimate, before, homes: inside.filter((h) => h.net_cents > 0).length, left, costs, minutes, opens }),
    ...(statement.working ? { compare: null, compare_text: null } : {}), ...(unknown ? { assumed: [] } : {}),
  };
}

/** What ./worth.js reads of these days: Map of day id → records. */
async function recordsOf(dayIds) {
  const { data, error } = await store.inParts(dayIds, 50, (some) => supabaseAdmin.from('CrewDayEvent').select('crew_day_id, booking_id, kind, created_at').in('crew_day_id', some).in('kind', worth.KINDS).limit(1000));
  if (error) throw store.unavailable('results_records', error);
  const map = new Map(dayIds.map((id) => [String(id), []]));
  for (const e of data || []) map.get(String(e.crew_day_id)).push(e);
  return map;
}
/** Results of these days that are over, in their order. `opens`: of which days the reader may open the homes (days.homesOpener); of none, for who needs the sums alone. */
async function resultsOf(days, opens = () => false) {
  const statement = require('./statement');
  const ids = days.map((day) => day.id);
  const [rowsOf, costs, records] = await Promise.all([store.bookingsByDay(ids), costsOf(ids), recordsOf(ids)]);
  // Over: its work was done at a home at least, and nobody is still to be visited.
  const over = days.filter((day) => { const rows = rowsOf.get(String(day.id)) || []; return rows.some((b) => rules.workDone(b) || b.status === 'refunded') && !rows.some((b) => rules.ON_ROUTE.includes(b.status) && !b.missed_at); });
  const out = [];
  for (let i = 0; i < over.length; i += READ_AT_ONCE) {
    // eslint-disable-next-line no-await-in-loop -- a few at once
    out.push(...await Promise.all(over.slice(i, i + READ_AT_ONCE).map(async (day) => { const id = String(day.id); const rows = rowsOf.get(id); return resultOf(day, rows, await statement.of(day, rows), costs.get(id) || null, records.get(id), opens(day)); })));
  }
  return out;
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
  const days = await resultsOf(whole, await require('./days').homesOpener(businessId, userId));
  return { days, next_before: more ? `${whole[whole.length - 1].service_date}_${whole[whole.length - 1].id}` : null, empty_text: days.length || more ? null : 'Your finished Crew Days show up here.', text: 'Estimates turn into real amounts when payments settle.' };
}

/** For the season plan (./seasonPlan.js), which asks first who may read it: results of a stretch, and how many days are planned in the next thirty. */
async function between(businessId, from, to) {
  const ahead = DateTime.fromISO(to).plus({ days: 30 }).toISODate();
  const [found, planned] = await Promise.all([
    supabaseAdmin.from('CrewDay').select('*, work:CrewDayBooking!inner(id)').not('work.done_at', 'is', null).eq('kind', 'offer').eq('business_user_id', businessId).in('status', ['open', 'in_progress', 'done']).gte('service_date', from).lte('service_date', to).order('service_date', { ascending: false }).order('id').limit(SEASON_DAYS),
    supabaseAdmin.from('CrewDay').select('id', { count: 'exact', head: true }).eq('kind', 'offer').eq('business_user_id', businessId).in('status', ['draft', 'awaiting_crew', 'pending_review', 'open']).gte('service_date', to).lte('service_date', ahead)]);
  if (found.error || planned.error) throw store.unavailable('results_between', found.error || planned.error);
  return { days: await resultsOf(found.data.map(({ work: _work, ...day }) => day)), planned: planned.count || 0 };
}

/** One day's, whether it is over or not. */
async function ofDay(dayId, userId) {
  const day = await open(dayId, userId);
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id));
  const [statement, costs, records, opens] = await Promise.all([require('./statement').of(day, rows), costsOf([day.id]), recordsOf([day.id]), require('./days').opensHomes(day, userId)]);
  return { result: resultOf(day, rows, statement, costs.get(String(day.id)) || null, records.get(String(day.id)), opens) };
}

/** Winter is December to February, and has both years in its name. */
function seasonOf(date) {
  const [year, month] = [Number(date.slice(0, 4)), Number(date.slice(5, 7))];
  if (month === 12 || month <= 2) { const from = month === 12 ? year : year - 1; return { key: `${from}-winter`, label: `Winter ${from}\u2013${String(from + 1).slice(2)}` }; }
  const name = month <= 5 ? 'Spring' : month <= 8 ? 'Summer' : 'Fall';
  return { key: `${year}-${name.toLowerCase()}`, label: `${name} ${year}` };
}
/** GET /business/:id/results/seasons: settled days of the last two years together, the newest season first. */
async function seasons(businessId, userId) {
  await require('./statement').mustSeeMoney(businessId, userId);
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*, work:CrewDayBooking!inner(id)').not('work.done_at', 'is', null).eq('kind', 'offer').eq('business_user_id', businessId).in('status', ['open', 'in_progress', 'done'])
    .gte('service_date', DateTime.now().minus({ years: SEASON_YEARS }).toISODate()).order('service_date', { ascending: false }).order('id').limit(SEASON_DAYS + 1);
  if (error) throw store.unavailable('results_seasons', error);
  const found = (data || []).map(({ work: _work, ...day }) => day);
  const days = (await resultsOf(found.slice(0, SEASON_DAYS), await require('./days').homesOpener(businessId, userId))).filter((one) => one.settled);
  const groups = new Map();
  for (const day of days) { const season = seasonOf(day.date); if (!groups.has(season.key)) groups.set(season.key, { ...season, list: [] }); groups.get(season.key).list.push(day); }
  const add = (list, key) => list.reduce((sum, one) => sum + one[key], 0);
  const list = [...groups.values()].map(({ key, label, list: some }) => {
    const costed = some.filter((day) => day.left_cents !== null).length;
    const hours = some.filter((day) => day.crew_minutes);
    const perHour = hours.length ? Math.round((add(hours, 'result_cents') * 60) / add(hours, 'crew_minutes')) : null;
    return { key, label, days: some.length, homes: add(some, 'homes'), result_cents: add(some, 'result_cents'), per_hour_cents: perHour, days_with_costs: costed, days_with_hours: hours.length,
      text: [`${countText(some.length, 'day', 'days')}, ${countText(add(some, 'homes'), 'home', 'homes')}.`, costed === some.length ? 'After your own costs.' : costed ? `Your own costs are in ${costed} of ${some.length} days.` : 'Before your own costs.',
        perHour === null ? null : `${signed(perHour)} for an hour${hours.length < some.length ? `, over the ${countText(hours.length, 'day', 'days')} with hours` : ''}.`].filter(Boolean).join(' ') };
  });
  return { seasons: list, text: found.length > SEASON_DAYS ? `The last ${SEASON_DAYS} days, once their money settled.` : 'Days of the last two years, once their money settled.', empty_text: list.length ? null : 'Your seasons show up here once a finished day has settled.' };
}

module.exports = { costsOf, setCosts, resultOf, list, between, ofDay, seasons, recordsOf };
