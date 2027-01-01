// ============================================================
// MAIL COMPOSE ENDPOINTS
// API layer for the four-moment compose flow.
// Wraps existing and new endpoints behind compose-specific functions.
// ============================================================

import { get, post } from '../client';
import { getFunnelAnonId } from './funnel';
import apiClient from '../client';
import type { Mail } from '@pantopus/types';
import type { MailIntent, InkSelection } from '@pantopus/types';
import type { CardEnvelope, CardFrame, CardKind, CardPhoto, CardSignature, CardTravel, CardVoice, StructuredMailSendPayload } from './mailbox';

// ─── Escrow types ──────────────────────────────────────────

/** A card's front on its link's page: the stock picture, its printed caption, its paper and the cloth it lies on. */
export interface CardLinkFront { design: string; caption: string; paper: string; table: string | null; mood?: 'reverence' | 'santa' | 'nostalgia' | null }

/**
 * The public preview of a letter sent to someone who isn't on Pantopus: who it is from and a short preview,
 * never the letter itself (GET /api/mailbox/claim/:mailId).
 */
export interface EscrowedMailView {
  /** The card improvements of November 28 are on (server env CARD_IMPROVEMENTS). Absent: the page from before them. */
  improved?: boolean;
  mail: {
    id: string;
    senderName: string;
    senderVerified: boolean;
    /** A letter sent as a business names the business, never the person who sent it for the business. */
    senderKind: 'business' | 'person';
    subject: string | null;
    previewText: string | null;
    mailType: string | null;
    outcomeDescription: string | null;
    /** The address or number the letter was sent to, masked (j***@example.com). Empty for a card sent by link: any account can open it. */
    sentTo: string;
    createdAt: string;
    expiresAt: string | null;
    /**
     * A Christmas card: whether it's sealed, and its front (the stock picture the sender picked, as the public
     * /cards/<slug> page draws it), null while it's sealed until Christmas. Never its note, signature, photo or voice.
     */
    card?: { holiday: string; year: number; sealed: boolean; sealed_until?: string | null; front?: CardLinkFront | null;
      /** A thank-you card (Wave 5), or a card for another day. */
      kind?: CardKind; name?: string; strip?: string; envelope?: CardEnvelope;
      by_link?: boolean; guest_open?: boolean; to_name?: string | null;
      /** Made before signing up: `senderName` is the name its sender typed, and it can be reported from its link. */
      guest?: boolean;
      /** Someone signed out can send a card of their own from its public page (server switch CARD_GUEST_SEND). */
      guest_send?: boolean;
      /**
       * A card for another day (`new_year`, `birthday`, …): it opens on its link's page and is never saved to a mailbox.
       * Sealed, its `sealed_until` is when `opens_day` reaches its hour where the reader is; `now` is the server's clock to
       * count down by, and `send` is the page to make its sender one back on, while there is one and it's open.
       */
      web_only?: boolean; now?: string; send?: string; opens_day?: string;
      /** A red envelope: which one (its design), shut or not. What is in it comes only once it's opened. */
      face?: string;
      /** A card that travels (server key card_travel): its envelope's postmarks, the towns and the miles it came. */
      travel?: { postmarks: { town: string; state: string | null; on: string }[]; towns: number; miles: number } } | null;
  };
}

/**
 * The card opened on the browser table before signing in (POST /api/mailbox/claim/:mailId/open): the card, note,
 * signature and (covered) media for an unsealed Christmas card, or only the sealed envelope metadata when sealed.
 */
export interface GuestOpenCardResponse {
  senderName: string;
  toName: string | null;
  mailedOn: string | null;
  note: string;
  card: {
    design: string;
    number?: number | null;
    caption: string | null;
    paper: string;
    table?: string | null;
    mood?: 'reverence' | 'santa' | 'nostalgia' | null;
    year: number;
    sealed: boolean;
    sealed_until?: string | null;
    /** The server's clock, on a card for another day that is still sealed. */
    now?: string;
    verse?: string | null;
    /** A museum painting's artist, date and museum (HolidayCardDesign.credit); never printed on the card. */
    credit?: string | null;
    signature?: CardSignature | null;
    photo?: CardPhoto | null;
    voice?: CardVoice | null;
    travel?: Pick<CardTravel, 'postmarks' | 'miles' | 'towns'> | null;
    /** A photo card's front (Wave 4.2): its `photo` in this frame. */
    front?: { frame: 'heirloom' | 'midnight' | 'arch'; style?: string; caption: string | null } | null;
    /** A thank-you card (Wave 5) or a card for another day: what to call it, what prints under its picture, its envelope. */
    kind?: CardKind; name?: string; strip?: string; envelope?: CardEnvelope;
    /** "We've moved" (`moved`): its sender's new address, a line each, as they typed it. Absent: they left it out. */
    new_address?: string;
    /** A red envelope: the blessing at the head of its slip, by its id (redEnvelopes). */
    blessing?: string;
  };
  journey: string | null;
  by_link: boolean;
  /** Made before signing up: its sender has no account to write back to. */
  guest?: boolean;
}

/** Why a letter's link can't be opened or claimed: the `code` of a claim route's error. */
export type EscrowClaimErrorCode =
  | 'MAIL_LINK_INVALID'
  | 'MAIL_CLAIMED'
  | 'MAIL_EXPIRED'
  | 'MAIL_WITHDRAWN'
  | 'MAIL_OWN_LETTER'
  | 'MAIL_CONTACT_MISMATCH';

export interface ClaimEscrowedMailResponse {
  message: string;
  mail: {
    id: string;
    type: Mail['type'];
    subject: string | null;
    mailType: Mail['mail_type'] | null;
    displayTitle: string | null;
    escrowStatus: 'claimed';
  };
}

// ─── Response types ────────────────────────────────────────

/** Matches the existing sendMail response shape */
export interface SendMailResponse {
  message: string;
  mail: {
    id: string;
    type: Mail['type'];
    subject: string | null;
    mailType?: Mail['mail_type'] | null;
    displayTitle?: string | null;
    previewText?: string | null;
    primaryAction?: Mail['primary_action'] | null;
    actionRequired?: boolean;
    recipientUserId?: string | null;
    recipientHomeId?: string | null;
    addressHomeId?: string | null;
    deliveryTargetType?: 'home' | 'user' | null;
    deliveryTargetId?: string | null;
    attnUserId?: string | null;
    attnLabel?: string | null;
    deliveryVisibility?: 'home_members' | 'attn_only' | 'attn_plus_admins' | null;
    createdAt: string;
  };
}

/** A single recipient search result */
export interface RecipientSearchResult {
  name: string;
  userId: string;
  /** Their handle, as neighbors see it. */
  username?: string | null;
  homeId: string | null;
  /** A housemate's address, or a connection's city and state; null for anyone else. */
  homeAddress?: string | null;
  isVerified: boolean;
  homeMediaUrl: string | null;
  isOnPantopus: boolean;
}

/** Home context for the compose destination step */
export interface HomeContext {
  homeId: string;
  addressDisplay: string;
  householdMemberCount: number;
  homeMediaUrl: string | null;
  privateDeliveryAvailable: boolean;
}

// ─── Endpoints ─────────────────────────────────────────────

/**
 * Send composed mail via POST /api/mailbox/send.
 * Wraps the existing send endpoint with the StructuredMailSendPayload shape.
 */
export async function sendComposedMail(
  payload: StructuredMailSendPayload,
): Promise<SendMailResponse> {
  return post<SendMailResponse>('/api/mailbox/send', payload);
}

/** Whether this person may send letters: only from a verified home. An older server has no such answer (404). */
export async function getLetterSender(): Promise<{ can_send: boolean }> {
  return get<{ can_send: boolean }>('/api/mailbox/compose/sender');
}

/**
 * Search for recipients while composing.
 * Calls GET /api/mailbox/compose/recipients?q=...&homeId=...
 * (Backend endpoint built in P1-04.)
 */
export async function searchRecipients(
  query: string,
  homeId?: string,
  options?: { peopleOnly?: boolean },
): Promise<RecipientSearchResult[]> {
  const params: Record<string, string> = { q: query };
  if (homeId) params.homeId = homeId;
  // People only, no businesses (a Christmas card goes to a person).
  if (options?.peopleOnly) params.people = '1';
  const result = await get<{ recipients: RecipientSearchResult[] }>(
    '/api/mailbox/compose/recipients',
    params,
  );
  return result.recipients;
}

/**
 * Get home context for a recipient's address.
 * Calls GET /api/mailbox/compose/home-context/:homeId
 * (Backend endpoint built in P1-04.)
 */
export async function getRecipientHomeContext(
  homeId: string,
): Promise<HomeContext> {
  return get<HomeContext>(`/api/mailbox/compose/home-context/${homeId}`);
}

/**
 * Request an AI-generated opening line suggestion.
 * Calls POST /api/ai/draft/mail-opening
 * (Backend endpoint built in Phase 2.)
 */
export async function requestAISuggestion(params: {
  intent: MailIntent;
  ink: InkSelection;
  recipientName: string;
  body?: string;
}): Promise<{ suggestion: string }> {
  return post<{ suggestion: string }>('/api/ai/draft/mail-opening', params);
}

/**
 * Upload a voice postscript audio recording.
 * Uses the existing file upload infrastructure (POST /api/files/upload).
 * Returns the URI to attach to the compose state.
 */
export async function uploadVoicePostscript(
  audioBlob: Blob,
): Promise<{ uri: string }> {
  const formData = new FormData();
  const file = new File([audioBlob], 'voice-postscript.webm', {
    type: audioBlob.type || 'audio/webm',
  });
  formData.append('file', file);
  formData.append('file_type', 'voice_postscript');
  formData.append('visibility', 'private');

  const response = await apiClient.post<{
    message: string;
    file: { id: string; url: string };
  }>('/api/files/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });

  return { uri: response.data.file.url };
}

// ─── Escrow Claim Endpoints ─────────────────────────────────

/**
 * Public preview of a letter sent to someone who isn't on Pantopus (no sign-in): the page its emailed link opens.
 * Calls GET /api/mailbox/claim/:mailId?token=...
 */
export async function getEscrowedMailPublic(
  mailId: string,
  token: string,
  /** The reader's time zone: a card for another day opens at midnight there. */
  timeZone?: string,
): Promise<EscrowedMailView> {
  return get<EscrowedMailView>(
    `/api/mailbox/claim/${encodeURIComponent(mailId)}`,
    { token, ...(timeZone ? { tz: timeZone } : {}) },
  );
}

/**
 * Open an unsealed Christmas card on the browser table without signing in (or inspect a sealed card's envelope
 * without revealing its contents). Calls POST /api/mailbox/claim/:mailId/open
 */
export async function openEscrowedCardGuest(
  mailId: string,
  token: string,
  timeZone?: string,
): Promise<GuestOpenCardResponse> {
  return post<GuestOpenCardResponse>(
    `/api/mailbox/claim/${encodeURIComponent(mailId)}/open`,
    { token, ...(timeZone ? { time_zone: timeZone } : {}) },
  );
}

/** A card made on its public page before signing up (POST /api/mailbox/cards/guest). */
export interface GuestCardDraft {
  design: string;
  message: string;
  /** The name its sender signs it with; Pantopus doesn't check it. */
  from_name: string;
  /** The name on the envelope, if any. */
  to_name?: string | null;
  signature?: CardSignature | null;
  time_zone?: string | null;
  /** A card for another day ("new_year"), sealed until that day where the reader is unless `seal` is false. */
  occasion?: string;
  seal?: boolean;
  /** The day it opens ("2027-01-16"), where its sender may choose one (a birthday); none: as soon as its link is sent. */
  opens_day?: string | null;
  /** "We've moved": the new address, as typed. Kept with the note, and shown only once the card is opened. */
  new_address?: string | null;
  /** A card for any occasion: what it's for, in their own words ("Good luck, Mina"), written under its picture. Kept the same way. */
  own_words?: string | null;
  /** A red envelope: the blessing at the head of the note, by its id. Kept the same way. */
  blessing?: string | null;
  /** Its sender's own picture on the front (`design` "photo-card", the file beside it): its frame and the line under it. */
  front?: { frame: CardFrame; caption: string | null };
  /** One per card: a repeat (a double tap, a lost answer) answers the card it made. */
  request_id: string;
}
/** Its short link to share, and `keep`, the sender's own key to take it back, kept only in their browser. */
export interface GuestCardMade { card: { id: string; design: string | null; to_name: string | null; status: string; opens_at?: string | null }; link: string; keep: string }

/**
 * Make a card without an account and get its link. Nothing is emailed or texted to anyone. `picture`: its sender's own, on
 * the front of a card for another day; it goes with the card in one request, so nothing is uploaded before it's sealed.
 */
export async function makeGuestCard(draft: GuestCardDraft, picture: File | null = null): Promise<GuestCardMade> {
  const card = { ...draft, anon_id: getFunnelAnonId() };
  if (!picture) return post<GuestCardMade>('/api/mailbox/cards/guest', card);
  const form = new FormData();
  form.append('card', JSON.stringify(card));
  form.append('photo', picture, 'photo.jpg');
  return post<GuestCardMade>('/api/mailbox/cards/guest', form);
}

/** Take back a card made without an account, from the browser that made it, until someone saves it. */
export async function takeBackGuestCard(cardId: string, keep: string): Promise<{ taken_back: true }> {
  return post<{ taken_back: true }>(`/api/mailbox/cards/guest/${encodeURIComponent(cardId)}/take-back`, { keep });
}

/** "Report this card" on a card made without an account: it closes for everyone with its link, and an admin is told. */
export async function reportGuestCard(mailId: string, token: string): Promise<{ reported: true }> {
  return post<{ reported: true }>(`/api/mailbox/claim/${encodeURIComponent(mailId)}/report`, { token });
}

/**
 * Send a one-time code to the address a letter or card waiting on its link was sent to (a card by link: `email`, which
 * the person types). The answer is the same whether or not the address has an account. Then sign in with
 * auth.signInWithMailCode and claim it. Calls POST /api/mailbox/claim/:mailId/code
 */
export async function sendEscrowCode(
  mailId: string,
  token: string,
  email?: string,
): Promise<{ sent_to: string; minutes: number }> {
  return post<{ sent_to: string; minutes: number }>(
    `/api/mailbox/claim/${encodeURIComponent(mailId)}/code`,
    { token, ...(email ? { email } : {}) },
  );
}

/**
 * Put the letter in the signed-in person's mailbox. Their account's email (or phone number) must be the one the
 * letter was sent to. Calls POST /api/mailbox/claim/:mailId
 */
export async function claimEscrowedMail(
  mailId: string,
  token: string,
): Promise<ClaimEscrowedMailResponse> {
  return post<ClaimEscrowedMailResponse>(
    `/api/mailbox/claim/${encodeURIComponent(mailId)}`,
    { token },
  );
}

/**
 * Withdraw escrowed mail (sender only, before claim).
 * Calls POST /api/mailbox/compose/withdraw/:mailId
 */
export async function withdrawEscrowedMail(
  mailId: string,
): Promise<{ success: boolean; message: string }> {
  return post<{ success: boolean; message: string }>(
    `/api/mailbox/compose/withdraw/${encodeURIComponent(mailId)}`,
  );
}
