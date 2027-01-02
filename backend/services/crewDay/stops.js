'use strict';

/**
 * Work that stops before it is finished (docs/product/crew-day/README.md). Anyone on the route can stop, with a reason and
 * nothing else. From that moment nothing is charged for that home by itself: a case is open (./cases.js), and finishing,
 * starting and extra work wait.
 *
 *  - Danger, damage and a wrong home go to Pantopus support at once, and work goes on only after support cleared it. A crew
 *    that ran out of time or into rain goes on by itself.
 *  - What a worker writes about somebody hurt is read by support alone.
 *  - Whoever may set a price proposes one for what was done. From then on the visit counts as reported, its case is answered
 *    like any other, and the full price is never taken: only one the household agreed to, or support decided.
 *
 * Kept in the visit's `proposal.stop`: { id, reason, note, photo_paths, at, by, captured_at, report, cleared_at }. `captured_at` is when
 * the phone says it was pressed, for people to read; every deadline counts from `at`, when it arrived.
 *
 * A stop pressed without signal can arrive when the visit can't be stopped any more: reported, moved, ended, or stopped by
 * somebody else. Danger, damage and a wrong home reach support all the same, as a record of their own (events `late_stop` and
 * `late_stop_answered`), because what stands on a visit is replaced when it moves.
 */

const crypto = require('crypto');

const { DateTime } = require('luxon');

const logger = require('../../utils/logger');
const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');
const bookings = require('./bookings');
const notices = require('./notices');
const photos = require('./photos');

const { CrewDayError, ON_ROUTE } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const refuse = (code, message) => new CrewDayError(409, code, message);
const nowIso = () => new Date().toISOString();
const asRead = (booking) => (q) => q.eq('updated_at', booking.updated_at);
const URGENT_MINUTES = 15;

// `crew` and `home`: the reason as each side reads it. `early`: can stop a visit that hasn't started. `urgent`: support clears it.
const REASONS = {
  hurt: { crew: 'Someone is hurt', home: 'Work stopped for safety.', urgent: true, early: true, kind: 'other' },
  unsafe: { crew: 'Not safe to work', home: 'Work stopped for safety.', urgent: true, early: true, kind: 'other' },
  we_broke: { crew: 'We broke something', home: 'Something was damaged, and the crew reported it.', urgent: true, early: true, kind: 'damage' },
  wrong_home: { crew: 'Wrong home', home: 'The crew was at the wrong home.', urgent: true, early: true, kind: 'other' },
  time: { crew: 'Out of time', home: 'The crew ran out of time.', urgent: false, early: false, kind: 'other' },
  weather: { crew: 'Weather', home: 'The weather stopped the work.', urgent: false, early: false, kind: 'other' },
  other: { crew: 'Couldn\'t finish', home: 'The crew couldn\'t finish.', urgent: false, early: false, kind: 'other' },
};

const stopOf = (booking) => booking.proposal?.stop || null;
const { stopped } = rules;
/** Before any work at this home, a wrong address is somebody else's incident: this household hears nothing of it. */
const quiet = (booking) => !booking.started_at && !booking.problem_note && (stopOf(booking)?.reason === 'wrong_home' || booking.proposal?.case?.incident === 'wrong_home');
/** Danger, damage or a wrong home that support hasn't answered: before everything else in its queue. */
const urgent = (booking) => booking.problem_status === 'open' && !stopOf(booking)?.cleared_at && Boolean(REASONS[stopOf(booking)?.reason || booking.proposal?.case?.incident]?.urgent);
/** Stopped for danger, damage or a wrong home, and support hasn't answered: no going on, no return and no price until then. */
const uncleared = (booking) => stopped(booking) && REASONS[stopOf(booking).reason].urgent && !stopOf(booking).cleared_at;
const NOT_CLEARED = 'Pantopus support has to answer first. They were told when you stopped.';
const withStop = (booking, fields) => ({ ...(booking.proposal || {}), stop: { ...stopOf(booking), ...fields } });

/**
 * What a phone may offer at this home on its day, said ahead to whoever is on the route, so that it works without signal in the
 * morning: from midnight where the visit is, each reason that can stop it and that a report can be sent. It says nothing of
 * where the home is or how to get in, and allows nothing: every press is checked when it arrives.
 */
function onDay(booking, day) {
  if (!ON_ROUTE.includes(booking.status) || !day.confirmed_at || booking.missed_at || booking.hold_state === 'failed' || rules.offRoute(booking) || stopped(booking)) return null;
  const from = DateTime.fromISO(booking.service_date, { zone: day.timezone }).startOf('day');
  if (booking.service_date < rules.todayIn(day.timezone)) return null;
  return { from: from.toUTC().toISO(), until: from.plus({ days: 1 }).toUTC().toISO(), report: true,
    stop: Object.entries(REASONS).map(([key, reason]) => ({ key, text: reason.crew, urgent: reason.urgent, before_start: reason.early })) };
}

function pictures(booking, paths) {
  const valid = photos.validPaths(booking, 'answer', paths ?? [], { min: 0, max: 8 });
  if (!valid) throw invalid('Add up to eight photos.', 'photo_paths');
  return valid;
}

/** Reads the home again and tries once more when something else changed it in between: a stop is never lost to a race. */
async function onLatest(bookingId, userId, step) {
  for (let attempt = 0; ; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only after a lost race */
    const { booking, day } = await bookings.crewBooking(bookingId, userId);
    try {
      return await step(booking, day);
    } catch (err) {
      if (err.code !== 'CHANGED' || attempt === 4) throw err;
    }
    /* eslint-enable no-await-in-loop */
  }
}

// ── The crew ───────────────────────────────────────────────────

/** When the phone says Stop was pressed: null when it can't be right (ahead of now, or before the day). It never stands in a stop's way. */
function pressedAt(value, booking, day) {
  const at = DateTime.fromISO(String(value || ''));
  const first = [day.service_date, booking.service_date].filter(Boolean).sort()[0];
  return at.isValid && at <= DateTime.now().plus({ minutes: 5 }) && at >= DateTime.fromISO(first, { zone: day.timezone }) ? at.toUTC().toISO() : null;
}
const urgentDue = () => new Date(Date.now() + URGENT_MINUTES * 60 * 1000).toISOString();

// Why a stop couldn't stop the visit any more, for the person who pressed it.
const LATE = {
  reported: 'This visit was already reported finished.',
  stopped: 'The work here was already stopped.',
  moved: 'This visit has another day now.',
  missed: 'The day of this visit was already over.',
  ended: 'This visit had already ended.',
  off_route: "You're not on this route any more.",
};
const whyLate = (booking) => (['done', 'paid', 'payment_failed', 'refunded'].includes(booking.status) ? 'reported' : stopped(booking) || booking.proposal?.case?.stopped ? 'stopped'
  : rules.ENDED.includes(booking.status) ? 'ended' : booking.missed_at ? 'missed' : 'moved');

/** This very press, when it arrived before: its answer got lost on the way to the phone. */
async function arrivedBefore(booking, userId, reason, pressed) {
  let query = supabaseAdmin.from('CrewDayEvent').select('id, kind, data, created_at').eq('booking_id', booking.id).eq('actor_user_id', userId).in('kind', pressed ? ['work_stopped', 'late_stop'] : ['late_stop']).eq('data->>reason', reason);
  // Without the phone's time only a late one can be told apart, within ten minutes: work that went on may well stop again.
  query = pressed ? query.eq('data->>captured_at', pressed) : query.is('data->>captured_at', null).gte('created_at', new Date(Date.now() - 10 * 60 * 1000).toISOString());
  const { data, error } = await query.order('created_at', { ascending: false }).limit(1);
  if (error) throw store.unavailable('stop_before', error);
  return data[0] || null;
}

/**
 * The money of finished work that isn't charged yet waits too, until support has answered. A report the household made keeps
 * its case. True when it waits now.
 */
async function holdTheCharge(bookingId, reason) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only after a lost race */
    const booking = await bookings.loadBooking(bookingId);
    if (!['done', 'payment_failed'].includes(booking?.status)) return false;
    if (booking.problem_status === 'open') return true;
    const kept = await supabaseAdmin.from('CrewDayBooking').update({ problem_status: 'open', problem_kind: REASONS[reason].kind, problem_note: null, problem_photo_paths: [], problem_opened_at: nowIso(), problem_due_at: urgentDue(),
      problem_resolved_at: null, problem_resolution: null, proposal: { ...(booking.proposal || {}), case: { incident: reason, after_report: true, original_total_cents: rules.workCents(booking) } }, updated_at: nowIso() })
      .eq('id', booking.id).eq('updated_at', booking.updated_at).or(`charge_claimed_at.is.null,charge_claimed_at.lt.${new Date(Date.now() - 15 * 60 * 1000).toISOString()}`).select('id').maybeSingle();
    if (kept.error) throw store.unavailable('late_stop_hold', kept.error);
    if (kept.data) return true;
    /* eslint-enable no-await-in-loop */
  }
  return false;
}

/** An urgent stop that can't stop the visit any more: written down for support first, then everything else. */
async function tooLate(booking, day, userId, { reason, note, paths, pressed }, why) {
  const secret = reason === 'hurt' && Boolean(note);
  const record = { reason, why, photo_paths: paths, due_at: urgentDue(), ...(note ? { note } : {}), ...(pressed ? { captured_at: pressed } : {}) };
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: day.id, booking_id: booking.id, actor_user_id: userId, actor_role: 'crew', kind: 'late_stop', data: record, visible_to: 'operator' });
  // Not taken: the phone keeps it and sends it again.
  if (error) throw store.unavailable('late_stop', error);
  await store.addEvent({ day, booking, actorUserId: userId, actorRole: 'crew', kind: 'late_stop_sent', data: { reason, why, ...(note && !secret ? { note } : {}), ...(pressed ? { captured_at: pressed } : {}) }, visibleTo: 'crew' });
  const waits = why === 'reported' && await holdTheCharge(booking.id, reason).catch((err) => { logger.error('crewDay.late_stop_charge_not_held', { bookingId: booking.id, error: err.message }); return false; });
  const after = await bookings.loadBooking(booking.id);
  require('./alarms').soon();
  await notices.stoppedLate(day, after, { reason: REASONS[reason], secret: reason === 'hurt', why: LATE[why], byUserId: userId, waits, times: timesText({ captured_at: pressed, at: nowIso() }, day) }).catch((err) => logger.error('crewDay.late_stop_not_told', { bookingId: booking.id, error: err.message }));
  return { taken: 'support', text: require('./again').truly(after, `${LATE[why]} Pantopus support was told at once.${waits ? ' Nothing is charged until they answer.' : ''}`, 'crew') };
}

/** "Pressed 10:42 AM, received 11:05 AM", when the two are apart. */
function timesText({ captured_at: pressed, at }, day) {
  if (!pressed || Date.parse(at) - Date.parse(pressed) < 2 * 60 * 1000) return null;
  const sameDay = DateTime.fromISO(pressed, { zone: day.timezone }).hasSame(DateTime.fromISO(at, { zone: day.timezone }), 'day');
  const say = (iso) => (sameDay ? rules.formatTime(iso, day.timezone) : rules.formatDeadline(iso, day.timezone));
  return `Pressed ${say(pressed)}, received ${say(at)}`;
}

/**
 * POST /homes/:id/stop { reason, note?, photo_paths?, captured_at? }. Answers { booking, sent: { taken, text } }: `stopped`, `again`
 * (this press arrived before, or the work is stopped already), or `support` (the visit couldn't be stopped any more, and support has it).
 */
async function stop(bookingId, userId, body = {}) {
  const reason = Object.hasOwn(REASONS, String(body.reason)) ? REASONS[body.reason] : null;
  if (!reason) throw invalid('Pick why you are stopping.', 'reason');
  const note = bookings.text(body.note, 1000);
  let first = false;
  let sent = { taken: 'stopped', text: 'The work is stopped.' };
  // Photos that can't be read never keep an urgent stop from arriving.
  const pathsOf = (booking) => { try { return pictures(booking, body.photo_paths); } catch (err) { if (reason.urgent) return []; throw err; } };
  const late = async (booking, theirDay, why) => { sent = await tooLate(booking, theirDay, userId, { reason: body.reason, note, paths: pathsOf(booking), pressed: pressedAt(body.captured_at, booking, theirDay) }, why); return { booking, day: theirDay }; };
  const again = (booking, theirDay, text) => { sent = { taken: 'again', text }; return { booking, day: theirDay }; };
  const step = async (booking, theirDay) => {
    const pressed = pressedAt(body.captured_at, booking, theirDay);
    const before = await arrivedBefore(booking, userId, body.reason, pressed);
    if (before) return again(booking, theirDay, before.kind === 'late_stop' ? 'This arrived already. Pantopus support has it.' : 'This arrived already.');
    const was = stopOf(booking);
    if (was && was.by === userId && was.reason === body.reason && !was.cleared_at && (stopped(booking) || booking.proposal?.case?.stopped)) return again(booking, theirDay, LATE.stopped);
    // Danger after a stop for something harmless: from now on support has to clear it.
    const worse = stopped(booking) && reason.urgent && (!REASONS[was.reason].urgent || Boolean(was.cleared_at));
    if (!worse && (stopped(booking) || booking.proposal?.case?.stopped)) return reason.urgent ? late(booking, theirDay, whyLate(booking)) : again(booking, theirDay, LATE.stopped);
    const today = booking.service_date === rules.todayIn(theirDay.timezone);
    if (!ON_ROUTE.includes(booking.status) || booking.missed_at || (!booking.started_at && !today)) {
      if (reason.urgent) return late(booking, theirDay, whyLate(booking));
      if (['done', 'paid', 'payment_failed', 'refunded'].includes(booking.status)) throw refuse('ALREADY_REPORTED', 'This visit was already reported finished, so nothing was stopped.');
      if (!ON_ROUTE.includes(booking.status) || booking.missed_at) throw refuse('NOT_ON_ROUTE', "The work at this home isn't open any more.");
      throw refuse('NOT_TODAY', `This home is on ${rules.formatDay(booking.service_date)}.`);
    }
    if (!booking.started_at && !reason.early) throw refuse('NOT_STARTED', 'The work hasn\'t started here. Skip this home, or offer it another time.');
    const paths = pathsOf(booking);
    // A household that reported a problem first keeps its own report.
    const reported = booking.problem_status === 'open' && (!worse || Boolean(booking.problem_note));
    const now = await bookings.transition(booking, ON_ROUTE, {
      proposal: { ...withStop(booking, { id: crypto.randomUUID(), reason: body.reason, note, photo_paths: paths, at: nowIso(), by: userId, captured_at: pressed, report: was?.report || null, cleared_at: null }),
        case: { ...(reported || worse ? booking.proposal?.case : {}), stopped: true, original_total_cents: booking.price_cents } },
      ...(reported ? {} : { problem_status: 'open', problem_kind: reason.kind, problem_note: null, problem_photo_paths: [], problem_opened_at: booking.problem_opened_at && worse ? booking.problem_opened_at : nowIso(), problem_resolved_at: null, problem_resolution: null,
        problem_due_at: reason.urgent ? urgentDue() : require('./problems').dueAt(booking, theirDay) }),
    }, asRead(booking));
    first = true;
    return { booking: now, day: theirDay };
  };
  let found;
  try {
    found = await onLatest(bookingId, userId, step);
  } catch (err) {
    // Off the route by now, but still of this crew: what is urgent is taken all the same.
    if (!reason.urgent || err.code !== 'NOT_ON_ROUTE_TEAM') throw err;
    const booking = await bookings.loadBooking(bookingId);
    const day = await store.getDay(booking.crew_day_id, { kind: 'offer' });
    const before = await arrivedBefore(booking, userId, body.reason, pressedAt(body.captured_at, booking, day));
    found = before ? again(booking, day, 'This arrived already. Pantopus support has it.') : await late(booking, day, 'off_route');
    return { booking: null, sent };
  }
  const { booking: after, day } = found;
  if (!first) return { booking: after, sent };
  const { captured_at: pressed } = stopOf(after);
  const secret = body.reason === 'hurt' && Boolean(note);
  const seenBy = quiet(after) ? 'crew' : 'both';
  await store.addEvent({ day, booking: after, actorUserId: userId, actorRole: 'crew', kind: 'work_stopped', data: { reason: body.reason, started: Boolean(after.started_at), ...(note && !secret ? { note } : {}), ...(pressed ? { captured_at: pressed } : {}) }, visibleTo: seenBy });
  if (secret) await store.addEvent({ day, booking: after, actorUserId: userId, actorRole: 'crew', kind: 'stop_note', data: { note }, visibleTo: 'operator' });
  // A question about more work makes no sense any more.
  if (rules.extraOpen(after)) await require('./extras').withdraw(after.id, userId).catch((err) => logger.warn('crewDay.extra_left_open', { bookingId: after.id, error: err.message }));
  if (reason.urgent) require('./alarms').soon();
  await notices.workStopped(day, after, { reason, quiet: quiet(after), byUserId: userId, times: timesText(stopOf(after), day) }).catch(() => {});
  return { booking: after, sent };
}

/** POST /homes/:id/stop-report { done: [], note?, photo_paths? }: what was done, from the lines the visit includes. Until a price is proposed. */
async function report(bookingId, userId, body = {}) {
  return onLatest(bookingId, userId, async (booking, day) => {
    if (!stopped(booking) || !booking.started_at) throw refuse('NOT_STOPPED', 'Say what was done after you stopped work that had started.');
    // A worker reads the lines without amounts, and sends them so.
    const lines = [...(day.included || []), ...(booking.line_items || []).flatMap((item) => [item.label, rules.withoutAmounts(item.label)])];
    const done = Array.isArray(body.done) ? [...new Set(body.done.map(String))] : [];
    if (!done.every((line) => lines.includes(line))) throw invalid('Pick from what this visit includes.', 'done');
    const note = bookings.text(body.note, 500);
    const paths = pictures(booking, body.photo_paths);
    if (!done.length && !note && !paths.length) throw invalid('Say what was done, or add a photo.', 'done');
    const saved = await bookings.transition(booking, ON_ROUTE, { proposal: withStop(booking, { report: { done, note, photo_paths: paths, at: nowIso(), by: userId } }) }, asRead(booking));
    await store.addEvent({ day, booking: saved, actorUserId: userId, actorRole: 'crew', kind: 'stop_reported', data: { done, ...(note ? { note } : {}), photos: paths.length }, visibleTo: 'both' });
    await notices.stopReported(day, saved, userId).catch(() => {});
    return saved;
  });
}

/** POST /homes/:id/resume: safe work goes on. The urgent reasons wait for support. */
async function resume(bookingId, userId) {
  let gone = null;
  const { booking: after, day } = await onLatest(bookingId, userId, async (booking, theirDay) => {
    if (!stopped(booking)) {
      if (booking.proposal?.case?.stopped) throw refuse('PRICE_PROPOSED', 'A price for what was done is with the household. The work can\'t go on as it was.');
      return { booking, day: theirDay };
    }
    if (uncleared(booking)) throw refuse('NOT_CLEARED', 'Pantopus support has to say that work may go on. They were told when you stopped.');
    const was = stopOf(booking);
    const { stop: _stop, case: theirCase, ...proposal } = booking.proposal;
    // Words of the household keep the case open.
    const keeps = Boolean(booking.problem_note);
    if (keeps) { const { stopped: _was, ...rest } = theirCase; proposal.case = rest; }
    const now = await bookings.transition(booking, ON_ROUTE, { proposal: Object.keys(proposal).length ? proposal : null,
      ...(keeps ? {} : { problem_status: null, problem_kind: null, problem_opened_at: null, problem_due_at: null }) }, asRead(booking));
    gone = was;
    return { booking: now, day: theirDay };
  });
  if (!gone) return after;
  const hushed = gone.reason === 'wrong_home' && !after.started_at;
  await store.addEvent({ day, booking: after, actorUserId: userId, actorRole: 'crew', kind: 'work_resumed', data: { reason: gone.reason }, visibleTo: hushed ? 'crew' : 'both' });
  if (!hushed && after.started_at) await notices.workResumed(day, after).catch(() => {});
  return after;
}

/** POST /homes/:id/existing-damage { note, photo_paths? }: damage that was there before the crew touched anything. */
async function existingDamage(bookingId, userId, body = {}) {
  const note = bookings.text(body.note, 500);
  if (!note) throw invalid('Say what was damaged before you started.', 'note');
  return onLatest(bookingId, userId, async (booking, day) => {
    if (!ON_ROUTE.includes(booking.status) || (booking.service_date !== rules.todayIn(day.timezone) && !booking.started_at)) throw refuse('NOT_ON_ROUTE', 'You can note damage on the day of the visit, until the work is reported.');
    const paths = pictures(booking, body.photo_paths);
    const saved = await bookings.transition(booking, ON_ROUTE, { proposal: { ...(booking.proposal || {}), damage: { note, photo_paths: paths, at: nowIso(), by: userId } } }, asRead(booking));
    await store.addEvent({ day, booking: saved, actorUserId: userId, actorRole: 'crew', kind: 'existing_damage', data: { note, photos: paths.length }, visibleTo: 'both' });
    return saved;
  });
}

// ── From a stop to a price ─────────────────────────────────────

/** The stopped visit as reported, so that its case can end in a price. Nothing is charged by itself: no time is set for it. */
async function asReported(booking, userId) {
  const { reason, report: said, photo_paths: paths = [] } = stopOf(booking);
  const summary = [said?.done.length ? `Done: ${said.done.join('. ')}.` : null, said?.note || null].filter(Boolean).join(' ') || `Stopped before finishing. ${REASONS[reason].home}`;
  return bookings.transition(booking, ON_ROUTE, { status: 'done', done_at: nowIso(), done_by: userId, done_note: summary.slice(0, 500), photo_paths: (said?.photo_paths?.length ? said.photo_paths : paths).slice(0, 8), charge_due_at: null,
    access_note: null, cant_get_in_at: null }, asRead(booking));
}

/** Urgent stops that came too late to stop anything and that support hasn't answered, by visit. All of them, or one visit's. */
async function lateOpen(bookingId = null) {
  let query = supabaseAdmin.from('CrewDayEvent').select('id, booking_id, crew_day_id, actor_user_id, kind, data, created_at').in('kind', ['late_stop', 'late_stop_answered'])
    .gte('created_at', new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString()).order('created_at', { ascending: false }).limit(1000);
  if (bookingId) query = query.eq('booking_id', bookingId);
  const { data, error } = await query;
  if (error) throw store.unavailable('late_stops', error);
  const answered = new Set(data.filter((e) => e.kind === 'late_stop_answered').flatMap((e) => e.data.ids || []));
  const open = new Map();
  for (const e of data.reverse()) if (e.kind === 'late_stop' && !answered.has(e.id)) open.set(String(e.booking_id), [...(open.get(String(e.booking_id)) || []), e]);
  return open;
}
/** Those of one visit as support reads them. */
const lateViews = (list, day) => Promise.all((list || []).map(async (e) => ({ id: e.id, reason: e.data.reason, reason_text: REASONS[e.data.reason].crew, why_text: LATE[e.data.why], note: e.data.note || null, photos: await photos.signedUrls(e.data.photo_paths || []),
  received_at: e.created_at, captured_at: e.data.captured_at || null, times_text: timesText({ captured_at: e.data.captured_at, at: e.created_at }, day), due_at: e.data.due_at, due_text: rules.formatDeadline(e.data.due_at, day.timezone) })));
/** Support answered: they leave its queue. False when there was none. */
async function answerLate(booking, day, operatorId, note) {
  const list = (await lateOpen(booking.id)).get(String(booking.id)) || [];
  if (!list.length) return false;
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: day.id, booking_id: booking.id, actor_user_id: operatorId, actor_role: 'operator', kind: 'late_stop_answered', data: { ids: list.map((e) => e.id), note }, visible_to: 'crew' });
  if (error) throw store.unavailable('late_stop_answer', error);
  await notices.lateStopAnswered(day, booking, note, list.map((e) => e.actor_user_id)).catch(() => {});
  return true;
}

/** Support says that work may go on. Its few minutes to answer are over with that: what follows has until the next business day. */
async function clear(booking, day, operatorId, note) {
  const { reason, cleared_at: already } = stopOf(booking) || {};
  const answered = await answerLate(booking, day, operatorId, note);
  if (answered && !uncleared(booking)) return booking;
  if (!stopped(booking) || !REASONS[reason].urgent) throw refuse('NOT_STOPPED', 'This visit doesn\'t wait for a clearance.');
  if (already) return booking;
  const cleared = await bookings.transition(booking, ON_ROUTE, { proposal: withStop(booking, { cleared_at: nowIso(), cleared_by: operatorId, cleared_note: note }), problem_due_at: require('./problems').dueAt(booking, day) }, asRead(booking));
  await store.addEvent({ day, booking: cleared, actorUserId: operatorId, actorRole: 'operator', kind: 'stop_cleared', data: { note }, visibleTo: 'crew' });
  await notices.stopCleared(day, cleared, note).catch(() => {});
  return cleared;
}

// ── Reading ────────────────────────────────────────────────────

const at = (iso, day) => rules.formatDeadline(iso, day.timezone);
const holdText = (booking, day) => (booking.hold_state === 'placed' && booking.hold_expires_at ? `The card hold lasts until ${at(booking.hold_expires_at, day)}. After that the card is asked again.` : null);
// Who was told, for the worker who stopped, and for whoever sets prices, who is that manager.
const TOLD = {
  worker: {
    hurt: 'Pantopus support was told at once, and it alone reads what you wrote. Your manager sees the reason you picked. The household knows only that work stopped for safety.',
    quiet: 'Pantopus support and your manager were told. This household wasn\'t: its own visit is still to come.',
    urgent: 'Pantopus support and your manager were told at once. The household knows that work stopped and that nothing is charged.',
    usual: 'Your manager was told. The household knows that work stopped and that nothing is charged.',
  },
  manager: {
    hurt: 'Pantopus support was told at once, and it alone reads what the crew wrote. The household knows only that work stopped for safety.',
    quiet: 'Pantopus support was told. This household wasn\'t: its own visit is still to come.',
    urgent: 'Pantopus support was told at once. The household knows that work stopped and that nothing is charged.',
    usual: 'The household knows that work stopped and that nothing is charged.',
  },
};

/** The stop as its crew reads it, or as support does (`operator`: the private note too). Null without one. */
async function crewView(booking, day, { operator = false, works = true, canEdit = false } = {}) {
  const was = stopOf(booking);
  if (!was || (!stopped(booking) && !booking.proposal?.case?.stopped)) return null;
  const { crew: text, urgent } = REASONS[was.reason];
  const said = was.report;
  const told = TOLD[canEdit || operator ? 'manager' : 'worker'];
  return {
    reason: was.reason, reason_text: text, at: was.at, at_text: at(was.at, day), urgent, cleared: Boolean(was.cleared_at),
    told_text: was.reason === 'hurt' ? told.hurt : quiet(booking) ? told.quiet : require('./again').truly(booking, urgent ? told.urgent : told.usual, 'crew'), hold_text: operator ? holdText(booking, day) : null, // A crew would read from a missing one that the card failed.
    captured_at: was.captured_at || null, times_text: timesText(was, day),
    note: operator || (works && was.reason !== 'hurt') ? was.note : null, photos: works || operator ? await photos.signedUrls(was.photo_paths || []) : [],
    report: said && (works || operator) ? { done: said.done, note: said.note, photos: await photos.signedUrls(said.photo_paths || []), at_text: at(said.at, day) } : null,
  };
}

function householdView(booking, day) {
  const was = stopOf(booking);
  if (!was || quiet(booking) || (!stopped(booking) && !booking.proposal?.case?.stopped)) return null;
  return { reason_text: REASONS[was.reason].home, at_text: at(was.at, day), hold_text: holdText(booking, day) };
}

async function damageView(booking) {
  const damage = booking.proposal?.damage;
  return damage ? { note: damage.note, photos: await photos.signedUrls(damage.photo_paths || []) } : null;
}

module.exports = { REASONS, onDay, NOT_CLEARED, urgent, uncleared, quiet, stop, report, resume, existingDamage, asReported, clear, lateOpen, lateViews, answerLate, crewView, householdView, damageView };
