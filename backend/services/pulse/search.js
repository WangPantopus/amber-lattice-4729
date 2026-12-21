'use strict';

// Pulse, reinvented, phase 4: Ask the map and Atlas search (coord CONTRACT 9b). The search index (searchIndex.js) finds
// candidates by plain words; every one is checked again by today's reads (a Moment through canSee, listedFor, reports
// and the reader's own answer; a post through the Place map's own chain by id) and answered as those reads answer it, so
// its place is always the one the reader's own answer holds (LEAD-3 08:12). The words come in a POST body and are never
// logged or kept.

const supabaseAdmin = require('../../config/supabaseAdmin');

// A cursor is a time this server gave out (2026-11-29T08:00:00.123456+00:00). Anything else a date parser accepts
// ("1", "a 1") is not sent on to the database, which answered it with an error.
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const logger = require('../../utils/logger');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');

// eslint-disable-next-line global-require
const momentStore = () => require('../moments/momentStore');
// eslint-disable-next-line global-require
const feedService = () => require('../feedService');
// eslint-disable-next-line global-require
const filtersOf = () => require('./filters');

const MAP_LIMIT = 200;
const ATLAS_PAGE = 20;
const ATLAS_READ = 60;
const PLACE_MILES = 3;
const MILE_DEG = 1 / 69;
const MAX_WORDS = 6;
const ANSWER_KINDS = ['poll', 'slider', 'board', 'question', 'guess'];

const STOP = new Set(['a', 'an', 'and', 'are', 'at', 'be', 'by', 'for', 'from', 'has', 'have', 'i', 'in', 'is', 'it',
  'me', 'my', 'near', 'of', 'on', 'or', 'our', 'so', 'the', 'their', 'there', 'this', 'to', 'was', 'we', 'what', 'where',
  'who', 'with', 'you', 'your', 'any', 'some', 'good', 'best', 'place', 'spot', 'find', 'show', 'whats', 'here', 'around',
  'nearby', 'happening', 'going', 'things', 'stuff', 'do', 'doing', 'right', 'now', 'fun', 'can', 'about', 'tell', 'see']);

// Close words: a word asked also finds these (a short fixed list, no model call; CONTRACT 9a).
const CLOSE = [
  ['cafe', 'coffee', 'coffeehouse', 'espresso', 'latte', 'bakery'],
  ['study', 'library', 'studying', 'homework'],
  ['cozy', 'warm', 'snug', 'quiet'],
  ['trail', 'path', 'hike', 'hiking', 'walk', 'walking'],
  ['park', 'playground', 'meadow', 'parks'],
  ['lake', 'pond'],
  ['river', 'creek', 'stream'],
  ['beach', 'shore'],
  ['view', 'viewpoint', 'overlook', 'vista'],
  ['sunset', 'sundown', 'dusk'],
  ['sunrise', 'dawn'],
  ['rainbow', 'rainbows', 'sky', 'clouds'],
  ['snow', 'snowy', 'flurries'],
  ['rain', 'rainy', 'drizzle', 'storm'],
  ['fog', 'foggy', 'mist'],
  ['flower', 'bloom', 'blossom', 'garden'],
  ['tree', 'forest', 'woods'],
  ['mushroom', 'fungus', 'fungi'],
  ['bird', 'birding'],
  ['dog', 'puppy', 'pet', 'pets', 'cat', 'kitten'],
  ['kid', 'kids', 'children', 'family', 'toddler', 'youth'],
  ['food', 'restaurant', 'lunch', 'dinner', 'breakfast', 'brunch', 'eat', 'dining', 'pizza', 'tacos'],
  ['bar', 'pub', 'brewery', 'beer', 'wine', 'drinks'],
  ['market', 'farmers', 'produce', 'grocery'],
  ['music', 'concert', 'band', 'live'],
  ['art', 'mural', 'gallery', 'craft'],
  ['game', 'match', 'soccer', 'football', 'baseball', 'basketball', 'sports'],
  ['bike', 'bicycle', 'cycling'],
  ['road', 'traffic', 'closure', 'accident', 'detour', 'construction', 'highway'],
  ['power', 'outage', 'electricity', 'blackout', 'internet'],
  ['lost', 'missing', 'found', 'stray'],
  ['sale', 'garage', 'yard', 'estate', 'free', 'giveaway'],
];
const CLOSE_OF = new Map();
for (const group of CLOSE) for (const word of group) CLOSE_OF.set(word, group);

function fail(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

/**
 * The words asked, each with its close words, as to_tsquery groups the database function takes. Only letters and
 * digits reach the database, so nothing in `q` can change the query.
 */
function groupsOf(q) {
  const text = typeof q === 'string' ? q.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase() : '';
  if (text.trim().length < 2 || text.length > 100) throw fail(400, 'SEARCH_INVALID', 'Say what you are looking for in 2 to 100 characters.');
  const words = [...new Set(text.match(/[\p{L}\p{N}]+/gu) || [])].filter((w) => w.length >= 2 && w.length <= 30 && !STOP.has(w)).slice(0, MAX_WORDS);
  if (!words.length) throw fail(400, 'SEARCH_INVALID', 'Say what you are looking for.');
  return {
    words,
    // A word of 5 letters or more also finds longer ones ("mushro" finds mushroom); a short one only itself, so "fir"
    // never finds "first".
    groups: words.map((word) => [...new Set([word, ...(CLOSE_OF.get(word) || [])])]
      .map((w) => (w.length >= 5 ? `${w}:*` : w)).join(' | ')),
  };
}

async function candidates(viewerId, groups, filters) {
  // With a window (`p_since`, Ask the map's Today and This week), the function that applies it before the best are
  // picked. A database that doesn't have it yet (the migration not run) answers as before: the window is applied
  // afterwards, by the caller.
  if (filters.p_since) {
    const since = await supabaseAdmin.rpc('pulse_search_candidates_since', { p_viewer: viewerId, p_groups: groups, ...filters });
    if (!since.error) return since.data || [];
    if (!['PGRST202', '42883'].includes(since.error.code)) throw new Error(`Failed to search (${since.error.code || 'db'})`);
  }
  const { p_since: _since, ...rest } = filters;
  const { data, error } = await supabaseAdmin.rpc('pulse_search_candidates', { p_viewer: viewerId, p_groups: groups, ...rest });
  // The database's own message may repeat the words asked: only its code is kept.
  if (error) throw new Error(`Failed to search (${error.code || 'db'})`);
  return data || [];
}

const inBox = (p, box) => p && p.latitude != null && p.longitude != null
  && p.latitude >= box.south && p.latitude <= box.north && p.longitude >= box.west && p.longitude <= box.east;

/**
 * These Moments as the reader may be shown them in a list, with each one's own answer: [{ row, moment }]. `keep(row,
 * own)` says which states the caller lists (live, kept). A Moment the reader can't see, one a list never shows them (a
 * live guess spot, an unopened relic), or one they reported is left out.
 */
async function shownMoments(ids, viewerId, keep, { keptEnded = false } = {}) {
  if (!ids.length) return [];
  const store = momentStore();
  // A hundred ids a read, side by side: hundreds in one made the request line too long.
  const rows = await store.readInBatches(ids.slice(0, 500), (batch) => supabaseAdmin.from('Post').select(store.MOMENT_SELECT)
    .in('id', batch).eq('is_story', true).is('archived_at', null).eq('moderation_state', 'live'), 'Moments');
  if (!rows.length) return [];
  await store.markOwn(rows, viewerId);
  const [ctx, reported] = await Promise.all([
    store.viewerContext(viewerId, rows.map((r) => r.user_id), null, rows), store.reportedIds(viewerId)]);
  const shown = rows.filter((row) => {
    const own = store.isOwn(row, viewerId);
    if (!own && !(store.canSee(row, ctx) && store.listedFor(row, viewerId) && !reported.has(row.id))) return false;
    // Never another person's before its picture check passed or its "Share later" time came.
    if (!own && !store.isPublished(row)) return false;
    return keep(row, own);
  });
  const moments = await store.serializeMoments(shown, viewerId, { keptPosts: true, keptEnded });
  return shown.map((row, i) => ({ row, moment: moments[i] })).filter(({ moment }) => moment);
}

/** These posts as the reader's Place map shows them (its own chain, by id), by id. */
async function shownPosts(ids, viewerId, { anywhere = false } = {}) {
  if (!ids.length) return new Map();
  // The map's ask wants what the Place map shows; Atlas search is a list (`anywhere`): a post with no pin belongs in it.
  const posts = anywhere
    ? await feedService().getReadablePostsByIds({ userId: viewerId, ids })
    : await feedService().getPlaceMapPostsByIds({ userId: viewerId, ids });
  return new Map(posts.map((post) => {
    const { distance_meters: _distance, ...shown } = post;
    return [post.id, shown];
  }));
}

/**
 * POST /api/reinvented/map/ask for `user` (CONTRACT 9b): the ids of what the reader's map shows in `box` for `time`
 * whose words match, most words matched first. Plans are not searched; the forward times have nothing to match.
 */
async function askMap(user, { q, box, time = 'live' }) {
  const { words, groups } = groupsOf(q);
  // eslint-disable-next-line global-require
  const map = require('./map');
  if (map.FORWARD.includes(time)) return { matches: [], more: false };
  const userId = user.id;
  // The map's own rule for this time (filters.timeRule): Live, the last 24 hours of posts and every live Moment.
  const rule = map.ruleFor(time, box);
  const since = rule.since;
  const store = momentStore();
  // Live draws every Moment still live, and a Moment may last two days: its candidates reach back that far (and an hour
  // more, for an upload that finished late). Cut at Live's 24 hours, a Moment in its second day was a ring on the map
  // that the ask never lit. Posts older than the 24 hours are still left out below (`recent`), Moments by `keep`.
  const candidatesSince = time === 'live' ? Date.now() - (store.MAX_HOURS + 1) * store.HOUR_MS : since;
  const found = await candidates(userId, groups, {
    p_south: box.south, p_west: box.west, p_north: box.north, p_east: box.east, p_order: 'matched', p_limit: MAP_LIMIT + 1,
    // Only what was shown inside the window is a candidate. Picked from all time first, the 200 best could all be older
    // than the window, and the ask answered nothing though today's posts matched. (A Moment made to last longer than two
    // days, by the seed-the-map tool, is left out of Live's ask by this.)
    p_since: candidatesSince == null ? null : new Date(candidatesSince).toISOString(),
  });
  const page = found.slice(0, MAP_LIMIT);
  const recent = (at) => since == null || Date.parse(at) >= since;
  // What the map shows for this time (6b): the live Moments posted within it, and the kept ones that ended.
  const keep = (row) => {
    const state = store.momentState(row);
    const kept = Boolean(store.meta(row).kept_post_at);
    if (state === 'live') return filtersOf().momentInTime(store.shownAt(row), true, rule);
    return state === 'ended' && kept && filtersOf().momentInTime(store.shownAt(row), false, rule);
  };
  const [moments, posts] = await Promise.all([
    shownMoments(page.filter((c) => c.kind === 'moment').map((c) => c.post_id), userId, keep),
    shownPosts(page.filter((c) => c.kind === 'post').map((c) => c.post_id), userId),
  ]);
  const shownIds = new Set([
    ...moments.filter(({ moment }) => inBox(moment, box)).map(({ row }) => row.id),
    ...[...posts.values()].filter((post) => inBox(post, box) && recent(post.created_at)).map((post) => post.id),
  ]);
  return {
    matches: page.filter((c) => shownIds.has(c.post_id)).map((c) => ({
      type: c.kind, id: c.post_id, words: (c.groups || []).map((i) => words[i - 1]).filter(Boolean),
    })),
    // "More than these": said only beside matches this reader is shown. Counted from the candidates alone, an ask
    // whose every match is hidden from the reader still answered "more", which told them something is there.
    more: found.length > MAP_LIMIT && shownIds.size > 0,
  };
}

/** The reader's own places for "Your places": their homes, and the place today's reads take as theirs. */
async function placesOf(userId) {
  const places = [];
  try {
    // eslint-disable-next-line global-require
    const { householdHomeIds } = require('../../utils/homeMailAccess');
    const homeIds = await householdHomeIds(userId);
    if (homeIds.length) {
      const { data } = await supabaseAdmin.from('Home').select('id, location').in('id', homeIds.slice(0, 10));
      for (const home of data || []) {
        const point = parsePostGISPoint(home.location);
        if (point) places.push({ ...point, label: 'Near home' });
      }
    }
    if (!places.length) {
      // eslint-disable-next-line global-require
      const { resolveLocation } = require('../context/locationResolver');
      const own = await resolveLocation(userId);
      if (own?.latitude != null && own?.longitude != null) places.push({ latitude: own.latitude, longitude: own.longitude, label: own.label ? `Near ${own.label}` : 'Near you' });
    }
  } catch (error) {
    logger.warn('reinvented.search_places_failed', { error: error.message });
  }
  return places.slice(0, 5);
}

function boxAround({ latitude, longitude }, miles) {
  const dLat = miles * MILE_DEG;
  const dLng = dLat / Math.max(0.2, Math.cos((latitude * Math.PI) / 180));
  return { p_south: latitude - dLat, p_north: latitude + dLat, p_west: longitude - dLng, p_east: longitude + dLng };
}

const stemOf = (w) => w.replace(/(ies|es|s|ing|ed)$/u, '') || w;

/** The reader's own collected cards whose words match (7f's field guide entries), newest first, before `before`. */
async function guideMatches(userId, words, before) {
  let query = supabaseAdmin.from('PostAnswer').select('post_id, value, created_at').eq('user_id', userId).eq('kind', 'collect')
    .order('created_at', { ascending: false }).limit(300);
  if (before) query = query.lt('created_at', before);
  const { data, error } = await query;
  if (error) throw new Error(`Failed to load the field guide: ${error.message}`);
  const wanted = words.flatMap((w) => [w, ...(CLOSE_OF.get(w) || [])]).map(stemOf).filter((w) => w.length >= 2);
  return (data || []).filter((row) => !row.value?.deck).filter((row) => {
    const said = `${row.value?.name || ''} ${row.value?.scientific || ''}`.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const tokens = (said.match(/[\p{L}\p{N}]+/gu) || []).map(stemOf);
    return tokens.some((t) => wanted.some((w) => t.startsWith(w) || (t.length >= 4 && w.startsWith(t))));
  }).slice(0, ATLAS_READ);
}

/**
 * POST /api/reinvented/atlas/search for `userId` (CONTRACT 9b): newest first, 20 a page, across what is the reader's,
 * what people they know made, what is near their places, and what they learned and answered.
 */
async function atlasSearch(userId, { q, cursor = null }) {
  const { words, groups } = groupsOf(q);
  // The cursor as it was given out (a time to the microsecond): made again as a JavaScript date it lost its last three
  // digits, and "before" then skipped rows made within the same millisecond as the last one shown.
  const before = ISO_TIME.test(String(cursor || '')) && Number.isFinite(Date.parse(cursor)) ? String(cursor) : null;
  const store = momentStore();
  const newest = { p_order: 'newest', p_limit: ATLAS_READ, p_before: before };
  const [people, places, answered] = await Promise.all([
    store.connectionIds(userId),
    placesOf(userId),
    supabaseAdmin.from('PostAnswer').select('post_id').eq('user_id', userId).in('kind', ANSWER_KINDS)
      .order('created_at', { ascending: false }).limit(500)
      .then(({ data, error }) => (error ? [] : [...new Set((data || []).map((r) => r.post_id))])),
  ]);
  const [mine, theirs, nearLists, answers, cards] = await Promise.all([
    candidates(userId, groups, { ...newest, p_user_ids: [userId] }),
    people.length ? candidates(userId, groups, { ...newest, p_user_ids: people.slice(0, 1000) }) : [],
    Promise.all(places.map((place) => candidates(userId, groups, { ...newest, ...boxAround(place, PLACE_MILES) })
      .then((rows) => rows.map((row) => ({ ...row, why: place.label }))))),
    answered.length ? candidates(userId, groups, { ...newest, p_post_ids: answered }) : [],
    guideMatches(userId, words, before),
  ]);
  // Each followed place is a read of its own (it stops at its own oldest row): kept apart for the stopping points below.
  const near = nearLists.flat();
  // One entry per post, the reason in this order: yours, you answered, someone you know, near your place.
  const byId = new Map();
  const add = (rows, why) => {
    for (const row of rows) if (!byId.has(row.post_id)) byId.set(row.post_id, { ...row, why: why || row.why });
  };
  add(mine, 'Yours');
  add(answers, 'You answered');
  add(theirs, 'people');
  add(near, null);
  const found = [...byId.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, ATLAS_READ);
  const keep = (row, own) => {
    const m = store.meta(row);
    if (own) return store.momentState(row) === 'live' || Boolean(m.kept) || Boolean(m.kept_post_at);
    return store.momentState(row) === 'live' || Boolean(m.kept_post_at);
  };
  const [moments, posts, openCards] = await Promise.all([
    shownMoments(found.filter((c) => c.kind === 'moment').map((c) => c.post_id), userId, keep, { keptEnded: true }),
    shownPosts(found.filter((c) => c.kind === 'post').map((c) => c.post_id), userId, { anywhere: true }),
    // eslint-disable-next-line global-require
    // Whether each card's post still opens for this reader, and what it is: a Moment opens in the Moment viewer, a
    // post on its own page, and the two ids look alike.
    Promise.all(cards.map((row) => require('./play').reach(row.post_id, userId)
      .then((target) => (target.moment ? 'moment' : 'post'), () => null))),
  ]);
  const momentById = new Map(moments.map(({ row, moment }) => [row.id, moment]));
  const results = [];
  for (const c of found) {
    const moment = momentById.get(c.post_id);
    const post = posts.get(c.post_id);
    if (!moment && !post) continue;
    let { why } = c;
    if (why === 'people') {
      const author = moment?.author || post?.creator || null;
      const first = String(author?.first_name || author?.name || author?.displayName || '').trim().split(/\s+/)[0];
      why = first ? `From ${first}` : 'From someone you know';
    }
    results.push(moment
      ? { type: 'moment', id: c.post_id, at: c.at, why, moment }
      : { type: 'post', id: c.post_id, at: c.at, why, post });
  }
  cards.forEach((row, i) => results.push({
    type: 'card', id: `${row.post_id}:${row.value?.dot || ''}`, at: row.created_at, why: 'In your field guide',
    card: {
      post_id: row.post_id, dot_id: row.value?.dot || null, collected_at: row.created_at,
      card: {
        name: row.value?.name || null, scientific: row.value?.scientific || null, why: row.value?.why || null,
        source: row.value?.source || null, caution: row.value?.caution || null, likely: true,
      },
      open: Boolean(openCards[i]),
      post_kind: openCards[i],
    },
  }));
  results.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  // A read that came back full stopped at its oldest row, with more below it unread. Nothing older than that row may be
  // shown, or stepped past, from another read yet: what lies between would be skipped for good (one read of 60 hidden
  // rows from an hour ago, beside a single result of six months ago, sent the next page to six months ago). The newest
  // of the stopping points is the floor, as in mentions. Each followed place stops on its own: laid end to end, places
  // with a few rows each looked like one full read, or gave another place's oldest row as the stopping point. The
  // reads put together and cut to the newest 60 stop at the last of those too.
  const oldestOf = (list, key) => list.map((r) => r[key]).filter((at) => Number.isFinite(Date.parse(at)))
    .sort((x, y) => Date.parse(x) - Date.parse(y))[0];
  const stops = [[mine, 'at'], [theirs, 'at'], ...nearLists.map((list) => [list, 'at']), [answers, 'at'], [cards, 'created_at']]
    .filter(([list]) => list.length >= ATLAS_READ).map(([list, key]) => oldestOf(list, key)).filter(Boolean);
  if (byId.size > ATLAS_READ && found.length) stops.push(found[found.length - 1].at);
  const floor = stops.sort((x, y) => Date.parse(y) - Date.parse(x))[0] || null;
  const safe = floor ? results.filter((r) => Date.parse(r.at) >= Date.parse(floor)) : results;
  const pageItems = safe.slice(0, ATLAS_PAGE);
  // The next page starts after the last one shown; with nothing left above the floor, at the floor (also when a whole
  // batch was hidden from this reader, so the list goes on instead of ending there).
  const next = safe.length > ATLAS_PAGE ? pageItems[pageItems.length - 1].at : floor;
  return { results: pageItems, next_cursor: next || null };
}

/**
 * Like `askMap`, but also returns the hydrated visible post/moment records so unified suggest and grounded
 * Ask-the-Map synthesis never need a second database round-trip. Never throws on stopword-only input.
 */
async function askMapDetailed(user, { q, box, time = 'live', limit = MAP_LIMIT }) {
  let parsed;
  try {
    parsed = groupsOf(q);
  } catch {
    return { matches: [], more: false, moments: [], posts: [] };
  }
  const { words, groups } = parsed;
  // eslint-disable-next-line global-require
  const map = require('./map');
  if (map.FORWARD.includes(time)) return { matches: [], more: false, moments: [], posts: [] };
  const userId = user.id;
  const rule = map.ruleFor(time, box);
  const since = rule.since;
  const store = momentStore();
  const candidatesSince = time === 'live' ? Date.now() - (store.MAX_HOURS + 1) * store.HOUR_MS : since;
  const found = await candidates(userId, groups, {
    p_south: box.south, p_west: box.west, p_north: box.north, p_east: box.east, p_order: 'matched', p_limit: limit + 1,
    p_since: candidatesSince == null ? null : new Date(candidatesSince).toISOString(),
  });
  const page = found.slice(0, limit);
  const recent = (at) => since == null || Date.parse(at) >= since;
  const keep = (row) => {
    const state = store.momentState(row);
    const kept = Boolean(store.meta(row).kept_post_at);
    if (state === 'live') return filtersOf().momentInTime(store.shownAt(row), true, rule);
    return state === 'ended' && kept && filtersOf().momentInTime(store.shownAt(row), false, rule);
  };
  const [momentsRaw, postsMap] = await Promise.all([
    shownMoments(page.filter((c) => c.kind === 'moment').map((c) => c.post_id), userId, keep),
    shownPosts(page.filter((c) => c.kind === 'post').map((c) => c.post_id), userId),
  ]);
  const visibleMoments = momentsRaw.filter(({ moment }) => inBox(moment, box));
  const visiblePosts = [...postsMap.values()].filter((post) => inBox(post, box) && recent(post.created_at));
  const shownIds = new Set([
    ...visibleMoments.map(({ row }) => row.id),
    ...visiblePosts.map((post) => post.id),
  ]);
  const matches = page.filter((c) => shownIds.has(c.post_id)).map((c) => ({
    type: c.kind, id: c.post_id, words: (c.groups || []).map((i) => words[i - 1]).filter(Boolean),
  }));
  return {
    matches,
    more: found.length > limit && shownIds.size > 0,
    moments: visibleMoments,
    posts: visiblePosts,
  };
}

module.exports = {
  askMap, askMapDetailed, atlasSearch, groupsOf, CLOSE, STOP, candidates, shownMoments, shownPosts, inBox,
};
