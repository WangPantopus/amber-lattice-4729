/**
 * Saved-search alert fan-out (P6).
 *
 * When a gig is posted (classic `POST /api/gigs` or magic-post), match it
 * against every notifiable `GigSavedSearch` and notify the owners whose
 * criteria it satisfies. Fire-and-forget from the creation paths — a
 * fan-out failure must never fail the post.
 *
 * Matching dimensions (NULL = unconstrained): category (case-insensitive;
 * a native key such as "petcare" matches its label), price window, schedule_type, pay_type, words across the task text, and haversine distance within radius_miles of
 * the saved center. Per-search alerts are throttled to one per
 * `THROTTLE_MINUTES` via `last_notified_at`. Nobody is told of a task from
 * somebody across a block from them, as the task list leaves it out.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { createNotification, pushStoredNotification } = require('./notificationService');
const { pushWindow } = require('./heldPushes');
const { savedSearchAudience } = require('./gig/publication');
const { isLaunchNotificationHidden } = require('../utils/featureFlags');
const logger = require('../utils/logger');
const { typedWords, holdsWord } = require('../utils/typedWords');
const { canonicalGigCategory } = require('./magicTaskService');

const THROTTLE_MINUTES = 30;
const EARTH_RADIUS_MILES = 3958.8;

function haversineMiles(lat1, lon1, lat2, lon2) {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_MILES * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** True when `search` row's criteria all pass for `gig`. */
function matches(search, gig, gigLat, gigLon) {
  if (
    search.category &&
    String(canonicalGigCategory(search.category)).toLowerCase() !== String(canonicalGigCategory(gig.category || '')).toLowerCase()
  ) {
    return false;
  }
  const price = gig.price == null ? null : Number(gig.price);
  if (search.min_price != null && (price == null || price < Number(search.min_price))) return false;
  if (search.max_price != null && (price == null || price > Number(search.max_price))) return false;
  if (search.schedule_type && search.schedule_type !== gig.schedule_type) return false;
  if (search.pay_type && search.pay_type !== gig.pay_type) return false;
  if (search.search) {
    // As the task search finds it: every word, in any order.
    const texts = [gig.title, gig.description, gig.category, ...(gig.tags || [])];
    if (!typedWords(search.search).every((word) => holdsWord(texts, word))) return false;
  }
  const radius = Number(search.radius_miles) || 5;
  return haversineMiles(search.latitude, search.longitude, gigLat, gigLon) <= radius;
}

// The insert result is a hint, never permission to notify. Preserve the actor
// and published revision even when an edit did not advance the scope version.
async function samePost(post) {
  const { data, error } = await supabaseAdmin.from('Gig')
    .select('user_id,created_by,title,updated_at')
    .eq('id', post.id).eq('status', 'open').eq('scope_version', post.scope_version).maybeSingle();
  if (error) throw error;
  return data && data.user_id === post.user_id && data.created_by === post.created_by
    && data.title === post.title && (!post.updated_at || data.updated_at === post.updated_at);
}

const TYPE = 'gig_saved_search_match';

// Recheck the actual matching searches for this person. Another active alert
// cannot stand in for a paused, removed or moved search.
async function stillClaimed(key, post, userId, ids, stamp) {
  for await (const { searchIds } of savedSearchAudience({ ...key, recipientId: userId }, matches)) {
    const current = ids.filter(id => searchIds.includes(id));
    if (!current.length || !(await samePost(post))) return [];
    const { data, error } = await supabaseAdmin.from('GigSavedSearch').select('id')
      .eq('user_id', userId).eq('notify', true).eq('last_notified_at', stamp).in('id', current);
    if (error) throw error;
    return data.map(row => row.id);
  }
  return [];
}

// Claim all matching searches together. The unique notification key prevents
// another effect even after a restart or a later replay outside the throttle.
async function notifyMatches(key, post, { recipientId: userId, searchIds }) {
  const cutoff = new Date(Date.now() - THROTTLE_MINUTES * 60000).toISOString();
  const available = query => query.eq('user_id', userId).eq('notify', true)
    .or(`last_notified_at.is.null,last_notified_at.lt.${cutoff}`);
  const { data: hits, error: readError } = await available(supabaseAdmin.from('GigSavedSearch')
    .select('id,last_notified_at').in('id', searchIds));
  if (readError) throw readError;
  if (!hits.length || !(await samePost(post))) return false;
  const claimedAt = new Date().toISOString();
  const { data: claimed, error } = await available(supabaseAdmin.from('GigSavedSearch')
    .update({ last_notified_at: claimedAt }).in('id', hits.map(s => s.id))).select('id');
  if (error) throw error;
  if (!claimed.length) return false;
  const keep = new Set();
  try {
    const matching = await stillClaimed(key, post, userId, claimed.map(row => row.id), claimedAt);
    if (!matching.length || isLaunchNotificationHidden(TYPE, 'personal')) return false;
    const id = randomUUID();
    const notice = await createNotification({
      id, userId, type: TYPE, sendPush: false,
      title: 'New task matches your saved search',
      body: 'Open the task to see the details.',
      icon: 'search',
      link: `/gigs/${key.gigId}`,
      metadata: { gig_id: key.gigId, saved_search_id: matching[0] },
      idempotencyKey: `gig-search:${key.gigId}:${key.scopeVersion}:${userId}`,
    });
    // A socket error can follow a successful insert. Only this attempt's
    // own stored row counts. Never repeat transport on an ambiguous answer.
    if (!notice) {
      const saved = await supabaseAdmin.from('Notification').select('id').eq('id', id).eq('user_id', userId).maybeSingle();
      if (!saved.data) return false;
    }
    matching.forEach(searchId => keep.add(searchId));
    if (notice) {
      try {
        // A suggestion skipped during quiet hours has no catch-up push.
        const { until } = await pushWindow(userId);
        if (!until) {
          await pushStoredNotification(notice, {
            // A person can pause or move their search while transport preferences are read.
            async canSend() {
              if (!(await stillClaimed(key, post, userId, matching, claimedAt)).length) return false;
              return !(await pushWindow(userId)).until && !isLaunchNotificationHidden(TYPE, 'personal');
            },
          });
        }
      } catch (err) {
        logger.warn('Saved search push unconfirmed', { code: err.code });
      }
    }
    return true;
  } finally {
    for (const row of claimed) {
      if (keep.has(row.id)) continue;
      const old = hits.find(s => s.id === row.id);
      const { error: reset } = await supabaseAdmin.from('GigSavedSearch')
        .update({ last_notified_at: old.last_notified_at }).eq('id', row.id)
        .eq('user_id', userId).eq('last_notified_at', claimedAt);
      if (reset) logger.warn('Could not restore saved search throttle', { code: reset.code });
    }
  }
}

/** Fire and forget from the two existing post routes. No worker or replay queue. */
async function alertMatchingSavedSearches(post, place) {
  let notified = 0;
  try {
    if (!post?.id || !post.scope_version || !Number.isFinite(place?.latitude) || !Number.isFinite(place?.longitude)
      || isLaunchNotificationHidden(TYPE, 'personal')) return { notified };
    const key = { gigId: post.id, scopeVersion: post.scope_version, expectedCutoff: post.undo_expires_at ?? null };
    if (key.expectedCutoff !== null) {
      const remaining = Date.parse(key.expectedCutoff) - Date.now();
      if (!Number.isFinite(remaining) || remaining > 2147483646) return { notified };
      if (remaining >= 0) await delay(remaining + 1, undefined, { ref: false });
    }
    // The publication service pages by recipient and search, checks audience
    // and uses the shown point. Finish each claim before advancing the cursor.
    for await (const candidate of savedSearchAudience(key, matches)) {
      try {
        if (await notifyMatches(key, post, candidate)) notified++;
      } catch (err) {
        logger.warn('Saved search alert failed', { code: err.code });
      }
    }
  } catch (err) {
    logger.error('Saved-search fan-out failed', { gigId: post?.id, code: err.code });
  }
  return { notified };
}

module.exports = { alertMatchingSavedSearches, matches, haversineMiles };
