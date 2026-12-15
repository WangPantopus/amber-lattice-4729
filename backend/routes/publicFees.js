'use strict';

/** GET /api/public/business-fees: what Pantopus charges a business, the same for everyone (services/businessMoney/publicFees). */

const express = require('express');
const { previewLimiter } = require('../middleware/rateLimiter');
const { publicFees } = require('../services/businessMoney/publicFees');

const router = express.Router();

router.get('/', previewLimiter, (_req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.json(publicFees());
});

module.exports = router;
