'use strict';

/**
 * What the clock does for standing schedules (schedules.js), each hour: makes the visits that are five days ahead, says when one can't be made, when two are left and
 * when it is over. A visit is made by one step of the database (book_gig_series_visit), with nothing held: jobs/authorizeUpcomingGigs.js holds the money the day before.
 *
 * It goes on while `task_schedules` is off (schedulePlan.js): two people agreed to these dates. A schedule that can't be looked at now is left for the next hour, and holds up no other.
 */

const db = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getStripeClient } = require('../../stripe/getStripeClient');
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
/**
 * What the bank says of a card that will never pay again, by Stripe's decline codes; `do_not_try_again` is the network's own word for it. Stripe asks that a lost or a
 * stolen card isn't named as such to anybody, so which of these it was stays here.
 */
const FOR_GOOD = ['lost_card', 'stolen_card', 'pickup_card', 'expired_card', 'invalid_account', 'incorrect_number', 'invalid_number', 'revocation_of_authorization', 'revocation_of_all_authorizations', 'stop_payment_order'];
/**
 * After a visit that was called off for its money: whether the bank refused this very card for good. Then it isn't asked about the next visit. Only reads at Stripe.
 * Another card may have been tried for that visit on its task's page, before or after: only what was said of this one counts.
 * No reason, or one that isn't for good: the next visit is tried. Answers false when Stripe couldn't be asked and there is time to look again: that counts as nothing, and holds
 * up no other schedule.
 */
async function cardLookedAt(series) {
  if (!(Number(series.price) > 0) || !series.hold_payment_method_id || (series.cards?.refused || []).includes(series.hold_payment_method_id)) return true;
  const { data: visit, error } = await db.from('Gig').select('payment_id').eq('series_id', series.id).eq('cancellation_reason', 'payment_authorization_failed')
    .order('series_occurrence_index', { ascending: false }).limit(1).maybeSingle();
  if (error) throw unread('visit', error);
  if (!visit?.payment_id) return true;
  const [payment, card] = await Promise.all([db.from('Payment').select('stripe_payment_intent_id').eq('id', visit.payment_id).maybeSingle(),
    db.from('PaymentMethod').select('stripe_payment_method_id').eq('id', series.hold_payment_method_id).maybeSingle()]);
  if (payment.error || card.error) throw unread('card', payment.error || card.error);
  const agreed = card.data?.stripe_payment_method_id;
  if (!payment.data?.stripe_payment_intent_id || !agreed) return true;
  try {
    const intent = await getStripeClient().paymentIntents.retrieve(payment.data.stripe_payment_intent_id, { expand: ['latest_charge'] });
    const said = intent.last_payment_error?.payment_method?.id === agreed ? intent.last_payment_error : {};
    const { outcome, failure_code: code } = intent.latest_charge?.payment_method === agreed ? intent.latest_charge : {};
    if ([said.advice_code, outcome?.advice_code].includes('do_not_try_again') || [said.decline_code, said.code, outcome?.reason, code].some((one) => FOR_GOOD.includes(one))) {
      await rpc('refuse_gig_series_card', { p_series_id: series.id, p_card_id: series.hold_payment_method_id });
    }
    return true;
  } catch (err) {
    logger.warn('schedules.card_not_looked_at', { scheduleId: series.id, error: err.message });
    return Date.parse(series.next_occurrence_date) < Date.now() + 2 * DAY_MS;
  }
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
    if (!(await cardLookedAt(series))) break;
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
  let ended = 0;
  for (const id of await rpc('gig_series_to_end', { p_limit: AT_ONCE })) {
    try { if ((await rpc('end_unheld_gig_series', { p_series_id: id })).ended) ended += 1; } catch (err) { logger.warn('schedules.end_left', { scheduleId: id, error: err.message }); }
  }
  await rpc('note_gig_series_unheld', { p_limit: AT_ONCE });
  await rpc('note_gig_series_two_left', { p_limit: AT_ONCE });
  const finished = await rpc('finish_gig_series', { p_limit: AT_ONCE });
  // All of these steps wrote down what the two are to read.
  let told = 0;
  for (const id of await rpc('gig_series_untold', { p_limit: AT_ONCE })) told += await schedules.sayUntold(id);
  return { made, ended, finished, told };
}

module.exports = { sweep, feeOf };
