'use strict';

/**
 * "Businesses that know me" (Wave A, board U1), mounted at /api/users/me/businesses before the users router:
 *
 *   GET  /                          every business that keeps a record of me (business_statement)
 *   POST /:businessUserId/hide      "Hide me from this business": I leave its customer list (idempotent)
 */

const express = require('express');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const customers = require('../services/businessMoney/customers');

const router = express.Router();

router.get('/', verifyToken, async (req, res) => {
  try {
    const list = await customers.myBusinesses(req.user.id);
    if (!list) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    res.json(list);
  } catch (err) {
    logger.error('My businesses error', { error: err.message });
    res.status(500).json({ error: 'Failed to load your businesses', code: 'INTERNAL_ERROR' });
  }
});

router.post('/:businessUserId/hide', verifyToken, async (req, res) => {
  try {
    const hidden = await customers.hideMe(req.user.id, req.params.businessUserId);
    if (!hidden) return res.status(404).json({ error: "This business doesn't keep a record of you.", code: 'NOT_FOUND' });
    res.json(hidden);
  } catch (err) {
    logger.error('Hide from business error', { error: err.message });
    res.status(500).json({ error: 'Failed to hide you from this business', code: 'INTERNAL_ERROR' });
  }
});

module.exports = router;
