/**
 * Business Verification Routes
 *
 * Self-attestation, evidence upload, status, and review endpoints.
 * Mount at: app.use('/api/businesses', require('./routes/businessVerification'));
 *
 * Endpoints:
 *   POST /:businessId/verify/self-attest       — Self-attest business identity
 *   POST /:businessId/verify/upload-evidence    — Upload verification evidence
 *   GET  /:businessId/verify/status             — Get verification status + history
 *   POST /:businessId/verify/review             — Review pending evidence (platform admin only)
 */

const express = require('express');
const { createHash } = require('crypto');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const {
  checkBusinessPermission,
  writeAuditLog,
} = require('../utils/businessPermissions');
const { calculateAndStoreCompleteness } = require('../utils/businessCompleteness');
const { VERIFICATION_RANK } = require('../utils/businessConstants');
const { grantVerifiedTypeFee } = require('../services/businessEntityService');
const { requireAdmin } = require('../middleware/verifyToken');
// A business claim's code rows (fast business onboarding) are not documents: no reviewer approves them, and they
// don't count as a document waiting for review (GET /:businessId/claim/status lists them).
const { CLAIM_EVIDENCE_TYPES } = require('../services/businessClaim/evidence');
const { upgradeStatus } = require('../services/businessClaim/link');

const VALID_EVIDENCE_TYPES = ['business_license', 'ein_letter', 'utility_bill', 'state_registration', 'ein_verification', 'tax_exempt_letter'];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


// ============================================================
// POST /:businessId/verify/self-attest
// ============================================================

router.post('/:businessId/verify/self-attest', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'profile.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit profile' });
    }

    const { legal_name, address_confirmed } = req.body;

    // Validation
    if (!legal_name || typeof legal_name !== 'string' || legal_name.trim().length === 0) {
      return res.status(400).json({ error: 'legal_name is required and must be a non-empty string' });
    }
    if (address_confirmed !== true) {
      return res.status(400).json({ error: 'address_confirmed must be true' });
    }

    // Pre-check: require at least one active geocoded location
    const { count: locationCount } = await supabaseAdmin
      .from('BusinessLocation')
      .select('id', { count: 'exact', head: true })
      .eq('business_user_id', businessId)
      .eq('is_active', true)
      .not('location', 'is', null);

    if (!locationCount || locationCount === 0) {
      return res.status(400).json({
        error: 'At least one verified location is required before self-attestation',
        code: 'NO_VERIFIED_LOCATION',
      });
    }

    // Check current verification status
    const { data: profile } = await supabaseAdmin
      .from('BusinessProfile')
      .select('verification_status')
      .eq('business_user_id', businessId)
      .single();

    const currentStatus = profile?.verification_status || 'unverified';

    // Idempotent: if already self_attested or higher, return current status
    if (VERIFICATION_RANK[currentStatus] >= VERIFICATION_RANK.self_attested) {
      return res.status(200).json({
        verification_status: currentStatus,
        message: 'Business is already verified at this level or higher',
      });
    }

    // Upsert BusinessPrivate.legal_name
    const { data: existingPrivate } = await supabaseAdmin
      .from('BusinessPrivate')
      .select('business_user_id')
      .eq('business_user_id', businessId)
      .maybeSingle();

    if (existingPrivate) {
      await supabaseAdmin
        .from('BusinessPrivate')
        .update({ legal_name: legal_name.trim(), updated_at: new Date().toISOString() })
        .eq('business_user_id', businessId);
    } else {
      await supabaseAdmin
        .from('BusinessPrivate')
        .insert({ business_user_id: businessId, legal_name: legal_name.trim() });
    }

    // Insert evidence record
    const now = new Date().toISOString();
    const { data: evidence, error: evidenceErr } = await supabaseAdmin
      .from('BusinessVerificationEvidence')
      .insert({
        business_user_id: businessId,
        evidence_type: 'self_attestation',
        status: 'approved',
        metadata: {
          legal_name: legal_name.trim(),
          address_confirmed,
          attested_at: now,
        },
        reviewed_at: now,
        reviewed_by: userId,
      })
      .select()
      .single();

    if (evidenceErr) {
      logger.error('Error inserting self-attestation evidence', { error: evidenceErr.message, businessId });
      return res.status(500).json({ error: 'Failed to save attestation' });
    }

    // Update profile verification status
    const { error: profileErr } = await supabaseAdmin
      .from('BusinessProfile')
      .update({
        verification_status: 'self_attested',
        verification_tier: 'self_attested',
        updated_at: now,
      })
      .eq('business_user_id', businessId);

    if (profileErr) {
      logger.error('Error updating verification status', { error: profileErr.message, businessId });
      return res.status(500).json({ error: 'Failed to update verification status' });
    }

    // Recalculate completeness
    calculateAndStoreCompleteness(businessId).catch((err) => {
      logger.error('Post-self-attest completeness calculation failed', { businessId, error: err.message });
    });

    await writeAuditLog(businessId, userId, 'self_attest', 'BusinessVerificationEvidence', evidence.id, {
      legal_name: legal_name.trim(),
      address_confirmed,
    });

    res.status(200).json({
      verification_status: 'self_attested',
      message: 'Business self-attestation complete',
    });
  } catch (err) {
    logger.error('Self-attest error', { error: err.message, businessId: req.params.businessId });
    res.status(500).json({ error: 'Failed to process self-attestation' });
  }
});


// ============================================================
// POST /:businessId/verify/upload-evidence
// ============================================================

router.post('/:businessId/verify/upload-evidence', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId, 'profile.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No permission to edit profile' });
    }

    const { evidence_type, file_id } = req.body;

    // Validation
    if (!evidence_type || !VALID_EVIDENCE_TYPES.includes(evidence_type)) {
      return res.status(400).json({
        error: `evidence_type must be one of: ${VALID_EVIDENCE_TYPES.join(', ')}`,
      });
    }
    if (!file_id || typeof file_id !== 'string' || !UUID_REGEX.test(file_id)) {
      return res.status(400).json({ error: 'file_id must be a valid UUID' });
    }

    // The document must be one this caller uploaded for verification, so a
    // business can't put someone else's file in front of reviewers.
    const { data: evidenceFile, error: fileErr } = await supabaseAdmin
      .from('File')
      .select('id, user_id, file_context, is_deleted')
      .eq('id', file_id)
      .maybeSingle();

    if (fileErr) {
      logger.error('Error reading verification evidence file', { error: fileErr.message, businessId });
      return res.status(500).json({ error: 'Failed to submit evidence' });
    }
    if (!evidenceFile || evidenceFile.user_id !== userId || evidenceFile.is_deleted
      || evidenceFile.file_context !== 'business_verification') {
      return res.status(400).json({ error: 'file_id must be a verification document you uploaded' });
    }

    const reply = (evidence) => res.status(201).json({
      evidence_id: evidence.id,
      status: evidence.status,
      message: 'Evidence submitted for review',
    });
    // Recover a committed registration, including one reviewed before retry.
    // File ownership and current business access are still checked above.
    const { data: existingEvidence, error: existingErr } = await supabaseAdmin
      .from('BusinessVerificationEvidence')
      .select('id, status')
      .eq('business_user_id', businessId)
      .eq('evidence_type', evidence_type)
      .eq('file_id', file_id)
      .limit(1)
      .maybeSingle();
    if (existingErr) return res.status(500).json({ error: 'Failed to submit evidence' });
    if (existingEvidence) return reply(existingEvidence);

    // A different document must still wait for the current review.
    const { data: pendingEvidence, error: pendingErr } = await supabaseAdmin
      .from('BusinessVerificationEvidence')
      .select('id, file_id, status')
      .eq('business_user_id', businessId)
      .eq('evidence_type', evidence_type)
      .eq('status', 'pending')
      .limit(1)
      .maybeSingle();

    if (pendingErr) return res.status(500).json({ error: 'Failed to submit evidence' });
    if (pendingEvidence) {
      if (pendingEvidence.file_id?.toLowerCase() === file_id.toLowerCase()) return reply(pendingEvidence);
      return res.status(409).json({
        error: 'Evidence of this type is already pending review',
        code: 'DUPLICATE_PENDING',
      });
    }

    // Check for already-approved evidence of same type
    const { data: approvedEvidence, error: approvedErr } = await supabaseAdmin
      .from('BusinessVerificationEvidence')
      .select('id, file_id, status')
      .eq('business_user_id', businessId)
      .eq('evidence_type', evidence_type)
      .eq('status', 'approved')
      .limit(1)
      .maybeSingle();

    if (approvedErr) return res.status(500).json({ error: 'Failed to submit evidence' });
    if (approvedEvidence) {
      if (approvedEvidence.file_id?.toLowerCase() === file_id.toLowerCase()) return reply(approvedEvidence);
      return res.status(409).json({
        error: 'This evidence type has already been verified',
        code: 'ALREADY_VERIFIED',
      });
    }

    // The existing primary key arbitrates overlapping copies of this same
    // registration. Existing historical rows are recovered by the read above.
    const hex = createHash('sha256').update(JSON.stringify([
      businessId.toLowerCase(), evidence_type, file_id.toLowerCase(),
    ])).digest('hex').slice(0, 32);
    const evidenceId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    const { data: evidence, error: insertErr } = await supabaseAdmin
      .from('BusinessVerificationEvidence')
      .upsert({
        id: evidenceId,
        business_user_id: businessId,
        evidence_type,
        file_id,
        status: 'pending',
      }, { onConflict: 'id', ignoreDuplicates: true })
      .select()
      .maybeSingle();

    if (insertErr) {
      logger.error('Error inserting verification evidence', { error: insertErr.message, businessId });
      return res.status(500).json({ error: 'Failed to submit evidence' });
    }

    if (!evidence) {
      const { data: winner, error: winnerErr } = await supabaseAdmin
        .from('BusinessVerificationEvidence').select('id, status').eq('id', evidenceId).single();
      if (winnerErr || !winner) return res.status(500).json({ error: 'Failed to submit evidence' });
      return reply(winner);
    }

    await writeAuditLog(businessId, userId, 'upload_verification_evidence', 'BusinessVerificationEvidence', evidence.id, {
      evidence_type,
    });

    return reply(evidence);
  } catch (err) {
    logger.error('Upload evidence error', { error: err.message, businessId: req.params.businessId });
    res.status(500).json({ error: 'Failed to submit evidence' });
  }
});


// ============================================================
// GET /:businessId/verify/status
// ============================================================

router.get('/:businessId/verify/status', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const access = await checkBusinessPermission(businessId, userId);
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'No access to this business' });
    }

    const [{ data: profile }, { data: evidenceRows }, { count: geocodedLocationCount }] = await Promise.all([
      supabaseAdmin
        .from('BusinessProfile')
        .select('verification_status, verification_tier, verified_at, business_type, attributes')
        .eq('business_user_id', businessId)
        .single(),
      supabaseAdmin
        .from('BusinessVerificationEvidence')
        .select('id, evidence_type, status, created_at, reviewed_at')
        .eq('business_user_id', businessId)
        .not('evidence_type', 'in', `(${CLAIM_EVIDENCE_TYPES.join(',')})`)
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('BusinessLocation')
        .select('id', { count: 'exact', head: true })
        .eq('business_user_id', businessId)
        .eq('is_active', true)
        .not('location', 'is', null),
    ]);

    const verificationStatus = profile?.verification_status || 'unverified';
    const evidence = (evidenceRows || []).map((r) => ({
      id: r.id,
      type: r.evidence_type,
      status: r.status,
      created_at: r.created_at,
      reviewed_at: r.reviewed_at,
    }));

    const hasPending = evidence.some((e) => e.status === 'pending');
    const hasGeocodedLocation = (geocodedLocationCount || 0) > 0;
    const canSelfAttest = verificationStatus === 'unverified' && hasGeocodedLocation;

    const response = {
      verification_status: verificationStatus,
      verification_tier: profile?.verification_tier || 'unverified',
      verified_at: profile?.verified_at || null,
      evidence,
      can_self_attest: canSelfAttest,
      can_self_attest_reason: !canSelfAttest && verificationStatus === 'unverified' && !hasGeocodedLocation
        ? 'At least one geocoded location is required' : undefined,
      can_upload_evidence: verificationStatus !== 'government_verified' && !hasPending,
    };

    // Nonprofit 501(c)(3) verification section
    if (profile?.business_type === 'nonprofit_501c3') {
      const einEvidence = evidence.filter(
        (e) => e.type === 'ein_verification' || e.type === 'tax_exempt_letter'
      );
      const einApproved = einEvidence.some((e) => e.status === 'approved');
      const einPending = einEvidence.some((e) => e.status === 'pending');
      const awaitingVerification = !!(profile.attributes?.awaiting_nonprofit_verification);

      response.nonprofit_verification = {
        ein_submitted: einEvidence.length > 0,
        ein_approved: einApproved,
        ein_pending: einPending,
        awaiting_verification: awaitingVerification,
        evidence: einEvidence,
      };
    }

    res.json(response);
  } catch (err) {
    logger.error('Verification status error', { error: err.message, businessId: req.params.businessId });
    res.status(500).json({ error: 'Failed to fetch verification status' });
  }
});


// ============================================================
// POST /:businessId/verify/review
// ============================================================

router.post('/:businessId/verify/review', verifyToken, requireAdmin, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;

    const { evidence_id, decision, notes } = req.body;

    // Validation
    if (!evidence_id || typeof evidence_id !== 'string' || !UUID_REGEX.test(evidence_id)) {
      return res.status(400).json({ error: 'evidence_id must be a valid UUID' });
    }
    if (!decision || !['approved', 'rejected'].includes(decision)) {
      return res.status(400).json({ error: "decision must be 'approved' or 'rejected'" });
    }

    // Fetch evidence row
    const { data: evidence, error: fetchErr } = await supabaseAdmin
      .from('BusinessVerificationEvidence')
      .select('id, business_user_id, evidence_type, status')
      .eq('id', evidence_id)
      .single();

    if (fetchErr || !evidence || CLAIM_EVIDENCE_TYPES.includes(evidence.evidence_type)) {
      return res.status(404).json({ error: 'Evidence not found' });
    }

    if (evidence.business_user_id !== businessId) {
      return res.status(403).json({ error: 'Evidence does not belong to this business' });
    }

    if (evidence.status !== 'pending') {
      return res.status(400).json({ error: `Evidence has already been ${evidence.status}` });
    }

    // Update evidence
    const now = new Date().toISOString();
    const { error: updateErr } = await supabaseAdmin
      .from('BusinessVerificationEvidence')
      .update({
        status: decision,
        reviewed_at: now,
        reviewed_by: userId,
        reviewer_notes: notes || null,
      })
      .eq('id', evidence_id);

    if (updateErr) {
      logger.error('Error updating evidence status', { error: updateErr.message, evidence_id });
      return res.status(500).json({ error: 'Failed to review evidence' });
    }

    let currentVerificationStatus = null;

    // If approved, upgrade verification status (bi3, which the apps' verified mark reads). A business already
    // government_verified (a registry phone proof) stays so.
    if (decision === 'approved') {
      try {
        currentVerificationStatus = (await upgradeStatus(businessId, 'document_verified', userId)).verification_status;
      } catch (profileErr) {
        logger.error('Error updating profile verification after review', { error: profileErr.message, businessId });
        // Nobody is told "approved" while the business isn't: the review goes back to waiting, to be made again.
        const { error: backErr } = await supabaseAdmin.from('BusinessVerificationEvidence')
          .update({ status: 'pending', reviewed_at: null, reviewed_by: null, reviewer_notes: null }).eq('id', evidence_id);
        if (backErr) logger.error('Review not put back', { error: backErr.message, evidence_id });
        return res.status(503).json({ error: "The approval couldn't be saved just now. Please try again." });
      }

      // Verified as the type it has: one that earns a reduced rate gets it.
      try {
        await grantVerifiedTypeFee(businessId, evidence.evidence_type, userId);
      } catch (feeErr) {
        logger.error('Verified type fee not set after review', { error: feeErr.message, businessId });
      }

      calculateAndStoreCompleteness(businessId).catch((err) => {
        logger.error('Post-review completeness calculation failed', { businessId, error: err.message });
      });
    } else {
      // Fetch current status for response
      const { data: profile } = await supabaseAdmin
        .from('BusinessProfile')
        .select('verification_status')
        .eq('business_user_id', businessId)
        .single();
      currentVerificationStatus = profile?.verification_status || 'unverified';
    }

    await writeAuditLog(businessId, userId, 'review_verification', 'BusinessVerificationEvidence', evidence_id, {
      evidence_id,
      decision,
      notes: notes || null,
    });

    // The business's owners hear the decision (a turn-down with the reviewer's note). Best effort: the review stands.
    try {
      const { data: business } = await supabaseAdmin.from('User').select('name, username').eq('id', businessId).maybeSingle();
      await require('../services/notificationService').notifyBusinessVerificationDecision({ businessId,
        businessName: business?.name || business?.username, approved: decision === 'approved', note: notes });
    } catch (notifyErr) {
      logger.warn('Business verification notice failed after review', { businessId, error: notifyErr.message });
    }

    res.status(200).json({
      verification_status: currentVerificationStatus,
      evidence_status: decision,
    });
  } catch (err) {
    logger.error('Review verification error', { error: err.message, businessId: req.params.businessId });
    res.status(500).json({ error: 'Failed to review evidence' });
  }
});


module.exports = router;
