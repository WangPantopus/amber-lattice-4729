'use strict';

/**
 * What a request that repeats asks for, worked out in one place before anybody says yes: every date, the last one, the price of a visit and the most it can come
 * to. The dates come from the database (gig_series_dates, 20261231130750_task_schedules.sql), by the clock where the visits are, as the round that makes them reads them.
 *
 * Asked from bookAgain.js, whose request is the first visit. Until both agreed and that one is booked, the schedule is only `proposed`; schedules.js has it from then on.
 */

const db = require('../../config/supabaseAdmin');
const { DealError } = require('../deals/switches');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const flags = require('../featureFlagService');
const gigPriceRules = require('../gigPriceRules');
const { rpc, unread, sums, same } = require('./bookAgain').shared;

/**
 * The switch. It opens the asking (`repeat` in a request) and nothing else:
 * - Turn it on only once no older server answers any more. An older one takes a yes to a request that repeats without comparing the plan (`plan_version`), and the
 *   database starts the schedule with whatever booked its first visit. For the same reason, don't go back to an older server while such requests are open.
 * - Turning it off stops new ones. Schedules that go on keep being booked and held, five days and one day before each visit: two people agreed to those dates. Either
 *   of the two can end theirs at any time, and the money of each visit follows its task.
 */
const FLAG = 'task_schedules';
const EVERY = ['weekly', 'biweekly', 'monthly'];
const VISITS = { min: 2, max: 26, usual: 12 };
const MONTH_DAYS = { min: 1, max: 28 };
// From the first visit to the last: one yes reaches no further.
const LONGEST_MONTHS = 6;
// What surely fits into that, for a form to offer. What is asked for is looked at by its own dates (checked).
const VISITS_FOR = { weekly: { max: 26, usual: 12 }, biweekly: { max: 13, usual: 12 }, monthly: { max: 7, usual: 6 } };

const SAID = {
  VISITS: [400, `Choose between ${VISITS.min} and ${VISITS.max} visits.`],
  END_DATE: [400, 'Choose a last day after the second visit, and within six months of the first.'],
  TOO_LONG: [400, 'The last visit can be six months after the first at most. Choose fewer visits.'],
  MONTH_DAY: [400, 'Not every month has that day. Choose one from the 1st to the 28th.'],
  CLOCK_CHANGE: [400, 'On one of these dates the clocks change, and that hour comes twice or not at all. Choose another time.'],
  FIRST_ENDS: [400, 'Only the first visit would move, so it has to be over before the second one.'],
  PLAN_CHANGED: [409, 'The plan isn’t the one you saw. Look at it again.'],
  CANT_REPEAT: [409, 'This work can’t be booked to repeat.'],
};
const fail = (code, more) => new DealError(SAID[code][0], code, SAID[code][1], more);

const isOn = async (user) => isLaunchFeatureEnabled('open_gigs') && flags.isFeatureEnabled(FLAG, user);
// A license or an insurance is asked about before each yes (services/gigEligibility.js), and for a repeat there is only one.
const asksForPapers = (gig) => Boolean(gig.requires_license || gig.requires_insurance || gig.license_type);
/** What the page before asking offers, or null: not there. */
async function offer(user, source) {
  if (!(await isOn(user))) return null;
  const papers = asksForPapers(source);
  return { allowed: !papers, line: papers ? 'This work asks for a license or insurance, so each visit is asked for by itself.' : null, every: EVERY, visits: VISITS, visits_for: VISITS_FOR, month_days: MONTH_DAYS };
}

// ─── Words ─────────────────────────────────────────────────────────────────

const words = (value, timeZone, how) => new Date(value).toLocaleString('en-US', { timeZone, ...how }).replace(/\u202f/g, ' ');
const ordinal = (day) => `${day}${{ 1: 'st', 21: 'st', 2: 'nd', 22: 'nd', 3: 'rd', 23: 'rd' }[day] || 'th'}`;
function lineOf(series, dates) {
  const zone = series.timezone;
  const last = dates[dates.length - 1].starts_at;
  // By the day of the second visit: the first can have been moved by itself.
  const weekday = words(dates[1].starts_at, zone, { weekday: 'long' });
  const how = { weekly: `every ${weekday}`, biweekly: `every other ${weekday}`, monthly: `on the ${ordinal(Number(dates[1].day.slice(8)))} of each month` }[series.cadence];
  const year = words(last, zone, { year: 'numeric' }) !== words(dates[0].starts_at, zone, { year: 'numeric' });
  const ends = words(last, zone, { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) });
  const each = Number(series.price);
  return `${dates.length} visits, ${how}, the last on ${ends}. ${each > 0 ? `${gigPriceRules.money(each)} each, ${gigPriceRules.money(mostOf(each, dates.length))} at most.` : 'They cost nothing.'} ${WHEN_BOOKED}`;
}
// Nobody hears of each one as it is made: both agreed to all the dates, and read here where to find them. (The first is booked with the last yes.)
const WHEN_BOOKED = 'Each later visit is booked five days before. You see it in your tasks.';
const mostOf = (each, visits) => Math.round(each * 100) * visits / 100;

// ─── The plan ──────────────────────────────────────────────────────────────

/** Times are agreed to the minute. */
const toMinute = (value) => new Date(Math.floor(Date.parse(value) / 60000) * 60000).toISOString();
const datesOf = (series) => rpc('gig_series_dates', { p_series: series });
/** Throws what is wrong with a schedule that somebody asks for or suggests; answers its dates. */
async function checked(series) {
  if (!(series.max_occurrences >= VISITS.min && series.max_occurrences <= VISITS.max)) throw fail('VISITS');
  if (series.cadence === 'monthly' && Number(series.first_date.slice(8)) > MONTH_DAYS.max) throw fail('MONTH_DAY');
  const [year, month, day] = series.first_date.split('-').map(Number);
  const latest = new Date(Date.UTC(year, month - 1 + LONGEST_MONTHS, day)).toISOString().slice(0, 10);
  if (series.end_date > latest) throw fail('END_DATE');
  const dates = await datesOf(series);
  if (dates.length < VISITS.min) throw fail('END_DATE');
  if (dates[dates.length - 1].day > latest) throw fail('TOO_LONG');
  const unclear = dates.filter((date) => !date.starts_at).map((date) => date.day);
  if (unclear.length) throw fail('CLOCK_CHANGE', { dates: unclear });
  return dates;
}
/** The schedule that a form describes, as its row will have it. `zone`: of the place, as for the visit. */
async function rowOf({ start, minutes, price, every, visits, end_date: endDate = null }, zone) {
  return rpc('gig_series_with', { p_series: { cadence: every, max_occurrences: visits, end_date: endDate, timezone: zone }, p_change: { start: toMinute(start), minutes, price, for: 'all' } });
}
/**
 * A schedule as both read it. `first`: where the first visit really is, when that one alone was moved. `times`: how the later dates fit the reader's own
 * calendar, for the helper and nobody else.
 */
async function planOf(series, { dates = null, first = null, fee = null, gigId = null, times = null } = {}) {
  const all = dates || await datesOf(series);
  const fits = new Map((times || []).map((one) => [one.n, one.fits]));
  const shown = all.map((date) => {
    const at = date.n === 1 && first ? { start: first.start, end: new Date(Date.parse(first.start) + first.minutes * 60000).toISOString() } : { start: date.starts_at, end: date.ends_at };
    return { n: date.n, ...at, ...(fits.has(date.n) ? { your_time: fits.get(date.n) } : {}) };
  });
  const each = Number(series.price);
  return { version: series.terms_version || 1, every: series.cadence, visits: shown.length, minutes: series.duration_minutes, time_zone: series.timezone,
    first: shown[0]?.start || null, last: shown[shown.length - 1]?.start || null, each, most: mostOf(each, shown.length),
    sums: await sums({ posterId: series.poster_id, helperId: series.helper_id, gigId, price: each, fee }), line: shown.length > 1 ? lineOf(series, all) : null, dates: shown };
}

/** The plan of a form that isn't sent yet. It changes nothing. */
async function preview({ source, zone, form }) {
  if (asksForPapers(source)) throw fail('CANT_REPEAT');
  const row = await rowOf(form, zone);
  const dates = await checked(row);
  return { row, dates, plan: await planOf({ ...row, poster_id: source.user_id, helper_id: source.accepted_by }, { dates }) };
}
/** The same, for what is being sent: with another last date or sum than its poster was shown, nothing is sent. */
async function agreed({ source, zone, form, shown }) {
  const { row, dates, plan } = await preview({ source, zone, form });
  if (dates[dates.length - 1].day !== shown.last_date || Math.round(plan.most * 100) !== Math.round(shown.most * 100)) throw fail('PLAN_CHANGED', { plan });
  return row;
}

// ─── With its request ──────────────────────────────────────────────────────

async function seriesOf(gig) {
  if (!gig.series_id) return null;
  const { data, error } = await db.from('GigSeries').select('*').eq('id', gig.series_id).maybeSingle();
  if (error) throw unread('schedule', error);
  return data;
}
const standing = (gig) => (gig.direct_invite_counter && !gig.direct_invite_counter.taken_back ? gig.direct_invite_counter : null);
/** The schedule as a yes would start it now: with the change that stands. */
async function onTheTable(gig, series, change = standing(gig)) {
  if (!change || series.state !== 'proposed') return series;
  return { ...await rpc('gig_series_with', { p_series: series, p_change: change }), terms_version: series.terms_version + 1 };
}
const timesOf = (series, gig) => rpc('gig_series_times', { p_series: series, p_gig_id: gig.id });
/** What a request has of it: { repeat, plan (the change's), schedule_id }, all null for one that doesn't repeat. */
async function forRequest(gig, readerId, asking) {
  const series = await seriesOf(gig);
  if (!series) return { repeat: null, plan: null, schedule_id: null };
  const change = standing(gig);
  const fee = gig.direct_invite_details?.fee || null;
  const mine = asking && same(gig.preferred_helper_id, readerId) && series.state === 'proposed';
  const first = { start: gig.scheduled_start, minutes: Math.round(Number(gig.estimated_duration) * 60) };
  const repeat = await planOf(series, { fee, gigId: gig.id, first, times: mine ? await timesOf(series, gig) : null });
  if (!change) return { repeat, plan: null, schedule_id: series.state === 'proposed' ? null : series.id };
  if (series.state !== 'proposed') return { repeat, plan: repeat, schedule_id: series.id };
  return { repeat, plan: await planOf(await onTheTable(gig, series), { fee, gigId: gig.id, first: change }), schedule_id: null };
}
/** A helper's change to one that repeats, looked at before it is sent. Answers the numbers that their own calendar has no time for. */
async function suggestion(gig, { start, minutes, price, for: which }) {
  const series = await seriesOf(gig);
  const next = await onTheTable(gig, series, { start, minutes, price, for: which });
  const dates = await checked(next);
  if (which !== 'all' && !(Date.parse(start) + minutes * 60000 <= Date.parse(dates[1].starts_at))) throw fail('FIRST_ENDS');
  return (await timesOf(next, gig)).filter((one) => one.fits === 'busy').map((one) => one.n);
}
/** Whether a later date was taken since both said yes: then the first visit isn't booked either. */
async function taken(gig) {
  const series = await seriesOf(gig);
  if (!series || series.state !== 'proposed') return false;
  return (await timesOf(await onTheTable(gig, series), gig)).some((one) => one.fits === 'busy');
}

module.exports = { FLAG, isOn, offer, preview, agreed, forRequest, suggestion, taken, seriesOf, datesOf, toMinute, fail };
