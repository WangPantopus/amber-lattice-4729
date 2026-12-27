// ============================================================
// A business's opening hours as times it can be booked (Wave C): the weekly hours and special days it already keeps on
// its location, read the way its page and Discover read them (business_location_open_now).
// ============================================================

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { readByIds } = require('../businessMoney/shared');
const { timezoneFromCoordinates, validTimezone } = require('../../utils/timezone');

const minutesOf = (time) => {
  const [h, m] = String(time).split(':').map(Number);
  return h * 60 + (m || 0);
};

// A day's interval in minutes from its midnight, or null: closed, not filled in ("Not set") or empty. A closing time
// before the opening time is after midnight. 23:59 is how the editors say "to the end of the day".
function interval(row) {
  if (!row || row.is_closed || !row.open_time || !row.close_time) return null;
  const open = minutesOf(row.open_time);
  let close = minutesOf(row.close_time);
  if (close === 23 * 60 + 59) close = 24 * 60;
  if (close === open) return null;
  return { open, close: close < open ? close + 24 * 60 : close };
}

/** Where a location's clock is: the time zone it keeps, else its map point's; null when neither says. */
function locationZone(location) {
  const kept = validTimezone(location?.timezone);
  if (kept) return kept;
  const point = parsePostGISPoint(location?.location);
  return point ? timezoneFromCoordinates(point.latitude, point.longitude, null) : null;
}

const hasOpenTimes = (location) => (location.hours || []).some(interval) || (location.special || []).some(interval);

/**
 * The hours a business is booked by: those of the location asked for (an active one of its own), or its main location,
 * or, when that one has none, the first that has.
 * @returns {Promise<{ location_id: string, timezone: string|null, weekly: object[], special: Map<string, object> }|null>}
 *   Null when no location has any hours. `timezone` null: the hours are there, but not where they are. Throws when the
 *   hours can't be read, so a read that failed never says "always closed" or "no hours".
 */
async function loadBusinessHours(businessId, locationId = null) {
  // Yesterday in the furthest-behind time zone: last night's hours can run into today.
  const since = DateTime.utc().minus({ days: 3 }).toISODate();
  const { data, error } = await supabaseAdmin
    .from('BusinessLocation')
    .select('id, is_primary, timezone, location, hours:BusinessHours(day_of_week, open_time, close_time, is_closed), '
      + 'special:BusinessSpecialHours(date, open_time, close_time, is_closed)')
    .eq('business_user_id', businessId)
    .eq('is_active', true)
    .gte('special.date', since)
    .order('is_primary', { ascending: false })
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  const locations = data || [];
  const location = locations.find((l) => l.id === locationId) || locations.find(hasOpenTimes);
  if (!location || !hasOpenTimes(location)) return null;
  return {
    location_id: location.id,
    timezone: locationZone(location),
    weekly: location.hours || [],
    special: new Map((location.special || []).map((s) => [s.date, s])),
  };
}

/**
 * When the business is open in [fromMs, toMs), in epoch ms: wall-clock hours where it is, so 9:00 stays 9:00 when the
 * clocks change. A special day replaces that date's weekly hours (one with no times filled in only names the day).
 */
function openWindows(hours, fromMs, toMs) {
  const zone = hours.timezone;
  if (!zone) return [];
  const windows = [];
  const last = DateTime.fromMillis(toMs, { zone }).startOf('day');
  // From the day before, whose hours may run past midnight. Bounded, as every caller's range is.
  let day = DateTime.fromMillis(fromMs, { zone }).startOf('day').minus({ days: 1 });
  for (let i = 0; day <= last && i < 800; i += 1) {
    const special = hours.special.get(day.toISODate());
    const named = special && (special.is_closed || interval(special));
    const rows = named ? [special] : hours.weekly.filter((h) => Number(h.day_of_week) === day.weekday % 7);
    for (const open of rows.map(interval).filter(Boolean)) {
      const at = (minutes) => day.plus({ days: Math.floor(minutes / 1440) })
        .set({ hour: Math.floor((minutes % 1440) / 60), minute: minutes % 60 }).toMillis();
      const start = Math.max(at(open.open), fromMs);
      const end = Math.min(at(open.close), toMs);
      if (end > start) windows.push({ start, end });
    }
    day = day.plus({ days: 1 });
  }
  return windows;
}

// ── What may be saved ──

const MAX_TIMES_A_DAY = 3;
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Why a week of hours can't be saved, as its owner reads it, or null when it can: a day is closed, or has up to three open
 * times that don't run into each other (replace_business_weekly_hours holds the same rule). A closing time before the opening time is
 * after midnight, so nothing can open later that day.
 */
function weeklyHoursProblem(rows) {
  for (let day = 0; day < 7; day += 1) {
    const ofDay = (rows || []).filter((row) => Number(row.day_of_week) === day);
    if (ofDay.some((row) => row.is_closed) && ofDay.some((row) => !row.is_closed)) return `${DAY_NAMES[day]} is either closed or has open times, not both.`;
    if (ofDay.length > MAX_TIMES_A_DAY) return `${DAY_NAMES[day]} can have up to ${MAX_TIMES_A_DAY} open times.`;
    const times = ofDay.filter((row) => !row.is_closed && row.open_time && row.close_time)
      .map((row) => ({ open: minutesOf(row.open_time), close: minutesOf(row.close_time) }))
      .sort((a, b) => a.open - b.open || a.close - b.close);
    if (times.some((time) => time.open === time.close)) return `${DAY_NAMES[day]}'s closing time must be different from its opening time.`;
    for (let i = 1; i < times.length; i += 1) {
      const before = times[i - 1];
      if (before.close < before.open || before.close > times[i].open || before.open === times[i].open) {
        return `${DAY_NAMES[day]} has open times that overlap.`;
      }
    }
  }
  return null;
}

/** Why a special day can't be saved, or null. With no times at all it only names the day, and its weekly hours stand. */
function specialDayProblem({ is_closed: closed, open_time: open, close_time: close }) {
  if (closed || (!open && !close)) return null;
  if (!open || !close) return 'Choose both an opening and a closing time.';
  if (minutesOf(open) === minutesOf(close)) return 'The closing time must be different from the opening time.';
  return null;
}

const MAX_SPECIAL_DAYS = 62;

/** Every date from `from` to `to` ("YYYY-MM-DD", both included), or null when that isn't a range of up to 62 days. */
function datesBetween(from, to) {
  const first = DateTime.fromISO(from, { zone: 'utc' });
  const last = DateTime.fromISO(to || from, { zone: 'utc' });
  if (!first.isValid || !last.isValid || last < first) return null;
  const count = Math.round(last.diff(first, 'days').days) + 1;
  if (count > MAX_SPECIAL_DAYS) return null;
  return Array.from({ length: count }, (_, i) => first.plus({ days: i }).toISODate());
}

// ── What a business's page shows ──

const UPCOMING_DAYS = 30;
// A chain's hours are read this many locations at a time: one read answers 1,000 rows at most, and a location can have 21.
const LOCATIONS_A_READ = 25;

/** Whether it is open now: true, false, or null when its hours or its time zone aren't known (as Discover reads it). */
function isOpenNow({ timezone, weekly, special }, nowMs = Date.now()) {
  const zone = validTimezone(timezone);
  if (!zone) return null;
  const days = new Map((special || []).map((s) => [String(s.date).slice(0, 10), s]));
  if (openWindows({ timezone: zone, weekly: weekly || [], special: days }, nowMs, nowMs + 1).length > 0) return true;
  const today = DateTime.fromMillis(nowMs, { zone });
  const named = days.get(today.toISODate());
  if (named && (named.is_closed || interval(named))) return false;
  const known = (weekly || []).some((h) => Number(h.day_of_week) === today.weekday % 7 && (h.is_closed || (h.open_time && h.close_time)));
  return known ? false : null;
}

/**
 * The public page's hours: the weekly rows as they are kept, each location's special days for the next 30 days (its own
 * today included), and on each location whether it is open now. Holiday notes are the team's, so they stay off the page.
 * @param {Array<{ id: string, timezone?: string }>} locations The page's locations, already safe to show.
 */
async function publicHours(locations) {
  const ids = (locations || []).map((l) => l.id);
  if (ids.length === 0) return { hours: [], special_hours: [], locations: locations || [] };
  const now = DateTime.utc();
  let unread = false;
  const read = (rows) => readByIds(ids, rows, LOCATIONS_A_READ).catch((err) => {
    logger.warn('Public business hours not read in full', { error: err.message });
    unread = true;
    return [];
  });
  const [weeklyRows, specialRows] = await Promise.all([
    read((some) => supabaseAdmin.from('BusinessHours').select('*').in('location_id', some)
      .order('day_of_week').order('open_time', { ascending: true })),
    // From yesterday in the furthest-behind time zone (its late hours can run into today).
    read((some) => supabaseAdmin.from('BusinessSpecialHours').select('id, location_id, date, label, open_time, close_time, is_closed')
      .in('location_id', some).gte('date', now.minus({ days: 3 }).toISODate()).lte('date', now.plus({ days: UPCOMING_DAYS + 1 }).toISODate())
      .order('date')),
  ]);
  specialRows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const zoneOf = new Map(locations.map((l) => [l.id, validTimezone(l.timezone) || 'utc']));
  const upcoming = specialRows.filter((row) => {
    const today = now.setZone(zoneOf.get(row.location_id));
    return row.date >= today.toISODate() && row.date <= today.plus({ days: UPCOMING_DAYS }).toISODate();
  });
  return {
    hours: weeklyRows,
    special_hours: upcoming,
    locations: locations.map((l) => ({
      ...l,
      // A holiday that couldn't be read is not "open as usual".
      is_open_now: unread ? null : isOpenNow({
        timezone: l.timezone, weekly: weeklyRows.filter((h) => h.location_id === l.id), special: specialRows.filter((s) => s.location_id === l.id),
      }),
    })),
  };
}

module.exports = {
  loadBusinessHours, locationZone, openWindows, hasOpenTimes, weeklyHoursProblem, specialDayProblem, datesBetween, isOpenNow, publicHours,
  MAX_TIMES_A_DAY, MAX_SPECIAL_DAYS,
};
