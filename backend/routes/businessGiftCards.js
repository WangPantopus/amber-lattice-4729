'use strict';

/**
 * A business's own gift cards (Phase C1.5; services/businessCommerce/giftCards.js). Two routers:
 *
 * businessRouter, mounted at /api/businesses before the business routes:
 *   POST /:businessId/gift-cards        buy one by card (signed in, or a guest as a guest order)
 *
 * buyerRouter, mounted at /api/gift-cards:
 *   POST /claim                         { code }: put a card on the signed-in person's account
 *   GET  /mine                          the signed-in person's cards and balances
 *   PUT  /low-balance                   { on }: their reminder when a card gets low (giftCardReminder.js), off until turned on
 *   POST /:giftCardId/confirm           the payment sheet closed: the card once Stripe says it is paid for, for
 *                                       whoever paid (signed in, or a guest's `guest_receipt_token`); 404 for anyone else
 *
 * All of it is behind the switch `business_gift_cards`: while it is off for the caller, every route here answers one
 * plain 404 ({ error: "Not found", code: "NOT_FOUND" }) before anything of the request is read: the same for a real
 * card's id and a made-up one, a right code and a wrong one. Spending a card is part of checkout
 * (`gift_card_id` / `gift_card_code` on an order). Every answer is private: no-store, noindex. A code is never
 * logged, and never read from a query string.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const logger = require('../utils/logger');
const { financialWriteLimiter } = require('../middleware/rateLimiter');
const { clientIpKey } = require('../utils/clientIpKey');
const { isStripeFault } = require('../services/businessMoney/shared');
const guestCheckout = require('../services/guestCheckout');
const giftCards = require('../services/businessCommerce/giftCards');
const reminder = require('../services/businessCommerce/giftCardReminder');

const businessRouter = express.Router();
const buyerRouter = express.Router();

const NOT_FOUND = { error: 'Not found', code: 'NOT_FOUND' };

const privateAnswer = (req, res, next) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'no-store');
  next();
};

function sendError(res, err, logLine) {
  if (err?.statusCode && err.statusCode < 500 && !isStripeFault(err)) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code || 'VALIDATION', ...(err.field ? { field: err.field } : {}) });
  }
  if ((err?.statusCode === 503 || err?.status === 503) && !isStripeFault(err)) {
    return res.status(503).json({ error: err.message || "We couldn't do that right now. Please try again.", code: err.code || 'UNAVAILABLE' });
  }
  logger.error(logLine, { error: err?.message });
  return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'INTERNAL_ERROR' });
}

/** Off for this caller: the route does not exist. A sign-in that couldn't be checked is never taken for "signed out". */
async function switchedOn(req, res, next) {
  if (!req.user && req.authUnavailable) {
    return res.status(503).json({ error: "We couldn't check your sign-in. Please try again in a moment.", code: 'UNAVAILABLE' });
  }
  if (!(await giftCards.enabledFor(req.user || null))) return res.status(404).json(NOT_FOUND);
  return next();
}

/** Signed in and switched on. Someone signed out gets that same 404, unless gift cards are on for everyone. */
function member(req, res, next) {
  return optionalAuth(req, res, async () => {
    if (!req.user) {
      if (req.authUnavailable) return res.status(503).json({ error: "We couldn't check your sign-in. Please try again in a moment.", code: 'UNAVAILABLE' });
      if (!(await giftCards.enabledFor(null))) return res.status(404).json(NOT_FOUND);
      // On for everyone: the usual answer to a missing sign-in.
      return verifyToken(req, res, next);
    }
    return switchedOn(req, res, () => verifyToken(req, res, next));
  });
}

const startLimiter = (req, res, next) => (req.user ? financialWriteLimiter : guestCheckout.guestStartLimiter)(req, res, next);
// Codes are typed by hand: ten tries an hour for one person, so nobody can try them one after another. A person's
// wrong codes are also counted over every route that takes one (giftCards.tooManyWrong).
const claimLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `gift-card-claim:${req.user?.id || clientIpKey(req)}`,
  message: { error: 'Too many tries. Please try again in an hour.', code: 'RATE_LIMITED' },
});
const confirmLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `gift-card-confirm:${req.user?.id || clientIpKey(req)}`,
  message: { error: 'Too many requests. Please try again shortly.', code: 'RATE_LIMITED' },
});

businessRouter.post('/:businessId/gift-cards', privateAnswer, optionalAuth, switchedOn, startLimiter, async (req, res) => {
  try {
    const made = await giftCards.purchase(req.params.businessId, req.body || {}, req.user ? { id: req.user.id } : null);
    res.status(made.status).json(made.body);
  } catch (err) {
    sendError(res, err, 'Gift card purchase error');
  }
});

buyerRouter.use(privateAnswer);

buyerRouter.post('/claim', member, claimLimiter, async (req, res) => {
  try {
    res.json(await giftCards.claim(req.user.id, req.body || {}));
  } catch (err) {
    sendError(res, err, 'Gift card claim error');
  }
});

buyerRouter.get('/mine', member, async (req, res) => {
  try {
    res.json(await giftCards.mine(req.user.id));
  } catch (err) {
    sendError(res, err, 'Gift cards read error');
  }
});

buyerRouter.put('/low-balance', member, async (req, res) => {
  try {
    res.json(await reminder.set(req.user.id, req.body || {}));
  } catch (err) {
    sendError(res, err, 'Gift card reminder error');
  }
});

// Only for whoever paid for the card: their sign-in, or a guest's receipt token (body `guest_receipt_token` or header
// X-Guest-Receipt-Token, from their purchase's answer; never logged). The answer never carries the code.
buyerRouter.post('/:giftCardId/confirm', optionalAuth, switchedOn, confirmLimiter, async (req, res) => {
  try {
    const sent = req.body?.guest_receipt_token || req.get('X-Guest-Receipt-Token');
    res.json(await giftCards.confirm(req.params.giftCardId, { userId: req.user?.id || null, receiptToken: typeof sent === 'string' ? sent : null }));
  } catch (err) {
    sendError(res, err, 'Gift card confirm error');
  }
});

module.exports = { businessRouter, buyerRouter };
