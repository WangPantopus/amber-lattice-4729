'use strict';

/**
 * Your week (docs/product/autopilot-v2/12-your-week-contract.md), for people with the switch `your_week`.
 *
 *   GET  /api/ai/week?home_id=&device_time_zone=   the page; it changes nothing in the household
 *   POST /api/ai/week/add      { week_id, row_ids }              the ticked jobs, as household tasks
 *   POST /api/ai/week/undo     { week_id, added_id }
 *   POST /api/ai/week/ask      { week_id, question_id, user_id } sends the message that was on the screen
 *   POST /api/ai/week/mine     { week_id, question_id }          "I'll do it"
 *   POST /api/ai/week/not-now  { week_id }                       leaves Needs you for this week
 *
 * Every one but the last answers the whole page, as it is now.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const week = require('../services/week');

const router = express.Router();
const uuid = Joi.string().uuid().lowercase().required();
const question = Joi.string().max(60).required();
const TOO_MANY = { error: 'Too many tries. Wait a minute.', code: 'RATE_LIMITED' };
const byPerson = (limit) => rateLimit({ windowMs: 60_000, limit, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `week:${req.user.id}`, message: TOO_MANY });

router.use(verifyToken);

/** A refusal somebody may read: ours, the chat's or the home's own. */
const refusal = (err) => {
  const status = err.status || err.statusCode;
  return status >= 400 && status < 500 && err.code ? { status, body: { error: err.message, code: err.code } } : null;
};

function route(schema, handler) {
  return async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      if (!(await week.weekOn(req.user))) return res.status(404).json({ error: 'Not found', code: 'YOUR_WEEK_OFF' });
      const { value: body, error } = schema ? schema.validate(req.body || {}, { stripUnknown: true }) : { value: {} };
      if (error) return res.status(400).json({ error: "That didn't work. Please try again.", code: 'INVALID_REQUEST' });
      return res.json(await handler({ user: req.user, deviceZone: req.query.device_time_zone || null }, body, req));
    } catch (err) {
      const refused = refusal(err);
      if (refused) return res.status(refused.status).json(refused.body);
      logger.warn('week.failed', { userId: req.user.id, path: req.path, error: err.message });
      return res.status(503).json({ error: "Couldn't load your week. Try again.", code: 'WEEK_UNAVAILABLE' });
    }
  };
}

router.get('/', byPerson(60), route(null, (ctx, _body, req) => week.page({ ...ctx, homeId: req.query.home_id || null })));

const taps = byPerson(30);
router.post('/add', taps, route(Joi.object({ week_id: uuid, row_ids: Joi.array().items(uuid).min(1).max(5).unique().required() }),
  (ctx, body) => week.add({ ...ctx, weekId: body.week_id, rowIds: body.row_ids })));
router.post('/undo', taps, route(Joi.object({ week_id: uuid, added_id: uuid }),
  (ctx, body) => week.undo({ ...ctx, weekId: body.week_id, addedId: body.added_id })));
router.post('/ask', taps, route(Joi.object({ week_id: uuid, question_id: question, user_id: uuid }),
  (ctx, body, req) => week.ask({ ...ctx, weekId: body.week_id, questionId: body.question_id, to: body.user_id, io: req.app.get('io') })));
router.post('/mine', taps, route(Joi.object({ week_id: uuid, question_id: question }),
  (ctx, body) => week.mine({ ...ctx, weekId: body.week_id, questionId: body.question_id })));
router.post('/not-now', taps, route(Joi.object({ week_id: uuid }), (ctx, body) => week.notNow({ ...ctx, weekId: body.week_id })));

module.exports = router;
