'use strict';

/**
 * When a crew's open Crew Days take its time, for a booking page. Times and people only: no title,
 * no home, and no id of either is in the answer.
 *
 * A booking is written first and looks here afterwards, and takes itself back when a day stands there. A day that opens looks at the bookings
 * afterwards (./places.js). So whichever comes second gives way, without a lock.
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
 * [{ startMs, endMs, userIds }] of everything that touches fromMs up to, not including, toMs; each span whole and half-open too, the earliest
 * first. `userIds`: the team named on the day, or null when it takes the whole business. Throws when anything can't be read.
 */
async function crewDayBusyIntervals(businessId, fromMs, toMs) {
  if (!businessId || !Number.isFinite(fromMs) || !Number.isFinite(toMs)) throw new TypeError('crewDayBusyIntervals needs a business and two times');
  if (toMs <= fromMs) return [];
  // A local date is never more than one away from the UTC one.
  const date = (ms, days) => DateTime.fromMillis(ms, { zone: 'utc' }).plus({ days }).toISODate();
  const [first, last] = [date(fromMs, -1), date(toMs, 1)];
  try {
    const [days, visits] = await Promise.all([
      readAllRows((from, to) => supabaseAdmin.from('CrewDay').select('id, service_date, window_start, window_end, timezone, assigned_user_ids', { count: 'exact' })
        .eq('business_user_id', businessId).eq('kind', 'offer').in('status', ['open', 'in_progress'])
        .gte('service_date', first).lte('service_date', last).order('id').range(from, to)),
      readAllRows((from, to) => supabaseAdmin.from('CrewDayBooking')
        .select('id, service_date, window_start, window_end, day:crew_day_id!inner(service_date, window_start, window_end, timezone, assigned_user_ids, business_user_id)', { count: 'exact' })
        .eq('day.business_user_id', businessId).in('status', rules.ON_ROUTE)
        .gte('service_date', first).lte('service_date', last).order('id').range(from, to)),
    ]);
    const spans = new Map();
    const add = (row, day) => {
      const span = spanOf(row.service_date, row.window_start, row.window_end, day.timezone);
      if (span.startMs >= span.endMs || span.startMs >= toMs || span.endMs <= fromMs) return;
      const team = [...new Set((day.assigned_user_ids || []).map(String))].sort();
      const one = { ...span, userIds: team.length ? team : null };
      // Homes that moved to the same hours are one span.
      spans.set(JSON.stringify(one), one);
    };
    days.forEach((day) => add(day, day));
    visits.filter((visit) => !inside(visit, visit.day)).forEach((visit) => add(visit, visit.day));
    return [...spans.values()].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  } catch (err) {
    throw store.unavailable('busy', err);
  }
}

module.exports = { crewDayBusyIntervals };
