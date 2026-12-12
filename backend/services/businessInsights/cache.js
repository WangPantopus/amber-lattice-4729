'use strict';

/**
 * A small bounded in-process cache with a time to live per entry (least recently used goes first when full), and
 * single flight: callers asking for a key that is being computed share that one computation.
 *
 * Insights payloads are cached 60 seconds by `${businessId}:${period}:${f|o}` (f: the caller may see money); local
 * potential 5 minutes by business. A payload with a failed section is kept only briefly, so a passing fault doesn't
 * stick for a minute. Nothing here is shared between server instances; a cache miss is only slower, never different.
 */

class TtlLru {
  constructor({ max = 2000, ttlMs = 60_000 } = {}) {
    this.max = max;
    this.ttlMs = ttlMs;
    this.map = new Map();
    this.inflight = new Map();
  }

  get(key, { staleMs = 0 } = {}) {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      if (hit.expiresAt + staleMs > Date.now()) return { ...hit, stale: true };
      this.map.delete(key);
      return undefined;
    }
    // Most recently used last.
    this.map.delete(key);
    this.map.set(key, hit);
    return hit;
  }

  set(key, value, ttlMs = this.ttlMs) {
    this.map.delete(key);
    this.map.set(key, { value, storedAt: Date.now(), expiresAt: Date.now() + ttlMs });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }

  delete(key) {
    this.map.delete(key);
  }

  clear() {
    this.map.clear();
    this.inflight.clear();
  }

  get size() {
    return this.map.size;
  }

  /**
   * The cached value for `key`, or `compute()`'s, cached for `ttlOf(value)` ms. `fresh` skips a cached value older
   * than `minAgeMs` (a pull to refresh), still sharing a computation already running.
   * @returns {Promise<{ value: any, cached: boolean }>}
   */
  async getOrCompute(key, compute, { fresh = false, minAgeMs = 0, ttlOf = () => this.ttlMs, staleMs = 0 } = {}) {
    const hit = this.get(key, { staleMs });
    // Past its time but within staleMs: answered at once, and computed again in the background (once).
    if (hit && hit.stale && !fresh) {
      if (!this.inflight.has(key)) this.getOrCompute(key, compute, { fresh: true, ttlOf }).catch(() => {});
      return { value: hit.value, cached: true, stale: true };
    }
    if (hit && !hit.stale && (!fresh || Date.now() - hit.storedAt < minAgeMs)) return { value: hit.value, cached: true };
    if (this.inflight.has(key)) return { value: await this.inflight.get(key), cached: false };
    const run = (async () => {
      const value = await compute();
      const ttl = ttlOf(value);
      if (ttl > 0) this.set(key, value, ttl);
      return value;
    })();
    this.inflight.set(key, run);
    try {
      return { value: await run, cached: false };
    } finally {
      this.inflight.delete(key);
    }
  }
}

// GET /insights: 60 s, up to 2,000 business × period × money views.
const insightsCache = new TtlLru({ max: 2000, ttlMs: 60_000 });
// Local potential: 5 minutes a business; up to an hour past that it is answered at once while it is computed again.
const potentialCache = new TtlLru({ max: 5000, ttlMs: 5 * 60_000 });
const POTENTIAL_STALE_MS = 60 * 60_000;

module.exports = { TtlLru, insightsCache, potentialCache, POTENTIAL_STALE_MS };
