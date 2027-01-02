'use strict';

/**
 * How many visit days a week the pilot has, over all its crews (docs/product/crew-day/README.md), Monday to Sunday.
 *
 *   CREW_DAY_PILOT_DAYS_A_WEEK  the founder's number. Anything but 1 to 7: one
 *
 * Without the pilot's limits (./pilot.js) nothing here is asked or written down, and a day that was opened then takes no place when they hold again.
 *
 * A day takes the week it runs in, and the week of its rain date until it is over without rain. A home that moves by itself and a
 * free return visit are no visit day, and neither is a Saturday that Pantopus called off. Each place in a week is one record with an id of its own, so of two crews that open at the
 * same moment, on whatever servers, one gets it. A place whose day doesn't need it any more is given to the next who asks.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const pilot = require('./pilot');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const KIND = 'pilot_week';
const FIRST = 'The very first Crew Day of the pilot is on a Wednesday. Pick one.';
// A day that took its place and isn't open yet belongs to an opening under way, or to one that died.
const OPENING_MS = 2 * 60 * 1000;
// A day opens within 30 days, and its rain date comes soon after.
const WEEKS_SHOWN = 8;

const limit = () => pilot.setting.daysAWeek();
const weekOf = (date) => DateTime.fromISO(date).startOf('week').toISODate();
const weekText = (week) => `the week of ${rules.formatDay(week)}`;
/** The weeks a day would take: its own, and its rain date's when that is another. */
const weeksOf = (day) => [...new Set([weekOf(day.service_date), ...(day.pilot?.rain_date ? [weekOf(day.pilot.rain_date.date)] : [])])];

function idOf(week, place) {
  const h = crypto.createHash('sha256').update([KIND, week, place].join('|')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Whether `day` still needs its place in `week`. `rows`: its homes. */
function needs(day, week, rows, now = Date.now()) {
  const visited = rows.some((b) => (b.started_at || b.done_at) && weekOf(b.service_date) === week);
  if (visited) return true;
  if (!['open', 'in_progress', 'done'].includes(day.status)) return false;
  const rain = day.pilot?.rain_date;
  const rainOff = Boolean(rain) && pilot.calledOff(day, rain.date);
  // Called off, or moved by rain to a date that was called off: nothing runs in its own week any more, also while homes still pick another day.
  const off = pilot.calledOff(day) || (Boolean(day.proposed_dates) && rainOff);
  if (weekOf(day.service_date) === week) return !off;
  if (rainOff) return false;
  // The rain date's week: while it may still rain, or once homes are on their way there.
  if (rows.some((b) => rules.COMMITTED.includes(b.status) && weekOf(b.service_date) === week)) return true;
  if (day.proposed_dates) return rows.some((b) => b.status === 'new_dates');
  return !off && day.status !== 'done' && day.service_date >= rules.todayIn(day.timezone, new Date(now));
}

/** Who has each place of these weeks and still needs it: Map of week → { ids, taken: [{ id, crew_day_id, live }] }, for places that were ever taken. */
async function placesIn(weeks) {
  const out = new Map(weeks.map((week) => [week, { ids: Array.from({ length: limit() }, (_, i) => idOf(week, i + 1)), taken: [] }]));
  const weekById = new Map([...out].flatMap(([week, { ids }]) => ids.map((id) => [id, week])));
  const { data, error } = await store.inParts([...weekById.keys()], 100, (some) => supabaseAdmin.from('CrewDayEvent').select('id, crew_day_id, created_at').in('id', some));
  if (error) throw store.unavailable(KIND, error);
  if (!data.length) return out;
  const dayIds = [...new Set(data.map((e) => e.crew_day_id))];
  const [days, rows] = await Promise.all([store.daysById(dayIds), store.bookingsByDay(dayIds)]);
  for (const e of data) {
    const week = weekById.get(e.id);
    const day = days.get(String(e.crew_day_id));
    const opening = day && !['open', 'in_progress', 'done', 'cancelled'].includes(day.status) && Date.now() - Date.parse(e.created_at) < OPENING_MS;
    out.get(week).taken.push({ ...e, live: Boolean(day) && (opening || needs(day, week, rows.get(String(day.id)) || [])) });
  }
  return out;
}
const placesOf = async (week) => (await placesIn([week])).get(week);

const free = ({ ids, taken }, except) => taken.some((e) => String(e.crew_day_id) === String(except)) || taken.filter((e) => e.live).length < ids.length;
/** The weeks a form can't take any more, by their Monday and Sunday: [{ first, last, text }]. Never whose day it is. */
async function takenWeeks(except = null, today = rules.todayIn()) {
  if (pilot.setting.ended()) return [];
  const weeks = Array.from({ length: WEEKS_SHOWN }, (_, i) => DateTime.fromISO(today).startOf('week').plus({ weeks: i }).toISODate());
  const places = await placesIn(weeks);
  return weeks.filter((week) => !free(places.get(week), except)).map((week) => ({ first: week, last: DateTime.fromISO(week).plus({ days: 6 }).toISODate(), text: whyFull(week, false) }));
}
/** Whether another day could still run in this week. `except`: a day that wouldn't stand in its own way. */
async function isFree(week, except = null) {
  if (pilot.setting.ended()) return true;
  return free(await placesOf(week), except);
}
const full = (week, rain) => new CrewDayError(409, 'PILOT_WEEK', whyFull(week, rain), { field: rain ? 'rain_date' : 'service_date' });
const count = () => (limit() === 1 ? 'one Crew Day' : `${limit()} Crew Days`);
const whyFull = (week, rain) => (rain ? `The pilot has ${count()} a week, and ${weekText(week)}, where your rain date is, is taken. Pick a rain date in the same week as the day, or none.`
  : `The pilot has ${count()} a week, and ${weekText(week)} is taken. Pick another week.`);

async function takeOne(day, week) {
  for (let left = 4; left > 0; left -= 1) {
    /* eslint-disable no-await-in-loop -- again only when somebody was there first */
    const { ids, taken } = await placesOf(week);
    if (taken.some((e) => String(e.crew_day_id) === String(day.id))) return null;
    const over = taken.find((e) => !e.live);
    if (over) {
      const { error } = await supabaseAdmin.from('CrewDayEvent').delete().eq('id', over.id).eq('crew_day_id', over.crew_day_id).eq('created_at', over.created_at);
      if (error) throw store.unavailable(KIND, error);
    }
    const place = over?.id || ids.find((id) => !taken.some((e) => e.id === id));
    if (!place) return false;
    const { data, error } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id: place, crew_day_id: day.id, actor_role: 'system', kind: KIND, visible_to: 'operator', data: { week } }], { onConflict: 'id', ignoreDuplicates: true }).select('id');
    if (error) throw store.unavailable(KIND, error);
    if (data.length) return place;
    /* eslint-enable no-await-in-loop */
  }
  return false;
}

/** Places for every week this day needs, or a refusal and none. Answers what gives them back when the day doesn't open after all. */
async function take(day) {
  if (pilot.setting.ended()) return async () => {};
  const mine = [];
  const giveBack = async () => { if (mine.length) await supabaseAdmin.from('CrewDayEvent').delete().in('id', mine).eq('crew_day_id', day.id); };
  try {
    for (const week of weeksOf(day)) {
      const got = await takeOne(day, week); // eslint-disable-line no-await-in-loop -- two at most
      if (got === false) throw full(week, week !== weekOf(day.service_date));
      if (got) mine.push(got);
    }
  } catch (err) {
    await giveBack();
    throw err;
  }
  return giveBack;
}

/** Before homes are offered a rain date whose week the day had given away, since its Saturday was called off. */
async function takeForRain(day) {
  if (pilot.setting.ended() || day.pilot?.no_limits) return;
  const { rain_date: rain } = day.pilot || {};
  if (rain && pilot.calledOff(day) && await takeOne(day, weekOf(rain.date)) === false) throw full(weekOf(rain.date), true);
}

/**
 * The pilot's very first day is on a Wednesday. Answers why this date can't be it, or null. Only a day on this date or before it counts as the first: once a Wednesday is open, an earlier
 * Thursday would still be the pilot's first visit. Asked when a date is picked and when a day opens, never of one that is open already.
 */
async function whyNotFirst(date, except = null) {
  if (pilot.setting.ended() || !pilot.RULES.first_weekday || DateTime.fromISO(date).weekday === pilot.RULES.first_weekday) return null;
  let query = supabaseAdmin.from('CrewDay').select('id').eq('kind', 'offer').eq('pilot->>payout_rules', '1').is('pilot->>no_limits', null).in('status', ['open', 'in_progress', 'done']).lte('service_date', date).limit(1);
  if (except) query = query.neq('id', except);
  const { data, error } = await query;
  if (error) throw store.unavailable('pilot_first', error);
  return data.length ? null : FIRST;
}

/**
 * The same for another date that a home or its crew picks or proposes for one visit of `day`: refused where that would be the pilot's first visit and no Wednesday. Its own day counts as an
 * earlier one only for another home whose work is done, or who stays on a Wednesday or on the day's rain date: not for one that left the Wednesday itself, nor for one that is picking a new date.
 * Not asked when rain moves a day, nor where Pantopus called this visit's date off: those homes need a way on.
 */
async function mayMoveTo(day, booking, date, field) {
  if (!pilot.binds(day) || day.pilot.no_limits || pilot.calledOff(day, booking.service_date) || !await whyNotFirst(date, day.id)) return;
  const homes = (await store.bookingsByDay([day.id])).get(String(day.id)) || [];
  const stays = (b) => (b.status !== 'new_dates' || b.proposal?.reason === 'rain') && (DateTime.fromISO(b.service_date).weekday === pilot.RULES.first_weekday || b.service_date === day.pilot.rain_date?.date);
  if (homes.some((b) => String(b.id) !== String(booking.id) && rules.COMMITTED.includes(b.status) && b.service_date <= date && (rules.workDone(b) || stays(b)))) return;
  throw new CrewDayError(409, 'PILOT_FIRST', FIRST, { field });
}

/**
 * For a date somebody picks: { ok, from, to, hours_text, why, note }. `day`: the day it is for, if there is one. `rainFor`: the day's own date,
 * when this is to be its rain date. Before saving, use the crew's calendar zone for the duty cutoff.
 */
async function forDate(date, { day = null, rainFor = null, zone = rules.DEFAULT_TIMEZONE } = {}) {
  const hours = { from: pilot.limitsOf(day).from, to: pilot.lastHour(date, day), hours_text: pilot.hoursText(date, day) };
  const week = weekOf(date);
  const first = pilot.isDay(date, day) && !rainFor ? await whyNotFirst(date, day?.id) : null;
  const why = !pilot.isDay(date, day) ? pilot.whenText(date, day)
    : first || (!(rainFor && weekOf(rainFor) === week) && !await isFree(week, day?.id) ? whyFull(week, Boolean(rainFor))
      : null);
  // That somebody has to be on duty stands beside the field and keeps nobody from picking the date: it is asked for when the day is
  // opened, or when it rains.
  return { ok: !why, ...hours, why, note: !why && pilot.needsDuty(date, day) && !(rainFor ? pilot.mayMoveTo(day ?? { timezone: zone }, date) : pilot.dutyStands(day, date)) ? pilot.dutyText(rainFor ? 'rain' : day?.pilot?.duty?.[date] ? 'looking' : 'day', date) : null };
}

module.exports = { weekOf, isFree, takenWeeks, take, takeForRain, whyNotFirst, mayMoveTo, forDate };
