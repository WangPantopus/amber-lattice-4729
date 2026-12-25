// Asking a café on Pantopus for a table (`table_requests`; docs/product/autopilot-v2/15-friends-and-plans-contract.md,
// section 6). The café sees a first name, the group's size, the day and the time, and nothing else. No money moves.

import { get, post } from '../client';

const QUIET = { suppressDevErrorOverlay: true };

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
  /** When what is waited for, or held, ends. */
  ends_at: string | null;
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
  return get<TablePreview>('/api/table-requests/preview', { ...ask }, QUIET);
}
/** The same `requestId` twice asks once. */
export async function askForTable(ask: TableAsk, requestId: string): Promise<TableRequest> {
  return (await post<{ request: TableRequest }>('/api/table-requests', { ...ask, client_request_id: requestId }, QUIET)).request;
}
const one = (id: string) => `/api/table-requests/${encodeURIComponent(id)}`;
export async function getTable(id: string): Promise<TableRequest> {
  return (await get<{ request: TableRequest }>(one(id), undefined, QUIET)).request;
}
/** Each answers with the request as it stands. A 409 (REQUEST_MOVED_ON) carries it as `data.request`, or null when nothing is left of it for the café. */
export type TableMove = 'take' | 'let-go' | 'withdraw';
export async function moveTable(id: string, move: TableMove): Promise<TableRequest> {
  return (await post<{ request: TableRequest }>(`${one(id)}/${move}`, {}, QUIET)).request;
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
export async function answerTable(businessId: string, requestId: string, answer: CafeAnswer): Promise<CafeTableRequest | null> {
  return (await post<{ request: CafeTableRequest | null }>(`/api/businesses/${encodeURIComponent(businessId)}/table-requests/${encodeURIComponent(requestId)}/answer`, answer, QUIET)).request;
}
