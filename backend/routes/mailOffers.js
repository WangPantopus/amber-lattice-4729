'use strict';

/**
 * A resident's local offers (Wave E, E-PR2), mounted at /api/mailbox/v2. 404 unless `business_mail_campaigns` is on
 * for the signed-in person. The shelf itself comes with GET /api/mailbox/v2/drawer/home (`local_offers_shelf`).
 *
 *   POST /offers/:deliveryId/dismiss   { stop_business?: boolean }
 *        Take the piece off the shelf. With stop_business, also stop offers from that business: for the household
 *        when the piece came to a Home, for the person when it was a note addressed to them. The business's other
 *        unopened pieces leave at once.
 *
 * Reading, clipping, the QR and redemption are the coupon work's routes, in their own file.
 */

const express = require('express');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const requireFeatureFlag = require('../middleware/requireFeatureFlag');
const logger = require('../utils/logger');
const shelf = require('../services/mailCampaigns/shelf');
const C = require('../services/mailCampaigns/constants');

const router = express.Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_FOUND = { error: "This offer isn't in your mailbox.", code: 'OFFER_NOT_FOUND' };

const dismissSchema = Joi.object({ stop_business: Joi.boolean() });

router.post('/offers/:deliveryId/dismiss', verifyToken, requireFeatureFlag(C.FLAG), validate(dismissSchema), async (req, res) => {
  try {
    if (!UUID.test(req.params.deliveryId)) return res.status(404).json(NOT_FOUND);
    return res.json(await shelf.dismiss(req.params.deliveryId, req.user.id, { stopBusiness: req.body?.stop_business === true }));
  } catch (err) {
    if (err instanceof shelf.OfferError) return res.status(err.statusCode).json({ error: err.message, code: err.code });
    logger.error('mailOffers.dismiss_failed', { error: err.message });
    return res.status(500).json({ error: "Couldn't do that just now. Try again in a moment.", code: 'INTERNAL_ERROR' });
  }
});

module.exports = router;
