'use strict';

// Pulse, reinvented, phase 1: My Atlas (coord CONTRACT 6e, GET /api/reinvented/atlas and DELETE /atlas/:id). Every
// Moment a person posted while their `pulse_reinvented` switch was on is kept (`post_metadata.moment.kept`, set at
// posting in routes/moments.js; jobs/momentsCleanup leaves its files), and listed here for them alone, live or ended,
// with its picture. "Delete for good" ends it, removes its files and the row's picture keys at once.

const supabaseAdmin = require('../../config/supabaseAdmin');
const store = require('../moments/momentStore');
const penName = require('../penName');
const { MAX_DISPLAY_OFFSET_DEGREES } = require('../../utils/locationPrivacy');

const DEFAULT_LIMIT = 30;
const MAX_IN_BOX = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

// Kept, never deleted (today's Delete or Delete for good both archive it) and never removed by moderation.
const keptOnly = (query) => query.eq('is_story', true)
  .eq('post_metadata->moment->>kept', 'true')
  .is('archived_at', null)
  .neq('moderation_state', 'removed');

function encodeCursor(row) {
  return Buffer.from(JSON.stringify({ v: 1, at: row.created_at, id: row.id })).toString('base64url');
}

function decodeCursor(text) {
  if (text == null || text === '') return null;
  try {
    const state = JSON.parse(Buffer.from(String(text), 'base64url').toString('utf8'));
    if (state?.v === 1 && typeof state.at === 'string' && !Number.isNaN(Date.parse(state.at)) && UUID.test(String(state.id))) {
      return state;
    }
  } catch {
    // falls through
  }
  throw fail(400, 'INVALID_CURSOR', 'This list has changed. Pull to refresh.');
}

// Newest first, then by id: the order of the list and of its cursor.
function newerFirst(a, b) {
  const byTime = Date.parse(b.created_at) - Date.parse(a.created_at);
  if (byTime) return byTime;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

function belowCursor(row, cursor) {
  if (!cursor) return true;
  const at = Date.parse(row.created_at);
  const mark = Date.parse(cursor.at);
  return at < mark || (at === mark && row.id < cursor.id);
}

/** The caller's own kept Moments under their own account, newest first, below the cursor or in the box. */
async function ownRows(userId, { cursor, box, size }) {
  let query = keptOnly(supabaseAdmin.from('Post').select(store.MOMENT_SELECT)).eq('user_id', userId);
  if (box) {
    query = query.gte('latitude', box.south - MAX_DISPLAY_OFFSET_DEGREES).lte('latitude', box.north + MAX_DISPLAY_OFFSET_DEGREES)
      .gte('longitude', box.west - MAX_DISPLAY_OFFSET_DEGREES).lte('longitude', box.east + MAX_DISPLAY_OFFSET_DEGREES);
  }
  if (cursor) query = query.lte('created_at', cursor.at);
  // With a cursor the read begins at the cursor's own row, which is dropped below: one more row is read for it. Without
  // it a page after the first never held more than `size` rows, so it said nothing was left and the list ended there.
  const { data, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false })
    .limit(size + (cursor ? 2 : 1));
  if (error) throw new Error(`Failed to load your Atlas: ${error.message}`);
  return (data || []).filter((row) => belowCursor(row, cursor));
}

// The caller's made-up-name rows are read in batches of this many, for at most this many batches.
const PEN_BATCH = 200;
const PEN_ROUNDS = 10;

/**
 * The caller's own kept Moments under their made-up name (only their own lists ever hold them), as ownRows. Their
 * made-up-name rows are of every kind (posts as well as Moments, kept or not), so they are read on, batch after batch,
 * until a page of kept Moments is found or the rows end: cut to the newest 200 of any kind first, the kept Moments
 * older than those never showed, by date or on the map.
 */
async function penNameRows(userId, { cursor, box, size }) {
  const found = [];
  let before = cursor ? cursor.at : null;
  for (let round = 0; round < PEN_ROUNDS && found.length <= size; round += 1) {
    // eslint-disable-next-line no-await-in-loop
    const owned = await penName.owner.owned(userId, 'post', { before, limit: PEN_BATCH });
    if (!owned.length) break;
    // A hundred ids a read, side by side: two hundred in one made the request line too long.
    // eslint-disable-next-line no-await-in-loop
    const data = await store.readInBatches(owned.map((row) => row.id), (batch) => {
      let query = keptOnly(supabaseAdmin.from('Post').select(store.MOMENT_SELECT))
        .in('id', batch).eq('identity_context_type', penName.KIND);
      if (box) {
        query = query.gte('latitude', box.south - MAX_DISPLAY_OFFSET_DEGREES).lte('latitude', box.north + MAX_DISPLAY_OFFSET_DEGREES)
          .gte('longitude', box.west - MAX_DISPLAY_OFFSET_DEGREES).lte('longitude', box.east + MAX_DISPLAY_OFFSET_DEGREES);
      }
      return query;
    }, 'your Atlas');
    found.push(...data.filter((row) => belowCursor(row, cursor)));
    if (owned.length < PEN_BATCH) break;
    before = owned[owned.length - 1].created_at;
  }
  return found;
}

function inBox(moment, box) {
  return moment.latitude != null && moment.longitude != null
    && moment.latitude >= box.south && moment.latitude <= box.north
    && moment.longitude >= box.west && moment.longitude <= box.east;
}

/**
 * GET /api/reinvented/atlas for `userId` (CONTRACT 6e): by date (`cursor`, `limit`) or in a box (`box`, up to 500).
 * Each Moment as GET /api/moments/:id answers its author, its picture kept for them after it ended.
 */
async function atlasFor(userId, { cursor: cursorText = null, limit = DEFAULT_LIMIT, box = null } = {}) {
  const cursor = box ? null : decodeCursor(cursorText);
  const size = box ? MAX_IN_BOX : limit;
  const [own, underPenName] = await Promise.all([
    ownRows(userId, { cursor, box, size }),
    penNameRows(userId, { cursor, box, size }),
  ]);
  const rows = [...own, ...underPenName].sort(newerFirst);
  const page = rows.slice(0, size);
  const moments = await store.serializeMoments(page, userId, { keptEnded: true });
  if (box) return { moments: moments.filter((moment) => inBox(moment, box)), next_cursor: null };
  return { moments, next_cursor: rows.length > size ? encodeCursor(page[page.length - 1]) : null };
}

/**
 * DELETE /api/reinvented/atlas/:id — Delete for good (CONTRACT 6e): the author's own Moment ends if it hasn't, its
 * files go and the row keeps no picture keys. A Moment a review holds keeps its files until the review is done.
 */
async function deleteForGood(userId, id) {
  if (!UUID.test(String(id))) throw fail(404, 'MOMENT_NOT_FOUND', 'This Moment could not be found.');
  const row = await store.ownMoment(id, userId);
  if (!row) throw fail(404, 'MOMENT_NOT_FOUND', 'This Moment could not be found.');
  if (await store.filesHeld(row)) {
    throw fail(409, 'MOMENT_HELD', 'This Moment is being reviewed. You can delete it for good once the review is done.');
  }
  if (!row.archived_at) await store.deleteMoment(row);
  const current = await store.loadMoment(id) || row;
  if (!store.meta(current).purged_at && !(await store.purgeFiles(current))) {
    throw fail(409, 'MOMENT_HELD', 'This Moment is being reviewed. You can delete it for good once the review is done.');
  }
  const purged = await store.loadMoment(id) || current;
  // Nothing of it stays on the row: its picture keys, and with them its voice (the words heard in it too), its
  // whispers and its motion, whose files went with the folder.
  await store.updateMoment(purged, {
    moment: { media: null, sound: null, whispers: null, motion: null, deleted_for_good_at: new Date().toISOString() },
  });
}

module.exports = { atlasFor, deleteForGood };
