'use strict';

/**
 * The staff coupon scanner (Wave E, E-PR3), mounted at /api/businesses.
 *
 *   POST /:businessId/coupons/verify-qr   { qr_payload | code, receipt_subtotal_cents? }: what the coupon is and
 *                                         whether it can be used now. Nothing is written.
 *   POST /:businessId/coupons/redeem      the same body: uses the coupon up, once. A second scan is answered
 *                                         409 ALREADY_REDEEMED with `redeemed_at`.
 *
 * For a member of the business's team with ads.view, finance.view or inbox.reply (its owners always). 404 while
 * `business_mail_campaigns` is off for both the business and the person scanning. The answers never say who the customer is or where they live.
 */

const express = require('express');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const { actingForBusiness, audit } = require('../services/businessActing');
const { hasPermission } = require('../utils/businessPermissions');
const { financialWriteLimiter } = require('../middleware/rateLimiter');
const deliveries = require('../services/coupons/offerDeliveries');
const redemptions = require('../services/coupons/offerRedemptions');

const router = express.Router();
const SCAN_PERMISSIONS = ['ads.view', 'finance.view', 'inbox.reply'];

const scanSchema = Joi.object({
  qr_payload: Joi.string().max(200),
  code: Joi.string().max(40),
  receipt_subtotal_cents: Joi.number().integer().min(1).max(99_999_999).allow(null),
}).xor('qr_payload', 'code');

function refusalOf(err) {
  const refusal = err.refusal || redemptions.counterRefusal(err.code, { redeemedAt: err.redeemed_at || null });
  return refusal ? { refusal } : {};
}

function sendError(res, err, fallback, logLine) {
  if (err?.statusCode && err.statusCode < 500) {
    return res.status(err.statusCode).json({
      error: err.message, code: err.code,
      ...(err.redeemed_at ? { redeemed_at: err.redeemed_at } : {}),
      ...(err.field ? { field: err.field } : {}),
      // What the counter's screen says, in the same words on every app.
      ...refusalOf(err),
    });
  }
  if (err?.statusCode === 503) return res.status(503).json({ error: err.message, code: err.code || 'UNAVAILABLE' });
  logger.error(logLine, { error: err?.message });
  return res.status(500).json({ error: fallback, code: 'INTERNAL_ERROR' });
}

/** The caller is on this business's team and may scan coupons; answers the refusal otherwise. */
async function scanner(req, res) {
  const { businessId } = req.params;
  // On for the business or for the person scanning, as the business's other mail routes read it: a beta that lists a
  // team member alone must not show them a scanner whose every lookup answers "Not found".
  const on = deliveries.UUID.test(String(businessId))
    && (await deliveries.campaignsOn(String(businessId)) || await deliveries.campaignsOn({ id: req.user.id, role: req.user.role }));
  if (!on) {
    res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    return null;
  }
  const acting = await actingForBusiness({ businessUserId: businessId, actorUserId: req.user.id });
  if (!acting.ok) {
    res.status(acting.status).json({ error: acting.error, code: acting.code });
    return null;
  }
  if (acting.actor.role_base !== 'owner') {
    const allowed = await Promise.all(SCAN_PERMISSIONS.map((permission) => hasPermission(businessId, req.user.id, permission, { throwOnError: true })));
    if (!allowed.some(Boolean)) {
      res.status(403).json({ error: "You don't have permission to scan coupons for this business.", code: 'not_allowed' });
      return null;
    }
  }
  return acting;
}

router.post('/:businessId/coupons/verify-qr', verifyToken, financialWriteLimiter, validate(scanSchema), async (req, res) => {
  try {
    if (!(await scanner(req, res))) return;
    res.json({ coupon: await redemptions.verifyForStaff({
      businessId: req.params.businessId, qrPayload: req.body.qr_payload || null, code: req.body.code || null,
      receiptSubtotalCents: req.body.receipt_subtotal_cents ?? null,
    }) });
  } catch (err) {
    sendError(res, err, 'Failed to check this coupon', 'Coupon verify error');
  }
});

router.post('/:businessId/coupons/redeem', verifyToken, financialWriteLimiter, validate(scanSchema), async (req, res) => {
  try {
    if (!(await scanner(req, res))) return;
    const result = await redemptions.redeemForStaff({
      businessId: req.params.businessId, actorId: req.user.id, qrPayload: req.body.qr_payload || null, code: req.body.code || null,
      receiptSubtotalCents: req.body.receipt_subtotal_cents ?? null,
    });
    await Promise.resolve(audit({
      businessUserId: req.params.businessId, actorUserId: req.user.id, action: 'coupons.redeem', targetType: 'OfferRedemption',
      targetId: result.redemption_id, metadata: { discount_cents: result.discount_cents },
    })).catch(() => null);
    res.json(result);
  } catch (err) {
    sendError(res, err, 'Failed to redeem this coupon', 'Coupon redeem error');
  }
});

module.exports = router;
