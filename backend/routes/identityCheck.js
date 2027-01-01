'use strict';

/** A person's own identity check at Stripe (services/personIdentity.js): begun by them, and read again when they come back. Nobody reads anybody else's. */

const express = require('express');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const { identityCheckLimiter, homeIdCheckStatusLimiter } = require('../middleware/rateLimiter');
const logger = require('../utils/logger');
const personIdentity = require('../services/personIdentity');
const taskBooking = require('../services/deals/spend/taskBooking');

const router = express.Router();
const own = (act) => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try { return res.json(await act(req)); } catch (error) {
    if (error instanceof personIdentity.IdentityError) return res.status(error.status).json({ error: error.message, code: error.code });
    logger.error('identity.route_failed', { error: error.message });
    return res.status(503).json({ error: 'Identity checks aren’t available right now. Please try again later.', code: 'IDENTITY_CHECK_UNAVAILABLE' });
  }
};
const startSchema = Joi.object({
  platform: Joi.string().valid('web', 'ios', 'android').default('web'),
  back: Joi.alternatives().try(Joi.object({ deal_id: Joi.string().uuid().required() }), Joi.object({ page: Joi.string().valid('find_work').required() })).allow(null).default(null),
});
router.post('/', verifyToken, identityCheckLimiter, validate(startSchema), own(async (req) => {
  // Only for who lets Pantopus book, or is booked by it: while that is off for everybody, nothing is begun at Stripe.
  if (!(await taskBooking.asksWhatWasRead())) throw new personIdentity.IdentityError('IDENTITY_CHECK_UNAVAILABLE');
  return personIdentity.start({ userId: req.user.id, platform: req.body.platform, back: req.body.back });
}));
// The pages ask again every few seconds while Stripe is checking: counted apart, so that reading never uses up the tries.
router.get('/', verifyToken, homeIdCheckStatusLimiter, own(async (req) => ({ need: await personIdentity.need(req.user.id) })));

module.exports = router;
