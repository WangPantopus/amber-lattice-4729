'use strict';

/**
 * When a crew member may read a home's address and its access instructions. The server decides on every read; an app only
 * shows what it is given.
 *
 *  - A planner (may edit the business's days) reads the address of a confirmed home from 48 hours before its window, or at
 *    once when it is confirmed later than that. The access instructions stay with the people working the route.
 *  - A worker (named on the route, or the business's editors while nobody is named) gets the address and the access
 *    instructions together at 5 PM local time the evening before, which on the visit's own day is at once.
 *  - Both close when the visit is cancelled, waits for a new date, was missed, left the route or was stopped before the work began, when the person is taken
 *    off the route, once the work is reported done, and when the day is over (work that was started stays open until it is
 *    reported, for a day after its own at most). A new date is worked out again from its own window.
 *  - A return visit agreed for a reported problem (./cases.js) opens them the same way for its own date, until it is reported.
 *  - While a home is being priced its address is closed, unless its household chose to share it for that price.
 */

const { DateTime } = require('luxon');

const rules = require('./rules');
const words = require('./words');

const PLANNER_HOURS = 48;
const EVENING_HOUR = 17;
// After its day, a home where work began and nobody reported stays readable for this long (also ./myStops.js).
const LEFT_HOURS = 24;

/** Who may work a day's route: the people named on it, or its owners and editors when nobody is. */
function worksRoute(day, userId, canEdit) {
  return day.assigned_user_ids?.length ? day.assigned_user_ids.map(String).includes(String(userId)) : canEdit;
}

/** The crew sets this home's price itself, so its address can help. A listed price needs no look at the home. */
const pricedByCrew = (booking) => (booking.status === 'price_pending' && !require('./taxAdded').waits(booking)) || (booking.status === 'price_offered' && words.isOwnQuote(booking));
const shared = (booking) => pricedByCrew(booking) && booking.proposal?.share_address === true;

/** Reserved, on a day that is going ahead, still on the route and still to be done. */
function awaited(booking, day) {
  return rules.ON_ROUTE.includes(booking.status) && Boolean(day.confirmed_at) && !booking.missed_at && rules.stillServed(booking);
}

/** Stopped before the work began: nobody goes in there now. It opens again once the stop is lifted and the visit goes on. The worker at its door still has the stop itself, and support (./myStops.js). */
const stoppedBefore = (booking) => rules.stopped(booking) && !booking.started_at;

/** The return visit agreed to put a problem right, still to be made. */
function returning(booking) {
  const visit = booking.problem_status === 'open' ? booking.proposal?.case?.return : null;
  return visit?.status === 'booked' ? visit : null;
}

const CLOSED = { open: false, at: null };
/** From when whoever works a route has what they need for it: 5 PM the evening before, on that street. */
const eveningBefore = (date, timezone) => DateTime.fromISO(date, { zone: timezone }).minus({ days: 1 }).set({ hour: EVENING_HOUR });

/** Open now, or from when: { open, at }. `at` is null when it is open, or won't open as things stand. */
function from(instants, booking, day, now) {
  const at = DateTime.min(...instants);
  if (now < at) return { open: false, at };
  const over = DateTime.fromISO(booking.service_date, { zone: day.timezone }).endOf('day');
  // Work that began stays open beyond its day, and not for ever: nobody may have reported it, or its report can't be taken. Its card has no part in this.
  return now <= (booking.started_at ? over.plus({ hours: LEFT_HOURS }) : over) ? { open: true, at: null } : CLOSED;
}

/** What one reader ({ canEdit, onRoute }) may read of one home: { role, address, access }, each part { open, at }. */
function readable(booking, day, { canEdit, onRoute }, date = new Date()) {
  const role = canEdit ? 'planner' : onRoute ? 'worker' : 'none';
  const closed = { role, address: CLOSED, access: CLOSED };
  if (role === 'none' || !booking.address_line) return closed;
  if (rules.ASKING.includes(booking.status)) return { ...closed, address: { open: canEdit && shared(booking), at: null } };
  const again = returning(booking);
  if (!again && (!awaited(booking, day) || stoppedBefore(booking))) return closed;
  if (again) booking = { ...booking, service_date: again.date, window_start: again.window_start, started_at: null }; // eslint-disable-line no-param-reassign
  const now = DateTime.fromJSDate(date);
  const starts = rules.localInstant(booking.service_date, booking.window_start, day.timezone);
  const evening = eveningBefore(booking.service_date, day.timezone);
  return {
    role,
    address: from([...(canEdit ? [starts.minus({ hours: PLANNER_HOURS })] : []), ...(onRoute ? [evening] : [])], booking, day, now),
    access: onRoute ? from([evening], booking, day, now) : CLOSED,
  };
}

const opens = (part, day) => {
  const iso = part.at?.toUTC().toISO() || null;
  return [iso, iso && `Opens ${rules.formatDeadline(iso, day.timezone)}`];
};

/** The part of a home, as its crew reads it, that says where it is and how to get in. */
function view(booking, day, reader, date = new Date()) {
  const { role, address, access } = readable(booking, day, reader, date);
  const [addressAt, addressText] = opens(address, day);
  const [accessAt, accessText] = opens(access, day);
  return {
    address: address.open ? { line: booking.address_line, city: booking.address_city, state: booking.address_state, zip: booking.address_zip, latitude: booking.latitude, longitude: booking.longitude } : null,
    address_role: role, gets_access: reader.onRoute, address_opens_at: addressAt, address_opens_text: addressText, address_shared: shared(booking),
    access_note: access.open ? booking.access_note : null, access_opens_at: accessAt, access_opens_text: accessText, has_access_note: Boolean(booking.access_note),
  };
}

/** Why whoever reads this home's address or its access note now may: for the record (./people.js). */
const reasonOf = (booking, { canEdit }) => (rules.ASKING.includes(booking.status) ? 'price' : returning(booking) ? 'return_visit' : booking.started_at ? 'at_work' : canEdit ? 'planning' : 'route');

module.exports = { reasonOf, awaited, eveningBefore, PLANNER_HOURS, EVENING_HOUR, LEFT_HOURS, returning, worksRoute, pricedByCrew, shared, readable, view };
