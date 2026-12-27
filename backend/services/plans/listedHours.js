'use strict';

/**
 * A public place's listed hours on a given date (its OpenStreetMap `opening_hours`, read by placeHours.js), with the one
 * thing the tag can't be trusted with: holidays. A listing that says "Mo-Su 11:00-21:00", or even "PH off", would read
 * "Open until 9 PM" on Christmas Day, so on the days most places change their hours nothing is known from a listing.
 *
 * Used by Finding things (services/ideas). The Plans place picker may use the same functions.
 */

const { DateTime } = require('luxon');
const { openSpans, clock } = require('./placeHours');

const DAY_MINUTES = 1440;

/** The date's nth weekday (1 = Monday), or its last (n = -1), as a day of the month. */
function nthWeekday(year, month, weekday, n) {
  if (n > 0) {
    const first = DateTime.utc(year, month, 1);
    return 1 + ((weekday - first.weekday + 7) % 7) + (n - 1) * 7;
  }
  const last = DateTime.utc(year, month, 1).endOf('month');
  return last.day - ((last.weekday - weekday + 7) % 7);
}

/** Easter Sunday as [month, day] (the anonymous Gregorian method). */
function easter(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const at = h + l - 7 * m + 114;
  return [Math.floor(at / 31), (at % 31) + 1];
}

/**
 * The holiday a date is, or null: { name, everyone }. `everyone`: a day shops, cafés and restaurants change their hours
 * too. The others, and a federal holiday's day off when it falls on a weekend, close libraries and offices.
 * @param {{ year: number, month: number, day: number, weekday: number }} date  A luxon DateTime, in the place's time zone.
 */
function holidayOn(date) {
  const { year, month, day, weekday } = date;
  const is = (m, d) => month === m && day === d;
  const nth = (m, wd, n) => month === m && day === nthWeekday(year, m, wd, n);
  if (is(1, 1)) return { name: "New Year's Day", everyone: true };
  if (is(...easter(year))) return { name: 'Easter', everyone: true };
  if (nth(5, 1, -1)) return { name: 'Memorial Day', everyone: true };
  if (is(7, 4)) return { name: 'July 4', everyone: true };
  if (nth(9, 1, 1)) return { name: 'Labor Day', everyone: true };
  if (nth(11, 4, 4)) return { name: 'Thanksgiving', everyone: true };
  if (is(12, 24)) return { name: 'Christmas Eve', everyone: true };
  if (is(12, 25)) return { name: 'Christmas Day', everyone: true };
  if (is(12, 31)) return { name: "New Year's Eve", everyone: true };
  if (nth(1, 1, 3)) return { name: 'Martin Luther King Jr. Day', everyone: false };
  if (nth(2, 1, 3)) return { name: "Presidents' Day", everyone: false };
  if (is(6, 19)) return { name: 'Juneteenth', everyone: false };
  if (nth(10, 1, 2)) return { name: 'Columbus Day', everyone: false };
  if (is(11, 11)) return { name: 'Veterans Day', everyone: false };
  // The day off for one that falls on a Saturday (the Friday before) or a Sunday (the Monday after).
  if (weekday === 5 || weekday === 1) {
    const other = DateTime.utc(year, month, day).plus({ days: weekday === 5 ? 1 : -1 });
    const fixed = { '1-1': "New Year's Day", '6-19': 'Juneteenth', '7-4': 'July 4', '11-11': 'Veterans Day', '12-25': 'Christmas Day' };
    const name = fixed[`${other.month}-${other.day}`];
    if (name) return { name: `the day off for ${name}`, everyone: false };
  }
  return null;
}

/**
 * What a listing says about a moment, or null when it says nothing that can be read.
 *
 * @param {string|null} spec  The place's opening_hours.
 * @param {object} p
 * @param {Date|string|number} p.at
 * @param {string} p.timezone  The place's own.
 * @param {number} p.latitude
 * @param {number} p.longitude
 * @param {boolean} [p.closesOnFederalHolidays]  A library: every federal holiday counts.
 * @returns {{ holiday: object|null, open: boolean|null, until: DateTime|null, untilText: string|null, opensAt: DateTime|null, opensText: string|null }|null}
 *   `open` null: a holiday, so nobody knows. `until`: when it closes (null while open: around the clock).
 *   `opensAt`: when it opens next, within the next day.
 */
function listedHours(spec, { at, timezone, latitude, longitude, closesOnFederalHolidays = false }) {
  if (!spec) return null;
  const now = DateTime.fromJSDate(new Date(at), { zone: timezone });
  if (!now.isValid) return null;
  const midnight = now.startOf('day');
  // Sunrise and sunset come as minutes gone by since midnight, which on the two days the clocks change aren't the clock's.
  if (/sunrise|sunset|dawn|dusk/.test(spec) && midnight.offset !== now.endOf('day').offset) return null;
  const spans = openSpans(spec, midnight, { latitude: Number(latitude), longitude: Number(longitude) });
  if (!spans) return null;
  const counts = (date) => { const holiday = holidayOn(date); return holiday && (holiday.everyone || closesOnFederalHolidays) ? holiday : null; };
  const nothing = { holiday: null, open: null, until: null, untilText: null, opensAt: null, opensText: null };
  const holiday = counts(now);
  if (holiday) return { ...nothing, holiday };
  // By the clock on the wall, so 9:00 stays 9:00 on the day the clocks change.
  const onTheClock = (minutes) => midnight.plus({ days: Math.floor(minutes / DAY_MINUTES) })
    .set({ hour: Math.floor((((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES) / 60), minute: ((minutes % 60) + 60) % 60 });
  const m = now.hour * 60 + now.minute;
  // "16:00+" says when it opens and not when it closes: for half a day after that nothing is known.
  if (spans.some((span) => span.to == null && span.from <= m && span.from > m - DAY_MINUTES / 2)) return nothing;
  const covering = spans.find((span) => span.to != null && span.from <= m && span.to > m);
  if (covering) {
    // Still open from last night (not: always open): if that was a holiday, those are the holiday's hours, and unknown.
    if (covering.from < 0 && covering.to - covering.from < DAY_MINUTES && counts(midnight.minus({ days: 1 }))) return nothing;
    if (covering.to >= m + DAY_MINUTES) return { ...nothing, open: true, untilText: 'Open 24 hours' };
    return { ...nothing, open: true, until: onTheClock(covering.to), untilText: `Open until ${clock(covering.to)}` };
  }
  const next = spans.find((span) => span.from > m && span.from <= m + DAY_MINUTES);
  const opensAt = next ? onTheClock(next.from) : null;
  // The day it opens may be a holiday itself.
  if (!opensAt || counts(opensAt)) return { ...nothing, open: false };
  return { ...nothing, open: false, opensAt, opensText: `opens ${opensAt.hasSame(now, 'day') ? '' : 'tomorrow '}at ${clock(next.from)}` };
}

module.exports = { listedHours, holidayOn };
