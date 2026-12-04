'use strict';

/**
 * The money loop (December 3), mounted at /api/money. A person's side of paying and being paid, in one place:
 *
 *   GET  /to-pay                  how many requests the signed-in person owes now (the side menu's "To pay" count)
 *   GET  /cards/:invoiceId        the live money card of an invoice or request, for one of its two parties
 *   GET  /emails/stop?i=&s=       the email's stop link: no more invoice or request emails from that sender (no sign-in)
 *   POST /emails/stop?i=&s=       the same, as the mail app's one-click unsubscribe
 *
 * The rules and shapes are in the build's contract; services/moneyCards.js reads and writes the card.
 */

const express = require('express');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const supabaseAdmin = require('../config/supabaseAdmin');
const moneyCards = require('../services/moneyCards');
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

module.exports = router;
