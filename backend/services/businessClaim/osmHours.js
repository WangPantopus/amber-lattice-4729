'use strict';

// A map place's local facts for the prefill: its opening hours, wheelchair access and outdoor seating, for the one
// place the owner picked (or the one at their listing's spot with the same name). First from the venues index the
// place picker reads (venueFactsNear: no network call); when the index has nothing for it (an index built before it
// kept these tags), the one place is asked of OpenStreetMap by its id through the Plans picker's Overpass client,
// cached a day. The data is © OpenStreetMap contributors (ODbL); only a few facts of one place are shown.

const logger = require('../../utils/logger');
const { namesAgree } = require('../../utils/businessTieRule');
const { parse } = require('../plans/placeHours');

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// How long a prefill waits for OSM. It runs beside the website reader (which can take several seconds), so this adds
// little; a slower answer is kept for the next prefill.
const DEADLINE_MS = 8000;
const SAME_PLACE_M = 100;
// How far from the point /find saw a map place the index lookup looks for it.
const FACTS_RADIUS_M = 200;
const cache = new Map();

// Where /find saw each map place (its index point), so a prefill by its id alone can read the index around it.
const POINTS_MAX = 5000;
const points = new Map();
function rememberVenuePoint(ref, lat, lng) {
  if (!ref || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  if (points.size >= POINTS_MAX) points.delete(points.keys().next().value);
  points.set(ref, { lat, lng });
}

/** "yes"/"designated" → true, "no" → false, anything else (limited, unknown) → null. */
function yesNo(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'yes' || text === 'designated') return true;
  if (text === 'no') return false;
  return null;
}

const pad = (n) => String(n).padStart(2, '0');
const clock = (minutes) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;

/**
 * "Mo-Fr 08:00-17:00; Sa 09:00-14:00" → [{ day_of_week (0 = Sunday), open_time, close_time }]. Null for any form a
 * weekly table can't hold (months, sunrise/sunset, holidays alone, open ends).
 */
function weeklyHours(spec) {
  const rules = parse(spec);
  if (!rules) return null;
  const week = Array.from({ length: 7 }, () => null); // index: OSM day (0 = Monday)
  for (const rule of rules) {
    if (rule.months || rule.holidaysOnly) return null;
    const days = rule.days ? [...rule.days] : [0, 1, 2, 3, 4, 5, 6];
    let spans = [];
    if (!rule.off) {
      for (const time of rule.times || []) {
        if (time.openEnd || !time.to || time.from.minutes == null || time.to.minutes == null) return null;
        spans.push({ from: time.from.minutes, to: time.to.minutes });
      }
    } else {
      spans = [];
    }
    for (const d of days) week[d] = rule.additional && week[d] ? [...week[d], ...spans] : spans;
  }
  const rows = [];
  week.forEach((spans, osmDay) => {
    for (const span of spans || []) {
      if (span.to <= span.from && span.to !== 0) return;
      rows.push({ day_of_week: (osmDay + 1) % 7, open_time: clock(span.from),
        // 00:00-00:00 is the whole day too.
        close_time: span.to >= 1440 || (span.from === 0 && span.to === 0) ? '23:59' : clock(span.to) });
    }
  });
  return rows.length ? rows.sort((a, b) => a.day_of_week - b.day_of_week || a.open_time.localeCompare(b.open_time)) : null;
}

function withDeadline(promise, ms) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); }),
  ]);
}

const inflight = new Map();

/** Ask OSM once for a ref; the answer is kept a day whenever it comes, even after a caller stopped waiting. */
function fetchOsm(ref, match) {
  if (inflight.has(ref)) return inflight.get(ref);
  // eslint-disable-next-line global-require
  const { askServers } = require('../plans/planPlaces');
  const promise = askServers(`[out:json][timeout:25];${match[1]}(${match[2]});out tags center;`,
    { logPrefix: 'businessClaim.osm', userAgent: 'Pantopus/1.0 (business claim prefill)' })
    .then((elements) => {
      const element = (elements || [])[0];
      const tags = element?.tags || {};
      const value = element ? {
        name: tags.name || null,
        website: tags.website || tags['contact:website'] || null,
        hours: tags.opening_hours ? weeklyHours(tags.opening_hours) : null,
        wheelchair: yesNo(tags.wheelchair),
        outdoor_seating: yesNo(tags.outdoor_seating),
        lat: element.lat ?? element.center?.lat ?? null,
        lng: element.lon ?? element.center?.lon ?? null,
      } : null;
      cache.set(ref, { at: Date.now(), value });
      return value;
    })
    .catch((err) => {
      logger.info('businessClaim.osm_hours_unavailable', { error: err.message });
      return null;
    })
    .finally(() => inflight.delete(ref));
  inflight.set(ref, promise);
  return promise;
}

/**
 * One OSM element's hours, website and name by its ref ('node/123'), waiting at most `waitMs`. The public servers can
 * take half a minute when busy; the answer still arrives and is kept a day, so the next prefill of this place has it.
 * Null when it isn't here in time.
 */
async function osmHoursFor(ref, { waitMs = DEADLINE_MS, point = null, overpass = true } = {}) {
  const match = String(ref || '').match(/^(node|way|relation)\/(\d+)$/);
  if (!match) return null;
  // The venues index first: no network call.
  const at = point || points.get(ref);
  if (at) {
    try {
      // eslint-disable-next-line global-require
      const { venueFactsNear } = require('../geo/venues');
      const facts = typeof venueFactsNear === 'function'
        ? await venueFactsNear({ placeId: `osm:${ref}`, latitude: at.lat, longitude: at.lng, maxDistance: FACTS_RADIUS_M })
        : null;
      if (facts) {
        return {
          name: null, website: null,
          hours: facts.opening_hours ? weeklyHours(facts.opening_hours) : null,
          wheelchair: yesNo(facts.wheelchair),
          outdoor_seating: yesNo(facts.outdoor_seating),
          lat: at.lat, lng: at.lng, from: 'index',
        };
      }
    } catch (err) {
      logger.info('businessClaim.venue_facts_unavailable', { error: err.message });
    }
  }
  const hit = cache.get(ref);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  if (!overpass) return null;
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
  return Promise.race([fetchOsm(ref, match), late]).finally(() => clearTimeout(timer));
}

/** The hours of the map place with the listing's name at the listing's spot (within 100 m), if there is one. */
async function osmHoursNear(listing, { overpass = true } = {}) {
  try {
    // eslint-disable-next-line global-require
    const { searchVenues } = require('../geo/venues');
    const { places } = await withDeadline(searchVenues({ q: listing.name, latitude: listing.lat, longitude: listing.lng,
      limit: 3 }), 2500);
    const venue = (places || []).find((p) => namesAgree(p.name, listing.name) && p.distance_m <= SAME_PLACE_M);
    if (!venue) return null;
    return osmHoursFor(venue.place_id.replace(/^osm:/, ''),
      { point: venue.center ? { lat: venue.center.lat, lng: venue.center.lng } : null, overpass });
  } catch (err) {
    logger.info('businessClaim.osm_venue_unavailable', { error: err.message });
    return null;
  }
}

module.exports = { weeklyHours, osmHoursFor, osmHoursNear, rememberVenuePoint, yesNo };
