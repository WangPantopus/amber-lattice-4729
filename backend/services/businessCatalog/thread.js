'use strict';

/**
 * A thread for reads of the catalog's search files that can take long. SQLite answers synchronously here, so on the main
 * thread one slow read holds up every request this server has. Each thread answers one question at a time, with a short
 * line for it, so its reads can never use more than one core.
 *
 * The script gets each question as its message and answers { result } or { error }.
 */

const { Worker } = require('node:worker_threads');
const logger = require('../../utils/logger');

/**
 * @param {string} script  the thread's own file
 * @param {{ name: string, mostWaiting: number }} opts  `name` in the logs; past `mostWaiting` a question isn't queued:
 *   it would only run out of time waiting
 * @returns {{ ask: (message: object, until: number) => Promise<any|null> }}
 */
function threadFor(script, { name, mostWaiting }) {
  let worker = null;
  let running = null;
  const queue = [];

  function finish(job, result) {
    if (job.done) return;
    job.done = true;
    clearTimeout(job.timer);
    job.resolve(result);
  }

  /** The thread stopped: its question is answered as not done, and the next one starts another thread. */
  function lost(thread, error) {
    if (worker !== thread) return;
    worker = null;
    logger.warn(`${name}_stopped`, { error: error?.message || null });
    const job = running;
    running = null;
    if (job) finish(job, null);
    next();
  }

  function start() {
    const thread = new Worker(script);
    thread.on('message', ({ result, error }) => {
      if (worker !== thread) return;
      if (error) logger.warn(`${name}_failed`, { error });
      const job = running;
      running = null;
      if (job) finish(job, result ?? null);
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
      try {
        worker = worker || start();
        worker.postMessage(job.message);
      } catch (error) {
        // No thread, or a question it can't be sent: that one isn't answered, and the next has its turn.
        running = null;
        logger.warn(`${name}_failed`, { error: error.message });
        finish(job, null);
      }
    }
  }

  return {
    /** The answer, or null when there is none by `until`, when too many already wait, or when the thread failed. */
    ask(message, until) {
      const left = until - Date.now();
      if (left <= 0 || queue.filter((job) => !job.done).length >= mostWaiting) return Promise.resolve(null);
      return new Promise((resolve) => {
        const job = { message, resolve, done: false };
        job.timer = setTimeout(() => {
          logger.warn(`${name}_slow`, { waiting: queue.length });
          finish(job, null);
        }, left);
        queue.push(job);
        next();
      });
    },
  };
}

module.exports = { threadFor };
