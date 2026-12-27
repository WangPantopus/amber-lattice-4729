'use strict';

/** The periods of a person's own pages, in their own time zone: a month starts at their midnight, not at Greenwich's. */

const { DateTime } = require('luxon');
const { FALLBACK_TIME_ZONE, personTimeZone } = require('../mailDelivery');

const PERIODS = [
  { key: 'month', label: 'Month' },
  { key: 'last', label: 'Last' },
  { key: '90', label: '90 days' },
  { key: 'year', label: 'Year' },
  { key: 'all', label: 'All' },
];
const KEYS = PERIODS.map((p) => p.key);

/** Their zone, as their mail and their morning notice use it. One that can't be read is the fallback, never an error. */
async function zoneOf(userId) {
  try {
    return (await personTimeZone(userId)) || FALLBACK_TIME_ZONE;
  } catch (_) {
    return FALLBACK_TIME_ZONE;
  }
}

/**
 * { key, from, to, title, empty } of a period: `from` (null: since the beginning) to `to` (not included) as times, the
 * heading ("December so far") and what a period with nothing in it says.
 */
function periodOf(key, zone, now = new Date()) {
  const at = DateTime.fromJSDate(now, { zone }).setLocale('en-US');
  const month = at.startOf('month');
  const before = month.minus({ months: 1 });
  const span = {
    month: { from: month, to: month.plus({ months: 1 }), title: `${at.toFormat('LLLL')} so far`, empty: 'Nothing yet this month.' },
    last: { from: before, to: month, title: before.toFormat(before.year === at.year ? 'LLLL' : 'LLLL yyyy'), empty: `Nothing in ${before.toFormat('LLLL')}.` },
    // Ninety of their days, today included.
    90: { from: at.startOf('day').minus({ days: 89 }), to: at.startOf('day').plus({ days: 1 }), title: 'Last 90 days', empty: 'Nothing in the last 90 days.' },
    year: { from: at.startOf('year'), to: at.startOf('year').plus({ years: 1 }), title: `${at.toFormat('yyyy')} so far`, empty: 'Nothing yet this year.' },
    all: { from: null, to: at.startOf('day').plus({ days: 1 }), title: 'All time', empty: 'Nothing yet.' },
  }[key];
  if (!span) return null;
  return { key: String(key), title: span.title, empty: span.empty, from: span.from ? span.from.toUTC().toISO() : null, to: span.to.toUTC().toISO() };
}

/** One calendar month where the person is: { from, to } as times. */
function monthOf(year, month, zone) {
  const start = DateTime.fromObject({ year, month, day: 1 }, { zone });
  return { from: start.toUTC().toISO(), to: start.plus({ months: 1 }).toUTC().toISO() };
}

/** One calendar year where the person is: { from, to } as times. */
function yearOf(year, zone) {
  const start = DateTime.fromObject({ year, month: 1, day: 1 }, { zone });
  return { from: start.toUTC().toISO(), to: start.plus({ years: 1 }).toUTC().toISO() };
}

const tabsOf = (selected) => PERIODS.map((p) => ({ ...p, selected: p.key === selected, path: `money?period=${p.key}` }));

/** "Dec 20", with the year when it isn't this one's. */
function dayText(at, zone, now = new Date()) {
  const day = DateTime.fromJSDate(new Date(at), { zone }).setLocale('en-US');
  return day.toFormat(day.year === DateTime.fromJSDate(now, { zone }).year ? 'LLL d' : 'LLL d, yyyy');
}

/** When something ends: "6:00 PM" today, else the day. */
function untilText(at, zone, now = new Date()) {
  const end = DateTime.fromJSDate(new Date(at), { zone }).setLocale('en-US');
  return end.hasSame(DateTime.fromJSDate(now, { zone }), 'day') ? end.toFormat('h:mm a') : dayText(at, zone, now);
}

/** When money is ready, as a person would say it: "now", "today", "Tuesday", "Jan 9". */
function readyText(at, zone, now = new Date()) {
  const day = DateTime.fromJSDate(new Date(at), { zone }).setLocale('en-US');
  const today = DateTime.fromJSDate(now, { zone }).startOf('day');
  const days = Math.round(day.startOf('day').diff(today, 'days').days);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  return days < 7 ? day.toFormat('cccc') : day.toFormat('LLL d');
}

/** Whole days between two times, by their calendar: 0 the same day. */
function daysBetween(from, to, zone) {
  const a = DateTime.fromJSDate(new Date(from), { zone }).startOf('day');
  const b = DateTime.fromJSDate(new Date(to), { zone }).startOf('day');
  return Math.max(0, Math.round(b.diff(a, 'days').days));
}

module.exports = { PERIODS, KEYS, zoneOf, periodOf, monthOf, yearOf, tabsOf, dayText, untilText, readyText, daysBetween };
