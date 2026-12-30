// ============================================================
// CORE, GROWTH AND PRO beside a business's own month (V2.2 M13), for Pantopus's admins only: /app/admin/plans.
// backend/routes/adminPlanComparison.js. It only reads. Every amount comes as words; show those.
// ============================================================

import { get } from '../client';
import type { BusinessLocationPlan } from './businesses';

export interface PlanMonthSums {
  /** Payments, never finished jobs: a deposit and its final bill are two for one visit. */
  payments: number;
  paid_cents: number; paid_text: string;
  refunded_cents: number; refunded_text: string;
  fee_cents: number; fee_text: string;
  card_fee_cents: number; card_fee_text: string;
  /** After refunds and fees: with sales tax and tips, and before what the goods cost. */
  kept_cents: number; kept_text: string;
  /** What of it an open or lost dispute holds. */
  disputed_cents: number; disputed_text: string;
}
export interface PlanMonth { total: PlanMonthSums; products: Array<PlanMonthSums & { key: 'shop' | 'bookings' | 'crew_day' | 'other' | (string & {}); label: string }> }

export interface PlanComparisonLocation {
  id: string;
  name: string;
  is_primary: boolean;
  /** As the business dashboard sends it; another revision than this client knows counts as unread. */
  location_plan?: BusinessLocationPlan | null;
  month: PlanMonth;
}

export interface PlanComparison {
  business: { id: string; name: string; username: string | null };
  /** YYYY-MM, where the business is. */
  month: string;
  time_zone: string;
  /** The business's own fees, a founding one's or a rate agreed with Pantopus. Null on the standard fees. */
  terms: { kind: 'founding' | 'agreed' | (string & {}); in_year: boolean; ends_at: string | null; text: string; orders_text: string; standard_text: string } | null;
  /** Two separate things, never one sum. */
  worth: Array<{ key: 'margin' | 'time' | (string & {}); label: string; text: string; missing: string[] }>;
  locations: PlanComparisonLocation[];
  /** What was sold at a location that isn't open any more. */
  closed: PlanMonth | null;
  /** Payments that name no location. */
  elsewhere: PlanMonth | null;
  total: PlanMonthSums;
}

export async function findBusinesses(q: string): Promise<{ businesses: Array<{ id: string; name: string; username: string | null }> }> {
  return get('/api/admin/plan-comparison', { q });
}

export async function read(businessId: string, month?: string | null): Promise<PlanComparison> {
  return get(`/api/admin/plan-comparison/${encodeURIComponent(businessId)}`, month ? { month } : undefined);
}
