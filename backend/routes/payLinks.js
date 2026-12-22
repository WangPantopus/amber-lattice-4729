'use strict';

/**
 * The public side of single-use pay-links and the counter QR (Wave A, spec section 4), mounted at /api/pay-links.
 * Every answer is marked noindex: a pay page is a private request, never a search result.
 *
 *   GET  /:token                the pay page's preview (anyone holding the link); signed in, also what they can do
 *   POST /:token/claim          hold the checkout for 10 minutes (signed in)
 *   POST /:token/quote          { tip_cents }: the lines and total for a tip, for anyone; nothing saved
 *   POST /:token/pay            { tip_cents, expected_total_cents? }: the payment sheet
 *   POST /:token/confirm        the sheet closed: paid once Stripe says so; answers the paid screen
 *   Without an account (services/guestCheckout.js), /pay also takes { guest_email, guest_name?, client_request_id } and
 *   answers a guest_receipt_token, which /confirm then takes. Neither sent and no session: 401, as ever.
 *   A Crew Day's link (services/businessMoney/crewDayLinks) has the same address and answers, but every house on the
 *   street pays it, each in a row of its own: /pay also takes { house } and, from an account paying for another house,
 *   a new client_request_id. Nobody holds it, so it has no /claim.
 *   POST /:token/stop-emails    "Don't send me payment requests" (the email's link and one-click header)
 *   GET  /b/:username           the counter page: the business and whether it takes payments here now
 *
 *   POST /b/:username/guest-counter-pay/quote, /b/:username/guest-counter-pay and /b/:username/guest-counter-pay/confirm
 *                               the counter, paid without an account
 *
 * A signed-in customer's counter payments start at POST /api/businesses/:businessId/counter-pay (routes/businessMoney.js).
 */

const express = require('express');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const { financialWriteLimiter, couponCodeLimiter } = require('../middleware/rateLimiter');
const { isFeatureEnabled } = require('../services/featureFlagService');
const payLinks = require('../services/businessMoney/payLinks');
const crewDayLinks = require('../services/businessMoney/crewDayLinks');
const invoicePayments = require('../services/businessMoney/invoicePayments');
const { isStripeFault } = require('../services/businessMoney/shared');
const guestCheckout = require('../services/guestCheckout');
const { couponFrom } = require('../services/coupons/savedCoupons');

const { payerOrGuest, guestStartLimiter, guestTokenLimiter } = guestCheckout;
/** Confirming: as any payment write for a signed-in payer, by their token for a guest. */
const confirmLimiter = (req, res, next) => (req.user ? financialWriteLimiter : guestTokenLimiter)(req, res, next);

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
    const view = await (crewDayLinks.isLink(invoice) ? crewDayLinks : payLinks).preview(invoice, req.user || null);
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
  // The same coupon by the code printed on it (services/coupons/savedCoupons.couponFrom).
  offer_code: Joi.string().trim().max(40).allow('', null),
});
const guestFields = {
  guest_email: Joi.string().trim().max(320),
  guest_name: Joi.string().trim().max(200).allow('', null),
  client_request_id: Joi.string().max(64),
};
/** On a Crew Day's link: which house it is for, as the crew will know it. */
const houseField = { house: Joi.string().trim().max(60).allow('', null) };
const guestToken = Joi.object({ guest_receipt_token: Joi.string().max(100) });

/** A guest's paid purchase: its paid screen, and the token that saves it to an account. */
async function guestPaid(invoice) {
  return { paid_screen: await payLinks.paidScreen(invoice), ...guestCheckout.claimTokenFor({ kind: 'invoice', row: invoice }) };
}

router.post('/:token/quote', optionalAuth, couponCodeLimiter, validate(tipSchema), async (req, res) => {
  try {
    const invoice = await payableLink(req, res);
    if (!invoice) return;
    if (!['sent', 'viewed', 'overdue'].includes(invoice.status)) return res.status(409).json({ error: 'This is no longer payable.', code: invoice.status });
    const business = await payLinks.publicBusiness(invoice.business_user_id);
    const buyerId = req.user?.id || null;
    const coupon = await invoicePayments.couponFor(invoice, buyerId, await couponFrom(req.body, { businessUserId: invoice.business_user_id, buyerId }));
    const tip = invoicePayments.checkedTip(invoicePayments.withCoupon(invoice, coupon), req.body.tip_cents);
    res.json({ pay: invoicePayments.quote(invoice, business?.name, { tipCents: tip, coupon }) });
  } catch (err) {
    sendError(res, err, 'Failed to price this payment', 'Pay-link quote error');
  }
});

router.post('/:token/pay', payerOrGuest, financialWriteLimiter, couponCodeLimiter, guestStartLimiter, validate(tipSchema.keys({ ...guestFields, ...houseField })), async (req, res) => {
  try {
    const invoice = await payableLink(req, res);
    if (!invoice) return;
    const guest = req.user ? null : guestCheckout.guestFrom(req.body);
    const receipt = guest ? await guestCheckout.receiptTokenFor('invoice', invoice.id, guest.requestId) : null;
    const viewer = guest ? guestCheckout.guestPayer(guest, receipt) : { id: req.user.id };
    const payment = {
      tipCents: req.body.tip_cents || 0, expectedTotalCents: req.body.expected_total_cents ?? null,
      offerRedemptionId: guest ? null : await couponFrom(req.body, { businessUserId: invoice.business_user_id, buyerId: req.user.id }),
    };
    if (crewDayLinks.isLink(invoice)) {
      const own = await crewDayLinks.start(invoice, viewer, { ...payment, house: req.body.house, requestId: req.body.client_request_id });
      return res.json(receipt ? { ...own, guest_receipt_token: receipt.token } : own);
    }
    // The viewer's hold, made or refreshed now, so it outlasts making the payment.
    const held = await payLinks.claim(invoice.id, viewer);
    const sheet = await invoicePayments.startPayment(held, viewer, payment);
    res.json(receipt ? { ...sheet, guest_receipt_token: receipt.token, hold_until: held.checkout_hold_until } : sheet);
  } catch (err) {
    sendError(res, err, 'Failed to start this payment', 'Pay-link pay error');
  }
});

router.post('/:token/confirm', payerOrGuest, confirmLimiter, async (req, res) => {
  try {
    let invoice = await payLinks.byToken(req.params.token);
    if (!invoice) return res.status(404).json(UNAVAILABLE);
    if (crewDayLinks.isLink(invoice)) {
      invoice = await crewDayLinks.rowToConfirm(invoice, req.user, req.body?.guest_receipt_token);
      if (!invoice) return res.status(400).json({ error: 'No payment was started for this link.', code: 'NO_PAYMENT' });
    }
    // A house that paid without an account stays a guest's until it is saved to one, whoever has signed in since.
    if (!req.user || (invoice.crew_day_link_id && !invoice.recipient_user_id)) return await confirmGuest(invoice, req, res);
    const viewerId = req.user.id;
    // Refunded in full since, it is still their payment: the paid screen says so.
    if (invoicePayments.wasPaid(invoice) && invoice.recipient_user_id === viewerId) return res.json({ paid_screen: await payLinks.paidScreen(invoice) });
    if (invoice.status === 'paid') return res.status(409).json({ error: 'This has already been paid.', code: 'already_paid' });
    if (invoice.status === 'void') return res.status(410).json({ error: 'This payment request was cancelled by the business.', code: 'void' });
    // Only the payer whose payment it is may confirm it.
    if (!invoice.payment_id) return res.status(400).json({ error: 'No payment was started for this link.', code: 'NO_PAYMENT' });
    const { data: payment } = await require('../config/supabaseAdmin').from('Payment').select('payer_id').eq('id', invoice.payment_id).maybeSingle();
    if (!payment || payment.payer_id !== viewerId) {
      return res.status(409).json({ error: 'Someone else is completing this payment right now. Try again in a few minutes.', code: 'checkout_in_progress' });
    }
    const paid = await finishPaying(invoice, res);
    if (paid) res.json({ paid_screen: await payLinks.paidScreen(paid) });
  } catch (err) {
    confirmError(res, err);
  }
});

/** Asks Stripe, a few times while the card is being taken. Answers the paid invoice, or sends why it isn't and answers null. */
async function finishPaying(invoice, res) {
  let result = await invoicePayments.finalize(invoice.id, { source: 'confirm' });
  for (let check = 0; check < 4 && result.outcome === 'not_paid'
    && ['authorize_pending', 'authorization_failed', 'capture_pending'].includes(result.paymentStatus); check++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    result = await invoicePayments.finalize(invoice.id, { source: 'confirm' });
  }
  if (result.outcome === 'paid') return result.invoice;
  if (result.outcome === 'void') res.status(410).json({ error: 'This payment request was cancelled by the business.', code: 'void' });
  // Nothing was taken (its coupon went to another purchase): said as it is, not "not yet".
  else if (result.outcome === 'refused') {
    res.status(result.error?.statusCode || 409).json({ error: result.error?.message || "This payment can't go through right now.", code: result.error?.code || 'PAYMENT_REFUSED' });
  } else res.status(409).json({ error: "This payment hasn't gone through yet.", code: 'PAYMENT_NOT_COMPLETE' });
  return null;
}

function confirmError(res, err) {
  if (!err?.statusCode) {
    logger.warn('Pay-link confirm: payment check failed', { error: err?.message });
    return res.status(503).json({ error: "We couldn't confirm this payment yet. Please try again in a moment.", code: 'PAYMENT_CHECK_FAILED' });
  }
  return sendError(res, err, 'Failed to confirm this payment', 'Pay-link confirm error');
}

/** A guest's sheet closed, on a pay-link or at the counter: only with the token their payment was started with. */
async function confirmGuest(invoice, req, res) {
  const theirs = guestCheckout.opens('invoice', invoice, req.body?.guest_receipt_token);
  if (theirs && invoicePayments.wasPaid(invoice)) return res.json(await guestPaid(invoice));
  if (invoice.status === 'paid') return res.status(409).json({ error: 'This has already been paid.', code: 'already_paid' });
  if (invoice.status === 'void') return res.status(410).json({ error: 'This payment request was cancelled by the business.', code: 'void' });
  if (!theirs) return res.status(409).json({ error: 'Someone else is completing this payment right now. Try again in a few minutes.', code: 'checkout_in_progress' });
  if (!invoice.payment_id) return res.status(400).json({ error: 'No payment was started for this link.', code: 'NO_PAYMENT' });
  const paid = await finishPaying(invoice, res);
  return paid ? res.json(await guestPaid(paid)) : undefined;
}

// ── The counter, without an account ──────────────────────────

/** The business at this counter, for a guest. Signed-in customers have their own route; sends that and answers null. */
async function guestCounter(req, res) {
  if (req.user) {
    res.status(409).json({ error: "You're signed in. Pay from your account.", code: 'USE_SIGNED_IN_ROUTE' });
    return null;
  }
  const businessId = await payLinks.businessByUsername(req.params.username);
  if (!businessId) res.status(404).json({ error: "This business isn't on Pantopus.", code: 'unavailable' });
  return businessId;
}
const counterFields = { amount_cents: Joi.number().integer().required(), memo: Joi.string().trim().max(60).allow('', null) };

router.post('/b/:username/guest-counter-pay/quote', optionalAuth, validate(tipSchema.keys(counterFields)), async (req, res) => {
  try {
    const businessId = await guestCounter(req, res);
    if (!businessId) return;
    if (req.body.offer_redemption_id || req.body.offer_code) return res.status(403).json({ error: 'Sign in to use a coupon.', code: 'SIGNIN_FOR_COUPON' });
    res.json({ pay: await payLinks.counterQuote(businessId, { amountCents: req.body.amount_cents, tipCents: req.body.tip_cents || 0 }) });
  } catch (err) {
    sendError(res, err, 'Failed to price this payment', 'Guest counter quote error');
  }
});

router.post('/b/:username/guest-counter-pay', payerOrGuest, financialWriteLimiter, guestStartLimiter, validate(tipSchema.keys({ ...counterFields, ...guestFields })),
  async (req, res) => {
    try {
      const businessId = await guestCounter(req, res);
      if (!businessId) return;
      const guest = guestCheckout.guestFrom(req.body);
      const receipt = await guestCheckout.receiptTokenFor('invoice', `counter:${businessId}`, guest.requestId);
      const sheet = await payLinks.startCounter({
        businessId, viewer: guestCheckout.guestPayer(guest, receipt), amountCents: req.body.amount_cents, memo: req.body.memo || null,
        tipCents: req.body.tip_cents || 0, expectedTotalCents: req.body.expected_total_cents ?? null, clientRequestId: guest.requestId,
      });
      res.json({ ...sheet, guest_receipt_token: receipt.token });
    } catch (err) {
      sendError(res, err, 'Failed to start this payment', 'Guest counter pay error');
    }
  });

router.post('/b/:username/guest-counter-pay/confirm', payerOrGuest, confirmLimiter, validate(guestToken), async (req, res) => {
  try {
    const businessId = await guestCounter(req, res);
    if (!businessId) return;
    const found = await guestCheckout.rowForReceipt(req.body.guest_receipt_token, ['invoice']);
    if (!found || found.row.business_user_id !== businessId) return res.status(404).json({ error: "We couldn't find this payment.", code: 'unavailable' });
    await confirmGuest(found.row, req, res);
  } catch (err) {
    confirmError(res, err);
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
