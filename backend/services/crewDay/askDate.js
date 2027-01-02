'use strict';

/**
 * A home that has reserved asks for another day (docs/product/crew-day/README.md). Its visit stays as it is, hold included,
 * until both have said yes.
 *
 *  - Kept as `proposal.date_ask` { id, state, dates, note, terms, asked_at, due_at, offer, count }. `terms` is what the home
 *    said yes to when it asked (./paymentYes.js): the sum, the card, and that it is held again. An app that showed no such sentence sends none, and the home is asked after.
 *  - The crew agrees to a day the home named: the visit moves at once, under exactly those terms (money.moveVisit).
 *  - Anything else becomes a question to the home (`state` 'offered'): other terms by now, a yes that is older than a day, a day
 *    or time it didn't name, or a card that was refused for the new date.
 *  - No answer, on either side: the ask ends and the visit stands. Silence never moves and never cancels anything.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const rules = require('./rules');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const store = require('./store');
const money = require('./money');
const cards = require('./cards');
const lengths = require('./lengths');
const pilot = require('./pilot');

const { CrewDayError } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const nowIso = () => new Date().toISOString();
const bookings = () => require('./bookings');
const notices = () => require('./notices');
const sameTime = () => require('./sameTime');
const TIMES = 3;
const AHEAD_DAYS = 21;
const ANSWER_HOURS = 48;
// As long as an offer stands: what somebody agreed to longer ago is asked again.
const YES_HOURS = 24;
const PARTS = { morning: 'morning', afternoon: 'afternoon', any: 'any time' };

const askOf = (b) => b.proposal?.date_ask || null;
/** Whether its date is the one it asked for itself. */
const movedByItself = (b) => askOf(b)?.state === 'answered' && askOf(b).offer?.date === b.service_date;
/** Both agreed, and the bank hasn't said yet that the first hold is gone: the visit stays where it is until then, and moves by itself. */
const moving = (b) => askOf(b)?.state === 'moving' && b.status === 'booked' && !b.started_at;
const live = (b) => ['open', 'offered'].includes(askOf(b)?.state) && b.status === 'booked' && !b.started_at;
const withAsk = (b, fields) => ({ ...(b.proposal || {}), date_ask: { ...askOf(b), ...fields } });
/** The crew agreed to a day, and its home can still say yes to it. */
const waitsForHome = (b, now = Date.now()) => live(b) && askOf(b).state === 'offered' && Date.parse(askOf(b).due_at) > now;
const timeOf = (one) => [one?.date, rules.hhmm(one?.window_start || ''), rules.hhmm(one?.window_end || '')].join(' ');
/** Whether that day is this very one, by date and hours. */
const offers = (b, to) => waitsForHome(b) && Boolean(to) && timeOf(askOf(b).offer) === timeOf(to);
const dayText = (date) => rules.formatDay(date);
const timeText = (d) => `${dayText(d.date)}, ${rules.formatWindow(d.window_start, d.window_end)}`;
const askedText = (dates) => dates.map((d) => `${dayText(d.date)}, ${PARTS[d.part]}`).join('; ');

/** 6 PM the evening before the visit: after that the route is made. */
const lastMoment = (b, day) => DateTime.fromISO(b.service_date, { zone: day.timezone }).minus({ days: 1 }).set({ hour: 18, minute: 0 });
/** What both sides wait for now ends at this time, or sooner at the last moment. */
const dueIn = (b, day, hours) => DateTime.min(DateTime.now().plus({ hours }), lastMoment(b, day)).toUTC().toISO();

/** After a hold is asked again the bank may show the earlier one beside it. */
const bothText = (earlier, next) => ` Your bank may show both for a few days: ${rules.formatReceipt(earlier + next)}.`;
/** The sentence beside a tap that lets the card be held for another date. With extra work held apart every hold goes for it, each named with its card. */
function cardText(b) {
  const old = require('./words').replaced(b);
  const next = `We'll hold ${rules.formatReceipt(b.price_cents)} on ${cards.label(b)}`;
  if (old) return `${next} before the new date, in place of the ${old.count > 1 ? 'holds' : 'hold'} of ${old.text}. Your bank may still show the old ${old.count > 1 ? 'holds' : 'hold'} for a while.`;
  return b.hold_state === 'placed' ? `${next} again before the new date.${bothText(rules.dueCents(b), b.price_cents)}` : `${next} before the new date.`;
}
const itemsOf = (b) => crypto.createHash('sha256').update(JSON.stringify((b.line_items || []).map((item) => [item.kind, item.id, item.label, item.price_cents]))).digest('hex').slice(0, 16);

/** Whether this visit can ask to move now. */
function mayAsk(b, day, now = DateTime.now()) {
  return b.status === 'booked' && Boolean(day.confirmed_at) && !require('./workTax').staysOnDate(b) && !b.started_at && !b.missed_at && !b.cant_get_in_at && b.hold_state !== 'failed' && b.problem_status !== 'open' && !rules.extraOpen(b)
    && !rules.stopped(b) && !live(b) && !moving(b) && !b.proposal?.letting_go && !b.proposal?.late_holds && !rules.betweenCards(b) && (askOf(b)?.count || 0) < TIMES && now < lastMoment(b, day);
}
/** What the page needs to ask: { until_text, first_date, last_date, card_text, total_cents, card_last4 } or null. */
function canAsk(b, day) {
  if (!mayAsk(b, day)) return null;
  const today = DateTime.fromISO(rules.todayIn(day.timezone));
  return { until_text: rules.formatDeadline(lastMoment(b, day).toUTC().toISO(), day.timezone), first_date: today.plus({ days: 1 }).toISODate(), last_date: today.plus({ days: AHEAD_DAYS }).toISODate(),
    ...(pilot.binds(day) ? { days: pilot.limitsOf(day).days, days_text: pilot.daysText(pilot.limitsOf(day)), hours_text: pilot.hoursText(today.toISODate(), day), hours: pilot.hours(day) } : {}), card_text: cardText(b), total_cents: b.price_cents, card_last4: b.card_last4 };
}

/** Why the home has to say yes again before its visit moves to `to`, or null. Never told to the crew. */
async function asksAgain(b, day, to) {
  const { why } = await require('./paymentYes').stillCovers(b, day, to);
  return !why ? null : why === 'over' ? 'too_old' : why !== 'changed' ? 'not_shown' : askOf(b).terms.payment_method_id !== b.payment_method_id ? 'card_changed' : 'changed';
}

function datesFrom(b, day, list) {
  if (!Array.isArray(list) || list.length < 1 || list.length > 3) throw invalid('Name one to three days.', 'dates');
  const today = DateTime.fromISO(rules.todayIn(day.timezone));
  const last = today.plus({ days: AHEAD_DAYS }).toISODate();
  const dates = list.map((d, i) => {
    const date = String(d?.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !DateTime.fromISO(date).isValid || date <= today.toISODate() || date > last) throw invalid(`Pick days in the next ${AHEAD_DAYS} days, after today.`, `dates.${i}.date`);
    if (date === b.service_date) throw invalid('That is the day you have. Name another one.', `dates.${i}.date`);
    const part = d.part ?? 'any';
    pilot.mayBeOn(day, date, `dates.${i}.date`);
    if (!Object.hasOwn(PARTS, part)) throw invalid('Say morning, afternoon or any time.', `dates.${i}.part`);
    return { date, part };
  }).sort((x, y) => x.date.localeCompare(y.date));
  if (new Set(dates.map((d) => d.date)).size !== dates.length) throw invalid('Name different days.', 'dates');
  return dates;
}
const noteFrom = (value) => {
  if (String(value ?? '').length > 300) throw invalid('Keep it to 300 characters.', 'note');
  return value ? rules.withoutContact(String(value)) : null;
};
const unchanged = (b) => (q) => money.asRead(b)(q.is('started_at', null));
/**
 * Every word on a request takes a turn of the visit, as a card does (./paymentYes.js): it raises `hold_attempts` by one and needs the old number. So of a yes, a no, taking it back, a new
 * offer and the clock only one is written on the visit as it was read, whatever the servers' clocks say.
 */
const write = (b, fields) => bookings().transition(b, ['booked'], { proposal: withAsk(b, { going: undefined, ...fields }), hold_attempts: (b.hold_attempts || 0) + 1 }, unchanged(b));
const event = (day, booking, actor, kind, data) => store.addEvent({ day, booking, ...actor, kind, data, visibleTo: 'both' });
const changedMeanwhile = () => new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
const over = () => new CrewDayError(409, 'ASK_CLOSED', 'This is over. The visit stays as it is.');
/** Whether its home may ask now, or why not. */
function mustAsk(b, day) {
  if (live(b)) throw new CrewDayError(409, 'ALREADY_ASKED', 'You already asked for another day. Take that back first.');
  if (require('./workTax').staysOnDate(b)) throw require('./workTax').cantMove('household');
  if (!mayAsk(b, day)) throw new CrewDayError(409, 'NOT_ASKABLE', (askOf(b)?.count || 0) >= TIMES ? 'You asked three times. Write to the crew instead.' : 'This visit can\'t move now. You can still cancel free, or write to the crew.');
}

/** POST /visits/:id/ask-date { dates: [{ date, part }], note?, yes? } */
async function ask(booking, day, who, body = {}) {
  mustAsk(booking, day);
  // Nobody could agree to it now.
  await require('./paidRoutes').mustNotBeStopped('household');
  const dates = datesFrom(booking, day, body.dates);
  for (const [i, { date }] of dates.entries()) await require('./pilotWeek').mayMoveTo(day, booking, date, `dates.${i}.date`); // eslint-disable-line no-restricted-syntax, no-await-in-loop -- three at most
  const paymentYes = require('./paymentYes');
  // Asked meanwhile from another device, or nothing to ask for any more: that is said, and not that a sum changed.
  const agreed = body.yes ? await paymentYes.take('date', { booking, day, who, body }).catch((err) => { if (err.now) mustAsk(err.now, day); throw err; }) : null;
  // From here on the visit as the yes found it, and once more whether it may ask.
  const visit = agreed?.booking || booking;
  mustAsk(visit, day);
  const asked = await write(visit, { id: crypto.randomUUID(), state: 'open', dates, note: noteFrom(body.note), terms: agreed && paymentYes.terms(agreed), asked_at: nowIso(), due_at: dueIn(visit, day, ANSWER_HOURS),
    offer: null, crew_note: null, count: (askOf(visit)?.count || 0) + 1 });
  await event(day, asked, { actorUserId: who.userId || null, actorRole: 'household' }, 'date_asked', { dates, note: askOf(asked).note });
  await notices().dateAsked(day, asked, askedText(dates)).catch(() => {});
  return asked;
}

const FULL = 'That time just filled up. Your visit stays as it is.';
const inPart = (part, start) => part === 'any' || (part === 'morning' ? start < '12:00' : start >= '12:00');
const minutesOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/**
 * What the crew's own calendar has then, by the clock of this street, or null. Homes of this same Crew Day that moved to that time may share it as long as
 * the crew's minutes for each home fit; when it never said how long a home takes, one at a time. `also`: who is on the way there; without it, those that have that time already.
 */
async function clash(day, to, also = null) {
  const { jobs } = await require('./days').jobsFor(day.business_user_id, to.date, day.timezone, also || await sameTime().there(day, to));
  const then = jobs.filter((job) => job.id !== day.id && job.start < to.window_end && job.end > to.window_start);
  const other = (await require('./teams').only(day, then)).find((job) => job.crew_day_id !== day.id);
  const own = then.filter((job) => job.crew_day_id === day.id);
  if (other || !own.length) return other || null;
  const homes = own.reduce((sum, job) => sum + job.homes, 1);
  const span = Math.max(...[to.window_end, ...own.map((job) => job.end)].map(minutesOf)) - Math.min(...[to.window_start, ...own.map((job) => job.start)].map(minutesOf));
  return day.minutes_per_home && homes * day.minutes_per_home <= span ? null : own[0];
}

/** Moves a visit that has its new time (./sameTime.js), or says why it couldn't: { moved } or { failure }. */
async function move(booking, day, to, { covered = null } = {}) {
  const { terms } = askOf(booking);
  const proposal = withAsk(booking, { state: 'answered', going: undefined, closed_at: nowIso() });
  const from = { date: booking.service_date, window_start: booking.window_start, window_end: booking.window_end };
  proposal.left_day = require('./moved').leaves(booking, day, to.date);
  const { booking: moved, failure } = await money.moveVisit(booking, day, { service_date: to.date, window_start: to.window_start, window_end: to.window_end, proposal, new_date_choice: null, eta_start: null, eta_end: null,
    gate_ready_at: null, reminder_sent_at: null, route_position: null }, { agreed: terms, covered });
  if (failure) return { failure, booking: moved };
  await event(day, moved, { actorRole: 'system' }, 'date_moved', { from, to });
  await require('./moved').placeOpened(day, moved);
  await notices().visitMoved(day, moved).catch(() => {});
  return { moved };
}
/** Both agreed at this tap: the visit takes that time, and then it moves. { moved } or { failure }: `taken` with the `job` the crew has then, `others` while others are at it. Then its question stands as it was. */
async function moveNow(booking, day, to, side, { note = askOf(booking).crew_note || null, terms = askOf(booking).terms } = {}) {
  await require('./paidRoutes').mustNotBeStopped(side);
  const asked = askOf(booking);
  // Agreed, and not moved yet. Until the evening before the visit it has, or two hours before the new time, whichever comes first.
  const until = DateTime.min(lastMoment(booking, day), rules.localInstant(to.date, to.window_start, day.timezone).minus({ hours: 2 }));
  const { booking: going, mark, taken, changed } = await sameTime().take(booking, day, to, { terms, crew_note: note, agreed_by: side, agreed_at: nowIso(), due_at: until.toUTC().toISO() });
  if (taken) return { failure: 'taken', job: taken };
  if (changed) return { failure: 'others' };
  try {
    const { moved, failure, booking: now } = await move(going, day, to);
    if (failure === 'bank') {
      const waits = await write(now, { state: 'moving', going: sameTime().left('has') });
      await event(day, waits, { actorRole: 'system' }, 'date_waits', { from: { date: booking.service_date, window_start: booking.window_start, window_end: booking.window_end }, to });
      if (side === 'crew') await notices().dateWaits(day, waits, timeText(to)).catch(() => {});
      return { moved: waits };
    }
    if (failure) await sameTime().giveBack(booking.id, mark, asked);
    return failure ? { failure } : { moved };
  } catch (err) {
    await sameTime().giveBack(booking.id, mark, asked).catch((later) => logger.warn('crewDay.move_left_to_clock', { bookingId: booking.id, error: later.message }));
    throw err;
  }
}
/** What became of it where another tap or the clock is at it this moment: the visit once it has moved or only its bank is waited for, or null when it stays. */
async function outcome(bookingId, id, { crew = false } = {}) {
  for (let looks = 20; ; looks -= 1) {
    /* eslint-disable no-await-in-loop -- a few seconds at most */
    const now = await bookings().loadBooking(bookingId);
    if (askOf(now)?.id !== id || !['answered', 'moving'].includes(askOf(now).state)) return null;
    if (!sameTime().atIt(now)) {
      // Its server broke off before the time was its own: the clock says what becomes of it.
      if (sameTime().looks(now)) throw changedMeanwhile();
      return now;
    }
    // The crew never reads that it was the card.
    if (!looks) throw crew ? changedMeanwhile() : money.busyNow();
    await new Promise((resolve) => { setTimeout(resolve, 150); });
    /* eslint-enable no-await-in-loop */
  }
}
const othersAtIt = () => new CrewDayError(409, 'CHANGED', 'Another visit is moving to that time right now, so nothing changed. Please try again in a moment.');

/** The crew's yes needs one more from the home. The visit stays where it is until then. */
async function offer(booking, day, to, { why, note = null }) {
  // Which card was refused: another one since then is no longer that one.
  const offered = await write(booking, { state: 'offered', offer: to, why, refused_card: why === 'card' ? booking.payment_method_id : null, crew_note: note, due_at: dueIn(booking, day, YES_HOURS) });
  await event(day, offered, { actorRole: 'crew' }, 'date_agreed', { to });
  await notices().dateOffered(day, offered, timeText(to)).catch(() => {});
  return offered;
}

/** POST /homes/:id/ask-date-answer { id, date, window_start, window_end, note? } or { id, no: true, note? } */
async function answerCrew(booking, day, userId, body = {}) {
  const asked = askOf(booking);
  if (!asked || asked.id !== body.id) throw over();
  // The same tap twice.
  if (['answered', 'moving'].includes(asked.state) && asked.offer?.date === body.date && !body.no) {
    const done = await outcome(booking.id, asked.id, { crew: true });
    if (done) return done;
    throw changedMeanwhile();
  }
  if (asked.state === 'refused' && body.no === true) return booking;
  if (asked.state !== 'open' || !live(booking) || Date.parse(asked.due_at) <= Date.now()) throw over();
  if (body.no === true) {
    const refused = await write(booking, { state: 'refused', by: 'crew', crew_note: noteFrom(body.note), closed_at: nowIso() });
    await event(day, refused, { actorUserId: userId, actorRole: 'crew' }, 'date_refused', { note: askOf(refused).crew_note });
    await notices().dateRefused(day, refused).catch(() => {});
    return refused;
  }
  // Extra work is agreed for the visit it was proposed at: that comes first.
  if (rules.extraOpen(booking)) throw new CrewDayError(409, 'EXTRA_OPEN', 'This home hasn\'t answered your extra work yet. Take that back or wait for the answer, then agree to a day.');
  // Also when the home still has to say yes to it: it couldn't.
  await require('./paidRoutes').mustNotBeStopped('crew');
  const [{ date, window_start: start, window_end: end }] = require('./changes').parseDates(day, { dates: [body] }, 1);
  const to = { date, window_start: start, window_end: end };
  if (!await require('./moved').hasPlace(day, booking, date)) throw new CrewDayError(409, 'TIME_TAKEN', `${dayText(date)} is full by now. Pick another day.`, { field: 'date' });
  pilot.mustFit(day, to, { field: 'date' });
  await require('./pilotWeek').mayMoveTo(day, booking, to.date, 'date');
  if (!await lengths.hasRoom(day, booking, to)) throw new CrewDayError(409, 'TIME_TAKEN', `There is no room left for this home on ${dayText(date)}. Pick another time.`, { field: 'window_start' });
  await require('./insured').mustToMove(day, to.date);
  await require('./calendars').mustRead(day, { checked: body.calendar_checked, userId });
  if (pilot.binds(day)) await require('./duty').mayMove(day, to.date);
  const taken = (job) => new CrewDayError(409, 'TIME_TAKEN', `You're busy ${dayText(date)}, ${job.time_text}. Pick another time.`, { field: 'window_start' });
  const busy = await clash(day, to);
  if (busy) throw taken(busy);
  const named = asked.dates.some((d) => d.date === date && inPart(d.part, start));
  const why = named ? await asksAgain(booking, day, to) : 'other_time';
  const note = noteFrom(body.note);
  // Those checks took a while. Whatever was written on the visit since makes the next write fail; its time may have passed all the same.
  if (Date.parse(asked.due_at) <= Date.now()) throw over();
  if (why) return offer(booking, day, to, { why, note });
  // The crew never reads that it was the card, also not when the bank gave no answer.
  const { moved, failure, job } = await moveNow(booking, day, to, 'crew', { note }).catch((err) => {
    const atStripe = /^Stripe/.test(err.type || '');
    if (atStripe) logger.error('crewDay.stripe_refused', { where: 'crew_agrees_to_date', bookingId: booking.id, error: err.message, type: err.type, code: err.code });
    throw atStripe || err.code === 'UNAVAILABLE' ? new CrewDayError(503, 'UNAVAILABLE', 'We couldn\'t finish this just now, so nothing changed. Please try again in a few minutes.') : err;
  });
  if (moved) return moved;
  // Another visit got that time in the same moment.
  if (failure === 'taken') throw taken(job);
  // Read again: another tap may have finished it meanwhile, or the home taken it back. Only a card that was refused is a question.
  const done = await outcome(booking.id, asked.id, { crew: true });
  if (done) return done;
  if (failure === 'others') throw othersAtIt();
  const now = await bookings().loadBooking(booking.id);
  if (failure === 'busy' || !live(now) || askOf(now).id !== asked.id || askOf(now).state !== 'open') throw changedMeanwhile();
  return offer(now, day, to, { why: 'card', note });
}

/** POST /visits/:id/ask-answer { id, answer: "yes" | "no", yes }: the home's word on a day the crew agreed to. */
async function answerHome(booking, day, who, body = {}) {
  const asked = askOf(booking);
  if (body.answer === 'yes' && ['answered', 'moving'].includes(asked.state)) {
    const done = await outcome(booking.id, asked.id);
    if (done) return done;
    throw changedMeanwhile();
  }
  if (body.answer === 'no' && asked.state === 'refused') return booking;
  if (asked.state !== 'offered' || !live(booking) || Date.parse(asked.due_at) <= Date.now()) throw over();
  if (body.answer === 'no') {
    const kept = await write(booking, { state: 'refused', by: 'household', closed_at: nowIso() });
    await event(day, kept, { actorUserId: who.userId || null, actorRole: 'household' }, 'date_kept', {});
    await notices().dateKept(day, kept).catch(() => {});
    return kept;
  }
  if (body.answer !== 'yes') throw invalid('Pick an answer.', 'answer');
  if (rules.extraOpen(booking)) throw new CrewDayError(409, 'EXTRA_OPEN', 'Answer the extra work first. Then you can move your visit.');
  if (!await require('./moved').hasPlace(day, booking, asked.offer.date)) throw new CrewDayError(409, 'TIME_TAKEN', FULL);
  pilot.mustFit(day, asked.offer);
  await require('./pilotWeek').mayMoveTo(day, booking, asked.offer.date, 'answer', { offered: true });
  if (!await lengths.hasRoom(day, booking, asked.offer)) throw new CrewDayError(409, 'TIME_TAKEN', FULL);
  if (pilot.binds(day)) await require('./duty').mayMove(day, asked.offer.date, 'household');
  const taken = () => new CrewDayError(409, 'TIME_TAKEN', 'The crew has something else at that time by now. Your visit stays as it is.');
  if (await clash(day, asked.offer)) throw taken();
  await require('./insured').mustStillReach(day, asked.offer.date, 'Your visit stays as it is.');
  // The last thing before anything moves: the yes to this very date, on record.
  const paymentYes = require('./paymentYes');
  // It is a yes to this very request, as it stands when the visit is read again: closed, replaced, moved to another time or out of time meanwhile, there is nothing to say yes to.
  const yes = await paymentYes.take('date', { booking, day, who, body, to: asked.offer }).catch(async (err) => {
    if (!err.now || (askOf(err.now)?.id === asked.id && offers(err.now, asked.offer))) throw err;
    const finished = await outcome(booking.id, asked.id);
    if (finished) return { finished };
    throw Object.assign(over(), { now: err.now });
  });
  if (yes.finished) return yes.finished;
  const { moved, failure } = await moveNow(yes.booking, day, asked.offer, 'household', { terms: paymentYes.terms(yes, asked.offer) });
  if (moved) return moved;
  if (failure === 'taken') throw taken();
  if (['busy', 'others'].includes(failure)) {
    const done = await outcome(booking.id, asked.id);
    if (done) return done;
    throw failure === 'others' ? othersAtIt() : changedMeanwhile();
  }
  throw new CrewDayError(402, 'CARD_DECLINED', `We couldn't hold ${rules.formatReceipt(booking.price_cents)} on ${cards.label(booking)} for the new day, so your visit stays on ${dayText(booking.service_date)}. Use another card and try again.`);
}

/** POST /visits/:id/ask-end { id }: the home takes it back, before or after the crew agreed. */
async function takeBack(booking, day, who, body = {}) {
  const asked = askOf(booking);
  if (asked?.id === body.id && asked.state === 'taken_back') return booking;
  if (!asked || asked.id !== body.id || !live(booking)) throw over();
  const back = await write(booking, { state: 'taken_back', closed_at: nowIso() });
  await event(day, back, { actorUserId: who.userId || null, actorRole: 'household' }, 'date_ask_ended', { by: 'household' });
  return back;
}

/** The clock: nobody answered in time. The visit stands, and both are told. */
/** The bank stayed silent too long, or the new time can't be had any more: the visit stays as it is. Its hold is looked after by ./money.js. */
async function endWaiting(booking, day) {
  const ended = await write(booking, { state: 'ended', by: 'bank', closed_at: nowIso() });
  await event(day, ended, { actorRole: 'system' }, 'date_ask_ended', { by: 'bank' });
  await notices().dateAskEnded(day, ended, 'bank').catch(() => {});
}
/**
 * The clock's, before any card is held: visits whose hold is being let go. One that both agreed to move does so once the bank has answered; any other
 * is free for a hold for the day it has. Answers { moves_finished, moves_waiting, moves_ended }.
 */
async function finishMoves() {
  const result = { moves_finished: 0, moves_waiting: 0, moves_ended: 0 };
  const rows = await require('./clock').everyRow(() => supabaseAdmin.from('CrewDayBooking').select('*')
    // A hold that was lost is asked about whatever became of its visit.
    .or(`and(status.in.(${rules.ON_ROUTE.join(',')}),or(proposal->date_ask->>state.eq.moving,proposal->letting_go.not.is.null)),proposal->letting_go->lost.not.is.null,proposal->late_holds.not.is.null`), 'moves_waiting');
  const days = await store.daysById(rows.map((b) => b.crew_day_id));
  for (const booking of rows) {
    /* eslint-disable no-await-in-loop -- a few, each with its own bank call */
    const day = days.get(String(booking.crew_day_id));
    try {
      if (!moving(booking) || !rules.ON_ROUTE.includes(booking.status)) {
        // Only that the old hold is gone. Whether and when the day it has needs a new one, money.runHolds knows, right after this.
        const free = await money.letGoForSure(booking);
        if (free?.gone) result.moves_finished += 1; else result.moves_waiting += 1;
        continue; // eslint-disable-line no-continue
      }
      const { offer: to, agreed_by: side, crew_note: note, due_at: until } = askOf(booking);
      // The tap that agreed to it is still at it.
      if (sameTime().atIt(booking)) {
        result.moves_waiting += 1;
        continue; // eslint-disable-line no-continue
      }
      let going = booking;
      let lost = Date.parse(until) <= Date.now() || day.status !== 'open';
      if (!lost && sameTime().has(booking)) lost = Boolean(await clash(day, to, []));
      else if (!lost) {
        // Its server broke off before the time was its own, or it is from before times were taken: now it is taken, or it is somebody else's.
        const got = await sameTime().take(booking, day, to, {}, { clock: true });
        if (got.changed) {
          result.moves_waiting += 1;
          continue; // eslint-disable-line no-continue
        }
        [going, lost] = [got.booking, Boolean(got.taken)];
      }
      if (lost) {
        await endWaiting(going, day);
        result.moves_ended += 1;
        continue; // eslint-disable-line no-continue
      }
      // Homes of this day took the minutes there meanwhile.
      if (!await lengths.hasRoom(day, booking, to)) {
        await endWaiting(booking, day);
        result.moves_ended += 1;
        continue; // eslint-disable-line no-continue
      }
      // The crew's insurance reached that day when both agreed. While nobody can say so any more nothing moves; when its time is over the visit stays where it is.
      if (!await require('./insured').reaches(day, to.date)) {
        result.moves_waiting += 1;
        continue; // eslint-disable-line no-continue
      }
      // The day's last place went meanwhile.
      if (!await require('./moved').hasPlace(day, booking, to.date)) {
        await endWaiting(await bookings().loadBooking(booking.id), day);
        result.moves_ended += 1;
        continue; // eslint-disable-line no-continue
      }
      // Its home said yes before its bank was asked, perhaps a day ago: does that yes still cover the sum, the card and the date?
      await require('./paidRoutes').mustNotBeStopped(side);
      const { failure } = await move(going, day, to, { covered: async (now) => !await asksAgain(now, day, to) });
      if (!failure) result.moves_finished += 1;
      else if (['bank', 'busy'].includes(failure)) result.moves_waiting += 1;
      else {
        // Its card was refused for the new time, or its yes is too old by now. It is asked once, not at every run: the home says yes anew, with this card or another, or keeps its visit as it is.
        const now = await bookings().loadBooking(booking.id);
        if (moving(now) && DateTime.now() < lastMoment(now, day)) await offer(now, day, to, { why: failure === 'yes' ? await asksAgain(now, day, to) || 'changed' : 'card', note });
        else if (moving(now)) await endWaiting(now, day);
        result.moves_ended += 1;
      }
    } catch (err) {
      result.moves_waiting += 1;
      logger.warn('crewDay.move_later', { bookingId: booking.id, error: err.message });
    }
    /* eslint-enable no-await-in-loop */
  }
  return result;
}
async function endUnanswered(booking, day) {
  const asked = askOf(booking);
  const ended = await write(booking, { state: 'ended', closed_at: nowIso() });
  await event(day, ended, { actorRole: 'system' }, 'date_ask_ended', { by: 'time', waited_for: asked.state === 'open' ? 'crew' : 'household' });
  await notices().dateAskEnded(day, ended, asked.state === 'open' ? 'crew' : 'household').catch(() => {});
  return true;
}

// ── What each side reads ───────────────────────────────────────

const act = (key, label, style = 'secondary') => ({ key, label, style });
const WHY = {
  other_time: 'It isn\'t a time you named, so you decide.', changed: 'Something changed since you asked, so please check it once more.', card_changed: 'Your card changed since you asked, so please check it once more.',
  too_old: 'You asked more than a day ago, so please check it once more.', not_shown: 'Please check it once more.', card: 'Your card couldn\'t be held for the new day. Try again, or use another card.', card_saved: 'Your new card is saved. It\'s held for the new day once you say yes.',
};

/** The ask as one side reads it, in the shape of every ask (./asks.js), or null. */
function view(b, day, side, { crewName = 'The crew', works = true } = {}) {
  const asked = askOf(b);
  if (!asked || !rules.COMMITTED.includes(b.status)) return null;
  const home = side === 'household';
  // Over from its last moment on, and not only once the clock has come by.
  const state = live(b) && Date.parse(asked.due_at) > Date.now() ? asked.state : ['open', 'offered'].includes(asked.state) ? 'ended' : asked.state;
  const due = rules.formatDeadline(asked.due_at, day.timezone);
  const stays = `${home ? 'Your' : 'Its'} ${DateTime.fromISO(b.service_date).toFormat('cccc')} visit stays as it is until ${home ? 'they agree' : 'you agree'}.`;
  const base = { id: asked.id, kind: 'date', by: 'household', state, note: asked.note, crew_note: asked.crew_note || null, dates: asked.dates.map((d) => ({ ...d, date_text: rules.formatDay(d.date, { long: true }), part_text: PARTS[d.part] })),
    offer: state === 'offered' ? { ...asked.offer, text: timeText(asked.offer) } : null, card: null, answer_text: null, ends_text: null, text: null, actions: [] };
  if (state === 'open') {
    return home ? { ...base, title: `You asked ${crewName} for another day`, text: stays, ends_text: `They answer by ${due}.`, actions: [act('end', 'Take it back', 'quiet')] }
      : { ...base, title: 'This home asks for another day', text: stays, ends_text: `Answer by ${due}. Without an answer the visit stays.`, actions: works ? [act('agree_date', 'Agree to a day', 'primary'), act('no', 'I can\'t, keep the visit')] : [] };
  }
  if (state === 'offered') {
    const why = asked.why === 'card' && asked.refused_card && asked.refused_card !== b.payment_method_id ? 'card_saved' : asked.why;
    return home ? { ...base, title: `${crewName} can come ${timeText(asked.offer)}`, text: `${WHY[why] || WHY.changed} Until you say yes, your ${DateTime.fromISO(b.service_date).toFormat('cccc')} visit stays as it is.`, ends_text: `Answer by ${due}.`,
      // The card on file couldn't be held for that day: the page offers another one at once.
      needs_card: why === 'card', card: { total_cents: b.price_cents, card_last4: b.card_last4, text: cardText(b) }, actions: [act('yes', `Move my visit to ${dayText(asked.offer.date)}`, 'primary'), act('no', `Keep ${dayText(b.service_date)}`)] }
      : { ...base, title: `You agreed to ${timeText(asked.offer)}`, text: `The home has to say yes. Until then its visit stays on ${dayText(b.service_date)}.`, ends_text: `It answers by ${due}.` };
  }
  if (state === 'moving') {
    const on = `${home ? 'your' : 'its'} visit stays on ${dayText(b.service_date)}`;
    const now = sameTime().atIt(b) || sameTime().looks(b);
    return { ...base, offer: { ...asked.offer, text: timeText(asked.offer) }, title: home ? `Your visit moves to ${timeText(asked.offer)}` : `You agreed to ${timeText(asked.offer)}`,
      text: now ? `We're moving it right now. Until that's done, ${on}.` : home ? `Your bank hasn't confirmed yet that the first hold is gone. Until it does, ${on}, and we don't hold a second amount. Then it moves by itself, and we tell you. You don't have to do anything.` : `We're still finishing this. Until then ${on}. We tell you as soon as it has moved.`,
      ends_text: `If it isn't done by ${due}, the visit stays as it is.` };
  }
  const answers = { answered: `The visit moved to ${dayText(asked.offer?.date || b.service_date)}.`, taken_back: home ? 'You took it back. Your visit stays as it is.' : 'It took this back. The visit stays as it is.', ended: asked.by === 'bank' ? `We couldn't finish this in time. ${home ? 'Your' : 'The'} visit stays as it is.` : 'Nobody answered in time. The visit stays as it is.',
    refused: asked.by === 'household' ? (home ? 'You kept your visit as it is.' : 'It keeps the visit as it is.') : home ? `${crewName} can't come then. Your visit stays as it is.` : 'You said no. The visit stays as it is.' };
  return { ...base, title: home ? 'You asked for another day' : 'This home asked for another day', answer_text: answers[state] };
}

module.exports = { clash, itemsOf, inPart, offers, mayAsk, YES_HOURS, finishMoves, moving, movedByItself, ask, answerCrew, answerHome, takeBack, endUnanswered, canAsk, view, askOf, live, askedText, timeText, bothText, waiting: live };
