// ============================================================
// ONE AUTOMATIC HOLD: "Reserve one match for me", and, apart from it, "Allow one automatic hold" on one card, for one search,
// once (docs/product/deal-agent/09-commitment-contract.md, section 10; the rules are in 13-spending-rules.md). Only for the people
// of its switch: everybody else gets a 404. Its hours, chosen before and changed later: 20-hold-hours-contract.md. The same addresses book a
// helper for one task (`for: "task"`; 21-hiring-hold-contract.md, section 12). Every sentence is the server's, and nothing here belongs in analytics or an address.
// ============================================================

import { del, get, post } from '../client';
import { STEP_UP_HEADER } from './authDevices';
import type { Badge } from './deals';
import type { VerifyNeed } from './identityCheck';

/** These pages show their own errors. */
const QUIET = { suppressDevErrorOverlay: true };
const at = (id: string) => `/api/ai/deals/${encodeURIComponent(id)}/hold-permission`;

/** On the page of a search, while there is something to say. */
export interface HoldPermission {
  /** `none`: nothing is allowed. `reserve`: it may agree on one, and asks before any hold. */
  state: 'none' | 'reserve' | 'hold';
  title: string;
  line: string;
  /** On its own page: the words they allowed. */
  text?: string;
  /** While a card may be held by itself: when. `change` null: not now, the bank is being asked. */
  hours?: { text: string; change: HoursLink | null } | null;
  take_back: { label: string; confirm: { title: string; body: string; yes: string; no: string } } | null;
}
/** By the clock at the buyer's home. When `to` isn't later than `from` it is the next morning; "00:00" is midnight at the end of the day. */
export interface HoldRange { from: string; to: string }
/** No hours at all on these days, only when they chose it: hours that are missing are never this. */
export interface AnyTime { any: true }
export type HoldDay = HoldRange | AnyTime;
export interface HoldHours { week: HoldDay; weekend: HoldDay }
/** "Change hours", on the search's page and on an offer that waits for them. */
export interface HoursLink { label: string; method?: string; path: string; /** The search it is for. */ deal_id?: string }
/** The hours as they stand, and the texts of their sheet. */
export interface HoursSheet {
  title: string; week: HoldDay & { text: string }; weekend: HoldDay & { text: string }; any_hour: Words; /** null when both are "Any time". */ waits: Words | null;
  /** Beside the row "Hours", before they agree; not there when they change them. */ about?: string | null; /** An older server's, in its place. */ line?: string;
  any?: Words; /** A task's: what a range that reaches into these hours means. */ night?: HoldRange & { line: string }; /** "Every hold, with all of its 30 minutes.", for the line under other hours. */ waits_first?: string; past_midnight?: string; step_minutes?: number; least_minutes?: number;
}
export interface HoldCard { id: string; label: string; can: boolean; /** Why it can't be chosen. */ why: string | null; /** Under the chosen one: from when it can reserve. */ line: string | null }
interface Words { title: string; line: string }
interface Limit { cents: number; most_cents: number; text: string }
/** The words around it that aren't the same for a thing and a task. An older server has none. */
export interface HoldLabels { per_purchase?: string; month?: string; hours?: string; change?: string; too_little?: string; proof?: string; confirm?: string; allowed?: string; taken_back?: string; changed?: string; /** The page's own name, and the heading over the exact words. */ page?: string; words?: string }
/** Both sheets, 07A and 07B. Nothing is chosen for them, each time it opens. */
export interface HoldSheet {
  deal_id: string;
  revision: number;
  /** "task": it books a helper. Not there, or "item": a thing. */
  for?: string;
  labels?: HoldLabels;
  /** This search or task can't have one: the line stands in the place of the buttons. `fix`: where that can be changed. */
  blocked: { code: string; line: string; fix?: 'instructions' | 'task' | 'verify' | null; /** With `NOT_VERIFIED`: their home and who they are. */ needs?: VerifyNeed[] } | null;
  /** What stands already. */
  given: HoldPermission | null;
  /** null for a task: its first yes was "Handle everything". */
  reserve: null | { title: string; rows: { label: string; value: string }[]; option: Words; note: Words; footer: string; next: string; ask: string };
  hold: {
    title: string; cards: HoldCard[]; /** No hold can be allowed now: `RESTING`, after two late cancellations. Reserving without one can. */ blocked?: { code: string; line: string; fix?: 'instructions' | 'task' | 'verify' | null; needs?: VerifyNeed[] } | null; no_card: string | null;
    per_purchase: Limit; month: Limit; used: { cents: number; text: string; /** Less of the month is left than one purchase may cost. */ line?: string | null };
    hours: HoursSheet;
    option: Words; notes: { /** `hours`: says what `about` says, for an app that doesn't show that. */ key?: string; title: string | null; line: string }[]; text_version: number; allow: string; ask: string;
  };
}
/** What they chose. `hold` null: "Ask me before any hold". */
export interface HoldChoice {
  revision: number;
  reserve: true;
  hold: { card_id: string; per_purchase_cents: number; month_cents: number; text_version: number; hours: HoldHours } | null;
}
/** The exact words, to be read before they prove who they are. `text_key` goes back with the yes. */
export interface HoldWords { text: string; text_key: string; text_version: number; button: string; /** What is left of the month they chose, when one purchase may not fit any more; or, for a change of hours, what "Any time" means. */ line?: string | null; /** The same about "Any time" before a first yes. */ hours_line?: string | null }
export interface HoldReceipt {
  for?: string; /** A task's. */ gig_id?: string; headings?: { price?: string; confirmed?: string; back?: string };
  offer_id: string; badge?: Badge | null; title: string; price: string; parts: string | null; free_until: string | null; card_until: string | null;
  /** None when nothing of it is held or was charged. */ month: { text: string; line: string } | null; allowed: { text: string; text_version: number; given: string; verified: string; card: string };
  confirmed: { key: string; label: string }[]; happened: { at: string; when: string; text: string }[];
}

export async function getHoldSheet(dealId: string): Promise<HoldSheet> { return get<HoldSheet>(at(dealId), undefined, QUIET); }
export async function readHoldWords(dealId: string, choice: HoldChoice): Promise<HoldWords> { return post<HoldWords>(`${at(dealId)}/preview`, choice, QUIET); }
/** `proof`: from signing in again for `allow_item_hold`, good once. A browser can't say more than that they did. */
export async function allowHold(dealId: string, choice: HoldChoice, textKey: string, proof: string): Promise<{ permission: HoldPermission | null }> {
  return post(at(dealId), { ...choice, text_key: textKey, verified_by: null }, { ...QUIET, headers: { [STEP_UP_HEADER]: proof } });
}
/** The hours of a permission that stands, also right after a hold has used it: then `blocked`. 404 `PERMISSION_NOT_FOUND` without one. */
export interface HoldHoursNow { deal_id: string; revision: number; for?: string; labels?: HoldLabels; /** They can't be changed now: the line stands in the place of the button. */ blocked: { code: string; line: string; needs?: VerifyNeed[] } | null; hours: HoursSheet; text_version: number; save: string }
export interface HoursChoice { revision: number; text_version: number; hours: HoldHours }
export async function getHoldHours(dealId: string): Promise<HoldHoursNow> { return get<HoldHoursNow>(`${at(dealId)}/hours`, undefined, QUIET); }
/** The exact words of the permission with other hours. Reading them changes nothing. */
export async function readHoursWords(dealId: string, choice: HoursChoice): Promise<HoldWords> { return post<HoldWords>(`${at(dealId)}/hours/preview`, choice, QUIET); }
/** A new permission takes the place of the old one, with a proof of its own. */
export async function changeHoldHours(dealId: string, choice: HoursChoice, textKey: string, proof: string): Promise<{ permission: HoldPermission | null }> {
  return post(`${at(dealId)}/hours`, { ...choice, text_key: textKey, verified_by: null }, { ...QUIET, headers: { [STEP_UP_HEADER]: proof } });
}
export async function takeBackHold(dealId: string): Promise<{ permission: HoldPermission | null }> { return del(at(dealId), undefined, QUIET); }
/** "See permission and receipt": the buyer's own, 404 for everybody else. */
export async function getHoldReceipt(offerId: string): Promise<HoldReceipt> { return get<HoldReceipt>(`/api/ai/hold-receipts/${encodeURIComponent(offerId)}`, undefined, QUIET); }
