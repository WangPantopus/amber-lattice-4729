'use strict';

/**
 * Paying a business without an account (Phase A): a pay-link, its counter, a booking, a package, a paid plan, or a
 * storefront order paid by card (Wave D; never one paid at pickup).
 *
 *  - A guest is whoever has no session and sends `guest_email`. They never get a "User" row; their purchase keeps their
 *    email and name, its "Payment" has no payer_id (is_guest), and both are theirs by one secret.
 *  - The secret is the receipt token: made from the purchase, the checkout's own request id (which only the guest's page
 *    knows) and the server's key, so a retry whose answer was lost gets the same one. Only its sha256 is saved. It
 *    confirms the payment and opens the receipt, also after the key changes.
 *  - A claim token is signed and expires. It names a purchase, so whoever signs in with it can save the purchase to their
 *    account (claim_guest_purchase, once). Neither token is ever logged.
 *  - A storefront order is the exception: its receipt token shows how far it is, and everything else waits for six digits
 *    emailed to the guest (guestProof.js). Its claim token is made only for someone who has that proof.
 *  - No answer says whether an email has an account.
 *  - GUEST_CHECKOUT=off stops every new guest payment (card testing); receipts, confirming and claiming still work.
 */

const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const { clientIpKey } = require('../utils/clientIpKey');

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const PER_EMAIL_PER_HOUR = 10;
// More than one network can start in an hour (guestStartLimiter), so nobody alone can stop a business taking payments.
const UNPAID_PER_BUSINESS_PER_HOUR = 240;
const UNPAID_STATES = ['authorize_pending', 'authorization_failed', 'canceled'];
const CLAIM_DAYS = 1;
const EMAIL_CLAIM_DAYS = 30;
const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, code, ...extra });
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

/** Where each kind of purchase is kept: its table, its token's column, and whose it is once claimed. */
const KINDS = {
  invoice: { table: 'BusinessInvoice', hash: 'guest_token_hash', owner: 'recipient_user_id' },
  booking: { table: 'Booking', hash: 'guest_checkout_token_hash', owner: 'invitee_user_id' },
  package: { table: 'PackageCredit', hash: 'guest_token_hash', owner: 'buyer_user_id' },
  plan: { table: 'PlanRequest', hash: 'guest_token_hash', owner: 'user_id' },
  // A storefront order paid by card (Wave D). Saving it to an account makes that account its customer.
  order: { table: 'BusinessOrder', hash: 'guest_token_hash', owner: 'customer_user_id' },
};

const available = () => String(process.env.GUEST_CHECKOUT || '').trim().toLowerCase() !== 'off';

// ── Keys and tokens ──────────────────────────────────────────

/** The keys in use, newest first: a claim signed before BOOKING_MANAGE_TOKEN_SECRET was set still holds. */
function keys() {
  const all = [String(process.env.BOOKING_MANAGE_TOKEN_SECRET || '').trim(), process.env.SUPABASE_SERVICE_ROLE_KEY].filter(Boolean);
  if (!all.length) throw new Error('No key to make a guest token with');
  return all;
}
const sign = (key, text) => crypto.createHmac('sha256', key).update(text).digest('base64url');

/** The receipt token of a purchase: { token, hash, ref }. `ref` (part of the hash) marks its payment, here and at Stripe. */
function receiptToken(kind, purchaseKey, requestId, key = keys()[0]) {
  const token = sign(key, `pantopus:guest-checkout:v1:${kind}:${String(purchaseKey).toLowerCase()}:${String(requestId).toLowerCase()}`);
  const hash = sha256(token);
  return { token, hash, ref: hash.slice(0, 32) };
}

/**
 * The receipt token a checkout goes on with: the one its purchase was started with, also when the key has changed since
 * (BOOKING_MANAGE_TOKEN_SECRET set while someone was paying), so a second tap or a try after a declined card is still
 * the same guest's. With no purchase held under an earlier key, today's. One key: nothing is read.
 */
async function receiptTokenFor(kind, purchaseKey, requestId) {
  const [now, ...earlier] = keys().map((key) => receiptToken(kind, purchaseKey, requestId, key));
  if (!earlier.length) return now;
  const { table, hash } = KINDS[kind];
  const { data, error } = await supabaseAdmin.from(table).select(hash).in(hash, earlier.map((made) => made.hash)).limit(1);
  if (error) {
    logger.warn('guestCheckout.token_unread', { kind, error: error.message });
    throw fail(503, 'UNAVAILABLE', "We couldn't start this payment. Please try again in a moment.");
  }
  return earlier.find((made) => made.hash === data?.[0]?.[hash]) || now;
}

const same = (a, b) => {
  const [x, y] = [Buffer.from(String(a)), Buffer.from(String(b))];
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const hashOf = (token) => (TOKEN.test(String(token || '')) ? sha256(token) : null);

/** Whether this token is the one the row was bought with. */
function opens(kind, row, token) {
  const hash = hashOf(token);
  const saved = row?.[KINDS[kind].hash];
  return Boolean(hash && saved && same(hash, saved));
}

/** The purchase a receipt token opens: { kind, row, payment }, or null. Throws (503) when it can't be read. */
async function rowForReceipt(token, kinds = Object.keys(KINDS)) {
  const hash = hashOf(token);
  if (!hash) return null;
  for (const kind of kinds) {
    const { data, error } = await supabaseAdmin.from(KINDS[kind].table).select('*').eq(KINDS[kind].hash, hash).limit(1);
    if (error) throw fail(503, 'UNAVAILABLE', "We couldn't open this receipt. Please try again.");
    const row = data?.[0];
    if (row && opens(kind, row, token)) return { kind, row, payment: await paymentOf(row) };
  }
  return null;
}

async function paymentOf(row) {
  if (!row.payment_id) return null;
  const { data, error } = await supabaseAdmin.from('Payment').select('*').eq('id', row.payment_id).maybeSingle();
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't open this receipt. Please try again.");
  return data;
}

/**
 * Whether a guest's purchase was saved to an account. Most kinds keep who in `claimed_by_user_id`; a storefront order
 * keeps no such column: the account it was saved to is its owner (`customer_user_id`).
 */
const isClaimed = (kind, row) => Boolean(row?.claimed_by_user_id || row?.[KINDS[kind].owner]);

// An order's claim tokens are of a second kind, made after its email was proven. The first kind went out in emails.
const CLAIM_VERSION = (kind) => (kind === 'order' ? 2 : 1);

/**
 * A token that saves this purchase to whoever signs in with it: { claim_token, claim_expires_at }; {} once it is claimed.
 * An order's comes from the `proof` of its email, and ends when that does: at the same time, or when its checks are revoked.
 */
function claimTokenFor({ kind, row, days = CLAIM_DAYS, proof = null }) {
  const hash = row?.[KINDS[kind].hash];
  if (!hash || isClaimed(kind, row)) return {};
  const grant = kind === 'order' ? require('./guestProof').grantOf(row, proof) : null;
  if (kind === 'order' && !grant) return {};
  const exp = grant ? grant.exp : Math.floor((Date.now() + days * DAY_MS) / 1000);
  const body = Buffer.from(JSON.stringify([CLAIM_VERSION(kind), kind, row.id, hash.slice(0, 32), exp, ...(grant ? [grant.epoch] : [])])).toString('base64url');
  return { claim_token: `${body}.${sign(keys()[0], `pantopus:guest-claim:v1:${body}`)}`, claim_expires_at: new Date(exp * 1000).toISOString() };
}

const proveAgain = () => fail(403, 'PROVE_EMAIL', "Open your order from the link in your email and confirm it's you. You can save it from there.");

/** What a claim token names: { kind, id, ref, exp, epoch? }, `exp` in seconds. Throws CLAIM_INVALID, or CLAIM_EXPIRED past its time. */
function readClaim(token) {
  const invalid = () => fail(404, 'CLAIM_INVALID', "This link isn't valid.");
  const [body, signature, extra] = String(token || '').slice(0, 600).split('.');
  if (!body || !signature || extra !== undefined || !keys().some((key) => same(signature, sign(key, `pantopus:guest-claim:v1:${body}`)))) throw invalid();
  let parts;
  try {
    parts = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch (_) {
    throw invalid();
  }
  const [version, kind, id, ref, exp, epoch] = Array.isArray(parts) ? parts : [];
  if (![1, 2].includes(version) || !KINDS[kind] || !UUID.test(String(id)) || !(Number(exp) > 0)) throw invalid();
  if (version !== CLAIM_VERSION(kind)) {
    if (kind !== 'order') throw invalid();
    throw proveAgain();
  }
  if (kind === 'order' && (!Number.isInteger(epoch) || exp * 1000 <= Date.now())) throw proveAgain();
  if (exp * 1000 <= Date.now()) throw fail(410, 'CLAIM_EXPIRED', 'This link has expired. Open the one in your newest receipt email.');
  return { kind, id, ref, exp, epoch };
}

/** "Save to Pantopus" in the receipt email; null when the purchase isn't a guest's to save, or is an order (saved from its own page). */
function saveLink({ kind, row }) {
  if (kind === 'order') return null;
  const { claim_token: token } = claimTokenFor({ kind, row, days: EMAIL_CLAIM_DAYS });
  const base = String(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');
  return token ? `${base}/claim-receipt?t=${encodeURIComponent(token)}` : null;
}

// ── Who is asking ────────────────────────────────────────────

const hasSession = (req) => Boolean(/^Bearer /.test(req.headers.authorization || '') || req.cookies?.pantopus_access);

/**
 * Signed in: verifyToken, exactly as before. No session, and the body carries a guest's `guest_email` or
 * `guest_receipt_token`: a guest (req.user null). Neither: verifyToken's own 401. A session that can't be checked right
 * now is never taken for a guest.
 */
function payerOrGuest(req, res, next) {
  const asGuest = Boolean(req.body?.guest_email || req.body?.guest_receipt_token);
  if (!asGuest) return verifyToken(req, res, next);
  if (!hasSession(req)) {
    req.user = null;
    return next();
  }
  return optionalAuth(req, res, () => {
    if (req.user) return verifyToken(req, res, next);
    if (req.authUnavailable) {
      return res.status(503).json({ error: "We couldn't check your sign-in. Please try again in a moment.", code: 'UNAVAILABLE' });
    }
    return next();
  });
}

/** Every start of a guest's payment from one network. Signed-in people have their own limits. */
const guestStartLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `guest-pay:${clientIpKey(req)}`,
  skip: (req) => Boolean(req.user?.id),
  message: { error: 'Too many payments were started from here. Please try again in a few minutes, or sign in.', code: 'TOO_MANY_GUEST_PAYMENTS' },
});

/**
 * Confirming a guest's payment, and opening or claiming what was bought: each needs a token nobody can guess, and someone
 * who has just paid on a busy network must not be turned away. Signed-in people have their own limits.
 */
const guestTokenLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `guest-token:${clientIpKey(req)}`,
  skip: (req) => Boolean(req.user?.id),
  message: { error: 'Too many requests. Please try again shortly.', code: 'TOO_MANY_REQUESTS' },
});

/** An email address somebody typed, as every guest's purchase keeps it. Throws when it can't be one. */
function emailFrom(typed, field = 'email', message = 'Enter the email address you ordered with.') {
  const email = String(typed || '').trim().toLowerCase();
  if (email.length > 320 || !EMAIL.test(email)) throw fail(422, 'VALIDATION', message, { field });
  return email;
}

/** The guest as they sent themselves: { email, name, requestId }. Throws what they are told when something is missing. */
function guestFrom(body = {}, { nameRequired = false } = {}) {
  if (!available()) throw fail(403, 'GUEST_CHECKOUT_OFF', 'Sign in to pay right now.');
  if (body.offer_redemption_id || body.offer_code) throw fail(403, 'SIGNIN_FOR_COUPON', 'Sign in to use a coupon.');
  const email = emailFrom(body.guest_email, 'guest_email', 'Enter an email address for your receipt.');
  // eslint-disable-next-line no-control-regex
  const name = String(body.guest_name || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (nameRequired && !name) throw fail(422, 'VALIDATION', 'Enter your name.', { field: 'guest_name' });
  if (!UUID.test(String(body.client_request_id || ''))) {
    throw fail(422, 'VALIDATION', 'This payment could not be started. Reload the page and try again.', { field: 'client_request_id' });
  }
  return { email, name: name || null, requestId: String(body.client_request_id).toLowerCase() };
}

/**
 * At most this many new guest payments an hour for one email, and this many for one business that nobody finished paying:
 * someone trying stolen cards leaves many, and a busy counter's paid ones never count against it.
 * Counted from the payments themselves, so every server counts the same. Throws when over, or when it can't be counted.
 * No `businessId`: only the email is counted (correctPayment, whose payment the business already has).
 */
async function checkLimits({ email, businessId = null }) {
  const since = new Date(Date.now() - HOUR_MS).toISOString();
  const count = () => supabaseAdmin.from('Payment').select('id', { count: 'exact', head: true }).eq('is_guest', true).gt('created_at', since);
  const [byEmail, byBusiness] = await Promise.all([
    count().eq('metadata->>guest_email_hash', sha256(email)),
    businessId ? count().eq('metadata->>business_user_id', businessId).in('payment_status', UNPAID_STATES) : { count: 0 },
  ]);
  if (byEmail.error || byBusiness.error) {
    logger.warn('guestCheckout.limits_unread', { error: (byEmail.error || byBusiness.error).message });
    throw fail(503, 'UNAVAILABLE', "We couldn't start this payment. Please try again in a moment.");
  }
  if ((byEmail.count || 0) >= PER_EMAIL_PER_HOUR || (byBusiness.count || 0) >= UNPAID_PER_BUSINESS_PER_HOUR) {
    logger.warn('guestCheckout.limited', { businessId, byEmail: byEmail.count, byBusiness: byBusiness.count });
    throw fail(429, 'TOO_MANY_GUEST_PAYMENTS', 'Too many payments were started. Please try again later, or sign in.');
  }
}

/**
 * A guest went back from paying and sent another email or name for the same unpaid payment: it counts towards the new
 * email from now on, within that email's limit, and Stripe has the new one too. Call it before the purchase keeps them.
 * Throws when the new email is over its limit, or when the payment can't be changed.
 */
async function correctPayment(paymentId, guest) {
  if (!paymentId) return;
  const failed = () => fail(503, 'UNAVAILABLE', "We couldn't save your changes. Please try again in a moment.");
  const { data: payment, error } = await supabaseAdmin.from('Payment').select('id, metadata, stripe_customer_id, captured_at')
    .eq('id', paymentId).eq('is_guest', true).is('payer_id', null).maybeSingle();
  if (error) throw failed();
  const emailHash = sha256(guest.email);
  const name = guest.name || null;
  const before = payment?.metadata || {};
  if (!payment || payment.captured_at || (before.guest_email_hash === emailHash && (before.guest_name || null) === name)) return;
  if (before.guest_email_hash !== emailHash) await checkLimits({ email: guest.email });
  const { error: saveError } = await supabaseAdmin.from('Payment').update({ metadata: { ...before, guest_name: name, guest_email_hash: emailHash } })
    .eq('id', payment.id).is('captured_at', null);
  if (saveError) throw failed();
  if (!payment.stripe_customer_id) return;
  // The receipt is ours and goes to the address on the purchase, so paying goes on without this one.
  await require('../stripe/stripeService').updateGuestCustomer(payment.stripe_customer_id, { email: guest.email, name })
    .catch((err) => logger.warn('guestCheckout.customer_not_corrected', { paymentId: payment.id, error: err.message }));
}

/** The payer a guest is, for the payment services: no account id, and how their payment is known. */
function guestPayer(guest, { hash, ref }) {
  return { id: null, guest: { email: guest.email, name: guest.name, hash, ref } };
}

/** Whether this payment is this payer's: their account's, or the guest's own. */
function isPayerOf(payment, viewer) {
  if (!payment) return false;
  if (viewer?.guest) return !payment.payer_id && payment.metadata?.guest_ref === viewer.guest.ref;
  return Boolean(viewer?.id) && payment.payer_id === viewer.id;
}

/** What a guest's payment is made with (stripeService.createPaymentIntentForGig's `guest`); null for an account. */
const paymentGuest = (viewer) => (viewer?.guest
  ? { ref: viewer.guest.ref, email: viewer.guest.email, name: viewer.guest.name, emailHash: sha256(viewer.guest.email),
    ...(viewer.guest.customerId ? { customerId: viewer.guest.customerId } : {}) } : null);

/** Text for an email's HTML. */
const escapeText = (text) => String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** A guest as the business reads them: "Ana R.", or "A guest" when they gave no name. */
function guestShortName(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'A guest';
  return words.length > 1 ? `${words[0]} ${words[words.length - 1].charAt(0).toUpperCase()}.` : words[0];
}

// ── Claiming ─────────────────────────────────────────────────

const CLAIM_REFUSALS = {
  INVALID: [404, "This link isn't valid.", 'CLAIM_INVALID'],
  ALREADY_CLAIMED: [409, 'This purchase is already saved to another account.'],
  PAYMENT_NOT_COMPLETE: [409, "This payment hasn't gone through yet."],
  OWN_BUSINESS: [400, "This was bought from your own business, so it can't be saved to your account."],
  REFUND_IN_PROGRESS: [409, 'A refund is going through for this. Please try again in a minute.'],
  ALREADY_IN_PLAN: [409, 'This account already has its own place in this plan.'],
};
function claimRefusal(code) {
  const [status, message, as] = CLAIM_REFUSALS[code] || CLAIM_REFUSALS.INVALID;
  return fail(status, as || code, message);
}

/** The purchase a claim token names, with its payment: { kind, row, payment }, and an order's check: { epoch, exp }. Throws the refusal when there is none. */
async function claimed(token) {
  const { kind, id, ref, epoch, exp } = readClaim(token);
  const { data: row, error } = await supabaseAdmin.from(KINDS[kind].table).select('*').eq('id', id).maybeSingle();
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't open this purchase. Please try again.");
  if (!row?.[KINDS[kind].hash] || !same(row[KINDS[kind].hash].slice(0, 32), ref)) throw claimRefusal('INVALID');
  // Its email was checked again since (a revoke): only a newer proof saves it.
  if (kind === 'order' && epoch !== require('./guestProof').epochOf(row)) throw proveAgain();
  return { kind, row, payment: await paymentOf(row), epoch, exp };
}

/** Saves the purchase to `userId`, once. Answers { kind, row, payment, already } as they stand after it. */
async function claim(token, userId) {
  const { kind, row, epoch, exp } = await claimed(token);
  const purchase = { p_id: row.id, p_user_id: userId, p_token_hash: row[KINDS[kind].hash] };
  // An order is saved only while the check of its email still holds, and the database looks at that once more under its locks.
  const { data, error } = kind === 'order'
    ? await supabaseAdmin.rpc('claim_proved_guest_order', { ...purchase, p_proof_epoch: epoch, p_proof_exp: exp })
    : await supabaseAdmin.rpc('claim_guest_purchase', { p_kind: kind, ...purchase });
  if (error?.code === '23505') throw claimRefusal('ALREADY_IN_PLAN');
  if (error || !data) {
    logger.error('guestCheckout.claim_failed', { kind, id: row.id, error: error?.message });
    throw fail(503, 'UNAVAILABLE', "We couldn't save this purchase. Please try again.");
  }
  if (data.error === 'PROVE_EMAIL') throw proveAgain();
  if (data.error) throw claimRefusal(data.error);
  const { data: now } = await supabaseAdmin.from(KINDS[kind].table).select('*').eq('id', row.id).maybeSingle();
  logger.info('guestCheckout.claimed', { kind, id: row.id, already: data.already });
  return { kind, row: now || row, payment: await paymentOf(now || row), already: data.already === true };
}

/** A business's public card on a receipt: { id, name, username, logo_url }. */
async function businessOf(businessId) {
  const { data } = await supabaseAdmin.from('User').select('id, name, username, profile_picture_url').eq('id', businessId).maybeSingle();
  return data ? { id: data.id, name: (data.name || data.username || 'The business').trim(), username: data.username || null, logo_url: data.profile_picture_url || null } : null;
}

/**
 * What each kind of purchase shows on its paid screen, and what saving it to an account sets off. Every answer has the
 * pay-link's paid screen's shape (businessMoney/payLinks.paidScreen).
 */
const kindOf = {
  invoice: {
    businessId: (row) => row.business_user_id,
    paidScreen: (row) => require('./businessMoney/payLinks').paidScreen(row),
    link: (row) => `/app/invoice/${row.id}`,
    title: (row) => String(row.line_items?.[0]?.description || 'Payment').slice(0, 120),
    async afterClaim(row, payment) {
      await require('./businessCustomers').recordBusinessContact({ businessUserId: row.business_user_id, userId: payment.payer_id, feature: 'invoice',
        wayIn: require('./businessMoney/invoicePayments').cameBy(row), basis: payment.fee_basis || 'own', at: row.paid_at });
      await require('./businessMoney/invoicePayments').fileReceipt(row, payment);
    },
    review: (row, name) => require('./businessMoney/payLinks').reviewFor(row, name),
  },
};

/**
 * The paid screen of a purchase that has no invoice, in the pay-link's shape: `lines` [{ key, label, cents }] end with
 * what was paid; `reference` is the purchase's own.
 */
async function screenOf({ row, payment: paid, businessId, payer, lines }) {
  // What reached them, when their bank sent a refund back (services/returnedRefunds.js).
  const returnedRefunds = require('./returnedRefunds');
  const returned = (await returnedRefunds.ofPayments([paid])).get(paid.id) || null;
  const payment = returnedRefunds.asReached(paid, returned);
  const { money, businessTimeZone } = require('./businessMoney/shared');
  const { problemMailto } = require('./businessMoney/payLinks');
  const [business, zone] = await Promise.all([businessOf(businessId), businessTimeZone(businessId)]);
  const name = business?.name || 'the business';
  const when = new Date(payment.captured_at);
  const { validTimezone } = require('../utils/timezone');
  // 'UTC' is a business that hasn't said where it is; one whose zone isn't a real one reads the same.
  const options = { timeZone: (zone !== 'UTC' && validTimezone(zone)) || 'America/Los_Angeles' };
  const paidText = `${new Intl.DateTimeFormat('en-US', { ...options, weekday: 'short', month: 'short', day: 'numeric' }).format(when)} · ${
    new Intl.DateTimeFormat('en-US', { ...options, hour: 'numeric', minute: '2-digit' }).format(when)}`;
  const reference = String(row.id).slice(0, 8).toUpperCase();
  const refunded = payment.refunded_amount || 0;
  const { amount_total: amount } = payment;
  return {
    // Never "paid" again: a screen like that is shown to staff.
    state: paid.payment_status === 'refunded_full' ? 'refunded' : 'paid',
    amount_cents: amount, amount_text: `Paid ${money(amount)}`, payer, paid_text: paidText, business_name: name,
    method_text: payment.metadata?.method_text || 'Card',
    lines: [...lines, { key: 'total', label: 'Paid', cents: amount }].map((line) => ({ ...line, text: line.text || money(line.cents) })),
    show_staff_text: 'Show this to the staff',
    receipt: null,
    ...(refunded || returned ? { refunded_cents: refunded,
      refunded_text: [refunded ? `${name} refunded ${money(refunded)}` : null, returned && returnedRefunds.customerLines(returned, refunded).words].filter(Boolean).join('. ') } : {}),
    problem: { text: "Something's wrong with this payment", business_user_id: businessId, business_username: business?.username || null,
      mailto: await problemMailto(businessId, name, reference),
      prefill: `Hi, about my payment of ${money(amount)} on ${paidText} (reference ${reference}): ` },
    reference,
  };
}

/** Whether the person may review the business for this purchase: the review card, as the paid screen draws it, or null. */
async function reviewOf({ userId, businessId, id, name }) {
  const found = await require('./businessReviews').eligible({ userId, businessUserId: businessId });
  const opening = found?.status === 200 && (found.body?.eligible || []).find((item) => Object.values(item?.post || {}).some((value) => String(value) === String(id)));
  return opening ? { eligible: true, post: opening.post, prompt: opening.prompt || `How was ${name || 'this business'}?`,
    detail_text: opening.detail_text || null, paid_customer: Boolean(opening.paid_customer), already_reviewed: false } : null;
}

const read = async (table, id, columns) => (id ? (await supabaseAdmin.from(table).select(columns).eq('id', id).maybeSingle()).data : null);
const customerOf = ({ businessId, payment, feature, wayIn }) => require('./businessCustomers').recordBusinessContact({
  businessUserId: businessId, userId: payment.payer_id, feature, wayIn, basis: payment.fee_basis || 'own', at: payment.captured_at,
});

kindOf.booking = {
  businessId: (row) => row.owner_user_id || row.owner_id,
  async paidScreen(row, payment) {
    const { chosenOf, withNames } = require('./scheduling/addOns');
    const eventType = await read('EventType', row.event_type_id, 'name');
    const price = row.policy_snapshot?.total_cents ?? payment.amount_total;
    const later = Math.max(0, price - payment.amount_total);
    return screenOf({ row, payment, businessId: kindOf.booking.businessId(row), payer: guestShortName(row.invitee_name), lines: [
      { key: 'subtotal', label: `${withNames(eventType?.name, chosenOf(row)) || 'Booking'}${later ? ', deposit' : ''}`, cents: payment.amount_total },
      ...(later && !['cancelled', 'declined'].includes(row.status) ? [{ key: 'later', label: 'To pay after', cents: later }] : []),
    ] });
  },
  link: () => '/app/scheduling/my-bookings',
  title: () => 'Booking',
  afterClaim: (row, payment) => customerOf({ businessId: kindOf.booking.businessId(row), payment, feature: 'booking', wayIn: payment.metadata?.way_in || 'booking_link' }),
  review: (row, name) => reviewOf({ userId: row.invitee_user_id, businessId: kindOf.booking.businessId(row), id: row.id, name }),
};

kindOf.package = {
  businessId: (_row, payment) => payment.metadata?.business_user_id || payment.payee_id,
  async paidScreen(row, payment) {
    const pkg = await read('BookingPackage', row.package_id, 'name');
    return screenOf({ row, payment, businessId: kindOf.package.businessId(row, payment), payer: guestShortName(row.guest_name),
      lines: [{ key: 'subtotal', label: `${pkg?.name || 'Package'}, ${row.total} ${row.total === 1 ? 'session' : 'sessions'}`, cents: payment.amount_total }] });
  },
  link: () => '/app/scheduling/my-packages',
  title: () => 'Package',
  afterClaim: (row, payment) => customerOf({ businessId: kindOf.package.businessId(row, payment), payment, feature: 'package', wayIn: payment.metadata?.way_in || 'package_link' }),
  review: (row, name, payment) => reviewOf({ userId: row.buyer_user_id, businessId: kindOf.package.businessId(row, payment), id: row.id, name }),
};

kindOf.plan = {
  businessId: (_row, payment) => payment.metadata?.business_user_id || payment.payee_id,
  async paidScreen(row, payment) {
    const post = await read('Post', row.post_id, 'title');
    const people = (row.party_size || 1) + (row.kids_count || 0);
    return screenOf({ row, payment, businessId: kindOf.plan.businessId(row, payment), payer: guestShortName(row.guest_name),
      lines: [{ key: 'subtotal', label: `${post?.title || 'Plan'}, ${people} ${people === 1 ? 'spot' : 'spots'}`, cents: payment.amount_total }] });
  },
  link: (row) => `/plans/${row.post_id}`,
  title: () => 'Plan',
  async afterClaim(row, payment) {
    await customerOf({ businessId: kindOf.plan.businessId(row, payment), payment, feature: 'plan', wayIn: row.way_in });
    const plan = await read('Plan', row.post_id, 'chat_room_id, chat_closed_at');
    if (row.status === 'accepted' && plan?.chat_room_id && !plan.chat_closed_at) await require('./plans/planChat').addMember(plan.chat_room_id, row.user_id);
  },
  review: (row, name, payment) => reviewOf({ userId: row.user_id, businessId: kindOf.plan.businessId(row, payment), id: row.id, name }),
};

kindOf.order = {
  businessId: (row) => row.business_user_id,
  async paidScreen(row, payment) {
    const lines = [{ key: 'subtotal', label: `Order ${row.order_number}`, cents: row.subtotal_cents }];
    if (row.discount_cents > 0) lines.push({ key: 'coupon', label: 'Pantopus coupon', cents: -row.discount_cents });
    if (row.fulfillment_terms) {
      const views = require('./businessCommerce/orderViews');
      lines.push(...views.fulfillmentLines(row, (await views.itemsOf([row.id])).get(row.id)).map(({ key, label, cents, text }) => ({ key, label, cents, text })));
    }
    if (row.tax_cents > 0) lines.push({ key: 'tax', label: 'Sales tax', cents: row.tax_cents });
    if (row.tip_cents > 0) lines.push({ key: 'tip', label: 'Tip', cents: row.tip_cents });
    // What a gift card paid of it (Phase C1): the rest is what the card was charged.
    if (row.gift_card_applied_cents > 0) lines.push({ key: 'gift_card', label: 'Gift card', cents: -row.gift_card_applied_cents });
    return screenOf({ row, payment, businessId: row.business_user_id, payer: guestShortName(row.guest_name), lines });
  },
  link: (row) => `/order/${row.id}`,
  title: (row) => `Order ${row.order_number}`,
  afterClaim: (row, payment) => customerOf({ businessId: row.business_user_id, payment, feature: 'catalog_order', wayIn: row.way_in || 'business_page' }),
  review: (row, name) => reviewOf({ userId: row.customer_user_id, businessId: row.business_user_id, id: row.id, name }),
};

const isPaid = (payment) => Boolean(payment?.captured_at);

/** A guest's receipt reopened: { kind, id, claimed, paid_screen, claim_token?, claim_expires_at? }. Throws why not. An order's needs `proof`. */
async function openReceipt(token, proof = null) {
  const found = await rowForReceipt(token);
  if (!found || !kindOf[found.kind]) throw fail(404, 'RECEIPT_NOT_FOUND', "We couldn't find this receipt.");
  const { kind, row, payment } = found;
  if (kind === 'order' && !require('./guestProof').proven(row, proof)) throw require('./guestProof').needed();
  if (!isPaid(payment)) throw fail(409, 'PAYMENT_NOT_COMPLETE', "This payment hasn't gone through yet.");
  return { kind, id: row.id, claimed: isClaimed(kind, row), paid_screen: await guestScreen(kind, row, payment), ...claimTokenFor({ kind, row, proof }) };
}

/** The paid screen by its token alone: never what an account adds to it (a review, a filed receipt). */
async function guestScreen(kind, row, payment) {
  const { review: _review, invoice_id: _invoiceId, ...screen } = await kindOf[kind].paidScreen(row, payment);
  return isClaimed(kind, row) ? { ...screen, receipt: null } : screen;
}

const cardOf = (business) => (business ? { name: business.name, username: business.username, logo_url: business.logo_url } : null);

/** What the page shows of a purchase before someone signs in to save it. */
async function claimPreview(token) {
  const { kind, row, payment } = await claimed(token);
  if (!isPaid(payment)) throw claimRefusal('PAYMENT_NOT_COMPLETE');
  const [business, screen] = await Promise.all([businessOf(kindOf[kind].businessId(row, payment)), kindOf[kind].paidScreen(row, payment)]);
  // An order that is saved shows its account what it was, and nobody else.
  if (kind === 'order' && isClaimed(kind, row)) return { status: 'claimed', kind, title: null, amount_text: null, paid_text: null, business: cardOf(business) };
  return { status: isClaimed(kind, row) ? 'claimed' : 'open', kind, title: kind === 'invoice' ? kindOf.invoice.title(row) : screen.lines[0]?.label || kindOf[kind].title(row), amount_text: screen.amount_text, paid_text: screen.paid_text,
    business: cardOf(business) };
}

/**
 * Saves a purchase to the signed-in account, then what an account adds: the business's customer record, the receipt filed
 * in Mail, and whether it can be reviewed. Those can each be done again, so a claim repeated after a failure finishes them.
 */
async function saveToAccount(token, userId) {
  const { kind, row, payment, already } = await claim(token, userId);
  const rules = kindOf[kind];
  await Promise.resolve(rules.afterClaim(row, payment)).catch((err) => logger.warn('guestCheckout.after_claim_later', { kind, id: row.id, error: err.message }));
  const business = await businessOf(rules.businessId(row, payment));
  const review = await Promise.resolve(rules.review(row, business?.name, payment)).catch(() => null);
  return { ok: true, kind, id: row.id, already, text: 'Saved to Pantopus.', link: rules.link(row), review: review || null,
    business: business ? { id: business.id, name: business.name, username: business.username } : null };
}

/**
 * A guest hears of a refund by email, the only way there is to reach them. Called once a refund (businessMoney/refunds
 * tellPayer). Answers false when it couldn't be sent, for it to be tried again. Never throws.
 */
async function tellGuestRefunded(payment, { businessName, amount }) {
  try {
    const purchase = await purchaseOf(payment);
    if (!purchase?.email) return true;
    const { money } = require('./businessMoney/shared');
    const words = `${businessName} refunded ${money(amount)} of your payment of ${money(payment.amount_total)}. Your bank can take a few days to show it.`;
    const sent = await require('./emailService').sendEmail({ to: purchase.email, subject: `${businessName} refunded ${money(amount)}`, text: words,
      html: `<p style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:15px;color:#374151;">${escapeText(words)}</p>` });
    if (sent?.success === false) throw new Error(sent.error);
    return true;
  } catch (err) {
    logger.warn('guestCheckout.refund_email_skipped', { paymentId: payment?.id, error: err.message });
    return false;
  }
}

/** The guest purchase a payment is for: { kind, row, email }, or null. */
async function purchaseOf(payment) {
  for (const [kind, { table }] of Object.entries(KINDS)) {
    const { data } = await supabaseAdmin.from(table).select('*').eq('payment_id', payment.id).limit(1);
    if (data?.[0]) return { kind, row: data[0], email: kind === 'booking' ? data[0].invitee_email : data[0].guest_email };
  }
  return null;
}

module.exports = {
  escapeText, isClaimed, openReceipt, claimPreview, saveToAccount, tellGuestRefunded, purchaseOf, kindOf,
  KINDS, available, receiptToken, receiptTokenFor, opens, rowForReceipt, claimTokenFor, readClaim, saveLink, payerOrGuest, guestStartLimiter, guestTokenLimiter, guestFrom, emailFrom, checkLimits, correctPayment,
  guestPayer, isPayerOf, paymentGuest, guestShortName, claimed, claim, fail, sha256, keys, sign, same,
};
