'use strict';

// Pulse, reinvented, phase 1: the one map and the strip "Alive right now" (coord CONTRACT 6b and 6c,
// GET /api/reinvented/map and /strip), for a reader whose `pulse_reinvented` switch is on (routes/reinvented.js).
//
// Like the list (list.js), nothing here decides who may see what. Rings come from today's Moments map
// (momentStore.mapRings) and people rings (peopleRings), marks from today's post map (feedService.getMapFeed, Place),
// tickets from today's plan pins (plans/planMap.planPins: the Plans map's own rules, its area points, its `plans`
// flag), guess spots from momentGuess. This file picks among them by time and puts them in one answer.
//
// The time row (founder, 2026-11-30): one rule for the map and its list (filters.timeRule). Live: posts of the last 24
// hours, every Moment still live, today's plans. Today / This week: what was posted since the place's midnight / in the
// last 7 days, everyone's Moments included. All time: everything. Tonight / This weekend: the events and plans on then.
// A Heads-up follows it like any other post.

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

const { TIMES } = filtersOf;
const BACK = ['today', 'week', 'all'];
const FORWARD = filtersOf.FORWARD_TIMES;
const MAX_MARKS = 200;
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

/** The time zone of a box's middle: Today, Tonight and This weekend are the place's own. */
function zoneOf(box) {
  return timezoneFromCoordinates((box.south + box.north) / 2, (box.west + box.east) / 2, FALLBACK_ZONE);
}

/** The time row's rule for a box (filters.timeRule): what it keeps of posts, Moments and events. */
function ruleFor(time, box, now = Date.now()) {
  return filtersOf.timeRule(time, zoneOf(box), now);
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
    // A hundred people a read, side by side: hundreds of ids in one made the request line too long.
    const data = await store.readInBatches([...people], (batch) => supabaseAdmin.from('PlanRequest')
      .select('post_id, plan:Plan!inner(business_user_id, status)')
      .in('user_id', batch).eq('status', 'accepted')
      .eq('plan.status', 'open').not('plan.business_user_id', 'is', null)
      .limit(2000), 'who is going');
    return { people, ids: new Set(data.map((row) => row.post_id)) };
  }).catch((error) => {
    // Without it no business's plan is shown; everyone else's plans are.
    logger.warn('reinvented.known_going_failed', { error: error.message });
    return { people: new Set(), ids: new Set() };
  });
  return async (plans) => {
    const { people, ids } = await read;
    if (ids) return ids;
    const planIds = [...new Set((plans || []).map((plan) => plan.post_id).filter(Boolean))];
    if (!planIds.length) return new Set();
    const data = await store.readInBatches(planIds, (batch) => supabaseAdmin.from('PlanRequest')
      .select('post_id, user_id').in('post_id', batch).eq('status', 'accepted').limit(1000), 'who is going');
    return new Set(data.filter((row) => people.has(String(row.user_id))).map((row) => row.post_id));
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
 * own canSee allows them (store.shownKept), each drawn once: a live one is a ring (the rings show every live Moment of
 * the time), so `kept` holds the ended ones, posted within the time like any post. Newest first, as the list carries them.
 */
async function keptIn(userId, box, rule) {
  const found = await store.shownKept(userId, { box });
  await store.markOwn(found.map(({ row }) => row), userId);
  const entries = found
    .filter(({ row }) => store.momentState(row) === 'ended' && filtersOf.momentInTime(store.shownAt(row), false, rule))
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

/** A post on the map: its shown point, whether it is a Heads-up, whether it stands for an area, and the post as the list carries it. */
function markOf(post) {
  const { distance_meters: _distance, ...shown } = post;
  const area = Boolean(shown.area || (shown.locationUnlocked === false && shown.location_precision !== 'exact_place'));
  return {
    id: post.id, latitude: post.latitude, longitude: post.longitude, heads_up: post.post_type === 'alert', area, post: shown,
  };
}

/**
 * The map's answer narrowed by a request's filters (CONTRACT 10a): rings, kept Moments and guess spots by the Moments'
 * tests, marks by the posts' (Heads-ups always), tickets by `kinds` and the `room` state (a pin says nothing of who hosts
 * or when it was made, so `from` and `since` leave tickets as Plans shows them).
 */
async function filtered(answer, userId, filters, { preloadedConnections = null } = {}) {
  const people = filters.from === 'connections'
    ? new Set([String(userId), ...(preloadedConnections ?? await store.connectionIds(userId)).map(String)])
    : null;
  const tests = filtersOf.testsFor(filters, { chips: list.CHIPS, people, forMap: true, self: userId });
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

/**
 * Balances marks across a 10x10 grid when merged posts exceed MAX_MARKS, so one dense city doesn't hide surrounding
 * towns while Heads-ups and the viewer's own posts (including made-up names) are always preserved first.
 */
function balanceMarks(marks, box, max, userId) {
  if (marks.length <= max) return marks;
  const self = String(userId || '');
  const priority = [];
  const rest = [];
  for (const mark of marks) {
    if (mark.heads_up || mark.post?.viewer_is_author === true || String(mark.post?.user_id || '') === self) {
      priority.push(mark);
    } else {
      rest.push(mark);
    }
  }
  if (priority.length >= max) return priority.slice(0, max);
  const latSpan = Math.max(box.north - box.south, 1e-6);
  const lngSpan = Math.max(box.east - box.west, 1e-6);
  const cells = new Map();
  for (const mark of rest) {
    const gx = Math.min(9, Math.max(0, Math.floor(((mark.longitude - box.west) / lngSpan) * 10)));
    const gy = Math.min(9, Math.max(0, Math.floor(((mark.latitude - box.south) / latSpan) * 10)));
    const key = `${gx},${gy}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(mark);
  }
  const picked = [...priority];
  const queues = [...cells.values()];
  for (let depth = 0; picked.length < max; depth += 1) {
    let added = false;
    for (const q of queues) {
      if (depth < q.length) {
        picked.push(q[depth]);
        added = true;
        if (picked.length >= max) break;
      }
    }
    if (!added) break;
  }
  return picked;
}

/** GET /api/reinvented/map for `user` (CONTRACT 6b). `box` is checked by the route. */
async function mapFor(user, box, { time = 'live', filters = null, lite = false } = {}) {
  const userId = user.id;
  const forward = FORWARD.includes(time);
  const rule = ruleFor(time, box);
  // Every Moment the reader may see that is still live and was posted within the time (each Moment, before the rings
  // group them, so a ring holds only the time's own and the list lists the same ones).
  const ringKeep = (row) => (filters?.shared !== 'connections' || row.audience === 'connections')
    && filtersOf.momentInTime(store.shownAt(row), true, rule);
  // Guess spots are a local game and stay off far-out views; live Moments and posts stay visible across every zoom.
  const wide = box.north - box.south > store.MAX_MAP_SPAN_DEGREES || box.east - box.west > store.MAX_MAP_SPAN_DEGREES;
  const wantsPosts = !filters?.kinds || filters.kinds.some((name) => list.CHIPS[name]?.posts);
  const wantsMoments = !forward && (!filters?.kinds || filters.kinds.includes('live')) && !filters?.state;
  const wantsTickets = !lite && (!filters?.kinds || filters.kinds.includes('plans'))
    && (!filters?.state || filters.state.includes('room'));
  const connectionsOnly = filters?.shared === 'connections';
  const postOpts = {
    userId, ...box, limit: MAX_MARKS, allowWide: true,
    includePlace: !connectionsOnly, includeConnections: true,
    ...(forward ? { postType: 'event' } : {}),
    ...(!forward && rule.since != null ? { createdAfter: new Date(rule.since - 60000).toISOString() } : {}),
  };
  const [rings, postFeed, tickets, spots, heights, float, stamps, kept, filterConnections] = await Promise.all([
    wantsMoments ? store.mapRings(userId, box, { keep: ringKeep, allowWide: true }) : [],
    // Read Place + readable Connections posts in one shared enrichment pass (skipping when filters exclude posts).
    wantsPosts ? feedService.getCombinedMapFeed(postOpts) : { posts: [], capped: false },
    wantsTickets ? orEmpty(ticketsFor(user, box, time), 'map_tickets') : [],
    // Guess spots are live Moments, like the rings: none on forward times, wide views, or connections-only.
    !lite && wantsMoments && !wide && !connectionsOnly ? orEmpty(momentGuess.guessSpotsIn(userId, box), 'map_guess_spots') : [],
    lite ? false : store.heightsOn(user),
    lite ? false : store.floatOn(user),
    // A post made in the Studio shows its stamps (CONTRACT 6d), read alongside; a failed read only leaves them off.
    !lite && wantsPosts && !forward ? orEmpty(postStudio.stampsInBox(box), 'map_stamps', new Map()) : new Map(),
    !lite && wantsMoments ? orEmpty(keptIn(userId, box, rule), 'map_kept') : [],
    filters?.from === 'connections' ? store.connectionIds(userId) : null,
  ]);
  // Posts within the time (Live: the last 24 hours; Tonight and the weekend: events on then), Heads-ups like any other.
  const stamped = postStudio.withStamps(postFeed.posts, stamps);
  const rawEntries = [];
  for (const post of stamped) {
    if (post.latitude == null || post.longitude == null) continue;
    if (!filtersOf.postInTime(post, rule)) continue;
    rawEntries.push({ mark: markOf(post), ms: Date.parse(post.created_at || '') || 0 });
  }
  // Heads-ups first (drawn on top), then newest first, as the map reads them.
  rawEntries.sort((a, b) => Number(b.mark.heads_up) - Number(a.mark.heads_up) || b.ms - a.ms);
  const tsById = rawEntries.length > MAX_MARKS ? new Map(rawEntries.map((e) => [e.mark.id, e.ms])) : null;
  const trimMarks = (list) => {
    const balanced = balanceMarks(list, box, MAX_MARKS, userId);
    return balanced.length < list.length
      ? balanced.sort((a, b) => Number(b.heads_up) - Number(a.heads_up) || (tsById?.get(b.id) || 0) - (tsById?.get(a.id) || 0))
      : balanced;
  };
  const answer = {
    time,
    rings,
    marks: filters ? rawEntries.map((e) => e.mark) : trimMarks(rawEntries.map((e) => e.mark)),
    tickets,
    kept,
    guess_spots: spots,
    heights_on: heights,
    float_on: float,
  };
  if (!filters) return answer;
  const narrowed = await filtered(answer, userId, filters, { preloadedConnections: filterConnections });
  return { ...narrowed, marks: trimMarks(narrowed.marks) };
}

/**
 * The map's answer with nothing on it, in the shape `mapFor` gives (routes/reinvented.js: an iPhone build that frames its
 * own pins is given none far out).
 */
async function emptyFor(user, { time = 'live', filters = null } = {}) {
  const [heights, float] = await Promise.all([store.heightsOn(user), store.floatOn(user)]);
  return {
    time, rings: [], marks: [], tickets: [], kept: [], guess_spots: [], heights_on: heights, float_on: float,
    ...(filters ? filtersOf.echo(filters) : {}),
  };
}

/**
 * The Sky (share later): the caller's own Moments waiting for their time, soonest first, as on the Moments map
 * (GET /api/moments/map `scheduled`), which the new Pulse doesn't read. Never anyone else's; only while the Sky is on.
 */
async function waitingToShare(user) {
  if (!(await store.skyOn(user))) return [];
  return store.ownScheduledMoments(user.id);
}

/**
 * GET /api/reinvented/strip for `user` (CONTRACT 6c): Live from here, plans starting soon, people you know, and the
 * person's own Moments that share later.
 */
async function stripFor(user, { latitude = null, longitude = null } = {}) {
  const userId = user.id;
  const placeRead = list.readerPlace(userId, latitude, longitude);
  // Made safe where it starts: the place is read before anything waits on this, and a failure in between, with nothing
  // waiting on it, stopped the server.
  const peopleRead = orEmpty(store.connectionIds(userId)
    .then((ids) => store.peopleRings(userId, ids))
    .then((rings) => rings.sort((a, b) => Date.parse(b.newest_at) - Date.parse(a.newest_at)).slice(0, MAX_PEOPLE)), 'strip_people');
  const waitingRead = orEmpty(waitingToShare(user), 'strip_scheduled');
  const place = await placeRead;
  if (!place) {
    return { live_here: [], plans_soon: [], people: await peopleRead, scheduled: await waitingRead };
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
  const [liveHere, plansSoon, people, scheduled] = await Promise.all([
    orEmpty(liveRead, 'strip_live'), orEmpty(soonRead, 'strip_plans'), peopleRead, waitingRead,
  ]);
  return { live_here: liveHere, plans_soon: plansSoon, people, scheduled };
}

module.exports = {
  mapFor, emptyFor, stripFor, pulsePins, TIMES, BACK, FORWARD, ruleFor, zoneOf, keptThumbs, keptPreview, balanceMarks,
};
