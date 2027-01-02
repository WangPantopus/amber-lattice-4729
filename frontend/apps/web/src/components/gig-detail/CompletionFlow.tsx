'use client';

import { getErrorMessage } from '@pantopus/utils';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Wrench,
  CheckCircle,
  AlertTriangle,
  Package,
  Square,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import AskSupportAboutTask from '@/components/payments/AskSupportAboutTask';
import EndTask from './EndTask';
import NewTime from './NewTime';
import TaskCases from './TaskCases';
import * as api from '@pantopus/api';
import FileUpload, { CompletionProofImage } from '@/components/FileUpload';
import TipModal, { tipId, tipRecoverySlot, verifyTipPreview } from '@/components/payments/TipModal';
import { toast } from '@/components/ui/toast-store';
import GigBusinessPrompts from './GigBusinessPrompts';
import SaveTaskToHome from './SaveTaskToHome';
import { WorkerAckBanner, type WorkerAcknowledgement } from './CompletionActionCards';
import GigStopDialog from './GigStopDialog';
import NoShowModal from './NoShowModal';
import type { GigStopAction } from '@pantopus/api';
import { launchFeatures } from '@/lib/featureFlags';

/** Shape of gig data used by CompletionFlow */
interface CompletionGigData extends WorkerAcknowledgement {
  /** Two people agreed on it in private: nobody else is ever asked. */
  private_visit?: boolean;
  price?: number | string;
  /** The worker as the task names them (their Local Profile), sent to the poster and the worker. */
  acceptedBy?: { type?: string | null; displayName?: string | null } | null;
  payment_status?: string;
  completion_photos?: string[];
  delivery_proof_required?: boolean;
  completion_review?: string | null;
  completion_note?: string;
  completion_checklist?: Array<{ item: string; done: boolean }>;
  worker_completed_at?: string | null;
  owner_confirmed_at?: string | null;
  confirm_note?: string | null;
  /** Pantopus booked the helper by itself: what each of the two reads about it. */
  automatic_booking?: api.deals.AutomaticBooking | null;
  completion_problem_at?: string | null;
  /** Ending it by agreement, once work has started. */
  ending?: api.gigs.GigEnding | null;
  /** Something went wrong, and support looks at it. */
  support_cases?: api.gigs.TaskCases | null;
  /** A new time that was suggested, or the way to suggest one, before the start. */
  new_time?: api.gigs.GigNewTime | null;
  [key: string]: unknown;
}

/** Extended gig API methods not in base type definitions */
interface GigsCompletionApiExt {
  markGigCompleted: (gigId: string, data: Record<string, any>) => Promise<unknown>;
  confirmGigCompletion?: (gigId: string, data: Record<string, any>) => Promise<unknown>;
  completeGig?: (gigId: string, data: Record<string, any>) => Promise<unknown>;
}

export interface CompletionFlowHandle {
  openCancelModal: () => void;
  startWork: () => void;
  markCompleted: () => void;
  confirmCompletion: () => void;
}

interface CompletionFlowProps {
  gigId: string;
  gig: CompletionGigData;
  isOwner: boolean;
  /** The owner manages the task as the business that posted it (its owner or staff), not as the poster. */
  asBusiness?: boolean;
  isWorker: boolean;
  currentUserId: string | undefined;
  gigStatus: string;
  paymentLifecycleStatus: string;
  onStatusChange?: () => void;
  onOpenChat: () => void;
}

function completionSessionMarker() {
  try { return localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY); } catch { return null; }
}

type CompletionScope = { actor: string | undefined; gigId: string; token: string | null; origin: string; marker: string | null };

export default forwardRef<CompletionFlowHandle, CompletionFlowProps>(function CompletionFlow({
  gigId,
  gig,
  isOwner,
  asBusiness = false,
  isWorker,
  currentUserId,
  gigStatus,
  paymentLifecycleStatus,
  onStatusChange,
  onOpenChat,
}, ref) {
  const router = useRouter();

  const isAssigned = gigStatus === 'assigned';
  const isInProgress = gigStatus === 'in_progress';
  const isCompleted = gigStatus === 'completed';
  const canCancel = (isOwner || isWorker) && ['open', 'assigned', 'in_progress'].includes(gigStatus);
  const isPaidGig = Number(gig?.price || 0) > 0;
  const acceptedBy = gig?.accepted_by ?? null;
  const completionPhotos = gig.completion_photos ?? [];
  const completionChecklist = gig.completion_checklist ?? [];
  const booking = gig.automatic_booking ?? null;
  /** Not yet: the server says from when. */
  const startsLater = Date.parse(booking?.start_from ?? '') > Date.now();
  const iAmWorkerAssigned = isWorker && isAssigned;
  const iAmWorkerInProgress = isWorker && isInProgress;
  const iAmWorkerCompleted = isWorker && isCompleted;
  const isDelivery = gig.task_archetype === 'delivery_errand' || Boolean(gig.pickup_address && gig.dropoff_address);
  const workerBlockedByPaymentAuth = iAmWorkerAssigned && isPaidGig && paymentLifecycleStatus !== 'authorized';

  const [stopAction, setStopAction] = useState<GigStopAction | null>(null);
  /** Counts the presses on "End this task", which opens its card. */
  const [endingAsked, setEndingAsked] = useState(0);

  // No-show
  const [noShowCheck, setNoShowCheck] = useState<Record<string, any> | null>(null);
  const [showNoShowModal, setShowNoShowModal] = useState(false);
  const [noShowDescription, setNoShowDescription] = useState('');
  const [reportingNoShow, setReportingNoShow] = useState(false);

  // Poster confirm completion
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [confirmSatisfaction, setConfirmSatisfaction] = useState(0);
  const [confirmNote, setConfirmNote] = useState('');
  const [submittingConfirm, setSubmittingConfirm] = useState(false);
  const reviewedCompletion = useRef<string | null>(null);

  // Tip
  const [showTipModal, setShowTipModal] = useState(false);
  const [tipRecoveryRequestId, setTipRecoveryRequestId] = useState<string | undefined>();

  // Worker completion proof
  const [showCompletionModal, setShowCompletionModal] = useState(false);
  const [completionNote, setCompletionNote] = useState('');
  const [completionFiles, setCompletionFiles] = useState<File[]>([]);
  const [submittingCompletion, setSubmittingCompletion] = useState(false);
  const completionScope = useRef<CompletionScope | null>(null);
  const completionAttempt = useRef<object | null>(null);
  const completionUploads = useRef(new WeakMap<File, string>());
  const completionScopeIsCurrent = (scope: CompletionScope | null) => Boolean(scope?.actor && scope.token
    && completionScope.current === scope && scope.actor === currentUserId && scope.gigId === gigId
    && scope.token === api.getAuthToken() && scope.origin === api.getApiBaseUrl() && scope.marker === completionSessionMarker());

  const [startingWork, setStartingWork] = useState(false);
  const startAttempt = useRef<object | null>(null);
  const startContext = useMemo(() => ({ gigId, currentUserId, isWorker, gigStatus, acceptedBy,
    acceptedAt: gig.accepted_at, price: gig.price, paymentId: gig.payment_id, paymentLifecycleStatus }),
  [gigId, currentUserId, isWorker, gigStatus, acceptedBy, gig.accepted_at, gig.price, gig.payment_id, paymentLifecycleStatus]);
  const currentStartContext = useRef<typeof startContext | null>(null);
  useEffect(() => {
    currentStartContext.current = startContext;
    startAttempt.current = null; setStartingWork(false);
    return () => { currentStartContext.current = null; startAttempt.current = null; };
  }, [startContext]);

  useEffect(() => {
    completionScope.current = { actor: currentUserId, gigId, token: api.getAuthToken(), origin: api.getApiBaseUrl(), marker: completionSessionMarker() };
    completionAttempt.current = null; completionUploads.current = new WeakMap();
    setShowCompletionModal(false); setCompletionNote(''); setCompletionFiles([]); setSubmittingCompletion(false);
    setShowConfirmModal(false); setConfirmNote(''); setConfirmSatisfaction(0); setSubmittingConfirm(false); setShowTipModal(false);
    const retire = () => {
      completionScope.current = null; completionAttempt.current = null; completionUploads.current = new WeakMap();
      startAttempt.current = null; setStartingWork(false);
      setShowCompletionModal(false); setCompletionNote(''); setCompletionFiles([]); setSubmittingCompletion(false);
      setShowConfirmModal(false); setConfirmNote(''); setConfirmSatisfaction(0); setSubmittingConfirm(false); setShowTipModal(false);
    };
    const unsubscribe = api.onTokenChange(retire);
    const changed = (event: StorageEvent) => { if (event.key === null || event.key === api.AUTH_SESSION_CHANGE_KEY) retire(); };
    window.addEventListener('storage', changed);
    return () => {
      completionScope.current = null; completionAttempt.current = null; completionUploads.current = new WeakMap();
      unsubscribe(); window.removeEventListener('storage', changed);
    };
  }, [gigId, currentUserId, gigStatus, isWorker, isOwner]);

  // Reopen the existing amount/status screen for this actor's retained original.
  // A Stripe return URL only identifies a request; its outcome comes from the API.
  useEffect(() => {
    if (!currentUserId || !gigId) return;
    let active = true;
    const token = api.getAuthToken(), origin = api.getApiBaseUrl();
    const marker = () => { try { return localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY); } catch { return undefined; } };
    const openingMarker = marker();
    const current = () => active && api.getAuthToken() === token && api.getApiBaseUrl() === origin && marker() === openingMarker;
    const unsubscribe = api.onTokenChange(() => { active = false; });
    const url = new URL(window.location.href);
    const returned = url.searchParams.get('tip_request');
    if (tipId(returned)) {
      for (const name of ['payment_intent_client_secret', 'payment_intent', 'redirect_status']) url.searchParams.delete(name);
      if (url.href !== window.location.href) router.replace(url.pathname + url.search + url.hash);
      setTipRecoveryRequestId(returned); setShowTipModal(true);
    } else if (typeof indexedDB !== 'undefined') {
      void tipRecoverySlot(origin, currentUserId, gigId).load().then(async original => {
        if (!current()) return;
        if (original) { setTipRecoveryRequestId(original.value.requestId); setShowTipModal(true); return; }
        // Tips come from the poster's own account; a business's team members have none to recover.
        if (!isOwner || asBusiness || !isCompleted) return;
        // A fresh browser has no retained UUID for an older payment. Discover
        // only an existing local payment; the picker still verifies and retains
        // its exact identity before any explicit check or cancellation.
        const preview = await api.payments.getTipPreview(gigId);
        if (!current()) return;
        verifyTipPreview(preview, gigId, currentUserId, null);
        const existingId = preview.activeRequestId || preview.legacyPaymentId;
        if (existingId) { setTipRecoveryRequestId(existingId); setShowTipModal(true); }
      }).catch(() => { /* Explicit tip entry still shows retained-storage errors before sending. */ });
    }
    return () => { active = false; unsubscribe(); };
  }, [currentUserId, gigId, router, isOwner, asBusiness, isCompleted]);

  const handleReopenBidding = () => setStopAction('reopen_bidding');

  // Check no-show eligibility
  useEffect(() => {
    const checkNoShowEligibility = async () => {
      if (!gigId || !currentUserId) return;
      if (gigStatus !== 'assigned' && gigStatus !== 'in_progress') return;
      try {
        const result = await api.gigs.checkNoShow(gigId);
        setNoShowCheck(result);
      } catch {
        setNoShowCheck(null);
      }
    };
    checkNoShowEligibility();
  }, [gigId, gigStatus, currentUserId]);

  const canSuggestEnding = Boolean(gig?.ending?.can.includes('ask'));
  const openCancelModal = () => {
    // Work has started: it ends by agreement, on its own card.
    if (gig?.ending) { setEndingAsked((n) => n + 1); return; }
    // A helper whom Pantopus booked can't make it: "cancel" would count as the poster's.
    if (canCancel) setStopAction(isOwner && gigStatus === 'open' ? 'close' : !isOwner && booking?.cancel ? 'worker_release' : 'cancel');
  };

  const handleReportNoShow = async () => {
    setReportingNoShow(true);
    try {
      await api.gigs.reportNoShow(gigId, { description: noShowDescription || undefined });
      setShowNoShowModal(false);
      setNoShowDescription('');
      onStatusChange?.();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to report no-show'));
    } finally {
      setReportingNoShow(false);
    }
  };

  const handleStartWork = async () => {
    const scope = completionScope.current;
    if (startAttempt.current || currentStartContext.current !== startContext
      || !completionScopeIsCurrent(scope) || !iAmWorkerAssigned
      || acceptedBy !== currentUserId || workerBlockedByPaymentAuth) return;
    const attempt = {}; startAttempt.current = attempt; setStartingWork(true);
    const current = () => startAttempt.current === attempt && currentStartContext.current === startContext
      && completionScopeIsCurrent(scope);
    try {
      // Bind the terms this screen displayed; a stale screen gets 409 instead
      // of starting an assignment it never showed.
      const response = await api.gigs.startGig(gigId, {
        expectedAcceptedAt: typeof gig.accepted_at === 'string' ? gig.accepted_at : null,
        expectedPrice: typeof gig.price === 'number' || typeof gig.price === 'string' ? gig.price : null,
        expectedPaymentId: typeof gig.payment_id === 'string' ? gig.payment_id : null,
      });
      if (!current()) return;
      const receipt = response?.gig;
      if (!receipt || receipt.id !== gigId || receipt.status !== 'in_progress'
        || receipt.accepted_by !== currentUserId || !Number.isFinite(Date.parse(receipt.started_at || ''))) {
        throw new Error('Work start could not be confirmed. Refresh the task to check its current status.');
      }
      onStatusChange?.();
      toast.success('Work started!');
    } catch (err: unknown) {
      if (!current()) return;
      const errData = err && typeof err === 'object' ? (err as Record<string, any>) : null;
      const serverData = errData?.data as Record<string, any> | undefined;
      if (serverData?.code === 'payer_authorization_required') {
        toast.warning('Waiting for requester payment authorization. Ask the poster to finish the payment on the task’s page.');
      } else if (serverData?.code === 'ASSIGNMENT_CHANGED') {
        // The task changed under this screen; the existing refresh path reloads it.
        toast.error(typeof serverData.error === 'string' ? serverData.error : 'The task changed before work could start. Refresh its details.');
        onStatusChange?.();
      } else {
        toast.error(getErrorMessage(err, 'Failed to start work'));
      }
    } finally {
      if (current()) { startAttempt.current = null; setStartingWork(false); }
    }
  };

  const handleMarkCompleted = () => {
    if (showCompletionModal || completionAttempt.current) return;
    if (!isWorker || gigStatus !== 'in_progress' || !completionScopeIsCurrent(completionScope.current)) {
      toast.error('Reopen the task with your current account before submitting completion.'); return;
    }
    completionAttempt.current = null; completionUploads.current = new WeakMap();
    setShowCompletionModal(true);
    setCompletionNote('');
    setCompletionFiles([]);
  };

  const submitCompletion = async () => {
    const scope = completionScope.current;
    if (completionAttempt.current || !completionScopeIsCurrent(scope)) return;
    if (gig.delivery_proof_required && !completionFiles.some(file => file.type.startsWith('image/'))) {
      toast.error('Add at least one proof photo before marking this task complete.'); return;
    }
    const attempt = {}; completionAttempt.current = attempt;
    const current = () => completionAttempt.current === attempt && completionScopeIsCurrent(scope);
    const files = [...completionFiles];
    setSubmittingCompletion(true);
    try {
      const missing = files.filter(file => !completionUploads.current.has(file));
      if (missing.length > 0) {
        const uploadRes = await api.upload.uploadGigCompletionMedia(gigId, missing);
        if (!current()) return;
        const media = uploadRes?.media;
        if (!Array.isArray(media) || media.length !== missing.length
          || media.some(item => typeof item.file_url !== 'string' || !item.file_url.trim())) {
          throw new Error('Some proof files could not be confirmed. Please retry.');
        }
        missing.forEach((file, index) => completionUploads.current.set(file, media[index].file_url));
      }
      if (!current()) return;
      const photoUrls = files.map(file => completionUploads.current.get(file)!);
      const response = await api.gigs.markGigCompleted(gigId, {
        note: completionNote || undefined,
        photos: photoUrls.length > 0 ? photoUrls : undefined,
      });
      if (!current()) return;
      const receipt = response?.gig;
      if (!receipt || receipt.id !== gigId || receipt.status !== 'completed' || receipt.accepted_by !== currentUserId
        || !Number.isFinite(Date.parse(receipt.worker_completed_at || ''))
        || (receipt.completion_note ?? null) !== (completionNote.slice(0, 2000) || null)
        || JSON.stringify(receipt.completion_photos ?? []) !== JSON.stringify(photoUrls)) {
        throw new Error('Completion could not be confirmed. Your proof is kept here so you can retry.');
      }
      completionUploads.current = new WeakMap();
      setShowCompletionModal(false);
      setCompletionFiles([]);
      onStatusChange?.();
    } catch (err: unknown) {
      if (current()) toast.error(getErrorMessage(err, 'Failed to mark completed'));
    } finally {
      if (current()) { completionAttempt.current = null; setSubmittingCompletion(false); }
    }
  };

  const handleConfirmCompletion = () => {
    if (showConfirmModal || completionAttempt.current) return;
    if (!isOwner || !isCompleted || !completionScopeIsCurrent(completionScope.current)) {
      toast.error('Reopen the task with your current account before confirming completion.'); return;
    }
    reviewedCompletion.current = gig.completion_review ?? null;
    setShowConfirmModal(true);
    setConfirmSatisfaction(0);
    setConfirmNote('');
  };

  const submitConfirmation = async () => {
    const scope = completionScope.current;
    if (completionAttempt.current || !isOwner || !isCompleted || !completionScopeIsCurrent(scope)) return;
    const attempt = {}; completionAttempt.current = attempt;
    const current = () => completionAttempt.current === attempt && completionScopeIsCurrent(scope);
    setSubmittingConfirm(true);
    try {
      const gigsExt = api.gigs as unknown as GigsCompletionApiExt;
      const payload = {
        expectedReview: reviewedCompletion.current,
        satisfaction: confirmSatisfaction > 0 ? confirmSatisfaction : undefined,
        note: confirmNote || undefined,
      };
      if (typeof gigsExt.confirmGigCompletion === 'function') {
        await gigsExt.confirmGigCompletion(gigId, payload);
      } else if (typeof gigsExt.completeGig === 'function') {
        await gigsExt.completeGig(gigId, payload);
      } else {
        throw new Error('Completion confirmation is unavailable. Please reopen the task.');
      }
      if (!current()) return;
      setShowConfirmModal(false);
      onStatusChange?.();
      // The tip that follows is the poster's: the tips API refuses a business's team members.
      if (!current() || asBusiness) return;
      setTipRecoveryRequestId(undefined);
      setShowTipModal(true);
    } catch (err: unknown) {
      if (!current()) return;
      const ended = (err as { data?: { code?: string } })?.data?.code === 'HOLD_ENDED';
      toast.error(ended ? 'The hold on your card has ended, so nothing was charged. Hold the amount again, then confirm the work.' : getErrorMessage(err));
      if (ended) { setShowConfirmModal(false); onStatusChange?.(); }
    } finally {
      if (current()) { completionAttempt.current = null; setSubmittingConfirm(false); }
    }
  };


  useImperativeHandle(ref, () => ({
    openCancelModal,
    startWork: handleStartWork,
    markCompleted: handleMarkCompleted,
    confirmCompletion: handleConfirmCompletion,
  }));

  return (
    <>
      {gig?.blocked && (
        <section aria-label="You blocked the other side" className="rounded-xl border border-amber-200 bg-amber-50 p-5 space-y-3">
          <p className="text-sm text-amber-900">{gig.blocked.line}</p>
          {gig.blocked.step !== 'open' && (
            <button type="button" className="rounded-lg bg-amber-700 px-3 py-2 text-sm font-medium text-white hover:bg-amber-800"
              onClick={() => (gig.blocked?.step === 'leave' ? setStopAction('worker_release') : openCancelModal())}>{gig.blocked.label}</button>
          )}
        </section>
      )}

      {isOwner && !asBusiness && !isWorker && isAssigned &&
        currentUserId && gig.user_id === currentUserId && gig.id === gigId && (
          <WorkerAckBanner gig={gig} />
        )}

      {/* Owner panel */}
      {isOwner && (
        <div className="bg-blue-50 rounded-xl p-6 border border-blue-200">
          <p className="text-sm text-blue-900 font-medium mb-3">This is your task</p>
          <div className="space-y-2">
            {/* Launch cut #4 (Open Gigs): editing opens the open-post composer and reopening restarts bidding; Close stays. */}
            {launchFeatures.openGigs && gigStatus === 'open' && <button
              onClick={() => router.push(`/app/gigs/${gigId}/edit`)}
              className="w-full bg-app-surface text-app-text-strong py-2 rounded-lg hover:bg-app-hover font-medium"
            >
              Edit this task
            </button>}
            {/* On the card of an automatic booking it is "Cancel this booking". */}
            {launchFeatures.openGigs && isAssigned && !booking?.cancel && !gig.private_visit && (
              <button
                onClick={handleReopenBidding}
                className="w-full bg-app-surface text-amber-700 py-2 rounded-lg hover:bg-amber-50 font-medium border border-amber-200"
              >
                Open it for offers again
              </button>
            )}
            {(gig?.ending ? canSuggestEnding : canCancel) && <button
              onClick={openCancelModal}
              className="w-full bg-app-surface text-red-600 py-2 rounded-lg hover:bg-red-50 font-medium"
            >
              {gig?.ending ? 'End this task' : gigStatus === 'open' ? 'Close this task' : 'Call it off'}
            </button>}
          </div>
          {/* Poster report worker no-show */}
          {noShowCheck?.can_report && isOwner && (isAssigned || isInProgress) && (
            <button
              onClick={() => setShowNoShowModal(true)}
              className="w-full mt-3 bg-orange-50 text-orange-700 py-2 rounded-lg hover:bg-orange-100 font-medium border border-orange-200 text-sm"
            >
              <AlertTriangle className="w-4 h-4 inline-block" /> Report a no-show
              {noShowCheck.agreed_time !== false && noShowCheck.minutes_overdue > 0 && (
                <span className="ml-1 text-orange-500">({noShowCheck.minutes_overdue}min overdue)</span>
              )}
            </button>
          )}
        </div>
      )}

      {/* While one waits for its answer it stands at the top of the page. */}
      {(isOwner || isWorker) && gig?.new_time && gig.new_time.state !== 'asked' && <NewTime gigId={gigId} view={gig.new_time} onChanged={onStatusChange} />}
      {(isOwner || isWorker) && gig?.ending && <EndTask gigId={gigId} ending={gig.ending} opened={endingAsked} onChanged={onStatusChange} />}
      {/* Finished work that waits for its poster has "Report a problem" below: it opens the same case. */}
      {(isOwner || isWorker) && gig?.support_cases && <TaskCases gigId={gigId} cases={gig.support_cases} delivery={isDelivery} onChanged={onStatusChange}
        canOpen={!(isOwner && isCompleted && Boolean(gig?.worker_completed_at) && !gig?.owner_confirmed_at)} />}

      {/* Owner confirm completion panel */}
      {isOwner && isCompleted && Boolean(gig?.worker_completed_at) && !Boolean(gig?.owner_confirmed_at) && (
        <div className="bg-blue-50 rounded-xl p-6 border border-blue-200">
          <h3 className="text-lg font-semibold text-blue-900 mb-2">Review & Confirm</h3>
          <p className="text-sm text-blue-800 mb-3">Your helper marked this done. Look at the work, then confirm it or tell us if something is wrong.</p>
          {gig?.confirm_note && <p className="text-sm font-medium text-blue-900 mb-3">{gig.confirm_note}</p>}

          {completionPhotos.length > 0 && (
            <div className="flex gap-2 mb-3 overflow-x-auto pb-1">
              {completionPhotos.slice(0, 4).map((url: string, i: number) => (
                <CompletionProofImage
                  key={i}
                  reference={url}
                  alt={`Proof ${i + 1}`}
                  width={56}
                  height={56}
                  className="rounded-lg object-cover border border-blue-200 flex-shrink-0"
                  onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                  sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
                  quality={80}
                />
              ))}
              {completionPhotos.length > 4 && (
                <span className="text-xs text-blue-600 self-center">+{completionPhotos.length - 4} more</span>
              )}
            </div>
          )}
          {gig?.completion_note && (
            <p className="text-sm text-blue-800 bg-app-surface/50 rounded-lg p-2 mb-3 italic">
              &ldquo;{gig.completion_note.slice(0, 120)}{gig.completion_note.length > 120 ? '…' : ''}&rdquo;
            </p>
          )}

          <button
            onClick={handleConfirmCompletion}
            className="w-full bg-blue-600 text-white py-2 rounded-lg hover:bg-blue-700 font-semibold"
          >
            Review & Confirm
          </button>
          <div className="mt-3">
            <AskSupportAboutTask gigId={gigId} problem again={Boolean(gig?.completion_problem_at)} onSent={onStatusChange} />
          </div>
        </div>
      )}

      {/* Worker panel for non-owner */}
      {!isOwner && isWorker && (
        <div className="bg-green-50 rounded-xl p-6 border border-green-200">
          <h3 className="text-lg font-semibold text-green-900 mb-2"><Wrench className="w-4 h-4 inline-block" /> You’re the helper</h3>
          <p className="text-sm text-green-800 mb-4">
            {/* An instant-accept task goes to the first helper who accepts; nobody selected them. */}
            {gigStatus === 'cancelled' ? 'This task was called off. There is nothing left to do.'
              : gig?.owner_confirmed_at ? 'The poster confirmed your work.'
                : `${gig?.engagement_mode === 'instant_accept' ? 'You accepted this task.' : booking ? '' : 'The poster picked you.'} ${isCompleted
                  ? 'You marked it as done, and the poster confirms it next.' : 'Coordinate timing and complete the task.'}`}
          </p>
          {isDelivery && (iAmWorkerAssigned || iAmWorkerInProgress) && (
            <details className="mb-4 rounded-lg bg-app-surface p-3 text-sm text-app-text">
              <summary className="cursor-pointer font-semibold">Trouble with pickup or drop-off?</summary>
              <p className="mt-2">If the item is wrong or damaged, ask the poster before taking it.</p>
              <p className="mt-2">If nobody answers, keep the item safe. Only leave it where the poster agreed.
                Message the poster before changing the plan. Mark the task done only after drop-off.</p>
              <p className="mt-2">Leave right away if you feel unsafe.</p>
            </details>
          )}
          <div className="flex gap-2">
            <button
              onClick={onOpenChat}
              className="flex-1 bg-green-700 text-white py-2 rounded-lg hover:bg-green-800 font-semibold"
            >
              Message the poster
            </button>
            {iAmWorkerAssigned && !startsLater ? (
              <button
                onClick={() => {
                  if (workerBlockedByPaymentAuth) return;
                  handleStartWork();
                }}
                disabled={workerBlockedByPaymentAuth || startingWork}
                className={`flex-1 py-2 rounded-lg font-semibold ${
                  workerBlockedByPaymentAuth
                    ? 'bg-app-surface-sunken border border-app-border text-app-text-secondary cursor-not-allowed'
                    : 'bg-app-surface border border-green-300 text-green-800 hover:bg-green-100'
                }`}
              >
                Start Work
              </button>
            ) : null}

            {iAmWorkerInProgress ? (
              <button
                onClick={handleMarkCompleted}
                className="flex-1 bg-app-surface border border-green-300 text-green-800 py-2 rounded-lg hover:bg-green-100 font-semibold"
              >
                Mark Completed
              </button>
            ) : null}

            {iAmWorkerCompleted ? (
              <div className="flex-1 flex items-center justify-center text-sm font-semibold text-green-900 bg-app-surface border border-green-300 rounded-lg">
                {gig?.owner_confirmed_at ? 'Confirmed' : 'Waiting for the poster'} <CheckCircle className="w-4 h-4 inline-block" />
              </div>
            ) : null}
          </div>
          {iAmWorkerCompleted && gig?.confirm_note && <p className="mt-3 text-sm text-green-900">{gig.confirm_note}</p>}
          {workerBlockedByPaymentAuth && (
            <p className="mt-3 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2">
              Waiting for requester payment authorization before you can start.
            </p>
          )}
          {iAmWorkerAssigned && !booking?.cancel && <button type="button" onClick={() => setStopAction('worker_release')}
            className="w-full mt-3 text-sm text-amber-700 hover:underline">Can’t make it? Leave assignment</button>}
          {/* Worker cancel option */}
          {(gig?.ending ? canSuggestEnding : (iAmWorkerAssigned && !booking?.cancel) || iAmWorkerInProgress) && (
            <button
              onClick={openCancelModal}
              className="w-full mt-3 text-sm text-red-600 hover:text-red-800 hover:underline"
            >
              {gig?.ending ? 'End this task' : 'Need to cancel?'}
            </button>
          )}
          {/* Worker report poster no-show */}
          {noShowCheck?.can_report && isWorker && (
            <button
              onClick={() => setShowNoShowModal(true)}
              className="w-full mt-2 text-sm text-orange-600 hover:text-orange-800 hover:underline"
            >
              <AlertTriangle className="w-4 h-4 inline-block" /> Report poster no-show ({noShowCheck.hours_since_accept}h unresponsive)
            </button>
          )}
        </div>
      )}

      {/* The poster's own choice: the finished task in their home's record. */}
      {isOwner && !asBusiness && isCompleted && Boolean(gig?.owner_confirmed_at) && <SaveTaskToHome key={`${currentUserId}:${gigId}`} gigId={gigId} />}
      {isCompleted && <GigBusinessPrompts gig={gig} isOwner={isOwner} isWorker={isWorker} />}

      {/* Not open notice */}
      {!isOwner && gigStatus !== 'open' && !isWorker && (
        <div className="bg-app-surface-raised rounded-xl p-6 border border-app-border">
          <h3 className="text-lg font-semibold text-app-text mb-2">Not taking offers</h3>
          <p className="text-sm text-app-text-strong">
            {gigStatus === 'cancelled' ? 'This task was called off.' : gigStatus === 'completed' ? 'This task is done.' : 'Somebody has this task.'}
          </p>
        </div>
      )}

      {/* ─── Worker Completion Proof Modal ─── */}
      {/* This dialog and the two below render into document.body: inside the app's <main> (its own stacking context)
          the header, the phone tab bar and the floating chat and + buttons stayed on top of them and covered their buttons. */}
      {showCompletionModal && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 bg-black/50 z-[60] flex items-center justify-center p-4">
          <div className="bg-app-surface rounded-2xl max-w-lg w-full shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 pt-6 pb-3">
              <div className="flex items-center gap-3">
                <span className="text-3xl"><Package className="w-8 h-8 inline-block" /></span>
                <div>
                  <h2 className="text-lg font-bold text-app-text">Submit Completion</h2>
                  <p className="text-sm text-app-text-secondary">Add proof of work to help the poster confirm quickly.</p>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 space-y-4">
              <div>
                <label className="block text-sm font-medium text-app-text-strong mb-1">Completion Note</label>
                <textarea
                  value={completionNote}
                  onChange={(e) => setCompletionNote(e.target.value)}
                  placeholder="Describe what was done, any notes for the poster..."
                  rows={3}
                  maxLength={2000}
                  className="w-full border border-app-border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                />
                <p className="text-xs text-app-text-muted mt-1">{completionNote.length}/2000</p>
              </div>

              <FileUpload
                label={gig.delivery_proof_required ? 'Completion Attachments (photo required)' : 'Completion Attachments (optional)'}
                accept={['image', 'video', 'document']}
                maxFiles={10}
                maxSize={100 * 1024 * 1024}
                files={completionFiles}
                onFilesSelected={setCompletionFiles}
                helperText={gig.delivery_proof_required ? 'Add at least one photo. You can also include videos or documents, up to 10 files.' : 'Upload photos, videos, or documents as proof. Up to 10 files.'}
              />

              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                <p className="text-xs text-blue-700">
                  {/* For an automatic booking that depends on whether they have opened it: the server says what counts. */}
                  Photos and a note help the poster confirm faster.{booking ? '' : ' If they don’t answer or report a problem within three days, your work counts as confirmed.'}
                </p>
              </div>
            </div>

            <div className="px-6 py-4 flex gap-3 justify-end border-t border-app-border-subtle">
              <button
                onClick={() => {
                  completionAttempt.current = null; completionUploads.current = new WeakMap();
                  setShowCompletionModal(false); setSubmittingCompletion(false); setCompletionFiles([]); setCompletionNote('');
                }}
                className="px-4 py-2 text-app-text-strong hover:bg-app-hover rounded-lg font-medium text-sm"
              >
                Cancel
              </button>
              <button
                onClick={submitCompletion}
                disabled={submittingCompletion || (gig.delivery_proof_required === true && !completionFiles.some(file => file.type.startsWith('image/')))}
                className="px-5 py-2 bg-green-700 text-white rounded-lg hover:bg-green-800 font-medium text-sm disabled:opacity-50"
              >
                {submittingCompletion ? 'Submitting…' : 'Mark Complete'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* ─── Poster Confirm Completion Modal ─── */}
      {showConfirmModal && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 bg-black/50 z-[60] flex items-center justify-center p-4">
          <div className="bg-app-surface rounded-2xl max-w-lg w-full shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 pt-6 pb-3">
              <div className="flex items-center gap-3">
                <span className="text-3xl"><CheckCircle className="w-8 h-8 inline-block" /></span>
                <div>
                  <h2 className="text-lg font-bold text-app-text">Review Work</h2>
                  <p className="text-sm text-app-text-secondary">Look at your helper’s work, then confirm it.</p>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 space-y-4">
              {(gig?.completion_note || completionPhotos.length > 0) ? (
                <div className="bg-app-surface-raised rounded-lg p-4 space-y-3">
                  <p className="text-xs font-semibold text-app-text-secondary uppercase tracking-wide">What your helper sent</p>

                  {gig?.completion_note && (
                    <div>
                      <p className="text-xs text-app-text-secondary mb-0.5">Note:</p>
                      <p className="text-sm text-app-text whitespace-pre-wrap">{gig.completion_note}</p>
                    </div>
                  )}

                  {completionPhotos.length > 0 && (
                    <div>
                      <p className="text-xs text-app-text-secondary mb-1">Photos ({completionPhotos.length}):</p>
                      <div className="grid grid-cols-3 gap-2">
                        {completionPhotos.map((url: string, i: number) => (
                            <CompletionProofImage
                              key={i}
                              openFull
                              reference={url}
                              alt={`Proof ${i + 1}`}
                              width={200}
                              height={96}
                              className="w-full h-24 rounded-lg object-cover border border-app-border hover:opacity-80 transition"
                              onError={(e) => { (e.target as HTMLImageElement).src = ''; }}
                              sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
                              quality={80}
                            />
                        ))}
                      </div>
                    </div>
                  )}

                  {completionChecklist.length > 0 && (
                    <div>
                      <p className="text-xs text-app-text-secondary mb-1">Checklist:</p>
                      <div className="space-y-1">
                        {completionChecklist.map((c: { item: string; done: boolean }, i: number) => (
                          <div key={i} className="flex items-center gap-2 text-sm">
                            <span>{c.done ? <CheckCircle className="w-4 h-4 inline-block text-green-600" /> : <Square className="w-4 h-4 inline-block text-app-text-muted" />}</span>
                            <span className={c.done ? 'text-app-text' : 'text-app-text-secondary'}>{c.item}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3">
                  <p className="text-sm text-yellow-700">The worker marked this gig complete but did not attach proof. You can still confirm if you&apos;re satisfied.</p>
                </div>
              )}

              <div>
                <p className="text-sm font-medium text-app-text-strong mb-2">Quick completion rating</p>
                <div className="flex gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setConfirmSatisfaction(n)}
                      className={`w-10 h-10 rounded-lg text-lg transition ${
                        confirmSatisfaction >= n
                          ? 'bg-yellow-400 text-white'
                          : 'bg-app-surface-sunken text-app-text-muted hover:bg-app-hover'
                      }`}
                    >
                      ★
                    </button>
                  ))}
                </div>
                <p className="text-xs text-app-text-muted mt-1">
                  {confirmSatisfaction === 0 ? 'Tap to rate' :
                   confirmSatisfaction <= 2 ? 'Not satisfied' :
                   confirmSatisfaction === 3 ? 'It was okay' :
                   confirmSatisfaction === 4 ? 'Good work!' : 'Excellent!'}
                </p>
                <p className="text-xs text-app-text-secondary mt-1">
                  This is internal completion feedback. Public profile reviews are submitted on the next step.
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-app-text-strong mb-1">Completion note (optional)</label>
                <textarea
                  value={confirmNote}
                  onChange={(e) => setConfirmNote(e.target.value)}
                  placeholder="Any comments for the worker..."
                  rows={2}
                  maxLength={1000}
                  className="w-full border border-app-border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                />
              </div>
            </div>

            <div className="px-6 py-4 flex gap-3 justify-end border-t border-app-border-subtle">
              <button
                onClick={() => { completionAttempt.current = null; setSubmittingConfirm(false); setShowConfirmModal(false); }}
                className="px-4 py-2 text-app-text-strong hover:bg-app-hover rounded-lg font-medium text-sm"
              >
                Go Back
              </button>
              <button
                onClick={submitConfirmation}
                disabled={submittingConfirm}
                className="px-5 py-2 bg-green-700 text-white rounded-lg hover:bg-green-800 font-medium text-sm disabled:opacity-50"
              >
                {submittingConfirm ? 'Confirming…' : 'Confirm & Approve'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* ─── No-Show Report Modal ─── What a report leads to is the server's own sentences. */}
      <NoShowModal open={showNoShowModal} isOwner={isOwner} noShowCheck={noShowCheck as React.ComponentProps<typeof NoShowModal>['noShowCheck']}
        noShowDescription={noShowDescription} onChangeDescription={setNoShowDescription} reportingNoShow={reportingNoShow}
        onSubmit={() => void handleReportNoShow()} onClose={() => { setShowNoShowModal(false); setNoShowDescription(''); }} />

      {stopAction && currentUserId && canCancel && <GigStopDialog
        key={`${currentUserId}:${gigId}:${stopAction}`} actorId={currentUserId}
        gigId={gigId} action={stopAction} isOwner={isOwner} privateVisit={gig.private_visit}
        onClose={() => setStopAction(null)} onCompleted={onStatusChange}
      />}

      {/* ─── Tip Modal ─── */}
      {showTipModal && currentUserId && (
        <TipModal
          key={`${currentUserId}:${gigId}:${tipRecoveryRequestId || 'new'}`}
          actorId={currentUserId}
          workerId={acceptedBy}
          recoveryRequestId={tipRecoveryRequestId}
          gigId={gigId}
          workerName={gig?.acceptedBy?.displayName || 'the worker'}
          onSuccess={(tipAmount) => {
            setShowTipModal(false);
            const url = new URL(window.location.href);
            if (url.searchParams.has('tip_request')) { url.searchParams.delete('tip_request'); router.replace(url.pathname + url.search + url.hash); }
            onStatusChange?.();
            toast.success(`Tip of $${(tipAmount / 100).toFixed(2)} sent!`);
          }}
          onClose={() => setShowTipModal(false)}
        />
      )}
    </>
  );
});
