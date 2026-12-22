# Business Catalog v2: Accuracy, Coverage & High-Performance Serving

December 22, 2026 · **Status: Steps 1 to 7 are built and merged on `dev`; Step 8 stays a decision for later. Nothing of it is in production yet: [06-handoff-and-status.md](06-handoff-and-status.md) has every PR and the founder's steps.**

This folder defines the next phase of Pantopus's business catalog and business discovery map: eliminating stale or displaced addresses, surpassing Uber / Uber Eats and other open map providers on local business breadth and freshness, and re-engineering the serving/caching layer for low latency, high efficiency, high availability, and horizontal scalability.

It builds directly on:
- [The business discovery map plan & contract](../business-discovery-map/CONTRACT.md)
- [The business graph data design](../business-graph/07-data-design.md)
- [Business coverage survey (Waves 2–4)](../business-graph/08-coverage-survey-waves-2-4.md)
- [Fast business onboarding contract](../fast-business-onboarding/CONTRACT.md)

---

## Read in this order

| Document | What it covers |
| --- | --- |
| [01-architecture.md](01-architecture.md) | End-to-end architecture (build pipeline + read-time overlay + ODbL-isolated OSM layer), data precedence rules, privacy & licensing boundaries, ID space & alias durability |
| [02-data-and-api-contracts.md](02-data-and-api-contracts.md) | Additive Postgres schemas (`BusinessListingOverride`, `BusinessListingSubmission`, widened report IDs), additive `catalog.sqlite` & Address Registry Parquet shapes, and exact REST API contracts |
| [03-serving-caching-and-reliability.md](03-serving-caching-and-reliability.md) | Concrete performance SLOs, worker-pool concurrency, versioned snapshot push, L0/L1/L2 caching + single-flight coalescing, local SSD mirror for OSM, 100 GB swap sizing, fail-open matrix, observability & load-test merge gate |
| [04-build-plan-and-step-specs.md](04-build-plan-and-step-specs.md) | Step-by-step execution playbook (Steps 1 through 8 + Step 1.5), PR boundaries, exact files touched, algorithmic rules, edge cases, effort estimates, and "Done When" verification checklists |
| [05-session-briefs.md](05-session-briefs.md) | Ready-to-paste kickoff briefs for engineers / parallel sessions, one per step, with standing rules, file ownership, and acceptance gates |
| [06-handoff-and-status.md](06-handoff-and-status.md) | Every merged PR, what was checked and how, the founder's steps, and what is left for later |

---

## Measured baseline findings (December 20, 2026)

All recommendations in this folder are grounded in live measurements of Overture Maps (`2026-10-21.0`, `2026-11-18.0`, and `2026-12-16.0`), the US DOT National Address Database (NAD), and an audit of Pantopus's current build and serving code.

### 1. Why addresses drift from Google & other live directories
- **Microsoft's Places feed inside Overture has been frozen since October 2025:** Even in Overture `2026-12-16.0`, 100% of Microsoft-sourced US records carry `version: "2025-10-20"` (newest `update_time`: `2025-10-06`; median update time: Sep 2024 nationwide across **2.54M US places / 13.8% of Overture**, May 2024 in Washougal/Camas, Oct 2023 in Seattle). Example: *Northside by Pulte Homes* (`be3b0857-c152-4beb-85c5-71d4952522a1`) still carries its pre-plat street `29403 SE 23rd St` (`update_time: 2025-07-10`), while the current sales office (`4011 W 4th St`) sits 59 m away in NAD.
- **Overture source regressions & unverified pins:** Between `2026-11-18.0` and `2026-12-16.0`, *Toll Brothers at Northside* flipped from a Nov 2026 Meta record (`610 W Y St`) back to a Jul 2025 frozen Microsoft record (`305 W Fir Lp`). In Washougal (`98671`, `2026-12-16.0`), **40 of 655 (~6.1%)** open Overture places with house numbers either do not exist in NAD or have pins >250 m from their stated address (Foursquare 9.4%, Meta 7.2%, Microsoft 6.2%, BrightQuery 2.5%, AllThePlaces 0%).
- **Our own merge logic ignores `source_date`:** `scripts/business-catalog/build.cjs` ranks tied rows strictly by static source tier (`overture: 30 > foursquare: 20 > alltheplaces: 10`) + `confidence`. Weekly brand store-finder addresses (AllThePlaces) always lose to older Overture rows, and in Washington (`2026-10-21.0`) **472 of 1,670 (~28%)** tied same-phone/different-street pairs pick an older row with higher confidence over a newer row. Worse, `max(r.source_date)` hides that staleness in the UI.
- **`wrong_place` reports are currently a no-op:** `backend/services/businessMap/exclusions.js` hides `closed`, `not_a_business`, `duplicate`, and `remove_my_listing`, but accepting a `wrong_place` report changes nothing.

### 2. Why Uber / Uber Eats shows storefronts missing from Pantopus's map
- Uber layers direct merchant/POS onboarding (Toast, Square, Clover) + virtual brands + TomTom + Foursquare + Overture + driver telemetry.
- Pantopus already has or coded **three high-leverage $0 sources** that are not yet reaching the business map:
  1. **Standalone Foursquare Open Source Places (~15–20M US POIs, Apache 2.0):** Reader already exists (`scripts/business-catalog/sources/foursquare.cjs`), waiting on `FSQ_PORTAL_TOKEN` (Overture only carries 1.1M US Foursquare rows).
  2. **OpenStreetMap commercial venues:** Monthly US index already exists (`backend/services/geo/venues.js`), currently used only for `osmHours` on existing pins.
  3. **50+ daily/weekly public permit & inspection feeds:** Food inspections, liquor licences, USDA SNAP (200k+ markets with lat/lng), FDIC banks, and retail sales-tax permits catch new openings on day 1, but all registry-only rows are currently held off the map (`lat = NULL`).

### 3. Seven serving, caching & reliability bottlenecks audited in today's backend
1. Single-threaded map/search worker (`reads.js` / `thread.js`, `mostWaiting: 24`) caps dense viewport throughput at ~15–30 req/s.
2. Full `ex` Maps/Sets are structured-cloned via `postMessage` on **every** map/search request (`reads.js`).
3. Zero L1/HTTP caching or in-flight request coalescing on map tiles, bubbles, or listing cards.
4. OSM `venues.bin` fetches live HTTPS byte ranges from **GitHub Releases** on cache miss (`placesIndex.js`) — a latency & availability SPOF.
5. Undersized SQLite cache (`16 MB`, `mmap 256 MB`) and un-warmed cold page cache on monthly file swaps.
6. The 30 GB planned for the API server's catalog volume cannot hold 2× atomic swap copies once Foursquare grows `catalog.sqlite` to ~16–22 GB. (Production has had 80 GB since December 9: enough for one change at a time, about 60 GB then.)
7. `exclusions.invalidate()` is process-local only (up to 60 s drift across instances).

---

## Roadmap at a glance

| Step | Deliverable | Status on `dev` | Blocker / Next Action |
| --- | --- | --- | --- |
| **Step 1** | Freshness-aware merge rules (`build.cjs`) + Foursquare OS Places activation | **Code merged (`#6415`)** | Founder decides about Foursquare's old entries first ([06](06-handoff-and-status.md), end of section 4), then adds the free `FSQ_PORTAL_TOKEN` secret & triggers catalog publish on `master`. |
| **Step 1.5** | Worker pool, versioned `ex` snapshot push, SQLite tuning, pre-swap warmup, Prometheus metrics, load-test gate, 100 GB gp3 volume | **Code merged (`#6423`)**, optional shared cache (`#6616`) | Production's 80 GB volume holds one change at a time even with Foursquare; 100 GB would leave room for a second build within a day. The shared cache waits for a second API server. |
| **Step 2** | Actionable `wrong_place` overrides + L1 LRU / `singleFlight` / Postgres `LISTEN/NOTIFY` invalidation + HTTP `ETag` | **Merged (`#6432`)**, admin pages (`#6473`) | None. Reports, suggestions and corrections are answered at `/app/admin/listings`. |
| **Step 3** | Read-time OSM storefront fallback layer + local SSD/S3 mirror for `venues.bin` (off GitHub Releases) | **Merged (`#6433`)** | Run `places-index.yml` (`publish: true`) on `master` after promotion to seed S3 mirror. |
| **Step 4** | Build-time Address Registry (NAD) validation, bad-pin snapping & ghost-duplicate collapsing | **Merged (`#6434`, `#6485`)** | The address registry's first run from `master` after the promotion writes its files (monthly on the 24th, or by hand). Its settings are there, for `master` only (`#6872`). |
| **Step 5** | Pin verified commercial storefronts from public permits & inspections (with 5-gate privacy firewall) | **Merged (`#6568`)** | Legal sign-off given December 21. Needs Step 4's files: a permit is pinned only where the address registry places it. |
| **Step 6** | Community loop: neighbor "Add a missing business" (`#6438`) + Wave 4 sole-proprietor conversion prompts (`#6440`) | **Merged (`#6438`, `#6440`)**; a claimed business refreshes its file from its website (6c: `#6610`, phones `#6845`) | Square and Toast sync needs a developer account and an agreement with each. |
| **Step 7** | Website `schema.org` JSON-LD verification (7a: WDC bulk join; 7b: targeted polite fetcher reusing `businessEnrichment`) | **7a merged (`#6435`)**, **7b merged (#6771)** | 7a: set `WDC_PARQUET_S3_URI`. 7b: none; lawyer sign-off given December 21, runs every night for WA and OR. |
| **Step 8** | Optional commercial POI benchmark (Foursquare Commercial / Data Axle / SafeGraph / TomTom) | **Deferred decision gate** | Re-benchmark only after Steps 1–7a (+ Step 5) are live in target metros; requires spend approval. |

---

## Non-negotiable invariants

1. **ODbL isolation:** OpenStreetMap data never enters `catalog.sqlite`, `registries.sqlite`, `businesses.parquet`, or Postgres. It is served strictly at read time from the separate `venues.bin` index.
2. **Privacy firewall:** Home-based businesses (`home_like`), PO boxes, individual licensees (`is_individual`), owner/principal names, private registry phones, and Pantopus residential `Home` addresses are never published as map pins or public streets. Never blindly reverse-geocode a listing onto the nearest residential NAD address.
3. **Zero pay-to-rank:** Ranking is determined solely by distance, data verification/completeness, and verified Pantopus activity—never payment.
4. **Source provenance:** Every displayed address and official fact shows its source and honest check date (the date of the record that actually supplied the displayed address, not `max()` across merged rows).
5. **No prohibited commercial scraping:** Google Places and Yelp remain strictly forbidden.
6. **Backward compatibility & staging first:** All database migrations and SQLite columns are strictly additive; all PRs branch from `origin/dev` and target `--base dev`. Only the founder promotes `dev` → `master`, sets secrets, resizes hosted volumes, or enables production flags.
