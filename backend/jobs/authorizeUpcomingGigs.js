// ============================================================
// JOB: Authorize Upcoming Gigs
// Runs hourly. For gigs starting within 24 hours that have a
// saved card (ready_to_authorize), creates a PaymentIntent
// off-session; an owner without one is told once that they can
// authorize. Also enforces auto-cancel for auth failures
// within 2 hours of start.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const { recover, tellRefused, tellDeclined } = require('../services/legacyGigAuthorization');
const { PAYMENT_STATES } = require('../stripe/paymentStateMachine');
const { createNotification } = require('../services/notificationService');
const { tellPoster } = require('../services/gigSides');
const alerting = require('../services/alertingService');
const logger = require('../utils/logger');

/** This many refusals in one run are no coincidence. */
const REFUSED_TO_ALERT = 3;

async function holdOrCallOff() {
  const now = new Date();
  const twentyFourHoursFromNow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const twoHoursFromNow = new Date(now.getTime() + 2 * 60 * 60 * 1000);

  // A hold that failed in this run is left to its poster until the next one.
  const justFailed = new Set();
  // Requests that Stripe itself refused, without trying the card: one can be a single person's, several mean a fault of ours.
  let refused = 0;

  // ─── Part 1: Authorize gigs starting within 24h ───
  try {
    // Find gigs that need authorization
    const { data: gigsToAuthorize, error } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, accepted_by, accepted_at, payment_id, title, scheduled_start')
      .eq('status', 'assigned')
      .in('payment_status', [PAYMENT_STATES.READY_TO_AUTHORIZE, PAYMENT_STATES.AUTHORIZE_PENDING])
      .not('payment_id', 'is', null)
      .lte('scheduled_start', twentyFourHoursFromNow.toISOString());

    if (error) {
      logger.error('authorizeUpcomingGigs: query error', { error: error.message });
      // Don't return — still run Part 2
    }

    if (!gigsToAuthorize || gigsToAuthorize.length === 0) {
      logger.info('authorizeUpcomingGigs: no gigs to authorize');
      // Fall through to Part 2
    }

    if (gigsToAuthorize && gigsToAuthorize.length > 0) {
    logger.info('authorizeUpcomingGigs: found gigs to authorize', { count: gigsToAuthorize.length });

    for (const gig of gigsToAuthorize) {
      try {
        const result = await recover({ gigId: gig.id, scheduler: true, mode: 'resume', expectedPaymentId: gig.payment_id });

        if (result.authorizationReady) {
          logger.info('authorizeUpcomingGigs: authorized', { gigId: gig.id, paymentId: gig.payment_id });
        } else if (result.recoveryState === 'failed') {
          // Stripe made no payment. recover() has told both people.
          if (result.refused) refused += 1;
          justFailed.add(gig.id);
        } else if (result.recoveryState === 'action_required') {
          // Off-session auth failed — notify the requester
          logger.warn('authorizeUpcomingGigs: auth failed (SCA required)', { gigId: gig.id });

          // Declined just now, with nobody at the page: both hear it once, and the poster has until the next run.
          if (result.paymentStatus === PAYMENT_STATES.AUTHORIZATION_FAILED) {
            justFailed.add(gig.id);
            await tellDeclined({ payment: { id: gig.payment_id, payer_id: gig.user_id, payee_id: gig.accepted_by }, gig, attemptId: result.authorizationAttemptId });
            continue;
          }
          // A payment page that was opened and left.
          await tellPoster(gig, {
            type: 'payment_auth_failed',
            title: 'Payment authorization failed',
            body: `Your payment for "${gig.title || 'a gig'}" needs your attention. Please update your payment to keep your booking.`,
            icon: '⚠️',
            link: `/gigs/${gig.id}`,
            metadata: { gig_id: gig.id, payment_id: gig.payment_id },
          }, { ringsAll: true });
        }
      } catch (gigErr) {
        // No saved card for an off-session hold (instant-accept tasks never collect one): only the owner can authorize.
        if (gigErr.code === 'legacy_authorization_check_required') {
          // Accepting more than a day ahead told the owner payment would open later, so say once that it has.
          // The query also reaches older unpaid tasks, so a start that has already passed gets no reminder.
          const startsAt = Date.parse(gig.scheduled_start);
          const acceptedWithinDay = startsAt - Date.parse(gig.accepted_at) <= 24 * 60 * 60 * 1000;
          if (!acceptedWithinDay && startsAt > now.getTime()) {
            await tellPoster(gig, {
              type: 'payment_action_required',
              title: 'You can authorize payment now',
              body: `Authorize payment for "${gig.title || 'your task'}" so work can start.`,
              icon: '💳',
              link: `/gigs/${gig.id}`,
              metadata: { gig_id: gig.id, payment_id: gig.payment_id, required_status: PAYMENT_STATES.AUTHORIZED },
              idempotencyKey: `payment-authorization-open:${gig.payment_id}`,
            }, { ringsAll: true });
          }
          logger.info('authorizeUpcomingGigs: waiting for the owner to authorize', { gigId: gig.id });
          continue;
        }
        logger.error('authorizeUpcomingGigs: error authorizing gig', {
          error: gigErr.message,
          gigId: gig.id,
        });
      }
    }
    } // end if gigsToAuthorize
    if (refused >= REFUSED_TO_ALERT) {
      await alerting.sendAlert({
        severity: alerting.SEVERITY.WARNING,
        title: 'Stripe refused several card holds',
        message: `Stripe refused ${refused} card holds for tasks in one run without trying the cards. Check the Stripe account. These tasks are called off near their start unless their posters hold the money.`,
        metadata: { refused },
        dedup_key: 'task-holds-refused',
      }).catch((err) => logger.error('authorizeUpcomingGigs: alert failed', { error: err.message }));
    }
  } catch (err) {
    logger.error('authorizeUpcomingGigs: Part 1 failed', { error: err.message });
  }

  // ─── Part 2: Auto-cancel gigs starting within 2h with failed auth ───
  try {
    const { data: failedGigs, error: failedErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, accepted_by, payment_id, title')
      .eq('status', 'assigned')
      .in('payment_status', [PAYMENT_STATES.AUTHORIZATION_FAILED, PAYMENT_STATES.CANCELED])
      .not('payment_id', 'is', null)
      // A Need now task starts as it is accepted: leave its owner a quarter of an hour to fix a refused card.
      .lte('accepted_at', new Date(now.getTime() - 15 * 60 * 1000).toISOString())
      .lte('scheduled_start', twoHoursFromNow.toISOString());

    if (failedErr) {
      logger.error('authorizeUpcomingGigs: failed gigs query error', { error: failedErr.message });
      return;
    }

    if (!failedGigs || failedGigs.length === 0) return;

    // The same quarter of an hour counts from a card that was refused later than that: near a new time, or for a hold that had to be placed again.
    const quarter = new Date(now.getTime() - 15 * 60 * 1000).toISOString();
    const { data: recent, error: recentErr } = await supabaseAdmin.from('GigLegacyAuthorization').select('payment_id')
      .in('payment_id', failedGigs.map((gig) => gig.payment_id)).or(`requested_at.gt.${quarter},and(provider_status.eq.refused,verified_at.gt.${quarter})`);
    if (recentErr) {
      // Nobody is called off on a guess: the next run looks again.
      logger.error('authorizeUpcomingGigs: recent holds query error', { error: recentErr.message });
      return;
    }
    const justAsked = new Set((recent || []).map((one) => one.payment_id));

    logger.info('authorizeUpcomingGigs: auto-cancelling gigs with failed auth', { count: failedGigs.length });

    for (const gig of failedGigs) {
      if (justFailed.has(gig.id) || justAsked.has(gig.payment_id)) continue;
      try {
        const result = await recover({ gigId: gig.id, scheduler: true, mode: 'cancel', expectedPaymentId: gig.payment_id });
        if (!result.cancelled) continue;
        require('../services/liveCards').followTask(gig.id, 'status-change');

        // Notify both parties
        await tellPoster(gig, {
          type: 'gig_auto_cancelled',
          title: `“${gig.title || 'Your task'}” was called off`,
          body: 'The money for it couldn’t be held on your card in time. Nothing was charged.',
          icon: '🚫',
          link: `/gigs/${gig.id}`,
          metadata: { gig_id: gig.id, reason: 'payment_failed' },
        }, { ringsAll: true });

        if (gig.accepted_by) {
          createNotification({
            userId: gig.accepted_by,
            type: 'gig_auto_cancelled',
            title: `“${gig.title || 'A task'}” was called off`,
            body: 'The money for it couldn’t be held on the poster’s card in time, so please don’t start. We’re sorry.',
            icon: '🚫',
            link: `/gigs/${gig.id}`,
            metadata: { gig_id: gig.id, reason: 'payment_failed' },
          });
        }

        logger.info('authorizeUpcomingGigs: auto-cancelled gig', { gigId: gig.id });
      } catch (cancelErr) {
        logger.error('authorizeUpcomingGigs: error auto-cancelling gig', {
          error: cancelErr.message,
          gigId: gig.id,
        });
      }
    }
  } catch (err) {
    logger.error('authorizeUpcomingGigs: Part 2 failed', { error: err.message });
  }
}

async function authorizeUpcomingGigs() {
  await holdOrCallOff();
  // After the tasks that were called off: their people have heard that, and nothing else is to be done.
  await tellRefused().catch((err) => logger.error('authorizeUpcomingGigs: the holds that failed were not told', { error: err.message }));
}

module.exports = authorizeUpcomingGigs;
