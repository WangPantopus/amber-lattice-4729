'use strict';

/**
 * Bounded L1 in-process cache + single-flight coalescing for the business map (serving spec §4).
 *
 * Implements a small CacheStore interface (get / set / del / clear / stats) so an external L2 tier (Redis / Valkey)
 * can later be plugged behind the same methods without changing map.js, reads.js, search.js or listing.js.
 *
 * Every surface has bounded entry count (and optional weight/row budget) and explicit TTL:
 *   - cards: 10,000 entries, 15 min TTL (base card + OSM hours + official lines; never caches open_now / open_line)
 *   - cells: 10,000 entries, 15 min TTL (bubble counts keyed by covering geohash prefixes)
 *   - pins:   2,000 entries / 500,000 rows max, 60 s TTL (geohash-5 quantized cell rows; trimmed & open_now computed in memory)
 */

const metrics = require('../../utils/metrics');
const { createSingleFlight } = require('../../utils/singleFlight');

const CARD_TTL_MS = 15 * 60 * 1000;
const CELLS_TTL_MS = 15 * 60 * 1000;
const PINS_TTL_MS = 60 * 1000;
const SEARCH_TTL_MS = 30 * 1000;

class LruCacheStore {
  constructor({ surface, maxEntries, maxWeight = Infinity, defaultTtlMs }) {
    this.surface = surface;
    this.maxEntries = maxEntries;
    this.maxWeight = maxWeight;
    this.defaultTtlMs = defaultTtlMs;
    this.map = new Map();
    this.totalWeight = 0;
    this.hits = 0;
    this.misses = 0;
    this.coalesced = 0;
    this.evictions = 0;
  }

  get(key) {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses += 1;
      metrics.countBusinessCatalogCache('l1', this.surface, 'miss');
      return undefined;
    }
    if (entry.expiresAt <= Date.now()) {
      this._remove(key, entry, false);
      this.misses += 1;
      metrics.countBusinessCatalogCache('l1', this.surface, 'miss');
      return undefined;
    }
    // Refresh recency (true LRU).
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits += 1;
    metrics.countBusinessCatalogCache('l1', this.surface, 'hit');
    return entry.value;
  }

  set(key, value, { ttlMs = this.defaultTtlMs, weight = 1 } = {}) {
    const w = Math.max(1, Number(weight) || 1);
    if (w > this.maxWeight) return;
    const existing = this.map.get(key);
    if (existing) this._remove(key, existing, false);
    this.map.set(key, { value, weight: w, expiresAt: Date.now() + ttlMs });
    this.totalWeight += w;
    this._evictIfNeeded();
  }

  del(key) {
    const existing = this.map.get(key);
    if (!existing) return false;
    this._remove(key, existing, false);
    return true;
  }

  deleteMatching(predicate) {
    let removed = 0;
    for (const [key, entry] of this.map) {
      if (predicate(key, entry.value)) {
        this._remove(key, entry, false);
        removed += 1;
      }
    }
    return removed;
  }

  clear() {
    this.map.clear();
    this.totalWeight = 0;
  }

  noteCoalesced() {
    this.coalesced += 1;
    metrics.countBusinessCatalogCache('l1', this.surface, 'coalesced');
  }

  stats() {
    return {
      entries: this.map.size,
      weight: this.totalWeight,
      hits: this.hits,
      misses: this.misses,
      coalesced: this.coalesced,
      evictions: this.evictions,
    };
  }

  _remove(key, entry, evicted) {
    this.map.delete(key);
    this.totalWeight = Math.max(0, this.totalWeight - entry.weight);
    if (evicted) {
      this.evictions += 1;
      metrics.countBusinessCatalogCache('l1', this.surface, 'evicted');
    }
  }

  _evictIfNeeded() {
    const now = Date.now();
    for (const [key, entry] of this.map) {
      if (this.map.size <= this.maxEntries && this.totalWeight <= this.maxWeight) break;
      const expired = entry.expiresAt <= now;
      this._remove(key, entry, !expired);
    }
  }
}

const cards = new LruCacheStore({ surface: 'card', maxEntries: 10_000, defaultTtlMs: CARD_TTL_MS });
const cells = new LruCacheStore({ surface: 'cells', maxEntries: 10_000, defaultTtlMs: CELLS_TTL_MS });
const pins = new LruCacheStore({ surface: 'pins', maxEntries: 2_000, maxWeight: 500_000, defaultTtlMs: PINS_TTL_MS });
const search = new LruCacheStore({ surface: 'search', maxEntries: 1_000, maxWeight: 200_000, defaultTtlMs: SEARCH_TTL_MS });

const flights = {
  card: createSingleFlight(),
  cells: createSingleFlight(),
  pins: createSingleFlight(),
  search: createSingleFlight(),
};

function groupsKey(groups) {
  return Array.isArray(groups) && groups.length ? [...groups].sort().join(',') : '*';
}

function cardKey(release, id) {
  return `card:v1:${release || 'none'}:${id}`;
}

function cellsKey(release, exVersion, precision, prefixes, groups) {
  return `cells:v1:${release || 'none'}:${exVersion || 0}:${precision}:${prefixes.join(',')}:${groupsKey(groups)}`;
}

function pinsCellKey(release, exVersion, cell5, groups) {
  return `pins:v1:${release || 'none'}:${exVersion || 0}:${cell5}:${groupsKey(groups)}`;
}

function searchCellsKey(release, exVersion, stems, cells5, groups) {
  return `search:v1:${release || 'none'}:${exVersion || 0}:${stems.join('+')}:${cells5.join(',')}:${groupsKey(groups)}`;
}

/** Evict one listing card (across releases) or all cards when id is omitted. */
function invalidateCard(pantopusId = null) {
  if (!pantopusId) {
    cards.clear();
    return;
  }
  const suffix = `:${pantopusId}`;
  cards.deleteMatching((key, val) => key.endsWith(suffix) || val?.baseListing?.id === pantopusId);
}

/** Clear map bubble, geohash-5 pin & search caches (e.g. when exclusions or catalog release changed). */
function clearMapCaches() {
  cells.clear();
  pins.clear();
  search.clear();
}

function clearAll() {
  cards.clear();
  cells.clear();
  pins.clear();
  search.clear();
}

function stats() {
  return {
    cards: cards.stats(),
    cells: cells.stats(),
    pins: pins.stats(),
    search: search.stats(),
  };
}

module.exports = {
  LruCacheStore,
  cards,
  cells,
  pins,
  search,
  flights,
  CARD_TTL_MS,
  CELLS_TTL_MS,
  PINS_TTL_MS,
  SEARCH_TTL_MS,
  groupsKey,
  cardKey,
  cellsKey,
  pinsCellKey,
  searchCellsKey,
  invalidateCard,
  clearMapCaches,
  clearAll,
  stats,
};
