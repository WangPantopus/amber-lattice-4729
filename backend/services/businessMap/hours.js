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

/** The day of the week (0 = Sunday) and minutes past midnight at `now` in `zone`. */
function localNow(zone, now = new Date()) {
  const parts = Object.fromEntries(formatterFor(zone).formatToParts(now).map((p) => [p.type, p.value]));
  return { day: WEEKDAY[parts.weekday], minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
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

/** Total distinct minutes covered across the week after splitting wraps and merging overlapping spans. */
function mergedCoverage(spans) {
  const pieces = [];
  for (const s of spans) {
    if (s.to > WEEK) {
      pieces.push([s.from, WEEK], [0, Math.min(WEEK, s.to - WEEK)]);
    } else {
      pieces.push([s.from, s.to]);
    }
  }
  pieces.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curFrom = -1;
  let curTo = -1;
  for (const [from, to] of pieces) {
    if (from > curTo) {
      if (curTo > curFrom) total += curTo - curFrom;
      curFrom = from;
      curTo = to;
    } else if (to > curTo) {
      curTo = to;
    }
  }
  if (curTo > curFrom) total += curTo - curFrom;
  return total;
}

/** Is `t` (minutes into the week) inside a span, counting a span that runs past Saturday night into Sunday. */
const inside = (spans, t) => spans.some((s) => (t >= s.from && t < s.to) || (s.to > WEEK && t + WEEK < s.to));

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
  // Whole days merged without double-counting overlapping entries: is it truly open around the clock?
  const covered = mergedCoverage(spans);
  if (covered >= WEEK) return { open_now: true, open_line: 'Open 24 hours' };
  if (inside(spans, t)) {
    // When it closes: the end of the span holding now, followed through spans that start where it ends.
    let end = null;
    for (const s of spans) {
      if (t >= s.from && t < s.to) end = s.to;
      else if (s.to > WEEK && t + WEEK < s.to) end = s.to - WEEK;
    }
    for (let changed = true; changed;) {
      changed = false;
      for (const s of spans) if (s.from === end % WEEK && s.to > end) { end = s.to; changed = true; }
    }
    if (end - t >= 1440) return { open_now: true, open_line: 'Open 24 hours' };
    return { open_now: true, open_line: `Open · closes ${clockWords(end)}` };
  }
  // When it opens next, within the week.
  let next = null;
  for (const s of spans) {
    const from = s.from > t ? s.from : s.from + WEEK;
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
