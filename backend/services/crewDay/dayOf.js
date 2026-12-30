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
const rules = require('./rules');
const store = require('./store');
const days = require('./days');
const bookings = require('./bookings');
const money = require('./money');
const notices = require('./notices');
const photos = require('./photos');

const { CrewDayError, ON_ROUTE } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const nowIso = () => new Date().toISOString();

async function startDay(day) {
  if (day.status !== 'open') return;
  const { data } = await supabaseAdmin.from('CrewDay').update({ status: 'in_progress', started_at: nowIso(), updated_at: nowIso() }).eq('id', day.id).eq('status', 'open')
    .select('id').maybeSingle();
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

/**
 * The home, on its own day, with its card holding: what every step of a visit needs first. `late`: work that was started can
 * be reported after midnight too.
 */
async function onItsDay(bookingId, userId, { late = false } = {}) {
  const { booking, day } = await bookings.crewBooking(bookingId, userId);
  if (!ON_ROUTE.includes(booking.status)) {
    throw new CrewDayError(409, 'NOT_ON_ROUTE', booking.status === 'new_dates' ? 'This home is picking a new date.' : "This home isn't waiting for the crew.");
  }
  if (rules.stopped(booking)) throw new CrewDayError(409, 'STOPPED', 'Work is stopped at this home. Go on first, or agree with the household on what was done.');
  const today = rules.todayIn(day.timezone);
  if (booking.service_date !== today && !(late && booking.started_at && booking.service_date < today)) throw new CrewDayError(409, 'NOT_TODAY', `This home is on ${rules.formatDay(booking.service_date)}.`);
  if (!day.confirmed_at) throw new CrewDayError(409, 'NOT_CONFIRMED', 'Confirm the day first.');
  const held = money.covers(booking, day) ? booking : await money.placeHold(booking, day);
  if (held.hold_state !== 'placed') throw new CrewDayError(409, 'CARD_NEEDS_ATTENTION', "This home's card needs attention, so it's off the route. We've asked the household to fix it.");
  return { booking: held, day };
}

function etaInstant(value, field) {
  const at = DateTime.fromISO(String(value || ''));
  if (!at.isValid) throw invalid('Pick when you expect to arrive.', field);
  return at.toUTC();
}

/** POST /bookings/:id/on-the-way { eta_start, eta_end }: tells the household; a later call moves the time. */
async function onTheWay(bookingId, userId, body = {}) {
  const { booking, day } = await onItsDay(bookingId, userId);
  const start = etaInstant(body.eta_start, 'eta_start');
  const end = etaInstant(body.eta_end, 'eta_end');
  if (end <= start || end.diff(start, 'hours').hours > 4) throw invalid('Give a window of up to four hours.', 'eta_end');
  if (rules.skipped(booking)) throw new CrewDayError(409, 'ACCESS_NEEDED', 'You skipped this home. Say that there is a way in first.');
  // On a pilot day the home's yes comes first when it would be later than it agreed to.
  if (require('./pilot').binds(day) && start >= rules.localInstant(booking.service_date, booking.window_end, day.timezone)) {
    throw new CrewDayError(409, 'OUTSIDE_WINDOW', `This home agreed to ${rules.formatWindow(booking.window_start, booking.window_end)}. Offer it another day, and it moves when it says yes.`, { field: 'eta_start' });
  }
  const moved = booking.status === 'on_the_way';
  const updated = await bookings.transition(booking, ON_ROUTE, { status: 'on_the_way', eta_start: start.toISO(), eta_end: end.toISO(), eta_updated_at: nowIso() });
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
async function startWork(bookingId, userId) {
  const { booking, day } = await onItsDay(bookingId, userId);
  if (booking.started_at) return booking;
  if (rules.skipped(booking)) throw new CrewDayError(409, 'ACCESS_NEEDED', 'You skipped this home. Say that there is a way in first.');
  const updated = await bookings.transition(booking, ON_ROUTE, { status: 'on_the_way', started_at: nowIso(), cant_get_in_at: null }, notStopped);
  await startDay(day);
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'work_started', visibleTo: 'both' });
  return updated;
}

/**
 * Late on a pilot day. The hours a home agreed to are never moved for it: within them its arrival time is, and a home that can't be
 * reached in them any more is asked, by an offer of another day, and stays where it is until it says yes. Work that began goes on.
 * Answers { date, moved, outside, text }: how many heard of the delay, and the homes that need another day.
 */
async function lateInside(day, rows, { userId, minutes, date }) {
  const moved = [];
  const outside = [];
  for (const b of rows) {
    const ends = rules.localInstant(b.service_date, b.window_end, day.timezone);
    const comes = DateTime.max(b.eta_start ? DateTime.fromISO(b.eta_start) : DateTime.now(), rules.localInstant(b.service_date, b.window_start, day.timezone)).plus({ minutes });
    /* eslint-disable no-await-in-loop -- a few homes */
    if (comes >= ends) {
      outside.push(b.id);
      await store.addEvent({ day, booking: b, actorUserId: userId, actorRole: 'crew', kind: 'eta_changed', data: { minutes, outside: true }, visibleTo: 'both' });
      await notices.runningLate(day, b, null).catch(() => {});
      continue; // eslint-disable-line no-continue
    }
    const { walk_up: walk, ...rest } = b.proposal || {};
    // What a home at the truck was told when it joined isn't true any more.
    const told = walk?.arrives_text ? { proposal: { ...rest, walk_up: { ...walk, arrives_text: null, done_by_text: null } } } : {};
    const eta = b.eta_start ? { eta_start: comes.toUTC().toISO(), eta_end: DateTime.min(DateTime.fromISO(b.eta_end).plus({ minutes }), ends).toUTC().toISO(), eta_updated_at: new Date().toISOString() } : {};
    const updated = await bookings.transition(b, ON_ROUTE, { ...eta, ...told }, (q) => q.eq('updated_at', b.updated_at).is('started_at', null)).catch(() => null);
    if (!updated) continue; // eslint-disable-line no-continue
    moved.push(updated.id);
    await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'eta_changed', data: { minutes, window_start: updated.window_start, window_end: updated.window_end }, visibleTo: 'both' });
    await (updated.eta_start ? notices.etaChanged(day, updated) : notices.runningLate(day, updated, minutes)).catch(() => {});
    /* eslint-enable no-await-in-loop */
  }
  const n = outside.length;
  const text = !n ? null : n === 1 ? '1 home can\'t be reached in the hours it agreed to. Offer it another day. It stays as it is until it says yes.'
    : `${n} homes can't be reached in the hours they agreed to. Offer each another day. They stay as they are until they say yes.`;
  return { date, moved: moved.length, outside, text };
}

/** POST /:id/running-late { minutes, date }: every home still waiting that date moves back and is told. */
async function runningLate(dayId, userId, body = {}) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await days.requireRoute(day, userId);
  const minutes = Number(body.minutes);
  if (![15, 30, 60, 90].includes(minutes)) throw invalid('Pick 15, 30, 60 or 90 minutes.', 'minutes');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '')) ? String(body.date) : rules.todayIn(day.timezone);
  const { data: rows, error } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('crew_day_id', day.id)
    .eq('service_date', date).in('status', ON_ROUTE).is('started_at', null);
  if (error) throw store.unavailable('running_late', error);
  const shift = (time) => DateTime.fromISO(`${date}T${rules.hhmm(time)}`).plus({ minutes });
  if ((rows || []).some((b) => shift(b.window_end).toISODate() !== date)) {
    throw new CrewDayError(409, 'TOO_LATE', 'That would run past midnight. Message the households instead.');
  }
  if (require('./pilot').binds(day)) return lateInside(day, rows || [], { userId, minutes, date });
  const moved = [];
  for (const b of rows || []) {
    const fields = { window_start: shift(b.window_start).toFormat('HH:mm'), window_end: shift(b.window_end).toFormat('HH:mm') };
    if (b.eta_start) {
      Object.assign(fields, {
        eta_start: DateTime.fromISO(b.eta_start).plus({ minutes }).toUTC().toISO(),
        eta_end: DateTime.fromISO(b.eta_end).plus({ minutes }).toUTC().toISO(),
        eta_updated_at: new Date().toISOString(),
      });
    }
    const updated = await bookings.transition(b, ON_ROUTE, fields).catch(() => null);
    if (!updated) continue;
    moved.push(updated.id);
    await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'eta_changed',
      data: { minutes, window_start: updated.window_start, window_end: updated.window_end }, visibleTo: 'both' });
    await notices.etaChanged(day, updated).catch(() => {});
  }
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
  const updated = await bookings.transition(booking, ON_ROUTE, { gate_ready_at: nowIso(), cant_get_in_at: null, ...(rules.skipped(booking) ? onRoute(booking, { restored_at: nowIso() }) : {}) });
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
  const doneAt = DateTime.now().toUTC();
  const capturedAt = photoTime(body.captured_at, booking, day);
  const updated = await bookings.transition(booking, ON_ROUTE, { status: 'done', done_at: doneAt.toISO(), started_at: late ? null : booking.started_at || doneAt.toISO(), done_by: userId, missed_at: null,
    ...(late ? require('./cases').lateCase(booking, day) : {}),
    done_note: summary, photo_paths: paths, // The household's 24 hours start once it was told (./review.js). A late report has its own rule.
    charge_due_at: late ? doneAt.plus({ hours: rules.CHARGE_DELAY_HOURS }).toISO() : null, access_note: null, cant_get_in_at: null },
  (q) => notStopped(q).eq('price_cents', booking.price_cents));
  await startDay(day);
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'work_reported', data: { photos: paths.length, ...(late ? { late } : {}), ...(capturedAt ? { captured_at: capturedAt } : {}) }, visibleTo: 'both' });
  if (rules.lateReport(updated)) {
    await store.addEvent({ day, booking: updated, actorRole: 'system', kind: 'report_late', data: capturedAt ? { captured_at: capturedAt } : {}, visibleTo: 'both' });
    await notices.workLate(day, updated).catch(() => {});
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
  return { path: await photos.store({ booking, purpose, buffer }) };
}

module.exports = { here, skip, accessRestored, reportBy, order, onTheWay, startWork, runningLate, nearVisit, gateReady, cantGetIn, markDone, upload };
