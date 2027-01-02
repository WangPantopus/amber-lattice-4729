/**
 * Gigs V2 Routes — New endpoints for Gigs MVP
 *
 * Mounted at /api/gigs alongside existing gig routes.
 * All paths here are NEW — no conflicts with routes/gigs.js.
 *
 * Endpoints:
 *   POST /:gigId/instant-accept
 *   POST /:gigId/share-status
 *   GET  /status/:token          (public, no auth)
 *   POST /:gigId/update-location
 */

const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { isDeepStrictEqual } = require('node:util');
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const { onBusinessSide } = require('../services/chatBusinessAccess');
const { sideOf, tellPoster, releasedGig, releasedGigs, onlyReleasedGigs, withoutInviteAndSeries } = require('../services/gigSides');
const logger = require('../utils/logger');
const stripeService = require('../stripe/stripeService');
const blockService = require('../services/blockService');
const taskAddress = require('../services/taskAddress');
const gigEligibility = require('../services/gigEligibility');
const { REFUSED } = require('../services/payoutSetup');
const gigPriceRules = require('../services/gigPriceRules');
const taskFee = require('../services/taskFee');
const { recover, declinedKey, tellHelperNotHeld } = require('../services/legacyGigAuthorization');
const { PAYMENT_STATES } = require('../stripe/paymentStateMachine');
const { emitPrivateGigUpdate } = require('../socket/chatSocketio');
const parsePostGISPoint = require('../utils/parsePostGISPoint');
const { timestampMicros } = require('../services/chatReadState');
const { hydrateListingCreatorIdentities, serializeTaskPerson } = require('../utils/listingCreatorIdentity');

// ============ REAL-TIME HELPER (same pattern as gigs.js) ============

function emitGigUpdate(req, gigId, eventType, extra) {
  require('../services/liveCards').followTask(gigId, eventType);
  const io = req.app.get('io');
  if (!io) return;
  io.to(`gig:${gigId}`).emit(`gig:${eventType}`, {
    gigId,
    eventType,
    timestamp: Date.now(),
    ...extra,
  });
}

// The stored timestamp and conditional write enforce this across API processes.
const LOCATION_UPDATE_INTERVAL_MS = 30_000;

// ============ HAVERSINE HELPER ============

/**
 * Straight-line distance between two lat/lng pairs in kilometres.
 */
function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371; // Earth radius km
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// =====================================================================
//  POST /:gigId/instant-accept
// =====================================================================

router.post('/:gigId/instant-accept', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const helperId = req.user.id;

    // Only a helper recovering their existing assignment can skip publication.
    const columns = `id, user_id, status, engagement_mode, price, title, scheduled_start, origin_home_id, accepted_by, updated_at, deadline, ${gigEligibility.LICENCE_COLUMNS}`;
    const released = await releasedGig(gigId, columns);
    const { data: gig, error: gigErr } = released.error || released.data ? released
      : await supabaseAdmin.from('Gig').select(columns).eq('id', gigId)
        .eq('status', 'assigned').eq('accepted_by', helperId).maybeSingle();

    if (gigErr) return res.status(503).json({ error: 'Task acceptance is temporarily unavailable' });
    if (!gig) {
      return res.status(404).json({ error: 'Gig not found' });
    }

    // 2. Validate engagement mode
    if (gig.engagement_mode !== 'instant_accept') {
      return res.status(400).json({
        error: 'This task does not use instant accept',
      });
    }

    // 3. Validate not already assigned
    const replay = gig.status === 'assigned' && gig.accepted_by === helperId;
    if (gig.status !== 'open' && !replay) {
      return res.status(409).json({
        error: 'This task has already been assigned',
      });
    }

    // 4. Validate not self-accept
    if (await onBusinessSide(gig.user_id, helperId)) {
      return res.status(400).json({
        error: 'You cannot accept your own task',
      });
    }

    try {
      if (await blockService.isBlocked(gig.user_id, helperId)) {
        return res.status(403).json({ code: 'blocked', error: 'You cannot accept this task' });
      }
    } catch {
      return res.status(503).json({ error: 'Task acceptance is temporarily unavailable. Please retry.' });
    }
    const refusal = replay ? null
      : (await gigEligibility.takeRefusal(helperId, gig, 'take tasks')) || (await gigPriceRules.needNowRefusal(helperId));
    if (refusal) return res.status(refusal.status).json(refusal.body);

    const gigPrice = Number(gig.price);
    let customerId = null;
    let fee = null;
    if (!replay && gig.deadline && Date.parse(gig.deadline) <= Date.now()) {
      return res.status(409).json({ code: 'expired', error: 'This task is no longer accepting helpers' });
    }
    if (gigPrice > 0 && !replay) {
      const unpayable = await gigEligibility.payeeRefusal(helperId);
      if (unpayable) return res.status(unpayable.status).json(unpayable.body);
      try {
        customerId = await stripeService.getOrCreateCustomer(gig.user_id);
        fee = await taskFee.taskFee({ posterId: gig.user_id, helperId, gigId, amountCents: Math.round(gigPrice * 100) });
      } catch (paymentErr) {
        logger.error('Instant accept: payer setup unavailable', { gigId, error: paymentErr.message });
        return res.status(503).json({ code: 'payer_payment_required', error: 'The task owner’s payment setup is unavailable. Please try again later.' });
      }
    }

    // Reserve the payment and assignment in one transaction before any intent, on the card the owner chose for this
    // task while posting. Without one, only the owner may start checkout through assigned authorization recovery.
    const { data: reservation, error: reserveError } = await supabaseAdmin.rpc(fee?.version ? 'reserve_instant_gig_with_basis' : 'reserve_instant_gig', {
      p_gig_id: gigId, p_helper_id: helperId, p_updated_at: gig.updated_at,
      p_customer_id: customerId, p_platform_fee: fee?.platformFee ?? null,
      ...(fee?.version ? { p_fee_basis: fee.basis, p_fee_version: fee.version } : {}),
    });
    if (reserveError || !reservation) {
      logger.error('Instant accept reservation failed', { gigId, error: reserveError?.message });
      return res.status(503).json({ error: 'Task acceptance is temporarily unavailable. Please retry.' });
    }
    if (reservation.code) {
      const errors = {
        not_found: [404, 'Gig not found'],
        wrong_mode: [400, 'This task does not use instant accept'],
        self_accept: [400, 'You cannot accept your own task'],
        blocked: [403, 'You cannot accept this task'],
        payout_refused: [403, REFUSED.join(' ')],
        assigned: [409, 'This task has already been assigned'],
        changed: [409, 'This task has changed. Refresh it before accepting.'],
        expired: [409, 'This task is no longer accepting helpers'],
        payment_pending: [409, 'This task has a payment in progress. Please try again later.'],
        invalid_price: [409, 'This task’s price needs to be updated by its owner'],
      };
      const [status, message] = errors[reservation.code] || [503, 'Task acceptance is temporarily unavailable'];
      return res.status(status).json({ code: reservation.code, error: message });
    }
    const updated = reservation.gig;

    // Hold the money now, so the helper sets off knowing it is there. If the bank refuses or the answer is lost, the
    // assignment stands and the owner is asked for the payment, as for a task without a saved card.
    let refused = false;
    let declined = null;
    let unanswered = false;
    let paymentHeld = updated.payment_status === PAYMENT_STATES.AUTHORIZED;
    if (reservation.onCard || (reservation.reused && gigPrice > 0 && !paymentHeld)) {
      try {
        const hold = await recover({ gigId, scheduler: true, mode: reservation.onCard ? 'resume' : 'check', expectedPaymentId: updated.payment_id });
        paymentHeld = hold.authorizationReady === true;
        refused = hold.recoveryState === 'failed';
        if (hold.recoveryState === 'action_required' && hold.paymentStatus === PAYMENT_STATES.AUTHORIZATION_FAILED) declined = hold.authorizationAttemptId;
        if (hold.paymentStatus) updated.payment_status = hold.paymentStatus;
      } catch (holdErr) {
        unanswered = true;
        logger.warn('Instant accept: the hold on the saved card is not confirmed', { gigId, code: holdErr.code, error: holdErr.message });
      }
    }

    // A successful retry returns the existing assignment without duplicate alerts.
    if (!reservation.reused) try {
      await tellPoster(gig, {
        type: 'task_accepted',
        title: 'Someone accepted your task!',
        body: paymentHeld
          ? `Someone is on their way for "${gig.title}". ${gigPriceRules.money(gigPrice)} is held on your card until the work is confirmed.`
          : `Your task "${gig.title}" has been accepted.`,
        icon: '⚡',
        link: `/gig/${gigId}`,
        metadata: { gig_id: gigId },
      }, { ringsAll: true });

      // (After a card that was refused, recover() has asked for another one.)
      if (gigPrice > 0 && !paymentHeld && !refused) {
        // A payment hold can start only a day before the task, and the hourly job reminds the owner then.
        const opensLater = Date.parse(gig.scheduled_start) - Date.now() > 24 * 60 * 60 * 1000;
        await tellPoster(gig, {
          type: 'payment_action_required',
          title: opensLater ? 'Payment authorization opens later' : 'Complete payment authorization',
          body: opensLater
            ? `Your task "${gig.title}" has been accepted. You can authorize payment starting one day before it begins. We'll remind you then.`
            : `Your task "${gig.title}" has been accepted. Please complete payment authorization so work can start.`,
          icon: '💳',
          link: `/gigs/${gigId}`,
          metadata: { gig_id: gigId, required_status: PAYMENT_STATES.AUTHORIZED },
          // The hourly job looks after a declined card, and doesn't ask for it twice.
          ...(declined ? { idempotencyKey: declinedKey(declined) } : {}),
        }, { ringsAll: true });
      }
      // They are about to set off. (After a card that was refused, recover() has told them.) Once they know, they also hear when it is held.
      if (declined || unanswered) await tellHelperNotHeld({ payment: { id: updated.payment_id, payer_id: gig.user_id, payee_id: helperId }, gig });
    } catch (notifErr) {
      logger.error('Failed to send instant-accept notification', { gigId, error: notifErr.message });
    }

    // 8. Real-time event
    emitGigUpdate(req, gigId, 'status-change');

    return res.status(200).json({
      message: 'Task accepted successfully',
      gig: withoutInviteAndSeries(updated),
      paymentRequired: gigPrice > 0,
      paymentHeld,
      requiresPaymentSetup: gigPrice > 0 && !paymentHeld,
      isSetupIntent: false,
      payment: null,
      assignment: {
        gig_id: gigId,
        helper_id: helperId,
        accepted_at: updated.accepted_at,
      },
    });
  } catch (err) {
    logger.error('Instant accept error', { error: err.message, stack: err.stack });
    return res.status(500).json({ error: 'Failed to accept task' });
  }
});

// =====================================================================
//  POST /:gigId/share-status
// =====================================================================

router.post('/:gigId/share-status', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { gigId } = req.params;
    const userId = req.user.id;
    const { data: gig, error: gigErr } = await releasedGig(gigId,
      'id, user_id, accepted_by, status_share_token, status_share_expires_at');

    if (gigErr) return res.status(503).json({ error: 'Task sharing is temporarily unavailable' });
    if (!gig) return res.status(404).json({ error: 'Gig not found' });
    const side = await sideOf(gig, userId);
    if (!side.isPoster && !side.isWorker) {
      return res.status(403).json({ error: 'Not authorised to share this task status' });
    }

    const token = crypto.randomBytes(16).toString('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    let update = onlyReleasedGigs(supabaseAdmin.from('Gig')
      .update({ status_share_token: token, status_share_expires_at: expiresAt }).eq('id', gigId));
    // A delayed command cannot replace another work relationship or newer link.
    for (const field of ['user_id', 'accepted_by', 'status_share_token', 'status_share_expires_at']) {
      update = gig[field] == null ? update.is(field, null) : update.eq(field, gig[field]);
    }
    const { data: saved, error: updateErr } = await update.select('status_share_token, status_share_expires_at').maybeSingle();
    if (updateErr) {
      logger.error('Failed to save share token', { gigId, error: updateErr.message });
      return res.status(500).json({ error: 'Failed to generate share link' });
    }
    if (!saved) return res.status(409).json({ error: 'Task sharing changed. Reopen the task and try again.' });
    if (saved.status_share_token !== token || Date.parse(saved.status_share_expires_at) !== Date.parse(expiresAt)) {
      return res.status(503).json({ error: 'Share link could not be confirmed. Please retry.' });
    }
    const baseUrl = (process.env.APP_URL || 'https://pantopus.com').replace(/\/$/, '');
    return res.status(200).json({ share_url: `${baseUrl}/status/${token}`, expires_at: saved.status_share_expires_at });
  } catch (err) {
    logger.error('Share status error', { error: err.message });
    return res.status(500).json({ error: 'Failed to share status' });
  }
});

// Only an explicit departure starts a leg. A task can stay assigned through
// arrival, pickup and drop-off. Older clients stored the details as JSON text.
function currentDeparture(gig) {
  if (!gig.accepted_by || !['assigned', 'in_progress'].includes(gig.status)) return null;
  let details = gig.urgent_details;
  if (typeof details === 'string') {
    try { details = JSON.parse(details); } catch { return null; }
  }
  if (details?.current_fulfillment_status !== 'on_the_way') return null;
  const departed = timestampMicros(details.fulfillment_status_updated_at);
  if (departed == null || departed > BigInt(Date.now()) * 1000n) return null;
  if (gig.accepted_at != null) {
    const accepted = timestampMicros(gig.accepted_at);
    if (accepted == null || departed < accepted) return null;
  }
  return { departed, sharePoint: details.shareLocationDuringTask === true };
}

// Public bearer-link reader. Recheck the link after the helper lookup so a
// revoked/expired link or replaced helper cannot use the opening snapshot.
router.get('/status/:token', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { token } = req.params;
    if (!/^[a-f0-9]{32}$/.test(token)) return res.status(404).json({ error: 'Not found' });
    const columns = 'id, title, status, helper_eta_minutes, helper_location_updated_at, updated_at, status_share_expires_at, accepted_by, accepted_at, urgent_details';
    const { data: gig, error: gigErr } = await releasedGigs(columns).eq('status_share_token', token).maybeSingle();
    if (gigErr) return res.status(503).json({ error: 'Status is temporarily unavailable' });
    if (!gig) return res.status(404).json({ error: 'Not found' });
    const live = task => ['open', 'assigned', 'in_progress'].includes(task.status)
      && Date.parse(task.status_share_expires_at) > Date.now();
    if (!live(gig)) return res.status(404).json({ error: 'Status link expired' });

    // A helper who named their Local Profile goes by that name, as on the task (serializeTaskPerson). Anyone else, a
    // business included, keeps the first name alone, as before: never the full account name.
    let helperFirstName = null;
    if (gig.accepted_by) {
      const holder = { user_id: gig.accepted_by };
      await hydrateListingCreatorIdentities(holder);
      const helper = holder.creator;
      helperFirstName = helper?.display_name && helper.account_type !== 'business'
        ? serializeTaskPerson(helper).displayName
        : helper?.first_name || null;
    }
    const { data: current, error: currentErr } = await releasedGigs(columns).eq('id', gig.id).eq('status_share_token', token).maybeSingle();
    if (currentErr) return res.status(503).json({ error: 'Status is temporarily unavailable' });
    if (!current || current.accepted_by !== gig.accepted_by || current.accepted_at !== gig.accepted_at || !live(current)) {
      return res.status(404).json({ error: 'Status link expired or unavailable' });
    }
    const departure = currentDeparture(current);
    const located = timestampMicros(current.helper_location_updated_at);
    // Match the shared page's five-minute window, including on older clients.
    const nowMicros = BigInt(Date.now()) * 1000n;
    const hasCurrentEstimate = departure && located != null && located >= departure.departed
      && located <= nowMicros && nowMicros - located < 300_000_000n && current.helper_eta_minutes != null;
    // Limited shared status: excludes IDs, addresses, exact coordinates and payment details.
    return res.status(200).json({
      title: current.title,
      status: current.status,
      helper_first_name: helperFirstName,
      helper_eta_minutes: hasCurrentEstimate ? current.helper_eta_minutes : null,
      helper_location_updated_at: hasCurrentEstimate ? current.helper_location_updated_at : null,
      updated_at: current.updated_at,
      expires_at: current.status_share_expires_at,
    });
  } catch (err) {
    logger.error('Public status lookup error', { error: err.message });
    return res.status(500).json({ error: 'Failed to retrieve status' });
  }
});

// =====================================================================
//  POST /:gigId/update-location   (assigned helper only)
// =====================================================================

router.post('/:gigId/update-location', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const helperId = req.user.id;
    const { latitude, longitude } = req.body || {};

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
      || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      return res.status(400).json({ error: 'Valid numeric latitude and longitude are required' });
    }

    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, accepted_by, status, accepted_at, started_at, updated_at, urgent_details, exact_location, helper_last_location, helper_location_updated_at, helper_eta_minutes, address_from, engagement_mode')
      .eq('id', gigId)
      .maybeSingle();
    if (gigErr) return res.status(503).json({ error: 'Unable to verify the current task' });
    if (!gig) return res.status(404).json({ error: 'Gig not found' });
    if (gig.accepted_by !== helperId) {
      return res.status(403).json({ error: 'Only the assigned helper can update location' });
    }
    const departure = currentDeparture(gig);
    if (!departure) {
      return res.status(409).json({ error: 'Location updates require a current trip. Refresh the task.' });
    }
    const previousUpdate = Date.parse(gig.helper_location_updated_at);
    if (Number.isFinite(previousUpdate) && Date.now() - previousUpdate < LOCATION_UPDATE_INTERVAL_MS) {
      return res.status(429).json({ error: 'Location updates limited to once per 30 seconds' });
    }

    const target = parsePostGISPoint(gig.exact_location);
    await taskAddress.fill([gig], helperId);
    // The minutes from wherever they say they are would give the place away before the address is theirs to read.
    const etaMinutes = !taskAddress.isHeldBack(gig, helperId) && target && Number.isFinite(target.latitude) && Number.isFinite(target.longitude)
      && Math.abs(target.latitude) <= 90 && Math.abs(target.longitude) <= 180
      ? Math.max(1, Math.round((haversineKm(latitude, longitude, target.latitude, target.longitude) / 30) * 60))
      : null;
    // The estimate can be shared without retaining the person's coordinates.
    const { sharePoint } = departure;
    const pointWkt = sharePoint ? `SRID=4326;POINT(${longitude} ${latitude})` : null;
    const now = new Date().toISOString();
    const updateData = {
      helper_last_location: pointWkt,
      helper_location_updated_at: now,
      helper_eta_minutes: etaMinutes,
      updated_at: now,
    };

    // Preserve the exact work relationship, target and previously observed update.
    // Competing requests cannot both replace the same snapshot, even on separate servers.
    let update = supabaseAdmin.from('Gig').update(updateData).eq('id', gigId)
      .eq('urgent_details', JSON.stringify(gig.urgent_details));
    for (const field of ['user_id', 'accepted_by', 'status', 'accepted_at', 'started_at', 'updated_at',
      'exact_location', 'address_from', 'helper_last_location', 'helper_location_updated_at', 'helper_eta_minutes']) {
      update = gig[field] == null ? update.is(field, null) : update.eq(field, gig[field]);
    }
    const { data: saved, error: updateErr } = await update
      .select('id, user_id, accepted_by, status, accepted_at, started_at, urgent_details, address_from, helper_last_location, helper_location_updated_at, helper_eta_minutes')
      .maybeSingle();
    if (updateErr) {
      logger.error('Failed to update helper location', { gigId, error: updateErr.message });
      return res.status(503).json({ error: 'Unable to confirm the location update' });
    }
    if (!saved) return res.status(409).json({ error: 'Task changed. Refresh before updating location' });
    const savedLocation = sharePoint ? parsePostGISPoint(saved.helper_last_location) : null;
    const pointMatches = sharePoint
      ? savedLocation?.latitude === latitude && savedLocation?.longitude === longitude
      : saved.helper_last_location === null;
    if (saved.id !== gigId || saved.user_id !== gig.user_id || saved.accepted_by !== helperId
      || saved.accepted_at !== gig.accepted_at || saved.started_at !== gig.started_at
      || saved.address_from !== gig.address_from || !isDeepStrictEqual(saved.urgent_details, gig.urgent_details)
      || saved.status !== gig.status || saved.helper_eta_minutes !== etaMinutes
      || Date.parse(saved.helper_location_updated_at) !== Date.parse(now) || !pointMatches) {
      return res.status(503).json({ error: 'Unable to confirm the location update' });
    }

    // Real-time ETA event
    await emitPrivateGigUpdate(req.app.get('io'), saved, 'gig:eta-update', {
      gigId,
      eventType: 'eta-update',
      timestamp: Date.now(),
      eta_minutes: etaMinutes,
    });

    return res.status(200).json({
      eta_minutes: etaMinutes,
      updated_at: now,
    });
  } catch (err) {
    logger.error('Update location error', { error: err.message, stack: err.stack });
    return res.status(500).json({ error: 'Failed to update location' });
  }
});

module.exports = router;
