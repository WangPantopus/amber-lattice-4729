// ============================================================
// BUSINESS ENDPOINTS
// Business CRUD, locations, hours, catalog, pages & blocks
// ============================================================

import { get, post, put, del, patch, getApiBaseUrl, fetchAuthHeaders } from '../client';
import type { GiftCardOffer } from './giftCards';
import type { LoyaltySummary } from './loyalty';
import type { BusinessMomentAction } from './moments';
import type { PosConnectionSummary } from './posSync';
import type { CommerceSettings, FulfillmentMode, ModifierGroup, StorefrontCommerce } from './storefrontOrders';
import type {
  ValidateBusinessAddressRequest,
  BusinessAddressVerdict,
  CreateBusinessLocationRequest,
  BusinessLocationEnhanced,
  BusinessMailingAddress,
  ServiceWay,
} from '@pantopus/types';

// ---- Types ----

export interface BusinessUser {
  id: string;
  username: string;
  name: string;
  email: string;
  account_type: 'business';
  profile_picture_url?: string;
  cover_photo_url?: string;
  bio?: string;
  tagline?: string;
  average_rating?: number;
  review_count?: number;
  profile?: BusinessProfile | null;
}

export interface BusinessProfile {
  business_user_id: string;
  business_type: string;
  categories: string[];
  description?: string;
  logo_file_id?: string;
  banner_file_id?: string;
  public_email?: string;
  public_phone?: string;
  website?: string;
  social_links?: Record<string, string>;
  primary_location_id?: string;
  founded_year?: number;
  employee_count?: string;
  service_area?: Record<string, any>;
  is_published: boolean;
  published_at?: string;
  theme?: Record<string, any>;
  attributes?: Record<string, any>;
  verification_status?: string;
  verification_tier?: string;
  verified_at?: string;
  profile_completeness?: number;
  avg_response_minutes?: number | null;
  active_from?: string | null;
  active_until?: string | null;
}

export type LocationPlanTier = 'core' | 'growth' | 'pro';

/** Comparison only. Each action still checks the current role, consent and location on the server. */
export interface BusinessLocationPlan {
  revision: number;
  location_id: string;
  tier: LocationPlanTier;
  reason: string;
  features: Array<{
    key: string;
    label: string;
    tier: LocationPlanTier;
    included: boolean;
    reason: string;
  }>;
  billing_owner?: string | null;
  paid_through?: string | null;
  trial_ends_at?: string | null;
  paused?: boolean;
  cancel_at_period_end?: boolean;
  next_tier?: LocationPlanTier | null;
}

/** Missing on older servers and public pages. Never infer a paid feature from a cached tier. */
export function currentLocationPlan(location: BusinessLocation): BusinessLocationPlan | undefined {
  const plan = location.location_plan;
  return plan?.revision === 181 && plan.location_id === location.id && Array.isArray(plan.features)
    ? plan
    : undefined;
}

export interface BusinessLocation {
  location_plan?: BusinessLocationPlan | null;
  id: string;
  business_user_id: string;
  label: string;
  is_primary: boolean;
  address: string;
  address2?: string;
  city: string;
  state?: string;
  zipcode?: string;
  country: string;
  location?: { latitude: number; longitude: number } | null;
  timezone?: string;
  phone?: string;
  email?: string;
  is_active: boolean;
  sort_order: number;
  /** A home-based business that keeps its address private: no street address, and a point only near it. */
  is_home_based?: boolean;
  /** On the public page: open now, holidays counted. Null: not known, so say nothing. Absent from older servers. */
  is_open_now?: boolean | null;
}

export interface BusinessHours {
  id: string;
  location_id: string;
  day_of_week: number;
  open_time?: string;
  close_time?: string;
  is_closed: boolean;
  notes?: string;
}

export interface BusinessSpecialHours {
  id: string;
  location_id: string;
  date: string;
  label?: string;
  open_time?: string;
  close_time?: string;
  is_closed: boolean;
  notes?: string;
}

export interface CatalogCategory {
  id: string;
  business_user_id: string;
  name: string;
  description?: string;
  slug?: string;
  sort_order: number;
  is_active: boolean;
}

/** A count for each size, or flavor, or color (docs/product/stock-by-size/api.md): only on an item counted one by one. */
export interface OptionCounts {
  group_id: string;
  /** The shop's own word: "Size", "Flavor". */
  group_name: string;
  total: number;
  /** `sold_out`: none is left, or the shop marked it. */
  options: { option_id: string; name: string; left: number; sold_out: boolean }[];
  /** An older version of Pantopus wrote another total beside the sizes: each one is counted again. */
  doubtful?: boolean;
}

/** What the item's form sends. `seen`: the number it opened with; `left` equal to it means "not touched". */
export interface OptionCountsInput {
  group_id: string;
  counts: { option_id: string; left: number; seen?: number }[];
}

export interface CatalogItem {
  id: string;
  business_user_id: string;
  category_id?: string;
  name: string;
  description?: string;
  kind: 'service' | 'product' | 'menu_item' | 'class' | 'rental' | 'membership' | 'other';
  price_cents?: number;
  price_max_cents?: number;
  price_unit?: string;
  currency: string;
  duration_minutes?: number;
  image_file_id?: string;
  image_url?: string;
  gallery_file_ids?: string[];
  status: 'active' | 'draft' | 'archived';
  is_featured?: boolean;
  available_at_location_ids?: string[];
  tags: string[];
  details?: Record<string, any>;
  sort_order: number;
  category?: { id: string; name: string; slug?: string };
  // ── Ordering (Wave D): absent from an older server. ──
  is_orderable?: boolean;
  fulfillment_modes?: FulfillmentMode[];
  /** What it costs more to ship. */
  big_item_cents?: number | null;
  modifiers?: ModifierGroup[] | null;
  track_inventory?: boolean;
  /** The business's own reads only: a public page says `in_stock` and `low_stock`. */
  stock_quantity?: number | null;
  /** The business's own reads only, and only when each size is counted. */
  option_counts?: OptionCounts | null;
  in_stock?: boolean;
  prep_minutes?: number | null;
  /** The register it is kept in step with. */
  external_provider?: 'square' | 'shopify' | 'stripe_products' | (string & {}) | null;
  last_synced_at?: string | null;
}

export interface BusinessPage {
  id: string;
  business_user_id: string;
  slug: string;
  title: string;
  description?: string;
  is_default: boolean;
  show_in_nav: boolean;
  nav_order: number;
  icon_key?: string;
  draft_revision: number;
  published_revision: number;
  published_at?: string;
  seo?: Record<string, any>;
  theme?: Record<string, any>;
}

export interface PageBlock {
  id: string;
  page_id: string;
  revision: number;
  block_type: string;
  schema_version: number;
  sort_order: number;
  data: Record<string, any>;
  settings?: Record<string, any>;
  location_id?: string;
  show_from?: string;
  show_until?: string;
  is_visible: boolean;
}

export interface BusinessMembership {
  id: string;
  role_base: string;
  title?: string;
  joined_at: string;
  business_user_id: string;
  business?: BusinessUser;
  profile?: BusinessProfile | null;
}

export interface BusinessDiscoverItem {
  id: string;
  username: string;
  name: string;
  profile_picture_url?: string;
  city?: string;
  state?: string;
  average_rating?: number;
  review_count?: number;
  business_type?: string;
  categories?: string[];
  description?: string;
  public_phone?: string;
  website?: string;
  following?: boolean;
}

// ---- Onboarding & Verification Types ----

export interface OnboardingChecklistItem {
  key: string;
  done: boolean;
  label: string;
  action: string | null;
}

export interface OnboardingStatus {
  checklist: OnboardingChecklistItem[];
  completed_count: number;
  total_count: number;
  profile_completeness: number;
}

export interface VerificationEvidence {
  id: string;
  type: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  reviewed_at?: string;
}

export interface VerificationStatus {
  verification_status: 'unverified' | 'self_attested' | 'document_verified' | 'government_verified';
  verification_tier: string;
  verified_at?: string;
  evidence: VerificationEvidence[];
  can_self_attest: boolean;
  can_self_attest_reason?: string;
  can_upload_evidence: boolean;
}

export interface FoundingOfferStatus {
  total_slots: number;
  slots_claimed: number;
  slots_remaining: number;
  is_offer_active: boolean;
  user_businesses: Array<{
    business_user_id: string;
    slot_number: number;
    claimed_at: string;
    status: string;
  }>;
}

export interface FoundingSlotClaim {
  slot_number: number;
  claimed_at: string;
  status: string;
  message: string;
}

export interface BusinessDashboardResponse {
  business: BusinessUser;
  profile: BusinessProfile;
  locations: BusinessLocation[];
  team: any[];
  catalog: any[];
  pages: any[];
  access: { hasAccess: boolean; isOwner: boolean; role_base: string | null };
  onboarding: OnboardingStatus;
  /** Switches decided for this business (Wave F: insights_v2); absent from older servers. */
  features?: { insights_v2?: boolean } | null;
  // ── Ordering (Wave D): absent from an older server. ──
  commerce_settings?: CommerceSettings | null;
  /** New orders waiting for an answer (orders.manage). */
  pending_orders_count?: number;
  /** Pickups due today and late in the shop's time zone. Only for people handling orders. */
  pickup_waiting?: { count: number; line: string } | null;
  /** Tables asked for and not answered yet; absent when there are none, or this person may not answer them. */
  table_requests?: { count: number; line: string; request_id: string | null } | null;
  /** Streets that want a Crew Day this business could run, in the server's words; absent when there are none. */
  crew_day_requests?: { count: number; line: string } | null;
  /** Customers who ask for their money back and wait; absent when there are none, or this person may not refund. */
  refund_asks?: { count: number; line: string; order_id: string | null } | null;
  /** The same of returns that wait for the shop. */
  return_asks?: { count: number; line: string; order_id: string | null } | null;
  pos_connections_summary?: PosConnectionSummary[];
}

// ---- Username Check ----

/**
 * Check if a business username is available (no auth required).
 */
export async function checkUsername(username: string): Promise<{ available: boolean; reason?: 'reserved' | 'taken' | 'invalid' }> {
  return get('/api/businesses/check-username', { username });
}

// ---- Business CRUD ----

/**
 * Create a new business
 */
export async function createBusiness(data: {
  username: string;
  name: string;
  email: string;
  business_type?: string;
  categories?: string[];
  description?: string;
  public_phone?: string;
  website?: string;
}): Promise<{ message: string; business: BusinessUser }> {
  return post('/api/businesses', data);
}

/**
 * Create a business with optional location + hours in a single atomic call.
 * Used by the refactored wizard to eliminate ghost accounts.
 */
export async function createBusinessFull(data: {
  username: string;
  name: string;
  email: string;
  business_type?: string;
  categories?: string[];
  description?: string;
  public_phone?: string;
  website?: string;
  location?: {
    label?: string;
    address: string;
    city: string;
    state?: string;
    zipcode?: string;
    country?: string;
  } | null;
  hours?: {
    day_of_week: number;
    open_time?: string;
    close_time?: string;
    is_closed?: boolean;
  }[] | null;
}): Promise<{ message: string; business: BusinessUser; location_id: string | null }> {
  return post('/api/businesses/create-full', data);
}

/**
 * List businesses the current user is a member of
 */
export async function getMyBusinesses(): Promise<{ businesses: BusinessMembership[] }> {
  return get<{ businesses: BusinessMembership[] }>('/api/businesses/my-businesses');
}

/**
 * Get business details (admin view)
 */
export async function getBusiness(businessId: string): Promise<{
  business: BusinessUser;
  profile: BusinessProfile | null;
  locations: BusinessLocation[];
  access: { hasAccess: boolean; isOwner: boolean; role_base: string | null };
}> {
  return get(`/api/businesses/${businessId}`);
}

/**
 * Get business dashboard aggregate
 */
export async function getBusinessDashboard(businessId: string): Promise<BusinessDashboardResponse> {
  return get(`/api/businesses/${businessId}/dashboard`);
}

/** One thing that waits at a business, in the server's words. */
export interface BusinessNeed {
  id: string;
  /** "order", "pickups", "refund_ask", "order_return", "table", "crew_day_request", "quote_request", "booking_request", "visit_without_worker", "payout_failed", "dispute", "refund_returned"; more may come. */
  type: string;
  title: string;
  line: string | null;
  /** "you", or "pantopus" for what the business only has to know. */
  turn: string;
  turn_text: string;
  deadline: string | null;
  late: boolean;
  /** A page of the web app. */
  link: string;
}

export interface BusinessNeedsYou {
  as_of: string;
  time_zone: string;
  /** The nearest deadline first. Only what this member may act on. */
  items: BusinessNeed[];
  /** What couldn't be read, a line each: never the same as nothing. */
  unread: { key: string; line: string }[];
}

/** What needs this member at this business. A server from before it answers "Route not found". */
export async function getBusinessNeedsYou(businessId: string): Promise<BusinessNeedsYou> {
  return get<BusinessNeedsYou>(`/api/businesses/${businessId}/needs-you`);
}

/**
 * Update business profile
 */
export async function updateBusiness(businessId: string, data: Partial<{
  name: string;
  tagline: string;
  bio: string;
  business_type: string;
  categories: string[];
  description: string;
  public_email: string;
  public_phone: string;
  website: string;
  social_links: Record<string, string>;
  founded_year: number | null;
  employee_count: string;
  service_area: Record<string, any>;
  theme: Record<string, any>;
  attributes: Record<string, any>;
  is_published: boolean;
  active_from: string;
  active_until: string;
}>): Promise<{ message: string }> {
  return patch(`/api/businesses/${businessId}`, data);
}

/**
 * Publish business profile
 */
export async function publishBusiness(businessId: string): Promise<{ message: string }> {
  return post(`/api/businesses/${businessId}/publish`);
}

/**
 * Unpublish business profile
 */
export async function unpublishBusiness(businessId: string): Promise<{ message: string }> {
  return post(`/api/businesses/${businessId}/unpublish`);
}

/**
 * Delete a business (owner only)
 */
export async function deleteBusiness(businessId: string): Promise<{ message: string }> {
  return del(`/api/businesses/${businessId}`);
}

// ---- Locations ----

export async function createLocation(businessId: string, data: {
  label?: string;
  is_primary?: boolean;
  address: string;
  address2?: string;
  city: string;
  state?: string;
  zipcode?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
  timezone?: string;
  phone?: string;
  email?: string;
}): Promise<{ location: BusinessLocation }> {
  return post(`/api/businesses/${businessId}/locations`, data);
}

export async function getLocations(businessId: string): Promise<{ locations: BusinessLocation[] }> {
  return get(`/api/businesses/${businessId}/locations`);
}

export async function updateLocation(businessId: string, locationId: string, data: Partial<{
  label: string;
  is_primary: boolean;
  address: string;
  address2: string;
  city: string;
  state: string;
  zipcode: string;
  country: string;
  latitude: number;
  longitude: number;
  timezone: string;
  phone: string;
  email: string;
  is_active: boolean;
  show_exact_location: boolean;
  /** What the place is for. Showing more of an address runs the whole address check again (409 ADDRESS_CONFLICT, 422 ADDRESS_REJECTED). */
  location_intent: 'CUSTOMER_FACING' | 'OFFICE_NOT_PUBLIC' | 'WAREHOUSE' | 'HOME_BASED_PRIVATE' | 'SERVICE_AREA_ONLY' | 'MAILING_ONLY';
  is_customer_facing: boolean;
  service_area: { radius_miles?: number; center_lat?: number; center_lng?: number } | null;
  place_id: string;
}>): Promise<{ location: BusinessLocation }> {
  return patch(`/api/businesses/${businessId}/locations/${locationId}`, data);
}

/** `items_sold_nowhere`: how many items were sold only there; `open_orders`: how many are still to be picked up there, null when that couldn't be read. Absent from an older server. */
export async function deleteLocation(businessId: string, locationId: string): Promise<{ message: string; items_sold_nowhere?: number; open_orders?: number | null }> {
  return del(`/api/businesses/${businessId}/locations/${locationId}`);
}

export async function validateBusinessAddress(
  businessId: string,
  data: ValidateBusinessAddressRequest
): Promise<{ verdict: BusinessAddressVerdict }> {
  return post<{ verdict: BusinessAddressVerdict }>(
    `/api/businesses/${businessId}/validate-address`,
    data
  );
}

export async function createLocationWithDecision(
  businessId: string,
  data: CreateBusinessLocationRequest
): Promise<{ location: BusinessLocationEnhanced; verdict: BusinessAddressVerdict }> {
  return post<{ location: BusinessLocationEnhanced; verdict: BusinessAddressVerdict }>(
    `/api/businesses/${businessId}/locations`,
    data
  );
}

export async function createMailingAddress(
  businessId: string,
  data: {
    address: string;
    address2?: string;
    city: string;
    state?: string;
    zipcode?: string;
    country?: string;
  }
): Promise<{ mailing_address: BusinessMailingAddress }> {
  return post<{ mailing_address: BusinessMailingAddress }>(
    `/api/businesses/${businessId}/mailing-address`,
    data
  );
}

/** The mailing address in use, or null; for whoever may change it (locations.manage). */
export async function getMailingAddress(businessId: string): Promise<{ mailing_address: BusinessMailingAddress | null }> {
  return get<{ mailing_address: BusinessMailingAddress | null }>(`/api/businesses/${businessId}/mailing-address`);
}

// ---- Hours ----

export async function setLocationHours(businessId: string, locationId: string, data: {
  hours: Array<{
    day_of_week: number;
    open_time?: string;
    close_time?: string;
    is_closed: boolean;
    notes?: string;
  }>;
}): Promise<{ hours: BusinessHours[] }> {
  return put(`/api/businesses/${businessId}/locations/${locationId}/hours`, data);
}

export async function getLocationHours(businessId: string, locationId: string): Promise<{ hours: BusinessHours[] }> {
  return get(`/api/businesses/${businessId}/locations/${locationId}/hours`);
}

export async function addSpecialHours(businessId: string, locationId: string, data: {
  date: string;
  label?: string;
  open_time?: string;
  close_time?: string;
  is_closed: boolean;
  notes?: string;
  /** The last day of a run of days: one row a day, all or none. 409 SPECIAL_HOURS_EXIST names the days that have hours. */
  end_date?: string;
}): Promise<{ specialHour: BusinessSpecialHours; specialHours?: BusinessSpecialHours[] }> {
  return post(`/api/businesses/${businessId}/locations/${locationId}/special-hours`, data);
}

export async function getSpecialHours(businessId: string, locationId: string): Promise<{ specialHours: BusinessSpecialHours[] }> {
  return get(`/api/businesses/${businessId}/locations/${locationId}/special-hours`);
}

/** Changes one special day; what isn't sent stays. */
export async function updateSpecialHours(businessId: string, locationId: string, shId: string, data: Partial<{
  date: string;
  label: string | null;
  open_time: string | null;
  close_time: string | null;
  is_closed: boolean;
  notes: string | null;
}>): Promise<{ specialHour: BusinessSpecialHours }> {
  return patch(`/api/businesses/${businessId}/locations/${locationId}/special-hours/${shId}`, data);
}

export async function deleteSpecialHours(businessId: string, locationId: string, shId: string): Promise<{ message: string }> {
  return del(`/api/businesses/${businessId}/locations/${locationId}/special-hours/${shId}`);
}

// ---- Catalog Categories ----

export async function createCatalogCategory(businessId: string, data: {
  name: string;
  description?: string;
  slug?: string;
  sort_order?: number;
  /** One id per intended category, reused on a retry, so a lost reply can't add it twice. */
  client_request_id?: string;
}): Promise<{ category: CatalogCategory }> {
  return post(`/api/businesses/${businessId}/catalog/categories`, data);
}

export async function getCatalogCategories(businessId: string): Promise<{ categories: CatalogCategory[] }> {
  return get(`/api/businesses/${businessId}/catalog/categories`);
}

export async function updateCatalogCategory(businessId: string, catId: string, data: Partial<{
  name: string;
  description: string;
  slug: string;
  sort_order: number;
}>): Promise<{ category: CatalogCategory }> {
  return patch(`/api/businesses/${businessId}/catalog/categories/${catId}`, data);
}

export async function deleteCatalogCategory(businessId: string, catId: string): Promise<{ message: string }> {
  return del(`/api/businesses/${businessId}/catalog/categories/${catId}`);
}

// ---- Catalog Items ----

export async function createCatalogItem(businessId: string, data: {
  name: string;
  category_id?: string;
  description?: string;
  kind?: string;
  price_cents?: number;
  price_max_cents?: number;
  price_unit?: string;
  currency?: string;
  duration_minutes?: number;
  image_file_id?: string;
  image_url?: string;
  gallery_file_ids?: string[];
  status?: string;
  is_featured?: boolean;
  available_at_location_ids?: string[];
  tags?: string[];
  details?: Record<string, any>;
  sort_order?: number;
  // Ordering (Wave D): `is_orderable` needs one price of at least $0.50, and a product or a menu item.
  is_orderable?: boolean;
  in_stock?: boolean;
  track_inventory?: boolean;
  stock_quantity?: number | null;
  option_counts?: OptionCountsInput | null;
  prep_minutes?: number | null;
  modifiers?: ModifierGroup[];
  /** One id per intended item, reused on a retry, so a lost reply can't add it twice. */
  client_request_id?: string;
}): Promise<{ item: CatalogItem }> {
  return post(`/api/businesses/${businessId}/catalog/items`, data);
}

export async function getCatalogItems(businessId: string, params?: {
  kind?: string;
  category_id?: string;
  status?: string;
  is_featured?: string;
  limit?: number;
  offset?: number;
}): Promise<{ items: CatalogItem[]; total?: number }> {
  return get(`/api/businesses/${businessId}/catalog/items`, params);
}

/** One item, archived or not. */
export async function getCatalogItem(businessId: string, itemId: string): Promise<{ item: CatalogItem }> {
  return get(`/api/businesses/${businessId}/catalog/items/${itemId}`);
}

/** One change to many items, all or none; `prices_kept` counts the ones whose price stayed (a register's, or none). */
export async function changeCatalogItems(businessId: string, itemIds: string[], changes: {
  status?: 'active' | 'draft' | 'archived';
  /** null takes them out of their category. */
  category_id?: string | null;
  is_featured?: boolean;
  /** 10 raises prices by 10%, -10 lowers them. */
  price_percent?: number;
  /** 1 (the cent), 5, 10, 25, 50 or 100 (the dollar). */
  price_round_cents?: number;
  /** Where they are sold; empty is every location. */
  available_at_location_ids?: string[];
}): Promise<{ updated: number; prices_kept: number }> {
  return post(`/api/businesses/${businessId}/catalog/items/bulk`, { item_ids: itemIds, ...changes });
}

/** More of a public catalog too long for its page (the page carries the first 300 and `catalog_total`), 100 at a time; or, with `ids`, only those items. */
export async function getPublicCatalogItems(username: string, offset: number, ids?: string[]): Promise<{ items: PublicCatalogItem[]; total: number }> {
  return get(`/api/b/${encodeURIComponent(username)}/catalog/items`, ids ? { ids: ids.join(',') } : { offset });
}

export async function updateCatalogItem(businessId: string, itemId: string, data: Partial<{
  name: string;
  /** null clears it, as for the other fields that take null. */
  category_id: string | null;
  description: string;
  kind: string;
  /** null removes the price. */
  price_cents: number | null;
  price_max_cents: number | null;
  price_unit: string;
  currency: string;
  duration_minutes: number | null;
  /** Both null: the photo is taken off. */
  image_file_id: string | null;
  image_url: string | null;
  /** Beside a changed count: the one the form opened with (null: uncounted). 409 COUNT_CHANGED when it has moved. */
  seen_quantity: number | null;
  gallery_file_ids: string[];
  status: string;
  is_featured: boolean;
  available_at_location_ids: string[];
  tags: string[];
  details: Record<string, any>;
  sort_order: number;
  // Ordering (Wave D): `is_orderable` needs one price of at least $0.50, and a product or a menu item.
  is_orderable: boolean;
  in_stock: boolean;
  track_inventory: boolean;
  stock_quantity: number | null;
  /** null goes back to one count for the item. */
  option_counts: OptionCountsInput | null;
  prep_minutes: number | null;
  modifiers: ModifierGroup[];
}>): Promise<{ item: CatalogItem }> {
  return patch(`/api/businesses/${businessId}/catalog/items/${itemId}`, data);
}

export async function deleteCatalogItem(businessId: string, itemId: string): Promise<{ message: string }> {
  return del(`/api/businesses/${businessId}/catalog/items/${itemId}`);
}

// ---- Pages ----

export async function createPage(businessId: string, data: {
  slug: string;
  title: string;
  description?: string;
  is_default?: boolean;
  show_in_nav?: boolean;
  nav_order?: number;
  icon_key?: string;
  seo?: Record<string, any>;
  theme?: Record<string, any>;
}): Promise<{ page: BusinessPage }> {
  return post(`/api/businesses/${businessId}/pages`, data);
}

export async function getPages(businessId: string): Promise<{ pages: BusinessPage[] }> {
  return get(`/api/businesses/${businessId}/pages`);
}

export async function updatePage(businessId: string, pageId: string, data: Partial<{
  slug: string;
  title: string;
  description: string;
  is_default: boolean;
  show_in_nav: boolean;
  nav_order: number;
  icon_key: string;
  seo: Record<string, any>;
  theme: Record<string, any>;
}>): Promise<{ page: BusinessPage }> {
  return patch(`/api/businesses/${businessId}/pages/${pageId}`, data);
}

export async function deletePage(businessId: string, pageId: string): Promise<{ message: string }> {
  return del(`/api/businesses/${businessId}/pages/${pageId}`);
}

// ---- Page Blocks ----

export async function getPageBlocks(businessId: string, pageId: string, params?: {
  revision?: 'draft' | 'published';
}): Promise<{
  blocks: PageBlock[];
  revision: number;
  draft_revision: number;
  published_revision: number;
}> {
  return get(`/api/businesses/${businessId}/pages/${pageId}/blocks`, params);
}

export async function saveDraftBlocks(businessId: string, pageId: string, data: {
  blocks: Array<{
    id?: string;
    block_type: string;
    schema_version?: number;
    sort_order: number;
    data: Record<string, any>;
    settings?: Record<string, any>;
    location_id?: string;
    show_from?: string;
    show_until?: string;
    is_visible?: boolean;
  }>;
}): Promise<{ blocks: PageBlock[]; draft_revision: number }> {
  return put(`/api/businesses/${businessId}/pages/${pageId}/blocks`, data);
}

export async function publishPage(businessId: string, pageId: string, data?: {
  notes?: string;
}): Promise<{ message: string; published_revision: number }> {
  return post(`/api/businesses/${businessId}/pages/${pageId}/publish`, data);
}

export async function getPageRevisions(businessId: string, pageId: string): Promise<{
  revisions: Array<{
    id: string;
    page_id: string;
    revision: number;
    published_at: string;
    notes?: string;
    publisher?: { id: string; username: string; name: string; profile_picture_url?: string };
  }>;
}> {
  return get(`/api/businesses/${businessId}/pages/${pageId}/revisions`);
}

// ---- Public Profile ----

/** A catalog item as a business's public profile answers it (Wave C): whether it can be asked about or booked online. */
export interface PublicCatalogItem extends CatalogItem {
  can_ask_quote?: boolean;
  book_url?: string | null;
  booking?: { page_slug: string; event_type_slug: string; duration_min?: number | null; pay_now_cents?: number | null; pay_text?: string | null } | null;
  /** Only where the business chose more than booking: these are shown in place of Book and Ask for a quote. */
  ways?: ServiceWay[];
  category_name?: string | null;
  /** Three or fewer are left. */
  low_stock?: boolean;
  /** The locations it is sold at; null (or absent, from an older server) is all of them. */
  sold_at_location_ids?: string[] | null;
}

/** The business's booking page, while customers can book it (business-discovery-map CONTRACT §11). */
export interface PublicBusinessBooking {
  enabled: boolean;
  slug: string;
  bookable_service_count: number;
  /** How many of them take no money to book. Absent from an older server. */
  free_service_count?: number;
}

/** A live Business Moment as a business's card shows it (CONTRACT §11). */
export interface BusinessLiveMoment {
  id: string;
  kind: 'photo' | 'video' | 'text';
  thumbnail_url: string | null;
  caption: string | null;
  text: string | null;
  background: string | null;
  created_at: string;
  expires_at: string;
  action: BusinessMomentAction | null;
}

/**
 * How a read of a business's public page counts (Wave F): a real open says where it came from (`source`, allowlisted;
 * the server counts it as a page view); any other read (a map card's content, a check before "Ask for a quote", another
 * tab of the same page) says `countView: false` so it's never counted.
 */
export interface PublicReadOptions {
  source?: BusinessPageSource | null;
  countView?: boolean;
}

function publicReadParams(options?: PublicReadOptions): Record<string, string> | undefined {
  if (options?.countView === false) return { count_view: '0' };
  const source = options?.source && isBusinessPageSource(options.source) ? options.source : null;
  return source ? { source } : undefined;
}

export async function getPublicBusinessProfile(username: string, options?: PublicReadOptions): Promise<{
  business: BusinessUser;
  profile: BusinessProfile;
  locations: BusinessLocation[];
  hours: BusinessHours[];
  pages: BusinessPage[];
  defaultPage: (BusinessPage & { blocks: PageBlock[] }) | null;
  catalog: PublicCatalogItem[];
  /** How many active items there are; the page carries the first 300 (absent from an older server). */
  catalog_total?: number;
  founding_slot?: { slot_number: number } | null;
  /** "Ask for a quote" for this viewer (Wave C). */
  can_ask_quote?: boolean;
  /** Its booking page, or null (CONTRACT §11). Absent from an older server. */
  booking?: PublicBusinessBooking | null;
  /** Its newest live Business Moments this viewer may see, at most two (CONTRACT §11). */
  active_moments?: BusinessLiveMoment[];
  /** Ordering here (Wave D); absent from an older server. */
  commerce?: StorefrontCommerce | null;
}> {
  return get(`/api/businesses/public/${username}`, publicReadParams(options));
}

/**
 * Discover/search published businesses.
 */
export async function discoverBusinesses(params: {
  q: string;
  limit?: number;
  offset?: number;
  include_listings?: 1;
  lat?: number;
  lon?: number;
}): Promise<{ businesses: BusinessDiscoverItem[]; listings?: SearchListing[] }> {
  return get('/api/businesses/discover', params);
}

// ---- Discovery Search ----

export type DiscoverySort = 'relevance' | 'distance' | 'rating' | 'fastest_response';

export interface CatalogPreviewItem {
  name: string;
  price_cents?: number;
  price_unit?: string;
  currency: string;
  kind: string;
}

/** A catalog item the words searched for matched (Wave D; at most three, and only with words). */
export interface MatchedItem {
  id: string;
  name: string;
  kind: string;
  price_cents: number | null;
  price_text: string | null;
  image_url?: string | null;
  is_orderable: boolean;
  in_stock: boolean;
  bookable: boolean;
}

export interface DiscoverySearchResult {
  business_user_id: string;
  username: string;
  name: string;
  profile_picture_url?: string;
  categories: string[];
  description?: string;
  business_type?: string;
  logo_file_id?: string;
  average_rating: number | null;
  review_count: number;
  distance_miles: number;
  distance_meters: number;
  neighbor_count: number;
  endorsement_count: number;
  is_new_business: boolean;
  is_open_now: boolean | null;
  city?: string;
  state?: string;
  avg_response_minutes: number | null;
  profile_completeness: number;
  accepts_gigs: boolean;
  verification_status: string;
  verification_badge: 'verified' | 'gov_verified' | null;
  founding_badge: boolean;
  address_verified: boolean;
  catalog_preview: CatalogPreviewItem[];
  /** People can order from it: it takes orders and something on its page can be ordered. Absent from an older server, or when it couldn't be read: then nothing promises "Order". */
  takes_orders?: boolean;
  /** Its live booking page (`/book/:slug`), with something to book on it; null without one, absent from an older server. */
  booking_slug?: string | null;
  /** Its page has "Ask for a quote". Absent from an older server, or when it couldn't be read. */
  can_ask_quote?: boolean;
  matched_items?: MatchedItem[];
}

export interface DiscoverySearchResponse {
  results: DiscoverySearchResult[];
  pagination: {
    page: number;
    page_size: number;
    total_count: number;
    total_pages: number;
    has_more: boolean;
  };
  sort: DiscoverySort;
  sort_label: string;
  filters_active: {
    categories: string[];
    radius_miles: number;
    open_now: boolean;
    worked_nearby: boolean;
    accepts_gigs: boolean;
    new_on_pantopus: boolean;
    verified_only: boolean;
    rating_min: number | null;
    entity_type: string[];
    founding_only: boolean;
  };
  banner: string | null;
}

/**
 * Search nearby businesses with composite ranking.
 * Uses the viewer's current location for distance + neighbor trust.
 */
export async function searchNearbyBusinesses(params: {
  q?: string;
  lat: number;
  lng: number;
  radius_miles?: number;
  categories?: string;
  sort?: DiscoverySort;
  open_now?: boolean;
  worked_nearby?: boolean;
  accepts_gigs?: boolean;
  new_on_pantopus?: boolean;
  verified_only?: boolean;
  rating_min?: number;
  entity_type?: string;
  founding_only?: boolean;
  viewer_home_id?: string;
  page?: number;
  page_size?: number;
  /** 1: catalog listings beside the results (CONTRACT §7; ignored while `business_map` is off). */
  listings?: 1;
  /** The listings' own page (1 first). */
  listings_page?: number;
}): Promise<BusinessMapSearchResponse> {
  return get('/api/businesses/search', params);
}

// ---- Map Markers ----

export interface MapBusinessMarker {
  business_user_id: string;
  username: string;
  name: string;
  profile_picture_url?: string;
  latitude: number;
  longitude: number;
  categories: string[];
  business_type?: string;
  average_rating: number | null;
  review_count: number;
  completed_gigs: number;
  is_open_now: boolean | null;
  is_new_business: boolean;
  pin_tier: 'small' | 'medium' | 'large';
  /** Whether Pantopus verified the business (`document_verified` or `government_verified`). */
  verified: boolean;
  /** Whether this is a home-based business showing approximate location */
  is_home_based?: boolean;
  /** The business map (`business_map`, `listings=1`): the catalog id this business claimed, or null. */
  listing_id?: string | null;
  /** The business map: its group (BusinessMapGroup), as the listings carry it. */
  group?: BusinessMapGroup | null;
  /** The business map: how many live Business Moments the caller may see (CONTRACT §11); absent while Moments are off. */
  active_moment_count?: number;
  /** The business map: the newest of them, or null. */
  latest_moment?: MapLatestMoment | null;
  matched_items?: MatchedItem[];
}

/** The newest live Business Moment on a map marker (CONTRACT §11). */
export interface MapLatestMoment {
  id: string;
  kind: 'photo' | 'video' | 'text';
  thumbnail_url: string | null;
  /** One line: the caption, or a text Moment's words. */
  caption: string | null;
  text: string | null;
  background: string | null;
  expires_at: string;
  action_label: string | null;
}

export interface MapBusinessesResponse {
  markers: MapBusinessMarker[];
  count: number;
  nearest_activity_center?: { latitude: number; longitude: number } | null;
  // ── The business map (December 9, CONTRACT §5): only with `listings=1` while `business_map` is on for the caller. ──
  /** What the app draws for the listings: pins, count bubbles, or "Zoom in to see businesses". The server picks it. */
  listings_mode?: 'pins' | 'cells' | 'zoom_in';
  listings?: MapListing[];
  cells?: MapListingCell[];
  /** Everything in view after the filters; `listings` holds at most 400 of them, the best first. */
  listings_total?: number;
  listings_truncated?: boolean;
  /** The first look at a place: some of its shops are still being read. Ask again in a moment. */
  listings_pending?: boolean;
  release?: string;
  attribution?: string;
}

/** The business map's thirteen groups (CONTRACT §3). */
export type BusinessMapGroup =
  | 'food_drink' | 'coffee' | 'shops' | 'groceries' | 'home_services' | 'health' | 'beauty'
  | 'auto' | 'fitness' | 'pets' | 'kids' | 'professional' | 'other';

/** A catalog listing's pin (not claimed yet). `open_now` is null when its hours aren't known. */
export interface MapListing {
  id: string;
  name: string;
  group: BusinessMapGroup;
  category: string | null;
  lat: number;
  lng: number;
  open_now: boolean | null;
  brand: string | null;
}

/** A count bubble, drawn at its point. */
export interface MapListingCell {
  cell: string;
  lat: number;
  lng: number;
  count: number;
}

/** One official line on a listing, only on an exact tie to the record. */
export interface ListingOfficialLine {
  label: string;
  value: string;
  source_label: string;
  checked_on: string | null;
}

/** One catalog listing, for its card (CONTRACT §6). A home-like row has `serves_area` and no street or point. */
export interface BusinessListing {
  id: string;
  name: string;
  brand: string | null;
  group: BusinessMapGroup;
  category: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zipcode: string | null;
  lat: number | null;
  lng: number | null;
  serves_area: boolean;
  phone_e164: string | null;
  website: string | null;
  socials: Record<string, string> | null;
  hours: unknown;
  hours_source: string | null;
  open_now: boolean | null;
  open_line: string | null;
  official_lines: ListingOfficialLine[];
  source_label: string | null;
  source_date: string | null;
  claim_candidate_id: string | null;
  claimed_by: { business_user_id: string; username: string } | null;
}

/** A listing in the search answer's list (CONTRACT §7). */
export interface SearchListing {
  id: string;
  name: string;
  group: BusinessMapGroup;
  category: string | null;
  city: string | null;
  lat: number | null;
  lng: number | null;
  serves_area: boolean;
  open_now: boolean | null;
  distance_m: number | null;
}

export type ListingReportKind = 'closed' | 'wrong_place' | 'not_a_business' | 'duplicate' | 'remove_my_listing' | 'other';

/**
 * Get businesses within a map viewport bounding box.
 * Returns lightweight pin data for map rendering.
 */
export async function getBusinessesForMap(params: {
  south: number;
  west: number;
  north: number;
  east: number;
  categories?: string;
  open_now?: boolean;
  limit?: number;
  /** The business map: 1 asks for the catalog's listings beside the markers (ignored while `business_map` is off). */
  listings?: 1;
  /** Leaflet's scale, as the Pulse map engine speaks it. */
  zoom?: number;
  /** Comma-separated BusinessMapGroup keys. */
  groups?: string;
  on_pantopus?: boolean;
  verified?: boolean;
  /** Words searched for: markers then say which of their items match (Wave D). */
  q?: string;
}, options?: { signal?: AbortSignal }): Promise<MapBusinessesResponse> {
  return get('/api/businesses/map', params, options);
}

/** Where a listing is, when that is known: a map-only storefront (`osm:…`) is found again by it (CONTRACT §6). */
export interface ListingPoint {
  lat: number;
  lng: number;
}

/** One catalog listing's card (signed in; 404 while `business_map` is off, and for a row the map never answers). */
export async function getBusinessListing(id: string, at?: ListingPoint | null): Promise<{ listing: BusinessListing; attribution?: string }> {
  return get(`/api/businesses/listings/${encodeURIComponent(id)}`, at ? { lat: at.lat, lng: at.lng } : undefined);
}

/** A person's report of a listing: 201 when new, 200 when that person already has it open. */
export async function reportBusinessListing(id: string, body: { kind: ListingReportKind; note?: string }, at?: ListingPoint | null): Promise<{ report?: { id: string; status: string } }> {
  return post(`/api/businesses/listings/${encodeURIComponent(id)}/reports${at ? `?lat=${at.lat}&lng=${at.lng}` : ''}`, body);
}

export interface BusinessListingSubmissionBody {
  name: string;
  category_group: BusinessMapGroup;
  category?: string;
  street: string;
  city: string;
  state: string;
  zipcode: string;
  phone?: string;
  website?: string;
  note?: string;
}

export interface BusinessListingSubmissionResponse {
  submission: {
    id: string;
    pantopus_id: string;
    status: string;
    created_at: string;
  };
}

/** Suggest a missing physical commercial storefront for admin review (business-catalog-v2 Step 6a). */
export async function submitMissingBusiness(body: BusinessListingSubmissionBody): Promise<BusinessListingSubmissionResponse> {
  return post('/api/businesses/listings/submissions', body);
}

export interface BusinessOwnerPromptResponse {
  has_business: boolean;
  received_person_payments: number;
  completed_gigs_as_worker: number;
  show_gig_prompt: boolean;
  show_wallet_prompt: boolean;
}

/** Wave 4 sole-proprietor prompt eligibility (post-Gig 60-second card & 2+ Pay-a-person upgrade card). */
export async function getBusinessOwnerPrompt(): Promise<BusinessOwnerPromptResponse> {
  return get('/api/businesses/owner-prompt');
}

/** The business map's list: the search answer with `listings=1` (CONTRACT §7). */
export interface BusinessMapSearchResponse extends DiscoverySearchResponse {
  listings?: SearchListing[];
  listings_total?: number;
  listings_page?: number;
  listings_has_more?: boolean;
  /** The first look at a place, as on the map: some of its shops are still being read. Ask again in a moment. */
  listings_pending?: boolean;
  /** Nothing where they looked holds the words, on Pantopus or not: these are the closest that do, nearest first. */
  expanded_search?: boolean;
  /** The nearest one's town, and its point (null when it keeps its address private or serves an area). */
  expanded_near?: { city: string | null; state: string | null; lat: number | null; lng: number | null } | null;
}

export type BusinessSuggestKind = 'business' | 'listing' | 'category' | 'address' | 'place';

export interface BusinessSuggestion {
  id: string;
  kind: BusinessSuggestKind;
  title: string;
  subtitle: string | null;
  category: string | null;
  group: BusinessMapGroup | null;
  query_text?: string | null;
  lat: number | null;
  lng: number | null;
  distance_m: number | null;
  serves_area: boolean;
  open_now: boolean | null;
  on_pantopus: boolean;
  verified: boolean;
  business_user_id: string | null;
  username: string | null;
  listing_id: string | null;
  place_id: string | null;
}

export interface BusinessSuggestResponse {
  query: string;
  suggestions: BusinessSuggestion[];
}

export async function suggestBusinesses(params: {
  q: string;
  lat?: number;
  lng?: number;
  south?: number;
  west?: number;
  north?: number;
  east?: number;
  groups?: string;
  open_now?: boolean;
  on_pantopus?: boolean;
  verified?: boolean;
  include_addresses?: 1;
  limit?: number;
}, options?: { signal?: AbortSignal }): Promise<BusinessSuggestResponse> {
  return get('/api/businesses/suggest', params, options);
}

export async function searchBusinessMap(params: {
  q?: string;
  /** Without a point the box's middle is where "nearest first" is measured from, and the box is where to look. */
  lat?: number;
  lng?: number;
  south: number;
  west: number;
  north: number;
  east: number;
  listings: 1;
  groups?: string;
  open_now?: boolean;
  on_pantopus?: boolean;
  verified_only?: boolean;
  verified?: boolean;
  viewer_home_id?: string;
  page?: number;
  /** The listings' own page (1 first). */
  listings_page?: number;
  page_size?: number;
}, options?: { signal?: AbortSignal }): Promise<BusinessMapSearchResponse> {
  return get('/api/businesses/search', params, options);
}

// ---- Things to buy or book nearby (Wave D: GET /api/businesses/items/search) ----

export interface ItemSearchResult {
  id: string;
  name: string;
  description: string | null;
  kind: string;
  price_cents: number | null;
  price_text: string | null;
  image_url: string | null;
  is_orderable: boolean;
  in_stock: boolean;
  bookable: boolean;
  can_ask_quote: boolean;
  business: {
    id: string;
    name: string;
    username: string;
    logo_url: string | null;
    verified: boolean;
    average_rating: number | null;
    review_count: number;
    distance_miles: number | null;
    open_now: boolean | null;
    ordering_enabled: boolean;
    /** The nearest of its places that sells it, which the distance and the hours are about. Only for one with several. */
    location?: { id: string; name: string | null };
  };
}

/** A shop of the business map near a search that found little: where to look, never what it has or asks for. */
export interface NearbyShop {
  id: string;
  name: string;
  category: string | null;
  group: BusinessMapGroup;
  street: string | null;
  city: string | null;
  lat: number;
  lng: number;
  distance_miles: number;
  open_now: boolean | null;
  website: string | null;
  phone_e164: string | null;
  /** The day its listing was last renewed. */
  listed_on: string | null;
}

/** One other shop's thing, as the item search answers it: `distance_miles` is from the first shop. */
export type ElsewhereItem = ItemSearchResult & { low_stock?: boolean; ready_text?: string; order_by?: string; order_by_text?: string; business: { town?: string | null } };

/** Something like a thing that can't be ordered at its shop now, at one other shop near it; null for none. Signed in or out. */
export const itemElsewhere = (businessId: string, itemId: string, locationId: string | null, options?: { signal?: AbortSignal }) =>
  get<{ item: ElsewhereItem | null }>(`/api/businesses/${businessId}/items/${itemId}/elsewhere`, locationId ? { location_id: locationId } : undefined, options);

export async function searchItemsNearby(params: {
  /** 2 to 80 characters. */
  q: string;
  lat?: number;
  lon?: number;
  /** 10 when left out, 30 at most. */
  radius_miles?: number;
  orderable_only?: boolean;
  /** Comma-separated kinds. */
  kind?: string;
  /** 1: with few found, `shops` too, while the business map is on for the person. */
  shops?: 1;
  page?: number;
  page_size?: number;
}, options?: { signal?: AbortSignal }): Promise<{
  items: ItemSearchResult[]; total: number; page: number; page_size: number; has_more?: boolean;
  /** Fewer than three of them can still be had. */
  few?: boolean;
  /** Then, the words ask for a kind of business ("dentist"), which a list of businesses answers better. */
  names_business?: boolean;
  shops?: NearbyShop[];
  /** They were asked for and couldn't be read. */
  shops_unread?: boolean;
}> {
  return get('/api/businesses/items/search', params, options);
}

/**
 * Get the personalized neighbor trust count for a business.
 */
export async function getNeighborTrustCount(businessId: string, params?: {
  category?: string;
  radius_miles?: number;
  viewer_home_id?: string;
}): Promise<{
  count: number;
  radius_miles: number;
  label: string | null;
  show: boolean;
  is_new_business: boolean;
  category: string | null;
}> {
  return get(`/api/businesses/${businessId}/neighbor-count`, params);
}

/**
 * Get the combined trust score (transaction + endorsement).
 */
export async function getCombinedTrust(businessId: string, params?: {
  radius_miles?: number;
  viewer_home_id?: string;
}): Promise<{
  transaction_count: number;
  endorsement_count: number;
  combined_trust_score: number;
  display_label: string | null;
  is_new_business: boolean;
}> {
  return get(`/api/businesses/${businessId}/combined-trust`, params);
}

// ---- Endorsements (Phase 7) ----

export interface EndorsementInfo {
  count: number;
  by_category: Array<{ category: string; count: number }>;
  show: boolean;
}

/**
 * Get endorsement count for a business (proximity-filtered).
 */
export async function getEndorsements(businessId: string, params?: {
  category?: string;
  radius_miles?: number;
  viewer_home_id?: string;
}): Promise<EndorsementInfo> {
  return get(`/api/businesses/${businessId}/endorsements`, params);
}

/**
 * Endorse a business for a specific service category.
 */
export async function endorseBusiness(businessId: string, data: {
  category: string;
}): Promise<{ message: string; endorsement: { id: string; category: string; created_at: string } }> {
  return post(`/api/businesses/${businessId}/endorsements`, data);
}

/**
 * Retract an endorsement for a specific category.
 */
export async function retractEndorsement(businessId: string, category: string): Promise<{ message: string }> {
  return del(`/api/businesses/${businessId}/endorsements/${encodeURIComponent(category)}`);
}

/**
 * Get the categories the current user has endorsed for this business.
 */
export async function getMyEndorsements(businessId: string): Promise<{
  endorsed_categories: string[];
}> {
  return get(`/api/businesses/${businessId}/endorsements/mine`);
}

/**
 * Get the full public business profile (SEO-friendly route).
 */
export async function getPublicBusinessPage(username: string, options?: PublicReadOptions): Promise<{
  business: BusinessUser & { bio?: string; tagline?: string };
  profile: BusinessProfile & { avg_response_minutes?: number };
  locations: BusinessLocation[];
  hours: BusinessHours[];
  catalog: PublicCatalogItem[];
  /** How many active items there are; the page carries the first 300 (absent from an older server). */
  catalog_total?: number;
  review_summary: {
    average_rating: number | null;
    review_count: number;
    distribution: Record<number, number>;
  };
  trust: {
    is_new_business: boolean;
    verification_status: string;
    verified_at: string | null;
    verification_badge: 'verified' | 'gov_verified' | null;
  };
  pages: BusinessPage[];
  defaultPage: (BusinessPage & { blocks: PageBlock[] }) | null;
  /** Ordering here (Wave D); absent from an older server. */
  commerce?: StorefrontCommerce | null;
  /** Its loyalty card (Phase C1), with the viewer's own progress; absent when it has none running. */
  loyalty_summary?: LoyaltySummary | null;
  /** Gift cards can be bought here; absent while they are off for the viewer. */
  gift_cards?: GiftCardOffer | null;
}> {
  return get(`/api/b/${encodeURIComponent(username)}`, publicReadParams(options));
}

/**
 * Get one published public business page by slug.
 */
export async function getPublicBusinessPageBySlug(username: string, slug: string, options?: PublicReadOptions): Promise<{
  business: BusinessUser & { bio?: string; tagline?: string };
  profile: BusinessProfile & { avg_response_minutes?: number };
  locations: BusinessLocation[];
  hours: BusinessHours[];
  catalog: PublicCatalogItem[];
  /** How many active items there are; the page carries the first 300 (absent from an older server). */
  catalog_total?: number;
  review_summary: {
    average_rating: number | null;
    review_count: number;
    distribution: Record<number, number>;
  };
  trust: {
    is_new_business: boolean;
    verification_status: string;
    verified_at: string | null;
    verification_badge: 'verified' | 'gov_verified' | null;
  };
  pages: BusinessPage[];
  defaultPage: BusinessPage | null;
  currentPage: (BusinessPage & { blocks: PageBlock[] }) | null;
  commerce?: StorefrontCommerce | null;
  loyalty_summary?: LoyaltySummary | null;
  gift_cards?: GiftCardOffer | null;
}> {
  return get(`/api/b/${encodeURIComponent(username)}/${encodeURIComponent(slug)}`, publicReadParams(options));
}

// ---- Reviews ----

export interface BusinessReview {
  id: string;
  gig_id: string;
  reviewer_id: string;
  reviewee_id: string;
  rating: number;
  comment?: string;
  media_urls?: string[];
  owner_response?: string;
  owner_responded_at?: string;
  created_at: string;
  reviewer_name: string;
  reviewer_avatar?: string;
  reviewer?: {
    id: string;
    username: string;
    name?: string;
    first_name?: string;
    profile_picture_url?: string;
  };
  gig_title?: string;
}

/**
 * Get all reviews for a business
 */
export async function getBusinessReviews(businessId: string, params?: {
  page?: number;
  limit?: number;
  rating?: number;
}): Promise<{
  reviews: BusinessReview[];
  total: number;
  average_rating: number;
  distribution: Record<number, number>;
  page: number;
  limit: number;
}> {
  return get(`/api/businesses/${businessId}/reviews`, params);
}

/**
 * Respond to a review as the business owner
 */
export async function respondToReview(businessId: string, reviewId: string, data: {
  response: string;
}): Promise<{ message: string }> {
  return post(`/api/businesses/${businessId}/reviews/${reviewId}/respond`, data);
}

// ---- Follow / Unfollow ----

export async function followBusiness(businessId: string): Promise<{ following: boolean }> {
  return post(`/api/businesses/${businessId}/follow`);
}

export async function unfollowBusiness(businessId: string): Promise<{ following: boolean }> {
  return del(`/api/businesses/${businessId}/follow`);
}

export async function getFollowStatus(businessId: string): Promise<{
  following: boolean;
  follower_count: number;
}> {
  return get(`/api/businesses/${businessId}/follow/status`);
}

// ---- Profile Views ----

export async function logProfileView(businessId: string, source?: string): Promise<{ logged: boolean }> {
  return post(`/api/businesses/${businessId}/views`, { source: source || 'direct_link' });
}

// ---- Business Inbox ----

/**
 * Where a conversation with a business was opened from (Wave F): the page's own origin when it is known, else the
 * business page itself. The first one becomes the way in of someone who then accepts a quote.
 */
export type InquirySource = BusinessPageSource | 'business_page';

export async function startBusinessInquiry(businessId: string, subject?: string, source?: InquirySource | null): Promise<{
  roomId: string;
  existing: boolean;
}> {
  return post(`/api/businesses/${businessId}/inbox/start`, { subject, ...(source ? { source } : {}) });
}

// ---- Insights (Wave F: GET /api/businesses/:businessId/insights, spec §4.4) ----
// Every Wave F section is optional or nullable: an older server, the business_insights_v2 switch off, or one section
// that timed out on the server (it answers that section null) never breaks a screen. Clients show what the server
// counted and never compute a count, a rate or a trend of their own.

export type InsightsPeriod = '7d' | '30d' | '90d';

/** The previous window of equal length is the comparison; null (Wave F) when that window had nothing. */
export type InsightsTrend = number | null;

export interface InsightsCapabilities {
  /** finance.view: without it the server leaves revenue (and every customer dollar figure) out. */
  can_view_finance: boolean;
  business_map_on?: boolean;
  business_moments_on?: boolean;
  business_pulse_replies_on?: boolean;
  public_scheduling_on?: boolean;
  mail_campaigns_on?: boolean;
}

export interface InsightsViewSource {
  source: string;
  /** The server's words for the source ("Business Map"); absent from older servers. */
  label?: string;
  count: number;
}

export interface InsightsActionTaps {
  total: number;
  trend?: InsightsTrend;
  call?: number;
  directions?: number;
  website?: number;
  message?: number;
  quote?: number;
  book?: number;
}

export interface InsightsFunnel {
  map_card_opens: number;
  /** The same count as views.total; null when views couldn't be counted. */
  profile_views: number | null;
  action_taps: InsightsActionTaps;
}

export interface InsightsTopMoment {
  id: string;
  caption: string | null;
  views: number;
  action_taps: number;
  action_label?: string | null;
  expires_at?: string | null;
}

export interface InsightsPresence {
  moments?: {
    posted_count: number;
    live_now_count: number;
    total_views: number;
    action_taps: number;
    top_moment?: InsightsTopMoment | null;
  } | null;
  pulse_replies?: {
    replies_sent: number;
    helpful_count: number;
    unsolicited_quota?: { used: number; limit: number; remaining: number } | null;
    matched_asks_open?: number;
  } | null;
}

export interface InsightsServices {
  quote_requests: number;
  quotes_sent: number;
  quotes_accepted: number;
  /** Accepted ÷ sent, a whole percent; null when none were sent. */
  quote_acceptance_rate: number | null;
  median_response_minutes: number | null;
  bookings_completed: number;
  bookings_cancelled: number;
  /** Storefront orders (Wave D); the rate is a whole percent, null when none were answered. */
  orders_completed?: number;
  order_acceptance_rate?: number | null;
}

export interface InsightsCustomers {
  /** All-time. */
  total: number;
  new_in_period: number;
  trend?: InsightsTrend;
  paid_customers: number;
  repeat_customers: number;
  /** repeat_customers ÷ paid_customers, a whole percent; null when nobody has paid. */
  repeat_rate: number | null;
  by_source?: { pantopus: number; own: number } | null;
}

/** Money in cents, reconciled with the Monthly Statement. Sent only to people with finance.view. */
export interface InsightsRevenue {
  /** What customers paid (the Monthly Statement's paid_cents). */
  gross_cents: number;
  /** gross − refunded − fees: what the business keeps (the statement's yours_cents). */
  net_cents: number;
  refunded_cents: number;
  /** Pantopus's fee and card fees. */
  fees_cents?: number;
  tips_cents: number;
  paid_transactions: number;
  avg_order_cents: number | null;
  trend?: InsightsTrend;
  by_basis?: { pantopus_cents: number; own_cents: number } | null;
  /** Orders paid at the counter: the business took this money itself, so it is in no payout figure above. */
  pickup_cents?: number;
  pickup_orders?: number;
  /** Orders a gift card or a reward paid for in full: sales, but no new money (the card was sold before). */
  covered_orders?: number;
  /** Everything customers paid: gross + pickup. The Revenue tile. */
  sales_cents?: number;
  sales_count?: number;
  sales_trend?: InsightsTrend;
}

export type LocalPotentialTier = 'forming' | 'ready';

/** A banded reach the server worked out (k-anonymous, step-floored). Clients print `display` and nothing else. */
export interface LocalPotentialRadius {
  radius_miles: number;
  tier: LocalPotentialTier | (string & {});
  count_floor: number | null;
  display: string;
}

export interface LocalPotential {
  is_home_based: boolean;
  default_radius_miles: number;
  radii: LocalPotentialRadius[];
  category_demand_30d?: { tier: 'none' | 'few' | 'active' | (string & {}); count?: number | null; display: string | null } | null;
  mail_cta?: { available: boolean; headline: string; subcopy: string; href?: string | null } | null;
}

export interface InsightsActionQueue {
  unread_messages?: number;
  pending_quotes?: number;
  matched_pulse_asks?: number;
  unreplied_reviews?: number;
  live_moments?: number;
  /** New orders waiting for an answer (Wave D). */
  pending_orders?: number;
}

/**
 * The Insights page as the server wrote it for this reader: every card once, words and numbers, the same on the website and
 * the apps (docs/product/insights-2026-12-25/insights-page-build.md). Draw it as it is; pass over a block or an action this
 * app doesn't know.
 */
export type InsightsTone = 'success' | 'neutral' | (string & {});
export interface InsightsRow { label: string; value: string; sub: string | null; private: boolean; trend?: { text: string; tone: InsightsTone } | null }
export type InsightsAction = 'customers' | 'money' | 'statement' | 'reviews' | 'asks' | 'share_moment' | 'share_page' | 'item' | 'offer' | 'note' | 'booking';
export type InsightsBlock =
  | { kind: 'rows'; rows: InsightsRow[] }
  | { kind: 'table'; columns: string[]; wide?: boolean; rows: Array<{ label: string; values: Array<{ text: string; private: boolean }> }> }
  | { kind: 'chips'; title: string; chips: Array<{ label: string; value: string }> }
  | { kind: 'bars'; tone: string; top: string; from: string; to: string; points: Array<{ label: string; text: string; fraction: number }> }
  /** Weekdays by parts of the day, from 0 (quiet) to 4 (busy); null is closed. */
  | { kind: 'grid'; columns: string[]; legend: [string, string]; rows: Array<{ label: string; levels: Array<number | null>; spoken: string }> }
  | { kind: 'quote'; title: string; text: string; sub: string }
  | { kind: 'say' | 'note' | 'heading'; text: string }
  | { kind: 'button' | 'link'; label: string; action: InsightsAction; item_id?: string }
  | { kind: 'rule' }
  /** The app's own pieces: page views by day, and verified homes nearby. */
  | { kind: 'views' | 'homes'; /** `homes`: whether this person may send mail, or only look at Mail & Offers. */ can_send?: boolean };
export interface InsightsCard { key: string; title: string; wide: number; side: 'leading' | 'trailing'; unavailable: boolean; blocks: InsightsBlock[] }
export interface InsightsTile { key: string; label: string; value: string; sub: string | null; trend: { text: string; tone: InsightsTone } | null; opens: InsightsAction | null }
export interface InsightsPage { version: number; intro: string | null; tiles: InsightsTile[]; cards: InsightsCard[]; foot: string | null }

export interface BusinessInsights {
  /** What to draw; null from an older server, or if it couldn't be written. */
  page?: InsightsPage | null;
  period: string;
  days: number;
  generated_at?: string;
  /** The timezone the server's calendar days are counted in (by_day), when it names one. */
  timezone?: string | null;
  /** The window's bounds (Wave F): [from, to) and the previous window a trend compares with. */
  window?: { from: string; to: string; previous_from: string; previous_to: string } | null;
  /** Sections the server couldn't count this time (each of them is null). */
  unavailable?: string[];
  capabilities?: InsightsCapabilities | null;
  /**
   * Null (Wave F) when the server couldn't count it this time. On views, followers and reviews `trend` stays a whole
   * number for older apps (0 when there is nothing to compare with); `trend_pct` is the Wave F trend, null then.
   */
  views: {
    total: number;
    trend: number;
    trend_pct?: InsightsTrend;
    /** Every calendar day of the window, oldest first, zero-filled by the server (Wave F). */
    by_day: Array<{ date: string; count: number }>;
    by_source: InsightsViewSource[];
  } | null;
  followers: {
    total: number;
    new: number;
    trend: number;
    trend_pct?: InsightsTrend;
  } | null;
  reviews: {
    count: number;
    trend: number;
    trend_pct?: InsightsTrend;
    /** The window's reviews' average (2 decimals); null with none in the window. */
    average_rating: number | null;
    /** All-time count, unreplied count and average (the public page's rating); newer servers. */
    total_count?: number;
    unreplied_count?: number;
    average_rating_all_time?: number | null;
  } | null;
  funnel?: InsightsFunnel | null;
  presence?: InsightsPresence | null;
  services?: InsightsServices | null;
  customers?: InsightsCustomers | null;
  revenue?: InsightsRevenue | null;
  local_potential?: LocalPotential | null;
  action_queue?: InsightsActionQueue | null;
}

/** `refresh` skips the server's one-minute cache (a pull to refresh). */
export async function getBusinessInsights(
  businessId: string,
  period?: InsightsPeriod,
  options?: { refresh?: boolean },
): Promise<BusinessInsights> {
  const params: Record<string, string> = {};
  if (period) params.period = period;
  if (options?.refresh) params.refresh = '1';
  return get(`/api/businesses/${businessId}/insights`, Object.keys(params).length ? params : undefined);
}

/** How often the letter about the business's week comes to its owner's Mail; `yours` is true for that owner, who may change it. */
export type OwnerLetterChoice = 'weekly' | 'monthly' | 'off';
export interface OwnerLetterSetting { owner_letter: OwnerLetterChoice; yours: boolean }

export async function getOwnerLetter(businessId: string): Promise<OwnerLetterSetting> {
  return get<OwnerLetterSetting>(`/api/businesses/${businessId}/owner-letter`);
}

export async function setOwnerLetter(businessId: string, choice: OwnerLetterChoice): Promise<OwnerLetterSetting> {
  return patch<OwnerLetterSetting>(`/api/businesses/${businessId}/owner-letter`, { owner_letter: choice });
}

/** The business's own pause of what Pantopus does for it, for its whole team (profile.edit). Every sentence is the server's. */
export interface AssistantPause { paused: { since: string; line: string } | null; line: string; question: { title: string; text: string } }

export async function getAssistantPause(businessId: string): Promise<AssistantPause> {
  return get<AssistantPause>(`/api/businesses/${businessId}/assistant-pause`);
}

export async function setAssistantPause(businessId: string, paused: boolean): Promise<AssistantPause> {
  return patch<AssistantPause>(`/api/businesses/${businessId}/assistant-pause`, { paused });
}

/** The business's banded verified-home reach on its own (insights.view; cached five minutes on the server). */
export async function getLocalPotential(businessId: string): Promise<LocalPotential> {
  const res = await get<LocalPotential | { local_potential: LocalPotential }>(`/api/businesses/${businessId}/local-potential`);
  return 'local_potential' in res ? res.local_potential : res;
}

// ---- Public funnel events (Wave F §4.1: POST /api/businesses/:businessId/public-events) ----

export type BusinessPublicEvent =
  | 'map_card_open'
  | 'cta_call'
  | 'cta_directions'
  | 'cta_website'
  | 'cta_message'
  | 'cta_quote'
  | 'cta_book';

export type BusinessPublicEventSource = 'business_map' | 'business_page' | 'business_moment' | 'pulse_reply' | 'search' | 'global_search' | 'plan' | 'mail_coupon' | 'mail_offer' | 'mail_note' | 'mcp_agent';

/**
 * Where a visit to a business's page came from (BusinessProfileView.source; the server's allowlist). `mail_offer` (an opened
 * Local Offer) and `mail_note` (a customer note) are for counting only: an order says 'business_page' for them.
 */
export type BusinessPageSource = 'business_map' | 'business_moment' | 'pulse_reply' | 'search' | 'global_search' | 'plan' | 'mail_coupon' | 'mail_offer' | 'mail_note' | 'mcp_agent' | 'direct_link';

export const BUSINESS_PAGE_SOURCES: readonly BusinessPageSource[] = [
  'business_map', 'business_moment', 'pulse_reply', 'search', 'global_search', 'plan', 'mail_coupon', 'mail_offer', 'mail_note',
  'mcp_agent', 'direct_link',
];

export function isBusinessPageSource(value: unknown): value is BusinessPageSource {
  return typeof value === 'string' && (BUSINESS_PAGE_SOURCES as readonly string[]).indexOf(value) >= 0;
}

/**
 * Count one tap on a business's map card or page (fire-and-forget). The request outlives the page (keepalive), so a
 * tap that leaves for a call, a route or another page is still counted, and nothing waits for it or reports a failure.
 * The server keeps only the business, the event and its source: never who tapped.
 */
export function sendBusinessPublicEvent(businessId: string, event: BusinessPublicEvent, source: BusinessPublicEventSource): void {
  if (!businessId || typeof fetch !== 'function') return;
  try {
    const url = `${getApiBaseUrl()}/api/businesses/${encodeURIComponent(businessId)}/public-events`;
    void fetch(url, {
      method: 'POST',
      keepalive: true,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...fetchAuthHeaders('POST') },
      body: JSON.stringify({ event, source }),
    }).catch(() => { /* a lost count never interrupts the person */ });
  } catch {
    /* a lost count never interrupts the person */
  }
}

// ---- Catalog Reorder ----

export async function reorderCatalogItems(businessId: string, items: Array<{ id: string; sort_order: number }>): Promise<{
  message: string;
  count: number;
}> {
  return post(`/api/businesses/${businessId}/catalog/items/reorder`, { items });
}

// ---- Catalog Checkout (Donate / Purchase) ----

export interface CatalogCheckoutResult {
  client_secret: string;
  payment_intent_id: string;
  payment_id: string;
  amount_cents: number;
  fee_cents: number;
  net_to_business: number;
  tax_deductible?: boolean;
  item_name: string;
}

export async function donateToCatalogItem(
  businessId: string,
  itemId: string,
  data: { amount_cents: number; donor_user_id?: string },
): Promise<CatalogCheckoutResult> {
  return post(`/api/businesses/${businessId}/catalog/${itemId}/donate`, data);
}

export async function purchaseCatalogItem(
  businessId: string,
  itemId: string,
  data?: { payment_method_id?: string },
): Promise<CatalogCheckoutResult> {
  return post(`/api/businesses/${businessId}/catalog/${itemId}/purchase`, data || {});
}

// ---- Catalog Booking Request ----

export async function requestCatalogBooking(
  businessId: string,
  itemId: string,
): Promise<{ booking_id: string; item_name: string; business_name: string; avg_response_minutes: number | null }> {
  return post(`/api/businesses/${businessId}/catalog/${itemId}/request`, {});
}

// ---- Page Revision Restore ----

export async function restorePageRevision(businessId: string, pageId: string, revision: number): Promise<{
  message: string;
  restored_revision: number;
  draft_revision: number;
}> {
  return post(`/api/businesses/${businessId}/pages/${pageId}/revisions/${revision}/restore`);
}

// ---- Business Private (Legal/Finance) ----

export interface BusinessPrivateData {
  business_user_id: string;
  legal_name?: string;
  tax_id_last4?: string;
  support_email?: string;
  banking_info?: Record<string, any>;
  legal_doc_ids?: string[];
  created_at?: string;
  updated_at?: string;
}

export async function getBusinessPrivate(businessId: string): Promise<{ private: BusinessPrivateData }> {
  return get(`/api/businesses/${businessId}/private`);
}

export async function updateBusinessPrivate(businessId: string, data: Partial<{
  legal_name: string;
  tax_id_last4: string;
  support_email: string;
  banking_info: Record<string, any>;
  legal_doc_ids: string[];
}>): Promise<{ private: BusinessPrivateData }> {
  return patch(`/api/businesses/${businessId}/private`, data);
}

// ---- Verification ----

export const getVerificationStatus = (businessId: string) =>
  get<VerificationStatus>(`/api/businesses/${businessId}/verify/status`);

export const selfAttest = (businessId: string, data: { legal_name: string; address_confirmed: boolean }) =>
  post<{ verification_status: string; message: string }>(`/api/businesses/${businessId}/verify/self-attest`, data);

export const uploadVerificationEvidence = (businessId: string, data: { evidence_type: string; file_id: string }) =>
  post<{ evidence_id: string; status: string; message: string }>(`/api/businesses/${businessId}/verify/upload-evidence`, data);

export const reviewVerificationEvidence = (businessId: string, data: { evidence_id: string; decision: 'approved' | 'rejected'; notes?: string }) =>
  post<{ verification_status: string; evidence_status: string }>(`/api/businesses/${businessId}/verify/review`, data);

// ---- Founding Offer ----

export const getFoundingOfferStatus = () =>
  get<FoundingOfferStatus>('/api/businesses/founding-offer/status');

export const claimFoundingOffer = (businessId: string) =>
  post<FoundingSlotClaim>(`/api/businesses/${businessId}/founding-offer/claim`);

// ---- Business Posts ----

export const createBusinessPost = (businessId: string, data: {
  content: string;
  title?: string;
  postType?: string;
  mediaUrls?: string[];
  mediaTypes?: string[];
  tags?: string[];
  audience?: string;
  targetPlaceId?: string;
  latitude?: number;
  longitude?: number;
  locationName?: string;
  locationAddress?: string;
  eventDate?: string;
  eventEndDate?: string;
  eventVenue?: string;
  dealExpiresAt?: string;
  dealBusinessName?: string;
  serviceCategory?: string;
}) =>
  post<{ message: string; post: any }>(`/api/businesses/${businessId}/posts`, data);

export const getBusinessPosts = (businessId: string, params?: { page?: number; page_size?: number }) =>
  get<{ posts: any[]; pagination: any }>(`/api/businesses/${businessId}/posts`, params);

export interface MatchedPostsResponse {
  weekly_replies?: {
    used: number;
    limit: number;
    remaining: number;
    resets_at: string | null;
  };
  can_reply_as_business?: boolean;
  verification_required?: boolean;
  attachment_choices?: {
    catalog_items: { id: string; name: string; kind: string; price_cents: number | null; label: string }[];
    plans: { plan_id: string; title: string; event_date: string | null }[];
    booking_links: { event_type_id: string; name: string; default_duration: number; price_cents: number }[];
  } | null;
  posts: any[];
  pagination: any;
}

export const getMatchedPosts = (businessId: string, params?: { page?: number; page_size?: number }) =>
  get<MatchedPostsResponse>(`/api/businesses/${businessId}/matched-posts`, params);

// ---- Business Stripe Connect ----

export const connectBusinessStripe = (businessId: string, data?: { country?: string; businessType?: string }) =>
  post<{ message: string; account: any; stripeAccountId: string }>(`/api/businesses/${businessId}/stripe/connect`, data || {});

export const getBusinessStripeAccount = (businessId: string) =>
  get<{ account: any }>(`/api/businesses/${businessId}/stripe/account`);

export const refreshBusinessStripeLink = (businessId: string) =>
  post<{ accountLink: string; expiresAt: string }>(`/api/businesses/${businessId}/stripe/refresh-link`);

export const getBusinessStripeDashboardLink = (businessId: string) =>
  post<{ dashboardUrl: string }>(`/api/businesses/${businessId}/stripe/dashboard-link`);

// ---- Business Invoices ----

export interface InvoiceLineItem {
  description: string;
  amount_cents: number;
  quantity: number;
}

export interface BusinessInvoice {
  id: string;
  business_user_id: string;
  recipient_user_id: string;
  gig_id: string | null;
  line_items: InvoiceLineItem[];
  subtotal_cents: number;
  fee_cents: number;
  total_cents: number;
  currency: string;
  status: 'draft' | 'sent' | 'viewed' | 'paid' | 'void' | 'overdue';
  due_date: string | null;
  memo: string | null;
  created_at: string;
  paid_at: string | null;
  payment_id: string | null;
  recipient?: { id: string; name: string; username: string; profile_picture_url?: string };
  business?: { id: string; name: string; username: string; profile_picture_url?: string };
  /** Money loop (absent from older servers): a business's invoice or a person's request, who asked, and its state. */
  kind?: 'invoice' | 'request' | 'payment';
  from?: { id: string; name: string; username?: string | null; profile_picture_url?: string | null; is_business: boolean };
  state?: 'to_pay' | 'paid' | 'cancelled' | 'declined' | 'refunded' | 'partly_refunded';
  label?: string;
}

/** Someone a crew can pick when sending an invoice, and how the crew knows them. */
export interface InvoiceRecipient {
  id: string;
  name: string;
  username: string;
  profile_picture_url: string | null;
  relation: 'invoiced' | 'booked' | 'hired' | 'messaged' | 'connection' | 'customer';
}

/**
 * People this crew can invoice: those it already knows (invoiced, booked, hired it, messaged it)
 * and the sender's connections, matched by name or username. Never an open member search.
 */
export const getInvoiceRecipients = (businessId: string, q?: string) =>
  get<{ people: InvoiceRecipient[] }>(`/api/businesses/${businessId}/invoice-recipients`, q ? { q } : undefined);

export const createBusinessInvoice = (businessId: string, data: {
  recipient_user_id: string;
  line_items: InvoiceLineItem[];
  gig_id?: string | null;
  due_date?: string | null;
  memo?: string | null;
  /** Kept across retries of one draft: a retry answers with the invoice already sent. */
  client_request_id?: string;
}) =>
  post<{ invoice: BusinessInvoice }>(`/api/businesses/${businessId}/invoices`, data);

export const getBusinessInvoices = (businessId: string, params?: { page?: number; page_size?: number; status?: string }) =>
  get<{ invoices: BusinessInvoice[]; pagination: { page: number; page_size: number; total: number } }>(`/api/businesses/${businessId}/invoices`, params);

export const getBusinessInvoice = (businessId: string, invoiceId: string) =>
  get<{ invoice: BusinessInvoice }>(`/api/businesses/${businessId}/invoices/${invoiceId}`);

export const voidBusinessInvoice = (businessId: string, invoiceId: string) =>
  patch<{ invoice: BusinessInvoice }>(`/api/businesses/${businessId}/invoices/${invoiceId}`, { status: 'void' });

export const payInvoice = (invoiceId: string, data?: { payment_method_id?: string }) =>
  post<{ client_secret: string; payment_intent_id: string; payment_id: string; amount_cents: number; fee_cents: number }>(
    `/api/businesses/invoices/${invoiceId}/pay`, data || {}
  );

export const getReceivedInvoices = (params?: { page?: number; page_size?: number; state?: 'owed' | 'paid' }) =>
  get<{ invoices: BusinessInvoice[]; pagination: { page: number; page_size: number; total: number } }>('/api/businesses/invoices/received', params);

export const getReceivedInvoice = (invoiceId: string) =>
  get<{ invoice: BusinessInvoice }>(`/api/businesses/invoices/${invoiceId}`);

export const confirmInvoicePayment = (invoiceId: string) =>
  post<{ invoice: BusinessInvoice }>(`/api/businesses/invoices/${invoiceId}/confirm`, {});

// ---- Signed-out public catalog & registry search (Track G2: /businesses + homepage door) ----

export interface PublicBusinessBadge {
  label: string;
  status: string | null;
  checked_on: string | null;
}

export interface PublicBusinessSearchCandidate {
  candidate_id: string;
  claim_candidate_id: string | null;
  name: string;
  category: string | null;
  kind: string | null;
  city: string | null;
  state: string | null;
  zipcode: string | null;
  already_claimed: boolean;
  claimed_username: string | null;
  badges: PublicBusinessBadge[];
  has_website: boolean;
  proof_methods: string[];
}

export interface PublicBusinessSearchResponse {
  results: PublicBusinessSearchCandidate[];
  phone_requires_signin: boolean;
  sources: { records: string; catalog: string; map: string };
}

export const findPublicBusinesses = (params: { q: string; city?: string; state?: string }) =>
  get<PublicBusinessSearchResponse>('/api/public/businesses/find', {
    q: params.q,
    ...(params.city ? { city: params.city } : {}),
    ...(params.state ? { state: params.state } : {}),
  });
