'use strict';

/**
 * A customer's own side of what they buy (Phase A, PA-06).
 *
 *   /api/me/transactions
 *     GET /                              everything they have with businesses, one page (services/customerTransactions)
 *     GET /:kind/:id/receipt.pdf         the receipt of something they paid (kind: invoice, booking, package, plan)
 *   /api/invoices
 *     GET /:id/receipt.pdf               the receipt; before it is paid, the invoice. Signed in, or a guest's token
 *   /api/public/receipts                 (no account; a guest's token in the X-Guest-Receipt-Token header, never the URL)
 *     GET /:kind/:id/receipt.pdf
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const { clientIpKey } = require('../middleware/rateLimiter');
const logger = require('../utils/logger');
const transactions = require('../services/customerTransactions');
const receipts = require('../services/receipts/receiptAccess');

const router = express.Router();
const invoiceRouter = express.Router();
const publicRouter = express.Router();

// Drawing a PDF is work, and a guest has only a token: thirty a minute is plenty for someone reading.
const pdfLimiter = rateLimit({
  windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || clientIpKey(req),
  message: { error: 'Too many requests. Please try again in a minute.', code: 'RATE_LIMITED' },
});

router.get('/', verifyToken, async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await transactions.list(req.user, req.query));
  } catch (err) {
    if (err?.statusCode !== 400) logger.error('customerTransactions.list_failed', { error: err?.cause?.message || err?.message });
    res.status(err?.statusCode || 503).json({ error: err?.statusCode ? err.message : "We couldn't load this right now. Please try again.",
      code: err?.code && err.statusCode ? err.code : 'TRANSACTIONS_UNAVAILABLE' });
  }
});

router.get('/:kind/:id/receipt.pdf', verifyToken, pdfLimiter, async (req, res) => {
  try {
    await receipts.send(req, res, await receipts.open({ kind: req.params.kind, id: req.params.id, user: req.user }));
  } catch (err) {
    receipts.sendError(res, err);
  }
});

invoiceRouter.get('/:id/receipt.pdf', optionalAuth, pdfLimiter, async (req, res) => {
  try {
    const token = req.get(receipts.GUEST_HEADER);
    if (!req.user && !token) return res.status(401).json({ error: 'Sign in to open this.', code: 'UNAUTHORIZED' });
    return await receipts.send(req, res, await receipts.open({ kind: 'invoice', id: req.params.id, user: req.user, token, evenUnpaid: true }));
  } catch (err) {
    return receipts.sendError(res, err);
  }
});

publicRouter.get('/:kind/:id/receipt.pdf', pdfLimiter, async (req, res) => {
  try {
    await receipts.send(req, res, await receipts.open({ kind: req.params.kind, id: req.params.id, token: req.get(receipts.GUEST_HEADER) }));
  } catch (err) {
    receipts.sendError(res, err);
  }
});

module.exports = { router, invoiceRouter, publicRouter };
