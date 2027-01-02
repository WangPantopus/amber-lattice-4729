'use strict';

/**
 * Asking a helper again, privately (services/gig/bookAgain.js). Only the poster and the one who was asked reach any of it, and no
 * answer has the street or how to get in. Mounted before the other task routes: `requests` is no task's id.
 */

const router = require('express').Router();
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const again = require('../services/gig/bookAgain');
const schedules = require('../services/gig/schedules');
const { getRequestSessionScope } = require('../utils/requestSessionScope');
const { DealError } = require('../services/deals/switches');

const price = Joi.number().precision(2).min(0).max(999999.99).strict();
const minutes = Joi.number().integer().strict();
const note = Joi.string().trim().max(500).allow('', null);
const day = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/);
// How often, and how many visits. `visits` and the day are looked at by the plan, which says what is wrong with them.
const repeat = { every: Joi.string().valid('weekly', 'biweekly', 'monthly').required(), visits: Joi.number().integer().strict().required(), end_date: day.allow(null).default(null) };
const planSchema = Joi.object({ start: Joi.date().iso().required(), minutes: minutes.required(), price: price.required(), ...repeat });
const askSchema = Joi.object({
  request_id: Joi.string().uuid().required(),
  title: Joi.string().trim().min(5).max(255), description: Joi.string().trim().min(10).max(5000), requirements: Joi.array().items(Joi.object().unknown(true)).max(6),
  start: Joi.date().iso().required(), minutes: minutes.required(), price: price.required(), note,
  card_id: Joi.string().uuid().allow(null),
  // With the last date and the sum that they were shown.
  repeat: Joi.object({ ...repeat, last_date: day.required(), most: Joi.number().precision(2).min(0).strict().required() }),
});
const answerSchema = Joi.object({
  version: Joi.number().integer().min(1).required(), answer: Joi.string().valid('yes', 'no', 'suggest', 'take_back', 'pay').required(),
  // The poster's: another card than the one they chose when they asked.
  card_id: Joi.string().uuid().allow(null),
  // For one that repeats: the plan they say yes to, and what their change is for.
  plan_version: Joi.number().integer().min(1).when('answer', { not: 'yes', then: Joi.forbidden() }),
  for: Joi.string().valid('first', 'all').when('answer', { not: 'suggest', then: Joi.forbidden() }),
  reason: Joi.string().valid('busy', 'break', 'private').when('answer', { not: 'no', then: Joi.forbidden() }),
  note,
  ...Object.fromEntries(Object.entries({ start: Joi.date().iso(), minutes, price }).map(([key, rule]) => [key, rule.when('answer', { is: 'suggest', then: Joi.required(), otherwise: Joi.forbidden() })])),
});

const version = Joi.number().integer().min(1).required();
const cardSchema = Joi.object({ card_id: Joi.string().uuid().required(), version });
// What becomes of every visit that is booked already, each with its terms as the page before said them (GET …/end).
const endSchema = Joi.object({
  version, booked: Joi.array().max(26).unique('task_id').default([]).items(Joi.object({
    task_id: Joi.string().uuid().lowercase().required(), next: Joi.string().valid('keep', 'cancel').required(),
    terms: Joi.object().min(1).when('next', { is: 'cancel', then: Joi.required(), otherwise: Joi.forbidden() }),
    // Theirs for this one press: sent again after a lost answer, it is the same stop.
    request_id: Joi.string().uuid().when('next', { is: 'cancel', then: Joi.required(), otherwise: Joi.forbidden() }),
  })),
});

const route = (handler) => async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    return res.json(await handler(req));
  } catch (err) {
    if (err instanceof DealError) return res.status(err.status).json({ error: err.message, code: err.code, ...err.more });
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    return next(err);
  }
};
const HIDE = ['title', 'description', 'note', 'requirements'];

router.get('/requests', verifyToken, route((req) => again.list(req.user)));
router.get('/requests/:requestId', verifyToken, route(async (req) => ({ request: await again.read(req.user, req.params.requestId) })));
router.post('/requests/:requestId/answer', verifyToken, validate(answerSchema, { hide: HIDE }), route((req) => again.answer(req.user, req.params.requestId, req.body)));
router.get('/schedules', verifyToken, route((req) => schedules.list(req.user)));
router.get('/schedules/:scheduleId', verifyToken, route(async (req) => ({ schedule: await schedules.read(req.user, req.params.scheduleId) })));
router.post('/schedules/:scheduleId/card', verifyToken, validate(cardSchema), route((req) => schedules.allowCard(req.user, req.params.scheduleId, req.body)));
router.get('/schedules/:scheduleId/end', verifyToken, route((req) => schedules.endPage(req.user, req.params.scheduleId)));
router.post('/schedules/:scheduleId/end', verifyToken, validate(endSchema), route((req) => schedules.end(req.user, req.params.scheduleId, req.body, getRequestSessionScope(req).session_scope)));
router.get('/:gigId/book-again', verifyToken, route((req) => {
  const asked = price.validate(req.query.price === undefined ? undefined : Number(req.query.price));
  return again.page(req.user, req.params.gigId, asked.error ? null : asked.value);
}));
router.post('/:gigId/book-again/plan', verifyToken, validate(planSchema), route((req) => again.plan(req.user, req.params.gigId, req.body)));
router.post('/:gigId/book-again', verifyToken, validate(askSchema, { hide: HIDE }), route((req) => again.ask(req.user, req.params.gigId, req.body)));
router.use('/:gigId', again.guard);

module.exports = router;
