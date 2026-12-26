/**
 * Landlord & Tenant Routes
 *
 * API endpoints for the landlord portal (authority management, lease approval)
 * and tenant-facing flows (request approval, accept invite, move out).
 *
 * Landlord routes  → /api/v1/landlord/*   (require auth + authority middleware)
 * Tenant routes    → /api/v1/tenant/*     (require auth)
 * Dispute route    → /api/v1/home/:homeId/dispute (require auth)
 *
 * Mounted at /api/v1 in app.js.
 */

const express = require('express');
const router = express.Router();
const Joi = require('joi');
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const requireAuthority = require('../middleware/requireAuthority');
const logger = require('../utils/logger');
const { shownName } = require('../utils/shownNames');
const { writeAuditLog } = require('../utils/homePermissions');
const { ownershipClaimLimiter } = require('../middleware/rateLimiter');
const homeSecurityPolicy = require('../utils/homeSecurityPolicy');
const postcardRequests = require('../services/homePostcardRequestService');
const landlordAuthorityService = require('../services/addressValidation/landlordAuthorityService');
const { assertCallerOwnsLease, resolveVerifiedAuthorityForActor, PROPERTY_AUTHORITY_ROLES } = require('../utils/authorityResolution');
const { getRequestSessionScope, requireExpectedSessionScope } = require('../utils/requestSessionScope');
const { loadChatPeople, chatPersonRow } = require('../services/chatPeople');
const { onlyHousehold } = require('../utils/homeMailAccess');

// ============================================================
// VALIDATION SCHEMAS
// ============================================================

// A trust's authority is not requested here: nothing verifies who may act for a trust.
const requestAuthoritySchema = Joi.object({
  home_id: Joi.string().uuid().required(),
  subject_type: Joi.string().valid('user', 'business').default('user'),
  subject_id: Joi.string().uuid().required(),
  evidence_type: Joi.string().valid(
    'deed', 'closing_disclosure', 'escrow_attestation', 'title_match',
    'tax_bill', 'utility_bill', 'lease', 'idv',
  ).required(),
  evidence: Joi.object({
    storage_ref: Joi.string().max(512).allow(null),
    provider: Joi.string().max(100).allow(null),
    metadata: Joi.object().allow(null),
  }).allow(null),
});

const inviteTenantSchema = Joi.object({
  invite_token: Joi.string().hex().lowercase().length(64),
  expected_actor_id: Joi.string().uuid(),
  home_id: Joi.string().uuid().required(),
  invitee_email: Joi.string().email().required(),
  start_at: Joi.string().isoDate().raw().required(),
  end_at: Joi.string().isoDate().raw().allow(null),
});

const approveDenySchema = Joi.object({
  start_at: Joi.string().isoDate().raw(),
  end_at: Joi.string().isoDate().raw().allow(null),
});

const denySchema = Joi.object({
  reason: Joi.string().max(500).allow(null, ''),
});

const endLeaseSchema = Joi.object({});

const tenantRequestSchema = Joi.object({
  home_id: Joi.string().uuid().lowercase().required(),
  lease_file_id: Joi.string().uuid().lowercase(),
  request_context: Joi.object({
    home_id: Joi.string().uuid().lowercase().required(),
    actor_id: Joi.string().uuid().lowercase().required(),
    // Native encoders omit nil fields; normalize the no-lease observation.
    lease_id: Joi.string().uuid().lowercase().allow(null).default(null),
    lease_state: Joi.string().valid('pending', 'active', 'ended', 'canceled').allow(null).default(null),
  }),
  // Keep the original calendar date for PostgreSQL's existing strict check.
  // Joi otherwise turns an impossible February 31 into a valid March 3.
  start_at: Joi.string().isoDate().raw().allow(null),
  end_at: Joi.string().isoDate().raw().allow(null),
  message: Joi.string().max(1000).allow(null, ''),
});

const acceptInviteSchema = Joi.object({
  token: Joi.string().hex().length(64).required(),
});

const moveOutSchema = Joi.object({
  lease_id: Joi.string().uuid().required(),
  reason: Joi.string().max(500).allow(null, ''),
});

const disputeSchema = Joi.object({
  dispute_type: Joi.string().valid('authority', 'lease', 'occupancy', 'other').required(),
  description: Joi.string().min(10).max(2000).required(),
  target_type: Joi.string().valid('HomeAuthority', 'HomeLease', 'HomeOccupancy').allow(null),
  target_id: Joi.string().uuid().allow(null),
});

// ============================================================
// ═══════════════════════════════════════════════════════════════
// LANDLORD ROUTES — /landlord/*
// ═══════════════════════════════════════════════════════════════
// ============================================================

// ──────────────────────────────────────────────────────────────
// POST /landlord/authority/request
// Request authority over a property (creates pending HomeAuthority).
// ──────────────────────────────────────────────────────────────

router.post(
  '/landlord/authority/request',
  verifyToken,
  ownershipClaimLimiter,
  validate(requestAuthoritySchema),
  async (req, res) => {
    try {
      const userId = req.user.id;
      const { home_id, subject_type, subject_id, evidence_type, evidence } = req.body;

      // Ensure the caller is requesting authority for themselves or for a business they own or administer
      if (subject_type === 'user' && subject_id !== userId) {
        return res.status(403).json({ error: 'Cannot request authority on behalf of another user' });
      }
      if (subject_type !== 'user' && subject_type !== 'business') {
        return res.status(403).json({ error: 'Authority can be requested only for yourself or your business' });
      }

      if (subject_type === 'business') {
        const { data: membership } = await supabaseAdmin
          .from('BusinessTeam')
          .select('id')
          .eq('business_user_id', subject_id)
          .eq('user_id', userId)
          .eq('is_active', true)
          .in('role_base', PROPERTY_AUTHORITY_ROLES)
          .maybeSingle();

        if (!membership) {
          return res.status(403).json({ error: 'Not an owner or admin of the specified business' });
        }
      }

      // The rules of an ordinary owner claim (POST /api/homes/:id/ownership-claims) apply here too. A refusal says
      // nothing about the home, as that route's doesn't.
      let eligibility;
      try {
        eligibility = await homeSecurityPolicy.canSubmitOwnerClaim(home_id, userId);
      } catch (error) {
        return res.status(503).json({ error: 'Could not check this request right now. Please try again.' });
      }
      if (!eligibility.allowed) {
        if (eligibility.errors?.[0] === 'Home not found') return res.status(400).json({ error: 'Home not found' });
        return res.status(403).json({ error: "This request can't be made for this home right now.", code: 'AUTHORITY_REQUEST_UNAVAILABLE' });
      }

      // The request names the kind of proof. The document itself is uploaded to the claim it opens
      // (POST /api/upload/ownership-evidence/:homeId/:claimId); a file reference or details in the body are not used.
      const result = await landlordAuthorityService.requestAuthority(
        subject_type, subject_id, home_id, evidence_type, Boolean(evidence),
      );

      if (!result.success) {
        return res.status(400).json({ error: result.error });
      }

      res.status(201).json({
        authority: result.authority,
        claim: result.claim || null,
      });
    } catch (err) {
      logger.error('POST /landlord/authority/request failed', { error: err.message });
      res.status(500).json({ error: 'Failed to request authority' });
    }
  },
);

// ──────────────────────────────────────────────────────────────
// Verified owners can activate their own rental or approve a management request.
router.get('/landlord/authority/setup', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { data, error } = await supabaseAdmin.rpc('get_rental_authority_setup', { p_actor: req.user.id });
    if (error) throw error;
    // Whoever decides about a request to manage their rental reads who asks (utils/shownNames.js).
    const managers = (data?.managers || []).map((manager) => (manager.subject_type === 'business' || !manager.name ? manager
      : { ...manager, name: shownName(null, manager.name, { because: 'askingForAHome' }) }));
    return res.json({ ...data, managers, session: getRequestSessionScope(req) });
  } catch (err) {
    logger.warn('Rental setup unavailable', { errorCode: err.code });
    return res.status(503).json({ error: 'Could not load rental verification. Please retry.' });
  }
});

const rentalSetupInput = Joi.object({
  home_id: Joi.string().uuid().required(),
  action: Joi.string().valid('enable', 'request', 'approve', 'decline', 'revoke').required(),
  subject_type: Joi.string().valid('user', 'business').when('action', { is: Joi.valid('enable', 'request'), then: Joi.required(), otherwise: Joi.forbidden() }),
  subject_id: Joi.string().uuid().when('action', { is: Joi.valid('enable', 'request'), then: Joi.required(), otherwise: Joi.forbidden() }),
  authority_id: Joi.string().uuid().when('action', { is: Joi.valid('approve', 'decline', 'revoke'), then: Joi.required(), otherwise: Joi.forbidden() }),
});

router.post('/landlord/authority/setup', verifyToken, ownershipClaimLimiter, validate(rentalSetupInput), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!requireExpectedSessionScope(req, res, { required: true })) return;
  const { home_id, action, subject_type, subject_id, authority_id } = req.body;
  try {
    const { data, error } = await supabaseAdmin.rpc('manage_rental_authority', {
      p_home: home_id, p_actor: req.user.id, p_action: action, p_subject_type: subject_type ?? null,
      p_subject_id: subject_id ?? null, p_authority: authority_id ?? null,
    });
    if (error?.code === '42501') return res.status(403).json({ error: 'This account cannot complete that action for this property.' });
    if (error?.code === 'P0001') return res.status(409).json({ error: 'This request changed. Reload before continuing.' });
    if (error) throw error;
    return res.json(data);
  } catch (err) {
    logger.warn('Rental authority decision unavailable', { errorCode: err.code });
    return res.status(503).json({ error: 'Could not confirm the change. Reload to see its status.' });
  }
});

// GET /landlord/properties
// List properties where the user (or their businesses) has authority.
// ──────────────────────────────────────────────────────────────

router.get(
  '/landlord/properties',
  verifyToken,
  async (req, res) => {
    try {
      const userId = req.user.id;

      // Direct user authorities
      const { data: userAuths, error: userAuthsError } = await supabaseAdmin
        .from('HomeAuthority')
        .select('*, home:home_id(id, name, address, address2, city, state, address_id, home_type)')
        .eq('subject_type', 'user')
        .eq('subject_id', userId)
        .neq('status', 'revoked');
      if (userAuthsError) throw userAuthsError;

      // Business authorities (businesses the user owns or administers; utils/authorityResolution.js)
      const { data: memberships, error: membershipsError } = await supabaseAdmin
        .from('BusinessTeam')
        .select('business_user_id')
        .eq('user_id', userId)
        .eq('is_active', true)
        .in('role_base', PROPERTY_AUTHORITY_ROLES);
      if (membershipsError) throw membershipsError;

      let businessAuths = [];
      if (memberships && memberships.length > 0) {
        const bizIds = memberships.map((m) => m.business_user_id);
        const { data, error: businessAuthsError } = await supabaseAdmin
          .from('HomeAuthority')
          .select('*, home:home_id(id, name, address, address2, city, state, address_id, home_type)')
          .eq('subject_type', 'business')
          .in('subject_id', bizIds)
          .neq('status', 'revoked');
        if (businessAuthsError) throw businessAuthsError;
        businessAuths = data || [];
      }

      // A home's own name is shown once the authority is verified; a request still waiting
      // lists the home by the address the person gave.
      const properties = [...(userAuths || []), ...businessAuths]
        .map((row) => (row.status === 'verified' || !row.home ? row : { ...row, home: { ...row.home, name: null } }));

      res.json({ properties });
    } catch (err) {
      logger.error('GET /landlord/properties failed', { error: err.message });
      res.status(500).json({ error: 'Failed to fetch properties' });
    }
  },
);

// ──────────────────────────────────────────────────────────────
function leaseRequestMetadata(metadata) {
  return {
    message: typeof metadata?.message === 'string' ? metadata.message : null,
    ...(Joi.string().uuid().required().validate(metadata?.lease_file_id).error
      ? {} : { lease_file_id: metadata.lease_file_id }),
  };
}

// GET /landlord/properties/:homeId
// Property detail with units, active leases, pending requests.
// ──────────────────────────────────────────────────────────────

router.get(
  '/landlord/properties/:homeId',
  (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); },
  verifyToken,
  requireAuthority,
  async (req, res) => {
    try {
      const { homeId } = req.params;

      // Fetch home details
      const { data: home, error: homeErr } = await supabaseAdmin
        .from('Home')
        .select('id, name, address_id, home_type, owner_id, created_at')
        .eq('id', homeId)
        .single();

      if (homeErr || !home) {
        return res.status(404).json({ error: 'Home not found' });
      }

      // Fetch child units (if this is a building)
      const { data: units, error: unitsErr } = await supabaseAdmin
        .from('Home')
        .select('id, name, home_type')
        .eq('parent_home_id', homeId);
      if (unitsErr) throw unitsErr;

      // A building relationship alone does not grant access to a unit's tenants.
      // Restrict child leases to the subject already verified by requireAuthority.
      const managedUnitIds = new Set();
      if (units?.length && req.authority?.subject_id) {
        const { data: unitAuthorities, error: unitAuthErr } = await supabaseAdmin
          .from('HomeAuthority')
          .select('home_id')
          .in('home_id', units.map(unit => unit.id))
          .eq('subject_type', req.authority.subject_type)
          .eq('subject_id', req.authority.subject_id)
          .eq('status', 'verified');
        if (unitAuthErr) throw unitAuthErr;
        for (const authority of unitAuthorities || []) managedUnitIds.add(authority.home_id);
      }

      // Include the history consumed by the existing Ended filter.
      const { data: leases, error: leasesErr } = await supabaseAdmin
        .from('HomeLease')
        .select(`
          id, home_id, state, source, start_at, end_at, created_at, metadata,
          primary_resident:primary_resident_user_id(id, username, name, email)
        `)
        .in('home_id', [homeId, ...managedUnitIds])
        .in('state', ['active', 'pending', 'ended', 'canceled'])
        .order('created_at', { ascending: false });
      if (leasesErr) throw leasesErr;
      const displayLeases = await namedResidents((leases || [])
        .filter(lease => lease.state !== 'canceled' || lease.source !== 'tenant_request')
        .map(lease => ({ ...lease, metadata: lease.state === 'pending' ? leaseRequestMetadata(lease.metadata) : {} })));

      // Fetch pending tenant requests (leases sourced from tenant)
      const pendingRequests = displayLeases.filter(
        (l) => l.state === 'pending' && l.source === 'tenant_request',
      );

      // Match the lease summary's scope, without exposing unmanaged units.
      const { data: occupants, error: occupantsErr } = await onlyHousehold(supabaseAdmin
        .from('HomeOccupancy')
        .select('id, user_id, role, role_base, verification_status, is_active, start_at')
        .in('home_id', [homeId, ...managedUnitIds]));
      if (occupantsErr) throw occupantsErr;

      res.json({
        actor_id: req.user.id,
        home,
        units: (units || []).map(unit => ({ ...unit, lease_status_available: managedUnitIds.has(unit.id) })),
        leases: displayLeases,
        pending_requests: pendingRequests,
        occupants: occupants || [],
        authority: req.authority,
      });
    } catch (err) {
      logger.error('GET /landlord/properties/:homeId failed', { error: err.message });
      res.status(500).json({ error: 'Failed to fetch property details' });
    }
  },
);

// ──────────────────────────────────────────────────────────────
// POST /landlord/lease/invite
// Invite a tenant to a unit.
// ──────────────────────────────────────────────────────────────

router.post(
  '/landlord/lease/invite',
  verifyToken,
  validate(inviteTenantSchema),
  requireAuthority,
  async (req, res) => {
    try {
      const { home_id, invitee_email, start_at, end_at } = req.body;
      if (req.body.expected_actor_id && req.body.expected_actor_id !== req.user.id) {
        return res.status(409).json({ error: 'Your account changed. Reopen the property before inviting.' });
      }

      // Use middleware-verified authority — never trust caller-supplied authority_id (AUTH-2.1)
      const authority_id = req.authority.id;

      const result = await landlordAuthorityService.inviteTenant(
        authority_id, home_id, invitee_email, start_at, end_at || undefined, req.user.id, req.body.invite_token,
      );

      if (!result.success) {
        const status = result.status || (result.error.includes('not found') ? 404 : 400);
        return res.status(status).json({ error: result.error });
      }

      res.status(201).json({
        invite: result.invite,
        // Return the raw token so the landlord can share it (e.g. email link)
        token: result.token,
      });
    } catch (err) {
      logger.error('POST /landlord/lease/invite failed', { error: err.message });
      res.status(500).json({ error: 'Failed to create invite' });
    }
  },
);

// ──────────────────────────────────────────────────────────────
// POST /landlord/lease/:leaseId/approve
// Approve a pending tenant lease request.
// ──────────────────────────────────────────────────────────────

router.post(
  '/landlord/lease/:leaseId/approve',
  verifyToken,
  validate(approveDenySchema),
  async (req, res) => {
    try {
      const { leaseId } = req.params;
      const userId = req.user.id;

      // Fetch lease to get home_id for authority resolution
      const { data: lease } = await supabaseAdmin
        .from('HomeLease')
        .select('id, home_id')
        .eq('id', leaseId)
        .maybeSingle();

      if (!lease) {
        return res.status(404).json({ error: 'Lease not found' });
      }

      // Resolve authority server-side — never trust caller-supplied authority_id
      const authResult = await resolveVerifiedAuthorityForActor({ userId, homeId: lease.home_id });
      if (!authResult.found) {
        logger.warn('auth.denied', { event: 'lease_approve_denied', actor_id: userId, target_id: leaseId, reason: 'no_verified_authority', ip: req.ip });
        return res.status(403).json({ error: 'No verified authority for this property' });
      }

      const result = await landlordAuthorityService.approveTenantRequest(leaseId, authResult.authority.id, {
        start_at: req.body.start_at,
        end_at: req.body.end_at,
      }, userId);

      if (!result.success) {
        const status = result.error.includes('not found') ? 404 : 400;
        return res.status(status).json({ error: result.error });
      }

      logger.info('auth.action', { event: 'lease_approved', actor_id: userId, target_id: leaseId, home_id: lease.home_id });
      res.json({
        lease: result.lease,
        occupancy: require('../utils/homeAccessPolicy').withoutVerifyChecks(result.occupancy),
      });
    } catch (err) {
      logger.error('POST /landlord/lease/:leaseId/approve failed', { error: err.message });
      res.status(500).json({ error: 'Failed to approve lease' });
    }
  },
);

// ──────────────────────────────────────────────────────────────
// POST /landlord/lease/:leaseId/deny
// Deny a pending tenant lease request.
// ──────────────────────────────────────────────────────────────

router.post(
  '/landlord/lease/:leaseId/deny',
  verifyToken,
  validate(denySchema),
  async (req, res) => {
    try {
      const { leaseId } = req.params;
      const userId = req.user.id;
      const { reason } = req.body;

      // Fetch lease to get home_id for authority resolution
      const { data: lease } = await supabaseAdmin
        .from('HomeLease')
        .select('id, home_id')
        .eq('id', leaseId)
        .maybeSingle();

      if (!lease) {
        return res.status(404).json({ error: 'Lease not found' });
      }

      // Resolve authority server-side — never trust caller-supplied authority_id
      const authResult = await resolveVerifiedAuthorityForActor({ userId, homeId: lease.home_id });
      if (!authResult.found) {
        logger.warn('auth.denied', { event: 'lease_deny_denied', actor_id: userId, target_id: leaseId, reason: 'no_verified_authority', ip: req.ip });
        return res.status(403).json({ error: 'No verified authority for this property' });
      }

      const result = await landlordAuthorityService.denyTenantRequest(
        leaseId, authResult.authority.id, reason || undefined, userId,
      );

      if (!result.success) {
        const status = result.error.includes('not found') ? 404 : 400;
        return res.status(status).json({ error: result.error });
      }

      logger.info('auth.action', { event: 'lease_denied', actor_id: userId, target_id: leaseId, home_id: lease.home_id });
      res.json({ success: true });
    } catch (err) {
      logger.error('POST /landlord/lease/:leaseId/deny failed', { error: err.message });
      res.status(500).json({ error: 'Failed to deny lease' });
    }
  },
);

// ──────────────────────────────────────────────────────────────
// POST /landlord/lease/:leaseId/end
// End an active lease.
// ──────────────────────────────────────────────────────────────

router.post(
  '/landlord/lease/:leaseId/end',
  verifyToken,
  validate(endLeaseSchema),
  async (req, res) => {
    try {
      const { leaseId } = req.params;
      const userId = req.user.id;

      // Verify caller has rights over this lease (resident or authority holder)
      const authCheck = await assertCallerOwnsLease({ userId, leaseId });
      if (!authCheck.allowed) {
        logger.warn('auth.denied', { event: 'lease_end_denied', actor_id: userId, target_id: leaseId, reason: authCheck.reason, ip: req.ip });
        return res.status(403).json({ error: authCheck.reason || 'Not authorized to end this lease' });
      }

      // Co-residency authorizes self move-out, not ending everybody's lease.
      let authority = authCheck.authority;
      if (authCheck.lease.primary_resident_user_id !== userId && !authority) {
        const resolved = await resolveVerifiedAuthorityForActor({ userId, homeId: authCheck.lease.home_id });
        if (!resolved.found) return res.status(403).json({ error: 'Only the primary resident or verified landlord can end this lease' });
        authority = resolved.authority;
      }
      const result = await landlordAuthorityService.endLease(leaseId, userId, { authorityId: authority?.id });

      if (!result.success) {
        const status = result.error.includes('not found') ? 404 : 400;
        return res.status(status).json({ error: result.error });
      }

      logger.info('auth.action', { event: 'lease_ended', actor_id: userId, target_id: leaseId });
      res.json({ success: true });
    } catch (err) {
      logger.error('POST /landlord/lease/:leaseId/end failed', { error: err.message });
      res.status(500).json({ error: 'Failed to end lease' });
    }
  },
);

// ──────────────────────────────────────────────────────────────
// GET /landlord/properties/:homeId/requests
// List pending tenant requests for a property.
// ──────────────────────────────────────────────────────────────

router.get(
  '/landlord/properties/:homeId/requests',
  verifyToken,
  requireAuthority,
  async (req, res) => {
    try {
      const { homeId } = req.params;

      const { data: requests, error } = await supabaseAdmin
        .from('HomeLease')
        .select(`
          id, home_id, state, source, start_at, end_at, metadata, created_at,
          primary_resident:primary_resident_user_id(id, username, name, email)
        `)
        .eq('home_id', homeId)
        .eq('state', 'pending')
        .eq('source', 'tenant_request')
        .order('created_at', { ascending: false });

      if (error) throw error;

      res.json({ requests: await namedResidents((requests || []).map(lease => ({ ...lease, metadata: leaseRequestMetadata(lease.metadata) }))) });
    } catch (err) {
      logger.error('GET /landlord/properties/:homeId/requests failed', { error: err.message });
      res.status(500).json({ error: 'Failed to fetch requests' });
    }
  },
);

// A lease's tenant goes by the name and handle they show neighbors (services/chatPeople.js), in the keys the lease
// row already has, whole: the landlord decides about them (utils/shownNames.js).
async function namedResidents(leases) {
  const people = await loadChatPeople(leases.map(lease => lease.primary_resident?.id), { because: 'askingForAHome' });
  return leases.map((lease) => {
    if (!lease.primary_resident) return lease;
    const { username, name } = chatPersonRow(lease.primary_resident, people);
    return { ...lease, primary_resident: { ...lease.primary_resident, username, name } };
  });
}

// ============================================================
// ═══════════════════════════════════════════════════════════════
// TENANT ROUTES — /tenant/*
// ═══════════════════════════════════════════════════════════════
// ============================================================

// The existing tenant screen needs its own request state before admission.
// Return only landlord availability and this actor's lease; never expose the
// authority identity, another resident, raw metadata or household permissions.
router.get('/tenant/home/:homeId/status', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { homeId } = req.params;
  if (Joi.string().uuid().required().validate(homeId).error) {
    return res.status(400).json({ error: 'Invalid home ID' });
  }
  try {
    const { data: home, error: homeError } = await supabaseAdmin.from('Home')
      .select('id, home_status').eq('id', homeId).maybeSingle();
    if (homeError) throw homeError;
    if (!home || ['archived', 'merged'].includes(home.home_status)) return res.status(404).json({ error: 'Home not found' });
    const { data: authority, error: authorityError } = await supabaseAdmin.from('HomeAuthority')
      .select('subject_type, verification_tier').eq('home_id', homeId).eq('status', 'verified')
      .order('id', { ascending: true }).limit(1).maybeSingle();
    if (authorityError) throw authorityError;
    const { data: lease, error: leaseError } = await supabaseAdmin.from('HomeLease')
      .select('id, home_id, state, source, start_at, end_at, created_at, metadata')
      .eq('home_id', homeId).eq('primary_resident_user_id', req.user.id)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
    if (leaseError) throw leaseError;
    const expired = lease?.state === 'active' && lease.end_at && Date.parse(lease.end_at) <= Date.now();
    const state = !lease || lease.state === 'canceled' ? 'none' : expired ? 'ended' : lease.state;
    const ownLease = lease && state !== 'none' ? {
      id: lease.id, home_id: lease.home_id, state, source: lease.source,
      start_at: lease.start_at, end_at: lease.end_at, created_at: lease.created_at,
      metadata: state === 'pending' ? leaseRequestMetadata(lease.metadata) : {},
    } : null;
    const mailAvailable = await postcardRequests.offered({ homeId, actorId: req.user.id }).catch(() => false);
    return res.json({ home_id: homeId, mail_available: mailAvailable,
      request_context: { home_id: homeId, actor_id: req.user.id, lease_id: lease?.id || null, lease_state: lease?.state || null },
      landlord: authority ? { has_landlord: true, landlord_entity_type: authority.subject_type, verification_tier: authority.verification_tier }
        : { has_landlord: false },
      lease: { state, lease: ownLease },
    });
  } catch (error) {
    logger.error('GET tenant home status failed', { errorCode: error.code });
    return res.status(503).json({ error: 'Could not load landlord status. Please retry.' });
  }
});

router.post('/tenant/request/:leaseId/cancel', verifyToken, validate(endLeaseSchema), async (req, res) => {
  if (Joi.string().uuid().required().validate(req.params.leaseId).error) return res.status(400).json({ error: 'Invalid lease ID' });
  const result = await landlordAuthorityService.cancelLeaseRequest(req.params.leaseId, req.user.id);
  if (!result.success) return res.status(result.status || 400).json({ error: result.error });
  return res.json({ success: true });
});

// ──────────────────────────────────────────────────────────────
// POST /tenant/request-approval
// Create a lease request to a landlord-managed home.
// ──────────────────────────────────────────────────────────────

router.post(
  '/tenant/request-approval',
  verifyToken,
  validate(tenantRequestSchema),
  async (req, res) => {
    try {
      const userId = req.user.id;
      const { home_id, start_at, end_at, message, request_context, lease_file_id } = req.body;
      if (lease_file_id && !requireExpectedSessionScope(req, res)) return;

      const dates = {};
      if (start_at !== undefined) dates.start_at = start_at;
      if (end_at !== undefined) dates.end_at = end_at;
      const result = await landlordAuthorityService.requestLease(home_id, userId, dates, message || null, request_context, lease_file_id);
      if (!result.success) return res.status(result.status || 400).json({ error: result.error });
      const lease = result.lease;
      res.status(201).json({ lease });
    } catch (err) {
      logger.error('POST /tenant/request-approval failed', { error: err.message });
      res.status(500).json({ error: 'Failed to submit lease request' });
    }
  },
);

// ──────────────────────────────────────────────────────────────
// POST /tenant/accept-invite
// Accept a lease invite by token.
// ──────────────────────────────────────────────────────────────

// Body keeps the raw invitation proof out of request URLs/access logs.
// This preview never changes the invitation, lease or membership.
router.post('/tenant/preview-invite', verifyToken, validate(acceptInviteSchema), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const result = await landlordAuthorityService.previewInvite(req.body.token, req.user.id, req.user.email);
    if (!result.success) return res.status(result.status || 400).json({ error: result.error });
    res.json({ home: result.home, invitation: result.invitation, account_email: result.account_email });
  } catch (err) {
    logger.error('POST /tenant/preview-invite failed', { error: err.message });
    res.status(500).json({ error: 'Failed to check invitation. Please retry.' });
  }
});

router.post(
  '/tenant/accept-invite',
  verifyToken,
  validate(acceptInviteSchema),
  async (req, res) => {
    try {
      const userId = req.user.id;
      const { token } = req.body;

      const result = await landlordAuthorityService.acceptInvite(token, userId, req.user.email);

      if (!result.success) {
        const status = result.error.includes('not found') ? 404
          : result.error.includes('expired') ? 410
            : 400;
        if (result.error.includes('expired')) {
          logger.warn('auth.invite_expired_attempt', { actor_id: userId, ip: req.ip });
        } else if (result.error.includes('different email') || result.error.includes('email')) {
          logger.warn('auth.invite_email_mismatch', { actor_id: userId, ip: req.ip });
        } else if (result.error.includes('already')) {
          logger.warn('auth.invite_replay_attempt', { actor_id: userId, ip: req.ip });
        }
        return res.status(status).json({ error: result.error });
      }

      logger.info('auth.action', { event: 'invite_accepted', actor_id: userId, target_id: result.lease?.id });
      res.status(201).json({
        lease: result.lease,
        occupancy: require('../utils/homeAccessPolicy').withoutVerifyChecks(result.occupancy),
      });
    } catch (err) {
      logger.error('POST /tenant/accept-invite failed', { error: err.message });
      res.status(500).json({ error: 'Failed to accept invite' });
    }
  },
);

// ──────────────────────────────────────────────────────────────
// POST /tenant/move-out
// Tenant requests to end their own lease.
// ──────────────────────────────────────────────────────────────

router.post(
  '/tenant/move-out',
  verifyToken,
  validate(moveOutSchema),
  async (req, res) => {
    try {
      const userId = req.user.id;
      const { lease_id, reason } = req.body;

      // Verify the tenant owns this lease
      const { data: lease } = await supabaseAdmin
        .from('HomeLease')
        .select('id, home_id, primary_resident_user_id, state')
        .eq('id', lease_id)
        .maybeSingle();

      if (!lease) {
        return res.status(404).json({ error: 'Lease not found' });
      }

      // The transaction checks the current resident edge or its completed
      // departure receipt under locks, so a lost-reply retry still works after
      // the departing co-resident's edge was removed.
      const result = await landlordAuthorityService.endLease(lease_id, userId, { moveOut: true, reason });

      if (!result.success) {
        return res.status(result.status || 400).json({ error: result.error });
      }

      logger.info('auth.action', { event: 'tenant_moved_out', actor_id: userId, target_id: lease_id, initiated_by: 'tenant' });
      res.json({ success: true });
    } catch (err) {
      logger.error('POST /tenant/move-out failed', { error: err.message });
      res.status(500).json({ error: 'Failed to process move-out' });
    }
  },
);

// ============================================================
// ═══════════════════════════════════════════════════════════════
// DISPUTE ROUTE — /home/:homeId/dispute
// ═══════════════════════════════════════════════════════════════
// ============================================================

router.post(
  '/home/:homeId/dispute',
  verifyToken,
  validate(disputeSchema),
  async (req, res) => {
    try {
      const userId = req.user.id;
      const { homeId } = req.params;
      const { dispute_type, description, target_type, target_id } = req.body;

      // Verify user has some relationship to the home (occupancy, authority, or ownership)
      const { data: occupancy } = await onlyHousehold(supabaseAdmin
        .from('HomeOccupancy')
        .select('id')
        .eq('home_id', homeId)
        .eq('user_id', userId))
        .maybeSingle();

      const { data: authority } = await supabaseAdmin
        .from('HomeAuthority')
        .select('id')
        .eq('home_id', homeId)
        .eq('subject_type', 'user')
        .eq('subject_id', userId)
        .neq('status', 'revoked')
        .maybeSingle();

      if (!occupancy && !authority) {
        return res.status(403).json({
          error: 'Must be a current occupant or authority holder to file a dispute',
        });
      }

      // Create dispute record
      const { data: dispute, error: disputeErr } = await supabaseAdmin
        .from('HomeDispute')
        .insert({
          home_id: homeId,
          filed_by_user_id: userId,
          dispute_type,
          description,
          target_type: target_type || null,
          target_id: target_id || null,
          status: 'open',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .select()
        .single();

      if (disputeErr) throw disputeErr;

      // Product: do not flip Home.security_state to disputed when a landlord dispute is filed.

      await writeAuditLog(homeId, userId, 'DISPUTE_FILED', 'HomeDispute', dispute.id, {
        dispute_type,
        target_type: target_type || null,
        target_id: target_id || null,
      });

      logger.info('Dispute filed', { disputeId: dispute.id, homeId, userId, dispute_type });

      res.status(201).json({ dispute });
    } catch (err) {
      logger.error('POST /home/:homeId/dispute failed', { error: err.message });
      res.status(500).json({ error: 'Failed to file dispute' });
    }
  },
);

router.use(require('./homeLeaseEvidenceFiles'));

module.exports = router;
