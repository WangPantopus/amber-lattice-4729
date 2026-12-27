'use strict';

/**
 * What Pantopus may learn from what a person chose (docs/product/deal-agent/10-learning-contract.md). Everything is the person's own, never cached,
 * and only for people with the switch. Forgetting is DELETE /api/ai/memory/:id, which works without it.
 */

const router = require('express').Router();
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const learn = require('../services/deals/learn');
const again = require('../services/deals/learn/again');
const prefs = require('../services/deals/learn/prefs');
const { dealRoute, learningOn, OFF, DealError } = require('../services/deals/switches');
const { isUuid } = require('../services/ai/assistantKit');
const { REASONS } = require('../config/dealLearning');
const { zoneFor, inZone } = require('../services/ai/plainTimes');

/** `req.at`: now, by this person's clock. */
const route = (handler) => dealRoute(learningOn, OFF.learning, async (req, res) => {
  const device = req.query.device_time_zone;
  const zone = await zoneFor(req.user.id, typeof device === 'string' ? device : null);
  req.at = inZone(new Date(), zone);
  await handler(req, res);
});
const thing = { type: Joi.string().valid('gig', 'offer').required(), id: Joi.string().uuid().required() };
const named = (req) => { const { error, value } = Joi.object(thing).validate({ type: req.query.type, id: req.query.id }); if (error) throw new DealError(404, 'NOTHING_TO_ANSWER', 'There’s nothing to answer here.'); return value; };
const memoryId = (req) => { if (!isUuid(req.params.id)) throw new DealError(404, 'MEMORY_NOT_FOUND', 'That item is not in your list.'); return req.params.id; };

router.get('/', verifyToken, route(async (req, res) => res.json(await learn.page(req.user.id, req.at, req.at.zoneName))));

router.put('/sources/:id', verifyToken, validate(Joi.object({ on: Joi.boolean().required() })), route(async (req, res) => {
  const { touched, held } = await learn.setSource(req.user.id, req.params.id, req.body.on, req.at);
  res.json({ ...await learn.page(req.user.id, req.at, req.at.zoneName), touched, held });
}));

router.post('/suggestion', verifyToken, validate(Joi.object({ id: Joi.string().max(120).required(), seen: Joi.string().max(64).required(), answer: Joi.string().valid('remember', 'once', 'no').required() })), route(async (req, res) => {
  const { status, preference } = await prefs.answer(req.user.id, req.body, req.at.toMillis(), req.at.zoneName);
  res.status(status).json({ memory_id: preference?.memory_id || null, preference: preference ? prefs.listView(preference.row) : null });
}));
router.post('/ask-again', verifyToken, validate(Joi.object({ id: Joi.string().max(120).required() })), route(async (req, res) => {
  await prefs.askAgain(req.user.id, req.body.id);
  res.json(await learn.page(req.user.id, req.at, req.at.zoneName));
}));

router.get('/again', verifyToken, route(async (req, res) => res.json(await again.ask(req.user.id, named(req), req.at, req.at.zoneName))));
router.post('/again', verifyToken, validate(Joi.object({ ...thing, answer: Joi.string().valid('yes', 'no').required(), reasons: Joi.array().max(5).unique().items(Joi.string().valid(...Object.keys(REASONS))).default([]) })), route(async (req, res) => {
  res.json(await again.answer(req.user.id, req.body, req.at, req.at.zoneName));
}));
router.delete('/again', verifyToken, route(async (req, res) => { await again.takeBack(req.user.id, named(req)); res.status(204).end(); }));

router.get('/preferences/:id', verifyToken, route(async (req, res) => res.json(await prefs.page(req.user.id, memoryId(req), req.at.toMillis(), req.at.zoneName))));
router.patch('/preferences/:id', verifyToken, validate(Joi.object({ value: Joi.string().max(40).required() })), route(async (req, res) => {
  const { touched } = await prefs.edit(req.user.id, memoryId(req), req.body.value);
  res.json({ ...await prefs.page(req.user.id, req.params.id, req.at.toMillis(), req.at.zoneName), touched });
}));
router.post('/preferences/:id/keep', verifyToken, route(async (req, res) => {
  await prefs.keep(req.user.id, memoryId(req));
  res.json(await prefs.page(req.user.id, req.params.id, req.at.toMillis(), req.at.zoneName));
}));

module.exports = router;
