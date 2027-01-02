'use strict';

/**
 * The private conversation of one home with its crew. It holds the messages, each quote as it was sent and what became of
 * it, in one thread; a neighbor never reads another home's. A message changes nothing about a price or a booking.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');
const notices = require('./notices');

const { CrewDayError } = rules;
const nowIso = () => new Date().toISOString();
const PER_HOUR = 40;

async function checkPace(booking, actorRole) {
  const { count, error } = await supabaseAdmin.from('CrewDayEvent').select('id', { count: 'exact', head: true }).eq('booking_id', booking.id)
    .eq('kind', 'message').eq('actor_role', actorRole).gt('created_at', new Date(Date.now() - 60 * 60 * 1000).toISOString());
  if (error) throw store.unavailable('message_pace', error);
  if ((count || 0) >= PER_HOUR) throw new CrewDayError(429, 'TOO_MANY_REQUESTS', 'That is a lot of messages. Please try again in a while.');
}

function words(value) {
  const text = require('./bookings').text(value, 1000);
  if (!text) throw new CrewDayError(422, 'VALIDATION', 'Write a message.', { field: 'text' });
  return text;
}

async function touch(booking, fields) {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').update({ ...fields, updated_at: nowIso() }).eq('id', booking.id).select('*').single();
  if (error) throw store.unavailable('message_mark', error);
  return data;
}

async function fromHousehold(day, booking, who, value) {
  const text = words(value);
  if (booking.status === 'unverified') throw new CrewDayError(409, 'NOT_VERIFIED', 'Enter the code we emailed you first.');
  await checkPace(booking, 'household');
  await store.addEvent({ day, booking, actorUserId: who.userId || null, actorRole: 'household', kind: 'message', data: { text }, visibleTo: 'both', must: true });
  const updated = await touch(booking, { last_household_message_at: nowIso(), household_read_at: nowIso() });
  await notices.crewMessage(day, updated, text).catch(() => {});
  return updated;
}

async function fromCrew(day, booking, userId, value, id = null) {
  const text = words(value);
  await checkPace(booking, 'crew');
  const first = await store.addEvent({ id, day, booking, actorUserId: userId, actorRole: 'crew', kind: 'message', data: { text }, visibleTo: 'both', must: true });
  if (!first) return booking;
  const updated = await touch(booking, { last_crew_message_at: nowIso(), crew_read_at: nowIso() });
  await notices.householdMessage(day, updated, text).catch(() => {});
  return updated;
}

/**
 * POST /:id/message-all { text, client_request_id? }: the same words to every reserved home, each in its own thread. Sent again with the same number and the same words, after a lost answer, it
 * reaches only the homes that don't have it yet.
 */
async function toEveryone(dayId, userId, body = {}) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await require('./days').requireCrew(day, userId, 'profile.edit');
  const text = words(body.text);
  const press = store.pressOf(body);
  const idFor = (home) => (press ? store.idOfPress('message_all', home.id, press, text) : null);
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => !rules.asking(b));
  const had = new Set();
  if (press && rows.length) {
    const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id').in('id', rows.map(idFor));
    if (error) throw store.unavailable('message_before', error);
    for (const one of data) had.add(one.id);
  }
  const homes = rows.filter((b) => !had.has(idFor(b)) && ['booked', 'new_dates', 'on_the_way'].includes(b.status));
  if (!homes.length && had.size) return { sent: had.size };
  if (!homes.length) throw new CrewDayError(409, 'NO_HOMES', 'No home has reserved yet.');
  let sent = had.size;
  for (const home of homes) {
    await fromCrew(day, home, userId, text, idFor(home)); // eslint-disable-line no-await-in-loop -- at most eight homes
    sent += 1;
  }
  return { sent };
}

/** Opening the thread marks it read for that side. Never fails the read. */
async function markRead(booking, side) {
  const last = side === 'crew' ? booking.last_household_message_at : booking.last_crew_message_at;
  const read = side === 'crew' ? booking.crew_read_at : booking.household_read_at;
  if (!last || (read && read >= last)) return;
  await supabaseAdmin.from('CrewDayBooking').update({ [side === 'crew' ? 'crew_read_at' : 'household_read_at']: nowIso() }).eq('id', booking.id);
}

const unread = (booking, side) => {
  const last = side === 'crew' ? booking.last_household_message_at : booking.last_crew_message_at;
  const read = side === 'crew' ? booking.crew_read_at : booking.household_read_at;
  return Boolean(last && (!read || Date.parse(read) < Date.parse(last)));
};
/** The household wrote last: the crew owes it an answer. */
const needsReply = (booking) => Boolean(booking.last_household_message_at
  && (!booking.last_crew_message_at || Date.parse(booking.last_crew_message_at) < Date.parse(booking.last_household_message_at)));

module.exports = { fromHousehold, fromCrew, toEveryone, markRead, unread, needsReply };
