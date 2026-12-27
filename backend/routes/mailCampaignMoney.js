'use strict';

/**
 * A mail campaign's money (Wave E, E-PR4), mounted at /api/businesses before the business profile router. All of it
 * answers 404 MAIL_CAMPAIGNS_UNAVAILABLE while the `business_mail_campaigns` switch is off for the caller.
 * (Drafts, the reach estimate and the list are routes/mailCampaigns.js.)
 *
 *   POST /:businessId/mail-campaigns/:campaignId/fund             ads.manage, a verified business
 *        { client_request_id }  → the payment sheet for the campaign's budget (one PaymentIntent per campaign)
 *   POST /:businessId/mail-campaigns/:campaignId/confirm-funding  ads.manage
 *        the sheet closed: funded once Stripe says so (the payment_intent.succeeded webhook does the same)
 *   POST /:businessId/mail-campaigns/:campaignId/pause | resume | end   ads.manage
 *   GET  /:businessId/mail-campaigns/:campaignId/metrics          ads.view
 *        the aggregate funnel (cells under 10 withheld), the budget, ROAS and the paper comparison; and `page`, the whole
 *        results page written for the apps to draw (campaignMoney/resultsPage). ?compare=<id>,<id> chooses what it is put beside
 */

const express = require('express');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const { actingForBusiness, audit } = require('../services/businessActing');
const { financialWriteLimiter } = require('../middleware/rateLimiter');
const shared = require('../services/campaignMoney/shared');
const funding = require('../services/campaignMoney/funding');
const settlement = require('../services/campaignMoney/settlement');
const metrics = require('../services/campaignMoney/metrics');

const router = express.Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = '/:businessId/mail-campaigns/:campaignId';

function sendError(res, err, fallback, logLine) {
  const stripeFault = typeof err?.type === 'string' && err.type.startsWith('Stripe');
  if (err?.statusCode && err.statusCode < 500 && !stripeFault) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.campaign ? { campaign: view(err.campaign) } : {}) });
  }
  if (err?.statusCode === 503 && !stripeFault) return res.status(503).json({ error: err.message, code: err.code || 'UNAVAILABLE' });
  logger.error(logLine, { error: err?.message });
  return res.status(500).json({ error: fallback, code: 'INTERNAL_ERROR' });
}

/** A campaign as these routes answer it: its state and money, nothing about who read it. */
function view(campaign) {
  return {
    id: campaign.id,
    status: campaign.status,
    budget_total_cents: Number(campaign.budget_total_cents || 0),
    price_per_read_cents: campaign.price_per_read_cents,
    reads: funding.slotsOf(campaign),
    starts_at: campaign.starts_at || null,
    ends_at: campaign.ends_at || null,
    funded_at: campaign.funded_at || null,
  };
}

/** The switch, the caller's permission on the business, and the business's own campaign; null after answering. */
async function open(req, res, permission, { needsVerified = false } = {}) {
  if (!(await shared.campaignsOn(req.user))) {
    res.status(404).json({ error: 'Not found', code: 'MAIL_CAMPAIGNS_UNAVAILABLE' });
    return null;
  }
  const acting = await actingForBusiness({
    businessUserId: req.params.businessId, actorUserId: req.user.id, permission, needsVerified,
  });
  if (!acting.ok) {
    res.status(acting.status).json({ error: acting.error, code: acting.code });
    return null;
  }
  const campaign = UUID.test(req.params.campaignId) ? await shared.loadCampaign(req.params.campaignId) : null;
  if (!campaign || campaign.business_user_id !== acting.business.id) {
    res.status(404).json({ error: "That campaign isn't here.", code: 'CAMPAIGN_NOT_FOUND' });
    return null;
  }
  return { acting, campaign };
}

const fundSchema = Joi.object({ client_request_id: Joi.string().trim().min(8).max(64).pattern(/^[A-Za-z0-9_-]+$/).required() });

router.post(`${BASE}/fund`, verifyToken, financialWriteLimiter, validate(fundSchema), async (req, res) => {
  try {
    const ctx = await open(req, res, 'ads.manage', { needsVerified: true });
    if (!ctx) return undefined;
    const sheet = await funding.fund({
      campaign: ctx.campaign, businessId: ctx.acting.business.id, clientRequestId: req.body.client_request_id,
    });
    audit({ businessUserId: ctx.acting.business.id, actorUserId: req.user.id, action: 'mail_campaign.fund_started',
      targetType: 'AdCampaign', targetId: ctx.campaign.id, metadata: { amount_cents: sheet.amount_cents } });
    return res.json(sheet);
  } catch (err) {
    return sendError(res, err, "We couldn't start the payment. Please try again.", 'mailCampaignMoney.fund_failed');
  }
});

router.post(`${BASE}/confirm-funding`, verifyToken, financialWriteLimiter, async (req, res) => {
  try {
    const ctx = await open(req, res, 'ads.manage');
    if (!ctx) return undefined;
    const result = await funding.confirmFunding(ctx.campaign.id);
    if (result.funding === 'funded' && !ctx.campaign.funded_at) {
      audit({ businessUserId: ctx.acting.business.id, actorUserId: req.user.id, action: 'mail_campaign.funded',
        targetType: 'AdCampaign', targetId: ctx.campaign.id, metadata: { amount_cents: Number(result.campaign.budget_total_cents) } });
    }
    return res.status(result.funding === 'processing' ? 202 : 200).json({
      campaign: view(result.campaign),
      funding: result.funding,
      review: result.review || null,
      refunded: result.review === 'rejected',
    });
  } catch (err) {
    return sendError(res, err, "We couldn't confirm the payment. Please try again.", 'mailCampaignMoney.confirm_failed');
  }
});

for (const [verb, run] of [['pause', settlement.pause], ['resume', settlement.resume], ['end', settlement.end]]) {
  router.post(`${BASE}/${verb}`, verifyToken, async (req, res) => {
    try {
      const ctx = await open(req, res, 'ads.manage');
      if (!ctx) return undefined;
      const campaign = await run(ctx.campaign);
      if (campaign.status !== ctx.campaign.status) {
        audit({ businessUserId: ctx.acting.business.id, actorUserId: req.user.id, action: `mail_campaign.${verb}`,
          targetType: 'AdCampaign', targetId: campaign.id, metadata: { from: ctx.campaign.status, to: campaign.status } });
      }
      const budget = campaign.funded_at ? await metrics.budgetOf(campaign) : null;
      // After "end": what goes back to the card once the 48-hour review of the last reads has passed, and the $1.00
      // the refund floor keeps when an untouched campaign is ended within the hour (one such refund is free per 30 days).
      let refund = null;
      if (verb === 'end' && budget) {
        const terms = await settlement.untouchedRefundTerms(campaign, budget.remaining_cents, 'campaign_closed', new Date());
        const net = budget.remaining_cents - terms.fee_cents;
        refund = { estimated_cents: net, estimated_text: shared.money(net), fee_cents: terms.fee_cents,
          after: new Date(new Date(campaign.ends_at || Date.now()).getTime() + shared.CLEARING_MS).toISOString() };
      }
      return res.json({ campaign: view(campaign), refund });
    } catch (err) {
      return sendError(res, err, "We couldn't change the campaign. Please try again.", `mailCampaignMoney.${verb}_failed`);
    }
  });
}

router.get(`${BASE}/metrics`, verifyToken, async (req, res) => {
  try {
    const ctx = await open(req, res, 'ads.view');
    if (!ctx) return undefined;
    res.set('Cache-Control', 'private, no-store');
    // ?compare=<id>,<id>: the earlier coupons to put beside this one (an empty value: none).
    const compare = typeof req.query.compare === 'string' ? req.query.compare.split(',').filter((id) => UUID.test(id)).slice(0, 2) : null;
    return res.json(await metrics.metricsFor(ctx.campaign, { withPage: true, compare }));
  } catch (err) {
    return sendError(res, err, "We couldn't load the campaign's numbers. Please try again.", 'mailCampaignMoney.metrics_failed');
  }
});

module.exports = router;
