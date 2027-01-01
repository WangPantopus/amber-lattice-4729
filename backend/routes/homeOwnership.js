/**
 * Home Ownership Routes
 *
 * Handles ownership claims, owner management, security settings,
 * quorum actions/votes, and dispute center.
 *
 * Mounted at /api/homes alongside existing home routes.
 */

const express = require('express');
const router = express.Router();
const Joi = require('joi');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const { checkHomePermission, writeAuditLog, applyOccupancyTemplate, mapLegacyRole } = require('../utils/homePermissions');
const policy = require('../utils/homeSecurityPolicy');
const propertyDataService = require('../services/propertyDataService');
const homeClaimRoutingService = require('../services/homeClaimRoutingService');
const adminAlerts = require('../services/adminAlerts');
const homeClaimReviewService = require('../services/homeClaimReviewService');
const homeClaimIdentityService = require('../services/homeClaimIdentityService');
const { getRequestSessionScope, requireExpectedSessionScope } = require('../utils/requestSessionScope');
const homeClaimComparisonService = require('../services/homeClaimComparisonService');
const homeClaimCompatService = require('../services/homeClaimCompatService');
const homeClaimMergeService = require('../services/homeClaimMergeService');
const householdClaimConfig = require('../config/householdClaims');
const { listOwnClaims, listRefusedClaims } = require('../services/homeOwnershipClaimListService');
const { homeTimeZone, FALLBACK_TIME_ZONE } = require('../services/mailDelivery');
const { ownershipClaimLimiter, identityCheckLimiter, postcardLimiter, homePostcardRequestLimiter, verificationAttemptLimiter } = require('../middleware/rateLimiter');
const logger = require('../utils/logger');
const homePostcardService = require('../services/homePostcardService');
const homeInstantClaimService = require('../services/homeInstantClaimService');
const { loadChatPeople, chatPersonRow, nameFor } = require('../services/chatPeople');
const { userFacing, isUserFacing } = require('../utils/userFacingError');
const { resolveHomeRole, notEndedYet } = require('../utils/homeAccessPolicy');

/** A read or write an ownership decision depends on failed: the request is refused (503), never answered as done. */
function ownershipUnavailable(message, code = 'HOME_OWNERSHIP_UNAVAILABLE') {
  return userFacing(Object.assign(new Error(message), { code, status: 503, statusCode: 503 }));
}

/** Answer a refusal from homePermissions, homeSecurityPolicy or the helpers below with its own copy. */
function sendUnavailable(res, err) {
  if (Number(err?.status) !== 503 || !isUserFacing(err)) return false;
  res.status(503).json({ error: err.message, code: err.code });
  return true;
}

// ============================================================
// VALIDATION SCHEMAS
// ============================================================

const submitClaimSchema = Joi.object({
  claim_type: Joi.string().valid('owner', 'admin', 'resident').default('owner'),
  method: Joi.string().valid('invite', 'vouch', 'doc_upload', 'escrow_agent', 'landlord_portal', 'property_data_match').required(),
});

const reviewClaimSchema = Joi.object({
  review_token: Joi.string().pattern(/^[a-f0-9]{64}$/).allow(null),
  action: Joi.string().valid('approve', 'reject', 'flag').required(),
  note: Joi.string().max(1000).allow('', null),
});

const uploadEvidenceSchema = Joi.object({
  evidence_type: Joi.string().valid(
    'deed', 'closing_disclosure', 'tax_bill', 'utility_bill',
    'lease', 'idv', 'escrow_attestation', 'title_match',
  ).required(),
  provider: Joi.string().valid('manual', 'stripe_identity', 'attom', 'corelogic', 'other').default('manual'),
  storage_ref: Joi.string().max(500).allow(null),
  metadata: Joi.object().default({}),
});

const resolveRelationshipSchema = Joi.object({
  action: Joi.string().valid('invite_to_household', 'decline_relationship', 'flag_unknown_person').required(),
  note: Joi.string().max(1000).allow('', null),
  request_id: Joi.string().uuid().when('action', { is: 'invite_to_household', then: Joi.forbidden() }),
  review_token: Joi.string().pattern(/^[a-f0-9]{64}$/).when('action', { is: 'invite_to_household', then: Joi.forbidden() }),
}).and('request_id', 'review_token');

const acceptMergeSchema = Joi.object({
  invitation_id: Joi.string().uuid().allow(null),
});

const challengeClaimSchema = Joi.object({
  note: Joi.string().max(1000).allow('', null),
});

// The open claim states the claim policies use (homeSecurityPolicy canSubmitOwnerClaim). Migration 20261001137000
// backs "one open claim per Home, claimant, claim type and method" with a unique index over these states (not merged,
// no terminal reason), so a simultaneous repeat fails with 23505 and the route answers with the claim that got in.
const OPEN_CLAIM_STATES = ['draft', 'submitted', 'needs_more_info', 'pending_review', 'pending_challenge_window'];

/** The claimant's open claim of this type and method on the Home (the row the unique index guards), or null. */
async function findOpenClaim({ homeId, claimantId, claimType, method }) {
  const { data, error } = await supabaseAdmin
    .from('HomeOwnershipClaim')
    .select('id')
    .eq('home_id', homeId)
    .eq('claimant_user_id', claimantId)
    .eq('claim_type', claimType)
    .eq('method', method)
    .in('state', OPEN_CLAIM_STATES)
    .is('merged_into_claim_id', null)
    .eq('terminal_reason', 'none')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

const inviteOwnerSchema = Joi.object({
  email: Joi.string().email().allow(null),
  phone: Joi.string().max(20).allow(null),
  user_id: Joi.string().uuid().allow(null),
  fast_track: Joi.boolean().default(false),
});

const transferOwnerSchema = Joi.object({
  buyer_email: Joi.string().email().allow(null),
  buyer_phone: Joi.string().max(20).allow(null),
  buyer_user_id: Joi.string().uuid().allow(null),
  effective_date: Joi.date().iso().allow(null),
});

const updateSecuritySchema = Joi.object({
  owner_claim_policy: Joi.string().valid('open', 'review_required'),
  member_attach_policy: Joi.string().valid('open_invite', 'admin_approval', 'verified_only'),
  privacy_mask_level: Joi.string().valid('normal', 'high', 'invite_only_discovery'),
  tenure_mode: Joi.string().valid('unknown', 'owner_occupied', 'rental', 'managed_property'),
});

const voteSchema = Joi.object({
  vote: Joi.string().valid('approve', 'reject').required(),
  reason: Joi.string().max(500).allow('', null),
});

// The Home column each policy change sets when its owner vote passes.
const HOME_POLICY_COLUMNS = {
  CHANGE_OWNER_CLAIM_POLICY: 'owner_claim_policy',
  CHANGE_MEMBER_ATTACH_POLICY: 'member_attach_policy',
  CHANGE_PRIVACY_MASK: 'privacy_mask_level',
  CHANGE_TENURE_MODE: 'tenure_mode',
};

// What POST /:id/quorum-actions may propose, and the fields each change needs. Removing an owner and transferring
// the home have their own requests (DELETE /:id/owners/:ownerId, POST /:id/owners/transfer), which check the owner
// and the buyer first; mail routing and service providers have nothing that applies them.
const QUORUM_PROPOSAL_FIELDS = {
  ...Object.fromEntries(Object.entries(HOME_POLICY_COLUMNS).map(([actionType, column]) => [
    actionType, Joi.object({ new_value: updateSecuritySchema.extract(column).required() }),
  ])),
  CHANGE_PRIMARY_OWNER: Joi.object({ new_primary_subject_id: Joi.string().uuid().required() }),
  FREEZE_HOME: Joi.object({}),
};

// Who owns the home, who may claim it, whether its owner lives there or rents it out, and freezing it are for its owners
// alone. Whoever proposes also approves, so an admin's proposal would count as an owner's vote.
const OWNERS_ONLY_CHANGES = ['CHANGE_OWNER_CLAIM_POLICY', 'CHANGE_TENURE_MODE', 'CHANGE_PRIMARY_OWNER', 'FREEZE_HOME'];
const OWNERS_ONLY_REFUSAL = { error: 'Only an owner can change this about the home.', code: 'OWNERSHIP_MANAGE_REQUIRED' };

const proposeQuorumSchema = Joi.object({
  action_type: Joi.string().valid(...Object.keys(QUORUM_PROPOSAL_FIELDS)).required(),
  metadata: Joi.object().unknown(true).default({}),
});

async function recalculateHouseholdResolutionState(homeId) {
  return homeClaimCompatService.recalculateHouseholdResolutionState(homeId);
}

/** Product: ownership dispute escalation disabled — keep stub so call sites remain valid. */
async function markHomeSecurityDisputed(_homeId) {
  return;
}

/**
 * Tell the people who can open this Home's ownership claims (GET /:id/ownership-claims) about one: its verified owners
 * and a legacy owner pointer, each with ownership.manage now, never `exceptIds`. Runs after the change committed and
 * never rejects; an unreadable owner or access check leaves that person out.
 */
async function notifyHomeOwners(homeId, exceptIds, send) {
  try {
    const [owners, home] = await Promise.all([
      supabaseAdmin.from('HomeOwner').select('subject_id').eq('home_id', homeId)
        .eq('subject_type', 'user').eq('owner_status', 'verified'),
      supabaseAdmin.from('Home').select('owner_id, name, address').eq('id', homeId).maybeSingle(),
    ]);
    const candidates = new Set([...(owners.error ? [] : owners.data || []).map(row => row.subject_id),
      home.error ? null : home.data?.owner_id].filter(id => id && !exceptIds.includes(id)));
    const homeName = home.data?.name || home.data?.address || null;
    for (const userId of candidates) {
      let access;
      try { access = await checkHomePermission(homeId, userId, 'ownership.manage'); } catch { continue; }
      if (access.hasAccess) await send(userId, homeName);
    }
  } catch (err) {
    logger.warn('Owner notice failed after commit', { homeId, error: err.message });
  }
}

async function getVerifiedHouseholdAuthority(homeId, userId) {
  const [ownerResult, occupancyResult, homeResult] = await Promise.all([
    supabaseAdmin
      .from('HomeOwner')
      .select('id, subject_id')
      .eq('home_id', homeId)
      .eq('subject_id', userId)
      .eq('owner_status', 'verified')
      .maybeSingle(),
    supabaseAdmin
      .from('HomeOccupancy')
      .select('id, role, role_base, verification_status, is_active')
      .eq('home_id', homeId)
      .eq('user_id', userId)
      .eq('is_active', true)
      .maybeSingle(),
    supabaseAdmin
      .from('Home')
      .select('id, owner_id')
      .eq('id', homeId)
      .maybeSingle(),
  ]);

  if (ownerResult.error) throw ownerResult.error;
  if (occupancyResult.error) throw occupancyResult.error;
  if (homeResult.error) throw homeResult.error;

  if (ownerResult.data) {
    return { authorityType: 'owner', roleBase: 'owner' };
  }

  if (homeResult.data?.owner_id === userId) {
    return { authorityType: 'legacy_owner', roleBase: 'owner' };
  }

  const occupancy = occupancyResult.data;
  const roleBase = occupancy ? (occupancy.role_base || mapLegacyRole(occupancy.role || 'member')) : null;
  if (
    occupancy
    && occupancy.verification_status === 'verified'
    && ['owner', 'admin', 'manager'].includes(roleBase)
  ) {
    return { authorityType: 'occupancy', roleBase };
  }

  return null;
}

// ============================================================
// OWNERSHIP CLAIMS
// ============================================================

/**
 * GET /my-ownership-claims
 * Returns the current user's ownership claims (always generic status for opaque handshake).
 */
router.get('/my-ownership-claims', verifyToken, async (req, res) => {
  try {
    if (!requireExpectedSessionScope(req, res)) return;
    // Refused claims come beside the open ones: apps that don't know them go on showing the open ones only.
    const [maskedClaims, refused] = await Promise.all([listOwnClaims(req.user.id), listRefusedClaims(req.user.id)
      .catch((err) => { logger.warn('Failed to fetch refused claims', { errorCode: err.code }); return []; })]);
    // VERIFY2: where each owner claim's check stands, only with home_verify_v2 on for them.
    const owners = await require('../services/ownerCheck').forClaims({ user: req.user, claimIds: maskedClaims.map((claim) => claim.id) });
    res.set('Cache-Control', 'private, no-store');
    res.json({ claims: owners.size ? maskedClaims.map((claim) => (owners.has(claim.id) ? { ...claim, owner: owners.get(claim.id) } : claim)) : maskedClaims,
      refused, upload_session: getRequestSessionScope(req) });
  } catch (err) {
    logger.error('Failed to fetch ownership claims', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch claims' });
  }
});

/**
 * POST /:id/ownership-claims
 * Submit an ownership claim (opaque handshake response).
 */
router.post('/:id/ownership-claims', verifyToken, ownershipClaimLimiter, validate(submitClaimSchema), async (req, res) => {
  try {
    if (!requireExpectedSessionScope(req, res)) return;
    const homeId = req.params.id;
    const userId = req.user.id;
    const { claim_type, method } = req.body;
    // The instant door (Wedge Phase 2, D3): a residency claim is reviewed
    // by a person and never contests ownership, so it skips the owner-only
    // policy (rental firewall, challenge routing, owner quotas).
    const isResidencyClaim = claim_type === 'resident';

    // Expire claim window if past deadline
    await checkAndExpireClaimWindow(homeId);

    const eligibility = isResidencyClaim
      ? await policy.canSubmitResidencyClaim(homeId, userId)
      : await policy.canSubmitOwnerClaim(homeId, userId);
    homeClaimCompatService.logClaimSubmissionDecision({
      source: 'ownership_route',
      homeId,
      userId,
      claimType: claim_type,
      method,
      allowed: eligibility.allowed,
      blockCode: eligibility.blockCode,
      routingClassification: eligibility.routingClassification,
      reasonCount: eligibility.errors?.length || 0,
    });
    if (!eligibility.allowed) {
      // Their own refusal is no secret from them: until when another document waits, instead of an answer without a claim,
      // which the apps read as somebody else's claim being in the way.
      if (eligibility.claimAgainAt) {
        const zone = (await homeTimeZone(homeId)) || FALLBACK_TIME_ZONE;
        const day = DateTime.fromISO(eligibility.claimAgainAt, { zone }).toFormat('LLLL d');
        return res.status(422).json({ code: 'CLAIM_TOO_SOON', can_claim_again_at: eligibility.claimAgainAt,
          error: `Your last document for this home wasn't approved. You can send another one from ${day}.` });
      }
      if (isResidencyClaim) {
        // Opaque, like the owner path — but hand back the active claim so
        // evidence can still attach to it.
        return res.status(200).json({
          message: "We're verifying your residency at this address. You'll be notified when complete.",
          claim: { id: eligibility.existingClaimId || null, status: 'under_review' },
        });
      }
      if (eligibility.blockCode === 'EXISTING_IN_FLIGHT_CLAIM') {
        return res.status(409).json({
          error:
            'Ownership verification is already in progress for this home. If you belong here, request to join the household from Discover, or use the dispute flow if you believe this is incorrect.',
          code: 'EXISTING_IN_FLIGHT_CLAIM',
        });
      }

      // If user already has an active ownership claim, return its id so frontend
      // can still upload evidence documents to the existing claim. Never their
      // residency claim's: a deed sent there would not confirm an owner.
      let existingClaimId = null;
      const { data: existingClaim } = await supabaseAdmin
        .from('HomeOwnershipClaim')
        .select('id')
        .eq('home_id', homeId)
        .eq('claimant_user_id', userId)
        .neq('claim_type', 'resident')
        .in('state', ['draft', 'submitted', 'pending_review', 'pending_challenge_window', 'needs_more_info'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existingClaim) {
        existingClaimId = existingClaim.id;
      }

      // Always return generic message (opaque handshake)
      return res.status(200).json({
        message: "We're verifying ownership for this address. You'll be notified when complete.",
        claim: { id: existingClaimId, status: 'under_review' },
      });
    }

    const { data: home, error: homeError } = await supabaseAdmin
      .from('Home')
      .select('id, address, city, state, zipcode, security_state, tenure_mode, owner_claim_policy, claim_window_ends_at')
      .eq('id', homeId)
      .maybeSingle();

    if (homeError) return res.status(503).json({ error: 'Couldn\'t check this home. Nothing was submitted. Please try again.' });
    if (!home) return res.status(404).json({ error: 'Home not found' });

    const rentalCheck = isResidencyClaim ? { blocked: false } : policy.evaluateRentalFirewall(home, method);
    if (rentalCheck.blocked) {
      return res.status(200).json({
        message: "We're verifying ownership for this address. You'll be notified when complete.",
        claim: { status: 'under_review' },
      });
    }

    const riskScore = await policy.getClaimRiskScore({ method }, userId);

    let initialState = 'submitted';
    if (!isResidencyClaim && home.owner_claim_policy === 'review_required' && !policy.isClaimWindowActive(home)) {
      initialState = 'pending_review';
    }

    if (riskScore > 60) {
      initialState = 'pending_review';
    }

    // A landlord's document for a home their renter added: Pantopus reviews it (policy.evaluateRentalFirewall).
    if (!isResidencyClaim && method === 'doc_upload' && ['rental', 'managed_property'].includes(home.tenure_mode)) {
      initialState = 'pending_review';
    }

    const { data: claim, error } = await supabaseAdmin
      .from('HomeOwnershipClaim')
      .insert({
        home_id: homeId,
        claimant_user_id: userId,
        claim_type,
        state: initialState,
        method,
        risk_score: riskScore,
        ...(await homeClaimCompatService.buildInitialClaimCompatibilityFields({
          homeId,
          userId,
          claimType: claim_type,
          method,
          legacyState: initialState,
          routingClassification: eligibility.routingClassification,
        })),
      })
      .select()
      .single();

    if (error) {
      // 23505: a simultaneous repeat of this claim got in first (the open-claim index, migration 20261001137000).
      // Answer as for a sequential repeat: the opaque message with the claim that exists.
      if (error.code === '23505') {
        const winner = await findOpenClaim({ homeId, claimantId: userId, claimType: claim_type, method });
        return res.status(200).json({
          message: isResidencyClaim
            ? "We're verifying your residency at this address. You'll be notified when complete."
            : "We're verifying ownership for this address. You'll be notified when complete.",
          claim: { id: winner?.id || null, status: 'under_review' },
        });
      }
      throw error;
    }

    await writeAuditLog(homeId, userId, 'OWNERSHIP_CLAIM_SUBMITTED', 'HomeOwnershipClaim', claim.id, {
      method, claim_type, risk_score: riskScore, initial_state: initialState,
    });

    let responseClaimPhase = claim.claim_phase_v2;
    const responseRoutingClassification = claim.routing_classification;
    let householdResolutionState = await recalculateHouseholdResolutionState(homeId);

    if (isResidencyClaim) {
      // The Waiting Room tells the truth: an unverified occupancy becomes
      // "document under review" (the enum value existed, nothing wrote it).
      // Provisional / postcard states keep what they have.
      try {
        await supabaseAdmin
          .from('HomeOccupancy')
          .update({ verification_status: 'pending_doc' })
          .eq('home_id', homeId)
          .eq('user_id', userId)
          .eq('is_active', true)
          .eq('verification_status', 'unverified');
      } catch (occErr) {
        logger.warn('Residency claim: could not mark occupancy pending_doc (non-fatal)', { homeId, userId, error: occErr.message });
      }
      // "Usually within hours" is only true if a person hears about it.
      adminAlerts.notifyClaimToReview({ claim, home, claimantUserId: userId }).catch(() => {});
      // The address watch can flag the request for the admin address review queue; it never changes the claim.
      await policy.watchResidencyRequest({ homeId, userId, source: 'residency_document' });

      return res.status(201).json({
        message: "We're verifying your residency at this address. A person reviews documents, usually within hours.",
        claim: {
          id: claim.id,
          status: 'under_review',
          claim_phase_v2: responseClaimPhase,
          routing_classification: responseRoutingClassification,
        },
        home_resolution: householdResolutionState,
        next_step: 'upload_evidence',
      });
    }

    // Tell the current owners. Not awaited, so the claimant's opaque answer takes the same time whether or not
    // the home has owners to tell.
    notifyHomeOwners(claim.home_id, [userId], (ownerUserId, homeName) => require('../services/notificationService')
      .notifyNewOwnershipClaim({ ownerUserId, homeName, homeId: claim.home_id, claimId: claim.id })).catch(() => {});
    // Tell admins immediately on submission (same opaque, fire-and-forget boundary).
    adminAlerts.notifyClaimToReview({ claim, home, claimantUserId: userId }).catch(() => {});

    // ── BUG 5A: Property data match — auto-verify against public records ──
    if (method === 'property_data_match' && propertyDataService.isAvailable()) {
      try {
        const { data: user } = await supabaseAdmin
          .from('User')
          .select('name, first_name, last_name')
          .eq('id', userId)
          .single();

        const userName = user?.name || `${user?.first_name || ''} ${user?.last_name || ''}`.trim();

        const result = await propertyDataService.verifyPropertyOwnership({
          address: home.address || '',
          city: home.city || '',
          state: home.state || '',
          zip: home.zipcode || '',
          userName,
        });

        await homeClaimReviewService.recordProvider({ homeId, claimId: claim.id, actorId: userId, result });

        logger.info('Property data match completed', {
          homeId, claimId: claim.id, matched: result.matched,
          confidence: result.confidence, provider: result.provider,
        });
      } catch (pdErr) {
        if (pdErr.code?.startsWith('CLAIM_') || pdErr.code === 'HOME_NOT_FOUND') return homeClaimReviewService.sendError(res, pdErr);
        logger.warn('Property data match failed (non-fatal)', { error: pdErr.message, homeId, claimId: claim.id });
      }
    }

    // Always return the same opaque response
    res.status(201).json({
      message: "We're verifying ownership for this address. You'll be notified when complete.",
      claim: {
        id: claim.id,
        status: 'under_review',
        claim_phase_v2: responseClaimPhase,
        routing_classification: responseRoutingClassification,
      },
      home_resolution: householdResolutionState,
      next_step: 'upload_evidence',
    });
  } catch (err) {
    if (sendUnavailable(res, err)) return;
    logger.error('Failed to submit ownership claim', { error: err.message });
    res.status(500).json({ error: 'Failed to submit claim' });
  }
});

/**
 * GET /:id/ownership-claims
 * List claims for a home (owner-only, shows details).
 */
router.get('/:id/ownership-claims', verifyToken, async (req, res) => {
  try {
    const homeId = req.params.id;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'ownership.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const { data: claims, error } = await supabaseAdmin
      .from('HomeOwnershipClaim')
      .select(`
        *,
        claimant:claimant_user_id (id, username, name, profile_picture_url, created_at),
        evidence:HomeVerificationEvidence (id, evidence_type, provider, status, created_at)
      `)
      .eq('home_id', homeId)
      .order('created_at', { ascending: false });

    if (error) throw error;

    // Mask claimant details by default
    const maskedClaims = (claims || []).filter(c => homeClaimRoutingService.isOpenForReview(c)).map(c => ({
      // The owner check (VERIFY2) would say who the county lists and that someone objected: never in a household's list.
      ...Object.fromEntries(Object.entries(c).filter(([key]) => !key.startsWith('owner_check_'))),
      // Pantopus reviews a claim against the household; who made it, the documents and what Pantopus asked stay private.
      ...(homeClaimRoutingService.isAgainstHousehold(c) ? { claimant_user_id: null, evidence: [], review_note: null } : {}),
      claimant: {
        masked: true,
        account_age_days: c.claimant?.created_at
          ? Math.floor((Date.now() - new Date(c.claimant.created_at).getTime()) / (1000 * 60 * 60 * 24))
          : null,
        method: c.method,
        risk_score: c.risk_score,
      },
    }));

    res.set('Cache-Control', 'private, no-store');
    res.json({ claims: maskedClaims });
  } catch (err) {
    if (sendUnavailable(res, err)) return;
    logger.error('Failed to fetch ownership claims', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch claims' });
  }
});

/**
 * GET /:id/ownership-claims/compare
 * Returns comparison payload for contested/disputed ownership review.
 */
router.get('/:id/ownership-claims/compare', verifyToken, async (req, res) => {
  try {
    if (!householdClaimConfig.flags.adminCompare) {
      return res.status(404).json({ error: 'Claim comparison not enabled' });
    }

    const homeId = req.params.id;
    const userId = req.user.id;

    const isAdmin = req.user.role === 'admin';
    if (!isAdmin) {
      const access = await checkHomePermission(homeId, userId, 'ownership.manage');
      if (!access.hasAccess) {
        return res.status(403).json({ error: 'Not authorized' });
      }
    }

    const comparison = await homeClaimComparisonService.buildHomeClaimComparison(homeId, { forAdmin: isAdmin });
    if (!comparison) {
      return res.status(404).json({ error: 'Home not found' });
    }

    res.set('Cache-Control', 'private, no-store');
    res.json(comparison);
  } catch (err) {
    if (sendUnavailable(res, err)) return;
    logger.error('Failed to fetch ownership claim comparison', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch claim comparison' });
  }
});

/**
 * GET /:id/ownership-claims/:claimId
 * Get claim details (owner-only).
 */
router.get('/:id/ownership-claims/:claimId', verifyToken, async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const result = await homeClaimReviewService.read({ homeId: req.params.id, claimId: req.params.claimId, actorId: req.user.id });
    // Pantopus reviews a claim against the household, so who made it and what approval needs, the name on their ID
    // included, stay with Pantopus.
    const against = homeClaimRoutingService.isAgainstHousehold(result.claim);
    const approval = against ? null : await homeClaimIdentityService.reviewerApprovalOrNull(result.claimId);
    res.json({ claim: { ...result.claim, ...(against ? { claimant_user_id: null } : {}), evidence: homeClaimIdentityService.withoutIdentityEvidence(result.claim.evidence) }, approval });
  } catch (error) { homeClaimReviewService.sendError(res, error); }
});

const identityCheckSchema = Joi.object({
  platform: Joi.string().valid('web', 'ios', 'android').default('web'),
});

// Where Stripe sends the claimant after the check: back to My Homes on the web; a page that says
// to return to the app in the browser the app opened.
function identityReturnUrl(platform, claimId) {
  const base = String(process.env.APP_URL || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) return null;
  return platform === 'web'
    ? `${base}/app/homes?identity_check=${encodeURIComponent(claimId)}`
    : `${base}/identity-check/done`;
}

/**
 * POST /:id/ownership-claims/:claimId/identity-check
 * The claimant starts or continues the Stripe Identity check approval needs.
 */
router.post('/:id/ownership-claims/:claimId/identity-check', verifyToken, identityCheckLimiter, validate(identityCheckSchema), async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const started = await homeClaimIdentityService.start({ homeId: req.params.id, claimId: req.params.claimId,
      userId: req.user.id, returnUrl: identityReturnUrl(req.body.platform, req.params.claimId) });
    res.json(started);
  } catch (error) { homeClaimIdentityService.sendError(res, error); }
});

/**
 * GET /:id/ownership-claims/:claimId/identity-check
 * The claimant's approval checklist, after re-reading an open check from Stripe.
 */
router.get('/:id/ownership-claims/:claimId/identity-check', verifyToken, identityCheckLimiter, async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const approval = await homeClaimIdentityService.refresh({ homeId: req.params.id, claimId: req.params.claimId, userId: req.user.id });
    // VERIFY2: where an owner's check stands, only with home_verify_v2 on for them.
    const owner = await require('../services/ownerCheck').afterIdentity({ claimId: req.params.claimId, user: req.user });
    res.json(owner ? { approval, owner } : { approval });
  } catch (error) { homeClaimIdentityService.sendError(res, error); }
});

/** Withdraw an exact own in-progress claim, retaining its evidence and audit history. */
router.delete('/:id/ownership-claims/:claimId', verifyToken, async (req, res) => {
  try {
    const result = await homeClaimReviewService.mutate({ homeId: req.params.id, claimId: req.params.claimId,
      actorId: req.user.id, action: 'withdraw' });
    res.json(result);
  } catch (error) { homeClaimReviewService.sendError(res, error); }
});

router.post('/:id/ownership-claims/:claimId/review', verifyToken, validate(reviewClaimSchema), async (req, res) => {
  try {
    const result = await homeClaimReviewService.mutate({ homeId: req.params.id, claimId: req.params.claimId,
      actorId: req.user.id, action: req.body.action, reviewToken: req.body.review_token, note: req.body.note });
    res.json({ ...result, message: 'Claim review saved.' });
  } catch (error) { homeClaimReviewService.sendError(res, error); }
});

// A caller's metadata is not evidence provenance. Check the current exact claim
// then return a recoverable private-upload requirement without persisting refs.
router.post('/:id/ownership-claims/:claimId/evidence', verifyToken, validate(uploadEvidenceSchema), async (req, res) => {
  try {
    await homeClaimReviewService.mutate({ homeId: req.params.id, claimId: req.params.claimId,
      actorId: req.user.id, action: 'authorize_evidence' });
    throw new Error('Unexpected evidence authorization receipt');
  } catch (error) { homeClaimReviewService.sendError(res, error); }
});

/** Current ordinary relationship review, bound to the opening authenticated session. */
router.get('/:id/ownership-claims/:claimId/relationship-decision', verifyToken, async (req, res) => {
  try {
    if (!householdClaimConfig.flags.inviteMerge) return res.status(404).json({ error: 'Relationship resolution not enabled' });
    if (!requireExpectedSessionScope(req, res)) return;
    const session = getRequestSessionScope(req);
    const result = await homeClaimReviewService.read({ homeId: req.params.id, claimId: req.params.claimId, actorId: req.user.id });
    if (['frozen', 'frozen_silent', 'disputed'].includes(result.home?.security_state)) {
      return res.status(403).json({ code: 'CLAIM_REVIEW_DENIED', error: 'Current Home access does not allow relationship review.' });
    }
    res.set('Cache-Control', 'private, no-store');
    return res.json({ claim: result.claim, relationship_session: { ...session, home_id: req.params.id } });
  } catch (error) { homeClaimReviewService.sendError(res, error); }
});

/**
 * POST /:id/ownership-claims/:claimId/resolve-relationship
 * Verified household authority resolves another claimant by invite, decline, or dispute flag.
 */
router.post('/:id/ownership-claims/:claimId/resolve-relationship', verifyToken, validate(resolveRelationshipSchema), async (req, res) => {
  try {
    if (!householdClaimConfig.flags.inviteMerge) {
      return res.status(404).json({ error: 'Relationship resolution not enabled' });
    }

    if (!requireExpectedSessionScope(req, res)) return;
    res.set('Cache-Control', 'private, no-store');
    const { id: homeId, claimId } = req.params;
    const userId = req.user.id;
    const { action, note } = req.body;

    if (action === 'invite_to_household') {
      const result = await homeClaimMergeService.issueClaimInvitation({ homeId, claimId, userId, note });
      const invitation = result.invitation;
      return res.json({
        message: invitation.proposed_role_base === 'owner'
          ? 'Co-owner invitation issued for the claimant' : 'Household invitation issued for the claimant',
        action, claim: { id: claimId, routing_classification: 'merge_candidate' },
        invitation: { id: invitation.id, status: invitation.status, expires_at: invitation.expires_at,
          proposed_role: invitation.proposed_role, proposed_role_base: invitation.proposed_role_base },
      });
    }

    const result = await require('../services/homeClaimRelationshipService').decide({
      homeId, claimId, actorId: userId, action, note,
      requestId: req.body.request_id, reviewToken: req.body.review_token,
    });
    // A flag that turned the claim into a dispute tells the other owners; the flagging owner already knows.
    if (!result.replayed && result.receipt.result.qualifies_for_dispute === true) {
      notifyHomeOwners(result.homeId, [userId, result.claimantId], (ownerUserId, homeName) => require('../services/notificationService')
        .notifyOwnershipDispute({ userId: ownerUserId, homeName, homeId: result.homeId, claimId: result.claimId })).catch(() => {});
    }
    const message = result.replayed
      ? 'Original relationship decision confirmed; current claim refreshed'
      : action === 'decline_relationship'
        ? 'Claim will continue through independent verification'
        : result.receipt.result.qualifies_for_dispute ? 'Claim flagged for dispute review' : 'Claim flagged for admin review';
    return res.json({ ...result, message });
  } catch (err) {
    if (req.body.action === 'invite_to_household') {
      if (err.statusCode || err.status) return res.status(err.statusCode || err.status).json({ error: err.message, code: err.code });
      logger.error('Failed to resolve claimant invitation', { errorCode: err.code });
      return res.status(500).json({ error: 'Failed to resolve claimant relationship' });
    }
    return require('../services/homeClaimRelationshipService').sendError(res, err);
  }
});

/**
 * POST /:id/ownership-claims/:claimId/accept-merge
 * Claimant accepts an invite-based merge into the verified household.
 */
router.post('/:id/ownership-claims/:claimId/accept-merge', verifyToken, validate(acceptMergeSchema), async (req, res) => {
  try {
    if (!householdClaimConfig.flags.inviteMerge) {
      return res.status(404).json({ error: 'Claim merge not enabled' });
    }

    const { id: homeId, claimId } = req.params;
    const userId = req.user.id;
    const { invitation_id: invitationId } = req.body;

    const mergeResult = await homeClaimMergeService.acceptClaimMerge({
      homeId, claimId, userId, invitationId: invitationId || null,
    });

    res.json({
      message: mergeResult.acceptedAsOwner
        ? 'Ownership invitation accepted'
        : 'Claim merged into the verified household',
      claim: {
        id: claimId,
        state: 'approved',
        claim_phase_v2: mergeResult.claimPhaseV2,
        terminal_reason: mergeResult.terminalReason,
        merged_into_claim_id: mergeResult.mergedIntoClaimId,
      },
      home_resolution_state: mergeResult.homeResolutionState,
      occupancy: mergeResult.occupancy,
      accepted_role_base: mergeResult.acceptedRoleBase,
      accepted_as_owner: mergeResult.acceptedAsOwner,
    });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({
        error: err.message,
        ...(err.code ? { code: err.code } : {}),
      });
    }

    logger.error('Failed to accept household merge', { error: err.message });
    res.status(500).json({ error: 'Failed to accept household merge' });
  }
});

/**
 * POST /:id/ownership-claims/:claimId/challenge
 * Claimant explicitly challenges a verified household with strong ownership proof.
 */
router.post('/:id/ownership-claims/:claimId/challenge', verifyToken, ownershipClaimLimiter, validate(challengeClaimSchema), async (req, res) => {
  try {
    if (!householdClaimConfig.flags.challengeFlow) {
      return res.status(404).json({ error: 'Claim challenge flow not enabled' });
    }

    const { id: homeId, claimId } = req.params;
    const userId = req.user.id;
    const { note } = req.body;

    const { data: claim, error: claimError } = await supabaseAdmin
      .from('HomeOwnershipClaim')
      .select('id, home_id, claimant_user_id, claim_type, state, claim_phase_v2, terminal_reason, challenge_state, routing_classification, identity_status, merged_into_claim_id')
      .eq('id', claimId)
      .eq('home_id', homeId)
      .maybeSingle();

    if (claimError) throw claimError;
    if (!claim) {
      return res.status(404).json({ error: 'Claim not found' });
    }

    if (claim.claimant_user_id !== userId) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    if (!homeClaimRoutingService.isClaimActiveRecord(claim)) {
      return res.status(400).json({ error: 'Only active claims can enter the challenge flow' });
    }

    if (!['owner', 'admin'].includes(claim.claim_type)) {
      return res.status(400).json({ error: 'Only ownership claims can challenge a verified household' });
    }

    const { count: verifiedOwnerCount, error: verifiedOwnerError } = await supabaseAdmin
      .from('HomeOwner')
      .select('id', { count: 'exact', head: true })
      .eq('home_id', homeId)
      .eq('owner_status', 'verified');

    if (verifiedOwnerError) throw verifiedOwnerError;
    if (!verifiedOwnerCount) {
      return res.status(400).json({ error: 'This home does not currently have a verified household to challenge' });
    }

    // Proof still waiting for review counts toward a challenge only when its document was uploaded to the claim.
    const challengeStrength = await homeClaimRoutingService.deriveClaimStrength(claimId, { includeUnverified: true, uploadedOnly: true });
    if (!homeClaimRoutingService.isChallengeStrengthEligible(challengeStrength)) {
      return res.status(409).json({
        error: 'A stronger ownership document is required before this claim can challenge the household',
        code: 'INSUFFICIENT_CHALLENGE_EVIDENCE',
      });
    }

    const alreadyChallenged = claim.challenge_state === 'challenged' || claim.claim_phase_v2 === 'challenged';

    const { error: challengeUpdateError } = await supabaseAdmin
      .from('HomeOwnershipClaim')
      .update({
        routing_classification: 'challenge_claim',
        claim_phase_v2: 'challenged',
        challenge_state: 'challenged',
        claim_strength: challengeStrength,
        updated_at: new Date().toISOString(),
      })
      .eq('id', claimId);

    if (challengeUpdateError) throw challengeUpdateError;

    const homeResolutionState = await recalculateHouseholdResolutionState(homeId);

    await writeAuditLog(homeId, userId, 'OWNERSHIP_CLAIM_CHALLENGED', 'HomeOwnershipClaim', claimId, {
      note: note || null,
      claim_strength: challengeStrength,
    });

    notifyHomeOwners(claim.home_id, [userId], (ownerUserId, homeName) => require('../services/notificationService')
      .notifyOwnershipDispute({ userId: ownerUserId, homeName, homeId: claim.home_id, claimId: claim.id })).catch(() => {});
    if (!alreadyChallenged) {
      adminAlerts.notifyClaimChallenged({ claim, claimantUserId: userId, claimStrength: challengeStrength }).catch(() => {});
    }

    res.json({
      message: 'Ownership challenge opened',
      claim: {
        id: claimId,
        routing_classification: 'challenge_claim',
        claim_phase_v2: 'challenged',
        challenge_state: 'challenged',
        claim_strength: challengeStrength,
      },
      home_resolution_state: homeResolutionState,
    });
  } catch (err) {
    logger.error('Failed to open claim challenge', { error: err.message });
    res.status(500).json({ error: 'Failed to open claim challenge' });
  }
});


// ============================================================
// OWNERS
// ============================================================

/**
 * GET /:id/owners
 * List verified owners with verification tiers.
 */
router.get('/:id/owners', verifyToken, async (req, res) => {
  try {
    const homeId = req.params.id;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'ownership.view');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const { data: owners, error } = await supabaseAdmin
      .from('HomeOwner')
      .select(`
        id, subject_type, subject_id, owner_status, is_primary_owner,
        added_via, verification_tier, created_at, updated_at
      `)
      .eq('home_id', homeId)
      .neq('owner_status', 'revoked')
      .order('is_primary_owner', { ascending: false });

    if (error) throw error;

    // Enrich with user info for user-type owners
    const userIds = (owners || [])
      .filter(o => o.subject_type === 'user')
      .map(o => o.subject_id);

    let userMap = {};
    if (userIds.length > 0) {
      const { data: users } = await supabaseAdmin
        .from('User')
        .select('id, username, name, profile_picture_url')
        .in('id', userIds);

      // Owners go by the Local Profile they show neighbors (services/chatPeople.js); a business by the business.
      const people = await loadChatPeople(userIds);
      userMap = (users || []).reduce((acc, u) => { acc[u.id] = chatPersonRow(u, people); return acc; }, {});
    }

    const enriched = (owners || []).map(o => ({
      ...o,
      user: o.subject_type === 'user' ? (userMap[o.subject_id] || null) : null,
    }));

    res.json({ owners: enriched });
  } catch (err) {
    if (sendUnavailable(res, err)) return;
    logger.error('Failed to fetch owners', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch owners' });
  }
});

/**
 * POST /:id/owners/invite
 * Invite a co-owner. Creates an ownership claim via invite method.
 */
router.post('/:id/owners/invite', verifyToken, validate(inviteOwnerSchema), async (req, res) => {
  try {
    const homeId = req.params.id;
    const userId = req.user.id;
    const { email, phone, user_id: inviteeUserId, fast_track } = req.body;

    const access = await checkHomePermission(homeId, userId, 'ownership.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    // Resolve invitee user
    let targetUserId = inviteeUserId;
    if (!targetUserId && email) {
      const { data: user, error: userError } = await supabaseAdmin
        .from('User')
        .select('id')
        .eq('email', email)
        .maybeSingle();
      if (userError) return res.status(503).json({ error: 'Couldn\'t check that account. Nothing was sent. Please try again.' });
      targetUserId = user?.id;
    }

    if (!targetUserId) {
      return res.status(400).json({ error: 'Could not find user. They may need to create an account first.' });
    }

    // Check if already an owner
    const { data: existingOwner, error: existingOwnerError } = await supabaseAdmin
      .from('HomeOwner')
      .select('id')
      .eq('home_id', homeId)
      .eq('subject_id', targetUserId)
      .neq('owner_status', 'revoked')
      .maybeSingle();

    if (existingOwnerError) return res.status(503).json({ error: 'Couldn\'t check this home\'s owners. Nothing was sent. Please try again.' });
    if (existingOwner) {
      return res.status(400).json({ error: 'This user is already an owner of this home' });
    }

    const method = fast_track ? 'vouch' : 'invite';

    // A repeat of this invitation (a re-sent request or a second tap) gets the claim it already opened, not a second
    // active claim for the same person.
    const openInvite = await findOpenClaim({ homeId, claimantId: targetUserId, claimType: 'owner', method });
    if (openInvite) {
      return res.status(200).json({
        message: 'Co-owner invitation sent. They will need to verify ownership.',
        claim_id: openInvite.id,
      });
    }

    const { data: claim, error } = await supabaseAdmin
      .from('HomeOwnershipClaim')
      .insert({
        home_id: homeId,
        claimant_user_id: targetUserId,
        claim_type: 'owner',
        state: fast_track ? 'pending_challenge_window' : 'submitted',
        method,
        risk_score: 0,
        ...(await homeClaimCompatService.buildInitialClaimCompatibilityFields({
          homeId,
          userId: targetUserId,
          claimType: 'owner',
          method,
          legacyState: fast_track ? 'pending_challenge_window' : 'submitted',
        })),
      })
      .select()
      .single();

    if (error) {
      // 23505: a simultaneous repeat of this invitation got in first (the open-claim index, migration
      // 20261001137000). Answer with its claim, as for a sequential repeat.
      if (error.code === '23505') {
        const winner = await findOpenClaim({ homeId, claimantId: targetUserId, claimType: 'owner', method });
        if (winner) {
          return res.status(200).json({
            message: 'Co-owner invitation sent. They will need to verify ownership.',
            claim_id: winner.id,
          });
        }
        return res.status(409).json({
          error: 'An ownership claim is already active for this home. Please wait for it to be resolved before inviting a co-owner.',
          code: 'DUPLICATE_CLAIM',
        });
      }
      throw error;
    }

    await writeAuditLog(homeId, userId, 'OWNER_INVITED', 'HomeOwnershipClaim', claim.id, {
      invitee: targetUserId, method, fast_track,
    });

    await recalculateHouseholdResolutionState(homeId);

    adminAlerts.notifyClaimToReview({ claim, claimantUserId: targetUserId }).catch(() => {});

    res.status(201).json({
      message: 'Co-owner invitation sent. They will need to verify ownership.',
      claim_id: claim.id,
    });
  } catch (err) {
    if (sendUnavailable(res, err)) return;
    logger.error('Failed to invite co-owner', { error: err.message });
    res.status(500).json({ error: 'Failed to invite co-owner' });
  }
});

/**
 * POST /:id/owners/transfer
 * Initiate ownership transfer (Tier 3 quorum required if multiple owners).
 */
router.post('/:id/owners/transfer', verifyToken, validate(transferOwnerSchema), async (req, res) => {
  try {
    const homeId = req.params.id;
    const userId = req.user.id;
    const { buyer_email, buyer_phone, buyer_user_id, effective_date } = req.body;

    const access = await checkHomePermission(homeId, userId, 'ownership.transfer');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const { data: home, error: homeError } = await supabaseAdmin
      .from('Home')
      .select('security_state')
      .eq('id', homeId)
      .maybeSingle();
    if (homeError) {
      return res.status(503).json({ error: 'Couldn\'t check this home. Nothing was changed. Please try again.' });
    }
    if (!home) return res.status(404).json({ error: 'Home not found' });

    if (policy.isActionBlockedByState(home.security_state, 'TRANSFER_OWNERSHIP')) {
      return res.status(403).json({ error: 'Transfers are restricted in the current home state' });
    }

    // Resolve the buyer before anything changes: an unknown or mistyped email
    // must not leave the home without an owner.
    let buyerUserId;
    try {
      buyerUserId = await resolveTransferBuyer({ buyer_user_id, buyer_email }, userId);
    } catch (err) {
      return res.status(err.status || 503).json({ error: err.message, code: err.code });
    }

    const quorum = await policy.calculateQuorumRequirement('TRANSFER_OWNERSHIP', homeId);

    if (quorum.needed) {
      // A repeat of this proposal (a re-sent request or a second tap) gets the open proposal it already made, so the
      // other owners aren't asked to resolve the same transfer twice. Migration 20261001137000 allows one open
      // ('proposed') proposal per Home, proposer and buyer, so a simultaneous repeat fails with 23505 below.
      const findOpenProposal = async () => {
        const { data, error: findError } = await supabaseAdmin
          .from('HomeQuorumAction')
          .select('id, required_approvals, expires_at')
          .eq('home_id', homeId)
          .eq('proposed_by', userId)
          .eq('action_type', 'TRANSFER_OWNERSHIP')
          .eq('state', 'proposed')
          .eq('metadata->>buyer_user_id', buyerUserId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (findError) throw findError;
        return data;
      };
      const proposalReply = (proposal) => res.status(200).json({
        message: 'Another owner has to agree first. The home stays as it is until then.',
        quorum_action_id: proposal.id,
        required_approvals: proposal.required_approvals,
      });
      const openProposal = await findOpenProposal();
      if (openProposal && (!openProposal.expires_at || new Date(openProposal.expires_at).getTime() > Date.now())) {
        return proposalReply(openProposal);
      }
      if (openProposal) {
        // Past its expiry but still 'proposed' (nothing closes proposals on a timer): close it, so the new
        // proposal can take the one open slot. Compare-and-set, so a concurrent close is harmless.
        const { error: expireError } = await supabaseAdmin
          .from('HomeQuorumAction')
          .update({ state: 'expired', updated_at: new Date().toISOString() })
          .eq('id', openProposal.id)
          .eq('state', 'proposed');
        if (expireError) throw expireError;
      }

      const { data: action, error } = await supabaseAdmin
        .from('HomeQuorumAction')
        .insert({
          home_id: homeId,
          proposed_by: userId,
          action_type: 'TRANSFER_OWNERSHIP',
          state: 'proposed',
          risk_tier: quorum.riskTier,
          required_rule: quorum.requiredRule,
          required_approvals: quorum.requiredApprovals,
          min_rejects_to_block: quorum.minRejectsToBlock,
          expires_at: quorum.expiresAt.toISOString(),
          passive_approval_at: quorum.passiveApprovalAt?.toISOString() || null,
          metadata: { buyer_email, buyer_phone, buyer_user_id: buyerUserId, effective_date },
        })
        .select()
        .single();

      if (error) {
        // 23505: a simultaneous repeat of this proposal got in first. Answer with it.
        if (error.code === '23505') {
          const winner = await findOpenProposal();
          if (winner) return proposalReply(winner);
        }
        throw error;
      }

      // Auto-approve with proposer's vote
      const { error: voteError } = await supabaseAdmin
        .from('HomeQuorumVote')
        .insert({
          quorum_action_id: action.id,
          voter_user_id: userId,
          vote: 'approve',
        });
      if (voteError) {
        await supabaseAdmin.from('HomeQuorumAction').delete().eq('id', action.id);
        return res.status(503).json({ error: 'Couldn\'t propose the transfer. Nothing was changed. Please try again.' });
      }

      await writeAuditLog(homeId, userId, 'TRANSFER_PROPOSED', 'HomeQuorumAction', action.id, {
        buyer_email, buyer_user_id: buyerUserId,
      });

      return res.status(201).json({
        message: 'Another owner has to agree first. The home stays as it is until then.',
        quorum_action_id: action.id,
        required_approvals: quorum.requiredApprovals,
      });
    }

    // Single owner — execute the transfer directly: the buyer's claim first,
    // then the seller's ownership is revoked.
    let transferResult;
    try {
      transferResult = await executeOwnershipTransfer(homeId, {
        buyer_email, buyer_phone, buyer_user_id: buyerUserId, effective_date,
      }, userId);
    } catch (err) {
      if (err.code?.startsWith('TRANSFER_')) return res.status(err.status).json({ error: err.message, code: err.code });
      throw err;
    }

    await writeAuditLog(homeId, userId, 'TRANSFER_INITIATED', null, null, {
      buyer_email, buyer_phone, buyer_user_id: buyerUserId, effective_date,
      transfer_claim_id: transferResult.claimId,
    });

    res.json({
      message: 'Done. You are a household member now. The new owner has to show that they own the home.',
      transfer_claim_id: transferResult.claimId,
    });
  } catch (err) {
    if (sendUnavailable(res, err)) return;
    logger.error('Failed to initiate transfer', { error: err.message });
    res.status(500).json({ error: 'Failed to initiate transfer' });
  }
});

/**
 * DELETE /:id/owners/:ownerId
 * Remove an owner (Tier 3 quorum required if multiple owners).
 */
router.delete('/:id/owners/:ownerId', verifyToken, async (req, res) => {
  try {
    const { id: homeId, ownerId } = req.params;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'ownership.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const [homeRead, ownerRead] = await Promise.all([
      supabaseAdmin
        .from('Home')
        .select('security_state')
        .eq('id', homeId)
        .maybeSingle(),
      supabaseAdmin
        .from('HomeOwner')
        .select('id, subject_type, subject_id, owner_status, is_primary_owner')
        .eq('id', ownerId)
        .eq('home_id', homeId)
        .maybeSingle(),
    ]);
    if (homeRead.error || ownerRead.error) {
      return res.status(503).json({ error: 'Couldn\'t check this home\'s owners. Nothing was changed. Please try again.' });
    }
    if (!homeRead.data) return res.status(404).json({ error: 'Home not found' });

    if (policy.isActionBlockedByState(homeRead.data.security_state, 'REMOVE_OWNER')) {
      return res.status(403).json({ error: 'Owner removal is restricted in the current home state' });
    }

    const targetOwner = ownerRead.data;
    if (!targetOwner) return res.status(404).json({ error: 'Owner not found' });

    const quorum = await policy.calculateQuorumRequirement('REMOVE_OWNER', homeId);

    if (quorum.needed) {
      const action = await createQuorumProposal({
        homeId,
        userId,
        actionType: 'REMOVE_OWNER',
        quorum,
        metadata: { target_owner_id: ownerId, target_subject_id: targetOwner.subject_id },
      });

      return res.json({
        message: 'Owner removal requires approval from other owners',
        quorum_action_id: action.id,
      });
    }

    // One verified owner: remove directly (self-removal, or an owner who isn't verified).
    await removeOwnerAccess(homeId, targetOwner);

    await writeAuditLog(homeId, userId, 'OWNER_REMOVED', 'HomeOwner', ownerId, {
      subject_id: targetOwner.subject_id,
    });

    res.json({ message: 'Owner removed' });
  } catch (err) {
    if (sendUnavailable(res, err)) return;
    logger.error('Failed to remove owner', { error: err.message });
    res.status(500).json({ error: 'Failed to remove owner' });
  }
});


// ============================================================
// SECURITY SETTINGS
// ============================================================

/**
 * GET /:id/security
 * Get security state and policies.
 */
router.get('/:id/security', verifyToken, async (req, res) => {
  try {
    const homeId = req.params.id;
    const userId = req.user.id;

    // Expire claim window if past deadline
    await checkAndExpireClaimWindow(homeId);

    const access = await checkHomePermission(homeId, userId, 'security.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    // Settle owner votes first: a change whose waiting period passed without a rejection ("auto-approves in 7 days
    // unless rejected"), or an approved change that wasn't applied yet, shows in the settings read below.
    await processQuorumExpirations(homeId, userId);

    const { data: home, error } = await supabaseAdmin
      .from('Home')
      .select(`
        security_state, claim_window_ends_at,
        owner_claim_policy, member_attach_policy,
        privacy_mask_level, tenure_mode
      `)
      .eq('id', homeId)
      .maybeSingle();

    if (error) return res.status(503).json({ error: 'Couldn\'t load this home\'s security settings. Please try again.' });
    if (!home) return res.status(404).json({ error: 'Home not found' });

    const { data: owners, error: ownersError } = await supabaseAdmin
      .from('HomeOwner')
      .select('id')
      .eq('home_id', homeId)
      .eq('owner_status', 'verified');

    if (ownersError) return res.status(503).json({ error: 'Couldn\'t load this home\'s security settings. Please try again.' });

    const claimWindowActive = policy.isClaimWindowActive(home);

    res.json({
      security: {
        ...home,
        claim_window_active: claimWindowActive,
        owner_count: owners?.length || 0,
        // Who may claim to own the home is the owners' to decide (PATCH below): the apps show it to them alone.
        can_change_owner_claims: access.permissions.includes('ownership.manage'),
      },
    });
  } catch (err) {
    if (sendUnavailable(res, err)) return;
    logger.error('Failed to fetch security settings', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch security settings' });
  }
});

/**
 * PATCH /:id/security
 * Update security policies (may trigger quorum for multi-owner homes).
 */
router.patch('/:id/security', verifyToken, validate(updateSecuritySchema), async (req, res) => {
  try {
    const homeId = req.params.id;
    const userId = req.user.id;

    // Expire claim window if past deadline
    await checkAndExpireClaimWindow(homeId);

    const access = await checkHomePermission(homeId, userId, 'security.manage');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const { data: home, error: homeError } = await supabaseAdmin
      .from('Home')
      .select('security_state, claim_window_ends_at, owner_claim_policy, member_attach_policy, privacy_mask_level, tenure_mode')
      .eq('id', homeId)
      .maybeSingle();

    if (homeError) return res.status(503).json({ error: 'Couldn\'t check this home. Nothing was changed. Please try again.' });
    if (!home) return res.status(404).json({ error: 'Home not found' });

    const updates = {};
    const beforeData = {};

    if (req.body.owner_claim_policy && req.body.owner_claim_policy !== home.owner_claim_policy) {
      // Who may claim to own the home is the owners' to decide; an admin has the rest of these settings.
      if (!access.permissions.includes('ownership.manage')) {
        return res.status(403).json({ error: 'Only an owner can change who may claim ownership of this home.', code: 'OWNERSHIP_MANAGE_REQUIRED' });
      }
      const policyCheck = policy.canChangeOwnerClaimPolicy(home, req.body.owner_claim_policy);
      if (!policyCheck.allowed) {
        return res.status(400).json({ error: policyCheck.reason });
      }

      // Check if quorum needed
      const quorum = await policy.calculateQuorumRequirement('CHANGE_OWNER_CLAIM_POLICY', homeId);
      if (quorum.needed) {
        const action = await createQuorumProposal({
          homeId,
          userId,
          actionType: 'CHANGE_OWNER_CLAIM_POLICY',
          quorum,
          metadata: { new_value: req.body.owner_claim_policy, old_value: home.owner_claim_policy },
        });

        return res.json({
          message: `This change will auto-approve in ${policy.CONSTRUCTIVE_CONSENT_DAYS} days unless rejected`,
          quorum_action_id: action.id,
          pending: true,
        });
      }

      beforeData.owner_claim_policy = home.owner_claim_policy;
      updates.owner_claim_policy = req.body.owner_claim_policy;
    }

    if (req.body.member_attach_policy) {
      beforeData.member_attach_policy = home.member_attach_policy;
      updates.member_attach_policy = req.body.member_attach_policy;
    }
    if (req.body.privacy_mask_level) {
      beforeData.privacy_mask_level = home.privacy_mask_level;
      updates.privacy_mask_level = req.body.privacy_mask_level;
    }
    if (req.body.tenure_mode && req.body.tenure_mode !== home.tenure_mode) {
      if (!access.permissions.includes('ownership.manage')) return res.status(403).json(OWNERS_ONLY_REFUSAL);
      beforeData.tenure_mode = home.tenure_mode;
      updates.tenure_mode = req.body.tenure_mode;
    }

    if (Object.keys(updates).length === 0) {
      return res.json({ message: 'No changes', security: home });
    }

    updates.updated_at = new Date().toISOString();

    const { data: updated, error } = await supabaseAdmin
      .from('Home')
      .update(updates)
      .eq('id', homeId)
      .select('security_state, claim_window_ends_at, owner_claim_policy, member_attach_policy, privacy_mask_level, tenure_mode')
      .single();

    if (error) throw error;

    await writeAuditLog(homeId, userId, 'SECURITY_SETTINGS_UPDATED', 'Home', homeId, {
      before: beforeData, after: updates,
    });

    res.json({ message: 'Settings updated',
      security: { ...updated, can_change_owner_claims: access.permissions.includes('ownership.manage') } });
  } catch (err) {
    if (sendUnavailable(res, err)) return;
    logger.error('Failed to update security settings', { error: err.message });
    res.status(500).json({ error: 'Failed to update settings' });
  }
});


// ============================================================
// QUORUM ACTIONS
// ============================================================

/**
 * GET /:id/quorum-actions
 * List pending quorum actions for a home: open votes, and approved changes that
 * aren't applied yet (applied: false; metadata.execution says why).
 */
router.get('/:id/quorum-actions', verifyToken, async (req, res) => {
  try {
    const homeId = req.params.id;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'quorum.vote');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    // Check and process constructive consent + expired quorum actions, and retry approved ones not applied yet
    await processQuorumExpirations(homeId, userId);

    // A household removal vote is the residents' (GET /:id/removal-votes): its proposer and voters stay private.
    const { data: actions, error } = await supabaseAdmin
      .from('HomeQuorumAction')
      .select(`
        *,
        proposer:proposed_by (id, username, name),
        votes:HomeQuorumVote (id, voter_user_id, vote, voted_at)
      `)
      .eq('home_id', homeId)
      .neq('action_type', 'REMOVE_MEMBER')
      .in('state', ['proposed', 'collecting_votes', 'approved'])
      .order('created_at', { ascending: false });

    if (error) throw error;

    const pending = (actions || []).filter(action => action.state !== 'approved' || quorumAwaitsApply(action));
    // Proposers go by the Local Profile they show neighbors (services/chatPeople.js).
    const people = await loadChatPeople(pending.map(action => action.proposer?.id));
    res.json({ actions: pending.map((action) => {
      const row = action.state === 'approved' ? { ...action, applied: false } : action;
      if (!action.proposer) return row;
      const { id, username, name } = chatPersonRow(action.proposer, people);
      return { ...row, proposer: { id, username, name } };
    }) });
  } catch (err) {
    if (sendUnavailable(res, err)) return;
    logger.error('Failed to fetch quorum actions', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch quorum actions' });
  }
});

/**
 * POST /:id/quorum-actions
 * Propose a new quorum action.
 */
router.post('/:id/quorum-actions', verifyToken, validate(proposeQuorumSchema), async (req, res) => {
  try {
    const homeId = req.params.id;
    const userId = req.user.id;
    const { action_type } = req.body;

    const access = await checkHomePermission(homeId, userId, 'quorum.propose');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    if (OWNERS_ONLY_CHANGES.includes(action_type) && !access.permissions.includes('ownership.manage')) {
      return res.status(403).json(OWNERS_ONLY_REFUSAL);
    }

    // Only the fields this change uses are stored, so a proposal can't carry another home's owner or a made-up record.
    const { value: fields, error: fieldsError } = QUORUM_PROPOSAL_FIELDS[action_type]
      .validate(req.body.metadata, { stripUnknown: true });
    if (fieldsError) return res.status(400).json({ error: 'This change is missing a valid setting.' });

    const { data: home, error: homeError } = await supabaseAdmin
      .from('Home')
      .select('security_state, owner_claim_policy, member_attach_policy, privacy_mask_level, tenure_mode')
      .eq('id', homeId)
      .maybeSingle();

    if (homeError) return res.status(503).json({ error: 'Couldn\'t check this home. Nothing was changed. Please try again.' });
    if (!home) return res.status(404).json({ error: 'Home not found' });

    if (policy.isActionBlockedByState(home.security_state, action_type)) {
      return res.status(403).json({ error: 'This action is restricted in the current home state' });
    }

    const metadata = { ...fields };
    if (HOME_POLICY_COLUMNS[action_type]) metadata.old_value = home[HOME_POLICY_COLUMNS[action_type]];
    if (action_type === 'CHANGE_PRIMARY_OWNER') {
      const { data: target, error: targetError } = await supabaseAdmin
        .from('HomeOwner')
        .select('id')
        .eq('home_id', homeId)
        .eq('subject_id', fields.new_primary_subject_id)
        .eq('owner_status', 'verified')
        .maybeSingle();
      if (targetError) return res.status(503).json({ error: 'Couldn\'t check this home\'s owners. Nothing was changed. Please try again.' });
      if (!target) return res.status(400).json({ error: 'The new primary owner must be a verified owner of this home.' });
    }

    const quorum = await policy.calculateQuorumRequirement(action_type, homeId);

    if (!quorum.needed) {
      // Nothing is applied here: say so instead of answering "approved".
      return res.status(409).json({ error: 'This home has one verified owner, so no owner vote is needed.', code: 'QUORUM_NOT_NEEDED' });
    }

    const action = await createQuorumProposal({ homeId, userId, actionType: action_type, quorum, metadata });

    await writeAuditLog(homeId, userId, 'QUORUM_ACTION_PROPOSED', 'HomeQuorumAction', action.id, {
      action_type, risk_tier: quorum.riskTier,
    });

    res.status(201).json({ action });
  } catch (err) {
    if (sendUnavailable(res, err)) return;
    logger.error('Failed to propose quorum action', { error: err.message });
    res.status(500).json({ error: 'Failed to propose action' });
  }
});

/**
 * POST /:id/quorum-actions/:actionId/vote
 * Vote on a quorum action.
 */
router.post('/:id/quorum-actions/:actionId/vote', verifyToken, validate(voteSchema), async (req, res) => {
  try {
    const { id: homeId, actionId } = req.params;
    const userId = req.user.id;
    const { vote, reason } = req.body;

    const access = await checkHomePermission(homeId, userId, 'quorum.vote');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    // Must be a verified owner to vote
    const { data: ownerRecord, error: ownerError } = await supabaseAdmin
      .from('HomeOwner')
      .select('id')
      .eq('home_id', homeId)
      .eq('subject_id', userId)
      .eq('owner_status', 'verified')
      .maybeSingle();

    if (ownerError) return res.status(503).json({ error: 'Couldn\'t check this home\'s owners. Your vote wasn\'t recorded. Please try again.' });
    if (!ownerRecord) {
      return res.status(403).json({ error: 'Only verified owners can vote' });
    }

    // Owners don't decide a household removal vote here; its voters are the settled residents.
    const { data: action, error: actionError } = await supabaseAdmin
      .from('HomeQuorumAction')
      .select('*')
      .eq('id', actionId)
      .eq('home_id', homeId)
      .neq('action_type', 'REMOVE_MEMBER')
      .maybeSingle();

    if (actionError) return res.status(503).json({ error: 'Couldn\'t load this vote. Your vote wasn\'t recorded. Please try again.' });
    if (!action) return res.status(404).json({ error: 'Action not found' });

    // Past expires_at a vote is over even before a read marks it expired.
    const expired = Boolean(action.expires_at) && new Date(action.expires_at) <= new Date();

    // Approved but not applied yet: voting is over, and sending the vote again retries the change.
    if (action.state === 'approved' && quorumAwaitsApply(action) && !expired) {
      const outcome = quorumApplyDue(action)
        ? await applyApprovedQuorumAction(homeId, action, userId)
        : quorumApplyOutcome(action);
      return sendQuorumOutcome(res, 'approved', outcome);
    }

    if (expired || !['proposed', 'collecting_votes'].includes(action.state)) {
      return res.status(400).json({ error: 'Voting is closed for this action' });
    }

    // Upsert vote
    const { error: voteError } = await supabaseAdmin
      .from('HomeQuorumVote')
      .upsert({
        quorum_action_id: actionId,
        voter_user_id: userId,
        vote,
        reason: reason || null,
        voted_at: new Date().toISOString(),
      }, { onConflict: 'quorum_action_id,voter_user_id' });

    if (voteError) return res.status(503).json({ error: 'Couldn\'t record your vote. Please try again.' });

    await writeAuditLog(homeId, userId, 'QUORUM_VOTE_CAST', 'HomeQuorumAction', actionId, { vote });

    // Check if action should resolve. The vote is saved; if counting fails, sending it again counts it.
    const notCounted = () => res.status(503).json({
      error: 'Your vote is saved, but it couldn\'t be counted yet. Please try again.',
      code: 'QUORUM_VOTE_NOT_COUNTED',
      action_state: action.state,
    });
    const { data: votes, error: votesError } = await supabaseAdmin
      .from('HomeQuorumVote')
      .select('vote')
      .eq('quorum_action_id', actionId);

    if (votesError || !Array.isArray(votes)) return notCounted();

    const approvals = votes.filter(v => v.vote === 'approve').length;
    const rejections = votes.filter(v => v.vote === 'reject').length;
    const counts = { approvals, rejections };

    let newState = action.state === 'proposed' ? 'collecting_votes' : action.state;

    if (rejections >= action.min_rejects_to_block) {
      newState = 'rejected';
    } else if (approvals >= action.required_approvals) {
      newState = 'approved';
    }

    if (newState === action.state) {
      return res.json({ message: 'Vote recorded', action_state: newState, ...counts });
    }

    // Compare-and-set from the state this request read, so a concurrent vote or expiry can't be overwritten and
    // exactly one request applies an approved change. Approving also claims applying it ('applying').
    const now = new Date().toISOString();
    const transition = { state: newState, updated_at: now };
    if (newState === 'approved') transition.metadata = approvedQuorumMetadata(action, now);
    const { data: moved, error: moveError } = await supabaseAdmin
      .from('HomeQuorumAction')
      .update(transition)
      .eq('id', actionId)
      .eq('home_id', homeId)
      .eq('state', action.state)
      .select('*');

    if (moveError) return notCounted();
    if (!moved?.length) {
      // Another request moved it first: answer with what it is now.
      const { data: latest, error: latestError } = await supabaseAdmin
        .from('HomeQuorumAction')
        .select('*')
        .eq('id', actionId)
        .maybeSingle();
      if (latestError || !latest) return notCounted();
      if (latest.state === 'approved') return sendQuorumOutcome(res, 'approved', quorumApplyOutcome(latest), counts);
      return res.json({ message: 'Vote recorded', action_state: latest.state, ...counts });
    }

    if (newState !== 'approved') {
      return res.json({ message: 'Vote recorded', action_state: newState, ...counts });
    }

    // Execute the action now that it is approved; the vote answers "done" only once it took effect.
    const outcome = await applyApprovedQuorumAction(homeId, moved[0], userId, { claimed: true });
    return sendQuorumOutcome(res, 'approved', outcome, counts);
  } catch (err) {
    if (sendUnavailable(res, err)) return;
    logger.error('Failed to vote on quorum action', { error: err.message });
    res.status(500).json({ error: 'Failed to vote' });
  }
});


// ============================================================
// HOUSEHOLD REMOVAL VOTES (home claims plan, PR 5)
// ============================================================
// Settled residents vote to remove a member who doesn't belong (services/homeRemovalVoteService.js). Anyone signed
// in may ask: the answer lists only the votes they were asked to decide or that are about them.

const homeRemovalVotes = require('../services/homeRemovalVoteService');
const removalVoteNoStore = (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); };
const startRemovalVoteSchema = Joi.object({ target_user_id: Joi.string().uuid().required() });
const castRemovalVoteSchema = Joi.object({ vote: Joi.string().valid('remove', 'keep').required() });

router.get('/:id/removal-votes', removalVoteNoStore, verifyToken, async (req, res) => {
  try { res.json(await homeRemovalVotes.list({ homeId: req.params.id, actorId: req.user.id })); }
  catch (err) { homeRemovalVotes.sendError(res, err); }
});

router.post('/:id/removal-votes', removalVoteNoStore, verifyToken, validate(startRemovalVoteSchema), async (req, res) => {
  try {
    const vote = await homeRemovalVotes.open({ homeId: req.params.id, actorId: req.user.id, targetId: req.body.target_user_id });
    res.status(vote.replayed ? 200 : 201).json({ vote });
  } catch (err) { homeRemovalVotes.sendError(res, err); }
});

router.post('/:id/removal-votes/:voteId/vote', removalVoteNoStore, verifyToken, validate(castRemovalVoteSchema), async (req, res) => {
  try {
    res.json(await homeRemovalVotes.vote({ homeId: req.params.id, actorId: req.user.id, voteId: req.params.voteId,
      choice: req.body.vote }));
  } catch (err) { homeRemovalVotes.sendError(res, err); }
});

router.post('/:id/removal-votes/:voteId/contest', removalVoteNoStore, verifyToken, async (req, res) => {
  try { res.json(await homeRemovalVotes.contest({ homeId: req.params.id, actorId: req.user.id, voteId: req.params.voteId })); }
  catch (err) { homeRemovalVotes.sendError(res, err); }
});


// ============================================================
// "THIS PERSON MOVED OUT"
// ============================================================
// Someone who proved the address tells Pantopus that a past tenant moved out (services/homeMovedOutService.js). The
// person is told and can answer; only Pantopus ends the membership.

const homeMovedOut = require('../services/homeMovedOutService');
const movedOutReportSchema = Joi.object({ target_user_id: Joi.string().uuid().required(),
  note: Joi.string().trim().max(500).allow('', null) });
const movedOutAnswerSchema = Joi.object({ note: Joi.string().trim().max(500).allow('', null) });

router.get('/:id/moved-out-reports', removalVoteNoStore, verifyToken, async (req, res) => {
  try { res.json(await homeMovedOut.list({ homeId: req.params.id, actorId: req.user.id })); }
  catch (err) { homeMovedOut.sendError(res, err); }
});

router.post('/:id/moved-out-reports', removalVoteNoStore, verifyToken, ownershipClaimLimiter, validate(movedOutReportSchema), async (req, res) => {
  try {
    const report = await homeMovedOut.report({ homeId: req.params.id, actorId: req.user.id,
      targetId: req.body.target_user_id, note: req.body.note || null });
    res.status(report.replayed ? 200 : 201).json({ reported: true });
  } catch (err) { homeMovedOut.sendError(res, err); }
});

router.post('/:id/moved-out-reports/:reportId/still-here', removalVoteNoStore, verifyToken, validate(movedOutAnswerSchema), async (req, res) => {
  try {
    res.json(await homeMovedOut.stillHere({ homeId: req.params.id, actorId: req.user.id, reportId: req.params.reportId,
      note: req.body.note || null }));
  } catch (err) { homeMovedOut.sendError(res, err); }
});


// ============================================================
// DISPUTE CENTER
// ============================================================

/**
 * GET /:id/dispute
 * Get dispute details and timeline.
 */
router.get('/:id/dispute', verifyToken, async (req, res) => {
  try {
    const homeId = req.params.id;
    const userId = req.user.id;

    const access = await checkHomePermission(homeId, userId, 'dispute.view');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const { data: home, error: homeError } = await supabaseAdmin
      .from('Home')
      .select('security_state')
      .eq('id', homeId)
      .maybeSingle();

    // A failed read is not a "normal" home.
    if (homeError) return res.status(503).json({ error: 'Couldn\'t load this home\'s state. Please try again.' });

    // Product: in-app dispute center disabled — keep endpoint for clients without surfacing active disputes.
    res.json({
      dispute: {
        active: false,
        security_state: home?.security_state || 'normal',
        claims: [],
        timeline: [],
        restricted_actions: [],
      },
    });
  } catch (err) {
    if (sendUnavailable(res, err)) return;
    logger.error('Failed to fetch dispute details', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch dispute details' });
  }
});


// ============================================================
// HELPERS
// ============================================================


/**
 * Open an owner vote with the proposer's approval. If the approval can't be
 * saved the proposal is withdrawn, so no vote stands without its proposer.
 * Throws a 503 error when nothing was proposed.
 */
async function createQuorumProposal({ homeId, userId, actionType, quorum, metadata }) {
  const failed = () => ownershipUnavailable('Couldn\'t ask the other owners. Nothing was changed. Please try again.');
  const { data: action, error } = await supabaseAdmin
    .from('HomeQuorumAction')
    .insert({
      home_id: homeId,
      proposed_by: userId,
      action_type: actionType,
      state: 'proposed',
      risk_tier: quorum.riskTier,
      required_rule: quorum.requiredRule,
      required_approvals: quorum.requiredApprovals,
      min_rejects_to_block: quorum.minRejectsToBlock,
      expires_at: quorum.expiresAt.toISOString(),
      passive_approval_at: quorum.passiveApprovalAt?.toISOString() || null,
      metadata,
    })
    .select()
    .single();
  if (error || !action) throw failed();

  const { error: voteError } = await supabaseAdmin
    .from('HomeQuorumVote')
    .insert({ quorum_action_id: action.id, voter_user_id: userId, vote: 'approve' });
  if (voteError) {
    const { error: withdrawError } = await supabaseAdmin.from('HomeQuorumAction').delete().eq('id', action.id);
    if (withdrawError) {
      logger.error('Owner vote without its proposer\'s approval could not be withdrawn', {
        homeId, actionId: action.id, error: withdrawError.message,
      });
    }
    throw failed();
  }
  return action;
}

// An approved owner vote records applying its change in metadata.execution:
//   'applying' one request is applying it (since attempt_at);
//   'pending'  approved, not applied yet: sending a vote again, or reading the
//              votes or the security settings, tries again;
//   'applied'  done (applied_at);
//   'failed'   it can't be applied any more (failure.message says why).
// Approved actions without it predate the record and are left as they are.
const QUORUM_APPLY_STALE_MS = 2 * 60 * 1000;

const quorumExecution = action => action?.metadata?.execution || null;

/** Approved, and its change isn't applied (yet). */
function quorumAwaitsApply(action) {
  const execution = quorumExecution(action);
  return action?.state === 'approved' && Boolean(execution) && execution.status !== 'applied';
}

/** May a request start applying it now: not applied and not being applied (an attempt that stopped goes stale). */
function quorumApplyDue(action, now = Date.now()) {
  if (!quorumAwaitsApply(action)) return false;
  const execution = quorumExecution(action);
  if (execution.status === 'pending') return true;
  return execution.status === 'applying' && !(Date.parse(execution.attempt_at) > now - QUORUM_APPLY_STALE_MS);
}

/** Metadata of an action the owners just approved: the approving request holds applying it. */
function approvedQuorumMetadata(action, now) {
  return { ...(action.metadata || {}), execution: { status: 'applying', approved_at: now, attempt_at: now } };
}

function withQuorumExecution(action, changes) {
  const metadata = action.metadata || {};
  return { ...metadata, execution: { ...(metadata.execution || {}), ...changes } };
}

const QUORUM_NOT_APPLIED_COPY = {
  QUORUM_ACTION_NOT_APPLIED: 'The owners approved this change, but it isn\'t applied yet. Please try again.',
  QUORUM_ACTION_APPLYING: 'The owners approved this change and it\'s being applied. Check again in a minute.',
  QUORUM_ACTION_CANNOT_APPLY: 'The owners approved this change, but it can\'t be applied any more.',
  QUORUM_ACTION_UNCONFIRMED: 'The owners approved this change, but we couldn\'t confirm it was applied. Check again in a few minutes.',
};

function quorumNotApplied(status, code = 'QUORUM_ACTION_NOT_APPLIED', reason = null) {
  const copy = QUORUM_NOT_APPLIED_COPY[code];
  return { applied: false, status, code, error: reason ? `${copy} ${reason}` : copy };
}

/** The outcome of an approved action this request isn't applying. */
function quorumApplyOutcome(action) {
  const execution = quorumExecution(action);
  if (!execution || execution.status === 'applied') return { applied: true };
  if (execution.status === 'failed') return quorumNotApplied(409, 'QUORUM_ACTION_CANNOT_APPLY', execution.failure?.message);
  if (execution.status === 'applying') return quorumNotApplied(409, 'QUORUM_ACTION_APPLYING');
  return quorumNotApplied(503);
}

/** Answer for an approved action: done only once its change took effect. */
function sendQuorumOutcome(res, actionState, outcome, counts = null) {
  if (outcome.applied) {
    return res.json({ message: counts ? 'Vote recorded' : 'Change applied', action_state: actionState, applied: true, ...counts });
  }
  return res.status(outcome.status).json({
    error: outcome.error, code: outcome.code, action_state: actionState, applied: false, ...counts,
  });
}

/**
 * Apply an approved owner vote's change, then record it applied. One request
 * applies an action at a time: unless it already holds it (`claimed`, the
 * approving request), it claims the action ('applying') first. A failure
 * releases it as 'pending' (try again) or 'failed' (no longer possible).
 * Returns { applied: true } or a quorumNotApplied outcome.
 */
async function applyApprovedQuorumAction(homeId, action, actorUserId, { claimed = false } = {}) {
  let current = action;
  if (!claimed) {
    const now = new Date().toISOString();
    const { data: rows, error } = await supabaseAdmin
      .from('HomeQuorumAction')
      .update({ metadata: withQuorumExecution(current, { status: 'applying', attempt_at: now }), updated_at: now })
      .eq('id', current.id)
      .eq('home_id', homeId)
      .eq('state', 'approved')
      .eq('updated_at', current.updated_at)
      .select('*');
    if (error) return quorumNotApplied(503);
    if (!rows?.length) return quorumNotApplied(409, 'QUORUM_ACTION_APPLYING');
    [current] = rows;
  }

  try {
    await executeQuorumAction(homeId, current);
  } catch (err) {
    const status = Number(err.status);
    const permanent = status >= 400 && status < 500;
    logger.error('Quorum action not applied', {
      homeId, actionId: current.id, action_type: current.action_type, errorCode: err.code, error: err.message,
    });
    const now = new Date().toISOString();
    const { error: releaseError } = await supabaseAdmin
      .from('HomeQuorumAction')
      .update({
        metadata: withQuorumExecution(current, permanent
          ? { status: 'failed', failed_at: now, failure: { code: err.code || null, message: err.message } }
          : { status: 'pending', failed_at: now }),
        updated_at: now,
      })
      .eq('id', current.id)
      .eq('updated_at', current.updated_at);
    // Left 'applying', it can be claimed again once the attempt is stale.
    if (releaseError) logger.error('Quorum action release failed', { homeId, actionId: current.id, error: releaseError.message });
    return permanent ? quorumNotApplied(409, 'QUORUM_ACTION_CANNOT_APPLY', err.message) : quorumNotApplied(503);
  }

  const now = new Date().toISOString();
  const { error: markError } = await supabaseAdmin
    .from('HomeQuorumAction')
    .update({ metadata: withQuorumExecution(current, { status: 'applied', applied_at: now }), updated_at: now })
    .eq('id', current.id);
  if (markError) {
    // It took effect but isn't recorded: once the attempt is stale a retry applies it again (each step is safe to
    // repeat) and records it.
    logger.error('Quorum action applied but not recorded', { homeId, actionId: current.id, error: markError.message });
    return quorumNotApplied(503, 'QUORUM_ACTION_UNCONFIRMED');
  }

  const { execution: _execution, ...meta } = current.metadata || {};
  await writeAuditLog(homeId, actorUserId, 'QUORUM_ACTION_EXECUTED', 'HomeQuorumAction', current.id, {
    action_type: current.action_type, metadata: meta,
  });
  return { applied: true };
}

const quorumCannotApply = message => Object.assign(new Error(message), { status: 409, code: 'QUORUM_ACTION_CANNOT_APPLY' });
const quorumApplyUnavailable = () => ownershipUnavailable('Couldn\'t apply this change. Please try again.');

/**
 * Execute a quorum action that has been approved: apply the change the owners
 * voted for. Every write is checked and scoped to this home, and every step is
 * safe to repeat, so a retry finishes an attempt that stopped half way. Throws
 * when the change didn't take effect: a 503 error (try again) or a 409 one
 * (the change is no longer possible).
 */
async function executeQuorumAction(homeId, action) {
  const meta = action.metadata || {};
  const now = new Date().toISOString();

  // The home can have changed since the vote opened.
  const { data: home, error: homeError } = await supabaseAdmin
    .from('Home')
    .select('security_state, claim_window_ends_at')
    .eq('id', homeId)
    .maybeSingle();
  if (homeError) throw quorumApplyUnavailable();
  if (!home) throw quorumCannotApply('This home no longer exists.');
  if (action.action_type === 'FREEZE_HOME' && home.security_state === 'frozen') return;
  if (policy.isActionBlockedByState(home.security_state, action.action_type)) {
    throw quorumCannotApply('It is restricted in the home\'s current state.');
  }

  const updateHome = async (fields) => {
    const { data, error } = await supabaseAdmin
      .from('Home')
      .update({ ...fields, updated_at: now })
      .eq('id', homeId)
      .select('id');
    if (error) throw quorumApplyUnavailable();
    if (!data?.length) throw quorumCannotApply('This home no longer exists.');
  };

  switch (action.action_type) {
    case 'CHANGE_OWNER_CLAIM_POLICY':
    case 'CHANGE_MEMBER_ATTACH_POLICY':
    case 'CHANGE_PRIVACY_MASK':
    case 'CHANGE_TENURE_MODE': {
      if (!meta.new_value) throw quorumCannotApply('It has no new setting.');
      if (action.action_type === 'CHANGE_OWNER_CLAIM_POLICY') {
        const policyCheck = policy.canChangeOwnerClaimPolicy(home, meta.new_value);
        if (!policyCheck.allowed) throw quorumCannotApply(`${policyCheck.reason}.`);
      }
      await updateHome({ [HOME_POLICY_COLUMNS[action.action_type]]: meta.new_value });
      return;
    }
    case 'REMOVE_OWNER': {
      const { data: owner, error } = meta.target_owner_id
        ? await supabaseAdmin
          .from('HomeOwner')
          .select('id, subject_type, subject_id, owner_status, is_primary_owner')
          .eq('id', meta.target_owner_id)
          .eq('home_id', homeId)
          .maybeSingle()
        : { data: null, error: null };
      if (error) throw quorumApplyUnavailable();
      if (!owner) throw quorumCannotApply('This owner is no longer on this home.');
      await removeOwnerAccess(homeId, owner);
      return;
    }
    case 'CHANGE_PRIMARY_OWNER': {
      const { data: target, error } = meta.new_primary_subject_id
        ? await supabaseAdmin
          .from('HomeOwner')
          .select('id')
          .eq('home_id', homeId)
          .eq('subject_id', meta.new_primary_subject_id)
          .eq('owner_status', 'verified')
          .maybeSingle()
        : { data: null, error: null };
      if (error) throw quorumApplyUnavailable();
      if (!target) throw quorumCannotApply('The new primary owner is no longer a verified owner of this home.');
      // One primary per home (homeowner_primary_unique): clear the others, then set the new one.
      const { error: clearError } = await supabaseAdmin
        .from('HomeOwner')
        .update({ is_primary_owner: false, updated_at: now })
        .eq('home_id', homeId)
        .eq('is_primary_owner', true)
        .neq('id', target.id);
      if (clearError) throw quorumApplyUnavailable();
      const { data: primary, error: primaryError } = await supabaseAdmin
        .from('HomeOwner')
        .update({ is_primary_owner: true, updated_at: now })
        .eq('id', target.id)
        .eq('owner_status', 'verified')
        .select('id');
      if (primaryError || !primary?.length) throw quorumApplyUnavailable();
      return;
    }
    case 'FREEZE_HOME':
      await updateHome({ security_state: 'frozen' });
      return;
    case 'TRANSFER_OWNERSHIP': {
      // The seller is the owner who proposed the transfer, not whoever cast
      // the deciding vote.
      try {
        await executeOwnershipTransfer(homeId, meta, action.proposed_by);
      } catch (err) {
        // A retry of a transfer that took effect before it was recorded finds the seller no longer an owner and the
        // buyer's claim open: that is done, not failed.
        if (err.code === 'TRANSFER_SELLER_NOT_OWNER' && meta.buyer_user_id
          && await findOpenClaim({ homeId, claimantId: meta.buyer_user_id, claimType: 'owner', method: 'invite' })) return;
        throw err;
      }
      return;
    }
    default:
      throw quorumCannotApply('Nothing applies this kind of change.');
  }
}

/**
 * A former owner stays as a plain member. Adding a home writes them a grant for every permission
 * (claim_home_private_setup), and getUserAccess adds grants to whatever the role allows, so with the role alone they
 * would still read the door codes and bring people in. What was denied to them stays denied. `keepRole` is for an
 * owner whose occupancy never was an owner's. When a step fails, the grants are put back and it throws.
 */
async function becomePlainMember(homeId, userId, { verificationStatus = 'verified', keepRole = false } = {}) {
  const { data: grants, error } = await supabaseAdmin
    .from('HomePermissionOverride')
    .delete()
    .eq('home_id', homeId)
    .eq('user_id', userId)
    .eq('allowed', true)
    .select('*');
  if (error) throw error;
  if (keepRole) return;
  try {
    await applyOccupancyTemplate(homeId, userId, 'member', verificationStatus);
    const { error: roleError } = await supabaseAdmin
      .from('HomeOccupancy')
      .update({ role: 'member' })
      .eq('home_id', homeId)
      .eq('user_id', userId);
    if (roleError) throw roleError;
  } catch (err) {
    if (grants?.length) {
      const { error: undoError } = await supabaseAdmin.from('HomePermissionOverride').insert(grants);
      if (undoError) logger.error('Former owner grants could not be put back', { homeId, error: undoError.message });
    }
    throw err;
  }
}

/**
 * Remove an owner: revoke their HomeOwner row, clear a legacy Home.owner_id
 * pointer to them, and make an owner occupancy a member's (they stay in the
 * household, as a transfer's seller does), without the grants they had. Any one
 * of the three gives owner access (homePermissions.getUserAccess). If a later step fails the earlier
 * ones are undone, so they keep owner access until all of it took effect.
 * Every step is safe to repeat. Throws a 503 error when it didn't take effect.
 */
async function removeOwnerAccess(homeId, owner) {
  const now = new Date().toISOString();
  const failed = () => ownershipUnavailable('Couldn\'t remove this owner. Please try again.');

  // A revoked row gives up the primary flag too: homeowner_primary_unique counts revoked rows.
  const { error: revokeError } = await supabaseAdmin
    .from('HomeOwner')
    .update({ owner_status: 'revoked', is_primary_owner: false, updated_at: now })
    .eq('id', owner.id)
    .eq('home_id', homeId);
  if (revokeError) throw failed();
  if (owner.subject_type !== 'user') return;

  const { data: cleared, error: pointerError } = await supabaseAdmin
    .from('Home')
    .update({ owner_id: null, updated_at: now })
    .eq('id', homeId)
    .eq('owner_id', owner.subject_id)
    .select('id');
  if (pointerError) {
    await undoOwnerRemoval(homeId, owner, { pointerCleared: false });
    throw failed();
  }
  const pointerCleared = Boolean(cleared?.length);

  try {
    const { data: occupancy, error: occupancyError } = await supabaseAdmin
      .from('HomeOccupancy')
      .select('role, role_base, is_active, verification_status')
      .eq('home_id', homeId)
      .eq('user_id', owner.subject_id)
      .maybeSingle();
    if (occupancyError) throw occupancyError;
    if (occupancy?.is_active === true) {
      await becomePlainMember(homeId, owner.subject_id, {
        verificationStatus: occupancy.verification_status || 'verified', keepRole: resolveHomeRole(occupancy) !== 'owner',
      });
    }
  } catch (_) {
    await undoOwnerRemoval(homeId, owner, { pointerCleared });
    throw failed();
  }
}

/** Put back what a failed removal changed (best effort, logged): the owner row as it was, then the pointer. */
async function undoOwnerRemoval(homeId, owner, { pointerCleared }) {
  const steps = [['owner', supabaseAdmin.from('HomeOwner')
    .update({ owner_status: owner.owner_status, is_primary_owner: owner.is_primary_owner })
    .eq('id', owner.id).eq('owner_status', 'revoked')]];
  if (pointerCleared) {
    steps.push(['home_owner_id', supabaseAdmin.from('Home').update({ owner_id: owner.subject_id })
      .eq('id', homeId).is('owner_id', null)]);
  }
  for (const [step, query] of steps) {
    try {
      const { error } = await query;
      if (error) logger.error('Owner removal undo step failed', { homeId, step, error: error.message });
    } catch (err) {
      logger.error('Owner removal undo step failed', { homeId, step, error: err.message });
    }
  }
}


function transferFailure(status, code, message) {
  return Object.assign(new Error(message), { status, statusCode: status, code });
}

/**
 * The buyer of an ownership transfer: an existing account that isn't the
 * seller. Resolved before anything changes, so a mistyped or unregistered
 * email can never leave the home without an owner.
 */
async function resolveTransferBuyer({ buyer_user_id, buyer_email }, sellerUserId) {
  let query = null;
  if (buyer_user_id) {
    query = supabaseAdmin.from('User').select('id').eq('id', buyer_user_id);
  } else if (buyer_email) {
    // Accounts keep the email as typed at signup: match it as entered or in
    // lowercase.
    const email = String(buyer_email).trim();
    query = supabaseAdmin.from('User').select('id').in('email', [...new Set([email, email.toLowerCase()])]);
  }
  if (query) {
    const { data, error } = await query.maybeSingle();
    if (error) {
      throw transferFailure(503, 'TRANSFER_UNAVAILABLE', 'Couldn\'t check the buyer\'s account. Nothing was changed. Please try again.');
    }
    if (data?.id === sellerUserId) {
      throw transferFailure(400, 'TRANSFER_TO_SELF', 'You already own this home. Enter the new owner\'s email.');
    }
    if (data?.id) return data.id;
  }
  throw transferFailure(400, 'TRANSFER_BUYER_NOT_FOUND',
    'No Pantopus account uses that email yet. Ask the buyer to create an account, then try again.');
}

/** Undo the steps a failed transfer already took (best effort, logged). */
async function undoOwnershipTransfer(homeId, sellerUserId, {
  claimId, sellerOwnerId = null, sellerWasPrimary = false, restoreOwnerId = false,
}) {
  const steps = [];
  if (restoreOwnerId) {
    steps.push(['home_owner_id', supabaseAdmin.from('Home').update({ owner_id: sellerUserId }).eq('id', homeId).is('owner_id', null)]);
  }
  if (sellerOwnerId) {
    steps.push(['seller_owner', supabaseAdmin.from('HomeOwner').update({ owner_status: 'verified', is_primary_owner: sellerWasPrimary })
      .eq('id', sellerOwnerId).eq('owner_status', 'revoked')]);
  }
  if (claimId) steps.push(['buyer_claim', supabaseAdmin.from('HomeOwnershipClaim').delete().eq('id', claimId).eq('home_id', homeId)]);
  for (const [step, query] of steps) {
    try {
      const { error } = await query;
      if (error) logger.error('Ownership transfer undo step failed', { homeId, step, error: error.message });
    } catch (err) {
      logger.error('Ownership transfer undo step failed', { homeId, step, error: err.message });
    }
  }
}

/**
 * Execute an ownership transfer for the seller: the owner who started it, or
 * who proposed it when co-owners had to approve.
 *
 * Nothing changes unless the buyer is an existing account and the seller is
 * still a verified owner. The buyer's claim is created first, so a failure
 * never leaves the home without an owner; if a later step fails, the steps
 * already taken are undone and the transfer reports failure.
 *
 * On success the seller's ownership is revoked (they stay a verified member),
 * Home.owner_id is cleared, and the buyer verifies through their claim.
 */
async function executeOwnershipTransfer(homeId, meta, sellerUserId) {
  const now = new Date().toISOString();
  const { buyer_email, effective_date } = meta;
  const unavailable = () => transferFailure(503, 'TRANSFER_UNAVAILABLE',
    'Couldn\'t complete the transfer. Nothing was changed. Please try again.');

  const buyerUserId = await resolveTransferBuyer(meta, sellerUserId);

  const [ownerRead, homeRead] = await Promise.all([
    supabaseAdmin
      .from('HomeOwner')
      .select('id, is_primary_owner')
      .eq('home_id', homeId)
      .eq('subject_id', sellerUserId)
      .eq('owner_status', 'verified')
      .maybeSingle(),
    supabaseAdmin
      .from('Home')
      .select('owner_id')
      .eq('id', homeId)
      .maybeSingle(),
  ]);
  if (ownerRead.error || homeRead.error || !homeRead.data) throw unavailable();
  if (!ownerRead.data) {
    throw transferFailure(409, 'TRANSFER_SELLER_NOT_OWNER', 'Only a current verified owner can transfer this home.');
  }
  const sellerOwnerId = ownerRead.data.id;
  const sellerWasPrimary = ownerRead.data.is_primary_owner === true;
  const sellerHeldOwnerId = homeRead.data.owner_id === sellerUserId;

  // 1. The buyer's claim first: until it exists, nothing else changes. A buyer who already holds an open owner
  //    invitation claim on this Home (a co-owner invite) keeps it as the transfer's claim: the open-claim index
  //    (migration 20261001137000) allows one per Home, claimant, type and method, and the undo leaves it alone.
  let claimId = null;
  let claimCreated = false;
  try {
    const existing = await findOpenClaim({ homeId, claimantId: buyerUserId, claimType: 'owner', method: 'invite' });
    if (existing) claimId = existing.id;
  } catch {
    throw unavailable();
  }
  if (!claimId) {
    const { data: claim, error: claimError } = await supabaseAdmin
      .from('HomeOwnershipClaim')
      .insert({
        home_id: homeId,
        claimant_user_id: buyerUserId,
        claim_type: 'owner',
        state: 'submitted',
        method: 'invite',
        risk_score: 0, // Invited by prior owner — lowest risk
        // HomeOwnershipClaim has no metadata column; the seller and effective
        // date are recorded in the TRANSFER_EXECUTED audit entry.
        ...(await homeClaimCompatService.buildInitialClaimCompatibilityFields({
          homeId,
          userId: buyerUserId,
          claimType: 'owner',
          method: 'invite',
          legacyState: 'submitted',
        })),
      })
      .select('id')
      .single();
    if (claimError?.code === '23505') {
      // A simultaneous invite or transfer opened the buyer's claim first: use it.
      const winner = await findOpenClaim({ homeId, claimantId: buyerUserId, claimType: 'owner', method: 'invite' }).catch(() => null);
      if (!winner) throw unavailable();
      claimId = winner.id;
    } else {
      if (claimError || !claim) throw unavailable();
      claimId = claim.id;
      claimCreated = true;
    }
  }
  // The undo removes the buyer's claim only when this transfer created it.
  const undoClaimId = claimCreated ? claimId : null;

  // 2. Revoke the seller's ownership. The revoked row gives up the primary flag, so the buyer's approval can take it
  //    (homeowner_primary_unique counts revoked rows).
  const { data: revoked, error: revokeError } = await supabaseAdmin
    .from('HomeOwner')
    .update({ owner_status: 'revoked', is_primary_owner: false, updated_at: now })
    .eq('id', sellerOwnerId)
    .eq('owner_status', 'verified')
    .select('id');
  if (revokeError || !revoked?.length) {
    await undoOwnershipTransfer(homeId, sellerUserId, { claimId: undoClaimId });
    throw unavailable();
  }

  // 3. Clear the legacy Home.owner_id when it pointed at the seller; it is set
  // again when the buyer's claim is approved.
  if (sellerHeldOwnerId) {
    const { error: ownerIdError } = await supabaseAdmin
      .from('Home')
      .update({ owner_id: null, updated_at: now })
      .eq('id', homeId)
      .eq('owner_id', sellerUserId);
    if (ownerIdError) {
      await undoOwnershipTransfer(homeId, sellerUserId, { claimId: undoClaimId, sellerOwnerId, sellerWasPrimary });
      throw unavailable();
    }
  }

  // 4. The seller stays in the home as a verified member, without the grants they had as its owner.
  try {
    await becomePlainMember(homeId, sellerUserId);
  } catch (err) {
    await undoOwnershipTransfer(homeId, sellerUserId, {
      claimId: undoClaimId, sellerOwnerId, sellerWasPrimary, restoreOwnerId: sellerHeldOwnerId,
    });
    throw unavailable();
  }

  // The transfer is done. What follows records and announces it.
  try {
    const notificationService = require('../services/notificationService');
    notificationService.createNotification({
      userId: buyerUserId,
      type: 'ownership_transfer_received',
      title: 'A home is being handed over to you',
      body: 'Show that you own it now, with the deed or a tax bill for example, and it is yours here.',
      // The buyer verifies ownership on the claim's evidence page (the web has
      // no /ownership page).
      link: `/homes/${homeId}/claim-owner/evidence?claimId=${claimId}`,
      metadata: { home_id: homeId, claim_id: claimId },
    });
  } catch (notifErr) {
    logger.warn('Failed to send transfer notification (non-fatal)', { error: notifErr.message });
  }

  // Activate claim window so other potential owners can also claim
  const { error: windowError } = await supabaseAdmin
    .from('Home')
    .update({
      security_state: 'claim_window',
      claim_window_ends_at: policy.getClaimWindowEndsAt().toISOString(),
      updated_at: now,
    })
    .eq('id', homeId);
  if (windowError) logger.error('Transfer claim window could not be opened', { homeId, error: windowError.message });

  await writeAuditLog(homeId, sellerUserId, 'TRANSFER_EXECUTED', null, null, {
    seller_user_id: sellerUserId,
    buyer_user_id: buyerUserId,
    buyer_email,
    claim_id: claimId,
    effective_date,
  });

  await recalculateHouseholdResolutionState(homeId);

  logger.info('Ownership transfer executed', { homeId, seller: sellerUserId, buyer: buyerUserId, claimId });

  if (claimCreated) {
    adminAlerts.notifyClaimToReview({
      claim: { id: claimId, home_id: homeId, claim_type: 'owner', method: 'invite', created_at: now },
      claimantUserId: buyerUserId,
    }).catch(() => {});
  }

  return { claimId, targetUserId: buyerUserId };
}


/**
 * Check and expire claim windows for homes (called as middleware on relevant routes).
 * Transitions claim_window → normal when the window has expired.
 */
async function checkAndExpireClaimWindow(homeId) {
  try {
    const { data: home } = await supabaseAdmin
      .from('Home')
      .select('security_state, claim_window_ends_at')
      .eq('id', homeId)
      .single();

    if (!home) return;
    if (home.security_state !== 'claim_window') return;
    if (!home.claim_window_ends_at) return;

    if (new Date(home.claim_window_ends_at) <= new Date()) {
      await supabaseAdmin
        .from('Home')
        .update({
          security_state: 'normal',
          updated_at: new Date().toISOString(),
        })
        .eq('id', homeId)
        .eq('security_state', 'claim_window'); // CAS-style guard

      logger.info('Claim window expired, transitioned to normal', { homeId });
    }
  } catch (err) {
    logger.warn('Failed to check claim window expiry (non-fatal)', { error: err.message, homeId });
  }
}


/**
 * Process constructive consent and expiration for pending quorum actions
 * (when someone reads the votes or the security settings, and hourly for
 * every home with a vote due, jobs/processQuorumActions.js, with no actor):
 * - All tiers: expire if expires_at is reached (an approved change that
 *   still isn't applied expires too)
 * - Tier 1-2: auto-approve if passive_approval_at is reached and no rejections
 * - Approved changes not applied yet: try again
 * Every state change is a compare-and-set. Failures are logged and leave the
 * votes as they are for the next read.
 */
async function processQuorumExpirations(homeId, actorUserId) {
  try {
    // A household removal vote settles by its own rules (homeRemovalVoteService.settleDue, from the hourly job).
    const { data: pendingActions, error } = await supabaseAdmin
      .from('HomeQuorumAction')
      .select('*, votes:HomeQuorumVote(vote)')
      .eq('home_id', homeId)
      .neq('action_type', 'REMOVE_MEMBER')
      .in('state', ['proposed', 'collecting_votes', 'approved']);

    if (error) {
      logger.warn('Failed to read quorum actions to settle (non-fatal)', { homeId, error: error.message });
      return;
    }
    if (!pendingActions || pendingActions.length === 0) return;

    const now = new Date();
    const nowIso = now.toISOString();

    for (const { votes = [], ...action } of pendingActions) {
      if (action.state === 'approved' && !quorumApplyDue(action, now.getTime())) continue;
      const rejections = (votes || []).filter(v => v.vote === 'reject').length;

      // Check hard expiration
      if (action.expires_at && new Date(action.expires_at) <= now) {
        const { data: expired, error: expireError } = await supabaseAdmin
          .from('HomeQuorumAction')
          .update({ state: 'expired', updated_at: nowIso })
          .eq('id', action.id)
          .eq('state', action.state)
          .eq('updated_at', action.updated_at)
          .select('id');

        if (expireError) {
          logger.warn('Quorum action could not be expired (non-fatal)', { homeId, actionId: action.id, error: expireError.message });
        } else if (expired?.length) {
          await writeAuditLog(homeId, actorUserId, 'QUORUM_ACTION_EXPIRED', 'HomeQuorumAction', action.id, {
            action_type: action.action_type,
          });
        }
        continue;
      }

      if (action.state === 'approved') {
        const outcome = await applyApprovedQuorumAction(homeId, action, actorUserId);
        if (!outcome.applied) logger.warn('Approved quorum action still not applied', { homeId, actionId: action.id, errorCode: outcome.code });
        continue;
      }

      // Check constructive consent (Tier 1-2 only)
      if (action.passive_approval_at && action.risk_tier <= 2) {
        if (new Date(action.passive_approval_at) <= now && rejections === 0) {
          const { data: approved, error: approveError } = await supabaseAdmin
            .from('HomeQuorumAction')
            .update({ state: 'approved', metadata: approvedQuorumMetadata(action, nowIso), updated_at: nowIso })
            .eq('id', action.id)
            .eq('state', action.state)
            .select('*');

          if (approveError) {
            logger.warn('Quorum action could not be auto-approved (non-fatal)', { homeId, actionId: action.id, error: approveError.message });
            continue;
          }
          if (!approved?.length) continue;

          await writeAuditLog(homeId, actorUserId, 'QUORUM_ACTION_AUTO_APPROVED', 'HomeQuorumAction', action.id, {
            action_type: action.action_type, reason: 'constructive_consent',
          });

          const outcome = await applyApprovedQuorumAction(homeId, approved[0], actorUserId, { claimed: true });
          if (!outcome.applied) logger.warn('Auto-approved quorum action not applied yet', { homeId, actionId: action.id, errorCode: outcome.code });
        }
      }
    }
  } catch (err) {
    logger.warn('Failed to process quorum expirations (non-fatal)', { error: err.message, homeId });
  }
}


// ============================================================
// POSTCARD VERIFICATION
// ============================================================

/**
 * May this user have a verification code mailed to this home?
 *
 * True when they already have a relationship with the home (occupancy, owner
 * row, or a filed residency/ownership claim), or when the home has no active
 * occupants at all — the cold-start case the postcard flow exists to serve.
 */
async function mayRequestPostcard(homeId, userId) {
  const access = await checkHomePermission(homeId, userId);
  if (access.readFailed) throw new Error('Postcard access could not be checked');
  if (access.hasAccess) return true;

  const { data: claim, error: claimError } = await supabaseAdmin
    .from('HomeOwnershipClaim')
    .select('id')
    .eq('home_id', homeId)
    .eq('claimant_user_id', userId)
    .in('state', ['draft', 'submitted', 'needs_more_info', 'pending_review', 'pending_challenge_window', 'approved'])
    .limit(1).maybeSingle();
  if (claimError) throw new Error('Postcard claim could not be checked');
  if (claim) return true;

  const { data: residency, error: residencyError } = await supabaseAdmin.from('HomeResidencyClaim')
    .select('id').eq('home_id', homeId).eq('user_id', userId).eq('status', 'pending').limit(1).maybeSingle();
  if (residencyError) throw new Error('Residency claim could not be checked');
  if (residency) return true;

  const { count, error: occupancyError } = await onlyResidents(supabaseAdmin
    .from('HomeOccupancy')
    .select('id', { count: 'exact', head: true })
    .eq('home_id', homeId));

  if (occupancyError || count == null) throw new Error('Postcard household could not be checked');
  return count === 0;
}


const postcardNoStore = (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); };
const postcardRequests = require('../services/homePostcardRequestService');
const { onlyResidents } = require('../utils/homeMailAccess');
const postalRecheckService = require('../services/addressValidation/postalRecheckService');
// "This wasn't me" (FASTVERIFY): while Pantopus looks into a card this person asked for here and someone at the
// address reported, and after it says the report was right, no other card goes to that address for them.
// The words are the reported card's own, so nothing says who reported it. No report, no hold: one small read. If the
// cases can't be read, the card waits (as homeFastCheckService does for the fast checks).
async function reportedCardHold(homeId, userId) {
  const open = await require('../services/addressValidation/addressReviewService').postcardReportOpen(homeId, userId).catch(() => true);
  return open ? { code: 'POSTCARD_NO_LONGER_AVAILABLE', message: require('../utils/homePostcardErrors').MESSAGES.POSTCARD_NO_LONGER_AVAILABLE } : null;
}
router.post('/:id/postcard-requests', postcardNoStore, verifyToken, homePostcardRequestLimiter, async (req, res) => {
  try {
    if (!req.body || Object.keys(req.body).some(key => !['request_id', 'address'].includes(key))) {
      return res.status(400).json({ code: 'POSTCARD_REQUEST_INVALID', error: 'Check the mailing address and apartment before continuing.' });
    }
    const postalHold = await postalRecheckService.holdForHome(req.params.id) || await reportedCardHold(req.params.id, req.user.id);
    if (postalHold) return res.status(409).json({ code: postalHold.code, error: postalHold.message });
    postcardRequests.send(res, await postcardRequests.submit({ homeId: req.params.id, actorId: req.user.id,
      requestId: req.body.request_id, address: req.body.address }));
  } catch (error) { postcardRequests.sendError(res, error); }
});
router.get('/:id/postcard-requests/:requestId', postcardNoStore, verifyToken, async (req, res) => {
  try { postcardRequests.send(res, await postcardRequests.read({ homeId: req.params.id, actorId: req.user.id, requestId: req.params.requestId })); }
  catch (error) { postcardRequests.sendError(res, error); }
});
router.post('/:id/postcard-requests/:requestId/cancel', postcardNoStore, verifyToken, async (req, res) => {
  try { postcardRequests.send(res, await postcardRequests.cancel({ homeId: req.params.id, actorId: req.user.id, requestId: req.params.requestId })); }
  catch (error) { postcardRequests.sendError(res, error); }
});
router.get('/:id/postcard-status', postcardNoStore, verifyToken, async (req, res) => {
  try {
    const status = await postcardRequests.current({ homeId: req.params.id, actorId: req.user.id });
    const postalHold = status.can_request
      ? await postalRecheckService.holdForHome(req.params.id) || await reportedCardHold(req.params.id, req.user.id) : null;
    res.status(200).json(postalRecheckService.applyHoldToPostcardStatus(status, postalHold));
  }
  catch (error) { postcardRequests.sendError(res, error); }
});

const postcardVerification = require('../services/homePostcardVerificationService');
// Letters from Pantopus: a proven address brings a welcome to its Home's mailbox (Mail tab, SRV-6).
const pantopusLetters = require('../services/pantopusLetters');
const postcardVerificationInput = req => ({ homeId: req.params.id, actorId: req.user.id,
  postcardId: req.params.postcardId, requestId: req.params.requestId || req.body?.request_id });
router.post('/:id/postcards/:postcardId/verifications', postcardNoStore, verifyToken, verificationAttemptLimiter, async (req, res) => {
  try {
    if (!req.body || Object.keys(req.body).some(key => !['request_id', 'code'].includes(key))) {
      return res.status(400).json({ code: 'POSTCARD_VERIFICATION_INVALID', error: 'Enter the code from this postcard and try again.' });
    }
    const result = await postcardVerification.submit({ ...postcardVerificationInput(req), code: req.body.code });
    // A proof beats a claim: anyone whose claim now steps back, and the person who proved it, are told.
    if (result.state === 'completed' && result.verification_status === 'verified') {
      void homeInstantClaimService.tellProofOverClaims({ homeId: result.home_id, provenUserId: req.user.id });
      // The address is proven: a letter welcomes them to this Home's mailbox (Mail tab, SRV-6).
      void pantopusLetters.ensureHomeLetter(req.user.id, { home_id: result.home_id });
    }
    postcardVerification.send(res, result);
  } catch (error) { postcardVerification.sendError(res, error); }
});
router.get('/:id/postcards/:postcardId/verifications/:requestId', postcardNoStore, verifyToken, async (req, res) => {
  try { postcardVerification.send(res, await postcardVerification.read(postcardVerificationInput(req))); }
  catch (error) { postcardVerification.sendError(res, error); }
});
router.post('/:id/postcards/:postcardId/verifications/:requestId/cancel', postcardNoStore, verifyToken, async (req, res) => {
  try { postcardVerification.send(res, await postcardVerification.cancel(postcardVerificationInput(req))); }
  catch (error) { postcardVerification.sendError(res, error); }
});

/** POST /:id/request-postcard — atomically admit one proof and preserve uncertain mail. */
router.post('/:id/request-postcard', postcardNoStore, verifyToken, postcardLimiter, async (req, res) => {
  try {
    if (!(await mayRequestPostcard(req.params.id, req.user.id))) {
      return res.status(403).json({ error: 'You do not have a pending claim on this home.' });
    }
    // The same holds as POST /:id/postcard-requests: a reported card stops further cards for this person here.
    const [addressHold, reportHold] = await Promise.all([
      postalRecheckService.holdForHome(req.params.id), reportedCardHold(req.params.id, req.user.id)]);
    const postalHold = addressHold || reportHold;
    if (postalHold) return res.status(409).json({ code: postalHold.code, error: postalHold.message });
    const result = await homePostcardService.request(req.params.id, req.user.id);
    return res.status(result.status).json(result.body);
  } catch (err) {
    logger.error('Request postcard failed', { error: err.message });
    return res.status(503).json({ error: 'Could not check postcard access. Please retry.' });
  }
});

/** GET /:id/postcard — own pending metadata only; never a code, hash or provider receipt. */
router.get('/:id/postcard', postcardNoStore, verifyToken, async (req, res) => {
  try {
    const result = await homePostcardService.status(req.params.id, req.user.id);
    return res.status(result.status).json(result.body);
  } catch (_err) {
    return res.status(503).json({ error: 'Could not check postcard status. Please retry.' });
  }
});

/**
 * POST /:id/verify-postcard - Verify a postcard code.
 * On success, upgrades the user's residency claim to verified
 * and creates a HomeOccupancy if one doesn't exist.
 */
const verifyPostcardSchema = Joi.object({
  code: Joi.string().min(6).max(8).pattern(/^[A-Z0-9]+$/i).required(),
});

router.post('/:id/verify-postcard', postcardNoStore, verifyToken, verificationAttemptLimiter, validate(verifyPostcardSchema), async (req, res) => {
  try {
    const homeId = req.params.id;
    const userId = req.user.id;
    const { code } = req.body;

    const result = await homePostcardService.confirm(homeId, userId, code);
    if (result.status !== 200 || result.reused) return res.status(result.status).json(result.body);
    const { occupancy, verification_status: verificationStatus } = result.body;
    const challengeWindowData = { challenge_window_ends_at: result.body.challenge_window_ends_at };
    const authorityCount = verificationStatus === 'provisional' ? 1 : 0;

    try {
      // Notify the user
      const notificationService = require('../services/notificationService');
      const { data: homeData } = await supabaseAdmin
        .from('Home')
        .select('name, address')
        .eq('id', homeId)
        .single();

      await notificationService.createNotification({
        userId,
        type: 'residency_approved',
        title: verificationStatus === 'verified' ? 'Welcome home!' : 'Verification received',
        body: verificationStatus === 'verified'
          ? `You've been verified at ${homeData?.name || homeData?.address || 'your home'} via mail code.`
          : `Your mail code was accepted at ${homeData?.name || homeData?.address || 'your home'}. Existing members have 7 days to review.`,
        icon: '🏡',
        link: `/homes/${homeId}/dashboard`,
        metadata: { home_id: homeId, method: 'postcard', verification_status: verificationStatus },
      });

      // If challenge window, notify authorities
      if (authorityCount > 0) {
        const { data: authorities } = await supabaseAdmin
          .from('HomeOccupancy')
          .select('user_id')
          .eq('home_id', homeId)
          .eq('is_active', true).or(notEndedYet())
          .in('role_base', ['owner', 'admin', 'manager']);

        // Household members see the person by the Local Profile name they show neighbors (services/chatPeople.js),
        // never their e-mail address.
        const userName = await nameFor((authorities || []).map((auth) => auth.user_id), userId, 'Pantopus member', { because: 'askingForAHome' });

        for (const auth of (authorities || [])) {
          await notificationService.createNotification({
            userId: auth.user_id,
            type: 'challenge_window_opened',
            title: 'New member pending review',
            body: `${userName} verified via mail code at ${homeData?.name || 'your home'}. You have 7 days to say if they don't live there. If nobody answers, they join and see only the overview and tasks until somebody says yes in Members.`,
            icon: '🔔',
            link: `/homes/${homeId}/members`,
            metadata: {
              home_id: homeId,
              new_user_id: userId,
              challenge_window_ends_at: challengeWindowData.challenge_window_ends_at,
            },
          });
        }
      }

    } catch (_notificationError) {
      logger.warn('Postcard verified but notification delivery failed', { homeId, userId });
    }
    // A proof beats a claim: anyone whose claim now steps back, and the person who proved it, are told.
    if (verificationStatus === 'verified') void homeInstantClaimService.tellProofOverClaims({ homeId, provenUserId: userId });
    // The address is proven: a letter welcomes them to this Home's mailbox (Mail tab, SRV-6).
    if (verificationStatus === 'verified') void pantopusLetters.ensureHomeLetter(userId, { home_id: homeId });

    res.json({
      message: verificationStatus === 'verified'
        ? 'Verification successful! You are now a verified member.'
        : 'Verification successful! Existing members have 7 days to review your access.',
      occupancy,
      verification_status: verificationStatus,
      challenge_window_ends_at: challengeWindowData.challenge_window_ends_at || null,
    });
  } catch (err) {
    logger.error('Verify postcard error', { error: err.message });
    res.status(500).json({ error: 'Failed to verify code' });
  }
});

module.exports = router;
// The hourly job settles owner votes nobody opened (jobs/processQuorumActions.js).
module.exports.processQuorumExpirations = processQuorumExpirations;
