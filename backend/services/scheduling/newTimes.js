'use strict';

/**
 * A day whose visits can't happen (the weather, somebody ill): a new time for several of a business's visits at once.
 *
 * Everything here only reads. `day` is that day's visits and what became of each one that was asked about; `suggest` answers
 * the nearest free time after the day for each visit, or why there is none. Asking is bookingService.proposeReschedule, one
 * customer at a time: a visit stays where it is until its customer says yes, and no customer reads anything of another's.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const availabilityService = require('./availabilityService');
const bookingService = require('./bookingService');
const { moneyShown } = require('./bookingMoney');
const { describeBookings } = require('./bookingPlace');
const newTime = require('./newTime');

const DAYS_AHEAD = 14;
const AT_ONCE = 4;
const MOST = 200;
const MIN_MS = 60_000;
const ms = (value) => Date.parse(value);

/**
 * What became of the last new time a business suggested for a visit, or null when none was.
 *   asked       no answer yet: the old time stands
 *   not_told    the same, and the customer wasn't reached
 *   agreed      they said yes, and it moved there
 *   moved       it is at another time than either
 *   kept        they keep the old time
 *   taken       they said yes, but the time was gone: the old time stands
 *   unanswered  nobody answered before the suggested time came: the old time stands
 *   canceled    the visit is off
 */
function stateOf(booking, now = Date.now()) {
  const { new_time_asked: asked, proposed_start_at: proposed } = booking;
  if (!asked && !proposed) return null;
  const from = asked?.from ?? booking.start_at;
  const to = proposed ?? asked.to;
  const says = (state) => ({ state, from, to });
  if (['cancelled', 'declined'].includes(booking.status)) return says('canceled');
  if (proposed && ms(proposed) > now) return says(asked?.told === false ? 'not_told' : 'asked');
  if (asked?.answer === 'yes' && ms(booking.start_at) === ms(to)) return says('agreed');
  if (ms(booking.start_at) !== ms(from)) return says('moved');
  return says({ no: 'kept', not_free: 'taken' }[asked?.answer] || 'unanswered');
}

/** The visits of that day, and those asked to leave it, for whoever runs the business's bookings. */
async function day({ ownerId, date, tz }) {
  const start = DateTime.fromISO(date, { zone: tz }).startOf('day');
  const [from, to] = [start, start.plus({ days: 1 })].map((at) => at.toUTC().toJSDate().toISOString());
  const visits = () => supabaseAdmin.from('Booking').select('*').eq('owner_type', 'business').eq('owner_id', ownerId).is('cohost_of_booking_id', null);
  const answers = await Promise.all([
    visits().in('status', ['pending', 'confirmed']).gte('start_at', from).lt('start_at', to).order('start_at').limit(MOST),
    visits().gte('new_time_asked->>from', from).lt('new_time_asked->>from', to).order('start_at').limit(MOST),
  ]);
  for (const { error } of answers) if (error) throw new Error(`A day's visits read failed: ${error.message}`);
  const rows = [...new Map(answers.flatMap(({ data }) => data).map((row) => [row.id, row])).values()];
  const [described, money] = await Promise.all([describeBookings(rows, { viewer: 'business' }), moneyShown(rows, 'business')]);
  const onDay = (at) => ms(at) >= ms(from) && ms(at) < ms(to);
  return rows.map((row) => {
    const asked = stateOf(row);
    return {
      // When it was that day: a visit that has left it since is still in its old place.
      day_start_at: asked && onDay(asked.from) ? asked.from : row.start_at,
      id: row.id, name: row.invitee_name || null, phone: row.invitee_phone || null, service_name: described.get(row.id)?.service_name || null,
      price_text: money.get(row.id)?.price_text || null, status: row.status, start_at: row.start_at, end_at: row.end_at, host_user_id: row.host_user_id || null,
      asked, can_ask: row.status === 'confirmed' && ms(row.start_at) > Date.now() && onDay(row.start_at),
    };
  }).sort((a, b) => ms(a.day_start_at) - ms(b.day_start_at));
}

/** Why a visit's customer can't be asked, or null. Words for the business; another business's visit reads like a missing one. */
async function refusal(ctx, shown, ownerId, actorUserId) {
  const { booking, eventType } = ctx || {};
  if (!booking || booking.owner_type !== 'business' || booking.owner_id !== ownerId || booking.cohost_of_booking_id) return 'This visit isn’t here any more.';
  if (ms(booking.start_at) !== ms(shown.start_at) || (booking.host_user_id || null) !== (shown.host_user_id || null)) {
    return 'This visit changed after you opened the page. Load the page again.';
  }
  if (booking.status !== 'confirmed') return 'This visit isn’t confirmed.';
  if (ms(booking.start_at) <= Date.now()) return 'This visit has started.';
  if (!eventType) return 'We can’t look for times for this one. Open it to change it.';
  if (!booking.invitee_user_id && !booking.invitee_email) return 'They have no email or Pantopus account here. Call them.';
  if (!(await newTime.isOnFor(booking))) return 'They can’t answer a new time on Pantopus yet. Call or write to them.';
  try {
    await bookingService.assertNoBlock(booking, booking.invitee_user_id, 'You can’t move this visit.', actorUserId);
  } catch (err) {
    if (!err.statusCode) throw err;
    return err.message;
  }
  return null;
}

/** When a visit at this time begins and ends for its people, with the breaks around it. */
const around = (service, start, end) => ({ from: ms(start) - (service.buffer_before_min || 0) * MIN_MS, to: ms(end) + (service.buffer_after_min || 0) * MIN_MS });
const meets = (one, other) => one.from < other.to && other.from < one.to;

/**
 * Who would do the visit at this free time, with `taken` already given away; null when nobody is left. One of a team who
 * share a service: whoever has it now if they can, else anyone free. Every other visit needs all of its people.
 */
function claim({ booking, eventType }, slot, taken) {
  const service = bookingService.eventTypeFor(booking, eventType);
  const span = around(service, slot.start, slot.end);
  // The people of one class can go to the same new time.
  const together = eventType.assignment_mode === 'group' && !booking.enforce_exclusive ? `${eventType.id}:${ms(slot.start)}` : null;
  const busy = new Set(taken.filter((other) => meets(span, other) && !(together && together === other.together)).flatMap((other) => other.people));
  const free = slot.eligibleHosts?.length ? slot.eligibleHosts : [booking.host_user_id];
  if (eventType.assignment_mode === 'round_robin') {
    const one = [booking.host_user_id, ...free].find((id) => free.includes(id) && !busy.has(id));
    return one ? { ...span, together, people: [one] } : null;
  }
  return free.some((id) => busy.has(id)) ? null : { ...span, together, people: free };
}

/** Times this business has suggested to other customers, who haven't answered: free in the calendar, and not offered twice. */
async function alreadyOffered(ownerId, exceptIds) {
  const { data, error } = await supabaseAdmin.from('Booking')
    .select('id, event_type_id, host_user_id, proposed_host_id, proposed_start_at, start_at, end_at, buffer_before_min, buffer_after_min')
    .eq('owner_type', 'business').eq('owner_id', ownerId).in('status', ['pending', 'confirmed']).is('cohost_of_booking_id', null)
    .gt('proposed_start_at', new Date().toISOString()).limit(1000);
  if (error) throw new Error(`Suggested times read failed: ${error.message}`);
  return data.filter((row) => !exceptIds.has(row.id)).map((row) => ({
    ...around(row, row.proposed_start_at, new Date(ms(row.proposed_start_at) + ms(row.end_at) - ms(row.start_at)).toISOString()),
    together: `${row.event_type_id}:${ms(row.proposed_start_at)}`, people: [row.proposed_host_id || row.host_user_id],
  }));
}

/**
 * The nearest free time after the day for each of these visits, near its own hour. No two get the same person's time.
 * @param {object} input
 * @param {string} input.ownerId  the business, already checked for this person
 * @param {{ id: string, start_at: string, host_user_id?: string|null }[]} input.visits  as the page showed them
 * @param {string} input.date  the day that can't happen ("2027-01-08"), in `tz`
 * @param {string} [input.after]  only later that same day, from this moment on
 */
async function suggest({ ownerId, actorUserId, visits, date, tz, after = null }) {
  const from = DateTime.max(after ? DateTime.fromISO(after, { zone: tz }) : DateTime.fromISO(date, { zone: tz }).plus({ days: 1 }).startOf('day'), DateTime.now().setZone(tz));
  const to = after ? DateTime.fromISO(date, { zone: tz }).endOf('day') : from.plus({ days: DAYS_AHEAD }).endOf('day');
  const read = async (shown) => {
    const ctx = await bookingService.getBookingContext(shown.id, { strict: true });
    const reason = await refusal(ctx, shown, ownerId, actorUserId);
    if (reason) return { shown, reason };
    const { booking, eventType } = ctx;
    const slots = await availabilityService.computeSlots({
      ownerType: 'business', ownerId, eventType: bookingService.eventTypeFor(booking, eventType),
      from: from.toUTC().toISO(), to: to.toUTC().toISO(), viewerTimezone: tz, excludeBookingId: booking.id, hostUserId: booking.host_user_id,
    });
    return { shown, ctx, slots: bookingService.otherTimes(booking, slots) };
  };
  const all = [];
  for (let i = 0; i < visits.length; i += AT_ONCE) {
    // A few at a time.
    all.push(...await Promise.all(visits.slice(i, i + AT_ONCE).map(read)));
  }

  const taken = await alreadyOffered(ownerId, new Set(visits.map((visit) => visit.id)));
  const found = new Map();
  const local = (value) => DateTime.fromISO(value, { zone: tz });
  const minutes = (at) => at.hour * 60 + at.minute;
  // In the order of the day, so the first visit gets the first time.
  for (const { shown, ctx, slots } of all.filter((one) => one.ctx).sort((a, b) => ms(a.shown.start_at) - ms(b.shown.start_at))) {
    const usual = minutes(local(shown.start_at));
    const near = slots.map((slot) => ({ slot, at: local(slot.start) })).sort((a, b) => a.at.toISODate().localeCompare(b.at.toISODate())
      || Math.abs(minutes(a.at) - usual) - Math.abs(minutes(b.at) - usual) || a.at - b.at);
    for (const { slot } of near) {
      const mine = claim(ctx, slot, taken);
      if (mine) {
        taken.push(mine);
        found.set(shown.id, slot);
        break;
      }
    }
  }
  return all.map(({ shown, reason }) => {
    const slot = found.get(shown.id);
    return {
      id: shown.id, start_at: shown.start_at, new_start_at: slot?.start ?? null, new_end_at: slot?.end ?? null,
      reason: slot ? null : reason || (after ? `No free time that day from ${from.toFormat('h:mm a')} on.` : `No free time in the ${DAYS_AHEAD} days after. Pick one yourself, or call them.`),
      can_ask: !reason,
    };
  });
}

module.exports = { day, suggest, stateOf };
