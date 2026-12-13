'use strict';

/**
 * GET /api/mailbox/v2/earn/summary (Wave E tier E3, E-PR5): the Earn screen's numbers from the person's real
 * Wallet. 404 EARN_UNAVAILABLE unless `mailbox_earn_rewards` is open for an area the person has a mail-proven home
 * in (services/campaignMoney/earnGate.js); nothing about Earn is answered otherwise.
 * PATCH /api/mailbox/v2/earn/preference { opted_in }: the person's own switch (default on). Off, local offers still
 * arrive and work; their reads create no reward. Same 404 while Earn isn't open for them.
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

router.patch('/earn/preference', verifyToken, async (req, res) => {
  try {
    if (typeof req.body?.opted_in !== 'boolean') {
      return res.status(400).json({ error: 'opted_in must be true or false.', code: 'EARN_PREFERENCE_INVALID' });
    }
    const saved = await earn.setOptIn(req.user.id, req.body.opted_in);
    if (!saved) return res.status(404).json({ error: 'Not found', code: 'EARN_UNAVAILABLE' });
    return res.json(saved);
  } catch (err) {
    logger.error('mailboxEarn.preference_failed', { error: err.message });
    return res.status(503).json({ error: "We couldn't save that. Please try again.", code: 'EARN_PREFERENCE_UNAVAILABLE' });
  }
});

module.exports = router;
