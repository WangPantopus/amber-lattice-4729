'use strict';

/**
 * A business's money (Wave A, unified business money), mounted at /api/businesses before the business profile router.
 *
 *   The payer's side (the signed-in recipient of a named invoice)
 *     GET  /invoices/received                 the invoices sent to me
 *     GET  /invoices/:invoiceId               one of them, with the server's quote (`pay`)
 *     POST /invoices/:invoiceId/quote         { tip_cents }: the lines and total for a tip; nothing saved
 *     POST /invoices/:invoiceId/pay           { tip_cents, expected_total_cents? }: the payment sheet
 *     POST /invoices/:invoiceId/confirm       the sheet closed: paid once Stripe says so
 *
 *   The business's side (actingForBusiness: finance.view to read, finance.manage to change)
 *     GET   /:businessId/invoice-recipients   the people it can invoice
 *     POST  /:businessId/invoices             send a named invoice (tips and a tax line behind business_invoice_tips)
 *     GET   /:businessId/invoices             its invoices, pay-links and counter payments (?status=, 'refunded' and 'voided' too)
 *     GET   /:businessId/invoices/:invoiceId  one of them
 *     PATCH /:businessId/invoices/:invoiceId  { status: 'void' }
 *     GET   /:businessId/money                the caller's money permissions and the business's switches
 *     POST  /:businessId/pay-links            a single-use pay-link, optionally emailed once (business_pay_links)
 *     GET   /:businessId/counter-qr           the counter QR's link and tip setting; PATCH { tips_on }
 *     GET   /:businessId/payments             its captured payments across every rail; /:paymentId one in full
 *     POST  /:businessId/payments/:paymentId/refund   all or part, until paid out (business_invoice_refunds)
 *     GET   /:businessId/statement            the month (business_statement); statement.csv the same as a spreadsheet
 *     GET   /:businessId/customers            people you know (business_statement or business_insights_v2; insights.view,
 *                                             money for finance.view); /:userId/history their dealings
 *     PATCH /:businessId/customers/:userId/meta  the team's tags and private note on a customer (business_insights_v2)
 *
 *   The counter (a signed-in customer paying the business in person)
 *     POST /:businessId/counter-pay/quote     { amount_cents, tip_cents }: the server's lines; nothing saved
 *     POST /:businessId/counter-pay           a fresh invoice of their own and its payment sheet
 *
 * Literal /invoices/* routes come before /:businessId/* so "invoices" is never read as a business id.
 */

const express = require('express');
const Joi = require('joi');
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const invoiceBills = require('../services/invoiceBills');
const { actingForBusiness, audit } = require('../services/businessActing');
const { isFeatureEnabled } = require('../services/featureFlagService');
const { loadChatPeople, chatPersonRow } = require('../services/chatPeople');
const { chosenUsernameOrNull } = require('../utils/personalUsername');
const shared = require('../services/businessMoney/shared');
const invoicePayments = require('../services/businessMoney/invoicePayments');
const invoiceSending = require('../services/businessMoney/invoices');
const businessRefunds = require('../services/businessMoney/refunds');
const paymentViews = require('../services/businessMoney/paymentViews');
const payLinks = require('../services/businessMoney/payLinks');
const customers = require('../services/businessMoney/customers');
const moneyCards = require('../services/moneyCards');
const senderQuote = require('../services/businessMoney/senderQuote');
const quoteCards = require('../services/quotes/quoteCards');
const quotes = require('../services/quotes/quotes');
const { financialWriteLimiter, couponCodeLimiter } = require('../middleware/rateLimiter');
const { guestShortName } = require('../services/guestCheckout');
const { couponFrom } = require('../services/coupons/savedCoupons');
const { hasPermission, canReplyInInbox } = require('../utils/businessPermissions');

const { knownInvoiceRecipients, subtotalOf, MAX_TAX_SHARE, NOT_AN_UNPAID_COUNTER_ROW, NOT_AN_UNPAID_DEPOSIT } = invoiceSending;

const router = express.Router();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** actingForBusiness for this request; sends the refusal and answers null when it is one. */
async function actingFor(req, res, permission, { needsVerified = false } = {}) {
  const acting = await actingForBusiness({
    businessUserId: req.params.businessId, actorUserId: req.user.id, permission, needsVerified,
  });
  if (!acting.ok) {
    res.status(acting.status).json({ error: acting.error, code: acting.code });
    return null;
  }
  return acting;
}

/** Errors thrown by the money services carry their status, code and message (safe to show). */
function sendError(res, err, fallback, logLine) {
  if (err?.statusCode && err.statusCode < 500 && !shared.isStripeFault(err)) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.field ? { field: err.field } : {}),
      ...(err.quote ? { quote: err.quote } : {}),
      // A mail coupon's refusal (Wave E): when it was used, or until when another checkout holds it.
      ...(err.redeemed_at ? { redeemed_at: err.redeemed_at } : {}), ...(err.reserved_until ? { reserved_until: err.reserved_until } : {}) });
  }
  if (err?.statusCode === 503 && !shared.isStripeFault(err)) return res.status(503).json({ error: err.message, code: err.code || 'UNAVAILABLE' });
  logger.error(logLine, { error: err?.message });
  return res.status(500).json({ error: fallback, code: 'INTERNAL_ERROR' });
}

// What the payer may see of an invoice: never the staff's note, the address a link was emailed to, the link's
// secret, or who holds its checkout.
const PAYER_HIDDEN = ['pay_link_token', 'recipient_email', 'customer_label', 'checkout_payer_id', 'checkout_hold_until',
  'offer_redemption_id', 'fee_cents', 'fee_basis', 'after_paid_at', 'repeat_ids', 'guest_token_hash', 'claimed_by_user_id', 'crew_day_link_id'];
function payerView(invoice) {
  const out = { ...invoice };
  for (const key of PAYER_HIDDEN) delete out[key];
  return out;
}

/**
 * The payer's rows as the To pay list and the pay screen show them (money loop): `kind` ('invoice' from a business,
 * 'request' from a person), `from` (who asked, by their chat name: a person's Local Profile, never the private
 * account's name), and the card's `state` and `label` for the payer. For a person's request `business` carries `from`
 * too, so an app that only reads `business` (the store apps) shows a readable name.
 */
async function payerRows(invoices) {
  const rows = invoices || [];
  if (rows.length === 0) return [];
  const { people, accounts } = await moneyCards.partiesFor(rows);
  return rows.map((inv) => {
    const out = payerView(inv);
    const from = moneyCards.partyOf(inv.business_user_id, people, accounts);
    const state = moneyCards.stateOf(inv);
    out.kind = moneyCards.kindOf(inv);
    out.from = from;
    out.state = state;
    out.label = moneyCards.LABELS[state].payer;
    if (moneyCards.isPersonRow(inv)) {
      out.business = { id: from.id, name: from.name, username: from.username, profile_picture_url: from.profile_picture_url };
    }
    return out;
  });
}

const payLinkUrl = (token) => payLinks.payLinkUrl(token);

// ============ THE PAYER'S SIDE ============

router.get('/invoices/received', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(50, Math.max(1, parseInt(req.query.page_size, 10) || 20));
    // To pay (money loop): state=owed lists what is owed now, oldest due first; state=paid what was paid, newest first.
    // Without it, both, newest first (the store apps). Paid ones include those refunded in full since (void, with when
    // they were paid kept); one called off before it was paid is in none of them.
    const state = ['owed', 'paid'].includes(req.query.state) ? req.query.state : null;
    let query = supabaseAdmin
      .from('BusinessInvoice')
      .select('*, business:business_user_id(id, name, username, profile_picture_url)', { count: 'exact' })
      .eq('recipient_user_id', userId)
      .in('status', state === 'owed' ? ['sent', 'viewed', 'overdue'] : state === 'paid' ? ['paid', 'void'] : ['sent', 'viewed', 'overdue', 'paid', 'void'])
      // A check at a plan (Plans for the holidays B5) is paid on the plan, never listed as an invoice.
      .is('plan_post_id', null)
      .or(NOT_AN_UNPAID_COUNTER_ROW)
      .or(NOT_AN_UNPAID_DEPOSIT)
      // A person's Pay (money loop) is never owed and never listed here: its card in the chat is its record.
      .or('way_in.is.null,way_in.neq.person_pay');
    if (state === 'paid') query = query.not('paid_at', 'is', null);
    else if (!state) query = query.or('status.neq.void,paid_at.not.is.null');
    if (state === 'owed') {
      query = query.order('due_date', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true });
    } else if (state === 'paid') {
      query = query.order('paid_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false });
    } else {
      query = query.order('created_at', { ascending: false });
    }
    const { data: invoices, error, count } = await query.range((page - 1) * pageSize, page * pageSize - 1);
    if (error) {
      logger.error('List received invoices error', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch invoices' });
    }
    res.json({ invoices: await payerRows(invoices), pagination: { page, page_size: pageSize, total: count || 0 } });
  } catch (err) {
    logger.error('List received invoices error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch invoices', code: 'INTERNAL_ERROR' });
  }
});

/** The recipient's own named invoice, or null. */
async function recipientInvoice(invoiceId, userId) {
  if (!UUID.test(String(invoiceId || ''))) return null;
  const { data, error } = await supabaseAdmin.from('BusinessInvoice')
    .select('*, business:business_user_id(id, name, username, profile_picture_url)')
    .eq('id', invoiceId).eq('recipient_user_id', userId).maybeSingle();
  if (error) throw Object.assign(new Error("We couldn't load this invoice. Please try again."), { statusCode: 503, code: 'INVOICE_UNAVAILABLE' });
  return data;
}

router.get('/invoices/:invoiceId', verifyToken, async (req, res) => {
  try {
    const { invoiceId } = req.params;
    const userId = req.user.id;
    const invoice = await recipientInvoice(invoiceId, userId);
    if (!invoice) return res.status(404).json({ error: 'Invoice not found', code: 'NOT_FOUND' });

    // Opening the recipient detail is the view event. A conditional update must never turn a concurrently paid or
    // voided invoice back into a payable one.
    if (invoice.status === 'sent') {
      const { error: viewError } = await supabaseAdmin.from('BusinessInvoice').update({ status: 'viewed' })
        .eq('id', invoiceId).eq('recipient_user_id', userId).eq('status', 'sent');
      if (viewError) {
        logger.error('Record invoice view error', { error: viewError.message });
        return res.status(500).json({ error: 'Failed to open invoice', code: 'INTERNAL_ERROR' });
      }
      const { data: current, error: currentError } = await supabaseAdmin.from('BusinessInvoice').select('status')
        .eq('id', invoiceId).eq('recipient_user_id', userId).single();
      if (currentError || !current) return res.status(500).json({ error: 'Failed to open invoice', code: 'INTERNAL_ERROR' });
      invoice.status = current.status;
    }
    const [row] = await payerRows([invoice]);
    const name = row.business?.name || row.business?.username || 'the business';
    // A paid invoice from a business says whether its payer can review it (Growth G2.3), as the paid screen does.
    const review = invoice.status === 'paid' && !invoice.plan_post_id && !moneyCards.isPersonRow(invoice)
      ? await payLinks.reviewFor(invoice, row.business?.name || null)
      : null;
    res.json({ invoice: row, pay: invoice.plan_post_id ? null : invoicePayments.quote(invoice, name), ...(review ? { review } : {}) });
  } catch (err) {
    sendError(res, err, 'Failed to fetch invoice', 'Get received invoice error');
  }
});

const tipSchema = Joi.object({
  tip_cents: Joi.number().integer().min(0).allow(null).default(0),
  expected_total_cents: Joi.number().integer().min(0).allow(null),
  payment_method_id: Joi.string().max(255).allow(null, ''),
  // A clipped mail coupon to take off this payment (Wave E; refused unless mail campaigns are on for the business).
  offer_redemption_id: Joi.string().uuid().allow(null),
  // The same coupon by the code printed on it (services/coupons/savedCoupons.couponFrom).
  offer_code: Joi.string().trim().max(40).allow('', null),
});

router.post('/invoices/:invoiceId/quote', verifyToken, couponCodeLimiter, validate(tipSchema), async (req, res) => {
  try {
    const invoice = await recipientInvoice(req.params.invoiceId, req.user.id);
    if (!invoice || invoice.plan_post_id) return res.status(404).json({ error: 'Invoice not found', code: 'NOT_FOUND' });
    const coupon = await invoicePayments.couponFor(invoice, req.user.id, await couponFrom(req.body, { businessUserId: invoice.business_user_id, buyerId: req.user.id }));
    const tip = invoicePayments.checkedTip(invoicePayments.withCoupon(invoice, coupon), req.body.tip_cents);
    const name = invoice.business?.name || invoice.business?.username || 'the business';
    res.json({ pay: invoicePayments.quote(invoice, name, { tipCents: tip, coupon }) });
  } catch (err) {
    sendError(res, err, 'Failed to price this payment', 'Invoice quote error');
  }
});

/**
 * POST /invoices/:invoiceId/pay — the recipient pays: the payment sheet for the server's total with the tip they chose.
 * The payment is only held here; it is captured and the invoice marked paid by /confirm, the webhook or the sweep.
 */
router.post('/invoices/:invoiceId/pay', verifyToken, couponCodeLimiter, validate(tipSchema), async (req, res) => {
  try {
    const { data: invoice, error } = await supabaseAdmin.from('BusinessInvoice').select('*').eq('id', req.params.invoiceId).maybeSingle();
    if (error || !invoice) return res.status(404).json({ error: 'Invoice not found', code: 'NOT_FOUND' });
    if (invoice.plan_post_id) return res.status(409).json({ error: 'Pay this check from its plan.', code: 'PLAN_CHECK' });
    if (invoice.recipient_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the invoice recipient can pay', code: 'NOT_RECIPIENT' });
    }
    const sheet = await invoicePayments.startPayment(invoice, { id: req.user.id }, {
      tipCents: req.body.tip_cents || 0, expectedTotalCents: req.body.expected_total_cents ?? null,
      paymentMethodId: req.body.payment_method_id || null, offerRedemptionId: await couponFrom(req.body, { businessUserId: invoice.business_user_id, buyerId: req.user.id }),
    });
    res.json(sheet);
  } catch (err) {
    sendError(res, err, 'Failed to process payment', 'Pay invoice error');
  }
});

const CONFIRM_RECHECKS = 4;
const CONFIRM_RECHECK_MS = 1000;

/**
 * Wait a few seconds for a payment that is still settling (after 3-D Secure Stripe can take a moment), then answer the
 * finalize outcome.
 */
async function finalizeWithRechecks(invoiceId) {
  let result = await invoicePayments.finalize(invoiceId, { source: 'confirm' });
  for (let check = 0; check < CONFIRM_RECHECKS && result.outcome === 'not_paid'
    && ['authorize_pending', 'authorization_failed', 'capture_pending'].includes(result.paymentStatus); check++) {
    await new Promise((resolve) => setTimeout(resolve, CONFIRM_RECHECK_MS));
    result = await invoicePayments.finalize(invoiceId, { source: 'confirm' });
  }
  return result;
}

router.post('/invoices/:invoiceId/confirm', verifyToken, async (req, res) => {
  try {
    const { invoiceId } = req.params;
    const { data: invoice, error } = await supabaseAdmin.from('BusinessInvoice')
      .select('id, status, business_user_id, recipient_user_id, payment_id, stripe_payment_intent_id, plan_post_id, quote_id, quote_part').eq('id', invoiceId).maybeSingle();
    if (error || !invoice) return res.status(404).json({ error: 'Invoice not found', code: 'NOT_FOUND' });
    if (invoice.plan_post_id) return res.status(409).json({ error: 'Pay this check from its plan.', code: 'PLAN_CHECK' });
    if (invoice.recipient_user_id !== req.user.id) return res.status(403).json({ error: 'Not authorized', code: 'NOT_RECIPIENT' });
    const deposit = invoicePayments.isDeposit(invoice);
    if (invoice.status === 'void') {
      // A pay-link or counter payment refunded in full since: its paid screen says so.
      const { data: whole } = deposit ? { data: null } : await supabaseAdmin.from('BusinessInvoice').select('*').eq('id', invoiceId).maybeSingle();
      if (whole && invoicePayments.wasPaid(whole) && ['pay_link', 'counter_qr'].includes(invoicePayments.wayOf(whole))) {
        return res.json({ invoice: payerView(whole), paid_screen: await payLinks.paidScreen(whole) });
      }
      if (!deposit) return res.status(400).json({ error: 'This invoice has been voided', code: 'INVOICE_VOID' });
      // Its payment is let go now, so the answer can say what became of it.
      if (invoice.payment_id) {
        await invoicePayments.finalize(invoiceId, { source: 'confirm' })
          .catch((err) => logger.warn('Invoice confirm: payment not let go yet', { invoiceId, error: err.message }));
      }
      throw await quotes.depositCalledOff(invoice);
    }
    if (invoice.status !== 'paid' && (!invoice.payment_id || !invoice.stripe_payment_intent_id)) {
      return res.status(400).json({ error: 'No payment initiated for this invoice', code: 'NO_PAYMENT' });
    }
    let result;
    try {
      result = await finalizeWithRechecks(invoiceId);
    } catch (err) {
      logger.warn('Invoice confirm: payment check failed', { invoiceId, error: err.message });
      return res.status(503).json({ error: "We couldn't confirm this payment yet. Please try again in a moment.", code: 'PAYMENT_CHECK_FAILED' });
    }
    if (deposit && ['void', 'refused'].includes(result.outcome)) throw await quotes.depositCalledOff(result.invoice, result.error);
    if (result.outcome === 'void') return res.status(400).json({ error: 'This invoice has been voided', code: 'INVOICE_VOID' });
    // Money between people: a total would be passed, so nothing was taken and the card hold was let go.
    if (result.outcome === 'refused') {
      return res.status(result.error?.statusCode || 429).json({ error: result.error?.message || "This payment can't go through right now.", code: result.error?.code || 'PAYMENT_REFUSED' });
    }
    if (result.outcome !== 'paid') return res.status(409).json({ error: "This payment hasn't gone through yet.", code: 'PAYMENT_NOT_COMPLETE' });
    // A counter payment answers its green paid screen too (C2), to show the staff.
    const paidScreen = ['pay_link', 'counter_qr'].includes(invoicePayments.wayOf(result.invoice)) ? await payLinks.paidScreen(result.invoice) : null;
    res.json({ invoice: payerView(result.invoice), ...(paidScreen ? { paid_screen: paidScreen } : {}) });
  } catch (err) {
    sendError(res, err, 'Failed to confirm payment', 'Confirm invoice payment error');
  }
});

// ============ THE BUSINESS'S SIDE ============

const INVOICE_RECIPIENT_RESULT_LIMIT = 20;

/**
 * GET /:businessId/invoice-recipients?q= — the people this crew can pick when sending an invoice, each by their Local
 * Profile (services/chatPeople.js) and matched by that name or handle. Never an open member search. Without q, the most
 * recent ones. For those who send invoices (finance.manage).
 */
router.get('/:businessId/invoice-recipients', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const userId = req.user.id;
    if (!(await actingFor(req, res, 'finance.manage'))) return;

    const query = String(req.query.q || '').trim().slice(0, 80).toLowerCase();
    const relationById = await knownInvoiceRecipients(businessId, userId);
    const { blockedUserIds } = require('../services/blockService');
    const [crewBlocks, senderBlocks] = await Promise.all([blockedUserIds(businessId), blockedUserIds(userId)]);
    for (const id of [...crewBlocks, ...senderBlocks]) relationById.delete(id);

    const order = [...relationById.keys()];
    if (order.length === 0) return res.json({ people: [] });

    // Looked up (and named) in chunks so a crew that knows many people doesn't send one huge id list.
    const chunks = [];
    for (let i = 0; i < order.length; i += 100) chunks.push(order.slice(i, i + 100));
    const [lookups, namedChunks] = await Promise.all([
      Promise.all(chunks.map((ids) => supabaseAdmin.from('User').select('id, name, username, profile_picture_url, account_type').in('id', ids))),
      Promise.all(chunks.map((ids) => loadChatPeople(ids))),
    ]);
    const failed = lookups.find((r) => r.error);
    if (failed) throw failed.error;

    const byId = new Map(lookups.flatMap((r) => r.data || []).map((u) => [u.id, u]));
    const named = new Map(namedChunks.flatMap((chunk) => [...chunk]));
    const people = order
      .map((id) => byId.get(id))
      .filter((u) => u && u.account_type !== 'business')
      .map((u) => chatPersonRow(u, named))
      .filter((u) => !query || (u.name || '').toLowerCase().includes(query) || (u.username || '').toLowerCase().includes(query))
      .slice(0, INVOICE_RECIPIENT_RESULT_LIMIT)
      .map((u) => ({
        id: u.id,
        name: u.name || chosenUsernameOrNull(u.username) || 'Pantopus member',
        username: u.username,
        profile_picture_url: u.profile_picture_url || null,
        relation: relationById.get(u.id),
      }));
    res.json({ people });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') {
      return res.status(503).json({ error: "Couldn't load people right now. Please try again.", code: err.code });
    }
    logger.error('Invoice recipients error', { error: err.message });
    res.status(500).json({ error: 'Failed to load people', code: 'INTERNAL_ERROR' });
  }
});

const lineItemsSchema = Joi.array().items(Joi.object({
  description: Joi.string().max(255).required(),
  amount_cents: Joi.number().integer().positive().required(),
  quantity: Joi.number().integer().min(1).max(10_000).default(1),
})).min(1).max(50);

const createInvoiceSchema = Joi.object({
  recipient_user_id: Joi.string().uuid().required(),
  gig_id: Joi.string().uuid().allow(null).optional(),
  line_items: lineItemsSchema.required(),
  due_date: Joi.date().iso().allow(null).optional(),
  memo: Joi.string().max(1000).allow('', null).optional(),
  client_request_id: Joi.string().uuid().optional(),
  // Wave A, behind business_invoice_tips: offer the payer a tip; a pass-through sales tax line.
  tips_on: Joi.boolean().optional(),
  tax_cents: Joi.number().integer().min(0).optional(),
});

/** The tips and tax a new pay-link asks for, { tipsOn, taxCents }; sends the refusal and answers null when it is one. */
async function tipsAndTax(req, res, subtotal) {
  try {
    return await invoiceSending.checkedTipsAndTax(req.params.businessId, { tipsOn: req.body.tips_on === true, taxCents: req.body.tax_cents }, subtotal);
  } catch (err) {
    if (!err.statusCode) throw err;
    sendError(res, err);
    return null;
  }
}

const quoteSchema = Joi.object({
  recipient_user_id: Joi.string().uuid().allow(null).optional(),
  gig_id: Joi.string().uuid().allow(null).optional(),
  booking_id: Joi.string().uuid().allow(null).optional(), // the booking this would be the bill of
  line_items: Joi.array().items(Joi.object({
    description: Joi.string().max(255).allow('').optional(),
    amount_cents: Joi.number().integer().min(0).required(),
    quantity: Joi.number().integer().min(1).max(10_000).default(1),
  })).max(50).default([]),
  tax_cents: Joi.number().integer().min(0).default(0),
});

/**
 * POST /:businessId/invoices/quote — the money said before it is sent (money loop): what the customer pays, what
 * Pantopus keeps and why, the card fee estimate, what the business gets and when it is paid out, priced as the payment
 * will be (senderQuote). Nothing saved. Also says whether payouts are set up, so the form can say so first.
 */
router.post('/:businessId/invoices/quote', verifyToken, validate(quoteSchema), async (req, res) => {
  try {
    const { businessId } = req.params;
    if (!(await actingFor(req, res, 'finance.manage'))) return;
    const subtotal = subtotalOf(req.body.line_items || []);
    const taxCents = Math.min(Number(req.body.tax_cents || 0), subtotal * MAX_TAX_SHARE);
    if (subtotal + taxCents > invoicePayments.MAX_INVOICE_CENTS) {
      return res.status(400).json({ error: "An invoice can't come to more than $999,999.99.", code: 'INVOICE_TOO_LARGE' });
    }
    const [basis, ready] = await Promise.all([
      shared.feeBasisFor({ businessUserId: businessId, customerUserId: req.body.recipient_user_id || null, lead: Boolean(req.body.gig_id) }),
      shared.payoutAccountReady(businessId).then(Boolean),
    ]);
    const [quote, bookingText] = await Promise.all([
      senderQuote.senderQuote({ payeeUserId: businessId, amountCents: subtotal, taxCents, basis }),
      req.body.booking_id ? require('../services/scheduling/bookingMoney').billPayoutText(businessId, req.body.booking_id) : null,
    ]);
    res.json({ quote: { ...quote, payout_text: bookingText || quote.payout_text, payouts_ready: ready, payouts_text: ready ? null : 'Set up payouts first.' } });
  } catch (err) {
    sendError(res, err, 'Failed to price this invoice', 'Invoice sender quote error');
  }
});

/**
 * POST /:businessId/invoices — send a named invoice to a person the business knows (services/businessMoney/invoices). The
 * business must be able to take card payments into its own payout account (W4).
 */
router.post('/:businessId/invoices', verifyToken, validate(createInvoiceSchema), async (req, res) => {
  try {
    const { businessId } = req.params;
    if (!(await actingFor(req, res, 'finance.manage'))) return;
    const { recipient_user_id, gig_id, line_items, due_date, memo, client_request_id, tips_on, tax_cents } = req.body;
    const { invoice } = await invoiceSending.sendInvoice({
      businessId, actorId: req.user.id, recipientId: recipient_user_id, gigId: gig_id, lineItems: line_items, dueDate: due_date,
      memo, clientRequestId: client_request_id, tipsOn: tips_on === true, taxCents: tax_cents,
    });
    res.status(201).json({ invoice });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') {
      return res.status(503).json({ error: "Couldn't send the invoice right now. Please try again.", code: err.code });
    }
    if (err.code === 'INSERT_FAILED') return res.status(500).json({ error: err.message, code: err.code });
    sendError(res, err, 'Failed to create invoice', 'Create invoice error');
  }
});

/**
 * An invoice row as the business's finance staff see it. A named invoice shows its recipient by their Local Profile, as
 * the recipient picker did. Someone who paid a pay-link or the counter shows as a first name and last initial only
 * (money invariant 8). An open pay-link carries its URL to copy. What a house paid on a Crew Day's link is a pay-link
 * here, named by its house.
 */
async function businessRows(invoices) {
  const namedIds = [...new Set((invoices || []).filter((inv) => invoicePayments.wayOf(inv) === 'invoice' && inv.recipient_user_id)
    .map((inv) => inv.recipient_user_id))];
  const otherIds = (invoices || []).filter((inv) => invoicePayments.wayOf(inv) !== 'invoice' && inv.recipient_user_id).map((inv) => inv.recipient_user_id);
  const [{ data: accounts }, people, short] = await Promise.all([
    namedIds.length ? supabaseAdmin.from('User').select('id, name, username, profile_picture_url').in('id', namedIds) : { data: [] },
    loadChatPeople(namedIds),
    shared.personNames(otherIds),
  ]);
  const accountOf = new Map((accounts || []).map((u) => [u.id, u]));
  return Promise.all((invoices || []).map(async (inv) => {
    const way = invoicePayments.wayOf(inv);
    const out = { ...inv, kind: way, ...(invoicePayments.isCrewDay(inv) ? { kind: 'pay_link', kind_text: 'Crew Day' } : {}) };
    delete out.checkout_payer_id;
    delete out.after_paid_at;
    delete out.guest_token_hash;
    // Someone paying right now without an account is the business's to see only once they have paid.
    if (!inv.paid_at) { delete out.guest_email; delete out.guest_name; }
    if (way === 'invoice') out.recipient = inv.recipient_user_id ? chatPersonRow(accountOf.get(inv.recipient_user_id) || { id: inv.recipient_user_id }, people) : null;
    else if (inv.recipient_user_id) out.recipient = { id: inv.recipient_user_id, name: shared.withHouse(inv, short.get(String(inv.recipient_user_id))?.first || 'A customer') };
    else out.recipient = out.guest_email ? { id: null, name: shared.withHouse(inv, guestShortName(inv.guest_name)), guest: true } : null;
    out.pay_link_url = inv.pay_link_token && ['sent', 'viewed', 'overdue'].includes(inv.status) ? payLinkUrl(inv.pay_link_token) : null;
    delete out.pay_link_token;
    return out;
  }));
}

router.get('/:businessId/invoices', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    if (!(await actingFor(req, res, 'finance.view'))) return;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(50, Math.max(1, parseInt(req.query.page_size, 10) || 20));
    let query = supabaseAdmin.from('BusinessInvoice')
      .select('*', { count: 'exact' })
      .eq('business_user_id', businessId)
      // Checks at a plan (B5) are on the plan's guest list, not here.
      .is('plan_post_id', null)
      .or(NOT_AN_UNPAID_COUNTER_ROW)
      .or(NOT_AN_UNPAID_DEPOSIT)
      .order('created_at', { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);
    // Refunded in full, an invoice is void with when it was paid kept: 'refunded' lists those, 'voided' the ones called
    // off before they were paid, and 'void' both, for the installed apps that have no Refunded filter.
    if (req.query.status === 'refunded') query = query.eq('status', 'void').not('paid_at', 'is', null);
    else if (req.query.status === 'voided') query = query.eq('status', 'void').is('paid_at', null);
    else if (req.query.status) query = query.eq('status', String(req.query.status));
    // As businessRows names them: a Crew Day's payment is a pay-link's, not the counter's.
    if (req.query.way === 'invoice') query = query.or('way_in.is.null,way_in.eq.invoice');
    else if (req.query.way === 'pay_link') query = query.or('way_in.eq.pay_link,crew_day_link_id.not.is.null');
    else if (req.query.way === 'counter_qr') query = query.eq('way_in', 'counter_qr').is('crew_day_link_id', null);
    const { data: invoices, error, count } = await query;
    if (error) {
      logger.error('List invoices error', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch invoices' });
    }
    res.json({ invoices: await businessRows(invoices), pagination: { page, page_size: pageSize, total: count || 0 } });
  } catch (err) {
    sendError(res, err, 'Failed to fetch invoices', 'List invoices error');
  }
});

router.get('/:businessId/invoices/:invoiceId', verifyToken, async (req, res) => {
  try {
    const { businessId, invoiceId } = req.params;
    if (!(await actingFor(req, res, 'finance.view'))) return;
    if (!UUID.test(String(invoiceId))) return res.status(404).json({ error: 'Invoice not found', code: 'NOT_FOUND' });
    const { data: invoice, error } = await supabaseAdmin.from('BusinessInvoice')
      .select('*')
      .eq('id', invoiceId).eq('business_user_id', businessId).maybeSingle();
    if (error || !invoice) return res.status(404).json({ error: 'Invoice not found', code: 'NOT_FOUND' });
    const [row] = await businessRows([invoice]);
    res.json({ invoice: row });
  } catch (err) {
    sendError(res, err, 'Failed to fetch invoice', 'Get invoice error');
  }
});

/** PATCH /:businessId/invoices/:invoiceId — void an unpaid invoice or pay-link. */
router.patch('/:businessId/invoices/:invoiceId', verifyToken, async (req, res) => {
  try {
    const { businessId, invoiceId } = req.params;
    const acting = await actingFor(req, res, 'finance.manage');
    if (!acting) return;
    if (req.body?.status !== 'void') return res.status(400).json({ error: 'Only voiding is supported via PATCH', code: 'INVALID_STATUS' });
    if (!UUID.test(String(invoiceId))) return res.status(404).json({ error: 'Invoice not found', code: 'NOT_FOUND' });

    const { data: invoice, error: fetchErr } = await supabaseAdmin.from('BusinessInvoice').select('id, status, payment_id, plan_post_id, quote_part')
      .eq('id', invoiceId).eq('business_user_id', businessId).maybeSingle();
    if (fetchErr || !invoice || invoice.plan_post_id) return res.status(404).json({ error: 'Invoice not found', code: 'NOT_FOUND' });
    if (invoice.status === 'paid') return res.status(400).json({ error: 'Cannot void a paid invoice', code: 'ALREADY_PAID' });
    if (invoice.status === 'void') return res.status(400).json({ error: 'Invoice is already voided', code: 'ALREADY_VOID' });
    // A quote's deposit goes with its quote, never alone: an open quote would be left with nothing to accept it by.
    if (invoicePayments.isDeposit(invoice)) return res.status(409).json({ error: "This is a quote's deposit. Withdraw the quote instead.", code: 'QUOTE_DEPOSIT' });
    // A payer may have approved the card a moment ago: Stripe says so first, and a payment that went through stands.
    if (invoice.payment_id) {
      const check = await invoicePayments.finalize(invoiceId, { source: 'void_check' });
      if (check.outcome === 'paid') return res.status(400).json({ error: 'This was just paid, so it can\'t be voided. Refund it instead.', code: 'ALREADY_PAID' });
      // A capture is under way (the payer's confirm or the webhook has it): it is paid in a moment, or not at all.
      if (check.outcome === 'not_paid' && ['authorized', 'capture_pending'].includes(check.paymentStatus)) {
        return res.status(409).json({ error: 'A payment for this is going through right now. Try again in a moment.', code: 'PAYMENT_IN_PROGRESS' });
      }
    }

    // Conditional on the invoice still being unpaid: a payment confirmed meanwhile keeps it paid.
    const { data: updatedRows, error: updateErr } = await supabaseAdmin.from('BusinessInvoice')
      .update({ status: 'void', checkout_hold_until: null })
      .eq('id', invoiceId).eq('business_user_id', businessId).neq('status', 'paid').neq('status', 'void').select();
    if (updateErr) return res.status(500).json({ error: 'Failed to void invoice' });
    const updated = updatedRows?.[0];
    if (!updated) return res.status(409).json({ error: 'This invoice just changed. Reload to see its status.', code: 'INVOICE_CHANGED' });
    void audit({ businessUserId: businessId, actorUserId: req.user.id, action: 'finance.invoice_void', targetType: 'BusinessInvoice', targetId: invoiceId });
    // Its bill in the payer's Mail shows Void, leaves the Counter and stays readable (Mail tab, SRV-7).
    void invoiceBills.onInvoiceVoid(invoiceId);
    // A quote's final bill taken back (Wave C): its card offers to send it again.
    quoteCards.wakeCard(updated.quote_id);
    // A payment the payer started is let go, so their card isn't held for something that can't be paid. A capture
    // already in flight is refunded in full when it lands (invoicePayments.finalize). Never holds up the void.
    if (invoice.payment_id) {
      invoicePayments.finalize(invoiceId, { paymentId: invoice.payment_id, source: 'void' }).catch((err) => {
        logger.warn('Void invoice: payment hold not released', { invoiceId, error: err.message });
      });
    }
    const [row] = await businessRows([updated]);
    res.json({ invoice: row });
  } catch (err) {
    sendError(res, err, 'Failed to void invoice', 'Void invoice error');
  }
});

// ============ THE MONEY HUB'S SWITCHES ============

/**
 * GET /:businessId/money — what the signed-in team member's Money screens may show: their money permissions, the
 * business's switches (read for the business, so the apps can't read them through the user's own flag route), and
 * whether the business can take payments now. Any active team member; the screens themselves check again.
 */
router.get('/:businessId/money', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    const acting = await actingFor(req, res, null);
    if (!acting) return;
    const { getUserAccess } = require('../utils/businessPermissions');
    const access = await getUserAccess(businessId, req.user.id);
    const can = (perm) => access.permissions.includes(perm);
    const [payLinksOn, tipsOn, refundsOn, statementOn, ready, business, feeRule] = await Promise.all([
      isFeatureEnabled('business_pay_links', String(businessId)),
      isFeatureEnabled('business_invoice_tips', String(businessId)),
      isFeatureEnabled('business_invoice_refunds', String(businessId)),
      isFeatureEnabled('business_statement', String(businessId)),
      shared.payoutAccountReady(businessId).then(Boolean),
      payLinks.publicBusiness(businessId),
      // What its customers cost it, in words (money loop): the founding banner and the Money screen say this.
      senderQuote.feeRule(businessId).catch((err) => {
        logger.warn('Money hub fee rule skipped', { businessId, error: err.message });
        return null;
      }),
    ]);
    res.json({
      can_view: can('finance.view'),
      can_manage: can('finance.manage'),
      can_see_customers: can('insights.view'),
      // Wave C: show "Quote" in a customer's chat.
      can_quote: can('quotes.manage'),
      switches: { pay_links: payLinksOn, invoice_tips: tipsOn, invoice_refunds: refundsOn, statement: statementOn },
      payouts_ready: ready,
      verified_published: Boolean(business?.verified && business?.published),
      counter_qr_url: payLinksOn && business?.username ? payLinks.counterUrl(business.username) : null,
      fee_rule: feeRule,
    });
  } catch (err) {
    sendError(res, err, 'Failed to load money settings', 'Money hub error');
  }
});

// ============ PAY-LINKS AND THE COUNTER QR (business_pay_links) ============

const createPayLinkSchema = Joi.object({
  line_items: lineItemsSchema.required(),
  tax_cents: Joi.number().integer().min(0).optional(),
  tips_on: Joi.boolean().optional(),
  memo: Joi.string().max(1000).allow('', null).optional(),
  due_date: Joi.date().iso().allow(null).optional(),
  // The staff's own note of who it is for; never shown publicly.
  customer_label: Joi.string().max(120).allow('', null).optional(),
  recipient_email: Joi.string().email().max(320).allow('', null).optional(),
  client_request_id: Joi.string().uuid().optional(),
  // One of the business's bookings, whose guest has no account: the link becomes its bill.
  booking_id: Joi.string().uuid().allow(null).optional(),
});

/**
 * POST /:businessId/pay-links — a single-use pay-link (https://pantopus.com/pay/<token>), optionally emailed once. A
 * verified business with a published page and payouts set up; finance.manage. Answers { invoice, email }; with a
 * `booking_id` that has a link already, that one, with 200.
 */
router.post('/:businessId/pay-links', verifyToken, validate(createPayLinkSchema), async (req, res) => {
  try {
    const { businessId } = req.params;
    if (!(await isFeatureEnabled('business_pay_links', String(businessId)))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    const acting = await actingFor(req, res, 'finance.manage', { needsVerified: true });
    if (!acting) return;
    const bill = req.body.booking_id
      ? await require('../services/scheduling/bookingMoney').payLinkBill({ businessId, bookingId: req.body.booking_id }) : null;
    if (bill?.standing) {
      const [standing] = await businessRows([bill.standing]);
      return res.json({ invoice: standing, email: { sent: Boolean(bill.standing.recipient_email), repeated: true } });
    }
    const subtotal = subtotalOf(req.body.line_items);
    const options = await tipsAndTax(req, res, subtotal);
    if (!options) return;
    const made = await payLinks.createPayLink({
      businessId, actorId: req.user.id, lineItems: req.body.line_items, taxCents: options.taxCents, tipsOn: options.tipsOn,
      memo: req.body.memo || null, dueDate: req.body.due_date || null, customerLabel: req.body.customer_label || null,
      recipientEmail: req.body.recipient_email || null, clientRequestId: req.body.client_request_id || null, bill,
    });
    // One line for a link, however often the same request is sent: an answer that repeats one made nothing.
    if (!made.email?.repeated) {
      void audit({ businessUserId: businessId, actorUserId: req.user.id, action: 'finance.pay_link_create', targetType: 'BusinessInvoice',
        targetId: made.invoice.id, metadata: { total_cents: made.invoice.total_cents, emailed: Boolean(made.email?.sent) } });
    }
    const [row] = await businessRows([made.invoice]);
    res.status(bill && made.email.repeated ? 200 : 201).json({ invoice: row, email: made.email });
  } catch (err) {
    sendError(res, err, 'Failed to make the payment link', 'Create pay-link error');
  }
});

/** The counter QR as the business sees it, or null when the business has no username yet. */
async function counterQrView(businessId) {
  const business = await payLinks.publicBusiness(businessId);
  if (!business?.username) return null;
  const ready = Boolean(await shared.payoutAccountReady(businessId));
  return {
    url: payLinks.counterUrl(business.username),
    tips_on: business.counter_qr_tips_on,
    tips_available: await isFeatureEnabled('business_invoice_tips', String(businessId)),
    ready: ready && business.verified && business.published,
    verified: business.verified,
    not_ready_text: !ready ? 'Set up payouts first.' : (!business.verified || !business.published)
      ? 'The counter QR works once Pantopus has verified your business and its page is published.' : null,
  };
}

/** GET /:businessId/counter-qr — the counter QR's link and whether it asks for a tip (finance.view). */
router.get('/:businessId/counter-qr', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    if (!(await isFeatureEnabled('business_pay_links', String(businessId)))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    const acting = await actingFor(req, res, 'finance.view');
    if (!acting) return;
    const view = await counterQrView(businessId);
    if (!view) return res.status(409).json({ error: 'Choose a username for this business first.', code: 'NO_USERNAME' });
    res.json(view);
  } catch (err) {
    sendError(res, err, 'Failed to load the counter QR', 'Counter QR error');
  }
});

/** PATCH /:businessId/counter-qr { tips_on } — whether the counter asks for a tip (finance.manage). */
router.patch('/:businessId/counter-qr', verifyToken, validate(Joi.object({ tips_on: Joi.boolean().required() })), async (req, res) => {
  try {
    const { businessId } = req.params;
    if (!(await isFeatureEnabled('business_pay_links', String(businessId)))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    if (!(await actingFor(req, res, 'finance.manage'))) return;
    if (req.body.tips_on && !(await isFeatureEnabled('business_invoice_tips', String(businessId)))) {
      return res.status(422).json({ error: "Tips aren't available for this business yet.", code: 'TIPS_UNAVAILABLE' });
    }
    const { error } = await supabaseAdmin.from('BusinessProfile').update({ counter_qr_tips_on: req.body.tips_on }).eq('business_user_id', businessId);
    if (error) throw error;
    void audit({ businessUserId: businessId, actorUserId: req.user.id, action: 'finance.counter_qr_tips', metadata: { tips_on: req.body.tips_on } });
    // The same shape as GET, so the apps don't read it again.
    res.json((await counterQrView(businessId)) || { tips_on: req.body.tips_on });
  } catch (err) {
    sendError(res, err, 'Failed to change the counter QR', 'Counter QR change error');
  }
});

const counterSchema = Joi.object({
  amount_cents: Joi.number().integer().required(),
  tip_cents: Joi.number().integer().min(0).allow(null).default(0),
  memo: Joi.string().max(60).allow('', null),
  expected_total_cents: Joi.number().integer().min(0).allow(null),
  client_request_id: Joi.string().uuid(),
  offer_redemption_id: Joi.string().uuid().allow(null),
  // The same coupon by the code printed on it (services/coupons/savedCoupons.couponFrom).
  offer_code: Joi.string().trim().max(40).allow('', null),
});

/** POST /:businessId/counter-pay/quote { amount_cents, tip_cents } — the counter's lines and tip choices; nothing saved. */
router.post('/:businessId/counter-pay/quote', verifyToken, couponCodeLimiter, validate(counterSchema), async (req, res) => {
  try {
    if (!UUID.test(String(req.params.businessId))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    res.json({ pay: await payLinks.counterQuote(req.params.businessId, {
      amountCents: req.body.amount_cents, tipCents: req.body.tip_cents || 0,
      offerRedemptionId: await couponFrom(req.body, { businessUserId: req.params.businessId, buyerId: req.user.id }), viewerId: req.user.id,
    }) });
  } catch (err) {
    sendError(res, err, 'Failed to price this payment', 'Counter quote error');
  }
});

/**
 * POST /:businessId/counter-pay — a signed-in customer pays the business at its counter: a fresh invoice of their own
 * for the amount they typed, and its payment sheet. Confirm through POST /invoices/:invoice_id/confirm.
 */
router.post('/:businessId/counter-pay', verifyToken, financialWriteLimiter, couponCodeLimiter, validate(counterSchema.keys({
  client_request_id: Joi.string().uuid().required(),
})), async (req, res) => {
  try {
    if (!UUID.test(String(req.params.businessId))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    const sheet = await payLinks.startCounter({
      businessId: req.params.businessId, viewer: { id: req.user.id }, amountCents: req.body.amount_cents, memo: req.body.memo || null,
      tipCents: req.body.tip_cents || 0, expectedTotalCents: req.body.expected_total_cents ?? null, clientRequestId: req.body.client_request_id,
      offerRedemptionId: await couponFrom(req.body, { businessUserId: req.params.businessId, buyerId: req.user.id }),
    });
    res.json(sheet);
  } catch (err) {
    sendError(res, err, 'Failed to start this payment', 'Counter pay error');
  }
});

// ============ PAYMENTS AND REFUNDS ============

/** True when the business has the money hub's reads on (its statement or its refunds). */
async function moneyReadsOn(businessId) {
  const [statement, refundsOn] = await Promise.all([
    isFeatureEnabled('business_statement', String(businessId)),
    isFeatureEnabled('business_invoice_refunds', String(businessId)),
  ]);
  return statement || refundsOn;
}

/** GET /:businessId/payments?kind=&before=&limit= — the business's captured payments across every rail, newest first. */
router.get('/:businessId/payments', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    if (!(await moneyReadsOn(businessId))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    if (!(await actingFor(req, res, 'finance.view'))) return;
    const kinds = ['invoice', 'pay_link', 'counter_qr', 'booking', 'package', 'plan_spot', 'plan_bill', 'plan_tip'];
    const before = req.query.before && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before).toISOString() : null;
    res.json(await paymentViews.list(businessId, {
      kind: kinds.includes(req.query.kind) ? req.query.kind : null, before, limit: req.query.limit,
    }));
  } catch (err) {
    sendError(res, err, 'Failed to load payments', 'List business payments error');
  }
});

/** GET /:businessId/payments/:paymentId — one payment: its lines, payout and what can be refunded now. */
router.get('/:businessId/payments/:paymentId', verifyToken, async (req, res) => {
  try {
    const { businessId, paymentId } = req.params;
    if (!(await moneyReadsOn(businessId))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    if (!(await actingFor(req, res, 'finance.view'))) return;
    if (!UUID.test(String(paymentId))) return res.status(404).json({ error: 'Payment not found', code: 'NOT_FOUND' });
    const payment = await paymentViews.readBusinessPayment(businessId, paymentId);
    if (!payment) return res.status(404).json({ error: 'Payment not found', code: 'NOT_FOUND' });
    res.json({ payment: await paymentViews.detail(payment) });
  } catch (err) {
    sendError(res, err, 'Failed to load the payment', 'Business payment detail error');
  }
});

const refundSchema = Joi.object({
  amount_cents: Joi.number().integer().min(1).allow(null),
  reason: Joi.string().valid('requested_by_customer', 'duplicate', 'other').default('requested_by_customer'),
  note: Joi.string().max(500).allow('', null),
  client_request_id: Joi.string().uuid().required(),
  // What the business's screen showed as already refunded: a new refund from a stale screen is refused (409).
  expected_refunded_cents: Joi.number().integer().min(0).optional(),
});

/**
 * POST /:businessId/payments/:paymentId/refund — the business refunds an invoice, pay-link, counter payment, booking
 * or package, all of it (amount_cents null) or a part, until it is paid out (behind business_invoice_refunds). A retry
 * with the same client_request_id is the same refund, never a second.
 */
router.post('/:businessId/payments/:paymentId/refund', verifyToken, validate(refundSchema), async (req, res) => {
  try {
    const { businessId, paymentId } = req.params;
    if (!(await isFeatureEnabled('business_invoice_refunds', String(businessId)))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    if (!(await actingFor(req, res, 'finance.manage'))) return;
    if (!UUID.test(String(paymentId))) return res.status(404).json({ error: 'Payment not found', code: 'NOT_FOUND' });
    const result = await businessRefunds.refundBusinessPayment({
      businessId, paymentId, amountCents: req.body.amount_cents ?? null, reason: req.body.reason, note: req.body.note || null,
      clientRequestId: req.body.client_request_id, actorId: req.user.id,
      expectedRefundedCents: req.body.expected_refunded_cents ?? null,
    });
    res.json({ refund: result.refund, payment: await paymentViews.detail(result.payment) });
  } catch (err) {
    sendError(res, err, 'Failed to refund the payment', 'Business refund error');
  }
});

// GET /:businessId/statement?month=YYYY-MM (the business graph's shared contract 5.4): behind business_statement (read
// for the business), for staff with finance.view.
router.get('/:businessId/statement', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    if (!(await isFeatureEnabled('business_statement', String(businessId)))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    if (!(await actingFor(req, res, 'finance.view'))) return;
    const statement = await require('../services/businessStatement').statementFor(businessId, req.query.month);
    if (!statement) return res.status(422).json({ error: 'Choose a month as YYYY-MM.', code: 'VALIDATION', field: 'month' });
    return res.json(statement);
  } catch (err) {
    logger.error('Statement failed', { businessId: req.params.businessId, error: err.message });
    return res.status(500).json({ error: 'Failed to load the statement' });
  }
});

/**
 * GET /:businessId/statement.csv?month=YYYY-MM — the month as a spreadsheet (same switch and permission). Cells a
 * spreadsheet would run as a formula are neutralized.
 */
router.get('/:businessId/statement.csv', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    if (!(await isFeatureEnabled('business_statement', String(businessId)))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    if (!(await actingFor(req, res, 'finance.view'))) return;
    const statementService = require('../services/businessStatement');
    const statement = await statementService.statementFor(businessId, req.query.month);
    if (!statement) return res.status(422).json({ error: 'Choose a month as YYYY-MM.', code: 'VALIDATION', field: 'month' });
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="pantopus-statement-${statement.month}.csv"`);
    res.set('Cache-Control', 'no-store');
    return res.send(statementService.statementCsv(statement));
  } catch (err) {
    logger.error('Statement CSV failed', { businessId: req.params.businessId, error: err.message });
    return res.status(500).json({ error: 'Failed to load the statement' });
  }
});

// ============ PEOPLE YOU KNOW (business_statement or business_insights_v2) ============

/** Whether the business has its customer list: the monthly statement's switch or Insights v2's (Wave F). */
async function customersOn(businessId) {
  const on = await Promise.all(customers.CUSTOMER_SWITCHES.map((flag) => isFeatureEnabled(flag, String(businessId))));
  return on.some(Boolean);
}

/** Whether the acting staff member may see money (finance.view; F-INV-4). Throws a 503 when it can't be checked. */
async function seesMoney(acting, businessId) {
  if (acting.actor.role_base === 'owner') return true;
  return hasPermission(businessId, acting.actor.user_id, 'finance.view', { throwOnError: true });
}

/** Whether the acting staff member may write the team's tags and notes: an owner or admin, or who answers the inbox. */
async function editsNotes(acting, businessId) {
  if (['owner', 'admin'].includes(acting.actor.role_base)) return true;
  return canReplyInInbox(businessId, acting.actor.user_id);
}

/**
 * GET /:businessId/customers?q=&filter=all|pantopus|own|repeat|new&tag=&cursor=&limit= — first names only
 * (insights.view). What each person paid (paid_cents, paid_text) only for staff with finance.view. Answers too the
 * team's tags in use (tags_used) and what the caller may do (can_view_finance, can_edit_notes).
 */
router.get('/:businessId/customers', verifyToken, async (req, res) => {
  try {
    const { businessId } = req.params;
    if (!(await customersOn(businessId))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    const acting = await actingFor(req, res, 'insights.view');
    if (!acting) return;
    const filter = ['all', 'pantopus', 'own', 'repeat', 'new'].includes(req.query.filter) ? req.query.filter : 'all';
    const notesOn = await isFeatureEnabled('business_insights_v2', String(businessId));
    const [list, money, notes] = await Promise.all([
      customers.listCustomers(businessId, { q: req.query.q, filter, cursor: req.query.cursor, limit: req.query.limit,
        tag: notesOn && typeof req.query.tag === 'string' ? req.query.tag : null }),
      seesMoney(acting, businessId),
      notesOn ? editsNotes(acting, businessId) : false,
    ]);
    let rows = money ? list.customers : list.customers.map(customers.rowWithoutMoney);
    if (!notesOn) rows = rows.map(customers.rowWithoutNotes);
    const { tags_used: tagsUsed, ...rest } = list;
    res.json({ ...rest, customers: rows, ...(notesOn ? { tags_used: tagsUsed } : {}),
      // What this staff member may do here, so the apps show only what the server allows.
      can_view_finance: money, can_edit_notes: notes });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: "Couldn't load people right now. Please try again.", code: err.code });
    sendError(res, err, 'Failed to load customers', 'Customer list error');
  }
});

/**
 * GET /:businessId/customers/:userId/history — this customer's dealings with the business (insights.view; amounts only
 * for staff with finance.view).
 */
router.get('/:businessId/customers/:userId/history', verifyToken, async (req, res) => {
  try {
    const { businessId, userId } = req.params;
    if (!(await customersOn(businessId))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    const acting = await actingFor(req, res, 'insights.view');
    if (!acting) return;
    const [found, money, notesOn] = await Promise.all([customers.history(businessId, userId), seesMoney(acting, businessId),
      isFeatureEnabled('business_insights_v2', String(businessId))]);
    if (!found) return res.status(404).json({ error: 'Customer not found', code: 'NOT_FOUND' });
    const shown = money ? found : customers.historyWithoutMoney(found);
    res.json(notesOn ? shown : { ...shown, customer: customers.rowWithoutNotes(shown.customer) });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: "Couldn't load this right now. Please try again.", code: err.code });
    sendError(res, err, 'Failed to load the customer', 'Customer history error');
  }
});

/**
 * PATCH /:businessId/customers/:userId/meta — { tags?, private_note? }: the team's own tags (up to 5) and private note
 * (up to 500 characters; null or "" clears it) on a customer (Wave F, decision F2). For staff with insights.view who
 * may answer in the business's inbox, or an owner or admin. 404 when the person isn't the business's customer to see
 * (none, hidden themselves, or a block either way). Behind business_insights_v2.
 */
router.patch('/:businessId/customers/:userId/meta', verifyToken, async (req, res) => {
  try {
    const { businessId, userId } = req.params;
    if (!(await isFeatureEnabled('business_insights_v2', String(businessId)))) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    const acting = await actingFor(req, res, 'insights.view');
    if (!acting) return;
    if (!(await editsNotes(acting, businessId))) {
      return res.status(403).json({ error: "Your role on this business's team doesn't allow that.", code: 'not_allowed' });
    }
    const meta = customers.checkedMeta(req.body || {});
    const saved = await customers.updateMeta(businessId, userId, meta, acting.actor.user_id);
    if (!saved) return res.status(404).json({ error: 'Customer not found', code: 'NOT_FOUND' });
    res.json({ customer: (await seesMoney(acting, businessId)) ? saved : customers.rowWithoutMoney(saved) });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE' || err.code === 'AUTHORIZATION_UNAVAILABLE') {
      return res.status(503).json({ error: "Couldn't save this right now. Please try again.", code: err.code });
    }
    sendError(res, err, 'Failed to save', 'Customer meta error');
  }
});

module.exports = router;
module.exports._test = { knownInvoiceRecipients, payerView, businessRows, subtotalOf };
