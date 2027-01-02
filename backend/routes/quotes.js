'use strict';

/**
 * Quotes in chat (Wave C). The rules are in services/quotes/quotes.js; the card in services/quotes/quoteCards.js.
 *
 *   The business, mounted at /api/businesses before the business profile router (actingForBusiness)
 *     POST /:businessId/quotes/preview              what the customer pays and the business gets (quotes.manage)
 *     POST /:businessId/quotes                      send a quote, or change one with replaces_quote_id (quotes.manage)
 *     GET  /:businessId/quotes?status=&cursor=      its quotes (quotes.manage or finance.view)
 *     POST /:businessId/quotes/:quoteId/withdraw    take it back, or call off an accepted job, its deposit refunded first
 *                                                   (quotes.manage; with a paid deposit or a bill out, finance.manage too)
 *     POST /:businessId/quotes/:quoteId/bill/preview  the final bill, priced (finance.manage)
 *     POST /:businessId/quotes/:quoteId/bill        send the final bill (finance.manage)
 *     POST /:businessId/quotes/:quoteId/done        nothing is left to pay (quotes.manage)
 *     POST /:businessId/quotes/:quoteId/visit       book the job's visit at a time the business picks (quotes.manage)
 *
 *   Either side, mounted at /api/quotes
 *     GET  /mine?status=&cursor=&limit=             the signed-in customer's quotes from every business
 *     GET  /:quoteId                                the whole quote
 *     GET  /:quoteId/pdf                            the same on paper
 *     POST /:quoteId/accept { expected_total_cents }  the customer accepts; with a deposit, the invoice to pay
 *     POST /:quoteId/decline { reason? }            the customer says no
 *     POST /:quoteId/cancel                         the customer calls off a job whose visit was unscheduled
 *     POST /:quoteId/visit-address { address }      the customer says where a visit to them is
 */

const express = require('express');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const { financialWriteLimiter, contentCreationLimiter } = require('../middleware/rateLimiter');
const logger = require('../utils/logger');
const { actingForBusiness } = require('../services/businessActing');
const { isStripeFault } = require('../services/businessMoney/shared');
const quotes = require('../services/quotes/quotes');

const businessRouter = express.Router();
const router = express.Router();

/** A refusal carries its status, code and message (safe to show); about a quote that moved on, its card as it is now. */
async function sendError(req, res, err, side, fallback) {
  if (err?.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: "Couldn't check this right now. Please try again.", code: err.code });
  if (err?.statusCode && (err.statusCode < 500 || err.statusCode === 503) && !isStripeFault(err)) {
    const card = err.quoteId && err.statusCode === 409 ? await quotes.cardFor(err.quoteId, req.user.id, side).catch(() => null) : null;
    return res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.field ? { field: err.field } : {}), ...(card ? { card } : {}),
      ...(err.support_url ? { support_url: err.support_url } : {}) });
  }
  logger.error(fallback, { error: err?.message });
  return res.status(500).json({ error: `${fallback}. Please try again.`, code: 'INTERNAL_ERROR' });
}

/** actingForBusiness with any one of these permissions; sends the refusal and answers null when it is one. */
async function actingFor(req, res, ...permissions) {
  let acting;
  for (const permission of permissions) {
    acting = await actingForBusiness({ businessUserId: req.params.businessId, actorUserId: req.user.id, permission });
    if (acting.ok) return acting;
    if (acting.code !== 'not_allowed') break;
  }
  res.status(acting.status).json({ error: acting.error, code: acting.code });
  return null;
}

const line = (min) => Joi.object({
  description: min > 0 ? Joi.string().trim().max(255).required() : Joi.string().max(255).allow('').optional(),
  amount_cents: Joi.number().integer().min(min).max(2_500_000).required(),
  quantity: Joi.number().integer().min(1).max(10_000).default(1),
});
const cents = Joi.number().integer().min(0).max(2_500_000);

const previewSchema = Joi.object({
  customer_user_id: Joi.string().uuid().allow(null).optional(),
  line_items: Joi.array().items(line(0)).max(20).default([]),
  tax_cents: cents.default(0),
  deposit_cents: cents.default(0),
});

const sendSchema = Joi.object({
  customer_user_id: Joi.string().uuid().required(),
  client_request_id: Joi.string().uuid().required(),
  title: Joi.string().max(120).allow('', null).optional(),
  line_items: Joi.array().items(line(1)).min(1).max(20).required(),
  tax_cents: cents.optional(),
  deposit_cents: cents.optional(),
  start_at: Joi.date().iso().allow(null).optional(),
  duration_min: Joi.number().integer().min(15).max(10_080).allow(null).optional(),
  note: Joi.string().max(1000).allow('', null).optional(),
  // A day ("2026-12-22") or a time on it; kept as sent, since a day means the business's own.
  expires_at: Joi.string().max(40).allow(null, '').optional(),
  catalog_item_id: Joi.string().uuid().allow(null).optional(),
  replaces_quote_id: Joi.string().uuid().allow(null).optional(),
  // What the form showed the business, for a changed quote that answers a task. Left out, it isn't compared.
  fee_basis: Joi.string().valid('pantopus', 'own').optional(),
});

const billFields = {
  extra_lines: Joi.array().items(line(1)).max(20).default([]),
  tax_cents: cents.allow(null).optional(),
  tips_on: Joi.boolean().allow(null).optional(),
  due_date: Joi.date().iso().allow(null).optional(),
  memo: Joi.string().max(1000).allow('', null).optional(),
};

// ============ THE BUSINESS'S SIDE ============

businessRouter.post('/:businessId/quotes/preview', verifyToken, validate(previewSchema), async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'quotes.manage'))) return;
    res.json(await quotes.preview(req.params.businessId, req.body));
  } catch (err) {
    await sendError(req, res, err, 'business', "Couldn't price this quote");
  }
});

businessRouter.post('/:businessId/quotes', verifyToken, contentCreationLimiter, validate(sendSchema), async (req, res) => {
  try {
    const acting = await actingFor(req, res, 'quotes.manage');
    if (!acting) return;
    const { quote, made } = await quotes.send({
      businessId: req.params.businessId, businessName: acting.business.name || acting.business.username, actorId: req.user.id, body: req.body,
    });
    res.status(made ? 201 : 200).json({ card: await quotes.cardFor(quote.id, req.user.id, 'business'), room_id: quote.room_id, message_id: quote.id });
  } catch (err) {
    await sendError(req, res, err, 'business', "Couldn't send this quote");
  }
});

businessRouter.get('/:businessId/quotes', verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'quotes.manage', 'finance.view'))) return;
    res.set('Cache-Control', 'private, no-store');
    res.json(await quotes.list(req.params.businessId, req.user.id, { status: req.query.status, cursor: req.query.cursor, limit: req.query.limit }));
  } catch (err) {
    await sendError(req, res, err, 'business', "Couldn't load the quotes");
  }
});

businessRouter.post('/:businessId/quotes/:quoteId/withdraw', verifyToken, validate(Joi.object({ expected_state: Joi.string().max(20).optional() })), async (req, res) => {
  try {
    const acting = await actingFor(req, res, 'quotes.manage');
    if (!acting) return;
    await quotes.withdraw({ businessId: req.params.businessId, businessName: acting.business.name || acting.business.username, quoteId: req.params.quoteId, actorId: req.user.id, expectedState: req.body.expected_state });
    res.json({ card: await quotes.cardFor(req.params.quoteId, req.user.id, 'business') });
  } catch (err) {
    await sendError(req, res, err, 'business', "Couldn't withdraw this quote");
  }
});

businessRouter.post('/:businessId/quotes/:quoteId/bill/preview', verifyToken, validate(Joi.object({ ...billFields, client_request_id: Joi.string().uuid().optional() })), async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'finance.manage'))) return;
    res.json(await quotes.billPreview({ businessId: req.params.businessId, quoteId: req.params.quoteId, actorId: req.user.id, body: req.body }));
  } catch (err) {
    await sendError(req, res, err, 'business', "Couldn't price this bill");
  }
});

businessRouter.post('/:businessId/quotes/:quoteId/bill', verifyToken, financialWriteLimiter,
  validate(Joi.object({ ...billFields, client_request_id: Joi.string().uuid().required() })), async (req, res) => {
    try {
      if (!(await actingFor(req, res, 'finance.manage'))) return;
      const { invoiceId, made } = await quotes.bill({ businessId: req.params.businessId, quoteId: req.params.quoteId, actorId: req.user.id, body: req.body });
      res.status(made ? 201 : 200).json({ card: await quotes.cardFor(req.params.quoteId, req.user.id, 'business'), invoice_id: invoiceId });
    } catch (err) {
      await sendError(req, res, err, 'business', "Couldn't send this bill");
    }
  });

businessRouter.post('/:businessId/quotes/:quoteId/done', verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'quotes.manage'))) return;
    await quotes.markDone({ businessId: req.params.businessId, quoteId: req.params.quoteId, actorId: req.user.id });
    res.json({ card: await quotes.cardFor(req.params.quoteId, req.user.id, 'business') });
  } catch (err) {
    await sendError(req, res, err, 'business', "Couldn't change this quote");
  }
});

businessRouter.post('/:businessId/quotes/:quoteId/visit', verifyToken, contentCreationLimiter, validate(Joi.object({
  start_at: Joi.date().iso().required(),
  duration_min: Joi.number().integer().min(15).max(10_080).allow(null).optional(),
  client_request_id: Joi.string().uuid().required(),
})), async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'quotes.manage'))) return;
    const { bookingId, made } = await quotes.bookVisitFor({ businessId: req.params.businessId, quoteId: req.params.quoteId, actorId: req.user.id, body: req.body });
    res.status(made ? 201 : 200).json({ card: await quotes.cardFor(req.params.quoteId, req.user.id, 'business'), booking_id: bookingId });
  } catch (err) {
    await sendError(req, res, err, 'business', "Couldn't book this visit");
  }
});

// ============ EITHER SIDE ============

router.get('/mine', verifyToken, async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await quotes.listMine(req.user.id, { status: req.query.status, cursor: req.query.cursor, limit: req.query.limit }));
  } catch (err) {
    await sendError(req, res, err, 'customer', "Couldn't load your quotes");
  }
});

router.get('/:quoteId/pdf', verifyToken, async (req, res) => {
  const receipts = require('../services/receipts/receiptAccess');
  try {
    const detail = await quotes.detail(req.params.quoteId, req.user.id);
    await receipts.send(req, res, await require('../services/receipts/receiptData').documentForQuote(detail));
  } catch (err) {
    receipts.sendError(res, err);
  }
});

router.get('/:quoteId', verifyToken, async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await quotes.detail(req.params.quoteId, req.user.id));
  } catch (err) {
    await sendError(req, res, err, 'customer', "Couldn't load this quote");
  }
});

router.post('/:quoteId/accept', verifyToken, financialWriteLimiter, validate(Joi.object({ expected_total_cents: cents.required() })), async (req, res) => {
  try {
    const pay = await quotes.accept({ quoteId: req.params.quoteId, customerId: req.user.id, expectedTotalCents: req.body.expected_total_cents });
    res.json({ card: await quotes.cardFor(req.params.quoteId, req.user.id, 'customer'), pay });
  } catch (err) {
    await sendError(req, res, err, 'customer', "Couldn't accept this quote");
  }
});

router.post('/:quoteId/decline', verifyToken, validate(Joi.object({ reason: Joi.string().max(300).allow('', null).optional() })), async (req, res) => {
  try {
    await quotes.decline({ quoteId: req.params.quoteId, customerId: req.user.id, reason: req.body.reason });
    res.json({ card: await quotes.cardFor(req.params.quoteId, req.user.id, 'customer') });
  } catch (err) {
    await sendError(req, res, err, 'customer', "Couldn't decline this quote");
  }
});

router.post('/:quoteId/cancel', verifyToken, financialWriteLimiter, async (req, res) => {
  try {
    await quotes.customerCancel({ quoteId: req.params.quoteId, customerId: req.user.id });
    res.json({ card: await quotes.cardFor(req.params.quoteId, req.user.id, 'customer') });
  } catch (err) {
    await sendError(req, res, err, 'customer', "Couldn't cancel this job");
  }
});

// The address is checked by the service, not by Joi, whose refusals are logged with what was typed.
router.post('/:quoteId/visit-address', verifyToken, financialWriteLimiter, async (req, res) => {
  try {
    const address = typeof req.body?.address === 'string' ? req.body.address : '';
    await quotes.setVisitAddress({ quoteId: req.params.quoteId, customerId: req.user.id, address });
    res.set('Cache-Control', 'private, no-store');
    res.json(await quotes.detail(req.params.quoteId, req.user.id));
  } catch (err) {
    await sendError(req, res, err, 'customer', "Couldn't save your address");
  }
});

module.exports = { router, businessRouter };
