'use strict';

/**
 * A signed-in person's saved coupons, with the mailbox on or off (Phase A, PA-24), mounted at /api/me/coupons.
 *
 *   GET  /        ?business_id=&usable=1   what they or their household saved, each with its code (services/coupons/savedCoupons)
 *   POST /check   { business_id, offer_code | offer_redemption_id, subtotal_cents, tax_cents?, page_slug?, event_type_slug? }
 *                 what a coupon takes off a sale; nothing is held
 */

const express = require('express');
const Joi = require('joi');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const saved = require('../services/coupons/savedCoupons');
const redemptions = require('../services/coupons/offerRedemptions');

const router = express.Router();

// A code is typed by hand: nobody needs more than this, and nobody can try them one after another.
const checkLimiter = rateLimit({
  windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: (req) => `coupon-check:${req.user.id}`,
  message: { error: 'Too many tries. Please wait a minute and try again.', code: 'RATE_LIMITED' },
});

function sendError(res, err, fallback) {
  if (err?.statusCode) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.field ? { field: err.field } : {}),
      ...(err.redeemed_at ? { redeemed_at: err.redeemed_at } : {}), ...(err.reserved_until ? { reserved_until: err.reserved_until } : {}) });
  }
  logger.error(fallback, { error: err?.message });
  return res.status(500).json({ error: `${fallback}. Please try again.`, code: 'INTERNAL_ERROR' });
}

router.get('/', verifyToken, async (req, res) => {
  try {
    const { value, error } = Joi.object({ business_id: Joi.string().uuid(), usable: Joi.boolean().truthy('1').falsy('0') }).validate(req.query, { stripUnknown: true });
    if (error) return res.status(400).json({ error: 'Check the business and try again.', code: 'VALIDATION' });
    res.set('Cache-Control', 'private, no-store');
    return res.json({ coupons: await saved.list({ user: { id: req.user.id, role: req.user.role }, businessId: value.business_id || null, usable: value.usable === true }) });
  } catch (err) {
    return sendError(res, err, "Couldn't load your coupons");
  }
});

router.post('/check', verifyToken, checkLimiter, validate(Joi.object({
  business_id: Joi.string().uuid().required(),
  offer_code: Joi.string().trim().max(40),
  offer_redemption_id: Joi.string().uuid(),
  subtotal_cents: Joi.number().integer().min(1).max(99_999_999).required(),
  tax_cents: Joi.number().integer().min(0).max(99_999_999).default(0),
  // The service being booked with it, when it is a booking: the answer then carries `booking`.
  page_slug: Joi.string().max(100),
  event_type_slug: Joi.string().max(100),
}).xor('offer_code', 'offer_redemption_id').and('page_slug', 'event_type_slug')), async (req, res) => {
  try {
    const { business_id: businessUserId } = req.body;
    const redemptionId = await saved.couponFrom(req.body, { businessUserId, buyerId: req.user.id });
    res.set('Cache-Control', 'private, no-store');
    res.json(await redemptions.previewSale({
      redemptionId, buyerId: req.user.id, businessUserId, subtotalCents: req.body.subtotal_cents, taxCents: req.body.tax_cents,
      pageSlug: req.body.page_slug || null, eventTypeSlug: req.body.event_type_slug || null,
    }));
  } catch (err) {
    sendError(res, err, "Couldn't check this coupon");
  }
});

module.exports = router;
