'use strict';

/**
 * Private matches beside public listings (docs/product/deal-agent/08-private-matches-contract.md): one inbox for everything a person sells, the
 * inbox of one private thing, and what its owner confirmed about it. Behind `deal_private`; without it every address here answers 404
 * PRIVATE_OFF. An offer is only read here: a private one is answered at /api/dispatch/goods, a public one at the listing's offers. Mounted
 * before routes/listings.js, whose `/:id` would take `/selling` for a listing.
 */

const router = require('express').Router();
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const { privateRoute, DealError } = require('../services/deals/switches');
const inbox = require('../services/deals/items/private/inbox');
const asks = require('../services/deals/items/private/asks');

/** Behind the switch, with Dispatch's own refusals answered as they are said. */
const route = (handler) => privateRoute(async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    if (err instanceof DealError) throw err;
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

// What the owner of a private thing confirmed, and one question for each thing it doesn't say (section 6). The answers are checked against the
// kind's own list; nothing of it is ever public.
router.get('/private/:id/item', verifyToken, route(async (req, res) => {
  res.json(await asks.page(req.user, req.params.id));
}));
router.put('/private/:id/item', verifyToken, validate(Joi.object({ kind: Joi.string().max(40), facts: Joi.object().pattern(Joi.string().max(40), Joi.any()).max(20) }).or('kind', 'facts'), { hide: ['facts'] }), route(async (req, res) => {
  res.json(await asks.saveFacts(req.user, req.params.id, req.body));
}));
router.get('/private/:id/ask', verifyToken, route(async (req, res) => {
  res.json(await asks.list(req.user, req.params.id));
}));
router.post('/private/:id/ask', verifyToken, validate(Joi.object({ keys: Joi.array().items(Joi.string().max(40)).min(1).max(6).required() })), route(async (req, res) => {
  res.json(await asks.ask(req.user, req.params.id, req.body.keys));
}));
router.post('/private/:id/ask/:key/answer', verifyToken, validate(Joi.object({ answer: Joi.any().required(), publish: Joi.boolean().default(false) }), { hide: ['answer'] }), route(async (req, res) => {
  res.json(await asks.answer(req.user, req.params.id, req.params.key, req.body));
}));
router.post('/private/:id/ask/:key/skip', verifyToken, route(async (req, res) => {
  res.json(await asks.skip(req.user, req.params.id, req.params.key));
}));

module.exports = router;
