'use strict';

/**
 * The business map's catalog listings (docs/product/business-discovery-map/CONTRACT.md §6, §8). Mounted on
 * /api/businesses before routes/businesses.js (static: /listings/*).
 *
 *   GET  /listings/:id           business_map  one listing's card
 *
 * Every route needs a signed-in person; with the switch off for them, for an unknown id and for any row the map never
 * shows, it answers 404 { error: 'Not found' }.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const requireFeatureFlag = require('../middleware/requireFeatureFlag');
const logger = require('../utils/logger');
const { listingCard } = require('../services/businessMap/listing');

const router = express.Router();
const mapOn = requireFeatureFlag('business_map');

const perPerson = (windowMs, limit, message) => rateLimit({
  windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => req.user.id,
  message: { error: message, code: 'rate_limited' },
});
const cardLimiter = perPerson(60_000, 120, 'Too many requests. Wait a moment and try again.');

const notFound = (res) => res.status(404).json({ error: 'Not found' });

router.get('/listings/:id', verifyToken, mapOn, cardLimiter, async (req, res) => {
  try {
    const card = await listingCard(req.params.id);
    if (!card) return notFound(res);
    return res.json(card);
  } catch (err) {
    logger.error('business_map.listing_failed', { error: err.message });
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

module.exports = router;
