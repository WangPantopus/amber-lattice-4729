'use client';

import { useCallback, useState, useRef, useEffect } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ChevronLeft, FileText, Upload, X } from 'lucide-react';
import * as api from '@pantopus/api';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useClaimUploadSession } from '@/components/home/useClaimUploadSession';
import { openInfoRequest } from '@/components/homes/ClaimApprovalChecklist';
import ClaimInfoRequestNote from '@/components/homes/ClaimInfoRequestNote';
import { NextDocumentNote } from '@/components/homes/RefusedHomes';
import { myClaimsQuery } from '@/lib/myHomes';
import { toast } from '@/components/ui/toast-store';
import { useHomeAccess } from '@/hooks/useHomeAccess';
import { invalidateVerifyOptions, useVerifyOptions } from '@/components/place/fastVerify/useVerifyOptions';
import { isVersion2 } from '@/components/place/fastVerify/version2';
import { startOwnerIdCheck } from '@/components/place/fastVerify/ownerCheck';
import OwnerCheckPanel from '@/components/place/fastVerify/OwnerCheckPanel';
import { failureMessage, shareFailure } from '@/components/home/share/shareFailure';
import { queryKeys } from '@/lib/query-keys';

type EvidenceType = 'deed' | 'closing_disclosure' | 'tax_bill' | 'utility_bill' | 'lease';

const DOC_OPTIONS: { id: EvidenceType; label: string; desc: string }[] = [
  { id: 'deed', label: 'Deed', desc: 'Property deed or title document' },
  { id: 'closing_disclosure', label: 'Closing Disclosure', desc: 'Settlement statement from purchase' },
  { id: 'tax_bill', label: 'Property Tax Statement', desc: 'Tax bill showing property owner' },
  { id: 'utility_bill', label: 'Utility Bill', desc: 'Electric, gas, water, or internet bill at this address' },
  { id: 'lease', label: 'Lease Agreement', desc: 'Current rental or lease agreement' },
];

const ACCEPT_TYPES = 'application/pdf,image/jpeg,image/png,image/webp,image/heic';
const MAX_SIZE_MB = 25;

function sameHomeId(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

function isClaimUsableForEvidence(status: string | undefined): boolean {
  if (!status) return false;
  return ['draft', 'submitted', 'under_review', 'pending', 'initiated', 'needs_more_info'].includes(status);
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ClaimEvidencePage() {
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const homeId = params.id as string;
  const uploadSession = useClaimUploadSession(homeId);
  // A claim on a Home someone else added gives no way in until it's approved, so its dashboard
  // can't open; My Homes lists the claim.
  const { denied: noHomeAccess } = useHomeAccess(homeId);
  const uploadOperation = useRef<{ file: File; type: string; id: string } | null>(null);
  const submitInFlight = useRef(false);
  const savedClaim = useRef<string | undefined>(undefined);
  const existingClaimId = searchParams.get('claimId') || undefined;

  // What a Pantopus reviewer asked for on this claim (Request info), until a document answers it.
  const myClaims = useQuery({ ...myClaimsQuery(), ...(existingClaimId ? { staleTime: 0 } : {}) });
  const claimForNote = (myClaims.data?.claims ?? []).find((c) => sameHomeId(c.home_id, homeId) && c.claim_type === 'owner'
    && c.status === 'under_review' && (!existingClaimId || c.id === existingClaimId));
  const asked = claimForNote ? openInfoRequest(claimForNote) : null;

  // VERIFY2: an owner's ID and title check comes before the upload, and the claim's page says where it stands. Someone
  // who hasn't said they own the home yet says so by being here. Without version 2 this page is today's upload.
  const queryClient = useQueryClient();
  const verify = useVerifyOptions(homeId);
  // A slow answer doesn't hold today's form: after a few seconds this visit goes on without the ID check.
  const [tooLate, setTooLate] = useState(false);
  useEffect(() => {
    if (!verify.loading) return;
    const timer = setTimeout(() => setTooLate(true), 4000);
    return () => clearTimeout(timer);
  }, [verify.loading]);
  const waiting = verify.loading && !tooLate;
  const idOff = verify.data?.options.some((option) => option.id === 'id' && (option.reason === 'UNAVAILABLE' || option.reason === 'OFF')) === true;
  const ownerCheck = isVersion2(verify.data) && !tooLate
    ? verify.data.owner ?? { claim_id: null, state: 'can_start' as const, id_check_available: !idOff, opens_at: null, title: null, needs_document: false } : null;
  const [uploadInstead, setUploadInstead] = useState(searchParams.get('upload') === '1');
  const [startingId, setStartingId] = useState(false);
  // Back from Stripe, or the check turned out to be on its way already: read where it stands.
  const [readAgain, setReadAgain] = useState(searchParams.get('returned') === '1' ? 1 : 0);
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setStartingId(false);
      // The claim may have been filed on the way out, so the home's answer comes first.
      void invalidateVerifyOptions(queryClient, homeId).then(() => setReadAgain((n) => n + 1));
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, [queryClient, homeId]);
  const canStart = ownerCheck?.state === 'can_start' || ownerCheck?.state === 'id_needed';
  // A reviewer's request is answered with a document, and so is a home where no ID check can start.
  const showUpload = !ownerCheck || uploadInstead || !!asked || (canStart && !ownerCheck.id_check_available);
  const startId = async () => {
    if (startingId || !uploadSession.scope) return;
    setStartingId(true);
    try {
      await uploadSession.assertCurrent();
      const { url } = await startOwnerIdCheck(homeId, ownerCheck?.claim_id ?? existingClaimId ?? null, uploadSession.scope.session_scope);
      if (url) { window.location.assign(url); return; }
      await Promise.all([verify.refetch(), queryClient.invalidateQueries({ queryKey: queryKeys.placeMyClaims() })]);
      setReadAgain((n) => n + 1);
    } catch (failure) {
      const { code } = shareFailure(failure);
      if (code === 'IDENTITY_CHECK_PROCESSING' || code === 'IDENTITY_ALREADY_CONFIRMED') {
        await verify.refetch();
        setReadAgain((n) => n + 1);
      } else toast.error(failureMessage(failure, 'Your ID check couldn’t start. Please try again, or upload a deed or tax bill.'));
    }
    setStartingId(false);
  };

  const [selectedDoc, setSelectedDoc] = useState<EvidenceType | null>(null);
  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    savedClaim.current = undefined; uploadOperation.current = null;
    setPickedFile(null); setSelectedDoc(null);
  }, [homeId, existingClaimId, uploadSession.scope?.actor_id, uploadSession.scope?.session_scope]);

  const pickDocument = useCallback(() => {
    if (uploadSession.scope) fileInputRef.current?.click();
  }, [uploadSession.scope]);

  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !uploadSession.scope) return;
    if (file.size > MAX_SIZE_MB * 1024 * 1024) {
      toast.error(`Please select a file smaller than ${MAX_SIZE_MB} MB.`);
      return;
    }
    setPickedFile(file);
    e.target.value = '';
  }, [uploadSession.scope]);

  const removeFile = useCallback(() => {
    setPickedFile(null);
  }, []);

  const handleSubmit = useCallback(async () => {
    if (submitInFlight.current || !uploadSession.scope) return;
    if (!selectedDoc) {
      toast.error('Please select what kind of document you are uploading.');
      return;
    }
    if (!pickedFile) {
      toast.error('Please select a document to upload.');
      return;
    }

    submitInFlight.current = true;
    setSubmitting(true);
    try {
      await uploadSession.assertCurrent();
      let claimId = savedClaim.current || existingClaimId;
      let claimCreateErr: { statusCode?: number; data?: { code?: string; error?: string } } | null = null;
      let routingClassification: string | undefined;

      if (!claimId) {
        try {
          const claimRes = await api.homeOwnership.submitOwnershipClaim(homeId, {
            claim_type: 'owner',
            method: 'doc_upload',
          }, uploadSession.scope.session_scope);
          claimId = claimRes.claim?.id;
          await uploadSession.assertCurrent();
          savedClaim.current = claimId;
          routingClassification = claimRes.claim?.routing_classification || undefined;
        } catch (claimErr: unknown) {
          claimCreateErr = claimErr as { statusCode?: number; data?: { code?: string; error?: string } };
          console.warn('[Evidence] Failed to create claim:', claimErr);
        }
      }

      if (!claimId) {
        try {
          const claimsRes = await api.homeOwnership.getMyOwnershipClaims(uploadSession.scope.session_scope);
          const matchingClaim = claimsRes?.claims?.find(
            (c: { home_id: string; status: string; claim_type?: string }) =>
              sameHomeId(c.home_id, homeId) && c.claim_type === 'owner' && isClaimUsableForEvidence(c.status)
          );
          if (matchingClaim?.id) claimId = matchingClaim.id;
        } catch {
          // ignore
        }
      }

      if (!claimId) {
        const code = claimCreateErr?.data?.code;
        const status = claimCreateErr?.statusCode;
        const blockedByOther =
          status === 409 &&
          (code === 'EXISTING_IN_FLIGHT_CLAIM' || code === 'DUPLICATE_CLAIM');
        toast.error(
          blockedByOther
            ? 'Another household member\'s ownership verification is already in progress, so you can\'t upload on this screen. Use Find homes to request to join, or Support if this seems wrong.'
            : code === 'CLAIM_TOO_SOON' && claimCreateErr?.data?.error ? claimCreateErr.data.error
            : 'Could not create or find your ownership claim. Please try again.'
        );
        setSubmitting(false);
        return;
      }

      // Whether anyone else owns or claims the home is never said once the new screens are on (VERIFY2).
      if (routingClassification === 'parallel_claim' && !ownerCheck) {
        toast.info(
          'Another person has a pending claim on this address. You can still submit your own claim and your evidence will stay attached only to your claim.',
          6000,
        );
      }

      if (routingClassification === 'challenge_claim' && !ownerCheck) {
        toast.info('Someone already owns this home on Pantopus. Pantopus reviews your claim, and the current owner can’t see your documents.', 6000);
      }

      savedClaim.current = claimId;
      await uploadSession.assertCurrent();
      if (!uploadOperation.current || uploadOperation.current.file !== pickedFile || uploadOperation.current.type !== selectedDoc) {
        uploadOperation.current = { file: pickedFile, type: selectedDoc, id: crypto.randomUUID() };
      }
      setUploading(true);
      await api.upload.uploadOwnershipEvidence(homeId, claimId, pickedFile, selectedDoc, uploadOperation.current.id, uploadSession.scope.session_scope);
      await uploadSession.assertCurrent();
      setUploading(false);
      if (ownerCheck) {
        void invalidateVerifyOptions(queryClient, homeId);
        void queryClient.invalidateQueries({ queryKey: queryKeys.placeMyClaims() });
      }

      const submittedParams = new URLSearchParams();
      if (routingClassification === 'parallel_claim' && !ownerCheck) submittedParams.set('parallel', '1');
      if (routingClassification === 'challenge_claim' && !ownerCheck) submittedParams.set('challenge', '1');
      const submittedPath = submittedParams.toString()
        ? `/app/homes/${homeId}/claim-owner/submitted?${submittedParams.toString()}`
        : `/app/homes/${homeId}/claim-owner/submitted`;
      router.push(submittedPath);
    } catch (err: unknown) {
      setUploading(false);
      toast.error(err instanceof Error ? err.message : 'Could not upload evidence. Please try again.');
    } finally {
      submitInFlight.current = false;
      setSubmitting(false);
    }
  }, [homeId, existingClaimId, selectedDoc, pickedFile, uploadSession, router, ownerCheck, queryClient]);

  // An approved claim is closed too: its owner is told they are confirmed (VERIFY2, below).
  if (existingClaimId && !claimForNote && uploadSession.scope && ownerCheck?.state !== 'confirmed') {
    if (myClaims.isFetching || waiting) return <p className="p-6" role="status">Checking your claim…</p>;
    if (myClaims.isError) return <button className="p-6 underline" onClick={() => void myClaims.refetch()}>Retry claim status</button>;
    return <div className="space-y-3 p-6"><p>This claim is closed or unavailable.</p>
      <Link href="/app/homes" className="underline">Back to My Homes</Link></div>;
  }

  if (!uploadSession.scope) return <div className="p-6"><p role="status">{uploadSession.error || 'Verifying your current session…'}</p>
    {uploadSession.error && <button type="button" onClick={uploadSession.retry}>Retry</button>}</div>;
  if (waiting) return <div className="p-6"><p role="status">Verifying your current session…</p></div>;
  if (ownerCheck && !showUpload) {
    return (
      <div className="min-h-screen bg-app-surface-raised">
        <main className="max-w-xl mx-auto px-4 py-8" data-testid="owner-check">
          <Link
            href={noHomeAccess ? '/app/homes' : `/app/homes/${homeId}/dashboard`}
            className="inline-flex items-center gap-1 text-sm text-app-text-secondary hover:text-app-text mb-6"
          >
            <ChevronLeft className="w-4 h-4" />
            {noHomeAccess ? 'Back to My Homes' : 'Back to dashboard'}
          </Link>
          <OwnerCheckPanel
            key={readAgain}
            homeId={homeId}
            owner={{ ...ownerCheck, claim_id: ownerCheck.claim_id ?? existingClaimId ?? null }}
            identity={claimForNote?.approval?.identity}
            returned={readAgain > 0}
            busy={startingId}
            onStart={() => void startId()}
            onUpload={() => setUploadInstead(true)}
          />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-app-surface-raised">
      <main className="max-w-xl mx-auto px-4 py-8">
        {ownerCheck && uploadInstead ? (
          <button
            type="button"
            onClick={() => setUploadInstead(false)}
            className="-mt-3 mb-3 inline-flex min-h-11 items-center gap-1 text-sm text-app-text-secondary hover:text-app-text"
          >
            <ChevronLeft className="w-4 h-4" />
            Back
          </button>
        ) : (
        <Link
          href={noHomeAccess ? '/app/homes' : `/app/homes/${homeId}/dashboard`}
          className="inline-flex items-center gap-1 text-sm text-app-text-secondary hover:text-app-text mb-6"
        >
          <ChevronLeft className="w-4 h-4" />
          {noHomeAccess ? 'Back to My Homes' : 'Back to dashboard'}
        </Link>
        )}

        <h1 className="text-2xl font-bold text-app-text mb-2">Upload evidence</h1>
        <p className="text-app-text-secondary text-[15px] leading-relaxed mb-6">
          Upload a document that supports your ownership claim. A reviewer must inspect and verify it before deciding the claim.
        </p>

        {asked ? <ClaimInfoRequestNote request={asked} className="mb-6" /> : null}
        <NextDocumentNote homeId={homeId} claimType="owner" className="mb-6" />

        <div className="flex gap-3 p-4 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-xl mb-6">
          <FileText className="w-5 h-5 text-blue-600 dark:text-blue-400 flex-shrink-0 mt-0.5" />
          <p className="text-sm text-blue-800 dark:text-blue-200">
            For ownership verification, please upload a deed, closing disclosure, or property tax statement. Utility
            bills and leases can be used for residency verification.
          </p>
        </div>

        {/* Document type */}
        <label className="block text-sm font-semibold text-app-text mb-3">1. Select document type</label>
        <div className="space-y-2 mb-6">
          {DOC_OPTIONS.map((doc) => (
            <button
              key={doc.id}
              type="button"
              onClick={() => setSelectedDoc(doc.id)}
              className={`w-full flex items-center gap-3 p-4 rounded-xl border text-left transition-colors ${
                selectedDoc === doc.id
                  ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/30'
                  : 'border-app-border bg-app-surface hover:border-app-border'
              }`}
            >
              <div
                className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                  selectedDoc === doc.id ? 'bg-primary-100 dark:bg-primary-900/50' : 'bg-app-surface-sunken'
                }`}
              >
                <FileText className={`w-5 h-5 ${selectedDoc === doc.id ? 'text-primary-600' : 'text-app-text-muted'}`} />
              </div>
              <div className="flex-1 min-w-0">
                <p className={`text-sm font-medium ${selectedDoc === doc.id ? 'text-primary-700 dark:text-primary-300' : 'text-app-text'}`}>
                  {doc.label}
                </p>
                <p className="text-xs text-app-text-secondary mt-0.5">{doc.desc}</p>
              </div>
              {selectedDoc === doc.id && (
                <span className="w-5 h-5 rounded-full bg-primary-600 flex items-center justify-center text-white text-xs">✓</span>
              )}
            </button>
          ))}
        </div>

        {/* Upload area */}
        {selectedDoc && (
          <>
            <label className="block text-sm font-semibold text-app-text mb-3">2. Upload your document</label>
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPT_TYPES}
              onChange={handleFileChange}
              className="hidden"
            />
            <div
              role="button"
              tabIndex={0}
              onClick={pickDocument}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  pickDocument();
                }
              }}
              className={`w-full flex flex-col items-center justify-center gap-2 p-8 rounded-xl border-2 border-dashed transition-colors cursor-pointer ${
                pickedFile
                  ? 'border-primary-500 bg-primary-50/50 dark:bg-primary-900/20'
                  : 'border-app-border hover:border-app-text-muted hover:bg-app-surface-sunken'
              }`}
            >
              {pickedFile ? (
                <div className="flex items-center gap-3 w-full max-w-md">
                  <div className="w-12 h-12 rounded-lg bg-primary-100 dark:bg-primary-900/50 flex items-center justify-center flex-shrink-0">
                    <FileText className="w-6 h-6 text-primary-600" />
                  </div>
                  <div className="flex-1 min-w-0 text-left">
                    <p className="text-sm font-medium text-app-text truncate">{pickedFile.name}</p>
                    <p className="text-xs text-app-text-secondary">{formatFileSize(pickedFile.size)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeFile();
                    }}
                    className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                    aria-label="Remove file"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              ) : (
                <>
                  <Upload className="w-10 h-10 text-app-text-muted" />
                  <span className="text-sm font-medium text-app-text-secondary">Click to select document</span>
                  <span className="text-xs text-app-text-muted">PDF, JPG, PNG — max {MAX_SIZE_MB} MB</span>
                </>
              )}
            </div>
          </>
        )}

        {/* Submit */}
        <button
          type="button"
          onClick={handleSubmit}
          disabled={!uploadSession.scope || !selectedDoc || !pickedFile || submitting}
          className="mt-6 w-full py-3 px-4 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold flex items-center justify-center gap-2"
        >
          {submitting ? (
            <>
              <span className="animate-spin inline-block w-4 h-4 border-2 border-white/30 border-t-white rounded-full" />
              {uploading ? 'Uploading...' : 'Submitting...'}
            </>
          ) : (
            'Submit for review'
          )}
        </button>

        <p className="text-center text-xs text-app-text-muted mt-6">
          Your submission will be reviewed. You&apos;ll receive a notification when the review is complete.
        </p>
      </main>
    </div>
  );
}
