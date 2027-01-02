'use strict';

/**
 * When a crew's open Crew Days take its time, to show free times on a booking page (docs/product/crew-day/README.md). Times and people only:
 * no title, no home, and no id of either is in the answer.
 *
 * It decides nothing. When a booking and a day come at the same moment, the database decides under the lock they share: "crew_day_busy", with
 * the same rules as here.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const { readAllRows } = require('../businessMoney/shared');
const rules = require('./rules');
const store = require('./store');

/**
 * A date's window in its own timezone, as UTC milliseconds. The hour the clocks go through twice counts both times, the one they skip not at
 * all. "crew_day_busy" in the database says the same.
 */
function spanOf(date, start, end, timezone) {
  const at = [start, end].flatMap((time) => rules.localInstant(date, time, timezone)?.getPossibleOffsets().map((one) => one.toMillis()) || [NaN]);
  if (!at.every(Number.isFinite)) throw new Error('A window that is no time');
  return { startMs: Math.min(...at), endMs: Math.max(...at) };
}

/** A visit within its day's own hours takes no time beside it. Any other stands by itself, also when its day is over or called off. */
const inside = (visit, day) => visit.service_date === day.service_date && visit.window_start >= day.window_start && visit.window_end <= day.window_end;

/**
 * The same with the day each span is of, for the crew itself (./oneRoute.js): { startMs, endMs, userIds, day_id, title, date, window_start, window_end, moved }.
 * Never for a booking page. `moved`: a home of that day, at another date or time. With teams (./teams.js) also { team_id, equipment_ids, center }.
 */
async function spansOf(businessId, fromMs, toMs) {
  if (!businessId || !Number.isFinite(fromMs) || !Number.isFinite(toMs)) throw new TypeError('crewDayBusyIntervals needs a business and two times');
  if (toMs <= fromMs) return [];
  // A local date is never more than one away from the UTC one.
  const date = (ms, days) => DateTime.fromMillis(ms, { zone: 'utc' }).plus({ days }).toISODate();
  const [first, last] = [date(fromMs, -1), date(toMs, 1)];
  const more = require('./teams').on() ? ', team_id, equipment_ids, center_latitude, center_longitude' : '';
  try {
    const [days, visits] = await Promise.all([
      readAllRows((from, to) => supabaseAdmin.from('CrewDay').select(`id, title, service_date, window_start, window_end, timezone, assigned_user_ids${more}`, { count: 'exact' })
        .eq('business_user_id', businessId).eq('kind', 'offer').in('status', ['open', 'in_progress'])
        .gte('service_date', first).lte('service_date', last).order('id').range(from, to)),
      readAllRows((from, to) => supabaseAdmin.from('CrewDayBooking')
        .select(`id, service_date, window_start, window_end, day:crew_day_id!inner(id, title, service_date, window_start, window_end, timezone, assigned_user_ids, business_user_id${more})`, { count: 'exact' })
        .eq('day.business_user_id', businessId).in('status', rules.ON_ROUTE)
        .gte('service_date', first).lte('service_date', last).order('id').range(from, to)),
    ]);
    const spans = [];
    const add = (row, day) => {
      const span = spanOf(row.service_date, row.window_start, row.window_end, day.timezone);
      if (span.startMs >= span.endMs || span.startMs >= toMs || span.endMs <= fromMs) return;
      const team = [...new Set((day.assigned_user_ids || []).map(String))].sort();
      spans.push({ ...span, userIds: team.length ? team : null, day_id: day.id, title: day.title, date: row.service_date, window_start: row.window_start, window_end: row.window_end, moved: row !== day,
        ...(more ? { team_id: day.team_id, equipment_ids: day.equipment_ids, center: { latitude: Number(day.center_latitude), longitude: Number(day.center_longitude) } } : {}) });
    };
    days.forEach((day) => add(day, day));
    visits.filter((visit) => !inside(visit, visit.day)).forEach((visit) => add(visit, visit.day));
    return spans.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  } catch (err) {
    throw store.unavailable('busy', err);
  }
}

/**
 * [{ startMs, endMs, userIds }] of everything that touches fromMs up to, not including, toMs; each span whole and half-open too, the earliest
 * first. `userIds`: the team named on the day, or null when it takes the whole business. Throws when anything can't be read.
 */
async function crewDayBusyIntervals(businessId, fromMs, toMs) {
  if (!businessId || !Number.isFinite(fromMs) || !Number.isFinite(toMs)) throw new TypeError('crewDayBusyIntervals needs a business and two times');
  if (toMs <= fromMs) return [];
  // 20261231130330 includes the travel time actually held for each worker. Falling
  // back to spansOf on an older database could offer a time the worker already owes.
  try {
    const args = { p_business_id: businessId, p_from: new Date(fromMs).toISOString(), p_to: new Date(toMs).toISOString() };
    // An appointment or assignment can change between pages without changing
    // the count. Only a complete result from one statement can show free time.
    const { data, error } = await supabaseAdmin.rpc('crew_day_staff_snapshot', args);
    const record = (value, size) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === size;
    if (error || !record(data, 2) || !Array.isArray(data.rows) || data.rows.length !== data.count) throw new Error('Incomplete staff times');
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-][01]\d:[0-5]\d)$/;
    const instant = (value) => (typeof value === 'string' && timestamp.test(value) ? DateTime.fromISO(value).toMillis() : NaN);
    // Each pair of bounds is unique and in order.
    let previous;
    return data.rows.map((row) => {
      if (!record(row, 3)) throw new Error('Invalid staff time');
      const { user_ids: userIds } = row;
      const startMs = instant(row.starts_at);
      const endMs = instant(row.ends_at);
      if (!(startMs < endMs && startMs < toMs && endMs > fromMs)
        || (previous && (startMs < previous.startMs || (startMs === previous.startMs && endMs <= previous.endMs)))
        || (userIds !== null && (!Array.isArray(userIds) || !userIds.length || new Set(userIds).size !== userIds.length
          || !userIds.every((id) => typeof id === 'string' && uuid.test(id))))) throw new Error('Invalid staff time');
      previous = { startMs, endMs, userIds };
      return previous;
    });
  } catch (err) {
    throw store.unavailable('busy', err);
  }
}

const NO_FUNCTION = ['PGRST202', '42883'];
/** Whether the database can say it at all: asked for a business that is none. Throws when it doesn't answer. */
async function inDatabase() {
  const { error } = await supabaseAdmin.rpc('crew_day_staff_snapshot', { p_business_id: '00000000-0000-4000-8000-000000000000', p_from: new Date().toISOString(), p_to: new Date(Date.now() + 60000).toISOString() });
  if (error && !NO_FUNCTION.includes(error.code)) throw store.unavailable('busy', error);
  return !error;
}

module.exports = { inDatabase, crewDayBusyIntervals, spansOf, spanOf, inside };
