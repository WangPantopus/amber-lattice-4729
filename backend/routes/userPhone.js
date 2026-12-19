'use strict';

/**
 * Proving the phone number on your own account (services/accountPhone.js), mounted at /api/users/me/phone before the
 * users router:
 *
 *   POST /start   { phone, channel?: 'sms' | 'call' }  → { sent, masked_phone, expires_in_seconds }
 *   POST /verify  { phone, code }                      → { verified, phone_verified_at, masked_phone }
 *
 * A request that couldn't send or check a code (a mistyped number, a server without the keys) isn't counted.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const { clientIpKey } = require('../utils/clientIpKey');
const accountPhone = require('../services/accountPhone');

const router = express.Router();

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

const anHour = (limit, keyGenerator) => rateLimit({
  windowMs: 60 * 60 * 1000, limit, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator,
  handler: (req, res, _next, options) => {
    const seconds = Math.max(1, Math.ceil((req.rateLimit?.resetTime ? req.rateLimit.resetTime - Date.now() : options.windowMs) / 1000));
    res.set('Retry-After', String(seconds));
    return res.status(429).json({ error: 'Too many tries. Please wait a while and try again.', code: 'RATE_LIMITED', details: { retry_after_seconds: seconds } });
  },
});
const startLimits = [anHour(5, (req) => `phone-start:${req.user.id}`), anHour(10, (req) => `phone-start:${clientIpKey(req)}`)];
const verifyLimit = anHour(10, (req) => `phone-verify:${req.user.id}`);

function sendError(res, err, logLine) {
  if (err?.statusCode) {
    if (err.details?.retry_after_seconds) res.set('Retry-After', String(err.details.retry_after_seconds));
    return res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.field ? { field: err.field } : {}), ...(err.details ? { details: err.details } : {}) });
  }
  logger.error(logLine, { error: err?.message });
  return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'INTERNAL_ERROR' });
}

/** Read what was sent before the limits count it. */
const read = (reader) => (req, res, next) => {
  try {
    res.locals.asked = reader(req.body);
  } catch (err) {
    return sendError(res, err, 'Phone request error');
  }
  return next();
};

router.post('/start', verifyToken, read(accountPhone.startRequest), startLimits, async (req, res) => {
  try {
    res.json(await accountPhone.start(res.locals.asked));
  } catch (err) {
    sendError(res, err, 'Phone code send error');
  }
});

router.post('/verify', verifyToken, read(accountPhone.verifyRequest), verifyLimit, async (req, res) => {
  try {
    res.json(await accountPhone.verify(req.user.id, res.locals.asked));
  } catch (err) {
    sendError(res, err, 'Phone code check error');
  }
});

module.exports = router;
