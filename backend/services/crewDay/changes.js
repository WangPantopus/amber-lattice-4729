'use strict';

/**
 * When plans change: rain moves a whole day, a blocked gate or a missed visit moves one home, a day is called off.
 *
 * New dates are an offer to each home, kept on the home itself: two or three of them, at the same price, with a time to
 * answer by. A home answers for itself. Until it does it is on no route and its card holds nothing; past the deadline its
 * spot opens and it owes nothing.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');
const money = require('./money');
const notices = require('./notices');
const lengths = require('./lengths');
const pilot = require('./pilot');

const { CrewDayError } = rules;
const bookings = () => require('./bookings');
const days = () => require('./days');
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const nowIso = () => new Date().toISOString();
const MAX_AHEAD_DAYS = 21;

function parseTime(value, field) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/.exec(String(value || ''));
  if (!m) throw invalid('Each date needs its hours, like 08:00 to 14:00.', field);
  return `${m[1]}:${m[2]}`;
}

/** The dates offered: `min` to three, from tomorrow on, each with its hours. */
function parseDates(day, body, min) {
  const list = Array.isArray(body.dates) ? body.dates : [];
  if (list.length < min || list.length > 3) throw invalid(min === 1 ? 'Offer one to three dates.' : 'Offer two or three dates.', 'dates');
  const today = rules.todayIn(day.timezone);
  const last = DateTime.fromISO(today).plus({ days: MAX_AHEAD_DAYS }).toISODate();
  const dates = list.map((d, i) => {
    const date = String(d?.date || '');
    // The rain date a day has had from the start is taken however far ahead it is: the homes agreed to the day knowing it.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !DateTime.fromISO(date).isValid || date <= today || (date > last && date !== day.pilot?.rain_date?.date)) {
      throw invalid(`Pick dates in the next ${MAX_AHEAD_DAYS} days, after today.`, `dates.${i}.date`);
    }
    const start = parseTime(d.window_start ?? day.window_start, `dates.${i}.window_start`);
    const end = parseTime(d.window_end ?? day.window_end, `dates.${i}.window_end`);
    if (end <= start) throw invalid('Each window has to end after it starts.', `dates.${i}.window_end`);
    return { date, window_start: start, window_end: end };
  }).sort((a, b) => a.date.localeCompare(b.date));
  if (new Set(dates.map((d) => d.date)).size !== dates.length) throw invalid('Pick different dates.', 'dates');
  return dates;
}

/** The time to answer by: 6 PM two days before the first date when that is still ahead, else half the time that is left. */
function deadlineFor(day, dates, asked) {
  const first = rules.localInstant(dates[0].date, dates[0].window_start, day.timezone);
  const now = DateTime.now();
  if (asked) {
    const at = DateTime.fromISO(String(asked));
    if (!at.isValid || at < now.plus({ hours: 2 }) || at > first.minus({ hours: 2 })) throw invalid('Give homes time to answer, before the first date.', 'deadline_at');
    return at.toUTC().toISO();
  }
  const usual = first.minus({ days: 2 }).set({ hour: 18, minute: 0 });
  return (usual > now.plus({ hours: 12 }) ? usual : now.plus({ milliseconds: first.diff(now).as('milliseconds') / 2 })).toUTC().toISO();
}

/**
 * The case of a home that moves to another date. A stop before any work ends with its visit; one that support hasn't
 * answered yet stays open as what happened, and no longer as stopped work. Words of the household always stay.
 */
function caseMoves(booking) {
  const { case: theirs, stop } = booking.proposal || {};
  if (!theirs?.stopped) return theirs ? { kept: { case: theirs } } : { kept: {} };
  const { stopped: _stopped, ...rest } = theirs;
  if (booking.problem_note || !stop?.cleared_at) return { kept: { case: { ...rest, incident: stop?.reason || 'other' } } };
  return { kept: {}, closed: { problem_status: null, problem_kind: null, problem_opened_at: null, problem_due_at: null } };
}

/** One home is offered new dates; its hold for the old one is let go in the same write. Null when it changed meanwhile. */
async function offerHome(day, given, proposal) {
  let booking = given;
  let moved = null;
  for (let attempt = 0; !moved && attempt < 3; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only after something else changed the home, a stop above all */
    if (attempt) booking = await bookings().loadBooking(given.id);
    const { kept, closed = {} } = caseMoves(booking);
    // Whether it had left the day by itself (./moved.js): that stays so, whatever it is offered now.
    kept.left_day = require('./moved').left(booking, day) || undefined;
    // Its bank is still being asked about an earlier hold: that goes on, whatever date comes next. Until it has answered no card is asked for the new one.
    const { letting_go: asked } = booking.proposal || {};
    if (asked) kept.letting_go = { ...asked, lost: true };
    try {
      moved = await bookings().transition(booking, ['booked', 'new_dates', 'on_the_way'], money.withoutHold(booking, { status: 'new_dates', hold_attempts: (booking.hold_attempts || 0) + 1, proposal: { ...proposal, ...kept }, ...closed, new_date_choice: null, eta_start: null, eta_end: null,
        gate_ready_at: null, reminder_sent_at: null, route_position: null }), (q) => money.asRead(booking)(q.is('started_at', null)));
    } catch (err) {
      if (err.code === 'CHANGED' && attempt < 2) continue;
      logger.warn('crewDay.home_not_offered_dates', { bookingId: booking.id, error: err.message });
      return null;
    }
    /* eslint-enable no-await-in-loop */
  }
  if (!moved) return null;
  await money.finishRelease(booking, moved);
  await store.addEvent({ day, booking: moved, actorRole: 'crew', kind: 'dates_offered', data: { id: proposal.id, reason: proposal.reason, dates: proposal.dates, deadline_at: proposal.deadline_at, note: proposal.note }, visibleTo: 'both' });
  await notices.newDates(day, moved).catch(() => {});
  return moved;
}

const proposalOf = (day, dates, body, reason) => ({ id: crypto.randomUUID(), reason, dates, deadline_at: deadlineFor(day, dates, body.deadline_at),
  note: bookings().text(body.note, 300), sent_at: nowIso() });

/**
 * POST /:id/propose-dates { dates (in the pilot the day's own rain date, alone; one to three for a day from before), deadline_at?, note? }: rain. The rain date was never
 * held, so the crew's calendar is read again before it is offered alone. The visit is off for every
 * reserved home until it picks a date.
 */
async function proposeDates(dayId, userId, body = {}) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await days().requireCrew(day, userId, 'profile.edit');
  if (!['open', 'in_progress'].includes(day.status)) throw new CrewDayError(409, 'DAY_NOT_OPEN', 'Only an open Crew Day can move.');
  if (!day.confirmed_at) throw new CrewDayError(409, 'NOT_CONFIRMED', "This day hasn't been confirmed yet. Confirm it first, or cancel it.");
  const rain = day.pilot?.rain_date;
  const alone = Boolean(rain) && Array.isArray(body.dates) && body.dates.length === 1 && body.dates[0]?.date === rain.date;
  const bound = pilot.binds(day);
  // In the pilot a day moves for rain to its own rain date and to no other, and each home says yes to it by itself.
  if (bound && !alone) throw new CrewDayError(409, 'PILOT_HOURS', `${day.pilot.no_limits ? 'Rain' : 'In the pilot, rain'} ${rain ? `moves a day to its rain date alone, ${rules.formatDay(rain.date)}.` : 'moves a day only to a rain date it had from the start, and this one has none. You can offer each home another day, or cancel. Nobody pays.'}`);
  const asked = alone ? { ...body, dates: [{ window_start: rain.window_start, window_end: rain.window_end, ...body.dates[0] }] } : body;
  const dates = parseDates(day, asked, 1);
  // A home that has another date by its own wish isn't in this rain, nor in the pilot one that took the rain date. A day from before
  // may move again: its homes go with it from wherever the last rain put them.
  const apart = (b) => b.service_date !== day.service_date && (bound || require('./askDate').movedByItself(b) || require('./moved').left(b, day));
  const homes = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => !apart(b) && ['booked', 'new_dates', 'on_the_way'].includes(b.status) && !b.started_at);
  // Before the rain date takes its place in the pilot's week.
  await require('./workTax').mustKnowDates(day, homes, dates);
  if (alone) {
    pilot.mustFit(day, dates[0], { field: 'dates.0.date' });
    await require('./insured').mustToMove(day, dates[0].date);
    if (bound) await require('./duty').mayMove(day, dates[0].date, 'crew', 'rain');
    if (bound) await require('./pilotWeek').takeForRain(day);
    const [clash] = await days().rainClashes(day, dates[0]);
    if (clash) throw new CrewDayError(409, 'RAIN_DATE_TAKEN', `You're busy ${rules.formatDay(rain.date)}, ${clash.time_text}. ${bound ? 'Free that time first, or offer each home another day.' : 'Pick another time.'}`);
  }
  await require('./oneRoute').mustBeFree(day, day.assigned_user_ids, { dates });
  await require('./calendars').mustRead(day, { checked: body.calendar_checked, userId });
  await require('./calendars').mustBeFree(day, { dates });
  if (!homes.length) throw new CrewDayError(409, 'NO_HOMES', 'No reserved home is waiting for this visit.');
  // One date for all of them: homes of this day that moved there before may have taken the time. With more dates each home reads which are left.
  if (dates.length === 1 && !await lengths.haveRoom(day, homes, dates[0])) throw new CrewDayError(409, 'TIME_TAKEN', `These homes don't all fit on ${rules.formatDay(dates[0].date)}, beside the ones that moved there before. Offer each home another day.`, { field: 'dates.0.date' });
  const proposal = proposalOf(day, dates, body, 'rain');
  // Nobody new joins the day that is off.
  const updated = await days().update(day, { proposed_dates: { ...proposal, homes: homes.length }, booking_closes_at: DateTime.min(DateTime.fromISO(day.booking_closes_at), DateTime.now()).toUTC().toISO() });
  await store.addEvent({ day: updated, actorUserId: userId, actorRole: 'crew', kind: 'day_moved', data: { id: proposal.id, dates: proposal.dates, homes: homes.length }, visibleTo: 'crew' });
  for (const home of homes) await offerHome(updated, home, proposal); // eslint-disable-line no-await-in-loop -- at most eight homes
  return updated;
}

/** POST /bookings/:id/propose-dates { dates (1–3), note? }: another time for one home (a locked gate, a visit the crew missed). */
async function proposeForHome(bookingId, userId, body = {}) {
  const { booking, day } = await bookings().crewBooking(bookingId, userId);
  if (!['booked', 'new_dates', 'on_the_way'].includes(booking.status) || booking.started_at) throw new CrewDayError(409, 'NOT_ON_ROUTE', "This home's visit can't be moved now.");
  const reason = booking.missed_at ? 'missed' : booking.cant_get_in_at ? 'blocked' : 'crew';
  const dates = parseDates(day, body, 1);
  dates.forEach((to, i) => pilot.mustFit(day, to, { field: `dates.${i}.date` }));
  for (const [i, to] of dates.entries()) await require('./pilotWeek').mayMoveTo(day, booking, to.date, `dates.${i}.date`); // eslint-disable-line no-restricted-syntax, no-await-in-loop -- three at most
  await require('./insured').mustToMove(day, dates.map((to) => to.date));
  if (pilot.binds(day)) for (const to of dates) await require('./duty').mayMove(day, to.date); // eslint-disable-line no-await-in-loop -- three at most
  for (const to of dates) if (!await require('./moved').hasPlace(day, booking, to.date)) throw new CrewDayError(409, 'TIME_TAKEN', `${rules.formatDay(to.date)} is full by now. Offer another date.`, { field: 'dates' }); // eslint-disable-line no-restricted-syntax, no-await-in-loop
  await require('./oneRoute').mustBeFree(day, day.assigned_user_ids, { dates });
  await require('./calendars').mustRead(day, { checked: body.calendar_checked, userId });
  await require('./calendars').mustBeFree(day, { dates });
  for (const [i, to] of dates.entries()) { // eslint-disable-line no-restricted-syntax
    if (!await lengths.hasRoom(day, booking, to)) throw new CrewDayError(409, 'TIME_TAKEN', `There is no room left for this home on ${rules.formatDay(to.date)}. Offer another date.`, { field: `dates.${i}.date` }); // eslint-disable-line no-await-in-loop -- three at most
  }
  await require('./workTax').mustKnowDates(day, [booking], dates);
  const moved = await offerHome(day, booking, proposalOf(day, dates, body, reason));
  if (!moved) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  return moved;
}

/** Whether these are still the dates its home may answer, or why not. */
function mustAnswer(b, body) {
  if (b.status !== 'new_dates' || !b.proposal) throw new CrewDayError(409, 'NO_PROPOSAL', 'There are no new dates to answer.');
  if (body.proposal_id !== b.proposal.id) throw new CrewDayError(409, 'CHANGED', 'The crew changed the dates. Refresh and pick again.');
  if (Date.now() >= Date.parse(b.proposal.deadline_at)) throw new CrewDayError(409, 'DEADLINE_PASSED', `The time to pick a new date has passed. ${require('./again').nothing(b)}`);
}
/** POST /bookings/:id/new-date { proposal_id, choice: a date or "cancel", yes } */
async function answerDate(bookingId, who, body = {}) {
  const { booking, day } = await bookings().householdBooking(bookingId, who);
  const { proposal } = booking;
  if (booking.new_date_choice?.proposal_id === body.proposal_id && booking.new_date_choice?.date === body.choice) return booking;
  mustAnswer(booking, body);
  const answer = { proposal_id: proposal.id, date: body.choice, answered_at: nowIso() };
  if (body.choice === 'cancel') {
    const left = await bookings().end(day, booking, { by: 'household', reason: proposal.dates.length ? 'new_dates_declined' : 'day_off', actorUserId: who.userId, fields: { new_date_choice: answer },
      guard: (q) => q.eq('proposal->>id', proposal.id) });
    await notices.dateAnswered(day, left).catch(() => {});
    return left;
  }
  const pick = proposal.dates.find((d) => d.date === body.choice);
  if (!pick) throw invalid('Pick one of the dates, or cancel free.', 'choice');
  pilot.mustFit(day, pick, { field: 'choice' });
  if (proposal.reason !== 'rain') await require('./pilotWeek').mayMoveTo(day, booking, pick.date, 'choice', { offered: !proposal.dates.some((d) => pilot.isFirstWeekday(d.date)) });
  if (!await require('./moved').hasPlace(day, booking, pick.date)) throw new CrewDayError(409, 'TIME_TAKEN', `${rules.formatDay(pick.date)} just filled up. ${proposal.dates.length > 1 ? 'Pick another of the dates, or cancel free.' : 'You can cancel free, or ask the crew for another date.'}`, { field: 'choice' });
  if (pilot.binds(day)) await require('./duty').mayMove(day, pick.date, 'household');
  await require('./paidRoutes').mustNotBeStopped('picking');
  await require('./insured').mustStillReach(day, pick.date, proposal.dates.length > 1 ? 'Pick another of the dates, or cancel free.' : 'You can cancel free, or ask the crew for another date.');
  if (!await lengths.hasRoom(day, booking, pick)) throw new CrewDayError(409, 'TIME_TAKEN', `${rules.formatDay(pick.date)} just filled up. ${proposal.dates.length > 1 ? 'Pick another of the dates, or cancel free.' : 'You can cancel free, or ask the crew for another date.'}`, { field: 'choice' });
  const tax = await require('./workTax').onDate(day, booking, pick, { field: 'choice' });
  answer.left_day = require('./moved').leaves(booking, day, pick.date);
  // The pick is also the yes to hold the card for that date.
  // Other dates, another answer or out of time when the visit is read again: that is said, and not that a sum changed.
  const agreed = await require('./paymentYes').take('new_date', { booking, day, who, body, to: pick }).catch((err) => { if (err.now) mustAnswer(err.now, body); throw err; });
  // An offer lets the hold go by itself (offerHome). One from an older server that stopped halfway may still have it: where the home agreed that it goes first, it goes with this answer.
  const goes = agreed.does === 'replace';
  const answered = { status: 'booked', service_date: pick.date, window_start: pick.window_start, window_end: pick.window_end,
    hold_attempts: agreed.booking.hold_attempts + 1, new_date_choice: answer, reminder_sent_at: null, route_position: null, missed_at: null, cant_get_in_at: null, ...tax.fields };
  let updated = await bookings().transition(agreed.booking, ['new_dates'], goes ? money.withoutHold(agreed.booking, answered) : answered, (q) => money.asRead(agreed.booking)(q.eq('proposal->>id', proposal.id)));
  await store.addEvent({ day, booking: updated, actorUserId: who.userId, actorRole: 'household', kind: 'date_picked', data: { id: proposal.id, ...pick }, visibleTo: 'both' });
  await require('./moved').placeOpened(day, updated);
  await notices.dateAnswered(day, updated).catch(() => {});
  if (goes) {
    await money.finishRelease(agreed.booking, updated);
    updated = await money.readBooking(updated.id);
  }
  // A date that is near enough is held for now, as at any reservation, once enough homes are in (./money.js, holdsNow). Else the clock does it.
  if (await money.holdsNow(updated, day).catch(() => false)) return (await money.placeHold(updated, day, { yes: agreed }).catch(() => null)) || updated;
  // Another tax there: its home reads the new total at once, also for a date that is far ahead.
  if (!tax.same) return (await money.askAnew(updated, day).catch(() => null)) || updated;
  return updated;
}

/** For a home whose hold was lost before its day was decided: why it wasn't counted. Never that it didn't answer, or that its card was refused. Only the home reads it. */
function notCounted(home) {
  // Its bank has taken the money: the page says that itself (again.tookText).
  if (require('./again').bankTook(home)) return null;
  if (rules.holdLost(home)) return 'We couldn\'t confirm your card in time. Your bank may still show a hold, but it will never be charged.';
  if (require('./taxAdded').hasNoTotal(home)) return 'We couldn\'t confirm your new total in time. Nothing was charged.';
  if (rules.cardRefused(home) && home.hold_failure === require('./again').TOTAL) return 'You hadn\'t agreed to your new total by then. Nothing was charged.';
  return home.status === 'booked' && home.hold_state === 'failed' && home.hold_failure === require('./again').LOST && !home.proposal?.letting_go ? 'We couldn\'t confirm your card in time. Nothing was charged.' : null;
}
/** Every home that hasn't been worked on ends free; one whose work began or is done stays as it is. */
async function endHomes(day, by, reason, note = null) {
  const homes = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => rules.LEAVABLE.includes(b.status) && !b.started_at);
  let ended = 0;
  for (const home of homes) {
    /* eslint-disable no-await-in-loop -- at most a few dozen, each with its own hold */
    try {
      const done = await bookings().end(day, home, { by, reason, note: note || (reason === 'minimum_not_met' ? notCounted(home) : null), guard: (q) => q.is('started_at', null) });
      await notices.ended(day, done, reason, note).catch(() => {});
      ended += 1;
    } catch (err) {
      logger.warn('crewDay.home_not_ended', { bookingId: home.id, error: err.message });
    }
    /* eslint-enable no-await-in-loop */
  }
  return ended;
}

/** What is left of calling off a day: its homes that haven't been worked on end, for the reason the day did. */
async function endAfterCallingOff(day) {
  if (day.cancel_reason === 'minimum_not_met' && day.cancelled_by === 'system') return endHomes(day, 'system', 'minimum_not_met');
  return endHomes(day, day.cancelled_by, day.cancelled_by === 'operator' ? 'operator' : 'crew_cancelled_day', day.cancel_reason);
}

/** Calls off a whole day (the crew's call, or Pantopus's). Nobody is charged. */
async function cancelDay(dayId, actorId, { reason, byOperator }) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  if (!byOperator) await days().requireCrew(day, actorId, 'profile.edit');
  else if (!day) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that Crew Day.");
  if (day.status === 'cancelled') {
    await endAfterCallingOff(day);
    return day;
  }
  if (day.status === 'done') throw new CrewDayError(409, 'NOT_CANCELLABLE', 'This Crew Day is over.');
  const note = bookings().text(reason, 300);
  if (byOperator && !note) throw invalid('Say why, for the crew and the homes.', 'reason');
  const by = byOperator ? 'operator' : 'crew';
  const cancelled = await days().update(day, { status: 'cancelled', cancel_reason: note, cancelled_by: by, cancelled_by_user_id: actorId, cancelled_at: nowIso(), proposed_dates: null });
  await store.addEvent({ day: cancelled, actorUserId: actorId, actorRole: by, kind: 'day_cancelled', data: note ? { reason: note } : {}, visibleTo: 'both' });
  await endHomes(cancelled, by, byOperator ? 'operator' : 'crew_cancelled_day', note);
  if (byOperator) await notices.dayCancelledForCrew(cancelled).catch(() => {});
  return cancelled;
}

module.exports = { offerHome, deadlineFor, parseDates, proposeDates, proposeForHome, answerDate, endHomes, endAfterCallingOff, cancelDay };
