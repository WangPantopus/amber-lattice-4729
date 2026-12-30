'use strict';

/**
 * Core, Growth and Pro beside a business's own month (V2.2 M13), for Pantopus's admins: the page /app/admin/plans.
 * Mounted at /api/admin/plan-comparison. Only reads; no business sees any of it (services/businessPlans/comparison.js).
 *
 *   GET /?q=               businesses by a part of their name: { businesses }
 *   GET /:businessId       ?month=YYYY-MM: the comparison
 */

const express = require('express');
const verifyToken = require('../middleware/verifyToken');
const { requireAdmin } = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const comparison = require('../services/businessPlans/comparison');

const router = express.Router();
router.use(verifyToken, requireAdmin);

const answer = (read) => async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await read(req));
  } catch (err) {
    if (err?.statusCode) return res.status(err.statusCode).json({ error: err.message, code: err.code });
    logger.error('adminPlanComparison.failed', { error: err?.message });
    return res.status(503).json({ error: "We couldn't read this right now. Please try again.", code: 'UNAVAILABLE' });
  }
};

router.get('/', answer(async (req) => ({ businesses: await comparison.find(req.query.q) })));
router.get('/:businessId', answer((req) => comparison.read(req.params.businessId, req.query.month)));

module.exports = router;
