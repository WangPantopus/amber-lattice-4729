'use strict';

/**
 * publicRecordsLoad: each night, the public registries this server is set to load (PUBLIC_RECORDS_LOAD, empty by
 * default, so it does nothing until the founder sets it) into PublicBusinessRecord, through
 * services/publicRecords/loader.js. A source is read when its cadence says it is due:
 *   nightly   every run            weekly    6 days after its last good load
 *   monthly   27 days after        quarterly 85 days after
 * A quarantined or failed read is tried again the next night. One server at a time (job_locks).
 */

const logger = require('../utils/logger');
const config = require('../config/publicRecordSources');

const JOB = 'publicRecordsLoad';
const DAY = 24 * 60 * 60 * 1000;
const WAIT = { nightly: 0, weekly: 6 * DAY, monthly: 27 * DAY, quarterly: 85 * DAY };

function due(source, entry, now) {
  const wait = WAIT[config.SOURCES[source].cadence] ?? 0;
  if (!entry || !entry.last_good_at) return true;
  return now.getTime() - Date.parse(entry.last_good_at) >= wait - 2 * 60 * 60 * 1000;
}

async function publicRecordsLoad({ now = new Date() } = {}) {
  const sources = config.scheduledSources();
  if (!sources.length) return { skipped: 'PUBLIC_RECORDS_LOAD is off' };
  const { withJobLock, readState } = require('./jobLock');
  const { loadSource } = require('../services/publicRecords/loader');
  return withJobLock(JOB, 4 * 60 * 60, async () => {
    const kept = (await readState(JOB)) || {};
    const outcome = {};
    for (const source of sources) {
      if (!due(source, kept.sources && kept.sources[source], now)) {
        outcome[source] = 'not due';
        continue;
      }
      const report = await loadSource(source, { now: new Date() });
      outcome[source] = report.status;
    }
    logger.info('publicRecordsLoad: done', outcome);
    return outcome;
  });
}

module.exports = publicRecordsLoad;
module.exports.due = due;
