// ============================================================
// MAIL CAMPAIGN MONEY JOBS (Wave E, E-PR4 and E-PR5)
//
//   campaign-metrics-rollup   every minute    opens, reads, clips and redemptions added up per campaign
//   campaign-lifecycle        every 5 minutes funding confirmed or abandoned, the content gate retried, end dates,
//                                             budgets that ran out, saved coupons three days from their end
//   campaign-settlement       every 15 min    campaigns 48 hours past their end: reads settled, unspent refunded
//   campaign-reconciliation   hourly          funded = shards + pending + settled + refunded, to the cent
//   earn-reward-settlement    hourly          rewards past their 48 hours paid to the Wallet, or their slot returned
//   earn-campaign-risk-review every 15 min    pending rewards that look farmed held; 7-day suspension at 85
//
// Each does nothing until the Wave E tables exist (the FeatureFlag row is the sign). They keep running with the
// switches off: money already taken still has to be settled and refunded.
// ============================================================

const logger = require('../utils/logger');
const { getFlag } = require('../services/featureFlagService');

async function installed() {
  return Boolean(await getFlag('business_mail_campaigns'));
}

function job(name, run) {
  return async () => {
    if (!(await installed())) return;
    const result = await run();
    const quiet = !result || Object.values(result).every((value) => value === 0 || (Array.isArray(value) && value.length === 0));
    if (!quiet) logger.info(`[CampaignMoney] ${name}`, result);
  };
}

/* eslint-disable global-require */
const JOBS = {
  rollupCampaignMetrics: job('rollup', () => require('../services/campaignMoney/metrics').rollupDirty()),
  campaignLifecycle: job('lifecycle', async () => ({
    ...(await require('../services/campaignMoney/funding').sweepFunding()),
    ...(await require('../services/campaignMoney/settlement').sweepLifecycle()),
    ...(await require('../services/coupons/couponReminders').sendExpiryReminders()),
    reminded: await require('../services/mailCampaigns/campaigns').remindDue(),
  })),
  settleCampaigns: job('settlement', () => require('../services/campaignMoney/settlement').sweepSettlements()),
  reconcileCampaignBudgets: job('reconciliation', async () => {
    const { checked, drifted } = await require('../services/campaignMoney/settlement').reconcile();
    if (drifted.length > 0) {
      const { sendAlert, SEVERITY } = require('../services/alertingService');
      await sendAlert({
        severity: SEVERITY.CRITICAL,
        title: 'Campaign budget conservation drift detected',
        message: `${drifted.length} of ${checked} checked campaigns failed budget conservation reconciliation.`,
        metadata: {
          checked,
          drifted_count: drifted.length,
          campaign_ids: drifted.slice(0, 10).map((d) => d.campaign_id),
        },
        dedup_key: 'campaign-budget-conservation-drift',
      }).catch((err) => logger.error('[CampaignMoney] drift alert failed', { error: err.message }));
    }
    return { drifted: drifted.length, checked: drifted.length ? checked : 0 };
  }),
  settleVerifiedEarnRewards: job('earn settlement', () => require('../services/campaignMoney/earn').settleVerifiedEarnRewards()),
  reviewCampaignEarnRisk: job('earn risk review', async () => {
    const { held, suspended, released } = await require('../services/campaignMoney/earn').reviewRisk();
    return { held, suspended, released };
  }),
};

/** Runs one of the jobs above by name. pgBossJobs.js loads one small module per queue (jobs/<name>.js), which calls this. */
module.exports = function campaignMoneyJob(name) {
  return JOBS[name]();
};
