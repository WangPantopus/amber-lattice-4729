'use strict';

/** The days ahead at a home, for Your week: by day, never by the hour, and nothing where the forecast doesn't reach. */

const { fetchWeather } = require('../context/weatherProvider');
const { coordinates } = require('../../utils/timezone');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');

// Eight: on Sunday the week goes through the next one.
const DAYS = 8;

/** Local date → { high, condition, chance }. Throws when there is no forecast to go by. */
async function forecastFor(home) {
  const point = coordinates(home.map_center_lat, home.map_center_lng) || parsePostGISPoint(home.location);
  if (!point) throw new Error('The home has no place on the map');
  const weather = await fetchWeather(point.latitude, point.longitude, { days: DAYS });
  if (weather.source === 'error' || !weather.daily?.length) throw new Error('The forecast could not be read');
  return new Map(weather.daily.filter((day) => day?.date).map((day) => [day.date, {
    high: Number.isFinite(day.high_f) ? Math.round(day.high_f) : null,
    condition: day.condition_code || null,
    label: day.condition_label || null,
    chance: Number.isFinite(day.precip_chance_pct) ? day.precip_chance_pct : null,
  }]));
}

module.exports = { forecastFor };
