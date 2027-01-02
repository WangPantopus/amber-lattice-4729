'use strict';

/**
 * The one payment rail of Real-World Dispatch (Stage 2; D2-INV-5): `Payment.sold_type = 'dispatch'`, on Wave A's
 * payments. Paid individual help and Crew Days use it here; item sales, rentals and their deposits use the same
 * functions in Sub-Wave 2C. There is no second rail.
 *
 *   hold      a card hold (manual capture) for what the payer agreed to, bound to the terms' digest. Authorized before
 *             anything is unlocked or anyone is asked.
 *   capture   when the work is confirmed (or, a Crew Day, a day after its proof). Never while the dispatch is frozen.
 *   release   the hold is let go in full: nobody took the job, or it was called off before the work was reported done.
 *   refund    after capture, through the one refund path (paymentRefundService).
 *   freeze    a dispatch that needs attention: nothing is captured, released or paid out by itself until that ends.
 *
 * Money is held on the platform and paid out to the payee 48 hours after capture by the payout job
 * (jobs/processPendingTransfers.js), which asks `releasable` first: only for a dispatch that is confirmed or recorded.
 * The fee is the rate a task between people pays today (a person), or the business's own rate (a business), with the
 * card fee borne by Pantopus; no new fee is set here.
 *
 * A hold may be made before its payee is known (paid help is funded before anyone is asked): it then names the payer
 * in the payee's place and is marked `payee_pending`; `assignPayee` puts the person who accepted there, in the same
 * step that schedules the dispatch. Such a payment can never be captured or paid out while it is still pending.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { money } = require('../businessMoney/shared');
const { fail, unavailable, same, isUuid } = require('./errors');
const { isHoldGoingBack } = require('../../stripe/paymentStateMachine');

const stripeService = () => require('../../stripe/stripeService');
const invoicePayments = () => require('../businessMoney/invoicePayments');

const META_TYPE = 'dispatch';
const ROLES = ['price', 'rent_fee', 'deposit'];
const MIN_CENTS = 500;
const MAX_CENTS = 2_500_000;
const HOUR = 60 * 60 * 1000;
const PAYOUT_AFTER_MS = 48 * HOUR;
const HOLD_STATES = ['authorize_pending', 'authorized', 'setup_pending', 'ready_to_authorize'];
const CAPTURED_STATES = ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred'];
// Where a dispatch stands when its money may be taken: the work is booked or under way, or already confirmed. Never
// before (a draft, an offer not yet booked, terms waiting to be approved again) and never once it is closed.
const TAKEABLE = ['scheduled', 'in_motion', 'reported_done', 'confirmed', 'recorded'];
const CLOSED = ['cancelled', 'unfilled', 'refunded'];
// The service modes whose money is on this rail (an item's, Sub-Wave 2C, is told by its kind).
const RAIL_MODES = ['individual_paid', 'crew_day'];
// A hold about to lapse at Stripe is taken and kept back this long before it would.
const LAPSE_MARGIN_MS = 12 * HOUR;
// A charge Stripe never answered: nobody is carrying it out any more after two minutes (stripeService.resumeStalledCapture
// says the same). The clock tries it again at longer and longer distances, so its five tries outlast an outage.
const STALLED_MS = 2 * 60 * 1000;
const TRY_AGAIN_MS = [STALLED_MS, 10 * 60 * 1000, 30 * 60 * 1000, 2 * HOUR];
const quietMs = (payment, now) => now - Date.parse(payment.updated_at);
const stalled = (payment, now = Date.now()) => payment.payment_status === 'capture_pending' && quietMs(payment, now) >= STALLED_MS;
const mayTryAgain = (payment, now = Date.now()) => payment.payment_status !== 'capture_pending'
  || quietMs(payment, now) >= TRY_AGAIN_MS[Math.min(Math.max((payment.capture_attempts || 1) - 1, 0), TRY_AGAIN_MS.length - 1)];

const isDispatchPayment = (payment) => payment?.metadata?.type === META_TYPE && !payment.gig_id;

async function readPayment(paymentId) {
  if (!isUuid(paymentId)) return null;
  const { data, error } = await supabaseAdmin.from('Payment').select('*').eq('id', paymentId).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

async function readDispatch(dispatchId) {
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').eq('id', dispatchId).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

/** Which column of the dispatch a payment of this role is kept in. */
const columnOf = (role) => (role === 'deposit' ? 'deposit_payment_id' : 'payment_id');

/** Whether a user can be paid out: a connected account with charges and payouts on. Never throws: unread is no. */
async function payeeReady(userId) {
  try {
    return Boolean(await require('../businessMoney/shared').payoutAccountReady(userId));
  } catch (err) {
    logger.warn('dispatch.payee_check_failed', { error: err.message });
    return false;
  }
}

/**
 * What a payee gets of an amount, and Pantopus's fee: the task rate for a person, the business's rate for a business;
 * a refundable deposit carries none, and a thing that is sold has a fee of its own: `itemRate`, as saleRateOf or stripeService.itemRate answers it.
 * @returns {Promise<{ fee_cents: number, payee_gets_cents: number, fee_pct: number|null }>}
 */
async function priceFor({ role = 'price', amountCents, payeeId, itemRate = null }) {
  if (role === 'deposit') return { fee_cents: 0, payee_gets_cents: amountCents, fee_pct: 0 };
  const priced = await stripeService().priceSale({ businessUserId: payeeId, soldType: META_TYPE, amountCents, basis: 'pantopus', itemRate });
  return { fee_cents: priced.platformFeeCents, payee_gets_cents: priced.amountToPayeeCents, fee_pct: priced.feePct };
}

/**
 * The fee a thing that is sold privately is paid with: the one that was noted when its owner approved the offer (`deal.item_rate`, goods/offers.js), so that
 * they are paid what they said yes to. Null for anything else, and for an approval from before that was noted: that one keeps the fee it was shown.
 */
function saleRateOf(dispatch, role = 'price') {
  const rate = dispatch.route_mode === 'item_sale' && role === 'price' ? dispatch.scope_packet?.deal?.item_rate : null;
  return rate && Number.isFinite(rate.pct) && Number.isInteger(rate.fixed_cents) ? { pct: rate.pct, fixed_cents: rate.fixed_cents } : null;
}

/** What the existing payment sheet needs for a hold that still wants its card. */
async function sheetOf(payment, clientSecret) {
  let ephemeral = null;
  if (payment.stripe_customer_id) {
    try { ephemeral = (await stripeService().createEphemeralKey(payment.stripe_customer_id))?.secret || null; } catch (_) { /* optional */ }
  }
  return {
    payment_id: payment.id,
    client_secret: clientSecret,
    payment_intent_id: payment.stripe_payment_intent_id || null,
    amount_cents: payment.amount_total,
    amount_text: money(payment.amount_total),
    customer_id: payment.stripe_customer_id || null,
    ephemeral_key: ephemeral,
    publishable_key: process.env.STRIPE_PUBLISHABLE_KEY || null,
  };
}

/** The client secret of a payment's intent, asked of Stripe (it is never stored). */
async function secretOf(payment) {
  const stripe = require('../../stripe/getStripeClient').getStripeClient();
  const intent = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id);
  return intent.client_secret;
}

/**
 * A card hold for a dispatch. The same (dispatch, role, digest) again answers the same hold; other terms let the
 * stale one go first. `payeeId` null: the payee isn't known yet (see the file's notes).
 *
 * @returns {Promise<{ payment_id: string, state: string, sheet: object|null }>} `sheet` while the card is still wanted
 * @throws PAYEE_NOT_READY when a named payee can't be paid out; VALIDATION for an amount out of range
 */
async function hold({ dispatchId, role = 'price', payerId, payeeId = null, amountCents, termsDigest, clientRequestId = null }) {
  if (!ROLES.includes(role)) throw fail(400, 'VALIDATION', 'Unknown payment.', { field: 'role' });
  if (!Number.isInteger(amountCents) || amountCents < MIN_CENTS || amountCents > MAX_CENTS) {
    throw fail(400, 'VALIDATION', `An amount can be ${money(MIN_CENTS)} to ${money(MAX_CENTS)}.`, { field: 'amount_cents' });
  }
  const dispatch = await readDispatch(dispatchId);
  if (!dispatch) throw fail(404, 'NOT_FOUND', 'Not found');
  // Never a new card hold for a dispatch that is over.
  if ([...CLOSED, 'confirmed', 'recorded'].includes(dispatch.status)) throw fail(409, 'INVALID_STATE', 'This is no longer open.', { dispatchId });
  if (payeeId && same(payeeId, payerId)) throw fail(422, 'NOT_AVAILABLE', "You can't pay yourself.");
  if (payeeId && !(await payeeReady(payeeId))) throw fail(409, 'PAYEE_NOT_READY', "They can't be paid by card yet. Their payouts aren't set up.");

  // A payment that stands for exactly what is asked for now.
  const standsFor = (payment) => HOLD_STATES.includes(payment.payment_status) && payment.amount_total === amountCents
    && (payment.metadata?.terms_digest || null) === (termsDigest || null)
    && (!payeeId || same(payment.payee_id, payeeId) || Boolean(payment.metadata?.payee_pending));
  const column = columnOf(role);
  const earlier = dispatch[column] ? await readPayment(dispatch[column]) : null;
  if (earlier && earlier.payment_status === 'authorization_failed') {
    // The card was declined on the earlier try: that intent is closed at Stripe before another is made, never left open.
    await release(earlier.id);
  } else if (earlier && HOLD_STATES.includes(earlier.payment_status)) {
    if (standsFor(earlier)) {
      const now = await sync(earlier.id).catch(() => earlier);
      if (now.payment_status === 'authorized') return { payment_id: now.id, state: stateName(now, dispatch), sheet: null };
      if (HOLD_STATES.includes(now.payment_status)) return { payment_id: now.id, state: stateName(now, dispatch), sheet: await sheetOf(now, await secretOf(now)) };
      if ([...CAPTURED_STATES, 'capture_pending'].includes(now.payment_status)) {
        throw fail(409, 'INVALID_STATE', 'This is already paid.', { dispatchId });
      }
      // Sync found the intent failed or was cancelled at Stripe: close if failed and fall through to a fresh hold.
      if (now.payment_status === 'authorization_failed') await release(now.id);
    } else {
      // Other terms: the old hold is let go before a new one is made, so two never stand for one dispatch.
      await release(earlier.id);
    }
  } else if (earlier && [...CAPTURED_STATES, 'capture_pending'].includes(earlier.payment_status)) {
    throw fail(409, 'INVALID_STATE', 'This is already paid.', { dispatchId });
  }

  // What the key ends with: the newest payment ever made for this dispatch and role (whether still named on the row,
  // forgotten by dropHolds/unapprove, or released after a raced claim). A hold made again on the same terms is then
  // a new intent, never Stripe's replay of a cancelled one. One that stands for the same terms is passed over: a second
  // press made it a moment ago and hasn't put it on the row yet. This call then ends on the same key, and is answered
  // with that payment instead of asking Stripe for another.
  const { data: last, error: lastError } = await supabaseAdmin.from('Payment').select('id, payment_status, amount_total, payee_id, metadata')
    .eq('sold_type', META_TYPE).eq('sold_id', dispatch.id).eq('metadata->>role', role)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(5);
  if (lastError) throw unavailable("We couldn't start this payment. Please try again.");
  const before = (last || []).find((payment) => !standsFor(payment))?.id || earlier?.id || 'first';

  const itemRate = saleRateOf(dispatch, role);
  const made = await stripeService().createPaymentIntentForGig({
    payerId,
    // No payee yet: the payer stands in until someone accepts (assignPayee); marked, so it can't be captured as it is.
    payeeId: payeeId || payerId,
    gigId: null,
    amount: amountCents,
    homeId: null,
    metadata: {
      type: META_TYPE, dispatch_id: dispatch.id, role, terms_digest: termsDigest || null,
      ...(payeeId ? {} : { payee_pending: true }),
      ...(role === 'deposit' ? { refundable_deposit: true } : {}),
      ...(itemRate ? { item_sale: 'true' } : {}),
    },
    itemRate,
    description: 'A request on Pantopus',
    // Stripe refuses the same key with anything else in it for a day: another fee is another key.
    idempotencyKey: `dispatch-hold:${dispatch.id}:${role}:${termsDigest || clientRequestId || amountCents}:${before}${itemRate ? `:${itemRate.pct}+${itemRate.fixed_cents}` : ''}`,
    sale: { soldType: META_TYPE, soldId: dispatch.id, basis: 'pantopus' },
  });
  if (!made?.success || !made.paymentId) {
    logger.error('dispatch.hold_not_made', { dispatchId, role, error: made?.error });
    throw unavailable("We couldn't start this payment. Please try again.");
  }
  // A deposit is the payer's own money held: no fee unless part of it is kept (priced then).
  const letGo = () => release(made.paymentId).catch((err) => logger.error('dispatch.unlinked_hold_not_released', { dispatchId, paymentId: made.paymentId, error: err.message }));
  if (role === 'deposit') {
    const { error: unpriced } = await supabaseAdmin.from('Payment').update({ amount_platform_fee: 0, amount_to_payee: amountCents, fee_pct: 0 })
      .eq('id', made.paymentId).in('payment_status', HOLD_STATES);
    // A deposit that could not be marked fee-free is not kept: it would be charged a fee it never carries.
    if (unpriced) {
      await letGo();
      throw unavailable("We couldn't start this payment. Please try again.");
    }
  }
  // The dispatch points at its one live payment of this role. Written only if the dispatch is still open and still
  // names the payment this call started from: a cancel that landed meanwhile, or another hold made at the same
  // moment, wins, and the hold this call made is let go (never left on a card for a dispatch that doesn't name it).
  let claim = supabaseAdmin.from('Dispatch').update({ [column]: made.paymentId }).eq('id', dispatch.id).not('status', 'in', `(${[...CLOSED, 'confirmed', 'recorded'].join(',')})`);
  claim = dispatch[column] ? claim.eq(column, dispatch[column]) : claim.is(column, null);
  const { data: claimed, error } = await claim.select('id');
  if (error || !claimed?.length) {
    // The same request twice at once is one intent (one idempotency key): if the row names it, this call has it too.
    const now = error ? null : await readDispatch(dispatch.id);
    if (!(now && same(now[column], made.paymentId))) {
      await letGo();
      if (error) throw unavailable("We couldn't start this payment. Please try again.");
      throw fail(409, now && [...CLOSED, 'confirmed', 'recorded'].includes(now.status) ? 'INVALID_STATE' : 'PAYMENT_IN_PROGRESS',
        now && [...CLOSED, 'confirmed', 'recorded'].includes(now.status) ? 'This is no longer open.' : 'This payment changed while it was starting. Try again.', { dispatchId });
    }
  }
  const payment = await readPayment(made.paymentId);
  if (!payment || payment.payment_status === 'canceled') {
    throw fail(409, 'PAYMENT_IN_PROGRESS', 'This payment changed while it was starting. Try again.', { dispatchId });
  }
  return {
    payment_id: payment.id,
    state: stateName(payment, dispatch),
    sheet: payment.payment_status === 'authorized' ? null : await sheetOf(payment, made.clientSecret),
  };
}

/** Puts the person who accepted in a hold's payee place, priced for them. Only while the hold is still a hold. */
async function assignPayee(paymentId, payeeId) {
  const payment = await readPayment(paymentId);
  if (!payment || !isDispatchPayment(payment)) throw fail(404, 'NOT_FOUND', 'Not found');
  if (!payment.metadata?.payee_pending) return payment;
  const priced = await priceFor({ role: payment.metadata.role, amountCents: payment.amount_total, payeeId, itemRate: payment.metadata.item_sale === 'true' ? await stripeService().itemRate(payeeId) : null });
  // The intent names its payee too, and a capture is proven against it (stripe/gigPaymentProof.js): it is told first.
  // Safe to repeat; if it fails nothing is saved and the capture path asks again.
  const stripe = require('../../stripe/getStripeClient').getStripeClient();
  await stripe.paymentIntents.update(payment.stripe_payment_intent_id, { metadata: { payee_id: payeeId } });
  const { payee_pending: _pending, ...metadata } = payment.metadata;
  const { data, error } = await supabaseAdmin.from('Payment').update({
    payee_id: payeeId, amount_platform_fee: priced.fee_cents, amount_to_payee: priced.payee_gets_cents, fee_pct: priced.fee_pct, metadata,
  }).eq('id', paymentId).in('payment_status', HOLD_STATES).select('*');
  if (error || !data?.length) throw unavailable();
  return data[0];
}

/**
 * A hold that stands is bound to new terms of the same amount (a Crew Day moved to another day): the card is not asked
 * for again. Only while it is authorized; answers whether it was bound.
 */
async function rebind(paymentId, termsDigest) {
  const payment = await readPayment(paymentId);
  if (!payment || !isDispatchPayment(payment) || payment.payment_status !== 'authorized') return false;
  const { data, error } = await supabaseAdmin.from('Payment').update({ metadata: { ...payment.metadata, terms_digest: termsDigest } })
    .eq('id', paymentId).eq('payment_status', 'authorized').select('id');
  return !error && data.length > 0;
}

/**
 * Whether a payment is the hold for a dispatch's terms as they stand: the same amount and the same digest. A hold made
 * for other terms (an earlier offer, an earlier day) never unlocks or pays for these.
 */
function matchesTerms(payment, dispatch) {
  if (!payment || !dispatch) return false;
  const role = payment.metadata?.role || 'price';
  const amount = role === 'deposit' ? dispatch.deposit_cents : dispatch.price_cents;
  return payment.amount_total === amount && (payment.metadata?.terms_digest || null) === (dispatch.terms_digest || null);
}

/** Whether a service dispatch's price is covered by an authorized hold made for its terms as they stand. */
async function holdCovers(dispatch) {
  const payment = dispatch?.payment_id ? await readPayment(dispatch.payment_id) : null;
  return Boolean(payment && isDispatchPayment(payment) && payment.payment_status === 'authorized' && matchesTerms(payment, dispatch));
}

/**
 * A draft is being sent another way (to businesses, as a free favor, with another crew): any card hold it has is let
 * go and forgotten, so a request that costs nothing can never be paid for, and no stale hold stays on a card.
 * Only while drafting. Answers the row as it is after.
 */
async function dropDraftHolds(dispatch) {
  return dropHolds(dispatch, ['drafting']);
}

/**
 * The same for a dispatch with nobody chosen any more (a Crew Day home whose approval a new price undid): the hold
 * made for that approval is let go and forgotten. Only in the statuses named; never with money already taken.
 */
async function dropHolds(dispatch, statuses) {
  if (!dispatch || !statuses.includes(dispatch.status) || (!dispatch.payment_id && !dispatch.deposit_payment_id)) return dispatch;
  const rows = await paymentsOf(dispatch);
  if (rows.some((payment) => [...CAPTURED_STATES, 'capture_pending'].includes(payment.payment_status))) return dispatch;
  for (const payment of rows) await release(payment.id);
  const { data, error } = await supabaseAdmin.from('Dispatch').update({ payment_id: null, deposit_payment_id: null })
    .eq('id', dispatch.id).in('status', statuses).select('*');
  if (error) throw unavailable();
  return data?.[0] || dispatch;
}

/**
 * Whether a hold this server still reads as standing is gone at Stripe (it lapsed, or the bank took it back, and the
 * webhook that says so hasn't arrived or was missed). When it is, the row is marked so, and the payer can be asked
 * for the card again. Reads only; never lets go a hold that stands. Never throws: unread is "not known to be gone".
 */
async function goneAtStripe(paymentId) {
  try {
    const payment = await readPayment(paymentId);
    if (!payment || !isDispatchPayment(payment)) return false;
    if (payment.payment_status === 'canceled') return true;
    if (payment.payment_status !== 'authorized' || !payment.stripe_payment_intent_id) return false;
    const stripe = require('../../stripe/getStripeClient').getStripeClient();
    const intent = await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id);
    if (intent.status !== 'canceled') return false;
    await release(paymentId).catch(() => {});
    return (await readPayment(paymentId))?.payment_status === 'canceled';
  } catch (err) {
    logger.warn('dispatch.hold_not_checked', { paymentId, error: err.message });
    return false;
  }
}

/**
 * Card holds of the dispatch rail that no dispatch names any more: an undo emptied the dispatch's payment ids and the
 * release that follows failed or never ran (the process stopped between the two). Found from the payment's side,
 * since nothing can reach them from a dispatch: a hold that has stood a day and whose dispatch names it in neither
 * `payment_id` nor `deposit_payment_id` is let go. Only ever a hold (never money taken), so nothing can be lost by
 * it. Answers how many were let go. `now`: the sweep's clock.
 */
async function releaseOrphans(now = Date.now(), limit = 200) {
  // A hold lasts seven days from when it was made: one made a day ago or more lapses within six days from now.
  const madeBefore = new Date(now + 6 * 24 * HOUR).toISOString();
  const { data, error } = await supabaseAdmin.from('Payment').select('id, sold_id')
    .eq('sold_type', META_TYPE).eq('payment_status', 'authorized').is('gig_id', null)
    .not('authorization_expires_at', 'is', null).lte('authorization_expires_at', madeBefore)
    .order('authorization_expires_at', { ascending: true }).limit(limit);
  if (error) throw new Error(error.message);
  let released = 0;
  for (const payment of data || []) {
    try {
      const { data: dispatch, error: unread } = payment.sold_id
        ? await supabaseAdmin.from('Dispatch').select('id, payment_id, deposit_payment_id').eq('id', payment.sold_id).maybeSingle()
        : { data: null, error: null };
      if (unread) continue;
      if (dispatch && (same(dispatch.payment_id, payment.id) || same(dispatch.deposit_payment_id, payment.id))) continue;
      if ((await release(payment.id)) === 'released') {
        released += 1;
        logger.warn('dispatch.orphan_hold_released', { paymentId: payment.id, dispatchId: payment.sold_id || null });
      }
    } catch (err) {
      logger.warn('dispatch.orphan_hold_left', { paymentId: payment.id, error: err.message });
    }
  }
  return released;
}

/**
 * The requests whose card hold ends within half a day, or ended within the last one, the first to end first: read from the
 * payment's side, because a request nothing happened to for days is among the last a list by change would reach.
 */
async function endingSoon(now = Date.now()) {
  const list = await require('./store').everyRow(() => supabaseAdmin.from('Payment').select('id, sold_id, authorization_expires_at')
    .eq('sold_type', META_TYPE).in('payment_status', ['authorized', 'capture_pending']).is('gig_id', null)
    .gte('authorization_expires_at', new Date(now - 24 * HOUR).toISOString()).lte('authorization_expires_at', new Date(now + LAPSE_MARGIN_MS).toISOString()));
  list.sort((a, b) => Date.parse(a.authorization_expires_at) - Date.parse(b.authorization_expires_at));
  const out = [];
  for (const payment of list) {
    const dispatch = await railDispatchOf(payment);
    if (dispatch) out.push(dispatch);
  }
  return out;
}

/** The request for work whose price this payment is, or null. */
async function railDispatchOf(payment) {
  const dispatch = payment.sold_id ? await readDispatch(payment.sold_id) : null;
  return dispatch && RAIL_MODES.includes(dispatch.route_mode) && !dispatch.linked_quote_id && same(dispatch.payment_id, payment.id) ? dispatch : null;
}

/**
 * Charges that began and whose end nobody here heard (Stripe didn't answer, or this server stopped): Stripe is asked what
 * became of each, and that is written down. None is made again here. Answers how many Stripe had charged or let go.
 */
async function learnStalled(now = Date.now()) {
  const list = await require('./store').everyRow(() => supabaseAdmin.from('Payment').select('id, sold_id')
    .eq('sold_type', META_TYPE).eq('payment_status', 'capture_pending').is('gig_id', null).lte('updated_at', new Date(now - STALLED_MS).toISOString()));
  let learned = 0;
  for (const payment of list) {
    try {
      const dispatch = await railDispatchOf(payment);
      if (!dispatch || (await stripeService().resumeStalledCapture(payment.id, { beforeCapture: () => false })) === 'capture_pending') continue;
      learned += 1;
      if (dispatch.status === 'needs_attention') await freeze(dispatch.id);
    } catch (err) {
      logger.warn('dispatch.stalled_charge_unread', { paymentId: payment.id, error: err.message });
    }
  }
  return learned;
}

/**
 * Whether the money a booked dispatch on the rail stands on is there: its price is held or taken. A dispatch that is
 * not on the rail (a favor, a Wave C quote) has nothing to check. The address and the access note of a paid dispatch
 * open only while this is true (D2-INV-2). Unread is no.
 */
async function moneyStands(dispatch) {
  try {
    if (!dispatch || dispatch.linked_quote_id) return true;
    // Paid help and a Crew Day always carry a card hold of their own: without one, or with one that can't be read,
    // the money is not there. Anything else (a favor, an item given or lent free) stands without a payment.
    const mustBePaid = dispatch.dispatch_kind === 'service' && RAIL_MODES.includes(dispatch.route_mode);
    if (!dispatch.payment_id) return !mustBePaid;
    const payment = await readPayment(dispatch.payment_id);
    if (!payment || !isDispatchPayment(payment)) return !mustBePaid;
    if (payment.payment_status === 'authorized') {
      // A hold counts only while it has not lapsed, and (for work) only for the terms as they stand now.
      const live = !payment.authorization_expires_at || Date.parse(payment.authorization_expires_at) > Date.now();
      return live && (!mustBePaid || matchesTerms(payment, dispatch));
    }
    return ['capture_pending', 'refunded_partial', 'disputed', ...CAPTURED_STATES].includes(payment.payment_status);
  } catch (_) {
    return false;
  }
}

// ── Reading where a payment stands ───────────────────────────

/** The rail's own word for a payment's state. `dispatch` (its row) tells whether it is frozen. */
function stateName(payment, dispatch = null) {
  if (!payment) return 'none';
  const frozen = dispatch?.status === 'needs_attention';
  const status = payment.payment_status;
  if (status === 'disputed') return 'disputed';
  if (status === 'canceled') return 'released';
  if (status === 'refunded_full') return 'refunded';
  if (status === 'refunded_partial') return 'refunded_part';
  // Asked for, and not confirmed by Stripe yet: the money is neither back nor the payee's.
  if (status === 'refund_pending') return 'refund_pending';
  if (status === 'capture_pending') return 'capture_pending';
  if (CAPTURED_STATES.includes(status)) return frozen && !payment.transfer_completed_at ? 'frozen' : 'captured';
  if (status === 'authorized') return frozen ? 'frozen' : 'authorized';
  if (['authorize_pending', 'setup_pending', 'ready_to_authorize'].includes(status)) return 'pending';
  return 'none';
}

/**
 * Where a payment stands, for the rail's callers and the serializer.
 * @returns {Promise<object>} { payment_id, role, state, amount_cents, authorized_at, hold_expires_at, captured_cents,
 *   refunded_cents, payout_after, fee_cents, payee_gets_cents, payer_id, payee_id }
 */
async function stateOf(paymentId, dispatch = null) {
  const payment = await readPayment(paymentId);
  if (!payment) return { payment_id: null, state: 'none' };
  const row = dispatch || (payment.sold_id ? await readDispatch(payment.sold_id).catch(() => null) : null);
  const captured = [...CAPTURED_STATES, 'refund_pending', 'refunded_partial', 'refunded_full'].includes(payment.payment_status) && !isHoldGoingBack(payment) ? payment.amount_total : 0;
  // After a refund, also one by the bank that came back: what the payee keeps, and the fee that is left.
  const back = captured > 0 && (payment.refunded_amount > 0 || payment.metadata?.repriced_refunded_amount > 0);
  let [fee, gets] = back ? [require('../businessStatement').lineOf(payment).fee, require('../walletSettlementService').payeeKeeps(payment)] : [payment.amount_platform_fee, payment.amount_to_payee];
  // What still has to go back is nobody's share.
  const sums = captured > 0 && row ? sumsOf(payment, row, row.status === 'refunded' ? await refundsOf(payment.id) : []) : null;
  if (sums?.owed_cents > 0) [fee, gets] = [sums.closed ? 0 : fee, Math.min(gets, sums.keeps_cents)];
  return {
    payment_id: payment.id,
    role: payment.metadata?.role || 'price',
    state: stateName(payment, row),
    amount_cents: payment.amount_total,
    amount_text: money(payment.amount_total),
    authorized_at: payment.payment_status === 'authorized' ? payment.updated_at : null,
    hold_expires_at: HOLD_STATES.includes(payment.payment_status) && payment.authorization_expires_at ? new Date(payment.authorization_expires_at).toISOString() : null,
    captured_cents: captured,
    refunded_cents: payment.refunded_amount || 0,
    payout_after: payoutAfterOf(payment),
    paid_out: Boolean(payment.transfer_completed_at),
    paid_outside: Boolean(paidOutside(payment) || paidByHand(payment)),
    /** What staff paid the payee themselves, outside the payout job. */
    by_hand_cents: paidByHand(payment)?.cents || 0,
    /** What the payer got another way than by a refund of this payment: it is nobody's share and no fee. */
    other_way_cents: paidOutside(payment)?.cents || 0,
    fee_cents: fee,
    payee_gets_cents: gets,
    payee_gets_text: money(gets),
    payer_id: payment.payer_id,
    payee_id: payment.metadata?.payee_pending ? null : payment.payee_id,
  };
}

function payoutAfterOf(payment) {
  if (!CAPTURED_STATES.includes(payment.payment_status)) return null;
  if (payment.payout_after === 'infinity') return null;
  const at = payment.payout_after || payment.cooling_off_ends_at;
  return at ? new Date(at).toISOString() : null;
}

/**
 * Asks Stripe where a hold stands (for when its webhook is late) and answers the Payment row as it then is. Two calls at
 * once both find the hold there and only one may write it down: the other finds it authorized and goes on the same way.
 */
async function sync(paymentId) {
  try {
    await stripeService().syncPaymentAuthorizationStatus(paymentId);
  } catch (err) {
    const now = await readPayment(paymentId);
    if (now?.payment_status !== 'authorized') throw err;
    return now;
  }
  return readPayment(paymentId);
}

// ── Moving the money ─────────────────────────────────────────

/**
 * Takes a hold's money. Never while the payee is still unknown. For a dispatch that needs attention it is refused,
 * unless the caller says `frozen`: a hold about to lapse at Stripe during a problem is then taken and kept back from
 * payout (`payout_after` 'infinity') until the problem is over, so the money is still there for whoever it is found
 * to belong to. An outcome that can't be told yet answers `capture_pending` and is safe to ask again.
 * @returns {Promise<string>} the rail's state after
 */
async function capture(paymentId, { frozen = false, keep = false } = {}) {
  const payment = await readPayment(paymentId);
  if (!payment || !isDispatchPayment(payment)) throw fail(404, 'NOT_FOUND', 'Not found');
  const dispatch = payment.sold_id ? await readDispatch(payment.sold_id) : null;
  const paused = dispatch?.status === 'needs_attention';
  if (paused && !frozen && !keep) throw fail(409, 'INVALID_STATE', 'This is paused while a problem is looked at.', { dispatchId: dispatch.id });
  // Only for work that is booked, under way or confirmed: never for a draft, an offer, terms waiting to be approved
  // again, or a dispatch that is over (money taken there could never be paid out).
  if (dispatch && !paused && !TAKEABLE.includes(dispatch.status)) throw fail(409, 'INVALID_STATE', "This can't be paid for as it stands.", { dispatchId: dispatch.id });
  // And only a hold made for the terms as they stand (a service dispatch's price; an item's terms are Sub-Wave 2C's).
  if (dispatch?.dispatch_kind === 'service' && !CAPTURED_STATES.includes(payment.payment_status) && !matchesTerms(payment, dispatch)) {
    throw fail(409, 'TERMS_CHANGED', 'The terms changed since this was paid for.', { dispatchId: dispatch.id });
  }
  // Taken before and since given back (in part or in full, or on its way), or under a dispute: there is nothing to take. Answered as
  // it stands, never sent to Stripe again.
  if (['refund_pending', 'refunded_partial', 'refunded_full', 'disputed'].includes(payment.payment_status)) return stateName(payment, dispatch);
  if (payment.metadata?.payee_pending) {
    // Someone accepted and the step that names them as the payee didn't finish: it is finished now.
    if (!dispatch?.accepted_fulfiller_id) throw fail(409, 'INVALID_STATE', 'Nobody has taken this yet.', { dispatchId: dispatch?.id });
    await assignPayee(paymentId, dispatch.accepted_fulfiller_id);
  }
  // "Taken only so the hold doesn't lapse" is a mark on the payment (`captured_to_hold`): with it a cancel still gives
  // the money back in full; without it money taken is a confirm's, and the dispatch is confirmed. It is written
  // before a `keep` capture (a stop after the capture must never read as a confirm) and taken off by any capture
  // that is not one: a confirm's capture, also of money kept earlier, is the confirm's from then on.
  const marked = Boolean((await readPayment(paymentId)).metadata?.captured_to_hold);
  if (keep !== marked && (keep ? !CAPTURED_STATES.includes(payment.payment_status) : true)) {
    const now = await readPayment(paymentId);
    const { captured_to_hold: _mark, ...rest } = now.metadata || {};
    const { error } = await supabaseAdmin.from('Payment').update({ metadata: keep ? { ...rest, captured_to_hold: true } : rest }).eq('id', paymentId);
    if (error) throw unavailable();
  }
  if (!CAPTURED_STATES.includes(payment.payment_status)) await invoicePayments().captureAndSettle(paymentId);
  // Taken during a problem or to keep the hold: held back at once. A stop before this line pays nothing out either:
  // the payout job asks `releasable`, which refuses a dispatch that is not confirmed or recorded.
  if (paused || keep) {
    const { error } = await supabaseAdmin.from('Payment').update({ payout_after: 'infinity' }).eq('id', paymentId).is('transfer_completed_at', null);
    if (error) throw unavailable("We couldn't pause this payment. Please try again.");
  }
  return stateName(await readPayment(paymentId), dispatch);
}

/**
 * A hold that would lapse at Stripe within half a day, on work that is booked, under way, reported done or paused for
 * a problem: taken now and kept back from payout until the dispatch is confirmed (or given back in full if it is
 * called off). Without this the card's cover would simply end. A try Stripe never answered is made again. Never after the
 * hold's end: then Stripe is asked whether it is gone. Answers whether it took one.
 */
async function keepBeforeLapse(dispatch, now = Date.now()) {
  if (!['scheduled', 'in_motion', 'reported_done', 'needs_attention'].includes(dispatch.status)) return false;
  // Booked work whose time is over and that nobody started is never charged for: the sweep calls it off (no-show).
  if (dispatch.status === 'scheduled' && dispatch.scheduled_end_at && Date.parse(dispatch.scheduled_end_at) <= now) return false;
  let took = false;
  for (const payment of await paymentsOf(dispatch)) {
    const expires = payment.authorization_expires_at ? Date.parse(payment.authorization_expires_at) : null;
    if (!['authorized', 'capture_pending'].includes(payment.payment_status) || !expires || expires - now > LAPSE_MARGIN_MS || !mayTryAgain(payment, now)) continue;
    if (payment.metadata?.payee_pending && !dispatch.accepted_fulfiller_id) continue;
    if (expires <= now) {
      if (payment.payment_status === 'authorized') await goneAtStripe(payment.id);
      else await stripeService().resumeStalledCapture(payment.id, { release: true });
      continue;
    }
    if (['captured', 'frozen'].includes(await capture(payment.id, { keep: true }))) took = true;
  }
  return took;
}

/** Lets a hold go in full. Safe to repeat; a hold already gone is recorded as gone. Never throws for one that is. */
async function release(paymentId) {
  const payment = await readPayment(paymentId);
  if (!payment || !isDispatchPayment(payment)) return 'none';
  if (payment.payment_status === 'canceled') return 'released';
  if (!HOLD_STATES.includes(payment.payment_status) && payment.payment_status !== 'authorization_failed') return stateName(payment);
  try {
    await stripeService().cancelAuthorization(paymentId, { askStripe: true });
  } catch (err) {
    let now = await readPayment(paymentId);
    if (now?.payment_status !== 'canceled' && now?.metadata?.payee_pending && now.stripe_payment_intent_id) {
      // Naming the payee stopped halfway (the intent was told, this row was not): the intent is put back in step with
      // the row, which is what the release is proven against, and the hold is let go.
      try {
        const stripe = require('../../stripe/getStripeClient').getStripeClient();
        await stripe.paymentIntents.update(now.stripe_payment_intent_id, { metadata: { payee_id: now.payee_id } });
        await stripeService().cancelAuthorization(paymentId, { askStripe: true });
      } catch (again) {
        logger.warn('dispatch.hold_release_retry_failed', { paymentId, error: again.message });
      }
      now = await readPayment(paymentId);
    }
    if (now?.payment_status !== 'canceled') {
      logger.warn('dispatch.hold_not_released', { paymentId, error: err.message });
      throw unavailable("We couldn't release this payment yet. Please try again.");
    }
  }
  return 'released';
}

/**
 * Nothing of a dispatch that is over (cancelled, unfilled) stays on a card or with Pantopus: a hold is let go; money
 * already taken and not paid out is given back in full, once (the same request id every time). Money already paid
 * out can't be undone here: the Pantopus team is told. Answers true when nothing is left to do. Never throws.
 */
async function voidAll(dispatch) {
  let clean = true;
  for (const payment of await paymentsOf(dispatch).catch(() => [])) {
    try {
      let status = payment.payment_status;
      if (status === 'capture_pending') {
        // A charge that began: Stripe says what became of it, and one nobody is carrying out any more is let go.
        await stripeService().resumeStalledCapture(payment.id, { release: true });
        status = (await readPayment(payment.id)).payment_status;
      }
      if (['canceled', 'refunded_full'].includes(status)) continue;
      if (HOLD_STATES.includes(status) || status === 'authorization_failed') { await release(payment.id); continue; }
      if (status === 'capture_pending') { clean = false; continue; }
      if (payment.transfer_completed_at || ['transfer_scheduled', 'transfer_pending', 'transferred'].includes(status)) {
        clean = false;
        void require('../alertingService').sendAlert({
          severity: 'critical', title: 'A closed dispatch has a payment that was paid out',
          message: 'A dispatch is cancelled or unfilled and one of its payments has already gone to the payee. It needs a person.',
          metadata: { dispatch_id: dispatch.id, payment_id: payment.id }, dedup_key: `dispatch-void-paid-out:${payment.id}`,
        }).catch(() => {});
        continue;
      }
      if (status === 'captured_hold' || status === 'refunded_partial') {
        await require('../paymentRefundService').create({
          paymentId: payment.id, amount: null, reason: 'requested_by_customer', actorMode: 'policy',
          requestId: invoicePayments().uuidFrom(`dispatch-void:${payment.id}`), description: 'dispatch closed',
        });
        await recountCustomer(payment);
        continue;
      }
      clean = false;
    } catch (err) {
      clean = false;
      logger.warn('dispatch.void_left_for_sweep', { dispatchId: dispatch.id, paymentId: payment.id, error: err.message });
    }
  }
  return clean;
}

/**
 * Gives captured money back through the one refund path. `actor` 'payee' (in full, by their own tap, before payout) or
 * 'team' (in full or part, any time). The same `requestId` never refunds twice.
 */
async function refund(paymentId, { amountCents = null, actor = 'team', reason = 'requested_by_customer', requestId = null } = {}) {
  const payment = await readPayment(paymentId);
  if (!payment || !isDispatchPayment(payment)) throw fail(404, 'NOT_FOUND', 'Not found');
  if (actor === 'payee' && (amountCents != null || payment.transfer_completed_at)) {
    throw fail(409, 'INVALID_STATE', 'This can only be given back in full, before it is paid out.');
  }
  const done = await require('../paymentRefundService').create({
    paymentId, amount: amountCents, reason, actorMode: 'policy', requestId: requestId || undefined, description: `dispatch ${actor}`,
  });
  await recountCustomer(payment);
  return done;
}

const REFUSED = ['failed', 'canceled'];
const isPaidOut = (payment) => Boolean(payment.transfer_completed_at) || ['transfer_scheduled', 'transfer_pending', 'transferred'].includes(payment.payment_status);
const BY_PAYEE = 'dispatch payee';
const PENDING_WORDS = "A refund was asked for. The bank hasn't confirmed it yet.";

/**
 * All of a payment back, by its payee's own tap. Asking for it isn't the money yet: answers 'returned', 'pending' (Stripe's
 * message, or the refund clock, ends it: onRefundRecorded) or 'refused'. The same tap again is the same refund, until Stripe
 * refused it: then it is a new one.
 * @returns {Promise<'returned'|'pending'|'refused'>}
 */
async function giveBack(paymentId, { requestId }) {
  const { data, error } = await supabaseAdmin.from('PaymentRefundRequest').select('id, status').eq('payment_id', paymentId);
  if (error) throw unavailable();
  const made = new Map((data || []).map((request) => [request.id, request.status]));
  let id = requestId;
  for (let again = 1; REFUSED.includes(made.get(id)); again += 1) id = invoicePayments().uuidFrom(`${requestId}:${again}`);
  let status;
  try {
    status = (await refund(paymentId, { actor: 'payee', requestId: id })).refundRequest?.status;
  } catch (err) {
    if (err.code === 'REFUND_ACTIVE') throw fail(409, 'REFUND_ACTIVE', 'Another refund of this payment is still going through. Try again once it has.');
    // Asked, and Stripe's answer is not known yet: the clock goes on with the same refund.
    if ((await readPayment(paymentId))?.payment_status !== 'refund_pending') throw err;
    // Stripe said no to the question itself, and made no refund: the refund clock asks again, and tells the team when that doesn't help.
    if (err.code === 'refund_refused') {
      throw fail(409, 'REFUND_NOT_TAKEN', "The bank didn't take this refund, so nothing has gone back yet. The money is held, and we ask the bank again.");
    }
    return 'pending';
  }
  if (REFUSED.includes(status)) return 'refused';
  return status === 'succeeded' ? 'returned' : 'pending';
}

const refundRefused = (dispatchId) => fail(409, 'REFUND_REFUSED', "The bank didn't accept this refund, so this money hasn't gone back. Try again, or write to the Pantopus team.", { dispatchId });

/** A refund that we ended ourselves because nobody wants it any more (its last try was refused, and nothing of it went back). The bank refused no refund then. */
const endedByUs = (asked) => asked.status === 'canceled' && /^refused:/.test(asked.provider_status || '');

/**
 * The refunds of these payments, payment id → the newest first. Also what somebody gave back in Stripe's own pages and we never asked for:
 * those have no id. One that we ended is marked `ended`: it counts as never asked for, but where the money is owed back whatever anybody decides (openRefund). One that ended because the bank gave the payer as much after a dispute
 * counts as gone through, while that dispute stands lost.
 */
async function refundsOfMany(paymentIds) {
  const { readByIds } = require('../businessMoney/shared');
  const ids = [...new Set(paymentIds)];
  const [asked, atStripe] = await Promise.all([
    readByIds(ids, (some) => supabaseAdmin.from('PaymentRefundRequest').select('id, payment_id, status, description, amount_cents, provider_refund_id, provider_status, created_at, payment:payment_id(dispute)').eq('operation', 'refund').in('payment_id', some)),
    readByIds(ids, (some) => supabaseAdmin.from('PaymentRefundReceipt').select('payment_id, status, amount_cents, provider_refund_id, created_at:provider_created_at').is('request_id', null).eq('status', 'succeeded').in('payment_id', some)),
  ]).catch(() => { throw unavailable(); });
  const out = new Map(ids.map((id) => [id, []]));
  const { bankGave } = require('../paymentRefundService');
  const counted = asked.map((request) => (endedByUs(request) ? { ...request, ended: true } : bankGave(request, request.payment) ? { ...request, status: 'succeeded' } : request));
  for (const one of [...counted, ...atStripe]) out.get(one.payment_id)?.push(one);
  for (const list of out.values()) list.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return out;
}
const refundsOf = async (paymentId) => (await refundsOfMany([paymentId])).get(paymentId);

/** The newest refund asked for of a payment, or null. */
const newestRefund = async (paymentId) => (await refundsOf(paymentId)).find((one) => one.id && !one.ended) || null;

const DONE = ['confirmed', 'recorded'];

/** What staff wrote down once the payer got what was owed to them another way than by a refund of this payment (settleOutside), or null. */
const paidOutside = (payment) => payment?.metadata?.paid_outside || null;

/** What staff wrote down once they had paid the payee's share themselves, outside the payout job (writePaidByHand), or null. Nothing of this payment is paid out by us after that, and only what is still its payer's is given back. */
const paidByHand = (payment) => payment?.metadata?.paid_by_hand || null;

const isDepositOf = (payment, dispatch) => dispatch?.dispatch_kind === 'item' && (payment.metadata?.role === 'deposit' || same(dispatch.deposit_payment_id, payment.id));

/**
 * The most that somebody asked to have given back of this payment and that the payer still hasn't. Not what we ended ourselves, what came before something that did
 * go back, or what was asked for before the payee was paid all the same. `refunds`: refundsOf. Pure.
 */
function askedBack(payment, refunds) {
  const paidAt = Date.parse(payment.transfer_completed_at);
  let most = 0;
  for (const one of refunds) {
    if (one.status === 'succeeded') break;
    if (one.id && !one.ended && !(Date.parse(one.created_at) <= paidAt)) most = Math.max(most, one.amount_cents);
  }
  return most;
}

/**
 * Whose the money of a taken payment is, whatever anybody decides: what has to go back to its payer, and what its payee keeps. Pure.
 *   - Staff wrote down that the payer got theirs another way (paidOutside): nothing has to go back any more.
 *   - Called off: all of it is the payer's.
 *   - A deposit: all but the part that is kept.
 *   - Ended as `refunded`: that alone says nothing. A dispute that we lost ends a request so as well, and when it is won later the money is the payee's. The payer's is
 *     what was really asked back of this very payment (askedBack), and of a deposit what isn't kept.
 * note_dispute_owed in the database says the same.
 */
function sumsOf(payment, dispatch, refunds) {
  const left = payment.amount_total - (Number(payment.refunded_amount) || 0);
  if (paidOutside(payment)) return { owed_cents: 0, keeps_cents: Math.min(left, paidOutside(payment).keeps_cents), closed: false };
  const ended = dispatch?.status === 'refunded';
  if (!ended && CLOSED.includes(dispatch?.status)) return { owed_cents: left, keeps_cents: 0, closed: true };
  let owed = 0;
  if ((ended || DONE.includes(dispatch?.status)) && isDepositOf(payment, dispatch)) {
    owed = Math.max(0, left - Math.min(Number(dispatch.completion_proof?.deposit?.kept_cents) || 0, payment.amount_total));
  }
  if (ended) owed = Math.min(left, Math.max(owed, askedBack(payment, refunds)));
  return { owed_cents: owed, keeps_cents: left - owed, closed: ended && owed === left };
}

/**
 * What the payee of a request that has ended still has to get, in cents: such a request never pays out by itself, so a person does it (moneyCases 'payee_owed').
 * It ended when we lost a dispute that we won later, or before the owner of a deposit had their part. Without what staff paid them by hand. Pure.
 */
function payeeOwed(payment, dispatch, refunds) {
  if (isPaidOut(payment) || !['captured_hold', 'refunded_partial'].includes(payment.payment_status) || !CLOSED.includes(dispatch?.status)) return 0;
  const sums = sumsOf(payment, dispatch, refunds);
  const share = sums.keeps_cents > 0 ? partRefundShare({ ...payment, refunded_amount: (Number(payment.refunded_amount) || 0) + sums.owed_cents }) : 0;
  return Math.max(0, share - (paidByHand(payment)?.cents || 0));
}

/** What reached the payer since `mark` was written on their payment: how much in all, how much of it by their bank in a dispute (and when it last did), and how much at Stripe. Pure. */
function backSince(payment, mark) {
  const since = Math.max(0, (Number(payment.refunded_amount) || 0) - mark.refunded_before);
  const lost = require('../disputeDesk').entriesOf(payment.dispute).filter((one) => one.status === 'lost' && Date.parse(one.closed_at) >= Date.parse(mark.at));
  const byBank = Math.min(since, lost.reduce((sum, one) => sum + (Number(one.amount_cents) || 0), 0));
  return { since, bank_cents: byBank, stripe_cents: since - byBank, turned: lost.map((one) => one.closed_at).sort().pop() };
}

/** Staff paid the payee by hand, and more of the payment left us since: how much more they have than their share of what is left. Null when there is none. Pure. */
function goneSinceByHand(payment) {
  const hand = paidByHand(payment);
  const back = hand ? backSince(payment, hand) : null;
  const cents = back?.since > 0 ? hand.cents - partRefundShare(payment) : 0;
  return cents > 0 ? { ...back, cents, hand_cents: hand.cents, left_cents: payment.amount_total - (Number(payment.refunded_amount) || 0) } : null;
}

/**
 * The payer had got a part another way (paidOutside), and more of this payment reached them since: how much of it they have twice, how much the bank gave them in a
 * dispute and how much was given back at Stripe, and what went beyond it, out of the owner's part. Also what staff paid the owner by hand. Null when there is none. Pure.
 */
function paidTwice(payment) {
  const outside = paidOutside(payment);
  const { since = 0, ...by } = outside ? backSince(payment, outside) : {};
  if (!(since > 0)) return null;
  const beyond = Math.max(0, since - outside.cents);
  return { ...by, cents: since - beyond, other_way_cents: outside.cents, beyond_cents: beyond, keeps_cents: outside.keeps_cents, hand_cents: paidByHand(payment)?.cents || 0 };
}

/**
 * THE RULE for money that was to go back and didn't. Held money (payout_after 'infinity') that is owed back, or of which a refund was asked for, is always on
 * the staff's list of unresolved money (services/moneyCases.js, 'refund_refused'), or a person resolved it there with a note. This
 * says what stands on that list: one case for a payment, under the refund it answers with (or the payment itself, when none could be asked for), or null.
 * `refunds`: refundsOf.
 *
 *   - Called off or given back, or a deposit that is kept in part: until everything that isn't the payee's has gone back. A newer refund of a part
 *     only changes the sum. Resolving it takes it off the list and pays nobody, but for the kept part of a deposit: the note says how the payer got the rest, and its
 *     owner gets what they keep (settleOutside).
 *   - Anything else: while the newest refund stands refused, and nothing was given back since. Resolving it lets the payee's money go (keptBack), and so does support's
 *     decision that the request goes on (problems.js).
 *
 * onRefundRecorded writes it down, holds the money and gives it its date; finishRefunds does the same again for every such payment,
 * however old, so that no stop in between leaves one out.
 */
function openRefund(payment, refunds, dispatch) {
  if (payment.payment_status === 'refunded_full') return null;
  const standing = refunds.filter((one) => !one.ended);
  const newest = standing[0];
  const sums = { ...sumsOf(payment, dispatch, refunds), ended: CLOSED.includes(dispatch?.status) };
  const as = (asked) => ({ ...sums, asked, subject: asked ? `refund:${asked.id}` : `payment:${payment.id}` });
  if (sums.owed_cents > 0) return as(standing.find((one) => REFUSED.includes(one.status)) || standing.find((one) => one.id) || refunds.find((one) => one.ended) || null);
  if (!newest || !REFUSED.includes(newest.status)) return null;
  const decided = dispatch?.completion_proof?.decision;
  if (decided?.what === 'confirm' && !decided.begun && Date.parse(decided.at) > Date.parse(newest.created_at)) return null;
  return as(newest);
}

const wonLate = (payment) => require('../disputeDesk').wonLate(payment.dispute);
/** When the bank last gave us back what it had taken in a dispute. */
const wonAt = (payment) => require('../disputeDesk').entriesOf(payment.dispute).filter((one) => one.lost_cents && one.status !== 'lost' && one.closed_at).map((one) => one.closed_at).sort().pop();
/** Whether a paid-out payment owes its payer something again: a dispute that we had lost was won, so they have nothing of what the bank had given them. */
const backAfterWin = (payment, dispatch, refunds) => wonLate(payment) && payment.payment_status !== 'disputed' && sumsOf(payment, dispatch, refunds).owed_cents > 0;

/**
 * Whether a payment's payee isn't paid it now: a refund of it is on its way, or didn't go through (openRefund). No clock ends it. Read from
 * the refund itself, whose refusal the database records in the same step that makes the payment an ordinary one again: no moment lies between.
 */
async function keptBack(payment, dispatch) {
  if (paidByHand(payment)) return true;
  const refunds = await refundsOf(payment.id);
  if (sumsOf(payment, dispatch, refunds).owed_cents > 0) return true;
  if (refunds.some((one) => ![...REFUSED, 'succeeded'].includes(one.status))) return true;
  const open = openRefund(payment, refunds, dispatch);
  return Boolean(open) && !(await require('../moneyCases').isLetGo(open.subject));
}

/**
 * Staff resolved a deposit that is kept in part, and wrote how its payer got the rest another way. What the owner keeps becomes their share. The rest is no fee and
 * nobody's income: it stands in `paid_outside` as what the payer got. From here on no refund of ours goes out for this payment (paymentRefundService.create), and one made at Stripe all the same takes nothing from
 * the owner (settle_payment_refund_wallet). Any number of times. Answers whether it is one.
 */
async function settleOutside(paymentId, { adminId = null } = {}) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop -- the next try starts from what the other writer left
    const payment = await readPayment(paymentId);
    if (paidOutside(payment)) return true;
    // eslint-disable-next-line no-await-in-loop
    const dispatch = payment?.sold_id && !isPaidOut(payment) ? await readDispatch(payment.sold_id) : null;
    // eslint-disable-next-line no-await-in-loop
    const sums = isDepositOf(payment, dispatch) ? sumsOf(payment, dispatch, await refundsOf(payment.id)) : null;
    if (!sums || sums.closed || !(sums.owed_cents > 0) || !(sums.keeps_cents > 0) || !['captured_hold', 'refunded_partial'].includes(payment.payment_status)) return false;
    const outside = { cents: sums.owed_cents, keeps_cents: sums.keeps_cents, refunded_before: payment.refunded_amount || 0, at: new Date().toISOString(), by: adminId, share_before: payment.amount_to_payee };
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await supabaseAdmin.from('Payment').update({ amount_to_payee: sums.keeps_cents, metadata: { ...payment.metadata, paid_outside: outside } })
      .eq('id', payment.id).eq('updated_at', payment.updated_at).eq('payment_status', payment.payment_status).is('transfer_completed_at', null).select('id');
    if (error) throw unavailable();
    if (data.length) return true;
  }
  throw unavailable();
}

/** Opened again before its owner was paid: it is owed back as before. Answers false once the owner has their part: then it stays as it ended. */
async function takeBackOutside(paymentId) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    const payment = await readPayment(paymentId);
    const outside = paidOutside(payment);
    if (!outside) return true;
    if (isPaidOut(payment)) return false;
    const { paid_outside: gone, ...metadata } = payment.metadata;
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await supabaseAdmin.from('Payment').update({ amount_to_payee: gone.share_before, metadata, payout_after: 'infinity' })
      .eq('id', payment.id).eq('updated_at', payment.updated_at).is('transfer_completed_at', null).select('id');
    if (error) throw unavailable();
    if (data.length) return true;
  }
  throw unavailable();
}

/**
 * Staff paid the payee's share of a request that has ended themselves: how much, when and who, on the payment itself. From here on it isn't paid out (keptBack), and a
 * new refund of ours gives back only what is still the payer's (reserve_payment_refund_before_stop_fence in the database, with the payment locked). `cents`: what their page showed. Any number of times. Answers false when that isn't what is owed any more.
 */
async function writePaidByHand(paymentId, { adminId, cents }) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop -- the next try starts from what the other writer left
    const payment = await readPayment(paymentId);
    // eslint-disable-next-line no-await-in-loop
    const dispatch = payment?.sold_id ? await readDispatch(payment.sold_id) : null;
    // eslint-disable-next-line no-await-in-loop
    if (!dispatch || !(cents > 0) || payeeOwed(payment, dispatch, await refundsOf(payment.id)) !== cents) return false;
    const before = paidByHand(payment);
    const mark = { cents: cents + (before?.cents || 0), refunded_before: payment.refunded_amount || 0, at: new Date().toISOString(), by: adminId, ...(before ? { before } : {}) };
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await supabaseAdmin.from('Payment').update({ payout_after: 'infinity', metadata: { ...payment.metadata, paid_by_hand: mark } })
      .eq('id', payment.id).eq('updated_at', payment.updated_at).eq('payment_status', payment.payment_status).is('transfer_completed_at', null).select('id');
    if (error) throw unavailable();
    if (data.length) return true;
  }
  throw unavailable();
}

/** What staff wrote last about paying the payee by hand, if that was after `since`. Null when there is none. Pure. */
const handSince = (payment, since) => { const mark = paidByHand(payment); return mark && Date.parse(mark.at) > Date.parse(since) ? mark : null; };
/** How much staff paid the payee by hand since then, in cents. */
async function paidByHandSince(paymentId, since) {
  const mark = handSince(await readPayment(paymentId), since);
  return mark ? mark.cents - (mark.before?.cents || 0) : 0;
}

/** Opened again: they weren't paid after all, and it is owed as before. Only what was written since this case came up (`since`): what they were paid before that stays. */
async function takeBackPaidByHand(paymentId, since) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    const payment = await readPayment(paymentId);
    const mark = handSince(payment, since);
    if (!mark) return;
    const { paid_by_hand: _gone, ...metadata } = payment.metadata;
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await supabaseAdmin.from('Payment').update({ metadata: mark.before ? { ...metadata, paid_by_hand: mark.before } : metadata })
      .eq('id', payment.id).eq('updated_at', payment.updated_at).select('id');
    if (error) throw unavailable();
    if (data.length) return;
  }
  throw unavailable();
}

/** Its payout has no date any more: no clock pays it, and nobody reads that the payout job tries again. */
async function holdBack(payment) {
  const { error } = await supabaseAdmin.from('Payment').update({ payout_after: 'infinity' }).eq('id', payment.id).is('transfer_completed_at', null)
    .in('payment_status', [...CAPTURED_STATES, 'refunded_partial']).or('payout_after.is.null,payout_after.neq.infinity');
  if (error) throw unavailable();
}

/** What openRefund says stays: held, and staff have it on their list. Answers false when they had it before. */
async function keepRefused(payment, { asked, subject, owed_cents: owed }) {
  await holdBack(payment);
  return require('../moneyCases').report(subject, { kind: 'refund_refused', cents: owed || asked.amount_cents, refund_id: asked?.provider_refund_id, intent_id: payment.stripe_payment_intent_id });
}

const A_DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Stripe said how a refund of a request's payment stands (services/paymentRefundService.js afterRecorded: the call itself, a
 * message from Stripe, or the clock). One that the payee gave back ends the request only now that the money is back, or opens it
 * again when it was refused. Staff hear of every refused one, and nothing of it is paid out (keptBack). Once nothing keeps what is left of it back (a part
 * was given back after all, staff let it go), it gets its two days. Any number of times.
 */
async function onRefundRecorded(payment) {
  if (!payment || !isDispatchPayment(payment) || !payment.sold_id) return;
  if (payment.refunded_amount > 0) await recountCustomer(payment);
  const refunds = await refundsOf(payment.id);
  const asked = refunds.find((one) => one.id && !one.ended);
  // (Refused, and then all of it given back in Stripe's own pages: it is back.)
  const refused = Boolean(asked) && REFUSED.includes(asked.status) && payment.payment_status !== 'refunded_full';
  const dispatch = await readDispatch(payment.sold_id);
  if (!dispatch) return;
  const done = DONE.includes(dispatch.status);
  const waiting = Boolean(dispatch.completion_proof?.giving_back);
  if (done) await dateAgain(payment, dispatch);
  const paidOut = isPaidOut(payment);
  // What was called off gives its money back by itself (voidAll, for days): one that no bank refused is a case only once that took long.
  let open = !paidOut && (done || !waiting) && payment.payment_status !== 'refund_pending' ? openRefund(payment, refunds, dispatch) : null;
  // One that the bank took a part of before (a lost dispute) is refused every refund of ours, so nothing comes of waiting.
  if (open && !REFUSED.includes(open.asked?.status) && payment.dispute_status !== 'lost'
    && Date.now() - Date.parse(open.asked?.created_at || dispatch.closed_at || dispatch.confirmed_at || dispatch.updated_at) < A_DAY_MS) open = null;
  if (open && (await keptBack(payment, dispatch))) open.news = (await keepRefused(payment, open)) !== false;
  // Its payee has what is theirs, and a dispute that we had lost was won since: the bank gave us what the payer should have.
  if (paidOut && backAfterWin(payment, dispatch, refunds)) {
    const late = openRefund(payment, refunds, dispatch);
    await require('../moneyCases').report(late.subject, { kind: 'refund_refused', cents: late.owed_cents, refund_id: late.asked?.provider_refund_id, intent_id: payment.stripe_payment_intent_id });
  }
  // The request has ended, and its payee hasn't got what is theirs: no clock pays it.
  const owedToPayee = payeeOwed(payment, dispatch, refunds);
  if (owedToPayee) await holdBack(payment);
  // The payer got it another way, and now from this payment too. (What its payee still has to get stands there as well.)
  const twice = paidTwice(payment);
  if (twice) await require('../moneyCases').report(`payment:${payment.id}`, { kind: 'paid_twice', cents: twice.cents, pay_cents: owedToPayee || null, turned: [twice.turned, owedToPayee ? wonAt(payment) : null].filter(Boolean).sort().pop(), intent_id: payment.stripe_payment_intent_id });
  // Staff paid the payee by hand, and the money left us since.
  const gone = twice ? null : goneSinceByHand(payment);
  if (gone) await require('../moneyCases').report(`payment:${payment.id}`, { kind: 'hand_paid_gone', cents: gone.cents, turned: gone.turned, intent_id: payment.stripe_payment_intent_id });
  // (While something still has to go back, that stands there first.)
  const first = owedToPayee ? openRefund(payment, refunds, dispatch) : null;
  if (owedToPayee && !twice && (!first || await require('../moneyCases').isLetGo(first.subject))) {
    await require('../moneyCases').report(`payment:${payment.id}`, { kind: 'payee_owed', cents: owedToPayee, pay_cents: owedToPayee, turned: wonAt(payment), intent_id: payment.stripe_payment_intent_id });
  }
  // (Of a paused one that support gave back, goods/money.js tells staff itself.)
  if (open?.news || (refused && paidOut && !waiting)) {
    void require('../alertingService').sendAlert({
      severity: 'critical', title: "A refund of a request's payment didn't go through",
      message: paidOut ? 'The payee was paid already, and the payer has nothing back. Settle it by hand.'
        : 'Money that was to go back to the payer is still here. It is held: see the list of unresolved money.',
      metadata: { dispatch_id: dispatch.id, payment_id: payment.id, status: dispatch.status }, dedup_key: `dispatch-refund-refused:${(open?.asked || asked || payment).id}`,
    }).catch(() => {});
  }
  if (!asked || (!refused && payment.payment_status !== 'refunded_full')) return;
  if (asked.description !== BY_PAYEE || !(done || waiting)) return;
  if (dispatch.dispatch_kind === 'item') await require('./goods/money').afterGiveBack(dispatch);
  else await require('./lifecycle').afterGiveBack(dispatch, asked, refused);
}

const ANSWERED_BACK_MS = 90 * 24 * 60 * 60 * 1000;
/**
 * Refunds that were answered while the step after it did not finish (jobs/dispatchSweep.js): a finished request whose money is back
 * ends, and one whose refund was refused is open again, held and on the staff's list. Also every payment that
 * had a refund and isn't paid out, however long ago: it is on that list, or gets its date (openRefund). Answers how many ended.
 */
async function finishRefunds(now = Date.now()) {
  const { readAllRows } = require('../businessMoney/shared');
  const asked = await readAllRows((from, to) => supabaseAdmin.from('PaymentRefundRequest')
    .select('id, status, description, payment:payment_id!inner(id, sold_id, sold_type, payment_status, transfer_completed_at)', { count: 'exact' })
    .eq('operation', 'refund').eq('payment.sold_type', 'dispatch').in('status', ['succeeded', ...REFUSED])
    .gt('updated_at', new Date(now - ANSWERED_BACK_MS).toISOString()).lt('updated_at', new Date(now - 2 * 60 * 1000).toISOString()).order('id').range(from, to));
  const open = new Map();
  for (const { status, description, payment } of asked) {
    const back = description === BY_PAYEE && payment.payment_status === 'refunded_full';
    if (payment.sold_id && (back || (REFUSED.includes(status) && !isPaidOut(payment) && payment.payment_status !== 'refunded_full'))) open.set(payment.id, payment.sold_id);
  }
  const standingYet = await readAllRows((from, to) => supabaseAdmin.from('Payment').select('id, sold_id, role:metadata->>role, refunds:PaymentRefundRequest(id)', { count: 'exact' })
    .eq('sold_type', 'dispatch').in('payment_status', ['captured_hold', 'refunded_partial']).is('transfer_completed_at', null).order('id').range(from, to));
  for (const payment of standingYet) if (payment.sold_id) open.set(payment.id, payment.sold_id);
  // Looked at again all the same: paid out and a dispute won since, or a payer or payee who had got it another way (backAfterWin, paidTwice, goneSinceByHand).
  const paidYet = await readAllRows((from, to) => supabaseAdmin.from('Payment').select('id, sold_id, dispute, amount_total, amount_to_payee, refunded_amount, metadata', { count: 'exact' })
    .eq('sold_type', 'dispatch').or('and(transfer_completed_at.not.is.null,dispute_status.eq.won),metadata->paid_outside.not.is.null,metadata->paid_by_hand.not.is.null').order('id').range(from, to));
  const again = new Map();
  for (const payment of paidYet) {
    if (payment.sold_id && (wonLate(payment) || paidTwice(payment) || goneSinceByHand(payment))) again.set(payment.id, payment.sold_id);
  }
  for (const [id, soldId] of again) open.set(id, soldId);
  const ids = [...new Set(open.values())];
  const standing = new Map();
  const left = new Set([...standingYet.map((payment) => payment.id), ...again.keys()]);
  const unasked = new Set(standingYet.filter((payment) => !payment.refunds.length && payment.role !== 'deposit').map((payment) => payment.id));
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabaseAdmin.from('Dispatch').select('id, status').in('id', ids.slice(i, i + 100)).in('status', [...DONE, ...CLOSED]);
    if (error) throw unavailable();
    for (const row of data) standing.set(row.id, row.status);
  }
  let ended = 0;
  for (const [paymentId, dispatchId] of open) {
    const was = standing.get(dispatchId);
    if (!was || (was === 'refunded' && !left.has(paymentId))) continue;
    // Nothing was ever asked back of it, and it is finished: an ordinary payment that waits for its payout.
    if (unasked.has(paymentId) && !CLOSED.includes(was)) continue;
    try {
      await onRefundRecorded(await readPayment(paymentId));
      if (was !== 'refunded' && (await readDispatch(dispatchId))?.status === 'refunded') ended += 1;
    } catch (err) {
      logger.warn('dispatch.refund_not_finished', { dispatchId, paymentId, error: err.message });
    }
  }
  return ended;
}

/**
 * After a refund of money a business was paid on the rail (a crew): the business's record of this customer is counted
 * again, as an invoice's refund does it (services/businessCustomers). A person who helped keeps no such record.
 * Never throws.
 */
async function recountCustomer(payment) {
  try {
    const dispatch = payment?.sold_id ? await readDispatch(payment.sold_id) : null;
    if (dispatch?.accepted_fulfiller_type !== 'business' || !same(dispatch.accepted_fulfiller_id, payment.payee_id)) return;
    await require('../businessCustomers').recountBusinessCustomer(payment.payee_id, payment.payer_id);
  } catch (err) {
    logger.warn('dispatch.customer_not_recounted', { paymentId: payment?.id, error: err.message });
  }
}

/**
 * What each of these payments was for, for a payment history: "Moving · Lena H." (a business by its name) to whoever paid, "Moving" to whoever was
 * paid; an item goes by its title. Only the payments of requests are in the answer, and one that can't be read is left out.
 * @returns {Promise<Map<string, string>>} payment id → its title
 */
async function titlesFor(list, viewerId) {
  const out = new Map();
  const mine = (list || []).filter((payment) => isDispatchPayment(payment) && isUuid(payment.metadata?.dispatch_id));
  if (!mine.length) return out;
  const { data, error } = await supabaseAdmin.from('Dispatch').select('id, dispatch_kind, accepted_fulfiller_type, scope_packet').in('id', [...new Set(mine.map((payment) => payment.metadata.dispatch_id))]);
  if (error) {
    logger.warn('dispatch.titles_unread', { error: error.message });
    return out;
  }
  const rows = new Map((data || []).map((row) => [row.id, row]));
  for (const payment of mine) {
    const row = rows.get(payment.metadata.dispatch_id);
    const what = row?.dispatch_kind === 'item' ? row.scope_packet?.item_specs?.title : row?.scope_packet?.category_label;
    if (!what) continue;
    const doer = same(payment.payer_id, viewerId) && !payment.metadata.payee_pending && payment.payee
      ? (row.accepted_fulfiller_type === 'business' ? payment.payee.name : require('./people').firstNameOf(payment.payee)) : null;
    out.set(payment.id, [String(what).slice(0, 80), row.dispatch_kind === 'item' ? null : doer].filter(Boolean).join(' · '));
  }
  return out;
}

/** The payments a dispatch carries (its price or rental fee; its deposit). */
async function paymentsOf(dispatch) {
  const ids = [dispatch.payment_id, dispatch.deposit_payment_id].filter(Boolean);
  const rows = await Promise.all(ids.map(readPayment));
  return rows.filter((row) => row && isDispatchPayment(row));
}

/**
 * A dispatch needs attention: its captured money not yet paid out is held (the payout job passes over `infinity`). Its
 * uncaptured holds are frozen by the dispatch's own status, which `capture` and the sweep read.
 */
async function freeze(dispatchId) {
  const dispatch = await readDispatch(dispatchId);
  if (!dispatch) return;
  for (const payment of await paymentsOf(dispatch)) {
    if (!CAPTURED_STATES.includes(payment.payment_status) || payment.transfer_completed_at || payment.payout_after === 'infinity') continue;
    const { error } = await supabaseAdmin.from('Payment').update({ payout_after: 'infinity' }).eq('id', payment.id).is('transfer_completed_at', null);
    if (error) throw unavailable("We couldn't pause this payment. Please try again.");
  }
}

/** Whether a payment waits for its refund, or for what becomes of a refused one: then no end of a problem sends it on. */
const waitsForRefund = async (payment, dispatch) => payment.payment_status === 'refund_pending' || keptBack(payment, dispatch);

/** The problem is over: held money goes out 48 hours from now, as any captured payment does. What was to go back stays (keptBack). */
async function unfreeze(dispatchId) {
  const dispatch = await readDispatch(dispatchId);
  if (!dispatch) return;
  for (const payment of await paymentsOf(dispatch)) await dateAgain(payment, dispatch);
}

/** One held payment gets its 48 hours, unless something still keeps it back. */
async function dateAgain(payment, dispatch) {
  if (payment.payout_after !== 'infinity' || payment.payment_status === 'disputed' || await waitsForRefund(payment, dispatch)) return;
  const { error } = await supabaseAdmin.from('Payment').update({ payout_after: new Date(Date.now() + PAYOUT_AFTER_MS).toISOString() })
    .eq('id', payment.id).eq('payout_after', 'infinity').neq('payment_status', 'disputed').is('transfer_completed_at', null);
  if (error) throw unavailable();
}

/** What the payee gets of a payment refunded in part: all that is left of a deposit, of a price the share it had. Pure. */
function partRefundShare(payment) {
  const left = payment.amount_total - (Number(payment.refunded_amount) || 0);
  if ((payment.metadata?.role || 'price') === 'deposit') return paidOutside(payment) ? Math.min(left, paidOutside(payment).keeps_cents) : left;
  const before = payment.metadata?.original_to_payee_cents ?? payment.amount_to_payee;
  return Math.min(left, Math.max(0, Math.round((before * left) / payment.amount_total)));
}

/**
 * A dispatch payment refunded in part (a deposit kept in part; a part refund by the Pantopus team) is paid out for
 * what is left. The payee's share is priced again for exactly what was refunded: a deposit carries no fee, so what is
 * left of it is theirs whole; a price keeps the share it had (the fee shrinks with it). Then the database pays it out
 * under the payment's lock (`dispatch_payment_release_after_partial_refund`), once, and only for a dispatch that is
 * confirmed or recorded. Safe to repeat. Answers the paid-out Payment row when it was paid out now, else null.
 */
async function releaseAfterPartRefund(paymentId) {
  let payment = await readPayment(paymentId);
  if (!payment || !isDispatchPayment(payment) || payment.payment_status !== 'refunded_partial') return null;
  const refunded = Number(payment.refunded_amount) || 0;
  const left = payment.amount_total - refunded;
  if (refunded <= 0 || left <= 0) return null;
  if (!(await releasable(payment))) return null;
  if (String(payment.metadata?.repriced_refunded_amount ?? '') !== String(refunded)) {
    const before = {
      to_payee: payment.metadata?.original_to_payee_cents ?? payment.amount_to_payee,
      fee: payment.metadata?.original_platform_fee_cents ?? (payment.amount_platform_fee || 0),
    };
    const toPayee = partRefundShare(payment);
    const { data, error } = await supabaseAdmin.from('Payment').update({
      // What the payer got another way is no fee.
      amount_to_payee: toPayee, amount_platform_fee: paidOutside(payment) ? before.fee : left - toPayee,
      metadata: { ...payment.metadata, repriced_refunded_amount: refunded, original_to_payee_cents: before.to_payee, original_platform_fee_cents: before.fee },
    }).eq('id', payment.id).eq('payment_status', 'refunded_partial').eq('refunded_amount', refunded).is('transfer_completed_at', null).select('*');
    if (error) throw unavailable();
    // Refunded again in the meantime: priced on the next run.
    if (!data?.length) return null;
    [payment] = data;
  }
  const { data: out, error: failed } = await supabaseAdmin.rpc('dispatch_payment_release_after_partial_refund', { p_payment_id: payment.id });
  if (failed || !out || out.error) {
    // Not due yet, a refund still going through, a dispute open: it waits for a later run.
    if (failed || !['NOT_DUE', 'REFUND_IN_PROGRESS', 'REFUND_JUST_REFUSED', 'DISPUTED', 'NOT_RELEASABLE'].includes(out?.error)) {
      logger.warn('dispatch.part_refund_not_released', { paymentId: payment.id, error: failed?.message || out?.error });
    }
    return null;
  }
  return out.changed ? out.payment : null;
}

/**
 * What the payout job asks before paying a dispatch payment out: its dispatch is confirmed or recorded (so it is not
 * frozen, cancelled or still open), its payee is known, and nothing of it was to go back (keptBack). Unread is no.
 */
async function releasable(payment) {
  try {
    // The payout job reads a payment's metadata, not its sold_id: either names the dispatch.
    const dispatchId = payment.sold_id || payment.metadata?.dispatch_id;
    if (payment.metadata?.payee_pending || !isUuid(dispatchId)) return false;
    const dispatch = await readDispatch(dispatchId);
    return Boolean(dispatch) && ['confirmed', 'recorded'].includes(dispatch.status) && !(await keptBack(payment, dispatch));
  } catch (err) {
    logger.warn('dispatch.releasable_unread', { paymentId: payment.id, error: err.message });
    return false;
  }
}

/** What a payment's own parties read of it (the serializer's `payment` key); the payee's part only for the payee. */
async function viewFor(dispatch, viewerUserId) {
  const out = [];
  for (const payment of await paymentsOf(dispatch)) {
    const state = await stateOf(payment.id, dispatch);
    const payee = same(state.payee_id, viewerUserId);
    // Its refund was refused: it is held, and nobody reads that it is simply paid. (A problem's own hold reads the same.)
    // eslint-disable-next-line no-await-in-loop -- one or two payments, and only one that was taken and not paid out
    if (state.state === 'captured' && !state.paid_out && !state.by_hand_cents && await keptBack(payment, dispatch)) state.state = 'frozen';
    // For whoever paid, when their bank sent a refund back.
    const returnedRefunds = require('../returnedRefunds');
    // eslint-disable-next-line no-await-in-loop -- one or two payments, and only a refunded one
    const returned = !payee && state.refunded_cents > 0 ? (await returnedRefunds.shownFor([payment.id])).get(payment.id) : null;
    const note = returned ? returnedRefunds.payerReads(state.refunded_cents, returned).note : null;
    out.push({
      role: state.role, state: state.state, amount_cents: state.amount_cents, amount_text: state.amount_text,
      captured_cents: state.captured_cents, refunded_cents: state.refunded_cents, hold_expires_at: state.hold_expires_at,
      ...(note ? { refund_note: `${note}.` } : {}),
      ...(state.other_way_cents ? { other_way_cents: state.other_way_cents, other_way_text: `${money(state.other_way_cents)} went back another way, not to the card.` } : {}),
      // Pantopus paid its payee itself, outside the payout job: they have it, and read how. ("You get …" on every screen.)
      ...(payee && state.by_hand_cents ? { payout_after: null, paid_out: true, fee_cents: state.fee_cents, payee_gets_cents: state.by_hand_cents, payee_gets_text: `${money(state.by_hand_cents)}, which Pantopus paid you another way` }
        : payee ? { payout_after: state.paid_out ? null : state.payout_after, paid_out: state.paid_out, fee_cents: state.fee_cents, payee_gets_cents: state.payee_gets_cents, payee_gets_text: state.payee_gets_text } : { payout_after: null }),
    });
  }
  return out;
}

/**
 * The payer's bank disputes a dispatch payment: the dispatch is paused with it (anything of it not yet paid out is
 * held, and it needs attention until the Pantopus team has looked). Wave A's own dispute handling has already
 * frozen the payment itself and told both people.
 */
async function pauseForDispute(dispatch, payment) {
  await freeze(dispatch.id);
  const from = ['scheduled', 'changed', 'in_motion', 'reported_done', 'confirmed', 'recorded'];
  if (!from.includes(dispatch.status)) return;
  const moved = await require('./store').transition(dispatch.id, from, 'needs_attention', { actor: 'system' });
  if (moved.replayed) return;
  void require('../alertingService').sendAlert({
    severity: 'warning',
    title: 'A dispatch payment is disputed',
    message: "The payer's bank opened a dispute. The dispatch is paused and its payouts are held.",
    metadata: { dispatch_id: dispatch.id, payment_id: payment.id },
    dedup_key: `dispatch-dispute:${dispatch.id}`,
  }).catch((err) => logger.warn('dispatch.dispute_alert_failed', { dispatchId: dispatch.id, error: err.message }));
}

/**
 * The bank closed a dispute on a dispatch payment. All of it went back to the payer: the dispatch ends as refunded.
 * Otherwise (won, or lost in part) a dispatch that was confirmed before the pause goes back to recorded and its held
 * payout goes on. One paused before it was confirmed stays paused: that pause may also be a person's own report, and
 * the requester's confirm ends it. The status first, then the release.
 */
async function afterDispute(dispatch, payment, won) {
  if (!won) await recountCustomer(payment);
  const store = require('./store');
  // All of the dispatch's payment went back to the payer (lost in full, or refunded in full before closing): refunded,
  // also if pauseForDispute had missed moving a confirmed/recorded row to needs_attention.
  if (payment.payment_status === 'refunded_full' && same(payment.id, dispatch.payment_id)) {
    if (['needs_attention', 'confirmed', 'recorded'].includes(dispatch.status)) {
      await store.transition(dispatch.id, ['needs_attention', 'confirmed', 'recorded'], 'refunded', { actor: 'system' });
    }
    return;
  }
  if (dispatch.status === 'recorded') {
    // A redelivery after the move succeeded and an earlier unfreeze failed: let held payouts go on if nothing is still disputed.
    if (!(await paymentsOf(dispatch)).some((row) => row.payment_status === 'disputed')) await unfreeze(dispatch.id);
    return;
  }
  if (dispatch.status !== 'needs_attention') return;
  // Keep the dispatch paused if another payment on it is still disputed.
  if ((await paymentsOf(dispatch)).some((row) => row.payment_status === 'disputed')) return;
  if (!dispatch.confirmed_at) return;
  await store.transition(dispatch.id, ['needs_attention'], 'recorded', { actor: 'system' });
  await unfreeze(dispatch.id);
}

/**
 * A dispatch payment changed at Stripe (the webhook, or a sync): the dispatch moves on with it. Item dispatches are
 * Sub-Wave 2C's (its own module, when it is there). Never throws.
 */
async function onPaymentEvent(payment, event) {
  try {
    if (!isDispatchPayment(payment) || !payment.sold_id) return;
    const dispatch = await readDispatch(payment.sold_id);
    if (!dispatch) return;
    if (dispatch.dispatch_kind === 'item') {
      let goods = null;
      try { goods = require('./goods'); } catch { goods = null; }
      if (goods?.onPaymentEvent) await goods.onPaymentEvent({ payment, event });
      return;
    }
    if (event === 'authorized' && dispatch.status === 'reported_done' && same(dispatch.payment_id, payment.id)) return void (await require('./afterDone').heldAgain(dispatch, payment));
    if (event === 'disputed') return void (await pauseForDispute(dispatch, payment));
    if (event === 'dispute_won' || event === 'dispute_lost') return void (await afterDispute(dispatch, payment, event === 'dispute_won'));
    if (dispatch.route_mode === 'crew_day') await require('./crewDays').onPaymentEvent({ dispatch, payment, event });
    else await require('./people').onPaymentEvent({ dispatch, payment, event });
  } catch (err) {
    logger.warn('dispatch.payment_event_skipped', { paymentId: payment?.id, event, error: err.message });
  }
}

module.exports = {
  META_TYPE, MIN_CENTS, MAX_CENTS, HOLD_STATES, CAPTURED_STATES, TAKEABLE,
  isDispatchPayment, readPayment, payeeReady, priceFor, saleRateOf, hold, assignPayee, rebind, stateOf, stateName, sync, capture, release, refund, giveBack, refundRefused, newestRefund, refundsOfMany, openRefund, backAfterWin, payeeOwed, paidTwice, goneSinceByHand, settleOutside, takeBackOutside, writePaidByHand, paidByHandSince, takeBackPaidByHand, onRefundRecorded, finishRefunds, waitsForRefund, REFUSED, BY_PAYEE, PENDING_WORDS,
  freeze, unfreeze, releasable, paymentsOf, titlesFor, viewFor, onPaymentEvent, sheetOf,
  stalled, mayTryAgain, endingSoon, learnStalled, matchesTerms, holdCovers, dropDraftHolds, dropHolds, goneAtStripe, moneyStands, keepBeforeLapse, voidAll, partRefundShare, releaseAfterPartRefund, releaseOrphans,
};
