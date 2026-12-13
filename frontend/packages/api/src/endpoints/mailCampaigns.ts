// ============================================================
// MAIL CAMPAIGNS, LOCAL OFFERS AND HOUSEHOLD OFFER SETTINGS (Wave E, E-PR2)
// backend/routes/mailCampaigns.js, backend/routes/mailOffers.js, backend/routes/homeMailPreferences.js.
// Every route answers 404 unless the FeatureFlag row `business_mail_campaigns` is on for the signed-in person.
// Reach is the server's, k-anonymous: rounded to the nearest ten, and no number at all under 25 homes.
// Funding, pause/resume/end and metrics are in mailCampaignMoney; reading, clipping and the QR are the coupon work's.
// ============================================================

import { get, patch, post } from '../client';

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

/** What "Order on Pantopus" opens. */
export interface CampaignOrderTarget {
  type: 'business_page' | 'pay_link' | 'catalog_item' | 'event_type' | 'listing';
  id?: string | null;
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

export interface MailCampaignInput {
  name?: string;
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

export interface MailCampaign {
  id: string;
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
  offer_id: string | null;
  delivered_count: number;
  dispatch_completed_at: string | null;
  created_at: string;
  updated_at: string;
}

/** GET /api/businesses/:businessId/mail-campaigns (ads.view), newest first */
export async function listMailCampaigns(businessId: string, params?: { limit?: number; offset?: number }):
Promise<{ campaigns: MailCampaign[]; total: number }> {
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

/**
 * POST /api/businesses/:businessId/mail-campaigns/:campaignId/send-note (ads.manage): send a free customer note on
 * the next morning round. 429 NOTE_LIMIT_REACHED after two in 30 days; 400 NOTE_NO_RECIPIENTS; 409 CAMPAIGN_LOCKED.
 */
export async function sendCustomerNote(businessId: string, campaignId: string):
Promise<{ campaign: MailCampaign; recipients: number; sends_left: number }> {
  return post(`/api/businesses/${businessId}/mail-campaigns/${campaignId}/send-note`, {});
}

// ---- the resident's shelf ----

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
  };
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
  /** When any are chosen, only businesses in one of them. */
  preferred_categories: string[];
  blocked_business_ids: string[];
  /** The blocked businesses with their names, in the same order. */
  blocked_businesses: Array<{ id: string; name: string; username: string | null; logo_url: string | null }>;
  updated_at: string | null;
}

export type HomeMailPreferencesPatch = Partial<Pick<HomeMailPreferences,
  'allow_local_offers' | 'max_offers_per_week' | 'preferred_categories' | 'blocked_business_ids'>>;

/** GET /api/homes/:homeId/mail-preferences: any resident who may read the Home's mail. 403 MAIL_HOME_NOT_YOURS. */
export async function getHomeMailPreferences(homeId: string): Promise<{ preferences: HomeMailPreferences; can_edit: boolean }> {
  return get(`/api/homes/${homeId}/mail-preferences`);
}

/**
 * PATCH /api/homes/:homeId/mail-preferences: the Home's owner or an admin (403 MAIL_PREFERENCES_FORBIDDEN otherwise).
 * `removed_unopened` is how many unopened pieces left the shelf because of the change.
 */
export async function updateHomeMailPreferences(homeId: string, changes: HomeMailPreferencesPatch):
Promise<{ preferences: HomeMailPreferences; removed_unopened: number; can_edit: true }> {
  return patch(`/api/homes/${homeId}/mail-preferences`, changes);
}
