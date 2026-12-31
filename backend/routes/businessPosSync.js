'use strict';

/**
 * POS live sync (Wave D, pillar 3).
 *
 * `businessRouter`, mounted at /api/businesses before the main business router:
 *   GET    /:businessId/pos/connections                 catalog.edit    the three providers as this business has them
 *   POST   /:businessId/pos/:provider/connect           catalog.manage  { shop_domain?, return_to? } → { authorize_url, expires_at }
 *                                                                       (Stripe Products: syncs at once and answers the counts)
 *   POST   /:businessId/pos/:provider/connect/finish    catalog.manage  { ticket } → { connection }: makes it live
 *   POST   /:businessId/pos/:provider/sync              catalog.edit    "Sync now", once a minute
 *   PATCH  /:businessId/pos/:provider                   catalog.manage  location and the three toggles → { connection }
 *   DELETE /:businessId/pos/:provider                   catalog.manage  { keep_items? } → { disconnected: true }
 *
 * `oauthRouter`, mounted at /api/pos:
 *   GET    /oauth/:provider/callback                    where Square or Shopify sends the browser back; nobody is
 *                                                       signed in here, so it only passes them on with a ticket.
 *
 * No answer here ever carries a token. Shapes: ~/pantopus-wave-d CONTRACT-ADDENDUM "wd-search-pos" S1–S3.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const { clientIpKey } = require('../utils/clientIpKey');
const { actingForBusiness, audit } = require('../services/businessActing');
const posSync = require('../services/posSync');
const { PosError } = require('../services/posSync/shared');

const businessRouter = express.Router();
const oauthRouter = express.Router();

const limited = (req, res, _next, options) => {
  const seconds = Math.max(1, Math.ceil((req.rateLimit?.resetTime ? req.rateLimit.resetTime - Date.now() : options.windowMs) / 1000));
  res.set('Retry-After', String(seconds));
  return res.status(429).json({ error: 'Too many requests. Please try again shortly.', code: 'RATE_LIMITED', details: { retry_after_seconds: seconds } });
};
const limiter = (windowMs, limit, keyGenerator, extra = {}) => rateLimit({ windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator, handler: limited, ...extra });

// One sync a minute. A refusal that never reached the provider (no location picked, not connected) doesn't use it up;
// a provider that didn't answer does, so an outage isn't hammered.
const syncLimiter = limiter(60 * 1000, 1, (req) => `pos-sync:${req.params.businessId}:${req.params.provider}`,
  { skipFailedRequests: true, requestWasSuccessful: (_req, res) => res.statusCode < 400 || res.statusCode === 503 });
const connectLimiter = limiter(10 * 60 * 1000, 10, (req) => `pos-connect:${req.user?.id || clientIpKey(req)}`);
const callbackLimiter = limiter(60 * 1000, 30, (req) => `pos-callback:${clientIpKey(req)}`);

function sendError(res, err, logLine) {
  if (err instanceof PosError) {
    return res.status(err.status).json({ error: err.message, code: err.code, ...(err.field ? { field: err.field } : {}), ...(err.details ? { details: err.details } : {}) });
  }
  if (err?.statusCode === 503) return res.status(503).json({ error: err.message, code: err.code || 'UNAVAILABLE' });
  logger.error(logLine, { error: err?.message });
  return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'INTERNAL_ERROR' });
}

/** The caller may act for this business with this permission; answers the refusal otherwise. */
async function acting(req, res, permission) {
  const found = await actingForBusiness({ businessUserId: req.params.businessId, actorUserId: req.user.id, permission });
  if (found.ok) return found;
  res.status(found.status).json({ error: found.error, code: found.code });
  return null;
}

businessRouter.get('/:businessId/pos/connections', verifyToken, async (req, res) => {
  try {
    if (!(await acting(req, res, 'catalog.edit'))) return undefined;
    return res.json({ providers: await posSync.listFor(req.params.businessId) });
  } catch (err) {
    return sendError(res, err, 'posSync.list_failed');
  }
});

businessRouter.post('/:businessId/pos/:provider/connect', verifyToken, connectLimiter, async (req, res) => {
  try {
    const { businessId, provider } = req.params;
    posSync.providerOf(provider);
    if (!(await acting(req, res, 'catalog.manage'))) return undefined;
    const body = req.body || {};
    if (body.return_to !== undefined && !['web', 'app'].includes(body.return_to)) {
      return res.status(400).json({ error: 'Say where to come back to: web or app.', code: 'VALIDATION', field: 'return_to' });
    }
    const result = await posSync.startConnect({
      businessUserId: businessId, actorUserId: req.user.id, provider,
      shopDomain: typeof body.shop_domain === 'string' ? body.shop_domain : null,
      returnTo: body.return_to || 'web', origin: String(req.get('origin') || '').trim().replace(/\/+$/, ''),
    });
    if (provider === 'stripe_products') {
      audit({ businessUserId: businessId, actorUserId: req.user.id, action: 'pos.connect', targetType: 'pos_connection', metadata: { provider } });
    }
    return res.json(result);
  } catch (err) {
    return sendError(res, err, 'posSync.connect_failed');
  }
});

businessRouter.post('/:businessId/pos/:provider/connect/finish', verifyToken, connectLimiter, async (req, res) => {
  try {
    const { businessId, provider } = req.params;
    posSync.providerOf(provider);
    if (!(await acting(req, res, 'catalog.manage'))) return undefined;
    const connection = await posSync.finishConnect({ businessUserId: businessId, actorUserId: req.user.id, provider, ticket: req.body?.ticket });
    audit({ businessUserId: businessId, actorUserId: req.user.id, action: 'pos.connect', targetType: 'pos_connection', metadata: { provider } });
    return res.json({ connection });
  } catch (err) {
    return sendError(res, err, 'posSync.finish_failed');
  }
});

businessRouter.post('/:businessId/pos/:provider/sync', verifyToken, async (req, res, next) => {
  try {
    posSync.providerOf(req.params.provider);
    if (!(await acting(req, res, 'catalog.edit'))) return undefined;
    return next();
  } catch (err) {
    return sendError(res, err, 'posSync.sync_failed');
  }
}, syncLimiter, async (req, res) => {
  try {
    const { synced_items_count: _count, ...counts } = await posSync.syncNow(req.params.businessId, req.params.provider);
    return res.json(counts);
  } catch (err) {
    return sendError(res, err, 'posSync.sync_failed');
  }
});

businessRouter.patch('/:businessId/pos/:provider', verifyToken, async (req, res) => {
  try {
    const { businessId, provider } = req.params;
    posSync.providerOf(provider);
    if (!(await acting(req, res, 'catalog.manage'))) return undefined;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.external_location_id !== undefined && (typeof body.external_location_id !== 'string' || !body.external_location_id || body.external_location_id.length > 200)) {
      return res.status(400).json({ error: 'Choose one of the locations listed.', code: 'VALIDATION', field: 'external_location_id' });
    }
    const connection = await posSync.updateSettings(businessId, provider, body);
    audit({ businessUserId: businessId, actorUserId: req.user.id, action: 'pos.update', targetType: 'pos_connection',
      metadata: { provider, changed: ['external_location_id', 'sync_catalog', 'sync_inventory', 'push_orders', 'place_id'].filter((k) => body[k] !== undefined) } });
    return res.json({ connection });
  } catch (err) {
    return sendError(res, err, 'posSync.update_failed');
  }
});

businessRouter.delete('/:businessId/pos/:provider', verifyToken, async (req, res) => {
  try {
    const { businessId, provider } = req.params;
    posSync.providerOf(provider);
    if (!(await acting(req, res, 'catalog.manage'))) return undefined;
    const asked = req.body?.keep_items ?? req.query.keep_items;
    const keepItems = !(asked === false || asked === 'false' || asked === '0');
    const result = await posSync.disconnect(businessId, provider, { keepItems });
    audit({ businessUserId: businessId, actorUserId: req.user.id, action: 'pos.disconnect', targetType: 'pos_connection', metadata: { provider, keep_items: keepItems } });
    return res.json(result);
  } catch (err) {
    return sendError(res, err, 'posSync.disconnect_failed');
  }
});

oauthRouter.get('/oauth/:provider/callback', callbackLimiter, async (req, res) => {
  let next = null;
  try {
    if (Object.hasOwn(posSync.OAUTH, req.params.provider)) next = await posSync.handleCallback(req.params.provider, req.query || {});
  } catch (err) {
    logger.error('posSync.callback_error', { provider: String(req.params.provider).slice(0, 20), error: err.message });
  }
  // The address carries a one-time code: it is not kept by the browser or passed on as a referrer.
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  if (next) return res.redirect(303, next);
  return res.status(400).type('text/plain; charset=utf-8').send("That sign-in didn't finish. Nothing changed. Go back to Pantopus and start it again.");
});

module.exports = { businessRouter, oauthRouter };
