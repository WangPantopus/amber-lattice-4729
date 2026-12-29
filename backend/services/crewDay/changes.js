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
const blockService = require('../blockService');
const rules = require('./rules');
const store = require('./store');
const money = require('./money');
const notices = require('./notices');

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
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !DateTime.fromISO(date).isValid || date <= today || date > last) {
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

/** One home is offered new dates; its hold for the old one is let go. Null when it changed meanwhile. */
async function offerHome(day, given, proposal) {
  let booking = given;
  let moved = null;
  for (let attempt = 0; !moved && attempt < 3; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only after something else changed the home, a stop above all */
    if (attempt) booking = await bookings().loadBooking(given.id);
    const { kept, closed = {} } = caseMoves(booking);
    try {
      moved = await bookings().transition(booking, ['booked', 'new_dates', 'on_the_way'], { status: 'new_dates', proposal: { ...proposal, ...kept }, ...closed, new_date_choice: null, eta_start: null, eta_end: null,
        gate_ready_at: null, reminder_sent_at: null, route_position: null }, (q) => q.is('started_at', null).eq('updated_at', booking.updated_at));
    } catch (err) {
      if (err.code === 'CHANGED' && attempt < 2) continue;
      logger.warn('crewDay.home_not_offered_dates', { bookingId: booking.id, error: err.message });
      return null;
    }
    /* eslint-enable no-await-in-loop */
  }
  if (!moved) return null;
  await money.letGo(moved);
  await store.addEvent({ day, booking: moved, actorRole: 'crew', kind: 'dates_offered', data: { id: proposal.id, reason: proposal.reason, dates: proposal.dates, deadline_at: proposal.deadline_at, note: proposal.note }, visibleTo: 'both' });
  await notices.newDates(day, moved).catch(() => {});
  return moved;
}

const proposalOf = (day, dates, body, reason) => ({ id: crypto.randomUUID(), reason, dates, deadline_at: deadlineFor(day, dates, body.deadline_at),
  note: bookings().text(body.note, 300), sent_at: nowIso() });

/**
 * POST /:id/propose-dates { dates (2–3, or the day's own rain date alone), deadline_at?, note? }: rain. The rain date was never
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
  if (alone) {
    const [clash] = await days().rainClashes(day);
    if (clash) throw new CrewDayError(409, 'RAIN_DATE_TAKEN', `You're busy ${rules.formatDay(rain.date)}, ${clash.time_text}. Pick another time.`);
  }
  const asked = alone ? { ...body, dates: [{ window_start: rain.window_start, window_end: rain.window_end, ...body.dates[0] }] } : body;
  const proposal = proposalOf(day, parseDates(day, asked, alone ? 1 : 2), body, 'rain');
  const homes = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => ['booked', 'new_dates', 'on_the_way'].includes(b.status) && !b.started_at);
  if (!homes.length) throw new CrewDayError(409, 'NO_HOMES', 'No reserved home is waiting for this visit.');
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
  const moved = await offerHome(day, booking, proposalOf(day, parseDates(day, body, 1), body, reason));
  if (!moved) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  return moved;
}

/** POST /bookings/:id/new-date { proposal_id, choice: a date or "cancel" } */
async function answerDate(bookingId, who, body = {}) {
  const { booking, day } = await bookings().householdBooking(bookingId, who);
  const { proposal } = booking;
  if (booking.new_date_choice?.proposal_id === body.proposal_id && booking.new_date_choice?.date === body.choice) return booking;
  if (booking.status !== 'new_dates' || !proposal) throw new CrewDayError(409, 'NO_PROPOSAL', 'There are no new dates to answer.');
  if (body.proposal_id !== proposal.id) throw new CrewDayError(409, 'CHANGED', 'The crew changed the dates. Refresh and pick again.');
  if (Date.now() >= Date.parse(proposal.deadline_at)) throw new CrewDayError(409, 'DEADLINE_PASSED', 'The time to pick a new date has passed. Nothing was charged.');
  const answer = { proposal_id: proposal.id, date: body.choice, answered_at: nowIso() };
  if (body.choice === 'cancel') {
    const left = await bookings().end(day, booking, { by: 'household', reason: 'new_dates_declined', actorUserId: who.userId, fields: { new_date_choice: answer },
      guard: (q) => q.eq('proposal->>id', proposal.id) });
    await notices.dateAnswered(day, left).catch(() => {});
    return left;
  }
  const pick = proposal.dates.find((d) => d.date === body.choice);
  if (!pick) throw invalid('Pick one of the dates, or cancel free.', 'choice');
  const updated = await bookings().transition(booking, ['new_dates'], { status: 'booked', service_date: pick.date, window_start: pick.window_start, window_end: pick.window_end,
    new_date_choice: answer, reminder_sent_at: null, route_position: null, missed_at: null, cant_get_in_at: null }, (q) => q.eq('proposal->>id', proposal.id));
  await store.addEvent({ day, booking: updated, actorUserId: who.userId, actorRole: 'household', kind: 'date_picked', data: { id: proposal.id, ...pick }, visibleTo: 'both' });
  await notices.dateAnswered(day, updated).catch(() => {});
  // A date within two days is held for now, as at any reservation.
  if (rules.hoursUntil(pick.date, pick.window_start, day.timezone) <= rules.HOLD_WITHIN_HOURS) return (await money.placeHold(updated, day).catch(() => null)) || updated;
  return updated;
}

/** Every home that hasn't been worked on ends free; one whose work began or is done stays as it is. */
async function endHomes(day, by, reason, note = null) {
  const homes = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => rules.LEAVABLE.includes(b.status) && !b.started_at);
  let ended = 0;
  for (const home of homes) {
    /* eslint-disable no-await-in-loop -- at most a few dozen, each with its own hold */
    try {
      const done = await bookings().end(day, home, { by, reason, note, guard: (q) => q.is('started_at', null) });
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

/** Accounts this crew served within this day's area in the last 400 days and hasn't told of this day, the latest first. */
async function pastCustomers(day) {
  const { data: rows, error } = await supabaseAdmin.from('CrewDayBooking').select('household_user_id, latitude, longitude, service_date, day:crew_day_id!inner(business_user_id)')
    .eq('day.business_user_id', day.business_user_id).neq('crew_day_id', day.id).eq('status', 'paid')
    .not('household_user_id', 'is', null).gte('service_date', DateTime.now().minus({ days: 400 }).toISODate()).order('service_date', { ascending: false });
  if (error) throw store.unavailable('past_customers', error);
  const { data: sent } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('crew_day_id', day.id).eq('kind', 'invited_past');
  const here = new Set([...(await store.bookingsByDay([day.id])).get(String(day.id)).map((b) => b.household_user_id), ...(sent || []).flatMap((e) => e.data?.household_user_ids || [])].map(String));
  const seen = new Map();
  for (const row of rows || []) {
    const id = String(row.household_user_id);
    if (!here.has(id) && !seen.has(id) && rules.inArea(day, row)) seen.set(id, row);
  }
  return [...seen.values()];
}

/** POST /:id/invite-past: each past customer near here is told once. */
async function invitePast(dayId, userId) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await days().requireCrew(day, userId, 'profile.edit');
  if (!bookings().isTaking(day)) throw new CrewDayError(409, 'DAY_NOT_OPEN', 'Invite past customers while the Crew Day is open.');
  const invited = [];
  for (const past of await pastCustomers(day)) {
    const id = String(past.household_user_id);
    if (await blockService.isBlocked(id, day.business_user_id)) continue; // eslint-disable-line no-await-in-loop
    await notices.invite(day, id).catch(() => {}); // eslint-disable-line no-await-in-loop
    invited.push(id);
  }
  if (invited.length) await store.addEvent({ day, actorUserId: userId, actorRole: 'crew', kind: 'invited_past', data: { household_user_ids: invited, count: invited.length }, visibleTo: 'operator' });
  return { invited: invited.length };
}

module.exports = { parseDates, proposeDates, proposeForHome, answerDate, endHomes, endAfterCallingOff, cancelDay, pastCustomers, invitePast };
