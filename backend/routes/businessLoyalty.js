'use strict';

/**
 * A business's punch card (Phase C1.4; services/businessCommerce/loyalty.js). Two routers:
 *
 * businessRouter, mounted at /api/businesses before the business routes:
 *   GET  /:businessId/loyalty     the program and its numbers (catalog.view or orders.manage)
 *   PUT  /:businessId/loyalty     make or change it (catalog.manage)
 *
 * buyerRouter, mounted at /api/loyalty:
 *   GET  /mine                    the signed-in buyer's cards with progress or a reward
 *
 * Every answer is private: no-store, noindex. What anyone sees of a program is on the business's public page
 * (`loyalty_summary`), and a reward is used in checkout (`apply_loyalty_reward`).
 */

const express = require('express');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const { actingForBusiness, audit } = require('../services/businessActing');
const loyalty = require('../services/businessCommerce/loyalty');

const businessRouter = express.Router();
const buyerRouter = express.Router();

const privateAnswer = (req, res, next) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'no-store');
  next();
};
buyerRouter.use(privateAnswer);

function sendError(res, err, logLine) {
  if (err?.statusCode && err.statusCode < 500) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code || 'VALIDATION', ...(err.field ? { field: err.field } : {}) });
  }
  if (err?.statusCode === 503) return res.status(503).json({ error: err.message || "We couldn't do that right now. Please try again.", code: err.code || 'UNAVAILABLE' });
  logger.error(logLine, { error: err?.message });
  return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'INTERNAL_ERROR' });
}

/** The signed-in person acting for the business with any of `permissions`; answers the refusal itself. */
async function actingFor(req, res, permissions) {
  let last = null;
  for (const permission of permissions) {
    last = await actingForBusiness({ businessUserId: req.params.businessId, actorUserId: req.user.id, permission });
    if (last.ok) return last;
    if (last.code !== 'not_allowed') break;
  }
  res.status(last.status).json({ error: last.error, code: last.status === 404 ? 'NOT_FOUND' : last.code });
  return null;
}

businessRouter.get('/:businessId/loyalty', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, ['catalog.view', 'orders.manage']))) return;
    res.json(await loyalty.forOwner(req.params.businessId));
  } catch (err) {
    sendError(res, err, 'Loyalty program read error');
  }
});

businessRouter.put('/:businessId/loyalty', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, ['catalog.manage']))) return;
    const saved = await loyalty.save(req.params.businessId, req.body || {});
    await audit({ businessUserId: req.params.businessId, actorUserId: req.user.id, action: 'loyalty.save', targetType: 'BusinessLoyaltyProgram',
      targetId: saved.program?.id || null, metadata: { is_active: saved.program?.is_active === true, program_kind: saved.program?.program_kind || null } }).catch(() => null);
    res.json(saved);
  } catch (err) {
    sendError(res, err, 'Loyalty program save error');
  }
});

buyerRouter.get('/mine', verifyToken, async (req, res) => {
  try {
    res.json(await loyalty.mine(req.user.id));
  } catch (err) {
    sendError(res, err, 'Loyalty cards read error');
  }
});

module.exports = { businessRouter, buyerRouter };
