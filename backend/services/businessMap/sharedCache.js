'use strict';

/**
 * The business map's second cache, shared by every API server (serving spec §4.4, tier 2): the Redis or Valkey server
 * BUSINESS_MAP_REDIS_URL names. Without that setting nothing here runs, and one server needs nothing more than its own
 * memory (./cache.js).
 *
 * It only holds what each server can work out from its own files, so whatever goes wrong with it (down, slow, full)
 * counts as "not there" and the map answers as it would without it.
 */

const crypto = require('node:crypto');
const { isMainThread } = require('node:worker_threads');
const logger = require('../../utils/logger');
const metrics = require('../../utils/metrics');

// Later than this, the server's own file is quicker.
const WAIT_MS = 40;
const LOG_EVERY_MS = 60 * 1000;

let loggedAt = 0;

function failed(error) {
  if (Date.now() - loggedAt < LOG_EVERY_MS) return;
  loggedAt = Date.now();
  logger.warn('business_map.shared_cache_unavailable', { error: error?.message || String(error) });
}

// One connection, opened with the server so that its first answers come from here. Reader threads have none.
const client = (() => {
  const url = process.env.BUSINESS_MAP_REDIS_URL;
  if (!url || !isMainThread) return null;
  try {
    // eslint-disable-next-line global-require
    const redis = require('@redis/client').createClient({
      url,
      disableOfflineQueue: true,
      socket: { connectTimeout: 2000, reconnectStrategy: (tries) => Math.min(250 * 2 ** Math.min(tries, 7), 30_000) },
    });
    redis.on('error', failed);
    redis.connect().catch(failed);
    return redis;
  } catch (error) {
    failed(error);
    return null;
  }
})();

const nameOf = (key) => `pantopus:${crypto.createHash('sha256').update(key).digest('base64url')}`;

function within(ms, promise) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, null); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** What another server kept under this key and how long it still holds, or null. Never throws. */
async function get(surface, key) {
  if (!client?.isReady) return null;
  try {
    const text = await within(WAIT_MS, client.get(nameOf(key)));
    const kept = text ? JSON.parse(text) : null;
    const found = kept && kept.until > Date.now() ? { value: kept.value, leftMs: kept.until - Date.now() } : null;
    metrics.countBusinessCatalogCache('l2', surface, found ? 'hit' : 'miss');
    return found;
  } catch (error) {
    failed(error);
    return null;
  }
}

/** Keeps a value for the other servers. Nobody waits for it. */
function set(key, value, ttlMs) {
  if (!client?.isReady) return;
  client.set(nameOf(key), JSON.stringify({ until: Date.now() + ttlMs, value }), { expiration: { type: 'PX', value: ttlMs } }).catch(failed);
}

module.exports = { get, set };
