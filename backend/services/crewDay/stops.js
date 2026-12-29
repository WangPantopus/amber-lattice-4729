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
 * Kept in the visit's `proposal.stop`: { id, reason, note, photo_paths, at, by, report, cleared_at }.
 */

const crypto = require('crypto');

const logger = require('../../utils/logger');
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

/** POST /homes/:id/stop { reason, note?, photo_paths? } */
async function stop(bookingId, userId, body = {}) {
  const reason = Object.hasOwn(REASONS, String(body.reason)) ? REASONS[body.reason] : null;
  if (!reason) throw invalid('Pick why you are stopping.', 'reason');
  const note = bookings.text(body.note, 1000);
  let first = false;
  const { booking: after, day } = await onLatest(bookingId, userId, async (booking, theirDay) => {
    if (stopped(booking) || booking.proposal?.case?.stopped) return { booking, day: theirDay };
    if (!ON_ROUTE.includes(booking.status) || booking.missed_at) throw refuse('NOT_ON_ROUTE', "The work at this home isn't open any more.");
    if (!booking.started_at && !reason.early) throw refuse('NOT_STARTED', 'The work hasn\'t started here. Skip this home, or offer it another time.');
    if (!booking.started_at && booking.service_date !== rules.todayIn(theirDay.timezone)) throw refuse('NOT_TODAY', `This home is on ${rules.formatDay(booking.service_date)}.`);
    const paths = pictures(booking, body.photo_paths);
    // A household that reported a problem first keeps its own report.
    const reported = booking.problem_status === 'open';
    const now = await bookings.transition(booking, ON_ROUTE, {
      proposal: { ...withStop(booking, { id: crypto.randomUUID(), reason: body.reason, note, photo_paths: paths, at: nowIso(), by: userId, report: null, cleared_at: null }),
        case: { ...(reported ? booking.proposal?.case : {}), stopped: true, original_total_cents: booking.price_cents } },
      ...(reported ? {} : { problem_status: 'open', problem_kind: reason.kind, problem_note: null, problem_photo_paths: [], problem_opened_at: nowIso(), problem_resolved_at: null, problem_resolution: null,
        problem_due_at: reason.urgent ? new Date(Date.now() + URGENT_MINUTES * 60 * 1000).toISOString() : require('./problems').nextBusinessDayFivePm(theirDay.timezone) }),
    }, asRead(booking));
    first = true;
    return { booking: now, day: theirDay };
  });
  if (!first) return after;
  const secret = body.reason === 'hurt' && Boolean(note);
  const seenBy = quiet(after) ? 'crew' : 'both';
  await store.addEvent({ day, booking: after, actorUserId: userId, actorRole: 'crew', kind: 'work_stopped', data: { reason: body.reason, started: Boolean(after.started_at), ...(note && !secret ? { note } : {}) }, visibleTo: seenBy });
  if (secret) await store.addEvent({ day, booking: after, actorUserId: userId, actorRole: 'crew', kind: 'stop_note', data: { note }, visibleTo: 'operator' });
  // A question about more work makes no sense any more.
  if (rules.extraOpen(after)) await require('./extras').withdraw(after.id, userId).catch((err) => logger.warn('crewDay.extra_left_open', { bookingId: after.id, error: err.message }));
  await notices.workStopped(day, after, { reason, quiet: quiet(after), byUserId: userId }).catch(() => {});
  return bookings.loadBooking(after.id);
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

/** Support says that work may go on. Its few minutes to answer are over with that: what follows has until the next business day. */
async function clear(booking, day, operatorId, note) {
  const { reason, cleared_at: already } = stopOf(booking) || {};
  if (!stopped(booking) || !REASONS[reason].urgent) throw refuse('NOT_STOPPED', 'This visit doesn\'t wait for a clearance.');
  if (already) return booking;
  const cleared = await bookings.transition(booking, ON_ROUTE, { proposal: withStop(booking, { cleared_at: nowIso(), cleared_by: operatorId, cleared_note: note }), problem_due_at: require('./problems').nextBusinessDayFivePm(day.timezone) }, asRead(booking));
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
    told_text: was.reason === 'hurt' ? told.hurt : quiet(booking) ? told.quiet : urgent ? told.urgent : told.usual, hold_text: holdText(booking, day),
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

module.exports = { REASONS, NOT_CLEARED, urgent, uncleared, quiet, stop, report, resume, existingDamage, asReported, clear, crewView, householdView, damageView };
