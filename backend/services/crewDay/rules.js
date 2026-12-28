'use strict';

/**
 * Crew Day rules shared by the routes, the notices and the jobs: services, statuses, local times, money and copy
 * formats (docs/product/crew-day/README.md).
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const DEFAULT_TIMEZONE = 'America/Los_Angeles';

// label: the service tag and the request chips; day: the title's first words ("Gutter Day on Maple Lane");
// included: what the New Crew Day wizard prefills ("Outside only" is the day's own `outside_only` line, never an item).
const SERVICES = {
  gutter_cleaning: {
    label: 'Gutter cleaning',
    day: 'Gutter Day',
    default_capacity: 6,
    default_minutes: 60,
    season_days: 180,
    log_category: 'gutter',
    included: ['Cleans every gutter by hand', 'Flushes each downspout', 'Bags the debris and takes it away'],
    default_options: [
      { label: 'One story', price_cents: 15000, needs_look: false },
      { label: 'Two stories', price_cents: 22000, needs_look: false },
      { label: 'Large or complex home', price_cents: null, needs_look: true },
    ],
  },
  leaf_cleanup: {
    label: 'Leaf cleanup',
    day: 'Leaf Day',
    default_capacity: 6,
    default_minutes: 60,
    season_days: 180,
    log_category: 'landscape',
    included: ['Rakes leaves from the lawn and beds', 'Clears the walkways and the driveway', 'Bags the leaves and takes them away'],
    default_options: [
      { label: 'Small yard (under 5,000 sq ft)', price_cents: 12000, needs_look: false },
      { label: 'Medium yard (5,000–10,000 sq ft)', price_cents: 18000, needs_look: false },
      { label: 'Large or heavy-tree lot', price_cents: null, needs_look: true },
    ],
  },
  roof_moss: {
    label: 'Roof moss',
    day: 'Roof Moss Day',
    default_capacity: 4,
    default_minutes: 90,
    season_days: 330,
    log_category: 'roof',
    included: ['Removes moss from the roof by hand', 'Treats the roof against regrowth', 'Clears what falls into the gutters'],
    default_options: [
      { label: 'One story (under 2,000 sq ft)', price_cents: 25000, needs_look: false },
      { label: 'Two stories or larger', price_cents: 35000, needs_look: false },
      { label: 'Steep or heavy moss', price_cents: null, needs_look: true },
    ],
  },
  holiday_lights: {
    label: 'Holiday lights',
    day: 'Holiday Lights Day',
    default_capacity: 5,
    default_minutes: 75,
    season_days: 330,
    log_category: 'generic',
    included: ['Hangs lights along the roofline', 'Uses clips that leave no marks', 'Tests every strand before leaving'],
    default_options: [
      { label: 'Front roofline (one story)', price_cents: 25000, needs_look: false },
      { label: 'Front roofline (two stories)', price_cents: 35000, needs_look: false },
      { label: 'Full wrap or custom display', price_cents: null, needs_look: true },
    ],
  },
  window_washing: {
    label: 'Window washing',
    day: 'Window Day',
    default_capacity: 6,
    default_minutes: 60,
    season_days: 180,
    log_category: 'cleaning',
    included: ['Washes every outside window', 'Wipes the frames and sills', 'Leaves no streaks or drips'],
    default_options: [
      { label: 'Up to 15 windows', price_cents: 15000, needs_look: false },
      { label: '16–25 windows', price_cents: 22000, needs_look: false },
      { label: 'Over 25 windows or French panes', price_cents: null, needs_look: true },
    ],
  },
  pressure_washing: {
    label: 'Pressure washing',
    day: 'Pressure Washing Day',
    default_capacity: 6,
    default_minutes: 60,
    season_days: 180,
    log_category: 'cleaning',
    included: ['Washes the driveway and walkways', 'Rinses the front steps', 'Clears the moss and stains it can'],
    default_options: [
      { label: 'Standard 2-car driveway & walkway', price_cents: 15000, needs_look: false },
      { label: 'Large driveway, patio & walkways', price_cents: 24000, needs_look: false },
      { label: 'Custom or heavy staining', price_cents: null, needs_look: true },
    ],
  },
  other: {
    label: 'Something else',
    day: 'Crew Day',
    default_capacity: 5,
    default_minutes: 60,
    season_days: 180,
    log_category: 'generic',
    included: [],
    default_options: [{ label: 'Standard visit', price_cents: null, needs_look: true }],
  },
};
const SERVICE_KEYS = Object.keys(SERVICES);

// ── Where a home stands ─────────────────────────────────────────
// It takes a spot once it is committed: its price accepted and its card saved. Before that it has only asked.
const COMMITTED = ['booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'];
const ASKING = ['price_pending', 'price_offered'];
const ENDED = ['cancelled', 'declined', 'refunded'];
// Everything still going on, asked or committed.
const LIVE = ['question', 'waitlisted', ...ASKING, ...COMMITTED];
// Before the crew has started the work: what a household can still leave free.
const LEAVABLE = ['question', 'waitlisted', ...ASKING, 'booked', 'new_dates', 'on_the_way'];
// The work is still to do on the home's day.
const ON_ROUTE = ['booked', 'on_the_way'];
const WORK_DONE = ['done', 'paid', 'payment_failed', 'refunded'];
// Days a household can reach by link: open, started or finished.
const LIVE_DAY_STATUSES = ['open', 'in_progress', 'done'];

const CAPACITY = { min: 1, max: 8 };
const RADIUS_M = { min: 100, max: 1600 };
// A day can be set up at most this far ahead.
const HORIZON_DAYS = 30;
// The card is held once the visit is this near (or at once, for a nearer one).
const HOLD_WITHIN_HOURS = 48;
// A conditional day is decided before any card is held.
const DECIDE_BEFORE_HOURS = 48;
const CHARGE_DELAY_HOURS = 24;
// After the arrival window closes, the crew still has this long to upload photos and report work done (even if Start work wasn't tapped).
const REPORT_GRACE_HOURS = 12;

class CrewDayError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

// Share codes: 8 characters without look-alikes (no 0, 1, i, l, o), matching the table's CHECK.
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function newShareCode() {
  let code = '';
  for (let i = 0; i < 8; i += 1) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return code;
}
const SHARE_CODE_PATTERN = /^[a-hjkmnp-z2-9]{8}$/;

function titleFor(service, streetLabel) {
  const prefix = (SERVICES[service] || SERVICES.other).day;
  return `${prefix} on ${streetLabel}`.slice(0, 80);
}

// ── Local times ─────────────────────────────────────────────────
// Dates are YYYY-MM-DD in the day's timezone, windows HH:MM local; instants are ISO strings in UTC.
function hhmm(time) {
  return String(time || '').slice(0, 5);
}

function localInstant(date, time, timezone) {
  const at = DateTime.fromISO(`${date}T${hhmm(time)}`, { zone: timezone || DEFAULT_TIMEZONE });
  return at.isValid ? at : null;
}

function windowStartsAt(date, start, timezone) {
  return localInstant(date, start, timezone)?.toUTC().toISO() || null;
}

function windowEndsAt(date, end, timezone) {
  return localInstant(date, end, timezone)?.toUTC().toISO() || null;
}


function todayIn(timezone, now = new Date()) {
  return DateTime.fromJSDate(now).setZone(timezone || DEFAULT_TIMEZONE).toISODate();
}

/** Hours until a home's arrival window starts (negative once it has). */
function hoursUntil(date, start, timezone, now = new Date()) {
  const at = localInstant(date, start, timezone);
  return at ? at.diff(DateTime.fromJSDate(now), 'hours').hours : null;
}

// "Sat, Mar 6 at 6 PM", in the day's zone: how a deadline is always said.
function formatDeadline(iso, timezone) {
  const at = DateTime.fromISO(String(iso)).setZone(timezone || DEFAULT_TIMEZONE);
  return at.isValid ? `${at.toFormat('ccc, LLL d')} at ${formatTime(iso, timezone)}` : '';
}

/** The sales tax inside a tax-included total. */
function taxInside(totalCents, taxRateBp) {
  const rate = Number(taxRateBp) || 0;
  return rate > 0 ? totalCents - Math.round((totalCents * 10000) / (10000 + rate)) : 0;
}

// ── Copy formats (01-spec.md "Copy") ────────────────────────────
// "Tue, Nov 17"
function formatDay(date, { long = false } = {}) {
  const at = DateTime.fromISO(String(date));
  if (!at.isValid) return '';
  return at.toFormat(long ? 'cccc, LLL d' : 'ccc, LLL d');
}

// "December 2026" from "2026-12"
function formatMonth(month) {
  const at = DateTime.fromFormat(String(month), 'yyyy-MM');
  return at.isValid ? at.toFormat('LLLL yyyy') : '';
}

// "9 AM", "9:30 AM"
function formatClock(time) {
  const [h, m] = hhmm(time).split(':').map(Number);
  if (!Number.isFinite(h)) return '';
  const hour12 = ((h + 11) % 12) + 1;
  return `${hour12}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}
function meridiem(time) {
  return Number(hhmm(time).split(':')[0]) < 12 ? 'AM' : 'PM';
}

// "9 AM–1 PM", "10–11 AM", "11 AM–12 PM"
function formatWindow(start, end) {
  if (!start || !end) return '';
  if (meridiem(start) === meridiem(end)) return `${formatClock(start)}–${formatClock(end)} ${meridiem(end)}`;
  return `${formatClock(start)} ${meridiem(start)}–${formatClock(end)} ${meridiem(end)}`;
}

// A window from two instants, in the day's zone ("expected 10–11 AM").
function formatInstantWindow(startIso, endIso, timezone) {
  const zone = timezone || DEFAULT_TIMEZONE;
  const a = DateTime.fromISO(String(startIso)).setZone(zone);
  const b = DateTime.fromISO(String(endIso)).setZone(zone);
  if (!a.isValid || !b.isValid) return '';
  return formatWindow(a.toFormat('HH:mm'), b.toFormat('HH:mm'));
}

// "tomorrow", "today", or "Wed, Nov 18" for an instant, in the day's zone.
function formatDayRelative(iso, timezone, now = new Date()) {
  const zone = timezone || DEFAULT_TIMEZONE;
  const at = DateTime.fromISO(String(iso)).setZone(zone);
  if (!at.isValid) return '';
  const today = DateTime.fromJSDate(now).setZone(zone).startOf('day');
  const days = Math.round(at.startOf('day').diff(today, 'days').days);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `on ${at.toFormat('ccc, LLL d')}`;
}

// "11:42 AM" in the day's zone
function formatTime(iso, timezone) {
  const at = DateTime.fromISO(String(iso)).setZone(timezone || DEFAULT_TIMEZONE);
  return at.isValid ? `${formatClock(at.toFormat('HH:mm'))} ${at.toFormat('a')}` : '';
}

// Whole dollars without cents ("$180"); "$180.50" when there are cents. Receipts use formatReceipt.
function formatMoney(cents) {
  const n = Number(cents) || 0;
  const dollars = n / 100;
  return Number.isInteger(dollars)
    ? `$${dollars.toLocaleString('en-US')}`
    : `$${dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function formatReceipt(cents) {
  return `$${((Number(cents) || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// ── Places ─────────────────────────────────────────────────────
function distanceMeters(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function inArea(day, point) {
  if (!point || !Number.isFinite(Number(point.latitude)) || !Number.isFinite(Number(point.longitude))) return false;
  const center = { latitude: Number(day.center_latitude), longitude: Number(day.center_longitude) };
  return distanceMeters(center, { latitude: Number(point.latitude), longitude: Number(point.longitude) })
    <= Number(day.radius_m);
}

function timezoneFor(latitude, longitude) {
  try {
    // geo-tz ships its own boundary data; a failed lookup keeps the pilot's zone.
    const { find } = require('geo-tz');
    return find(Number(latitude), Number(longitude))[0] || DEFAULT_TIMEZONE;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function webUrl(pathname) {
  const base = String(process.env.APP_URL || process.env.WEB_APP_URL || 'https://pantopus.com').replace(/\/+$/, '');
  return `${base}${pathname}`;
}

const minutesOf = (time) => {
  const [h, m] = hhmm(time).split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : 0;
};

/** Contiguous free spans (in minutes from midnight) inside [windowStart, windowEnd] after removing sorted busy blocks. */
function freeSpans(windowStart, windowEnd, busy = []) {
  const from = minutesOf(windowStart);
  const to = minutesOf(windowEnd);
  if (to <= from) return [];
  const merged = (busy || [])
    .map((span) => [Math.max(from, minutesOf(span.start)), Math.min(to, minutesOf(span.end))])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0])
    .reduce((out, [s, e]) => {
      const last = out[out.length - 1];
      if (last && s <= last[1]) last[1] = Math.max(last[1], e);
      else out.push([s, e]);
      return out;
    }, []);
  const spans = [];
  let cursor = from;
  for (const [s, e] of merged) {
    if (s > cursor) spans.push(s - cursor);
    cursor = Math.max(cursor, e);
  }
  if (to > cursor) spans.push(to - cursor);
  return spans;
}

/** Maximum homes that fit contiguously inside the free gaps of the window (never splits one stop across a busy job). */
function contiguousFitCount(windowStart, windowEnd, busy = [], minutesPerHome = null, bufferMinutes = 0) {
  const mins = Number(minutesPerHome);
  if (!Number.isFinite(mins) || mins <= 0) return CAPACITY.max;
  const buf = Math.max(0, Number(bufferMinutes) || 0);
  return freeSpans(windowStart, windowEnd, busy).reduce((total, gap) => {
    if (gap < mins) return total;
    return total + 1 + Math.floor((gap - mins) / (mins + buf));
  }, 0);
}

/** Strips phone numbers and email addresses from text shared with crews on open street requests. */
function scrubContactInfo(value) {
  if (typeof value !== 'string') return value;
  const cleaned = value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[contact removed]')
    .replace(/(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[number removed]')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || null;
}

module.exports = {
  DEFAULT_TIMEZONE,
  SERVICES,
  SERVICE_KEYS,
  COMMITTED,
  ASKING,
  ENDED,
  LIVE,
  LEAVABLE,
  ON_ROUTE,
  WORK_DONE,
  LIVE_DAY_STATUSES,
  CAPACITY,
  RADIUS_M,
  HORIZON_DAYS,
  HOLD_WITHIN_HOURS,
  DECIDE_BEFORE_HOURS,
  CHARGE_DELAY_HOURS,
  REPORT_GRACE_HOURS,
  CrewDayError,
  newShareCode,
  SHARE_CODE_PATTERN,
  titleFor,
  hhmm,
  localInstant,
  windowStartsAt,
  windowEndsAt,
  hoursUntil,
  formatDeadline,
  taxInside,
  todayIn,
  formatDay,
  formatMonth,
  formatWindow,
  formatInstantWindow,
  formatDayRelative,
  formatTime,
  formatMoney,
  formatReceipt,
  distanceMeters,
  inArea,
  timezoneFor,
  webUrl,
  freeSpans,
  contiguousFitCount,
  scrubContactInfo,
};
