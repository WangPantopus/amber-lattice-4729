/**
 * Home IAM Permission Helper
 *
 * Replaces the old boolean-flag permission system (can_manage_home, etc.)
 * with the new IAM system (role_base + HomeRolePermission + HomePermissionOverride).
 *
 * The backend uses supabaseAdmin (service_role), so RLS is bypassed.
 * We replicate the permission logic from the DB functions here for
 * efficient server-side checks without extra round-trips.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const directDb = require('../config/directDb');
const logger = require('../utils/logger');
const { userFacing } = require('./userFacingError');

const {
  HOME_PERMISSIONS, OLD_TO_NEW_PERM, ROLE_RANK, EMERGENCY_VIEW, seesEmergencyInfo, claimKeeps, stepsAside, resolveHomeRole,
  currentOccupancy, ageAllows, effectiveRole, UNPROVEN_SOURCES } = require('./homeAccessPolicy');

function accessUnavailable() {
  return userFacing(Object.assign(new Error('Could not check Home access. Please retry.'), {
    code: 'HOME_ACCESS_UNAVAILABLE', status: 503, statusCode: 503,
  }));
}

async function checked(query) {
  let result;
  try { result = await query; } catch (_) { throw accessUnavailable(); }
  if (!result || result.error) throw accessUnavailable();
  return result.data;
}

// Home claims PR 3: a proof always beats a claim (home_proof_holder, home_claim_set_aside and home_effective_access in
// SQL; keep these aligned). Someone who proved the address: source address or legacy, an adult, living there as a member.
const PROOF_SOURCES = new Set(['address', 'legacy']);
const PROOF_ROLES = new Set(['owner', 'admin', 'manager', 'lease_resident', 'member']);
const holdsProof = (occupancy, role) => PROOF_SOURCES.has(occupancy?.verification_source) && PROOF_ROLES.has(role)
  && (occupancy.age_band == null || occupancy.age_band === 'adult');
/** Is this person's claim stepping back for someone who proved the address (SQL home_claim_set_aside)? */
async function claimSetAside(homeId, userId) {
  const setAside = await checked(supabaseAdmin.rpc('home_claim_set_aside', { p_home_id: homeId, p_user_id: userId }));
  if (typeof setAside !== 'boolean') throw accessUnavailable();
  return setAside;
}
/**
 * Somebody who proved the address and was let in because nobody at home answered in the seven days to object, while no one
 * there has said yes to them since (SQL home_newcomer_unanswered). The row tells who can't be one, without another read.
 */
async function newcomerUnanswered(occupancy) {
  if (occupancy?.verification_source !== 'address' || !occupancy.challenge_window_ends_at || !occupancy.verified_at
    || !(Date.parse(occupancy.verified_at) >= Date.parse(occupancy.challenge_window_ends_at))) return false;
  const waits = await checked(supabaseAdmin.rpc('home_newcomer_unanswered', { p_home_id: occupancy.home_id, p_user_id: occupancy.user_id }));
  if (typeof waits !== 'boolean') throw accessUnavailable();
  return waits;
}
// This person's rows at a Home, embedded in a read of that Home (PostgREST resource embedding, one query): their
// occupancy, their verified ownership, their permission overrides, whether anyone else there has access by a claim, and
// whether a household vote about removing them is open (SQL home_removal_vote_open). A read of the Home that needs more
// of it than its id and owner_id (homeListService) adds these to its own columns and gives the row to getUserAccess.
const PERSON_ROWS = 'occupancy:HomeOccupancy(*), owner:HomeOwner(id, subject_type, owner_status), '
  + 'overrides:HomePermissionOverride(permission, allowed), other_claims:HomeOccupancy(id), removal_votes:HomeQuorumAction(id)';
function onlyPersonRows(query, userId) {
  return query
    .eq('occupancy.user_id', userId)
    .eq('owner.subject_id', userId).eq('owner.subject_type', 'user').eq('owner.owner_status', 'verified')
    .eq('overrides.user_id', userId)
    .eq('other_claims.verification_source', 'claim').neq('other_claims.user_id', userId)
    .limit(1, { referencedTable: 'other_claims' })
    .eq('removal_votes.action_type', 'REMOVE_MEMBER').in('removal_votes.state', ['proposed', 'collecting_votes'])
    .gt('removal_votes.expires_at', new Date().toISOString()).eq('removal_votes.metadata->>target_user_id', userId)
    .limit(1, { referencedTable: 'removal_votes' });
}
function homeWithPersonRows(homeId, userId) {
  return onlyPersonRows(supabaseAdmin.from('Home').select(`id, owner_id, ${PERSON_ROWS}`).eq('id', homeId), userId)
    .maybeSingle();
}

const settle = (read) => read.then((value) => ({ value }), (error) => ({ error }));

// Every role's rows (a few dozen): which role applies is known only once the occupancy is read. Settled, so their
// failure counts only where the decision uses them.
const readRoleRows = () => settle(checked(supabaseAdmin.from('HomeRolePermission').select('role_base, permission, allowed')));

// The rows getUserAccess decides from, through the Data API: the Home with this person's rows embedded, and every
// role's rows. One round trip of two calls.
function apiAccessRows(homeId, userId) {
  return Promise.all([checked(homeWithPersonRows(homeId, userId)), readRoleRows()])
    .then(([home, roleRead]) => ({ home, roleRead }));
}

// The same rows in one query on a direct connection (config/directDb.js), with homeWithPersonRows's filters. The
// database builds the JSON as PostgREST does, so values arrive exactly as the Data API sends them: timestamps as
// text, not Date objects, and embedded rows as jsonb, whose keys come in jsonb's order (callers compare access
// results as JSON text). $2 and $3 are the same person: a uuid for the id columns, text for the vote's metadata.
const ACCESS_ROWS_SQL = `
select
  (select json_build_object(
     'id', h.id,
     'owner_id', h.owner_id,
     'occupancy', coalesce((select jsonb_agg(o) from "HomeOccupancy" o where o.home_id = h.id and o.user_id = $2), '[]'),
     'owner', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'subject_type', w.subject_type, 'owner_status', w.owner_status))
       from "HomeOwner" w
       where w.home_id = h.id and w.subject_id = $2 and w.subject_type = 'user' and w.owner_status = 'verified'), '[]'),
     'overrides', coalesce((select jsonb_agg(jsonb_build_object('permission', p.permission, 'allowed', p.allowed))
       from "HomePermissionOverride" p where p.home_id = h.id and p.user_id = $2), '[]'),
     'other_claims', coalesce((select jsonb_agg(jsonb_build_object('id', c.id)) from (
       select c.id from "HomeOccupancy" c
       where c.home_id = h.id and c.verification_source = 'claim' and c.user_id <> $2 limit 1) c), '[]'),
     'removal_votes', coalesce((select jsonb_agg(jsonb_build_object('id', v.id)) from (
       select v.id from "HomeQuorumAction" v
       where v.home_id = h.id and v.action_type = 'REMOVE_MEMBER' and v.state in ('proposed', 'collecting_votes')
         and v.expires_at > $4 and v.metadata->>'target_user_id' = $3 limit 1) v), '[]'))
   from "Home" h where h.id = $1) as home,
  (select coalesce(json_agg(json_build_object('role_base', r.role_base, 'permission', r.permission, 'allowed', r.allowed)), '[]')
   from "HomeRolePermission" r) as roles`;

async function directAccessRows(homeId, userId) {
  const [row] = await directDb.read('home_access', ACCESS_ROWS_SQL, [homeId, userId, userId, new Date().toISOString()]);
  return { home: row ? row.home : null, roleRead: { value: row ? row.roles : null } };
}

// Which parts of two reads of those rows differ (shadow mode). Lists may come back in any order, and of the claim
// and vote checks only whether there is a row counts, as in the decision.
function accessRowsDiffer(a, b) {
  const listed = (rows) => (Array.isArray(rows) ? rows.map((row) => JSON.stringify(row)).sort() : rows ?? null);
  const any = (rows) => (Array.isArray(rows) ? rows.length > 0 : rows ?? null);
  const view = ({ home, roleRead }) => ({
    home: home ? [home.id, home.owner_id] : null,
    occupancy: home ? home.occupancy : null,
    owner: home ? home.owner : null,
    overrides: home ? listed(home.overrides) : null,
    other_claims: home ? any(home.other_claims) : null,
    removal_votes: home ? any(home.removal_votes) : null,
    roles: roleRead.error ? undefined : listed(roleRead.value),
  });
  const [x, y] = [view(a), view(b)];
  return Object.keys(x).filter((key) => x[key] !== undefined && JSON.stringify(x[key]) !== JSON.stringify(y[key]));
}

// DIRECT_DB_READS (config/directDb.js) picks the path. "on": the direct read, falling back to the Data API on any
// failure but a malformed id, which the Data API refuses too. "shadow": the Data API decides and the direct read is
// compared with it.
async function readAccessRows(homeId, userId) {
  const mode = directDb.mode();
  if (mode === 'on') {
    try {
      return await directAccessRows(homeId, userId);
    } catch (error) {
      if (error.code === '22P02') throw accessUnavailable();
      directDb.fellBack('home_access', error);
      return apiAccessRows(homeId, userId);
    }
  }
  if (mode !== 'shadow') return apiAccessRows(homeId, userId);
  const started = performance.now();
  const direct = directAccessRows(homeId, userId)
    .then((rows) => ({ rows, ms: performance.now() - started }), (error) => ({ error }));
  const api = await apiAccessRows(homeId, userId);
  const apiMs = performance.now() - started;
  direct.then(({ rows, ms, error }) => directDb.compared('home_access', error
    ? { error } : { differs: accessRowsDiffer(api, rows), directMs: ms, apiMs }));
  return api;
}

// At most one embedded row (one occupancy per person and Home, one current ownership): more is unreadable, as a
// `.maybeSingle()` read of them on their own would be.
function oneRow(rows) {
  if (!Array.isArray(rows) || rows.length > 1) throw accessUnavailable();
  return rows[0] || null;
}

/**
 * Resolve one current effective policy. Unknown verification does not attest
 * membership; missing age is preserved as historical adult-compatible data.
 * Errors throw so callers cannot turn an unreadable deny into a base grant.
 *
 * Every read the decision may need goes out at once, in one round trip
 * (readAccessRows): the Home with this person's rows embedded, and every
 * role's rows. Each answer is used exactly where the decision needs it.
 * A claim's set-aside check stays a second step; it applies to claims only, and the one for a newcomer nobody answered
 * only to somebody let in at the end of the seven days.
 * `rows`: those reads' answer ({ home, roleRead }) from a caller that made them just now for this Home and this person
 * together with its own (homeListService.readState).
 */
async function getUserAccess(homeId, userId, { rows = null } = {}) {
  const empty = { permissions: [], role_base: null, effective_role_base: null,
    occupancy: null, hasAccess: false, isOwner: false };
  if (!homeId || !userId) return empty;
  const used = ({ value, error }) => {
    if (error) throw error;
    return value;
  };
  const { home, roleRead } = rows || await readAccessRows(homeId, userId);
  if (!home) return empty;
  const occupancy = oneRow(home.occupancy);
  const owner = oneRow(home.owner);
  // Lists of at most one row: is there any? Unreadable only where the decision uses it.
  const anyRow = rows => (Array.isArray(rows) ? { value: rows.length > 0 } : { error: accessUnavailable() });
  const otherClaimRead = anyRow(home.other_claims);
  const removalVoteRead = anyRow(home.removal_votes);
  const role = resolveHomeRole(occupancy);
  const verifiedOccupancy = currentOccupancy(occupancy) && occupancy.verification_status === 'verified' && !!role;
  const ownership = home.owner_id === userId || (owner && owner.subject_type === 'user')
    || (verifiedOccupancy && role === 'owner');
  // An explicit revoked/ended/pending occupancy fences a stale ownership pointer.
  const admitted = occupancy ? verifiedOccupancy : !!ownership;
  if (!admitted) return { ...empty, occupancy, role_base: role,
    verificationRequired: currentOccupancy(occupancy) && !!role
      && ['unverified', 'provisional', 'provisional_bootstrap', 'pending_doc', 'pending_postcard',
        'pending_approval', 'pending', 'none'].includes(occupancy.verification_status) };

  const ownerEntitlement = !!ownership;
  const baseRole = ownerEntitlement ? 'owner' : role;
  const allRoleRows = used(roleRead);
  const { overrides } = home;
  if (!Array.isArray(allRoleRows)) throw accessUnavailable();
  const roleRows = allRoleRows.filter(row => row && row.role_base === baseRole);
  if (![roleRows, overrides].every(rows => Array.isArray(rows)
    && rows.every(row => row && typeof row.permission === 'string' && typeof row.allowed === 'boolean'))) {
    throw accessUnavailable();
  }
  const allowed = new Set(ownerEntitlement ? HOME_PERMISSIONS : []);
  for (const row of (roleRows || [])) {
    if (row.allowed === true) allowed.add(row.permission);
    else allowed.delete(row.permission);
  }
  for (const row of (overrides || [])) {
    if (row.allowed === true) allowed.add(row.permission);
    else allowed.delete(row.permission);
  }
  const age = occupancy?.age_band;
  let permissions = HOME_PERMISSIONS.filter(permission => allowed.has(permission) && ageAllows(age, permission));
  // A claim keeps only the overview and Tasks of its role (claimKeeps) while someone who proved the address hasn't said
  // they live here too, and someone who proved the address at a Home with a claim sees who lives there (members.view) to decide about it.
  const setAside = !ownerEntitlement && occupancy?.verification_source === 'claim' && await claimSetAside(homeId, userId);
  // A newcomer nobody at home said yes to keeps the same, and what somebody gave them by hand.
  const waits = !ownerEntitlement && stepsAside(role) && await newcomerUnanswered(occupancy);
  if (setAside) {
    const defaults = new Set(roleRows.filter(row => row.allowed === true).map(row => row.permission));
    permissions = permissions.filter(permission => defaults.has(permission) && claimKeeps(role, permission));
  } else if (waits) {
    const given = new Set(overrides.filter(row => row.allowed === true).map(row => row.permission));
    permissions = permissions.filter(permission => claimKeeps(role, permission) || given.has(permission));
  } else if (holdsProof(occupancy, role) && !permissions.includes('members.view')
    && !overrides.some(row => row.permission === 'members.view' && row.allowed === false)
    && used(otherClaimRead)) {
    permissions = HOME_PERMISSIONS.filter(permission => permission === 'members.view' || permissions.includes(permission));
  }
  // Home claims PR 5: someone a household vote may remove keeps their access while the vote is open, but not the
  // power to bring people in or decide about them (home_effective_access drops it the same way in SQL).
  if (!ownerEntitlement && permissions.includes('members.manage') && used(removalVoteRead)) {
    permissions = permissions.filter(permission => permission !== 'members.manage');
  }
  // Last, because the database doesn't know this one: who may read the emergency information (homeAccessPolicy).
  const refused = [...roleRows, ...overrides].some(row => row.permission === 'sensitive.view' && row.allowed === false)
    && !permissions.includes('sensitive.view');
  // Living there opens it once the roles' agreed rows are in (a member reads the documents, 20261229400000_household_roles):
  // everything the roles gain begins together. Until then only `sensitive.view` does.
  const rolesAgreed = allRoleRows.some(row => row?.role_base === 'member' && row.permission === 'docs.view' && row.allowed === true);
  if (seesEmergencyInfo({ role: baseRole, age, permissions, refused, setAside: setAside || waits, agreed: rolesAgreed })) permissions = [...permissions, EMERGENCY_VIEW];
  return {
    permissions, role_base: role || 'owner',
    effective_role_base: effectiveRole(ownerEntitlement ? 'owner' : role, age),
    occupancy, hasAccess: true,
    // Existing owner shortcuts must never reinstate a minor's hard-denied powers.
    isOwner: ownerEntitlement && (age == null || age === 'adult'),
  };
}

async function hasPermission(homeId, userId, permission) {
  const access = await getUserAccess(homeId, userId);
  return access.hasAccess && access.permissions.includes(permission);
}

async function checkHomePermission(homeId, userId, permission = null) {
  const access = await getUserAccess(homeId, userId);
  if (!access.hasAccess || !permission) return access;
  const requested = OLD_TO_NEW_PERM[permission] || [permission];
  return { ...access, hasAccess: requested.some(value => access.permissions.includes(value)) };
}

async function getActiveOccupancy(homeId, userId) {
  const occupancy = await checked(supabaseAdmin.from('HomeOccupancy').select('*')
    .eq('home_id', homeId).eq('user_id', userId).maybeSingle());
  return currentOccupancy(occupancy) && occupancy.verification_status === 'verified'
    && resolveHomeRole(occupancy) ? occupancy : null;
}

/** Own onboarding/personal progress only. This is deliberately not membership.
 * Callers must return only the caller's records/status and public state-level
 * guidance. Never use it to authorize shared Home content or operations.
 */
async function getHomePersonalContext(homeId, userId) {
  if (!homeId || !userId) return null;
  const [home, occupancy] = await Promise.all([
    checked(supabaseAdmin.from('Home').select('id').eq('id', homeId).maybeSingle()),
    checked(supabaseAdmin.from('HomeOccupancy').select('*')
      .eq('home_id', homeId).eq('user_id', userId).maybeSingle()),
  ]);
  return home && currentOccupancy(occupancy) && resolveHomeRole(occupancy)
    && ['verified', 'unverified', 'provisional', 'provisional_bootstrap', 'pending_doc',
      'pending_postcard', 'pending_approval', 'pending', 'none'].includes(occupancy.verification_status)
    ? { occupancy } : null;
}

/**
 * Map legacy role text to role_base enum value
 */
function mapLegacyRole(role) {
  const map = {
    owner: 'owner',
    admin: 'admin',
    property_manager: 'manager',
    manager: 'manager',
    tenant: 'lease_resident',
    roommate: 'member',
    renter: 'lease_resident',
    family: 'member',
    member: 'member',
    caregiver: 'restricted_member',
    restricted_member: 'restricted_member',
    guest: 'guest',
    lease_resident: 'lease_resident',
    service_provider: 'service_provider',
  };
  return map[role] || 'member';
}

/**
 * Get role rank for comparisons
 */
function getRoleRank(roleBase) {
  return ROLE_RANK[roleBase] || 0;
}

// ============================================================
// Rank Enforcement Helpers
// ============================================================

/**
 * Check whether an actor is allowed to mutate (role change, removal, etc.)
 * a target user based on role hierarchy.
 *
 * Rules:
 *   - Only owner can create or modify another owner.
 *   - Non-owner cannot modify a user with rank >= their own.
 *   - (Sole-owner self-demotion is checked at the route level, not here.)
 *
 * @param {string} actorRoleBase - The acting user's role_base
 * @param {string} targetRoleBase - The target user's role_base
 * @returns {{ allowed: boolean, reason?: string }}
 */
function assertCanMutateTarget(actorRoleBase, targetRoleBase) {
  const actorRank = getRoleRank(actorRoleBase);
  const targetRank = getRoleRank(targetRoleBase);

  // Only owner can touch another owner
  if (targetRoleBase === 'owner' && actorRoleBase !== 'owner') {
    return { allowed: false, reason: 'Only an owner can modify another owner' };
  }

  // Owner can mutate anyone
  if (actorRoleBase === 'owner') {
    return { allowed: true };
  }

  // Non-owner cannot mutate equal or higher rank
  if (targetRank >= actorRank) {
    return { allowed: false, reason: 'Cannot modify a member with a role equal to or higher than your own' };
  }

  return { allowed: true };
}

/**
 * Check whether an actor is allowed to grant a specific permission override.
 *
 * Rules:
 *   - Owner bypasses this check (can grant anything).
 *   - Non-owner can only grant permissions that their own role tier already has.
 *
 * Queries HomeRolePermission to resolve the actor's role permission set.
 *
 * @param {string} actorRoleBase - The acting user's role_base
 * @param {string} permission - The permission being granted, e.g. 'home.edit'
 * @returns {Promise<{ allowed: boolean, reason?: string }>}
 */
async function assertCanGrantPermission(actorRoleBase, permission) {
  // Owner can grant any permission
  if (actorRoleBase === 'owner') {
    return { allowed: true };
  }

  // Query the actor's role permission set
  const { data: rolePerm } = await supabaseAdmin
    .from('HomeRolePermission')
    .select('allowed')
    .eq('role_base', actorRoleBase)
    .eq('permission', permission)
    .maybeSingle();

  if (rolePerm?.allowed === true) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: `Cannot grant permission '${permission}' that exceeds your own role's permission set`,
  };
}

/**
 * Check if a user is a verified owner via the HomeOwner table.
 */
async function isVerifiedOwner(homeId, userId) {
  const owner = await checked(supabaseAdmin.from('HomeOwner')
    .select('id, subject_type, verification_tier, is_primary_owner')
    .eq('home_id', homeId).eq('subject_id', userId)
    .eq('subject_type', 'user').eq('owner_status', 'verified').maybeSingle());
  return owner?.subject_type === 'user'
    ? { isOwner: true, tier: owner.verification_tier, isPrimary: owner.is_primary_owner }
    : { isOwner: false };
}

/**
 * Write an audit log entry
 */
async function writeAuditLog(homeId, actorUserId, action, targetType, targetId, metadata = {}) {
  try {
    await supabaseAdmin
      .from('HomeAuditLog')
      .insert({
        home_id: homeId,
        actor_user_id: actorUserId,
        action,
        target_type: targetType || null,
        target_id: targetId || null,
        metadata,
      });
  } catch (err) {
    logger.warn('Failed to write audit log (non-fatal)', { error: err.message, homeId, action });
  }
}

// ============================================================
// OCCUPANCY TEMPLATES: single source of truth for permission booleans
// ============================================================

/**
 * Verified role → boolean permission templates: a summary of the role's rows in HomeRolePermission, for the occupancy.
 * What a person may do is decided by getUserAccess, never by these.
 * These are applied ONLY when verificationStatus === 'verified'.
 */
const VERIFIED_TEMPLATES = {
  owner:             { can_manage_home: true,  can_manage_access: true,  can_manage_finance: true,  can_manage_tasks: true,  can_view_sensitive: true  },
  admin:             { can_manage_home: true,  can_manage_access: true,  can_manage_finance: true,  can_manage_tasks: true,  can_view_sensitive: true  },
  manager:           { can_manage_home: false, can_manage_access: false, can_manage_finance: true,  can_manage_tasks: true,  can_view_sensitive: false },
  lease_resident:    { can_manage_home: false, can_manage_access: false, can_manage_finance: false, can_manage_tasks: true,  can_view_sensitive: false },
  member:            { can_manage_home: false, can_manage_access: false, can_manage_finance: false, can_manage_tasks: true,  can_view_sensitive: false },
  restricted_member: { can_manage_home: false, can_manage_access: false, can_manage_finance: false, can_manage_tasks: true,  can_view_sensitive: false },
  guest:             { can_manage_home: false, can_manage_access: false, can_manage_finance: false, can_manage_tasks: false, can_view_sensitive: false },
  service_provider:  { can_manage_home: false, can_manage_access: false, can_manage_finance: false, can_manage_tasks: false, can_view_sensitive: false },
};

/**
 * All-false template used for non-verified statuses (provisional, pending_*, unverified).
 */
const ALL_FALSE_TEMPLATE = {
  can_manage_home: false,
  can_manage_access: false,
  can_manage_finance: false,
  can_manage_tasks: false,
  can_view_sensitive: false,
};

/**
 * applyOccupancyTemplate(homeId, userId, roleBase, verificationStatus, options)
 *
 * Computes the correct permission booleans + role_base for a HomeOccupancy row,
 * then upserts the row. This is the SINGLE write path for occupancy permissions.
 *
 * Every place that creates or modifies a HomeOccupancy row must call this.
 * Never set the boolean columns directly anywhere else. Transactional postcard
 * confirmation uses dryRun templates in its atomic database function.
 *
 * Called by:
 *   - Home creation (POST /api/homes)
 *   - Invite acceptance (POST /invitations/token/:token/accept)
 *   - Claim approval (POST /:id/claim/:claimId/approve)
 *   - Postcard verification (POST /:id/verify-postcard)
 *   - Role change (POST /:id/members/:userId/role)
 *   - Cold-start self-bootstrap
 *   - Challenge window promotion (background job)
 *   - Move-out reactivation
 *
 * @param {string} homeId
 * @param {string} userId
 * @param {string} roleBase - one of: owner, admin, manager, lease_resident, member, restricted_member, guest, service_provider
 * @param {string} verificationStatus - one of: verified, provisional, provisional_bootstrap, pending_postcard, pending_doc, pending_approval, unverified
 * @param {object} options - { ageBand?: 'child'|'teen'|'adult', dryRun?: boolean }
 * @returns {Promise<{occupancy: object|null, template: object}>}
 */
async function applyOccupancyTemplate(homeId, userId, roleBase, verificationStatus = 'verified', options = {}) {
  const { ageBand = null, dryRun = false } = options;
  const isVerified = verificationStatus === 'verified';
  const isProvisionalBootstrap = verificationStatus === 'provisional_bootstrap';
  const isMinor = ageBand === 'child' || ageBand === 'teen';

  let template;
  let effectiveRoleBase = roleBase;

  if (!isVerified && !isProvisionalBootstrap) {
    // PROVISIONAL / PENDING_* / UNVERIFIED: all booleans false, downgrade role
    template = { ...ALL_FALSE_TEMPLATE };
    effectiveRoleBase = 'restricted_member';
  } else if (isProvisionalBootstrap) {
    // PROVISIONAL_BOOTSTRAP: can_manage_tasks only, keep role_base as passed
    template = {
      ...ALL_FALSE_TEMPLATE,
      can_manage_tasks: true,
    };
  } else {
    // VERIFIED: use the role-based template
    template = { ...(VERIFIED_TEMPLATES[roleBase] || VERIFIED_TEMPLATES.member) };
  }

  // AGE BAND OVERRIDE: applied after template selection
  if (isMinor) {
    template.can_view_sensitive = false;
    template.can_manage_finance = false;
    template.can_manage_access = false;
    template.can_manage_home = false;
    // Teens can manage tasks, children cannot
    template.can_manage_tasks = ageBand === 'teen' ? template.can_manage_tasks : false;
  }

  const result = {
    role_base: effectiveRoleBase,
    is_active: true,
    verification_status: verificationStatus,
    ...template,
  };

  if (dryRun) {
    return { occupancy: null, template: result };
  }

  // UPSERT into HomeOccupancy
  const nowIso = new Date().toISOString();
  const upsertData = {
    home_id: homeId,
    user_id: userId,
    role_base: effectiveRoleBase,
    is_active: true,
    verification_status: verificationStatus,
    updated_at: nowIso,
    ...template,
  };

  // §5.1: stamp WHEN a residency became verified. Without this the system
  // cannot express "verified 29 months ago" and every trust decision treats a
  // three-year-old verification the same as this morning's.
  if (verificationStatus === 'verified') {
    // eslint-disable-next-line global-require
    const verificationAge = require('./verificationAge');
    upsertData.verified_at = nowIso;
    upsertData.verification_expires_at = verificationAge.expiryFor(nowIso);
  }

  // Include age_band if provided
  if (ageBand) {
    upsertData.age_band = ageBand;
  }

  const { data: occupancy, error: upsertError } = await supabaseAdmin
    .from('HomeOccupancy')
    .upsert(upsertData, { onConflict: 'home_id,user_id' })
    .select()
    .single();

  if (upsertError) {
    logger.error('applyOccupancyTemplate upsert failed', {
      error: upsertError.message,
      homeId,
      userId,
      roleBase: effectiveRoleBase,
      verificationStatus,
    });
    throw new Error(`Failed to apply occupancy template: ${upsertError.message}`);
  }

  // Audit log
  await writeAuditLog(homeId, userId, 'OCCUPANCY_TEMPLATE_APPLIED', 'HomeOccupancy', occupancy.id, {
    role_base: effectiveRoleBase,
    verification_status: verificationStatus,
    age_band: ageBand,
    booleans: template,
  });

  return { occupancy, template: result };
}

/**
 * The T4 gate, stated once: does this access result carry a VERIFIED
 * occupancy? Every surface that issues an attested artifact (residency
 * letters, residency claims, fridge cards) must use this same check —
 * duplicated trust gates are how privacy primitives drift.
 * @param {{ occupancy?: object|null }} access - from checkHomePermission
 * @returns {boolean}
 */
function isVerifiedResident(access) {
  if (!access || !access.occupancy || access.occupancy.verification_status !== 'verified'
    || UNPROVEN_SOURCES.has(access.occupancy.verification_source)) {
    return false;
  }
  // Attestations (residency letters, live residency claims, fridge cards)
  // are dated. When expiry enforcement is on
  // (address.enforce_verification_expiry), a verification past its validity
  // window may not mint a fresh one — the holder re-verifies first. Rows
  // with no verified_at predate the column and are never treated as stale.
  const verificationAge = require('./verificationAge');
  return !verificationAge.staleAffectsTrust(access.occupancy.verified_at);
}

// ============================================================
// FASTVERIFY (founder, 2026-11-17): the Verified level from a fast check
// ============================================================
// A fast check (phone number, at home now, a bill read at once) is a mark on a claimed occupancy, not a proof source:
// the occupancy stays verification_source 'claim', every claim rule keeps applying, and isVerifiedResident above (the
// mail level: letters, passes, fridge cards, home Mail, block invitations by mail, the record watch) is unchanged.
// isVerified below is the second gate: the Verified mark, messaging homes near you, Place's verified sections and
// Real Rent. With home_fast_verify off for the person, no fast check counts.
const FAST_VERIFY_FLAG = 'home_fast_verify';
// 'id' is written only with home_verify_v2 on (VERIFY2).
const FAST_CHECK_KINDS = Object.freeze(new Set(['phone', 'location', 'document', 'id']));
/** The occupancy columns a fast check lives in; add them to a select that feeds fastCheckStands or isVerified. */
const FAST_CHECK_COLUMNS = 'fast_check_kind, fast_check_at, fast_check_expires_at, fast_check_recheck_due_at, fast_check_confirmed_at';
const MAIL_PROOF_REQUIRED = Object.freeze({
  code: 'MAIL_PROOF_REQUIRED', error: 'This needs a mailed code. Ask for the postcard in Place.',
});
/** The same refusal while no postcard can be sent: a document a person has checked is the proof to give. */
const DOCUMENT_PROOF_WORDS = 'This opens once a person at Pantopus has checked a document with your name and this address. Add one in Place.';

/**
 * Does this occupancy row carry a standing fast check, on the row alone (before the flag and the set-aside check)?
 * A claim (verified, source 'claim', active) with a known kind, checked, not yet ended; a location check also needs
 * its second match on another day, or still be inside the 14 days given for it.
 */
function fastCheckStands(occupancy, now = Date.now()) {
  if (!occupancy || occupancy.verification_status !== 'verified' || occupancy.verification_source !== 'claim'
    || occupancy.is_active === false || !FAST_CHECK_KINDS.has(occupancy.fast_check_kind)) return false;
  const at = Date.parse(occupancy.fast_check_at);
  const ends = Date.parse(occupancy.fast_check_expires_at);
  if (!Number.isFinite(at) || !Number.isFinite(ends) || ends <= now) return false;
  if (occupancy.fast_check_kind !== 'location') return true;
  if (Number.isFinite(Date.parse(occupancy.fast_check_confirmed_at))) return true;
  const due = Date.parse(occupancy.fast_check_recheck_due_at);
  return Number.isFinite(due) && due > now;
}

/** Is home_fast_verify on for this person (a user id or { id, role })? Unreadable counts as off. */
function fastVerifyOn(user) {
  // eslint-disable-next-line global-require
  return require('../services/featureFlagService').isFeatureEnabled(FAST_VERIFY_FLAG, user).catch(() => false);
}

/**
 * fastVerified(occupancy): the row's fast check stands, home_fast_verify is on for its person, and the claim isn't
 * set aside for someone who proved the address (home_claim_set_aside; until they confirm). The row needs home_id and
 * user_id. Fails closed: an unreadable set-aside check is not verified.
 */
async function fastVerified(occupancy, now = Date.now()) {
  if (!fastCheckStands(occupancy, now) || !occupancy.home_id || !occupancy.user_id) return false;
  if (!(await fastVerifyOn(occupancy.user_id))) return false;
  try {
    return !(await claimSetAside(occupancy.home_id, occupancy.user_id));
  } catch (_) {
    return false;
  }
}

/**
 * The Verified gate, stated once: the mail level (isVerifiedResident) or a standing fast check. Guards the Verified
 * mark, messaging homes near you, Place's verified sections and Real Rent; never a mail-level thing.
 * @param {{ occupancy?: object|null }} access - from checkHomePermission, or { occupancy: row }
 * @returns {Promise<boolean>}
 */
async function isVerified(access) {
  if (isVerifiedResident(access)) return true;
  return fastVerified(access && access.occupancy);
}

/**
 * For lists of occupancy rows (each with home_id, user_id and FAST_CHECK_COLUMNS): one pass that answers isVerified
 * for every row, returned as a synchronous predicate. Only rows whose fast check stands are looked up further.
 */
async function verifiedRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const key = (row) => `${row.home_id}:${row.user_id}`;
  const fast = new Set();
  await Promise.all(list.filter((row) => row && !isVerifiedResident({ occupancy: row }) && fastCheckStands(row))
    .map(async (row) => { if (await fastVerified(row)) fast.add(key(row)); }));
  return (row) => !!row && (isVerifiedResident({ occupancy: row }) || fast.has(key(row)));
}

/**
 * The answer a mail-level route gives someone it refuses: MAIL_PROOF_REQUIRED (section 6 words) when they are
 * Verified by a fast check, otherwise the route's own refusal, unchanged.
 */
async function mailLevelRefusal(access, refusal) {
  if (!(await fastVerified(access && access.occupancy))) return refusal;
  // eslint-disable-next-line global-require
  const canMail = require('../services/addressValidation/mailVendorService').canSendPostcards();
  return canMail ? { ...MAIL_PROOF_REQUIRED } : { ...MAIL_PROOF_REQUIRED, error: DOCUMENT_PROOF_WORDS };
}

module.exports = {
  claimSetAside,
  newcomerUnanswered,
  isVerified,
  fastVerified,
  fastCheckStands,
  fastVerifyOn,
  verifiedRows,
  mailLevelRefusal,
  FAST_CHECK_COLUMNS,
  FAST_VERIFY_FLAG,
  MAIL_PROOF_REQUIRED,
  hasPermission,
  getUserAccess,
  PERSON_ROWS,
  onlyPersonRows,
  readRoleRows,
  checkHomePermission,
  getActiveOccupancy,
  isVerifiedResident,
  isVerifiedOwner,
  mapLegacyRole,
  getRoleRank,
  assertCanMutateTarget,
  assertCanGrantPermission,
  writeAuditLog,
  applyOccupancyTemplate,
  VERIFIED_TEMPLATES,
  ALL_FALSE_TEMPLATE,
  OLD_TO_NEW_PERM,
  ROLE_RANK,
  accessUnavailable,
  getHomePersonalContext,
};
