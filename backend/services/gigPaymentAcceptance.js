const { createHash } = require('node:crypto');
const db = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const stripeService = require('../stripe/stripeService');
const { agreedFee, rateFor } = require('./taskFee');
const { getStripeClient } = require('../stripe/getStripeClient');
const { conflict, assertPaymentTerms, NEVER_PAID } = require('../stripe/gigPaymentProof');

// The clock takes an attempt's row and then the task (guard_gig_stop_acceptance), a booking the task and then the row: when both begin together the database lets one
// go (40P01), or one waits too long (55P03, after five seconds, so only once more). All that the function did is undone by then, and nothing but the database is asked
// in between. No other error is asked again: 40001 is PostgREST's own to repeat.
const AGAIN = { '40P01': 2, '55P03': 1 };
async function rpc(name, args, key) {
  let { data, error } = await db.rpc(name, args);
  for (let tries = 0; error && tries < (AGAIN[error.code] || 0); tries += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 50 + Math.random() * 200); });
    ({ data, error } = await db.rpc(name, args));
  }
  if (error) throw Object.assign(new Error('Could not save payment progress. Please retry.'), { statusCode: 503 });
  if (data?.error === 'FORBIDDEN') throw Object.assign(new Error('Your permission to manage this gig has changed.'), { statusCode: 403 });
  if (data?.error === 'BEING_BOOKED') throw Object.assign(conflict('I’m booking this one right now. Look again in a moment.'), { code: 'BEING_BOOKED' });
  if (!data || data.error || (key && !data[key])) {
    throw conflict(data?.error === 'NOT_FOUND' ? 'Payment acceptance not found' : 'Payment acceptance has changed. Please retry.');
  }
  return data;
}
const terms = (gig, payeeId, amount) => ({ gigId: gig.id, payerId: gig.user_id, payeeId, amount });

// Bind an owner's command to the completion loaded by the existing screen.
// This digest grants no access; every command still requires current authority.
function completionReview(gig) {
  if (gig?.status !== 'completed' || !gig.worker_completed_at
    || !Number.isFinite(Date.parse(gig.worker_completed_at))) return null;
  const price = Number(gig.price);
  if (gig.price == null || !Number.isFinite(price) || price < 0) return null;
  // Keep PostgreSQL's full fractional precision; JS Date would round microseconds.
  const dates = ['accepted_at', 'started_at', 'worker_completed_at'].map(key => gig[key] ?? null);
  return createHash('sha256').update(JSON.stringify(['gig-completion-review-v1',
    gig.id, gig.user_id, gig.accepted_by ?? null, gig.payment_id ?? null, price,
    gig.origin_home_id ?? null, gig.title ?? null, gig.description ?? null, ...dates,
    gig.completion_note ?? null, gig.completion_photos ?? [],
    gig.completion_checklist ?? [],
  ])).digest('hex');
}

// Include every existing reviewed field; the transaction compares the same
// snapshot while it owns the Gig lock, before any provider operation.
function completionExpected(gig) {
  return Object.fromEntries(['id', 'user_id', 'accepted_by', 'payment_id', 'price',
    'origin_home_id', 'title', 'description', 'status', 'accepted_at', 'started_at',
    'worker_completed_at', 'completion_note', 'completion_photos', 'completion_checklist']
    .map(key => [key, gig[key] ?? null]));
}

/** `card`: a saved card (pm_…) that its poster chose for this beforehand. It is asked for at once, with nobody there; without it the poster pays in the sheet. */
async function begin(gig, bid, actorId = gig.user_id, { card = null } = {}) {
  // Read before anything is written: while it can't be, nothing has begun, and the same tap works later.
  const rate = bid.status === 'pending_payment' ? null : await rateFor({ posterId: gig.user_id, helperId: bid.user_id, gigId: gig.id, strict: true });
  const { attempt, reused } = await rpc('begin_paid_gig_acceptance_as_actor', {
    p_gig_id: gig.id, p_bid_id: bid.id, p_payer_id: gig.user_id, p_actor_id: actorId,
  }, 'attempt');
  let result;
  if (attempt.payment_id) {
    // Retrieve the bound intent. Never recreate an intent for a known attempt,
    // even when the provider's idempotency cache could have expired.
    result = await stripeService.resumeGigPayment(attempt.payment_id,
      terms(gig, attempt.payee_id, attempt.amount));
    await verifyActor(gig, actorId);
    return result;
  } else {
    // A saved Payment may outlive a lost binding response. Recover that exact
    // row before considering another provider request, including old attempts.
    const { data: saved, error: savedError } = await db.from('Payment').select('*')
      .eq('gig_id', attempt.gig_id).eq('payer_id', attempt.payer_id)
      .contains('metadata', { acceptance_attempt_id: attempt.id }).maybeSingle();
    if (savedError) throw Object.assign(new Error('Payment recovery is unavailable. Please retry.'), { statusCode: 503 });
    if (saved) {
      result = await stripeService.resumeGigPayment(saved.id, terms(gig, attempt.payee_id, attempt.amount));
      await rpc('bind_paid_gig_acceptance_as_actor', { p_attempt_id: attempt.id, p_payment_id: saved.id, p_actor_id: actorId }, 'attempt');
      return result;
    }
    if (reused) {
      const recovered = await stripeService.recoverGigPayment(attempt);
      if (recovered) {
        await rpc('bind_paid_gig_acceptance_as_actor', { p_attempt_id: attempt.id, p_payment_id: recovered.id, p_actor_id: actorId }, 'attempt');
        if (recovered.payment_status === 'canceled') {
          await abort(gig, bid, actorId);
          throw conflict('The previous authorization was canceled. Please accept the bid again.');
        }
        result = await stripeService.resumeGigPayment(recovered.id, terms(gig, attempt.payee_id, attempt.amount));
        await verifyActor(gig, actorId);
        return result;
      }
    }
    // A provider response may have been lost. Retry the same durable operation
    // inside a conservative window; old unknown outcomes require reconciliation.
    const createdAt = Date.parse(attempt.created_at);
    if (!Number.isFinite(createdAt) || Date.now() - createdAt > 10 * 60 * 1000) {
      throw conflict('This payment setup needs reconciliation before it can be retried');
    }
    result = await stripeService.createPaymentIntentForGig({
      payerId: attempt.payer_id, payeeId: attempt.payee_id, gigId: attempt.gig_id,
      amount: attempt.amount, currency: attempt.currency, homeId: gig.origin_home_id || null,
      metadata: { acceptance_attempt_id: attempt.id }, idempotencyKey: `gig-accept:${attempt.id}`,
      ...(card ? { paymentMethodId: card, offSession: true } : {}),
      // Decided once for this acceptance: a retry asks the bank for exactly the same.
      fee: await agreedFee(attempt, rate),
    });
    assertPaymentTerms(result.payment, terms(gig, attempt.payee_id, attempt.amount));
    await rpc('bind_paid_gig_acceptance_as_actor', { p_attempt_id: attempt.id, p_payment_id: result.paymentId, p_actor_id: actorId }, 'attempt');
  }
  // Even a just-created provider intent can be an idempotent prior hold.
  result = await stripeService.resumeGigPayment(result.paymentId, terms(gig, attempt.payee_id, attempt.amount));
  await verifyActor(gig, actorId);
  return result;
}
async function verifyActor(gig, actorId) {
  return rpc('verify_paid_gig_actor', { p_payer_id: gig.user_id, p_actor_id: actorId }, 'allowed');
}
async function finalize(gig, bid, actorId = gig.user_id) {
  // Accepted receipts survive retries and later gig progress. Do not re-send
  // notifications or re-authorize a charge after a lost HTTP response.
  if (bid.status === 'accepted' && gig.payment_id && gig.accepted_by === bid.user_id) {
    return rpc('finalize_paid_gig_acceptance_as_actor', {
      p_gig_id: gig.id, p_bid_id: bid.id, p_payer_id: gig.user_id, p_actor_id: actorId, p_payment_id: gig.payment_id,
    }, 'gig');
  }
  // A private visit stays a draft until its money is held (services/gig/bookAgain.js).
  if ((gig.status !== 'open' && !(gig.status === 'draft' && gig.direct_invite_status === 'holding')) || bid.status !== 'pending_payment' || !bid.pending_payment_intent_id) {
    throw conflict(bid.status === 'pending' ? 'Nobody is booked, and nothing is held on your card. You can pick them again.' : 'The bid has no pending payment to authorize');
  }
  const paymentId = bid.pending_payment_intent_id;
  // The old ten-minute UI expiry must not discard a completed provider hold.
  // Current exact provider proof, then the transaction's locked terms, decide.
  await stripeService.verifyGigAuthorization(paymentId,
    terms(gig, bid.user_id, Math.round(Number(bid.bid_amount) * 100)));
  return rpc('finalize_paid_gig_acceptance_as_actor', {
    p_gig_id: gig.id, p_bid_id: bid.id, p_payer_id: gig.user_id, p_actor_id: actorId, p_payment_id: paymentId,
  }, 'gig');
}
async function abort(gig, bid, actorId = gig.user_id) {
  const args = { p_gig_id: gig.id, p_bid_id: bid.id, p_payer_id: gig.user_id, p_actor_id: actorId };
  const { data: active, error: activeError } = await db.from('GigPaymentAcceptance').select('*')
    .eq('gig_id', gig.id).eq('bid_id', bid.id).eq('payer_id', gig.user_id)
    .in('state', ['initializing', 'pending', 'canceling']).maybeSingle();
  if (activeError) throw Object.assign(new Error('Payment recovery is unavailable. Please retry.'), { statusCode: 503 });
  if (active && !active.payment_id) {
    // The one that Pantopus is asking the bank for: its own steps end it (services/deals/spend/taskHold.js), or its hold would be recorded as one by hand.
    const { data: own, error: ownError } = await db.from('AgentAttempt').select('id').eq('spend_category', 'home_service').eq('terms_snapshot->>gig_id', gig.id).eq('terms_snapshot->>acceptance_id', active.id).limit(1);
    if (ownError) throw Object.assign(new Error('Payment recovery is unavailable. Please retry.'), { statusCode: 503 });
    if (own.length) throw Object.assign(conflict('This booking is being made right now. Look again in a moment.'), { code: 'BEING_BOOKED' });
    await verifyActor(gig, actorId);
    const { data: saved, error: savedError } = await db.from('Payment').select('*')
      .eq('gig_id', gig.id).eq('payer_id', gig.user_id)
      .contains('metadata', { acceptance_attempt_id: active.id }).maybeSingle();
    if (savedError) throw Object.assign(new Error('Payment recovery is unavailable. Please retry.'), { statusCode: 503 });
    const recovered = saved || await stripeService.recoverGigPayment(active);
    if (!recovered) throw conflict('The previous provider outcome is still unknown. The same checkout has been retained.');
    await rpc('bind_paid_gig_acceptance_as_actor', { p_attempt_id: active.id, p_payment_id: recovered.id, p_actor_id: actorId }, 'attempt');
  }
  // Its poster cancels what the clock had begun to end: that stands, whatever the bank says meanwhile (endLeft).
  const theirs = async () => {
    if (!active) return;
    const { error } = await db.from('GigPaymentAcceptance').update({ recovery_error: null }).eq('id', active.id).eq('recovery_error', BY_CLOCK);
    if (error) throw Object.assign(new Error('Payment recovery is unavailable. Please retry.'), { statusCode: 503 });
  };
  await theirs();
  const result = await rpc('cancel_paid_gig_acceptance_as_actor', args);
  // Once more: the clock may have begun in between, and it begins nothing once this is marked.
  if (!result.reused) await theirs();
  if (result.reused) return result;
  if (!result.attempt?.payment_id) throw conflict('Cancellation could not be prepared');
  // The cancellation fence blocks finalization until provider cancellation is
  // confirmed. An unknown provider outcome retains the same durable identity.
  await stripeService.cancelAuthorization(result.attempt.payment_id);
  return rpc('cancel_paid_gig_acceptance_as_actor', { ...args, p_complete: true }, 'bid');
}

// ─── A checkout that its payer left ────────────────────────────────────────

// How long they have: what begin_paid_gig_acceptance gives the bid (pending_payment_expires_at), and as long again from the bank's own question.
const PAY_MS = 10 * 60 * 1000;
// Longer than everything Stripe is asked here can take, and as long as reconcileGigAcceptance.js keeps one to itself.
const LEASE_MS = 15 * 60 * 1000;
// On an attempt that the clock is ending, and not its poster (recovery_error).
const BY_CLOCK = 'ended_by_clock';
// The same once both people heard that it ended (jobs/expirePendingPaymentBids.js).
const BY_CLOCK_TOLD = 'ended_by_clock_told';
// On an open one whose payer heard that the bank holds the money. Not left to the notice's own key: that goes when they delete the notice.
const HELD_TOLD = 'payer_told_of_hold';
const unread = () => Object.assign(new Error('Payment recovery is unavailable. Please retry.'), { statusCode: 503 });

/** The bank asked its question at `at`: the payer's time begins again there. Never shorter than it was, and nothing once the checkout is being ended. */
async function questionShown(paymentId, at) {
  const { data: open, error } = await db.from('GigPaymentAcceptance').select('bid_id').eq('payment_id', paymentId).eq('state', 'pending').maybeSingle();
  if (error) throw unread();
  if (!open) return;
  const until = new Date(at + PAY_MS).toISOString();
  const { error: saveError } = await db.from('GigBid').update({ pending_payment_expires_at: until })
    .eq('id', open.bid_id).eq('status', 'pending_payment').eq('pending_payment_intent_id', paymentId).lt('pending_payment_expires_at', until);
  if (saveError) throw unread();
}
async function bankSays(paymentId) {
  const { data: payment, error } = await db.from('Payment').select('stripe_payment_intent_id').eq('id', paymentId).maybeSingle();
  if (error || !payment?.stripe_payment_intent_id) throw unread();
  return (await stripeService.retrievePaymentIntent(payment.stripe_payment_intent_id)).status;
}
/**
 * Ends this very attempt, in abort's three steps. By its id, and not as the newest of the offer: its poster may have canceled it and begun another one while Stripe was asked.
 * finalize locks the attempt's row and books only from `pending`, so whichever of the two is first stands. `own`: its poster's word, which a hold doesn't stop. Answers whether it ended now.
 */
async function endThis(gig, bid, attempt, own) {
  if (!own) {
    const { data: marked, error } = await db.from('GigPaymentAcceptance').update({ state: 'canceling', updated_at: new Date().toISOString() })
      .eq('id', attempt.id).in('state', ['pending', 'canceling']).eq('recovery_error', BY_CLOCK).select('id').maybeSingle();
    if (error) throw unread();
    if (!marked) return false;
  }
  await stripeService.cancelAuthorization(attempt.payment_id, { askStripe: true, neverPaid: !own, newAnswer: true });
  const { data: still, error } = await db.from('GigPaymentAcceptance').select('id').eq('id', attempt.id).eq('state', 'canceling').maybeSingle();
  if (error) throw unread();
  // While it is open no other can begin, and this step closes only one whose own payment is canceled.
  return still ? !(await rpc('cancel_paid_gig_acceptance_as_actor', { p_gig_id: gig.id, p_bid_id: bid.id, p_payer_id: gig.user_id, p_actor_id: gig.user_id, p_complete: true }, 'bid')).reused : false;
}
/**
 * The payer's time is over. It ends the way abort ends it: marked, so that nobody can be booked from it any more; canceled at Stripe; and only
 * with Stripe's own "canceled" the offer, the hours and the task are let go. Paid, being paid, or no answer: nothing is let go, and the next round asks again.
 * A payment that came in between goes on like any other: the mark is taken back, and its payer hears once that it waits for them. What its poster canceled themself
 * and Stripe didn't confirm is finished here too, a hold included: that was their word. One server at a time has an attempt (recovery_after), or one could take the
 * mark back while the other's cancel is still on its way. Answers the attempt that it ended, or null.
 * An attempt that knows no payment yet isn't for the clock: reconcileGigAcceptance.js looks for it.
 */
async function endLeft(gig, bid) {
  const { data: open, error } = await db.from('GigPaymentAcceptance').select('*').eq('gig_id', gig.id).eq('bid_id', bid.id)
    .in('state', ['pending', 'canceling']).not('payment_id', 'is', null).maybeSingle();
  if (error) throw unread();
  if (!open || Date.parse(open.recovery_after) > Date.now()) return null;
  const lease = new Date(Date.now() + LEASE_MS).toISOString();
  const { data: mine, error: claimError } = await db.from('GigPaymentAcceptance').update({ recovery_after: lease, ...(open.state === 'pending' ? { recovery_error: BY_CLOCK } : {}) })
    .eq('id', open.id).eq('state', open.state).eq('recovery_after', open.recovery_after).select('id').maybeSingle();
  if (claimError) throw unread();
  if (!mine) return null;
  const goesOn = async (held = false) => {
    const told = open.recovery_error === HELD_TOLD;
    const { data: back, error: backError } = await db.from('GigPaymentAcceptance').update({ state: 'pending', recovery_error: told ? HELD_TOLD : null, updated_at: new Date().toISOString() })
      .eq('id', open.id).in('state', ['pending', 'canceling']).eq('recovery_error', BY_CLOCK).select('id');
    if (backError) throw unread();
    // Not where its poster has canceled it meanwhile.
    if (!held || told || !back.length) return null;
    try {
      if (!(await require('./deals/reserve').tellHeld(open))) return null;
      const { error: noteError } = await db.from('GigPaymentAcceptance').update({ recovery_error: HELD_TOLD }).eq('id', open.id).eq('state', 'pending').is('recovery_error', null);
      if (noteError) throw noteError;
    } catch (err) { logger.warn('gig_acceptance.payer_not_told', { acceptanceId: open.id, error: err.message }); }
    return null;
  };
  const own = open.state === 'canceling' && open.recovery_error !== BY_CLOCK;
  try {
    const before = await bankSays(open.payment_id);
    if (own) {
      if (!LEFT.has(before)) return null;
      return await endThis(gig, bid, open, true) ? open : null;
    }
    if (!NEVER_PAID.has(before)) return await goesOn(before === 'requires_capture');
    // The bank is asking and nobody told us when it began: their time begins now, once.
    if (before === 'requires_action' && open.state === 'pending' && bid.pending_payment_expires_at
      && Date.parse(bid.pending_payment_expires_at) - Date.parse(open.created_at) < PAY_MS + 15 * 1000) {
      await goesOn();
      await questionShown(open.payment_id, Date.now());
      return null;
    }
    return await endThis(gig, bid, open, false) ? open : null;
  } catch (err) {
    const now = await bankSays(open.payment_id).catch(() => null);
    if (!own && now && !NEVER_PAID.has(now)) return await goesOn(now === 'requires_capture');
    throw err;
  } finally {
    await db.from('GigPaymentAcceptance').update({ recovery_after: new Date().toISOString() }).eq('id', open.id).eq('recovery_after', lease);
  }
}

/** Those that the clock ended and of which nobody was told yet: the server may have stopped right after. */
async function endedUntold() {
  const { data, error } = await db.from('GigPaymentAcceptance').select('id, gig_id, bid_id, payee_id, created_at').eq('state', 'canceled').eq('recovery_error', BY_CLOCK)
    .gte('updated_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()).order('updated_at').limit(50);
  if (error) throw unread();
  return data;
}
async function markTold(id) {
  const { error } = await db.from('GigPaymentAcceptance').update({ recovery_error: BY_CLOCK_TOLD }).eq('id', id).eq('state', 'canceled').eq('recovery_error', BY_CLOCK);
  if (error) throw unread();
}

// What a checkout can be let go from: nothing is on its way at the bank, whether the card is held already or was never typed in.
const LEFT = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action', 'requires_capture', 'canceled']);
/**
 * The checkout of a pick that isn't finished, when it can be let go; null when there is none, when Stripe hasn't answered
 * about it yet, or while the bank decides. Nobody is booked before it is finished, so letting it go takes nothing from anybody.
 */
async function openCheckout(gigId) {
  const { data: active, error } = await db.from('GigPaymentAcceptance').select('*').eq('gig_id', gigId).in('state', ['pending', 'canceling']).maybeSingle();
  if (error) throw Object.assign(new Error('Payment recovery is unavailable. Please retry.'), { statusCode: 503 });
  if (!active?.payment_id) return null;
  const { data: payment, error: paymentError } = await db.from('Payment').select('stripe_payment_intent_id').eq('id', active.payment_id).maybeSingle();
  if (paymentError) throw Object.assign(new Error('Payment recovery is unavailable. Please retry.'), { statusCode: 503 });
  if (!payment?.stripe_payment_intent_id) return null;
  const intent = await getStripeClient().paymentIntents.retrieve(payment.stripe_payment_intent_id);
  return LEFT.has(intent.status) && intent.amount_received === 0 ? active : null;
}
/** Lets the unfinished checkout of a task go, a hold included. Answers whether there was one. */
async function letGoOpenCheckout(gigId, actorId) {
  const open = await openCheckout(gigId);
  if (open) await abort({ id: open.gig_id, user_id: open.payer_id }, { id: open.bid_id }, actorId);
  return Boolean(open);
}
/**
 * Stripe says that a hold stands which no payment of ours knows. When its checkout was closed without one (close_task_checkout), nobody looks for it any more, and
 * it is let go. While the checkout is open its own steps find it in Stripe's list: nothing closes an ordinary task's by time, and a private visit's is closed only
 * after another look, so just its last moments need the message again. Throws for that, and while the hold isn't let go: Stripe sends it again.
 */
async function turnedUp(intent) {
  const again = (why) => Object.assign(new Error(why), { statusCode: 503 });
  const { data: checkout, error } = await db.from('GigPaymentAcceptance').select('id, gig_id, state, payment_id, created_at').eq('id', intent.metadata.acceptance_attempt_id).maybeSingle();
  if (error) throw again('The checkout of this hold could not be read');
  if (!checkout || checkout.payment_id || checkout.state === 'accepted') return;
  if (checkout.state !== 'canceled') {
    if (await require('./gig/bookAgain').closesSoon(checkout)) throw again('The checkout of this hold is about to be closed');
    return;
  }
  logger.error('gig_acceptance.hold_turned_up_late', { gigId: checkout.gig_id, acceptanceId: checkout.id });
  await require('../stripe/itemHold').cancel(intent.id);
}
module.exports = { begin, finalize, abort, endLeft, endedUntold, markTold, questionShown, turnedUp, openCheckout, letGoOpenCheckout, terms, rpc, completionReview, completionExpected };
