'use strict';

/**
 * Private matches beside public listings (docs/product/deal-agent/08-private-matches-contract.md): one inbox for everything a person sells, and
 * the inbox of one private thing. Behind `deal_private`; without it every address here answers 404 PRIVATE_OFF. Only reading: a private offer
 * is answered at /api/dispatch/goods, a public one at the listing's offers. Mounted before routes/listings.js, whose `/:id` would take
 * `/selling` for a listing.
 */

const router = require('express').Router();
const verifyToken = require('../middleware/verifyToken');
const { privateRoute, DealError } = require('../services/deals/switches');
const inbox = require('../services/deals/items/private/inbox');

/** Behind the switch, with Dispatch's own refusals answered as they are said. */
const route = (handler) => privateRoute(async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') throw new DealError(503, err.code, err.message);
    throw err.statusCode && (err.statusCode < 500 || err.statusCode === 503) ? new DealError(err.statusCode, err.code, err.message, err.field ? { field: err.field } : {}) : err;
  }
});

router.get('/selling', verifyToken, route(async (req, res) => {
  res.json(await inbox.selling(req.user));
}));
router.get('/private/:id/inbox', verifyToken, route(async (req, res) => {
  res.json(await inbox.page(req.user, req.params.id));
}));

module.exports = router;
