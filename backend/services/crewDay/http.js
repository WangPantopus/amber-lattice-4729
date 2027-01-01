'use strict';

/**
 * How every Crew Day route answers, and who a household is. Errors are { error: <words for people>, code, … }.
 *
 * A household is let in by its account, or by the token of its private link in the X-Crew-Day-Token header (never the
 * address bar of a call, which servers log).
 */

const logger = require('../../utils/logger');
const verifyToken = require('../../middleware/verifyToken');
const optionalAuth = require('../../middleware/optionalAuth');
const { CrewDayError } = require('./rules');
const { during } = require('./appWords');

function fail(res, err, where, req) {
  // What became of a tap with a number (./tries.js).
  const tap = err?.try ? { try: err.try } : {};
  if (err instanceof CrewDayError) return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra, ...tap });
  if (err?.statusCode && err.statusCode < 500 && err.code) return res.status(err.statusCode).json({ error: err.message, code: err.code, ...tap });
  logger.error('crewDay.route_failed', { where, error: err?.message, stack: err?.stack?.split('\n').slice(1, 4).join(' ').trim(), userId: req.user?.id });
  return res.status(err?.statusCode === 503 ? 503 : 500).json({ error: 'Something went wrong on our side. Please try again.', code: err?.code || 'SERVER_ERROR', ...tap });
}

const answer = (where, fn, status = 200) => async (req, res) => {
  try {
    // Known all the way down: whether this app's own words about money are right (./appWords.js).
    const body = await during(req, () => fn(req, res));
    if (!res.headersSent) res.status(status).json(body);
  } catch (err) {
    fail(res, err, where, req);
  }
};

/** The household's middleware: sets req.who. A link's token wins over a session, so a private link works signed in or out. */
function asHousehold(req, res, next) {
  const token = String(req.headers['x-crew-day-token'] || '');
  if (!token) return verifyToken(req, res, () => { req.who = { userId: req.user.id, token: null }; next(); });
  return optionalAuth(req, res, () => { req.who = { userId: null, token }; next(); });
}

module.exports = { answer, asHousehold };
