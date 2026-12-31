'use strict';

/**
 * What the loader remembers between runs, kept in the job's own row of job_locks (`state`, jobs/jobLock.js), so no new
 * table is needed:
 *   sources.<source>  { last_good_at, last_good_rows, last_run_at, last_status, last_reason, quarantined }
 *   changes           the latest changes to linked businesses' records, newest last (capped), which the business file
 *                     alerts read from their own cursor
 *
 * A record's "checked on" date is its source's last good load (every live row was in that read), as a day in the
 * record's own state's time zone (services/publicRecords/index.js).
 */

const logger = require('../../utils/logger');

const JOB = 'publicRecordsLoad';
const MAX_CHANGES = 500;
const CHANGE_DAYS = 60;
const CACHE_MS = 10 * 60 * 1000;

const jobLock = () => require('../../jobs/jobLock');

let cached = null;
let cachedAt = 0;

async function read({ orThrow = false } = {}) {
  const kept = await jobLock()[orThrow ? 'readStateOrThrow' : 'readState'](JOB);
  return kept && typeof kept === 'object' ? kept : {};
}

/** Records one load's outcome (and its linked changes). A limited local load never counts as a good full read. */
async function recordRun(report, { limited = false } = {}) {
  try {
    // Written back whole: what couldn't be read mustn't be written over with nothing.
    const kept = await read({ orThrow: true });
    const sources = kept.sources && typeof kept.sources === 'object' ? kept.sources : {};
    const entry = { ...(sources[report.source] || {}) };
    entry.last_run_at = report.at;
    entry.last_status = report.status;
    entry.last_reason = report.reason || null;
    if (report.status === 'loaded' && !limited) {
      entry.last_good_at = report.at;
      delete entry.first_failed_at;
      entry.last_good_rows = report.staged;
      entry.quarantined = null;
    } else if (report.status === 'failed') {
      entry.first_failed_at = entry.first_failed_at || report.at;
    } else if (report.status === 'quarantined') {
      entry.quarantined = { at: report.at, reason: report.reason, staged: report.staged ?? null, live_before: report.live_before ?? null };
    }
    sources[report.source] = entry;
    const cutoff = Date.now() - CHANGE_DAYS * 24 * 60 * 60 * 1000;
    const changes = [...(Array.isArray(kept.changes) ? kept.changes : []), ...(report.changes || [])]
      .filter((change) => Date.parse(change.at) >= cutoff)
      .slice(-MAX_CHANGES);
    if (!await jobLock().writeState(JOB, { ...kept, sources, changes })) throw new Error('the state was not kept');
    cached = null;
  } catch (error) {
    logger.warn('publicRecords: run not recorded', { source: report.source, error: error.message });
  }
}

// Eligibility needs the source's current state, not the ten-minute display cache.
// A quarantined load may have missed a cancellation in the previous data.
async function lastConfirmedAt(source) {
  const entry = (await read({ orThrow: true })).sources?.[source];
  return entry && !entry.quarantined ? entry.last_good_at : null;
}

/** { <source>: ISO time } of each source's last good load (cached for ten minutes). */
async function lastGoodTimes() {
  if (cached && Date.now() - cachedAt < CACHE_MS) return cached;
  try {
    const kept = await read();
    const times = {};
    for (const [source, entry] of Object.entries(kept.sources || {})) {
      if (entry && entry.last_good_at) times[source] = String(entry.last_good_at);
    }
    cached = times;
    cachedAt = Date.now();
    return times;
  } catch {
    return {};
  }
}

/** Changes to linked records noted after `cursor` (an ISO time), oldest first. */
async function changesSince(cursor) {
  const kept = await read();
  const changes = Array.isArray(kept.changes) ? kept.changes : [];
  return cursor ? changes.filter((change) => change.at > cursor) : changes;
}

module.exports = { JOB, recordRun, lastConfirmedAt, lastGoodTimes, changesSince };
