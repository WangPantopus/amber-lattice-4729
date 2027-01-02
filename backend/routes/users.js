const { safeRedirectPath } = require('../utils/authRedirect');
const express = require('express');
const router = express.Router();
const { createServerSupabaseClient } = require('../config/supabaseClient');
const crypto = require('crypto');
const supabase = require('../config/supabase');
const supabaseAdmin = require('../config/supabaseAdmin');
const { signUp, signIn } = require('../config/auth');
const rateLimit = require('express-rate-limit');
const { clientIpKey } = require('../utils/clientIpKey');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const validate = require('../middleware/validate');
const Joi = require('joi');
const logger = require('../utils/logger');
const { getPublicResidencySummary, residencyFromRows } = require('../utils/publicResidencyProfile');
const { generateCsrfToken } = require('../utils/csrf');
const { isConnected, isSearchable, loadUserSearchAccess, isScopedBlocked, isUnpublishedBusiness, unpublishedBusinessIds, canViewProfileField } = require('../utils/visibilityPolicy');
const affinityService = require('../services/gig/affinityService');
const inviteRewardService = require('../services/inviteRewardService');
const emailService = require('../services/emailService');
const accountPhone = require('../services/accountPhone');
const { recordFunnelEvent } = require('../services/funnelEvents');
const {
  buildGeneratedUsername,
  chosenUsernameOrNull,
  forgetLegacyMadeUpUsername, isKnownMadeUpUsername,
  isMadeUpUsername,
  normalizePersonalUsername,
  personalUsernameProblem,
} = require('../utils/personalUsername');
// Persistent login & trusted devices (docs/persistent-login/CONTRACT.md)
const authPolicy = require('../config/authPolicy');
const { verifyDpop } = require('../middleware/dpop');
const { requireStepUp, mintStepUpToken } = require('../middleware/stepUp');
const authDeviceService = require('../services/authDeviceService');
const authSessionService = require('../services/authSessionService');

async function getOrCreateMailPreferences(userId) {
  let { data: prefs, error } = await supabaseAdmin
    .from('MailPreferences')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!prefs) {
    const { data: created, error: createError } = await supabaseAdmin
      .from('MailPreferences')
      .insert({ user_id: userId })
      .select('*')
      .single();

    if (!createError) {
      return created;
    }
    // A first sign-in reads the profile several times at once: another of those reads made the row between this
    // one's look and its insert (23505 is the primary key refusing the second row). Answer with that row.
    if (createError.code !== '23505') {
      throw createError;
    }
    const { data: existing, error: readError } = await supabaseAdmin
      .from('MailPreferences')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();
    if (readError || !existing) {
      throw readError || createError;
    }
    prefs = existing;
  }

  return prefs;
}

function canViewProfile(viewerId, targetUserId, visibility = 'public') {
  if (viewerId && viewerId === targetUserId) return true;
  if (visibility === 'public') return true;
  if (visibility === 'registered') return Boolean(viewerId);
  return false;
}

const LOCAL_SEARCH_FIELDS = [
  'handle',
  'handle_normalized',
  'display_name',
  'tagline',
  'public_city',
  'public_state',
  'public_neighborhood',
];
const LOCAL_PROFILE_SEARCH_SELECT = 'id, user_id, handle, handle_normalized, display_name, avatar_url, bio, tagline, public_city, public_state, public_neighborhood, show_neighborhood, profile_visibility, search_visibility';
const USER_NAME_SEARCH_FIELDS = [
  'name',
  'first_name',
  'middle_name',
  'last_name',
];
const USER_NAME_SEARCH_SELECT = 'id, account_type, profile_visibility, name, first_name, middle_name, last_name';

function localSearchFieldsForProfile(profile) {
  const fields = ['handle', 'handle_normalized', 'display_name', 'tagline'];
  if (profile?.show_neighborhood === true) {
    fields.push('public_city', 'public_state', 'public_neighborhood');
  }
  return fields;
}

function searchableProfileText(profile, fields) {
  return fields
    .map((field) => profile?.[field])
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function searchableUserNameText(user) {
  return USER_NAME_SEARCH_FIELDS
    .map((field) => user?.[field])
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function ilikePattern(value) { // A typed `*` (`%` to PostgREST) matches one character; matchesSearchTokens compares literally.
  const escaped = String(value || '').trim().replace(/[\\%_]/g, (match) => `\\${match}`).replace(/\*/g, '_');
  return `%${escaped}%`;
}

// Every token must match a public field before the candidate cap is applied.
// Otherwise a common first name can fill the page and hide a more specific match.
function userSearchFilter(fields, tokens, { local = false } = {}) {
  const groups = tokens.map((token) => {
    const pattern = JSON.stringify(ilikePattern(token));
    return `or(${fields.map((field) => {
      const match = `${field}.ilike.${pattern}`;
      return local && field.startsWith('public_') ? `and(show_neighborhood.eq.true,${match})` : match;
    }).join(',')})`;
  });
  return `and(${groups.join(',')})`;
}

function normalizeLocalProfileHandle(value) {
  return String(value || '').trim().replace(/^@+/, '').toLowerCase();
}

// PostgreSQL refused the text as a uuid: it isn't an id, so there is no such profile.
function isNotAnIdError(error) {
  return error?.code === '22P02';
}

// Both throw on a failed read.
async function getLocalProfileByLegacyRouteHandle(value) {
  const raw = String(value || '').trim().replace(/^@+/, '');
  const normalized = normalizeLocalProfileHandle(raw);
  if (!normalized) return null;

  const normalizedResult = await supabaseAdmin
    .from('LocalProfile')
    .select(LOCAL_PROFILE_SEARCH_SELECT)
    .eq('handle_normalized', normalized)
    .maybeSingle();

  if (normalizedResult.error) throw normalizedResult.error;
  if (normalizedResult.data) return normalizedResult.data;

  const exactResult = await supabaseAdmin
    .from('LocalProfile')
    .select(LOCAL_PROFILE_SEARCH_SELECT)
    .eq('handle', raw)
    .maybeSingle();

  if (exactResult.error) throw exactResult.error;
  return exactResult.data || null;
}

async function getLocalProfileByLegacyRouteId(value) {
  const id = String(value || '').trim();
  if (!id) return null;

  const { data, error } = await supabaseAdmin
    .from('LocalProfile')
    .select(LOCAL_PROFILE_SEARCH_SELECT)
    .eq('id', id)
    .maybeSingle();

  if (error && !isNotAnIdError(error)) throw error;
  return data || null;
}

function matchesSearchTokens(profile, fields, tokens) {
  const text = searchableProfileText(profile, fields);
  return tokens.every((token) => text.includes(token));
}

function profileWithNameSearchText(profile, nameSearchText) {
  if (!nameSearchText) return { profile, fields: localSearchFieldsForProfile(profile) };
  return {
    profile: {
      ...profile,
      __name_search_text: nameSearchText,
    },
    fields: [...localSearchFieldsForProfile(profile), '__name_search_text'],
  };
}

function scoreLocalProfile(profile, fields, normalizedQuery, tokens) {
  const handle = String(profile.handle_normalized || profile.handle || '').toLowerCase();
  const displayName = String(profile.display_name || '').trim().toLowerCase();
  const searchable = searchableProfileText(profile, fields);
  let score = 4;
  if (handle === normalizedQuery || displayName === normalizedQuery) {
    score = 0;
  } else if (handle.startsWith(normalizedQuery) || displayName.startsWith(normalizedQuery)) {
    score = 1;
  } else if (searchable.includes(normalizedQuery)) {
    score = 2;
  } else if (tokens.every((token) => searchable.includes(token))) {
    score = 3;
  }
  return score;
}

async function getNameDiscoverableLocalCandidates({
  tokens,
  viewerId,
  candidateLimit,
}) {
  // Quote the PostgREST filter value as well as escaping SQL wildcards. A
  // comma, quote or parenthesis in a name must remain text, never filter syntax.
  const { data: users, error } = await supabaseAdmin
    .from('User')
    .select(USER_NAME_SEARCH_SELECT)
    .or(userSearchFilter(USER_NAME_SEARCH_FIELDS, tokens))
    .neq('id', viewerId)
    .limit(candidateLimit);
  if (error) throw error;
  const usersById = new Map((users || []).map((user) => [user.id, user]));

  const nameMatchedUsers = [...usersById.values()]
    .map((user) => ({ user, nameSearchText: searchableUserNameText(user) }))
    .filter(({ nameSearchText }) => tokens.every((token) => nameSearchText.includes(token)));

  if (!nameMatchedUsers.length) return [];

  const matchedUserIds = [...new Set(nameMatchedUsers.map(({ user }) => user.id).filter(Boolean))];
  const { data: privacyRows, error: privacyError } = await supabaseAdmin
    .from('UserPrivacySettings')
    .select('user_id, findable_by_name')
    .in('user_id', matchedUserIds)
    .eq('findable_by_name', true);

  if (privacyError) {
    throw privacyError;
  }

  const nameFindableUserIds = new Set((privacyRows || []).map((row) => row.user_id));
  const findableUsers = nameMatchedUsers.filter(({ user }) => nameFindableUserIds.has(user.id));
  if (!findableUsers.length) return [];

  const userById = new Map(findableUsers.map(({ user, nameSearchText }) => [user.id, { user, nameSearchText }]));
  const { data: profiles, error: profileError } = await supabaseAdmin
    .from('LocalProfile')
    .select(LOCAL_PROFILE_SEARCH_SELECT)
    .in('user_id', [...userById.keys()])
    .limit(candidateLimit);

  if (profileError) {
    throw profileError;
  }

  return (profiles || [])
    .map((profile) => {
      const match = userById.get(profile.user_id);
      if (!match) return null;
      return {
        profile,
        account: {
          id: match.user.id,
          account_type: match.user.account_type,
          profile_visibility: match.user.profile_visibility,
        },
        nameSearchText: match.nameSearchText,
      };
    })
    .filter(Boolean);
}

async function canDiscoverLocalProfileForUserSearch(profile, viewerId, account = null, access = null) {
  if (!profile?.user_id || profile.user_id === viewerId) return false;
  if (access) {
    if (!access.searchable) return false;
  } else {
    if (!(await isSearchable(viewerId, profile.user_id))) return false;
    if (await isScopedBlocked(viewerId, profile.user_id, 'search_only')) return false;
  }
  const connected = () => access ? access.connected : isConnected(viewerId, profile.user_id);

  const searchVisibility = profile.search_visibility || 'everyone';
  if (searchVisibility === 'nobody') return false;
  if (searchVisibility === 'mutuals' && !(await connected())) {
    return false;
  }

  const profileVisibility = await require('../utils/identityProfiles').localProfileVisibilityFor(profile, viewerId, account);
  if (profileVisibility === 'private') return false;
  if (profileVisibility === 'connections' && !(await connected())) {
    return false;
  }
  // Legacy 'followers' value is treated as 'connections' after peer-follow removal.
  if (profileVisibility === 'followers' && !(await connected())) {
    return false;
  }

  return true;
}

function serializeCompatibilitySearchUser(profile, user = {}) {
  const showLocality = profile.show_neighborhood === true;
  const accountType = user.account_type || profile.account_type || 'individual';
  return {
    id: profile.user_id,
    username: profile.handle,
    // A made-up username is never shown as the person's name (utils/personalUsername.js).
    name: (isKnownMadeUpUsername(profile.display_name) ? null : searchedName(profile, user))
      || chosenUsernameOrNull(profile.handle) || 'Pantopus member',
    profilePicture: profile.avatar_url || null,
    city: showLocality ? (profile.public_city || null) : null,
    state: showLocality ? (profile.public_state || null) : null,
    accountType,
    followersCount: 0,
    type: 'local_profile',
    localProfileId: profile.id,
    href: profile.handle ? `/${profile.handle}` : null,
  };
}

// The name by which the person searching reads this profile: whole, or "Lena H." (utils/shownNames.js).
function searchedName(profile, user) {
  return require('../serializers/identitySerializers').serializeLocalProfileForViewer({ ...profile, user }).displayName;
}

// The profile routes (GET /id/:id, /username/:username and /:username) refuse when a profile, block or privacy read
// fails: 503, so the person can try again, never a profile with a check skipped and never "not found".
const PROFILE_UNAVAILABLE_REPLY = {
  error: 'This profile can\'t be loaded right now. Please try again.',
  code: 'PROFILE_UNAVAILABLE',
};

// Profile prompts (PRF SRV-2). Required here rather than at the top: scripts/ci/check-legacy-identity-aliases.js
// allowlists line 312 by number.
const { normalizeProfilePrompts, serializeProfilePrompts } = require('../utils/profilePrompts');

async function canAccessPublicUserProfile(viewerId, targetUserId, visibility = 'public') {
  if (viewerId && viewerId === targetUserId) return true;
  if (!canViewProfile(viewerId, targetUserId, visibility)) return false;
  if (!(await isSearchable(viewerId, targetUserId))) return false;
  if (viewerId && await isScopedBlocked(viewerId, targetUserId, 'any')) return false;
  if ((await personalBlockersOf(viewerId)).has(String(targetUserId))) return false;
  return true;
}

/**
 * Users who put a personal block (`UserBlock`) on the viewer. Their profiles
 * and search entries are hidden from the viewer, as the Blocked users screens
 * promise ("can't … see your profile"). Directional: a blocker still sees the
 * person they blocked. An unreadable block list fails closed.
 */
async function personalBlockersOf(viewerId) {
  if (!viewerId) return new Set();
  const { data, error } = await supabaseAdmin
    .from('UserBlock')
    .select('blocker_user_id')
    .eq('blocked_user_id', viewerId);
  if (error || !Array.isArray(data)) {
    logger.warn('Personal blocker lookup unavailable', { error: error?.message });
    throw require('../services/blockService').blockCheckUnavailable();
  }
  return new Set(data.map((row) => String(row.blocker_user_id)));
}

async function canAccessLegacyLocalProfileRoute(profile, viewerId, userData) {
  if (!profile?.user_id) return false;
  if (viewerId && viewerId === profile.user_id) return true;
  if (!(await canAccessPublicUserProfile(viewerId, profile.user_id, userData?.profile_visibility || 'public'))) {
    return false;
  }
  return canDiscoverLocalProfileForUserSearch(profile, viewerId);
}

function applyLocalProfilePublicOverlay(userData, localProfile) {
  if (!localProfile) return userData;
  const showLocality = localProfile.show_neighborhood === true;
  const publicUsername = localProfile.handle || userData.username;
  return {
    ...userData,
    username: publicUsername,
    // A Local Profile made before its account had a name holds the made-up username as its display name.
    name: (isKnownMadeUpUsername(localProfile.display_name) ? null : localProfile.display_name) || userData.name,
    bio: localProfile.bio ?? userData.bio,
    tagline: localProfile.tagline ?? userData.tagline,
    // The photo neighbors see, or none: someone who removed it there doesn't show the account's.
    profile_picture_url: localProfile.avatar_url || null,
    city: showLocality ? (localProfile.public_city || null) : null,
    state: showLocality ? (localProfile.public_state || null) : null,
  };
}

// Someone else sees a person by their Local Profile, as on the person's posts, comments, tasks and chats
// (services/chatPeople.js): its name, handle and photo, and no first, middle or last name, which belong to the
// private account (identity firewall §2.1). The owner, a business and a person without a Local Profile see the account
// as before (its name "Lena H." for somebody they don't know: utils/shownNames.js), and `id` stays the account id that
// Follow and Connect use. `routeLocalProfile` is the Local Profile the route was looked up by, if any. An unreadable Local Profile fails the request rather than show the account's name.
async function withLocalProfileNameForViewer(shown, userData, viewerId, routeLocalProfile = null) {
  if (viewerId === userData.id || userData.account_type === 'business') return shown;
  let localProfile = routeLocalProfile;
  if (!localProfile) {
    const { data, error } = await supabaseAdmin
      .from('LocalProfile')
      .select(LOCAL_PROFILE_SEARCH_SELECT)
      .eq('user_id', userData.id)
      .maybeSingle();
    if (error) throw error;
    localProfile = data;
  }
  if (!localProfile) {
    const { seesWhole, shownName } = require('../utils/shownNames');
    if (seesWhole(userData.id)) return shown;
    const whole = shown.name || [shown.first_name, shown.last_name].filter(Boolean).join(' ');
    return { ...shown, name: whole ? shownName(userData.id, whole) : shown.name, middle_name: null, last_name: null };
  }
  const { handle, displayName, avatarUrl } = require('../serializers/identitySerializers')
    .serializeLocalProfileForViewer({ ...localProfile, user: userData });
  return {
    ...shown,
    username: handle,
    name: displayName,
    first_name: null,
    middle_name: null,
    last_name: null,
    profile_picture_url: avatarUrl,
  };
}

// Where someone lives (their profile's city and state, and their home's city in `residency`) is shown to the people
// their Neighborhood privacy setting names, "Who can see your general area": everyone, their connections and the
// people they live with ("Followers only", the default), or nobody but themselves ("Only me"). Everyone else gets those
// keys with null values; the verified-resident badge stays. The owner and a business see and show them as before.
async function canSeeProfileArea(viewerId, userData) {
  if (viewerId === userData.id || userData.account_type === 'business') return true;
  return canViewProfileField(viewerId, userData.id, 'neighborhood');
}

const PUBLIC_USER_PROFILE_SELECT = [
  'id',
  'username',
  'name',
  'first_name',
  'last_name',
  'email',
  'phone_number',
  'bio',
  'tagline',
  'profile_prompts',
  'profile_picture_url',
  'city',
  'state',
  'account_type',
  'verified',
  'profile_visibility',
  'show_email',
  'show_phone',
  'created_at',
  'average_rating',
  // Beside the average it goes with (update_user_rating keeps both): the profile's count when its reviews can't be read.
  'review_count',
  'followers_count',
  'social_links',
  // Worker history, already public through GET /api/gigs/reliability/:userId.
  'gigs_completed',
  'no_show_count',
  'late_cancel_count',
  'reliability_score',
].join(', ');

const FOLLOW_USER_SELECT = 'id, username, name, first_name, last_name, profile_picture_url, city, state, account_type';

// ── Auth cookie helpers (AUTH-3.3) ──────────────────────────

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
// Avoid a shared in-process Supabase session on the server (login/refresh/OAuth).
const SUPABASE_AUTH_CLIENT_OPTIONS = {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
};

function createAuthClient() {
  return createServerSupabaseClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_ANON_KEY,
    SUPABASE_AUTH_CLIENT_OPTIONS
  );
}

/**
 * Set httpOnly auth cookies + non-httpOnly CSRF cookie on the response.
 */
function setAuthCookies(res, accessToken, refreshToken, userId) {
  res.cookie('pantopus_access', accessToken, {
    httpOnly: true,
    secure: IS_PRODUCTION,
    sameSite: 'lax',
    path: '/',
    maxAge: 3600 * 1000, // 1 hour
  });

  if (refreshToken) {
    res.cookie('pantopus_refresh', refreshToken, {
      httpOnly: true,
      secure: IS_PRODUCTION,
      sameSite: 'lax',
      path: '/api/users/refresh',
      maxAge: 7 * 24 * 3600 * 1000, // 7 days
    });
  }

  // Session-bound CSRF token: HMAC(secret, userId) so the token
  // cannot be forged or reused across different user sessions.
  const csrfToken = userId ? generateCsrfToken(userId) : crypto.randomBytes(32).toString('hex');
  res.cookie('pantopus_csrf', csrfToken, {
    httpOnly: false,
    secure: IS_PRODUCTION,
    sameSite: 'lax',
    path: '/',
    maxAge: 24 * 3600 * 1000, // 24 hours — longer than access token (1h)
    // because CSRF is HMAC-deterministic (same value per user) and gets
    // refreshed alongside the access token on each refresh cycle.
  });

  // JS-readable session flag for client-side auth guards (survives page
  // refresh). Long-lived — actual auth is gated by httpOnly cookies above.
  res.cookie('pantopus_session', '1', {
    httpOnly: false,
    secure: IS_PRODUCTION,
    sameSite: 'lax',
    path: '/',
    maxAge: 30 * 24 * 3600 * 1000, // 30 days
  });
}

/**
 * Check if the client uses cookie-based token transport (web).
 * If so, tokens should NOT be included in JSON response bodies.
 */
function isCookieTransport(req) {
  // req.get() is Express's header getter; fall back to raw headers object
  const val = typeof req.get === 'function' ? req.get('x-token-transport') : req.headers?.['x-token-transport'];
  return val === 'cookie';
}

function clearAuthCookies(res) {
  res.clearCookie('pantopus_access', { path: '/' });
  res.clearCookie('pantopus_refresh', { path: '/api/users/refresh' });
  res.clearCookie('pantopus_csrf', { path: '/' });
  res.clearCookie('pantopus_session', { path: '/' });
}

function applyAuthTransport(req, res, accessToken, refreshToken, userId) {
  if (isCookieTransport(req)) {
    setAuthCookies(res, accessToken, refreshToken, userId);
    return;
  }

  // Mobile uses Bearer tokens persisted in SecureStore. Clear any old cookies
  // that CFNetwork / native cookie jars may send so they cannot shadow the
  // current refresh token in the JSON body on future refreshes.
  clearAuthCookies(res);
}

// Web: refresh lives in httpOnly cookie only. Mobile: ignore that cookie so a stale jar cannot win.
function getRefreshTokenFromRequest(req) {
  if (isCookieTransport(req)) {
    return req.cookies?.pantopus_refresh;
  }

  return req.body?.refreshToken || req.body?.refresh_token;
}

function getHeader(req, name) {
  if (typeof req.get === 'function') return req.get(name);
  const key = String(name || '').toLowerCase();
  return req.headers?.[key] || req.headers?.[name];
}

function getBearerToken(req) {
  const authHeader = getHeader(req, 'authorization');
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  return authHeader.slice(7).trim() || null;
}

// Body before cookie: native apps can POST explicit tokens while the cookie jar is stale.
function getLogoutAccessToken(req) {
  return (
    getBearerToken(req) ||
    req.body?.accessToken ||
    req.body?.access_token ||
    req.cookies?.pantopus_access ||
    null
  );
}

// Admin sign-out with scope 'local' revokes only this access JWT (not every device).
async function revokeSessionByAccessToken(accessToken, context = {}) {
  if (!accessToken || typeof accessToken !== 'string') return false;

  try {
    const { error } = await supabaseAdmin.auth.admin.signOut(accessToken, 'local');
    if (error) {
      const status = Number(error.status);
      if (authSessionService.sessionAlreadyEnded(error)) {
        logger.info('auth.session_revoke_already_invalid', {
          ...context,
          status,
        });
        return true;
      }
      logger.warn('auth.session_revoke_failed', {
        ...context,
        error: error.message,
        status,
      });
      return false;
    }
    return true;
  } catch (err) {
    logger.warn('auth.session_revoke_error', {
      ...context,
      error: err.message,
    });
    return false;
  }
}

// ── Persistent login helpers (CONTRACT.md "Existing routes") ─────────────

/**
 * DPoP on the credential routes. Native clients prove key possession with a
 * `DPoP` header (verified when present; mandatory once
 * AUTH_DEVICE_BINDING=required). Web uses httpOnly cookies and never sends a
 * proof, so cookie transport without a header is exempt in every mode, on the
 * routes the web uses. A native-only route (`{ nativeOnly: true }`) holds every
 * caller to the native rule.
 * `getOpts(req)` supplies `{ refreshToken }` on /refresh and /logout so the
 * proof's `rth` is required and checked against the presented token.
 */
async function verifyAuthRouteDpop(req, opts = {}, { nativeOnly = false } = {}) {
  if (!nativeOnly && isCookieTransport(req) && !getHeader(req, 'dpop')) {
    req.dpop = null;
    return { ok: true, dpop: null };
  }
  return verifyDpop(req, opts);
}

function authRouteDpop(getOpts, { nativeOnly = false } = {}) {
  return async (req, res, next) => {
    try {
      const opts = typeof getOpts === 'function' ? getOpts(req) : (getOpts || {});
      const result = await verifyAuthRouteDpop(req, opts, { nativeOnly });
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error, code: result.code });
      }
      return next();
    } catch (err) {
      // Without its query, as in middleware/dpop.js.
      logger.error('auth.dpop.middleware_error', { error: err.message, path: String(req.originalUrl || '').split('?')[0] });
      return res.status(401).json({ error: 'Invalid DPoP proof', code: 'DPOP_INVALID' });
    }
  };
}

/** The `device` descriptor from the body when it looks like one (service normalises). */
function deviceFromBody(req) {
  const device = req.body?.device;
  return device && typeof device === 'object' && !Array.isArray(device) ? device : undefined;
}

/** The access token that authenticated the request (Bearer, else cookie). */
function accessTokenFromRequest(req) {
  return getBearerToken(req) || req.cookies?.pantopus_access || null;
}

/** session_id claim of the token that authenticated the request (verifyToken sets req.session). */
function currentSessionId(req) {
  if (req.session?.id) return req.session.id;
  return authSessionService.sessionClaimsFromAccessToken(accessTokenFromRequest(req))?.id || null;
}

/**
 * Add the persistent-login fields to a login-shaped response: bearer
 * transport gets `sessionId`, `session`, `device`; cookie transport (web)
 * gets `sessionId` only (CONTRACT "Cookie transport").
 */
function sessionFields(req, bind) {
  if (!bind) return {};
  if (isCookieTransport(req)) return { sessionId: bind.sessionId };
  return { sessionId: bind.sessionId, session: bind.session, device: bind.device || null };
}

// GoTrue records how a session was authenticated in the JWT's `amr` claim
// (`[{method, timestamp}]`). Anything below is a normal sign-in, never a
// password-recovery credential.
const NON_RECOVERY_AMR_METHODS = new Set([
  'password', 'oauth', 'id_token', 'totp', 'mfa/totp', 'sso/saml',
  'anonymous', 'web3', 'webauthn', 'passkey', 'invite', 'signup', 'email_change',
]);

function amrMethods(claims) {
  const amr = claims?.amr;
  if (!Array.isArray(amr)) return [];
  return amr
    .map((entry) => (typeof entry === 'string' ? entry : (entry && typeof entry.method === 'string' ? entry.method : null)))
    .filter(Boolean);
}

/**
 * Is this access token the one a recovery link minted, rather than an ordinary
 * application session token? Two independent signals, both fail-closed:
 *   1. `amr` — reject as soon as it names a normal sign-in method. (Absent on
 *      very old GoTrue releases, hence signal 2.)
 *   2. the session registry — every session we hand to a client (login, OAuth,
 *      resume grant) gets an AuthSession row; the short-lived session behind a
 *      recovery link never does. A `session_id` we know is therefore an app
 *      session, whatever its `amr` says.
 * Only call with a token `auth.getUser` has already accepted.
 * @returns {Promise<{ok:true}|{ok:false, reason:string}>}
 */
async function isRecoveryAccessToken(token) {
  const claims = authSessionService.decodeJwtPayload(token) || {};
  const methods = amrMethods(claims);
  const signIn = methods.find((m) => NON_RECOVERY_AMR_METHODS.has(m));
  if (signIn) return { ok: false, reason: `amr:${signIn}` };
  const sessionId = typeof claims.session_id === 'string' ? claims.session_id : null;
  if (authSessionService.isUuid(sessionId)) {
    const row = await authSessionService.getSessionById(sessionId);
    if (row) return { ok: false, reason: 'registered_session' };
  }
  return { ok: true };
}

/** Optional bookkeeping may fail; security revocation must never report false success. */
async function safeHook(name, fn) {
  try {
    return await fn();
  } catch (err) {
    logger.error(`auth.hook.${name}_failed`, { error: err.message, stack: err.stack });
    if (['password_reset', 'refresh_reuse', 'refresh_foreign', 'oauth_token_mismatch'].includes(name)) throw err;
    return null;
  }
}

const LOGOUT_SCOPES = ['local', 'others', 'global'];
function logoutScope(req) {
  const raw = req.body?.scope;
  if (raw === undefined || raw === null || raw === '') return 'local';
  return typeof raw === 'string' && LOGOUT_SCOPES.includes(raw) ? raw : null;
}
function isRemoteLogoutScope(req) {
  const scope = logoutScope(req);
  return scope === 'others' || scope === 'global';
}
/** Run `mw` only for /logout scope others|global (they need verifyToken + step-up). */
function whenRemoteLogout(mw) {
  return (req, res, next) => (isRemoteLogoutScope(req) ? mw(req, res, next) : next());
}

// ============ RATE LIMITERS ============

const DAY_MS = 24 * 60 * 60 * 1000;
const requestEmail = (req) => String(req.body?.email || '').trim().toLowerCase();

// Sign-in counts only failed attempts (a wrong email or password), in three layers, the way
// identity services do (OWASP's authentication guidance, NIST SP 800-63B §5.2.2, Auth0's
// brute-force protection). Successful sign-ins never count, so people signing in on one
// shared network (a meetup's Wi-Fi, a café, a carrier's NAT) don't use up each other's tries:
// - one person on one network (email + IP): 10 failures in 15 minutes, cleared by signing in.
//   This is the limit someone who mistypes their password meets.
// - one account from anywhere (email): 20 failures in 15 minutes, so guesses spread across
//   many addresses stop too (OWASP ASVS 2.2.1 allows at most 100 an hour).
// - one network across accounts (IP, IPv6 by its /64): 50 failures in 15 minutes and 300 a
//   day, so one address can't work through many accounts.
// A password reset starts both email counts again on every network, so the owner can always
// get back in. An email counts whether or not an account has it, so the limits don't reveal
// which addresses have accounts. Counters are per process (MemoryStore).
const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;

// Each account's last password reset. It is part of the account's keys, so a reset leaves the
// earlier counts behind; it is kept for two windows, until counts made after it have expired too.
const SIGN_IN_RESET_KEPT_MS = 2 * SIGN_IN_WINDOW_MS;
const signInResets = new Map();
function signInResetMark(email) {
  const at = signInResets.get(email);
  return at && Date.now() - at < SIGN_IN_RESET_KEPT_MS ? at : 0;
}
function startSignInCountsAgain(rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!email) return;
  const now = Date.now();
  for (const [key, at] of signInResets) if (now - at >= SIGN_IN_RESET_KEPT_MS) signInResets.delete(key);
  signInResets.set(email, now);
}
const signInAccountKey = (req) => `${requestEmail(req)}|${signInResetMark(requestEmail(req))}`;
const signInPairKey = (req) => `${signInAccountKey(req)}|${clientIpKey(req)}`;

function signInFailureLimiter({ windowMs, max, keyGenerator, error }) {
  return rateLimit({
    windowMs,
    max,
    keyGenerator,
    // Only an attempt the handler marks as a rejected email or password stays counted.
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.locals.signInFailed !== true,
    message: { error },
  });
}

const ACCOUNT_SIGN_IN_LIMIT = 'Too many sign-in attempts. Please wait a few minutes and try again, or reset your password.';
const NETWORK_SIGN_IN_LIMIT = 'Too many failed sign-ins from this network. Please try again later.';
const signInNetworkLimiters = [
  signInFailureLimiter({ windowMs: DAY_MS, max: 300, keyGenerator: clientIpKey, error: NETWORK_SIGN_IN_LIMIT }),
  signInFailureLimiter({ windowMs: SIGN_IN_WINDOW_MS, max: 50, keyGenerator: clientIpKey, error: NETWORK_SIGN_IN_LIMIT }),
];
const signInAccountLimiter = signInFailureLimiter({ windowMs: SIGN_IN_WINDOW_MS, max: 20, keyGenerator: signInAccountKey, error: ACCOUNT_SIGN_IN_LIMIT });
const signInPairLimiter = signInFailureLimiter({ windowMs: SIGN_IN_WINDOW_MS, max: 10, keyGenerator: signInPairKey, error: ACCOUNT_SIGN_IN_LIMIT });

/** The password was right: this person's failures on this network stop counting. */
function forgetSignInFailures(req) {
  Promise.resolve()
    .then(() => signInPairLimiter.resetKey(signInPairKey(req)))
    .catch((err) => logger.warn('auth.sign_in_limit_reset_failed', { error: err.message }));
}

// Sign-ups, per network (IP, IPv6 by its /64). Every attempt counts, since a flood of fake
// accounts is made of successful sign-ups. 50 an hour lets a pilot meetup sign up together on
// one Wi-Fi; 200 a day caps account farming from one address.
const REGISTER_LIMIT = { error: 'Too many registration attempts. Please try again later.' };
const registerLimiters = [
  rateLimit({ windowMs: DAY_MS, max: 200, keyGenerator: clientIpKey, message: REGISTER_LIMIT }),
  rateLimit({ windowMs: 60 * 60 * 1000, max: 50, keyGenerator: clientIpKey, message: REGISTER_LIMIT }),
];

// Username fields check as the person types (the apps wait for a pause first).
const usernameAvailabilityLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: clientIpKey,
  message: { error: 'Too many username checks. Please wait a moment and try again.' },
});

// Password-reset and verification emails: 10 requests every 15 minutes per network (IP, IPv6
// by its /64), and 5 an hour per email address, counted whether or not an account has it (the
// reply is the same either way), so no one can flood another person's inbox from many networks.
function authEmailLimiters(error) {
  return {
    network: rateLimit({ windowMs: 15 * 60 * 1000, max: 10, keyGenerator: clientIpKey, message: { error } }),
    email: rateLimit({ windowMs: 60 * 60 * 1000, max: 5, keyGenerator: requestEmail, message: { error } }),
  };
}
const forgotPasswordLimiters = authEmailLimiters('Too many password reset requests. Please try again later.');
const resendVerificationLimiters = authEmailLimiters('Too many verification email requests. Please try again later.');

// The limiters below count per network (IP, IPv6 by its /64), like sign-in and sign-up: keyed by
// the bare address, one IPv6 client could step through its own /64 and never be counted twice.
const oauthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  keyGenerator: clientIpKey,
  message: { error: 'Too many OAuth requests. Please try again later.' },
});

const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30,
  keyGenerator: clientIpKey,
  message: { error: 'Too many token refresh requests. Please try again later.' },
});

const reauthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  keyGenerator: clientIpKey,
  message: 'Too many re-authentication attempts. Please try again later.',
});

// `reauthLimiter` alone is keyed by IP, so a distributed attacker holding a
// stolen access token could guess an account's password without limit. The
// step-up router already caps per account (`stepUpLimiter`); mirror that on the
// two password-verifying routes of this router. Runs after verifyToken, so
// req.user.id is set (falls back to the IP if it somehow is not).
const reauthAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  keyGenerator: (req) => req.user?.id || req.ip,
  message: 'Too many re-authentication attempts. Please try again later.',
});

const logoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  keyGenerator: clientIpKey,
  message: { error: 'Too many logout requests. Please try again later.' },
});

// /reset-password consumes a recovery credential and, since the persistent-login
// hooks landed, signs every device out and moves `sessions_valid_after` — i.e. a
// successful call is a full account lockout. It had no limiter of its own.
const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  keyGenerator: clientIpKey,
  message: { error: 'Too many password reset attempts. Please try again later.' },
});

// /verify-email checks a link's token, or a 6-digit code with its email, against Supabase Auth. It had no
// limiter of its own: a code could be guessed at the general write rate, and every wrong try spends
// Supabase's verify limit, which the whole app shares (one server address), so a handful of bad requests
// could hold up everyone's confirmations and returning sign-ins. Like sign-in, only refused tries count, so
// people confirming together on one network (a meetup's Wi-Fi) don't use up each other's:
// - one network (IP, IPv6 by its /64): 10 refused tries in 15 minutes;
// - one email address, for the code form only: 5 refused codes an hour, from any network. The link form
//   names no email, so the address's owner can always confirm with the link in their inbox.
const VERIFY_EMAIL_LIMIT = { error: 'Too many confirmation attempts. Please wait a few minutes and try again.' };
const verifyEmailAccepted = (_req, res) => res.locals.verifyEmailRefused !== true;
const verifyEmailNetworkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: clientIpKey,
  skipSuccessfulRequests: true,
  requestWasSuccessful: verifyEmailAccepted,
  message: VERIFY_EMAIL_LIMIT,
});
const verifyEmailCodeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  keyGenerator: requestEmail,
  skip: (req) => Boolean(req.body?.tokenHash) || !requestEmail(req),
  skipSuccessfulRequests: true,
  requestWasSuccessful: verifyEmailAccepted,
  message: VERIFY_EMAIL_LIMIT,
});

const mailClaimCode = require('../services/mailClaimCode');

// /mail-code checks the one-time code from a letter's or card's page. Only refused tries count, like /verify-email:
// 10 in 15 minutes per network (IP, IPv6 by its /64), a link that doesn't work included; then, only for a working link,
// 6 an hour per letter and 6 an hour per address the code went to. So nobody without the link can use up an address's
// tries. Supabase Auth's verify limit, shared by everyone on hosted, is spent only on codes that get this far.
const MAIL_CODE_TRIES_LIMIT = { error: 'Too many wrong codes. Try again later with a new code, or sign in another way.', code: 'CODE_TRIES' };
const mailCodeAccepted = (_req, res) => res.locals.mailCodeRefused !== true;
// Per letter and address, a refusal counts only when a code was checked (not a code that had already stopped).
const mailCodeCheckAccepted = (_req, res) => res.locals.mailCodeRefused !== true || res.locals.mailCodeUnchecked === true;
const mailCodeTriesLimiter = (windowMs, max, keyGenerator, requestWasSuccessful = mailCodeAccepted) => rateLimit({
  windowMs, max, keyGenerator, skipSuccessfulRequests: true, requestWasSuccessful, message: MAIL_CODE_TRIES_LIMIT,
});
const mailCodeNetworkLimiter = mailCodeTriesLimiter(15 * 60 * 1000, 10, clientIpKey);
const mailCodeLetterLimiters = [
  mailCodeTriesLimiter(60 * 60 * 1000, 6, (req) => `mail:${String(req.body?.mail_id || '').toLowerCase()}`, mailCodeCheckAccepted),
  mailCodeTriesLimiter(60 * 60 * 1000, 6, (_req, res) => `to:${res.locals.mailCodeAddress}`, mailCodeCheckAccepted),
];
// The letter behind the link and the address its code went to (res.locals.mailCodeAddress), before the per-letter and
// per-address limits. A link that doesn't work is refused here, counted only per network.
async function mailCodeLetter(req, res, next) {
  try {
    const found = await mailClaimCode.letterAndAddress({ mailId: req.body.mail_id, token: req.body.token, email: req.body.email });
    if (found.refusal) {
      res.locals.mailCodeRefused = true;
      return res.status(found.refusal.status).json({ error: found.refusal.error, code: found.refusal.code });
    }
    res.locals.mailCodeAddress = found.address;
    return next();
  } catch (err) {
    logger.error('Mail code letter read failed', { error: err.message });
    return res.status(500).json({ error: 'Couldn’t sign you in just now. Try again in a moment.' });
  }
}

// The code just accepted is what confirmed the address: Supabase Auth set email_confirmed_at in this same sign-in
// (both times on its own clock, milliseconds apart). An account confirmed earlier has them far apart.
function codeJustConfirmed(user) {
  const confirmedAt = Date.parse(user?.email_confirmed_at || '');
  const signedInAt = Date.parse(user?.last_sign_in_at || '');
  return Number.isFinite(confirmedAt) && Number.isFinite(signedInAt) && Math.abs(signedInAt - confirmedAt) < 10 * 1000;
}

const OAUTH_USER_SELECT = 'id, username, name, first_name, last_name, email, verified, role';
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 128;

function isUniqueConstraintError(error) {
  if (!error) return false;
  if (String(error.code) === '23505') return true;
  const message = String(error.message || '').toLowerCase();
  const details = String(error.details || '').toLowerCase();
  return message.includes('duplicate key') || message.includes('unique constraint') || details.includes('duplicate key');
}

function getUniqueConstraintField(error) {
  if (!error) return null;

  const details = String(error.details || '');
  const detailsMatch = details.match(/Key \(([^)]+)\)=/i);
  if (detailsMatch?.[1]) {
    return detailsMatch[1];
  }

  const message = String(error.message || '');
  const messageMatch = message.match(/"User_([^"]+?)_key"/i);
  if (messageMatch?.[1]) {
    return messageMatch[1];
  }

  return null;
}

function getRegistrationConflictResponse(error) {
  const field = getUniqueConstraintField(error);

  switch (field) {
    case 'username':
      return { status: 400, body: { error: 'Username already taken' } };
    case 'email':
      return { status: 400, body: { error: 'Email already registered' } };
    case 'phone_number':
      return { status: 400, body: { error: 'Phone number already in use' } };
    default:
      return { status: 409, body: { error: 'Account information already exists' } };
  }
}

// A generated handle says nothing about the person (utils/personalUsername.js). Handles are shown to neighbors (feed
// authors, the invoice recipient picker, a public profile link), and the first part of an email address is often a
// real name.

/**
 * Generate a username that is actually free. buildGeneratedUsername alone does
 * not retry on collision; the register path (which auto-generates when the
 * client omits a username) needs the availability check.
 */
async function generateAvailableUsername() {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = buildGeneratedUsername();
    // eslint-disable-next-line no-await-in-loop
    if (await isUsernameAvailable(candidate)) return candidate;
  }
  return buildGeneratedUsername(10);
}

async function getOAuthProfileById(userId) {
  const { data, error } = await supabaseAdmin
    .from('User')
    .select(OAUTH_USER_SELECT)
    .eq('id', userId)
    .single();

  if (error && error.code !== 'PGRST116') {
    logger.error('OAuth user lookup error', { userId, error: error.message });
  }
  return data || null;
}

// A friend's invite code sent with a Google or Apple sign-in (Create account carries the one from their link). Shaped
// like register's invite_code; anything else is ignored rather than failing the sign-in.
function oauthInviteCode(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{6,12}$/.test(value) ? value : null;
}

async function ensureOAuthUserProfile({ userId, email, meta, source, inviteCode = null }) {
  const existingUser = await getOAuthProfileById(userId);
  if (existingUser) {
    if (!existingUser.verified) {
      await supabaseAdmin
        .from('User')
        .update({ verified: true, updated_at: new Date().toISOString() })
        .eq('id', userId);
      return { ...existingUser, verified: true };
    }
    return existingUser;
  }

  // Apple only sends name on the FIRST sign-in; subsequent logins omit it.
  const rawFirst = (meta.given_name || meta.first_name || meta.name?.split(' ')[0] || '').trim();
  const rawLast = (meta.family_name || meta.last_name || meta.name?.split(' ').slice(1).join(' ') || '').trim();
  // No name from the provider: leave it empty, as an email sign-up does (the apps say "Pantopus user" until the
  // person adds one). Never show the first part of their email address as their name.
  const firstName = rawFirst || null;
  const lastName = rawLast;
  const fullName = [firstName, lastName].filter(Boolean).join(' ').trim() || null;
  const username = await generateAvailableUsername();

  const { data: newUser, error: insertError } = await supabaseAdmin
    .from('User')
    .insert({
      id: userId,
      email,
      username,
      first_name: firstName,
      last_name: lastName || null,
      name: fullName,
      account_type: 'individual',
      verified: true,
      role: 'user',
    })
    .select()
    .single();

  if (!insertError && newUser) {
    logger.info('OAuth user created', { source, userId, email, username });
    // This sign-in made the account, so a friend's link credits them as an email sign-up does; an existing
    // account signing in never does.
    if (inviteCode) await creditReferralJoin(userId, inviteCode);
    return newUser;
  }

  if (isUniqueConstraintError(insertError)) {
    // Concurrent OAuth requests can race on first sign-in. Re-read and continue.
    const concurrentUser = await getOAuthProfileById(userId);
    if (concurrentUser) {
      logger.info('OAuth user already created by concurrent request', { source, userId, email });
      return concurrentUser;
    }
  }

  logger.error('OAuth user profile creation error', {
    source,
    userId,
    email,
    error: insertError?.message || 'unknown insert error',
  });
  return null;
}

// ============ VALIDATION SCHEMAS ============

const registerSchema = Joi.object({
  redirectTo: Joi.string().max(2048).optional(),
  email: Joi.string().email().required(),
  password: Joi.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH).required(),
  phoneNumber: Joi.string().pattern(/^\+[1-9]\d{1,14}$/), // E.164 format
  // Nobody picks a username at sign-up: one is made up server-side when omitted (User.username is NOT NULL +
  // UNIQUE) and can be chosen later in Edit Profile. Every app asks for a first and last name (middle optional),
  // so neighbors see a person, never the made-up username.
  username: Joi.string().pattern(/^[a-zA-Z0-9_]+$/).min(3).max(30).optional(),
  firstName: Joi.string().trim().min(1).max(255).required(),
  middleName: Joi.string().trim().max(255).allow('', null),
  lastName: Joi.string().trim().min(1).max(255).required(),
  dateOfBirth: Joi.date().iso().max('now'), // optional
  address: Joi.string().min(5).max(255),
  city: Joi.string().min(2).max(100),
  state: Joi.string().min(2).max(50),
  zipcode: Joi.string().min(3).max(20),
  accountType: Joi.string().valid('individual', 'business').default('individual'),
  // Alphanumeric going forward; '-' and '_' stay accepted because codes minted
  // before the generator was fixed are base64url and are already in circulation.
  invite_code: Joi.string().pattern(/^[A-Za-z0-9_-]+$/).min(6).max(12).optional(),
  // Pre-account funnel continuity: the client-side anonymous id stamped on
  // T0 funnel events, echoed here so t0_* → t1 can be joined. Recorded in
  // FunnelEvent meta only — never stored on the User row.
  anon_id: Joi.string().pattern(/^[A-Za-z0-9_-]+$/).max(64).optional(),
});

// Persistent login: optional device descriptor (CONTRACT "Device descriptor").
// Kept permissive here — authDeviceService.normalizeDeviceDescriptor validates
// it and an unusable descriptor yields `device: null` in the response instead
// of failing the credential exchange (binding is optional until
// AUTH_DEVICE_BINDING=required).
const deviceDescriptorSchema = Joi.object().unknown(true).allow(null);

const loginSchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().required(),
  device: deviceDescriptorSchema.optional(),
});

const oauthNativeSchema = Joi.object({
  provider: Joi.string().valid('apple', 'google').required(),
  idToken: Joi.string().min(10).max(8192).required(),
  nonce: Joi.string().max(512).allow('', null).optional(),
  accessToken: Joi.string().max(8192).allow('', null).optional(),
  device: deviceDescriptorSchema.optional(),
  // Apple shares the person's name with the app only on the first
  // authorization, never in the identity token.
  givenName: Joi.string().trim().max(100).allow('', null).optional(),
  familyName: Joi.string().trim().max(100).allow('', null).optional(),
  // A friend's code from Create account; oauthInviteCode drops a malformed one instead of refusing the sign-in.
  invite_code: Joi.string().max(64).allow('', null).optional(),
});

const reauthenticateSchema = Joi.object({
  password: Joi.string().min(1).max(PASSWORD_MAX_LENGTH).required(),
});

const updatePasswordSchema = Joi.object({
  currentPassword: Joi.string().min(1).max(PASSWORD_MAX_LENGTH).optional().allow('', null),
  newPassword: Joi.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH).required(),
});

const forgotPasswordSchema = Joi.object({
  redirectTo: Joi.string().max(2048).optional(),
  email: Joi.string().email().required(),
});

const resetPasswordSchema = Joi.object({
  token: Joi.string().required(),
  newPassword: Joi.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH).required(),
  email: Joi.string().email().optional(),
});

const resendVerificationSchema = Joi.object({
  redirectTo: Joi.string().max(2048).optional(),
  email: Joi.string().email().required(),
});

const mailCodeSchema = Joi.object({
  mail_id: Joi.string().guid().required(),
  token: Joi.string().max(256).required(),
  code: Joi.string().trim().pattern(/^\d{6,10}$/).required()
    .messages({ 'string.pattern.base': 'Enter the code from the email.', 'any.required': 'Enter the code from the email.' }),
  // A card by link went to no address: the one the person typed when they asked for the code.
  email: Joi.string().trim().email().max(320).allow('', null),
  device: deviceDescriptorSchema.optional(),
});

const verifyEmailSchema = Joi.object({
  tokenHash: Joi.string().max(512).optional(),
  token: Joi.string().max(64).optional(),
  email: Joi.string().email().max(320).optional(),
  type: Joi.string().valid('signup', 'email', 'magiclink').default('signup'),
}).or('tokenHash', 'token');

// Optional: loose URL validation (allows empty string / null for clearing)
const urlOrEmpty = Joi.string()
  .uri({ scheme: ['http', 'https'] })
  .allow('', null);

const updateProfileSchema = Joi.object({
  // Checked in the handler (checkPersonalUsername) so the answer can say why a username can't be used.
  username: Joi.string().max(64),
  firstName: Joi.string().min(1).max(255),
  middleName: Joi.string().min(1).max(255).allow('', null),
  lastName: Joi.string().min(1).max(255),

  // E.164 only, as you currently enforce
  phoneNumber: Joi.string().pattern(/^\+[1-9]\d{1,14}$/),

  address: Joi.string().min(5).max(255),
  city: Joi.string().min(2).max(100),
  state: Joi.string().min(2).max(50),
  zipcode: Joi.string().min(3).max(20),

  // NEW: already exists in DB screenshot
  bio: Joi.string().max(2000).allow('', null),
  tagline: Joi.string().max(255).allow('', null),
  dateOfBirth: Joi.date().iso().allow(null, ''),

  // "Get to know <name>" prompts, checked in the handler (utils/profilePrompts.js) so the answer can say why.
  profile_prompts: Joi.any(),

  // NEW: store these into social_links jsonb
  website: urlOrEmpty,
  linkedin: urlOrEmpty,
  twitter: urlOrEmpty,
  instagram: urlOrEmpty,
  facebook: urlOrEmpty,

  // Profile visibility (stealth mode)
  profileVisibility: Joi.string().valid('public', 'registered', 'private'),
  profile_visibility: Joi.string().valid('public', 'registered', 'private'),

  // Settings aliases used by web/mobile settings screens.
  showEmail: Joi.boolean(),
  show_email: Joi.boolean(),
  showPhone: Joi.boolean(),
  show_phone: Joi.boolean(),
  emailNotifications: Joi.boolean(),
  email_notifications: Joi.boolean(),
  pushNotifications: Joi.boolean(),
  push_notifications: Joi.boolean(),
}).min(1);

function getAuthProviders(authUser) {
  const providers = new Set();

  const primaryProvider = authUser?.app_metadata?.provider;
  if (typeof primaryProvider === 'string' && primaryProvider) {
    providers.add(primaryProvider);
  }

  const appProviders = authUser?.app_metadata?.providers;
  if (Array.isArray(appProviders)) {
    appProviders.forEach((provider) => {
      if (typeof provider === 'string' && provider) {
        providers.add(provider);
      }
    });
  }

  const identities = authUser?.identities;
  if (Array.isArray(identities)) {
    identities.forEach((identity) => {
      if (typeof identity?.provider === 'string' && identity.provider) {
        providers.add(identity.provider);
      }
    });
  }

  return Array.from(providers);
}

function hasPasswordProvider(authUser) {
  return getAuthProviders(authUser).includes('email');
}

function normalizeHttpOrigin(rawValue) {
  try {
    const parsed = new URL(String(rawValue || ''));
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

function isLoopbackHost(hostname) {
  const normalized = String(hostname || '').toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '[::1]' || normalized === '::1';
}

function isLoopbackOrigin(origin) {
  try {
    return isLoopbackHost(new URL(origin).hostname);
  } catch {
    return false;
  }
}

function isTrustedPantopusOrigin(origin) {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:') return false;
    const hostname = String(parsed.hostname || '').toLowerCase();
    return hostname === 'pantopus.com' || hostname.endsWith('.pantopus.com');
  } catch {
    return false;
  }
}

function getAuthRedirectBaseUrl(req) {
  const configuredBase =
    process.env.AUTH_REDIRECT_URL ||
    process.env.APP_URL ||
    '';
  const configuredOrigin = normalizeHttpOrigin(configuredBase);
  const requestOrigin = normalizeHttpOrigin(req?.get?.('origin'));

  if (configuredOrigin && !isLoopbackOrigin(configuredOrigin)) {
    return configuredOrigin;
  }

  if (requestOrigin && isTrustedPantopusOrigin(requestOrigin)) {
    logger.warn('Using request origin for auth redirect base URL', {
      configuredBase: configuredOrigin || configuredBase || null,
      requestOrigin,
    });
    return requestOrigin;
  }

  if (requestOrigin && !isLoopbackOrigin(requestOrigin)) {
    logger.warn('Ignoring untrusted public request origin for auth redirect base URL', {
      configuredBase: configuredOrigin || configuredBase || null,
      requestOrigin,
    });
  }

  if (configuredOrigin) {
    if (process.env.NODE_ENV === 'production' && isLoopbackOrigin(configuredOrigin)) {
      logger.error('Auth redirect base URL is loopback in production', {
        configuredBase: configuredOrigin,
      });
    }
    return configuredOrigin;
  }

  if (requestOrigin && isLoopbackOrigin(requestOrigin)) {
    return requestOrigin;
  }

  if (process.env.NODE_ENV === 'production') {
    logger.error('Auth redirect base URL missing in production; falling back to localhost');
  }

  return 'http://localhost:3000';
}

// A web build running on this computer (localhost) signs in through a development server or hosted staging
// (APP_ENV=staging, which runs with NODE_ENV=production), never through production.
function loopbackOAuthOriginsAllowed() {
  return process.env.NODE_ENV !== 'production' || process.env.APP_ENV === 'staging';
}

function getOAuthRedirectBaseUrl(req) {
  const configuredBase = getAuthRedirectBaseUrl(req);
  const configuredOrigin = normalizeHttpOrigin(configuredBase);
  const requestOrigin = normalizeHttpOrigin(req?.get?.('origin'));

  if (!requestOrigin) {
    return configuredBase;
  }

  try {
    const requested = new URL(requestOrigin);
    if (isLoopbackHost(requested.hostname) && loopbackOAuthOriginsAllowed()) {
      return requestOrigin;
    }
    if (configuredOrigin) {
      const configured = new URL(configuredOrigin);
      if (requested.hostname === configured.hostname) {
        return requestOrigin;
      }
    }
  } catch {
    // Fallback below.
  }

  logger.warn('Ignoring untrusted OAuth request origin; using configured redirect base', {
    requestOrigin,
    configuredBase,
  });
  return configuredBase;
}

const REGISTRATION_AUTH_RETRY_ATTEMPTS = Number(
  process.env.AUTH_SIGNUP_RETRY_ATTEMPTS || 2
);
const REGISTRATION_AUTH_RETRY_DELAY_MS = Number(
  process.env.AUTH_SIGNUP_RETRY_DELAY_MS || 400
);
// How long a sign-up that lost the address to an identical one at the same moment waits for that one's User row.
const REGISTRATION_REPEAT_SETTLE_MS = 500;

const wait = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const isTransientFetchError = (err) => {
  if (!err) return false;

  const message = String(err.message || '').toLowerCase();
  const causeMessage = String(err.cause?.message || '').toLowerCase();
  const code = String(err.code || '').toLowerCase();
  const name = String(err.name || '').toLowerCase();

  return (
    message.includes('fetch failed') ||
    message.includes('network') ||
    message.includes('socket hang up') ||
    causeMessage.includes('fetch failed') ||
    causeMessage.includes('network') ||
    causeMessage.includes('socket hang up') ||
    code.includes('econnreset') ||
    code.includes('enotfound') ||
    code.includes('etimedout') ||
    name.includes('fetch')
  );
};

/**
 * Build a verify-email URL that points at our own frontend page, carrying
 * the hashed OTP token (from supabaseAdmin.auth.admin.generateLink). Clicking
 * this lands the user on /verify-email, which calls POST /api/users/verify-email,
 * which calls supabase.auth.verifyOtp. This keeps verification off Supabase's
 * shared mail sender so we can brand the email and improve deliverability.
 */
function buildVerifyEmailUrl(req, hashedToken, email, type = 'signup') {
  const base = getAuthRedirectBaseUrl(req);
  const params = new URLSearchParams({
    token_hash: hashedToken,
    type,
  });
  if (email) params.set('email', email);
  params.set('redirectTo', safeRedirectPath(req.body?.redirectTo));
  return `${base}/verify-email?${params.toString()}`;
}

/**
 * Build a password-reset URL for our own frontend. Supabase still mints and
 * verifies the recovery token_hash, but users never see a Supabase action_link.
 */
function buildPasswordResetUrl(req, hashedToken, email) {
  const base = getAuthRedirectBaseUrl(req);
  const params = new URLSearchParams({
    token_hash: hashedToken,
    type: 'recovery',
  });
  if (email) params.set('email', email);
  params.set('redirectTo', safeRedirectPath(req.body?.redirectTo));
  return `${base}/reset-password?${params.toString()}`;
}

/**
 * Create a new auth user via the admin generateLink flow, which returns a
 * verification link without triggering Supabase's own email sender. The caller
 * sends the email via our SMTP using the returned `hashedToken`.
 *
 * Normalizes the response to { data: { user, session, hashedToken, actionLink }, error }
 * so the caller can still read data.user.id, data.user.email_confirmed_at, etc.
 */
const signUpWithRetry = async (payload) => {
  const { email, password, options = {} } = payload;
  const generatePayload = {
    type: 'signup',
    email,
    password,
    options: {
      data: options.data,
      redirectTo: options.emailRedirectTo,
    },
  };

  let lastThrown;

  for (let attempt = 1; attempt <= REGISTRATION_AUTH_RETRY_ATTEMPTS; attempt++) {
    try {
      const result = await supabaseAdmin.auth.admin.generateLink(generatePayload);

      if (
        result?.error &&
        isTransientFetchError(result.error) &&
        attempt < REGISTRATION_AUTH_RETRY_ATTEMPTS
      ) {
        logger.warn('Auth signup transient error, retrying', {
          attempt,
          maxAttempts: REGISTRATION_AUTH_RETRY_ATTEMPTS,
          error: result.error.message,
        });
        await wait(REGISTRATION_AUTH_RETRY_DELAY_MS * attempt);
        continue;
      }

      if (result?.error) {
        return { data: null, error: result.error };
      }

      return {
        data: {
          user: result.data?.user || null,
          session: null,
          hashedToken: result.data?.properties?.hashed_token || null,
          actionLink: result.data?.properties?.action_link || null,
        },
        error: null,
      };
    } catch (err) {
      lastThrown = err;
      if (!isTransientFetchError(err) || attempt >= REGISTRATION_AUTH_RETRY_ATTEMPTS) {
        throw err;
      }

      logger.warn('Auth signup threw transient error, retrying', {
        attempt,
        maxAttempts: REGISTRATION_AUTH_RETRY_ATTEMPTS,
        error: err.message,
      });
      await wait(REGISTRATION_AUTH_RETRY_DELAY_MS * attempt);
    }
  }

  throw lastThrown || new Error('Auth signup failed');
};

// ============ HELPER FUNCTIONS ============

/**
 * Calculate age from date of birth
 */
const calculateAge = (dob) => {
  const birthDate = new Date(dob);
  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  const monthDiff = today.getMonth() - birthDate.getMonth();
  if (
    monthDiff < 0 ||
    (monthDiff === 0 && today.getDate() < birthDate.getDate())
  ) {
    age--;
  }
  return age;
};

/**
 * Normalize full name spacing
 */
const buildFullName = (firstName, middleName, lastName) => {
  return `${firstName} ${middleName || ''} ${lastName}`
    .replace(/\s+/g, ' ')
    .trim();
};

/**
 * The three availability checks below read User through supabaseAdmin: a uniqueness check has to see
 * every account, and the shared anon client (no user identity) sees no User rows under row-level
 * security, so the checks always answered "available" and a taken username or phone only failed later
 * at the unique constraint. They return a boolean only.
 */
/**
 * Check if username is available
 */
const isUsernameAvailable = async (username, excludeUserId = null) => {
  const { data, error } = await supabaseAdmin
    .from('User')
    .select('id')
    .eq('username', username)
    .limit(1);

  if (error) throw error;

  if (!data || data.length === 0) return true;
  if (excludeUserId && data[0].id === excludeUserId) return true;

  return false;
};

/**
 * Check if phone number is available
 */
const isPhoneAvailable = async (phoneNumber, excludeUserId = null) => {
  if (!phoneNumber) return true; // allow empty/undefined phone
  const { data, error } = await supabaseAdmin
    .from('User')
    .select('id')
    .eq('phone_number', phoneNumber)
    .limit(1);

  if (error) throw error;

  if (!data || data.length === 0) return true;
  if (excludeUserId && data[0].id === excludeUserId) return true;

  return false;
};

/**
 * Check if email is available
 */
const isEmailAvailable = async (email, excludeUserId = null) => {
  const { data, error } = await supabaseAdmin
    .from('User')
    .select('id')
    .eq('email', email)
    .limit(1);

  if (error) throw error;

  if (!data || data.length === 0) return true;
  if (excludeUserId && data[0].id === excludeUserId) return true;

  return false;
};

/**
 * Can this person take a chosen (normalized) username? Case-insensitive, because people type profile links: another
 * account's "JaneDoe" makes "janedoe" taken. A Local Profile handle answers the same profile links (the legacy
 * route lookup falls back to it), so another person's handle counts as taken too.
 */
const isPersonalUsernameFree = async (normalized, userId) => {
  const likeExact = normalized.replace(/[\\%_]/g, (match) => `\\${match}`);
  const [users, handles] = await Promise.all([
    supabaseAdmin.from('User').select('id').ilike('username', likeExact).limit(5),
    supabaseAdmin.from('LocalProfile').select('user_id').eq('handle_normalized', normalized).limit(5),
  ]);
  if (users.error) throw users.error;
  if (handles.error) throw handles.error;
  return [
    ...(users.data || []).map((row) => row.id),
    ...(handles.data || []).map((row) => row.user_id),
  ].every((id) => id === userId);
};

/**
 * Whether the signed-in person can change their username to `raw`. Their own current username (any letter case)
 * reads as 'current'; otherwise 'invalid' or 'reserved' (personalUsernameProblem), or 'taken'.
 * Returns { username, available, reason? } with `username` normalized.
 */
const checkPersonalUsername = async (raw, userId, currentUsername) => {
  const username = normalizePersonalUsername(raw);
  if (currentUsername && username === String(currentUsername).toLowerCase()) {
    return { username, available: true, reason: 'current' };
  }
  const problem = personalUsernameProblem(username);
  if (problem) return { username, available: false, reason: problem };
  return (await isPersonalUsernameFree(username, userId))
    ? { username, available: true }
    : { username, available: false, reason: 'taken' };
};

const USERNAME_REASON_MESSAGES = {
  invalid: 'Use 3 to 30 lowercase letters, numbers or underscores.',
  reserved: "That username isn't available. Try another.",
  taken: 'That username is taken. Try another.',
};

/**
 * The same person's sign-up arriving again (a phone's silent re-send, or a retry after a lost reply): the address
 * belongs to an account whose email isn't confirmed yet, and this request holds its password. GoTrue checks the
 * password before it refuses an unconfirmed address, and opens no session for one. Returns the account's User row.
 * A wrong password counts against the address as a failed sign-in does (`res`, signInAccountLimiter on /register).
 */
const findRepeatSignup = async (email, password, res = null) => {
  const { data: row } = await supabaseAdmin
    .from('User')
    .select('id, username, name, first_name, middle_name, last_name, account_type, created_at')
    .eq('email', email)
    .limit(1)
    .maybeSingle();
  if (!row) return null;
  const { data: auth } = await supabaseAdmin.auth.admin.getUserById(row.id);
  if (!auth?.user || auth.user.email_confirmed_at) return null;
  const { data, error } = await createAuthClient().auth.signInWithPassword({ email, password });
  if (data?.session) {
    // Confirmed in the meantime: not a sign-up any more. Close the session this check opened.
    await revokeSessionByAccessToken(data.session.access_token, { source: 'register_repeat_check', userId: row.id });
    return null;
  }
  // Supabase too busy to check the password: it is neither a repeat nor someone else's address yet.
  if (authSessionService.isAuthServiceBusy(error)) {
    throw Object.assign(new Error(`Repeat sign-up check refused: ${error.message}`), { authBusy: true });
  }
  if (/email not confirmed/i.test(error?.message || '')) return row;
  if (error && res?.locals) res.locals.signInFailed = true;
  return null;
};

/** Sends the sign-up verification email for a generateLink token; true when it went out. */
const sendSignupVerification = async (req, email, hashedToken, userId) => {
  if (!hashedToken) {
    logger.error('No hashedToken from signup — verification email not sent', { userId });
    return false;
  }
  try {
    const verifyLink = buildVerifyEmailUrl(req, hashedToken, email, 'signup');
    const sendResult = await emailService.sendVerificationEmail({
      toEmail: email,
      verifyLink,
      isResend: false,
    });
    if (!sendResult?.success) {
      logger.error('Verification email send failed', { userId, error: sendResult?.error });
    }
    return sendResult?.success === true;
  } catch (mailErr) {
    logger.error('Verification email send threw', { userId, error: mailErr.message });
    return false;
  }
};

/**
 * Emails a new confirmation link to an account that waits to be confirmed; true when it went out. A magiclink token: it
 * needs no password, and confirms the address when it is opened.
 */
const sendNewConfirmation = async (req, email, userId) => {
  const { data: linkData, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
    type: 'magiclink',
    email,
    options: { redirectTo: `${getAuthRedirectBaseUrl(req)}/verify-email` },
  });
  if (linkError) {
    // Most common causes: no such user, or user already confirmed.
    logger.warn('New verification link: generateLink failed', { userId, error: linkError.message });
    return false;
  }
  const hashedToken = linkData?.properties?.hashed_token;
  if (!hashedToken) {
    logger.error('New verification link: generateLink returned no hashed_token', { userId });
    return false;
  }
  const sendResult = await emailService.sendVerificationEmail({
    toEmail: email,
    verifyLink: buildVerifyEmailUrl(req, hashedToken, email, 'magiclink'),
    isResend: true,
    linkExpiresIn: '1 hour',
  });
  if (sendResult?.success) logger.info('Verification email resent via app SMTP', { userId });
  else logger.error('New verification link: email send failed', { userId, error: sendResult?.error });
  return sendResult?.success === true;
};

const VERIFICATION_EMAIL_UNAVAILABLE_REPLY = {
  code: 'VERIFICATION_EMAIL_UNAVAILABLE',
  accountCreated: true,
  requiresEmailVerification: true,
  error: 'Your account was created, but the verification email could not be sent. Request a new link from the sign-in screen.',
};

/** The 201 answer to a sign-up: the account as stored, and the optional profile fields as the request sent them. */
const registrationReply = (body, account) => ({
  message: 'Registration successful. Please verify your email before signing in.',
  requiresEmailVerification: true,
  user: {
    id: account.id,
    email: body.email,
    username: account.username,
    name: account.name || null,
    firstName: account.first_name || null,
    middleName: account.middle_name || null,
    lastName: account.last_name || null,
    phoneNumber: body.phoneNumber,
    address: body.address,
    city: body.city,
    state: body.state,
    zipcode: body.zipcode,
    accountType: account.account_type || 'individual',
    role: 'user',
    verified: false,
    createdAt: account.created_at,
  },
});

// ============ ROUTES ============

/**
 * POST /api/users/register
 * Register a new user and deliver an email-verification link.
 */
router.post(
  '/register',
  registerLimiters,
  validate(registerSchema),
  // A repeat sign-up checks the address's password (findRepeatSignup): its wrong passwords share sign-in's
  // per-account limit, and an address over that limit gets sign-in's answer here too.
  signInAccountLimiter,
  async (req, res) => {
    const {
      email,
      password,
      phoneNumber,
      username,
      firstName,
      middleName,
      lastName,
      dateOfBirth,
      address,
      city,
      state,
      zipcode,
      accountType,
      invite_code,
      anon_id,
    } = req.body;

    logger.info('Registration attempt', { email, username });

    try {
      if (!(await emailService.checkDeliveryAvailability()).available) {
        return res.status(503).json({
          code: 'EMAIL_UNAVAILABLE',
          error: 'Email delivery is temporarily unavailable. Please try again later.',
        });
      }
      // ============ VALIDATION ============

      // If dateOfBirth is provided, enforce 18+
      if (dateOfBirth) {
        const age = calculateAge(dateOfBirth);
        if (Number.isFinite(age) && age < 18) {
          logger.warn('Registration rejected - under 18', { email, age });
          return res.status(400).json({
            error: 'You must be at least 18 years old to register',
          });
        }
        // If invalid date passed, reject
        if (!Number.isFinite(age)) {
          logger.warn('Registration rejected - invalid dateOfBirth', { email, dateOfBirth });
          return res.status(400).json({ error: 'Invalid date of birth' });
        }
      }

      // The address first: a repeat of this person's own sign-up gets the first answer again, before its username or
      // phone number (its own) could be reported as taken. Anyone else still hears that the address is registered.
      logger.info('Checking email availability', { email });
      const emailAvailable = await isEmailAvailable(email);
      if (!emailAvailable) {
        const repeat = await findRepeatSignup(email, password, res);
        if (repeat) {
          // The page they land on says a link was sent. A retry within moments has the first one; anybody later gets a
          // new one, since the first may have run out.
          if (!(await authLinkSentRecently(email, { signUp: true })) && !(await sendNewConfirmation(req, email, repeat.id))) {
            return res.status(503).json(VERIFICATION_EMAIL_UNAVAILABLE_REPLY);
          }
          logger.info('Registration repeated - answering as the first', { userId: repeat.id });
          return res.status(201).json(registrationReply(req.body, repeat));
        }
        logger.warn('Registration rejected - email in use', { email });
        return res.status(400).json({ error: 'Email already registered' });
      }

      // Resolve the username. Native clients send one explicitly; the web
      // wedge signup (email+password only) omits it and gets a generated
      // handle — usernames belong to the creator layer, not to signup.
      let finalUsername = username;
      if (finalUsername) {
        logger.info('Checking username availability', { username: finalUsername });
        const usernameAvailable = await isUsernameAvailable(finalUsername);
        if (!usernameAvailable) {
          logger.warn('Registration rejected - username taken', { username: finalUsername });
          return res.status(400).json({ error: 'Username already taken' });
        }
      } else {
        finalUsername = await generateAvailableUsername();
        logger.info('Auto-generated username for slim signup', { username: finalUsername });
      }

      // Check phone number availability
      logger.info('Checking phone availability');
      const phoneAvailable = await isPhoneAvailable(phoneNumber);
      if (!phoneAvailable) {
        logger.warn('Registration rejected - phone in use');
        return res.status(400).json({ error: 'Phone number already in use' });
      }

      // ============ CREATE AUTH USER ============

      logger.info('Creating auth user with email verification', { email });

      const { data: authData, error: authError } = await signUpWithRetry({
        email,
        password,
        options: {
          emailRedirectTo: `${getAuthRedirectBaseUrl(req)}/verify-email`,
          data: {
            username: finalUsername,
            firstName,
            middleName,
            lastName,
          },
        },
      });

      if (authError) {
        logger.error('Auth signup error', {
          error: authError.message,
          errorCode: authError.code,
          email,
        });

        // An identical sign-up that started at the same moment can win the address; GoTrue then refuses this one
        // ("Database error saving new user"), and the winner's User row follows within moments.
        if (authError.message?.includes('already registered') || authError.code === 'unexpected_failure') {
          await wait(REGISTRATION_REPEAT_SETTLE_MS);
          const repeat = await findRepeatSignup(email, password, res);
          if (repeat) {
            logger.info('Registration repeated at the same moment - answering as the first', { userId: repeat.id });
            return res.status(201).json(registrationReply(req.body, repeat));
          }
        }

        if (authError.message?.includes('already registered')) {
          return res.status(400).json({ error: 'Email already registered' });
        }

        if (
          isTransientFetchError(authError) ||
          authError.code === 'unexpected_failure'
        ) {
          return res.status(503).json({
            error: 'Authentication service temporarily unavailable. Please try again.',
            details: process.env.NODE_ENV === 'development' ? authError : undefined,
          });
        }

        return res.status(400).json({
          error: authError.message,
          details: process.env.NODE_ENV === 'development' ? authError : undefined,
        });
      }

      if (!authData || !authData.user || !authData.user.id) {
        logger.error('Invalid auth response structure', {
          email,
          authDataKeys: authData ? Object.keys(authData) : null,
          userKeys: authData?.user ? Object.keys(authData.user) : null,
        });
        return res.status(500).json({
          error: 'Failed to create account - invalid response from auth service',
        });
      }

      const userId = authData.user.id;
      // An address sent a letter's one-time code it never used (services/mailClaimCode) already has an Auth user that
      // isn't confirmed, made with that code; generateLink hands it back without this password. GoTrue's own times say
      // so (it was made before this sign-up's link): set the password. The User insert below still proves no account
      // owns the address.
      const madeAt = Date.parse(authData.user.created_at || '');
      const linkAt = Date.parse(authData.user.confirmation_sent_at || '');
      const madeEarlier = Number.isFinite(madeAt) && Number.isFinite(linkAt) && linkAt - madeAt > 5000;
      const normalizedFirst = firstName ? String(firstName).trim() : '';
      const normalizedMiddle = middleName ? String(middleName).trim() : '';
      const normalizedLast = lastName ? String(lastName).trim() : '';
      const fullName = buildFullName(normalizedFirst, normalizedMiddle, normalizedLast);

      logger.info('Auth user created successfully', {
        userId,
        email,
        emailConfirmed: authData.user.email_confirmed_at ? 'yes' : 'no',
      });

      // ============ CREATE DATABASE PROFILE ============

      logger.info('Creating user profile in database', { userId, email });

      const { data: userData, error: dbError } = await supabaseAdmin
        .from('User')
        .insert({
          id: userId,
          email: email,
          username: finalUsername,
          first_name: normalizedFirst || null,
          middle_name: normalizedMiddle || null, // ✅ FIX
          last_name: normalizedLast || null,
          name: fullName || null,
          phone_number: phoneNumber,
          date_of_birth: dateOfBirth,
          address: address,
          city: city,
          state: state,
          zipcode: zipcode,
          account_type: accountType || 'individual',
          verified: false,
          role: 'user',
        })
        .select()
        .single();

      if (dbError) {
        logger.error('Database insert error', {
          error: dbError.message,
          errorCode: dbError.code,
          details: dbError.details,
          hint: dbError.hint,
          userId,
          email,
        });

        // generateLink hands back the existing auth user when the address already has an unconfirmed one: an
        // identical sign-up created it moments ago, and that sign-up's User row owns it, so never delete it. This
        // request's generateLink replaced that sign-up's verification link, so this request sends the email.
        const { data: owner, error: ownerError } = await supabaseAdmin.from('User').select('id').eq('id', userId).maybeSingle();
        if (ownerError) {
          // Unknown owner: keep the auth user. If no User row has it, signing up again uses it.
          logger.warn('Registration rollback skipped: owner check failed', { userId, errorCode: ownerError.code || null });
          return res.status(503).json({
            code: 'REGISTRATION_UNAVAILABLE',
            error: 'Sign-up is temporarily unavailable. Please try again.',
          });
        }
        if (owner) {
          const repeat = await findRepeatSignup(email, password, res);
          if (!repeat) return res.status(400).json({ error: 'Email already registered' });
          if (!(await sendSignupVerification(req, email, authData.hashedToken, userId))) {
            return res.status(503).json(VERIFICATION_EMAIL_UNAVAILABLE_REPLY);
          }
          logger.info('Registration repeated at the same moment - answering as the first', { userId });
          return res.status(201).json(registrationReply(req.body, repeat));
        }

        // Rollback: delete auth user if database insert fails. An Auth user a letter's one-time code made before this
        // sign-up (madeEarlier) stays: deleting it would stop that pending code working.
        if (madeEarlier) {
          logger.info('Rollback kept an Auth user a pending code made', { userId });
        } else {
          logger.info('Rolling back - deleting auth user', { userId });
          try {
            await supabaseAdmin.auth.admin.deleteUser(userId);
            logger.info('Auth user deleted successfully in rollback', { userId });
          } catch (rollbackErr) {
            logger.error('Failed to rollback auth user', {
              error: rollbackErr.message,
              userId,
            });
          }
        }

        if (isUniqueConstraintError(dbError)) {
          const conflictResponse = getRegistrationConflictResponse(dbError);
          return res.status(conflictResponse.status).json(conflictResponse.body);
        }

        return res.status(500).json({
          error: 'Failed to create user profile. Please try again.',
          details:
            process.env.NODE_ENV === 'development'
              ? {
                  message: dbError.message,
                  hint: dbError.hint,
                  code: dbError.code,
                }
              : undefined,
        });
      }

      if (madeEarlier && !authData.user.email_confirmed_at) {
        // Setting the password clears the confirmation link generateLink just made, so mint the link again after it.
        const { error: passwordError } = await supabaseAdmin.auth.admin.updateUserById(userId, { password });
        const relink = passwordError ? null : await signUpWithRetry({ email, password, options: {
          emailRedirectTo: `${getAuthRedirectBaseUrl(req)}/verify-email`,
          data: { username: finalUsername, firstName, middleName, lastName },
        } }).catch(() => null);
        if (passwordError || !relink?.data?.hashedToken) {
          logger.error('Registration: setting the password on an earlier Auth user failed', { userId, error: passwordError?.message || relink?.error?.message || 'no link' });
          await supabaseAdmin.from('User').delete().eq('id', userId);
          return res.status(503).json({ code: 'REGISTRATION_UNAVAILABLE', error: 'Sign-up is temporarily unavailable. Please try again.' });
        }
        authData.hashedToken = relink.data.hashedToken;
        logger.info('Registration: password set on an Auth user an unused code made', { userId });
      }

      logger.info('User registered successfully', {
        userId,
        email,
        username: finalUsername,
        verified: userData.verified,
      });

      // Funnel: T1 reached. Fire-and-forget — never blocks registration.
      recordFunnelEvent('t1_account_created', {
        userId,
        anonId: anon_id || null,
        meta: { provided_username: Boolean(username), account_type: accountType || 'individual' },
      });

      // ============ REFERRAL CONVERSION ============
      // Non-critical: creditReferralJoin logs its own failures and never blocks registration.
      if (invite_code) await creditReferralJoin(userId, invite_code);

      // ============ SEND VERIFICATION EMAIL ============
      // Sent through our own SMTP (admin.generateLink already returned
      // the hashed token when the auth user was created).
      if (!(await sendSignupVerification(req, email, authData.hashedToken, userId))) {
        // Preserve the account: delivery can fail after SMTP accepts a message.
        // A resend can recover without creating or deleting another identity.
        return res.status(503).json(VERIFICATION_EMAIL_UNAVAILABLE_REPLY);
      }

      res.status(201).json({
        message: 'Registration successful. Please verify your email before signing in.',
        requiresEmailVerification: true,
        user: {
          id: userId,
          email,
          username: finalUsername,
          name: fullName || null,
          firstName: normalizedFirst || null,
          middleName: normalizedMiddle || null,
          lastName: normalizedLast || null,
          phoneNumber,
          address,
          city,
          state,
          zipcode,
          accountType: accountType || 'individual',
          role: 'user',
          verified: false,
          createdAt: userData.created_at,
        },
      });
    } catch (err) {
      const transient = isTransientFetchError(err) || err.authBusy === true;

      logger.error('Registration error (uncaught)', {
        error: err.message,
        errorCode: err.code,
        cause: err.cause?.message,
        stack: err.stack,
        email,
      });

      res.status(transient ? 503 : 500).json({
        error: transient
          ? 'Authentication service temporarily unavailable. Please try again.'
          : 'Registration failed. Please try again.',
        details:
          process.env.NODE_ENV === 'development'
            ? {
                message: err.message,
                code: err.code,
                cause: err.cause?.message,
                stack: err.stack,
              }
            : undefined,
      });
    }
  }
);

/**
 * POST /api/users/login
 * Login user
 */
router.post('/login', signInNetworkLimiters, validate(loginSchema), signInAccountLimiter, signInPairLimiter, authRouteDpop(), async (req, res) => {
  const { email, password } = req.body;

  logger.info('Login attempt', { email });

  try {
    const authClient = createAuthClient();
    const { data: authData, error: authError } = await authClient.auth.signInWithPassword({
      email,
      password,
    });

    if (authError) {
      // Supabase Auth's own per-IP limit (every sign-in reaches it from this server's address)
      // or an outage is not the person's mistake: don't call it a wrong password or count it.
      if (authSessionService.isAuthServiceBusy(authError)) {
        logger.error('Login failed - Supabase Auth refused or unreachable', {
          email,
          status: authError.status,
          errorCode: authError.code,
          error: authError.message,
        });
        return res.status(503).json({
          error: 'Sign-in is busy right now. Please try again in a minute.',
        });
      }
      // GoTrue refuses unconfirmed accounts before we can inspect
      // email_confirmed_at below; surface the same verification response.
      if (/email not confirmed/i.test(authError.message || '')) {
        logger.warn('Login blocked - email not verified', { email });
        return res.status(403).json({
          error: 'Please verify your email before signing in.',
          needsVerification: true,
        });
      }
      logger.warn('Login failed - invalid credentials', {
        email,
        error: authError.message,
      });
      res.locals.signInFailed = true;
      return res.status(401).json({
        error: 'Invalid email or password',
      });
    }

    if (!authData || !authData.user || !authData.session) {
      logger.error('Login failed - no session data', { userId: authData?.user?.id || null });
      return res.status(401).json({
        error: 'Login failed. Please try again.',
      });
    }

    if (!authData.user.email_confirmed_at) {
      logger.warn('Login blocked - email not verified', { userId: authData.user.id });
      await revokeSessionByAccessToken(authData.session.access_token, {
        source: 'login_unverified',
        userId: authData.user.id,
      });
      return res.status(403).json({
        error: 'Please verify your email before signing in.',
        needsVerification: true,
      });
    }

    const userId = authData.user.id;

    // Use service role to fetch the profile row reliably (RLS may block anon reads).
    const { data: userData, error: userError } = await supabaseAdmin
      .from('User')
      .select(`
        id,
        email,
        username,
        name,
        first_name,
        middle_name,
        last_name,
        phone_number,
        address,
        city,
        state,
        zipcode,
        account_type,
        role,
        verified,
        created_at
      `)
      .eq('id', userId)
      .maybeSingle();

    if (userError || !userData) {
      logger.error('User profile not found', {
        userId,
        error: userError?.message,
      });
      // Auth succeeded but app profile is missing/inaccessible; revoke the just-issued session.
      await revokeSessionByAccessToken(authData.session.access_token, {
        source: 'login_missing_profile',
        userId,
      });
      clearAuthCookies(res);
      return res.status(404).json({
        error: 'User profile not found',
        code: 'PROFILE_NOT_FOUND',
      });
    }

    if (!userData.verified) {
      const { error: verifySyncError } = await supabaseAdmin
        .from('User')
        .update({
          verified: true,
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId);

      if (!verifySyncError) {
        userData.verified = true;
      } else {
        logger.warn('Could not sync verified flag on login', {
          userId,
          error: verifySyncError.message,
        });
      }
    }

    logger.info('Login successful', {
      userId,
      email,
      username: userData.username,
    });
    forgetSignInFailures(req);

    // Persistent login: register the session (and bind it to the presenting
    // device key when `device` + a verified DPoP proof are present). Web
    // (cookie transport) gets an unbound AuthSession row.
    const bind = await safeHook('login_bind', () => authDeviceService.bindAtIssue({
      userId,
      session: authData.session,
      device: deviceFromBody(req),
      dpop: req.dpop || null,
      req,
      authMethod: 'password',
      context: 'interactive',
    }));

    applyAuthTransport(req, res, authData.session.access_token, authData.session.refresh_token, userId);

    // Web clients get tokens via httpOnly cookies; omit from body to reduce XSS exposure.
    const tokenFields = isCookieTransport(req) ? {} : {
      accessToken: authData.session.access_token,
      refreshToken: authData.session.refresh_token,
      expiresIn: authData.session.expires_in,
      expiresAt: authData.session.expires_at,
    };

    res.status(200).json({
      message: 'Login successful',
      ...tokenFields,
      ...sessionFields(req, bind),
      user: {
        id: userData.id,
        email: userData.email,
        username: userData.username,
        name: userData.name,
        firstName: userData.first_name,
        middleName: userData.middle_name, // ✅ FIX
        lastName: userData.last_name,
        phoneNumber: userData.phone_number,
        address: userData.address,
        city: userData.city,
        state: userData.state,
        zipcode: userData.zipcode,
        accountType: userData.account_type,
        role: userData.role,
        verified: userData.verified,
        createdAt: userData.created_at,
      },
    });
  } catch (err) {
    logger.error('Login error (uncaught)', {
      error: err.message,
      stack: err.stack,
      email,
    });

    res.status(500).json({
      error: 'Login failed. Please try again.',
      details: process.env.NODE_ENV === 'development' ? err.message : undefined,
    });
  }
});

router.post('/reauthenticate', verifyToken, reauthLimiter, reauthAccountLimiter, validate(reauthenticateSchema), async (req, res) => {
  const userId = req.user?.id;
  const email = req.user?.email;
  const { password } = req.body;

  if (!userId || !email) {
    return res.status(400).json({
      error: 'Authenticated user email is required',
    });
  }

  const scopedClient = createAuthClient();

  try {
    const { data: authData, error: authError } = await scopedClient.auth.signInWithPassword({
      email,
      password,
    });

    if (authSessionService.isAuthServiceBusy(authError)) {
      logger.error('Re-authentication failed - Supabase Auth refused or unreachable', { userId, status: authError.status, error: authError.message });
      return res.status(503).json({ error: 'Checking your password is busy right now. Please try again in a minute.', code: 'AUTH_BUSY' });
    }

    if (authError || !authData?.user || !authData?.session) {
      logger.warn('Re-authentication failed - invalid credentials', {
        userId,
        email,
        error: authError?.message,
      });
      return res.status(401).json({
        error: 'Invalid password',
      });
    }

    if (authData.user.id !== userId) {
      logger.warn('Re-authentication failed - user mismatch', {
        userId,
        email,
        authUserId: authData.user.id,
      });
      return res.status(403).json({
        error: 'Re-authentication failed',
      });
    }

    // Invalidate the temporary session created by signInWithPassword.
    // Try the scoped client first (uses the session's own token), then
    // fall back to the admin API which can revoke any session by JWT.
    let sessionRevoked = false;
    try {
      const { error: signOutError } = await scopedClient.auth.signOut({ scope: 'local' });
      sessionRevoked = !signOutError;
      if (signOutError) {
        logger.warn('Scoped re-auth sign-out returned error, falling back to admin', {
          userId,
          error: signOutError.message,
        });
      }
    } catch (signOutError) {
      logger.warn('Scoped re-auth sign-out threw, falling back to admin', {
        userId,
        error: signOutError.message,
      });
    }

    if (!sessionRevoked) {
      sessionRevoked = await revokeSessionByAccessToken(authData.session.access_token, {
        source: 'reauthenticate_temp_session',
        userId,
      });
      if (!sessionRevoked) {
        logger.error('Admin sign-out of temporary re-auth session also failed — dangling session', {
          userId,
        });
      }
    }

    logger.info('Re-authentication successful', { userId, email, sessionRevoked });

    // Persistent login: /reauthenticate == step-up method `password`, purpose
    // wildcard (CONTRACT). Bound to the caller's session; a restored session
    // that just showed its password becomes interactive (design §7.10).
    const sid = currentSessionId(req);
    const stepUp = await safeHook('reauthenticate_step_up', async () => {
      // The password was just verified. An unreadable session row only skips
      // promoting a restored session; it must not withhold the step-up.
      const sessionRow = await authDeviceService.sessionRowFromRequest(req).catch((err) => {
        if (!err.authBusy) throw err;
        logger.warn('auth.reauthenticate.session_unavailable', { userId });
        return null;
      });
      if (sessionRow?.context === 'restored') {
        await authDeviceService.promoteSessionToInteractive(sessionRow);
      }
      const minted = mintStepUpToken({ uid: userId, sid, purpose: 'generic', method: 'password' });
      await authSessionService.recordSecurityEvent({
        userId,
        sessionId: sid,
        deviceRowId: sessionRow?.device_id || null,
        type: 'step_up',
        req,
        meta: { purpose: 'generic', method: 'password', via: 'reauthenticate' },
      });
      return minted;
    });

    return res.status(200).json({
      verified: true,
      message: 'Password verified',
      ...(stepUp ? { stepUpToken: stepUp.token, expiresAt: stepUp.expiresAt, purpose: 'generic' } : {}),
    });
  } catch (err) {
    logger.error('Re-authentication error', {
      userId,
      email,
      error: err.message,
      stack: err.stack,
    });

    return res.status(500).json({
      error: 'Could not verify password. Please try again.',
    });
  }
});

router.get('/auth-methods', verifyToken, async (req, res) => {
  const userId = req.user?.id;

  try {
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (error || !data?.user) {
      logger.warn('Auth methods lookup failed', {
        userId,
        error: error?.message,
      });
      return res.status(404).json({
        error: 'Authenticated user not found',
      });
    }

    const providers = getAuthProviders(data.user);
    return res.status(200).json({
      providers,
      hasPassword: hasPasswordProvider(data.user),
    });
  } catch (err) {
    logger.error('Auth methods lookup error', {
      userId,
      error: err.message,
      stack: err.stack,
    });
    return res.status(500).json({
      error: 'Could not load authentication methods',
    });
  }
});

/**
 * Change the password with the caller's own access token (GoTrue PUT /user). Returns false,
 * so the caller falls back to the admin update, when there's no token or GoTrue refuses.
 */
async function updatePasswordWithOwnSession(accessToken, newPassword, userId, currentPassword) {
  const baseUrl = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!accessToken || !baseUrl || !anonKey) return false;
  try {
    const response = await fetch(`${baseUrl}/auth/v1/user`, {
      method: 'PUT',
      headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: newPassword, current_password: currentPassword }),
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) return true;
    logger.warn('Password update with own session refused, using admin update', { userId, status: response.status });
  } catch (err) {
    logger.warn('Password update with own session failed, using admin update', { userId, error: err.message });
  }
  return false;
}

router.post('/password', verifyToken, reauthLimiter, reauthAccountLimiter, validate(updatePasswordSchema), async (req, res) => {
  const userId = req.user?.id;
  const email = req.user?.email;
  const currentPassword = req.body?.currentPassword || null;
  const { newPassword } = req.body;

  if (!userId || !email) {
    return res.status(400).json({
      error: 'Authenticated user email is required',
    });
  }

  if (currentPassword && currentPassword === newPassword) {
    return res.status(400).json({
      error: 'New password must be different from your current password',
    });
  }

  try {
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (error || !data?.user) {
      logger.warn('Password update failed - auth user missing', {
        userId,
        error: error?.message,
      });
      return res.status(404).json({
        error: 'Authenticated user not found',
      });
    }

    const authUser = data.user;
    const hasPassword = hasPasswordProvider(authUser);

    if (hasPassword) {
      if (!currentPassword) {
        return res.status(400).json({
          error: 'Current password is required',
        });
      }

      const scopedClient = createAuthClient();

      const { data: authData, error: authError } = await scopedClient.auth.signInWithPassword({
        email,
        password: currentPassword,
      });

      if (authSessionService.isAuthServiceBusy(authError)) {
        logger.error('Password update failed - Supabase Auth refused or unreachable', { userId, status: authError.status, error: authError.message });
        return res.status(503).json({ error: 'Checking your password is busy right now. Please try again in a minute.', code: 'AUTH_BUSY' });
      }

      if (authError || !authData?.user || !authData?.session || authData.user.id !== userId) {
        logger.warn('Password update failed - current password invalid', {
          userId,
          email,
          error: authError?.message,
        });
        // A wrong current password is a refused credential, not a dead session. The code and
        // purpose (step-up's shape) tell the apps not to refresh, replay and sign out.
        return res.status(401).json({
          error: 'Current password is incorrect',
          code: 'UNAUTHORIZED',
          purpose: 'password_change',
        });
      }

      // Invalidate the temporary session created by signInWithPassword.
      let sessionRevoked = false;
      try {
        const { error: signOutError } = await scopedClient.auth.signOut({ scope: 'local' });
        sessionRevoked = !signOutError;
        if (signOutError) {
          logger.warn('Scoped password-update sign-out returned error, falling back to admin', {
            userId,
            error: signOutError.message,
          });
        }
      } catch (signOutError) {
        logger.warn('Scoped password-update sign-out threw, falling back to admin', {
          userId,
          error: signOutError.message,
        });
      }

      if (!sessionRevoked) {
        sessionRevoked = await revokeSessionByAccessToken(authData.session.access_token, {
          source: 'password_update_temp_session',
          userId,
        });
        if (!sessionRevoked) {
          logger.error('Admin sign-out of temporary password-update session also failed — dangling session', {
            userId,
          });
        }
      }

      if (!sessionRevoked) {
        logger.error('Could not revoke temporary session during password update, aborting', { userId });
        return res.status(500).json({
          error: 'Could not verify password securely. Please try again.',
        });
      }
    }

    // Through the caller's own session, GoTrue keeps that session and ends the others, as the
    // design below says. admin.updateUserById ends every session, the caller's too, so the
    // next request 401s and the apps sign the person out; it stays as the fallback.
    if (!(await updatePasswordWithOwnSession(accessTokenFromRequest(req), newPassword, userId, currentPassword))) {
      const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
        password: newPassword,
      });

      if (updateError) {
        logger.warn('Password update failed - admin update error', {
          userId,
          error: updateError.message,
        });
        return res.status(400).json({
          error: 'Unable to update password',
        });
      }
    }

    logger.info('Password updated successfully', {
      userId,
      mode: hasPassword ? 'change' : 'set',
    });

    // Persistent login (design §6.3 /password): every OTHER session/device is
    // signed out (GoTrue scope 'others' + registry rows + grants) and the user
    // is told; the current session stays. The password has already changed, so
    // a sign-out that didn't finish is reported as that, not as a failed change.
    try {
      await authDeviceService.onPasswordChanged({
        userId,
        currentSessionId: currentSessionId(req),
        accessToken: accessTokenFromRequest(req),
        req,
      });
    } catch (hookErr) {
      logger.error('auth.hook.password_changed_failed', { userId, error: hookErr.message, stack: hookErr.stack });
      return res.status(503).json({
        error: 'Your password was changed, but signing out your other devices didn\'t finish. Choose "Sign out other devices" in Security settings.',
        code: 'SIGN_OUT_INCOMPLETE',
        hasPassword: true,
      });
    }

    return res.status(200).json({
      message: hasPassword ? 'Password updated successfully' : 'Password set successfully',
      hasPassword: true,
      providers: Array.from(new Set([...getAuthProviders(authUser), 'email'])),
    });
  } catch (err) {
    logger.error('Password update error', {
      userId,
      email,
      error: err.message,
      stack: err.stack,
    });

    return res.status(500).json({
      error: 'Could not update password. Please try again.',
    });
  }
});

/**
 * POST /api/users/refresh
 * Exchange a refresh token for a new access token (and new refresh token).
 * Enables persistent sessions: clients store refresh_token and call this when access token expires.
 */
/**
 * Persistent login: pre-check the session registry before GoTrue rotates
 * (CONTRACT "/refresh" order: resolve session → revoked? → inactivity → bound:
 * verify DPoP against the bound key → legacy rules). A crash inside the
 * registry refuses refresh in every binding mode when security state is
 * unreadable. A retryable failure preserves the client's existing tokens.
 */
async function preCheckRefresh(req, refreshToken) {
  try {
    return await authDeviceService.checkRefresh({
      refreshToken,
      sessionId: req.body?.sessionId,
      accessToken: getBearerToken(req) || req.body?.accessToken || req.body?.access_token || req.cookies?.pantopus_access || null,
      dpop: req.dpop || null,
      cookieTransport: isCookieTransport(req),
      req,
    });
  } catch (err) {
    logger.error('auth.refresh.precheck_error', { error: err.message, stack: err.stack });
    return { ok: false, status: 503, code: 'AUTH_UNAVAILABLE', error: 'Could not verify this session right now. Please try again.' };
  }
}

// GoTrue refresh-token reuse/expiry. Prefer the structured `code` (GoTrue
// ≥ 2.150 sends `refresh_token_already_used` / `refresh_token_not_found`), and
// keep the message regex as the fallback for older releases: the regex alone is
// both fragile (a wording change silently disables reuse detection) and too
// broad (any unrelated "... not found" would revoke a live session).
const REFRESH_REUSE_CODES = new Set(['refresh_token_already_used', 'refresh_token_not_found']);
function isRefreshReuseError(error) {
  if (!error) return false;
  const code = typeof error.code === 'string' ? error.code : null;
  if (code) return REFRESH_REUSE_CODES.has(code);
  return /already used|not found/i.test(String(error.message || ''));
}

// DPoP on /refresh: verified when present (mandatory in `required` mode for
// bearer transport); `rth` must equal sha256(refreshToken) whenever a refresh
// token is presented (CONTRACT "Headers").
const refreshDpop = authRouteDpop((req) => {
  const rt = getRefreshTokenFromRequest(req);
  return rt && typeof rt === 'string' ? { refreshToken: rt } : {};
});

router.post('/refresh', refreshLimiter, refreshDpop, async (req, res) => {
  const refreshToken = getRefreshTokenFromRequest(req);
  if (!refreshToken || typeof refreshToken !== 'string') {
    return res.status(400).json({ error: 'refreshToken is required' });
  }

  try {
    // (1)+(2) registry: session resolve, revocation, inactivity, device binding.
    let check = await preCheckRefresh(req, refreshToken);
    if (!check.ok) {
      // Security codes terminate the session on the client; 503 = retry.
      if (check.status === 401) clearAuthCookies(res);
      logger.warn('auth.refresh_refused', { errorCode: check.code, sessionId: check.session?.id || null, ip: req.ip });
      return res.status(check.status || 401).json({ error: check.error, code: check.code });
    }

    // (3) GoTrue rotates the pair.
    const scopedClient = createAuthClient();
    const { data, error } = await scopedClient.auth.refreshSession({ refresh_token: refreshToken });

    if (error) {
      // Supabase's limit on refreshes is shared by everyone on hosted (one server address): a busy
      // or unreachable Auth is a retry for the apps, never a sign-out.
      if (authSessionService.isAuthServiceBusy(error)) {
        logger.error('Token refresh failed - Supabase Auth refused or unreachable', {
          status: error.status,
          errorCode: error.code,
          error: error.message,
        });
        return res.status(503).json({ error: 'Could not verify this session right now. Please try again.', code: 'AUTH_UNAVAILABLE' });
      }
      const isReuse = isRefreshReuseError(error);
      if (isReuse) {
        logger.warn('auth.refresh_token_reuse', {
          error: error.message,
          ip: req.ip,
          ua: req.get('user-agent'),
          sessionId: check.session?.id || null,
          tokenResolved: Boolean(check.tokenResolved),
        });
        // Reuse detected — potential token theft. Clear all auth cookies
        // to terminate the session and force re-authentication; the registry
        // row is revoked, the bound device flagged, the user notified.
        //
        // Only when the presented token really hashes to that row: `sessionId`
        // (body) and the access-token claim are unauthenticated hints, so
        // acting on them would let anyone who learns a session UUID revoke it
        // and forge a "suspicious activity" alert (see checkRefresh SECURITY).
        if (check.tokenResolved) {
          await safeHook('refresh_reuse', () => authDeviceService.markReuse({ session: check.session, req }));
        }
        clearAuthCookies(res);
        return res.status(401).json({ error: 'Session invalidated. Please sign in again.', code: 'TOKEN_REUSE' });
      }
      logger.warn('Token refresh failed', { error: error.message });
      return res.status(401).json({ error: 'Session expired. Please sign in again.', code: 'UNAUTHORIZED' });
    }

    const session = data?.session;
    if (!session?.access_token || !session?.refresh_token) {
      return res.status(401).json({ error: 'Invalid session' });
    }

    // The rotated pair must belong to the session the proof was verified
    // against: a refresh token planted under another user's/session's row
    // (body sessionId, foreign hash) would otherwise let a bound key refresh a
    // stolen token. GoTrue keeps session_id stable across rotation.
    if (check.session) {
      const newClaims = authSessionService.sessionClaimsFromAccessToken(session.access_token);
      const refreshedUserId = data.user?.id || newClaims?.sub || null;
      const foreignUser = Boolean(refreshedUserId && refreshedUserId !== check.session.user_id);
      const foreignSession = Boolean(authSessionService.isUuid(newClaims?.id) && newClaims.id !== check.session.id);
      if (foreignUser || foreignSession) {
        logger.warn('auth.refresh_foreign_token', {
          sessionId: check.session.id,
          matchedBy: check.matchedBy,
          foreignUser,
          foreignSession,
          ip: req.ip,
        });
        if (foreignUser && check.tokenResolved) {
          // Same rule as the reuse branch: never punish a row that was only
          // resolved through the unauthenticated `sessionId` / access-token hint.
          await safeHook('refresh_foreign', () => authDeviceService.markMismatch({
            session: check.session,
            device: check.device,
            req,
            reason: 'foreign_refresh_token',
          }));
        }
        // Never hand out (or leave usable) the pair GoTrue just minted.
        await revokeSessionByAccessToken(session.access_token, { source: 'refresh_foreign_token' });
        clearAuthCookies(res);
        return res.status(401).json({ error: authDeviceService.SECURITY_MESSAGES.DEVICE_MISMATCH, code: 'DEVICE_MISMATCH' });
      }
    } else {
      // No row matched: a pre-registry session, or a rotation whose hashes weren't saved (a blip
      // during an earlier refresh). The new pair still names its session. A row it has gets the
      // checks above (a signed-out session stays signed out, a bound one needs its key) and keeps
      // its binding and context; only a session with no row gets a new one. A refusal also ends
      // the provider session the fresh token kept. A 503 (row unreadable) leaves it: GoTrue
      // re-issues its current token when the client retries with its own.
      const mintedId = authSessionService.sessionClaimsFromAccessToken(session.access_token)?.id || null;
      check = await authDeviceService.checkMintedSession({
        sessionId: mintedId,
        refreshToken,
        dpop: req.dpop || null,
        cookieTransport: isCookieTransport(req),
        req,
      });
      if (!check.ok) {
        logger.warn('auth.refresh_refused', { errorCode: check.code, sessionId: mintedId, ip: req.ip });
        if (check.status === 401) {
          await revokeSessionByAccessToken(session.access_token, { source: 'refresh_minted_session_refused' });
          clearAuthCookies(res);
        }
        return res.status(check.status || 401).json({ error: check.error, code: check.code });
      }
    }

    // (4) persist hashes / last_refresh / last_seen / ip (+ legacy adoption).
    const rec = await safeHook('record_refresh', () => authDeviceService.recordRefresh({
      session: check.session,
      newSession: session,
      oldRefreshToken: refreshToken,
      dpop: req.dpop || null,
      adopt: Boolean(check.adopt),
      deviceId: req.body?.deviceId || getHeader(req, 'x-device-id') || undefined,
      device: deviceFromBody(req),
      req,
    }));

    applyAuthTransport(req, res, session.access_token, session.refresh_token, data.user?.id);

    const tokenFields = isCookieTransport(req) ? {} : {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresIn: session.expires_in,
      expiresAt: session.expires_at,
    };
    const registryFields = rec?.sessionId ? { sessionId: rec.sessionId, session: rec.session } : {};

    res.status(200).json({ ok: true, ...tokenFields, ...registryFields });
  } catch (err) {
    logger.error('Refresh token error', { error: err.message });
    // A reuse/mismatch revocation that couldn't be saved: the apps retry a 503.
    if (err.authBusy) return res.status(503).json({ error: 'Could not verify this session right now. Please try again.', code: 'AUTH_UNAVAILABLE' });
    res.status(500).json({ error: 'Failed to refresh session' });
  }
});

// ============ OWN PROFILE ============
// Required here, not at the top (scripts/ci/check-legacy-identity-aliases.js allowlists a line number further up).
const directDb = require('../config/directDb');
const { onlyHousehold } = require('../utils/homeMailAccess');
const { CURRENT_COLUMNS } = require('../utils/homeAccessPolicy');

// The profile's parts through the Data API: read alongside the User row. Mail preferences a person doesn't have yet
// are created only once the row is known to exist (by the route, after this).
async function apiProfileParts(userId, viewerId) {
  const [userRead, skillsResult, inviteProgress, residency, mailPrefsRead] = await Promise.all([
    supabaseAdmin
      .from('User')
      .select('*')
      .eq('id', userId)
      .single(),
    supabaseAdmin
      .from('UserSkill')
      .select('skill_name')
      .eq('user_id', userId)
      .order('display_order', { ascending: true }),
    inviteRewardService.getInviteProgress(userId),
    getPublicResidencySummary(userId, viewerId),
    supabaseAdmin
      .from('MailPreferences')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle(),
  ]);
  return { userRead, skillsResult, inviteProgress, residency, mailPrefsRead };
}

// The same rows in one query on a direct connection (config/directDb.js), shaped as the Data API sends them
// (to_json / json_build_object). $1 the person. The verified ownerships keep the Data API read's (unordered) form,
// and the city and state of each owned Home come along for the residency summary's owner-only case.
const PROFILE_SQL = `
select
  (select to_json(u) from "User" u where u.id = $1) as "user",
  (select coalesce(json_agg(json_build_object('skill_name', s.skill_name) order by s.display_order), '[]')
   from "UserSkill" s where s.user_id = $1) as skills,
  (select to_json(m) from "MailPreferences" m where m.user_id = $1) as mail,
  (select count(*) from "UserReferral" r where r.referrer_id = $1) as invited,
  (select count(*) from "UserReferral" r where r.referrer_id = $1 and r.referred_user_id is not null) as converted,
  (select coalesce(json_agg(json_build_object('home_id', o.home_id, 'user_id', o.user_id, ${CURRENT_COLUMNS.split(', ').map((column) => `'${column}', o.${column}`).join(', ')},
       'verification_status', o.verification_status, 'verification_source', o.verification_source,
       'verified_at', o.verified_at, 'fast_check_kind', o.fast_check_kind, 'fast_check_at', o.fast_check_at,
       'fast_check_expires_at', o.fast_check_expires_at, 'fast_check_recheck_due_at', o.fast_check_recheck_due_at,
       'fast_check_confirmed_at', o.fast_check_confirmed_at, 'created_at', o.created_at,
       'home', case when h.id is null then null else json_build_object('id', h.id, 'city', h.city, 'state', h.state,
         'created_by_user_id', h.created_by_user_id) end)
     order by o.created_at), '[]')
   from "HomeOccupancy" o left join "Home" h on h.id = o.home_id
   where o.user_id = $1 and o.is_active = true) as occupancies,
  (select coalesce(json_agg(json_build_object('home_id', w.home_id, 'subject_type', w.subject_type)), '[]')
   from "HomeOwner" w where w.subject_id = $1 and w.owner_status = 'verified') as owners,
  (select coalesce(json_object_agg(h.id, json_build_object('city', h.city, 'state', h.state)), '{}')
   from "Home" h where h.id in (select w.home_id from "HomeOwner" w where w.subject_id = $1 and w.owner_status = 'verified'))
   as owner_homes`;

async function directProfileParts(userId, viewerId) {
  const [row] = await directDb.read('profile', PROFILE_SQL, [userId]);
  if (!row) throw new Error('No profile row');
  // Kept invite progress is used as the Data API path uses it; otherwise the counts read here make it.
  const inviteProgress = inviteRewardService.cachedInviteProgress(userId)
    || inviteRewardService.inviteProgressFromCounts(userId, Number(row.invited), Number(row.converted));
  // getPublicResidencySummary's anonymous case, then its rules on these rows.
  const residency = viewerId
    ? await residencyFromRows(row.occupancies, { data: row.owners, error: null }, async (homeId) => row.owner_homes[homeId] || null)
    : { hasHome: false, city: null, state: null, verified: false };
  return {
    userRead: { data: row.user, error: row.user ? null : { code: 'PGRST116' } },
    skillsResult: { data: row.skills, error: null },
    inviteProgress,
    residency,
    mailPrefsRead: { data: row.mail, error: null },
  };
}

// Which parts of two reads differ (shadow mode).
function profilePartsDiffer(a, b) {
  const view = (p) => ({ user: p.userRead.data || null, skills: p.skillsResult.data || null, invite: p.inviteProgress,
    residency: p.residency, mail: p.mailPrefsRead.data || null });
  const [x, y] = [view(a), view(b)];
  return Object.keys(x).filter((key) => JSON.stringify(x[key]) !== JSON.stringify(y[key]));
}

// DIRECT_DB_READS (config/directDb.js) picks the path, as for the Home access check (utils/homePermissions.js): "on"
// reads direct and falls back to the Data API on any failure; "shadow" answers from the Data API and compares.
async function profileParts(userId, viewerId) {
  const mode = directDb.mode();
  if (mode === 'on') {
    try {
      return await directProfileParts(userId, viewerId);
    } catch (error) {
      directDb.fellBack('profile', error);
      return apiProfileParts(userId, viewerId);
    }
  }
  if (mode !== 'shadow') return apiProfileParts(userId, viewerId);
  const started = performance.now();
  const direct = directProfileParts(userId, viewerId)
    .then((parts) => ({ parts, ms: performance.now() - started }), (error) => ({ error }));
  const api = await apiProfileParts(userId, viewerId);
  const apiMs = performance.now() - started;
  direct.then(({ parts, ms, error }) => directDb.compared('profile', error
    ? { error } : { differs: profilePartsDiffer(api, parts), directMs: ms, apiMs }));
  return api;
}

/**
 * GET /api/users/profile
 * Get current user's profile
 */
router.get('/profile', verifyToken, async (req, res) => {
  // Email, phone, date of birth and address are never kept in a device's HTTP cache.
  res.set('Cache-Control', 'private, no-store');
  try {
    const userId = req.user.id;

    const { userRead: { data: userData, error }, skillsResult, inviteProgress, residency, mailPrefsRead } =
      await profileParts(userId, req.user?.id || null);

    if (error || !userData) {
      logger.warn('Profile not found', { userId });
      return res.status(404).json({ error: 'User profile not found' });
    }

    const mailPrefs = mailPrefsRead.data && !mailPrefsRead.error
      ? mailPrefsRead.data
      : await getOrCreateMailPreferences(userId);
    const userSkills = skillsResult.data;

    logger.info('Profile fetched', { userId });

    res.json({
      user: {
        id: userData.id,
        email: userData.email,
        username: userData.username,
        // The server made this username up (nobody chooses one at sign-up). Only the owner sees this; the apps ask
        // for a real one when it would show, such as sharing the profile link.
        usernameIsGenerated: isMadeUpUsername(userData.username, userData.email),
        firstName: userData.first_name,
        middleName: userData.middle_name, // ✅ FIX
        lastName: userData.last_name,
        name: userData.name,
        phoneNumber: userData.phone_number,
        ...accountPhone.ownFields(userData),
        dateOfBirth: userData.date_of_birth,
        address: userData.address,
        city: userData.city,
        state: userData.state,
        zipcode: userData.zipcode,
        accountType: userData.account_type,
        role: userData.role,
        verified: userData.verified,
        residency,
        avatar_url: userData.avatar_url || null,
        profile_picture_url: userData.profile_picture_url || null,
        profilePicture: userData.profile_picture_url || null,
        bio: userData.bio || null,
        tagline: userData.tagline || null,
        prompts: serializeProfilePrompts(userData.profile_prompts),
        socialLinks: userData.social_links || {},
        skills: (userSkills || []).map(s => s.skill_name),
        average_rating: userData.average_rating || 0,
        gigs_posted: userData.gigs_posted || 0,
        gigs_completed: userData.gigs_completed || 0,
        profileVisibility: userData.profile_visibility || 'public',
        profile_visibility: userData.profile_visibility || 'public',
        showEmail: userData.show_email || false,
        show_email: userData.show_email || false,
        showPhone: userData.show_phone || false,
        show_phone: userData.show_phone || false,
        email_notifications: mailPrefs.email_notifications ?? true,
        push_notifications: mailPrefs.push_notifications ?? true,
        settings: {
          emailNotifications: mailPrefs.email_notifications ?? true,
          pushNotifications: mailPrefs.push_notifications ?? true,
          profileVisibility: userData.profile_visibility || 'public',
          showEmail: userData.show_email || false,
          showPhone: userData.show_phone || false,
        },
        createdAt: userData.created_at,
        updatedAt: userData.updated_at,
      },
      invite_progress: inviteProgress,
      guidance: guidanceFor(userData),
      // The house on Today (utils/featureFlags.js `todayHouseEnabled`): the apps treat a missing key as off.
      today_house: todayHouseEnabled(),
      // A profile with sources (utils/featureFlags.js `profileSourcesEnabled`): the apps treat a missing key as off.
      profile_sources: profileSourcesEnabled(),
      // Real-World Dispatch (the switch `real_world_dispatch`, read per person): the key is only there while it is on
      // for them, and the apps treat a missing key as off.
      ...(await require('../services/dispatch').profileKey(req.user)),
    });
  } catch (err) {
    logger.error('Profile fetch error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch profile' });
  }
});

// ============ GUIDANCE CARDS ============
// The centre cards and pointer bubbles that explain the app to a new account (founder approval 2026-11-16). The apps
// decide when a card shows; the server keeps which cards the person has closed, in User.guidance_seen:
// { "<card id>": { "times": <int>, "last_at": "<ISO time>" } }, so a card closed on one app stays closed on the others.
// The profile above carries `guidance` = { enabled, new_account, seen }; both routes below answer { guidance }.
// (Required here, not at the top: scripts/ci/check-legacy-identity-aliases.js allowlists a line number further up.)
const { guidanceCardsEnabled, todayHouseEnabled, profileSourcesEnabled } = require('../utils/featureFlags');
const GUIDANCE_CARD_IDS = new Set([
  // First open of each screen.
  'welcome', 'place_saved', 'tab_today', 'tab_mail', 'tab_pulse', 'tab_moments', 'tab_plans',
  // Pointers.
  'tip_ask', 'tip_messages', 'tip_menu', 'tip_verify', 'tip_place_row', 'tip_pulse_post', 'tip_pulse_area',
  'tip_mail_me_home',
  // Right after doing something for the first time.
  'done_home_setup', 'done_verified', 'done_first_post', 'done_first_moment', 'done_first_plan', 'done_connected',
  'done_first_letter', 'done_household',
  // Reminders of the next step.
  'next_add_address', 'next_setup_home', 'next_verify', 'next_invite',
  // Introducing something new.
  'new_plans',
]);
const GUIDANCE_ID_PATTERN = /^[a-z][a-z0-9_]{2,40}$/;
// Introductions are named new_<word>, so a later one needs no server change.
const GUIDANCE_INTRODUCTION_PATTERN = /^new_[a-z][a-z0-9_]*$/;
// Introduction ids are open-ended; this keeps one account's map small.
const GUIDANCE_MAX_INTRODUCTIONS = 50;
const GUIDANCE_NEW_ACCOUNT_MS = 14 * 24 * 60 * 60 * 1000;

function guidanceSeenMap(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/** The profile's `guidance`: the switch, whether the account is under 14 days old, and the cards it has closed. */
function guidanceFor(user) {
  const createdAt = Date.parse(user?.created_at || '');
  const newAccount = Number.isFinite(createdAt) && Date.now() - createdAt < GUIDANCE_NEW_ACCOUNT_MS;
  if (!guidanceCardsEnabled()) return { enabled: false, new_account: newAccount, seen: {} };
  return { enabled: true, new_account: newAccount, seen: guidanceSeenMap(user?.guidance_seen) };
}

function isGuidanceCardId(id, seen) {
  if (typeof id !== 'string' || !GUIDANCE_ID_PATTERN.test(id)) return false;
  if (GUIDANCE_CARD_IDS.has(id)) return true;
  if (!GUIDANCE_INTRODUCTION_PATTERN.test(id)) return false;
  if (Object.prototype.hasOwnProperty.call(seen, id)) return true;
  const introductions = Object.keys(seen).filter((key) => key.startsWith('new_') && !GUIDANCE_CARD_IDS.has(key));
  return introductions.length < GUIDANCE_MAX_INTRODUCTIONS;
}

// With the switch off the routes are not there: the same 404 as any unknown path (app.js).
function requireGuidanceCards(req, res, next) {
  if (guidanceCardsEnabled()) return next();
  return res.status(404).json({ error: 'Route not found', path: req.baseUrl + req.path, method: req.method });
}

async function loadGuidanceUser(userId) {
  const { data, error } = await supabaseAdmin
    .from('User')
    .select('id, created_at, guidance_seen')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function saveGuidanceSeen(userId, seen) {
  const { data, error } = await supabaseAdmin
    .from('User')
    .update({ guidance_seen: seen })
    .eq('id', userId)
    .select('id, created_at, guidance_seen')
    .maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * POST /api/users/guidance/shown   body { card: "<card id>" }
 * A card closed: adds one to its `times` and sets its `last_at` to now. Answers { guidance }. An id that is not one of
 * the cards answers 400 GUIDANCE_CARD_UNKNOWN. Writes go through verifyToken's per-person write limit, as the other
 * profile writes do.
 */
router.post('/guidance/shown', requireGuidanceCards, verifyToken, async (req, res) => {
  const userId = req.user.id;
  try {
    const user = await loadGuidanceUser(userId);
    if (!user) return res.status(404).json({ error: 'User profile not found' });

    const seen = guidanceSeenMap(user.guidance_seen);
    const card = req.body?.card;
    if (!isGuidanceCardId(card, seen)) {
      return res.status(400).json({ error: 'Unknown guidance card', code: 'GUIDANCE_CARD_UNKNOWN' });
    }

    const previous = Object.prototype.hasOwnProperty.call(seen, card) ? seen[card] : null;
    const times = Number.isInteger(previous?.times) && previous.times > 0 ? previous.times + 1 : 1;
    const saved = await saveGuidanceSeen(userId, { ...seen, [card]: { times, last_at: new Date().toISOString() } });
    if (!saved) return res.status(404).json({ error: 'User profile not found' });
    res.json({ guidance: guidanceFor(saved) });
  } catch (err) {
    logger.error('Guidance shown error', { error: err.message, userId });
    res.status(500).json({ error: 'Failed to save guidance' });
  }
});

/**
 * POST /api/users/guidance/reset
 * Clears the person's own map of closed cards, so every card can show again. For testing and the founder's own
 * checks; no app shows a button for it. Answers { guidance }.
 */
router.post('/guidance/reset', requireGuidanceCards, verifyToken, async (req, res) => {
  const userId = req.user.id;
  try {
    const saved = await saveGuidanceSeen(userId, {});
    if (!saved) return res.status(404).json({ error: 'User profile not found' });
    res.json({ guidance: guidanceFor(saved) });
  } catch (err) {
    logger.error('Guidance reset error', { error: err.message, userId });
    res.status(500).json({ error: 'Failed to reset guidance' });
  }
});

/**
 * GET /api/users/username-availability?username=<name>
 * Can the signed-in person change their username to this? Answers { username, available, reason? }, where
 * `username` is the normalized form (lowercase, no @) and `reason` is 'invalid', 'reserved', 'taken' or 'current'.
 */
router.get('/username-availability', verifyToken, usernameAvailabilityLimiter, async (req, res) => {
  try {
    const { data: current, error } = await supabaseAdmin
      .from('User')
      .select('username')
      .eq('id', req.user.id)
      .single();
    if (error || !current) return res.status(404).json({ error: 'User profile not found' });
    const check = await checkPersonalUsername(req.query.username, req.user.id, current.username);
    res.json(check.reason && check.reason !== 'current'
      ? { ...check, message: USERNAME_REASON_MESSAGES[check.reason] }
      : check);
  } catch (err) {
    logger.error('Username availability error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to check username' });
  }
});

/**
 * PATCH /api/users/profile
 * Update current user's profile
 */
router.patch('/profile', verifyToken, validate(updateProfileSchema), async (req, res) => {
  try {
    const userId = req.user.id;
    const updates = {};

    // A new username moves the profile link (pantopus.com/<username>) and the Local Profile handle with it.
    let previousUsername = null;
    if (req.body.username !== undefined) {
      const { data: current, error: currentErr } = await supabaseAdmin
        .from('User')
        .select('username')
        .eq('id', userId)
        .single();
      if (currentErr || !current) {
        return res.status(500).json({ error: 'Failed to read current user for username change' });
      }
      const check = await checkPersonalUsername(req.body.username, userId, current.username);
      if (!check.available) {
        return res.status(check.reason === 'taken' ? 409 : 400).json({
          code: `USERNAME_${check.reason.toUpperCase()}`,
          error: USERNAME_REASON_MESSAGES[check.reason],
        });
      }
      if (check.username !== current.username) {
        previousUsername = current.username;
        updates.username = check.username;
      }
    }

    // Map request body to DB columns
    if (req.body.firstName !== undefined) updates.first_name = req.body.firstName;
    if (req.body.middleName !== undefined) updates.middle_name = req.body.middleName || null;
    if (req.body.lastName !== undefined) updates.last_name = req.body.lastName;
    if (req.body.dateOfBirth !== undefined) updates.date_of_birth = req.body.dateOfBirth || null;

    // Another number drops the proof of the old one in the same write (user_phone_change_clears_proof on "User").
    if (req.body.phoneNumber !== undefined) updates.phone_number = req.body.phoneNumber;

    if (req.body.address !== undefined) updates.address = req.body.address;
    if (req.body.city !== undefined) updates.city = req.body.city;
    if (req.body.state !== undefined) updates.state = req.body.state;
    if (req.body.zipcode !== undefined) updates.zipcode = req.body.zipcode;

    // NEW: bio/tagline
    if (req.body.bio !== undefined) updates.bio = req.body.bio || null;
    if (req.body.tagline !== undefined) updates.tagline = req.body.tagline || null;

    // Profile prompts: the list replaces the saved one, in the order sent.
    if (req.body.profile_prompts !== undefined) {
      const checked = normalizeProfilePrompts(req.body.profile_prompts);
      if (checked.error) return res.status(400).json({ error: checked.error, code: checked.code });
      updates.profile_prompts = checked.prompts;
    }

    // Profile visibility and contact visibility.
    const profileVisibility = req.body.profileVisibility ?? req.body.profile_visibility;
    const showEmail = req.body.showEmail ?? req.body.show_email;
    const showPhone = req.body.showPhone ?? req.body.show_phone;
    const emailNotifications = req.body.emailNotifications ?? req.body.email_notifications;
    const pushNotifications = req.body.pushNotifications ?? req.body.push_notifications;

    if (profileVisibility !== undefined) updates.profile_visibility = profileVisibility;
    if (showEmail !== undefined) updates.show_email = showEmail;
    if (showPhone !== undefined) updates.show_phone = showPhone;

    // If name parts changed, rebuild full name
    if (req.body.firstName !== undefined || req.body.middleName !== undefined || req.body.lastName !== undefined) {
      const { data: currentUser, error: currentErr } = await supabaseAdmin
        .from('User')
        .select('first_name, middle_name, last_name')
        .eq('id', userId)
        .single();

      if (currentErr) {
        return res.status(500).json({ error: 'Failed to read current user for name rebuild' });
      }

      const firstName =
        req.body.firstName !== undefined ? req.body.firstName : currentUser.first_name;

      const middleName =
        req.body.middleName !== undefined ? (req.body.middleName || null) : currentUser.middle_name;

      const lastName =
        req.body.lastName !== undefined ? req.body.lastName : currentUser.last_name;

      updates.name = buildFullName(firstName, middleName, lastName);
    }

    // Phone availability check (only if provided and truthy)
    if (req.body.phoneNumber) {
      const phoneAvailable = await isPhoneAvailable(req.body.phoneNumber, userId);
      if (!phoneAvailable) {
        return res.status(400).json({ error: 'Phone number already in use' });
      }
    }

    // NEW: social_links merge (website/linkedin/twitter/instagram/facebook)
    const socialKeys = ['website', 'linkedin', 'twitter', 'instagram', 'facebook'];
    const anySocialProvided = socialKeys.some((k) => req.body[k] !== undefined);

    if (anySocialProvided) {
      // Fetch current social_links to merge safely
      const { data: currentUser, error: socialErr } = await supabaseAdmin
        .from('User')
        .select('social_links')
        .eq('id', userId)
        .single();

      if (socialErr) {
        return res.status(500).json({ error: 'Failed to read current social links' });
      }

      const current = currentUser?.social_links || {};
      const merged = { ...current };

      for (const k of socialKeys) {
        if (req.body[k] !== undefined) {
          const v = req.body[k];
          // allow clearing with "" or null
          if (v === '' || v === null) {
            delete merged[k];
          } else {
            merged[k] = v;
          }
        }
      }

      updates.social_links = merged;
    }

    updates.updated_at = new Date().toISOString();

    // The name and bio as they were: the Local Profile's copies of them follow the edit, a name the person chose to
    // show neighbors stays (syncLocalProfileFromAccount below).
    const localProfileChanges = ['name', 'bio'].filter((column) => updates[column] !== undefined);
    let previousAccount = null;
    if (localProfileChanges.length > 0) {
      const { data: previous, error: previousErr } = await supabaseAdmin
        .from('User')
        .select('id, username, name, first_name, middle_name, last_name, bio')
        .eq('id', userId)
        .single();
      if (previousErr) {
        logger.error('Profile update read error', { error: previousErr.message, userId });
        return res.status(500).json({ error: 'Failed to update profile' });
      }
      previousAccount = previous;
    }

    const { data: userData, error } = await supabaseAdmin
      .from('User')
      .update(updates)
      .eq('id', userId)
      .select()
      .single();

    if (error) {
      if (updates.username && error.code === '23505' && /username/i.test(`${error.message} ${error.details || ''}`)) {
        return res.status(409).json({ code: 'USERNAME_TAKEN', error: USERNAME_REASON_MESSAGES.taken });
      }
      logger.error('Profile update error', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to update profile' });
    }

    if (updates.username) {
      // The Local Profile handle is the username's public copy (search, the legacy profile route). If it can't move,
      // put the old username back so the two never disagree.
      const { error: handleErr } = await supabaseAdmin
        .from('LocalProfile')
        .update({ handle: updates.username, handle_normalized: updates.username, updated_at: new Date().toISOString() })
        .eq('user_id', userId);
      if (handleErr) {
        await supabaseAdmin.from('User').update({ username: previousUsername }).eq('id', userId);
        if (handleErr.code === '23505') {
          return res.status(409).json({ code: 'USERNAME_TAKEN', error: USERNAME_REASON_MESSAGES.taken });
        }
        logger.error('Profile update local profile handle error', { error: handleErr.message, userId });
        return res.status(500).json({ error: 'Failed to update profile' });
      }
      forgetLegacyMadeUpUsername(previousUsername);
      logger.info('Username changed', { userId });
    }

    // Posts, comments and search show the LocalProfile's copy of the name and bio, and of the city and state.
    const { syncLocalProfileFromAccount, syncLocalProfileLocality } = require('../utils/identityProfiles');
    try {
      await syncLocalProfileFromAccount(userData, localProfileChanges, previousAccount);
      if (updates.city !== undefined || updates.state !== undefined) await syncLocalProfileLocality(userId);
    } catch (syncErr) {
      logger.error('Profile update local profile sync error', { error: syncErr.message, userId });
      return res.status(500).json({ error: 'Failed to update profile' });
    }

    let mailPrefs = null;
    if (emailNotifications !== undefined || pushNotifications !== undefined) {
      const preferenceUpdates = {
        user_id: userId,
        updated_at: new Date().toISOString(),
      };
      if (emailNotifications !== undefined) preferenceUpdates.email_notifications = emailNotifications;
      if (pushNotifications !== undefined) preferenceUpdates.push_notifications = pushNotifications;

      const { data: prefs, error: prefsError } = await supabaseAdmin
        .from('MailPreferences')
        .upsert(preferenceUpdates, { onConflict: 'user_id' })
        .select('*')
        .single();

      if (prefsError) {
        logger.error('Profile settings update error', { error: prefsError.message, userId });
        return res.status(500).json({ error: 'Failed to update notification settings' });
      }

      mailPrefs = prefs;
    } else {
      mailPrefs = await getOrCreateMailPreferences(userId);
    }

    // Keep the PATCH receipt compatible with the canonical GET profile
    // projection consumed by native clients. The edited-user receipt above
    // historically omitted account metadata, skills and residency, which
    // made an otherwise successful 200 response fail native decoding.
    const [skillsResult, residency] = await Promise.all([
      supabaseAdmin
        .from('UserSkill')
        .select('skill_name')
        .eq('user_id', userId)
        .order('display_order', { ascending: true }),
      getPublicResidencySummary(userId, req.user?.id || null),
    ]);
    if (skillsResult.error) {
      logger.warn('Profile updated but skills readback is unavailable', {
        userId,
        error: skillsResult.error.message,
      });
      return res.status(503).json({
        code: 'PROFILE_READBACK_UNAVAILABLE',
        error: 'Profile updated, but some profile details are temporarily unavailable. Please retry.',
      });
    }
    const userSkills = skillsResult.data || [];

    logger.info('Profile updated', { userId });

    res.json({
      message: 'Profile updated successfully',
      user: {
        id: userData.id,
        email: userData.email,
        username: userData.username,
        usernameIsGenerated: isMadeUpUsername(userData.username, userData.email),
        firstName: userData.first_name,
        middleName: userData.middle_name,
        lastName: userData.last_name,
        name: userData.name,
        phoneNumber: userData.phone_number,
        ...accountPhone.ownFields(userData),
        address: userData.address,
        city: userData.city,
        state: userData.state,
        zipcode: userData.zipcode,
        dateOfBirth: userData.date_of_birth,
        bio: userData.bio,
        tagline: userData.tagline,
        prompts: serializeProfilePrompts(userData.profile_prompts),
        socialLinks: userData.social_links || {},
        accountType: userData.account_type,
        role: userData.role,
        verified: userData.verified,
        residency,
        avatar_url: userData.avatar_url || null,
        profile_picture_url: userData.profile_picture_url || null,
        profilePicture: userData.profile_picture_url || null,
        skills: userSkills.map(s => s.skill_name),
        average_rating: userData.average_rating || 0,
        gigs_posted: userData.gigs_posted || 0,
        gigs_completed: userData.gigs_completed || 0,
        profileVisibility: userData.profile_visibility || 'public',
        profile_visibility: userData.profile_visibility || 'public',
        showEmail: userData.show_email || false,
        show_email: userData.show_email || false,
        showPhone: userData.show_phone || false,
        show_phone: userData.show_phone || false,
        email_notifications: mailPrefs.email_notifications ?? true,
        push_notifications: mailPrefs.push_notifications ?? true,
        settings: {
          emailNotifications: mailPrefs.email_notifications ?? true,
          pushNotifications: mailPrefs.push_notifications ?? true,
          profileVisibility: userData.profile_visibility || 'public',
          showEmail: userData.show_email || false,
          showPhone: userData.show_phone || false,
        },
        createdAt: userData.created_at,
        updatedAt: userData.updated_at,
      },
    });
  } catch (err) {
    logger.error('Profile update error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to update profile' });
  }
});


/**
 * PUT /api/users/skills
 * Bulk-update the authenticated user's skills (sync from edit-profile form).
 * Accepts { skills: string[] }: the full list, in order. Skills left out are taken off; the ones that stay keep their row.
 */
router.put('/skills', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { skills } = req.body;

    if (!Array.isArray(skills)) {
      return res.status(400).json({ error: 'skills must be an array of strings' });
    }

    // Deduplicate and sanitize
    const cleaned = [...new Set(
      skills
        .map((s) => (typeof s === 'string' ? s.trim() : ''))
        .filter((s) => s.length > 0 && s.length <= 100)
    )];

    if (cleaned.length > 50) {
      return res.status(400).json({ error: 'Maximum 50 skills allowed' });
    }

    // A skill that stays keeps its row: when it was added, and whether it was verified, count on the profile's record.
    // The list is written before anything is taken off, so a save that stops halfway loses none.
    if (cleaned.length > 0) {
      const { error: saveError } = await supabaseAdmin
        .from('UserSkill')
        .upsert(cleaned.map((name, idx) => ({ user_id: userId, skill_name: name, display_order: idx, show_on_profile: true })),
          { onConflict: 'user_id,skill_name' });
      if (saveError) {
        logger.error('Failed to save skills', { error: saveError.message, userId });
        return res.status(500).json({ error: 'Failed to update skills' });
      }
    }
    const { data: stored, error: readError } = await supabaseAdmin.from('UserSkill').select('id, skill_name').eq('user_id', userId);
    const kept = new Set(cleaned);
    const gone = (stored || []).filter((row) => !kept.has(row.skill_name)).map((row) => row.id);
    const { error: goneError } = gone.length
      ? await supabaseAdmin.from('UserSkill').delete().eq('user_id', userId).in('id', gone)
      : { error: null };
    if (readError || goneError) {
      logger.error('Failed to take skills off', { error: (readError || goneError).message, userId });
      return res.status(500).json({ error: 'Failed to update skills' });
    }

    logger.info('Skills updated', { userId, count: cleaned.length });
    res.json({ skills: cleaned });
  } catch (err) {
    logger.error('Skills update error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to update skills' });
  }
});

/**
 * POST /api/users/skills
 * Add a single skill to the authenticated user's profile.
 */
router.post('/skills', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const skill = (req.body.skill || '').trim();

    if (!skill || skill.length > 100) {
      return res.status(400).json({ error: 'Skill must be between 1 and 100 characters' });
    }

    const { error } = await supabaseAdmin
      .from('UserSkill')
      .upsert(
        { user_id: userId, skill_name: skill, show_on_profile: true },
        { onConflict: 'user_id,skill_name' }
      );

    if (error) {
      logger.error('Failed to add skill', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to add skill' });
    }

    res.json({ message: 'Skill added', skill });
  } catch (err) {
    logger.error('Add skill error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to add skill' });
  }
});

/**
 * DELETE /api/users/skills/:skillId
 * Remove a skill by skill name (used as identifier from the frontend).
 */
router.delete('/skills/:skillId', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const skillName = decodeURIComponent(req.params.skillId);

    const { error } = await supabaseAdmin
      .from('UserSkill')
      .delete()
      .eq('user_id', userId)
      .eq('skill_name', skillName);

    if (error) {
      logger.error('Failed to remove skill', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to remove skill' });
    }

    res.json({ message: 'Skill removed' });
  } catch (err) {
    logger.error('Remove skill error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to remove skill' });
  }
});


// People search (services/personSearch.js). Required here rather than at the top: scripts/ci/check-legacy-identity-aliases.js
// allowlists line 312 by number.
const { findPersonCandidates, checkedSearchPeople, recordSearch, recordFailure } = require('../services/personSearch');

// One person typing fires a search every pause; this is far above that and stops a script from reading the directory.
const peopleSearchLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many searches. Please try again shortly.' },
});

const ACCOUNT_ONLY_SEARCH_FIELDS = [...USER_NAME_SEARCH_FIELDS, 'username'];
const SEARCH_ACCOUNT_SELECT = 'id, username, account_type, profile_visibility, name, first_name, middle_name, last_name, profile_picture_url';
const ACCOUNT_ONLY_SEARCH_SELECT = `${SEARCH_ACCOUNT_SELECT}, LocalProfile(id)`;

/**
 * A Local Profile made from an account that has none, the way getLocalProfileByHandle makes one for the profile page:
 * the account's name, username and photo, with no place on it.
 */
function localProfileFromAccount(user) {
  const { displayNameFromUser } = require('../utils/identityProfiles');
  return {
    id: null,
    user_id: user.id,
    handle: user.username,
    handle_normalized: String(user.username || '').toLowerCase(),
    display_name: displayNameFromUser(user),
    avatar_url: user.profile_picture_url || null,
    show_neighborhood: false,
  };
}

/**
 * The search results for the index's candidates, in the index's order. checkedSearchPeople (services/personSearch.js)
 * reads each one again and applies today's privacy rules; this leaves out the curator and applies the type filter.
 */
async function usersFromSearchCandidates({ candidates, viewerId, type, limit }) {
  const people = await checkedSearchPeople({ candidates, viewerId });
  const users = [];
  for (const { account, profile } of people) {
    if (users.length >= limit) break;
    const accountType = account.account_type || 'individual';
    if (accountType === 'curator') continue;
    if (type === 'people' && accountType === 'business') continue;
    if (type === 'business' && accountType !== 'business') continue;
    users.push(serializeCompatibilitySearchUser(profile || localProfileFromAccount(account), account));
  }
  return users;
}

/**
 * People and businesses who have no Local Profile row. One is only made when a person first posts, uploads a profile
 * photo or edits their profile; until then every screen shows them by their account (services/chatPeople.js), so
 * search finds them by that same name, and by their username when they chose it (a made-up one can hold the first
 * part of an email address and is never matched). Each comes back as a Local Profile made from the account
 * (localProfileFromAccount). The caller applies every privacy check it applies to a real Local Profile.
 *
 * Only for a database without the search index (the route's fallback); the index holds these accounts too.
 */
async function getAccountOnlySearchCandidates({ tokens, viewerId, candidateLimit }) {
  const { data: users, error } = await supabaseAdmin
    .from('User')
    .select(ACCOUNT_ONLY_SEARCH_SELECT)
    .is('LocalProfile', null)
    .or(userSearchFilter(ACCOUNT_ONLY_SEARCH_FIELDS, tokens))
    .neq('id', viewerId)
    .order('username')
    .limit(candidateLimit);
  if (error) throw error;

  const { displayNameFromUser } = require('../utils/identityProfiles');
  const noName = displayNameFromUser(null);
  const candidates = [];
  for (const user of users || []) {
    // The row itself must say there is no Local Profile: a person who has one is found by it alone, never by the
    // account name it may stand in front of.
    const hasNoProfile = user.LocalProfile === null
      || (Array.isArray(user.LocalProfile) && user.LocalProfile.length === 0);
    if (!hasNoProfile || user.account_type === 'system') continue;
    const username = chosenUsernameOrNull(user.username);
    const shownName = displayNameFromUser({ ...user, username: null });
    const shown = [shownName === noName ? null : shownName, username].filter(Boolean).join(' ').toLowerCase();
    if (!shown || !tokens.every((token) => shown.includes(token))) continue;
    candidates.push({
      profile: localProfileFromAccount(user),
      account: user,
      nameSearchText: shown,
    });
  }
  return candidates;
}

/**
 * GET /api/users/search?q=<query>&limit=5&type=all|people|business
 * Search users by public account fields for discovery and invite flows.
 * Returns basic public info only.
 *
 * Answers from the search index in one call (services/personSearch.js), then checks each result again. A database
 * that has no index yet is searched the way it was before: the reads below the index block.
 */
router.get('/search', verifyToken, peopleSearchLimiter, async (req, res) => {
  const startedAt = Date.now();
  try {
    const { q, limit: rawLimit, type = 'all' } = req.query;
    const userId = req.user.id;
    const limit = Math.min(Math.max(parseInt(rawLimit, 10) || 5, 1), 20);
    const normalizedType = String(type || 'all').toLowerCase();
    const queryText = String(q || '').trim().replace(/^@+/, '');
    const normalizedQuery = queryText.toLowerCase();
    const tokens = normalizedQuery.split(/\s+/).filter(Boolean).slice(0, 6);

    if (!queryText || queryText.length < 2) {
      return res.status(400).json({ error: 'Query must be at least 2 characters' });
    }
    if (queryText.length > 100) {
      return res.status(400).json({ error: 'Query must be at most 100 characters' });
    }
    if (!['all', 'people', 'business'].includes(normalizedType)) {
      return res.status(400).json({ error: 'type must be one of: all, people, business' });
    }

    const indexed = await findPersonCandidates({ viewerId: userId, query: queryText, kind: normalizedType, limit });
    if (indexed) {
      const found = await usersFromSearchCandidates({ candidates: indexed, viewerId: userId, type: normalizedType, limit });
      recordSearch({ results: found.length, ms: Date.now() - startedAt, fromIndex: true });
      return res.json({ users: found });
    }

    const candidateLimit = Math.min(Math.max(limit * 8, 40), 200);
    const searchFilters = userSearchFilter(LOCAL_SEARCH_FIELDS, tokens, { local: true });
    const baseQuery = () => supabaseAdmin.from('LocalProfile')
      .select(LOCAL_PROFILE_SEARCH_SELECT).neq('user_id', userId);
    const exact = JSON.stringify(queryText.toLowerCase());
    const [broad, exactMatches, nameCandidates, accountOnlyCandidates] = await Promise.all([
      baseQuery().or(searchFilters).order('handle_normalized').limit(candidateLimit),
      baseQuery().or(`handle_normalized.eq.${exact},display_name.ilike.${JSON.stringify(ilikePattern(queryText).slice(1, -1))}`)
        .limit(candidateLimit),
      getNameDiscoverableLocalCandidates({ tokens, viewerId: userId, candidateLimit }),
      getAccountOnlySearchCandidates({ tokens, viewerId: userId, candidateLimit }),
    ]);
    const error = broad.error || exactMatches.error;
    const data = [...new Map([...(exactMatches.data || []), ...(broad.data || [])]
      .map((profile) => [profile.id, profile])).values()];

    if (error) {
      recordFailure();
      logger.error('User search error', { error: error.message });
      return res.status(500).json({ error: 'Search failed' });
    }

    const accountById = new Map();
    const profileUserIds = [...new Set(data.map((profile) => profile.user_id))];
    for (let offset = 0; offset < profileUserIds.length; offset += 100) {
      const { data: accounts, error: accountError } = await supabaseAdmin.from('User')
        .select(SEARCH_ACCOUNT_SELECT).in('id', profileUserIds.slice(offset, offset + 100));
      if (accountError) throw accountError;
      for (const account of accounts || []) accountById.set(account.id, account);
    }

    const candidateByProfileId = new Map();
    for (const profile of data) {
      if (!accountById.has(profile.user_id)) continue;
      candidateByProfileId.set(profile.id, {
        profile,
        account: accountById.get(profile.user_id) || {},
        nameSearchText: '',
      });
    }

    for (const candidate of nameCandidates) {
      const existing = candidateByProfileId.get(candidate.profile.id);
      if (existing) {
        existing.nameSearchText = candidate.nameSearchText;
        if (!existing.account?.account_type && candidate.account?.account_type) {
          existing.account = candidate.account;
        }
      } else {
        candidateByProfileId.set(candidate.profile.id, candidate);
      }
    }
    for (const candidate of accountOnlyCandidates) {
      candidateByProfileId.set(`account:${candidate.profile.user_id}`, candidate);
    }

    const candidateIds = [...candidateByProfileId.values()].map(({ profile }) => profile.user_id);
    const [accessById, unpublishedBusinesses] = await Promise.all([
      loadUserSearchAccess(userId, candidateIds),
      (async () => {
        const hidden = new Set();
        for (let offset = 0; offset < candidateIds.length; offset += 100) {
          for (const id of await unpublishedBusinessIds(candidateIds.slice(offset, offset + 100))) hidden.add(id);
        }
        return hidden;
      })(),
    ]);
    const visibleCandidates = [];
    for (const candidate of candidateByProfileId.values()) {
      const { profile } = candidate;
      const account = candidate.account || {};
      const accountType = account.account_type || 'individual';
      if (accountType === 'curator') continue;
      if (unpublishedBusinesses.has(String(profile.user_id))) continue;
      if (normalizedType === 'people' && accountType === 'business') continue;
      if (normalizedType === 'business' && accountType !== 'business') continue;
      // The batched read covers every candidate's blocks and settings; one it didn't cover is left out.
      const access = accessById.get(profile.user_id);
      if (!access) continue;
      if (!require('../utils/shownNames').mayFind(profile.user_id, queryText, { account, profile })) continue;
      if (!(await canDiscoverLocalProfileForUserSearch(profile, userId, account, access))) continue;
      visibleCandidates.push({ profile, account, nameSearchText: candidate.nameSearchText || '' });
    }

    const scored = visibleCandidates
      .filter(({ profile, nameSearchText }) => {
        const searchable = profileWithNameSearchText(profile, nameSearchText);
        return matchesSearchTokens(searchable.profile, searchable.fields, tokens);
      })
      .map(({ profile, account, nameSearchText }) => {
        const searchable = profileWithNameSearchText(profile, nameSearchText);
        return {
          profile,
          account,
          score: scoreLocalProfile(searchable.profile, searchable.fields, normalizedQuery, tokens),
        };
      })
      .sort((a, b) => {
        if (a.score !== b.score) return a.score - b.score;
        return String(a.profile.handle || '').localeCompare(String(b.profile.handle || ''));
      })
      .slice(0, limit)
      .map(({ profile, account }) => ({ profile, account }));

    // Compatibility shape for legacy chat/invite callers, backed by LocalProfile.
    const users = scored.map(({ profile, account }) => serializeCompatibilitySearchUser(profile, account));

    recordSearch({ results: users.length, ms: Date.now() - startedAt, fromIndex: false });
    res.json({ users });
  } catch (err) {
    recordFailure();
    logger.error('User search error', { error: err.message, errorCode: err.code || null });
    // Every step here is a read. One that fails, a block or privacy check included, refuses the search rather than
    // skip the check.
    res.status(503).json({ error: 'Search isn\'t available right now. Please try again.', code: 'SEARCH_UNAVAILABLE' });
  }
});


/**
 * GET /api/users/me/activity
 * Recent activity feed derived from Gig + GigBid tables.
 * Returns a chronological list of user actions (gig posted, bid placed, bid accepted, gig completed).
 */
router.get('/me/activity', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const limit = Math.min(parseInt(req.query.limit) || 10, 50);

    // 1. Gigs posted by user
    const { data: gigsPosted } = await require('../services/gigSides').withoutRequests(supabaseAdmin
      .from('Gig')
      .select('id, title, status, created_at'))
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    // 2. Bids placed by user
    const { data: bidsPlaced } = await supabaseAdmin
      .from('GigBid')
      .select('id, gig_id, bid_amount, status, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    // 3. Gigs assigned to user (accepted bids)
    const { data: gigsAccepted } = await supabaseAdmin
      .from('Gig')
      .select('id, title, accepted_at')
      .eq('accepted_by', userId)
      .not('accepted_at', 'is', null)
      .order('accepted_at', { ascending: false })
      .limit(limit);

    // 4. Gigs completed (posted by user)
    const { data: gigsCompleted } = await supabaseAdmin
      .from('Gig')
      .select('id, title, owner_confirmed_at, updated_at')
      .eq('user_id', userId)
      .eq('status', 'completed')
      .order('updated_at', { ascending: false })
      .limit(limit);

    // Build unified activity list
    const activities = [];

    for (const g of (gigsPosted || [])) {
      activities.push({
        id: `gig-posted-${g.id}`,
        type: 'gig_posted',
        icon: '📝',
        text: `You posted a new gig${g.title ? `: ${g.title}` : ''}`,
        timestamp: g.created_at,
        gig_id: g.id,
      });
    }

    for (const b of (bidsPlaced || [])) {
      activities.push({
        id: `bid-placed-${b.id}`,
        type: 'bid_placed',
        icon: '💰',
        text: `You placed a bid${b.bid_amount ? ` of $${b.bid_amount}` : ''} on a gig`,
        timestamp: b.created_at,
        gig_id: b.gig_id,
      });
    }

    for (const g of (gigsAccepted || [])) {
      activities.push({
        id: `bid-accepted-${g.id}`,
        type: 'bid_accepted',
        icon: '🎉',
        text: `Your bid was accepted${g.title ? ` for: ${g.title}` : ''}`,
        timestamp: g.accepted_at,
        gig_id: g.id,
      });
    }

    for (const g of (gigsCompleted || [])) {
      activities.push({
        id: `gig-completed-${g.id}`,
        type: 'gig_completed',
        icon: '✅',
        text: `Your gig was completed${g.title ? `: ${g.title}` : ''}`,
        timestamp: g.owner_confirmed_at || g.updated_at,
        gig_id: g.id,
      });
    }

    // Sort by timestamp descending, add human-readable time_ago
    activities.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    const trimmed = activities.slice(0, limit);

    const now = new Date();
    for (const a of trimmed) {
      const diff = now - new Date(a.timestamp);
      const mins = Math.floor(diff / 60000);
      const hours = Math.floor(diff / 3600000);
      const days = Math.floor(diff / 86400000);
      if (mins < 1) a.time_ago = 'just now';
      else if (mins < 60) a.time_ago = `${mins} minute${mins > 1 ? 's' : ''} ago`;
      else if (hours < 24) a.time_ago = `${hours} hour${hours > 1 ? 's' : ''} ago`;
      else if (days < 7) a.time_ago = `${days} day${days > 1 ? 's' : ''} ago`;
      else a.time_ago = new Date(a.timestamp).toLocaleDateString();
    }

    res.json({ activities: trimmed });
  } catch (err) {
    logger.error('Activity fetch error:', err);
    res.status(500).json({ error: 'Failed to load activity' });
  }
});

/**
 * POST /api/users/me/signals
 * Receive batched implicit view signals for affinity scoring.
 * Body: { signals: [{ gig_id, category, dwell_ms, timestamp }] }
 */
router.post('/me/signals', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { signals } = req.body;

    if (!Array.isArray(signals) || signals.length === 0) {
      return res.status(400).json({ error: 'signals array is required' });
    }

    // Cap batch size to prevent abuse
    const batch = signals.slice(0, 50);
    let processed = 0;

    for (const signal of batch) {
      const { category, dwell_ms } = signal;
      if (!category || typeof category !== 'string') continue;
      const dwell = Number(dwell_ms);
      if (!Number.isFinite(dwell)) continue;

      if (dwell > 10000) {
        // Positive signal: user spent >10s reading this task
        affinityService.recordInteraction(userId, category, 'view').catch(() => {});
        processed++;
      } else if (dwell < 3000) {
        // Quick-back: log but don't count as a view
        logger.debug('Quick-back signal', { userId, category, dwell_ms: dwell });
      }
    }

    return res.json({ processed });
  } catch (err) {
    logger.error('Signals endpoint error', { error: err.message });
    return res.status(500).json({ error: 'Failed to process signals' });
  }
});

// Preview as: whether that audience could open the profile and see where its owner lives.
const { previewProfileAccess, namesAsPreviewed } = require('../utils/profilePreview');

// GET /id/:id and /username/:username once the person is found: the profile as this viewer may see it, or, for the
// owner's `?as=`, as that audience would (PRF CONTRACT.md SRV-1).
async function sendPublicProfile(req, res, userData, localProfileRouteMatch) {
  const { previewAudience, PREVIEW_VIEWER_ID } = require('../utils/profilePreview');
  const preview = previewAudience(req, userData.id);
  if (preview.refusal) return res.status(preview.refusal.status).json(preview.refusal.body);
  const audience = preview.audience;
  const previewed = audience ? { preview_as: audience } : {};
  // SPEC rule 4.7 (services/profilePage/oldReads.js): a signed-out caller gets no more than the person's main link
  // shows, once they saved its parts. Read beside everything else; settled here so a failure is never unhandled.
  const linkRule = require('../services/profilePage/oldReads');
  const linkParts = linkRule.appliesTo(req, audience)
    ? linkRule.savedLinkParts(userData.id).then((parts) => ({ parts }), (error) => ({ error }))
    : null;

  // A preview reads as someone who isn't the owner: signed out for `anyone`, a stand-in signed-in viewer otherwise.
  const viewerId = audience ? (audience === 'anyone' ? null : PREVIEW_VIEWER_ID) : (req.user?.id || null);
  const isOwnProfile = !audience && viewerId === userData.id;
  const profileVisibility = userData.profile_visibility || 'public';
  const previewAccess = audience ? await previewProfileAccess(audience, userData, localProfileRouteMatch) : null;
  let canAccess;
  if (previewAccess) canAccess = previewAccess.canOpen;
  else if (localProfileRouteMatch) canAccess = await canAccessLegacyLocalProfileRoute(localProfileRouteMatch, viewerId, userData);
  else canAccess = await canAccessPublicUserProfile(viewerId, userData.id, profileVisibility);
  if (!canAccess) {
    return res.status(403).json({ error: 'This profile is private', ...previewed });
  }
  const publicUserData = await withLocalProfileNameForViewer(
    applyLocalProfilePublicOverlay(userData, localProfileRouteMatch), userData, viewerId, localProfileRouteMatch);

  // Compute live gig counts + fetch skills in parallel
  const [postedRes, skillsRes] = await Promise.allSettled([
    require('../services/gigSides').openToAll(supabaseAdmin.from('Gig').select('id', { count: 'exact', head: true })).eq('user_id', userData.id),
    supabaseAdmin.from('UserSkill').select('skill_name').eq('user_id', userData.id).order('display_order', { ascending: true }),
  ]);

  const gigsPosted = postedRes.status === 'fulfilled' ? (postedRes.value.count || 0) : 0;
  const profileSkills = skillsRes.status === 'fulfilled' ? (skillsRes.value.data || []) : [];

  // Fetch reviews for this user
  // The average is the account's own, over all its reviews (update_user_rating), not over the few listed here.
  let reviews = [];
  let reviewCount = 0;

  try {
    const { REVIEW_COLUMNS } = require('../utils/reviewColumns');
    // Nobody reads the reviews of someone they blocked, or who blocked them. Read beside the reviews; awaited below.
    const blockedRead = audience ? Promise.resolve(new Set()) : require('../services/blockService').blockedUserIds(viewerId);
    blockedRead.catch(() => {});
    const { data: reviewRows, count: revCount, error: reviewsError } = await supabaseAdmin
      .from('Review')
      .select(REVIEW_COLUMNS, { count: 'exact' })
      .eq('reviewee_id', userData.id)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(20);
    // The count is the account's own, whoever reads: it stands when the blocks can't be read and no review is listed.
    // When the reviews themselves can't be read it is the count the account carries (update_user_rating keeps it).
    reviewCount = reviewsError ? (Number(publicUserData.review_count) || 0) : (revCount || 0);
    if (reviewsError) throw new Error(reviewsError.message);
    const blocked = await blockedRead;
    const reviewData = (reviewRows || []).filter((r) => !blocked.has(r.reviewer_id));

    if (reviewData && reviewData.length > 0) {
      const { loadChatPeople, reviewerRow } = require('../services/chatPeople');
      const reviewerIds = [...new Set(reviewData.map(r => r.reviewer_id))];
      const [{ data: reviewers }, people] = await Promise.all([
        supabaseAdmin
          .from('User')
          .select('id, username, name, first_name, last_name, profile_picture_url')
          .in('id', reviewerIds),
        loadChatPeople(reviewerIds),
      ]);

      // A writer goes by their Local Profile, as on their posts and comments (services/chatPeople.js).
      const reviewerMap = {};
      (reviewers || []).forEach(u => { reviewerMap[u.id] = reviewerRow(u, people); });

      reviews = reviewData.map(r => ({
        ...r,
        reviewer_name: reviewerMap[r.reviewer_id]?.name ||
                       reviewerMap[r.reviewer_id]?.first_name ||
                       chosenUsernameOrNull(reviewerMap[r.reviewer_id]?.username) || 'Anonymous',
        reviewer_avatar: reviewerMap[r.reviewer_id]?.profile_picture_url || null,
        reviewer_username: chosenUsernameOrNull(reviewerMap[r.reviewer_id]?.username),
      }));
    }
  } catch (reviewErr) {
    logger.warn('Could not fetch reviews', { error: reviewErr.message });
  }

  // Rule 4.7's reviewer wording needs each review's job; read it beside the last batch, not after it.
  const linkLimit = linkParts && linkParts.then(async (saved) => (saved.parts
    ? { parts: saved.parts, roles: await linkRule.reviewRoles(userData.id, reviews, saved.parts) }
    : saved)).catch((error) => ({ error }));
  const { profileContributions } = require('../services/profileContributions');
  const [residency, showArea, contributions] = await Promise.all([
    getPublicResidencySummary(userData.id, viewerId),
    previewAccess ? previewAccess.seesArea : canSeeProfileArea(viewerId, userData),
    profileContributions(userData.id),
  ]);

  const body = {
    id: publicUserData.id,
    username: publicUserData.username,
    usernameIsGenerated: isMadeUpUsername(publicUserData.username, publicUserData.email),
    firstName: publicUserData.first_name,
    lastName: publicUserData.last_name,
    email: isOwnProfile || publicUserData.show_email ? publicUserData.email : null,
    phoneNumber: isOwnProfile || publicUserData.show_phone ? publicUserData.phone_number : null,
    phone_number: isOwnProfile || publicUserData.show_phone ? publicUserData.phone_number : null,
    name: publicUserData.name,
    bio: publicUserData.bio,
    tagline: publicUserData.tagline,
    // Shown to everyone who sees the bio (utils/profilePrompts.js).
    prompts: serializeProfilePrompts(publicUserData.profile_prompts),
    avatar_url: publicUserData.profile_picture_url,
    profile_picture_url: publicUserData.profile_picture_url,
    profilePicture: publicUserData.profile_picture_url,
    city: showArea ? publicUserData.city : null,
    state: showArea ? publicUserData.state : null,
    accountType: publicUserData.account_type,
    verified: publicUserData.verified,
    residency: showArea ? residency : { ...residency, city: null, state: null },
    profileVisibility,
    profile_visibility: profileVisibility,
    showEmail: publicUserData.show_email || false,
    show_email: publicUserData.show_email || false,
    showPhone: publicUserData.show_phone || false,
    show_phone: publicUserData.show_phone || false,
    created_at: publicUserData.created_at,
    gigs_posted: gigsPosted,
    // Tasks done as the worker (User's own counter), not the person's posted tasks that got done.
    gigs_completed: publicUserData.gigs_completed || 0,
    no_show_count: publicUserData.no_show_count || 0,
    late_cancel_count: publicUserData.late_cancel_count || 0,
    reliability_score: publicUserData.reliability_score ?? null,
    average_rating: Number(publicUserData.average_rating) || 0,
    review_count: reviewCount,
    followers_count: publicUserData.followers_count || 0,
    reviews: reviews,
    socialLinks: publicUserData.social_links || {},
    skills: (profileSkills || []).map(s => s.skill_name),
    // Support Trains helped, plans hosted, Helpful marks (services/profileContributions.js); null if unreadable.
    contributions,
    ...previewed,
  };
  if (linkLimit) {
    const saved = await linkLimit;
    if (saved.error) throw saved.error;
    if (saved.parts) return res.json(linkRule.limitPublicProfile(body, saved.parts, saved.roles));
  }
  return res.json(body);
}

/**
 * GET /api/users/id/:id
 * Get full public profile by user UUID
 */
router.get('/id/:id', optionalAuth, namesAsPreviewed, async (req, res) => {
  try {
    const { id } = req.params;

    const userResult = await supabaseAdmin
      .from('User')
      .select(PUBLIC_USER_PROFILE_SELECT)
      .eq('id', id)
      .maybeSingle();
    if (userResult.error && !isNotAnIdError(userResult.error)) throw userResult.error;

    let userData = userResult.data || null;
    let localProfileRouteMatch = null;

    if (!userData) {
      localProfileRouteMatch = await getLocalProfileByLegacyRouteId(id);
      if (localProfileRouteMatch?.user_id) {
        const localUserResult = await supabaseAdmin
          .from('User')
          .select(PUBLIC_USER_PROFILE_SELECT)
          .eq('id', localProfileRouteMatch.user_id)
          .maybeSingle();
        if (localUserResult.error) throw localUserResult.error;
        userData = localUserResult.data || null;
      }
    }

    if (!userData || await isUnpublishedBusiness(userData.id)) {
      return res.status(404).json({ error: 'User not found' });
    }

    return await sendPublicProfile(req, res, userData, localProfileRouteMatch);
  } catch (err) {
    logger.error('Public profile fetch by ID error', { error: err.message, errorCode: err.code || null, id: req.params.id });
    res.status(503).json(PROFILE_UNAVAILABLE_REPLY);
  }
});

/**
 * GET /api/users/:id/stats
 * Get user stats (gigs, earnings, rating) for profile. Authenticated user may only fetch own stats.
 */
router.get('/:id/stats', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (req.user.id !== id) {
      return res.status(403).json({ error: 'Can only fetch your own stats' });
    }
    const userId = id;
    const earningsService = require('../services/earningsService');

    const [postedRes, userRow, earningsResult, walletRes] = await Promise.allSettled([
      require('../services/gigSides').withoutRequests(supabaseAdmin.from('Gig').select('id', { count: 'exact', head: true })).eq('user_id', userId),
      supabaseAdmin.from('User').select('average_rating, review_count, gigs_completed').eq('id', userId).single(),
      earningsService.getEarningsForUser(userId, null, null),
      supabaseAdmin.from('Wallet').select('lifetime_received').eq('user_id', userId).maybeSingle(),
    ]);

    const gigsPosted = postedRes.status === 'fulfilled' ? (postedRes.value?.count ?? 0) : 0;
    const userData = userRow.status === 'fulfilled' ? userRow.value?.data : null;
    const gigsCompleted = (userData?.gigs_completed != null) ? Number(userData.gigs_completed) : 0;
    const averageRating = userData?.average_rating ?? 0;
    const totalRatings = userData?.review_count ?? 0;

    const earningsCents = (earningsResult.status === 'fulfilled' && earningsResult.value)
      ? Number(earningsResult.value.total_earned ?? 0) || 0
      : 0;
    const lifetimeReceivedCents = (walletRes.status === 'fulfilled' && walletRes.value?.data)
      ? Number(walletRes.value.data.lifetime_received ?? 0) || 0
      : 0;
    const totalEarningsDollars = Math.round((Math.max(earningsCents, lifetimeReceivedCents) / 100) * 100) / 100;

    return res.json({
      total_gigs_posted: gigsPosted,
      total_gigs_completed: gigsCompleted,
      total_earnings: totalEarningsDollars,
      average_rating: averageRating,
      total_ratings: totalRatings,
    });
  } catch (err) {
    logger.error('User stats fetch error', { error: err.message, id: req.params.id });
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

/**
 * GET /api/users/:id/in-common
 * "You and <name>" on a profile (PRF CONTRACT.md SRV-1): connections, upcoming plans, Support Trains and skills the
 * viewer and this person share, only what the viewer may already see (services/profileInCommon.js). Nothing on your
 * own profile, across a block either way, or for a profile you can't open; 503 when something can't be read.
 */
router.get('/:id/in-common', verifyToken, async (req, res) => {
  const { inCommon, emptyInCommon } = require('../services/profileInCommon');
  try {
    const viewerId = req.user.id;
    const { data: target, error } = await supabaseAdmin
      .from('User')
      .select('id, profile_visibility')
      .eq('id', req.params.id)
      .maybeSingle();
    if (error && !isNotAnIdError(error)) throw error;
    if (!target || await isUnpublishedBusiness(target.id)) {
      return res.status(404).json({ error: 'User not found' });
    }
    if (target.id === viewerId) return res.json(emptyInCommon());

    // Block in the app (Relationship) or a profile block (UserProfileBlock), a personal block (UserBlock), or a
    // profile this viewer can't open (private, hidden from search, blocked by them).
    const blockService = require('../services/blockService');
    const [scopedBlock, personalBlock, canOpen] = await Promise.all([
      isScopedBlocked(viewerId, target.id, 'any'),
      blockService.isBlocked(viewerId, target.id),
      canAccessPublicUserProfile(viewerId, target.id, target.profile_visibility || 'public'),
    ]);
    if (scopedBlock || personalBlock || !canOpen) return res.json(emptyInCommon());

    return res.json(await inCommon(req.user, target.id));
  } catch (err) {
    logger.warn('Profile in-common unavailable', { error: err.message, errorCode: err.code || null, id: req.params.id });
    return res.status(503).json({
      error: 'What you have in common can\'t be loaded right now.',
      code: 'IN_COMMON_UNAVAILABLE',
    });
  }
});

// ============================================================
// GET /api/users/me/invite-progress
// Returns invite referral counts, unlocked features, and next unlock
// MUST be registered before the catch-all /:username route
// ============================================================
router.get('/me/invite-progress', verifyToken, async (req, res) => {
  try {
    const progress = await inviteRewardService.getInviteProgress(req.user.id);
    res.json(progress);
  } catch (err) {
    logger.error('Invite progress fetch error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch invite progress' });
  }
});

// Invite codes are redeemed through registerSchema, so they must survive its
// character class. Draw from an explicit alphanumeric alphabet with rejection
// sampling — 62 does not divide 256, so a plain modulo would bias the first
// 8 characters of the alphabet.
const INVITE_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const INVITE_CODE_LENGTH = 8;

function generateInviteCode() {
  const limit = 256 - (256 % INVITE_CODE_ALPHABET.length);
  let code = '';
  while (code.length < INVITE_CODE_LENGTH) {
    for (const byte of crypto.randomBytes(INVITE_CODE_LENGTH)) {
      if (byte >= limit) continue;
      code += INVITE_CODE_ALPHABET[byte % INVITE_CODE_ALPHABET.length];
      if (code.length === INVITE_CODE_LENGTH) break;
    }
  }
  return code;
}

// The link a person shares to invite someone, on this deployment's web address
// (pantopus.com in production, like Plans links), so staging and local links open their own site.
function inviteUrl(code) {
  const base = (process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');
  return `${base}/join/${code}`;
}

// Credit the inviter whose link a new account signed up with. A person's link is
// their stable code row (referred_user_id null); everyone who joins with it gets a
// row of their own, so one link credits each person it brings in and keeps working.
// A code its first joiner used up before this change still names its inviter.
// Never throws: a missed credit must not fail sign-up.
async function creditReferralJoin(userId, code) {
  try {
    // A creator's code (services/creatorLinks.js) is found in any letter case; everyone's own codes are exact.
    // Required here, not at the top: the privacy gate allowlists a line above by its number.
    const creatorLinks = require('../services/creatorLinks');
    const link = await creatorLinks.findReferralLink(code, 'referrer_id, source');
    if (!link || link.referrer_id === userId) return;

    const { data: credited, error: creditedErr } = await supabaseAdmin
      .from('UserReferral')
      .select('id')
      .eq('referred_user_id', userId)
      .limit(1);
    if (creditedErr) throw creditedErr;
    if (credited?.length) return;

    // invite_code is unique, so the joiner's row carries a fresh code nobody shares.
    for (let attempt = 0; attempt < 2; attempt++) {
      const { error } = await supabaseAdmin.from('UserReferral').insert({
        referrer_id: link.referrer_id,
        invite_code: generateInviteCode(),
        referred_user_id: userId,
        converted_at: new Date().toISOString(),
        // Joined through a creator's code: the founder's creator sales report counts these.
        source: link.source === creatorLinks.CREATOR_SOURCE ? creatorLinks.CREATOR_JOIN_SOURCE : 'join_link',
      });
      if (!error) {
        inviteRewardService.forgetInviteProgress(link.referrer_id);
        logger.info('Referral conversion recorded', { userId, referrerId: link.referrer_id });
        return;
      }
      if (error.code !== '23505') throw error;
    }
    throw new Error('invite code collision after retry');
  } catch (err) {
    logger.warn('Failed to record referral conversion', { error: err.message, userId });
  }
}

// ============================================================
// GET /api/users/me/invite-code
// Returns the user's stable invite code (creates one if needed)
// MUST be registered before the catch-all /:username route
// ============================================================
router.get('/me/invite-code', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;

    // Check for existing referral row
    const { data: existing } = await supabaseAdmin
      .from('UserReferral')
      .select('invite_code')
      .eq('referrer_id', userId)
      .is('referred_user_id', null)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (existing) {
      return res.json({
        invite_code: existing.invite_code,
        invite_url: inviteUrl(existing.invite_code),
      });
    }

    // Generate a new 8-char alphanumeric code.
    // NOTE: base64url includes '-' and '_', which registerSchema's
    // Joi.string().alphanum() rejects — an 8-char code drew a non-alphanumeric
    // character ~22% of the time ((62/64)^8 = 0.776), and redeeming it 400'd.
    const invite_code = generateInviteCode();

    const { error: insertErr } = await supabaseAdmin
      .from('UserReferral')
      .insert({
        referrer_id: userId,
        invite_code,
        source: 'post_transaction',
      });

    if (insertErr) {
      // Rare collision — retry once
      if (insertErr.code === '23505') {
        const retry_code = generateInviteCode();
        const { error: retryErr } = await supabaseAdmin
          .from('UserReferral')
          .insert({
            referrer_id: userId,
            invite_code: retry_code,
            source: 'post_transaction',
          });
        if (retryErr) {
          logger.error('Failed to create invite code after retry', { error: retryErr.message, userId });
          return res.status(500).json({ error: 'Failed to generate invite code' });
        }
        return res.json({
          invite_code: retry_code,
          invite_url: inviteUrl(retry_code),
        });
      }
      logger.error('Failed to create invite code', { error: insertErr.message, userId });
      return res.status(500).json({ error: 'Failed to generate invite code' });
    }

    res.json({
      invite_code,
      invite_url: inviteUrl(invite_code),
    });
  } catch (err) {
    logger.error('invite-code error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================================
// GET /api/users/me/monthly-receipt
// Returns the stored receipt, or computes on-demand mid-month
// (and again for one stored before it counted every kind of payment)
// MUST be registered before the catch-all /:username route
// ============================================================
router.get('/me/monthly-receipt', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const year = parseInt(req.query.year, 10);
    const month = parseInt(req.query.month, 10);

    if (!year || !month || month < 1 || month > 12) {
      return res.status(400).json({ error: 'Valid year and month (1-12) query params required' });
    }

    // Try stored receipt first
    const { data: stored } = await supabaseAdmin
      .from('MonthlyReceipt')
      .select('receipt, created_at')
      .eq('user_id', userId)
      .eq('year', year)
      .eq('month', month)
      .maybeSingle();

    const { computeMonthlyReceipt, VERSION } = require('../services/monthlyReceiptService');
    if (stored?.receipt?.version === VERSION) {
      return res.json(stored.receipt);
    }

    // Not stored yet — compute on-demand (e.g. mid-month or job hasn't run)
    const receipt = await computeMonthlyReceipt(userId, year, month);
    res.json(receipt);
  } catch (err) {
    logger.error('monthly-receipt error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================================
// GET /api/users/public/join/:code
// Public endpoint — look up a referral invite code (no auth)
// MUST be registered before the catch-all /:username route
// ============================================================
router.get('/public/join/:code', async (req, res) => {
  try {
    const { code } = req.params;

    if (!code || code.length < 6 || code.length > 12) {
      return res.json({ valid: false });
    }

    const creatorLinks = require('../services/creatorLinks');
    const referral = await creatorLinks.findReferralLink(code, 'id, referrer_id, invite_code, source');

    if (!referral) {
      return res.json({ valid: false });
    }

    // Fetch referrer info
    const { data: referrer } = await supabaseAdmin
      .from('User')
      .select('id, name, first_name, username, profile_picture_url')
      .eq('id', referral.referrer_id)
      .single();

    // Whoever opens the link sees the inviter as neighbors do: by their Local Profile's name and photo, a business (or
    // anyone without one) by the account (services/chatPeople.js).
    const { loadChatPeople, chatPersonRow } = require('../services/chatPeople');
    const shownReferrer = referrer ? chatPersonRow(referrer, await loadChatPeople([referrer.id])) : null;
    const referrerName = shownReferrer?.name || shownReferrer?.first_name || chosenUsernameOrNull(shownReferrer?.username) || 'Someone';

    res.json({
      valid: true,
      referrer_name: referrerName,
      referrer_avatar: shownReferrer?.profile_picture_url || null,
      code: referral.invite_code,
      // A creator's code (the Christmas card pages' store button carries only these through an install).
      ...(referral.source === creatorLinks.CREATOR_SOURCE ? { creator: true } : {}),
    });
  } catch (err) {
    logger.error('public join lookup error', { error: err.message, errorCode: req.params.code });
    res.status(500).json({ valid: false });
  }
});

/**
 * GET /api/users/:username
 * Get public profile by username
 */
router.get('/:username', optionalAuth, namesAsPreviewed, async (req, res) => {
  try {
    const { username } = req.params;

    const { data: userData, error } = await supabaseAdmin
      .from('User')
      .select('id, username, name, first_name, middle_name, last_name, bio, profile_prompts, city, state, profile_picture_url, created_at, profile_visibility, account_type')
      .eq('username', username)
      .maybeSingle();
    if (error) throw error;

    if (!userData || await isUnpublishedBusiness(userData.id)) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Preview as (utils/profilePreview.js), as on GET /id/:id.
    const { previewAudience, PREVIEW_VIEWER_ID } = require('../utils/profilePreview');
    const preview = previewAudience(req, userData.id);
    if (preview.refusal) return res.status(preview.refusal.status).json(preview.refusal.body);
    const audience = preview.audience;
    const previewed = audience ? { preview_as: audience } : {};
    // SPEC rule 4.7, as in sendPublicProfile.
    const linkRule = require('../services/profilePage/oldReads');
    const linkParts = linkRule.appliesTo(req, audience)
      ? linkRule.savedLinkParts(userData.id).then((parts) => ({ parts }), (error) => ({ error }))
      : null;
    const viewerId = audience ? (audience === 'anyone' ? null : PREVIEW_VIEWER_ID) : (req.user?.id || null);
    const profileVisibility = userData.profile_visibility || 'public';
    const previewAccess = audience ? await previewProfileAccess(audience, userData, null) : null;
    if (!(previewAccess ? previewAccess.canOpen : await canAccessPublicUserProfile(viewerId, userData.id, profileVisibility))) {
      return res.status(403).json({ error: 'This profile is private', ...previewed });
    }
    const shownUser = await withLocalProfileNameForViewer(userData, userData, viewerId);
    const { profileContributions } = require('../services/profileContributions');
    const [showArea, contributions] = await Promise.all([
      previewAccess ? previewAccess.seesArea : canSeeProfileArea(viewerId, userData),
      profileContributions(userData.id),
    ]);

    let user = {
      id: shownUser.id,
      username: shownUser.username,
      name: shownUser.name,
      firstName: shownUser.first_name,
      middleName: shownUser.middle_name,
      lastName: shownUser.last_name,
      bio: shownUser.bio,
      prompts: serializeProfilePrompts(shownUser.profile_prompts),
      city: showArea ? shownUser.city : null,
      state: showArea ? shownUser.state : null,
      profile_picture_url: shownUser.profile_picture_url,
      memberSince: shownUser.created_at,
      profile_visibility: profileVisibility,
      contributions,
    };
    if (linkParts) {
      const saved = await linkParts;
      if (saved.error) throw saved.error;
      if (saved.parts) user = linkRule.limitLegacyUser(user, saved.parts);
    }
    res.json({ user, ...previewed });
  } catch (err) {
    logger.error('Public profile fetch error', { error: err.message, errorCode: err.code || null, username: req.params.username });
    res.status(503).json(PROFILE_UNAVAILABLE_REPLY);
  }
});

// The same words whether or not the address has an account, or is confirmed already.
const RESEND_VERIFICATION_REPLY = {
  message: 'If this address still needs confirming, a new link is on its way. Already confirmed? Just sign in.',
};

/** A confirmation link as its account's record keeps it once used: enough to know it again, never the link itself. */
const usedLinkMark = (tokenHash) => crypto.createHash('sha256').update(`email-link:${tokenHash}`).digest('hex').slice(0, 32);

/**
 * True when this very link already confirmed an address: pressed twice, or opened by a mail program first. Known by the
 * link alone, since the phones send nothing else; whoever has it is the one it was sent to.
 */
async function linkAlreadyConfirmed(email, tokenHash) {
  if (!tokenHash) return false;
  const { data: used } = await supabaseAdmin.from('AuthSecurityEvent').select('user_id')
    .eq('type', 'email_link_used').eq('meta->>link', usedLinkMark(tokenHash))
    .gte('created_at', new Date(Date.now() - 30 * 86400000).toISOString()).limit(1);
  if (!used?.[0]?.user_id) return false;
  const { data: account } = await supabaseAdmin.from('User').select('email').eq('id', used[0].user_id).eq('verified', true).maybeSingle();
  return Boolean(account) && (!email || String(account.email).toLowerCase() === String(email).trim().toLowerCase());
}

/**
 * POST /api/users/resend-verification
 * Resend an email-verification link via our own SMTP. Uses a magiclink token
 * (doesn't require password) which, when clicked, also confirms the email.
 */
router.post('/resend-verification', resendVerificationLimiters.network, validate(resendVerificationSchema), resendVerificationLimiters.email, async (req, res) => {
  const email = req.body?.email;

  try {
    if (!(await emailService.checkDeliveryAvailability()).available) {
      return res.status(503).json({
        code: 'EMAIL_UNAVAILABLE',
        error: 'Email delivery is temporarily unavailable. Please try again later.',
      });
    }
    const { data: existingUser, error: lookupError } = await supabaseAdmin
      .from('User')
      .select('id, verified')
      .eq('email', email)
      .maybeSingle();

    if (lookupError) {
      logger.warn('Resend verification: user lookup failed', { email, error: lookupError.message });
      return res.json(RESEND_VERIFICATION_REPLY);
    }

    if (!existingUser || existingUser.verified === true) {
      logger.info('Resend verification skipped for missing or already verified user', {
        email,
        found: Boolean(existingUser),
        verified: existingUser?.verified === true,
      });
      return res.json(RESEND_VERIFICATION_REPLY);
    }

    if (await authLinkSentRecently(email)) {
      logger.info('Resend verification: a link was just sent; not sending another', { userId: existingUser.id });
      return res.json(RESEND_VERIFICATION_REPLY);
    }

    // Stays quiet either way: the answer never says whether the address has an account.
    await sendNewConfirmation(req, email, existingUser.id);

    res.json(RESEND_VERIFICATION_REPLY);
  } catch (err) {
    logger.error('Resend verification error', { error: err.message, email });
    res.json(RESEND_VERIFICATION_REPLY);
  }
});

/**
 * POST /api/users/verify-email
 * Verify email using Supabase OTP token hash (link-based) or OTP code.
 */
router.post('/verify-email', verifyEmailNetworkLimiter, validate(verifyEmailSchema), verifyEmailCodeLimiter, async (req, res) => {
  try {
    const { tokenHash, token, email, type = 'signup' } = req.body;
    logger.info('Email verification attempt', {
      type,
      hasEmail: Boolean(email),
      hasTokenHash: Boolean(tokenHash),
      hasToken: Boolean(token),
    });

    if (!tokenHash && (!token || !email)) {
      return res.status(400).json({
        error: 'Email and code are required when tokenHash is not provided',
      });
    }

    let verifyPayload;
    if (tokenHash) {
      verifyPayload = {
        type,
        token_hash: tokenHash,
      };
    } else {
      verifyPayload = {
        type,
        token,
        email,
      };
    }

    const authClient = createAuthClient();
    let { data, error } = await authClient.auth.verifyOtp(verifyPayload);
    // Resent links are minted as `magiclink` (see /resend-verification) while
    // the original sign-up link is `signup`; native clients only know the
    // hashed token, so accept either purpose for a hashed token.
    if (error && tokenHash && (type === 'signup' || type === 'magiclink') && !authSessionService.isAuthServiceBusy(error)) {
      const alternateType = type === 'signup' ? 'magiclink' : 'signup';
      const retry = await authClient.auth.verifyOtp({ type: alternateType, token_hash: tokenHash });
      if (!retry.error) {
        logger.info('Email verification accepted with alternate link type', { type, alternateType });
        ({ data, error } = retry);
      } else if (authSessionService.isAuthServiceBusy(retry.error)) {
        // The other link type may be the right one: it wasn't checked.
        error = retry.error;
      }
    }
    // Supabase's verify limit is shared by everyone on hosted (one server address). A refused or
    // unanswered check didn't use the link, so don't call it invalid.
    if (authSessionService.isAuthServiceBusy(error)) {
      logger.error('Email verification failed - Supabase Auth refused or unreachable', {
        type,
        status: error.status,
        errorCode: error.code,
        error: error.message,
      });
      return res.status(503).json({
        error: `Email confirmation is busy right now. Your ${tokenHash ? 'link' : 'code'} still works: please try again in a minute.`,
        code: 'AUTH_BUSY',
      });
    }
    // Pressed a second time: the address is confirmed, so nothing went wrong.
    if (error && tokenHash && await linkAlreadyConfirmed(email, tokenHash)) {
      return res.json({ message: 'Your email is already confirmed. You can sign in.', verified: true, alreadyVerified: true });
    }
    if (error) {
      logger.warn('Email verification failed', {
        error: error.message,
        type,
        hasTokenHash: Boolean(tokenHash),
        hasToken: Boolean(token),
      });
      // Only a refused link or code counts toward the limits above.
      res.locals.verifyEmailRefused = true;
      return res.status(400).json({
        error: tokenHash
          ? "This link was used already, is too old, or a newer one took its place. If you've confirmed your address, just sign in."
          : "That code isn't right, or it is too old. Ask for a new one.",
        code: tokenHash ? 'LINK_NOT_GOOD' : 'CODE_NOT_GOOD',
      });
    }

    const verifiedUserId = data?.user?.id || null;
    if (verifiedUserId) {
      const { error: syncErr } = await supabaseAdmin
        .from('User')
        .update({
          verified: true,
          updated_at: new Date().toISOString(),
        })
        .eq('id', verifiedUserId);

      if (syncErr) {
        logger.warn('Email verified but user.verified sync failed', {
          userId: verifiedUserId,
          error: syncErr.message,
        });
      }
      if (tokenHash) {
        await authSessionService.recordSecurityEvent({ userId: verifiedUserId, type: 'email_link_used', req, meta: { link: usedLinkMark(tokenHash) } });
      }
    }

    // verifyOtp may establish a session we never return to the client; drop it so the link isn't a login shortcut.
    await revokeSessionByAccessToken(data?.session?.access_token, {
      source: 'verify_email',
      userId: verifiedUserId,
    });

    return res.json({
      message: 'Email verified successfully. You can now sign in.',
      verified: true,
    });
  } catch (err) {
    logger.error('Email verification error', { error: err.message });
    return res.status(500).json({ error: 'Failed to verify email' });
  }
});

/**
 * POST /api/users/mail-code  { mail_id, token, code, email?, device? }
 * Sign in with the one-time code a letter's or card's page asked for (POST /api/mailbox/claim/:mailId/code): the code
 * proves the address the letter was sent to (by link, the address typed), so the person is signed in with that
 * address's account, made now when it has none (no password, no name: the app asks for a name, and "Forgot password"
 * or another code signs them in again). The letter's link must still be good; the claim itself is POST
 * /api/mailbox/claim/:mailId, which checks the address as for any account. A wrong, used or replaced code answers 400
 * CODE_WRONG, one older than 10 minutes 400 CODE_EXPIRED, and after 5 tries at one code (the 5th wrong) 400
 * CODE_STOPPED until a new code is sent. Answers like /login, with `newAccount`.
 */
router.post('/mail-code', mailCodeNetworkLimiter, validate(mailCodeSchema), mailCodeLetter, mailCodeLetterLimiters, authRouteDpop(), async (req, res) => {
  const { mail_id: mailId, code } = req.body;
  const address = res.locals.mailCodeAddress;
  const wrongCode = () => {
    res.locals.mailCodeRefused = true;
    return res.status(400).json({ error: 'That code didn’t work. Check the newest email from Pantopus, or send a new code.', code: 'CODE_WRONG' });
  };
  // A code that has already stopped is refused without asking Supabase Auth: it counts per network, but not toward the
  // letter's and address's hourly tries, which the person's next code needs.
  const expiredCode = ({ checked }) => {
    res.locals.mailCodeRefused = true;
    if (!checked) res.locals.mailCodeUnchecked = true;
    return res.status(400).json({ error: 'That code has expired. Send a new one.', code: 'CODE_EXPIRED' });
  };
  const stoppedCode = ({ checked }) => {
    res.locals.mailCodeRefused = true;
    if (!checked) res.locals.mailCodeUnchecked = true;
    return res.status(400).json({ error: 'This code has stopped working after too many wrong tries. Send a new code.', code: 'CODE_STOPPED' });
  };
  try {
    // A code takes 5 tries, counted for the address across every link and network (services/mailClaimCode). An
    // address never sent a code has nothing to try: the same answer as a wrong code. One sent too long ago has expired.
    const turn = await mailClaimCode.takeTry({ address, mailId, req });
    if (turn.noCode) return wrongCode();
    if (turn.expired) return expiredCode({ checked: false });
    if (turn.stopped) return stoppedCode({ checked: false });

    const authClient = createAuthClient();
    const { data, error } = await authClient.auth.verifyOtp({ email: address, token: code, type: 'email' });
    if (authSessionService.isAuthServiceBusy(error)) {
      logger.error('Mail code check failed - Supabase Auth refused or unreachable', { status: error.status, errorCode: error.code });
      await mailClaimCode.giveBackTry(turn.tryId);
      return res.status(503).json({ error: 'Sign-in is busy right now. Your code still works: try again in a minute.', code: 'AUTH_BUSY' });
    }
    if (error || !data?.session?.access_token || !data?.user?.id) {
      // The last try was wrong: the code stops working everywhere, Supabase Auth's own check included.
      if (turn.tryNumber >= mailClaimCode.TRIES_PER_CODE) {
        await mailClaimCode.stopCode(address, turn.userId);
        return stoppedCode({ checked: true });
      }
      return wrongCode();
    }
    const { session, user } = data;
    const userId = user.id;

    // An address nobody had proven (an unused code made its account, or a sign-up form nobody confirmed) may carry a
    // password set by someone who never proved it. This code just proved it, so that password stops working: on every
    // accepted code, before the expiry check, since verifyOtp has already confirmed the address either way.
    if (codeJustConfirmed(user)) {
      let scrubError = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        ({ error: scrubError } = await supabaseAdmin.auth.admin.updateUserById(userId, { password: crypto.randomBytes(32).toString('base64url') }));
        if (!scrubError) break;
        await wait(300 * (attempt + 1));
      }
      if (scrubError) {
        logger.error('Mail code: clearing an unproven password failed', { userId, error: scrubError.message });
        await revokeSessionByAccessToken(session.access_token, { source: 'mail_code_scrub_failed', userId });
        return res.status(503).json({ error: 'Couldn’t sign you in just now. Try again in a moment.', code: 'AUTH_BUSY' });
      }
    }

    if (!mailClaimCode.codeIsFresh(user)) {
      await revokeSessionByAccessToken(session.access_token, { source: 'mail_code_expired', userId });
      return expiredCode({ checked: true });
    }

    const existing = await getOAuthProfileById(userId);
    const userData = await ensureOAuthUserProfile({ userId, email: user.email || address, meta: {}, source: 'mail_code' });
    if (!userData) {
      await revokeSessionByAccessToken(session.access_token, { source: 'mail_code_no_profile', userId });
      return res.status(503).json({ error: 'Couldn’t set up your account just now. Try again in a moment.', code: 'AUTH_BUSY' });
    }
    const newAccount = !existing;
    if (newAccount) {
      recordFunnelEvent('t1_account_created', { userId, anonId: null, meta: { provided_username: false, account_type: 'individual', source: 'mail_code' } });
    }
    logger.info('Mail code sign-in', { userId, mailId, newAccount });

    const bind = await safeHook('mail_code_bind', () => authDeviceService.bindAtIssue({
      userId,
      session,
      device: deviceFromBody(req),
      dpop: req.dpop || null,
      req,
      authMethod: 'email_code',
      context: 'interactive',
    }));

    applyAuthTransport(req, res, session.access_token, session.refresh_token, userId);
    const tokenFields = isCookieTransport(req) ? {} : {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresIn: session.expires_in,
      expiresAt: session.expires_at,
    };
    return res.json({
      message: 'Login successful',
      ...tokenFields,
      ...sessionFields(req, bind),
      newAccount,
      user: {
        id: userData.id,
        email: userData.email,
        username: userData.username,
        name: userData.name,
        firstName: userData.first_name,
        lastName: userData.last_name,
        role: userData.role,
        verified: true,
      },
    });
  } catch (err) {
    logger.error('Mail code sign-in error', { error: err.message, mailId });
    return res.status(500).json({ error: 'Couldn’t sign you in just now. Try again in a moment.' });
  }
});

// A reset or verification link sent within this window is a repeat of one request.
const AUTH_LINK_RESEND_COOLDOWN_MS = 60 * 1000;

/**
 * True when GoTrue sent this account a recovery or magic link in the last minute. A new link
 * would replace that one (GoTrue keeps one link token), so the email just sent would stop
 * working; a repeat (a re-sent request or a second tap) sends nothing new instead.
 */
async function authLinkSentRecently(email, { signUp = false } = {}) {
  try {
    const { data: account } = await supabaseAdmin.from('User').select('id').eq('email', email).maybeSingle();
    if (!account?.id) return false;
    const { data } = await supabaseAdmin.auth.admin.getUserById(account.id);
    // signUp: the link the sign-up itself sent counts too.
    return [data?.user?.recovery_sent_at, signUp ? data?.user?.confirmation_sent_at : null].some((at) => {
      const sentAt = Date.parse(at || '');
      return Number.isFinite(sentAt) && Date.now() - sentAt < AUTH_LINK_RESEND_COOLDOWN_MS;
    });
  } catch {
    return false;
  }
}

// The same words whether or not the address has an account.
const FORGOT_PASSWORD_REPLY = {
  message: 'Check your email. If this address has an account, a link to set a new password is on its way.',
};
const RESET_LINK_NOT_GOOD_REPLY = {
  error: 'This link was used already, or is too old. Ask for a new one.',
  code: 'RESET_LINK_NOT_GOOD',
};

/**
 * POST /api/users/forgot-password
 * Generate a recovery link via Supabase admin API and deliver it through
 * our own SMTP transport (branded template, better deliverability than
 * Supabase's shared mail sender).
 */
router.post('/forgot-password', forgotPasswordLimiters.network, validate(forgotPasswordSchema), forgotPasswordLimiters.email, async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({ error: 'Email is required' });
    }

    if (!(await emailService.checkDeliveryAvailability()).available) {
      return res.status(503).json({
        code: 'EMAIL_UNAVAILABLE',
        error: 'Email delivery is temporarily unavailable. Please try again later.',
      });
    }

    if (await authLinkSentRecently(email)) {
      logger.info('Forgot password: a reset link was just sent; not sending another', { email });
      return res.json(FORGOT_PASSWORD_REPLY);
    }

    const redirectTo = `${getAuthRedirectBaseUrl(req)}/reset-password`;

    const { data: linkData, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
      type: 'recovery',
      email,
      options: { redirectTo },
    });

    if (linkError) {
      // Most common cause: no user with this email. Stay quiet to prevent enumeration.
      logger.warn('Forgot password: generateLink failed', { email, error: linkError.message });
    } else {
      const hashedToken = linkData?.properties?.hashed_token;
      if (hashedToken) {
        const resetLink = buildPasswordResetUrl(req, hashedToken, email);
        const result = await emailService.sendPasswordResetEmail({ toEmail: email, resetLink });
        if (result?.success) {
          logger.info('Password reset email sent via app SMTP', { userId: linkData?.user?.id || null });
        } else {
          logger.error('Password reset email send failed', { userId: linkData?.user?.id || null, error: result?.error });
        }
      } else {
        logger.error('Forgot password: generateLink returned no hashed_token', { userId: linkData?.user?.id || null });
      }
    }

    // Always return same message to prevent email enumeration
    res.json(FORGOT_PASSWORD_REPLY);
  } catch (err) {
    logger.error('Password reset error', { error: err.message });
    res.json(FORGOT_PASSWORD_REPLY);
  }
});

// Supabase refused or didn't answer before the link was used: the same link works again later.
const RESET_BUSY_LINK_KEPT = 'Password reset is busy right now. Your link still works: please try again in a minute.';
// Supabase accepted the link (a link works once) but then couldn't take the new password.
const RESET_BUSY_LINK_USED = 'Password reset is busy right now. Please request a new reset link in a minute.';

/**
 * POST /api/users/reset-password
 * Reset password using recovery token (token_hash) or access token
 */
router.post('/reset-password', resetPasswordLimiter, validate(resetPasswordSchema), async (req, res) => {
  // Set once the new password is saved: a later failure must not say the link still works.
  let passwordChanged = false;
  try {
    const { token, newPassword } = req.body;
    const isJwtAccessToken = token.split('.').length === 3;
    let resetEmail = '';

    if (isJwtAccessToken) {
      const authClient = createAuthClient();
      const { data: userData, error: userError } = await authClient.auth.getUser(token);
      if (authSessionService.isAuthServiceBusy(userError)) {
        logger.error('Reset password failed - Supabase Auth refused or unreachable', { status: userError.status, error: userError.message });
        return res.status(503).json({ error: RESET_BUSY_LINK_KEPT, code: 'AUTH_BUSY' });
      }
      if (userError || !userData?.user?.id) {
        logger.warn('Reset password failed - invalid access token', { error: userError?.message });
        return res.status(400).json(RESET_LINK_NOT_GOOD_REPLY);
      }

      // SECURITY: this branch exists for the JWT a recovery link mints. It must
      // NOT accept an ordinary application access token: /password demands the
      // current password, so a bearer-only path to "set a new password" would
      // turn any stolen access token into a full account takeover — and, since
      // the reset hook below signs every device out and moves
      // `sessions_valid_after`, into a lockout of the real owner too.
      const recovery = await isRecoveryAccessToken(token);
      if (!recovery.ok) {
        logger.warn('Reset password refused - not a recovery session', {
          userId: userData.user.id,
          reason: recovery.reason,
          ip: req.ip,
        });
        return res.status(400).json(RESET_LINK_NOT_GOOD_REPLY);
      }

      const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(
        userData.user.id,
        { password: newPassword }
      );

      if (updateError) {
        logger.error('Reset password failed - admin update failed', { error: updateError.message });
        if (authSessionService.isAuthServiceBusy(updateError)) {
          return res.status(503).json({ error: RESET_BUSY_LINK_KEPT, code: 'AUTH_BUSY' });
        }
        return res.status(400).json({ error: 'Unable to reset password' });
      }
      passwordChanged = true;

      // Persistent login (design §6.3 /reset-password): everything is signed
      // out — GoTrue global sign-out, registry rows, devices, grants, push
      // tokens — and sessions_valid_after=now refuses older JWTs.
      await safeHook('password_reset', () => authDeviceService.onPasswordReset({
        userId: userData.user.id,
        accessToken: token,
        req,
      }));
      resetEmail = userData.user.email;
    } else {
      // Supabase verifyOtp for recovery + token_hash accepts only { type, token_hash }.
      // Including email causes: "Only the token_hash and type should be provided".
      const verifyPayload = {
        type: 'recovery',
        token_hash: token,
      };

      const authClient = createAuthClient();
      const { data: verifyData, error: verifyError } = await authClient.auth.verifyOtp(verifyPayload);
      const session = verifyData?.session;
      // Supabase's verify limit is shared by everyone on hosted (one server address); a refused
      // check didn't use the link.
      if (authSessionService.isAuthServiceBusy(verifyError)) {
        logger.error('Reset password failed - Supabase Auth refused or unreachable', { status: verifyError.status, error: verifyError.message });
        return res.status(503).json({ error: RESET_BUSY_LINK_KEPT, code: 'AUTH_BUSY' });
      }
      if (verifyError || !session?.access_token || !session?.refresh_token) {
        logger.warn('Reset password failed - verify otp failed', { error: verifyError?.message });
        return res.status(400).json(RESET_LINK_NOT_GOOD_REPLY);
      }

      const scopedClient = createAuthClient();
      const { error: sessionError } = await scopedClient.auth.setSession({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      });
      if (sessionError) {
        await revokeSessionByAccessToken(session.access_token, {
          source: 'reset_password_set_session_failed',
          userId: verifyData?.user?.id,
        });
        logger.error('Reset password failed - set session failed', { error: sessionError.message });
        if (authSessionService.isAuthServiceBusy(sessionError)) {
          return res.status(503).json({ error: RESET_BUSY_LINK_USED, code: 'AUTH_BUSY' });
        }
        return res.status(400).json({ error: 'Invalid reset session' });
      }

      const { error: updateError } = await scopedClient.auth.updateUser({ password: newPassword });
      if (updateError) {
        await revokeSessionByAccessToken(session.access_token, {
          source: 'reset_password_failed',
          userId: verifyData?.user?.id,
        });
        logger.error('Reset password failed - update user failed', { error: updateError.message });
        if (authSessionService.isAuthServiceBusy(updateError)) {
          return res.status(503).json({ error: RESET_BUSY_LINK_USED, code: 'AUTH_BUSY' });
        }
        return res.status(400).json({ error: 'Unable to reset password' });
      }
      passwordChanged = true;

      // Persistent login: revoke ALL sessions/devices/grants + watermark
      // (global sign-out through the recovery session's JWT), then drop the
      // recovery session itself as before.
      await safeHook('password_reset', () => authDeviceService.onPasswordReset({
        userId: verifyData?.user?.id,
        accessToken: session.access_token,
        req,
      }));

      await revokeSessionByAccessToken(session.access_token, {
        source: 'reset_password',
        userId: verifyData?.user?.id,
      });
      resetEmail = verifyData?.user?.email;
    }

    // The owner proved they hold the email: earlier failed sign-ins stop counting everywhere.
    startSignInCountsAgain(resetEmail);
    return res.json({ message: 'Password reset successful. You can now sign in.' });
  } catch (err) {
    // The recovery check reads the session registry before anything changes (the
    // link still works); the sign-out-everywhere step runs after the new password is saved.
    if (err.authBusy && !passwordChanged) {
      logger.warn('Reset password unavailable - session registry unreadable', { errorCode: err.code });
      return res.status(503).json({ error: RESET_BUSY_LINK_KEPT, code: 'AUTH_BUSY' });
    }
    if (err.authBusy) {
      logger.warn('Reset password saved, sign-out everywhere incomplete', { errorCode: err.code });
      return res.status(503).json({
        error: 'Your new password was saved, but signing out your other devices didn\'t finish. Sign in with it, then choose "Sign out everywhere" in Security settings.',
        code: 'SIGN_OUT_INCOMPLETE',
      });
    }
    logger.error('Reset password error', { error: err.message });
    return res.status(500).json({ error: 'Failed to reset password' });
  }
});

/**
 * DELETE /api/users/cleanup/:email
 * Clean up orphaned auth users (development only)
 */
router.delete('/cleanup/:email', verifyToken, verifyToken.requireAdmin, async (req, res) => {
  if (process.env.NODE_ENV !== 'development') {
    return res.status(403).json({ error: 'Only available in development' });
  }

  try {
    const { email } = req.params;

    logger.info('Cleaning up user', { email });

    // Find user in auth
    const { data: existingUsers } = await supabaseAdmin.auth.admin.listUsers();
    const authUser = existingUsers?.users?.find((u) => u.email === email);

    if (authUser) {
      await supabaseAdmin.auth.admin.deleteUser(authUser.id);
      logger.info('Deleted from auth', { email, userId: authUser.id });
    }

    // Delete from database
    const { error: dbError } = await supabaseAdmin.from('User').delete().eq('email', email);

    if (dbError) {
      logger.warn('Error deleting from database', { error: dbError.message });
    }

    res.json({
      message: 'User cleaned up successfully',
      deletedFromAuth: !!authUser,
      deletedFromDb: !dbError,
    });
  } catch (err) {
    logger.error('Cleanup error', { error: err.message });
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/users/username/:username
 * Get user profile by username (for public profiles)
 */
router.get('/username/:username', optionalAuth, namesAsPreviewed, async (req, res) => {
  try {
    const { username } = req.params;

    const userResult = await supabaseAdmin
      .from('User')
      .select(PUBLIC_USER_PROFILE_SELECT)
      .eq('username', username)
      .maybeSingle();
    if (userResult.error) throw userResult.error;

    let userData = userResult.data || null;
    let localProfileRouteMatch = null;

    if (!userData) {
      localProfileRouteMatch = await getLocalProfileByLegacyRouteHandle(username);
      if (localProfileRouteMatch?.user_id) {
        const localUserResult = await supabaseAdmin
          .from('User')
          .select(PUBLIC_USER_PROFILE_SELECT)
          .eq('id', localProfileRouteMatch.user_id)
          .maybeSingle();
        if (localUserResult.error) throw localUserResult.error;
        userData = localUserResult.data || null;
      }
    }

    if (!userData || await isUnpublishedBusiness(userData.id)) {
      return res.status(404).json({ error: 'User not found' });
    }

    return await sendPublicProfile(req, res, userData, localProfileRouteMatch);
  } catch (err) {
    logger.error('Public profile fetch error', { error: err.message, errorCode: err.code || null });
    res.status(503).json(PROFILE_UNAVAILABLE_REPLY);
  }
});


// ============ FOLLOW ENDPOINTS (canonical location) ============

async function isUserFollowing(followerId, followingId) {
  if (!followerId || !followingId) return false;
  const { data } = await supabaseAdmin
    .from('UserFollow')
    .select('id')
    .eq('follower_id', followerId)
    .eq('following_id', followingId)
    .maybeSingle();
  return !!data;
}

/**
 * POST /:id/follow - Follow a user
 */
router.post('/:id/follow', verifyToken, async (req, res) => {
  try {
    const followingId = req.params.id;
    const followerId = req.user.id;

    if (followerId === followingId) {
      return res.status(400).json({ error: 'You cannot follow yourself' });
    }

    const { data: user } = await supabaseAdmin
      .from('User')
      .select('id, username, account_type')
      .eq('id', followingId)
      .maybeSingle();

    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.account_type === 'curator') {
      return res.status(403).json({ error: 'Cannot follow curator accounts' });
    }

    const { data: existing } = await supabaseAdmin
      .from('UserFollow')
      .select('id')
      .eq('follower_id', followerId)
      .eq('following_id', followingId)
      .maybeSingle();

    if (existing) {
      return res.status(400).json({ error: 'You are already following this user' });
    }

    const visibility = require('../utils/visibilityPolicy');
    const blockService = require('../services/blockService');
    if (await visibility.isBlocked(followerId, followingId)) {
      return res.status(403).json({ error: 'Cannot follow this user' });
    }
    // Profile blocks (UserBlock) refuse follows in both directions, like messaging.
    if (await blockService.isBlocked(followerId, followingId)) {
      return res.status(403).json({ error: 'Cannot follow this user' });
    }

    const { error } = await supabaseAdmin
      .from('UserFollow')
      .insert({ follower_id: followerId, following_id: followingId });

    if (error) {
      if (error.code === 'PT403' && error.message === 'PERSONAL_CONNECTION_BLOCKED') {
        return res.status(403).json({ error: 'Cannot follow this user' });
      }
      logger.error('Error following user', { error: error.message, followerId, followingId });
      return res.status(500).json({ error: 'Failed to follow user' });
    }

    const notificationService = require('../services/notificationService');
    // The notice names the follower as their posts and chats do: a person by their Local Profile's name, a business
    // (or anyone without one) by the account (services/chatPeople.js).
    const followerName = await require('../services/chatPeople').nameFor(followingId, followerId);
    notificationService.createNotification({
      userId: followingId,
      type: 'new_follower',
      title: `${followerName} started following you`,
      body: null,
      icon: '👤',
      // By id: a username may be one the server made up (part of an email address), and it can change.
      link: `/${followerId}`,
      metadata: { follower_id: followerId },
      // Once per follower: unfollowing and following again (or a repeated request) doesn't notify again.
      idempotencyKey: `new-follower:${followerId}:${followingId}`,
    });

    // No username in the answer: it may be one the server made up (part of an email address).
    res.status(200).json({ message: 'Followed successfully', following: true });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    logger.error('Follow error', { error: err.message });
    res.status(500).json({ error: 'Failed to follow user' });
  }
});

/**
 * DELETE /:id/follow - Unfollow a user
 */
router.delete('/:id/follow', verifyToken, async (req, res) => {
  try {
    const followingId = req.params.id;
    const followerId = req.user.id;

    const { error } = await supabaseAdmin
      .from('UserFollow')
      .delete()
      .eq('follower_id', followerId)
      .eq('following_id', followingId);

    if (error) {
      logger.error('Error unfollowing user', { error: error.message, followerId, followingId });
      return res.status(500).json({ error: 'Failed to unfollow user' });
    }

    res.json({ message: 'Unfollowed successfully', following: false });
  } catch (err) {
    logger.error('Unfollow error', { error: err.message });
    res.status(500).json({ error: 'Failed to unfollow user' });
  }
});

/**
 * GET /:id/followers - Get a user's followers
 */
router.get('/:id/followers', verifyToken, async (req, res) => {
  try {
    const userId = req.params.id;
    // Only your own: accepting a connection makes both people follow each other, so someone's followers are mostly
    // their connections, which only they see (GET /api/relationships).
    if (req.user.id !== userId) {
      return res.status(403).json({ error: 'Can only list your own followers' });
    }
    const { data: followers, error } = await supabaseAdmin
      .from('UserFollow')
      .select(`follower:follower_id (${FOLLOW_USER_SELECT}), created_at`)
      .eq('following_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      logger.error('Error fetching followers', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch followers' });
    }

    const filtered = (followers || []).filter(f => f.follower?.account_type !== 'curator');
    // Each person goes by the name, handle and photo neighbors see on their posts and in chats: their Local Profile's,
    // with only the area it shows and no first or last name, or a business's (or anyone else's) account as before
    // (services/chatPeople.js listedPerson, as in the Connections lists). `id` stays the account id.
    const { loadListedPeople, listedPerson } = require('../services/chatPeople');
    const listed = await loadListedPeople(filtered.map(f => f.follower?.id));
    res.json({ followers: filtered.map(f => ({ ...f, follower: listedPerson(f.follower, listed) })) });
  } catch (err) {
    logger.error('Followers fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch followers' });
  }
});

/**
 * GET /:id/following - Get who a user is following
 */
router.get('/:id/following', verifyToken, async (req, res) => {
  try {
    const userId = req.params.id;
    // Only your own, as with followers above.
    if (req.user.id !== userId) {
      return res.status(403).json({ error: 'Can only list who you follow' });
    }
    const { data: following, error } = await supabaseAdmin
      .from('UserFollow')
      .select(`following:following_id (${FOLLOW_USER_SELECT}), created_at`)
      .eq('follower_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      logger.error('Error fetching following', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch following list' });
    }

    const filtered = (following || []).filter(f => f.following?.account_type !== 'curator');
    // Named as in the followers list above.
    const { loadListedPeople, listedPerson } = require('../services/chatPeople');
    const listed = await loadListedPeople(filtered.map(f => f.following?.id));
    res.json({ following: filtered.map(f => ({ ...f, following: listedPerson(f.following, listed) })) });
  } catch (err) {
    logger.error('Following fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch following list' });
  }
});

/**
 * GET /:id/follow/status - Check if current user follows a target user
 */
router.get('/:id/follow/status', verifyToken, async (req, res) => {
  try {
    const targetId = req.params.id;
    const viewerId = req.user.id;

    res.json({ following: await isUserFollowing(viewerId, targetId) });
  } catch (err) {
    logger.error('Follow status error', { error: err.message });
    res.status(500).json({ error: 'Failed to check follow status' });
  }
});

/**
 * GET /:id/relationship - Get relationship status with another user.
 * Returns combined follow + connection status for profile display.
 */
router.get('/:id/relationship', verifyToken, async (req, res) => {
  try {
    const targetId = req.params.id;
    const viewerId = req.user.id;

    const visibility = require('../utils/visibilityPolicy');
    const [relationshipStatus, followingThem, theyFollowMe] = await Promise.all([
      visibility.getRelationshipStatus(viewerId, targetId, { forViewer: true }),
      isUserFollowing(viewerId, targetId),
      isUserFollowing(targetId, viewerId),
    ]);

    res.json({
      relationship: relationshipStatus,
      following: followingThem,
      followed_by: theyFollowMe,
    });
  } catch (err) {
    logger.error('Relationship status error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch relationship status' });
  }
});


// ============ OAUTH ENDPOINTS ============

const OAUTH_PROVIDER_LABELS = { google: 'Google', apple: 'Apple' };
const OAUTH_PROBE_OK_TTL_MS = 5 * 60 * 1000;
const OAUTH_PROBE_FAIL_TTL_MS = 30 * 1000;
const OAUTH_PROBE_TIMEOUT_MS = 5000;
const OAUTH_REDIRECT_MAX_LENGTH = 2048;
const oauthProviderProbes = new Map();
const oauthProbesInFlight = new Map();

/**
 * A provider the Auth server doesn't have set up (disabled, or enabled
 * without its client ID / redirect URI) answers its authorize URL with a raw
 * JSON 400 page, which the browser sheet or Custom Tab would show instead of
 * the provider. Ask the Auth server first — without following the redirect,
 * so no provider page loads — and only hand out a URL that leads to the
 * provider. Results are cached briefly; nothing is written by the probe.
 *
 * The answer is shared by everyone, so it asks about the provider only: the
 * probe returns to the server's own web callback, never the caller's
 * redirectTo, which could otherwise make the Auth server refuse and switch
 * the provider off for all sign-ins. Starts that arrive together share one
 * probe.
 *
 * Resolves to `{ ok, publicOrigin }`: whether the provider is set up, and the
 * Auth server's public address (authServerPublicOrigin) when it is.
 */
async function checkOAuthProvider(provider, authorizeUrl) {
  const cached = oauthProviderProbes.get(provider);
  if (cached && Date.now() - cached.at < (cached.ok ? OAUTH_PROBE_OK_TTL_MS : OAUTH_PROBE_FAIL_TTL_MS)) {
    return cached;
  }
  let probe = oauthProbesInFlight.get(provider);
  if (!probe) {
    probe = probeOAuthProvider(provider, authorizeUrl).finally(() => oauthProbesInFlight.delete(provider));
    oauthProbesInFlight.set(provider, probe);
  }
  return probe;
}

async function probeOAuthProvider(provider, authorizeUrl) {
  const probeUrl = new URL(authorizeUrl);
  probeUrl.searchParams.set('redirect_to', `${getAuthRedirectBaseUrl()}/auth/callback`);
  let response;
  try {
    response = await fetch(probeUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(OAUTH_PROBE_TIMEOUT_MS),
    });
  } catch (err) {
    // Unreachable Auth server: the browser flow would fail too. Not cached,
    // so the next tap tries again.
    logger.warn('OAuth provider probe failed', { provider, error: err.message });
    return { ok: false, publicOrigin: null };
  }
  if (response.status >= 500) {
    // A struggling Auth server isn't a provider setting: not cached either.
    logger.warn('OAuth provider probe failed', { provider, status: response.status });
    return { ok: false, publicOrigin: null };
  }
  const location = response.headers.get('location') || '';
  const ok = response.status >= 300 && response.status < 400
    && /^https:\/\//i.test(location) && !/[?#&]error=/.test(location);
  if (!ok) {
    logger.warn('OAuth provider unavailable on the Auth server', { provider, status: response.status });
  }
  const result = { ok, at: Date.now(), publicOrigin: ok ? authServerPublicOrigin(location) : null };
  oauthProviderProbes.set(provider, result);
  return result;
}

/**
 * The Auth server's address as people should see it: the origin of the
 * callback it hands the provider (`redirect_uri` on the provider's address).
 * With a Supabase custom domain switched on (production: auth.pantopus.com),
 * Supabase advertises that domain there while SUPABASE_URL keeps the
 * project's <ref>.supabase.co address. Without one it is SUPABASE_URL's own
 * origin. Null when the provider's address carries no such callback.
 */
function authServerPublicOrigin(providerLocation) {
  try {
    const callback = new URL(new URL(providerLocation).searchParams.get('redirect_uri'));
    return callback.protocol === 'https:' && callback.pathname === '/auth/v1/callback' ? callback.origin : null;
  } catch {
    return null;
  }
}

/**
 * The iPhone's sign-in sheet ("… Wants to Use <domain> to Sign In") and the
 * browser's address bar name the address the sign-in link opens, so the link
 * opens on the Auth server's public address. Both addresses reach the same
 * Auth server; the path and query stay as auth-js built them.
 */
function onPublicOrigin(authorizeUrl, publicOrigin) {
  if (!publicOrigin) return authorizeUrl;
  const url = new URL(authorizeUrl);
  return url.origin === publicOrigin ? authorizeUrl : `${publicOrigin}${url.pathname}${url.search}`;
}

// Expo Go builds sign in through exp:// and exps:// links, which any app or host can answer. Only a local server
// started with OAUTH_ALLOW_EXPO_REDIRECTS=true accepts them.
function expoOAuthRedirectsAllowed() {
  return process.env.OAUTH_ALLOW_EXPO_REDIRECTS === 'true'
    && ['development', 'test'].includes(process.env.NODE_ENV)
    && !['staging', 'production'].includes(process.env.APP_ENV);
}

/**
 * Where a sign-in may return. auth-js starts the implicit flow, so the Auth
 * server puts the new session's tokens in this address: only Pantopus's own
 * callbacks qualify. Returns `{ redirectTo }` for the apps'
 * pantopus://auth/callback (their per-attempt app_nonce rides in its query)
 * or the web's /auth/callback on this site; `{ fallback: true }` for any other
 * web address, which gets the site's callback as before; or null to refuse:
 * other schemes and hosts, credentials, fragments and over-long values.
 */
function allowedOAuthRedirect(value, oauthRedirectBase) {
  if (typeof value !== 'string' || value.length > OAUTH_REDIRECT_MAX_LENGTH) return null;
  let requested;
  try {
    requested = new URL(value);
  } catch {
    return null;
  }
  if (requested.username || requested.password || requested.hash) return null;
  if (['http:', 'https:'].includes(requested.protocol)) {
    const isSiteCallback = requested.origin === new URL(oauthRedirectBase).origin
      && requested.pathname === '/auth/callback';
    return isSiteCallback ? { redirectTo: requested.href } : { fallback: true };
  }
  const isAppCallback = requested.protocol === 'pantopus:'
    && requested.host === 'auth' && requested.pathname === '/callback';
  const isExpo = ['exp:', 'exps:'].includes(requested.protocol) && expoOAuthRedirectsAllowed();
  return isAppCallback || isExpo ? { redirectTo: requested.href } : null;
}

/**
 * GET /api/users/oauth/:provider
 * Generate OAuth redirect URL for a given provider (google, apple)
 */
router.get('/oauth/:provider', oauthLimiter, async (req, res) => {
  const provider = req.params.provider;
  const validProviders = ['google', 'apple'];
  const requestedFlow = String(req.query.flow || 'code').toLowerCase();
  const validFlows = ['code', 'token'];

  if (!validProviders.includes(provider)) {
    return res.status(400).json({ error: `Invalid provider. Must be one of: ${validProviders.join(', ')}` });
  }
  if (!validFlows.includes(requestedFlow)) {
    return res.status(400).json({ error: `Invalid flow. Must be one of: ${validFlows.join(', ')}` });
  }

  try {
    // The apps pass their own callback; the web passes its /auth/callback.
    // Only those are allowed (allowedOAuthRedirect).
    const oauthRedirectBase = getOAuthRedirectBaseUrl(req);
    const defaultRedirect = `${oauthRedirectBase}/auth/callback`;
    let redirectTo = defaultRedirect;
    if (req.query.redirectTo) {
      const allowed = allowedOAuthRedirect(req.query.redirectTo, oauthRedirectBase);
      if (!allowed) {
        logger.warn('OAuth redirectTo refused', { provider });
        return res.status(400).json({ error: 'This sign-in link isn\'t allowed.', code: 'OAUTH_REDIRECT_INVALID' });
      }
      if (allowed.fallback) {
        logger.warn('OAuth redirectTo rejected - not allowed origin; using the site callback', { provider });
      } else {
        redirectTo = allowed.redirectTo;
      }
    }

    // Supabase handles provider callbacks at /auth/v1/callback and expects
    // `state` in query/body. Forcing `response_type=token` causes some
    // providers to return state in URL fragments, which never reaches server.
    // Keep `flow=token` accepted for backward compatibility, but always
    // initiate provider OAuth in authorization-code mode.
    if (requestedFlow === 'token') {
      logger.warn('OAuth token flow requested; using code flow to preserve callback state', {
        provider,
        redirectTo,
      });
    }
    const oauthOptions = {
      redirectTo,
      skipBrowserRedirect: true,
    };

    const { data, error } = await supabase.auth.signInWithOAuth({
      provider,
      options: oauthOptions,
    });

    if (error) {
      logger.error('OAuth URL generation error', { provider, error: error.message });
      return res.status(500).json({ error: 'Failed to initiate OAuth login' });
    }

    const probe = await checkOAuthProvider(provider, data.url);
    if (!probe.ok) {
      return res.status(503).json({
        error: `${OAUTH_PROVIDER_LABELS[provider]} sign-in isn't available right now. Please use your email instead.`,
        code: 'OAUTH_PROVIDER_UNAVAILABLE',
      });
    }

    res.json({ url: onPublicOrigin(data.url, probe.publicOrigin) });
  } catch (err) {
    logger.error('OAuth error', { provider, error: err.message });
    res.status(500).json({ error: 'Failed to initiate OAuth login' });
  }
});

/**
 * POST /api/users/oauth/callback
 * Exchange OAuth code for session and ensure user profile exists
 */
/**
 * POST /api/users/oauth/token
 * Handle implicit flow — verify Supabase access token, create profile if needed
 */
router.post('/oauth/token', oauthLimiter, authRouteDpop(), async (req, res) => {
  const { accessToken, refreshToken } = req.body;

  if (!accessToken) {
    return res.status(400).json({ error: 'Access token is required' });
  }

  if (!refreshToken || typeof refreshToken !== 'string') {
    return res.status(400).json({ error: 'Refresh token is required for OAuth token login' });
  }

  try {
    // Verify the token and get the user
    const { data: { user }, error: userError } = await supabaseAdmin.auth.getUser(accessToken);

    if (authSessionService.isAuthServiceBusy(userError)) {
      logger.error('OAuth token login failed - Supabase Auth refused or unreachable', { status: userError.status, error: userError.message });
      return res.status(503).json({ error: 'Sign-in is busy right now. Please try again in a minute.', code: 'AUTH_BUSY' });
    }
    if (userError || !user) {
      logger.error('OAuth token verification error', { error: userError?.message });
      return res.status(401).json({ error: 'Invalid or expired access token' });
    }

    const userId = user.id;
    const email = user.email || user.user_metadata?.email || null;
    const meta = user.user_metadata || {};

    // Apple may not provide email if user chose "Hide My Email".
    // In that case Supabase derives an @privaterelay.appleid.com address.
    if (!email) {
      logger.error('OAuth token login failed — no email available', { userId, provider: meta.iss || 'unknown' });
      return res.status(400).json({ error: 'Email address is required. Please allow email access during sign-in.' });
    }

    // Persistent login (design §6.3 /oauth/token): the client-supplied refresh
    // token is only accepted when GoTrue confirms it pairs with the verified
    // access token — we refresh it and hand back the NEW pair. Without this a
    // stolen refresh token could be registered under the caller's own bound
    // session and rotated later with the caller's device key.
    const pairClient = createAuthClient();
    const { data: pairData, error: pairError } = await pairClient.auth.refreshSession({ refresh_token: refreshToken });
    const pairSession = pairData?.session;
    const pairUserId = pairData?.user?.id || authSessionService.sessionClaimsFromAccessToken(pairSession?.access_token)?.sub || null;
    if (authSessionService.isAuthServiceBusy(pairError)) {
      logger.error('OAuth token login failed - Supabase Auth refused or unreachable', { userId, status: pairError.status, error: pairError.message });
      return res.status(503).json({ error: 'Sign-in is busy right now. Please try again in a minute.', code: 'AUTH_BUSY' });
    }
    if (pairError || !pairSession?.access_token || !pairSession?.refresh_token) {
      logger.warn('OAuth token login failed — refresh token rejected', { userId, error: pairError?.message });
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }
    if (pairUserId && pairUserId !== userId) {
      logger.warn('OAuth token login failed — refresh token belongs to another user', { userId, pairUserId });
      await revokeSessionByAccessToken(pairSession.access_token, { source: 'oauth_token_pair_mismatch' });
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }

    const userData = await ensureOAuthUserProfile({
      userId,
      email,
      meta,
      source: 'token',
      inviteCode: oauthInviteCode(req.body.invite_code),
    });

    logger.info('OAuth token login successful', { userId, email });

    const oauthProvider = getAuthProviders(user).find((p) => p === 'apple' || p === 'google') || null;
    // `credential:false` — unlike /login, /oauth/callback and /oauth/native,
    // the only thing this route was shown is an access+refresh pair, which is
    // exactly what a token thief holds. It may register a brand-new session,
    // but it must never re-point an already-bound session at another key nor
    // rotate an existing device row (that would retire the real device's
    // sessions and wipe its enrolled step-up key from a bearer-only path).
    const bind = await safeHook('oauth_token_bind', () => authDeviceService.bindAtIssue({
      userId,
      session: pairSession,
      device: deviceFromBody(req),
      dpop: req.dpop || null,
      req,
      authMethod: oauthProvider ? `oauth_${oauthProvider}` : 'oauth',
      context: 'interactive',
      credential: false,
    }));

    if (bind?.rebindRefused) {
      // The pair belongs to a session that is bound to a device key the caller
      // could not prove — the same signal /refresh treats as DEVICE_MISMATCH.
      logger.warn('auth.oauth_token.rebind_refused', { userId, sessionId: bind.sessionId, ip: req.ip });
      await safeHook('oauth_token_mismatch', () => authDeviceService.markMismatch({
        session: bind.sessionRow,
        device: bind.boundDevice,
        req,
        reason: 'oauth_token_without_device_key',
      }));
      // Never leave the pair GoTrue just minted usable.
      await revokeSessionByAccessToken(pairSession.access_token, { source: 'oauth_token_rebind_refused', userId });
      clearAuthCookies(res);
      return res.status(401).json({
        error: authDeviceService.SECURITY_MESSAGES.DEVICE_MISMATCH,
        code: 'DEVICE_MISMATCH',
      });
    }

    applyAuthTransport(req, res, pairSession.access_token, pairSession.refresh_token, userId);

    const tokenFields = isCookieTransport(req) ? {} : {
      accessToken: pairSession.access_token,
      refreshToken: pairSession.refresh_token,
      expiresIn: pairSession.expires_in,
      expiresAt: pairSession.expires_at,
    };

    res.json({
      message: 'Login successful',
      ...tokenFields,
      ...sessionFields(req, bind),
      user: userData
        ? {
            id: userData.id,
            email: userData.email,
            username: userData.username,
            name: userData.name,
            firstName: userData.first_name,
            lastName: userData.last_name,
            role: userData.role,
            verified: true,
          }
        : { id: userId, email },
    });
  } catch (err) {
    logger.error('OAuth token callback error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'OAuth login failed. Please try again.' });
  }
});

// Retained for backwards compatibility with clients using authorization-code flow.
router.post('/oauth/callback', oauthLimiter, authRouteDpop(), async (req, res) => {
  const { code } = req.body;

  if (!code) {
    return res.status(400).json({ error: 'Authorization code is required' });
  }

  try {
    // Exchange code for session
    const authClient = createAuthClient();
    const { data: sessionData, error: sessionError } = await authClient.auth.exchangeCodeForSession(code);

    if (authSessionService.isAuthServiceBusy(sessionError)) {
      logger.error('OAuth code exchange failed - Supabase Auth refused or unreachable', { status: sessionError.status, error: sessionError.message });
      return res.status(503).json({ error: 'Sign-in is busy right now. Please try again in a minute.', code: 'AUTH_BUSY' });
    }
    if (sessionError || !sessionData?.session) {
      logger.error('OAuth code exchange error', { error: sessionError?.message });
      return res.status(400).json({ error: 'Invalid or expired authorization code' });
    }

    const { session, user } = sessionData;
    const userId = user.id;
    const email = user.email || user.user_metadata?.email || null;
    const meta = user.user_metadata || {};

    // Apple may not provide email if user chose "Hide My Email".
    // Supabase usually assigns a relay address, but guard against null.
    if (!email) {
      logger.error('OAuth callback failed — no email available', { userId, provider: meta.iss || 'unknown' });
      return res.status(400).json({ error: 'Email address is required. Please allow email access during sign-in.' });
    }

    const userData = await ensureOAuthUserProfile({
      userId,
      email,
      meta,
      source: 'callback',
      inviteCode: oauthInviteCode(req.body.invite_code),
    });

    logger.info('OAuth login successful', { userId, email });

    const oauthProvider = getAuthProviders(user).find((p) => p === 'apple' || p === 'google') || null;
    const bind = await safeHook('oauth_callback_bind', () => authDeviceService.bindAtIssue({
      userId,
      session,
      device: deviceFromBody(req),
      dpop: req.dpop || null,
      req,
      authMethod: oauthProvider ? `oauth_${oauthProvider}` : 'oauth',
      context: 'interactive',
    }));

    applyAuthTransport(req, res, session.access_token, session.refresh_token, userId);

    const tokenFields = isCookieTransport(req) ? {} : {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresIn: session.expires_in,
      expiresAt: session.expires_at,
    };

    res.json({
      message: 'Login successful',
      ...tokenFields,
      ...sessionFields(req, bind),
      user: userData
        ? {
            id: userData.id,
            email: userData.email,
            username: userData.username,
            name: userData.name,
            firstName: userData.first_name,
            lastName: userData.last_name,
            role: userData.role,
            verified: true,
          }
        : { id: userId, email },
    });
  } catch (err) {
    logger.error('OAuth callback error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'OAuth login failed. Please try again.' });
  }
});

/**
 * Supabase Auth turns an identity token away for two reasons that are its own
 * provider setup, not the token: the provider is switched off, or the app's ID
 * (the token's audience, which it reads only from a token the provider signed)
 * isn't in the provider's Client IDs. Trying again can't fix either, so
 * /oauth/native answers these like an unavailable provider and tells the admin
 * inbox, instead of calling the token bad. The iPhone app's Continue with
 * Apple failed this way in production from the day its bundle ID changed until
 * November 10, 2026. A refused audience counts only when it is this server's
 * own iPhone app (APNS_BUNDLE_ID): a token issued to any other app is a bad
 * token.
 */
function nativeSignInSetupProblem(error) {
  const message = String(error?.message || '');
  if (/Provider \(issuer [^)]*\) is not enabled/i.test(message)) return { reason: 'provider_disabled' };
  const refused = /Unacceptable audience in id_token: \[([^\]]*)\]/i.exec(message);
  const appId = String(process.env.APNS_BUNDLE_ID || '').trim();
  if (refused && appId && refused[1].split(/[\s,]+/).includes(appId)) return { reason: 'app_id_not_accepted', appId };
  return null;
}

/**
 * POST /api/users/oauth/native
 * Native identity-token sign-in (Sign in with Apple / Google Credential
 * Manager): `{ provider:'apple'|'google', idToken, nonce?, accessToken?, device? }`
 * → Supabase `signInWithIdToken`, same profile bootstrap + persistent-login
 * binding as /oauth/callback (CONTRACT "Existing routes").
 */
// Only the iPhone and Android apps sign in here, so no request is exempt from their DPoP rule.
router.post('/oauth/native', oauthLimiter, validate(oauthNativeSchema), authRouteDpop(null, { nativeOnly: true }), async (req, res) => {
  const { provider, idToken, nonce, accessToken, givenName, familyName } = req.body;

  try {
    const authClient = createAuthClient();
    const credentials = { provider, token: idToken };
    if (nonce) credentials.nonce = nonce;
    if (accessToken) credentials.access_token = accessToken;
    const { data: sessionData, error: sessionError } = await authClient.auth.signInWithIdToken(credentials);

    if (authSessionService.isAuthServiceBusy(sessionError)) {
      logger.error('OAuth native sign-in failed - Supabase Auth refused or unreachable', { provider, status: sessionError.status, error: sessionError.message });
      return res.status(503).json({ error: 'Sign-in is busy right now. Please try again in a minute.', code: 'AUTH_BUSY' });
    }
    if (sessionError || !sessionData?.session || !sessionData?.user) {
      const setup = nativeSignInSetupProblem(sessionError);
      if (setup) {
        logger.error('OAuth native sign-in refused - provider setup', { provider, ...setup, error: sessionError.message });
        require('../services/adminAlerts').notifySignInSetupProblem({ provider, ...setup }).catch(() => {});
        return res.status(503).json({
          error: `${OAUTH_PROVIDER_LABELS[provider]} sign-in isn't available right now. Please use your email instead.`,
          code: 'OAUTH_PROVIDER_UNAVAILABLE',
        });
      }
      logger.warn('OAuth native sign-in failed', { provider, error: sessionError?.message });
      return res.status(401).json({ error: 'Invalid or expired identity token' });
    }

    const { session, user } = sessionData;
    const userId = user.id;
    const email = user.email || user.user_metadata?.email || null;
    const meta = { ...(user.user_metadata || {}) };
    // Only fills a profile created on this sign-in; ensureOAuthUserProfile
    // leaves an existing profile's name alone.
    if (givenName && !meta.given_name) meta.given_name = givenName;
    if (familyName && !meta.family_name) meta.family_name = familyName;

    if (!email) {
      logger.error('OAuth native sign-in failed — no email available', { userId, provider });
      await revokeSessionByAccessToken(session.access_token, { source: 'oauth_native_no_email', userId });
      return res.status(400).json({ error: 'Email address is required. Please allow email access during sign-in.' });
    }

    const userData = await ensureOAuthUserProfile({
      userId,
      email,
      meta,
      source: 'native',
      inviteCode: oauthInviteCode(req.body.invite_code),
    });

    logger.info('OAuth native sign-in successful', { userId, email, provider });

    const bind = await safeHook('oauth_native_bind', () => authDeviceService.bindAtIssue({
      userId,
      session,
      device: deviceFromBody(req),
      dpop: req.dpop || null,
      req,
      authMethod: provider === 'apple' ? 'siwa_native' : 'google_native',
      context: 'interactive',
    }));

    applyAuthTransport(req, res, session.access_token, session.refresh_token, userId);

    const tokenFields = isCookieTransport(req) ? {} : {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresIn: session.expires_in,
      expiresAt: session.expires_at,
    };

    res.json({
      message: 'Login successful',
      ...tokenFields,
      ...sessionFields(req, bind),
      user: userData
        ? {
            id: userData.id,
            email: userData.email,
            username: userData.username,
            name: userData.name,
            firstName: userData.first_name,
            lastName: userData.last_name,
            role: userData.role,
            verified: true,
          }
        : { id: userId, email },
    });
  } catch (err) {
    logger.error('OAuth native sign-in error', { provider, error: err.message, stack: err.stack });
    res.status(500).json({ error: 'OAuth login failed. Please try again.' });
  }
});

// ============ DELETE ACCOUNT ============

/**
 * DELETE /api/users/account
 * Permanently delete the authenticated user's account and all associated data.
 *
 * Deletion order:
 *   1. Pre-checks — block if user has in-progress gigs or pending escrow payments
 *   2. Nullify bare FK columns (tables with NO ON DELETE clause → default NO ACTION)
 *   2c. Delete ChatMessage rows (user_id NOT NULL; DB had SET NULL until migration 20260406000001)
 *   3. Delete rows in RESTRICT-constrained tables (incl. seeder_config for curators)
 *   4. Delete the User row (CASCADE handles ~70+ related tables automatically)
 *   5. Delete the Supabase Auth user
 */
/**
 * Persistent login: DELETE /account needs `X-Step-Up` (purpose delete_account
 * or the wildcard from /reauthenticate). The strongest method the account has
 * is required: password when the account has one; `device_key` (biometric
 * step-up key enrolled in an interactive session) only for OAuth-only
 * accounts (CONTRACT, WORKLOG decision 5). requireStepUp already refuses
 * device_key tokens from restored sessions.
 */
async function requireStrongestStepUpForDeletion(req, res, next) {
  if (req.stepUp?.method !== 'device_key') return next();
  try {
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(req.user.id);
    if (error || !data?.user) throw error || new Error('Account verification unavailable');
    if (hasPasswordProvider(data.user)) {
      logger.info('auth.stepup.required', { purpose: 'delete_account', reason: 'password_required', userId: req.user.id });
      return res.status(403).json({
        error: 'Please verify your password to delete your account.',
        code: 'STEP_UP_REQUIRED',
        purpose: 'delete_account',
        methods: ['password'],
        reason: 'password_required',
      });
    }
    return next();
  } catch (err) {
    logger.warn('auth.stepup.strongest_check_failed', { userId: req.user?.id, errorCode: err.code });
    return res.status(503).json({
      error: 'Account verification is temporarily unavailable. Please try again.',
      code: 'AUTH_UNAVAILABLE',
    });
  }
}

// Account deletion (DELETE /account below). Columns that reference User(id)
// with no ON DELETE rule, so PostgreSQL's default NO ACTION blocks the User
// delete: these are authorship and audit attributions, set to NULL.
const ACCOUNT_DELETE_NULLIFY = [
  // Business audit / admin columns
  { table: 'BusinessAuditLog', column: 'actor_user_id' },
  { table: 'BusinessPage', column: 'published_by' },
  { table: 'BusinessPageRevision', column: 'published_by' },
  { table: 'BusinessPermissionOverride', column: 'created_by' },
  { table: 'BusinessTeam', column: 'invited_by' },
  { table: 'BusinessSeat', column: 'invited_by_seat_id' },
  // Gig audit columns
  { table: 'Gig', column: 'cancelled_by' },
  { table: 'GigBid', column: 'countered_by' },
  { table: 'GigChangeOrder', column: 'requested_by' },
  { table: 'GigChangeOrder', column: 'reviewed_by' },
  { table: 'GigIncident', column: 'reported_by' },
  { table: 'GigIncident', column: 'reported_against' },
  { table: 'GigIncident', column: 'resolved_by' },
  { table: 'GigIncident', column: 'owner_user_id' },
  { table: 'GigQuestion', column: 'asked_by' },
  { table: 'GigQuestion', column: 'answered_by' },
  // Home audit columns
  { table: 'HomeAccessSecret', column: 'created_by' },
  { table: 'HomeAsset', column: 'created_by' },
  { table: 'HomeBill', column: 'created_by' },
  { table: 'HomeBusinessLink', column: 'created_by' },
  { table: 'HomeCalendarEvent', column: 'created_by' },
  { table: 'HomeDevice', column: 'created_by' },
  { table: 'HomeDocument', column: 'created_by' },
  { table: 'HomeEmergency', column: 'created_by' },
  { table: 'HomeIssue', column: 'reported_by' },
  { table: 'HomeMaintenanceTemplate', column: 'created_by' },
  { table: 'HomePackage', column: 'created_by' },
  { table: 'HomeResidencyClaim', column: 'reviewed_by' },
  { table: 'HomeSubscription', column: 'created_by' },
  { table: 'HomeTask', column: 'created_by' },
  { table: 'HomeVendor', column: 'created_by' },
  // Listing
  { table: 'ListingQuestion', column: 'answered_by' },
  // Payment / refund audit columns
  { table: 'Payment', column: 'escrow_released_by' },
  { table: 'Refund', column: 'approved_by' },
  { table: 'Refund', column: 'initiated_by' },
  // Relationship
  { table: 'Relationship', column: 'blocked_by' },
  // Attributions on tables added after this list was first written
  { table: 'AssetPhoto', column: 'uploaded_by' },
  { table: 'BusinessProfile', column: 'personal_user_id' },
  { table: 'BusinessProfile', column: 'verified_by' },
  { table: 'BusinessVerificationEvidence', column: 'reviewed_by' },
  { table: 'ChatMessage', column: 'actor_user_id' },
  { table: 'HomeSeasonalChecklistItem', column: 'completed_by' },
  { table: 'PaymentRefundRequest', column: 'actor_id' },
  { table: 'Post', column: 'business_author_id' },
  { table: 'TrustAnomalyFlag', column: 'reviewed_by' },
  { table: 'VacationHold', column: 'forward_user_id' },
];

// Notices other people got that are about one person ("Dot Marsh wants to connect with you"), and where each keeps that
// person's id. They name somebody who is gone and lead nowhere, so they go with the account.
const NOTICES_ABOUT_ONE_PERSON = {
  connection_request: 'requester_id',
  connection_accepted: 'user_id',
  post_reposted: 'user_id',
  profile_card_left: 'from_user_id',
  holiday_card_claimed: 'claimer_id',
  residency_claim: 'claimant_id',
  member_moved_out: 'moved_out_user_id',
  home_invite_accepted: 'accepter_id',
  home_invite_declined: 'decliner_id',
};

// NOT NULL references whose rows belong to the person and go with the account:
// their own upvotes, endorsements and reactions, and the stop notices addressed
// to them (like their Notification rows, which cascade).
const ACCOUNT_DELETE_OWN_ROWS = [
  { table: 'GigQuestionUpvote', column: 'user_id' },
  { table: 'NeighborEndorsement', column: 'endorser_user_id' },
  { table: 'NeighborEndorsement', column: 'business_user_id' },
  { table: 'CommunityReaction', column: 'user_id' },
  { table: 'GigStopDelivery', column: 'user_id' },
];

// The rows steps 2c and 3 delete besides those: the person's chat messages,
// subscriptions and seeder configs. Never payments, payouts or the wallet's
// lines: an account that has any isn't deleted (services/leavingMoney.js).
// account_deletion_dry_run replays all of these before anything changes.
const ACCOUNT_DELETE_OTHER_ROWS = [
  { table: 'ChatMessage', column: 'user_id' },
  { table: 'Subscription', column: 'user_id' },
  { table: 'seeder_config', column: 'curator_user_id' },
];
const pairNames = (list) => list.map(({ table, column }) => `${table}.${column}`);
const ACCOUNT_DELETE_UNAVAILABLE_REPLY = {
  error: 'Account deletion is temporarily unavailable. Please try again.',
  code: 'ACCOUNT_DELETE_UNAVAILABLE',
};
// A visit of a standing schedule was booked while the account was being deleted (unlink_gig_series_visits refuses it then).
const ACCOUNT_DELETE_VISIT_BOOKED_REPLY = {
  error: 'A visit of one of your schedules is booked. End the schedule first, and call that visit off or finish it. Then you can delete your account.',
  code: 'SCHEDULE_VISIT_BOOKED',
};
const AUTH_USER_DELETE_RETRY_WINDOW_MS = 5 * 60 * 1000;
const AUTH_USER_DELETE_RETRY_MAX_DELAY_MS = 30 * 1000;

async function deleteAuthUser(userId) {
  const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);
  if (error && error.status !== 404) throw error;
}

// After the User row is gone the person can't send the deletion again, so the server finishes deleting the auth user:
// otherwise Google or Apple could still sign in and get a new, empty account. Retried for a few minutes, as
// /logout does (retryLocalSignOut).
function retryAuthUserDeletion(userId, until = Date.now() + AUTH_USER_DELETE_RETRY_WINDOW_MS, delayMs = 1000) {
  const timer = setTimeout(async () => {
    try {
      await deleteAuthUser(userId);
      logger.info('Supabase auth user deleted on retry', { userId });
    } catch (err) {
      const nextMs = Math.min(delayMs * 2, AUTH_USER_DELETE_RETRY_MAX_DELAY_MS);
      if (Date.now() + nextMs > until) {
        logger.error('Auth user deletion gave up (DB user already removed)', { userId, error: err.message });
        return;
      }
      retryAuthUserDeletion(userId, until, nextMs);
    }
  }, delayMs * (0.8 + Math.random() * 0.4));
  timer.unref();
}

const businessOwnershipRequired = {
  error: 'Before deleting your account, close your businesses or transfer ownership and leave each business.',
  code: 'BUSINESS_OWNERSHIP_REQUIRED',
};

/** What deleting the account ends at once, in sentences for the sheet that asks. Read when it opens. */
router.get('/account/leaving', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    res.json({ notices: await require('../services/leavingMemberships').notices(req.user.id) });
  } catch (err) {
    logger.error('Could not read what an account deletion ends', { userId: req.user.id, error: err.message });
    res.status(503).json({ error: "We couldn't check what ends with your account. Please try again.", code: 'LEAVING_UNAVAILABLE' });
  }
});

router.delete('/account', verifyToken, requireStepUp('delete_account'), requireStrongestStepUpForDeletion, async (req, res) => {
  const userId = req.user.id;
  logger.info('Account deletion requested', { userId, stepUpMethod: req.stepUp?.method || null });

  try {
    // ── 1. Pre-checks ────────────────────────────────────────────
    // Business accounts have no login of their own. Deleting an owner only
    // cascades their membership, leaving the business public and unmanaged.
    // Require an explicit handoff/leave or business deletion first, including
    // drafts. BusinessTeam is the canonical ownership source during the seat
    // migration; retired businesses have account_type='individual'.
    try {
      const { data: ownerships, error: ownershipError } = await supabaseAdmin
        .from('BusinessTeam')
        .select('business_user_id')
        .eq('user_id', userId)
        .eq('role_base', 'owner')
        .eq('is_active', true);
      if (ownershipError) throw ownershipError;
      if (ownerships?.length) {
        const { data: businesses, error: businessError } = await supabaseAdmin
          .from('User')
          .select('id')
          .in('id', ownerships.map((membership) => membership.business_user_id))
          .eq('account_type', 'business')
          .limit(1);
        if (businessError) throw businessError;
        if (businesses?.length) return res.status(409).json(businessOwnershipRequired);
      }
    } catch (err) {
      logger.warn('Account deletion ownership check unavailable', { userId, errorCode: err.code });
      return res.status(503).json(ACCOUNT_DELETE_UNAVAILABLE_REPLY);
    }

    // Block deletion if user has gigs currently in progress
    const { data: activeGigs, error: activeGigsError } = await supabaseAdmin
      .from('Gig')
      .select('id, status')
      .eq('user_id', userId)
      .in('status', ['in_progress', 'assigned', 'pending_completion']);
    if (activeGigsError) throw activeGigsError;

    if (activeGigs && activeGigs.length > 0) {
      return res.status(409).json({
        error: 'Cannot delete account while you have gigs in progress. Please complete or cancel them first.',
        activeGigCount: activeGigs.length,
      });
    }

    // Block if user is assigned to someone else's gig that is in progress
    const { data: assignedGigs, error: assignedGigsError } = await supabaseAdmin
      .from('Gig')
      .select('id, status')
      .eq('accepted_by', userId)
      .in('status', ['in_progress', 'assigned', 'pending_completion']);
    if (assignedGigsError) throw assignedGigsError;

    if (assignedGigs && assignedGigs.length > 0) {
      return res.status(409).json({
        error: 'Cannot delete account while you are assigned to active gigs. Please complete them first.',
        assignedGigCount: assignedGigs.length,
      });
    }

    // Block while a storefront order of theirs is still on its way (Wave D): a business must never be left making
    // an order for nobody. A card order's money is also caught below; one to be paid at pickup has no payment at all.
    const { count: openOrders, error: openOrdersError } = await supabaseAdmin
      .from('BusinessOrder')
      .select('id', { count: 'exact', head: true })
      .eq('customer_user_id', userId)
      .in('status', ['pending_payment', 'placed', 'accepted', 'preparing', 'ready']);
    if (openOrdersError) throw openOrdersError;
    if (openOrders > 0) {
      return res.status(409).json({
        error: 'Cannot delete account while you have an order in progress. Please wait for the order to finish or cancel it first.',
        code: 'ORDER_IN_PROGRESS',
        openOrderCount: openOrders,
      });
    }

    // Block if user has payments held in escrow. Payment has payment_status
    // (not status): money that is authorized, captured and held, moving,
    // disputed or being refunded, or a partial refund whose remaining
    // earnings are not yet released, must finish first, as must a payout in
    // flight. An unreadable list must never look like "no payments".
    const moneyInFlight = new Set(['setup_pending', 'ready_to_authorize', 'authorize_pending', 'authorized',
      'capture_pending', 'captured_hold', 'transfer_scheduled', 'transfer_pending', 'disputed', 'refund_pending']);
    const { data: userPaymentStates, error: paymentStateError } = await supabaseAdmin
      .from('Payment')
      .select('id, payment_status, transfer_completed_at')
      .or(`payer_id.eq.${userId},payee_id.eq.${userId}`);
    if (paymentStateError) throw paymentStateError;
    const escrowPayments = (userPaymentStates || []).filter((p) => moneyInFlight.has(p.payment_status)
      || (p.payment_status === 'refunded_partial' && !p.transfer_completed_at));
    const { data: payoutsInFlight, error: payoutError } = await supabaseAdmin
      .from('Payout')
      .select('id')
      .eq('user_id', userId)
      .in('payout_status', ['pending', 'in_transit']);
    if (payoutError) throw payoutError;
    const leavingMoney = require('../services/leavingMoney');
    const withdrawals = await leavingMoney.withdrawalsUnderWay(userId);

    if (escrowPayments.length > 0 || (payoutsInFlight || []).length > 0 || withdrawals > 0) {
      return res.status(409).json({
        error: 'Cannot delete account while you have pending or escrowed payments. Please resolve them first.',
        pendingPaymentCount: escrowPayments.length + (payoutsInFlight || []).length + withdrawals,
      });
    }

    // Money still in the wallet would be lost with the account: it names the sum and the way out.
    const walletLeft = await leavingMoney.walletLeft(userId);
    if (walletLeft) {
      return res.status(409).json({ error: walletLeft.text, code: 'WALLET_NOT_EMPTY', walletBalanceCents: walletLeft.balance });
    }

    // The books stay: settled payments, which tasks and settlement records still
    // name, and a wallet's lines and payouts from before. Refuse before anything
    // changes.
    if ((userPaymentStates || []).length > 0 || await leavingMoney.books(userId)) {
      return res.status(409).json({
        error: "Your account has payment history, so it can't be deleted in the app yet. Contact support to close it.",
        code: 'PAYMENT_HISTORY_RETAINED',
        paymentCount: userPaymentStates.length,
      });
    }

    // LIF-02: block deletion while this user is the owner of a home that other
    // people still live in. Home.owner_id now SET NULLs rather than cascading
    // (migration 188), so the home itself survives — but a household left with
    // no owner has nobody who can manage members, so make it an explicit
    // hand-over rather than a silent one. This mirrors the gig and escrow
    // pre-checks above.
    const { data: ownedHomes, error: ownedHomesError } = await supabaseAdmin
      .from('Home')
      .select('id')
      .eq('owner_id', userId);
    if (ownedHomesError) throw ownedHomesError;

    if (ownedHomes && ownedHomes.length > 0) {
      const homeIds = ownedHomes.map((h) => h.id);
      const { data: occupancies, error: occupanciesError } = await supabaseAdmin
        .from('HomeOccupancy')
        .select('home_id, is_active, verification_status, start_at, end_at, access_start_at, access_end_at')
        .in('home_id', homeIds)
        .eq('is_active', true)
        .neq('user_id', userId);
      if (occupanciesError) throw occupanciesError;
      // Only people who live there now count: a verified occupancy inside its dates (the
      // rule the Home's own retirement uses). A pending or unverified occupant has no
      // access and isn't listed as a resident, so the owner couldn't act on this message.
      const { currentOccupancy } = require('../utils/homeAccessPolicy');
      const coResidents = (occupancies || []).filter((o) => currentOccupancy(o) && o.verification_status === 'verified');

      if (coResidents.length > 0) {
        const blocked = [...new Set(coResidents.map((o) => o.home_id))];
        return res.status(409).json({
          error: 'Cannot delete account while you own a home that other people live in. '
            + 'Transfer ownership or remove the other residents first.',
          code: 'HOME_TRANSFER_REQUIRED',
          homeCount: blocked.length,
        });
      }
    }

    // A stop request the person made that hasn't completed (waiting on its payment
    // step, or in review) is replayed with its original actor, so it has to finish
    // before the account can go (Stream 2's rule for its stop receipts).
    const { count: openStops, error: openStopsError } = await supabaseAdmin
      .from('GigStopRequest')
      .select('id', { count: 'exact', head: true })
      .eq('actor_id', userId)
      .neq('state', 'completed');
    if (openStopsError) throw openStopsError;
    if (openStops > 0) {
      return res.status(409).json({
        error: "A task you stopped is still being processed. Try again once it finishes, or contact support if it doesn't.",
        code: 'TASK_STOP_IN_PROGRESS',
      });
    }

    // ── 1b. Dry run: would the delete below succeed? ────────────
    // A row the steps below don't clear (a stop request, a stop receipt on one
    // of the person's tasks, a record kept for someone else) makes the User
    // delete in step 4 fail after steps 2-3 have erased data. The dry run
    // replays steps 2-4 in a transaction it always rolls back, so every
    // cascade, constraint and guard runs, and refuses before anything changes.
    // Until the function is deployed the route deletes as before.
    const { data: dryRun, error: dryRunError } = await supabaseAdmin.rpc('account_deletion_dry_run', {
      p_user_id: userId,
      p_nullify: pairNames(ACCOUNT_DELETE_NULLIFY),
      p_delete: pairNames([...ACCOUNT_DELETE_OWN_ROWS, ...ACCOUNT_DELETE_OTHER_ROWS]),
    });
    if (dryRunError && dryRunError.code !== 'PGRST202') throw dryRunError;
    if (dryRunError) logger.warn('account_deletion_dry_run unavailable; deleting without it', { userId });
    if (dryRun && dryRun.ok === false) {
      logger.info('Account deletion refused before any change', {
        userId, sqlstate: dryRun.sqlstate, table: dryRun.table, constraint: dryRun.constraint,
      });
      if (dryRun.constraint === 'account_deletion_business_ownership') {
        return res.status(409).json(businessOwnershipRequired);
      }
      // (The dry run has no words of it. That trigger names no constraint, and such a visit is there.)
      if (dryRun.sqlstate === '23503' && !dryRun.constraint && await require('../services/gig/schedules').visitBooked(userId).catch(() => false)) {
        return res.status(409).json(ACCOUNT_DELETE_VISIT_BOOKED_REPLY);
      }
      // Constraint, check and guard failures mean records that must stay;
      // anything else (a lock timeout, say) is worth a retry.
      if (!/^(23|P0)/.test(String(dryRun.sqlstate || ''))) {
        return res.status(503).json(ACCOUNT_DELETE_UNAVAILABLE_REPLY);
      }
      return res.status(409).json({
        error: "Your account has records we need to keep, so it can't be deleted in the app yet. Contact support to close it.",
        code: 'ACCOUNT_RECORDS_RETAINED',
      });
    }

    // Whoever counted on visits agreed to for the coming weeks hears it at the end (4). Read here, while a failure changes nothing yet.
    let theirSchedules;
    try {
      theirSchedules = await require('../services/gig/schedules').ofLeaving(userId);
    } catch (err) {
      logger.warn('Account deletion refused: schedules could not be read', { userId, error: err.message });
      return res.status(503).json(ACCOUNT_DELETE_UNAVAILABLE_REPLY);
    }

    const stopDeletion = (step, table, error) => {
      logger.warn('Account deletion stopped', { userId, step, table, errorCode: error?.code || null });
      return res.status(503).json(ACCOUNT_DELETE_UNAVAILABLE_REPLY);
    };

    // Money that moved since the checks above stops the deletion: here, before the first thing changes, again before rows
    // are deleted (3), and before a visit is cancelled (3f), which can't be taken back. What comes even later makes the User
    // delete in step 4 fail: Payment, Payout and WalletTransaction are RESTRICT. The next try is refused above, with the reason.
    const moneyCame = () => leavingMoney.books(userId).then((table) => table && { code: 'MONEY_CAME', table }, (error) => error);
    const cameBefore = await moneyCame();
    if (cameBefore) return stopDeletion('money', cameBefore.table || null, cameBefore);

    // Their paid memberships end at Stripe before anything else changes, so a stop here has deleted
    // nothing. One that can't be ended stops the deletion: without its row nothing here would know that it goes on.
    // Whatever stops it later, the answer also says which have ended.
    const leavingMemberships = require('../services/leavingMemberships');
    const ended = [];
    const answer = res.json.bind(res);
    res.json = (body) => answer(body.error && ended.length ? { ...body, error: [body.error, ...ended].join(' ') } : body);
    try {
      await leavingMemberships.endAll(userId, (sentence) => ended.push(sentence));
      if (ended.length) logger.info('Account deletion ended memberships', { userId, ended: ended.length });
    } catch (err) {
      if (!err.reply) throw err;
      logger.warn('Account deletion stopped: a membership could not be ended', { userId, error: err.cause?.message, errorCode: err.cause?.code || null });
      return res.status(err.status).json(err.reply);
    }

    // Street visits they reserved: the crew hears, and their address and gate code go before the account does.
    await require('../services/crewDay/bookings').forgetHousehold(userId);

    // ── 1c. Homes the person created or lives in ────────────────
    // retireHomeForDeletedAccount (Stream 3) decides for each one:
    //   - 'deleted': it goes through the product's "delete my home" (a home still in
    //     private setup, or one they may delete);
    //   - 'purged': they were its last member and it can't be deleted, so its
    //     household records are removed (Stream 4) and a later resident never sees them;
    //   - 'kept': others still live there, and their shared records stay without the
    //     person's name.
    // Before step 2: eligibility recognizes setup records by their author. A failure
    // stops the deletion here, before the person's other data changes.
    const [createdHomes, occupiedHomes] = await Promise.all([
      supabaseAdmin.from('Home').select('id').eq('created_by_user_id', userId),
      // A home they only asked to join isn't theirs to retire: its records belong to the people there.
      onlyHousehold(supabaseAdmin.from('HomeOccupancy').select('home_id').eq('user_id', userId)),
    ]);
    if (createdHomes.error) throw createdHomes.error;
    if (occupiedHomes.error) throw occupiedHomes.error;
    const homeIds = [...new Set([
      ...(createdHomes.data || []).map((h) => h.id),
      ...(occupiedHomes.data || []).map((o) => o.home_id),
    ])];
    const { retireHomeForDeletedAccount } = require('../services/homeAuthorityService');
    for (const homeId of homeIds) {
      try {
        const retired = await retireHomeForDeletedAccount(homeId, userId);
        logger.info('Account deletion: home retired', {
          userId, homeId, action: retired.action, reason: retired.reason, closed: retired.closed,
        });
      } catch (err) {
        const status = err.statusCode || err.status;
        logger.warn('Account deletion refused: home could not be retired', { userId, homeId, errorCode: err.code, status });
        if (status === 409) {
          return res.status(409).json({
            error: "Your account has records we need to keep, so it can't be deleted in the app yet. Contact support to close it.",
            code: 'ACCOUNT_RECORDS_RETAINED',
          });
        }
        if (status === 503) {
          return res.status(503).json(ACCOUNT_DELETE_UNAVAILABLE_REPLY);
        }
        throw err;
      }
    }

    // ── 1d. Support Train signups ───────────────────────────────
    // Open signups are cancelled as if the person left each slot, so the
    // slots reopen and their organizers hear (reservations' user_id is SET
    // NULL, which would leave them taken by nobody).
    try {
      const { cancelSignupsForDeletedAccount } = require('../services/supportTrainSlotAvailability');
      const cancelled = await cancelSignupsForDeletedAccount(userId);
      if (cancelled > 0) logger.info('Account deletion: Support Train signups cancelled', { userId, cancelled });
    } catch (err) {
      logger.warn('Account deletion refused: Support Train signups could not be cancelled', { userId, error: err.message });
      return res.status(503).json(ACCOUNT_DELETE_UNAVAILABLE_REPLY);
    }

    // From here on every write is checked, and the first that fails stops the
    // deletion with a retryable 503 before anything more is erased: going on
    // would erase data and then fail at the User delete (step 4) on what the
    // failed write left. Each write only clears what is still there, so a
    // retry picks up where this one stopped and finishes the job.

    // Do this before removing the buyer link. Unresolved holds stay on the
    // order for the retention worker. A failed cleanup must be retryable.
    try {
      await require('../services/businessCommerce/orderAddress').forget(userId);
    } catch (error) {
      return stopDeletion('orderAddresses', 'BusinessOrder', error);
    }

    // The notes they wrote on past storefront orders are their own words: blanked before the account goes. The order
    // rows stay for the businesses, naming nobody (their customer column empties itself when the account is deleted).
    const { error: orderNotesError } = await supabaseAdmin.from('BusinessOrder').update({ customer_note: null })
      .eq('customer_user_id', userId).not('customer_note', 'is', null);
    if (orderNotesError) {
      logger.error('Account deletion: order notes not cleared', { userId, error: orderNotesError.message });
      return res.status(503).json(ACCOUNT_DELETE_UNAVAILABLE_REPLY);
    }
    // So are the words, the name and the address on gift cards they bought or hold (Phase C1). The card and its balance
    // stay good for whoever has its code; one whose email has not gone yet is marked first so giftCards.sendCode erases
    // them the moment its code goes (even if the email finishes in between the two updates).
    const { error: giftMarkError } = await supabaseAdmin.from('BusinessGiftCard').update({ erase_words_after_send: true })
      .or(`purchaser_user_id.eq.${userId},recipient_user_id.eq.${userId}`).not('code_sealed', 'is', null);
    if (giftMarkError) {
      logger.error('Account deletion: unsent gift cards not marked', { userId, error: giftMarkError.message });
      return res.status(503).json(ACCOUNT_DELETE_UNAVAILABLE_REPLY);
    }
    const { error: giftWordsError } = await supabaseAdmin.from('BusinessGiftCard')
      .update({ personal_note: null, recipient_name: null, recipient_email: null, erase_words_after_send: false })
      .or(`purchaser_user_id.eq.${userId},recipient_user_id.eq.${userId}`).is('code_sealed', null);
    if (giftWordsError) {
      logger.error('Account deletion: gift card notes not cleared', { userId, error: giftWordsError.message });
      return res.status(503).json(ACCOUNT_DELETE_UNAVAILABLE_REPLY);
    }

    // And their email address on the household invitations they used, or that are over: the row stays in the home's
    // record without it. One still waiting stays as the person who sent it wrote it.
    for (const theirs of ['accepted_by_user_id', 'invitee_user_id']) {
      const { error } = await supabaseAdmin.from('HomeInvite').update({ invitee_email: null })
        .eq(theirs, userId).neq('status', 'pending').not('invitee_email', 'is', null);
      if (error) return stopDeletion('invitations', 'HomeInvite', error);
    }

    // ── 2. Nullify bare FK columns (NO ON DELETE clause) ─────────
    // These columns reference User(id) without an ON DELETE rule,
    // meaning PostgreSQL defaults to NO ACTION which blocks deletion.
    // We SET NULL so the User row can be deleted afterwards. They are
    // attributions, not the person's data, so they run in parallel, and all
    // must succeed before anything is deleted.
    const nullifyResults = await Promise.allSettled(
      ACCOUNT_DELETE_NULLIFY.map(({ table, column }) =>
        supabaseAdmin.from(table).update({ [column]: null }).eq(column, userId)
      )
    );
    const nullifyFailed = nullifyResults.findIndex((result) => result.status === 'rejected' || result.value?.error);
    if (nullifyFailed >= 0) {
      const failed = nullifyResults[nullifyFailed];
      return stopDeletion('nullify', ACCOUNT_DELETE_NULLIFY[nullifyFailed].table, failed.reason || failed.value.error);
    }

    // ── 2b. Delete rows from tables with bare FK where column is NOT nullable ──
    // ── 2c. ChatMessage: user_id is NOT NULL; legacy FK used ON DELETE SET NULL ──
    // One at a time, so a failure erases nothing after it.
    for (const { table, column } of [...ACCOUNT_DELETE_OWN_ROWS, { table: 'ChatMessage', column: 'user_id' }]) {
      const { error } = await supabaseAdmin.from(table).delete().eq(column, userId);
      if (error) return stopDeletion('own_rows', table, error);
    }

    // ── 3. Delete rows from RESTRICT-constrained tables ──────────
    // These have ON DELETE RESTRICT and would block User deletion.
    // The books aren't among them: see moneyCame above.
    const came = await moneyCame();
    if (came) return stopDeletion('restrict', came.table || null, came);

    const restrictDeletes = [
      // Subscriptions (RESTRICT on user_id)
      { table: 'Subscription', run: () => supabaseAdmin.from('Subscription').delete().eq('user_id', userId) },
      // Regional seeder config where this user is the curator (RESTRICT on curator_user_id)
      { table: 'seeder_config', run: () => supabaseAdmin.from('seeder_config').delete().eq('curator_user_id', userId) },
    ];
    for (const { table, run } of restrictDeletes) {
      const { error } = await run();
      if (error) return stopDeletion('restrict', table, error);
    }

    // ── 3b. Plans: the person's photos afterwards ────────────────
    // Every picture they added to anyone's plan (its files and its entry) and the files of every plan they hosted,
    // while the Plan rows that name those files still exist (services/plans/planPhotos.js). Storage trouble is logged
    // and doesn't stop the deletion, as with Moments' files below.
    try {
      const count = await require('../services/plans/planPhotos').removeAccountPhotos(userId);
      if (count) logger.info('Account deletion removed plan photos', { userId, count });
    } catch (err) {
      logger.warn('Account deletion left plan photos', { userId, error: err.message });
    }

    // ── 3c. Made-up names: which ones were this person's ─────────
    // Their made-up-name Moments' files sit in folders named by the made-up name (never by the account), and the record
    // of whose names they were goes with the User row below: read it now, for step 6. A failed read is logged and
    // doesn't stop the deletion; the posts and Moments themselves are removed by the database either way.
    let madeUpNameIds = [];
    try {
      madeUpNameIds = (await require('../services/penName').owner.owned(userId, 'pen_name', { limit: 100 })).map((row) => row.id);
    } catch (err) {
      logger.warn('Account deletion could not read made-up names', { userId, error: err.message });
    }

    // ── 3d. Pins on Moments' pictures: which files were this person's ─
    // A voice bubble or a cutout they pinned on someone's Moment sits in that Moment's folder, not theirs, so step 6's
    // folders never reach it; their replies are scrubbed with the User row below, which leaves the pins hidden. Read
    // the files now, while the replies still name them, and delete them in step 6 (services/pulse/pins.js). A no-op
    // for a person with no pins; a failed read is logged and doesn't stop the deletion (the cleanup job deletes the
    // files of removed pins later).
    let pinFiles = [];
    try {
      pinFiles = await require('../services/pulse/pins').accountPinFiles(userId);
    } catch (err) {
      logger.warn('Account deletion could not read pins', { userId, error: err.message });
    }

    // ── 3e. Circles: the person leaves each one ─────────────────
    // A circle keeps its people in its own list (Circle.members), which no foreign key reaches: the person stayed in
    // every circle as "Pantopus member", and one they made went with their account for everyone in it. Each one is left
    // as their own Leave does (services/pulse/circles.js): one they made goes to its longest-standing member, one left
    // with fewer than two ends. A failure is logged and doesn't stop the deletion.
    try {
      const { data: theirCircles, error: circleError } = await supabaseAdmin.from('Circle').select('id')
        .contains('member_ids', [userId]).limit(200);
      if (circleError) throw new Error(circleError.message);
      const circles = require('../services/pulse/circles');
      for (const { id: circleId } of theirCircles || []) {
        await circles.leave(userId, circleId).catch((err) => {
          logger.warn('Account deletion could not leave a circle', { userId, circleId, error: err.message });
        });
      }
    } catch (err) {
      logger.warn('Account deletion could not read circles', { userId, error: err.message });
    }

    // ── 3e2. Payment links a business emailed to their confirmed address ──
    // The link stays the business's, and sends that address no reminder any more.
    try {
      await require('../services/businessMoney/overdueInvoices').forget(await require('../services/scheduling/bookingService').confirmedEmailOf(req.user));
    } catch (err) {
      return stopDeletion('invoice_reminders', 'BusinessInvoice', err);
    }

    // ── 3f. Bookings and waiting requests ───────────────────────
    // A business keeps its bookings when a customer's account goes (Booking.invitee_user_id is SET NULL), so while they
    // still name the account, those to come end as if the person had cancelled them (the seat, the room and the time are
    // free, and the business hears once), and the address, name, email, phone and answers go from all of them. The last
    // step before the account itself: a cancelled booking can't be taken back. What stopped here goes on with a retry.
    // Only the account's own: a booking a guest made, or the business typed in, with the same email stays.
    const cameSince = await moneyCame();
    if (cameSince) return stopDeletion('bookings', cameSince.table || null, cameSince);
    const running = await leavingMemberships.anyRunning(userId).catch((error) => error);
    if (running) return stopDeletion('memberships', 'PersonaMembership', running === true ? { code: 'MEMBERSHIP_BEGUN' } : running);
    // So does a visit of a schedule that was booked meanwhile, also one without a price: the delete in step 4 is refused for it.
    const visit = await require('../services/gig/schedules').visitBooked(userId).catch((error) => error);
    if (visit === true) return res.status(409).json(ACCOUNT_DELETE_VISIT_BOOKED_REPLY);
    if (visit) return stopDeletion('schedules', 'Gig', visit);
    const restores = [];
    let theirQuotes = null;
    let theirBills = null;
    const restoreBookings = async () => {
      for (const restore of restores) {
        await restore().catch((err) => logger.error('Bookings not put back after a failed account deletion', { userId, error: err.message }));
      }
    };
    try {
      const leavingCustomer = require('../services/scheduling/leavingCustomer');
      const email = await require('../services/scheduling/bookingService').confirmedEmailOf(req.user);
      theirQuotes = await require('../services/quotes/quoteNotices').ofLeaving(userId);
      // Once more, as one can have started or ended meanwhile. What was read before is good enough not to stop here.
      theirSchedules = await require('../services/gig/schedules').ofLeaving(userId).catch((err) => {
        logger.warn('Account deletion: schedules not read again', { userId, error: err.message });
        return theirSchedules;
      });
      const ended = await leavingCustomer.endComing(userId);
      restores.push((await require('../services/scheduling/bookingPlace').forgetAddresses(userId)).restore);
      const forgotten = await leavingCustomer.forgetCustomer(userId, email);
      restores.push(forgotten.restore);
      restores.push((await leavingCustomer.forgetVotes(userId)).restore);
      theirBills = await require('../services/businessMoney/leavingBills').ofLeaving(userId);
      if (forgotten.count) logger.info('Account deletion cleared the bookings', { userId, count: forgotten.count, ended });
    } catch (err) {
      await restoreBookings();
      return stopDeletion('bookings', 'Booking', err);
    }

    // Whom the last email goes to, once the account is gone (4c).
    const authNotify = require('../services/authNotifyService');
    const lastRecipient = await authNotify.loadRecipient(userId);

    // ── 4. Delete User row ───────────────────────────────────────
    // This triggers ON DELETE CASCADE for ~70+ tables (Posts, Gigs,
    // Wallet, Listings, Notifications, Chat participants, etc.)
    // Pulse's BEFORE DELETE trigger scrubs the author's replies atomically;
    // their nullable user_id then SET NULLs, preserving other people's branches.
    // If the delete fails, neither the scrub nor its count changes commit, and
    // a retry runs the dry run again: a record that must stay is refused there.
    const { error: deleteError } = await supabaseAdmin
      .from('User')
      .delete()
      .eq('id', userId);
    // Its answer can get lost after the account went: look once. Then what follows a deletion still has to happen.
    const { data: stillThere, error: lookError } = deleteError
      ? await supabaseAdmin.from('User').select('id').eq('id', userId).maybeSingle() : {};
    const wentAnyway = Boolean(deleteError && !lookError && !stillThere);
    if (wentAnyway) logger.warn('User row deleted, and the answer got lost', { userId, error: deleteError.message });

    if (deleteError && !wentAnyway) {
      logger.error('User row deletion failed', { userId, error: deleteError.message, errorCode: deleteError.code || null });
      // The account stays, so what its bookings had (3f) goes back: a business still has to know who came, and where.
      await restoreBookings();
      if (deleteError.code === '23503' && /A visit of this schedule is still booked/.test(deleteError.message)) {
        return res.status(409).json(ACCOUNT_DELETE_VISIT_BOOKED_REPLY);
      }
      return res.status(503).json(ACCOUNT_DELETE_UNAVAILABLE_REPLY);
    }

    // ── 4b. Persistent login: sign out everywhere ────────────────
    // Only now that the User row is gone: a failed delete above leaves the
    // account and its sessions as they were, so the person isn't signed out
    // of an account that still exists. Revoke every session/device/grant,
    // delete PushToken rows, kick sockets, record `account_deleted`. These
    // rows are FK'd to auth.users, so this runs before admin.deleteUser.
    // A failure here must not skip that deletion: with the User row gone
    // verifyToken already refuses these sessions, and deleting the auth user
    // ends their refresh tokens.
    await safeHook('account_deleted', () => authDeviceService.onAccountDeleted({
      userId,
      accessToken: accessTokenFromRequest(req),
      req,
    }));

    // ── 4d. Notices other people got about them ──────────────────
    // One read of the notices, after the account is gone; a failure is logged and never undoes the deletion.
    const { error: noticesError } = await supabaseAdmin.from('Notification').delete()
      .in('type', Object.keys(NOTICES_ABOUT_ONE_PERSON))
      .or([...new Set(Object.values(NOTICES_ABOUT_ONE_PERSON))].map((key) => `metadata->>${key}.eq.${userId}`).join(','));
    if (noticesError) logger.warn('Account deletion: notices about them not cleared', { userId, errorCode: noticesError.code || null });

    // Their quotes went with the account: so do the notices a business got of those, and it hears once of a job that ended this
    // way. Their unpaid bills stayed with whoever sent them, who hears once of each that it can't be paid any more.
    const told = await theirQuotes.finish(theirBills.ids).catch((err) => logger.warn('Account deletion: quote notices not cleared', { userId, error: err.message }));
    await theirBills.finish(told || undefined).catch((err) => logger.warn('Account deletion: bill notices not sent', { userId, error: err.message }));
    // Visits agreed to for the coming weeks went too: whoever counted on them hears it.
    await theirSchedules.finish();

    // ── 4c. The last email: the account was deleted ──────────────
    // For whoever didn't do this themselves. The answer doesn't wait for it, and it never fails the deletion.
    authNotify.accountDeleted({ recipient: lastRecipient }).catch(() => {});

    // ── 5. Delete Supabase Auth user ─────────────────────────────
    try {
      await deleteAuthUser(userId);
      logger.info('Supabase auth user deleted', { userId });
    } catch (authErr) {
      // User row is already gone — the account is deleted; finish the auth user in the background.
      logger.warn('Auth user deletion failed (DB user already removed); retrying', {
        userId,
        error: authErr.message,
      });
      retryAuthUserDeletion(userId);
    }

    // ── 6. Moments: the person's private photo and video files ───
    // Their Moments went with the User row (Post rows cascade), so nothing else would find these files again
    // (services/moments/momentMedia.js). In the background: the account is already deleted, and its answer
    // doesn't wait for storage or change with it.
    Promise.resolve()
      .then(async () => {
        const momentMedia = require('../services/moments/momentMedia');
        let count = await momentMedia.removeAccountFiles(userId);
        for (const penNameId of madeUpNameIds) count += await momentMedia.removeAccountFiles(penNameId);
        if (pinFiles.length) count += await require('../services/pulse/pins').removeAccountPinFiles(pinFiles);
        return count;
      })
      .then((count) => { if (count) logger.info('Account deletion removed Moment files', { userId, count }); })
      .catch((err) => logger.warn('Account deletion left Moment files', { userId, error: err.message }));

    logger.info('Account deleted successfully', { userId });
    res.json({ message: 'Account deleted successfully' });
  } catch (err) {
    // A check, the dry run or a home's retirement failed before the User row
    // was deleted: the account is still there, and a retry starts over.
    logger.error('Account deletion error', { userId, error: err.message, stack: err.stack });
    res.status(503).json(ACCOUNT_DELETE_UNAVAILABLE_REPLY);
  }
});

// ============================================================
// POST /api/users/:userId/report — Report an abusive user
// ============================================================

const reportUserSchema = Joi.object({
  reason: Joi.string()
    .valid('spam', 'harassment', 'inappropriate', 'misinformation', 'safety', 'other')
    .required(),
  details: Joi.string().max(1000).optional(),
  // "Report this card" (launch key holiday_card_memories; services/cardReports): the card the reporter received from
  // this person, shared with Pantopus admins for review, that card only. With the key off it reports the person alone.
  mail_id: Joi.string().uuid().optional(),
});

function isUserReportTableMissing(error) {
  const message = (error?.message || '').toLowerCase();
  return (
    error?.code === 'PGRST205' ||
    message.includes('relation "userreport" does not exist') ||
    message.includes('could not find the table')
  );
}

router.post('/:userId/report', verifyToken, validate(reportUserSchema), async (req, res) => {
  try {
    const { userId } = req.params;
    const { reason, details } = req.body;
    const reporterId = req.user.id;

    if (userId === reporterId) {
      return res.status(400).json({ error: 'You cannot report yourself' });
    }

    // Verify target user exists
    const { data: targetUser, error: userErr } = await supabaseAdmin
      .from('User')
      .select('id')
      .eq('id', userId)
      .maybeSingle();

    if (userErr) {
      logger.error('User report lookup error', { userId, reporterId, error: userErr.message });
      return res.status(500).json({ error: 'Failed to report user' });
    }

    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    // PostgreSQL accepts UUID aliases such as uppercase or unhyphenated input.
    if (targetUser.id === reporterId) {
      return res.status(400).json({ error: 'You cannot report yourself' });
    }

    if (req.body.mail_id && require('../services/holidayCardMedia').memoriesOn()) {
      try {
        const filed = await require('../services/cardReports').reportCard({
          reporterId, reportedId: targetUser.id, mailId: req.body.mail_id, reason, details });
        if (filed.created) {
          require('../services/adminAlerts').notifyReportToReview({ kind: 'card', reason, reportId: filed.reportId }).catch(() => {});
        }
        return res.json({
          message: filed.created
            ? 'Card reported. We will review it shortly.'
            : 'Card already reported. We will review it shortly.',
          already_reported: !filed.created,
          shared_card: true,
        });
      } catch (cardErr) {
        if (cardErr.code === 'CARD_NOT_FOUND') return res.status(404).json({ error: cardErr.message, code: cardErr.code });
        logger.error('Card report error', { reporterId, error: cardErr.message });
        return res.status(503).json({ error: 'Couldn’t send your report just now. Try again in a moment.', code: 'REPORT_UNAVAILABLE' });
      }
    }

    // Preserve legacy random-ID reports, including duplicate rows and their review state.
    const { data: existingReports, error: existingErr } = await supabaseAdmin
      .from('UserReport')
      .select('id')
      .eq('reported_user_id', targetUser.id)
      .eq('reported_by', reporterId)
      // One about a review or a Support Train of theirs isn't one about the person.
      .is('review_id', null)
      .is('support_train_id', null)
      .limit(1);
    const existingReport = existingReports?.[0] || null;

    if (existingErr) {
      if (isUserReportTableMissing(existingErr)) {
        logger.warn('UserReport table not yet migrated', { userId, reporterId });
        return res.status(503).json({
          error: 'Report feature is unavailable until database migrations are applied',
        });
      }
      logger.error('User report lookup error', { userId, reporterId, error: existingErr.message });
      return res.status(500).json({ error: 'Failed to report user' });
    }

    let alreadyReported = Boolean(existingReport);
    if (!existingReport) {
      // Reuse the existing UUID primary key to serialize simultaneous retries without
      // changing old reports or overwriting the first reason, details or review state.
      const reportId = crypto.createHash('sha256')
        .update(`pantopus:user-report:v1:${targetUser.id.toLowerCase()}:${reporterId.toLowerCase()}`)
        .digest('hex').slice(0, 32);
      const { data: inserted, error: insertErr } = await supabaseAdmin.from('UserReport').upsert({
        id: reportId,
        reported_user_id: targetUser.id,
        reported_by: reporterId,
        reason,
        details: details || null,
      }, { onConflict: 'id', ignoreDuplicates: true }).select('id');

      if (insertErr) {
        if (isUserReportTableMissing(insertErr)) {
          logger.warn('UserReport table not yet migrated', { userId, reporterId });
          return res.status(503).json({
            error: 'Report feature is unavailable until database migrations are applied',
          });
        }
        logger.error('User report insert error', { userId, reporterId, error: insertErr.message });
        return res.status(500).json({ error: 'Failed to report user' });
      }
      alreadyReported = !inserted?.length;
      if (inserted?.length) {
        require('../services/adminAlerts').notifyReportToReview({ kind: 'user', reason, reportId: inserted[0].id }).catch(() => {});
      }
    }

    res.json({
      message: alreadyReported
        ? 'User already reported. We will review it shortly.'
        : 'User reported successfully. We will review it shortly.',
      already_reported: alreadyReported,
    });
  } catch (err) {
    logger.error('User report error', { error: err.message, userId: req.params.userId });
    res.status(500).json({ error: 'Failed to report user' });
  }
});

// ============================================================
// POST /api/users/logout — Clear auth cookies (AUTH-3.3 / P1-7)
// ============================================================

// Logout does NOT require verifyToken + CSRF — it must work even when the
// access token has expired or the CSRF cookie is stale. Clearing cookies is
// safe regardless of auth state; the worst an attacker can do via CSRF is
// log the user out, which is low-severity.
//
// Persistent login (CONTRACT "/logout"): body { scope:'local'|'others'|'global',
// deviceId?, refreshToken? }, optional Bearer, optional DPoP.
//   local  — cookie clearing + revoke the presented access JWT ALWAYS (as
//            before); registry side effects (revoke that session row, device
//            push tokens, that device's grants) ONLY with proof: a valid Bearer
//            whose session is bound to `deviceId`, or a `refreshToken` whose
//            session's bound key verifies the DPoP (rth checked).
//   others / global — verifyToken (+CSRF for cookies) + X-Step-Up
//            (`revoke_sessions`), then revokeOthers / revokeAll (lockdown).
//
// A local logout whose revocation can't be saved answers 503, and nobody
// repeats it: the apps wipe their tokens and the web clears its cookies first.
// This process repeats it instead, with backoff, for about five minutes, and
// meanwhile reads the verified session as signed out
// (authSessionService.markSignOutPending). A restart forgets the retries.
const LOGOUT_RETRY_WINDOW_MS = 5 * 60 * 1000;
const LOGOUT_RETRY_MAX_DELAY_MS = 30 * 1000;
const LOGOUT_RETRY_MAX_PENDING = 500;
const pendingLogouts = new Map(); // hash of the presented token -> sign-out

/** One local logout's work. runLocalSignOut repeats only the steps that haven't succeeded. */
function localSignOut(req, { accessToken, refreshToken, deviceId, dpop }) {
  const token = accessToken || refreshToken;
  return {
    key: token ? authSessionService.hashToken(token) : null,
    accessToken,
    refreshToken,
    deviceId,
    dpop,
    // The security event keeps only the address and user agent of the request.
    req: { ip: req.ip, headers: { 'user-agent': getHeader(req, 'user-agent') } },
    verified: !accessToken,
    userId: null,
    sessionId: null,
    registryDone: false,
    providerDone: false,
    attempts: 0,
    until: 0,
    running: null,
  };
}

/** One attempt at a time: a repeated logout can meet a retry in flight. */
function attemptLocalSignOut(s) {
  const attempt = (s.running || Promise.resolve()).catch(() => {}).then(() => runLocalSignOut(s));
  s.running = attempt;
  return attempt;
}

async function runLocalSignOut(s) {
  s.attempts += 1;
  if (!s.verified) {
    // Verify the signed token even when GoTrue already removed its session in a
    // previous partial attempt. The registry must still be revocable on retry.
    const { verifyAccessToken } = require('../services/accessTokenVerifier');
    const verified = await verifyAccessToken(s.accessToken, { authClient: supabase, allowExpiredForRevocation: true });
    if (!verified.ok && verified.reason === 'busy') throw authSessionService.authUnavailableError(verified.error);
    if (verified.ok) {
      s.userId = verified.user.id;
      s.sessionId = authSessionService.sessionClaimsFromAccessToken(s.accessToken)?.id || null;
    }
    s.verified = true;
  }
  if (!s.registryDone) {
    if (s.userId || (s.refreshToken && s.dpop)) {
      await authDeviceService.logoutLocal({
        userId: s.userId, bearerSessionId: s.sessionId, deviceId: s.deviceId, refreshToken: s.refreshToken, dpop: s.dpop, req: s.req,
      });
    }
    s.registryDone = true;
  }
  if (!s.providerDone) {
    // Commit application revocation before removing the provider session.
    // Invalid/missing credentials still allow idempotent local cookie clearing.
    if (s.accessToken && !(await revokeSessionByAccessToken(s.accessToken, { source: 'logout' }))) {
      throw authSessionService.authUnavailableError();
    }
    s.providerDone = true;
  }
}

/** Keep retrying a local sign-out that failed. False when it can't be queued. */
function retryLocalSignOut(s) {
  // Worth repeating: a proven session, or a token whose check couldn't run.
  const proven = s.userId || (s.refreshToken && s.dpop);
  if (!s.key || (s.verified && !proven)) return false;
  if (!pendingLogouts.has(s.key)) {
    if (pendingLogouts.size >= LOGOUT_RETRY_MAX_PENDING) {
      logger.error('auth.logout.retry_queue_full', { pending: pendingLogouts.size });
      return false;
    }
    s.until = Date.now() + LOGOUT_RETRY_WINDOW_MS;
    pendingLogouts.set(s.key, s);
    scheduleLocalSignOut(s, 1000);
  }
  if (s.sessionId) authSessionService.markSignOutPending(s.sessionId, s.userId, s.until);
  return true;
}

function scheduleLocalSignOut(s, delayMs) {
  const timer = setTimeout(async () => {
    if (pendingLogouts.get(s.key) !== s) return;
    try {
      await attemptLocalSignOut(s);
      pendingLogouts.delete(s.key);
      logger.info('auth.logout.retry_saved', { userId: s.userId, sessionId: s.sessionId, attempts: s.attempts });
    } catch (err) {
      const nextMs = Math.min(delayMs * 2, LOGOUT_RETRY_MAX_DELAY_MS);
      if (Date.now() + nextMs > s.until) {
        pendingLogouts.delete(s.key);
        logger.error('auth.logout.retry_gave_up', { userId: s.userId, sessionId: s.sessionId, attempts: s.attempts, errorCode: err.code || null });
        return;
      }
      if (s.sessionId) authSessionService.markSignOutPending(s.sessionId, s.userId, s.until);
      scheduleLocalSignOut(s, nextMs);
    }
  }, delayMs * (0.8 + Math.random() * 0.4));
  timer.unref();
}

router.post(
  '/logout',
  logoutLimiter,
  whenRemoteLogout(verifyToken),
  whenRemoteLogout(requireStepUp('revoke_sessions')),
  async (req, res) => {
    const scope = logoutScope(req);
    if (!scope) {
      return res.status(400).json({ error: 'scope must be one of: local, others, global', code: 'BAD_REQUEST' });
    }

    if (scope === 'others' || scope === 'global') {
      // Direct handler calls (tests) skip the conditional middleware.
      if (!req.user?.id) {
        return res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
      }
      const userId = req.user.id;
      const accessToken = accessTokenFromRequest(req);
      const sid = currentSessionId(req);
      try {
        if (scope === 'others') {
          const result = await authDeviceService.revokeOthers({ userId, currentSessionId: sid, accessToken, req });
          logger.info('Logout (others) completed', { userId, revoked: result.revoked });
          return res.json({ success: true, revoked: result.revoked });
        }
        const result = await authDeviceService.revokeAll({
          userId,
          accessToken,
          req,
          reason: 'lockdown',
          eventType: 'lockdown',
        });
        clearAuthCookies(res);
        // This browser's saved data goes with the session (Instant Screens contract §5).
        res.set('Clear-Site-Data', '"storage"');
        logger.info('Logout (global) completed', { userId, revoked: result.revoked });
        return res.json({ success: true, revoked: result.revoked });
      } catch (err) {
        logger.error('Logout scope error', { userId, scope, error: err.message, stack: err.stack });
        return res.status(err.authBusy ? 503 : 500).json({ error: 'Could not sign out other devices', code: err.authBusy ? 'AUTH_UNAVAILABLE' : 'INTERNAL' });
      }
    }

    // scope === 'local'
    clearAuthCookies(res);
    // This browser's saved data goes with the session (Instant Screens contract §5).
    res.set('Clear-Site-Data', '"storage"');

    const presentedAccess = getLogoutAccessToken(req);
    const accessToken = typeof presentedAccess === 'string' && presentedAccess ? presentedAccess : null;
    const presentedRefresh = req.body?.refreshToken || req.body?.refresh_token;
    const refreshToken = typeof presentedRefresh === 'string' && presentedRefresh ? presentedRefresh : null;
    const deviceId = typeof req.body?.deviceId === 'string' && req.body.deviceId ? req.body.deviceId : undefined;
    // A proof is checked once (its jti is spent); retries reuse the result.
    let dpop = null;
    if (getHeader(req, 'dpop')) {
      const result = await verifyDpop(req, refreshToken ? { refreshToken } : {});
      if (result.ok) dpop = result.dpop;
      else logger.warn('auth.logout.dpop_invalid', { errorCode: result.code });
    }

    const fresh = localSignOut(req, { accessToken, refreshToken, deviceId, dpop });
    // The same token again continues the sign-out already being retried.
    const pending = fresh.key ? pendingLogouts.get(fresh.key) : null;
    const signOut = pending || fresh;
    try {
      await attemptLocalSignOut(signOut);
    } catch (err) {
      const retrying = retryLocalSignOut(signOut);
      logger.warn('auth.logout.incomplete', { errorCode: err.code || 'AUTH_UNAVAILABLE', retrying });
      return res.status(503).json({ code: 'AUTH_UNAVAILABLE',
        error: 'Local sign-in data was cleared, but server sign-out could not be confirmed. Please try again.' });
    }
    if (pending) pendingLogouts.delete(pending.key);

    logger.info('Logout completed', {
      hasAccessToken: Boolean(accessToken),
      sessionRevoked: Boolean(accessToken),
    });

    res.json({ success: true });
  }
);

// The profile page (services/profilePage) finds and opens people exactly as these reads do.
router.profileReads = {
  PUBLIC_USER_PROFILE_SELECT,
  getLocalProfileByLegacyRouteHandle,
  getLocalProfileByLegacyRouteId,
  isNotAnIdError,
  canAccessPublicUserProfile,
  canAccessLegacyLocalProfileRoute,
  applyLocalProfilePublicOverlay,
  withLocalProfileNameForViewer,
  canSeeProfileArea,
  previewProfileAccess,
};

module.exports = router;
