// ============================================================
// HOME OWNERSHIP ENDPOINTS
// Claims, owners, security settings, quorum, disputes
// ============================================================

import { get, post, del, patch } from '../client';
import type { OwnerCheck } from './homeVerify';

// ============================================================
// TYPES
// ============================================================

export type OwnerVerificationTier = 'weak' | 'standard' | 'strong' | 'legal';
export type OwnerStatus = 'pending' | 'verified' | 'disputed' | 'revoked';
export type ClaimState = 'under_review' | 'approved' | 'rejected' | 'revoked';
export type ClaimPhaseV2 =
  | 'initiated'
  | 'evidence_submitted'
  | 'under_review'
  | 'verified'
  | 'challenged'
  | 'withdrawn'
  | 'expired'
  | 'merged_into_household'
  | 'rejected';
export type ClaimRoutingClassification = 'standalone_claim' | 'parallel_claim' | 'challenge_claim' | 'merge_candidate';
export type SecurityState = 'normal' | 'claim_window' | 'review_required' | 'disputed' | 'frozen' | 'frozen_silent';
export type TenureMode = 'unknown' | 'owner_occupied' | 'rental' | 'managed_property';
export type PrivacyMaskLevel = 'normal' | 'high' | 'invite_only_discovery';
export type MemberAttachPolicy = 'open_invite' | 'admin_approval' | 'verified_only';
export type OwnerClaimPolicy = 'open' | 'review_required';
export type HouseholdResolutionState = 'unclaimed' | 'pending_single_claim' | 'contested' | 'verified_household' | 'disputed';

export interface HomeOwner {
  id: string;
  subject_type: 'user' | 'business' | 'trust';
  subject_id: string;
  owner_status: OwnerStatus;
  is_primary_owner: boolean;
  added_via: string;
  verification_tier: OwnerVerificationTier;
  created_at: string;
  updated_at: string;
  user?: {
    id: string;
    username: string;
    name: string;
    profile_picture_url?: string | null;
  } | null;
}

export interface OwnershipClaim {
  id: string;
  home_id: string;
  claim_type: string;
  method: string;
  status: ClaimState;
  claim_phase_v2?: ClaimPhaseV2 | null;
  routing_classification?: ClaimRoutingClassification | null;
  /** Whether any documents are attached; null when the server couldn't tell. */
  has_evidence?: boolean | null;
  /** What a claim in review still needs before it can be approved; null otherwise or when unknown. */
  approval?: ClaimApprovalProgress | null;
  /** An owner claim's ID and title check (VERIFY2), before `approval`; absent while `home_verify_v2` is off. */
  owner?: OwnerCheck | null;
  /** What a Pantopus reviewer asked for (Request info) while the claim waits; null when nothing is asked. */
  info_request?: ClaimInfoRequest | null;
  /** The address the person claimed (their own entry), on GET /api/homes/my-ownership-claims. */
  home?: { address: string | null; address2: string | null; city: string | null; state: string | null } | null;
  created_at: string;
  updated_at: string;
}

/** Your latest claim on a home, when it was refused: what you claimed and the reason Pantopus gave (null for none). */
export interface RefusedClaim {
  id: string;
  home_id: string;
  claim_type: string;
  refused_at: string;
  reason: string | null;
  /** When a new claim with another document can be sent; before that the server turns it away. */
  can_claim_again_at: string;
  /** You have the home here, but nothing proves yet that you live there. Older servers don't say. */
  needs_proof?: boolean;
  home: { address: string | null; address2: string | null; city: string | null; state: string | null } | null;
}

/**
 * A Pantopus reviewer's request for more on a claim in review: their note (null when they wrote none), when they
 * asked, and when the claimant's first document after it came in (null until then).
 */
export interface ClaimInfoRequest {
  note: string | null;
  requested_at: string;
  responded_at: string | null;
}

/**
 * Where the claimant's Stripe Identity check stands. started: opened, not submitted;
 * processing: Stripe is checking it; requires_input: the last attempt didn't pass.
 */
export type ClaimIdentityCheckState = 'not_started' | 'started' | 'processing' | 'requires_input' | 'verified';
/** The ownership (or, for a residency claim, residency) document: none yet, waiting for a reviewer, or checked. */
export type ClaimProofState = 'missing' | 'pending' | 'verified';

/** The claimant's checklist: approval needs a confirmed identity and a checked document. */
export interface ClaimApprovalProgress {
  identity: ClaimIdentityCheckState;
  /** False while identity checks aren't set up; the claimant can't start one yet. */
  identity_check_available: boolean;
  proof: ClaimProofState;
}

/** What a reviewer sees before approving. Approval refuses until can_approve is true. */
export interface ClaimReviewApproval {
  identity_confirmed: boolean;
  identity: ClaimIdentityCheckState;
  /** The name on the confirmed ID, to compare with the ownership document. */
  identity_name: string | null;
  identity_checked_at: string | null;
  /** False while identity checks aren't set up: the claimant can't do one, so a reviewer confirms identity. */
  identity_check_available?: boolean;
  proof: ClaimProofState;
  can_approve: boolean;
}

export interface OwnershipClaimDetail {
  review_token?: string;
  id: string;
  home_id: string;
  claim_type: string;
  state: string;
  claim_phase_v2?: ClaimPhaseV2 | null;
  challenge_state?: string;
  routing_classification?: ClaimRoutingClassification | null;
  claim_strength?: string | null;
  method: string;
  risk_score: number;
  claimant: {
    masked: boolean;
    account_age_days?: number | null;
    method: string;
    risk_score: number;
  };
  evidence: Array<{
    eligible_for_review?: boolean;
    availability_code?: string;
    id: string;
    evidence_type: string;
    provider: string;
    status: string;
    created_at: string;
  }>;
  created_at: string;
  updated_at: string;
}

export interface SecuritySettings {
  security_state: SecurityState;
  claim_window_ends_at: string | null;
  owner_claim_policy: OwnerClaimPolicy;
  member_attach_policy: MemberAttachPolicy;
  privacy_mask_level: PrivacyMaskLevel;
  tenure_mode: TenureMode;
  claim_window_active: boolean;
  owner_count: number;
  /** Whether this person may change `owner_claim_policy`: owners only. Not in answers from before it. */
  can_change_owner_claims?: boolean;
}

export interface QuorumAction {
  id: string;
  home_id: string;
  action_type: string;
  state: string;
  risk_tier: number;
  required_rule: string;
  required_approvals: number;
  min_rejects_to_block: number;
  expires_at: string;
  passive_approval_at: string | null;
  metadata: Record<string, unknown>;
  proposer?: { id: string; username: string; name: string };
  votes?: Array<{
    id: string;
    voter_user_id: string;
    vote: 'approve' | 'reject';
    voted_at: string;
  }>;
  created_at: string;
}

export interface DisputeInfo {
  active: boolean;
  security_state: SecurityState;
  claims: Array<{
    id: string;
    claim_type: string;
    state: string;
    method: string;
    risk_score: number;
    evidence: Array<{ id: string; evidence_type: string; status: string; created_at: string }>;
    created_at: string;
  }>;
  timeline: Array<{
    action: string;
    actor_user_id: string;
    metadata: Record<string, unknown>;
    created_at: string;
  }>;
  restricted_actions: string[];
}

export interface OwnershipClaimSubmissionResponse {
  message: string;
  claim: {
    id?: string;
    status: string;
    claim_phase_v2?: ClaimPhaseV2 | null;
    routing_classification?: ClaimRoutingClassification | null;
  };
  home_resolution?: HouseholdResolutionState;
  next_step?: string;
}

export interface OwnershipClaimComparison {
  home_id: string;
  home: {
    id: string;
    name: string | null;
    address: string;
    city: string;
    state: string;
    zipcode: string;
    security_state: SecurityState;
    household_resolution_state: HouseholdResolutionState;
    household_resolution_updated_at: string | null;
  };
  household_resolution_state: HouseholdResolutionState;
  incumbent: {
    owners: Array<{
      id: string;
      home_id: string;
      subject_id: string;
      owner_status: OwnerStatus;
      is_primary_owner: boolean;
      verification_tier: string | null;
      added_via: string;
      created_at: string;
      updated_at: string;
      user: {
        id: string;
        username?: string;
        name?: string;
        email?: string;
        profile_picture_url?: string | null;
      } | null;
    }>;
    has_verified_owner: boolean;
    challenge_state: 'none' | 'challenged';
  };
  claims: Array<{
    id: string;
    home_id: string;
    claimant_user_id: string;
    claimant: {
      id: string;
      username?: string;
      name?: string;
      email?: string;
      profile_picture_url?: string | null;
    } | null;
    claim_type: string;
    state: string;
    claim_phase_v2: ClaimPhaseV2 | null;
    terminal_reason: string;
    challenge_state: string;
    claim_strength: string | null;
    routing_classification: ClaimRoutingClassification | null;
    identity_status: string;
    merged_into_claim_id: string | null;
    expires_at: string | null;
    method: string;
    risk_score: number;
    created_at: string;
    updated_at: string;
    evidence: Array<{
      id: string;
      claim_id?: string;
      evidence_type: string;
      provider: string;
      status: string;
      confidence_level?: string | null;
      storage_ref?: string | null;
      metadata?: Record<string, unknown>;
      created_at: string;
      updated_at?: string;
    }>;
  }>;
}

// ============================================================
// OWNERSHIP CLAIMS
// ============================================================

export async function submitOwnershipClaim(homeId: string, data: {
  claim_type?: 'owner' | 'admin' | 'resident';
  method: 'invite' | 'vouch' | 'doc_upload' | 'escrow_agent' | 'landlord_portal' | 'property_data_match';
}, sessionScope?: string): Promise<OwnershipClaimSubmissionResponse> {
  return post(`/api/homes/${homeId}/ownership-claims`, data, { headers: sessionScope ? { 'x-pantopus-session-scope': sessionScope } : undefined });
}

export async function getMyOwnershipClaims(sessionScope?: string): Promise<{ claims: OwnershipClaim[]; refused?: RefusedClaim[]; upload_session: { actor_id: string; session_scope: string } }> {
  return get('/api/homes/my-ownership-claims', undefined, { headers: sessionScope ? { 'x-pantopus-session-scope': sessionScope } : undefined });
}

/** Claimant withdraws their own in-progress claim; its audit/evidence history is retained. */
export async function deleteMyOwnershipClaim(homeId: string, claimId: string): Promise<{ ok: boolean; deleted: false; withdrawn: true }> {
  return del(`/api/homes/${homeId}/ownership-claims/${claimId}`);
}

export async function getHomeOwnershipClaims(homeId: string): Promise<{ claims: OwnershipClaimDetail[] }> {
  return get(`/api/homes/${homeId}/ownership-claims`);
}

export async function getOwnershipClaimDetail(homeId: string, claimId: string): Promise<{ claim: OwnershipClaimDetail; approval?: ClaimReviewApproval | null }> {
  return get(`/api/homes/${homeId}/ownership-claims/${claimId}`);
}

/**
 * The claimant starts (or continues) the Stripe Identity check their claim needs. Open
 * verification_url (Stripe's page); there is none when the check is already with Stripe.
 */
export async function startClaimIdentityCheck(homeId: string, claimId: string): Promise<{ verification_url: string | null }> {
  return post(`/api/homes/${homeId}/ownership-claims/${claimId}/identity-check`, { platform: 'web' });
}

/**
 * The claimant's checklist after the server re-reads an open identity check from Stripe. `owner` (VERIFY2) is where an
 * owner's ID and title check stands; absent while `home_verify_v2` is off.
 */
export async function getClaimIdentityCheck(homeId: string, claimId: string): Promise<{ approval: ClaimApprovalProgress | null; owner?: OwnerCheck | null }> {
  return get(`/api/homes/${homeId}/ownership-claims/${claimId}/identity-check`);
}

export async function getOwnershipClaimComparison(homeId: string): Promise<OwnershipClaimComparison> {
  return get(`/api/homes/${homeId}/ownership-claims/compare`);
}

export async function reviewOwnershipClaim(homeId: string, claimId: string, data: {
  action: 'approve' | 'reject' | 'flag';
  review_token: string;
  note?: string;
}): Promise<{ message: string; state: string }> {
  return post(`/api/homes/${homeId}/ownership-claims/${claimId}/review`, data);
}

export async function uploadClaimEvidence(homeId: string, claimId: string, data: {
  evidence_type: 'deed' | 'closing_disclosure' | 'tax_bill' | 'utility_bill' | 'lease' | 'idv' | 'escrow_attestation' | 'title_match';
  provider?: string;
  storage_ref?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<{ evidence: { id: string; evidence_type: string; status: string } }> {
  return post(`/api/homes/${homeId}/ownership-claims/${claimId}/evidence`, data);
}

export type RelationshipAction = 'decline_relationship' | 'flag_unknown_person';
export interface RelationshipCommand { action: RelationshipAction; note: string; request_id: string; review_token: string }
export interface RelationshipReceipt {
  id: string; home_id: string; claim_id: string; actor_id: string; request_id: string;
  action: RelationshipAction; legacy_request: boolean; request_hash: string; review_token: string;
  created_at: string; result: { state: string; claim_phase_v2: string | null; routing_classification: string | null;
    challenge_state: string | null; claim_strength: string | null; qualifies_for_dispute: boolean };
}
export interface RelationshipResponse {
  ok: true; homeId: string; claimId: string; claimantId: string; action: RelationshipAction;
  replayed: boolean; receipt: RelationshipReceipt; message: string;
  claim: { id: string; state: string; claim_phase_v2: string | null; review_token: string };
  home_resolution_state: HouseholdResolutionState;
}
export interface RelationshipReview {
  claim: OwnershipClaimDetail & { claimant_user_id: string; terminal_reason: string; merged_into_claim_id: string | null; expires_at: string | null };
  relationship_session: { actor_id: string; home_id: string; session_scope: string };
}
export async function getRelationshipReview(homeId: string, claimId: string, sessionScope?: string): Promise<RelationshipReview> {
  return get(`/api/homes/${homeId}/ownership-claims/${claimId}/relationship-decision`, undefined,
    { headers: sessionScope ? { 'x-pantopus-session-scope': sessionScope } : undefined });
}
export async function decideClaimRelationship(homeId: string, claimId: string, command: RelationshipCommand, sessionScope: string): Promise<RelationshipResponse> {
  return post(`/api/homes/${homeId}/ownership-claims/${claimId}/resolve-relationship`, command,
    { headers: { 'x-pantopus-session-scope': sessionScope } });
}

export async function resolveOwnershipClaimRelationship(homeId: string, claimId: string, data: {
  action: 'invite_to_household' | 'decline_relationship' | 'flag_unknown_person';
  note?: string;
}): Promise<{
  message: string;
  action: string;
  claim: {
    id: string;
    routing_classification?: ClaimRoutingClassification | null;
    claim_phase_v2?: ClaimPhaseV2 | null;
    challenge_state?: string;
    claim_strength?: string | null;
  };
  invitation?: {
    id: string;
    status: string;
    expires_at: string | null;
  };
  home_resolution_state?: HouseholdResolutionState;
}> {
  return post(`/api/homes/${homeId}/ownership-claims/${claimId}/resolve-relationship`, data);
}

export async function acceptOwnershipClaimMerge(homeId: string, claimId: string, data: {
  invitation_id?: string | null;
} = {}): Promise<{
  message: string;
  claim: {
    id: string;
    state: string;
    claim_phase_v2: ClaimPhaseV2;
    terminal_reason: string;
    merged_into_claim_id: string | null;
  };
  home_resolution_state: HouseholdResolutionState;
  occupancy?: unknown;
}> {
  return post(`/api/homes/${homeId}/ownership-claims/${claimId}/accept-merge`, data);
}

export async function challengeOwnershipClaim(homeId: string, claimId: string, data: {
  note?: string;
} = {}): Promise<{
  message: string;
  claim: {
    id: string;
    routing_classification: ClaimRoutingClassification;
    claim_phase_v2: ClaimPhaseV2;
    challenge_state: string;
    claim_strength: string | null;
  };
  home_resolution_state: HouseholdResolutionState;
}> {
  return post(`/api/homes/${homeId}/ownership-claims/${claimId}/challenge`, data);
}

// ============================================================
// OWNERS
// ============================================================

export async function getHomeOwners(homeId: string): Promise<{ owners: HomeOwner[] }> {
  return get(`/api/homes/${homeId}/owners`);
}

export async function inviteCoOwner(homeId: string, data: {
  email?: string | null;
  phone?: string | null;
  user_id?: string | null;
  fast_track?: boolean;
}): Promise<{ message: string; claim_id: string }> {
  return post(`/api/homes/${homeId}/owners/invite`, data);
}

export async function transferOwnership(homeId: string, data: {
  buyer_email?: string | null;
  buyer_phone?: string | null;
  buyer_user_id?: string | null;
  effective_date?: string | null;
}): Promise<{ message: string; quorum_action_id?: string; required_approvals?: number }> {
  return post(`/api/homes/${homeId}/owners/transfer`, data);
}

export async function removeOwner(homeId: string, ownerId: string): Promise<{
  message: string;
  quorum_action_id?: string;
}> {
  return del(`/api/homes/${homeId}/owners/${ownerId}`);
}

// ============================================================
// SECURITY SETTINGS
// ============================================================

export async function getSecuritySettings(homeId: string): Promise<{ security: SecuritySettings }> {
  return get(`/api/homes/${homeId}/security`);
}

export async function updateSecuritySettings(homeId: string, data: {
  owner_claim_policy?: OwnerClaimPolicy;
  member_attach_policy?: MemberAttachPolicy;
  privacy_mask_level?: PrivacyMaskLevel;
  tenure_mode?: TenureMode;
}): Promise<{ message: string; security?: SecuritySettings; quorum_action_id?: string; pending?: boolean }> {
  return patch(`/api/homes/${homeId}/security`, data);
}

// ============================================================
// QUORUM ACTIONS
// ============================================================

export async function getQuorumActions(homeId: string): Promise<{ actions: QuorumAction[] }> {
  return get(`/api/homes/${homeId}/quorum-actions`);
}

export async function proposeQuorumAction(homeId: string, data: {
  action_type: string;
  metadata?: Record<string, unknown>;
}): Promise<{ action: QuorumAction; auto_approved?: boolean }> {
  return post(`/api/homes/${homeId}/quorum-actions`, data);
}

export async function voteOnQuorumAction(homeId: string, actionId: string, data: {
  vote: 'approve' | 'reject';
  reason?: string;
}): Promise<{ message: string; action_state: string; approvals: number; rejections: number }> {
  return post(`/api/homes/${homeId}/quorum-actions/${actionId}/vote`, data);
}

// ============================================================
// HOUSEHOLD REMOVAL VOTES
// Settled residents vote to remove a member who doesn't belong. A voter sees only their own vote; the member it's
// about sees that it's open and can contest it once they've proved the address.
// ============================================================

export interface HouseholdRemovalVote {
  id: string;
  about_you: boolean;
  opened_at: string;
  closes_at: string;
  contested: boolean;
  my_vote: 'remove' | 'keep' | null;
  can_vote: boolean;
  can_contest: boolean;
  /** The member it's about, by the name they show neighbors; null when it's about you. */
  member: { user_id: string; name: string | null } | null;
}

export async function getRemovalVotes(homeId: string): Promise<{ votes: HouseholdRemovalVote[]; can_start_for: string[] }> {
  return get(`/api/homes/${homeId}/removal-votes`);
}

export async function startRemovalVote(homeId: string, targetUserId: string): Promise<{
  vote: { id: string; closes_at: string; replayed: boolean };
}> {
  return post(`/api/homes/${homeId}/removal-votes`, { target_user_id: targetUserId });
}

export async function castRemovalVote(homeId: string, voteId: string, vote: 'remove' | 'keep'): Promise<{
  my_vote: 'remove' | 'keep';
  ended: boolean;
  /** A vote ends early only when a majority to remove can't be reached any more, or its subject left. */
  outcome: 'kept' | 'withdrawn' | null;
}> {
  return post(`/api/homes/${homeId}/removal-votes/${voteId}/vote`, { vote });
}

export async function contestRemovalVote(homeId: string, voteId: string): Promise<{ contested: boolean; contested_at: string | null }> {
  return post(`/api/homes/${homeId}/removal-votes/${voteId}/contest`, {});
}

/** "This person moved out" (home members page): what the viewer sees. Who reported is never shown to anyone. */
export interface MovedOutReports {
  /** An open report about the viewer. */
  about_you: { id: string; reported_at: string; answered: boolean } | null;
  /** Members the viewer reported, still with Pantopus. */
  reported: string[];
  /** Members the viewer could report now. */
  can_report: string[];
}

export async function getMovedOutReports(homeId: string): Promise<MovedOutReports> {
  return get(`/api/homes/${homeId}/moved-out-reports`);
}

export async function reportMovedOut(homeId: string, targetUserId: string, note?: string): Promise<{ reported: boolean }> {
  return post(`/api/homes/${homeId}/moved-out-reports`, { target_user_id: targetUserId, ...(note ? { note } : {}) });
}

export async function answerMovedOutReport(homeId: string, reportId: string): Promise<{ answered: boolean }> {
  return post(`/api/homes/${homeId}/moved-out-reports/${reportId}/still-here`, {});
}

// ============================================================
// DISPUTE
// ============================================================

export async function getDisputeDetails(homeId: string): Promise<{ dispute: DisputeInfo }> {
  return get(`/api/homes/${homeId}/dispute`);
}

// ============================================================
// POSTCARD VERIFICATION
// ============================================================

export async function requestPostcardCode(homeId: string): Promise<{
  message: string;
  postcard: { id: string; requested_at: string; expires_at: string };
}> {
  return post(`/api/homes/${homeId}/request-postcard`);
}

export async function verifyPostcardCode(homeId: string, code: string): Promise<{
  message: string;
  occupancy: any;
}> {
  return post(`/api/homes/${homeId}/verify-postcard`, { code });
}


export interface PostcardMailingAddress {
  line1: string;
  line2: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
}
export interface PostcardRequestOutcome {
  state: 'pending' | 'completed' | 'rejected' | 'cancelled';
  home_id: string;
  command: { actor_id: string; request_id: string; created_at: string; updated_at: string };
  postcard_id: string | null;
  code?: string;
  error?: string;
  dispatch_error?: string;
  current_access?: 'not_checked';
  message?: string;
}
export interface CurrentPostcardStatus {
  home_id: string;
  actor_id: string;
  checked_at: string;
  can_request: boolean;
  can_resume: boolean;
  can_verify: boolean;
  restriction: string | null;
  restriction_message: string | null;
  request: (PostcardRequestOutcome & { address: PostcardMailingAddress }) | null;
  postcard: {
    id: string;
    requested_at: string;
    expires_at: string;
    status: 'pending' | 'verified' | 'expired' | 'cancelled';
    delivery: 'not_started' | 'accepted' | 'unknown' | 'rejected';
    attempts_remaining: number;
    /** Where the mail stands when something needs saying. Newer than delivery, which keeps its old words for apps in the stores. */
    mail_state?: 'sending' | 'delayed' | 'returned' | 'rerouted' | 'failed' | null;
  } | null;
  current_access: 'not_checked';
  /** The Home's saved address, sent only while a request is allowed; a request must repeat it exactly. */
  mailing_address?: PostcardMailingAddress | null;
}
export async function submitPostcardRequest(homeId: string, input: { request_id: string; address: PostcardMailingAddress }): Promise<PostcardRequestOutcome> {
  return post(`/api/homes/${homeId}/postcard-requests`, input);
}
export async function getPostcardRequest(homeId: string, requestId: string): Promise<PostcardRequestOutcome> {
  return get(`/api/homes/${homeId}/postcard-requests/${requestId}`);
}
export async function cancelPostcardRequest(homeId: string, requestId: string): Promise<PostcardRequestOutcome> {
  return post(`/api/homes/${homeId}/postcard-requests/${requestId}/cancel`);
}
export async function getCurrentPostcardStatus(homeId: string): Promise<CurrentPostcardStatus> {
  return get(`/api/homes/${homeId}/postcard-status`);
}


export interface PostcardVerificationOutcome {
  state: 'pending' | 'completed' | 'rejected' | 'cancelled';
  home_id: string;
  postcard_id: string;
  command: { actor_id: string; request_id: string; created_at: string; updated_at: string };
  verification_status?: 'verified' | 'provisional';
  recorded_at?: string;
  challenge_window_ends_at?: string | null;
  current_access?: 'not_checked';
  code?: string;
  error?: string;
  attempts_remaining?: number;
  message?: string;
}
export async function submitPostcardVerification(homeId: string, postcardId: string, input: { request_id: string; code: string }): Promise<PostcardVerificationOutcome> {
  return post(`/api/homes/${homeId}/postcards/${postcardId}/verifications`, input);
}
export async function getPostcardVerification(homeId: string, postcardId: string, requestId: string): Promise<PostcardVerificationOutcome> {
  return get(`/api/homes/${homeId}/postcards/${postcardId}/verifications/${requestId}`);
}
export async function cancelPostcardVerification(homeId: string, postcardId: string, requestId: string): Promise<PostcardVerificationOutcome> {
  return post(`/api/homes/${homeId}/postcards/${postcardId}/verifications/${requestId}/cancel`);
}
