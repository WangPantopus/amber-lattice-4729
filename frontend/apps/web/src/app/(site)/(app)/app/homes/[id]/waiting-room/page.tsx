'use client';

import { Suspense, useCallback, useEffect } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft, Mail, ShieldHalf, Hourglass, FileText, Clock,
  AlertCircle, KeyRound, Upload, ShieldCheck, LogOut, HelpCircle, ChevronRight,
} from 'lucide-react';
import { getAuthToken } from '@pantopus/api';
import { useQuery } from '@tanstack/react-query';
import { myClaimsQuery } from '@/lib/myHomes';
import { HIT_AREA, placeHomeQuery } from '@/components/archetypes/place';
import { useMailAvailable } from '@/components/place/fastVerify/useVerifyOptions';
import { ownerHref } from '@/components/place/fastVerify/version2';
import { claimOwnerCheck, ownerStep } from '@/components/place/fastVerify/ownerCheck';
import OwnerCheckPanel from '@/components/place/fastVerify/OwnerCheckPanel';
import { useHomeAccess } from '@/hooks/useHomeAccess';
import { useResidencyProgress } from '@/components/homes/useResidencyProgress';
import { residencyNextStep } from '@/components/homes/residencyGuidance';
import { removalLink } from '@/components/home/member-removals/removalModel';
import ErrorState from '@/components/ui/ErrorState';

interface StatusConfig {
  icon: typeof Mail;
  iconColor: string;
  iconBg: string;
  title: string;
  body: string;
}

function getStatusConfig(status: string, access: any): StatusConfig {
  switch (status) {
    case 'pending_postcard':
      return { icon: Mail, iconColor: '#0284c7', iconBg: 'bg-blue-100', title: 'Check your mailbox', body: 'A verification code has been mailed to this address. Enter the code to complete verification.' };
    case 'provisional_bootstrap':
      return { icon: ShieldHalf, iconColor: '#f59e0b', iconBg: 'bg-amber-100', title: 'Limited access', body: 'You have provisional access with limited features. Verify your address to unlock full home management.' };
    case 'pending_approval':
      return { icon: Hourglass, iconColor: '#0284c7', iconBg: 'bg-blue-100', title: 'Waiting for approval', body: 'A household member needs to approve your request. Refresh to check for updates.' };
    case 'pending_doc':
      return { icon: FileText, iconColor: '#f59e0b', iconBg: 'bg-amber-100', title: 'Verify with a document', body: 'A Pantopus reviewer checks the document you upload, and you get a notification when it\'s decided. If you haven\'t uploaded one yet, add it below.' };
    case 'provisional':
      if (access?.is_in_challenge_window) {
        return { icon: Clock, iconColor: '#0284c7', iconBg: 'bg-blue-100', title: 'Challenge window active', body: 'Your access is provisional while existing members can review. Full access will be granted once the window closes.' };
      }
      return { icon: ShieldHalf, iconColor: '#f59e0b', iconBg: 'bg-amber-100', title: 'Provisional access', body: 'Verify your address to unlock full home management features.' };
    case 'suspended_challenged':
      return { icon: AlertCircle, iconColor: '#dc2626', iconBg: 'bg-red-100', title: 'Access suspended', body: 'Someone in the household said you don\'t live here. If you verified this address by mail, Pantopus reviews it. Open Residency status to see where that stands.' };
    default:
      return { icon: Hourglass, iconColor: '#6b7280', iconBg: 'bg-gray-100', title: 'Verification required', body: 'Complete verification to access this home.' };
  }
}

function WaitingRoomContent() {
  const router = useRouter();
  const { id: homeId } = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const { access, loading, error, denied, needsVerification, reload } = useHomeAccess(homeId);
  const residency = useResidencyProgress(homeId);

  // The Place verify flow routes here with ?return=place; the param is
  // preserved across the method pages so the verified resident lands back
  // on /app/place (the B3 reveal).
  const returnToPlace = searchParams.get('return') === 'place';
  const returnQuery = returnToPlace ? '?return=place' : '';
  const mailAvailable = useMailAvailable(homeId);
  const checkOwnership = !!access && !needsVerification && !returnToPlace;
  const claims = useQuery(myClaimsQuery());
  const ownerClaim = claims.data?.claims.find(c => c.home_id === homeId && c.claim_type === 'owner' && c.status === 'under_review') ?? null;
  const ownerPending = !!ownerClaim;
  // VERIFY2: where an owner's ID and title check stands. It is the page for someone already let in; anyone still being let in
  // (a postcard on its way, an approval to wait for) sees it above that status.
  const ownerCheck = ownerClaim ? claimOwnerCheck(ownerClaim) : null;
  const showOwner = !!ownerCheck && ['checking', 'waiting', 'needs_document', 'person'].includes(ownerStep(ownerCheck));
  const verifiedDest = returnToPlace ? `/app/place?verified=1&home=${encodeURIComponent(homeId)}`
    : ownerPending || claims.isError ? '/app/homes' : `/app/homes/${homeId}/dashboard`;

  useEffect(() => { if (!getAuthToken()) router.push('/login'); }, [router]);

  // Auto-redirect once verified — back to /app/place if that's where we came from.
  useEffect(() => {
    if (!loading && access && !needsVerification && (!checkOwnership || !claims.isFetching)) {
      if (showOwner && !returnToPlace) return;
      router.replace(verifiedDest);
    }
  }, [loading, access, needsVerification, checkOwnership, claims.isFetching, showOwner, returnToPlace, router, verifiedDest]);

  const handleMoveOut = useCallback(() => {
    router.push(removalLink(homeId, 'self'));
  }, [homeId, router]);

  const status = (access as any)?.verification_status || 'unverified';
  // The access answer still says "pending approval" after the household said no; the residency answer knows.
  const waitingForAnswer = !error && status === 'pending_approval';
  if (loading || (waitingForAnswer && residency.loading)) return <div className="flex items-center justify-center min-h-[50vh]"><div className="animate-spin h-8 w-8 border-2 border-emerald-600 border-t-transparent rounded-full" /></div>;
  const ownerPage = ownerClaim ? ownerHref(homeId, ownerClaim.id) : '';
  const ownerPanel = showOwner && ownerCheck && ownerClaim ? (
    <OwnerCheckPanel
      homeId={homeId}
      owner={{ ...ownerCheck, claim_id: ownerCheck.claim_id ?? ownerClaim.id }}
      identity={ownerClaim.approval?.identity}
      onStart={() => router.push(ownerPage)}
      onUpload={() => router.push(`${ownerPage}&upload=1`)}
    />
  ) : null;
  if (ownerPanel && (denied || (access && !needsVerification && !returnToPlace))) {
    return (
      <div className="max-w-lg mx-auto px-4 py-6">
        <div className="flex items-center gap-3 mb-8">
          <button onClick={() => router.back()} aria-label="Back" className={`p-1.5 hover:bg-app-hover rounded-lg transition ${HIT_AREA.s30}`}>
            <ArrowLeft className="w-5 h-5 text-app-text" />
          </button>
          <p className="text-xl font-bold text-app-text">Verification Center</p>
        </div>
        {ownerPanel}
        <button onClick={() => router.push(denied ? '/app/homes' : `/app/place${placeHomeQuery(homeId)}`)} className="mt-8 w-full py-3 border border-app-border rounded-xl text-sm font-semibold text-app-text-secondary hover:bg-app-hover transition">
          Done
        </button>
      </div>
    );
  }
  if (error) {
    return (
      <div className="max-w-lg mx-auto px-4 py-6">
        {denied
          ? <>
            <ErrorState title="No access" message="You don't have access to this home's verification status." />
            <Link href="/app/homes" className="block text-center text-sm font-semibold text-emerald-600 hover:text-emerald-700">
              Back to My Homes
            </Link>
          </>
          : <ErrorState message={error} onRetry={reload} />}
      </div>
    );
  }

  const progress = waitingForAnswer ? residency.progress : null;
  const turnedDown = progress && (progress.next_step === 'resubmit' || ['review', 'ended', 'declined'].includes(progress.probation || ''))
    ? residencyNextStep(progress, homeId) : null;
  const config: StatusConfig = turnedDown
    ? { icon: AlertCircle, iconColor: '#f59e0b', iconBg: 'bg-amber-100', title: turnedDown.title, body: turnedDown.body }
    : getStatusConfig(status, access);
  const StatusIcon = config.icon;

  return (
    <div className="max-w-lg mx-auto px-4 py-6">
      <div className="flex items-center gap-3 mb-8">
        <button onClick={() => router.back()} aria-label="Back" className="p-1.5 hover:bg-app-hover rounded-lg transition">
          <ArrowLeft className="w-5 h-5 text-app-text" />
        </button>
        <h1 className="text-xl font-bold text-app-text">Verification Center</h1>
      </div>

      {ownerPanel ? <div className="mb-8 rounded-2xl border border-app-border bg-app-surface p-4">{ownerPanel}</div> : null}

      <div className="flex flex-col items-center text-center">
        {/* Status icon */}
        <div className={`w-20 h-20 rounded-full flex items-center justify-center mb-6 ${config.iconBg}`}>
          <StatusIcon className="w-10 h-10" style={{ color: config.iconColor }} />
        </div>

        <h2 className="text-2xl font-bold text-app-text mb-3">{config.title}</h2>
        <p className="text-sm text-app-text-secondary leading-relaxed mb-6 max-w-sm">{config.body}</p>

        {/* Challenge window countdown */}
        {status === 'provisional' && (access as any)?.is_in_challenge_window && (access as any)?.challenge_window_ends_at && (
          <div className="w-full flex items-center gap-3 bg-app-surface border border-app-border rounded-xl px-4 py-3 mb-4">
            <Clock className="w-5 h-5 text-emerald-600 flex-shrink-0" />
            <div className="text-left">
              <p className="text-xs text-app-text-secondary">Challenge window ends</p>
              <p className="text-sm font-semibold text-app-text">{new Date((access as any).challenge_window_ends_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</p>
            </div>
          </div>
        )}

        {/* Postcard expiry */}
        {status === 'pending_postcard' && (access as any)?.postcard_expires_at && (
          <div className="w-full flex items-center gap-3 bg-app-surface border border-app-border rounded-xl px-4 py-3 mb-4">
            <Mail className="w-5 h-5 text-emerald-600 flex-shrink-0" />
            <div className="text-left">
              <p className="text-xs text-app-text-secondary">Code expires</p>
              <p className="text-sm font-semibold text-app-text">{new Date((access as any).postcard_expires_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</p>
            </div>
          </div>
        )}

        {/* Action cards */}
        <div className="w-full space-y-2.5">
          {status === 'pending_postcard' && (
            <ActionCard icon={KeyRound} label="Enter verification code" desc="Enter the code from your postcard"
              onClick={() => router.push(`/app/homes/${homeId}/verify-postcard${returnQuery}`)} />
          )}

          {(['provisional_bootstrap', 'pending_doc', 'provisional', 'unverified'].includes(status)) && (
            <ActionCard icon={Upload} label="Upload proof" desc="A utility bill or lease reviewed by a person"
              onClick={() => router.push(`/app/homes/${homeId}/verify-residency${returnQuery}`)} />
          )}

          {!turnedDown && (status === 'pending_approval' || status === 'unverified' || status === 'provisional') && (
            <ActionCard icon={ShieldCheck} label="Landlord verification"
              desc={status === 'pending_approval' ? 'Check your approval status' : 'Request landlord approval'}
              onClick={() => router.push(`/app/homes/${homeId}/verify-landlord${returnQuery}`)} />
          )}

          {(status === 'suspended_challenged' || turnedDown) && (
            <ActionCard icon={Clock} label="Residency status" desc="See what happens next"
              onClick={() => router.push(`/app/homes/${homeId}/residency`)} />
          )}

          {mailAvailable && status !== 'pending_postcard' && status !== 'pending_approval' && (
            <ActionCard icon={Mail} label="Verify with mailed code" desc="Receive a code at this address"
              onClick={() => router.push(`/app/homes/${homeId}/verify-postcard${returnQuery}`)} />
          )}
        </div>

        {/* Bottom actions */}
        <div className="w-full mt-6 space-y-2">
          <button onClick={handleMoveOut} className="flex items-center justify-center gap-2 w-full py-3 text-sm font-medium text-red-600 hover:text-red-700">
            <LogOut className="w-4 h-4" /> This isn&apos;t my home
          </button>
          <button onClick={() => window.open('mailto:help@pantopus.com?subject=Verification%20Help', '_blank')} className="flex items-center justify-center gap-2 w-full py-2.5 text-sm text-app-text-secondary hover:text-app-text">
            <HelpCircle className="w-4 h-4" /> Request help
          </button>
          <button onClick={() => router.push(`/app/place${placeHomeQuery(homeId)}`)} className="w-full py-3 border border-app-border rounded-xl text-sm font-semibold text-app-text-secondary hover:bg-app-hover transition">
            Done
          </button>
          <button onClick={() => { void reload(); void residency.refresh(); }} className="w-full py-2 text-xs text-emerald-600 font-medium hover:text-emerald-700">
            Refresh status
          </button>
        </div>
      </div>
    </div>
  );
}

function ActionCard({ icon: Icon, label, desc, onClick }: { icon: typeof Mail; label: string; desc: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="w-full flex items-center gap-3 bg-app-surface border border-app-border rounded-xl px-4 py-3.5 hover:bg-app-hover transition text-left">
      <Icon className="w-5 h-5 text-emerald-600 flex-shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-app-text">{label}</p>
        <p className="text-xs text-app-text-secondary mt-0.5">{desc}</p>
      </div>
      <ChevronRight className="w-4 h-4 text-app-text-muted flex-shrink-0" />
    </button>
  );
}

export default function WaitingRoomPage() { return <Suspense><WaitingRoomContent /></Suspense>; }
