'use strict';

/**
 * What else speaks for or against a date while a crew plans it (docs/product/crew-day/README.md, D31), beside its calendar: daylight, and the people it wants to send.
 *
 *  - It only tells. It refuses nothing, holds no time and changes nothing: whether somebody is on another route is asked anew, and binding, when the day opens (./oneRoute.js).
 *  - Daylight is worked out here from the date and the place, by the sun's own geometry: no weather, no outside service, and good to a minute or two. Hills, trees and clouds aren't in it.
 *  - The place is the street of a saved day, or else the crew's main address: then it says "about".
 *  - People are named to their own planners only, and only routes of this very crew are looked at.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');

const RAD = Math.PI / 180;
const DAY_MS = 24 * 60 * 60 * 1000;
// The middle of the sun half a degree and a bit under the edge: its upper rim is gone, bent light counted in.
const RIM = -0.833;
const HOUR = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Pure: when the sun rises and sets on this date there, { rises, sets } in ms, or null where it doesn't on that date. The usual formulas for the sun's place, once around noon. */
function sunOn(date, latitude, longitude) {
  const noon = DateTime.fromISO(`${date}T12:00:00Z`).toMillis();
  const days = Math.round((noon - Date.UTC(2000, 0, 1, 12)) / DAY_MS) - longitude / 360;
  const mean = (357.5291 + 0.98560028 * days) % 360;
  const center = 1.9148 * Math.sin(mean * RAD) + 0.02 * Math.sin(2 * mean * RAD) + 0.0003 * Math.sin(3 * mean * RAD);
  const along = (mean + center + 180 + 102.9372) % 360;
  const highest = Date.UTC(2000, 0, 1, 12) + (days + 0.0053 * Math.sin(mean * RAD) - 0.0069 * Math.sin(2 * along * RAD)) * DAY_MS;
  const tilt = Math.asin(Math.sin(along * RAD) * Math.sin(23.4397 * RAD));
  const half = (Math.sin(RIM * RAD) - Math.sin(latitude * RAD) * Math.sin(tilt)) / (Math.cos(latitude * RAD) * Math.cos(tilt));
  if (!(Math.abs(half) <= 1)) return null;
  const arc = (Math.acos(half) / RAD / 360) * DAY_MS;
  return { rises: highest - arc, sets: highest + arc };
}

const count = (n) => (n >= 60 ? `${Math.floor(n / 60)} hr${n % 60 ? ` ${n % 60} min` : ''}` : `${n} min`);

/** Pure: { sunrise, sunset, sunrise_text, sunset_text, fits, dark_minutes, text }. `fits` is null while no hours were said. `at`: { latitude, longitude, exact }. */
function daylight({ date, start = null, end = null, zone, at }) {
  const sun = at && sunOn(date, at.latitude, at.longitude);
  if (!sun) return null;
  const [rises, sets] = [sun.rises, sun.sets].map((ms) => DateTime.fromMillis(ms, { zone }).startOf('minute'));
  const about = at.exact ? '' : 'about ';
  const said = { sunrise: rises.toFormat('HH:mm'), sunset: sets.toFormat('HH:mm'), sunrise_text: rises.toFormat('h:mm a'), sunset_text: sets.toFormat('h:mm a') };
  const light = `The sun is up from ${about}${said.sunrise_text} to ${said.sunset_text} that day.`;
  if (!start || !end) return { ...said, fits: null, dark_minutes: null, text: light };
  const [from, to] = [start, end].map((time) => rules.localInstant(date, time, zone));
  const minutes = (one, other) => Math.max(0, Math.round(one.diff(other, 'minutes').minutes));
  const [early, late] = [Math.min(minutes(rises, from), minutes(to, from)), Math.min(minutes(to, sets), minutes(to, from))];
  const parts = [early ? `${count(early)} of these hours are before sunrise, ${about}${said.sunrise_text}.` : null, late ? `${count(late)} of these hours are after sunset, ${about}${said.sunset_text}.` : null].filter(Boolean);
  return { ...said, fits: !parts.length, dark_minutes: early + late, text: parts.length ? parts.join(' ') : `All of it is in daylight. ${light}` };
}

/** Where to look at the sky: the day's own street, or the crew's main address, or null. */
async function placeOf(businessUserId, day) {
  if (day && Number.isFinite(day.center_latitude) && Number.isFinite(day.center_longitude)) return { latitude: day.center_latitude, longitude: day.center_longitude, exact: true };
  const { data: profile, error } = await supabaseAdmin.from('BusinessProfile').select('primary_location_id').eq('business_user_id', businessUserId).maybeSingle();
  if (error) throw error;
  if (!profile?.primary_location_id) return null;
  const { data: place, error: unread } = await supabaseAdmin.from('BusinessLocation').select('location').eq('id', profile.primary_location_id).maybeSingle();
  if (unread) throw unread;
  const point = require('../../utils/parsePostGISPoint')(place?.location);
  return point ? { ...point, exact: false } : null;
}

/** The people it wants to send: { free, user_ids, text }, or null while it named nobody or no hours. */
async function team({ businessUserId, day, people, date, start, end, zone }) {
  if (!people.length || !start || !end) return null;
  try {
    await require('./oneRoute').mustBeFree({ id: day?.id || null, business_user_id: businessUserId, timezone: zone, service_date: date, window_start: start, window_end: end }, people);
  } catch (err) {
    if (err.code !== 'WORKER_TAKEN') throw err;
    return { free: false, user_ids: err.extra?.user_ids || [], text: err.message };
  }
  return { free: true, user_ids: [], text: people.length === 1 ? 'The person you picked isn\'t on another route then.' : 'None of the people you picked is on another route then.' };
}

const readHour = (value) => (HOUR.test(String(value || '')) ? String(value) : null);

/**
 * `asked`: { start, end, team } as the form sends them, `team` a list with commas. What wasn't said is taken from the saved day. A part that can't be read is null:
 * it never stands in the way of the calendar, which is what a crew came for.
 */
async function look({ businessUserId, date, day = null, zone, asked = {}, ofTeam = null }) {
  const [said, saved] = [[readHour(asked.start), readHour(asked.end)], day ? [rules.hhmm(day.window_start), rules.hhmm(day.window_end)] : [null, null]];
  const [start, end] = said.every(Boolean) && said[0] < said[1] ? said : saved;
  const people = [...new Set((asked.team === undefined ? day?.assigned_user_ids || [] : String(asked.team).split(',')).map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)))].slice(0, 12);
  const quietly = (what, read) => read.catch((err) => { logger.warn('crewDay.date_check_unread', { what, error: err.message }); return null; });
  const [sky, crew] = await Promise.all([
    quietly('daylight', placeOf(businessUserId, day).then((at) => daylight({ date, start, end, zone, at }))),
    // The day of a team, as its form stands: with all it brings (./teams.js).
    quietly('team', ofTeam && start && end ? require('./teams').tell({ ...ofTeam, window_start: start, window_end: end }) : team({ businessUserId, day, people, date, start, end, zone })),
  ]);
  return { daylight: sky, team: crew };
}

module.exports = { sunOn, daylight, look };
