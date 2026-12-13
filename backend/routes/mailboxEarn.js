'use strict';

/**
 * GET /api/mailbox/v2/earn/summary (Wave E tier E3, E-PR5): the Earn screen's numbers from the person's real
 * Wallet. 404 EARN_UNAVAILABLE unless `mailbox_earn_rewards` is open for an area the person has a mail-proven home
 * in (services/campaignMoney/earnGate.js); nothing about Earn is answered otherwise.
 * Mounted at /api/mailbox/v2 before routes/mailboxV2.js.
 */

const express = require('express');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const earn = require('../services/campaignMoney/earn');

const router = express.Router();

router.get('/earn/summary', verifyToken, async (req, res) => {
  try {
    const summary = await earn.summary(req.user.id);
    if (!summary) return res.status(404).json({ error: 'Not found', code: 'EARN_UNAVAILABLE' });
    res.set('Cache-Control', 'private, no-store');
    return res.json({ earn: summary });
  } catch (err) {
    logger.error('mailboxEarn.summary_failed', { error: err.message });
    return res.status(503).json({ error: "We couldn't load your earnings. Please try again.", code: 'EARN_SUMMARY_UNAVAILABLE' });
  }
});

module.exports = router;
