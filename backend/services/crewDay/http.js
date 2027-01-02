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

function fail(res, err, where, req) {
  // What became of a tap with a number (./tries.js).
  const tap = err?.try ? { try: err.try } : {};
  if (err instanceof CrewDayError) return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra, ...tap });
  // Stripe's own sentence can name a customer or a payment: it is for the log, never for a page. It refused one step: an earlier hold may be gone by then,
  // or extra work charged, so this never says that nothing changed. The crew can read it too (a new date).
  if (/^Stripe/.test(err?.type || '') && err.statusCode && err.statusCode < 500) {
    logger.error('crewDay.stripe_refused', { where, error: err.message, type: err.type, code: err.code, userId: req.user?.id });
    return res.status(409).json({ error: 'We couldn\'t finish this with the payment company. Look at the visit before you try again.', code: 'PAYMENT_REFUSED', ...tap });
  }
  if (err?.statusCode && err.statusCode < 500 && err.code) return res.status(err.statusCode).json({ error: err.message, code: err.code, ...tap });
  logger.error('crewDay.route_failed', { where, error: err?.message, stack: err?.stack?.split('\n').slice(1, 4).join(' ').trim(), userId: req.user?.id });
  return res.status(err?.statusCode === 503 ? 503 : 500).json({ error: 'Something went wrong on our side. Please try again.', code: err?.code || 'SERVER_ERROR', ...tap });
}

const answer = (where, fn, status = 200) => async (req, res) => {
  try {
    const body = await fn(req, res);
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
