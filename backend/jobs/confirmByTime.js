// ============================================================
// JOB: Confirm by time
// A helper marked work done, its poster was told the day and the time, was reminded, and never answered: it counts as
// confirmed, and a paid task is charged (services/gigConfirm.js has the rule). The database decides whether a task is
// due and prepares the same approval that the poster's own press makes, so a press in the same moment, a second run or a
// lost answer charges once. A charge that fails stays prepared and is tried again by retryCaptureFailures.
// Runs every 15 minutes.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { createNotification } = require('../services/notificationService');
const { completionReview, terms } = require('../services/gigPaymentAcceptance');
const { timeWords, isDaytime, priceOf } = require('../services/gigConfirm');
const { DAY_MS, holdEnds } = require('../services/gigHold');
const { posters, remindLast, AFTER_LAST_MS } = require('./remindToConfirm');

const BATCH = 100;
// A run looks at this many due tasks at most; far above real use.
const MOST = 5000;
const HOUR_MS = 60 * 60 * 1000;
// How long back a confirmation is looked for whose poster wasn't told yet (a run that stopped halfway).
const TELL_BACK_MS = 2 * 24 * 60 * 60 * 1000;

async function confirmOne(gig) {
  const { data, error } = await supabaseAdmin.rpc('start_gig_confirmation_by_time', { p_gig_id: gig.id, p_review: completionReview(gig) });
  if (error || !data) throw new Error(error?.message || 'No answer from the database');
  if (data.error) {
    if (!['NOT_DUE', 'NOT_HELD'].includes(data.error)) logger.warn('[confirmByTime] A task could not be confirmed', { gigId: gig.id, reason: data.error });
    return false;
  }
  if (!gig.payment_id) return Boolean(data.gig?.owner_confirmed_at);
  const captured = await require('../stripe/stripeService').capturePayment(gig.payment_id, terms(gig, gig.accepted_by, Math.round(Number(gig.price) * 100)));
  // The bank had ended the hold: nothing was charged, nothing is confirmed, and the poster is asked to hold it again.
  if (captured.canceled) logger.warn('[confirmByTime] The hold was gone', { gigId: gig.id, paymentId: gig.payment_id });
  return !captured.canceled;
}

/**
 * Nobody is charged without the last reminder. When it is missing (the job stood still, or it couldn't be stored or
 * emailed), the task gets a new time that the reminder can name: a day from now, or two hours before the card hold ends.
 * When that is less than half a day it never counts by itself, and support gets it on the last day of the hold.
 * At night the reminder waits for the morning's run: the new time leaves half a day more for that, and it has to be a whole
 * day away, so that nobody reads the only reminder just before they are charged. answer_gig_ending has the same hours.
 */
async function giveNewTime(gig, now) {
  const daytime = isDaytime(now);
  const wait = daytime ? DAY_MS : 1.5 * DAY_MS;
  const { data: payment, error } = gig.payment_id
    ? await supabaseAdmin.from('Payment').select('payment_status, authorization_expires_at').eq('id', gig.payment_id).maybeSingle() : { data: null };
  if (error) throw new Error(`The payment could not be read: ${error.message}`);
  // Nothing is held: its poster is asked to hold the amount again, and three new days begin then.
  if (gig.payment_id && !(holdEnds(payment) > now)) return;
  const at = gig.payment_id ? Math.min(now + wait, holdEnds(payment) - 2 * HOUR_MS) : now + wait;
  const confirmBy = at - now >= (daytime ? 12 : 24) * HOUR_MS ? new Date(at).toISOString() : null;
  const { data: moved, error: moveError } = await supabaseAdmin.from('Gig').update({ confirm_by: confirmBy })
    .eq('id', gig.id).eq('confirm_by', gig.confirm_by).is('owner_confirmed_at', null).is('completion_problem_at', null).is('confirm_told_at', null)
    .select('*').maybeSingle();
  if (moveError) throw new Error(`The new time could not be written down: ${moveError.message}`);
  if (moved?.confirm_by && daytime) await remindLast(moved, now);
}

/**
 * Reminded so late that the hold ends before half a day is over: it never counts by itself any more, and support gets it on
 * the last day of the hold (services/gigEnding.js). Answers whether that was so.
 */
async function remindedTooLate(gig, now) {
  const earliest = Date.parse(gig.confirm_told_at) + AFTER_LAST_MS;
  if (!gig.payment_id || earliest <= now) return false;
  const { data: payment, error } = await supabaseAdmin.from('Payment').select('payment_status, authorization_expires_at').eq('id', gig.payment_id).maybeSingle();
  if (error) throw new Error(`The payment could not be read: ${error.message}`);
  if (!(holdEnds(payment) > now) || holdEnds(payment) > earliest) return false;
  const { error: clearError } = await supabaseAdmin.from('Gig').update({ confirm_by: null, confirm_told_at: null })
    .eq('id', gig.id).eq('confirm_by', gig.confirm_by).eq('confirm_told_at', gig.confirm_told_at).is('owner_confirmed_at', null).is('completion_problem_at', null);
  if (clearError) throw new Error(`The time could not be cleared: ${clearError.message}`);
  return true;
}

/** The poster reads that it happened, what was charged, and where to go if something was wrong. */
async function tellPosters(now) {
  const { data: gigs, error } = await supabaseAdmin.from('Gig').select('id, title, user_id, accepted_by, price, payment_id, confirm_by, owner_confirmed_at')
    .eq('confirmed_by_time', true).gte('owner_confirmed_at', new Date(now - TELL_BACK_MS).toISOString()).limit(500);
  if (error) throw new Error(`The confirmed tasks could not be read: ${error.message}`);
  for (const gig of gigs || []) {
    const price = priceOf(gig);
    for (const userId of await posters(gig.user_id, gig.accepted_by)) {
      await createNotification({ userId, type: price ? 'payment_captured' : 'gig_confirmed', icon: '✅', link: `/gigs/${gig.id}`,
        title: `“${gig.title || 'Your task'}” counts as confirmed`,
        body: `No answer came by ${timeWords(gig.confirm_by)}${price ? `, so ${price} was charged to your card. If something was wrong with the work, write to support on the task’s page.` : '.'}`,
        metadata: { gig_id: gig.id, confirmed_by_time: true }, idempotencyKey: `gig-confirmed-by-time:${gig.id}:${Date.parse(gig.owner_confirmed_at)}:${userId}` });
    }
  }
}

const CLOCK = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
/** The one run a day, of those every 15 minutes, between 9:00 and 9:15 AM Pacific. */
function isMorningRun(now) {
  const part = Object.fromEntries(CLOCK.formatToParts(new Date(now)).map(({ type, value }) => [type, Number(value)]));
  return part.hour === 9 && part.minute < 15;
}

/** Every due task once, page by page: one that can't be confirmed (its hold is gone) never stands in the way of those behind it. */
async function* dueTasks(now) {
  let after = null;
  for (let seen = 0; seen < MOST; seen += BATCH) {
    let query = supabaseAdmin.from('Gig').select('*')
      .eq('status', 'completed').is('owner_confirmed_at', null).is('completion_problem_at', null)
      .lte('confirm_by', new Date(now).toISOString()).order('id', { ascending: true }).limit(BATCH);
    if (after) query = query.gt('id', after);
    const { data: gigs, error } = await query;
    if (error) throw new Error(`The tasks could not be read: ${error.message}`);
    yield* gigs || [];
    if ((gigs || []).length < BATCH) return;
    after = gigs[gigs.length - 1].id;
  }
}

async function confirmByTime(now = Date.now()) {
  let confirmed = 0;
  let due = 0;
  const stay = [];
  for await (const gig of dueTasks(now)) {
    due += 1;
    if (['asked', 'with_support', 'agreed'].includes(gig.ending?.state)) continue; // they talk about ending it
    try {
      if (!gig.confirm_told_at) await giveNewTime(gig, now);
      else if (!(await remindedTooLate(gig, now)) && (await confirmOne(gig))) confirmed += 1;
      else if (now - Date.parse(gig.confirm_by) > DAY_MS) stay.push(gig.id);
    } catch (err) {
      logger.error('[confirmByTime] A task was left for the next run', { gigId: gig.id, paymentId: gig.payment_id, error: err.message });
    }
  }
  await tellPosters(now);
  // Due for more than a day and still not confirmed: mostly a hold that has ended and wasn't placed again. Said once a day.
  if (stay.length && isMorningRun(now)) logger.warn('[confirmByTime] Due tasks stay unconfirmed', { tasks: stay.length, gigIds: stay.slice(0, 10) });
  if (confirmed) logger.info('[confirmByTime] Counted as confirmed', { tasks: confirmed });
  return { due, confirmed };
}

module.exports = confirmByTime;
