'use strict';

/**
 * Booking one helper that nobody tapped for (docs/product/deal-agent/21-hiring-hold-contract.md, sections 5 and 6), on a switch of its own that is off. In this order, always:
 *
 *   1. reserve_task_hold asks everything in one step, and writes the attempt with its key and the one open row that a payment by hand has too. Nothing is asked of Stripe before.
 *   2. Stripe is asked, under that key (stripe/itemHold.js).
 *   3. The payment is recorded as a task's, and settle_task_hold asks once more what can have changed on the way. Held, and all as it was: it books in the same step. Anything else is let go,
 *      and nobody hears of a booking.
 *
 * A stop after any of these is finished by `sweep`, every two minutes: what Stripe has decides, never what we believe. What only words can tell is asked here, right before 1 and right before 3.
 * What both sides read of a booking is in taskBooking.js.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const stripeService = require('../../../stripe/stripeService');
const taskFee = require('../../taskFee');
const itemHold = require('../../../stripe/itemHold');
const { PAYMENT_STATES } = require('../../../stripe/paymentStateMachine');
const { loadTaskPersonName } = require('../../../utils/listingCreatorIdentity');
const gigEligibility = require('../../gigEligibility');
const homes = require('../../dispatch/homes');
const standing = require('../../ai/rules');
const compare = require('../compare');
const dealStore = require('../store');
const fixedWork = require('../fixedWork');
const verified = require('../verified');
const { verificationPolicy } = require('../../../utils/verificationAge');
const words = require('../words');
const times = require('./taskTimes');
const permission = require('./taskPermission');
const { approvedBefore, idlePages } = require('./hold');
const { autoHireOnOrThrow } = require('../switches');
const { isPaused } = require('../../ai/pauses');
const { DEFAULT_TIMEZONE } = require('../../ai/llm');

// As hold.js: whoever began an attempt is done with it by then, or stopped.
const STALE_MS = 90 * 1000;
const { AGAIN_MS } = itemHold;
const HOUR = 60 * 60 * 1000;
const PAGE = 100;
const OVER = 5000;
const BOOKED_RUN = 'deal_booked';
const REFUSED_RUN = 'deal_not_booked';

const failed = (what, error) => Object.assign(new Error(`${what}: ${error.message}`), { code: error.code });
async function rpc(name, args) {
  const { data, error } = await supabaseAdmin.rpc(name, args);
  if (error) throw failed(name, error);
  return data;
}
const did = (attempt, what) => attempt.events.find((one) => one.did === what) || null;
const note = (attempt, what, more = null) => rpc('note_task_hold', { p_attempt_id: attempt.id, p_did: what, p_more: more });
const OURS = (query) => query.eq('provider_kind', 'pantopus_native').eq('spend_category', 'home_service');
async function readAll(make, what) {
  for (const rows = []; ;) {
    const query = make().order('id').limit(PAGE);
    const { data, error } = await (rows.length ? query.gt('id', rows[rows.length - 1].id) : query);
    if (error) throw failed(`${what} read failed`, error);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}
const attempts = () => OURS(supabaseAdmin.from('AgentAttempt').select('*'));
async function readAttempt(id) {
  const { data, error } = await attempts().eq('id', id).maybeSingle();
  if (error) throw failed('Booking read failed', error);
  return data;
}

// ─── Why nobody is booked, as the poster reads it ──────────────────────────

// In front of "I reserved Alex until 6:05 PM. Pay $85 to book." or "Book Alex yourself if it still fits." NOT_SURE says nothing about the helper, and what isn't here says no more than that.
const WHY = {
  declined: () => 'Your card was declined.', needs_you: () => 'Your bank wants you to approve it yourself.', ONE_OPEN: () => 'One automatic hold is open already.',
  OVER_MONTH: ({ left }) => `It would pass your monthly cap.${left == null ? '' : left ? ` ${words.dollars(left)} is left.` : ' Nothing is left.'}`, OVER_BOOKING: ({ most }) => (most ? `It’s over the ${words.dollars(most)} you allowed.` : 'It’s over what you allowed.'),
  CARD_CHANGED: () => 'Your card has changed since you allowed it.', TOO_SHORT: () => 'The bank would end the hold too early.', TOO_SOON: () => 'It’s less than two hours until the work.', RESTING: () => 'After two late cancellations I don’t book by myself for 30 days.',
  PROBLEM_OVERDUE: () => 'A person at Pantopus still has to look at something else of yours first.', HELPER_WROTE: ({ name }) => `${name} wrote something you should read first.`, NO_HOURS: ({ name, other }) => (other ? `${name} named another time than your task.` : `${name} hasn’t said from when to when.`),
  BEFORE_CHANGE: ({ name, unsaid }) => (unsaid ? `${name} answered from an app that doesn’t say what they had read.` : `${name} answered before you changed the task.`), NOT_VERIFIED: () => 'I can only book by myself once your home and your identity are verified.',
  MONTH_UNKNOWN: () => 'I couldn’t count what you’ve spent this month.', HOURS: () => 'The bank answered too late for your hours.', ENDS_FIRST: ({ card }) => (card ? 'With this card I could book only when it’s too late for the work.' : 'Your hours begin too late for the work.'),
};
const whyLine = (code, more) => (WHY[code] || (({ name }) => `I couldn’t book ${name} by myself.`))(more);
// The poster ended it, or it is somebody else's now: they know, or hear it from there. Nothing is reserved instead.
const ENDS = new Set(['SWITCH_OFF', 'PAUSED', 'PERMISSION_OVER', 'PERMISSION_BROKEN', 'TASK_CHANGED', 'TAKEN_BACK', 'NOT_OPEN', 'BY_HAND', 'CANCELED', 'WITHDRAWN', 'HOME_LOST', 'MANDATE_OFF']);

/** Keeps why the poster has to do it themself, for the page of the bids (reserve.js) and for a day. Nobody else reads it. */
async function noteRefused(row, gig, bid, { code, line }) {
  await standing.recordRun({ ...row, kind: REFUSED_RUN }, { ok: true, summary: `Didn’t book ${compare.firstName(bid)}`, outcome: { gig_id: gig.id, bid_id: bid.id, code, line } });
}

/** Asked again with the next round: what can't be read right now is neither a yes nor a reason. */
const known = (refusal) => { if (refusal?.status === 503) throw new Error(`Not known right now: ${refusal.body.code}`); return refusal; };

// ─── What only the server can ask ──────────────────────────────────────────

/** The poster and their task: null, or { code } that ends the permission. */
async function posterProblem(row, gig) {
  const mine = await homes.verifiedHomeIds(row.user_id);
  if (gig.task_format !== 'remote' && !mine.includes(gig.origin_home_id)) return { code: 'HOME_LOST' };
  // Also for work that needs no visit: who they are and where they live.
  if (!(await verified.hasBoth(row.user_id))) return { code: 'NOT_VERIFIED' };
  if (fixedWork.whyNever(gig, { posterId: row.user_id, homes: mine }) || known(await gigEligibility.adultRefusal(row.user_id, 'book somebody'))) return { code: 'TASK_CHANGED' };
  return null;
}
/** The helper and their words: null, or { code } that asks the poster. */
async function helperProblem(gig, bid) {
  if (fixedWork.saysMore(bid)) return { code: 'HELPER_WROTE' };
  if (known(await gigEligibility.takeRefusal(bid.user_id, gig)) || known(await gigEligibility.payeeRefusal(bid.user_id))) return { code: 'NOT_SURE' };
  const { data, error } = await supabaseAdmin.from('User').select('account_type').eq('id', bid.user_id).maybeSingle();
  if (error) throw failed('Helper read failed', error);
  // A business has no home of its own, and isn't booked by itself. That a helper hasn't verified their home or their identity is theirs alone to know.
  if (data?.account_type === 'business' || !(await verified.hasBoth(bid.user_id))) return { code: 'NOT_SURE' };
  return null;
}

// ─── When ──────────────────────────────────────────────────────────────────

/** From when to when this helper would come, as task_hours_agreed in the database, or null when nobody has agreed on it. */
function hoursOf(gig, bid) {
  const [from, to, start, end] = [gig.time_window_start, gig.time_window_end, bid.starts_at, bid.ends_at].map((value) => Date.parse(value || ''));
  if (to > from) return start >= from && end <= to && end > start ? { start, end } : null;
  const one = Date.parse(gig.time_window_start || gig.scheduled_start || '');
  if (!Number.isFinite(one) || !(Number(gig.estimated_duration) > 0)) return null;
  if (!bid.starts_at) return { start: one, end: one + Number(gig.estimated_duration) * HOUR };
  return start === one && end > start ? { start, end } : null;
}
/** When this one would be booked under this permission (taskTimes.planFor), or, without an offer, when anybody would. */
function planOf(row, gig, watch, bid, now) {
  const work = times.workOf(gig);
  const agreed = bid && hoursOf(gig, bid);
  return times.planFor({ until: Date.parse(row.config.until), hours: watch.permission.hours, zone: watch.permission.zone, brand: watch.permission.card.brand, work: agreed || { start: work.lastStart, end: work.end }, expiresAt: bid?.expires_at ? Date.parse(bid.expires_at) : null, now });
}
/** Not in the very minute their hours begin, which would tell a helper when that is: somewhere in the first twenty minutes, always the same for one permission (hold.js, isEarly). */
function isEarly(watch, plan, work, bid, now) {
  if (plan.for !== 'hours') return false;
  const later = plan.at + (parseInt(String(watch.id).slice(0, 6), 16) % 20) * 60 * 1000;
  const soonest = Math.min(work.start - times.LEAD_MS, bid.expires_at ? Date.parse(bid.expires_at) : Infinity);
  return now < later && later + 10 * 60 * 1000 < soonest;
}

/**
 * The permission's part of "Handle everything" (autoReserve.js), for the bid that is recommended. Answers null when there is nothing for it to do (then it goes on as without one), { waits: true }
 * while it isn't time or the bank is being asked, or { ask: { code, line } } when the poster has to do it themself: then that one is reserved as today, with why.
 */
async function consider(row, bid, { owner, why, now = Date.now() }) {
  if (!(await autoHireOnOrThrow(owner))) return null;
  if (await permission.openAttempt(row)) return { waits: true };
  const watch = await permission.standing(row);
  if (!watch) return null;
  const gig = await permission.gigOf(row.config.gig_id);
  const more = { name: compare.firstName(bid) };
  const ask = async (code, extra = {}) => {
    await endPermission(watch.id, 'completed');
    const line = whyLine(code, { ...more, ...extra });
    logger.info('deals.booking_refused', { ruleId: row.id, bidId: bid.id, code, why: extra.why });
    await noteRefused(row, gig, bid, { code, line });
    return { ask: { code, line } };
  };
  const plan = planOf(row, gig, watch, bid, now);
  // Its offer runs out before it could be booked: the page says so, and the comparing goes on.
  if (plan.expires) return { waits: true };
  if (plan.late) return now < plan.askFrom ? { waits: true } : ask('ENDS_FIRST', { card: plan.for === 'card' });
  if (now < plan.at) return { waits: true };
  const agreed = hoursOf(gig, bid);
  if (agreed && isEarly(watch, plan, agreed, bid, now)) return { waits: true };
  const own = await posterProblem(row, gig);
  if (own) return own.code === 'NOT_VERIFIED' ? ask(own.code) : over(row, gig, watch, own.code);
  const theirs = agreed ? await helperProblem(gig, bid) : { code: 'NO_HOURS', other: Boolean(bid.starts_at) };
  if (theirs) return ask(theirs.code, theirs);
  if (!(await itemHold.isStill(watch.permission.card))) return ask('CARD_CHANGED');
  // Read before anything is reserved; while it can't be, it is tried again at the next look.
  const rate = await taskFee.rateFor({ posterId: gig.user_id, helperId: bid.user_id, gigId: gig.id, strict: true }).catch((err) => { if (err.code !== 'FEE_UNAVAILABLE') throw err; return null; });
  if (!rate) return { waits: true };
  const at = words.at(now, watch.permission.zone);
  const done = await askDatabase(watch.id, bid, {
    helper_name: more.name, poster_name: firstOf(await loadTaskPersonName(gig.user_id, 'Your neighbor')), why, when: `${words.longDay(words.at(agreed.start, watch.permission.zone), at)}, ${words.range(words.at(agreed.start, watch.permission.zone), words.at(agreed.end, watch.permission.zone))}`,
  });
  if (done.ok) {
    tellPoster(done.attempt);
    return { waits: true, did: await send(done.attempt, rate) };
  }
  // Its hours, or the card's time, are a minute away; or somebody is doing it already.
  if (['HOURS', 'CARD_TOO_SHORT', 'SENT', 'OFFER_CHANGED'].includes(done.code)) return { waits: true };
  // Other hours took its place in this very moment: the new one is asked next.
  if (done.code === 'PERMISSION_OVER') { const other = await permission.standing(row); if (other && other.id !== watch.id) return { waits: true }; }
  if (ENDS.has(done.code)) return over(row, gig, watch, done.code);
  return ask(done.code, done);
}
/** Every change of it, for the poster's own open pages: the helper reads what the task and their offer say, and never that a permission or the bank is behind it. */
const tellPoster = ({ user_id: userId, terms_snapshot: { gig_id: gigId } }) => require('../../notificationService').emitGigChangedTo(userId, gigId, 'status-change');
const firstOf = (name) => String(name).split(/\s+/)[0];
/** Used up, and nobody is reserved by it. A lost home is said, and "Handle everything" ends with it: whoever moved out isn't asked to pay for work there. */
async function over(row, gig, watch, code) {
  await endPermission(watch.id, 'expired');
  tellPoster({ user_id: row.user_id, terms_snapshot: { gig_id: gig.id } });
  logger.info('deals.booking_over', { ruleId: row.id, code });
  if (code === 'HOME_LOST') return { stop: 'home' };
  return code === 'SWITCH_OFF' || code === 'MANDATE_OFF' ? null : { waits: true };
}
const endPermission = async (watchId, status) => {
  const { error } = await supabaseAdmin.from('AgentWatch').update({ status, updated_at: new Date().toISOString() }).eq('id', watchId).eq('status', 'active');
  if (error) throw failed('Permission not ended', error);
};
/** A month that can't be read can't be counted: a doubt like any other, and they are asked. */
const askDatabase = async (watchId, bid, said) => rpc('reserve_task_hold', {
  p_home_policy: verificationPolicy(),
  p_watch_id: watchId, p_bid_id: bid.id, p_bid_updated_at: bid.updated_at, p_total_cents: Math.round(Number(bid.bid_amount) * 100), p_key: `task-hold:${watchId}:${bid.id}`, p_said: said, p_idle: await idlePages((await ownerOf(watchId)).user_id),
}).catch((err) => { if (!/^22/.test(err.code || '')) throw err; return { ok: false, code: 'MONTH_UNKNOWN' }; });
async function ownerOf(watchId) {
  const { data, error } = await supabaseAdmin.from('AgentWatch').select('user_id').eq('id', watchId).single();
  if (error) throw failed('Permission read failed', error);
  return data;
}

// ─── The bank, and what it said ────────────────────────────────────────────

/** What Pantopus keeps of it, decided once with the acceptance that the reservation opened, before the bank is asked. */
const feeOf = ({ user_id: posterId, reserved_cents: amount, terms_snapshot: { acceptance_id: id, gig_id: gigId, helper_id: helperId } }, rate = null) => taskFee.agreedFee({ id, gig_id: gigId, payer_id: posterId, payee_id: helperId, amount }, rate);
const send = async (attempt, rate = null) => { await feeOf(attempt, rate); return finish(attempt, await itemHold.ask(attempt)); };
const settle = (attempt, said, more) => rpc('settle_task_hold', {
  p_home_policy: verificationPolicy(), p_attempt_id: attempt.id, p_said: said,
  p_payment_id: more.payment || null, p_ref: more.ref || null, p_why: more.why || null, p_before: more.before || null,
});
async function paymentOf(intentId) {
  const { data, error } = await supabaseAdmin.from('Payment').select('*').eq('stripe_payment_intent_id', intentId).maybeSingle();
  if (error) throw failed('Payment read failed', error);
  return data;
}

/** What Stripe said, written once and acted on. Answers booked, asked (nobody is, and the poster knows why), or unknown (Stripe hasn't said). */
async function finish(attempt, said) {
  if (said.state === 'unknown') { logger.warn('deals.booking_unknown', { attemptId: attempt.id, error: said.error || said.intent?.status }); return 'unknown'; }
  const known = said.state === 'refused' && said.intent.status === 'canceled' ? await paymentOf(said.intent.id) : null;
  if (said.state === 'refused' && !known) {
    // It could still be approved by somebody who has its secret: it ends first. Stripe forgets why the bank refused once it is canceled, so that is kept before.
    if (said.intent.status !== 'canceled') { await note(attempt, 'refused', { why: said.why }); await itemHold.cancel(said.intent.id); }
    const why = said.why === 'stopped' ? did(await readAttempt(attempt.id), 'refused')?.why || said.why : said.why;
    return after(await settle(attempt, 'nothing', { ref: said.intent.id, why }));
  }
  const payment = known || await record(attempt, said.intent);
  let why = known ? null : await whyNotNow(attempt, said.intent);
  if (!known && !why) {
    const { helper_id: payeeId, gig_id: gigId } = attempt.terms_snapshot;
    // Read at Stripe once more, as before every booking that somebody pays by hand: the amount, both people, and the bank's own end.
    await stripeService.verifyGigAuthorization(payment.id, { gigId, payerId: attempt.user_id, payeeId, amount: attempt.reserved_cents });
  }
  const { ids: before, sure } = await approvedBefore(attempt, () => itemHold.approvedAt(said.intent)).catch((err) => { if (!/^22/.test(err.code || '')) throw err; return { ids: null, sure: true }; });
  // Something in their month that Stripe can't speak for right now: somebody would be told of a booking that has to go again. Then it isn't made.
  if (!sure) why = why || 'MONTH_UNKNOWN';
  return after(await settle(attempt, 'held', { payment: payment.id, before, why }));
}
/** What can have changed for the server while the bank was asked. */
async function whyNotNow(attempt, intent) {
  const row = await rowOf(attempt);
  const gig = await permission.gigOf(attempt.terms_snapshot.gig_id).catch(() => null);
  if (!row || !gig) return null; // (The database sees that by itself.)
  const own = await posterProblem(row, gig);
  if (own) return ['HOME_LOST', 'NOT_VERIFIED'].includes(own.code) ? own.code : 'NOT_SURE';
  const theirs = await helperProblem(gig, await bidOf(attempt));
  if (theirs) return theirs.code;
  return await itemHold.isCard(intent, attempt.terms_snapshot.card) ? null : 'CARD_CHANGED';
}
async function rowOf(attempt) {
  const { data, error } = await supabaseAdmin.from('AgentWatch').select('permission->>rule_id').eq('id', attempt.watch_id).maybeSingle();
  if (error) throw failed('Permission read failed', error);
  return data && dealStore.find(attempt.user_id, data.rule_id);
}
async function bidOf(attempt) {
  const { data, error } = await supabaseAdmin.from('GigBid').select('*').eq('id', attempt.provider_ref).maybeSingle();
  if (error) throw failed('Offer read failed', error);
  return data || { id: attempt.provider_ref, user_id: attempt.terms_snapshot.helper_id, message: attempt.terms_snapshot.offer.message, starts_at: attempt.terms_snapshot.offer.starts_at };
}

/** The payment as a booking by hand has one (stripeService.createPaymentIntentForGig), so that everything after knows it. One for each of Stripe's, whoever writes it first. */
async function record(attempt, intent) {
  const { helper_id: payee, gig_id: gigId, card, title, task } = attempt.terms_snapshot;
  const fees = await feeOf(attempt);
  const kept = taskFee.keptOn(fees);
  const end = await itemHold.endsAt(intent);
  const { data, error } = await supabaseAdmin.from('Payment').insert({
    payer_id: attempt.user_id, payee_id: payee, gig_id: gigId, home_id: task.home_id || null, stripe_payment_intent_id: intent.id, stripe_customer_id: card.customer_id, stripe_payment_method_id: card.stripe_id, stripe_charge_id: end.charge_id,
    amount_total: attempt.reserved_cents, amount_subtotal: attempt.reserved_cents, amount_platform_fee: fees.platformFee, amount_to_payee: fees.amountToPayee, amount_processing_fee: fees.estimatedStripeFee, currency: 'USD',
    payment_status: PAYMENT_STATES.AUTHORIZED, payment_type: 'gig_payment', is_escrowed: true, authorization_expires_at: end.at, payment_attempted_at: attempt.reserved_at, payment_succeeded_at: new Date().toISOString(),
    description: `Pantopus task: ${title}`, metadata: { ...itemHold.metadataOf(attempt), ...kept.metadata }, ...kept.columns,
  }).select('*').single();
  if (!error) return data;
  if (error.code !== '23505') throw failed('Payment not recorded', error);
  return paymentOf(intent.id);
}

/** What was decided is acted on: told, let go, and what somebody asked for in that moment is done. */
async function after({ booked, attempt, why }) {
  if (booked) {
    // Read again by somebody else, right after each.
    if (await require('./taskWatchman').look(attempt.id).catch((err) => { logger.error('deals.booking_not_checked', { attemptId: attempt.id, error: err.message }); return null; }) === 'stopped') return 'stopped';
    await tellBooked(attempt);
    return 'booked';
  }
  if (attempt.processor_payment_state === 'authorized') await letItGo(attempt);
  await sayWhyNot(attempt, why);
  await grant(attempt);
  tellPoster(attempt);
  return 'asked';
}
/** Held, and it may not stay. Stripe's yes to letting it go frees the money and the offer; until then sweep tries again. */
async function letItGo(attempt) {
  const may = await rpc('release_task_hold', { p_attempt_id: attempt.id });
  if (may.go) {
    if (!attempt.payment_id || may.payment_id !== attempt.payment_id) throw new Error('Task hold changed');
    await stripeService.cancelAuthorization(may.payment_id, { askStripe: true, expectedTaskAttempt: attempt.id });
  }
  if (may.why !== 'BOOKED') await rpc('close_task_checkout', { p_acceptance_id: attempt.terms_snapshot.acceptance_id });
}

/** Both have their notice from the step that booked (materialize_paid_gig_acceptance); here open pages read it again, and it stands in what Pantopus did today. Once, and never of one that was stopped since (taskWatchman.js): nobody had allowed it. */
async function tellBooked(attempt) {
  const { gig_id: gigId, bid_id: bidId, helper_name: name, title, why } = attempt.terms_snapshot;
  const { emitGigChanged } = require('../../notificationService');
  for (const event of ['bid-accepted', 'status-change']) emitGigChanged(gigId, event);
  const now = await readAttempt(attempt.id);
  if (!now || did(now, 'told')) return;
  const row = did(now, 'stopped') ? null : await rowOf(attempt);
  if (row) await standing.recordRun({ ...row, kind: BOOKED_RUN }, { ok: true, name: BOOKED_RUN, summary: `Booked ${name} for ${words.dollars(attempt.reserved_cents)}`, outcome: { gig_id: gigId, bid_id: bidId, about: title, name, why, line: `I booked ${name} for ${words.dollars(attempt.reserved_cents)}, as you allowed.` } });
  await note(attempt, 'told');
}
/** Nobody is booked: the poster hears why, once, with the two hours of today where there is time for that. Nothing where they ended it themself. */
async function sayWhyNot(attempt, code) {
  require('../reserve').changed(attempt.terms_snapshot.gig_id);
  const now = await readAttempt(attempt.id);
  if (did(now, 'said')) return;
  const row = await rowOf(attempt);
  if (row && code === 'HOME_LOST') await require('../autoReserve').stop(row, 'home', { id: attempt.terms_snapshot.gig_id, title: attempt.terms_snapshot.title });
  else if (row && !ENDS.has(code)) {
    const left = code === 'OVER_MONTH' ? await monthLeft(attempt) : null;
    await require('../autoReserve').instead(row, attempt.provider_ref, { code, line: whyLine(code, { name: attempt.terms_snapshot.helper_name, left }) });
  }
  await note(attempt, 'said', { why: code });
}
/** What was left of the month as it was decided, or null while that can't be read: the reason stands without it. */
async function monthLeft(attempt) {
  const { data, error } = await supabaseAdmin.from('AgentWatch').select('permission').eq('id', attempt.watch_id).maybeSingle();
  if (error || !data) return null;
  const used = await require('./permission').shared.monthOf(attempt.user_id, data.permission.zone).catch(() => null);
  return used === null ? null : Math.max(data.permission.month_cents - used, 0);
}
/** What the poster or the helper asked for while the bank was asked (wish_of_task_hold): now nothing stands in its way. */
async function grant(attempt) {
  const now = await readAttempt(attempt.id);
  const wishes = now.events.filter((one) => one.did === 'wish');
  if (!wishes.length || did(now, 'wish_done')) return;
  if (now.reservation_state !== 'released') return; // still held at the bank: sweep comes back to it
  for (const wish of wishes) await require('./taskBooking').granted(now, wish);
  await note(attempt, 'wish_done');
}

// ─── What a stop left ──────────────────────────────────────────────────────

/** An attempt nobody is working on any more, and nobody wrote what became of it. */
async function recover(attempt, now) {
  const old = now - Date.parse(attempt.reserved_at);
  let said;
  try { said = await itemHold.find(attempt); } catch (err) { if (old > AGAIN_MS) await tellUnknown(attempt); throw err; }
  if (said) return finish(attempt, said);
  if (old < AGAIN_MS && !attempt.events.some((one) => one.did === 'wish') && await itemHold.isStill(attempt.terms_snapshot.card)) {
    const bid = await bidOf(attempt);
    const again = await askDatabase(attempt.watch_id, { ...bid, bid_amount: attempt.reserved_cents / 100, updated_at: bid.updated_at || attempt.reserved_at }, attempt.terms_snapshot);
    if (again.ok) return send(again.attempt);
    logger.info('deals.booking_not_sent_again', { attemptId: attempt.id, code: again.code });
  }
  const ref = await itemHold.close(attempt, now).catch((err) => { logger.warn('deals.booking_not_closed', { attemptId: attempt.id, error: err.message }); return null; });
  if (!ref) { await tellUnknown(attempt); return 'unknown'; }
  return after(await settle(attempt, 'nothing', { ref, why: 'stopped' }));
}
/**
 * Stripe hasn't said for a while. Said once: they can't pay anybody by hand meanwhile either. Its push waits for the end of their quiet hours and of "Pause all", and one that
 * couldn't go or be held right now goes with the next round of held pushes (push_deferred_until). The notice stands before the attempt says so: a stop in between tells nobody twice.
 */
async function tellUnknown(attempt) {
  if (did(attempt, 'unknown')) return;
  const { gig_id: gigId, title } = attempt.terms_snapshot;
  const key = `task-hold:${attempt.id}:unknown`;
  const paused = await isPaused(attempt.user_id);
  const told = await standing.notify(attempt.user_id, { title: `Still checking the payment: ${title}`, body: unknownLine(attempt), link: `pantopus://gigs/${gigId}/bids`, key, ruleId: (await rowOf(attempt))?.id, kind: REFUSED_RUN,
    metadata: { task_hold_id: attempt.id, push_deferred_until: new Date().toISOString() }, push: !paused });
  if (!told) {
    const { data, error } = await supabaseAdmin.from('Notification').select('id').eq('user_id', attempt.user_id).eq('idempotency_key', key).limit(1);
    if (error) throw failed('Notice read failed', error);
    if (!data.length) return; // not stored: the next round tells them
  }
  if (await note(attempt, 'unknown')) tellPoster(attempt);
}
/** For the push of that notice, when it is due: true once the bank has answered, a later time while they have quiet hours or paused everything, or false: it goes. */
async function unknownPushDropped({ user_id: userId, metadata }) {
  const attempt = await readAttempt(metadata.task_hold_id);
  if (attempt?.dispatch_state !== 'claiming') return true;
  if (await isPaused(userId)) return new Date(Date.now() + 5 * 60 * 1000);
  return (await require('../../heldPushes').pushWindow(userId, { fallbackTz: DEFAULT_TIMEZONE })).until || false;
}
const unknownLine = (attempt) => `I’ve asked your bank to hold ${words.dollars(attempt.reserved_cents)}, and it hasn’t answered yet. You haven’t been charged, and nobody is booked. I’ll tell you as soon as I know.`;

async function each(list, what, one) {
  let count = 0;
  for (const row of list) {
    try { await one(row); count += 1; } catch (err) { logger.warn(`deals.${what}_failed`, { id: row.id, error: err.message }); }
  }
  return count;
}
/** Every two minutes, before autoReserve looks at anybody: permissions that are over, and what a stop left between any two steps. */
async function sweep(now = Date.now()) {
  try { for (let i = 0; i < 20 && await rpc('end_task_permissions_over', { p_most: OVER }) === OVER;) i += 1; } catch (err) { logger.warn('deals.booking_permissions_not_ended', { error: err.message }); }
  const since = new Date(now - 24 * HOUR).toISOString();
  const left = await readAll(() => attempts().eq('dispatch_state', 'claiming').lte('reserved_at', new Date(now - STALE_MS).toISOString()), 'Bookings');
  const going = await readAll(() => attempts().eq('processor_payment_state', 'authorized').contains('events', JSON.stringify([{ did: 'letting_go' }])), 'Bookings');
  // Decided, and the server stopped before it was said or done.
  const quiet = await readAll(() => attempts().eq('dispatch_state', 'sent').eq('reservation_state', 'released').gte('updated_at', since).not('events', 'cs', JSON.stringify([{ did: 'booked' }])).not('events', 'cs', JSON.stringify([{ did: 'said' }])), 'Bookings');
  const untold = await readAll(() => attempts().eq('dispatch_state', 'sent').gte('updated_at', since).contains('events', JSON.stringify([{ did: 'booked' }])).not('events', 'cs', JSON.stringify([{ did: 'told' }])), 'Bookings');
  const wished = await readAll(() => attempts().eq('reservation_state', 'released').gte('updated_at', since).contains('events', JSON.stringify([{ did: 'wish' }])).not('events', 'cs', JSON.stringify([{ did: 'wish_done' }])), 'Bookings');
  const done = {
    recovered: await each(left, 'booking_recovery', (attempt) => recover(attempt, now)),
    let_go: await each(going, 'booking_release', async (attempt) => after({ booked: false, attempt, why: did(attempt, 'letting_go').why })),
    said: await each(quiet, 'booking_notice', async (attempt) => { await letItGo(attempt); await sayWhyNot(attempt, (did(attempt, 'letting_go') || did(attempt, 'nothing'))?.why); }),
    told: await each(untold, 'booking_told', tellBooked), wished: await each(wished, 'booking_wish', grant),
  };
  if (Object.values(done).some(Boolean)) logger.info('deals.bookings_swept', done);
  return done;
}

module.exports = { BOOKED_RUN, REFUSED_RUN, consider, planOf, hoursOf, whyLine, unknownLine, unknownPushDropped, noteRefused, sweep, readAttempt, attempts, readAll, each, did, note, rpc, rowOf, letItGo, failed };
