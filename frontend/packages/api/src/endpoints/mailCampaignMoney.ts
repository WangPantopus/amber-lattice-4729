// ============================================================
// MAIL CAMPAIGN MONEY + EARN SUMMARY (Wave E, E-PR4 and E-PR5)
// backend/routes/mailCampaignMoney.js, backend/routes/mailboxEarn.js.
// Every amount is the server's, in cents with its text; clients never compute budgets, refunds or rewards.
//
// The business routes answer 404 MAIL_CAMPAIGNS_UNAVAILABLE while `business_mail_campaigns` is off for the caller;
// the Earn summary answers 404 EARN_UNAVAILABLE unless `mailbox_earn_rewards` is open where the person lives.
// (Drafts, the reach estimate and the campaign list are endpoints/mailCampaigns.ts.)
// ============================================================

import { get, patch, post } from '../client';

export type MailCampaignStatus =
  | 'draft' | 'funding_pending' | 'funded' | 'scheduled' | 'dispatching' | 'active' | 'paused'
  | 'budget_exhausted' | 'settling' | 'completed' | 'cancelled' | 'disputed';

/** A campaign as the money routes answer it. */
export interface MailCampaignMoneyView {
  id: string;
  status: MailCampaignStatus;
  budget_total_cents: number;
  price_per_read_cents: number;
  /** How many verified reads the budget buys. */
  reads: number;
  starts_at: string | null;
  ends_at: string | null;
  funded_at: string | null;
}

/** The Stripe payment sheet for a campaign's prepaid budget. */
export interface MailCampaignFundingSheet {
  campaign: { id: string; status: MailCampaignStatus };
  client_secret: string;
  payment_intent_id: string;
  amount_cents: number;
  amount_text: string;
  price_per_read_cents: number;
  reads: number;
  customer_id: string | null;
  ephemeral_key: string | null;
  publishable_key: string | null;
}

export interface MailCampaignFundingResult {
  campaign: MailCampaignMoneyView;
  /** `processing`: a bank debit that hasn't cleared yet (HTTP 202); ask again later. */
  funding: 'funded' | 'processing' | 'unpaid';
  /** The content check on the creative: `pending` waits (campaign stays `funded`); `rejected` was refunded in full. */
  review: 'passed' | 'pending' | 'rejected' | null;
  refunded: boolean;
}

export interface MailCampaignLifecycleResult {
  campaign: MailCampaignMoneyView;
  /** After `end`: what goes back to the card, and when (48 hours after the end). Null for pause and resume. */
  refund: {
    /** Net of `fee_cents`. */
    estimated_cents: number;
    estimated_text: string;
    /** 100 when an untouched campaign is ended within an hour of funding and the business's free refund in full (one per 30 days) is used; else 0. */
    fee_cents: number;
    after: string;
  } | null;
}

/**
 * One aggregate count. `count` is null and `suppressed` true when fewer than `k_anonymity_min` homes are behind it, or when
 * another number on the page would give such a group away. The paid reads and the coupons used are always exact.
 */
export interface MailCampaignCell {
  count: number | null;
  suppressed: boolean;
}

export interface MailCampaignFunnelStep extends MailCampaignCell {
  key: 'delivered' | 'opened' | 'verified_read' | 'clipped' | 'redeemed';
  label: string;
  /** Percent of delivered, one decimal; null for `delivered` itself and whenever either count is withheld. */
  rate_of_delivered: number | null;
}

export interface MailCampaignBudget {
  funded_cents: number;
  funded_text: string;
  price_per_read_cents: number;
  total_reads: number;
  billed_reads: number;
  /** Reads that failed review; their cost went back into the budget. */
  released_reads: number;
  spent_cents: number;
  spent_text: string;
  remaining_cents: number;
  remaining_text: string;
  remaining_reads: number;
  /** Reads still inside their 48-hour review. */
  reserved_pending_cents: number;
  settled_cents: number;
  refunded_cents: number;
  refund_pending_cents: number;
  /** What the business's bank holds or took back in a dispute. */
  disputed_cents?: number;
  /** Kept under the refund floor; 0 for nearly every campaign. */
  cancellation_fee_cents: number;
  /** What would go back to the card if the campaign ended now. */
  refundable_cents: number;
  /** funded − (remaining + pending + settled + refunded). Always 0. */
  drift_cents: number;
}

export interface MailCampaignMetrics {
  campaign: {
    id: string;
    name: string;
    status: MailCampaignStatus;
    format: 'coupon' | 'postcard' | 'customer_note' | null;
    starts_at: string | null;
    ends_at: string | null;
    funded_at: string | null;
    settled_at: string | null;
    can_pause: boolean;
    can_resume: boolean;
    can_end: boolean;
  };
  k_anonymity_min: number;
  funnel: MailCampaignFunnelStep[];
  redeemed: { online: MailCampaignCell; in_store: MailCampaignCell };
  sales: {
    attributed_cents: number | null;
    attributed_text: string | null;
    /** Attributed sales divided by spend, one decimal ("18.5"). */
    roas: number | null;
    cost_per_customer_cents: number | null;
    /** True for mail with no coupon (a postcard, a note): it has no sales to show. */
    suppressed: boolean;
    /** Uses in store with no amount typed in: the real sales are higher. */
    uses_without_amount?: number;
    booked_open_cents?: number;
    refunded_cents?: number;
    /** What those three say, ready to show; null when there is nothing to add. */
    note?: string | null;
  };
  /** The line under the numbers. */
  privacy_note?: string;
  /** Null until the campaign is funded. */
  budget: MailCampaignBudget | null;
  /** The same homes reached by paper postcard (print and postage per home). */
  paper_comparison: {
    per_home_cents: number;
    paper_cost_cents: number | null;
    paper_cost_text: string | null;
    saved_cents: number | null;
    saved_text: string | null;
    suppressed: boolean;
  };
  updated_at: string | null;
  /**
   * The whole results page, written by the server for every app to draw (backend/services/campaignMoney/resultsPage.js):
   * nothing in it is added up, rounded or worded here. Null for a draft or a campaign that isn't paid for yet; absent from
   * an older server.
   */
  page?: CampaignResultsPage | null;
}

export type ResultsTone = 'neutral' | 'info' | 'success' | 'warning' | 'error' | (string & {});

export interface ResultsTile {
  label: string;
  value: string;
  /** A line under it ("$2.70 of ads each"). */
  sub?: string | null;
  tone: ResultsTone;
  /** The value reads "Kept private". */
  private: boolean;
}

export type ResultsRow =
  | {
    kind: 'bar' | 'line';
    label: string;
    value: string;
    sub: string | null;
    private: boolean;
    strong: boolean;
    /** A bar's length, 0 to 1. */
    fraction?: number;
    /** A bar's color, or a line's ('success', 'error'). */
    tone?: 'primary' | 'accent' | (string & {});
  }
  | { kind: 'rule' }
  | { kind: 'heading'; label: string };

export interface ResultsAction {
  /** Any other kind is newer than this app: no button is drawn for it. */
  kind: 'draft' | 'ordering_settings' | 'scan_coupon' | 'totals' | 'remind' | 'punch_card' | (string & {});
  label: string;
  /** For `draft`: what `draftCampaignAgain` is asked for. */
  change?: string;
}

/** An earlier campaign this one can be put beside. */
export interface ResultsChoice {
  id: string;
  name: string;
  line: string;
  chosen: boolean;
}

/** Something the page asks once: what the business keeps of a full-price sale (saveMailMargin). `value` is null until answered. */
export interface ResultsAsk {
  kind: 'margin' | (string & {});
  value: number | null;
  label: string;
  sub: string | null;
}

export interface ResultsSection {
  /** 'mailbox', 'interest', 'sales', 'paid', 'profit', 'compare', 'people', 'when', 'expect'; one a newer server adds is drawn the same way. */
  key: string;
  icon: string;
  title: string;
  /** One line that stands for the section while it is closed. */
  summary: string;
  intro: string | null;
  rows: ResultsRow[];
  callout: { title: string; body: string } | null;
  note: { icon: string; text: string } | null;
  /** On a phone a section is a row that opens in place; true: it starts open. */
  open?: boolean;
  /** Compare: this campaign beside the chosen ones. */
  table?: { heading: string; columns: string[]; rows: Array<{ label: string; values: Array<{ value: string; private: boolean }> }> } | null;
  choices?: ResultsChoice[];
  /** How many of `choices` can be chosen. */
  most?: number;
  ask?: ResultsAsk | null;
  action?: ResultsAction | null;
}

export interface CampaignResultsPage {
  version: number;
  head: {
    title: string;
    sub: string;
    status: { text: string; tone: ResultsTone };
    state: { title: string; body: string } | null;
    meter: { text: string; reads_text: string; fraction: number; foot: string; fee: string | null } | null;
    /** What the button that ends it says; whether there is one is `campaign.can_end`. */
    end_label: string;
    /** Asked before it is ended for good, with what really goes back to the card. */
    end_question: { title: string; body: string; confirm: string; keep: string } | null;
  };
  happened: { text: string; note: string | null; tiles: ResultsTile[] } | null;
  worth: { tiles: ResultsTile[]; note: string | null } | null;
  next: { title: string; body: string; action: ResultsAction | null } | null;
  sections: ResultsSection[];
  footer: { icon: string; text: string };
}

const base = (businessId: string, campaignId: string) => `/api/businesses/${businessId}/mail-campaigns/${campaignId}`;

/** Starts (or resumes) the prepaid checkout. `clientRequestId`: 8-64 of [A-Za-z0-9_-]; the same id returns the same sheet. */
export const fundMailCampaign = (businessId: string, campaignId: string, clientRequestId: string) =>
  post<MailCampaignFundingSheet>(`${base(businessId, campaignId)}/fund`, { client_request_id: clientRequestId });

/** The sheet closed: funded once Stripe says so. Safe to call again. */
export const confirmMailCampaignFunding = (businessId: string, campaignId: string) =>
  post<MailCampaignFundingResult>(`${base(businessId, campaignId)}/confirm-funding`, {});

export const pauseMailCampaign = (businessId: string, campaignId: string) =>
  post<MailCampaignLifecycleResult>(`${base(businessId, campaignId)}/pause`, {});

export const resumeMailCampaign = (businessId: string, campaignId: string) =>
  post<MailCampaignLifecycleResult>(`${base(businessId, campaignId)}/resume`, {});

/** Ends the campaign now; the unspent budget goes back to the card 48 hours later. */
export const endMailCampaign = (businessId: string, campaignId: string) =>
  post<MailCampaignLifecycleResult>(`${base(businessId, campaignId)}/end`, {});

/** `compare`: the earlier campaigns to put beside it (none: an empty list). Left out, the server picks the latest ones. */
export const getMailCampaignMetrics = (businessId: string, campaignId: string, compare?: string[] | null) =>
  get<MailCampaignMetrics>(`${base(businessId, campaignId)}/metrics`, compare ? { compare: compare.join(',') } : undefined);

// ─── Earn (tier E3) ────────────────────────────────────────────────────────

export interface EarnSummaryItem {
  id: string;
  business_name: string;
  amount_cents: number;
  amount_text: string;
}

export interface EarnSummary {
  area: { zipcode: string | null; city: string | null; state: string | null };
  /** What one verified read pays here, in cents. */
  reward_cents: number;
  /** The person's own switch ("Earn from verified local mailers"), on by default. Off: offers still work, reads earn nothing. */
  opted_in: boolean;
  wallet: {
    /** The person's real Wallet balance that can be withdrawn to their bank (POST /api/wallet/withdraw). */
    available_cents: number;
    available_text: string;
    currency: string;
    frozen: boolean;
    cash_out_min_cents: number;
    can_cash_out: boolean;
  };
  clearing: {
    total_cents: number;
    total_text: string;
    count: number;
    hours: number;
    items: Array<EarnSummaryItem & { read_at: string; clears_at: string }>;
  };
  recent: Array<EarnSummaryItem & { paid_at: string }>;
  this_month_cents: number;
  this_month_text: string;
  lifetime_cents: number;
  lifetime_text: string;
  tax: {
    year: number;
    ytd_cents: number;
    ytd_text: string;
    threshold_cents: number;
    remaining_to_threshold_cents: number;
    threshold_reached: boolean;
    /** True past the threshold with no tax ID on the payout account: the rewards stay in the wallet, other income can leave. */
    tax_info_required: boolean;
  };
}

/** 404 (EARN_UNAVAILABLE) unless Earn is open where the person lives: show no Earn surface at all then. */
export const getEarnSummary = () => get<{ earn: EarnSummary }>('/api/mailbox/v2/earn/summary');

/** Turns the person's Earn switch on or off. 404 (EARN_UNAVAILABLE) unless Earn is open where they live. */
export const setEarnOptIn = (optedIn: boolean) =>
  patch<{ opted_in: boolean }>('/api/mailbox/v2/earn/preference', { opted_in: optedIn });
