'use strict';

/**
 * The clock of something that repeats (docs/product/deal-agent/10-learning-contract.md, section 8): its periods, by the calendar where its owner
 * lives, and its quiet hours. Pure. A period starts at midnight, whatever the clocks do that week, so a day is never counted twice.
 */

const words = require('../words');

const EVERY = { week: { unit: { weeks: 1 }, title: 'Every week', one: 'this week', its: 'this week’s', noun: 'week' }, two_weeks: { unit: { weeks: 2 }, title: 'Every two weeks', one: 'these two weeks', its: 'the one of these two weeks', noun: 'two weeks' }, month: { unit: { months: 1 }, title: 'Every month', one: 'this month', its: 'this month’s', noun: 'month' } };
const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const times = (unit, n) => Object.fromEntries(Object.entries(unit).map(([key, value]) => [key, value * n]));

/** The period that `now` falls in: { n, from, to } as local times; the first one for a moment before it. */
function periodAt({ every, starts, zone }, now) {
  const { unit } = EVERY[every];
  const first = words.at(starts, zone).startOf('day');
  let n = 0;
  // Always counted from the first day: a month that begins on the 31st then doesn't drift.
  while (first.plus(times(unit, n + 1)).toMillis() <= now) n += 1;
  return { n, from: first.plus(times(unit, n)), to: first.plus(times(unit, n + 1)) };
}

/** When the quiet hours that `now` lies in are over, in ms, or null outside them. Across midnight too. */
function quietUntil(quiet, zone, now) {
  if (!quiet) return null;
  const at = words.at(now, zone);
  const on = (day, time) => { const [hour, minute] = time.split(':').map(Number); return day.set({ hour, minute, second: 0, millisecond: 0 }); };
  const [from, to] = [on(at, quiet.from), on(at, quiet.to)];
  if (quiet.from < quiet.to) return at >= from && at < to ? to.toMillis() : null;
  if (at >= from) return on(at.plus({ days: 1 }), quiet.to).toMillis();
  return at < to ? to.toMillis() : null;
}
/** The same for a deal that a repeating one started; null for every other. */
const quietFor = (config, now) => quietUntil(config.quiet || null, config.zone, now);

module.exports = { EVERY, HHMM, periodAt, quietUntil, quietFor };
