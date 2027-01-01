// ============================================================
// BRINGING A CATALOG IN (Wave D, pillar 1): a website, photos or a PDF of a menu, a spreadsheet, or a trade's starter list.
// backend/routes/businessCatalogImport.js (catalog.edit). Open shapes: Wave D's contract addendum, I0 to I4.
// Every lane answers the same job: what was read, for one screen of review, then one publish.
// ============================================================

import { get, post } from '../client';
import type { CatalogItem } from './businesses';
import type { ModifierGroup } from './storefrontOrders';

export type ImportLane = 'url' | 'photo_vision' | 'pdf' | 'csv' | 'template' | 'pos_sync';
export type ImportStatus = 'running' | 'ready_for_review' | 'published' | 'failed' | 'expired';
/** Another way to bring a catalog in, offered when one fails. */
export type ImportLaneOffer = 'photos' | 'csv' | 'template' | 'url' | 'pos';
/** What publishing will make of an item, as the server read it. */
export type ImportMode = 'order_pickup' | 'book_online' | 'ask_quote' | 'display_only';

export interface ImportCategory {
  temp_id: string;
  name: string;
  sort_order: number;
}

export interface ImportItem {
  temp_id: string;
  selected: boolean;
  category_temp_id: string | null;
  name: string;
  description: string | null;
  kind: CatalogItem['kind'] | (string & {});
  price_cents: number | null;
  price_max_cents: number | null;
  price_unit: string | null;
  duration_minutes: number | null;
  modifiers: ModifierGroup[];
  source_image_url: string | null;
  suggested_mode: ImportMode | (string & {});
  /** The catalog item this one already is; publishing updates it when duplicates are replaced. */
  duplicate_of_item_id: string | null;
  /** `ai_extracted`: read from words or a picture, so its price is worth a look. */
  confidence: 'exact' | 'ai_extracted' | (string & {});
  /** False when the store says it is sold out; it is published so. */
  in_stock?: boolean;
}

export interface ImportJob {
  id: string;
  lane: ImportLane | (string & {});
  source_ref: string | null;
  detected_platform: string | null;
  status: ImportStatus | (string & {});
  progress_message: string | null;
  item_count: number;
  published_count?: number;
  /** Empty while it is running. */
  categories: ImportCategory[];
  items: ImportItem[];
  /** Sentences to show above the list. */
  warnings?: string[];
  /** A failed one: its code, a sentence to show, and which other ways to offer, best first. */
  error_code?: string | null;
  error_message?: string | null;
  suggested_lanes?: (ImportLaneOffer | (string & {}))[];
  ai_used?: boolean;
  created_at: string;
  updated_at?: string;
  expires_at?: string;
  published_at?: string | null;
}

/** With a refused import's error: `details`. */
export interface ImportErrorDetails {
  job_id?: string;
  suggested_lanes?: (ImportLaneOffer | (string & {}))[];
  resets_at?: string;
  daily_limit?: number;
  monthly_limit?: number;
  retry_after_seconds?: number;
}

export interface ImportTemplate {
  key: string;
  label: string;
  business_type: string | null;
  item_count: number;
  sample_items: string[];
}

export interface PublishItem {
  temp_id: string;
  category_temp_id: string | null;
  name: string;
  description: string | null;
  kind: string;
  price_cents: number | null;
  price_max_cents: number | null;
  price_unit: string | null;
  duration_minutes: number | null;
  modifiers: ModifierGroup[];
  source_image_url: string | null;
  is_orderable: boolean;
  enable_booking: boolean;
}

/** Why something wasn't switched on, and where to fix it. */
export interface PublishBlocked {
  code: string;
  text: string;
  fix: 'hours' | 'location' | (string & {}) | null;
}

export interface PublishResult {
  created_count: number;
  updated_count: number;
  images_rehosted_count: number;
  images_skipped_count: number;
  orderable_count: number;
  bookable_count: number;
  ordering_enabled: boolean;
  payout_ready: boolean;
  pay_at_pickup_enabled: boolean;
  skipped_count?: number;
  images_pending_count?: number;
  quote_count?: number;
  booking_blocked?: PublishBlocked | null;
  ordering_blocked?: PublishBlocked | null;
}

const base = (businessId: string) => `/api/businesses/${encodeURIComponent(businessId)}/catalog/import`;
const MULTIPART = { headers: { 'Content-Type': 'multipart/form-data' } };

/**
 * Every start waits a few seconds: a finished job, a `running` one to ask about, or the failure itself (with
 * `details.suggested_lanes`): 422 ROBOTS_DISALLOWED | SITE_UNREACHABLE | IMPORT_EMPTY | FILE_UNREADABLE,
 * 429 AI_QUOTA_EXCEEDED (`details.resets_at`), 503 AI_UNAVAILABLE | IMPORT_BUSY. A later failure is the job's own.
 */
export const fromWebsite = (businessId: string, url: string) => post<{ job: ImportJob }>(`${base(businessId)}/url`, { url });

/** One to six pictures of 8 MB, or one PDF of 10 MB and 12 pages. They are read in memory and never kept. */
export const fromPhotos = (businessId: string, files: File[], hintBusinessKind?: string | null) => {
  const form = new FormData();
  files.forEach((file) => form.append('files', file));
  if (hintBusinessKind) form.append('hint_business_kind', hintBusinessKind);
  return post<{ job: ImportJob }>(`${base(businessId)}/photos`, form, MULTIPART);
};

/** A .csv of 5 MB and 500 rows: Square, Shopify, Toast or Clover exports, or any sheet with a header row. */
export const fromCsv = (businessId: string, file: File) => {
  const form = new FormData();
  form.append('file', file);
  return post<{ job: ImportJob }>(`${base(businessId)}/csv`, form, MULTIPART);
};

export const listTemplates = (businessId: string) =>
  get<{ recommended: ImportTemplate[]; all: ImportTemplate[] }>(`${base(businessId)}/templates`);

export const fromTemplate = (businessId: string, templateKey: string) =>
  post<{ job: ImportJob }>(`${base(businessId)}/template`, { template_key: templateKey });

/** Asked every second and a half while `status` is `running` (a minute at most). */
export const getJob = (businessId: string, jobId: string) =>
  get<{ job: ImportJob }>(`${base(businessId)}/jobs/${encodeURIComponent(jobId)}`);

/** Only the rows that were kept. Sending the same one again answers the first answer. 409 IMPORT_NOT_READY | IMPORT_EXPIRED. */
export const publishJob = (businessId: string, jobId: string, data: {
  categories: ImportCategory[];
  items: PublishItem[];
  auto_enable_booking: boolean;
  enable_ordering_now: boolean;
  replace_duplicates: boolean;
}) => post<PublishResult>(`${base(businessId)}/jobs/${encodeURIComponent(jobId)}/publish`, data);
