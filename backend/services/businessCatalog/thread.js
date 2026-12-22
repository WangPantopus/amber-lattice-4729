'use strict';

/**
 * A bounded pool of worker threads for reads of the catalog's search files that can take long. SQLite answers
 * synchronously here, so on the main thread one slow read holds up every request this server has. Because the search
 * files are opened strictly read-only (`query_only = 1`), multiple threads read concurrently without lock contention.
 *
 * Each worker runs one question at a time and answers `{ result }` or `{ error }`. When callers pass a versioned
 * `sync` payload (`{ version, message }`), the pool delivers `sync.message` to each worker only when that worker's
 * synced version lags `sync.version`, avoiding per-request structured cloning of large Maps/Sets.
 */

const { Worker } = require('node:worker_threads');
const logger = require('../../utils/logger');

// How long past its time a question may hold a worker before that worker is stopped and another takes its place, so
// one stuck read can't starve the ones after it (other workers in the pool keep serving uninterrupted).
const KILL_GRACE_MS = 1000;

/**
 * @param {string} script  the worker's own file
 * @param {{ name: string, size?: number, mostWaiting: number, onEvent?: (event: object) => void }} opts
 * @returns {{ ask: (message: object, until: number, opts?: { sync?: { version: string, message: object } }) => Promise<any|null>, warm: () => void, stats: () => { size: number, active: number, waiting: number } }}
 */
function poolFor(script, { name, size = 1, mostWaiting, onEvent = null }) {
  const poolSize = Math.max(1, Math.floor(Number(size) || 1));
  const maxEnding = Math.max(2, poolSize);
  const slots = Array.from({ length: poolSize }, (_, id) => ({
    id,
    worker: null,
    running: null,
    killTimer: null,
    syncVersion: 0,
  }));
  let ending = 0;
  const queue = [];

  function emit(event) {
    if (!onEvent) return;
    try { onEvent(event); } catch { /* metrics never break reads */ }
  }

  function finish(job, result, outcome) {
    if (job.done) return;
    job.done = true;
    clearTimeout(job.timer);
    const at = queue.indexOf(job);
    if (at !== -1) queue.splice(at, 1);
    emit({ type: 'done', outcome, queueDepth: queue.length, waitMs: job.waitMs ?? (Date.now() - job.enqueuedAt) });
    job.resolve(result);
  }

  /** Nothing is running on `slot` any more; answers what was. */
  function settle(slot) {
    clearTimeout(slot.killTimer);
    slot.killTimer = null;
    const job = slot.running;
    slot.running = null;
    if (slot.worker) slot.worker.unref();
    return job;
  }

  /** One worker stopped: its question is answered as not done, and the next queued job starts a fresh worker. */
  function lost(slot, thread, error) {
    if (slot.worker !== thread) return;
    slot.worker = null;
    slot.syncVersion = 0;
    logger.warn(`${name}_stopped`, { worker: slot.id, error: error?.message || null });
    const job = settle(slot);
    if (job) finish(job, null, 'error');
    dispatch();
  }

  function start(slot) {
    const thread = new Worker(script);
    slot.syncVersion = 0;
    thread.on('message', ({ result, error }) => {
      if (slot.worker !== thread) return;
      if (error) logger.warn(`${name}_failed`, { worker: slot.id, error });
      const job = settle(slot);
      if (job) finish(job, result ?? null, error ? 'error' : 'ok');
      dispatch();
    });
    thread.on('error', (error) => lost(slot, thread, error));
    thread.on('exit', () => lost(slot, thread));
    // Never keeps the process alive by itself. After listeners: adding one for messages takes that back.
    thread.unref();
    return thread;
  }

  /** `job` still holds `slot` after its deadline and grace: let go of it so a fresh worker can take its place. */
  function stopStuck(slot, thread, job) {
    slot.killTimer = null;
    if (slot.worker !== thread || slot.running !== job) return;
    slot.worker = null;
    slot.running = null;
    slot.syncVersion = 0;
    ending += 1;
    thread.once('exit', () => { ending -= 1; dispatch(); });
    logger.warn(`${name}_terminated`, { worker: slot.id, waiting: queue.length, ending });
    thread.terminate().catch(() => {});
    dispatch();
  }

  function dispatch() {
    while (queue.length) {
      // Drop already-expired queued entries before touching a worker.
      if (queue[0].done) { queue.shift(); continue; }
      const slot = slots.find((s) => !s.running && (s.worker || ending < maxEnding));
      if (!slot) return;
      const job = queue.shift();
      slot.running = job;
      job.slot = slot;
      job.waitMs = Math.max(0, Date.now() - job.enqueuedAt);
      emit({ type: 'dispatch', queueDepth: queue.length, waitMs: job.waitMs });
      try {
        slot.worker = slot.worker || start(slot);
        // Keep the event loop alive while a query is in flight; unref'd again in settle() once idle.
        slot.worker.ref();
        // Deliver versioned snapshot only when this worker hasn't seen it yet (strict FIFO per worker).
        if (job.sync && slot.syncVersion !== job.sync.version) {
          slot.worker.postMessage(job.sync.message);
          slot.syncVersion = job.sync.version;
        }
        slot.worker.postMessage(job.message);
      } catch (error) {
        slot.running = null;
        if (slot.worker) slot.worker.unref();
        logger.warn(`${name}_failed`, { worker: slot.id, error: error.message });
        finish(job, null, 'error');
      }
    }
  }

  return {
    /** The answer, or null when there is none by `until`, when too many already wait, or when the worker failed. */
    ask(message, until, { sync = null } = {}) {
      const now = Date.now();
      const left = until - now;
      if (left <= 0 || queue.length >= mostWaiting) {
        emit({ type: 'rejected', queueDepth: queue.length, waitMs: 0 });
        return Promise.resolve(null);
      }
      return new Promise((resolve) => {
        const job = { message, sync, resolve, done: false, enqueuedAt: now, waitMs: null, slot: null };
        job.timer = setTimeout(() => {
          const slot = job.slot;
          const holds = Boolean(slot && slot.running === job);
          logger.warn(`${name}_slow`, { waiting: queue.length, running: holds, worker: slot?.id ?? null });
          finish(job, null, 'timeout');
          if (holds && slot.worker) {
            slot.killTimer = setTimeout(stopStuck, KILL_GRACE_MS, slot, slot.worker, job);
            slot.killTimer.unref();
          }
        }, left);
        job.timer.unref();
        queue.push(job);
        emit({ type: 'enqueue', queueDepth: queue.length });
        dispatch();
      });
    },
    /** Starts the workers that aren't running yet, so the first question doesn't wait for one to load its code. */
    warm() {
      for (const slot of slots) slot.worker = slot.worker || start(slot);
    },
    stats() {
      return {
        size: poolSize,
        active: slots.filter((s) => Boolean(s.running)).length,
        waiting: queue.length,
      };
    },
  };
}

/** Single-worker convenience wrapper (kept for backward compatibility). */
function threadFor(script, opts) {
  return poolFor(script, { ...opts, size: 1 });
}

module.exports = { poolFor, threadFor };
