const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('./logger');
const verificationAge = require('./verificationAge');
const { chosenUsernameOrNull, isKnownMadeUpUsername } = require('./personalUsername');
const { serializeLocalProfileForViewer } = require('../serializers/identitySerializers');
const { shownName, isWritten, seeingWhole } = require('./shownNames');
const { notEndedYet } = require('./homeAccessPolicy');

/**
 * Which of these users are verified residents, for the public "verified_resident" badge: an ACTIVE HomeOccupancy
 * whose verification_status is 'verified' and whose verification has not gone stale (verificationAge). Stricter than
 * household access (homeMailAccess.householdHomeIds also admits the provisional states a home's creator gets
 * before any verification). User.verified is an email confirmation, never residency. Fails closed: on a read error
 * nobody is a verified resident.
 *
 * @param {string[]} userIds
 * @returns {Promise<Set<string>>}
 */
async function verifiedResidentUserIds(userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (ids.length === 0) return new Set();
  const { data, error } = await supabaseAdmin
    .from('HomeOccupancy')
    .select('user_id, verified_at, verification_source')
    .in('user_id', ids)
    .eq('is_active', true).or(notEndedYet())
    .eq('verification_status', 'verified')
    // A claim (home claims PR 3) is not a verified residence.
    .neq('verification_source', 'claim');
  if (error) {
    logger.warn('identity.verified_resident_lookup_error', { error: error.message });
    return new Set();
  }
  const verified = new Set((data || [])
    .filter((row) => !verificationAge.staleAffectsTrust(row.verified_at))
    .map((row) => String(row.user_id)));
  // FASTVERIFY: a claim with a standing fast check carries the Verified mark too (homePermissions.isVerified). Only
  // claims with a fast check on them are read, so with no fast checks this is the same answer as before.
  const rest = ids.filter((id) => !verified.has(id));
  if (rest.length) {
    // eslint-disable-next-line global-require
    const { fastVerified, FAST_CHECK_COLUMNS } = require('./homePermissions');
    const { data: claims, error: claimError } = await supabaseAdmin
      .from('HomeOccupancy')
      .select(`home_id, user_id, is_active, verification_status, verification_source, ${FAST_CHECK_COLUMNS}`)
      .in('user_id', rest)
      .eq('is_active', true).or(notEndedYet())
      .eq('verification_status', 'verified')
      .eq('verification_source', 'claim')
      .not('fast_check_at', 'is', null);
    if (claimError) {
      logger.warn('identity.fast_verified_lookup_error', { error: claimError.message });
      return verified;
    }
    await Promise.all((claims || []).map(async (row) => {
      if (await fastVerified(row)) verified.add(String(row.user_id));
    }));
  }
  return verified;
}

// PersonaMembership.fan_handle is intentionally NOT derived from User.username,
// LocalProfile.handle, or any other personal-side identifier — that is the
// audience-side firewall (Audience Profile design v2 §1, invariant 1, and
// §6.1 serializeFanForCreator). Phase 0 lets fans accept the random handle;
// PR 3's privacy-handshake screen lets them pick another (still not their
// personal username unless they explicitly opt in).
function generateRandomFanHandle() {
  return `fan_${crypto.randomBytes(4).toString('hex')}`;
}

function identityHandleFromUserId(userId) {
  return `fan_${String(userId || '').replace(/-/g, '').slice(0, 32)}`;
}

// PersonaFollow is now a SQL view over PersonaMembership (see migration 132).
// New writes go straight to PersonaMembership; this helper projects the result
// back into the legacy PersonaFollow shape so API responses stay stable until
// PR 1 reshapes the public contract.
function projectMembershipAsLegacyFollow(membership) {
  if (!membership) return null;
  const tierRank = Number(membership.tier?.rank || 0);
  return {
    id: membership.id,
    persona_id: membership.persona_id,
    follower_user_id: membership.user_id,
    relationship_type: tierRank > 1 ? 'subscriber' : membership.relationship_type,
    status: membership.status,
    source: membership.source,
    notification_level: membership.notification_level,
    public_visibility: membership.public_visibility,
    approved_by_user_id: membership.approved_by_user_id,
    approved_at: membership.approved_at,
    created_at: membership.created_at,
    updated_at: membership.updated_at,
  };
}

function normalizeHandle(value) {
  return String(value || '')
    .trim()
    .replace(/^@/, '')
    .toLowerCase();
}

function normalizeAudienceHandleInput(value) {
  return String(value || '').trim().replace(/^@/, '');
}

function audienceIdentityError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function sanitizeHandle(value, fallback) {
  const raw = String(value || fallback || '')
    .trim()
    .replace(/^@/, '')
    .replace(/[^a-zA-Z0-9_.-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return raw || fallback || `profile-${Date.now()}`;
}

function cleanIdentityText(value) {
  const text = String(value || '').trim();
  return text || null;
}

function fullNameFromUserParts(user) {
  const parts = [user?.first_name, user?.middle_name, user?.last_name]
    .map(cleanIdentityText)
    .filter(Boolean);
  return parts.length ? parts.join(' ') : null;
}

// A display name, unless it is a username the server made up: a Local Profile made while its account had no name
// holds the made-up username as its display name, and that is never shown as the person's name.
function nameText(value) {
  const text = cleanIdentityText(value);
  return text && !isKnownMadeUpUsername(text) ? text : null;
}

// Public local identity policy: seed profiles with a readable name first and
// keep username as the handle/fallback (only a username the person chose).
function displayNameFromUser(user) {
  if (!user) return 'Pantopus member';
  return (
    nameText(user.display_name) ||
    nameText(user.public_display_name) ||
    cleanIdentityText(user.name) ||
    fullNameFromUserParts(user) ||
    cleanIdentityText(user.first_name) ||
    chosenUsernameOrNull(user.username) ||
    'Pantopus member'
  );
}

/**
 * The name a person goes by on local surfaces (their household, who liked a neighbor's post): the
 * display name they already show neighbors on their posts (their Local Profile's, or else their account name), or a
 * username they chose. Never a username the server made up, so a person with neither has no entry and the caller
 * shows a neutral label. For rows selected with SAFE_CREATOR_SELECT, which carries no name. Throws on a read error
 * (household reads fail closed).
 *
 * @param {string[]} userIds
 * @returns {Promise<Map<string, string>>} user id → name
 */
async function localDisplayNames(userIds, { because = null } = {}) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (ids.length === 0) return new Map();
  const [users, profiles] = await Promise.all([
    supabaseAdmin.from('User').select('id, username, name, first_name, middle_name, last_name, account_type').in('id', ids),
    supabaseAdmin.from('LocalProfile').select('user_id, display_name').in('user_id', ids),
  ]);
  if (users.error) throw users.error;
  if (profiles.error) throw profiles.error;
  return localDisplayNamesFrom(users.data, profiles.data, { because });
}

/** localDisplayNames from rows already read: the accounts (id, username, name, first/middle/last name, account_type) and
 * their Local Profiles (user_id, display_name). `because`: shownNames.WHOLE_ANYWAY. */
function localDisplayNamesFrom(users, profiles, { because = null } = {}) {
  const names = new Map();
  const profileNames = new Map((profiles || []).map((row) => [String(row.user_id), nameText(row.display_name)]));
  for (const user of users || []) {
    const name = profileNames.get(String(user.id))
      || cleanIdentityText(user.name)
      || fullNameFromUserParts(user)
      || cleanIdentityText(user.first_name)
      || chosenUsernameOrNull(user.username);
    // Whole for their connections and household; "Lena H." for anybody else, unless they wrote the name themself.
    const written = profileNames.get(String(user.id));
    const chosen = user.account_type === 'business' || (Boolean(written) && isWritten(written, user));
    if (name) names.set(String(user.id), shownName(user.id, name, { chosen, because }));
  }
  return names;
}

// A failed read throws: syncLocalProfileLocality would otherwise clear the person's public place as if they had hidden
// it, and public_neighborhood can't be derived again.
async function canExposePublicLocality(userId) {
  if (!userId) return false;
  const { data, error } = await supabaseAdmin
    .from('UserPrivacySettings')
    .select('show_neighborhood')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data?.show_neighborhood === 'public';
}

// The LocalProfile's public city and state are copies too, shown only while the Neighborhood privacy setting is
// public (ensureLocalProfile). Re-derive them the same way when that setting or the account's city or state changes,
// so "Only me" hides the place everywhere and a move shows the new one. Hidden also clears public_neighborhood,
// which nothing derives (migration 20261001100000 does the same for copies already out of step).
async function syncLocalProfileLocality(userId) {
  const { data: user, error: userError } = await supabaseAdmin
    .from('User')
    .select('city, state')
    .eq('id', userId)
    .maybeSingle();
  if (userError) throw userError;
  const exposeLocality = await canExposePublicLocality(userId);
  const updates = {
    show_neighborhood: exposeLocality,
    public_city: exposeLocality ? (user?.city || null) : null,
    public_state: exposeLocality ? (user?.state || null) : null,
    updated_at: new Date().toISOString(),
  };
  if (!exposeLocality) updates.public_neighborhood = null;
  const { error } = await supabaseAdmin
    .from('LocalProfile')
    .update(updates)
    .eq('user_id', userId);
  if (error) throw error;
}

// The profile with its account's names beside it (`user`), by which the serializers tell a name the person wrote from the
// copy of the account's (utils/shownNames.js). Where they can't be read the name counts as the copy.
async function withAccountNames(profile) {
  if (!profile?.user_id || profile.user) return profile;
  const { data: user } = await supabaseAdmin.from('User')
    .select('id, username, name, first_name, middle_name, last_name, account_type').eq('id', profile.user_id).maybeSingle();
  return user ? { ...profile, user } : profile;
}

async function getLocalProfileByUserId(userId) {
  const { data } = await supabaseAdmin
    .from('LocalProfile')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  return data || null;
}

// A Local Profile read that failed. The caller refuses (503): guessing would show the private account instead.
function localProfileUnavailable(cause) {
  return Object.assign(new Error('This profile can\'t be loaded right now. Please try again.'), {
    code: 'LOCAL_PROFILE_UNAVAILABLE', status: 503, cause,
  });
}

// The Local Profile a handle names. An account username finds its person's Local Profile too, and only someone who
// has none is shown by a profile made from their account. A failed read throws: the account's name, photo and bio,
// with none of the Local Profile's visibility settings, are never shown in its place.
async function getLocalProfileByHandle(handle) {
  const normalized = normalizeHandle(handle);
  const { data, error } = await supabaseAdmin
    .from('LocalProfile')
    .select('*')
    .eq('handle_normalized', normalized)
    .maybeSingle();
  if (error) throw localProfileUnavailable(error);
  if (data) return data;

  const { data: user, error: userError } = await supabaseAdmin
    .from('User')
    .select('id, username, name, first_name, middle_name, last_name, account_type, profile_picture_url, bio, city, state, verified')
    .eq('username', handle)
    .maybeSingle();
  if (userError) throw localProfileUnavailable(userError);
  if (!user) return null;
  const { data: own, error: ownError } = await supabaseAdmin
    .from('LocalProfile')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle();
  if (ownError) throw localProfileUnavailable(ownError);
  if (own) return own;
  const exposeLocality = await canExposePublicLocality(user.id);
  return {
    id: `legacy-local-${user.id}`,
    user_id: user.id,
    handle: user.username,
    handle_normalized: normalizeHandle(user.username),
    display_name: displayNameFromUser(user),
    avatar_url: user.profile_picture_url || null,
    bio: user.bio || null,
    public_city: exposeLocality ? (user.city || null) : null,
    public_state: exposeLocality ? (user.state || null) : null,
    show_neighborhood: exposeLocality,
    verified_resident: (await verifiedResidentUserIds([user.id])).has(String(user.id)),
    user,
  };
}

async function ensureLocalProfile(userId) {
  const readExisting = () => supabaseAdmin.from('LocalProfile')
    .select('*').eq('user_id', userId).maybeSingle();
  const { data: existing, error: readError } = await readExisting();
  if (readError) throw readError;
  if (existing) return existing;

  const { data: user, error: userError } = await supabaseAdmin
    .from('User')
    .select('id, username, name, first_name, middle_name, last_name, profile_picture_url, bio, city, state, verified')
    .eq('id', userId)
    .maybeSingle();
  if (userError) throw userError;
  if (!user) return null;
  const exposeLocality = await canExposePublicLocality(user.id);

  const baseHandle = sanitizeHandle(user.username, `user-${String(user.id).replace(/-/g, '').slice(0, 12)}`);
  const payload = {
    user_id: userId,
    handle: baseHandle,
    handle_normalized: normalizeHandle(baseHandle),
    display_name: displayNameFromUser(user),
    avatar_url: user.profile_picture_url || null,
    bio: user.bio || null,
    public_city: exposeLocality ? (user.city || null) : null,
    public_state: exposeLocality ? (user.state || null) : null,
    show_neighborhood: exposeLocality,
  };

  const { data: created, error } = await supabaseAdmin
    .from('LocalProfile')
    .insert(payload)
    .select()
    .single();
  if (error?.code === '23505') {
    const raced = await readExisting();
    if (raced.error) throw raced.error;
    if (raced.data) return raced.data;
  }
  if (error) throw error;
  return created;
}

// What ensureLocalProfile copies from an account into its LocalProfile: the name, bio and photo.
function localProfileCopyOfAccount(user) {
  return {
    display_name: displayNameFromUser(user),
    bio: user?.bio || null,
    avatar_url: user?.profile_picture_url || null,
  };
}

// Which of a LocalProfile's name, bio and photo are still the account's copy. The others are what the person chose to
// show neighbors (How neighbors see you: PATCH /api/local-profiles/me, POST /api/upload/local-profile-picture). A
// value that equals the account's counts as a copy, and so does a name that isn't one (blank, or a username the
// server made up). `user` is the account as the copies were made from it.
function localProfileFollowsAccount(profile, user) {
  const copy = localProfileCopyOfAccount(user);
  return {
    display_name: !nameText(profile?.display_name) || cleanIdentityText(profile.display_name) === copy.display_name,
    bio: (profile?.bio || null) === copy.bio,
    avatar_url: (profile?.avatar_url || null) === copy.avatar_url,
  };
}

// The person's own Local Profile as How neighbors see you shows it (GET and PATCH /api/local-profiles/me, POST
// /api/upload/local-profile-picture): what neighbors see, the account's name and photo (for "Use my account name"
// and "Use my account photo"), and which of the two still follow account edits.
async function ownLocalProfileView(profile, userId) {
  const { data: account, error } = await supabaseAdmin
    .from('User')
    .select('id, username, name, first_name, middle_name, last_name, bio, profile_picture_url')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  const copy = localProfileCopyOfAccount(account);
  const follows = localProfileFollowsAccount(profile, account);
  const named = { ...profile, user: account };
  const shown = serializeLocalProfileForViewer(named, { includeLegacyUserId: true });
  // "Lena H." for whoever they don't know, where that differs from the name on their profile (utils/shownNames.js).
  const toStrangers = seeingWhole([], () => serializeLocalProfileForViewer(named).displayName);
  return {
    profile: shown,
    shownToOthers: toStrangers === shown.displayName ? null : toStrangers,
    account: { displayName: copy.display_name, avatarUrl: copy.avatar_url },
    followsAccount: { displayName: follows.display_name, avatarUrl: follows.avatar_url },
  };
}

// ensureLocalProfile copies the account's name, photo and bio into the LocalProfile, so an account edit has to move
// the copies too; otherwise posts, comments, search and the privacy preview keep the old ones. A name or photo the
// person chose for neighbors is theirs: it stays. `changed` lists the account columns the edit wrote (name, bio,
// profile_picture_url) and `previous` is the account as it was before the edit (null if it couldn't be read: then
// nothing that isn't plainly a copy moves). A user without a LocalProfile is left alone: it is created from the
// current account when first needed.
async function syncLocalProfileFromAccount(user, changed, previous) {
  const fields = [
    changed.includes('name') && 'display_name',
    changed.includes('bio') && 'bio',
    changed.includes('profile_picture_url') && 'avatar_url',
  ].filter(Boolean);
  if (fields.length === 0) return;
  const { data: profile, error: readError } = await supabaseAdmin
    .from('LocalProfile')
    .select('display_name, bio, avatar_url')
    .eq('user_id', user.id)
    .maybeSingle();
  if (readError) throw readError;
  if (!profile) return;
  const follows = localProfileFollowsAccount(profile, previous);
  const copy = localProfileCopyOfAccount(user);
  const updates = {};
  for (const field of fields) {
    if (follows[field]) updates[field] = copy[field];
  }
  if (Object.keys(updates).length === 0) return;
  updates.updated_at = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('LocalProfile')
    .update(updates)
    .eq('user_id', user.id);
  if (error) throw error;
}

// The account's Profile Visibility (Settings: public, registered or private) is the person's choice. The LocalProfile
// has its own profile_visibility, which no app sets and Settings never updates, so a local profile is only as visible
// as the stricter of the two: a private account is private here too, and a registered-only one is hidden from people
// who aren't signed in. `account` may carry profile_visibility already; otherwise it is read. Unreadable is private.
async function localProfileVisibilityFor(profile, viewerId, account = null) {
  let accountVisibility = account?.profile_visibility;
  if (accountVisibility === undefined) {
    const { data, error } = await supabaseAdmin
      .from('User')
      .select('profile_visibility')
      .eq('id', profile.user_id)
      .maybeSingle();
    if (error) {
      logger.warn('identity.account_visibility_lookup_error', { error: error.message });
      return 'private';
    }
    accountVisibility = data?.profile_visibility;
  }
  if (accountVisibility === 'private') return 'private';
  if (accountVisibility === 'registered' && !viewerId) return 'private';
  return profile.profile_visibility || 'public';
}

async function getActivePersonaForUser(userId) {
  const { data } = await supabaseAdmin
    .from('PublicPersona')
    .select('*')
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();
  return data || null;
}

async function getPersonaByHandle(handle) {
  const { data } = await supabaseAdmin
    .from('PublicPersona')
    .select('*')
    .eq('handle_normalized', normalizeHandle(handle))
    .maybeSingle();
  return data || null;
}

async function getPersonaById(id) {
  const { data } = await supabaseAdmin
    .from('PublicPersona')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  return data || null;
}

async function getPersonaMembershipForUser(personaId, userId) {
  if (!personaId || !userId) return null;
  const { data: membership } = await supabaseAdmin
    .from('PersonaMembership')
    .select('*')
    .eq('persona_id', personaId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!membership) return null;

  if (!membership.tier_id) return { ...membership, tier: null };
  const { data: tier } = await supabaseAdmin
    .from('PersonaTier')
    .select('id, rank, name, status')
    .eq('id', membership.tier_id)
    .maybeSingle();
  return { ...membership, tier: tier || null };
}

async function getPersonaFollow(personaId, userId) {
  return projectMembershipAsLegacyFollow(
    await getPersonaMembershipForUser(personaId, userId)
  );
}

// P1.10 — viewer's tier rank on a given persona, used by the broadcast
// read filter (audience-profile §11.3 / §13.4):
//   * 0 → anonymous viewer; sees only public broadcasts.
//   * 1..4 → fan with active or past_due membership; rank comes from
//     PersonaTier.rank linked through PersonaMembership.tier_id.
//   * 4 → owner sees everything (the rank-4 sentinel doubles for "no
//     restriction" since that's the highest tier in the v1 ladder).
//
// past_due is treated as still-readable per audience-profile §7.3 —
// fans retain read access during dunning. Terminal statuses
// (canceled, expired, removed) drop back to 0.
async function getViewerTierRankForPersona(personaId, viewerUserId) {
  if (!viewerUserId || !personaId) return 0;

  const { data: persona } = await supabaseAdmin
    .from('PublicPersona')
    .select('user_id')
    .eq('id', personaId)
    .maybeSingle();
  if (persona && persona.user_id === viewerUserId) {
    return 4;
  }

  const membership = await getPersonaMembershipForUser(personaId, viewerUserId);
  if (!membership) return 0;
  if (!['active', 'past_due'].includes(membership.status)) return 0;
  // An active membership with no joined tier is a legacy free-follower
  // row (created before migration 136 backfilled tier_id). Treat it as
  // rank 1 so its bearer keeps follower-tier read access.
  const rawRank = membership.tier?.rank ? Number(membership.tier.rank) : 1;
  return Math.max(1, Math.min(4, rawRank));
}

async function getBridgeSetting(userId, personaId) {
  if (!userId || !personaId) return null;
  const { data } = await supabaseAdmin
    .from('IdentityBridgeSetting')
    .select('*')
    .eq('user_id', userId)
    .eq('persona_id', personaId)
    .maybeSingle();
  return data || null;
}

async function getAudienceIdentityForUser(userId) {
  if (!userId) return null;
  const { data } = await supabaseAdmin
    .from('AudienceIdentity')
    .select('*')
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();
  return data || null;
}

async function getAudienceIdentityById(id) {
  if (!id) return null;
  const { data } = await supabaseAdmin
    .from('AudienceIdentity')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  return data || null;
}

async function getAudienceIdentityUsageCount(identity) {
  if (!identity?.user_id) return 0;
  const { count, error } = await supabaseAdmin
    .from('PersonaMembership')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', identity.user_id)
    .neq('status', 'removed');
  if (error) throw error;
  return Number(count || 0);
}

async function canEditAudienceIdentityForHandshake(identity) {
  if (!identity) return true;
  if (identity.public_persona_id || identity.source === 'persona_bound') return false;
  return await getAudienceIdentityUsageCount(identity) === 0;
}

async function isAudienceIdentityHandleAvailable(handle, userId, excludeIdentityId = null) {
  const normalized = normalizeHandle(handle);
  if (!normalized) return false;

  const { data: identity } = await supabaseAdmin
    .from('AudienceIdentity')
    .select('id, user_id')
    .eq('handle_normalized', normalized)
    .maybeSingle();
  if (identity && identity.id !== excludeIdentityId && identity.user_id !== userId) {
    return false;
  }

  const { data: persona } = await supabaseAdmin
    .from('PublicPersona')
    .select('id, user_id')
    .eq('handle_normalized', normalized)
    .maybeSingle();
  if (persona && persona.user_id !== userId) {
    return false;
  }

  return true;
}

async function generateUniqueAudienceHandle(userId) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = generateRandomFanHandle();
    if (await isAudienceIdentityHandleAvailable(candidate, userId)) {
      return candidate;
    }
  }

  const base = identityHandleFromUserId(userId);
  if (await isAudienceIdentityHandleAvailable(base, userId)) {
    return base;
  }

  for (let suffix = 1; suffix <= 20; suffix += 1) {
    const candidate = `${base}_${suffix}`;
    if (await isAudienceIdentityHandleAvailable(candidate, userId)) {
      return candidate;
    }
  }

  throw audienceIdentityError('fan_handle_taken', 'Could not generate an available audience identity handle.');
}

function audienceIdentityMembershipPayload(identity) {
  if (!identity) return {};
  return {
    audience_identity_id: identity.id,
    fan_handle: identity.handle,
    fan_handle_normalized: identity.handle_normalized || normalizeHandle(identity.handle),
    fan_display_name: identity.display_name || identity.handle,
    fan_avatar_url: identity.avatar_url || null,
  };
}

function serializeAudienceIdentity(identity) {
  if (!identity) return null;
  return {
    id: identity.id,
    handle: identity.handle,
    displayName: identity.display_name || identity.handle,
    avatarUrl: identity.avatar_url || null,
    publicPersonaId: identity.public_persona_id || null,
    source: identity.source || 'generated',
    status: identity.status || 'active',
  };
}

function isHandleConflictError(error) {
  if (!error) return false;
  if (String(error.code || '') === '23505') return true;
  const text = [error.message, error.details, error.hint, error.constraint]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return text.includes('handle') || text.includes('audience identity');
}

async function insertAudienceIdentity(payload) {
  const { data, error } = await supabaseAdmin
    .from('AudienceIdentity')
    .insert(payload)
    .select()
    .single();
  if (error) {
    if (isHandleConflictError(error)) {
      throw audienceIdentityError('fan_handle_taken', 'That audience identity handle is already taken.');
    }
    throw error;
  }
  return data || payload;
}

async function updateUnusedAudienceIdentity(identity, options = {}) {
  const preferredHandle = normalizeAudienceHandleInput(options.preferredHandle);
  if (!identity?.id || !identity?.user_id || !preferredHandle) return identity;

  if (!await canEditAudienceIdentityForHandshake(identity)) {
    return identity;
  }

  if (!await isAudienceIdentityHandleAvailable(preferredHandle, identity.user_id, identity.id)) {
    throw audienceIdentityError('fan_handle_taken', 'That audience identity handle is already taken.');
  }

  const payload = {
    handle: preferredHandle,
    handle_normalized: normalizeHandle(preferredHandle),
    display_name: options.displayName || preferredHandle,
    avatar_url: options.avatarUrl || null,
    source: 'user_selected',
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabaseAdmin
    .from('AudienceIdentity')
    .update(payload)
    .eq('id', identity.id)
    .select()
    .single();
  if (error) {
    if (isHandleConflictError(error)) {
      throw audienceIdentityError('fan_handle_taken', 'That audience identity handle is already taken.');
    }
    throw error;
  }
  return data || { ...identity, ...payload };
}

async function syncAudienceIdentityMembershipSnapshots(identity) {
  if (!identity?.id || !identity?.user_id) return;
  await supabaseAdmin
    .from('PersonaMembership')
    .update({
      ...audienceIdentityMembershipPayload(identity),
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', identity.user_id);
}

async function syncAudienceIdentityFromPersona(persona) {
  if (!persona?.user_id || persona.status === 'suspended') return null;
  const payload = {
    user_id: persona.user_id,
    public_persona_id: persona.id,
    handle: persona.handle,
    handle_normalized: persona.handle_normalized || normalizeHandle(persona.handle),
    display_name: persona.display_name || persona.handle,
    avatar_url: persona.avatar_url || null,
    status: 'active',
    source: 'persona_bound',
    updated_at: new Date().toISOString(),
  };

  const existing = await getAudienceIdentityForUser(persona.user_id);
  if (existing) {
    const { data, error } = await supabaseAdmin
      .from('AudienceIdentity')
      .update(payload)
      .eq('id', existing.id)
      .select()
      .single();
    if (error) {
      if (isHandleConflictError(error)) {
        throw audienceIdentityError('fan_handle_taken', 'That Beacon handle is already used as another audience identity.');
      }
      throw error;
    }
    const identity = data || { ...existing, ...payload };
    await syncAudienceIdentityMembershipSnapshots(identity);
    return identity;
  }

  const created = await insertAudienceIdentity(payload);
  await syncAudienceIdentityMembershipSnapshots(created);
  return created;
}

async function getOrCreateAudienceIdentityForUser(userId, options = {}) {
  if (!userId) return null;

  const activePersona = await getActivePersonaForUser(userId);
  if (activePersona) {
    return syncAudienceIdentityFromPersona(activePersona);
  }

  const existing = await getAudienceIdentityForUser(userId);
  if (existing) {
    if (options.allowUnusedIdentityUpdate && options.preferredHandle) {
      return updateUnusedAudienceIdentity(existing, options);
    }
    return existing;
  }

  const preferredHandle = normalizeAudienceHandleInput(options.preferredHandle);
  const handle = preferredHandle || await generateUniqueAudienceHandle(userId);
  if (!await isAudienceIdentityHandleAvailable(handle, userId)) {
    throw audienceIdentityError('fan_handle_taken', 'That audience identity handle is already taken.');
  }

  const payload = {
    user_id: userId,
    public_persona_id: null,
    handle,
    handle_normalized: normalizeHandle(handle),
    display_name: options.displayName || handle,
    avatar_url: options.avatarUrl || null,
    status: 'active',
    source: preferredHandle ? 'user_selected' : 'generated',
  };
  return insertAudienceIdentity(payload);
}

module.exports = {
  verifiedResidentUserIds,
  normalizeHandle,
  sanitizeHandle,
  syncLocalProfileLocality,
  displayNameFromUser,
  localDisplayNames,
  localDisplayNamesFrom,
  ensureLocalProfile,
  localProfileCopyOfAccount,
  localProfileFollowsAccount,
  ownLocalProfileView,
  syncLocalProfileFromAccount,
  localProfileVisibilityFor,
  getLocalProfileByUserId,
  withAccountNames,
  getLocalProfileByHandle,
  getActivePersonaForUser,
  getPersonaByHandle,
  getPersonaById,
  getPersonaMembershipForUser,
  getPersonaFollow,
  getViewerTierRankForPersona,
  getBridgeSetting,
  generateRandomFanHandle,
  generateUniqueAudienceHandle,
  getAudienceIdentityForUser,
  getAudienceIdentityById,
  getAudienceIdentityUsageCount,
  canEditAudienceIdentityForHandshake,
  getOrCreateAudienceIdentityForUser,
  syncAudienceIdentityFromPersona,
  syncAudienceIdentityMembershipSnapshots,
  audienceIdentityMembershipPayload,
  serializeAudienceIdentity,
  projectMembershipAsLegacyFollow,
};
