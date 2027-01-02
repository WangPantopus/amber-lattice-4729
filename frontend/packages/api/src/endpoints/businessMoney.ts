// ============================================================
// BUSINESS MONEY ENDPOINTS (Wave A, unified business money)
// backend/routes/businessMoney.js, backend/routes/payLinks.js, backend/routes/myBusinesses.js.
// Every amount is the server's, in cents with its text; clients never compute totals, fees or refund limits.
// ============================================================

import { get, patch, post } from '../client';
import type { SendQuote } from './money';

export interface MoneyLine {
  key: string;
  label: string;
  cents: number;
  text: string;
}

export interface TipChoice {
  key: string;
  label: string;
  tip_cents: number;
  tip_text: string;
  total_cents: number;
  total_text: string;
}

/** What a payer pays: the server's lines, and its tip choices when the request takes a tip. */
export interface Quote {
  lines: MoneyLine[];
  subtotal_cents: number;
  tax_cents: number;
  tip_cents: number;
  total_cents: number;
  total_text: string;
  tips_on: boolean;
  tip_choices?: TipChoice[];
  no_tip?: { tip_cents: number; total_cents: number; total_text: string };
  custom_tip?: { min_cents: number; max_cents: number };
  tip_note?: string;
  /** "No fee is added. You pay $160.00." (money loop; absent from older servers). */
  no_fee_text?: string;
  /**
   * A mail coupon taken off this payment (Wave E): `lines` then carry the billed subtotal and a `coupon` line, and
   * `subtotal_cents` is the net sale the tax and tip choices are worked out from.
   */
  coupon?: { redemption_id: string; label: string; discount_cents: number; discount_text: string; billed_subtotal_cents: number };
}

/** The payment sheet for a quote: Stripe's client secret and the server's total. */
export interface PaymentSheet {
  /** Release only this sheet’s Mail coupon hold. Never substitute the current offer on cleanup. */
  coupon_reservation_version?: string;
  client_secret: string;
  payment_intent_id: string | null;
  payment_id: string;
  amount_cents: number;
  fee_cents?: number;
  customer_id: string | null;
  ephemeral_key: string | null;
  publishable_key: string | null;
  quote: Quote;
  invoice_id?: string;
}

/** C2, the green paid screen. */
export interface PaidScreen {
  state: 'paid' | 'refunded';
  amount_cents: number;
  amount_text: string;
  payer: string;
  paid_text: string;
  business_name: string;
  method_text: string;
  lines: MoneyLine[];
  show_staff_text: string;
  /** Absent for someone who paid without an account. */
  receipt?: { text: string; link: string | null } | null;
  review?: {
    eligible: boolean;
    post?: Record<string, string> | null;
    invoice_id: string;
    prompt: string | null;
    detail_text: string | null;
    paid_customer: boolean;
    already_reviewed: boolean;
  } | null;
  refunded_cents?: number;
  refunded_text?: string;
  /** `mailto` instead of a chat for someone who paid without an account. */
  problem: { text: string; business_user_id: string; business_username: string | null; prefill: string; mailto?: string | null };
  reference: string;
  /** What was paid, for its receipt as a PDF. Absent for someone who paid without an account. */
  invoice_id?: string;
}

// ---- The Money hub ----

export interface MoneyHub {
  can_view: boolean;
  can_manage: boolean;
  can_see_customers: boolean;
  /** May send quotes (absent from older servers). */
  can_quote?: boolean;
  switches: { pay_links: boolean; invoice_tips: boolean; invoice_refunds: boolean; statement: boolean };
  payouts_ready: boolean;
  verified_published: boolean;
  counter_qr_url: string | null;
  /** What Pantopus keeps, in words (money loop; absent from older servers). */
  fee_rule?: { own_pct: number; pantopus_pct: number; founding_year: boolean; text: string; founding_text?: string | null };
}

export const getMoneyHub = (businessId: string) => get<MoneyHub>(`/api/businesses/${businessId}/money`);

// ---- Invoices, pay-links and the counter QR (the business's side) ----

export interface LineItem {
  description: string;
  amount_cents: number;
  quantity?: number;
}

export interface MoneyInvoiceRow {
  id: string;
  kind: 'invoice' | 'pay_link' | 'counter_qr';
  /** Set where the kind alone doesn't say it: "Crew Day", for a house on a Crew Day's link. */
  kind_text?: string;
  status: 'draft' | 'sent' | 'viewed' | 'paid' | 'void' | 'overdue';
  line_items: LineItem[];
  subtotal_cents: number;
  tax_cents: number;
  tip_cents: number;
  total_cents: number;
  refunded_cents: number;
  fee_cents: number;
  tips_on: boolean;
  memo: string | null;
  due_date: string | null;
  created_at: string;
  paid_at: string | null;
  payment_id: string | null;
  customer_label: string | null;
  recipient_email: string | null;
  recipient: { id: string; name: string; username?: string | null; profile_picture_url?: string | null } | null;
  pay_link_url: string | null;
  /** Nobody can pay it through Pantopus any more; it stays on record until the business voids it. */
  unpayable?: boolean;
}

export const listInvoices = (businessId: string, params?: { page?: number; page_size?: number; status?: string; way?: 'invoice' | 'pay_link' | 'counter_qr' }) =>
  get<{ invoices: MoneyInvoiceRow[]; pagination: { page: number; page_size: number; total: number } }>(`/api/businesses/${businessId}/invoices`, params);

export const sendInvoice = (businessId: string, data: {
  recipient_user_id: string;
  line_items: LineItem[];
  due_date?: string | null;
  memo?: string | null;
  client_request_id: string;
  tips_on?: boolean;
  tax_cents?: number;
}) => post<{ invoice: MoneyInvoiceRow }>(`/api/businesses/${businessId}/invoices`, data);

/** The fee lines for a draft invoice, before it is sent (money loop, step 2). */
export const quoteSend = (businessId: string, data: {
  recipient_user_id: string | null;
  line_items: LineItem[];
  tax_cents?: number;
  gig_id?: string | null;
  /** A booking balance keeps the deposit terms even on a payment link. */
  booking_id?: string;
  pay_link?: boolean;
}) => post<{ quote: SendQuote }>(`/api/businesses/${businessId}/invoices/quote`, data);

export const createPayLink = (businessId: string, data: {
  line_items: LineItem[];
  tax_cents?: number;
  tips_on?: boolean;
  memo?: string | null;
  due_date?: string | null;
  customer_label?: string | null;
  recipient_email?: string | null;
  /** One of the business's bookings: the link becomes its bill. If it has one already, that one is the answer. */
  booking_id?: string;
  client_request_id: string;
}) => post<{ invoice: MoneyInvoiceRow; email: { sent: boolean; reason?: string; text?: string; repeated?: boolean } }>(
  `/api/businesses/${businessId}/pay-links`, data);
/** The payment link for a shop order that is paid at pickup: the order says what is asked. If it has one already, that one is the answer. */
export const createOrderPayLink = (businessId: string, data: { order_id: string; recipient_email?: string | null; customer_label?: string | null }) =>
  post<{ invoice: MoneyInvoiceRow; email: { sent: boolean; reason?: string; text?: string; repeated?: boolean } }>(`/api/businesses/${businessId}/pay-links`, data);

export const voidInvoice = (businessId: string, invoiceId: string) =>
  patch<{ invoice: MoneyInvoiceRow }>(`/api/businesses/${businessId}/invoices/${invoiceId}`, { status: 'void' });

export interface CounterQr {
  url: string;
  tips_on: boolean;
  tips_available: boolean;
  ready: boolean;
  /** Pantopus verified this business. Absent from an older server: read as not verified. */
  verified?: boolean;
  not_ready_text: string | null;
}
export const getCounterQr = (businessId: string) => get<CounterQr>(`/api/businesses/${businessId}/counter-qr`);
export const setCounterQrTips = (businessId: string, tipsOn: boolean) =>
  patch<{ tips_on: boolean }>(`/api/businesses/${businessId}/counter-qr`, { tips_on: tipsOn });

// ---- Payments and refunds ----

export interface PaymentSummary {
  id: string;
  kind: string;
  kind_text: string;
  customer: { user_id: string; name: string };
  brought_by: 'pantopus' | 'own';
  paid_cents: number;
  paid_text: string;
  tip_cents: number;
  refunded_cents: number;
  yours_cents: number;
  yours_text: string;
  payment_status: string;
  payout: 'paid_out' | 'on_its_way' | 'disputed' | 'refunded';
  captured_at: string;
  invoice_id: string | null;
  booking_id: string | null;
}

export interface Refundable {
  kind: string | null;
  can_refund: boolean;
  can_partial: boolean;
  full_allowed: boolean;
  left_cents: number;
  tip_cents: number;
  max_partial_cents: number;
  closed_reason?: string;
  closed_text?: string;
  package?: { total: number; remaining: number; used: number };
}

export type FeeQuestionWay = 'bought_before' | 'customer_list' | 'own_link' | 'other';

/** "This was already my customer": what the business can ask, and its question with Pantopus's answer. Only for who may manage its money. */
export interface FeeQuestion {
  can_ask: boolean;
  /** It was asked once and the answer was no: it can be asked once more, in new words. */
  again: boolean;
  /** About what would come back, as far as it is known. */
  cents: number | null;
  cents_text: string | null;
  ways: { key: FeeQuestionWay; text: string }[];
  question: {
    /** "FC-1F2E-3D4C" */
    number: string;
    state: 'open' | 'yes' | 'no';
    asked_at: string;
    way: FeeQuestionWay;
    way_text: string;
    reason: string;
    due_at: string | null;
    late: boolean;
    text: string;
    answer: { yes: boolean; note: string; at: string } | null;
    /** What was asked before this one, and the answer to it. */
    before: { reason: string; note: string } | null;
  } | null;
}

export interface PaymentDetail extends PaymentSummary {
  lines: MoneyLine[];
  payout_text: string;
  method_text: string;
  receipt_mail_id: string | null;
  refundable: Refundable;
  tip_note: string | null;
  /** Absent where there is nothing to ask and nothing was asked, and from older servers. */
  fee_question?: FeeQuestion;
}

export const listPayments = (businessId: string, params?: { kind?: string; before?: string; limit?: number }) =>
  get<{ payments: PaymentSummary[]; next_before: string | null }>(`/api/businesses/${businessId}/payments`, params);

export const getPayment = (businessId: string, paymentId: string) =>
  get<{ payment: PaymentDetail }>(`/api/businesses/${businessId}/payments/${paymentId}`);

/** amount_cents null refunds all that is left. Reuse one client_request_id for retries of the same refund. */
export const refundPayment = (businessId: string, paymentId: string, data: {
  amount_cents: number | null;
  reason?: 'requested_by_customer' | 'duplicate' | 'other';
  note?: string | null;
  client_request_id: string;
  /** What the screen showed as already refunded; a new refund from a stale screen answers 409 REFUND_STATE_CHANGED. */
  expected_refunded_cents?: number;
}) => post<{ refund: unknown; payment: PaymentDetail }>(`/api/businesses/${businessId}/payments/${paymentId}/refund`, data);

/** Pantopus looks at who brought the customer of this sale. The same press twice reads the first question. */
export const askAboutFee = (businessId: string, paymentId: string, data: { reason: string; way: FeeQuestionWay }) =>
  post<{ payment: PaymentDetail }>(`/api/businesses/${businessId}/payments/${paymentId}/fee-question`, data);

// ---- The statement ----

export interface StatementChannel {
  feature: string;
  label: string;
  brought_by: 'pantopus' | 'own';
  rate_pct: number | null;
  sales: number;
  net_paid_cents: number;
  pantopus_fee_cents: number;
  card_fee_cents: number;
  card_fee_included: boolean;
}

/** What a month's mail campaigns cost, or one campaign's part of it. */
export interface StatementMailSpend {
  paid_cents: number;
  /** Unspent budget sent back to the business. */
  refunded_cents: number;
  disputed_cents: number;
  net_cents: number;
  /** What the month's verified reads used, whenever their campaign was paid for. */
  used_cents: number;
  reads: number;
}

/** The month's money at one location; `location_id` null for what names none. Every column adds up to the statement's total. */
export interface StatementLocation {
  location_id: string | null;
  name: string;
  closed: boolean;
  sales: number;
  paid_cents: number;
  refunded_cents: number;
  pantopus_fee_cents: number;
  card_fee_cents: number;
  /** Sales tax that Pantopus collected and sends in. */
  tax_held_cents?: number;
  /** What came back from fees that were corrected in the month; in `yours_cents`. */
  fee_corrected_cents?: number;
  yours_cents: number;
  paid_out_cents: number;
  waiting_cents: number;
  disputed_held_cents: number;
  /** What the business recorded itself: in none of the columns above. */
  recorded_sales: number;
  recorded_cents: number;
}

export interface Statement {
  month: string;
  /** Whose clock the month runs on. Absent from older servers. */
  time_zone?: string;
  adds_up: boolean;
  headline: {
    pantopus_customers: number; pantopus_new: number; pantopus_fee_cents: number; own_fee_cents: number;
    /** What Pantopus kept per customer it brought (absent from older servers). */
    pantopus_fee_per_customer_cents?: number;
  };
  totals: {
    sales: number; customers: number; paid_cents: number; refunded_cents: number; pantopus_fee_cents: number; card_fee_cents: number;
    yours_cents: number; paid_out_cents: number; waiting_cents: number; disputed_held_cents: number; tax_cents: number;
    tips_cents: number; tip_card_fee_cents: number; deal_cents: number; tax_held_cents?: number;
    /** In `yours_cents`. Absent in a month without one. */
    fee_corrected_cents?: number;
  };
  by_channel: StatementChannel[];
  new_from_pantopus: { first_name: string; what: string; on: string; way_in: string; paid_cents: number; fee_cents: number }[];
  payouts: { sent_on: string; cents: number; to: 'payout_account' | 'owner_wallet'; legacy?: boolean }[];
  /** In none of the totals; nothing to show when `campaigns` is empty. Absent from older servers. */
  marketing_spend?: StatementMailSpend & { campaigns: (StatementMailSpend & { campaign_id: string; name: string })[] };
  /** Orders gift cards helped pay: what the cards paid, in none of the totals (it was paid when the card was bought). Absent with none. */
  gift_card_orders?: { orders: number; paid_cents: number; tax_cents: number; tips_cents: number };
  /** Fees that Pantopus corrected in this month, of sales of any month. Absent with none. */
  fee_corrections?: { payment_id: string; on: string; sold_on: string; what: string; cents: number; payout: 'paid_out' | 'waiting' | 'disputed_held'; location?: string }[];
  /** "Yours" less the month's mail campaigns; may be negative. */
  net_after_marketing_cents?: number;
  /** Paid to the business directly and recorded by it: no fee, and in none of the totals. Absent with none. */
  recorded_by_you?: {
    label: string; sales: number; paid_cents: number; tax_cents: number;
    list: { order_id: string; on: string; what: string; customer: string; paid_cents: number; tax_cents: number; location?: string }[];
  };
  /** Absent for a business that never had a second location. */
  by_location?: StatementLocation[];
  /** The month is over and its comparison can be asked for (getClosedMonth). */
  closed_month_report?: boolean;
}

/** A month that is over, by product and location. `report` is null when it can't be shown; the server never says why. */
export interface ClosedMonth {
  month: string;
  min_distinct_customers: number;
  report: {
    payments: number;
    after_refunds_and_fees_cents: number;
    by_location: { name: string; payments: number; after_refunds_and_fees_cents: number;
      by_product: { label: string; payments: number; after_refunds_and_fees_cents: number }[] }[];
    visits: number;
    visits_by_status: { label: string; visits: number }[];
    confirmed_requests: number;
  } | null;
}

export const getStatement = (businessId: string, month?: string) =>
  get<Statement>(`/api/businesses/${businessId}/statement`, month ? { month } : undefined);

export const getClosedMonth = (businessId: string, month: string) =>
  get<ClosedMonth>(`/api/businesses/${businessId}/statement/comparison`, { month });

/** The statement's CSV address (served with the person's session cookie through the web's /api proxy). */
export const statementCsvPath = (businessId: string, month: string) =>
  `/api/businesses/${businessId}/statement.csv?month=${encodeURIComponent(month)}`;

// ---- People you know ----

export interface Customer {
  user_id: string;
  first_name: string;
  first_met: string | null;
  first_feature: string;
  way_in: string | null;
  /** How they first came, in words ("the map", "your invoice"); absent from older servers. */
  way_text?: string | null;
  brought_by: 'pantopus' | 'own';
  paid_count: number;
  /** Money (Wave F, F-INV-4): left out for a team member without finance.view. */
  paid_cents?: number;
  paid_text?: string;
  last_activity: string | null;
  last_feature: string;
  last_text: string;
  can_invoice: boolean;
  /** The team's own words for this person (Wave F): at most five short tags, and a private note. */
  tags?: string[];
  private_note?: string | null;
  note_updated_at?: string | null;
}

export type CustomerFilter = 'all' | 'new' | 'pantopus' | 'own' | 'repeat';

export interface CustomerList {
  customers: Customer[];
  next_cursor: string | null;
  counts: Record<CustomerFilter, number>;
  /** The tags this business has used, for its filter chips (Wave F); absent from older servers. */
  tags_used?: string[];
  /** What this member may do here (Wave F): see money (finance.view), and write the team's tags and note. */
  can_view_finance?: boolean;
  can_edit_notes?: boolean;
}

export const listCustomers = (businessId: string, params?: { q?: string; filter?: CustomerFilter; tag?: string; cursor?: string; limit?: number }) =>
  get<CustomerList>(`/api/businesses/${businessId}/customers`, params);

/** Tags a team can pick from (spec §4.2.4); any other short tag is allowed too. */
export const CUSTOMER_TAG_PRESETS = ['Regular', 'VIP', 'Morning', 'Weekend', 'Commercial', 'Follow up'] as const;
export const CUSTOMER_TAG_LIMIT = 5;
export const CUSTOMER_TAG_MAX_LENGTH = 24;
export const CUSTOMER_NOTE_MAX_LENGTH = 500;
/** Letters, numbers, spaces and hyphens, starting with a letter or number (the server's rule). */
export const CUSTOMER_TAG_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} -]*$/u;

export interface CustomerMetaInput {
  tags?: string[];
  /** null or "" clears it. */
  private_note?: string | null;
}

export interface CustomerMeta {
  tags: string[];
  private_note: string | null;
  note_updated_at?: string | null;
}

/** Save the team's tags and private note on one customer (insights.view and inbox.reply, or owner/admin). */
export const updateCustomerMeta = (businessId: string, userId: string, data: CustomerMetaInput) =>
  patch<CustomerMeta | { customer: CustomerMeta }>(`/api/businesses/${businessId}/customers/${userId}/meta`, data).then(
    (res) => ('customer' in res && res.customer ? res.customer : (res as CustomerMeta)),
  );

export interface CustomerHistoryItem {
  at: string;
  /** invoice, pay_link, booking, package, plan, quote (Wave F) … a later server may add more. */
  kind: string;
  what: string;
  /** Money (Wave F, F-INV-4): left out for a team member without finance.view. */
  amount_cents?: number | null;
  amount_text?: string | null;
  tip_cents?: number;
  refunded_cents?: number;
  status: string;
  payment_id: string | null;
  invoice_id?: string | null;
  booking_id?: string | null;
  /** A quote's id and the conversation it was sent in (Wave F). */
  quote_id?: string | null;
  chat_room_id?: string | null;
}

export const getCustomerHistory = (businessId: string, userId: string) =>
  get<{ customer: Customer; history: CustomerHistoryItem[] }>(`/api/businesses/${businessId}/customers/${userId}/history`);

// ---- Paying (the customer) ----

/** The coupon field of a quote or pay body: left out entirely when no coupon is used. */
const coupon = (offerRedemptionId?: string | null) => (offerRedemptionId ? { offer_redemption_id: offerRedemptionId } : {});

export const getInvoiceToPay = (invoiceId: string) =>
  get<{ invoice: Record<string, unknown>; pay: Quote | null }>(`/api/businesses/invoices/${invoiceId}`);
/**
 * `offerRedemptionId` (here and on the pay-link and counter calls below): a clipped mail coupon to take off the payment
 * (Wave E; `mailCoupons.clipOffer` answers its id). Refusals: 404 COUPON_NOT_FOUND, 409 COUPON_OTHER_BUSINESS |
 * ALREADY_REDEEMED | COUPON_IN_USE | COUPON_IN_STORE_ONLY | COUPON_NOT_APPLICABLE, 410 COUPON_EXPIRED,
 * 422 COUPON_MIN_PURCHASE | COUPON_NOT_APPLICABLE | COUPON_COVERS_SALE. A quote holds nothing; paying holds the coupon
 * for ten minutes, and `mailCoupons.releaseOffer` lets it go when the payer backs out.
 */
export const quoteInvoice = (invoiceId: string, tipCents: number, offerRedemptionId?: string | null) =>
  post<{ pay: Quote }>(`/api/businesses/invoices/${invoiceId}/quote`, { tip_cents: tipCents, ...coupon(offerRedemptionId) });
export const payInvoice = (invoiceId: string, tipCents: number, expectedTotalCents: number, offerRedemptionId?: string | null) =>
  post<PaymentSheet>(`/api/businesses/invoices/${invoiceId}/pay`, { tip_cents: tipCents, expected_total_cents: expectedTotalCents, ...coupon(offerRedemptionId) });
export const confirmInvoice = (invoiceId: string) =>
  post<{ invoice: Record<string, unknown>; paid_screen?: PaidScreen }>(`/api/businesses/invoices/${invoiceId}/confirm`, {});

export interface PayLinkPreview {
  business: { name: string; username: string | null; logo_url: string | null; verified: boolean; place: string | null };
  line_items: { description: string; quantity: number; amount_cents: number; amount_text: string }[];
  subtotal_cents: number;
  subtotal_text: string;
  tax_cents: number;
  tax_text: string | null;
  /** Before any tip: the subtotal and its tax. */
  total_cents: number;
  total_text: string;
  tips_on: boolean;
  memo: string | null;
  due_date: string | null;
  status: 'open' | 'paid' | 'void' | 'unavailable';
  /** Void because all that was paid was refunded, not because the business called it off. */
  refunded?: boolean;
  sign_in_required?: boolean;
  /** Signed out: whether they can pay without an account (guestCheckout.ts). */
  guest_checkout?: { available: boolean };
  pay?: Quote;
  checkout?: { state: 'available' | 'held_by_someone_else' | 'own_business'; text?: string };
  paid_screen?: PaidScreen;
  /** A Crew Day's link: every house on the street pays it, saying which house it is. `closed_text` once nobody can. */
  crew_day?: { closed_text?: string };
}

/** Which house pays on a Crew Day's link. The same `client_request_id` is the same payment; another house needs another. */
export interface CrewDayHouse { house: string; client_request_id: string }

export const getPayLink = (token: string) => get<PayLinkPreview>(`/api/pay-links/${encodeURIComponent(token)}`);
export const claimPayLink = (token: string) =>
  post<{ hold_until: string; preview: PayLinkPreview }>(`/api/pay-links/${encodeURIComponent(token)}/claim`, {});
export const quotePayLink = (token: string, tipCents: number, offerRedemptionId?: string | null) =>
  post<{ pay: Quote }>(`/api/pay-links/${encodeURIComponent(token)}/quote`, { tip_cents: tipCents, ...coupon(offerRedemptionId) });
export const payPayLink = (token: string, tipCents: number, expectedTotalCents: number, offerRedemptionId?: string | null, crewDay?: CrewDayHouse) =>
  post<PaymentSheet>(`/api/pay-links/${encodeURIComponent(token)}/pay`, { tip_cents: tipCents, expected_total_cents: expectedTotalCents, ...coupon(offerRedemptionId), ...crewDay });
export const confirmPayLink = (token: string) =>
  post<{ paid_screen: PaidScreen }>(`/api/pay-links/${encodeURIComponent(token)}/confirm`, {});
export const stopPayLinkEmails = (token: string) =>
  post<{ ok: boolean; text: string }>(`/api/pay-links/${encodeURIComponent(token)}/stop-emails`, {});

export interface CounterPage {
  business: { id: string; name: string; username: string | null; logo_url: string | null; verified: boolean; place: string | null };
  open: boolean;
  min_cents: number;
  max_cents: number;
  tips_on: boolean;
  sign_in_required: boolean;
  /** Signed out: whether they can pay without an account (guestCheckout.ts). */
  guest_checkout?: { available: boolean };
  checkout?: { state: 'own_business'; text: string };
}

export const getCounterPage = (username: string) => get<CounterPage>(`/api/pay-links/b/${encodeURIComponent(username)}`);
export const quoteCounter = (businessId: string, amountCents: number, tipCents: number, offerRedemptionId?: string | null, orderId?: string) =>
  post<{ pay: Quote }>(`/api/businesses/${businessId}/counter-pay/quote`, { amount_cents: amountCents, tip_cents: tipCents, ...coupon(offerRedemptionId), ...(orderId ? { order_id: orderId } : {}) });
export const startCounterPay = (businessId: string, data: {
  amount_cents: number;
  tip_cents: number;
  memo?: string | null;
  expected_total_cents: number;
  client_request_id: string;
  /** A clipped mail coupon to take off this payment (Wave E). */
  offer_redemption_id?: string | null;
  /** Their own shop order that is paid at pickup, when they pay from it: `amount_cents` is the order's total. */
  order_id?: string;
}) => post<PaymentSheet>(`/api/businesses/${businessId}/counter-pay`, data);

// ---- Businesses that know me (U1) ----

export interface KnownBusiness {
  business_user_id: string;
  business_name: string;
  username: string | null;
  logo_url: string | null;
  first_met: string | null;
  paid_count: number;
  hidden_at: string | null;
  knows_you_as: string | null;
}

export const getMyBusinesses = () => get<{ businesses: KnownBusiness[]; note: string }>('/api/users/me/businesses');
export const hideMeFrom = (businessUserId: string) =>
  post<{ hidden_at: string; text: string }>(`/api/users/me/businesses/${businessUserId}/hide`, {});
