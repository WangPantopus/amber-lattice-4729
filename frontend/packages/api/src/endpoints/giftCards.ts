// ============================================================
// GIFT CARDS FOR ONE BUSINESS (Phase C1): bought on its page, claimed with a code from an email, spent on its orders.
// backend/routes/businessGiftCards.js.
//
//  - Off unless the server has them on for the caller: every route then answers 404, and every key of theirs is absent
//    (`gift_cards` on the public page, `gift_card` in an order's preview). Nothing of them is drawn.
//  - The whole code is in the email and nowhere else: no answer carries it. It goes in a request's body, never in an
//    address, a query, a log or this browser's storage.
//  - On an order a gift card is a way to pay: it changes no price and no tax (storefrontOrders: `gift_card_id`,
//    `gift_card_code`).
// ============================================================

import { get, post, put } from '../client';
import type { OrderPaymentSheet, OrderWayIn } from './storefrontOrders';

/** `gift_cards` on a business's public page. */
export interface GiftCardOffer {
  available: boolean;
  min_cents: number;
  max_cents: number;
  preset_cents: number[];
  /** What it can pay for, and what comes back on it: the server's sentences, the same in both apps. */
  works_text?: string;
  back_text?: string;
}

/** The person's reminder when one of their gift cards gets low: off until they turn it on. Its words are the server's. */
export interface LowBalanceReminder {
  on: boolean;
  title: string;
  text: string;
}

export interface MyGiftCards {
  gift_cards: GiftCard[];
  /** Where the cards work and what comes back on them. */
  about_text?: string;
  /** Null when the server couldn't read it just now. */
  low_balance?: LowBalanceReminder | null;
}

export interface GiftCard {
  id: string;
  business: { id: string; username: string | null; name: string; logo_url: string | null };
  /** "PNT-••••-••••-7K2M" */
  code_masked: string;
  last4: string;
  initial_cents: number;
  initial_text: string;
  balance_cents: number;
  balance_text: string;
  status: 'pending_payment' | 'active' | 'depleted' | (string & {});
  recipient_name: string | null;
  personal_note: string | null;
  /** Who gave it: a first name. */
  from_name: string | null;
  claimed_at: string | null;
  created_at: string;
  /** In a person's own list, in words: an order nobody has accepted yet holds part of it, or its business takes no gift cards now. */
  held_note?: string | null;
}

export interface GiftCardPurchase {
  gift_card: GiftCard;
  payment: OrderPaymentSheet;
  amount_cents: number;
  amount_text: string;
  platform_buyer_fee_cents: number;
  guest_receipt_token: string | null;
}

const PUBLIC_PAGE = { stayOnUnauthorized: true };

/**
 * Signed in or not. The same `client_request_id` answers the same purchase. 400 VALIDATION (`field`) | OWN_BUSINESS,
 * 403 BLOCKED, 409 BUSINESS_CANNOT_RECEIVE, 503 GIFT_CARDS_UNAVAILABLE.
 */
export const buyGiftCard = (businessId: string, data: {
  amount_cents: number;
  client_request_id: string;
  /** Where the code goes; the buyer's own email without one. */
  recipient_email?: string | null;
  recipient_name?: string | null;
  personal_note?: string | null;
  guest_email?: string | null;
  guest_name?: string | null;
  guest_request_id?: string | null;
  /** What brought the buyer to the business's page, as an order says it. */
  way_in?: OrderWayIn | null;
}) => post<GiftCardPurchase>(`/api/businesses/${encodeURIComponent(businessId)}/gift-cards`, data, PUBLIC_PAGE);

/**
 * The server asks Stripe whether the card was charged; the code is then emailed. Only for whoever paid: their sign-in,
 * or a guest's `guestReceiptToken` (their purchase's `guest_receipt_token`). The card comes back as it was bought (its
 * whole amount), whatever its holder has spent since. 404 for anyone else, 409 PAYMENT_NOT_AUTHORIZED: not yet.
 */
export const confirmGiftCard = (giftCardId: string, guestReceiptToken?: string | null) =>
  post<{ gift_card: GiftCard }>(`/api/gift-cards/${encodeURIComponent(giftCardId)}/confirm`,
    guestReceiptToken ? { guest_receipt_token: guestReceiptToken } : {}, PUBLIC_PAGE);

/** 400 VALIDATION (not a code's shape), 404 GIFT_CARD_NOT_FOUND, 429 RATE_LIMITED. */
export const claimGiftCard = (code: string) =>
  post<{ gift_card: GiftCard; already_claimed: boolean }>('/api/gift-cards/claim', { code });

/** The cards this person claimed, those with money left first. 404 while gift cards are off for them. */
export const listMyGiftCards = () => get<MyGiftCards>('/api/gift-cards/mine');

/** Turns the reminder on or off, for every gift card of this person. */
export const setLowBalanceReminder = (on: boolean) => put<{ low_balance: LowBalanceReminder }>('/api/gift-cards/low-balance', { on });
