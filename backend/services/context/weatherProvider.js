/**
 * Weather Provider Orchestrator
 *
 * Fetches weather with automatic fallback: WeatherKit → Open-Meteo.
 * Returns a unified WeatherResult regardless of which provider served it.
 * Includes circuit breaker: after 3 consecutive WeatherKit failures in
 * 10 minutes, skips directly to Open-Meteo.
 *
 * The place asked about never goes in the log.
 */

const logger = require('../../utils/logger');
const weatherkit = require('./providers/weatherkit');
const openMeteo = require('./providers/openMeteo');
const { firstGood } = require('./firstGood');

// How long WeatherKit has to answer before Open-Meteo is asked as well.
const WEATHERKIT_WAIT_MS = 1200;

// ── Circuit breaker state (module-level, resets on deploy) ──────

const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_RESET_MS = 10 * 60 * 1000; // 10 minutes

let wkConsecutiveFailures = 0;
let wkLastFailureAt = 0;

function isCircuitOpen() {
  if (wkConsecutiveFailures < CIRCUIT_FAILURE_THRESHOLD) return false;
  // Reset circuit after the window
  if (Date.now() - wkLastFailureAt > CIRCUIT_RESET_MS) {
    wkConsecutiveFailures = 0;
    return false;
  }
  return true;
}

function recordWkSuccess() {
  wkConsecutiveFailures = 0;
}

function recordWkFailure() {
  wkConsecutiveFailures++;
  wkLastFailureAt = Date.now();
}

// WeatherKit's answer, for the breaker and the log, whether or not it came in time to be served.
function noteWeatherKit(result, ms) {
  if (result.source === 'error') {
    recordWkFailure();
    logger.warn('weatherProvider: WeatherKit failed', { latency_ms: ms, consecutive_failures: wkConsecutiveFailures });
  } else if (result.source !== 'unavailable') {
    recordWkSuccess();
    // A live read is logged at info (once per place per cache lifetime), so a deploy can
    // confirm WeatherKit is serving; cache hits stay at debug.
    if (result.source === 'live') logger.info('weatherProvider: served by WeatherKit', { source: result.source, latency_ms: ms });
    else logger.debug('weatherProvider: served by WeatherKit', { source: result.source, latency_ms: ms });
  }
}

/**
 * Fetch weather with automatic provider fallback.
 *
 * @param {number} latitude
 * @param {number} longitude
 * @param {{ keep?: boolean, days?: number }} [options]
 *   keep: false reads and writes no stored copy: for a place someone gave for one answer (services/ideas/weather.js)
 *   days: how many days of the daily forecast, today counted: 7, which every screen shows, or 8 for Your week, which on
 *   Sunday looks through the next one
 * @returns {Promise<import('./providerInterfaces').WeatherResult & {source: string}>}
 */
async function fetchWeather(latitude, longitude, { keep = true, days = 7 } = {}) {
  const weather = await readWeather(latitude, longitude, { keep });
  return Array.isArray(weather.daily) && weather.daily.length > days ? { ...weather, daily: weather.daily.slice(0, days) } : weather;
}

async function readWeather(latitude, longitude, { keep }) {
  const startMs = Date.now();
  const askOpenMeteo = () => openMeteo.fetchWeather(latitude, longitude, { keep });
  const isGood = (result) => result.source !== 'unavailable' && result.source !== 'error';

  // Circuit breaker: skip WeatherKit if it's been failing
  let served;
  if (isCircuitOpen()) {
    logger.info('weatherProvider: circuit open, skipping WeatherKit', {
      failures: wkConsecutiveFailures,
    });
    served = { answer: await askOpenMeteo(), from: 'second' };
  } else {
    // WeatherKit first; Open-Meteo is asked as well once WeatherKit fails or is slow.
    const weatherKit = weatherkit.fetchWeather(latitude, longitude, { keep }).then((result) => {
      noteWeatherKit(result, Date.now() - startMs);
      return result;
    });
    served = await firstGood(weatherKit, askOpenMeteo, { waitMs: WEATHERKIT_WAIT_MS, isGood });
  }

  const { answer, from } = served;
  if (isGood(answer)) {
    if (from === 'second') {
      logger.info('weatherProvider: served by Open-Meteo (fallback)', { source: answer.source, total_ms: Date.now() - startMs });
    }
    return answer;
  }

  // Both failed
  logger.warn('weatherProvider: all providers failed', {
    total_ms: Date.now() - startMs,
  });
  return {
    current: null,
    hourly: [],
    daily: [],
    provider: 'none',
    fetchedAt: new Date().toISOString(),
    source: 'error',
  };
}

/** The forecast saved for a place in the last few hours, or null. It asks no provider and never rejects. */
function savedWeather(latitude, longitude) {
  return openMeteo.savedWeather(latitude, longitude).catch(() => null);
}

module.exports = { fetchWeather, savedWeather };
