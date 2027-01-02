// ============================================================
// QUOTES IN CHAT (Wave C): a business sends a price, the customer accepts it (paying a deposit if it asks for one), and
// the business sends the final bill. backend/routes/quotes.js. Every amount, state and word is the server's; clients
// never add amounts up or work a state out. A deposit and a final bill are ordinary invoices (businessMoney).
// ============================================================

import { get, post } from '../client';
import type { LineItem } from './businessMoney';
import type { SendQuote } from './money';
import type { InquirySource } from './businesses';

const quotePath = (quoteId: string) => `/api/quotes/${encodeURIComponent(quoteId)}`;
const businessPath = (businessId: string, quoteId?: string) =>
  `/api/businesses/${encodeURIComponent(businessId)}/quotes${quoteId ? `/${encodeURIComponent(quoteId)}` : ''}`;

export type BusinessQuoteState = 'sent' | 'accepted' | 'declined' | 'expired' | 'withdrawn' | 'replaced' | 'done';

export interface BusinessQuoteActions {
  accept: boolean;
  decline: boolean;
  /** Accepting asks for a card. */
  pay_deposit: boolean;
  revise: boolean;
  withdraw: boolean;
  bill: boolean;
  done: boolean;
  add_to_calendar: boolean;
  review: boolean;
  /** Business: book a time for this accepted job (it has none on the calendar). Absent from older servers. */
  book_visit?: boolean;
  /** Customer: cancel this job, while its visit was unscheduled and has no new one. Absent from older servers. */
  cancel_job?: boolean;
}

/** The live card for a quote, for the viewer (a chat message's `quote`; its id is the message's id). */
export interface BusinessQuoteCard {
  id: string;
  viewer_role: 'customer' | 'business';
  business: { id: string; name: string; username: string | null; avatar_url: string | null };
  customer: { id: string; name: string; avatar_url: string | null };
  title: string;
  /** Where a quote nobody asked for comes from: "They saw your task on Pantopus." Null or absent for every other quote. */
  source_text?: string | null;
  /** "Deep clean and 1 more"; null when it would only repeat the title. */
  lines_text: string | null;
  line_count: number;
  total_cents: number;
  total_text: string;
  deposit_cents: number;
  deposit_text: string | null;
  balance_cents: number;
  balance_text: string;
  start_at: string | null;
  duration_min: number | null;
  when_text: string | null;
  time_zone: string;
  expires_at: string;
  /** One of BusinessQuoteState; a later server may send one this client doesn't know. */
  state: BusinessQuoteState | (string & {});
  /** The pill's words, for this viewer. */
  label: string;
  detail_text: string | null;
  /** The Accept button's words; null when there is no such button. */
  accept_text: string | null;
  /** The business's quiet button: "Withdraw" on a sent quote, "Cancel the job" on an accepted one nobody has paid for. */
  withdraw_text?: string | null;
  /** The replaced quote's price, when it was different. */
  previous_total_text: string | null;
  /** One line about the visit, under detail_text ("Your visit was unscheduled. The job is still on."). */
  visit_text?: string | null;
  /** What cancelling the job gives back, for its Cancel job confirmation ("Priya gets $96.00 back."). */
  cancel_text?: string | null;
  /** The customer's Cancel job button: "Cancel job & get refund" while a deposit is held, else "Cancel job". */
  cancel_job_text?: string | null;
  /** When Pantopus refunds the deposit and cancels the job if no new visit is booked; only while that clock runs. */
  refund_deadline?: string | null;
  deposit_state: 'none' | 'to_pay' | 'paid' | 'refunded';
  balance_state: 'none' | 'not_billed' | 'billed' | 'paid';
  balance_invoice_id: string | null;
  replaced_by_message_id: string | null;
  actions: BusinessQuoteActions;
}

export interface BusinessQuoteLine {
  description: string;
  quantity: number;
  amount_cents: number;
  amount_text: string;
  total_cents: number;
  total_text: string;
}

export interface BusinessQuoteDetail {
  card: BusinessQuoteCard;
  lines: BusinessQuoteLine[];
  /** Ready to draw under the lines: subtotal, tax, total, deposit, balance, in this viewer's words. */
  rows?: { key: string; label: string; cents: number; text: string }[];
  subtotal_cents: number;
  subtotal_text: string;
  tax_cents: number;
  tax_text: string | null;
  note: string | null;
  /** Filled for the business only. */
  decline_reason: string | null;
  /** What Change quote opens with, for someone who may change it; a time or a last day that has passed is null. */
  change?: { start_at: string | null; expires_at: string | null; catalog_item_id: string | null } | null;
}

// ---- Reading ----

export const getQuote = (quoteId: string) => get<BusinessQuoteDetail>(quotePath(quoteId));

export const listQuotes = (businessId: string, params?: { status?: BusinessQuoteState | 'open'; cursor?: string; limit?: number }) =>
  get<{ quotes: BusinessQuoteCard[]; next_cursor: string | null }>(businessPath(businessId), params);

// ---- The business ----

export interface BusinessQuotePreviewInput {
  /** null for a quote answering a private request ("What do you need?", Track A): the preview needs no customer. */
  customer_user_id: string | null;
  line_items: LineItem[];
  tax_cents?: number;
  deposit_cents?: number;
}

export interface BusinessQuotePreview {
  /** The invoice form's lines (what the customer pays, the fees, what the business gets), for the whole quote. */
  quote: SendQuote & { deposit_cents?: number; deposit_text?: string | null; balance_cents?: number; balance_text?: string };
  payouts_ready: boolean;
  payouts_text: string | null;
  deposit_max_cents: number;
  /** Why the deposit can't be sent as it is, to show under its field. */
  deposit_error: string | null;
  /** The business's time zone, when the server says it: a time typed in the form is meant there. */
  time_zone?: string | null;
  deposit_choices?: { label: string; cents: number; text: string }[];
  /** Who brought the customer, as priced here. An older server doesn't say. */
  fee_basis?: 'pantopus' | 'own';
}

export const previewQuote = (businessId: string, data: BusinessQuotePreviewInput) =>
  post<BusinessQuotePreview>(`${businessPath(businessId)}/preview`, data);

export interface BusinessQuoteDraft extends Omit<BusinessQuotePreviewInput, 'customer_user_id'> {
  customer_user_id: string;
  /** Reuse it for a retry of the same draft: the server answers the quote it already sent. */
  client_request_id: string;
  title?: string;
  start_at?: string | null;
  duration_min?: number | null;
  note?: string | null;
  /** A day, "2026-12-22": it lasts to the end of it where the business is. */
  expires_at?: string | null;
  catalog_item_id?: string | null;
  /** "Change quote": the quote this one replaces. */
  replaces_quote_id?: string | null;
  /** With it: the `fee_basis` its preview showed. 409 QUOTE_TERMS_CHANGED, and nothing sent, when a task's quote has another by now. */
  fee_basis?: 'pantopus' | 'own';
}

export const sendQuote = (businessId: string, data: BusinessQuoteDraft) =>
  post<{ card: BusinessQuoteCard; room_id: string; message_id: string }>(businessPath(businessId), data);

/** `expectedState` is the card's state: one sent as "sent" never undoes an accept that got in a moment before. */
export const withdrawQuote = (businessId: string, quoteId: string, expectedState: string) =>
  post<{ card: BusinessQuoteCard }>(`${businessPath(businessId, quoteId)}/withdraw`, { expected_state: expectedState });

export const markQuoteDone = (businessId: string, quoteId: string) =>
  post<{ card: BusinessQuoteCard }>(`${businessPath(businessId, quoteId)}/done`, {});

/** Books the accepted job's visit at a time the business picks. The same `client_request_id` again is the same visit. */
export const bookQuoteVisit = (businessId: string, quoteId: string, data: { start_at: string; duration_min?: number; client_request_id: string }) =>
  post<{ card: BusinessQuoteCard; booking_id: string }>(`${businessPath(businessId, quoteId)}/visit`, data);

/** The customer cancels a job whose visit was unscheduled: any deposit goes back in full first. */
export const cancelQuoteJob = (quoteId: string) =>
  post<{ card: BusinessQuoteCard }>(`${quotePath(quoteId)}/cancel`, {});

export interface BusinessQuoteBillInput {
  extra_lines?: LineItem[];
  tax_cents?: number;
  tips_on?: boolean;
  due_date?: string | null;
  memo?: string | null;
}

export interface BusinessQuoteBillPreview {
  bill: {
    lines: BusinessQuoteLine[];
    subtotal_cents: number;
    subtotal_text: string;
    tax_cents: number;
    tax_text: string | null;
    total_cents: number;
    total_text: string;
    deposit_paid_cents: number;
    deposit_paid_text: string | null;
    tips_on: boolean;
    tips_available: boolean;
  };
  quote: SendQuote;
  payouts_ready: boolean;
  payouts_text: string | null;
}

export const previewFinalBill = (businessId: string, quoteId: string, data: BusinessQuoteBillInput) =>
  post<BusinessQuoteBillPreview>(`${businessPath(businessId, quoteId)}/bill/preview`, data);

export const sendFinalBill = (businessId: string, quoteId: string, data: BusinessQuoteBillInput & { client_request_id: string }) =>
  post<{ card: BusinessQuoteCard; invoice_id: string }>(`${businessPath(businessId, quoteId)}/bill`, data);

// ---- The customer ----

/** `pay` set: the deposit is an invoice to pay now (businessMoney.payInvoice, then confirmInvoice). */
export const acceptQuote = (quoteId: string, expectedTotalCents: number) =>
  post<{ card: BusinessQuoteCard; pay: null | { invoice_id: string; amount_cents: number; amount_text: string } }>(
    `${quotePath(quoteId)}/accept`, { expected_total_cents: expectedTotalCents });

export const declineQuote = (quoteId: string, reason?: string) =>
  post<{ card: BusinessQuoteCard }>(`${quotePath(quoteId)}/decline`, reason ? { reason } : {});

/**
 * "Ask for a quote": opens (or finds) the conversation with the business. `draft_text` ("Hi! I'd like a quote for Deep
 * clean.") goes in the message box, unsent.
 */
/**
 * `intent: 'quote'` counts the ask as a quote request in the business's Insights, and `source` says where the person
 * opened it from (Wave F); older servers ignore both.
 */
export const askForQuote = (businessId: string, catalogItemId?: string, source?: InquirySource | null) =>
  post<{ roomId: string; existing: boolean; draft_text?: string }>(
    `/api/businesses/${encodeURIComponent(businessId)}/inbox/start`,
    { ...(catalogItemId ? { catalog_item_id: catalogItemId } : {}), intent: 'quote', ...(source ? { source } : {}) });

// ---- The customer's quotes, from every business ----

export type MyQuoteStatus = 'open' | 'accepted' | 'done' | 'declined' | 'expired' | 'withdrawn';
export type MyQuote = BusinessQuoteCard & {
  room_id: string | null;
  message_id: string;
  created_at: string;
  /** The public task it answers, for a business the task was shown to. */
  task_id?: string | null;
  deep_link: string;
  deposit_invoice_id: string | null;
  booking: { id: string; status: string; start_at: string } | null;
  pdf_url: string;
};
/** Newest first. A quote replaced by a newer one isn't listed. */
export const listMine = (params: { status?: MyQuoteStatus; limit?: number; cursor?: string | null } = {}) =>
  get<{ quotes: MyQuote[]; next_cursor: string | null }>('/api/quotes/mine', { ...params, cursor: params.cursor || undefined });
