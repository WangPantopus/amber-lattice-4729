'use strict';

/**
 * A person's own insights (docs/product/insights-2026-12-25, part 3), each a whole page the apps only draw
 * (services/insights/page.js): GET answers { page }. Every one is about the signed-in person or something of theirs,
 * and anyone else is told it isn't available. Money is in Pay & Wallet and never on a profile.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');

const router = express.Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(verifyToken);
router.use(rateLimit({ windowMs: 60 * 1000, limit: 90, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: (req) => req.user.id,
  message: { error: 'Too many requests. Please try again in a minute.', code: 'RATE_LIMITED' } }));

/** Answers what `work(req)` answers; a refusal in its own words, and anything unexpected as "try again". */
const answer = (label, work) => async (req, res) => {
  try {
    if (req.params.id && !UUID.test(req.params.id)) return res.status(404).json({ error: "This isn't available.", code: 'NOT_FOUND' });
    return res.json(await work(req));
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ error: error.message, code: error.code });
    logger.error('insights.failed', { page: label, userId: req.user?.id, error: error.cause || error.message });
    return res.status(503).json({ error: "We couldn't load this right now. Please try again.", code: 'INSIGHTS_UNAVAILABLE' });
  }
};

router.get('/money', answer('money', async (req) => ({ page: await require('../services/insights/moneyPage').moneyPage(req.user.id, String(req.query.period || 'month')) })));
router.get('/post/:id', answer('post', async (req) => ({ page: await require('../services/insights/postPages').postPage(req.user.id, req.params.id) })));
router.get('/moment/:id', answer('moment', async (req) => ({ page: await require('../services/insights/postPages').momentPage(req.user.id, req.params.id) })));
router.get('/plan/:id', answer('plan', async (req) => ({ page: await require('../services/insights/planPage').planPage(req.user.id, req.params.id) })));
// "How many people came?" { count }, or { count: null } to skip it.
router.post('/plan/:id/came', answer('came', async (req) => ({ page: await require('../services/insights/planPage').sayWhoCame(req.user.id, req.params.id, req.body?.count ?? null) })));
router.get('/listing/:id', answer('listing', async (req) => ({ page: await require('../services/insights/listingPages').listingPage(req.user.id, req.params.id) })));
router.get('/listings', answer('listings', async (req) => ({ page: await require('../services/insights/listingPages').sellerPage(req.user.id, String(req.query.period || '30')) })));
router.get('/task/:id', answer('task', async (req) => ({ page: await require('../services/insights/taskPages').taskPage(req.user.id, req.params.id) })));
router.get('/tasks', answer('tasks', async (req) => ({ page: await require('../services/insights/taskPages')[req.query.view === 'did' ? 'didPage' : 'postedPage'](req.user.id) })));

module.exports = router;
