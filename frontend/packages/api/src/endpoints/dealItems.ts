// ============================================================
// BUYING AND SELLING ITEMS WITH THE DEAL AGENT (docs/product/deal-agent/07-items-contract.md)
// Facts a seller confirms, how an item changes hands, offers with a day and an hour, one question for everyone, a seller's
// ranked offers (`deal_items`); "Find it for me" and "Sell with Pantopus" (`deal_agent`); offers for discussion
// (`deal_negotiation`); one automatic yes (`deal_auto_accept`). Every sentence is the server's. A least price, a limit, the
// order of offers and why one is good are only ever in the answer to their owner: they never go into a log or an address.
// ============================================================

import type { RepeatTerms, Suggestion, Used } from './dealLearning';
import type { Badge, Learned, Level, LevelChoice, Progress, ResultCard, SheetFill, StartedByRepeat } from './deals';
import { get, post, put } from '../client';
import type { ListingOffer } from './listings';
import type { HoldPermission, HoursLink } from './dealHolds';
import type { HouseholdShare, HouseholdSheet } from './homeSearches';
import type { ItemRef, PrivateMatch, PrivateProposal } from './privateItems';
import type { DealControl, DealProblem, MoneyRow, TalkControl, TalkMoney, TalkPerson } from './deals';

const QUIET = { suppressDevErrorOverlay: true };
const at = (listingId: string) => `/api/listings/${encodeURIComponent(listingId)}`;
function deviceZone(): { device_time_zone?: string } {
  try {
    return { device_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  } catch {
    return {};
  }
}

// ─── Facts, pickup and delivery ─────────────────────────────────────────────

export interface Size { w: number; d: number; h: number }
/** "yes" or "no", a whole number, or a size in inches. */
export type FactValue = string | number | Size;
export interface FactRow {
  key: string;
  /** "yes_no", "count" or "size". */
  type: string;
  label: string;
  question: string;
  choices?: { value: string; label: string }[];
  /** By answer: "Anyone who can see this listing will see that the legs come off." */
  will_see?: Record<string, string>;
  min?: number;
  max?: number;
  unit?: string;
  /** From the words or photos. Never a fact, and never shown as chosen. */
  suggested: FactValue | null;
}
/** What a seller of this category can confirm. `kinds` can be empty: the part is left out. */
export interface FactList {
  category: string;
  kinds: { kind: string; label: string }[];
  kind: string | null;
  /** The kind comes from the words, not from a choice. */
  kind_suggested: boolean;
  facts: FactRow[];
  needs_loading: boolean;
  note: string | null;
}
export interface HandoffWindow { days: number[]; from: string; to: string }
export interface Handoff {
  pickup: { windows: HandoffWindow[] } | null;
  delivery: { miles: number; price_cents: number; windows: HandoffWindow[] } | null;
  loading: 'buyer' | 'seller' | null;
}
/** What a seller confirms. null takes one back, a key that isn't there stays as it was. */
export interface ItemFacts { kind?: string; facts?: Record<string, FactValue | null> }

export async function getFactList(category: string, { kind, text }: { kind?: string | null; text?: string } = {}): Promise<FactList> {
  return get<FactList>('/api/listings/item-facts', { category, ...(kind ? { kind } : {}), ...(text?.trim() ? { text: text.trim().slice(0, 1500) } : {}) }, QUIET);
}

export interface ItemBlock {
  facts_version: number;
  kind: string | null;
  kind_label: string | null;
  facts: { key: string; label: string; text: string; value: FactValue; confirmed_by: string; confirmed_at: string }[];
  facts_note: string | null;
  /** What nobody has said. `asked` and `heard` are only this reader's own. */
  missing: { key: string; label: string; question: string; asked: string | null; heard: string | null }[];
  can_ask: boolean;
  can_offer: boolean;
  /** null: the seller hasn't said. */
  handoff: {
    pickup: { line: string; windows: HandoffWindow[] } | null;
    delivery: { line: string; when: string; miles: number; price_cents: number; windows: HandoffWindow[]; reaches_you: boolean | null; reach_line: string | null } | null;
    loading: Handoff['loading'];
    loading_line: string | null;
    zone: string;
  } | null;
}
export async function getItem(listingId: string): Promise<ItemBlock> {
  return get<ItemBlock>(`${at(listingId)}/item`, undefined, QUIET);
}
/** `facts_version`: as it was read. Another one now is refused with 409 LISTING_CHANGED. */
export async function saveItem(listingId: string, body: ItemFacts & { handoff?: Handoff | null; facts_version?: number }): Promise<ItemBlock> {
  return put<ItemBlock>(`${at(listingId)}/item`, body, QUIET);
}

// ─── An offer ───────────────────────────────────────────────────────────────

/** Everything an offer can say. The server refuses any other field. */
export interface ItemTerms {
  facts_version: number;
  /** The item alone: the server adds the seller's price for delivery. */
  item_cents: number;
  handoff: 'pickup' | 'delivery';
  starts_at: string | null;
  ends_at: string | null;
  /** Only for a pickup. */
  loading: 'buyer' | 'seller' | null;
  expires_at?: string | null;
}
export interface ItemHours { starts_at: string; ends_at: string; label: string }
export interface ItemChoices {
  /** One that isn't `enabled` is shown with its `why`. `hours`: the seller's next ones. */
  ways: { handoff: 'pickup' | 'delivery'; label: string; price_cents: number; hours: ItemHours[]; enabled: boolean; why: string | null }[];
  loading: { choices: { value: 'buyer' | 'seller' | null; label: string }[]; suggested: 'buyer' | 'seller' | null } | null;
  time_zone: string;
}
export interface OfferForm extends ItemChoices {
  listing_id: string;
  title: string;
  facts_version: number;
  free: boolean;
  asking_cents: number | null;
  asking_line: string;
  expires: { most_hours: number; line: string };
  terms: ItemTerms;
}
export async function getOfferForm(listingId: string): Promise<OfferForm> {
  return get<OfferForm>(`${at(listingId)}/offer-form`, undefined, QUIET);
}
export interface OfferWarning { kind: string; title?: string; line: string }
export interface OfferReview { title: string; total_cents: number; rows: MoneyRow[]; warnings: OfferWarning[]; note: string; button: string; expires_at: string }
/** 05A, before it is sent. Nothing is stored and nobody is told. */
export async function previewItemOffer(listingId: string, terms: ItemTerms): Promise<OfferReview> {
  return post<OfferReview>(`${at(listingId)}/offer-preview`, { terms }, QUIET);
}
export async function sendItemOffer(listingId: string, body: { terms: ItemTerms; message?: string }): Promise<{ offer: SeenOffer }> {
  return post<{ offer: SeenOffer }>(`${at(listingId)}/offers`, body, QUIET);
}

/** What changed about the item: "The legs stay on", "Now: Pickup · Sat · 10–11 AM". */
export interface ItemChange { key: string; line: string }
export interface OfferControl { kind: string; label: string; style: string; enabled: boolean; why: string | null }
/** One offer as one of its two people reads it. What a seller is left with, and why, only ever reaches the seller. */
export interface OfferView {
  title: string;
  total_cents: number;
  /** null: it only names a price. */
  terms: { total_cents: number; item_cents: number; delivery_cents: number; handoff: string | null; window: { start: string; end: string; zone: string } | null; loading: string | null } | null;
  facts_version: number | null;
  /** Which offer this is: goes back with a yes, so that it counts for this one alone. null: it isn't open, or it is private. */
  terms_key?: string | null;
  rows: MoneyRow[];
  outdated: { line: string; changes: ItemChange[]; facts_version: number } | null;
  controls: OfferControl[];
  lead?: string | null;
  line?: string;
  /** `counter`: the same for what the seller asked for instead. */
  money?: { rows: MoneyRow[]; net_cents: number; counter?: Sum | null } | null;
  why?: string | null;
  note?: string | null;
  /** Once it is accepted. null: it isn't paid in Pantopus. */
  payment?: { state: string; confirmed: boolean; line: string } | null;
}
interface Asks { label: string; title?: string; body?: string; yes?: string; no?: string }
/** How an item with a held card is handed over, and for two days what became of it (contract 09, section 5.1). Every sentence is the server's; a part that is null isn't drawn. */
/** Why somebody cancels when that is nobody's business: only Pantopus reads these. `key` null: no reason is sent. */
export interface PrivateReasons { line: string; choices: { key: string | null; label: string; safety: { line: string; block: string; report: string } | null }[] }
export interface HandoverTime {
  /** While this person can suggest one: the seller's own hours, and any other from `from` to `until`. */
  suggest: { label: string; title: string; line: string; from: string; until: string; choices: { starts_at: string; ends_at: string; label: string }[]; send: string } | null;
  /** The one suggestion that waits. There is never a second one. */
  open: { id: string; mine: boolean; title: string; when: string; line: string; starts_at: string; ends_at: string; expires_at: string; yes: string | null; no: string | null; take_back: string | null } | null;
  /** Why nothing can be suggested any more. */
  note: string | null;
}
export interface HandoverNow {
  /** "held", "asked", "problem", "checking", "hold_ended", "paid" or "canceled". */
  state: string;
  title: string;
  line: string;
  /** The seller's, in bold, all the time. */
  warning?: string | null;
  /** While the bank hasn't answered: what happens by itself, and the way out over its button. */
  note?: string | null;
  way_out?: string | null;
  /** The seller's, while a card is held. */
  you_receive_cents?: number;
  /** Another time both agree on (section 11.1). null: draw nothing. */
  time?: HandoverTime | null;
  /** `asks_seller`: the seller is asked first whether they still have it, and `line` says what follows each answer. A `private` reason is told to nobody but Pantopus. */
  cancel?: { label: string; free_until: string; asks_seller?: boolean; line: string; reasons: { key: string; label: string }[] | null; private_reasons?: PrivateReasons | null; late_line: string | null } | null;
  /** The buyer's has `fetch`, `show_from` and `warning`; the seller's `tries_left`. */
  code?: { label: string; enabled: boolean; why: string | null; fetch?: boolean; show_from?: string; warning?: string; tries_left?: number } | null;
  problem?: { label: string; enabled?: boolean; why?: string | null; title: string; /** In bold over the choices. */ warning?: string | null; choices: { key: string; label: string }[]; has_it: { question: string; yes: string; no: string; /** What follows each answer. */ yes_line?: string; no_line?: string }; line: string } | null;
  dont_have?: Asks | null;
  still_have?: Asks | null;
  handed_over?: (Asks & { done: boolean; enabled: boolean; why: string | null }) | null;
}
/** An item that is kept for a buyer: until when, and what happens then. After it ended only `now` is left. */
export interface ItemReservation {
  state?: string;
  until?: string;
  title?: string;
  lead?: string;
  line?: string;
  what_happens?: { title: string; line: string } | null;
  cancel?: { label: string } | null;
  /** For the buyer while no card is held: the one step that is missing, and a quiet row for any other way. */
  pay?: { title: string; line: string; button: string; note: string; other: { label: string; line: string } } | null;
  /** The buyer's, while nothing is held: when Pantopus holds the card by itself, or why it doesn't; without an agreed hour, a caution about that. */
  before_hold?: string | null;
  /** Under it, while Pantopus waits for their hours. */
  change_hours?: HoursLink | null;
  others_see?: { title: string; line: string };
  now?: HandoverNow | null;
}
export interface SeenOffer extends ListingOffer {
  badge?: Badge | null;
  view?: OfferView;
  /** With `deal_reserve`; absent without it. */
  reservation?: ItemReservation | null;
  /** An accepted one holds the item until then. */
  accepted_until?: string | null;
  facts_version?: number | null;
  /** The buyer's own, of a hold that Pantopus placed, also once it is over: "See permission and receipt". null for a card held by hand. */
  receipt?: { label: string; month?: { line: string; text: string } | null } | null;
}
/** Today's list of offers, each with its `view` while the switch is on. A buyer gets only their own. */
export async function getSeenOffers(listingId: string): Promise<{ offers: SeenOffer[] }> {
  return get<{ offers: SeenOffer[] }>(`${at(listingId)}/offers`, undefined, QUIET);
}
/** After a correction: keeps the offer as it is, or leaves one that was accepted. A waiting one is taken back with `withdrawOffer`. */
export async function reviewItemOffer(listingId: string, offerId: string, body: { facts_version: number; keep: boolean }): Promise<{ offer: SeenOffer }> {
  return post<{ offer: SeenOffer }>(`${at(listingId)}/offers/${encodeURIComponent(offerId)}/review`, body, QUIET);
}

const offerAt = (listingId: string, offerId: string, what: string) => `${at(listingId)}/offers/${encodeURIComponent(offerId)}/${what}`;
/** What became of a step: the other one is asked first, or somebody at Pantopus looks. The page as it is read next says it whole. */
export interface HandoverAnswer { offer: SeenOffer; asked?: boolean; problem?: boolean }
/** Cancels an item that is kept, for either side. `409 REASON_NEEDED` once a card has been held for half an hour. */
export async function letGo(listingId: string, offerId: string, reason: string | null = null): Promise<HandoverAnswer> {
  return post<HandoverAnswer>(offerAt(listingId, offerId, 'let-go'), reason ? { reason } : {}, QUIET);
}
/** The buyer: something is wrong. `hasIt`: whether they took it. */
export async function reportItemProblem(listingId: string, offerId: string, what: string, hasIt: boolean): Promise<HandoverAnswer> {
  return post<HandoverAnswer>(offerAt(listingId, offerId, 'problem'), { what, has_it: hasIt }, QUIET);
}
/** Another time for the handover. The same request sent again after a lost answer answers the same. */
export async function suggestHandoverTime(listingId: string, offerId: string, starts_at: string, ends_at: string): Promise<HandoverAnswer> {
  return post<HandoverAnswer>(offerAt(listingId, offerId, 'time'), { what: 'suggest', starts_at, ends_at }, QUIET);
}
export async function answerHandoverTime(listingId: string, offerId: string, what: 'yes' | 'no' | 'take_back', id: string): Promise<HandoverAnswer> {
  return post<HandoverAnswer>(offerAt(listingId, offerId, 'time'), { what, id }, QUIET);
}
/** The buyer goes home without it while nobody knows whether they paid. */
export async function dontHaveItem(listingId: string, offerId: string): Promise<HandoverAnswer> {
  return post<HandoverAnswer>(offerAt(listingId, offerId, 'dont-have'), {}, QUIET);
}
/** The seller still has it. */
export async function stillHaveItem(listingId: string, offerId: string): Promise<HandoverAnswer> {
  return post<HandoverAnswer>(offerAt(listingId, offerId, 'still-have'), {}, QUIET);
}
/** The seller: they have it and haven't confirmed. Nothing is charged by it. */
export async function handedOver(listingId: string, offerId: string): Promise<HandoverAnswer> {
  return post<HandoverAnswer>(offerAt(listingId, offerId, 'handed-over'), {}, QUIET);
}
/** The buyer's code for a door without a connection. Kept in memory alone, and shown only from `show_from`. */
export interface HandoverCode { code: string; show_from: string; total_cents: number; warning: string }
export async function getHandoverCode(listingId: string, offerId: string, confirm: { total_cents: number; terms_key: string }): Promise<HandoverCode> {
  return post<HandoverCode>(offerAt(listingId, offerId, 'code'), confirm, QUIET);
}
/** The seller types it: it is the buyer's yes, and charges their card. */
export async function confirmHandoverCode(listingId: string, offerId: string, code: string): Promise<{ offer: SeenOffer; payment: { state: string; amount_cents: number } }> {
  return post(offerAt(listingId, offerId, 'code/confirm'), { code }, QUIET);
}

/** A buyer as a listing names people. */
export interface Buyer { id?: string; userId?: string; displayName?: string; handle?: string | null; avatarUrl?: string | null }
export interface Evidence { basis: string; count: number; days: number | null; median_cents: number | null; low_cents: number | null; high_cents: number | null; line: string }
export interface InboxOffer extends OfferView {
  id: string;
  card?: ResultCard | null;
  badge?: Badge | null;
  status: string;
  buyer: Buyer | null;
  message: string | null;
  counter_cents: number | null;
  updated_at: string;
  talk: ItemTalkItem | null;
  note_line: string | null;
  /** The seller's first offer for discussion about it, with what its sheet starts from. null: it can't be discussed. */
  propose?: { label: string; form: ItemTalkForm } | null;
  /** Who said yes, once it is accepted: by themselves, or Pantopus as they set it up. */
  accepted_by?: 'you' | 'pantopus' | null;
  /** An accepted one holds the item: "It’s held for them until Friday, January 1 at 11 AM." */
  accepted_until?: string | null;
  held_line?: string | null;
}
/** One listing's offers, in its seller's own order. Theirs alone, and never sorted here. */
export interface Inbox {
  as_of: string;
  listing_id: string;
  title: string;
  status: string;
  count_line: string | null;
  asking_line: string | null;
  offers: InboxOffer[];
  /** Discussions with people who have no offer. */
  talks: ItemTalkItem[];
  recommendation: { offer_id: string; title: string; line: string | null } | null;
  no_pick: string | null;
  deal: { id: string; state: string; revision: number } | null;
  evidence: Evidence | null;
  empty: { title: string; line: string } | null;
}
export async function getInbox(listingId: string): Promise<Inbox> {
  return get<Inbox>(`${at(listingId)}/inbox`, undefined, QUIET);
}

// ─── Questions, asked once ──────────────────────────────────────────────────

/** `state`: "known", "asked", "answered" or "unsure". */
export interface Asked { key: string; state: string; line: string }
export async function askSeller(listingId: string, keys: string[]): Promise<{ answers: Asked[] }> {
  return post<{ answers: Asked[] }>(`${at(listingId)}/ask`, { keys }, QUIET);
}
/** One question as its seller answers it. How many want to know, never who. */
export interface ItemQuestion extends Omit<FactRow, 'suggested' | 'will_see'> {
  listing_id: string;
  title: string;
  count: number;
  count_line: string;
  note: string;
  unsure: { label: string; line: string };
  publish: { label: string; checked: boolean; sees: Record<string, string> | null; what_they_see: Record<string, string> | null; line: string | null; button: string };
  once: { label: string; line: string };
  skip: { label: string; line: string };
}
export async function getQuestions(listingId: string): Promise<{ listing_id: string; title: string; /** To send back with an answer. */ facts_version?: number; questions: ItemQuestion[] }> {
  return get(`${at(listingId)}/ask`, undefined, QUIET);
}
export interface QuestionDone { listing_id: string; key: string; told: number; line: string }
export async function answerItemQuestion(listingId: string, key: string, body: { answer: FactValue; publish: boolean; facts_version?: number }): Promise<QuestionDone> {
  return post<QuestionDone>(`${at(listingId)}/ask/${encodeURIComponent(key)}/answer`, body, QUIET);
}
export async function skipItemQuestion(listingId: string, key: string): Promise<QuestionDone> {
  return post<QuestionDone>(`${at(listingId)}/ask/${encodeURIComponent(key)}/skip`, {}, QUIET);
}

// ─── Discussing an item ─────────────────────────────────────────────────────

export interface ItemTalkForm extends ItemChoices { terms: Omit<ItemTerms, 'expires_at'> }
export interface ItemTalkOffer { total_cents: number; price_line: string; time_line: string | null; rows: MoneyRow[]; changes: string[] }
export interface ItemTalkStep { revision: number; kind: string; mine: boolean; by: string; automatic: boolean; at: string; when_line: string; title: string; offer: ItemTalkOffer | null }
/** Settled terms as the buyer's offer. `review` is shown first, `body` is sent exactly as it is. */
export interface ItemTalkSend { method: string; path: string; body: Record<string, unknown>; review: { title: string; rows: MoneyRow[]; note: string } }
export interface ItemTalk {
  badge?: Badge | null;
  id: string;
  listing_id: string;
  title: string;
  you: 'buyer' | 'seller';
  with: TalkPerson;
  state: string;
  revision: number;
  status: { label: string; line: string };
  waiting_on: 'you' | 'them' | null;
  answer_by: string | null;
  steps: ItemTalkStep[];
  on_table: number;
  turns: { yours_left: number; line: string | null };
  note: string | null;
  money: (Omit<TalkMoney, 'warnings'> & { warnings: OfferWarning[] }) | null;
  form: ItemTalkForm | null;
  send: ItemTalkSend | null;
  agent: { deal_id: string; on: boolean; line: string | null; why: { revision: number | null; at: string; line: string }[] } | null;
  controls: (TalkControl & { offer_id?: string; /** Which offer it is, to send back with the yes. */ terms_key?: string | null })[];
  link: string;
  time_zone: string;
}
export interface ItemTalkItem { badge?: Badge | null; id: string; listing_id: string; title: string; with: TalkPerson; state: string; revision: number; waiting_on: string | null; line: string; status_line: string; link: string }
export interface ItemTalkList { listing_id: string; you: string; talks: ItemTalkItem[]; start: { label: string; line: string; form: ItemTalkForm } | null }
export interface ItemTalkPreview { title: string; offer: ItemTalkOffer; money: ItemTalk['money']; note: string; turns_line: string; button: string }

const talksOf = (listingId: string) => `${at(listingId)}/talks`;
const talkOf = (listingId: string, talkId: string) => `${talksOf(listingId)}/${encodeURIComponent(talkId)}`;
export async function getItemTalks(listingId: string): Promise<ItemTalkList> {
  return get<ItemTalkList>(talksOf(listingId), undefined, QUIET);
}
export async function getItemTalk(listingId: string, talkId: string): Promise<ItemTalk> {
  return get<ItemTalk>(talkOf(listingId, talkId), undefined, QUIET);
}
export async function previewItemTalk(listingId: string, about: { talk_id?: string; offer_id?: string }, terms: ItemTalkForm['terms']): Promise<ItemTalkPreview> {
  return post<ItemTalkPreview>(`${talksOf(listingId)}/preview`, { ...about, terms }, QUIET);
}
/** A buyer's first offer for discussion, or a seller's answer to a waiting offer (`offer_id`). */
export async function beginItemTalk(listingId: string, body: { request_id: string; offer_id?: string; terms: ItemTalkForm['terms'] }): Promise<ItemTalk> {
  return post<ItemTalk>(talksOf(listingId), body, QUIET);
}
export async function sendItemTalkOffer(listingId: string, talkId: string, body: { request_id: string; revision: number; terms: ItemTalkForm['terms'] }): Promise<ItemTalk> {
  return post<ItemTalk>(`${talkOf(listingId, talkId)}/offer`, body, QUIET);
}
/** Books nothing. */
export async function agreeToItemTerms(listingId: string, talkId: string, body: { request_id: string; revision: number }): Promise<ItemTalk> {
  return post<ItemTalk>(`${talkOf(listingId, talkId)}/agree`, body, QUIET);
}
export async function passOnItemTalk(listingId: string, talkId: string, body: { request_id: string; revision: number }): Promise<ItemTalk> {
  return post<ItemTalk>(`${talkOf(listingId, talkId)}/pass`, body, QUIET);
}
export async function takeOverItemTalk(listingId: string, talkId: string): Promise<ItemTalk> {
  return post<ItemTalk>(`${talkOf(listingId, talkId)}/take-over`, {}, QUIET);
}
/** What was settled, sent as the buyer's own offer. */
export async function sendSettledOffer(send: ItemTalkSend): Promise<{ offer: SeenOffer }> {
  return post<{ offer: SeenOffer }>(send.path, send.body, QUIET);
}

// ─── "Find it for me" and "Sell with Pantopus" ──────────────────────────────

export type ItemLevel = Level;
/** What a buyer needs: an answer, at least a number, or at most a size. */
export interface Must { key: string; value?: string; min?: number; max?: Partial<Size> }
export interface BuyerTerms {
  /** At the same total, what goes first. Left out, a remembered preference may stand in; null is none. Only while `handoff` is "either". */
  prefer?: 'delivery' | 'pickup' | null;
  learned?: Learned[];
  level?: ItemLevel;
  saved_search_id?: string | null;
  /** A quiet heads-up of their own that is given to this search. */
  watch_id?: string | null;
  query?: string | null;
  category?: string | null;
  kind?: string | null;
  must?: Must[];
  condition?: string | null;
  handoff?: 'delivery' | 'pickup' | 'either';
  by?: string | null;
  radius_miles?: number | null;
  /** null: no limit. Left out: the saved search's own. */
  limit_cents?: number | null;
  priority?: 'best_value' | 'soonest' | 'lowest_cost';
  until?: string | null;
  ask?: boolean;
  target_cents?: number | null;
  last_cents?: number | null;
  /** "Worth to you", with "Best value": how much more it may cost and still come first. It never lifts the total. */
  worth_delivery_cents?: number | null;
  worth_today_cents?: number | null;
  same_day_cents?: number | null;
  can_load?: boolean;
  per_day?: number;
}
export interface SellerTerms {
  learned?: Learned[];
  level?: ItemLevel;
  min_net_cents?: number | null;
  by?: string | null;
  loading?: 'buyer' | 'seller' | null;
  strategy?: 'fast' | 'balanced' | 'top';
  until?: string | null;
  target_cents?: number | null;
  last_cents?: number | null;
  /** One automatic yes, from this price for the item. */
  auto?: { from_cents: number } | null;
}
/** "You receive $344.25 after the card fee": for this seller and this sale (07-items-contract.md, "Changes"). */
export interface Sum { amount_cents: number; fee_cents: number; you_receive_cents: number; line: string }
/** While somebody types a price: what each leaves them, in the order they were asked for. */
export async function whatYouReceive(cents: number[], least?: number | null): Promise<{ sums: (Sum | null)[]; least: { amount_cents: number; line: string } | null }> {
  // In the body: a least price is private, and an address can be kept in a log.
  return post('/api/listings/you-receive', { cents, ...(least ? { least } : {}) }, QUIET);
}
interface ItemPreview<T> extends SheetFill {
  /** With `deal_learning`: what came from a remembered preference, and one that is suggested. */
  uses?: Used[];
  suggestion?: Suggestion | null;
  repeats?: boolean;
  /** null while something isn't right, and always for a listing that isn't posted. */
  card_id: string | null;
  expires_at: string | null;
  rule_id: string | null;
  revision: number | null;
  draft?: boolean;
  title: string;
  terms: T & { zone?: string; listing_id?: string };
  summary: { label: string; value: string }[];
  allowed: string[];
  never: string[];
  others_see: string;
  ends_line: string;
  problems: DealProblem[];
  levels: LevelChoice[];
}
export type BuyerPreview = ItemPreview<BuyerTerms> & {
  /** Whose search it is. Left out: nothing is shown about the home (11-household-search-contract.md, section 3). */
  household?: HouseholdSheet;
  /** Said only where private matches are on. */
  private_line?: string;
  linked_line?: string;
};
export type SellerPreview = ItemPreview<SellerTerms> & {
  strategies: { id: string; title: string; line: string }[];
  /** The least a buyer has to pay for the thing, so that the minimum is left. */
  gross_cents: number | null;
  /** What each price leaves this seller, and the least that leaves the minimum. Never worked out here. */
  sums?: { ask: Sum | null; target: Sum | null; last: Sum | null; from: Sum | null; least: { amount_cents: number; line: string } | null };
};
interface Changing { id: string; revision: number }
const changing = (rule?: Changing | null) => (rule ? { rule_id: rule.id, revision: rule.revision } : {});
/** Reads the terms back. It gives no permission. */
export async function previewFind(terms: BuyerTerms, rule?: Changing | null, /** "Our home's" or "Just mine", once it was chosen. Not chosen, it stays as it is. */ sharedAtHome?: boolean, /** "Repeat this" is on, with its clock and caps. */ repeat?: RepeatTerms | null, /** Filled in by a request in words. */ said?: string[]): Promise<BuyerPreview> {
  return post<BuyerPreview>('/api/ai/deals/preview', { role: 'buyer', subject: null, terms, ...(repeat ? { repeat } : {}), ...(said?.length ? { said } : {}), ...(sharedAtHome === undefined ? {} : { share_home: sharedAtHome }), ...changing(rule), ...deviceZone() }, QUIET);
}
export async function previewSell(listingId: string, terms: SellerTerms, rule?: Changing | null): Promise<SellerPreview> {
  return post<SellerPreview>('/api/ai/deals/preview', { role: 'seller', subject: { type: 'listing', id: listingId }, terms, ...changing(rule), ...deviceZone() }, QUIET);
}
/** A listing as its form has it. */
export interface ListingDraft { title: string; category: string; kind?: string | null; price: number | null; handoff?: Handoff | null; location?: { latitude: number; longitude: number } | null }
export async function previewSellDraft(listing: ListingDraft, terms: SellerTerms): Promise<SellerPreview> {
  return post<SellerPreview>('/api/ai/deals/preview', { role: 'seller', subject: { type: 'listing_draft', ...listing }, terms, ...deviceZone() }, QUIET);
}

/** Something that fits, or would if its listing said more (`fit`: "ask"). */
/** The thing's own picture, small where there is one. */
export interface Photo { url: string }
export interface ItemMatch {
  listing_id: string;
  card?: ResultCard | null;
  photos?: Photo[];
  /** The seller's own price for the thing alone. */
  asking?: { cents: number; text: string } | null;
  title: string;
  fit: string;
  headline: string | null;
  total_cents: number | null;
  rows: MoneyRow[];
  condition: string | null;
  when_line: string | null;
  place_line: string;
  has: { key: string; line: string }[];
  missing: { key: string; question: string }[];
  asked: boolean;
  why: string | null;
  /** What they typed that the listing doesn't say: "standing". It left nothing out. */
  words_missing?: string[];
  terms: ItemTerms | null;
  link: string;
}
export interface Proposal {
  badge?: Badge | null;
  card?: ResultCard | null;
  photos?: Photo[];
  /** "$45 below asking": only against this listing's own price, for the same way of handing over. Never against a limit. */
  below_asking?: { cents: number; line: string } | null;
  /** "match", "suggested" or "settled". */
  kind: string;
  listing_id: string;
  title: string;
  name: string;
  needs_title: string;
  needs_line: string;
  rows: MoneyRow[];
  why_title: string;
  why: string;
  note: string;
  button: string;
  terms: ItemTerms | null;
  talk: { id: string; revision: number } | null;
  link: string;
}
interface ItemDealBase {
  id: string;
  repeat?: StartedByRepeat | null;
  progress?: Progress | null;
  chosen_level?: ItemLevel;
  state: string;
  revision: number;
  level: ItemLevel;
  title: string;
  status_line: string;
  line: string;
  sentence: string;
  rows: { label: string; value: string }[];
  promise: string | null;
  summary: { label: string; value: string }[];
  controls: DealControl[];
  history: { at: string; day: string; line: string }[];
  talks: ItemTalkItem[];
  none: { title: string; line: string; actions?: string[] } | null;
  evidence: Evidence | null;
  link: string | null;
}
/** Public and private in one order (08-private-matches-contract.md, section 3). A public one has no `audience`, or "public". */
export type AnyMatch = (ItemMatch & { ref?: ItemRef; audience?: 'public'; audience_line?: null }) | PrivateMatch;
export type AnyProposal = (Proposal & { audience?: 'public' }) | PrivateProposal;
export interface BuyerDeal extends ItemDealBase {
  role: 'buyer';
  terms: BuyerTerms & { zone?: string };
  proposal: AnyProposal | null;
  matches: AnyMatch[];
  ask: AnyMatch[];
  /** Under the list, only where private matches are drawn. */
  private_line?: string | null;
  matches_line: string | null;
  matches_note: string | null;
  /** Whose search it is, for its owner. */
  household?: HouseholdShare;
  /** What it may reserve and hold by itself (09-commitment-contract.md, section 10). Not there at all without its switch, or when there is nothing to allow. */
  permission?: HoldPermission | null;
  offers: { id: string; /** null: something private. */ listing_id: string | null; ref?: ItemRef; audience_line?: string | null; note?: string | null; title: string; status: string; badge?: Badge | null; line: string; link: string }[];
}
export interface SellerDeal extends ItemDealBase {
  role: 'seller';
  terms: SellerTerms & { zone?: string; listing_id: string };
  /** null for something private: `ref` says which. */
  listing_id: string;
  ref?: ItemRef;
  count_line: string | null;
  recommendation: Inbox['recommendation'];
  no_pick: string | null;
  best: InboxOffer | null;
}
export type ItemDeal = BuyerDeal | SellerDeal;
/** The same address as a task's or a search's: `role` says which of them it is. */
export async function getItemDeal(id: string): Promise<ItemDeal> {
  return get<ItemDeal>(`/api/ai/deals/${encodeURIComponent(id)}`, undefined, QUIET);
}
