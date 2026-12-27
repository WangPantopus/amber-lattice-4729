// Who may read a post: the one check every path that returns a post uses
// (docs/product/pulse-build/02-contract.md §0 and §5). It is the post page's rule, moved here from
// routes/posts.js, plus S11's moderation states; S5 adds the Pulse audience scopes.

const supabaseAdmin = require('../../config/supabaseAdmin');
const blockService = require('../blockService');
const { isFanBlockedFromPersona } = require('../personaBlockService');
const { getPersonaMembershipForUser, getViewerTierRankForPersona } = require('../../utils/identityProfiles');
const { haversineMeters } = require('../../utils/trustState');
const { homeAreaContext } = require('./areas');
const { scopeAccessForHomes } = require('./readScopes');
const { checkHomePermission } = require('../../utils/homePermissions');
const { isPenNameRow } = require('../penName/owner');

// The Post columns canReadPost reads; a path that checks a post it selected itself selects these.
const POST_READ_SELECT = [
  'id',
  'user_id',
  'home_id',
  'archived_at',
  'archive_reason',
  'post_metadata',
  'identity_context_type',
  'identity_context_id',
  'target_tier_rank',
  'visibility',
  'audience',
  'allow_external_share',
  'origin',
  'latitude',
  'longitude',
  'location_name',
  'radius_miles',
  'distribution_targets',
  'moderation_state',
  'read_scope',
  'area_id',
  'is_story',
].join(', ');

const METERS_PER_MILE = 1609.34;
const LEGACY_LOCAL_POST_RADIUS_METERS = 40000; // ~25 miles
const MAX_POST_RADIUS_MILES = 25000;

function resolvePostVisibilityRadiusMeters(post) {
  if (post.visibility !== 'radius') {
    return LEGACY_LOCAL_POST_RADIUS_METERS;
  }

  const radiusMiles = Number(post.radius_miles);
  if (!Number.isFinite(radiusMiles) || radiusMiles <= 0) {
    return LEGACY_LOCAL_POST_RADIUS_METERS;
  }

  return Math.round(Math.min(radiusMiles, MAX_POST_RADIUS_MILES) * METERS_PER_MILE);
}

async function isConnectedToUser(viewerId, authorId) {
  const { data: rel } = await supabaseAdmin
    .from('Relationship')
    .select('id')
    .eq('status', 'accepted')
    .or(
      `and(requester_id.eq.${viewerId},addressee_id.eq.${authorId}),and(requester_id.eq.${authorId},addressee_id.eq.${viewerId})`
    )
    .maybeSingle();
  return !!rel;
}

// The most authors one read names: their ids go in the request line twice, which the database's web front cuts off
// at about 8 KB.
const CONNECTED_BATCH = 50;

/** isConnectedToUser for many authors at once: those `viewerId` has an accepted Relationship with, either way round. */
async function connectedAuthorIds(viewerId, authorIds) {
  const batches = [];
  for (let at = 0; at < authorIds.length; at += CONNECTED_BATCH) batches.push(authorIds.slice(at, at + CONNECTED_BATCH));
  const connected = new Set();
  await Promise.all(batches.map(async (batch) => {
    const ids = batch.join(',');
    const { data } = await supabaseAdmin
      .from('Relationship')
      .select('requester_id, addressee_id')
      .eq('status', 'accepted')
      .or(`and(requester_id.eq.${viewerId},addressee_id.in.(${ids})),and(addressee_id.eq.${viewerId},requester_id.in.(${ids}))`);
    for (const rel of data || []) connected.add(rel.requester_id === viewerId ? rel.addressee_id : rel.requester_id);
  }));
  return connected;
}

// Whether canReadPost may ask if the reader is connected to this post's author (its three isConnectedToUser calls).
function mayAskConnection(post) {
  const targets = Array.isArray(post.distribution_targets) ? post.distribution_targets : [];
  return targets.includes('connections') || targets.includes('followers')
    || ['connections', 'followers'].includes(post.visibility) || ['connections', 'followers'].includes(post.audience);
}

/**
 * For a list of posts (readablePosts): the authors canReadPost may ask about are read together, once, not once per
 * post (a Connections map read asked 150 times). Answers `(authorId) => Promise<boolean>`, or null where one read per
 * post is no more (fewer than two such authors). A failed read says "not connected", as isConnectedToUser does.
 */
function connectionsAskedTogether(posts, userId) {
  const authors = [...new Set(posts
    .filter((post) => post.user_id && post.user_id !== userId && mayAskConnection(post))
    .map((post) => post.user_id))];
  if (authors.length < 2) return null;
  const asked = new Set(authors);
  const read = connectedAuthorIds(userId, authors).catch(() => new Set());
  return async (authorId) => (asked.has(authorId) ? (await read).has(authorId) : isConnectedToUser(userId, authorId));
}

async function isPersonaAudienceMember(viewerId, personaId) {
  if (!viewerId || !personaId) return false;
  const membership = await getPersonaMembershipForUser(personaId, viewerId);
  return ['active', 'past_due'].includes(membership?.status);
}

async function canViewPersonaPostAudience(post, viewerId) {
  if (!viewerId || !post?.identity_context_id) return false;

  const requiredRank = Number(post.target_tier_rank || 0);
  if (!requiredRank) {
    return isPersonaAudienceMember(viewerId, post.identity_context_id);
  }

  // The membership's tier decides: only a paid tier reads above rank 1, whatever
  // relationship label the Beacon gives a free follow.
  const rank = await getViewerTierRankForPersona(post.identity_context_id, viewerId);
  return rank >= requiredRank;
}

// Staff are the admin accounts, as for the report console (requireAdmin). A failed read is not staff.
async function isStaff(userId) {
  if (!userId) return false;
  const { data, error } = await supabaseAdmin.from('User').select('role').eq('id', userId).maybeSingle();
  return !error && data?.role === 'admin';
}

// Who may read a post from its link, signed out, and so whether it can be shared outside the app. The founder,
// 2026-11-29: everything in the app is public and shareable, without signing in, except what its author kept to
// themselves (private, their household) or to their connections. So a post for everyone nearby opens on its public
// page like a public one. What stays inside the app: a post its author kept to verified homes (the paused Pulse
// redesign's audience picker promises "Only verified homes in … will be able to read this"), a Moment (the Moments
// routes read it), a plan's own post (its page, /plans/:id, has its own rules for the place and the guests), a post
// under a made-up name (its page would name nobody) and a Beacon post for members. The stored `allow_external_share`
// no longer decides: it was only ever "the post is public" written down at posting time; the server sends this answer
// in its place (feedService, GET /api/posts/:id).
const CLOSED_AUDIENCES = new Set(['private', 'household', 'connections', 'followers']);
const OPEN_VISIBILITIES = new Set(['public', 'neighborhood', 'city', 'radius']);

function isPubliclyShareable(post) {
  if (!post || post.is_story === true) return false;
  if (post.audience === 'household') return false;
  if (post.post_metadata?.plan === true) return false;
  if (isPenNameRow(post)) return false;
  if (post.read_scope != null) return post.read_scope === 'public';
  if (CLOSED_AUDIENCES.has(post.visibility) || CLOSED_AUDIENCES.has(post.audience)) return false;
  const targets = Array.isArray(post.distribution_targets) ? post.distribution_targets : [];
  if (targets.length > 0) {
    return targets.includes('place') || targets.includes('public')
      || (targets.includes('country:US') && post.audience === 'national' && post.origin === 'curator');
  }
  return OPEN_VISIBILITIES.has(post.visibility) || post.audience === 'public';
}

// One set of server-derived grants for both direct reads and database queries.
// The query form runs before paging; caller coordinates never enter this function.
async function postScopeAccess(userId, context) {
  const homes = context || await homeAreaContext(userId);
  return scopeAccessForHomes(userId, homes, async areaId => {
    const { data, error } = await supabaseAdmin.rpc('pulse_area_town_id', { p_area_id: areaId });
    if (error) throw error;
    return data;
  });
}

// A notification can quote a post or reply. Resolve its current access fields in
// the database and use the same scope predicate before both pagination and counts.
// The computed field is a query-only server projection; it is never selected for a client.
// `blockedRead` is blockService.blockedUserIds(userId) already started by the caller.
// A moderator's removal notice (routes/adminReports.js) goes only to the writer and quotes nothing, so the removed
// post or reply it is about never hides it. "The reader wrote it" can't be read from user_id for a made-up-name post
// or reply, which is stored under the system account (services/penName). routes/notifications.js UNREAD_COUNTS_SQL
// writes the same rule in SQL.
const REMOVAL_NOTICE_TYPES = ['content_removed', 'comment_removed'];

async function notificationPostFilter(userId, blockedRead) {
  const [access, blocked] = await Promise.all([postScopeAccess(userId), blockedRead || blockService.blockedUserIds(userId)]);
  const field = name => `pulse_notification_post_access->>${name}`;
  const removalNotice = `type.in.(${REMOVAL_NOTICE_TYPES.join(',')})`;
  return query => {
    let q = access.query(query, null, 'pulse_notification_post_access')
      .or(`${field('moderation_state')}.is.null,${field('moderation_state')}.eq.live,${field('user_id')}.eq.${userId},${removalNotice}`)
      .or(`${field('reply_moderation_state')}.is.null,${field('reply_moderation_state')}.eq.live,${field('reply_user_id')}.eq.${userId},${removalNotice}`)
      // A Helpful notice whose mark was withdrawn or made again no longer describes anything.
      .or(`${field('withdrawn')}.is.null`);
    if (blocked.size) {
      const ids = [...blocked].join(',');
      q = q.or(`${field('user_id')}.is.null,${field('user_id')}.not.in.(${ids})`)
        .or(`${field('reply_user_id')}.is.null,${field('reply_user_id')}.not.in.(${ids})`);
    }
    return q;
  };
}

// Shared by post reads and Plans, whose private venue/guest rules are additional to this wall.
// Callers must select user_id, archive_reason and moderation_state; staff comes from the server.
function canReadPostModeration(post, userId, staff = false) {
  if (userId && post.user_id === userId) return true;
  if (post.archive_reason === 'moderation' || post.moderation_state === 'removed') return false;
  if (post.moderation_state === 'held') return staff;
  return true;
}

/**
 * Whether `userId` (null: signed out) may read `post`, a row with at least POST_READ_SELECT. `blocked` is the reader's
 * block list (blockService.blockedUserIds, or that read in flight) when the caller reads it anyway. `connectedTo` is
 * connectionsAskedTogether's answer when the caller reads many posts.
 */
async function canReadPost(post, userId, scopeAccess, blocked, connectedTo = null) {
  const isConnectedTo = (authorId) => (connectedTo ? connectedTo(authorId) : isConnectedToUser(userId, authorId));
  // A Moment is read only through the Moments routes (routes/moments.js), with their flag, end time and audience; no
  // post page, comment, like, share, save or report path opens one, its author's included.
  if (post.is_story === true) return false;
  if (userId && post.user_id === userId) return true;
  if (!canReadPostModeration(post, userId, post.moderation_state === 'held' && await isStaff(userId))) return false;
  // A held post that passed the shared check belongs to staff's review view.
  if (post.moderation_state === 'held') return true;
  // Profile blocks (UserBlock) hide posts in both directions, like messaging; the block list holds both directions.
  if (userId && post.user_id
      && (blocked ? (await blocked).has(post.user_id) : await blockService.isBlocked(post.user_id, userId))) return false;
  if (post.identity_context_type === 'persona'
      && (post.archived_at || post.status === 'removed'
        || (post.post_metadata?.broadcast_status != null
          && post.post_metadata.broadcast_status !== 'published'))) return false;

  if (
    userId
    && post.identity_context_type === 'persona'
    && post.identity_context_id
    && await isFanBlockedFromPersona(post.identity_context_id, userId)
  ) {
    return false;
  }

  // Household is an explicit private audience, even if a legacy row carries a
  // broader distribution target. Use the same current Home policy as its feed;
  // never infer membership from location or a caller-supplied Home id.
  if (post.audience === 'household') {
    const homeId = post.home_id
      || (post.identity_context_type === 'home' ? post.identity_context_id : null);
    if (!userId || !homeId) return false;
    return (await checkHomePermission(homeId, userId)).hasAccess;
  }

  // A legacy post can retain older distribution/audience fields after a visibility edit.
  // Explicit private visibility must not inherit those broader grants. Household access
  // above and the newer read_scope contract keep their own authoritative rules.
  if (post.read_scope == null && post.visibility === 'private') return false;

  // What anyone may read from its link, signed out, a signed-in reader may read too (their blocks were checked
  // above): a shared link opens in the app for them, and must never say less than the public page.
  if (isPubliclyShareable(post)) return true;
  if (!userId) return false;

  if (post.read_scope != null) {
    if (post.read_scope === 'public') return true;
    if (!['verified_town', 'verified_area'].includes(post.read_scope)) return false;
    return (scopeAccess || await postScopeAccess(userId)).canRead(post);
  }

  const targets = Array.isArray(post.distribution_targets) ? post.distribution_targets : [];
  if (targets.length > 0) {
    if (targets.includes('place')) return true;
    if (targets.includes('persona_followers') && await canViewPersonaPostAudience(post, userId)) return true;
    if (targets.includes('public')) return true;
    // Legacy 'followers' target is treated as 'connections' after the
    // peer-follow removal — see migration 140.
    if ((targets.includes('connections') || targets.includes('followers')) && await isConnectedTo(post.user_id)) return true;
    if (
      targets.includes('country:US')
      && post.audience === 'national'
      && post.origin === 'curator'
    ) {
      return true;
    }
    return false;
  }

  if (post.visibility === 'followers' || post.audience === 'followers') {
    // Persona-context posts target Beacon members (PersonaMembership).
    // Personal posts no longer use a peer 'followers' audience — any straggler
    // value here is treated as 'connections' for safety.
    if (post.identity_context_type === 'persona') {
      return canViewPersonaPostAudience(post, userId);
    }
    return isConnectedTo(post.user_id);
  }

  if (post.visibility === 'connections' || post.audience === 'connections') {
    return isConnectedTo(post.user_id);
  }

  if (post.visibility === 'public') return true;

  if (['neighborhood', 'city', 'radius'].includes(post.visibility)) {
    const visibilityRadiusMeters = resolvePostVisibilityRadiusMeters(post);
    if (post.latitude && post.longitude) {
      const { data: viewer } = await supabaseAdmin
        .from('User')
        .select('latitude, longitude, city')
        .eq('id', userId)
        .single();
      if (viewer) {
        if (viewer.latitude && viewer.longitude) {
          const distMeters = haversineMeters(
            post.latitude, post.longitude,
            viewer.latitude, viewer.longitude
          );
          if (distMeters <= visibilityRadiusMeters) return true;
        }
        // Fallback: city match
        if (viewer.city && post.location_name &&
            viewer.city.toLowerCase() === post.location_name.toLowerCase()) {
          return true;
        }
      }
    }

    // Fallback: city match between poster and viewer
    const { data: users } = await supabaseAdmin
      .from('User')
      .select('city')
      .in('id', [userId, post.user_id]);
    if (users && users.length === 2 &&
        users[0].city && users[1].city &&
        users[0].city.toLowerCase() === users[1].city.toLowerCase()) {
      return true;
    }

    // No location match — deny access to local-scope posts
    return false;
  }

  return false;
}

/** The posts of `posts` that `userId` may read, in order. A failed check leaves a post out. */
async function readablePosts(posts, userId) {
  const needsScope = userId && (posts || []).some(post => post.user_id !== userId
    && ['verified_town', 'verified_area'].includes(post.read_scope));
  const access = needsScope ? await postScopeAccess(userId).catch(() => ({ canRead: async () => false })) : null;
  const connectedTo = userId ? connectionsAskedTogether(posts || [], userId) : null;
  // The reader's block list once for the page, not one check per author. Unreadable, it hides the posts that need it, as
  // a failed check does.
  const blocked = userId && (posts || []).some((post) => post.user_id && post.user_id !== userId)
    ? blockService.recentBlockedUserIds(userId) : undefined;
  blocked?.catch(() => {});
  const readable = await Promise.all((posts || []).map((post) => canReadPost(post, userId, access, blocked, connectedTo)
    .catch(() => false)));
  return (posts || []).filter((_, i) => readable[i] === true);
}

/**
 * Whether someone of a Preview-as audience (utils/profilePreview.js) may read `post`: canReadPost's walls for a viewer
 * with no account behind it. `neighbors` is signed in, lives nearby, isn't connected to the author, isn't in their
 * household and is verified in no Pulse area; `connections` is the same but connected. So household, private, Beacon
 * and verified-neighbors-only posts never show, and connections-only posts only to `connections`.
 */
function audienceCanReadPost(post, audience) {
  if (post.is_story === true) return false;
  if (!canReadPostModeration(post, null)) return false;
  if (post.identity_context_type === 'persona') return false;
  if (post.audience === 'household') return false;
  if (post.read_scope == null && post.visibility === 'private') return false;
  if (audience === 'anyone') return isPubliclyShareable(post);
  if (post.read_scope != null) return post.read_scope === 'public';
  const connected = audience === 'connections';
  const targets = Array.isArray(post.distribution_targets) ? post.distribution_targets : [];
  if (targets.length > 0) {
    if (targets.includes('place') || targets.includes('public')) return true;
    if ((targets.includes('connections') || targets.includes('followers')) && connected) return true;
    return targets.includes('country:US') && post.audience === 'national' && post.origin === 'curator';
  }
  if (post.visibility === 'followers' || post.audience === 'followers') return connected;
  if (post.visibility === 'connections' || post.audience === 'connections') return connected;
  if (post.visibility === 'public') return true;
  // A neighbor lives near the author, so the neighborhood, city and radius posts other neighbors read.
  return ['neighborhood', 'city', 'radius'].includes(post.visibility);
}

// A reply held for review or removed by moderation (S11) reads only for its author, on a post the
// viewer can read. `reply` needs `user_id` and `moderation_state`; without the state it reads as hidden.
function canReadReply(reply, userId) {
  return reply.moderation_state === 'live' || (!!userId && reply.user_id === userId);
}

// The same rule in a PostComment query, so lists filter before paging.
function onlyShownReplies(query, userId) {
  return userId
    ? query.or(`moderation_state.eq.live,user_id.eq.${userId}`)
    : query.eq('moderation_state', 'live');
}

module.exports = {
  canReadPost, canReadPostModeration, postScopeAccess, notificationPostFilter, readablePosts, isPubliclyShareable, POST_READ_SELECT, canReadReply, onlyShownReplies,
  audienceCanReadPost,
};
