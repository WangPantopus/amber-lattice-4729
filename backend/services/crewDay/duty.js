'use strict';

/**
 * Who at Pantopus is on duty for a Saturday of the pilot (docs/product/crew-day/README.md). No Saturday visit is taken without somebody
 * who was named, until Monday noon at least, and who accepted it themself.
 *
 * It stands on the day, `pilot.duty` by date: { id, user_id, name, until, named_at, accepted_at } or { wanted_at }, or with
 * `withdrawn_at`. Somebody who is to take over stands in `next` until they accept, and the first one stays on duty until then. Every
 * step is an event as well.
 *
 * When somebody withdraws, nothing new is taken for that Saturday and no card is held. If nobody has accepted by noon on the Friday
 * before, what was to be that day doesn't take place: holds are let go, each home may take another day or end free, and nobody pays.
 * That is final: nobody can be named for that date any more, the day gives its week back, and once no home is left on it, it ends as
 * called off by Pantopus, never by the crew. After that noon nobody simply withdraws: somebody else accepts first, or staff decide by hand, with a reason. Work that has begun
 * is finished. A crew reads that Pantopus had nobody, a home that the day can't take place; why is for staff.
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
const dutyOf = (day, date) => day.pilot?.duty?.[date] || null;
/** Monday noon after this Saturday, where the day is. */
const leastUntil = (date, timezone) => DateTime.fromISO(date, { zone: timezone }).plus({ days: 2 }).set({ hour: 12 });

/** Until when somebody may still accept. */
const decideBy = (date, timezone) => DateTime.fromISO(date, { zone: timezone }).minus({ days: 1 }).set({ hour: 12 });
/** A date that was called off stays called off: its homes were told, and another day may have its week. */
const notOver = (duty) => { if (duty?.off_at) throw refuse('CALLED_OFF', 'This Saturday was called off and its homes were told. The crew can open another day.'); };
const standing = (duty) => Boolean(duty?.accepted_at) && !duty.withdrawn_at;

/** Writes what stands for a date. `change(duty)` answers the new one, or null to leave it; asked again when the day changed meanwhile. */
async function write(dayId, date, change) {
  for (let left = 5; left > 0; left -= 1) {
    /* eslint-disable no-await-in-loop -- again only when something else was written */
    const day = await store.getDay(dayId, { kind: 'offer' });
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

/** Refuses a Saturday nobody is on duty for. When a crew asks, staff hear that it wants one, once. */
async function must(day, date, reader = 'crew', kind = 'visit') {
  if (pilot.dutyStands(day, date)) return;
  if (reader === 'crew' && day.id) {
    const { day: now, changed } = await write(day.id, date, (duty) => (duty ? null : { wanted_at: nowIso() }));
    if (changed) {
      await event(now, null, 'system', 'duty_wanted', { date });
      await notices().dutyWanted(now, date).catch((err) => logger.warn('crewDay.duty_untold', { crewDayId: day.id, error: err.message }));
    } else if (pilot.dutyStands(now, date)) return;
  }
  throw refuse('NEEDS_DUTY', reader === 'crew' ? pilot.DUTY_TEXT[kind] : pilot.DUTY_TEXT.home);
}

/** POST /api/admin/street-days/:id/duty { action: name | accept | decline | withdraw | call_off, date?, user_id?, until?, note? } */
async function act(dayId, userId, body = {}) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  if (!day) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that Crew Day.');
  const date = String(body.date || day.service_date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !pilot.needsDuty(date)) throw invalid('Pick the Saturday.', 'date');
  if (date < rules.todayIn(day.timezone)) throw invalid('That Saturday is over.', 'date');
  const note = require('./bookings').text(body.note, 300) || null;
  if (body.action === 'name') {
    const to = (await require('./caseFile').staff()).find((one) => String(one.id) === String(body.user_id || ''));
    if (!to) throw invalid('Pick somebody on staff.', 'user_id');
    const until = body.until ? DateTime.fromISO(String(body.until), { zone: day.timezone }) : leastUntil(date, day.timezone);
    if (!until.isValid || until < leastUntil(date, day.timezone)) throw invalid(`On duty until Monday noon at least, ${rules.formatDeadline(leastUntil(date, day.timezone).toUTC().toISO(), day.timezone)}.`, 'until');
    if (until > DateTime.fromISO(date, { zone: day.timezone }).plus({ days: LONGEST_DAYS })) throw invalid('Pick a time in the week after.', 'until');
    const next = { id: crypto.randomUUID(), user_id: to.id, name: to.name, until: until.toUTC().toISO(), named_at: nowIso(), named_by: userId };
    const { day: saved, changed } = await write(day.id, date, (duty) => {
      notOver(duty);
      const asked = standing(duty) ? (duty.user_id === next.user_id ? duty : duty.next) : duty;
      if (asked?.user_id === next.user_id && asked.until === next.until && !asked.withdrawn_at) return null;
      // Whoever is on duty stays it until the next one has accepted.
      return standing(duty) && duty.user_id !== next.user_id ? { ...duty, next } : next;
    });
    if (changed) {
      await event(saved, userId, 'operator', 'duty_named', { date, user_id: to.id, name: to.name, until: next.until });
      if (String(to.id) !== String(userId)) await notices().dutyAsked(saved, date, next).catch(() => {});
    }
    return saved;
  }
  if (body.action === 'call_off') {
    if (!note || note.length < 5) throw invalid('Say why, in a few words.', 'note');
    return callOff(day.id, date, { userId, note });
  }
  if (!['accept', 'decline', 'withdraw'].includes(body.action)) throw invalid('Name somebody, accept, decline, withdraw or call it off.', 'action');
  const isNext = (duty) => standing(duty) && String(duty.next?.user_id) === String(userId);
  const mine = (duty) => {
    if (!duty?.user_id || duty.withdrawn_at) throw refuse('NOT_NAMED', 'Nobody is named for this Saturday.');
    if (String(duty.user_id) !== String(userId)) throw new CrewDayError(403, 'NOT_YOURS', `Only ${duty.name} can say this.`);
  };
  if (body.action === 'accept') {
    let stood = false;
    const { day: saved, changed } = await write(day.id, date, (duty) => { notOver(duty); stood = standing(duty); if (isNext(duty)) return { ...duty.next, accepted_at: nowIso() }; mine(duty); return duty.accepted_at ? null : { ...duty, accepted_at: nowIso() }; });
    if (changed) {
      await event(saved, userId, 'operator', 'duty_accepted', { date, until: dutyOf(saved, date).until });
      if (!stood) await notices().dutyStands(saved, date).catch(() => {});
    }
    return saved;
  }
  let onlyNext = false;
  const { day: saved, changed } = await write(day.id, date, (duty) => {
    onlyNext = isNext(duty);
    if (onlyNext) { const { next: _next, ...rest } = duty; return rest; }
    if (standing(duty) && String(duty.user_id) === String(userId) && DateTime.now() >= decideBy(date, day.timezone)) throw refuse('TOO_LATE', 'Friday noon is over. Name somebody else and let them accept first, or call the day off with a reason.');
    if (duty?.withdrawn_at && String(duty.user_id) === String(userId)) return null; mine(duty); return { ...duty, withdrawn_at: nowIso(), ...(note ? { note } : {}) };
  });
  if (changed && onlyNext) await event(saved, userId, 'operator', 'duty_declined', { date, ...(note ? { note } : {}) });
  else if (changed) {
    await event(saved, userId, 'operator', dutyOf(saved, date).accepted_at ? 'duty_withdrawn' : 'duty_declined', { date, ...(note ? { note } : {}) });
    await notices().dutyGone(saved, date, await reservedOn(saved.id, date)).catch(() => {});
  }
  return saved;
}

/** Return visits of this day's homes that were agreed, or offered, for a date. */
const returnsOn = (rows, date) => rows.filter((b) => { const { return: visit, offer } = b.proposal?.case || {}; return b.problem_status === 'open' && ((visit?.status === 'booked' && visit.date === date) || (offer?.status === 'open' && offer.kind === 'finish' && offer.date === date)); });

/** Nothing takes place on this Saturday any more. `note`: a person decided it; else nobody accepted in time. Once for each date. */
async function callOff(dayId, date, { userId = null, note = null } = {}) {
  const { day, changed } = await write(dayId, date, (duty) => {
    if (duty?.off_at || (!note && standing(duty))) return null;
    const { next: _next, ...rest } = duty || {};
    return { ...rest, off_at: nowIso(), ...(standing(duty) ? { withdrawn_at: nowIso() } : {}), ...(note ? { note, off_by: userId } : {}) };
  });
  // Whoever wrote it tells everybody. Only when that server stopped halfway are the homes that are still there told by the next run.
  if (!changed && !(Date.now() - Date.parse(dutyOf(day, date)?.off_at) > TELLING_MS)) return day;
  const changes = require('./changes');
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id)) || [];
  const theirs = rows.filter((b) => ((b.service_date === date && rules.ON_ROUTE.includes(b.status)) || (b.status === 'new_dates' && b.proposal?.dates?.some((d) => d.date === date))) && !b.started_at);
  const back = returnsOn(rows, date);
  const rain = day.pilot?.rain_date;
  const usable = rain && date === day.service_date && rain.date !== date && rain.date > rules.todayIn(day.timezone) && pilot.dutyStands(day, rain.date) && !(await require('./days').rainClashes(day)).length;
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
    if (await changes.offerHome(saved, home, left.length ? { ...home.proposal, id: crypto.randomUUID(), dates: left } : proposal)) homes += 1; // eslint-disable-line no-await-in-loop -- eight at most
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
async function endWhenEmpty(day) {
  if (!OPENED.includes(day.status) || !pilot.calledOff(day)) return day;
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id)) || [];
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

/** The clock's run: Saturdays nobody accepted by Friday noon. Answers how many. */
async function run(now = new Date()) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').in('status', ['open', 'in_progress', 'done']).not('pilot->duty', 'is', null).limit(200);
  if (error) throw store.unavailable('duty_due', error);
  let off = 0;
  for (const day of data || []) {
    await endWhenEmpty(day); // eslint-disable-line no-await-in-loop -- few days were ever called off
    for (const [date, duty] of Object.entries(day.pilot.duty)) {
      if (date < rules.todayIn(day.timezone, now) || standing(duty) || DateTime.fromJSDate(now) < decideBy(date, day.timezone)) continue; // eslint-disable-line no-continue
      const rows = (await store.bookingsByDay([day.id])).get(String(day.id)) || []; // eslint-disable-line no-await-in-loop -- few days have one
      const open = rows.some((b) => (b.service_date === date && rules.ON_ROUTE.includes(b.status) && !b.started_at) || (b.status === 'new_dates' && b.proposal?.dates?.some((d) => d.date === date))) || returnsOn(rows, date).length;
      // The day itself is off also when no home is on it: it would take its week for nothing.
      if (!open && (date !== day.service_date || duty.off_at || !OPENED.includes(day.status))) continue; // eslint-disable-line no-continue
      await callOff(day.id, date); // eslint-disable-line no-await-in-loop
      off += 1;
    }
  }
  return off;
}

async function reservedOn(dayId, date) {
  const rows = (await store.bookingsByDay([dayId])).get(String(dayId)) || [];
  return rows.filter((b) => b.service_date === date && rules.ON_ROUTE.includes(b.status) && !b.missed_at).length + returnsOn(rows, date).length;
}

const ORDER = ['withdrawn', 'wanted', 'asked', 'accepted', 'called_off'];
function view(day, date, reserved) {
  const duty = dutyOf(day, date);
  const state = duty.off_at ? 'called_off' : duty.withdrawn_at ? 'withdrawn' : duty.accepted_at ? 'accepted' : duty.user_id ? 'asked' : 'wanted';
  const until = duty.until ? rules.formatDeadline(duty.until, day.timezone) : null;
  const homes = `${reserved} ${reserved === 1 ? 'home is' : 'homes are'} reserved`;
  const last = rules.formatDeadline(decideBy(date, day.timezone).toUTC().toISO(), day.timezone);
  const text = { withdrawn: `${duty.name} can't be on duty. ${reserved ? `${homes}. If nobody accepts by ${last}, it doesn't take place.` : 'Name somebody else.'} Nothing new is taken for this day.`, wanted: 'A crew wants this Saturday. Name who is on duty.',
    asked: `${duty.name} hasn't accepted yet.${reserved ? ` ${homes}. If nobody accepts by ${last}, it doesn't take place.` : ''}`, accepted: `${duty.name} is on duty until ${until}.${duty.next ? ` ${duty.next.name} was asked to take over.` : ''}`, called_off: 'This Saturday was called off. Nobody pays.' }[state];
  return { crew_day_id: day.id, title: day.title, date, date_text: rules.formatDay(date, { long: true }), state, user_id: duty.user_id || null, name: duty.name || null, until: duty.until || null, until_text: until, reserved, note: duty.note || null, decide_by: decideBy(date, day.timezone).toUTC().toISO(), decide_by_text: last, next: duty.next ? { user_id: duty.next.user_id, name: duty.next.name, until_text: rules.formatDeadline(duty.next.until, day.timezone) } : null, text };
}
/** Every Saturday that is wanted, asked for, stands or was given up, the ones without anybody first. For staff. */
async function list() {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').not('pilot->duty', 'is', null).not('status', 'in', '(cancelled,done)').limit(200);
  if (error) throw store.unavailable('duty_list', error);
  const found = (data || []).flatMap((day) => Object.keys(day.pilot.duty).filter((date) => date >= rules.todayIn(day.timezone)).map((date) => ({ day, date })));
  const out = await Promise.all(found.map(async ({ day, date }) => view(day, date, await reservedOn(day.id, date))));
  return out.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.date.localeCompare(b.date));
}
/** The same for one day. */
async function forDay(day) {
  return Promise.all(Object.keys(day.pilot?.duty || {}).sort().map(async (date) => view(day, date, await reservedOn(day.id, date))));
}

module.exports = { must, act, callOff, run, list, forDay };
