# 05 · Ready-to-Paste Engineering Session Briefs

December 20, 2026 · Ready to hand off one step at a time.

Start a brief only after its prerequisites in [04-build-plan-and-step-specs.md](04-build-plan-and-step-specs.md) have merged to `dev` and any noted founder/legal gate is cleared.

---

## Standing Rules (Apply to Every Brief)

> Read `AGENTS.md` and `docs/product/business-catalog-v2/README.md` first.
>
> - Branch from `origin/dev` in your own worktree; open every PR with `--base dev`. Never push or merge to `master`.
> - Reuse existing code before rebuilding (`businessCatalog`, `businessMap`, `venues.js`, `addressRegistry`, `businessEnrichment`).
> - Migrations are strictly additive and backward compatible. Do not create any table unless the founder explicitly approved it.
> - Preserve ODbL isolation: OpenStreetMap data never enters `catalog.sqlite`, `registries.sqlite`, `businesses.parquet`, or Postgres.
> - Preserve the privacy firewall: never expose residential/home-like streets, PO boxes, individual licensees, owner/principal names, or private registry phones. Never snap a business listing onto a residential house address.
> - Never add unit tests just for coverage; update or remove existing tests broken by an intended change.
> - Verify in the real apps touched (Web browser, iOS simulator, Android emulator) against a real local backend, database, and regional catalog, and verify persistence after reload/relaunch. State plainly anything you could not verify.
> - Never commit credentials, keys, raw device tokens, operator logs, or real people's personal data.

---

## Brief 1 — Step 1: Freshness-Aware Merge Rules & Foursquare Activation

> **Goal:** Fix stale-address tie selection in `scripts/business-catalog/build.cjs` (and verify standalone Foursquare Open Source Places once `FSQ_PORTAL_TOKEN` is set).
>
> **Build against:** `docs/product/business-catalog-v2/01-architecture.md` (§2) and `04-build-plan-and-step-specs.md` (Step 1).
>
> **Owned files:** `scripts/business-catalog/build.cjs`, `scripts/business-catalog/sources/foursquare.cjs`, `.github/workflows/business-catalog.yml`.
>
> **Scope:**
> 1. Extract `sources[1].dataset AS ovt_dataset` and `sources[1].version AS ovt_version` from Overture rows.
> 2. Split `addr_prio` from display `prio`: AllThePlaces store finders (tier 40) > fresh Foursquare & non-frozen Overture (tier 30) > frozen Overture Microsoft (`version <= 2025-10-20`) & >18-month Foursquare (tier 15) > registries; break ties inside a tier by 180-day `source_date` recency bucket, then `confidence`, then `skey`.
> 3. Populate `places.source_date` from the winning `addr` row (not `max(source_date)` across merged rows).
> 4. Propagate `open_status = 'closed'` when a closed signal is at least as recent as any open place signal.
> 5. *(Step 1b, once founder adds `FSQ_PORTAL_TOKEN`)* Run a `WA,OR` build with Foursquare enabled, verify Iceberg read + memory + tie counts.
>
> **Done when:** Local `WA,OR` build confirms newer rows & AllThePlaces store-finder addresses win over stale Microsoft/Overture rows; PR CI (`DC,RI` build + rerun + `measure.cjs` + `measure-map.cjs`) is green with 0 vanished IDs.

---

## Brief 2 — Step 1.5: Worker Pool, Snapshot Push, SQLite Tuning & Load Gate

> **Goal:** Eliminate single-thread serialization, per-request `ex` cloning, and cold-swap p99 spikes before Foursquare doubles `catalog.sqlite`.
>
> **Build against:** `docs/product/business-catalog-v2/03-serving-caching-and-reliability.md` (§2, §3, §5.3, §7) and `04-build-plan-and-step-specs.md` (Step 1.5).
>
> **Owned files:** `backend/services/businessCatalog/thread.js`, `backend/services/businessCatalog/index.js`, `backend/services/businessCatalog/watcher.js`, `backend/services/businessCatalog/wordSearch.js`, `backend/services/businessMap/reads.js`, `backend/services/businessMap/readsWorker.js`, `backend/services/businessMap/exclusions.js`, `scripts/business-catalog/measure-map.cjs`.
>
> **Scope:**
> 1. Generalize `thread.js` to bounded worker pool `poolFor()` (2–4 workers for `reads.js`, 2 for `wordSearch.js`) keeping per-worker stuck termination.
> 2. Version `exclusions.current()` (`ex.version`) and push `{ type: 'sync_ex', version, ex }` only when `version` changes.
> 3. Tune SQLite PRAGMAs (`cache_size = -65536`, `mmap_size = 1073741824`, `temp_store = MEMORY`, env-overridable) and add pre-swap warmup (`cell_counts` + index probes) in `watcher.js` before `catalog.swap()`.
> 4. Add Prometheus metrics (`@prometheus-io/client`) + OpenTelemetry spans and extend `measure-map.cjs` with `--concurrency 100 --duration 30s`.
>
> **Done when:** Concurrent load test passes all §2 SLOs (`cells` p95 < 20 ms, `pins` p95 < 80 ms, `search` p95 < 100 ms, 0 timeouts) on a real `WA,OR` catalog, and a local atomic file swap shows no cold-cache latency spike.

---

## Brief 3 — Step 2: Actionable `wrong_place` Overrides + L1 Caching & `<1 s` Invalidation

> **Gate:** Confirm founder approval for `BusinessListingOverride` table (vs. columns on `BusinessListingReport`) before writing the migration.
>
> **Goal:** Make accepted `wrong_place` reports & admin overrides immediately correct unclaimed listings across map, search, card, and claim prefill—and add L0/L1 caching + `<1 s` cross-instance invalidation.
>
> **Build against:** `02-data-and-api-contracts.md` (§1.1, §3.1, §3.2) and `03-serving-caching-and-reliability.md` (§4).
>
> **Owned files:** `supabase/migrations/`, `backend/utils/singleFlight.js` (new), `backend/services/businessMap/cache.js` (new), `backend/services/businessMap/{exclusions,listing,map,search,readsWorker}.js`, `backend/services/businessClaim/enrich.js`, `backend/routes/{adminBusinessListingReports,businessListings}.js`, `docs/product/business-discovery-map/CONTRACT.md`.
>
> **Done when:** Submitting a `wrong_place` report locally for a listing, accepting it with a corrected street & coordinates (including across a geohash-6 boundary), updates the pin, search list, card address, and `"checked"` date on Web, iOS simulator, and Android emulator, survives reload/relaunch, returns `304` on revisit, and propagates between two local API processes in <1 s via Postgres `LISTEN/NOTIFY`.

---

## Brief 4 — Step 3: Read-Time OSM Storefront Fallback + Local SSD `venues.bin`

> **Goal:** Surface missing commercial storefronts from OpenStreetMap at zoom 13+ strictly at read time (ODbL-isolated), backed by a local SSD mirror of `venues.bin` instead of live GitHub Releases HTTPS fetches.
>
> **Build against:** `01-architecture.md` (§3, §4), `02-data-and-api-contracts.md` (§1.2, §3.3), and `03-serving-caching-and-reliability.md` (§5.2, §6).
>
> **Owned files:** `supabase/migrations/` (widen `BusinessListingReport` ID CHECK), `.github/workflows/places-index.yml`, `backend/services/businessCatalog/watcher.js`, `backend/services/plans/placesIndex.js`, `backend/services/businessMap/osmFallback.js` (new), `backend/services/businessMap/{map,search,listing,exclusions}.js`, `backend/routes/businessListings.js`, `docs/product/business-discovery-map/CONTRACT.md`.
>
> **Done when:** OSM-only commercial cafes/shops appear cleanly on Web, iOS, and Android at zoom 13+ with zero duplicates against Overture pins, card/hours/Claim/Report all work for `osm:*` IDs, local SSD range reads take <1 ms, and simulating an OSM stall fails open within 100 ms with zero map errors.

---

## Brief 5 — Step 4: Build-Time Address Registry (NAD) Validation & Bad-Pin Deduplication

> **Goal:** Validate catalog place addresses against Pantopus's compact per-state Address Registry during monthly builds, snapping drifted pins on exact matches, collapsing ghost duplicates, and flagging non-existent streets without ever snapping to residential houses.
>
> **Build against:** `02-data-and-api-contracts.md` (§2.1–§2.3) and `04-build-plan-and-step-specs.md` (Step 4).
>
> **Owned files:** `scripts/property-index/build-registry.cjs`, `scripts/business-catalog/lib/validateAddresses.cjs` (new), `scripts/business-catalog/{build,lib/sqlite}.cjs`, `.github/workflows/business-catalog.yml`.
>
> **Done when:** `WA,OR` build collapses bad-pin duplicates, snaps verified drifted pins, flags unverified streets into `flagged_addresses.parquet`, stays inside GitHub runner RAM/disk limits, and passes a 50-row hand audit with 0 wrong snaps.

---

## Brief 6 — Step 5: Pin Verified Commercial Storefronts from Public Permits & Inspections

> **Gate:** Founder legal sign-off, recorded in `backend/config/publicRecordSources.js`. Given December 21; the step is built.
>
> **Goal:** Promote newly permitted commercial storefronts (food inspections, liquor licences, USDA SNAP, banks, commercial retail permits) to map pins using the 5-gate Commercial Storefront Firewall.
>
> **Build against:** `01-architecture.md` (§3), `04-build-plan-and-step-specs.md` (Step 5), and `docs/product/business-graph/08-coverage-survey-waves-2-4.md`.
>
> **Done when:** 50-row hand audit of promoted pins confirms 0 residential homes, 0 individuals, and 0 exposed registry phones; verified on Web, iOS, and Android.

---

## Brief 7 — Step 6: Community Loop ("Add a Missing Business" + Wave 4 Prompts)

> **Gate:** Confirm founder approval for `BusinessListingSubmission` table and Wave 4 prompt placements.
>
> **Goal:** Ship verified-neighbor storefront submission with hard residential-address blocking + admin approval queue (6a), followed by Wave 4 post-Gig / Pay-a-person / shareable claim-link triggers (6b).
>
> **Build against:** `02-data-and-api-contracts.md` (§1.3, §3.4) and `04-build-plan-and-step-specs.md` (Step 6).
>
> **Done when:** Verified across Web, iOS simulator, and Android emulator: residential home submissions are rejected (`422 residential_address`), approved commercial submissions render within 1 s, persist across reload, and claim cleanly; existing tab bars and working screen layouts remain unchanged.

---

## Brief 8 — Step 7: Website Verification (`schema.org` JSON-LD) for Stale / Flagged Listings

> **Gate:** Step 7a (Web Data Commons bulk join) can proceed once terms are verified; **Step 7b (targeted polite fetcher)** requires founder lawyer sign-off first. Given December 21; the step is built.
>
> **Goal:** Automatically verify and repair stale single-source listings (such as Overture's frozen Microsoft records) from published `schema.org/LocalBusiness` structured data, reusing `backend/services/businessEnrichment/index.js` Stage 1 (zero LLM calls) with strict NAD + 5 km / same-city guards.
>
> **Build against:** `04-build-plan-and-step-specs.md` (Step 7).
>
> **Done when:** 100-row hand audit on WA/OR flagged listings hits >=98% precision with 0 corporate-HQ overwrites and 100% `robots.txt` compliance.
