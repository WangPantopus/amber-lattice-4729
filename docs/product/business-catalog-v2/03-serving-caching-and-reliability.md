# 03 · Serving, Caching, Scalability & High-Availability Spec

**Goal:** Guarantee that every business map pan, search, and listing card stays **fast, memory-efficient, cacheable, fault-tolerant, and horizontally scalable** as catalog size doubles (Foursquare + commercial permits + OSM fallback) and concurrent user traffic grows.

---

## 1. Audited Bottlenecks in Today's Serving Stack

| # | Bottleneck (Exact Location) | Impact at Scale |
| --- | --- | --- |
| **1** | **Single-threaded map/search worker** (`backend/services/businessMap/reads.js`, `backend/services/businessCatalog/thread.js`) | One worker executes every `map` and `search` read serially (`mostWaiting: 24`). At 30–60 ms per dense viewport, a single thread saturates at ~15–30 req/s and starts timing out. Same single-thread pattern in `wordSearch.js`. |
| **2** | **Per-request structured clone of `ex`** (`backend/services/businessMap/reads.js`) | Every map/search request passes the full `ex` Maps/Sets (`claimed`, `byBusiness`, `suppressed`, `where`, and soon `overrides`/`submissions`) via `postMessage`. Works at 50 rows; causes severe CPU/GC stalls at 10k–100k rows. |
| **3** | **Zero L1 / HTTP / tile caching** (`businessDiscovery.js`, `businessMap/listing.js`) | Every viewport pan and card tap re-queries SQLite + Postgres + `osmHoursNear`, even though catalog rows change once a month. |
| **4** | **OSM `venues.bin` served live from GitHub Releases** (`backend/services/plans/placesIndex.js`) | Cache misses make HTTPS `Range` requests to `github.com/.../releases/download/places-index` (`keptAreas: 64`). Unacceptable latency (200–800 ms) and availability/429 SPOF once OSM powers map fallback pins. |
| **5** | **Undersized SQLite cache & cold monthly swaps** (`businessCatalog/index.js`, `watcher.js`) | `PRAGMA cache_size = -16000` (16 MB) and `mmap_size = 256 MB` on a 10–22 GB file; swapping in a new monthly file hits cold OS page cache and spikes p99 latency. |
| **6** | **30 GB EBS disk ceiling** (`watcher.js`, `08-coverage-survey-waves-2-4.md`) | Adding Foursquare (~15–20M US POIs) + commercial permits grows `catalog.sqlite` to ~16–22 GB (+ `registries.sqlite` ~5–8 GB). Holding old + new files side-by-side during atomic swap needs ~55–65 GB; `watcher.js` will refuse updates on 30 GB. |
| **7** | **Process-local cache invalidation** (`businessMap/exclusions.js`) | `exclusions.invalidate()` only clears local memory; peer API instances stay stale up to 60 s after an admin override, claim, or suppression. |

---

## 2. Target Latency & Availability SLOs

Measured on a warm API instance under concurrent load:

| Operation | p50 | p95 | p99 | Hard Timeout & Fail-Open |
| --- | ---: | ---: | ---: | --- |
| `GET /api/businesses/map` (`cells` mode) | < 5 ms | < 20 ms | < 50 ms | 1,500 ms (return Pantopus markers alone) |
| `GET /api/businesses/map` (`pins` mode, normal) | < 20 ms | < 80 ms | < 180 ms | 2,500 ms (return Pantopus markers alone) |
| `GET /api/businesses/search?listings=1` | < 25 ms | < 100 ms | < 220 ms | 2,500 ms (return Pantopus `results` alone) |
| `GET /api/businesses/listings/:id` (L1 hit) | < 3 ms | < 10 ms | < 25 ms | 1,500 ms |
| `GET /api/businesses/listings/:id` (cold SQLite + OSM) | < 25 ms | < 80 ms | < 150 ms | OSM hours capped at **100 ms**; skip if slow |
| `GET /api/businesses/find` (FTS5 + registries) | < 15 ms | < 60 ms | < 150 ms | 1,500 ms (`WORDS_MS`) |
| **Business Map availability** | — | — | **99.95%** | Catalog / OSM / Registry blips never 500 the map |

---

## 3. Concurrency & Worker Pool Architecture

### 3.1 Bounded Read-Only SQLite Worker Pool (`thread.js` → `poolFor`)
Because `catalog.sqlite` and `registries.sqlite` open with `{ readOnly: true }` and `PRAGMA query_only = 1`, SQLite supports **100% lock-free concurrent readers across threads**:
- Generalize `threadFor()` in `backend/services/businessCatalog/thread.js` to `poolFor(script, { name, size, mostWaiting })`:
  - **Map/Search pool (`reads.js`):** `size = Math.min(4, Math.max(2, os.cpus().length - 1))` (override via `BUSINESS_CATALOG_WORKERS`), `mostWaiting = size * 16`.
  - **FTS5 pool (`wordSearch.js`):** `size = 2`, `mostWaiting = 24`.
  - Dispatch to the first idle worker; if all busy, enqueue up to `mostWaiting` (fast-fail expired jobs before dispatch).
  - Keep per-worker stuck-job termination (`KILL_GRACE_MS = 1000`): terminating one stuck worker never stalls or interrupts the remaining workers in the pool.
  - The map/search workers start with the server, and the exclusions and OpenStreetMap's list of areas are read then (`reads.warm()`), so the first searches after a restart don't wait for a worker to load its code.
- **Fast-lane bypass:** `cells` mode (`countsInView`) and `listings/:id` check L1 cache on the main thread **before** entering the worker pool, so zoomed-out map pans never queue behind a heavy `open_now` search.

### 3.2 Versioned `ex` Snapshot Push (Zero Per-Request Cloning)
- Attach a monotonic `version` counter to the state returned by `exclusions.current()`.
- Each worker stores `{ version, ex, overridesByCell5, submissionsByCell5 }` in thread memory.
- On dispatch, `reads.js` compares `worker.exVersion` against `ex.version`:
  - **Same version (99.99% of requests):** send `{ kind, file, params }` only — zero cloning of Maps/Sets.
  - **Version changed:** send `{ type: 'sync_ex', version, ex }` once per worker; worker indexes `overrides` and approved `submissions` by **geohash-5 prefix** (`Map<geohash5, Array>`) so viewport injection in `map.js` and `search.js` is $O(\text{cells in view})$ rather than scanning every override in the country.

---

## 4. Multi-Tier Caching & Request Coalescing

Pantopus's current backend stack (`backend/package.json`) runs **Node 22 + local SQLite + Supabase/Postgres + S3** without Redis. This design delivers sub-20 ms p95 latency immediately with **zero new infrastructure**, behind a clean `CacheStore` interface that lets Redis/Valkey drop in seamlessly when scaling past ~4 API instances.

```mermaid
flowchart LR
  REQ["Client Request"] --> L0["L0: HTTP ETag / Stale-While-Revalidate"]
  L0 --> SF["In-Flight Single-Flight Coalescer"]
  SF --> L1["L1: In-Process Bounded LRU (Zero Infra)"]
  L1 -- "miss" --> L2["L2: Optional Redis / Valkey (Scale-Out Tier)"]
  L2 -- "miss" --> POOL["Read-Only SQLite Worker Pool + Local SSD OSM"]
```

### 4.1 In-Flight Single-Flight Coalescer (`backend/utils/singleFlight.js`)
- Deduplicates concurrent identical cache misses: if 50 users pan into the same Washougal/Seattle tile or open the same trending listing simultaneously after a swap/restart, **1** read executes and all 50 await the shared Promise.

### 4.2 Quantized Cache Keys & Dynamic `open_now`
Every key incorporates `catalog.release` + `ex.version` so monthly swaps and admin fixes invalidate automatically without manual flushes:

| Surface | Key Shape | TTL | Max L1 Entries | Notes |
| --- | --- | --- | ---: | --- |
| **Listing Card** (`listing.js`) | `card:v1:{release}:{id}` | 15 min | 10,000 (~15 MB) | Caches catalog row + resolved `osmHours` + `official_lines` + `claimedBy`. **Never caches `open_now` / `open_line`** — recomputed from cached `hours` in <0.05 ms so open status is always exact to the minute. Deleted immediately on claim/override/report. |
| **Map Bubbles** (`cells` mode) | `cells:v1:{release}:{exVer}:{prec}:{cellsHash}:{groups}` | 15 min | 10,000 (~10 MB) | Keyed by covering geohash prefixes so slightly shifted viewports hit the exact same cached counts. |
| **Map Pins** (`pins` mode, `openNow=false`) | `pins:v1:{release}:{exVer}:{cell5}:{groups}` | 60 s | 2,000 (~25 MB) | **Quantized to geohash-5 cells (~4.9 × 4.9 km)** rather than raw float bounds (`south/west/north/east`). Overlapping users panning across the same neighborhood hit the same cached cell rows; exact `view` trimming, `spread()`, and `open_now` happen in <1 ms in memory. |
| **OSM Venues** (`venues.js`) | Local SSD file + geohash-5 LRU | Until monthly file swap | 512 areas (~40 MB) | Byte-range read from local SSD (<0.5 ms), never over public internet. |

### 4.3 HTTP Caching Headers
- `GET /api/businesses/listings/:id`: emit an `ETag` of the whole card as it is now and `Cache-Control: private, max-age=60, stale-while-revalidate=300` (returns `304` while the card says the same: not after a new build of the same month, nor once the place has opened or closed).
- `GET /api/businesses/map?listings=1` (bubbles/pins): `Cache-Control: private, max-age=30, stale-while-revalidate=120`.

### 4.4 Cross-Instance Invalidation (<1 s Propagation)
- **Tier 1 (Zero new infra — Postgres `LISTEN/NOTIFY`):**
  - One lightweight `pg` listener per API process subscribes to `LISTEN business_catalog_events`.
  - Admin accept/override, submission approve, and business claim commit `SELECT pg_notify('business_catalog_events', json_build_object('kind', ..., 'pantopus_id', ...)::text)`.
  - Every API instance evicts the targeted L1 card key and triggers `exclusions.invalidate()` within **<100 ms** (with the existing 60 s `TTL_MS` kept as an automatic safety fallback if the listener reconnects).
- **Tier 2 (Scale-out >4 instances or >500 req/s) — built, off until `BUSINESS_MAP_REDIS_URL` is set:**
  - `backend/services/businessMap/sharedCache.js`, asked by `cache.js#fill` when a server's own L1 has nothing. Any Redis or Valkey server works (`redis://` or `rediss://`; single-key `GET` and `SET … PX` only).
  - The keys carry the catalog release and a fingerprint of the hides, claims, corrections and approved suggestions, the same on every server, so an accepted report changes the key instead of needing an eviction. The same fingerprint keeps L1 across the 60-second re-read when nothing changed.
  - Not shared: cells and searches over 1,000 rows (the server's own file is quicker than reading the JSON back), a claimed business's card, and the card of a listing that serves an area.
  - A server waits at most 40 ms for it. Down, slow or full counts as a miss.
  - The hosted server itself is a founder step. One API server gains nothing from it.

---

## 5. Storage, SQLite Tuning & Eliminating External SPOFs

### 5.1 Disk Capacity & Fast Cold-Boot Startup
- **Projected steady-state sizes after Steps 1–5:**
  - `catalog.sqlite`: ~16–22 GB (Overture + AllThePlaces + Foursquare OS Places + pinned commercial permits)
  - `registries.sqlite`: ~5–8 GB
  - `venues.bin` + `venues-manifest.json`: ~0.5–1.0 GB
  - **2× headroom for 24-hour atomic swap:** ~55–65 GB peak.
- **Volume target:** `/var/lib/pantopus/business-catalog` at **100 GB gp3 EBS** once Foursquare is in. Production has had 80 GB since December 9 (30 GB was planned before), which holds one change at a time but not a second build within a day (3,000 IOPS, 250 MB/s throughput; ~$8/mo).
- **Fast autoscaling boot:** Support parallel S3 range download in `watcher.js` (or AZ-local pre-warmed EBS snapshot) so a brand-new API instance boots serving the catalog in **<60 s**.

### 5.2 Local SSD Mirror for OSM `venues.bin` (Eliminate GitHub Releases SPOF)
- Mirror `venues-manifest.json` and `venues-<date>.bin` into `BUSINESS_CATALOG_BUCKET` (`search/venues/current.json`, `search/venues/<YYYY-MM-DD>/venues-<YYYYMMDD>.bin.gz`; under `search/`, the only part the servers' key may read).
- Extend `watcher.js` to download, verify SHA-256, decompress, and atomically swap `venues.bin` onto local disk beside `catalog.sqlite`.
- Update `placesIndex.js` so when `LOCAL_VENUES_PATH` (or `watcher.js`'s live local file) is available, `readRange(offset, length)` reads directly from local SSD via `FileHandle.read()` (**<0.5 ms**, 99.99% availability), keeping HTTPS S3/GitHub strictly as a dev/fallback path.

### 5.3 SQLite Tuning & Zero-Spike Pre-Swap Warmup
In `businessCatalog/index.js#openFile()` (env-overridable):
- `PRAGMA cache_size = -65536;` (64 MB per connection; total across pool capped ≤ 20% of host RAM).
- `PRAGMA mmap_size = 1073741824;` (1 GB on 64-bit Linux).
- `PRAGMA temp_store = MEMORY;`

In `watcher.js#installRelease()` **before** `catalog.swap(nextPrimary, nextReg)`:
- Run a ~2-second pre-swap warmup against `nextPrimary`:
  1. `SELECT count(*), sum(n) FROM cell_counts;` (faults the entire `cell_counts` table into OS page cache).
  2. Sample index probes on `places_geohash6` and `places_pantopus_id` root/interior B-tree pages.
- Eliminates post-swap p99 latency spikes.

---

## 6. High Availability, Fail-Open & Rollback Matrix

| Failure Mode | Automatic Behavior | User-Visible Impact |
| --- | --- | --- |
| Worker pool saturated or query exceeds deadline | Per-request timeout (1.5–2.5 s); stuck worker terminated & respawned; `businessDiscovery.js` still returns Pantopus `markers` / `results` | Listings omitted or served from stale L1; Pantopus businesses always render; never 500 |
| OSM `venues` slow / missing | Hard **100 ms** timeout; the map and the search then say `listings_pending` and the apps ask again. 2-min circuit breaker cooldown after three failures of the index itself (an error, or over 2 s), never for a slow comparison | Catalog pins & cards render normally without OSM fallback/hours |
| Postgres / `exclusions.load()` fails | Retain last-known `ex` snapshot in memory (`exclusions.js` already preserves this); fail closed only on cold boot with zero known state | Zero disruption during transient DB blips |
| Monthly catalog build fails checks (`checks.cjs`) | Written to `quarantine/<YYYY-MM>/`; `search/current.json` untouched; workflow exits non-zero as alert | Last good catalog stays live |
| Bad catalog noticed after publish | Repoint `search/current.json` to prior release (retained 24 h on host disk); `watcher.js` swaps back automatically | Full rollback in minutes with zero code deploy |
| Optional Redis (Tier 2) unavailable | Immediate passthrough to L1 + SQLite worker pool | Slightly lower hit rate across instances; zero errors |

---

## 7. Observability & Load-Test Merge Gate

### 7.1 Prometheus Metrics & OpenTelemetry Spans
Wired into Pantopus's existing `@prometheus-io/client` and `@opentelemetry/api`:
- `pantopus_business_map_duration_ms` (histogram: `endpoint`, `mode`=`pins|cells|search|card`, `cache`=`l1|l2|miss`)
- `pantopus_business_catalog_pool_queue_depth` (gauge) & `pantopus_business_catalog_pool_wait_ms` (histogram)
- `pantopus_business_catalog_cache_events_total` (counter: `layer`, `surface`, `outcome`=`hit|miss|coalesced|evicted`)
- `pantopus_business_map_osm_fallback_duration_ms` & `pantopus_business_map_osm_timeouts_total`
- `pantopus_business_catalog_release_info` (gauge: `release`, `rows`, `disk_free_bytes`, `swap_warmup_ms`)

**Grafana Alerts (`.github/workflows/grafana-alerts.yml`):**
- Map/card p95 exceeds §2 SLO for 5 consecutive minutes.
- Worker pool rejection/timeout rate > 0.5% over 5 minutes.
- Free disk < 25 GB on `/var/lib/pantopus/business-catalog`.
- Live catalog release age > 40 days.

### 7.2 Concurrent Load-Test Gate (`measure-map.cjs`)
Extend `scripts/business-catalog/measure-map.cjs` with `--concurrency <N> --duration <S>` exercising mixed viewports (Midtown Manhattan, Downtown Seattle, Washougal/Camas, rural) across `cells`, `pins`, `open_now`, `search`, and `card`. Any PR touching `backend/services/businessMap/` or `backend/services/businessCatalog/` must pass the §2 SLOs at `--concurrency 100` against a real regional catalog before merge.
