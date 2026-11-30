'use strict';

// Pulse, reinvented, phase 1: the one map and the strip "Alive right now" (coord CONTRACT 6b and 6c,
// GET /api/reinvented/map and /strip), for a reader whose `pulse_reinvented` switch is on (routes/reinvented.js).
//
// Like the list (list.js), nothing here decides who may see what. Rings come from today's Moments map
// (momentStore.mapRings) and people rings (peopleRings), marks from today's post map (feedService.getMapFeed, Place),
// tickets from today's plan pins (plans/planMap.planPins: the Plans map's own rules, its area points, its `plans`
// flag), guess spots from momentGuess. This file picks among them by time and puts them in one answer.

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const feedService = require('../feedService');
const store = require('../moments/momentStore');
const momentMedia = require('../moments/momentMedia');
const momentGuess = require('../moments/momentGuess');
const { planPins } = require('../plans/planMap');
const { timezoneFromCoordinates } = require('../../utils/timezone');
const { haversineMeters } = require('../../utils/trustState');
const logger = require('../../utils/logger');
const list = require('./list');
const postStudio = require('./postStudio');
const filtersOf = require('./filters');

const TIMES = ['live', 'today', 'week', 'all', 'tonight', 'weekend'];
const BACK = ['today', 'week', 'all'];
const FORWARD = ['tonight', 'weekend'];
const MAX_MARKS = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
const STRIP_MILES = 25;
const MAX_LIVE_HERE = 10;
const MAX_PLANS_SOON = 10;
const MAX_PEOPLE = 20;
const FALLBACK_ZONE = 'America/Los_Angeles';

/** A read that may fail without failing the answer: its part is left empty and the failure logged. */
function orEmpty(read, what, empty = []) {
  return read.catch((error) => {
    logger.warn(`reinvented.${what}_failed`, { error: error.message });
    return empty;
  });
}

/** When the time row's back views start (ms), at the place's own midnight for `today`; null for no limit. */
function backSince(time, box, now = Date.now()) {
  if (time === 'week') return now - 7 * DAY_MS;
  if (time !== 'today') return null;
  const zone = timezoneFromCoordinates((box.south + box.north) / 2, (box.west + box.east) / 2, FALLBACK_ZONE);
  return DateTime.fromMillis(now, { zone }).startOf('day').toMillis();
}

// How many people one read may name; a reader with more connections is matched plan by plan instead.
const MAX_NAMED = 400;

/**
 * A business's plan only when someone the reader knows is going (CONTRACT 6g): the reader or one of their connections
 * is in it (accepted). Never paid placement: what is kept keeps Plans' own order. The open business plans those people
 * are in are read at once, beside Plans' own reads, so the map waits for no extra round.
 */
function knownGoing(userId) {
  const read = store.connectionIds(userId).then(async (known) => {
    const people = new Set([String(userId), ...known]);
    if (people.size > MAX_NAMED) return { people, ids: null };
    const { data, error } = await supabaseAdmin.from('PlanRequest')
      .select('post_id, plan:Plan!inner(business_user_id, status)')
      .in('user_id', [...people]).eq('status', 'accepted')
      .eq('plan.status', 'open').not('plan.business_user_id', 'is', null)
      .limit(2000);
    if (error) throw new Error(`Failed to load who is going: ${error.message}`);
    return { people, ids: new Set((data || []).map((row) => row.post_id)) };
  }).catch((error) => {
    // Without it no business's plan is shown; everyone else's plans are.
    logger.warn('reinvented.known_going_failed', { error: error.message });
    return { people: new Set(), ids: new Set() };
  });
  return async (plans) => {
    const { people, ids } = await read;
    if (ids) return ids;
    const { data, error } = await supabaseAdmin.from('PlanRequest').select('post_id, user_id')
      .in('post_id', plans.map((plan) => plan.post_id)).eq('status', 'accepted');
    if (error) throw new Error(`Failed to load who is going: ${error.message}`);
    return new Set((data || []).filter((row) => people.has(String(row.user_id))).map((row) => row.post_id));
  };
}

/** Plans' pins for Pulse: a business's only when someone the reader knows is going, with the reason it is there. */
async function pulsePins(user, box, window) {
  const pins = await planPins(user, box, { window, more: '1', biz: '1' }, { businessPlans: knownGoing(user.id) });
  return pins.map((pin) => (pin.business
    ? { ...pin, why: pin.viewer_role === 'guest' ? "You're in" : 'Someone you know is going' }
    : pin));
}

/** The plan pins for the time row: Plans' own windows; `tonight` is today's plans still on at 5 pm or later. */
async function ticketsFor(user, box, time) {
  if (BACK.includes(time)) return [];
  const window = time === 'weekend' ? 'weekend' : 'today';
  const pins = await pulsePins(user, box, window);
  if (time !== 'tonight') return pins;
  return pins.filter((pin) => {
    const zone = pin.timezone || FALLBACK_ZONE;
    const fivePm = DateTime.now().setZone(zone).set({ hour: 17, minute: 0, second: 0, millisecond: 0 }).toMillis();
    return Date.parse(pin.ends_at) > fivePm;
  });
}

/**
 * The Moments their authors kept as posts that stay ("Keep this?", CONTRACT 6b and 6d) in the box, where the reader's
 * own canSee allows them (store.shownKept), each drawn once: a live one is a ring where the rings show it (live, and
 * the reader's own in the back views), so `kept` holds the ended ones and, in the back views, others' live ones.
 * `since` limits them to the back views' window. Newest first, as the list carries them.
 */
async function keptIn(userId, box, time, since) {
  const back = BACK.includes(time);
  const found = await store.shownKept(userId, { box });
  await store.markOwn(found.map(({ row }) => row), userId);
  const entries = found
    .filter(({ row }) => store.momentState(row) === 'ended' || (back && !store.isOwn(row, userId)))
    .filter(({ row }) => since == null || Date.parse(store.shownAt(row)) >= since)
    .slice(0, MAX_MARKS);
  if (!entries.length) return [];
  // Each kept Moment's small thumbnail (PHASE-6 L, CONTRACT 11c) is signed beside its own read: the map stays one round.
  const thumbKeys = entries.map(({ row }) => store.meta(row).media?.thumb_key || null);
  const [moments, thumbs] = await Promise.all([
    store.serializeMoments(entries.map(({ row }) => row), userId, { keptPosts: true }),
    keptThumbs(thumbKeys),
  ]);
  return moments.map((moment, index) => ({
    id: moment.id, latitude: entries[index].point.latitude, longitude: entries[index].point.longitude, moment,
    preview: keptPreview(moment, thumbKeys[index], thumbs),
  }));
}

/** The kept Moments' thumbnails, signed as a ring's are; a failure leaves every pin its face. */
async function keptThumbs(keys) {
  const wanted = keys.filter(Boolean);
  if (!wanted.length) return new Map();
  try {
    return await momentMedia.signedLinks(undefined, wanted);
  } catch (error) {
    logger.warn('pulse.map.kept_preview_links_failed', { error: error.message });
    return new Map();
  }
}

/**
 * A kept Moment's pin picture (CONTRACT 11c), the shape of a ring's `preview`. Nothing the reader may not see: the
 * reader's own answer for this Moment decides, so where it carries no picture (or no words, for a text card) the pin is
 * the face, as before.
 */
function keptPreview(moment, key, thumbs) {
  if (!moment) return null;
  if (moment.kind === 'text') {
    return moment.text == null ? null : { moment_id: moment.id, kind: 'text', thumb_url: null, background: moment.background || 'teal' };
  }
  if (!moment.media_url) return null;
  const link = key ? thumbs.get(key) || null : null;
  return link ? { moment_id: moment.id, kind: moment.kind, thumb_url: link, background: null } : null;
}

/** A post on the map: its shown point, whether it is a Heads-up, and the post as the list carries it. */
function markOf(post) {
  const { distance_meters: _distance, ...shown } = post;
  return {
    id: post.id, latitude: post.latitude, longitude: post.longitude, heads_up: post.post_type === 'alert', post: shown,
  };
}

/**
 * The map's answer narrowed by a request's filters (CONTRACT 10a): rings, kept Moments and guess spots by the Moments'
 * tests, marks by the posts' (Heads-ups always), tickets by `kinds` and the `room` state (a pin says nothing of who hosts
 * or when it was made, so `from` and `since` leave tickets as Plans shows them).
 */
async function filtered(answer, userId, filters) {
  const people = filters.from === 'connections'
    ? new Set([String(userId), ...(await store.connectionIds(userId)).map(String)])
    : null;
  const tests = filtersOf.testsFor(filters, { chips: list.CHIPS, people, forMap: true });
  const after = (at) => tests.since == null || Date.parse(at || '') > tests.since;
  const moment = (authorId, at, audience = null) => tests.moments && tests.byPerson(authorId) && after(at)
    && (audience == null || tests.byAudience(audience));
  // Rings were narrowed to the audience as they were read (mapFor); a guess spot is a Moment for people nearby only.
  const spots = filters.shared === 'connections' ? [] : answer.guess_spots;
  const plans = (!filters.kinds || filters.kinds.includes('plans')) && (!filters.state || filters.state.includes('room'));
  return {
    ...answer,
    rings: answer.rings.filter((ring) => moment(ring.author?.id, ring.newest_at)),
    marks: answer.marks.filter((mark) => tests.post(mark.post)),
    tickets: plans ? answer.tickets.filter((pin) => !filters.state || pin.is_full === false) : [],
    kept: answer.kept.filter((entry) => moment(entry.moment?.author?.id, entry.moment?.share_at || entry.moment?.created_at,
      entry.moment?.audience || 'nearby')),
    guess_spots: spots.filter((spot) => moment(spot.author?.id, spot.created_at)),
    ...filtersOf.echo(filters),
  };
}

/** GET /api/reinvented/map for `user` (CONTRACT 6b). `box` is checked by the route. */
async function mapFor(user, box, { time = 'live', filters = null } = {}) {
  const userId = user.id;
  const forward = FORWARD.includes(time);
  const since = backSince(time, box);
  const [rings, posts, tickets, spots, heights, float, stamps, kept] = await Promise.all([
    forward ? [] : store.mapRings(userId, box, filters?.shared === 'connections'
      ? { keep: (row) => row.audience === 'connections' } : {}),
    // Read at every time: tonight and the weekend keep its Heads-ups (CONTRACT 10a, safety notices always show).
    feedService.getMapFeed({ userId, surface: 'place', ...box, limit: MAX_MARKS }),
    orEmpty(ticketsFor(user, box, time), 'map_tickets'),
    // Guess spots are live Moments, like the rings: none on a view of what is still to come (tonight, the weekend).
    forward ? [] : orEmpty(momentGuess.guessSpotsIn(userId, box), 'map_guess_spots'),
    store.heightsOn(user),
    store.floatOn(user),
    // A post made in the Studio shows its stamps (CONTRACT 6d), read alongside; a failed read only leaves them off.
    forward ? new Map() : orEmpty(postStudio.stampsInBox(box), 'map_stamps', new Map()),
    forward ? [] : orEmpty(keptIn(userId, box, time, since), 'map_kept'),
  ]);
  // Back: the reader's own Moments posted in the window (an ended Moment of someone else stays ended).
  const shownRings = BACK.includes(time)
    ? rings.filter((ring) => ring.mine && (since == null || Date.parse(ring.newest_at) >= since))
    : rings;
  // A Heads-up the live view shows is on the map at every time (CONTRACT 10a): tonight and the weekend hold only those,
  // and the back views keep one posted before their window.
  const headsUp = (post) => post.post_type === 'alert';
  const marks = postStudio.withStamps(posts, stamps)
    .filter((post) => post.latitude != null && post.longitude != null)
    .filter((post) => (forward ? headsUp(post) : since == null || headsUp(post) || Date.parse(post.created_at) >= since))
    .map(markOf)
    // Heads-ups first (drawn on top), then newest first, as the map reads them.
    .sort((a, b) => Number(b.heads_up) - Number(a.heads_up));
  const answer = {
    time,
    rings: shownRings,
    marks,
    tickets,
    kept,
    guess_spots: spots,
    heights_on: heights,
    float_on: float,
  };
  return filters ? filtered(answer, userId, filters) : answer;
}

/** GET /api/reinvented/strip for `user` (CONTRACT 6c): Live from here, plans starting soon, people you know. */
async function stripFor(user, { latitude = null, longitude = null } = {}) {
  const userId = user.id;
  const placeRead = list.readerPlace(userId, latitude, longitude);
  const peopleRead = store.connectionIds(userId)
    .then((ids) => store.peopleRings(userId, ids))
    .then((rings) => rings.sort((a, b) => Date.parse(b.newest_at) - Date.parse(a.newest_at)).slice(0, MAX_PEOPLE));
  const place = await placeRead;
  if (!place) {
    return { live_here: [], plans_soon: [], people: await orEmpty(peopleRead, 'strip_people') };
  }
  const bands = list.bandsUpTo(STRIP_MILES, null);
  const box = list.boxAround(place.latitude, place.longitude, STRIP_MILES * 1609.344);
  const liveRead = store.shownInBox(userId, box).then(async (entries) => {
    // The Live mark is checked again when each Moment is read (serializeMoments); this only skips the rest.
    const marked = entries.filter((entry) => store.meta(entry.row).taken_here === true)
      .map((entry) => ({
        entry,
        meters: haversineMeters(place.latitude, place.longitude, entry.point.latitude, entry.point.longitude),
      }))
      .filter(({ meters }) => Number.isFinite(meters) && meters <= STRIP_MILES * 1609.344)
      .sort((a, b) => Date.parse(store.shownAt(b.entry.row)) - Date.parse(store.shownAt(a.entry.row)))
      .slice(0, MAX_LIVE_HERE * 3);
    const moments = await store.serializeMoments(marked.map(({ entry }) => entry.row), userId);
    const now = Date.now();
    return moments
      .map((moment, index) => ({ moment, meters: marked[index].meters }))
      // Live only: a Moment says until when it is "Live from here" (`live_until`), and one shared later says null
      // (it was never live), which used to pass here and sit in the strip for its whole life.
      .filter(({ moment }) => moment.taken_here && Boolean(moment.live_until) && Date.parse(moment.live_until) > now)
      .slice(0, MAX_LIVE_HERE)
      .map(({ moment, meters }) => ({ band: bands[list.bandIndexOf(meters, bands)]?.band ?? null, moment }));
  });
  const soonRead = pulsePins(user, box, 'now')
    .then((pins) => pins.filter((pin) => haversineMeters(place.latitude, place.longitude, pin.latitude, pin.longitude)
      <= STRIP_MILES * 1609.344)
      .sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)))
      .slice(0, MAX_PLANS_SOON));
  const [liveHere, plansSoon, people] = await Promise.all([
    orEmpty(liveRead, 'strip_live'), orEmpty(soonRead, 'strip_plans'), orEmpty(peopleRead, 'strip_people'),
  ]);
  return { live_here: liveHere, plans_soon: plansSoon, people };
}

module.exports = { mapFor, stripFor, TIMES, BACK, FORWARD, backSince, keptThumbs, keptPreview };
