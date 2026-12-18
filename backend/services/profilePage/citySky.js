/**
 * The weather over a person's city, for the sky on their page (CONTRACT "Weather in the sky"): `cloudy`, `fog`, `rain`,
 * `snow` or `storm`, or null for a clear sky and whenever nothing fresh is known.
 *
 * The page never waits for it (SPEC 4.13). `begin` starts one small read of the backend's recent readings beside the
 * page's own reads (at most one a minute, every city at once, since the page's city isn't known yet); `weatherOver`
 * answers at once with what has arrived, and asks the provider for a newer reading in the background. The point is
 * always the city's own centre (the Census place's), never a home's or a person's coordinates, and the reading is the
 * one the rest of the backend uses (context/weatherProvider: WeatherKit, then Open-Meteo, cached per ~5 km).
 */

const ngeohash = require('ngeohash');
const logger = require('../../utils/logger');
const { recentConditions } = require('../context/contextCacheService');

const MINUTE = 60 * 1000;
// A reading this old still says what the sky is like; an older one says nothing.
const FRESH_MS = 60 * MINUTE;
// From this age a newer one is asked for (the providers' own cache lives as long).
const RENEW_MS = 10 * MINUTE;
// After asking, whatever came of it, the same city isn't asked about again for this long.
const ASK_AGAIN_MS = 5 * MINUTE;
const GEOHASH_PRECISION = 5; // the weather cache's own cells

const skies = new Map(); // geohash -> { kind, at }: readings of the last hour
const asked = new Map(); // geohash -> when the provider was last asked
let beganAt = 0;
let towns = null; // aroundYou/geoResolver.placePoint, once its table is read
let townsTimer = null;

/** The town table (2 MB) is read once, off the request that first needs it: that page goes without. */
function readTownsSoon() {
  if (towns || townsTimer) return;
  townsTimer = setTimeout(() => {
    try {
      const { placePoint } = require('../aroundYou/geoResolver');
      placePoint('', '');
      towns = placePoint;
    } catch (error) {
      logger.warn('Profile sky: towns unavailable', { error: error.message });
    }
    townsTimer = null;
  }, 250);
  townsTimer.unref?.();
}

/** A city as the page labels it ("Camas, WA"): { latitude, longitude, cell }, or null. */
function centreOf(label) {
  const at = String(label || '').lastIndexOf(', ');
  if (at < 1) return null;
  if (!towns) { readTownsSoon(); return null; }
  const point = towns(label.slice(0, at), label.slice(at + 2));
  return point ? { ...point, cell: ngeohash.encode(point.latitude, point.longitude, GEOHASH_PRECISION) } : null;
}

/** A provider's condition code as a kind of sky. Smoke and dust are fog, as Today's house picture draws them. */
function kindOf(code) {
  const { mapConditionCode } = require('../placeIntelligenceService');
  return {
    cloudy: 'cloudy', fog: 'fog', rain: 'rain', sleet: 'rain', snow: 'snow', thunderstorm: 'storm',
  }[mapConditionCode(code)] || null;
}

function keep(cell, code, fetchedAt) {
  const at = Date.parse(fetchedAt || '');
  if (!code || !Number.isFinite(at) || at <= (skies.get(cell)?.at || 0)) return;
  skies.set(cell, { kind: kindOf(code), at });
}

/** Reads the recent readings, beside the page's own reads. Never waited for, never throws. */
function begin() {
  const now = Date.now();
  if (now - beganAt < MINUTE) return;
  beganAt = now;
  for (const [cell, sky] of skies) if (now - sky.at >= FRESH_MS) skies.delete(cell);
  for (const [cell, at] of asked) if (now - at >= ASK_AGAIN_MS) asked.delete(cell);
  recentConditions(FRESH_MS / MINUTE)
    .then((rows) => rows.forEach((row) => keep(row.geohash, row.condition_code, row.fetched_at)))
    .catch((error) => logger.warn('Profile sky: recent weather unavailable', { error: error.message }));
}

/** Asks the provider for the weather at the city's centre, in the background. */
function renew({ latitude, longitude, cell }) {
  const now = Date.now();
  if (now - (asked.get(cell) || 0) < ASK_AGAIN_MS) return;
  asked.set(cell, now);
  setImmediate(() => {
    const { fetchWeather } = require('../context/weatherProvider');
    fetchWeather(latitude, longitude)
      .then((result) => keep(cell, result?.current?.condition_code, result?.fetchedAt))
      .catch((error) => logger.warn('Profile sky: weather unavailable', { error: error.message }));
  });
}

/** The weather over a city this viewer is shown, as far as it is known this moment; null for clear or not known. */
function weatherOver(label) {
  const centre = centreOf(label);
  if (!centre) return null;
  const sky = skies.get(centre.cell);
  const age = sky ? Date.now() - sky.at : Infinity;
  if (age >= RENEW_MS) renew(centre);
  return age < FRESH_MS ? sky.kind : null;
}

module.exports = { begin, weatherOver };
