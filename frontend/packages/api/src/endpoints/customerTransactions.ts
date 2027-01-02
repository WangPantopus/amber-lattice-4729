// ============================================================
// EVERYTHING SOMEONE HAS WITH BUSINESSES, in one list (Phase A): invoices, pay-links and counter payments, bookings, quotes,
// session packages and paid plans, with their receipts; among the receipts also shop orders and the person's Tasks. backend/routes/customerTransactions.js. Every amount, state and
// word is the server's: show the text, and treat a status this client doesn't know as plain.
// ============================================================

import { apiRequest, get } from '../client';

export type TransactionFilter = 'all' | 'action_needed' | 'upcoming' | 'past' | 'receipts';
export type TransactionKind = 'invoice' | 'booking' | 'quote' | 'package' | 'plan' | 'order' | 'task';

export interface TransactionReceipt { label: string; amount_cents: number; amount_text: string; paid_at: string; url: string }

export interface CustomerTransaction {
  /** Key lists by this. */
  key: string;
  kind: TransactionKind;
  id: string;
  kind_text: string;
  way_in: 'invoice' | 'pay_link' | 'counter_qr' | 'person_request' | 'plan_check' | null;
  title: string;
  business: { id: string; type: 'business' | 'person'; name: string; username: string | null; logo_url: string | null; verified: boolean };
  status: string;
  status_text: string;
  detail_text: string | null;
  date: string;
  date_text: string;
  starts_at: string | null;
  ends_at: string | null;
  time_zone: string | null;
  when_text: string | null;
  amount_cents: number;
  amount_text: string;
  paid_cents: number;
  paid_text: string | null;
  /** What became of a refund that their bank sent back; `detail_text` says it too. */
  refund_note?: string | null;
  refunded_cents: number;
  refunded_text: string | null;
  due_cents: number;
  due_text: string | null;
  due_at: string | null;
  needs_action: boolean;
  action: { key: 'pay' | 'pay_booking' | 'answer_quote' | 'answer_new_time' | (string & {}); text: string; by: string | null } | null;
  can_review: boolean;
  review: { post: Record<string, string>; prompt: string } | null;
  receipt_url: string | null;
  receipts: TransactionReceipt[];
  /** The printable paper before payment: an unpaid invoice or a quote. */
  pdf_url: string | null;
  deep_link: string;
  sessions: { total: number; remaining: number; expires_at: string | null } | null;
  related: {
    parent_kind: TransactionKind | null; parent_id: string | null; invoice_id: string | null; booking_id: string | null;
    quote_id: string | null; room_id: string | null; plan_id: string | null;
  };
}

export interface TransactionPage {
  filter: TransactionFilter;
  items: CustomerTransaction[];
  next_cursor: string | null;
  /** With the first page only. */
  action_needed_count: number | null;
}

export const list = (params: { filter?: TransactionFilter; kind?: TransactionKind[]; limit?: number; cursor?: string | null } = {}) =>
  get<TransactionPage>('/api/me/transactions', {
    filter: params.filter, kind: params.kind?.length ? params.kind.join(',') : undefined, limit: params.limit, cursor: params.cursor || undefined,
  });

/** A receipt, invoice or quote as a PDF, from a `receipt_url`, a receipt's `url` or a `pdf_url`. */
export const openPdf = (path: string) => {
  if (!/^\/api\/[\w/.-]+\.?pdf$/.test(path)) throw new Error('Not a receipt address');
  return apiRequest<Blob>('GET', path, undefined, { responseType: 'blob' });
};
