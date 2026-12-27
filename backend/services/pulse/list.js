'use strict';

// Pulse, reinvented, phase 1: the one list (coord CONTRACT section 6a, GET /api/reinvented/list). Moments that fade
// and posts that stay, mixed, for a reader whose `pulse_reinvented` switch is on (routes/reinvented.js checks it).
//
// Nothing here decides who may see what. Posts come from feedService.getListFeed, the same reads, scopes, mutes,
// blocks, hides and place rules as today's Pulse lists (Connections for Close circle, Place for Around me); Moments
// from momentStore (canSee, reports, the home rules, guess-the-spot hiding), as the map and the rings read them.
// This file only mixes the two, in the order the reach asks for, and says each item's distance band.
//
// Close circle: newest first. Around me: by band, nearest band first, newest first inside a band. A band is the
// distance from the reader's place to the point everyone sees, and nothing finer leaves this file: a post's
// `distance_meters` is taken off, and the reader's own point is never sent.
//
// Phase 6 (CONTRACT 11): with the map's box the list is what the map shows there (the map's own reads), nearest the box's
// middle first; with `no_place` the reader's own and connections' posts and Moments without a place follow as one more band.
// Around me's first page also says how many there are (`no_place_count`, and `no_place_count_more` past the cap; 2026-11-29),
// counted by the same read that lists them, so the apps can offer them in one row at the list's end.
//
// The small list in the published order (founder, 2026-12-21): with `order=place` the box's items come as Around me lists
// them, by band from the reader's place and newest first inside a band, so moving the map no longer reshuffles them and
// opening the list keeps them where they are. Without it the box's order is as it was: the apps already installed
// scroll to the top after a tap on a pin, because that pin's row comes first there.
// `first` (the same day): the reader's own new post or Moment leads the list it went to, wherever it stands in it.
//
// The map's time row (founder, 2026-11-30): sent as `time`, the list keeps what the map draws for it (filters.timeRule),
// with the map's box or without it; a Heads-up follows What and the time like any other post.

const feedService = require('../feedService');
const logger = require('../../utils/logger');
const store = require('../moments/momentStore');
const momentPlace = require('../moments/momentPlace');
const businessMoments = require('../moments/businessMoments');
const { resolveLocation } = require('../context/locationResolver');
const { postScopeAccess } = require('./readAccess');
const postStudio = require('./postStudio');
const filtersOf = require('./filters');
const { haversineMeters } = require('../../utils/trustState');
const { timezoneFromCoordinates } = require('../../utils/timezone');

const MILE = 1609.344;
const REACHES = ['close', 'around'];
const MAX_MILES = 25;
// The bands of Around me, nearest first: their keys, how far each reaches (miles) and their words ("town" says the
// reader's town).
const BANDS = [
  { band: 'street', miles: 0.25, label: 'Your street' },
  { band: 'town', miles: 1, label: null },
  { band: '2', miles: 2, label: '2 mi' },
  { band: '5', miles: 5, label: '5 mi' },
  { band: '10', miles: 10, label: '10 mi' },
  { band: '25', miles: 25, label: '25 mi' },
];

// Each chip is a kind today's Pulse already has (CONTRACT 6a). `moments`: whether Moments are in it; `posts`: the
// getListFeed options that pick its posts, or null for none.
const CHIPS = {
  all: { moments: true, posts: {} },
  live: { moments: true, posts: null },
  // Posts: every post that stays (the original Pulse), whatever its type; no Moment. A filter kind only: it is never
  // in an answer's `chips` (POST_CHIPS), so the apps people already have list the kinds they know.
  posts: { moments: false, posts: {} },
  // Learn: answered Asks and Local Updates (LEAD-2, 02:28: the Studio's Learning is today's Local Update).
  learn: {
    moments: false,
    posts: { postTypes: ['ask_local', 'local_update'], keep: (post) => post.post_type === 'local_update' || post.resolution === 'answered' },
  },
  spots: { moments: false, posts: { postTypes: ['share', 'recommendation'] } },
  ask: { moments: false, posts: { postTypes: ['ask_local'], keep: (post) => post.resolution !== 'answered' } },
  plans: { moments: false, posts: { postTypes: ['event'] } },
  sports: { moments: false, posts: { keep: (post) => post.topic === 'sports' } },
};
const CHIP_NAMES = Object.keys(CHIPS);

// The kinds above as the database tests them. A read that asks for one goes straight to its posts; tested here alone, a
// kind few posts are was looked for among all the others, round after round. `keep` still has the last word.
const KIND_SQL = {
  learn: 'post_type.eq.local_update,and(post_type.eq.ask_local,resolution.eq.answered)',
  spots: 'post_type.in.(share,recommendation)',
  ask: 'and(post_type.eq.ask_local,or(resolution.is.null,resolution.neq.answered))',
  plans: 'post_type.eq.event',
  sports: 'topic.eq.sports',
};

/** getListFeed's `where` for posts of any of these kinds, or null when one of them holds every post. */
function whereKinds(kinds) {
  const tests = kinds.filter((name) => CHIPS[name].posts).map((name) => KIND_SQL[name]);
  if (!tests.length || tests.some((test) => !test)) return null;
  return (query) => query.or(tests.join(','));
}

const END_LINES = {
  close: 'Caught up on your connections. Keep exploring?',
  around: 'Caught up around you. Keep exploring?',
};
// The map's box (CONTRACT 11a): the last page's words, and how many posts the map draws at most (its own cap, map.js).
const BOX_END = "That's everything on the map here.";
const MAP_CAP = 200;
// Without a place (CONTRACT 11b): the band they follow under, and how many of each (posts, Moments) at most.
const NO_PLACE_BAND = { band: 'no_place', label: 'Without a place' };
// The box in the published order: what the map shows farther from the reader's place than the last band reaches.
const BEYOND_BAND = { band: 'beyond', label: `Over ${MAX_MILES} mi` };
const MAX_NO_PLACE = 100;
// Nobody meets an empty Pulse (2026-11-30): Around me with fewer things than this is followed by up to ELSEWHERE_MAX of
// Explore's, under this band.
const THIN = 3;
const ELSEWHERE_MAX = 10;
const ELSEWHERE_BAND = { band: 'elsewhere', label: 'Alive elsewhere · Explore' };
// With nothing near at all, the band is filled up to this many, and where Explore has nothing it says what it holds.
const OTHER_TOWNS_MAX = 20;
const OTHER_TOWNS_LABEL = 'New in other towns';

// How many reads of each kind one page may take when the reads keep coming back with nothing to show.
const MAX_ROUNDS = 4;
// How many posts Around me's first page reads in one go across the whole reach: a place with no more posts than this
// opens from that one read (cutWhole).
const WHOLE_READ = 60;

function fail(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

// ─── Order ─────────────────────────────────────────────────────────────────

// A time in microseconds since the epoch (PostgREST times carry microseconds), so two in one millisecond still order.
function micros(value) {
  const text = String(value || '');
  const millis = Date.parse(text.replace(/\.\d+/, ''));
  if (Number.isNaN(millis)) return 0;
  const fraction = /\.(\d+)/.exec(text)?.[1] || '';
  return millis * 1000 + Number(fraction.padEnd(6, '0').slice(0, 6));
}

// Newest first, then by id: the order every part of the list follows, and what its cursor names.
function newerFirst(a, b) {
  if (a.key.at !== b.key.at) return b.key.at - a.key.at;
  return a.key.id < b.key.id ? 1 : a.key.id > b.key.id ? -1 : 0;
}

/** Whether `key` comes after `mark` in newerFirst order (strictly below it). */
function below(key, mark) {
  if (!mark) return true;
  if (key.at !== mark.at) return key.at < mark.at;
  return key.id < mark.id;
}

// ─── The cursor ────────────────────────────────────────────────────────────

function encodeCursor(state) {
  return Buffer.from(JSON.stringify({ v: 1, ...state })).toString('base64url');
}

/** The map's box as a cursor names it (CONTRACT 11a), or null without one. */
function boxSignature(box) {
  return box ? [box.south, box.west, box.north, box.east].map((n) => Number(n).toFixed(6)).join(',') : null;
}

function decodeCursor(text, { reach, miles, chip, circle = null, filters = null, box = null, noPlace = false, order = null }) {
  if (text == null || text === '') return null;
  let state;
  try {
    state = JSON.parse(Buffer.from(String(text), 'base64url').toString('utf8'));
  } catch {
    state = null;
  }
  const sameAsk = state && state.v === 1 && state.r === reach && state.mi === miles && state.c === chip
    && (state.ci || null) === (circle || null) && (state.f || null) === filtersOf.signature(filters)
    && (state.x || null) === boxSignature(box) && Boolean(state.np) === Boolean(noPlace) && (state.o || null) === order;
  // The map's box (CONTRACT 11a) and the part without a place (11b) go on from a mark of their own.
  if (sameAsk && state.z === 'box' && box) {
    const key = state.k;
    if (key == null || (Number.isFinite(order ? key.b : key.d) && Number.isFinite(key.at) && typeof key.id === 'string')) {
      return { stage: 'box', key: key ?? null, near: Boolean(state.nr) };
    }
  }
  if (sameAsk && state.z === 'np' && noPlace) {
    const mark = state.m;
    if (mark == null || (Number.isFinite(mark.at) && typeof mark.id === 'string')) return { stage: 'np', mark: mark ?? null };
  }
  if (box || state?.z) throw fail(400, 'INVALID_CURSOR', 'This list has changed. Pull to refresh.');
  const band = state?.b;
  if (!sameAsk || !Number.isInteger(band) || band < 0 || band >= BANDS.length) {
    throw fail(400, 'INVALID_CURSOR', 'This list has changed. Pull to refresh.');
  }
  const mark = state.m;
  if (mark != null && !(Number.isFinite(mark.at) && typeof mark.id === 'string')) {
    throw fail(400, 'INVALID_CURSOR', 'This list has changed. Pull to refresh.');
  }
  const posts = state.p;
  if (!(posts == null || posts === 'done' || (typeof posts?.createdAt === 'string' && typeof posts?.id === 'string'))) {
    throw fail(400, 'INVALID_CURSOR', 'This list has changed. Pull to refresh.');
  }
  return { band, posts, mark, business: businessMark(state.bz) };
}

// ─── Business Moments among people's things ────────────────────────────────

// At most one Business Moment for this many things people posted, and never ahead of all of them.
const PEOPLE_PER_BUSINESS = 5;

const isBusinessItem = (item) => item.type === 'moment' && businessMoments.isBusinessMomentRow(item.row);

/** Where the Business Moments go on, from a cursor: things by people since the last one (`n`) and the last one (`k`). */
function businessMark(state) {
  const n = Number.isInteger(state?.n) && state.n > 0 ? Math.min(state.n, PEOPLE_PER_BUSINESS) : 0;
  const k = state?.k;
  return { n, k: Number.isInteger(k?.b) && Number.isFinite(k?.at) && typeof k?.id === 'string' ? { b: k.b, at: k.at, id: k.id } : null };
}

/**
 * `items` (what people posted, in the list's order) with the Business Moments set in among them: one after every
 * PEOPLE_PER_BUSINESS, in the order given. Business Moments are kept out of the reads that page by time and band, and
 * set in only here, so moving one down never moves where the list goes on. A list that ends with fewer than that many
 * things, and no Business Moment yet, ends with one.
 *
 * `n`: things by people since the last Business Moment; `placed`: whether the list has one already; `done`: whether the
 * list ends here; `fits(business, item)`: whether a Business Moment may follow that item; `set(business, item)`: the
 * Business Moment as listed after it (`item` null: first in a list that holds nothing else).
 */
function amongPeople(items, business, { n = 0, placed = false, done = true, fits = () => true, set }) {
  const left = [...business];
  const out = [];
  const taken = [];
  let since = n;
  let last = null;
  const take = () => {
    const item = left.shift();
    out.push(set(item, last));
    taken.push(item);
    since = 0;
  };
  for (const item of items) {
    out.push(item);
    // A Pantopus-wide notice isn't a person's.
    if (item.post?.is_global_pin) continue;
    last = item;
    since += 1;
    if (since >= PEOPLE_PER_BUSINESS && left.length && fits(left[0], item)) take();
  }
  if (done && left.length && (since >= PEOPLE_PER_BUSINESS || (!placed && !taken.length))) take();
  return { items: out, taken, n: Math.min(since, PEOPLE_PER_BUSINESS) };
}

// ─── Bands ─────────────────────────────────────────────────────────────────

/** The bands up to `miles` (the last one cut at `miles`), each with its inner and outer edge in metres. */
function bandsUpTo(miles, townLabel) {
  const out = [];
  let inner = 0;
  for (const band of BANDS) {
    if (inner >= miles) break;
    const outer = Math.min(band.miles, miles);
    const cut = outer < band.miles;
    out.push({
      band: cut ? String(miles) : band.band,
      label: cut ? `${miles} mi` : band.label || townLabel,
      innerM: inner * MILE,
      outerM: outer * MILE,
    });
    inner = outer;
  }
  return out;
}

function bandIndexOf(meters, bands) {
  const index = bands.findIndex((band) => meters <= band.outerM);
  return index === -1 ? null : index;
}

function boxAround(latitude, longitude, meters) {
  const latDelta = meters / 111000;
  // Near a pole the cosine goes to nothing (and the division to infinity, a box no read accepts): held to a fifth, and
  // the box to the map's own edges.
  const lngDelta = Math.min(180, meters / (111000 * Math.max(0.2, Math.cos(latitude * Math.PI / 180))));
  return {
    south: Math.max(-90, latitude - latDelta), north: Math.min(90, latitude + latDelta),
    west: Math.max(-180, longitude - lngDelta), east: Math.min(180, longitude + lngDelta),
  };
}

// ─── One part of the list ──────────────────────────────────────────────────

/**
 * One part of the list (all of Close circle, or one band of Around me), from its cursor: up to `room` items, newest
 * first, mixing the posts `readPosts(cursor, limit)` reads (getListFeed, a page at a time) with `moments` (all of the
 * part's Moments, already newest first, as items). A Moment is taken only once the posts read so far reach down to
 * it, so no post newer than it can still be missing. Returns the items and where the part goes on.
 */
async function partPage({ readPosts, moments, posts: postCursor, mark, room, pinsLead = false }) {
  let cursor = postCursor;
  let momentMark = mark;
  const taken = [];
  for (let round = 0; round < MAX_ROUNDS && taken.length < room; round++) {
    let postItems = [];
    let floor = null;
    let read = null;
    if (readPosts && cursor !== 'done') {
      read = await readPosts(cursor, room - taken.length);
      postItems = read.posts.map((post) => ({
        type: 'post',
        // A global pin (a Pantopus-wide notice, first page only) and a pinned post (Close circle lists them first, as
        // today's Connections does) lead the part. In Close circle (`pinsLead`) the feed reads every pinned post before
        // any other, on a later page too: one that didn't fit the first page still leads there. Given its own time on
        // page two, it was sorted in among the Moments and posts of that page, or shown again.
        key: {
          at: post.is_global_pin || (post.is_pinned && (!cursor || pinsLead)) ? Number.MAX_SAFE_INTEGER
            : micros(read.reachedAt?.get(post.id) || post.created_at),
          id: post.id,
        },
        reachedAt: read.reachedAt?.get(post.id) || post.created_at,
        post,
      }));
      // Below the point the posts were read down to there may still be posts: Moments wait above it.
      if (read.pagination?.hasMore && read.pagination.nextCursor) {
        floor = { at: micros(read.pagination.nextCursor.createdAt), id: read.pagination.nextCursor.id };
      }
    }
    const momentItems = moments.filter((item) => below(item.key, momentMark) && (!floor || !below(item.key, floor)));
    const merged = [...postItems, ...momentItems].sort(newerFirst).slice(0, room - taken.length);
    taken.push(...merged);

    // A global pin is never where the posts go on: the read after it starts from the top again (without the pins).
    const takenPosts = merged.filter((item) => item.type === 'post' && !item.post.is_global_pin);
    const takenMoments = merged.filter((item) => item.type === 'moment');
    if (takenMoments.length) momentMark = takenMoments[takenMoments.length - 1].key;
    if (read) {
      if (merged.filter((item) => item.type === 'post').length === postItems.length) {
        // Every post read is in: go on where the read stopped (it may have read past posts nobody may see).
        cursor = read.pagination?.hasMore && read.pagination.nextCursor ? read.pagination.nextCursor : 'done';
      } else if (takenPosts.length) {
        const last = takenPosts[takenPosts.length - 1];
        cursor = { createdAt: last.reachedAt, id: last.post.id };
      }
    }
    const postsDone = !readPosts || cursor === 'done';
    const momentsLeft = moments.some((item) => below(item.key, momentMark));
    if (postsDone && !momentsLeft) return { items: taken, posts: 'done', mark: momentMark, done: true };
    // Full, or the read came back with nothing new to show while posts are still to read: read on.
    if (taken.length >= room) break;
  }
  return { items: taken, posts: readPosts ? cursor : 'done', mark: momentMark, done: false };
}

// ─── Filters (CONTRACT 10a) ─────────────────────────────────────────────────

/** The post types a filter can hold (with the Heads-ups), to read fewer posts; null for any type. */
function postTypesFor(filters) {
  let types = null;
  if (filters.kinds) {
    const shapes = filters.kinds.map((name) => CHIPS[name].posts).filter(Boolean);
    types = shapes.some((posts) => !posts.postTypes) ? null : [...new Set(shapes.flatMap((posts) => posts.postTypes))];
  }
  const narrow = (allowed) => { types = types ? types.filter((type) => allowed.includes(type)) : allowed; };
  if (filters.state) {
    narrow([...(filters.state.includes('unanswered') ? ['ask_local'] : []), ...(filters.state.includes('room') ? ['event'] : [])]);
  }
  const forward = filters.time ? filtersOf.FORWARD_TIMES.includes(filters.time)
    : filters.when === 'tonight' || filters.when === 'weekend';
  if (forward) narrow(['event']);
  return types ? [...new Set(types)] : null;
}

/**
 * The list's shape for a request's filters: whether Moments are read, and the posts' types and test (no posts when the
 * filters want none), plus the tests themselves for the Moments. Reads only what the filters need: the reader's
 * connections for `from=connections`, the place's time zone for `when` and `time`.
 */
async function filteredShape(userId, filters, { placeRead }) {
  const needsZone = Boolean(filters.time) || (filters.when && filters.when !== 'now');
  const [ids, place] = await Promise.all([
    filters.from === 'connections' ? store.connectionIds(userId) : null,
    needsZone && placeRead ? placeRead.catch(() => null) : null,
  ]);
  const people = ids ? new Set([String(userId), ...ids.map(String)]) : null;
  const zone = place ? timezoneFromCoordinates(place.latitude, place.longitude, null) : null;
  const tests = filtersOf.testsFor(filters, { chips: CHIPS, people, zone, self: userId });
  const types = postTypesFor(filters);
  // The reads start at the time's start (Live: the last 24 hours), so a quiet window costs no rounds over older posts.
  const createdAfter = tests.rule?.since != null ? new Date(tests.rule.since).toISOString() : null;
  const posts = !tests.posts || (types && !types.length) ? null
    : {
      postTypes: types, keep: tests.post, where: filters.kinds ? whereKinds(filters.kinds) : null,
      ...(createdAfter ? { createdAfter } : {}),
    };
  return { tests, shape: { moments: tests.moments, posts } };
}

/** The Moments (entries or items, each with its `row`) a request's filters keep; all of them without filters. */
function keptByFilters(list, filtered) {
  if (!filtered) return list;
  return list.filter((entry) => filtered.tests.moment(entry.row, store.shownAt(entry.row), store.momentState(entry.row) === 'live'));
}

// ─── The list ──────────────────────────────────────────────────────────────

/**
 * The live Moments of a read and the Moments their authors kept as posts ("Keep this?", CONTRACT 6d), each once: a
 * kept one is listed after its end too, as a post that stays. A failed read of the kept ones leaves only them out.
 */
async function withKept(liveRead, keptRead) {
  const [live, kept] = await Promise.all([liveRead, keptRead.catch(() => [])]);
  const seenIds = new Set(live.map((entry) => entry.row.id));
  return [...live, ...kept.filter((entry) => !seenIds.has(entry.row.id))];
}

function momentItem(entry, bandIndex = null) {
  return { type: 'moment', key: { at: micros(store.shownAt(entry.row)), id: entry.row.id }, row: entry.row, bandIndex };
}

/** Where Around me is read from: the point the app sent, else the reader's home, then a saved place. */
async function readerPlace(userId, latitude, longitude) {
  if (latitude != null && longitude != null) return { latitude, longitude };
  const own = await resolveLocation(userId);
  return own.latitude == null || own.longitude == null ? null : { latitude: own.latitude, longitude: own.longitude };
}

/**
 * GET /api/reinvented/list for `userId` (CONTRACT 6a). `query`: { reach, miles, chip, latitude, longitude, cursor,
 * limit }, already checked by the route.
 *
 * Nobody meets an empty Pulse (founder, 2026-11-30): Around me's whole list on one page, with every kind and no filter,
 * holding fewer than THIN things (or no place at all: no home, no point sent, no saved place) is followed by Explore's
 * first page as one more band, "Alive elsewhere · Explore". Where nothing at all is near, the band is filled up with the
 * newest posts from other towns (2026-12-25): Explore holds only what its author chose for it, which can be nothing.
 * `needs_place` stays as it was, so the apps can still offer "See what's near me".
 */
async function listFor(userId, query) {
  const { reach = 'around', cursor = null, first = null } = query;
  const led = cursor ? leadOfCursor(cursor) : leadId(first);
  // Read beside the page, never after it.
  const leadRead = led && !cursor ? leadRow(userId, led, reach) : null;
  const page = await withShelf(userId, await listPage(userId, query), query);
  const lead = await leadRead;
  return led && (cursor || lead) ? ledPage(page, led, lead) : page;
}

/** `page`, followed by Explore's shelf when it is thin (listFor). */
async function withShelf(userId, page, query) {
  const { reach = 'around', chip = 'all', cursor = null, filters = null } = query;
  // The time row alone narrows nothing the shelf is for: Explore follows when what is here is thin. Not under Tonight or
  // This weekend: those list what is still to come, and Explore's Moments are live now.
  if (reach !== 'around' || cursor || chip !== 'all' || filtersOf.narrows(filters) || page.next_cursor
    || filtersOf.FORWARD_TIMES.includes(filters?.time)) return page;
  const local = page.count ?? page.items.length;
  if (local >= THIN) return page;
  return withElsewhere(userId, page, query);
}

/**
 * `page` with Explore's first page after its own items, under ELSEWHERE_BAND, and with nothing near the reader the newest
 * posts from other towns after those. What can't be read is left off: the list still answers.
 */
async function withElsewhere(userId, page, { latitude = null, longitude = null }) {
  // eslint-disable-next-line global-require
  const explore = require('./explore');
  const leftOff = (empty) => (error) => {
    logger.warn('reinvented.list_elsewhere_failed', { error: error.message });
    return empty;
  };
  const found = await explore.exploreFor(userId, { latitude, longitude }).catch(leftOff({}));
  const have = new Set(page.items.map((item) => item.id));
  const chosen = [...(found.followed || []), ...(found.picked || []), ...(found.items || [])]
    .filter((entry) => entry && !have.has(entry.id) && have.add(entry.id))
    .slice(0, ELSEWHERE_MAX)
    .map(({ why: _why, ...entry }) => entry);
  const newest = page.count || page.items.length ? []
    : await explore.newestElsewhere(userId, { latitude, longitude, room: OTHER_TOWNS_MAX - chosen.length, have }).catch(leftOff([]));
  if (!chosen.length && !newest.length) return page;
  const band = chosen.length ? ELSEWHERE_BAND : { ...ELSEWHERE_BAND, label: OTHER_TOWNS_LABEL };
  return {
    ...page,
    bands: [...page.bands, band],
    items: [...page.items, ...[...chosen, ...newest].map((entry) => ({ ...entry, band: band.band }))],
  };
}

// ─── The reader's own new item leads (2026-12-21) ──────────────────────────

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** `first` as an id, or null: anything else is no question at all, and never fails the list. */
function leadId(value) {
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null;
}

/** The id a cursor's list is led by, or null (decodeCursor checks the cursor itself). */
function leadOfCursor(text) {
  try {
    return leadId(JSON.parse(Buffer.from(String(text), 'base64url').toString('utf8')).fi);
  } catch {
    return null;
  }
}

/**
 * The reader's own live post or Moment `id`, as a row of the list for `reach`, or null: not theirs, not live (archived,
 * ended, its picture still being checked, held), or not this list's (Around me: a post sent to people nearby, a Moment
 * with a place; Close circle: a post sent to connections, any Moment). It never says which, and a failed read is a null.
 */
async function leadRow(userId, id, reach) {
  try {
    const [row, posts] = await Promise.all([store.ownMoment(id, userId), feedService.getReadablePostsByIds({ userId, ids: [id] })]);
    let item = null;
    if (row) {
      const placed = row.latitude != null && row.longitude != null;
      if (store.momentState(row) === 'live' && !row.archived_at && (placed || reach === 'close')) item = { type: 'moment', row };
    } else {
      const post = posts.find((found) => found.id === id && String(found.user_id) === String(userId));
      if (post?.distribution_targets?.includes(reach === 'close' ? 'connections' : 'place')) item = { type: 'post', post };
    }
    if (!item) return null;
    // Made ready as every row is, by the page's own last step.
    return (await answer({ userId, reach, chip: 'all', bands: [], items: [item], next: null })).items[0] || null;
  } catch (error) {
    logger.warn('reinvented.list_first_failed', { error: error.message });
    return null;
  }
}

/** `page` with the item `id` out of its own place, and on the first page (`lead`) at its top; the cursor keeps the id. */
function ledPage(page, id, lead = null) {
  const held = lead && page.items.find((item) => item.id === id);
  const rest = page.items.filter((item) => item.id !== id);
  const state = page.next_cursor && JSON.parse(Buffer.from(page.next_cursor, 'base64url').toString('utf8'));
  return {
    ...page,
    items: lead ? [{ ...(held || lead), band: null }, ...rest] : rest,
    next_cursor: state ? encodeCursor({ ...state, fi: id }) : page.next_cursor,
  };
}

async function listPage(userId, {
  reach = 'around', miles = MAX_MILES, chip = 'all', latitude = null, longitude = null, cursor = null, limit = 20, circle = null,
  filters = null, box = null, noPlace: noPlaceAsked = false, order: orderAsked = null,
}) {
  if (!REACHES.includes(reach)) throw fail(400, 'LIST_INVALID', 'Choose Connections or Around me.');
  if (!CHIP_NAMES.includes(chip)) throw fail(400, 'LIST_INVALID', 'Choose one of the chips.');
  if (circle && reach !== 'close') throw fail(400, 'LIST_INVALID', 'A circle goes with Connections.');
  if (box && reach !== 'around') throw fail(400, 'LIST_INVALID', "The map's area goes with Around me.");
  // Without a place (CONTRACT 11b): Close circle already lists them by time, so there it changes nothing.
  const noPlace = Boolean(noPlaceAsked) && reach === 'around';
  // The published order is a question about the map's box only: Around me's whole list has no other.
  const order = box && orderAsked === 'place' ? 'place' : null;
  const from = decodeCursor(cursor, { reach, miles, chip, circle, filters, box, noPlace, order });
  // The map's box (CONTRACT 11a): what the map shows there, in a read of its own.
  if (box) return boxListFor(userId, { box, chip, filters, from, limit, noPlace, miles, order, latitude, longitude });
  // Around me's part without a place, once its placed bands are all read (CONTRACT 11b).
  if (from?.stage === 'np') {
    // Caught where it starts: filters that need no time zone never await it, and a rejection nobody waits on stops the server.
    const npPlaceRead = filters ? readerPlace(userId, latitude, longitude) : null;
    npPlaceRead?.catch(() => {});
    const shape = filters ? (await filteredShape(userId, filters, { placeRead: npPlaceRead })) : null;
    const np = await noPlacePage(userId, { shape: shape ? shape.shape : CHIPS[chip], filtered: shape, chip, mark: from.mark, room: limit });
    const bands = [...bandsUpTo(miles, null), NO_PLACE_BAND];
    return answer({
      userId, reach, miles, chip, chipsRead: null, readyRead: null, place: null, bands,
      items: np.items.map((item) => ({ ...item, bandIndex: bands.length - 1 })),
      next: np.more ? { z: 'np', m: np.mark, np: 1 } : null, filters,
    });
  }
  const firstPage = !from;
  // Filters (CONTRACT 10a): the chip's shape becomes the filters' own (several kinds, when, from, state, since, with the
  // Heads-ups always); without any, the chip's shape as before.
  // Around me's place is read beside what the filters need (the reader's connections), not after it.
  const placeRead = reach === 'around' || filters?.time || (filters?.when && filters.when !== 'now')
    ? readerPlace(userId, latitude, longitude) : null;
  placeRead?.catch(() => {});
  const filtered = filters ? await filteredShape(userId, filters, { placeRead }) : null;
  const shape = filtered ? filtered.shape : CHIPS[chip];
  // Without a place (2026-11-29): Around me's first page counts them beside its own reads, never after them.
  const noPlaceCountRead = firstPage && reach === 'around' ? noPlaceCount(userId, { shape, filtered, chip, filters }) : null;
  // Which Pulse read scopes the reader has is read once for every post read below.
  const scopeAccessRead = postScopeAccess(userId);
  scopeAccessRead.catch(() => {});
  // The page's reads of posts (bands, rounds, chips) share the reader's filters, connections and their reposts, and only
  // the posts the page shows are made ready, together, once it is put together (`reposts`: whose posts were reposted).
  const reads = shape.posts || firstPage ? feedService.sharedListReads(userId) : null;
  const reposts = new Map();
  const postReads = { scopeAccessRead, reads, withReachedAt: true, defer: true };
  // The newest passes (CONTRACT 8f) are read beside the posts, so the page's "passed" parts need no read after them.
  // eslint-disable-next-line global-require
  const recentPasses = require('./passOn').recentPasses();
  recentPasses.catch(() => {});
  // An All first page says its chips from the posts its own reads saw (chipsFromPage); every read is noted here. The
  // time row alone keeps that: the chips then say what the time holds.
  const chipsFromReads = firstPage && chip === 'all' && !filtersOf.narrows(filters);
  const seen = [];
  let complete = true;
  const noted = (read) => {
    const out = read.then((result) => {
      seen.push(...result.posts);
      for (const post of result.posts) reposts.set(post.id, result.reposts?.get(post.id) || []);
      if (result.pagination?.hasMore) complete = false;
      return result;
    });
    out.catch(() => {});
    return out;
  };

  if (reach === 'close') {
    // One circle of the reader's (CONTRACT 8d): only its members who are in; otherwise the people they are connected with.
    // eslint-disable-next-line global-require
    const circlePeople = circle ? await require('./circles').peopleFor(userId, circle) : null;
    const members = circlePeople ? new Set(circlePeople) : null;
    const connectionsRead = members ? Promise.resolve(circlePeople.filter((id) => id !== String(userId)))
      : store.connectionIds(userId);
    // A later page of a chip without Moments uses neither read below, and a first page may come to them only after its
    // posts: a read that failed meanwhile, with nothing waiting on it, stopped the server. Each still fails where it is used.
    connectionsRead.catch(() => {});
    // The Moments are read when the chip shows them, or on the first page to say whether `live` has any.
    const shownRead = shape.moments || firstPage
      ? connectionsRead.then((ids) => withKept(store.shownOfPeople(userId, [String(userId), ...ids]),
        store.shownKept(userId, { people: [String(userId), ...ids] })))
      : Promise.resolve([]);
    shownRead.catch(() => {});
    const momentsRead = shape.moments ? shownRead.then((entries) => keptByFilters(entries, filtered)) : Promise.resolve([]);
    const chipContext = { userId, reach, scopeAccessRead, reads, momentsRead: shownRead };
    let chipsRead = firstPage && !chipsFromReads ? chipsFor(chipContext) : null;
    const chipKeep = shape.posts?.keep || null;
    const readPosts = shape.posts && ((at, size) => noted(feedService.getListFeed({
      userId, surface: 'connections', cursorCreatedAt: at?.createdAt || null, cursorId: at?.id || null, limit: size,
      ...postReads, ...shape.posts,
      // Never a business's or a Beacon's post by its writer's id (filters.writerUnnamed): a circle of one would say who wrote it.
      ...(members ? {
        keep: (post) => members.has(String(post.user_id)) && !filtersOf.writerUnnamed(post, userId) && (!chipKeep || chipKeep(post)),
      } : {}),
    })));
    const sortedRead = momentsRead.then((entries) => entries.map((entry) => momentItem(entry)).sort(newerFirst));
    // The Moments this page can hold are made ready while the posts are read (at most `limit`, the next in order).
    const readyRead = prepare(userId, sortedRead.then((all) => all.filter((item) => below(item.key, from?.mark ?? null)).slice(0, limit)));
    // The page's first posts read starts now, beside the Moments' reads, not after them (the opening time, LEAD-3 09:22),
    // and so do the Studio parts of the people's posts (the page reads by id only what that can't cover).
    const firstCursor = from?.posts ?? null;
    const firstRead = readPosts && firstCursor !== 'done' ? readPosts(firstCursor, limit) : null;
    firstRead?.catch(() => {});
    let firstUsed = false;
    const readPostsEarly = readPosts && ((at, size) => {
      if (!firstUsed && firstRead && at === firstCursor && size === limit) {
        firstUsed = true;
        return firstRead;
      }
      return readPosts(at, size);
    });
    // The first page only: a later page reads its own posts' parts by id (readerParts), not every Studio row of the people.
    const studioByPeople = shape.posts && firstPage
      ? connectionsRead.then((ids) => postStudio.partsByPeople([String(userId), ...ids])) : null;
    studioByPeople?.catch(() => {});
    const part = await partPage({
      readPosts: readPostsEarly, moments: await sortedRead, posts: firstCursor, mark: from?.mark ?? null, room: limit,
      pinsLead: true,
    });
    if (chipsFromReads) chipsRead = chipsFromPage(chipContext, seen, complete);
    return answer({
      userId, reach, miles, chip, chipsRead, readyRead, place: null, bands: [], items: part.items, reposts, recentPasses, studioInBox: studioByPeople,
      next: part.done ? null : { b: 0, p: part.posts, m: part.mark, ...(circle ? { ci: circle } : {}) }, filters,
    });
  }

  // Around me.
  const place = await (placeRead || readerPlace(userId, latitude, longitude));
  if (!place) {
    return {
      reach, miles, place: null, needs_place: true, chips: firstPage ? ['all'] : null, bands: [], items: [],
      next_cursor: null, end: null, ...filtersOf.echo(filters), ...(await noPlaceCountRead),
    };
  }
  const townRead = momentPlace.townAt(place.latitude, place.longitude).catch(() => momentPlace.FALLBACK_LABEL);
  const bands = bandsUpTo(miles, null);
  const reachM = bands[bands.length - 1].outerM;
  // The Studio parts of the posts here (stamps, playable items and their answers, dots) are read beside the posts, not
  // after them: the place is known first (the opening time, LEAD-3 09:06). A failed or too-large read only falls back.
  // The first page only: a later page reads its own posts' parts by id (readerParts), not the whole box's again.
  const studioInBox = shape.posts && firstPage ? postStudio.partsInBox(boxAround(place.latitude, place.longitude, reachM)) : null;
  studioInBox?.catch(() => {});
  // The Moments are read when the chip shows them, or on the first page to say whether `live` has any.
  const shownRead = shape.moments || firstPage
    ? withKept(store.shownInBox(userId, boxAround(place.latitude, place.longitude, reachM), null, { allowWide: true }),
      store.shownKept(userId, { box: boxAround(place.latitude, place.longitude, reachM) })).then((entries) => entries
      .map((entry) => {
        const meters = haversineMeters(place.latitude, place.longitude, entry.point.latitude, entry.point.longitude);
        return Number.isFinite(meters) ? momentItem(entry, bandIndexOf(meters, bands)) : null;
      })
      .filter((item) => item && item.bandIndex != null))
    : Promise.resolve([]);
  // With no Moments in the shape (Tonight, This weekend) only the chips read this, after the posts: as in Close circle.
  shownRead.catch(() => {});
  const momentsRead = shape.moments ? shownRead.then((items) => keptByFilters(items, filtered)) : Promise.resolve([]);
  const chipContext = { userId, reach, place, reachM, scopeAccessRead, reads, momentsRead: shownRead };
  let chipsRead = firstPage && !chipsFromReads ? chipsFor(chipContext) : null;
  // The Moments this page can hold are made ready while the posts are read: at most `limit`, the next ones in the
  // list's order (nearest band first, newest first inside it) from where the page starts.
  const startBand = from?.band ?? 0;
  const readyRead = prepare(userId, momentsRead.then((all) => all
    .filter((item) => item.bandIndex > startBand || (item.bandIndex === startBand && below(item.key, from?.mark ?? null)))
    .sort((a, b) => (a.bandIndex - b.bandIndex) || newerFirst(a, b))
    .slice(0, limit)));

  // One band's posts, from a cursor: today's Place list within the band's outer edge, beyond its inner one. The global
  // pins (Pantopus-wide notices) lead the first page, as on today's Place list, and never come again.
  let pinsLeft = firstPage;
  const readBand = (index, at, size) => {
    const withPins = pinsLeft && index === 0 && !at;
    if (index === 0) pinsLeft = false;
    return noted(feedService.getListFeed({
      userId, surface: 'place', latitude: place.latitude, longitude: place.longitude,
      radiusMeters: bands[index].outerM, minRadiusMeters: index === 0 ? null : bands[index].innerM,
      cursorCreatedAt: at?.createdAt || null, cursorId: at?.id || null, limit: size,
      ...postReads, reachMeters: reachM, globalPins: withPins, ...shape.posts,
    }));
  };
  // The band the page starts in is read first. If it can't fill the page, every band after it is read at once, side
  // by side, so a quiet place costs two reads in a row, not one per band.
  let ahead = null;
  const readAhead = (fromIndex, through = bands.length - 1) => {
    ahead = new Map();
    for (let index = fromIndex; index <= through; index++) {
      const read = readBand(index, null, limit);
      read.catch(() => {});
      ahead.set(index, read);
    }
  };

  // The first page reads the whole reach once, as today's Place list does. When that holds every post there is (a
  // quiet place), the page is cut from it: each post already says how far its shown point is. Only a busy place reads
  // band by band, side by side: every band down to the one whose posts are sure to fill the page, since what this read
  // already saw in the bands before it is there to list.
  let whole = null;
  if (firstPage && shape.posts) {
    whole = await noted(feedService.getListFeed({
      userId, surface: 'place', latitude: place.latitude, longitude: place.longitude, radiusMeters: reachM,
      limit: WHOLE_READ, ...postReads, globalPins: true, ...shape.posts,
    }));
    pinsLeft = false;
    if (whole.pagination?.hasMore) {
      const filled = bandThatFills(whole, bands, limit);
      whole = null;
      pinsLeft = true;
      readAhead(0, filled);
      // The chips its newest posts lack are asked for beside the bands, over the whole reach, not after them.
      if (chipsFromReads) chipsRead = chipsFromPage(chipContext, seen, false);
    }
  }
  const everyMoment = await momentsRead;
  const allMoments = everyMoment.filter((item) => !isBusinessItem(item));

  const items = [];
  let band = startBand;
  let posts = from?.posts ?? null;
  let mark = from?.mark ?? null;
  let next = null;
  if (whole) {
    const cut = cutWhole(whole, allMoments, bands, limit);
    items.push(...cut.items);
    next = cut.next;
    band = bands.length;
  }
  while (band < bands.length) {
    const room = limit - items.length;
    if (room <= 0) {
      next = { b: band, p: posts, m: mark };
      break;
    }
    const index = band;
    const readPosts = shape.posts && ((at, size) => {
      const early = !at && ahead?.get(index);
      if (early) {
        ahead.delete(index);
        return early;
      }
      return readBand(index, at, size);
    });
    const moments = allMoments.filter((item) => item.bandIndex === index).sort(newerFirst);
    const part = await partPage({ readPosts, moments, posts, mark, room });
    for (const item of part.items) items.push({ ...item, bandIndex: item.post?.is_global_pin ? null : index });
    if (!part.done) {
      next = { b: index, p: part.posts, m: part.mark };
      break;
    }
    band += 1;
    posts = null;
    mark = null;
    if (!ahead && shape.posts && band < bands.length && items.length < limit) readAhead(band);
  }
  // The Business Moments, nearest band first, from where the last page left off. One is listed with the things it
  // follows: under their band, or its own if that is farther.
  const { n, k } = from?.business || businessMark(null);
  const business = everyMoment.filter(isBusinessItem).sort((a, b) => (a.bandIndex - b.bandIndex) || newerFirst(a, b))
    .filter((item) => !k || item.bandIndex > k.b || (item.bandIndex === k.b && below(item.key, k)));
  const mixed = amongPeople(items, business, {
    n, placed: Boolean(k), done: !next,
    fits: (moment, item) => moment.bandIndex <= item.bandIndex,
    set: (moment, item) => ({ ...moment, bandIndex: Math.max(moment.bandIndex, item?.bandIndex ?? 0) }),
  });
  items.splice(0, items.length, ...mixed.items);
  if (next) {
    const lastTaken = mixed.taken[mixed.taken.length - 1];
    next = { ...next, bz: { n: mixed.n, k: lastTaken ? { b: lastTaken.bandIndex, at: lastTaken.key.at, id: lastTaken.key.id } : k } };
  }
  if (chipsFromReads && !chipsRead) chipsRead = chipsFromPage(chipContext, seen, complete);
  const town = await townRead;
  const shownBands = bandsUpTo(miles, town);
  if (noPlace) {
    // Without a place (CONTRACT 11b): once every placed band is read, they follow as one more band, on the same page
    // when it has room. The cursor says so (`np`), so a next page asks for them alike.
    shownBands.push(NO_PLACE_BAND);
    if (next) {
      next = { ...next, np: 1 };
    } else if (items.length < limit) {
      const np = await noPlacePage(userId, { shape, filtered, chip, mark: null, room: limit - items.length });
      items.push(...np.items.map((item) => ({ ...item, bandIndex: shownBands.length - 1 })));
      next = np.more ? { z: 'np', m: np.mark, np: 1 } : null;
    } else {
      next = { z: 'np', m: null, np: 1 };
    }
  }
  return answer({
    userId, reach, miles, chip, chipsRead, readyRead, place: { label: town }, bands: shownBands, items, next, reposts, studioInBox, recentPasses,
    filters, extra: await noPlaceCountRead,
  });
}

// ─── The map's box (CONTRACT 11a) and without a place (11b) ────────────────

/** Whether a post is in the list's chip or passes its filters (the tests the list's own reads make; Heads-ups always). */
function postPasses(post, { shape, filtered, chip }) {
  if (!shape.posts) return false;
  if (filtered) return filtered.tests.post(post);
  return chip === 'all' || inChip(chip, post);
}

/**
 * Of more posts than the map draws (MAP_CAP), the ones it keeps: map.js's own pick (balanceMarks: Heads-ups and the
 * reader's own first, then spread over the box), from the map's order (Heads-ups, then newest), so no row lacks its pin.
 */
function keptByMap(posts, box, userId) {
  // eslint-disable-next-line global-require
  const { balanceMarks } = require('./map');
  const marks = posts.map((post) => ({
    id: post.id, latitude: post.latitude, longitude: post.longitude, heads_up: post.post_type === 'alert', post,
    ms: Date.parse(post.created_at || '') || 0,
  })).sort((a, b) => Number(b.heads_up) - Number(a.heads_up) || b.ms - a.ms);
  return balanceMarks(marks, box, MAP_CAP, userId).map((mark) => mark.post);
}

function inBox(point, box) {
  return point && point.latitude != null && point.longitude != null
    && point.latitude >= box.south && point.latitude <= box.north && point.longitude >= box.west && point.longitude <= box.east;
}

// Nearest first, then newest first, then by id: the order of the box's items, and what its cursor names. How near is the
// distance from the box's middle (`d`), or in the published order the band from the reader's place (`b`).
const nearness = (key) => key.b ?? key.d;

function nearerFirst(a, b) {
  return (nearness(a.key) - nearness(b.key)) || newerFirst(a, b);
}

function afterKey(key, mark) {
  if (!mark) return true;
  if (nearness(key) !== nearness(mark)) return nearness(key) > nearness(mark);
  return below(key, mark);
}

/**
 * What `order=place` measures the box's items from: the reader's place (`near`), when it is on the map or within MAX_MILES
 * of its middle; else the middle, in the same distances but with no bands to show, since "Your street" would be untrue.
 */
async function boxOrigin(userId, box, middle, { latitude, longitude }) {
  const place = await readerPlace(userId, latitude, longitude).catch(() => null);
  const near = Boolean(place) && (inBox(place, box)
    || haversineMeters(place.latitude, place.longitude, middle.latitude, middle.longitude) <= MAX_MILES * MILE);
  return { point: near ? place : middle, near };
}

/**
 * GET /list with the map's box (CONTRACT 11a): what the map shows in it, by the map's own reads (map.js: the Place map's
 * posts, cap and all; the Moments and kept Moments the reader may see whose shown point is in it), read once, side by
 * side; then the chip or filters, the order (nearest the middle first, or `order` 'place': as Around me lists them) and the
 * page. Only the page's Moments are made ready.
 */
const BOX_READ_BACK_MS = { live: 25 * 3600 * 1000, today: 48 * 3600 * 1000, week: (7 * 24 + 1) * 3600 * 1000 };

async function boxListFor(userId, {
  box, chip, filters, from, limit, noPlace, miles, order = null, latitude = null, longitude = null,
}) {
  const middle = { latitude: (box.south + box.north) / 2, longitude: (box.west + box.east) / 2 };
  const askMarks = { x: boxSignature(box), ...(noPlace ? { np: 1 } : {}), ...(order ? { o: order } : {}) };
  const filteredRead = filters ? filteredShape(userId, filters, { placeRead: Promise.resolve(middle) }) : null;
  filteredRead?.catch(() => {});
  // Without a place (2026-11-29): the first page counts them beside the box's own reads.
  const noPlaceCountRead = from ? null : Promise.resolve(filteredRead)
    .then((filtered) => noPlaceCount(userId, { shape: filtered ? filtered.shape : CHIPS[chip], filtered, chip, filters }));
  noPlaceCountRead?.catch(() => {});
  if (from?.stage === 'np') {
    const filtered = await filteredRead;
    const np = await noPlacePage(userId, { shape: filtered ? filtered.shape : CHIPS[chip], filtered, chip, mark: from.mark, room: limit });
    return answer({
      userId, reach: 'around', miles, chip, chipsRead: null, readyRead: null, place: null, bands: [NO_PLACE_BAND],
      items: np.items.map((item) => ({ ...item, bandIndex: 0 })),
      next: np.more ? { z: 'np', m: np.mark, ...askMarks } : null, filters, endLine: BOX_END, extra: { count: null },
    });
  }
  // The page's Studio parts (stamps, playable items, dots) are read beside the box's posts, as the map reads its stamps.
  const studioInBox = postStudio.partsInBox(box);
  studioInBox.catch(() => {});
  // eslint-disable-next-line global-require
  const recentPasses = require('./passOn').recentPasses();
  recentPasses.catch(() => {});
  const distance = (point) => Math.round(haversineMeters(middle.latitude, middle.longitude, point.latitude, point.longitude) * 10) / 10;
  // In the published order: the band from the reader's place (one past the last for what is farther than it reaches).
  const originRead = order ? boxOrigin(userId, box, middle, { latitude, longitude }) : null;
  originRead?.catch(() => {});
  // The second band names the town; a slow lookup holds up nothing but the answer itself.
  const townRead = originRead?.then(({ near, point }) => (near ? momentPlace.townAt(point.latitude, point.longitude) : null))
    .catch(() => momentPlace.FALLBACK_LABEL);
  const placeBands = bandsUpTo(MAX_MILES, null);
  const bandFrom = (origin, point, round = (meters) => meters) => bandIndexOf(
    round(haversineMeters(origin.point.latitude, origin.point.longitude, point.latitude, point.longitude)), placeBands) ?? placeBands.length;
  // With the time row (`time`), as the map draws them: the live ones, then the kept ones that ended (a live kept one is
  // a ring on the map).
  const keptRead = store.shownKept(userId, { box });
  const momentsRead = withKept(store.shownInBox(userId, box, null, { allowWide: true }), filters?.time
    ? keptRead.then((kept) => kept.filter((entry) => store.momentState(entry.row) === 'ended')) : keptRead);
  // The page's Moments are among the `limit` nearest Moments after the cursor: they are made ready as soon as the
  // Moments are read, beside the posts' read, not after it (the opening time, as 6a's prepare).
  const placedMomentsRead = Promise.all([momentsRead, filteredRead, originRead]).then(([moments, filtered, origin]) => {
    const shape = filtered ? filtered.shape : CHIPS[chip];
    const placed = moments.filter((entry) => inBox(entry.point, box));
    const listed = (shape.moments ? keptByFilters(placed, filtered) : []).map((entry) => ({
      ...momentItem(entry),
      key: { ...(origin ? { b: bandFrom(origin, entry.point) } : { d: distance(entry.point) }), at: micros(store.shownAt(entry.row)), id: entry.row.id },
    })).sort(nearerFirst);
    return { placed, listed };
  });
  const readyRead = prepare(userId, placedMomentsRead.then(({ listed }) => listed
    .filter((item) => afterKey(item.key, from?.key ?? null)).slice(0, limit)));
  const connectionsOnly = filters?.shared === 'connections';
  const boxPostOpts = {
    userId, ...box, limit: MAP_CAP, allowWide: true, withReposts: Boolean(order),
    includePlace: !connectionsOnly, includeConnections: true,
    ...(filtersOf.FORWARD_TIMES.includes(filters?.time) ? { postType: 'event' } : {}),
    // With the time row, read from before its start (Today's midnight is the place's own, never more than a day
    // back; two days hold it anywhere): the filters' own time test below is the rule, this only spares older posts.
    ...(BOX_READ_BACK_MS[filters?.time] ? { createdAfter: new Date(Date.now() - BOX_READ_BACK_MS[filters.time]).toISOString() } : {}),
  };
  const [postFeed, { placed: placedMoments, listed }, filtered, origin] = await Promise.all([
    // Place + readable Connections posts in one shared enrichment pass, matching GET /api/reinvented/map.
    feedService.getCombinedMapFeed(boxPostOpts),
    placedMomentsRead,
    filteredRead,
    originRead,
  ]);
  // The bands in a cursor count from where its first page did: with the reader's place read then and not now (or the other
  // way round) the same numbers mean other rows, and a page would skip or repeat some.
  if (origin && from && from.near !== origin.near) throw fail(400, 'INVALID_CURSOR', 'This list has changed. Pull to refresh.');
  const { posts, capped: postsCapped, reposts } = postFeed;
  const shape = filtered ? filtered.shape : CHIPS[chip];
  const placedPosts = posts.filter((post) => inBox(post, box));
  // Place and Connections together can be more than the map draws: the list keeps the ones the map keeps.
  const passing = placedPosts.filter((post) => postPasses(post, { shape, filtered, chip }));
  const overCap = passing.length > MAP_CAP;
  // In the published order a post is as near (to the metre) and as new (its latest repost) as Around me counts it, and a
  // Pantopus-wide notice leads, as there.
  const postKey = (post) => {
    if (!origin) return { d: distance(post), at: micros(post.created_at), id: post.id };
    if (post.is_global_pin) return { b: -1, at: Number.MAX_SAFE_INTEGER, id: post.id };
    return { b: bandFrom(origin, post, Math.round), at: micros(feedService.reachedTime(post, reposts)), id: post.id };
  };
  const byPeople = [
    ...(overCap ? keptByMap(passing, box, userId) : passing).map((post) => ({ type: 'post', key: postKey(post), post })),
    ...listed.filter((item) => !isBusinessItem(item)),
  ].sort(nearerFirst);
  // Business Moments set in among them, each with the place in the order of the item it follows: just after its id. In the
  // published order one waits for things as far as it is, as in Around me, and is listed under its own band if that is farther.
  const all = amongPeople(byPeople, listed.filter(isBusinessItem), {
    ...(origin ? { fits: (moment, item) => moment.key.b <= item.key.b } : {}),
    set: (moment, item) => (item ? {
      ...moment, key: { ...item.key, id: String(item.key.id).slice(0, -1) }, ...(origin ? { ownBand: moment.key.b } : {}),
    } : moment),
  }).items;
  const left = all.filter((item) => afterKey(item.key, from?.key ?? null));
  // The bands to show: only measured from the reader's own place, the last one only when something is that far.
  const bandOf = (item) => Math.max(item.key.b, item.ownBand ?? 0);
  const shownBands = origin?.near ? [
    ...bandsUpTo(MAX_MILES, await townRead), ...(all.some((item) => bandOf(item) === placeBands.length) ? [BEYOND_BAND] : []),
  ] : [];
  const bands = noPlace ? [...shownBands, NO_PLACE_BAND] : shownBands;
  const items = left.slice(0, limit)
    .map((item) => ({ ...item, bandIndex: shownBands.length && item.key.b >= 0 ? bandOf(item) : null }));
  let next = left.length > limit
    ? { z: 'box', k: items[items.length - 1].key, ...askMarks, ...(origin?.near ? { nr: 1 } : {}) } : null;
  if (!next && noPlace) {
    if (items.length < limit) {
      const np = await noPlacePage(userId, { shape, filtered, chip, mark: null, room: limit - items.length });
      items.push(...np.items.map((item) => ({ ...item, bandIndex: shownBands.length })));
      next = np.more ? { z: 'np', m: np.mark, ...askMarks } : null;
    } else {
      next = { z: 'np', m: null, ...askMarks };
    }
  }
  // The chips this box has (first page): from everything the map shows here, before the chip or filters.
  const firstPage = !from;
  // With the time row, from what the time holds there.
  const rule = filtered?.tests.rule || null;
  const timedPosts = rule ? placedPosts.filter((post) => filtersOf.postInTime(post, rule)) : placedPosts;
  const timedMoments = rule ? placedMoments.filter((entry) => filtersOf.momentInTime(store.shownAt(entry.row),
    store.momentState(entry.row) === 'live', rule)) : placedMoments;
  const chipsRead = firstPage ? Promise.resolve([
    timedMoments.length ? 'live' : null,
    ...POST_CHIPS.filter((name) => timedPosts.some((post) => inChip(name, post))),
  ]) : null;
  // A repost lifts a post in the published order, so its row says whose, as in Around me.
  if (origin) await sayReposts(items, reposts, userId);
  return answer({
    userId, reach: 'around', miles, chip, chipsRead, readyRead, place: null, bands, items, next, studioInBox, recentPasses,
    filters, endLine: BOX_END,
    extra: {
      count: firstPage ? all.length : null, ...(firstPage && (postsCapped || overCap) ? { count_more: true } : {}),
      ...(await noPlaceCountRead),
    },
  });
}

/** Puts the "reposted" line (`reposted_by`) on the page's posts that have one, as getListFeed does. */
async function sayReposts(items, reposts, userId) {
  const posts = items.filter((item) => item.type === 'post' && reposts?.has(item.post.id)).map((item) => item.post);
  if (!posts.length) return;
  const lines = await feedService.repostedByLines(posts, reposts, userId);
  for (const item of items) {
    if (item.type === 'post' && lines.has(item.post.id)) item.post = { ...item.post, reposted_by: lines.get(item.post.id) };
  }
}

/**
 * The reader's own and connections' posts and Moments without a place (CONTRACT 11b), newest first, from `mark`: the
 * Connections map's "posts with no place" (feedService.getUnplacedConnectionPosts) and those people's live and kept
 * Moments with no place the reader may see, at most MAX_NO_PLACE of each, with the list's chip or filters.
 */
async function noPlacePage(userId, { shape, filtered, chip, mark, room, enrich = true }) {
  const peopleRead = store.connectionIds(userId).then((ids) => [String(userId), ...ids.map(String)]);
  const [unplaced, moments] = await Promise.all([
    shape.posts ? feedService.getUnplacedConnectionPosts({ userId, limit: MAX_NO_PLACE, enrich }) : { posts: [] },
    shape.moments
      ? peopleRead.then((people) => withKept(store.shownOfPeople(userId, people), store.shownKept(userId, { people })))
      : [],
  ]);
  const unplacedMoments = keptByFilters(moments.filter((entry) => entry.point?.latitude == null || entry.point?.longitude == null), filtered);
  const all = [
    ...unplaced.posts.filter((post) => postPasses(post, { shape, filtered, chip })).map((post) => ({
      type: 'post', key: { at: micros(post.created_at), id: post.id }, post,
    })),
    ...unplacedMoments.slice(0, MAX_NO_PLACE).map((entry) => momentItem(entry)),
  ].sort(newerFirst);
  const left = all.filter((item) => below(item.key, mark));
  const items = left.slice(0, room);
  return {
    items, more: left.length > room, mark: items.length ? items[items.length - 1].key : mark,
    // Everything this part lists (from its top), and whether its reads stopped at their cap.
    total: all.length, capped: Boolean(unplaced.hasMore) || unplacedMoments.length > MAX_NO_PLACE,
  };
}

/**
 * How many posts and Moments without a place Around me's part for them would list (noPlacePage from its top: the same
 * people, reads, chip and filters), for the first page's row (2026-11-29): `no_place_count`, and `no_place_count_more`
 * when a read stopped at its cap. A failed read says nothing (no row), never fails the page.
 */
async function noPlaceCount(userId, { shape, filtered, chip, filters = null }) {
  try {
    // Only counted, so the posts are not made ready (likes, saves, authors: reads the count never looks at). "From
    // people I know" is the one test that reads a field making ready changes (a made-up name's writer), so it keeps them.
    const enrich = filters?.from === 'connections';
    const np = await noPlacePage(userId, { shape, filtered, chip, mark: null, room: 0, enrich });
    return { no_place_count: np.total, ...(np.capped ? { no_place_count_more: true } : {}) };
  } catch {
    return {};
  }
}

/**
 * Around me's first page from one read that held every post in reach (`whole`): every post and Moment by band, nearest
 * band first, newest first inside it (the global pins first of all), cut at `limit`. The cursor it leaves is the one
 * the band reads go on from: the band of the first item left out, and the last post and Moment taken in that band.
 */
function cutWhole(whole, moments, bands, limit) {
  const postItems = whole.posts.map((post) => {
    const reachedAt = whole.reachedAt?.get(post.id) || post.created_at;
    return {
      type: 'post',
      key: { at: post.is_global_pin ? Number.MAX_SAFE_INTEGER : micros(reachedAt), id: post.id },
      reachedAt,
      post,
      // How far a post under a made-up name is, no answer says (its `distance_meters` is null, which read as "Your street").
      bandIndex: post.is_global_pin ? -1 : bandIndexOf(whole.metersAway?.get(post.id) ?? post.distance_meters, bands),
    };
  }).filter((item) => item.bandIndex != null);
  const all = [...postItems, ...moments].sort((a, b) => (a.bandIndex - b.bandIndex) || newerFirst(a, b));
  const taken = all.slice(0, limit);
  const items = taken.map((item) => ({ ...item, bandIndex: item.bandIndex === -1 ? null : item.bandIndex }));
  if (all.length <= limit) return { items, next: null };
  const band = Math.max(all[limit].bandIndex, 0);
  const inBand = taken.filter((item) => item.bandIndex === band);
  const lastPost = [...inBand].reverse().find((item) => item.type === 'post');
  const lastMoment = [...inBand].reverse().find((item) => item.type === 'moment');
  return {
    items,
    next: {
      b: band,
      p: lastPost ? { createdAt: lastPost.reachedAt, id: lastPost.post.id } : null,
      m: lastMoment ? lastMoment.key : null,
    },
  };
}

/** The first band by which a page of `limit` is full from the posts `whole` saw alone (the last band when none is). */
function bandThatFills(whole, bands, limit) {
  const held = bands.map(() => 0);
  for (const post of whole.posts) {
    const index = post.is_global_pin ? null : bandIndexOf(whole.metersAway?.get(post.id) ?? post.distance_meters, bands);
    if (index != null) held[index] += 1;
  }
  let sum = 0;
  const filled = held.findIndex((count) => (sum += count) >= limit);
  return filled === -1 ? bands.length - 1 : filled;
}

/** The Moments among `itemsRead` as GET /api/moments/:id answers them, by id (a failed read leaves them to answer()). */
function prepare(userId, itemsRead) {
  const read = itemsRead
    .then((items) => store.serializeMoments(items.map((item) => item.row), userId, { keptPosts: true }))
    .then((moments) => new Map(moments.map((moment) => [moment.id, moment])));
  read.catch(() => {});
  return read;
}

/** The page as the apps read it: Moments serialized as GET /api/moments/:id answers them, posts as the feed lists them. */
async function answer({
  userId, reach, miles, chip, chipsRead, readyRead, place, bands, items, next, studioInBox = null, recentPasses = null, filters = null,
  endLine = null, extra = null, reposts = null,
}) {
  // The posts read with `defer` (`reposts` has each) are made ready here, the page's own only. The rest came ready.
  const asRead = items.filter((item) => item.type === 'post').map((item) => item.post);
  const toReady = reposts ? asRead.filter((post) => reposts.has(post.id)) : [];
  const postsRead = toReady.length ? feedService.readyListPosts(toReady, reposts, userId).then((posts) => {
    const byId = new Map(posts.map((post) => [post.id, post]));
    return asRead.map((post) => byId.get(post.id) || post);
  }) : Promise.resolve(asRead);
  postsRead.catch(() => {});
  // A post made in the Studio shows its stamps, its playable items and its dots here (CONTRACT 6d, 7b, 7c); a failed read
  // only leaves them off. Started as soon as the page's posts are known, beside the Moments still being made ready (the
  // opening time, LEAD-3 09:06).
  const studioRead = postsRead.then((posts) => postStudio.readerParts(posts, userId, { inBox: studioInBox, recentPasses }))
    .catch(() => ({ stamps: new Map(), play: new Map(), dots: new Map(), mentions: new Map(), passes: new Map(), eyes: new Map() }));
  const ready = await (readyRead || Promise.resolve(new Map())).catch(() => new Map());
  const rows = items.filter((item) => item.type === 'moment' && !ready.has(item.row.id)).map((item) => item.row);
  const [moments, chips, studio, pagePosts] = await Promise.all([
    rows.length ? store.serializeMoments(rows, userId, { keptPosts: true }) : [],
    chipsRead || null,
    studioRead,
    postsRead,
  ]);
  const postById = new Map(pagePosts.map((post) => [post.id, post]));
  const { stamps, play, dots, mentions, passes, eyes } = studio;
  const byId = new Map([...ready, ...moments.map((moment) => [moment.id, moment])]);
  const bandKey = (index) => (index == null ? null : bands[index]?.band ?? null);
  const out = items.map((item) => {
    if (item.type === 'moment') {
      const moment = byId.get(item.row.id);
      if (!moment) return null;
      // A Moment its author kept as a post is drawn as a post that stays (CONTRACT 6d).
      return { type: 'moment', id: moment.id, band: bandKey(item.bandIndex), ...(moment.kept ? { kept: true } : {}), moment };
    }
    const { distance_meters: _distance, ...post } = postById.get(item.post.id);
    const studioShown = stamps.has(post.id) ? { ...post, stamps: stamps.get(post.id), play: play.get(post.id) || [], dots: dots.get(post.id) || [], mentions: mentions?.get(post.id) || [] } : post;
    // Passing on (CONTRACT 8f): `passed` on an original, `passed_on` on a pass; only where there is one.
    const passed = passes?.has(post.id) ? { ...studioShown, ...passes.get(post.id) } : studioShown;
    // Eyes on (CONTRACT 8f): whether the Ask is open and how many answered.
    const shown = eyes?.has(post.id) ? { ...passed, ...eyes.get(post.id) } : passed;
    return { type: 'post', id: post.id, band: bandKey(item.bandIndex), post: shown };
  }).filter(Boolean);
  return {
    reach,
    miles,
    place,
    chips: chips ? chipsFromItems(chips) : null,
    bands: bands.map(({ band, label }) => ({ band, label })),
    items: out,
    next_cursor: next ? encodeCursor({ r: reach, mi: miles, c: chip, ...next, ...(filters ? { f: filtersOf.signature(filters) } : {}) }) : null,
    end: next ? null : (endLine || END_LINES[reach]),
    ...(extra || {}),
    ...filtersOf.echo(filters),
  };
}

// ─── Chips ─────────────────────────────────────────────────────────────────

const POST_CHIPS = CHIP_NAMES.filter((name) => CHIPS[name].posts && name !== 'all' && name !== 'posts');

/** Whether a post belongs to a chip (the same tests its getListFeed options make). */
function inChip(name, post) {
  const { postTypes, keep } = CHIPS[name].posts;
  return (!postTypes || postTypes.includes(post.post_type)) && (!keep || keep(post));
}

/** Whether one read of a single post finds anything for the chip in this reach and place. */
async function chipProbe(name, { userId, reach, place = null, reachM = null, scopeAccessRead, reads = null }) {
  try {
    const read = await feedService.getListFeed({
      userId,
      surface: reach === 'close' ? 'connections' : 'place',
      latitude: place?.latitude,
      longitude: place?.longitude,
      radiusMeters: reachM || undefined,
      limit: 1,
      scopeAccessRead,
      reads,
      defer: true,
      globalPins: false,
      ...CHIPS[name].posts,
      where: whereKinds([name]),
    });
    return read.posts.length ? name : null;
  } catch {
    return null;
  }
}

/**
 * Which chips have something in this reach and place, `all` always. On a chip's own page every other chip is checked
 * with one small read, alongside the page (chipProbe); `live` says whether any Moment is there.
 */
function chipsFor(context) {
  return Promise.all([
    context.momentsRead.then((list) => (list.length ? 'live' : null), () => null),
    ...POST_CHIPS.map((name) => chipProbe(name, context)),
  ]);
}

/**
 * The chips of an All page from what the page itself read (`seen`: every post read, taken or not; `complete`: whether
 * those reads held everything there is). A chip seen needs no read; one not seen is checked only when the reads
 * stopped short, so a quiet place costs nothing more and a busy one reads only the chips its newest posts lack.
 */
async function chipsFromPage(context, seen, complete) {
  const found = POST_CHIPS.filter((name) => seen.some((post) => !post.is_global_pin && inChip(name, post)));
  const missing = complete ? [] : POST_CHIPS.filter((name) => !found.includes(name));
  const [live, ...probed] = await Promise.all([
    context.momentsRead.then((list) => (list.length ? 'live' : null), () => null),
    ...missing.map((name) => chipProbe(name, context)),
  ]);
  return [live, ...found, ...probed];
}

function chipsFromItems(found) {
  const have = new Set(found.filter(Boolean));
  return CHIP_NAMES.filter((name) => name === 'all' || have.has(name));
}

module.exports = {
  listFor, bandsUpTo, bandIndexOf, boxAround, readerPlace, CHIP_NAMES, CHIPS, REACHES, MAX_MILES, END_LINES,
};
