/**
 * Saved-search alert fan-out (P6).
 *
 * When a gig is posted (classic `POST /api/gigs` or magic-post), match it
 * against every notifiable `GigSavedSearch` and notify the owners whose
 * criteria it satisfies. Fire-and-forget from the creation paths — a
 * fan-out failure must never fail the post.
 *
 * Matching dimensions (NULL = unconstrained): category (case-insensitive;
 * a native key such as "petcare" matches its label), price window, schedule_type, pay_type, keyword (substring
 * of title/description), and haversine distance within radius_miles of
 * the saved center. Per-search alerts are throttled to one per
 * `THROTTLE_MINUTES` via `last_notified_at`. Nobody is told of a task from
 * somebody across a block from them, as the task list leaves it out.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { createNotification } = require('./notificationService');
const parsePoint = require('../utils/parsePostGISPoint');
const { isLaunchNotificationHidden } = require('../utils/featureFlags');
const { clinicalDirectoryOnly } = require('../utils/clinicalDirectory');
const { blockedUserIds } = require('./blockService');
const logger = require('../utils/logger');
const { typedWords, holdsWord } = require('../utils/typedWords');
const { canonicalGigCategory } = require('./magicTaskService');
const { gigShownPoint } = require('../utils/locationPrivacy');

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

/**
 * Everybody across a block, either way, from the task's poster: the account it is posted as, and the person who posted it
 * for a business. If the blocks can't be read this throws, and no alert goes out.
 */
async function acrossABlock(gig) {
  const posters = [...new Set([gig.user_id, gig.created_by].filter(Boolean))];
  const blocked = await Promise.all(posters.map(blockedUserIds));
  return new Set(blocked.flatMap((ids) => [...ids].map(String)));
}

// The insert result is a hint, never permission to notify. In particular Magic
// posts are open during Undo. Use the same visible point as the task list.
async function currentPost(post) {
  const { data: gig, error } = await supabaseAdmin.from('Gig')
    .select('id,user_id,created_by,status,title,description,category,price,tags,schedule_type,pay_type,scope_version,undo_expires_at,deadline,exact_location,location_precision,reveal_policy')
    .eq('id', post.id).eq('status', 'open').eq('scope_version', post.scope_version).maybeSingle();
  if (error) throw error;
  if (!gig || gig.user_id !== post.user_id || gig.created_by !== post.created_by || gig.title !== post.title ||
      (gig.undo_expires_at ?? null) !== (post.undo_expires_at ?? null) ||
      (gig.deadline && !(Date.parse(gig.deadline) > Date.now())) ||
      (gig.undo_expires_at && !(Date.parse(gig.undo_expires_at) < Date.now())) ||
      clinicalDirectoryOnly(gig.title, gig.description, ...(gig.tags || []))) return null;
  const point = parsePoint(gig.exact_location);
  if (!Number.isFinite(point?.latitude) || !Number.isFinite(point?.longitude)) return null;
  const coords = gigShownPoint(point, gig);
  return coords ? { gig, coords } : null;
}

function eligible(search, { gig, coords }) {
  return search.notify && search.user_id !== gig.user_id && search.user_id !== gig.created_by &&
    (!search.last_notified_at || Date.parse(search.last_notified_at) < Date.now() - THROTTLE_MINUTES * 60000) &&
    matches(search, gig, coords.latitude, coords.longitude);
}

// One conditional write claims the matching searches of one recipient. An
// opt-out or a competing alert wins over this scan. Never roll back a newer
// claim or another person's search if a notice was suppressed.
async function notifyMatches(post, userId, hits) {
  const claimedAt = new Date().toISOString();
  const cutoff = new Date(Date.now() - THROTTLE_MINUTES * 60000).toISOString();
  const { data: claimed, error } = await supabaseAdmin.from('GigSavedSearch')
    .update({ last_notified_at: claimedAt }).in('id', hits.map((s) => s.id))
    .eq('user_id', userId).eq('notify', true)
    .or(`last_notified_at.is.null,last_notified_at.lt.${cutoff}`).select('id');
  if (error) throw error;
  if (!claimed?.length) return false;
  const keep = new Set();
  try {
    if ((await acrossABlock(post)).has(String(userId))) return false;
    const [latest, searches] = await Promise.all([
      currentPost(post),
      supabaseAdmin.from('GigSavedSearch').select('*').eq('user_id', userId).eq('notify', true)
        .eq('last_notified_at', claimedAt).in('id', claimed.map((s) => s.id)),
    ]);
    if (!latest || searches.error) return false;
    const { gig, coords } = latest;
    const matching = searches.data.filter((search) => matches(search, gig, coords.latitude, coords.longitude));
    const search = matching[0];
    if (!search) return false;

    const id = randomUUID();
    const notice = await createNotification({
      id, userId,
      type: 'gig_saved_search_match',
      title: 'New task matches your saved search',
      body: search.name ? `${search.name}: ${gig.title}` : gig.title,
      icon: 'search',
      link: `/gigs/${gig.id}`,
      metadata: { gig_id: gig.id, saved_search_id: search.id },
      idempotencyKey: `gig-search:${gig.id}:${gig.scope_version}:${userId}`,
    });
    // A socket error can follow a successful insert. Only this attempt's
    // stored row counts here. Push delivery is asynchronous and independent.
    if (!notice) {
      const saved = await supabaseAdmin.from('Notification').select('id').eq('id', id).eq('user_id', userId).maybeSingle();
      if (!saved.data) return false;
    }
    matching.forEach((s) => keep.add(s.id));
    return true;
  } finally {
    for (const row of claimed) {
      if (keep.has(row.id)) continue;
      const old = hits.find((s) => s.id === row.id);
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
    if (!post?.id || !post.scope_version || !Number.isFinite(place?.latitude) || !Number.isFinite(place?.longitude) ||
        isLaunchNotificationHidden('gig_saved_search_match', 'personal')) return { notified };
    if (post.undo_expires_at) {
      const remaining = Date.parse(post.undo_expires_at) - Date.now();
      if (remaining >= 0) await delay(remaining + 1, undefined, { ref: false });
    }
    const current = await currentPost(post);
    if (!current) return { notified };

    const maxRadiusDeg = 100 / 69;
    const { data: candidates, error } = await supabaseAdmin.from('GigSavedSearch').select('*')
      .eq('notify', true).neq('user_id', current.gig.user_id)
      .gte('latitude', current.coords.latitude - maxRadiusDeg)
      .lte('latitude', current.coords.latitude + maxRadiusDeg).limit(500);
    if (error) throw error;
    const recipients = new Map();
    for (const hit of candidates || []) {
      if (!eligible(hit, current)) continue;
      if (!recipients.has(hit.user_id)) recipients.set(hit.user_id, []);
      recipients.get(hit.user_id).push(hit);
    }
    const groups = [...recipients.entries()];
    for (let i = 0; i < groups.length; i += 8) {
      const results = await Promise.allSettled(groups.slice(i, i + 8).map(
        ([userId, hits]) => notifyMatches(current.gig, userId, hits)
      ));
      for (const result of results) {
        if (result.status === 'rejected') logger.warn('Saved search alert failed', { code: result.reason?.code });
        else if (result.value) notified++;
      }
    }
  } catch (err) {
    logger.error('Saved-search fan-out failed', { gigId: post?.id, code: err.code });
  }
  return { notified };
}

module.exports = { alertMatchingSavedSearches, matches, haversineMiles };
