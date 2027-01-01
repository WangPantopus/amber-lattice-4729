'use strict';

/**
 * A small bounded in-process cache with a time to live per entry (least recently used goes first when full), single
 * flight (callers asking for a key that is being computed share that one computation) and stale-while-revalidate: an
 * entry past its time but within its stale window is answered at once while one fresh computation runs behind it.
 *
 * Insights payloads are fresh 60 seconds by `${businessId}:${period}:${f|o}` (f: the caller may see money), then served
 * for up to 5 minutes while recomputed (their `generated_at` is when they were computed); one with a failed section is
 * kept only 10 seconds and never served stale. Local potential: fresh 5 minutes by business, then served up to an
 * hour while recomputed. Nothing here is shared between server instances; a miss is only slower, never different.
 */

class TtlLru {
  constructor({ max = 2000, ttlMs = 60_000 } = {}) {
    this.max = max;
    this.ttlMs = ttlMs;
    this.map = new Map();
    this.inflight = new Map();
  }

  /** The entry for `key`: { value, storedAt, stale } (stale: past its time, within its stale window), or undefined. */
  get(key) {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    const now = Date.now();
    if (hit.staleUntil <= now) {
      this.map.delete(key);
      return undefined;
    }
    // Most recently used last.
    this.map.delete(key);
    this.map.set(key, hit);
    return { value: hit.value, storedAt: hit.storedAt, stale: hit.expiresAt <= now };
  }

  set(key, value, ttlMs = this.ttlMs, staleMs = 0) {
    const now = Date.now();
    this.map.delete(key);
    this.map.set(key, { value, storedAt: now, expiresAt: now + ttlMs, staleUntil: now + ttlMs + Math.max(0, staleMs) });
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
   * The cached value for `key`, or `compute()`'s, kept `ttlOf(value)` ms and served stale for `staleOf(value)` ms
   * more while it is computed again in the background. `fresh` (a pull to refresh) skips any cached value older than
   * `minAgeMs`, still sharing a computation already running.
   * @returns {Promise<{ value: any, cached: boolean, stale?: boolean }>}
   */
  async getOrCompute(key, compute, { fresh = false, minAgeMs = 0, ttlOf = () => this.ttlMs, staleOf = () => 0 } = {}) {
    const hit = this.get(key);
    if (hit && !fresh) {
      if (hit.stale && !this.inflight.has(key)) this.run(key, compute, ttlOf, staleOf).catch(() => {});
      return { value: hit.value, cached: true, ...(hit.stale ? { stale: true } : {}) };
    }
    if (hit && fresh && !hit.stale && Date.now() - hit.storedAt < minAgeMs) return { value: hit.value, cached: true };
    if (this.inflight.has(key)) return { value: await this.inflight.get(key), cached: false };
    return { value: await this.run(key, compute, ttlOf, staleOf), cached: false };
  }

  /** One computation for `key` (shared by everyone asking meanwhile), kept as getOrCompute says. */
  run(key, compute, ttlOf, staleOf) {
    if (this.inflight.has(key)) return this.inflight.get(key);
    const running = (async () => {
      try {
        const value = await compute();
        const ttl = ttlOf(value);
        if (ttl > 0) this.set(key, value, ttl, staleOf(value));
        return value;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, running);
    return running;
  }
}

// GET /insights: 60 s, up to 2,000 business × period × money views.
const insightsCache = new TtlLru({ max: 2000, ttlMs: 60_000 });
// Local potential: 5 minutes a business; up to an hour past that it is answered at once while it is computed again.
const potentialCache = new TtlLru({ max: 5000, ttlMs: 5 * 60_000 });
const POTENTIAL_STALE_MS = 60 * 60_000;
// Insights payloads: up to 5 minutes past their 60 seconds, while computed again.
const INSIGHTS_STALE_MS = 5 * 60_000;

module.exports = { TtlLru, insightsCache, potentialCache, POTENTIAL_STALE_MS, INSIGHTS_STALE_MS };
