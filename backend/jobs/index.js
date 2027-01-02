// ============================================================
// JOB RUNNER
// Initializes all scheduled background jobs using node-cron.
// Called from app.js after server.listen().
//
// Schedule overview:
//   - authorizeUpcomingGigs      → hourly at :05
//   - processPendingTransfers    → hourly at :15
//   - retryCaptureFailures        → every 15 minutes at :05/:20/:35/:50
//   - expireUncapturedAuths      → daily at 3:00 AM
//   - autoArchivePosts           → hourly at :23
//   - askStillOpenReminders      → hourly at :41
//   - mailInterruptNotification  → every 5 minutes
//   - mailPartyExpiry            → every minute (Phase 2)
//   - earnRiskReview             → every 15 minutes (Phase 2)
//   - vaultWeeklyDigest          → Mondays at 9:00 AM (Phase 2)
//   - propertyRecordsDaily       → daily at 00:20 UTC (county lookups, vendor calls)
//   - recomputeUtilityScores     → every 15 minutes (Social Layer)
//   - monthlyReceiptJob          → 1st of month at 9:00 AM PT (17:00 UTC)
//   - ownerLetters               → every day at 10:20 and 11:20 UTC
//   - propertyTaxWatch           → Fridays at 02:20 UTC (the Home Money Check's yearly watch)
//   - authRegistryPrune          → hourly at :50 (persistent login)
//   - nearbyNudges               → hourly at :27 (AI assistant phase 2)
//   - assistantPickupRules       → hourly at :12 (AI assistant phase 3 standing rules)
//   - processQuorumActions       → hourly at :33 (owner votes nobody opened)
//   - homeVerifyV2OwnerChecks    → hourly at :27 (VERIFY2, home_verify_v2 only: owner checks whose 7 days are over)
//   - homeVerifyV2SaleQuestions  → daily at 18:10 UTC (VERIFY2, home_verify_v2 only: "do you still live here?" after a sale)
//   - fastCheckLocationLapse     → hourly at :17 (FASTVERIFY: a location check that missed its second match, told once)
//   - closedReportsCleanup       → daily at 4:50 AM UTC (the words kept in reports, 90 days after those were closed)
//   - homeRolesNotice            → daily at 18:20 UTC (owners are told once what the roles in their home may open since December 2026)
//   - payoutSetupReminders       → daily at 17:40 UTC (paid tasks: add your bank account, three days after the last word, then weekly four times, then monthly)
//   - momentsCleanup             → every 10 minutes (Moments: checks left behind, files 7 days after the end)
//   - pulseStrands               → every 10 minutes (Pulse, reinvented: strands, "went because of you")
//   - pulseMorningMail           → every hour (Pulse, reinvented: tomorrow's mail, at 7 in the morning)
//   - pulseSeals                 → every 30 minutes (Pulse, reinvented: relics that open with rain)
//   - pulseConvergence           → every 5 minutes (Pulse, reinvented: Convergences and the sky strip)
//   - pulseSearchIndex           → every 2 minutes (Pulse, reinvented: the search index)
//   - pulseBeams                 → every 10 minutes (Pulse, reinvented: a heading goes when its Moment ends)
//   - momentsShareLater          → every minute (Moments shared later: the push to connections at their time)
//   - cardMediaCleanup           → daily at 04:50 UTC (a card's own photo or voice nobody can read any more)
//   - catalogImportCleanup       → daily at 05:10 UTC (Wave D: a catalog import's items, seven days after it was made)
//   - aroundYouFeeds             → hourly at :36 (Around you: wildfires, federal notices, road projects, calendars)
//   - publicRecordsLoad          → daily at 10:40 UTC (fast business onboarding: state and federal registries; off until PUBLIC_RECORDS_LOAD)
//   - verifyFlaggedListings      → daily at 09:20 UTC, staging 13:20 (business map: what a listing's own website gives as its address)
//   - businessFileAlerts         → daily at 15:30 UTC (business file: a linked licence, bond or insurance ending or changing; business_file switch)
//   - sweepOverdueInvoices       → daily at 17:05 UTC (business invoices past their due day: marked, one reminder each; walk-in names of days that are over)
//   - needNowRound               → every minute (Need now: nobody took it in time, or its money couldn't be held in time)
//   - businessOrderSweeper       → every minute (storefront orders: unpaid checkouts, the 2-minute reminder, the accept deadline)
//   - crewDayExtras              → every minute (reminders and expiry for proposed extra work)
//   - crewDaySeasons             → hourly (opted-in reminders for next season)
//   - posSyncSweep               → hourly at :40 (Square and Shopify registers not read whole for 20 hours)
//   - dispatchGoodsSweeper       → every 5 minutes (item dispatches: offers, approvals, handoffs and watches that ran out)
//   - dispatchSweep              → every 5 minutes (Real-World Dispatch: held invite pushes, requests nobody took, the day-after capture)
// ============================================================

const cron = require('node-cron');
const logger = require('../utils/logger');
const dbTiming = require('../utils/dbTiming');
const metrics = require('../utils/metrics');
const tracing = require('../utils/tracing');
const householdClaimConfig = require('../config/householdClaims');
const authorizeUpcomingGigs = require('./authorizeUpcomingGigs');
const processPendingTransfers = require('./processPendingTransfers');
const expireUncapturedAuthorizations = require('./expireUncapturedAuthorizations');
const autoArchivePosts = require('./autoArchivePosts');
const askStillOpenReminders = require('./askStillOpenReminders');
const mailInterruptNotification = require('./mailInterruptNotification');
// Phase 2 jobs
const mailPartyExpiry = require('./mailPartyExpiry');
const earnRiskReview = require('./earnRiskReview');
const vaultWeeklyDigest = require('./vaultWeeklyDigest');
const propertyRecordsDaily = require('./propertyRecordsDaily');
// Phase 3 jobs
const vacationHoldExpiry = require('./vacationHoldExpiry');
const ballotGuideLetters = require('./ballotGuideLetters');
const stampAwarder = require('./stampAwarder');
const communityModeration = require('./communityModeration');
// Discovery jobs
const computeAvgResponseTime = require('./computeAvgResponseTime');
const organicMatch = require('./organicMatch');
const trustAnomalyDetection = require('./trustAnomalyDetection');
// Social layer jobs
const recomputeUtilityScores = require('./recomputeUtilityScores');
// Marketplace jobs
const expireListings = require('./expireListings');
const expireOffers = require('./expireOffers');
const computeReputation = require('./computeReputation');
// Discovery cache jobs
const refreshDiscoveryCache = require('./refreshDiscoveryCache');
// Gig expiry jobs
const expireGigs = require('./expireGigs');
const needNowRound = require('./needNowRound');
// Payment retry jobs
const retryCaptureFailures = require('./retryCaptureFailures');
// Home ownership jobs
const processClaimWindows = require('./processClaimWindows');
const validateHomeCoordinates = require('./validateHomeCoordinates');
const notifyClaimWindowExpiry = require('./notifyClaimWindowExpiry');
const expireInitiatedHomeClaims = require('./expireInitiatedHomeClaims');
const claimDocumentReminders = require('./claimDocumentReminders');
const processQuorumActions = require('./processQuorumActions');
const evidenceRetentionSweep = require('./evidenceRetentionSweep');
const homeDocumentRecovery = require('./homeDocumentRecovery');
const homeClaimEvidenceRecovery = require('./homeClaimEvidenceRecovery');
const homeTaskMediaRecovery = require('./homeTaskMediaRecovery');
const deliverHomeTaskAssignments = require('./deliverHomeTaskAssignments');
const generateHomeTaskRecurrences = require('./generateHomeTaskRecurrences');
const expireAddressVerifications = require('./expireAddressVerifications');
const purgeAddressVerificationEvents = require('./purgeAddressVerificationEvents');
const replaceExpiredCoordinates = require('./replaceExpiredCoordinates');
const recheckPendingPostalAddresses = require('./recheckPendingPostalAddresses');
const clearExpiredUspsData = require('./clearExpiredUspsData');
const reconcileHomeHouseholdResolution = require('./reconcileHomeHouseholdResolution');
// Chat jobs
const chatRedactionJob = require('./chatRedactionJob');
const aiChatPhotoSweep = require('./aiChatPhotoSweep');
const assistantAgentPurge = require('./assistantAgentPurge');
// Assistant suggestions about homes: waiting tasks, papers ending, radon follow-through
const { runHomeNudges } = require('../services/ai/nudges/home');
// Business cleanup
const cleanupGhostBusinesses = require('./cleanupGhostBusinesses');
// Pop-up business expiry
const expirePopupBusinesses = require('./expirePopupBusinesses');
// Draft business reminders
const draftBusinessReminder = require('./draftBusinessReminder');
// Mail escrow expiry
const mailEscrowExpiry = require('./mailEscrowExpiry');
const cardEmailSend = require('./cardEmailSend');
const cardNotice = require('../services/cardNotice');
const mailDeletedPurge = require('./mailDeletedPurge');
const closedReportsCleanup = require('./closedReportsCleanup');
const homeRolesNotice = require('./homeRolesNotice');
const payoutSetupReminders = require('./payoutSetupReminders');
// Home intelligence jobs
const nfipTractWarm = require('./nfipTractWarm');
const rateWatchEvaluate = require('./rateWatchEvaluate');
const propertyTaxWatch = require('./propertyTaxWatch');
// Monthly receipt
const monthlyReceiptJob = require('./monthlyReceiptJob');
const ownerLetters = require('./ownerLetters');
// Neighborhood density
const neighborhoodPreviewRefresh = require('./neighborhoodPreviewRefresh');
// Assignment coordination jobs
const autoRemindWorker = require('./autoRemindWorker');
const remindToConfirm = require('./remindToConfirm');
const remindAboutHolds = require('./remindAboutHolds');
const confirmByTime = require('./confirmByTime');
const { sweep: gigEndings } = require('../services/gigEnding');
const { sweep: gigNewTimes } = require('../services/gigNewTime');
const { sweep: gigRequests } = require('../services/gig/bookAgain');
const { sweep: gigCases } = require('../services/gigCases');
const settleHoldRenewals = require('./settleHoldRenewals');
// Payment bid expiry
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
// Persistent login registry housekeeping
const authRegistryPrune = require('./authRegistryPrune');
// Support Train reminders
const { runSupportTrainReminders } = require('./supportTrainReminders');
// Nearby Plans: held pushes, reminders, lifecycle and the host's summary
const { runPlansTick } = require('./planJobs');
// Moments: picture checks left behind, and files deleted 7 days after the end
const momentsCleanup = require('./momentsCleanup');
const pulseStrands = require('./pulseStrands');
const pulseMorningMail = require('./pulseMorningMail');
const pulseSeals = require('./pulseSeals');
const pulseConvergence = require('./pulseConvergence');
const pulseSearchIndex = require('./pulseSearchIndex');
const pulseBeams = require('./pulseBeams');
const fastCheckLocationLapse = require('./fastCheckLocationLapse');
const homeVerifyV2 = require('./homeVerifyV2');
const momentsShareLater = require('./momentsShareLater');
const cardMediaCleanup = require('./cardMediaCleanup');
// The catalog importer's week-old reviews
const catalogImportCleanup = require('./catalogImportCleanup');
const aroundYouFeeds = require('./aroundYouFeeds');
// Fast business onboarding: public registries into PublicBusinessRecord
const publicRecordsLoad = require('./publicRecordsLoad');
// The business map: flagged listings against their own websites
const verifyFlaggedListings = require('./verifyFlaggedListings');
// Fast business onboarding: the business file's expiry and status alerts (F2)
const businessFileAlerts = require('./businessFileAlerts');
const sweepOverdueInvoices = require('./sweepOverdueInvoices');
const businessOrderSweeper = require('./businessOrderSweeper');
const posSyncSweep = require('./posSyncSweep');
const dispatchGoodsSweeper = require('./dispatchGoodsSweeper');
// Real-World Dispatch (Stage 2): what the clock does for a dispatch
const { runDispatchSweep } = require('./dispatchSweep');
const crewDayJobs = require('./crewDayJobs');
// Assistant nudges and briefs: pushes held for quiet hours
const { releaseHeldNudges } = require('../services/ai/nudges/engine');
const { runBookingReminders } = require('./bookingReminders');
// Payment health alerting
const { checkAndAlertStuckPayments } = require('../routes/paymentOps');

const LAMBDA_BACKED_CRON_JOBS = new Set([
  'authorizeUpcomingGigs',
  'processPendingTransfers',
  'retryCaptureFailures',
  'expireUncapturedAuthorizations',
  'autoArchivePosts',
  'askStillOpenReminders',
  'computeAvgResponseTime',
  'trustAnomalyDetection',
  'chatRedactionJob',
  'cleanupGhostBusinesses',
  'checkAndAlertStuckPayments',
]);

const PGBOSS_BACKED_CRON_JOBS = new Set([
  'recomputeUtilityScores',
  'organicMatch',
  'refreshDiscoveryCache',
  'expirePendingPaymentBids',
  'lapseGigOffers',
  'deliverGigAcceptance',
  'deliverWalletSettlement',
  'reconcileGigAuthorizationExpiry',
  'deliverGigAuthorizationExpiry',
  'deliverGigStop',
  'reconcileGigStop',
  'reconcileGigAcceptance',
  'reconcilePaymentRefunds',
  'reconcileMailPieces',
  'computeReputation',
  'earnRiskReview',
  'processClaimWindows',
  'reconcileHomeHouseholdResolution',
  'validateHomeCoordinates',
  'mailInterruptNotification',
  'communityModeration',
  'deliverHomeTaskAssignments',
  'generateHomeTaskRecurrences',
]);

function envFlagEnabled(name, defaultValue = true) {
  const value = process.env[name];
  if (value === undefined || value === null || value === '') return defaultValue;
  return !['false', '0', 'no', 'off'].includes(String(value).trim().toLowerCase());
}

// Job name → when its run in this process started.
const runningJobs = new Map();
const activeCronTasks = [];
// A run older than this no longer holds its job back: a run that never settles (a call
// that hangs with no timeout) would otherwise keep the job from running until a restart.
const MAX_OVERLAP_HOLD_MS = 60 * 60 * 1000;

/**
 * Wraps a job function with overlap protection, error handling, and timing.
 * Prevents one job crash from killing the whole process and prevents a slow
 * cron tick from overlapping itself inside the same process. The API and each
 * worker hold their own list, so this does not stop two processes running the
 * same job at once.
 */
function wrapJob(name, fn) {
  const wrapped = async () => {
    const start = Date.now();
    const runningSince = runningJobs.get(name);
    if (runningSince !== undefined) {
      if (start - runningSince < MAX_OVERLAP_HOLD_MS) {
        logger.warn(`[CRON] Skipping overlapping run: ${name}`);
        metrics.countCronRun(name, 'skipped');
        return;
      }
      logger.error(`[CRON] Previous run still not finished, starting anyway: ${name}`, {
        running_ms: start - runningSince,
      });
    }
    runningJobs.set(name, start);
    // The job's database calls (count, time, slowest), so its load on the database shows in the log.
    const ledger = dbTiming.open();
    logger.info(`[CRON] Starting: ${name}`);
    try {
      await tracing.inRootSpan(`cron ${name}`, { 'pantopus.job': name }, () => dbTiming.run(ledger, fn));
      const elapsed = Date.now() - start;
      metrics.countCronRun(name, 'completed');
      logger.info(`[CRON] Completed: ${name}`, { elapsed_ms: elapsed, ...dbTiming.fields(ledger) });
    } catch (err) {
      const elapsed = Date.now() - start;
      metrics.countCronRun(name, 'failed');
      logger.error(`[CRON] Failed: ${name}`, {
        error: err.message,
        stack: err.stack,
        elapsed_ms: elapsed,
        ...dbTiming.fields(ledger),
      });
    } finally {
      if (runningJobs.get(name) === start) runningJobs.delete(name);
    }
  };
  wrapped.jobName = name;
  return wrapped;
}

/**
 * Stop all scheduled node-cron tasks (used on graceful shutdown).
 */
function stopJobs() {
  while (activeCronTasks.length > 0) {
    const task = activeCronTasks.pop();
    try {
      task?.stop?.();
    } catch (err) {
      logger.warn('[CRON] Error stopping cron task', { error: err.message });
    }
  }
}

/**
 * Start all scheduled jobs.
 * Call this once after the server is listening.
 */
function startJobs(options = {}) {
  // Skip in test environment
  if (process.env.NODE_ENV === 'test') {
    logger.info('[CRON] Skipping job startup in test environment');
    return;
  }

  logger.info('[CRON] Initializing background jobs...');

  const householdClaimJobsDryRun = householdClaimConfig.jobs.dryRun;
  const skipPgBossBackedJobs = Boolean(options.skipPgBossBackedJobs);
  const lambdaBackedCronsEnabled = options.lambdaBackedCronsEnabled ?? envFlagEnabled('LAMBDA_BACKED_CRON_ENABLED', true);
  const scheduledJobs = [];
  const skippedJobs = [];

  const scheduleCron = (expression, task, cronOptions) => {
    const jobName = task.jobName || 'unknown';
    if (skipPgBossBackedJobs && PGBOSS_BACKED_CRON_JOBS.has(jobName)) {
      skippedJobs.push({ name: jobName, reason: 'pg-boss' });
      return null;
    }
    if (!lambdaBackedCronsEnabled && LAMBDA_BACKED_CRON_JOBS.has(jobName)) {
      skippedJobs.push({ name: jobName, reason: 'lambda' });
      return null;
    }
    scheduledJobs.push(jobName);
    const scheduled = cron.schedule(expression, task, cronOptions);
    if (scheduled) activeCronTasks.push(scheduled);
    return scheduled;
  };

  // ─── Authorize Upcoming Gigs ───
  // Runs at minute 5 of every hour (e.g. 1:05, 2:05, ...)
  // For gigs starting within 24h with saved cards, creates off-session
  // PaymentIntents. Also auto-cancels gigs with failed auth within 2h of start.
  scheduleCron('5 * * * *', wrapJob('authorizeUpcomingGigs', authorizeUpcomingGigs), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Process Pending Transfers (Escrow Release) ───
  // Runs at minute 15 of every hour (e.g. 1:15, 2:15, ...)
  // For captured payments past the 48h cooling-off period,
  // transfers funds to provider's Stripe Connect account.
  scheduleCron('15 * * * *', wrapJob('processPendingTransfers', processPendingTransfers), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Crew Day ───
  // Card holds 24 to 48 hours before a visit, and charges once the work is reviewed. Each home is claimed first, so runs
  // that overlap never ask a card twice.
  scheduleCron('2,12,22,32,42,52 * * * *', wrapJob('crewDayHolds', crewDayJobs.crewDayHolds), { scheduled: true, timezone: 'UTC' });
  scheduleCron('7,17,27,37,47,57 * * * *', wrapJob('crewDayCharges', crewDayJobs.crewDayCharges), { scheduled: true, timezone: 'UTC' });
  // The evening-before reminder, and everything with a time to answer by (group minimums, quotes, new dates, cards).
  scheduleCron('4,19,34,49 * * * *', wrapJob('crewDayReminders', crewDayJobs.crewDayReminders), { scheduled: true, timezone: 'UTC' });
  scheduleCron('8,23,38,53 * * * *', wrapJob('crewDayDeadlines', crewDayJobs.crewDayDeadlines), { scheduled: true, timezone: 'UTC' });
  // A proposal can expire before the next visit reminder, including after a restart.
  scheduleCron('* * * * *', wrapJob('crewDayExtras', crewDayJobs.crewDayExtras), { scheduled: true, timezone: 'UTC' });
  // The season handler checks its own switch and the local time at each home.
  scheduleCron('31 * * * *', wrapJob('crewDaySeasons', crewDayJobs.crewDaySeasons), { scheduled: true, timezone: 'UTC' });

  scheduleCron('*/5 * * * *', wrapJob('reconcilePaymentRefunds', reconcilePaymentRefunds), { scheduled: true, timezone: 'UTC' });
  scheduleCron('*/5 * * * *', wrapJob('reconcileMailPieces', reconcileMailPieces), { scheduled: true, timezone: 'UTC' });

  // ─── Retry Capture Failures ───
  // Runs every 15 minutes at :20/:35/:50/:05.
  // Retries payment capture for gigs where owner confirmed completion
  // but capture failed. Stops after 3 attempts and notifies payer.
  scheduleCron('5,20,35,50 * * * *', wrapJob('retryCaptureFailures', retryCaptureFailures), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Expire Uncaptured Authorizations ───
  // Runs daily at 3:00 AM UTC.
  // Preserves the independent abandoned/expiring booking payment policy.
  // Gig reconciliation and durable notices run independently below.
  scheduleCron('0 3 * * *', wrapJob('expireUncapturedAuthorizations', expireUncapturedAuthorizations), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Auto-Archive Expired Posts ───
  // Runs hourly at minute 23, so a Heads-up ends close to the time it names.
  // Ends local posts at their own end time or by category TTL rules
  // (stories=24h, events=24h after end, deals=3d, etc.) and records how each ended.
  scheduleCron('23 * * * *', wrapJob('autoArchivePosts', autoArchivePosts), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Ask reminders ───
  // Runs hourly at minute 41: the day-6 "Did a reply help?" / "Still need an answer?" reminder,
  // once per Ask, held during the asker's quiet hours.
  scheduleCron('41 * * * *', wrapJob('askStillOpenReminders', askStillOpenReminders), {
    scheduled: true,
    timezone: 'UTC',
  });

  // The Mail Day reminder (jobs/mailDayNotification.js, for sorting scanned paper mail) no longer runs: the Mail tab
  // has one morning notice, "Your mail is here" (POST /api/internal/briefing/mail-morning, SRV-1).

  // ─── Mail Interrupt Notification ───
  // Runs every 5 minutes.
  // Detects time-critical events (package out-for-delivery, urgent/overdue
  // items, certified mail) and logs interrupt events for real-time push.
  scheduleCron('*/5 * * * *', wrapJob('mailInterruptNotification', mailInterruptNotification), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Mail Party Expiry (Phase 2) ───
  // Runs every minute.
  // Expires pending party invitations older than 90 seconds and
  // notifies the host that nobody joined.
  scheduleCron('* * * * *', wrapJob('mailPartyExpiry', mailPartyExpiry), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Earn Risk Review (Phase 2) ───
  // Runs every 15 minutes.
  // Reviews risk sessions, calculates rolling scores, transitions
  // users through risk tiers, auto-lifts expired suspensions.
  scheduleCron('*/15 * * * *', wrapJob('earnRiskReview', earnRiskReview), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Vault Weekly Digest (Phase 2) ───
  // Runs every Monday at 9:00 AM UTC.
  // Summarizes vault activity: auto-filed items, unfiled items needing
  // attention, and storage stats per drawer.
  scheduleCron('0 9 * * 1', wrapJob('vaultWeeklyDigest', vaultWeeklyDigest), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── County records: yesterday's lookups and vendor calls ───
  // Runs just after each UTC day ends; the next hour's writes have landed by then.
  scheduleCron('20 0 * * *', wrapJob('propertyRecordsDaily', propertyRecordsDaily), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Vacation Hold Expiry (Phase 3) ───
  // Runs hourly at :25.
  // Expires completed vacation holds and activates scheduled ones.
  scheduleCron('25 * * * *', wrapJob('vacationHoldExpiry', vacationHoldExpiry), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Ballot guide letters (Mail tab, SRV-9) ───
  // Runs hourly at :40. Four weeks before each election, one letter per proven Home; nothing while mailbox is off.
  scheduleCron('40 * * * *', wrapJob('ballotGuideLetters', () => ballotGuideLetters()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Stamp Awarder (Phase 3) ───
  // Runs every 6 hours at :35.
  // Checks user milestones and awards stamps.
  scheduleCron('35 */6 * * *', wrapJob('stampAwarder', stampAwarder), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Community Moderation (Phase 3) ───
  // Runs every 30 minutes.
  // Flags community items with multiple "concerned" reactions.
  scheduleCron('*/30 * * * *', wrapJob('communityModeration', communityModeration), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Compute Avg Response Time (Discovery) ───
  // Runs daily at 5:00 AM UTC.
  // For each business, computes the average time between a customer's
  // first message and the business's first reply. Stores on BusinessProfile.
  scheduleCron('0 5 * * *', wrapJob('computeAvgResponseTime', computeAvgResponseTime), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Organic Match (Discovery Phase 6) ───
  // Runs every 2 minutes.
  // Matches local businesses to community posts with service_category set.
  // Uses proximity, neighbor work history, and rating. Never paid.
  scheduleCron('*/2 * * * *', wrapJob('organicMatch', organicMatch), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Trust Anomaly Detection (Phase 8) ───
  // Runs every 6 hours at :45.
  // Flags providers with suspicious neighbor_count growth from
  // recently-created homes. Routes to manual review queue.
  scheduleCron('45 */6 * * *', wrapJob('trustAnomalyDetection', trustAnomalyDetection), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Recompute Utility Scores (Social Layer) ───
  // Runs every 15 minutes at :10.
  // Recomputes utility_score on recent posts so feed ranking
  // reflects up-to-date engagement signals.
  scheduleCron('10,25,40,55 * * * *', wrapJob('recomputeUtilityScores', recomputeUtilityScores), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Expire Listings (Marketplace) ───
  // Runs every 15 minutes at :03/:18/:33/:48.
  // Archives active listings whose expires_at has passed and
  // decrements inventory slot counts for address-attached ones.
  scheduleCron('3,18,33,48 * * * *', wrapJob('expireListings', expireListings), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Expire Listing Offers (Marketplace) ───
  // Runs every 15 minutes at :01/:16/:31/:46.
  // Expires pending listing offers whose 48-hour window has passed,
  // decrements active_offer_count, and notifies buyers.
  scheduleCron('1,16,31,46 * * * *', wrapJob('expireOffers', expireOffers), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Trades (Marketplace) ───
  // Runs every 15 minutes at :04/:19/:34/:49.
  // Ends trade offers that nobody answered for 7 days, and reminds whoever was asked whether they two swapped.
  scheduleCron('4,19,34,49 * * * *', wrapJob('trades', () => require('../services/marketplace/tradeService').lookAfterTrades()), { scheduled: true, timezone: 'UTC' });

  // ─── Marketplace sales that wait for Stripe ───
  // Every 2 minutes: a charge or a let-go hold whose answer was never clear, or that a restart left, is asked about again under the same key.
  scheduleCron('*/2 * * * *', wrapJob('sale-endings', () => require('../services/marketplace/listingOfferService').settleEndings()), { scheduled: true, timezone: 'UTC' });

  // ─── A card that Pantopus may hold by itself ───
  // Every 2 minutes, and nothing while nobody has allowed it: what was settled is sent, yeses that waited for the buyer's hours are placed, and whatever a restart
  // left half done is finished with Stripe's word for it. And apart from that, once an hour, a second look at all of them that shares no code with it.
  scheduleCron('*/2 * * * *', wrapJob('item-holds', () => require('./jobLock').withJobLock('item-holds', 10 * 60, async () => {
    // What finishes a hold never waits for what sends an offer.
    // And a helper whom Pantopus books by itself: what a stop left of that, and what the clock does after a booking (21-hiring-hold-contract.md).
    const bookings = async () => { await require('../services/deals/spend/taskHold').sweep(); await require('../services/deals/spend/taskWatchman').settleStops(); await require('../services/deals/spend/taskAfter').sweep(); };
    const all = await Promise.allSettled([require('../services/deals/spend/reserve').runAll(), require('../services/deals/spend/hold').sweep(), bookings()]);
    for (const one of all) if (one.status === 'rejected') throw one.reason;
  })), { scheduled: true, timezone: 'UTC' });
  scheduleCron('29 * * * *', wrapJob('item-hold-watchman', () => require('./jobLock').withJobLock('item-hold-watchman', 30 * 60, async () => {
    const both = await Promise.allSettled([require('../services/marketplace/holdWatchman').watch(), require('../services/deals/spend/taskWatchman').watch()]);
    for (const one of both) if (one.status === 'rejected') throw one.reason;
  })), { scheduled: true, timezone: 'UTC' });

  // ─── Marketplace handovers that wait for a person ───
  // Every 10 minutes: said again when half of the time is over and nobody has begun, and when all of it is.
  scheduleCron('7,17,27,37,47,57 * * * *', wrapJob('handover-problems', () => require('../services/marketplace/handoverProblems').remind()), { scheduled: true, timezone: 'UTC' });

  // ─── "Watch for this" ───
  // Every 10 minutes: a new item of a shop near somebody who watches for one like it.
  scheduleCron('9,19,29,39,49,59 * * * *', wrapJob('shop-watches', () => require('./jobLock').withJobLock('shop-watches', 10 * 60, () => require('../services/marketplace/shopWatches').tellOfNewItems())), { scheduled: true, timezone: 'UTC' });

  // ─── Compute Reputation Scores (Marketplace) ───
  // Runs every 30 minutes at :07/:37.
  // Recomputes reputation for users with recent reviews
  // or completed transactions.
  scheduleCron('7,37 * * * *', wrapJob('computeReputation', computeReputation), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Refresh Discovery Cache (Marketplace) ───
  // Runs every 2 minutes.
  // Refreshes geohash-based discovery cache for recently active areas.
  scheduleCron('*/2 * * * *', wrapJob('refreshDiscoveryCache', refreshDiscoveryCache), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Expire Past-Deadline Gigs ───
  // Runs every 15 minutes at :08/:23/:38/:53.
  // Cancels open gigs whose deadline has passed so they
  // no longer appear in browse or map results.
  scheduleCron('8,23,38,53 * * * *', wrapJob('expireGigs', expireGigs), {
    scheduled: true,
    timezone: 'UTC',
  });
  scheduleCron('* * * * *', wrapJob('needNowRound', needNowRound), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Process Claim Windows (Home Ownership) ───
  // Runs every 10 minutes at :07/:17/:27/:37/:47/:57.
  // Promotes provisional occupancies whose challenge window has expired
  // to fully verified status.
  scheduleCron('7,17,27,37,47,57 * * * *', wrapJob('processClaimWindows', processClaimWindows), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Validate Home Coordinates (BUG 6B) ───
  // Runs every 30 minutes at :12/:42.
  // Reverse-geocodes recently created homes via Mapbox
  // and flags coordinate-address mismatches.
  scheduleCron('12,42 * * * *', wrapJob('validateHomeCoordinates', validateHomeCoordinates), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Notify Claim Window Expiry (BUG 5B) ───
  // Runs every 2 hours at :20.
  // Sends 48-hour warning notifications to home occupants
  // before the ownership claim window closes.
  scheduleCron('20 */2 * * *', wrapJob('notifyClaimWindowExpiry', notifyClaimWindowExpiry), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Expire Initiated Home Claims (Household Claim Phase 3) ───
  // Runs hourly at :11.
  // Expires initiated ownership claims whose evidence deadline passed.
  scheduleCron('11 * * * *', wrapJob(
    'expireInitiatedHomeClaims',
    () => expireInitiatedHomeClaims({ dryRun: householdClaimJobsDryRun }),
  ), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Claim document reminders ───
  // Hourly at :27: a claim still without a document a day after it was filed reminds the claimant (once, and once
  // more after a week). Daily at 16:05 UTC (8:05 am Pacific in winter): one email to the review team when a
  // document has waited more than a day. Neither changes a claim.
  scheduleCron('27 * * * *', wrapJob('remindClaimantsAboutDocuments', () => claimDocumentReminders.remindClaimants()), {
    scheduled: true,
    timezone: 'UTC',
  });
  scheduleCron('5 16 * * *', wrapJob('remindReviewersAboutClaims', () => claimDocumentReminders.remindReviewers()), {
    scheduled: true,
    timezone: 'UTC',
  });
  // Hourly at :47: a claim the person filed themself that has had no document for 30 days closes, and they are told.
  scheduleCron('47 * * * *', wrapJob('closeClaimsWithoutDocuments', () => claimDocumentReminders.closeUndocumented()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Process Quorum Actions (owner votes) ───
  // Runs hourly at :33.
  // Settles owner votes nobody opened: expiry, the 7-day waiting period
  // for tier 1-2 changes, and approved changes not applied yet.
  scheduleCron('33 * * * *', wrapJob('processQuorumActions', processQuorumActions), {
    scheduled: true,
    timezone: 'UTC',
  });

  scheduleCron('*/5 * * * *', wrapJob('homeDocumentRecovery', async () => {
    const results = await Promise.allSettled([homeDocumentRecovery(), homeDocumentRecovery.completionFiles(), homeDocumentRecovery.chatFiles()]);
    if (results.some(result => result.status === 'rejected')) throw new Error('Private file recovery incomplete');
  }), {
    scheduled: true,
    timezone: 'UTC',
  });
  scheduleCron('*/5 * * * *', wrapJob('homeClaimEvidenceRecovery', homeClaimEvidenceRecovery), {
    scheduled: true,
    timezone: 'UTC',
  });
  scheduleCron('* * * * *', wrapJob('deliverHomeTaskAssignments', deliverHomeTaskAssignments), {
    scheduled: true,
    timezone: 'UTC',
  });
  scheduleCron('* * * * *', wrapJob('generateHomeTaskRecurrences', generateHomeTaskRecurrences), {
    scheduled: true,
    timezone: 'UTC',
  });
  scheduleCron('*/5 * * * *', wrapJob('homeTaskMediaRecovery', homeTaskMediaRecovery), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Evidence Retention Sweep (Wedge privacy promise) ───
  // Runs daily at 04:17 UTC.
  // Deletes any stored verification document whose claim is decided
  // but whose purge failed or never ran (services/evidencePurge is the
  // in-line path; this is the net under it).
  scheduleCron('17 4 * * *', wrapJob(
    'evidenceRetentionSweep',
    () => evidenceRetentionSweep({ dryRun: householdClaimJobsDryRun }),
  ), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Purge Address Verification Events ───
  // Runs daily at 03:41 UTC.
  // Retention for verification telemetry. The table previously grew without
  // bound and no job touched it.
  scheduleCron('41 3 * * *', wrapJob(
    'purgeAddressVerificationEvents',
    () => purgeAddressVerificationEvents(),
  ), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Replace Expired Coordinates ───
  // Runs daily at 04:03 UTC. Nothing to do unless ADDRESS_REGISTRY_COORDINATES is on.
  // Google allows its coordinates for 30 days; older ones become registry points.
  scheduleCron('3 4 * * *', wrapJob(
    'replaceExpiredCoordinates',
    () => replaceExpiredCoordinates(),
  ), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Recheck Pending Postal Addresses ───
  // Runs every 5 minutes. Nothing to do unless Google is the postal source.
  // Homes finished while Google was down, or USPS gave no answer, wait on this for mail proof.
  scheduleCron('*/5 * * * *', wrapJob(
    'recheckPendingPostalAddresses',
    () => recheckPendingPostalAddresses(),
  ), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Clear Expired USPS Data ───
  // Runs daily at 03:53 UTC. Google allows USPS data for 30 days.
  scheduleCron('53 3 * * *', wrapJob(
    'clearExpiredUspsData',
    () => clearExpiredUspsData(),
  ), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Expire Address Verifications ───
  // Runs hourly at :26.
  // Sweeps mail-verification attempts and postcard codes past their expiry.
  // Before this existed, no job touched any mail table: an attempt sat at
  // 'sent' forever, holding a slot in the per-address budget.
  scheduleCron('26 * * * *', wrapJob(
    'expireAddressVerifications',
    () => expireAddressVerifications(),
  ), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Reconcile Home Household Resolution (Household Claim Phase 3) ───
  // Runs every 30 minutes at :14/:44.
  // Recomputes household resolution for homes with ownership-claim activity.
  scheduleCron('14,44 * * * *', wrapJob(
    'reconcileHomeHouseholdResolution',
    () => reconcileHomeHouseholdResolution({ dryRun: householdClaimJobsDryRun }),
  ), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Chat Redaction ───
  // Runs hourly at :30.
  // Permanently redacts soft-deleted messages past their retention period.
  // Replaces message text and clears attachments in batches.
  scheduleCron('30 * * * *', wrapJob('chatRedactionJob', chatRedactionJob), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── AI Chat Photo Sweep ───
  // Runs every 15 minutes at :04/:19/:34/:49.
  // Deletes photos uploaded for the assistant that no request read within an hour.
  scheduleCron('4,19,34,49 * * * *', wrapJob('aiChatPhotoSweep', aiChatPhotoSweep), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Assistant record purge ───
  // Daily at 04:45 UTC. Deletes the assistant's tool and push steps after 90 days, and chat-turn
  // requests left with no steps (cards live as long as their conversation).
  scheduleCron('45 4 * * *', wrapJob('assistantAgentPurge', assistantAgentPurge), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Assistant: the yearly memory review ───
  // Daily at 17:00 UTC: one notice a calendar year to people with an item they haven't reviewed
  // in a year (services/ai/memory.js). Its push waits out quiet hours (released with the nudges).
  scheduleCron('0 17 * * *', wrapJob('assistantMemoryReview', () => require('../services/ai/memory').runMemoryReview()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Assistant: Home nudges ───
  // Every 15 minutes at :07/:22/:37/:52, for people who turned Suggestions on, once a day after
  // their brief time: Monday's waiting tasks, papers ending in 30 and 7 days, radon follow-through
  // (services/ai/nudges/home.js; the engine keeps to the day's cap and holds pushes in quiet hours).
  scheduleCron('7,22,37,52 * * * *', wrapJob('homeNudges', runHomeNudges), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Auth registry prune (persistent login) ───
  // Runs hourly at :50. Drops expired DPoP jtis and challenges.
  scheduleCron('50 * * * *', wrapJob('authRegistryPrune', authRegistryPrune), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Cleanup Ghost Businesses ───
  // Runs daily at 2:30 AM UTC.
  // Removes orphaned business accounts created by the old wizard flow
  // that were never completed (no locations, no catalog, low completeness).
  scheduleCron('30 2 * * *', wrapJob('cleanupGhostBusinesses', cleanupGhostBusinesses), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Expire Pop-Up Businesses ───
  // Runs hourly at :45.
  // Unpublishes pop_up_temporary businesses whose active_until has passed.
  scheduleCron('45 * * * *', wrapJob('expirePopupBusinesses', expirePopupBusinesses), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Draft Business Reminders ───
  // Runs daily at 17:00 UTC: 9 or 10 AM Pacific, noon or 1 PM Eastern, 7 AM Hawaii. Its push used to
  // go at 10:00 UTC, 2 or 3 AM on the West Coast.
  // Sends in-app and email reminders for draft businesses < 7 days old.
  // Max 3 reminders per business.
  scheduleCron('0 17 * * *', wrapJob('draftBusinessReminder', draftBusinessReminder), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Mail Escrow Expiry (Phase 7) ───
  // Reconcile store refunds and finish Google consumption after interrupted purchases.
  scheduleCron('*/10 * * * *', wrapJob('mailStampReconciliation', () => require('../services/mailStamps').reconcile()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // Runs daily at 6:00 AM UTC. Expires unclaimed mail and notifies its sender.
  scheduleCron('0 6 * * *', wrapJob('mailEscrowExpiry', mailEscrowExpiry), {
    scheduled: true,
    timezone: 'UTC',
  });

  // Every 5 minutes: sends the emails of Christmas cards by email that are due (the sender's 7 a.m., Christmas morning)
  // and tries again those that didn't go out.
  scheduleCron('*/5 * * * *', wrapJob('cardEmailSend', cardEmailSend), {
    scheduled: true,
    timezone: 'UTC',
  });

  // Every 5 minutes: the push of a Christmas card that went right away, once the person's quiet hours end, or one a
  // server left unsent; dropped when the card was opened meanwhile (services/cardNotice). Each send is claimed first.
  scheduleCron('*/5 * * * *', wrapJob('cardNoticeHeldPushes', cardNotice.releaseHeld), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Mail Deleted Purge ───
  // Runs daily at 4:40 AM UTC.
  // Removes letters deleted more than 30 days ago; until then a member
  // who could see the letter can restore it.
  scheduleCron('40 4 * * *', wrapJob('mailDeletedPurge', mailDeletedPurge), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Home Roles Notice ───
  // Runs daily at 18:20 UTC, for a week after the roles' new rights arrived.
  scheduleCron('20 18 * * *', wrapJob('homeRolesNotice', homeRolesNotice), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Payout Setup Reminders ───
  // Runs daily at 17:40 UTC. Each person hears of it once a week at most.
  scheduleCron('40 17 * * *', wrapJob('payoutSetupReminders', () => payoutSetupReminders()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Closed Reports Cleanup ───
  // Runs daily at 4:50 AM UTC.
  // Empties the words and the person kept in a report, 90 days after the admin closed it.
  scheduleCron('50 4 * * *', wrapJob('closedReportsCleanup', closedReportsCleanup), {
    scheduled: true,
    timezone: 'UTC',
  });

  // Bill comparisons use current SQL snapshots; the legacy cache writer is retired.

  // ─── NFIP Tract Warm (Home Intelligence) ───
  // Runs every 15 minutes at :08/:23/:38/:53.
  // Fetches OpenFEMA NFIP premium benchmarks for tracts the flood
  // composer marked pending (the API is too slow for the request path).
  // Up to 3 tracts per run; results cache 90 days.
  scheduleCron('8,23,38,53 * * * *', wrapJob('nfipTractWarm', nfipTractWarm), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Rate Watch Evaluate (Home Record Watch) ───
  // Runs Fridays at 02:00 UTC — the PMMS survey publishes Thursdays,
  // so one weekly evaluation sees each fresh reading. Alerts are
  // idempotent via claim-before-send on the watch row.
  scheduleCron('0 2 * * 5', wrapJob('rateWatchEvaluate', rateWatchEvaluate), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Property tax watch (the Home Money Check's yearly watch) ───
  // Runs Fridays at 02:20 UTC, after the rate watch. One notice for each
  // year of county values, kept to one by the notification's own key.
  scheduleCron('20 2 * * 5', wrapJob('propertyTaxWatch', propertyTaxWatch), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Monthly Receipt ───
  // Runs on the 1st of each month at 9:00 AM PT (17:00 UTC).
  // Computes personalized monthly summaries for active users,
  // stores receipts, sends notification + push + email.
  scheduleCron('0 17 1 * *', wrapJob('monthlyReceiptJob', monthlyReceiptJob), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Owner's letter ───
  // Every day at 10:20 and 11:20 UTC: past midnight from Hawaii to the East Coast, and before the morning's mail. The second run
  // is for a business the first one couldn't count.
  scheduleCron('20 10,11 * * *', wrapJob('ownerLetters', ownerLetters), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Neighborhood Preview Refresh (Density) ───
  // Runs every 15 minutes at :02/:17/:32/:47.
  // Counts verified users per geohash-6 cell, upserts NeighborhoodPreview,
  // and sends milestone notifications (10/25/50/100/200/500).
  scheduleCron('2,17,32,47 * * * *', wrapJob('neighborhoodPreviewRefresh', neighborhoodPreviewRefresh), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Payment Health Alerts ───
  // Runs every 15 minutes at :12/:27/:42/:57.
  // Checks for stuck payments and sends Slack/PagerDuty alerts.
  scheduleCron('12,27,42,57 * * * *', wrapJob('checkAndAlertStuckPayments', checkAndAlertStuckPayments), {
    scheduled: true,
    timezone: 'UTC',
  });

  scheduleCron('*/2 * * * *', wrapJob('reconcileGigAcceptance', reconcileGigAcceptance), {
    scheduled: true, timezone: 'UTC',
  });

  scheduleCron('* * * * *', wrapJob('deliverGigAcceptance', deliverGigAcceptance), {
    scheduled: true, timezone: 'UTC',
  });

  scheduleCron('* * * * *', wrapJob('deliverWalletSettlement', deliverWalletSettlement), {
    scheduled: true, timezone: 'UTC',
  });

  scheduleCron('*/15 * * * *', wrapJob('reconcileGigAuthorizationExpiry', reconcileGigAuthorizationExpiry), {
    scheduled: true, timezone: 'UTC',
  });

  scheduleCron('* * * * *', wrapJob('deliverGigAuthorizationExpiry', deliverGigAuthorizationExpiry), {
    scheduled: true, timezone: 'UTC',
  });

  scheduleCron('* * * * *', wrapJob('deliverGigStop', deliverGigStop), {
    scheduled: true, timezone: 'UTC',
  });
  scheduleCron('*/5 * * * *', wrapJob('reconcileGigStop', reconcileGigStop), {
    scheduled: true, timezone: 'UTC',
  });

  // ─── Expire Stale pending_payment Bids ───
  // Runs every 2 minutes.
  // Reverts bids stuck in pending_payment past their 10-minute expiry.
  scheduleCron('*/2 * * * *', wrapJob('expirePendingPaymentBids', expirePendingPaymentBids), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Lapse Task Offers ───
  // Runs every 10 minutes.
  // Offers nobody picked within 12 hours lapse and the helper is told; the poster is reminded 3 hours before.
  scheduleCron('*/10 * * * *', wrapJob('lapseGigOffers', lapseGigOffers), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Auto-Remind Assigned Workers ───
  // Runs every 5 minutes at :02/:07/:12/...
  // Sends automatic start-work reminders to workers approaching their
  // scheduled start time. Caps at 2 auto-reminders per assignment.
  scheduleCron('2,7,12,17,22,27,32,37,42,47,52,57 * * * *', wrapJob('autoRemindWorker', autoRemindWorker), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Remind to confirm ───
  // 9:20 AM and 2:20 PM Pacific. A task marked done and not confirmed: its poster is reminded after one day, and a last
  // time before it counts as confirmed.
  scheduleCron('20 9,14 * * *', wrapJob('remindToConfirm', () => remindToConfirm()), {
    scheduled: true,
    timezone: 'America/Los_Angeles',
  });

  // ─── Confirm by time ───
  // Every 15 minutes at :08/:23/:38/:53. Work marked done whose poster was reminded and never answered counts as
  // confirmed three days later, and is charged.
  scheduleCron('8,23,38,53 * * * *', wrapJob('confirmByTime', () => confirmByTime()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Private requests ───
  // Every 5 minutes. A helper who was asked again has a day to answer; whoever waited for the answer reads that none came.
  scheduleCron('*/5 * * * *', wrapJob('gigRequests', () => gigRequests()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Task endings ───
  // Every 15 minutes at :12/:27/:42/:57. A suggestion to end a task that nobody answered within a day goes to support, an
  // end that stopped halfway is finished, and support hears when a hold ends on a task that waits for them, or a case is late.
  scheduleCron('12,27,42,57 * * * *', wrapJob('gigEndings', () => Promise.all([gigEndings(), gigNewTimes(), gigCases()])), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Remind about holds ───
  // 9:25 AM and 2:25 PM Pacific. A task's card hold ends before the work has started, or is gone: its poster is asked
  // to renew it or to hold the amount again, and the helper hears when the money isn't held.
  scheduleCron('25 9,14 * * *', wrapJob('remindAboutHolds', () => remindAboutHolds()), {
    scheduled: true,
    timezone: 'America/Los_Angeles',
  });

  // ─── Settle hold renewals ───
  // Every 15 minutes. A renewed hold took over and the old one is still to be let go, or a renewal wasn't finished.
  scheduleCron('4,19,34,49 * * * *', wrapJob('settleHoldRenewals', () => settleHoldRenewals()), {
    scheduled: true,
  });

  // ─── Support Train Reminders ───
  // Runs every 30 minutes at :09/:39.
  // Sends 24h and day-of reminders to helpers, nudges organizers
  // about unfilled slots within the next 7 days.
  scheduleCron('9,39 * * * *', wrapJob('supportTrainReminders', runSupportTrainReminders), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Nearby Plans ───
  // Every 5 minutes: held pushes (quiet hours, ask bundles), expiring asks, ending
  // plans, closing chats 24h after the end, reminders and the 8 AM host summary,
  // then the assistant's nudges for hosts (weather, requests waiting, after the plan).
  // Every send is claimed first, so overlapping runners don't repeat a notice.
  scheduleCron('*/5 * * * *', wrapJob('plansTick', runPlansTick), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Card media cleanup ───
  // Daily at 4:50 AM UTC: a card's own photo or voice that no card took in seven days, or whose card is gone or was
  // withdrawn, is removed with its stored object (services/holidayCardMedia cleanup).
  scheduleCron('50 4 * * *', wrapJob('cardMediaCleanup', cardMediaCleanup), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Catalog import cleanup ───
  // Daily at 5:10 AM UTC: the items an import read go seven days after it was made (services/catalogImport).
  scheduleCron('10 5 * * *', wrapJob('catalogImportCleanup', catalogImportCleanup), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Around you feeds ───
  // Hourly at minute 36, off the busy minutes: public feeds for every active region (wildfires, federal disaster
  // notices, state road projects, calendar files) into the list Around you reads. Does nothing while Around you is off.
  scheduleCron('36 * * * *', wrapJob('aroundYouFeeds', aroundYouFeeds), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Public records (fast business onboarding) ───
  // Daily at 10:40 UTC (2:40 AM Pacific, after Washington L&I's last daily refresh): the state and federal registries
  // PUBLIC_RECORDS_LOAD names, each when its cadence says it is due, into PublicBusinessRecord. Does nothing while
  // PUBLIC_RECORDS_LOAD is empty, the default; one server at a time.
  scheduleCron('40 10 * * *', wrapJob('publicRecordsLoad', publicRecordsLoad), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Listing addresses against their websites (business map) ───
  // Daily at 09:20 UTC (1:20 AM Pacific): the next listings the monthly catalog flagged, at most 3 hours. A site that
  // gives another address corrects the listing, and an admin decides where nothing shows that it isn't somebody's home.
  // Nothing to do once a catalog's list is done, or with a catalog that has no flags; one server at a time. Staging
  // shares production's host and the pages it read, so it goes four hours later: no site is asked by both at once.
  scheduleCron(process.env.APP_ENV === 'staging' ? '20 13 * * *' : '20 9 * * *', wrapJob('verifyFlaggedListings', verifyFlaggedListings), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Business file alerts (fast business onboarding, F2) ───
  // Daily at 15:30 UTC (7:30 AM Pacific, after the night's load): a business's owners hear when a licence, bond or
  // insurance linked to it by a proof ends within 30 days or changes status; once per fact and date. Does nothing
  // while the business_file switch is off for everyone; one server at a time.
  scheduleCron('30 15 * * *', wrapJob('businessFileAlerts', businessFileAlerts), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Overdue invoices ───
  // Daily at 17:05 UTC (9:05 AM Pacific, early afternoon Eastern): a business's invoices and pay-links whose due day has
  // passed are marked overdue, and each customer gets one reminder. Never about one more than 14 days late.
  // Before that, the first names of shops' walk-in lines whose day is over are deleted.
  scheduleCron('5 17 * * *', wrapJob('sweepOverdueInvoices', sweepOverdueInvoices), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Storefront orders (Wave D) ───
  // Every minute: a card checkout nobody finished in 15 minutes ends; an order nobody answered in two minutes is
  // brought up again; an order nobody accepted by its deadline ends, its card hold let go and its stock returned.
  scheduleCron('* * * * *', wrapJob('businessOrderSweeper', businessOrderSweeper), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Registers (Wave D) ───
  // Hourly at :40: a Square or Shopify register nobody has read whole for 20 hours is read again, so a missed notice of a
  // sale or a price is put right within a day. Nothing to do while neither is set up.
  scheduleCron('40 * * * *', wrapJob('posSyncSweep', posSyncSweep), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Dispatch goods (Stage 2, Sub-Wave 2C) ───
  // Every 5 minutes: item offers and approvals that ran out, handoffs and returns nobody confirmed, things not
  // brought back, pickups nobody came for, and items and watches that lapsed.
  scheduleCron('*/5 * * * *', wrapJob('dispatchGoodsSweeper', dispatchGoodsSweeper), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Faster home verification ───
  // Hourly at :17: tell once each person whose location check missed its second match (FASTVERIFY).
  scheduleCron('17 * * * *', wrapJob('fastCheckLocationLapse', fastCheckLocationLapse), {
    scheduled: true,
    timezone: 'UTC',
  });
  // Hourly at :27 and daily at 18:10 UTC (VERIFY2; home_verify_v2 only).
  scheduleCron('27 * * * *', wrapJob('homeVerifyV2OwnerChecks', homeVerifyV2.ownerChecks), {
    scheduled: true,
    timezone: 'UTC',
  });
  scheduleCron('10 18 * * *', wrapJob('homeVerifyV2SaleQuestions', homeVerifyV2.saleQuestions), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Moments ───
  // Every 10 minutes: finish picture checks an upload left running, check again Moments whose check couldn't run, and
  // delete files 7 days after a Moment ends unless a review holds them. Moments end on time without it.
  scheduleCron('*/10 * * * *', wrapJob('momentsCleanup', momentsCleanup), {
    scheduled: true,
    timezone: 'UTC',
  });
  // Every 10 minutes (Pulse, reinvented; switch on only): strands, "went because of you" (CONTRACT 8c).
  scheduleCron('5-59/10 * * * *', wrapJob('pulseStrands', pulseStrands), {
    scheduled: true,
    timezone: 'UTC',
  });
  // Every 30 minutes (Pulse, reinvented; switch on only): relics that open with rain (CONTRACT 8g).
  scheduleCron('15,45 * * * *', wrapJob('pulseSeals', pulseSeals), {
    scheduled: true,
    timezone: 'UTC',
  });
  // Every 5 minutes (Pulse, reinvented; switch on only): Convergences, by their stated rules (CONTRACT 8h).
  scheduleCron('*/5 * * * *', wrapJob('pulseConvergence', pulseConvergence), {
    scheduled: true,
    timezone: 'UTC',
  });
  // Every hour (Pulse, reinvented; switch on only): tomorrow's mail, sent at 7 in the morning (CONTRACT 8j).
  scheduleCron('2 * * * *', wrapJob('pulseMorningMail', pulseMorningMail), {
    scheduled: true,
    timezone: 'UTC',
  });
  // Every 2 minutes (Pulse, reinvented; switch on only): the search index for Ask the map and Atlas search (CONTRACT 9a).
  scheduleCron('1-59/2 * * * *', wrapJob('pulseSearchIndex', pulseSearchIndex), {
    scheduled: true,
    timezone: 'UTC',
  });
  // Every 10 minutes (Pulse, reinvented; switch on only): a Moment's heading goes when the Moment ends (CONTRACT 9h).
  scheduleCron('7-59/10 * * * *', wrapJob('pulseBeams', pulseBeams), {
    scheduled: true,
    timezone: 'UTC',
  });
  // Every minute: a Moment shared later goes live by itself at its time; this sends its push to connections then.
  scheduleCron('* * * * *', wrapJob('momentsShareLater', momentsShareLater), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Assistant suggestions ───
  // Every 5 minutes: nudge and brief pushes held for quiet hours go out once they end,
  // or are dropped if the nudge expired or Suggestions was turned off meanwhile.
  // Each send is claimed first, like the Plans tick's.
  scheduleCron('*/5 * * * *', wrapJob('assistantHeldPushes', releaseHeldNudges), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Real-World Dispatch (Stage 2) ───
  // Every 5 minutes: invite pushes held through quiet hours, requests nobody answered in time (unfilled, the card
  // hold let go), and work reported done that was neither confirmed nor questioned (a Crew Day a day after its proof,
  // paid help three days after). A no-op while the switch is off for everyone (jobs/dispatchSweep.js).
  scheduleCron('*/5 * * * *', wrapJob('dispatchSweep', () => runDispatchSweep()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Assistant follow-ups ───
  // Every 5 minutes: check-backs the person asked for that are due, each claimed first so two
  // servers never run one, sent as requested nudges (services/ai/followUps.js).
  scheduleCron('*/5 * * * *', wrapJob('assistantFollowUps', () => require('../services/ai/followUps').runFollowUps()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Asking someone at home ───
  // Every 5 minutes: closes the requests nobody answered in time and notes how the others ended
  // (services/homeAsks.js). Whatever the switch your_week says: the other person was told when it ends.
  scheduleCron('*/5 * * * *', wrapJob('homeAsks', () => require('../services/homeAsks').runHomeAsks()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Home while you're away ───
  // Hourly, after the travel dates are brought up to date: forgets what was kept of trips that are long over
  // (services/away). Whatever the switch home_while_away says.
  scheduleCron('40 * * * *', wrapJob('homeWhileAway', () => require('../services/away').tidy()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // Cleanup depends on the stored deadline and holds, even when delivery
  // has since been switched off or the key is unavailable. The database
  // locks each due order and skips rows another worker is processing.
  scheduleCron('34 * * * *', wrapJob('orderAddressSweep', () => require('../services/businessCommerce/orderAddress').sweep()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Refunds asked for on an order ───
  // Every 5 minutes: ends the requests a shop didn't answer in time and reminds it a day before
  // (services/businessCommerce/orderHelp.js). Whatever the switch order_help says: both sides were told when it ends.
  scheduleCron('*/5 * * * *', wrapJob('orderHelp', () => require('../services/businessCommerce/orderHelp').runOrderHelp()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Things sent back to a shop ───
  // Every 5 minutes: what the time asks for, and the refund of something that came back and hasn't gone out yet
  // (services/businessCommerce/orderReturns.js).
  scheduleCron('2-59/5 * * * *', wrapJob('orderReturns', () => require('../services/businessCommerce/orderReturns').runReturns()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Tables asked for at a café ───
  // Every 5 minutes: ends requests and holds whose time has come, and reminds the person an hour before a hold ends
  // (services/tables). Whatever the switch table_requests says: both sides were told when it ends.
  scheduleCron('*/5 * * * *', wrapJob('tables', () => require('../services/tables').runTables()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Assistant: standing pickup reminders ───
  // Hourly at :12: household members someone asked Pantopus to remind, at the member's evening
  // briefing time the evening before each pickup day the household set (services/ai/rules.js).
  // Weekly plans run in the Plans tick. Rules are claimed first, so two servers never run one.
  scheduleCron('12 * * * *', wrapJob('assistantPickupRules', () => require('../services/ai/rules').runPickupReminders()), {
    scheduled: true,
    timezone: 'UTC',
  });

  // ─── Deals (docs/product/deal-agent) ───
  // Every 10 minutes: searches and comparisons people turned on (services/deals/job.js). It looks and tells its owner; it never
  // bids, hires or pays. Each is claimed first, so two servers never run one. Nothing is due while the switch is off.
  scheduleCron('4-59/10 * * * *', wrapJob('deals', () => require('../services/deals/job').runDeals()), { scheduled: true, timezone: 'UTC' });
  // Every 2 minutes: negotiations that ran out end, and people who said "Negotiate for me" are answered for (services/deals/talk/run.js),
  // always the same time after an offer came. The database lets one answer through for each step, however many servers try.
  scheduleCron('1-59/2 * * * *', wrapJob('deal-talks', () => require('../services/deals/talk/run').runTalks()), { scheduled: true, timezone: 'UTC' });

  // ─── Nearby nudges (AI assistant phase 2) ───
  // Hourly at :27: lost-and-found pairs judged by the model (a pair at most once in 7
  // days), and open questions that got answers. They go out through the nudge engine.
  // First, "How was your visit?" to people who paid a business or came to a booking a day ago
  // (services/businessReviews.js; never throws).
  scheduleCron('27 * * * *', wrapJob('nearbyNudges', async () => {
    await require('../services/businessReviews').sendNudges();
    return require('../services/ai/nudges/nearby').runNearbyNudges();
  }), {
    scheduled: true,
    timezone: 'UTC',
  });

  // Calendarly booking reminders — every 15 minutes at :03/:18/:33/:48 (T-24h + T-1h).
  scheduleCron('3,18,33,48 * * * *', wrapJob('bookingReminders', runBookingReminders), {
    scheduled: true,
    timezone: 'UTC',
  });

  // Legacy Expo push receipt drain — every 15 minutes (no-op when PUSH_EXPO_ENABLED=false or queue empty).
  scheduleCron('6,21,36,51 * * * *', wrapJob('pushCheckReceipts', () => require('../services/pushService').checkReceipts()), {
    scheduled: true,
    timezone: 'UTC',
  });

  logger.info('[CRON] Background jobs initialized', {
    scheduled_count: scheduledJobs.length,
    skipped_count: skippedJobs.length,
    scheduled_jobs: scheduledJobs,
    skipped_jobs: skippedJobs,
  });
}

module.exports = { startJobs, stopJobs };
