'use strict';

/**
 * A thread for reads of the catalog's search files that can take long. SQLite answers synchronously here, so on the main
 * thread one slow read holds up every request this server has. Each thread answers one question at a time, with a short
 * line for it, so its reads can never use more than one core (or two for a moment, while a stuck one is being stopped).
 *
 * The script gets each question as its message and answers { result } or { error }.
 */

const { Worker } = require('node:worker_threads');
const logger = require('../../utils/logger');

// How long past its time a question may hold the thread before the thread is stopped and another takes its place, so
// one that never ends can't starve the ones after it.
const KILL_GRACE_MS = 1000;
// SQLite can put off a thread's end: past this many still ending, no new one is started until one has.
const MAX_ENDING = 2;

/**
 * @param {string} script  the thread's own file
 * @param {{ name: string, mostWaiting: number }} opts  `name` in the logs; past `mostWaiting` a question isn't queued:
 *   it would only run out of time waiting
 * @returns {{ ask: (message: object, until: number) => Promise<any|null> }}
 */
function threadFor(script, { name, mostWaiting }) {
  let worker = null;
  let running = null;
  let killTimer = null;
  let ending = 0;
  const queue = [];

  function finish(job, result) {
    if (job.done) return;
    job.done = true;
    clearTimeout(job.timer);
    // One that ran out of time while it waited gives its place in the line back.
    const at = queue.indexOf(job);
    if (at !== -1) queue.splice(at, 1);
    job.resolve(result);
  }

  /** Nothing is running any more; answers what was. */
  function settle() {
    clearTimeout(killTimer);
    killTimer = null;
    const job = running;
    running = null;
    return job;
  }

  /** The thread stopped: its question is answered as not done, and the next one starts another thread. */
  function lost(thread, error) {
    if (worker !== thread) return;
    worker = null;
    logger.warn(`${name}_stopped`, { error: error?.message || null });
    const job = settle();
    if (job) finish(job, null);
    next();
  }

  function start() {
    const thread = new Worker(script);
    thread.on('message', ({ result, error }) => {
      if (worker !== thread) return;
      if (error) logger.warn(`${name}_failed`, { error });
      const job = settle();
      if (job) finish(job, result ?? null);
      next();
    });
    thread.on('error', (error) => lost(thread, error));
    thread.on('exit', () => lost(thread));
    // It never keeps the process alive by itself. After the listeners: adding one for messages takes that back.
    thread.unref();
    return thread;
  }

  /** `job` still holds the thread after its time and the grace: let go of first, so no answer of its can be taken. */
  function stopStuck(thread, job) {
    killTimer = null;
    if (worker !== thread || running !== job) return;
    worker = null;
    running = null;
    ending += 1;
    thread.once('exit', () => { ending -= 1; next(); });
    logger.warn(`${name}_terminated`, { waiting: queue.length, ending });
    thread.terminate().catch(() => {});
    next();
  }

  function next() {
    while (!running && queue.length) {
      if (!worker && ending >= MAX_ENDING) return;
      const job = queue.shift();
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
      if (left <= 0 || queue.length >= mostWaiting) return Promise.resolve(null);
      return new Promise((resolve) => {
        const job = { message, resolve, done: false };
        job.timer = setTimeout(() => {
          const holds = running === job;
          logger.warn(`${name}_slow`, { waiting: queue.length, running: holds });
          finish(job, null);
          if (holds && worker) {
            killTimer = setTimeout(stopStuck, KILL_GRACE_MS, worker, job);
            killTimer.unref();
          }
        }, left);
        job.timer.unref();
        queue.push(job);
        next();
      });
    },
  };
}

module.exports = { threadFor };
