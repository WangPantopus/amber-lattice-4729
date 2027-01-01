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

// A registry has bad nights; this many days past its due date with no good load, somebody has to look.
const { STOPPED_AFTER_DAYS } = config;

/**
 * Says that a source has stopped answering: on its third day past due, and once a week from then on. (A quarantined read says
 * so itself, services/publicRecords/loader.js.)
 */
async function tellStopped(source, entry, report, now) {
  const since = Date.parse(entry?.last_good_at || entry?.first_failed_at || '');
  const wait = entry?.last_good_at ? WAIT[config.SOURCES[source].cadence] ?? 0 : 0;
  const days = Math.floor((now.getTime() - since - wait) / DAY);
  if (!(days >= STOPPED_AFTER_DAYS) || (days - STOPPED_AFTER_DAYS) % 7) return;
  try {
    const { sendAlert, SEVERITY } = require('../services/alertingService');
    await sendAlert({
      severity: SEVERITY.WARNING,
      title: `Public records: ${source} has stopped`,
      message: `${report.reason || 'It could not be read'}. ${entry.last_good_at ? `The last good load is of ${entry.last_good_at.slice(0, 10)} and stays live.` : 'It has never loaded.'}`,
      metadata: { source, last_good_at: entry.last_good_at || 'never' },
      dedup_key: `public-records-stopped-${source}`,
    });
  } catch (error) {
    logger.warn('publicRecordsLoad: alert not sent', { source, error: error.message });
  }
}

async function publicRecordsLoad({ now = new Date() } = {}) {
  const sources = config.scheduledSources();
  if (!sources.length) return { skipped: 'PUBLIC_RECORDS_LOAD is off' };
  const { withJobLock, readStateOrThrow } = require('./jobLock');
  const { loadSource } = require('../services/publicRecords/loader');
  return withJobLock(JOB, 4 * 60 * 60, async () => {
    // Unread, every source would look due, and all of them would load tonight.
    const kept = (await readStateOrThrow(JOB)) || {};
    const outcome = {};
    for (const source of sources) {
      if (!due(source, kept.sources && kept.sources[source], now)) {
        outcome[source] = 'not due';
        continue;
      }
      const report = await loadSource(source, { now: new Date() });
      outcome[source] = report.status;
      if (report.status === 'failed') await tellStopped(source, kept.sources?.[source], report, now);
    }
    logger.info('publicRecordsLoad: done', outcome);
    return outcome;
  });
}

module.exports = publicRecordsLoad;
module.exports.due = due;
