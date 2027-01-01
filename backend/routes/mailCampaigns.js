'use strict';

/**
 * A business's mail campaigns: drafts and reach (Wave E, E-PR2), mounted at /api/businesses before the business
 * profile router. Everything answers 404 unless `business_mail_campaigns` is on for the signed-in person.
 *
 *   POST  /:businessId/mail-campaigns/estimate-reach   ads.view    the k-anonymous reach card for an audience
 *   GET   /:businessId/mail-campaigns                  ads.view    the business's campaigns, newest first: each with
 *                                                                  `results` (its line in words), and `card` (90 days)
 *   GET   /:businessId/mail-campaigns/totals           ads.view    ?period=90|all: the page of totals, in words
 *   GET   /:businessId/mail-campaigns/order-targets    ads.view    what a coupon's "Order on Pantopus" can open
 *   GET   /:businessId/mail-campaigns/composer-help    ads.view    goals, notice templates and where a button can lead
 *   GET   /:businessId/mail-campaigns/:campaignId/forecast
 *                                                      ads.view    a draft's likely reads and cost, and checks before paying
 *   GET   /:businessId/mail-campaigns/:campaignId      ads.view    one campaign, with `composer` (the composer's
 *                                                                  answers) and its order target as it stands now
 *   POST  /:businessId/mail-campaigns                  ads.manage  a draft (and, for a coupon, its offer)
 *   PATCH /:businessId/mail-campaigns/:campaignId      ads.manage  change a draft; 409 CAMPAIGN_LOCKED once funded
 *   POST  /:businessId/mail-campaigns/:campaignId/draft-again
 *                                                      ads.manage  { change }: a new draft from one that went out
 *   POST  /:businessId/mail-campaigns/:campaignId/remind
 *                                                      ads.manage  a reminder in 3 weeks, instead of sending again now
 *   PATCH /:businessId/mail-campaigns/margin           ads.manage  { margin_pct }: what it keeps of a $100 sale; null forgets
 *   POST  /:businessId/mail-campaigns/:campaignId/send-note
 *                                                      ads.manage  send a free customer note (2 per 30 days)
 *
 * Every route needs a business Pantopus has verified, with a published page (actingForBusiness, needsVerified).
 * Funding, pause, resume, end and metrics are the money work's routes, in their own file.
 */

const express = require('express');
const Joi = require('joi');
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const requireFeatureFlag = require('../middleware/requireFeatureFlag');
const logger = require('../utils/logger');
const { actingForBusiness, audit } = require('../services/businessActing');
const campaigns = require('../services/mailCampaigns/campaigns');
const reach = require('../services/mailCampaigns/reach');
const notes = require('../services/mailCampaigns/notes');
const orderTargets = require('../services/mailCampaigns/orderTargets');
const C = require('../services/mailCampaigns/constants');
const totals = require('../services/campaignMoney/totals');
const forecast = require('../services/mailCampaigns/forecast');

const router = express.Router();
const flagged = requireFeatureFlag(C.FLAG);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const zip = Joi.string().pattern(/^\d{5}$/);
const day = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/);

const audienceFields = {
  audience_mode: Joi.string().valid(...C.AUDIENCE_MODES),
  business_location_id: Joi.string().uuid().allow(null),
  radius_miles: Joi.number().valid(...C.RADIUS_MILES),
  zipcodes: Joi.array().items(zip).max(C.MAX_ZIPCODES),
  audience_segment: Joi.string().valid(...C.AUDIENCE_SEGMENTS),
};

const estimateSchema = Joi.object({
  ...audienceFields,
  audience_mode: audienceFields.audience_mode.required(),
  budget_total_cents: Joi.number().integer().min(C.BUDGET_FLOOR_CENTS).max(C.BUDGET_MAX_CENTS),
});

const creativeSchema = Joi.object({
  headline: Joi.string().trim().max(48),
  subline: Joi.string().trim().max(72).allow('', null),
  body: Joi.string().trim().max(600).allow('', null),
  hero_image_url: Joi.string().uri({ scheme: ['https'] }).max(1000).allow(null),
  fine_print: Joi.string().trim().max(400).allow('', null),
  cta: Joi.object({
    label: Joi.string().trim().max(32).required(),
    url: Joi.string().uri({ scheme: ['https'] }).max(1000).required(),
  }).allow(null),
});

const offerSchema = Joi.object({
  discount_type: Joi.string().valid(...C.DISCOUNT_TYPES),
  // A percentage (1 to 100), or cents for an amount off.
  discount_value: Joi.number().integer().min(1).max(1000000),
  item_label: Joi.string().trim().max(48).allow('', null),
  min_purchase_cents: Joi.number().integer().min(0).max(10000000),
  max_discount_cents: Joi.number().integer().min(1).max(10000000).allow(null),
  redemption_mode: Joi.string().valid(...C.REDEMPTION_MODES),
  code_prefix: Joi.string().uppercase().pattern(/^[A-Z0-9]{2,8}$/).allow(null),
  // What "Order on Pantopus" opens; the coupon work reads it.
  order_target: Joi.object({
    type: Joi.string().valid(...orderTargets.TYPES).required(),
    id: Joi.string().uuid().allow(null),
  }).allow(null),
});

const draftFields = {
  name: Joi.string().trim().max(120),
  goal: Joi.string().valid(...C.GOALS).allow(null),
  // Selling what is left of one item (services/mailCampaigns/remaining.js).
  sell_item_id: Joi.string().uuid().allow(null),
  pause_when_sold_out: Joi.boolean(),
  // The headline that item brought: taken out again, it goes too, and words of their own stay.
  item_headline: Joi.string().trim().max(48).allow(null, ''),
  format: Joi.string().valid(...C.FORMATS),
  ...audienceFields,
  budget_total_cents: Joi.number().integer().min(0).max(C.BUDGET_MAX_CENTS),
  deliver_on: day.allow(null),
  expires_in_days: Joi.number().valid(7, 14, 30),
  expires_on: day.allow(null),
  creative: creativeSchema,
  offer: offerSchema,
};

const createSchema = Joi.object({
  ...draftFields,
  format: draftFields.format.required(),
  audience_mode: draftFields.audience_mode.required(),
  creative: creativeSchema.required(),
  offer: offerSchema.keys({ discount_type: Joi.string().valid(...C.DISCOUNT_TYPES).required() }),
});

const updateSchema = Joi.object(draftFields).min(1);

/** actingForBusiness for this request; sends the refusal and answers null when it is one. */
async function actingFor(req, res, permission) {
  const acting = await actingForBusiness({
    businessUserId: req.params.businessId, actorUserId: req.user.id, permission, needsVerified: true,
  });
  if (!acting.ok) {
    res.status(acting.status).json({ error: acting.error, code: acting.code });
    return null;
  }
  return acting;
}

function sendError(res, err, logLine) {
  if (err instanceof campaigns.CampaignError) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.field ? { field: err.field } : {}) });
  }
  logger.error(logLine, { error: err?.message });
  return res.status(500).json({ error: "Couldn't do that just now. Try again in a moment.", code: 'INTERNAL_ERROR' });
}

router.post('/:businessId/mail-campaigns/estimate-reach', verifyToken, flagged, validate(estimateSchema), async (req, res) => {
  try {
    const acting = await actingFor(req, res, 'ads.view');
    if (!acting) return undefined;
    if (req.body.audience_mode === 'own_customers') {
      return res.json({ estimate: await reach.estimateOwnCustomerReach(acting.business.id) });
    }
    const target = await campaigns.targetFor(acting.business.id, req.body);
    return res.json({
      estimate: await reach.estimateNeighborhoodReach(target, { budget_total_cents: req.body.budget_total_cents ?? null }),
    });
  } catch (err) {
    return sendError(res, err, 'mailCampaigns.estimate_failed');
  }
});

router.get('/:businessId/mail-campaigns', verifyToken, flagged, async (req, res) => {
  try {
    const acting = await actingFor(req, res, 'ads.view');
    if (!acting) return undefined;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const list = await campaigns.listCampaigns(acting.business.id, { limit, offset });
    const { lines, card } = await totals.listed(acting.business.id, list.campaigns.map((c) => c.id), { withCard: offset === 0 });
    return res.json({ ...list, campaigns: list.campaigns.map((c) => ({ ...c, results: lines.get(c.id) || null })), card });
  } catch (err) {
    return sendError(res, err, 'mailCampaigns.list_failed');
  }
});

router.get('/:businessId/mail-campaigns/order-targets', verifyToken, flagged, async (req, res) => {
  try {
    const acting = await actingFor(req, res, 'ads.view');
    if (!acting) return undefined;
    return res.json({ targets: await orderTargets.listTargets(acting.business) });
  } catch (err) {
    return sendError(res, err, 'mailCampaigns.order_targets_failed');
  }
});

router.get('/:businessId/mail-campaigns/totals', verifyToken, flagged, async (req, res) => {
  try {
    const acting = await actingFor(req, res, 'ads.view');
    if (!acting) return undefined;
    return res.json({ page: await totals.pageOf(acting.business.id, req.query.period === 'all' ? 'all' : '90') });
  } catch (err) {
    if (err?.code === 'MAIL_TOTALS_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    return sendError(res, err, 'mailCampaigns.totals_failed');
  }
});

router.get('/:businessId/mail-campaigns/composer-help', verifyToken, flagged, async (req, res) => {
  try {
    const acting = await actingFor(req, res, 'ads.view');
    if (!acting) return undefined;
    return res.json(await forecast.helpFor(acting.business));
  } catch (err) {
    return sendError(res, err, 'mailCampaigns.composer_help_failed');
  }
});

router.get('/:businessId/mail-campaigns/:campaignId/forecast', verifyToken, flagged, async (req, res) => {
  try {
    if (!UUID.test(req.params.campaignId)) return res.status(404).json({ error: "That campaign isn't one of this business's.", code: 'CAMPAIGN_NOT_FOUND' });
    const acting = await actingFor(req, res, 'ads.view');
    if (!acting) return undefined;
    return res.json(await forecast.forecastFor(acting.business, req.params.campaignId));
  } catch (err) {
    return sendError(res, err, 'mailCampaigns.forecast_failed');
  }
});

router.get('/:businessId/mail-campaigns/:campaignId', verifyToken, flagged, async (req, res) => {
  try {
    if (!UUID.test(req.params.campaignId)) return res.status(404).json({ error: "That campaign isn't one of this business's.", code: 'CAMPAIGN_NOT_FOUND' });
    const acting = await actingFor(req, res, 'ads.view');
    if (!acting) return undefined;
    return res.json({ campaign: await campaigns.getCampaign(acting.business, req.params.campaignId) });
  } catch (err) {
    return sendError(res, err, 'mailCampaigns.get_failed');
  }
});

router.post('/:businessId/mail-campaigns', verifyToken, flagged, validate(createSchema), async (req, res) => {
  try {
    const acting = await actingFor(req, res, 'ads.manage');
    if (!acting) return undefined;
    const campaign = await campaigns.createDraft(acting.business, req.user.id, req.body);
    audit({ businessUserId: acting.business.id, actorUserId: req.user.id, action: 'mail_campaign.create',
      targetType: 'AdCampaign', targetId: campaign.id, metadata: { format: campaign.format, audience_mode: campaign.audience_mode } });
    return res.status(201).json({ campaign });
  } catch (err) {
    return sendError(res, err, 'mailCampaigns.create_failed');
  }
});

// Before the campaign's own PATCH, whose address it would match.
const marginSchema = Joi.object({ margin_pct: Joi.number().integer().min(1).max(100).allow(null).required() });

router.patch('/:businessId/mail-campaigns/margin', verifyToken, flagged, validate(marginSchema), async (req, res) => {
  try {
    const acting = await actingFor(req, res, 'ads.manage');
    if (!acting) return undefined;
    const { error } = await supabaseAdmin.from('BusinessProfile').update({ default_margin_pct: req.body.margin_pct }).eq('business_user_id', acting.business.id);
    if (error) throw new Error(error.message);
    audit({ businessUserId: acting.business.id, actorUserId: req.user.id, action: 'mail_campaign.margin', targetType: 'BusinessProfile', targetId: acting.business.id });
    return res.json({ margin_pct: req.body.margin_pct });
  } catch (err) {
    return sendError(res, err, 'mailCampaigns.margin_failed');
  }
});

router.patch('/:businessId/mail-campaigns/:campaignId', verifyToken, flagged, validate(updateSchema), async (req, res) => {
  try {
    if (!UUID.test(req.params.campaignId)) return res.status(404).json({ error: "That campaign isn't one of this business's.", code: 'CAMPAIGN_NOT_FOUND' });
    const acting = await actingFor(req, res, 'ads.manage');
    if (!acting) return undefined;
    const campaign = await campaigns.updateDraft(acting.business, req.user.id, req.params.campaignId, req.body);
    audit({ businessUserId: acting.business.id, actorUserId: req.user.id, action: 'mail_campaign.update',
      targetType: 'AdCampaign', targetId: campaign.id });
    return res.json({ campaign });
  } catch (err) {
    return sendError(res, err, 'mailCampaigns.update_failed');
  }
});

const againSchema = Joi.object({ change: Joi.string().valid(...campaigns.AGAIN).required() });

router.post('/:businessId/mail-campaigns/:campaignId/draft-again', verifyToken, flagged, validate(againSchema), async (req, res) => {
  try {
    if (!UUID.test(req.params.campaignId)) return res.status(404).json({ error: "That campaign isn't one of this business's.", code: 'CAMPAIGN_NOT_FOUND' });
    const acting = await actingFor(req, res, 'ads.manage');
    if (!acting) return undefined;
    const made = await campaigns.draftAgain(acting.business, req.user.id, req.params.campaignId, req.body.change);
    audit({ businessUserId: acting.business.id, actorUserId: req.user.id, action: 'mail_campaign.create',
      targetType: 'AdCampaign', targetId: made.campaign.id, metadata: { from: req.params.campaignId, change: req.body.change } });
    return res.status(201).json(made);
  } catch (err) {
    return sendError(res, err, 'mailCampaigns.draft_again_failed');
  }
});

router.post('/:businessId/mail-campaigns/:campaignId/remind', verifyToken, flagged, async (req, res) => {
  try {
    if (!UUID.test(req.params.campaignId)) return res.status(404).json({ error: "That campaign isn't one of this business's.", code: 'CAMPAIGN_NOT_FOUND' });
    const acting = await actingFor(req, res, 'ads.manage');
    if (!acting) return undefined;
    return res.json(await campaigns.remindLater(acting.business.id, req.params.campaignId, req.user.id));
  } catch (err) {
    return sendError(res, err, 'mailCampaigns.remind_failed');
  }
});

router.post('/:businessId/mail-campaigns/:campaignId/send-note', verifyToken, flagged, async (req, res) => {
  try {
    if (!UUID.test(req.params.campaignId)) return res.status(404).json({ error: "That campaign isn't one of this business's.", code: 'CAMPAIGN_NOT_FOUND' });
    const acting = await actingFor(req, res, 'ads.manage');
    if (!acting) return undefined;
    const sent = await notes.sendNote(acting.business, req.params.campaignId);
    audit({ businessUserId: acting.business.id, actorUserId: req.user.id, action: 'mail_campaign.send_note',
      targetType: 'AdCampaign', targetId: sent.campaign.id, metadata: { recipients: sent.recipients } });
    return res.json(sent);
  } catch (err) {
    return sendError(res, err, 'mailCampaigns.send_note_failed');
  }
});

module.exports = router;
