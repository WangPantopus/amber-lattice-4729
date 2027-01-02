/**
 * listingOfferService.js — Structured offer / counter-offer system
 * for marketplace listings.
 *
 * Manages the full offer lifecycle: create, counter, accept, decline,
 * withdraw, complete, and expire. All mutations notify relevant parties
 * via notificationService.
 */

const { createHash } = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const notificationService = require('../notificationService');
const { PAYMENT_STATES, isHoldGoingBack } = require('../../stripe/paymentStateMachine');
const stripeService = require('../../stripe/stripeService');
const { assertListingInteractionAllowed } = require('./listingBlocks');
const { loadTaskPersonName } = require('../../utils/listingCreatorIdentity');

const invoicePayments = () => require('../businessMoney/invoicePayments');
// What an offer says beside its price (docs/product/deal-agent/07-items-contract.md, section 5), only behind `deal_items`.
const dealItems = () => require('../deals/items/listing');
const itemFacts = () => require('../deals/items/facts');
const { itemsOn, OFF } = require('../deals/switches');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');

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
 * business is the business; the account name only without a Local Profile name), as `reader`, the one it goes to, may
 * read it (utils/shownNames.js).
 */
function getUserName(userId, reader) {
  return loadTaskPersonName(userId, 'Someone', reader);
}

const dollars = (cents) => `$${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}`;
/** What a yes is given for: this offer, its total, its terms and the facts they were read with. Another of any of these is another yes. */
const termsKey = (offer) => createHash('sha256').update(JSON.stringify([offer.id, Math.round(Number(offer.amount) * 100), offer.terms || null, offer.facts_version ?? null])).digest('hex').slice(0, 16);
/** What the buyer is asked while their card is held: the only thing that charges it (`total_cents` and `terms_key` go back with their yes). */
const confirmCard = (cents, offer) => ({ total_cents: cents, terms_key: termsKey(offer), title: 'Do you have it?', body: `Look it over first. Your card is charged ${dollars(cents)} when you confirm.`, yes: `I have it. Pay ${dollars(cents)}`, no: 'Not yet' });

/** Null while the seller corrected something that this buyer hasn't looked at: nobody pays over that. Unread counts as that. */
const confirmFor = async (cents, offer) => (await isUnread(offer).catch(() => true) ? null : confirmCard(cents, offer));

// Safe display state for the buyer's existing checkout. Intent creation still
// revalidates identity, amount, listing and payment terms in routes/pays.js.
async function buyerCheckoutSummary({ offer, listing, buyerId }) {
  if (offer.buyer_id !== buyerId || offer.status !== 'accepted') return undefined;
  const amount = Math.round(Number(offer.amount) * 100);
  const notPayable = { state: 'not_payable', can_continue: false };
  if (listing.is_free || listing.listing_type === 'free_item' || !Number.isSafeInteger(amount) || amount < 50) return notPayable;
  const unavailable = { state: 'unavailable', can_continue: false };
  if (offer.seller_id !== listing.user_id || !['active', 'pending_pickup'].includes(listing.status)) return unavailable;
  const metadata = { type: 'listing_offer_checkout', listing_id: offer.listing_id, offer_id: offer.id };
  const { data, error } = await supabaseAdmin.from('Payment')
    .select('id, payment_type, gig_id, payer_id, payee_id, amount_total, currency, payment_status, stripe_payment_intent_id, stripe_customer_id, metadata')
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
  // Too small for a card (stripeService.cardPays). One that was begun before that was asked goes on.
  if (!payment) return await stripeService.cardPays(offer.seller_id, amount).catch(() => null) === false ? notPayable : { state: 'ready', can_continue: true };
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
      if (intent.status === 'requires_capture') {
        // Stripe holds it, and its notice isn't here yet: written now, so that the page has the checks, the code and the way to cancel from the first moment.
        // Whoever writes it first, the other one finds it done.
        await stripeService.syncPaymentAuthorizationStatus(payment.id).catch(() => logger.info('A held card waits for its notice', { offerId: offer.id }));
        return { ...summary('authorized'), confirm: await confirmFor(amount, offer) };
      }
      // A provider result cannot establish recorded settlement. Wait for the
      // existing webhook before projecting a durable paid state.
      if (['processing', 'succeeded'].includes(intent.status)) return summary('processing');
    } catch (_error) {
      logger.warn('Could not verify listing checkout state', { offerId: offer.id });
    }
    return unavailable;
  }
  if (status === PAYMENT_STATES.AUTHORIZED) return { ...summary('authorized'), confirm: await confirmFor(amount, offer) };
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
// Paying for an accepted offer (POST /api/payments/intent) only holds the buyer's card. The hold is captured when the buyer says they have the
// item, for this offer and this total, and let go when the sale is called off; only Stripe says which. The seller alone never starts a charge:
// they ask the buyer, or say they were paid another way.
//
// One row decides how it ends (docs/product/deal-agent/13-spending-rules.md, section 7): the offer's own `ending`, written by one step in the
// database (end_item_offer) under the item's lock. Exactly one of a confirmation, a cancellation, a sale to somebody else and a clock wins it,
// before Stripe is asked anything. Only the winner asks Stripe, under a key that stays the same for every retry (stripeService). What Stripe says
// is written by a second step (settle_item_ending), for that same ending and no other. While nobody can say, the ending stays as it is and both
// people read "Checking payment"; settleEndings, settleSale and Stripe's own notice (onPaymentEvent) finish it.

const refusal = (status, code, message) => Object.assign(new Error(message), { status, code });
const BEING_HELD = 'Your card is being held for this right now. Look again in a moment.';
const PAYMENT_UNCHECKED = () => refusal(503, 'PAYMENT_CHECK_FAILED', "We couldn't check the buyer's payment. Please try again in a moment.");
const PAYMENT_NOT_READY = () => refusal(409, 'PAYMENT_NOT_READY', "The buyer's card payment hasn't gone through, so this sale isn't complete yet.");
const CONFIRM_TOTAL = (cents) => Object.assign(refusal(409, 'CONFIRM_TOTAL', `Your card is held for ${dollars(cents)}. Look at the total again before you confirm.`), { details: { total_cents: cents } });
// Stripe may have the money, and can't say yet. Read by the seller or the buyer, whoever asked.
const PAYMENT_PENDING = () => refusal(409, 'PAYMENT_PENDING',
  "The card payment for this sale is still going through. The listing stays marked sold meanwhile, and we'll let you know how it ends.");
/** The same refusals, to a buyer who confirmed or canceled themself: it is their own card, and the listing isn't theirs. `nothing`: it is certain that nothing was charged. */
const TO_BUYER = {
  PAYMENT_CHECK_FAILED: ({ nothing }) => `We couldn’t check your card. ${nothing ? 'Nothing was charged. ' : ''}Try again in a moment.`,
  PAYMENT_PENDING: () => 'Your payment is still going through. We’ll let you know how it ends.', PAYMENT_NOT_READY: () => 'Your card payment hasn’t gone through, so this isn’t paid yet.',
};
const toBuyer = (err) => (TO_BUYER[err.code] ? Object.assign(refusal(err.status, err.code, TO_BUYER[err.code](err)), err.details ? { details: err.details } : {}) : err);
// Held, or not approved yet: nothing has been taken.
const UNTAKEN = new Set([PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED, PAYMENT_STATES.AUTHORIZED,
  PAYMENT_STATES.CAPTURE_PENDING]);

/** The buyer's payments for this offer, newest first. Throws (503) when they can't be read. */
async function checkoutPayments(offer) {
  const { data, error } = await supabaseAdmin.from('Payment')
    .select('id, payer_id, payee_id, amount_total, amount_platform_fee, payment_status, stripe_payment_intent_id, metadata, created_at, held_at, captured_at, authorization_expires_at')
    .eq('payment_type', 'gig_payment').is('gig_id', null)
    .contains('metadata', { type: 'listing_offer_checkout', listing_id: offer.listing_id, offer_id: offer.id })
    .order('created_at', { ascending: false }).limit(20);
  if (error) {
    logger.error('Could not read the payments for an offer', { offerId: offer.id, error: error.message });
    throw PAYMENT_UNCHECKED();
  }
  return data || [];
}

/**
 * Which of these offers of one listing had their buyer's card held at some time, by hand or by itself: their ids. What was begun with a held card goes on to its end for its two people,
 * whatever is switched off since: they read it, cancel it, answer, and say that something is wrong. It opens nothing new, and nothing for anybody else.
 */
async function cardHeldAmong(offers) {
  const held = new Set();
  const ids = new Set(offers.map((offer) => offer.id));
  const buyers = [...new Set(offers.map((offer) => offer.buyer_id))];
  // A hundred buyers at a time, as more in one address would be too long for it, and of those every payment, on from the last one.
  for (let i = 0; i < buyers.length; i += 100) {
    for (let last = null, more = true; more;) {
      let query = supabaseAdmin.from('Payment').select('id, offer_id:metadata->>offer_id')
        .eq('payment_type', 'gig_payment').is('gig_id', null).in('payer_id', buyers.slice(i, i + 100))
        .contains('metadata', { type: 'listing_offer_checkout', listing_id: offers[0].listing_id })
        // (One that was held before its time was noted is told by its state.)
        .or(`held_at.not.is.null,payment_status.eq.${PAYMENT_STATES.AUTHORIZED}`).order('id').limit(CARDS_PAGE);
      if (last) query = query.gt('id', last);
      const { data, error } = await query;
      if (error) {
        logger.error('Could not read which cards were held for a listing', { listingId: offers[0].listing_id, error: error.message });
        throw PAYMENT_UNCHECKED();
      }
      for (const one of data) if (ids.has(one.offer_id)) held.add(one.offer_id);
      more = data.length === CARDS_PAGE;
      last = data[data.length - 1]?.id;
    }
  }
  return held;
}
const CARDS_PAGE = 500;

/**
 * Everything this person's own card is held for in the Marketplace now, newest first, and all of it however long ago it was: a hundred at a time, on from the last one. Only where they are
 * still the buyer of the offer, as its page asks too. `description`: as their payment says it.
 */
async function heldCardsOf(userId) {
  const held = [];
  for (let last = null, more = true; more;) {
    let query = supabaseAdmin.from('Payment').select('id, payer_id, amount_total, description, created_at, listing_id:metadata->>listing_id, offer_id:metadata->>offer_id')
      .eq('payer_id', userId).eq('payment_status', PAYMENT_STATES.AUTHORIZED).eq('payment_type', 'gig_payment').is('gig_id', null)
      .contains('metadata', { type: 'listing_offer_checkout' }).order('id').limit(100);
    if (last) query = query.gt('id', last);
    const { data: page, error } = await query;
    const { data: offers, error: offersError } = error || !page.length ? { data: [], error }
      : await supabaseAdmin.from('ListingOffer').select('id, listing_id').in('id', page.map((one) => one.offer_id).filter(Boolean)).eq('buyer_id', userId);
    if (offersError) {
      logger.error('Could not read the held cards of a person', { userId, error: offersError.message });
      throw PAYMENT_UNCHECKED();
    }
    const theirs = new Map(offers.map((offer) => [offer.id, offer.listing_id]));
    held.push(...page.filter((one) => theirs.has(one.offer_id) && theirs.get(one.offer_id) === one.listing_id));
    more = page.length === 100;
    last = page[page.length - 1]?.id;
  }
  return held.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

const isTakenStatus = (status) => invoicePayments().PAID_STATES.has(status) || status === PAYMENT_STATES.DISPUTED;
const isTaken = (payment) => isTakenStatus(payment.payment_status) && !isHoldGoingBack(payment);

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

/**
 * Captures the buyer's hold and answers where the payment stands: taken; not taken (a hold that is gone at Stripe is
 * recorded as gone); or capture_pending, while Stripe may have the money and we can't say. Throws only when nothing was taken.
 */
async function takePayment(payment) {
  try {
    return await invoicePayments().captureAndSettle(payment.id);
  } catch (err) {
    logger.warn('Could not capture a listing payment', { paymentId: payment.id, error: err.message });
  }
  // What it threw doesn't say how far it got; our record and Stripe's do. A capture is recorded as begun before Stripe is asked.
  const intent = await stripeService.retrievePaymentIntent(payment.stripe_payment_intent_id).catch(() => null);
  const { data } = await supabaseAdmin.from('Payment').select('payment_status, captured_at').eq('id', payment.id).maybeSingle();
  const status = isHoldGoingBack(data) ? PAYMENT_STATES.CANCELED : data?.payment_status;
  if (status && !UNTAKEN.has(status)) return status;
  if (intent?.status === 'canceled') {
    await letGo({ ...payment, payment_status: status || payment.payment_status });
    return PAYMENT_STATES.CANCELED;
  }
  if (!status || status === PAYMENT_STATES.CAPTURE_PENDING || intent?.status === 'succeeded') return PAYMENT_STATES.CAPTURE_PENDING;
  throw PAYMENT_UNCHECKED();
}

/**
 * Charges the buyer for a claimed sale with the first of these payments that goes through, and answers it; null when none
 * does. Throws PAYMENT_PENDING while one may have been taken: no other is tried then, so nobody is charged twice.
 */
async function charge(payments) {
  const begun = (p) => (p.payment_status === PAYMENT_STATES.CAPTURE_PENDING ? 0 : 1);
  for (const held of [...payments].sort((a, b) => begun(a) - begun(b))) {
    held.payment_status = await takePayment(held);
    if (isTakenStatus(held.payment_status)) return held;
    if (held.payment_status === PAYMENT_STATES.CAPTURE_PENDING) throw PAYMENT_PENDING();
  }
  return null;
}

const NOT_FOR_SALE = () => refusal(409, 'LISTING_UNAVAILABLE', 'This listing has just been sold or taken down. Reload it to see where it stands.');

/** Whether others find it again. One that Pantopus took down is put away instead (listing_comes_back in the database), and nobody reads that it is back. Unread counts as yes, as the step said. */
async function isOnSale(listingId) {
  const { data } = await supabaseAdmin.from('Listing').select('status').eq('id', listingId).maybeSingle();
  return !data || data.status === 'active';
}

/**
 * An item that is attached to a Home has a place in its inventory cap while it is on sale or held (routes/listings.js). It goes back with the one ending that took
 * the item off: `from` on the offer says what it was just before, so an item that its seller had marked sold already isn't counted off twice.
 */
async function givePlaceBack(offer, context) {
  if (['active', 'pending_pickup'].includes(offer?.ending_note?.from)) await require('./tradeService').givePlacesBack([offer.listing_id], context);
}

/** Asks the one row. `by`: buyer, seller, block, clock or pantopus. Answers what end_item_offer does; throws when the database can't say. */
async function end(offerId, what, { by, actor = null, why = null, more = {} }) {
  const { data, error } = await supabaseAdmin.rpc('end_item_offer', { p_offer_id: offerId, p_what: what, p_by: by, p_actor_id: actor, p_why: why, p_more: more });
  // Let go, and not on sale again: its seller sold it elsewhere, or it is put away.
  if (!error && data?.won && data.back === false && !['charge', 'sell'].includes(what)) await givePlaceBack(data.offer, 'offer_let_go');
  if (!error) return data?.back ? { ...data, back: await isOnSale(data.offer.listing_id) } : data;
  logger.error('A sale could not be decided', { offerId, what, by, error: error.message });
  if (/^(40|55P03|57014)/.test(error.code || '')) throw refusal(503, 'TRY_AGAIN', 'Something else was happening with this sale. Try again.');
  throw by === 'buyer' ? toBuyer(PAYMENT_UNCHECKED()) : PAYMENT_UNCHECKED();
}

/** Writes what Stripe said for the ending it was asked for. Answers { wrote, offer }: the offer as it is now, whoever wrote it, and null when that couldn't be read. A write that fails is tried again by settleEndings. */
async function settleEnding(offerId, at, outcome) {
  const { data, error } = await supabaseAdmin.rpc('settle_item_ending', { p_offer_id: offerId, p_at: at, p_outcome: outcome });
  if (error) logger.error('What became of a payment was not written on its sale', { offerId, outcome, error: error.message });
  return { wrote: Boolean(data?.done), offer: data?.offer || null };
}
/**
 * Stripe has answered a charge. Meanwhile the seller may have said that they still have it: then nothing stays charged, whatever the answer was, and both
 * hear it. Answers true when it went that way.
 */
async function wentBack({ offer }) {
  if (!['letting_go', 'let_go'].includes(offer?.ending) || offer.ending_note?.why !== 'still_have') return false;
  if (offer.ending === 'letting_go') await giveBack(offer);
  const { data: listing } = await supabaseAdmin.from('Listing').select('title, status').eq('id', offer.listing_id).maybeSingle();
  const title = listing?.title || 'your item';
  await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_declined', icon: '↩️', key: `listing-went-back:${offer.id}:buyer`, title: `You don’t pay for ${title}`, body: 'The seller still has it. If your card was charged, all of it goes back to you.' });
  await tellAbout(offer, offer.seller_id, { type: 'listing_offer_declined', icon: '↩️', key: `listing-went-back:${offer.id}:seller`, title: listing?.status === 'active' ? `${title} is back on sale` : `You still have ${title}`, body: listing?.status === 'active' ? 'You still have it, so nobody pays for it.' : 'So nobody pays for it.' });
  return true;
}

/** What the other tap did, for whoever came second. */
function cameSecond(done, { seller }) {
  if (done.ending === 'charging') return refusal(409, 'PAYMENT_PENDING', seller ? 'It’s being paid right now. Don’t hand it over until you see that it’s paid.' : 'It’s being paid already.');
  if (done.status === 'completed') return refusal(409, 'SALE_DONE', seller ? 'This sale is done.' : 'This is done already.');
  const buyer = { letting_go: ' We’re letting go of the hold on your card.', let_go: ' Your card isn’t charged.' }[done.ending] || '';
  return refusal(409, 'CANCELED', seller ? 'Canceled. Don’t hand it over.' : `This purchase was canceled.${buyer}`);
}

/**
 * Lets go of whatever this offer's buyer had begun to pay, once its ending says so, and writes it there when Stripe has confirmed all of it. A
 * payment that was captured for a sale its seller called off is refunded in full. Never throws: what couldn't be done stays on the row as
 * `letting_go`, both read "Checking payment", and settleEndings goes on with it.
 */
async function giveBack({ id, listing_id: listingId, ending = null, ending_at: at = null }) {
  let left = false;
  try {
    for (const payment of await checkoutPayments({ id, listing_id: listingId })) {
      try {
        if (UNTAKEN.has(payment.payment_status)) await letGo(payment);
        else if (payment.payment_status === PAYMENT_STATES.CAPTURED_HOLD && ending !== 'charged') await stripeService.createSmartRefund(payment.id, null, 'requested_by_customer', null, { description: 'Marketplace sale called off' });
      } catch (err) {
        left = true;
        logger.error('A payment for a sale that ended was not given back yet', { offerId: id, paymentId: payment.id, error: err.message });
      }
    }
    // Money that was taken is back when Stripe says that all of it is: a refund that waits, or failed, is looked at again.
    if (!left && ending !== 'charged') left = (await checkoutPayments({ id, listing_id: listingId })).some((payment) => ![PAYMENT_STATES.CANCELED, 'failed', PAYMENT_STATES.REFUNDED_FULL].includes(payment.payment_status));
  } catch { left = true; }
  if (ending === 'letting_go') await settleEnding(id, at, left ? 'unclear' : 'let_go');
  return !left;
}

/** The payments the buyer approved for this offer, to this seller, at its agreed amount. */
const chargeable = (offer, payments) => payments.filter((p) => UNTAKEN.has(p.payment_status) && p.payer_id === offer.buyer_id
  && p.payee_id === offer.seller_id && p.amount_total === Math.round(Number(offer.amount) * 100));

/** Whether the buyer's bank holds the money. One approved a moment ago, only Stripe may know. */
async function isHeld(payment) {
  if (payment.payment_status !== PAYMENT_STATES.AUTHORIZE_PENDING) return [PAYMENT_STATES.AUTHORIZED, PAYMENT_STATES.CAPTURE_PENDING].includes(payment.payment_status);
  const now = await stripeService.syncPaymentAuthorizationStatus(payment.id).catch(() => { throw Object.assign(PAYMENT_UNCHECKED(), { nothing: true }); });
  return [PAYMENT_STATES.AUTHORIZED, PAYMENT_STATES.CAPTURE_PENDING].includes(now?.payment_status) || isTakenStatus(now?.payment_status);
}

/** The seller says the buyer has it: the buyer is asked, once a day at most. */
async function tellToConfirm(offer, cents) {
  const [{ data: listing }, sellerName] = await Promise.all([supabaseAdmin.from('Listing').select('title').eq('id', offer.listing_id).maybeSingle(), getUserName(offer.seller_id, offer.buyer_id)]);
  await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon: '💳', title: `Do you have ${listing?.title || 'it'}?`,
    body: `${sellerName} says you do. Look it over, then confirm: your card is charged ${dollars(cents)}.`, key: `listing-confirm:${offer.id}:${new Date().toISOString().slice(0, 10)}` });
}
/** And the seller reads that they were. Always throws. */
async function askBuyer(offer, cents) {
  await tellToConfirm(offer, cents);
  const buyerName = await getUserName(offer.buyer_id, offer.seller_id);
  throw refusal(409, 'BUYER_CONFIRMS', `We asked ${buyerName} to confirm they have it. Their card is charged ${dollars(cents)} then, and this is marked sold.`);
}

/**
 * Completes an offer's sale: wins the one row, then settles the buyer's card payment. Answers { offer, payment }: `payment` is
 * the captured one, or null when they never started paying in Pantopus (they settled it between them). Throws, with
 * nothing sold and nothing charged, when something else came first or the payment hasn't gone through; PAYMENT_PENDING, with the
 * listing sold and the offer completed, while Stripe may still be taking the money (settleSale finishes it).
 * @param {{ paidAnotherWay?: boolean, bySeller?: boolean, byBuyer?: { total_cents?: number, terms_key?: string }, byCode?: { ok: boolean, for: string } }} [opts]
 *   paidAnotherWay: the seller was paid outside Pantopus, so a hold is let go, never captured. bySeller: it is the seller who marks it done, so
 *   the buyer's own yes is still needed. byBuyer: the buyer says they have it, with the total and the terms they said yes to. byCode: the seller typed
 *   the buyer's code (handover.js). A held card is charged for nobody else
 */
async function sellTo(offer, { paidAnotherWay = false, bySeller = false, byBuyer = null, byCode = null } = {}) {
  const payments = await checkoutPayments(offer);
  let payment = payments.find(isTaken) || null;
  const toCharge = payment || paidAnotherWay ? [] : chargeable(offer, payments);
  // Nobody is charged for something other than they agreed to: a buyer looks at what the seller corrected first.
  if (toCharge.length && await isUnread(offer)) throw ACCEPT_REFUSED.OUTDATED(null, { byBuyer: Boolean(byBuyer) });
  // A hold that ended, or a page that was closed, is no payment: then its seller marks it done as without a card. Their buyer can't, who may have meant the card.
  const none = bySeller && payments.every((one) => [PAYMENT_STATES.CANCELED, 'failed'].includes(one.payment_status));
  if (payments.length && !payment && !paidAnotherWay && !toCharge.length && !none) throw PAYMENT_NOT_READY();
  // A code only ever charges a held card: it never marks anything sold by itself.
  if (byCode && !toCharge.length) throw PAYMENT_NOT_READY();
  if (toCharge.length) {
    let held = false;
    for (const one of toCharge) held = held || await isHeld(one);
    if (!held) throw PAYMENT_NOT_READY();
    const cents = toCharge[0].amount_total;
    if (!byBuyer && !byCode) {
      // "They have it", as soon as that can be so: from then on canceling alone doesn't take the money away.
      if (bySeller) {
        const said = await end(offer.id, 'handed_over', { by: 'seller', actor: offer.seller_id });
        if (said.won === false) throw cameSecond(said, { seller: true });
        if (said.error === 'TOO_EARLY') throw await tooEarly(offer, said.from, { seller: true });
        // To a buyer who canceled a moment ago it is a no: they have it.
        if (said.problem) { await tellProblem(said.offer, said.title); throw refusal(409, 'PROBLEM_OPEN', 'The buyer canceled, and you say they have it. We’re looking at it. Their card stays held.'); }
      }
      await askBuyer(offer, cents);
    }
    if (byBuyer && (byBuyer.total_cents !== cents || (byBuyer.terms_key && byBuyer.terms_key !== termsKey(offer)))) throw CONFIRM_TOTAL(cents);
  } else if ((await unsettledSales(offer.listing_id)).length) throw NOT_FOR_SALE(); // sold to someone whose own card payment is still being settled

  const by = byBuyer ? 'buyer' : bySeller || byCode ? 'seller' : 'pantopus';
  const claim = await end(offer.id, toCharge.length ? 'charge' : 'sell', { by, actor: byBuyer ? offer.buyer_id : by === 'seller' ? offer.seller_id : null, why: paidAnotherWay ? 'paid_another_way' : null,
    more: toCharge.length ? { payments: toCharge.map((one) => one.id), cents: toCharge[0].amount_total, terms_key: termsKey(offer), via: byCode ? 'code' : 'tap', ...(byCode ? { code_ok: byCode.ok, code_for: byCode.for } : {}) } : {} });
  if (claim.error === 'TOO_EARLY') throw await tooEarly(offer, claim.from, { seller: by === 'seller' });
  if (claim.error) throw byCode && CODE_REFUSED[claim.error] ? CODE_REFUSED[claim.error](claim) : (SALE_REFUSED[claim.error] || NOT_FOR_SALE)();
  if (!claim.won) throw cameSecond(claim, { seller: by !== 'buyer' });
  if (toCharge.length) {
    try {
      payment = await charge(toCharge);
      if (!payment) throw PAYMENT_NOT_READY();
    } catch (err) {
      // Nothing was charged: it is reserved again as before, and their yes was for now. Or nobody can say yet, and nobody may try anything else.
      const unclear = err.code === 'PAYMENT_PENDING';
      if (!unclear) err.nothing = true;
      const now = await settleEnding(offer.id, claim.at, unclear ? 'unclear' : 'not_charged');
      await wentBack(now);
      throw err;
    }
    const now = await settleEnding(offer.id, claim.at, 'charged');
    if (await wentBack(now)) throw refusal(409, 'CANCELED', 'The seller still has it, so you don’t pay for it. All of it goes back to you.');
    // "Paid" is only said when the row says so, whoever wrote it.
    if (now.offer?.ending !== 'charged' || now.offer.status !== 'completed') throw PAYMENT_PENDING();
  }
  // One payment for one sale: any other hold of theirs goes, now or with the next run (never charged).
  const { offer: done } = claim;
  if (payment || claim.ending === 'letting_go') await giveBack({ ...done, ending: payment ? 'charged' : claim.ending, ending_at: claim.at });
  await afterSale(done, payment, done.completed_at);
  return { offer: done, payment };
}
/** Before the handover time nobody confirms, by whichever button: so that nobody can be talked into it in advance. */
async function tooEarly(offer, from, { seller }) {
  return Object.assign(refusal(409, 'TOO_EARLY', `That’s possible from ${await untilWords(seller ? offer.seller_id : offer.buyer_id, from, offer)}.`), { details: { from } });
}
const SALE_REFUSED = {
  NOT_FOUND: () => refusal(404, 'OFFER_NOT_FOUND', 'Offer not found'), NOT_FOR_SALE, NO_CARD: PAYMENT_NOT_READY, NOT_OPEN: PAYMENT_PENDING, CHARGED: PAYMENT_PENDING,
  // The payment isn't the one they agreed to any more.
  CHANGED: PAYMENT_NOT_READY,
};
const CODE_REFUSED = {
  CODE_WRONG: ({ left }) => Object.assign(refusal(409, 'CODE_WRONG', `That isn’t the code. ${left === 1 ? 'One try is left' : `${left} tries are left`}.`), { details: { left } }),
  CODE_LOCKED: () => refusal(409, 'CODE_LOCKED', 'Too many wrong codes. The buyer can still confirm on their own phone.'),
  CODE_CLOSED: () => refusal(409, 'CODE_CLOSED', 'There’s no code for this right now. Ask the buyer to open it again, or to confirm on their own phone.'),
  PROBLEM: () => refusal(409, 'PROBLEM_OPEN', 'Something is wrong with this sale, and we’re looking at it. Only the buyer can confirm now.'),
  NO_CARD: PAYMENT_NOT_READY,
};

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
 * @param {{ paidAnotherWay?: boolean }} opts  false: it is the buyer whose card is held, who is asked to confirm (409 BUYER_CONFIRMS). true:
 *   charge nobody. Not said: 409 BUYER_CARD_HELD ({ buyer_name, amount_cents, confirmed }) when a card is held. A buyer who has already
 *   been charged is the sale.
 */
async function sellToPayingBuyer(listingId, { paidAnotherWay } = {}) {
  if (paidAnotherWay === true) return false;
  for (const { offer, payments } of await offersBeingPaid(listingId)) {
    let held = payments.find(isTaken);
    for (const payment of held ? [] : chargeable(offer, payments)) {
      if (await isHeld(payment)) held = payment;
    }
    if (!held) continue;
    if (paidAnotherWay === undefined && !isTaken(held)) {
      const buyerName = await getUserName(offer.buyer_id, offer.seller_id);
      throw Object.assign(refusal(409, 'BUYER_CARD_HELD', `${buyerName}’s card is held for ${dollars(held.amount_total)}. It’s charged when they confirm they have it. If they paid you another way, say so.`),
        { details: { buyer_name: buyerName, amount_cents: held.amount_total, confirmed: false } });
    }
    await sellTo(offer, { bySeller: true });
    return true;
  }
  // Tapped twice: the first tap sold it, and its payment says how that stands.
  if (await settleListingSale(listingId)) return true;
  if (paidAnotherWay === false) throw refusal(409, 'PAYMENT_NOT_READY', "The buyer's card isn't held any more, so nothing was charged.");
  return false;
}

/** offersBeingPaid, or none when they can't be read (logged where they were). */
const openCheckouts = (listingId) => offersBeingPaid(listingId).catch(() => []);

/**
 * The item went to someone else: every other accepted offer whose buyer had begun to pay ends, and what they had begun is given back. Never stops
 * the seller: an ending that is being charged is somebody's sale and stays, and what couldn't be let go is tried again (settleEndings).
 */
async function releaseCheckouts(listingId) {
  for (const { offer } of await openCheckouts(listingId)) {
    try {
      const done = await end(offer.id, 'let_go', { by: 'pantopus', why: 'sold_elsewhere', more: { refund: true } });
      if (!done.won) continue;
      await giveBack({ ...done.offer, ending_at: done.at });
      await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_declined', icon: '↩️', key: `listing-sold-elsewhere:${offer.id}`, title: `${done.title || 'An item'} was sold to someone else`, body: 'Your card isn’t charged for it. If it was held, we’ve released that hold. Your bank may take a few days to show it.' });
    } catch (err) {
      logger.error('A payment for an item that was sold elsewhere was not given back', { listingId, offerId: offer.id, error: err.message });
    }
  }
}

// ─── createOffer ─────────────────────────────────────────────

const isFreeItem = (listing) => Boolean(listing.is_free) || listing.listing_type === 'free_item';

/**
 * Why this item takes no offer of this amount, or null. Something wanted is asked for, not sold. A free one takes "I'm interested",
 * which in every app is an offer without an amount, and no price. One past its end takes nothing, whether or not the job has put it
 * away yet.
 */
function offerRefusal(listing, amount) {
  if (listing.status !== 'active') return refusal(409, 'LISTING_UNAVAILABLE', 'Listing is not accepting offers');
  if (listing.is_wanted || listing.listing_type === 'wanted_request') {
    return refusal(409, 'LISTING_WANTED', 'They’re looking for this, not selling it. Send them a message instead.');
  }
  if (Date.parse(listing.expires_at || '') <= Date.now()) return refusal(409, 'LISTING_ENDED', 'This listing has ended.');
  if (isFreeItem(listing) && Number(amount) > 0) return refusal(400, 'LISTING_FREE', 'This one is free. Say you’re interested, without a price.');
  return null;
}
const duplicateOffer = () => refusal(409, 'OFFER_EXISTS', 'You already have an active offer on this listing');

/**
 * @param {object} [args.terms]  How it changes hands, checked field by field (deals/items/offers.js); `buyer` is then the signed-in person.
 * @param {object} [args.talk]  { id, revision }: the terms two people settled on (deals/items/talk). They come from the record, not from the app.
 * @param {{ id: string, revision: number }} [args.rule]  The search that sends it for its owner (deals/spend/reserve.js). The database asks whether it may, and never changes an offer of theirs.
 */
async function createOffer({ listingId, buyerId, amount, message, terms = null, talk = null, buyer = null, rule = null }) {
  if ((terms || talk) && !(await itemsOn(buyer))) throw OFF.items();
  // 1. Fetch listing and validate
  const { data: listing, error: listingErr } = await supabaseAdmin
    .from('Listing')
    .select(terms || talk ? '*' : 'id, user_id, title, status, active_offer_count, is_wanted, is_free, listing_type, expires_at')
    .eq('id', listingId)
    .single();

  if (listingErr || !listing) {
    const err = new Error('Listing not found');
    err.status = 404;
    throw err;
  }

  const refused = offerRefusal(listing, terms || talk ? null : amount);
  if (refused) throw refused;
  let price = amount != null && !isFreeItem(listing) ? Number(amount) : null;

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

  if (existing && (!talk || rule)) throw duplicateOffer();

  // What the buyer pays is worked out here, delivery included: an app never names two prices.
  const said = talk ? await require('../deals/items/talk/talks').settledFor(buyer, listing, talk) : terms ? await dealItems().built(buyer, listing, terms) : null;
  if (said) price = isFreeItem(listing) && !said.terms.total_cents ? null : said.amount;

  // The offer the seller answered with other terms becomes the one they settled on: still one offer for each buyer and item.
  if (existing) {
    // Sent again after it worked: it says this already.
    const { data: sent } = await supabaseAdmin.from('ListingOffer').select('*').eq('id', existing.id).maybeSingle();
    if (sent?.status === 'pending' && sent.facts_version === said.facts_version && require('../deals/items/talk/packet').isSame(sent.terms, said.terms)) return { offer: sent };
    const { offer: changed, error: changeErr } = await moveOffer(existing.id, 'pending', { amount: price, terms: said.terms, facts_version: said.facts_version, expires_at: said.expires_at, updated_at: new Date().toISOString() }, 'This offer changed. Look at it again.');
    if (changeErr) throw changeErr;
    tellOffered(listing, changed, buyerId, price);
    return { offer: changed };
  }

  // 3. Insert offer
  const { data: offer, error: insertErr } = await supabaseAdmin
    .from('ListingOffer')
    .insert({
      listing_id: listingId,
      buyer_id: buyerId,
      seller_id: listing.user_id,
      amount: price,
      message: message || null,
      status: 'pending',
      expires_at: said?.expires_at || new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
      ...(said ? { terms: said.terms, facts_version: said.facts_version } : {}),
      ...(rule ? { sent_by_rule: rule.id, sent_by_revision: rule.revision } : {}),
    })
    .select('*')
    .single();

  // Two taps at once: the database keeps one open offer for each buyer and item.
  if (insertErr?.code === '23505') throw duplicateOffer();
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
  await tellOffered(listing, offer, buyerId, price);

  return { offer };
}
async function tellOffered(listing, offer, buyerId, price) {
  const buyerName = await getUserName(buyerId, listing.user_id);
  const cents = price == null ? 0 : Math.round(Number(price) * 100);
  // What they'd receive, by the server's own sum. Unread, the notice says the price alone.
  const net = cents ? await stripeService.itemRate(listing.user_id).then((rate) => stripeService.itemFee(cents, rate).you_receive_cents, () => null) : null;
  notificationService.createNotification({
    userId: listing.user_id,
    type: 'listing_offer_received',
    title: price != null ? `New offer on ${listing.title}` : `Someone wants ${listing.title}`,
    body: price != null ? `${buyerName} offered ${dollars(cents)}.${net ? ` You receive ${dollars(net)} after the card fee.` : ''}` : `${buyerName} is interested`,
    icon: '💰',
    link: `/listing/${listing.id}`,
    metadata: { listingId: listing.id, offerId: offer.id },
  }).catch((err) => {
    logger.warn('Offer notification failed (non-blocking)', { error: err.message });
  });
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

  // A counter is the whole price, as the offer is: the delivery in it stays what it was.
  const brings = offer.terms?.delivery_cents || 0;
  if (brings && Math.round(Number(counterAmount) * 100) < brings) {
    throw refusal(400, 'COUNTER_TOO_LOW', `That’s less than the delivery in it, $${(brings / 100).toFixed(2).replace(/\.00$/, '')}. Name the whole price.`);
  }

  // Open for two days, and never past the hour that is part of it.
  const starts = Date.parse(offer.terms?.window?.start);
  if (starts <= Date.now()) throw refusal(409, 'TIME_PASSED', 'The time in this offer has passed. Pass on it, or suggest another one.');

  const { offer: updated, error: updateErr, refused } = await moveOffer(offerId, 'pending', {
    status: 'countered',
    counter_amount: Number(counterAmount),
    counter_message: counterMessage || null,
    responded_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    expires_at: new Date(Math.min(Date.now() + 48 * 60 * 60 * 1000, starts || Infinity)).toISOString(),
  }, 'Only pending offers can be countered');

  if (updateErr) {
    if (!refused) logger.error('Failed to counter offer', { error: updateErr.message, offerId });
    throw updateErr;
  }

  // Notify buyer
  const sellerName = await getUserName(sellerId, offer.buyer_id);
  notificationService.createNotification({
    userId: offer.buyer_id,
    type: 'listing_offer_countered',
    title: 'Counter offer received',
    body: `${sellerName} countered with ${dollars(Math.round(Number(counterAmount) * 100))}`,
    icon: '🔄',
    link: `/listing/${offer.listing_id}`,
    metadata: { listingId: offer.listing_id, offerId },
  }).catch((err) => {
    logger.warn('Counter-offer notification failed (non-blocking)', { error: err.message });
  });

  return { offer: updated };
}

// ─── acceptOffer ─────────────────────────────────────────────

const OPEN_FOR_YES = ['pending', 'countered'];

const ACCEPT_REFUSED = {
  NOT_FOUND: () => refusal(404, 'OFFER_NOT_FOUND', 'Offer not found'),
  // Said to whoever can't say yes now: a counter is the buyer's to answer, anything else the seller's.
  // One that is over, or went to someone else a moment ago, is nobody's to accept any more.
  NOT_YOURS: (status) => (!['pending', 'countered'].includes(status) ? refusal(409, 'OFFER_OVER', ['accepted', 'completed'].includes(status) ? 'This offer has been accepted already.' : 'This offer isn’t open any more.')
    : refusal(403, 'NOT_YOURS_TO_ACCEPT', status === 'countered' ? 'Only the buyer can accept a counter-offer' : 'Only the seller can accept a pending offer')),
  EXPIRED: () => refusal(409, 'OFFER_EXPIRED', 'This offer has expired'),
  UNAVAILABLE: () => refusal(409, 'LISTING_UNAVAILABLE', 'Listing is no longer available'),
  OUTDATED: (_status, { byBuyer }) => refusal(409, 'OFFER_OUTDATED', byBuyer ? 'The seller corrected something about this item. Look at it first.' : 'You corrected something after this offer. They have to look at it first.'),
  CHANGED: () => refusal(409, 'LISTING_CHANGED', 'This listing changed a moment ago. Look at it again.'),
  OFFER_CHANGED: () => refusal(409, 'OFFER_CHANGED', 'This offer changed since you opened it. Look at it again.'),
  BUSY: () => refusal(409, 'TRY_AGAIN', 'Something else was happening with this offer. Try again in a moment.'),
};

/** Whether the money of this sale is on its way back, and the bank hasn't said that it is there. */
async function isGoingBack(offer) {
  if (!offer.sale_payment_id) return false;
  const { data, error } = await supabaseAdmin.from('Payment').select('payment_status').eq('id', offer.sale_payment_id).maybeSingle();
  if (error) throw PAYMENT_UNCHECKED();
  return data?.payment_status === PAYMENT_STATES.REFUND_PENDING;
}

/** Whether the seller corrected something about this item that the offer's buyer hasn't looked at yet. */
async function isUnread(offer) {
  // (One that a card is held for keeps this for good, whatever is switched off since.)
  if (offer.facts_version == null || !(await itemsOn(offer.seller_id) || (await cardHeldAmong([offer])).size)) return false;
  const { data: listing, error } = await supabaseAdmin.from('Listing').select('item_facts, handoff, condition, price, is_free, facts_version, facts_changed').eq('id', offer.listing_id).maybeSingle();
  if (error) throw PAYMENT_UNCHECKED();
  return Boolean(listing) && itemFacts().isOutdated(listing, offer);
}

/**
 * An offer that a buyer's search sent, whose permission has ended (deals/spend): the database refuses the yes, since nothing would be held for it. It is taken back
 * now if it wasn't yet, and reads as any offer that is.
 */
async function orTakenBack(answer, offer) {
  // Its permission's row was taken for a whole second (guard_rule_offer): nothing was accepted.
  if (answer.error?.message?.includes('RULE_OFFER_BUSY')) return { data: { error: 'BUSY' }, error: null };
  if (!answer.error?.message?.includes('RULE_OFFER_TAKEN_BACK')) return answer;
  const { error } = await supabaseAdmin.rpc('take_back_rule_offers', { p_rule_id: offer.sent_by_rule });
  if (error) logger.warn('deals.offer_not_taken_back', { offerId: offer.id, error: error.message });
  return { data: { error: 'NOT_YOURS', status: 'withdrawn' }, error: null };
}

/** The database's yes. An offer that knew the item's facts is only taken while they are still so, asked again under the item's lock. */
async function sayYes(offer, userId, bound) {
  // `bound`: they said which offer they read, so it is taken only while it is that one, asked again under its lock.
  const same = bound ? { p_facts_version: null, p_offer_updated_at: offer.updated_at } : {};
  const yes = async (more = {}) => orTakenBack(await supabaseAdmin.rpc('accept_listing_offer', { p_offer_id: offer.id, p_actor_id: userId, ...same, ...more }), offer);
  if (offer.facts_version == null || !(await itemsOn(userId))) return yes();
  for (let round = 0; ; round += 1) {
    const { data: listing, error } = await supabaseAdmin.from('Listing').select('item_facts, handoff, condition, price, is_free, facts_version, facts_changed').eq('id', offer.listing_id).maybeSingle();
    if (error) return { error };
    if (listing && itemFacts().isOutdated(listing, offer)) return { data: { error: 'OUTDATED' } };
    const done = await yes({ p_facts_version: listing?.facts_version ?? 1 });
    // Changed in the same moment: only what people should know stops a yes, so it is read once more.
    if (done.error || done.data?.error !== 'CHANGED' || round >= 2) return done;
  }
}

/** Tells these buyers that the item went to someone else, and lets go of whatever one of them had begun to pay. */
async function letOthersGo(listingId, title, declined) {
  for (const one of declined) {
    notificationService.createNotification({
      userId: one.buyer_id,
      type: 'listing_offer_declined',
      title: 'Offer declined',
      body: `Your offer on ${title} was declined`,
      icon: '❌',
      link: `/listing/${listingId}`,
      metadata: { listingId, offerId: one.id },
    }).catch((err) => {
      logger.warn('Decline notification failed (non-blocking)', { error: err.message });
    });
  }
  for (const one of declined.filter((it) => it.was === 'accepted')) await giveBack({ id: one.id, listing_id: listingId });
}

/**
 * The seller's yes to an offer that waits, or the buyer's to a counter. The database does all of it at once (accept_listing_offer): the
 * item is held, this offer accepted and every other one declined, or nothing is. Two at once can't both win. `termsKey`: the offer as they read
 * it (`view.terms_key`): a discussion may have made another one of it since. An older app names none.
 */
async function acceptOffer({ offerId, userId, termsKey: read = null }) {
  const offer = await fetchOffer(offerId);
  if (![offer.seller_id, offer.buyer_id].includes(userId)) throw ACCEPT_REFUSED.NOT_YOURS(offer.status);
  await assertListingInteractionAllowed(offer.seller_id, offer.buyer_id);

  if (read && read !== termsKey(offer) && OPEN_FOR_YES.includes(offer.status)) throw ACCEPT_REFUSED.OFFER_CHANGED();
  const { data: done, error } = await sayYes(offer, userId, Boolean(read));
  if (error) {
    logger.error('Failed to accept offer', { error: error.message, offerId });
    throw error;
  }
  if (done.error) throw (ACCEPT_REFUSED[done.error] || ACCEPT_REFUSED.UNAVAILABLE)(done.status, { byBuyer: userId === offer.buyer_id });
  // The same yes again: it did all of this the first time. If the server stopped before anyone was told, they are now.
  if (done.reused) {
    await tellAcceptedIfUntold(done.offer, done.title).catch((err) => logger.warn('A yes was not told again', { offerId, error: err.message }));
    return { offer: done.offer };
  }
  await afterYes(offer, done);
  return { offer: done.offer };
}

/**
 * The seller's yes, said by the instruction they confirmed (services/deals/items/auto.js): the same yes, with every term asked again by the database.
 * Answers { offer }, or { error } when something came first or it isn't covered.
 */
async function acceptByRule({ offer, rule, factsVersion }) {
  const { data: done, error } = await orTakenBack(await supabaseAdmin.rpc('accept_listing_offer_by_rule', {
    p_offer_id: offer.id, p_offer_updated_at: offer.updated_at, p_rule_id: rule.id, p_rule_revision: rule.revision, p_facts_version: factsVersion,
  }), offer);
  if (error) throw error;
  if (done.error) return { error: done.error };
  await afterYes(offer, done);
  return { offer: done.offer };
}

/** Until when the buyer reserves it with their card: the agreed time while that is ahead, and else the end of the reservation. */
function payBefore(offer) {
  const starts = Date.parse(offer.terms?.window?.start);
  return starts > Date.now() && starts < Date.parse(offer.accepted_until) ? new Date(starts).toISOString() : offer.accepted_until;
}

/** What the buyer does next, in the notice of the yes: for an offer with terms the step that the page names too (deals/items/reserve.js), by the same time. */
async function nextStep(offer) {
  const cents = Math.round(Number(offer.amount) * 100);
  if (!offer.terms || !(cents > 0)) return ` It’s reserved for you until ${await untilWords(offer.buyer_id, offer.accepted_until, offer)}.`;
  // No hold can come for so little (stripeService.cardPays): nobody is sent to a button that isn't there.
  if (await stripeService.cardPays(offer.seller_id, cents).catch(() => null) === false) return ` It’s reserved for you until ${await untilWords(offer.buyer_id, offer.accepted_until, offer)}. It’s too small to pay by card: agree with the seller on cash or another way.`;
  return ` Payment needed: hold ${dollars(cents)} on your card before ${await untilWords(offer.buyer_id, payBefore(offer), offer)}. You’re charged only when you confirm that you have it.`;
}

/** After a yes, whoever said it: everyone else is let go and told, and the other one hears it. */
async function afterYes(offer, done) {
  const offerId = offer.id;
  const title = done.title || 'a listing';
  await letOthersGo(offer.listing_id, title, done.declined);
  const byBuyer = done.by === 'buyer';
  // Where the buyer let Pantopus hold their card, they hear what became of that instead (deals/spend/hold.js).
  const holds = !byBuyer && done.offer.sent_by_rule ? require('../deals/spend/hold') : null;
  if (holds && await holds.mayHold(done.offer).catch(() => false)) {
    holds.afterYes(done.offer);
    require('../deals/household').heardYes(offer.buyer_id);
    return;
  }
  const buyerName = byBuyer ? await getUserName(offer.buyer_id, offer.seller_id) : null;
  // To the buyer, whose move it is now, also how long it is theirs.
  const held = byBuyer || !done.offer.accepted_until ? '' : await nextStep(done.offer);
  notificationService.createNotification({
    userId: byBuyer ? offer.seller_id : offer.buyer_id,
    type: 'listing_offer_accepted',
    title: byBuyer ? 'Counter offer accepted!' : 'Offer accepted!',
    body: byBuyer ? `${buyerName} accepted your counter offer${offer.counter_amount != null ? ` (${dollars(Math.round(Number(offer.counter_amount) * 100))})` : ''} on ${title}` : `Your offer on ${title} was accepted.${held}`,
    icon: '✅',
    link: `/listing/${offer.listing_id}`,
    metadata: { listingId: offer.listing_id, offerId },
  }).catch((err) => {
    logger.warn('Accept notification failed (non-blocking)', { error: err.message });
  });
  // Whoever at the buyer's home joined the search it came from (services/deals/household.js); without that switch, nobody.
  require('../deals/household').heardYes(offer.buyer_id);
}

/** The buyer's notice of a yes that was written just before the server stopped. Nothing when they have it, or when the offer isn't accepted any more. */
async function tellAcceptedIfUntold(offer, title) {
  if (offer.status !== 'accepted') return;
  // Paid already, or being paid: they know of it, whatever that notice was called (deals/spend/hold.js).
  if (offer.sent_by_rule && await require('../deals/spend/hold').isBegun(offer)) return;
  if ((await checkoutPayments(offer)).some((payment) => ![PAYMENT_STATES.CANCELED, 'failed'].includes(payment.payment_status))) return;
  const { data, error } = await supabaseAdmin.from('Notification').select('id').eq('user_id', offer.buyer_id).eq('type', 'listing_offer_accepted').eq('metadata->>offerId', offer.id).limit(1);
  if (error) throw new Error(`Notices read failed: ${error.message}`);
  if (data.length) return;
  // Who was declined by that yes, in the same step: they heard nothing either.
  const { data: declined, error: declinedError } = await supabaseAdmin.from('ListingOffer').select('id, buyer_id, status').eq('listing_id', offer.listing_id).eq('status', 'declined')
    .gte('responded_at', offer.responded_at).lte('responded_at', new Date(Date.parse(offer.responded_at) + 1000).toISOString()).limit(500);
  if (declinedError) throw new Error(`Declined offers read failed: ${declinedError.message}`);
  await afterYes(offer, { offer, title, by: 'seller', declined: declined.map((one) => ({ id: one.id, buyer_id: one.buyer_id, was: 'pending' })) });
}

// ─── takeListingBack ─────────────────────────────────────────

/**
 * The seller puts an item back on sale, or away, marks it sold themself, or is about to delete it: `to` is active, archived, draft, sold or gone. An
 * offer that was accepted for it ends in the same step (take_listing_back), so nobody can pay for an item that someone else can have. Its buyer is
 * told, and what they had begun to pay is let go. An accepted trade that it is part of ends in that step too, and its other side is told. Answers { listing }, or null when the item isn't `from` any more. Throws PAYMENT_PENDING while a
 * buyer's card is being charged for it: that comes first.
 */
async function takeListingBack({ listingId, sellerId, from, to }) {
  const { data: done, error } = await supabaseAdmin.rpc('take_listing_back', { p_listing_id: listingId, p_seller_id: sellerId, p_from: from, p_to: to });
  if (error) {
    logger.error('Failed to take a listing back', { error: error.message, listingId, to });
    throw error;
  }
  if (done.error === 'CHARGING') throw PAYMENT_PENDING();
  if (done.error) return null;
  const title = done.title || 'an item';
  for (const one of done.ended) {
    await giveBack({ id: one.id, listing_id: listingId, ending: one.ending, ending_at: one.at });
    // Marked sold: it may have been to this very buyer, for cash. Only what became of their card is news.
    await tellAbout({ id: one.id, listing_id: listingId }, one.buyer_id, to === 'sold' ? { type: 'listing_offer_declined', icon: '↩️', title: `${title} was marked sold`, body: 'Your card isn’t charged for it. If it was held, we’ve released that hold. Your bank may take a few days to show it.' }
      : { type: 'listing_offer_declined', icon: '↩️', title: to === 'active' ? `${title} is back on sale` : `${title} isn’t for sale any more`, body: 'The seller took it back, so your accepted offer has ended. If your card was held for it, we’ve released that hold. Your bank may take a few days to show it.' });
  }
  for (const trade of done.trades || []) await require('./tradeService').tellCalledOff(trade, sellerId, to === 'sold' ? title : null);
  return { listing: done.listing };
}

// ─── reviewOffer ─────────────────────────────────────────────

const REVIEW_REFUSED = {
  NOT_FOUND: () => refusal(404, 'OFFER_NOT_FOUND', 'Offer not found'),
  CHANGED: () => ACCEPT_REFUSED.CHANGED(),
  NOT_OPEN: () => refusal(409, 'OFFER_OVER', 'This offer isn’t open any more.'),
  NOT_OUTDATED: () => refusal(409, 'NOTHING_CHANGED', 'Nothing about this item changed since your offer was accepted. Message the seller if you can’t take it.'),
};
/**
 * The seller corrected something: the buyer keeps their offer as it is, or leaves one that was accepted already, and the item is on sale
 * again (review_listing_offer). `factsVersion`: what the buyer read; a newer one is read first.
 */
async function reviewOffer({ offerId, buyerId, factsVersion, keep }) {
  const { data: done, error } = await supabaseAdmin.rpc('review_listing_offer', { p_offer_id: offerId, p_buyer_id: buyerId, p_facts_version: factsVersion, p_keep: keep });
  if (error) {
    logger.error('Failed to review offer', { error: error.message, offerId });
    throw error;
  }
  if (done.error) throw (REVIEW_REFUSED[done.error] || REVIEW_REFUSED.NOT_OPEN)();
  if (done.problem) await tellProblem(done.offer, done.title, done);
  if (done.asked) await askSeller(done);
  if (done.left) {
    await giveBack(done.offer);
    const back = done.back && await isOnSale(done.offer.listing_id);
    await tellAbout(done.offer, done.offer.seller_id, { type: 'listing_offer_declined', icon: '↩️', title: `${await getUserName(buyerId, done.offer.seller_id)} withdrew their offer`, body: `${done.title} changed after you accepted it.${back ? ' It’s on sale again.' : ''}` });
  }
  return { offer: done.offer };
}

/**
 * Either side cancels an item that is held for its buyer, for free (end_item_offer): it is on sale again, a hold on the card goes, and the other one
 * hears it. With a card held, a reason is needed after thirty minutes. From the handover time on a buyer's cancel asks the seller first whether they still
 * have it, and once the seller says that the buyer has it, a person looks. Answers { offer, asked, problem }.
 */
async function cancelOffer({ offerId, userId, reason = null }) {
  const offer = await fetchOffer(offerId);
  return offer.buyer_id === userId ? cancelFor(offer, { userId, reason }).catch((err) => { throw toBuyer(err); }) : cancelFor(offer, { userId, reason });
}
async function cancelFor(offer, { userId, reason }) {
  const offerId = offer.id;
  const side = offer.buyer_id === userId ? 'buyer' : offer.seller_id === userId ? 'seller' : null;
  if (!side) throw refusal(404, 'OFFER_NOT_FOUND', 'Offer not found');
  // From a list: the ones the other side reads, and the private ones, which nobody but Pantopus does (handover.js).
  if (reason && !require('./handover').REASON_KEYS[side].includes(reason)) throw refusal(400, 'REASON_UNKNOWN', 'Choose one of the reasons.');
  const done = await end(offerId, 'let_go', { by: side, actor: userId, why: reason });
  if (done.error === 'REASON') throw refusal(409, 'REASON_NEEDED', 'Say why you’re canceling.');
  if (done.error === 'CHARGED') throw refusal(409, 'ALREADY_CHARGED', side === 'buyer' ? 'Your card was charged for this, or is being charged right now. Message the seller about giving it back.' : 'It was paid already, or is being paid right now.');
  if (done.error) throw refusal(409, 'OFFER_OVER', 'This offer isn’t open any more.');
  if (!done.won) {
    // The same tap again: it did all of this the first time. A hold that couldn't be let go then is tried again.
    if (!done.mine || done.what !== 'let_go') throw done.status === 'completed' ? refusal(409, 'ALREADY_CHARGED', done.ending === 'charging' ? 'It’s being paid already.' : 'This sale is done already.') : cameSecond(done, { seller: side === 'seller' });
    if (done.ending === 'letting_go') await giveBack(done.offer);
    return { offer: done.offer };
  }
  if (done.problem) { await tellProblem(done.offer, done.title, done); return { offer: done.offer, problem: true }; }
  if (done.asked) { await askSeller(done); return { offer: done.offer, asked: true }; }
  await tellCanceled({ ...done, released: await giveBack(done.offer) }, { by: side });
  return { offer: done.offer };
}

/** "Do you still have it?": the hold goes with the seller's yes, or a day after the agreed time without an answer. */
async function askSeller({ offer, title: item, again = false }) {
  if (again) return;
  const title = item || 'your item';
  const { by, why, at } = offer.handover.cancel;
  const left = by === 'buyer' ? require('./handover').leftLine(await getUserName(offer.buyer_id, offer.seller_id), why) : null;
  await tellAbout(offer, offer.seller_id, { type: 'listing_offer_confirm', icon: '❓', key: `listing-still-have:${offer.id}:${at}`, title: `Do you still have ${title}?`, body: `${left ? `${left.did}. “${left.said}”` : 'This was canceled.'} Tell us, so that we can release the hold on their card. Don’t hand it over.` });
}

const HOLD_GOES = (released) => (released ? ' We’ve released the hold on it. Your bank may take a few days to show it.' : ' We’re checking that the hold on it is gone.');
/** "This was canceled.", for one of the two: after a block, without a reason and after a private one alike, to the letter, so that none can be told from another. `released`: whether the bank said that the hold is gone; until then the page says the same as this. */
async function tellOver({ offer, title: item, back = false, held = false, released = true }, side, { heading = null, why = null } = {}) {
  const title = item || 'your item';
  const card = `Your card isn’t charged.${held ? HOLD_GOES(released) : ''}`;
  await tellAbout(offer, side === 'seller' ? offer.seller_id : offer.buyer_id, { type: 'listing_offer_declined', icon: '↩️', key: `listing-canceled:${offer.id}:${side}`, title: heading || `Canceled: ${title}`,
    body: `${why ? `“${why}” ` : 'This was canceled. '}${side === 'seller' ? `Don’t hand it over.${back ? ' It’s back on sale.' : ''}` : card}` });
}
/** The other side of a cancellation hears it, with the reason that was given for them and never that it was late. */
async function tellCanceled(done, { by }) {
  const { offer, title: item } = done;
  const left = require('./handover').leftLine(await getUserName(...(by === 'buyer' ? [offer.buyer_id, offer.seller_id] : [offer.seller_id, offer.buyer_id])), offer.ending_note?.why);
  await tellOver(done, by === 'buyer' ? 'seller' : 'buyer', left ? { heading: `${left.did}: ${item || 'your item'}`, why: left.said } : {});
}

/** The seller still has it: what the buyer asked for is done now, and they hear it. A block's other side reads only that it was canceled. */
async function tellLetGo({ offer, title: item }) {
  const title = item || 'your item';
  await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_declined', icon: '↩️', key: `listing-canceled:${offer.id}:buyer`, title: `Canceled: ${title}`, body: 'This was canceled. Your card isn’t charged.' });
}

/** "Something is wrong", and nobody's word decides it: both hear that nothing is charged meanwhile, and so do we. */
async function tellProblem(offer, item, { again = false } = {}) {
  if (again) return;
  const title = item || 'the item';
  const { at = '', what = null } = offer.handover?.problem || {};
  const silent = what === 'no_answer';
  // They said that they have it, and the charge didn't go through.
  const uncharged = what === 'not_charged';
  // After the charge the money is there, and only waits: the page never says then that nothing was charged.
  const after = Boolean(offer.handover?.problem?.after);
  const checking = offer.ending === 'charging';
  await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon: '⚠️', key: `listing-problem:${offer.id}:${at}:buyer`, title: silent ? `Do you have ${title}?` : `We’re looking at it: ${title}`, body: checking ? 'You said that you don’t have it. We’re still checking whether your card was charged, and somebody looks at it.' : silent ? 'The seller says you do, and you haven’t answered. If you have it, confirm. If not, or if something is wrong, tell us. Your card isn’t charged meanwhile.' : after ? 'The seller’s money waits until somebody has looked at it.' : uncharged ? 'You said that you have it, and your card wasn’t charged. Your card stays held. You can still confirm it once more: it’s charged then.' : 'Your card stays held and isn’t charged meanwhile. If it’s solved, you can still confirm.' });
  await tellAbout(offer, offer.seller_id, { type: 'listing_offer_confirm', icon: '⚠️', key: `listing-problem:${offer.id}:${at}:seller`, title: silent ? `${await getUserName(offer.buyer_id, offer.seller_id)} hasn’t answered: ${title}` : require('./handover').buyerSaysSo(offer.handover?.problem) ? `The buyer says something is wrong: ${title}` : `We’re looking at it: ${title}`, body: checking ? 'They say that they don’t have it. We’re still checking the payment, and somebody looks at it.' : after ? 'Your money for it waits until somebody has looked at it.' : uncharged ? 'You haven’t been paid. The buyer said that they have it, and the payment didn’t go through. Their card stays held while we look at it.' : 'You haven’t been paid. Their card stays held while we look at it. If you still have it, don’t hand it over.' });
  await require('../alertingService').sendAlert({ severity: 'critical', title: 'A Marketplace handover needs a person', message: silent ? 'A seller says that an item was handed over, and its buyer hasn’t answered for a day. Their card is held.' : uncharged ? 'A buyer said that they have an item, and the charge didn’t go through. Their card is held, and the seller isn’t paid.' : 'A buyer said that something is wrong while their card is held.', metadata: { offerId: offer.id, listingId: offer.listing_id, what }, dedup_key: `listing-problem:${offer.id}:${at}` }).catch((err) => logger.error('Nobody was told of a handover problem', { offerId: offer.id, error: err.message }));
  // And whoever looks at it, with the page where they do (handoverProblems.js).
  await require('../adminAlerts').notifyHandoverProblem({ offerId: offer.id, stage: 'new' }).catch((err) => logger.error('No admin was told of a handover problem', { offerId: offer.id, error: err.message }));
}

const isBlockedPair = (a, b) => require('../blockService').isBlocked(a, b);
/** One of two people blocked the other: a card held between them is let go at once. The other one reads only that it was canceled. */
async function letGoBetween(first, second) {
  // A helper that was reserved for the other one is let go first (deals/reserve.js), whatever becomes of the sales.
  await require('../deals/reserve').letGoBlocked({ between: [first, second] }).catch((err) => logger.error('A reservation between two people stays after a block', { error: err.message }));
  // What the two booked on request (a thing sold, rented, lent or given away).
  await require('../dispatch/goods/handoff').endBetween(first, second).catch((err) => logger.error('A pickup between two people stays after a block', { error: err.message }));
  // A favor or paid help the two booked.
  await require('../dispatch/lifecycle').endBetween(first, second).catch((err) => logger.error('Help between two people stays after a block', { error: err.message }));
  for (let after = null; ;) {
    let query = supabaseAdmin.from('ListingOffer').select('*').eq('status', 'accepted').is('ending', null).or(`and(buyer_id.eq.${first},seller_id.eq.${second}),and(buyer_id.eq.${second},seller_id.eq.${first})`).order('id').limit(100);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error(`Accepted offers read failed: ${error.message}`);
    for (const offer of data) await letGoForBlock(offer);
    if (data.length < 100) return;
    after = data[data.length - 1].id;
  }
}
async function letGoForBlock(offer) {
  // Without a card what they agreed ends as well: they can't write to each other any more, and the buyer had a button to pay. An offer from before a yes had an end stays.
  if (!offer.accepted_until && !(await checkoutPayments(offer)).some((payment) => UNTAKEN.has(payment.payment_status))) return;
  const done = await end(offer.id, 'let_go', { by: 'block', why: 'blocked' });
  if (!done.won) return;
  if (done.problem) { await tellProblem(done.offer, done.title, done); return; }
  if (done.asked) { await askSeller(done); return; }
  const over = { ...done, released: await giveBack(done.offer) };
  await tellOver(over, 'buyer');
  await tellOver(over, 'seller');
}

/** Somebody at Pantopus gives a held card back (admin refund of a payment that wasn't charged): the row first. Throws when something else came first. */
async function letGoByPantopus(payment, actorId) {
  if (payment?.metadata?.type !== 'listing_offer_checkout' || !UNTAKEN.has(payment.payment_status)) return null;
  const done = await end(payment.metadata.offer_id, 'let_go', { by: 'pantopus', actor: actorId, why: 'pantopus' });
  if (done.error === 'NOT_FOUND') return null;
  if (done.error) throw PAYMENT_PENDING();
  if (!done.won && done.ending !== 'letting_go') { if (done.status === 'completed') throw cameSecond(done, { seller: false }); return null; }
  const settled = await giveBack(done.offer);
  if (done.won) {
    const title = done.title || 'your item';
    await tellAbout(done.offer, done.offer.buyer_id, { type: 'listing_offer_declined', icon: '↩️', key: `listing-canceled:${done.offer.id}:buyer`, title: `Canceled: ${title}`, body: 'Pantopus canceled this. Your card isn’t charged.' });
    await tellAbout(done.offer, done.offer.seller_id, { type: 'listing_offer_declined', icon: '↩️', key: `listing-canceled:${done.offer.id}:seller`, title: `Canceled: ${title}`, body: 'Pantopus canceled this. You haven’t been paid. Don’t hand it over.' });
  }
  return { settled };
}

// ─── declineOffer ────────────────────────────────────────────

/** `gone`: it is let go because the item isn't for sale any more, and its page is closed. */
async function declineOffer({ offerId, sellerId, gone = false }) {
  const offer = await fetchOffer(offerId);

  if (offer.seller_id !== sellerId) {
    const err = new Error('Only the seller can decline this offer');
    err.status = 403;
    throw err;
  }

  if (offer.status !== 'pending' && offer.status !== 'countered') {
    throw refusal(409, 'OFFER_OVER', 'This offer isn’t open any more.');
  }

  const { offer: updated, error: updateErr, refused } = await moveOffer(offerId, offer.status, {
    status: 'declined',
    responded_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, 'This offer isn’t open any more.');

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
    title: gone ? `${listingData?.title || 'An item'} isn’t for sale any more` : 'Offer declined',
    body: gone ? 'The seller took it back, so your offer has ended.' : `Your offer on ${listingData?.title || 'a listing'} was declined`,
    icon: gone ? '↩️' : '❌',
    ...(gone ? {} : { link: `/listing/${offer.listing_id}` }),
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
    throw refusal(409, 'OFFER_OVER', 'This offer isn’t open any more.');
  }

  const { offer: updated, error: updateErr, refused } = await moveOffer(offerId, offer.status, {
    status: 'withdrawn',
    updated_at: new Date().toISOString(),
  }, 'This offer isn’t open any more.');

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

async function completeTransaction({ offerId, completedBy, ...said }) {
  const offer = await fetchOffer(offerId);
  return offer.buyer_id === completedBy ? completeFor(offer, { completedBy, ...said }).catch((err) => { throw toBuyer(err); }) : completeFor(offer, { completedBy, ...said });
}
async function completeFor(offer, { completedBy, paidAnotherWay = false, totalCents = null, termsKey: key = null }) {
  const offerId = offer.id;

  if (offer.buyer_id !== completedBy && offer.seller_id !== completedBy) {
    const err = new Error('Only the buyer or seller can complete this transaction');
    err.status = 403;
    throw err;
  }
  if (paidAnotherWay && offer.seller_id !== completedBy) {
    throw refusal(403, 'SELLER_ONLY', 'Only the seller can say they were paid another way.');
  }

  const answer = (done, payment) => ({ offer: done, payment: payment ? { state: 'captured', amount_cents: payment.amount_total } : null });
  if (offer.status !== 'accepted') {
    // Completed already, and tapped again while its card payment was still going through.
    const settled = offer.status === 'completed' && await settleListingSale(offer.listing_id, { offerId, paidAnotherWay });
    if (settled) return answer(offer, settled);
    if (offer.ending && offer.status !== 'completed') throw cameSecond({ ...offer }, { seller: offer.seller_id === completedBy });
    const err = new Error('Only accepted offers can be completed');
    err.status = 409;
    throw err;
  }

  // Completing marks the seller's listing sold and asks both people for a review. A buyer whose card is held can always pay for what they have, also
  // when one of the two blocked the other since: else a block would keep the thing and the money.
  const holds = offer.buyer_id === completedBy && (await checkoutPayments(offer)).some((payment) => payment.payment_status === PAYMENT_STATES.AUTHORIZED);
  if (!holds) await assertListingInteractionAllowed(offer.buyer_id, offer.seller_id);
  // Pantopus asks the bank for this very one right now, as its buyer allowed. In a moment a card is held for it, and then their yes is about that one: so nobody ends it by hand beside it. (In the
  // same instant only one of the two can win: end_item_offer.)
  if (!holds && offer.buyer_id === completedBy && offer.sent_by_revision != null && (await require('../deals/spend/hold').askedAmong([offer.id])).has(offer.id)) throw refusal(409, 'BEING_HELD', BEING_HELD);

  const bySeller = offer.seller_id === completedBy;
  const { offer: completed, payment } = await sellTo(offer, { paidAnotherWay, bySeller, byBuyer: bySeller ? null : { total_cents: totalCents, terms_key: key } });
  return answer(completed, payment);
}

/**
 * Adds these fields to a payment's metadata, until it says its sale is done. Answers 'saved', 'done' when it says so already
 * (another caller finished the sale first), or null when it couldn't be saved.
 */
async function noteOnPayment(paymentId, fields) {
  let error = { message: 'changed again and again' };
  for (let round = 0; round < 4; round += 1) {
    const { data, error: readErr } = await supabaseAdmin.from('Payment').select('metadata, updated_at').eq('id', paymentId).maybeSingle();
    if (readErr || !data) { error = readErr || { message: 'unread' }; break; }
    if (data.metadata?.sale_completed_at) return 'done';
    // Only onto what was read: the buyer's yes is written there too, by the one step (end_item_offer).
    const { data: saved, error: saveErr } = await supabaseAdmin.from('Payment').update({ metadata: { ...data.metadata, ...fields } }).eq('id', paymentId).eq('updated_at', data.updated_at).select('id');
    if (saveErr) { error = saveErr; break; }
    if (saved?.length) return 'saved';
  }
  logger.warn('A sale was not noted on its payment', { paymentId, note: Object.keys(fields)[0], error: error.message });
  return null;
}

/**
 * Notes on the captured payment that its sale is done, so it is paid out (processPendingTransfers) even if the seller later
 * deletes the listing, and its offer with it. Answers as noteOnPayment does: until it is noted the completed offer itself
 * says so, the listing can't be deleted (keepSales), and settleUnfinishedSales finishes it.
 */
const noteSaleOnPayment = (paymentId, at) => noteOnPayment(paymentId, { sale_completed_at: at });

/** This listing's (or every) payments for an offer that don't say yet that their sale is done. Throws when unread. */
async function unnotedPayments(statuses, { listingId = null, before = null, claimedAfter = null } = {}) {
  const all = [];
  // To the end, by id: every card that is held right now is among them, and a sale that stopped half way may be behind hundreds of those.
  for (let after = null; ;) {
    const page = await unnotedPage(statuses, { listingId, before, claimedAfter, after });
    all.push(...page);
    if (page.length < UNNOTED_PAGE) return all.sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at));
    after = page[page.length - 1].id;
  }
}
const UNNOTED_PAGE = 200;
async function unnotedPage(statuses, { listingId, before, claimedAfter, after }) {
  let query = supabaseAdmin.from('Payment').select('id, payment_status, metadata, updated_at')
    .eq('payment_type', 'gig_payment').is('gig_id', null).in('payment_status', statuses)
    .contains('metadata', { type: 'listing_offer_checkout', ...(listingId ? { listing_id: listingId } : {}) })
    .is('metadata->>sale_completed_at', null);
  if (before) query = query.lte('updated_at', before);
  // Only those a sale was claimed for, and that changed since then.
  if (claimedAfter) query = query.gte('updated_at', claimedAfter).not('metadata->>sale_claimed_at', 'is', null);
  if (after) query = query.gt('id', after);
  const { data, error } = await query.order('id').limit(UNNOTED_PAGE);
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

/** This payment is the one a completed offer's sale was claimed for (sellTo). */
const isClaimedFor = (payment, offer) => Boolean(payment.metadata?.sale_claimed_at)
  && Date.parse(payment.metadata.sale_claimed_at) === Date.parse(offer.completed_at);

/**
 * This payment's sale was claimed and isn't settled: the offer is completed, and the payment doesn't say its sale is done. One
 * cancelled counts only for the sale it was claimed for: a hold is also let go when the seller was paid another way.
 */
const isUnsettled = (payment, offer) => offer?.status === 'completed'
  && (payment.payment_status !== PAYMENT_STATES.CANCELED || isClaimedFor(payment, offer));

/** The completed offers of a listing whose card payment isn't settled yet. Throws (503) when they can't be read. */
async function unsettledSales(listingId) {
  const offers = new Map();
  try {
    const statuses = [PAYMENT_STATES.AUTHORIZED, PAYMENT_STATES.CAPTURE_PENDING, PAYMENT_STATES.CANCELED, ...CAPTURED];
    for (const payment of await unnotedPayments(statuses, { listingId })) {
      const offer = await offerById(payment.metadata.offer_id);
      if (isUnsettled(payment, offer)) offers.set(offer.id, offer);
    }
  } catch (err) {
    logger.error('Could not read the sales of a listing', { listingId, error: err.message });
    throw PAYMENT_UNCHECKED();
  }
  return [...offers.values()];
}

/**
 * What Stripe has of these cards, without asking for anything. `held`: only held, or not held any more, and no charge went through; one whose charge had
 * begun here reads held again then. `taken`: one was charged. `unknown`: it can't be asked, or says anything else.
 */
async function atStripe(payments) {
  for (const payment of payments) {
    const intent = await stripeService.retrievePaymentIntent(payment.stripe_payment_intent_id).catch(() => null);
    if (intent?.status === 'succeeded') return 'taken';
    if (!['requires_capture', 'canceled'].includes(intent?.status)) return 'unknown';
    // Gone at Stripe: recorded as gone here too, so that nobody is told that it's still held.
    if (intent.status === 'canceled') { await (payment.payment_status === PAYMENT_STATES.CAPTURE_PENDING ? stripeService.resumeStalledCapture(payment.id) : stripeService.cancelAuthorization(payment.id)).catch(() => {}); continue; }
    if (payment.payment_status !== PAYMENT_STATES.CAPTURE_PENDING) continue;
    const { data, error } = await supabaseAdmin.from('Payment').update({ payment_status: PAYMENT_STATES.AUTHORIZED, updated_at: new Date().toISOString() }).eq('id', payment.id).eq('payment_status', PAYMENT_STATES.CAPTURE_PENDING).select('id');
    if (error || !data?.length) return 'unknown';
  }
  return 'held';
}

// Whoever claimed a sale charges it at once, or gives the claim back: until then nobody else begins to.
const BEING_CHARGED_MS = 2 * 60 * 1000;
// How long a claimed sale waits for a card that Stripe holds and won't take.
const GIVE_UP_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * Settles a claimed sale by what became of its card payment. Taken (or taken now, when nobody had finished it): the sale is
 * finished like any other. Never taken: the listing and offer are open again, and both people are told. Throws, and the sale
 * stands as it is, while nobody can say. Answers { payment } (null when nothing was to be charged) or { reopened: true }.
 */
async function settleSale(offer) {
  // Sold, and nobody was charged for it: only what its buyer had begun to pay is still open.
  if (offer.ending === 'letting_go') { await giveBack(offer); return { payment: null }; }
  // Opened again by the backend before this one, which knows nothing of an ending.
  if (offer.ending === 'charging' && offer.status !== 'completed') { await settleEnding(offer.id, offer.ending_at, 'not_charged'); return { reopened: true }; }
  const payments = await checkoutPayments(offer);
  let payment = payments.find(isTaken) || null;
  const takenBefore = Boolean(payment);
  // Never one its owner didn't say yes to: such a hold isn't for this sale. The backend before this one noted the sale also on the seller's word alone, so
  // without an ending of ours the buyer's own yes has to stand beside it.
  const held = payment ? [] : chargeable(offer, payments).filter((p) => p.payment_status === PAYMENT_STATES.CAPTURE_PENDING || (p.metadata.buyer_confirmed_at && (offer.ending === 'charging' || isClaimedFor(p, offer))));
  const claimedForMs = Date.now() - Date.parse(offer.completed_at);
  // Marked done by the backend before this one, which stopped before it noted what the card is charged for. Who said so isn't known, so nobody is
  // charged for it: it is reserved again with the card still held, and the buyer is asked.
  const unasked = !offer.ending && !payment && !held.length ? chargeable(offer, payments).find((p) => p.payment_status === PAYMENT_STATES.AUTHORIZED) : null;
  if (unasked) {
    if (claimedForMs < BEING_CHARGED_MS) throw PAYMENT_PENDING();
    const { offer: taken } = await end(offer.id, 'charge', { by: 'pantopus', more: { sale: 'taken over' } });
    if (taken?.ending === 'charging' && (await settleEnding(offer.id, taken.ending_at, 'not_charged')).wrote) {
      const { data: listing } = await supabaseAdmin.from('Listing').select('title').eq('id', offer.listing_id).maybeSingle();
      const title = listing?.title || 'your item';
      await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon: '💳', key: `listing-ask-again:${unasked.id}:buyer`, title: `Do you have ${title}?`, body: `Your card hasn’t been charged yet. If you have it, confirm that: it’s charged ${dollars(unasked.amount_total)} then.` });
      await tellAbout(offer, offer.seller_id, { type: 'listing_offer_confirm', icon: '💳', key: `listing-ask-again:${unasked.id}:seller`, title: `You haven’t been paid for ${title}`, body: `We asked ${await getUserName(offer.buyer_id, offer.seller_id)} to confirm that they have it. You’re paid when they do.` });
    }
    return { reopened: true };
  }
  const lapsed = () => payments.some((p) => p.payment_status === PAYMENT_STATES.CANCELED && isClaimedFor(p, offer));
  // Claimed by the backend before this one, which wrote no ending: it goes on as what it was, on the same row.
  if (!offer.ending && (payment || held.length || lapsed())) offer = (await end(offer.id, 'charge', { by: 'pantopus', more: { sale: 'taken over' } })).offer || offer;
  // The seller said that they still have it: it isn't asked for again. What Stripe has counts, once whoever asked must have stopped.
  const read = !payment && held.length && claimedForMs >= (offer.handover?.still_have_at ? BEING_CHARGED_MS : GIVE_UP_AFTER_MS) ? await atStripe(held) : null;
  if (read === 'unknown') {
    if (offer.ending === 'charging') await settleEnding(offer.id, offer.ending_at, 'unclear');
    throw PAYMENT_PENDING();
  }
  if (read === 'held' && offer.handover?.still_have_at) {
    await wentBack(await settleEnding(offer.id, offer.ending_at, 'not_charged'));
    return { reopened: true };
  }
  // After a day Stripe has forgotten the key: only what there is counts, and nothing is asked for again.
  if (read === 'held') {
    logger.error('A card payment for a sale was never taken: held again', { offerId: offer.id });
    await reopenSale(offer);
    return { reopened: true };
  }
  const toCharge = claimedForMs < BEING_CHARGED_MS ? held.filter((p) => p.payment_status === PAYMENT_STATES.CAPTURE_PENDING) : held;
  try {
    payment = payment || await charge(toCharge);
    if (!payment && toCharge.length < held.length) throw PAYMENT_PENDING();
  } catch (err) {
    if (offer.ending === 'charging') await settleEnding(offer.id, offer.ending_at, 'unclear');
    throw err;
  }
  // Nothing was taken, and nothing of it is left to take.
  if (!payment && (toCharge.length || lapsed() || offer.ending === 'charging')) {
    await reopenSale(offer);
    return { reopened: true };
  }
  if (payment && offer.ending === 'charging') {
    const now = await settleEnding(offer.id, offer.ending_at, 'charged');
    if (await wentBack(now)) return { reopened: true };
    if (now.offer?.ending !== 'charged') throw PAYMENT_PENDING();
  }
  // Any other hold of theirs isn't for this sale.
  for (const hold of payments.filter((p) => UNTAKEN.has(p.payment_status))) await letGo(hold).catch(() => {});
  // One taken before its sale was claimed had its notices then (sellTo): only the note is missing.
  if (payment && takenBefore && !isClaimedFor(payment, offer)) {
    await recordSale(offer, payment);
    await noteSaleOnPayment(payment.id, offer.completed_at);
  }
  else if (payment) await afterSale(offer, payment, offer.completed_at, { late: true });
  return { payment };
}

/**
 * Someone acts on a listing that is sold already: a card payment for it that isn't settled is settled first. Answers that
 * payment, or null when there was nothing to settle. Throws PAYMENT_PENDING while it is still going through, and
 * PAYMENT_NOT_READY when the buyer was never charged: the listing is on hold for them again.
 * @param {{ offerId?: string, paidAnotherWay?: boolean }} [opts]  offerId: only this offer's sale
 */
async function settleListingSale(listingId, { offerId = null, paidAnotherWay = false } = {}) {
  let paid = null;
  for (const offer of (await unsettledSales(listingId)).filter((o) => !offerId || o.id === offerId)) {
    const { payment, reopened } = await settleSale(offer);
    if (reopened) throw PAYMENT_NOT_READY();
    paid = paid || payment;
  }
  if (paid && paidAnotherWay) throw refusal(409, 'BUYER_CHARGED', "The buyer's card has already been charged for this sale.");
  return paid;
}

/** The buyer of a claimed sale was never charged: it is on hold for them again, as before the sale, and both are told. */
async function reopenSale(offer) {
  // Listing, offer and the yes in one step, for this ending alone: whoever is second does nothing and tells nobody.
  const now = await settleEnding(offer.id, offer.ending_at, 'not_charged');
  if (await wentBack(now) || !now.wrote) return;
  const stillHeld = (await checkoutPayments(offer).catch(() => [])).some((payment) => payment.payment_status === PAYMENT_STATES.AUTHORIZED);
  logger.warn('A sale was marked done and its buyer was never charged: reopened', { offerId: offer.id });
  const { data: listing } = await supabaseAdmin.from('Listing').select('title, status').eq('id', offer.listing_id).maybeSingle();
  const title = listing?.title || 'a listing';
  const onHold = listing?.status === 'pending_pickup';
  const tell = (userId, heading, body) => notificationService.createNotification({
    // The offer reads accepted again: its own type, so it stays off with the marketplace.
    userId, type: 'listing_offer_accepted', title: heading, body, icon: '💳', link: `/listing/${offer.listing_id}`,
    metadata: { listingId: offer.listing_id, offerId: offer.id },
  }).catch((err) => logger.warn('Reopened sale notification failed (non-blocking)', { error: err.message }));
  if (stillHeld) {
    tell(offer.buyer_id, `Do you have ${title}?`, 'Your card wasn’t charged, and it’s still held. If you have it, confirm once more.');
    tell(offer.seller_id, `You haven’t been paid for ${title}`, `The payment didn’t go through. ${await getUserName(offer.buyer_id, offer.seller_id)}’s card is still held, and we asked them to confirm once more. Don’t hand it over until its page says Paid.`);
    return;
  }
  tell(offer.buyer_id, 'It wasn’t paid',
    `The hold on your card had ended, so you weren’t charged for ${title}.${onHold ? ' It’s still reserved for you, so you can pay again.' : ''}`);
  tell(offer.seller_id, 'It wasn’t paid',
    `The hold on ${await getUserName(offer.buyer_id, offer.seller_id)}’s card had ended, so you haven’t been paid for ${title}. Don’t hand it over.${onHold ? ' It’s reserved for them again.' : ''}`);
}

/** Whoever this item is promised to: the name of the buyer whose offer was accepted, as its seller reads it, or null. Throws (503) when that can't be read. */
async function promisedTo(listingId) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('buyer_id, seller_id').eq('listing_id', listingId).eq('status', 'accepted').limit(1);
  if (error) throw refusal(503, 'TRY_AGAIN', 'We couldn’t check who this is promised to. Try again in a moment.');
  return data.length ? getUserName(data[0].buyer_id, data[0].seller_id) : null;
}

/** Whether it was a buyer's own confirmation that sold this listing at that moment. Unread counts as no. */
async function soldByBuyer(listingId, soldAt) {
  const { data } = await supabaseAdmin.from('ListingOffer').select('id').eq('listing_id', listingId).eq('status', 'completed').eq('completed_at', soldAt).eq('ending_note->>by', 'buyer').limit(1);
  return Boolean(data?.length);
}

/** Whether somebody said that something is wrong with a sale of this item, and nobody has settled it: keep_reported_sale in the database. Throws when unread. */
async function hasOpenProblem(listingId) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('status, ending, handover').eq('listing_id', listingId).not('handover->problem', 'is', null).is('handover->problem->>solved_at', null);
  if (error) throw new Error(`Problems of a listing unread: ${error.message}`);
  return data.some((offer) => offer.ending === 'charged' || (!offer.ending && offer.status === 'accepted') || Boolean(offer.handover.handed_over_at));
}

/**
 * Before a listing is deleted, and its offers with it: what it was sold for says so itself, so the seller is still paid.
 * Throws when that can't be saved (503), while its buyer's card may still be being charged, or while its buyer can still say that something is
 * wrong with it (409): the listing then stays.
 */
// As long as end_item_offer takes that after a charge.
const WRONG_FOR_MS = 48 * 60 * 60 * 1000;
async function keepSales(listingId) {
  const unsaved = () => refusal(503, 'LISTING_BUSY', "We couldn't delete this listing just now. Please try again in a moment.");
  await settleListingSale(listingId);
  if (await hasOpenProblem(listingId).catch(() => { throw unsaved(); })) throw refusal(409, 'PROBLEM_OPEN', 'Something is wrong with this sale, and somebody at Pantopus looks at it. You can delete this once that’s settled.');
  // For two days after a card was charged its buyer can say so (end_item_offer), and the offer they say it on would be gone with the listing.
  const { data: fresh, error: freshError } = await supabaseAdmin.from('ListingOffer').select('seller_id, completed_at').eq('listing_id', listingId).eq('status', 'completed').eq('ending', 'charged')
    .or('reversal.is.null,reversal.neq.refunded').gt('completed_at', new Date(Date.now() - WRONG_FOR_MS).toISOString()).order('completed_at', { ascending: false }).limit(1);
  if (freshError) throw unsaved();
  if (fresh.length) {
    const from = new Date(Date.parse(fresh[0].completed_at) + WRONG_FOR_MS).toISOString();
    throw Object.assign(refusal(409, 'SALE_FRESH', `You can delete this from ${await untilWords(fresh[0].seller_id, from)}. Until then its buyer can say that something is wrong with it. It’s sold and off sale already, so nobody else finds it.`), { details: { from } });
  }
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

/** The listing was sold by this offer's own sale of the backend before the one step, which wrote listing and offer apart and stopped in between. */
async function stoppedHalfClaimed(offer, before) {
  if (offer?.status !== 'accepted' || !offer.completed_at || !(Date.parse(offer.completed_at) < Date.parse(before))) return false;
  const { data, error } = await supabaseAdmin.from('Listing').select('id').eq('id', offer.listing_id).eq('status', 'sold')
    .eq('sold_at', offer.completed_at).maybeSingle();
  if (error) throw new Error(`Could not read a listing: ${error.message}`);
  return Boolean(data);
}

/**
 * Sales that stopped half way, settled by the payout job (settleSale): one claimed whose card was never charged, or whose
 * charge nobody could confirm then, is finished when the money was taken, put back on hold for its buyer when it can't be any
 * more, and left for the next run while Stripe can't say; one charged whose offer still reads accepted is completed. Answers
 * how many were settled.
 */
async function settleUnfinishedSales({ olderThanMs = 10 * 60 * 1000 } = {}) {
  let settled = 0;
  const before = new Date(Date.now() - olderThanMs).toISOString();
  const open = await unnotedPayments([PAYMENT_STATES.AUTHORIZED, PAYMENT_STATES.CAPTURE_PENDING, ...CAPTURED], { before });
  // A hold that lapsed or was cancelled at Stripe is recorded by its webhook, which knows nothing of the sale.
  const lapsed = await unnotedPayments([PAYMENT_STATES.CANCELED], { before, claimedAfter: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString() });
  const seen = new Set();
  for (const payment of [...open, ...lapsed]) {
    try {
      let offer = await offerById(payment.metadata.offer_id);
      const captured = CAPTURED.includes(payment.payment_status);
      if (!captured && await stoppedHalfClaimed(offer, before)) {
        ({ offer } = await moveOffer(offer.id, 'accepted', { status: 'completed', updated_at: new Date().toISOString() }, 'Only accepted offers can be completed'));
      }
      if (isUnsettled(payment, offer) && Date.parse(offer.completed_at) < Date.parse(before)) {
        if (seen.has(offer.id)) continue;
        seen.add(offer.id);
        await settleSale(offer);
      } else if (offer?.status === 'accepted' && captured && payment.payment_status === PAYMENT_STATES.CAPTURED_HOLD) await sellTo(offer);
      // A hold for something that ended, or that was deleted: nobody may charge it any more.
      else if (UNTAKEN.has(payment.payment_status) && (!offer || ['declined', 'withdrawn', 'expired'].includes(offer.status))) {
        if (offer?.ending === 'letting_go') await giveBack(offer); else await letGo(payment);
      } else continue;
      settled += 1;
    } catch (err) {
      logger.warn('A half-done marketplace sale was not settled', { paymentId: payment.id, error: err.message });
    }
  }
  return settled;
}

/**
 * What follows a sale: its payment says so, everyone else's hold is let go, and both people are asked for a review. When two
 * finish the same card sale at once, whoever notes it on the payment does the rest.
 * @param {{ late?: boolean }} [opts]  late: the seller was last told that the payment was still going through
 */
/**
 * What the sale came to, on the offer itself (docs/product/deal-agent/02-pilot-contract.md, section 13): the price record later comparisons
 * need. It says how sure it is: `confirmed` when Pantopus charged the card, else `self_reported`. How much of the price was for
 * delivery is known when the offer said so, else it stays empty. A refund or a dispute is noted by the database
 * (note_listing_sale_reversal). Never stops a sale.
 */
// The same words the database uses for a change that comes later.
const REVERSALS = { [PAYMENT_STATES.REFUNDED_FULL]: 'refunded', [PAYMENT_STATES.REFUND_PENDING]: 'refunded', [PAYMENT_STATES.REFUNDED_PARTIAL]: 'part_refunded',
  [PAYMENT_STATES.DISPUTED]: 'disputed', [PAYMENT_STATES.CANCELED]: 'cancelled' };
async function recordSale(offer, payment) {
  const reversal = REVERSALS[payment?.payment_status] || null;
  const { error } = await supabaseAdmin.from('ListingOffer').update({
    // An offer without an amount was a sale at a price nobody wrote down.
    final_item_cents: offer.amount == null ? null : Math.round(Number(offer.amount) * 100) - (offer.terms?.delivery_cents || 0),
    ...(offer.terms && offer.amount != null ? { final_delivery_cents: offer.terms.delivery_cents } : {}),
    final_fee_cents: payment ? payment.amount_platform_fee ?? null : null,
    payment_evidence: payment ? 'confirmed' : 'self_reported',
    sale_payment_id: payment?.id || null,
    ...(reversal ? { reversal, reversed_at: new Date().toISOString() } : {}),
  }).eq('id', offer.id).eq('status', 'completed');
  if (error) logger.warn('A sale was not recorded', { offerId: offer.id, error: error.message });
}

async function afterSale(offer, payment, at, { late = false } = {}) {
  const offerId = offer.id;
  await recordSale(offer, payment);
  let noted = null;
  if (payment) {
    noted = await noteSaleOnPayment(payment.id, at) || await noteSaleOnPayment(payment.id, at);
    if (noted === 'done') return;
  }
  // Anyone else who was paying for it isn't buying it any more.
  await releaseCheckouts(offer.listing_id);
  // Once per sale: a card sale that couldn't be noted comes by here again (settleUnfinishedSales). (An offer that was let go before, and is only said to be this sale now, took nothing off.)
  if ((!payment || noted) && ['charge', 'sell'].includes(offer.ending_note?.what)) await givePlaceBack(offer, 'offer_sold');

  // Notify both parties to review
  const [buyerName, sellerName] = await Promise.all([
    getUserName(offer.buyer_id, offer.seller_id),
    getUserName(offer.seller_id, offer.buyer_id),
  ]);
  // The seller waits for this at the door: said as soon as Stripe has said so.
  if (payment) {
    const { data: listing } = await supabaseAdmin.from('Listing').select('title').eq('id', offer.listing_id).maybeSingle();
    // While nobody knew, the buyer said that they don't have it, or the seller that they still do: then it isn't "Paid" to go on with, and nobody is asked how it was.
    const { problem = null } = (await offerById(offerId).catch(() => null))?.handover || {};
    if (problem && !problem.solved_at) {
      const title = listing?.title || 'the item';
      await tellAbout(offer, offer.seller_id, { type: 'listing_offer_confirm', icon: '⚠️', key: `listing-paid:${payment.id}`, title: `We’re looking at it: ${title}`, body: `${buyerName}’s card was charged${require('./handover').buyerSaysSo(problem) ? ', and they say something is wrong' : ''}. Your money for it waits until somebody at Pantopus has looked at it.` });
      await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon: '⚠️', key: `listing-paid:${payment.id}:buyer`, title: `We’re looking at it: ${title}`, body: `Your card was charged ${dollars(payment.amount_total)} after all. The seller’s money waits until somebody at Pantopus has looked at it.` });
      return;
    }
    await tellAbout(offer, offer.seller_id, { type: 'listing_offer_confirm', icon: '✅', key: `listing-paid:${payment.id}`, title: `Paid ${dollars(payment.amount_total)}`, body: `${buyerName} confirmed that they have ${listing?.title || 'it'}.${payment.amount_platform_fee == null ? '' : ` You receive ${dollars(payment.amount_total - payment.amount_platform_fee)}.`}` });
  }

  // Two people who blocked each other aren't asked how it was.
  if (await isBlockedPair(offer.buyer_id, offer.seller_id).catch(() => true)) return;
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
    body: `${late && payment ? `${buyerName}'s card payment of $${(payment.amount_total / 100).toFixed(2)} went through. ` : ''}How was your trade with ${buyerName}?`,
    icon: '⭐',
    link: `/listing/${offer.listing_id}`,
    metadata: { listingId: offer.listing_id, offerId, revieweeId: offer.buyer_id },
  }).catch((err) => {
    logger.warn('Review prompt notification failed (non-blocking)', { error: err.message });
  });
}

// ─── expireOpenOffers ────────────────────────────────────────

// Their ids go in one request line: from about 210 on the database's web front refuses it.
const EXPIRE_AT_ONCE = 100;

async function expireOpenOffers() {
  let expiredCount = 0;
  // A hundred at a time, until none is left: after a long stop there can be many.
  for (;;) {
    const { found, expired } = await expireSomeOffers();
    expiredCount += expired;
    // None of them could be ended by this run: somebody else has them.
    if (found < EXPIRE_AT_ONCE || !expired) break;
  }
  if (expiredCount) logger.info(`Expired ${expiredCount} stale listing offers`);
  return { expiredCount };
}

async function expireSomeOffers() {
  const now = new Date().toISOString();

  // 1. Find expired pending/countered offers, the oldest first
  const { data: staleOffers, error: fetchErr } = await supabaseAdmin
    .from('ListingOffer')
    .select('id, listing_id, buyer_id')
    .in('status', ['pending', 'countered'])
    .lt('expires_at', now)
    .order('expires_at')
    .limit(EXPIRE_AT_ONCE);

  if (fetchErr) {
    logger.error('Failed to fetch stale offers', { error: fetchErr.message });
    throw fetchErr;
  }

  if (!staleOffers || staleOffers.length === 0) return { found: 0, expired: 0 };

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

  return { found: staleOffers.length, expired: expired.length };
}

// ─── An accepted offer that nobody follows up ────────────────
//
// A yes holds the item for a week, or until a day after the agreed time, whichever is first (accepted_until, set by the database). A day before its end both
// are asked whether it is settled: most
// sales are paid in cash and end only when somebody says so. Then the offer ends and the item is back on sale, unless a payment is open.

const ASK_BEFORE_MS = 24 * 60 * 60 * 1000;
const HOLD_MS = 7 * 24 * 60 * 60 * 1000;
// A payment page that was opened this recently may still be paid on.
const PAGE_OPEN_MS = 60 * 60 * 1000;

/** The accepted offers that hold an item right now, filtered further by `narrow`. */
async function holdingOffers(narrow) {
  const { data, error } = await narrow(supabaseAdmin.from('ListingOffer').select('id, listing_id, buyer_id, seller_id, amount, accepted_until, listing:listing_id!inner(title, status, is_free, listing_type)')
    .eq('status', 'accepted').eq('listing.status', 'pending_pickup')).order('accepted_until', { ascending: true, nullsFirst: true }).limit(200);
  if (error) throw new Error(`Accepted offers read failed: ${error.message}`);
  return data || [];
}

/**
 * Whether a payment for this offer is open, by our record and, for one that was only begun, by Stripe's. A page that was opened and left is
 * closed here, so that it can't be paid on afterwards. Throws when nobody can say.
 */
async function isBeingPaid(offer) {
  for (const payment of await checkoutPayments(offer)) {
    if ([PAYMENT_STATES.CANCELED, 'failed'].includes(payment.payment_status)) continue;
    if (![PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED].includes(payment.payment_status)) return true;
    const intent = await stripeService.retrievePaymentIntent(payment.stripe_payment_intent_id);
    if (!['requires_payment_method', 'requires_confirmation', 'requires_action', 'canceled'].includes(intent.status)) return true;
    const begun = Number(intent.created) * 1000 || Date.parse(payment.created_at);
    if (intent.status !== 'canceled' && !(Date.now() - begun >= PAGE_OPEN_MS)) return true;
    await letGo(payment);
  }
  return false;
}

/** Whether a card was ever held or charged for this offer. */
const hadMoney = async (offer) => (await checkoutPayments(offer)).some((payment) => payment.held_at || payment.captured_at || payment.authorization_expires_at);
/**
 * A notice about an accepted offer. While the Marketplace is closed its notices are hidden (utils/featureFlags.js), but never one about somebody's own money: that one goes out as a
 * payment's, and leads to their payments. What it asks can be answered all the same (cardHeldAmong). `money`: the caller knows that it is one. `closed`: { title, body } for that case, where the notice speaks of something new, which nobody can do then. It has
 * a key of its own, so the question itself still comes once the Marketplace is open again. `orThrow`: for a caller that notes that it was said, and says it again when it wasn't.
 */
const tellAbout = async (offer, userId, { type, title, body, icon, key = null, money = false, closed = null, orThrow = false }) => {
  try {
    const instead = !isLaunchFeatureEnabled('marketplace') && (money || await hadMoney(offer));
    return await notificationService.createNotification({
      userId, type: instead ? 'payment' : type, title, body, ...(instead ? closed : null), icon, ...(orThrow ? { orThrow } : {}), ...(key ? { idempotencyKey: instead && closed ? `${key}:closed` : key } : {}), link: instead ? '/app/wallet' : `/listing/${offer.listing_id}`, metadata: { listingId: offer.listing_id, offerId: offer.id },
    });
  } catch (err) {
    if (orThrow) throw err;
    return logger.warn('Accepted-offer notification failed (non-blocking)', { error: err.message });
  }
};

/**
 * "Saturday at 3 PM", "Friday, January 1 at 8:43 AM", by this person's own clock. For an offer with terms, whose page has its times by the clock where the item is, by that one: "Saturday at
 * 3 PM (PST)" for somebody whose own shows another hour then. `day: false`: the hour alone.
 */
async function untilWords(userId, until, offer = null, { day = true } = {}) {
  const at = new Date(until);
  const own = await require('../ai/chatContext').userTimeZone(userId);
  let timeZone = own; let clock = '';
  if (offer?.terms) {
    const { data: listing, error } = await supabaseAdmin.from('Listing').select('handoff, latitude, longitude').eq('id', offer.listing_id).maybeSingle();
    if (!error && listing) {
      timeZone = require('../deals/items/handoff').zoneOf(listing);
      const there = require('../deals/words').at(at, timeZone);
      if (there.offset !== there.setZone(own).offset) clock = ` (${there.offsetNameShort})`;
    }
  }
  const time = at.toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).replace(':00', '');
  // A week from now has today's name: then with its date.
  const far = at.getTime() - Date.now() > 6 * 24 * 60 * 60 * 1000;
  return `${day ? `${at.toLocaleDateString('en-US', { timeZone, weekday: 'long', ...(far ? { month: 'long', day: 'numeric' } : {}) })} at ` : ''}${time}${clock}`;
}

/** A day before the end: both are asked, once. */
async function askIfSettled(now) {
  const due = await holdingOffers((query) => query.is('accepted_reminded_at', null).gt('accepted_until', new Date(now).toISOString()).lte('accepted_until', new Date(now + ASK_BEFORE_MS).toISOString()));
  let asked = 0;
  for (const offer of due) {
    try {
      // Marked first, and only by one: a stop in between costs a notice, never a second one.
      const { data: mine, error } = await supabaseAdmin.from('ListingOffer').update({ accepted_reminded_at: new Date(now).toISOString() }).eq('id', offer.id).eq('status', 'accepted').is('accepted_reminded_at', null).select('id');
      if (error) throw new Error(error.message);
      if (!mine?.length || await isBeingPaid(offer)) continue;
      const title = offer.listing.title || 'your item';
      const buyerName = await getUserName(offer.buyer_id, offer.seller_id);
      const free = isFreeItem(offer.listing);
      // Once a card was tried only their seller can mark it done without one (sellTo).
      const tried = (await checkoutPayments(offer)).length > 0;
      await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_accepted', icon: '⏳', title: `Did you get ${title}?`,
        body: `It’s reserved for you until ${await untilWords(offer.buyer_id, offer.accepted_until, offer)}. If you have it, ${tried ? 'ask the seller to mark it done' : 'mark it done'}. If not, ${free ? 'pick it up' : 'pay or pick it up'} before then.` });
      await tellAbout(offer, offer.seller_id, { type: 'listing_offer_accepted', icon: '⏳', title: `Did ${buyerName} get ${title}?`,
        body: `If so, mark it done. If not, it goes back on sale ${await untilWords(offer.seller_id, offer.accepted_until, offer)}.` });
      asked += 1;
    } catch (err) {
      logger.warn('An accepted offer was not asked about', { offerId: offer.id, error: err.message });
    }
  }
  return asked;
}

/** A day before the bank lets a held card go: its owner is asked whether they have the item, and the seller hears that they weren't paid yet. Once. */
async function askBeforeHoldEnds(now) {
  const { data, error } = await supabaseAdmin.from('Payment').select('id, amount_total, authorization_expires_at, metadata')
    .eq('payment_type', 'gig_payment').is('gig_id', null).eq('payment_status', PAYMENT_STATES.AUTHORIZED).contains('metadata', { type: 'listing_offer_checkout' })
    .is('metadata->>confirm_reminded_at', null).gt('authorization_expires_at', new Date(now).toISOString()).lte('authorization_expires_at', new Date(now + ASK_BEFORE_MS).toISOString()).limit(200);
  if (error) throw new Error(`Held cards read failed: ${error.message}`);
  let asked = 0;
  for (const payment of data || []) {
    try {
      const offer = await offerById(payment.metadata.offer_id);
      if (offer?.status !== 'accepted' || await noteOnPayment(payment.id, { confirm_reminded_at: new Date(now).toISOString() }) !== 'saved') continue;
      const { data: listing } = await supabaseAdmin.from('Listing').select('title').eq('id', offer.listing_id).maybeSingle();
      // It is let go an hour before the bank's own end (end_item_offer).
      const title = listing?.title || 'your item'; const until = new Date(Date.parse(payment.authorization_expires_at) - 60 * 60 * 1000).toISOString();
      const had = Boolean(offer.handover?.received_at);
      await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon: '⏳', key: `listing-hold-ends:${payment.id}:buyer`, title: had ? `Your payment for ${title} didn’t go through` : `Do you have ${title}?`,
        body: `${had ? 'You said that you have it. Confirm it once more' : 'If you do, confirm it'}: your card is charged ${dollars(payment.amount_total)}. The hold on your card ends ${await untilWords(offer.buyer_id, until, offer)}.` });
      await tellAbout(offer, offer.seller_id, { type: 'listing_offer_confirm', icon: '⏳', key: `listing-hold-ends:${payment.id}:seller`, title: `You haven’t been paid for ${title}`,
        body: `${await getUserName(offer.buyer_id, offer.seller_id)} ${had ? 'said that they have it, and the payment didn’t go through' : 'hasn’t confirmed that they have it'}. The hold on their card ends ${await untilWords(offer.seller_id, until, offer)}.${had || offer.handover?.handed_over_at ? '' : ' Don’t hand it over before its page says Paid.'}` });
      asked += 1;
    } catch (err) {
      logger.warn('A held card was not asked about', { paymentId: payment.id, error: err.message });
    }
  }
  return asked;
}

/** Past the end: the offer ends and its item is on sale again, and both are told. Left for the next run while a payment is open. */
async function endUnsettled(now) {
  let ended = 0;
  for (const offer of await holdingOffers((query) => query.lte('accepted_until', new Date(now).toISOString()))) {
    try {
      if (await isBeingPaid(offer)) continue;
      const { data: done, error } = await supabaseAdmin.rpc('end_accepted_offer', { p_offer_id: offer.id });
      if (error) throw new Error(error.message);
      if (done.error) continue;
      ended += 1;
      if (!done.back) await givePlaceBack(done.offer, 'offer_expired');
      const back = done.back && await isOnSale(offer.listing_id);
      const title = done.title || 'your item';
      await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_expired', icon: '⏰', title: `Your hold on ${title} has ended`, body: 'It wasn’t settled in time, so the seller can sell it to someone else. Nothing was charged.' });
      await tellAbout(offer, offer.seller_id, { type: 'listing_offer_expired', icon: '⏰', title: `${title} ${back ? 'is back on sale' : 'isn’t held any more'}`, body: `It wasn’t settled with ${await getUserName(offer.buyer_id, offer.seller_id)} in time. If they have it after all, mark it sold.` });
    } catch (err) {
      logger.warn('An accepted offer was not ended', { offerId: offer.id, error: err.message });
    }
  }
  return ended;
}

/** They have it, and the charge didn't go through (settle_item_ending): a person looks. Once, and not beside another problem. */
async function lookAtUncharged(offer) {
  const done = await end(offer.id, 'problem', { by: 'clock', why: 'not_charged', more: { has_it: true } });
  if (done.problem) await tellProblem(done.offer, done.title, done);
}
/**
 * The buyer said that they have it, and nothing was charged. It is never let go by itself then, since its seller is owed, so nobody reads that it will be. Once the agreed time is over
 * both hear how it stands. A day later, or a day before the bank ends the hold, a person looks at it.
 */
async function askUncharged(offer, { endsAt, now }) {
  // Somebody looks at it, or has settled it since they said so. A second charge that failed after that is a new one.
  const { problem, received_at: received } = offer.handover;
  if (problem && (!problem.solved_at || Date.parse(problem.solved_at) >= Date.parse(received))) return;
  const since = Math.max(Date.parse(offer.terms?.window?.end) || 0, Date.parse(offer.handover.received_at));
  if (now >= Math.min(since + ASK_BEFORE_MS, (Date.parse(endsAt) || Infinity) - ASK_BEFORE_MS)) { await lookAtUncharged(offer); return; }
  if (since > now) return;
  const { data: listing } = await supabaseAdmin.from('Listing').select('title').eq('id', offer.listing_id).maybeSingle();
  const title = listing?.title || 'your item'; const key = `listing-uncharged:${offer.id}:${offer.handover.received_at}`; const didnt = 'the payment didn’t go through';
  await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon: '💳', key: `${key}:buyer`, title: `Your payment for ${title} didn’t go through`, body: `You said that you have it, and your card wasn’t charged. Open it and confirm once more: your card is charged ${dollars(Math.round(Number(offer.amount) * 100))} then. If something is wrong, tell us there.` });
  await tellAbout(offer, offer.seller_id, { type: 'listing_offer_confirm', icon: '💳', key: `${key}:seller`, title: `You haven’t been paid for ${title}`, body: `${await getUserName(offer.buyer_id, offer.seller_id)} said that they have it, and ${didnt}. We’ve asked them to confirm once more. If they don’t, somebody at Pantopus looks at it.` });
}

/** The agreed time is over and nothing was said: both are asked, once. Said to be handed over a day ago, and no word from the buyer: a person looks at it. */
async function askAfterTime(offer, { heldAt = null, endsAt = null, now = Date.now() } = {}) {
  if (offer.handover?.received_at) { await askUncharged(offer, { endsAt, now }); return; }
  const given = offer.handover?.handed_over_at;
  if (given) {
    if (offer.handover.problem || Date.parse(given) > now - ASK_BEFORE_MS) return;
    const done = await end(offer.id, 'problem', { by: 'clock', why: 'no_answer', more: { has_it: true } });
    if (done.problem) await tellProblem(done.offer, done.title);
    return;
  }
  if (offer.handover?.cancel && !offer.handover.cancel.answer) return; // asked already
  const over = Date.parse(offer.terms?.window?.end);
  if (!(over <= now)) return;
  const { data: listing } = await supabaseAdmin.from('Listing').select('title').eq('id', offer.listing_id).maybeSingle();
  // A card that was held after the agreed time has its whole day too, as the database counts it.
  const title = listing?.title || 'your item'; const until = new Date(Math.max(over, Date.parse(heldAt || 0) || 0) + ASK_BEFORE_MS).toISOString();
  await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon: '⏳', key: `listing-time-asked:${offer.id}:${offer.terms.window.end}:buyer`, title: `Did you get ${title}?`, body: `The time you agreed on is over. If you did, confirm. If nobody says anything, we’ll release your card hold ${await untilWords(offer.buyer_id, until, offer)}.` });
  await tellAbout(offer, offer.seller_id, { type: 'listing_offer_confirm', icon: '⏳', key: `listing-time-asked:${offer.id}:${offer.terms.window.end}:seller`, title: `Does ${await getUserName(offer.buyer_id, offer.seller_id)} have ${title}?`, body: `You haven’t been paid. If they have it, say so on its page. If nobody says anything, it’s over ${await untilWords(offer.seller_id, until, offer)}.` });
}

/**
 * A held card whose handover never came: a day after the agreed time, or, when no time was agreed, right before the bank's own end, it is let go, and both are told in the same words. The database says when that is (end_item_offer), and nothing is ever charged because time passed.
 */
const HELD_PAGE = 200;
/** `marked`: only holds that this server saw begin (`held_at`), so none from before a yes had an end. */
async function endHeld({ marked = false } = {}) {
  let ended = 0;
  // By id: what is let go on the way leaves the list, and a page counted by position would skip as many.
  for (let after = null; ;) {
    let query = supabaseAdmin.from('Payment').select('id, metadata, held_at, authorization_expires_at').eq('payment_type', 'gig_payment').is('gig_id', null).eq('payment_status', PAYMENT_STATES.AUTHORIZED).contains('metadata', { type: 'listing_offer_checkout' })
      .order('id').limit(HELD_PAGE);
    if (after) query = query.gt('id', after);
    if (marked) query = query.not('held_at', 'is', null);
    const { data, error } = await query;
    if (error) throw new Error(`Held cards read failed: ${error.message}`);
    for (const payment of data) {
      try {
        const offer = await offerById(payment.metadata.offer_id);
        if (offer?.status !== 'accepted' || offer.ending) continue;
        // Blocked since, by whichever way: the block's own route may have failed right after it.
        const { problem, cancel, handed_over_at: given } = offer.handover || {};
        if (!problem && !cancel && !given && await isBlockedPair(offer.buyer_id, offer.seller_id)) { await letGoForBlock(offer); continue; }
        // The server may have stopped right after somebody canceled: the question is the same notice, so it is only ever read once.
        if (cancel && !cancel.answer) await askSeller({ offer, title: (await supabaseAdmin.from('Listing').select('title').eq('id', offer.listing_id).maybeSingle()).data?.title });
        const done = await end(offer.id, 'let_go', { by: 'clock', why: 'time_over' });
        if (!done.won) { await askAfterTime(offer, { heldAt: payment.held_at, endsAt: payment.authorization_expires_at }); continue; }
        const released = await giveBack(done.offer);
        ended += 1;
        const title = done.title || 'your item'; const had = Boolean(offer.handover?.received_at);
        await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_expired', icon: '⏰', key: `listing-time-over:${offer.id}:buyer`, title: `The time for ${title} is over`, body: `${had ? 'You said that you have it, and your payment didn’t go through. Your card isn’t charged.' : 'Nobody confirmed that you have it, so your card isn’t charged.'}${HOLD_GOES(released)}` });
        await tellAbout(offer, offer.seller_id, { type: 'listing_offer_expired', icon: '⏰', key: `listing-time-over:${offer.id}:seller`, title: `The time for ${title} is over`, body: `${await getUserName(offer.buyer_id, offer.seller_id)} ${had ? `said that they have it, and the payment didn’t go through. You haven’t been paid.${done.back ? '' : ' It isn’t back on sale by itself: if you still have it, you can put it back.'}` : 'didn’t confirm that they have it, so you haven’t been paid.'}${done.back ? ' It’s back on sale.' : !had && offer.handover?.handed_over_at ? `${offer.handover.problem && !offer.handover.problem.solved_at ? ' Somebody at Pantopus still looks at it.' : ''} You said that they have it, so it isn’t back on sale. If you still have it, you can put it back.` : ''}` });
      } catch (err) {
        logger.warn('A held card was not looked at', { paymentId: payment.id, error: err.message });
      }
    }
    if (data.length < HELD_PAGE) return ended;
    after = data[data.length - 1].id;
  }
}

/**
 * Every 2 minutes (jobs/index.js): endings that Stripe hadn't answered for, or that a stop of the server left. Asked again under the same key, in the
 * order they began. Usually there are none.
 */
async function settleEndings({ olderThanMs = 60 * 1000 } = {}) {
  const before = new Date(Date.now() - olderThanMs).toISOString();
  let settled = 0;
  // Behind a hundred that can't be settled yet, the others still have their turn.
  const seen = new Set();
  for (let from = null; ;) {
    let query = supabaseAdmin.from('ListingOffer').select('*').in('ending', ['charging', 'letting_go']).lte('ending_at', before).order('ending_at', { ascending: true }).order('id').limit(ENDINGS_PAGE);
    if (from) query = query.gte('ending_at', from);
    const { data, error } = await query;
    if (error) throw new Error(`Open endings read failed: ${error.message}`);
    const next = (data || []).filter((offer) => !seen.has(offer.id));
    next.forEach((offer) => seen.add(offer.id));
    settled += await settleThese(next);
    if (data.length < ENDINGS_PAGE || !next.length) return settled;
    from = data[data.length - 1].ending_at;
  }
}
const ENDINGS_PAGE = 100;
async function settleThese(offers) {
  let settled = 0;
  for (const offer of offers) {
    try {
      if (offer.ending === 'letting_go') {
        if (!(await giveBack(offer))) continue;
        settled += 1;
        // The server may have stopped before the other side heard it: the same notice, so it is only ever read once.
        const { data: listing } = await supabaseAdmin.from('Listing').select('title, status').eq('id', offer.listing_id).maybeSingle();
        if (offer.ending_note?.what === 'let_go' && ['buyer', 'seller'].includes(offer.ending_note.by) && offer.ending_note.why !== 'still_have' && offer.status !== 'accepted') await tellCanceled({ offer, title: listing?.title, back: listing?.status === 'active', held: true }, { by: offer.ending_note.by });
        continue;
      }
      await settleSale(offer);
      settled += 1;
    } catch (err) {
      logger.warn('A sale is still waiting for its payment', { offerId: offer.id, code: err.code, error: err.message });
    }
  }
  return settled;
}

/**
 * Stripe says by itself what became of a payment for an item (stripeWebhooks.js): charged, let go, or disputed. An ending that waits for that answer
 * gets it now. A hold that the bank ended early, with nobody canceling, leaves the item reserved without one: both hear that nothing was paid.
 */
async function onPaymentEvent(payment) {
  if (payment?.metadata?.type !== 'listing_offer_checkout') return;
  const offer = await offerById(payment.metadata.offer_id);
  if (!offer) return;
  if (['charging', 'letting_go'].includes(offer.ending)) {
    await settleSale(offer).catch((err) => { if (err.code !== 'PAYMENT_PENDING') throw err; });
    return;
  }
  // A payment page that was opened and left never held anything.
  if (offer.status !== 'accepted' || offer.ending || !(payment.held_at || payment.authorization_expires_at)) return;
  // One of the automatic holds that wasn't to stay: the buyer has heard why.
  if (await require('../deals/spend/hold').endedByUs(payment)) return;
  if ((await checkoutPayments(offer)).some((one) => one.payment_status !== PAYMENT_STATES.CANCELED && one.payment_status !== 'failed')) return;
  const { data: listing } = await supabaseAdmin.from('Listing').select('title').eq('id', offer.listing_id).maybeSingle();
  const title = listing?.title || 'your item';
  await tellAbout(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon: '💳', key: `listing-hold-gone:${payment.id}:buyer`, title: `The hold on your card has ended: ${title}`, body: 'You weren’t charged. It’s still reserved for you, so you can pay again.', closed: { body: 'You weren’t charged. The Marketplace is closed for now, so there’s nothing for you to do.' } });
  await tellAbout(offer, offer.seller_id, { type: 'listing_offer_confirm', icon: '💳', key: `listing-hold-gone:${payment.id}:seller`, title: `You haven’t been paid for ${title}`, body: `The hold on ${await getUserName(offer.buyer_id, offer.seller_id)}’s card has ended. Don’t hand it over before you see that it’s paid.` });
}

async function followUpAccepted(now = Date.now()) {
  // With the Marketplace off nobody could see that an offer is about to end, or hear that it did: none is given an end, asked about or ended. A card that
  // was held before it went off is still let go in time, because that is somebody's money.
  const open = isLaunchFeatureEnabled('marketplace');
  if (!open) return { asked: 0, ended: await endHeld({ marked: true }).catch((err) => { logger.warn('Held cards were not let go', { error: err.message }); return 0; }) };
  // Accepted before a yes had an end: their week begins now.
  for (const offer of await holdingOffers((query) => query.is('accepted_until', null))) {
    const { error } = await supabaseAdmin.from('ListingOffer').update({ accepted_until: new Date(now + HOLD_MS).toISOString() }).eq('id', offer.id).eq('status', 'accepted').is('accepted_until', null);
    if (error) logger.warn('An accepted offer got no end', { offerId: offer.id, error: error.message });
  }
  await askBeforeHoldEnds(now).catch((err) => logger.warn('Held cards were not asked about', { error: err.message }));
  const held = await endHeld().catch((err) => { logger.warn('Held cards were not let go', { error: err.message }); return 0; });
  return { asked: await askIfSettled(now), ended: await endUnsettled(now) + held };
}

/** Every 15 minutes (jobs/expireOffers.js): open offers past their time, then accepted ones. */
async function expireStaleOffers() {
  // Whatever stops the open ones, the accepted ones are looked at: cards are held for them.
  let failed = null;
  const { expiredCount } = await expireOpenOffers().catch((err) => { failed = err; return { expiredCount: 0 }; });
  const followed = await followUpAccepted();
  if (followed.asked || followed.ended) logger.info('Accepted listing offers followed up', followed);
  if (failed) throw failed;
  return { expiredCount, ...followed };
}

// ─── Exports ─────────────────────────────────────────────────

module.exports = {
  buyerCheckoutSummary,
  cardHeldAmong,
  heldCardsOf,
  BEING_HELD,
  offerRefusal,
  termsKey,
  createOffer,
  counterOffer,
  acceptOffer,
  acceptByRule,
  takeListingBack,
  reviewOffer,
  cancelOffer,
  letGoBetween,
  letGoByPantopus,
  settleEndings,
  onPaymentEvent,
  tellAcceptedIfUntold,
  declineOffer,
  withdrawOffer,
  completeTransaction,
  // For the handover (handover.js), which stands on the same row.
  fetchOffer, getUserName, untilWords, payBefore, checkoutPayments, chargeable, sellTo, isUnread, isGoingBack, end, termsKey, tellToConfirm, tellAbout, tellProblem, lookAtUncharged, tellCanceled, tellOver, askSeller, tellLetGo, giveBack,
  sellToPayingBuyer,
  settleListingSale,
  soldByBuyer,
  promisedTo,
  keepSales, hasOpenProblem,
  settleUnfinishedSales,
  releaseCheckouts,
  isBeingPaid,
  expireStaleOffers,
};
