// ============================================================
// PAYING A BUSINESS WITHOUT AN ACCOUNT, and saving the purchase to one later (Phase A): pay-links, the counter, paid
// bookings (publicBooking.ts), session packages and paid plan spots. backend/services/guestCheckout.js.
//
//  - Show the guest form only where the page's read says `guest_checkout.available`.
//  - Make one `client_request_id` (UUID) per checkout and send the same one again for a retry, another tip or a reload: the
//    server answers the same purchase.
//  - `guest_receipt_token` and `claim_token` go only in a request body (a PDF: in a header). Never in an address, a log or
//    analytics.
// ============================================================

import { apiRequest, post } from '../client';
import type { PaidScreen, PaymentSheet, Quote } from './businessMoney';

/** Whether someone without an account can pay here now. */
export interface GuestCheckoutOffer { available: boolean }

export interface GuestDetails {
  guest_email: string;
  guest_name?: string | null;
  client_request_id: string;
}

/** A guest's payment sheet: no saved cards, and the token that confirms the payment and reopens its receipt. */
export type GuestPaymentSheet = PaymentSheet & { guest_receipt_token: string; hold_until?: string | null };

/** What a paid guest is given to save the purchase to an account (24 hours). */
export interface GuestClaim { claim_token: string; claim_expires_at: string }
export interface GuestPaid extends GuestClaim { paid_screen: PaidScreen }

const PUBLIC_PAGE = { stayOnUnauthorized: true };
const link = (token: string) => `/api/pay-links/${encodeURIComponent(token)}`;
const counter = (username: string) => `/api/pay-links/b/${encodeURIComponent(username)}/guest-counter-pay`;
const plan = (planId: string) => `/api/public/plans/${encodeURIComponent(planId)}/spots`;

// ---- Pay-links (read the link with businessMoney.getPayLink; quote it with businessMoney.quotePayLink) ----

export const payLink = (token: string, data: GuestDetails & { tip_cents: number; expected_total_cents: number; /** On a Crew Day's link: which house. */ house?: string }) =>
  post<GuestPaymentSheet>(`${link(token)}/pay`, data, PUBLIC_PAGE);
export const confirmLink = (token: string, guestReceiptToken: string) =>
  post<GuestPaid>(`${link(token)}/confirm`, { guest_receipt_token: guestReceiptToken }, PUBLIC_PAGE);

// ---- The counter (read it with businessMoney.getCounterPage) ----

export const quoteCounter = (username: string, amountCents: number, tipCents: number) =>
  post<{ pay: Quote }>(`${counter(username)}/quote`, { amount_cents: amountCents, tip_cents: tipCents }, PUBLIC_PAGE);
export const payCounter = (username: string, data: GuestDetails & {
  amount_cents: number; tip_cents: number; memo?: string | null; expected_total_cents?: number;
}) => post<GuestPaymentSheet & { invoice_id: string }>(counter(username), data, PUBLIC_PAGE);
export const confirmCounter = (username: string, guestReceiptToken: string) =>
  post<GuestPaid>(`${counter(username)}/confirm`, { guest_receipt_token: guestReceiptToken }, PUBLIC_PAGE);

// ---- Session packages ----

export interface GuestPackageCredit { id: string; package_id: string; total: number; remaining: number }
export const buyPackage = (packageId: string, data: GuestDetails & { way_in?: string; /** The price on the screen; 409 PRICE_CHANGED otherwise. */ expected_price_cents?: number }) =>
  post<{ credit: GuestPackageCredit; clientSecret: string; guest_receipt_token: string }>(
    `/api/scheduling/packages/${encodeURIComponent(packageId)}/buy`, data, PUBLIC_PAGE);
export const confirmPackage = (creditId: string, guestReceiptToken: string) =>
  post<{ credit: GuestPackageCredit; paid: true } & GuestClaim>(
    `/api/scheduling/packages/credits/${encodeURIComponent(creditId)}/confirm`, { guest_receipt_token: guestReceiptToken }, PUBLIC_PAGE);

// ---- A paid plan's spots (the plan's public read says `guest_checkout`) ----

export interface GuestSpotsQuote {
  spots: number; each_cents: number; spots_text: string; each_text: string; total_cents: number; total_text: string; group: { text: string } | null; refund_text: string;
}
export interface GuestPlanSpot {
  status: 'in' | 'left';
  text: string;
  paid_text: string | null;
  refunded_cents: number;
  /** What became of a refund that this person's bank sent back; shown under the amount. */
  refund_note?: string | null;
  leave_text: string | null;
  refund_until: string | null;
  starts_at: string;
  ends_at: string | null;
  timezone: string;
  place: { name: string; address: string | null } | null;
}
export interface SpotsWanted { party_size: number; kids_count?: number }
export const quoteSpots = (planId: string, data: SpotsWanted) => post<GuestSpotsQuote>(`${plan(planId)}/quote`, data, PUBLIC_PAGE);
export const paySpots = (planId: string, data: GuestDetails & SpotsWanted & { guest_name: string }) =>
  post<{ payment: Record<string, unknown> & { client_secret: string; publishable_key?: string | null }; hold_expires_at: string; guest_receipt_token: string }>(
    `${plan(planId)}/pay`, data, PUBLIC_PAGE);
export const confirmSpots = (planId: string, guestReceiptToken: string) =>
  post<{ spot: GuestPlanSpot } & GuestClaim>(`${plan(planId)}/confirm`, { guest_receipt_token: guestReceiptToken }, PUBLIC_PAGE);
export const leaveSpots = (planId: string, guestReceiptToken: string) =>
  post<{ spot: GuestPlanSpot }>(`${plan(planId)}/leave`, { guest_receipt_token: guestReceiptToken }, PUBLIC_PAGE);

// ---- The receipt, and saving it to an account ----

export type GuestPurchaseKind = 'invoice' | 'booking' | 'package' | 'plan' | 'order';

export interface GuestReceipt extends Partial<GuestClaim> {
  kind: GuestPurchaseKind;
  id: string;
  /** Already saved to an account: there is no claim_token then. */
  claimed: boolean;
  paid_screen: PaidScreen;
}
export const openReceipt = (guestReceiptToken: string) =>
  post<GuestReceipt>('/api/public/guest-receipt', { guest_receipt_token: guestReceiptToken }, PUBLIC_PAGE);

/** The receipt as a PDF. The token goes in a header, so it stays out of addresses and logs. */
export const receiptPdf = (kind: GuestPurchaseKind, id: string, guestReceiptToken: string) =>
  apiRequest<Blob>('GET', `/api/public/receipts/${kind}/${encodeURIComponent(id)}/receipt.pdf`, undefined, {
    responseType: 'blob', headers: { 'X-Guest-Receipt-Token': guestReceiptToken }, ...PUBLIC_PAGE,
  });

export interface ClaimPreview {
  status: 'open' | 'claimed';
  kind: GuestPurchaseKind;
  /** Null once the business has left Pantopus. */
  business: { name: string; username: string | null; logo_url: string | null } | null;
  /** These three are null for an order that is saved already: only its account sees what it was. */
  amount_text: string | null;
  paid_text: string | null;
  title: string | null;
}
/** What a "Save to Pantopus" link is for, before signing in. */
export const previewClaim = (claimToken: string) => post<ClaimPreview>('/api/public/guest-claim/preview', { claim_token: claimToken }, PUBLIC_PAGE);

export interface ClaimResult {
  ok: true;
  kind: GuestPurchaseKind;
  id: string;
  /** This account had saved it before. */
  already: boolean;
  text: string;
  business: { id: string; name: string; username: string | null } | null;
  link: string;
  review: { eligible: boolean; post: Record<string, string>; prompt: string } | null;
}
/** Saves the purchase to the signed-in account. Safe to send again. */
export const claim = (claimToken: string) => post<ClaimResult>('/api/public/guest-claim', { claim_token: claimToken });
