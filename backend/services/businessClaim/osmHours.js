'use strict';

// A map place's opening hours for the prefill. The venues index keeps no opening_hours tag, so the one place the owner
// picked (or the one standing at their listing's spot with the same name) is asked of OpenStreetMap by its id, through
// the Plans picker's Overpass client: one small query, only when an owner chooses their business, cached a day.
// The data is © OpenStreetMap contributors (ODbL); only a few facts of one place are shown, never stored in bulk.

const logger = require('../../utils/logger');
const { namesAgree } = require('../../utils/businessTieRule');
const { parse } = require('../plans/placeHours');

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DEADLINE_MS = 2500;
const SAME_PLACE_M = 100;
const cache = new Map();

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
        close_time: span.to >= 1440 ? '23:59' : clock(span.to) });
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

/** One OSM element's hours, website and name by its ref ('node/123'). Null when OSM can't be asked in time. */
async function osmHoursFor(ref) {
  const match = String(ref || '').match(/^(node|way|relation)\/(\d+)$/);
  if (!match) return null;
  const hit = cache.get(ref);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  let value = null;
  try {
    // eslint-disable-next-line global-require
    const { askServers } = require('../plans/planPlaces');
    const elements = await withDeadline(askServers(`[out:json][timeout:5];${match[1]}(${match[2]});out tags center;`,
      { logPrefix: 'businessClaim.osm', userAgent: 'Pantopus/1.0 (business claim prefill)' }), DEADLINE_MS);
    const element = (elements || [])[0];
    if (element) {
      const tags = element.tags || {};
      value = {
        name: tags.name || null,
        website: tags.website || tags['contact:website'] || null,
        hours: tags.opening_hours ? weeklyHours(tags.opening_hours) : null,
        lat: element.lat ?? element.center?.lat ?? null,
        lng: element.lon ?? element.center?.lon ?? null,
      };
    }
  } catch (err) {
    logger.info('businessClaim.osm_hours_unavailable', { error: err.message });
    return null;
  }
  cache.set(ref, { at: Date.now(), value });
  return value;
}

/** The hours of the map place with the listing's name at the listing's spot (within 100 m), if there is one. */
async function osmHoursNear(listing) {
  try {
    // eslint-disable-next-line global-require
    const { searchVenues } = require('../geo/venues');
    const { places } = await withDeadline(searchVenues({ q: listing.name, latitude: listing.lat, longitude: listing.lng,
      limit: 3 }), DEADLINE_MS);
    const venue = (places || []).find((p) => namesAgree(p.name, listing.name) && p.distance_m <= SAME_PLACE_M);
    return venue ? osmHoursFor(venue.place_id.replace(/^osm:/, '')) : null;
  } catch (err) {
    logger.info('businessClaim.osm_venue_unavailable', { error: err.message });
    return null;
  }
}

module.exports = { weeklyHours, osmHoursFor, osmHoursNear };
