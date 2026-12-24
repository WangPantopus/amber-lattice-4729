'use strict';

/**
 * OpenStreetMap venues without the ones Pantopus knows better about: the shops the business map hides (closed, no
 * business, asked to be left out), knows by another name or elsewhere by now, or whose business serves an area or keeps
 * its address to itself. For the place-tag picker (routes/geo.js) and Finding things (services/ideas).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { namesAgree } = require('../../utils/businessTieRule');
const { HIDDEN_ADDRESS_TYPES } = require('../../utils/businessConstants');

const SAME_PLACE_M = 150;

function metersApart(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Of these businesses, the ones that keep their address to themselves; all of them when that can't be read. */
async function keepingTheirAddress(businessIds) {
  if (!businessIds.length) return new Set();
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('business_user_id, location_type, show_exact_location')
    .in('business_user_id', businessIds).eq('is_active', true);
  if (error) logger.warn('geo_failure', { endpoint: '/geo/places', source: 'private addresses', error: error.message });
  return new Set(error ? businessIds
    : (data || []).filter((l) => HIDDEN_ADDRESS_TYPES.has(l.location_type) && l.show_exact_location !== true).map((l) => l.business_user_id));
}

/**
 * @param {Array<{ place_id: string, name: string, center: { lat: number, lng: number } }>} places
 * @param {{ orThrow?: boolean }} [options]  When what is hidden can't be read: all of them, or with `orThrow` an error.
 */
async function stillThere(places, { orThrow = false } = {}) {
  const { osmListingIdFromRef } = require('../businessMap/osmFallback');
  const ex = await require('../businessMap/exclusions').current().catch((err) => {
    if (orThrow) throw err;
    return null;
  });
  if (!ex || !places.length) return places;
  const around = (ex.taken || []).filter((was) => places.some((place) => metersApart(was, place.center) < SAME_PLACE_M));
  const venuesHere = places.map((place) => ({ id: osmListingIdFromRef(place.place_id), name: place.name, ...place.center }));
  const claimedBy = [...around, ...venuesHere].map(({ id }) => ex.claimed.get(id)).filter(Boolean);
  const theirOwn = await keepingTheirAddress([...new Set(claimedBy)]);
  // One listed twice is still there: its other listing says so.
  const isGone = (was) => {
    const now = ex.overrides.get(was.id);
    return (ex.suppressed.has(was.id) && !ex.twice?.has(was.id)) || theirOwn.has(ex.claimed.get(was.id)) || now?.serves_area === true
      || Boolean(now?.name && !namesAgree(now.name, was.name)) || (now?.lat != null && metersApart(was, now) > SAME_PLACE_M);
  };
  const gone = around.filter(isGone);
  return places.filter((place, i) => !isGone(venuesHere[i])
    && !gone.some((was) => metersApart(was, place.center) < SAME_PLACE_M && namesAgree(was.name, place.name)));
}

module.exports = { stillThere, metersApart, SAME_PLACE_M };
