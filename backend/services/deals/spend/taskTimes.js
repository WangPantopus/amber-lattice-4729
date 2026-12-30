'use strict';

/**
 * When a helper can be booked by itself (docs/product/deal-agent/21-hiring-hold-contract.md, sections 5.1, 9.1 and 10). The database asks the same at each booking
 * (reserve_task_hold); here it is worked out for what is said beforehand. Pure.
 */

const { DateTime } = require('luxon');
const { HOUR, lengthOf } = require('./cards');

// Never less than two hours before the work begins, as for a helper's automatic yes.
const LEAD_MS = 2 * HOUR;
// The work is over this long before the bank ends the hold: silence needs a day of it, and the helper is paid from it.
const AFTER_WORK_MS = 48 * HOUR;
const FREE_MS = 30 * 60 * 1000;

/** The hours in which a task's work can lie, before a helper has named theirs: { from, lastStart, end }, in milliseconds. */
function workOf(gig) {
  const from = Date.parse(gig.time_window_start || gig.scheduled_start || '');
  const length = Math.min(Number(gig.estimated_duration) > 0 ? Number(gig.estimated_duration) : 1, 240) * HOUR;
  const to = Date.parse(gig.time_window_end || '');
  return to > from ? { from, lastStart: Math.max(from, to - length), end: Math.max(to, from + length) } : { from, lastStart: from, end: from + length };
}
/** The last moment at which somebody can be booked for it. */
function lastFor(gig) {
  const { lastStart } = workOf(gig);
  const deadline = Date.parse(gig.deadline || '');
  return Math.min(lastStart - LEAD_MS, Number.isFinite(deadline) ? deadline : Infinity);
}
/** From when the bank keeps a hold on this card until long enough after work that is over then. */
const cardFrom = (brand, end) => end + AFTER_WORK_MS - lengthOf(brand);

// ─── Their hours, for what is said and planned. The database decides (item_hold_window). ─────
const DAY = 24 * 60;
const MINUTE = 60 * 1000;
const minutesOf = (text) => {
  if (!/^([01]\d|2[0-3]):(00|15|30|45)$/.test(text)) return NaN;
  return Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
};
/** A window can span two adjacent ranges or a clock change. Walk real minutes and read each by the person's clock, as hold_hours_fit does. */
function fits(hours, zone, ms) {
  if (!zone || !Number.isFinite(ms)) return false;
  const ranges = {};
  for (const key of ['week', 'weekend']) {
    const range = hours?.[key];
    if (!range || typeof range !== 'object') return false;
    if ('any' in range) {
      if (range.any !== true || Object.keys(range).length !== 1) return false;
      ranges[key] = { any: true };
    } else {
      const from = minutesOf(range.from);
      const to = minutesOf(range.to);
      if (!Number.isFinite(from + to) || from === to) return false;
      ranges[key] = { from, to };
    }
  }
  const on = (weekday) => ranges[weekday >= 6 ? 'weekend' : 'week'];
  for (let cursor = ms; cursor < ms + FREE_MS; cursor = (Math.floor(cursor / MINUTE) + 1) * MINUTE) {
    const at = DateTime.fromMillis(cursor, { zone });
    if (!at.isValid) return false;
    const minute = at.hour * 60 + at.minute;
    const today = on(at.weekday);
    if (today.any || (minute >= today.from && (today.to < today.from || minute < today.to))) continue;
    const yesterday = on(at.weekday === 1 ? 7 : at.weekday - 1);
    if (yesterday.any || yesterday.to >= yesterday.from || minute >= yesterday.to) return false;
  }
  return true;
}
const STEP = 15 * 60 * 1000;
const WEEK_STEPS = (8 * DAY) / 15;
/** This moment when it fits, else the next quarter of an hour that does, or null within a week. */
function nextFit(hours, zone, ms) {
  if (fits(hours, zone, ms)) return ms;
  for (let i = 1, at = Math.ceil(ms / STEP) * STEP; i <= WEEK_STEPS; i += 1, at += STEP) if (at > ms && fits(hours, zone, at)) return at;
  return null;
}
/** The last moment up to this one that fits, or null within a day. */
function lastFit(hours, zone, ms) {
  if (fits(hours, zone, ms)) return ms;
  for (let i = 1, at = Math.floor(ms / STEP) * STEP; i <= DAY / 15; i += 1, at -= STEP) if (fits(hours, zone, at)) return at;
  return null;
}
// A bid that runs out is booked this long before: the round comes every two minutes, and the two hours of a reservation have to fit when it has to be asked after all.
const BEFORE_IT_ENDS = 2 * HOUR + 15 * 60 * 1000;
// The bank takes a moment, and so does the round.
const MOMENT = 4 * 60 * 1000;
/**
 * When somebody is booked by itself: at the end of the comparing, or a little before the best offer runs out; never outside their hours, and never before the bank can hold the card until two days after
 * the work. Answers { at, for: 'until' | 'hours' | 'card' } (what it waits for), or { at, late: true } (too late for the work then), or { at, expires: true } (the offer runs out first).
 * `work`: { start, end } of the offer, or of the task while there is none.
 */
function planFor({ until, hours, zone, brand, work, expiresAt = null, now }) {
  const card = cardFrom(brand, work.end);
  const base = Math.max(until, card);
  const planned = nextFit(hours, zone, base);
  const why = planned === null || planned > base ? 'hours' : card > until ? 'card' : 'until';
  const at = planned === null ? Infinity : planned;
  if (expiresAt && expiresAt < at + BEFORE_IT_ENDS) {
    const early = lastFit(hours, zone, expiresAt - BEFORE_IT_ENDS);
    if (early !== null && early >= card && early <= at) return { at: early, for: 'until' };
    if (at + MOMENT > expiresAt && at + MOMENT <= work.start - LEAD_MS) return { at, for: why, expires: true };
  }
  // Said when it would have been its turn: at the end they named, or now.
  if (at + MOMENT > work.start - LEAD_MS) return { at, for: why, late: true, askFrom: Math.max(until, now) };
  return { at, for: why };
}

module.exports = { HOUR, LEAD_MS, AFTER_WORK_MS, FREE_MS, workOf, lastFor, cardFrom, fits, nextFit, lastFit, planFor };
