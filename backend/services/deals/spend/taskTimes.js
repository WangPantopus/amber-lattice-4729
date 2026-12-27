'use strict';

/**
 * When a helper can be booked by itself (docs/product/deal-agent/21-hiring-hold-contract.md, sections 5.1, 9.1 and 10). The database asks the same at each booking
 * (reserve_task_hold); here it is worked out for what is said beforehand. Pure.
 */

const { HOUR, lengthOf } = require('./cards');

// Never less than two hours before the work begins, as for a helper's automatic yes.
const LEAD_MS = 2 * HOUR;
// The work is over this long before the bank ends the hold: silence needs a day of it, and the helper is paid from it.
const AFTER_WORK_MS = 48 * HOUR;
const FREE_MS = 30 * 60 * 1000;

/** The hours in which a task's work can lie, before a helper has named theirs: { from, lastStart, end }, in milliseconds. */
function workOf(gig) {
  const from = Date.parse(gig.time_window_start || gig.scheduled_start || '');
  const length = Math.min(Number(gig.estimated_duration) > 0 ? Number(gig.estimated_duration) : 1, 240) * HOUR;
  const to = Date.parse(gig.time_window_end || '');
  return to > from ? { from, lastStart: Math.max(from, to - length), end: Math.max(to, from + length) } : { from, lastStart: from, end: from + length };
}
/** The last moment at which somebody can be booked for it. */
function lastFor(gig) {
  const { lastStart } = workOf(gig);
  const deadline = Date.parse(gig.deadline || '');
  return Math.min(lastStart - LEAD_MS, Number.isFinite(deadline) ? deadline : Infinity);
}
/** From when the bank keeps a hold on this card until long enough after work that is over then. */
const cardFrom = (brand, end) => end + AFTER_WORK_MS - lengthOf(brand);

module.exports = { HOUR, LEAD_MS, AFTER_WORK_MS, FREE_MS, workOf, lastFor, cardFrom };
