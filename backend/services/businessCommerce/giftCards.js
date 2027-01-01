'use strict';

/**
 * A business's own gift cards (Phase C1.5): bought here, spent only at the business that issued them (invariant
 * PC-INV-5). All of it is behind the switch `business_gift_cards`: while that is off for the caller every route
 * answers 404 and no payload carries a gift-card key (enabledFor).
 *
 *  - The code is twelve characters shown as PNT-XXXX-XXXX-XXXX. Only its keyed hash and last four are kept. Between
 *    the purchase and its email the code waits encrypted beside the card (code_sealed) and is erased once the email is
 *    handed off. It is never logged and never in an API answer.
 *  - A card is paid for by card: one PaymentIntent a purchase (Stripe key `gift-card-pay:<card id>`), one "Payment"
 *    row (payment_type 'gig_payment' with no task, metadata.type 'gift_card', sold_type 'gift_card'). The buyer pays
 *    the card's amount and nothing on top. The business pays on it what it pays on a storefront order (the same
 *    rates, by who brought the buyer), once, here: an order the card later pays for is charged nothing more on the
 *    card's part. Tax and a tip carry no fee: the part of it that was theirs goes back to the business once an order is
 *    accepted (returnFee).
 *  - Only Stripe says a card is paid. settlePurchase reads the PaymentIntent, charges a placed hold, and only then
 *    writes the card's first ledger line ('issue'), which is what makes it active. The buyer's confirm, the webhook
 *    and a retry all go through it, any number of times: one charge, one ledger line.
 *  - The balance is only ever changed by the database's own function under the card's row lock (apply_gift_card_txn),
 *    one ledger line each, keyed so a repeat is the same line.
 *  - Nobody learns from a wrong code whether a card exists, here or at another business: every miss reads the same.
 *  - A card's id is no secret: what was bought is read back only by whoever paid for it (confirm), and a card's balance
 *    only by whoever holds it.
 *  - While the payment that bought a card is disputed at the buyer's bank, nothing more is held on it (onHold); a
 *    dispute lost in full voids it at once.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('../businessMoney/shared');
const guestCheckout = require('../guestCheckout');
const { patientRpc } = require('./patientRpc');

const stripeService = () => require('../../stripe/stripeService');
const invoicePayments = () => require('../businessMoney/invoicePayments');
const flags = () => require('../featureFlagService');

const FLAG = 'business_gift_cards';
const MIN_CENTS = 500;
const MAX_CENTS = 50000;
const PRESET_CENTS = [1000, 2500, 5000, 10000];
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 12;
const PREFIX = 'PNT';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
const CARD_COLUMNS = 'id, business_user_id, code_last4, initial_cents, balance_cents, status, purchaser_user_id, recipient_user_id, recipient_email, '
  + 'recipient_name, personal_note, purchase_payment_id, claimed_at, client_request_id, created_at, updated_at';
const WRONG_CODES_AN_HOUR = 10;
const HOUR_MS = 60 * 60 * 1000;
// How long one caller has a card's code email to itself (sendCode); the hourly job sends one that was left.
const SEND_LEASE_MS = 5 * 60 * 1000;
// What a gift card can do, said to whoever buys or holds one: the same words on the web and in both apps. Nothing about an end or rights in it.
const WORKS_TEXT = 'It pays for orders placed on Pantopus. It can’t be used at another business, or to pay in person.';
const BACK_TEXT = 'If an order is declined, cancelled or refunded, what the gift card paid goes back on it.';
const NOT_FOUND_HERE = "We couldn't find a gift card with that code for this business.";

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const invalid = (field, error) => fail(400, 'VALIDATION', error, { field });
const unavailable = (error = "We couldn't do that right now. Please try again.") => fail(503, 'UNAVAILABLE', error);
const notConfigured = () => fail(503, 'GIFT_CARDS_UNAVAILABLE', "Gift cards aren't available right now.");
const money = (cents) => shared.money(cents);
const iso = (at) => (at ? new Date(at).toISOString() : null);

// ── The switch ───────────────────────────────────────────────

/**
 * Whether gift cards are on for this caller: `user` is { id } (or an id), or null for someone signed out, for whom
 * they are on only once they are on for everyone. Never throws; a switch that can't be read is off.
 */
async function enabledFor(user) {
  try {
    const id = typeof user === 'string' ? user : user?.id;
    return (await flags().isFeatureEnabled(FLAG, id ? String(id) : null)) === true;
  } catch (err) {
    return false;
  }
}

// ── The code ─────────────────────────────────────────────────

/**
 * The server's secret for codes (GIFT_CARD_HASH_KEY), or null when none is set: then nothing here can be bought,
 * claimed or spent. Two keys are drawn from it, one for each job, so neither is ever used for the other: one hashes
 * codes (how a typed code finds its card), one seals a code until its email is handed off.
 */
function secret() {
  const key = String(process.env.GIFT_CARD_HASH_KEY || '').trim();
  return key.length >= 32 ? key : null;
}

const derived = new Map();
function keyFor(label) {
  const key = secret();
  if (!key) throw notConfigured();
  const name = `${label}:${crypto.createHash('sha256').update(key).digest('hex')}`;
  if (!derived.has(name)) {
    if (derived.size > 8) derived.clear();
    derived.set(name, Buffer.from(crypto.hkdfSync('sha256', key, 'pantopus:gift-card:v1', label, 32)));
  }
  return derived.get(name);
}

const configured = () => secret() !== null;

function newCode() {
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) out += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return `${PREFIX}-${out}`;
}

/** A code as typed (any case, with or without PNT, dashes or spaces) in the one form that is hashed; null when it is no code. */
function normalizeCode(input) {
  if (typeof input !== 'string' || input.length > 40) return null;
  let text = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (text.length === PREFIX.length + CODE_LENGTH && text.startsWith(PREFIX)) text = text.slice(PREFIX.length);
  if (text.length !== CODE_LENGTH || [...text].some((c) => !ALPHABET.includes(c))) return null;
  return `${PREFIX}-${text}`;
}

const shown = (code) => `${PREFIX}-${code.slice(4, 8)}-${code.slice(8, 12)}-${code.slice(12, 16)}`;
const masked = (last4) => `${PREFIX}-••••-••••-${last4}`;

/** The keyed hash a card is found by. Throws (503) with no secret set. */
function hashCode(code) {
  return crypto.createHmac('sha256', keyFor('code-hash')).update(code).digest('hex');
}

/** A code, encrypted for the time between its purchase and its email (AES-256-GCM, a fresh nonce each time). */
function seal(code) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFor('code-seal'), iv);
  const body = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

/**
 * The code a sealed value holds, or null when it can't be opened: no secret, another secret than it was sealed with,
 * or a value that was changed (the cipher's own check refuses it). Nothing of the value is ever logged.
 */
function unseal(sealed) {
  if (!secret() || !sealed) return null;
  try {
    const raw = Buffer.from(String(sealed), 'base64url');
    if (raw.length < 29) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyFor('code-seal'), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return normalizeCode(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
  } catch (err) {
    return null;
  }
}

// ── Guessing ─────────────────────────────────────────────────

// Wrong codes by who sent them (an account, else a network), in this process: ten different ones in an hour and no code
// is read for the rest of it. The same mistyped code again (a bag is priced at every change) is one wrong code, not
// two, and a right code never counts. Only a short keyed hash of each is held, for the hour.
const wrong = new Map();

function wrongCodes(who, nowMs = Date.now()) {
  const kept = (wrong.get(who) || []).filter((one) => one.at > nowMs - HOUR_MS);
  if (kept.length) wrong.set(who, kept); else wrong.delete(who);
  return kept;
}

const tooManyWrong = (who) => Boolean(who) && wrongCodes(who).length >= WRONG_CODES_AN_HOUR;

function noteWrong(who, code) {
  if (!who) return;
  if (wrong.size > 50000) wrong.clear();
  const mark = hashCode(code).slice(0, 12);
  const kept = wrongCodes(who);
  if (!kept.some((one) => one.mark === mark)) wrong.set(who, [...kept, { at: Date.now(), mark }]);
}

// ── Reading ──────────────────────────────────────────────────

async function readCard(cardId) {
  if (!UUID.test(String(cardId || ''))) return null;
  const { data, error } = await supabaseAdmin.from('BusinessGiftCard').select(CARD_COLUMNS).eq('id', cardId).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

async function cardByCode(code) {
  const { data, error } = await supabaseAdmin.from('BusinessGiftCard').select(CARD_COLUMNS).eq('code_hash', hashCode(code)).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

async function businessCards(businessIds) {
  const users = await shared.readByIds(businessIds, (some) => supabaseAdmin.from('User').select('id, name, username, profile_picture_url').in('id', some));
  return new Map(users.map((u) => [u.id, { id: u.id, username: u.username || null, name: (u.name || u.username || 'A business').trim(), logo_url: u.profile_picture_url || null }]));
}

/** Who bought these cards, as the person holding one reads it: a first name (their Local Profile's when they have one). */
async function firstNames(userIds) {
  const names = await shared.personNames(userIds);
  return new Map([...names].map(([id, name]) => [id, name.first && name.first !== 'Customer' ? name.first : null]));
}

/** GiftCardDTO (addendum L6): never the code. */
function cardView(card, { business, fromName = null }) {
  return {
    id: card.id,
    business: business || { id: card.business_user_id, username: null, name: 'A business', logo_url: null },
    code_masked: masked(card.code_last4), last4: card.code_last4,
    initial_cents: card.initial_cents, initial_text: money(card.initial_cents),
    balance_cents: card.balance_cents, balance_text: money(card.balance_cents),
    status: card.status,
    recipient_name: card.recipient_name || null, personal_note: card.personal_note || null, from_name: fromName,
    claimed_at: iso(card.claimed_at), created_at: iso(card.created_at),
  };
}

/**
 * A card as the person who paid for it reads it, when it is not (or no longer only) theirs to hold: what they bought,
 * never what its holder has spent since or when they took it.
 */
function boughtView(view) {
  return { ...view, balance_cents: view.initial_cents, balance_text: view.initial_text, status: view.status === 'depleted' ? 'active' : view.status, claimed_at: null };
}

/** One card for whoever paid for it (`viewerId`: their account, or null for a guest): theirs in full only while they hold it. */
async function buyerView(card, viewerId) {
  const [view] = await viewsOf([card]);
  return viewerId && card.recipient_user_id === viewerId ? view : boughtView(view);
}

async function viewsOf(cards) {
  if (!cards.length) return [];
  let businesses; let names;
  try {
    [businesses, names] = await Promise.all([businessCards(cards.map((c) => c.business_user_id)), firstNames(cards.map((c) => c.purchaser_user_id))]);
  } catch (err) {
    throw unavailable();
  }
  return cards.map((card) => cardView(card, { business: businesses.get(card.business_user_id),
    // Nobody reads that a gift card they bought for themselves is from them.
    fromName: card.purchaser_user_id === card.recipient_user_id ? null : names.get(card.purchaser_user_id) || null }));
}

// ── The ledger ───────────────────────────────────────────────

/**
 * One ledger line under the card's row lock. Answers the function's own answer ({ ok, ... }); throws only when it
 * can't be asked. A repeat of the same key is the same line.
 */
async function ledger({ card, kind, amountCents, orderId = null, paymentId = null, actorId = null, key }) {
  const { data, error } = await patientRpc('apply_gift_card_txn', {
    p_gift_card_id: card.id, p_business_user_id: card.business_user_id, p_entry_kind: kind, p_amount_cents: amountCents,
    p_order_id: orderId, p_payment_id: paymentId, p_actor_user_id: actorId, p_idempotency_key: key,
  });
  if (error || !data) {
    logger.error('giftCards.ledger_failed', { giftCardId: card.id, kind, error: error?.message });
    throw unavailable();
  }
  return data;
}

// ── Buying one ───────────────────────────────────────────────

/**
 * Someone paid for a card and does not hold it (it could not be issued, or its code could not be sent): a person is
 * told, once a card. Never throws, and never carries the code.
 */
async function alertStuck(card, detail) {
  try {
    const { sendAlert, SEVERITY } = require('../alertingService');
    await sendAlert({
      severity: SEVERITY.CRITICAL, title: 'Gift card paid for and not delivered',
      message: `Gift card ${card.id} (payment ${card.purchase_payment_id || 'unknown'}) was paid for, and ${detail}. Its buyer holds nothing: settle it by hand (issue or resend it, or refund the payment).`,
      metadata: { giftCardId: card.id, paymentId: card.purchase_payment_id || null, detail }, dedup_key: `gift-card-stuck:${card.id}`,
    });
  } catch (err) {
    logger.warn('giftCards.alert_not_sent', { giftCardId: card.id, error: err.message });
  }
}

const isGiftCardPayment = (payment) => payment?.payment_type === 'gig_payment' && !payment.gig_id
  && payment.metadata?.type === 'gift_card' && Boolean(payment.metadata.gift_card_id);

async function readPayment(paymentId) {
  if (!paymentId) return null;
  const { data, error } = await supabaseAdmin.from('Payment').select('*').eq('id', paymentId).maybeSingle();
  if (error) throw unavailable("We couldn't check this payment. Please try again in a moment.");
  return data;
}

function purchaseFrom(body = {}) {
  const amount = body.amount_cents;
  if (!Number.isSafeInteger(amount) || amount < MIN_CENTS || amount > MAX_CENTS) {
    throw invalid('amount_cents', `A gift card can be ${money(MIN_CENTS)} to ${money(MAX_CENTS)}.`);
  }
  if (!UUID.test(String(body.client_request_id || ''))) throw invalid('client_request_id', 'This purchase could not be started. Reload and try again.');
  const text = (value, max, field, error) => {
    if (value === undefined || value === null) return null;
    // eslint-disable-next-line no-control-regex
    const clean = String(value).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim();
    if (clean.length > max) throw invalid(field, error);
    return clean || null;
  };
  let email = null;
  if (body.recipient_email !== undefined && body.recipient_email !== null && String(body.recipient_email).trim() !== '') {
    email = String(body.recipient_email).trim().toLowerCase();
    if (email.length > 320 || !EMAIL.test(email)) throw invalid('recipient_email', "Enter the email address of the person it's for.");
  }
  return {
    amountCents: amount, requestId: String(body.client_request_id).toLowerCase(), recipientEmail: email,
    recipientName: text(body.recipient_name, 100, 'recipient_name', 'A name can be up to 100 characters.'),
    note: text(body.personal_note, 300, 'personal_note', 'A note can be up to 300 characters.'),
  };
}

async function sheetOf(payment, clientSecret) {
  return require('./orderPayments').sheet(payment, clientSecret);
}

/**
 * Starts the purchase of a gift card (addendum L6). `user`: the signed-in buyer or null (then `body` carries the
 * guest, as a guest order does). Answers { status: 201|200, body }.
 */
async function purchase(businessUserId, body, user, { again = false } = {}) {
  if (!configured()) throw notConfigured();
  const want = purchaseFrom(body);
  const orders = require('./orders');
  const ctx = await orders.context(businessUserId);
  if (!ctx.profile.is_published || !ctx.settings.ordering_enabled || !ctx.settings.prepaid_enabled || !ctx.payoutReady) {
    throw fail(409, 'BUSINESS_CANNOT_RECEIVE', "This business can't sell gift cards here yet.");
  }
  let guest = null;
  let receipt = null;
  if (user?.id) {
    if (await shared.isBusinessInsider(businessUserId, user.id)) throw fail(400, 'OWN_BUSINESS', "You can't buy a gift card from your own business.");
    if (await require('../blockService').isBlocked(user.id, businessUserId)) throw fail(403, 'BLOCKED', "You can't buy from this business right now.");
  } else {
    try {
      guest = guestCheckout.guestFrom(body, { nameRequired: true });
    } catch (err) {
      throw err.code === 'VALIDATION' ? invalid(err.field, err.message) : err;
    }
    receipt = guestCheckout.receiptToken('gift_card', businessUserId, guest.requestId);
  }
  const viewer = user?.id ? { id: user.id } : guestCheckout.guestPayer(guest, receipt);

  // Where the code goes: someone buying without an account and for nobody else gets it at the address they paid with.
  const sendTo = want.recipientEmail || (guest ? guest.email : null);
  const { data: earlier, error: earlierError } = await supabaseAdmin.from('BusinessGiftCard').select(CARD_COLUMNS)
    .eq('business_user_id', businessUserId).eq('client_request_id', want.requestId).maybeSingle();
  if (earlierError) throw unavailable();
  let card = earlier;
  let isNew = false;
  if (card) {
    const payment = await readPayment(card.purchase_payment_id);
    const theirs = payment ? guestCheckout.isPayerOf(payment, viewer) : (card.purchaser_user_id || null) === (viewer.id || null);
    if (!theirs || card.initial_cents !== want.amountCents) {
      throw fail(409, 'GIFT_CARD_REQUEST_REUSED', 'This purchase was already started with another amount. Start again.');
    }
    if (card.status !== 'pending_payment') return { status: 200, body: await purchaseAnswer(card, null, null, viewer) };
    // Not paid for yet: the same id with another person, name or note is another purchase, and is never given the
    // first one's.
    if ((card.recipient_email || null) !== sendTo || (card.recipient_name || null) !== want.recipientName || (card.personal_note || null) !== want.note) {
      throw fail(409, 'GIFT_CARD_REQUEST_REUSED', 'This purchase was already started with other details. Start again.');
    }
    if (payment) {
      const settled = await settlePurchase(card, { source: 'replay' });
      if (settled.status !== 'pending_payment') return { status: 200, body: await purchaseAnswer(settled, null, null, viewer) };
      const intent = payment.stripe_payment_intent_id ? await stripeService().retrievePaymentIntent(payment.stripe_payment_intent_id).catch(() => null) : null;
      if (intent?.client_secret && ['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(intent.status)) {
        return { status: 200, body: await purchaseAnswer(card, await sheetOf(payment, intent.client_secret), receipt, viewer) };
      }
      throw fail(409, 'GIFT_CARD_REQUEST_REUSED', "This purchase can't be picked up again. Start again.");
    }
    // Left unpaid so long that its code was erased (sweepAbandoned): it can never be sent, so it is never paid for.
    const { data: kept, error: keptError } = await supabaseAdmin.from('BusinessGiftCard').select('id').eq('id', card.id).not('code_sealed', 'is', null).maybeSingle();
    if (keptError) throw unavailable();
    if (!kept) throw fail(409, 'GIFT_CARD_REQUEST_REUSED', "This purchase can't be picked up again. Start again.");
  }

  // Before anything is kept: a guest over their limit leaves no card behind.
  if (guest) await guestCheckout.checkLimits({ email: guest.email, businessId: businessUserId });
  if (!card) {
    const code = newCode();
    const { data: made, error } = await supabaseAdmin.from('BusinessGiftCard').insert({
      business_user_id: businessUserId, code_hash: hashCode(code), code_last4: code.slice(-4), initial_cents: want.amountCents, balance_cents: 0,
      status: 'pending_payment', purchaser_user_id: viewer.id || null,
      recipient_email: sendTo,
      recipient_name: want.recipientName, personal_note: want.note, client_request_id: want.requestId, code_sealed: seal(code),
    }).select(CARD_COLUMNS).maybeSingle();
    // The same request at the same moment (a second tap) made the card first: this one goes on as a repeat of it.
    if (error?.code === '23505' && !again) return purchase(businessUserId, body, user, { again: true });
    if (error || !made) {
      logger.error('giftCards.not_started', { businessUserId, error: error?.message });
      throw unavailable("We couldn't start this purchase. Please try again.");
    }
    card = made;
    isNew = true;
  }

  // Who brought this buyer, as for a storefront order (`way_in`, the same values an order takes).
  const pricing = require('./pricing');
  const wayIn = pricing.wayInOf(body.way_in);
  const origin = require('./saleOrigin');
  const evidence = { businessId: businessUserId, userId: viewer.id || null, wayIn, claimed: pricing.SAY_SHOWN.has(wayIn), mark: body.origin_mark };
  let basis = await shared.feeBasisFor({ businessUserId, customerUserId: viewer.id || null, discovered: origin.proven(evidence) });
  // Pantopus brought them once: an order of theirs on its way may have that place already.
  if (basis === 'pantopus' && viewer.id && await require('./firstSale').isTaken({ businessUserId, userId: viewer.id, giftCardId: card.id })) basis = 'own';
  // Noted beside the sale, as for an order (saleOrigin).
  if (isNew) {
    void origin.observe({ kind: 'gift_card', saleId: card.id, at: card.created_at, ...evidence });
  }
  let made;
  try {
    made = await stripeService().createPaymentIntentForGig({
      payerId: viewer.id, guest: guestCheckout.paymentGuest(viewer), payeeId: businessUserId, gigId: null, feeRateSubjectId: businessUserId,
      amount: card.initial_cents,
      metadata: { type: 'gift_card', gift_card_id: card.id, business_user_id: businessUserId, way_in: wayIn },
      description: `${ctx.business.name} gift card via Pantopus`.slice(0, 200),
      statementDescriptorSuffix: invoicePayments().statementSuffix(ctx.business.name),
      idempotencyKey: `gift-card-pay:${card.id}`,
      sale: { soldType: 'gift_card', soldId: card.id, basis, tipCents: 0, taxCents: 0 },
    });
  } catch (err) {
    if (err?.statusCode && err.statusCode < 500 && !shared.isStripeFault(err)) throw err;
    logger.error('giftCards.payment_not_started', { giftCardId: card.id, error: err.message });
    throw unavailable("We couldn't start the payment. Please try again.");
  }
  if (!made?.success) throw unavailable("We couldn't start the payment. Please try again.");
  const payment = made.payment || await readPayment(made.paymentId);
  // Only a card with no payment yet takes this one: a twin of this request may have linked it, or paid for it, first.
  const { data: linked, error: linkError } = await supabaseAdmin.from('BusinessGiftCard').update({ purchase_payment_id: payment.id, updated_at: new Date().toISOString() })
    .eq('id', card.id).eq('status', 'pending_payment').is('purchase_payment_id', null).select(CARD_COLUMNS).maybeSingle();
  let now = linked;
  if (!linkError && !now) {
    const current = await readCard(card.id).catch(() => null);
    if (!current) throw unavailable("We couldn't start the payment. Please try again.");
    // Its twin's payment is this same one (one Stripe key a card): the card is answered as it stands, paid or not, and
    // nothing is let go.
    if (current.purchase_payment_id === payment.id) now = current;
  }
  if (!now) {
    await stripeService().cancelAuthorization(payment.id).catch(() => null);
    throw unavailable("We couldn't start the payment. Please try again.");
  }
  if (now.status !== 'pending_payment') return { status: 200, body: await purchaseAnswer(now, null, null, viewer) };
  return { status: earlier ? 200 : 201, body: await purchaseAnswer(now, await sheetOf(payment, made.clientSecret), receipt, viewer) };
}

async function purchaseAnswer(card, sheet, receipt, viewer) {
  const view = await buyerView(card, viewer?.id || null);
  return {
    gift_card: view, payment: sheet, amount_cents: card.initial_cents, amount_text: money(card.initial_cents), platform_buyer_fee_cents: 0,
    guest_receipt_token: receipt ? receipt.token : null,
  };
}

/**
 * Makes a bought card active once Stripe says its payment went through, and sends its code. Safe from anywhere, at
 * once, any number of times. Answers the card as it now stands (still pending_payment when the card wasn't charged).
 */
async function settlePurchase(cardOrId, { source = 'confirm' } = {}) {
  let card = typeof cardOrId === 'string' ? await readCard(cardOrId) : cardOrId;
  if (!card) return null;
  if (card.status === 'pending_payment') {
    if (!card.purchase_payment_id) return card;
    let payment = await readPayment(card.purchase_payment_id);
    if (!isGiftCardPayment(payment) || payment.metadata.gift_card_id !== card.id) return card;
    const pay = invoicePayments();
    const status = await pay.captureAndSettle(payment.id);
    if (!pay.PAID_STATES.has(status)) return card;
    payment = await readPayment(payment.id);
    // The amount Stripe took is the card's: a card is never issued for more than was paid.
    if (payment.amount_total !== card.initial_cents) {
      logger.error('giftCards.amount_mismatch', { giftCardId: card.id, paymentId: payment.id });
      await alertStuck(card, 'the amount charged is not the amount of the card');
      return card;
    }
    const issued = await ledger({ card, kind: 'issue', amountCents: card.initial_cents, paymentId: payment.id, actorId: card.purchaser_user_id || null, key: `issue:${payment.id}` });
    if (issued.ok !== true) {
      logger.error('giftCards.not_issued', { giftCardId: card.id, error: issued.error });
      await alertStuck(card, `it could not be issued (${issued.error || 'no answer'})`);
      return card;
    }
    card = (await readCard(card.id)) || card;
    logger.info('giftCards.issued', { giftCardId: card.id, source });
    // Whoever bought it has paid this business: a customer on its record, by who brought them, as an order's buyer is
    // (orderPayments.afterCaptured). A guest is none.
    if (payment.payer_id) {
      await require('../businessCustomers').recordBusinessContact({
        businessUserId: card.business_user_id, userId: payment.payer_id, feature: 'catalog_order', wayIn: payment.metadata.way_in || 'business_page',
        basis: payment.fee_basis || 'own', at: payment.captured_at,
      });
    }
    // The card company's fee as it was really charged, so the business's page and statement show its true share now
    // and not an estimate until the payout (as an order's and an invoice's payment do).
    // Asked once, by whoever wrote the card's first ledger line (the confirm and the webhooks arrive together), and not
    // waited for: the buyer's answer is never late for it, and the payout sees to one that failed.
    if (issued.replayed !== true) void stripeService().settleCardFeeShare(payment.id).catch((err) => logger.warn('giftCards.card_fee_later', { paymentId: payment.id, error: err.message }));
  }
  if (['active', 'depleted'].includes(card.status)) await sendCode(card).catch((err) => logger.warn('giftCards.code_email_later', { giftCardId: card.id, error: err.message }));
  return card;
}

// ── The emails ───────────────────────────────────────────────

const esc = (text) => String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const webBase = () => String(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');
const maskedEmail = (email) => String(email).replace(/^(.).*(@.*)$/, '$1•••$2');

/**
 * A guest buyer as their payment knows them: { name, emailHash, email() }, or null when the card was not bought by a
 * guest. Their address is kept only at Stripe (their customer there); email() reads it, and answers null when it can't.
 */
async function guestBuyer(card) {
  const payment = await readPayment(card.purchase_payment_id).catch(() => null);
  if (!payment || payment.payer_id || !payment.is_guest || !isGiftCardPayment(payment)) return null;
  return {
    name: String(payment.metadata.guest_name || '').trim() || null,
    emailHash: payment.metadata.guest_email_hash || null,
    email: async () => {
      const email = payment.stripe_customer_id ? await stripeService().guestCustomerEmail(payment.stripe_customer_id).catch(() => null) : null;
      return email ? String(email).trim().toLowerCase() : null;
    },
  };
}

/**
 * Emails a paid card's code, then erases the sealed copy. The code goes to the person it is for when the buyer named
 * one (the buyer then gets a note without it), else to the buyer. A card with no sealed code has had its email.
 * One caller at a time has a card's email (code_send_started_at): the buyer's confirm and Stripe's two webhooks
 * arrive together, and send one email between them. One that fails is free again at once, and the hourly job sends it.
 * Answers true when this call sent it.
 */
async function sendCode(card) {
  const startedAt = new Date().toISOString();
  const { data: row, error } = await supabaseAdmin.from('BusinessGiftCard').update({ code_send_started_at: startedAt })
    .eq('id', card.id).not('code_sealed', 'is', null)
    .or(`code_send_started_at.is.null,code_send_started_at.lt.${new Date(Date.now() - SEND_LEASE_MS).toISOString()}`)
    .select('code_sealed, erase_words_after_send').maybeSingle();
  if (error) throw new Error(error.message);
  // Sent already, or being sent by another caller right now.
  if (!row) return false;
  let sent = false;
  try {
    sent = await sendTaken(card, row);
    return sent;
  } finally {
    if (!sent) {
      await supabaseAdmin.from('BusinessGiftCard').update({ code_send_started_at: null }).eq('id', card.id).eq('code_send_started_at', startedAt)
        .then(() => null, () => null);
    }
  }
}

async function sendTaken(card, row) {
  const code = unseal(row.code_sealed);
  if (!code) {
    logger.error('giftCards.code_unreadable', { giftCardId: card.id });
    await alertStuck(card, 'its code could not be opened to be emailed (the server secret is missing or was changed)');
    return false;
  }
  const { data: users, error: userError } = await supabaseAdmin.from('User').select('id, email, name, username')
    .in('id', [card.business_user_id, card.purchaser_user_id].filter(Boolean));
  if (userError) throw new Error(userError.message);
  const business = (users || []).find((u) => u.id === card.business_user_id);
  const account = (users || []).find((u) => u.id === card.purchaser_user_id) || null;
  const businessName = (business?.name || business?.username || 'A business').trim();
  // Who bought it: their account, or the guest their payment names (a first name, and where their own note goes).
  const guest = account ? null : await guestBuyer(card);
  const fromName = account ? (await firstNames([account.id])).get(account.id) || null : (guest?.name || '').split(/\s+/)[0] || null;
  const to = card.recipient_email || account?.email || null;
  if (!to) {
    logger.error('giftCards.no_address', { giftCardId: card.id });
    await alertStuck(card, 'there is no email address to send its code to');
    return false;
  }
  const amount = money(card.initial_cents);
  const link = business?.username ? `${webBase()}/b/${encodeURIComponent(business.username)}` : webBase();
  // For someone else: it goes to another address than its buyer's own (a guest's is known here only by its hash).
  const gift = Boolean(card.recipient_email) && (guest
    ? guestCheckout.sha256(card.recipient_email) !== guest.emailHash
    : card.recipient_email !== String(account?.email || '').toLowerCase());
  const hello = card.recipient_name && gift ? `Hi ${card.recipient_name},` : 'Hi,';
  const lead = gift ? `${fromName || 'Someone'} sent you a ${amount} gift card for ${businessName}.` : `Here is your ${amount} gift card for ${businessName}.`;
  const how = `Use it when you order from ${businessName} on Pantopus: add the code at checkout, or save it to your account under Rewards in the Pantopus app. `
    + `It can be used only for orders from ${businessName} on Pantopus, not to pay in person.`;
  const lines = [hello, lead, ...(gift && card.personal_note ? [`"${card.personal_note}"`] : []), `Your code: ${shown(code)}`, how, link];
  const html = `<p>${esc(hello)}</p><p>${esc(lead)}</p>${gift && card.personal_note ? `<p><em>${esc(card.personal_note)}</em></p>` : ''}`
    + `<p style="font-size:20px;letter-spacing:1px"><strong>${esc(shown(code))}</strong></p><p>${esc(how)}</p><p><a href="${esc(link)}">${esc(businessName)} on Pantopus</a></p>`;
  const email = require('../emailService');
  const sent = await email.sendEmail({ to, subject: `Your ${amount} gift card for ${businessName}`, text: lines.join('\n\n'), html });
  if (!sent?.success) return false;
  // From here on the email has gone: nothing below may make it go again.
  try {
    const buyerEmail = gift ? account?.email || (guest ? await guest.email() : null) : null;
    if (buyerEmail) {
      const words = `You bought a ${amount} gift card for ${businessName}. We emailed its code (ending ${card.code_last4}) to ${maskedEmail(card.recipient_email)}.`;
      await email.sendEmail({ to: buyerEmail, subject: `Your ${amount} gift card for ${businessName} is on its way`, text: words, html: `<p>${esc(words)}</p>` })
        .catch(() => null);
    }
    // Its buyer or holder deleted their account before or while the email went: their words and the address go with the code.
    const clearPatch = {
      code_sealed: null, code_send_started_at: null,
      ...(row.erase_words_after_send ? { recipient_email: null, recipient_name: null, personal_note: null, erase_words_after_send: false } : {}),
    };
    const { data: cleared, error: clearError } = await supabaseAdmin.from('BusinessGiftCard')
      .update(clearPatch).eq('id', card.id).eq('code_sealed', row.code_sealed).select('erase_words_after_send').maybeSingle();
    if (clearError) {
      logger.warn('giftCards.sealed_code_not_erased', { giftCardId: card.id, error: clearError.message });
    } else if (cleared?.erase_words_after_send) {
      // Account deletion marked the card while the email was in flight: erase its words now.
      const { error: eraseError } = await supabaseAdmin.from('BusinessGiftCard')
        .update({ recipient_email: null, recipient_name: null, personal_note: null, erase_words_after_send: false })
        .eq('id', card.id).eq('erase_words_after_send', true);
      if (eraseError) logger.warn('giftCards.words_not_erased', { giftCardId: card.id, error: eraseError.message });
    }
  } catch (err) {
    logger.warn('giftCards.sealed_code_not_erased', { giftCardId: card.id, error: err.message });
  }
  return true;
}

/** Paid cards whose code email never went (see sendCode): sent now. Run with the hourly payout job. Answers how many went. */
async function sweepCodes({ limit = 50 } = {}) {
  if (!configured()) return 0;
  const { data, error } = await supabaseAdmin.from('BusinessGiftCard').select(CARD_COLUMNS).in('status', ['active', 'depleted'])
    .not('code_sealed', 'is', null).order('created_at').limit(limit);
  if (error) throw new Error(error.message);
  let sent = 0;
  for (const card of data || []) {
    if (await sendCode(card).catch(() => false)) sent += 1;
  }
  return sent;
}

/**
 * Purchases nobody finished: a card still unpaid a day after it was started is asked about once more at Stripe (a
 * payment that did go through issues it, as everywhere); otherwise its payment is let go, so it can never be paid
 * for later, and only then is the code it would have had erased. The row stays, pending_payment for good: nothing
 * can claim or spend it. Run with the hourly payout job. Answers how many were closed.
 */
async function sweepAbandoned({ olderThanMs = 24 * 60 * 60 * 1000, limit = 50 } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessGiftCard').select(CARD_COLUMNS).eq('status', 'pending_payment')
    .not('code_sealed', 'is', null).lte('created_at', new Date(Date.now() - olderThanMs).toISOString()).order('created_at').limit(limit);
  if (error) throw new Error(error.message);
  let closed = 0;
  for (const card of data || []) {
    try {
      const now = await settlePurchase(card, { source: 'sweep' });
      if (!now || now.status !== 'pending_payment') continue;
      if (card.purchase_payment_id) {
        // Throws while the payment is anywhere a charge could still come of it: the code is kept then.
        await stripeService().cancelAuthorization(card.purchase_payment_id, { askStripe: true });
      }
      // The person it was meant for never heard of it: their address goes with the code.
      const { error: eraseError } = await supabaseAdmin.from('BusinessGiftCard').update({ code_sealed: null, recipient_email: null, recipient_name: null, personal_note: null, updated_at: new Date().toISOString() })
        .eq('id', card.id).eq('status', 'pending_payment');
      if (eraseError) throw new Error(eraseError.message);
      closed += 1;
    } catch (err) {
      logger.warn('giftCards.abandoned_purchase_left', { giftCardId: card.id, error: err.message });
    }
  }
  return closed;
}

// ── Stripe's webhooks and the payout job ─────────────────────

/** The card's payment was authorized or charged (stripe/stripeWebhooks.js): the card is settled as the buyer's confirm does. */
async function onPaymentEvent(payment) {
  if (!isGiftCardPayment(payment)) return null;
  const card = await settlePurchase(payment.metadata.gift_card_id, { source: 'webhook' });
  return card?.status || null;
}

/**
 * The payment's hold is gone before it was charged: the card was never issued and never can be (it stays
 * pending_payment, which nothing can claim or spend), so the code it would have had is erased.
 */
async function onPaymentCanceled(payment) {
  if (!isGiftCardPayment(payment)) return null;
  const { error } = await supabaseAdmin.from('BusinessGiftCard').update({ code_sealed: null, updated_at: new Date().toISOString() })
    .eq('id', payment.metadata.gift_card_id).eq('purchase_payment_id', payment.id).eq('status', 'pending_payment');
  if (error) logger.warn('giftCards.unpaid_code_not_erased', { paymentId: payment.id, error: error.message });
  return 'canceled';
}

const giveBackKey = (paymentId) => `give-back:${paymentId}`;

/** What stands on a card: { leftCents, spentCents, waitingCents } (waiting: set aside for orders nobody has accepted yet). Throws unread. */
async function standing(card) {
  const { data, error } = await supabaseAdmin.from('BusinessGiftCardLedger').select('entry_kind, amount_cents, order_id').eq('gift_card_id', card.id);
  if (error) throw unavailable();
  const taken = new Set(data.filter((row) => row.entry_kind === 'capture').map((row) => row.order_id));
  const waiting = data.filter((row) => ['hold', 'release'].includes(row.entry_kind) && !taken.has(row.order_id)).reduce((sum, row) => sum - row.amount_cents, 0);
  return { leftCents: card.balance_cents, waitingCents: waiting, spentCents: card.initial_cents - card.balance_cents - waiting };
}

/**
 * Pantopus gives a gift card's purchase back (POST /api/payments/:paymentId/admin-refund). What is still on the card goes back
 * to whoever bought it, no more, and the card ends with it; what was spent stays with the business and is paid out. When
 * part was spent, whoever refunds reads both amounts first and sends what is left (`leftCents`). The card is emptied before
 * the money goes back, so nothing can be spent of what is returned; one left halfway is finished by the hourly job
 * (sweepGiveBacks). Null for any other payment, and for a purchase that was never paid (its hold is let go as before).
 */
async function giveBack(payment, { leftCents = null, amount = null, reason, description = null, actorId }) {
  if (payment?.metadata?.type !== 'gift_card') return null;
  const full = await readPayment(payment.id);
  if (!isGiftCardPayment(full)) return null;
  const card = await readCard(full.metadata.gift_card_id);
  if (!card || card.purchase_payment_id !== full.id || card.status === 'pending_payment') return null;
  const refuse = (code, error, more = {}) => Object.assign(fail(409, code, error), more);
  const { data: earlier, error: earlierError } = await supabaseAdmin.from('BusinessGiftCardLedger').select('amount_cents')
    .eq('gift_card_id', card.id).eq('idempotency_key', giveBackKey(full.id)).maybeSingle();
  if (earlierError) throw unavailable();
  let cents = earlier ? -earlier.amount_cents : null;
  const at = await standing(card);
  if (!earlier) {
    if (card.status === 'voided') throw refuse('GIFT_CARD_ENDED', 'This gift card has ended already. There is nothing left on it to give back.');
    if (full.dispute_id && full.dispute_status !== 'won') throw refuse('GIFT_CARD_DISPUTED', 'The buyer’s bank decides about this purchase. Nothing can be given back until it has.');
    if (at.waitingCents > 0) throw refuse('GIFT_CARD_ORDER_WAITS', `An order for ${money(at.waitingCents)} on this card waits for the business to answer. Try again once it has.`);
    if (at.leftCents <= 0) throw refuse('GIFT_CARD_SPENT', `All ${money(card.initial_cents)} of this gift card was spent at the business, so there is nothing to give back.`);
    const known = at.spentCents === 0 ? (amount === null || amount === undefined || amount === at.leftCents) : Number(leftCents) === at.leftCents;
    if (!known) {
      throw refuse('GIFT_CARD_PARTLY_SPENT', at.spentCents === 0 ? `A gift card’s purchase goes back in full: ${money(at.leftCents)}.`
        : `${money(at.leftCents)} is still on this gift card, and ${money(at.spentCents)} was spent. A refund gives back the ${money(at.leftCents)}, the card ends, and what was spent stays with the business. `
          + `To do that, send gift_card_left_cents: ${at.leftCents}.`,
      { gift_card: { initial_cents: card.initial_cents, left_cents: at.leftCents, spent_cents: at.spentCents } });
    }
    const emptied = await ledger({ card, kind: 'void', amountCents: at.leftCents, paymentId: full.id, actorId, key: giveBackKey(full.id) });
    if (emptied.ok !== true) throw refuse('GIFT_CARD_CHANGED', 'Something was paid with this gift card a moment ago. Look at it again.');
    cents = at.leftCents;
  }
  const answer = await returnMoney(full, cents, { actorId, actorMode: 'admin', reason, description });
  await tellGivenBack(card, full, cents);
  return { ...answer, gift_card: { returned_cents: cents, returned_text: money(cents), spent_cents: card.initial_cents - cents, spent_text: money(card.initial_cents - cents) } };
}

/** The refund behind a give-back: one for a card, however often it is asked. */
const returnMoney = (payment, cents, { actorId = null, actorMode, reason, description = null }) => require('../paymentRefundService').create({
  paymentId: payment.id, amount: cents >= payment.amount_total ? null : cents, reason, description, actorId, actorMode,
  requestId: require('../businessMoney/refunds').uuidFrom(`gift-card-give-back:${payment.id}`),
});

/** Everybody on the business's team who sees its money. */
async function tellTeam(card, tell) {
  const { getTeamMembersWithPermissions } = require('../../utils/businessPermissions');
  await Promise.all([...new Set(await getTeamMembersWithPermissions(card.business_user_id, ['finance.view']))].map(tell));
}

/** Whoever bought it, whoever held it and the business each hear their part, once. Never throws. */
async function tellGivenBack(card, payment, cents) {
  try {
    const { createNotification } = require('../notificationService');
    const name = (await businessCards([card.business_user_id])).get(card.business_user_id)?.name || 'A business';
    const spent = card.initial_cents - cents;
    const tell = (userId, words) => createNotification({ userId, type: 'payment_refunded', ...words,
      metadata: { gift_card_id: card.id, payment_id: payment.id, business_id: card.business_user_id }, idempotencyKey: `gift-card-given-back:${card.id}:${userId}` });
    const buyer = card.purchaser_user_id;
    const mine = card.recipient_user_id === buyer;
    if (buyer) {
      await tell(buyer, { context: 'personal', title: `Your ${money(card.initial_cents)} gift card for ${name} was refunded`, link: '/app/wallet',
        body: `${spent > 0 ? `${money(cents)} was still on it and goes back to your card. What was spent, ${money(spent)}, stays with ${name}.` : 'The money goes back to your card.'} `
          + `${mine ? 'The gift card' : 'It'} can’t be used any more. Your bank can take a few days to show it.` });
    }
    if (card.recipient_user_id && !mine) {
      await tell(card.recipient_user_id, { context: 'personal', title: `Your gift card for ${name} ended`, link: '/app/rewards',
        body: `What was left on the one ending ${card.code_last4} was refunded to whoever bought it, so it can’t be used any more.` });
    }
    await tellTeam(card, (userId) => tell(userId, { title: `A ${money(card.initial_cents)} gift card you sold was refunded`,
      link: `/app/businesses/${card.business_user_id}/dashboard?tab=money`,
      body: spent > 0 ? `${money(cents)} was still on it and went back to whoever bought it. What was spent with you, ${money(spent)}, stays yours.`
        : 'Nothing of it had been spent. The money went back to whoever bought it.' }));
  } catch (err) {
    logger.warn('giftCards.give_back_not_told', { giftCardId: card.id, error: err.message });
  }
}

/**
 * Cards that were emptied for a refund which never went out (the server stopped in between, or Stripe couldn't be reached):
 * the same refund is asked for again. Run with the hourly payout job. Answers how many were looked at.
 */
async function sweepGiveBacks({ limit = 200 } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessGiftCardLedger').select('gift_card_id, payment_id, amount_cents, created_at').eq('entry_kind', 'void')
    .like('idempotency_key', 'give-back:%').gte('created_at', new Date(Date.now() - 30 * 24 * HOUR_MS).toISOString()).order('created_at', { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  if (!data.length) return 0;
  const payments = new Map((await shared.readByIds(data.map((row) => row.payment_id), (some) => supabaseAdmin.from('Payment').select('id, amount_total, refunded_amount, payment_status').in('id', some)))
    .map((payment) => [payment.id, payment]));
  let looked = 0;
  for (const row of data) {
    const payment = payments.get(row.payment_id);
    if (!payment || (payment.refunded_amount || 0) >= -row.amount_cents) continue;
    looked += 1;
    try {
      // eslint-disable-next-line no-await-in-loop
      const card = await readCard(row.gift_card_id);
      // eslint-disable-next-line no-await-in-loop
      await returnMoney(payment, -row.amount_cents, { actorMode: 'policy', reason: 'requested_by_customer' });
      // eslint-disable-next-line no-await-in-loop
      await tellGivenBack(card, payment, -row.amount_cents);
    } catch (err) {
      logger.warn('giftCards.give_back_later', { giftCardId: row.gift_card_id, error: err.message });
      if (Date.parse(row.created_at) < Date.now() - 6 * HOUR_MS) await alertNotReturned(row);
    }
  }
  return looked;
}

/** A card was emptied six hours ago and its money is not back with its buyer: a person is told, once a card. Never throws. */
async function alertNotReturned(row) {
  try {
    const { sendAlert, SEVERITY } = require('../alertingService');
    await sendAlert({ severity: SEVERITY.CRITICAL, title: 'Gift card emptied and not refunded',
      message: `Gift card ${row.gift_card_id} (payment ${row.payment_id}) was emptied for a refund of ${-row.amount_cents} cents that has not gone out for six hours. Refund it by hand.`,
      metadata: { giftCardId: row.gift_card_id, paymentId: row.payment_id }, dedup_key: `gift-card-not-returned:${row.gift_card_id}` });
  } catch (err) {
    logger.warn('giftCards.alert_not_sent', { paymentId: row.payment_id, error: err.message });
  }
}

/**
 * All of a card's purchase went back to its buyer (a dispute lost, or a refund Pantopus made): what is left on the card
 * is voided, once. Answers true when the card is voided (or there is none to void), false when it could not be yet (an
 * order still holds part of it; sweepRefunded asks again). Never throws.
 */
async function onPurchaseRefunded(payment) {
  try {
    if (!isGiftCardPayment(payment) || payment.payment_status !== 'refunded_full') return true;
    const card = await readCard(payment.metadata.gift_card_id);
    if (!card || card.purchase_payment_id !== payment.id || card.status === 'voided' || card.status === 'pending_payment') return true;
    const voided = await ledger({ card, kind: 'void', amountCents: null, paymentId: payment.id, key: `void:${payment.id}` });
    if (voided.ok === true) await tellVoided(card, payment);
    if (voided.ok === true || voided.error === 'CARD_VOIDED') return true;
    logger.error('giftCards.not_voided', { giftCardId: card.id, error: voided.error });
    return false;
  } catch (err) {
    logger.warn('giftCards.refunded_card_not_voided', { paymentId: payment?.id, error: err.message });
    return false;
  }
}

/** An order let go of this card: if its purchase went back to its buyer while the order held it, what is left ends now. Never throws. */
async function voidIfRefunded(cardId) {
  try {
    const card = await readCard(cardId);
    const payment = card ? await readPayment(card.purchase_payment_id) : null;
    if (payment) await onPurchaseRefunded(payment);
  } catch (err) {
    logger.warn('giftCards.refunded_card_not_voided', { giftCardId: cardId, error: err.message });
  }
}

/** Its buyer reads that their money is on its way back, and whoever holds it that it can't be used any more: once each. Never throws. */
async function tellVoided(card, payment) {
  try {
    const { createNotification } = require('../notificationService');
    const name = (await businessCards([card.business_user_id])).get(card.business_user_id)?.name || 'A business';
    const tell = (userId, words) => createNotification({ userId, type: 'payment_refunded', ...words, context: 'personal',
      metadata: { gift_card_id: card.id, payment_id: payment.id, business_id: card.business_user_id }, idempotencyKey: `gift-card-voided:${card.id}:${userId}` });
    const buyer = card.purchaser_user_id;
    const mine = card.recipient_user_id === buyer;
    if (buyer) {
      await tell(buyer, { title: `Your ${money(card.initial_cents)} gift card for ${name} was refunded`, link: '/app/wallet',
        body: `The money goes back to your card. ${mine ? 'The gift card' : 'It'} can’t be used any more. Your bank can take a few days to show it.` });
    }
    if (card.recipient_user_id && !mine) {
      await tell(card.recipient_user_id, { title: `Your gift card for ${name} ended`, link: '/app/rewards',
        body: `The one ending ${card.code_last4} was refunded to whoever bought it, so it can’t be used any more.` });
    }
    // The whole purchase went back, what was spent included: the business bears that part, as with any disputed card order.
    const spent = card.initial_cents - card.balance_cents;
    if (spent > 0) {
      await tellTeam(card, (userId) => tell(userId, { title: `The purchase of a ${money(card.initial_cents)} gift card went back to its buyer`,
        link: `/app/businesses/${card.business_user_id}/dashboard?tab=money`, body: `${money(spent)} of it had been spent with you. You aren’t paid for that part.` }));
    }
  } catch (err) {
    logger.warn('giftCards.void_not_told', { giftCardId: card.id, error: err.message });
  }
}

/** A card whose money went back to its buyer six hours ago is still good: a person is told, once a card. Never throws. */
async function alertNotVoided(payment) {
  try {
    const { sendAlert, SEVERITY } = require('../alertingService');
    await sendAlert({
      severity: SEVERITY.CRITICAL, title: 'Gift card refunded and still spendable',
      message: `Gift card ${payment.metadata.gift_card_id} (payment ${payment.id}) went back to its buyer in full and could not be voided for six hours. Void it by hand.`,
      metadata: { giftCardId: payment.metadata.gift_card_id, paymentId: payment.id }, dedup_key: `gift-card-not-voided:${payment.metadata.gift_card_id}`,
    });
  } catch (err) {
    logger.warn('giftCards.alert_not_sent', { paymentId: payment.id, error: err.message });
  }
}

/**
 * Cards whose purchase went back to its buyer in full in the last week and that are not voided yet (the refund's own
 * follow-up never ran, or the card still had an order's hold on it then): voided now. Only cards still good are asked
 * about, so a week with many refunds never crowds one out. Run with the hourly payout job. Answers how many were
 * looked at.
 */
async function sweepRefunded({ limit = 1000 } = {}) {
  const { data, error } = await supabaseAdmin.from('Payment').select('id, payment_type, gig_id, metadata, payment_status, updated_at')
    .eq('sold_type', 'gift_card').eq('payment_status', 'refunded_full')
    .gte('updated_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()).order('updated_at', { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  const refunded = (data || []).filter(isGiftCardPayment);
  if (!refunded.length) return 0;
  const good = await shared.readByIds(refunded.map((p) => p.metadata.gift_card_id), (some) => supabaseAdmin.from('BusinessGiftCard')
    .select('id, purchase_payment_id').in('id', some).in('status', ['active', 'depleted']));
  const paidBy = new Map(good.map((card) => [card.id, card.purchase_payment_id]));
  const left = refunded.filter((p) => paidBy.get(p.metadata.gift_card_id) === p.id);
  for (const payment of left) {
    const voided = await onPurchaseRefunded(payment);
    if (!voided && Date.parse(payment.updated_at) < Date.now() - 6 * HOUR_MS) await alertNotVoided(payment);
  }
  return left.length;
}

/**
 * Whether a card can't be spent for now: the payment that bought it is in a dispute at the buyer's bank, or went back
 * to its buyer in full (waiting to be voided once an earlier order's hold finishes), or is on its way back. The database asks
 * the same when an order is accepted (gift_card_purchase_stands). Nothing more is held on it until
 * the bank decides (won: it is good again; lost or refunded in full: it is voided). Throws when it can't be read.
 */
async function onHold(card) {
  if (!card?.purchase_payment_id) return false;
  const { data, error } = await supabaseAdmin.from('Payment')
    .select('payment_status, dispute_id, dispute_status, amount_total, refunded_amount')
    .eq('id', card.purchase_payment_id).maybeSingle();
  if (error) throw unavailable();
  return Boolean(data) && (
    ['disputed', 'refund_pending', 'refunded_full', 'refunded'].includes(data.payment_status)
    || (data.amount_total > 0 && (data.refunded_amount || 0) >= data.amount_total)
    || (Boolean(data.dispute_id) && data.dispute_status !== 'won')
  );
}

/**
 * An order this card pays was accepted: the fee on the tax and the tip it paid goes back to the business (the card's sale
 * carried it, because nobody knew yet what the card would pay for). Counted by the database over all of the card's orders, so
 * asking again gives nothing twice. Never throws; sweepFees asks again.
 */
async function returnFee(cardId) {
  try {
    const card = await readCard(cardId);
    if (!card?.purchase_payment_id) return;
    const { data, error } = await patientRpc('return_gift_card_fee', { p_payment_id: card.purchase_payment_id });
    if (error || data?.error) throw new Error(error?.message || data.error);
  } catch (err) {
    logger.warn('giftCards.fee_not_returned', { giftCardId: cardId, error: err.message });
  }
}

/** Cards that paid an order in the last two days are asked once more (returnFee). Run with the hourly payout job. */
async function sweepFees({ limit = 1000 } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessGiftCardLedger').select('gift_card_id').eq('entry_kind', 'capture')
    .gte('created_at', new Date(Date.now() - 48 * HOUR_MS).toISOString()).order('created_at', { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  const cards = [...new Set(data.map((row) => row.gift_card_id))];
  // eslint-disable-next-line no-await-in-loop
  for (const cardId of cards) await returnFee(cardId);
  return cards.length;
}

/** True for the payout job: a card's payment is paid out only for a card that was issued and not voided, or for what was spent of one. */
async function releasable(payment) {
  try {
    const card = await readCard(payment.metadata?.gift_card_id);
    // One that ended while part of it went back (giveBack): what is left of the payment is what was spent with the business.
    return Boolean(card) && card.purchase_payment_id === payment.id
      && (['active', 'depleted'].includes(card.status) || (card.status === 'voided' && payment.payment_status === 'refunded_partial'));
  } catch (err) {
    return false;
  }
}

// ── Claiming and the buyer's list ────────────────────────────

/** `POST /api/gift-cards/claim`: puts a card on the signed-in person's account by its code. */
async function claim(userId, body = {}) {
  if (!configured()) throw notConfigured();
  const who = `u:${userId}`;
  if (tooManyWrong(who)) throw fail(429, 'RATE_LIMITED', 'Too many tries. Please try again in an hour.');
  const code = normalizeCode(body.code);
  if (!code) throw invalid('code', 'Enter the code as it is written: PNT-XXXX-XXXX-XXXX.');
  const missing = () => {
    noteWrong(who, code);
    return fail(404, 'GIFT_CARD_NOT_FOUND', "We couldn't find a gift card with that code.");
  };
  let card = await cardByCode(code);
  if (!card || !['active', 'depleted'].includes(card.status)) throw missing();
  if (card.recipient_user_id && card.recipient_user_id !== userId) throw missing();
  // A business's own team can't hold its cards: their orders there are refused anyway.
  if (await shared.isBusinessInsider(card.business_user_id, userId)) throw missing();
  const already = card.recipient_user_id === userId;
  if (!already) {
    const now = new Date().toISOString();
    const { data, error } = await supabaseAdmin.from('BusinessGiftCard').update({ recipient_user_id: userId, claimed_at: now, updated_at: now })
      .eq('id', card.id).is('recipient_user_id', null).in('status', ['active', 'depleted']).select(CARD_COLUMNS).maybeSingle();
    if (error) throw unavailable();
    // Someone else's claim landed in between.
    if (!data) throw missing();
    card = data;
  }
  const [view] = await viewsOf([card]);
  return { gift_card: view, already_claimed: already };
}

/** `GET /api/gift-cards/mine`: the cards on the signed-in person's account, those with a balance first. */
async function mine(userId) {
  const { data, error } = await supabaseAdmin.from('BusinessGiftCard').select(CARD_COLUMNS).eq('recipient_user_id', userId)
    .in('status', ['active', 'depleted']).order('created_at', { ascending: false }).limit(200);
  if (error) throw unavailable();
  const cards = [...(data || [])].sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1));
  const [views, held, closed, lowBalance] = await Promise.all([viewsOf(cards), heldByOrders(cards), closedToCards(cards), require('./giftCardReminder').read(userId)]);
  return { about_text: `Each one pays only for orders from its own shop on Pantopus. ${BACK_TEXT}`, low_balance: lowBalance, gift_cards: views.map((view) => ({ ...view,
    // Both apps show this line under the card, whatever it is about.
    held_note: [closed.has(view.business.id) && view.balance_cents > 0 ? notTaken(view.business.name) : null, heldNote(view, held.get(view.id))].filter(Boolean).join(' ') || null })) };
}

const notTaken = (name) => `${name} doesn’t take gift cards at the moment. The money stays on the card.`;

/** Which of these cards' businesses take no card orders now, so nothing can be paid with the card: a Set of ids. Unread, it is left out. */
async function closedToCards(cards) {
  const settingsOf = require('./settings');
  const ids = [...new Set(cards.filter((card) => card.balance_cents > 0).map((card) => card.business_user_id))];
  const open = await Promise.all(ids.map((id) => settingsOf.read(id).then(settingsOf.takesCardOrders)
    .catch((err) => { logger.warn('giftCards.business_unread', { businessUserId: id, error: err.message }); return true; })));
  return new Set(ids.filter((id, i) => !open[i]));
}

/**
 * What a business reads before it stops taking card orders: how much its gift cards still hold, and for how many people; null
 * when there is nothing. A card nobody put on an account counts as somebody's. `amount`: whether the reader may know the sum.
 */
async function openNote(businessUserId, { amount }) {
  const people = new Set();
  let cents = 0;
  for (let from = 0; ; from += 1000) {
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await supabaseAdmin.from('BusinessGiftCard').select('id, balance_cents, recipient_user_id')
      .eq('business_user_id', businessUserId).eq('status', 'active').gt('balance_cents', 0).order('id').range(from, from + 999);
    if (error) throw unavailable();
    for (const card of data) { cents += card.balance_cents; people.add(card.recipient_user_id || card.id); }
    if (data.length < 1000) break;
  }
  if (!people.size) return null;
  const who = people.size === 1 ? 'one person' : `${people.size} people`;
  return `Your gift cards still hold ${amount ? `${money(cents)} for ${who}` : `money for ${who}`}. While you don’t take card orders, they can’t use them.`;
}

/** What orders that nobody has accepted yet hold of these cards: Map of card id -> { unpaid, placed } in cents. Unread, it is left out. */
async function heldByOrders(cards) {
  const held = new Map();
  try {
    const rows = await shared.readByIds(cards.map((card) => card.id), (some) => supabaseAdmin.from('BusinessOrder').select('gift_card_id, gift_card_applied_cents, status')
      .in('gift_card_id', some).in('status', ['pending_payment', 'placed']));
    for (const row of rows) {
      const sum = held.get(row.gift_card_id) || { unpaid: 0, placed: 0 };
      sum[row.status === 'placed' ? 'placed' : 'unpaid'] += row.gift_card_applied_cents || 0;
      held.set(row.gift_card_id, sum);
    }
  } catch (err) {
    logger.warn('giftCards.held_unread', { error: err.message });
  }
  return held;
}

/** Why a balance is lower than what was spent, in words, or null: an order holds part of it, and may still give it back. */
function heldNote(view, held) {
  if (held?.placed > 0) return `${money(held.placed)} is set aside for an order ${view.business.name} hasn’t accepted yet. If they don’t, it goes back on the card.`;
  if (held?.unpaid > 0) return `${money(held.unpaid)} is set aside for an order you didn’t finish paying. It’s back in about 15 minutes.`;
  return null;
}

/**
 * `POST /api/gift-cards/:giftCardId/confirm`: the card once Stripe says it is paid for, for the one who paid for it and
 * nobody else: `viewer` is { userId } (signed in) and/or { receiptToken } (the guest's own, from their purchase's
 * answer). Anyone else, with a real card's id or a made-up one, gets the same 404. The answer is what they bought
 * (boughtView): what a card's holder spends later is not its buyer's to watch.
 */
async function confirm(cardId, viewer = {}) {
  const card = await readCard(cardId);
  if (!card || card.status === 'voided') throw fail(404, 'NOT_FOUND', 'Not found');
  const payment = await readPayment(card.purchase_payment_id);
  const guestHash = /^[A-Za-z0-9_-]{43}$/.test(String(viewer.receiptToken || '')) ? guestCheckout.sha256(viewer.receiptToken) : null;
  const theirs = isGiftCardPayment(payment) && payment.metadata.gift_card_id === card.id && (
    guestCheckout.isPayerOf(payment, { id: viewer.userId || null })
    || (guestHash !== null && guestCheckout.isPayerOf(payment, { guest: { ref: guestHash.slice(0, 32) } })));
  if (!theirs) throw fail(404, 'NOT_FOUND', 'Not found');
  const now = await settlePurchase(card, { source: 'confirm' });
  if (now.status === 'pending_payment') throw fail(409, 'PAYMENT_NOT_AUTHORIZED', "Your card hasn't been charged yet.");
  return { gift_card: await buyerView(now, viewer.userId || null) };
}

// ── The public page ──────────────────────────────────────────

/**
 * The page key of `GET /api/businesses/public/:username`: { gift_cards } when they are on for the viewer and this
 * business takes card orders, else {}. `commerce` is the page's own commerce object. Never throws.
 */
async function pageKeys({ viewer = null, commerce = null }) {
  try {
    if (!configured() || !commerce || commerce.ordering_enabled !== true || commerce.prepaid_available !== true) return {};
    if (!(await enabledFor(viewer))) return {};
    return { gift_cards: { available: true, min_cents: MIN_CENTS, max_cents: MAX_CENTS, preset_cents: PRESET_CENTS, works_text: WORKS_TEXT, back_text: BACK_TEXT } };
  } catch (err) {
    return {};
  }
}

module.exports = {
  FLAG, MIN_CENTS, MAX_CENTS, NOT_FOUND_HERE, enabledFor, configured, normalizeCode, hashCode, masked, isGiftCardPayment, readCard, cardByCode, cardView, viewsOf,
  ledger, purchase, settlePurchase, sendCode, sweepCodes, sweepRefunded, sweepAbandoned, onPaymentEvent, onPaymentCanceled, giveBack, sweepGiveBacks, returnFee, sweepFees, onPurchaseRefunded, voidIfRefunded, onHold, releasable, claim, mine, confirm, pageKeys,
  tooManyWrong, noteWrong, notTaken, openNote,
};
