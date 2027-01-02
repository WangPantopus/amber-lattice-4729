'use strict';

/**
 * A new time a business suggested for a booking, and its customer's yes or no
 * (docs/product/autopilot-v2/14-ordering-contract.md, section 9). Behind the switch `booking_new_time`, beside `public_scheduling`.
 *
 * The suggestion is the booking's own (`proposed_start_at`, bookingService.proposeReschedule). An answer counts only for the
 * time that was on the screen: it is taken off the booking first, by one write that holds only while it is still that time.
 *
 * It is answered in the apps, by the signed-in customer, or on the page of the booking's own link, which is all a guest without
 * an account has. The rules and the words are the same.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isFeatureEnabled } = require('../featureFlagService');
const { zoneFor, inZone, monthDay, fullClock, iso } = require('../ai/plainTimes');
const { money } = require('../businessMoney/shared');
const { describeBookings } = require('./bookingPlace');
const { customerZone, schedulingOn } = require('./schedulingShared');

const SWITCH = 'booking_new_time';
const TAKEN = ['SLOT_TAKEN', 'SLOT_FULL', 'DAILY_CAP_REACHED'];
// Not free for any other reason: another booking, but also hours that changed, or a time the service never has.
const NOT_FREE = [...TAKEN, 'SLOT_UNAVAILABLE'];

const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const CHANGED = () => fail(409, 'NEW_TIME_CHANGED', 'The suggested time has changed. Your booking has been brought up to date.');

const isOn = async (user) => schedulingOn() && isFeatureEnabled(SWITCH, user).catch(() => false);
/** For whoever has the booking's link: its customer's switch. A guest without an account has it once it is on for everyone. */
const isOnFor = (booking) => booking.owner_type === 'business' && isOn(booking.invitee_user_id);

/** A time somebody else suggested for a business's booking that hasn't started, and hasn't passed itself. */
const isOpen = (booking, userId, now) => booking.owner_type === 'business' && !booking.cohost_of_booking_id && ['pending', 'confirmed'].includes(booking.status)
  && Boolean(booking.proposed_start_at) && (!userId || String(booking.proposed_by) !== String(userId))
  && Date.parse(booking.proposed_start_at) > now && Date.parse(booking.start_at) > now
  && Date.parse(booking.proposed_start_at) !== Date.parse(booking.start_at);

/** What tells the two times apart in a word: the clock on one day, the date a week or more apart, else the weekday. */
function apart(from, to, now) {
  if (from.hasSame(to, 'day')) return { said: (at) => fullClock(at), stays: `at ${fullClock(from)}` };
  if (from.weekday === to.weekday) return { said: (at) => monthDay(at, now), stays: `on ${monthDay(from, now)}` };
  return { said: (at) => at.toFormat('cccc'), stays: `on ${from.toFormat('cccc')}` };
}

function wordsOf(booking, { zone, name, service, now: at }) {
  const now = DateTime.fromJSDate(at, { zone });
  const [from, to] = [inZone(booking.start_at, zone), inZone(booking.proposed_start_at, zone)];
  const day = (time) => `${time.toFormat('cccc')}, ${monthDay(time, now)} at ${fullClock(time)}`;
  const { said, stays } = apart(from, to, now);
  const price = booking.policy_snapshot?.quote_id || booking.package_credit_id ? 0 : booking.policy_snapshot?.total_cents ?? booking.policy_snapshot?.price_cents ?? 0;
  const answer = (kind, label, style) => ({ kind, label, style, booking_id: booking.id, start_at: iso(booking.proposed_start_at) });
  return {
    title: `${service || 'Your booking'}, new time`, line: day(to),
    facts: [`${name || 'The business'} suggested it`, `Now it's ${day(from)}`, ...(price > 0 ? [`${money(price)}, the same price`] : [])],
    nothing_line: `If you do nothing, it stays ${stays}.`, start_at: iso(booking.proposed_start_at), stays,
    actions: [answer('booking_new_time_yes', `Take ${said(to)}`, 'filled'), answer('booking_new_time_no', `Keep ${said(from)}`, 'plain')],
  };
}

/** Where the clock of a customer's booking is read: where they booked it, else theirs, else the booking page's for a guest. */
const zoneOf = async (booking, userId, page = null) => await customerZone(booking) || (userId ? await zoneFor(userId) : page?.timezone || 'UTC');

/** The words for each of these bookings of one customer (null: a guest) that has a suggested time: booking id → the words. */
async function wordsFor(userId, bookings, { now, zoneFrom }) {
  const open = bookings.filter((booking) => isOpen(booking, userId, now.getTime()));
  if (!open.length) return new Map();
  const { isBlocked } = require('../blockService');
  const [described, zone, zones, blocked] = await Promise.all([describeBookings(open, { viewer: 'customer', viewerId: userId }), zoneFrom(), Promise.all(open.map(customerZone)),
    // Across a block the booking can't be moved (bookingService.assertNoBlock): only keeping it is offered.
    Promise.all(open.map((booking) => (userId ? isBlocked(userId, booking.owner_id).catch(() => false) : false)))]);
  return new Map(open.map((booking, i) => {
    const { stays: _stays, ...words } = wordsOf(booking, { zone: zones[i] || zone, name: described.get(booking.id)?.with_name, service: described.get(booking.id)?.service_name, now });
    return [booking.id, blocked[i] ? { ...words, actions: words.actions.filter((one) => one.kind !== 'booking_new_time_yes') } : words];
  }));
}

/**
 * The suggested time of each of this person's bookings that has one: booking id → the words. Null with the switch off.
 * @param {{ id: string }} user  the signed-in person
 */
async function forBookings(user, bookings, now = new Date()) {
  if (!(await isOn(user))) return null;
  return wordsFor(user.id, bookings, { now, zoneFrom: () => zoneFor(user.id) });
}

/**
 * The same for the page of a booking's link: { new_time } with the words or null, and nothing at all with the switch off, or for a
 * booking that isn't a business's. Never throws: what can't be read is null.
 */
async function forLink(booking, page, now = new Date()) {
  if (!(await isOnFor(booking))) return {};
  try {
    const userId = booking.invitee_user_id || null;
    return { new_time: (await wordsFor(userId, [booking], { now, zoneFrom: () => zoneOf(booking, userId, page) })).get(booking.id) || null };
  } catch (err) {
    logger.warn('booking_new_time.unread', { bookingId: booking.id, error: err.message });
    return { new_time: null };
  }
}

/** What happens when nobody answers, for the notice of a suggestion; null with the switch off, or when there is none to answer. */
async function nothingLine(booking, page) {
  return (await forLink(booking, page)).new_time?.nothing_line || null;
}

/** The two answers for some of this person's bookings, and what happens without one (Needs you): booking id → { actions, line }. None with the switch off. */
async function actionsFor(user, bookingIds) {
  if (!bookingIds.length || !(await isOn(user))) return new Map();
  const { data, error } = await supabaseAdmin.from('Booking').select('*').in('id', bookingIds).eq('invitee_user_id', user.id);
  if (error) throw new Error(`Suggested times read failed: ${error.message}`);
  return new Map([...await forBookings(user, data || [])].map(([id, words]) => [id, { actions: words.actions, line: words.nothing_line }]));
}

/** The suggestion with its answer, for the business's list. One made before answers were kept starts from the booking. */
const answered = (booking, answer) => ({
  from: new Date(booking.start_at).toISOString(), to: new Date(booking.proposed_start_at).toISOString(), ...booking.new_time_asked, answer, answered_at: new Date().toISOString(),
});

/** Takes this very suggestion off the booking, with its answer. Answers the booking's new version, or nothing when it isn't the one any more. */
async function takeOff(booking, accept) {
  const { data, error } = await supabaseAdmin.from('Booking')
    .update({ proposed_start_at: null, proposed_host_id: null, proposed_by: null, updated_at: new Date().toISOString(),
      new_time_asked: answered(booking, accept ? 'yes' : 'no') })
    .eq('id', booking.id).eq('updated_at', booking.updated_at).eq('proposed_start_at', booking.proposed_start_at)
    .in('status', ['pending', 'confirmed']).select('updated_at');
  if (error) throw new Error(`Suggested time save failed: ${error.message}`);
  return data[0]?.updated_at;
}

/** Whether this same yes, from another tap, has just moved the booking there, or is moving it now. */
async function justMoved(bookingId, startAt) {
  for (let look = 0; look < 6; look += 1) {
    // eslint-disable-next-line no-await-in-loop -- a second and a half, after a refusal only
    const { data } = await supabaseAdmin.from('Booking').select('start_at, proposed_start_at').eq('id', bookingId).maybeSingle();
    if (data && Date.parse(data.start_at) === Date.parse(startAt)) return true;
    if (!data || data.proposed_start_at) return false;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((done) => { setTimeout(done, 300); });
  }
  return false;
}

/** Whether "keep it" is true already: nobody suggests another time any more, and it wasn't moved to the one on their screen. */
async function isKept(bookingId, startAt) {
  const { data } = await supabaseAdmin.from('Booking').select('status, start_at, proposed_start_at').eq('id', bookingId).maybeSingle();
  return Boolean(data) && ['pending', 'confirmed'].includes(data.status) && !data.proposed_start_at && Date.parse(data.start_at) > Date.now()
    && Date.parse(data.start_at) !== Date.parse(startAt);
}

async function putBack(booking, version) {
  const { error } = await supabaseAdmin.from('Booking')
    .update({ proposed_start_at: booking.proposed_start_at, proposed_host_id: booking.proposed_host_id, proposed_by: booking.proposed_by,
      new_time_asked: booking.new_time_asked ?? null })
    .eq('id', booking.id).eq('updated_at', version).eq('start_at', booking.start_at)
    .in('status', ['pending', 'confirmed']).is('proposed_start_at', null);
  if (error) logger.warn('booking_new_time.not_put_back', { bookingId: booking.id, error: error.message });
}

/**
 * The customer's answer. Throws { statusCode, code, message }.
 * @param {{ id: string, email?: string, emailConfirmed?: boolean|null }} user
 * @param {{ startAt: string, accept: boolean }} said  startAt: the time that was on their screen
 */
async function answer(user, bookingId, { startAt, accept }) {
  const bookingService = require('./bookingService');
  const notFound = () => fail(404, 'NOT_FOUND', "We couldn't find that booking.");
  if (!(await isOn(user))) throw notFound();
  const { data: booking, error } = await supabaseAdmin.from('Booking').select('*').eq('id', bookingId).maybeSingle();
  if (error && error.code !== '22P02') throw new Error(`Booking read failed: ${error.message}`);
  if (!booking || !(await bookingService.isTheirs(booking, user))) throw notFound();
  await settle(booking, user.id, { startAt, accept });
}

/**
 * The answer of whoever has the booking's link. Answers false with the switch off, or for a booking that isn't a business's: the
 * older rules hold then. Throws { statusCode, code, message }, as `answer` does.
 * @param {Object} booking  as the link found it
 * @param {{ startAt?: string|null, accept: boolean }} said  startAt: the time that was on their screen; without one, the one suggested now
 */
async function answerByLink(booking, page, { startAt = booking.proposed_start_at, accept }) {
  if (!(await isOnFor(booking))) return false;
  if (!startAt && accept) throw CHANGED();
  await settle(booking, booking.invitee_user_id || null, { startAt, accept, page });
  return true;
}

/**
 * An answer that names no time (the two older routes) when this is not the first time suggested for the visit: it may have been
 * read on a page that still showed the earlier one, and an answer to an older question never counts for a newer one.
 */
const isUnclear = (booking) => Boolean(booking.proposed_start_at && booking.new_time_asked?.again);
const UNCLEAR = 'The business has suggested a different time since. Open the newest message about this booking to answer.';

/** Takes the answer of the customer (`userId`, null for a guest) for the time that was on their screen. */
async function settle(booking, userId, { startAt, accept, page = null }) {
  const version = isOpen(booking, userId, Date.now()) && Date.parse(booking.proposed_start_at) === Date.parse(startAt)
    && await takeOff(booking, accept);
  if (!version) {
    if (accept ? await justMoved(booking.id, startAt) : await isKept(booking.id, startAt)) return;
    throw CHANGED();
  }
  const notify = require('./bookingNotifyService');
  if (!accept) {
    await notify.notifyNewTimeAnswer({ booking, answer: 'no' });
    return;
  }
  try {
    await require('./bookingService').rescheduleBooking(booking.id, userId, booking.proposed_start_at, 'system', booking.proposed_host_id, { suggested: true, expectedVersion: version });
  } catch (err) {
    if (NOT_FREE.includes(err.code)) {
      const { error } = await supabaseAdmin.from('Booking').update({ new_time_asked: answered(booking, 'not_free') }).eq('id', booking.id).eq('updated_at', version);
      if (error) logger.warn('booking_new_time.answer_not_kept', { bookingId: booking.id, error: error.message });
      await notify.notifyNewTimeAnswer({ booking, answer: 'not_free' });
      const { stays } = wordsOf(booking, { zone: await zoneOf(booking, userId, page), now: new Date() });
      throw fail(409, 'TIME_TAKEN', `${TAKEN.includes(err.code) ? 'That time was just taken' : "That time can't be booked any more"}. Your booking stays ${stays}.`);
    }
    if (err.code !== 'NEW_TIME_CHANGED') await putBack(booking, version);
    throw err;
  }
}

module.exports = { isOnFor, forBookings, forLink, nothingLine, actionsFor, answer, answerByLink, isUnclear, UNCLEAR };
