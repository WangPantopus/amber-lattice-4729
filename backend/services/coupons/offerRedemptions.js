'use strict';

/**
 * One coupon engine (Wave E, spec section 4B): a mail coupon is one "OfferRedemption" row per home per campaign (per
 * person for a customer note), and it is used once, online or at the counter.
 *
 *   clipped ──► reserved   a checkout started with it: held for ten minutes for that checkout's PaymentIntent
 *   reserved ─► clipped    the checkout was cancelled, or its hold ran out
 *   reserved ─► redeemed   that checkout's payment was captured
 *   redeemed ─► clipped    that payment was refunded in full, and the coupon hasn't ended (giveBackFor)
 *   clipped ──► redeemed   the business's staff scanned its QR (or typed its code)
 *
 * Every move is one database function that locks the row (reserve_offer_redemption, release_offer_redemption,
 * burn_offer_redemption), so two checkouts, or two cashiers, can never both use it.
 *
 * A checkout attaches a coupon in three calls, whatever it sells (an invoice, pay-link or counter payment today;
 * a booking or an order the same way):
 *   couponForSale()  what it takes off this sale (nothing is written): the discount, the net sale, the tax on it
 *   reserve()        once the checkout has its PaymentIntent
 *   burn()           when that payment is captured; release() when the checkout is let go
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getAccessibleHomeIds } = require('../../utils/homeMailAccess');
const { validTimezone } = require('../../utils/timezone');
const qr = require('./couponQr');
const math = require('./couponMath');
const deliveries = require('./offerDeliveries');

const { fail, UUID, held } = deliveries;
const FALLBACK_TIME_ZONE = 'America/Los_Angeles';
const HOLD_MINUTES = 10;
const USABLE = new Set(['clipped', 'pending']);

const money = (cents) => require('../businessMoney/shared').money(cents);

function uuidFrom(key) {
  const h = crypto.createHash('sha256').update(key).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const COUPON_GONE = () => fail(404, 'COUPON_NOT_FOUND', "This coupon isn't available.");

async function readRedemption(id) {
  if (!UUID.test(String(id || ''))) return null;
  const { data, error } = await supabaseAdmin.from('OfferRedemption').select('*').eq('id', id).maybeSingle();
  if (error) throw fail(503, 'COUPON_UNAVAILABLE', "We couldn't check this coupon. Please try again.");
  return withOrderHold(data || null);
}

/** The home's (or, for a customer note, the person's) coupon for this delivery; null until someone clips it. */
async function redemptionForDelivery({ delivery, campaign }, userId) {
  let query = supabaseAdmin.from('OfferRedemption').select('*').eq('campaign_id', campaign.id);
  query = delivery.home_id ? query.eq('home_id', delivery.home_id) : query.is('home_id', null).eq('user_id', userId);
  const { data, error } = await query.order('created_at').limit(1);
  if (error) throw fail(503, 'COUPON_UNAVAILABLE', "We couldn't check this coupon. Please try again.");
  const row = data?.[0] || null;
  if (row?.status === 'redeemed' && row.payment_id) {
    // Who paid with it, who may not be who clipped it. Unread, nobody is shown what the order came to.
    const { data: payment } = await supabaseAdmin.from('Payment').select('payer_id').eq('id', row.payment_id).maybeSingle();
    row.paid_by = payment?.payer_id || null;
  }
  return withOrderHold(row);
}

/**
 * A submitted pickup belongs to the order, even while its original checkout timer is still running.
 * Use the linked order and its holding intent together. Don't promise a release time while the result is unknown.
 * This is a read for Mail, preview and the counter. The reservation RPC must arbitrate concurrent writes.
 */
async function withOrderHold(row) {
  if (row?.status !== 'reserved' || row.awaitingOrderPayment || !row.reserved_payment_intent_id) return row;
  const { data: order, error } = await supabaseAdmin.from('BusinessOrder')
    .select('status, payment:payment_id!inner(payment_status, dispute_id)')
    .eq('coupon_redemption_id', row.id).eq('payment.stripe_payment_intent_id', row.reserved_payment_intent_id)
    .eq('payment_mode', 'prepaid').maybeSingle();
  if (error) throw fail(503, 'COUPON_UNAVAILABLE', "We couldn't check this coupon. Please try again.");
  if (!order) return row;
  const status = order.payment.payment_status;
  // A delayed callback can leave a paid or disputed order in pending_payment.
  // Only an unstarted card or a confirmed release can make the elapsed hold usable.
  if (!order.payment.dispute_id) {
    // After a decline the buyer can replace the card on this same intent.
    if (['canceled', 'refunded_full'].includes(status)) return row;
    if (order.status === 'pending_payment' && !held(row) && ['none', 'setup_pending', 'ready_to_authorize'].includes(status)) return row;
  }
  return { ...row, awaitingOrderPayment: true, reserved_until: null };
}

// ── Clipping, and the Vault ──────────────────────────────────

/**
 * Clips the delivery's coupon for the reader's home: one per home per campaign, whoever in the household clips first.
 * With `saveToVault` the coupon is also filed in the Vault (the Home's "Local Offers" folder).
 * Answers { offer, redemption, vault_mail_id }.
 */
async function clip({ deliveryId, user, saveToVault = false }) {
  const loaded = await deliveries.readableDelivery(deliveryId, user.id);
  const { delivery, campaign } = loaded;
  const terms = deliveries.termsOf(loaded);
  if (!terms || !campaign.offer_id) throw fail(409, 'NOT_A_COUPON', 'There is no coupon to clip on this one.');

  let redemption = await redemptionForDelivery(loaded, user.id);
  if (!redemption) {
    const { data, error } = await supabaseAdmin.from('OfferRedemption').insert({
      offer_id: campaign.offer_id,
      user_id: user.id,
      merchant_id: campaign.business_user_id,
      campaign_id: campaign.id,
      delivery_id: delivery.id,
      home_id: delivery.home_id || null,
      redemption_type: 'save',
      status: 'clipped',
    }).select().maybeSingle();
    // Someone in the household clipped it this moment (one per home), or this person already holds this offer.
    if (error && error.code !== '23505') throw fail(503, 'COUPON_UNAVAILABLE', "We couldn't clip this coupon. Please try again.");
    redemption = data || await redemptionForDelivery(loaded, user.id);
    if (!redemption) throw fail(409, 'COUPON_ALREADY_HELD', 'You already have this coupon from another home.');
  }
  if (!redemption.code_hash) {
    const codeHash = qr.manualCodeHash(campaign.business_user_id, qr.manualCodeBody(redemption.id));
    await supabaseAdmin.from('OfferRedemption').update({ code_hash: codeHash }).eq('id', redemption.id).is('code_hash', null);
    redemption.code_hash = codeHash;
  }
  if (!delivery.clipped_at) {
    const { data: rows } = await supabaseAdmin.from('CampaignDelivery')
      .update({ clipped_at: new Date().toISOString(), ...(delivery.redeemed_at ? {} : { status: 'clipped' }) })
      .eq('id', delivery.id).is('clipped_at', null).select('status, clipped_at');
    if (rows?.length) {
      Object.assign(delivery, rows[0]);
      await require('./readSessions').markDirty(campaign.id);
    }
  }
  let vaultMailId = delivery.vault_mail_id || null;
  if (saveToVault && !vaultMailId) {
    vaultMailId = await fileCoupon(loaded, user.id, redemption);
    if (vaultMailId) delivery.vault_mail_id = vaultMailId;
  }
  return { offer: await deliveries.offerView(loaded, redemption, user), redemption: deliveries.redemptionView(redemption, user), vault_mail_id: vaultMailId };
}

/** "Dec 28, 2026": a date as the offer's own fine print says it, in the campaign's time zone. */
function dayOf(at, { creative }, format = { month: 'short', day: 'numeric', year: 'numeric' }) {
  return new Date(at).toLocaleDateString('en-US', { ...format, timeZone: validTimezone(creative?.time_zone) || FALLBACK_TIME_ZONE });
}

/** The "Local Offers" folder of a Home's cabinet (or of the person's own, for a customer note), made on first use. */
async function localOffersFolder(userId, homeId) {
  let query = supabaseAdmin.from('VaultFolder').select('id').ilike('label', 'Local Offers');
  query = homeId ? query.eq('drawer', 'home').eq('home_id', homeId) : query.eq('drawer', 'personal').eq('user_id', userId);
  const { data: existing } = await query.order('created_at').limit(1);
  if (existing?.length) return existing[0].id;
  const { data: made, error } = await supabaseAdmin.from('VaultFolder').insert({
    user_id: userId, home_id: homeId || null, drawer: homeId ? 'home' : 'personal', label: 'Local Offers', icon: '🎟', color: '#B45309',
    system: false, sort_order: 20, auto_file_rules: [],
  }).select('id').maybeSingle();
  if (error) logger.warn('coupons.vault_folder_not_made', { homeId, error: error.message });
  return made?.id || null;
}

/**
 * The "Mail" row both Vault pieces of an offer share (the saved coupon, the receipt of its use in store): filed in
 * Local Offers, shared with the household for a Home's offer, the person's own for a customer note's.
 */
async function filedPiece(loaded, userId, redemption, { id, title, content, facts }) {
  const { delivery, campaign } = loaded;
  const business = deliveries.businessCard(loaded);
  const now = new Date().toISOString();
  return {
    id,
    recipient_user_id: delivery.home_id ? null : userId,
    recipient_home_id: delivery.home_id || null,
    sender_user_id: campaign.business_user_id,
    sender_business_name: business.name,
    sender_display: business.name,
    sender_logo_url: business.logo_url,
    sender_trust: business.verified ? 'verified_business' : 'unknown',
    drawer: delivery.home_id ? 'home' : 'personal',
    privacy: delivery.home_id ? 'shared_household' : 'private_to_person',
    delivery_visibility: delivery.home_id ? 'home_members' : null,
    mail_object_type: 'postcard',
    subject: title.slice(0, 500),
    display_title: title.slice(0, 500),
    content,
    preview_text: content.slice(0, 140),
    key_facts: facts,
    lifecycle: 'filed',
    vault_folder_id: await localOffersFolder(userId, delivery.home_id || null),
    delivered_at: now,
    // Filed by an act of the household's, not delivered: it makes no round and no notice.
    special_delivery: true,
    viewed: true,
    viewed_at: now,
    campaign_id: campaign.id,
    campaign_delivery_id: delivery.id,
    tags: ['local-offer'],
    mail_extracted: { local_offer: { delivery_id: delivery.id, redemption_id: redemption.id }, summary: title, summary_source: 'sender', summary_at: now },
  };
}

/**
 * Files the clipped coupon in the Vault: one "Mail" row of type 'coupon', made once per delivery (its id comes from the
 * delivery's), shared with the household for a Home's offer. Answers its id, or null when it couldn't be filed (the
 * clip stands either way).
 */
async function fileCoupon(loaded, userId, redemption) {
  const { delivery, campaign } = loaded;
  try {
    const creative = deliveries.creativeOf(loaded);
    const business = deliveries.businessCard(loaded);
    const id = uuidFrom(`pantopus:coupon-vault:v1:${delivery.id}`);
    const title = [creative.discount_label, creative.headline].filter(Boolean).join(' · ') || `An offer from ${business.name}`;
    const until = dayOf(delivery.expires_at, loaded);
    const facts = [
      ...(creative.discount_label ? [{ label: 'Offer', value: creative.discount_label }] : []),
      ...(creative.min_purchase_cents ? [{ label: 'Minimum purchase', value: money(creative.min_purchase_cents) }] : []),
      { label: 'Valid through', value: until },
      { label: 'Code', value: qr.manualCode(redemption.id, business.name, loaded.creative.offer?.code_prefix) },
    ];
    const content = [
      title, ...(creative.subline ? [creative.subline] : []), '',
      `From ${business.name}. One per home, valid through ${until}.`,
      ...(creative.fine_print ? ['', creative.fine_print] : []),
    ].join('\n');
    const row = {
      ...(await filedPiece(loaded, userId, redemption, { id, title, content, facts })),
      type: 'coupon',
      mail_type: 'promotion',
      category: 'coupon',
      expires_at: delivery.expires_at,
    };
    // Who saved it: the reminder before it ends goes to them (couponReminders).
    row.mail_extracted.local_offer.saved_by = userId;
    const { error } = await supabaseAdmin.from('Mail').upsert(row, { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw new Error(error.message);
    await supabaseAdmin.from('CampaignDelivery').update({ vault_mail_id: id }).eq('id', delivery.id).is('vault_mail_id', null);
    return id;
  } catch (err) {
    logger.warn('coupons.vault_coupon_not_filed', { deliveryId: delivery.id, error: err.message });
    return null;
  }
}

/**
 * Files the receipt of a coupon a cashier used up: one "Mail" row of type 'receipt' per coupon, beside the saved one.
 * It says what the coupon took off, never what the rest of the purchase came to: the whole household reads it. An
 * order paid on Pantopus files its own full receipt with the payer (businessMoney/invoicePayments). Never throws.
 */
async function fileInStoreReceipt(loaded, redemption) {
  const { delivery } = loaded;
  try {
    const creative = deliveries.creativeOf(loaded);
    const business = deliveries.businessCard(loaded);
    const saved = Number(redemption.discount_applied_cents) > 0 ? money(Number(redemption.discount_applied_cents)) : null;
    const offer = [creative.discount_label, creative.headline].filter(Boolean).join(' · ') || 'Coupon';
    const day = dayOf(redemption.redeemed_at || Date.now(), loaded);
    const title = saved ? `${business.name} · Saved ${saved} with a Pantopus coupon` : `${business.name} · Pantopus coupon used in store`;
    const content = [
      title, '', `Your household's coupon from ${business.name} was used in store on ${day}.`, offer, '',
      'Each coupon works once, so this one is used up.',
    ].join('\n');
    const row = {
      ...(await filedPiece(loaded, redemption.user_id, redemption, {
        id: uuidFrom(`pantopus:coupon-receipt:v1:${redemption.id}`), title, content,
        facts: [{ label: 'Offer', value: offer }, ...(saved ? [{ label: 'Coupon savings', value: saved }] : []), { label: 'Date', value: day }],
      })),
      type: 'receipt',
      mail_type: 'other',
      category: 'receipt',
    };
    const { error } = await supabaseAdmin.from('Mail').upsert(row, { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw new Error(error.message);
    return row.id;
  } catch (err) {
    logger.warn('coupons.in_store_receipt_not_filed', { deliveryId: delivery?.id, error: err.message });
    return null;
  }
}

// ── The in-store QR ──────────────────────────────────────────

/**
 * The QR and typed code for the reader's clipped coupon (clipping it now if nobody has). Refused for a coupon that
 * is used, expired or only for ordering on Pantopus.
 */
async function qrFor({ deliveryId, user }) {
  const loaded = await deliveries.readableDelivery(deliveryId, user.id);
  const mode = deliveries.redemptionModeOf(loaded);
  if (mode === 'order') throw fail(409, 'COUPON_ONLINE_ONLY', 'This coupon is for ordering on Pantopus.');
  const { redemption: view } = await clip({ deliveryId, user });
  const redemption = await readRedemption(view.id);
  if (redemption.status === 'redeemed') {
    throw fail(409, 'ALREADY_REDEEMED', 'This coupon has already been used.', { redeemed_at: redemption.redeemed_at });
  }
  if (held(redemption)) throw fail(409, 'COUPON_IN_USE', 'This coupon is being used in a checkout right now.', { reserved_until: redemption.reserved_until });
  if (!USABLE.has(redemption.status) && redemption.status !== 'reserved') throw fail(410, 'OFFER_EXPIRED', 'This coupon has expired.');
  await require('../mailCampaigns/activity').codeShown(loaded);
  const business = deliveries.businessCard(loaded);
  return {
    ...qr.qrPayload(redemption.id),
    manual_code: qr.manualCode(redemption.id, business.name, loaded.creative.offer?.code_prefix),
    redemption_id: redemption.id,
    single_use: true,
    business: { id: business.id, name: business.name },
  };
}

// ── The staff scanner ────────────────────────────────────────

const SCAN_REFUSALS = {
  malformed: [400, 'COUPON_CODE_INVALID', "That isn't a Pantopus coupon code."],
  forged: [400, 'COUPON_CODE_INVALID', "That isn't a Pantopus coupon code."],
  expired: [410, 'QR_EXPIRED', 'This code has expired. Ask the customer to show the coupon again.'],
};

/** The coupon a cashier scanned or typed, if it is this business's; a refusal otherwise. Nothing is written. */
async function scanned({ businessId, qrPayload, code }) {
  let redemption = null;
  if (qrPayload) {
    const read = qr.readQrPayload(qrPayload);
    if (!read.ok) throw fail(...SCAN_REFUSALS[read.reason]);
    redemption = await readRedemption(read.redemptionId);
  } else {
    const body = qr.normalizeManualCode(code);
    if (!body) throw fail(...SCAN_REFUSALS.malformed);
    const { data, error } = await supabaseAdmin.from('OfferRedemption').select('*')
      .eq('merchant_id', businessId).eq('code_hash', qr.manualCodeHash(businessId, body)).limit(1);
    if (error) throw fail(503, 'COUPON_UNAVAILABLE', "We couldn't check this coupon. Please try again.");
    redemption = await withOrderHold(data?.[0] || null);
  }
  // Another business's coupon is answered as no coupon at all.
  if (!redemption || redemption.merchant_id !== businessId || !redemption.campaign_id) throw fail(404, 'COUPON_NOT_FOUND', "We couldn't find that coupon.");
  const loaded = redemption.delivery_id ? await deliveries.loadDelivery(redemption.delivery_id) : null;
  if (!loaded) throw fail(404, 'COUPON_NOT_FOUND', "We couldn't find that coupon.");
  return { redemption, loaded };
}

const REFUSAL_OF_CODE = {
  ALREADY_REDEEMED: 'redeemed', COUPON_EXPIRED: 'expired', OFFER_EXPIRED: 'expired', COUPON_IN_USE: 'in_checkout', COUPON_ONLINE_ONLY: 'online_only',
  COUPON_MIN_PURCHASE: 'min_purchase', COUPON_NOT_FOUND: 'not_found', COUPON_CODE_INVALID: 'not_found', QR_EXPIRED: 'code_over', COUPON_NOT_VALID: 'cancelled',
};

/**
 * Why the counter can't take this coupon, in the words every app shows: { kind, title, body, button }; null for anything
 * else. `kind` is a coupon's state or an error's code. The times are in the business's own time zone.
 */
function counterRefusal(kind, { redeemedAt = null, expiresAt = null, minPurchaseText = null, zone = null } = {}) {
  const at = (when, format) => new Date(when).toLocaleString('en-US', { ...format, timeZone: validTimezone(zone) || FALLBACK_TIME_ZONE }).replace(/\u202f/g, ' ');
  const say = (title, body, button = 'Scan another') => ({ kind: REFUSAL_OF_CODE[kind] || kind, title, body, button });
  switch (REFUSAL_OF_CODE[kind] || kind) {
    case 'redeemed': {
      const when = redeemedAt
        ? `It was used on ${at(redeemedAt, { weekday: 'long', month: 'long', day: 'numeric' })} at ${at(redeemedAt, { hour: 'numeric', minute: '2-digit' }).replace('AM', 'a.m.').replace('PM', 'p.m.')} ` : '';
      return say('This coupon was already used', `${when}Each home gets one.`);
    }
    case 'expired': return say('This coupon has ended', expiresAt ? `Its last day was ${at(expiresAt, { month: 'long', day: 'numeric' })}.` : 'Its last day has passed.');
    case 'min_purchase': return say('The purchase is too small', minPurchaseText ? `This coupon needs ${minPurchaseText} or more before the discount.` : 'This coupon needs a larger purchase before the discount.', 'Change the amount');
    case 'in_checkout': return say('It’s being used in an online order', 'Ask the customer to finish that order or cancel it.', 'Try again');
    case 'online_only': return say('This one is for ordering online', 'The customer uses it when they order from you on Pantopus.');
    case 'code_over': return say('This code has run out', 'Ask the customer to open the coupon again. A new code shows by itself.');
    case 'cancelled': return say('This coupon can’t be used', 'It was taken back before it was used.');
    case 'not_found': return say('This isn’t one of your coupons', 'Check the code, or ask to see the coupon again.');
    default: return null;
  }
}

/** What the cashier's sheet shows before the burn. Never who the customer is or where they live. */
function scanView({ redemption, loaded }, { subtotalCents = null } = {}) {
  const creative = deliveries.creativeOf(loaded);
  const terms = deliveries.termsOf(loaded);
  const expired = deliveries.isExpired(loaded.delivery);
  const state = redemption.status === 'redeemed' ? 'redeemed'
    : redemption.status === 'cancelled' ? 'cancelled'
      : expired || redemption.status === 'expired' ? 'expired'
        : held(redemption) ? 'in_checkout'
          : deliveries.redemptionModeOf(loaded) === 'order' ? 'online_only' : 'valid';
  const out = {
    redemption_id: redemption.id,
    state,
    state_text: {
      valid: 'Valid · Single-use', redeemed: 'Already redeemed', expired: 'Expired', cancelled: 'Cancelled',
      in_checkout: 'Being used in an online checkout right now', online_only: 'For ordering on Pantopus only',
    }[state],
    offer: {
      name: [creative.discount_label, creative.headline].filter(Boolean).join(' · ') || 'Coupon',
      discount_label: creative.discount_label,
      discount_type: creative.discount_type,
      min_purchase_cents: creative.min_purchase_cents,
      min_purchase_text: creative.min_purchase_cents ? money(creative.min_purchase_cents) : null,
      expires_at: loaded.delivery.expires_at,
    },
    redeemed_at: redemption.redeemed_at || null,
    discount: null,
    refusal: state === 'valid' ? null : counterRefusal(state, {
      redeemedAt: redemption.redeemed_at, expiresAt: loaded.delivery.expires_at, zone: loaded.creative?.time_zone,
    }),
  };
  // A free item or a two-for-one names no price, so at the counter only a percentage or an amount off is worked out.
  if (subtotalCents !== null && terms && ['percentage', 'fixed'].includes(terms.discount_type)) {
    const applied = math.applyCoupon(terms, { subtotalCents, lineItems: [{ amount_cents: subtotalCents, quantity: 1 }] });
    out.discount = applied.ok
      ? { ok: true, subtotal_cents: subtotalCents, discount_cents: applied.discountCents, discount_text: money(applied.discountCents),
        net_cents: applied.netSaleCents, net_text: money(applied.netSaleCents) }
      : { ok: false, code: applied.code, refusal: counterRefusal(applied.code, { minPurchaseText: applied.minPurchaseCents ? money(applied.minPurchaseCents) : null }), text: applied.code === 'COUPON_MIN_PURCHASE'
        ? `This coupon needs a purchase of ${money(applied.minPurchaseCents)} or more.` : "This coupon doesn't apply to that amount." };
  }
  return out;
}

async function verifyForStaff({ businessId, qrPayload = null, code = null, receiptSubtotalCents = null }) {
  const found = await scanned({ businessId, qrPayload, code });
  const view = scanView(found, { subtotalCents: receiptSubtotalCents });
  return { ...view, usual_amounts_cents: view.state === 'valid' ? await usualAmounts(businessId, view.offer.min_purchase_cents) : [] };
}

const ROUND_TO = 500;

/**
 * Three round amounts to tap in place of typing the receipt: what this business usually sells for, before a discount,
 * to the nearest $5 and never under the coupon's minimum. Empty until it has ten sales to go by. Never throws.
 */
async function usualAmounts(businessId, leastCents = 0) {
  const { data, error } = await supabaseAdmin.rpc('business_usual_sales', { p_business_user_id: businessId });
  if (error) {
    logger.warn('coupons.usual_amounts_unread', { businessId, error: error.message });
    return [];
  }
  const floor = Math.ceil(leastCents / ROUND_TO) * ROUND_TO;
  const amounts = (data || []).map((cents) => Math.max(ROUND_TO, floor, Math.round(cents / ROUND_TO) * ROUND_TO));
  return [...new Set(amounts)].sort((a, b) => a - b);
}

/**
 * The burn at the counter: once, whoever scans first. The second scan is answered 409 ALREADY_REDEEMED with when.
 * `receiptSubtotalCents` (optional) is the sale it was used on: the discount is worked out from it and both are kept,
 * so the business sees what its coupons brought in. A free item or a two-for-one names no price, so no discount can be
 * worked out: the sale is kept as it was typed.
 */
async function redeemForStaff({ businessId, actorId, qrPayload = null, code = null, receiptSubtotalCents = null }) {
  const found = await scanned({ businessId, qrPayload, code });
  const { redemption, loaded } = found;
  const view = scanView(found, { subtotalCents: receiptSubtotalCents });
  const { refusal } = view;
  if (view.state === 'redeemed') throw fail(409, 'ALREADY_REDEEMED', 'This coupon has already been redeemed.', { redeemed_at: redemption.redeemed_at, refusal });
  if (view.state === 'expired') throw fail(410, 'COUPON_EXPIRED', 'This coupon has expired.', { refusal });
  if (view.state === 'in_checkout') throw fail(409, 'COUPON_IN_USE', 'This coupon is being used in an online checkout right now.', { refusal });
  if (view.state !== 'valid') throw fail(409, 'COUPON_NOT_VALID', view.state_text, { refusal });
  if (view.discount && !view.discount.ok) throw fail(422, view.discount.code, view.discount.text, { field: 'receipt_subtotal_cents', refusal: view.discount.refusal });

  const discount = view.discount?.ok ? view.discount.discount_cents : null;
  const saleCents = view.discount?.ok ? view.discount.net_cents : receiptSubtotalCents;
  const burned = await burn({
    redemptionId: redemption.id, paymentId: null, verifiedByUserId: actorId,
    orderTotalCents: saleCents, discountCents: discount,
  });
  if (!burned.ok) {
    if (burned.error === 'already_redeemed') {
      throw fail(409, 'ALREADY_REDEEMED', 'This coupon has already been redeemed.', { redeemed_at: burned.redeemed_at });
    }
    if (burned.error === 'in_use') throw fail(409, 'COUPON_IN_USE', 'This coupon is being used in an online checkout right now.');
    if (burned.error === 'expired') throw fail(410, 'COUPON_EXPIRED', 'This coupon has expired.');
    if (burned.error === 'unavailable') throw fail(503, 'COUPON_UNAVAILABLE', "We couldn't redeem this coupon. Please try again.");
    throw fail(409, 'COUPON_NOT_VALID', 'This coupon can no longer be redeemed.');
  }
  const used = { ...redemption, status: 'redeemed', redeemed_at: burned.redeemed_at, discount_applied_cents: discount };
  await Promise.all([afterBurn({ redemption: used, loaded, where: 'in_store' }), fileInStoreReceipt(loaded, used)]);
  const business = deliveries.businessCard(loaded);
  return {
    redeemed: true,
    redemption_id: redemption.id,
    redeemed_at: burned.redeemed_at,
    discount_cents: discount,
    discount_text: discount === null ? null : money(discount),
    headline: discount === null ? 'Redeemed' : `Redeemed · ${money(discount)} off`,
    offer: view.offer,
    business: { id: business.id, name: business.name },
  };
}

// ── The database's moves ─────────────────────────────────────

const first = (data) => (Array.isArray(data) ? data[0] : data) || {};

/**
 * Holds the coupon for a checkout's PaymentIntent (ten minutes). The same intent asking again keeps its hold.
 * Answers { ok, error?, reserved_until, reservation_version? }: error 'in_use' (another checkout holds it), 'redeemed', 'expired',
 * 'not_valid', or 'unavailable' (the database couldn't be asked).
 */
async function reserve({ redemptionId, paymentIntentId, attach = {}, holdMinutes = HOLD_MINUTES }) {
  // The database holds a coupon for the person it was clipped by. Who may spend it (that person, or their household)
  // is decided before this (couponForSale), so the hold is always asked for in the clipper's name.
  const owner = await readRedemption(redemptionId).catch(() => null);
  if (!owner) return { ok: false, error: 'unavailable' };
  if (owner.awaitingOrderPayment && owner.reserved_payment_intent_id !== paymentIntentId) {
    return { ok: false, error: 'in_use', reserved_until: null };
  }
  const { data, error } = await supabaseAdmin.rpc('reserve_offer_redemption', {
    p_redemption_id: redemptionId, p_user_id: owner.user_id, p_payment_intent_id: paymentIntentId, p_hold_minutes: holdMinutes,
  });
  if (error) {
    logger.warn('coupons.reserve_failed', { redemptionId, error: error.message });
    return { ok: false, error: 'unavailable' };
  }
  const row = first(data);
  if (row.success !== true) {
    const code = { ALREADY_REDEEMED: 'redeemed', ALREADY_RESERVED: 'in_use', EXPIRED: 'expired' }[row.error] || 'not_valid';
    return { ok: false, error: code, reserved_until: row.reserved_until || null, redeemed_at: row.redeemed_at || null };
  }
  // What it is held for (an invoice today; a booking or an order the same way).
  const links = Object.fromEntries(['business_invoice_id', 'booking_id', 'listing_order_id'].filter((k) => attach[k]).map((k) => [k, attach[k]]));
  if (Object.keys(links).length) {
    await supabaseAdmin.from('OfferRedemption').update(links).eq('id', redemptionId).eq('reserved_payment_intent_id', paymentIntentId);
  }
  // Bind cleanup to the reservation returned under the lock. Reading again here
  // could give a delayed checkout the version of a newer payment.
  return {
    ok: true,
    reserved_until: row.redemption?.reserved_until || null,
    reservation_version: row.redemption ? deliveries.reservationVersion(row.redemption) : null,
  };
}

/** Lets a checkout's hold go (only that checkout's: another intent's hold is untouched). Never throws. */
async function release(hold) {
  return (await releaseResult(hold))?.success === true;
}

// Recovery needs the row the RPC saw under lock, including on a no-op.
async function releaseResult({ redemptionId, paymentIntentId }) {
  if (!redemptionId || !paymentIntentId) return null;
  const { data, error } = await supabaseAdmin.rpc('release_offer_redemption', {
    p_redemption_id: redemptionId, p_payment_intent_id: paymentIntentId,
  });
  if (error) {
    logger.warn('coupons.release_failed', { redemptionId, error: error.message });
    return null;
  }
  return first(data);
}

/** Uses the coupon up. Answers { ok, error?, redeemed_at }. */
async function burn({ redemptionId, paymentId = null, orderTotalCents = null, discountCents = null, verifiedByUserId = null }) {
  const { data, error } = await supabaseAdmin.rpc('burn_offer_redemption', {
    p_redemption_id: redemptionId, p_payment_id: paymentId, p_order_total_cents: orderTotalCents,
    p_discount_cents: discountCents, p_verified_by_user_id: verifiedByUserId,
  });
  if (error) {
    logger.error('coupons.burn_failed', { redemptionId, paymentId, error: error.message });
    return { ok: false, error: 'unavailable' };
  }
  const row = first(data);
  if (row.success !== true) {
    const code = { ALREADY_REDEEMED: 'already_redeemed', EXPIRED: 'expired', RESERVED_FOR_CHECKOUT: 'in_use' }[row.error] || 'not_valid';
    return { ok: false, error: code, redeemed_at: row.redeemed_at || null };
  }
  return { ok: true, redeemed_at: row.redemption?.redeemed_at || new Date().toISOString() };
}

// ── A checkout's coupon ──────────────────────────────────────

const SALE_REFUSALS = {
  COUPON_MIN_PURCHASE: (r) => [422, 'COUPON_MIN_PURCHASE', `This coupon needs a purchase of ${money(r.minPurchaseCents)} or more.`],
  COUPON_NOT_APPLICABLE: () => [422, 'COUPON_NOT_APPLICABLE', "This coupon doesn't apply to this purchase."],
  COUPON_COVERS_SALE: () => [422, 'COUPON_COVERS_SALE', 'This coupon covers the whole purchase. Show it in store instead.'],
};

/**
 * What the buyer's coupon takes off this sale. Nothing is written. Throws the refusal the buyer is shown: not theirs
 * (404), another business's, used, held by another checkout (409), expired (410), under its minimum (422).
 *
 * @param {{ redemptionId: string, buyerId: string, businessUserId: string, subtotalCents: number, taxCents?: number,
 *   lineItems?: object[], paymentIntentId?: string|null }} sale  `paymentIntentId`: the checkout's own intent, whose hold
 *   on the coupon is not "another checkout"
 * @returns {Promise<{ redemption: object, discountCents: number, netSaleCents: number, taxCents: number, label: string,
 *   campaignId: string, deliveryId: string|null }>}
 */
async function couponForSale({ redemptionId, buyerId, businessUserId, subtotalCents, taxCents = 0, lineItems = [], paymentIntentId = null }) {
  // On for the business or for the person paying (as the staff scanner): a resident who was shown the coupon can use it.
  if (!(await deliveries.campaignsOn(String(businessUserId))) && !(await deliveries.campaignsOn(String(buyerId)))) throw COUPON_GONE();
  const redemption = await readRedemption(redemptionId);
  if (!redemption || !redemption.campaign_id) throw COUPON_GONE();
  // The buyer's own coupon, or their household's: one per home, so whoever of them pays may use it.
  if (redemption.user_id !== buyerId) {
    const homes = redemption.home_id ? await getAccessibleHomeIds(buyerId) : [];
    if (!redemption.home_id || !homes.includes(redemption.home_id)) throw COUPON_GONE();
  }
  if (redemption.merchant_id !== businessUserId) throw fail(409, 'COUPON_OTHER_BUSINESS', 'This coupon is for another business.');
  if (redemption.status === 'redeemed') throw fail(409, 'ALREADY_REDEEMED', 'This coupon has already been used.', { redeemed_at: redemption.redeemed_at });
  if (held(redemption) && redemption.reserved_payment_intent_id !== paymentIntentId) {
    throw fail(409, 'COUPON_IN_USE', 'This coupon is being used in another checkout right now.', { reserved_until: redemption.reserved_until });
  }
  if (!USABLE.has(redemption.status) && redemption.status !== 'reserved') throw fail(410, 'COUPON_EXPIRED', 'This coupon has expired.');
  const loaded = redemption.delivery_id ? await deliveries.loadDelivery(redemption.delivery_id) : null;
  if (!loaded) throw COUPON_GONE();
  if (deliveries.isExpired(loaded.delivery)) throw fail(410, 'COUPON_EXPIRED', 'This coupon has expired.');
  if (deliveries.redemptionModeOf(loaded) === 'qr') throw fail(409, 'COUPON_IN_STORE_ONLY', 'This coupon is for use in store. Show its QR at checkout.');
  const terms = deliveries.termsOf(loaded);
  const applied = math.applyCoupon(terms, { subtotalCents, taxCents, lineItems });
  if (!applied.ok) throw fail(...SALE_REFUSALS[applied.code](applied));
  return {
    redemption,
    discountCents: applied.discountCents,
    netSaleCents: applied.netSaleCents,
    taxCents: applied.taxCents,
    label: deliveries.creativeOf(loaded).discount_label || 'Coupon',
    campaignId: loaded.campaign.id,
    deliveryId: loaded.delivery.id,
  };
}

/**
 * Uses up the coupon a captured payment was made with, then what follows a burn (the campaign's recount, the customer
 * record). For any checkout: safe to repeat, since the same payment burning again is answered as done.
 * Answers 'done', 'retry' (the database couldn't be asked, or the customer record wasn't written: call again) or 'lost'
 * (the coupon was used by something else: the sale stands and a person is told).
 */
async function burnCaptured({ redemptionId, paymentId, payerId, orderTotalCents, discountCents, at = null }) {
  const burned = await burn({ redemptionId, paymentId, orderTotalCents, discountCents });
  if (!burned.ok && burned.error === 'unavailable') return 'retry';
  const row = await readRedemption(redemptionId).catch(() => undefined);
  if (row === undefined) return 'retry';
  if (!row || row.status !== 'redeemed' || row.payment_id !== paymentId) {
    logger.error('coupons.not_burned_by_its_payment', { paymentId, redemptionId, error: burned.error });
    const { sendAlert, SEVERITY } = require('../alertingService');
    await sendAlert({
      severity: SEVERITY.WARNING, title: 'Mail coupon not used up by its payment',
      message: `Payment ${paymentId} was captured with coupon ${redemptionId} (${money(discountCents)} off), but the coupon could not be marked used (${burned.error || row?.status}).`,
      metadata: { paymentId, redemptionId }, dedup_key: `coupon-not-burned:${paymentId}`,
    }).catch(() => null);
    return 'lost';
  }
  return (await afterBurn({ redemption: row, where: 'online', payerId, at })) ? 'done' : 'retry';
}

/**
 * What the reader's coupon would take off a sale of `subtotalCents` (and its tax), for a checkout to show before it
 * starts. Nothing is written or held. The refusals are couponForSale's.
 */
async function previewForResident({ deliveryId, user, subtotalCents, taxCents = 0, pageSlug = null, eventTypeSlug = null }) {
  const loaded = await deliveries.readableDelivery(deliveryId, user.id);
  const redemption = await redemptionForDelivery(loaded, user.id);
  if (!redemption) throw fail(404, 'COUPON_NOT_CLIPPED', 'Clip this coupon first.');
  return previewSale({ redemptionId: redemption.id, buyerId: user.id, businessUserId: loaded.campaign.business_user_id, subtotalCents, taxCents, pageSlug, eventTypeSlug });
}

/** What this coupon would take off a sale at this business, as previewForResident answers. Nothing is written or held. */
async function previewSale({ redemptionId, buyerId, businessUserId, subtotalCents, taxCents = 0, pageSlug = null, eventTypeSlug = null }) {
  const applied = await couponForSale({
    redemptionId, buyerId, businessUserId, subtotalCents, taxCents, lineItems: [{ amount_cents: subtotalCents, quantity: 1 }],
  });
  const total = applied.netSaleCents + applied.taxCents;
  // Asked for a service's booking: what that booking charges and gives back with the coupon on it (a deposit, and the
  // words about cancelling, change with the price).
  const booking = pageSlug && eventTypeSlug
    ? await require('../scheduling/bookingService').couponBookingTerms({
      pageSlug, eventTypeSlug, businessUserId, subtotalCents, netCents: applied.netSaleCents,
    })
    : null;
  return {
    offer_redemption_id: redemptionId,
    label: applied.label,
    subtotal_cents: subtotalCents,
    discount_cents: applied.discountCents,
    discount_text: money(applied.discountCents),
    net_cents: applied.netSaleCents,
    net_text: money(applied.netSaleCents),
    tax_cents: applied.taxCents,
    total_cents: total,
    total_text: money(total),
    ...(booking ? { booking } : {}),
  };
}

/**
 * Retry only the coupon work of a closed pickup. Read the order and its own payment together so that an old
 * cancellation cannot undo a replacement checkout. The release RPC checks the holding intent under the coupon lock.
 * This never calls the card provider or changes the order. A pending decision stays with order recovery.
 */
async function recoverOrderCoupon({ orderId, paymentId, redemptionId }) {
  if (![orderId, paymentId, redemptionId].every((id) => typeof id === 'string' && UUID.test(id))) return false;
  const { data: order, error } = await supabaseAdmin.from('BusinessOrder')
    .select(`business_user_id, customer_user_id, payment:payment_id(
      id, payer_id, payee_id, sold_type, sold_id, payment_status, stripe_payment_intent_id, metadata, dispute_id
    )`)
    .eq('id', orderId).eq('payment_id', paymentId).eq('coupon_redemption_id', redemptionId)
    .eq('payment_mode', 'prepaid').in('status', ['declined', 'cancelled', 'expired']).maybeSingle();
  if (error) throw fail(503, 'COUPON_UNAVAILABLE', "We couldn't check this coupon. Please try again.");
  const payment = order?.payment;
  const meta = payment?.metadata;
  if (!payment?.stripe_payment_intent_id || payment.dispute_id || !payment.payer_id || payment.payer_id !== order.customer_user_id
      || payment.payee_id !== order.business_user_id || payment.sold_type !== 'catalog_order' || payment.sold_id !== orderId
      || payment.id !== paymentId || meta?.type !== 'catalog_order' || meta.order_id !== orderId
      || meta.business_user_id !== order.business_user_id || meta.offer_redemption_id !== redemptionId) return false;
  if (payment.payment_status === 'refunded_full') return giveBackFor(payment);
  if (payment.payment_status !== 'canceled') return false;
  const result = await releaseResult({ redemptionId, paymentIntentId: payment.stripe_payment_intent_id });
  return result?.success === true && result.changed === true;
}

/**
 * The resident calls off the checkout that holds their coupon (they backed out, or took the coupon off): that
 * checkout's unfinished payment is let go at Stripe and the coupon is theirs to use again. A payment already being
 * taken is not undone here. Answers { released, redemption }.
 */
async function releaseForResident({ deliveryId, user, expectedReservationVersion }) {
  const loaded = await deliveries.readableDelivery(deliveryId, user.id, { allowExpired: true });
  let redemption = await redemptionForDelivery(loaded, user.id);
  if (!redemption) throw COUPON_GONE();
  const changed = () => fail(409, 'COUPON_HOLD_CHANGED', 'This checkout changed. Check your coupon again.');
  // Compare before touching any booking or payment. Older checkout cleanup calls
  // have no version. A stale tap must never be retried against the next checkout.
  if (expectedReservationVersion !== undefined && expectedReservationVersion !== deliveries.reservationVersion(redemption)) {
    throw changed();
  }
  if (!held(redemption)) return { released: false, redemption: deliveries.redemptionView(redemption, user) };
  const intentId = redemption.reserved_payment_intent_id;
  const { data: payment, error } = intentId
    ? await supabaseAdmin.from('Payment')
      .select('id, payer_id, payee_id, payment_type, payment_status, dispute_id, metadata, gig_id, booking_id, sold_type, sold_id')
      .eq('stripe_payment_intent_id', intentId).maybeSingle()
    : { data: null, error: null };
  if (error) throw fail(503, 'COUPON_UNAVAILABLE', "We couldn't check this coupon. Please try again.");
  // An incomplete write is not proof that the checkout was abandoned or that this resident paid.
  if (!payment) throw changed();
  // Someone else in the household is paying with it: only they call their checkout off.
  if (payment.payer_id !== user.id) {
    throw fail(409, 'COUPON_IN_USE', 'Someone in your household is using this coupon in a checkout right now.', { reserved_until: redemption.reserved_until });
  }
  const meta = payment.metadata;
  if (meta?.type === 'catalog_order' || payment.sold_type === 'catalog_order') {
    // An order already sent to the shop must be cancelled from that order, not by removing a coupon in Mail.
    await recoverOrderCoupon({ orderId: payment.metadata?.order_id, paymentId: payment.id, redemptionId: redemption.id });
  } else if (payment.booking_id || payment.payment_type === 'booking_payment' || meta?.kind === 'booking') {
    // A delayed cleanup from an older picker names only the delivery. It
    // cannot tell this booking from a later one using the same coupon.
    if (!expectedReservationVersion) throw changed();
    // A partially linked booking must never fall through to invoice cancellation.
    // Pass the original hold through to the locked decision, not just the booking ID.
    const bookingId = payment.booking_id;
    const reservedUntil = redemption.reserved_until;
    if (typeof reservedUntil !== 'string' || !Number.isFinite(Date.parse(reservedUntil))
        || !bookingId || bookingId !== redemption.booking_id || payment.payment_type !== 'booking_payment' || payment.gig_id
        || payment.sold_type !== 'booking' || payment.sold_id !== bookingId || meta?.kind !== 'booking'
        || meta.booking_id !== bookingId || meta.offer_redemption_id !== redemption.id
        || !redemption.merchant_id || meta.business_user_id !== redemption.merchant_id || payment.payee_id !== redemption.merchant_id) {
      throw changed();
    }
    await require('../scheduling/bookingService').letGoCouponCheckout(bookingId, {
      paymentId: payment.id, paymentIntentId: intentId, redemptionId: redemption.id, payerId: user.id, reservedUntil,
    });
  } else {
    // An invoice for the rest of a booking can use booking pricing. Its sale ID
    // is still the invoice, and its payment must never cancel the appointment.
    if (!redemption.business_invoice_id || meta?.type !== 'invoice_payment' || payment.gig_id
        || payment.payment_type !== 'gig_payment' || !['invoice', 'pay_link', 'booking'].includes(payment.sold_type)
        || meta.invoice_id !== redemption.business_invoice_id || meta.invoice_id !== payment.sold_id
        || !redemption.merchant_id || meta.business_user_id !== redemption.merchant_id
        || meta.offer_redemption_id !== redemption.id) throw changed();
    const invoices = require('../businessMoney/invoicePayments');
    const invoice = await invoices.readInvoice(meta.invoice_id);
    if (!invoice || invoice.business_user_id !== redemption.merchant_id
        || invoice.payment_id !== payment.id || invoice.stripe_payment_intent_id !== intentId
        || invoice.recipient_left_at || (invoice.recipient_user_id && invoice.recipient_user_id !== user.id)
        || (invoice.checkout_payer_id && invoice.checkout_payer_id !== user.id)) throw changed();
    // A named invoice issued before business payouts may still use the primary
    // owner's wallet. Resolve that exception from the invoice, never the client. This
    // payment was begun already, maybe before the business's account was disconnected.
    if (payment.payee_id !== redemption.merchant_id
        && (invoice.way_in || invoice.pay_link_token || invoice.recipient_user_id !== user.id
          || !payment.payee_id || await invoices.payeeFor(invoice, { begun: true }) !== payment.payee_id)) throw changed();
    if (!payment.dispute_id && ['authorize_pending', 'authorization_failed', 'authorized'].includes(payment.payment_status)) {
      await invoices.undoPayment(payment.id, 'coupon_released');
    }
  }
  redemption = await readRedemption(redemption.id);
  if (!redemption || redemption.status === 'redeemed'
      || (redemption.status === 'reserved' && redemption.reserved_payment_intent_id !== intentId)) throw changed();
  if (held(redemption)) throw fail(409, 'PAYMENT_IN_PROGRESS', 'This payment is still being processed. Check back in a moment.');
  return { released: true, redemption: deliveries.redemptionView(redemption, user) };
}

/**
 * What follows a burn, each step safe to repeat: the campaign's numbers are due a recount, and a customer the coupon
 * brought is recorded as one Pantopus brought (their first dealing only: record_business_contact never rewrites it).
 * Answers false when the customer record wasn't written, so the caller's sweep tries again.
 */
async function afterBurn({ redemption, loaded = null, where, payerId = null, at = null }) {
  const found = loaded || (redemption.delivery_id ? await deliveries.loadDelivery(redemption.delivery_id).catch(() => null) : null);
  if (found?.campaign?.id) await require('./readSessions').markDirty(found.campaign.id);
  if (redemption.redemption_type !== (where === 'in_store' ? 'in_store_qr' : 'in_app_order')) {
    await supabaseAdmin.from('OfferRedemption').update({ redemption_type: where === 'in_store' ? 'in_store_qr' : 'in_app_order' })
      .eq('id', redemption.id).eq('status', 'redeemed');
  }
  // In store the customer is whoever clipped it; online, whoever paid.
  const customerId = payerId || redemption.user_id;
  if (!customerId || !redemption.merchant_id) return true;
  // One the record isn't kept for (a block either way) is done too: only a write that failed is tried again.
  return require('../businessCustomers').recordBusinessContact({
    businessUserId: redemption.merchant_id, userId: customerId, feature: 'mail_coupon', wayIn: 'mail_coupon', basis: 'pantopus',
    at: at || redemption.redeemed_at || null, orThrow: true,
  }).then(() => true, () => false);
}

/**
 * A payment made with a mail coupon was refunded in full: the coupon is its household's to use again, unless it has
 * ended meanwhile. One conditional write, so only the coupon this very payment used up comes back, once: a repeat, or a
 * coupon already spent on another purchase since, finds nothing to change. The campaign's numbers are due a recount
 * (this sale came back), and whoever paid is told once, in the app. A coupon a payment never used up (it was refunded
 * before that) only loses that payment's hold. Never throws. Answers whether this call gave it back.
 * @param {object} payment  the refunded "Payment" row
 */
async function giveBackFor(payment) {
  const redemptionId = payment?.metadata?.offer_redemption_id;
  // Money the bank took back in a dispute is no refund of the business's: the coupon stays used.
  if (!redemptionId || payment.payment_status !== 'refunded_full' || payment.dispute_id) return false;
  try {
    let row = await readRedemption(redemptionId);
    if (!row) return false;
    if (row.status === 'reserved') {
      const result = await releaseResult({ redemptionId, paymentIntentId: payment.stripe_payment_intent_id });
      if (!result?.success) return false;
      if (result.changed) return true;
      // Capture can redeem the coupon while release waits for the row lock.
      // Finish this payment's refund on this pass, even if no retry follows.
      row = result.redemption;
      if (row?.id !== redemptionId) return false;
    }
    if (row.status !== 'redeemed' || row.payment_id !== payment.id) return false;
    if (await onlyADepositBack(payment)) return false;
    const loaded = row.delivery_id ? await deliveries.loadDelivery(row.delivery_id) : null;
    if (!loaded || deliveries.isExpired(loaded.delivery)) return false;
    const { data: offer, error: offerError } = await supabaseAdmin.from('EarnOffer').select('expires_at').eq('id', row.offer_id).maybeSingle();
    if (offerError) throw new Error(offerError.message);
    if (offer?.expires_at && Date.parse(offer.expires_at) <= Date.now()) return false;

    const { data: back, error } = await supabaseAdmin.from('OfferRedemption').update({
      status: 'clipped', redemption_type: 'save', redeemed_at: null, payment_id: null, order_total: null, order_total_cents: null,
      discount_applied: null, discount_applied_cents: null, business_invoice_id: null, booking_id: null, listing_order_id: null,
      reserved_until: null, reserved_payment_intent_id: null,
    }).eq('id', row.id).eq('status', 'redeemed').eq('payment_id', payment.id).select('id');
    if (error) throw new Error(error.message);
    if (!back?.length) return false;

    // The delivery says it was used: it doesn't any more. Only while nothing else (a dismissal) has moved it on.
    const { error: deliveryError } = await supabaseAdmin.from('CampaignDelivery').update({ redeemed_at: null, status: 'clipped' })
      .eq('id', loaded.delivery.id).eq('status', 'redeemed');
    if (deliveryError) logger.warn('coupons.delivery_not_reopened', { redemptionId, error: deliveryError.message });
    await require('./readSessions').markDirty(loaded.campaign.id);
    await tellGivenBack(payment, row, loaded);
    logger.info('coupons.given_back', { redemptionId, paymentId: payment.id });
    return true;
  } catch (err) {
    logger.error('coupons.not_given_back', { redemptionId, paymentId: payment.id, error: err.message });
    return false;
  }
}

/**
 * What a payment brought in has changed (a refund, whole or in part): the campaign whose coupon it was made with is
 * counted again. A booking's bill for the rest of its price carries no coupon of its own: its booking says which.
 */
async function saleChanged(payment) {
  let redemptionId = payment?.metadata?.offer_redemption_id || null;
  if (!redemptionId && payment?.metadata?.invoice_id) {
    const { data: booking } = await supabaseAdmin.from('Booking').select('id').eq('balance_invoice_id', payment.metadata.invoice_id).maybeSingle();
    if (!booking) return;
    const { data: used } = await supabaseAdmin.from('OfferRedemption').select('id').eq('booking_id', booking.id).limit(1);
    redemptionId = used?.[0]?.id || null;
  }
  if (!redemptionId) return;
  const row = await readRedemption(redemptionId);
  if (row?.campaign_id) await require('./readSessions').markDirty(row.campaign_id);
}

/**
 * True when what came back is only the deposit of a booking that is still on: its customer still has the coupon's price
 * (the rest is billed at it), so the coupon is still in use. Throws when the booking can't be read.
 */
async function onlyADepositBack(payment) {
  const bookingId = payment.booking_id || payment.metadata?.booking_id;
  if (!bookingId) return false;
  const { data: booking, error } = await supabaseAdmin.from('Booking').select('status, policy_snapshot').eq('id', bookingId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!booking || !['pending', 'confirmed', 'completed'].includes(booking.status)) return false;
  return Number(booking.policy_snapshot?.total_cents ?? booking.policy_snapshot?.price_cents ?? 0) > payment.amount_total;
}

/** "Your 20% off coupon is yours to use again": once for each refunded payment, in the app only (the refund has its own push). */
async function tellGivenBack(payment, redemption, loaded) {
  const label = deliveries.creativeOf(loaded).discount_label;
  const business = deliveries.businessCard(loaded);
  await require('../notificationService').createNotification({
    userId: payment.payer_id || redemption.user_id,
    type: 'mail_coupon_returned',
    title: `Your ${label ? `${label} ` : ''}coupon is yours to use again`,
    body: `${business.name} refunded the purchase it was used on. It's good through ${dayOf(loaded.delivery.expires_at, loaded, { month: 'short', day: 'numeric' })}.`,
    icon: '🎟',
    link: loaded.delivery.vault_mail_id ? `/app/mailbox/${loaded.delivery.vault_mail_id}`
      : business.username ? `/b/${business.username}` : '/app/mailbox',
    metadata: { delivery_id: loaded.delivery.id, business_user_id: loaded.campaign.business_user_id, payment_id: payment.id },
    context: 'personal',
    idempotencyKey: `mail-coupon-returned:${payment.id}`,
    sendPush: false,
  }).catch((err) => logger.warn('coupons.given_back_notice_skipped', { redemptionId: redemption.id, error: err.message }));
}

module.exports = {
  HOLD_MINUTES, readRedemption, redemptionForDelivery, withOrderHold, held, clip, fileCoupon, qrFor, verifyForStaff, redeemForStaff,
  reserve, release, releaseForResident, recoverOrderCoupon, burn, burnCaptured, previewForResident, couponForSale, afterBurn, giveBackFor, onlyADepositBack, saleChanged, uuidFrom,
  dayOf, previewSale, COUPON_GONE, counterRefusal,
};
