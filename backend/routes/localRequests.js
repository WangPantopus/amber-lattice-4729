'use strict';

/**
 * Local requests (services/gig/localRequests.js), mounted at /api/businesses before the business profile router.
 * Switch business_task_leads: everything answers 404 while it is off for the signed-in person. Everything needs
 * quotes.manage, since it is about work to quote for.
 *
 *   GET  /:businessId/local-requests                        what the business chose, and what it can choose
 *   PUT  /:businessId/local-requests                        save it, on or off
 *   POST /:businessId/local-requests/pause { until }        tomorrow | monday | open; null starts again
 *   GET  /:businessId/local-requests/open                   the tasks shown to it that it can still answer
 *   POST /:businessId/local-requests/:gigId/quote/preview   what the customer pays and the business gets
 *   POST /:businessId/local-requests/:gigId/quote           its quote, once for a task
 *   POST /:businessId/local-requests/:gigId/pass { reason? } takes it off the list; nobody is told
 */

const express = require('express');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const requireFeatureFlag = require('../middleware/requireFeatureFlag');
const { contentCreationLimiter } = require('../middleware/rateLimiter');
const { actingForBusiness } = require('../services/businessActing');
const { isStripeFault } = require('../services/businessMoney/shared');
const local = require('../services/gig/localRequests');
const logger = require('../utils/logger');

const router = express.Router();
const PATH = '/:businessId/local-requests';
const on = [verifyToken, requireFeatureFlag(local.FLAG)];

/** Runs `work` for a person who may quote for this business; sends its answer, or the refusal. */
const route = (fallback, work) => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const acting = await actingForBusiness({ businessUserId: req.params.businessId, actorUserId: req.user.id, permission: local.PERMISSION });
    if (!acting.ok) return res.status(acting.status).json({ error: acting.error, code: acting.code });
    return res.json(await work(req, acting, res));
  } catch (err) {
    if (err?.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: "Couldn't check this right now. Please try again.", code: err.code });
    if (err?.statusCode && (err.statusCode < 500 || err.statusCode === 503) && !isStripeFault(err)) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.field ? { field: err.field } : {}), ...(err.kind ? { kind: err.kind } : {}) });
    }
    logger.error(fallback, { error: err?.message });
    return res.status(500).json({ error: `${fallback}. Please try again.`, code: 'INTERNAL_ERROR' });
  }
};

const revision = Joi.number().integer().min(0).max(2_000_000_000).required();
const cents = Joi.number().integer().min(0).max(2_500_000);
const line = (min) => Joi.object({
  description: min > 0 ? Joi.string().trim().max(255).required() : Joi.string().max(255).allow('').optional(),
  amount_cents: Joi.number().integer().min(min).max(2_500_000).required(),
  quantity: Joi.number().integer().min(1).max(10_000).default(1),
});

const saveSchema = Joi.object({
  expected_revision: revision,
  on: Joi.boolean().required(),
  kinds: Joi.array().items(Joi.string().max(40)).max(40).required(),
  radius_miles: Joi.number().valid(...local.RADII).required(),
  per_day: Joi.number().integer().min(1).max(local.PER_DAY).required(),
  min_job_cents: Joi.number().integer().min(0).max(1_000_000).allow(null).required(),
});
const pauseSchema = Joi.object({ expected_revision: revision, until: Joi.string().valid(...local.PAUSES).allow(null).required() });
const previewSchema = Joi.object({ line_items: Joi.array().items(line(0)).max(20).default([]), tax_cents: cents.default(0), deposit_cents: cents.default(0) });
// As a quote in a conversation (routes/quotes.js), without who it is for: the server knows, and doesn't say.
const quoteSchema = Joi.object({
  fee_basis: Joi.string().valid('pantopus', 'own').required(),
  title: Joi.string().max(120).allow('', null).optional(),
  line_items: Joi.array().items(line(1)).min(1).max(20).required(),
  tax_cents: cents.optional(),
  deposit_cents: cents.optional(),
  start_at: Joi.date().iso().allow(null).optional(),
  duration_min: Joi.number().integer().min(15).max(10_080).allow(null).optional(),
  note: Joi.string().max(1000).allow('', null).optional(),
  expires_at: Joi.string().max(40).allow(null, '').optional(),
});
const passSchema = Joi.object({ reason: Joi.string().valid(...Object.keys(local.PASS_REASONS)).allow(null).optional() });

router.get(PATH, ...on, route("Couldn't load your local requests", (req) => local.view(req.params.businessId)));
router.put(PATH, ...on, validate(saveSchema), route("Couldn't save your local requests", (req) => local.save(req.params.businessId, req.user.id, req.body)));
router.post(`${PATH}/pause`, ...on, validate(pauseSchema), route("Couldn't change this", (req) => local.pause(req.params.businessId, req.user.id, req.body)));
router.get(`${PATH}/open`, ...on, route("Couldn't load your local requests", (req) => local.list(req.params.businessId)));
router.post(`${PATH}/:gigId/quote/preview`, ...on, validate(previewSchema), route("Couldn't price this quote", (req) => (
  local.preview(req.params.businessId, req.user.id, req.params.gigId, req.body))));
router.post(`${PATH}/:gigId/quote`, ...on, contentCreationLimiter, validate(quoteSchema), route("Couldn't send this quote", async (req, acting, res) => {
  const { quote, made } = await local.quote({
    businessId: req.params.businessId, businessName: acting.business.name || acting.business.username,
    actorId: req.user.id, gigId: req.params.gigId, body: req.body,
  });
  res.status(made ? 201 : 200);
  return { card: await require('../services/quotes/quotes').cardFor(quote.id, req.user.id, 'business'), room_id: quote.room_id, message_id: quote.id };
}));
router.post(`${PATH}/:gigId/pass`, ...on, validate(passSchema), route("Couldn't pass on this", async (req) => {
  await local.pass(req.params.businessId, req.params.gigId, req.body.reason || null);
  return { passed: true };
}));

module.exports = router;
