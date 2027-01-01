/**
 * Business IAM Permission Helper
 *
 * Mirrors homePermissions.js for Business entities.
 * Uses BusinessTeam (instead of HomeOccupancy) and BusinessRolePermission /
 * BusinessPermissionOverride for the same override-first resolution logic.
 *
 * The backend uses supabaseAdmin (service_role), so RLS is bypassed.
 * We replicate the permission logic from business_has_permission() here
 * for efficient server-side checks without extra round-trips.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('./logger');
const { userFacing } = require('./userFacingError');

// ============================================================
// ROLE HIERARCHY
// ============================================================

const BUSINESS_ROLE_RANK = {
  viewer: 10,
  staff: 20,
  editor: 30,
  admin: 40,
  owner: 50,
};

// Every business permission (the business_permission enum). An owner holds all of them.
const ALL_PERMS = [
  'profile.view', 'profile.edit',
  'locations.view', 'locations.edit', 'locations.manage',
  'hours.view', 'hours.edit',
  'catalog.view', 'catalog.edit', 'catalog.manage',
  'pages.view', 'pages.edit', 'pages.publish', 'pages.manage',
  'team.view', 'team.invite', 'team.manage',
  'reviews.view', 'reviews.respond',
  'gigs.post', 'gigs.manage',
  'mail.view', 'mail.send',
  'ads.view', 'ads.manage',
  'finance.view', 'finance.manage',
  'insights.view', 'sensitive.view',
  'plans.post', 'plans.manage',
  'pulse.reply', 'moments.post', 'inbox.reply',
  'quotes.manage', 'bookings.manage',
  'orders.manage',
];

// A failed read can't show that someone is off the team, holds a lower role or has no explicit deny, so a check
// that can't guess refuses with this instead (503; the message is safe to show).
function authorizationUnavailable() {
  return userFacing(Object.assign(new Error('Business access could not be checked right now. Please try again.'), {
    code: 'AUTHORIZATION_UNAVAILABLE', status: 503, statusCode: 503,
  }));
}

// ============================================================
// Core: check if a user has a specific IAM permission in a business
// ============================================================

/**
 * Check if a user has a specific permission in a business.
 * Mirrors the DB function public.business_has_permission().
 *
 * @param {string} businessUserId - The business's user ID (User.id where account_type='business')
 * @param {string} userId - The acting user's personal ID
 * @param {string} permission - e.g. 'profile.edit', 'catalog.manage'
 * @param {{ throwOnError?: boolean }} [options] - throwOnError: a failed read throws a 503 error instead of
 *   answering false
 * @returns {Promise<boolean>}
 */
async function hasPermission(businessUserId, userId, permission, { throwOnError = false } = {}) {
  const membership = await getActiveMembership(businessUserId, userId, { throwOnError });
  if (!membership) return false;

  const roleBase = membership.role_base;

  // Owner always has all permissions
  if (roleBase === 'owner') return true;

  // Check per-user override first
  const { data: override, error: overrideError } = await supabaseAdmin
    .from('BusinessPermissionOverride')
    .select('allowed')
    .eq('business_user_id', businessUserId)
    .eq('user_id', userId)
    .eq('permission', permission)
    .maybeSingle();

  // A failed read cannot establish that an explicit denial is absent.
  if (overrideError) {
    if (throwOnError) throw authorizationUnavailable();
    return false;
  }

  if (override && override.allowed !== null && override.allowed !== undefined) {
    return override.allowed;
  }

  // Fall back to role default
  const { data: rolePerm, error: roleError } = await supabaseAdmin
    .from('BusinessRolePermission')
    .select('allowed')
    .eq('role_base', roleBase)
    .eq('permission', permission)
    .maybeSingle();

  if (roleError && throwOnError) throw authorizationUnavailable();
  return rolePerm?.allowed === true;
}

/**
 * May this person answer in the business's conversations? `inbox.reply` set for them by the owner decides, either way;
 * otherwise whoever may run or post the business's tasks, as before there was an inbox permission. The database asks
 * the same of a message's writer and of who gets its push (public.business_can_reply).
 *
 * One round of reads: every chat request made for a business waits for this.
 *
 * @param {string} businessUserId - The business's user ID
 * @param {string} userId - The acting user's personal ID
 * @param {{ orRunsTasks?: boolean }} [options] - orRunsTasks: also true for someone who may run or post the business's
 *   tasks though their inbox was taken away (who is on the business's side of its tasks; the same reads)
 * @returns {Promise<boolean>} Throws a 503 error when a read fails: it can't show that a deny is absent.
 */
async function canReplyInInbox(businessUserId, userId, { orRunsTasks = false } = {}) {
  const [membership, overrides, roles] = await Promise.all([
    getActiveMembership(businessUserId, userId, { throwOnError: true }),
    supabaseAdmin.from('BusinessPermissionOverride').select('permission, allowed')
      .eq('business_user_id', businessUserId).eq('user_id', userId).in('permission', INBOX_RULE_PERMISSIONS),
    supabaseAdmin.from('BusinessRolePermission').select('role_base, permission, allowed')
      .in('permission', INBOX_RULE_PERMISSIONS),
  ]);
  if (overrides.error || roles.error) throw authorizationUnavailable();
  if (!membership) return false;
  const { answers, runsTasks } = inboxRule(membership.role_base, overrides.data, roles.data);
  return answers || (orRunsTasks && runsTasks);
}

// What the inbox rule reads, and the rule itself for one team member: their role, their own overrides of these
// permissions (rows with `permission` and `allowed`) and the role defaults (rows with `role_base` too).
const INBOX_RULE_PERMISSIONS = ['inbox.reply', 'gigs.manage', 'gigs.post'];
function inboxRule(roleBase, overrides, roleDefaults) {
  if (roleBase === 'owner') return { answers: true, runsTasks: true };
  const set = new Map((overrides || []).filter((row) => typeof row.allowed === 'boolean').map((row) => [row.permission, row.allowed]));
  const byRole = new Set((roleDefaults || []).filter((row) => row.role_base === roleBase && row.allowed === true)
    .map((row) => row.permission));
  const runsTasks = ['gigs.manage', 'gigs.post'].some((permission) => set.get(permission) ?? byRole.has(permission));
  return { answers: set.has('inbox.reply') ? set.get('inbox.reply') : runsTasks, runsTasks };
}

/**
 * canReplyInInbox for many team members at once, in two reads however many there are: of these active team rows
 * ({ business_user_id, user_id, role_base }), the ones who may answer in their business's conversations. Every chat
 * message to or from a business asks this of its whole team.
 *
 * @param {Array<{business_user_id: string, user_id: string, role_base: string}>} teamRows
 * @returns {Promise<Array>} The rows that may answer. Throws a 503 error when a read fails.
 */
async function inboxRepliers(teamRows) {
  const rows = (teamRows || []).filter((row) => row?.business_user_id && row.user_id);
  if (rows.length === 0) return [];
  const businessIds = [...new Set(rows.map((row) => String(row.business_user_id)))];
  const userIds = [...new Set(rows.map((row) => String(row.user_id)))];
  const overrides = [];
  for (let offset = 0; offset < businessIds.length; offset += 100) {
    for (let from = 0; ; from += 1000) {
      let query = supabaseAdmin.from('BusinessPermissionOverride').select('business_user_id, user_id, permission, allowed')
        .in('business_user_id', businessIds.slice(offset, offset + 100)).in('permission', INBOX_RULE_PERMISSIONS);
      // A few people (the ones connected, or one business's seats): read only theirs.
      if (userIds.length <= 100) query = query.in('user_id', userIds);
      const { data, error } = await query.order('business_user_id').order('user_id').order('permission').range(from, from + 999);
      if (error || !Array.isArray(data)) throw authorizationUnavailable();
      overrides.push(...data);
      if (data.length < 1000) break;
    }
  }
  const { data: roleDefaults, error: roleError } = await supabaseAdmin.from('BusinessRolePermission')
    .select('role_base, permission, allowed').in('permission', INBOX_RULE_PERMISSIONS);
  if (roleError) throw authorizationUnavailable();
  const own = new Map();
  for (const row of overrides) {
    const key = `${row.business_user_id}:${row.user_id}`.toLowerCase();
    if (!own.has(key)) own.set(key, []);
    own.get(key).push(row);
  }
  return rows.filter((row) => inboxRule(row.role_base, own.get(`${row.business_user_id}:${row.user_id}`.toLowerCase()), roleDefaults).answers);
}

/**
 * Get all permissions for a user in a business.
 * Returns { permissions: string[], role_base: string, membership: object, hasAccess: boolean, isOwner: boolean }
 * Throws a 503 error when a read fails: a list missing an explicit deny would grant what the deny refuses, and a
 * missing membership would hide an owner.
 */
async function getUserAccess(businessUserId, userId) {
  const membership = await getActiveMembership(businessUserId, userId, { throwOnError: true });
  if (!membership) {
    return { permissions: [], role_base: null, membership: null, hasAccess: false, isOwner: false };
  }

  const roleBase = membership.role_base;
  const isOwner = roleBase === 'owner';

  // Owner: return all permissions
  if (isOwner) {
    return {
      permissions: [...ALL_PERMS],
      role_base: roleBase,
      membership,
      hasAccess: true,
      isOwner: true,
    };
  }

  // Base role permissions, then per-user overrides on top
  const [{ data: rolePerms, error: roleError }, { data: overrides, error: overrideError }] = await Promise.all([
    supabaseAdmin
      .from('BusinessRolePermission')
      .select('permission')
      .eq('role_base', roleBase)
      .eq('allowed', true),
    supabaseAdmin
      .from('BusinessPermissionOverride')
      .select('permission, allowed')
      .eq('business_user_id', businessUserId)
      .eq('user_id', userId),
  ]);
  if (roleError || overrideError) throw authorizationUnavailable();

  const basePerms = new Set((rolePerms || []).map(r => r.permission));

  for (const ov of (overrides || [])) {
    if (ov.allowed) {
      basePerms.add(ov.permission);
    } else {
      basePerms.delete(ov.permission);
    }
  }

  // inbox.reply is listed exactly when the chat routes let this person answer (canReplyInInbox): set for them it
  // decides, either way; otherwise whoever may run or post the business's tasks. The apps show the Inbox from this
  // list, so it never offers a conversation the server refuses or hides one it would open.
  const inbox = (overrides || []).find((ov) => ov.permission === 'inbox.reply' && typeof ov.allowed === 'boolean');
  if (inbox ? inbox.allowed : (basePerms.has('gigs.manage') || basePerms.has('gigs.post'))) basePerms.add('inbox.reply');
  else basePerms.delete('inbox.reply');

  return {
    permissions: Array.from(basePerms),
    role_base: roleBase,
    membership,
    hasAccess: true,
    isOwner: false,
  };
}

// ============================================================
// Main permission check (drop-in for route handlers)
// ============================================================

/**
 * Check if a user has access (and optionally a specific permission) to a business.
 *
 * @param {string} businessUserId
 * @param {string} userId
 * @param {string|null} permission - e.g. 'profile.edit', 'team.manage'
 * @param {{ throwOnError?: boolean }} [options] - throwOnError: a failed read throws a 503 error instead of
 *   answering no access
 * @returns {Promise<{ hasAccess: boolean, isOwner: boolean, membership: object|null }>}
 */
async function checkBusinessPermission(businessUserId, userId, permission = null, { throwOnError = false } = {}) {
  const membership = await getActiveMembership(businessUserId, userId, { throwOnError });

  if (!membership) {
    return { hasAccess: false, isOwner: false, membership: null };
  }

  const isOwner = membership.role_base === 'owner';

  // No specific permission needed — just check membership
  if (!permission) {
    return { hasAccess: true, isOwner, membership };
  }

  // Owner always has all permissions
  if (isOwner) {
    return { hasAccess: true, isOwner: true, membership };
  }

  // Check the IAM permission
  const allowed = await hasPermission(businessUserId, userId, permission, { throwOnError });
  return { hasAccess: allowed, isOwner: false, membership };
}


// ============================================================
// Batch: check permissions across multiple businesses (avoids N+1)
// ============================================================

/**
 * For a given user, find all business IDs where the user has ANY of the
 * specified permissions. Uses exactly 2 DB queries regardless of how many
 * businesses the user belongs to.
 *
 * @param {string} userId - The acting user's personal ID
 * @param {string[]} permissions - e.g. ['gigs.manage', 'gigs.post']
 * @returns {Promise<string[]>} - Business user IDs where user has at least one permission. Throws a 503 error
 *   when a read fails: without the overrides, a business whose deny applies would be listed.
 */
async function getBusinessIdsWithPermissions(userId, permissions) {
  // 1) Fetch all active memberships
  const { data: memberships, error: membershipError } = await supabaseAdmin
    .from('BusinessTeam')
    .select('business_user_id, role_base')
    .eq('user_id', userId)
    .eq('is_active', true);

  if (membershipError) throw authorizationUnavailable();
  if (!memberships || memberships.length === 0) return [];

  const bizIds = memberships.map(m => m.business_user_id);
  const roles = [...new Set(memberships.map(m => m.role_base))];

  // 2) Batch-fetch overrides + role defaults (2 queries instead of 2-4 per business)
  const [{ data: overrides, error: overrideError }, { data: rolePerms, error: roleError }] = await Promise.all([
    supabaseAdmin
      .from('BusinessPermissionOverride')
      .select('business_user_id, permission, allowed')
      .in('business_user_id', bizIds)
      .eq('user_id', userId)
      .in('permission', permissions),
    supabaseAdmin
      .from('BusinessRolePermission')
      .select('role_base, permission, allowed')
      .in('role_base', roles)
      .in('permission', permissions),
  ]);
  if (overrideError || roleError) throw authorizationUnavailable();

  // 3) Build O(1) lookup maps
  const ovrMap = {};
  for (const o of overrides || []) ovrMap[`${o.business_user_id}:${o.permission}`] = o.allowed;
  const rpMap = {};
  for (const r of rolePerms || []) rpMap[`${r.role_base}:${r.permission}`] = r.allowed;

  // 4) Resolve per-business using in-memory lookups
  const result = [];
  for (const m of memberships) {
    const biz = m.business_user_id;
    if (m.role_base === 'owner') { result.push(biz); continue; }

    const hasAny = permissions.some(perm => {
      const override = ovrMap[`${biz}:${perm}`];
      if (override !== undefined) return override;
      return rpMap[`${m.role_base}:${perm}`] === true;
    });
    if (hasAny) result.push(biz);
  }

  return result;
}

/** Of these people, the ones on more than one business's team: a notice names the business only for them. */
async function onSeveralTeams(userIds) {
  if (!userIds.length) return new Set();
  const { data, error } = await supabaseAdmin.from('BusinessTeam').select('user_id, business_user_id').in('user_id', userIds).eq('is_active', true);
  if (error) {
    logger.warn('onSeveralTeams: team read failed', { error: error.message });
    return new Set();
  }
  const teams = new Map();
  for (const row of data || []) teams.set(String(row.user_id), (teams.get(String(row.user_id)) || new Set()).add(String(row.business_user_id)));
  return new Set([...teams].filter(([, of]) => of.size > 1).map(([id]) => id));
}

/**
 * For a business, find all team member user IDs who have ANY of the
 * specified permissions. Uses exactly 2 DB queries regardless of team size.
 *
 * @param {string} businessUserId - The business user ID
 * @param {string[]} permissions - e.g. ['gigs.manage', 'gigs.post']
 * @param {string|null} excludeUserId - Optional user to exclude from results
 * @returns {Promise<string[]>} - User IDs with at least one permission. When the overrides can't be read, only
 *   the owners (who hold every permission): a member someone denied must not be notified.
 */
async function getTeamMembersWithPermissions(businessUserId, permissions, excludeUserId = null) {
  // 1) Fetch all active team members
  const { data: members, error: membersError } = await supabaseAdmin
    .from('BusinessTeam')
    .select('user_id, role_base')
    .eq('business_user_id', businessUserId)
    .eq('is_active', true);

  if (membersError) {
    logger.warn('getTeamMembersWithPermissions: team read failed', { businessUserId, error: membersError.message });
    return [];
  }
  if (!members || members.length === 0) return [];

  const memberIds = members.map(m => m.user_id);
  const roles = [...new Set(members.map(m => m.role_base))];

  // 2) Batch-fetch overrides + role defaults
  const [{ data: overrides, error: overrideError }, { data: rolePerms, error: roleError }] = await Promise.all([
    supabaseAdmin
      .from('BusinessPermissionOverride')
      .select('user_id, permission, allowed')
      .eq('business_user_id', businessUserId)
      .in('user_id', memberIds)
      .in('permission', permissions),
    supabaseAdmin
      .from('BusinessRolePermission')
      .select('role_base, permission, allowed')
      .in('role_base', roles)
      .in('permission', permissions),
  ]);
  if (overrideError || roleError) {
    logger.warn('getTeamMembersWithPermissions: permission read failed; owners only', {
      businessUserId, error: (overrideError || roleError).message,
    });
    return members
      .filter((m) => m.role_base === 'owner' && !(excludeUserId && String(m.user_id) === String(excludeUserId)))
      .map((m) => String(m.user_id));
  }

  // 3) Build lookup maps
  const ovrMap = {};
  for (const o of overrides || []) ovrMap[`${o.user_id}:${o.permission}`] = o.allowed;
  const rpMap = {};
  for (const r of rolePerms || []) rpMap[`${r.role_base}:${r.permission}`] = r.allowed;

  // 4) Resolve per-member
  const result = [];
  for (const m of members) {
    const uid = String(m.user_id);
    if (excludeUserId && uid === String(excludeUserId)) continue;
    if (m.role_base === 'owner') { result.push(uid); continue; }

    const hasAny = permissions.some(perm => {
      const override = ovrMap[`${uid}:${perm}`];
      if (override !== undefined) return override;
      return rpMap[`${m.role_base}:${perm}`] === true;
    });
    if (hasAny) result.push(uid);
  }

  return result;
}

/**
 * Active team members of a business holding one of the given base roles.
 * A business account has no sign-in of its own, so notifications meant for
 * the business itself go to these people instead of the business User row.
 *
 * @param {string} businessUserId - The business user ID
 * @param {string[]} roles - e.g. ['owner'] or ['owner', 'admin']
 * @returns {Promise<string[]>} - Distinct user IDs (throws on a failed read)
 */
async function getBusinessMemberIdsByRole(businessUserId, roles = ['owner']) {
  const { data, error } = await supabaseAdmin
    .from('BusinessTeam')
    .select('user_id')
    .eq('business_user_id', businessUserId)
    .eq('is_active', true)
    .in('role_base', roles);
  if (error) throw error;
  return [...new Set((data || []).map((m) => String(m.user_id)))];
}

/**
 * The owner a business's money goes to while it has no payout account of its own (getBusinessPayoutAccount): its
 * earliest active owner seat. A business account has no sign-in, so it has no wallet anyone can open; until then its
 * owner's wallet and payout account receive what it earns (invoice payments).
 *
 * @param {string} businessUserId - The business user ID
 * @returns {Promise<string|null>} - The owner's user ID, or null when the business has no active owner
 */
async function getBusinessPrimaryOwnerId(businessUserId) {
  const { data, error } = await supabaseAdmin
    .from('BusinessTeam')
    .select('user_id')
    .eq('business_user_id', businessUserId)
    .eq('role_base', 'owner')
    .eq('is_active', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.user_id || null;
}

/**
 * The business's own Stripe payout account, or null when it has none. A business is a User row, so its account is the
 * StripeAccount row with its user_id; its primary owner sets it up from the business's Payments screen. Once Stripe
 * has enabled its payouts, invoice payments go to it; until then they go to the primary owner.
 *
 * @param {string} businessUserId - The business user ID
 * @returns {Promise<{stripe_account_id: string, payouts_enabled: boolean, charges_enabled: boolean,
 *   details_submitted: boolean}|null>}
 */
async function getBusinessPayoutAccount(businessUserId) {
  const { data, error } = await supabaseAdmin
    .from('StripeAccount')
    .select('stripe_account_id, payouts_enabled, charges_enabled, details_submitted')
    .eq('user_id', businessUserId)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

// ============================================================
// Helpers
// ============================================================

/**
 * Get active team membership for a user in a business. A failed read answers null (no access) unless
 * throwOnError is set; a check about someone else (is the target the owner?) must set it, since null would read
 * as "not a member".
 */
async function getActiveMembership(businessUserId, userId, { throwOnError = false } = {}) {
  const { data: membership, error } = await supabaseAdmin
    .from('BusinessTeam')
    .select('*')
    .eq('business_user_id', businessUserId)
    .eq('user_id', userId)
    .eq('is_active', true)
    .maybeSingle();

  if (error && throwOnError) throw authorizationUnavailable();
  return membership || null;
}

/**
 * Get role rank for comparisons (e.g. can't demote someone of equal/higher rank)
 */
function getRoleRank(roleBase) {
  return BUSINESS_ROLE_RANK[roleBase] || 0;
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
 *   - Non-owner can only grant permissions that their own role tier already has, and that they hold themselves:
 *     a permission someone denied them (a per-person override) can't be handed on.
 *
 * Queries BusinessRolePermission for the actor's role tier and hasPermission (role default + the actor's own
 * overrides) at the business, side by side.
 *
 * @param {string} actorRoleBase - The acting user's role_base
 * @param {string} permission - The permission being granted, e.g. 'profile.edit'
 * @param {{ businessUserId: string, actorUserId: string }} actor - The business and the acting user; without them a
 *   non-owner is refused
 * @returns {Promise<{ allowed: boolean, reason?: string }>}
 */
async function assertCanGrantPermission(actorRoleBase, permission, { businessUserId, actorUserId } = {}) {
  // Owner can grant any permission
  if (actorRoleBase === 'owner') {
    return { allowed: true };
  }

  const refused = {
    allowed: false,
    reason: `Cannot grant permission '${permission}' that exceeds your own role's permission set`,
  };
  if (!businessUserId || !actorUserId) return refused;

  // The actor's role tier, and whether they hold the permission now (role default + their own overrides)
  const [{ data: rolePerm, error }, actorHolds] = await Promise.all([
    supabaseAdmin
      .from('BusinessRolePermission')
      .select('allowed')
      .eq('role_base', actorRoleBase)
      .eq('permission', permission)
      .maybeSingle(),
    hasPermission(businessUserId, actorUserId, permission, { throwOnError: true }),
  ]);

  if (error) throw authorizationUnavailable();
  if (rolePerm?.allowed !== true) return refused;
  if (!actorHolds) {
    return { allowed: false, reason: `Cannot grant permission '${permission}' that you don't hold yourself` };
  }
  return { allowed: true };
}

/**
 * Write a business audit log entry
 */
async function writeAuditLog(businessUserId, actorUserId, action, targetType, targetId, metadata = {}) {
  try {
    const { error } = await supabaseAdmin
      .from('BusinessAuditLog')
      .insert({
        business_user_id: businessUserId,
        actor_user_id: actorUserId,
        action,
        target_type: targetType || null,
        target_id: targetId || null,
        metadata,
      });
    if (error) throw error;
  } catch (err) {
    logger.warn('Failed to write business audit log (non-fatal)', {
      error: err.message,
      businessUserId,
      action,
    });
  }
}

module.exports = {
  canReplyInInbox,
  inboxRepliers,
  getBusinessMemberIdsByRole,
  getBusinessPrimaryOwnerId,
  getBusinessPayoutAccount,
  hasPermission,
  getUserAccess,
  checkBusinessPermission,
  getBusinessIdsWithPermissions,
  getTeamMembersWithPermissions,
  onSeveralTeams,
  getActiveMembership,
  getRoleRank,
  assertCanMutateTarget,
  assertCanGrantPermission,
  writeAuditLog,
  authorizationUnavailable,
  BUSINESS_ROLE_RANK,
  ALL_PERMS,
};
