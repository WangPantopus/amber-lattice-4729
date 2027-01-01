/**
 * Home IAM Routes
 *
 * New endpoints for the IAM system. Mount alongside existing home routes:
 *   app.use('/api/homes', require('./routes/homeIam'));
 *
 * Provides:
 *   GET  /:id/me              — current user's access & permissions
 *   GET  /:id/role-presets     — available role presets for UI
 *   GET  /:id/role-templates   — role template metadata
 *   POST /:id/members/:userId/role — update member role/preset
 *   POST /:id/members/:userId/permissions — toggle specific permissions
 *   POST /:id/members/:userId/access-end — when a member's access ends
 *   DELETE /:id/members/:userId — revoke/remove a member
 *   GET  /:id/audit-log        — view audit log
 *   POST /:id/guest-passes     — create a guest pass (V2)
 *   GET  /:id/guest-passes     — list guest passes (V2)
 *   DELETE /:id/guest-passes/:passId — revoke a guest pass (V2)
 *   POST /:id/scoped-grants    — create a share link for a single resource
 *   POST /:id/lockdown         — enable lockdown mode
 *   DELETE /:id/lockdown       — disable lockdown mode
 *   GET  /:id/settings         — read home settings & preferences
 *   PATCH /:id/settings        — update home settings & preferences
 *   POST /:id/transfer-admin   — transfer primary ownership
 */

const express = require('express');
const router = express.Router();
// Static recovery routes precede every dynamic Home-id route.
router.use('/member-removals', require('./homeMemberRemovals'));
router.use('/residency-review-history', require('./homeResidencyReviewHistory'));
router.use(require('./homeResidencyClaims'));
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const { invalidateRoleCache } = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const { OLD_TO_NEW_PERM, homeAccessExpiresAt } = require('../utils/homeAccessPolicy');
const { isOpenForReview, withoutClaimants } = require('../services/homeClaimRoutingService');
const homeAuthorityService = require('../services/homeAuthorityService');
const homeExternalShareService = require('../services/homeExternalShareService');
const homeInstantClaimService = require('../services/homeInstantClaimService');
const homeListService = require('../services/homeListService');
const { describeHomeActivity } = require('../utils/homeActivityLabels');
const { loadChatPeople, chatPersonRow } = require('../services/chatPeople');
const {
  checkHomePermission,
  getUserAccess,
} = require('../utils/homePermissions');


// A deleted Home has no access state to read. It reads as null (no access),
// the 403 these routes gave before reading this state, rather than a retry.
async function readIamState(homeId, actorId) {
  try { return await homeListService.readAccessState(homeId, actorId); } catch (error) {
    if (await homeListService.homeDeleted(error, homeId)) return null;
    throw error;
  }
}

// Reuse the Home list/detail decision: effective membership alone does not
// authorize shared reads from a blocked Home. Recheck after loading payloads.
async function requireCurrentIamAccess(homeId, actorId, permission, opening) {
  const current = await readIamState(homeId, actorId);
  if (current?.mode !== 'shared' || (permission && !current.access.permissions.includes(permission))) {
    throw Object.assign(new Error('No access to this home'), { statusCode: 403 });
  }
  if (opening && JSON.stringify(current) !== JSON.stringify(opening)) {
    throw Object.assign(new Error('Home access changed while loading. Please retry.'), {
      statusCode: 503, code: 'HOME_LIST_ACCESS_CHANGED',
    });
  }
  return current;
}

// ============================================================
// GET /:id/me — Current user's access for this home
// ============================================================

router.get('/:id/me', verifyToken, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const userId = req.user.id;

    const opening = await readIamState(homeId, userId);
    const access = opening?.access || {};

    if (opening?.mode !== 'shared') {
      return res.status(403).json({
        hasAccess: false,
        role_base: null,
        permissions: [],
        verification_status: access.occupancy?.verification_status || null,
        verification_required: access.verificationRequired === true,
        verification_kind: access.verificationRequired === true
          ? (access.role_base === 'owner' ? 'ownership' : 'residency') : null,
      });
    }

    const occ = access.occupancy || {};

    // Navigation is a projection of the same effective rights as API checks.
    // A stale template flag or recorded owner role must not undo a deny/age cap.
    const permissions = new Set(access.permissions || []);
    const can = flag => OLD_TO_NEW_PERM[flag].some(permission => permissions.has(permission));
    const isOwnerLike = access.isOwner;
    const can_manage_home = can('can_manage_home');
    const can_manage_access = can('can_manage_access');
    const can_manage_finance = can('can_manage_finance');
    const can_manage_tasks = can('can_manage_tasks');
    const can_view_sensitive = can('can_view_sensitive');

    // Challenge window check
    const is_in_challenge_window = occ.verification_status === 'provisional'
      && !!occ.challenge_window_ends_at
      && new Date(occ.challenge_window_ends_at) > new Date();

    // Pending postcard check
    const { data: postcard } = await supabaseAdmin
      .from('HomePostcardCode')
      .select('expires_at')
      .eq('home_id', homeId)
      .eq('user_id', userId)
      .eq('status', 'pending')
      .maybeSingle();

    // BUG 5B: Surface claim_window_ends_at from Home table
    const { data: homeSecurityInfo } = await supabaseAdmin
      .from('Home')
      .select('security_state, claim_window_ends_at')
      .eq('id', homeId)
      .single();

    const claim_window_ends_at = homeSecurityInfo?.claim_window_ends_at || null;
    const is_in_claim_window = homeSecurityInfo?.security_state === 'claim_window'
      && !!claim_window_ends_at
      && new Date(claim_window_ends_at) > new Date();

    // Only an open request for more information belongs on the dashboard.
    let ownership_claim_state = null;
    const { data: latestClaim } = await supabaseAdmin
      .from('HomeOwnershipClaim')
      .select('state, claim_phase_v2, terminal_reason, merged_into_claim_id, expires_at')
      .eq('home_id', homeId)
      .eq('claimant_user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestClaim?.state === 'needs_more_info' && isOpenForReview(latestClaim)) {
      ownership_claim_state = latestClaim.state;
    }

    await requireCurrentIamAccess(homeId, userId, null, opening);
    res.json({
      hasAccess: true,
      access_expires_at: homeAccessExpiresAt(occ),
      // 5 navigation booleans
      can_manage_home,
      can_manage_access,
      can_manage_finance,
      can_manage_tasks,
      can_view_sensitive,
      // Verification context
      verification_status: occ.verification_status || 'unverified',
      ownership_claim_state,
      is_in_challenge_window,
      challenge_window_ends_at: occ.challenge_window_ends_at || null,
      // Claim window context (BUG 5B)
      is_in_claim_window,
      claim_window_ends_at,
      // Member context
      role_base: access.role_base,
      effective_role_base: access.effective_role_base,
      is_owner: isOwnerLike,
      age_band: occ.age_band || null,
      occupancy_id: occ.id,
      // Postcard context
      postcard_expires_at: postcard?.expires_at || null,
      // Legacy (backward compat) — must match getUserAccess + role owner (promotion path)
      isOwner: isOwnerLike,
      permissions: access.permissions,
      occupancy: {
        id: occ.id,
        role: occ.role,
        role_base: access.role_base,
        start_at: occ.start_at,
        end_at: occ.end_at,
        age_band: occ.age_band || null,
      },
    });
  } catch (err) {
    logger.error('GET /me error', { error: err.message, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ hasAccess: false, permissions: [], role_base: null,
      error: 'Current home access could not be confirmed. Please retry.' });
  }
});


// ============================================================
// GET /:id/role-presets — List available role presets
// ============================================================

router.get('/:id/role-presets', verifyToken, async (req, res) => {
  try {
    const { data: presets, error } = await supabaseAdmin
      .from('HomeRolePreset')
      .select('*')
      .order('sort_order', { ascending: true });

    if (error) {
      logger.error('Error fetching role presets', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch presets' });
    }

    res.json({ presets: presets || [] });
  } catch (err) {
    logger.error('Role presets error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch presets' });
  }
});


// ============================================================
// GET /:id/role-templates — Role template metadata
// ============================================================

router.get('/:id/role-templates', verifyToken, async (req, res) => {
  try {
    const { data: templates, error } = await supabaseAdmin
      .from('HomeRoleTemplateMeta')
      .select('*')
      .order('sort_order', { ascending: true });

    if (error) {
      logger.error('Error fetching role templates', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch templates' });
    }

    res.json({ templates: templates || [] });
  } catch (err) {
    logger.error('Role templates error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch templates' });
  }
});


// ============================================================
// POST /:id/members/:userId/role — Update member role/preset
// ============================================================

router.post('/:id/members/:userId/role', verifyToken, async (req, res) => {
  try {
    const result = await homeAuthorityService.mutateMember({
      homeId: req.params.id, actorId: req.user.id, targetId: req.params.userId,
      action: 'role', payload: req.body,
    });
    invalidateRoleCache?.(req.params.userId);
    res.json({ message: result.preset_key ? 'Preset applied' : 'Role updated',
      role_base: result.role_base, ...(result.preset_key ? { preset_key: result.preset_key } : {}) });
  } catch (err) {
    logger.error('Update member role error', { errorCode: err.code, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});


// ============================================================
// POST /:id/members/:userId/permissions — Toggle permissions
// ============================================================

router.post('/:id/members/:userId/permissions', verifyToken, async (req, res) => {
  try {
    const result = await homeAuthorityService.mutateMember({
      homeId: req.params.id, actorId: req.user.id, targetId: req.params.userId,
      action: 'override', payload: req.body,
    });
    invalidateRoleCache?.(req.params.userId);
    res.json({ message: 'Permission updated', permission: result.permission, allowed: result.allowed });
  } catch (err) {
    logger.error('Toggle permission error', { errorCode: err.code, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});


// ============================================================
// POST /:id/members/:userId/access-end — When a member's access ends ({ ends_at: ISO instant | null })
// ============================================================

router.post('/:id/members/:userId/access-end', verifyToken, async (req, res) => {
  try {
    const result = await homeAuthorityService.setMemberAccessEnd({
      homeId: req.params.id, actorId: req.user.id, targetId: req.params.userId, endsAt: req.body?.ends_at,
    });
    invalidateRoleCache?.(req.params.userId);
    res.json({ message: result.access_end_at ? 'End day set' : 'No end day', access_end_at: result.access_end_at });
  } catch (err) {
    logger.error('Update member access end error', { errorCode: err.code, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});


// ============================================================
// GET /:id/members/:userId/permissions — Get member's permissions
// ============================================================

router.get('/:id/members/:userId/permissions', verifyToken, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { id: homeId, userId: targetUserId } = req.params;
    const actorId = req.user.id;

    const permission = targetUserId === actorId ? null : 'members.view';
    const opening = await requireCurrentIamAccess(homeId, actorId, permission);
    const access = await getUserAccess(homeId, targetUserId);
    await requireCurrentIamAccess(homeId, actorId, permission, opening);
    const currentTarget = await getUserAccess(homeId, targetUserId);
    if (JSON.stringify(currentTarget) !== JSON.stringify(access)) {
      return res.status(503).json({ error: 'Member access changed while loading. Please retry.' });
    }
    res.json({
      permissions: access.permissions,
      role_base: access.role_base,
    });
  } catch (err) {
    logger.error('Get member permissions error', { error: err.message });
    res.status(err.statusCode || 503).json({ error: 'Current member permissions could not be confirmed.' });
  }
});


// ============================================================
// DELETE /:id/members/:userId — Revoke/remove member
// ============================================================

router.delete('/:id/members/:userId', verifyToken, async (req, res) => {
  try {
    await homeAuthorityService.mutateMember({
      homeId: req.params.id, actorId: req.user.id, targetId: req.params.userId, action: 'remove',
    });
    invalidateRoleCache?.(req.params.userId);
    res.json({ message: 'Member removed' });
  } catch (err) {
    logger.error('Remove member error', { errorCode: err.code, homeId: req.params.id });
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});


// ============================================================
// POST /:id/members/:userId/confirm-claim — "Yes, they live here"
// ============================================================
// Home claims PR 3: someone who proved the address confirms a person whose access is a claim, and the claim's
// grants come back to them (services/homeInstantClaimService.js). Removing them uses the member-removal review.

router.post('/:id/members/:userId/confirm-claim', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const result = await homeInstantClaimService.confirmMember({
      homeId: req.params.id, actorId: req.user.id, targetId: req.params.userId,
    });
    invalidateRoleCache?.(req.params.userId);
    res.json({ ...result, message: 'Confirmed' });
  } catch (err) {
    res.status(err.statusCode || 503).json({ error: err.message, code: err.code });
  }
});


// ============================================================
// GET /:id/audit-log — View audit log
// ============================================================

router.get('/:id/audit-log', verifyToken, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const actorId = req.user.id;

    const opening = await requireCurrentIamAccess(homeId, actorId, 'members.manage');

    const { limit = 50, offset = 0 } = req.query;

    const { data, error } = await supabaseAdmin
      .from('HomeAuditLog')
      .select(`
        *,
        actor:actor_user_id (
          id, username, name, profile_picture_url
        )
      `)
      .eq('home_id', homeId)
      .order('created_at', { ascending: false })
      .range(Number(offset), Number(offset) + Number(limit) - 1);

    if (error) {
      logger.error('Error fetching audit log', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch audit log' });
    }

    // A readable sentence beside each raw code, the same one the Home activity timeline shows. Actors go by the Local
    // Profile they show neighbors (services/chatPeople.js), as on the timeline.
    const rows = await withoutClaimants(data);
    const people = await loadChatPeople(rows.map((entry) => entry.actor?.id));
    await requireCurrentIamAccess(homeId, actorId, 'members.manage', opening);
    res.json({ entries: rows.map((entry) => ({ ...entry, actor: chatPersonRow(entry.actor, people),
      description: describeHomeActivity(entry) })) });
  } catch (err) {
    logger.error('Audit log error', { error: err.message });
    res.status(err.statusCode || 503).json({ error: 'Current access to the audit log could not be confirmed.' });
  }
});


// Guest and scoped links are issued and revoked with their audit in one
// actor-bound transaction; responses omit credential hashes and private bindings.
function shareFailure(res, error) {
  return res.status(error.statusCode || 503).json({
    error: error.code ? error.message : 'Could not complete the share request. Please retry.',
    code: error.code || 'SHARE_UNAVAILABLE',
  });
}
// While Lockdown is on the share context denies every actor, the household's own
// pass and link managers included. Tell a manager why, instead of the guest-facing denial.
const LOCKDOWN_SHARE_DENIAL = {
  guest: ['members.manage', 'Guest passes are off while Lockdown is on. Disable Lockdown to view or create them.'],
  scoped: ['home.edit', 'Share links are off while Lockdown is on. Disable Lockdown to create them.'],
};
async function lockdownShareFailure(res, error, homeId, actorId, kind) {
  if (error.code === 'SHARE_DENIED') {
    try {
      const [permission, message] = LOCKDOWN_SHARE_DENIAL[kind];
      const { data: home } = await supabaseAdmin.from('Home').select('lockdown_enabled').eq('id', homeId).maybeSingle();
      if (home?.lockdown_enabled === true && (await checkHomePermission(homeId, actorId, permission)).hasAccess) {
        return res.status(403).json({ error: message, code: 'HOME_LOCKDOWN_ACTIVE' });
      }
    } catch { /* keep the share service's own answer */ }
  }
  return shareFailure(res, error);
}
for (const [kind, path, envelope] of [
  ['guest', '/:id/guest-passes', 'pass'], ['scoped', '/:id/scoped-grants', 'grant'],
]) {
  router.post(path, verifyToken, async (req, res) => {
    try {
      const result = await homeExternalShareService.mutate({ homeId: req.params.id,
        actorId: req.user.id, kind, action: 'create', payload: req.body });
      return res.status(201).json({ [envelope]: result.record, token: result.token });
    } catch (error) {
      return lockdownShareFailure(res, error, req.params.id, req.user.id, kind);
    }
  });
  router.delete(`${path}/:shareId`, verifyToken, async (req, res) => {
    try {
      const result = await homeExternalShareService.mutate({ homeId: req.params.id,
        actorId: req.user.id, kind, action: 'revoke', shareId: req.params.shareId });
      return res.json({ message: kind === 'guest' ? 'Guest pass revoked' : 'Share link revoked', [envelope]: result.record });
    } catch (error) { return shareFailure(res, error); }
  });
}
// Current (unexpired, unrevoked) share links for one kind of Home resource,
// so the people who can create them can also stop them before they expire.
const SHARE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHARED_RESOURCE_TYPES = ['HomeIssue', 'HomeTask', 'HomeDocument', 'HomeCalendarEvent', 'HomeAsset', 'HomePackage'];
router.get('/:id/scoped-grants', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { id: homeId } = req.params;
  const { resource_type: resourceType, resource_id: resourceId } = req.query;
  if (!SHARE_ID.test(homeId) || !SHARED_RESOURCE_TYPES.includes(resourceType)
    || (resourceId !== undefined && !SHARE_ID.test(String(resourceId)))) {
    return res.status(400).json({ error: 'Choose what to list share links for.', code: 'SHARE_INVALID' });
  }
  try {
    // Listing links obeys the same current issuer policy as creating/reading
    // them, including Home state, lockdown, age, and the access window.
    const readAuthority = async () => {
      const { data, error } = await supabaseAdmin.rpc('home_external_share_context', {
        p_home_id: homeId, p_actor_id: req.user.id,
      });
      if (error || !Array.isArray(data?.permissions)) throw new Error('Share authority unavailable');
      if (!data.permissions.includes('home.edit')) {
        throw Object.assign(new Error('No permission to manage share links'), {
          code: 'SHARE_DENIED', statusCode: 403,
        });
      }
      return data;
    };
    const opening = await readAuthority();
    const now = new Date().toISOString();
    let query = supabaseAdmin.from('HomeScopedGrant')
      .select('id, home_id, resource_type, resource_id, can_view, can_edit, start_at, end_at, max_views, view_count, created_by, created_at')
      .eq('home_id', homeId).eq('resource_type', resourceType).is('revoked_at', null)
      .or(`end_at.is.null,end_at.gt.${now}`)
      .order('created_at', { ascending: false }).limit(100);
    if (resourceId !== undefined) query = query.eq('resource_id', String(resourceId));
    const { data, error } = await query;
    if (error || !Array.isArray(data)) throw error || new Error('Share links could not be read');
    if (JSON.stringify(await readAuthority()) !== JSON.stringify(opening)) {
      throw new Error('Share authority changed while loading');
    }
    return res.json({ grants: data.filter(g => g.max_views == null || (g.view_count || 0) < g.max_views) });
  } catch (err) {
    logger.error('Error listing share links', { error: err.message, homeId });
    return shareFailure(res, err);
  }
});
router.get('/:id/guest-passes', verifyToken, async (req, res) => {
  try {
    const result = await homeExternalShareService.mutate({ homeId: req.params.id,
      actorId: req.user.id, kind: 'guest', action: 'list', payload: { include_revoked: req.query.include_revoked === 'true' } });
    return res.json({ passes: result.records });
  } catch (error) { return lockdownShareFailure(res, error, req.params.id, req.user.id, 'guest'); }
});


// ============================================================
// POST /:id/lockdown — Enable lockdown mode
// ============================================================

router.post('/:id/lockdown', verifyToken, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const actorId = req.user.id;

    const access = await checkHomePermission(homeId, actorId, 'security.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to manage security' });
    }

    // One transaction under the Home's share lock: turn Lockdown on, make the home
    // private, revoke every active guest pass and write the audit row
    // (set_home_lockdown), so a concurrent disable can't land in between.
    const { data: result, error: rpcErr } = await supabaseAdmin
      .rpc('set_home_lockdown', { p_home_id: homeId, p_actor_id: actorId, p_enable: true });

    if (rpcErr || result?.ok !== true || !result.home) {
      logger.error('Error enabling lockdown', { error: rpcErr?.message || result?.code, homeId });
      return res.status(500).json({ error: 'Failed to enable lockdown' });
    }
    const { home } = result;

    if (result.guest_pass_revoke_failed) {
      logger.error('Error revoking guest passes during lockdown', { homeId });
      // Lockdown stays on (the safe state), but unrevoked passes work again once it is lifted.
      // Say so, so the owner retries; a retry is idempotent and finishes the revoke.
      return res.status(503).json({
        error: 'Lockdown is on, but existing guest passes could not be revoked. Try again to finish revoking them.',
        code: 'LOCKDOWN_PASS_REVOKE_FAILED',
        home,
      });
    }

    if (!result.audit_recorded) {
      logger.error('Lockdown audit write failed', { homeId, action: 'lockdown_enabled' });
      // Lockdown stays on (the safe state); only its record is missing. A retry records it.
      return res.status(503).json({
        error: 'Lockdown is on, but this change couldn’t be added to the audit log. Try again to record it.',
        code: 'LOCKDOWN_AUDIT_FAILED',
        home,
      });
    }

    res.json({
      message: 'Lockdown enabled',
      home,
      guest_passes_revoked: result.guest_passes_revoked,
    });
  } catch (err) {
    logger.error('Lockdown enable error', { error: err.message });
    res.status(500).json({ error: 'Failed to enable lockdown' });
  }
});


// ============================================================
// DELETE /:id/lockdown — Disable lockdown mode
// ============================================================

router.delete('/:id/lockdown', verifyToken, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const actorId = req.user.id;

    const access = await checkHomePermission(homeId, actorId, 'security.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to manage security' });
    }

    // Turning Lockdown off commits only together with its audit row (set_home_lockdown).
    const { data: result, error: rpcErr } = await supabaseAdmin
      .rpc('set_home_lockdown', { p_home_id: homeId, p_actor_id: actorId, p_enable: false });

    if (result?.code === 'LOCKDOWN_AUDIT_FAILED' && result.home) {
      logger.error('Lockdown audit write failed', { homeId, action: 'lockdown_disabled' });
      return res.status(503).json({
        error: 'This change couldn’t be added to the audit log, so nothing changed. Try again.',
        code: 'LOCKDOWN_AUDIT_FAILED',
        home: result.home,
      });
    }
    if (rpcErr || result?.ok !== true || !result.home) {
      logger.error('Error disabling lockdown', { error: rpcErr?.message || result?.code, homeId });
      return res.status(500).json({ error: 'Failed to disable lockdown' });
    }

    res.json({ message: 'Lockdown disabled', home: result.home });
  } catch (err) {
    logger.error('Lockdown disable error', { error: err.message });
    res.status(500).json({ error: 'Failed to disable lockdown' });
  }
});


// ============================================================
// GET /:id/settings — Read home settings & preferences
// ============================================================

router.get('/:id/settings', verifyToken, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const { id: homeId } = req.params;
    const actorId = req.user.id;

    const opening = await homeListService.readAccessState(homeId, actorId);
    if (opening.mode !== 'shared') {
      return res.status(403).json({ error: 'No access to view home settings' });
    }
    const canViewInstructions = opening.access.permissions.includes('access.view_codes');
    const fields = 'name, home_type, visibility, trash_day, house_rules, local_tips, guest_welcome_message, default_visibility, default_guest_pass_hours, lockdown_enabled';

    // Fetch home record and preferences in parallel
    const [homeRes, prefRes] = await Promise.allSettled([
      supabaseAdmin
        .from('Home')
        .select(fields + (canViewInstructions ? ', entry_instructions, parking_instructions' : ''))
        .eq('id', homeId)
        .single(),
      supabaseAdmin
        .from('HomePreference')
        .select('*')
        .eq('home_id', homeId),
    ]);

    if ([homeRes, prefRes].some(result => result.status !== 'fulfilled' || !result.value || result.value.error)) {
      return res.status(503).json({ error: 'Current home settings could not be loaded.' });
    }
    const home = homeRes.status === 'fulfilled' ? homeRes.value.data : null;
    if (!home) {
      return res.status(404).json({ error: 'Home not found' });
    }

    const preferences = prefRes.status === 'fulfilled' ? (prefRes.value.data || []) : [];
    const prefMap = preferences[0]?.settings || {};

    // The settings read must not bypass the Home detail reader's instruction
    // permission or return a result from before access changed during the read.
    const current = await homeListService.readAccessState(homeId, actorId);
    if (current.mode !== 'shared') {
      return res.status(403).json({ error: 'No access to view home settings' });
    }
    if (JSON.stringify(current) !== JSON.stringify(opening)) {
      return res.status(503).json({ error: 'Home access changed while loading. Please retry.', code: 'HOME_LIST_ACCESS_CHANGED' });
    }

    res.json({
      home: {
        name: home.name,
        home_type: home.home_type,
        visibility: home.visibility,
        trash_day: home.trash_day,
        house_rules: home.house_rules,
        local_tips: home.local_tips,
        guest_welcome_message: home.guest_welcome_message,
        ...(canViewInstructions ? {
          entry_instructions: home.entry_instructions,
          parking_instructions: home.parking_instructions,
        } : {}),
        default_visibility: home.default_visibility,
        default_guest_pass_hours: home.default_guest_pass_hours,
        lockdown_enabled: home.lockdown_enabled,
      },
      preferences: prefMap,
    });
  } catch (err) {
    if (err.statusCode === 503) return homeListService.sendError(res, err);
    logger.error('Get settings error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch home settings' });
  }
});


// ============================================================
// PATCH /:id/settings — Update home settings & preferences
// ============================================================

router.patch('/:id/settings', verifyToken, async (req, res) => {
  try {
    const { id: homeId } = req.params;
    const actorId = req.user.id;

    const access = await checkHomePermission(homeId, actorId, 'home.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit home settings' });
    }

    const {
      name,
      home_type,
      trash_day,
      house_rules,
      local_tips,
      guest_welcome_message,
      entry_instructions,
      parking_instructions,
      default_visibility,
      default_guest_pass_hours,
      preferences,
    } = req.body;

    // Build home field updates
    const homeUpdates = {};
    const settableFields = {
      name,
      home_type,
      trash_day,
      house_rules,
      local_tips,
      guest_welcome_message,
      entry_instructions,
      parking_instructions,
      default_visibility,
      default_guest_pass_hours,
    };

    for (const [key, value] of Object.entries(settableFields)) {
      if (value !== undefined) {
        homeUpdates[key] = value;
      }
    }

    // Match the existing profile PATCH contract before the atomic settings write.
    if (name !== undefined && name !== null && (typeof name !== 'string' || name.length > 120)) {
      return res.status(400).json({ error: 'name must be a string of at most 120 characters or null' });
    }
    if (home_type !== undefined && !['house', 'apartment', 'condo', 'townhouse', 'studio', 'rv', 'mobile_home', 'trailer', 'multi_unit', 'other'].includes(home_type)) {
      return res.status(400).json({ error: 'Invalid home_type' });
    }

    // Validate default_visibility if present
    if (homeUpdates.default_visibility) {
      const validVisibilities = ['public', 'members', 'managers', 'sensitive'];
      if (!validVisibilities.includes(homeUpdates.default_visibility)) {
        return res.status(400).json({
          error: `Invalid default_visibility. Must be one of: ${validVisibilities.join(', ')}`,
        });
      }
    }

    // Validate default_guest_pass_hours if present
    if (homeUpdates.default_guest_pass_hours !== undefined) {
      const hours = Number(homeUpdates.default_guest_pass_hours);
      if (!Number.isFinite(hours) || hours < 1 || hours > 8760) {
        return res.status(400).json({ error: 'default_guest_pass_hours must be between 1 and 8760' });
      }
      homeUpdates.default_guest_pass_hours = hours;
    }

    // Query builders are thenables without .catch: wrap one so a failed request maps to 503.
    const { data, error } = await Promise.resolve(supabaseAdmin.rpc('update_home_settings', {
      p_home_id: homeId, p_actor_id: actorId, p_fields: homeUpdates,
      p_preferences: preferences === undefined ? {} : preferences,
    })).catch(() => ({ data: null, error: true }));
    if (error || !data || typeof data.ok !== 'boolean') {
      return res.status(503).json({ error: 'The settings change could not be confirmed. Reload current settings before trying again.' });
    }
    if (!data.ok) {
      const status = { HOME_SETTINGS_INVALID: 400, HOME_NOT_FOUND: 404, HOME_SETTINGS_DENIED: 403 }[data.code] || 503;
      return res.status(status).json({ error: status === 400 ? 'Invalid home settings.' : 'Current permission to change these settings could not be confirmed.', code: data.code });
    }

    res.json({ message: 'Settings updated' });
  } catch (err) {
    logger.error('Update settings error', { error: err.message });
    res.status(500).json({ error: 'Failed to update settings' });
  }
});


// ============================================================
// POST /:id/transfer-admin — Transfer primary ownership
// ============================================================

router.post('/:id/transfer-admin', verifyToken, async (_req, res) => {
  // The old sequential pointer/role rewrite bypassed HomeOwner verification,
  // current authority and ownership transaction integrity.
  res.status(409).json({
    error: 'Use the ownership transfer flow so the new owner can verify ownership.',
    code: 'OWNERSHIP_FLOW_REQUIRED',
  });
});


module.exports = router;
