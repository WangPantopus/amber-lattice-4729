// ============================================================
// MAIL COUPONS (Wave E, E-PR3): a resident's Local Offers (timed reads, clipping, the in-store QR)
// and the business's staff scanner.
// backend/routes/mailOfferCoupons.js, backend/routes/businessCoupons.js.
//
// Every route answers 404 while `business_mail_campaigns` is off (for the resident, or for the business).
// A delivery the caller may not open (not their Home's, or their occupancy is not proven) answers
// 404 OFFER_NOT_FOUND, the same as one that does not exist. Amounts are the server's, in cents.
//
// Using a coupon online: pass `redemption.id` as `offer_redemption_id` to the business payment's
// quote and pay calls in `businessMoney` (invoice, pay-link, counter).
// ============================================================

import { get, post } from '../client';
import type { OfferHours, OfferOrderTarget, OfferPlace, OfferVerification } from './mailCampaigns';

export type { OfferOrderTarget } from './mailCampaigns';

export interface OfferBusiness {
  id: string;
  name: string;
  username: string | null;
  logo_url: string | null;
  verified: boolean;
  /** What the verification is ("Verified business · State license on file"); null for an unverified business. */
  verification: OfferVerification | null;
  /** The page's average stars; null until it has a review. */
  rating: number | null;
  review_count: number;
}

/** The campaign's creative, locked once the campaign is funded. */
export interface OfferCreative {
  version: number;
  format: 'coupon' | 'postcard' | 'customer_note';
  headline: string | null;
  subline: string | null;
  body: string | null;
  hero_image_url: string | null;
  fine_print: string | null;
  cta_label: string | null;
  cta_url: string | null;
  /** "25% OFF", "$5 OFF", "FREE COOKIE", "BOGO"; null for a piece with no coupon. */
  discount_label: string | null;
  discount_type: 'percentage' | 'fixed' | 'free_item' | 'bogo' | null;
  /** The percentage, for a percentage coupon; null otherwise. */
  discount_value: number | null;
  /** The amount off in cents, for an amount-off coupon; null otherwise. */
  discount_value_cents: number | null;
  /** The item a free-item or two-for-one coupon is for. */
  item_label: string | null;
  min_purchase_cents: number;
  max_discount_cents: number | null;
  /** Where the coupon can be used; null for a piece with no coupon. */
  redemption_mode: 'order' | 'qr' | 'both' | null;
  order_target: OfferOrderTarget | null;
}

/** The home's coupon for an offer (one per home per campaign). */
export interface OfferRedemptionView {
  /** Pass this as `offer_redemption_id` to a business checkout. */
  id: string;
  status: 'clipped' | 'reserved' | 'redeemed' | 'expired' | 'cancelled';
  /** Until when a checkout holds it. Null when nothing does, and while an order that was sent has it: then nobody knows until when. */
  reserved_until: string | null;
  /** Names the hold as it stands. Sent back by "Cancel that checkout", so that a newer checkout is never cancelled for it. */
  reservation_version?: string | null;
  redeemed_at: string | null;
  discount_applied_cents: number | null;
  order_total_cents: number | null;
  where: 'online' | 'in_store' | null;
}

export interface LocalOffer {
  delivery_id: string;
  campaign_id: string;
  /** The Home it came to; null for a note addressed to the person. */
  home_id: string | null;
  status: 'delivered' | 'opened' | 'verified_read' | 'clipped' | 'redeemed' | 'expired';
  deliver_at: string;
  expires_at: string;
  days_left: number;
  opened_at: string | null;
  clipped_at: string | null;
  redeemed_at: string | null;
  /** The coupon's letter in the Vault, once saved there. */
  vault_mail_id: string | null;
  business: OfferBusiness;
  /** Where the business is, as its public page shows it (for Directions); null when it has no published location. */
  place: OfferPlace | null;
  /** From that Home to the business; null for a note. */
  distance_miles: number | null;
  /** "Open · closes 6 PM"; null when the location lists no hours. */
  hours: OfferHours | null;
  creative: OfferCreative;
  /** Null until someone in the home clips it. */
  redemption: OfferRedemptionView | null;
  /** "Why am I seeing this?", in the server's words. Absent from a server from before it. */
  why?: { text: string; privacy: string } | null;
  /** What this home said about it; the business never sees it. */
  feedback?: OfferSay | null;
  /** What it may say ("Is this useful?"); empty for a note. */
  feedback_choices?: Array<{ key: OfferSay; label: string }>;
}

export type OfferSay = 'useful' | 'not_for_me' | 'already_customer' | 'fewer' | (string & {});

/** An error body from these routes. */
export interface CouponError {
  error: string;
  code: string;
  /** With 409 ALREADY_REDEEMED: when it was used. */
  redeemed_at?: string;
  /** With 409 COUPON_IN_USE: when the other checkout's hold ends. */
  reserved_until?: string;
  field?: string;
  /** At the counter: what the screen says, the same on every app. */
  refusal?: CounterRefusal;
}

/** Why the counter can't take a coupon, in the server's words. */
export interface CounterRefusal {
  /** `min_purchase` goes back to the amount, `in_checkout` looks the same code up again, and any other to a new scan. */
  kind: 'redeemed' | 'expired' | 'min_purchase' | 'in_checkout' | 'online_only' | 'code_over' | 'cancelled' | 'not_found' | (string & {});
  title: string;
  body: string;
  button: string;
}

// ---- The resident ----

/** A line of "Your savings". */
export interface SavingsRow { label: string; value: string; sub: string | null; username?: string | null }

/** "Your savings", written by the server; the person's own, never the household's or a business's. */
export interface SavingsPage {
  version: number;
  /** The one row on the shelf that leads here ("You saved $86.40 this year"); null until something was saved. */
  line: string | null;
  year: { label: string; text: string; good: boolean; tiles: Array<{ label: string; value: string; tone: string }> } | null;
  empty: { title: string; body: string; button: string | null } | null;
  ready: Array<{ delivery_id: string; title: string; business: string; ends_text: string; soon: boolean }>;
  sources: SavingsRow[];
  places: SavingsRow[];
  get: { home_id: string; rows: SavingsRow[]; button: string } | null;
  off: { home_id: string; title: string; body: string; button: string } | null;
}

export const getSavings = () => get<{ page: SavingsPage }>('/api/mailbox/v2/offers/savings');

/** What this home thinks of an offer. `removed`: it left the shelf. Show `text`. */
export const sayAboutOffer = (deliveryId: string, what: OfferSay) =>
  post<{ feedback: OfferSay; text: string; removed: boolean }>(`/api/mailbox/v2/offers/${deliveryId}/feedback`, { what });

/** 410 OFFER_EXPIRED is not raised here: an expired offer is answered with status 'expired'. */
export const getOffer = (deliveryId: string) => get<{ offer: LocalOffer }>(`/api/mailbox/v2/offers/${deliveryId}`);

export interface OfferReadStart {
  session_id: string;
  /** Send back with every heartbeat and the close. Keep it in memory only. */
  session_nonce: string;
  started_at: string;
  /** Send the first heartbeat no sooner than this (4000). */
  heartbeat_after_ms: number;
  /** A read counts from this much foreground time (8000). */
  verified_after_ms: number;
  /** True only where paid reads are on for the reader and this home has not had this campaign's read verified. */
  earn_eligible: boolean;
  earn_reward_cents: number;
  offer: LocalOffer;
}

/** Opens a timed read and marks the delivery opened. 404 OFFER_NOT_FOUND, 410 OFFER_EXPIRED. */
export const startOfferRead = (deliveryId: string, body: { device_id?: string | null; platform?: 'web' | 'ios' | 'android' | null } = {}) =>
  post<OfferReadStart>(`/api/mailbox/v2/offers/${deliveryId}/read/start`, body);

export interface OfferReadHeartbeat {
  /** False for a heartbeat sent in the session's first four seconds; `retry_after_ms` says when to send it. */
  counted: boolean;
  heartbeat_count: number;
  retry_after_ms?: number;
}

/** "Still on screen, in the foreground." 403 READ_SESSION_INVALID, 404 READ_SESSION_NOT_FOUND. */
export const heartbeatOfferRead = (deliveryId: string, body: { session_id: string; session_nonce: string }) =>
  post<OfferReadHeartbeat>(`/api/mailbox/v2/offers/${deliveryId}/read/heartbeat`, body);

export interface OfferReadClose {
  /** The server's verdict: at least 8 seconds by its own clock and by `active_time_ms`, with a heartbeat. */
  verified: boolean;
  verified_dwell_ms: number;
  /** Why it was not verified: 'too_short', 'no_heartbeat', 'already_closed', or the database's own reason. */
  reason: string | null;
  /** True when this read took one read slot of the campaign's budget (once per home). */
  slot_reserved: boolean;
  /** The home's pending reward, where paid reads are on: 'verified' clears in 48 hours, 'under_review' waits for review. */
  earn: { status: string; amount_cents: number } | null;
}

export const closeOfferRead = (deliveryId: string, body: { session_id: string; session_nonce: string; active_time_ms: number }) =>
  post<OfferReadClose>(`/api/mailbox/v2/offers/${deliveryId}/read/close`, body);

export interface OfferClip {
  offer: LocalOffer;
  redemption: OfferRedemptionView;
  vault_mail_id: string | null;
}

/**
 * Clips the coupon for the reader's home (a second clip answers the same coupon). `save_to_vault` also files it in the
 * Vault's "Local Offers" folder. 409 NOT_A_COUPON, 409 COUPON_ALREADY_HELD, 410 OFFER_EXPIRED.
 */
export const clipOffer = (deliveryId: string, body: { save_to_vault?: boolean } = {}) =>
  post<OfferClip>(`/api/mailbox/v2/offers/${deliveryId}/clip`, body);

export interface OfferQr {
  /** `ptp:cpn:v1:<redemption id>:<expiry>:<signature>`: draw this as the QR. */
  qr_payload: string;
  expires_at: string;
  /** Ask again after this many seconds while the screen stays open (240). */
  refresh_after_seconds: number;
  /** "BO-7K9M-2P4X": what the cashier can type instead. */
  manual_code: string;
  redemption_id: string;
  single_use: true;
  business: { id: string; name: string };
}

/**
 * The in-store QR (clips the coupon if nobody has). 409 COUPON_ONLINE_ONLY, 409 ALREADY_REDEEMED (with `redeemed_at`),
 * 409 COUPON_IN_USE (a checkout holds it), 410 OFFER_EXPIRED.
 */
export const getOfferQr = (deliveryId: string) => get<OfferQr>(`/api/mailbox/v2/offers/${deliveryId}/qr`);

/**
 * Calls off the checkout holding the coupon (the payer backed out): its unfinished payment is let go and the coupon is
 * usable again. `released` is false when nothing held it. 409 COUPON_IN_USE (another household member's checkout),
 * 409 PAYMENT_IN_PROGRESS (the payment is already being taken). With `expectedVersion`, the hold on screen: 409
 * COUPON_HOLD_CHANGED when it is another by now. Read the offer again then; never send it again by itself.
 */
export const releaseOffer = (deliveryId: string, expectedVersion?: string) =>
  post<{ released: boolean; redemption: OfferRedemptionView }>(`/api/mailbox/v2/offers/${deliveryId}/release`,
    expectedVersion ? { expected_reservation_version: expectedVersion } : {});

export interface OfferPreview {
  /** Pass this as `offer_redemption_id` to the checkout. */
  offer_redemption_id: string;
  label: string;
  subtotal_cents: number;
  discount_cents: number;
  discount_text: string;
  net_cents: number;
  net_text: string;
  /** The tax sent, in proportion to the net sale. */
  tax_cents: number;
  total_cents: number;
  total_text: string;
  /**
   * Sent when the request named a service (`page_slug`, `event_type_slug`) this coupon can book: what that booking
   * charges now and after and gives back with the coupon on it, in place of the service's own for its full price.
   */
  booking?: {
    pay_now_cents: number | null;
    pay_now_text: string | null;
    balance_cents: number | null;
    balance_text: string | null;
    refund_text: string | null;
  };
}

/**
 * What the home's clipped coupon takes off a sale of `subtotal_cents`, for a checkout that has no quote of its own (a
 * booking: send the service's price, and its page and service slugs for `booking`, with what was added to it). Nothing is held. 404 COUPON_NOT_CLIPPED, and the checkout refusals:
 * 409 ALREADY_REDEEMED | COUPON_IN_USE | COUPON_IN_STORE_ONLY, 410 COUPON_EXPIRED, 422 COUPON_MIN_PURCHASE |
 * COUPON_NOT_APPLICABLE | COUPON_COVERS_SALE.
 */
export const previewOffer = (
  deliveryId: string,
  body: { subtotal_cents: number; tax_cents?: number; page_slug?: string; event_type_slug?: string; add_on_ids?: string[] },
) =>
  post<OfferPreview>(`/api/mailbox/v2/offers/${deliveryId}/preview`, body);

// ---- What a home did with a piece, for the business's totals ----
// Fire and forget: nothing on screen waits for these, and a failure is never shown.

/** Pieces that were on screen on the open shelf (at least half of each, for a second). Up to 40 at a time. */
export const offersSeen = (deliveryIds: string[]) => post<void>('/api/mailbox/v2/offers/seen', { delivery_ids: deliveryIds });

export type OfferTap = 'directions' | 'profile' | 'website' | 'order';

/** Something on an opened offer was tapped. */
export const offerTapped = (deliveryId: string, what: OfferTap) => post<void>(`/api/mailbox/v2/offers/${deliveryId}/tap`, { what });

/** Tells the others at home about an offer, once for each offer; `text` says who heard. 409 NOT_A_HOME_OFFER for a note. */
export const shareOffer = (deliveryId: string) =>
  post<{ shared_with: number; text: string }>(`/api/mailbox/v2/offers/${deliveryId}/share`, {});

// ---- The staff scanner (ads.view, finance.view or inbox.reply) ----

/** Exactly one of `qr_payload` (the scanned QR) and `code` (typed; dashes, spaces and case do not matter). */
export type CouponScanBody = ({ qr_payload: string; code?: never } | { code: string; qr_payload?: never }) & {
  /** The sale it is used on, when the cashier enters it: the discount is worked out from it. */
  receipt_subtotal_cents?: number | null;
};

export interface ScannedCoupon {
  redemption_id: string;
  state: 'valid' | 'redeemed' | 'expired' | 'cancelled' | 'in_checkout' | 'online_only';
  /** "Valid · Single-use", "Already redeemed", "Expired", ... */
  state_text: string;
  offer: {
    name: string;
    discount_label: string | null;
    discount_type: OfferCreative['discount_type'];
    min_purchase_cents: number;
    min_purchase_text: string | null;
    expires_at: string;
  };
  redeemed_at: string | null;
  /** Present when `receipt_subtotal_cents` was sent and the coupon is a percentage or an amount off. */
  discount:
    | { ok: true; subtotal_cents: number; discount_cents: number; discount_text: string; net_cents: number; net_text: string }
    | { ok: false; code: string; text: string; refusal?: CounterRefusal | null }
    | null;
  /** Why it can't be used, for any state but 'valid' (absent from an older server). */
  refusal?: CounterRefusal | null;
  /** Up to three amounts to tap in place of typing: what this business usually sells for. Empty until it has ten sales. */
  usual_amounts_cents?: number[];
}

/**
 * What a scanned or typed coupon is; nothing is written. 400 COUPON_CODE_INVALID (not a Pantopus code, or forged),
 * 410 QR_EXPIRED (the customer shows it again), 404 COUPON_NOT_FOUND (none, or another business's).
 */
export const verifyCoupon = (businessId: string, body: CouponScanBody) =>
  post<{ coupon: ScannedCoupon }>(`/api/businesses/${businessId}/coupons/verify-qr`, body);

export interface CouponRedeemed {
  redeemed: true;
  redemption_id: string;
  redeemed_at: string;
  /** Null when no receipt subtotal was entered, or for a free-item or two-for-one coupon (it names no price). */
  discount_cents: number | null;
  discount_text: string | null;
  /** "Redeemed · $6.12 off" */
  headline: string;
  offer: ScannedCoupon['offer'];
  business: { id: string; name: string };
}

/**
 * Uses the coupon up, once. The verify refusals, and: 409 ALREADY_REDEEMED with `redeemed_at`, 409 COUPON_IN_USE,
 * 409 COUPON_NOT_VALID, 410 COUPON_EXPIRED, 422 COUPON_MIN_PURCHASE | COUPON_NOT_APPLICABLE (field receipt_subtotal_cents).
 */
export const redeemCoupon = (businessId: string, body: CouponScanBody) =>
  post<CouponRedeemed>(`/api/businesses/${businessId}/coupons/redeem`, body);

// ---- Saved coupons outside Mail (Phase A): backend/routes/savedCoupons.js. Works with the Mail tab off. ----

export interface SavedCoupon {
  /** Pass this as `offer_redemption_id` to a business checkout. */
  offer_redemption_id: string;
  /** For `releaseOffer` when the payer backs out, and `previewOffer` for a booking. */
  delivery_id: string;
  status: 'ready' | 'in_use' | 'used' | 'expired' | (string & {});
  status_text: string;
  label: string;
  headline: string | null;
  fine_print: string | null;
  min_purchase_cents: number;
  min_purchase_text: string | null;
  where: 'online' | 'in_store' | 'both' | (string & {});
  where_text: string;
  /** "BO-7K9M-2P4X"; null unless it is ready. */
  code: string | null;
  expires_at: string;
  used_at: string | null;
  business: { id: string; name: string; username: string | null; logo_url: string | null; verified: boolean };
}

/** The coupons this person or their household saved, ready ones first. Empty while mail campaigns are off for them. */
export const listSaved = (params: { business_id?: string; usable?: 1 } = {}) =>
  get<{ coupons: SavedCoupon[] }>('/api/me/coupons', params);
