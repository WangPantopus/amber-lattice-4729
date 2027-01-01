'use strict';

/**
 * Offers for discussion on a task (docs/product/deal-agent/05-negotiation-contract.md). Nothing here places, changes or takes a bid, and an accept
 * route never reads any of it. A person's words have no field here. Reading, passing and taking over work with the switch off, so
 * that what is under way can end.
 */

const router = require('express').Router();
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const talks = require('../services/deals/talk/talks');
const { DealError } = require('../services/deals/switches');
const { isUuid } = require('../services/ai/assistantKit');

const once = { request_id: Joi.string().uuid().required() };
const step = { ...once, revision: Joi.number().integer().min(1).required() };
const about = Joi.array().items(Joi.string().max(40)).min(1).max(8).unique();
// The offer itself is checked field by field in services/deals/talk/packet.js, where an unknown field is refused, not dropped.
const terms = Joi.object().unknown(true);
const HIDE = ['terms', 'answer', 'about'];

/** Never cached; a refusal is answered as it says. `opens`: this one needs the switch (the others ask for themselves). */
const route = (handler, { opens = false } = {}) => async (req, res, next) => {
  try {
    if (![req.params.gigId, req.params.talkId || req.params.gigId].every(isUuid)) throw new DealError(404, 'TALK_NOT_FOUND', 'This isn’t here any more.');
    if (opens && !(await talks.talkOn(req.user))) throw talks.off();
    res.set('Cache-Control', 'private, no-store');
    const { status = 200, talk, ...rest } = await handler(req);
    return res.status(status).json(talk || rest);
  } catch (err) {
    if (err instanceof DealError) return res.status(err.status).json({ error: err.message, code: err.code, ...err.more });
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    return next(err);
  }
};

router.get('/:gigId/talks', verifyToken, route((req) => talks.list(req.user, req.params.gigId)));

router.post('/:gigId/talks', verifyToken, validate(Joi.object({ ...once, bid_id: Joi.string().uuid().allow(null), terms, about }).xor('terms', 'about'), { hide: HIDE }),
  route((req) => talks.start(req.user, req.params.gigId, req.body), { opens: true }));

router.post('/:gigId/talks/preview', verifyToken, validate(Joi.object({ talk_id: Joi.string().uuid().allow(null), bid_id: Joi.string().uuid().allow(null), terms: terms.required() }), { hide: HIDE }),
  route((req) => talks.preview(req.user, req.params.gigId, req.body), { opens: true }));

router.get('/:gigId/talks/:talkId', verifyToken, route(async (req) => ({ talk: await talks.read(req.user, req.params.gigId, req.params.talkId) })));

router.post('/:gigId/talks/:talkId/offer', verifyToken, validate(Joi.object({ ...step, terms: terms.required() }), { hide: HIDE }), route((req) => talks.add(req.user, req.params.gigId, req.params.talkId, 'offer', req.body)));
router.post('/:gigId/talks/:talkId/ask', verifyToken, validate(Joi.object({ ...step, about: about.required() }), { hide: HIDE }), route((req) => talks.add(req.user, req.params.gigId, req.params.talkId, 'ask', req.body)));
router.post('/:gigId/talks/:talkId/answer', verifyToken, validate(Joi.object({ ...step, answer: terms.required() }), { hide: HIDE }), route((req) => talks.add(req.user, req.params.gigId, req.params.talkId, 'answer', req.body)));
for (const say of ['agree', 'pass']) router.post(`/:gigId/talks/:talkId/${say}`, verifyToken, validate(Joi.object(step)), route((req) => talks.settle(req.user, req.params.gigId, req.params.talkId, say, req.body)));
router.post('/:gigId/talks/:talkId/take-over', verifyToken, route(async (req) => ({ talk: await talks.takeOver(req.user, req.params.gigId, req.params.talkId) })));

module.exports = router;
