'use strict';

/**
 * The money loop (December 3), mounted at /api/money. A person's side of paying and being paid, in one place:
 *
 *   GET  /to-pay                  how many requests the signed-in person owes now (the side menu's "To pay" count)
 *   GET  /cards/:invoiceId        the live money card of an invoice or request, for one of its two parties
 *   GET  /emails/stop?i=&s=       the email's stop link: no more invoice or request emails from that sender (no sign-in)
 *   POST /emails/stop?i=&s=       the same, as the mail app's one-click unsubscribe
 *
 *   Pay a person (services/moneyRequests.js)
 *   GET  /people/:userId          what a one-to-one chat may offer: "Request money", "Pay", and why not
 *   POST /requests/quote          { amount_cents }: what the asker gets (2% plus the card fee); nothing saved
 *   POST /requests                { to_user_id, amount_cents, what_for, client_request_id }: ask a person for money
 *   POST /pay                     { to_user_id, amount_cents, what_for, client_request_id }: pay a person now (the sheet)
 *   POST /requests/:id/decline    the payer says no
 *   POST /requests/:id/cancel     the asker takes it back while unpaid
 *   POST /requests/:id/refund     { client_request_id }: the person paid gives it all back, until the payout
 *   POST /adult-confirm           "I'm 18 or older", once
 *
 * The rules and shapes are in the build's contract; services/moneyCards.js reads and writes the card.
 */

const express = require('express');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const { financialWriteLimiter } = require('../middleware/rateLimiter');
const moneyRequests = require('../services/moneyRequests');
const logger = require('../utils/logger');
const supabaseAdmin = require('../config/supabaseAdmin');
const moneyCards = require('../services/moneyCards');
const { isStripeFault } = require('../services/businessMoney/shared');
const moneyEmails = require('../services/moneyEmails');
const { actingForBusiness } = require('../services/businessActing');

const router = express.Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.get('/to-pay', verifyToken, async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json({ count: await moneyCards.toPayCount(req.user.id) });
  } catch (err) {
    logger.warn('money.to_pay_count_failed', { error: err.message });
    res.status(503).json({ error: "Couldn't count what you owe right now.", code: 'UNAVAILABLE' });
  }
});

/** The identities the viewer may see this invoice's card as: themselves, and the business when they act for it. */
async function viewerIdentities(invoiceId, userId) {
  const ids = [userId];
  const { data: invoice } = await supabaseAdmin.from('BusinessInvoice').select('business_user_id').eq('id', invoiceId).maybeSingle();
  const businessId = invoice?.business_user_id;
  if (businessId && String(businessId) !== String(userId)) {
    const acting = await actingForBusiness({ businessUserId: businessId, actorUserId: userId, permission: null });
    if (acting.ok) ids.push(businessId);
  }
  return ids;
}

router.get('/cards/:invoiceId', verifyToken, async (req, res) => {
  try {
    const { invoiceId } = req.params;
    if (!UUID.test(String(invoiceId))) return res.status(404).json({ error: 'Request not found.', code: 'NOT_FOUND' });
    const card = await moneyCards.cardForViewer(invoiceId, await viewerIdentities(invoiceId, req.user.id));
    if (!card) return res.status(404).json({ error: 'Request not found.', code: 'NOT_FOUND' });
    res.set('Cache-Control', 'private, no-store');
    res.json({ card });
  } catch (err) {
    logger.warn('money.card_failed', { error: err.message });
    res.status(503).json({ error: "Couldn't load this right now. Please try again.", code: 'UNAVAILABLE' });
  }
});

function stopPage(text) {
  const safe = String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<meta name="robots" content="noindex"><title>Pantopus</title></head>`
    + `<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f9fafb;margin:0">`
    + `<div style="max-width:440px;margin:80px auto;background:#fff;border-radius:16px;padding:32px;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.1)">`
    + `<p style="color:#111827;font-size:16px;line-height:1.5;margin:0">${safe}</p></div></body></html>`;
}

async function stopEmails(req, res) {
  try {
    const name = await moneyEmails.stopEmails(req.query.i, req.query.s);
    res.set('Cache-Control', 'no-store');
    if (!name) return res.status(404).type('html').send(stopPage('This link has expired or is not right.'));
    return res.type('html').send(stopPage(`Done. You won't get emails about invoices or requests from ${name}. They still show under To pay in Pantopus.`));
  } catch (err) {
    logger.warn('money.email_stop_failed', { error: err.message });
    return res.status(503).type('html').send(stopPage("That didn't work. Please try the link again in a moment."));
  }
}
router.get('/emails/stop', stopEmails);
router.post('/emails/stop', stopEmails);

// ============ PAY A PERSON ============

/** Errors from the money services carry their status, code and message (safe to show). */
function sendError(res, err, fallback, logLine) {
  if (err?.statusCode && err.statusCode < 500 && !isStripeFault(err)) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.field ? { field: err.field } : {}),
      ...(err.setup_path ? { setup_path: err.setup_path } : {}), ...(err.business_path ? { business_path: err.business_path } : {}),
      ...(err.quote ? { quote: err.quote } : {}) });
  }
  if (err?.statusCode === 503 && !isStripeFault(err)) return res.status(503).json({ error: err.message, code: err.code || 'UNAVAILABLE' });
  if (err?.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: "Couldn't check this right now. Please try again.", code: err.code });
  logger.error(logLine, { error: err?.message });
  return res.status(500).json({ error: fallback, code: 'INTERNAL_ERROR' });
}

router.get('/people/:userId', verifyToken, async (req, res) => {
  try {
    if (!UUID.test(String(req.params.userId))) return res.status(404).json({ error: 'Person not found.', code: 'NOT_FOUND' });
    res.set('Cache-Control', 'private, no-store');
    res.json(await moneyRequests.eligibility(req.user.id, req.params.userId));
  } catch (err) {
    sendError(res, err, "Couldn't check this right now. Please try again.", 'Money eligibility error');
  }
});

router.post('/requests/quote', verifyToken, validate(Joi.object({ amount_cents: Joi.number().integer().required() })), async (req, res) => {
  try {
    res.json({ quote: await moneyRequests.requestQuote(req.user.id, req.body.amount_cents) });
  } catch (err) {
    sendError(res, err, 'Failed to price this request', 'Money request quote error');
  }
});

const sendSchema = Joi.object({
  to_user_id: Joi.string().uuid().required(),
  amount_cents: Joi.number().integer().required(),
  what_for: Joi.string().max(500).allow('').required(),
  client_request_id: Joi.string().uuid().required(),
  payment_method_id: Joi.string().max(255).allow(null, ''),
});

router.post('/requests', verifyToken, financialWriteLimiter, validate(sendSchema), async (req, res) => {
  try {
    const made = await moneyRequests.createRequest({
      askerId: req.user.id, payerId: req.body.to_user_id, amountCents: req.body.amount_cents,
      whatFor: req.body.what_for, clientRequestId: req.body.client_request_id,
    });
    const card = await moneyCards.cardForViewer(made.invoice.id, [req.user.id]);
    res.status(made.made ? 201 : 200).json({ invoice_id: made.invoice.id, card, room_id: made.roomId });
  } catch (err) {
    sendError(res, err, 'Failed to send this request', 'Money request create error');
  }
});

router.post('/pay', verifyToken, financialWriteLimiter, validate(sendSchema), async (req, res) => {
  try {
    res.json(await moneyRequests.startPay({
      payerId: req.user.id, payeeId: req.body.to_user_id, amountCents: req.body.amount_cents,
      whatFor: req.body.what_for, clientRequestId: req.body.client_request_id, paymentMethodId: req.body.payment_method_id || null,
    }));
  } catch (err) {
    sendError(res, err, 'Failed to start this payment', 'Money pay start error');
  }
});

for (const [path, as] of [['decline', 'payer'], ['cancel', 'asker']]) {
  router.post(`/requests/:invoiceId/${path}`, verifyToken, financialWriteLimiter, async (req, res) => {
    try {
      const closed = await moneyRequests.closeRequest({ invoiceId: req.params.invoiceId, userId: req.user.id, as });
      res.json({ card: await moneyCards.cardForViewer(closed.id, [req.user.id]) });
    } catch (err) {
      sendError(res, err, 'Failed to change this request', `Money request ${path} error`);
    }
  });
}

router.post('/requests/:invoiceId/refund', verifyToken, financialWriteLimiter,
  validate(Joi.object({ client_request_id: Joi.string().uuid().required() })), async (req, res) => {
    try {
      const row = await moneyRequests.refundRequest({
        invoiceId: req.params.invoiceId, userId: req.user.id, clientRequestId: req.body.client_request_id,
      });
      res.json({ card: await moneyCards.cardForViewer(row.id, [req.user.id]) });
    } catch (err) {
      sendError(res, err, 'Failed to refund this payment', 'Money request refund error');
    }
  });

router.post('/adult-confirm', verifyToken, async (req, res) => {
  try {
    res.json(await moneyRequests.confirmAdult(req.user.id));
  } catch (err) {
    sendError(res, err, "Couldn't save this right now. Please try again.", 'Money adult confirm error');
  }
});

module.exports = router;
