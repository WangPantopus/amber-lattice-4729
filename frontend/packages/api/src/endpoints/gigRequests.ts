// Asking the helper of a finished task for one new visit, in private. Only the two of them ever read it.

import { get, post } from '../client';
import type { RequirementRow } from './deals';

export type GigRequestState = 'asked' | 'suggested' | 'booked' | 'declined' | 'passed' | 'no_answer' | 'taken_back' | 'ended';
export type GigRequestAnswer = 'yes' | 'no' | 'suggest' | 'take_back';
export type GigRequestReason = 'busy' | 'break' | 'private';

/** `price` in dollars, `minutes` whole. */
export interface GigRequestTerms { start: string; minutes: number; price: number }

export interface GigRequestPerson {
  id: string;
  name: string;
  handle: string | null;
  photo_url: string | null;
  /** The helper, as the poster reads them. Null: no reviews yet. */
  rating?: number | null;
  reviews?: number;
  /** The poster, as the helper reads them. */
  verified_home?: boolean;
  miles?: number | null;
}

export interface GigRequestSource { id: string; title: string; price: number; done_at: string }

/** What may be asked from a finished task, before the form. */
export interface BookAgain {
  can_ask: boolean;
  /** One from this task waits already. */
  request_id: string | null;
  refusal: { code: string; line: string } | null;
  helper: GigRequestPerson;
  source: GigRequestSource;
  start_from: { title: string; description: string; category: string; includes: RequirementRow[] | null; minutes: number | null; price: number };
  left_out: { key: string; label: string }[];
  same_place: boolean;
  time_zone: string | null;
  cancellation_policy: string;
  paid: { allowed: boolean; until: string | null; line: string | null };
  rules: { answer_hours: number; furthest_days: number; shortest_minutes: number; longest_minutes: number; changes: number };
}

export interface GigRequest {
  id: string;
  version: number;
  role: 'poster' | 'helper';
  state: GigRequestState;
  ended_by: 'poster' | 'helper' | null;
  /** The only answers that may be offered. */
  can: GigRequestAnswer[];
  title: string;
  description: string;
  category: string;
  includes: RequirementRow[] | null;
  asked: GigRequestTerms;
  time_zone: string | null;
  answer_by: string | null;
  ended_at: string | null;
  change: (GigRequestTerms & { note: string | null }) | null;
  change_used: boolean;
  /** The poster's words to the helper. */
  note: string | null;
  answer: { reason: 'busy' | 'break' | null; note: string | null } | null;
  agreed: GigRequestTerms | null;
  /** The ordinary task, once booked. */
  task_id: string | null;
  /** Null: that account is gone. */
  other: GigRequestPerson | null;
  source: GigRequestSource | null;
  same_place: boolean;
  /** Only the helper is told how the time fits their calendar. */
  your_time: 'free' | 'busy' | 'unclear' | null;
  cancellation_policy: string;
  can_ask_again: boolean;
  created_at: string;
}

export interface NewGigRequest extends GigRequestTerms {
  /** One per form: the same form sent again after a lost answer is the same request. */
  request_id: string;
  title?: string;
  description?: string;
  note?: string | null;
}

/** 404: not offered here (switched off, or not this person's finished task). */
export const getBookAgain = (gigId: string) => get<BookAgain>(`/api/gigs/${encodeURIComponent(gigId)}/book-again`);

export const sendGigRequest = (gigId: string, body: NewGigRequest) =>
  post<{ first: boolean; request: GigRequest }>(`/api/gigs/${encodeURIComponent(gigId)}/book-again`, body);

/** Waiting ones, and those that ended in the last 30 days. */
export const getGigRequests = () => get<{ sent: GigRequest[]; received: GigRequest[] }>('/api/gigs/requests');

export const getGigRequest = (requestId: string) => get<{ request: GigRequest }>(`/api/gigs/requests/${encodeURIComponent(requestId)}`);

/** A refusal that comes with `request` in its data carries the newest one. */
export const answerGigRequest = (
  requestId: string,
  body: { version: number; answer: GigRequestAnswer; reason?: GigRequestReason; note?: string | null } & Partial<GigRequestTerms>,
) => post<{ first: boolean; request: GigRequest }>(`/api/gigs/requests/${encodeURIComponent(requestId)}/answer`, body);
