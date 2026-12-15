// ============================================================
// A GUEST'S PURCHASE (Phase A): reopening its receipt, and saving it to an account.
// Two tokens, sent only in a request body or a header, never in a URL we build: `guest_receipt_token` opens the receipt,
// `claim_token` saves the purchase to whoever is signed in.
// ============================================================

import apiClient, { post } from '../client';
import type { PaidScreen } from './businessMoney';

export type GuestPurchaseKind = 'invoice' | 'booking' | 'package' | 'plan_spot';

export interface GuestReceipt {
  kind: GuestPurchaseKind;
  id: string;
  claimed: boolean;
  claim_token?: string;
  claim_expires_at?: string;
  paid_screen: PaidScreen;
}

/** 409 PAYMENT_NOT_COMPLETE, 404 RECEIPT_NOT_FOUND. */
export const openGuestReceipt = (guestReceiptToken: string) =>
  post<GuestReceipt>('/api/public/guest-receipt', { guest_receipt_token: guestReceiptToken });

export interface GuestClaimPreview {
  status: 'open' | 'claimed';
  kind: GuestPurchaseKind;
  business: { name: string; username: string | null; logo_url: string | null };
  amount_text: string | null;
  paid_text: string | null;
  title: string | null;
}

/** What a claim link is for, before signing in. 404 CLAIM_INVALID, 410 CLAIM_EXPIRED. */
export const previewGuestClaim = (claimToken: string) =>
  post<GuestClaimPreview>('/api/public/guest-claim/preview', { claim_token: claimToken });

export interface GuestClaimed {
  ok: true;
  kind: GuestPurchaseKind;
  id: string;
  already: boolean;
  text: string;
  business: { id: string; name: string; username: string | null };
  /** A page of the app. */
  link: string;
  review: { eligible: boolean; post: Record<string, string>; prompt: string | null } | null;
}

/**
 * Saves the purchase to the signed-in account. The same person again answers the same. 409 ALREADY_CLAIMED |
 * PAYMENT_NOT_COMPLETE | ALREADY_IN_PLAN | REFUND_IN_PROGRESS, 410 CLAIM_EXPIRED, 404 CLAIM_INVALID, 400 OWN_BUSINESS.
 */
export const claimGuestPurchase = (claimToken: string) =>
  post<GuestClaimed>('/api/public/guest-claim', { claim_token: claimToken });

/** The receipt as a PDF. The token goes in a header, so it stays out of logs and addresses. */
export async function guestReceiptPdf(kind: GuestPurchaseKind, id: string, guestReceiptToken: string): Promise<Blob> {
  const path = kind === 'plan_spot' ? 'plan' : kind;
  const response = await apiClient.get(`/api/public/receipts/${path}/${encodeURIComponent(id)}/receipt.pdf`, {
    responseType: 'blob', headers: { 'X-Guest-Receipt-Token': guestReceiptToken },
  });
  return response.data as Blob;
}
