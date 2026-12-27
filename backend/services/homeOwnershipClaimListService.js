/**
 * The caller's own ownership claims, as the claim waiting room and My Claims read them
 * (GET /api/homes/my-ownership-claims) and the assistant reports them. Internal states
 * are masked for the claimant (an opaque handshake), so nothing here says whether
 * anyone else claimed the same home.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const householdClaimConfig = require('../config/householdClaims');
const { isOpenForReview } = require('./homeClaimRoutingService');
const homeClaimIdentityService = require('./homeClaimIdentityService');
const { REJECTION_COOLDOWN_DAYS } = require('../utils/homeSecurityPolicy');
const { verifiedRows } = require('../utils/homePermissions');

/**
 * Opaque handshake: mask internal claim states for the claimant.
 */
function maskClaimState(state, claimPhaseV2 = null) {
  const useV2ReadPaths = householdClaimConfig.flags.v2ReadPaths;
  const phaseRequiresCompatibilityOverride = claimPhaseV2 === 'challenged' || claimPhaseV2 === 'expired';

  if ((useV2ReadPaths || phaseRequiresCompatibilityOverride) && ['initiated', 'evidence_submitted', 'under_review', 'challenged'].includes(claimPhaseV2)) {
    return 'under_review';
  }

  if ((useV2ReadPaths || phaseRequiresCompatibilityOverride) && claimPhaseV2 === 'verified') {
    return 'approved';
  }

  if ((useV2ReadPaths || phaseRequiresCompatibilityOverride) && (claimPhaseV2 === 'rejected' || claimPhaseV2 === 'expired')) {
    return 'rejected';
  }

  const terminalStates = {
    approved: 'approved',
    rejected: 'rejected',
    revoked: 'revoked',
  };
  return terminalStates[state] || 'under_review';
}

/**
 * What Pantopus asked for while the claim waits (Request info, POST /api/admin/claims/:id/review; household owners
 * can't ask): the reviewer's note, when, and when the first document came in after it. The status stays the masked
 * `under_review` older apps read. Null when nothing is asked.
 */
function infoRequest(claim, documentTimes) {
  if (claim.state !== 'needs_more_info' || !claim.reviewed_at) return null;
  const asked = Date.parse(claim.reviewed_at);
  const after = documentTimes.filter(time => Date.parse(time) > asked).sort((a, b) => Date.parse(a) - Date.parse(b));
  const note = typeof claim.review_note === 'string' && claim.review_note.trim() ? claim.review_note.trim() : null;
  return { note, requested_at: claim.reviewed_at, responded_at: after[0] || null };
}

const REFUSED_SHOWN_DAYS = 30;

/** Of these claims' homes, the ones where the person is known to live by now (a proof, not only a place in the household). */
async function livesThere(userId, claims) {
  const { data, error } = await supabaseAdmin.from('HomeOccupancy').select('*').eq('user_id', userId).eq('is_active', true)
    .in('home_id', claims.map(claim => claim.home_id));
  if (error) {
    logger.warn('Failed to read where a refused claimant lives', { errorCode: error.code });
    return new Set(claims.map(claim => claim.home_id)); // as before: not shown beside a home they have
  }
  const proven = await verifiedRows(data || []);
  return new Set((data || []).filter(proven).map(row => row.home_id));
}

/**
 * Homes where the person's latest claim was refused: what they claimed, when, and the reason a Pantopus reviewer gave
 * (the one in the notice they got; a household owner's note never reaches them). So My Homes can say it and offer to
 * send another document. Gone once they claim again, or after 30 days. Throws when the claims can't be read.
 */
async function listRefusedClaims(userId) {
  const { data, error } = await supabaseAdmin
    .from('HomeOwnershipClaim')
    .select('id, home_id, claim_type, state, claim_phase_v2, reviewed_at, created_at, updated_at, home:home_id ( address, address2, city, state )')
    .eq('claimant_user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  const latest = new Map();
  for (const claim of data || []) if (claim.home_id && !latest.has(claim.home_id)) latest.set(claim.home_id, claim);
  const since = Date.now() - REFUSED_SHOWN_DAYS * 86400000;
  const refused = [...latest.values()].filter(claim => claim.state === 'rejected' && Date.parse(claim.reviewed_at) > since);
  if (!refused.length) return [];
  const { data: receipts, error: receiptError } = await supabaseAdmin
    .from('HomeClaimReviewReceipt')
    .select('claim_id, note')
    .in('claim_id', refused.map(claim => claim.id))
    .eq('action', 'reject')
    .eq('platform_admin', true);
  if (receiptError) logger.warn('Failed to read why claims were refused', { errorCode: receiptError.code });
  const reasons = new Map((receipts || []).map(row => [row.claim_id, row.note?.trim() || null]));
  const lives = await livesThere(userId, refused);
  return refused.map(claim => ({
    id: claim.id,
    home_id: claim.home_id,
    claim_type: claim.claim_type,
    refused_at: claim.reviewed_at,
    reason: reasons.get(claim.id) || null,
    // A new claim here waits this long after a refusal (homeSecurityPolicy canSubmitOwnerClaim, canSubmitResidencyClaim).
    // They added the home themself or were let in, and still have no proof: living there doesn't settle this one.
    needs_proof: !lives.has(claim.home_id),
    can_claim_again_at: new Date(Date.parse(claim.updated_at) + REJECTION_COOLDOWN_DAYS * 86400000).toISOString(),
    home: claim.home ? {
      address: claim.home.address || null, address2: claim.home.address2 || null,
      city: claim.home.city || null, state: claim.home.state || null,
    } : null,
  }));
}

/** The claims `userId` made, newest first, with masked statuses. Throws when they can't be read. */
async function listOwnClaims(userId) {
  const { data, error } = await supabaseAdmin
    .from('HomeOwnershipClaim')
    .select('id, home_id, claim_type, state, claim_phase_v2, terminal_reason, merged_into_claim_id, expires_at, method, created_at, updated_at, reviewed_at, review_note, home:home_id ( address, address2, city, state )')
    .eq('claimant_user_id', userId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  const claims = (data || []).filter(claim => isOpenForReview(claim));

  // Whether each claim has documents, so a claim started from Add Home isn't
  // described as documents waiting for review, and when each came in. Unknown
  // (null) if unreadable. An identity check is not a document.
  let withEvidence = null;
  const uploadedAt = new Map();
  const claimIds = claims.map(c => c.id);
  if (claimIds.length) {
    const { data: evidence, error: evidenceError } = await supabaseAdmin
      .from('HomeVerificationEvidence')
      .select('claim_id, created_at')
      .in('claim_id', claimIds)
      .neq('evidence_type', 'idv');
    if (evidenceError) {
      logger.warn('Failed to read claim evidence presence', { error: evidenceError.message });
    } else {
      withEvidence = new Set((evidence || []).map(e => e.claim_id));
      for (const e of evidence || []) uploadedAt.set(e.claim_id, [...(uploadedAt.get(e.claim_id) || []), e.created_at]);
    }
  }

  // What each claim in review still needs before it can be approved (the claimant's
  // checklist). Unknown (null) if unreadable; the claims still list.
  let progress = null;
  const inReview = claims.filter(c => maskClaimState(c.state, c.claim_phase_v2) === 'under_review').map(c => c.id);
  if (inReview.length) {
    try {
      progress = await homeClaimIdentityService.progressFor(inReview);
    } catch (error) {
      logger.warn('Failed to read claim approval progress', { errorCode: error.code });
    }
  }

  // The claimed address is the one they entered, so their own claim can name it.
  return claims.map(c => ({
    id: c.id,
    home_id: c.home_id,
    claim_type: c.claim_type,
    method: c.method,
    status: maskClaimState(c.state, c.claim_phase_v2),
    has_evidence: withEvidence ? withEvidence.has(c.id) : null,
    approval: progress?.get(c.id)?.active ? homeClaimIdentityService.claimantApproval(progress.get(c.id)) : null,
    info_request: infoRequest(c, uploadedAt.get(c.id) || []),
    created_at: c.created_at,
    updated_at: c.updated_at,
    home: c.home ? {
      address: c.home.address || null, address2: c.home.address2 || null,
      city: c.home.city || null, state: c.home.state || null,
    } : null,
  }));
}

module.exports = { listOwnClaims, listRefusedClaims, maskClaimState };
