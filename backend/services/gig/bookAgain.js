'use strict';

/**
 * A poster asks a helper they already had for one new visit, privately: only these two can read it. The helper says yes, no, or
 * suggests one change (the time, the length or the price), and the poster says yes or no to that. Nobody is booked before both
 * agree, and a no or silence never makes it a public task.
 *
 * It stands as a "Gig" in the state `draft` until the yes, which makes it an ordinary task of the two
 * (20261231130560_book_same_helper_again.sql; the database takes every step, one at a time). Off behind `book_again`, which goes
 * by the poster; what was sent can be answered all the same.
 *
 * A visit with a price is held on the card that the poster chose when they asked, at the last yes, by the same steps as any
 * accepted offer (gigPaymentAcceptance.js, off the same fee: taskFee.js). Nobody is booked before the money is held. The bank must
 * still hold it two days after the visit ends (deals/spend/cards.js). A visit further ahead than that is booked with nothing held,
 * as both read; jobs/authorizeUpcomingGigs.js asks the bank the day before, as for every booked task, and the work can't start
 * before the money is held.
 *
 * What is read here says nothing of the street, how to get in, or what stood in the notes of the earlier visit.
 */

const db = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isUuid } = require('../../utils/pagingValues');
const { DealError, scopeOn } = require('../deals/switches');
const jobScope = require('../deals/scope');
const places = require('../deals/places');
const { BRANDS, cardName } = require('../deals/spend/cards');
const { cardFrom } = require('../deals/spend/taskTimes');
const taskFee = require('../taskFee');
const acceptance = require('../gigPaymentAcceptance');
const stripeService = require('../../stripe/stripeService');
const { isNoAnswer } = require('../../stripe/noAnswer');
const eligibility = require('../gigEligibility');
const gigPriceRules = require('../gigPriceRules');
const gigAnswers = require('../gigAnswers');
const holds = require('../gigHold');
const flags = require('../featureFlagService');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const { isBlocked } = require('../blockService');
const { checkHomePermission } = require('../../utils/homePermissions');
const { hydrateListingCreatorIdentities, serializeTaskPerson, loadTaskPersonName } = require('../../utils/listingCreatorIdentity');

// Read when asked: it asks here too.
const plans = () => require('./schedulePlan');
const schedules = () => require('./schedules');

const FLAG = 'book_again';
const RULES = { answer_hours: 24, furthest_days: 180, shortest_minutes: 15, longest_minutes: 1440, changes: 1 };
// The list of past helpers looks back as far (GET /gigs/rebookable).
const RECENT_MS = 180 * 24 * 60 * 60 * 1000;
const LISTED_MS = 30 * 24 * 60 * 60 * 1000;
const LIVE = ['pending', 'countered', 'holding', 'unpaid'];
// Whoever began a hold is done with it by then, or stopped.
const STALE_MS = 90 * 1000;

const SAID = {
  NOT_FOUND: [404, 'This request could not be found.'],
  // Never why: that is the other person's own.
  UNAVAILABLE: [409, 'This can’t be asked right now. Your past job and receipt haven’t changed. You can post a new task, or try again later.'],
  ALREADY_ASKED: [409, 'You already asked. Nobody else can see it.'],
  TOO_MANY: [429, 'You asked several times this week. Try again in a few days, or post a new task.'],
  PAST: [400, 'Choose a time that is still ahead.'],
  TOO_FAR: [400, 'Choose a day within the next six months.'],
  LENGTH: [400, 'Choose a length between 15 minutes and 24 hours.'],
  PRICE: [400, 'Enter a price.'],
  CARD_REQUIRED: [400, 'Choose the card to hold the money on.'],
  CARD_EXPIRED: [400, 'That card has expired. Choose another one.'],
  CARD_ENDS_FIRST: [400, 'That card expires before the visit is over and paid. Choose another card, or an earlier day.'],
  CARD_CHANGED: [409, 'That card has changed since you chose it. Choose the card to hold the money on.'],
  CARD_NEEDS_YOU: [400, 'Your bank wants you to confirm this card yourself, and that can’t be done for this visit. Choose another card.'],
  HOLDING: [409, 'The money is being held right now. Look again in a moment.'],
  SAME: [400, 'Change the time, the length or the price first.'],
  ONCE: [409, 'A change can be suggested only once. You can still say yes or no.'],
  CHANGED: [409, 'This request changed meanwhile. Look at it again.'],
  OVER: [409, 'This request has ended.'],
  NOT_YOURS: [409, 'The other person answers next.'],
  BUSY: [409, 'That time is taken in the helper’s calendar. Nothing was booked.'],
  PLAN_CHANGED: [409, 'The plan isn’t the one you saw. Look at it again.'],
};
const fail = (code, more) => new DealError(SAID[code][0], code, SAID[code][1], more);
const unread = (what, error) => {
  logger.warn('book_again.unread', { what, error: error.message });
  return new DealError(503, 'BOOK_AGAIN_UNAVAILABLE', 'We couldn’t check this right now. Please try again.');
};
async function rpc(name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw unread(name, error);
  return data;
}

const isOn = (user) => (isLaunchFeatureEnabled('open_gigs') ? flags.isFeatureEnabled(FLAG, user) : Promise.resolve(false));
const same = (a, b) => Boolean(a) && Boolean(b) && String(a) === String(b);
const minutesOf = (gig) => Math.round(Number(gig.estimated_duration) * 60) || null;

// ─── What the two read ─────────────────────────────────────────────────────

/** The one they ask or were asked by, as tasks name people. `near`: also how far the visit is from the helper's own home. */
async function personOf(userId, readerId, gig = null) {
  if (!userId) return null;
  const holder = { user_id: userId };
  await hydrateListingCreatorIdentities(holder);
  const shown = serializeTaskPerson(holder.creator);
  if (!shown) return null;
  const person = { id: userId, name: await loadTaskPersonName(userId, shown.displayName, readerId), handle: shown.handle || null, photo_url: shown.avatarUrl || null };
  if (!gig) {
    const { data, error } = await db.from('User').select('average_rating, review_count').eq('id', userId).maybeSingle();
    if (error) throw unread('rating', error);
    return { ...person, rating: Number(data?.review_count) > 0 ? data.average_rating : null, reviews: Number(data?.review_count) || 0 };
  }
  const [verified, home] = await Promise.all([require('../dispatch/homes').verifiedHomeIds(userId).catch(() => []), places.homeOf(readerId).catch(() => null)]);
  return { ...person, verified_home: verified.length > 0, miles: home ? places.wholeMiles(places.milesBetween(home, places.shownPoint(gig))) : null };
}

const sourceCard = (gig) => gig && { id: gig.id, title: gig.title, price: Number(gig.price), done_at: gig.owner_confirmed_at || gig.worker_completed_at };
async function sourceOf(id) {
  if (!id) return null;
  const { data, error } = await db.from('Gig').select('id, title, price, owner_confirmed_at, worker_completed_at').eq('id', id).maybeSingle();
  if (error) throw unread('source', error);
  return sourceCard(data);
}

/** What the job includes and what one brings, as the task's page lists it; null for a task from before that list. */
const includes = (gig) => jobScope.requirementRows(gig) || null;
/** The things to buy or carry, and the other answers that stand in the request (vehicle, stairs, tools, licence and so on): the same for both, as both read them before they agree. */
const carried = (gig) => ({ items: gigAnswers.normalizeGigItems(gig.items) || [], answers: gigAnswers.openAnswers({ ...gig, time_zone: places.gigZone(gig) }) });
/** Those of the finished task that send_gig_request takes along. Who is cared for, an event's hours, what to hand in and an urgent request's details stay behind (leftOut). */
const takenAlong = (source) => carried({ ...source, care_details: null, event_details: null, remote_details: null, urgent_details: null });
/** What was told about the earlier visit alone and isn't taken along: how to get in, and details of people and dates. */
function leftOut(gig) {
  const has = (value) => (typeof value === 'string' ? Boolean(value.trim()) : Boolean(value) && Object.keys(value).length > 0);
  return [
    [gig.access_notes || gig.logistics_details?.accessInstructions || gig.pickup_notes || gig.dropoff_notes, 'access', 'How to get in'],
    [gig.special_instructions, 'instructions', 'Special instructions'],
    [gig.care_details, 'care', 'What you wrote about who is cared for'],
    [gig.event_details, 'event', 'The event’s hours and details'],
    [gig.remote_details, 'remote', 'What to hand in'],
    [gig.urgent_details, 'urgent', 'Details of the urgent request'],
    [gig.attachments, 'photos', 'Photos'],
  ].filter(([value]) => has(value)).map(([, key, label]) => ({ key, label }));
}
// ─── The money ─────────────────────────────────────────────────────────────

const centsOf = (price) => Math.round(Number(price) * 100);
/** What both read before a yes: the price, what Pantopus keeps of it and what the helper gets, as it would be charged now. */
async function sums({ posterId, helperId, gigId = null, price, fee = null }) {
  if (!(Number(price) > 0) || !posterId || !helperId) return null;
  const rate = taskFee.withKept(await taskFee.rateFor({ posterId, helperId, gigId }), fee);
  const { platformFee, amountToPayee, basis } = taskFee.priceTask(centsOf(price), rate);
  return { total: Number(price), fee: platformFee / 100, helper_gets: amountToPayee / 100, repeat: basis === 'own' };
}
async function cardsOf(posterId) {
  const { data, error } = await db.from('PaymentMethod').select('id, card_brand, card_last4, card_exp_month, card_exp_year, is_default, stripe_payment_method_id')
    .eq('user_id', posterId).eq('payment_method_type', 'card').order('is_default', { ascending: false }).order('created_at', { ascending: false }).limit(20);
  if (error) throw unread('cards', error);
  return data || [];
}
const expired = (card) => Boolean(card.card_exp_year && card.card_exp_month) && Date.UTC(card.card_exp_year, card.card_exp_month, 1) <= Date.now();
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * One of the poster's own cards. `held_at_once_until`: a visit that is over by then has its money held at the last yes, a later one
 * the day before it starts. `good_until`: by when a visit has to be over on this card at all, two days before it expires.
 */
const cardView = (card) => ({ id: card.id, name: cardName(card), brand: BRANDS[String(card.card_brand).toLowerCase()] || null, last4: card.card_last4, is_default: Boolean(card.is_default),
  expired: expired(card), held_at_once_until: expired(card) ? null : new Date(Date.now() - cardFrom(card.card_brand, 0)).toISOString(),
  good_until: card.card_exp_year && card.card_exp_month ? new Date(Date.UTC(card.card_exp_year, card.card_exp_month, 1) - 2 * DAY_MS).toISOString() : null });
/** What the page says about the money before anything is filled in. */
async function paid(posterId) {
  const cards = (await cardsOf(posterId)).map(cardView);
  const usable = cards.some((card) => !card.expired);
  // No last day for everybody any more: each card has its own (good_until).
  return { allowed: true, until: null, cards, line: usable ? 'The money is held on your card when both of you have said yes. For a visit further ahead it is held the day before.'
    : 'Add a card first: the money for the visit is held on it.' };
}
const HELPER_WAITS = 'The money isn’t held yet. Please don’t set off or start before it is.';
/** What both read about the money of a booked visit while none is held, yet or any more, or while its hold ends before the visit; null otherwise, and for a free one. */
async function notHeld(gig, helper, otherName) {
  if (gig.status !== 'assigned' || !gig.payment_id) return null;
  const { data: payment, error } = await db.from('Payment').select('payment_status, authorization_expires_at, amount_total').eq('id', gig.payment_id).maybeSingle();
  if (error) throw unread('payment', error);
  // A hold that has ended, or ends before the visit: the words of the task's own page. About money that was never held yet those say nothing.
  const said = payment && holds.holdNote(gig, payment, { worker: helper, other: otherName || 'the other person' });
  if (said) return { state: holds.holdGone(gig, payment) ? 'failed' : 'ends_first', hold_at: null, line: said };
  if (!payment || !holds.NOT_HELD.includes(payment.payment_status)) return null;
  const amount = gigPriceRules.money(Number(gig.price));
  const at = Date.parse(gig.scheduled_start) - DAY_MS;
  // Its day has come and the bank hasn't answered yet, or is asked in the next run: nobody knows that it failed.
  if (payment.payment_status === 'ready_to_authorize' && at <= Date.now()) {
    return { state: 'asking', hold_at: null, line: helper ? HELPER_WAITS : `We’re asking your bank to hold ${amount}.` };
  }
  if (payment.payment_status !== 'ready_to_authorize') {
    return { state: 'failed', hold_at: null, line: helper ? HELPER_WAITS : `${amount} isn’t held. Hold it on the task’s page, or the visit is called off ${Date.parse(gig.scheduled_start) - Date.now() > 2 * 60 * 60 * 1000 ? 'two hours before it starts' : 'soon'}.` };
  }
  const { card_id: cardId, brand, last4 } = gig.direct_invite_details?.permission || {};
  const card = !helper && cardId ? ` on ${cardName({ card_brand: brand, card_last4: last4 })}` : '';
  return { state: 'later', hold_at: new Date(at).toISOString(),
    line: `Nothing is held yet. ${helper ? `${amount} is held on their card` : `We hold ${amount}${card}`} the day before.` };
}

const WANTS_PERSON = 'authentication_required';
// With these the same card can't do it, however often it is asked.
const OTHER_CARD = [WANTS_PERSON, 'CARD_REQUIRED', 'CARD_EXPIRED'];
/** Why nothing was held, for the poster alone, in words to show as they are. `another_card`: the same one can't do it. */
function unpaidView(why, helper) {
  // Only for one that repeats. Which date it is is the helper's own (repeat.dates).
  if (why === 'busy') return { why, line: helper ? 'Your calendar has something on one of the later dates now.' : 'Not every later date can be booked at that time any more. Nothing was held. Try again later, or ask with another time.', another_card: false };
  if (helper) return { why: null, line: null, another_card: null };
  const line = { [WANTS_PERSON]: SAID.CARD_NEEDS_YOU[1], CARD_REQUIRED: 'That card is gone. Choose another card.', CARD_EXPIRED: SAID.CARD_EXPIRED[1], CARD_CHANGED: SAID.CARD_CHANGED[1],
    declined: 'Your bank said no. Try again, or choose another card.' }[why] || 'The money couldn’t be held. Try again, or choose another card.';
  return { why, line, another_card: OTHER_CARD.includes(why) };
}

function stateOf(gig, blocked, now = Date.now()) {
  const details = gig.direct_invite_details || {};
  const status = gig.direct_invite_status;
  const counter = gig.direct_invite_counter && !gig.direct_invite_counter.taken_back ? gig.direct_invite_counter : null;
  if (status === 'accepted') return { state: 'booked' };
  if (status === 'ended' || (blocked && LIVE.includes(status))) return { state: 'ended' };
  // Both had said yes, and nobody paid in time.
  const ranOut = status === 'expired' || (status !== 'holding' && LIVE.includes(status) && !(Date.parse(gig.direct_invite_expires_at) > now));
  if (ranOut && details.unpaid) return { state: 'not_paid', by: 'poster' };
  if (ranOut) return { state: 'no_answer', by: counter ? 'poster' : 'helper' };
  if (status === 'withdrawn') return { state: 'taken_back', by: details.ended_by };
  if (status === 'declined') return { state: details.ended_by === 'poster' ? 'passed' : 'declined', by: details.ended_by };
  if (status === 'holding') return { state: 'holding' };
  if (status === 'unpaid') return { state: 'unpaid' };
  return status === 'countered' ? { state: 'suggested' } : { state: 'asked' };
}
function canDo(gig, state, helper) {
  if (state === 'asked') return helper ? ['yes', 'no', ...(gig.direct_invite_counter ? [] : ['suggest'])] : ['take_back'];
  if (state === 'suggested') return helper ? ['take_back'] : ['yes', 'no'];
  if (state === 'unpaid') return helper ? ['take_back'] : ['pay', 'take_back'];
  return [];
}

/** One request as one of the two reads it. */
async function view(gig, readerId) {
  const helper = same(gig.preferred_helper_id, readerId);
  const otherId = helper ? gig.user_id : gig.preferred_helper_id;
  const blocked = otherId ? await isBlocked(readerId, otherId) : false;
  const { state, by = null } = stateOf(gig, blocked);
  const details = gig.direct_invite_details || {};
  const change = gig.direct_invite_counter && !gig.direct_invite_counter.taken_back ? gig.direct_invite_counter : null;
  const live = ['asked', 'suggested', 'unpaid'].includes(state);
  // The sums of what is on the table now.
  const price = state === 'suggested' ? change.price : gig.price;
  const [other, source, hours, money, cards] = await Promise.all([
    personOf(otherId, readerId, helper ? gig : null), sourceOf(gig.direct_invite_source_id),
    helper && state === 'asked' ? rpc('gig_request_hours', { p_helper_id: readerId, p_gig_id: gig.id, p_start: gig.scheduled_start, p_minutes: minutesOf(gig) }) : null,
    live || state === 'holding' ? sums({ posterId: gig.user_id, helperId: gig.preferred_helper_id, gigId: gig.id, price, fee: details.fee || null }) : null,
    !helper && Number(price) > 0 && (live || state === 'holding') ? cardsOf(readerId) : [],
  ]);
  const card = cards.find((one) => one.id === gig.hold_payment_method_id);
  const { repeat, plan, schedule_id: scheduleId } = gig.series_id ? await plans().forRequest(gig, readerId, ['asked', 'suggested', 'unpaid'].includes(state)) : { repeat: null, plan: null, schedule_id: null };
  const asked = details.asked || { start: gig.scheduled_start, minutes: minutesOf(gig), price: Number(gig.price) };
  // Across a block the other's own words stay away, as on a task.
  const words = (text, mine) => (text && (mine || !blocked) ? text : null);
  return {
    id: gig.id, version: gig.direct_invite_version, role: helper ? 'helper' : 'poster', state, ended_by: by, can: canDo(gig, state, helper),
    title: gig.title, description: gig.description, category: gig.category, includes: includes(gig), ...carried(gig),
    asked: { start: asked.start, minutes: asked.minutes, price: Number(asked.price) }, time_zone: places.gigZone(gig),
    answer_by: live ? gig.direct_invite_expires_at : null, ended_at: live || state === 'booked' ? null : gig.direct_invite_expires_at,
    change: change ? { start: change.start, minutes: change.minutes, price: Number(change.price), note: words(change.note, helper),
      ...(repeat ? { for: change.for === 'all' ? 'all' : 'first', plan } : {}) } : null,
    // For one that repeats: what both agree to, and the schedule once it has started.
    repeat, schedule_id: scheduleId,
    change_used: Boolean(gig.direct_invite_counter),
    note: words(details.note, !helper),
    answer: state === 'declined' ? { reason: details.reason || null, note: words(details.answer_note, helper) } : null,
    // Booked: the ordinary task, for as long as they are part of it.
    agreed: state === 'booked' ? { start: gig.scheduled_start, minutes: minutesOf(gig), price: Number(gig.price) } : null,
    task_id: state === 'booked' && (!helper || same(gig.accepted_by, readerId)) ? gig.id : null,
    sums: money, not_held: state === 'booked' ? await notHeld(gig, helper, other?.name) : null,
    // The poster's alone: which card it is held on, and what was wrong with it.
    card: card ? cardView(card) : null, unpaid: state === 'unpaid' ? unpaidView(details.unpaid || 'declined', helper) : null,
    other, source, same_place: true, your_time: hours,
    cancellation_policy: gig.cancellation_policy || 'standard', can_ask_again: !helper && ['declined', 'passed', 'no_answer', 'not_paid', 'taken_back'].includes(state), created_at: gig.created_at,
  };
}

/** The request of one of the two, as it stands in the database; 404 for everybody else. */
async function load(id, readerId) {
  if (!isUuid(id)) throw fail('NOT_FOUND');
  const { data, error } = await db.from('Gig').select('*').eq('id', id).gt('direct_invite_version', 0).maybeSingle();
  if (error) throw unread('request', error);
  if (!data || !(same(data.user_id, readerId) || same(data.preferred_helper_id, readerId))) throw fail('NOT_FOUND');
  return data;
}
const read = async (user, id) => view(await load(id, user.id), user.id);

/** What waits for an answer, and what ended in the last month. A booked visit is among the person's ordinary tasks. */
async function list(user) {
  const since = new Date(Date.now() - LISTED_MS).toISOString();
  const of = (column) => db.from('Gig').select('*').eq(column, user.id).gt('direct_invite_version', 0).neq('direct_invite_status', 'accepted')
    .gte('updated_at', since).order('created_at', { ascending: false }).limit(30);
  const [sent, received] = await Promise.all([of('user_id'), of('preferred_helper_id')]);
  if (sent.error || received.error) throw unread('requests', sent.error || received.error);
  const [asPoster, asHelper] = await Promise.all([sent.data, received.data].map((rows) => Promise.all(rows.map((gig) => view(gig, user.id)))));
  return { sent: asPoster, received: asHelper };
}

// ─── Asking ────────────────────────────────────────────────────────────────

async function ownFinished(user, sourceId) {
  if (!isUuid(sourceId) || !(await isOn(user))) throw fail('NOT_FOUND');
  // The person themselves. A business's finished task has no one person to answer for it, so it isn't asked from here.
  const { data, error } = await db.from('Gig').select('*').eq('id', sourceId).eq('user_id', user.id).eq('status', 'completed').not('accepted_by', 'is', null).maybeSingle();
  if (error) throw unread('source', error);
  if (!data) throw fail('NOT_FOUND');
  return data;
}
/** Whether the helper can do this work, and the poster still has the place. Nothing here says which of it failed. */
async function stands(source, work) {
  const [licence, home] = await Promise.all([
    eligibility.licenceRefusal(source.accepted_by, work),
    source.origin_home_id ? checkHomePermission(source.origin_home_id, source.user_id, 'home.view') : { hasAccess: true },
  ]);
  if (licence?.status === 503) throw new DealError(503, licence.body.code, licence.body.error);
  return !licence && home.hasAccess === true;
}
const allowed = (source) => rpc('gig_request_allowed', { p_source_id: source.id, p_poster_id: source.user_id, p_helper_id: source.accepted_by });
const recent = (source) => Date.parse(source.owner_confirmed_at) > Date.now() - RECENT_MS;

/** The page before asking: who, what it starts from, and what can't be asked. */
async function page(user, sourceId, price = null) {
  const source = await ownFinished(user, sourceId);
  const { data: open, error } = await db.from('Gig').select('id').eq('direct_invite_source_id', source.id).in('direct_invite_status', LIVE)
    .gt('direct_invite_expires_at', new Date().toISOString()).limit(1).maybeSingle();
  if (error) throw unread('open request', error);
  const ok = recent(source) && (await allowed(source)) === true && await stands(source, source);
  const [helper, money, cards] = await Promise.all([personOf(source.accepted_by, user.id),
    sums({ posterId: user.id, helperId: source.accepted_by, price: price ?? source.price }), paid(user.id)]);
  return {
    can_ask: ok && !open, request_id: open?.id || null, refusal: ok ? null : { code: 'UNAVAILABLE', line: SAID.UNAVAILABLE[1] },
    helper, source: sourceCard(source),
    start_from: { title: source.title, description: source.description, category: source.category, includes: includes(source), ...takenAlong(source), minutes: minutesOf(source), price: Number(source.price) },
    left_out: leftOut(source), same_place: true, time_zone: places.gigZone(source), cancellation_policy: source.cancellation_policy || 'standard',
    sums: money, paid: cards, rules: RULES, repeat: await plans().offer(user, source),
  };
}

/** What a form that repeats comes to. It changes nothing. */
async function plan(user, sourceId, form) {
  const source = await ownFinished(user, sourceId);
  if (!(await plans().isOn(user))) throw fail('NOT_FOUND');
  return { plan: (await plans().preview({ source, zone: places.gigZone(source), form })).plan };
}

async function ask(user, sourceId, body, again = false) {
  const source = await ownFinished(user, sourceId);
  // Sent before, and the answer got lost: what the two can do meanwhile changes nothing of it.
  const { data: sent, error } = await db.from('Gig').select('id').eq('id', body.request_id).eq('user_id', user.id).eq('direct_invite_source_id', source.id).maybeSingle();
  if (error) throw unread('request', error);
  const work = { ...source, title: body.title || source.title, description: body.description || source.description };
  if (!sent) {
    const grown = await eligibility.adultRefusal(user.id, 'ask for help');
    if (grown) throw new DealError(grown.status, grown.body.code, grown.body.error);
    if (!(await stands(source, work))) throw fail('UNAVAILABLE');
    if (body.repeat && !(await plans().isOn(user))) throw plans().fail('CANT_REPEAT');
  }
  const start = body.repeat ? plans().toMinute(body.start) : body.start;
  const row = body.repeat ? await plans().agreed({ source, zone: places.gigZone(source), form: { ...body.repeat, start, minutes: body.minutes, price: body.price }, shown: body.repeat }) : null;
  const requirements = body.requirements !== undefined && await scopeOn(user) ? jobScope.cleanRequirements(body.requirements, source.category) : source.requirements;
  // The rate that the helper is shown is theirs to keep (GigBid.fee_terms), once there is a price.
  const rate = body.price > 0 && !sent ? await taskFee.rateFor({ posterId: user.id, helperId: source.accepted_by }) : null;
  const done = await rpc(row ? 'send_gig_schedule_request' : 'send_gig_request', { p_id: body.request_id, p_source_id: source.id, p_poster_id: user.id, ...(row ? { p_plan: row } : {}), p_terms: {
    title: work.title, description: work.description, requirements: requirements ?? null, start, minutes: body.minutes, price: body.price, note: body.note || null,
    card_id: body.card_id || null, fee: rate?.version ? rate : null } });
  if (done.error === 'JUST_ENDED' && !again) { await sweep(); return ask(user, sourceId, body, true); }
  if (done.error) throw fail(SAID[done.error] ? done.error : 'CHANGED', done.request ? { request_id: done.request.id } : undefined);
  // Sent before as one that repeats: another thing than this form asks for.
  if (!row && done.request.series_id) throw fail('ALREADY_ASKED', { request_id: done.request.id });
  if (done.first) await say(done.request);
  return { first: done.first, request: await view(done.request, user.id) };
}

// ─── The hold ──────────────────────────────────────────────────────────────

// gigPaymentAcceptance asks for a new payment for ten minutes at most, under one key. Two more, and no request of it can be on its way.
const QUIET_MS = 12 * 60 * 1000;
/** Stripe turned the request itself down, as with a card that is gone there: nothing was made by it. Never while isNoAnswer says that the outcome isn't known. */
const turnedDown = (err) => err.type === 'StripeInvalidRequestError' && !isNoAnswer(err);
/** A conflict of our own, which has no type of Stripe's: the time for asking is over, or the booking was refused. */
const ourConflict = (err) => err.statusCode === 409 && !/^Stripe/.test(err.type || '');
/**
 * Lets go of whatever the bank has for this request, before it waits for the poster again. Throws while that isn't sure. `refused`:
 * Stripe turned the request itself down (turnedDown), which makes no payment. Without one there is nothing to cancel,
 * and the checkout is closed as it is; close_task_checkout won't while a payment of it stands.
 */
async function letGo(gig, bid, refused) {
  const { data: open, error } = await db.from('GigPaymentAcceptance').select('*').eq('gig_id', gig.id).in('state', ['initializing', 'pending', 'canceling']).limit(1).maybeSingle();
  if (error) throw unread('checkout', error);
  if (!open) return;
  const quiet = refused || Date.now() - Date.parse(open.created_at) > QUIET_MS;
  if (!open.payment_id && quiet) {
    const { data: saved, error: lost } = await db.from('Payment').select('id').eq('gig_id', gig.id).contains('metadata', { acceptance_attempt_id: open.id }).limit(1).maybeSingle();
    if (lost) throw unread('payment', lost);
    if (!saved && !(await stripeService.recoverGigPayment(open)) && await rpc('close_task_checkout', { p_acceptance_id: open.id }) === true) return;
  }
  await acceptance.abort(gig, bid || { id: open.bid_id }, gig.user_id);
}
/** Whether this open checkout is a private visit's in its last two minutes, when letGo may have read Stripe's list already (gigPaymentAcceptance.turnedUp). */
async function closesSoon(checkout) {
  if (Date.now() - Date.parse(checkout.created_at) < QUIET_MS - 2 * 60 * 1000) return false;
  const { data: gig, error } = await db.from('Gig').select('direct_invite_source_id').eq('id', checkout.gig_id).maybeSingle();
  if (error) throw unread('request', error);
  return Boolean(gig?.direct_invite_source_id);
}
/** That this yes came to nothing, and why, as the first server that knew it wrote it down (refuse_gig_request_hold); null while nobody has. */
const refusalOf = (gig) => (gig.direct_invite_details?.refused?.version === gig.direct_invite_version ? gig.direct_invite_details.refused : null);
/** Why these two can't be booked any more, whatever the bank says: its time has come, one blocked the other, an account or the home changed, or a later date of a
 * schedule was taken (`busy`). Null: they can. */
async function overFor(gig) {
  if (!(Date.parse(gig.scheduled_start) > Date.now())) return 'passed';
  const people = { p_poster_id: gig.user_id, p_helper_id: gig.preferred_helper_id };
  const fine = gig.preferred_helper_id && await rpc('gig_request_allowed', { p_source_id: gig.direct_invite_source_id, ...people }) === true
    && await rpc('gig_visit_home_stands', { p_poster_id: gig.user_id, p_home_id: gig.origin_home_id }) === true;
  if (!fine) return 'ended';
  return gig.series_id && await plans().taken(gig) ? 'busy' : null;
}
/**
 * Asks the bank, and books when it holds the money. Each step is one that a payment by hand has too, and can be taken again: a
 * server that stopped anywhere in here is followed by `sweep`. Answers the row as it is then; still `holding` when the bank's
 * answer isn't known, and then nobody hears of anything.
 */
async function hold(gig) {
  const { data: bid, error } = await db.from('GigBid').select('*').eq('gig_id', gig.id)
    .in('status', ['pending', 'pending_payment']).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw unread('offer', error);
  let why = 'declined';
  let refused = false;
  let over = null;
  let said = refusalOf(gig);
  if (bid && !said) {
    try {
      over = await overFor(gig);
      const card = !over && (await cardsOf(gig.user_id)).find((one) => one.id === gig.hold_payment_method_id);
      // Nothing is asked of the bank but what the poster allowed: this card, this sum, for the request as it stands.
      const may = card && await rpc('gig_request_permitted', { p_permission: gig.direct_invite_details?.permission || null, p_poster_id: gig.user_id,
        p_card_id: card.id, p_price: gig.price, p_version: gig.direct_invite_version });
      if (over) why = over;
      else if (!card) why = 'CARD_REQUIRED';
      else if (!may || expired(card)) why = may ? 'CARD_EXPIRED' : 'CARD_CHANGED';
      else {
        const bank = await acceptance.begin(gig, bid, gig.user_id, { card: card.stripe_payment_method_id });
        // The bank may have taken its time.
        if (bank.authorizationReady) over = await overFor(gig);
        if (bank.authorizationReady && !over) {
          const { data: paying, error: lost } = await db.from('GigBid').select('*').eq('id', bid.id).maybeSingle();
          if (lost || !paying) throw unread('offer', lost || new Error('gone'));
          await acceptance.finalize(gig, paying, gig.user_id);
          return load(gig.id, gig.user_id);
        }
        if (bank.providerStatus === 'requires_action') why = WANTS_PERSON;
      }
    } catch (err) {
      const bank = err.type === 'StripeCardError' || err.code === WANTS_PERSON;
      if (err.code === WANTS_PERSON) why = WANTS_PERSON;
      logger.warn('book_again.not_held', { requestId: gig.id, code: err.code, bank });
      // Booked after all, or changed by another server: what stands there says it.
      const now = await load(gig.id, gig.user_id);
      if (now.direct_invite_status !== 'holding') return now;
      said = refusalOf(now);
      // The card went with a customer that Stripe has deleted. Stripe turned it down and made nothing: a no like any other, in an error of ours.
      const gone = err.code === 'SAVED_CARD_GONE';
      refused = gone || turnedDown(err);
      if (!bank) why = gone ? 'CARD_REQUIRED' : refused ? 'declined' : 'unknown';
      // No answer yet: it may be held. It stays as it is, and the clock asks Stripe again under the same key. A conflict of ours is an answer: the time for
      // asking is over, or the booking was refused. So is a block that came meanwhile: what is held is let go of now.
      if (!said && !bank && !refused && !ourConflict(err)) {
        over = await overFor(now).catch(() => null);
        if (!over && Date.now() - Date.parse(now.updated_at) < QUIET_MS) return now;
      }
    }
  }
  // A no is written down before anything is let go of: whoever comes from here on, also after a server that stopped in between, lets go and asks nobody again. An
  // outcome that isn't known is no such no; its checkout is closed first, and begin_paid_gig_acceptance opens no second one for the same yes.
  if (!said && (over || why !== 'unknown')) {
    const written = await rpc('refuse_gig_request_hold', { p_id: gig.id, p_version: gig.direct_invite_version, p_why: over || why, p_nothing_made: refused });
    if (written.error) return load(gig.id, gig.user_id);
    said = written.refused;
  }
  // Also when the offer is gone, as with the account of whoever made it.
  try {
    await letGo(gig, bid, said?.nothing_made ?? refused);
  } catch (err) {
    logger.warn('book_again.checkout_open', { requestId: gig.id, code: err.code, error: err.message });
    return load(gig.id, gig.user_id);
  }
  await rpc('gig_request_not_held', { p_id: gig.id, p_why: said?.why || why });
  return load(gig.id, gig.user_id);
}
/** After the last yes: the hold, and what the two hear of it. */
async function pay(gig) {
  const now = gig.direct_invite_status === 'holding' ? await hold(gig) : gig;
  await say(now);
  if (now.direct_invite_status === 'accepted') require('../liveCards').followTask(now.id, 'status-change');
  return now;
}

/** What Pantopus keeps of a visit that this answer may book with nothing held: decided now, never more than its helper was shown. */
async function feeFor(gig, { answer: what }, helper) {
  const price = what === 'yes' && !helper ? gig.direct_invite_counter?.price : gig.price;
  if (!['yes', 'pay'].includes(what) || !(Number(price) > 0) || !gig.preferred_helper_id) return null;
  const rate = await taskFee.rateFor({ posterId: gig.user_id, helperId: gig.preferred_helper_id, gigId: gig.id, strict: true });
  const { platformFee, basis, version } = taskFee.priceTask(centsOf(price), taskFee.withKept(rate, gig.direct_invite_details?.fee || null));
  return { amount: centsOf(price), platform: platformFee, basis, version };
}

/**
 * A later visit that the two moved to within a day: its money is asked for now. The hourly job would come too late for one that
 * starts soon, and the helper can't begin before it is held. Whatever the bank says, the move stands.
 */
async function holdMoved(gig) {
  if (!gig.direct_invite_details?.later || gig.status !== 'assigned' || gig.payment_status !== 'ready_to_authorize' || !(Date.parse(gig.scheduled_start) - Date.now() <= DAY_MS)) return;
  const authorization = require('../legacyGigAuthorization');
  const hold = await authorization.recover({ gigId: gig.id, scheduler: true, mode: 'resume', expectedPaymentId: gig.payment_id });
  // Declined, with nobody at the page: both hear it at once, as from the hourly job. A card the bank doesn't know any more is told by recover().
  if (hold.recoveryState === 'action_required' && hold.paymentStatus === 'authorization_failed') {
    await authorization.tellDeclined({ payment: { id: gig.payment_id, payer_id: gig.user_id, payee_id: gig.accepted_by }, gig, attemptId: hold.authorizationAttemptId });
  }
}

/** @param {'yes'|'no'|'suggest'|'take_back'|'pay'} body.answer */
async function answer(user, id, body) {
  const before = await load(id, user.id);
  const helper = same(before.preferred_helper_id, user.id);
  if (body.answer === 'yes' && helper && LIVE.includes(before.direct_invite_status)) {
    // The words or their licence may have changed since. What is already theirs to answer is asked in the database.
    const grown = await eligibility.adultRefusal(user.id, 'say yes to a visit');
    if (grown) throw new DealError(grown.status, grown.body.code, grown.body.error);
    const licence = await eligibility.licenceRefusal(user.id, before);
    if (licence) throw new DealError(licence.status, licence.body.code, licence.body.error);
  }
  // The bank wants the person there, and nobody is: the same card would only be refused again.
  if (body.answer === 'pay' && !helper && before.direct_invite_status === 'unpaid' && before.direct_invite_details?.unpaid === WANTS_PERSON
    && (!body.card_id || same(body.card_id, before.hold_payment_method_id))) throw fail('CARD_NEEDS_YOU', { request: await view(before, user.id) });
  const fee = await feeFor(before, body, helper);
  // The first price of a request that was free: from here on its helper keeps the rate they are shown, as when one is asked with a price.
  const rate = body.answer === 'suggest' && helper && Number(body.price) > 0 && !before.direct_invite_details?.fee ? await taskFee.rateFor({ posterId: before.user_id, helperId: user.id }) : null;
  const repeats = Boolean(before.series_id);
  const start = repeats && body.start ? plans().toMinute(body.start) : body.start;
  const which = repeats && body.answer === 'suggest' ? body.for || 'first' : null;
  // (Only while it is theirs to suggest: anything else is answered by the database.)
  if (which && helper && before.direct_invite_status === 'pending' && before.direct_invite_version === body.version) {
    const taken = await plans().suggestion(before, { start, minutes: body.minutes, price: body.price, for: which });
    if (taken.length) throw fail('BUSY', { dates: taken, request: await view(before, user.id) });
  }
  const done = await rpc(repeats ? 'answer_gig_schedule_request' : 'answer_gig_request', { p_id: id, p_actor_id: user.id, p_version: body.version, p_answer: body.answer, ...(repeats ? { p_plan_version: body.plan_version ?? null } : {}), p_details: {
    start: start ?? null, ...(which ? { for: which } : {}), minutes: body.minutes ?? null, price: body.price ?? null, note: body.note || null, card_id: body.card_id || null, fee, rate: rate?.version ? rate : null,
    // "I'd rather not say" is no reason at all, for the poster and in the row.
    reason: ['busy', 'break'].includes(body.reason) ? body.reason : null } });
  if (done.error) {
    // Whoever answered reads it here.
    if (done.ended) await say(done.request, [[helper ? 'poster' : 'helper', 'ended']]);
    // Which later dates are taken: the helper's own to know.
    throw fail(SAID[done.error] ? done.error : 'CHANGED', done.request ? { request: await view(done.request, user.id), ...(helper && done.dates ? { dates: done.dates } : {}) } : undefined);
  }
  if ('hold' in done) return { first: done.first, request: await view(await pay(done.request), user.id) };
  if (done.first) await say(done.request);
  if (done.first && done.request.direct_invite_status === 'accepted') require('../liveCards').followTask(id, 'status-change');
  return { first: done.first, request: await view(done.request, user.id) };
}

// ─── One notice for each step ──────────────────────────────────────────────

/** "Sat, Jan 16, 9 AM", by the clock where the visit is. */
function at(value, timeZone) {
  return new Date(value).toLocaleString('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(':00', '').replace(/\u202f/g, ' ');
}
/** What the other one reads. Neither what somebody wrote, nor a place, nor why it ended stands in a notice. */
function noticeFor(gig, event, name, visits = 0) {
  const zone = places.gigZone(gig);
  const title = `“${gig.title}”`;
  const when = at(gig.scheduled_start, zone);
  const until = gig.direct_invite_expires_at && at(gig.direct_invite_expires_at, zone);
  const held = gigPriceRules.money(Number(gig.price));
  const money = !gig.direct_invite_details?.later ? `${held} is held on your card, and you haven’t been charged.`
    : event === 'booked_helper' ? `Nothing is held yet: ${held} is held on their card the day before.` : `Nothing is held yet. We hold ${held} on your card the day before.`;
  const change = gig.direct_invite_counter && at(gig.direct_invite_counter.start, zone);
  if (gig.direct_invite_details?.unpaid === 'busy' && ['unpaid', 'unpaid_helper'].includes(event)) {
    return [`Nobody is booked: ${title}`, event === 'unpaid' ? 'Not every later date can be booked at that time any more. Nothing was held. Open it to see what you can do.' : 'Your calendar has something on one of the later dates now. Free that time, or take it back.'];
  }
  return {
    asked: [`${name} asks you again`, `${title} ${visits ? `for ${visits} visits, the first ` : ''}on ${when}. Only you were asked. Answer by ${until}.`],
    suggested: [`${name} suggests a change: ${title}`, `They can do ${change}${visits && gig.direct_invite_counter?.for === 'all' ? ', and each later visit at that time' : visits ? ' for the first visit' : ''}. Nothing is booked until you say yes. Answer by ${until}.`],
    booked: [`${name} said yes: ${title}`, `You two agreed on ${when}.${Number(gig.price) > 0 ? ` ${money}` : ''}`],
    booked_helper: [`${name} said yes: ${title}`, `You two agreed on ${when}.${Number(gig.price) > 0 ? ` ${money}` : ''}`],
    declined: [`${name} can’t make it: ${title}`, `Nobody is booked for ${when}. You can ask for another date, or look for somebody else.`],
    passed: [`${name} said no to your change: ${title}`, 'This request has ended, and nothing was booked.'],
    taken_back: gig.direct_invite_status === 'pending'
      ? [`${name} took back the change: ${title}`, `They can still say yes to ${when}, until ${until}.`]
      : [`${name} took this request back: ${title}`, 'Nothing was booked.'],
    no_answer_helper: [`${name} didn’t answer in time: ${title}`, `Nobody is booked for ${when}. You can ask for another date, or look for somebody else.`],
    no_answer_poster: [`${name} didn’t answer in time: ${title}`, 'This request has ended, and nothing was booked.'],
    held: [`You booked ${name}: ${title}`, `${when}. ${money}`],
    unpaid: [`${held} couldn’t be held: ${title}`, `You both said yes, but nobody is booked yet. Choose ${OTHER_CARD.includes(gig.direct_invite_details?.unpaid) ? 'another' : 'a'} card by ${until}.`],
    unpaid_helper: [`Not booked yet: ${title}`, `The money for ${when} isn’t held. Don’t set off. We’ll tell you when it is.`],
    not_paid: [`Nobody is booked: ${title}`, `${held} wasn’t held in time for ${when}. You can ask again, with a card that works.`],
    not_paid_helper: [`Not booked: ${title}`, `The money wasn’t held in time. ${when} is free again.`],
    ended: [`A request has ended: ${title}`, 'Nothing was booked.'],
  }[event];
}
/** Both agreed to a schedule, and its first visit is booked. Answers whether they were told. */
async function started(gig, side) {
  const series = await plans().seriesOf(gig);
  const dates = await plans().datesOf(series);
  const money = !(Number(gig.price) > 0) ? '' : !gig.direct_invite_details?.later ? ` ${gigPriceRules.money(Number(gig.price))} is held for it. The money for each later visit is held the day before.` : ' Nothing is held yet: each visit’s money is held the day before.';
  return schedules().tell(series, side, 'started', { date: gig.scheduled_start, left: dates.length, last: dates[dates.length - 1].starts_at, money });
}
async function tell(gig, side, event) {
  try {
    if (event === 'started') return await started(gig, side);
    const [userId, otherId] = side === 'helper' ? [gig.preferred_helper_id, gig.user_id] : [gig.user_id, gig.preferred_helper_id];
    if (!userId || (otherId && await isBlocked(userId, otherId))) return true;
    const name = otherId ? await loadTaskPersonName(otherId, side === 'helper' ? 'The poster' : 'Your helper', userId) : 'Your helper';
    const visits = gig.series_id && ['asked', 'suggested'].includes(event) ? (await plans().datesOf(await plans().seriesOf(gig))).length : 0;
    const [title, body] = noticeFor(gig, event, name, visits);
    await require('../notificationService').createNotification({ userId, type: 'gig_request', icon: '🗓️', title, body,
      link: ['booked', 'booked_helper', 'held'].includes(event) ? `/gigs/${gig.id}` : `/gigs/requests/${gig.id}`, metadata: { gig_request_id: gig.id, event },
      idempotencyKey: `gig-request:${gig.id}:${gig.direct_invite_version}:${userId}`, orThrow: true });
    return true;
  } catch (err) {
    logger.warn('Somebody was not told about a private request', { requestId: gig.id, event, error: err.message });
    return false;
  }
}

/**
 * What the two are to hear of a request as it stands: [side, event] for each of them. It is read from the request alone, so a later round can say what a server that
 * stopped didn't. `last` is the last answer and the version it was given to: if something else came after it, such as the clock, the version has moved on.
 */
function newsOf(gig) {
  const { last, later, unpaid } = gig.direct_invite_details || {};
  const both = (poster, helper = poster) => [['poster', poster], ['helper', helper]];
  const paid = Number(gig.price) > 0;
  const answered = last?.version === gig.direct_invite_version - 1 ? last : null;
  const fromHelper = answered?.by === 'helper';
  // Whose answer it waited for when it ended: the poster's, if a change was suggested that nobody took back.
  const waitedForPoster = Boolean(gig.direct_invite_counter && !gig.direct_invite_counter.taken_back);
  switch (gig.direct_invite_status) {
    case 'pending': return answered ? [['poster', 'taken_back']] : gig.direct_invite_version === 1 ? [['helper', 'asked']] : [];
    case 'countered': return [['poster', 'suggested']];
    case 'declined': return [fromHelper ? ['poster', 'declined'] : ['helper', 'passed']];
    case 'withdrawn': return [[fromHelper ? 'poster' : 'helper', 'taken_back']];
    case 'unpaid': return both('unpaid', 'unpaid_helper');
    case 'expired': return unpaid ? both('not_paid', 'not_paid_helper') : [waitedForPoster ? ['helper', 'no_answer_poster'] : ['poster', 'no_answer_helper']];
    // These two can't have a visit any more. Whoever's turn it was read that at once. Without a helper, their account is gone.
    case 'ended': return unpaid ? both('ended') : [[gig.preferred_helper_id && waitedForPoster ? 'helper' : 'poster', 'ended']];
    case 'accepted': break;
    default: return [];
  }
  if (gig.status !== 'assigned') return [];
  // Whoever said the last yes reads it on their screen. With the money held at once, the helper hears it with the booking itself (materialize_paid_gig_acceptance).
  const other = last?.by === 'helper' ? 'poster' : 'helper';
  if (gig.series_id) return paid && !later ? both('started') : [[other, 'started']];
  if (other === 'poster') return [['poster', 'booked']];
  return paid && !later ? [['poster', 'held']] : [['helper', 'booked_helper']];
}
/** Tells them, and then notes on the request that they were told: a server that stops in between is followed by `sayAgain`, and the key of a notice keeps it to one. */
async function say(gig, news = newsOf(gig)) {
  const heard = await Promise.all(news.map(([side, event]) => tell(gig, side, event)));
  if (!news.length || !heard.every(Boolean)) return;
  // Only if nothing has happened to it since it was read. Otherwise the next round looks again.
  const { error } = await db.from('Gig').update({ direct_invite_details: { ...gig.direct_invite_details, told: gig.direct_invite_version } })
    .eq('id', gig.id).eq('direct_invite_version', gig.direct_invite_version).eq('updated_at', gig.updated_at);
  if (error) logger.warn('book_again.told_not_noted', { requestId: gig.id, error: error.message });
}
/** Whoever was to hear of a step and wasn't told, as the server stopped right after it. Only what still stands is said. */
async function sayAgain() {
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  const [from, to] = [ago(DAY_MS), ago(STALE_MS)];
  const untold = (gig) => gig.direct_invite_details?.told !== gig.direct_invite_version && newsOf(gig).length > 0;
  let told = 0;
  for (let page = 0; page < 20 && told < 50; page += 1) {
    const { data, error } = await db.from('Gig')
      .select('id, user_id, preferred_helper_id, status, price, direct_invite_status, direct_invite_version, direct_invite_details, direct_invite_counter, series_id').gt('direct_invite_version', 0)
      .in('direct_invite_status', ['pending', 'countered', 'unpaid', 'accepted', 'declined', 'withdrawn', 'ended', 'expired']).gt('updated_at', from).lt('updated_at', to)
      .order('updated_at', { ascending: false }).order('id').range(page * 500, page * 500 + 499);
    if (error) throw unread('notices', error);
    for (const seen of data.filter(untold).slice(0, 50 - told)) {
      // Read once more right before: somebody may have answered since.
      const now = await load(seen.id, seen.user_id).catch(() => null);
      if (now && now.direct_invite_version === seen.direct_invite_version && untold(now)) { await say(now); told += 1; }
    }
    if (data.length < 500) break;
  }
  return told;
}

/** What the clock does: a request that nobody answered in time is over, and whoever waited for the answer reads it. */
async function sweep() {
  const rows = await rpc('end_gig_requests', { p_limit: 100 });
  for (const { request } of rows || []) await say(request);
  // A hold that was begun and not finished: the bank's answer decides, as it does for a page that was closed.
  const { data: stuck, error } = await db.from('Gig').select('*').eq('direct_invite_status', 'holding').lt('updated_at', new Date(Date.now() - STALE_MS).toISOString()).limit(20);
  if (error) throw unread('holds', error);
  for (const gig of stuck || []) {
    // One bank question after the other.
    await pay(gig).catch((err) => logger.warn('book_again.hold_left', { requestId: gig.id, error: err.message }));
  }
  const told = await sayAgain();
  return { ended: rows?.length || 0, held: stuck?.length || 0, ...(told ? { told } : {}) };
}

// ─── Every other door ──────────────────────────────────────────────────────

let everUsed = false;
let firstLook = null;
/** Whether there can be a private visit at all: until the switch was on once, nothing more is read for a task. */
async function inUse() {
  if (everUsed) return true;
  const flag = await flags.getFlag(FLAG);
  if (flag && (flag.enabled_globally || flag.enabled_for_internal_team || flag.beta_user_ids?.length)) { everUsed = true; return true; }
  firstLook = firstLook || db.from('Gig').select('id').not('direct_invite_status', 'is', null).limit(1).then(({ data, error }) => {
    if (error) { firstLook = null; return true; }
    everUsed = data.length > 0;
    return everUsed;
  });
  return firstLook;
}

/**
 * Before every route of a task by its id (/api/gigs/<id>…). A request that waits, or came to nothing, is found at none of them,
 * by nobody: it has its own. An agreed private visit is found there by its two people alone, also by a helper who left it: what
 * they may still do is for the route to say. One read by the primary key.
 */
async function guard(req, res, next) {
  const { gigId } = req.params;
  const missing = () => res.status(404).json({ error: 'Gig not found' });
  try {
    if (!isUuid(gigId) || !(await inUse())) return next();
    const { data: gig, error } = await db.from('Gig').select('user_id, accepted_by, preferred_helper_id, status, direct_invite_status, series_occurrence_index').eq('id', gigId).maybeSingle();
    if (error) return res.status(503).json({ error: 'This task could not be loaded. Please try again.' });
    if (!gig || (gig.direct_invite_status == null && gig.series_occurrence_index == null)) return next();
    if (['draft', 'open'].includes(gig.status)) return missing();
    return require('../../middleware/optionalAuth')(req, res, async (err) => {
      if (err) return next(err);
      // Who asks isn't known for a moment: the route's own check answers that as it always does.
      if (!req.user) return req.authRejected || req.authUnavailable ? next() : missing();
      try {
        const side = await require('../gigSides').sideOf(gig, req.user.id);
        return side.isPoster || side.isWorker || same(gig.preferred_helper_id, req.user.id) ? next() : missing();
      } catch (failed) { return next(failed); }
    });
  } catch (err) { return next(err); }
}

module.exports = { FLAG, RULES, isOn, page, plan, ask, read, list, answer, holdMoved, closesSoon, sweep, guard,
  // For a standing schedule of the same two (schedulePlan.js, schedules.js), which says these things in the same words.
  shared: { rpc, unread, same, sums, personOf, cardsOf, cardView, notHeld } };
