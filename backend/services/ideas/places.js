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
const { osmListingIdFromRef } = require('../businessMap/osmFallback');
const exclusions = require('../businessMap/exclusions');
const { placeAt, placeInfo } = require('../aroundYou/geoResolver');
const { groupOf } = require('../businessCatalog/groups');
const { timezoneFromCoordinates } = require('../../utils/timezone');
const { viewerExclusions } = require('../businessDiscovery/publicItemSearch');
const { loadBusinessHours, openWindows } = require('../scheduling/businessHours');
const { gridBox, metersBetween, whereWords, MILE_M } = require('./where');
const { OSM, MINUTE_MS, HOUR_MS, within, earliest, shuffle, article, directions } = require('./words');

/**
 * May a place be suggested by hours that only its public listing says? The one switch for it: off, places to eat come only
 * from businesses that keep their hours on Pantopus, and libraries are not suggested.
 */
const BY_LISTED_HOURS = true;

// The nearest group with something in it: a walk, a short drive, and what a small town has.
const GROUPS_M = [0.75 * MILE_M, 3 * MILE_M, 10 * MILE_M];
const STAY_MS = 45 * MINUTE_MS;
const LIST_DAYS = 90;
// Hours nobody has touched for this long don't count, once the list says when that was (`@edited`).
const HOURS_YEARS = 2;
const CHECKED_AT_ONCE = 60;
// Our own places to eat are read so many at a time, the nearest first, until enough are open.
const BUSINESSES_AT_ONCE = 8;
const MOST_BUSINESSES = 40;
// How long ten miles may take when three already have something.
const FARTHER_MS = 1500;
const FOOD_GROUPS = new Set(['food_drink', 'coffee']);

const NOUNS = { cafe: 'café', restaurant: 'restaurant', park: 'park', trail: 'trail', library: 'library' };
const LOOKS = { cafe: 'coffee', restaurant: 'food', park: 'park', trail: 'trail', library: 'library' };
// "Park" or "City Park" is no name to send someone to, and these are not for everyone.
const NO_NAME = /^(the |a )?(public |city |town |community |neighborhood |pocket |mini |linear )?(park|playground|trail|green|open space|picnic area)$/i;
const NOT_PUBLIC = /\b(private|hoa|residents?|members? only|apartments?|condo(minium)?s?|schools?|elementary|cemetery|monument|memorial plaza)\b/i;

const NOT_A_TOWN_LIBRARY = /\b(university|college|law|medical|health|seminary|academy|research|historical)\b/i;

const WANTED = {
  eat: (tags) => tags.amenity === 'restaurant' || tags.amenity === 'cafe',
  park: (tags) => tags.leisure === 'park' && (!tags.access || ['yes', 'public', 'permissive', 'designated'].includes(tags.access)),
  library: (tags) => tags.amenity === 'library' && !NOT_A_TOWN_LIBRARY.test(tags.name),
};

/** The list's age: { asOf, day, stale }. Throws when there is no list to read. */
async function listAge(now) {
  const about = await placesIndex.about();
  if (!about) throw new Error('The places list could not be read');
  const asOf = about.asOf ? DateTime.fromISO(about.asOf, { zone: 'utc' }) : null;
  const known = Boolean(asOf?.isValid);
  return { day: known ? asOf.toFormat('LLLL d') : null, stale: !known || now.diff(asOf, 'days').days > LIST_DAYS };
}

/** Everything the list has within `meters` of a point that `wanted(tags)` asks for, nearest first, each with `distance_m`. */
async function listed(point, meters, wanted) {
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
  // `anywhere`: standing where the list has nothing doesn't mean there is nothing a mile on.
  const read = await Promise.all(boxes.map((box) => placesIndex.elementsIn(box, { anywhere: true })));
  const byId = new Map();
  for (const element of read.flatMap((elements) => elements || [])) {
    if (element.tags?.name && wanted(element.tags)) byId.set(`${element.type}/${element.id}`, element);
  }
  return toPlaces([...byId.values()])
    .map((place) => ({
      ...place, ...place.point, distance_m: metersBetween(point, place.point), edited: byId.get(place.place_id.replace(/^osm:/, ''))?.tags['@edited'] || null,
    }))
    .filter((place) => place.distance_m <= meters && !NO_NAME.test(place.name.trim()) && !NOT_PUBLIC.test(place.name))
    .sort((a, b) => a.distance_m - b.distance_m);
}

/** Without the ones Pantopus was asked to hide, or knows better about. Throws when that can't be read. */
const notHidden = (places) => stillThere(places.map((place) => ({ ...place, center: { lat: place.latitude, lng: place.longitude } })), { orThrow: true });

const NOT_SURE = Object.freeze({ holiday: null, open: null, until: null, untilText: null, opensAt: null, opensText: null });

/**
 * The time zone of each place around a point: the person's own nearly everywhere, and looked up one by one where a time zone
 * line runs through the area. Found again for each answer, so that nothing remembers where somebody looked.
 */
function zonesAround(point, meters, timeZone) {
  const dLat = meters / 111320;
  const dLng = meters / (111320 * Math.max(Math.cos((point.latitude * Math.PI) / 180), 0.01));
  const zoneOf = (latitude, longitude) => timezoneFromCoordinates(latitude, longitude, timeZone);
  for (const reach of [1 / 3, 2 / 3, 1]) {
    for (let turn = 0; turn < 8; turn += 1) {
      const angle = (turn * Math.PI) / 4;
      if (zoneOf(point.latitude + reach * dLat * Math.sin(angle), point.longitude + reach * dLng * Math.cos(angle)) !== timeZone) return (place) => zoneOf(place.latitude, place.longitude);
    }
  }
  return () => timeZone;
}

const untouched = (place, now) => Boolean(place.edited) && now.diff(DateTime.fromISO(place.edited), 'years').years > HOURS_YEARS;

/** What a place's listing says about now, by the clock where the place is (`its`) and told by the person's. */
function hoursOf(place, { now, timeZone, its = timeZone }) {
  if (!BY_LISTED_HOURS) return null;
  if (place.opening_hours && untouched(place, now)) return NOT_SURE;
  const hours = listedHours(place.opening_hours, {
    at: now.toJSDate(), timezone: its, latitude: place.latitude, longitude: place.longitude, closesOnFederalHolidays: place.category === 'library',
  });
  if (!hours || now.setZone(its).offset === now.offset) return hours;
  // Across a time zone line "Open until 9 PM" would be an hour off for whoever reads it here.
  const here = (at) => at && at.setZone(timeZone);
  const until = here(hours.until);
  const opensAt = here(hours.opensAt);
  return {
    ...hours, until, opensAt, untilText: until ? `Open until ${clockOf(until)}` : hours.untilText,
    opensText: opensAt ? `opens ${opensAt.hasSame(now, 'day') ? '' : 'tomorrow '}at ${clockOf(opensAt)}` : null,
  };
}

const clockOf = (at) => clock(at.hour * 60 + at.minute);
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
 * What Pantopus itself knows about places to eat around: `ideas`, the ones open now by the hours they keep here, with an
 * address they show; and `spoken`, every business of ours around, which speaks for itself, so its public listing never does:
 * not when it closed early today, and not when the person blocked it.
 * On a holiday only the ones that said what they do that day are open.
 */
async function foodBusinesses(user, where, now, opens, enough) {
  const furthest = GROUPS_M[GROUPS_M.length - 1];
  const box = gridBox(where.point, furthest);
  const [{ data, error }, leaveOut] = await Promise.all([
    supabaseAdmin.rpc('find_businesses_in_bounds', { p_south: box.south, p_west: box.west, p_north: box.north, p_east: box.east, p_limit: 1000 }),
    user ? viewerExclusions(user.id) : new Set(),
  ]);
  if (error) throw new Error(`Businesses read failed: ${error.message}`);
  const spoken = (data || []).map((row) => ({ name: row.name || row.username, center: { lat: row.latitude, lng: row.longitude } }));
  const near = (data || [])
    .filter((row) => FOOD_GROUPS.has(groupOf(row.categories)) && row.business_type !== 'pop_up_temporary' && !leaveOut.has(String(row.business_user_id)))
    .map((row) => ({ ...row, distance_m: metersBetween(where.point, row) }))
    .filter((row) => row.distance_m <= furthest)
    .sort((a, b) => a.distance_m - b.distance_m)
    .slice(0, MOST_BUSINESSES);
  if (!near.length) return { ideas: [], spoken };
  const { data: locations, error: unread } = await supabaseAdmin.from('BusinessLocation')
    .select('id, business_user_id, location_type, show_exact_location, address, city')
    .in('business_user_id', near.map((row) => row.business_user_id)).eq('is_primary', true).eq('is_active', true);
  if (unread) throw new Error(`Business locations read failed: ${unread.message}`);
  const at = new Map((locations || []).map((location) => [location.business_user_id, location]));
  const ideaOf = async (row) => {
    const location = at.get(row.business_user_id);
    if (!location || (HIDDEN_ADDRESS_TYPES.has(location.location_type) && location.show_exact_location !== true)) return null;
    const hours = await loadBusinessHours(row.business_user_id, location.id);
    if (!hours || hours.location_id !== location.id) return null;
    const open = openStretch(hours, now);
    if (!open || !longEnough(open.until, now)) return null;
    const name = row.name || row.username;
    const page = `/b/${row.username}`;
    const seePage = user
      ? (!opens || opens.has('business') ? { kind: 'open', label: 'See their page', style: 'plain', link: `pantopus://business/${row.username}` } : null)
      : { kind: 'web', label: 'See their page', style: 'plain', url: `${(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '')}${page}` };
    const cafe = groupOf(row.categories) === 'coffee';
    return {
      group: groupAt(row.distance_m), own: true,
      idea: {
        id: `business:${row.business_user_id}`, kind: 'business', look: cafe ? 'coffee' : 'food', title: name,
        line: `${article(cafe ? 'café' : 'place to eat')}${whereWords(row, where)}`,
        facts: [open.until ? `Open until ${clockOf(open.until)}` : 'Open 24 hours'],
        source: { line: `Hours from ${name}`, credit: null, url: null },
        starts_at: null, hide_after: earliest(now.plus({ hours: 1 }), beforeClosing(open.until)),
        link: seePage?.kind === 'open' ? seePage.link : null,
        actions: [
          directions('Take me there', 'filled', { name, address: [location.address, location.city].filter(Boolean).join(', '), latitude: row.latitude, longitude: row.longitude }),
          ...(seePage ? [seePage] : []),
        ],
      },
    };
  };
  const ideas = [];
  for (let i = 0; i < near.length && ideas.length < enough; i += BUSINESSES_AT_ONCE) {
    ideas.push(...(await Promise.all(near.slice(i, i + BUSINESSES_AT_ONCE).map(ideaOf))).filter(Boolean));
  }
  return { ideas, spoken };
}

/** The stretch a business is open now, by its own hours: { until }, null in `until` for around the clock; or null. */
function openStretch(hours, now) {
  const ms = now.toMillis();
  // From yesterday, whose hours may run past midnight, and with days that run into each other joined.
  const stretches = [];
  for (const { start, end } of openWindows(hours, ms - 24 * HOUR_MS, ms + 25 * HOUR_MS)) {
    const last = stretches[stretches.length - 1];
    if (last && start - last.end <= MINUTE_MS) last.end = Math.max(last.end, end);
    else stretches.push({ start, end });
  }
  const open = stretches.find((stretch) => stretch.start <= ms && stretch.end > ms);
  if (!open) return null;
  const zone = hours.timezone;
  const today = now.setZone(zone);
  // The day these hours belong to: last night's, when they began yesterday and today's own haven't started.
  const began = DateTime.fromMillis(open.start, { zone });
  const day = began.hasSame(today, 'day') || open.end - open.start >= 24 * HOUR_MS ? today : began;
  const special = hours.special.get(day.toISODate());
  if (holidayOn(day)?.everyone && !(special && (special.is_closed || (special.open_time && special.close_time)))) return null;
  return { until: open.end >= ms + 24 * HOUR_MS ? null : DateTime.fromMillis(open.end, { zone: now.zoneName }) };
}

// ─── To eat ────────────────────────────────────────────────────────────────

const groupAt = (meters) => GROUPS_M.findIndex((most) => meters <= most);

/**
 * What three miles have, or ten where three have less than `enough`. When ten can't be read, or not in time, what three had
 * stands, and `unread` says that there may be more.
 * @param {(meters: number) => Promise<{ fitting: object[] }>} read
 * @param {number} until  When the answer must be on its way.
 */
async function reaching(enough, read, until = Infinity) {
  const near = await read(GROUPS_M[1]);
  if (near.fitting.length >= enough) return { ...near, unread: false };
  if (!near.fitting.length) return { ...(await read(GROUPS_M[2])), unread: false };
  try {
    return { ...(await within(Math.max(0, Math.min(FARTHER_MS, until - Date.now() - 300)), read(GROUPS_M[2]))), unread: false };
  } catch {
    return { ...near, unread: true };
  }
}

/** Places of a kind the list has within `meters`, each with what its listing says about now. */
async function withHours(where, now, meters, wanted) {
  const zoneOf = zonesAround(where.point, meters, where.timeZone);
  return (await listed(where.point, meters, wanted)).map((place) => ({ ...place, hours: hoursOf(place, { now, timeZone: where.timeZone, its: zoneOf(place) }) }));
}

/**
 * Listed places that are open now and for a while yet.
 * @param {(places: object[]) => object[]} ours  leaves out the places that are businesses of ours, which speak for themselves
 */
async function listedToEat(where, now, enough, ours, until) {
  if (!BY_LISTED_HOURS) return { age: { day: null }, places: ours(await listed(where.point, GROUPS_M[2], WANTED.eat)), fitting: [], unread: false };
  const age = await listAge(now);
  // Hours from a list this old say nothing about today.
  if (age.stale) throw new Error('The places list is too old');
  return {
    age,
    ...(await reaching(enough, async (meters) => {
      const places = ours(await withHours(where, now, meters, WANTED.eat));
      return { places, fitting: await notHidden(places.filter((place) => place.hours?.open && longEnough(place.hours.until, now)).slice(0, CHECKED_AT_ONCE)) };
    }, until)),
  };
}

/** Leaves out the listed places that are one of these businesses: the same name in the same spot, or claimed by one. */
function besides(spoken, { claimed, waiting }) {
  const theirs = (id) => claimed.has(id) && !waiting?.has(id);
  return (places) => places.filter((place) => !theirs(osmListingIdFromRef(place.place_id))
    && !spoken.some((one) => metersApart(one.center, { lat: place.latitude, lng: place.longitude }) < SAME_PLACE_M && namesAgree(one.name, place.name)));
}

/**
 * Places open now, in order: the nearest group first, in it a business's own hours before listed ones, places we know a
 * little more about before the others, and among equals another order each day. Money never has a say in it.
 *
 * @returns {Promise<{ ideas: object[], nearest: { idea: object, why: string }|null, known: boolean, unread: boolean }>}
 *   `nearest`: what comes closest when nothing fits. `known`: false when we know no place to eat around there.
 *   `unread`: the list, or its farther part, couldn't be read, so finding nothing more would say nothing.
 * @throws when our own businesses can't be read: which listings are theirs, and whom the person blocked, isn't known then
 */
async function toEat({ user, where, now, opens = null, shown = [], until }) {
  const enough = shown.length + 2;
  const [{ ideas: businesses, spoken }, ex] = await Promise.all([foodBusinesses(user, where, now, opens, enough), exclusions.current()]);
  const { age, places, fitting, unread } = await listedToEat(where, now, enough, besides(spoken, ex), until).catch((err) => {
    if (!businesses.length) throw err;
    return { age: { day: null }, places: [], fitting: [], unread: true };
  });
  const day = now.toISODate();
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
    ideas: ideas.map(({ idea }) => idea), unread,
    nearest: ideas.length || unread ? null : await nearestToEat(places, { where, now, age }),
    known: ideas.length > 0 || places.length > 0 || spoken.length > 0,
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

/** Parks and trails, in the same order, for weather that fits (weather.js): { ideas, unread } as toEat's. */
async function toWalk({ where, now, weather, shown = [], until }) {
  const age = await listAge(now);
  const day = now.toISODate();
  const { fitting, unread } = await reaching(shown.length + 2, async (meters) => ({
    // Most parks list no hours and are there in daylight; one that does must be open, unless nobody has touched them in years.
    fitting: await notHidden((await withHours(where, now, meters, WANTED.park))
      .filter((place) => !place.hours || untouched(place, now) || (place.hours.open && longEnough(place.hours.until, now))).slice(0, CHECKED_AT_ONCE)),
  }), until);
  const ideas = fitting.map((place) => {
    const { facts } = factsFor(place, 'outdoors', null, where.timeZone);
    return {
      group: groupAt(place.distance_m), more: facts.length > 0,
      idea: placeIdea(place, {
        where, now, age, facts: [weather.lightText, weather.dryText, ...facts],
        source: { line: `${age.day ? `Listed as of ${age.day}. ` : ''}Weather read at ${weather.readAt}.`, credit: `${OSM.credit}. Weather: ${weather.credit}`, url: OSM.url },
        hideAfter: earliest(now.plus({ hours: 1 }), weather.until, beforeClosing(place.hours?.until)),
      }),
    };
  }).sort((a, b) => a.group - b.group || Number(b.more) - Number(a.more) || shuffle(day, a.idea.id).localeCompare(shuffle(day, b.idea.id)));
  return { ideas: ideas.map(({ idea }) => idea), unread };
}

async function toRead({ where, now }) {
  if (!BY_LISTED_HOURS) return [];
  const age = await listAge(now);
  if (age.stale) return [];
  const open = (await withHours(where, now, GROUPS_M[2], WANTED.library))
    .filter((place) => place.hours?.open && longEnough(place.hours.until, now)).slice(0, 5);
  return (await notHidden(open)).map((place) => placeIdea(place, {
    where, now, age, source: hoursLine(age), facts: [place.hours.untilText, ...factsFor(place, 'study_group', null, where.timeZone).facts],
    hideAfter: earliest(now.plus({ hours: 1 }), beforeClosing(place.hours.until)),
  }));
}

const sameName = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const VENUES = new Set(['library', 'community_centre', 'cafe', 'restaurant', 'pub', 'bar']);

/**
 * Where calendars say their events are, on our map: Map text → place, for those found without a doubt. One read for all.
 * The name must be one place's alone within ten miles, and, since every county has a Memorial Park, the rest of what the
 * calendar wrote must say the same house number or the same town.
 * @param {string[]} texts  "Vancouver Community Library, 901 C St, Vancouver"
 */
async function placesNamed(texts, point) {
  const asked = new Map(texts.map((text) => [text, sameName(text.split(',')[0])]).filter(([, name]) => name.length >= 4));
  if (!asked.size) return new Map();
  const names = new Set(asked.values());
  const around = await listed(point, GROUPS_M[2], (tags) => (VENUES.has(tags.amenity) || tags.leisure === 'park') && names.has(sameName(tags.name)));
  const kept = await notHidden(around);
  const found = new Map();
  for (const [text, name] of asked) {
    const same = kept.filter((place) => sameName(place.name) === name);
    if (same.length !== 1) continue;
    const rest = ` ${sameName(text.split(',').slice(1).join(' '))} `;
    const number = /^\d+\w?\b/.exec(same[0].address || '')?.[0];
    const town = placeInfo(placeAt(same[0].latitude, same[0].longitude))?.name;
    if ((number && rest.includes(` ${number.toLowerCase()} `)) || (town && rest.includes(` ${sameName(town)} `))) found.set(text, same[0]);
  }
  return found;
}

module.exports = { toEat, toWalk, toRead, placesNamed, BY_LISTED_HOURS, openStretch, groupAt, clockOf, GROUPS_M };
