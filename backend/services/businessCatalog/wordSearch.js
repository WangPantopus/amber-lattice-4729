'use strict';

/**
 * The catalog's word searches, in a thread of their own (wordSearchWorker.js). SQLite answers synchronously here, and a
 * word many businesses share costs time for every row that has it, whatever the LIMIT: on the main thread one such
 * search held up every request this server had. There is one thread, one search at a time, and a short line for it, so
 * word searches can never use more than one core.
 */

const path = require('node:path');
const { Worker } = require('node:worker_threads');
const logger = require('../../utils/logger');

// Past this many live waiting jobs, a search isn't queued: it would only run out of time waiting.
const MOST_WAITING = 8;
// Extra grace past a running job's caller timeout before detaching and terminating the stuck read-only worker thread
// so one pathological FTS5 query cannot starve subsequent searches on this pod.
const WORKER_KILL_GRACE_MS = 1000;
const MAX_TERMINATING_WORKERS = 2;

let worker = null;
let running = null;
let killTimer = null;
let terminatingCount = 0;
const queue = [];

function clearKillTimer() {
  if (killTimer) {
    clearTimeout(killTimer);
    killTimer = null;
  }
}

function finish(job, ids) {
  if (job.done) return;
  job.done = true;
  clearTimeout(job.timer);
  const idx = queue.indexOf(job);
  if (idx !== -1) queue.splice(idx, 1);
  job.resolve(ids);
}

/** The thread stopped: its search is answered as not done, and the next one starts another thread. */
function lost(thread, error) {
  if (thread._terminating) return;
  if (worker !== thread) return;
  worker = null;
  clearKillTimer();
  logger.warn('business_catalog.word_search_stopped', { error: error?.message || null });
  const job = running;
  running = null;
  if (job) finish(job, null);
  next();
}

function start() {
  const thread = new Worker(path.join(__dirname, 'wordSearchWorker.js'));
  thread._terminating = false;
  thread.on('message', ({ ids, error }) => {
    if (thread._terminating || worker !== thread) return;
    clearKillTimer();
    if (error) logger.warn('business_catalog.word_search_failed', { error });
    const job = running;
    running = null;
    if (job) finish(job, ids || null);
    next();
  });
  thread.on('error', (error) => lost(thread, error));
  thread.on('exit', () => lost(thread));
  // It never keeps the process alive by itself. After the listeners: adding one for messages takes that back.
  thread.unref();
  return thread;
}

function next() {
  while (!running && queue.length) {
    if (!worker && terminatingCount >= MAX_TERMINATING_WORKERS) return;
    const job = queue.shift();
    if (job.done) continue; // ran out of time while it waited
    running = job;
    worker = worker || start();
    worker.postMessage(job.ask);
  }
}

/**
 * The rows of one search file that match an FTS5 query. Null when it isn't answered by `until`, when too many searches
 * are already waiting, or when the thread failed: the caller goes on with what it has.
 * @param {{ file: string, files: string[], match: string, limit: number, until: number }} ask  `files`: the live search
 *   files; the thread closes any other it still has open
 * @returns {Promise<number[]|null>}
 */
function rowIds({ file, files, match, limit, until }) {
  const left = until - Date.now();
  if (left <= 0 || queue.length >= MOST_WAITING) return Promise.resolve(null);
  return new Promise((resolve) => {
    const job = { ask: { file, files, match, limit }, resolve, done: false };
    job.timer = setTimeout(() => {
      const wasRunning = running === job;
      logger.warn('business_catalog.word_search_slow', { waiting: queue.length, running: wasRunning });
      finish(job, null);
      // If this timed-out job is still hogging the single read-only worker thread, detach it synchronously before
      // terminating so a racing 'message' cannot dispatch the next healthy search onto the dying thread, and spin up
      // a replacement worker immediately (within MAX_TERMINATING_WORKERS) even if C++ sqlite3_step delays exit.
      if (wasRunning && worker && !killTimer) {
        const stuckThread = worker;
        killTimer = setTimeout(() => {
          killTimer = null;
          if (worker === stuckThread && running === job) {
            stuckThread._terminating = true;
            worker = null;
            running = null;
            terminatingCount += 1;
            stuckThread.once('exit', () => {
              terminatingCount = Math.max(0, terminatingCount - 1);
              next();
            });
            logger.warn('business_catalog.word_search_terminated', { waiting: queue.length, terminating: terminatingCount });
            stuckThread.terminate().catch(() => {});
            next();
          }
        }, WORKER_KILL_GRACE_MS);
        if (typeof killTimer.unref === 'function') killTimer.unref();
      }
    }, left);
    if (typeof job.timer.unref === 'function') job.timer.unref();
    queue.push(job);
    next();
  });
}

module.exports = { rowIds };
