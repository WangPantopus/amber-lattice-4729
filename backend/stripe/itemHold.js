'use strict';

/**
 * One hold on a saved card with nobody there, at Stripe (docs/product/deal-agent/13-spending-rules.md, sections 4, 5 and 7), for a thing or for a helper (21-hiring-hold-contract.md, section 6). What is asked comes from the
 * attempt's own row alone, which is written before (reserve_item_hold, reserve_task_hold): the same request each time, under the one key that row has. Nothing here
 * decides whether there may be a hold; services/deals/spend/hold.js and taskHold.js do, with the database.
 */

const { getStripeClient } = require('./getStripeClient');

const stripe = getStripeClient();
// Stripe keeps a key for at least a day (https://docs.stripe.com/api/idempotent_requests). After this long no request of ours can still be on its way, and the
// key itself proves nothing any more.
const KEY_MS = 20 * 60 * 60 * 1000;
// How long after it was set aside a request may still be sent again (services/deals/spend/hold.js), and then how long one can be on its way.
const AGAIN_MS = 10 * 60 * 1000;
const QUIET_MS = AGAIN_MS + 2 * 60 * 1000;
const TYPE = 'listing_offer_checkout';

const isTask = (attempt) => attempt.spend_category === 'home_service';
/** What its payment says of itself. A task's is found by its task and by the open row of its booking, as one that somebody pays by hand (gigPaymentProof.js). */
const metadataOf = (attempt) => (isTask(attempt) ? { acceptance_attempt_id: attempt.terms_snapshot.acceptance_id, agent_attempt_id: attempt.id } : { type: TYPE, listing_id: attempt.terms_snapshot.listing_id, offer_id: attempt.terms_snapshot.offer_id, agent_attempt_id: attempt.id });
const aboutOf = ({ terms_snapshot: { seller_id: seller, helper_id: helper, gig_id: gigId, title }, ...attempt }) => (isTask(attempt) ? { payee: helper, gigId, description: `Pantopus task: ${title}` } : { payee: seller, gigId: '', description: `Pantopus listing: ${title}` });
const requestFor = (attempt) => {
  const { card } = attempt.terms_snapshot;
  const { payee, gigId, description } = aboutOf(attempt);
  return {
    amount: attempt.reserved_cents, currency: 'usd', customer: card.customer_id, payment_method: card.stripe_id, payment_method_types: ['card'],
    // Only held, and never by the person themself at this moment: the bank is told so.
    capture_method: 'manual', confirm: true, off_session: true, description: description.slice(0, 500),
    metadata: { payer_id: attempt.user_id, payee_id: payee, gig_id: gigId, off_session: 'true', ...metadataOf(attempt) }, expand: ['latest_charge'],
  };
};

/** { state: 'held' | 'refused' | 'unknown', intent, why }. Refused: Stripe holds nothing, and `why` is declined or needs_you (the bank wants the person). */
function read(intent, code = null) {
  // Charged already: the buyer confirmed it before we had written it down.
  if (['requires_capture', 'succeeded'].includes(intent.status)) return { state: 'held', intent };
  if (['requires_payment_method', 'requires_action', 'requires_confirmation', 'canceled'].includes(intent.status)) {
    const said = code || intent.last_payment_error?.code;
    // Canceled, and no card had said no: nobody's bank declined anything.
    return { state: 'refused', intent, why: said === 'authentication_required' || intent.status === 'requires_action' ? 'needs_you' : intent.status === 'canceled' && !said ? 'stopped' : 'declined' };
  }
  return { state: 'unknown', intent };
}

/** Asks for the hold. Anything that isn't a clear answer is `unknown`: it may be held. */
async function ask(attempt) {
  try {
    return read(await stripe.paymentIntents.create(requestFor(attempt), { idempotencyKey: attempt.dispatch_idempotency_key }));
  } catch (err) {
    const intent = err.payment_intent || err.raw?.payment_intent;
    if (intent?.id && (err.type === 'StripeCardError' || err.code === 'authentication_required')) return read(intent, err.code);
    return { state: 'unknown', error: err.code || err.type || err.message };
  }
}

// A list can catch an intent before the card has answered. Measure those two minutes
// entirely on the processor clock. An absent or unreadable page date cannot establish
// that the wait ended. A cancellation or an explicit refusal needs no inferred age.
function recoveryAnswer(intent, page) {
  const answer = read(intent);
  if (answer.state !== 'refused' || intent.status === 'canceled' || intent.last_payment_error) return answer;
  const date = page.lastResponse?.headers?.date;
  const asOf = typeof date === 'string' ? Date.parse(date) : NaN;
  if (!Number.isFinite(asOf) || new Date(asOf).toUTCString() !== date
    || !Number.isSafeInteger(intent.created) || intent.created <= 0 || asOf - intent.created * 1000 < 120_000) {
    return { state: 'unknown', intent };
  }
  return answer;
}

/** The answer for this attempt, including an inconclusive one, or null if not found. */
async function find(attempt) {
  // A whole day more: our clock and Stripe's are two, and what it finds has to carry this attempt's own number anyway.
  const since = Math.floor(Date.parse(attempt.reserved_at) / 1000) - 24 * 60 * 60;
  for (let after = null; ;) {
    const page = await stripe.paymentIntents.list({ customer: attempt.terms_snapshot.card.customer_id, created: { gte: since }, limit: 100, expand: ['data.latest_charge'], ...(after ? { starting_after: after } : {}) });
    const mine = page.data.find((intent) => intent.metadata?.agent_attempt_id === attempt.id && intent.metadata.closes !== 'true');
    if (mine) return recoveryAnswer(mine, page);
    if (!page.has_more) return null;
    after = page.data[page.data.length - 1].id;
  }
}

/**
 * Makes sure that nothing can come under this attempt's key any more: the key is used up by a request that never asks a card, and which is let go right
 * away. Answers Stripe's word for it, or null when something was there after all, or is still being asked (then `find` has it in a moment). A key that was
 * used by a request which ended without making anything can't make anything later either, as Stripe repeats its answer; but that is only believed once no
 * request of ours can still be on its way. Throws while nobody can say.
 */
async function close(attempt, now = Date.now()) {
  if (now - Date.parse(attempt.reserved_at) > KEY_MS) return `none:${attempt.id}`;
  const { customer, amount, currency, metadata, payment_method_types: types, capture_method: method } = requestFor(attempt);
  let intent;
  try {
    intent = await stripe.paymentIntents.create({ customer, amount, currency, payment_method_types: types, capture_method: method, metadata: { ...metadata, closes: 'true' } }, { idempotencyKey: attempt.dispatch_idempotency_key });
  } catch (err) {
    if (err.code === 'idempotency_key_in_use') return null;
    if (err.type === 'StripeIdempotencyError') return now - Date.parse(attempt.reserved_at) < QUIET_MS || await find(attempt) ? null : `refused:${attempt.id}`;
    throw err;
  }
  await cancel(intent.id);
  return intent.id;
}

/** Lets go of one that asked for nothing, or was refused. Already gone is fine. */
async function cancel(id) {
  try {
    await stripe.paymentIntents.cancel(id, {}, { idempotencyKey: `item-hold-cancel:${id}` });
  } catch (err) {
    if ((await stripe.paymentIntents.retrieve(id)).status !== 'canceled') throw err;
  }
}

/** The bank's own end of this hold, as an instant, or null when Stripe doesn't say one. */
async function endsAt(intent) {
  const charge = typeof intent.latest_charge === 'string' ? await stripe.charges.retrieve(intent.latest_charge) : intent.latest_charge;
  const end = charge?.payment_method_details?.card?.capture_before;
  return Number.isSafeInteger(end) && end > 0 ? { charge_id: charge.id, at: new Date(end * 1000).toISOString() } : { charge_id: charge?.id || null, at: null };
}

/** Whether the saved card is at Stripe, at this moment, still the one they allowed. Asked right before a hold. Throws while Stripe can't say. */
async function isStill(allowed) {
  let now;
  try { now = await stripe.paymentMethods.retrieve(allowed.stripe_id); } catch (err) { if (err.code === 'resource_missing') return false; throw err; }
  const same = (said, was) => String(said).toLowerCase() === String(was).toLowerCase();
  return Boolean(now.customer) && same(now.card?.brand, allowed.brand) && same(now.card?.last4, allowed.last4) && now.card?.funding === 'credit';
}

/** Which of these payment pages nobody has approved anything on, by Stripe's word right now. One that can't be read isn't among them. */
async function idleAmong(payments) {
  const idle = async ({ id, stripe_payment_intent_id: intent, created_at: at }) => {
    // Nothing at Stripe that anybody could approve.
    if (!intent) return id;
    const now = await stripe.paymentIntents.retrieve(intent).catch(() => null);
    // `requires_action`: their bank asks them right now, unless that is long ago.
    return now && (['requires_payment_method', 'requires_confirmation', 'canceled'].includes(now.status) || (now.status === 'requires_action' && Date.parse(at) < Date.now() - 60 * 60 * 1000)) ? id : null;
  };
  return (await Promise.all(payments.map(idle))).filter(Boolean);
}

/** When the bank said yes to a payment, by Stripe's own clock in ms, or null when nobody has approved it. `given`: its number, or what Stripe has just said of it. Throws while Stripe can't say. */
async function approvedAt(given) {
  const intent = typeof given === 'string' ? await stripe.paymentIntents.retrieve(given, { expand: ['latest_charge'] }) : given;
  if (['requires_payment_method', 'requires_confirmation', 'requires_action', 'canceled'].includes(intent.status)) return null;
  const charge = typeof intent.latest_charge === 'string' ? await stripe.charges.retrieve(intent.latest_charge) : intent.latest_charge;
  if (!['requires_capture', 'succeeded'].includes(intent.status) || !(charge?.created > 0)) throw new Error(`Stripe didn’t say when it was approved (${intent.status})`);
  return charge.created * 1000;
}

/** Whether the bank held the card they had allowed: its brand, its last four digits, and that it is a credit card. A number that the bank changed is another agreement. */
async function isCard(intent, allowed) {
  const charge = typeof intent.latest_charge === 'string' ? await stripe.charges.retrieve(intent.latest_charge) : intent.latest_charge;
  const card = charge?.payment_method_details?.card;
  const same = (said, was) => said == null || String(said).toLowerCase() === String(was).toLowerCase();
  return same(card?.brand, allowed.brand) && same(card?.last4, allowed.last4) && same(card?.funding, 'credit');
}

module.exports = { isCard, isStill, idleAmong, approvedAt, AGAIN_MS, ask, read, find, close, cancel, endsAt, metadataOf, KEY_MS };
