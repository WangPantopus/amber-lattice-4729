'use strict';

// Pulse, reinvented, phase 1: what the Studio adds to a post its author made there (coord CONTRACT 6d), kept in its own
// table `PostStudio` (migration 20261127104500; one row per post, deleted with it, no app role reads it), never on the
// Post row: today's reads select every column or pass post_metadata on as stored. Written by POST /api/posts while the
// author's switch is on; read only by the new routes (list, map), alongside their other reads.
//
// The stamps work as a Moment's (momentStamps): the author places them, the server fills every value at the point
// everyone sees, and the home rules decide what is kept and shown.

const supabaseAdmin = require('../../config/supabaseAdmin');
const momentStamps = require('../moments/momentStamps');
const momentPlace = require('../moments/momentPlace');
const store = require('../moments/momentStore');
const { displayedPoint } = require('./distanceText');
const { haversineMeters } = require('../../utils/trustState');
const play = require('./play');
const mentions = require('./mentions');

// Required when used: feedService requires this folder.
// eslint-disable-next-line global-require
const feedService = () => require('../feedService');

// The Live mark's checks for a post's weather and sunset (CONTRACT 6d): a fix this fresh, this near the post's pin.
const FIX_MAX_AGE_MS = 5 * 60 * 1000;
const CLOCK_SKEW_MS = 2 * 60 * 1000;
const FIX_NEAR_M = 200;

// The kinds a post may be shown in Explore as (6f): never an Ask, an Offer, a Heads-up or a Lost and found.
const EXPLORE_TYPES = ['recommendation', 'local_update', 'event', 'share'];

/**
 * The Studio's placements, height reading and photo time from the body's `studio`; 400 for a malformed list
 * (momentStamps) or a `taken_at` that isn't a date. `takenAt`: a picture from the library (CONTRACT 6d), null for one
 * taken now.
 */
function parse(studio, { penName = false, things = true } = {}) {
  const takenAt = studio?.taken_at == null || studio.taken_at === '' ? null : String(studio.taken_at);
  if (takenAt && !Number.isFinite(Date.parse(takenAt))) throw new Error('taken_at must be a date.');
  const fix = studio?.fix && typeof studio.fix === 'object' ? studio.fix : null;
  return {
    ...momentStamps.parseStudio(studio || {}),
    explore: studio?.explore === true,
    // Playable items (CONTRACT 7b); a malformed list throws, answered 400 POST_INVALID.
    play: play.parseItems(studio?.play),
    // Mentions in the caption (CONTRACT 7h): who is kept is decided in studioFor, once the post's audience is known.
    mentions: mentions.parse(studio?.mentions),
    // Passing on (CONTRACT 8f): checked by passOn.check in the route, which sets `passedFrom`.
    passedOn: studio?.passed_on === true,
    // Eyes on (CONTRACT 8f): kept for an Ask with a place, not at home (studioFor).
    eyesOn: studio?.eyes_on === true,
    // Dots on the picture (CONTRACT 7c); no link under a made-up name. The Studio uploads a post's photo after making
    // the post, so a thing's photo is looked for when its field card is asked for (7d), not here.
    dots: play.parseDots(studio?.dots, { media: true, photo: true, penName, things }),
    takenAt,
    takenHere: studio?.taken_here === true,
    fix: fix && Number.isFinite(Number(fix.latitude)) && Number.isFinite(Number(fix.longitude))
      ? { latitude: Number(fix.latitude), longitude: Number(fix.longitude), at: Date.parse(fix.fix_at || '') }
      : null,
  };
}

/**
 * The Live mark's checks for a post's "now" stamps (weather, sunset; CONTRACT 6d): the app's own camera just now, no
 * album time, and a fix at most 5 minutes old within 200 m of the pin the author placed. Used only here, never kept.
 */
function passesLiveChecks(parsed, row, now = Date.now()) {
  const { fix } = parsed;
  if (parsed.takenAt || !parsed.takenHere || !fix || !Number.isFinite(fix.at)) return false;
  if (fix.at > now + CLOCK_SKEW_MS || now - fix.at > FIX_MAX_AGE_MS) return false;
  if (row.latitude == null || row.longitude == null) return false;
  return haversineMeters(fix.latitude, fix.longitude, row.latitude, row.longitude) <= FIX_NEAR_M;
}

/**
 * The `studio` column for a post about to be written (`row`, as it will be stored): the placements, every stamp's
 * value filled now at the point everyone sees, and Explore when it may be. `underPenName`: under a made-up name.
 */
async function studioFor({ userId, row, parsed, underPenName = false }) {
  const point = displayedPoint(row);
  const placed = Boolean(point);
  const [atHome, town] = placed
    ? await Promise.all([
      momentPlace.isAtHome(userId, row.latitude, row.longitude, { onFailure: true }),
      momentPlace.townAt(point.latitude, point.longitude),
    ])
    : [false, null];
  const stampValues = await momentStamps.valuesFor({
    userId,
    point: placed ? point : { latitude: null, longitude: null },
    // The place everyone else may read, as the post's own place line (never a street line or a home's label): at home
    // the town, as a Moment at home gives its area; elsewhere the label others are shown, or none.
    placeLabel: atHome ? town : feedService().placeLabelForOthers(row),
    town,
    atHome,
    penName: underPenName,
    // A picture from the library isn't "now": no weather or sunset, and its time is the photo's (as a Moment's).
    fresh: !parsed.takenAt,
    takenAt: parsed.takenAt,
    sky: passesLiveChecks(parsed, row),
    elevation: underPenName ? null : store.shownAltitude(parsed.reading, {
      atHome, showArea: row.location_precision !== 'exact_place', unplaced: !placed, floating: false,
    }),
  });
  // Explore is for what anyone near may read on the Place map: never a post kept from Place, for a household or private.
  const toPlace = Array.isArray(row.distribution_targets) && row.distribution_targets.includes('place')
    && row.audience !== 'household' && row.visibility !== 'private';
  const explore = parsed.explore && placed && !atHome && !underPenName && toPlace && EXPLORE_TYPES.includes(row.post_type);
  // Mentions (CONTRACT 7h): the author's connections who may read the post as it will be stored (today's read rule),
  // not blocked either way; none under a made-up name.
  const mentioned = parsed.mentions?.length
    ? await mentions.keep(parsed.mentions, userId, {
      penName: underPenName,
      maySee: (person) => require('./readAccess').canReadPost({ ...row, user_id: userId, is_story: false }, person),
    })
    : [];
  return {
    v: 1,
    stamps: parsed.placements,
    stamp_values: stampValues,
    // The home rules, checked again on every read (momentStamps.valueOf): nothing kept says more than they allow.
    guard: { at_home: atHome, pen_name: Boolean(underPenName), placed },
    ...(parsed.play?.length ? { play: parsed.play } : {}),
    ...(parsed.dots?.length ? { dots: parsed.dots } : {}),
    ...(explore ? { explore: { v: 1, town: town && town !== momentPlace.FALLBACK_LABEL ? town : null } } : {}),
    ...(mentioned.length ? { mentions: mentioned } : {}),
    ...(parsed.passedFrom ? { passed_on: { v: 1, from: parsed.passedFrom } } : {}),
    // eslint-disable-next-line global-require
    ...require('./eyesOn').keptFor({ wanted: parsed.eyesOn, row, atHome }),
  };
}

/** Keeps the Studio's part of a post just written. A failure is logged by the caller; the post stands without it. */
async function save(postId, studio) {
  const { error } = await supabaseAdmin.from('PostStudio').insert({ post_id: postId, studio });
  if (error) throw new Error(`Failed to keep the post's stamps: ${error.message}`);
}

const firstMedia = (row) => {
  const urls = Array.isArray(row?.media_urls) ? row.media_urls : [];
  const first = urls[0];
  return first == null ? null : String(typeof first === 'object' ? first.url || first.key || JSON.stringify(first) : first);
};

/**
 * The post was edited (PATCH /api/posts/:id): its Studio part follows where the edit changed what that part stands on.
 * Before, it was written once and never looked at again, so
 * - a post moved onto its author's home kept `guard.at_home: false`, and its stamps (the place's name, the weather
 *   there) and its place in Explore went on as if it were anywhere else. The home rule only ever tightens here: moved
 *   onto a home it holds from then on, and a post no longer placed is marked so;
 * - a post whose first picture was taken off or replaced kept what was placed on that picture (its stamps, playable
 *   items and dots), and the field cards that name what was in it.
 * A failure is the caller's to log: the edit stands.
 */
async function afterEdit({ userId, before, post }) {
  const moved = before.latitude !== post.latitude || before.longitude !== post.longitude
    || before.location_precision !== post.location_precision;
  const pictureChanged = firstMedia(before) !== firstMedia(post);
  if (!moved && !pictureChanged) return;
  const { data, error } = await supabaseAdmin.from('PostStudio').select('studio').eq('post_id', post.id).maybeSingle();
  if (error) throw new Error(`Failed to read the post's kept value: ${error.message}`);
  if (!data) return;
  const placed = Boolean(displayedPoint(post));
  const atHome = moved && placed
    ? await momentPlace.isAtHome(userId, post.latitude, post.longitude, { onFailure: true })
    : false;
  await changeStudio(post.id, data.studio, (kept) => {
    const set = {};
    if (moved) {
      const guard = { ...(kept.guard || {}), at_home: Boolean(kept.guard?.at_home) || atHome, placed };
      if (!sameValue(guard, kept.guard || {})) set.guard = guard;
      if ((guard.at_home || !placed) && kept.explore) set.explore = null;
    }
    if (pictureChanged) {
      if (kept.dots) set.dots = null;
      if (kept.cards) set.cards = null;
      // Everything the author placed sits on that first picture (a Studio post's one picture, the cover of a Post with
      // several): its stamps and playable items go with it too. Answers already given stay in their own table, unread.
      if (Array.isArray(kept.stamps) && kept.stamps.length) set.stamps = [];
      if (Array.isArray(kept.play) && kept.play.length) set.play = [];
    }
    return set;
  });
}

function sameValue(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => sameValue(a[key], b[key]));
}

function missingFunction(error) {
  return error?.code === 'PGRST202' || error?.code === '42883' || /could not find the function/i.test(error?.message || '');
}

/**
 * Sets the keys that `change(studio)` works out from the post's kept value, in one statement that merges only them and
 * only while they still hold what was read (post_studio_update, migration 20261127140000), so writes at the same moment
 * keep each other; when another write changed them first, reads again and works it out again. Answers the new kept
 * value, or null when the post has none.
 */
async function changeStudio(postId, current, change) {
  let kept = current;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const set = change(kept || {});
    if (!set || !Object.keys(set).length) return kept;
    const same = Object.fromEntries(Object.keys(set).map((key) => [key, kept?.[key] ?? null]));
    const { data, error } = await supabaseAdmin.rpc('post_studio_update', { p_post_id: postId, p_studio: set, p_same: same })
      .select('studio').maybeSingle();
    if (error && missingFunction(error)) {
      // A database without the function yet: today's whole-value write.
      const next = { ...(kept || {}), ...set };
      const { error: plainError } = await supabaseAdmin.from('PostStudio').update({ studio: next }).eq('post_id', postId);
      if (plainError) throw new Error(`Failed to keep the change: ${plainError.message}`);
      return next;
    }
    if (error) throw new Error(`Failed to keep the change: ${error.message}`);
    if (data) return data.studio;
    const { data: fresh, error: readError } = await supabaseAdmin.from('PostStudio').select('studio').eq('post_id', postId).maybeSingle();
    if (readError) throw new Error(`Failed to read the post's kept value: ${readError.message}`);
    if (!fresh || Object.keys(same).every((key) => sameValue(fresh.studio?.[key] ?? null, same[key]))) return null;
    kept = fresh.studio;
  }
  throw Object.assign(new Error('This post is changing right now. Try again in a moment.'), { status: 409, code: 'POST_BUSY' });
}

function shownOf(studio) {
  const guard = studio?.guard || {};
  return momentStamps.shownStamps(studio, { atHome: Boolean(guard.at_home), penName: Boolean(guard.pen_name), placed: guard.placed !== false });
}

/** The shown stamps of each of these posts that the Studio made (6d), by post id; batched for large pages. */
async function stampsFor(posts) {
  const ids = [...new Set((posts || []).map((post) => post?.id).filter(Boolean))];
  if (!ids.length) return new Map();
  const data = await store.readInBatches(ids, (batch) => supabaseAdmin.from('PostStudio')
    .select('post_id, studio').in('post_id', batch), "the posts' stamps");
  return new Map(data.map((row) => [row.post_id, shownOf(row.studio)]));
}

/**
 * The shown stamps, the playable items and the dots of each of these posts that the Studio made, for `viewerId`
 * (CONTRACT 6d, 7b, 7c): { stamps, play, dots }, each by post id. The answers are read alongside the post's own row, never after the page.
 */
// How many Studio rows, and answers, a box read takes before the list falls back to reading the page's own (partsInBox).
const BOX_ROWS = 1000;

/**
 * The Studio rows of the posts in a box and the answers on those with playable items, read BESIDE a list's posts read
 * (the list knows its place first), so the page's Studio parts cost no round after the posts (the opening time, LEAD-3
 * 09:06). Answers null when the box held more than one read takes: the list then reads the page's own.
 */
async function partsInBox({ south, west, north, east }) {
  const pad = 0.03;
  const { data, error } = await supabaseAdmin.from('PostStudio').select('post_id, studio, post:Post!inner(latitude, longitude)')
    .is('post.archived_at', null).eq('post.moderation_state', 'live')
    .gte('post.latitude', south - pad).lte('post.latitude', north + pad)
    .gte('post.longitude', west - pad).lte('post.longitude', east + pad)
    .limit(BOX_ROWS);
  if (error) throw new Error(`Failed to load the posts' Studio parts: ${error.message}`);
  if ((data || []).length >= BOX_ROWS) return null;
  // A page post this read can't have covered (no point inside the padded box) is read by id after all (readerParts).
  const covered = (post) => {
    const lat = post?.latitude ?? post?.effective_latitude;
    const lng = post?.longitude ?? post?.effective_longitude;
    return lat != null && lng != null && lat >= south - 0.02 && lat <= north + 0.02 && lng >= west - 0.02 && lng <= east + 0.02;
  };
  return finishParts(data, covered);
}

/** The same as partsInBox for the posts of these people (Close circle): a page post by anyone else is read by id after. */
async function partsByPeople(userIds) {
  const people = [...new Set((userIds || []).map(String))];
  if (!people.length || people.length > 300) return null;
  // Asked from their posts, which are found by who wrote them: asked from the Studio's side, every Studio post there is was
  // looked up to see whose it was.
  const data = await store.readInBatches(people, (batch) => supabaseAdmin.from('Post').select('id, studio:PostStudio!inner(studio)')
    .in('user_id', batch).is('archived_at', null).eq('moderation_state', 'live')
    .order('created_at', { ascending: false }).limit(BOX_ROWS), "the posts' Studio parts");
  if (data.length >= BOX_ROWS) return null;
  const set = new Set(people);
  return finishParts(data.map((row) => ({ post_id: row.id, studio: row.studio?.studio })), (post) => set.has(String(post?.user_id)));
}

async function finishParts(data, covered) {
  const rows = (data || []).map((row) => ({ post_id: row.post_id, studio: row.studio }));
  const playIds = rows.filter((row) => row.studio?.play?.length).map((row) => row.post_id);
  const askIds = rows.filter((row) => row.studio?.eyes_on?.until).map((row) => row.post_id);
  const [answers, eyes] = await Promise.all([
    playIds.length ? play.answersOn(playIds) : new Map(),
    // eslint-disable-next-line global-require
    askIds.length ? require('./eyesOn').answerCounts(askIds) : new Map(),
  ]);
  if ([...answers.values()].reduce((n, list) => n + list.length, 0) >= play.MAX_ANSWERS_READ) return null;
  return { rows, answers, eyes, covered };
}

async function readerParts(posts, viewerId, { inBox = null, recentPasses = null } = {}) {
  const ids = [...new Set((posts || []).map((post) => post?.id).filter(Boolean))];
  if (!ids.length) return { stamps: new Map(), play: new Map(), dots: new Map(), mentions: new Map(), passes: new Map(), eyes: new Map() };
  // Read beside the posts when the list could (partsInBox); otherwise the page's own rows now.
  let boxed = inBox ? await inBox.catch(() => null) : null;
  // A page post the early read could not cover (a repost of someone else's post, a post with no point) is read by id.
  const uncovered = boxed ? (posts || []).filter((post) => post?.id && !boxed.covered(post)).map((post) => post.id) : [];
  if (boxed && uncovered.length) {
    const [extraData, extraAnswers] = await Promise.all([
      store.readInBatches(uncovered, (batch) => supabaseAdmin.from('PostStudio')
        .select('post_id, studio').in('post_id', batch), "the posts' stamps").catch(() => null),
      play.answersOn(uncovered).catch(() => null),
    ]);
    if (!extraData || !extraAnswers) boxed = null;
    else boxed = { ...boxed, rows: [...boxed.rows, ...extraData], answers: new Map([...boxed.answers, ...extraAnswers]) };
  }
  const wanted = new Set(ids);
  const [rows, answers] = boxed
    ? [boxed.rows.filter((row) => wanted.has(row.post_id)), boxed.answers]
    : await Promise.all([
      store.readInBatches(ids, (batch) => supabaseAdmin.from('PostStudio')
        .select('post_id, studio').in('post_id', batch), "the posts' stamps"),
      play.answersOn(ids).catch(() => null),
    ]);
  const stamps = new Map(rows.map((row) => [row.post_id, shownOf(row.studio)]));
  const dots = new Map(rows.map((row) => [row.post_id, play.dotsFor(row.studio?.dots, row.studio?.cards)]));
  const byId = new Map((posts || []).map((post) => [post.id, post]));
  const withItems = rows.filter((row) => row.studio?.play?.length).map((row) => ({
    id: row.post_id,
    items: row.studio.play,
    // A post is listed as its reader gets it: their own made-up-name post carries their id (penName.present).
    own: String(byId.get(row.post_id)?.user_id) === String(viewerId),
    open: true,
  }));
  const studios = new Map(rows.map((row) => [row.post_id, row.studio || {}]));
  const [played, mentioned, passes, eyes] = await Promise.all([
    answers ? play.playFor(withItems, viewerId, { answers }) : new Map(),
    // Mentions (CONTRACT 7h), without people hidden from this reader.
    mentions.shownFor(rows.map((row) => ({ id: row.post_id, list: row.studio?.mentions })), viewerId, (row) => row.list)
      .catch(() => new Map()),
    // Passing on (CONTRACT 8f): who carried these posts, and what a pass carries.
    // eslint-disable-next-line global-require
    require('./passOn').partsFor(posts, viewerId, studios, { recent: recentPasses }).catch(() => new Map()),
    // Eyes on (CONTRACT 8f): whether the Ask is open and how many answered.
    // eslint-disable-next-line global-require
    require('./eyesOn').partsFor(studios, { counts: boxed?.eyes || null }).catch(() => new Map()),
  ]);
  return { stamps, dots, play: played, mentions: mentioned, passes, eyes };
}

/**
 * The shown stamps of the Studio-made posts whose stored point is in the box (widened as the map's own post read is),
 * by post id: read alongside the map's posts, never after them. Only the posts the map then lists use theirs.
 */
async function stampsInBox({ south, west, north, east }) {
  const pad = 0.02;
  const { data, error } = await supabaseAdmin.from('PostStudio').select('post_id, studio, post:Post!inner(latitude, longitude)')
    .is('post.archived_at', null).eq('post.moderation_state', 'live')
    .gte('post.latitude', south - pad).lte('post.latitude', north + pad)
    .gte('post.longitude', west - pad).lte('post.longitude', east + pad)
    // The newest first: with no order, a box holding more than 1,000 Studio posts gave back any 1,000 of them, and a
    // new post's stamps could be among the ones left out.
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) throw new Error(`Failed to load the posts' stamps: ${error.message}`);
  return new Map((data || []).map((row) => [row.post_id, shownOf(row.studio)]));
}

/** The posts with the stamps the Studio gave them (`stamps`, only on those; every other post as it came). */
function withStamps(posts, stamps) {
  if (!stamps?.size) return posts;
  return posts.map((post) => (stamps.has(post.id) ? { ...post, stamps: stamps.get(post.id) } : post));
}

module.exports = { parse, studioFor, save, afterEdit, changeStudio, shownOf, stampsFor, readerParts, partsInBox, partsByPeople, stampsInBox, withStamps, EXPLORE_TYPES };
