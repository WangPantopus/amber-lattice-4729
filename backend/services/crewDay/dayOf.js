'use strict';

/**
 * The visit itself: the route and its order, "On our way", running late, a gate that is ready or locked, starting the
 * work, and reporting it done with photos and a summary, which opens the household's 24 hours of review.
 *
 * A missed tap on Start is no missed visit. The work can be reported until midnight as usual; a report that comes later, with
 * no start on record, is kept whole and looked at by a person: nothing is charged by itself (./cases.js, `late`).
 *
 * A home is on the active route only while its card holds its total. One whose card needs attention is listed apart.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const { notOnRouteYet } = require('./sure');
const store = require('./store');
const days = require('./days');
const bookings = require('./bookings');
const money = require('./money');
const notices = require('./notices');
const photos = require('./photos');
const photoGone = require('./photoGone');

const { CrewDayError, ON_ROUTE } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const nowIso = () => new Date().toISOString();

async function startDay(day) {
  if (day.status !== 'open') return;
  const { data, error } = await supabaseAdmin.from('CrewDay').update({ status: 'in_progress', started_at: nowIso(), updated_at: nowIso() }).eq('id', day.id).eq('status', 'open')
    .select('id').maybeSingle();
  // The visit itself is written already, and its home has to hear of it. The next step on the route tries this again.
  if (error) logger.error('crewDay.day_not_started', { crewDayId: day.id, error: error.message });
  if (data) await store.addEvent({ day, actorRole: 'system', kind: 'day_started', visibleTo: 'crew' });
}

/** POST /:id/route/order { booking_ids }: the crew's order for the homes on one date. */
async function order(dayId, userId, body = {}) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await days.requireRoute(day, userId);
  const ids = Array.isArray(body.booking_ids) ? [...new Set(body.booking_ids.map(String))] : [];
  if (!ids.length || ids.length > rules.CAPACITY.max) throw invalid('Send the homes in their new order.', 'booking_ids');
  const homes = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => ids.includes(b.id) && !rules.asking(b));
  if (homes.length !== ids.length || new Set(homes.map((b) => b.service_date)).size !== 1) throw invalid('The order has to list homes on one date of this Crew Day.', 'booking_ids');
  for (const [position, id] of ids.entries()) {
    // eslint-disable-next-line no-await-in-loop -- at most eight homes
    const { error } = await supabaseAdmin.from('CrewDayBooking').update({ route_position: position + 1, updated_at: nowIso() }).eq('id', id);
    if (error) throw store.unavailable('route_order', error);
  }
  return homes[0].service_date;
}

/** The payment company refused a step in the crew's own tap: the crew reads what it reads of every card that doesn't hold, and the log keeps the rest. */
const atStripe = (booking) => (err) => {
  if (!/^Stripe/.test(err?.type || '')) throw err;
  logger.error('crewDay.stripe_refused', { where: 'on_its_day', bookingId: booking.id, error: err.message, type: err.type, code: err.code });
  throw notOnRouteYet(booking);
};
/**
 * The home, on its own day, with its card holding: what every step of a visit needs first. `late`: work that was started can
 * be reported after midnight too.
 */
async function onItsDay(bookingId, userId, { late = false } = {}) {
  const read = await bookings.crewBooking(bookingId, userId);
  const { day } = read;
  let { booking } = read;
  if (!ON_ROUTE.includes(booking.status)) {
    throw new CrewDayError(409, 'NOT_ON_ROUTE', booking.status === 'new_dates' ? 'This home is picking a new date.' : "This home isn't waiting for the crew.");
  }
  if (rules.stopped(booking)) throw new CrewDayError(409, 'STOPPED', 'Work is stopped at this home. Go on first, or agree with the household on what was done.');
  const today = rules.todayIn(day.timezone);
  if (booking.service_date !== today && !(late && booking.started_at && booking.service_date < today)) throw new CrewDayError(409, 'NOT_TODAY', `This home is on ${rules.formatDay(booking.service_date)}.`);
  if (!day.confirmed_at) throw new CrewDayError(409, 'NOT_CONFIRMED', 'Confirm the day first.');
  // A hold that is being let go is none: the bank is asked once more, and then the card that takes its place. Work that began goes on.
  if (booking.proposal?.letting_go && !booking.started_at) {
    const free = booking.proposal.date_ask?.state === 'moving' ? null : await money.letGoForSure(booking);
    if (!free?.gone) throw notOnRouteYet(free?.booking || booking);
    ({ booking } = free);
  }
  // Our own word for the hold is looked at once more beside its payment, before a crew drives there. No bank is asked for it.
  if (!booking.started_at && (await money.heldByNothing([booking])).length) booking = await money.correctHold(booking);
  if (booking.proposal?.letting_go && !booking.started_at) throw notOnRouteYet(booking);
  const held = money.covers(booking, day) ? booking : await money.placeHold(booking, day).catch((err) => {
    // Work that began is reported all the same when nobody can say anything about its card right now.
    if (!booking.started_at) return atStripe(booking)(err);
    logger.warn('crewDay.hold_unread_at_work', { bookingId: booking.id, error: err.message });
    return booking;
  });
  // It ran out, which only this very tap found, and the bank hasn't answered yet.
  if (held.proposal?.letting_go && !held.started_at) throw notOnRouteYet(held);
  // One answer, whatever is missing: that stays between the home and Pantopus. Work that began is finished and reported, and only its payment waits (./money.js, placeHold).
  if (held.hold_state !== 'placed' && !held.started_at) throw notOnRouteYet(held);
  return { booking: held, day };
}

function etaInstant(value, field) {
  const at = DateTime.fromISO(String(value || ''));
  if (!at.isValid) throw invalid('Pick when you expect to arrive.', field);
  return at.toUTC();
}

/** So much too early a crew waits at the door. More of it is another time, and the home is asked. */
const EARLY_MINUTES = 15;
/** POST /bookings/:id/on-the-way { eta_start, eta_end }: tells the household; a later call moves the time. */
async function onTheWay(bookingId, userId, body = {}) {
  const { booking: read, day } = await onItsDay(bookingId, userId);
  let booking = read;
  let start = etaInstant(body.eta_start, 'eta_start');
  let end = etaInstant(body.eta_end, 'eta_end');
  if (end <= start || end.diff(start, 'hours').hours > 4) throw invalid('Give a window of up to four hours.', 'eta_end');
  if (rules.skipped(booking)) throw new CrewDayError(409, 'ACCESS_NEEDED', 'You skipped this home. Say that there is a way in first.');
  if (start.setZone(day.timezone).toISODate() !== booking.service_date) {
    throw new CrewDayError(409, 'OUTSIDE_WINDOW', 'That is another date than the one this home agreed to. Offer it another day. It moves when it says yes.', { field: 'eta_start', kind: 'date', asked_until_text: null, next: 'new_time' });
  }
  // On a pilot day nothing later or earlier than it agreed to is said for a home: it is asked first (./late.js).
  const bound = require('./pilot').binds(day);
  if (bound && start >= rules.localInstant(booking.service_date, booking.window_end, day.timezone)) return require('./late').outsideOnTheWay(booking, day, userId, start, end);
  const agreed = rules.localInstant(booking.service_date, booking.window_start, day.timezone);
  if (bound && start < agreed) {
    if (agreed.diff(start, 'minutes').minutes > EARLY_MINUTES) return require('./late').earlyOnTheWay(booking, day, userId, start, end);
    // A few minutes early it waits: the home is told the time it agreed to.
    [start, end] = [agreed, agreed.plus(end.diff(start))];
  }
  const moved = booking.status === 'on_the_way';
  if (!moved) mustHaveCover(booking, day);
  if (!moved) booking = await require('./bankCheck').mustStand(booking);
  if (!moved && booking.started_at) return booking;
  const updated = await bookings.transition(booking, ON_ROUTE, { status: 'on_the_way', eta_start: start.toISO(), eta_end: end.toISO(), eta_updated_at: nowIso(),
    ...(bound && (booking.proposal?.cant_reach || booking.proposal?.late_ask) ? { proposal: require('./late').inTime(booking) } : {}) }, (q) => holdStays(bound && (booking.proposal?.cant_reach || booking.proposal?.late_ask) ? asRead(booking)(q) : q));
  await startDay(day);
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: moved ? 'eta_changed' : 'on_the_way',
    data: { eta_start: updated.eta_start, eta_end: updated.eta_end }, visibleTo: 'both' });
  await (moved ? notices.etaChanged(day, updated) : notices.onTheWay(day, updated)).catch(() => {});
  return updated;
}

// After every home, also those nobody has put in order yet (reads.byRoute), until the crew orders its route again.
const LAST = 2000000;
/** What the day itself says about a home (we're here, skipped, a way in again), beside anything else kept there. */
const onRoute = (booking, fields) => ({ proposal: { ...(booking.proposal || {}), route: { ...(booking.proposal?.route || {}), ...fields } } });
const asRead = (booking) => (q) => q.eq('updated_at', booking.updated_at);
// Asked in the write itself: a stop sent in the same moment always wins over starting and finishing.
const notStopped = (q) => q.is('proposal->stop', null);
// The same for a card or a date that is changed in the same moment: nobody sets off or begins on a hold that is being let go.
const holdStays = (q) => q.is('proposal->letting_go', null);
function notStarted(booking) {
  if (booking.started_at) throw new CrewDayError(409, 'ALREADY_STARTED', 'The work has already started here.');
}

/** POST /homes/:id/here: the crew stands outside. The household hears once. */
async function here(bookingId, userId) {
  const { booking, day } = await onItsDay(bookingId, userId);
  notStarted(booking);
  if (rules.skipped(booking)) throw new CrewDayError(409, 'ACCESS_NEEDED', 'You skipped this home. Say that there is a way in first.');
  if (booking.proposal?.route?.here_at) return booking;
  const updated = await bookings.transition(booking, ON_ROUTE, { status: 'on_the_way', ...onRoute(booking, { here_at: nowIso() }) }, asRead(booking));
  await startDay(day);
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'crew_here', visibleTo: 'both' });
  await notices.crewHere(day, updated).catch(() => {});
  return updated;
}

/**
 * POST /homes/:id/skip: not now. The home goes to the end of today's route with no arrival time, and its card hold stays.
 * Starting waits until somebody has a way in.
 */
async function skip(bookingId, userId) {
  const { booking, day } = await onItsDay(bookingId, userId);
  notStarted(booking);
  if (rules.skipped(booking)) return booking;
  const updated = await bookings.transition(booking, ON_ROUTE, { status: 'booked', eta_start: null, eta_end: null, gate_ready_at: null, route_position: LAST,
    ...onRoute(booking, { skipped_at: nowIso(), restored_at: null, here_at: null }) }, asRead(booking));
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'visit_skipped', visibleTo: 'both' });
  await notices.skipped(day, updated).catch(() => {});
  return updated;
}

/** POST /homes/:id/access-restored: there is a way in. Only while the time left still fits this home and the ones before it. */
async function accessRestored(bookingId, userId) {
  const { booking, day } = await onItsDay(bookingId, userId);
  notStarted(booking);
  if (!rules.skipped(booking) && !booking.cant_get_in_at) return booking;
  if (await require('./extras').spareMinutes(booking, day, 0) < 0) {
    throw new CrewDayError(409, 'NO_TIME', 'There isn\'t enough time left today for this home and the others on your route. Offer it another time.');
  }
  const updated = await bookings.transition(booking, ON_ROUTE, { cant_get_in_at: null, ...onRoute(booking, { restored_at: nowIso() }) }, asRead(booking));
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'access_restored', visibleTo: 'both' });
  return updated;
}

/** POST /bookings/:id/start: the crew begins. From here the visit can't be cancelled free. */
/** Nobody at Pantopus is there any more: what has begun is finished, and nothing else begins (./duty.js). Reporting work is always possible. */
function mustHaveCover(booking, day) {
  if (booking.started_at || require('./pilot').mayBegin(day, booking.service_date)) return;
  throw new CrewDayError(409, 'NEEDS_DUTY', 'Nobody at Pantopus is on duty right now, so this visit can\'t start yet. We are looking for somebody. Finish what you have begun.');
}
async function startWork(bookingId, userId) {
  const { booking: read, day } = await onItsDay(bookingId, userId);
  if (read.started_at) return read;
  mustHaveCover(read, day);
  if (rules.skipped(read)) throw new CrewDayError(409, 'ACCESS_NEEDED', 'You skipped this home. Say that there is a way in first.');
  const booking = await require('./bankCheck').mustStand(read);
  if (booking.started_at) return booking;
  const updated = await bookings.transition(booking, ON_ROUTE, { status: 'on_the_way', started_at: nowIso(), cant_get_in_at: null }, (q) => holdStays(notStopped(q)).is('started_at', null)).catch(async (err) => {
    const now = err.code === 'CHANGED' ? await bookings.loadBooking(bookingId) : null;
    if (now?.started_at) return null;
    throw err;
  });
  // Another tap was first: begun once, told once.
  if (!updated) return bookings.loadBooking(bookingId);
  await startDay(day);
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'work_started', visibleTo: 'both' });
  return updated;
}

/** POST /:id/running-late { minutes, date, client_request_id? }: every home still waiting that date moves back and is told. With the app's own number, once however often it's sent. */
async function runningLate(dayId, userId, body = {}) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await days.requireRoute(day, userId);
  const minutes = Number(body.minutes);
  if (![15, 30, 60, 90].includes(minutes)) throw invalid('Pick 15, 30, 60 or 90 minutes.', 'minutes');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '')) ? String(body.date) : rules.todayIn(day.timezone);
  const { data: rows, error } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('crew_day_id', day.id)
    .eq('service_date', date).in('status', ON_ROUTE).is('started_at', null);
  if (error) throw store.unavailable('running_late', error);
  const press = store.pressOf(body);
  const planner = (await days.crewAccess(day.business_user_id, userId, 'profile.edit')).hasAccess;
  if (require('./pilot').binds(day)) return require('./late').runningLate(day, rows || [], { userId, minutes, date, press, planner });
  const move = (mark = null, since = null) => moveBack(day, (rows || []).filter((b) => !since || Date.parse(b.created_at) <= since), { userId, minutes, date, mark, planner });
  return press ? require('./late').once(day, date, minutes, userId, move, { press, near: false }) : move();
}

/** `mark`: the press, when the app gave it a number. It is written on the visit with the new time, so the same press never moves a home twice and its repeat finishes what a stopped server left. */
async function moveBack(day, rows, { userId, minutes, date, mark, planner }) {
  const did = (b) => Boolean(mark) && b.proposal?.late_press?.id === mark;
  const tell = async (b) => {
    const first = await store.addEvent({ id: mark && store.idOfPress(mark, b.id), day, booking: b, actorUserId: userId, actorRole: 'crew', kind: 'eta_changed', data: { minutes, window_start: b.window_start, window_end: b.window_end }, visibleTo: 'both' });
    if (first) await notices.etaChanged(day, b).catch(() => {});
  };
  const shift = (time) => DateTime.fromISO(`${date}T${rules.hhmm(time)}`).plus({ minutes });
  if (rows.some((b) => !did(b) && shift(b.window_end).toISODate() !== date)) {
    throw new CrewDayError(409, 'TOO_LATE', 'That would run past midnight. Message the households instead.');
  }
  const moved = [];
  let missed = 0;
  const moveOne = async (b) => {
    const fields = { ...(mark ? { proposal: { ...b.proposal, late_press: { id: mark, kind: 'told' } } } : {}), window_start: shift(b.window_start).toFormat('HH:mm'), window_end: shift(b.window_end).toFormat('HH:mm') };
    if (b.eta_start) {
      Object.assign(fields, {
        eta_start: DateTime.fromISO(b.eta_start).plus({ minutes }).toUTC().toISO(),
        eta_end: DateTime.fromISO(b.eta_end).plus({ minutes }).toUTC().toISO(),
        eta_updated_at: new Date().toISOString(),
      });
    }
    return bookings.transition(b, ON_ROUTE, fields, mark ? asRead(b) : undefined);
  };
  for (const row of rows) {
    let [b, updated, over] = [row, null, false];
    for (let left = 4; left > 0 && !updated; left -= 1) {
      /* eslint-disable no-await-in-loop -- a few homes; again only when a home changed in between */
      try {
        if (left < 4) b = await bookings.loadBooking(row.id);
        if (left < 4 && (!ON_ROUTE.includes(b.status) || b.started_at || b.service_date !== date)) { over = true; break; }
        updated = did(b) ? b : await moveOne(b);
      } catch (err) {
        over = err.code !== 'CHANGED' && err.status < 500;
        if (!mark || err.code !== 'CHANGED') break;
      }
      /* eslint-enable no-await-in-loop */
    }
    if (!updated && !over) missed += 1;
    if (!updated) continue;
    if (planner || !rules.offRoute(updated)) moved.push(updated.id);
    await tell(updated); // eslint-disable-line no-await-in-loop -- one home after the other
  }
  if (mark && missed) throw require('./late').NOT_ALL();
  return { date, moved: moved.length };
}

/** From when the household can say the gate is ready: the evening before its visit. */
function nearVisit(booking, day, now = new Date()) {
  const from = DateTime.fromISO(booking.service_date, { zone: day.timezone }).minus({ days: 1 }).set({ hour: 17 });
  return DateTime.fromJSDate(now) >= from && booking.service_date >= rules.todayIn(day.timezone, now);
}

/** POST /bookings/:id/gate-ready */
async function gateReady(bookingId, who) {
  const { booking, day } = await bookings.householdBooking(bookingId, who);
  if (!ON_ROUTE.includes(booking.status)) throw new CrewDayError(409, 'NOT_ON_ROUTE', "The crew isn't coming to your home right now.");
  if (!nearVisit(booking, day)) throw new CrewDayError(409, 'TOO_EARLY', 'You can say so from the evening before your visit.');
  if (booking.gate_ready_at) return booking;
  const updated = await bookings.transition(booking, ON_ROUTE, { gate_ready_at: nowIso(), cant_get_in_at: null, ...(rules.skipped(booking) ? onRoute(booking, { restored_at: nowIso() }) : {}) }, (q) => (rules.skipped(booking) ? asRead(booking)(q) : q));
  await store.addEvent({ day, booking: updated, actorUserId: who.userId, actorRole: 'household', kind: 'gate_ready', visibleTo: 'both' });
  await notices.gateReady(day, updated).catch(() => {});
  return updated;
}

/** POST /bookings/:id/cant-get-in { note }: the attempt is recorded and the household asked, privately. */
async function cantGetIn(bookingId, userId, body = {}) {
  const { booking, day } = await onItsDay(bookingId, userId);
  if (booking.started_at) throw new CrewDayError(409, 'NOT_ON_ROUTE', 'The work has already started here.');
  const note = bookings.text(body.note, 300) || "We're outside and can't get in. Can you open the gate or tell us how?";
  const updated = await bookings.transition(booking, ON_ROUTE, { cant_get_in_at: nowIso(), gate_ready_at: null, last_crew_message_at: nowIso() });
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'cant_get_in', data: { note }, visibleTo: 'both' });
  await notices.cantGetIn(day, updated, note).catch(() => {});
  return updated;
}

/** When the phone says the photos were taken. A clock that can't be right is left out: it never stands in a report's way. */
function photoTime(value, booking, day) {
  const at = DateTime.fromISO(String(value || ''));
  return at.isValid && at <= DateTime.now().plus({ minutes: 5 }) && at >= DateTime.fromISO(booking.service_date, { zone: day.timezone }).minus({ days: 1 }) ? at.toUTC().toISO() : null;
}

/** Until when a visit nobody started is reported as usual: midnight of its day. For the crew: { at, text, late }. */
function reportBy(booking, day, now = new Date()) {
  if (!ON_ROUTE.includes(booking.status) || booking.started_at || !day.confirmed_at || booking.service_date > rules.todayIn(day.timezone, now)) return { at: null, text: null, late: false };
  const midnight = DateTime.fromISO(booking.service_date, { zone: day.timezone }).plus({ days: 1 });
  const late = DateTime.fromJSDate(now) >= midnight;
  if (!late && rules.skipped(booking)) return { at: null, text: null, late: false };
  return { at: midnight.toUTC().toISO(), late, text: late ? 'This report is late. You can still send it: Pantopus looks at it before anyone is charged.' : 'Send your report by midnight tonight.' };
}

/**
 * POST /bookings/:id/done { photo_paths (1–8), summary, captured_at? }: the work is reported and the household told. `captured_at` is when the phone
 * says the photos were taken: kept beside the time the report arrived, and never what a charge goes by. The household has 24 hours to look; then,
 * or as soon as it says it looks good, its card is charged.
 */
async function markDone(bookingId, userId, body = {}) {
  const now = await bookings.crewBooking(bookingId, userId);
  if (['done', 'paid', 'payment_failed'].includes(now.booking.status)) return now.booking;
  const late = ON_ROUTE.includes(now.booking.status) && !now.booking.started_at && !rules.stopped(now.booking) && now.booking.service_date < rules.todayIn(now.day.timezone) && Boolean(now.day.confirmed_at);
  // A report starts the household's 24 hours. At a home nobody could get into, the way in comes first; after midnight a case opens instead.
  if (!late && rules.skipped(now.booking)) throw new CrewDayError(409, 'ACCESS_NEEDED', 'You skipped this home. Say that there is a way in first.');
  const { booking, day } = late ? now : await onItsDay(bookingId, userId, { late: true });
  if (rules.extraOpen(booking)) throw new CrewDayError(409, 'EXTRA_OPEN', 'The household is still deciding on the extra work. Wait for its answer, or take the proposal back.');
  const paths = photos.validPaths(booking, 'done', body.photo_paths, { min: 1, max: 8 });
  if (!paths) throw invalid('Add one to eight photos of the finished work.', 'photo_paths');
  const summary = bookings.text(body.summary, 500);
  if (!summary) throw invalid('Write a short summary of the work.', 'summary');
  const shown = require('./packages').proofFrom(booking, day, body, paths);
  const doneAt = DateTime.now().toUTC();
  const capturedAt = photoTime(body.captured_at, booking, day);
  // Nobody tapped Start: when the work began stays unknown. The report's own time is never written down for it.
  const updated = await bookings.transition(booking, ON_ROUTE, { status: 'done', done_at: doneAt.toISO(), done_by: userId, missed_at: null,
    ...(late ? require('./cases').lateCase(booking, day) : {}),
    done_note: require('./extras').inReport(booking, summary), photo_paths: paths, // The household's 24 hours start once it was told (./review.js). A late report has its own rule.
    charge_due_at: late ? doneAt.plus({ hours: rules.CHARGE_DELAY_HOURS }).toISO() : null, access_note: null, cant_get_in_at: null },
  // After midnight a case is opened with it: never over a report that its household made since this visit was read.
  (q) => (late ? asRead(booking) : (same) => same)(notStopped(q).eq('price_cents', booking.price_cents)));
  await startDay(day);
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'work_reported', data: { photos: paths.length, ...(late ? { late } : {}), ...(capturedAt ? { captured_at: capturedAt } : {}), ...shown }, visibleTo: 'both' });
  if (rules.lateReport(updated)) {
    await store.addEvent({ day, booking: updated, actorRole: 'system', kind: 'report_late', data: capturedAt ? { captured_at: capturedAt } : {}, visibleTo: 'both' });
    const told = await notices.workLate(day, updated).catch(() => null);
    // Staff reads whether the household heard. A guest's email is on its way, which the crew doesn't wait for.
    Promise.resolve(told?.mailed).then((mailed) => mailed === true || store.addEvent({ day, booking: updated, actorRole: 'system', kind: 'review_not_told', visibleTo: 'operator' })).catch(() => {});
    return updated;
  }
  const telling = require('./review').tell(day, updated.id);
  // A guest hears by email, which the crew doesn't wait for.
  return updated.household_user_id ? await telling || updated : updated;
}

/** Stores a photo: the crew's finished work or extra work it found, or the household's for a price or a problem. Answers its path. */
async function upload(bookingId, { who, crewUserId = null, purpose, buffer }) {
  const { booking } = crewUserId ? await bookings.crewBooking(bookingId, crewUserId) : await bookings.householdBooking(bookingId, who);
  if (!buffer?.length) throw invalid('Add a photo.', 'photo');
  return { path: await photos.store({ booking, purpose, buffer, sender: photoGone.senderOf(booking, crewUserId ? { userId: crewUserId } : who) }) };
}

/** POST /…/uploads/left-out { path }: a photo that whoever sent it doesn't want to be used. */
async function leaveOut(bookingId, { who, crewUserId = null, path }) {
  const { booking, day } = crewUserId ? await bookings.crewBooking(bookingId, crewUserId) : await bookings.householdBooking(bookingId, who);
  return photoGone.leaveOut(day, booking, photoGone.senderOf(booking, crewUserId ? { userId: crewUserId } : who), path, crewUserId ? ['done', 'extra', 'answer'] : ['request', 'problem']);
}

module.exports = { here, skip, accessRestored, reportBy, order, onTheWay, startWork, runningLate, nearVisit, gateReady, cantGetIn, markDone, upload, leaveOut };
