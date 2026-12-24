'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, CheckCircle, Check, Flag, Shield, User, UserPlus, X } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { approvalBlockedReason } from '@/components/homes/ClaimReviewApprovalPanel';
import { confirmStore } from '@/components/ui/confirm-store';
import { useResidencyQueue } from '@/components/home/residency/queue/useResidencyQueue';
import { ResidencyQueueContent } from '@/components/home/residency/queue/ResidencyQueueContent';
import { useSavedReviewDecisions } from '@/components/home/residency/useSavedReviewDecisions';
import { RETURN_REFRESH_MS, transientFailure } from '@/components/home/returnRefresh';

type ClaimTab = 'ownership' | 'residency';

// A claim on a home that already has an owner, or a disputed one: Pantopus decides it, and the server keeps who made it
// and their documents from the people at the home (homeClaimRoutingService.isAgainstHousehold).
const pantopusDecides = (claim: { routing_classification?: string | null; claim_phase_v2?: string | null; challenge_state?: string | null }) =>
  claim.routing_classification === 'challenge_claim' || claim.claim_phase_v2 === 'challenged' || claim.challenge_state === 'challenged';

function ReviewClaimContent() {
  const router = useRouter();
  const { id: homeId } = useParams<{ id: string }>();

  const [claims, setClaims] = useState<any[]>([]);
  const savedDecisions = useSavedReviewDecisions(homeId);
  const [comparison, setComparison] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState<ClaimTab>(searchParams.get('tab') === 'residency' ? 'residency' : 'ownership');
  const residencyQueue = useResidencyQueue(homeId, activeTab === 'residency');
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const generation = useRef(0), epoch = useRef(0);

  useEffect(() => { if (!getAuthToken()) router.push('/login'); }, [router]);

  // A background re-check (coming back to the page) keeps what's shown through a network or server blip.
  const fetchClaims = useCallback(async (background = false) => {
    if (!homeId) return;
    const request = ++generation.current;
    const token = getAuthToken();
    const marker = localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY);
    const [ownershipRes, comparisonRes] = await Promise.allSettled([
      api.homeOwnership.getHomeOwnershipClaims(homeId),
      api.homeOwnership.getOwnershipClaimComparison(homeId),
    ]);
    if (request !== generation.current || token !== getAuthToken() || marker !== localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY)) return;
    const blip = (result: PromiseSettledResult<unknown>) => background && result.status === 'rejected' && transientFailure(result.reason);
    if (!blip(ownershipRes)) {
      setClaims(ownershipRes.status === 'fulfilled' ? ownershipRes.value.claims || [] : []);
      setLoadError(ownershipRes.status === 'rejected' ? 'Current ownership claims could not be loaded. Reload to check access.' : '');
    }
    if (!blip(comparisonRes)) setComparison(comparisonRes.status === 'fulfilled' ? comparisonRes.value : null);
  }, [homeId]);

  useEffect(() => {
    let active = true;
    setLoading(true); setClaims([]); setComparison(null); setLoadError('');
    void fetchClaims().catch(() => { if (active) setLoadError('Current ownership claims could not be loaded.'); })
      .finally(() => { if (active) setLoading(false); });
    const retireGeneration = () => { generation.current++; epoch.current++; };
    const invalidate = () => { retireGeneration(); setClaims([]); setComparison(null); setActionLoading(null); };
    const changed = () => { invalidate(); setReload(n => n + 1); };
    // Coming back keeps the claims on screen and re-reads them behind the scenes at most every 30 s. Only an
    // account change clears the page.
    let lastRead = Date.now(), reading = false;
    const resume = () => {
      if (document.visibilityState === 'hidden' || reading || Date.now() - lastRead < RETURN_REFRESH_MS) return;
      lastRead = Date.now(); reading = true;
      void fetchClaims(true).catch(() => {}).finally(() => { reading = false; });
    };
    const storage = (event: StorageEvent) => { if (event.key === null || event.key === api.AUTH_SESSION_CHANGE_KEY) changed(); };
    const unsubscribe = api.onTokenChange(changed);
    window.addEventListener('storage', storage); window.addEventListener('focus', resume); document.addEventListener('visibilitychange', resume);
    return () => { active = false; retireGeneration(); unsubscribe(); window.removeEventListener('storage', storage);
      window.removeEventListener('focus', resume); document.removeEventListener('visibilitychange', resume); };
  }, [fetchClaims, reload]);

  const handleOwnershipReview = useCallback(async (claimId: string, action: 'approve' | 'reject' | 'flag') => {
    setActionLoading(claimId);
    try {
      const { claim, approval } = await api.homeOwnership.getOwnershipClaimDetail(homeId!, claimId);
      if (!claim.review_token) throw new Error('Reopen the claim before reviewing it.');
      // Approval needs a confirmed identity and a checked document; say which is missing first.
      const blocked = action === 'approve' && approval ? approvalBlockedReason(approval) : null;
      if (blocked) { toast.info(blocked); return; }
      const labels = { approve: 'Approve', reject: 'Reject', flag: 'Flag for review' };
      const verifiedCount = claim.evidence.filter(e => e.eligible_for_review === true).length;
      const yes = await confirmStore.open({
        title: labels[action],
        description: `This is a ${claim.claim_type} claim with ${verifiedCount} verified evidence record(s). ${labels[action]} this claim?`,
        confirmLabel: labels[action],
        variant: action === 'approve' ? 'primary' : 'destructive',
      });
      if (!yes) return;
      await api.homeOwnership.reviewOwnershipClaim(homeId!, claimId, { action, review_token: claim.review_token });
      toast.success(`Claim ${action === 'flag' ? 'flagged' : action + 'd'}`);
      await fetchClaims();
    } catch (err: any) { toast.error(err?.message || 'Failed to review claim'); }
    finally { setActionLoading(null); }
  }, [homeId, fetchClaims]);

  const handleRelationshipAction = useCallback(async (
    claim: any,
    action: 'invite_to_household' | 'decline_relationship' | 'flag_unknown_person',
  ) => {
    if (action !== 'invite_to_household') {
      router.push(`/app/homes/${homeId}/owners/review-claim/relationship?claimId=${encodeURIComponent(claim.id)}&action=${action}`);
      return;
    }
    // A background re-read doesn't cancel this; an account change or reload does.
    const opening = epoch.current;
    const claimId = claim.id;
    const isOwnerClaim = (claim.claim_type || 'owner') === 'owner';
    const actionMeta = {
      invite_to_household: {
        title: isOwnerClaim ? 'Invite claimant as owner' : 'Invite claimant to household',
        description: isOwnerClaim
          ? 'This sends a co-owner invitation. After identity confirmation, they become a verified owner of this home.'
          : 'This sends the claimant a merge invitation so they can attach to the verified household after identity confirmation.',
        confirmLabel: isOwnerClaim ? 'Invite as owner' : 'Send invite',
        variant: 'primary' as const,
      },
    };

    const yes = await confirmStore.open(actionMeta[action]);
    if (!yes || opening !== epoch.current) return;

    setActionLoading(claimId);
    try {
      await api.homeOwnership.resolveOwnershipClaimRelationship(homeId!, claimId, { action });
      toast.success('Invitation sent.');
      await fetchClaims();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update claimant relationship');
    } finally {
      setActionLoading(null);
    }
  }, [homeId, fetchClaims, router]);

  const pendingClaims = comparison?.claims?.length
    ? comparison.claims.filter((claim: any) =>
      ['initiated', 'evidence_submitted', 'under_review', 'challenged'].includes(claim.claim_phase_v2)
    )
    : claims.filter((c: any) =>
      ['submitted', 'pending_review', 'pending_challenge_window', 'needs_more_info'].includes(c.state)
    );
  return (
    <div className="max-w-3xl mx-auto px-4 py-6">
      <div className="flex items-center gap-3 mb-6">
        <button onClick={() => router.back()} aria-label="Back" className="p-1.5 hover:bg-app-hover rounded-lg transition">
          <ArrowLeft className="w-5 h-5 text-app-text" />
        </button>
        <h1 className="text-xl font-bold text-app-text">Review Claims</h1>
      </div>

      <div className="mb-5 flex flex-wrap gap-x-4 gap-y-2">
        {savedDecisions.relationship && <Link href={`/app/homes/${homeId}/owners/review-claim/relationship`} prefetch={false}
          className="inline-flex min-h-11 items-center text-sm underline">Check an unfinished ownership decision</Link>}
        {savedDecisions.residency && <Link href={`/app/homes/${homeId}/owners/review-claim/residency`} prefetch={false}
          className="inline-flex min-h-11 items-center text-sm underline">Check an unfinished residency decision</Link>}
        <Link href={`/app/homes/${homeId}/owners/review-claim/history`} prefetch={false}
          className="inline-flex min-h-11 items-center text-sm underline">Your past decisions</Link>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 mb-5">
        {(['ownership', 'residency'] as ClaimTab[]).map((tab) => {
          const count = tab === 'ownership' ? (!loading && !loadError ? pendingClaims.length : null)
            : residencyQueue.phase === 'ready' ? residencyQueue.claims.length : null;
          return (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`flex-1 py-2.5 rounded-lg text-sm font-semibold capitalize transition ${
                activeTab === tab ? 'bg-emerald-600 text-white' : 'bg-app-surface-sunken text-app-text-secondary'
              }`}>
              {tab} {count !== null && count > 0 ? `(${count})` : ''}
            </button>
          );
        })}
      </div>

      {activeTab === 'ownership' && loadError && <div role="alert" className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
        <p>{loadError}</p><button className="underline" onClick={() => setReload(n => n + 1)}>Reload claims</button>
      </div>}

      {/* Ownership Claims */}
      {activeTab === 'ownership' && loading && <p role="status">Checking current ownership claims…</p>}
      {activeTab === 'ownership' && !loading && !loadError && (
        pendingClaims.length === 0 ? (
          <div className="text-center py-16">
            <CheckCircle className="w-10 h-10 mx-auto text-app-text-muted mb-3" />
            <p className="text-sm text-app-text-secondary">No pending ownership claims</p>
          </div>
        ) : (
          <div className="space-y-4">
            {pendingClaims.map((claim: any) => (
              <div key={claim.id} className="bg-app-surface border border-app-border rounded-xl p-4">
                {/* Claimant info */}
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-10 h-10 rounded-full bg-app-surface-sunken flex items-center justify-center flex-shrink-0">
                    <User className="w-5 h-5 text-app-text-secondary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-app-text">
                      {claim.claimant?.name || claim.claimant?.username || (pantopusDecides(claim) ? 'Someone' : 'Unknown claimant')}
                    </p>
                    <p className="text-xs text-app-text-muted">
                      Method: {claim.claimant?.method || claim.method || 'Unknown'}
                      {claim.claimant?.account_age_days != null && ` · Account: ${claim.claimant.account_age_days}d old`}
                    </p>
                  </div>
                  {(claim.claimant?.risk_score || claim.risk_score) != null && (
                    <span className={`text-xs font-semibold px-2 py-0.5 rounded ${
                      (claim.claimant?.risk_score || claim.risk_score) > 50 ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'
                    }`}>
                      Risk: {claim.claimant?.risk_score || claim.risk_score}
                    </span>
                  )}
                </div>

                {/* State badge */}
                <div className="mb-3 flex flex-wrap gap-2">
                  <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-700">
                    {(claim.claim_phase_v2 || claim.state || '').replace(/_/g, ' ')}
                  </span>
                  {claim.claim_strength ? (
                    <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                      Strength: {String(claim.claim_strength).replace(/_/g, ' ')}
                    </span>
                  ) : null}
                  {claim.routing_classification ? (
                    <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-blue-100 text-blue-700">
                      Route: {String(claim.routing_classification).replace(/_/g, ' ')}
                    </span>
                  ) : null}
                </div>

                {pantopusDecides(claim) ? (
                  <div className="mb-3 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
                    <Shield className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-700" />
                    <p className="text-sm text-amber-800">
                      This home already has an owner, so Pantopus reviews this claim. You can’t see who made it or their documents, and there’s nothing for you to decide.
                    </p>
                  </div>
                ) : null}

                {/* Actions */}
                {actionLoading === claim.id ? (
                  <div className="flex justify-center py-3">
                    <div className="animate-spin h-5 w-5 border-2 border-emerald-600 border-t-transparent rounded-full" />
                  </div>
                ) : pantopusDecides(claim) ? (
                  <div className="inline-flex items-center gap-2 rounded-full bg-app-surface-sunken px-3 py-2 text-sm font-semibold text-app-text-secondary">
                    <Shield className="h-4 w-4" />
                    Pantopus reviews this
                  </div>
                ) : comparison?.incumbent?.has_verified_owner && ['initiated', 'evidence_submitted', 'under_review'].includes(claim.claim_phase_v2 || '') ? (
                  <div className="flex items-center gap-2">
                    <button onClick={() => handleRelationshipAction(claim, 'invite_to_household')}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2.5 bg-green-700 text-white rounded-lg text-sm font-semibold hover:bg-green-800 transition">
                      <UserPlus className="w-4 h-4" /> {(claim.claim_type || 'owner') === 'owner' ? 'Invite as owner' : 'Invite'}
                    </button>
                    <button onClick={() => handleRelationshipAction(claim, 'decline_relationship')}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2.5 border border-app-border bg-app-surface-sunken text-app-text rounded-lg text-sm font-semibold hover:bg-app-hover transition">
                      Continue review
                    </button>
                    <button onClick={() => handleRelationshipAction(claim, 'flag_unknown_person')} title="Flag unknown claimant"
                      className="w-10 h-10 flex items-center justify-center border border-amber-200 bg-amber-50 rounded-lg hover:bg-amber-100 transition">
                      <Flag className="w-4 h-4 text-amber-500" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <button onClick={() => handleOwnershipReview(claim.id, 'approve')}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2.5 bg-green-700 text-white rounded-lg text-sm font-semibold hover:bg-green-800 transition">
                      <Check className="w-4 h-4" /> Approve
                    </button>
                    <button onClick={() => handleOwnershipReview(claim.id, 'reject')}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2.5 border border-red-200 bg-red-50 text-red-600 rounded-lg text-sm font-semibold hover:bg-red-100 transition">
                      <X className="w-4 h-4" /> Reject
                    </button>
                    <button onClick={() => handleOwnershipReview(claim.id, 'flag')} title="Flag as suspicious"
                      className="w-10 h-10 flex items-center justify-center border border-amber-200 bg-amber-50 rounded-lg hover:bg-amber-100 transition">
                      <Flag className="w-4 h-4 text-amber-500" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      )}

      {activeTab === 'residency' && <section aria-label="Current residency claims">
        <ResidencyQueueContent homeId={homeId} queue={residencyQueue} />
      </section>}
    </div>
  );
}

export default function ReviewClaimPage() { return <Suspense><ReviewClaimContent /></Suspense>; }
