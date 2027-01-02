'use strict';

/**
 * The email a person gets when an invoice or a person's request arrives (money loop, founder December 3: "Email to a
 * person when a request arrives: yes"). One per invoice or request, sent only by the call that made it (never on a
 * retry): who it is from, what it is for, the amount, and a link that opens it on the web. Nothing goes when either
 * has blocked the other (but the bill of a job booked before the block: invoices.sendingRule), or when the address asked
 * for no more requests from that sender (EmailSuppression, the pay
 * link's rule: the stop link and the mail app's one-click header). Never throws.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { money } = require('./businessMoney/shared');

function webBase() {
  return String(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');
}

const hashEmail = (email) => crypto.createHash('sha256').update(String(email || '').trim().toLowerCase()).digest('hex');

// Signs the stop link so nobody can stop another person's emails by guessing an id. CSRF_SECRET is required in
// production and shared by every instance, so a link keeps working across restarts.
function stopSignature(invoiceId) {
  const secret = process.env.CSRF_SECRET || process.env.SUPABASE_JWT_SECRET || '';
  return crypto.createHmac('sha256', `money-email-stop:${secret}`).update(String(invoiceId).toLowerCase()).digest('hex').slice(0, 32);
}
function stopSignatureOk(invoiceId, signature) {
  const expected = Buffer.from(stopSignature(invoiceId));
  const given = Buffer.from(String(signature || ''));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/** The sender of an invoice or request: the business, or the person who asked. */
function senderOf(invoice) {
  return invoice.business_user_id;
}
function ownerTypeOf(account) {
  return account?.account_type === 'business' ? 'business' : 'user';
}

/**
 * Emails the payer that `invoice` arrived (or, with `wasDueText`, the one reminder that its due day has passed).
 * `senderName` is how the card names the sender. Answers { sent, reason? }.
 */
async function sendArrivalEmail(invoice, { senderName, whatFor, link = `${webBase()}/app/invoice/${invoice?.id}`, isQuote = false, acrossBlock = false, wasDueText = null }) {
  try {
    const payerId = invoice.recipient_user_id;
    const senderId = senderOf(invoice);
    if (!payerId || !senderId) return { sent: false, reason: 'no_payer' };
    const { isBlocked } = require('./blockService');
    const [{ data: payer, error: payerError }, { data: sender }, blocked] = await Promise.all([
      supabaseAdmin.from('User').select('id, email, account_type').eq('id', payerId).maybeSingle(),
      supabaseAdmin.from('User').select('id, account_type').eq('id', senderId).maybeSingle(),
      isBlocked(payerId, senderId),
    ]);
    if (payerError || !payer?.email) return { sent: false, reason: 'no_address' };
    // A block stops it, but the bill of a job booked before the block, which its sender already allowed (acrossBlock).
    if (blocked && !acrossBlock) return { sent: false, reason: 'blocked' };
    const { data: suppressed, error: suppressionError } = await supabaseAdmin.from('EmailSuppression').select('id')
      .eq('email_hash', hashEmail(payer.email)).eq('owner_type', ownerTypeOf(sender)).eq('owner_id', senderId).limit(1).maybeSingle();
    if (suppressionError) return { sent: false, reason: 'unchecked' };
    if (suppressed) return { sent: false, reason: 'opted_out' };
    const isPerson = invoice.way_in === 'person_request';
    const stop = `?i=${encodeURIComponent(invoice.id)}&s=${stopSignature(invoice.id)}`;
    const result = await require('./emailService').sendMoneyRequestEmail({
      toEmail: payer.email,
      fromName: senderName,
      isPerson,
      isQuote,
      whatFor,
      amountText: money(invoice.total_cents),
      wasDueText,
      link,
      stopLink: `${webBase()}/api/money/emails/stop${stop}`,
      oneClickStopLink: `${webBase()}/api/money/emails/stop${stop}`,
    });
    return result?.success ? { sent: true } : { sent: false, reason: 'email_unavailable' };
  } catch (err) {
    logger.warn('moneyEmails.arrival_failed', { invoiceId: invoice?.id, error: err.message });
    return { sent: false, reason: 'email_unavailable' };
  }
}

/**
 * Emails the customer that a quote arrived (Wave C): the same rules, once, and the link opens the conversation.
 * Answers { sent, reason? }. Never throws.
 */
async function sendQuoteEmail(quote, { senderName }) {
  return sendArrivalEmail(
    { id: quote.id, business_user_id: quote.business_user_id, recipient_user_id: quote.customer_user_id, total_cents: quote.total_cents },
    { senderName, whatFor: quote.source_gig_id ? `${quote.title} (they saw your task on Pantopus)` : quote.title, link: `${webBase()}/app/chat/${quote.room_id}`, isQuote: true },
  );
}

/** What a stop link is about: an invoice or request, or a quote (its customer as the recipient). Null for neither. */
async function stopLinkRow(id) {
  const { data: invoice } = await supabaseAdmin.from('BusinessInvoice').select('id, business_user_id, recipient_user_id').eq('id', id).maybeSingle();
  if (invoice) return invoice;
  const { data: quote } = await supabaseAdmin.from('BusinessQuote').select('id, business_user_id, customer_user_id').eq('id', id).maybeSingle();
  return quote ? { id: quote.id, business_user_id: quote.business_user_id, recipient_user_id: quote.customer_user_id } : null;
}

/**
 * The stop link: the payer of this invoice gets no more invoice or request emails from its sender. Answers the
 * sender's name when it worked, null for a bad link. Safe to repeat.
 */
async function stopEmails(invoiceId, signature) {
  if (!/^[0-9a-f-]{36}$/i.test(String(invoiceId || '')) || !stopSignatureOk(invoiceId, signature)) return null;
  const invoice = await stopLinkRow(invoiceId);
  if (!invoice?.recipient_user_id) return null;
  const [{ data: payer }, { data: sender }] = await Promise.all([
    supabaseAdmin.from('User').select('email').eq('id', invoice.recipient_user_id).maybeSingle(),
    supabaseAdmin.from('User').select('id, name, username, account_type').eq('id', invoice.business_user_id).maybeSingle(),
  ]);
  if (!payer?.email || !sender) return null;
  const scope = { email_hash: hashEmail(payer.email), owner_type: ownerTypeOf(sender), owner_id: sender.id };
  const { data: existing } = await supabaseAdmin.from('EmailSuppression').select('id').match(scope).limit(1).maybeSingle();
  if (!existing) {
    const { error } = await supabaseAdmin.from('EmailSuppression').insert({ ...scope, reason: 'money_request_unsubscribe' });
    if (error) throw error;
  }
  const { partiesFor, partyOf } = require('./moneyCards');
  const { people, accounts } = await partiesFor([invoice]);
  return partyOf(sender.id, people, accounts).name;
}

module.exports = { sendArrivalEmail, sendQuoteEmail, stopEmails, stopSignature };
