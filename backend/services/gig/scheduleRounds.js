'use strict';

/**
 * What the clock does for standing schedules (schedules.js), each hour: makes the visits that are five days ahead, says when one can't be made, when two are left and
 * when it is over. A visit is made by one step of the database (book_gig_series_visit), with nothing held: jobs/authorizeUpcomingGigs.js holds the money the day before.
 *
 * It goes on while `task_schedules` is off: two people agreed to these dates. A schedule that can't be looked at now is left for the next hour, and holds up no other.
 */

const db = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const taskFee = require('../taskFee');
const schedules = require('./schedules');
const { rpc, unread } = require('./bookAgain').shared;

const DAY_MS = 24 * 60 * 60 * 1000;
const AT_ONCE = 200;

/**
 * What Pantopus keeps of the next visit, in the words of taskFee: today's fee, or the one the helper agreed to, whichever is lower. Null for a free visit. Throws
 * while today's rate can't be read: a fee that will be charged isn't guessed.
 */
async function feeOf(series) {
  const agreed = series.fee;
  if (!(Number(series.price) > 0) || !agreed) return null;
  const today = (await taskFee.ratesFor(series.helper_id, [series.poster_id], { strict: true }))(series.poster_id);
  const { platformFee, basis, version } = taskFee.priceTask(agreed.amount, taskFee.withKept(today, agreed.rate || null));
  return platformFee < agreed.platform ? { amount: agreed.amount, platform: platformFee, basis, version }
    : { amount: agreed.amount, platform: agreed.platform, basis: agreed.basis || null, version: agreed.version || null };
}
async function readAgain(id) {
  const { data, error } = await db.from('GigSeries').select('*').eq('id', id).maybeSingle();
  if (error) throw unread('schedule', error);
  return data;
}

/** Makes what is due of one schedule: more than one visit after an outage. Answers how many. */
async function makeDue(first) {
  let made = 0;
  for (let series = first; series?.state === 'active' && series.next_occurrence_index; series = await readAgain(series.id)) {
    const n = series.next_occurrence_index;
    const done = await rpc('book_gig_series_visit', { p_series_id: series.id, p_index: n, p_terms_version: series.terms_version, p_fee: await feeOf(series) });
    if (done.outcome === 'booked') made += 1;
    else if (done.outcome === 'refused') logger.error('schedules.fee_refused', { scheduleId: series.id, n });
    // These have moved on to the next number. Everything else waits for the next hour.
    if (!['booked', 'used_up', 'skipped'].includes(done.outcome)) break;
  }
  return made;
}

async function sweep() {
  // (The furthest zone is a day ahead. The database says for each whether it is due.)
  const until = new Date(Date.now() + 6 * DAY_MS).toISOString().slice(0, 10);
  const { data: due, error } = await db.from('GigSeries').select('*').eq('state', 'active').lte('next_occurrence_date', until).order('next_occurrence_date').limit(1000);
  if (error) throw unread('schedules', error);
  let made = 0;
  for (const series of due || []) {
    try { made += await makeDue(series); } catch (err) { logger.warn('schedules.visit_left', { scheduleId: series.id, n: series.next_occurrence_index, error: err.message }); }
  }
  await rpc('note_gig_series_two_left', { p_limit: AT_ONCE });
  const finished = await rpc('finish_gig_series', { p_limit: AT_ONCE });
  // All of these steps wrote down what the two are to read.
  let told = 0;
  for (const id of await rpc('gig_series_untold', { p_limit: AT_ONCE })) told += await schedules.sayUntold(id);
  return { made, finished, told };
}

module.exports = { sweep, feeOf };
