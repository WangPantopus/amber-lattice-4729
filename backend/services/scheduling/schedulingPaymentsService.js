// ============================================================
// Calendarly — booking payments orchestration over the existing Stripe Connect stack.
// No new payment tables: we reuse stripeService verbs and tag the Payment row as a booking
// (payment_type='booking_payment', booking_id). Manual-capture hold at create, capture on
// confirm, smart refund on cancel using the policy snapshot frozen on the booking.
//
// NOTE (Phase-2 follow-up): stripeWebhooks.js notification copy/links are still gig-shaped;
// booking payers' webhook-driven notifications fall back to generic copy. Booking lifecycle
// notifications themselves are sent by bookingService, so the booking UX is unaffected in v1.
// ============================================================

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isUuid } = require('../../utils/pagingValues');
const stripeService = require('../../stripe/stripeService');
const { isHoldGoingBack } = require('../../stripe/paymentStateMachine');
const refunds = require('../paymentRefundService');
const { schedulingOn } = require('./schedulingShared');

/** Does this event type require payment at booking time? (A business's service may be paid for after the visit.) */
function isPriced(eventType) {
  return !!(eventType && eventType.price_cents && eventType.price_cents > 0 && eventType.pay_when !== 'visit');
}

// The least a card can be charged (invoicePayments.MIN_CARD_CENTS): a deposit, and what it leaves, are each at least this.
const MIN_CARD_CENTS = 50;

/**
 * What is charged when it is booked: a business's deposit when it takes one, otherwise the whole price. The rest of a
 * deposit's price is billed after the visit (bookingMoney.js). A person's event type always charges its price.
 */
function chargeNowCents(eventType) {
  if (!isPriced(eventType)) return 0;
  const deposit = eventType.owner_type === 'business' ? eventType.deposit_cents || 0 : 0;
  return deposit >= MIN_CARD_CENTS && eventType.price_cents - deposit >= MIN_CARD_CENTS ? deposit : eventType.price_cents;
}

/** What is said about paying for it, to the customer or (`forBusiness`) the business; null when nothing is to pay. */
function payText(eventType, { forBusiness = false } = {}) {
  const { money } = require('../businessMoney/shared');
  const now = chargeNowCents(eventType);
  if (!now) {
    if (eventType.pay_when !== 'visit') return null;
    return forBusiness ? 'They pay you after the visit' : 'Pay after the visit';
  }
  const later = eventType.price_cents - now;
  if (later > 0) return forBusiness ? `${money(now)} when they book, ${money(later)} after` : `${money(now)} deposit now, ${money(later)} after`;
  return `${money(now)} when ${forBusiness ? 'they' : 'you'} book`;
}

/** The user who gets paid for a booking (business/owner; falls back to the assigned host). */
function resolvePayeeId(booking) {
  return booking.owner_user_id || booking.host_user_id || null;
}

// A business's booking is paid out 48 hours after it ends (Wave A fee matrix), not 48 hours after its capture.
const BOOKING_PAYOUT_AFTER_MS = 48 * 60 * 60 * 1000;
function payoutAfter(booking) {
  const endMs = Date.parse(booking.end_at || booking.start_at);
  return Number.isFinite(endMs) ? new Date(endMs + BOOKING_PAYOUT_AFTER_MS).toISOString() : null;
}

/**
 * How the guest found the business: its own booking link, Pantopus (booked in the app), or a link Pantopus's MCP server
 * gave an outside AI assistant (`?source=mcp_agent`, kept on the booking when it was made).
 */
function bookingWayIn(booking) {
  if (booking.policy_snapshot?.way_in === 'mcp_agent') return 'mcp_agent';
  return booking.created_via === 'in_app' ? 'directory' : 'booking_link';
}

/** Whether Pantopus brought this guest, as it is for an order or a quote that came the same way (the fee's basis). */
const bookingDiscovered = (booking) => ['directory', 'mcp_agent'].includes(bookingWayIn(booking));

const uncertainCheckout = () => ({
  success: false, keep: true, status: 503, error: 'BOOKING_UNAVAILABLE',
  message: "We couldn't check this checkout. Check your booking before trying again.",
});

async function linkCheckout(booking, paymentId, intentId) {
  const { expected, attempt } = stripeService.bookingCheckoutTerms(booking);
  const readDecision = async () => {
    try {
      const { data, error } = await supabaseAdmin.rpc('link_booking_checkout', {
        p_booking_id: booking.id, p_payment_id: paymentId, p_intent_id: intentId,
        p_attempt: attempt, p_expected: expected,
      });
      if (!error) return data;
      logger.warn('[schedulingPaymentsService] checkout decision unread', { code: error.code });
    } catch (err) {
      logger.warn('[schedulingPaymentsService] checkout decision unavailable', { code: err.code });
    }
    return null;
  };

  // Retry the exact database decision after a missing reply. A committed link
  // can only answer for that same payment, never authorize a cancellation.
  const data = await readDecision() || await readDecision();
  if (!data || data.error) return uncertainCheckout();
  if (data.payment_id && data.payment_id === paymentId && !data.refused) {
    return { success: true, paymentId, reservedUntil: data.reserved_until };
  }
  if (!data.refused || data.payment_id) return uncertainCheckout();

  // A durable refusal excludes concurrent recovery. Only the provider check
  // for this exact refusal can authorize releasing the time. Older payment
  // workers and unknown outcomes must leave the original hold intact.
  if (typeof stripeService.cancelRefusedBooking !== 'function') return uncertainCheckout();
  try {
    const cancelled = await stripeService.cancelRefusedBooking(paymentId, {
      bookingId: booking.id, paymentIntentId: intentId, attempt, refused: data.refused,
    });
    if (cancelled?.success !== true) return uncertainCheckout();
  } catch {
    return uncertainCheckout();
  }
  const after = await readDecision();
  if (!after?.cancelled || after.refused !== data.refused || after.payment_id) return uncertainCheckout();
  const messages = {
    ALREADY_REDEEMED: 'This coupon has already been used.',
    COUPON_IN_USE: 'This coupon is being used in another checkout right now.',
    BOOKING_EXPIRED: 'This booking expired. Check the time again.',
  };
  return { success: false, cancelled: true, status: 409, error: data.refused, message: messages[data.refused] };
}

// Never create an intent on retry. Old workers did not record the terms needed
// for recovery, so a partial link from one of them stays intact for repair.
async function recoverCheckout(booking, payment) {
  if (typeof stripeService.bookingCheckoutTerms !== 'function' || !payment.stripe_payment_intent_id
      || payment.metadata?.booking_attempt !== stripeService.bookingCheckoutTerms(booking).attempt) {
    return uncertainCheckout();
  }
  return linkCheckout(booking, payment.id, payment.stripe_payment_intent_id);
}

/**
 * Create a manual-capture PaymentIntent for a priced booking and link it to the Payment row.
 * Paid by its signed-in invitee, or for a business's service by a guest without an account (`guest`, guestCheckout).
 * @returns {Promise<{ success, clientSecret?, paymentId?, error? }>}
 */
async function createPaymentForBooking({ booking, eventType, coupon = null, guest = null }) {
  if (!isPriced(eventType)) return { success: true, clientSecret: null, paymentId: null };
  // Never start an intent with an older payment service unable to verify this attempt.
  if (typeof stripeService.bookingCheckoutTerms !== 'function') return uncertainCheckout();
  // Wallets, payouts and refunds are in US dollars: a booking priced in another currency is never charged.
  if (String(eventType.currency || 'USD').toUpperCase() !== 'USD') {
    return { success: false, error: 'CURRENCY_UNSUPPORTED', message: "This booking can't be paid for right now: its price isn't in US dollars." };
  }

  const payerId = booking.invitee_user_id;
  const payeeId = resolvePayeeId(booking);
  if (!payerId && !(guest && booking.owner_type === 'business')) {
    return { success: false, error: 'PAYMENT_REQUIRES_SIGNIN', message: 'Paid bookings require a signed-in guest.' };
  }
  if (!payeeId) {
    return { success: false, error: 'NO_PAYEE', message: 'This booking has no payee configured.' };
  }

  // A business's booking (Wave A): never paid by its own team, paid only into the business's own payout account (W4),
  // priced as a 'booking' sale for who brought the guest, and paid out 48 hours after the booking ends.
  const businessMoney = require('../businessMoney/shared');
  const businessId = booking.owner_type === 'business' ? (booking.owner_user_id || booking.owner_id) : null;
  let sale = { soldType: 'booking', soldId: booking.id, basis: 'pantopus' };
  if (businessId) {
    if (await businessMoney.isBusinessInsider(businessId, payerId)) {
      return { success: false, error: businessMoney.OWN_BUSINESS.code, message: businessMoney.OWN_BUSINESS.error };
    }
    if (!(await businessMoney.payoutAccountReady(businessId))) {
      return { success: false, error: businessMoney.CANNOT_RECEIVE.code, message: businessMoney.CANNOT_RECEIVE.error };
    }
    const basis = await businessMoney.feeBasisFor({ businessUserId: businessId, customerUserId: payerId,
      discovered: bookingDiscovered(booking) });
    sale = { ...sale, basis, payoutAfter: payoutAfter(booking) };
  }

  const guestCheckout = require('../guestCheckout');
  if (!payerId) {
    try {
      await guestCheckout.checkLimits({ email: guest.email, businessId });
    } catch (err) {
      return { success: false, status: err.statusCode, error: err.code, message: err.message };
    }
  }

  const res = await stripeService.createPaymentIntentForGig({
    idempotencyKey: `booking:${booking.id}:${booking.created_at}`,
    payerId,
    guest: payerId ? null : guestCheckout.paymentGuest({ guest }),
    payeeId,
    gigId: null,
    amount: chargeNowCents(eventType),
    currency: eventType.currency || 'USD',
    homeId: null,
    feeRateSubjectId: businessId || payeeId,
    metadata: { kind: 'booking', booking_id: booking.id, event_type_id: booking.event_type_id,
      booking_attempt: stripeService.bookingCheckoutTerms(booking).attempt,
      ...(businessId ? { business_user_id: businessId, way_in: bookingWayIn(booking) } : {}),
      // Booked with a mail coupon (Wave E): `eventType` already carries the price less the coupon.
      ...(coupon ? { offer_redemption_id: coupon.redemption.id, coupon_discount_cents: coupon.discountCents, coupon_campaign_id: coupon.campaignId } : {}) },
    description: `Pantopus booking${chargeNowCents(eventType) < eventType.price_cents ? ' deposit' : ''} — ${eventType.name || 'Appointment'}`,
    sale,
    paymentType: 'booking_payment',
  });

  if (!res?.success || !res.paymentId || !res.paymentIntentId || !res.clientSecret) return uncertainCheckout();
  const linked = await linkCheckout(booking, res.paymentId, res.paymentIntentId);
  if (!linked.success) return linked;
  // Derive the version from the reservation returned under the checkout lock.
  // A later read could pick up another hold, even on the same payment.
  const couponVersion = coupon && require('../coupons/offerDeliveries').reservationVersion({
    id: coupon.redemption.id, status: 'reserved', reserved_payment_intent_id: res.paymentIntentId,
    reserved_until: linked.reservedUntil,
  });
  return {
    success: true, clientSecret: res.clientSecret, paymentId: res.paymentId,
    ...(couponVersion ? { coupon_reservation_version: couponVersion } : {}),
  };
}

const coupons = () => require('../coupons/offerRedemptions');
// A booking waits half an hour to be paid for (bookingMoney.CHECKOUT_HOLD_MS): its coupon is held as long.
const COUPON_HOLD_MINUTES = 30;

// Removing a coupon is narrower than an ordinary booking cancellation. Only
// the same unfinished instant checkout can be considered, even for its payer.
// This read precedes any processor lookup. The final write must recheck under lock.
async function pendingCouponCheckout(bookingId, expected) {
  const { paymentId, paymentIntentId, redemptionId, payerId } = expected || {};
  if (![bookingId, paymentId, redemptionId, payerId].every(isUuid)
    || typeof paymentIntentId !== 'string' || !paymentIntentId.trim()
    || typeof expected.reservedUntil !== 'string' || !expected.reservedUntil) return null;

  const { data: booking, error } = await supabaseAdmin.from('Booking')
    .select(`id, owner_id, owner_user_id, invitee_user_id, policy_snapshot, updated_at,
      payment:payment_id(id, payment_status, payer_id, payee_id, is_guest, metadata, stripe_payment_intent_id,
        stripe_customer_id, payment_succeeded_at, held_at,
        payment_type, booking_id, gig_id, sold_type, sold_id, captured_at, stripe_charge_id, refunded_amount,
        funded_from_wallet, dispute_id, dispute_status, stripe_transfer_id, transfer_completed_at)`)
    .eq('id', bookingId).eq('owner_type', 'business').eq('status', 'pending')
    .eq('payment_id', paymentId).is('cohost_of_booking_id', null).is('package_credit_id', null)
    .maybeSingle();
  if (error) throw error;
  const policy = booking?.policy_snapshot;
  const payment = booking?.payment;
  if (!payment || booking.invitee_user_id !== payerId || !booking.updated_at || booking.owner_id !== booking.owner_user_id
    || policy?.requires_approval !== false || policy.coupon?.redemption_id !== redemptionId
    || payment.id !== paymentId || payment.booking_id !== bookingId || payment.payment_type !== 'booking_payment'
    || payment.gig_id !== null || payment.sold_type !== 'booking' || payment.sold_id !== bookingId
    || payment.payer_id !== booking.invitee_user_id || payment.stripe_payment_intent_id !== paymentIntentId
    || payment.payee_id !== booking.owner_id || payment.is_guest !== false || !payment.stripe_customer_id
    || payment.held_at || payment.payment_succeeded_at
    || payment.metadata?.kind !== 'booking' || payment.metadata.booking_cancellation
    || !Number.isSafeInteger(policy.coupon.discount_cents) || policy.coupon.discount_cents <= 0
    || payment.metadata.coupon_discount_cents !== policy.coupon.discount_cents
    || payment.metadata.offer_redemption_id !== redemptionId || payment.metadata?.booking_id !== bookingId
    || payment.metadata?.business_user_id !== booking.owner_id || payment.captured_at || payment.stripe_charge_id
    || payment.funded_from_wallet !== false || payment.dispute_id || payment.dispute_status || payment.refunded_amount !== 0
    || payment.stripe_transfer_id || payment.transfer_completed_at
    || !['setup_pending', 'ready_to_authorize', 'authorize_pending', 'authorization_failed', 'canceled'].includes(payment.payment_status)) return null;

  const { data: hold, error: holdError } = await supabaseAdmin.from('OfferRedemption')
    .select('id, reserved_until').eq('id', redemptionId).eq('booking_id', bookingId)
    .eq('merchant_id', booking.owner_id).eq('status', 'reserved').eq('reserved_payment_intent_id', paymentIntentId)
    .is('redeemed_at', null).is('business_invoice_id', null).is('listing_order_id', null)
    .gt('reserved_until', 'now').maybeSingle();
  if (holdError) throw holdError;
  if (!hold || expected.reservedUntil !== hold.reserved_until) return null;
  return { paymentStatus: payment.payment_status, updatedAt: booking.updated_at, reservedUntil: hold.reserved_until };
}

// Only the original payer's pending checkout is eligible. General booking
// cancellation can refund or cancel a paid visit and must never be a fallback.
async function cancelPendingCouponCheckout(bookingId, expected) {
  const before = await pendingCouponCheckout(bookingId, expected);
  if (!before) return null;
  const { paymentId, paymentIntentId, redemptionId, payerId } = expected;
  const cancelled = await stripeService.cancelAuthorization(paymentId, {
    askStripe: true,
    expectedUnpaidBooking: { bookingId, paymentIntentId, redemptionId, payerId, reservedUntil: before.reservedUntil },
  });
  if (cancelled?.success !== true) return null;

  const after = await pendingCouponCheckout(bookingId, expected);
  if (after?.paymentStatus !== 'canceled' || after.updatedAt !== before.updatedAt
    || after.reservedUntil !== before.reservedUntil) return null;

  // The guarded transaction checks the binding again while holding the rows.
  // A replay or a changed checkout has no follow-up work.
  const { data, error } = await supabaseAdmin.rpc('cancel_unpaid_coupon_booking', {
    p_booking_id: bookingId, p_payment_id: paymentId, p_payment_intent_id: paymentIntentId,
    p_redemption_id: redemptionId, p_actor_id: payerId, p_expected_updated_at: before.updatedAt,
    p_expected_reserved_until: before.reservedUntil,
  });
  if (error) throw error;
  const booking = data?.booking;
  return data?.transitioned === true && booking?.id === bookingId && booking.status === 'cancelled'
    ? booking : null;
}

/** The mail coupon a booking's payment was made with: { redemptionId, discountCents, paymentIntentId, payerId } or null. */
async function couponOfPayment(paymentId) {
  const { data, error } = await supabaseAdmin.from('Payment')
    .select('id, payer_id, amount_total, stripe_payment_intent_id, metadata').eq('id', paymentId).maybeSingle();
  if (error) throw error;
  const redemptionId = data?.metadata?.offer_redemption_id;
  if (!redemptionId) return null;
  return { redemptionId, discountCents: Number(data.metadata.coupon_discount_cents) || 0, paymentIntentId: data.stripe_payment_intent_id,
    payerId: data.payer_id, paymentId: data.id };
}

/**
 * Before a booking paid with a coupon is charged: the coupon must still be this checkout's (its hold is taken again).
 * Used elsewhere meanwhile: the charge is refused (`captureRefused`, code COUPON_NO_LONGER_AVAILABLE), so the card is
 * never charged a discounted price for a coupon spent on another sale. A booking without a coupon passes untouched.
 */
async function checkCouponCapture(booking) {
  if (!booking.policy_snapshot?.coupon) return;
  const used = await couponOfPayment(booking.payment_id);
  if (!used) return;
  const kept = await coupons().reserve({ redemptionId: used.redemptionId, paymentIntentId: used.paymentIntentId, holdMinutes: COUPON_HOLD_MINUTES });
  if (kept.ok) return;
  if (kept.error === 'unavailable') throw new Error('Coupon check unavailable');
  throw Object.assign(new Error('The coupon was used on another purchase.'), { captureRefused: true, code: 'COUPON_NO_LONGER_AVAILABLE' });
}

/**
 * A booking's payment was captured: its coupon is used up (once; a repeat finds it done). False when it should be
 * tried again, so the booking isn't confirmed with its coupon still usable.
 */
async function burnCouponOfBooking(booking) {
  if (!booking.policy_snapshot?.coupon) return true;
  const used = await couponOfPayment(booking.payment_id);
  if (!used) return true;
  const outcome = await coupons().burnCaptured({
    redemptionId: used.redemptionId, paymentId: used.paymentId, payerId: used.payerId,
    // What was booked: the whole service at its price less the coupon, whether or not a deposit was all that was taken
    // now. What has come in is counted from the booking's payments (mail_campaign_counts).
    orderTotalCents: booking.policy_snapshot.total_cents ?? booking.policy_snapshot.price_cents ?? null, discountCents: used.discountCents,
  });
  return outcome !== 'retry';
}

/** A booking that won't be paid for no longer holds its coupon (a used one stays used). Never throws. */
async function releaseCouponOfBooking(booking) {
  try {
    if (!booking?.policy_snapshot?.coupon || !booking.payment_id) return;
    const used = await couponOfPayment(booking.payment_id);
    if (used) await coupons().release({ redemptionId: used.redemptionId, paymentIntentId: used.paymentIntentId });
  } catch (err) {
    logger.warn('[schedulingPaymentsService] coupon not released', { bookingId: booking?.id, error: err.message });
  }
}

/**
 * A business's booking moved: its payout (for a quote's visit, the deposit's) waits for the new time, and so does that of
 * a bill paid before the visit (the booking's, or the quote's final bill). Only a
 * payment that already waits for its visit (a person's doesn't) and hasn't been paid out. Never fails the move.
 */
async function movePayout(booking) {
  const unmoved = (error) => logger.error('[schedulingPaymentsService] payout not moved with its booking', { bookingId: booking.id, error: error.message });
  const bill = booking.balance_invoice_id
    ? await supabaseAdmin.from('BusinessInvoice').select('payment_id').eq('id', booking.balance_invoice_id).maybeSingle() : {};
  if (bill.error) unmoved(bill.error);
  const quoteId = booking.policy_snapshot?.quote_id;
  const quotes = quoteId ? require('../quotes/quotes') : null;
  // A job paused by a problem reported on its dispatch keeps its payouts held whatever its visit does
  // (services/dispatch: needs_attention); moving the visit never gives them a payout time again.
  const pause = quoteId ? await require('../dispatch/quoteLink').pauseState(quoteId) : 'clear';
  if (pause === 'paused') return;
  const [deposit, quoteBill] = quotes ? await Promise.all([quotes.depositPaymentOf(quoteId), quotes.billPaymentOf(quoteId)]) : [null, null];
  const paymentIds = [booking.payment_id || deposit, bill.data?.payment_id, quoteBill].filter(Boolean);
  if (!paymentIds.length) return;
  let move = supabaseAdmin.from('Payment').update({ payout_after: payoutAfter(booking) })
    .in('id', paymentIds).not('payout_after', 'is', null).is('transfer_completed_at', null);
  // The pause could not be read: a payment that is held stays held, and the rest still move with the visit.
  if (pause === 'unread') move = move.neq('payout_after', 'infinity');
  const { error } = await move;
  if (error) unmoved(error);
}

/**
 * How to pay for a booking nobody has paid for yet: the secret that opens its payment. `closed` when that was let go and
 * can't be paid any more; neither, when it is being paid this moment.
 * @returns {Promise<{ clientSecret?: string, closed?: boolean }>}
 */
async function wayToPay(paymentId) {
  const { data: payment, error } = await supabaseAdmin.from('Payment').select('payment_status, stripe_payment_intent_id').eq('id', paymentId).maybeSingle();
  if (error) throw error;
  if (['authorize_pending', 'authorization_failed'].includes(payment?.payment_status)) {
    const intent = await stripeService.retrievePaymentIntent(payment.stripe_payment_intent_id);
    if (intent.status === 'canceled') return { closed: true };
    return ['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(intent.status) ? { clientSecret: intent.client_secret } : {};
  }
  return { closed: payment?.payment_status === 'canceled' };
}

// Nothing was taken by these: the card was declined, or its hold is gone.
const NOTHING_TAKEN = new Set(['authorization_failed', 'canceled']);

/**
 * A booking that nothing was taken for is closing: Stripe lets its payment go, so that no other card works on it. Throws
 * when Stripe can't say it has.
 * @returns {Promise<boolean>} false: there may be something to give back
 */
async function letGoUntaken(payment) {
  if (!NOTHING_TAKEN.has(payment.payment_status)) return false;
  await stripeService.cancelAuthorization(payment.id, { askStripe: true });
  return true;
}

/** Capture the authorized hold when a booking is confirmed. Best-effort; logs on failure. */
async function captureForBooking(paymentId) {
  if (!paymentId) return { success: true };
  try {
    const result = await stripeService.capturePayment(paymentId);
    // Where the business pays a card fee, its share is fixed once the charge reports it; never fails the capture.
    await stripeService.settleCardFeeShare(paymentId).catch(() => null);
    return result;
  } catch (err) {
    logger.error('[schedulingPaymentsService] capture failed', { paymentId, error: err.message });
    return { success: false, error: err.message };
  }
}

/**
 * When free cancellation ends for a booking starting at startAtMs: the cancellation window before the start, or the
 * earlier end the booking kept when its guest moved it after free cancellation had ended (free_cancel_until). Not before
 * the start, when its business moved it to a time that was too late to cancel free (free_until_start).
 */
function freeCancelUntilMs(policy, startAtMs) {
  if (policy.free_until_start) return startAtMs;
  const freeWindowMs = (policy.cancellation_window_min || 0) * 60 * 1000;
  const kept = Date.parse(policy.free_cancel_until || '');
  return Number.isFinite(kept) ? Math.min(startAtMs - freeWindowMs, kept) : startAtMs - freeWindowMs;
}

/** Where the business pays the card fee, its share is fixed once the charge reports it. Never fails the booking. */
async function settleCardFee(paymentId) {
  await stripeService.settleCardFeeShare(paymentId).catch((err) => logger.warn('[schedulingPaymentsService] card fee later', { paymentId, error: err.message }));
}

/** True for a payment whose card is held, or was charged. Not for a hold that is being let go. */
const isTaken = (payment) => ['authorized', 'capture_pending'].includes(payment?.payment_status)
  || (require('../businessMoney/invoicePayments').PAID_STATES.has(payment?.payment_status) && !isHoldGoingBack(payment));

/**
 * True once the guest's card is held for the booking, or charged. `ask`: Stripe is asked when the row doesn't know yet.
 * Of several asking at once only one saves the answer; the others read it.
 */
async function isHeldOrPaid(paymentId, { ask = false } = {}) {
  const known = async () => {
    const { data, error } = await supabaseAdmin.from('Payment').select('payment_status, captured_at').eq('id', paymentId).maybeSingle();
    if (error) throw error;
    return isTaken(data);
  };
  if (!ask) return known();
  try {
    await stripeService.syncPaymentAuthorizationStatus(paymentId);
  } catch (err) {
    if (!(await known())) throw err;
  }
  return known();
}

/** Refund amount (cents) for a cancellation/no-show, per the booking's frozen policy. */
function computeRefundCents({ policy, amountTotal, startAtMs, nowMs, noShow }) {
  if (noShow) {
    // No-show: forfeit up to the no_show_fee, refund the rest (never below 0).
    const fee = policy.no_show_fee_cents || 0;
    return Math.max(0, amountTotal - fee);
  }
  if (nowMs <= freeCancelUntilMs(policy, startAtMs)) return amountTotal; // cancelled within the free window
  switch (policy.refund_policy) {
    case 'none':
      return 0;
    case 'deposit_only':
      return policy.deposit_refundable ? amountTotal : Math.max(0, amountTotal - (policy.deposit_cents || 0));
    case 'partial':
      return Math.floor(amountTotal / 2);
    case 'full':
    default:
      return amountTotal;
  }
}

/**
 * Until when cancelling gives back all that was paid: when free cancellation ends, or the start where the policy gives
 * all of it back after that too. The date beside what refundText says before they pay.
 */
function fullRefundUntilMs(policy, startAtMs, amountTotal) {
  const always = amountTotal > 0 && computeRefundCents({ policy, amountTotal, startAtMs, nowMs: startAtMs }) >= amountTotal;
  return always ? startAtMs : freeCancelUntilMs(policy, startAtMs);
}

/**
 * Refund (or release) a booking's payment per policy. Safe to call for free bookings (no-op).
 * @returns {Promise<{ refunded: boolean, amount?: number }>}
 */
async function refundForBooking({ booking, initiatedBy, reason = 'booking_cancelled', noShow = false, inFull = false }) {
  if (!booking.payment_id) return { refunded: false };
  const { data: payment } = await supabaseAdmin
    .from('Payment')
    .select('id, amount_total, refunded_amount, payment_status')
    .eq('id', booking.payment_id)
    .maybeSingle();
  if (!payment) return { refunded: false };
  try {
    if (await letGoUntaken(payment)) return { refunded: false, amount: 0 };
  } catch (err) {
    logger.error('[schedulingPaymentsService] unpaid payment not let go', { paymentId: payment.id, error: err.message });
    return { refunded: false, error: err.message };
  }

  const policy = booking.policy_snapshot || {};
  const owed = inFull ? payment.amount_total : noShow ? missedRefundCents(booking, payment.amount_total) : computeRefundCents({
    policy,
    amountTotal: payment.amount_total,
    startAtMs: Date.parse(booking.start_at),
    nowMs: Date.now(),
  });
  // Never more than was taken, and what was already given back counts.
  const amount = Math.min(owed, payment.amount_total) - (payment.refunded_amount || 0);
  if (amount <= 0) {
    logger.info('[schedulingPaymentsService] policy yields no refund', { bookingId: booking.id });
    return { refunded: false, amount: 0 };
  }
  try {
    const result = await stripeService.createSmartRefund(payment.id, amount, reason, initiatedBy || 'system');
    // The business's share for what is left, at once: its Money page and statement show it before the payout does. The
    // payout job does it before any payout when this can't (the card fee isn't reported yet).
    await require('../businessMoney/refunds').repriceAfterPartialRefund(payment.id)
      .catch((err) => logger.warn('[schedulingPaymentsService] share re-priced later', { paymentId: payment.id, error: err.message }));
    return { refunded: result.success === true, amount, pending: ['pending', 'requires_action'].includes(result.refundRequest?.status),
      refundRequest: result.refundRequest || null };
  } catch (err) {
    logger.error('[schedulingPaymentsService] refund failed', { paymentId: payment.id, error: err.message });
    return { refunded: false, error: err.message };
  }
}

/**
 * The refund a cancel now gives: the policy's, which is for guests who change their mind. A business that cancels gives
 * back all of it (`byOwner`), as does cancelling a booking nobody has accepted yet, a person's and a home's too: nothing
 * was taken that could be kept.
 */
function cancelRefundCents(booking, amountTotal, nowMs = Date.now(), { byOwner = false } = {}) {
  if (booking.status === 'pending' || (booking.owner_type === 'business' && byOwner)) return amountTotal;
  return computeRefundCents({ policy: booking.policy_snapshot || {}, amountTotal, startAtMs: Date.parse(booking.start_at), nowMs });
}

/**
 * What a visit its guest missed gives back: all but the no-show fee. A business's, no more than cancelling it at the last
 * minute would have (not coming never costs less than saying so); and all of one the business moved too late to cancel free.
 */
function missedRefundCents(booking, amountTotal) {
  const policy = booking.policy_snapshot || {};
  const startAtMs = Date.parse(booking.start_at);
  const lessFee = computeRefundCents({ policy, amountTotal, startAtMs, nowMs: startAtMs, noShow: true });
  if (booking.owner_type !== 'business' || !schedulingOn()) return lessFee;
  return policy.free_until_start ? amountTotal : Math.min(lessFee, computeRefundCents({ policy, amountTotal, startAtMs, nowMs: startAtMs }));
}

/** "48 hours", "3 days", "1 hour and 30 minutes". */
function spanText(minutes) {
  const count = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (minutes >= 4320 && minutes % 1440 === 0) return count(minutes / 1440, 'day');
  return [[Math.floor(minutes / 60), 'hour'], [minutes % 60, 'minute']].filter(([n]) => n).map(([n, unit]) => count(n, unit)).join(' and ');
}

/**
 * What a business's customer who cancels gets back of what booking it charges, read before they pay; and one who doesn't
 * come, when that is less. Worked out by cancelRefundCents, freeCancelUntilMs and missedRefundCents themselves, for a
 * visit at any time. Null when booking it charges nothing.
 */
function refundText(eventType) {
  const { money } = require('../businessMoney/shared');
  const paid = chargeNowCents(eventType);
  if (!paid) return null;
  const visit = { owner_type: 'business', status: 'confirmed', start_at: new Date(0).toISOString(), policy_snapshot: eventType };
  const late = cancelRefundCents(visit, paid, 0);
  const missed = missedRefundCents(visit, paid);
  const noCancel = eventType.allow_invitee_cancel === false;
  const ifMissed = !noCancel && missed >= late ? '' : ` If you miss it, ${missed > 0 ? `you get ${money(missed)} back` : "it isn't refunded"}.`;
  if (noCancel) return `You can't cancel this after you book. If the business cancels, you get your ${money(paid)} back.${ifMissed}`;
  if (late >= paid) return `Cancel any time before your visit and get your ${money(paid)} back.${ifMissed}`;
  const inTime = `up to ${spanText(-freeCancelUntilMs(eventType, 0) / 60000)} before your visit${eventType.requires_approval ? ', or before the business accepts,' : ''}`;
  const after = late > 0 ? `you get ${money(late)} back, or all of it if the business cancels` : "it isn't refunded unless the business cancels";
  return `Cancel ${inTime} and get your ${money(paid)} back. After that, ${after}.${ifMissed}`;
}

/** Cancel and reserve the existing refund together, before any provider effect. */
async function cancelPaidBooking({ booking, initiatedBy, reason, byOwner = false, unpaidOnly = false }) {
  const unchecked = () => Object.assign(new Error("We couldn't check the payment, so this booking isn't cancelled yet. Please try again."),
    { statusCode: 503, code: 'CANCEL_PAYMENT_UNAVAILABLE' });
  const read = async () => {
    const { data, error } = await supabaseAdmin.from('Payment').select('*').eq('id', booking.payment_id).maybeSingle();
    if (error || !data) throw unchecked();
    return data;
  };
  let payment = await read();
  try {
    if (await letGoUntaken(payment)) payment = await read();
  } catch (err) {
    logger.warn('[schedulingPaymentsService] unpaid payment not let go', { bookingId: booking.id, error: err.message });
    throw unchecked();
  }
  // Paid since whoever lets it go looked. The save below finds the booking and its payment as they are here, or saves nothing.
  const notUnpaid = () => Object.assign(new Error('This booking has changed.'), { statusCode: 409, code: 'BAD_STATE' });
  if (unpaidOnly && isTaken(payment)) throw notUnpaid();
  const decidedAt = new Date();
  const taken = payment.payment_status !== 'canceled' && !isHoldGoingBack(payment);
  const policyAmount = taken ? cancelRefundCents(booking, payment.amount_total, decidedAt.getTime(), { byOwner }) : 0;
  const amount = Math.max(0, policyAmount - (payment.refunded_amount || 0));
  const { data, error: saveError } = await supabaseAdmin.rpc('cancel_booking_with_refund', {
    p_booking_id: booking.id, p_actor_id: initiatedBy || null, p_reason: reason || null,
    p_expected_updated_at: booking.updated_at, p_payment_id: payment.id,
    p_expected_payment: refunds.snapshot(payment), p_refund_amount: amount, p_decided_at: decidedAt.toISOString(),
  });
  if (unpaidOnly && !saveError && data?.error === 'BOOKING_CHANGED') throw notUnpaid();
  if (saveError || !data?.booking || data.error) {
    throw Object.assign(new Error("We couldn't confirm the cancellation. Check the booking and try again."), { statusCode: 503, code: 'CANCEL_SAVE_UNAVAILABLE' });
  }
  return data;
}

const CARD_NOT_CHARGED = "Your card wasn't charged.";
const REFUND_SENT = 'We sent your refund. Your bank can take a few days to show it.';

// Why a request turned down is refunded (refundForBooking): kept on its refund request, which says whose it is.
const DECLINED = 'booking_declined';
// What was taken for a declined booking and can still be given back here: a card held, or money not paid out yet (and
// never disputed, which only support refunds). After a refused card nothing is, but its payment still has to be let go.
const CAN_GIVE_BACK = new Set(['authorize_pending', 'authorization_failed', 'authorized', 'captured_hold']);

/**
 * What a cancelled or declined booking gives back, as its customer reads it: "$60.00 comes back to your card." Null when
 * nothing does, or it isn't known.
 * @param {{ status: string, operation?: string, amount_cents?: number }|null} refund  cancellationPayment's answer, or a refund request
 * @param {number} [alsoCents]  given back beside it (a paid bill)
 */
function backText(refund, alsoCents = 0) {
  const known = refund && ['succeeded', 'pending', 'requires_action'].includes(refund.status);
  const cents = alsoCents + (known && refund.operation === 'refund' ? refund.amount_cents || 0 : 0);
  if (cents > 0) return `${require('../businessMoney/shared').money(cents)} comes back to your card.`;
  return known && refund.operation === 'release' ? "Your card wasn't charged." : null;
}

/** In place of "we'll keep trying", once nothing more is sent by itself (paymentRefundService.waitsForPerson). */
const LOOKED_AT = 'Pantopus is looking at it.';
/**
 * What a cancelled booking gives back, as the business that cancelled it reads it: "Priya's $60.00 refund hasn't gone
 * through yet. We'll keep trying, and you can try again here." Made from the answer's status, operation and amount: its
 * `message` is written to the customer. Null with no answer, or one this has no words for.
 * @param {{ status: string, operation?: string, amount_cents?: number }|null} refund  the booking's cancellation_payment
 */
function backTextForBusiness(booking, refund) {
  if (!refund) return null;
  const first = String(booking.invitee_name || '').trim().split(/\s+/)[0];
  const whose = first ? `${first}'s` : "the customer's";
  const starts = (text) => text[0].toUpperCase() + text.slice(1);
  const sum = refund.amount_cents > 0 ? `${require('../businessMoney/shared').money(refund.amount_cents)} ` : '';
  const release = refund.operation === 'release';
  switch (refund.status) {
    case 'succeeded':
      if (refund.from_bank) return starts(`${whose} bank gave them ${sum}back after a dispute.`);
      return release ? starts(`${whose} card wasn't charged.`) : starts(`${whose} ${sum}refund was sent. Their bank can take a few days to show it.`);
    case 'pending':
      return `${release ? `The hold on ${whose} card hasn't come off yet.` : starts(`${whose} ${sum}refund hasn't gone through yet.`)} ${refund.waits_for_person ? LOOKED_AT : `We'll keep trying${
        refund.can_retry ? ', and you can try again here' : ''}.`}`;
    case 'not_required':
      return "There's nothing to refund for this booking.";
    case 'needs_review':
      if (refund.can_retry) return `${release ? `The hold on ${whose} card didn't come off.` : starts(`${whose} ${sum}refund didn't go through.`)} Try again here.`;
      return "There's a problem with this booking's payment. Contact Pantopus support.";
    case 'unavailable':
      return "We can't check this booking's payment right now. Look again in a moment.";
    default:
      return null;
  }
}

const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL || 'support@pantopus.com';

/**
 * What "Contact Pantopus support" opens, for a sentence that says it: an email to support, its subject naming what it is
 * about ("Refund for booking 1a2b3c4d"). Null when none of `texts` says it.
 * @param {'booking'|'quote'} what
 */
function supportUrl(what, id, ...texts) {
  if (!texts.some((text) => /Pantopus support/.test(String(text || '')))) return null;
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Refund for ${what} ${String(id || '').slice(0, 8)}`)}`;
}

/**
 * Read-only public projection; a manage-page GET must never contact Stripe. A cancelled booking's refund is the one its
 * cancel reserved with it; a declined one's is the one its decline asked for (DECLINED), never another refund of the same
 * payment. A decline whose refund couldn't even be asked for is asked again by `retry`: it gives back all that was taken.
 */
async function cancellationPayment(booking, retry = false) {
  if (!booking.payment_id || !['cancelled', 'declined'].includes(booking.status)) return null;
  const declined = booking.status === 'declined';
  const ended = declined ? 'Your booking was declined' : 'Your booking is cancelled';
  const contact = `Contact ${booking.owner_type === 'business' ? 'the business' : 'the host'} or Pantopus support`;
  const unavailable = { status: 'unavailable', can_retry: false,
    message: `${ended}. We can't check its payment right now. Look again before you book another time.` };
  try {
    const { data: payment, error } = await supabaseAdmin.from('Payment').select('*')
      .eq('id', booking.payment_id).maybeSingle();
    if (error || !payment) return unavailable;
    const decision = payment.metadata?.booking_cancellation;
    if (decision?.booking_id === booking.id && decision.refund_amount_cents === 0) {
      if (['authorized', 'authorize_pending', 'capture_pending'].includes(payment.payment_status)) {
        return { status: 'needs_review', can_retry: false, message: `Your booking is cancelled. The cancellation policy doesn't give a refund, but the payment isn't settled yet. ${contact}.` };
      }
      const why = payment.payment_status === 'canceled' || isHoldGoingBack(payment) ? "Your card wasn't charged."
        : payment.refunded_amount > 0 ? "There's nothing more to refund." : "The cancellation policy doesn't give a refund.";
      return { status: 'not_required', can_retry: false, message: `Your booking is cancelled. ${why}` };
    }
    const { data: requests, error: readError } = await supabaseAdmin.from('PaymentRefundRequest').select('*')
      .eq('payment_id', payment.id).eq('actor_mode', 'policy').order('created_at', { ascending: false });
    if (readError) return unavailable;
    const request = (requests || []).find(r => (declined ? r.description === DECLINED
      : r.id === decision?.request_id && decision?.booking_id === booking.id));
    if (retry && request && ['pending', 'requires_action'].includes(request.status)) {
      try { await refunds.recoverRequest(request, { pressed: true }); }
      catch (err) { logger.warn('[schedulingPaymentsService] cancellation payment remains pending', { bookingId: booking.id, errorCode: err.code }); }
      return cancellationPayment(booking);
    }
    // Preserve verified legacy successes, but do not invent a missing historic
    // cancellation time/amount or create another operation from today's policy.
    if (!request && payment.payment_status === 'canceled') {
      return { status: 'succeeded', operation: 'release', can_retry: false, message: `${ended}. ${CARD_NOT_CHARGED}` };
    }
    if (request && refunds.bankGave(request, payment)) {
      return { status: 'succeeded', operation: 'refund', amount_cents: request.amount_cents, can_retry: false, from_bank: true,
        message: `${ended}. Your bank gave you ${require('../businessMoney/shared').money(request.amount_cents)} back for this payment.` };
    }
    // Given back another way since (the business's own refund), where Stripe refused this one.
    const refused = request && ['failed', 'canceled'].includes(request.status);
    if ((!request || refused) && ['refunded', 'refunded_full'].includes(payment.payment_status)) {
      return { status: 'succeeded', operation: 'refund', can_retry: false, message: `${ended}. ${REFUND_SENT}` };
    }
    if (!request && declined && CAN_GIVE_BACK.has(payment.payment_status) && !payment.refunded_amount && !payment.dispute_id) {
      if (retry) {
        await refundForBooking({ booking, initiatedBy: booking.cancelled_by, reason: DECLINED, inFull: true });
        return cancellationPayment(booking);
      }
      const held = payment.payment_status !== 'captured_hold';
      const left = payment.payment_status === 'authorization_failed' ? "Your card wasn't charged, but its payment isn't closed yet"
        : held ? "The hold on your card didn't come off" : "Your refund didn't go through";
      return { status: 'needs_review', operation: held ? 'release' : 'refund', amount_cents: payment.amount_total, can_retry: true,
        message: `${ended}. ${left}. Try again here, or ${contact[0].toLowerCase()}${contact.slice(1)}.` };
    }
    if (!request) return { status: 'needs_review', can_retry: false,
      message: `${ended}, but there's a problem with its payment. ${contact} before you book another time.` };
    const release = request.operation === 'release';
    const pending = ['pending', 'requires_action'].includes(request.status);
    const waits = refunds.waitsForPerson(request);
    const message = request.status === 'succeeded'
      ? `${ended}. ${release ? CARD_NOT_CHARGED : REFUND_SENT}`
      : waits ? `${ended}. ${release ? "The hold on your card hasn't come off yet." : "Your refund hasn't gone through yet."} ${LOOKED_AT}`
      : pending ? `${ended}. ${release ? "We're still taking the hold off your card." : "We're still sending your refund."} We'll keep trying, and you can try again here.`
        : `${ended}, but there's a problem with its payment. ${contact}.`;
    return { status: request.status === 'succeeded' ? 'succeeded' : pending ? 'pending' : 'needs_review',
      operation: request.operation, amount_cents: request.amount_cents, can_retry: pending && !waits, message, ...(waits ? { waits_for_person: true } : {}) };
  } catch (err) {
    logger.warn('[schedulingPaymentsService] cancellation payment lookup unavailable', { bookingId: booking.id, errorCode: err.code });
    return unavailable;
  }
}

module.exports = {
  pendingCouponCheckout, cancelPendingCouponCheckout,
  checkCouponCapture, burnCouponOfBooking, releaseCouponOfBooking,
  MIN_CARD_CENTS,
  isPriced,
  chargeNowCents,
  payText,
  bookingWayIn,
  bookingDiscovered,
  createPaymentForBooking,
  recoverCheckout,
  captureForBooking,
  settleCardFee,
  isHeldOrPaid,
  payoutAfter,
  movePayout,
  DECLINED,
  refundForBooking,
  missedRefundCents,
  computeRefundCents,
  cancelRefundCents,
  freeCancelUntilMs,
  fullRefundUntilMs,
  spanText,
  refundText,
  cancelPaidBooking,
  cancellationPayment,
  backText,
  LOOKED_AT, backTextForBusiness,
  supportUrl,
  wayToPay,
};
