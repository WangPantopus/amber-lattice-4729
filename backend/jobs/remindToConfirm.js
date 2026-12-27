// ============================================================
// JOB: Remind to confirm
// A helper has marked a task done and its poster hasn't answered. Each reminder names the day and the time from which it
// counts as confirmed, and the amount (services/gigConfirm.js): one after a day, and a last one within a day and a half
// of that time, by email too, without which nothing is charged. A task that never counts by itself (its hold ends too soon, or it was
// done before the rule) is brought up after one day, after three, and a day before the hold on the card ends, when the
// helper hears too. Each is sent once for each time the task was marked done; none after an answer.
// Runs at 9:20 AM and 2:20 PM Pacific, so that no push goes out at night anywhere in the country.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { createNotification } = require('../services/notificationService');
const { getTeamMembersWithPermissions } = require('../utils/businessPermissions');
const { loadTaskPersonName } = require('../utils/listingCreatorIdentity');
const { DAY_MS, holdEnds, lastDay } = require('../services/gigHold');
const { silenceWords, priceOf } = require('../services/gigConfirm');
const { isInternalBusinessEmail } = require('../services/businessClaim/internalEmail');

// Long enough for the third day and for the end of a week's hold; a task left for longer isn't brought up again.
const LOOK_BACK_MS = 10 * DAY_MS;
// The runs are up to 19 hours apart: this leaves the poster most of a day at least.
const LAST_CALL_MS = 36 * 60 * 60 * 1000;
const JUST_DONE_MS = 2 * 60 * 60 * 1000;
// Nothing counts by itself sooner than this after the last reminder (start_gig_confirmation_by_time), nor later than two hours before the hold ends.
const AFTER_LAST_MS = 12 * 60 * 60 * 1000;
const BEFORE_END_MS = 2 * 60 * 60 * 1000;
const PAGE = 200;
const GIG = 'id, title, price, user_id, accepted_by, payment_id, worker_completed_at, confirm_by, confirm_told_at, ending';

/** Which reminder is due: the furthest one, so a person never gets two at once. */
function stageOf(gig, payment, now) {
  const since = now - Date.parse(gig.worker_completed_at);
  const ends = holdEnds(payment);
  if (gig.payment_id && !(ends > now)) return null; // charged already, or nothing is held any more
  if (gig.confirm_by) {
    if (Date.parse(gig.confirm_by) - now <= LAST_CALL_MS) return gig.confirm_told_at ? null : 'last';
    return since >= DAY_MS ? 'first_day' : null;
  }
  if (ends && ends - now <= LAST_CALL_MS && since >= JUST_DONE_MS) return 'hold_ends';
  if (since >= 3 * DAY_MS) return 'third_day';
  return since >= DAY_MS ? 'first_day' : null;
}

/** The poster, or for a business its owner and whoever may manage its tasks: the people who heard that it was done. */
async function posters(ownerId, helperId) {
  const { data: owner } = await supabaseAdmin.from('User').select('id, account_type').eq('id', ownerId).maybeSingle();
  const team = owner?.account_type === 'business' ? await getTeamMembersWithPermissions(ownerId, ['gigs.manage', 'gigs.post'], helperId) : [];
  return [...new Set([ownerId, ...team].map(String))].filter((id) => id !== String(helperId));
}

async function remind(gig, payment, stage, now) {
  const helper = await loadTaskPersonName(gig.accepted_by, 'Your helper', gig.user_id);
  const people = await posters(gig.user_id, gig.accepted_by);
  const ends = holdEnds(payment);
  const last = ['hold_ends', 'last'].includes(stage);
  // Three new days (the money was held again) have their own reminders.
  const key = `gig-confirm:${gig.id}:${Date.parse(gig.worker_completed_at)}:${stage}${gig.confirm_by ? `:${Date.parse(gig.confirm_by)}` : ''}`;
  const shared = { icon: '⏰', link: `/gigs/${gig.id}`, metadata: { gig_id: gig.id, reminder: stage } };
  const words = gig.confirm_by ? `Confirm it, or tell us if something is wrong. ${silenceWords(gig)}`
    : ends ? `The hold on your card lasts until ${lastDay(ends, now)}. ${last ? `Confirm by then, or ${helper} can’t be paid from it.` : `Confirm it, so ${helper} gets paid.`}`
      : 'Confirm it to close the task.';
  const title = `${stage === 'last' ? 'Last reminder: did' : 'Did'} ${helper} finish “${gig.title || 'your task'}”?`;
  for (const userId of people) {
    await createNotification({ ...shared, userId, idempotencyKey: `${key}:${userId}`,
      // Money that is about to move, or to be lost, reaches a person who turned task notices off.
      type: last ? 'payment_auth_expiring' : 'gig_reminder',
      title, body: `${helper} marked it done. ${words}` });
  }
  if (stage === 'hold_ends') {
    const poster = await loadTaskPersonName(gig.user_id, 'The poster', gig.accepted_by);
    await createNotification({ ...shared, userId: gig.accepted_by, idempotencyKey: `${key}:${gig.accepted_by}`,
      type: 'payment_auth_expiring',
      title: `${poster} hasn’t confirmed “${gig.title || 'your task'}” yet`,
      body: `The hold on their card lasts until ${lastDay(ends, now)}. We’ve reminded them. A message from you can help.` });
  }
  return { key, title, helper, people };
}

/** The last reminder by email, for a person whose phone is silent. Throws when nobody who has an address could be sent it. */
async function emailLast(gig, { title, helper }, people) {
  const { data: users, error } = await supabaseAdmin.from('User').select('id, email').in('id', people);
  if (error) throw new Error(`The addresses could not be read: ${error.message}`);
  const addresses = [...new Set((users || []).map((user) => user.email).filter((email) => email && !isInternalBusinessEmail(email)))];
  const sent = await Promise.all(addresses.map((toEmail) => require('../services/emailService').sendClaimNoticeEmail({ toEmail, heading: title,
    paragraphs: [`${helper} marked “${gig.title || 'your task'}” done. ${silenceWords(gig)}`,
      `If all is well, confirm it on the task’s page. If something is wrong, press “Report a problem” there: then nothing is ${priceOf(gig) ? 'charged' : 'confirmed'} by itself, and support writes to you.`],
    buttonLabel: 'Open the task', path: `/app/gigs/${gig.id}` })));
  if (addresses.length && !sent.some((result) => result?.success)) throw new Error('The last reminder could not be emailed');
}

/**
 * The task with a time that this reminder can keep. One that is less than half a day away (an earlier try to send it failed)
 * moves to half a day from now. When the hold doesn't last that long, the task has no time any more: it never counts by
 * itself, support gets it on the last day of the hold (services/gigEnding.js), and null says that there is nothing to announce.
 */
async function withRoom(gig, now) {
  const { data: payment, error } = gig.payment_id
    ? await supabaseAdmin.from('Payment').select('payment_status, authorization_expires_at').eq('id', gig.payment_id).maybeSingle() : { data: null };
  if (error) throw new Error(`The payment could not be read: ${error.message}`);
  const soonest = now + AFTER_LAST_MS;
  const lasts = !gig.payment_id || holdEnds(payment) - BEFORE_END_MS >= soonest;
  if (lasts && Date.parse(gig.confirm_by) >= soonest) return gig;
  const { data: moved, error: moveError } = await supabaseAdmin.from('Gig').update({ confirm_by: lasts ? new Date(soonest).toISOString() : null })
    .eq('id', gig.id).eq('confirm_by', gig.confirm_by).is('confirm_told_at', null).is('owner_confirmed_at', null).is('completion_problem_at', null).select('*').maybeSingle();
  if (moveError) throw new Error(`The new time could not be written down: ${moveError.message}`);
  return moved?.confirm_by ? moved : null;
}

/**
 * The last reminder before a task counts as confirmed. Nothing is charged without it, so it is written down on the task
 * only once the notice is read back as stored for its poster (for a business, for somebody who may manage the task) and
 * the email is on its way. Until then the next run tries again.
 */
async function remindLast(finished, now = Date.now()) {
  const gig = await withRoom(finished, now);
  if (!gig) return;
  const told = await remind(gig, null, 'last', now);
  const { data: stored, error: readError } = await supabaseAdmin.from('Notification').select('user_id').in('idempotency_key', told.people.map((id) => `${told.key}:${id}`));
  if (readError) throw new Error(`The last reminder could not be read back: ${readError.message}`);
  const reached = (stored || []).map((row) => row.user_id).filter((id) => told.people.length === 1 || id !== gig.user_id);
  if (!reached.length) throw new Error('The last reminder wasn’t stored for anybody');
  await emailLast(gig, told, reached);
  const { error } = await supabaseAdmin.from('Gig').update({ confirm_told_at: new Date(now).toISOString() })
    .eq('id', gig.id).eq('worker_completed_at', gig.worker_completed_at).eq('confirm_by', gig.confirm_by).is('confirm_told_at', null);
  if (error) throw new Error(`The reminder could not be written down: ${error.message}`);
}

async function remindToConfirm(now = Date.now()) {
  let sent = 0;
  for (let from = 0; ; from += PAGE) {
    const { data: gigs, error } = await supabaseAdmin.from('Gig').select(GIG)
      .eq('status', 'completed').is('owner_confirmed_at', null).is('completion_problem_at', null).not('accepted_by', 'is', null)
      .gte('worker_completed_at', new Date(now - LOOK_BACK_MS).toISOString())
      .order('worker_completed_at', { ascending: true }).order('id').range(from, from + PAGE - 1);
    if (error) throw new Error(`The tasks could not be read: ${error.message}`);
    if (!gigs?.length) break;
    const ids = gigs.map((gig) => gig.payment_id).filter(Boolean);
    const { data: payments, error: paymentError } = ids.length
      ? await supabaseAdmin.from('Payment').select('id, payment_status, authorization_expires_at').in('id', ids) : { data: [] };
    if (paymentError) throw new Error(`The payments could not be read: ${paymentError.message}`);
    const byId = new Map(payments.map((payment) => [payment.id, payment]));
    for (const gig of gigs) {
      // The two talk about ending it, or support looks at it.
      if (['asked', 'with_support', 'agreed'].includes(gig.ending?.state)) continue;
      const payment = byId.get(gig.payment_id) || null;
      const stage = stageOf(gig, payment, now);
      if (!stage) continue;
      try {
        if (stage === 'last') await remindLast(gig, now);
        else await remind(gig, payment, stage, now);
        sent += 1;
      } catch (err) {
        logger.error('[remindToConfirm] A reminder was not sent', { gigId: gig.id, error: err.message });
      }
    }
    if (gigs.length < PAGE) break;
  }
  if (sent) logger.info('[remindToConfirm] Reminders are up to date', { tasks: sent });
  return { tasks: sent };
}

module.exports = Object.assign(remindToConfirm, { posters, remindLast, AFTER_LAST_MS });
