'use strict';

/**
 * A resident's Local Offers: reading one, clipping its coupon and showing it in store (Wave E, E-PR3), mounted at
 * /api/mailbox/v2/offers. Every route answers 404 while `business_mail_campaigns` is off for the caller, and treats a
 * delivery the caller may not open (not their Home's, or their occupancy isn't proven) as one that does not exist.
 *
 *   GET  /:deliveryId                  the offer, and the home's coupon once clipped
 *   POST /:deliveryId/read/start       opens a timed read: { session_id, session_nonce, earn_eligible, offer }
 *   POST /:deliveryId/read/heartbeat   { session_id, session_nonce }: still on screen (counted from 4 seconds in)
 *   POST /:deliveryId/read/close       { session_id, session_nonce, active_time_ms }: the server decides if it was read
 *   POST /:deliveryId/clip             { save_to_vault? }: one coupon per home; optionally filed in the Vault
 *   GET  /:deliveryId/qr               the 5-minute QR and the typed fallback code
 *   POST /seen                         { delivery_ids }: pieces that were on the open shelf, half on screen for a second
 *   POST /:deliveryId/tap              { what: website | directions | profile | order }: the first time a home did it
 *   POST /:deliveryId/share            tells the rest of the household about it; { shared_with, text }
 *   POST /:deliveryId/release          { expected_reservation_version? }: call off the displayed checkout
 *   POST /:deliveryId/preview          { subtotal_cents, tax_cents?, page_slug?, event_type_slug? }: what the coupon
 *                                      takes off a sale (and, for a service's booking, what that booking charges and
 *                                      gives back); nothing held
 *
 * A coupon is used online by passing its `redemption.id` as `offer_redemption_id` to a business payment's quote and
 * pay routes (routes/businessMoney.js, routes/payLinks.js), or to a business's booking (routes/schedulingPublic.js); or
 * by its typed code, `offer_code`. With the mailbox off, a coupon already saved still opens here (`savedGate`), and the
 * list of them is GET /api/me/coupons.
 */

const express = require('express');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const { forgetPressesOf } = require('../middleware/samePress');
const logger = require('../utils/logger');
const { isLaunchFeatureEnabled } = require('../utils/featureFlags');
const deliveries = require('../services/coupons/offerDeliveries');
const readSessions = require('../services/coupons/readSessions');
const redemptions = require('../services/coupons/offerRedemptions');

const activity = require('../services/mailCampaigns/activity');
const savings = require('../services/mailCampaigns/savings');

const router = express.Router();

function sendError(res, err, fallback, logLine) {
  if (err?.statusCode && err.statusCode < 500) {
    return res.status(err.statusCode).json({
      error: err.message, code: err.code,
      ...(err.redeemed_at ? { redeemed_at: err.redeemed_at } : {}),
      ...(err.reserved_until ? { reserved_until: err.reserved_until } : {}),
      ...(err.field ? { field: err.field } : {}),
    });
  }
  if (err?.statusCode === 503) return res.status(503).json({ error: err.message, code: err.code || 'UNAVAILABLE' });
  logger.error(logLine, { error: err?.message });
  return res.status(500).json({ error: fallback, code: 'INTERNAL_ERROR' });
}

/**
 * Signed in, mail campaigns on for this person, and a delivery id that could be one; and the mailbox on, but for a coupon
 * somebody already saved (`saved`), which can be opened, shown and used without it.
 */
const gateFor = ({ saved }) => [verifyToken, async (req, res, next) => {
  try {
    const user = { id: req.user.id, role: req.user.role };
    const open = deliveries.UUID.test(String(req.params.deliveryId || '')) && await deliveries.campaignsOn(user)
      && (isLaunchFeatureEnabled('mailbox') || (saved && await isSaved(req.params.deliveryId, user)));
    if (!open) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    req.offerUser = user;
    return next();
  } catch (err) {
    return sendError(res, err, 'Failed to load this offer', 'Offer gate error');
  }
}];

async function isSaved(deliveryId, user) {
  return Boolean(await redemptions.redemptionForDelivery(await deliveries.readableDelivery(deliveryId, user.id, { allowExpired: true }), user.id));
}
const gate = gateFor({ saved: false });
const savedGate = gateFor({ saved: true });

const sessionSchema = Joi.object({
  session_id: Joi.string().uuid().required(),
  session_nonce: Joi.string().max(200).required(),
  active_time_ms: Joi.number().integer().min(0).max(24 * 60 * 60 * 1000).allow(null),
});

/** Signed in, with the mailbox and mail campaigns on: for a list of pieces, where one id isn't in the address. */
async function shelfGate(req, res, next) {
  try {
    if (!isLaunchFeatureEnabled('mailbox') || !(await deliveries.campaignsOn({ id: req.user.id, role: req.user.role }))) {
      return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
    }
    return next();
  } catch (err) {
    return sendError(res, err, 'Failed to note that', 'Offer gate error');
  }
}

// Nothing the reader sees waits for these two, and nothing they answer says whether a piece exists.
router.post('/seen', verifyToken, shelfGate, validate(Joi.object({
  delivery_ids: Joi.array().items(Joi.string().uuid()).min(1).max(activity.MOST_SEEN).required(),
})), async (req, res) => {
  try {
    await activity.seen(req.body.delivery_ids, req.user.id);
    res.status(204).end();
  } catch (err) {
    sendError(res, err, 'Failed to note that', 'Offers seen error');
  }
});

router.post('/:deliveryId/tap', savedGate, validate(Joi.object({ what: Joi.string().valid(...activity.TAPS).required() })), async (req, res) => {
  try {
    await activity.tapped(await deliveries.readableDelivery(req.params.deliveryId, req.offerUser.id, { allowExpired: true }), req.body.what);
    res.status(204).end();
  } catch (err) {
    sendError(res, err, 'Failed to note that', 'Offer tap error');
  }
});

// Before the piece's own address: "savings" is no piece.
router.get('/savings', verifyToken, shelfGate, async (req, res) => {
  try {
    res.json({ page: await savings.savingsFor(req.user) });
  } catch (err) {
    sendError(res, err, "Couldn't add up your savings just now. Try again in a moment.", 'Offer savings error');
  }
});

router.post('/:deliveryId/feedback', savedGate, validate(Joi.object({ what: Joi.string().valid(...savings.SAYS).required() })), async (req, res) => {
  try {
    res.json(await savings.say(await deliveries.readableDelivery(req.params.deliveryId, req.offerUser.id, { allowExpired: true }), req.body.what));
  } catch (err) {
    sendError(res, err, "Couldn't save that just now. Try again in a moment.", 'Offer feedback error');
  }
});

router.post('/:deliveryId/share', gate, async (req, res) => {
  try {
    res.json(await activity.shareWithHome(await deliveries.readableDelivery(req.params.deliveryId, req.offerUser.id), req.offerUser));
  } catch (err) {
    sendError(res, err, "Couldn't share this just now. Try again in a moment.", 'Offer share error');
  }
});

router.get('/:deliveryId', savedGate, async (req, res) => {
  try {
    const loaded = await deliveries.readableDelivery(req.params.deliveryId, req.offerUser.id, { allowExpired: true });
    const redemption = await redemptions.redemptionForDelivery(loaded, req.offerUser.id);
    res.json({ offer: await deliveries.offerView(loaded, redemption, req.offerUser) });
  } catch (err) {
    sendError(res, err, 'Failed to load this offer', 'Offer read error');
  }
});

router.post('/:deliveryId/read/start', gate, validate(Joi.object({
  device_id: Joi.string().max(200).allow('', null),
  platform: Joi.string().valid('web', 'ios', 'android').allow(null),
})), async (req, res) => {
  try {
    res.json(await readSessions.start({ deliveryId: req.params.deliveryId, user: req.offerUser, req }));
  } catch (err) {
    sendError(res, err, 'Failed to open this offer', 'Offer read start error');
  }
});

router.post('/:deliveryId/read/heartbeat', gate, validate(sessionSchema), async (req, res) => {
  try {
    res.json(await readSessions.heartbeat({
      deliveryId: req.params.deliveryId, sessionId: req.body.session_id, nonce: req.body.session_nonce, userId: req.offerUser.id,
    }));
  } catch (err) {
    sendError(res, err, 'Failed to record this read', 'Offer read heartbeat error');
  }
});

router.post('/:deliveryId/read/close', gate, validate(sessionSchema), async (req, res) => {
  try {
    res.json(await readSessions.close({
      deliveryId: req.params.deliveryId, sessionId: req.body.session_id, nonce: req.body.session_nonce, userId: req.offerUser.id,
      userRole: req.offerUser.role, activeTimeMs: req.body.active_time_ms || 0,
    }));
  } catch (err) {
    sendError(res, err, 'Failed to finish this read', 'Offer read close error');
  }
});

router.post('/:deliveryId/clip', gate, validate(Joi.object({ save_to_vault: Joi.boolean().default(false) })), async (req, res) => {
  try {
    res.json(await redemptions.clip({ deliveryId: req.params.deliveryId, user: req.offerUser, saveToVault: req.body.save_to_vault === true }));
  } catch (err) {
    sendError(res, err, 'Failed to clip this coupon', 'Offer clip error');
  }
});

router.get('/:deliveryId/qr', savedGate, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await redemptions.qrFor({ deliveryId: req.params.deliveryId, user: req.offerUser }));
  } catch (err) {
    sendError(res, err, 'Failed to show this coupon', 'Offer QR error');
  }
});

router.post('/:deliveryId/release', savedGate, validate(Joi.object({
  expected_reservation_version: Joi.string().length(64).hex().strict(),
}).unknown(false), { hide: ['expected_reservation_version'] }), async (req, res) => {
  try {
    res.json(await redemptions.releaseForResident({
      deliveryId: req.params.deliveryId, user: req.offerUser, expectedReservationVersion: req.body?.expected_reservation_version,
    }));
  } catch (err) {
    sendError(res, err, 'Failed to release this coupon', 'Offer release error');
  } finally {
    // Its booking may have ended, also where this answers an error: booked again at once, it isn't given the old answer.
    forgetPressesOf(req.offerUser.id);
  }
});

router.post('/:deliveryId/preview', savedGate, validate(Joi.object({
  subtotal_cents: Joi.number().integer().min(1).max(99_999_999).required(),
  tax_cents: Joi.number().integer().min(0).max(99_999_999).default(0),
  // The service being booked with it, when it is a booking: the answer then carries `booking`.
  page_slug: Joi.string().max(100),
  event_type_slug: Joi.string().max(100),
  // What the customer added to that service: the subtotal is for all of it (services/scheduling/addOns.js).
  add_on_ids: Joi.array().items(Joi.string().max(64)).max(12),
}).and('page_slug', 'event_type_slug')), async (req, res) => {
  try {
    res.json(await redemptions.previewForResident({
      deliveryId: req.params.deliveryId, user: req.offerUser, subtotalCents: req.body.subtotal_cents, taxCents: req.body.tax_cents || 0,
      pageSlug: req.body.page_slug || null, eventTypeSlug: req.body.event_type_slug || null, addOnIds: req.body.add_on_ids || [],
    }));
    void startedFrom(req);
  } catch (err) {
    sendError(res, err, 'Failed to price this coupon', 'Offer preview error');
  }
});

/** The booking or payment page this price was asked for has been opened (never waited for). */
async function startedFrom(req) {
  const loaded = await deliveries.loadDelivery(req.params.deliveryId).catch(() => null);
  if (!loaded) return;
  await activity.checkoutStarted({
    businessUserId: loaded.campaign.business_user_id, viewerId: req.offerUser.id, viewerKey: req.offerUser.id,
    via: req.body.page_slug ? 'booking' : 'payment', subtotalCents: req.body.subtotal_cents, deliveryId: loaded.delivery.id,
  });
}

module.exports = router;
