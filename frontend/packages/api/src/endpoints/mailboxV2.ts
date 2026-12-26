// ============================================================
// MAILBOX V2 ENDPOINTS
// Phase 1: Drawers, routing, packages, earn
// ============================================================

import { get, post } from '../client';
import { patch } from '../client';
import type { CardKind } from './mailbox';
import type { LocalOffersShelf } from './mailCampaigns';

// ============ TYPES ============

export type Drawer = 'personal' | 'home' | 'business' | 'earn';
export type Tab = 'incoming' | 'counter' | 'vault';
export type MailObjectType = 'envelope' | 'postcard' | 'package' | 'booklet' | 'bundle';
export type SenderTrust = 'verified_gov' | 'verified_utility' | 'verified_business' | 'pantopus_user' | 'unknown';
export type Urgency = 'none' | 'due_soon' | 'overdue' | 'time_sensitive';
export type Privacy = 'private_to_person' | 'shared_household' | 'business_team';
export type Lifecycle = 'delivered' | 'opened' | 'filed' | 'shredded' | 'forwarded' | 'claimed' | 'archived';
export type PackageStatus = 'pre_receipt' | 'in_transit' | 'out_for_delivery' | 'delivered' | 'exception';

export interface KeyFact {
  field: string;
  value: string;
  confidence: number;
}

/**
 * Set on a letter that was deleted (restorable until restorable_until) or
 * dismissed for the household; members who could see it can restore it.
 */
export interface MailRemovedInfo {
  action: 'deleted' | 'dismissed';
  at: string | null;
  by_name: string | null;
  restorable_until: string | null;
}

export interface MailItemV2 {
  id: string;
  drawer: Drawer;
  mail_object_type: MailObjectType;
  recipient_user_id?: string;
  recipient_home_id?: string;
  recipient_name?: string;
  recipient_address_id?: string;
  sender_display?: string;
  sender_business_name?: string | null;
  sender_logo_url?: string;
  sender_trust: SenderTrust;
  sender_user_id?: string;
  type: string;
  category?: string;
  urgency: Urgency;
  privacy: Privacy;
  lifecycle: Lifecycle;
  removed?: MailRemovedInfo | null;
  /** Who shredded it, while it can be brought back. */
  deleted_by?: string | null;
  subject?: string;
  content?: string;
  content_format?: 'plain_text' | 'markdown' | 'html';
  preview_text?: string;
  display_title?: string;
  key_facts: KeyFact[] | string;
  attachments?: string[];
  due_date?: string;
  created_at: string;
  opened_at?: string;
  viewed?: boolean;
  archived?: boolean;
  starred?: boolean;
  routing_confidence?: number;
  routing_method?: string;
  // Compose-flow metadata
  object_id?: string;
  mail_type?: string;
  primary_action?: string;
  ack_required?: boolean;
  object_payload?: Record<string, any> | null;
  // Package join
  package?: MailPackage | null;
  timeline?: PackageEvent[];
  // Mail tab build (contract v1, 2026-10-27): what the piece is and how it arrived.
  /** What to draw it as; an unknown value draws as a letter. */
  kind?: MailKind | string;
  /** When it went into the box (morning-round pieces: 7:00 a.m. in their mailbox's time zone). */
  delivered_at?: string;
  /** Arrived on its own, outside the morning round. */
  special_delivery?: boolean;
  /** Sent by Pantopus itself. */
  from_pantopus?: boolean;
  /** The sender's post office town and the date; a null town draws the date only. */
  postmark?: { town: string | null; date: string } | null;
  on_counter?: boolean;
  certified?: boolean;
  bundle_id?: string | null;
  bundle_label?: string | null;
  bundle_item_count?: number | null;
  /** "Pantopus read this for you": made once and kept; null means no note. */
  summary?: { text: string; key_facts: { label: string; value: string }[] } | null;
  /**
   * A coupon saved to the Vault or the receipt of an order paid with one (Wave E): call the row `label` ("Coupon",
   * "Receipt") instead of naming it by `kind`; `delivery_id` opens the live offer. Absent on any other piece.
   */
  local_offer?: { kind: 'coupon' | 'receipt'; label: string; delivery_id: string };
  /** Buttons under Pantopus's own letter, each an address in the app (the owner's week). Absent on any other piece. */
  letter_actions?: { label: string; href: string }[];
  /** Bills from business invoices; the status is read live from the invoice. */
  invoice?: {
    id: string;
    status: 'sent' | 'viewed' | 'paid' | 'void' | 'overdue';
    total_cents: number;
    currency: string;
    due_date: string | null;
    business_name: string | null;
    /** What was refunded of it (absent from older servers): all of it leaves `status` void, part of it paid. */
    state?: 'refunded' | 'partly_refunded' | null;
    paid_at?: string | null;
    refunded_cents?: number;
    refund_note?: string | null;
  } | null;
  /** Detail only: what's in the envelope; fetch a short-lived link per enclosure. */
  enclosures?: { id: string; name: string; mime_type: string; size_bytes: number }[];
  vault_folder_id?: string | null;
  acknowledged_at?: string | null;
  first_opened_at?: string | null;
  sender_address?: string | null;
  page_count?: number | null;
  /** A Christmas card (launch key holiday_cards): its picture, caption and year, and whether it's still sealed. */
  card?: MailCard | null;
  /** A reply to one ("Write back", server key card_replies): the card it answers, on the same picture. */
  card_reply?: MailCardReply | null;
  /** Detail only: this load opened it (the first time). */
  just_opened?: boolean;
}

export type MailKind = 'letter' | 'bill' | 'notice' | 'postcard' | 'booklet' | 'parcel' | 'bundle';

/** A Christmas card on a piece. The apps carry the picture (by `design`) and print the caption, year and postmark. */
export interface MailCard {
  design: string;
  number: number | null;
  caption: string | null;
  paper: string;
  /** The picture's height in px at 960 px wide; null for a design the server doesn't know. */
  height?: number | null;
  holiday: string;
  year: number;
  arrival: string | null;
  /** Sealed until Christmas morning: its note stays on the server until then. */
  sealed_until: string | null;
  sealed: boolean;
  /** The whole verse printed on a Christmas with Jesus Christ picture ("Read the verse"); not while it's sealed. */
  verse?: string | null;
  /** A museum painting's artist, date and museum (HolidayCardDesign.credit); never printed on the card. */
  credit?: string | null;
  /** The sender's signature beside FROM (8.2) on an opened piece and Look it over; null: their typed first name. */
  signature?: { w: number; h: number; strokes: number[][] } | null;
  /** Its public page, /cards/<slug>, and the colour of the cloth it lies on (launch key card_table). */
  slug?: string | null;
  table?: string | null;
  /** The table it opens on (absent from servers before it: decide by number). */
  mood?: 'reverence' | 'santa' | 'nostalgia' | null;
  /** The card's own photo and voice (launch key holiday_card_memories) on an opened piece and Look it over; null while sealed. */
  photo?: {
    file_id: string; width: number | null; height: number | null; alt: string | null; covered: boolean;
    /** A Live Photo's moving part (contract section 13). */
    live?: { file_id: string; mime_type: string | null; duration_ms: number | null } | null;
  } | null;
  voice?: { file_id: string; duration_ms: number | null } | null;
  /** A card that travels (server key card_travel), for the person it went to. Absent: an ordinary card. */
  travel?: CardTravel | null;
  /**
   * A thank-you card (Wave 5, only while the card improvements are on): `kind` 'thank_you', what to call it
   * ("thank-you card"), what prints under its picture ("THANK YOU, 2026", the year it was sent) and its envelope
   * ('cream'). A Christmas card has none of them and is drawn exactly as before.
   */
  kind?: CardKind;
  name?: string;
  strip?: string;
  envelope?: 'cream';
  /**
   * Wave 5: "Send a thank-you card" on a Christmas card the reader received and opened, while they can send one; it
   * opens the send flow at the thank-you shelf with the card's sender chosen.
   */
  send_thank_you?: { label: string; to: { user_id: string; name: string } };
  /**
   * Wave 4.1 (only while the card improvements are on): the reader got it from an email or a link and joined in the
   * last 14 days. While it's on screen no briefing notice or guidance card shows.
   */
  joined_for?: boolean;
  /**
   * Wave 4.2: a photo card's front, its `photo` drawn in this frame with this caption. Null while sealed; absent on a
   * stock card and on list reads (they draw the design's stock picture).
   */
  front?: { frame: 'heirloom' | 'midnight' | 'arch'; style?: string; caption: string | null } | null;
  /**
   * A photo card's own photo, small, for its row and its place on the mantel (only while the card round is on). Absent:
   * the stock picture, as before (a sealed card, a catalog card, the round off).
   */
  front_thumb?: CardFrontThumb | null;
}

/**
 * A photo card's own photo, small, for its row, its place on the mantel and its Sent row (only while the card round is
 * on). Shown: its frame and caption, the stored photo's size, and `url`, the small copy's address on this API, read signed
 * in as the table reads the photo. Covered: a stranger's photo the reader hasn't uncovered on the table, its frame and
 * caption only.
 */
export type CardFrontThumb =
  | { frame: 'heirloom' | 'midnight' | 'arch'; style?: string; caption: string | null; covered: false; file_id: string; width: number; height: number; url: string }
  | { frame: 'heirloom' | 'midnight' | 'arch'; style?: string; caption: string | null; covered: true };

/** A postmark on a travelling card's envelope: the town it left and the day it left it (by the sender's clock). */
export interface CardTravelPostmark {
  town: string;
  /** Two letters; null for "Abroad". */
  state: string | null;
  /** YYYY-MM-DD */
  on: string;
}

/**
 * A travelling card as the person it went to reads it (server key card_travel): the journey's id (its public page is
 * /cards/journey/<journey>), the postmarks on the way to them (oldest first; the first cancels the stamp), the miles
 * and towns so far, and the cards they passed it on to. Say "It came {miles} miles through {towns} towns to reach you."
 * only when `towns >= 2`.
 */
export interface CardTravel {
  journey: string | null;
  hop: number;
  postmarks: CardTravelPostmark[];
  miles: number;
  towns: number;
  places: number;
  places_left: number;
  next_place: number | null;
  passed: {
    place: number; id: string; first_name: string | null; to_name: string | null; by_email: boolean; by_link?: boolean;
    status: string; can_take_back: boolean; take_back_until: string | null;
  }[];
  can_pass_on: boolean;
  pass_on_refusal: { code: string; error: string } | null;
}

/** A reply to a Christmas card on a piece (`card` stays null): the card it answers and that card's picture. Note only. */
export interface MailCardReply {
  card_id: string;
  design: string | null;
  /** A reply to a thank-you card (Wave 5). */
  kind?: CardKind;
  name?: string;
  /** What that card prints under its picture, verbatim; absent on a Christmas card and from older servers. */
  strip?: string;
  number: number | null;
  caption: string | null;
  paper: string;
  height?: number | null;
  slug?: string | null;
  table?: string | null;
  mood?: 'reverence' | 'santa' | 'nostalgia' | null;
  year: number;
  /** The replier's signature beside FROM (detail reads); null: their typed first name. */
  signature?: { w: number; h: number; strokes: number[][] } | null;
  photo: null;
  voice: null;
}

export interface MailPackage {
  id: string;
  mail_id: string;
  carrier?: string;
  tracking_id_masked?: string;
  weight_lbs?: number;
  dimensions_l?: number;
  dimensions_w?: number;
  dimensions_h?: number;
  fragile?: boolean;
  estimated_value?: number;
  eta_earliest?: string;
  eta_latest?: string;
  eta_confidence: 'high' | 'medium' | 'low';
  delivery_photo_url?: string;
  delivery_location_note?: string;
  status: PackageStatus;
  created_at: string;
  updated_at: string;
}

export interface PackageEvent {
  id: string;
  package_id: string;
  status: string;
  location?: string;
  occurred_at: string;
  photo_url?: string;
}

export interface EarnOffer {
  id: string;
  advertiser_id: string;
  business_name: string;
  business_init?: string;
  business_color?: string;
  offer_title: string;
  offer_subtitle?: string;
  offer_code?: string;
  payout_amount: number;
  expires_at?: string;
  status: string;
  // Enriched
  opened?: boolean;
  transaction?: {
    offer_id: string;
    status: string;
    dwell_ms: number;
    amount: number;
  } | null;
}

export interface EarnBalance {
  total: number;
  available: number;
  pending: number;
}

export interface RoutingResult {
  routed: boolean;
  drawer?: Drawer;
  method?: string;
  confidence?: number;
  bestMatchUserId?: string;
  bestMatchName?: string;
}

export interface PendingRouting {
  id: string;
  mail_id: string;
  home_id: string;
  recipient_name_raw: string;
  best_match_user_id?: string;
  best_match_confidence?: number;
  Mail: MailItemV2;
}

export interface MailDaySummary {
  summary: {
    personal: { total: number; bills: number; packages: number; urgent: number };
    home: { total: number; bills: number; packages: number; urgent: number };
    business: { total: number; bills: number; packages: number; urgent: number };
    earn: { offers: number };
  };
  mostUrgentDrawer: Drawer;
}

// ============ DRAWER ENDPOINTS ============

export async function getDrawerMail(drawer: Drawer, params?: {
  tab?: Tab;
  limit?: number;
  offset?: number;
}): Promise<{
  mail: MailItemV2[];
  total: number;
  drawer: Drawer;
  /** The Home drawer's first Incoming page only, and only while `business_mail_campaigns` is on (Wave E). */
  local_offers_shelf?: LocalOffersShelf;
}> {
  return get(`/api/mailbox/v2/drawer/${drawer}`, params);
}

export async function getMailItem(mailId: string): Promise<{ mail: MailItemV2 }> {
  return get(`/api/mailbox/v2/item/${mailId}`);
}

export async function performMailAction(mailId: string, action: string): Promise<{ message: string; action: string }> {
  return post(`/api/mailbox/v2/item/${mailId}/action`, { action });
}

// ============ ROUTING ============

export async function routeMail(mailId: string): Promise<RoutingResult> {
  return post('/api/mailbox/v2/route', { mailId });
}

export async function resolveRouting(data: {
  mailId: string;
  drawer: 'personal' | 'home' | 'business';
  addAlias?: boolean;
  aliasString?: string;
}): Promise<{ message: string; drawer: string }> {
  return post('/api/mailbox/v2/resolve', data);
}

export async function getPendingRouting(): Promise<{ pending: PendingRouting[] }> {
  return get('/api/mailbox/v2/pending');
}

// ============ PACKAGE ============

export async function getPackageDashboard(mailId: string): Promise<{
  package: MailPackage;
  timeline: PackageEvent[];
  sender: { display: string; trust: string } | null;
}> {
  return get(`/api/mailbox/v2/package/${mailId}`);
}

export async function updatePackageStatus(mailId: string, data: {
  status: PackageStatus;
  location?: string;
  photoUrl?: string;
  deliveryLocationNote?: string;
}): Promise<{ message: string; status: string; previousStatus: string }> {
  return patch(`/api/mailbox/v2/package/${mailId}/status`, data);
}

export async function sharePackageEta(mailId: string): Promise<{ message: string; notified: number }> {
  return post(`/api/mailbox/v2/package/${mailId}/share-eta`);
}

export async function createNeighborGig(mailId: string): Promise<{ message: string; gigId: string | null }> {
  return post(`/api/mailbox/v2/package/${mailId}/neighbor-gig`);
}

// ============ EARN ============

export async function getEarnOffers(): Promise<{ offers: EarnOffer[] }> {
  return get('/api/mailbox/v2/earn/offers');
}

export async function getEarnBalance(): Promise<{ balance: EarnBalance }> {
  return get('/api/mailbox/v2/earn/balance');
}

export async function openOffer(offerId: string): Promise<{
  message: string;
  amount?: number;
  status?: string;
  alreadyOpened?: boolean;
  capped?: boolean;
}> {
  return post('/api/mailbox/v2/earn/open', { offerId });
}

export async function closeOffer(offerId: string, dwellMs: number): Promise<{
  consumed: boolean;
  dwellMs: number;
  status: string;
}> {
  return post(`/api/mailbox/v2/earn/close/${offerId}`, { dwellMs });
}

export async function saveOffer(offerId: string): Promise<{ message: string }> {
  return post(`/api/mailbox/v2/earn/save/${offerId}`);
}

export async function revealOfferCode(offerId: string): Promise<{ code: string | null }> {
  return post(`/api/mailbox/v2/earn/reveal/${offerId}`);
}

// ============ EVENT LOGGING ============

export async function logEvent(eventType: string, mailId?: string | null, metadata?: Record<string, unknown>): Promise<{ logged: boolean }> {
  return post('/api/mailbox/v2/event', { eventType, mailId: mailId || null, metadata: metadata || {} });
}

// ============ SUMMARY ============

export async function getMailDaySummary(): Promise<MailDaySummary> {
  return get('/api/mailbox/v2/summary');
}

// ============ SEED (dev) ============

export async function seedTestData(): Promise<{ message: string; mail: number; packages: number; offers: number }> {
  return post('/api/mailbox/v2/seed');
}
