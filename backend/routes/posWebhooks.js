'use strict';

/**
 * What Square and Shopify tell us about a connected business's catalog and stock (Wave D, pillar 3).
 *
 *   POST /api/webhooks/pos/square     signed with the application's webhook key over this address and the body
 *   POST /api/webhooks/pos/shopify    signed with the app's secret over the body
 *
 * Mounted BEFORE the JSON parser with express.raw, so the signature is checked on the exact bytes that were sent.
 * Nothing is read from a body until its signature holds. A good one is answered at once; the work (a stock change, a
 * removed product, or a catalog sync a few seconds later) happens after the answer.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const logger = require('../utils/logger');
const { clientIpKey } = require('../utils/clientIpKey');
const posSync = require('../services/posSync');

const router = express.Router();

// A wide allowance (a busy shop sends many notices); it only bounds what one address can make this server hash.
const limiter = rateLimit({
  windowMs: 60 * 1000, limit: 1200, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `pos-webhook:${clientIpKey(req)}`,
  message: { error: 'Too many requests. Please try again shortly.', code: 'RATE_LIMITED' },
});

router.post('/:provider', limiter, (req, res) => {
  const provider = Object.hasOwn(posSync.OAUTH, req.params.provider) ? posSync.OAUTH[req.params.provider] : null;
  if (!provider) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
  if (!provider.webhooksConfigured()) return res.status(503).json({ error: "This connection isn't available here yet.", code: 'POS_NOT_CONFIGURED' });
  if (!Buffer.isBuffer(req.body) || !provider.verifyWebhook(req.body, req.headers)) {
    return res.status(401).json({ error: 'Invalid signature', code: 'INVALID_SIGNATURE' });
  }
  let event;
  try {
    event = JSON.parse(req.body.toString('utf8'));
  } catch (_) {
    return res.status(400).json({ error: 'Invalid payload', code: 'VALIDATION' });
  }
  res.status(200).json({ received: true });
  // After the answer; handleWebhook never throws.
  setImmediate(() => {
    posSync.handleWebhook(provider.key, event, req.headers).catch((err) => logger.warn('posWebhooks.unhandled', { provider: provider.key, error: err.message }));
  });
  return undefined;
});

module.exports = router;
