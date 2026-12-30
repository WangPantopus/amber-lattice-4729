'use strict';

/**
 * Who at Pantopus is on duty for a Saturday of the pilot (docs/product/crew-day/README.md). No Saturday visit is taken without somebody
 * who was named, until Monday noon at least, and who accepted it themself.
 *
 * It stands on the day, `pilot.duty` by date: { id, user_id, name, until, named_at, accepted_at } or { wanted_at }, or with
 * `withdrawn_at`. Every step is an event as well. When somebody withdraws, nothing new is taken for that Saturday, and what is
 * reserved stays until a person decides.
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
const dutyOf = (day, date) => day.pilot?.duty?.[date] || null;
/** Monday noon after this Saturday, where the day is. */
const leastUntil = (date, timezone) => DateTime.fromISO(date, { zone: timezone }).plus({ days: 2 }).set({ hour: 12 });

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

/** POST /api/admin/street-days/:id/duty { action: name | accept | decline | withdraw, date?, user_id?, until?, note? } */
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
    const { day: saved, changed } = await write(day.id, date, (duty) => (duty?.user_id === next.user_id && duty.until === next.until && !duty.withdrawn_at ? null : next));
    if (changed) {
      await event(saved, userId, 'operator', 'duty_named', { date, user_id: to.id, name: to.name, until: next.until });
      if (String(to.id) !== String(userId)) await notices().dutyAsked(saved, date, dutyOf(saved, date)).catch(() => {});
    }
    return saved;
  }
  if (!['accept', 'decline', 'withdraw'].includes(body.action)) throw invalid('Name somebody, accept, decline or withdraw.', 'action');
  const mine = (duty) => {
    if (!duty?.user_id || duty.withdrawn_at) throw refuse('NOT_NAMED', 'Nobody is named for this Saturday.');
    if (String(duty.user_id) !== String(userId)) throw new CrewDayError(403, 'NOT_YOURS', `Only ${duty.name} can say this.`);
  };
  if (body.action === 'accept') {
    const { day: saved, changed } = await write(day.id, date, (duty) => { mine(duty); return duty.accepted_at ? null : { ...duty, accepted_at: nowIso() }; });
    if (changed) {
      await event(saved, userId, 'operator', 'duty_accepted', { date, until: dutyOf(saved, date).until });
      await notices().dutyStands(saved, date).catch(() => {});
    }
    return saved;
  }
  const { day: saved, changed } = await write(day.id, date, (duty) => { if (duty?.withdrawn_at && String(duty.user_id) === String(userId)) return null; mine(duty); return { ...duty, withdrawn_at: nowIso(), ...(note ? { note } : {}) }; });
  if (changed) {
    await event(saved, userId, 'operator', dutyOf(saved, date).accepted_at ? 'duty_withdrawn' : 'duty_declined', { date, ...(note ? { note } : {}) });
    await notices().dutyGone(saved, date, await reservedOn(saved.id, date)).catch(() => {});
  }
  return saved;
}

async function reservedOn(dayId, date) {
  const rows = (await store.bookingsByDay([dayId])).get(String(dayId)) || [];
  return rows.filter((b) => b.service_date === date && [...rules.ON_ROUTE, 'new_dates'].includes(b.status) && !b.missed_at).length;
}

const ORDER = ['withdrawn', 'wanted', 'asked', 'accepted'];
function view(day, date, reserved) {
  const duty = dutyOf(day, date);
  const state = duty.withdrawn_at ? 'withdrawn' : duty.accepted_at ? 'accepted' : duty.user_id ? 'asked' : 'wanted';
  const until = duty.until ? rules.formatDeadline(duty.until, day.timezone) : null;
  const homes = `${reserved} ${reserved === 1 ? 'home is' : 'homes are'} reserved`;
  const text = { withdrawn: `${duty.name} can't be on duty. ${reserved ? `${homes}. Name somebody else, or decide with the crew.` : 'Name somebody else.'} Nothing new is taken for this day.`, wanted: 'A crew wants this Saturday. Name who is on duty.',
    asked: `${duty.name} hasn't accepted yet.`, accepted: `${duty.name} is on duty until ${until}.` }[state];
  return { crew_day_id: day.id, title: day.title, date, date_text: rules.formatDay(date, { long: true }), state, user_id: duty.user_id || null, name: duty.name || null, until: duty.until || null, until_text: until, reserved, note: duty.note || null, text };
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

module.exports = { must, act, list, forDay };
