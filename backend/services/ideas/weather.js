'use strict';

/**
 * Whether it is a time to send someone outdoors (docs/product/autopilot-v2/11-finding-things-contract.md, section 2):
 * daylight, no rain or snow likely in the next two hours, not freezing or very hot, and no severe weather alert.
 *
 * For a place the person keeps on Pantopus this is Today's own weather. For a place they gave for one answer the forecast
 * is asked for the middle of a square of about 3 miles and kept only in this process, for at most half an hour.
 */

const { DateTime } = require('luxon');
const { fetchWeather } = require('../context/weatherProvider');
const { fetchAlerts } = require('../context/alertsProvider');
const { sunMinutes, clock } = require('../plans/placeHours');
const { square } = require('./where');
const { HOUR_MS, MINUTE_MS } = require('./words');

const LOOK_AHEAD_MS = 2 * HOUR_MS;
// The hour a time in the forecast speaks for: Open-Meteo gives the chance of rain in the hour before it, Apple in the hour after.
const HOUR_BEFORE = new Set(['OPEN_METEO']);
const LIGHT_LEFT_MS = HOUR_MS;
const WET_FROM_PCT = 40;
const COLD_BELOW_F = 35;
const HOT_ABOVE_F = 95;
const KEEP_MS = 30 * MINUTE_MS;
const MOST_SQUARES = 500;
const WET_SKY = /rain|drizzle|shower|snow|sleet|hail|storm|thunder/;
const NAMES = { WEATHERKIT: 'Apple Weather', OPEN_METEO: 'Open-Meteo' };

const forecastOf = async (point, options) => {
  const [weather, alerts] = await Promise.all([fetchWeather(point.latitude, point.longitude, options), fetchAlerts(point.latitude, point.longitude, options)]);
  // An old copy, served while the forecast can't be reached, says nothing about the next hours.
  if (['error', 'cache_stale'].includes(weather.source) || !weather.hourly?.length || alerts.source === 'error') throw new Error('The weather could not be read');
  return { weather, alerts };
};

// Square → Promise of its forecast. Each one is dropped by its own timer.
const squares = new Map();

function forSquare(point, takeNew) {
  const { cell, ...middle } = square(point);
  if (squares.has(cell)) return squares.get(cell);
  if (!takeNew()) return Promise.reject(new Error('No more new weather squares this hour'));
  const read = forecastOf(middle, { keep: false });
  const drop = () => { if (squares.get(cell) === read) squares.delete(cell); };
  read.catch(drop);
  setTimeout(drop, KEEP_MS).unref?.();
  if (squares.size >= MOST_SQUARES) squares.delete(squares.keys().next().value);
  squares.set(cell, read);
  return read;
}

/**
 * @param {{ point: object, kept: boolean, timeZone: string }} where
 * @param {{ now: DateTime, takeNew?: () => boolean }} options  takeNew: whether one more square may be looked up.
 * @returns {Promise<{ fits: true, until: DateTime, lightText: string, dryText: string, readAt: string, credit: string }
 *   | { fits: false, why: 'dark'|'wet'|'cold'|'hot'|'alert' }>}
 * @throws when the weather can't be read
 */
async function outdoors(where, { now, takeNew = () => true }) {
  const midnight = now.startOf('day');
  const sun = sunMinutes(midnight, where.point.latitude, where.point.longitude);
  // Where the sun doesn't rise or set there is no "daylight" to go by.
  if (sun.sunrise == null || sun.sunset == null) return { fits: false, why: 'dark' };
  // Minutes gone by since midnight, so right on the days the clocks change too.
  const sunset = midnight.plus({ minutes: sun.sunset });
  const until = sunset.minus({ milliseconds: LIGHT_LEFT_MS });
  if (now < midnight.plus({ minutes: sun.sunrise }) || now >= until) return { fits: false, why: 'dark' };
  const { weather, alerts } = await (where.kept ? forecastOf(where.point) : forSquare(where.point, takeNew));
  if (alerts.alerts.some((alert) => ['severe', 'extreme'].includes(alert.severity) && !(Date.parse(alert.expires) <= now.toMillis()))) return { fits: false, why: 'alert' };
  const from = now.toMillis() + (HOUR_BEFORE.has(weather.provider) ? HOUR_MS : 0);
  const ahead = weather.hourly.filter((hour) => {
    const at = Date.parse(hour.datetime_utc);
    return at > from - HOUR_MS && at < from + LOOK_AHEAD_MS;
  });
  if (ahead.length < LOOK_AHEAD_MS / HOUR_MS || ahead.some((hour) => hour.precip_chance_pct == null || hour.temp_f == null)) throw new Error('The forecast does not cover the next hours');
  if (WET_SKY.test(weather.current?.condition_code || '') || ahead.some((hour) => hour.precip_chance_pct >= WET_FROM_PCT)) return { fits: false, why: 'wet' };
  if (ahead.some((hour) => hour.temp_f < COLD_BELOW_F)) return { fits: false, why: 'cold' };
  if (ahead.some((hour) => hour.temp_f > HOT_ABOVE_F)) return { fits: false, why: 'hot' };
  const readAt = DateTime.fromISO(weather.fetchedAt, { zone: where.timeZone });
  return {
    fits: true,
    until,
    lightText: `Light until ${clock(sunset.hour * 60 + sunset.minute)}`,
    dryText: 'Dry for the next 2 hours',
    readAt: (readAt.isValid ? readAt : now).toFormat('h:mm a'),
    credit: NAMES[weather.provider] || 'the forecast',
  };
}

module.exports = { outdoors };
