'use strict';

// Pulse, reinvented, phase 3: Eyes on (coord CONTRACT 8f, second half). Ask a place a question; people who are there
// now answer with a Live photo. An Ask made in the Studio with `studio.eyes_on` keeps `eyes_on: { v, until }` in its
// PostStudio row (open 6 hours); an answer is a photo Moment taken there now with `eyes_on_for`. A reader's own place
// only ever arrives in a POST body and is never kept or logged (LEAD-3 06:55). Nobody is told a person is near a place.

const supabaseAdmin = require('../../config/supabaseAdmin');
const { haversineMeters } = require('../../utils/trustState');

const OPEN_MS = 6 * 60 * 60 * 1000;
// An Eyes-on Ask is asked of a picked public place (a venue: LEAD-3 07:03); "there now" is within this of the place.
const NEAR_M = 300;
const LIST = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOW_SOURCES = ['gps', 'capture'];
// A little over NEAR_M in degrees, for the database's first, wider cut.
const PAD = 0.006;
// The most answers counted for one read of counts, and the most rows one read answers (the database's cap).
const MAX_COUNTED = 2000;
const ROWS_PER_READ = 1000;

function fail(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

// eslint-disable-next-line global-require
const readAccess = () => require('./readAccess');

// eslint-disable-next-line global-require
const venueTagged = (placeId, accuracy) => require('../../utils/postPlaceTag').taggedPlaceKind(placeId, accuracy) === 'venue';

/**
 * Whether an Ask sent with `eyes_on` may be one (checked in the route before posting): an Ask that tags a venue, a
 * public place picked with the place picker. Throws 400 otherwise.
 */
function checkAsk({ postType, placeId, accuracy, latitude, longitude }) {
  if (postType !== 'ask_local') throw fail(400, 'EYES_ON_INVALID', 'Eyes on is for a question.');
  if (latitude == null || longitude == null || !venueTagged(placeId, accuracy)) {
    throw fail(400, 'EYES_ON_NEEDS_PLACE', "Pick the place you're asking about.");
  }
}

/**
 * The Studio row's part for a new Ask (`eyes_on: true` sent, checkAsk passed): open for 6 hours, with the picked place's
 * own point (a public place, so its point is no one's). Never at the asker's home.
 */
function keptFor({ wanted, row, atHome }) {
  if (!wanted || row.post_type !== 'ask_local' || atHome || !venueTagged(row.geocode_place_id, row.geocode_accuracy)) return {};
  const latitude = row.effective_latitude ?? row.latitude;
  const longitude = row.effective_longitude ?? row.longitude;
  if (latitude == null || longitude == null) return {};
  return { eyes_on: { v: 1, until: new Date(Date.now() + OPEN_MS).toISOString(), place: { latitude, longitude } } };
}

const placeOf = (row) => (row.studio?.eyes_on?.place?.latitude != null ? row.studio.eyes_on.place : null);

function point(body) {
  const latitude = Number(body?.latitude);
  const longitude = Number(body?.longitude);
  if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) || body?.latitude == null || body?.longitude == null) {
    throw fail(400, 'EYES_ON_INVALID', 'Send where you are as latitude and longitude.');
  }
  return { latitude, longitude };
}

/**
 * The open Eyes-on Asks around `box` (a point), within `pad` degrees of latitude (a little over the "near you" reach by
 * default; constellations pass their own five miles), or among `ids`.
 */
async function openAsks({ box = null, ids = null, pad = PAD }) {
  const { POST_READ_SELECT } = readAccess();
  let query = supabaseAdmin.from('PostStudio')
    .select(`post_id, studio, post:Post!inner(${POST_READ_SELECT}, content, created_at, effective_latitude, effective_longitude, location_precision, post_type)`)
    .gt('studio->eyes_on->>until', new Date().toISOString()).is('post.archived_at', null).eq('post.moderation_state', 'live');
  if (box) {
    // A degree of longitude narrows toward the poles: widened by the latitude, not by a fixed half more (which fell
    // short of the reach north of about 48 degrees).
    const lngPad = pad / Math.max(0.2, Math.cos((box.latitude * Math.PI) / 180));
    query = query.gte('post.latitude', box.latitude - pad).lte('post.latitude', box.latitude + pad)
      .gte('post.longitude', box.longitude - lngPad).lte('post.longitude', box.longitude + lngPad);
  }
  if (ids) query = query.in('post_id', ids);
  const { data, error } = await query.limit(200);
  if (error) throw new Error(`Failed to load open Eyes-on asks: ${error.message}`);
  return data || [];
}

const EYES_ID_BATCH = 100;

async function answerCounts(askIds) {
  const counts = new Map(askIds.map((id) => [id, 0]));
  if (!askIds.length) return counts;
  const batches = [];
  for (let at = 0; at < askIds.length; at += EYES_ID_BATCH) batches.push(askIds.slice(at, at + EYES_ID_BATCH));
  // Batch askIds by 100 to avoid HTTP 414 on dense Studio boxes, paginating each batch up to MAX_COUNTED.
  const perBatch = await Promise.all(batches.map(async (batch) => {
    const rows = [];
    for (let from = 0; from < MAX_COUNTED; from += ROWS_PER_READ) {
      const { data: page, error } = await supabaseAdmin.from('Post')
        .select('eyes_on_for:post_metadata->moment->>eyes_on_for, seal:post_metadata->moment->seal, guess:post_metadata->moment->guess, state:post_metadata->moment->>state, share_at:post_metadata->moment->>share_at, story_expires_at, audience, moderation_state, archived_at')
        .eq('is_story', true).in('post_metadata->moment->>eyes_on_for', batch).is('archived_at', null).eq('moderation_state', 'live')
        .order('created_at', { ascending: true }).order('id', { ascending: true })
        .range(from, Math.min(from + ROWS_PER_READ, MAX_COUNTED) - 1);
      if (error) throw new Error(`Failed to count answers: ${error.message}`);
      rows.push(...(page || []));
      if ((page || []).length < ROWS_PER_READ) break;
    }
    return rows;
  }));
  const data = perBatch.flat();
  // eslint-disable-next-line global-require
  const { isSealed } = require('./seal');
  // eslint-disable-next-line global-require
  const { hasEnded, isPublished } = require('../moments/momentStore');
  for (const row of data) {
    // An unopened relic (8g) and a live guess the spot (5b) are counted nowhere until they open or end.
    const asRow = {
      post_metadata: { moment: { seal: row.seal || undefined, state: row.state || undefined, share_at: row.share_at || undefined } },
      story_expires_at: row.story_expires_at, moderation_state: row.moderation_state, archived_at: row.archived_at,
    };
    // The number is the same for every reader, so it counts only answers every reader of the Ask could be shown: not
    // one waiting for its picture check or its "Share later" time, and not one for its author's connections alone.
    // (An answer from someone a reader blocked is still in the number; it is never listed for them.)
    if (!isPublished(asRow) || row.audience === 'connections') continue;
    if (row.seal && isSealed(asRow)) continue;
    if (row.guess && !hasEnded(asRow)) continue;
    const id = row.eyes_on_for;
    if (counts.has(id)) counts.set(id, counts.get(id) + 1);
  }
  return counts;
}

/** POST /eyes-on/near — { latitude, longitude } (never kept): the open Eyes-on Asks near the reader that they may read. */
async function near(userId, body) {
  const here = point(body);
  const rows = await openAsks({ box: here });
  const close = rows.filter((row) => {
    const at = placeOf(row);
    return at && haversineMeters(here.latitude, here.longitude, at.latitude, at.longitude) <= NEAR_M;
  });
  // The same rule as one canReadPost each, with what they share (the reader's blocks and connections) read once.
  const mayRead = new Set((await readAccess().readablePosts(close.map((row) => row.post), userId)).map((post) => post.id));
  const readable = close.filter((row) => mayRead.has(row.post.id));
  readable.sort((a, b) => String(b.post.created_at).localeCompare(String(a.post.created_at)));
  const page = readable.slice(0, LIST);
  // eslint-disable-next-line global-require
  // An Ask under a made-up name is stored under the system account: its author is the made-up name (authorsFor),
  // never that account.
  const [authors, counts] = await Promise.all([require('../moments/momentStore').authorsFor(page.map((r) => r.post)),
    answerCounts(page.map((r) => r.post_id))]);
  // eslint-disable-next-line global-require
  const { isPenNameRow } = require('../penName');
  const authorOf = (post) => authors.get(String(isPenNameRow(post) ? post.identity_context_id : post.user_id)) || null;
  return {
    asks: page.map((row) => ({
      id: row.post_id,
      question: String(row.post.content || '').slice(0, 280),
      place: row.post.location_name || null,
      author: authorOf(row.post),
      at: row.post.created_at,
      until: row.studio.eyes_on.until,
      answers: counts.get(row.post_id) || 0,
    })),
  };
}

/**
 * The checks an answer passes when posted (`eyes_on_for`): a photo taken now, within NEAR_M of the Ask's shown point, of
 * an open Ask the poster may read, never from the poster's own home. Answers the Ask's id.
 */
async function checkAnswer(userId, askId, { kind, source, latitude, longitude, atHome }) {
  if (!UUID.test(String(askId || ''))) throw fail(400, 'EYES_ON_INVALID', 'Send the Ask as eyes_on_for.');
  if (kind !== 'photo' || !NOW_SOURCES.includes(source)) throw fail(400, 'EYES_ON_INVALID', 'Answer with a photo you take there now.');
  const [row] = await openAsks({ ids: [String(askId).toLowerCase()] });
  if (!row || !(await readAccess().canReadPost(row.post, userId).catch(() => false))) {
    throw fail(404, 'EYES_ON_NOT_FOUND', 'This question is closed or could not be found.');
  }
  if (atHome) throw fail(422, 'EYES_ON_AT_HOME', "An answer can't be taken at your home.");
  const at = placeOf(row);
  if (!at || latitude == null || haversineMeters(latitude, longitude, at.latitude, at.longitude) > NEAR_M) {
    throw fail(422, 'EYES_ON_TOO_FAR', 'Answer from the place the question is about.');
  }
  return row.post_id;
}

/** For the Asks on a page (switch-on reader): `eyes_on: { open, until, answers }` by post id, from their Studio rows. */
async function partsFor(studios, { counts: early = null } = {}) {
  const asks = [...studios.entries()].filter(([, studio]) => studio?.eyes_on?.until);
  const out = new Map();
  if (!asks.length) return out;
  // Counts read beside a list's posts (postStudio.partsInBox) are used when they cover every Ask here.
  const counts = early && asks.every(([id]) => early.has(id)) ? early : await answerCounts(asks.map(([id]) => id));
  for (const [id, studio] of asks) {
    out.set(id, { eyes_on: { open: Date.parse(studio.eyes_on.until) > Date.now(), until: studio.eyes_on.until, answers: counts.get(id) || 0 } });
  }
  return out;
}

module.exports = { checkAsk, keptFor, near, checkAnswer, partsFor, openAsks, answerCounts, NEAR_M };
