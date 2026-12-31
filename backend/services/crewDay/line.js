'use strict';

/**
 * Who comes first in a day's line (docs/product/crew-day/README.md, D16). By itself it is whoever waited longest. Somebody at Pantopus may put a home that is in line before the
 * others, for a reason they write down: it gets the next place that opens.
 *
 *  - It takes no place from anybody. A home that was asked already keeps its price and its time, and whoever reserved keeps its visit.
 *  - Who did it, when and why stays on record for staff, also when it's taken back. No home and no crew reads of it, and nobody in line is told a position anyway.
 *  - It counts for one place: once the home was asked it stands in line like any other.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const KIND = 'line_first';
// Two servers that hand out places at once have to go by the same order (./bookings.js, offerSpots). Whoever is reading the line right now may not have seen this: it counts a moment later.
const SETTLES_MS = 5000;
const refuse = (code, message) => new CrewDayError(409, code, message);

/** Everything staff ever did to this day's line, the oldest first. */
async function eventsOf(dayId) {
  const rows = await require('./clock').everyRow(() => supabaseAdmin.from('CrewDayEvent').select('id, booking_id, actor_user_id, data, created_at').eq('crew_day_id', dayId).eq('kind', KIND), KIND);
  return rows.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}
/** Map of booking id → the event by which it comes first now, in the order that was given. */
function standing(events) {
  const now = new Map();
  for (const e of events) { now.delete(String(e.booking_id)); if (e.data.on) now.set(String(e.booking_id), e); }
  return now;
}

/** The homes of this day that come before everybody else in line: rows, the first one first. */
async function firstOnes(dayId, now = Date.now()) {
  const ahead = standing((await eventsOf(dayId)).filter((e) => Date.parse(e.created_at) <= now - SETTLES_MS));
  if (!ahead.size) return [];
  const { data, error } = await store.inParts([...ahead.keys()], 50, (some) => supabaseAdmin.from('CrewDayBooking').select('*').in('id', some).eq('status', 'waitlisted'));
  if (error) throw store.unavailable('line_first_homes', error);
  const order = [...ahead.keys()];
  return data.sort((a, b) => order.indexOf(String(a.id)) - order.indexOf(String(b.id)));
}
/** It was asked: from now on it stands in line like any other. */
const used = (day, booking) => store.addEvent({ day, booking, actorRole: 'system', kind: KIND, data: { on: false, asked: true }, visibleTo: 'operator' });

/** POST /visits/:id/line { first, note }: staff puts a home before the others in line, or takes that back. Answers the day's line. */
async function act(bookingId, operatorId, body = {}) {
  if (typeof body.first !== 'boolean') throw new CrewDayError(422, 'VALIDATION', 'Say whether this home comes first.', { field: 'first' });
  const booking = await require('./money').readBooking(bookingId);
  const day = booking && await store.getDay(booking.crew_day_id, { kind: 'offer' });
  if (!day) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that visit.");
  const stands = standing(await eventsOf(day.id)).has(String(booking.id));
  const note = require('./bookings').text(body.note, 500);
  if (body.first === stands) return forStaff(day);
  if (body.first) {
    if (booking.status !== 'waitlisted') throw refuse('NOT_IN_LINE', rules.ASKING.includes(booking.status) ? 'This home has a price or waits for one already, so it isn\'t in line any more.' : 'This home isn\'t in line.');
    if (!require('./bookings').isTaking(day)) throw refuse('BOOKING_CLOSED', 'This day takes no new homes any more.');
    if (!note || note.length < 5) throw new CrewDayError(422, 'VALIDATION', 'Write down why, in a few words.', { field: 'note' });
  }
  await store.addEvent({ day, booking, actorUserId: operatorId, actorRole: 'operator', kind: KIND, data: { on: body.first, ...(note ? { note } : {}) }, visibleTo: 'operator' });
  return forStaff(day);
}

/** For staff: { text, homes: [{ booking_id, place, first: { by, at, note } | null }], record: [{ booking_id, on, by, at, note, asked }] }, the line as it would be asked now. */
async function forStaff(day) {
  const [events, rows] = await Promise.all([eventsOf(day.id), store.bookingsByDay([day.id]).then((all) => all.get(String(day.id)).filter((b) => b.status === 'waitlisted'))]);
  const ahead = standing(events);
  const names = new Map();
  const ids = [...new Set(events.map((e) => e.actor_user_id).filter(Boolean).map(String))];
  if (ids.length) {
    const { data, error } = await supabaseAdmin.from('User').select('id, name, first_name').in('id', ids);
    if (error) throw store.unavailable('line_names', error);
    for (const one of data) names.set(String(one.id), one.name || one.first_name || null);
  }
  const by = (e) => (e.actor_user_id ? names.get(String(e.actor_user_id)) || 'A deleted account' : null);
  const order = [...ahead.keys()];
  const at = (b) => { const i = order.indexOf(String(b.id)); return i < 0 ? order.length : i; };
  const line = [...rows].sort((a, b) => at(a) - at(b) || Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id)));
  return { text: line.length ? 'Whoever stands first is asked when a place opens, and has up to 24 hours to answer. A home that was asked already keeps its price and its time.' : 'Nobody is in line.',
    homes: line.map((b, i) => { const e = ahead.get(String(b.id)); return { booking_id: b.id, place: i + 1, first: e ? { by: by(e), at: e.created_at, note: e.data.note || null } : null }; }),
    record: events.map((e) => ({ booking_id: e.booking_id, on: e.data.on === true, by: by(e), at: e.created_at, note: e.data.note || null, asked: e.data.asked === true })).reverse() };
}

module.exports = { SETTLES_MS, firstOnes, used, act, forStaff };
