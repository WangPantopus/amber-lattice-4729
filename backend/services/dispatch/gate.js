'use strict';

/**
 * The door of every /api/dispatch route (Real-World Dispatch, Stage 2), for the routers that share it.
 *
 * `privateAnswer`: nothing under /api/dispatch is ever a public page or a cached one.
 * `member`: signed in, and `real_world_dispatch` is on for that person. Signed out, or off for them, the route does not
 * exist: the same 404 a made-up address gets. A sign-in that couldn't be checked is never taken for "signed out".
 */

const verifyToken = require('../../middleware/verifyToken');
const optionalAuth = require('../../middleware/optionalAuth');
const flag = require('./flag');

const NOT_FOUND = { error: 'Not found', code: 'NOT_FOUND' };

function privateAnswer(req, res, next) {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'private, no-store');
  next();
}

function member(req, res, next) {
  return optionalAuth(req, res, () => {
    if (!req.user) {
      if (req.authUnavailable) return res.status(503).json({ error: "We couldn't check your sign-in. Please try again in a moment.", code: 'UNAVAILABLE' });
      return res.status(404).json(NOT_FOUND);
    }
    // The whole sign-in (the role with it), then the switch for that person.
    return verifyToken(req, res, async () => {
      if (!(await flag.enabledFor(req.user))) return res.status(404).json(NOT_FOUND);
      return next();
    });
  });
}

module.exports = { NOT_FOUND, privateAnswer, member };
