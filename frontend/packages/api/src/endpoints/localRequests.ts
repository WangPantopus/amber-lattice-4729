// ============================================================
// LOCAL REQUESTS: a business chooses kinds of work and an area, and a few new public tasks a day are shown to it to quote.
// backend/routes/localRequests.js. Everything is the server's: what can be chosen, what fits, the words and the price.
// Answers 404 while the switch `business_task_leads` is off, 403 for a member who may not send quotes.
// ============================================================

import { get, post, put } from '../client';
import type { LineItem } from './businessMoney';
import type { BusinessQuoteCard, BusinessQuotePreview } from './businessQuotes';

const path = (businessId: string, rest = '') => `/api/businesses/${encodeURIComponent(businessId)}/local-requests${rest}`;

export interface LocalRequestKind {
  key: string;
  label: string;
  license_required: boolean;
  /** False for licensed work without that license in force. */
  available: boolean;
}

export interface LocalRequestSettings {
  on: boolean;
  kinds: string[];
  radius_miles: number;
  per_day: number;
  min_job_cents: number | null;
  paused: boolean;
  paused_until: string | null;
  paused_until_text: string | null;
  /** Sent back with a change, so it never goes over somebody else's. */
  revision: number;
  /** What keeps tasks from being shown, the first to do first. A later server may name one this client doesn't know. */
  needs: ('publish' | 'location' | 'service' | 'turn_on_again' | (string & {}))[];
  kinds_without_licence: string[];
  options: { kinds: LocalRequestKind[]; radius_miles: number[]; per_day: number[]; max_kinds: number };
}

export interface LocalRequest {
  /** The public task's id. */
  id: string;
  title: string;
  description: string;
  kind: string;
  kind_label: string;
  /** From the business to the task's shown area, when it was shown: "about 3 mi". Null once the task has moved. */
  distance_text: string | null;
  /** The business's own location that distance is from, for one with several: "Downtown, Camas". A closed one says so. */
  place_text?: string | null;
  when_text: string | null;
  price_text: string;
  task_path: string;
  shown_at: string;
}

export interface LocalRequestList {
  leads: LocalRequest[];
  count: number;
  on: boolean;
  paused: boolean;
  paused_until_text: string | null;
}

export type PassReason = 'too_far' | 'too_busy' | 'not_our_work' | 'price';
export type PauseUntil = 'tomorrow' | 'monday' | 'open';
/** Who brought the customer. It decides the fee, so what was shown goes back with the quote. */
export type FeeBasis = 'pantopus' | 'own';

export const getSettings = (businessId: string) => get<LocalRequestSettings>(path(businessId));

export const saveSettings = (businessId: string, data: {
  expected_revision: number; on: boolean; kinds: string[]; radius_miles: number; per_day: number; min_job_cents: number | null;
}) => put<LocalRequestSettings>(path(businessId), data);

/** `until` null starts again. */
export const pause = (businessId: string, data: { expected_revision: number; until: PauseUntil | null }) =>
  post<LocalRequestSettings>(path(businessId, '/pause'), data);

export const listOpen = (businessId: string) => get<LocalRequestList>(path(businessId, '/open'));

export const previewQuote = (businessId: string, taskId: string, data: { line_items: LineItem[]; tax_cents?: number; deposit_cents?: number }) =>
  post<BusinessQuotePreview & { fee_basis: FeeBasis }>(path(businessId, `/${encodeURIComponent(taskId)}/quote/preview`), data);

/** One quote for a business and a task: sent again after a lost answer, it is the same one. */
export const sendQuote = (businessId: string, taskId: string, data: {
  fee_basis: FeeBasis; line_items: LineItem[]; title?: string; tax_cents?: number; deposit_cents?: number;
  start_at?: string | null; duration_min?: number | null; note?: string | null; expires_at?: string | null;
}) => post<{ card: BusinessQuoteCard; room_id: string; message_id: string }>(path(businessId, `/${encodeURIComponent(taskId)}/quote`), data);

export const pass = (businessId: string, taskId: string, reason: PassReason | null = null) =>
  post<{ passed: boolean }>(path(businessId, `/${encodeURIComponent(taskId)}/pass`), { reason });
