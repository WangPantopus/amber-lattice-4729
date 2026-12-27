'use strict';

/**
 * Finding things: one good idea at a time (docs/product/autopilot-v2/11-finding-things-contract.md, section 4).
 *
 *   POST /api/ideas { want, where?, shown?, opens?, device_time_zone? }
 *   want "order" also { words?, by?, most_cents?, avoid? }: one order to look at (14-ordering-contract.md, section 4)
 *
 * A POST, so that a place somebody gives is never in a web address. It reads, and changes nothing. Signed in or not:
 * someone signed out may look for places and events, with limits of their own. Nothing here logs a request's body, and
 * app.js leaves the caller's address out of this route's line in the log.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const { clientIpKey } = require('../utils/clientIpKey');
const { oneIdea, ideasOn, WANTS } = require('../services/ideas');
const { ordersOn } = require('../services/ideas/orders');

const router = express.Router();
const HOUR_MS = 60 * 60 * 1000;
const MOST_SIGNED_OUT_AN_HOUR = 600;
const MOST_NEW_SQUARES_AN_HOUR = 100;

// A signed-in web page whose access cookie ran out still says so (`pantopus_session`): it gets a 401 and signs in again
// by itself, rather than the answer for a stranger.
const saysSignedIn = (req) => String(req.headers.authorization || '').startsWith('Bearer ')
  || Boolean(req.cookies?.pantopus_access || req.cookies?.pantopus_session);

const signInIfAny = (req, res, next) => {
  if (saysSignedIn(req)) return verifyToken(req, res, next);
  req.user = null;
  return next();
};

function tooMany(res, seconds) {
  res.set('Retry-After', String(Math.max(1, Math.ceil(seconds))));
  return res.status(429).json({ error: "That's a lot of ideas for now. Try again in a little while.", code: 'RATE_LIMITED' });
}

const limiter = (windowMs, limit, { signedIn }) => rateLimit({
  windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false,
  skip: (req) => Boolean(req.user) !== signedIn,
  keyGenerator: (req) => `ideas:${req.user?.id || clientIpKey(req)}`,
  handler: (req, res, _next, options) => tooMany(res, (req.rateLimit?.resetTime ? req.rateLimit.resetTime - Date.now() : options.windowMs) / 1000),
});

/** So many in an hour, for everyone together, in this process. */
function hourly(most) {
  let since = 0;
  let used = 0;
  return {
    take() {
      if (Date.now() - since >= HOUR_MS) { since = Date.now(); used = 0; }
      if (used >= most) return false;
      used += 1;
      return true;
    },
    secondsLeft: () => (since + HOUR_MS - Date.now()) / 1000,
  };
}
const signedOutAnswers = hourly(MOST_SIGNED_OUT_AN_HOUR);
const signedOutSquares = hourly(MOST_NEW_SQUARES_AN_HOUR);

const schema = Joi.object({
  want: Joi.string().valid(...WANTS).required(),
  where: Joi.alternatives().try(
    Joi.object({ kind: Joi.string().valid('point').required(), latitude: Joi.number().min(-90).max(90).required(), longitude: Joi.number().min(-180).max(180).required() }),
    Joi.object({ kind: Joi.string().valid('typed').required(), text: Joi.string().trim().min(1).max(80).required() }),
    Joi.object({ kind: Joi.string().valid('picked').required(), id: Joi.string().max(40).pattern(/^(town|zip):\d{5,7}$/).required() }),
  ).allow(null).default(null),
  shown: Joi.array().items(Joi.string().max(120)).max(20).allow(null).default([]),
  opens: Joi.array().items(Joi.string().max(40)).max(20).allow(null).default(null),
  device_time_zone: Joi.string().max(60).allow(null).default(null),
  // For `order`: what to look for, the time today they want it by where they are, the most it may cost with tax, and what to leave out.
  words: Joi.string().trim().min(2).max(80).allow(null).default(null),
  by: Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).allow(null).default(null),
  most_cents: Joi.number().integer().min(1).max(1000000).allow(null).default(null),
  avoid: Joi.array().items(Joi.string().trim().min(2).max(40)).max(5).allow(null).default(null),
}).unknown(true);

router.post(
  '/',
  signInIfAny,
  async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (await ideasOn(req.user)) return next();
    return res.status(404).json({ error: 'Not found', code: 'FINDING_THINGS_OFF' });
  },
  limiter(HOUR_MS, 60, { signedIn: true }),
  limiter(24 * HOUR_MS, 60, { signedIn: false }),
  limiter(HOUR_MS, 20, { signedIn: false }),
  async (req, res) => {
    // What was wrong is not repeated: it may be the place.
    const { value, error } = schema.validate(req.body || {});
    if (error) return res.status(400).json({ error: 'This request could not be read.', code: 'INVALID_REQUEST' });
    if (value.want === 'order' && !(await ordersOn(req.user))) return res.status(404).json({ error: 'Not found', code: 'ORDERS_OFF' });
    if (!req.user && !signedOutAnswers.take()) return tooMany(res, signedOutAnswers.secondsLeft());
    try {
      return res.json(await oneIdea({
        user: req.user, want: value.want, where: value.where, shown: value.shown || [], opens: value.opens, deviceZone: value.device_time_zone,
        takeNew: req.user ? undefined : signedOutSquares.take, order: { words: value.words, by: value.by, most_cents: value.most_cents, avoid: value.avoid },
      }));
    } catch (err) {
      logger.error('ideas.failed', { want: value.want, error: err.message });
      return res.status(503).json({ error: "We couldn't look just now. Please try again.", code: 'IDEAS_UNAVAILABLE' });
    }
  },
);

module.exports = router;
