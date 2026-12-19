// ============================================================
// THE REGISTER, KEPT IN STEP (Wave D, pillar 3): Square, Shopify and Stripe Products.
// backend/routes/businessPosSync.js. Reading and "Sync now" need catalog.edit; connecting, changing and disconnecting
// need catalog.manage. A provider that isn't set up on this server says `configured: false` ("Coming soon").
// ============================================================

import { del, get, patch, post } from '../client';

export type PosProvider = 'square' | 'shopify' | 'stripe_products';

export interface PosConnection {
  provider: PosProvider | (string & {});
  label: string;
  configured: boolean;
  /** Why not: not set up on this server ("Coming soon"), or payouts first. */
  unavailable_reason?: 'not_configured' | 'payouts_not_ready' | (string & {}) | null;
  needs_shop_domain?: boolean;
  connected: boolean;
  // The rest comes once it is connected. `needs_reauth`: it stopped, and connecting again starts it.
  status?: 'active' | 'needs_reauth' | 'disconnected' | (string & {}) | null;
  merchant_label?: string | null;
  shop_domain?: string | null;
  external_location_id?: string | null;
  available_locations?: { id: string; name: string }[] | null;
  sync_catalog?: boolean;
  sync_inventory?: boolean;
  push_orders?: boolean;
  push_orders_available?: boolean;
  synced_items_count?: number | null;
  last_synced_at?: string | null;
  /** `syncing` is read again every two seconds. */
  last_sync_status?: 'ok' | 'syncing' | 'error' | (string & {}) | null;
  last_sync_error?: string | null;
  connected_at?: string | null;
}

/** The dashboard's line about each connection. */
export interface PosConnectionSummary {
  provider: PosProvider | (string & {});
  status: string | null;
  last_synced_at: string | null;
  synced_items_count: number | null;
}

/** Square and Shopify answer where to sign in; Stripe Products is read at once and answers what came in. */
export type PosConnectResult =
  | { authorize_url: string; expires_at?: string }
  | { authorize_url?: undefined; synced_items_count: number; created_count: number; updated_count: number; connection?: PosConnection };

export interface PosSyncResult {
  created_count: number;
  updated_count: number;
  archived_count: number;
  synced_at: string;
}

const base = (businessId: string) => `/api/businesses/${encodeURIComponent(businessId)}/pos`;

export const listConnections = (businessId: string) => get<{ providers: PosConnection[] }>(`${base(businessId)}/connections`);

/** `shop_domain` ("your-shop.myshopify.com") for Shopify only. 503 POS_NOT_CONFIGURED | POS_UPSTREAM_UNAVAILABLE. */
export const connect = (businessId: string, provider: PosProvider | string, data: { shop_domain?: string } = {}) =>
  post<PosConnectResult>(`${base(businessId)}/${provider}/connect`, data);

/**
 * The last step for Square and Shopify: the dashboard opens with `pos=connected&ticket=…`, and whoever started it, signed
 * in, hands the ticket in (ten minutes). 409 POS_STATE_EXPIRED | POS_ACCOUNT_IN_USE. The first sync has then started.
 */
export const finishConnect = (businessId: string, provider: PosProvider | string, ticket: string) =>
  post<{ connection: PosConnection }>(`${base(businessId)}/${provider}/connect/finish`, { ticket });

/** 409 POS_NOT_CONNECTED | POS_NEEDS_REAUTH | POS_LOCATION_REQUIRED | POS_SYNC_IN_PROGRESS, 429 RATE_LIMITED (one a minute). */
export const syncNow = (businessId: string, provider: PosProvider | string) =>
  post<PosSyncResult>(`${base(businessId)}/${provider}/sync`, {});

export const updateConnection = (businessId: string, provider: PosProvider | string, data: {
  external_location_id?: string;
  sync_catalog?: boolean;
  sync_inventory?: boolean;
  push_orders?: boolean;
}) => patch<{ connection: PosConnection }>(`${base(businessId)}/${provider}`, data);

/** The items stay, editable here, unless `keep_items` is false. */
export const disconnect = (businessId: string, provider: PosProvider | string, data: { keep_items?: boolean } = {}) =>
  del<{ disconnected: boolean }>(`${base(businessId)}/${provider}`, data);
