import { get, post } from '../client';

export type GigStopAction = 'cancel' | 'reopen_bidding' | 'worker_release' | 'close';
/** 'fee': the owner's late cancel charges only the policy fee from the payment hold. */
export type GigStopFinancialAction = 'none' | 'release' | 'refund' | 'fee';
export type GigStopReason = 'changed_plans' | 'found_someone_else' | 'too_expensive'
  | 'emergency' | 'other' | 'schedule_conflict' | 'unable_to_complete' | 'safety_concern' | 'bigger_than_described';

export interface GigStopTerms {
  gigId: string;
  ownerId: string;
  workerId: string | null;
  paymentId: string | null;
  amountCents: number;
  currency: 'usd';
  gigStatus: string;
  acceptedAt: string | null;
  acceptedBidId: string | null;
  policy: string;
  policyFeeCents: number;
}

/** What a private reason means for a late fee (docs/product/deal-agent/09-commitment-contract.md, section 11.2). Waived: the terms have to be read again for that reason. */
export interface GigStopReasonFee { waived: boolean; line: string; /** A person can look at it before anything is charged. */ ask: { label: string; line: string } | null }

export interface GigStopPreview {
  actorId: string;
  sessionScope: string;
  action: GigStopAction;
  terms: GigStopTerms;
  eligible: boolean;
  unavailableReason: string | null;
  financialAction: GigStopFinancialAction | 'review';
  activeRequestId: string | null;
  /** Whether a reason has to be given. An older server doesn't say it: then only calling the whole task off asks for one. */
  reason_needed?: boolean;
  /** It counts as a late cancellation, with the reason that was asked for: read right before the tap. */
  late_line?: string | null;
  /** What the other person of the task is told, as the server lists it for this action. */
  reasons?: { key: GigStopReason; label: string }[];
  /** What only Pantopus reads. `key` null: no reason is sent. */
  private_reasons?: { line: string; choices: { key: GigStopReason | null; label: string; safety: { line: string; block: string; report: string } | null; fee?: GigStopReasonFee | null }[] };
}

/** Nonsecret identity and original terms; safe to retain for interrupted requests. */
export interface GigStopRequest {
  requestId: string;
  gigId: string;
  actorId: string;
  action: GigStopAction;
  terms: GigStopTerms;
  reason: GigStopReason | null;
  /** Binds an optional explanation without retaining its free text in receipts. */
  reasonNoteHash?: string | null;
  rollbackMode: 'payment_setup_aborted' | null;
  financialAction: GigStopFinancialAction;
  /** Somebody looks at the late fee before it is charged. Part of what was asked: a retry has to say it again. */
  askAboutFee?: boolean;
}

export interface GigStopReceipt {
  requestId: string;
  gigId: string;
  paymentId: string | null;
  ownerId: string;
  workerId: string | null;
  amountCents: number;
  currency: 'usd';
  action: GigStopAction;
  gigStatus: 'open' | 'cancelled';
  /** `fee_review`: the task ended, the hold stays, and nothing is charged before a person has looked. */
  financialStatus: 'none' | 'released' | 'refunded' | 'fee_charged' | 'fee_review';
  /** Fee requests only: the charged fee and the released rest of the hold. */
  feeStatus?: 'charged' | 'not_charged' | 'open';
  feeCents?: number;
  releasedCents?: number;
  feeReason?: 'HOLD_UNAVAILABLE' | 'WAIVED';
}

export interface GigStopProgress {
  actorId: string;
  sessionScope: string;
  requestId: string;
  action: GigStopAction;
  status: 'pending' | 'needs_review' | 'completed';
  financialStatus: 'none' | 'release_pending' | 'released' | 'refund_pending' | 'refunded' | 'fee_pending'
    | 'fee_charged' | 'fee_review' | 'needs_review';
  canRetry: boolean;
  request: GigStopRequest;
  receipt: GigStopReceipt | null;
  /** What became of a late fee they asked us to look at, for them alone. */
  feeReview?: { state: 'open' | 'waived' | 'charged'; line: string; due_at: string | null } | null;
}

export interface GigStopCommand {
  requestId: string;
  action: GigStopAction;
  expectedActorId: string;
  expectedSessionScope: string;
  expectedTerms: GigStopTerms;
  reason: GigStopReason | null;
  reasonNoteHash?: string | null;
  /** Required only when the original explanation has not reached the server. */
  reasonNote?: string | null;
  rollbackMode: 'payment_setup_aborted' | null;
  askAboutFee?: boolean;
}

/** Reads only. Neither preview nor status starts a provider operation. */
/** `reason`: a private one that waives a late fee; the terms are then the ones for it. */
export function getGigStopPreview(gigId: string, action: GigStopAction, reason?: GigStopReason): Promise<GigStopPreview> {
  return get(`/api/gigs/${gigId}/stop-preview`, reason ? { action, reason } : { action });
}

export function getGigStopRequest(gigId: string, requestId: string): Promise<GigStopProgress> {
  return get(`/api/gigs/${gigId}/stop-requests/${requestId}`);
}

/** Only a verified matching completed receipt establishes success. */
export function submitGigStopRequest(gigId: string, command: GigStopCommand): Promise<GigStopProgress> {
  return post(`/api/gigs/${gigId}/stop-requests`, command);
}
