'use strict';

/**
 * Places to eat, parks and libraries for one idea (docs/product/autopilot-v2/11-finding-things-contract.md, sections 2
 * and 6): the Plans places index (OpenStreetMap, plans/placesIndex.js) and the businesses on Pantopus.
 *
 * The index is read straight from its own files, a whole area of about 12 by 17 miles at a time: no public map server is
 * asked and no row says where somebody looked.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { HIDDEN_ADDRESS_TYPES } = require('../../utils/businessConstants');
const { namesAgree } = require('../../utils/businessTieRule');
const placesIndex = require('../plans/placesIndex');
const { toPlaces, factsFor } = require('../plans/planPlaces');
const { clock } = require('../plans/placeHours');
const { listedHours, holidayOn } = require('../plans/listedHours');
const { stillThere, metersApart, SAME_PLACE_M } = require('../geo/stillThere');
const { groupOf } = require('../businessCatalog/groups');
const { viewerExclusions } = require('../businessDiscovery/publicItemSearch');
const { loadBusinessHours, openWindows } = require('../scheduling/businessHours');
const { gridBox, metersBetween, whereWords, MILE_M } = require('./where');
const { OSM, MINUTE_MS, HOUR_MS, earliest, shuffle, article, directions } = require('./words');

/**
 * May a place be suggested by hours that only its public listing says? The one switch for it: off, places to eat come only
 * from businesses that keep their hours on Pantopus, and libraries are not suggested.
 */
const BY_LISTED_HOURS = true;

// The nearest group with something in it: a walk, a short drive, and what a small town has.
const GROUPS_M = [0.75 * MILE_M, 3 * MILE_M, 10 * MILE_M];
const STAY_MS = 45 * MINUTE_MS;
const LIST_DAYS = 90;
const CHECKED_AT_ONCE = 60;
const MAX_BUSINESSES = 8;
const FOOD_GROUPS = new Set(['food_drink', 'coffee']);

const NOUNS = { cafe: 'café', restaurant: 'restaurant', park: 'park', trail: 'trail', library: 'library' };
const LOOKS = { cafe: 'coffee', restaurant: 'food', park: 'park', trail: 'trail', library: 'library' };
// "Park" or "City Park" is no name to send someone to, and these are not for everyone.
const NO_NAME = /^(the |a )?(public |city |town |community |neighborhood |pocket |mini |linear )?(park|playground|trail|green|open space|picnic area)$/i;
const NOT_PUBLIC = /\b(private|hoa|residents?|members? only|apartments?|condo(minium)?s?|schools?|elementary|cemetery|monument|memorial plaza)\b/i;

const NOT_A_TOWN_LIBRARY = /\b(university|college|law|medical|health|seminary|academy|research|historical)\b/i;

const WANTED = {
  eat: (tags) => tags.amenity === 'restaurant' || tags.amenity === 'cafe',
  park: (tags) => tags.leisure === 'park',
  library: (tags) => tags.amenity === 'library' && !NOT_A_TOWN_LIBRARY.test(tags.name),
  named: (tags) => ['library', 'community_centre', 'cafe', 'restaurant', 'pub', 'bar'].includes(tags.amenity) || tags.leisure === 'park',
};

/** The list's age: { asOf, day, stale }. Throws when there is no list to read. */
async function listAge(now) {
  const about = await placesIndex.about();
  if (!about) throw new Error('The places list could not be read');
  const asOf = about.asOf ? DateTime.fromISO(about.asOf, { zone: 'utc' }) : null;
  const known = Boolean(asOf?.isValid);
  return { day: known ? asOf.toFormat('LLLL d') : null, stale: !known || now.diff(asOf, 'days').days > LIST_DAYS };
}

/** Everything of a kind the list has within `meters` of a point, nearest first, each with `distance_m`. */
async function listed(point, meters, kind) {
  // An index box must be smaller than one of its areas, so ten miles are read as nine smaller boxes.
  const parts = meters > 5 * MILE_M ? 3 : 1;
  const dLat = meters / 111320;
  const dLng = meters / (111320 * Math.max(Math.cos((point.latitude * Math.PI) / 180), 0.01));
  const boxes = [];
  for (let y = 0; y < parts; y += 1) {
    for (let x = 0; x < parts; x += 1) {
      boxes.push({
        south: point.latitude - dLat + (2 * dLat * y) / parts, north: point.latitude - dLat + (2 * dLat * (y + 1)) / parts,
        west: point.longitude - dLng + (2 * dLng * x) / parts, east: point.longitude - dLng + (2 * dLng * (x + 1)) / parts,
      });
    }
  }
  // Null: an area the list has nothing in.
  const read = await Promise.all(boxes.map((box) => placesIndex.elementsIn(box)));
  const byId = new Map();
  for (const element of read.flatMap((elements) => elements || [])) {
    if (element.tags?.name && WANTED[kind](element.tags)) byId.set(`${element.type}/${element.id}`, element);
  }
  return toPlaces([...byId.values()])
    .map((place) => ({ ...place, ...place.point, distance_m: metersBetween(point, place.point) }))
    .filter((place) => place.distance_m <= meters && !NO_NAME.test(place.name.trim()) && !NOT_PUBLIC.test(place.name))
    .sort((a, b) => a.distance_m - b.distance_m);
}

/** Without the ones Pantopus was asked to hide, or knows better about. Throws when that can't be read. */
const notHidden = (places) => stillThere(places.map((place) => ({ ...place, center: { lat: place.latitude, lng: place.longitude } })), { orThrow: true });

const hoursOf = (place, { now, timeZone }) => (BY_LISTED_HOURS ? listedHours(place.opening_hours, {
  at: now.toJSDate(), timezone: timeZone, latitude: place.latitude, longitude: place.longitude, closesOnFederalHolidays: place.category === 'library',
}) : null);

const longEnough = (until, now) => !until || until.toMillis() - now.toMillis() >= STAY_MS;
const beforeClosing = (until) => (until ? until.minus({ milliseconds: STAY_MS }) : null);

/** One listed place as an idea. */
function placeIdea(place, { where, now, age, facts, hideAfter, source, label = 'Take me there', style = 'filled' }) {
  return {
    id: `place:${place.place_id}`, kind: 'place', look: LOOKS[place.category], title: place.name,
    line: `${article(NOUNS[place.category])}${whereWords(place, where)}`,
    facts: facts.filter(Boolean).slice(0, 3),
    source: source || { line: age.day ? `Listed as of ${age.day}.` : null, ...OSM },
    starts_at: null, hide_after: hideAfter || earliest(now.plus({ hours: 1 })), link: null, actions: [directions(label, style, place)],
  };
}

const hoursLine = (age) => ({ line: `Listed hours, as of ${age.day}. They may have changed.`, ...OSM });

// ─── Businesses on Pantopus ────────────────────────────────────────────────

/**
 * Places to eat that are on Pantopus and open now by the hours they keep there, with an address they show.
 * On a holiday only the ones that said what they do that day.
 */
async function foodBusinesses(user, where, now, opens) {
  const box = gridBox(where.point, GROUPS_M[GROUPS_M.length - 1]);
  const [{ data, error }, leaveOut] = await Promise.all([
    supabaseAdmin.rpc('find_businesses_in_bounds', { p_south: box.south, p_west: box.west, p_north: box.north, p_east: box.east, p_limit: 500 }),
    user ? viewerExclusions(user.id) : new Set(),
  ]);
  if (error) throw new Error(`Businesses read failed: ${error.message}`);
  const near = (data || [])
    .filter((row) => FOOD_GROUPS.has(groupOf(row.categories)) && row.business_type !== 'pop_up_temporary' && !leaveOut.has(String(row.business_user_id)))
    .map((row) => ({ ...row, distance_m: metersBetween(where.point, row) }))
    .filter((row) => row.distance_m <= GROUPS_M[GROUPS_M.length - 1])
    .sort((a, b) => a.distance_m - b.distance_m)
    .slice(0, MAX_BUSINESSES);
  if (!near.length) return [];
  const { data: locations, error: unread } = await supabaseAdmin.from('BusinessLocation')
    .select('id, business_user_id, location_type, show_exact_location, address, city')
    .in('business_user_id', near.map((row) => row.business_user_id)).eq('is_primary', true).eq('is_active', true);
  if (unread) throw new Error(`Business locations read failed: ${unread.message}`);
  const at = new Map((locations || []).map((location) => [location.business_user_id, location]));
  const holiday = holidayOn(now)?.everyone;
  const ideas = await Promise.all(near.map(async (row) => {
    const location = at.get(row.business_user_id);
    if (!location || (HIDDEN_ADDRESS_TYPES.has(location.location_type) && location.show_exact_location !== true)) return null;
    const hours = await loadBusinessHours(row.business_user_id, location.id);
    if (!hours || hours.location_id !== location.id) return null;
    const today = hours.special.get(now.toISODate());
    if (holiday && !(today && (today.is_closed || (today.open_time && today.close_time)))) return null;
    const ms = now.toMillis();
    const open = openWindows(hours, ms, ms + 24 * HOUR_MS).find((window) => window.start <= ms);
    const until = open && open.end < ms + 24 * HOUR_MS ? DateTime.fromMillis(open.end, { zone: where.timeZone }) : null;
    if (!open || !longEnough(until, now)) return null;
    const name = row.name || row.username;
    const page = `/b/${row.username}`;
    const seePage = user
      ? (!opens || opens.has('business') ? { kind: 'open', label: 'See their page', style: 'plain', link: `pantopus://business/${row.username}` } : null)
      : { kind: 'web', label: 'See their page', style: 'plain', url: `${(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '')}${page}` };
    const cafe = groupOf(row.categories) === 'coffee';
    return {
      group: groupAt(row.distance_m), own: true, name, center: { lat: row.latitude, lng: row.longitude },
      idea: {
        id: `business:${row.business_user_id}`, kind: 'business', look: cafe ? 'coffee' : 'food', title: name,
        line: `${article(cafe ? 'café' : 'place to eat')}${whereWords(row, where)}`,
        facts: [until ? `Open until ${clock(until.hour * 60 + until.minute)}` : 'Open 24 hours'],
        source: { line: `Hours from ${name}`, credit: null, url: null },
        starts_at: null, hide_after: earliest(now.plus({ hours: 1 }), beforeClosing(until)),
        link: seePage?.kind === 'open' ? seePage.link : null,
        actions: [
          directions('Take me there', 'filled', { name, address: [location.address, location.city].filter(Boolean).join(', '), latitude: row.latitude, longitude: row.longitude }),
          ...(seePage ? [seePage] : []),
        ],
      },
    };
  }));
  return ideas.filter(Boolean);
}

// ─── To eat ────────────────────────────────────────────────────────────────

const groupAt = (meters) => GROUPS_M.findIndex((most) => meters <= most);

/**
 * Places open now, in order: the nearest group first, in it a business's own hours before listed ones, places we know a
 * little more about before the others, and among equals another order each day. Money never has a say in it.
 *
 * @returns {Promise<{ ideas: object[], nearest: { idea: object, why: string }|null, known: boolean }>}
 *   `nearest`: what comes closest when nothing fits. `known`: false when we know no place to eat around there.
 */
async function toEat({ user, where, now, opens = null }) {
  const [age, businesses] = await Promise.all([listAge(now), foodBusinesses(user, where, now, opens)]);
  // Hours from a list this old say nothing about today, so what it has can't be judged.
  if (age.stale && BY_LISTED_HOURS && !businesses.length) throw new Error('The places list is too old');
  const day = now.toISODate();
  let places = [];
  let fitting = [];
  // Three miles are read at once; ten only where three have nothing.
  for (const group of [1, 2]) {
    places = age.stale ? [] : (await listed(where.point, GROUPS_M[group], 'eat')).map((place) => ({ ...place, hours: hoursOf(place, { now, timeZone: where.timeZone }) }));
    const open = places.filter((place) => place.hours?.open && longEnough(place.hours.until, now)).slice(0, CHECKED_AT_ONCE);
    fitting = (await notHidden(open)).filter((place) => !businesses.some((one) => namesAgree(one.name, place.name) && metersApart(one.center, place.center) < SAME_PLACE_M));
    if (fitting.length || businesses.some((one) => one.group <= group)) break;
  }
  const ideas = [
    ...businesses,
    ...fitting.map((place) => {
      const { facts } = factsFor(place, 'food_drinks', null, where.timeZone);
      return {
        group: groupAt(place.distance_m), own: false, more: facts.length > 0,
        idea: placeIdea(place, {
          where, now, age, source: hoursLine(age), facts: [place.hours.untilText, ...facts],
          hideAfter: earliest(now.plus({ hours: 1 }), beforeClosing(place.hours.until)),
        }),
      };
    }),
  ].sort((a, b) => a.group - b.group || Number(b.own) - Number(a.own) || Number(Boolean(b.more)) - Number(Boolean(a.more))
    || shuffle(day, a.idea.id).localeCompare(shuffle(day, b.idea.id)));
  return {
    ideas: ideas.map(({ idea }) => idea),
    nearest: ideas.length ? null : await nearestToEat(places, { where, now, age }),
    known: ideas.length > 0 || places.length > 0,
  };
}

/** What comes closest when no place fits, and what is wrong with it, said as it is. */
async function nearestToEat(places, { where, now, age }) {
  const some = await notHidden(places.slice(0, CHECKED_AT_ONCE));
  if (!some.length) return null;
  const awake = now.hour >= 6 && now.hour < 21;
  const holiday = some.find((place) => place.hours?.holiday)?.hours.holiday;
  const closing = some.find((place) => place.hours?.open);
  const unsure = some.find((place) => place.hours?.open == null);
  const opening = some.filter((place) => place.hours?.opensAt).sort((a, b) => a.hours.opensAt - b.hours.opensAt || a.distance_m - b.distance_m)[0];
  const shown = (place, why) => ({ why, idea: placeIdea(place, { where, now, age, facts: [], label: 'See where it is', style: 'plain' }) });
  const closest = (place) => `${place.name}${whereWords(place, where).replace(/^ (in|near) /, ', $1 ')}, is the closest we know`;
  if (holiday) return shown(some[0], `It's ${holiday.name}, so listed hours can't be trusted. ${closest(some[0])}.`);
  if (closing) return shown(closing, `${closing.name} is open, but it closes at ${closing.hours.untilText.replace(/^Open until /, '')}.`);
  if (awake && unsure) return shown(unsure, `${closest(unsure)}, but ${unsure.opening_hours ? "we can't be sure of its hours" : 'nobody has listed its hours'}.`);
  if (opening) return shown(opening, `${opening.name} ${opening.hours.opensText}.`);
  return shown(some[0], unsure === some[0] ? `${closest(some[0])}, but ${some[0].opening_hours ? "we can't be sure of its hours" : 'nobody has listed its hours'}.` : `${closest(some[0])}, but it's closed.`);
}

// ─── Outdoors, and a library ───────────────────────────────────────────────

/** Parks and trails, in the same order, for weather that fits (weather.js). */
async function toWalk({ where, now, weather }) {
  const age = await listAge(now);
  const day = now.toISODate();
  for (const meters of [GROUPS_M[1], GROUPS_M[2]]) {
    const places = (await listed(where.point, meters, 'park')).map((place) => ({ ...place, hours: hoursOf(place, { now, timeZone: where.timeZone }) }))
      // Most parks list no hours and are there in daylight; one that lists them must be open.
      .filter((place) => !place.hours || (place.hours.open && longEnough(place.hours.until, now)));
    if (!places.length) continue;
    return places.map((place) => {
      const { facts } = factsFor(place, 'outdoors', null, where.timeZone);
      return {
        group: groupAt(place.distance_m), more: facts.length > 0,
        idea: placeIdea(place, {
          where, now, age, facts: [weather.lightText, weather.dryText, ...facts],
          source: { line: `${age.day ? `Listed as of ${age.day}. ` : ''}Weather read at ${weather.readAt}.`, credit: `${OSM.credit}. Weather: ${weather.credit}`, url: OSM.url },
          hideAfter: earliest(now.plus({ hours: 1 }), weather.until, beforeClosing(place.hours?.until)),
        }),
      };
    }).sort((a, b) => a.group - b.group || Number(b.more) - Number(a.more) || shuffle(day, a.idea.id).localeCompare(shuffle(day, b.idea.id)))
      .map(({ idea }) => idea);
  }
  return [];
}

async function toRead({ where, now }) {
  if (!BY_LISTED_HOURS) return [];
  const age = await listAge(now);
  if (age.stale) return [];
  const open = (await listed(where.point, GROUPS_M[2], 'library')).map((place) => ({ ...place, hours: hoursOf(place, { now, timeZone: where.timeZone }) }))
    .filter((place) => place.hours?.open && longEnough(place.hours.until, now)).slice(0, 5);
  return open.map((place) => placeIdea(place, {
    where, now, age, source: hoursLine(age), facts: [place.hours.untilText, ...factsFor(place, 'study_group', null, where.timeZone).facts],
    hideAfter: earliest(now.plus({ hours: 1 }), beforeClosing(place.hours.until)),
  }));
}

/** The one public place around with exactly this name, or null: where an event's calendar says it is. */
async function placeNamed(name, point) {
  const same = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const asked = same(name);
  if (asked.length < 4) return null;
  const found = (await listed(point, GROUPS_M[2], 'named')).filter((place) => same(place.name) === asked);
  return found.length === 1 ? found[0] : null;
}

module.exports = { toEat, toWalk, toRead, placeNamed, BY_LISTED_HOURS };
