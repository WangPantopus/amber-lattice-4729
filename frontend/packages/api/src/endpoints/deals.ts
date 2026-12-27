// ============================================================
// THE DEAL AGENT (docs/product/deal-agent/02-pilot-contract.md and 05-negotiation-contract.md)
// What a job includes, a bid's answers, take-home pay, Compare bids (`gig_scope`); "Let Pantopus handle it" and "Find work
// for me" (`deal_agent`); offers for discussion and "Negotiate for me" (`deal_negotiation`). Every sentence is the server's. A limit, a minimum and travel numbers are only ever in the
// answer to their owner: they never go into a log, an address or analytics.
// ============================================================

import type { HoldPermission, HoursLink } from './dealHolds';
import type { RepeatTerms, Suggestion, Used } from './dealLearning';
import type { VerifyNeed } from './identityCheck';
import { get, post, put } from '../client';
import type { GigBid } from '@pantopus/types';

const QUIET = { suppressDevErrorOverlay: true };

function deviceZone(): { device_time_zone?: string } {
  try {
    return { device_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  } catch {
    return {};
  }
}

// ─── What a job includes ────────────────────────────────────────────────────

export interface JobItem {
  key: string;
  label: string;
  /** One or two words for a list ("Rake and bags"); a `core` row is the job itself, left out while there is another. */
  short?: string;
  core?: boolean;
  /** Inside a sentence: "No haul-away". */
  noun?: string;
  /** What the poster reads when it is left out: "The poster sees “No haul-away”." */
  excluded_line?: string;
  /** "supply" (someone brings it), "work" or "fee". */
  kind: string;
  /** For a supply: the row when the poster has it. */
  poster_label: string | null;
  /** The task's own words name it. It only fills the form in. */
  picked: boolean;
  /** Ticked from a remembered preference. */
  from_memory?: { memory_id: string; line: string; link: string } | null;
}
export interface JobExtra { key: string; label: string; unit: string | null; max_quantity: number }
export interface JobList { category: string; max: number; items: JobItem[]; extras: JobExtra[]; /** With `deal_learning`: a row it could tick next time. */ suggestion?: Suggestion | null }

/** What a job of this kind can include. `items` can be empty: the step is left out. The task's words are sent in a body, never in an address. */
export async function getJobList(category: string, text = ''): Promise<JobList> {
  return text.trim() ? post<JobList>('/api/gigs/requirements', { category, text: text.trim().slice(0, 5000) }, QUIET) : get<JobList>('/api/gigs/requirements', { category }, QUIET);
}

/** What goes out with a task. */
export interface Requirement { key: string; by: 'helper' | 'poster' }
/** As a task's answer has it. */
export interface RequirementRow extends Requirement { label: string; kind: string }

// ─── A bid ──────────────────────────────────────────────────────────────────

export type ScopeAnswer = 'included' | 'excluded' | 'unsure';
export interface BidExtra { key: string; quantity: number; amount_cents: number }
export interface BidScope { version: number; answers: { key: string; answer: ScopeAnswer }[]; extras: BidExtra[] }
export interface BidTerms {
  /** The full total, extras included, in dollars. */
  bid_amount: number;
  starts_at?: string | null;
  ends_at?: string | null;
  scope?: BidScope;
}
/** A bid's fields with `gig_scope` on. */
export interface ScopedBid extends GigBid {
  posted_price?: number | string | null;
  is_suggested_price?: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
  scope?: BidScope | null;
  /** "complete", "partial", "unknown" or "none". */
  scope_state?: string;
  scope_outdated?: boolean;
  /** What a waiting counter-offer also asks for. */
  counter_include?: { key: string; label: string }[];
  /** Pantopus said yes, or sent it, for the helper. Gone once they rewrote it themselves. */
  by_pantopus?: boolean;
  /** Only on a task that says what it includes. */
  badge?: Badge | null;
}

export interface Trip { minutes: number; miles: number; cents_per_mile: number; other_minutes: number }
export interface MoneyRow { label: string; value: string; strong?: boolean }
export interface BidPreview {
  title: string;
  work: MoneyRow[];
  money: MoneyRow[];
  /** null: how long it takes isn't known. */
  rate: { title: string; line: string; tone: string } | null;
  note: string;
  trip: Trip;
  /** The smallest whole-dollar bid that reaches their minimum, when this one doesn't. */
  least_cents: number | null;
  warnings: { kind: string; line: string }[];
  button: string;
}

/** What the helper would take home. Nothing is stored and nobody is told. */
export async function previewBid(gigId: string, terms: BidTerms, trip?: Trip | null): Promise<BidPreview> {
  return post<BidPreview>(`/api/gigs/${encodeURIComponent(gigId)}/bid-preview`, { ...terms, ...(trip ? { trip } : {}) }, QUIET);
}

/** For whoever missed the notice, for a day: that a reservation is over, and what stays. Never for somebody who ended it themself. */
export interface EndedReservation { title: string; line: string }
/** Somebody whom Pantopus booked by itself, for one of the task's two people (21-hiring-hold-contract.md, section 12). Nobody else is ever told. */
export interface AutomaticBooking {
  title: string;
  line: string;
  /** Until when canceling the whole task is free: the poster's. */
  free_until?: string | null;
  free_line?: string | null;
  /** While the address waits: from when its helper reads it. */
  address_from: string | null;
  /** The poster's: whether they have opened it. */
  seen?: boolean;
  /** The helper's, while the poster hasn't. */
  seen_line?: string | null;
  /** The helper's: from when the work can be started, while that is ahead. */
  start_from?: string | null;
  start_line?: string | null;
  cancel: { label: string; action: 'reopen_bidding' | 'worker_release'; /** Under the button: what it costs, and until when. */ free_line?: string | null; late_line: string | null } | null;
  why?: string | null;
  receipt?: { label: string; path: string; month: { text: string; line: string } | null } | null;
}
/** While it may book and nobody is booked: when, or what it waits for. */
export interface BeforeBooking { line: string; change_hours: HoursLink | null; /** The bank is being asked right now, by Pantopus and not by a payment of theirs. */ asking?: boolean }
/** The poster has the card "I booked Alex for you" in front of them. Said twice it changes nothing. */
export async function saySeen(gigId: string): Promise<void> {
  await post(`/api/gigs/${encodeURIComponent(gigId)}/booking-seen`, undefined, QUIET);
}
/** The caller's own newest bid on a task. */
/** For a helper who is reserved: until when, and that nothing is booked. `state`: "reserved" or "paying". */
export interface ReservedForMe { badge?: Badge | null; state: string; until: string; title: string; line: string; /** When, and what they'd receive. */ rows?: { label: string; value: string }[] }
export async function getMyBid(gigId: string): Promise<{ bid: ScopedBid | null; price_suggested?: boolean; /** Absent with `deal_reserve` off. */ reservation?: ReservedForMe | null; ended_reservation?: EndedReservation | null; automatic_booking?: AutomaticBooking | null }> {
  return get(`/api/gigs/${encodeURIComponent(gigId)}/my-bid`, undefined, QUIET);
}

// ─── Compare bids ───────────────────────────────────────────────────────────

export interface ComparedBid {
  id: string;
  card?: ResultCard | null;
  badge?: Badge | null;
  user_id: string;
  updated_at: string;
  amount_cents: number;
  person: { name: string; handle: string | null; photo_url: string | null; initials: string; rating_line: string; rating_short: string; badges: string[] };
  total_line: string;
  total_short: string;
  scope_line: string | null;
  scope_short: string | null;
  scope_state: string;
  rows: { key: string; mark: string; text: string }[];
  time_line: string | null;
  extras: { label: string; value: string }[];
  fee_line: { label: string; value: string };
  message: string | null;
  review: { label: string; enabled: boolean; why: string | null };
  counter: { label: string } | null;
  status?: string;
  /** While a change they asked for waits: the way to take it back. */
  take_back?: { label: string } | null;
  /** "Alex said no to $80." once a change was answered. */
  counter_line?: string | null;
  /** With `deal_negotiation`: a first offer for discussion, in place of `counter`. `can_ask`: what this bid leaves open. */
  propose?: { label: string; form?: TalkForm | null; can_ask?: AskItem[] } | null;
  /** The discussion there is about this bid. */
  talk?: { id: string; badge?: Badge | null; state: string; waiting_on: string | null; line: string; link: string } | null;
  /** Who wrote it, where it wasn't the helper: "Pantopus, for Alex". */
  by_pantopus?: boolean;
  by_line?: string;
}
/** One bid Pantopus keeps for a poster who let it handle everything, until they pay (contract 09, section 4; 17-founder-review.md, 1.4). `state`: "reserved", or "paying" while the payment is open. */
export interface Reservation {
  bid_id: string;
  badge?: Badge | null;
  state: string;
  until: string;
  title: string;
  lead: string;
  line: string;
  rows: { label: string; value: string }[];
  what_happens: { title: string; line: string };
  pay: { label: string };
  /** null while the payment is open. */
  cancel: { label: string } | null;
  others_see: { title: string; line: string };
  /** Why Pantopus chose this one, as it was when it chose. null where it isn't theirs to read. */
  why?: string | null;
}
export interface Compare {
  /** Once somebody is booked: it stands where the recommendation stood. */
  booked?: { bid_id: string; badge?: Badge | null; title: string; line: string; link: string; button: string } | null;
  gig_id: string;
  title: string;
  count_line: string;
  subject_line: string;
  as_of: string;
  /** In the server's order. Never sorted here. */
  bids: ComparedBid[];
  recommendation: { bid_id: string; title: string; line: string } | null;
  no_pick: string | null;
  /** The poster's own instruction for this task: "on", "paused" or "over". null: there is none. */
  deal?: { id: string; state: string; revision: number; level?: Level; chosen_level?: Level } | null;
  /** People who suggested terms and have no bid yet. */
  talks?: TalkItem[];
  review_line: string | null;
  review_by: string | null;
  profiles_label: string | null;
  empty: { title: string; line: string } | null;
  /** Who is reserved, above the list. Absent with `deal_reserve` off. */
  reservation?: Reservation | null;
  /** What became of the last one. */
  ended_reservation?: EndedReservation | null;
  /** Whom Pantopus booked by itself: in the place of `booked`. */
  automatic_booking?: AutomaticBooking | null;
  before_booking?: BeforeBooking | null;
}
export async function compareBids(gigId: string): Promise<Compare> {
  return get<Compare>(`/api/gigs/${encodeURIComponent(gigId)}/compare`, undefined, QUIET);
}

const reserveOf = (gigId: string, bidId: string) => `/api/gigs/${encodeURIComponent(gigId)}/bids/${encodeURIComponent(bidId)}`;
/** Lets go of one that Pantopus reserved. Nothing was charged. */
export async function cancelReservation(gigId: string, bidId: string): Promise<void> {
  await post(`${reserveOf(gigId, bidId)}/reserve/cancel`, {}, QUIET);
}
/** `state`: "reserved", "paying", "booked" or "ended". For the poster alone, also once it is over. */
export interface ReservationReceipt { badge?: Badge | null; bid_id: string; state: string; rows: { label: string; value: string }[] }
export async function getReservationReceipt(gigId: string, bidId: string): Promise<ReservationReceipt> {
  return (await get<{ receipt: ReservationReceipt }>(`${reserveOf(gigId, bidId)}/reservation`, undefined, QUIET)).receipt;
}

export interface ChangeDraft {
  title: string;
  /** "Alex's bid": "$70 · no haul-away". */
  bid_line?: string;
  amount_cents: number | null;
  amount_note: string | null;
  include: { key: string; label: string }[];
  message: string | null;
  button: string;
  after: string;
  expires_line: string | null;
}
/** A change to ask for, to read, edit and send. Nothing is sent. */
export async function draftChange(gigId: string, bidId: string): Promise<ChangeDraft> {
  return get<ChangeDraft>(`/api/gigs/${encodeURIComponent(gigId)}/bids/${encodeURIComponent(bidId)}/counter-draft`, undefined, QUIET);
}

// ─── Offers for discussion (05-negotiation-contract.md) ─────────────────────
// Nothing here books anything. In the code it is a "talk"; people read "For discussion", "offer" and "terms".

/** For a supply, "poster" is who posted the task: they have it. */
export type TalkAnswer = 'included' | 'excluded' | 'poster';
/** Everything an offer can say. The server refuses any other field. */
export interface TalkTerms {
  scope_version: number;
  /** The full total, extras included. null only in a form that starts empty. */
  total_cents: number | null;
  starts_at: string | null;
  ends_at: string | null;
  /** Without a time: how long. */
  duration_minutes: number | null;
  answers: { key: string; answer: TalkAnswer }[];
  extras: BidExtra[];
}
/** What the sheet for an offer starts with, and what can be chosen in it. */
export interface TalkForm {
  terms: TalkTerms;
  rows: { key: string; label: string; kind: string; choices: { answer: TalkAnswer; label: string }[] }[];
  extras: JobExtra[];
  window: { opens_at: string | null; closes_at: string | null };
  time_zone: string;
}
export interface AskItem { id: string; label: string }
export interface TalkOffer {
  total_cents: number;
  price_line: string;
  time_line: string | null;
  line: string | null;
  rows: { key: string; mark: string; text: string }[];
  extras: { label: string; value: string }[];
  /** What is different from the offer before, in plain words. */
  changes: string[];
}
export interface TalkStep {
  revision: number;
  /** "offer", "question", "answer", "agree" or "pass". */
  kind: string;
  mine: boolean;
  /** Who made it: always shown. */
  by: string;
  /** Pantopus wrote it for someone. */
  automatic: boolean;
  at: string;
  when_line: string;
  title: string;
  offer: TalkOffer | null;
}
/** What an offer comes to for its reader, who alone gets this. */
export interface TalkMoney { rows: MoneyRow[]; line: string | null; tone: string; warnings: { kind: string; line: string }[] }
export interface TalkQuestion {
  line: string;
  rows: { key: string; label: string; choices: { answer: string; label: string }[] }[];
  asks_time: boolean;
  asks_length: boolean;
}
export interface TalkControl { kind: string; label: string; style: string; enabled: boolean; why: string | null; link?: string | null; confirm: { title: string; body: string; yes: string; no: string } | null }
/** Settled terms as today's bid. Sent exactly as it is. */
export interface TalkSend { bid_id: string | null; method: 'POST' | 'PUT'; path: string; body: Record<string, unknown> }
export interface TalkPerson { name: string; handle: string | null; photo_url: string | null; initials: string; rating_line?: string; rating_short?: string; badges?: string[] }
export interface Talk {
  id: string;
  badge?: Badge | null;
  gig_id: string;
  title: string;
  you: 'poster' | 'helper';
  with: TalkPerson;
  /** "open", "agreed", "committed", "passed", "expired" or "closed". */
  state: string;
  revision: number;
  status: { label: string; line: string };
  waiting_on: 'you' | 'them' | null;
  answer_by: string | null;
  steps: TalkStep[];
  /** The revision a yes is about. */
  on_table: number;
  turns: { yours_left: number; line: string | null };
  note: string | null;
  money: TalkMoney | null;
  question: TalkQuestion | null;
  can_ask: AskItem[];
  form: TalkForm | null;
  send: TalkSend | null;
  /** This person's own instruction here; `why` stands under its step, for them alone. */
  agent: { deal_id: string; on: boolean; line: string | null; why: { revision: number | null; at: string; line: string }[] } | null;
  controls: TalkControl[];
  link: string;
  time_zone: string;
}
export interface TalkItem { badge?: Badge | null; id: string; gig_id: string; with: TalkPerson; state: string; revision: number; waiting_on: string | null; line: string; status_line: string; link: string; /** On a deal's page: the task. */ title?: string }
export interface TalkList { gig_id: string; you: string; talks: TalkItem[]; start: { label: string; line: string; form: TalkForm } | null }
export interface TalkPreview { title: string; offer: TalkOffer; money: TalkMoney | null; note: string; turns_line: string; button: string }
/** What an answer says: only what was asked, and "unsure" is one. */
export interface TalkReply { answers: { key: string; answer: string }[]; starts_at?: string; ends_at?: string; duration_minutes?: number }

const talksOf = (gigId: string) => `/api/gigs/${encodeURIComponent(gigId)}/talks`;
const talkOf = (gigId: string, talkId: string) => `${talksOf(gigId)}/${encodeURIComponent(talkId)}`;

export async function getTalks(gigId: string): Promise<TalkList> {
  return get<TalkList>(talksOf(gigId), undefined, QUIET);
}
/** For its two people. Anyone else gets a 404. */
export async function getTalk(gigId: string, talkId: string): Promise<Talk> {
  return get<Talk>(talkOf(gigId, talkId), undefined, QUIET);
}
/** What an offer says and comes to, before it is sent. Nothing is stored and nobody is told. */
export async function previewOffer(gigId: string, about: { talk_id?: string; bid_id?: string }, terms: TalkTerms): Promise<TalkPreview> {
  return post<TalkPreview>(`${talksOf(gigId)}/preview`, { ...about, terms }, QUIET);
}
/**
 * One step. `request_id` is the tap's: the same one again answers with what the first did. Without a talk it begins one: an
 * offer of a helper, or a poster's answer to a waiting bid. Every step answers with the whole page.
 */
export async function beginTalk(gigId: string, body: { request_id: string; bid_id?: string } & ({ terms: TalkTerms } | { about: string[] })): Promise<Talk> {
  return post<Talk>(talksOf(gigId), body, QUIET);
}
export async function sendOffer(gigId: string, talkId: string, body: { request_id: string; revision: number; terms: TalkTerms }): Promise<Talk> {
  return post<Talk>(`${talkOf(gigId, talkId)}/offer`, body, QUIET);
}
export async function askAbout(gigId: string, talkId: string, body: { request_id: string; revision: number; about: string[] }): Promise<Talk> {
  return post<Talk>(`${talkOf(gigId, talkId)}/ask`, body, QUIET);
}
export async function answerQuestion(gigId: string, talkId: string, body: { request_id: string; revision: number; answer: TalkReply }): Promise<Talk> {
  return post<Talk>(`${talkOf(gigId, talkId)}/answer`, body, QUIET);
}
/** "I like these terms": the terms of `revision`, whole. Books nothing. */
export async function agreeToTerms(gigId: string, talkId: string, body: { request_id: string; revision: number }): Promise<Talk> {
  return post<Talk>(`${talkOf(gigId, talkId)}/agree`, body, QUIET);
}
export async function passOnTalk(gigId: string, talkId: string, body: { request_id: string; revision: number }): Promise<Talk> {
  return post<Talk>(`${talkOf(gigId, talkId)}/pass`, body, QUIET);
}
/** This person writes from now on; Pantopus doesn't. */
export async function takeOverTalk(gigId: string, talkId: string): Promise<Talk> {
  return post<Talk>(`${talkOf(gigId, talkId)}/take-over`, {}, QUIET);
}
/** The settled terms, sent as the helper's own bid. */
export async function sendSettledBid(send: TalkSend): Promise<{ bid: ScopedBid }> {
  return send.method === 'PUT' ? put(send.path, send.body, QUIET) : post(send.path, send.body, QUIET);
}

// ─── Instructions: a poster's task, or a helper's search ────────────────────

/**
 * Where a deal stands (18-badge-contract.md), from one place on the server: drawn as it is, never made up, never kept. null: there is no deal yet, or it has none. The two
 * sides can have different ones. `line`: only where money went back.
 */
export interface Badge { key: string; label: string; tone: string; line?: string | null }
/** What Pantopus is doing, from what is on record (19-short-sheet-contract.md, section 2). null: say nothing, never a zero. */
export interface Progress { headline: string; facts: { key: string; text: string }[]; as_of: string | null }
/**
 * What a card shows first (19-short-sheet-contract.md, section 5): the same on a result, a bid and an offer. null: nothing is drawn in its place, and nothing is made up. `why`:
 * only on the one that is recommended, whole.
 */
export interface ResultCard { price: string | null; price_note: string | null; difference: string | null; photo_url: string | null; thing: { kind: string | null; category: string | null } | null; when: string | null; complete_line: string | null; why: string | null }
export type Priority = 'best_value' | 'lowest_cost' | 'soonest';
/**
 * "negotiate": Pantopus also makes offers for discussion, inside these terms. "handle": it agrees to one thing by itself (17-founder-review.md, 1.3). That one is
 * only ever sent: what comes back in `terms` is the other two with `auto` beside them.
 */
export type Level = 'assist' | 'negotiate' | 'handle';
/** One of the levels a sheet offers. Exactly one is `chosen`; `also` is a second line under that one. */
/** Why something can't be chosen. `needs`: with `NOT_VERIFIED`, both rows, and at most one button. */
export interface Blocked { code: string; line: string; needs?: VerifyNeed[] }
export interface LevelChoice { id: string; title: string; line: string; also?: string | null; chosen?: boolean; offered: boolean; why: string | null; blocked?: Blocked | null; /** What has to be allowed on a page of its own after this sheet. */ then?: { kind: string; line: string } | null }
/** Where a value could come from that nobody typed (19-short-sheet-contract.md, section 1). It is no term until it is sent. */
export interface Suggested { value: unknown; from: 'said' | 'preference' | 'typical'; label: string; line: string | null }
/** What fills the short sheet. */
export interface SheetFill {
  /** By field. null: nothing is known, and the sheet has to ask. */
  suggested?: Record<string, Suggested | null>;
  /** In the closed row. null: this level has nothing to adjust. */
  adjust_line?: string | null;
  /** "What you get", three of them. */
  get?: string[];
}
/** What some more is worth to a poster, or something they can bring themself. */
export type Trade = { kind: 'include'; key: string; up_to_cents: number } | { kind: 'supply'; key: string };
export type QuestionKind = 'scope' | 'supplies' | 'time' | 'duration';
export interface PosterTerms {
  level?: Level;
  /** The first offer Pantopus makes, and the last one. */
  target_cents?: number | null;
  last_cents?: number | null;
  trades?: Trade[];
  questions?: QuestionKind[];
  limit_cents: number | null;
  /** null: everything the task asks for. */
  must: string[] | null;
  /** Everything the task asks for, also what is added to it later. */
  must_all?: boolean;
  /** At the same price, the part of the day that goes first. Left out, a remembered preference may stand in; null is none. */
  prefer_time?: 'morning' | 'afternoon' | 'evening' | null;
  learned?: Learned[];
  until: string | null;
  priority: Priority;
}
export interface Learned { field: string; memory_id: string; id?: string; [more: string]: unknown }
export interface WorkWindow { days: number[]; from: string; to: string }
export interface HelperTerms {
  level?: Level;
  target_cents_per_hour?: number | null;
  last_cents_per_hour?: number | null;
  /** What they do and bring: Pantopus never promises anything else. */
  covers?: string[];
  other_minutes?: number;
  start_talks?: boolean;
  per_day?: number;
  categories: string[];
  radius_miles: number;
  windows: WorkWindow[];
  min_net_cents_per_hour: number | null;
  trip_minutes: number;
  cents_per_mile: number;
  buffer_minutes: number;
  until: string | null;
  /** "Plan my weekend" (contract 10, section 9). `weekend_of`: its Saturday; null is the next one with hours left. */
  plan?: { weekend_of: string | null; target_cents: number | null; most_jobs: number } | null;
  /** Which fields came from a remembered preference. Goes back as it came, but for what the person changed. */
  learned?: Learned[];
  /** "Handle everything": Pantopus says yes to so many jobs by itself. null: the helper answers each one (contract 09, section 3). */
  auto?: { most_jobs: number } | null;
}
type Known<T> = T & { zone?: string; gig_id?: string };

/** `code` "ADULT_CONFIRM_NEEDED": ask "Are you 18 or older?" once, then preview again. */
export interface DealProblem { field: string | null; line: string; code?: string; blocked?: Blocked | null }
interface PreviewOf<T> extends SheetFill {
  /** null while something isn't right (`problems`). */
  card_id: string | null;
  expires_at: string | null;
  rule_id: string | null;
  revision: number;
  title: string;
  /** As the server understood them, with every default filled in. */
  terms: Known<T>;
  summary: { label: string; value: string }[];
  allowed: string[];
  never: string[];
  others_see: string;
  ends_line: string;
  problems: DealProblem[];
  /** The ways to be helped. One that isn't `offered` is shown only with its `why`. */
  levels?: LevelChoice[];
  /** For a poster: a labeled price to aim from. */
  typical?: { low_cents: number; high_cents: number; line: string } | null;
  /** For a helper: what they can say they do, by category. */
  covers_options?: { category: string; items: { key: string; label: string; kind: string }[] }[];
  /** With `deal_learning`: what came from a remembered preference, and one that is suggested. */
  uses?: Used[];
  suggestion?: Suggestion | null;
  /** It is something that repeats. */
  repeats?: boolean;
  /** For a helper: "Handle everything", where it is offered. */
  automatic?: { title: string; line: string; offered: boolean; why: string | null; most: number };
}
export type PosterPreview = PreviewOf<PosterTerms>;
export type HelperPreview = PreviewOf<HelperTerms>;
export type DealPreview = PosterPreview | HelperPreview;

interface Changing { id: string; revision: number }
const changing = (rule?: Changing | null) => (rule ? { rule_id: rule.id, revision: rule.revision } : {});

// ─── From "Ask Pantopus" to one filled card (19-short-sheet-contract.md, section 3) ───

/** A task the assistant drafted from what somebody said. It is posted by its own button in the composer. */
export interface AskedTask { title: string; description?: string; category: string; requirements: { key: string }[]; estimated_duration: number | null; schedule_type: string; scheduled_start: string | null; time_window_start: string | null; time_window_end: string | null }
/** On an action card of kind "deal_start": the whole permission beside its lines. */
export interface DealCard {
  role: 'buyer' | 'helper' | 'poster' | 'seller';
  lead: string;
  allowed: string[];
  never: string[];
  others_see: string;
  private_line?: string | null;
  ends_line: string;
  adjust?: { label: string; link: string | null } | null;
  /** Only for something that isn't posted yet: the way to the composer, and what fills it. */
  review?: { label: string; link: string };
  task?: AskedTask;
  terms?: Partial<PosterTerms>;
  said?: string[];
}
/** What stands behind a card, for its sheet. `410` once it was used or is over. */
export interface CardBehind { card_id: string; role: string; subject: { type: string; id: string } | null; terms: Record<string, unknown>; said: string[]; expires_at: string }
export async function behindCard(cardId: string): Promise<CardBehind> {
  return get<CardBehind>(`/api/ai/deals/cards/${encodeURIComponent(cardId)}`, undefined, QUIET);
}
/** The names of the terms a request in words filled in, never the words. */
const filledBy = (said?: string[]) => (said?.length ? { said } : {});
/** Reads the terms back. It gives no permission. */
export async function previewForTask(gigId: string, terms: Partial<PosterTerms>, rule?: Changing | null, said?: string[]): Promise<PosterPreview> {
  return post<PosterPreview>('/api/ai/deals/preview', { role: 'poster', subject: { type: 'gig', id: gigId }, terms, ...changing(rule), ...filledBy(said), ...deviceZone() }, QUIET);
}
/** A task as it is being written: enough to say what an instruction would mean. */
export interface DraftSubject {
  category: string;
  requirements: Requirement[] | null;
  estimated_duration: number | null;
  schedule_type: string;
  scheduled_start: string | null;
  time_window_start: string | null;
  time_window_end: string | null;
  deadline: string | null;
  engagement_mode: 'quotes';
  pay_type: 'offers';
  /** Only for the clock there and a typical price. */
  location: { latitude: number; longitude: number } | null;
}
/** The same reading before there is a task. It never has a `card_id`: nothing is stored, and nothing can be turned on. */
export async function previewDraft(task: DraftSubject, terms: Partial<PosterTerms>, said?: string[]): Promise<PosterPreview> {
  return post<PosterPreview>('/api/ai/deals/preview', { role: 'poster', subject: { type: 'draft', ...task }, terms, ...filledBy(said), ...deviceZone() }, QUIET);
}
/** `repeat`: "Repeat this" is on, with its clock and caps. */
export async function previewSearch(terms: Partial<HelperTerms>, rule?: Changing | null, repeat?: RepeatTerms | null, said?: string[]): Promise<HelperPreview> {
  return post<HelperPreview>('/api/ai/deals/preview', { role: 'helper', subject: null, terms, ...(repeat ? { repeat } : {}), ...changing(rule), ...filledBy(said), ...deviceZone() }, QUIET);
}
/** Instructions for each new task they post: no task yet, so no subject. */
export async function previewForTasks(terms: Partial<PosterTerms>, repeat: RepeatTerms, rule?: Changing | null): Promise<PosterPreview> {
  return post<PosterPreview>('/api/ai/deals/preview', { role: 'poster', terms, repeat, ...changing(rule), ...deviceZone() }, QUIET);
}
export interface DealRule { id: string; kind: string; role: string; revision: number; state: string; enabled: boolean; ends_at: string; /** A buyer’s search: whether others at home can see it now. */ home_shared?: boolean }
/** Turns on, or changes, exactly what the preview showed. The same card twice is one deal. */
export async function startDeal(cardId: string): Promise<DealRule> {
  return (await post<{ rule: DealRule }>('/api/ai/rules', { card_id: cardId }, QUIET)).rule;
}

export interface DealMatch {
  gig_id: string;
  title: string;
  when_line: string;
  price_line: string;
  pay_line: string | null;
  place_line: string;
  /** "yes", or "ask" (with why): it stands under "Ask first". */
  fit: string;
  why: string | null;
  link: string;
}
export interface DealControl { kind: string; label: string; style: string; id: string | null; link: string | null; on_row: boolean; confirm: { title: string; body: string; yes: string; no: string } | null }
/** A weekend as it stands (contract 10, section 9). Every sum and state is the server's. `state` of a row: "paid", "done", "booked", "waiting", "suggested" or "problem". */
export interface WeekendSchedule {
  title: string;
  money: { key: string; label: string; value: string }[];
  line: string;
  days: { day: string; rows: { state: string; gig_id: string; title: string; time_line: string; line: string; starts_at: string | null; ends_at: string | null; link: string }[]; gap_line: string | null }[];
  note: string;
  button: { label: string; link: string } | null;
  breakdown: { title: string; jobs: { gig_id: string; title: string; state: string; rows: { label: string; value: string; strong?: boolean }[] }[] };
}
/** A job Pantopus said yes to for a helper. `state`: "waiting", "asked" (the poster wants a change) or "booked". */
export interface DealYes { badge?: Badge | null; gig_id: string; bid_id: string; title: string; line: string; state: string; state_line: string; link: string }
/** On one that something repeating started (contract 10): which one, and the way to it. */
export interface StartedByRepeat { deal_id: string; title: string; line: string; link?: string | null }
export interface Deal {
  id: string;
  repeat?: StartedByRepeat | null;
  progress?: Progress | null;
  /** "handle" where it also agrees to one thing by itself. */
  chosen_level?: Level;
  role: 'helper' | 'poster';
  /** "on", "paused" or "over". */
  state: string;
  revision: number;
  level?: Level;
  /** The discussions it speaks in, newest first. */
  talks?: TalkItem[];
  /** For a poster who only compares: what Pantopus would have sent, and didn't. */
  would_offer?: { bid_id: string; name: string; kind: string; line: string; about: string[] | null; form: TalkForm | null }[];
  title: string;
  status_line: string;
  sentence: string;
  line: string;
  rows: { label: string; value: string }[];
  /** null once it is over. */
  promise: string | null;
  /** The page of something that repeats is another one: see `RepeatView`. */
  repeats?: boolean;
  /** "Plan my weekend": null while it is paused or over. */
  schedule?: WeekendSchedule | null;
  /** A helper's: what Pantopus said yes to, newest first, also once the search is paused or over. */
  yeses?: DealYes[];
  matches: DealMatch[];
  matches_line: string | null;
  /** Under the list, while the search runs. */
  matches_note?: string | null;
  none: { title: string; line: string; actions: string[]; code?: string | null } | null;
  terms: Known<HelperTerms> & Known<PosterTerms> & { role: string };
  summary: { label: string; value: string }[];
  controls: DealControl[];
  history: { at: string; day: string; line: string }[];
  /** A poster's: Compare bids. */
  link: string | null;
  /** A poster's: whether it may also book a helper by itself, and what that waits for. */
  permission?: HoldPermission | null;
  before_booking?: BeforeBooking | null;
  /** A helper's: it was told to say yes by itself, and can't for now. It goes on without that. */
  blocked?: Blocked | null;
}
/** `drawsPrivate`: the page shows private matches too (08-private-matches-contract.md, section 3). */
export async function getDeal(id: string, { drawsPrivate = false }: { drawsPrivate?: boolean } = {}): Promise<Deal> {
  return get<Deal>(`/api/ai/deals/${encodeURIComponent(id)}`, drawsPrivate ? { private: 1 } : undefined, QUIET);
}
export async function endDeal(id: string): Promise<void> {
  await post(`/api/ai/deals/${encodeURIComponent(id)}/end`, {}, QUIET);
}

/** What "Pause all" would stop, before it is asked. */
export interface PausePreview { title: string; cards: { tone: string; title: string; line: string; link: string | null; button?: string | null }[]; note: string; yes: string; no: string }
export async function getPausePreview(): Promise<PausePreview> {
  return get<PausePreview>('/api/ai/taken-care-of/pause-preview', deviceZone(), QUIET);
}

// ─── The recap (19-short-sheet-contract.md, section 4) ───

export interface Recap {
  title: string;
  note: string;
  facts: { key: string; text: string }[];
  happened: { at: string; kind: string; badge?: Badge | null; title: string; line: string | null; link: string }[];
}
/** What was completed in a week or a month, for this person alone. Worked out each time and kept nowhere. `of`: any day in it. null: nothing was. */
export async function getRecap(period: 'week' | 'month', of?: string | null): Promise<{ period: string; of: string; recap: Recap | null }> {
  return get('/api/ai/deals/recap', { period, ...(of ? { of } : {}), ...deviceZone() }, QUIET);
}
