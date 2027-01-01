/**
 * Alerts Provider Adapter
 *
 * Fetches weather alerts with automatic fallback: WeatherKit → NOAA.
 * Returns a normalized AlertResult shape defined in providerInterfaces.js.
 */

const weatherkit = require('./providers/weatherkit');
const noaa = require('../external/noaa');
const { firstGood } = require('./firstGood');
const logger = require('../../utils/logger');

// How long WeatherKit has to answer before the Weather Service is asked as well.
const WEATHERKIT_WAIT_MS = 1200;

/**
 * Fetch weather alerts and normalize to AlertResult shape.
 * Tries WeatherKit first; NOAA answers when it is unavailable, errored or slow.
 *
 * @param {number} latitude
 * @param {number} longitude
 * @param {{ keep?: boolean }} [options]  keep: false reads and writes no stored copy: for a place someone gave for one answer
 * @returns {Promise<import('./providerInterfaces').AlertResult & {source: string}>}
 */
async function fetchAlerts(latitude, longitude, { keep = true } = {}) {
  const { answer, from } = await firstGood(
    weatherkit.fetchAlerts(latitude, longitude, { keep }),
    () => noaa.fetchAlerts(latitude, longitude, { keep }),
    { waitMs: WEATHERKIT_WAIT_MS, isGood: (result) => Boolean(result) && result.source !== 'error' },
  );
  // Null from WeatherKit is "not configured" or a failure it has already logged.
  logger.debug('alertsProvider: served', { by: from === 'first' ? 'WEATHERKIT' : 'NOAA', source: answer.source });
  return {
    alerts: answer.alerts || [],
    provider: from === 'first' ? 'WEATHERKIT' : 'NOAA',
    fetchedAt: answer.fetchedAt || new Date().toISOString(),
    source: answer.source,
  };
}

module.exports = { fetchAlerts };
