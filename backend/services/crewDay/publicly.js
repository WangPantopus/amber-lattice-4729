'use strict';

/**
 * What homes and the public read of how a day or a street is doing (docs/product/crew-day/README.md): a status and never a number.
 *
 *  - It changes at 9 AM and at 5 PM on that street and at no other moment, so nobody sees that somebody just joined or left. What
 *    counts is who was there at the last of these times. Nothing is stored for it.
 *  - One home alone never makes a difference: "Almost ready" begins with two.
 *  - What isn't about other homes is said at once: that the crew comes anyway, that a day is called off, closed or over. A home that
 *    reserved hears its own news at once too (./notices.js).
 *  - The crew and staff read exact numbers of reservations, elsewhere.
 */

const { DateTime } = require('luxon');

const lengths = require('./lengths');
const pilot = require('./pilot');
const rules = require('./rules');
const worthwhile = require('./worthwhile');

const HOURS = [9, 17];
const NEIGHBORS = 2;

/** The last of the times at which it changes, in ms. */
function lastTime(timezone, now = Date.now()) {
  const local = DateTime.fromMillis(now, { zone: timezone || rules.DEFAULT_TIMEZONE });
  const times = [local.minus({ days: 1 }), local].flatMap((day) => HOURS.map((hour) => day.set({ hour, minute: 0, second: 0, millisecond: 0 }).toMillis()));
  return times.filter((at) => at <= now).pop();
}
const before = (iso, at) => Boolean(iso) && Date.parse(iso) <= at;

/** The homes that had reserved at that time, also those that left since, or gave their place back by moving to another date (./moved.js). */
function thereAt(rows, at, day) {
  return rows.filter((b) => before(b.quote_accepted_at || b.consent_at, at) && (rules.COMMITTED.includes(b.status) || rules.doneFree(b) || (b.status === 'cancelled' && b.cancelled_at && !before(b.cancelled_at, at))) && !require('./moved').goneBy(b, day, at));
}
const reservedAt = (rows, at, day) => thereAt(rows, at, day).length;
/** Whether everybody may know that it goes ahead. A crew that said so by itself says nothing about homes; a minimum that was reached does. */
const goesAhead = (day, at) => Boolean(day.confirmed_at) && (day.confirmed_by !== 'minimum' || before(day.confirmed_at, at));

const LABELS = { gathering: 'Gathering interest', almost: 'Almost ready', ready: 'Ready to open', open: 'Open for booking' };
/** A day that takes homes: { key, label, text }. */
function standing(day, rows, now = Date.now()) {
  const at = lastTime(day.timezone, now);
  if (goesAhead(day, at)) return { key: 'open', label: LABELS.open, text: 'This day goes ahead.' };
  if (worthwhile.byProceeds(day)) return { key: 'gathering', label: LABELS.gathering, text: worthwhile.forHome(day.worth) };
  const homes = reservedAt(rows, at, day);
  const needs = day.min_homes || 0;
  const key = homes >= needs ? 'ready' : homes >= NEIGHBORS && homes * 2 >= needs ? 'almost' : 'gathering';
  return { key, label: LABELS[key], text: key === 'ready' ? `Enough homes so far. It's decided by ${rules.formatDeadline(day.decide_by, day.timezone)}.` : `Goes ahead with ${needs} homes.` };
}
/** The same for somebody who isn't on it yet. A day from before the pilot, and one that not both people at Pantopus are on duty for, take no new homes, however they stand for their own. */
function forNew(day, rows, now = Date.now()) {
  const none = pilot.takesNone(day) ? pilot.TAKES_NONE : pilot.binds(day) && !pilot.dutyStands(day, day.service_date) ? pilot.dutyText('guest', day.service_date) : null;
  return none ? { key: 'closed', label: 'Not taking new homes', text: none } : standing(day, rows, now);
}
/** Full when nobody new fits: on a day that mixes short and long homes, when none of its kinds does. */
const isFull = (day, rows, now = Date.now()) => { const there = thereAt(rows, lastTime(day.timezone, now), day); return Boolean(day.pilot?.places?.none) || there.length >= day.capacity || Boolean(lengths.kept(day)) && !lengths.openWith(day, there).some(Boolean); };
/** Whether one price still takes a home, on a day that mixes lengths; on any other day all of them do until it is full. */
const isOpenFor = (day, rows, optionId, now = Date.now()) => !isFull(day, rows, now) && (!lengths.kept(day) || lengths.openFor(day, thereAt(rows, lastTime(day.timezone, now), day), optionId));

module.exports = { lastTime, before, reservedAt, goesAhead, standing, forNew, isFull, isOpenFor, thereAt, NEIGHBORS };
