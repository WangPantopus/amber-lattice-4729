'use strict';

/** Where a deal's distances start, and when a person is already booked. A task's exact place is never used for either: nobody learns it from a number. */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { haversineMiles } = require('../../utils/geo');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { coordinates, timezoneFromCoordinates, validTimezone } = require('../../utils/timezone');
const { resolveGigPrecision, applyLocationPrecision } = require('../../utils/locationPrivacy');
const { notEndedYet } = require('../../utils/homeAccessPolicy');

/** The person's home as the poster's bid list measures it: { id, latitude, longitude, zone }, or null. Throws when unread. */
async function homeOf(userId) {
  const { data, error } = await supabaseAdmin.from('HomeOccupancy').select('home:home_id(id, map_center_lat, map_center_lng, location)')
    .eq('user_id', userId).eq('is_active', true).or(notEndedYet()).order('created_at', { ascending: true }).limit(5);
  if (error) throw new Error(`Home read failed: ${error.message}`);
  for (const { home } of data || []) {
    const point = home && (coordinates(home.map_center_lat, home.map_center_lng) || parsePostGISPoint(home.location));
    if (point) return { id: home.id, latitude: point.latitude, longitude: point.longitude, zone: timezoneFromCoordinates(point.latitude, point.longitude, null) };
  }
  return null;
}

// What `shownPoint` reads of a task.
const POINT_FIELDS = 'exact_location, approx_location, location_precision, reveal_policy';
/** The point the task list shows a stranger (utils/locationPrivacy.js), or null for a task that hides its place. */
function shownPoint(gig) {
  const exact = parsePostGISPoint(gig.exact_location);
  if (!exact) return null;
  const { precision } = resolveGigPrecision({ ...gig, user_id: null, accepted_by: null }, null);
  const { latitude, longitude } = applyLocationPrecision({ latitude: exact.latitude, longitude: exact.longitude }, precision, false, { stripAddress: false, setUnlockedFlag: false });
  return latitude == null || longitude == null ? null : { latitude, longitude };
}
const gigZone = (gig, fallback = null) => {
  const point = parsePostGISPoint(gig.exact_location) || parsePostGISPoint(gig.approx_location);
  // `draft_zone`: a task that isn't posted yet and has no place, by the clock of the device it is written on.
  return timezoneFromCoordinates(point?.latitude, point?.longitude, fallback || validTimezone(gig.draft_zone) || 'America/Los_Angeles');
};
const milesBetween = (a, b) => (a && b ? haversineMiles(a.latitude, a.longitude, b.latitude, b.longitude) : null);
/** Whole miles, never under one, as on a bid. */
const wholeMiles = (miles) => (miles == null ? null : Math.max(1, Math.round(miles)));

const HOUR_MS = 60 * 60 * 1000;
/** A task's own time as [from, to) in ms: the bid's when it names one, else its window's start and its length. */
function interval(gig, bid = null) {
  if (bid?.starts_at && bid?.ends_at) return [Date.parse(bid.starts_at), Date.parse(bid.ends_at)];
  const from = Date.parse(gig.scheduled_start || gig.time_window_start || '');
  if (!Number.isFinite(from)) return null;
  return [from, from + (Number(gig.estimated_duration) > 0 ? Number(gig.estimated_duration) : 1) * HOUR_MS];
}

/** Never suggest free hours from a partial calendar. Each query requests an exact count of the remaining rows. */
async function calendarRows(build, label) {
  const rows = [];
  let total;
  do {
    const query = build().order('id').limit(100);
    if (rows.length) query.gt('id', rows[rows.length - 1].id);
    // eslint-disable-next-line no-await-in-loop -- the next page needs the last id
    const { data, error, count } = await query;
    if (error) throw new Error(`${label} read failed: ${error.message}`);
    if (total === undefined) total = count;
    if (!Array.isArray(data) || !Number.isSafeInteger(count) || count !== total - rows.length
      || data.length > count || (count > 0 && !data.length)) throw new Error(`Incomplete ${label.toLowerCase()} read`);
    rows.push(...data);
  } while (rows.length < total);
  return rows;
}

/** A provisional hold without a bid or payment can expire before the cleanup job runs.
 * A firm commitment or a bid awaiting settlement stays occupied until released. */
async function heldSlots(userId, { except = null, now = Date.now() } = {}) {
  const rows = await calendarRows(() => {
    const query = supabaseAdmin.from('DealClaim').select('id, during, by_hand, subject_id, state, bid_id, payment_id, expires_at', { count: 'exact' })
      .eq('claimant_id', userId).eq('kind', 'slot').neq('state', 'released');
    return except ? query.neq('subject_id', except) : query;
  }, 'Held hours');
  return rows.filter((row) => row.state !== 'held' || row.bid_id || row.payment_id || !(Date.parse(row.expires_at) <= now));
}

/** What this person is booked for from now on: [{ gig_id, title, from, to }], soonest first. Throws when unread. */
async function bookedOf(userId, { except = null } = {}) {
  // Keep assignments without a bid as well as the helper's own accepted bids.
  const gigs = await calendarRows(() => supabaseAdmin.from('Gig')
    .select('id, title, scheduled_start, time_window_start, time_window_end, estimated_duration, bids:GigBid(starts_at, ends_at)', { count: 'exact' })
    .eq('accepted_by', userId).in('status', ['assigned', 'in_progress'])
    .eq('bids.user_id', userId).in('bids.status', ['accepted', 'assigned']), 'Bookings');
  return gigs.filter((gig) => gig.id !== except).map((gig) => {
    const at = interval(gig, gig.bids?.[0]);
    return at && { gig_id: gig.id, title: gig.title, from: at[0], to: at[1] };
  }).filter((item) => item && item.to > Date.now()).sort((a, b) => a.from - b.from);
}

module.exports = { POINT_FIELDS, homeOf, shownPoint, gigZone, milesBetween, wholeMiles, interval, calendarRows, heldSlots, bookedOf, HOUR_MS };
