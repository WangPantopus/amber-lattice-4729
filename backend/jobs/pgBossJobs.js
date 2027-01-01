const logger = require('../utils/logger');
const dbTiming = require('../utils/dbTiming');
const metrics = require('../utils/metrics');
const tracing = require('../utils/tracing');
const householdClaimConfig = require('../config/householdClaims');

// Import existing job functions (no changes to them)
const recomputeUtilityScores = require('./recomputeUtilityScores');
const organicMatch = require('./organicMatch');
const refreshDiscoveryCache = require('./refreshDiscoveryCache');
const expirePendingPaymentBids = require('./expirePendingPaymentBids');
const lapseGigOffers = require('./lapseGigOffers');
const deliverGigAcceptance = require('./deliverGigAcceptance');
const deliverWalletSettlement = require('./deliverWalletSettlement');
const reconcileGigAuthorizationExpiry = require('./reconcileGigAuthorizationExpiry');
const deliverGigAuthorizationExpiry = require('./deliverGigAuthorizationExpiry');
const deliverGigStop = require('./deliverGigStop');
const reconcileGigStop = require('./reconcileGigStop');
const reconcileGigAcceptance = require('./reconcileGigAcceptance');
const reconcilePaymentRefunds = require('./reconcilePaymentRefunds');
const reconcileMailPieces = require('./reconcileMailPieces');
const computeReputation = require('./computeReputation');
const earnRiskReview = require('./earnRiskReview');
const processClaimWindows = require('./processClaimWindows');
const reconcileHomeHouseholdResolution = require('./reconcileHomeHouseholdResolution');
const validateHomeCoordinates = require('./validateHomeCoordinates');
const mailInterruptNotification = require('./mailInterruptNotification');
const communityModeration = require('./communityModeration');
const deliverHomeTaskAssignments = require('./deliverHomeTaskAssignments');
const generateHomeTaskRecurrences = require('./generateHomeTaskRecurrences');
// Mail campaigns (Wave E): the planning sweep. It also starts this process's chunk worker (jobs/campaignDispatch.js).
const campaignPlanBatches = require('./campaignDispatch');
// Wave E: mail campaign budgets and resident rewards (each in jobs/campaignMoney.js)
const rollupCampaignMetrics = require('./rollupCampaignMetrics');
const campaignLifecycle = require('./campaignLifecycle');
const settleCampaigns = require('./settleCampaigns');
const reconcileCampaignBudgets = require('./reconcileCampaignBudgets');
const settleVerifiedEarnRewards = require('./settleVerifiedEarnRewards');
const reviewCampaignEarnRisk = require('./reviewCampaignEarnRisk');

const householdClaimJobsDryRun = householdClaimConfig.jobs.dryRun;

const QUEUE_OPTIONS = {
  policy: 'singleton',
  retryLimit: 3,
  retryDelay: 30,
  retryBackoff: true,
  expireInSeconds: 60 * 60,
  retentionSeconds: 7 * 24 * 60 * 60,
  // Finished history is independent of pending/retry retention above.
  deleteAfterSeconds: 24 * 60 * 60,
};

const JOBS = [
  { name: 'reconcile-gig-authorization-expiry', cron: '*/15 * * * *', fn: reconcileGigAuthorizationExpiry },
  { name: 'deliver-gig-authorization-expiry', cron: '* * * * *', fn: deliverGigAuthorizationExpiry },
  { name: 'deliver-gig-stop', cron: '* * * * *', fn: deliverGigStop },
  { name: 'reconcile-gig-stop', cron: '*/5 * * * *', fn: reconcileGigStop },
  { name: 'reconcile-payment-refunds', cron: '*/5 * * * *', fn: reconcilePaymentRefunds },
  { name: 'reconcile-mail-pieces', cron: '*/5 * * * *', fn: reconcileMailPieces },
  { name: 'reconcile-gig-acceptance', cron: '*/2 * * * *', fn: reconcileGigAcceptance },
  { name: 'deliver-gig-acceptance', cron: '* * * * *', fn: deliverGigAcceptance },
  { name: 'deliver-wallet-settlement', cron: '* * * * *', fn: deliverWalletSettlement },
  { name: 'generate-home-task-recurrences', cron: '* * * * *', fn: generateHomeTaskRecurrences },
  { name: 'deliver-home-task-assignments', cron: '* * * * *', fn: deliverHomeTaskAssignments },
  { name: 'recompute-utility-scores',     cron: '10,25,40,55 * * * *', fn: recomputeUtilityScores },
  { name: 'organic-match',                cron: '*/2 * * * *',  fn: organicMatch },
  { name: 'refresh-discovery-cache',      cron: '*/2 * * * *',  fn: refreshDiscoveryCache },
  { name: 'expire-pending-payment-bids',  cron: '*/2 * * * *',  fn: expirePendingPaymentBids },
  { name: 'lapse-gig-offers',             cron: '*/10 * * * *', fn: lapseGigOffers },
  { name: 'compute-reputation',           cron: '7,37 * * * *', fn: computeReputation },
  { name: 'earn-risk-review',             cron: '*/15 * * * *', fn: earnRiskReview },
  { name: 'process-claim-windows',        cron: '7,17,27,37,47,57 * * * *', fn: processClaimWindows },
  { name: 'reconcile-household',          cron: '14,44 * * * *',fn: () => reconcileHomeHouseholdResolution({ dryRun: householdClaimJobsDryRun }) },
  { name: 'validate-home-coordinates',    cron: '12,42 * * * *',fn: validateHomeCoordinates },
  { name: 'mail-interrupt-notification',  cron: '*/5 * * * *',  fn: mailInterruptNotification },
  { name: 'community-moderation',         cron: '*/30 * * * *', fn: communityModeration },
  { name: 'campaign-plan-batches',        cron: '*/5 * * * *',  fn: campaignPlanBatches },
  // Wave E (mail campaigns' money, E-PR4/E-PR5). Each returns at once until the Wave E tables exist.
  { name: 'campaign-metrics-rollup',      cron: '* * * * *',    fn: rollupCampaignMetrics },
  { name: 'campaign-lifecycle',           cron: '*/5 * * * *',  fn: campaignLifecycle },
  { name: 'campaign-settlement',          cron: '3,18,33,48 * * * *', fn: settleCampaigns },
  { name: 'campaign-reconciliation',      cron: '21 * * * *',   fn: reconcileCampaignBudgets },
  { name: 'earn-reward-settlement',       cron: '9 * * * *',    fn: settleVerifiedEarnRewards },
  { name: 'earn-campaign-risk-review',    cron: '6,21,36,51 * * * *', fn: reviewCampaignEarnRisk },
];

async function registerPgBossJobs(boss) {
  // policy is immutable; refresh the remaining settings on existing queues too.
  const { policy, ...mutableQueueOptions } = QUEUE_OPTIONS;
  for (const job of JOBS) {
    await boss.createQueue(job.name, QUEUE_OPTIONS);
    await boss.updateQueue(job.name, mutableQueueOptions);

    // Schedule recurring job
    await boss.schedule(job.name, job.cron, null, {
      tz: 'UTC',
      singletonKey: job.name,
    });

    // These schedules run at most once a minute. Avoid polling every queue
    // twelve times a minute when idle; pickup can take up to 30 seconds.
    await boss.work(job.name, { pollingIntervalSeconds: 30 }, async ([pgJob]) => {
      const start = Date.now();
      // The job's Supabase calls (count, time, slowest); pg-boss's own queue queries aren't among them.
      const ledger = dbTiming.open();
      logger.info(`[pg-boss] Starting: ${job.name}`, { jobId: pgJob.id });
      try {
        await tracing.inRootSpan(`pgboss ${job.name}`, { 'pantopus.queue': job.name }, () => dbTiming.run(ledger, job.fn));
        const elapsed = Date.now() - start;
        metrics.countPgbossJob(job.name, 'completed', elapsed / 1000);
        logger.info(`[pg-boss] Completed: ${job.name}`, { elapsed_ms: elapsed, jobId: pgJob.id, ...dbTiming.fields(ledger) });
      } catch (err) {
        const elapsed = Date.now() - start;
        metrics.countPgbossJob(job.name, 'failed', elapsed / 1000);
        logger.error(`[pg-boss] Failed: ${job.name}`, {
          error: err.message,
          stack: err.stack,
          elapsed_ms: elapsed,
          jobId: pgJob.id,
          ...dbTiming.fields(ledger),
        });
        throw err; // pg-boss handles retry
      }
    });

    logger.info(`[pg-boss] Registered job: ${job.name} (${job.cron})`);
  }
}

module.exports = { registerPgBossJobs };
