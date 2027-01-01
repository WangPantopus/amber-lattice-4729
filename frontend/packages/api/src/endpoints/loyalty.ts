// ============================================================
// A BUSINESS'S OWN LOYALTY CARD (Phase C1): a punch card (so many orders) or spend towards a reward. The business sets
// it up; its customers earn on orders paid by card and at the counter's QR, and take the reward off a card order.
// backend/routes/businessLoyalty.js.
//
//  - Every sentence (`*_text`) and amount is the server's. Nothing is counted here.
//  - A reward is one discount on one order: it goes with no mail coupon (storefrontOrders: `apply_loyalty_reward`).
// ============================================================

import { get, put } from '../client';

/** `stamps`: orders; `spend`: cents. */
export type LoyaltyKind = 'stamps' | 'spend';
export type LoyaltyRewardKind = 'fixed_cents' | 'percent_off';

/** What anyone may read of a program: `loyalty_summary` on the public page. */
export interface LoyaltySummary {
  title: string;
  program_kind: LoyaltyKind;
  target_value: number;
  /** "9 orders", "$100.00 spent" */
  target_text: string;
  min_order_cents: number;
  min_order_text: string;
  /** "$5.00 off", "20% off (up to $10.00)" */
  reward_text: string;
  /** The signed-in viewer's own card; absent signed out, and for the business's own team. */
  viewer_card?: LoyaltyProgress | null;
}

export interface LoyaltyProgress {
  progress_value: number;
  rewards_available: number;
  /** "3 of 9 orders", "$42.00 of $100.00" */
  progress_text: string;
}

export interface LoyaltyProgram extends Omit<LoyaltySummary, 'viewer_card'> {
  id: string;
  is_active: boolean;
  reward_kind: LoyaltyRewardKind;
  /** Cents, or a percent. */
  reward_value: number;
  reward_max_cents: number | null;
  reward_expires_days: number | null;
  created_at: string;
  updated_at: string;
}

export interface LoyaltySetup {
  /** Null until the business makes one. */
  program: LoyaltyProgram | null;
  stats: { enrolled_count: number; rewards_issued: number; rewards_redeemed: number };
}

/** All of it each time. */
export interface LoyaltyProgramInput {
  is_active: boolean;
  program_kind: LoyaltyKind;
  title: string;
  /** 2 to 30 orders, or 1000 to 1000000 cents. */
  target_value: number;
  /** 100 to 50000. */
  min_order_cents?: number;
  reward_kind: LoyaltyRewardKind;
  /** 100 to 50000 cents, or 5 to 100 percent. */
  reward_value: number;
  /** With a percent only: 100 to 50000. */
  reward_max_cents?: number | null;
  /** 7 to 365. */
  reward_expires_days?: number | null;
}

/** One of the person's cards, at one business. */
export interface LoyaltyCard extends LoyaltyProgress {
  id: string;
  business: { id: string; username: string | null; name: string; logo_url: string | null };
  /** `is_active` false: the business turned it off, and until it is on again it earns nothing and pays out nothing. */
  program: Pick<LoyaltySummary, 'title' | 'program_kind' | 'target_value' | 'min_order_cents' | 'reward_text' | 'target_text'> & { is_active: boolean };
  last_earned_at: string | null;
}

const setup = (businessId: string) => `/api/businesses/${encodeURIComponent(businessId)}/loyalty`;

/** catalog.view or orders.manage. 404 from a server that has no loyalty. */
export const getLoyalty = (businessId: string) => get<LoyaltySetup>(setup(businessId));

/** catalog.manage. 400 VALIDATION (`field`), 409 LOYALTY_KIND_LOCKED (customers already have progress on this kind). */
export const saveLoyalty = (businessId: string, data: LoyaltyProgramInput) => put<LoyaltySetup>(setup(businessId), data);

/** The person's cards with progress or a reward, the latest first. 404 from a server that has no loyalty. */
export const listMyCards = () => get<{ cards: LoyaltyCard[] }>('/api/loyalty/mine');
