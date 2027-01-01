// ============================================================
// JOB: Settle hold renewals
// The poster of a task renews the hold on their card: the new hold stands first, then the old one is let go
// (services/gigHoldRenewal.js). What a closed page, a lost answer or Stripe left halfway is finished here, so that exactly
// one hold stays; a renewal that nobody finished within an hour is let go, and the old hold stays. Nothing is charged.
// Runs every 15 minutes.
// ============================================================

const logger = require('../utils/logger');
const { sweep } = require('../services/gigHoldRenewal');

async function settleHoldRenewals() {
  const looked = await sweep();
  if (looked) logger.info('[settleHoldRenewals] Renewals are looked after', { looked });
  return { looked };
}

module.exports = settleHoldRenewals;
