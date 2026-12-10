'use strict';

// Pulse, reinvented: the wider first look (founder, 2026-11-29). When the new Pulse's map opens on an empty view, the apps
// ask once where the nearest things are; the map then moves there with a short note ("Nothing nearby yet. Showing the
// closest posts, about 40 miles away."), or stays and says "No posts here yet. Be the first."
//
// Nothing here decides who may see what: the answer is built from the map's own answer (map.js mapFor: its rings, marks,
// kept Moments and plan pins, the reader's own rules, the time in view and the filters), so it can never point at
// something the map itself would not draw. It is read for a box around the reader's place: within 25 miles first, else
// within 100 miles. The box it answers fits the nearest group of those things, never the reader's own point, and the
// distance to the nearest is a round figure no finer than the list's own bands.

const { haversineMeters } = require('../../utils/trustState');
const { MAX_MAP_SPAN_DEGREES } = require('../moments/momentStore');
const list = require('./list');
const pulseMap = require('./map');
const filtersOf = require('./filters');

const MILE = 1609.344;
// How far the answer looks, nearest first (miles).
const NEAR_MILES = 25;
const FAR_MILES = 100;
// The nearest group: the nearest thing and the others within this many miles of it, at most MOST_IN_GROUP.
const GROUP_MILES = 8;
const MOST_IN_GROUP = 8;
// The answer's box is never smaller than this across (degrees, about a mile), so one thing alone still shows a town.
const MIN_SPAN = 0.02;

/** The points this reader's map draws in its answer: rings, marks, kept Moments, plan pins (never a guess spot). */
function pointsOf(answer) {
  return [...(answer.rings || []), ...(answer.marks || []), ...(answer.kept || []), ...(answer.tickets || [])]
    .filter((p) => Number.isFinite(p?.latitude) && Number.isFinite(p?.longitude))
    .map((p) => ({ latitude: p.latitude, longitude: p.longitude }));
}

/** A distance as the person reads it: within 25 miles the list's own band edge, beyond it to the nearest 10 miles. */
function roundMiles(miles) {
  if (miles <= NEAR_MILES) {
    const band = list.bandsUpTo(NEAR_MILES, null).find((b) => miles * MILE <= b.outerM);
    return Math.max(1, Math.round((band ? band.outerM : NEAR_MILES * MILE) / MILE));
  }
  return Math.min(FAR_MILES, Math.max(30, Math.round(miles / 10) * 10));
}

/** The box around a group of points, padded and at least MIN_SPAN across. */
function boxAroundPoints(points) {
  let south = Math.min(...points.map((p) => p.latitude));
  let north = Math.max(...points.map((p) => p.latitude));
  let west = Math.min(...points.map((p) => p.longitude));
  let east = Math.max(...points.map((p) => p.longitude));
  const padLat = Math.max((north - south) * 0.15, (MIN_SPAN - (north - south)) / 2, 0);
  const padLng = Math.max((east - west) * 0.15, (MIN_SPAN - (east - west)) / 2, 0);
  south = Math.max(-90, south - padLat);
  north = Math.min(90, north + padLat);
  west = Math.max(-180, west - padLng);
  east = Math.min(180, east + padLng);
  const r = (n) => Math.round(n * 1e4) / 1e4;
  return { south: r(south), west: r(west), north: r(north), east: r(east) };
}

/** Points of `answer` that fall inside a wider time rule (`week`), matching map.js's own checks. */
function pointsInRule(answer, rule) {
  const rings = (answer.rings || []).filter((ring) => filtersOf.momentInTime(ring.newest_at, true, rule));
  const marks = (answer.marks || []).filter((mark) => filtersOf.postInTime(mark.post, rule));
  const kept = (answer.kept || []).filter((entry) => filtersOf.momentInTime(
    entry.moment?.share_at || entry.moment?.created_at,
    false,
    rule,
  ));
  return pointsOf({ rings, marks, kept, tickets: [] });
}

/** The nearest group of `points` within `reach` miles of `place`, or null when none lie within reach. */
function pickNearest(points, place, reach, extra = {}) {
  const found = points
    .map((p) => ({ ...p, meters: haversineMeters(place.latitude, place.longitude, p.latitude, p.longitude) }))
    .filter((p) => Number.isFinite(p.meters) && p.meters <= reach * MILE)
    .sort((a, b) => a.meters - b.meters);
  if (!found.length) return null;
  const nearest = found[0];
  const group = found
    .filter((p) => haversineMeters(nearest.latitude, nearest.longitude, p.latitude, p.longitude) <= GROUP_MILES * MILE)
    .slice(0, MOST_IN_GROUP);
  return { box: boxAroundPoints(group), miles: roundMiles(nearest.meters / MILE), within: reach, ...extra };
}

/**
 * GET /api/reinvented/nearest for `user`: { box, miles, within, time? } for the nearest group of things this reader's
 * map would show within 25 miles of their place, else within 100; { box: null } when there is none (or no place at all).
 * When `widenTime` is true on an unfiltered Live view and nothing within 25 miles was posted in the last 24 hours, this
 * widens time locally (This week, then All time) before flying farther away (and does the same within 100 miles).
 * `query`: { latitude, longitude, time, filters, widenTime }, checked by the route.
 */
async function nearestFor(user, { latitude = null, longitude = null, time = 'live', filters = null, widenTime = false } = {}) {
  const place = await list.readerPlace(user.id, latitude, longitude);
  if (!place) return { box: null };
  const canWidenTime = Boolean(widenTime) && time === 'live' && !filters;
  for (const reach of [NEAR_MILES, FAR_MILES]) {
    const box = list.boxAround(place.latitude, place.longitude, reach * MILE);
    // Far north, a hundred miles each way is more than the widest box Moments are read in (momentStore.shownInBox
    // answers none for a wider one), and the look counted no Moment at all: such a box is read as its west and east halves.
    const parts = box.east - box.west > MAX_MAP_SPAN_DEGREES
      ? [{ ...box, east: place.longitude }, { ...box, west: place.longitude }] : [box];
    // Where the look may widen its time, the All time read of this reach starts beside the Live one, not after it: the
    // emptier the place, the more of these reads ran one after another, and the person waited longest where it is quiet.
    const allRead = canWidenTime ? Promise.all(parts.map((part) => pulseMap.mapFor(user, part, { time: 'all' }))) : null;
    allRead?.catch(() => {});
    // eslint-disable-next-line no-await-in-loop
    const answers = await Promise.all(parts.map((part) => pulseMap.mapFor(user, part, { time, ...(filters ? { filters } : {}) })));
    const direct = pickNearest(answers.flatMap(pointsOf), place, reach);
    if (direct) return direct;
    if (!canWidenTime) continue;
    // Quiet in the last 24h: check This week, then All time inside this reach before flying farther away. One `all` read
    // per part covers both windows (map.js caps newest marks at 200, so any week post is already inside `all`).
    // eslint-disable-next-line no-await-in-loop
    const allAnswers = await allRead;
    const weekPoints = allAnswers.flatMap((answer, index) => pointsInRule(answer, pulseMap.ruleFor('week', parts[index])));
    const weekHit = pickNearest(weekPoints, place, reach, { time: 'week' });
    if (weekHit) return weekHit;
    const allHit = pickNearest(allAnswers.flatMap(pointsOf), place, reach, { time: 'all' });
    if (allHit) return allHit;
  }
  return { box: null };
}

module.exports = { nearestFor, roundMiles, NEAR_MILES, FAR_MILES };
