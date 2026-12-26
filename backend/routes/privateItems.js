'use strict';

/**
 * Private matches beside public listings (docs/product/deal-agent/08-private-matches-contract.md): one inbox for everything a person sells, the
 * inbox of one private thing, what its owner confirmed about it, and who can see something for sale. Behind `deal_private`; without it every address here answers 404
 * PRIVATE_OFF. An offer is only read here: a private one is answered at /api/dispatch/goods, a public one at the listing's offers. Mounted
 * before routes/listings.js, whose `/:id` would take `/selling` for a listing.
 */

const router = require('express').Router();
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const { dealQuestionLimiter } = require('../middleware/rateLimiter');
const { privateRoute, DealError } = require('../services/deals/switches');
const inbox = require('../services/deals/items/private/inbox');
const asks = require('../services/deals/items/private/asks');
const audience = require('../services/deals/items/private/audience');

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

// "Who can see it" (section 7). A look stores nothing; the steps in the answer are sent to the addresses that own each write.
const windows = Joi.array().max(14).items(Joi.object({ days: Joi.array().items(Joi.number().integer().min(1).max(7)).min(1).max(7).unique().required(), from: Joi.string().max(5).required(), to: Joi.string().max(5).required() }));
const cents = Joi.number().integer().min(0).max(99999999).allow(null);
router.get('/audiences', verifyToken, route(async (req, res) => {
  res.json(await audience.choices(req.user, { category: String(req.query.category || '') || null, free: req.query.free === '1' }));
}));
router.post('/private/preview', verifyToken, dealQuestionLimiter, validate(Joi.object({
  title: Joi.string().max(255).allow('', null), description: Joi.string().max(5000).allow('', null), category: Joi.string().max(40).required(), condition: Joi.string().max(20).allow(null), free: Joi.boolean().default(false), price_cents: cents, floor_cents: cents, min_net_cents: cents,
  photo_file_ids: Joi.array().items(Joi.string().uuid()).max(6).default([]), item: Joi.object({ kind: Joi.string().max(40), facts: Joi.object().pattern(Joi.string().max(40), Joi.any()).max(20) }).allow(null), pickup_windows: windows.default([]),
  allow_runner: Joi.boolean().default(false), access_kind: Joi.string().valid('porch_pickup', 'person_present').allow(null), home_id: Joi.string().uuid().allow(null), replaces: Joi.object({ listing_id: Joi.string().uuid().required(), review_key: Joi.string().max(64).required() }).allow(null),
}), { hide: ['item', 'floor_cents', 'min_net_cents'] }), route(async (req, res) => {
  res.json(await audience.preview(req.user, req.body));
}));
router.post('/audience/review', verifyToken, dealQuestionLimiter, validate(Joi.object({ from: Joi.object({ type: Joi.string().valid('listing', 'private').required(), id: Joi.string().uuid().required() }).required(), to: Joi.string().valid('public', 'private').required() })), route(async (req, res) => {
  res.json(await audience.review(req.user, req.body));
}));

module.exports = router;
