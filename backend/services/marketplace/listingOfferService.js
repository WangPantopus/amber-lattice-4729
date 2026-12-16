/**
 * listingOfferService.js — Structured offer / counter-offer system
 * for marketplace listings.
 *
 * Manages the full offer lifecycle: create, counter, accept, decline,
 * withdraw, complete, and expire. All mutations notify relevant parties
 * via notificationService.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const notificationService = require('../notificationService');
const { PAYMENT_STATES } = require('../../stripe/paymentStateMachine');
const stripeService = require('../../stripe/stripeService');
const { assertListingInteractionAllowed } = require('./listingBlocks');
const { loadTaskPersonName } = require('../../utils/listingCreatorIdentity');

const invoicePayments = () => require('../businessMoney/invoicePayments');

// ─── Helpers ─────────────────────────────────────────────────

/**
 * Fetch an offer by id with basic validation.
 * Throws a structured error object on failure.
 */
async function fetchOffer(offerId) {
  const { data, error } = await supabaseAdmin
    .from('ListingOffer')
    .select('*')
    .eq('id', offerId)
    .single();

  if (error || !data) {
    const err = new Error('Offer not found');
    err.status = 404;
    throw err;
  }
  return data;
}

/**
 * Moves an offer on only from the status its caller read, so two people acting at once can't both move it: the
 * loser gets `refusal` (409, the answer it would have had a moment later) and nothing changes.
 * → { offer } or { error, refused }.
 */
async function moveOffer(offerId, fromStatus, fields, refusal) {
  const { data: rows, error } = await supabaseAdmin
    .from('ListingOffer')
    .update(fields)
    .eq('id', offerId)
    .eq('status', fromStatus)
    .select('*');
  if (error) return { error };
  if (!rows || rows.length === 0) {
    const err = new Error(refusal);
    err.status = 409;
    return { error: err, refused: true };
  }
  return { offer: rows[0] };
}

/**
 * The name notification bodies give a person: the name the listing's offers show them by (their Local Profile; a
 * business is the business; the account name only without a Local Profile name).
 */
function getUserName(userId) {
  return loadTaskPersonName(userId, 'Someone');
}

// Safe display state for the buyer's existing checkout. Intent creation still
// revalidates identity, amount, listing and payment terms in routes/pays.js.
async function buyerCheckoutSummary({ offer, listing, buyerId }) {
  if (offer.buyer_id !== buyerId || offer.status !== 'accepted') return undefined;
  const amount = Math.round(Number(offer.amount) * 100);
  if (listing.is_free || listing.listing_type === 'free_item' || !Number.isSafeInteger(amount) || amount < 50) {
    return { state: 'not_payable', can_continue: false };
  }
  const unavailable = { state: 'unavailable', can_continue: false };
  if (offer.seller_id !== listing.user_id || !['active', 'pending_pickup'].includes(listing.status)) return unavailable;
  const metadata = { type: 'listing_offer_checkout', listing_id: offer.listing_id, offer_id: offer.id };
  const { data, error } = await supabaseAdmin.from('Payment')
    .select('payment_type, gig_id, payer_id, payee_id, amount_total, currency, payment_status, stripe_payment_intent_id, stripe_customer_id, metadata')
    .eq('payment_type', 'gig_payment').is('gig_id', null).contains('metadata', metadata)
    .order('created_at', { ascending: false }).limit(10);
  if (error) {
    logger.warn('Could not read listing checkout state', { offerId: offer.id });
    return unavailable;
  }
  // Same matching/ignored-state rules as resolveExistingCheckoutIntent. Never
  // choose a convenient row while another active row conflicts with the order.
  const active = (data || []).filter(payment =>
    Object.entries(metadata).every(([key, value]) => String(payment.metadata?.[key] || '') === String(value))
    && ![PAYMENT_STATES.CANCELED, 'failed'].includes(String(payment.payment_status || '').toLowerCase()));
  if (active.some(payment => String(payment.payer_id) !== String(buyerId)
      || String(payment.payee_id) !== String(offer.seller_id) || Number(payment.amount_total) !== amount)) return unavailable;
  const knownStatuses = new Set([
    PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZED, PAYMENT_STATES.AUTHORIZATION_FAILED,
    PAYMENT_STATES.CAPTURE_PENDING, PAYMENT_STATES.CAPTURED_HOLD, PAYMENT_STATES.TRANSFER_SCHEDULED,
    PAYMENT_STATES.TRANSFER_PENDING, PAYMENT_STATES.TRANSFERRED, PAYMENT_STATES.REFUND_PENDING,
    PAYMENT_STATES.REFUNDED_PARTIAL, PAYMENT_STATES.REFUNDED_FULL, PAYMENT_STATES.DISPUTED,
    'pending', 'requires_payment_method', 'requires_confirmation', 'processing', 'succeeded', 'refunded', 'partially_refunded',
  ]);
  if (active.some(payment => !knownStatuses.has(String(payment.payment_status || '').toLowerCase()))) return unavailable;
  const payment = active[0];
  if (!payment) return { state: 'ready', can_continue: true };
  const status = String(payment.payment_status || '').toLowerCase();
  const summary = (state, canContinue = false) => ({ state, can_continue: canContinue, payment_status: status });
  if (status === PAYMENT_STATES.AUTHORIZATION_FAILED) return summary('retry', true);
  if ([PAYMENT_STATES.AUTHORIZE_PENDING, 'pending', 'requires_payment_method', 'requires_confirmation'].includes(status)) {
    if (!payment.stripe_payment_intent_id) return unavailable;
    try {
      const intent = await stripeService.readListingCheckoutIntent(payment);
      if (['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(intent.status)) {
        return summary('pending', true);
      }
      if (intent.status === 'requires_capture') return summary('authorized');
      // A provider result cannot establish recorded settlement. Wait for the
      // existing webhook before projecting a durable paid state.
      if (['processing', 'succeeded'].includes(intent.status)) return summary('processing');
    } catch (_error) {
      logger.warn('Could not verify listing checkout state', { offerId: offer.id });
    }
    return unavailable;
  }
  if (status === PAYMENT_STATES.AUTHORIZED) return summary('authorized');
  if ([PAYMENT_STATES.CAPTURE_PENDING, 'processing'].includes(status)) return summary('processing');
  if ([PAYMENT_STATES.CAPTURED_HOLD, PAYMENT_STATES.TRANSFER_SCHEDULED, PAYMENT_STATES.TRANSFER_PENDING,
    PAYMENT_STATES.TRANSFERRED, 'succeeded'].includes(status)) return summary('paid');
  if (status === PAYMENT_STATES.REFUND_PENDING) return summary('refund_pending');
  if ([PAYMENT_STATES.REFUNDED_PARTIAL, 'partially_refunded'].includes(status)) return summary('partially_refunded');
  if ([PAYMENT_STATES.REFUNDED_FULL, 'refunded'].includes(status)) return summary('refunded');
  if (status === PAYMENT_STATES.DISPUTED) return summary('disputed');
  return unavailable;
}

// ─── The buyer's card payment for an accepted offer ──────────
//
// Paying for an accepted offer (POST /api/payments/intent) only holds the buyer's card. The hold is captured when the
// sale completes and let go when the sale is called off; only Stripe says which. A sale is claimed before it is charged
// (claimSale), so one listing is never charged for twice, nor once it is gone; a charge that doesn't go through gives the
// claim back, and one nobody finished (the process stopped) is finished by the payout job (settleUnfinishedSales).

const refusal = (status, code, message) => Object.assign(new Error(message), { status, code });
const PAYMENT_UNCHECKED = () => refusal(503, 'PAYMENT_CHECK_FAILED', "We couldn't check the buyer's payment. Please try again in a moment.");
// Held, or not approved yet: nothing has been taken.
const UNTAKEN = new Set([PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED, PAYMENT_STATES.AUTHORIZED,
  PAYMENT_STATES.CAPTURE_PENDING]);

/** The buyer's payments for this offer, newest first. Throws (503) when they can't be read. */
async function checkoutPayments(offer) {
  const { data, error } = await supabaseAdmin.from('Payment')
    .select('id, payer_id, payee_id, amount_total, payment_status, stripe_payment_intent_id')
    .eq('payment_type', 'gig_payment').is('gig_id', null)
    .contains('metadata', { type: 'listing_offer_checkout', listing_id: offer.listing_id, offer_id: offer.id })
    .order('created_at', { ascending: false }).limit(20);
  if (error) {
    logger.error('Could not read the payments for an offer', { offerId: offer.id, error: error.message });
    throw PAYMENT_UNCHECKED();
  }
  return data || [];
}

const isTaken = (payment) => invoicePayments().PAID_STATES.has(payment.payment_status) || payment.payment_status === PAYMENT_STATES.DISPUTED;

/** Lets a payment that hasn't been taken go at Stripe. Throws (503) when Stripe can't say it has. */
async function letGo(payment) {
  try {
    const status = payment.payment_status === PAYMENT_STATES.CAPTURE_PENDING
      ? await stripeService.resumeStalledCapture(payment.id, { release: true })
      : (await stripeService.cancelAuthorization(payment.id), PAYMENT_STATES.CANCELED);
    if (status === PAYMENT_STATES.CANCELED) return;
  } catch (err) {
    logger.warn('Could not let go of a listing payment', { paymentId: payment.id, error: err.message });
  }
  throw PAYMENT_UNCHECKED();
}

/** Captures the buyer's hold and answers where the payment stands. A hold that is gone at Stripe is recorded as gone. */
async function takePayment(payment) {
  try {
    return await invoicePayments().captureNow(payment.id);
  } catch (err) {
    logger.warn('Could not capture a listing payment', { paymentId: payment.id, error: err.message });
  }
  const intent = await stripeService.retrievePaymentIntent(payment.stripe_payment_intent_id).catch(() => null);
  if (intent?.status !== 'canceled') throw PAYMENT_UNCHECKED();
  await letGo(payment);
  return PAYMENT_STATES.CANCELED;
}

const NOT_FOR_SALE = () => refusal(409, 'LISTING_UNAVAILABLE', 'This listing has just been sold or taken down. Reload it to see where it stands.');

/**
 * Marks the listing sold to this offer and the offer completed, or neither: whoever is second finds it gone. Answers what
 * puts both back when the sale doesn't go through after all.
 * @param {{ anyStatus?: boolean }} opts  anyStatus: no card is charged for it, so the seller may have marked it sold already
 */
async function claimSale(offer, { anyStatus = false } = {}) {
  const { data: before, error } = await supabaseAdmin.from('Listing').select('status, sold_at').eq('id', offer.listing_id).maybeSingle();
  if (error) throw PAYMENT_UNCHECKED();
  if (!before || (!anyStatus && !['active', 'pending_pickup'].includes(before.status))) throw NOT_FOR_SALE();
  const at = new Date().toISOString();
  // Says which sale the listing is about to be sold by (its sold_at), before it is: stopped between the two, the offer is
  // completed by settleUnfinishedSales.
  const { error: noteErr } = await supabaseAdmin.from('ListingOffer').update({ completed_at: at }).eq('id', offer.id).eq('status', 'accepted');
  if (noteErr) throw PAYMENT_UNCHECKED();
  const { data: claimed, error: soldErr } = await supabaseAdmin.from('Listing')
    .update({ status: 'sold', sold_at: at, updated_at: at }).eq('id', offer.listing_id).eq('status', before.status).select('id');
  if (soldErr) {
    logger.error('Failed to mark listing sold', { error: soldErr.message, offerId: offer.id });
    throw soldErr;
  }
  if (!claimed?.length) throw NOT_FOR_SALE();
  const reopenListing = async () => {
    const { error: undoErr } = await supabaseAdmin.from('Listing')
      .update({ status: before.status, sold_at: before.sold_at, updated_at: new Date().toISOString() })
      .eq('id', offer.listing_id).eq('status', 'sold').eq('sold_at', at);
    if (undoErr) logger.error('A listing was not put back on sale after its sale failed', { error: undoErr.message, listingId: offer.listing_id });
  };
  const { offer: completed, error: moveErr, refused } = await moveOffer(offer.id, 'accepted', { status: 'completed', completed_at: at, updated_at: at },
    'Only accepted offers can be completed');
  if (moveErr) {
    if (!refused) logger.error('Failed to complete transaction', { error: moveErr.message, offerId: offer.id });
    await reopenListing();
    throw moveErr;
  }
  return { offer: completed, at, undo: async () => { await reopenOffer(offer.id); await reopenListing(); } };
}

async function reopenOffer(offerId) {
  const { error } = await supabaseAdmin.from('ListingOffer').update({ status: 'accepted', completed_at: null, updated_at: new Date().toISOString() })
    .eq('id', offerId).eq('status', 'completed');
  if (error) logger.error('Failed to reopen offer after a failed sale', { error: error.message, offerId });
}

/** The payments the buyer approved for this offer, to this seller, at its agreed amount. */
const chargeable = (offer, payments) => payments.filter((p) => UNTAKEN.has(p.payment_status) && p.payer_id === offer.buyer_id
  && p.payee_id === offer.seller_id && p.amount_total === Math.round(Number(offer.amount) * 100));

/**
 * Completes an offer's sale: claims it, then settles the buyer's card payment. Answers { offer, payment }: `payment` is
 * the captured one, or null when they never started paying in Pantopus (they settled it between them). Throws, with
 * nothing sold and nothing charged, when the listing is gone or the payment hasn't gone through.
 * @param {{ paidAnotherWay?: boolean }} [opts]  the seller was paid outside Pantopus, so a hold is let go, never captured
 */
async function sellTo(offer, { paidAnotherWay = false } = {}) {
  const payments = await checkoutPayments(offer);
  let payment = payments.find(isTaken) || null;
  const toCharge = payment || paidAnotherWay ? [] : chargeable(offer, payments);
  const notReady = () => refusal(409, 'PAYMENT_NOT_READY', "The buyer's card payment hasn't gone through, so this sale isn't complete yet.");
  if (payments.length && !payment && !paidAnotherWay && !toCharge.length) throw notReady();

  const holds = () => payments.filter((p) => UNTAKEN.has(p.payment_status));
  // Nobody is charged for it: every hold goes first, so a completed offer with a hold left is always one to charge.
  if (!payment && !toCharge.length) for (const hold of holds()) await letGo(hold);
  const claim = await claimSale(offer, { anyStatus: !toCharge.length });
  try {
    for (const held of toCharge) {
      held.payment_status = await takePayment(held);
      if (isTaken(held)) { payment = held; break; }
      if (held.payment_status === PAYMENT_STATES.CAPTURE_PENDING) throw PAYMENT_UNCHECKED();
    }
    if (toCharge.length && !payment) throw notReady();
  } catch (err) {
    await claim.undo();
    throw err;
  }
  // One payment for one sale: any other hold of theirs goes, now or in the payout job's sweep (never charged).
  if (payment) for (const hold of holds()) await letGo(hold).catch(() => {});
  await afterSale(claim.offer, payment, claim.at);
  return { offer: claim.offer, payment };
}

/** The listing's accepted offers whose buyers started paying in Pantopus, newest first: [{ offer, payments }]. */
async function offersBeingPaid(listingId) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('*').eq('listing_id', listingId).eq('status', 'accepted')
    .order('updated_at', { ascending: false }).limit(20);
  if (error) {
    logger.error('Could not read the accepted offer of a listing', { listingId, error: error.message });
    throw PAYMENT_UNCHECKED();
  }
  const found = [];
  for (const offer of data || []) {
    const payments = await checkoutPayments(offer);
    if (payments.length) found.push({ offer, payments });
  }
  return found;
}

/**
 * The seller marks the listing sold themself. Nobody's card is charged on a guess: while a buyer's card is held for it,
 * the seller says whether this is that sale. Answers true when it was, and the listing is now sold to that buyer.
 * @param {{ paidAnotherWay?: boolean }} opts  false: charge the buyer whose card is held. true: charge nobody. Not said: 409
 *   BUYER_CARD_HELD ({ buyer_name, amount_cents }) when a card is held. A buyer who has already been charged is the sale.
 */
async function sellToPayingBuyer(listingId, { paidAnotherWay } = {}) {
  if (paidAnotherWay === true) return false;
  for (const { offer, payments } of await offersBeingPaid(listingId)) {
    let held = payments.find(isTaken);
    for (const payment of held ? [] : chargeable(offer, payments)) {
      // Approved a moment ago, only Stripe may know yet.
      const now = payment.payment_status === PAYMENT_STATES.AUTHORIZE_PENDING
        ? await stripeService.syncPaymentAuthorizationStatus(payment.id).catch(() => { throw PAYMENT_UNCHECKED(); }) : payment;
      if ([PAYMENT_STATES.AUTHORIZED, PAYMENT_STATES.CAPTURE_PENDING].includes(now?.payment_status) || isTaken(now || {})) held = payment;
    }
    if (!held) continue;
    if (paidAnotherWay === undefined && !isTaken(held)) {
      throw Object.assign(refusal(409, 'BUYER_CARD_HELD', "A buyer's card is held for this listing. Say whether to charge it, or that you were paid another way."),
        { details: { buyer_name: await getUserName(offer.buyer_id), amount_cents: held.amount_total } });
    }
    await sellTo(offer);
    return true;
  }
  if (paidAnotherWay === false) throw refusal(409, 'PAYMENT_NOT_READY', "The buyer's card isn't held any more, so nothing was charged.");
  return false;
}

/** offersBeingPaid, or none when they can't be read (logged where they were). */
const openCheckouts = (listingId) => offersBeingPaid(listingId).catch(() => []);

/**
 * The seller took the listing back (on sale again, archived, deleted), or sold it to someone else: every other buyer's
 * hold for it is let go, and a payment captured for a sale that was never completed is refunded in full. Never stops the
 * seller: a hold that couldn't be let go lapses at Stripe within seven days, and a refund that couldn't finish is loud.
 * @param {Array} [found]  openCheckouts' answer from before the listing was deleted, and its offers with it
 */
async function releaseCheckouts(listingId, found = null) {
  for (const payment of (found || await openCheckouts(listingId)).flatMap((f) => f.payments)) {
    try {
      if (UNTAKEN.has(payment.payment_status)) await letGo(payment);
      else if (payment.payment_status === PAYMENT_STATES.CAPTURED_HOLD) {
        await stripeService.createSmartRefund(payment.id, null, 'requested_by_customer', null, { description: 'Marketplace sale called off' });
      }
    } catch (err) {
      logger.error('A payment for a listing taken back was not given back', { listingId, paymentId: payment.id, error: err.message });
    }
  }
}

// ─── createOffer ─────────────────────────────────────────────

async function createOffer({ listingId, buyerId, amount, message }) {
  // 1. Fetch listing and validate
  const { data: listing, error: listingErr } = await supabaseAdmin
    .from('Listing')
    .select('id, user_id, title, status, active_offer_count')
    .eq('id', listingId)
    .single();

  if (listingErr || !listing) {
    const err = new Error('Listing not found');
    err.status = 404;
    throw err;
  }

  if (listing.status !== 'active') {
    const err = new Error('Listing is not accepting offers');
    err.status = 409;
    throw err;
  }

  if (buyerId === listing.user_id) {
    const err = new Error('You cannot make an offer on your own listing');
    err.status = 400;
    throw err;
  }

  await assertListingInteractionAllowed(listing.user_id, buyerId);

  // 2. Check for duplicate active offer
  const { data: existing } = await supabaseAdmin
    .from('ListingOffer')
    .select('id')
    .eq('listing_id', listingId)
    .eq('buyer_id', buyerId)
    .in('status', ['pending', 'accepted', 'countered'])
    .maybeSingle();

  if (existing) {
    const err = new Error('You already have an active offer on this listing');
    err.status = 409;
    throw err;
  }

  // 3. Insert offer
  const { data: offer, error: insertErr } = await supabaseAdmin
    .from('ListingOffer')
    .insert({
      listing_id: listingId,
      buyer_id: buyerId,
      seller_id: listing.user_id,
      amount: amount != null ? Number(amount) : null,
      message: message || null,
      status: 'pending',
      expires_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    })
    .select('*')
    .single();

  if (insertErr) {
    logger.error('Failed to insert listing offer', { error: insertErr.message, listingId, buyerId });
    throw insertErr;
  }

  // 4. Increment active_offer_count
  await supabaseAdmin
    .from('Listing')
    .update({ active_offer_count: (listing.active_offer_count || 0) + 1 })
    .eq('id', listingId);

  // 5. Notify seller
  const buyerName = await getUserName(buyerId);
  const amountText = amount != null ? `$${amount}` : 'interest';
  notificationService.createNotification({
    userId: listing.user_id,
    type: 'listing_offer_received',
    title: `New offer on ${listing.title}`,
    body: `${buyerName} offered ${amountText}`,
    icon: '💰',
    link: `/listing/${listingId}`,
    metadata: { listingId, offerId: offer.id },
  }).catch((err) => {
    logger.warn('Offer notification failed (non-blocking)', { error: err.message });
  });

  return { offer };
}

// ─── counterOffer ────────────────────────────────────────────

async function counterOffer({ offerId, sellerId, counterAmount, counterMessage }) {
  const offer = await fetchOffer(offerId);

  if (offer.seller_id !== sellerId) {
    const err = new Error('Only the seller can counter this offer');
    err.status = 403;
    throw err;
  }

  if (offer.status !== 'pending') {
    const err = new Error('Only pending offers can be countered');
    err.status = 409;
    throw err;
  }

  // A pending offer is open until its expires_at, whether or not the expiry job has marked it yet.
  if (offer.expires_at && Date.parse(offer.expires_at) <= Date.now()) {
    const err = new Error('This offer has expired');
    err.status = 409;
    throw err;
  }

  await assertListingInteractionAllowed(sellerId, offer.buyer_id);

  const { offer: updated, error: updateErr, refused } = await moveOffer(offerId, 'pending', {
    status: 'countered',
    counter_amount: Number(counterAmount),
    counter_message: counterMessage || null,
    responded_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
  }, 'Only pending offers can be countered');

  if (updateErr) {
    if (!refused) logger.error('Failed to counter offer', { error: updateErr.message, offerId });
    throw updateErr;
  }

  // Notify buyer
  const sellerName = await getUserName(sellerId);
  notificationService.createNotification({
    userId: offer.buyer_id,
    type: 'listing_offer_countered',
    title: 'Counter offer received',
    body: `${sellerName} countered with $${counterAmount}`,
    icon: '🔄',
    link: `/listing/${offer.listing_id}`,
    metadata: { listingId: offer.listing_id, offerId },
  }).catch((err) => {
    logger.warn('Counter-offer notification failed (non-blocking)', { error: err.message });
  });

  return { offer: updated };
}

// ─── acceptOffer ─────────────────────────────────────────────

async function acceptOffer({ offerId, userId }) {
  const offer = await fetchOffer(offerId);

  // Seller can accept pending offers; buyer can accept countered offers
  const isSellerAcceptingPending = offer.seller_id === userId && offer.status === 'pending';
  const isBuyerAcceptingCounter = offer.buyer_id === userId && offer.status === 'countered';

  if (!isSellerAcceptingPending && !isBuyerAcceptingCounter) {
    const err = new Error(
      offer.status === 'countered'
        ? 'Only the buyer can accept a counter-offer'
        : 'Only the seller can accept a pending offer'
    );
    err.status = 403;
    throw err;
  }

  if (offer.status !== 'pending' && offer.status !== 'countered') {
    const err = new Error('Only pending or countered offers can be accepted');
    err.status = 409;
    throw err;
  }

  // An offer (or counter) is open until its expires_at, whether or not the expiry job has marked it yet.
  if (offer.expires_at && Date.parse(offer.expires_at) <= Date.now()) {
    const err = new Error('This offer has expired');
    err.status = 409;
    throw err;
  }

  await assertListingInteractionAllowed(offer.seller_id, offer.buyer_id);

  // 0. Verify listing is still active
  const { data: offerListing } = await supabaseAdmin
    .from('Listing')
    .select('status, active_offer_count')
    .eq('id', offer.listing_id)
    .single();

  if (!offerListing || offerListing.status !== 'active') {
    const err = new Error('Listing is no longer available');
    err.status = 409;
    throw err;
  }

  // 0b. Hold the listing for this buyer: active -> pending_pickup ("promised to a buyer, awaiting handoff"; the
  // listing_status enum has no 'reserved'). The update only matches an active listing, so two accepts can't both
  // win, and a failed write fails the accept instead of leaving the listing on sale.
  const { data: held, error: holdErr } = await supabaseAdmin
    .from('Listing')
    .update({ status: 'pending_pickup', active_offer_count: 0, updated_at: new Date().toISOString() })
    .eq('id', offer.listing_id)
    .eq('status', 'active')
    .select('id');

  if (holdErr) {
    logger.error('Failed to hold listing for accepted offer', { error: holdErr.message, offerId });
    throw holdErr;
  }
  if (!held || held.length === 0) {
    const err = new Error('Listing is no longer available');
    err.status = 409;
    throw err;
  }

  // 1. Accept this offer
  // When buyer accepts a counter-offer, promote the counter_amount to the final amount
  const updateFields = {
    status: 'accepted',
    responded_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  if (isBuyerAcceptingCounter && offer.counter_amount != null) {
    updateFields.amount = offer.counter_amount;
  }

  const { offer: updated, error: updateErr, refused } = await moveOffer(
    offerId, offer.status, updateFields, 'Only pending or countered offers can be accepted',
  );

  if (updateErr) {
    if (!refused) logger.error('Failed to accept offer', { error: updateErr.message, offerId });
    // Give the listing back so it isn't left on hold for an offer that wasn't accepted.
    const { error: releaseErr } = await supabaseAdmin
      .from('Listing')
      .update({ status: 'active', active_offer_count: offerListing.active_offer_count || 0, updated_at: new Date().toISOString() })
      .eq('id', offer.listing_id)
      .eq('status', 'pending_pickup');
    if (releaseErr) logger.error('Failed to release listing after a failed accept', { error: releaseErr.message, offerId });
    throw updateErr;
  }

  // 2. (The listing was held above, with its offer count reset: all other offers are declined next.)

  // 3. Decline all other pending offers on the same listing
  const { data: otherOffers } = await supabaseAdmin
    .from('ListingOffer')
    .select('id, buyer_id')
    .eq('listing_id', offer.listing_id)
    .in('status', ['pending', 'countered'])
    .neq('id', offerId);

  if (otherOffers && otherOffers.length > 0) {
    const otherIds = otherOffers.map((o) => o.id);
    const { error: declineErr } = await supabaseAdmin
      .from('ListingOffer')
      .update({
        status: 'declined',
        responded_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .in('id', otherIds)
      .in('status', ['pending', 'countered']);
    if (declineErr) {
      // The accept stands and the listing is on hold, so these offers can no longer be accepted.
      logger.error('Failed to decline the other offers after an accept', { error: declineErr.message, offerId });
    }

    // Fetch listing title for notifications
    const { data: listing } = await supabaseAdmin
      .from('Listing')
      .select('title')
      .eq('id', offer.listing_id)
      .single();
    const listingTitle = listing?.title || 'a listing';

    // Notify each declined buyer
    for (const declined of otherOffers) {
      notificationService.createNotification({
        userId: declined.buyer_id,
        type: 'listing_offer_declined',
        title: 'Offer declined',
        body: `Your offer on ${listingTitle} was declined`,
        icon: '❌',
        link: `/listing/${offer.listing_id}`,
        metadata: { listingId: offer.listing_id, offerId: declined.id },
      }).catch((err) => {
        logger.warn('Decline notification failed (non-blocking)', { error: err.message });
      });
    }
  }

  // 4. Notify the other party
  const { data: acceptedListing } = await supabaseAdmin
    .from('Listing')
    .select('title')
    .eq('id', offer.listing_id)
    .single();

  const listingTitle = acceptedListing?.title || 'a listing';

  if (isBuyerAcceptingCounter) {
    // Buyer accepted the seller's counter — notify the seller
    const buyerName = await getUserName(offer.buyer_id);
    const acceptedAmount = offer.counter_amount != null ? ` ($${offer.counter_amount})` : '';
    notificationService.createNotification({
      userId: offer.seller_id,
      type: 'listing_offer_accepted',
      title: 'Counter offer accepted!',
      body: `${buyerName} accepted your counter offer${acceptedAmount} on ${listingTitle}`,
      icon: '✅',
      link: `/listing/${offer.listing_id}`,
      metadata: { listingId: offer.listing_id, offerId },
    }).catch((err) => {
      logger.warn('Accept notification failed (non-blocking)', { error: err.message });
    });
  } else {
    // Seller accepted the buyer's offer — notify the buyer
    notificationService.createNotification({
      userId: offer.buyer_id,
      type: 'listing_offer_accepted',
      title: 'Offer accepted!',
      body: `Your offer on ${listingTitle} was accepted`,
      icon: '✅',
      link: `/listing/${offer.listing_id}`,
      metadata: { listingId: offer.listing_id, offerId },
    }).catch((err) => {
      logger.warn('Accept notification failed (non-blocking)', { error: err.message });
    });
  }

  return { offer: updated };
}

// ─── declineOffer ────────────────────────────────────────────

async function declineOffer({ offerId, sellerId }) {
  const offer = await fetchOffer(offerId);

  if (offer.seller_id !== sellerId) {
    const err = new Error('Only the seller can decline this offer');
    err.status = 403;
    throw err;
  }

  if (offer.status !== 'pending' && offer.status !== 'countered') {
    const err = new Error('Only pending or countered offers can be declined');
    err.status = 409;
    throw err;
  }

  const { offer: updated, error: updateErr, refused } = await moveOffer(offerId, offer.status, {
    status: 'declined',
    responded_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, 'Only pending or countered offers can be declined');

  if (updateErr) {
    if (!refused) logger.error('Failed to decline offer', { error: updateErr.message, offerId });
    throw updateErr;
  }

  // Decrement active_offer_count
  const { data: listing } = await supabaseAdmin
    .from('Listing')
    .select('active_offer_count')
    .eq('id', offer.listing_id)
    .single();

  const { error: countErr } = await supabaseAdmin
    .from('Listing')
    .update({
      active_offer_count: Math.max((listing?.active_offer_count || 1) - 1, 0),
      updated_at: new Date().toISOString(),
    })
    .eq('id', offer.listing_id);
  if (countErr) logger.error('Failed to update the listing offer count', { error: countErr.message, offerId });

  // Notify buyer
  const { data: listingData } = await supabaseAdmin
    .from('Listing')
    .select('title')
    .eq('id', offer.listing_id)
    .single();

  notificationService.createNotification({
    userId: offer.buyer_id,
    type: 'listing_offer_declined',
    title: 'Offer declined',
    body: `Your offer on ${listingData?.title || 'a listing'} was declined`,
    icon: '❌',
    link: `/listing/${offer.listing_id}`,
    metadata: { listingId: offer.listing_id, offerId },
  }).catch((err) => {
    logger.warn('Decline notification failed (non-blocking)', { error: err.message });
  });

  return { offer: updated };
}

// ─── withdrawOffer ───────────────────────────────────────────

async function withdrawOffer({ offerId, buyerId }) {
  const offer = await fetchOffer(offerId);

  if (offer.buyer_id !== buyerId) {
    const err = new Error('Only the buyer can withdraw this offer');
    err.status = 403;
    throw err;
  }

  if (offer.status !== 'pending' && offer.status !== 'countered') {
    const err = new Error('Only pending or countered offers can be withdrawn');
    err.status = 409;
    throw err;
  }

  const { offer: updated, error: updateErr, refused } = await moveOffer(offerId, offer.status, {
    status: 'withdrawn',
    updated_at: new Date().toISOString(),
  }, 'Only pending or countered offers can be withdrawn');

  if (updateErr) {
    if (!refused) logger.error('Failed to withdraw offer', { error: updateErr.message, offerId });
    throw updateErr;
  }

  // Decrement active_offer_count
  const { data: listing } = await supabaseAdmin
    .from('Listing')
    .select('active_offer_count')
    .eq('id', offer.listing_id)
    .single();

  const { error: countErr } = await supabaseAdmin
    .from('Listing')
    .update({
      active_offer_count: Math.max((listing?.active_offer_count || 1) - 1, 0),
      updated_at: new Date().toISOString(),
    })
    .eq('id', offer.listing_id);
  if (countErr) logger.error('Failed to update the listing offer count', { error: countErr.message, offerId });

  return { offer: updated };
}

// ─── completeTransaction ─────────────────────────────────────

async function completeTransaction({ offerId, completedBy, paidAnotherWay = false }) {
  const offer = await fetchOffer(offerId);

  if (offer.buyer_id !== completedBy && offer.seller_id !== completedBy) {
    const err = new Error('Only the buyer or seller can complete this transaction');
    err.status = 403;
    throw err;
  }
  if (paidAnotherWay && offer.seller_id !== completedBy) {
    throw refusal(403, 'SELLER_ONLY', 'Only the seller can say they were paid another way.');
  }

  if (offer.status !== 'accepted') {
    const err = new Error('Only accepted offers can be completed');
    err.status = 409;
    throw err;
  }

  // Completing marks the seller's listing sold and asks both people for a review.
  await assertListingInteractionAllowed(offer.buyer_id, offer.seller_id);

  const { offer: completed, payment } = await sellTo(offer, { paidAnotherWay });
  return { offer: completed, payment: payment ? { state: 'captured', amount_cents: payment.amount_total } : null };
}

/**
 * Notes on the captured payment that its sale is done, so it is paid out (processPendingTransfers) even if the seller later
 * deletes the listing, and its offer with it. Answers whether it is noted: until then the completed offer itself says so,
 * the listing can't be deleted (keepSales), and settleUnfinishedSales notes it.
 */
async function noteSaleOnPayment(paymentId, at) {
  const { data, error: readErr } = await supabaseAdmin.from('Payment').select('metadata').eq('id', paymentId).maybeSingle();
  const { error } = data ? await supabaseAdmin.from('Payment')
    .update({ metadata: { ...data.metadata, sale_completed_at: at } }).eq('id', paymentId) : { error: readErr || { message: 'unread' } };
  if (error) logger.warn('Completed sale not noted on its payment', { paymentId, error: error.message });
  return !error;
}

/** This listing's (or every) payments for an offer that don't say yet that their sale is done. Throws when unread. */
async function unnotedPayments(statuses, { listingId = null, before = null } = {}) {
  let query = supabaseAdmin.from('Payment').select('id, payment_status, metadata')
    .eq('payment_type', 'gig_payment').is('gig_id', null).in('payment_status', statuses)
    .contains('metadata', { type: 'listing_offer_checkout', ...(listingId ? { listing_id: listingId } : {}) })
    .is('metadata->>sale_completed_at', null);
  if (before) query = query.lte('updated_at', before);
  const { data, error } = await query.order('updated_at').limit(200);
  if (error) throw new Error(`Could not read marketplace payments: ${error.message}`);
  return data || [];
}

const CAPTURED = [PAYMENT_STATES.CAPTURED_HOLD, PAYMENT_STATES.TRANSFER_SCHEDULED, PAYMENT_STATES.TRANSFER_PENDING, PAYMENT_STATES.REFUNDED_PARTIAL,
  PAYMENT_STATES.DISPUTED];

async function offerById(id) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(`Could not read an offer: ${error.message}`);
  return data;
}

/**
 * Before a listing is deleted, and its offers with it: what it was sold for says so itself, so the seller is still paid.
 * Throws (503) when that can't be saved: the listing then stays.
 */
async function keepSales(listingId) {
  const unsaved = () => refusal(503, 'LISTING_BUSY', "We couldn't delete this listing just now. Please try again in a moment.");
  let payments;
  try {
    payments = await unnotedPayments(CAPTURED, { listingId });
    for (const payment of payments) {
      const offer = await offerById(payment.metadata.offer_id);
      if (offer?.status === 'completed' && !(await noteSaleOnPayment(payment.id, offer.completed_at || new Date().toISOString()))) throw unsaved();
    }
  } catch (err) {
    if (!err.status) logger.error('Sales of a listing being deleted not kept', { listingId, error: err.message });
    throw unsaved();
  }
}

/** The listing was sold by this offer's own sale (claimSale), which stopped before the offer was completed. */
async function stoppedHalfClaimed(offer, before) {
  if (offer?.status !== 'accepted' || !offer.completed_at || !(Date.parse(offer.completed_at) < Date.parse(before))) return false;
  const { data, error } = await supabaseAdmin.from('Listing').select('id').eq('id', offer.listing_id).eq('status', 'sold')
    .eq('sold_at', offer.completed_at).maybeSingle();
  if (error) throw new Error(`Could not read a listing: ${error.message}`);
  return Boolean(data);
}

/**
 * Sales that stopped half way, finished by the payout job: one claimed whose card was never charged is charged now, or put
 * back on sale when its hold is gone; one charged whose offer still reads accepted is completed; and each says on its
 * payment that it is done. Answers how many were settled.
 */
async function settleUnfinishedSales({ olderThanMs = 10 * 60 * 1000 } = {}) {
  let settled = 0;
  const before = new Date(Date.now() - olderThanMs).toISOString();
  for (const payment of await unnotedPayments([PAYMENT_STATES.AUTHORIZED, PAYMENT_STATES.CAPTURE_PENDING, ...CAPTURED], { before })) {
    try {
      let offer = await offerById(payment.metadata.offer_id);
      const captured = CAPTURED.includes(payment.payment_status);
      if (!captured && await stoppedHalfClaimed(offer, before)) {
        ({ offer } = await moveOffer(offer.id, 'accepted', { status: 'completed', updated_at: new Date().toISOString() }, 'Only accepted offers can be completed'));
      }
      if (offer?.status === 'completed' && Date.parse(offer.completed_at) < Date.parse(before)) {
        const all = await checkoutPayments(offer);
        const full = all.find((p) => p.id === payment.id);
        if (!full) continue;
        if (!captured && (all.some(isTaken) || !chargeable(offer, [full]).length)) {
          // Already paid for with another payment, or not this sale's: the hold is let go.
          await letGo(full);
          settled += 1;
          continue;
        }
        if (!captured) full.payment_status = await takePayment(full);
        if (isTaken(full)) await noteSaleOnPayment(full.id, offer.completed_at);
        else if (full.payment_status === PAYMENT_STATES.CANCELED) {
          logger.error('A sale was marked done and its buyer was never charged: reopened', { offerId: offer.id, paymentId: payment.id });
          await reopenOffer(offer.id);
          await supabaseAdmin.from('Listing').update({ status: 'pending_pickup', sold_at: null, updated_at: new Date().toISOString() })
            .eq('id', offer.listing_id).eq('status', 'sold').eq('sold_at', offer.completed_at);
        } else continue;
      } else if (offer?.status === 'accepted' && captured && payment.payment_status === PAYMENT_STATES.CAPTURED_HOLD) await sellTo(offer);
      else continue;
      settled += 1;
    } catch (err) {
      logger.warn('A half-done marketplace sale was not settled', { paymentId: payment.id, error: err.message });
    }
  }
  return settled;
}

/** What follows a sale: its payment says so, everyone else's hold is let go, and both people are asked for a review. */
async function afterSale(offer, payment, at) {
  const offerId = offer.id;
  if (payment && !(await noteSaleOnPayment(payment.id, at))) await noteSaleOnPayment(payment.id, at);
  // Anyone else who was paying for it isn't buying it any more.
  await releaseCheckouts(offer.listing_id);

  // Notify both parties to review
  const [buyerName, sellerName] = await Promise.all([
    getUserName(offer.buyer_id),
    getUserName(offer.seller_id),
  ]);

  notificationService.createNotification({
    userId: offer.buyer_id,
    type: 'transaction_review_prompt',
    title: 'Rate your experience',
    body: `${payment ? `Your card was charged $${(payment.amount_total / 100).toFixed(2)}. ` : ''}How was your trade with ${sellerName}?`,
    icon: '⭐',
    link: `/listing/${offer.listing_id}`,
    metadata: { listingId: offer.listing_id, offerId, revieweeId: offer.seller_id },
  }).catch((err) => {
    logger.warn('Review prompt notification failed (non-blocking)', { error: err.message });
  });

  notificationService.createNotification({
    userId: offer.seller_id,
    type: 'transaction_review_prompt',
    title: 'Rate your experience',
    body: `How was your trade with ${buyerName}?`,
    icon: '⭐',
    link: `/listing/${offer.listing_id}`,
    metadata: { listingId: offer.listing_id, offerId, revieweeId: offer.buyer_id },
  }).catch((err) => {
    logger.warn('Review prompt notification failed (non-blocking)', { error: err.message });
  });
}

// ─── expireStaleOffers ───────────────────────────────────────

async function expireStaleOffers() {
  const now = new Date().toISOString();

  // 1. Find all expired pending/countered offers
  const { data: staleOffers, error: fetchErr } = await supabaseAdmin
    .from('ListingOffer')
    .select('id, listing_id, buyer_id')
    .in('status', ['pending', 'countered'])
    .lt('expires_at', now);

  if (fetchErr) {
    logger.error('Failed to fetch stale offers', { error: fetchErr.message });
    throw fetchErr;
  }

  if (!staleOffers || staleOffers.length === 0) {
    return { expiredCount: 0 };
  }

  // 2. Bulk update to expired: only offers still open and past their time, so one accepted or countered since the
  // read above keeps its new status. The counts and notices below follow the offers this update expired.
  const staleIds = staleOffers.map((o) => o.id);
  const { data: expiredOffers, error: updateErr } = await supabaseAdmin
    .from('ListingOffer')
    .update({ status: 'expired', updated_at: now })
    .in('id', staleIds)
    .in('status', ['pending', 'countered'])
    .lt('expires_at', now)
    .select('id, listing_id, buyer_id');

  if (updateErr) {
    logger.error('Failed to expire stale offers', { error: updateErr.message });
    throw updateErr;
  }
  const expired = expiredOffers || [];

  // 3. Decrement active_offer_count per listing and notify buyers
  // Group by listing_id to batch decrements
  const listingCounts = {};
  for (const offer of expired) {
    listingCounts[offer.listing_id] = (listingCounts[offer.listing_id] || 0) + 1;
  }

  for (const [listingId, count] of Object.entries(listingCounts)) {
    const { data: listing } = await supabaseAdmin
      .from('Listing')
      .select('active_offer_count, title')
      .eq('id', listingId)
      .single();

    await supabaseAdmin
      .from('Listing')
      .update({
        active_offer_count: Math.max((listing?.active_offer_count || count) - count, 0),
        updated_at: now,
      })
      .eq('id', listingId);

    // Notify each buyer whose offer on this listing expired
    const affectedBuyers = expired.filter((o) => o.listing_id === listingId);
    for (const offer of affectedBuyers) {
      notificationService.createNotification({
        userId: offer.buyer_id,
        type: 'listing_offer_expired',
        title: 'Offer expired',
        body: `Your offer on ${listing?.title || 'a listing'} has expired`,
        icon: '⏰',
        link: `/listing/${listingId}`,
        metadata: { listingId, offerId: offer.id },
      }).catch((err) => {
        logger.warn('Expire notification failed (non-blocking)', { error: err.message });
      });
    }
  }

  logger.info(`Expired ${expired.length} stale listing offers`);
  return { expiredCount: expired.length };
}

// ─── Exports ─────────────────────────────────────────────────

module.exports = {
  buyerCheckoutSummary,
  createOffer,
  counterOffer,
  acceptOffer,
  declineOffer,
  withdrawOffer,
  completeTransaction,
  sellToPayingBuyer,
  keepSales,
  settleUnfinishedSales,
  openCheckouts,
  releaseCheckouts,
  expireStaleOffers,
};
