'use strict';

/**
 * The public side of single-use pay-links and the counter QR (Wave A, spec section 4), mounted at /api/pay-links.
 * Every answer is marked noindex: a pay page is a private request, never a search result.
 *
 *   GET  /:token                the pay page's preview (anyone holding the link); signed in, also what they can do
 *   POST /:token/claim          hold the checkout for 10 minutes (signed in)
 *   POST /:token/quote          { tip_cents }: the lines and total for a tip; nothing saved
 *   POST /:token/pay            { tip_cents, expected_total_cents? }: the payment sheet
 *   POST /:token/confirm        the sheet closed: paid once Stripe says so; answers the paid screen
 *   POST /:token/stop-emails    "Don't send me payment requests" (the email's link and one-click header)
 *   GET  /b/:username           the counter page: the business and whether it takes payments here now
 *
 * The counter's own payments start at POST /api/businesses/:businessId/counter-pay (routes/businessMoney.js).
 */

const express = require('express');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const { financialWriteLimiter } = require('../middleware/rateLimiter');
const { isFeatureEnabled } = require('../services/featureFlagService');
const payLinks = require('../services/businessMoney/payLinks');
const invoicePayments = require('../services/businessMoney/invoicePayments');
const { isStripeFault } = require('../services/businessMoney/shared');

const router = express.Router();

router.use((req, res, next) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'no-store');
  next();
});

function sendError(res, err, fallback, logLine) {
  if (err?.statusCode && err.statusCode < 500 && !isStripeFault(err)) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.field ? { field: err.field } : {}),
      ...(err.quote ? { quote: err.quote } : {}),
      // A mail coupon's refusal (Wave E): when it was used, or until when another checkout holds it.
      ...(err.redeemed_at ? { redeemed_at: err.redeemed_at } : {}), ...(err.reserved_until ? { reserved_until: err.reserved_until } : {}) });
  }
  if (err?.statusCode === 503 && !isStripeFault(err)) return res.status(503).json({ error: err.message, code: err.code || 'UNAVAILABLE' });
  logger.error(logLine, { error: err?.message });
  return res.status(500).json({ error: fallback, code: 'INTERNAL_ERROR' });
}

const UNAVAILABLE = { error: "This payment link isn't available.", code: 'unavailable' };

/** The pay-link by its token, for paying: its business must still take pay-link payments. */
async function payableLink(req, res) {
  const invoice = await payLinks.byToken(req.params.token);
  if (!invoice) {
    res.status(404).json(UNAVAILABLE);
    return null;
  }
  if (!(await isFeatureEnabled('business_pay_links', String(invoice.business_user_id)))) {
    res.status(404).json(UNAVAILABLE);
    return null;
  }
  return invoice;
}

router.get('/b/:username', optionalAuth, async (req, res) => {
  try {
    const page = await payLinks.counterPage(req.params.username, req.user || null);
    if (!page) return res.status(404).json({ error: "This business isn't on Pantopus.", code: 'unavailable' });
    res.json(page);
  } catch (err) {
    sendError(res, err, 'Failed to load this page', 'Counter page error');
  }
});

router.get('/:token', optionalAuth, async (req, res) => {
  try {
    const invoice = await payLinks.byToken(req.params.token);
    if (!invoice) return res.status(404).json(UNAVAILABLE);
    const view = await payLinks.preview(invoice, req.user || null);
    if (!view) return res.status(404).json(UNAVAILABLE);
    if (view.status === 'open' && !(await isFeatureEnabled('business_pay_links', String(invoice.business_user_id)))) {
      view.status = 'unavailable';
      delete view.pay;
      delete view.checkout;
    }
    res.json(view);
  } catch (err) {
    sendError(res, err, 'Failed to load this payment link', 'Pay-link preview error');
  }
});

router.post('/:token/claim', verifyToken, financialWriteLimiter, async (req, res) => {
  try {
    const invoice = await payableLink(req, res);
    if (!invoice) return;
    const held = await payLinks.claim(invoice.id, { id: req.user.id });
    res.json({ hold_until: held.checkout_hold_until, preview: await payLinks.preview(held, { id: req.user.id }) });
  } catch (err) {
    sendError(res, err, 'Failed to start this payment', 'Pay-link claim error');
  }
});

const tipSchema = Joi.object({
  tip_cents: Joi.number().integer().min(0).allow(null).default(0),
  expected_total_cents: Joi.number().integer().min(0).allow(null),
  // A clipped mail coupon to take off this payment (Wave E).
  offer_redemption_id: Joi.string().uuid().allow(null),
});

router.post('/:token/quote', verifyToken, validate(tipSchema), async (req, res) => {
  try {
    const invoice = await payableLink(req, res);
    if (!invoice) return;
    if (!['sent', 'viewed', 'overdue'].includes(invoice.status)) return res.status(409).json({ error: 'This is no longer payable.', code: invoice.status });
    const business = await payLinks.publicBusiness(invoice.business_user_id);
    const coupon = await invoicePayments.couponFor(invoice, req.user.id, req.body.offer_redemption_id || null);
    const tip = invoicePayments.checkedTip(invoicePayments.withCoupon(invoice, coupon), req.body.tip_cents);
    res.json({ pay: invoicePayments.quote(invoice, business?.name, { tipCents: tip, coupon }) });
  } catch (err) {
    sendError(res, err, 'Failed to price this payment', 'Pay-link quote error');
  }
});

router.post('/:token/pay', verifyToken, financialWriteLimiter, validate(tipSchema), async (req, res) => {
  try {
    const invoice = await payableLink(req, res);
    if (!invoice) return;
    const viewer = { id: req.user.id };
    // The viewer's hold, made or refreshed now, so it outlasts making the payment.
    const held = await payLinks.claim(invoice.id, viewer);
    const sheet = await invoicePayments.startPayment(held, viewer, {
      tipCents: req.body.tip_cents || 0, expectedTotalCents: req.body.expected_total_cents ?? null,
      offerRedemptionId: req.body.offer_redemption_id || null,
    });
    res.json(sheet);
  } catch (err) {
    sendError(res, err, 'Failed to start this payment', 'Pay-link pay error');
  }
});

router.post('/:token/confirm', verifyToken, financialWriteLimiter, async (req, res) => {
  try {
    const invoice = await payLinks.byToken(req.params.token);
    if (!invoice) return res.status(404).json(UNAVAILABLE);
    const viewerId = req.user.id;
    if (invoice.status === 'paid') {
      if (invoice.recipient_user_id !== viewerId) return res.status(409).json({ error: 'This has already been paid.', code: 'already_paid' });
      return res.json({ paid_screen: await payLinks.paidScreen(invoice) });
    }
    if (invoice.status === 'void') return res.status(410).json({ error: 'This payment request was cancelled by the business.', code: 'void' });
    // Only the payer whose payment it is may confirm it.
    if (!invoice.payment_id) return res.status(400).json({ error: 'No payment was started for this link.', code: 'NO_PAYMENT' });
    const { data: payment } = await require('../config/supabaseAdmin').from('Payment').select('payer_id').eq('id', invoice.payment_id).maybeSingle();
    if (!payment || payment.payer_id !== viewerId) {
      return res.status(409).json({ error: 'Someone else is completing this payment right now. Try again in a few minutes.', code: 'checkout_in_progress' });
    }
    let result = await invoicePayments.finalize(invoice.id, { source: 'confirm' });
    for (let check = 0; check < 4 && result.outcome === 'not_paid'
      && ['authorize_pending', 'authorization_failed', 'capture_pending'].includes(result.paymentStatus); check++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      result = await invoicePayments.finalize(invoice.id, { source: 'confirm' });
    }
    if (result.outcome === 'void') return res.status(410).json({ error: 'This payment request was cancelled by the business.', code: 'void' });
    // Nothing was taken (its coupon went to another purchase): said as it is, not "not yet".
    if (result.outcome === 'refused') {
      return res.status(result.error?.statusCode || 409).json({ error: result.error?.message || "This payment can't go through right now.", code: result.error?.code || 'PAYMENT_REFUSED' });
    }
    if (result.outcome !== 'paid') return res.status(409).json({ error: "This payment hasn't gone through yet.", code: 'PAYMENT_NOT_COMPLETE' });
    res.json({ paid_screen: await payLinks.paidScreen(result.invoice) });
  } catch (err) {
    if (!err?.statusCode) {
      logger.warn('Pay-link confirm: payment check failed', { error: err?.message });
      return res.status(503).json({ error: "We couldn't confirm this payment yet. Please try again in a moment.", code: 'PAYMENT_CHECK_FAILED' });
    }
    sendError(res, err, 'Failed to confirm this payment', 'Pay-link confirm error');
  }
});

router.post('/:token/stop-emails', async (req, res) => {
  try {
    const invoice = await payLinks.byToken(req.params.token);
    if (!invoice) return res.status(404).json(UNAVAILABLE);
    await payLinks.stopEmails(invoice);
    res.json({ ok: true, text: "You won't get payment requests from this business by email any more." });
  } catch (err) {
    sendError(res, err, 'Failed to stop these emails', 'Pay-link stop emails error');
  }
});

module.exports = router;
