'use strict';

/**
 * Shopify (Wave D, pillar 3): connect a shop with OAuth, read its products and stock through the Admin GraphQL API,
 * hear about changes by webhook, and, when the business turns it on, hand an accepted order to the shop.
 *
 * Permissions asked for, and no more (D-INV-7): read_products, read_inventory, write_orders. No customers, no
 * payouts, no locations: stock is the shop's total for a variant, as its own storefront shows it.
 *
 * Offered only while SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET are set (and tokens can be sealed). The shop's address
 * is only ever a `<name>.myshopify.com` host: it is checked before anything is sent to it.
 */

const crypto = require('node:crypto');
const tokenCrypto = require('./tokenCrypto');
const { PosError, env, call, jsonHeaders, upstream, needsReauth, callbackUrl, webhookUrl, usdCents, clip } = require('./shared');

const KEY = 'shopify';
const SCOPES = ['read_products', 'read_inventory', 'write_orders'];
const API_VERSION = '2026-10';
const SHOP = /^[a-z0-9][a-z0-9-]{0,60}\.myshopify\.com$/;
// A page is 5 products with up to 50 variants each: Shopify prices a query by what it could return, and refuses one
// that could cost more than 1,000 points (this one comes to about 530).
const MAX_PAGES = 200;
const THROTTLE_TRIES = 4;
const WEBHOOK_TOPICS = ['PRODUCTS_CREATE', 'PRODUCTS_UPDATE', 'PRODUCTS_DELETE', 'INVENTORY_LEVELS_UPDATE', 'APP_UNINSTALLED'];

const configured = () => Boolean(env('SHOPIFY_CLIENT_ID') && env('SHOPIFY_CLIENT_SECRET') && tokenCrypto.isConfigured());
const webhooksConfigured = configured;

/** `sunrise-bakery`, `sunrise-bakery.myshopify.com` or the shop's https address, as `sunrise-bakery.myshopify.com`; null otherwise. */
function normalizeShop(input) {
  let text = String(input || '').trim().toLowerCase();
  if (!text || text.length > 200) return null;
  text = text.replace(/^https?:\/\//, '').split(/[/?#]/)[0];
  if (/^[a-z0-9][a-z0-9-]{0,60}$/.test(text)) text = `${text}.myshopify.com`;
  return SHOP.test(text) ? text : null;
}

function shopBase(shop) {
  if (!SHOP.test(String(shop || ''))) throw new PosError('VALIDATION', "Enter your shop's myshopify.com address.", { status: 400, field: 'shop_domain' });
  return `https://${shop}`;
}

function authorizeUrl({ state, shop }) {
  const query = new URLSearchParams({ client_id: env('SHOPIFY_CLIENT_ID'), scope: SCOPES.join(','), redirect_uri: callbackUrl(KEY), state });
  return `${shopBase(shop)}/admin/oauth/authorize?${query}`;
}

/** True when the callback's query was signed by Shopify: every parameter but `hmac`, sorted, HMAC-SHA256 in hex. */
function verifyCallback(query) {
  const given = String(query?.hmac || '');
  if (!/^[0-9a-f]{64}$/i.test(given) || !env('SHOPIFY_CLIENT_SECRET')) return false;
  // As Shopify builds it: "&" and "%" are escaped in keys and values, and "=" in keys too.
  const escape = (text, key) => {
    const out = String(text).replace(/%/g, '%25').replace(/&/g, '%26');
    return key ? out.replace(/=/g, '%3D') : out;
  };
  const message = Object.keys(query).filter((k) => k !== 'hmac' && k !== 'signature').sort()
    .map((k) => `${escape(k, true)}=${escape(Array.isArray(query[k]) ? query[k].join(',') : query[k], false)}`).join('&');
  const expected = crypto.createHmac('sha256', env('SHOPIFY_CLIENT_SECRET')).update(message).digest();
  return crypto.timingSafeEqual(Buffer.from(given, 'hex'), expected);
}

async function token(shop, body) {
  const { status, body: answer } = await call(KEY, `${shopBase(shop)}/admin/oauth/access_token`, {
    method: 'POST', headers: jsonHeaders(),
    body: JSON.stringify({ client_id: env('SHOPIFY_CLIENT_ID'), client_secret: env('SHOPIFY_CLIENT_SECRET'), ...body }),
  });
  if (status === 400 || status === 401 || status === 403) throw needsReauth(KEY);
  if (status !== 200 || !answer?.access_token) throw upstream(KEY, `status ${status}`);
  const seconds = Number(answer.expires_in);
  return {
    accessToken: answer.access_token, refreshToken: answer.refresh_token || null,
    expiresAt: answer.refresh_token && Number.isFinite(seconds) && seconds > 0 ? new Date(Date.now() + seconds * 1000).toISOString() : null,
    scopes: String(answer.scope || '').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

/** The code a shop's owner came back with, for tokens (an offline token that expires and is refreshed). */
async function exchange({ code, shop, query }) {
  if (!verifyCallback(query) || normalizeShop(query.shop) !== shop) throw new PosError('POS_CONNECT_FAILED', "Shopify's answer could not be checked. Please start again.");
  let got;
  try {
    got = await token(shop, { code, expiring: 1 });
  } catch (err) {
    if (err instanceof PosError && err.code === 'POS_NEEDS_REAUTH') throw new PosError('POS_CONNECT_FAILED', "Shopify didn't accept that sign-in. Please start again.");
    throw err;
  }
  const missing = SCOPES.filter((scope) => !got.scopes.includes(scope) && !got.scopes.includes(scope.replace(/^read_/, 'write_')));
  if (missing.length) throw new PosError('POS_CONNECT_FAILED', 'Shopify did not grant what the sync needs. Please start again and approve it.');
  return { ...got, merchantId: shop, shopDomain: shop };
}

// A row keeps its shop; the engine passes it back in for a refresh.
const refreshFor = (row) => (refreshToken) => token(row.shop_domain, { grant_type: 'refresh_token', refresh_token: refreshToken });

/** One GraphQL call as the shop. Throws POS_NEEDS_REAUTH when the shop uninstalled the app. */
async function graphql(accessToken, shop, query, variables = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const { status, body } = await call(KEY, `${shopBase(shop)}/admin/api/${API_VERSION}/graphql.json`, {
      method: 'POST', headers: jsonHeaders({ 'X-Shopify-Access-Token': accessToken }), body: JSON.stringify({ query, variables }),
    });
    if (status === 401 || status === 403 || status === 402 || status === 404) throw needsReauth(KEY);
    if (status !== 200 || !body) throw upstream(KEY, `status ${status}`);
    if (!Array.isArray(body.errors) || !body.errors.length) return body.data || {};
    const throttled = body.errors.some((e) => e?.extensions?.code === 'THROTTLED');
    // The shop's allowance refills by the second: a call that came too soon did nothing, and is made again.
    if (!throttled || attempt >= THROTTLE_TRIES) throw upstream(KEY, throttled ? 'throttled' : 'query refused');
    await new Promise((resolve) => { setTimeout(resolve, throttleWaitMs(body)); });
  }
}

/** How long until the shop's allowance covers the call it just refused: 1 to 10 seconds. */
function throttleWaitMs(body) {
  const cost = body?.extensions?.cost || {};
  const short = Number(cost.requestedQueryCost) - Number(cost.throttleStatus?.currentlyAvailable);
  const rate = Number(cost.throttleStatus?.restoreRate);
  const seconds = short > 0 && rate > 0 ? Math.ceil(short / rate) : 1;
  return Math.min(Math.max(seconds, 1), 10) * 1000;
}

/** Gives the permission back (uninstalls the app from the shop, which also ends its webhooks). Best effort. */
async function revoke(accessToken, row) {
  await call(KEY, `${shopBase(row.shop_domain)}/admin/api_permissions/current.json`, { method: 'DELETE', headers: jsonHeaders({ 'X-Shopify-Access-Token': accessToken }) });
}

async function profile(accessToken, { shop }) {
  const data = await graphql(accessToken, shop, '{ shop { name currencyCode } }');
  return { merchantLabel: clip(data.shop?.name, 120) || shop, locations: [], currency: data.shop?.currencyCode || null };
}

/** Asks the shop to tell us about product and stock changes. Answers the subscription ids, joined, or null. */
async function registerWebhooks(accessToken, row) {
  const ids = [];
  for (const topic of WEBHOOK_TOPICS) {
    const data = await graphql(accessToken, row.shop_domain,
      'mutation($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) { webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { webhookSubscription { id } userErrors { message } } }',
      { topic, sub: { uri: webhookUrl(KEY) } });
    const id = data.webhookSubscriptionCreate?.webhookSubscription?.id;
    if (id) ids.push(String(id).split('/').pop());
  }
  return ids.length ? ids.join(',').slice(0, 500) : null;
}

const PRODUCTS = `query($after: String, $query: String) {
  shop { currencyCode }
  products(first: 5, after: $after, query: $query, sortKey: ID) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id title description productType status updatedAt
      featuredMedia { preview { image { url } } }
      variants(first: 50) { nodes { id title price availableForSale inventoryQuantity inventoryItem { id tracked } } }
    }
  }
}`;

const dollarsToCents = (price) => {
  const n = Number(price);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

function itemsOf(product, currency) {
  const variants = product.variants?.nodes || [];
  const type = clip(product.productType, 120);
  return variants.map((variant) => {
    const tracked = variant.inventoryItem?.tracked === true;
    const quantity = Number(variant.inventoryQuantity);
    return {
      external_id: String(product.id), external_variation_id: String(variant.id),
      name: variants.length > 1 && variant.title && variant.title !== 'Default Title' ? `${product.title} · ${variant.title}` : product.title,
      description: product.description || null,
      kind: 'product',
      price_cents: usdCents(dollarsToCents(variant.price), currency),
      category_external_id: type ? `type:${type.toLowerCase()}` : null,
      image_url: product.featuredMedia?.preview?.image?.url || null,
      modifiers: [],
      track_inventory: tracked && Number.isFinite(quantity),
      stock_quantity: tracked && Number.isFinite(quantity) ? Math.max(0, quantity) : null,
      in_stock: variant.availableForSale !== false,
      // The stock item behind the variant: a stock notice names only that.
      external_version: variant.inventoryItem?.id ? String(variant.inventoryItem.id).split('/').pop() : null,
    };
  });
}

/** The shop's products as a snapshot: all the active ones, or those changed since `since` (a partial snapshot). */
async function snapshot(accessToken, row, { since = null } = {}) {
  const startedAt = new Date().toISOString();
  const items = [];
  const removed = [];
  const categories = new Map();
  let after = null;
  let truncated = true;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data = await graphql(accessToken, row.shop_domain, PRODUCTS, { after, query: since ? `updated_at:>'${since}'` : 'status:active' });
    for (const product of data.products?.nodes || []) {
      if (product.status !== 'ACTIVE') {
        removed.push({ external_id: String(product.id) });
        continue;
      }
      const made = itemsOf(product, data.shop?.currencyCode);
      const type = clip(product.productType, 120);
      if (type) categories.set(`type:${type.toLowerCase()}`, type);
      items.push(...made);
    }
    if (!data.products?.pageInfo?.hasNextPage) {
      truncated = false;
      break;
    }
    after = data.products.pageInfo.endCursor;
  }
  return {
    // A shop with more products than one sync reads is never taken to be "everything": nothing past the cut is
    // archived, and the next sync starts from the same place instead of skipping what wasn't read.
    snapshot: { full: !since && !truncated, categories: [...categories].map(([externalId, name]) => ({ external_id: externalId, name })), items, removed },
    cursor: truncated ? since || null : startedAt,
  };
}

/** True when the body is Shopify's: HMAC-SHA256 of the exact bytes with the app's secret, base64. */
function verifyWebhook(rawBody, headers) {
  const secret = env('SHOPIFY_CLIENT_SECRET');
  const given = String(headers['x-shopify-hmac-sha256'] || '');
  if (!secret || !given || !Buffer.isBuffer(rawBody)) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const sent = Buffer.from(given, 'base64');
  return sent.length === expected.length && crypto.timingSafeEqual(sent, expected);
}

/** What a verified event asks for: { merchantId, kind: 'catalog' | 'removed' | 'stock_item' | 'revoked' | 'ignore', … }. */
function readWebhook(event, headers) {
  const merchantId = normalizeShop(headers['x-shopify-shop-domain']);
  const topic = String(headers['x-shopify-topic'] || '').toLowerCase();
  if (!merchantId) return { merchantId: null, kind: 'ignore' };
  if (topic === 'products/update' || topic === 'products/create') return { merchantId, kind: 'catalog' };
  if (topic === 'products/delete' && event?.id) return { merchantId, kind: 'removed', removed: [{ external_id: `gid://shopify/Product/${event.id}` }] };
  if (topic === 'inventory_levels/update' && event?.inventory_item_id) return { merchantId, kind: 'stock_item', inventoryItemId: String(event.inventory_item_id) };
  if (topic === 'app/uninstalled') return { merchantId, kind: 'revoked' };
  return { merchantId, kind: 'ignore' };
}

/** The stock of the variant behind one stock item, as the shop has it now: a change for the engine's applyStock, or null. */
async function stockOfInventoryItem(accessToken, row, inventoryItemId) {
  if (!/^\d{1,30}$/.test(String(inventoryItemId))) return null;
  const data = await graphql(accessToken, row.shop_domain,
    'query($id: ID!) { inventoryItem(id: $id) { tracked variant { id availableForSale inventoryQuantity } } }',
    { id: `gid://shopify/InventoryItem/${inventoryItemId}` });
  const variant = data.inventoryItem?.variant;
  if (!variant?.id) return null;
  // Nothing said about its stock: no guess is made here (the caller syncs the shop's changes instead).
  if (typeof variant.availableForSale !== 'boolean' && typeof variant.inventoryQuantity !== 'number') return null;
  const quantity = Number(variant.inventoryQuantity);
  const tracked = data.inventoryItem.tracked === true && typeof variant.inventoryQuantity === 'number' && Number.isFinite(quantity);
  return { external_variation_id: String(variant.id), in_stock: variant.availableForSale !== false, stock_quantity: tracked ? Math.max(0, quantity) : null };
}

/**
 * Hands an accepted order to the shop as a paid (or to-be-paid) order with no customer attached: the buyer's first name
 * and the order code are in its note only (D-INV-5). Lines are written out with the prices Pantopus charged.
 */
async function pushOrder(accessToken, row, ticket) {
  const money = (cents) => ({ shopMoney: { amount: (cents / 100).toFixed(2), currencyCode: 'USD' } });
  const data = await graphql(accessToken, row.shop_domain,
    'mutation($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) { orderCreate(order: $order, options: $options) { order { id name } userErrors { field message } } }',
    {
      order: {
        currency: 'USD',
        lineItems: ticket.lines.map((line) => ({
          title: clip(line.modifiers_summary ? `${line.name} (${line.modifiers_summary})` : line.name, 255),
          quantity: line.quantity, priceSet: money(line.unit_cents), requiresShipping: false,
        })),
        financialStatus: ticket.paid ? 'PAID' : 'PENDING',
        // An order placed for a later time says when (this order is made when the business accepts, days before).
        note: clip([`Pantopus pickup ${ticket.order_number}`, ticket.pickup_text ? `For ${ticket.pickup_text}` : null, ticket.first_name,
          ticket.paid ? 'Paid on Pantopus' : 'Pay at pickup', ticket.customer_note].filter(Boolean).join(' · '), 1000),
        tags: ['pantopus', 'pickup'],
        sourceName: 'pantopus',
      },
      options: { sendReceipt: false, sendFulfillmentReceipt: false },
    });
  const made = data.orderCreate?.order;
  if (!made?.id) throw upstream(KEY, 'order refused');
  return { external_order_id: String(made.name || made.id).slice(0, 120) };
}

module.exports = {
  key: KEY, SCOPES, usesOAuth: true, configured, webhooksConfigured, normalizeShop, authorizeUrl, verifyCallback, exchange, refreshFor, revoke,
  profile, registerWebhooks, snapshot, verifyWebhook, readWebhook, stockOfInventoryItem, pushOrder,
};
