/**
 * Feature flag service.
 *
 * Audience Profile design v2 §19 acceptance criterion 15. The flag has
 * three tiers of access:
 *
 *   1. enabled_globally           — all users see the feature.
 *   2. enabled_for_internal_team  — users with role IN ('admin','staff').
 *   3. beta_user_ids              — explicit per-user enablement.
 *
 * A user gets the feature if ANY of those three is true. Unknown flags stay
 * off; shipped flags are enabled through migrations when they graduate from
 * beta rollout to normal app behavior.
 *
 * Caching: getFlag results are cached in-process for 60s. The cache is
 * primary-key'd by flag_name; admin updates invalidate the entry through
 * `invalidateFlagCache(flagName)` so flipping a flag from the admin route
 * takes effect on the next request rather than waiting for the TTL.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');

const FLAG_TTL_MS = 60_000;
const INTERNAL_ROLES = new Set(['admin', 'staff']);

const _flagCache = new Map(); // flag_name -> { value, expiresAt }

function _isFresh(entry) {
  return entry && entry.expiresAt > Date.now();
}

// One read per switch at a time: whoever asks while it is under way shares it. Nothing of a failed read is kept, and a
// read overtaken by invalidateFlagCache still answers those already waiting for it, as their own reads did, but isn't kept.
const _flagReads = new Map(); // flag_name -> promise of { value } or { error }

function _readFlag(flagName) {
  const underWay = _flagReads.get(flagName);
  if (underWay) return underWay;
  const read = Promise.resolve(supabaseAdmin
    .from('FeatureFlag')
    .select('*')
    .eq('flag_name', flagName)
    .maybeSingle())
    .then(({ data, error }) => {
      if (error) {
        logger.warn('feature_flag.fetch_error', { flagName, error: error.message });
        return { error };
      }
      // Cache `null` for unknown flags too — a misspelled flag name should not
      // hit the DB on every request. The 60s TTL gives an admin who creates
      // the flag a bounded propagation time.
      const value = data ? _copyOf(data) : null;
      if (_flagReads.get(flagName) === read) _flagCache.set(flagName, { value, expiresAt: Date.now() + FLAG_TTL_MS });
      return { value };
    })
    .finally(() => {
      if (_flagReads.get(flagName) === read) _flagReads.delete(flagName);
    });
  _flagReads.set(flagName, read);
  return read;
}

const _copyOf = (flag) => ({ ...flag, beta_user_ids: Array.isArray(flag.beta_user_ids) ? [...flag.beta_user_ids] : [] });

// The switch as it is held here: read only, never handed out.
async function _heldFlag(flagName, { orThrow = false } = {}) {
  const cached = _flagCache.get(flagName);
  if (_isFresh(cached)) return cached.value;
  const { value, error } = await _readFlag(flagName);
  if (error) {
    // The value read last, while one is still held: null reads as "off" to every caller, so one failed refresh
    // switched a feature off for whoever asked just then.
    if (!cached && orThrow) throw new Error(`Feature flag read failed: ${error.message}`);
    return cached ? cached.value : null;
  }
  return value;
}

/** The switch's row, or null for an unknown one: a copy of the caller's own, so changing it changes nobody else's. */
async function getFlag(flagName, options) {
  const flag = await _heldFlag(flagName, options);
  return flag && _copyOf(flag);
}

function invalidateFlagCache(flagName) {
  if (flagName) {
    _flagCache.delete(flagName);
    _flagReads.delete(flagName);
    return;
  }
  _flagCache.clear();
  _flagReads.clear();
}

function _flagAllowsUser(flag, user) {
  if (!flag) return false;
  if (flag.enabled_globally) return true;
  if (flag.enabled_for_internal_team && user && INTERNAL_ROLES.has(String(user.role || '').toLowerCase())) {
    return true;
  }
  const beta = Array.isArray(flag.beta_user_ids) ? flag.beta_user_ids : [];
  if (user?.id && beta.includes(user.id)) return true;
  return false;
}

async function _fetchUserMinimal(userId) {
  if (!userId) return null;
  const { data } = await supabaseAdmin
    .from('User')
    .select('id, role')
    .eq('id', userId)
    .maybeSingle();
  return data || null;
}

/**
 * Returns true iff the user has the named flag enabled. Pass either:
 *   - a userId string (we'll fetch the User.role for the internal-team check), OR
 *   - a `{ id, role }` user object (preferred — saves a DB hit when the
 *     route already has the row from req.user).
 */
async function isFeatureEnabled(flagName, userOrId) {
  const flag = await _heldFlag(flagName);
  if (!flag) return false;
  if (flag.enabled_globally) return true;
  let user = userOrId;
  if (typeof userOrId === 'string') {
    // Only the internal team goes by the person's role; the list of chosen people goes by their id.
    user = flag.enabled_for_internal_team ? await _fetchUserMinimal(userOrId) : { id: userOrId };
  }
  return _flagAllowsUser(flag, user);
}

/**
 * isFeatureEnabled, for a caller that must tell "off" from "couldn't be read" (Needs you says "You're all set" only
 * when everything answered). Throws when the switch can't be read and no earlier answer is held.
 */
async function isFeatureEnabledOrThrow(flagName, user) {
  return _flagAllowsUser(await _heldFlag(flagName, { orThrow: true }), user);
}

/**
 * Whether this person has every one of these at this moment, past what is held here: for a job, right before it says or does something by itself, as
 * somebody may have switched it off on another server a second ago. One read for all of them. Throws when they can't be read.
 */
async function areFeaturesEnabledNow(flagNames, user) {
  const { data, error } = await supabaseAdmin.from('FeatureFlag').select('flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids').in('flag_name', flagNames);
  if (error) throw new Error(`Feature flags read failed: ${error.message}`);
  return flagNames.every((name) => _flagAllowsUser(data.find((flag) => flag.flag_name === name), user));
}

/**
 * Whether this person has had it without a break since then, for a switch that notes when it went off and who kept it (`limits.offs`, the automatic hold's). For a page: the database decides before
 * anything is done (hold_switch_since). Unread, nothing speaks against it.
 */
async function hadSince(flagName, userId, since) {
  const flag = await _heldFlag(flagName);
  const offs = (flag?.limits?.offs || []).filter((off) => Date.parse(off.at) > Date.parse(since) && !(off.keep || []).includes(userId));
  if (!offs.length) return true;
  return offs.every((off) => off.team) && INTERNAL_ROLES.has(String((await _fetchUserMinimal(userId))?.role || '').toLowerCase());
}

/** Whether anybody at all has it: everyone, the internal team or a list of chosen people. For what is said to everybody (the privacy page). Throws when unread. */
async function isOnForSomebody(flagName) {
  const flag = await _heldFlag(flagName, { orThrow: true });
  return Boolean(flag && (flag.enabled_globally || flag.enabled_for_internal_team || flag.beta_user_ids.length));
}

async function setFlag(flagName, updates = {}) {
  const allowed = ['enabled_globally', 'enabled_for_internal_team', 'beta_user_ids', 'description'];
  const payload = { updated_at: new Date().toISOString() };
  for (const key of allowed) {
    if (key in updates) payload[key] = updates[key];
  }
  // Upsert, not update: flags no longer need a pre-seeded row to be
  // flippable. For the address rollout flags this is load-bearing — a row's
  // mere existence overrides the environment variable in
  // utils/addressRolloutFlags.js, so seeding rows for unflipped flags would
  // permanently disconnect the env control. Instead, the row is created the
  // first time an admin actually sets the flag, and deleting it hands control
  // back to the environment. (flag_name has a full UNIQUE constraint, so the
  // onConflict target is safe.)
  const { data, error } = await supabaseAdmin
    .from('FeatureFlag')
    .upsert({ flag_name: flagName, ...payload }, { onConflict: 'flag_name' })
    .select()
    .maybeSingle();
  invalidateFlagCache(flagName);
  if (error) {
    logger.error('feature_flag.set_error', { flagName, error: error.message });
    return null;
  }
  return data || null;
}

module.exports = {
  isFeatureEnabled,
  isFeatureEnabledOrThrow,
  areFeaturesEnabledNow,
  isOnForSomebody,
  hadSince,
  getFlag,
  setFlag,
  invalidateFlagCache,
  // Exposed for tests + the admin route.
  INTERNAL_ROLES,
  _flagAllowsUser,
};
