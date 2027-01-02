'use strict';

/**
 * Another time for one visit, proposed by Pantopus inside a business and done only after a team member's yes.
 *
 * The proposal is the permission, so it is kept on the server: one AgentRequest with one AgentStep (`proposal`, `visit_time`).
 * It holds ids and times only, never a customer's name or address; those are read again from the booking for whoever may see
 * them at that moment. The approval names a proposal and nothing else. Everything is checked again when it arrives: the same
 * person, the same place on the same team with the right to run its bookings, the business on their screen, and the visit as
 * it was. The move itself is bookingService.rescheduleBooking, as when somebody moves a booking by hand.
 * While the business has paused Pantopus's help (businessPause.js) none is made, and a yes to one made before does nothing.
 *
 * `result.state` says what became of it. Without one it waits for an answer.
 *   moving      approved, and the move started. Only one approval gets here; it is never started again.
 *   moved       the visit is at the new time
 *   not_moved   nothing was changed (`code`, `message`)
 *   set_aside   a later proposal for the same visit took its place
 *   dismissed   "Not now"
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getActiveMembership } = require('../../utils/businessPermissions');
const { actingForBusiness, audit } = require('../businessActing');
const availabilityService = require('../scheduling/availabilityService');
const bookingService = require('../scheduling/bookingService');
const { describeBookings } = require('../scheduling/bookingPlace');
const { formatWhen } = require('../scheduling/bookingNotifyService');
const { BOOKINGS_PERMISSION, customerZone, schedulingOn } = require('../scheduling/schedulingShared');
const { isUuid } = require('./assistantKit');
const { businessPaused, pausedWords } = require('./businessPause');

const SWITCH = 'business_ask_actions';
// The step's name and its request's kind (jobs/assistantAgentPurge.js keeps them 90 days).
const KIND = 'visit_time';
const MINUTE = 60 * 1000;
const GOOD_FOR_MS = 30 * MINUTE;
const LOOK_AHEAD_MS = 14 * 24 * 60 * MINUTE;
const OFFERED = 3;
// A move that gave no answer: before the first it may still be at work; after the second, a visit still at its old time stays there.
const MAY_BE_MOVING_MS = 20 * 1000;
const OVER_MS = 2 * MINUTE;
const STEP_FIELDS = 'id, user_id, seq, status, payload, result, expires_at, created_at';

class ProposalError extends Error {
  constructor(statusCode, code, message, more = {}) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.more = more;
  }
}

const NOT_FOUND = () => new ProposalError(404, 'PROPOSAL_NOT_FOUND', 'We couldn’t find that suggestion.');
const NOT_ALLOWED = () => new ProposalError(403, 'NOT_ALLOWED', 'You can’t change this business’s visits.');
const UNREAD = () => new ProposalError(503, 'TRY_AGAIN', 'We couldn’t check this right now. Please try again.');
const CHANGED = ['VISIT_CHANGED', 'This visit changed after Pantopus made the suggestion. Nothing was moved. Look at the visit again.'];
const NOT_FREE = ['TIME_NOT_FREE', 'That time is not free any more. The visit stays as it is. Choose another time.'];
const PAUSED = ['PAUSED', pausedWords('The visit stays as it is. Open the booking to move it yourself.')];
const STILL_CHECKING = 'We don’t know yet if the visit moved. Don’t move it again. Check in a minute or two.';

const ms = (value) => Date.parse(value);
const sameId = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
const isoOf = (value) => new Date(value).toISOString();
const stateOf = (step) => step.result?.state || null;

/** Who asks: on this business's team now, in which place, and allowed to run its bookings. */
async function personOf(userId, businessId) {
  if (!isUuid(businessId) || sameId(userId, businessId)) throw NOT_ALLOWED();
  const seat = await getActiveMembership(businessId, userId, { throwOnError: true });
  const acting = await actingForBusiness({ businessUserId: businessId, actorUserId: userId, permission: BOOKINGS_PERMISSION });
  if (!acting.ok && acting.status === 503) throw UNREAD();
  if (!acting.ok || !seat?.id || seat.role_base !== acting.actor.role_base) throw NOT_ALLOWED();
  return { seatId: seat.id, role: seat.role_base, business: acting.business };
}

/** Throws while the business has paused Pantopus's help, and when that can't be read. */
async function assertNotPaused(businessId) {
  if (await businessPaused(businessId).catch(() => { throw UNREAD(); })) throw new ProposalError(409, ...PAUSED);
}

async function readVisit(businessId, bookingId) {
  const { data, error } = await supabaseAdmin.from('Booking').select('*').eq('id', bookingId)
    .eq('owner_type', 'business').eq('owner_id', businessId).is('cohost_of_booking_id', null).maybeSingle();
  if (error) throw UNREAD();
  return data || null;
}

/** A confirmed visit that hasn't started and that somebody does, with its service. */
async function movableVisit(businessId, bookingId) {
  const booking = isUuid(bookingId) ? await readVisit(businessId, bookingId) : null;
  if (!booking) throw new ProposalError(404, 'VISIT_NOT_FOUND', 'We couldn’t find that visit.');
  const eventType = booking.status === 'confirmed' && booking.host_user_id && booking.event_type_id && ms(booking.start_at) > Date.now()
    ? await bookingService.getEventTypeById(booking.event_type_id) : null;
  if (!eventType) throw new ProposalError(409, 'VISIT_CANT_MOVE', 'Pantopus can’t suggest another time for this visit. Open the booking to change it.');
  return { booking, eventType };
}

/** The same question the calendar's own "Reschedule" asks, for the person who does the visit now. */
const slotQuery = (booking, eventType, zone) => ({
  ownerType: booking.owner_type, ownerId: booking.owner_id, eventType: bookingService.eventTypeFor(booking, eventType),
  viewerTimezone: zone, excludeBookingId: booking.id, hostUserId: booking.host_user_id,
});

async function isFree(booking, eventType, startAt) {
  const length = ms(booking.end_at) - ms(booking.start_at);
  const { available } = await availabilityService.isSlotAvailable({
    ...slotQuery(booking, eventType, await customerZone(booking)), startIso: startAt, endIso: isoOf(ms(startAt) + length),
  });
  return available;
}

/** Up to three: on each of the first days, the time nearest to the visit's own; then the earliest others. */
function pick(slots, booking, zone) {
  const local = (value) => DateTime.fromMillis(ms(value), { zone: zone || 'utc' });
  const minutes = (value) => local(value).hour * 60 + local(value).minute;
  const far = (slot) => Math.abs(minutes(slot.start) - minutes(booking.start_at));
  const apart = slots.filter((slot) => ms(slot.end) <= ms(booking.start_at) || ms(slot.start) >= ms(booking.end_at));
  const days = new Map();
  for (const slot of apart) {
    const day = local(slot.start).toISODate();
    if (!days.has(day) || far(slot) < far(days.get(day))) days.set(day, slot);
  }
  const first = [...days.values()].slice(0, OFFERED);
  return [...first, ...apart.filter((slot) => !first.includes(slot))].slice(0, OFFERED)
    .sort((a, b) => ms(a.start) - ms(b.start))
    .map((slot) => ({ start_at: isoOf(slot.start), end_at: isoOf(slot.end) }));
}

/** Up to three times this visit could move to. Nothing is kept or changed. */
async function times(user, { bookingId, businessId }) {
  await personOf(user.id, businessId);
  await assertNotPaused(businessId);
  const { booking, eventType } = await movableVisit(businessId, bookingId);
  const zone = await customerZone(booking);
  const from = Math.max(Date.now(), DateTime.fromMillis(ms(booking.start_at), { zone: zone || 'utc' }).startOf('day').toMillis());
  const slots = await availabilityService.computeSlots({ ...slotQuery(booking, eventType, zone), from: isoOf(from), to: isoOf(from + LOOK_AHEAD_MS) });
  const free = bookingService.otherTimes(booking, slots).filter((slot) => slot.eligibleHosts.includes(booking.host_user_id));
  const described = (await describeBookings([booking], { viewer: 'business' })).get(booking.id);
  // The reads took a moment: somebody taken off the team meanwhile gets nothing.
  await personOf(user.id, businessId);
  return {
    visit: { id: booking.id, service_name: described?.service_name || 'Visit', start_at: isoOf(booking.start_at), end_at: isoOf(booking.end_at) },
    times: pick(free, booking, zone),
  };
}

const steps = () => supabaseAdmin.from('AgentStep');
const mine = (query, userId) => query.eq('user_id', userId).eq('type', 'proposal').eq('name', KIND);

async function readStep(userId, id) {
  if (!isUuid(id)) throw NOT_FOUND();
  const { data, error } = await mine(steps().select(STEP_FIELDS).eq('id', id), userId).maybeSingle();
  if (error) throw UNREAD();
  if (!data) throw NOT_FOUND();
  return data;
}

async function latestFor(userId, bookingId) {
  const { data, error } = await mine(steps().select(STEP_FIELDS), userId).eq('payload->>booking_id', bookingId)
    .order('seq', { ascending: false }).limit(1);
  if (error) throw UNREAD();
  return data[0] || null;
}

/** Writes what became of a proposal that still waits for an answer. Answers the row, or null when it was answered meanwhile. */
async function close(step, result) {
  const now = new Date().toISOString();
  const { data, error } = await mine(steps().update({ status: 'dismissed', result: { ...result, at: now }, updated_at: now, done_at: now }).eq('id', step.id), step.user_id)
    .eq('status', 'open').is('result->>state', null).select(STEP_FIELDS);
  if (error) throw UNREAD();
  return data[0] || null;
}

/** Writes how an approved move ended. `looked`: found later, and only while nothing else has been written. */
async function finish(step, result, { looked = false } = {}) {
  const now = new Date().toISOString();
  const { claim, claimed_at: claimedAt } = step.result;
  let query = mine(steps().update({
    status: result.state === 'moved' ? 'done' : 'dismissed', result: { ...result, claim, claimed_at: claimedAt, at: now }, updated_at: now, done_at: now,
  }).eq('id', step.id), step.user_id).eq('result->>claim', claim);
  if (looked) query = query.eq('result->>state', 'moving');
  const { data, error } = await query.select(STEP_FIELDS);
  if (error) throw UNREAD();
  const saved = data[0];
  if (saved && result.state === 'moved') {
    const { business_id: businessId, booking_id: bookingId, revision, from, to } = step.payload;
    await audit({
      businessUserId: businessId, actorUserId: step.user_id, action: 'assistant.visit_moved', targetType: 'Booking', targetId: bookingId,
      metadata: { proposal_id: step.id, revision, from: from.start_at, to: to.start_at, ...(result.unsure ? { found_later: true } : {}) },
    });
  }
  return saved || readStep(step.user_id, step.id);
}

/**
 * What the booking itself says about a move that gave no answer. It never starts the move again. Answers the step as it
 * is now: still `moving` while nobody can know.
 * @param {{ ended?: boolean }} [opts] ended: the one who started the move has stopped waiting for it
 */
async function lookUp(step, { ended = false } = {}) {
  if (stateOf(step) !== 'moving') return step;
  const age = Date.now() - ms(step.result.claimed_at);
  if (!ended && age < MAY_BE_MOVING_MS) return step;
  const { payload } = step;
  const booking = await readVisit(payload.business_id, payload.booking_id);
  if (booking && ['pending', 'confirmed', 'completed'].includes(booking.status) && ms(booking.start_at) === ms(payload.to.start_at)) {
    return finish(step, { state: 'moved', unsure: true, host_user_id: booking.host_user_id }, { looked: true });
  }
  if (age < OVER_MS) return step;
  const stayed = booking && ms(booking.start_at) === ms(payload.from.start_at);
  return finish(step, {
    state: 'not_moved', code: stayed ? 'NOT_MOVED' : 'VISIT_CHANGED',
    message: stayed ? 'The visit did not move. It is still at the old time.' : 'The visit changed since then. Open the booking to see how it is now.',
  }, { looked: true });
}

/** The visit as the proposal read it: its time, its length, its service and who does it. */
const isAsRead = (booking, { from, host_user_id: host, event_type_id: service }) => booking.status === 'confirmed'
  && ms(booking.start_at) === ms(from.start_at) && ms(booking.end_at) === ms(from.end_at)
  && sameId(booking.host_user_id, host) && sameId(booking.event_type_id, service);

/** What the person may do with it now, and the words for that. */
function standing(step, booking) {
  const state = stateOf(step);
  const moved = step.result?.host_user_id && !sameId(step.result.host_user_id, step.payload.host_user_id)
    ? 'The visit has moved. Someone else on your team does it now.' : 'The visit has moved to the new time.';
  if (state === 'moved') {
    return { status: 'moved', message: step.result.unsure ? 'The visit is at the new time. We don’t know if the customer was told. Please tell them.' : moved };
  }
  if (state === 'moving') return { status: 'checking', message: STILL_CHECKING };
  if (state === 'not_moved') return { status: 'not_moved', code: step.result.code, message: step.result.message };
  if (state === 'set_aside') return { status: 'set_aside', code: 'SET_ASIDE', message: 'You chose another time after this one. This one can’t be used any more.' };
  if (state === 'dismissed') return { status: 'dismissed', code: 'DISMISSED', message: 'You said “Not now”. Nothing changed.' };
  if (ms(step.expires_at) <= Date.now()) return { status: 'expired', code: 'EXPIRED', message: 'This suggestion is too old. Nothing changed. Choose a time again.' };
  if (!booking || !isAsRead(booking, step.payload)) return { status: 'changed', code: CHANGED[0], message: CHANGED[1] };
  return { status: 'open', message: null };
}

/** How the customer hears of it (bookingNotifyService.notifyBookingEvent): in the app, by email, or not at all. */
function customerLine(booking, { business, to, zone }) {
  const who = booking.invitee_name || 'The customer';
  const how = booking.invitee_user_id ? 'a message in Pantopus' : booking.invitee_email && schedulingOn() ? 'an email' : null;
  if (!how) return `Pantopus can’t tell ${booking.invitee_name || 'the customer'}. Please tell them yourself.`;
  return `${who} gets ${how}: ${business.name || 'The business'} moved the visit. The new time is ${formatWhen(to.start_at, to.end_at, zone)}.`;
}

/** The proposal as one of its business's people who may run bookings reads it. Everything about the visit is read now. */
async function shown(step, person) {
  const { payload } = step;
  const booking = await readVisit(payload.business_id, payload.booking_id);
  const now = standing(step, booking);
  const does = step.result?.host_user_id || payload.host_user_id;
  const [described, host, zone] = booking ? await Promise.all([
    describeBookings([booking], { viewer: 'business' }),
    supabaseAdmin.from('User').select('name').eq('id', does).maybeSingle(),
    customerZone(booking),
  ]) : [new Map(), {}, null];
  const tells = booking && (now.status === 'open' || (now.status === 'moved' && !step.result.unsure));
  return {
    id: step.id, revision: payload.revision, ...now, expires_at: isoOf(step.expires_at),
    business: { id: payload.business_id, name: person.business.name },
    visit: {
      id: payload.booking_id, service_name: described.get(payload.booking_id)?.service_name || 'Visit',
      customer_name: booking?.invitee_name || null, with_name: sameId(does, step.user_id) ? 'You' : host.data?.name || null,
    },
    from: payload.from, to: payload.to,
    customer_line: tells ? customerLine(booking, { business: person.business, to: payload.to, zone }) : null,
    notes: now.status === 'open' ? [
      'The visit keeps its length, its price and the person who does it.',
      ...(booking.proposed_start_at ? ['The new time the customer was asked about before is cancelled.'] : []),
    ] : [],
  };
}

/** One proposal of this person, for the business on their screen, if they still have the place they had when it was made. */
async function open(user, id, businessId) {
  const step = await readStep(user.id, id);
  const person = await personOf(user.id, step.payload.business_id);
  if (!sameId(person.seatId, step.payload.seat_id) || person.role !== step.payload.role) throw NOT_ALLOWED();
  if (!sameId(businessId, step.payload.business_id)) {
    throw new ProposalError(409, 'OTHER_BUSINESS', 'This suggestion belongs to another business. Nothing changed. Switch back to that business to see it.');
  }
  return { step, person };
}

/** Checks the person once more after the reads, so nothing is shown to somebody who lost their place meanwhile. */
async function answerOf(user, step, businessId) {
  const { person } = await open(user, step.id, businessId);
  return shown(step, person);
}

/**
 * Makes a proposal for one visit. From the request come only which visit and which of its free times; what it is now is read
 * here. An earlier one for the same visit that still waits is set aside.
 */
async function propose(user, { bookingId, businessId, startAt }) {
  const person = await personOf(user.id, businessId);
  await assertNotPaused(businessId);
  const { booking, eventType } = await movableVisit(businessId, bookingId);
  await bookingService.assertNoBlock(booking, booking.invitee_user_id, 'This visit can’t be moved here. Open the booking.', user.id);
  const earlier = await latestFor(user.id, booking.id);
  if (earlier && stateOf(earlier) === 'moving') {
    const found = await lookUp(earlier);
    if (stateOf(found) === 'moving') throw new ProposalError(409, 'STILL_CHECKING', STILL_CHECKING);
    if (stateOf(found) === 'moved') throw new ProposalError(409, ...CHANGED);
  }
  const start = ms(startAt);
  if (!(start > Date.now()) || start === ms(booking.start_at) || !(await isFree(booking, eventType, isoOf(start)))) throw new ProposalError(409, ...NOT_FREE);

  await assertNotPaused(businessId);
  // The earlier one goes first: when the new one can't be saved, the person has none, never the one they corrected.
  const now = new Date();
  const { error: asideError } = await mine(steps().update({ status: 'dismissed', result: { state: 'set_aside', at: now.toISOString() }, updated_at: now.toISOString(), done_at: now.toISOString() }), user.id)
    .eq('payload->>booking_id', booking.id).eq('status', 'open').is('result->>state', null);
  if (asideError) throw UNREAD();

  const revision = (earlier?.seq || 0) + 1;
  const length = ms(booking.end_at) - ms(booking.start_at);
  const payload = {
    business_id: booking.owner_id, seat_id: person.seatId, role: person.role, made_by: user.id, booking_id: booking.id, revision,
    event_type_id: booking.event_type_id, host_user_id: booking.host_user_id,
    from: { start_at: isoOf(booking.start_at), end_at: isoOf(booking.end_at) }, to: { start_at: isoOf(start), end_at: isoOf(start + length) },
  };
  const requestId = crypto.randomUUID();
  // Not agentRecord's writers: they go on when a write fails, and this record is the permission.
  const request = await supabaseAdmin.from('AgentRequest').insert({
    id: requestId, user_id: user.id, origin: 'chat', kind: KIND, status: 'done', subject: { type: 'booking', id: booking.id }, closed_at: now.toISOString(),
  });
  if (request.error) throw UNREAD();
  // One number for each proposal of a visit, and the key allows each once: of two made at the same moment, one is refused.
  const { data: step, error } = await steps().insert({
    request_id: requestId, user_id: user.id, seq: revision, type: 'proposal', name: KIND, status: 'open', payload,
    idempotency_key: `${KIND}:${booking.id}:${revision}`,
    expires_at: isoOf(Math.min(now.getTime() + GOOD_FOR_MS, ms(booking.start_at), start)),
  }).select(STEP_FIELDS).single();
  if (error) {
    await supabaseAdmin.from('AgentRequest').delete().eq('id', requestId).eq('user_id', user.id);
    if (error.code === '23505') throw new ProposalError(409, 'SET_ASIDE', 'Another suggestion was made for this visit just now. Choose a time again.');
    throw UNREAD();
  }
  return answerOf(user, step, businessId);
}

async function read(user, id, businessId) {
  const { step } = await open(user, id, businessId);
  return answerOf(user, await lookUp(step), businessId);
}

/** The first answer, once the approval that got there first has one. Waits a few seconds for it. */
async function firstAnswer(step) {
  let now = step;
  for (let look = 0; look < 12 && stateOf(now) === 'moving'; look += 1) {
    // eslint-disable-next-line no-await-in-loop -- a few seconds, for a second press or a second device only
    now = await lookUp(await readStep(step.user_id, step.id));
    if (stateOf(now) !== 'moving' || Date.now() - ms(now.result.claimed_at) > MAY_BE_MOVING_MS) break;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((done) => { setTimeout(done, 400); });
  }
  return now;
}

/** Why bookingService said no, in this page's words. The ones that are about the time or the visit have words of their own. */
function refusalOf(err) {
  if (['BOOKING_CHANGED', 'NEW_TIME_CHANGED', 'BAD_STATE', 'NOT_FOUND'].includes(err.code)) return CHANGED;
  if (['SLOT_UNAVAILABLE', 'SLOT_TAKEN', 'SLOT_FULL', 'HOST_BUSY', 'DAILY_CAP_REACHED'].includes(err.code)) return NOT_FREE;
  return [err.code || 'NOT_MOVED', err.message];
}

/** Does the move, for the one approval that holds `step.result.claim`, and keeps how it ended. */
async function move(step) {
  const { payload } = step;
  // Asked once more now that this yes counts: a pause that was there first stops it, and one that comes later finds it under way.
  const paused = await businessPaused(payload.business_id).catch(() => null);
  if (paused !== false) {
    const [code, message] = paused ? PAUSED : ['TRY_AGAIN', 'We couldn’t check this right now. Nothing was moved. Please choose a time again.'];
    return finish(step, { state: 'not_moved', code, message });
  }
  let booking;
  try {
    booking = await bookingService.rescheduleBooking(payload.booking_id, step.user_id, payload.to.start_at, 'host', payload.host_user_id, {
      reviewed: { start_at: payload.from.start_at, host_user_id: payload.host_user_id },
    });
  } catch (err) {
    // An error is no proof that nothing was written: the booking says. Only a plain refusal with the visit elsewhere is a no.
    const found = await lookUp(step, { ended: true }).catch(() => step);
    if (stateOf(found) !== 'moving') return found;
    if (err.statusCode >= 400 && err.statusCode < 500) {
      const [code, message] = refusalOf(err);
      return finish(step, { state: 'not_moved', code, message });
    }
    logger.error('visit_proposal.move_unknown', { proposalId: step.id, bookingId: payload.booking_id, error: err.message });
    return step;
  }
  const result = { state: 'moved', host_user_id: booking.host_user_id };
  return finish(step, result).catch((err) => {
    // It moved. The record can be completed later from the booking (lookUp).
    logger.error('visit_proposal.result_not_saved', { proposalId: step.id, bookingId: payload.booking_id, error: err.message });
    return { ...step, status: 'done', result: { ...step.result, ...result } };
  });
}

/** Once a move may have started, an answer that can't be read says so. It is never "nothing changed". */
function unknownNow(err) {
  if (err.statusCode && err.statusCode < 500) throw err;
  logger.warn('visit_proposal.answer_unread', { error: err.message });
  throw new ProposalError(503, 'STILL_CHECKING', STILL_CHECKING);
}

/**
 * The person's yes. It names the proposal; the terms are the stored ones. Pressed again, sent again or from two devices at
 * once, it moves the visit once and everybody gets the first answer.
 */
async function approve(user, id, businessId) {
  const { step } = await open(user, id, businessId);
  let now = step;
  if (!stateOf(step)) {
    const { payload } = step;
    const booking = await readVisit(payload.business_id, payload.booking_id);
    const { status } = standing(step, booking);
    if (status === 'open') {
      const eventType = await bookingService.getEventTypeById(payload.event_type_id);
      // Where the team takes turns, a move hands the visit to whoever is free. The card said who does it, so they must be free.
      if (!eventType) throw UNREAD();
      const free = await isFree(booking, eventType, payload.to.start_at);
      const newest = await latestFor(user.id, payload.booking_id);
      // The last look at the person, right before the yes counts.
      await open(user, id, businessId);
      if (newest && newest.id !== step.id) now = await close(step, { state: 'set_aside' }) || await readStep(user.id, id);
      else if (!free) now = await close(step, { state: 'not_moved', code: NOT_FREE[0], message: NOT_FREE[1] }) || await readStep(user.id, id);
      else {
        // It stays as it is, for a yes of their own after somebody resumed.
        await assertNotPaused(businessId);
        const at = new Date().toISOString();
        const { data, error } = await mine(steps().update({ result: { state: 'moving', claim: crypto.randomUUID(), claimed_at: at }, updated_at: at }).eq('id', id), user.id)
          .eq('status', 'open').is('result->>state', null).gt('expires_at', at).select(STEP_FIELDS);
        if (error) throw UNREAD();
        now = data[0] ? await move(data[0]).catch(unknownNow) : await readStep(user.id, id);
      }
    } else if (status === 'changed') {
      now = await close(step, { state: 'not_moved', code: CHANGED[0], message: CHANGED[1] }) || await readStep(user.id, id);
    }
  }
  if (stateOf(now) === 'moving' || stateOf(now) === 'moved') return firstAnswer(now).then((last) => answerOf(user, last, businessId)).catch(unknownNow);
  return answerOf(user, now, businessId);
}

/** "Not now". Nothing changes; a yes that got there first stays. */
async function dismiss(user, id, businessId) {
  const { step } = await open(user, id, businessId);
  const now = stateOf(step) ? step : await close(step, { state: 'dismissed' }) || await readStep(user.id, id);
  return answerOf(user, await lookUp(now), businessId);
}

module.exports = { SWITCH, KIND, ProposalError, personOf, times, propose, read, approve, dismiss };
