'use strict';

/**
 * The card side of a prepaid storefront order (Wave D, invariant D-INV-2): the card is authorized when the order is
 * sent and charged only when the business accepts it.
 *
 *  - One PaymentIntent an order (manual capture; Stripe key `order-pay:<order id>`), one "Payment" row (payment_type
 *    'gig_payment' with no task, metadata.type 'catalog_order', sold_type 'catalog_order'), priced by
 *    stripeService.priceSale like every other business sale, so the statement, refunds, payouts and disputes are the
 *    money engine's own.
 *  - Only Stripe says a card is authorized or charged. Every step reads the PaymentIntent before it believes anything.
 *  - Accepting captures it (Stripe key `order-capture:<order id>`, so any number of tries is one charge).
 *  - An order that ended without being accepted has its hold let go; if the money was taken anyway (a capture that
 *    crossed a decline, an expiry or a cancel), all of it goes back at once (settleClosed). Safe to run any number of times.
 *  - A mail coupon (Wave E) is held for the order's PaymentIntent from checkout to accept, used up when the card is
 *    charged, and let go with the hold.
 *  - An order for a later pickup time (Phase C1, invariant PC-INV-1) is charged at accept like any other, days before
 *    it is picked up. Its money is paid out no sooner than 48 hours after its pickup window ends ("Payment".payout_after,
 *    set when the payment is made and again when it is charged; the payout job reads it, and releasable() below holds
 *    it by the order's own times as well), so the business can cancel and refund it in full until then.
 *  - A gift card (Phase C1, orderTender.js) pays its part before the card is asked: the card is charged what is
 *    left, and Pantopus's percent is taken on the part of the sale the card pays. An order with nothing left to
 *    pay has no PaymentIntent and no Payment row, and never comes here except to be settled when it ends.
 * An order paid at pickup never comes here: it has no Payment row and Pantopus never touches its money (W4).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { PAYMENT_STATES, isHoldGoingBack } = require('../../stripe/paymentStateMachine');
const shared = require('../businessMoney/shared');
const invoicePayments = require('../businessMoney/invoicePayments');
const guestCheckout = require('../guestCheckout');

const stripeService = () => require('../../stripe/stripeService');
const coupons = () => require('../coupons/offerRedemptions');
const orders = () => require('./orders');
const slots = () => require('./pickupSlots');
const msOf = (at) => slots().msOf(at);
const delivery = () => require('./deliverySteps');
const tender = () => require('./orderTender');

const PRE_CAPTURE = new Set([PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED, PAYMENT_STATES.AUTHORIZED]);
const TAKEN = new Set([...invoicePayments.PAID_STATES, PAYMENT_STATES.REFUNDED_FULL, PAYMENT_STATES.DISPUTED]);
const KEPT = new Set([PAYMENT_STATES.CAPTURED_HOLD, PAYMENT_STATES.TRANSFER_SCHEDULED, PAYMENT_STATES.TRANSFER_PENDING, PAYMENT_STATES.TRANSFERRED]);
const RELEASED_ORDER = ['declined', 'cancelled', 'expired'];
const CHECKOUT_COUPON_MINUTES = 30;
const AUTO_REFUND_ATTEMPTS = 3;

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });

const isOrderPayment = (payment) => payment?.payment_type === 'gig_payment' && !payment.gig_id
  && payment.metadata?.type === 'catalog_order' && Boolean(payment.metadata.order_id);

async function readPayment(paymentId) {
  if (!paymentId) return null;
  const { data, error } = await supabaseAdmin.from('Payment').select('*').eq('id', paymentId).maybeSingle();
  if (error) throw fail(503, 'UNAVAILABLE', "We couldn't check this payment. Please try again in a moment.");
  return data;
}

const couponOf = (payment) => payment?.metadata?.offer_redemption_id || null;
/** What was found of the order's counts when it was placed (stockCheck.js), or null: no payment, one from before that, or not to be read now. */
const stockCheckOf = async (order) => (order.payment_id ? (await readPayment(order.payment_id).catch(() => null))?.metadata?.stock_check || null : null);

/** The `payment` object of the create answer (wire contract 5.2). A guest has no saved cards, so no customer or key. */
async function sheet(payment, clientSecret) {
  let ephemeral = null;
  const customerId = payment.is_guest ? null : payment.stripe_customer_id || null;
  if (customerId) {
    try { ephemeral = (await stripeService().createEphemeralKey(customerId))?.secret || null; } catch (_) { /* the sheet works without saved cards */ }
  }
  return {
    payment_intent_client_secret: clientSecret,
    ephemeral_key_secret: ephemeral,
    stripe_customer_id: customerId,
    publishable_key: process.env.STRIPE_PUBLISHABLE_KEY || null,
  };
}

/**
 * What the payment keeps of the order's tax where Pantopus collects it, as the order's stored terms say: the goods and what it cost to bring or
 * send them, each with its tax, so that a part given back takes its own tax along (shared.heldOrderTax). Null where the shop collects it, where
 * there is no decision, and where the card pays no tax.
 */
function heldTaxOf(order, share) {
  const terms = order.tax_terms;
  if (terms?.tax_collected_by !== 'pantopus' || !(share.taxCents > 0)) return null;
  return { taxed_goods_cents: order.subtotal_cents - (order.discount_cents || 0), goods_tax_cents: terms.goods_tax_cents,
    taxed_fulfillment_cents: (order.fulfillment_fee_cents || 0) + (order.item_charges_cents || 0),
    fulfillment_tax_cents: terms.fulfillment_fee_tax_cents + terms.item_charges_tax_cents };
}

/**
 * Makes the order's PaymentIntent and Payment row. `order` is the row just placed (pending_payment); `priced` is
 * pricing.price's answer; `basis` who brought the customer. Answers { payment, clientSecret }.
 */
async function start({ order, businessName, viewer, priced, basis, stockCheck = null }) {
  const guest = viewer.guest || null;
  if (guest) await guestCheckout.checkLimits({ email: guest.email, businessId: order.business_user_id });
  const coupon = priced.coupon?.applied ? priced.coupon : null;
  // What the card pays, and how it divides: all of it without a gift card; with one, the gift card paid the sale
  // first, then what bringing or sending it costs, the tax and the tip (orderTender.cardShare).
  const share = tender().cardShare(order);
  // What the card pays for bringing or sending it: the shop's own money, and nothing Pantopus takes a percentage of.
  const sent = share.feeCents + share.chargesCents;
  const taxHeld = heldTaxOf(order, share);
  const made = await stripeService().createPaymentIntentForGig({
    payerId: viewer.id,
    guest: guestCheckout.paymentGuest(viewer),
    // A business is paid only into its own payout account (W4): the order's route has checked it is ready.
    payeeId: order.business_user_id,
    gigId: null,
    feeRateSubjectId: order.business_user_id,
    amount: tender().dueOf(order),
    metadata: {
      type: 'catalog_order', order_id: order.id, business_user_id: order.business_user_id, order_number: order.order_number, way_in: priced.wayIn,
      ...(coupon ? { offer_redemption_id: coupon.redemption.id, coupon_discount_cents: coupon.discountCents, coupon_campaign_id: coupon.campaignId } : {}),
      ...(sent > 0 ? { fulfillment_mode: order.fulfillment_mode, ...(share.chargesCents > 0 ? { item_charges_cents: share.chargesCents } : {}) } : {}),
    },
    ...(stockCheck ? { rowMetadata: { stock_check: stockCheck } } : {}),
    description: `${businessName} order ${order.order_number} via Pantopus`.slice(0, 200),
    statementDescriptorSuffix: invoicePayments.statementSuffix(businessName),
    idempotencyKey: `order-pay:${order.id}`,
    sale: { soldType: 'catalog_order', soldId: order.id, basis: basis || 'own', tipCents: share.tipCents, taxCents: share.taxCents, ...(sent > 0 ? { fulfillmentCents: sent } : {}),
      ...(taxHeld ? { taxHeld } : {}),
      // An order for a later pickup time: not paid out before 48 hours after its window (null for an order for now).
      // One that is brought or sent waits until it was delivered.
      payoutAfter: payoutTime(order) },
  });
  if (!made?.success) throw fail(500, 'PAYMENT_FAILED', 'The payment could not be started.');
  const payment = made.payment || await readPayment(made.paymentId);
  // A share with the tax in it would pay the shop what isn't its own.
  if (taxHeld && payment?.metadata?.tax_collected_by !== 'pantopus') {
    await stripeService().cancelAuthorization(made.paymentId).catch(() => null);
    throw fail(500, 'PAYMENT_FAILED', 'The payment could not be started.');
  }
  // Priced as if it were goods, Pantopus would take its percentage of it: such a payment is never asked for.
  if (sent > 0 && Number(payment?.metadata?.fulfillment_cents) !== sent) {
    await stripeService().cancelAuthorization(made.paymentId).catch(() => null);
    throw fail(500, 'PAYMENT_FAILED', 'The payment could not be started.');
  }
  return { payment, clientSecret: made.clientSecret };
}

/** The payment sheet again for an order still waiting for its card (a replayed create): { payment, clientSecret } or null. */
async function resume(order) {
  const payment = await readPayment(order.payment_id);
  if (!payment?.stripe_payment_intent_id) return null;
  const intent = await stripeService().retrievePaymentIntent(payment.stripe_payment_intent_id).catch(() => null);
  if (!intent?.client_secret || !['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(intent.status)) return null;
  return { payment, clientSecret: intent.client_secret };
}

/**
 * Holds the order's coupon for its PaymentIntent. Answers { ok } or { ok: false, reason } (the addendum's coupon
 * reasons). An order without a coupon is ok.
 */
async function holdCoupon(payment, minutes = CHECKOUT_COUPON_MINUTES) {
  if (!couponOf(payment)) return { ok: true };
  const kept = await coupons().reserve({ redemptionId: couponOf(payment), paymentIntentId: payment.stripe_payment_intent_id, holdMinutes: minutes });
  if (kept.ok) return { ok: true };
  if (kept.error === 'redeemed') {
    // Used up by this very payment (two taps on Accept at once, or a repeat): it is this order's, and nobody else has it.
    const row = await coupons().readRedemption(couponOf(payment)).catch(() => undefined);
    if (row === undefined) return { ok: false, reason: 'unavailable' };
    if (row?.payment_id === payment.id) return { ok: true };
  }
  // An earlier try found that the offer had ended, and wrote it on the coupon.
  if (kept.error === 'not_valid' && (await coupons().readRedemption(couponOf(payment)).catch(() => null))?.status === 'expired') return { ok: false, reason: 'expired' };
  return { ok: false, reason: { redeemed: 'already_redeemed', in_use: 'in_use', expired: 'expired', unavailable: 'unavailable' }[kept.error] || 'not_applicable' };
}

async function releaseCoupon(payment) {
  if (!couponOf(payment)) return;
  await coupons().release({ redemptionId: couponOf(payment), paymentIntentId: payment.stripe_payment_intent_id })
    .catch((err) => logger.warn('orderPayments.coupon_not_released', { paymentId: payment.id, error: err.message }));
}

/**
 * Whether the order's card is authorized, by Stripe's own reading: the payment's status now ('authorized',
 * 'authorize_pending', 'canceled', or a captured state). Throws when Stripe or the database can't be read.
 */
async function authorization(order) {
  if (!order.payment_id) return null;
  const read = () => stripeService().syncPaymentAuthorizationStatus(order.payment_id);
  // A phone can send one tap twice: what the other one noted a moment ago is read again, and is no failure.
  const synced = await read().catch(() => read());
  return synced?.payment_status || null;
}

/**
 * Charges the order's card (accept). `stillPlaced` is asked once the hold is there and before the money moves; when it
 * answers false nothing is taken. Answers the payment's status after: a captured state, 'canceled' (the hold is
 * gone), or where it stands when the charge didn't go through.
 */
async function capture(order, { stillPlaced }) {
  const gate = async () => {
    if ((await stillPlaced()) === false) return false;
    // The coupon must still be this order's when the discounted total is charged.
    const payment = await readPayment(order.payment_id);
    const kept = await holdCoupon(payment, 10);
    if (!kept.ok && kept.reason !== 'unavailable') {
      throw Object.assign(fail(409, 'COUPON_INVALID', "This order's coupon was used on another purchase.", { details: { reason: kept.reason } }), { captureRefused: true });
    }
    if (!kept.ok) throw fail(503, 'UNAVAILABLE', "We couldn't check this order's coupon. Please try again.");
    return true;
  };
  return invoicePayments.captureAndSettle(order.payment_id, { beforeCapture: gate });
}

/** Whether this payment's card was charged, whatever went back since. */
const wasTaken = (payment) => TAKEN.has(payment?.payment_status) && !isHoldGoingBack(payment);
/** Whether the order's card is being charged at this moment, or was. `sinceSent`: a charge from before the shop had the order doesn't count. */
async function isCharging(order, { sinceSent = false } = {}) {
  const payment = await readPayment(order.payment_id);
  if (sinceSent && Date.parse(payment?.captured_at) < Date.parse(order.placed_at)) return false;
  return payment?.payment_status === PAYMENT_STATES.CAPTURE_PENDING || wasTaken(payment);
}
/** Charged, and none of it gone back or in dispute: the only money that makes a checkout an order. */
const isKept = (status) => KEPT.has(status);

/**
 * What follows the charge of an accepted order, each step safe to repeat: the card fee's share, the coupon used up,
 * the customer on the business's record. Never fails the order.
 */
async function afterCaptured(order) {
  const payment = await readPayment(order.payment_id).catch(() => null);
  if (!payment || !wasTaken(payment)) return;
  await holdPayout(order, payment);
  await stripeService().settleCardFeeShare(payment.id).catch((err) => logger.warn('orderPayments.card_fee_later', { paymentId: payment.id, error: err.message }));
  if (couponOf(payment)) {
    // The sale the coupon was used on: the order's own, whatever part of it a gift card paid.
    const netSale = order.subtotal_cents - (order.discount_cents || 0);
    await coupons().burnCaptured({ redemptionId: couponOf(payment), paymentId: payment.id, payerId: payment.payer_id,
      orderTotalCents: netSale, discountCents: Number(payment.metadata.coupon_discount_cents) || 0, at: payment.captured_at })
      .catch((err) => logger.warn('orderPayments.coupon_burn_later', { paymentId: payment.id, error: err.message }));
  }
  // A guest is no customer on record until they save the order to an account (guestCheckout.afterClaim).
  if (payment.payer_id) {
    await require('../businessCustomers').recordBusinessContact({
      businessUserId: order.business_user_id, userId: payment.payer_id, feature: 'catalog_order', wayIn: order.way_in || 'business_page',
      basis: payment.fee_basis || 'own', at: payment.captured_at,
    });
  }
}

// A moment more than the 48 hours: the database counts in microseconds, which a time here loses, and it is never paid out sooner.
const PAYOUT_AFTER_MS = 48 * 60 * 60 * 1000 + 1;
/**
 * The earliest an order's money may be paid out: an ISO time, null for an order for now, or "infinity" while an order that is brought or sent
 * hasn't been delivered: 48 hours after that. One that never arrives isn't paid out by itself.
 */
function payoutTime(order, capturedAt = null) {
  if (!delivery().isSent(order)) return slots().payoutAfter(order, capturedAt);
  if (order.status !== 'completed' || !order.completed_at) return 'infinity';
  return new Date(Math.max(msOf(order.completed_at), msOf(capturedAt) || 0) + PAYOUT_AFTER_MS).toISOString();
}

/**
 * It was delivered: its payout waits 48 hours from then, and for a request about its money that is still open: the customer was told until when the
 * shop can answer. Once that is over, no longer. Never throws; what fails here the sweeper does again.
 */
async function letPayoutRun(order) {
  if (!delivery().isSent(order) || order.status !== 'completed' || !order.payment_id) return false;
  try {
    const [payment, until] = await Promise.all([readPayment(order.payment_id), require('./orderHelp').waitingUntil(order)]);
    if (!payment?.payout_after || payment.transfer_completed_at) return false;
    const at = new Date(Math.max(msOf(payoutTime(order, payment.captured_at)), until || 0));
    if (msOf(payment.payout_after) === at.getTime()) return false;
    const { data, error } = await supabaseAdmin.from('Payment').update({ payout_after: at.toISOString() }).eq('id', payment.id).eq('payout_after', payment.payout_after)
      .is('transfer_completed_at', null).select('id');
    if (error) throw new Error(error.message);
    return data.length > 0;
  } catch (err) {
    logger.warn('orderPayments.payout_not_let_run', { orderId: order.id, error: err.message });
    return false;
  }
}

/** Delivered orders of the last two weeks whose payout waits longer than 48 hours after it. Answers how many were put right. */
async function sweepDeliveredPayouts({ now = Date.now(), size = 500 } = {}) {
  let done = 0;
  for (let after = null; ;) {
    let page = supabaseAdmin.from('BusinessOrder').select('*, payment:payment_id!inner(payout_after)').in('fulfillment_mode', ['local_delivery', 'shipping'])
      .not('fulfillment_terms', 'is', null).eq('status', 'completed').gte('completed_at', new Date(now - 14 * 24 * 60 * 60 * 1000).toISOString())
      .gt('payment.payout_after', new Date(now).toISOString()).order('id').limit(size);
    if (after) page = page.gt('id', after);
    const { data, error } = await page; // eslint-disable-line no-await-in-loop -- page by page
    if (error) throw new Error(error.message);
    for (const order of data) {
      const waits = msOf(order.payment.payout_after);
      // eslint-disable-next-line no-await-in-loop -- few
      if (!(waits <= msOf(order.completed_at) + PAYOUT_AFTER_MS + 60 * 1000) && await letPayoutRun(order)) done += 1;
    }
    if (data.length < size) return done;
    after = data[data.length - 1].id;
  }
}

/**
 * Keeps a scheduled order's payout waiting for its pickup: "Payment".payout_after = the later of 48 hours after the
 * charge and 48 hours after the pickup window (PC-INV-1). Only ever moves it later, and never on a payment already paid
 * out. Answers the time it waits for (ISO), or null for an order for now. Never throws.
 */
async function holdPayout(order, payment) {
  const due = payoutTime(order, payment.captured_at);
  if (!due) return null;
  try {
    const kept = msOf(payment.payout_after);
    // Already as late (a held "infinity" reads as no number, and is never brought forward either).
    if (payment.payout_after && (Number.isNaN(kept) || (due !== 'infinity' && kept >= msOf(due)))) return due;
    const { error } = await supabaseAdmin.from('Payment').update({ payout_after: due }).eq('id', payment.id).is('transfer_completed_at', null);
    if (error) throw new Error(error.message);
  } catch (err) {
    // releasable() holds it by the order's own times all the same.
    logger.warn('orderPayments.payout_hold_not_saved', { paymentId: payment.id, error: err.message });
  }
  return due;
}

function uuidFrom(key) {
  return invoicePayments.uuidFrom(key);
}

/**
 * The payment of an order that ended without being fulfilled (declined, expired, cancelled) must not stand:
 *   - not captured: its hold is let go at Stripe, and its coupon with it;
 *   - a capture under way: left for the next call (the webhook, or the sweeper), which finds it captured or let go;
 *   - captured: refunded in full, once (a fixed request id per attempt, up to three, then a person is told).
 * Answers 'released', 'refunded', 'pending' or 'none'. Never throws.
 */
const settleClosed = async (order) => (await settleEnded(order)).card;

/** The same, answering every part: { card: as settleClosed, giftBack: whether its gift card money is back, reward: orderTender.closedReward }. Never throws. */
async function settleEnded(order) {
  // Its reward, its gift card's hold (or the tender itself, once taken) and the stamp it earned go back first,
  // whether or not a card was ever asked for anything (Phase C1; never throws, and safe to repeat).
  const { giftBack, reward } = await tender().settleClosedParts(order);
  return { card: await settleCard(order), giftBack, reward };
}

async function settleCard(order) {
  try {
    if (!order.payment_id || !RELEASED_ORDER.includes(order.status)) return 'none';
    let payment = await readPayment(order.payment_id);
    if (!payment) return 'none';
    if (payment.payment_status === PAYMENT_STATES.CAPTURE_PENDING) {
      await stripeService().resumeStalledCapture(payment.id, { release: true }).catch((err) => {
        logger.warn('orderPayments.stalled_capture_unsettled', { orderId: order.id, error: err.message });
      });
      payment = await readPayment(payment.id);
    }
    if (payment.payment_status === PAYMENT_STATES.CANCELED) {
      await releaseCoupon(payment);
      return 'released';
    }
    if (PRE_CAPTURE.has(payment.payment_status)) {
      try {
        await stripeService().cancelAuthorization(payment.id);
        await releaseCoupon(payment);
        return 'released';
      } catch (err) {
        // Stripe may have captured it a moment ago (an accept that crossed this): read again before giving up.
        const status = (await stripeService().syncPaymentAuthorizationStatus(payment.id).catch(() => null))?.payment_status;
        const intent = await stripeService().retrievePaymentIntent(payment.stripe_payment_intent_id).catch(() => null);
        if (intent?.status !== 'succeeded') {
          logger.warn('orderPayments.hold_not_released', { orderId: order.id, paymentId: payment.id, status, error: err.message });
          return 'pending';
        }
        await stripeService().capturePayment(payment.id).catch(() => null);
        payment = await readPayment(payment.id);
      }
    }
    // A hold that is being let go already was never charged: there is nothing to refund, and the sweeper looks again.
    if (payment.payment_status === PAYMENT_STATES.CAPTURE_PENDING || isHoldGoingBack(payment)) return 'pending';
    if (payment.payment_status === PAYMENT_STATES.REFUNDED_FULL) return 'refunded';
    if (wasTaken(payment)) return await refundAll(order, payment);
    return 'none';
  } catch (err) {
    logger.error('orderPayments.closed_order_unsettled', { orderId: order.id, error: err.message });
    return 'pending';
  }
}

/** All of a captured payment back, for an order that was never fulfilled. */
async function refundAll(order, payment) {
  const ids = Array.from({ length: AUTO_REFUND_ATTEMPTS }, (_, n) => uuidFrom(`order-auto-refund:${payment.id}${n ? `:${n}` : ''}`));
  const { data: earlier, error } = await supabaseAdmin.from('PaymentRefundRequest').select('id, status').in('id', ids);
  if (error) return 'pending';
  const statusOf = new Map((earlier || []).map((r) => [r.id, r.status]));
  if (ids.some((id) => statusOf.get(id) === 'succeeded') && payment.payment_status === PAYMENT_STATES.REFUNDED_FULL) return 'refunded';
  const requestId = ids.find((id) => !['failed', 'canceled'].includes(statusOf.get(id)));
  const alert = async (detail) => {
    const { sendAlert, SEVERITY } = require('../alertingService');
    await sendAlert({
      severity: SEVERITY.CRITICAL, title: 'Storefront order payment not refunded',
      message: `Payment ${payment.id} was captured for order ${order.id}, which was ${order.status}, and could not be refunded (${detail}). Refund it by hand.`,
      metadata: { paymentId: payment.id, orderId: order.id, detail }, dedup_key: `order-auto-refund:${payment.id}`,
    }).catch(() => null);
  };
  if (!requestId) {
    await alert(`${AUTO_REFUND_ATTEMPTS} refund attempts failed`);
    return 'pending';
  }
  const result = await require('../paymentRefundService').create({
    paymentId: payment.id, amount: null, reason: 'other', description: `Order ${order.order_number} was not fulfilled`,
    // Reserved under the payment's row lock, and only while it has not been paid out (W3): money that already went
    // to the business is never returned from here; a person is told instead (below).
    actorId: null, actorMode: 'policy', requestId, businessPartial: true, beforePayout: true,
  }).catch((err) => ({ success: false, error: err, refundRequest: err.refundRequest }));
  if (result?.success) return 'refunded';
  let status = result?.refundRequest?.status;
  if (!status) {
    // Refused with no request in the answer: another caller (the accept that lost, the close that won, the webhook)
    // may hold this very refund. Only all of the money back counts as refunded: an earlier refund of a part is no
    // sign of it. And only this refund's own requests say it is going through.
    const now = await readPayment(payment.id).catch(() => null);
    if (now?.payment_status === PAYMENT_STATES.REFUNDED_FULL) return 'refunded';
    const { data: mine } = await supabaseAdmin.from('PaymentRefundRequest').select('id, status').in('id', ids)
      .in('status', ['pending', 'requires_action']).limit(1);
    if (mine?.[0]) status = mine[0].status;
  }
  // Still going through (here, or in another caller's hands) is no failure: the same request finishes it.
  (['pending', 'requires_action'].includes(status) ? logger.info : logger.error).call(logger, 'orderPayments.auto_refund_unfinished',
    { orderId: order.id, paymentId: payment.id, refundStatus: status, error: result?.error?.message });
  if (!['pending', 'requires_action'].includes(status) && requestId === ids[ids.length - 1]) await alert(`${AUTO_REFUND_ATTEMPTS} refund attempts failed`);
  else if (!status && result?.error?.statusCode >= 400 && result.error.statusCode < 500) await alert(result.error.message || 'the refund was refused');
  return 'pending';
}

// ── Stripe's webhooks (stripe/stripeWebhooks.js delegates here) ──

async function orderOf(payment) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('*').eq('id', payment.metadata.order_id).maybeSingle();
  if (error) throw fail(503, 'UNAVAILABLE', 'Order unread');
  return data;
}

/**
 * payment_intent.amount_capturable_updated: the card is authorized, so the order reaches the business, as the buyer's
 * confirm does (a buyer whose phone dropped off right after paying still has their order sent).
 */
async function onAuthorized(payment) {
  if (!isOrderPayment(payment)) return null;
  const order = await orderOf(payment);
  if (!order) return null;
  return orders().markAuthorized(order, { source: 'webhook' });
}

/**
 * payment_intent.succeeded: the card was charged. It is recorded here from Stripe's own reading (when the accept that
 * charged it stopped before saving), then an accepted order has its follow-ups finished, and an order that was
 * declined, expired or cancelled meanwhile gets all of it back at once.
 */
async function onCaptured(payment) {
  if (!isOrderPayment(payment)) return null;
  if (!wasTaken(payment)) {
    await stripeService().capturePayment(payment.id).catch(async (err) => {
      const now = await readPayment(payment.id);
      if (!wasTaken(now)) throw Object.assign(new Error(`Order capture not recorded: ${err.message}`), { statusCode: 503 });
    });
  }
  const order = await orderOf(payment);
  if (!order) return null;
  if (RELEASED_ORDER.includes(order.status)) {
    const outcome = await settleClosed(order);
    if (outcome === 'pending') throw Object.assign(new Error('Order refund still in progress'), { statusCode: 503 });
    return outcome;
  }
  if (order.status === 'placed' || order.status === 'pending_payment') {
    // Charged, and the accept that charged it never saved the order: it is accepted now, as that accept meant.
    try {
      await orders().finishAccept(order, { source: 'webhook' });
    } catch (err) {
      // Its gift card ended meanwhile: the order ended, and what was charged goes back with it.
      if (err.code !== 'GIFT_CARD_ENDED') throw err;
      return 'ended';
    }
  } else {
    await afterCaptured(order);
    // A second try at what followed the accept (the gift card's part, the stamp), each once whatever comes twice.
    await tender().afterAccepted(order);
  }
  return 'captured';
}

/**
 * payment_intent.canceled: the hold is gone (let go here, or lapsed at the bank). An order still waiting for its card
 * or for the business ends now: its stock and coupon go back.
 */
async function onCanceled(payment) {
  if (!isOrderPayment(payment)) return null;
  const order = await orderOf(payment);
  if (!order) return null;
  await releaseCoupon(payment);
  // Two presses at once can have a payment each: the one that isn't the order's is let go, and says nothing about the order.
  if (order.payment_id && order.payment_id !== payment.id) return null;
  if (['pending_payment', 'placed'].includes(order.status)) await orders().expire(order, { source: 'webhook' });
  return 'canceled';
}

/**
 * A refund of an order's payment was recorded (businessMoney/refunds.onRefundRecorded): all of it back on an order not
 * yet picked up cancels the order, which puts its stock back. Never throws.
 */
async function onRefundRecorded(payment) {
  try {
    if (!isOrderPayment(payment)) return;
    const order = await orderOf(payment);
    if (!order) return;
    if (payment.payment_status !== PAYMENT_STATES.REFUNDED_FULL) { await tender().afterSomeRefund(order); return; }
    // Cancelling it also puts back what a gift card paid of it (orders.cancelRefunded).
    if (['accepted', 'preparing', 'ready'].includes(order.status)) await orders().cancelRefunded(order);
    // All of the order's money is back once its gift card's part is too: the stamp it earned is taken back.
    const giftPaid = order.gift_card_id ? order.gift_card_applied_cents || 0 : 0;
    const giftBack = giftPaid > 0 ? (await tender().refundedOf([order])).get(order.id) || 0 : 0;
    // The shop chose, with this very refund, to give the punch-card reward back too. A refund nobody chose for (a dispute, the
    // bank, an app that doesn't ask) leaves it used. When that can't be read, the sweeper asks (orderTender.sweepRewardsBack), and until
    // then nothing is written that could push the reward's entry out.
    const chosen = tender().rewardMayComeBack(order) && await require('../businessMoney/refunds').rewardChosen(payment, order).catch(() => null);
    if (chosen) await tender().afterRefundWithReward(order);
    else if (giftBack < giftPaid) await tender().afterSomeRefund(order);
    else if (chosen === null) await tender().takeKnownStamp(order, { orCome: false, payment });
    else await tender().afterFullRefund(order, payment);
  } catch (err) {
    logger.warn('orderPayments.refunded_order_not_closed', { paymentId: payment?.id, error: err.message });
  }
}

/**
 * True for the payout job: an order's payment is paid out only for an order the business accepted and did not cancel,
 * and, for an order placed for a later pickup time, only once 48 hours have passed since its pickup window ended
 * (PC-INV-1): by the payment's own payout_after and by the order's times, whichever is later, so neither a payment
 * that lost its payout_after nor an order whose row says otherwise is paid out early.
 */
async function releasable(payment, nowMs = Date.now()) {
  const order = await orderOf(payment).catch(() => undefined);
  if (order === undefined) return false;
  if (!order || order.payment_id !== payment.id) {
    logger.error('orderPayments.payment_without_order', { paymentId: payment.id });
    return false;
  }
  if (['accepted', 'preparing', 'ready', 'completed'].includes(order.status)) {
    if (payment.payout_after && !(msOf(payment.payout_after) <= nowMs)) return false;
    const due = payoutTime(order, payment.captured_at);
    if (due && (due === 'infinity' || nowMs < msOf(due))) {
      // The order waits though its payment row no longer says so: the row is put right, and nothing is paid out.
      logger.warn('orderPayments.payout_hold_restored', { paymentId: payment.id, orderId: order.id });
      await holdPayout(order, payment);
      return false;
    }
    return true;
  }
  // Captured for an order that ended: it goes back to the buyer, never to the business.
  if (RELEASED_ORDER.includes(order.status)) await settleClosed(order);
  return false;
}

/** What the notice of a refund that was to give a reward back adds: that it is back, or nothing. Never throws. */
async function rewardBackWords(payment) {
  const order = await orderOf(payment).catch(() => null);
  return require('../businessMoney/refunds').isPaymentOfOrder(payment, order) ? tender().rewardBackWords(order) : '';
}

module.exports = {
  rewardBackWords,
  isOrderPayment, readPayment, couponOf, sheet, start, resume, holdCoupon, releaseCoupon, authorization, capture, TAKEN, wasTaken, isCharging, isKept,
  afterCaptured, settleClosed, settleEnded, onAuthorized, onCaptured, onCanceled, onRefundRecorded, releasable, holdPayout, payoutTime, letPayoutRun,
  sweepDeliveredPayouts, PRE_CAPTURE, money: shared.money, stockCheckOf,
};
