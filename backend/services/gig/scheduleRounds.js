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
const both = (series, event, about) => Promise.all(['poster', 'helper'].map((side) => schedules.tell(series, side, event, about)));

/** Makes what is due of one schedule: more than one visit after an outage. Answers how many. */
async function makeDue(first) {
  let made = 0;
  for (let series = first; series?.state === 'active' && series.next_occurrence_index; series = await readAgain(series.id)) {
    const n = series.next_occurrence_index;
    const dates = await rpc('gig_series_dates', { p_series: series });
    const start = dates.find((date) => date.n === n)?.starts_at || null;
    const done = await rpc('book_gig_series_visit', { p_series_id: series.id, p_index: n, p_terms_version: series.terms_version, p_fee: await feeOf(series) });
    const about = { n, why: done.why, date: start, after: dates.find((date) => date.n > n && !(series.skipped_dates || []).includes(date.day))?.starts_at || null };
    if (done.outcome === 'booked') {
      made += 1;
      if (done.lapsed) await both(series, 'old_price', about);
    } else if (done.outcome === 'used_up') await both(series, 'used_up', about);
    else if (done.outcome === 'waiting') await both(series, 'not_booked', { ...about, card: new Date(Date.parse(start) - DAY_MS).toISOString() });
    else if (done.outcome === 'paused') await both(series, 'paused', about);
    else if (done.outcome === 'refused') logger.error('schedules.fee_refused', { scheduleId: series.id, n });
    // These moved on to the next number; everything else waits for the next hour.
    if (!['booked', 'used_up', 'skipped', 'existing'].includes(done.outcome) || (await readAgain(series.id))?.next_occurrence_index === n) break;
  }
  return made;
}

async function sweep() {
  const counts = { made: 0, two_left: 0, finished: 0 };
  // (The furthest zone is a day ahead. The database says for each whether it is due.)
  const until = new Date(Date.now() + 6 * DAY_MS).toISOString().slice(0, 10);
  const { data: due, error } = await db.from('GigSeries').select('*').eq('state', 'active').lte('next_occurrence_date', until).order('next_occurrence_date').limit(AT_ONCE);
  if (error) throw unread('schedules', error);
  for (const series of due || []) {
    try { counts.made += await makeDue(series); } catch (err) { logger.warn('schedules.visit_left', { scheduleId: series.id, n: series.next_occurrence_index, error: err.message }); }
  }
  for (const series of await rpc('gig_series_two_left', { p_limit: AT_ONCE })) {
    const dates = await rpc('gig_series_dates', { p_series: series });
    const heard = await both(series, 'two_left', { last: dates[dates.length - 1]?.starts_at });
    if (!heard.every(Boolean)) continue;
    const { error: lost } = await db.from('GigSeries').update({ two_left_at: new Date().toISOString() }).eq('id', series.id).is('two_left_at', null);
    if (lost) logger.warn('schedules.two_left_not_noted', { scheduleId: series.id, error: lost.message });
    counts.two_left += 1;
  }
  for (const series of await rpc('finish_gig_series', { p_limit: AT_ONCE })) {
    await both(series, 'finished');
    counts.finished += 1;
  }
  return counts;
}

module.exports = { sweep, feeOf };
