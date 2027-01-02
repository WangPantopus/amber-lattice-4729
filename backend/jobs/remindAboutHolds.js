// ============================================================
// JOB: Remind about holds
// The bank keeps a card hold about a week. The poster of a task somebody has taken hears when the hold ends before the
// work has started, and when it is gone; the helper hears when the money isn't held any more (that it is again, they hear
// at once: services/legacyGigAuthorization.js). Each is sent once for each hold. Nothing is charged, held or let go here.
// Runs at 9:25 AM and 2:25 PM Pacific, so that no push goes out at night anywhere in the country.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { createNotification } = require('../services/notificationService');
const { loadTaskPersonName } = require('../utils/listingCreatorIdentity');
const hold = require('../services/gigHold');
const { posters } = require('./remindToConfirm');

const GIG = 'id, title, status, user_id, accepted_by, payment_id, scheduled_start, worker_completed_at, owner_confirmed_at, completion_problem_at, ending';
const PAYMENT = 'id, gig_id, payer_id, payee_id, payment_status, authorization_expires_at, amount_total, stripe_payment_intent_id';
// A task that was left with an ended hold for longer than this isn't brought up again, unless its work is still to come (comingUp).
const LOOK_BACK_MS = 10 * hold.DAY_MS;
const PAGE = 200;

/** The payments a query finds whose task is still theirs, taken and unconfirmed, each with its task. */
async function each(find, act) {
  let done = 0;
  for (let from = 0; ; from += PAGE) {
    const { data: payments, error } = await find(supabaseAdmin.from('Payment').select(PAYMENT).eq('payment_type', 'gig_payment').not('gig_id', 'is', null))
      .order('id').range(from, from + PAGE - 1);
    if (error) throw new Error(`The payments could not be read: ${error.message}`);
    if (!payments?.length) return done;
    const { data: gigs, error: gigError } = await supabaseAdmin.from('Gig').select(GIG).in('id', payments.map((payment) => payment.gig_id))
      .in('status', ['assigned', 'in_progress', 'completed']).is('owner_confirmed_at', null);
    if (gigError) throw new Error(`The tasks could not be read: ${gigError.message}`);
    const byPayment = new Map(gigs.map((gig) => [gig.payment_id, gig]));
    for (const payment of payments) {
      const gig = byPayment.get(payment.id);
      if (!gig) continue;
      try {
        if (await act(gig, payment)) done += 1;
      } catch (err) {
        logger.warn('[remindAboutHolds] A task was left for the next run', { gigId: gig.id, error: err.message });
      }
    }
    if (payments.length < PAGE) return done;
  }
}

/** Payments whose hold ended longer ago, for work that starts within the days in which the amount can be held again. */
async function comingUp(now) {
  const { data, error } = await supabaseAdmin.from('Gig').select('payment_id').eq('status', 'assigned').eq('payment_status', 'canceled').not('payment_id', 'is', null)
    .gt('scheduled_start', new Date(now).toISOString()).lte('scheduled_start', new Date(now + hold.AGAIN_AHEAD_MS).toISOString()).order('scheduled_start').limit(1000);
  if (error) throw new Error(`The tasks could not be read: ${error.message}`);
  return data.map((gig) => gig.payment_id);
}

/** Whether the poster's side has heard this about this hold. */
async function told(payment, stage) {
  const { data, error } = await supabaseAdmin.from('Notification').select('id').like('idempotency_key', `gig-hold:${payment.id}:${payment.stripe_payment_intent_id}:${stage}:%`.replace(/_/g, '\\_')).limit(1);
  if (error) throw new Error(`The notices could not be read: ${error.message}`);
  return data.length > 0;
}

/** The poster hears once for this hold: before its end, when it is gone, and on the day it can be placed again. */
async function tellPoster(gig, payment, stage, words) {
  for (const userId of await posters(gig.user_id, gig.accepted_by)) {
    await createNotification({ userId, type: 'payment_auth_expiring', icon: '⏰', link: `/gigs/${gig.id}`, ...words,
      metadata: { gig_id: gig.id, reminder: `hold_${stage}` },
      idempotencyKey: `gig-hold:${payment.id}:${payment.stripe_payment_intent_id}:${stage}:${userId}` });
  }
}

async function endsSoon(gig, payment, now) {
  if (gig.status !== 'assigned' || !hold.canRenew(gig, payment, now)) return false;
  const ends = hold.holdEnds(payment);
  const starts = hold.start(gig);
  if (ends - starts >= hold.DAY_MS && starts > now) return false; // the hold lasts a day beyond the planned start
  const helper = await loadTaskPersonName(gig.accepted_by, 'your helper', gig.user_id);
  const until = `The hold on your card lasts until ${hold.lastDay(ends, now)}.`;
  await tellPoster(gig, payment, 'ends', { title: `The hold for “${gig.title || 'your task'}” ends soon`,
    body: starts > now ? `The work is planned for ${hold.dayOf(starts)}. ${until} Renew it, so ${helper} can be paid.`
      : `Nobody has started yet. ${until} Renew it if the work is still to be done; otherwise the task is called off and nothing is charged.` });
  return true;
}

async function isGone(gig, payment, now) {
  // While support looks at a problem with finished work, nobody is asked to pay.
  if (gig.completion_problem_at || ['asked', 'with_support', 'agreed'].includes(gig.ending?.state) || !hold.holdGone(gig, payment, now)) return false;
  const title = `“${gig.title || 'your task'}”`;
  const amount = hold.dollars(payment.amount_total);
  const helper = await loadTaskPersonName(gig.accepted_by, 'your helper', gig.user_id);
  const opens = hold.opensAt(gig, now);
  const does = gig.status === 'completed' ? `${helper} marked it done and hasn’t been paid. Open the task to hold ${amount} again, then confirm the work.`
    : gig.status === 'in_progress' ? `The work isn’t confirmed yet. Open the task to hold ${amount} again, so ${helper} can be paid.`
      : `The work is planned for ${hold.dayOf(hold.start(gig))}. Open the task to hold ${amount} again, so it can start.`;
  // Told "we remind you" before: that day has its own reminder, also when they had heard "gone" for an earlier day of the work.
  const promised = !opens && gig.status === 'assigned' && await told(payment, 'gone_early');
  await tellPoster(gig, payment, opens ? 'gone_early' : promised ? `gone_for_${gig.scheduled_start.slice(0, 10)}` : 'gone', opens
    ? { title: `The hold for ${title} has ended`, body: `The work is planned for ${hold.dayOf(hold.start(gig))}, and a hold lasts about a week. You can hold ${amount} again from ${hold.dayOf(opens)}; we remind you.` }
    : { title: `Hold the money for ${title} again`, body: does });
  const poster = await loadTaskPersonName(gig.user_id, 'the poster', gig.accepted_by);
  await createNotification({ userId: gig.accepted_by, type: 'payment_auth_expiring', icon: '⏰', link: `/gigs/${gig.id}`,
    title: `The money for ${title} isn’t held at the moment`,
    body: `The hold on the card has ended. We’ve asked ${poster} to hold it again${opens ? ` from ${hold.dayOf(opens)}` : ''}, and we tell you when it is.${gig.status === 'assigned' ? ' Please don’t start before that.' : ''}`,
    metadata: { gig_id: gig.id, reminder: 'hold_gone' }, idempotencyKey: `gig-hold:${payment.id}:${payment.stripe_payment_intent_id}:gone:${gig.accepted_by}` });
  return true;
}

async function remindAboutHolds(now = Date.now()) {
  const at = (ms) => new Date(ms).toISOString();
  // First what Stripe's message may have missed: a hold whose day has passed is read there and written down as gone.
  const read = await each((query) => query.eq('payment_status', 'authorized').lte('authorization_expires_at', at(now)),
    async (gig, payment) => {
      await require('../services/legacyGigAuthorization').recover({ gigId: gig.id, actorId: payment.payer_id, expectedPaymentId: payment.id, mode: 'check' });
      return true;
    });
  const ending = await each((query) => query.eq('payment_status', 'authorized').gt('authorization_expires_at', at(now)).lte('authorization_expires_at', at(now + hold.RENEW_BEFORE_MS)),
    (gig, payment) => endsSoon(gig, payment, now));
  let gone = await each((query) => query.in('payment_status', hold.NOT_HELD).not('stripe_payment_intent_id', 'is', null).gte('updated_at', at(now - LOOK_BACK_MS)),
    (gig, payment) => isGone(gig, payment, now));
  const later = await comingUp(now);
  for (let i = 0; i < later.length; i += PAGE) {
    gone += await each((query) => query.in('id', later.slice(i, i + PAGE)).not('stripe_payment_intent_id', 'is', null).lt('updated_at', at(now - LOOK_BACK_MS)),
      (gig, payment) => isGone(gig, payment, now));
  }
  if (read || ending || gone) logger.info('[remindAboutHolds] Holds are looked after', { read, ending, gone });
  return { read, ending, gone };
}

module.exports = remindAboutHolds;
