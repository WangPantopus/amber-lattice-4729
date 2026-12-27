// ============================================================
// JOB: Remind to confirm
// A helper has marked a task done and its poster hasn't confirmed. The poster is reminded after one day, after three,
// and a day before the hold on their card ends, when the helper hears too. Each is sent once for each time the task
// was marked done, and none after the confirmation. Nothing is charged or confirmed here.
// Runs at 9:20 AM and 2:20 PM Pacific, so that no push goes out at night anywhere in the country.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { createNotification } = require('../services/notificationService');
const { getTeamMembersWithPermissions } = require('../utils/businessPermissions');
const { loadTaskPersonName } = require('../utils/listingCreatorIdentity');
const { DAY_MS, holdEnds, lastDay } = require('../services/gigHold');

// Long enough for the third day and for the end of a week's hold; a task left for longer isn't brought up again.
const LOOK_BACK_MS = 10 * DAY_MS;
// The runs are up to 19 hours apart: this leaves the poster most of a day at least.
const HOLD_ENDS_SOON_MS = 36 * 60 * 60 * 1000;
const JUST_DONE_MS = 2 * 60 * 60 * 1000;
const PAGE = 200;

/** Which reminder is due: the furthest one, so a person never gets two at once. */
function stageOf(gig, payment, now) {
  const since = now - Date.parse(gig.worker_completed_at);
  const ends = holdEnds(payment);
  if (gig.payment_id && !(ends > now)) return null; // charged already, or nothing is held any more
  if (ends && ends - now <= HOLD_ENDS_SOON_MS && since >= JUST_DONE_MS) return 'hold_ends';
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
  const ends = holdEnds(payment);
  const last = stage === 'hold_ends';
  const key = `gig-confirm:${gig.id}:${Date.parse(gig.worker_completed_at)}:${stage}`;
  const shared = { icon: '⏰', link: `/gigs/${gig.id}`, metadata: { gig_id: gig.id, reminder: stage } };
  const paid = ends ? ` The hold on your card lasts until ${lastDay(ends, now)}.` : '';
  for (const userId of await posters(gig.user_id, gig.accepted_by)) {
    await createNotification({ ...shared, userId, idempotencyKey: `${key}:${userId}`,
      // Money that is about to be lost reaches a person who turned task notices off.
      type: last ? 'payment_auth_expiring' : 'gig_reminder',
      title: `Did ${helper} finish “${gig.title || 'your task'}”?`,
      body: `${helper} marked it done.${paid} ${last ? `Confirm by then, or ${helper} can’t be paid from it.` : ends ? `Confirm it, so ${helper} gets paid.` : 'Confirm it to close the task.'}` });
  }
  if (last) {
    const poster = await loadTaskPersonName(gig.user_id, 'The poster', gig.accepted_by);
    await createNotification({ ...shared, userId: gig.accepted_by, idempotencyKey: `${key}:${gig.accepted_by}`,
      type: 'payment_auth_expiring',
      title: `${poster} hasn’t confirmed “${gig.title || 'your task'}” yet`,
      body: `The hold on their card lasts until ${lastDay(ends, now)}. We’ve reminded them. A message from you can help.` });
  }
}

async function remindToConfirm(now = Date.now()) {
  let sent = 0;
  for (let from = 0; ; from += PAGE) {
    const { data: gigs, error } = await supabaseAdmin.from('Gig')
      .select('id, title, user_id, accepted_by, payment_id, worker_completed_at')
      .eq('status', 'completed').is('owner_confirmed_at', null).not('accepted_by', 'is', null)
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
      const payment = byId.get(gig.payment_id) || null;
      const stage = stageOf(gig, payment, now);
      if (!stage) continue;
      try {
        await remind(gig, payment, stage, now);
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

module.exports = Object.assign(remindToConfirm, { posters });
