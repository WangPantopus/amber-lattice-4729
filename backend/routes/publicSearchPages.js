'use strict';

/**
 * A listing and a task for somebody signed out, and the list of those a search engine may hold (services/publicSearchPages).
 *
 *   GET /api/public/listings/:id   200, 404 (none, a draft or the Marketplace off), or 410 { gone: true, reason }
 *   GET /api/public/gigs/:id       the same for a task
 *   GET /api/public/search-pages   every one of them for the web's sitemap, in one answer
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const logger = require('../utils/logger');
const { clientIpKey } = require('../utils/clientIpKey');
const searchPages = require('../services/publicSearchPages');

const router = express.Router();

const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `public-search-pages:${clientIpKey(req)}`,
  // The web's own server reads these for every visitor and crawler (as routes/businessPublicPage.js).
  skip: (req) => req.viaWebServer === true,
  message: { error: 'Too many requests. Please try again in a minute.', code: 'RATE_LIMITED' },
});

const answered = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    logger.error('Public search page error', { path: req.path, error: err.message });
    res.status(503).json({ error: "We couldn't load this right now. Please try again.", code: 'UNAVAILABLE' });
  }
};

const one = (read) => answered(async (req, res) => {
  const found = await read(req.params.id);
  // Sold or taken down a moment ago has to read so at once.
  res.set('Cache-Control', 'no-store');
  if (!found) return res.status(404).json({ error: 'Not found' });
  if (found.gone) return res.status(410).json({ error: 'Gone', gone: true, ...found.gone });
  return res.json(found.listing || found.gig);
});

router.get('/listings/:id', limiter, one(searchPages.listing));
router.get('/gigs/:id', limiter, one(searchPages.gig));
router.get('/search-pages', limiter, answered(async (_req, res) => {
  const body = await searchPages.pages();
  res.set('Cache-Control', 'public, max-age=600');
  res.json(body);
}));

module.exports = router;
