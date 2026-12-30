/**
 * Visibility Policy Module
 *
 * Central source of truth for who can see what across two graphs:
 *   - Residency Graph (Home membership)
 *   - Trust Graph (Connections / Relationships)
 *
 * Every route handler should call these helpers instead of inline ad-hoc checks.
 *
 * Visibility Matrix:
 * ┌──────────────────────────────┬────────┬─────────────┬──────────────┐
 * │ Scope                        │ Public │ Connections │ Home Members │
 * ├──────────────────────────────┼────────┼─────────────┼──────────────┤
 * │ Public pro/business posts    │  yes   │     yes     │     yes      │
 * │ Personal connection-only     │  no    │     yes     │     yes      │
 * │ Home private content         │  no    │     no      │     yes      │
 * │ Mailbox items                │  no    │     no      │ home perm    │
 * │ Exact residential address    │  no    │  optional   │     yes      │
 * │ Professional service area    │  yes*  │     yes     │     yes      │
 * └──────────────────────────────┴────────┴─────────────┴──────────────┘
 *  * if profile is_public = true
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('./logger');
const { MAIL_TRUSTED_VERIFICATION_STATUSES: HOUSEHOLD_STATUSES } = require('./homeMailAccess');
const { NON_RESIDENT_ROLES, notEndedYet, resolveHomeRole } = require('./homeAccessPolicy');
const { newcomerUnanswered } = require('./homePermissions');

/** Home.tenure_mode of a home its owner rents out (as fridgeCardService and week/jobs read it). */
const RENTED_OUT = new Set(['rental', 'managed_property']);

// Ids are written into PostgREST or() filters as text, so a value from a request with filter syntax in it (commas,
// dots, parentheses) could add filters of its own and match other people's rows. Such a value is never an id, so
// nothing can reference it.
const FILTER_SAFE_ID_RE = /^[A-Za-z0-9_-]+$/;
function isIdShaped(value) {
  return typeof value === 'string' && FILTER_SAFE_ID_RE.test(value);
}

// ============================================================
// GRAPH QUERY HELPERS
// ============================================================

/**
 * Get the relationship status between two users.
 * @param {string} userA
 * @param {string} userB
 * @param {{ forViewer?: boolean }} [options] `forViewer`: userA is the person
 *   looking, so a block made by userB reads as 'none' (block concealment).
 *   Enforcement callers (isBlocked, isConnected) keep both directions.
 * @returns {Promise<'none'|'pending_sent'|'pending_received'|'connected'|'blocked'>}
 */
async function getRelationshipStatus(userA, userB, { forViewer = false } = {}) {
  if (!userA || !userB || userA === userB) return 'none';
  if (!isIdShaped(userA) || !isIdShaped(userB)) return 'none';
  const { data, error } = await supabaseAdmin
    .from('Relationship')
    .select('id, requester_id, addressee_id, status, blocked_by')
    .or(
      `and(requester_id.eq.${userA},addressee_id.eq.${userB}),and(requester_id.eq.${userB},addressee_id.eq.${userA})`
    )
    .maybeSingle();

  if (error) throw error;
  if (!data) return 'none';

  if (data.status === 'blocked') return !forViewer || data.blocked_by === userA ? 'blocked' : 'none';
  if (data.status === 'accepted') return 'connected';
  if (data.status === 'pending') {
    return data.requester_id === userA ? 'pending_sent' : 'pending_received';
  }
  return 'none';
}

/**
 * Check if two users are connected (accepted relationship).
 * @param {string} userA
 * @param {string} userB
 * @returns {Promise<boolean>}
 */
async function isConnected(userA, userB) {
  const status = await getRelationshipStatus(userA, userB);
  return status === 'connected';
}

/**
 * Check if one user has blocked the other (either direction).
 * @param {string} userA
 * @param {string} userB
 * @returns {Promise<boolean>}
 */
async function isBlocked(userA, userB) {
  const status = await getRelationshipStatus(userA, userB);
  return status === 'blocked';
}

// What an occupancy is read with to say who lives with whom: the last three tell a newcomer nobody answered.
const PLACE_FIELDS = 'home_id, user_id, role, role_base, verification_source, verified_at, challenge_window_ends_at';

/** These occupancies without the newcomers nobody at home has said yes to: they don't count as living with anybody there yet. */
async function withoutUnanswered(places) {
  const waits = await Promise.all(places.map(newcomerUnanswered));
  return places.filter((_, index) => !waits[index]);
}

/**
 * Check if user is an active home member. Somebody whose request to join is waiting or was turned down isn't one, though
 * their row stays active (homeMailAccess, MAIL_TRUSTED_VERIFICATION_STATUSES).
 * @param {string} userId
 * @param {string} homeId
 * @returns {Promise<boolean>}
 */
async function isHomeMember(userId, homeId) {
  if (!userId || !homeId) return false;
  try {
    const { data } = await supabaseAdmin
      .from('HomeOccupancy')
      .select(`id, ${PLACE_FIELDS}`)
      .eq('user_id', userId)
      .eq('home_id', homeId)
      .eq('is_active', true)
      .in('verification_status', HOUSEHOLD_STATUSES)
      .neq('verification_source', 'probation')
      .is('end_at', null).or(notEndedYet())
      .single();
    return !!data && (await withoutUnanswered([data])).length > 0;
  } catch {
    return false;
  }
}

/**
/**
 * Whether two people with a place at one home live in it together; each is { role, owns }, by resolveHomeRole. A guest
 * and a service provider don't live there. An owner doesn't live with the tenant of their home (`lease_resident`), nor
 * with anybody at a home that is rented out (Home.tenure_mode); the tenants of one home live together. A tenant who was
 * invited as a plain member of a home that isn't marked as rented out can't be told apart from a partner. Somebody
 * new whom nobody there answered isn't among the places yet (withoutUnanswered). SQL group_chat_people and person_search
 * follow the same rule.
 */
function liveTogether(a, b, rentedOut) {
  if (NON_RESIDENT_ROLES.has(a.role) || NON_RESIDENT_ROLES.has(b.role)) return false;
  if (!a.owns && !b.owns) return true;
  if (rentedOut) return false;
  return !(a.owns && b.role === 'lease_resident') && !(b.owns && a.role === 'lease_resident');
}

/** Every row of a read, a thousand at a time; `read` makes the query anew. Throws on a failed one. */
async function everyRow(read) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await read().range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
    if (!data || data.length < 1000) return rows;
  }
}

/** Who owns each of these homes, and which are rented out: { placeOf(place) → { role, owns }, rentedOut(homeId) }. */
async function ownershipOf(homeIds) {
  const [homes, owners] = await Promise.all([
    everyRow(() => supabaseAdmin.from('Home').select('id, owner_id, tenure_mode').in('id', homeIds).order('id')),
    everyRow(() => supabaseAdmin.from('HomeOwner').select('home_id, subject_id').in('home_id', homeIds)
      .eq('subject_type', 'user').eq('owner_status', 'verified').order('id')),
  ]);
  const byId = new Map(homes.map((home) => [String(home.id), home]));
  const owned = new Set(owners.map((row) => `${row.home_id} ${row.subject_id}`));
  return {
    rentedOut: (homeId) => RENTED_OUT.has(byId.get(String(homeId))?.tenure_mode),
    placeOf: (place) => {
      const role = resolveHomeRole(place);
      return { role, owns: role === 'owner' || String(byId.get(String(place.home_id))?.owner_id || '') === String(place.user_id)
        || owned.has(`${place.home_id} ${place.user_id}`) };
    },
  };
}

/**
 * The people each of these lives with (liveTogether), in four reads however many they are: user id → ids. Throws on a
 * failed read.
 */
async function householdsOf(userIds) {
  const households = new Map(userIds.map((id) => [String(id), new Set()]));
  const places = async (column, values) => withoutUnanswered(await everyRow(() => supabaseAdmin.from('HomeOccupancy').select(PLACE_FIELDS).eq('is_active', true)
    .in('verification_status', HOUSEHOLD_STATUSES).neq('verification_source', 'probation').is('end_at', null).or(notEndedYet())
    .in(column, values).order('id')));
  const mine = await places('user_id', userIds);
  if (!mine.length) return households;
  const homeIds = [...new Set(mine.map((row) => row.home_id))];
  const [everybody, { placeOf, rentedOut }] = await Promise.all([places('home_id', homeIds), ownershipOf(homeIds)]);
  const members = new Map();
  for (const row of everybody) members.set(row.home_id, [...(members.get(row.home_id) || []), { id: String(row.user_id), place: placeOf(row) }]);
  for (const row of mine) {
    const [id, place] = [String(row.user_id), placeOf(row)];
    for (const other of members.get(row.home_id) || []) {
      if (other.id !== id && liveTogether(place, other.place, rentedOut(row.home_id))) households.get(id)?.add(other.id);
    }
  }
  return households;
}

/**
 * Of the homes both people have a place in, the ones they live in together (liveTogether). Throws on a read failure.
 *
 * @param {Array<{ home_id: string, user_id: string, role?: string, role_base?: string }>} places - their occupancies (PLACE_FIELDS)
 * @returns {Promise<string[]>} the home ids
 */
async function homesLivedInTogether(places, userA, userB) {
  const counted = await withoutUnanswered(places);
  const [a, b] = [userA, userB].map((id) => new Map(counted
    .filter((place) => String(place.user_id) === String(id) && !NON_RESIDENT_ROLES.has(resolveHomeRole(place)))
    .map((place) => [place.home_id, place])));
  const both = [...a.keys()].filter((id) => b.has(id));
  if (!both.length) return [];
  const { placeOf, rentedOut } = await ownershipOf(both);
  return both.filter((id) => liveTogether(placeOf(a.get(id)), placeOf(b.get(id)), rentedOut(id)));
}

/**
 * Check if two users live together: both part of the household of one home (isHomeMember), by homesLivedInTogether.
 * @param {string} userA
 * @param {string} userB
 * @returns {Promise<boolean>}
 */
async function shareHome(userA, userB) {
  if (!userA || !userB || userA === userB) return false;
  try {
    const { data: places } = await supabaseAdmin
      .from('HomeOccupancy')
      .select(PLACE_FIELDS)
      .in('user_id', [userA, userB])
      .eq('is_active', true)
      .in('verification_status', HOUSEHOLD_STATUSES)
      .neq('verification_source', 'probation')
      .is('end_at', null).or(notEndedYet());

    return (await homesLivedInTogether(places || [], userA, userB)).length > 0;
  } catch {
    return false;
  }
}

// ============================================================
// CONTENT VISIBILITY CHECKS
// ============================================================

/**
 * Check if a viewer can see a post based on its visibility setting.
 *
 * @param {string} viewerId - the user trying to view
 * @param {object} post - must have { user_id, visibility, home_id? }
 * @returns {Promise<boolean>}
 */
async function canViewContent(viewerId, post) {
  // Owner can always see their own content
  if (viewerId === post.user_id) return true;

  switch (post.visibility) {
    case 'public':
      // Check block — blocked users can't see anything
      if (await isBlocked(viewerId, post.user_id)) return false;
      return true;

    case 'neighborhood':
      // Neighborhood scoping is handled by geo-query; here we just check block
      if (await isBlocked(viewerId, post.user_id)) return false;
      return true;

    case 'followers':
      // Legacy 'followers' visibility on personal posts is treated as
      // 'connections' after the peer-follow removal. Persona-context posts
      // are routed via PersonaMembership before reaching this switch.
      if (await isBlocked(viewerId, post.user_id)) return false;
      if (await isConnected(viewerId, post.user_id)) return true;
      if (await shareHome(viewerId, post.user_id)) return true;
      return false;

    case 'connections':
      if (await isBlocked(viewerId, post.user_id)) return false;
      // Only connections and home-mates
      if (await isConnected(viewerId, post.user_id)) return true;
      if (await shareHome(viewerId, post.user_id)) return true;
      return false;

    case 'private':
      return false;

    case 'home':
      // Home-scoped content: must be a member of the specific home
      if (!post.home_id) return false;
      return await isHomeMember(viewerId, post.home_id);

    default:
      return false;
  }
}

/**
 * Determine what profile information a viewer can see.
 * Returns a visibility level that the route can use to filter fields.
 *
 * @param {string} viewerId
 * @param {string} profileUserId
 * @returns {Promise<'full'|'connected'|'public'|'blocked'>}
 */
async function getProfileVisibility(viewerId, profileUserId) {
  if (viewerId === profileUserId) return 'full';

  if (await isBlocked(viewerId, profileUserId)) return 'blocked';

  if (await shareHome(viewerId, profileUserId)) return 'full';
  if (await isConnected(viewerId, profileUserId)) return 'connected';
  return 'public';
}

/**
 * Check if viewer can see the exact home address.
 * Only home members and optionally connections (with permission) can see it.
 *
 * @param {string} viewerId
 * @param {string} homeId
 * @param {string} homeOwnerId - for checking connection permission
 * @returns {Promise<boolean>}
 */
async function canViewExactAddress(viewerId, homeId, homeOwnerId) {
  // Home members always see their home's address
  if (await isHomeMember(viewerId, homeId)) return true;

  // Connections can see if the owner granted location visibility
  if (homeOwnerId && await isConnected(viewerId, homeOwnerId)) {
    try {
      const { data: perm } = await supabaseAdmin
        .from('RelationshipPermission')
        .select('visibility')
        .eq('owner_id', homeOwnerId)
        .eq('viewer_id', viewerId)
        .single();

      if (perm && perm.visibility === 'full') return true;
    } catch {
      // No permission row = no access
    }
  }

  return false;
}

/**
 * Check if a user can send a direct message to another user.
 * Requires a connection (trust graph) or shared home membership.
 *
 * @param {string} senderId
 * @param {string} recipientId
 * @returns {Promise<boolean>}
 */
async function canMessageUser(senderId, recipientId) {
  if (!senderId || !recipientId || senderId === recipientId) return false;
  if (await isBlocked(senderId, recipientId)) return false;
  if (await isConnected(senderId, recipientId)) return true;
  if (await shareHome(senderId, recipientId)) return true;
  return false;
}

/**
 * Check if a viewer can see a professional profile.
 * Public profiles are visible to everyone; private ones only to the owner.
 *
 * @param {string} viewerId
 * @param {object} profile - must have { user_id, is_public, is_active }
 * @returns {Promise<boolean>}
 */
async function canViewProfessionalProfile(viewerId, profile) {
  if (viewerId === profile.user_id) return true;
  if (!profile.is_active) return false;
  if (await isBlocked(viewerId, profile.user_id)) return false;
  if (profile.is_public) {
    return true;
  }
  // Private profiles: connections and home-mates only
  if (await isConnected(viewerId, profile.user_id)) return true;
  if (await shareHome(viewerId, profile.user_id)) return true;
  return false;
}

// ============================================================
// IDENTITY FIREWALL — Privacy Settings Integration
// ============================================================

/**
 * A block or privacy read that failed. Callers refuse (the routes answer 503) rather than read it as "not blocked" or
 * "everyone".
 */
function privacyCheckUnavailable(cause) {
  return Object.assign(new Error('Privacy settings can\'t be checked right now. Please try again.'), {
    code: 'PRIVACY_CHECK_UNAVAILABLE', status: 503, cause,
  });
}

/**
 * Check if a user is searchable by a viewer, respecting UserPrivacySettings.
 * A block or setting that can't be read throws (privacyCheckUnavailable).
 *
 * @param {string} viewerId - the person searching
 * @param {string} targetUserId - the person being searched for
 * @returns {Promise<boolean>}
 */
async function isSearchable(viewerId, targetUserId) {
  if (viewerId === targetUserId) return true;

  // Check scoped blocks (full or search_only); someone signed out has none. A person can hold both kinds.
  if (viewerId) {
    const { data: blocks, error: blockError } = await supabaseAdmin
      .from('UserProfileBlock')
      .select('id')
      .eq('user_id', targetUserId)
      .eq('blocked_user_id', viewerId)
      .in('block_scope', ['full', 'search_only'])
      .limit(1);

    if (blockError || !Array.isArray(blocks)) throw privacyCheckUnavailable(blockError);
    if (blocks.length > 0) return false;
  }

  // Check legacy Relationship blocks too
  if (await isBlocked(viewerId, targetUserId)) return false;

  // Check privacy settings
  const { data: settings, error: settingsError } = await supabaseAdmin
    .from('UserPrivacySettings')
    .select('search_visibility')
    .eq('user_id', targetUserId)
    .maybeSingle();

  if (settingsError) throw privacyCheckUnavailable(settingsError);
  const visibility = settings?.search_visibility || 'everyone';

  switch (visibility) {
    case 'everyone':
      return true;
    case 'mutuals':
      return await isConnected(viewerId, targetUserId);
    case 'nobody':
      return false;
    default:
      return true;
  }
}

/**
 * Batched counterpart of isSearchable + isScopedBlocked(search_only), with the
 * connection status needed by LocalProfile visibility. Reads only this request's
 * candidates; never caches privacy decisions. A failed read refuses the search.
 */
async function loadUserSearchAccess(viewerId, userIds) {
  if (!isIdShaped(viewerId)) throw privacyCheckUnavailable();
  const ids = [...new Set(userIds)].filter((id) => isIdShaped(id) && id !== viewerId);
  const access = new Map();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    const pages = await Promise.all([
      supabaseAdmin.from('UserPrivacySettings').select('user_id, search_visibility').in('user_id', batch),
      supabaseAdmin.from('Relationship').select('requester_id, addressee_id, status')
        .eq('requester_id', viewerId).in('addressee_id', batch),
      supabaseAdmin.from('Relationship').select('requester_id, addressee_id, status')
        .eq('addressee_id', viewerId).in('requester_id', batch),
      supabaseAdmin.from('UserProfileBlock').select('user_id, blocked_user_id')
        .eq('user_id', viewerId).in('blocked_user_id', batch).in('block_scope', ['full', 'search_only']),
      supabaseAdmin.from('UserProfileBlock').select('user_id, blocked_user_id')
        .eq('blocked_user_id', viewerId).in('user_id', batch).in('block_scope', ['full', 'search_only']),
      supabaseAdmin.from('UserBlock').select('blocker_user_id')
        .eq('blocked_user_id', viewerId).in('blocker_user_id', batch),
    ]);
    for (const page of pages) {
      if (page.error || !Array.isArray(page.data)) throw privacyCheckUnavailable(page.error);
    }
    const [settings, outgoing, incoming, blockedByViewer, blockedByTarget, personalBlocks] = pages.map((page) => page.data);
    const connected = new Set();
    const blocked = new Set(personalBlocks.map((row) => row.blocker_user_id));
    for (const row of [...outgoing, ...incoming]) {
      const peer = row.requester_id === viewerId ? row.addressee_id : row.requester_id;
      if (row.status === 'accepted') connected.add(peer);
      if (row.status === 'blocked') blocked.add(peer);
    }
    for (const row of [...blockedByViewer, ...blockedByTarget]) {
      blocked.add(row.user_id === viewerId ? row.blocked_user_id : row.user_id);
    }
    const visibility = new Map(settings.map((row) => [row.user_id, row.search_visibility]));
    for (const id of batch) {
      const policy = visibility.get(id) || 'everyone';
      access.set(id, {
        connected: connected.has(id),
        searchable: !blocked.has(id) && policy !== 'nobody' && (policy !== 'mutuals' || connected.has(id)),
      });
    }
  }
  return access;
}

/**
 * Check if a viewer can see a specific profile field based on privacy settings.
 *
 * @param {string} viewerId
 * @param {string} targetUserId
 * @param {string} field - one of: 'gig_history', 'neighborhood', 'home_affiliation'
 * @returns {Promise<boolean>}
 */
async function canViewProfileField(viewerId, targetUserId, field) {
  if (viewerId === targetUserId) return true;

  const fieldToColumn = {
    gig_history: 'show_gig_history',
    neighborhood: 'show_neighborhood',
    home_affiliation: 'show_home_affiliation',
  };

  // Someone without a settings row has the table's defaults, which their privacy screen shows them.
  const defaultLevel = {
    gig_history: 'followers',
    neighborhood: 'followers',
    home_affiliation: 'private',
  };

  const column = fieldToColumn[field];
  if (!column) return false;

  // An unreadable setting fails the caller rather than guess.
  const { data: settings, error } = await supabaseAdmin
    .from('UserPrivacySettings')
    .select(column)
    .eq('user_id', targetUserId)
    .maybeSingle();
  if (error) throw error;

  const level = settings?.[column] || defaultLevel[field];

  switch (level) {
    case 'public':
      return true;
    case 'followers':
      // Legacy stored value — peer-follow has been removed, so this now
      // collapses to the connections/home-mate scope.
      if (await isConnected(viewerId, targetUserId)) return true;
      if (await shareHome(viewerId, targetUserId)) return true;
      return false;
    case 'connections':
      if (await isConnected(viewerId, targetUserId)) return true;
      if (await shareHome(viewerId, targetUserId)) return true;
      return false;
    case 'private':
      return false;
    default:
      return true;
  }
}

/**
 * Check UserProfileBlock with scope awareness.
 * Extends the existing Relationship-based isBlocked.
 *
 * @param {string} viewerId
 * @param {string} targetUserId
 * @param {string} scope - 'full'|'search_only'|'business_context'|'any'. Default 'full'.
 * @returns {Promise<boolean>}
 */
async function isScopedBlocked(viewerId, targetUserId, scope = 'full') {
  if (viewerId === targetUserId) return false;

  // Check legacy Relationship block first (always full scope)
  if (await isBlocked(viewerId, targetUserId)) return true;
  if (!isIdShaped(viewerId) || !isIdShaped(targetUserId)) return false;

  const scopeFilter = scope === 'any'
    ? ['full', 'search_only', 'business_context']
    : scope === 'full'
    ? ['full']
    : [scope, 'full']; // specific scope + full always applies

  // Check both directions of UserProfileBlock
  const { data: blocks, error } = await supabaseAdmin
    .from('UserProfileBlock')
    .select('id')
    .or(
      `and(user_id.eq.${viewerId},blocked_user_id.eq.${targetUserId}),and(user_id.eq.${targetUserId},blocked_user_id.eq.${viewerId})`,
    )
    .in('block_scope', scopeFilter)
    .limit(1);

  if (error) throw error;
  return blocks && blocks.length > 0;
}

/**
 * Business accounts among `userIds` whose profile isn't published: drafts, and businesses closed with
 * DELETE /api/businesses/:id, which unpublishes the profile and makes the account 'individual' (so a
 * BusinessProfile on any other account type is a closed business). GET /api/businesses/public/:username refuses
 * both, so a lookup by handle, id or name leaves them out too. A failed read throws, so callers fail closed.
 *
 * @param {string[]} userIds
 * @returns {Promise<Set<string>>}
 */
const BUSINESS_BATCH_SIZE = 100;

async function unpublishedBusinessIds(userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (!ids.length) return new Set();
  const batches = [];
  for (let at = 0; at < ids.length; at += BUSINESS_BATCH_SIZE) {
    batches.push(ids.slice(at, at + BUSINESS_BATCH_SIZE));
  }
  const results = await Promise.all(batches.map((batch) => Promise.all([
    supabaseAdmin.from('User').select('id, account_type').in('id', batch),
    supabaseAdmin.from('BusinessProfile').select('business_user_id, is_published').in('business_user_id', batch),
  ])));
  const accounts = [];
  const profiles = [];
  for (const [acc, prof] of results) {
    if (acc.error) throw acc.error;
    if (prof.error) throw prof.error;
    if (acc.data) accounts.push(...acc.data);
    if (prof.data) profiles.push(...prof.data);
  }
  return unpublishedAmong(accounts, profiles);
}

/** The same from rows already read: accounts (id, account_type) and business profiles (business_user_id, is_published). */
function unpublishedAmong(accounts, profiles) {
  const published = new Map((profiles || [])
    .map((row) => [String(row.business_user_id), row.is_published === true]));
  return new Set((accounts || [])
    .filter((user) => (user.account_type === 'business'
      ? published.get(String(user.id)) !== true
      : published.has(String(user.id))))
    .map((user) => String(user.id)));
}

async function isUnpublishedBusiness(userId) {
  // The set holds ids as the database returns them (lower case); a caller's id may arrive in upper case.
  return (await unpublishedBusinessIds([userId])).has(String(userId).toLowerCase());
}


// ============================================================
// EXPORTS
// ============================================================

module.exports = {
  householdsOf,
  // Graph queries
  getRelationshipStatus,
  isConnected,
  isBlocked,
  isHomeMember,
  homesLivedInTogether,
  PLACE_FIELDS,
  shareHome,

  // Content visibility
  canViewContent,
  getProfileVisibility,
  canViewExactAddress,
  canMessageUser,
  canViewProfessionalProfile,

  // Identity Firewall — privacy settings
  isSearchable,
  loadUserSearchAccess,
  canViewProfileField,
  isScopedBlocked,

  // Draft and closed businesses
  unpublishedBusinessIds,
  unpublishedAmong,
  isUnpublishedBusiness,
};
