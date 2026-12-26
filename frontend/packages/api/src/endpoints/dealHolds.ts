// ============================================================
// ONE AUTOMATIC HOLD: "Reserve one match for me", and, apart from it, "Allow one automatic hold" on one card, for one search,
// once (docs/product/deal-agent/09-commitment-contract.md, section 10; the rules are in 13-spending-rules.md). Only for the people
// of its switch: everybody else gets a 404. Every sentence is the server's, and nothing here belongs in analytics or an address.
// ============================================================

import { del, get, post } from '../client';
import { STEP_UP_HEADER } from './authDevices';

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
  take_back: { label: string; confirm: { title: string; body: string; yes: string; no: string } } | null;
}
export interface HoldRange { from: string; to: string }
export interface HoldHours { week: HoldRange; weekend: HoldRange }
export interface HoldCard { id: string; label: string; can: boolean; /** Why it can't be chosen. */ why: string | null; /** Under the chosen one: from when it can reserve. */ line: string | null }
interface Words { title: string; line: string }
interface Limit { cents: number; most_cents: number; text: string }
/** Both sheets, 07A and 07B. Nothing is chosen for them, each time it opens. */
export interface HoldSheet {
  deal_id: string;
  revision: number;
  /** This search can't have one: the line stands in the place of the buttons. */
  blocked: { code: string; line: string } | null;
  /** What stands already. */
  given: HoldPermission | null;
  reserve: { title: string; rows: { label: string; value: string }[]; option: Words; note: Words; footer: string; next: string; ask: string };
  hold: {
    title: string; cards: HoldCard[]; /** No hold can be allowed now: `RESTING`, after two late cancellations. Reserving without one can. */ blocked?: { code: string; line: string } | null; no_card: string | null;
    per_purchase: Limit; month: Limit; used: { cents: number; text: string; /** Less of the month is left than one purchase may cost. */ line?: string | null };
    hours: { week: HoldRange & { text: string }; weekend: HoldRange & { text: string }; widest: HoldRange; title: string; any_hour: Words; waits: Words; line: string };
    option: Words; notes: { title: string | null; line: string }[]; text_version: number; allow: string; ask: string;
  };
}
/** What they chose. `hold` null: "Ask me before any hold". */
export interface HoldChoice {
  revision: number;
  reserve: true;
  hold: { card_id: string; per_purchase_cents: number; month_cents: number; text_version: number; hours: HoldHours } | null;
}
/** The exact words, to be read before they prove who they are. `text_key` goes back with the yes. */
export interface HoldWords { text: string; text_key: string; text_version: number; button: string; /** What is left of the month they chose, when one purchase may not fit any more. */ line?: string | null }
export interface HoldReceipt {
  offer_id: string; title: string; price: string; parts: string | null; free_until: string | null; card_until: string | null;
  /** None when nothing of it is held or was charged. */ month: { text: string; line: string } | null; allowed: { text: string; text_version: number; given: string; verified: string; card: string };
  confirmed: { key: string; label: string }[]; happened: { at: string; when: string; text: string }[];
}

export async function getHoldSheet(dealId: string): Promise<HoldSheet> { return get<HoldSheet>(at(dealId), undefined, QUIET); }
export async function readHoldWords(dealId: string, choice: HoldChoice): Promise<HoldWords> { return post<HoldWords>(`${at(dealId)}/preview`, choice, QUIET); }
/** `proof`: from signing in again for `allow_item_hold`, good once. A browser can't say more than that they did. */
export async function allowHold(dealId: string, choice: HoldChoice, textKey: string, proof: string): Promise<{ permission: HoldPermission | null }> {
  return post(at(dealId), { ...choice, text_key: textKey, verified_by: null }, { ...QUIET, headers: { [STEP_UP_HEADER]: proof } });
}
export async function takeBackHold(dealId: string): Promise<{ permission: HoldPermission | null }> { return del(at(dealId), undefined, QUIET); }
/** "See permission and receipt": the buyer's own, 404 for everybody else. */
export async function getHoldReceipt(offerId: string): Promise<HoldReceipt> { return get<HoldReceipt>(`/api/ai/hold-receipts/${encodeURIComponent(offerId)}`, undefined, QUIET); }
