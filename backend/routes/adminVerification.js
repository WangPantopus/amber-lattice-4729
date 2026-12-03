/**
 * Admin Verification Queue Routes
 *
 * Platform admin endpoints for reviewing business verification evidence.
 * Mount at: app.use('/api/admin/verification', require('./routes/adminVerification'));
 *
 * Endpoints:
 *   GET  /queue                    — List pending verification evidence
 *   POST /:evidenceId/approve      — Approve evidence, upgrade business to document_verified
 *   POST /:evidenceId/reject       — Reject evidence
 */

const express = require('express');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const { requireAdmin } = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const { writeAuditLog } = require('../utils/businessPermissions');
const { calculateAndStoreCompleteness } = require('../utils/businessCompleteness');
const { feeOnApproval, grantVerifiedTypeFee } = require('../services/businessEntityService');
const stripeService = require('../stripe/stripeService');
const s3 = require('../services/s3Service');
const businessVerificationStorage = require('../services/businessVerificationStorage');
const { unverifiedSameNamePages } = require('../services/businessAddressService');
const notificationService = require('../services/notificationService');
// A business claim's code rows (fast business onboarding) are proved by the owner, never by a reviewer.
const { CLAIM_EVIDENCE_TYPES } = require('../services/businessClaim/evidence');
const { upgradeStatus } = require('../services/businessClaim/link');
const { kybNote } = require('../services/businessClaim/kyb');

// A reviewer opens each document through a short-lived link instead of a stored URL.
const DOCUMENT_LINK_SECONDS = 10 * 60;

// All routes require auth + admin role
router.use(verifyToken, requireAdmin);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


// ============================================================
// GET /queue — List pending verification evidence
// ============================================================

router.get('/queue', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);
    const offset = parseInt(req.query.offset, 10) || 0;

    const { data: evidence, error, count } = await supabaseAdmin
      .from('BusinessVerificationEvidence')
      .select(`
        id,
        business_user_id,
        evidence_type,
        file_id,
        status,
        metadata,
        created_at
      `, { count: 'exact' })
      .eq('status', 'pending')
      .not('evidence_type', 'in', `(${CLAIM_EVIDENCE_TYPES.join(',')})`)
      .order('created_at', { ascending: true })
      .range(offset, offset + limit - 1);

    if (error) {
      logger.error('Admin verification queue query failed', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch verification queue' });
    }

    // Fetch business info for each unique business_user_id
    const bizIds = [...new Set((evidence || []).map(e => e.business_user_id))];
    let businessMap = {};
    // Stripe's verified legal name where it differs from the business's own (read-only; services/businessClaim/kyb.js).
    const kybNotes = {};

    if (bizIds.length > 0) {
      // The type the business says it is, which approving verifies (it sets a reduced rate's fee).
      const [{ data: businesses }, { data: profiles }] = await Promise.all([
        supabaseAdmin
          .from('User')
          .select('id, username, name, profile_picture_url')
          .in('id', bizIds),
        supabaseAdmin
          .from('BusinessProfile')
          .select('business_user_id, business_type, attributes')
          .in('business_user_id', bizIds),
      ]);
      const typeById = Object.fromEntries((profiles || []).map(p => [p.business_user_id, p.business_type]));
      for (const p of (profiles || [])) kybNotes[p.business_user_id] = kybNote(p.attributes);

      for (const b of (businesses || [])) {
        businessMap[b.id] = {
          id: b.id,
          username: b.username,
          name: b.name,
          profile_picture_url: b.profile_picture_url,
          business_type: typeById[b.id] || null,
        };
      }
    }

    // The uploaded document behind each piece of evidence: only a live file the
    // business uploaded for verification gets a link.
    const fileIds = [...new Set((evidence || []).map(e => e.file_id).filter(Boolean))];
    const documentLinks = {};
    if (fileIds.length > 0) {
      const { data: files, error: filesErr } = await supabaseAdmin
        .from('File')
        .select('id, file_path, mime_type, file_context, is_deleted, metadata')
        .in('id', fileIds);
      if (filesErr) {
        logger.error('Admin verification queue file lookup failed', { error: filesErr.message });
      }
      for (const f of (files || [])) {
        if (f.is_deleted || f.file_context !== 'business_verification' || !f.file_path) continue;
        try {
          documentLinks[f.id] = {
            // New uploads sit in private storage; earlier ones are in the uploads bucket.
            url: businessVerificationStorage.isStored(f)
              ? await businessVerificationStorage.signedUrl(f, DOCUMENT_LINK_SECONDS)
              : await s3.getPresignedDownloadUrl(f.file_path, DOCUMENT_LINK_SECONDS),
            mime_type: f.mime_type || null,
          };
        } catch (linkErr) {
          logger.warn('Admin verification document link failed', { fileId: f.id, error: linkErr.message });
        }
      }
    }

    // Pages Pantopus hasn't verified that carry the business's name at one of its addresses. Approving the
    // document makes this business the one that keeps the name there, so the reviewer sees who else uses it.
    const sameNamePages = {};
    await Promise.all(bizIds.map(async (bizId) => {
      sameNamePages[bizId] = await unverifiedSameNamePages(bizId, businessMap[bizId]?.name);
    }));

    const items = (evidence || []).map(e => ({
      id: e.id,
      business_user_id: e.business_user_id,
      business: businessMap[e.business_user_id] || null,
      evidence_type: e.evidence_type,
      file_id: e.file_id,
      document_url: documentLinks[e.file_id]?.url || null,
      document_mime_type: documentLinks[e.file_id]?.mime_type || null,
      // The platform fee approving this document sets for the business, or null when it sets none.
      fee_on_approval_pct: feeOnApproval(businessMap[e.business_user_id]?.business_type, e.evidence_type),
      same_name_pages: sameNamePages[e.business_user_id] || [],
      kyb_note: kybNotes[e.business_user_id] || null,
      metadata: e.metadata,
      created_at: e.created_at,
    }));

    res.json({
      items,
      total: count || 0,
      limit,
      offset,
    });
  } catch (err) {
    logger.error('Admin verification queue error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch verification queue' });
  }
});


// ============================================================
// GET /stripe-name-checks — Businesses whose Stripe-verified legal name differs from their own
// ============================================================

// Read-only: a note for a reviewer to look into (plan §4, the Stripe Connect cross-check). Nothing here approves,
// rejects or changes a business; the note clears itself when the names agree again.
router.get('/stripe-name-checks', async (req, res) => {
  try {
    const { data: profiles, error } = await supabaseAdmin
      .from('BusinessProfile')
      .select('business_user_id, attributes')
      .not('attributes->claim->kyb', 'is', null)
      .limit(100);
    if (error) throw error;
    const notes = (profiles || []).map((p) => ({ business_user_id: p.business_user_id, note: kybNote(p.attributes) }))
      .filter((n) => n.note);
    const ids = notes.map((n) => n.business_user_id);
    const { data: users, error: usersError } = ids.length
      ? await supabaseAdmin.from('User').select('id, name, username').in('id', ids)
      : { data: [], error: null };
    if (usersError) throw usersError;
    const byId = Object.fromEntries((users || []).map((u) => [u.id, u]));
    const items = notes.map((n) => ({
      business_user_id: n.business_user_id,
      business: byId[n.business_user_id]
        ? { id: n.business_user_id, name: byId[n.business_user_id].name, username: byId[n.business_user_id].username }
        : null,
      ...n.note,
    })).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    res.json({ items });
  } catch (err) {
    logger.error('Admin Stripe name checks error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch Stripe name checks' });
  }
});


// ============================================================
// POST /:evidenceId/approve — Approve evidence
// ============================================================

router.post('/:evidenceId/approve', async (req, res) => {
  try {
    const { evidenceId } = req.params;
    const adminUserId = req.user.id;
    const { notes } = req.body;

    if (!UUID_REGEX.test(evidenceId)) {
      return res.status(400).json({ error: 'Invalid evidence ID' });
    }

    const result = await reviewEvidence(evidenceId, 'approved', adminUserId, notes);
    if (result.error) {
      return res.status(result.status).json({ error: result.error });
    }

    res.json(result.data);
  } catch (err) {
    logger.error('Admin approve evidence error', { error: err.message });
    res.status(500).json({ error: 'Failed to approve evidence' });
  }
});


// ============================================================
// POST /:evidenceId/reject — Reject evidence
// ============================================================

router.post('/:evidenceId/reject', async (req, res) => {
  try {
    const { evidenceId } = req.params;
    const adminUserId = req.user.id;
    const { notes } = req.body;

    if (!UUID_REGEX.test(evidenceId)) {
      return res.status(400).json({ error: 'Invalid evidence ID' });
    }

    const result = await reviewEvidence(evidenceId, 'rejected', adminUserId, notes);
    if (result.error) {
      return res.status(result.status).json({ error: result.error });
    }

    res.json(result.data);
  } catch (err) {
    logger.error('Admin reject evidence error', { error: err.message });
    res.status(500).json({ error: 'Failed to reject evidence' });
  }
});


// ============================================================
// Shared review logic
// ============================================================

// The business's owners hear the decision (a turn-down with the reviewer's note). Best effort: the review stands.
async function tellBusinessOwners(businessId, decision, notes, nonprofit) {
  try {
    const { data: business } = await supabaseAdmin.from('User').select('name, username').eq('id', businessId).maybeSingle();
    await notificationService.notifyBusinessVerificationDecision({ businessId, businessName: business?.name || business?.username,
      approved: decision === 'approved', note: notes, nonprofit });
  } catch (err) {
    logger.warn('Business verification notice failed after review', { businessId, error: err.message });
  }
}

async function reviewEvidence(evidenceId, decision, adminUserId, notes) {
  // Fetch evidence row
  const { data: evidence, error: fetchErr } = await supabaseAdmin
    .from('BusinessVerificationEvidence')
    .select('id, business_user_id, status, evidence_type')
    .eq('id', evidenceId)
    .single();

  if (fetchErr || !evidence || CLAIM_EVIDENCE_TYPES.includes(evidence.evidence_type)) {
    return { error: 'Evidence not found', status: 404 };
  }

  if (evidence.status !== 'pending') {
    return { error: `Evidence has already been ${evidence.status}`, status: 400 };
  }

  const businessId = evidence.business_user_id;
  const now = new Date().toISOString();

  // Update evidence status
  const { error: updateErr } = await supabaseAdmin
    .from('BusinessVerificationEvidence')
    .update({
      status: decision,
      reviewed_at: now,
      reviewed_by: adminUserId,
      reviewer_notes: notes || null,
    })
    .eq('id', evidenceId);

  if (updateErr) {
    logger.error('Error updating evidence status', { error: updateErr.message, evidenceId });
    return { error: 'Failed to update evidence', status: 500 };
  }

  let verificationStatus = null;
  let nonprofitVerified = false;

  if (decision === 'approved') {
    // Upgrade business verification status to document_verified (bi3, which the apps' verified mark reads). A
    // business already government_verified (a registry phone proof) stays so.
    try {
      verificationStatus = (await upgradeStatus(businessId, 'document_verified', adminUserId)).verification_status;
    } catch (profileErr) {
      logger.error('Error updating profile verification after admin review', { error: profileErr.message, businessId });
      verificationStatus = 'document_verified';
    }

    // The business is now verified as the type it has: one that earns a reduced rate gets it (a nonprofit's 0%
    // needs its EIN or tax-exempt letter).
    try {
      await grantVerifiedTypeFee(businessId, evidence.evidence_type, adminUserId);
    } catch (feeErr) {
      logger.error('Verified type fee not set after admin review', { error: feeErr.message, businessId });
    }

    // Nonprofit EIN/tax-exempt approval: clear awaiting flag
    if (evidence.evidence_type === 'ein_verification' || evidence.evidence_type === 'tax_exempt_letter') {
      const { data: bizProfile } = await supabaseAdmin
        .from('BusinessProfile')
        .select('business_type, attributes')
        .eq('business_user_id', businessId)
        .maybeSingle();

      if (bizProfile?.business_type === 'nonprofit_501c3') {
        // Clear awaiting_nonprofit_verification flag
        const attrs = bizProfile.attributes || {};
        delete attrs.awaiting_nonprofit_verification;
        await supabaseAdmin
          .from('BusinessProfile')
          .update({ attributes: attrs, updated_at: now })
          .eq('business_user_id', businessId);

        // The owners' notice below says the nonprofit status and the 0% fee.
        nonprofitVerified = true;

        logger.info('Nonprofit EIN approved: fee set to 0%, awaiting flag cleared', { businessId });
      }
    }

    calculateAndStoreCompleteness(businessId).catch((err) => {
      logger.error('Post-admin-review completeness calculation failed', { businessId, error: err.message });
    });
  } else {
    // Fetch current status for response
    const { data: profile } = await supabaseAdmin
      .from('BusinessProfile')
      .select('verification_status')
      .eq('business_user_id', businessId)
      .single();
    verificationStatus = profile?.verification_status || 'unverified';
  }

  await writeAuditLog(businessId, adminUserId, 'admin_review_verification', 'BusinessVerificationEvidence', evidenceId, {
    evidence_id: evidenceId,
    evidence_type: evidence.evidence_type,
    decision,
    notes: notes || null,
  });

  await tellBusinessOwners(businessId, decision, notes, nonprofitVerified);

  return {
    data: {
      verification_status: verificationStatus,
      evidence_status: decision,
    },
  };
}


// ============================================================
// GET /businesses/:businessId/fee-override — Get current fee override
// ============================================================

router.get('/businesses/:businessId/fee-override', async (req, res) => {
  try {
    const { businessId } = req.params;

    if (!UUID_REGEX.test(businessId)) {
      return res.status(400).json({ error: 'Invalid business ID' });
    }

    const { data: profile, error } = await supabaseAdmin
      .from('BusinessProfile')
      .select('fee_override_pct')
      .eq('business_user_id', businessId)
      .maybeSingle();

    if (error) {
      logger.error('Admin get fee override error', { error: error.message, businessId });
      return res.status(500).json({ error: 'Failed to fetch fee override' });
    }

    if (!profile) {
      return res.status(404).json({ error: 'Business profile not found' });
    }

    res.json({
      business_user_id: businessId,
      fee_override_pct: profile.fee_override_pct,
      // What payments are priced at: a reduced rate applies only once the business's type is verified.
      effective_fee_pct: await stripeService.getEffectiveFeeRate(businessId),
    });
  } catch (err) {
    logger.error('Admin get fee override error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch fee override' });
  }
});


// ============================================================
// PATCH /businesses/:businessId/fee-override — Set or clear fee override
// ============================================================

router.patch('/businesses/:businessId/fee-override', async (req, res) => {
  try {
    const { businessId } = req.params;
    const adminUserId = req.user.id;

    if (!UUID_REGEX.test(businessId)) {
      return res.status(400).json({ error: 'Invalid business ID' });
    }

    const { fee_override_pct } = req.body;

    // Validate: must be null (reset to default) or a number 0-100
    if (fee_override_pct !== null && fee_override_pct !== undefined) {
      const pct = Number(fee_override_pct);
      if (isNaN(pct) || pct < 0 || pct > 100) {
        return res.status(400).json({ error: 'fee_override_pct must be null or a number between 0 and 100' });
      }
    }

    const newValue = fee_override_pct === null || fee_override_pct === undefined ? null : Number(fee_override_pct);

    const { error: updateErr } = await supabaseAdmin
      .from('BusinessProfile')
      .update({
        fee_override_pct: newValue,
        updated_at: new Date().toISOString(),
      })
      .eq('business_user_id', businessId);

    if (updateErr) {
      logger.error('Admin set fee override error', { error: updateErr.message, businessId });
      return res.status(500).json({ error: 'Failed to update fee override' });
    }

    await writeAuditLog(businessId, adminUserId, 'set_fee_override', 'BusinessProfile', businessId, {
      fee_override_pct: newValue,
    });

    res.json({
      message: newValue !== null ? `Fee override set to ${newValue}%` : 'Fee override cleared (using platform default)',
      business_user_id: businessId,
      fee_override_pct: newValue,
      effective_fee_pct: await stripeService.getEffectiveFeeRate(businessId),
    });
  } catch (err) {
    logger.error('Admin set fee override error', { error: err.message });
    res.status(500).json({ error: 'Failed to update fee override' });
  }
});


module.exports = router;
