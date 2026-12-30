'use strict';

/**
 * Who is opening an order placed without an account (V2.1 M41; the founder, December 28, 2026).
 *
 * The link in a guest's emails names their order, and links get forwarded. So the link alone shows the shop and how far the order
 * is. What was bought, what it cost, where to pick it up, the pickup code, cancelling and saving it to an account wait for six
 * digits sent to the email it was ordered with.
 *
 *  - The digits work for ten minutes, for five tries, once. Where that stands is on the order (guest_order_proof), as a keyed hash.
 *  - The right digits give a proof: signed, for this one order and the token it was placed with, for twelve hours. It opens nothing else.
 *  - It ends early when the order is saved to an account, or when its checks are revoked (`epoch`).
 *  - Paying proves nothing about an email. The page that paid can still confirm its own payment, and call off one it never finished.
 *
 * The digits and the proof are never logged and never in an address. Other purchases made without an account keep their own rules.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const guestCheckout = require('./guestCheckout');

const PROOF_MS = 12 * 60 * 60 * 1000;
const CODE_MINUTES = 10;
const RESEND_SECONDS = 60;

const { fail, keys, sign, same } = guestCheckout;
const unavailable = () => fail(503, 'UNAVAILABLE', "We couldn't do that right now. Please try again in a moment.");
const REFUSALS = {
  NOT_FOUND: [404, 'NOT_FOUND', 'Not found'],
  CLAIMED: [409, 'ORDER_CLAIMED', 'This order is saved to a Pantopus account. Sign in to that account to open it.'],
  TOO_SOON: [429, 'CODE_TOO_SOON', 'We just sent you an email. Give it a minute before asking for another.'],
  TOO_MANY: [429, 'CODE_TOO_MANY', "We've sent as many emails as we can for this order today. Please try again tomorrow."],
  EXPIRED: [410, 'CODE_EXPIRED', 'Those digits have run out. Ask for new ones.'],
  NO_TRIES: [429, 'CODE_NO_TRIES', 'Those digits have been tried too many times. Ask for new ones.'],
  CHANGED: [409, 'TRY_AGAIN', "The email on this order was just changed. Please try again."],
  WRONG: [422, 'CODE_WRONG', "Those digits aren't right."],
};
function refusal(answer) {
  const [status, code, message] = REFUSALS[answer.error] || REFUSALS.NOT_FOUND;
  const left = answer.tries_left;
  return fail(status, code, answer.error === 'WRONG' ? `${message} You have ${left} ${left === 1 ? 'try' : 'tries'} left.` : message,
    answer.retry_at ? { details: { retry_at: new Date(answer.retry_at).toISOString() } } : {});
}

/** Which round of checks an order is in: a revoke ends the ones before. */
const epochOf = (order) => order.guest_proof?.epoch || 0;
const codeHash = (orderId, code) => sign(keys()[0], `pantopus:guest-order-code:v1:${orderId}:${code}`);

async function move(order, action, hash = null, email = null) {
  const { data, error } = await supabaseAdmin.rpc('guest_order_proof', {
    p_order_id: order.id, p_token_hash: order.guest_token_hash, p_action: action, p_code_hash: hash, ...(email ? { p_email: email } : {}),
  });
  if (error || !data) {
    logger.error('guestProof.failed', { orderId: order.id, action, error: error?.message });
    throw unavailable();
  }
  return data;
}

/** Emails new digits to the address the order was placed with. Answers { resend_seconds }, never the address. */
async function send(order, businessName) {
  // Saved to an account since, it has no email of its own any more.
  if (order.customer_user_id) throw refusal({ error: 'CLAIMED' });
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const hash = codeHash(order.id, code);
  const made = await move(order, 'issue', hash, order.guest_email);
  if (!made.ok) throw refusal(made);
  const sent = await require('./emailService').sendGuestOrderCodeEmail({ toEmail: order.guest_email, code, businessName, minutes: CODE_MINUTES })
    .catch((err) => ({ success: false, error: err.message }));
  if (sent?.success === false) {
    logger.warn('guestProof.email_not_sent', { orderId: order.id });
    await move(order, 'unsent', hash).catch(() => null);
    throw fail(503, 'EMAIL_NOT_SENT', "We couldn't send the email. Please try again in a moment.");
  }
  return { resend_seconds: RESEND_SECONDS };
}

/** The proof for these digits: { guest_proof, guest_proof_expires_at, guest_proof_seconds }. Throws why not. */
async function check(order, typed) {
  const code = String(typed || '').trim();
  if (!/^\d{6}$/.test(code)) throw fail(422, 'VALIDATION', 'Type the six digits from the email.', { field: 'code' });
  const done = await move(order, 'check', codeHash(order.id, code));
  if (!done.ok) throw refusal(done);
  const exp = Math.floor((Date.now() + PROOF_MS) / 1000);
  const body = Buffer.from(JSON.stringify([1, order.id, order.guest_token_hash.slice(0, 32), done.epoch, exp])).toString('base64url');
  return { guest_proof: `${body}.${sign(keys()[0], `pantopus:guest-order-proof:v1:${body}`)}`, guest_proof_expires_at: new Date(exp * 1000).toISOString(),
    guest_proof_seconds: PROOF_MS / 1000 };
}

/** What this proof gives for this order now: { epoch, exp }, or null when it opens nothing. Never throws. */
function grantOf(order, proof) {
  if (!order?.guest_token_hash || order.customer_user_id || typeof proof !== 'string' || proof.length > 600) return null;
  const [body, signature, extra] = proof.split('.');
  if (!body || !signature || extra !== undefined || !keys().some((key) => same(signature, sign(key, `pantopus:guest-order-proof:v1:${body}`)))) return null;
  try {
    const [version, id, ref, epoch, exp] = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    const good = version === 1 && id === order.id && ref === order.guest_token_hash.slice(0, 32) && epoch === epochOf(order) && exp * 1000 > Date.now();
    return good ? { epoch, exp } : null;
  } catch (_) {
    return null;
  }
}

/** Whether this proof opens this order now. */
const proven = (order, proof) => Boolean(grantOf(order, proof));

/** Whether somebody has shown they read the email this order was placed with. */
const emailProven = (order) => Boolean(order.guest_proof?.proven_at);

/** Ends every proof of this order made so far. */
const revoke = (order) => move(order, 'revoke');

/** A mistyped address put right: `email` takes its place and every proof and save link made with the old one ends, in one change. */
async function correct(order, email) {
  const done = await move(order, 'correct', null, email);
  if (!done.ok) throw refusal(done);
}

/** What someone is told who has the link and not the proof. */
const needed = () => fail(403, 'PROVE_EMAIL', "Confirm the email you ordered with first. We'll send you six digits.");

module.exports = { send, check, proven, grantOf, epochOf, emailProven, revoke, correct, needed };
