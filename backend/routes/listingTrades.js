// ============================================================
// LISTING TRADE ROUTES
// Trade / swap proposal system for marketplace listings
// ============================================================

const express = require('express');
const router = express.Router({ mergeParams: true });
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const tradeService = require('../services/marketplace/tradeService');

// ============ VALIDATION ============

const proposeTradeSchema = Joi.object({
  offeredListingIds: Joi.array()
    .items(Joi.string().uuid())
    .min(1)
    .required(),
  message: Joi.string().max(500).allow('', null),
  // As the column holds it: dollars and cents.
  cashSupplement: Joi.number().min(0).max(99999999.99).precision(2).allow(null),
});

const respondTradeSchema = Joi.object({
  action: Joi.string().valid('accept', 'decline').required(),
});

const swappedSchema = Joi.object({
  answer: Joi.string().valid('yes', 'not_yet', 'take_back').required(),
});

// ============ ROUTES ============
// docs/product/trades/api.md has every request, answer and refusal. A trade is answered as the person who asks sees it (tradeService.viewsOf).

/** Answers with what `work` resolves to, or with the refusal it throws. */
const handle = (what, work, status = 200) => async (req, res) => {
  try {
    return res.status(status).json(await work(req));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    logger.error(`Failed to ${what}`, { error: err.message, ...req.params });
    return res.status(500).json({ error: `Failed to ${what}` });
  }
};

/** POST /api/listings/:listingId/trades: offers a trade for an item. */
router.post('/:listingId/trades', verifyToken, validate(proposeTradeSchema), handle('offer the trade', (req) => tradeService.proposeTrade({
  targetListingId: req.params.listingId,
  proposerId: req.user.id,
  offeredListingIds: req.body.offeredListingIds,
  message: req.body.message,
  cashSupplement: req.body.cashSupplement,
}), 201));

/** GET /api/listings/:listingId/trades: the seller sees every trade offered for the item, anybody else their own, and the ones that they offer it in. */
router.get('/:listingId/trades', verifyToken, handle('fetch trades', async (req) => ({ trades: await tradeService.tradesOf(req.params.listingId, req.user.id) })));

/** POST /api/trades/:tradeId/respond: the seller accepts or declines. */
router.post('/trades/:tradeId/respond', verifyToken, validate(respondTradeSchema), handle('answer the trade', (req) => tradeService.respondToTrade({
  tradeId: req.params.tradeId, targetUserId: req.user.id, action: req.body.action })));

/** POST /api/trades/:tradeId/swapped: one of the two says that they swapped, that they haven't yet, or takes their own yes back. The second yes finishes the trade. */
router.post('/trades/:tradeId/swapped', verifyToken, validate(swappedSchema), handle('save your answer', (req) => tradeService.answerSwapped({
  tradeId: req.params.tradeId, userId: req.user.id, answer: req.body.answer })));

/** POST /api/trades/:tradeId/complete: for older apps, the same as a yes. */
router.post('/trades/:tradeId/complete', verifyToken, handle('save your answer', (req) => tradeService.answerSwapped({ tradeId: req.params.tradeId, userId: req.user.id, answer: 'yes' })));

/** POST /api/trades/:tradeId/cancel: the proposer takes back an offer; either side calls off an accepted trade, and what it held is on sale again. */
router.post('/trades/:tradeId/cancel', verifyToken, handle('call off the trade', (req) => tradeService.cancelTrade({ tradeId: req.params.tradeId, userId: req.user.id })));

module.exports = router;
