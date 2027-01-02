import type {
  GigStopAction, GigStopPreview, GigStopProgress, GigStopRequest, GigStopTerms,
} from '@pantopus/api';
import { ProtectedRecoverySlot } from '../home/tasks/TaskRecoveryStorage';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const actions = ['cancel', 'reopen_bidding', 'worker_release', 'close'];
const reasons = ['changed_plans', 'found_someone_else', 'too_expensive', 'emergency',
  'other', 'schedule_conflict', 'unable_to_complete', 'safety_concern', 'bigger_than_described'];
const termsKeys: (keyof GigStopTerms)[] = ['gigId', 'ownerId', 'workerId', 'paymentId', 'amountCents',
  'currency', 'gigStatus', 'acceptedAt', 'acceptedBidId', 'policy', 'policyFeeCents'];
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object';
export const stopId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const optionalId = (value: unknown) => value === null || stopId(value);
const cents = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const fingerprint = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function validStopTerms(value: unknown, gigId: string): value is GigStopTerms {
  if (!object(value)) return false;
  return value.gigId === gigId && stopId(gigId) && stopId(value.ownerId)
    && optionalId(value.workerId) && optionalId(value.paymentId) && optionalId(value.acceptedBidId)
    && cents(value.amountCents) && cents(value.policyFeeCents) && value.currency === 'usd'
    && typeof value.gigStatus === 'string' && value.gigStatus.length > 0
    && typeof value.policy === 'string' && value.policy.length > 0
    && (value.acceptedAt === null || (typeof value.acceptedAt === 'string' && Number.isFinite(Date.parse(value.acceptedAt))));
}

export function sameStopTerms(a: GigStopTerms, b: GigStopTerms): boolean {
  return termsKeys.every((key) => a[key] === b[key]);
}

export function validStopRequest(value: unknown, gigId: string): value is GigStopRequest {
  if (!object(value)) return false;
  return stopId(value.requestId) && value.gigId === gigId && stopId(value.actorId)
    && actions.includes(value.action as string) && validStopTerms(value.terms, gigId)
    && (value.reason === null || reasons.includes(value.reason as string))
    && (value.reasonNoteHash == null || (value.reason === 'other' && fingerprint(value.reasonNoteHash)))
    && (value.rollbackMode === null || (value.rollbackMode === 'payment_setup_aborted' && value.action === 'reopen_bidding'))
    && ['none', 'release', 'refund', 'fee'].includes(value.financialAction as string)
    // Only an owner cancel with a policy fee charges it from the hold.
    && (value.financialAction !== 'fee' || (value.action === 'cancel' && value.terms.policyFeeCents > 0))
    // A look at the fee is asked for only with one, and only for an emergency.
    && (value.askAboutFee === undefined || (value.askAboutFee === true && value.financialAction === 'fee' && value.reason === 'emergency'));
}

export function sameStopRequest(a: GigStopRequest, b: GigStopRequest): boolean {
  return a.requestId === b.requestId && a.gigId === b.gigId && a.actorId === b.actorId
    && a.action === b.action && a.reason === b.reason && a.rollbackMode === b.rollbackMode
    && (a.reasonNoteHash ?? null) === (b.reasonNoteHash ?? null)
    && a.financialAction === b.financialAction && sameStopTerms(a.terms, b.terms);
}

export function verifyStopScope(actor: unknown, session: unknown, actorId: string, scope: string | null): string {
  if (actor !== actorId || typeof session !== 'string' || !/^[a-f0-9]{64}$/.test(session)
    || (scope !== null && scope !== session)) {
    throw new Error('Your session changed. Reopen task actions before continuing.');
  }
  return session;
}

export function verifyStopPreview(value: GigStopPreview, gigId: string, actorId: string,
  action: GigStopAction, scope: string | null): GigStopPreview {
  if (!value || !validStopTerms(value.terms, gigId) || value.action !== action
    || typeof value.eligible !== 'boolean' || !optionalId(value.activeRequestId)
    || !(value.unavailableReason === null || typeof value.unavailableReason === 'string')
    || !['none', 'release', 'refund', 'review', 'fee'].includes(value.financialAction)
    || (value.eligible && (value.financialAction === 'review'
      || (value.financialAction === 'fee') !== (value.terms.policyFeeCents > 0)))) {
    throw new Error('Task action details could not be verified. Check again before continuing.');
  }
  verifyStopScope(value.actorId, value.sessionScope, actorId, scope);
  return value;
}

export function verifyStopProgress(value: GigStopProgress, gigId: string, actorId: string,
  requestId: string, scope: string | null, expected?: GigStopRequest | null): GigStopProgress {
  if (!value || !validStopRequest(value.request, gigId) || value.requestId !== requestId
    || value.request.requestId !== requestId || value.action !== value.request.action
    || (expected && !sameStopRequest(value.request, expected))
    || !['pending', 'needs_review', 'completed'].includes(value.status)
    || !['none', 'release_pending', 'released', 'refund_pending', 'refunded', 'fee_pending', 'fee_charged',
      'fee_review', 'needs_review'].includes(value.financialStatus)
    || typeof value.canRetry !== 'boolean' || (value.canRetry && value.request.actorId !== actorId)) {
    throw new Error('The task action is not confirmed. Check its status to recover the original request.');
  }
  verifyStopScope(value.actorId, value.sessionScope, actorId, scope);
  if (value.status !== 'completed') {
    if (value.receipt !== null) throw new Error('The task action receipt is inconsistent. Check its status.');
    return value;
  }
  const request = value.request;
  const receipt = value.receipt;
  // A fee request completes with the charged fee, or released with nothing
  // charged when the hold was no longer capturable or the reason waived the fee.
  // It stays open only for whoever asked a person to look at it.
  const financial = request.financialAction === 'fee'
    ? receipt && ((receipt.financialStatus === 'fee_charged' && receipt.feeStatus === 'charged'
      && receipt.feeCents === request.terms.policyFeeCents
      && receipt.releasedCents === request.terms.amountCents - request.terms.policyFeeCents)
      || (receipt.financialStatus === 'released' && receipt.feeStatus === 'not_charged' && receipt.feeCents === 0)
      || (receipt.financialStatus === 'fee_review' && receipt.feeStatus === 'open' && request.reason === 'emergency'
        && (!expected || expected.askAboutFee === true || !!value.feeReview)))
      ? receipt.financialStatus : null
    : { none: 'none', release: 'released', refund: 'refunded' }[request.financialAction];
  // A visit that two people agreed on in private is over when its helper goes: it never opens for offers.
  const statuses = ['reopen_bidding', 'worker_release'].includes(request.action) ? ['open', 'cancelled'] : ['cancelled'];
  if (!receipt || value.canRetry || receipt.requestId !== requestId || receipt.gigId !== gigId
    || receipt.action !== request.action || receipt.paymentId !== request.terms.paymentId
    || receipt.ownerId !== request.terms.ownerId || receipt.workerId !== request.terms.workerId
    || receipt.amountCents !== request.terms.amountCents || receipt.currency !== 'usd'
    || !statuses.includes(receipt.gigStatus) || !financial || receipt.financialStatus !== financial || value.financialStatus !== financial) {
    throw new Error('Completion is not confirmed. Check the original task action before continuing.');
  }
  return value;
}

export function stopRecoveryKey(origin: string, actorId: string, gigId: string): string {
  return `pantopus:gig-stop:v1:${encodeURIComponent(origin)}:${actorId}:${gigId}`;
}

export const GIG_STOP_RECOVERY_CHANGE = 'pantopus:gig-stop-recovery-change';
function notifyRecoveryChange(key: string): void {
  window.dispatchEvent(new CustomEvent(GIG_STOP_RECOVERY_CHANGE, { detail: key }));
}

export function clearStopRequest(key: string): void {
  localStorage.removeItem(key);
  notifyRecoveryChange(key);
}

/** Explicit projection keeps server extras, provider secrets and session proof out of storage. */
export function retainStopRequest(key: string, request: GigStopRequest): void {
  const terms = Object.fromEntries(termsKeys.map((field) => [field, request.terms[field]]));
  localStorage.setItem(key, JSON.stringify({ requestId: request.requestId, gigId: request.gigId,
    actorId: request.actorId, action: request.action, terms, reason: request.reason,
    ...(request.reasonNoteHash ? { reasonNoteHash: request.reasonNoteHash } : {}),
    ...(request.askAboutFee ? { askAboutFee: true } : {}),
    rollbackMode: request.rollbackMode, financialAction: request.financialAction }));
  notifyRecoveryChange(key);
}

export function readStopRequest(key: string, actorId: string, gigId: string): GigStopRequest | null {
  const raw = localStorage.getItem(key);
  if (raw === null) return null;
  const value: unknown = JSON.parse(raw);
  if (!validStopRequest(value, gigId) || value.actorId !== actorId) {
    throw new Error('Saved task recovery could not be verified. Contact support before starting another request.');
  }
  return value;
}

interface StopExplanation { text: string; hash: string }
const validExplanation = (value: unknown): value is StopExplanation => object(value)
  && typeof value.text === 'string' && value.text.trim().length > 0 && value.text.length <= 1000 && fingerprint(value.hash);
const explanationSlot = (key: string, requestId: string) => new ProtectedRecoverySlot<StopExplanation>(
  ['gig-stop-explanation-v1', key, requestId], validExplanation,
);

export async function hashStopExplanation(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Free text reuses the existing encrypted database; receipt storage keeps only its fingerprint. */
export async function retainStopExplanation(key: string, request: GigStopRequest, text: string, isCurrent: () => boolean): Promise<void> {
  if (!request.reasonNoteHash || await hashStopExplanation(text) !== request.reasonNoteHash) {
    throw new Error('The original cancellation explanation changed. Reopen this request.');
  }
  const slot = explanationSlot(key, request.requestId);
  const saved = await slot.load();
  if (saved) {
    if (saved.value.text !== text || saved.value.hash !== request.reasonNoteHash) {
      throw new Error('A different cancellation explanation is already saved. Reopen this request.');
    }
    return;
  }
  await slot.retain({ text, hash: request.reasonNoteHash }, isCurrent);
}

export async function readStopExplanation(key: string, request: GigStopRequest): Promise<string | null> {
  if (!request.reasonNoteHash) return null;
  const saved = await explanationSlot(key, request.requestId).load();
  if (!saved) return null;
  if (saved.value.hash !== request.reasonNoteHash || await hashStopExplanation(saved.value.text) !== request.reasonNoteHash) {
    throw new Error('The saved cancellation explanation does not match this request.');
  }
  return saved.value.text;
}

export async function clearStopExplanation(key: string, request: GigStopRequest, isCurrent: () => boolean): Promise<void> {
  if (!request.reasonNoteHash) return;
  const slot = explanationSlot(key, request.requestId);
  const saved = await slot.load();
  if (!saved) return;
  if (saved.value.hash !== request.reasonNoteHash) throw new Error('A different cancellation explanation is saved.');
  await slot.clear(saved, isCurrent);
}

export const stopActionLabel = (action: GigStopAction) => ({ cancel: 'Cancel task',
  reopen_bidding: 'Reopen bidding', worker_release: 'Leave assignment', close: 'Close task' })[action];

export function stopProgressMessage(progress: GigStopProgress): string {
  if (progress.status === 'needs_review') return 'This task action needs review. Check its status or contact support before continuing.';
  if (progress.status !== 'completed') return progress.financialStatus === 'refund_pending'
    ? 'The refund is pending. The task action is not complete yet.'
    : progress.financialStatus === 'release_pending'
      ? 'The payment hold release is pending. The task action is not complete yet.'
      : 'The task action is pending. Check its status before continuing.';
  const outcome = progress.receipt?.gigStatus === 'open' ? 'The task is open for offers again.' : 'The task is cancelled.';
  const receipt = progress.receipt;
  // The server's own words about a fee that a person looks at, or has looked at.
  if (progress.feeReview) return `${outcome} ${progress.feeReview.line}`;
  return progress.financialStatus === 'refunded' ? `${outcome} The refund is confirmed; your bank may take additional time to show it.`
    : progress.financialStatus === 'released' ? `${outcome} The payment hold release is confirmed.`
      : progress.financialStatus === 'fee_charged' && receipt?.feeCents !== undefined && receipt.releasedCents !== undefined
        ? `${outcome} Cancellation fee $${(receipt.feeCents / 100).toFixed(2)} charged · $${(receipt.releasedCents / 100).toFixed(2)} released.`
        : outcome;
}
