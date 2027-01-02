'use strict';

/**
 * Square (Wave D, pillar 3): connect with OAuth, read the seller's catalog and stock at one location, hear about
 * changes by webhook, and, when the business turns it on, hand an accepted order to the Square POS.
 *
 * Permissions asked for, and no more (D-INV-7): ITEMS_READ, INVENTORY_READ, ORDERS_WRITE, MERCHANT_PROFILE_READ (the
 * business's name and its locations). Nothing here reads a seller's payments, payouts or customers.
 *
 * Offered only while SQUARE_CLIENT_ID and SQUARE_CLIENT_SECRET are set (and tokens can be sealed); webhooks also need
 * SQUARE_WEBHOOK_SIGNATURE_KEY. SQUARE_ENV=production talks to Square itself; anything else, to Square's sandbox.
 * Square delivers one application's webhooks to one address (set in its Developer Console): /api/webhooks/pos/square.
 */

const crypto = require('node:crypto');
const tokenCrypto = require('./tokenCrypto');
const { PosError, env, call, jsonHeaders, upstream, needsReauth, callbackUrl, webhookUrl, usdCents, clip } = require('./shared');

const KEY = 'square';
const SCOPES = ['ITEMS_READ', 'INVENTORY_READ', 'ORDERS_WRITE', 'MERCHANT_PROFILE_READ'];
const API_VERSION = '2026-11-18';
const MAX_PAGES = 40;

const configured = () => Boolean(env('SQUARE_CLIENT_ID') && env('SQUARE_CLIENT_SECRET') && tokenCrypto.isConfigured());
const webhooksConfigured = () => Boolean(env('SQUARE_WEBHOOK_SIGNATURE_KEY'));

const base = () => (env('SQUARE_ENV') === 'production' ? 'https://connect.squareup.com' : 'https://connect.squareupsandbox.com');

const authHeaders = (accessToken) => jsonHeaders({ Authorization: `Bearer ${accessToken}`, 'Square-Version': API_VERSION });

/** A call made with the seller's token: 401 means the seller took the permission back. */
async function api(accessToken, path, { method = 'GET', body = null } = {}) {
  const { status, body: answer } = await call(KEY, `${base()}${path}`, {
    method, headers: authHeaders(accessToken), ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (status === 401 || status === 403) throw needsReauth(KEY);
  if (status < 200 || status > 299 || !answer) throw upstream(KEY, `status ${status}`);
  return answer;
}

function authorizeUrl({ state }) {
  const query = new URLSearchParams({ client_id: env('SQUARE_CLIENT_ID'), scope: SCOPES.join(' '), session: 'false', state, redirect_uri: callbackUrl(KEY) });
  return `${base()}/oauth2/authorize?${query}`;
}

async function token(body) {
  const { status, body: answer } = await call(KEY, `${base()}/oauth2/token`, {
    method: 'POST', headers: jsonHeaders({ 'Square-Version': API_VERSION }),
    body: JSON.stringify({ client_id: env('SQUARE_CLIENT_ID'), client_secret: env('SQUARE_CLIENT_SECRET'), redirect_uri: callbackUrl(KEY), ...body }),
  });
  if (status === 400 || status === 401) throw needsReauth(KEY);
  if (status !== 200 || !answer?.access_token) throw upstream(KEY, `status ${status}`);
  return {
    accessToken: answer.access_token, refreshToken: answer.refresh_token || null,
    expiresAt: answer.expires_at && !Number.isNaN(Date.parse(answer.expires_at)) ? new Date(answer.expires_at).toISOString() : null,
    merchantId: answer.merchant_id ? String(answer.merchant_id) : null,
  };
}

/** The code a seller came back with, for tokens. A code Square refuses is a failed connect, not a provider outage. */
async function exchange({ code }) {
  let got;
  try {
    got = await token({ grant_type: 'authorization_code', code });
  } catch (err) {
    if (err instanceof PosError && err.code === 'POS_NEEDS_REAUTH') throw new PosError('POS_CONNECT_FAILED', "Square didn't accept that sign-in. Please start again.");
    throw err;
  }
  if (!got.merchantId) throw upstream(KEY, 'no merchant');
  return { ...got, scopes: SCOPES, shopDomain: null };
}

const refresh = (refreshToken) => token({ grant_type: 'refresh_token', refresh_token: refreshToken });

/** Gives the permission back. Best effort: the row's tokens are wiped whatever Square answers. */
async function revoke(accessToken, _row = null, { onlyThisToken = false } = {}) {
  await call(KEY, `${base()}/oauth2/revoke`, {
    method: 'POST', headers: jsonHeaders({ Authorization: `Client ${env('SQUARE_CLIENT_SECRET')}`, 'Square-Version': API_VERSION }),
    body: JSON.stringify({ client_id: env('SQUARE_CLIENT_ID'), access_token: accessToken, ...(onlyThisToken ? { revoke_only_access_token: true } : {}) }),
  });
}

/** The seller's business name and the locations that are open. */
async function profile(accessToken) {
  const [merchant, locations] = await Promise.all([api(accessToken, '/v2/merchants/me'), api(accessToken, '/v2/locations')]);
  return {
    merchantLabel: clip(merchant.merchant?.business_name, 120) || 'Square',
    locations: (locations.locations || []).filter((l) => l.status === 'ACTIVE' && l.id)
      .map((l) => ({ id: String(l.id), name: clip(l.name, 120) || String(l.id) })).slice(0, 50),
  };
}

// Square sends each seller's events to the application's one address: nothing to register for a seller.
const registerWebhooks = async () => null;

const KIND_OF = { FOOD_AND_BEV: 'menu_item', APPOINTMENTS_SERVICE: 'service', EVENT: 'event', DIGITAL: 'other', DONATION: 'other', MEMBERSHIP: 'membership' };

const soldAt = (object, locationId) => object.present_at_all_locations !== false
  ? !(object.absent_at_location_ids || []).includes(locationId)
  : (object.present_at_location_ids || []).includes(locationId);

/** Every catalog object of the wanted types: all of them, or those changed since `since` (deleted ones included). */
async function catalogObjects(accessToken, since) {
  const objects = [];
  let cursor = null;
  let latest = null;
  let truncated = true;
  let optionsChanged = false;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    let answer;
    if (since) {
      answer = await api(accessToken, '/v2/catalog/search', {
        method: 'POST',
        body: { object_types: ['ITEM', 'CATEGORY', 'IMAGE', 'MODIFIER_LIST'], begin_time: since, include_deleted_objects: true, include_related_objects: true, ...(cursor ? { cursor } : {}) },
      });
      objects.push(...(answer.related_objects || []));
    } else {
      answer = await api(accessToken, `/v2/catalog/list?${new URLSearchParams({ types: 'ITEM,CATEGORY,IMAGE,MODIFIER_LIST', ...(cursor ? { cursor } : {}) })}`);
    }
    objects.push(...(answer.objects || []));
    optionsChanged ||= (answer.objects || []).some((object) => object.type === 'MODIFIER_LIST');
    latest = answer.latest_time || latest;
    cursor = answer.cursor || null;
    if (!cursor) {
      truncated = false;
      break;
    }
  }
  return { objects, latest, truncated, optionsChanged };
}

/** Units in stock by variation id, at one location. */
async function stockCounts(accessToken, variationIds, locationId) {
  const counts = new Map();
  for (let i = 0; i < variationIds.length; i += 100) {
    let cursor = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answer = await api(accessToken, '/v2/inventory/counts/batch-retrieve', {
        method: 'POST',
        body: { catalog_object_ids: variationIds.slice(i, i + 100), location_ids: [locationId], states: ['IN_STOCK'], ...(cursor ? { cursor } : {}) },
      });
      for (const count of answer.counts || []) {
        const n = Number(count.quantity);
        if (count.catalog_object_id && Number.isFinite(n)) counts.set(String(count.catalog_object_id), Math.max(0, Math.floor(n)));
      }
      cursor = answer.cursor || null;
      if (!cursor) break;
    }
  }
  return counts;
}

/** What Square has of these variations now, as changes for the sync engine. One it says nothing about has none left. */
async function stockNow(accessToken, row, variationIds) {
  const ids = [...new Set(variationIds.map(String))];
  const counts = await stockCounts(accessToken, ids, row.external_location_id);
  return ids.map((id) => ({ external_variation_id: id, stock_quantity: counts.get(id) ?? 0, in_stock: (counts.get(id) ?? 0) > 0 }));
}

function modifiersOf(item, lists) {
  const groups = [];
  for (const info of item.item_data?.modifier_list_info || []) {
    const list = lists.get(info.modifier_list_id);
    if (!list || info.enabled === false) continue;
    const data = list.modifier_list_data || {};
    const min = Number(info.min_selected_modifiers);
    const max = Number(info.max_selected_modifiers);
    groups.push({
      id: String(list.id), name: data.name,
      required: Number.isFinite(min) && min > 0,
      max_select: data.selection_type === 'SINGLE' ? 1 : (Number.isFinite(max) && max > 0 ? max : (data.modifiers || []).length),
      options: (data.modifiers || []).filter((m) => !m.is_deleted).map((m) => ({
        id: String(m.id), name: m.modifier_data?.name, external_id: String(m.id),
        price_delta_cents: usdCents(m.modifier_data?.price_money?.amount, m.modifier_data?.price_money?.currency) || 0,
      })),
    });
  }
  return groups;
}

/**
 * The seller's catalog at the connection's location as a snapshot for the sync engine. With `since`, only what changed
 * (a partial snapshot); without, everything (a full one). Answers { snapshot, cursor } where cursor is the time to ask
 * from next.
 */
async function snapshot(accessToken, row, { since = null } = {}) {
  const locationId = row.external_location_id;
  if (!locationId) throw new PosError('POS_LOCATION_REQUIRED', 'Choose which Square location to sync.');
  const startedAt = new Date().toISOString();
  const { objects, latest, truncated, optionsChanged } = await catalogObjects(accessToken, since);
  // Square names the option list that changed, not the items that offer it: only reading everything finds those.
  if (since && optionsChanged) return snapshot(accessToken, row);
  const images = new Map();
  const lists = new Map();
  const categories = [];
  for (const object of objects) {
    if (object.is_deleted) continue;
    if (object.type === 'IMAGE' && object.image_data?.url) images.set(object.id, object.image_data.url);
    if (object.type === 'MODIFIER_LIST') lists.set(object.id, object);
    if (object.type === 'CATEGORY' && object.category_data?.name) categories.push({ external_id: String(object.id), name: object.category_data.name });
  }
  const items = [];
  const removed = [];
  const seen = new Set();
  for (const object of objects) {
    if (object.type !== 'ITEM' || seen.has(object.id)) continue;
    seen.add(object.id);
    const data = object.item_data || {};
    if (object.is_deleted || data.is_archived === true || !soldAt(object, locationId)) {
      removed.push({ external_id: String(object.id) });
      continue;
    }
    const variations = (data.variations || []).filter((v) => !v.is_deleted && soldAt(v, locationId));
    const live = new Set(variations.map((v) => String(v.id)));
    // A variation that is gone while its item stays.
    for (const v of data.variations || []) if (!live.has(String(v.id))) removed.push({ external_id: String(object.id), external_variation_id: String(v.id) });
    const category = data.categories?.[0]?.id || data.reporting_category?.id || data.category_id || null;
    for (const variation of variations) {
      const v = variation.item_variation_data || {};
      const override = (v.location_overrides || []).find((o) => o.location_id === locationId) || {};
      const money = override.price_money || v.price_money;
      const fixed = (override.pricing_type || v.pricing_type) !== 'VARIABLE_PRICING';
      const name = variations.length > 1 && v.name && v.name !== 'Regular' ? `${data.name} · ${v.name}` : data.name;
      items.push({
        external_id: String(object.id), external_variation_id: String(variation.id),
        name, description: data.description_plaintext || data.description || null,
        kind: KIND_OF[data.product_type] || 'product',
        price_cents: fixed && money ? usdCents(money.amount, money.currency) : null,
        category_external_id: category ? String(category) : null,
        image_url: images.get((data.image_ids || [])[0]) || null,
        modifiers: modifiersOf(object, lists),
        track_inventory: (override.track_inventory ?? v.track_inventory) === true,
        in_stock: override.sold_out !== true,
        stock_quantity: null,
        external_version: object.version != null ? String(object.version) : null,
      });
    }
  }
  const tracked = items.filter((item) => item.track_inventory);
  if (tracked.length) {
    const counts = await stockCounts(accessToken, tracked.map((item) => item.external_variation_id), locationId);
    for (const item of tracked) item.stock_quantity = counts.get(item.external_variation_id) ?? 0;
  }
  // A catalog with more objects than one sync reads is never taken to be "everything": nothing past the cut is
  // archived, and the next sync starts from the same place instead of skipping what wasn't read.
  return { snapshot: { full: !since && !truncated, categories, items, removed }, cursor: truncated ? since || null : latest || startedAt };
}

/** True when the body is Square's: HMAC-SHA256 of the webhook's address followed by the exact bytes, base64. */
function verifyWebhook(rawBody, headers) {
  const key = env('SQUARE_WEBHOOK_SIGNATURE_KEY');
  const given = String(headers['x-square-hmacsha256-signature'] || '');
  if (!key || !given || !Buffer.isBuffer(rawBody)) return false;
  const expected = crypto.createHmac('sha256', key).update(webhookUrl(KEY)).update(rawBody).digest();
  const sent = Buffer.from(given, 'base64');
  return sent.length === expected.length && crypto.timingSafeEqual(sent, expected);
}

/** What a verified event asks for: { merchantId, kind: 'catalog' | 'stock' | 'revoked' | 'ignore', stock, locationId }. */
function readWebhook(event) {
  const merchantId = event?.merchant_id ? String(event.merchant_id) : null;
  if (!merchantId) return { merchantId: null, kind: 'ignore' };
  if (event.type === 'catalog.version.updated') return { merchantId, kind: 'catalog' };
  if (event.type === 'oauth.authorization.revoked') return { merchantId, kind: 'revoked' };
  if (event.type === 'inventory.count.updated') {
    const stock = [];
    for (const count of event.data?.object?.inventory_counts || []) {
      const n = Number(count.quantity);
      if (count.catalog_object_type && count.catalog_object_type !== 'ITEM_VARIATION') continue;
      if (count.state !== 'IN_STOCK' || !count.catalog_object_id || !Number.isFinite(n)) continue;
      stock.push({ external_variation_id: String(count.catalog_object_id), stock_quantity: Math.max(0, Math.floor(n)), in_stock: n > 0, counted_at: count.calculated_at || null, location_id: count.location_id || null });
    }
    return { merchantId, kind: stock.length ? 'stock' : 'ignore', stock };
  }
  return { merchantId, kind: 'ignore' };
}

/**
 * Hands an accepted order to the Square POS as a pickup order. The ticket carries the buyer's first name and the order
 * code only (D-INV-5). Lines are written out with the prices Pantopus charged, so Square's own prices and taxes never
 * change what the customer paid. Square's apps list a pickup order once it is paid; the payment taken outside Square
 * is recorded only when the seller granted PAYMENTS_WRITE, which Pantopus does not ask for today.
 */
async function pushOrder(accessToken, row, ticket) {
  const order = await api(accessToken, '/v2/orders', {
    method: 'POST',
    body: {
      idempotency_key: `pantopus-${ticket.order_id}`,
      order: {
        location_id: row.external_location_id,
        reference_id: ticket.order_number,
        source: { name: 'Pantopus' },
        line_items: ticket.lines.map((line) => ({
          name: clip(line.modifiers_summary ? `${line.name} (${line.modifiers_summary})` : line.name, 500),
          quantity: String(line.quantity),
          base_price_money: { amount: line.unit_cents, currency: 'USD' },
          ...(line.note ? { note: clip(line.note, 500) } : {}),
        })),
        ...(ticket.discount_cents > 0 ? { discounts: [{ name: 'Pantopus coupon', amount_money: { amount: ticket.discount_cents, currency: 'USD' }, scope: 'ORDER' }] } : {}),
        fulfillments: [{
          type: 'PICKUP', state: 'PROPOSED',
          pickup_details: {
            recipient: { display_name: clip(`${ticket.first_name} · ${ticket.order_number}`, 255) },
            ...(ticket.ready_by_at ? { schedule_type: 'SCHEDULED', pickup_at: ticket.ready_by_at } : { schedule_type: 'ASAP', prep_time_duration: `PT${ticket.prep_minutes || 15}M` }),
            note: clip([`Pantopus ${ticket.order_number}`, ticket.paid ? 'Paid on Pantopus' : 'Pay at pickup', ticket.customer_note].filter(Boolean).join(' · '), 500),
          },
        }],
      },
    },
  });
  const orderId = order.order?.id ? String(order.order.id) : null;
  if (!orderId) throw upstream(KEY, 'no order id');
  if (ticket.paid && (row.scopes || []).includes('PAYMENTS_WRITE')) {
    const amount = Number(order.order.total_money?.amount);
    await api(accessToken, '/v2/payments', {
      method: 'POST',
      body: {
        idempotency_key: `pantopus-pay-${ticket.order_id}`.slice(0, 45), source_id: 'EXTERNAL', order_id: orderId, location_id: row.external_location_id,
        amount_money: { amount: Number.isFinite(amount) ? amount : ticket.total_cents, currency: 'USD' },
        external_details: { type: 'OTHER', source: 'Pantopus' },
      },
    });
  }
  return { external_order_id: orderId };
}

module.exports = {
  key: KEY, SCOPES, usesOAuth: true, configured, webhooksConfigured, authorizeUrl, exchange, refresh, revoke, profile, registerWebhooks,
  snapshot, stockNow, verifyWebhook, readWebhook, pushOrder,
  // Its idempotency key: the same order sent twice is made once.
  pushesOnce: true,
};
