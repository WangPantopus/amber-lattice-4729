'use strict';

/**
 * Renews the hold of a task somebody has taken, before it ends. The new hold is made and proven at Stripe first; it takes
 * over in one step in the database (record_gig_hold_renewal); only then is the old one let go. Both stand for a moment,
 * and never none. A card that is refused, a page that is closed or a task that was called off or confirmed meanwhile
 * changes nothing: the try is let go, and the old hold stays. What was left halfway is finished by Stripe's message
 * (turnedUp) or within a quarter of an hour (sweep). After the end of a hold, services/legacyGigAuthorization.js holds the
 * amount again.
 */

const db = require('../config/supabaseAdmin');
const { getStripeClient } = require('../stripe/getStripeClient');
const { conflict } = require('../stripe/gigPaymentProof');
const logger = require('../utils/logger');
const legacy = require('./legacyGigAuthorization');
const { holdEnds, lastDay } = require('./gigHold');

const stripe = getStripeClient();
/** A try that nobody finished is let go after this long. */
const TRY_MS = 60 * 60 * 1000;
const PAGE = 100;

async function rpc(name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error || data == null) throw Object.assign(new Error(`${name}: ${error?.message || 'no answer'}`), { statusCode: 503, code: 'authorization_unknown' });
  return data;
}

/** A hold is let go and read back as gone. */
async function letGo(intentId, key) {
  let intent = await stripe.paymentIntents.retrieve(intentId);
  if (intent.status !== 'canceled') {
    await stripe.paymentIntents.cancel(intentId, {}, { idempotencyKey: `gig-hold-renewal-${key}:${intentId}` });
    intent = await stripe.paymentIntents.retrieve(intentId);
  }
  if (intent.status !== 'canceled') throw new Error('A hold that was to be let go still stands');
}

const make = ({ payment: p, attempt }) => stripe.paymentIntents.create({ amount: p.amount_total, currency: 'usd',
  customer: p.stripe_customer_id, capture_method: 'manual', confirmation_method: 'automatic', payment_method_types: ['card'],
  metadata: { payer_id: p.payer_id, payee_id: p.payee_id, gig_id: p.gig_id, platform_fee: String(p.amount_platform_fee),
    legacy_authorization_id: attempt.id, renews_hold: 'true',
    ...(p.metadata?.acceptance_attempt_id ? { acceptance_attempt_id: p.metadata.acceptance_attempt_id } : {}) },
  ...(p.stripe_payment_method_id ? { payment_method: p.stripe_payment_method_id } : {}),
}, { idempotencyKey: `gig-hold-renewal:${attempt.id}` });

/** Reads the new hold at Stripe and takes the next step. `start`: its poster is at the page, so it may be made. */
async function settle(data, { start = false } = {}) {
  let { attempt } = data;
  let intent = null;
  let tookOver = false;
  if (attempt.renewal_state === 'trying') {
    // Made again with the same key, it is the same one: two presses or two devices share it.
    intent = start && !attempt.intent_id ? await make(data) : await legacy.discover(data.payment, attempt);
    if (intent) {
      const recorded = await rpc('record_gig_hold_renewal', { p_attempt_id: attempt.id, p_proof: await legacy.proof(data.payment, attempt, intent) });
      if (recorded.error === 'STOPPING') return { data, intent: null, tookOver };
      if (recorded.error) throw conflict('Renewing the hold could not be checked. Look at its status before trying again.');
      data = { ...data, ...recorded };
      attempt = data.attempt;
      tookOver = recorded.took_over === true;
    }
  }
  // Written down first, let go second: from here on the old hold is no longer the task's, or the new one never will be.
  const gone = attempt.renewal_state === 'stands' ? attempt.renews_intent_id : attempt.renewal_state === 'ending' ? attempt.intent_id : null;
  if (gone) {
    try {
      await letGo(gone, attempt.renewal_state);
      await rpc('finish_gig_hold_renewal', { p_attempt_id: attempt.id, p_gone_intent_id: gone });
    } catch (err) {
      logger.warn('A hold is let go in the next run', { attemptId: attempt.id, state: attempt.renewal_state, error: err.message });
    }
  } else if (attempt.renewal_state === 'ending') {
    await rpc('finish_gig_hold_renewal', { p_attempt_id: attempt.id, p_gone_intent_id: null }); // never made at Stripe
  }
  return { data, intent, tookOver };
}

const fresh = async (id) => {
  const { data, error } = await db.from('GigLegacyAuthorization').select('*').eq('id', id).single();
  if (error) throw new Error(`The renewal could not be read: ${error.message}`);
  return data;
};

const load = async (attempt) => {
  const { data: payment, error } = await db.from('Payment').select('*').eq('id', attempt.payment_id).single();
  if (error) throw new Error(`The payment could not be read: ${error.message}`);
  const { data: gig, error: gigError } = await db.from('Gig').select('*').eq('id', payment.gig_id).single();
  if (gigError) throw new Error(`The task could not be read: ${gigError.message}`);
  return { attempt, payment, gig };
};

/** What the poster's page reads: the open try, or else the hold as it stands now. `holdUntil`: the last day of that one. */
async function answer(settled, { gigId, actorId }) {
  const { data, intent, tookOver } = settled;
  const ends = holdEnds(data.payment);
  const more = { paymentChanged: tookOver, holdUntil: ends ? lastDay(ends) : null };
  if (data.attempt.renewal_state === 'trying' && intent) return { ...legacy.response(data, intent), actorId, ...more };
  const now = await legacy.recover({ gigId, actorId, mode: 'check' });
  return { ...now, paymentChanged: now.paymentChanged || tookOver, holdUntil: more.holdUntil };
}

/** The poster presses "Renew the hold". */
async function renew({ gigId, actorId, expectedPaymentId, expectedTerms }) {
  const data = await rpc('begin_gig_hold_renewal', { p_gig_id: gigId, p_actor_id: actorId });
  if (data.error === 'FORBIDDEN') throw Object.assign(new Error('Your permission to manage this gig changed.'), { statusCode: 403 });
  // Too late or not needed any more (renewed on another device, done, ended): the page shows how it stands.
  if (data.error) return legacy.recover({ gigId, actorId, mode: 'check', expectedPaymentId, expectedTerms });
  const p = data.payment;
  if (p.id !== expectedPaymentId || p.payer_id !== expectedTerms.payerId || p.payee_id !== expectedTerms.payeeId || p.amount_total !== expectedTerms.amount) {
    throw conflict('The assigned payment terms changed.');
  }
  return answer(await settle(data, { start: true }), { gigId, actorId });
}

/** The page asks how the renewal it started stands. */
async function check({ gigId, actorId, renewalId }) {
  const read = await rpc('read_legacy_gig_authorization', { p_gig_id: gigId, p_actor_id: actorId, p_scheduler: false });
  if (read.error === 'FORBIDDEN' || read.error === 'NOT_FOUND') throw Object.assign(new Error('Your permission to manage this gig changed.'), { statusCode: 403 });
  const { data: attempt, error } = await db.from('GigLegacyAuthorization').select('*, payment:Payment!inner(gig_id)').eq('id', renewalId)
    .eq('payment.gig_id', gigId).not('renewal_state', 'is', null).maybeSingle();
  if (error) throw new Error(`The renewal could not be read: ${error.message}`);
  // Stripe's message is often read in the same second, and one of the two goes first.
  for (let again = 0; ; again += 1) {
    try {
      if (!attempt) return await legacy.recover({ gigId, actorId, mode: 'check' });
      return await answer(await settle(await load(await fresh(attempt.id))), { gigId, actorId });
    } catch (err) {
      if (again < 2 && [409, 503].includes(err.statusCode)) { await new Promise((done) => { setTimeout(done, 400); }); continue; }
      if (err.statusCode !== 409) throw err;
      throw conflict('The hold wasn’t renewed, because the task has moved on. Open it again to see where it stands.');
    }
  }
}

/** Stripe says a hold stands that no payment knows: the page that started it may be closed. Answers the task it now holds for, or null. */
async function turnedUp(intent) {
  const { data: attempt, error } = await db.from('GigLegacyAuthorization').select('*').eq('id', intent.metadata.legacy_authorization_id)
    .not('renewal_state', 'is', null).maybeSingle();
  if (error) throw new Error(`The renewal could not be read: ${error.message}`);
  if (!attempt) return null;
  const { data, tookOver } = await settle(await load(attempt));
  return tookOver ? data.gig.id : null;
}

/** Finishes what was left halfway, and lets a try go that nobody finished. */
async function sweep(now = Date.now()) {
  const { data: open, error } = await db.from('GigLegacyAuthorization').select('*').in('renewal_state', ['trying', 'stands', 'ending']).order('created_at').limit(PAGE);
  if (error) throw new Error(`The renewals could not be read: ${error.message}`);
  let done = 0;
  for (const attempt of open || []) {
    try {
      let { data } = await settle(await load(attempt));
      if (data.attempt.renewal_state === 'trying' && Date.parse(attempt.created_at) < now - TRY_MS && await rpc('end_gig_hold_renewal', { p_attempt_id: attempt.id })) {
        ({ data } = await settle({ ...data, attempt: { ...data.attempt, renewal_state: 'ending' } }));
      }
      done += 1;
    } catch (err) {
      logger.warn('A renewal was left for the next run', { attemptId: attempt.id, error: err.message });
    }
  }
  return done;
}

module.exports = { renew, check, turnedUp, sweep };
