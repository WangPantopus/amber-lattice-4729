'use strict';

/**
 * The household's 24 hours to look at finished work. They start when it was really told, not when the report arrived: once
 * the notice in the app is saved, the email to a guest was taken, or the household opened its visit, whichever is first.
 * Until then nothing is charged by itself. A notice that couldn't go is sent again by the clock, and Pantopus support hears
 * after the second time.
 *
 * A late report and stopped work have their own ways (./cases.js, ./stops.js): no time to charge is set for them here.
 */

const { DateTime } = require('luxon');

const logger = require('../../utils/logger');
const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');
const money = require('./money');
const notices = require('./notices');

const nowIso = () => new Date().toISOString();
// Somebody else is sending it, or the server that did has stopped.
const SENDING_MS = 10 * 60 * 1000;
const ALERT_AFTER = 2;

/** Finished work whose household hasn't been told yet, as far as we know. */
const waits = (booking) => booking?.status === 'done' && !booking.charge_due_at && !booking.household_confirmed_at && !booking.proposal?.case?.stopped && !booking.proposal?.case?.late;

/** 24 hours from now, to the full minute after, so that the time a notice names is never too early. */
const dueFrom = (at = DateTime.now()) => at.plus({ hours: rules.CHARGE_DELAY_HOURS, minutes: 1 }).startOf('minute').toUTC().toISO();

/** The clock starts, once. `how`: 'told' or 'opened'. */
async function start(bookingId, how, due = dueFrom()) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else changed the visit in between */
    const booking = await money.readBooking(bookingId);
    if (!waits(booking)) return booking;
    const { telling_at: _telling, ...proposal } = booking.proposal || {};
    const started = await money.patch(bookingId, { charge_due_at: due, proposal: { ...proposal, told: { at: nowIso(), how } } }, (q) => q.eq('status', 'done').is('charge_due_at', null).eq('updated_at', booking.updated_at));
    if (started) return started;
    /* eslint-enable no-await-in-loop */
  }
  return money.readBooking(bookingId);
}

/** Tells the household that the work is done, and starts its 24 hours when that arrived. Never throws. */
async function tell(day, bookingId) {
  try {
    const booking = await money.readBooking(bookingId);
    if (!waits(booking) || Date.parse(booking.proposal?.telling_at) > Date.now() - SENDING_MS) return booking;
    const mine = await money.patch(bookingId, { proposal: { ...(booking.proposal || {}), telling_at: nowIso() } }, (q) => q.eq('status', 'done').is('charge_due_at', null).eq('updated_at', booking.updated_at));
    if (!mine) return booking;
    const due = dueFrom();
    if (await notices.workDone(day, mine, due)) return await start(bookingId, 'told', due);
    await store.addEvent({ day, booking: mine, actorRole: 'system', kind: 'review_not_told', visibleTo: 'operator' });
    const { count } = await supabaseAdmin.from('CrewDayEvent').select('id', { count: 'exact', head: true }).eq('booking_id', bookingId).eq('kind', 'review_not_told');
    if (count === ALERT_AFTER) await notices.reviewStuck(day, mine);
    // Free again at once: the next run of the clock tries.
    const now = await money.readBooking(bookingId);
    if (waits(now)) await money.patch(bookingId, { proposal: { ...now.proposal, telling_at: null } }, (q) => q.eq('updated_at', now.updated_at));
    return now;
  } catch (err) {
    logger.warn('crewDay.review_not_told', { bookingId, error: err.message });
    return null;
  }
}

/** The clock's run: households that weren't told. */
async function run(now = new Date()) {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('id, crew_day_id').eq('status', 'done').is('charge_due_at', null).is('household_confirmed_at', null)
    .lte('done_at', new Date(now.getTime() - 60 * 1000).toISOString()).order('done_at').limit(200);
  if (error) throw store.unavailable('reviews_untold', error);
  const days = await store.daysById(data.map((b) => b.crew_day_id));
  let told = 0;
  for (const { id, crew_day_id: dayId } of data) {
    const after = await tell(days.get(String(dayId)), id); // eslint-disable-line no-await-in-loop -- a few
    if (after?.charge_due_at) told += 1;
  }
  return told;
}

/** What the household reads about it: "Received … You were told at …". */
function receivedText(booking, day) {
  const told = booking.proposal?.told;
  return [`Received ${rules.formatDeadline(booking.done_at, day.timezone)}.`, told ? `${told.how === 'opened' ? 'You opened it' : 'You were told'} ${rules.formatDeadline(told.at, day.timezone)}.` : null].filter(Boolean).join(' ');
}

module.exports = { waits, start, tell, run, receivedText };
