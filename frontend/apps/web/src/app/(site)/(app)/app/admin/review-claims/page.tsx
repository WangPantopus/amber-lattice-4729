'use client';

/* eslint-disable @next/next/no-img-element */
import { useState, useEffect, useCallback, useRef } from 'react';
import ClaimEvidenceReview from '@/components/home/ClaimEvidenceReview';
import ClaimReviewApprovalPanel from '@/components/homes/ClaimReviewApprovalPanel';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft, CheckCircle, XCircle, HelpCircle, MapPin, User,
  FileText, Image as ImageIcon, Shield, ChevronRight, X, AlertCircle,
  RefreshCw,
} from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { formatTimeAgo } from '@pantopus/ui-utils';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';

type ClaimForReview = api.admin.AdminClaim;
type EvidenceItem = api.admin.ClaimEvidence;

const METHOD_LABELS: Record<string, string> = {
  doc_upload: 'Document Upload',
  escrow_agent: 'Escrow/Title Agent',
  property_data_match: 'ID Verification',
  invite: 'Invited',
  vouch: 'Vouched',
  landlord_portal: 'Landlord Portal',
};

const EVIDENCE_LABELS: Record<string, string> = {
  deed: 'Deed',
  closing_disclosure: 'Closing Disclosure',
  tax_bill: 'Tax Bill',
  utility_bill: 'Utility Bill',
  lease: 'Lease Agreement',
  escrow_attestation: 'Escrow Attestation',
  title_match: 'Title Match',
  idv: 'ID Verification',
};

// The household role an approval grants. Each hint is the role's default access.
const APPROVAL_ROLES: { value: api.admin.ClaimApprovalRole; label: string; hint: string }[] = [
  { value: 'owner', label: 'Owner', hint: 'Full control of the home, including ownership and security.' },
  { value: 'admin', label: 'Admin', hint: 'Everything in the home except ownership: members, door codes, bills, repairs and settings.' },
  { value: 'manager', label: 'Manager', hint: 'What a member has, and the repairs, bills and calendar.' },
  { value: 'member', label: 'Member', hint: 'Sees members, documents, emergency info and the calendar, and works on tasks.' },
  { value: 'lease_resident', label: 'Resident', hint: 'Sees members, emergency info, Wi-Fi, the calendar and packages, and works on tasks.' },
  { value: 'restricted_member', label: 'Restricted member', hint: 'Views the home only.' },
  { value: 'guest', label: 'Guest', hint: 'Views the home only.' },
];

function claimedRole(claimType?: string): api.admin.ClaimApprovalRole {
  return claimType === 'owner' ? 'owner' : claimType === 'admin' ? 'admin' : 'lease_resident';
}

function roleLabel(role: api.admin.ClaimApprovalRole) {
  return APPROVAL_ROLES.find(r => r.value === role)?.label || role;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// What Request info said before it had a note box; the reviewer can change it.
const DEFAULT_INFO_NOTE = 'Please upload additional documents.';

// Request info on a claim with no document at all asks for the one approval needs.
function infoNoteFor(detail: api.admin.ClaimDetail | null) {
  if (!detail || (detail.evidence?.length ?? 0) > 0) return DEFAULT_INFO_NOTE;
  return detail.claim?.claim_type === 'resident'
    ? 'Please upload a document that shows you live at this address, like a utility bill or lease.'
    : 'Please upload a document that shows you own this home, like a deed, closing statement or property tax bill.';
}

const OWNERSHIP_DOCUMENTS = ['deed', 'closing_disclosure', 'tax_bill', 'escrow_attestation', 'title_match'];

// The document status for approving as `role`. As claimed it is the server's own test (approval.proof); as another
// role it follows the approval rule: owner and admin need an ownership document, any other role also accepts a
// utility bill or lease. Undefined when the server didn't send the checklist (approval itself still decides).
function proofFor(detail: api.admin.ClaimDetail, role: api.admin.ClaimApprovalRole): 'verified' | 'pending' | 'missing' | undefined {
  if (!detail.approval) return undefined;
  if (role === claimedRole(detail.claim?.claim_type)) return detail.approval.proof;
  const accepted = role === 'owner' || role === 'admin' ? OWNERSHIP_DOCUMENTS : [...OWNERSHIP_DOCUMENTS, 'utility_bill', 'lease'];
  const documents = (detail.evidence || []).filter(ev => accepted.includes(ev.evidence_type));
  if (documents.some(ev => ev.eligible_for_review === true)) return 'verified';
  return documents.some(ev => ev.status === 'pending' && !ev.availability_code) ? 'pending' : 'missing';
}

export default function AdminReviewClaimsPage() {
  const router = useRouter();
  const [claims, setClaims] = useState<ClaimForReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [reviewSession, setReviewSession] = useState<{ actor_id: string; session_scope: string } | null>(null);
  const detailGeneration = useRef(0);
  const decisionInFlight = useRef(false);

  // Detail panel (right side on desktop, overlay on mobile)
  const [selectedClaim, setSelectedClaim] = useState<ClaimForReview | null>(null);
  const [claimDetail, setClaimDetail] = useState<api.admin.ClaimDetail | null>(null);
  const [comparison, setComparison] = useState<api.homeOwnership.OwnershipClaimComparison | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [reviewingAction, setReviewingAction] = useState<string | null>(null);

  // Approval choices for the open claim
  const [approveAs, setApproveAs] = useState<api.admin.ClaimApprovalRole>('owner');
  const [identityConfirmed, setIdentityConfirmed] = useState(false);
  // The home was sold: approving also ends the current ownership. Off unless the reviewer chooses it for this claim.
  const [homeSold, setHomeSold] = useState(false);

  // Reject modal
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectNote, setRejectNote] = useState('');
  // Request info modal: the note goes to the claimant in their notice and on their claim.
  const [showInfoModal, setShowInfoModal] = useState(false);
  const [infoNote, setInfoNote] = useState(DEFAULT_INFO_NOTE);

  const closeDetail = () => {
    detailGeneration.current++;
    setSelectedClaim(null); setClaimDetail(null); setComparison(null); setShowRejectModal(false); setShowInfoModal(false);
  };
  useEffect(() => () => { detailGeneration.current++; }, []);

  useEffect(() => { if (!getAuthToken()) router.push('/login'); }, [router]);

  const fetchClaims = useCallback(async () => {
    try {
      const result = await api.admin.getPendingClaims();
      setClaims(result.claims || []);
      setReviewSession(result.review_session);
    } catch (err: any) {
      if (err?.statusCode === 403 || err?.status === 403) {
        toast.error('You do not have admin access.');
        // Not back(): opened directly (a link or a new tab) there is nothing to go back to.
        router.replace('/app');
      }
    }
  }, [router]);

  useEffect(() => {
    setLoading(true);
    fetchClaims().finally(() => setLoading(false));
  }, [fetchClaims]);

  const openClaimDetail = async (claim: ClaimForReview) => {
    if (decisionInFlight.current) return;
    if (!reviewSession?.session_scope) { toast.error('Reload the queue before opening a claim.'); return; }
    const request = ++detailGeneration.current;
    setSelectedClaim(claim);
    setDetailLoading(true);
    setClaimDetail(null);
    setComparison(null);
    try {
      const detail = await api.admin.getClaimDetail(claim.id, reviewSession.session_scope);
      if (request !== detailGeneration.current) return;
      if (detail.claim_session?.session_scope !== reviewSession.session_scope || detail.claim_session?.actor_id !== reviewSession.actor_id) {
        throw new Error('Your session changed. Reload the queue.');
      }
      setClaimDetail(detail);
      setApproveAs(claimedRole(detail.claim?.claim_type));
      setIdentityConfirmed(false);
      setHomeSold(false);
      try {
        const compare = await api.homeOwnership.getOwnershipClaimComparison(claim.home_id);
        if (request === detailGeneration.current) setComparison(compare);
      } catch {
        if (request === detailGeneration.current) setComparison(null);
      }
    } catch {
      if (request === detailGeneration.current) toast.error('Failed to load claim details');
    } finally {
      if (request === detailGeneration.current) setDetailLoading(false);
    }
  };

  const renderComparisonSection = () => {
    if (!comparison) return null;

    return (
      <section>
        <h3 className="text-xs font-bold text-app-text-secondary uppercase tracking-wider mb-2">Household Comparison</h3>
        <div className="space-y-3">
          <div className="rounded-xl border border-app-border bg-app-surface p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-semibold uppercase px-2 py-1 rounded bg-violet-100 text-violet-700">
                {comparison.household_resolution_state.replace(/_/g, ' ')}
              </span>
              <span className="text-[10px] font-semibold uppercase px-2 py-1 rounded bg-slate-100 text-slate-700">
                Security: {comparison.home.security_state.replace(/_/g, ' ')}
              </span>
              <span className="text-[10px] font-semibold uppercase px-2 py-1 rounded bg-amber-100 text-amber-700">
                Incumbent: {comparison.incumbent.challenge_state.replace(/_/g, ' ')}
              </span>
            </div>
            {comparison.incumbent.owners.length > 0 ? (
              <div className="mt-3 space-y-2">
                {comparison.incumbent.owners.map((owner) => (
                  <div key={owner.id} className="rounded-lg bg-app-surface-sunken px-3 py-2">
                    <p className="text-sm font-semibold text-app-text">
                      {owner.user?.name || owner.user?.username || owner.subject_id}
                    </p>
                    <p className="text-xs text-app-text-secondary">
                      {owner.owner_status} {owner.verification_tier ? `· ${owner.verification_tier}` : ''}
                      {owner.is_primary_owner ? ' · primary' : ''}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-sm text-app-text-secondary">No verified incumbent owners.</p>
            )}
          </div>

          <div className="space-y-3">
            {comparison.claims.map((compareClaim) => (
              <div
                key={compareClaim.id}
                className={`rounded-xl border p-4 ${
                  compareClaim.id === claimDetail?.claim?.id
                    ? 'border-violet-500 bg-violet-50/40'
                    : 'border-app-border bg-app-surface'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-app-text">
                      {compareClaim.claimant?.name || compareClaim.claimant?.username || compareClaim.claimant_user_id}
                    </p>
                    <p className="text-xs text-app-text-secondary">
                      {compareClaim.claim_type} · {compareClaim.method}
                    </p>
                  </div>
                  {compareClaim.id === claimDetail?.claim?.id ? (
                    <span className="text-[10px] font-semibold uppercase px-2 py-1 rounded bg-violet-600 text-white">
                      selected
                    </span>
                  ) : null}
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <span className="text-[10px] font-semibold uppercase px-2 py-1 rounded bg-amber-100 text-amber-700">
                    {(compareClaim.claim_phase_v2 || compareClaim.state || 'unknown').replace(/_/g, ' ')}
                  </span>
                  {compareClaim.routing_classification ? (
                    <span className="text-[10px] font-semibold uppercase px-2 py-1 rounded bg-blue-100 text-blue-700">
                      {compareClaim.routing_classification.replace(/_/g, ' ')}
                    </span>
                  ) : null}
                  {compareClaim.claim_strength ? (
                    <span className="text-[10px] font-semibold uppercase px-2 py-1 rounded bg-slate-100 text-slate-700">
                      {compareClaim.claim_strength.replace(/_/g, ' ')}
                    </span>
                  ) : null}
                  {compareClaim.challenge_state && compareClaim.challenge_state !== 'none' ? (
                    <span className="text-[10px] font-semibold uppercase px-2 py-1 rounded bg-red-100 text-red-700">
                      {compareClaim.challenge_state.replace(/_/g, ' ')}
                    </span>
                  ) : null}
                </div>

                <div className="mt-3 space-y-2">
                  {compareClaim.evidence.length > 0 ? (
                    compareClaim.evidence.map((ev) => (
                      <div key={ev.id} className="flex items-center justify-between rounded-lg bg-app-surface-sunken px-3 py-2">
                        <div>
                          <p className="text-xs font-semibold text-app-text">{EVIDENCE_LABELS[ev.evidence_type] || ev.evidence_type}</p>
                          <p className="text-[11px] text-app-text-secondary">
                            {ev.provider} · {ev.status}
                            {ev.confidence_level ? ` · ${ev.confidence_level}` : ''}
                          </p>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="text-xs text-app-text-secondary">No evidence attached.</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  };

  const handleReview = async (
    claimId: string,
    action: 'approve' | 'reject' | 'request_more_info',
    note?: string,
    approval?: { approve_as?: api.admin.ClaimApprovalRole; identity_confirmed?: boolean; home_sold?: boolean },
  ) => {
    if (decisionInFlight.current) return;
    decisionInFlight.current = true;
    const request = detailGeneration.current;
    setReviewingAction(action);
    try {
      if (claimDetail?.claim.id !== claimId || !claimDetail.claim.review_token) {
        throw new Error('Reopen the claim before reviewing it.');
      }
      await api.claimEvidence.assertClaimSession(claimDetail.claim_session, true);
      await api.admin.reviewClaim(claimId, { action, note, review_token: claimDetail.claim.review_token, ...approval },
        claimDetail.claim_session.session_scope);
      // A decided claim's documents are closed, so this check answers only while the claim stays open.
      if (action === 'request_more_info') await api.claimEvidence.assertClaimSession(claimDetail.claim_session, true);
      if (request !== detailGeneration.current) return;
      toast.success(
        action === 'approve' ? `Claim approved as ${roleLabel(approval?.approve_as || claimedRole(claimDetail.claim.claim_type))}.`
          : action === 'reject' ? 'Claim rejected.'
          : 'Request for more information saved.',
      );
      setSelectedClaim(null);
      setClaimDetail(null);
      setComparison(null);
      setShowRejectModal(false);
      setRejectNote('');
      setShowInfoModal(false);
      setInfoNote(DEFAULT_INFO_NOTE);
      await fetchClaims();
    } catch (err: any) {
      if (request === detailGeneration.current) toast.error(err?.message || 'Failed to review claim');
    } finally {
      decisionInFlight.current = false;
      setReviewingAction(null);
    }
  };

  // Identity counts as confirmed once the claim says so or an ID document on it is verified.
  const identityVerified = claimDetail?.claim?.identity_status === 'verified'
    || claimDetail?.approval?.identity_confirmed === true
    || !!claimDetail?.evidence?.some(ev => ev.evidence_type === 'idv' && ev.eligible_for_review === true);
  const identityFailed = claimDetail?.claim?.identity_status === 'failed';

  // Approval needs a checked document for the role being granted; say so instead of letting Approve fail.
  const proof = claimDetail ? proofFor(claimDetail, approveAs) : undefined;
  const proofBlocked = proof === 'pending' ? 'Check the claimant’s document first: open it above and verify it.'
    : proof === 'missing' ? ((claimDetail?.evidence?.length ?? 0) > 0
      ? `None of the documents here can support approving as ${roleLabel(approveAs)}. Use Request Info to ask for one.`
      : 'No document yet. Use Request Info to ask for one.')
      : null;

  // Owners already on the home, other than the claimant.
  const currentOwners = claimDetail?.household?.current_owners ?? [];
  const ownerNames = currentOwners.map(owner => owner.name || 'the current owner').join(' and ');
  const otherMembers = claimDetail?.household?.other_members ?? 0;

  const handleApprove = async (claimId: string) => {
    const request = detailGeneration.current;
    const role = approveAs;
    const confirmIdentity = !identityVerified && identityConfirmed;
    const sold = role === 'owner' && homeSold && currentOwners.length > 0;
    const ok = await confirmStore.open({
      title: 'Approve Claim',
      description: `Approve this claim as ${roleLabel(role)} using the evidence currently displayed?`
        + (confirmIdentity ? ' You are confirming that you checked this person\'s identity.' : '')
        + (sold ? ` This also ends ${ownerNames}'s ownership and removes them from the home. It can't be undone here, and they are told.` : '')
        + ' Access follows the role and current household policy.',
      confirmLabel: sold ? 'Approve and end their ownership' : 'Approve',
      ...(sold ? { variant: 'destructive' as const } : {}),
    });
    if (!ok || request !== detailGeneration.current) return;
    handleReview(claimId, 'approve', undefined, {
      ...(role !== claimedRole(claimDetail?.claim?.claim_type) ? { approve_as: role } : {}),
      ...(confirmIdentity ? { identity_confirmed: true } : {}),
      ...(sold ? { home_sold: true } : {}),
    });
  };

  // ── CLAIM LIST ──
  const waitingOnClaimant = claims.filter(claim => claim.waiting_on === 'claimant').length;
  const renderClaimList = () => (
    <div className="space-y-3">
      {waitingOnClaimant > 0 ? (
        <p data-testid="claims-queue-summary" className="text-xs text-app-text-secondary">
          {claims.length - waitingOnClaimant} to review · {waitingOnClaimant} waiting on the claimant
        </p>
      ) : null}
      {claims.map(claim => (
        <button key={claim.id} onClick={() => openClaimDetail(claim)}
          className={`w-full text-left bg-app-surface border rounded-xl p-4 hover:shadow-md transition ${
            selectedClaim?.id === claim.id ? 'border-violet-500 shadow-md' : 'border-app-border'
          }`}>
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <span className={`text-[11px] font-bold px-2 py-1 rounded-md ${
                claim.claim_type === 'owner'
                  ? 'bg-violet-100 text-violet-700'
                  : 'bg-amber-100 text-amber-700'
              }`}>
                {claim.claim_type === 'owner' ? 'Ownership' : 'Residency'}
              </span>
              {/* After Request info: still waiting on the claimant, or they sent a document since. */}
              {claim.state === 'needs_more_info' ? (
                <span className={`text-[11px] font-bold px-2 py-1 rounded-md ${
                  (claim.documents_since_request ?? 0) > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-app-surface-sunken text-app-text-secondary'
                }`}>
                  {(claim.documents_since_request ?? 0) > 0 ? 'Docs sent' : 'Awaiting docs'}
                </span>
              ) : claim.waiting_on === 'claimant' ? (
                // Filed with nothing attached (adding a home as its owner does that): nothing to review yet.
                <span className="text-[11px] font-bold px-2 py-1 rounded-md bg-app-surface-sunken text-app-text-secondary">
                  No document yet
                </span>
              ) : null}
            </div>
            <span className="text-xs text-app-text-muted">{formatTimeAgo(claim.created_at)}</span>
          </div>

          <p className="text-sm font-semibold text-app-text truncate mb-2">
            {claim.home
              ? [claim.home.name || claim.home.address, claim.home.city, claim.home.state].filter(Boolean).join(', ')
              : 'Unknown address'}
          </p>

          <div className="flex items-center gap-4 text-xs text-app-text-secondary mb-2">
            <span className="flex items-center gap-1"><User className="w-3.5 h-3.5" />{claim.claimant?.name || claim.claimant?.username || 'Unknown'}</span>
            <span className="flex items-center gap-1"><FileText className="w-3.5 h-3.5" />{claim.evidence_count} doc{claim.evidence_count !== 1 ? 's' : ''}</span>
            <span className={`flex items-center gap-1 ${claim.risk_score > 50 ? 'text-red-600' : ''}`}>
              <Shield className="w-3.5 h-3.5" />Risk: {claim.risk_score}
            </span>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-app-border-subtle">
            <span className="text-xs text-app-text-muted">{METHOD_LABELS[claim.method] || claim.method}</span>
            <ChevronRight className="w-4 h-4 text-app-text-muted" />
          </div>
        </button>
      ))}
    </div>
  );

  // ── DETAIL PANEL ──
  const renderDetailPanel = () => {
    if (!selectedClaim) return (
      <div className="hidden lg:flex flex-1 items-center justify-center text-app-text-muted">
        <p className="text-sm">Select a claim to review</p>
      </div>
    );

    // A full screen on a phone and a column of this page from lg up, so it stays in <main>. data-covers-shell (AppShell)
    // lets it cover the header and phone tab bar, which otherwise hid its Back button and its Approve and Reject buttons.
    return (
      <div data-covers-shell className={`${selectedClaim ? 'fixed inset-0 z-[60] bg-app-surface lg:static lg:z-auto' : 'hidden lg:block'} flex flex-col flex-1 overflow-hidden`}>
        {/* Detail header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-app-border flex-shrink-0">
          <button aria-label="Back" onClick={closeDetail} className="lg:hidden p-1.5 hover:bg-app-hover rounded-lg"><ArrowLeft className="w-5 h-5" /></button>
          <h2 className="text-base font-semibold text-app-text">Review Claim</h2>
          <button aria-label="Close" onClick={closeDetail} className="hidden lg:block p-1.5 hover:bg-app-hover rounded-lg"><X className="w-5 h-5 text-app-text-muted" /></button>
        </div>

        {detailLoading ? (
          <div className="flex-1 flex items-center justify-center"><div className="animate-spin h-8 w-8 border-2 border-violet-600 border-t-transparent rounded-full" /></div>
        ) : claimDetail ? (
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {/* Home info */}
            <section>
              <h3 className="text-xs font-bold text-app-text-secondary uppercase tracking-wider mb-2">Home</h3>
              <div className="flex items-center gap-3 bg-app-surface border border-app-border rounded-xl p-4">
                <MapPin className="w-5 h-5 text-violet-600 flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-app-text truncate">{claimDetail.home?.name || claimDetail.home?.address}</p>
                  <p className="text-xs text-app-text-secondary">{[claimDetail.home?.address, claimDetail.home?.city, claimDetail.home?.state, claimDetail.home?.zipcode].filter(Boolean).join(', ')}</p>
                </div>
              </div>
            </section>

            {/* Claimant info */}
            <section>
              <h3 className="text-xs font-bold text-app-text-secondary uppercase tracking-wider mb-2">Claimant</h3>
              <div className="flex items-center gap-3 bg-app-surface border border-app-border rounded-xl p-4">
                {claimDetail.claimant?.profile_picture_url ? (
                  <img src={claimDetail.claimant.profile_picture_url} alt="" className="w-10 h-10 rounded-full" />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-app-surface-sunken flex items-center justify-center">
                    <User className="w-5 h-5 text-app-text-muted" />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-app-text">{claimDetail.claimant?.name || claimDetail.claimant?.username || 'Unknown'}</p>
                  <p className="text-xs text-app-text-secondary">{claimDetail.claimant?.email}</p>
                  {claimDetail.claimant?.created_at && (
                    <p className="text-[11px] text-app-text-muted mt-0.5">Account created: {formatDate(claimDetail.claimant.created_at)}</p>
                  )}
                </div>
              </div>
            </section>

            {/* Claim details grid */}
            <section>
              <h3 className="text-xs font-bold text-app-text-secondary uppercase tracking-wider mb-2">Claim Details</h3>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { label: 'Type', value: claimDetail.claim?.claim_type === 'owner' ? 'Ownership' : claimDetail.claim?.claim_type === 'resident' ? 'Residency' : claimDetail.claim?.claim_type },
                  { label: 'Method', value: METHOD_LABELS[claimDetail.claim?.method] || claimDetail.claim?.method },
                  { label: 'Risk Score', value: claimDetail.claim?.risk_score ?? 'N/A', danger: (claimDetail.claim?.risk_score || 0) > 50 },
                  { label: 'Submitted', value: formatDate(claimDetail.claim?.created_at) },
                ].map(item => (
                  <div key={item.label} className="bg-app-surface border border-app-border rounded-xl p-3">
                    <p className="text-[11px] text-app-text-muted font-semibold mb-1">{item.label}</p>
                    <p className={`text-sm font-semibold ${(item as any).danger ? 'text-red-600' : 'text-app-text'}`}>{item.value}</p>
                  </div>
                ))}
              </div>
            </section>

            {renderComparisonSection()}

            {claimDetail.approval ? (
              <ClaimReviewApprovalPanel approval={claimDetail.approval} proof={proof}
                identityAttested={!identityVerified && !identityFailed && identityConfirmed} />
            ) : null}

            {/* Evidence */}
            {!claimDetail.evidence_archived && <section>
              <h3 className="text-xs font-bold text-app-text-secondary uppercase tracking-wider mb-2">
                Evidence ({claimDetail.evidence?.length || 0})
              </h3>
              {(!claimDetail.evidence || claimDetail.evidence.length === 0) ? (
                <div className="flex items-center gap-2 p-3 bg-amber-50 border border-amber-200 rounded-xl">
                  <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0" />
                  <p className="text-sm text-amber-800">No documents uploaded yet</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {claimDetail.evidence.map((ev: EvidenceItem) => (
                    // The details keep their own row; the document and its review open below them at full width,
                    // so an open preview never squeezes the type, file name, size and date.
                    <div key={ev.id} className="bg-app-surface border border-app-border rounded-xl p-3 space-y-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center flex-shrink-0">
                          {ev.mime_type?.startsWith('image/') ? <ImageIcon className="w-5 h-5 text-violet-600" /> : <FileText className="w-5 h-5 text-violet-600" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-app-text">{EVIDENCE_LABELS[ev.evidence_type] || ev.evidence_type}</p>
                          <p className="text-xs text-app-text-secondary truncate" title={ev.file_name || undefined}>{ev.file_name || 'Document'}</p>
                          <p className="text-xs text-app-text-secondary">
                            {ev.availability_code === 'CLAIM_EVIDENCE_PRIVATE_REUPLOAD_REQUIRED'
                              ? 'A private copy must be uploaded before review.'
                              : ev.eligible_for_review ? 'Verified evidence' : 'Pending verification'}
                          </p>
                          {ev.file_size && <p className="text-[11px] text-app-text-muted">{(ev.file_size / 1024).toFixed(0)} KB &middot; {formatDate(ev.created_at)}</p>}
                        </div>
                      </div>
                      {ev.available === true && claimDetail.claim_session && (
                        <div className="min-w-0">
                          <ClaimEvidenceReview key={`${ev.id}:${claimDetail.claim.review_token}`}
                            scope={claimDetail.claim_session} evidenceId={ev.id} reviewToken={claimDetail.claim.review_token} platformAdmin alreadyVerified={ev.eligible_for_review === true}
                            onVerified={async () => {
                              const request = detailGeneration.current;
                              const refreshed = await api.admin.getClaimDetail(claimDetail.claim.id, claimDetail.claim_session.session_scope);
                              if (request === detailGeneration.current) setClaimDetail(refreshed);
                            }} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>}

            {/* Actions */}
            <section className="pt-4 border-t border-app-border space-y-3">
              <div className="bg-app-surface border border-app-border rounded-xl p-4 space-y-3">
                <label className="block">
                  <span className="text-[11px] text-app-text-muted font-semibold">Approve as</span>
                  <select value={approveAs} disabled={!!reviewingAction}
                    onChange={e => setApproveAs(e.target.value as api.admin.ClaimApprovalRole)}
                    className="mt-1 w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text focus:outline-none focus:ring-1 focus:ring-violet-500">
                    {APPROVAL_ROLES.map(role => (
                      <option key={role.value} value={role.value}>
                        {role.label}{role.value === claimedRole(claimDetail.claim?.claim_type) ? ' (what they claimed)' : ''}
                      </option>
                    ))}
                  </select>
                  <span className="block mt-1 text-xs text-app-text-secondary">{APPROVAL_ROLES.find(r => r.value === approveAs)?.hint}</span>
                </label>
                {identityVerified ? (
                  <p className="flex items-center gap-1.5 text-xs text-emerald-700"><CheckCircle className="w-4 h-4" /> Identity verified</p>
                ) : identityFailed ? (
                  <p className="flex items-center gap-1.5 text-xs text-red-600"><AlertCircle className="w-4 h-4" /> Their identity check failed, so this claim can&apos;t be approved.</p>
                ) : (
                  <div>
                    <label className="flex items-start gap-2 text-sm text-app-text">
                      <input type="checkbox" checked={identityConfirmed} disabled={!!reviewingAction}
                        onChange={e => setIdentityConfirmed(e.target.checked)} className="mt-0.5" />
                      I confirmed this person&apos;s identity
                    </label>
                    <p className="mt-1 ml-6 text-xs text-app-text-secondary">They haven&apos;t verified an ID in the app. Tick this once you&apos;ve checked who they are, or verify an ID document above.</p>
                  </div>
                )}
              </div>
              {approveAs === 'owner' && (currentOwners.length > 0 || otherMembers > 0) ? (
                <div data-testid="claim-household" className="bg-app-surface border border-app-border rounded-xl p-4 space-y-2">
                  {currentOwners.length > 0 ? (
                    <>
                      <p className="text-sm text-app-text">Owned now by {ownerNames}. Approving adds this person as a co-owner.</p>
                      <label className="flex items-start gap-2 text-sm text-app-text">
                        <input type="checkbox" checked={homeSold} disabled={!!reviewingAction}
                          onChange={e => setHomeSold(e.target.checked)} className="mt-0.5" />
                        This home was sold: end the current ownership
                      </label>
                      <p className="ml-6 text-xs text-app-text-secondary">Tick this only when the document shows the sale. {ownerNames} will stop owning the home and leave it. Other members stay.</p>
                    </>
                  ) : null}
                  {otherMembers > 0 ? (
                    <p className="text-xs text-app-text-secondary">
                      {otherMembers === 1 ? '1 other person lives' : `${otherMembers} other people live`} here on Pantopus and will stay. A new owner can see the household&apos;s shared records.
                    </p>
                  ) : null}
                </div>
              ) : null}
              {proofBlocked ? <p data-testid="claim-approve-blocked" className="text-xs text-app-text-secondary">{proofBlocked}</p> : null}
              <button onClick={() => handleApprove(claimDetail.claim.id)}
                disabled={!!reviewingAction || identityFailed || (!identityVerified && !identityConfirmed) || !!proofBlocked}
                className="w-full flex items-center justify-center gap-2 py-3 bg-emerald-600 text-white font-bold rounded-xl hover:bg-emerald-700 disabled:opacity-50 transition">
                {reviewingAction === 'approve' ? 'Approving...' : <><CheckCircle className="w-5 h-5" /> Approve</>}
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => setShowRejectModal(true)} disabled={!!reviewingAction}
                  className="flex items-center justify-center gap-1.5 py-2.5 border-2 border-red-300 bg-red-50 text-red-700 font-semibold rounded-xl hover:bg-red-100 disabled:opacity-50 transition">
                  <XCircle className="w-4.5 h-4.5" /> Reject
                </button>
                <button onClick={() => { setInfoNote(infoNoteFor(claimDetail)); setShowInfoModal(true); }} disabled={!!reviewingAction}
                  className="flex items-center justify-center gap-1.5 py-2.5 border-2 border-amber-300 bg-amber-50 text-amber-700 font-semibold rounded-xl hover:bg-amber-100 disabled:opacity-50 transition">
                  {reviewingAction === 'request_more_info' ? 'Sending...' : <><HelpCircle className="w-4.5 h-4.5" /> Request Info</>}
                </button>
              </div>
            </section>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center text-app-text-secondary text-sm">Failed to load claim details</div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-app-surface">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-app-border bg-app-surface">
        <button aria-label="Back" onClick={() => (window.history.length > 1 ? router.back() : router.replace('/app'))} className="p-1.5 hover:bg-app-hover rounded-lg transition"><ArrowLeft className="w-5 h-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text flex-1">Review Claims</h1>
        <span className="bg-violet-600 text-white text-xs font-bold px-2.5 py-1 rounded-full min-w-[24px] text-center">{claims.length}</span>
        <Link href="/app/admin/address-review" className="text-sm font-medium text-violet-700 dark:text-violet-300 hover:underline">Address review</Link>
        <button aria-label="Refresh" onClick={() => { setLoading(true); fetchClaims().finally(() => setLoading(false)); }} className="p-1.5 hover:bg-app-hover rounded-lg transition">
          <RefreshCw className={`w-4.5 h-4.5 text-app-text-secondary ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-24"><div className="animate-spin h-8 w-8 border-2 border-violet-600 border-t-transparent rounded-full" /></div>
      ) : claims.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24">
          <CheckCircle className="w-14 h-14 text-emerald-500 mb-4" />
          <p className="text-lg font-semibold text-app-text">All caught up!</p>
          <p className="text-sm text-app-text-secondary mt-1">No pending claims to review</p>
        </div>
      ) : (
        <div className="flex max-w-6xl mx-auto">
          {/* Left: claim list */}
          <div className={`w-full lg:w-[400px] lg:flex-shrink-0 lg:border-r lg:border-app-border overflow-y-auto p-4 ${selectedClaim ? 'hidden lg:block' : ''}`} style={{ maxHeight: 'calc(100vh - 57px)' }}>
            {renderClaimList()}
          </div>

          {/* Right: detail panel */}
          {renderDetailPanel()}
        </div>
      )}

      {/* Request info modal */}
      {showInfoModal && claimDetail && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center">
          <div className="w-full max-w-md mx-4 bg-app-surface rounded-xl shadow-2xl border border-app-border p-6">
            <h3 className="text-lg font-bold text-app-text mb-2">Request info</h3>
            <p className="text-sm text-app-text-secondary mb-3">Tell them what you need. They see this note in their notification and on their claim.</p>
            <textarea value={infoNote} onChange={e => setInfoNote(e.target.value)} rows={3} maxLength={1000}
              placeholder="e.g., Please upload a property tax bill with your name on it."
              className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-1 focus:ring-amber-500 resize-none mb-4" />
            <button onClick={() => handleReview(claimDetail.claim.id, 'request_more_info', infoNote.trim() || undefined)} disabled={!!reviewingAction}
              className="w-full py-3 bg-amber-600 text-white font-bold rounded-xl hover:bg-amber-700 disabled:opacity-50 transition mb-2">
              {reviewingAction === 'request_more_info' ? 'Sending...' : 'Send request'}
            </button>
            <button onClick={() => { setShowInfoModal(false); setInfoNote(DEFAULT_INFO_NOTE); }}
              className="w-full py-2.5 text-app-text-secondary font-medium hover:bg-app-hover rounded-xl transition">
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Reject reason modal */}
      {showRejectModal && claimDetail && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center">
          <div className="w-full max-w-md mx-4 bg-app-surface rounded-xl shadow-2xl border border-app-border p-6">
            <h3 className="text-lg font-bold text-app-text mb-2">Reject Claim</h3>
            <p className="text-sm text-app-text-secondary mb-3">Optionally provide a reason for rejection:</p>
            <textarea value={rejectNote} onChange={e => setRejectNote(e.target.value)} rows={3}
              placeholder="e.g., Document doesn't match address..."
              className="w-full text-sm px-3 py-2 border border-app-border rounded-lg bg-app-surface text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-1 focus:ring-red-500 resize-none mb-4" />
            <button onClick={() => handleReview(claimDetail.claim.id, 'reject', rejectNote || undefined)} disabled={!!reviewingAction}
              className="w-full py-3 bg-red-600 text-white font-bold rounded-xl hover:bg-red-700 disabled:opacity-50 transition mb-2">
              {reviewingAction === 'reject' ? 'Rejecting...' : 'Reject Claim'}
            </button>
            <button onClick={() => { setShowRejectModal(false); setRejectNote(''); }}
              className="w-full py-2.5 text-app-text-secondary font-medium hover:bg-app-hover rounded-xl transition">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
