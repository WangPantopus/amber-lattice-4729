/**
 * Block Service
 *
 * Provides a cached bidirectional block check: isBlocked(userId1, userId2)
 * returns true if EITHER user has blocked the other.
 *
 * Uses a short TTL in-memory cache (60s) keyed on the sorted user ID pair
 * to avoid hitting the DB on every message send or chat creation.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { GeoCache } = require('../utils/geoCache');

const CACHE_TTL_MS = 60_000; // 60 seconds
const cache = new GeoCache(5000); // sorted user pair → blocked boolean
const listCache = new GeoCache(5000); // user → every counterpart across a block (recentBlockedUserIds)
let revision = 0;

function blockCheckUnavailable() {
  return Object.assign(new Error('Messaging authorization is temporarily unavailable. Please retry.'), {
    code: 'BLOCK_CHECK_UNAVAILABLE', status: 503,
  });
}

function cacheKey(id1, id2) {
  return id1 < id2 ? `${id1}:${id2}` : `${id2}:${id1}`;
}

/**
 * Returns true if either userId1 has blocked userId2 or vice versa.
 */
async function isBlocked(userId1, userId2) {
  if (!userId1 || !userId2 || String(userId1) === String(userId2)) return false;

  const key = cacheKey(String(userId1), String(userId2));
  const cached = cache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  // A block/unblock can complete while the query is in flight. Never publish
  // its old result after invalidation; re-read the current persisted decision.
  for (let attempt = 0; attempt < 3; attempt++) {
    const started = revision;
    try {
      const { count, error } = await supabaseAdmin
        .from('UserBlock')
        .select('id', { count: 'exact', head: true })
        .or(
          `and(blocker_user_id.eq.${userId1},blocked_user_id.eq.${userId2}),` +
          `and(blocker_user_id.eq.${userId2},blocked_user_id.eq.${userId1})`
        );

      if (error || !Number.isInteger(count) || count < 0) {
        throw error || new Error('Missing block count');
      }

      if (started !== revision) continue;
      const blocked = count > 0;
      hearBlocks();
      cache.set(key, blocked, CACHE_TTL_MS);
      return blocked;
    } catch (err) {
      logger.error('[blockService] isBlocked error', { error: err.message });
      throw blockCheckUnavailable();
    }
  }
  throw blockCheckUnavailable();
}

/**
 * Invalidate the cache entry for a user pair (call after block/unblock).
 */
function invalidateBlockCache(userId1, userId2) {
  const key = cacheKey(String(userId1), String(userId2));
  revision++;
  cache.delete(key);
  listCache.delete(String(userId1));
  listCache.delete(String(userId2));
}

// A block or unblock committed by any process (the UserBlock change signal) clears what this one remembers of the pair.
// Subscribed at the first remembered answer: at load time the listener's own modules may still be loading this one.
let listening = false;
function hearBlocks() {
  if (listening) return;
  listening = true;
  require('./syncChangedService').onChange((change) => {
    if (change.t === 'UserBlock' && change.u && change.b) invalidateBlockCache(change.u, change.b);
  });
}

/**
 * blockedUserIds as isBlocked remembers its answers: for up to 60 seconds, and never past a block or unblock made
 * through this process. For a check on every message, where the database decides again as it stores the message.
 */
async function recentBlockedUserIds(userId) {
  const key = String(userId);
  const cached = listCache.get(key);
  if (cached !== undefined) return cached;
  const started = revision;
  const ids = await blockedUserIds(userId);
  hearBlocks();
  if (started === revision) listCache.set(key, ids, CACHE_TTL_MS);
  return ids;
}

/**
 * Every counterpart the user has blocked or is blocked by (UserBlock, both
 * directions). Same unavailable contract as isBlocked: a failed read throws
 * rather than reporting "nobody blocked".
 */
async function blockedUserIds(userId) {
  if (!userId) return new Set();
  const { data, error } = await supabaseAdmin
    .from('UserBlock')
    .select('blocker_user_id, blocked_user_id')
    .or(`blocker_user_id.eq.${userId},blocked_user_id.eq.${userId}`);
  if (error || !Array.isArray(data)) {
    logger.warn('blockService.blockedUserIds unavailable', { userId, error: error?.message });
    throw blockCheckUnavailable();
  }
  return blockedIdsFromRows(userId, data);
}

/** The counterparts in this person's UserBlock rows (blocker_user_id, blocked_user_id), either direction. */
function blockedIdsFromRows(userId, rows) {
  const ids = new Set();
  for (const row of rows) {
    ids.add(String(row.blocker_user_id) === String(userId) ? row.blocked_user_id : row.blocker_user_id);
  }
  ids.delete(userId);
  return ids;
}

/**
 * Which of these businesses this person may start nothing new with: a Set of their ids in lower case. A block either way
 * counts, with the business's own account or with one of its owners: a business has no Block button of its own, so its
 * owner's is the business's. Other staff's blocks stay their own.
 *
 * Only for what starts new (an order, a booking, a request, a bid). What was ordered, booked or paid before the block goes
 * on by isBlocked, as before. Whoever is refused reads what a block with the business itself answers, never who blocked whom
 * nor who owns it. One read, remembered as recentBlockedUserIds does; the owners are read, once for all of them, only for
 * somebody with a block. Same unavailable contract as isBlocked: a failed read throws.
 */
async function blockedBusinesses(personId, businessIds) {
  const ids = [...new Set((businessIds || []).filter(Boolean).map((id) => String(id).toLowerCase()))];
  if (!personId || !ids.length) return new Set();
  const person = String(personId).toLowerCase();
  const blocked = new Set([...await recentBlockedUserIds(person)].map((id) => String(id).toLowerCase()));
  if (!blocked.size) return new Set();
  const out = new Set(ids.filter((id) => blocked.has(id)));
  const rest = ids.filter((id) => !out.has(id));
  let owners;
  try {
    owners = await require('./businessMoney/shared').readByIds(rest, (some) => supabaseAdmin.from('BusinessTeam').select('business_user_id, user_id')
      .in('business_user_id', some).eq('role_base', 'owner').eq('is_active', true));
  } catch (err) {
    logger.warn('blockService.blockedBusinesses unavailable', { error: err.message });
    throw blockCheckUnavailable();
  }
  // Two owners of one business across a block: it is still the business of both.
  const own = new Set(owners.filter((row) => String(row.user_id) === person).map((row) => row.business_user_id));
  for (const row of owners) if (blocked.has(String(row.user_id)) && !own.has(row.business_user_id)) out.add(String(row.business_user_id));
  return out;
}

/**
 * When the first block standing between this person and the business, or an owner of it, was made; null with none. For what
 * was paid for before it. Same unavailable contract as isBlocked.
 */
async function blockedWithBusinessSince(personId, businessId) {
  const { data: owners, error } = await supabaseAdmin.from('BusinessTeam').select('user_id')
    .eq('business_user_id', businessId).eq('role_base', 'owner').eq('is_active', true);
  const ids = [businessId, ...(owners || []).map((row) => row.user_id)].join(',');
  const { data, error: unread } = error ? { error } : await supabaseAdmin.from('UserBlock').select('created_at')
    .or(`and(blocker_user_id.eq.${personId},blocked_user_id.in.(${ids})),and(blocked_user_id.eq.${personId},blocker_user_id.in.(${ids}))`)
    .order('created_at', { ascending: true }).limit(1);
  if (unread) {
    logger.warn('blockService.blockedWithBusinessSince unavailable', { error: unread.message });
    throw blockCheckUnavailable();
  }
  return data?.[0]?.created_at || null;
}

/** blockedBusinesses for one business. The id of a person in its place is asked as isBlocked asks: a task's poster may be either. */
async function isBlockedWithBusiness(personId, businessId) {
  return (await blockedBusinesses(personId, [businessId])).size > 0;
}

/**
 * Whether blockerId has a personal block (UserBlock) on viewerId, in that one direction. Profiles and search hide a
 * blocker from the person they blocked, while the blocker still sees them (routes/users.js personalBlockersOf). Same
 * unavailable contract as isBlocked: a failed read throws rather than reporting "not blocked".
 */
async function hasBlocked(blockerId, viewerId) {
  if (!blockerId || !viewerId || String(blockerId) === String(viewerId)) return false;
  const { count, error } = await supabaseAdmin
    .from('UserBlock')
    .select('id', { count: 'exact', head: true })
    .eq('blocker_user_id', blockerId)
    .eq('blocked_user_id', viewerId);
  if (error || !Number.isInteger(count)) {
    logger.warn('blockService.hasBlocked unavailable', { error: error?.message });
    throw blockCheckUnavailable();
  }
  return count > 0;
}

/**
 * A block ends the two people's follows, both ways; new follows are refused once it is recorded. Throws when either
 * delete fails (BLOCK_INCOMPLETE, 503), so a block is never reported done with a follow left. The block routes call it
 * before recording the block, so a failure changes nothing and the person can block again (the apps offer Block only
 * while no block is on record), and again after, for a follow added in between.
 */
async function removeFollowsBetween(userId1, userId2) {
  const results = await Promise.all([
    supabaseAdmin.from('UserFollow').delete().eq('follower_id', userId1).eq('following_id', userId2),
    supabaseAdmin.from('UserFollow').delete().eq('follower_id', userId2).eq('following_id', userId1),
  ]);
  const failed = results.find((result) => result.error);
  if (failed) {
    logger.warn('[blockService] follow removal failed', { error: failed.error.message });
    throw Object.assign(new Error('Blocking didn\'t finish. Please try again.'), { code: 'BLOCK_INCOMPLETE', status: 503 });
  }
}

/**
 * A filter for Notification queries (lists and counts) that leaves out the notices whose actor
 * (metadata.user_id) is across a block from userId, in either direction: blocks hide people from
 * each other, including what they did before the block. A notice with no actor stays. If the block
 * list can't be read, refuse the read rather than bringing back a blocked person's notices.
 * `blockedRead` is blockedUserIds(userId) already started by the caller, for one read per request.
 * @returns {Promise<(query: object) => object>}
 */
async function notificationBlockFilter(userId, blockedRead) {
  const blocked = await (blockedRead || blockedUserIds(userId));
  if (!blocked.size) return (query) => query;
  const ids = [...blocked].join(',');
  return (query) => query.or(`metadata->>user_id.is.null,metadata->>user_id.not.in.(${ids})`);
}

// ── Blocking a note's sender ──────────────────────────────────────────────────────────────────────────────────────
// "Block this sender" on a note to an address stops that sender's notes (routes/neighborMessages.js) and nothing else.
// It is a "PostMute" row of its own kind, never a "UserBlock" row: everything that reads "UserBlock" (feeds, replies,
// chats, follows, Moments, listings, mail and cards in the database) would hide or refuse the sender under their own
// name, and the person who blocked could tell from that who sent the note. Only the note flow and the blocked list
// read these rows; muted_entity_id holds the sender's account id and is never shown ("Anonymous sender").
const NOTE_SENDER_BLOCK = 'note_sender_block';

/** Which of these two people blocked the other as a note's sender: a Set of their ids, empty when neither did. */
async function noteSenderBlockers(userId1, userId2) {
  if (!userId1 || !userId2 || String(userId1) === String(userId2)) return new Set();
  const { data, error } = await supabaseAdmin
    .from('PostMute')
    .select('user_id')
    .eq('muted_entity_type', NOTE_SENDER_BLOCK)
    .or(
      `and(user_id.eq.${userId1},muted_entity_id.eq.${userId2}),` +
      `and(user_id.eq.${userId2},muted_entity_id.eq.${userId1})`
    );
  if (error || !Array.isArray(data)) {
    logger.warn('blockService.noteSenderBlockers unavailable', { error: error?.message });
    throw blockCheckUnavailable();
  }
  return new Set(data.map((row) => String(row.user_id)));
}

/** Records that blockerId blocked senderId as a note's sender. A repeat is the same block. */
async function blockNoteSender(blockerId, senderId) {
  // "PostMute" is unique on an expression an upsert can't name: read first, and a request that loses the race
  // (23505) is the same block.
  const { data: existing, error: readError } = await supabaseAdmin
    .from('PostMute')
    .select('id')
    .eq('user_id', blockerId)
    .eq('muted_entity_type', NOTE_SENDER_BLOCK)
    .eq('muted_entity_id', String(senderId))
    .limit(1);
  if (readError) throw readError;
  if (existing?.length) return;
  const { error } = await supabaseAdmin
    .from('PostMute')
    .insert({ user_id: blockerId, muted_entity_type: NOTE_SENDER_BLOCK, muted_entity_id: String(senderId) });
  if (error && error.code !== '23505') throw error;
}

/** This person's blocks of note senders, newest first: [{ id, created_at }] (never who was blocked). */
async function noteSenderBlocksOf(userId) {
  const { data, error } = await supabaseAdmin
    .from('PostMute')
    .select('id, created_at')
    .eq('user_id', userId)
    .eq('muted_entity_type', NOTE_SENDER_BLOCK)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

/** Undoes one of this person's note-sender blocks by its row id (the blocked list's `anonymous:<id>` handle). */
async function unblockNoteSender(userId, blockId) {
  const { error } = await supabaseAdmin
    .from('PostMute')
    .delete()
    .eq('id', blockId)
    .eq('user_id', userId)
    .eq('muted_entity_type', NOTE_SENDER_BLOCK);
  if (error) throw error;
}

module.exports = {
  isBlocked, isBlockedWithBusiness, blockedBusinesses, blockedWithBusinessSince, hasBlocked, blockedUserIds, recentBlockedUserIds, blockedIdsFromRows, notificationBlockFilter, invalidateBlockCache,
  blockCheckUnavailable, removeFollowsBetween,
  NOTE_SENDER_BLOCK, noteSenderBlockers, blockNoteSender, noteSenderBlocksOf, unblockNoteSender,
};
