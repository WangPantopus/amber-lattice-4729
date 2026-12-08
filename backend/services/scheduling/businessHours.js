// ============================================================
// A business's opening hours as times it can be booked (Wave C): the weekly hours and special days it already keeps on
// its location, read the way its page and Discover read them (business_location_open_now).
// ============================================================

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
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
  const point = parsePostGISPoint(location.location);
  return {
    location_id: location.id,
    timezone: validTimezone(location.timezone) || (point ? timezoneFromCoordinates(point.latitude, point.longitude, null) : null),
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

module.exports = { loadBusinessHours, openWindows, hasOpenTimes };
