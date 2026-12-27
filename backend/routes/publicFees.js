'use strict';

/** GET /api/public/business-fees: what Pantopus charges a business, the same for everyone (services/businessMoney/publicFees). */

const express = require('express');
const { previewLimiter } = require('../middleware/rateLimiter');
const giftCards = require('../services/businessCommerce/giftCards');
const { publicFees } = require('../services/businessMoney/publicFees');

const router = express.Router();

router.get('/', previewLimiter, async (_req, res) => {
  // Whether anybody can buy a business's gift card now: the public pages name them only then.
  const onSale = giftCards.configured() && await giftCards.enabledFor(null);
  res.set('Cache-Control', 'public, max-age=3600');
  res.json({ ...publicFees(), gift_cards: onSale });
});

module.exports = router;
