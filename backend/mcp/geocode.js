'use strict';

/**
 * Where a search is centred: the point given, or the town or ZIP typed (`location_text`).
 *
 * Typed places are looked up with the geocoder the rest of the API uses, out of the same hourly budget as every other
 * signed-out lookup (services/geo/signedOutBudget.js), so this server can never spend more on Mapbox than that budget
 * allows. Answers are kept in this process for a day (5,000 places), so "Camas, WA" is looked up once.
 * What was typed is never logged: it may be someone's address.
 */

const geo = require('../services/geo');
const signedOutBudget = require('../services/geo/signedOutBudget');
const logger = require('../utils/logger');
const { text } = require('./sanitize');
const { toolError } = require('./results');

const KEPT_MS = 24 * 60 * 60 * 1000;
const NOT_FOUND_KEPT_MS = 60 * 60 * 1000;
const MAX_KEPT = 5000;
const kept = new Map();

const keyOf = (typed) => typed.toLowerCase().replace(/[\s,]+/g, ' ').trim();

function remember(key, value, ms) {
  kept.delete(key);
  kept.set(key, { value, until: Date.now() + ms });
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value);
}

function recall(key) {
  const entry = kept.get(key);
  if (!entry) return undefined;
  if (entry.until < Date.now()) {
    kept.delete(key);
    return undefined;
  }
  // Read again: it goes to the back of the line of what is dropped first.
  kept.delete(key);
  kept.set(key, entry);
  return entry.value;
}

async function lookUp(typed) {
  const key = keyOf(typed);
  const known = recall(key);
  if (known !== undefined) return known;
  if (!signedOutBudget.take()) {
    throw toolError('LOCATION_UNAVAILABLE', "Place lookups are busy right now. Send lat and lon instead, or try again later.");
  }
  try {
    const found = await geo.forwardGeocode(typed);
    const lat = Number(found.latitude);
    const lon = Number(found.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw Object.assign(new Error('no point'), { code: 'GEO_NO_RESULT' });
    // A town found by its own name has no town above it: its name is the result's own line. A street is never echoed.
    const isTown = /^(place|locality)\./.test(String(found.place_id || ''));
    const city = text(found.city, 60) || (isTown ? text(found.address, 60) : null);
    const state = text(found.state, 30);
    const place = { lat, lon, label: city && state ? `${city}, ${state}` : city || text(found.zipcode, 12) || state || null };
    remember(key, place, KEPT_MS);
    return place;
  } catch (err) {
    if (err?.code === 'GEO_NO_RESULT') {
      remember(key, null, NOT_FOUND_KEPT_MS);
      return null;
    }
    logger.warn('mcp.geocode_failed', { error: err.message });
    throw toolError('LOCATION_UNAVAILABLE', "That place couldn't be looked up right now. Send lat and lon instead, or try again later.");
  }
}

/**
 * The centre a search asked for: { lat, lon, label }. `lat` and `lon` win over `location_text`. Throws the tool errors
 * LOCATION_REQUIRED, LOCATION_NOT_FOUND and LOCATION_UNAVAILABLE.
 */
async function resolveArea(args) {
  const hasPoint = typeof args.lat === 'number' && typeof args.lon === 'number';
  if (hasPoint) {
    return { lat: args.lat, lon: args.lon, label: `${args.lat.toFixed(2)}, ${args.lon.toFixed(2)}` };
  }
  const typed = typeof args.location_text === 'string' ? text(args.location_text, 120) : null;
  if (!typed || typed.length < 2) {
    throw toolError('LOCATION_REQUIRED', 'Say where to search: send lat and lon together, or location_text (a city and state, or a ZIP code).');
  }
  const place = await lookUp(typed);
  if (!place) throw toolError('LOCATION_NOT_FOUND', "That place wasn't found. Try a city and state like 'Camas, WA', or a ZIP code.");
  // A place found with no town, state or ZIP of its own is named by its point, never by what was typed: that may be
  // somebody's street.
  return { ...place, label: place.label || `${place.lat.toFixed(2)}, ${place.lon.toFixed(2)}` };
}

module.exports = { resolveArea, _forget: () => kept.clear() };
