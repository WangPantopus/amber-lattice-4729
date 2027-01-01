// ============================================================
// MAIL CAMPAIGNS, LOCAL OFFERS AND HOUSEHOLD OFFER SETTINGS (Wave E, E-PR2)
// backend/routes/mailCampaigns.js, backend/routes/mailOffers.js, backend/routes/homeMailPreferences.js.
// Every route answers 404 unless the FeatureFlag row `business_mail_campaigns` is on for the signed-in person.
// Reach is the server's, k-anonymous: rounded to the nearest ten, and no number at all under 25 homes.
// Funding, pause/resume/end and metrics are in mailCampaignMoney; reading, clipping and the QR are the coupon work's.
// ============================================================

import { get, patch, post } from '../client';
import type { ResultsAction, ResultsAsk, ResultsRow, ResultsTile } from './mailCampaignMoney';

// ---- shared ----

export type CampaignFormat = 'coupon' | 'postcard' | 'customer_note';
export type CampaignAudienceMode = 'radius' | 'zipcodes' | 'own_customers';
export type CampaignAudienceSegment = 'all' | 'new_movers_90d' | 'non_customers' | 'returning_customers';
export type CampaignDiscountType = 'percentage' | 'fixed' | 'free_item' | 'bogo';
export type CampaignRedemptionMode = 'both' | 'online' | 'instore';
export type CampaignRadiusMiles = 0.5 | 1 | 2 | 3 | 5;
export type CampaignStatus =
  | 'draft' | 'funding_pending' | 'funded' | 'scheduled' | 'dispatching' | 'active' | 'paused'
  | 'budget_exhausted' | 'settling' | 'completed' | 'cancelled' | 'disputed';

/**
 * What "Order on Pantopus" opens, as a draft stores it: the counter page ('business_page', no id), a catalog service
 * booked and paid online ('catalog_item', its id), a booking type that is not a catalog service ('event_type') or an
 * order from the business's page with the coupon in the bag ('storefront_order', Wave D, no id).
 * Choose from GET …/mail-campaigns/order-targets: anything else is refused (400 CAMPAIGN_INVALID, field
 * 'offer.order_target').
 */
export type CampaignOrderTargetType = 'business_page' | 'catalog_item' | 'event_type' | 'storefront_order';
export interface CampaignOrderTarget {
  type: CampaignOrderTargetType;
  id?: string | null;
}

/** A booking a coupon opens: POST /api/public/book/:page_slug/:event_type_slug with `offer_redemption_id`. */
export interface OrderTargetBooking {
  event_type_id: string;
  page_slug: string;
  event_type_slug: string;
  price_cents: number;
  /** What is charged when it is booked (a deposit, or the whole price). */
  pay_now_cents: number | null;
  duration_min: number | null;
}

export interface OrderTargetStorefront { business_id: string; username: string; item_id: string | null }

/** One checkout the composer can choose (GET …/mail-campaigns/order-targets), the counter first. */
export interface CampaignOrderTargetOption {
  type: CampaignOrderTargetType;
  /** Null for the counter; the catalog item's or the event type's id otherwise. Send `{ type, id }` back. */
  id: string | null;
  /** "Counter checkout", or the service's name. */
  label: string | null;
  detail: string | null;
  price_cents: number | null;
  /** False for a counter that can't take payments yet (payouts not set up); it can still be chosen. */
  available: boolean;
  /** The web address of the checkout: pantopus.com/pay/b/<username> or pantopus.com/book/<page>/<service>. */
  url: string | null;
  /** The business's username, for the counter. */
  username: string | null;
  booking: OrderTargetBooking | null;
  /** Ordered from the business's page (Wave D): the whole storefront, or one item. */
  storefront?: OrderTargetStorefront | null;
}

/** GET /api/businesses/:businessId/mail-campaigns/order-targets (ads.view) */
export async function listOrderTargets(businessId: string): Promise<{ targets: CampaignOrderTargetOption[] }> {
  return get(`/api/businesses/${businessId}/mail-campaigns/order-targets`);
}

/**
 * What a resident's ticket reads to open the checkout (`order_target` on a shelf item and on an offer's creative).
 * `kind` is the option's `type`. A target that stopped taking coupons comes back as the counter.
 */
export interface OfferOrderTarget {
  kind: CampaignOrderTargetType | string | null;
  id: string | null;
  label?: string | null;
  url?: string | null;
  /** The counter's business username: GET /api/pay-links/b/:username, then counter-pay with `offer_redemption_id`. */
  username?: string | null;
  available?: boolean;
  price_cents?: number | null;
  booking?: OrderTargetBooking | null;
  storefront?: OrderTargetStorefront | null;
}

/** A coupon's offer as the composer sends it. */
export interface CampaignOfferInput {
  discount_type: CampaignDiscountType;
  /** A percentage (1 to 100) for 'percentage'; cents for 'fixed'. Not used for 'free_item' or 'bogo'. */
  discount_value?: number;
  /** The item, for 'free_item' and 'bogo' ("drip coffee"). */
  item_label?: string | null;
  min_purchase_cents?: number;
  max_discount_cents?: number | null;
  /** Default 'both'. */
  redemption_mode?: CampaignRedemptionMode;
  /** 2 to 8 letters or digits; the server adds each household's own suffix. */
  code_prefix?: string | null;
  order_target?: CampaignOrderTarget | null;
}

/** The offer as saved: the input plus the server's pill ("25% OFF"). */
export interface CampaignOffer {
  discount_type: CampaignDiscountType;
  discount_value: number | null;
  item_label: string | null;
  min_purchase_cents: number;
  max_discount_cents: number | null;
  redemption_mode: CampaignRedemptionMode;
  code_prefix: string | null;
  order_target: CampaignOrderTarget | null;
  pill: string;
}

export interface CampaignCreativeInput {
  /** At most 48 characters. */
  headline?: string;
  /** At most 72 characters. */
  subline?: string | null;
  /** A postcard's or a note's text, at most 600 characters. */
  body?: string | null;
  /** https only. */
  hero_image_url?: string | null;
  /** Left out, the server writes plain fine print from the offer and its dates. */
  fine_print?: string | null;
  cta?: { label: string; url: string } | null;
}

// ---- reach ----

export interface EstimateReachInput {
  audience_mode: CampaignAudienceMode;
  /** Defaults to the business's primary location. Required to have an address for 'radius'. */
  business_location_id?: string | null;
  radius_miles?: CampaignRadiusMiles;
  /** 1 to 5 five-digit ZIP codes, for 'zipcodes'. */
  zipcodes?: string[];
  audience_segment?: CampaignAudienceSegment;
  /** $25 to $5,000 in cents; compares this budget with paper instead of the audience's maximum. */
  budget_total_cents?: number;
}

/** A neighborhood audience under the 25-home floor: no number is given. */
export interface ReachBelowFloor {
  audience_mode: 'radius' | 'zipcodes';
  below_floor: true;
  can_launch: false;
  floor: number;
  reach: null;
  reach_text: null;
  message: string;
}

export interface NeighborhoodReach {
  audience_mode: 'radius' | 'zipcodes';
  below_floor: false;
  can_launch: true;
  floor: number;
  /** Verified homes, rounded to the nearest ten. */
  reach: number;
  /** "~680 verified homes" */
  reach_text: string;
  estimated_reads: { low: number; high: number };
  usps: { per_home_cents: number; total_cents: number; total_text: string };
  pantopus: {
    price_per_read_cents: number;
    /** What it costs if every home reads it. */
    max_budget_cents: number;
    max_budget_text: string;
    /** The least a campaign to this area can be funded with. Absent from a server from before December 26, 2026. */
    min_budget_cents?: number;
    min_budget_text?: string;
    /** The budgets to offer for this area, smallest first. */
    budget_choices_cents?: number[];
    /** The budget compared: the one sent, else max_budget_cents. */
    budget_cents: number;
    budget_reads: number;
    savings_pct: number;
  };
}

/** A free note's audience: the business's own customers and followers. */
export interface OwnCustomerReach {
  audience_mode: 'own_customers';
  below_floor: false;
  can_launch: boolean;
  recipients: number;
  recipients_text: string;
  max_recipients: number;
  /** Notes left in the rolling window (2 per 30 days). */
  sends_left: number;
  sends_per_window: number;
  window_days: number;
  cost_cents: 0;
  message: string | null;
}

export type ReachEstimate = ReachBelowFloor | NeighborhoodReach | OwnCustomerReach;

/** POST /api/businesses/:businessId/mail-campaigns/estimate-reach (ads.view) */
export async function estimateReach(businessId: string, input: EstimateReachInput): Promise<{ estimate: ReachEstimate }> {
  return post(`/api/businesses/${businessId}/mail-campaigns/estimate-reach`, input);
}

// ---- drafts ----

/** What the business wants from a mailing; it chooses what the composer offers first. */
export type CampaignGoal = 'new_customers' | 'bring_back' | 'sell_item' | 'fill_bookings' | 'announce' | 'update_customers' | 'sell_remaining';

export interface MailCampaignInput {
  name?: string;
  goal?: CampaignGoal | null;
  /** The storefront item this mail is there to sell, and whether it stops charging for reads once that is sold out. */
  sell_item_id?: string | null;
  pause_when_sold_out?: boolean;
  /** The headline that item brought, so that it goes when the item does. */
  item_headline?: string | null;
  format: CampaignFormat;
  /** 'own_customers' goes with 'customer_note', and only with it. */
  audience_mode: CampaignAudienceMode;
  business_location_id?: string | null;
  radius_miles?: CampaignRadiusMiles;
  zipcodes?: string[];
  audience_segment?: CampaignAudienceSegment;
  /** $25 to $5,000 in cents; 0 or left out until the budget step. Always 0 for a customer note. */
  budget_total_cents?: number;
  /** YYYY-MM-DD, the delivery morning (7:00 a.m.); left out, the next morning round. */
  deliver_on?: string | null;
  /** Default 14. */
  expires_in_days?: 7 | 14 | 30;
  /** YYYY-MM-DD, instead of expires_in_days; at most 90 days after delivery. */
  expires_on?: string | null;
  creative: CampaignCreativeInput & { headline: string };
  /** Required for 'coupon'. */
  offer?: CampaignOfferInput;
}

export type MailCampaignPatch = Partial<Omit<MailCampaignInput, 'creative' | 'offer'>> & {
  creative?: CampaignCreativeInput;
  offer?: Partial<CampaignOfferInput>;
};

/** A campaign's line in the list, in the server's words; null for a draft. */
export interface MailCampaignLine {
  status: string;
  /** "$18.80 of $36.00"; null before it arrives and for a free note. */
  money: string | null;
  /** "62% opened · 14 used"; null before it arrives. */
  result: string | null;
}

export interface MailCampaign {
  id: string;
  /** Only in the list. Absent from a server from before this. */
  results?: MailCampaignLine | null;
  name: string;
  status: CampaignStatus;
  /** True only for a draft. */
  editable: boolean;
  format: CampaignFormat;
  audience_mode: CampaignAudienceMode;
  audience_segment: CampaignAudienceSegment;
  business_location_id: string | null;
  radius_miles: CampaignRadiusMiles | null;
  zipcodes: string[];
  /** The delivery morning. */
  deliver_at: string;
  expires_at: string;
  budget_total_cents: number;
  price_per_read_cents: number;
  max_reads: number;
  /** Rounded to the nearest ten; null while the area is under the 25-home floor. */
  reach_estimate: number | null;
  /** False for a neighborhood campaign under the floor: it can't be funded. */
  can_launch: boolean;
  creative: {
    headline: string | null;
    subline: string | null;
    body: string | null;
    hero_image_url: string | null;
    cta: { label: string; url: string } | null;
    fine_print: string | null;
    offer: CampaignOffer | null;
    deliver_on: string | null;
    expires_in_days: number | null;
    expires_on: string | null;
  };
  /** The composer's answers, to open it on this campaign again: the body a POST or PATCH would send, every key present. */
  composer: MailCampaignComposer;
  offer_id: string | null;
  /** Left out while it is under 10 (`delivered_count_hidden`), as on the results page. */
  delivered_count?: number;
  delivered_count_hidden?: boolean;
  dispatch_completed_at: string | null;
  created_at: string;
  updated_at: string;
}

/** `composer` on a campaign: what the composer was told, null where nothing was chosen. */
export interface MailCampaignComposer {
  name: string | null;
  /** Absent from a server from before goals. */
  goal?: CampaignGoal | null;
  /** Absent from a server from before "Sell what I have left". */
  sell_item_id?: string | null;
  pause_when_sold_out?: boolean;
  /** The headline that item brought, so that it goes when the item does. */
  item_headline?: string | null;
  format: CampaignFormat;
  audience_mode: CampaignAudienceMode;
  audience_segment: CampaignAudienceSegment;
  business_location_id: string | null;
  radius_miles: CampaignRadiusMiles | null;
  zipcodes: string[];
  budget_total_cents: number;
  /** The chosen delivery morning (YYYY-MM-DD in `time_zone`); null for the next round. */
  deliver_on: string | null;
  /** One of the two is set: days after delivery, or a custom last day (YYYY-MM-DD). */
  expires_in_days: 7 | 14 | 30 | null;
  expires_on: string | null;
  /** The location's time zone, which the two dates are in. */
  time_zone: string | null;
  creative: {
    headline: string | null;
    subline: string | null;
    body: string | null;
    hero_image_url: string | null;
    /** A postcard's call to action. */
    cta: { label: string; url: string } | null;
    /** The business's own fine print; null while the server writes it (`creative.fine_print` is what residents read). */
    fine_print: string | null;
  };
  /** Null unless the format is 'coupon'. */
  offer: {
    discount_type: CampaignDiscountType;
    /** A percentage (1 to 100), or cents for 'fixed'; null for 'free_item' and 'bogo'. */
    discount_value: number | null;
    item_label: string | null;
    min_purchase_cents: number;
    max_discount_cents: number | null;
    redemption_mode: CampaignRedemptionMode;
    code_prefix: string | null;
    order_target: CampaignOrderTarget | null;
  } | null;
}

/** One campaign, with its order target as it stands now (null without an online coupon). */
export interface MailCampaignDetail extends MailCampaign {
  order_target: CampaignOrderTargetOption | null;
}

/** GET /api/businesses/:businessId/mail-campaigns/:campaignId (ads.view). 404 CAMPAIGN_NOT_FOUND. */
export async function getMailCampaign(businessId: string, campaignId: string): Promise<{ campaign: MailCampaignDetail }> {
  return get(`/api/businesses/${businessId}/mail-campaigns/${campaignId}`);
}

/** The answer of uploadMailCampaignPhoto (endpoints/upload): put `url` in a draft's creative.hero_image_url. */
export interface MailCampaignPhoto {
  url: string;
  key: string;
  file_id: string;
  width: number;
  height: number;
}

/** GET /api/businesses/:businessId/mail-campaigns (ads.view), newest first */
/** The last 90 days, on top of Mail & Offers. */
export interface MailSummaryCard {
  label: string;
  text: string;
  tiles: ResultsTile[];
  note: string | null;
  button: string;
}

export interface MailTotalsCard {
  /** 'people', 'returned', 'pattern', 'when'; one a newer server adds is drawn the same way. */
  key: string;
  title: string;
  text: string | null;
  /** A bar under the sentence, 0 to 1. */
  fraction: number | null;
  tiles: ResultsTile[];
  lines: string[];
  rows: ResultsRow[];
  note: { icon: string; text: string } | null;
  /** `new_draft`: a coupon of the kind `change` names. */
  action: ResultsAction | null;
}

export interface MailTotalsPage {
  version: number;
  title: string;
  periods: Array<{ key: '90' | 'all'; label: string; chosen: boolean }>;
  happened: { text: string; note: string | null; tiles: ResultsTile[] };
  cards: MailTotalsCard[];
  footer: { icon: string; text: string } | null;
}

/** GET /api/businesses/:businessId/mail-campaigns/totals (ads.view) */
export async function getMailTotals(businessId: string, period: '90' | 'all'): Promise<{ page: MailTotalsPage }> {
  return get(`/api/businesses/${businessId}/mail-campaigns/totals`, { period });
}

/** PATCH /api/businesses/:businessId/mail-campaigns/margin (ads.manage): what it keeps of a $100 full-price sale; null forgets it. */
export async function saveMailMargin(businessId: string, marginPct: number | null): Promise<{ margin_pct: number | null }> {
  return patch(`/api/businesses/${businessId}/mail-campaigns/margin`, { margin_pct: marginPct });
}

/** POST /api/businesses/:businessId/mail-campaigns/:campaignId/remind (ads.manage): a reminder in 3 weeks, instead of sending again now. */
export async function remindAboutMailing(businessId: string, campaignId: string): Promise<{ remind_at: string; text: string }> {
  return post(`/api/businesses/${businessId}/mail-campaigns/${campaignId}/remind`, {});
}

// ---- the composer's help ----

/** A check before paying, in the server's words. `ok` false: something to know, never a stop. */
export interface CampaignCheck {
  ok: boolean;
  title: string;
  body: string | null;
  /** `ordering_settings`, or `change_day` with the morning it suggests. */
  action: { kind: string; label: string; change?: string } | null;
}

export interface CampaignForecast {
  /** Null for a free note, or an area too small to send to. */
  expect: {
    rows: ResultsRow[];
    /** "About 5 extra sales would cover it." */
    cover: { text: string; sub: string; tone: 'success' | 'warning' | (string & {}) } | null;
    ask: ResultsAsk | null;
  } | null;
  checks: CampaignCheck[];
}

/** GET /api/businesses/:businessId/mail-campaigns/:campaignId/forecast (ads.view): of a saved draft, as it stands. */
export async function getCampaignForecast(businessId: string, campaignId: string): Promise<CampaignForecast> {
  return get(`/api/businesses/${businessId}/mail-campaigns/${campaignId}/forecast`);
}

/** What a shop has left: its counted items a customer can order now, the slowest first, in the server's words. */
export interface RemainingItems {
  label: string;
  question: string;
  items: Array<{ id: string; name: string; price_cents: number; price_text: string; left: number; line: string; note: string | null; headline: string; url: string }>;
}

export interface ComposerHelp {
  goals: Array<{ key: CampaignGoal; label: string; format: CampaignFormat; segment: CampaignAudienceSegment | null }>;
  /** Null when nothing with a count can be ordered; absent from an older server. */
  remaining?: RemainingItems | null;
  /** Words to start a postcard or a note from; what is in [brackets] is for the business to fill in. */
  notices: Array<{ key: string; label: string; headline: string; body: string; cta: { label: string; url: string } | null }>;
  /** Where a button can lead: only what is open now. */
  links: Array<{ key: 'page' | 'order' | 'book' | 'website' | (string & {}); label: string; words: string; url: string }>;
}

/** GET /api/businesses/:businessId/mail-campaigns/composer-help (ads.view) */
export async function getComposerHelp(businessId: string): Promise<ComposerHelp> {
  return get(`/api/businesses/${businessId}/mail-campaigns/composer-help`);
}

export async function listMailCampaigns(businessId: string, params?: { limit?: number; offset?: number }):
Promise<{ campaigns: MailCampaign[]; total: number; card?: MailSummaryCard | null }> {
  return get(`/api/businesses/${businessId}/mail-campaigns`, params);
}

/** POST /api/businesses/:businessId/mail-campaigns (ads.manage): a draft. 400 CAMPAIGN_INVALID names the `field`. */
export async function createMailCampaign(businessId: string, input: MailCampaignInput): Promise<{ campaign: MailCampaign }> {
  return post(`/api/businesses/${businessId}/mail-campaigns`, input);
}

/** PATCH /api/businesses/:businessId/mail-campaigns/:campaignId (ads.manage). 409 CAMPAIGN_LOCKED once funded. */
export async function updateMailCampaign(businessId: string, campaignId: string, changes: MailCampaignPatch):
Promise<{ campaign: MailCampaign }> {
  return patch(`/api/businesses/${businessId}/mail-campaigns/${campaignId}`, changes);
}

/** Which of the composer's steps a draft made from a results page opens on. */
export type CampaignDraftStep = 'offer' | 'audience';

/**
 * POST /api/businesses/:businessId/mail-campaigns/:campaignId/draft-again (ads.manage): a new draft from a campaign that
 * went out, with one thing changed (`change`, as the results page's button names it). Nothing is sent. Asked twice, the
 * draft that is already there is answered again. `said` is what is different from the first one, or what there is to change.
 */
export async function draftCampaignAgain(businessId: string, campaignId: string, change: string):
Promise<{ campaign: MailCampaign; step: CampaignDraftStep; said: string }> {
  return post(`/api/businesses/${businessId}/mail-campaigns/${campaignId}/draft-again`, { change });
}

/**
 * POST /api/businesses/:businessId/mail-campaigns/:campaignId/send-note (ads.manage): send a free customer note on
 * the next morning round. 429 NOTE_LIMIT_REACHED after two in 30 days; 400 NOTE_NO_RECIPIENTS; 409 CAMPAIGN_LOCKED.
 */
export async function sendCustomerNote(businessId: string, campaignId: string):
Promise<{ campaign: MailCampaign; recipients: number; sends_left: number }> {
  return post(`/api/businesses/${businessId}/mail-campaigns/${campaignId}/send-note`, {});
}

// ---- the resident's shelf ----

/** What a business's verification is; null for a business Pantopus has not verified. */
export interface OfferVerification {
  status: 'document_verified' | 'government_verified';
  /** "Verified business" */
  label: string;
  /** "State license on file" and the like, from an official line in good standing; null when there is none to show. */
  detail: string | null;
  /** The ticket's one line: "Verified business · State license on file", or the label alone. */
  text: string;
  /** The official lines of the business's public page (empty while that page's switch is off for the viewer). */
  lines: Array<{ kind: string; text: string; state: 'good' | 'warn' | 'bad' }>;
}

/** Where the campaign's business location is, as its public page shows it. */
export interface OfferPlace {
  location_id: string;
  label: string | null;
  /** Street address; null for a home-based business that keeps its address private. */
  address: string | null;
  city: string | null;
  state: string | null;
  zipcode: string | null;
  latitude: number | null;
  longitude: number | null;
  /** True when the point is only near the business (a private home-based one): open Directions by name, not by point. */
  approximate: boolean;
}

/** From the location's weekly hours: "Open · closes 6 PM". */
export interface OfferHours {
  open_now: boolean | null;
  open_line: string | null;
}

/** One row of the Home drawer's "Local Offers" shelf. */
export interface LocalOfferItem {
  delivery_id: string;
  campaign_id: string;
  /** 'offer': a neighborhood mailer to the Home. 'customer_note': a free note addressed to this person. */
  kind: 'offer' | 'customer_note';
  home_id: string | null;
  format: CampaignFormat;
  status: 'delivered' | 'opened' | 'verified_read' | 'clipped';
  unread: boolean;
  delivered_at: string;
  expires_at: string;
  days_left: number;
  business: {
    id: string;
    name: string;
    username: string | null;
    logo_url: string | null;
    initials: string | null;
    verified: boolean;
    verification: OfferVerification | null;
    /** The page's average stars; null until it has a review. */
    rating: number | null;
    review_count: number;
  };
  /** Null for a note from a business with no published location. */
  place: OfferPlace | null;
  /** Null when the location lists no hours. */
  hours: OfferHours | null;
  headline: string | null;
  subline: string | null;
  hero_image_url: string | null;
  /** "25% OFF"; null for a postcard or a note. */
  offer_pill: string | null;
  discount_type: CampaignDiscountType | null;
  redemption_mode: CampaignRedemptionMode | null;
  /** From the person's own Home to the business; null for a note. */
  distance_miles: number | null;
  clipped: boolean;
  /** What "Order on Pantopus" opens; null for a piece with no coupon or one for the store only. */
  order_target: OfferOrderTarget | null;
  /** Whether a verified read of this piece can still pay this reader (the row's "+10¢" tag), and how much. */
  earn: { eligible: boolean; reward_cents: number };
}

/**
 * `local_offers_shelf` on GET /api/mailbox/v2/drawer/home (first Incoming page). The key is absent when the switch
 * is off, the person turned ads off, or every Home shown turned local offers off. Never part of `mail`, `total` or
 * the Mail badge.
 */
export interface LocalOffersShelf {
  count: number;
  unread_count: number;
  items: LocalOfferItem[];
  /** The Homes whose offers are shown, with each household's weekly limit. */
  homes: Array<{ home_id: string; max_offers_per_week: number }>;
}

export interface DismissOfferResult {
  dismissed: true;
  delivery_id: string;
  /** Set when stop_business was sent: 'household' for a Home's offer, 'personal' for a note. */
  stopped_business: { business_id: string; scope: 'household' | 'personal'; removed_unopened: number } | null;
}

/**
 * POST /api/mailbox/v2/offers/:deliveryId/dismiss: take a piece off the shelf; with `stop_business`, also stop
 * offers from that business (its other unopened pieces leave at once). 404 OFFER_NOT_FOUND.
 */
export async function dismissOffer(deliveryId: string, options?: { stop_business?: boolean }): Promise<DismissOfferResult> {
  return post(`/api/mailbox/v2/offers/${deliveryId}/dismiss`, options ?? {});
}

// ---- the household's settings ----

export interface HomeMailPreferences {
  home_id: string;
  allow_local_offers: boolean;
  /** 0 to 10 from the app; 5 until the household chooses. */
  max_offers_per_week: number;
  /**
   * Keys from `category_options` (HomeOfferCategoryKey). When any are chosen, only businesses of one of those kinds.
   * Typed as strings so a screen can pass the keys it was given; the server refuses anything that is not a listed key.
   */
  preferred_categories: string[];
  blocked_business_ids: string[];
  /** The blocked businesses with their names, in the same order. */
  blocked_businesses: Array<{ id: string; name: string; username: string | null; logo_url: string | null }>;
  updated_at: string | null;
}

export type HomeOfferCategoryKey =
  | 'food_drink' | 'coffee' | 'shops' | 'groceries' | 'home_services' | 'health' | 'beauty' | 'auto' | 'fitness'
  | 'pets' | 'kids' | 'professional' | 'other';

/** The fixed list `preferred_categories` is chosen from, in the order to show it. */
export interface HomeOfferCategoryOption {
  key: HomeOfferCategoryKey;
  /** "Food & drink", …, "Other local businesses" */
  label: string;
}

export type HomeMailPreferencesPatch = Partial<Pick<HomeMailPreferences,
  'allow_local_offers' | 'max_offers_per_week' | 'preferred_categories' | 'blocked_business_ids'>>;

/** GET /api/homes/:homeId/mail-preferences: any resident who may read the Home's mail. 403 MAIL_HOME_NOT_YOURS. */
export async function getHomeMailPreferences(homeId: string):
Promise<{ preferences: HomeMailPreferences; category_options: HomeOfferCategoryOption[]; can_edit: boolean }> {
  return get(`/api/homes/${homeId}/mail-preferences`);
}

/**
 * PATCH /api/homes/:homeId/mail-preferences: the Home's owner or an admin (403 MAIL_PREFERENCES_FORBIDDEN otherwise).
 * A `preferred_categories` value that is not a listed key is refused (400).
 * `removed_unopened` is how many unopened pieces left the shelf because of the change.
 */
export async function updateHomeMailPreferences(homeId: string, changes: HomeMailPreferencesPatch):
Promise<{ preferences: HomeMailPreferences; category_options: HomeOfferCategoryOption[]; removed_unopened: number; can_edit: true }> {
  return patch(`/api/homes/${homeId}/mail-preferences`, changes);
}
