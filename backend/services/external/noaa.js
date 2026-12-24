/**
 * NOAA Weather Alerts Connector
 *
 * Fetches active weather alerts from the National Weather Service (NWS)
 * API for a given lat/lng. Free API, no key required.
 *
 * Docs: https://www.weather.gov/documentation/services-web-api
 * Endpoint: GET https://api.weather.gov/alerts/active?point={lat},{lng}
 *
 * Normalises raw NWS GeoJSON features into WeatherAlert objects.
 */
const logger = require('../../utils/logger');
const { readCappedJson } = require('../../utils/cappedBody');
const { getCache, setCache } = require('./cacheHelper');

const PROVIDER = 'NOAA_ALERTS';
const TTL_MINUTES = 10;
const FETCH_TIMEOUT_MS = 5000;
// A point's alerts are a few KB; even a busy storm day is far below this.
const MAX_BODY_BYTES = 2 * 1024 * 1024;
// After a timeout NWS is left alone for a while: while it's down, every
// Today and Place load would otherwise wait the full timeout for the same
// empty `error` answer, and a burst of retries only adds to its load.
const TIMEOUT_COOLDOWN_MS = 2 * 60 * 1000;
let timedOutUntil = 0;

/**
 * @typedef {Object} WeatherAlert
 * @property {string} id          NWS alert ID
 * @property {string} event       e.g. "Wind Advisory"
 * @property {string} severity    minor | moderate | severe | extreme | unknown
 * @property {string} headline    Short headline
 * @property {string} description Full description text
 * @property {string} instruction Protective action guidance
 * @property {string} onset       ISO 8601 onset time
 * @property {string} expires     ISO 8601 expiry time
 * @property {string[]} areas     Affected areas
 */

/**
 * Map NWS severity to our normalised severity levels.
 */
function normaliseSeverity(nwsSeverity) {
  const map = {
    Extreme: 'extreme',
    Severe: 'severe',
    Moderate: 'moderate',
    Minor: 'minor',
  };
  return map[nwsSeverity] || 'unknown';
}

/**
 * Normalise a single NWS GeoJSON feature into a WeatherAlert.
 */
function normaliseFeature(feature) {
  const p = feature.properties || {};
  return {
    id: p.id || feature.id || '',
    event: p.event || 'Unknown alert',
    severity: normaliseSeverity(p.severity),
    headline: p.headline || p.event || '',
    description: (p.description || '').slice(0, 500),
    instruction: (p.instruction || '').slice(0, 300),
    onset: p.onset || p.effective || '',
    // When the hazard ends (shown as the alert's end time). NWS `expires` is only when this bulletin is
    // replaced, often hours earlier: a frost advisory "until 8 AM" read "until 1 AM".
    expires: p.ends || p.expires || '',
    areas: p.areaDesc ? p.areaDesc.split('; ') : [],
    // The bulletin as NWS issued it, for an alert's full detail: issue, effective and bulletin-expiry times,
    // the issuing office, the affected areas as written, and the whole text (the fields above are cut short).
    sent: p.sent || '',
    effective: p.effective || '',
    bulletin_expires: p.expires || '',
    sender_name: p.senderName || '',
    area: p.areaDesc || '',
    full_description: p.description || '',
    full_instruction: p.instruction || '',
    // "Alert" for a new bulletin, "Update" when NWS re-issues or extends one (CAP msgType).
    message_type: p.messageType || '',
  };
}

/**
 * Fetch active NOAA weather alerts for a latitude/longitude.
 * Uses ExternalFeedCache for caching with a 10-minute TTL.
 *
 * @param {number} lat
 * @param {number} lng
 * @param {{ keep?: boolean }} [options]  keep: false reads and writes no stored copy. The place never goes in the log.
 * @returns {Promise<{ alerts: WeatherAlert[], source: 'cache'|'live', fetchedAt: string }>}
 */
async function fetchAlerts(lat, lng, { keep = true } = {}) {
  const placeKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;

  // 1. Check cache
  const cached = keep ? await getCache(PROVIDER, placeKey) : null;
  if (cached) {
    // Normalised again from the raw answer, so a row cached by an older build carries today's fields.
    const raw = cached.payload.raw;
    return {
      alerts: raw && Array.isArray(raw.features) ? raw.features.map(normaliseFeature) : cached.payload.normalized || [],
      source: 'cache',
      fetchedAt: cached.fetchedAt,
    };
  }

  if (Date.now() < timedOutUntil) {
    return { alerts: [], source: 'error', fetchedAt: new Date().toISOString() };
  }

  // 2. Fetch live from NWS. The timeout covers the whole body, not just the headers.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const url = `https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lng.toFixed(4)}`;
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'error',
      headers: {
        Accept: 'application/geo+json',
        'User-Agent': '(Pantopus, admin@pantopus.app)',   // NWS requires a contact User-Agent
      },
    });

    if (!res.ok) {
      logger.warn('NOAA API error', { status: res.status });
      return { alerts: [], source: 'error', fetchedAt: new Date().toISOString() };
    }

    const raw = await readCappedJson(res, MAX_BODY_BYTES, controller.signal);
    const features = raw.features || [];
    const normalized = features.map(normaliseFeature);

    // 3. Cache the result
    if (keep) void setCache(PROVIDER, placeKey, { raw, normalized }, TTL_MINUTES); // in the background (setCache never rejects)

    return {
      alerts: normalized,
      source: 'live',
      fetchedAt: new Date().toISOString(),
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      timedOutUntil = Date.now() + TIMEOUT_COOLDOWN_MS;
      logger.warn('NOAA fetch timeout', { cooldown_ms: TIMEOUT_COOLDOWN_MS });
    } else {
      logger.error('NOAA fetch error', { error: err.message });
    }
    return { alerts: [], source: 'error', fetchedAt: new Date().toISOString() };
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { fetchAlerts, PROVIDER, TTL_MINUTES };
