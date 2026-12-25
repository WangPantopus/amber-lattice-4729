'use strict';

/**
 * Home while you're away (docs/product/autopilot-v2/16-home-while-away-contract.md), for people with the switch `home_while_away`.
 *
 *   GET  /api/ai/away        the page; it changes nothing. `?id=`: about this trip, for somebody who gave dates for two homes
 *   POST /api/ai/away/ask    { id, row_id, user_id }   sends the message that was on the screen
 *   POST /api/ai/away/hide   { id, row_id }            "It can wait"
 *   POST /api/ai/away/show   { id, row_id }            its undo
 *   POST /api/ai/away/pause  { id, rule_id }           pauses one thing Pantopus does, and remembers it for when they are back
 *   POST /api/ai/away/done   { id }                    "Leave them off"
 *
 * Every one answers the whole page, as it is now. **Nothing of it goes into a log:** not the dates, the home or the rows.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const away = require('../services/away');

const router = express.Router();
const uuid = Joi.string().uuid().lowercase().required();
const row = Joi.string().max(60).pattern(away.ROW_ID).required();
const TOO_MANY = { error: 'Too many tries. Wait a minute.', code: 'RATE_LIMITED' };
const byPerson = (limit) => rateLimit({ windowMs: 60_000, limit, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `away:${req.user.id}`, message: TOO_MANY });

router.use(verifyToken);

function route(schema, handler) {
  return async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      const { value: body, error } = schema ? schema.validate(req.body || {}, { stripUnknown: true }) : { value: {} };
      if (error) return res.status(400).json({ error: "That didn't work. Please try again.", code: 'INVALID_REQUEST' });
      return res.json(await handler(req.user, body, req));
    } catch (err) {
      const status = err.status || err.statusCode;
      if (status >= 400 && status < 500 && err.code) return res.status(status).json({ error: err.message, code: err.code });
      logger.warn('away.failed', { path: req.path, error: err.message });
      return res.status(503).json({ error: "We couldn't check what's happening at home.", code: 'AWAY_UNAVAILABLE' });
    }
  };
}

router.get('/', byPerson(60), route(null, (user, _body, req) => away.page(user, { id: String(req.query.id || '').toLowerCase() || null })));

const taps = byPerson(30);
router.post('/ask', taps, route(Joi.object({ id: uuid, row_id: row, user_id: uuid }), (user, body, req) => away.ask(user, body, { io: req.app.get('io') })));
router.post('/hide', taps, route(Joi.object({ id: uuid, row_id: row }), (user, body) => away.hide(user, body, {})));
router.post('/show', taps, route(Joi.object({ id: uuid, row_id: row }), (user, body) => away.hide(user, body, { back: true })));
router.post('/pause', taps, route(Joi.object({ id: uuid, rule_id: uuid }), (user, body) => away.pause(user, body, {})));
router.post('/done', taps, route(Joi.object({ id: uuid }), (user, body) => away.done(user, body, {})));

module.exports = router;
