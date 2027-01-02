// Asking the helper of a finished task for one new visit, in private. Only the two of them ever read it.

import { get, post } from '../client';
import type { GigAnswer } from '@pantopus/types';
import type { RequirementRow } from './deals';

/** `holding`: both said yes and the bank is being asked. `unpaid`: nothing is held. Nobody is booked in either. `not_paid`: it wasn't held in time. */
export type GigRequestState = 'asked' | 'suggested' | 'holding' | 'unpaid' | 'booked' | 'declined' | 'passed' | 'no_answer' | 'not_paid' | 'taken_back' | 'ended';
/** `pay`: the poster's alone, once both said yes and nothing is held. */
export type GigRequestAnswer = 'yes' | 'no' | 'suggest' | 'take_back' | 'pay';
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

/** In dollars, as the server works them out: what the poster pays, what Pantopus keeps of it and what the helper gets. */
export interface GigRequestSums { total: number; fee: number; helper_gets: number; /** The lower fee of two who worked together before. */ repeat: boolean }

/** One thing on the list of the earlier task, as its poster wrote it. `budgetCap`: in dollars, a number or as it was typed. */
export interface GigRequestItem { name?: string | null; notes?: string | null; budgetCap?: number | string | null; preferredStore?: string | null }

/** One of the poster's own cards, for the poster alone. */
export interface GigRequestCard {
  id: string;
  /** "Visa ending in 4242" */
  name: string;
  brand: string | null;
  last4: string | null;
  is_default: boolean;
  expired: boolean;
  /** A visit that is over by then has its money held at the last yes, a later one the day before. Null: not known. */
  held_at_once_until: string | null;
  /** By when a visit has to be over on this card. Null: not known. */
  good_until: string | null;
}

/** What may be asked from a finished task, before the form. */
export interface BookAgain {
  can_ask: boolean;
  /** One from this task waits already. */
  request_id: string | null;
  refusal: { code: string; line: string } | null;
  helper: GigRequestPerson;
  source: GigRequestSource;
  start_from: {
    title: string; description: string; category: string; includes: RequirementRow[] | null; minutes: number | null; price: number;
    /** Goes along as it is. Missing: this server doesn't say what stands on the list. */
    items?: GigRequestItem[] | null;
    /** What else goes along as it is, in the words of the task's own page. Missing: this server doesn't say it. */
    answers?: GigAnswer[] | null;
  };
  left_out: { key: string; label: string }[];
  same_place: boolean;
  time_zone: string | null;
  cancellation_policy: string;
  /** Of the price that was asked about. Null for a free visit; missing on an older server. */
  sums?: GigRequestSums | null;
  /** Not `allowed`: only a free visit can be asked for. */
  paid: { allowed: boolean; until: string | null; line: string | null; cards?: GigRequestCard[] };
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
  /** The list of the earlier task, which both of them know from there. */
  items?: GigRequestItem[] | null;
  /** What else the work asks for, in the words of the task's own page. Missing: this server doesn't say it. */
  answers?: GigAnswer[] | null;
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
  /** Of what is on the table, while it waits. */
  sums?: GigRequestSums | null;
  /** The poster's alone: what the money is held on with their next yes. */
  card?: GigRequestCard | null;
  /** Only while it is `unpaid`, and filled in for the poster alone: why nothing is held, in words to show as they are. */
  unpaid?: { why: string | null; line: string | null; another_card: boolean | null } | null;
  /** Only once booked, while no money is held, yet or any more, or its hold ends before the visit: `line` is shown as it is, to both. */
  not_held?: { state: string; hold_at: string | null; line: string } | null;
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
  /** Needed with a price: that card and that sum are what the poster says yes to. */
  card_id?: string | null;
}

/** 404: not offered here (switched off, or not this person's finished task). `price`: the sums of another price than last time's. */
export const getBookAgain = (gigId: string, price?: number) =>
  get<BookAgain>(`/api/gigs/${encodeURIComponent(gigId)}/book-again`, price === undefined ? undefined : { price });

export const sendGigRequest = (gigId: string, body: NewGigRequest) =>
  post<{ first: boolean; request: GigRequest }>(`/api/gigs/${encodeURIComponent(gigId)}/book-again`, body);

/** Waiting ones, and those that ended in the last 30 days. */
export const getGigRequests = () => get<{ sent: GigRequest[]; received: GigRequest[] }>('/api/gigs/requests');

export const getGigRequest = (requestId: string) => get<{ request: GigRequest }>(`/api/gigs/requests/${encodeURIComponent(requestId)}`);

/** A refusal that comes with `request` in its data carries the newest one. */
export const answerGigRequest = (
  requestId: string,
  body: { version: number; answer: GigRequestAnswer; reason?: GigRequestReason; note?: string | null; /** With the poster's yes to a price, and with `pay`. */ card_id?: string | null } & Partial<GigRequestTerms>,
) => post<{ first: boolean; request: GigRequest }>(`/api/gigs/requests/${encodeURIComponent(requestId)}/answer`, body);
