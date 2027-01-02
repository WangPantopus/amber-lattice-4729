// ============================================================
// MONEY LOOP ENDPOINTS (December 2026): the request card in a conversation, the "To pay" count, and money between
// two people (always for a named thing, paid by card). backend/routes/money*.js; shapes in the build's CONTRACT.
// Every amount and state is the server's; clients never compute a fee, a total or a state.
// ============================================================

import { get, post } from '../client';
import type { PaymentSheet, Quote } from './businessMoney';

export interface MoneyParty {
  id: string;
  name: string;
  username?: string | null;
  profile_picture_url?: string | null;
  is_business: boolean;
}

export type MoneyCardState = 'to_pay' | 'paid' | 'cancelled' | 'declined' | 'refunded' | 'partly_refunded';

/** The live card for an invoice or a person's request, for the viewer (a chat message's `money_request`). */
export interface MoneyCard {
  invoice_id: string;
  /** "invoice" (a business sent it) | "request" (a person asked) | "payment" (a person paid). */
  kind: 'invoice' | 'request' | 'payment';
  /** "payee" is the side that is paid (the business, the person who asked, the person paid by a Pay); "sender" was v1. */
  viewer_role: 'payer' | 'payee' | 'sender' | 'other';
  from: MoneyParty;
  to: MoneyParty;
  what_for: string;
  amount_cents: number;
  amount_text: string;
  state: MoneyCardState;
  /** The words for the state, for this viewer. */
  label: string;
  paid_at: string | null;
  refunded_cents: number;
  /** What became of a refund that this person's bank sent back; shown under the amount. */
  refund_note?: string | null;
  actions: { pay: boolean; decline: boolean; cancel: boolean; refund: boolean };
  /** The person paid, on their newest payment, once people have paid them twice and they own no business. */
  offer_business?: boolean;
}

export const getCard = (invoiceId: string) =>
  get<{ card: MoneyCard }>(`/api/money/cards/${encodeURIComponent(invoiceId)}`);

/** What the signed-in person owes now (invoices and requests), for the "To pay" row. */
export const getToPayCount = () => get<{ count: number }>('/api/money/to-pay');

// ---- The sender's fee lines ----

export interface SendQuoteLine {
  key: string;
  label: string;
  text: string;
  cents: number;
}

/** What the sender's form shows before anything is sent: what the payer pays, what Pantopus keeps and why, what you get. */
export interface SendQuote {
  /** Present only when the server checked this booking and balance. */
  booking_id?: string;
  customer_pays_cents: number;
  customer_pays_text: string;
  fee_basis: 'own' | 'pantopus';
  fee_pct: number;
  fee_reason: string;
  pantopus_fee_cents: number;
  pantopus_fee_text: string;
  card_fee_cents: number;
  card_fee_text: string;
  card_fee_note: string;
  you_get_cents: number;
  you_get_text: string;
  payout_text: string;
  lines: SendQuoteLine[];
  payouts_ready: boolean;
  payouts_text: string | null;
}

/** A person's request: the same lines for an amount. */
export const quoteRequest = (amountCents: number) =>
  post<{ quote: SendQuote }>('/api/money/requests/quote', { amount_cents: amountCents });

// ---- Money between two people ----

export interface MoneyRefusal {
  code: string;
  error: string;
  setup_path?: string;
}

/** What a one-to-one conversation may offer: "Request money" and "Pay", and why not. */
export interface MoneyPeople {
  can_request: boolean;
  can_pay: boolean;
  request_blocked: MoneyRefusal | null;
  pay_blocked: MoneyRefusal | null;
  me: { payouts_ready: boolean; adult_confirmed: boolean };
  them: { id: string; name: string; can_receive: boolean };
  limits: { min_cents: number; max_cents: number; what_for_min: number; what_for_max: number };
}

export const getPeople = (userId: string) => get<MoneyPeople>(`/api/money/people/${encodeURIComponent(userId)}`);

export interface PersonMoneyDraft {
  to_user_id: string;
  amount_cents: number;
  what_for: string;
  /** Reuse it for a retry of the same draft: the server answers the same request instead of sending another. */
  client_request_id: string;
}

/** I ask you. */
export const sendRequest = (data: PersonMoneyDraft) =>
  post<{ invoice_id: string; card: MoneyCard; room_id: string }>('/api/money/requests', data);

/** I pay you: the card sheet for it at once (confirm with businessMoney.confirmInvoice(invoice_id) once Stripe accepts). */
export const startPay = (data: PersonMoneyDraft) =>
  post<PaymentSheet & { invoice_id: string; quote: Quote }>('/api/money/pay', data);

export const declineRequest = (invoiceId: string) =>
  post<{ card: MoneyCard }>(`/api/money/requests/${encodeURIComponent(invoiceId)}/decline`, {});

export const cancelRequest = (invoiceId: string) =>
  post<{ card: MoneyCard }>(`/api/money/requests/${encodeURIComponent(invoiceId)}/cancel`, {});

export const refundRequest = (invoiceId: string, clientRequestId: string) =>
  post<{ card: MoneyCard }>(`/api/money/requests/${encodeURIComponent(invoiceId)}/refund`, { client_request_id: clientRequestId });

export const confirmAdult = () => post<{ adult_confirmed: boolean }>('/api/money/adult-confirm', {});
