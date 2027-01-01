// ============================================================
// PRIVATE MATCHES BESIDE PUBLIC LISTINGS (docs/product/deal-agent/08-private-matches-contract.md)
// Something for sale that only verified neighbors it fits can see: what its owner confirmed, one question for whoever wants to know, everything
// a person sells in one inbox, and who can see it (`deal_private`). Every sentence is the server's. Who offers a thing or who
// offered on it isn't in any answer before a pickup is booked, and how many wanted to know never is.
// ============================================================

import { apiRequest, get, post, put } from '../client';
import type { FactValue, HandoffWindow, Inbox, InboxOffer, ItemFacts, ItemQuestion, OfferControl, SellerPreview, SellerTerms } from './dealItems';
import type { Badge, MoneyRow, ResultCard } from './deals';

const QUIET = { suppressDevErrorOverlay: true };
const at = (id: string) => `/api/listings/private/${encodeURIComponent(id)}`;

export interface ItemRef { type: 'listing' | 'private'; id: string }

// ─── In a buyer's search ────────────────────────────────────────────────────

/** A private thing that fits, or would if its owner said more (`fit`: "ask"). */
export interface PrivateMatch {
  card?: ResultCard | null;
  ref: ItemRef;
  audience: 'private';
  audience_line: string;
  listing_id: null;
  title: string;
  photos: { id: string; url: string }[];
  fit: string;
  headline: string | null;
  total_cents: number | null;
  rows: MoneyRow[];
  condition: string | null;
  when_line: string | null;
  place_line: string;
  owner_line: string;
  has: { key: string; line: string }[];
  missing: { key: string; question: string }[];
  asked: boolean;
  why: string | null;
  terms: null;
  /** What the offer form on its own page starts with. */
  offer: PrivateOfferStart | null;
  link: string;
}
export interface PrivateOfferStart { amount_cents: number | null; window: { start_at: string; end_at: string } }
export interface PrivateProposal {
  card?: ResultCard | null;
  kind: string;
  badge?: Badge | null;
  photos?: { url: string }[];
  below_asking?: { cents: number; line: string } | null;
  ref: ItemRef;
  audience: 'private';
  audience_line: string;
  listing_id: null;
  title: string;
  name: string;
  needs_title: string;
  needs_line: string;
  rows: MoneyRow[];
  why_title: string;
  why: string;
  note: string;
  button: string;
  terms: null;
  offer: PrivateOfferStart | null;
  talk: null;
  link: string;
}

// ─── What its owner confirmed, and what isn't said ──────────────────────────

export interface PrivateBlock {
  ref: ItemRef;
  kind: string | null;
  kind_label: string | null;
  facts: { key: string; label: string; text: string; value: FactValue; confirmed_by: string; confirmed_at: string }[];
  facts_note: string | null;
  /** `asked` and `heard` are only this reader's own. */
  missing: { key: string; label: string; question: string; asked: string | null; heard: string | null }[];
  can_ask: boolean;
  /** For its owner: what a correction ends. null: nothing. */
  ends_line?: string | null;
}
export async function getPrivateItem(id: string): Promise<PrivateBlock> {
  return get<PrivateBlock>(`${at(id)}/item`, undefined, QUIET);
}
export async function savePrivateItem(id: string, body: ItemFacts): Promise<PrivateBlock> {
  return put<PrivateBlock>(`${at(id)}/item`, body, QUIET);
}
export async function askOwner(id: string, keys: string[]): Promise<{ answers: { key: string; state: string; line: string }[] }> {
  return post(`${at(id)}/ask`, { keys }, QUIET);
}
/** One question as its owner answers it. `count` is never there: they read "Someone wants to know". */
export interface PrivateQuestion extends Omit<ItemQuestion, 'listing_id' | 'count' | 'publish'> {
  ref: ItemRef;
  count: null;
  publish: { label: string; checked: boolean; sees: Record<string, string> | null; what_they_see: Record<string, string> | null; line: string | null; /** What adding it ends, by answer. */ ends?: Record<string, string | null> | null; button: string };
}
export async function getOwnerQuestions(id: string): Promise<{ ref: ItemRef; title: string; questions: PrivateQuestion[] }> {
  return get(`${at(id)}/ask`, undefined, QUIET);
}
export async function answerOwnerQuestion(id: string, key: string, body: { answer: FactValue; publish: boolean }): Promise<{ key: string; line: string }> {
  return post(`${at(id)}/ask/${encodeURIComponent(key)}/answer`, body, QUIET);
}
export async function skipOwnerQuestion(id: string, key: string): Promise<{ key: string; line: string }> {
  return post(`${at(id)}/ask/${encodeURIComponent(key)}/skip`, {}, QUIET);
}

// ─── Everything a person sells ──────────────────────────────────────────────

/** Where an answer goes. Sent exactly as it is: the two kinds go to different services. */
export interface Send { method: string; path: string; body?: Record<string, unknown> | null }
export interface SellingControl extends OfferControl { send: Send }
export interface SellingOffer extends Omit<InboxOffer, 'controls'> { audience: string; /** "Someone with a verified home · about 2 mi", or a name. */ who_line: string | null; expires_at: string | null; controls: SellingControl[] }
export interface SellingItem {
  ref: ItemRef;
  audience: string;
  audience_line: string;
  title: string;
  photo: string | null;
  asking_line: string | null;
  status_line: string;
  /** "offers" (an answer waits), "promised" or "open". */
  state: string;
  count: number;
  count_line: string | null;
  offers: SellingOffer[];
  recommendation: Inbox['recommendation'];
  no_pick: string | null;
  deal: Inbox['deal'];
  link: string;
}
/** Theirs alone, in the server's order. */
export interface Selling { as_of: string; count: number; count_line: string | null; items: SellingItem[]; empty: { title: string; line: string } | null }
export async function getSelling(): Promise<Selling> {
  return get<Selling>('/api/listings/selling', undefined, QUIET);
}
export async function getPrivateInbox(id: string): Promise<Omit<Inbox, 'listing_id' | 'offers'> & { ref: ItemRef; audience_line: string; status_line: string; offers: SellingOffer[]; link: string }> {
  return get(`${at(id)}/inbox`, undefined, QUIET);
}
const SENDS = new Set(['POST', 'PUT', 'DELETE']);
/** Only an address of our own, as the server gave it. */
export async function sendAnswer<T = unknown>({ method, path, body }: Send): Promise<T> {
  if (!SENDS.has(method) || !/^\/api\/[\w/-]+$/.test(path)) throw new Error('This can’t be sent from here.');
  return apiRequest<T>(method as 'POST', path, body ?? {}, QUIET);
}

// ─── Who can see it ─────────────────────────────────────────────────────────

export type Audience = 'public' | 'private';
/** Under "Private match" when it was chosen and can't be had: it stays chosen. `kind`: "category", "home", "payouts" or "public". */
export interface AudienceBlocked { title: string; line: string; note: string; buttons: { kind: string; label: string }[] }
export interface AudienceChoice { blocked?: AudienceBlocked | null; value: Audience; label: string; line: string; offered: boolean; why: string | null; /** What to do about it: "home", "payouts", "age", "category" or "free". */ needs: string | null }
export async function getAudiences(category: string | null, free: boolean): Promise<{ title: string; suggested: Audience; note: string; audiences: AudienceChoice[] }> {
  return get('/api/listings/audiences', { ...(category ? { category } : {}), free: free ? 1 : 0 }, QUIET);
}
export interface PrivateForm {
  title: string;
  description: string;
  category: string;
  condition?: string | null;
  free: boolean;
  price_cents: number | null;
  min_net_cents?: number | null;
  photo_file_ids: string[];
  item?: ItemFacts | null;
  pickup_windows: HandoffWindow[];
  allow_runner?: boolean;
  access_kind?: 'porch_pickup' | 'person_present' | null;
  /** The public listing it takes the place of, as it was reviewed. */
  replaces?: { listing_id: string; review_key: string } | null;
}
/** What a seller receives of an amount, by the server alone. */
export interface SellerSum { amount_cents: number; fee_cents: number; you_receive_cents: number; line: string }
export interface PrivateReview {
  audience_line: string;
  title: string;
  problems: { field: string | null; line: string; needs: string | null }[];
  rows: { label: string; value: string }[];
  /** What is left of each amount after the card fee, by the server. */
  sums?: { ask: SellerSum | null; floor: SellerSum | null; least: { amount_cents: number; line: string } | null };
  facts: { key: string; label: string; text: string }[];
  others_see: string;
  runner_note: string | null;
  ends: string[];
  button: string;
  /** What the button does, in order. Empty while something isn't right. */
  steps: Send[];
}
/** Reads it back. Nothing is stored and nobody is told. */
export async function previewPrivate(form: PrivateForm): Promise<PrivateReview> {
  return post<PrivateReview>('/api/listings/private/preview', form, QUIET);
}
export interface AudienceReview {
  from: ItemRef;
  to: Audience;
  title: string;
  problems: { field: string | null; line: string; needs: string | null }[];
  ends: string[];
  changes: string[];
  stays: string[];
  /** The other kind's form, filled in. `suggested`: what was confirmed privately, to be tapped again. */
  form: {
    title: string; description: string; category: string | null; condition: string | null; photos: { url: string }[]; item: { kind: string; facts: Record<string, FactValue> } | null;
    free?: boolean; price_cents?: number | null; pickup_windows?: HandoffWindow[];
    isFree?: boolean; price?: number | null; suggested?: Record<string, FactValue>; handoff?: { pickup: { windows: HandoffWindow[] } | null; delivery: null; loading: null };
  };
  photos_note: string;
  button: string;
  review_key: string;
}
/** What a change would end. Looking changes nothing. */
export async function reviewAudience(from: ItemRef, to: Audience): Promise<AudienceReview> {
  return post<AudienceReview>('/api/listings/audience/review', { from, to }, QUIET);
}

// ─── "Sell with Pantopus" on a private match ────────────────────────────────

export async function previewSellPrivate(id: string, terms: SellerTerms, rule?: { id: string; revision: number } | null): Promise<SellerPreview> {
  return post<SellerPreview>('/api/ai/deals/preview', { role: 'seller', subject: { type: 'private', id }, terms, ...(rule ? { rule_id: rule.id, revision: rule.revision } : {}) }, QUIET);
}
