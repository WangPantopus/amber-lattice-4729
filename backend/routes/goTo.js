'use strict';

/**
 * GET /api/go-to?q=   the places in Pantopus these words ask for, for the person asking (services/goTo).
 *
 * { go_to: [{ key, icon, title, detail, path, home_id?, business_id? }] }: at most three, none for words that ask for
 * something else. `path` is the web's address; the phones open their own screen for `key`. The words are never kept.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const { goTo } = require('../services/goTo');

const router = express.Router();

// Asked as somebody types, beside the search itself.
const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user.id,
  message: { error: 'Too many searches. Please try again shortly.' },
});

router.get('/', verifyToken, limiter, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const typed = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({ go_to: await goTo({ id: String(req.user.id), role: req.user.role }, typed) });
  } catch (err) {
    logger.error('go_to.failed', { userId: req.user?.id, error: err.message });
    res.status(500).json({ error: "Couldn't search Pantopus's screens. Please try again.", code: 'INTERNAL_ERROR' });
  }
});

module.exports = router;
