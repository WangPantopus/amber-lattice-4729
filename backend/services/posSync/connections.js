'use strict';

/**
 * A business's connections to Square, Shopify and Stripe Products ("BusinessCommerceConnection"), and their tokens.
 *
 * The row keeps the provider's tokens sealed (tokenCrypto) and nothing here ever returns or logs one: `view` is the
 * only shape that leaves the server, and it has no token, scope, cursor or webhook id in it. What the provider calls
 * the merchant, its locations, which of the business's places it is at (registerPlace.js), where the last sync stopped and a connect that is waiting to be finished are kept
 * together as JSON in `sync_cursor` (`state`).
 *
 * Disconnecting wipes the tokens from the row first and whatever else happens after.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const tokenCrypto = require('./tokenCrypto');
const { LABELS, PosError, needsReauth, notConnected, notConfigured } = require('./shared');

const TABLE = 'BusinessCommerceConnection';
const SYNC_STALE_MS = 5 * 60 * 1000;
// Square's tokens last 30 days, Shopify's one hour: a day early would refresh Shopify's on every call.
const REFRESH_EARLY_MS = { square: 24 * 60 * 60 * 1000, shopify: 10 * 60 * 1000 };
// One refresh of a connection at a time: a refresh token may work only once.
const refreshing = new Map();

const bound = (row, field) => `${row.business_user_id}:${row.provider}:${field}`;

/** Where the kept state can't be read, or its place is none we write: which place the register is at isn't known (registerPlace.js). Never taken for "not answered". */
const UNKNOWN_PLACE = 'unknown';
/** It was answered for another of the provider's locations: to be answered again before anything is sent. */
const ASK_AGAIN = 'again';
const ANSWERS = ['all', ASK_AGAIN];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The JSON kept in sync_cursor: { merchant_label, locations, cursor, pending, place_id }. `place_id` is only there once it was answered: a place,
 * 'all', 'again', or 'unknown' for a state that can't be read. So a later write of the state keeps that it isn't known.
 */
function stateOf(row) {
  if (row?.sync_cursor === null || row?.sync_cursor === undefined) return {};
  let state = null;
  try { state = JSON.parse(row.sync_cursor); } catch (_) { /* unreadable, below */ }
  if (!state || typeof state !== 'object' || Array.isArray(state)) return { place_id: UNKNOWN_PLACE };
  if (!Object.hasOwn(state, 'place_id')) return state;
  return { ...state, place_id: ANSWERS.includes(state.place_id) || UUID.test(String(state.place_id)) ? state.place_id : UNKNOWN_PLACE };
}

async function read(businessUserId, provider) {
  const { data, error } = await supabaseAdmin.from(TABLE).select('*').eq('business_user_id', businessUserId).eq('provider', provider).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

async function list(businessUserId) {
  const { data, error } = await supabaseAdmin.from(TABLE).select('*').eq('business_user_id', businessUserId);
  if (error) throw new Error(error.message);
  return data || [];
}

/** The live connection of a provider's merchant (a webhook names only the merchant). */
async function byMerchant(provider, merchantExternalId) {
  const { data, error } = await supabaseAdmin.from(TABLE).select('*').eq('provider', provider)
    .eq('merchant_external_id', String(merchantExternalId)).in('status', ['active', 'needs_reauth']).limit(5);
  if (error) throw new Error(error.message);
  return data || [];
}

const isLive = (row) => Boolean(row) && (row.status === 'active' || row.status === 'needs_reauth');

async function patch(row, change) {
  const next = { ...change, updated_at: new Date().toISOString() };
  if (Object.hasOwn(change, 'state')) {
    next.sync_cursor = JSON.stringify(change.state);
    delete next.state;
  }
  const { data, error } = await supabaseAdmin.from(TABLE).update(next).eq('id', row.id).select('*').maybeSingle();
  if (error) throw new Error(error.message);
  return data || { ...row, ...next };
}

/**
 * The same write, made only if nobody has written the row since `row` was read (so a one-time value in it is used by
 * one caller only). Every write here sets `updated_at`, so that one short value stands for the whole row: comparing
 * the kept state itself would put a text that grows with a merchant's locations into the request's address.
 * Answers the new row, or null when another write got there first.
 */
async function patchIfUnchanged(row, change) {
  const next = { ...change, updated_at: new Date().toISOString() };
  if (Object.hasOwn(change, 'state')) {
    next.sync_cursor = JSON.stringify(change.state);
    delete next.state;
  }
  // Never the same stamp as the one being replaced, or a second caller holding the old row would match too.
  if (new Date(next.updated_at).getTime() === new Date(row.updated_at).getTime()) next.updated_at = new Date(Date.now() + 1).toISOString();
  const { data, error } = await supabaseAdmin.from(TABLE).update(next).eq('id', row.id).eq('updated_at', row.updated_at).select('*');
  if (error) throw new Error(error.message);
  return data?.[0] || null;
}

/**
 * A write of the kept state that loses nothing written meanwhile: the row is read, `make` says what to change on it as it is now (null: nothing),
 * and that is written only if nobody was faster; else once more. Answers the row as it is then, or null when there is none.
 */
async function patchState(businessUserId, provider, make) {
  for (let tries = 0; tries < 8; tries += 1) {
    // eslint-disable-next-line no-await-in-loop -- again only when somebody wrote the row in between
    const row = await read(businessUserId, provider);
    // eslint-disable-next-line no-await-in-loop
    const change = row ? await make(row) : null;
    if (!change) return row;
    // eslint-disable-next-line no-await-in-loop
    const saved = await patchIfUnchanged(row, change);
    if (saved) return saved;
  }
  throw new PosError('POS_BUSY', "That didn't go through. Please try again.");
}

/** Seals a provider's tokens as the row's columns. */
function sealed(row, { accessToken, refreshToken = null, expiresAt = null }) {
  return {
    access_token_enc: tokenCrypto.encrypt(accessToken, bound(row, 'access')),
    refresh_token_enc: refreshToken ? tokenCrypto.encrypt(refreshToken, bound(row, 'refresh')) : null,
    token_expires_at: expiresAt || null,
  };
}

/** A fresh access token, sealed on the row. When the provider refuses ours because another server just renewed it: that one. */
async function renewed(row, refresh, refreshToken) {
  let fresh;
  try {
    fresh = await refresh(refreshToken);
  } catch (err) {
    if (!(err instanceof PosError && err.code === 'POS_NEEDS_REAUTH')) throw err;
    const now = await read(row.business_user_id, row.provider).catch(() => null);
    if (now?.status === 'active' && now.access_token_enc && now.access_token_enc !== row.access_token_enc
      && Date.parse(now.token_expires_at) > Date.now()) {
      return tokenCrypto.open(now.access_token_enc, bound(now, 'access')).value;
    }
    await markNeedsReauth(row);
    throw err;
  }
  await patch(row, sealed(row, { accessToken: fresh.accessToken, refreshToken: fresh.refreshToken || refreshToken, expiresAt: fresh.expiresAt }));
  return fresh.accessToken;
}

/**
 * The access token for a call, in memory only. Refreshes one that is about to run out (`refresh(refreshToken)` is the
 * provider's own), and seals again a token still held under the old key. Throws POS_NEEDS_REAUTH when the provider no
 * longer accepts what we hold, and marks the row so.
 */
async function accessToken(row, refresh = null) {
  if (!row || row.status !== 'active') throw row?.status === 'needs_reauth' ? needsReauth(row.provider) : notConnected();
  if (!tokenCrypto.isConfigured()) throw notConfigured();
  let access;
  let refreshToken = null;
  let rotate = false;
  try {
    const opened = tokenCrypto.open(row.access_token_enc, bound(row, 'access'));
    access = opened.value;
    rotate = opened.usedPreviousKey;
    if (row.refresh_token_enc) {
      const openedRefresh = tokenCrypto.open(row.refresh_token_enc, bound(row, 'refresh'));
      refreshToken = openedRefresh.value;
      rotate = rotate || openedRefresh.usedPreviousKey;
    }
  } catch (err) {
    // A token nobody can open is as good as none: the owner reconnects.
    logger.warn('posSync.token_unreadable', { connectionId: row.id, provider: row.provider, reason: err.code || 'unknown' });
    await markNeedsReauth(row);
    throw needsReauth(row.provider);
  }
  const expires = row.token_expires_at ? Date.parse(row.token_expires_at) : null;
  if (refresh && refreshToken && expires && expires - Date.now() < (REFRESH_EARLY_MS[row.provider] || 0)) {
    if (!refreshing.has(row.id)) {
      refreshing.set(row.id, renewed(row, refresh, refreshToken).finally(() => refreshing.delete(row.id)));
    }
    try {
      return await refreshing.get(row.id);
    } catch (err) {
      // The provider is down but the token still has time: use it.
      if (err instanceof PosError && err.code === 'POS_UPSTREAM_UNAVAILABLE' && expires > Date.now() + 60000) return access;
      throw err;
    }
  }
  if (rotate) {
    await patch(row, sealed(row, { accessToken: access, refreshToken, expiresAt: row.token_expires_at })).catch((err) => {
      logger.warn('posSync.reseal_failed', { connectionId: row.id, error: err.message });
    });
  }
  return access;
}

async function markNeedsReauth(row) {
  await patch(row, { status: 'needs_reauth', last_sync_status: 'error', last_sync_error: `Reconnect ${LABELS[row.provider]} to keep it in sync.` })
    .catch((err) => logger.warn('posSync.mark_reauth_failed', { connectionId: row.id, error: err.message }));
}

/** Wipes every secret from the row and marks it disconnected. */
async function wipe(row) {
  return patch(row, {
    status: 'disconnected', access_token_enc: null, refresh_token_enc: null, token_expires_at: null, scopes: [], webhook_id: null,
    sync_cursor: null, external_location_id: null, last_sync_status: null, last_sync_error: null,
  });
}

/** `'ok' | 'syncing' | 'error' | null`; a sync that has said "syncing" for too long is taken to have died. */
function syncStatus(row) {
  if (row.last_sync_status !== 'syncing') return ['ok', 'error'].includes(row.last_sync_status) ? row.last_sync_status : null;
  return Date.now() - Date.parse(row.updated_at) > SYNC_STALE_MS ? 'error' : 'syncing';
}

/** A stored time as the wire writes times (2026-12-19T17:58:00.000Z); null for none or one that can't be read. */
function isoTime(value) {
  const at = value ? new Date(value) : null;
  return at && !Number.isNaN(at.getTime()) ? at.toISOString() : null;
}

/** What a client sees of a provider for this business (addendum S1). `row` may be null or disconnected. */
function view(provider, row, { configured, unavailableReason = null, syncedItemsCount = 0 }) {
  const base = {
    provider, label: LABELS[provider], configured: Boolean(configured), connected: isLive(row),
    status: isLive(row) ? row.status : null,
    needs_shop_domain: provider === 'shopify',
    unavailable_reason: configured ? null : unavailableReason,
  };
  if (!isLive(row)) return base;
  const state = stateOf(row);
  const status = syncStatus(row);
  return {
    ...base,
    merchant_label: state.merchant_label || LABELS[provider],
    shop_domain: row.shop_domain || null,
    external_location_id: row.external_location_id || null,
    available_locations: Array.isArray(state.locations) ? state.locations.map((l) => ({ id: String(l.id), name: String(l.name || l.id) })) : [],
    sync_catalog: row.sync_catalog !== false,
    sync_inventory: row.sync_inventory !== false,
    push_orders: provider !== 'stripe_products' && row.push_orders === true,
    push_orders_available: provider !== 'stripe_products',
    synced_items_count: syncedItemsCount,
    last_synced_at: isoTime(row.last_synced_at),
    last_sync_status: status,
    last_sync_error: status === 'error' ? (row.last_sync_error || 'The last sync did not finish. Try "Sync now".') : null,
    connected_at: isoTime(row.created_at),
  };
}

module.exports = { TABLE, UNKNOWN_PLACE, ASK_AGAIN, stateOf, read, list, byMerchant, isLive, patch, patchIfUnchanged, patchState, sealed, accessToken, markNeedsReauth, wipe, syncStatus, view, bound, isoTime };
