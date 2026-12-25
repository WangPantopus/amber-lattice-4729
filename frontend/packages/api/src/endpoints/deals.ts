// ============================================================
// THE DEAL AGENT, FIRST PILOT (docs/product/deal-agent/02-pilot-contract.md)
// What a job includes, a bid's answers, take-home pay, Compare bids (`gig_scope`); "Let Pantopus handle it" and "Find work
// for me" (`deal_agent`). Every sentence is the server's. A limit, a minimum and travel numbers are only ever in the
// answer to their owner: they never go into a log, an address or analytics.
// ============================================================

import { get, post } from '../client';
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
}
export interface JobExtra { key: string; label: string; unit: string | null; max_quantity: number }
export interface JobList { category: string; max: number; items: JobItem[]; extras: JobExtra[] }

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

/** The caller's own newest bid on a task. */
export async function getMyBid(gigId: string): Promise<{ bid: ScopedBid | null; price_suggested?: boolean }> {
  return get(`/api/gigs/${encodeURIComponent(gigId)}/my-bid`, undefined, QUIET);
}

// ─── Compare bids ───────────────────────────────────────────────────────────

export interface ComparedBid {
  id: string;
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
}
export interface Compare {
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
  deal?: { id: string; state: string; revision: number } | null;
  review_line: string | null;
  review_by: string | null;
  profiles_label: string | null;
  empty: { title: string; line: string } | null;
}
export async function compareBids(gigId: string): Promise<Compare> {
  return get<Compare>(`/api/gigs/${encodeURIComponent(gigId)}/compare`, undefined, QUIET);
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

// ─── Instructions: a poster's task, or a helper's search ────────────────────

export type Priority = 'best_value' | 'lowest_cost' | 'soonest';
export interface PosterTerms {
  level?: 'assist';
  limit_cents: number | null;
  /** null: everything the task asks for. */
  must: string[] | null;
  /** Everything the task asks for, also what is added to it later. */
  must_all?: boolean;
  until: string | null;
  priority: Priority;
}
export interface WorkWindow { days: number[]; from: string; to: string }
export interface HelperTerms {
  level?: 'assist';
  categories: string[];
  radius_miles: number;
  windows: WorkWindow[];
  min_net_cents_per_hour: number | null;
  trip_minutes: number;
  cents_per_mile: number;
  buffer_minutes: number;
  until: string | null;
}
type Known<T> = T & { zone?: string; gig_id?: string };

/** `code` "ADULT_CONFIRM_NEEDED": ask "Are you 18 or older?" once, then preview again. */
export interface DealProblem { field: string | null; line: string; code?: string }
interface PreviewOf<T> {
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
}
export type PosterPreview = PreviewOf<PosterTerms>;
export type HelperPreview = PreviewOf<HelperTerms>;
export type DealPreview = PosterPreview | HelperPreview;

interface Changing { id: string; revision: number }
const changing = (rule?: Changing | null) => (rule ? { rule_id: rule.id, revision: rule.revision } : {});

/** Reads the terms back. It gives no permission. */
export async function previewForTask(gigId: string, terms: Partial<PosterTerms>, rule?: Changing | null): Promise<PosterPreview> {
  return post<PosterPreview>('/api/ai/deals/preview', { role: 'poster', subject: { type: 'gig', id: gigId }, terms, ...changing(rule), ...deviceZone() }, QUIET);
}
export async function previewSearch(terms: Partial<HelperTerms>, rule?: Changing | null): Promise<HelperPreview> {
  return post<HelperPreview>('/api/ai/deals/preview', { role: 'helper', subject: null, terms, ...changing(rule), ...deviceZone() }, QUIET);
}
export interface DealRule { id: string; kind: string; role: string; revision: number; state: string; enabled: boolean; ends_at: string }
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
export interface Deal {
  id: string;
  role: 'helper' | 'poster';
  /** "on", "paused" or "over". */
  state: string;
  revision: number;
  title: string;
  status_line: string;
  sentence: string;
  line: string;
  rows: { label: string; value: string }[];
  /** null once it is over. */
  promise: string | null;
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
}
export async function getDeal(id: string): Promise<Deal> {
  return get<Deal>(`/api/ai/deals/${encodeURIComponent(id)}`, undefined, QUIET);
}
export async function endDeal(id: string): Promise<void> {
  await post(`/api/ai/deals/${encodeURIComponent(id)}/end`, {}, QUIET);
}

/** What "Pause all" would stop, before it is asked. */
export interface PausePreview { title: string; cards: { tone: string; title: string; line: string; link: string | null }[]; note: string; yes: string; no: string }
export async function getPausePreview(): Promise<PausePreview> {
  return get<PausePreview>('/api/ai/taken-care-of/pause-preview', deviceZone(), QUIET);
}
