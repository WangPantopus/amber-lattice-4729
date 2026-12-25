const logger = require('./logger');
const { GEO_SERVER_TOKEN } = require('../config/geo');

const MAPBOX_ACCESS_TOKEN = GEO_SERVER_TOKEN;

/** Mapbox didn't answer (or isn't set up): not the same as an address it doesn't know. */
class GeocoderUnavailableError extends Error {
  constructor() {
    super('The address lookup is unavailable');
    this.code = 'GEOCODER_UNAVAILABLE';
  }
}

// Mapbox files these under country codes of their own, so asked for the US alone it finds none of their addresses.
const TERRITORIES = new Set(['PR', 'VI', 'GU', 'AS', 'MP']);

/**
 * How near the point is to the address asked for: Mapbox's own word for an address ('rooftop', 'parcel', 'interpolated'…),
 * 'street' when it knows the street but not that house number, and 'place', 'locality' or 'postcode' when all it knows is
 * the town or the ZIP.
 */
function granularityOf(feature, address) {
  const type = (feature.place_type || [])[0] || 'address';
  if (type !== 'address') return type;
  // "37-12" and "3712" are one house number.
  const number = (text) => (String(text || '').trim().match(/^[\d-]*/)[0]).replace(/-/g, '');
  if (number(address) && number(feature.address) !== number(address)) return 'street';
  return feature.properties?.accuracy || 'address';
}

/**
 * Geocode an address using the Mapbox Geocoding API.
 * Returns { latitude, longitude, granularity } on success, or null on any failure.
 * Never throws — all errors are logged as warnings and return null — unless asked to with `orThrow`: then an address
 * nobody could look up (GEOCODER_UNAVAILABLE) is told from one that isn't there.
 */
async function geocodeAddress(address, city, state, zipcode, country = 'US', { orThrow = false } = {}) {
  const startTime = process.hrtime.bigint();
  const parts = [address, city, state, zipcode, country].filter(Boolean);
  const fullAddress = parts.join(', ');

  logger.info('geocode_request', {
    provider: 'mapbox',
    method: 'forward',
    query_redacted: fullAddress ? fullAddress.slice(0, 3) + '***' : '',
    parts_count: parts.length,
  });

  if (!fullAddress || parts.length < 2) {
    const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
    logger.warn('geocode_response', {
      provider: 'mapbox',
      method: 'forward',
      status: 'skipped',
      reason: 'insufficient_address_parts',
      response_time_ms: Math.round(elapsed * 100) / 100,
      cache_hit: false,
    });
    return null;
  }

  if (!MAPBOX_ACCESS_TOKEN) {
    const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
    logger.warn('geocode_response', {
      provider: 'mapbox',
      method: 'forward',
      status: 'skipped',
      reason: 'missing_mapbox_token',
      response_time_ms: Math.round(elapsed * 100) / 100,
      cache_hit: false,
    });
    if (orThrow) throw new GeocoderUnavailableError();
    return null;
  }

  const territory = String(state || '').trim().toUpperCase();
  const countries = [country.toLowerCase(), ...(TERRITORIES.has(territory) ? [territory.toLowerCase()] : [])].join(',');

  try {
    const url =
      `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(fullAddress)}.json` +
      `?access_token=${encodeURIComponent(MAPBOX_ACCESS_TOKEN)}` +
      `&autocomplete=false&limit=1&country=${countries}&types=address,place,locality,postcode`;

    const response = await fetch(url, {
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
      logger.warn('geocode_response', {
        provider: 'mapbox',
        method: 'forward',
        status: 'http_error',
        http_status: response.status,
        response_time_ms: Math.round(elapsed * 100) / 100,
        cache_hit: false,
      });
      if (orThrow) throw new GeocoderUnavailableError();
      return null;
    }

    const data = await response.json();
    const feature = (data.features || [])[0];

    if (!feature || !feature.center) {
      const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
      logger.warn('geocode_response', {
        provider: 'mapbox',
        method: 'forward',
        status: 'no_results',
        response_time_ms: Math.round(elapsed * 100) / 100,
        cache_hit: false,
      });
      return null;
    }

    const lon = feature.center[0];
    const lat = feature.center[1];

    if (isNaN(lat) || isNaN(lon)) {
      const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
      logger.warn('geocode_response', {
        provider: 'mapbox',
        method: 'forward',
        status: 'invalid_coordinates',
        response_time_ms: Math.round(elapsed * 100) / 100,
        cache_hit: false,
      });
      return null;
    }

    const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
    logger.info('geocode_response', {
      provider: 'mapbox',
      method: 'forward',
      status: 'success',
      response_time_ms: Math.round(elapsed * 100) / 100,
      cache_hit: false,
    });

    return { latitude: lat, longitude: lon, granularity: granularityOf(feature, address) };
  } catch (err) {
    if (err instanceof GeocoderUnavailableError) throw err;
    const elapsed = Number(process.hrtime.bigint() - startTime) / 1e6;
    logger.warn('geocode_response', {
      provider: 'mapbox',
      method: 'forward',
      status: 'error',
      error: err.message,
      response_time_ms: Math.round(elapsed * 100) / 100,
      cache_hit: false,
    });
    if (orThrow) throw new GeocoderUnavailableError();
    return null;
  }
}

module.exports = { geocodeAddress };
