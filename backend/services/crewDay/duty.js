'use strict';

/**
 * Who at Pantopus is on duty for a paid day of the pilot (docs/product/crew-day/README.md): one person who is first, and a backup who
 * is somebody else. Both were named and both accepted it themselves, until 6 PM of the next day at least, since a home has 24 hours after
 * its proof, and after a Saturday until Monday noon. Until both stand nothing new is paid for on that date: no day opens, no home reserves,
 * no extra work, nobody joins at the truck.
 *
 *  - NOON OF THE DAY BEFORE DECIDES. Both stand: the date goes ahead, and that is written down (`decided_at`). Not both: what was to be then
 *    doesn't take place. Holds are let go, each home may take another day or end free, and nobody pays. Until then homes read that it isn't
 *    sure, and no card is held.
 *  - After that noon a date that goes ahead goes on with one of the two. Staff are woken (./alarms.js). With nobody left no visit begins that
 *    hasn't begun; what has begun is finished. Staff can call the rest off by hand, with a reason.
 *  - A crew and a home read that the day can't take place; why is for staff.
 *
 * It stands on the day, `pilot.duty` by date. The first person's own fields lie at its top, the backup's in `backup`, both alike:
 * { id, user_id, name, until, named_at, accepted_at } or with `withdrawn_at`. { wanted_at }: somebody asked for the date. Somebody
 * who is to take over stands in `next` until they accept, and the one before stays on duty until then. Every step is an event as well.
 * An offer to a street has no day yet: then it stands on the street's request, and goes to the day when the crew opens it. While only duty
 * is missing the crew's time to answer doesn't run (./offers.js).
 *  - CALLED OFF IS FINAL. Nobody can be named for that date any more, the day gives its week back, and once no home is left on it, it ends as
 *    called off by Pantopus, never by the crew.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const pilot = require('./pilot');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const nowIso = () => new Date().toISOString();
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, { field });
const refuse = (code, message) => new CrewDayError(409, code, message);
const LONGEST_DAYS = 9;
const OPENED = ['open', 'in_progress'];
// A home without a new day has this long for the crew to offer one.
const ANSWER_HOURS = 72;
const TELLING_MS = 3 * 60 * 1000;
const ROLES = ['primary', 'backup'];
const dutyOf = (day, date) => day.pilot?.duty?.[date] || null;
const decideBy = pilot.decidedAt;
const standing = (one) => Boolean(one?.accepted_at) && !one.withdrawn_at;

/** What belongs to the date and not to one of the two. */
const ofDate = (duty) => Object.fromEntries(['wanted_at', 'short_at', 'backup', 'decided_at', 'lost_at', 'missed', 'off_at', 'off_by', 'off_note'].filter((key) => duty?.[key]).map((key) => [key, duty[key]]));
const slot = (duty, role) => (role === 'backup' ? duty?.backup || null : duty?.user_id ? duty : null);
const put = (duty, role, one) => (role === 'backup' ? { ...(duty || {}), backup: one } : { ...ofDate(duty), ...one });
const other = (role) => (role === 'backup' ? 'primary' : 'backup');
const both = (duty) => ROLES.every((role) => standing(slot(duty, role)));
/** A date that was called off stays called off: its homes were told, and another day may have its week. */
const notOver = (duty) => { if (duty?.off_at) throw refuse('CALLED_OFF', 'This day was called off and its homes were told. The crew can open another day.'); };

/** Writes what stands for a date. `change(duty)` answers the new one, or null to leave it; asked again when the day changed meanwhile. */
async function write(dayId, date, change) {
  for (let left = 5; left > 0; left -= 1) {
    /* eslint-disable no-await-in-loop -- again only when something else was written */
    const day = await store.getDay(dayId);
    if (!day) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that Crew Day.');
    const next = change(dutyOf(day, date), day);
    if (!next) return { day, changed: false };
    const { data, error } = await supabaseAdmin.from('CrewDay').update({ pilot: { ...(day.pilot || {}), duty: { ...(day.pilot?.duty || {}), [date]: next } }, updated_at: nowIso() }).eq('id', day.id).eq('updated_at', day.updated_at).select('*').maybeSingle();
    if (error) throw store.unavailable('duty_write', error);
    if (data) return { day: data, changed: true };
    /* eslint-enable no-await-in-loop */
  }
  throw refuse('CHANGED', 'This Crew Day just changed. Refresh and try again.');
}
const event = (day, userId, role, kind, data) => store.addEvent({ day, actorUserId: userId, actorRole: role, kind, data, visibleTo: 'operator' });
const notices = () => require('./notices');

/**
 * Staff hear once that this date is wanted, and once more where both had accepted and that became too short (./pilot.js, dutyUntil). `day`: a day, or a street's request with an
 * offer for that date.
 */
async function want(day, date) {
  if (!pilot.needsDuty(date, day) || pilot.dutyStands(day, date)) return day;
  const { day: now, changed } = await write(day.id, date, (duty) => (!duty ? { wanted_at: nowIso() } : both(duty) && !duty.short_at && !duty.off_at ? { ...duty, short_at: nowIso() } : null));
  if (changed && dutyOf(now, date).short_at) {
    await event(now, null, 'system', 'duty_short', { date });
    await notices().dutyShort(now, date, pilot.dutyUntil(date, now).toUTC().toISO()).catch((err) => logger.warn('crewDay.duty_untold', { crewDayId: day.id, error: err.message }));
  } else if (changed) {
    await event(now, null, 'system', 'duty_wanted', { date });
    await notices().dutyWanted(now, date, pilot.dutyUntil(date, now).toUTC().toISO()).catch((err) => logger.warn('crewDay.duty_untold', { crewDayId: day.id, error: err.message }));
  }
  return now;
}
/** Refuses a date that not both are on duty for. When a crew asks, staff hear that it wants one, once. */
async function must(day, date, reader = 'crew', kind = 'visit') {
  if (pilot.dutyStands(day, date)) return;
  if (reader === 'crew' && day.id && pilot.dutyStands(await want(day, date), date)) return;
  require('./checks').refused({ day, gate: 'people' });
  throw refuse('NEEDS_DUTY', pilot.dutyText(reader === 'crew' ? kind : 'home', date));
}
/** The same for a visit that is reserved already: refused only where it may not move first (./pilot.js mayMoveTo). */
async function mayMove(day, date, reader = 'crew', kind = 'visit') {
  if (!pilot.mayMoveTo(day, date)) return must(day, date, reader, kind);
  return want(day, date).catch((err) => { logger.warn('crewDay.duty_unasked', { crewDayId: day.id, error: err.message }); });
}
/** The people who accepted for a street's offer are the ones of the day it becomes. */
async function handOver(request, day, date) {
  const duty = dutyOf(await store.getDay(request.id) || request, date);
  if (!duty?.user_id && !duty?.backup) return;
  const { day: saved } = await write(day.id, date, () => duty);
  await event(saved, null, 'system', 'duty_from_request', { date, user_id: duty.user_id || null, backup_user_id: duty.backup?.user_id || null });
}

const NAMES = { primary: 'on duty', backup: 'the backup' };
/** What a street's offers go by: a crew's time to answer runs only while both are there. */
async function retime(day, date) {
  if (day.kind === 'request') await require('./offers').dutyChanged(day, date).catch((err) => logger.warn('crewDay.offer_time_later', { requestId: day.id, error: err.message }));
}
/** POST /api/admin/street-days/:id/duty { action: name | accept | decline | withdraw | call_off, role?: primary | backup, date?, user_id?, until?, note? } */
async function act(dayId, userId, body = {}) {
  const day = await store.getDay(dayId);
  if (!day) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that Crew Day.');
  const date = String(body.date || day.service_date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !pilot.needsDuty(date, day)) throw invalid('Pick the date.', 'date');
  if (date < rules.todayIn(day.timezone)) throw invalid('That date is over.', 'date');
  if (body.role !== undefined && !ROLES.includes(body.role)) throw invalid('Say whether this person is first or the backup.', 'role');
  const note = require('./bookings').text(body.note, 300) || null;
  if (body.action === 'name') return name(day, date, body.role || 'primary', userId, body);
  if (body.action === 'call_off') {
    if (!note || note.length < 5) throw invalid('Say why, in a few words.', 'note');
    return callOff(day.id, date, { userId, note });
  }
  if (!['accept', 'decline', 'withdraw'].includes(body.action)) throw invalid('Name somebody, accept, decline, withdraw or call it off.', 'action');
  // Whoever answers is in one of the two places, or was asked to take one over: which one is looked up, and never two.
  const isNext = (duty, role) => standing(slot(duty, role)) && String(slot(duty, role).next?.user_id) === String(userId);
  const isIn = (duty, role) => String(slot(duty, role)?.user_id) === String(userId);
  const roleIn = (duty) => (body.role ? [body.role] : [...ROLES.filter((role) => isNext(duty, role)), ...ROLES.filter((role) => isIn(duty, role) && !slot(duty, role).withdrawn_at), ...ROLES.filter((role) => isIn(duty, role)), 'primary'])[0];
  const mine = (one) => {
    if (!one?.user_id || one.withdrawn_at) throw refuse('NOT_NAMED', 'Nobody is named for this date.');
    if (String(one.user_id) !== String(userId)) throw new CrewDayError(403, 'NOT_YOURS', `Only ${one.name} can say this.`);
  };
  let role = 'primary';
  if (body.action === 'accept') {
    let stood = false;
    const { day: saved, changed } = await write(day.id, date, (duty, now) => {
      notOver(duty);
      role = roleIn(duty);
      stood = pilot.dutyStands(now, date);
      const one = slot(duty, role);
      if (isNext(duty, role)) return put(duty, role, { ...one.next, accepted_at: nowIso() });
      mine(one);
      const { next: _next, ...rest } = role === 'primary' ? Object.fromEntries(Object.entries(one).filter(([key]) => !(key in ofDate(duty)))) : one;
      return one.accepted_at ? null : put(duty, role, { ...rest, accepted_at: nowIso() });
    });
    if (changed) {
      await event(saved, userId, 'operator', 'duty_accepted', { date, role, until: slot(dutyOf(saved, date), role).until });
      if (!stood && pilot.dutyStands(saved, date)) {
        await retime(saved, date);
        if (saved.kind !== 'request') await notices().dutyStands(saved, date).catch(() => {});
      }
    }
    return saved;
  }
  let onlyNext = false;
  const { day: saved, changed } = await write(day.id, date, (duty) => {
    role = roleIn(duty);
    const one = slot(duty, role);
    onlyNext = isNext(duty, role);
    if (onlyNext) { const { next: _next, ...rest } = one; return role === 'backup' ? put(duty, role, rest) : rest; }
    // After that noon the date goes on without them, and why is written down.
    const decided = standing(one) && isIn(duty, role) && DateTime.now() >= decideBy(date, day.timezone);
    if (decided && (!note || note.length < 5)) throw invalid('Say why, in a few words. The day goes on without you.', 'note');
    if (one?.withdrawn_at && isIn(duty, role)) return null;
    mine(one);
    const gone = { ...one, withdrawn_at: nowIso(), ...(note ? { note } : {}) };
    const left = role === 'backup' ? put(duty, role, gone) : gone;
    // Both stood at noon, also when the clock hadn't come by yet. Each time somebody drops out after it is a thing of its own (./alarms.js).
    return decided && (duty.decided_at || both(duty)) ? { ...left, decided_at: duty.decided_at || nowIso(), lost_at: nowIso() } : left;
  });
  if (changed && onlyNext) await event(saved, userId, 'operator', 'duty_declined', { date, role, ...(note ? { note } : {}) });
  else if (changed) {
    const now = dutyOf(saved, date);
    await event(saved, userId, 'operator', slot(now, role).accepted_at ? 'duty_withdrawn' : 'duty_declined', { date, role, ...(note ? { note } : {}) });
    const left = slot(now, other(role));
    await retime(saved, date);
    await notices().dutyGone(saved, date, await reservedOn(saved.id, date), { left: standing(left) ? left.name : null, decided: Boolean(now.decided_at) }).catch(() => {});
    if (now.decided_at) require('./alarms').soon();
  }
  return saved;
}
/** Names one of the two. Somebody who stands stays on duty until the new one has accepted. */
async function name(day, date, role, userId, body) {
  const to = (await require('./caseFile').staff()).find((one) => String(one.id) === String(body.user_id || ''));
  if (!to) throw invalid('Pick somebody on staff.', 'user_id');
  const least = pilot.dutyUntil(date, day);
  const until = body.until ? DateTime.fromISO(String(body.until), { zone: day.timezone }) : least;
  if (!until.isValid || until < least) throw invalid(`On duty until ${rules.formatDeadline(least.toUTC().toISO(), day.timezone)} at least.`, 'until');
  if (until > DateTime.fromISO(date, { zone: day.timezone }).plus({ days: LONGEST_DAYS })) throw invalid('Pick a time in the week after.', 'until');
  const next = { id: crypto.randomUUID(), user_id: to.id, name: to.name, until: until.toUTC().toISO(), named_at: nowIso(), named_by: userId };
  const { day: saved, changed } = await write(day.id, date, (duty) => {
    notOver(duty);
    const there = slot(duty, other(role));
    if (there && !there.withdrawn_at && [there.user_id, there.next?.user_id].some((id) => String(id) === String(to.id))) throw invalid(`${to.name} is already ${NAMES[other(role)]}. The two have to be different people.`, 'user_id');
    const one = slot(duty, role);
    const asked = standing(one) ? (one.user_id === next.user_id ? one : one.next) : one;
    if (asked?.user_id === next.user_id && asked.until === next.until && !asked.withdrawn_at) return null;
    return standing(one) && one.user_id !== next.user_id ? (role === 'backup' ? put(duty, role, { ...one, next }) : { ...duty, next }) : put(duty, role, next);
  });
  if (changed) {
    await event(saved, userId, 'operator', 'duty_named', { date, role, user_id: to.id, name: to.name, until: next.until });
    if (String(to.id) !== String(userId)) await notices().dutyAsked(saved, date, { ...next, role }).catch(() => {});
  }
  return saved;
}

/** Return visits of this day's homes that were agreed, or offered, for a date. */
const returnsOn = (rows, date) => rows.filter((b) => { const { return: visit, offer } = b.proposal?.case || {}; return b.problem_status === 'open' && ((visit?.status === 'booked' && visit.date === date) || (offer?.status === 'open' && offer.kind === 'finish' && offer.date === date)); });

/** Nothing takes place on this date any more. `note`: a person decided it; else not both had accepted in time. Once for each date. */
async function callOff(dayId, date, { userId = null, note = null } = {}) {
  const { day, changed } = await write(dayId, date, (duty) => {
    if (duty?.off_at || (!note && (both(duty) || duty?.decided_at))) return null;
    const gone = (one) => { const { next: _next, ...rest } = one || {}; return { ...rest, ...(standing(one) ? { withdrawn_at: nowIso() } : {}) }; };
    return { ...gone(duty), ...(duty?.backup ? { backup: gone(duty.backup) } : {}), off_at: nowIso(), ...(note ? { off_note: note, off_by: userId } : {}) };
  });
  // Whoever wrote it tells everybody. Only when that server stopped halfway are the homes that are still there told by the next run.
  if (!changed && !(Date.now() - Date.parse(dutyOf(day, date)?.off_at) > TELLING_MS)) return day;
  const changes = require('./changes');
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id)) || [];
  const theirs = rows.filter((b) => ((b.service_date === date && rules.ON_ROUTE.includes(b.status)) || (b.status === 'new_dates' && b.proposal?.dates?.some((d) => d.date === date))) && !b.started_at);
  const back = returnsOn(rows, date);
  const rain = day.pilot?.rain_date;
  const usable = rain && date === day.service_date && rain.date !== date && rain.date > rules.todayIn(day.timezone) && pilot.mayMoveTo(day, rain.date) && !(await require('./days').rainClashes(day)).length
    && await require('./insured').covers(day.business_user_id, rain.date);
  const dates = usable ? [{ date: rain.date, window_start: rules.hhmm(rain.window_start), window_end: rules.hhmm(rain.window_end) }] : [];
  const proposal = { id: crypto.randomUUID(), reason: 'unsure', dates, note: null, sent_at: nowIso(), deadline_at: dates.length ? changes.deadlineFor(day, dates) : DateTime.now().plus({ hours: ANSWER_HOURS }).toUTC().toISO() };
  let saved = day;
  // Nobody new asks for a day that doesn't run.
  if (date === day.service_date && OPENED.includes(day.status)) {
    const { data, error } = await supabaseAdmin.from('CrewDay').update({ booking_closes_at: DateTime.min(DateTime.fromISO(day.booking_closes_at), DateTime.now()).toUTC().toISO(), ...(dates.length ? { proposed_dates: { ...proposal, homes: theirs.length } } : {}), updated_at: nowIso() }).eq('id', day.id).select('*').single();
    if (error) throw store.unavailable('duty_off', error);
    saved = data;
  }
  let homes = 0;
  for (const home of theirs) {
    // Another day it may still pick stays open to it.
    const left = home.status === 'new_dates' ? home.proposal.dates.filter((d) => d.date !== date) : [];
    // One whose sales tax was confirmed for its date can't pick another one yet (./workTax.js).
    const own = require('./workTax').staysOnDate(home) ? { ...proposal, dates: [], deadline_at: DateTime.now().plus({ hours: ANSWER_HOURS }).toUTC().toISO() } : proposal;
    if (await changes.offerHome(saved, home, left.length ? { ...home.proposal, id: crypto.randomUUID(), dates: left } : own)) homes += 1; // eslint-disable-line no-await-in-loop -- eight at most
  }
  let returns = 0;
  for (const home of back) if (await returnOff(saved, home, date)) returns += 1; // eslint-disable-line no-await-in-loop -- few
  if (changed || homes || returns) {
    await event(saved, userId, note ? 'operator' : 'system', 'duty_called_off', { date, homes, returns, ...(note ? { note } : {}) });
    if (homes || returns || (changed && date === day.service_date && OPENED.includes(day.status))) {
      await notices().dutyOff(saved, date, { homes, returns, offered: dates.length > 0 }).catch(() => {});
      await notices().dutyCalledOff(saved, date, { homes, returns, note }).catch(() => {});
    }
  }
  return endWhenEmpty(saved);
}
/** Once no home is left on a day whose own Saturday was called off, it ends, as called off by Pantopus. One that a home moved from, and that did work for it, finishes as any other. */
async function endWhenEmpty(day, known = null) {
  if (!OPENED.includes(day.status) || !pilot.calledOff(day)) return day;
  const rows = known || (await store.bookingsByDay([day.id])).get(String(day.id)) || [];
  if (rows.some((b) => rules.COMMITTED.includes(b.status) || b.done_at)) return day;
  try {
    const ended = await require('./days').update(day, { status: 'cancelled', cancelled_by: 'operator', cancel_reason: 'It can\'t take place.', cancelled_at: nowIso(), proposed_dates: null }, OPENED);
    await store.addEvent({ day: ended, actorRole: 'system', kind: 'day_cancelled', data: { nobody_on_duty: true }, visibleTo: 'both' });
    // Whoever had only asked, or waited for a spot.
    await require('./changes').endAfterCallingOff(ended);
    return ended;
  } catch (err) {
    logger.warn('crewDay.day_off_not_ended', { crewDayId: day.id, error: err.message });
    return day;
  }
}
/** A free return visit that can't be made that day: the case goes on, and the crew offers another one. */
async function returnOff(day, home, date) {
  const bookings = require('./bookings');
  try {
    const off = await bookings.transition(home, [home.status], { access_note: null, problem_due_at: require('./problems').dueAt(home, day), proposal: { ...home.proposal, case: { ...home.proposal.case, offer: null, return: null } } }, (q) => q.eq('updated_at', home.updated_at).eq('problem_status', 'open'));
    await store.addEvent({ day, booking: off, actorRole: 'system', kind: 'return_off', data: { date }, visibleTo: 'both' });
    await notices().caseAnswered(day, off, `The return visit on ${rules.formatDay(date)} can't take place`, 'The crew offers you another day. Your report stays open, and payment waits.').catch(() => {});
    return true;
  } catch (err) {
    logger.warn('crewDay.return_not_off', { bookingId: home.id, error: err.message });
    return false;
  }
}

/** The clock's run: at noon of the day before each date is decided, once. Answers how many don't take place. */
async function run(now = new Date()) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').in('status', ['open', 'in_progress', 'done']).eq('pilot->>payout_rules', '1').limit(500);
  if (error) throw store.unavailable('duty_due', error);
  const rowsOf = await store.bookingsByDay((data || []).map((day) => day.id));
  let off = 0;
  for (const day of data || []) {
    const rows = rowsOf.get(String(day.id)) || [];
    await endWhenEmpty(day, rows); // eslint-disable-line no-await-in-loop -- few days were ever called off
    // Also a date a home moved to and nobody was ever asked for.
    const dates = new Set([...Object.keys(day.pilot.duty || {}), ...rows.filter((b) => rules.ON_ROUTE.includes(b.status) && !b.started_at && !b.missed_at).map((b) => b.service_date)]);
    for (const date of [...dates].filter((one) => pilot.needsDuty(one, day))) {
      const duty = dutyOf(day, date);
      if (date < rules.todayIn(day.timezone, now) || duty?.decided_at || duty?.off_at || DateTime.fromJSDate(now) < decideBy(date, day.timezone)) continue; // eslint-disable-line no-continue
      /* eslint-disable no-await-in-loop -- few dates are due */
      if (both(duty)) {
        const { day: saved, changed } = await write(day.id, date, (one) => (both(one) && !one.decided_at ? { ...one, decided_at: now.toISOString() } : null));
        if (changed) await event(saved, null, 'system', 'duty_decided', { date });
        continue; // eslint-disable-line no-continue
      }
      const open = rows.some((b) => (b.service_date === date && rules.ON_ROUTE.includes(b.status) && !b.started_at && !b.missed_at) || (b.status === 'new_dates' && b.proposal?.dates?.some((d) => d.date === date))) || returnsOn(rows, date).length;
      // The day itself is off also when no home is on it: it would take its week for nothing.
      if (!open && (date !== day.service_date || !OPENED.includes(day.status))) continue; // eslint-disable-line no-continue
      await callOff(day.id, date);
      off += 1;
      /* eslint-enable no-await-in-loop */
    }
  }
  return off;
}

async function reservedOn(dayId, date) {
  const rows = (await store.bookingsByDay([dayId])).get(String(dayId)) || [];
  return rows.filter((b) => b.service_date === date && rules.ON_ROUTE.includes(b.status) && !b.missed_at).length + returnsOn(rows, date).length;
}

const ORDER = ['nobody', 'one', 'wanted', 'asked', 'both', 'called_off'];
const person = (one, timezone) => (one?.user_id ? { state: one.withdrawn_at ? 'withdrawn' : one.accepted_at ? 'accepted' : 'asked', user_id: one.user_id, name: one.name, until: one.until, until_text: rules.formatDeadline(one.until, timezone), note: one.note || null,
  next: one.next ? { user_id: one.next.user_id, name: one.next.name, until_text: rules.formatDeadline(one.next.until, timezone) } : null } : null);
/** One date for staff. `state` is about both together; `state` of `primary` and of `backup` about each. */
function view(day, date, reserved) {
  const duty = dutyOf(day, date);
  const [first, backup] = ROLES.map((role) => person(slot(duty, role), day.timezone));
  const there = [first, backup].filter((one) => one?.state === 'accepted');
  const gone = [first, backup].some((one) => one?.state === 'withdrawn');
  const state = duty.off_at ? 'called_off' : there.length === 2 ? 'both' : there.length ? 'one' : gone ? 'nobody' : first || backup ? 'asked' : 'wanted';
  const homes = `${reserved} ${reserved === 1 ? 'home is' : 'homes are'} reserved`;
  const last = rules.formatDeadline(decideBy(date, day.timezone).toUTC().toISO(), day.timezone);
  const falls = reserved ? ` ${homes}. If not both have accepted by ${last}, the day doesn't take place.` : '';
  const goesOn = there.length ? `The day goes on with ${there[0].name}. Name somebody else now.` : 'Nobody is on duty. No visit that hasn\'t begun may begin. Name somebody now, or call the rest off.';
  const until = rules.formatDeadline(pilot.dutyUntil(date, day).toUTC().toISO(), day.timezone);
  const short = state === 'both' && !pilot.dutyStands(day, date);
  const each = (one, role) => (!one ? (role === 'backup' ? 'No backup is named.' : 'Nobody is named to be first.') : { accepted: `${one.name} is ${NAMES[role]} until ${one.until_text}.`, asked: `${one.name} hasn't accepted yet to be ${NAMES[role]}.`, withdrawn: `${one.name} can't be ${NAMES[role]}.` }[one.state] + (one.next ? ` ${one.next.name} was asked to take over.` : ''));
  const text = state === 'called_off' ? `This day doesn't take place.${duty.off_note ? ` ${duty.off_note}` : ''}` : state === 'wanted' ? 'A crew wants this day. Name who is on duty, and a backup.'
    : [each(first, 'primary'), each(backup, 'backup'), ...(short ? [`This day needs both until ${until}. Name them again until then.`] : state === 'both' ? [] : [`Nothing new is taken for this day.${duty.decided_at ? ` ${goesOn}` : falls}`])].join(' ');
  return { crew_day_id: day.id, title: day.title, date, date_text: rules.formatDay(date, { long: true }), state, primary: first, backup, stands: state === 'both' && !short, decided: Boolean(duty.decided_at), reserved, on_request: day.kind === 'request', note: duty.off_note || first?.note || backup?.note || null,
    decide_by: decideBy(date, day.timezone).toUTC().toISO(), decide_by_text: last, least_until_text: until, text };
}
/** Every date that is wanted, asked for, stands or was given up, the ones without anybody first. For staff. */
async function list() {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').not('pilot->duty', 'is', null).not('status', 'in', '(cancelled,done,offer_ready,no_crew)').is('fulfilled_by', null).limit(200);
  if (error) throw store.unavailable('duty_list', error);
  const found = (data || []).flatMap((day) => Object.keys(day.pilot.duty).filter((date) => date >= rules.todayIn(day.timezone)).map((date) => ({ day, date })));
  const out = await Promise.all(found.map(async ({ day, date }) => view(day, date, await reservedOn(day.id, date))));
  return out.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.date.localeCompare(b.date));
}
/** The same for one day. */
async function forDay(day) {
  return Promise.all(Object.keys(day.pilot?.duty || {}).sort().map(async (date) => view(day, date, await reservedOn(day.id, date))));
}

module.exports = { returnsOn, want, must, mayMove, write, handOver, act, callOff, run, list, forDay };
