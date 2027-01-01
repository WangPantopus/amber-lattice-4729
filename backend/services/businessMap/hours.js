'use strict';

// Open now and today's line for a listing's weekly hours ([{ day_of_week 0-6 (0 = Sunday), open_time 'HH:MM',
// close_time 'HH:MM' }], the catalog's and osmHours' shape), in the listing's own time zone. A close time at or before
// the open time runs past midnight; '23:59' to the next day's '00:00' reads as open through midnight. No hours: null,
// never a guess.

const { timezoneFromCoordinates } = require('../../utils/timezone');
const { encodeGeohash } = require('../../utils/geohash');

// Time zones by 5-letter map cell (about 5 km): a zone lookup costs far more than a cell, and a cell rarely straddles
// a zone line.
const zones = new Map();
const ZONES_MAX = 20000;

function zoneAt(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const cell = encodeGeohash(lat, lng, 5);
  let zone = zones.get(cell);
  if (zone === undefined) {
    zone = timezoneFromCoordinates(lat, lng, null);
    if (zones.size >= ZONES_MAX) zones.delete(zones.keys().next().value);
    zones.set(cell, zone);
  }
  return zone;
}

const minutesOf = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const WEEKDAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Cache Intl.DateTimeFormat per IANA timezone (~400 max worldwide) so scanning thousands of map rows never allocates
// a new formatter per row.
const formatters = new Map();
const FORMATTERS_MAX = 500;
function formatterFor(zone) {
  let fmt = formatters.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    if (formatters.size >= FORMATTERS_MAX) formatters.delete(formatters.keys().next().value);
    formatters.set(zone, fmt);
  }
  return fmt;
}

// The time in each zone for the minute last asked about: a map asks it of thousands of rows at once.
let clock = { minute: null, zones: new Map() };

/** The day of the week (0 = Sunday) and minutes past midnight at `now` in `zone`. */
function localNow(zone, now = new Date()) {
  const minute = Math.floor(now.getTime() / 60000);
  if (clock.minute !== minute) clock = { minute, zones: new Map() };
  const known = clock.zones.get(zone);
  if (known) return known;
  const parts = Object.fromEntries(formatterFor(zone).formatToParts(now).map((p) => [p.type, p.value]));
  const local = { day: WEEKDAY[parts.weekday], minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
  clock.zones.set(zone, local);
  return local;
}

/** Spans as minutes from the start of the week (Sunday 00:00), an overnight span carried into the next day. */
function weekSpans(hours) {
  const spans = [];
  for (const h of hours || []) {
    const day = Number(h.day_of_week);
    const open = minutesOf(h.open_time);
    let close = minutesOf(h.close_time);
    if (!(day >= 0 && day <= 6) || open == null || close == null || h.is_closed) continue;
    if (close === 1439) close = 1440; // '23:59' is the end of the day
    if (close <= open) close += 1440; // past midnight
    spans.push({ from: day * 1440 + open, to: day * 1440 + close });
  }
  return spans;
}

const WEEK = 7 * 1440;

/** Split week-wrapping spans into [0, WEEK] and merge overlapping/touching intervals. */
function mergeSpans(spans) {
  const pieces = [];
  for (const s of spans) {
    if (s.to > WEEK) {
      pieces.push([s.from, WEEK], [0, Math.min(WEEK, s.to - WEEK)]);
    } else {
      pieces.push([s.from, s.to]);
    }
  }
  pieces.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [from, to] of pieces) {
    if (to <= from) continue;
    const last = merged[merged.length - 1];
    if (!last || from > last[1]) {
      merged.push([from, to]);
    } else if (to > last[1]) {
      last[1] = to;
    }
  }
  return merged;
}

function clockWords(minutes) {
  const m = ((minutes % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const min = m % 60;
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}${min ? `:${String(min).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * @returns {{ open_now: boolean|null, open_line: string|null }} for weekly `hours` at a point; nulls without hours.
 */
function openState(hours, lat, lng, now = new Date()) {
  const spans = weekSpans(hours);
  if (!spans.length) return { open_now: null, open_line: null };
  const zone = zoneAt(lat, lng);
  if (!zone) return { open_now: null, open_line: null };
  const { day, minutes } = localNow(zone, now);
  const t = day * 1440 + minutes;
  const merged = mergeSpans(spans);
  // Whole days merged without double-counting overlapping entries: is it truly open around the clock?
  const covered = merged.reduce((sum, [from, to]) => sum + (to - from), 0);
  if (covered >= WEEK) return { open_now: true, open_line: 'Open 24 hours' };
  const current = merged.find(([from, to]) => t >= from && t < to);
  if (current) {
    let end = current[1];
    // Wrap seamlessly across Saturday midnight into Sunday morning when touching at 0 / WEEK.
    if (end === WEEK && merged[0]?.[0] === 0) end = WEEK + merged[0][1];
    if (end - t >= 1440) return { open_now: true, open_line: 'Open 24 hours' };
    return { open_now: true, open_line: `Open · closes ${clockWords(end)}` };
  }
  // When it opens next, within the week.
  let next = null;
  for (const [sFrom] of merged) {
    const from = sFrom > t ? sFrom : sFrom + WEEK;
    if (next == null || from < next) next = from;
  }
  if (next == null) return { open_now: false, open_line: 'Closed' };
  const nextDay = Math.floor((next % WEEK) / 1440);
  const sameDay = next - t < 1440 && nextDay === day;
  return {
    open_now: false,
    open_line: sameDay ? `Closed · opens ${clockWords(next)}` : `Closed · opens ${DAY_NAMES[nextDay]} ${clockWords(next)}`,
  };
}

module.exports = { openState, zoneAt };
