'use strict';

/**
 * GET /api/tax-appeal?home_id=&notice_date=   the "Tax appeal" page for the person asking (services/taxAppeal.js): their default
 * home's without `home_id`. `notice_date` is the date to file by on their own notice, YYYY-MM-DD.
 *
 * { title, tagline, home: { id, address } | null, homes: [{ id, name }], cards: [..], note }
 */

const express = require('express');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const { clientSurface } = require('../utils/clientSurface');
const taxAppeal = require('../services/taxAppeal');

const router = express.Router();
const query = Joi.object({ home_id: Joi.string().uuid(), notice_date: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/) }).unknown(true);

router.get('/', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { error, value } = query.validate(req.query);
  if (error) return res.status(400).json({ error: 'That address isn\'t complete. Open Tax appeal again.', code: 'TAX_APPEAL_BAD_REQUEST' });
  try {
    return res.json(await taxAppeal.page({
      userId: String(req.user.id), homeId: value.home_id || null, noticeDate: value.notice_date || null, surface: clientSurface(req),
    }));
  } catch (err) {
    if (err.status && err.code) return res.status(err.status).json({ error: err.message, code: err.code });
    logger.error('tax_appeal.failed', { homeId: value.home_id, error: err.message });
    return res.status(503).json({ error: 'Tax appeal could not be loaded. Please try again.', code: 'TAX_APPEAL_UNAVAILABLE' });
  }
});

module.exports = router;
