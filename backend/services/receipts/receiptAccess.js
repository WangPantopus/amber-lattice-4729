'use strict';

/**
 * Who may open a receipt (Phase A, PA-06), and the answer that sends one. The person who paid, signed in; someone whose
 * booking it is by their confirmed email; or a guest holding that very purchase's token. A shop order's is only for the
 * account that ordered: a guest's token opens the order's own page, which asks for their email first. Everyone else gets the
 * same 404 as for a purchase that isn't there.
 */

const crypto = require('crypto');
const logger = require('../../utils/logger');
const receiptData = require('./receiptData');
const receiptPdf = require('./receiptPdfService');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
const GUEST_HEADER = 'x-guest-receipt-token';
const OWNER = { invoice: 'recipient_user_id', booking: 'invitee_user_id', package: 'buyer_user_id', plan: 'user_id', order: 'customer_user_id' };

const fail = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });
const notFound = () => fail(404, 'NOT_FOUND', "We couldn't find that receipt.");
const same = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();

function holdsToken({ kind, row }, token) {
  if (kind === 'order') return false;
  const saved = row.guest_token_hash || row.guest_checkout_token_hash;
  if (!saved || !TOKEN.test(String(token || ''))) return false;
  const given = Buffer.from(crypto.createHash('sha256').update(String(token)).digest('hex'));
  const kept = Buffer.from(String(saved));
  return given.length === kept.length && crypto.timingSafeEqual(given, kept);
}

async function isTheirs(doc, user) {
  if (!user) return false;
  if (doc.kind === 'order') return same(doc.row.customer_user_id, user.id);
  if (same(doc.row[OWNER[doc.kind]], user.id) || same(doc.payment?.payer_id, user.id)) return true;
  if (doc.kind !== 'booking' || doc.row.invitee_user_id || !doc.row.invitee_email) return false;
  return same(doc.row.invitee_email, await require('../scheduling/bookingService').confirmedEmailOf(user).catch(() => null));
}

/** The document `user` or a guest with `token` may open. `evenUnpaid`: an invoice before it is paid, too. Throws the refusal. */
async function open({ kind, id, user = null, token = null, evenUnpaid = false }) {
  if (!receiptData.KINDS.includes(kind) || !UUID.test(String(id || ''))) throw notFound();
  const doc = await receiptData.documentFor(kind, id);
  if (!doc || !(holdsToken(doc, token) || await isTheirs(doc, user))) throw notFound();
  if (!doc.paid && !evenUnpaid) throw fail(409, 'NOT_PAID', "This isn't paid yet, so it has no receipt.");
  return doc;
}

/** Sends a document as a PDF, shown in the page or (?download=1) saved. */
async function send(req, res, doc) {
  const pdf = await receiptPdf.render(doc);
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${receiptPdf.fileName(doc)}"`,
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex',
  });
  res.send(pdf);
}

function sendError(res, err) {
  if (err?.statusCode) return res.status(err.statusCode).json({ error: err.message, code: err.code });
  logger.error('receipts.failed', { error: err?.message });
  return res.status(503).json({ error: "We couldn't make this receipt right now. Please try again.", code: 'RECEIPT_UNAVAILABLE' });
}

module.exports = { GUEST_HEADER, open, send, sendError };
