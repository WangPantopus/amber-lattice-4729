// Asking a café on Pantopus for a table (`table_requests`; docs/product/autopilot-v2/15-friends-and-plans-contract.md,
// section 6). The café sees a first name, the group's size, the day and the time, and nothing else. No money moves.

import { get, post } from '../client';

const QUIET = { suppressDevErrorOverlay: true };
/** This device's clock: where the café's differs from it, the words name the day and say "their time". */
export function deviceZone(): { device_time_zone?: string } {
  try {
    return { device_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  } catch {
    return {};
  }
}

export interface TableAction {
  /** A client leaves out one it doesn't know. */
  kind: string;
  label: string;
  style: string;
  request_id?: string;
  link?: string | null;
  plan_id?: string;
  starts_at?: string | null;
  place?: boolean;
  about?: string;
  /** With "table_elsewhere": what to ask another café for. */
  at?: string;
  people?: number;
  /** With "table_keep", and with "table_take" beside a plan that has moved: which change of the plan they do it in spite of. */
  change?: string;
}

/** One request, as the person who asked reads it. */
export interface TableRequest {
  id: string;
  /** "asked", "held", "other_time", "taken", "said_no", "no_answer", "let_go", "withdrawn", "fell_through" or "over". */
  state: string;
  business: { id: string; name: string };
  location: { id: string; name: string } | null;
  title: string;
  line: string | null;
  facts: string[];
  at: string;
  people: number;
  plan_id: string | null;
  /** With "other_time": the time they offer. */
  offered_at?: string;
  /** With "let_go": nobody answered before the hold ended. The words say so already. */
  ran_out?: boolean;
  /** When what is waited for, or held, ends. */
  ends_at: string | null;
  /** The plan goes on at another time than the table's. `note`: what asking again does to the old table, or why the café can't be asked. */
  moved?: { line: string; note: string | null } | null;
  actions: TableAction[];
}

export interface TableAsk {
  business_id: string;
  location_id?: string;
  at: string;
  people: number;
  plan_id?: string;
}

export interface TablePreview {
  title: string;
  line: string;
  /** Exactly what the café gets to see. */
  sees_line: string;
  answer_line: string;
  then_line: string;
  nothing_line: string;
}

export interface TablePlace { id: string; name: string; time_zone: string }
/** Where this person may ask this business for a table; none when it can't be asked at all. Theirs alone, so never on the business's public page. */
export async function getTablePlaces(businessId: string): Promise<{ places: TablePlace[] }> {
  return get<{ places: TablePlace[] }>('/api/table-requests/places', { business_id: businessId }, QUIET);
}

/** Sends nothing. */
export async function previewTable(ask: TableAsk): Promise<TablePreview> {
  return get<TablePreview>('/api/table-requests/preview', { ...ask, ...deviceZone() }, QUIET);
}
/** The same `requestId` twice asks once. */
export async function askForTable(ask: TableAsk, requestId: string): Promise<TableRequest> {
  return (await post<{ request: TableRequest }>('/api/table-requests', { ...ask, client_request_id: requestId }, { ...QUIET, params: deviceZone() })).request;
}
const one = (id: string) => `/api/table-requests/${encodeURIComponent(id)}`;
export async function getTable(id: string): Promise<TableRequest> {
  return (await get<{ request: TableRequest }>(one(id), deviceZone(), QUIET)).request;
}
/** Each answers with the request as it stands. A 409 (REQUEST_MOVED_ON) carries it as `data.request`, or null when nothing is left of it for the café. */
export type TableMove = 'take' | 'let-go' | 'withdraw';
/** `change`: with "take", the plan's change that stood on the button ("Take it for 10:00 AM"), so nobody asks about it again. */
export async function moveTable(id: string, move: TableMove, change?: string): Promise<TableRequest> {
  return (await post<{ request: TableRequest }>(`${one(id)}/${move}`, change ? { change } : {}, { ...QUIET, params: deviceZone() })).request;
}
/** Asked first, in these words: the café said yes while the person took the request back. */
export interface TableConfirm { title: string; line: string | null; yes: string; no: string }
/** The same café at the plan's new time, and the old table goes back, in one step: answers with the new request. The same `requestId` twice asks once. 409 CANT_ASK_NOW: nothing changed. */
export async function askTableAgain(id: string, at: string, requestId: string): Promise<TableRequest> {
  return (await post<{ request: TableRequest }>(`${one(id)}/ask-again`, { at, client_request_id: requestId }, { ...QUIET, params: deviceZone() })).request;
}

/** The plan has changed, and they keep the table all the same: nobody asks about this change again. Twice is once. */
export async function keepTable(id: string, change: string): Promise<TableRequest> {
  return (await post<{ request: TableRequest }>(`${one(id)}/keep`, { change }, { ...QUIET, params: deviceZone() })).request;
}

/** The one quiet row on the plan's own page, for its host. */
export interface PlanTableRow {
  /** "can_ask", "asked", "held", "other_time", "taken" or "fell_through". */
  state: string;
  title: string;
  line: string | null;
  link: string | null;
  /** With "can_ask": what the sheet is opened with. */
  ask: { business_id: string; business_name?: string | null; location_id: string; time_zone: string; plan_id: string; at: string; people: number } | null;
}

// ─── The café's side ──────────────────────────────────────────

/** The same request, as the café reads it. */
export interface CafeTableRequest {
  id: string;
  state: string;
  title: string;
  line: string;
  /** "Maya, group of 7". */
  from: string;
  /** Which of the café's places it is for; the café's own name where there is only one. */
  place?: string | null;
  /** Where it stands ("Held for Maya until Friday at noon"). */
  note?: string | null;
  answer_line?: string | null;
  nothing_line?: string | null;
  at: string;
  time_zone: string;
  /** The proposed end of the hold, which the café can change. */
  hold_until?: string | null;
  hold_until_line?: string | null;
  actions: TableAction[];
  /** For someone who may not turn requests off. */
  stop_line?: string | null;
}

export type CafeAnswer =
  | { answer: 'hold'; until: string }
  | { answer: 'other_time'; at: string; until: string }
  | { answer: 'no' | 'take_back' | 'stop' };

/** The café's own list; an answer that ends a request there answers null, and it is gone. */
export async function getCafeTables(businessId: string): Promise<{ requests: CafeTableRequest[]; as_of: string }> {
  return get(`/api/businesses/${encodeURIComponent(businessId)}/table-requests`, undefined, QUIET);
}
export async function answerTable(businessId: string, requestId: string, answer: CafeAnswer): Promise<{ request: CafeTableRequest | null; note?: string | null }> {
  return post<{ request: CafeTableRequest | null; note?: string | null }>(`/api/businesses/${encodeURIComponent(businessId)}/table-requests/${encodeURIComponent(requestId)}/answer`, answer, QUIET);
}
