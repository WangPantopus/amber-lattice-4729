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

// Past this many, a search isn't queued: it would only run out of time waiting.
const MOST_WAITING = 8;

let worker = null;
let running = null;
const queue = [];

function finish(job, ids) {
  if (job.done) return;
  job.done = true;
  clearTimeout(job.timer);
  job.resolve(ids);
}

/** The thread stopped: its search is answered as not done, and the next one starts another thread. */
function lost(thread, error) {
  if (worker !== thread) return;
  worker = null;
  logger.warn('business_catalog.word_search_stopped', { error: error?.message || null });
  const job = running;
  running = null;
  if (job) finish(job, null);
  next();
}

function start() {
  const thread = new Worker(path.join(__dirname, 'wordSearchWorker.js'));
  thread.on('message', ({ ids, error }) => {
    if (worker !== thread) return;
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
      logger.warn('business_catalog.word_search_slow', { waiting: queue.length });
      finish(job, null);
    }, left);
    queue.push(job);
    next();
  });
}

module.exports = { rowIds };
