'use strict';

/**
 * Pickup windows (contract addendum 2C.2, 2C.9): the owner sets weekly windows once ("Saturdays 9 to 5"); a person
 * making an offer picks one of the real times those give over the next few days. Times are the home's own time zone.
 */

const { DateTime } = require('luxon');
const { LIMITS } = require('./policy');

const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MIN_WINDOW_MINUTES = 30;
// A window that is nearly over is not offered.
const MIN_LEFT_MINUTES = 60;
const MAX_WINDOWS = 14;

const minutesOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The owner's weekly windows, cleaned: [{ weekday 1..7 (Monday..Sunday), start_local, end_local }], or null when one is wrong. */
function cleanWindows(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_WINDOWS) return null;
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    const weekday = Number(raw?.weekday);
    const start = String(raw?.start_local || '');
    const end = String(raw?.end_local || '');
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7 || !HHMM.test(start) || !HHMM.test(end)) return null;
    if (minutesOf(end) - minutesOf(start) < MIN_WINDOW_MINUTES) return null;
    const key = `${weekday}|${start}|${end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ weekday, start_local: start, end_local: end });
  }
  return out.sort((a, b) => a.weekday - b.weekday || a.start_local.localeCompare(b.start_local));
}

const clock = (at) => (at.minute === 0 ? at.toFormat('h') : at.toFormat('h:mm'));

/** "Sat Dec 26, 9 AM to 5 PM"; "Sat Dec 26, 9 to 11 AM" when both are the same half of the day. */
function labelFor(start, end) {
  const sameHalf = start.toFormat('a') === end.toFormat('a');
  const from = sameHalf ? clock(start) : `${clock(start)} ${start.toFormat('a')}`;
  const to = `${clock(end)} ${end.toFormat('a')}`;
  const day = start.toFormat('ccc LLL d');
  return start.hasSame(end, 'day') ? `${day}, ${from} to ${to}` : `${day}, ${from} to ${end.toFormat('ccc LLL d')}, ${to}`;
}

/**
 * The real times the weekly windows give from now on: [{ start_at, end_at, label }], soonest first.
 * @param {Array} windows  cleaned weekly windows
 * @param {string} zone    the home's IANA time zone
 * @param {{ now?: number, days?: number }} [opts]  days: how far ahead a pickup may start
 */
function slotsFor(windows, zone, { now = Date.now(), days = LIMITS.pickup_within_days } = {}) {
  const today = DateTime.fromMillis(now, { zone }).startOf('day');
  if (!today.isValid || !Array.isArray(windows)) return [];
  const lastStart = now + days * 24 * 60 * 60 * 1000;
  const slots = [];
  for (let offset = 0; offset <= days; offset += 1) {
    const day = today.plus({ days: offset });
    for (const window of windows) {
      if (window.weekday !== day.weekday) continue;
      const start = day.set({ hour: Number(window.start_local.slice(0, 2)), minute: Number(window.start_local.slice(3, 5)) });
      const end = day.set({ hour: Number(window.end_local.slice(0, 2)), minute: Number(window.end_local.slice(3, 5)) });
      if (end.toMillis() - now < MIN_LEFT_MINUTES * 60 * 1000 || start.toMillis() > lastStart) continue;
      slots.push({ start_at: start.toUTC().toISO(), end_at: end.toUTC().toISO(), label: labelFor(start, end) });
    }
  }
  return slots.sort((a, b) => a.start_at.localeCompare(b.start_at));
}

/** The offered slot a window names (by its two times), or null: a person can only ask for a time the owner set. */
function findSlot(slots, window) {
  const start = Date.parse(window?.start_at);
  const end = Date.parse(window?.end_at);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return slots.find((slot) => Date.parse(slot.start_at) === start && Date.parse(slot.end_at) === end) || null;
}

/**
 * A rental or loan: picked up in the slot, back by the slot's own closing time `days` later (the same clock time,
 * whatever daylight saving does in between). → { start_at, end_at, label, pickup_end_at }
 */
function outAndBack(slot, days, zone) {
  const start = DateTime.fromISO(slot.start_at, { zone });
  const pickupEnd = DateTime.fromISO(slot.end_at, { zone });
  const due = pickupEnd.plus({ days });
  return {
    start_at: slot.start_at,
    end_at: due.toUTC().toISO(),
    label: `${start.toFormat('ccc LLL d')} to ${due.toFormat('ccc LLL d')}, back by ${clock(due)} ${due.toFormat('a')}`,
    pickup_end_at: slot.end_at,
  };
}

module.exports = { cleanWindows, slotsFor, findSlot, outAndBack, labelFor, HHMM };
