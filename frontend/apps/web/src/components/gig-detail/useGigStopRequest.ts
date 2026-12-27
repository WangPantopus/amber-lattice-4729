'use client';

import { useEffect, useRef, useState } from 'react';
import * as api from '@pantopus/api';
import type { GigStopAction, GigStopPreview, GigStopProgress, GigStopReason, GigStopRequest } from '@pantopus/api';
import {
  clearStopRequest, readStopRequest, retainStopRequest, sameStopRequest, sameStopTerms, stopId, stopRecoveryKey,
  verifyStopPreview, verifyStopProgress, hashStopExplanation, retainStopExplanation, readStopExplanation, clearStopExplanation,
} from './gigStopRecovery';

export interface GigStopOptions {
  gigId: string;
  actorId: string;
  action: GigStopAction;
  onCompleted?: () => void;
  /** A saved-status entry must never become a new action if its storage changes. */
  recoveryRequest?: GigStopRequest;
  /** Chosen already as it opens. */
  initialReason?: GigStopReason;
}

const PRIVATE_REASONS: GigStopReason[] = ['emergency', 'safety_concern'];
/** A second press of the same tap must not confirm what nobody has read yet. */
const READ_FIRST_MS = 900;
const readFirst = () => new Promise((resolve) => { setTimeout(resolve, READ_FIRST_MS); });
/** Whether this reading of the terms says that the reason waives the late fee. */
const waivesFee = (read: GigStopPreview | null, reason: GigStopReason | null) => !!reason && !!read?.private_reasons?.choices.find((one) => one.key === reason)?.fee?.waived;

function sessionMarker(): string | null | undefined {
  try { return localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY); } catch { return undefined; }
}

export function useGigStopRequest({ gigId, actorId, action, onCompleted, recoveryRequest, initialReason }: GigStopOptions) {
  const [preview, setPreview] = useState<GigStopPreview | null>(null);
  /** The terms for a private reason that waives the late fee, in the place of the ones above. */
  const [waived, setWaived] = useState<{ reason: GigStopReason; preview: GigStopPreview | null } | null>(null);
  const waivedFor = useRef<GigStopReason | null>(null);
  const chosenReason = useRef<GigStopReason | null>(initialReason ?? null);
  const [attempt, setAttempt] = useState<GigStopRequest | null>(null);
  const [progress, setProgress] = useState<GigStopProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [canRetry, setCanRetry] = useState(false);
  const [error, setError] = useState('');
  /** The saved request this screen was opened for is gone: it has nothing more to say. */
  const [over, setOver] = useState(false);
  const [retired, setRetired] = useState(false);
  const opening = useRef({ gigId, actorId, action, token: api.getAuthToken(), origin: api.getApiBaseUrl(), marker: sessionMarker() });
  const latest = useRef({ gigId, actorId, action }); latest.current = { gigId, actorId, action };
  const mounted = useRef(false);
  const invalidated = useRef(false);
  const working = useRef(false);
  const serverSession = useRef<string | null>(null);
  const currentAttempt = useRef<GigStopRequest | null>(null);
  const openingRecovery = useRef(recoveryRequest);
  const completed = useRef(new Set<string>());
  const onConfirmed = useRef(onCompleted); onConfirmed.current = onCompleted;
  const key = stopRecoveryKey(opening.current.origin, opening.current.actorId, opening.current.gigId);

  function current() {
    const start = opening.current;
    if (!mounted.current || invalidated.current) return false;
    if (start.token === null || api.getAuthToken() !== start.token || api.getApiBaseUrl() !== start.origin || sessionMarker() !== start.marker
      || start.actorId !== latest.current.actorId || start.gigId !== latest.current.gigId || start.action !== latest.current.action) {
      invalidated.current = true;
      return false;
    }
    return true;
  }

  function remember(request: GigStopRequest | null) {
    currentAttempt.current = request;
    setAttempt(request);
  }

  /** The request in the server's answer doesn't repeat that a look at the fee was asked for; a retry has to, also from another device. */
  const asAsked = (value: GigStopProgress, asked?: GigStopRequest | null): GigStopRequest => (asked?.askAboutFee || value.feeReview ? { ...value.request, askAboutFee: true } : value.request);

  async function accept(value: GigStopProgress, requestId: string, expected?: GigStopRequest | null) {
    const verified = verifyStopProgress(value, gigId, actorId, requestId, serverSession.current, expected);
    serverSession.current = verified.sessionScope;
    const saved = readStopRequest(key, actorId, gigId);
    if (saved && !sameStopRequest(saved, verified.request)) {
      throw new Error('Another task action is saved. Close and reopen its status before continuing.');
    }
    if (verified.status === 'completed') {
      // Clear only the exact local operation that this receipt completes.
      await clearStopExplanation(key, verified.request, current);
      if (!current()) return;
      const latestSaved = readStopRequest(key, actorId, gigId);
      if (latestSaved && !sameStopRequest(latestSaved, verified.request)) {
        throw new Error('Another task action is saved. Reopen its status before continuing.');
      }
      if (latestSaved) clearStopRequest(key);
    } else if (verified.request.actorId === actorId) retainStopRequest(key, asAsked(verified, expected));
    remember(asAsked(verified, expected));
    setProgress(verified);
    setCanRetry(verified.status !== 'completed' && verified.canRetry && verified.request.actorId === actorId);
    if (verified.status === 'completed' && !completed.current.has(requestId)) {
      completed.current.add(requestId);
      onConfirmed.current?.();
    }
  }

  async function fetchPreview(selected: GigStopAction, reason?: GigStopReason) {
    const value = await (reason ? api.gigs.getGigStopPreview(gigId, selected, reason) : api.gigs.getGigStopPreview(gigId, selected));
    if (!current()) return null;
    const verified = verifyStopPreview(value, gigId, actorId, selected, serverSession.current);
    serverSession.current = verified.sessionScope;
    setPreview(verified);
    return verified;
  }

  /** What applies now, and to the reason that is chosen: what is shown and what is sent come from the same reading. */
  async function readTerms() {
    const next = await fetchPreview(action);
    if (next && current()) await chooseReason(chosenReason.current, next);
    return next;
  }

  /**
   * The task changed between reading and confirming, so from now on the server can only refuse the request. It says so of one that it has, too:
   * that one stays, and how it stands is shown. Only one that it doesn't know is forgotten; without that the task couldn't be canceled from
   * this browser any more. Asked after the change was seen, since a request that was still on its way can be there by then.
   */
  async function settleUnknown(original: GigStopRequest) {
    let known: GigStopProgress | null = null;
    try { known = await api.gigs.getGigStopRequest(gigId, original.requestId); } catch (cause) {
      if ((cause as { statusCode?: number })?.statusCode !== 404) throw cause;
    }
    if (!current()) return;
    if (known) await accept(known, original.requestId, original); else await forget(original);
  }

  /** What the task says now is read for this screen's own action, and nothing goes out without another tap. */
  async function forget(original: GigStopRequest) {
    await clearStopExplanation(key, original, current);
    if (!current()) return;
    const saved = readStopRequest(key, actorId, gigId);
    if (saved && !sameStopRequest(saved, original)) {
      throw new Error('Another task action is saved. Close and reopen its status before continuing.');
    }
    if (saved) clearStopRequest(key);
    remember(null); setProgress(null); setPreview(null); setCanRetry(false);
    const done = 'This changed before it went through, so nothing was done.';
    if (openingRecovery.current) { setOver(true); setError(`${done} Open the task’s actions again to continue.`); return; }
    setError(`${done} Read it again before you confirm.`);
    // Forgotten either way: "Check status" reads what applies now again.
    try { await readTerms(); } catch { return; }
    await readFirst();
  }

  async function check() {
    if (!current()) { if (mounted.current) setRetired(true); return; }
    if (working.current) return;
    working.current = true; setBusy(true); setCanRetry(false); setError(''); setPreview(null); setWaived(null); waivedFor.current = null;
    try {
      const saved = currentAttempt.current ?? readStopRequest(key, actorId, gigId);
      if (openingRecovery.current && (!saved || !sameStopRequest(saved, openingRecovery.current))) {
        throw new Error('The saved task action changed. Close and reopen its status before continuing.');
      }
      if (saved) {
        remember(saved);
        try {
          const result = await api.gigs.getGigStopRequest(gigId, saved.requestId);
          if (current()) await accept(result, saved.requestId, saved);
          return;
        } catch (cause) {
          if ((cause as { statusCode?: number })?.statusCode !== 404) throw cause;
          // A missing receipt never permits a new UUID or silently changed terms.
          // A private reason can have waived the late fee: then its own terms count, and the ones with the fee are taken for it, too.
          let next = await fetchPreview(saved.action);
          if (!next || !current()) return;
          if (saved.reason && PRIVATE_REASONS.includes(saved.reason) && !sameStopTerms(saved.terms, next.terms)) next = await fetchPreview(saved.action, saved.reason);
          if (!next || !current()) return;
          if (saved.actorId === actorId && next.activeRequestId === null && !sameStopTerms(saved.terms, next.terms)) {
            await settleUnknown(saved);
            return;
          }
          // A conflicting preview never replaces the original request. An
          // explicit retry can obtain STOP_ACTIVE under the server lock and
          // then read that exact active receipt before adopting it.
          setCanRetry(saved.actorId === actorId && (next.activeRequestId !== null
            || (next.eligible && sameStopTerms(saved.terms, next.terms) && saved.financialAction === next.financialAction)));
          setError('The original request is not confirmed. You can check again or retry the same request when available.');
          return;
        }
      }
      const next = await readTerms();
      if (!next || !current() || !next.activeRequestId) return;
      const result = await api.gigs.getGigStopRequest(gigId, next.activeRequestId);
      if (current()) await accept(result, next.activeRequestId);
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : 'Could not confirm task action details. Check again before continuing.');
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  /** Another reason was chosen. One that waives the late fee has terms of its own: only those can be sent with it. */
  async function chooseReason(reason: GigStopReason | null, from: GigStopPreview | null = preview) {
    chosenReason.current = reason;
    const waives = waivesFee(from, reason);
    // An emergency isn't a late cancellation: whether it is one is read again for that reason, too.
    const again = waives || (!!from?.late_line && !!reason && PRIVATE_REASONS.includes(reason));
    waivedFor.current = again ? reason : null;
    if (from === preview) setError('');
    if (!reason || !again || !from) { setWaived(null); return; }
    setWaived({ reason, preview: null });
    try {
      const value = await api.gigs.getGigStopPreview(gigId, from.action, reason);
      if (!current() || waivedFor.current !== reason) return;
      const verified = verifyStopPreview(value, gigId, actorId, from.action, serverSession.current);
      setWaived({ reason, preview: verified });
      // Used up in the meantime, on another task: this reading says so in the place of the promise, and has to be read first.
      if (waives && verified.terms.policyFeeCents > 0) { setBusy(true); await readFirst(); if (mounted.current && !working.current) setBusy(false); }
    } catch (cause) {
      if (current() && waivedFor.current === reason) setError(cause instanceof Error ? cause.message : 'Could not confirm task action details. Check again before continuing.');
    }
  }

  async function recoverConflict(cause: unknown, original: GigStopRequest): Promise<boolean> {
    const conflict = cause as { statusCode?: number; data?: { code?: string; activeRequestId?: string } };
    if (conflict?.statusCode !== 409 || conflict.data?.code !== 'STOP_ACTIVE'
      || !stopId(conflict.data.activeRequestId) || conflict.data.activeRequestId === original.requestId) return false;
    const result = await api.gigs.getGigStopRequest(gigId, conflict.data.activeRequestId);
    if (!current()) return true;
    verifyStopProgress(result, gigId, actorId, conflict.data.activeRequestId, serverSession.current);
    const saved = readStopRequest(key, actorId, gigId);
    if (saved && !sameStopRequest(saved, original)) {
      throw new Error('Another task action is saved. Close and reopen its status before continuing.');
    }
    if (result.status !== 'completed' && result.request.actorId === actorId) {
      // One storage replacement preserves the original if quota/write fails.
      retainStopRequest(key, asAsked(result));
    } else if (saved) clearStopRequest(key);
    if (openingRecovery.current) openingRecovery.current = result.request;
    await accept(result, conflict.data.activeRequestId);
    return true;
  }

  async function submit(reason: GigStopReason | null = null, explanation?: string, askAboutFee = false) {
    if (!current()) { if (mounted.current) setRetired(true); return; }
    if (working.current || !serverSession.current) return;
    working.current = true; setBusy(true); setError('');
    let request = currentAttempt.current;
    let sent = false;
    try {
      let note: string | null = null;
      if (request) {
        if (!canRetry || request.actorId !== actorId || progress?.status === 'completed') return;
        note = await readStopExplanation(key, request);
      } else {
        // With a waived fee the terms are that reason's own, never the ones with the fee.
        const terms = waived ? (waived.reason === reason ? waived.preview : null) : waivesFee(preview, reason) ? null : preview;
        if (!terms?.eligible || terms.activeRequestId || terms.financialAction === 'review') return;
        if (askAboutFee && (reason !== 'emergency' || terms.financialAction !== 'fee')) return;
        if (typeof crypto.randomUUID !== 'function') throw new Error('Use a secure connection before continuing.');
        note = reason === 'other' ? explanation?.trim() || null : null;
        if (reason === 'other' && (!note || note.length > 1000)) throw new Error('Describe why you are cancelling, using at most 1000 characters.');
        const reasonNoteHash = note ? await hashStopExplanation(note) : null;
        request = { requestId: crypto.randomUUID(), gigId, actorId, action: terms.action,
          terms: terms.terms, reason, rollbackMode: null, financialAction: terms.financialAction,
          ...(reasonNoteHash ? { reasonNoteHash } : {}), ...(askAboutFee ? { askAboutFee: true } : {}) };
        if (!current()) return;
        // No provider request can start before the explanation is protected.
        if (note) await retainStopExplanation(key, request, note, current);
      }
      if (!current()) return;
      const saved = readStopRequest(key, actorId, gigId);
      if (saved && !sameStopRequest(saved, request)) throw new Error('Another task action is already saved. Reopen task actions to recover it.');
      retainStopRequest(key, request);
      remember(request);
      setCanRetry(false);
      if (!current()) return;
      sent = true;
      const result = await api.gigs.submitGigStopRequest(gigId, { requestId: request.requestId, action: request.action,
        expectedActorId: actorId, expectedSessionScope: serverSession.current, expectedTerms: request.terms,
        reason: request.reason, rollbackMode: request.rollbackMode,
        ...(request.reasonNoteHash ? { reasonNoteHash: request.reasonNoteHash } : {}),
        ...(request.askAboutFee ? { askAboutFee: true } : {}),
        ...(note ? { reasonNote: note } : {}) });
      if (current()) await accept(result, request.requestId, request);
    } catch (cause) {
      if (!current()) return;
      if (sent && request) {
        try {
          if (await recoverConflict(cause, request)) return;
          const refused = cause as { statusCode?: number; data?: { code?: string } };
          if (refused?.statusCode === 409 && refused.data?.code === 'STOP_TERMS_CHANGED') { await settleUnknown(request); return; }
        } catch { /* Keep original recovery until the active receipt is verified. */ }
      }
      if (current()) setError(sent
        ? 'The result is not confirmed. Check status to recover this request before trying another action.'
        : cause instanceof Error ? cause.message : 'The original request could not be saved. Reopen recovery before sending.');
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  useEffect(() => {
    mounted.current = true;
    const invalidate = () => {
      invalidated.current = true; setRetired(true); setPreview(null); setWaived(null); setProgress(null); setAttempt(null); setCanRetry(false);
    };
    const unsubscribe = api.onTokenChange(invalidate);
    const changed = (event: StorageEvent) => {
      if (event.key === null || event.key === api.AUTH_SESSION_CHANGE_KEY || event.key === key) invalidate();
    };
    window.addEventListener('storage', changed);
    if (current()) void check(); else invalidate();
    return () => { mounted.current = false; unsubscribe(); window.removeEventListener('storage', changed); };
    // A dialog belongs to its opening actor, task, action and session only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { preview, /** What counts for the chosen reason; null while the terms of a waived fee are being read. */ chosen: waived ? waived.preview : preview,
    attempt, progress, busy, canRetry, error, over, retired: retired || (!current() && mounted.current), check, chooseReason, submit };
}
