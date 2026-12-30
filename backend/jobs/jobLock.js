'use strict';

/**
 * One run at a time across servers, for a cron job that must not run twice at once (the API and each worker run the
 * same schedule, and wrapJob only stops a job overlapping itself inside one process). Uses the lock the Lambda-triggered
 * jobs already use (routes/internal.js): `acquire_job_lock` / `release_job_lock` on the job_locks table, a lock that
 * expires by itself after `ttlSeconds` if its holder dies.
 *
 * Held by another server: this run is skipped. A lock that can't be read at all doesn't stop the job (it runs as it did
 * before there was a lock), so a broken lock never silences a job.
 *
 * The job's row also carries a small `state` (jsonb, migration 20261129091000): what a job needs to remember between
 * runs, such as how far a catch-up has got.
 */

const os = require('os');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');

const HOLDER = `${os.hostname()}-${process.pid}`;

// Voluntary per-person work can require the lease. An unreadable lease then skips the work.
async function withJobLock(name, ttlSeconds, fn, { required = false } = {}) {
  const holder = `${HOLDER}-${Date.now()}`;
  let locked = false;
  try {
    const { data, error } = await supabaseAdmin.rpc('acquire_job_lock', { p_job_name: name, p_locked_by: holder, p_ttl_seconds: ttlSeconds });
    if (error) throw new Error(error.message);
    if (!data) {
      logger.info(`[CRON] ${name} skipped: another server is running it`);
      return undefined;
    }
    locked = true;
  } catch (error) {
    if (required) return undefined;
    logger.warn(`[CRON] ${name}: lock unavailable, running without it`, { error: error.message });
  }
  let failure = null;
  try {
    return await fn();
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    if (locked) {
      try {
        const { error } = await supabaseAdmin.rpc('release_job_lock', {
          p_job_name: name, p_locked_by: holder, p_success: !failure, p_error: required && failure ? 'failed' : failure?.message ?? null,
        });
        if (error) throw new Error(error.message);
      } catch (error) {
        // The lock expires by itself after its time.
        logger.warn(`[CRON] ${name}: lock not released`, { error: error.message });
      }
    }
  }
}

/** What the job kept from its last run, or null (also when it can't be read, or the column isn't there yet). */
async function readState(name) {
  return readStateOrThrow(name).catch(() => null);
}

/** The same, for a job that writes the whole state back: one that couldn't be read is an error, not an empty one. */
async function readStateOrThrow(name) {
  const { data, error } = await supabaseAdmin.from('job_locks').select('state').eq('job_name', name).maybeSingle();
  if (error) throw new Error(`the job's state couldn't be read: ${error.message}`);
  return data?.state && typeof data.state === 'object' ? data.state : null;
}

/** Keeps `state` for the job's next run. Answers whether it was kept. */
async function writeState(name, state) {
  try {
    const { data, error } = await supabaseAdmin.from('job_locks').update({ state }).eq('job_name', name).select('job_name');
    if (error) return false;
    if ((data || []).length) return true;
    // No row yet (the job ran without its lock): one that holds nothing, already expired.
    const now = new Date().toISOString();
    const made = await supabaseAdmin.from('job_locks').insert({ job_name: name, locked_by: 'state', locked_at: now, expires_at: now, run_count: 0, state });
    return !made.error;
  } catch {
    return false;
  }
}

module.exports = { withJobLock, readState, readStateOrThrow, writeState };
