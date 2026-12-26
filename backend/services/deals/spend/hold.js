'use strict';

/**
 * A hold on a buyer's card that nobody tapped for (docs/product/deal-agent/13-spending-rules.md, sections 3 to 7), on a switch of its own that is off. The buyer
 * allowed it once, for one search, and the seller has said yes to exactly the offer that search sent. In this order, always:
 *
 *   1. reserve_item_hold asks everything in one step, and writes the attempt with its key. Nothing is asked of Stripe before that row is there.
 *   2. Stripe is asked, under that key (stripe/itemHold.js).
 *   3. The payment is recorded as any held card for an item, and settle_item_hold asks once more what can have changed on the way. What may not stay is let go
 *      at once.
 *
 * A stop after any of these is finished by `sweep`, every two minutes: what Stripe has decides, never what we believe. A hold is never a charge: what comes after
 * is the same for one placed by hand (services/marketplace/handover.js). holdWatchman.js looks at all of it again, and shares nothing with this file.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const stripeService = require('../../../stripe/stripeService');
const itemHold = require('../../../stripe/itemHold');
const { PAYMENT_STATES } = require('../../../stripe/paymentStateMachine');
const words = require('../words');

const sales = () => require('../../marketplace/listingOfferService');
const FREE_MS = 30 * 60 * 1000;
// Longer than Stripe's client waits for an answer with its own retries (getStripeClient): whoever began this attempt is done with it by then, or stopped.
const STALE_MS = 90 * 1000;
// Sent again under the same key for this long. After that the key is closed, and the buyer is asked.
const { AGAIN_MS } = itemHold;
const PAGE = 100;

const failed = (what, error) => Object.assign(new Error(`${what}: ${error.message}`), { code: error.code });
async function rpc(name, args) {
  const { data, error } = await supabaseAdmin.rpc(name, args);
  if (error) throw failed(name, error);
  return data;
}

/** The permission behind an offer that a search sent, while it can still be used, or null. */
async function permissionFor(ruleId) {
  if (!ruleId) return null;
  const { data, error } = await supabaseAdmin.from('AgentWatch').select('id, user_id, status, expires_at, permission').eq('status', 'active').eq('permission->>rule_id', ruleId).maybeSingle();
  if (error) throw failed('Permission read failed', error);
  return data;
}
async function wasForCard(ruleId) {
  const { data, error } = await supabaseAdmin.from('AgentWatch').select('permission').eq('permission->>rule_id', ruleId).order('created_at', { ascending: false }).limit(1);
  if (error) throw failed('Permission read failed', error);
  return Boolean(data[0]?.permission.card);
}
const centsOf = (offer) => Math.round(Number(offer.amount) * 100);
/** Too little for a card: the fee would leave its seller nothing, so nobody holds it, by hand (routes/pays.js) or here. They settle it in person. */
const isTooSmall = async (offer) => !(await stripeService.cardPays(offer.seller_id, centsOf(offer)));
/** Whether Pantopus may hold this buyer's card for it, so that it is the one who says what comes after the seller's yes. */
const mayHold = async (offer) => Boolean((await permissionFor(offer.sent_by_rule))?.permission.card) && !(await isTooSmall(offer));

// ─── What people read ──────────────────────────────────────────────────────

// Why nothing is held by itself, to the buyer. What isn't here was Pantopus not being sure, and says no more than that.
const WHY = {
  OVER_PURCHASE: ({ most }) => `It’s over the ${words.dollars(most)} you allowed.`, OVER_SEARCH: () => 'It’s over the limit of your search.', OVER_MONTH: ({ left }) => `It would pass your monthly cap. ${left ? `${words.dollars(left)} is left.` : 'Nothing is left.'}`,
  ONE_OPEN: () => 'One automatic hold is open already.', CARD_CHANGED: () => 'Your card has changed since you allowed it.', CHANGED: () => 'Something about it has changed.', NOT_A_MATCH: () => 'Something you need isn’t confirmed.',
  TOO_SOON: () => 'It’s less than an hour until you get it.', NO_TIME: () => 'No time is set for it.', HOURS: () => 'The bank answered too late for your hours.', TOO_SHORT: () => 'The bank would end the hold too early.',
  RESTING: ({ who }) => (who === 'buyer' ? 'After two late cancellations I don’t buy by myself for 30 days.' : null), declined: () => 'Your card was declined.', needs_you: () => 'Your bank wants you to approve it yourself.',
  GOAL_MET: () => 'You have another one already.', PERMISSION_BROKEN: () => null,
  PAUSED: () => 'Everything is paused.', TAKEN_BACK: () => 'Your permission is over.', SEARCH_CHANGED: () => 'Your search has changed or ended.', PERMISSION_OVER: () => 'Your permission is over.', ENDS_FIRST: () => 'I couldn’t reserve it in time.', SELLER_NOT_PAYABLE: () => 'The seller can’t take card payments right now.',
};
// These only wait: nothing has to be decided anew.
const WAITS = { HOURS: 'next', CARD_TOO_SHORT: 'from' };
// The buyer or the seller ended it, or the buyer is paying it by hand: they know, or hear it from there.
const SAID_ELSEWHERE = new Set(['OFFER_OVER', 'NOT_ACCEPTED', 'BY_HAND', 'NOT_FOR_SALE']);
const HOUR = 60 * 60 * 1000;

async function titleOf(offer) {
  const { data } = await supabaseAdmin.from('Listing').select('title').eq('id', offer.listing_id).maybeSingle();
  return data?.title || 'your item';
}
const nameOf = (userId) => require('../talk/tell').firstOf(userId);
const priceOf = (offer) => words.dollars(centsOf(offer));
const clockFor = async (userId, at) => new Date(at).toLocaleTimeString('en-US', { timeZone: await require('../../ai/chatContext').userTimeZone(userId), hour: 'numeric', minute: '2-digit' }).replace(':00', '');
const when = (zone, at) => words.near(words.at(at, zone), words.at(Date.now(), zone));

/** Both hear it, each once: the buyer how long they can cancel freely, the seller that nothing is paid. */
async function tellHeld(offer, attempt) {
  const [title, buyer] = await Promise.all([titleOf(offer), nameOf(offer.buyer_id)]);
  const held = attempt.events.find((one) => one.did === 'held');
  const until = new Date(Date.parse(held.at) + FREE_MS);
  const price = priceOf(offer);
  await sales().tellAbout(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon: '💳', key: `item-hold:${attempt.id}:held`, title: `${title} · ${price} held`, body: `Cancel free until ${await clockFor(offer.buyer_id, until)}. You haven’t been charged. You’re charged only when you confirm that you have it.` });
  await sales().tellAbout(offer, offer.seller_id, { type: 'listing_offer_confirm', icon: '💳', key: `item-hold:${attempt.id}:seller`, title: `${title} is reserved for ${buyer}`, body: `${buyer}’s card is held for ${price}. Nothing is paid yet. They can cancel freely until ${await clockFor(offer.seller_id, until)}, so wait before you prepare or leave.` });
}
/** The seller said yes, and it waits: said once, with the time. */
async function tellWaiting(offer, watch, { code, at }) {
  const line = code === 'HOURS' ? `I can reserve it from ${when(watch.permission.zone, at)}, in your hours.` : `With this card I can reserve it from ${when(watch.permission.zone, at)}.`;
  await sales().tellAbout(offer, offer.buyer_id, { type: 'listing_offer_accepted', icon: '✅', key: `item-hold:${offer.id}:waits:${code}`, title: `${await nameOf(offer.seller_id)} said yes: ${await titleOf(offer)}`, body: `${line} Nothing is held yet. You can also reserve it yourself.` });
}
/** It isn't held by itself, and the buyer decides. */
async function tellAsk(offer, why, more = {}) {
  if (SAID_ELSEWHERE.has(why)) return;
  // Whoever ended it meanwhile has said so.
  const now = await sales().fetchOffer(offer.id);
  if (now.status !== 'accepted' || now.ending) return;
  const line = WHY[why]?.(more);
  await sales().tellAbout(offer, offer.buyer_id, { type: 'listing_offer_accepted', icon: '✅', key: `item-hold:${offer.id}:ask`, title: `${await nameOf(offer.seller_id)} said yes: ${await titleOf(offer)}`, body: `${line ? `${line} ` : ''}I didn’t reserve it for ${priceOf(offer)} by myself, and nothing is held for it. Reserve it yourself if you want it.` });
}

/** Stripe hasn't said for a while. Said once: they can't pay it by hand meanwhile either. */
const tellUnknown = async (offer) => sales().tellAbout(offer, offer.buyer_id, { type: 'listing_offer_confirm', icon: '💳', key: `item-hold:${offer.id}:unknown`, title: `${await nameOf(offer.seller_id)} said yes: ${await titleOf(offer)}`, body: `I’ve asked your bank to hold ${priceOf(offer)}, and it hasn’t answered yet. You haven’t been charged. I’ll tell you as soon as I know.` });

const OURS = (query) => query.eq('provider_kind', 'pantopus_native').eq('spend_category', 'shopping');

// ─── Placing one ───────────────────────────────────────────────────────────

const keyFor = (watchId, offerId) => `item-hold:${watchId}:${offerId}`;
const askDatabase = (watchId, offer) => rpc('reserve_item_hold', { p_watch_id: watchId, p_offer_id: offer.id, p_total_cents: centsOf(offer), p_key: keyFor(watchId, offer.id) });
const settle = (attempt, said, more) => rpc('settle_item_hold', { p_attempt_id: attempt.id, p_said: said, p_payment_id: more.payment || null, p_ref: more.ref || null, p_why: more.why || null });

/**
 * A yes that waited for the buyer's hours isn't held in the very minute they begin, which would tell the seller when that is: somewhere in the first twenty
 * minutes, always the same for one permission. Not when the handover is so near that it would be too late.
 */
async function isEarly(offer, watch, now = Date.now()) {
  if (Date.parse(offer.terms.window.start) - now < HOUR + 25 * 60 * 1000) return false;
  const then = now - (parseInt(String(watch.id).slice(0, 6), 16) % 20) * 60 * 1000;
  if (!(Date.parse(offer.responded_at) < then)) return false;
  const [open, was] = await Promise.all([now, then].map((at) => rpc('item_hold_window', { p_permission: watch.permission, p_at: new Date(at).toISOString() })));
  return open.ok && !was.ok;
}

/**
 * The seller has said yes to an offer that a search sent: holds the buyer's card, if they allowed that. Answers held, waits, asked (the buyer has to do it), unknown
 * (Stripe hasn't said), or null when no permission is there for it.
 */
async function place(offer) {
  const watch = await permissionFor(offer.sent_by_rule);
  if (!watch) {
    // It ended before the seller's yes, or while that waited: they are still told of the yes, once.
    if (!(await wasForCard(offer.sent_by_rule))) return null;
    await tellAsk(offer, 'TAKEN_BACK');
    return 'asked';
  }
  if (!watch.permission.card || await isTooSmall(offer)) return null;
  if (await isEarly(offer, watch)) return 'waits';
  const done = await askDatabase(watch.id, offer);
  if (done.ok) return send(offer, done.attempt);
  if (done.code === 'BY_HAND') {
    // They opened the payment page and approved nothing: it is theirs for a while, and then it is closed here, so that both can't happen.
    const open = (one) => [PAYMENT_STATES.AUTHORIZE_PENDING, PAYMENT_STATES.AUTHORIZATION_FAILED].includes(one.payment_status);
    if ((await sales().checkoutPayments(offer)).every((one) => open(one) || ['canceled', 'failed'].includes(one.payment_status))) return await sales().isBeingPaid(offer) ? 'waits' : place(offer);
  }
  const from = WAITS[done.code] && done[WAITS[done.code]];
  if (from) {
    // Not when it would come too late: the search is over by then, or the handover is there.
    if (Date.parse(from) < Date.parse(watch.expires_at) && Date.parse(from) <= Date.parse(offer.terms.window.start) - HOUR) { await tellWaiting(offer, watch, { code: done.code, at: from }); return 'waits'; }
    done.code = 'ENDS_FIRST';
  }
  // Being sent by another run, or done with: whoever does that says what became of it, whatever is refused here.
  if (done.code === 'SENT' || await isBegun(offer)) return 'unknown';
  // Any other doubt ends the permission and asks: one that was refused on Monday must not go through on Friday, when nobody thinks of it any more.
  const { error } = await supabaseAdmin.from('AgentWatch').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', watch.id).eq('status', 'active');
  if (error) throw failed('Permission not ended', error);
  logger.info('deals.hold_refused', { offerId: offer.id, code: done.code });
  await tellAsk(offer, done.code, done);
  return 'asked';
}

async function isBegun(offer) {
  const { data, error } = await OURS(supabaseAdmin.from('AgentAttempt').select('id')).eq('provider_ref', offer.id).limit(1);
  if (error) throw failed('Holds read failed', error);
  return data.length > 0;
}
const send = async (offer, attempt) => finish(offer, attempt, await itemHold.ask(attempt));

/** What Stripe said, written once and acted on. */
async function finish(offer, attempt, said) {
  if (said.state === 'unknown') { logger.warn('deals.hold_unknown', { attemptId: attempt.id, error: said.error || said.intent?.status }); return 'unknown'; }
  if (said.state === 'refused') {
    // It could still be approved by somebody who has its secret: it ends first.
    if (said.intent.status !== 'canceled') await itemHold.cancel(said.intent.id);
    const done = await settle(attempt, 'nothing', { ref: said.intent.id, why: said.why });
    await tellAsk(offer, done.why);
    return 'asked';
  }
  const payment = await record(attempt, said.intent);
  const done = await settle(attempt, 'held', { payment: payment.id });
  // Another run had closed this attempt already, and the bank holds it all the same: then it goes.
  if (!done.keep) return ['authorized', 'released'].includes(done.attempt.processor_payment_state) && payment.payment_status !== PAYMENT_STATES.CANCELED ? letItGo(offer, { ...done.attempt, payment_id: payment.id }, done.why) : 'asked';
  if (done.attempt.processor_payment_state === 'settled') return 'held';
  // Read again by somebody else, right after each.
  if (await require('../../marketplace/holdWatchman').look(attempt.id) === 'stopped') return 'stopped';
  await tellHeld(offer, done.attempt);
  return 'held';
}

/** The payment as any held card for an item has one, so that everything after knows it. One for each of Stripe's, whoever writes it first. */
async function record(attempt, intent) {
  const { seller_id: payee, card, title } = attempt.terms_snapshot;
  // The fee of a thing that somebody sells, as with a payment by hand (stripeService.itemRate).
  const rate = await stripeService.itemRate(payee);
  const fee = stripeService.itemFee(attempt.reserved_cents, rate);
  const fees = stripeService.calculateFees(attempt.reserved_cents, 0);
  const end = await itemHold.endsAt(intent);
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin.from('Payment').insert({
    payer_id: attempt.user_id, payee_id: payee, gig_id: null, stripe_payment_intent_id: intent.id, stripe_customer_id: card.customer_id, stripe_payment_method_id: card.stripe_id, stripe_charge_id: end.charge_id,
    amount_total: attempt.reserved_cents, amount_subtotal: attempt.reserved_cents, amount_platform_fee: fee.fee_cents, amount_to_payee: fee.you_receive_cents, amount_processing_fee: fees.estimatedStripeFee, currency: 'USD',
    payment_status: PAYMENT_STATES.AUTHORIZED, payment_type: 'gig_payment', is_escrowed: true, authorization_expires_at: end.at, payment_attempted_at: attempt.reserved_at, payment_succeeded_at: now,
    description: `Pantopus listing: ${title}`, metadata: { ...itemHold.metadataOf(attempt), fee_rate: `${rate.pct}%+${rate.fixed_cents}` },
  }).select('*').single();
  if (!error) return data;
  if (error.code !== '23505') throw failed('Payment not recorded', error);
  const { data: there, error: readError } = await supabaseAdmin.from('Payment').select('*').eq('stripe_payment_intent_id', intent.id).single();
  if (readError) throw failed('Payment read failed', readError);
  return there;
}

/** Held, and it may not stay. Stripe's yes to letting it go frees the money (follow_item_hold); until then sweep tries again. */
async function letItGo(offer, attempt, why) {
  await stripeService.cancelAuthorization(attempt.payment_id);
  await require('../../marketplace/holdWatchman').look(attempt.id);
  await tellAsk(offer, why);
  return 'asked';
}

/** After the seller's yes, without making them wait for Stripe. A stop here is finished by sweep. */
function afterYes(offer) {
  place(offer).catch((err) => logger.warn('deals.hold_not_placed', { offerId: offer.id, error: err.message }));
}

// ─── What a stop left ──────────────────────────────────────────────────────

/** An attempt nobody is working on any more, and nobody wrote what became of it. */
async function recover(attempt, now) {
  const offer = await sales().fetchOffer(attempt.provider_ref);
  let intent;
  try { intent = await itemHold.find(attempt); } catch (err) {
    if (now - Date.parse(attempt.reserved_at) > AGAIN_MS) await tellUnknown(offer);
    throw err;
  }
  if (intent) {
    const said = itemHold.read(intent);
    // It is there and nobody has said no: the bank may still be thinking about it.
    if (said.state === 'refused' && intent.status !== 'canceled' && !intent.last_payment_error && now - intent.created * 1000 < 2 * 60 * 1000) return 'unknown';
    return finish(offer, attempt, said);
  }
  // Stripe has nothing: it is sent again, after everything was asked again. Too late for that, or no: then nothing can come under its key any more.
  if (now - Date.parse(attempt.reserved_at) < AGAIN_MS) {
    const again = await askDatabase(attempt.watch_id, offer);
    if (again.ok) return send(offer, again.attempt);
    logger.info('deals.hold_not_sent_again', { attemptId: attempt.id, code: again.code });
  }
  const ref = await itemHold.close(attempt, now).catch((err) => { logger.warn('deals.hold_not_closed', { attemptId: attempt.id, error: err.message }); return null; });
  if (!ref) { await tellUnknown(offer); return 'unknown'; }
  await settle(attempt, 'nothing', { ref, why: 'stopped' });
  await tellAsk(offer, 'stopped');
  return 'asked';
}

async function each(list, what, one) {
  let count = 0;
  for (const row of list) {
    try { await one(row); count += 1; } catch (err) { logger.warn(`deals.${what}_failed`, { id: row.id, error: err.message }); }
  }
  return count;
}

/** What the last hour decided and a stop may have kept from being said. Each notice has a key, so whoever heard it hears nothing twice. */
async function tellLeft(now) {
  const { data, error } = await OURS(supabaseAdmin.from('AgentAttempt').select('*')).neq('dispatch_state', 'claiming').gte('updated_at', new Date(now - 60 * 60 * 1000).toISOString()).lte('updated_at', new Date(now - STALE_MS).toISOString()).order('updated_at', { ascending: false }).limit(PAGE);
  if (error) throw failed('Holds read failed', error);
  return each(data, 'hold_notice', async (attempt) => {
    const last = attempt.events[attempt.events.length - 1];
    const gone = attempt.events.find((one) => ['letting_go', 'nothing'].includes(one.did));
    // Something that nobody allowed is told by whoever found it.
    if (attempt.events.some((one) => one.did === 'stopped')) return;
    const offer = await sales().fetchOffer(attempt.provider_ref);
    if (last.did === 'held' && !offer.ending) await tellHeld(offer, attempt);
    else if (gone && attempt.reservation_state === 'released') await tellAsk(offer, gone.why);
  });
}

/** Every two minutes: what a stop left between any two steps, holds that may not stay, and yeses that wait for the person's hours. */
async function sweep(now = Date.now()) {
  await rpc('catch_up_item_holds', {}).catch((err) => logger.warn('deals.holds_not_caught_up', { error: err.message }));
  const { data: left, error } = await OURS(supabaseAdmin.from('AgentAttempt').select('*')).eq('dispatch_state', 'claiming').lte('reserved_at', new Date(now - STALE_MS).toISOString()).order('reserved_at').limit(PAGE);
  if (error) throw failed('Holds read failed', error);
  const { data: going, error: goingError } = await OURS(supabaseAdmin.from('AgentAttempt').select('*')).eq('processor_payment_state', 'authorized').contains('events', JSON.stringify([{ did: 'letting_go' }])).order('reserved_at').limit(PAGE);
  if (goingError) throw failed('Holds read failed', goingError);
  // Said yes to, and nobody has asked for the hold yet: the server stopped, or the hours hadn't begun.
  const { data: waiting, error: waitingError } = await supabaseAdmin.from('ListingOffer').select('*').not('sent_by_rule', 'is', null).eq('status', 'accepted').is('ending', null).order('id').limit(PAGE * 5);
  if (waitingError) throw failed('Offers read failed', waitingError);
  const { data: begun, error: begunError } = waiting.length ? await OURS(supabaseAdmin.from('AgentAttempt').select('provider_ref')).in('provider_ref', waiting.map((offer) => offer.id)) : { data: [] };
  if (begunError) throw failed('Holds read failed', begunError);
  const had = new Set(begun.map((one) => one.provider_ref));
  const done = { recovered: await each(left, 'hold_recovery', (attempt) => recover(attempt, now)),
    let_go: await each(going, 'hold_release', async (attempt) => letItGo(await sales().fetchOffer(attempt.provider_ref), attempt, attempt.events.find((one) => one.did === 'letting_go').why)),
    placed: await each(waiting.filter((offer) => !had.has(offer.id)), 'hold_waiting', place) };
  await tellLeft(now);
  if (done.recovered || done.let_go) logger.info('deals.holds_swept', done);
  return done;
}

/** Whether the bank's hold that just ended was one of these that wasn't to stay: then the buyer has heard why already. */
async function endedByUs(payment) {
  if (!payment.metadata?.agent_attempt_id) return false;
  const { data, error } = await supabaseAdmin.from('AgentAttempt').select('events').eq('id', payment.metadata.agent_attempt_id).maybeSingle();
  if (error) throw failed('Hold read failed', error);
  return Boolean(data?.events.some((one) => ['letting_go', 'stopped'].includes(one.did)));
}

/** Stripe says that a card is held, and no payment of ours knows of it: one that is still being written is finished by sweep, and any other is let go right now. */
async function turnedUp(intent) {
  const { data, error } = await supabaseAdmin.from('AgentAttempt').select('dispatch_state').eq('id', intent.metadata.agent_attempt_id).maybeSingle();
  if (error) throw failed('Hold read failed', error);
  // One of another place that uses the same account, or one that holdWatchman.js has to look at.
  if (!data || data.dispatch_state === 'claiming') return;
  logger.error('deals.hold_turned_up_late', { attemptId: intent.metadata.agent_attempt_id });
  await itemHold.cancel(intent.id);
}

module.exports = { turnedUp, permissionFor, mayHold, place, afterYes, sweep, endedByUs, FREE_MS };
