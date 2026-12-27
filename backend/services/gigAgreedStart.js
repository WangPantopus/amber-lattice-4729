'use strict';

/**
 * When the two of a taken task agreed that work starts, in one place for whoever asks: a no-show by either side
 * (routes/gigs.js) and "Please start" (jobs/autoRemindWorker.js). First the hours in the offer that was picked (they move
 * with the task when it is moved); then the end of the task's window, because the helper may come any time in it; then the
 * task's own time. Without any of these nobody is late: a report ends the task, without a fee and without a mark against
 * anybody (the founder, December 27, 2026).
 */

const db = require('../config/supabaseAdmin');

const AT_ONCE = 100;
// A time that can't be read is still an answer: whoever asks then allows nothing (routes/gigs.js, noShowEligibility).
const first = (...times) => times.find(Boolean) || null;
/** The end of the task's window; one that lies before the start is left over from a day the task was moved away from. */
const windowEnd = (gig) => (Date.parse(gig.time_window_end) < Date.parse(gig.scheduled_start) ? null : gig.time_window_end);

/**
 * @param {object[]} gigs  rows with id, accepted_by, scheduled_start, time_window_start and time_window_end
 * @returns {Promise<Map<string, string|null>>} gig id → the agreed start. Throws when the offers can't be read.
 */
async function agreedStarts(gigs) {
  const offered = new Map();
  const taken = gigs.filter((gig) => gig.accepted_by);
  for (let i = 0; i < taken.length; i += AT_ONCE) {
    const some = taken.slice(i, i + AT_ONCE);
    const helperOf = new Map(some.map((gig) => [gig.id, String(gig.accepted_by)]));
    const { data, error } = await db.from('GigBid').select('gig_id, user_id, starts_at').in('gig_id', [...helperOf.keys()])
      .in('status', ['accepted', 'assigned']).not('starts_at', 'is', null);
    if (error) throw new Error(`The agreed time could not be read: ${error.message}`);
    for (const bid of data || []) if (helperOf.get(bid.gig_id) === String(bid.user_id)) offered.set(bid.gig_id, bid.starts_at);
  }
  return new Map(gigs.map((gig) => [gig.id, first(offered.get(gig.id), windowEnd(gig), gig.scheduled_start, gig.time_window_start)]));
}

const agreedStartOf = async (gig) => (await agreedStarts([gig])).get(gig.id);

module.exports = { agreedStarts, agreedStartOf };
