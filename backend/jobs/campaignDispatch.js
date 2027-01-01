'use strict';

/**
 * Mail campaign dispatch on pg-boss (Wave E, E-PR2). The work itself is services/mailCampaigns/dispatch.js.
 *
 *   campaign-plan-batches    a schedule (jobs/pgBossJobs.js, every 5 minutes): campaigns whose delivery morning is
 *                            within 12 hours start dispatching; a run whose chunk job was lost is picked up again.
 *                            This module's export is that job, like every other job module.
 *   campaign-deliver-chunk   a queue of its own: one job per 500 homes, each queueing the next. The queue is
 *                            'exclusive' on the job's key (deliver:<campaign>:<cursor>), so the same chunk is never
 *                            waiting or running twice. It isn't a schedule, so it isn't in pgBossJobs' list: the
 *                            first sweep (or the first campaign scheduled in this process) starts its worker, once.
 *
 * With `business_mail_campaigns` off the sweep returns at once and the chunk queue stays empty.
 */

const logger = require('../utils/logger');
const metrics = require('../utils/metrics');
const dispatch = require('../services/mailCampaigns/dispatch');
const { getBoss } = require('./pgBossManager');
const { QUEUE_CHUNK } = require('../services/mailCampaigns/constants');

const CHUNK_QUEUE_OPTIONS = {
  policy: 'exclusive',
  retryLimit: 5,
  retryDelay: 15,
  retryBackoff: true,
  // A chunk is a handful of statements, each cut off at 5 seconds by the queue's connection.
  expireInSeconds: 120,
  retentionSeconds: 2 * 24 * 60 * 60,
  deleteAfterSeconds: 24 * 60 * 60,
};

let chunkWorker = null;

/** Start this process's chunk worker, once. A failure is forgotten so the next call tries again. */
function ensureChunkWorker(boss = getBoss()) {
  if (!boss) return Promise.resolve(false);
  if (!chunkWorker) {
    chunkWorker = registerChunkWorker(boss).then(() => true).catch((err) => {
      chunkWorker = null;
      throw err;
    });
  }
  return chunkWorker;
}

async function registerChunkWorker(boss) {
  const { policy, ...mutable } = CHUNK_QUEUE_OPTIONS;
  await boss.createQueue(QUEUE_CHUNK, CHUNK_QUEUE_OPTIONS);
  await boss.updateQueue(QUEUE_CHUNK, mutable);
  await boss.work(QUEUE_CHUNK, { pollingIntervalSeconds: 10 }, async ([job]) => {
    const started = Date.now();
    try {
      const result = await dispatch.deliverChunk(job.data);
      metrics.countPgbossJob(QUEUE_CHUNK, 'completed', (Date.now() - started) / 1000);
      return result;
    } catch (err) {
      metrics.countPgbossJob(QUEUE_CHUNK, 'failed', (Date.now() - started) / 1000);
      logger.error(`[pg-boss] Failed: ${QUEUE_CHUNK}`, { error: err.message, jobId: job.id, campaignId: job.data?.campaignId });
      throw err; // pg-boss retries; the insert writes nothing twice
    }
  });
  logger.info(`[pg-boss] Registered queue: ${QUEUE_CHUNK}`);
}

/** The sweep. With the switch off it does nothing, and no chunk queue is made. */
async function planBatches() {
  if (!await dispatch.switchedOn()) return { planned: 0, resumed: 0, off: true };
  await ensureChunkWorker();
  return dispatch.planBatches();
}

module.exports = planBatches;
module.exports.planBatches = planBatches;
module.exports.ensureChunkWorker = ensureChunkWorker;
