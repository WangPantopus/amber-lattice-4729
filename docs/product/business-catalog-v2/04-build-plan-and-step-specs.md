# 04 · Build Plan & Step-by-Step Execution Specs

We ship this program **one step at a time**. Every step is one small, self-contained PR branched from `origin/dev` targeting `--base dev`, verified against a real local backend, database, regional catalog, and apps before merging.

---

## Parallelization & Dependency Map

```mermaid
flowchart LR
  S1["Step 1<br/>Freshness Merge + Foursquare<br/>(1–1.5d)"] --> S15["Step 1.5<br/>Worker Pool, Warmup, Metrics,<br/>100 GB Volume (2–3d)"]
  S15 --> S2["Step 2<br/>wrong_place Overrides +<br/>L1 Cache & LISTEN/NOTIFY (2.5–3.5d)"]
  S15 --> S3["Step 3<br/>Read-Time OSM Fallback +<br/>Local SSD venues.bin (3–4d)"]
  S1 --> S4["Step 4<br/>Build-Time NAD Validation &<br/>Bad-Pin Dedupe (3–5d)"]
  S4 --> S5["Step 5<br/>Commercial Permit Pins<br/>(4–6d)"]
  S2 --> S6["Step 6<br/>Community Submissions &<br/>Wave 4 Prompts (4–6d + 3–4d)"]
  S4 --> S7["Step 7<br/>Website JSON-LD Verification<br/>(7a WDC 3–5d / 7b Bot 5–8d)"]
  S5 & S6 & S7 -. "Only if gaps remain" .-> S8["Step 8<br/>Commercial POI Benchmark"]
```

- **Ready today with zero blockers:** Step 1 (`build.cjs` merge fix), Step 1.5 (code; volume resize before Foursquare national publish), Step 3 (OSM fallback + local SSD mirror), Step 4 (NAD validation).
- **Needs founder table approval:** Step 2 (`BusinessListingOverride` vs. columns on `BusinessListingReport`), Step 6a (`BusinessListingSubmission`).
- **Needs founder secret/infra action:** `FSQ_PORTAL_TOKEN` (Step 1b), 100 GB gp3 volume resize (Step 1.5), `PROPERTY_INDEX_BUCKET` read access in catalog workflow (Step 4; in place since December 22: the job uses GitHub's `property-index` environment on `master`).
- **Legal sign-off:** given by the founder on December 21 for Step 5 (unclaimed commercial registry pins + no-label feeds) and Step 7b (automated polite website verifier outside claim flow). Both are built; [06-handoff-and-status.md](06-handoff-and-status.md) says how each turned out.

---

## Step 1 — Freshness-Aware Merge Rules & Foursquare Activation

- **Effort:** 0.5–1 day (`build.cjs` fix) + 0.5 day (Foursquare live verification once `FSQ_PORTAL_TOKEN` is set).
- **Files:** `scripts/business-catalog/build.cjs`, `scripts/business-catalog/sources/foursquare.cjs`, `.github/workflows/business-catalog.yml`.
- **Implementation spec:**
  1. In `build.cjs` `src` SELECT for Overture, extract `sources[1].dataset AS ovt_dataset` and `sources[1].version AS ovt_version`.
  2. Split priority into **display priority** (`prio`, existing) and **address priority** (`addr_prio`):
     - Tier `40`: `alltheplaces` with valid house-numbered street & lat/lng (direct weekly brand store finder).
     - Tier `30`: `foursquare` (refreshed within 18 months) and non-frozen `overture` (`NOT (ovt_dataset = 'Microsoft' AND ovt_version <= '2025-10-20')`).
     - Tier `15`: frozen Overture `Microsoft` (`ovt_version <= '2025-10-20'`) and Foursquare rows >18 months old.
     - Tier `2..8`: registries (never override place listing `addr` unless Step 5 promotes them).
     - Within tier: rank by **recency bucket** (`CAST(floor(date_diff('day', DATE '2000-01-01', coalesce(source_date, DATE '2015-01-01')) / 180) AS INTEGER)` so a >6-month fresher record cleanly beats an older record without thrashing on monthly export stamps), then `confidence`, then `skey`.
  3. Carry `arg_max(r.source_date, addr_prio)` as the winning `source_date` (fallback to `max(r.source_date)` only when NULL) so the card's `"checked <Month Year>"` honestly reflects the address's age.
  4. Closed-status precedence: if any tied place row has `open_status = 'closed'` with `source_date >=` the newest open place row's `source_date`, set `open_status = 'closed'`.
  5. **Step 1b (Foursquare):** Once `FSQ_PORTAL_TOKEN` is configured, test `scripts/business-catalog/sources/foursquare.cjs` on `--states WA,OR`, verify DuckDB Iceberg query (`fsq.datasets.places_os`), memory usage, tie rates, and report counts. Note: the first national build with Foursquare will move total rows >5%, requiring one reviewed `--accept-changes` publish.
- **Done when:**
  - Local `WA,OR` build flips previously wrong older-beats-newer WA conflicts (e.g., 2008–2015 Microsoft rows no longer beat 2026 rows; AllThePlaces chains keep their store-finder address).
  - PR CI job (`DC,RI` rebuild + `measure.cjs` + `measure-map.cjs`) passes green with 0 vanished IDs on rerun.

---

## Step 1.5 — Concurrency Pool, Snapshot Push, SQLite Tuning & Load Gate

- **Effort:** 2–3 days.
- **Files:** `backend/services/businessCatalog/thread.js`, `backend/services/businessCatalog/index.js`, `backend/services/businessCatalog/watcher.js`, `backend/services/businessCatalog/wordSearch.js`, `backend/services/businessMap/reads.js`, `backend/services/businessMap/readsWorker.js`, `backend/services/businessMap/exclusions.js`, `scripts/business-catalog/measure-map.cjs`.
- **Implementation spec:**
  1. Upgrade `thread.js` to bounded worker pool `poolFor(script, { name, size, mostWaiting })` with per-worker stuck termination (`reads.js`: 2–4 workers; `wordSearch.js`: 2 workers).
  2. Add monotonic `ex.version` in `exclusions.js` and send `{ type: 'sync_ex', version, ex }` to workers only on version change (eliminates per-request structured cloning).
  3. Tune SQLite PRAGMAs (`cache_size = -65536`, `mmap_size = 1073741824`, `temp_store = MEMORY`, env-overridable) and add pre-swap page-cache warmup in `watcher.js` (`cell_counts` full scan + B-tree index probes before `catalog.swap()`).
  4. Export Prometheus metrics (`@prometheus-io/client`) + OpenTelemetry spans (`@opentelemetry/api`) per [03-serving-caching-and-reliability.md §7](03-serving-caching-and-reliability.md#7-observability--load-test-merge-gate).
  5. Extend `measure-map.cjs` with `--concurrency 100 --duration 30s` load benchmark.
  6. **Founder infra step (before Foursquare national publish):** resize `/var/lib/pantopus/business-catalog` EBS volume to 100 GB gp3.
- **Done when:**
  - `measure-map.cjs --concurrency 100` hits §2 SLOs (`cells` p95 < 20 ms, `pins` p95 < 80 ms, `search` p95 < 100 ms, 0 timeouts) on a real `WA,OR` catalog.
  - Pre-swap warmup verified locally with a file swap (zero post-swap latency spike).

---

## Step 2 — Actionable `wrong_place` Overrides + L1 Caching & `<1 s` Invalidation

- **Effort:** 2.5–3.5 days (backend + migration + caching + real-app check); +1 day for optional web admin review UI.
- **Files:** 1 additive Supabase migration (`BusinessListingOverride`), `backend/utils/singleFlight.js`, `backend/services/businessMap/cache.js`, `backend/services/businessMap/exclusions.js`, `backend/services/businessMap/listing.js`, `backend/services/businessMap/map.js`, `backend/services/businessMap/search.js`, `backend/services/businessClaim/enrich.js`, `backend/routes/adminBusinessListingReports.js`, `backend/routes/businessListings.js`.
- **Implementation spec:**
  1. Apply migration from [02-data-and-api-contracts.md §1.1](02-data-and-api-contracts.md#11-step-2-unclaimed-listing-overrides-businesslistingoverride).
  2. Load overrides in `exclusions.js` (resolving IDs through `catalog.resolveIds()`), index by `geohash5` inside `readsWorker.js` (`overridesByCell5`), and apply overlays in `listing.js`, `map.js` (including cross-geohash pin movement + bubble count adjustment), `search.js`, and `businessClaim/enrich.js`.
  3. Add `override` support to `POST /api/admin/business-listing-reports/:reportId/accept` (auto-geocoding via `addressRegistry.lookupQuickly()` when `lat`/`lng` omitted) plus `GET/PUT/DELETE /api/admin/business-listing-overrides/:pantopusId`.
  4. Implement `singleFlight.js` + `businessMap/cache.js` L1 bounded LRU (`card`, `cells`, geohash-5 `pins` with dynamic `open_now`) + HTTP `ETag`/`Cache-Control` + Postgres `LISTEN/NOTIFY` cross-instance invalidation ([03-serving-caching-and-reliability.md §4](03-serving-caching-and-reliability.md#4-multi-tier-caching--request-coalescing)).
- **Done when:**
  - Locally report `wrong_place` on `Northside by Pulte Homes` → accept with `4011 W 4th St, Washougal, WA 98671` → verify updated street, pin, distance, and `"checked"` date on **Web, iOS simulator, and Android emulator**, after reload/relaunch, and across a cross-geohash pin move.
  - Verify `304 Not Modified` on card revisit and <1 s propagation across two local API processes via `LISTEN/NOTIFY`.

---

## Step 3 — Read-Time OpenStreetMap Storefront Fallback + Local SSD `venues.bin`

- **Effort:** 3–4 days.
- **Files:** 1 additive migration (widen `BusinessListingReport` ID CHECK), `.github/workflows/places-index.yml` (mirror `venues` to `BUSINESS_CATALOG_BUCKET`), `backend/services/businessCatalog/watcher.js` (sync local `venues.bin`), `backend/services/plans/placesIndex.js` (local SSD `FileHandle.read()`), new `backend/services/businessMap/osmFallback.js`, hooks in `map.js`, `search.js`, `listing.js`, `businessListings.js`.
- **Implementation spec:**
  1. Mirror `venues-manifest.json` + `venues-<date>.bin.gz` to private S3 and sync to local SSD in `watcher.js`; update `placesIndex.js` to read local SSD (<0.5 ms) with HTTPS fallback.
  2. Build `osmFallback.js`: filter `venuesIndex` elements strictly to commercial storefront tags via `groups.js`, dedupe against catalog + Pantopus markers within 120 m (`namesAgree`) or normalized street match, enforce a **100 ms** timeout + 2-minute circuit breaker.
  3. Wire into `map.js` (`pins` mode, `zoom >= 13`) and `search.js`, return `osm:n<id>` / `osm:w<id>` / `osm:r<id>` pins, support `GET /listings/osm:<ref>` and `POST /listings/osm:<ref>/reports`, and update attribution string.
  4. Verify zero OSM bytes are ever written to `catalog.sqlite` or Postgres.
- **Done when:**
  - Verified on Web, iOS simulator, and Android emulator in Washougal/Camas & Portland: OSM-only cafes/shops appear as pins at zoom 13+, zero duplicates with existing Overture pins, card + hours + Claim handoff (`enrich.js`) + Report all work, and forced OSM timeout degrades cleanly in <=100 ms with zero map errors.

---

## Step 4 — Build-Time Address Registry (NAD) Validation & Bad-Pin Deduplication

- **Effort:** 3–5 days.
- **Files:** `scripts/property-index/build-registry.cjs`, new `scripts/business-catalog/lib/validateAddresses.cjs`, `scripts/business-catalog/build.cjs`, `scripts/business-catalog/lib/sqlite.cjs`, `.github/workflows/business-catalog.yml`.
- **Implementation spec:**
  1. Export compact per-state Parquet (`index/registry-compact/<STATE>.parquet`, schema in [02-data-and-api-contracts.md §2.2](02-data-and-api-contracts.md#22-compact-address-registry-parquet-step-4)) during Address Registry builds.
  2. In `build.cjs`, stream state-by-state DuckDB joins against `registry-compact/<STATE>.parquet` (<2 GB RAM):
     - Exact `(zip5, house_num, street_norm)` match + pin within 250 m → `address_status = 'verified'`.
     - Exact match + pin >250 m off → snap `(lat, lng)` to registry rooftop/structure point, set `address_status = 'pin_corrected'`, re-check ties so bad-pin duplicates collapse.
     - The registry says the address is a home → never move the pin there; beyond 250 m it stays `unverified_street`.
     - An address in another ZIP counts only at the pin, and only when the pin is in or near the ZIP or town the listing names.
     - The registry has a few points in the wrong place. A pin already among the nearest numbers of its own street isn't moved more than 600 m, and a point over 1 km from three or more of those numbers isn't used.
     - No match → set `address_status = 'unverified_street'`, down-rank in `addr_prio` & `scoreOf()`, **never auto-replace street with nearest residential house**, emit to `flagged_addresses.parquet`.
- **Done when:**
  - `WA,OR` build collapses bad-pin duplicates (e.g., Washougal Foursquare Safeway), snaps drifted pins (e.g., Penske Truck Rental), flags `Northside by Pulte Homes` as `unverified_street` without snapping to a neighbor's house, and passes a 50-row hand audit with 0 wrong snaps.
  - Runner disk/RAM stays well inside 30 GB / 10 GB limits.

---

## Step 5 — Pin Verified Commercial Storefronts from Public Permits & Inspections

- **Effort:** 4–6 days for the firewall + initial feeds; +1–2 days per additional metro batch.
- **Gate:** Founder legal sign-off on publishing unclaimed commercial registry pins + no-label open-data feeds. Given December 21.
- **Files:** `backend/config/publicRecordSources.js`, `scripts/business-catalog/sources/registries.cjs`, `scripts/business-catalog/build.cjs`, new metro food-permit readers (starting with Clark County WA & Multnomah/OR), `backend/services/businessMap/listing.js`.
- **Implementation spec:**
  1. Add `publishable_pin: true` allowlist in `publicRecordSources.js` (food inspections, liquor/restaurant licences, USDA SNAP, FDIC/NCUA, commercial retail sales-tax permits only).
  2. Enforce all 5 gates of the Commercial Storefront Firewall ([01-architecture.md §3](01-architecture.md#3-licensing--privacy-boundaries-matrix)): allowlisted source, not individual/home-like/PO box, verified rooftop/structure geocode via Address Registry (or source lat/lng), non-residential land use, and runtime check excluding any Pantopus `Home` `address_hash`.
  3. Keep `phone_is_registry = 1` masked; display official source label & check date on card.
- **Done when:**
  - 50-row hand check of promoted pins shows **0 residential homes, 0 individuals, 0 exposed registry phones**.
  - Verified on Web, iOS, and Android in Washougal/Camas & Seattle.

---

## Step 6 — Community Loop ("Add a Missing Business" + Wave 4 Owner Prompts)

- **Effort:** 4–6 days (Step 6a: neighbor submissions) + 3–4 days (Step 6b: Wave 4 prompts).
- **Gate:** Founder approval on `BusinessListingSubmission` table and Wave 4 prompt placements.
- **Files:** 1 additive migration, `backend/routes/businessListings.js`, `backend/routes/adminBusinessListingReports.js` (or sibling submissions admin route), `backend/services/businessMap/` (`exclusions.js`, `map.js`, `search.js`, `listing.js`), lightweight submission sheet/modal on Web, iOS, and Android.
- **Implementation spec:**
  - **6a:** Implement `POST /api/businesses/listings/submissions` with live Address Registry + Pantopus `Home` residential blocking, 100 m duplicate check, admin approve/reject queue, and `biz_sub_*` rendering via the Step 2 read-time overlay. Keep existing map/tab layouts untouched (subtle *"Suggest a missing business"* link at end of search/list).
  - **6b:** Ship Wave 4 sole-proprietor prompts from `08-coverage-survey-waves-2-4.md` (post-Gig 60-second page prompt, 2+ Pay-a-person prompt, customer shareable claim link — Option A, $0 SMS / zero TCPA risk).
- **Done when:**
  - End-to-end test on Web, iOS simulator, and Android emulator: residential home submission rejected with clear error; valid commercial storefront submitted → approved by admin → appears live on map, search, and card within 1 second → persists across reload → claimable via standard claim flow.

---

## Step 7 — Website Verification (`schema.org` JSON-LD) for Stale / Flagged Listings

- **Effort:** 3–5 days (Step 7a: Web Data Commons bulk join) / 5–8 days (Step 7b: targeted polite verifier).
- **Gate:** Step 7b requires lawyer sign-off ([07-data-design.md](../business-graph/07-data-design.md)). Given December 21.
- **Files:** New `scripts/business-catalog/sources/wdc.cjs` (7a), new `backend/jobs/verifyFlaggedListings.js` reusing `backend/services/businessEnrichment/index.js` Stage 1 (`safeFetch.js`, `robots.js`, `jsonLd.js`, **no LLM calls**) (7b).
- **Implementation spec:**
  - **7a:** Match WDC `LocalBusiness` JSON-LD extracts by domain/URL in `build.cjs` for stale/unverified listings only; enforce NAD existence + same-state + <=5 km (or same-city/zip3) guard so corporate HQs never overwrite local branches.
  - **7b:** Process `flagged_addresses.parquet` (frozen Microsoft + Step 4 `unverified_street` rows in active markets) at polite per-host rates, strictly respecting `robots.txt` (`PantopusBot/1.0`) and `If-Modified-Since`. Write verified corrections to `BusinessListingOverride` (`source = 'website_verified'`) initially behind admin approval until a 100-row hand check hits >=98% precision.
- **Done when:**
  - Confirmed on Washougal/WA flagged sample (including `Northside by Pulte Homes` where `pulte.com` serves structured address data) with >=98% precision on 100-row hand check and 0 corporate-HQ overwrites.

---

## Step 8 (Optional Checkpoint) — Commercial POI Dataset Benchmark

Only execute if Steps 1–7 still leave unacceptable coverage gaps in expansion metros before community/claim volume matures:
- Benchmark **Foursquare Commercial Places**, **Data Axle**, **SafeGraph**, or **TomTom** (storage-permitted commercial licences only) on a sample state using `scripts/business-catalog/measure.cjs` against the Census yardstick. Present cost-vs-gain report to the founder before any spend.
