'use strict';

/**
 * What the three POS providers share (Wave D, pillar 3): the refusals a route answers with, where a provider sends a
 * browser or a webhook back, and one way to call a provider that never logs what it sent.
 */

const { publicApiBaseUrl } = require('../../config/authPolicy');

const PROVIDERS = ['square', 'shopify', 'stripe_products'];
const LABELS = { square: 'Square POS', shopify: 'Shopify', stripe_products: 'Stripe Products' };
const CALL_MS = 10000;

/** A refusal with the wire's code. `status` is what the route answers with. */
class PosError extends Error {
  constructor(code, message, { status = 409, details = null, field = null } = {}) {
    super(message);
    this.name = 'PosError';
    this.code = code;
    this.status = status;
    if (details) this.details = details;
    if (field) this.field = field;
  }
}

const notConfigured = (details = null) => new PosError('POS_NOT_CONFIGURED', "This connection isn't available here yet.", { status: 503, details });
const upstream = (provider, why = 'unreachable') => new PosError('POS_UPSTREAM_UNAVAILABLE',
  `${LABELS[provider] || 'The provider'} didn't answer. Nothing changed. Please try again shortly.`, { status: 503, details: { provider, reason: why } });
const needsReauth = (provider) => new PosError('POS_NEEDS_REAUTH', `Reconnect ${LABELS[provider] || 'this account'} to keep it in sync.`);
const notConnected = () => new PosError('POS_NOT_CONNECTED', "That account isn't connected.");

const env = (name) => String(process.env[name] || '').trim();
const hosted = () => process.env.NODE_ENV === 'production' || ['production', 'staging'].includes(process.env.APP_ENV);

/** The API's own address as a provider reaches it: what is typed in at the provider for the callback and the webhook. */
function apiBase() {
  const set = publicApiBaseUrl();
  if (set) return set;
  if (process.env.APP_ENV === 'production') return 'https://api.pantopus.com';
  if (process.env.APP_ENV === 'staging') return 'https://staging-api.pantopus.com';
  return hosted() ? null : `http://127.0.0.1:${process.env.PORT || 8000}`;
}
const callbackUrl = (provider) => `${apiBase()}/api/pos/oauth/${provider}/callback`;
const webhookUrl = (provider) => `${apiBase()}/api/webhooks/pos/${provider}`;

/**
 * One call to a provider: `{ status, body }` (body is the parsed JSON, or null). A provider that doesn't answer, or
 * answers 5xx or 429, throws POS_UPSTREAM_UNAVAILABLE. Nothing about the request (its headers carry a token) is logged
 * here or put on the error.
 */
async function call(provider, url, options = {}, ms = CALL_MS) {
  let response;
  try {
    response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(ms) });
  } catch (err) {
    throw upstream(provider, err.name === 'TimeoutError' ? 'timeout' : 'unreachable');
  }
  if (response.status >= 500 || response.status === 429) throw upstream(provider, `status ${response.status}`);
  const body = response.status === 204 ? null : await response.json().catch(() => null);
  return { status: response.status, body };
}

const jsonHeaders = (extra = {}) => ({ 'Content-Type': 'application/json', Accept: 'application/json', ...extra });

/** A short sentence about a failed sync that is safe to keep on the row and show: never a provider's raw words. */
function safeSyncError(err) {
  if (err instanceof PosError) return err.message.slice(0, 200);
  return 'The last sync did not finish. Try "Sync now".';
}

/** Whole US cents from a provider's amount in a currency; null unless it is a USD amount that makes sense. */
function usdCents(amount, currency) {
  const n = Number(amount);
  if (String(currency || '').toUpperCase() !== 'USD' || !Number.isFinite(n) || n < 0 || n > 100000000) return null;
  return Math.round(n);
}

const clip = (text, max) => {
  const clean = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, max) : null;
};

module.exports = {
  PROVIDERS, LABELS, PosError, notConfigured, upstream, needsReauth, notConnected, env, hosted, apiBase, callbackUrl,
  webhookUrl, call, jsonHeaders, safeSyncError, usdCents, clip,
};
