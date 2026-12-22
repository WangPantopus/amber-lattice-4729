# Business Catalog v2: Handoff & Live Status

December 21, 2026 · **Status: All non-gated engineering steps (Steps 1, 1.5, 2, 3, 4, 6a, 6b, 7a + master docs) are merged to `dev`.**

This document captures the exact state of Business Catalog v2 so the founder or a new engineering session can resume cleanly without rediscovering history.

---

## 1. Documentation & Specs Committed on `dev`

Every plan, architecture spec, data/API contract, serving/caching/reliability design, step-by-step build spec, and session kickoff brief lives in this folder on `dev`:

| Document | Purpose |
| --- | --- |
| [README.md](README.md) | Executive summary, measured Overture/NAD/serving baseline findings, roadmap table, non-negotiable invariants |
| [01-architecture.md](01-architecture.md) | End-to-end architecture (monthly build pipeline + read-time overlay + ODbL-isolated OSM layer), precedence rules, privacy & licensing boundaries, ID space |
| [02-data-and-api-contracts.md](02-data-and-api-contracts.md) | Additive Postgres schemas (`BusinessListingOverride`, `BusinessListingSubmission`, widened report IDs), additive `catalog.sqlite` & compact Address Registry shapes, REST API contracts |
| [03-serving-caching-and-reliability.md](03-serving-caching-and-reliability.md) | Concrete p50/p95/p99 latency SLOs, worker-pool concurrency, versioned `ex` snapshot push, L0/L1/L2 caching + single-flight coalescing, local SSD `venues.bin` mirror, 100 GB swap sizing, fail-open matrix, Prometheus metrics & load-test gate |
| [04-build-plan-and-step-specs.md](04-build-plan-and-step-specs.md) | Step-by-step implementation specs (Steps 1 through 8 + Step 1.5), file manifests, algorithmic rules, edge cases, verification gates |
| [05-session-briefs.md](05-session-briefs.md) | Ready-to-paste per-step kickoff briefs for engineers / parallel sessions |
| [06-handoff-and-status.md](06-handoff-and-status.md) | This file — live merged-PR ledger, founder rollout checklist, remaining gated tracks (Step 5, Step 7b, Step 8, real-app E2E & admin UI polish), and next-session kickoff prompt |

Related background docs already in the repository:
- [docs/product/business-discovery-map/CONTRACT.md](../business-discovery-map/CONTRACT.md)
- [docs/product/business-graph/07-data-design.md](../business-graph/07-data-design.md)
- [docs/product/business-graph/08-coverage-survey-waves-2-4.md](../business-graph/08-coverage-survey-waves-2-4.md)
- [docs/product/fast-business-onboarding/CONTRACT.md](../fast-business-onboarding/CONTRACT.md)

---

## 2. Completed & Merged PRs on `dev` (9 PRs)

All 9 PRs below were verified locally and passed CI before squash-merging into `dev`. **None of these have been promoted to `master` yet** (`origin/master` is at `ed9eae3da9`; only the founder promotes `dev` -> `master` via a merge commit).

| Step | PR | Merge Commit on `dev` | What Shipped |
| --- | --- | --- | --- |
| **Master Docs** | `#6285` | `13a5d9d955` | Full `docs/product/business-catalog-v2/` architecture, contracts, serving/caching spec, build plan, and session briefs |
| **Step 1** | `#6415` | `11826882c0` | Freshness-aware merge rules in `scripts/business-catalog/build.cjs` (AllThePlaces weekly store-finders and fresher Overture rows beat older higher-confidence rows; honest `source_date` matching the winning address row) |
| **Step 1.5** | `#6423` | `9b7f76c02e` | Multi-worker SQLite read pool (`BUSINESS_CATALOG_WORKERS`), versioned `ex` snapshot push (zero per-request structured-clone overhead), SQLite cache/mmap tuning (`BUSINESS_CATALOG_CACHE_KB`, `BUSINESS_CATALOG_MMAP_BYTES`), pre-swap page-cache warmup, Prometheus metrics, and `measure-map.cjs --slo` load gate |
| **Step 2** | `#6432` | `fe3c4c3533` | Actionable `wrong_place` overrides (`BusinessListingOverride` additive migration + admin override API + read-time coordinate/address overlay across pins, bubbles, search, and cards), bounded L1 LRU cache, `singleFlight` coalescing, HTTP `ETag`/`Cache-Control`, and `<1 s` cross-instance invalidation via Postgres `LISTEN/NOTIFY` (`sync_changed`) |
| **Step 3** | `#6433` | `4fb0aa483b` | Read-time ODbL-isolated OSM storefront fallback (`osmFallback.js`, `osm_*` IDs, `OSM_FALLBACK_ENABLED`, `OSM_FALLBACK_TIMEOUT_MS`), claim/report support for `osm_*` IDs (`20261221020000_business_listing_report_osm_ids.sql`), S3 mirror step in `.github/workflows/places-index.yml` (`scripts/places/mirror-venues-s3.cjs`), and local SSD mirror sync in `watcher.js` (removes GitHub Releases runtime SPOF) |
| **Step 4** | `#6434` | `94389cf4a2` | Compact Address Registry Parquet export (`scripts/property-index/lib/exportCompact.cjs`) and build-time NAD address validation & bad-pin dedup (`scripts/business-catalog/lib/validateAddresses.cjs`, `nad_status` column in `catalog.sqlite`, de-ranking invalid/displaced rows without ever snapping to residential addresses) |
| **Step 7a** | `#6435` | `4a532bc6ab` | Web Data Commons `schema.org/LocalBusiness` streaming N-Quads -> US ZSTD Parquet builder (`scripts/business-catalog/sources/wdc.cjs`) and 5-gate anti-HQ stale-address repair (`scripts/business-catalog/lib/repairWithWdc.cjs`) wired into `build.cjs` and `.github/workflows/business-catalog.yml` |
| **Step 6a** | `#6438` | `64ae32c81d` | Founder-approved `BusinessListingSubmission` table (`20261221030000_business_listing_submissions.sql`), neighbor *"Suggest a missing business"* API (`POST /api/businesses/listings/submissions`) with PO-box/residential/100 m-duplicate guards, admin approve/reject queue (`/api/admin/business-listing-submissions`), `<1 s` read-time pin/bubble/search/card/claim overlay (`biz_sub_*`), and Web/iOS/Android UI |
| **Step 6b** | `#6440` | `fa8736b682` | Wave 4 sole-proprietor conversion prompts (`GET /api/businesses/owner-prompt`, zero new tables): post-Gig 60-second worker business page card, Option A owner share invite (`$0` SMS / zero TCPA risk), and Wallet `2+` received service payment upgrade card across Web, iOS, and Android |
| **Every search** | `#6613` | see PR | Every business in every search: Pantopus businesses found by name, kind, what they sell and description with no distance cut before the words (`find_businesses_by_text`, `pg_trgm` for mistyped names), and the listings (file rows as corrected, added businesses, OpenStreetMap storefronts) in `/suggest`, `/search`, `/discover?include_listings=1`, Pulse and the place picker, from one set of word rules (`searchWords.js`). `expanded_search` with its town, "Search this area" and the same catalog fallback in Order, book & shop and Discover on Web, iOS and Android |

---

## 3. What Remains (4 Tracks)

### Track A — Founder Infra, Secrets & Live Rollout (Activates Steps 1–4, 6, 7a in Staging & Production)
Code is already merged on `dev`, but **new data & Foursquare/NAD/WDC gains only appear on the map once these founder-only hosted steps run**:

1. **EC2 EBS volume headroom (before Foursquare national publish):** Resize API server root/data EBS gp3 volume to **>= 100 GB** so 2x atomic `catalog.sqlite` swaps (~16–22 GB each once Foursquare Open Source Places is included) + local SSD `venues.bin` mirror have safe margin.
2. **GitHub Actions secrets & repository variables (for `.github/workflows/business-catalog.yml`):**
   - `secrets.FSQ_PORTAL_TOKEN` — free Foursquare Open Source Places portal token (immediately unlocks ~15–20M US POIs + `date_closed` / `date_refreshed`).
   - `vars.PROPERTY_INDEX_BUCKET`, `vars.PROPERTY_INDEX_REGION`, `secrets.PROPERTY_INDEX_AWS_ACCESS_KEY_ID`, `secrets.PROPERTY_INDEX_AWS_SECRET_ACCESS_KEY` — enables Step 4 build-time NAD validation (first run `.github/workflows/address-registry.yml` so the compact Parquet export exists in S3).
   - `vars.WDC_PARQUET_S3_URI` — optional S3 URI of the US `schema.org/LocalBusiness` Parquet built via `scripts/business-catalog/sources/wdc.cjs` to activate Step 7a bulk stale-address repair.
   - *(Already used for publishing)* `vars.BUSINESS_CATALOG_BUCKET`, `secrets.BUSINESS_CATALOG_AWS_ACCESS_KEY_ID`, `secrets.BUSINESS_CATALOG_AWS_SECRET_ACCESS_KEY` — also automatically mirrors `venues.bin` from `.github/workflows/places-index.yml`.
3. **Interactive staging / real-app verification (before promoting to `master`):**
   - Verify Step 2 (`wrong_place` override API -> immediate pin/address update on map + card after reload), Step 3 (OSM fallback pins + attribution + claim/report), Step 6a (*"Suggest a missing business"* modal/sheet -> residential rejection `422` -> valid commercial submit -> admin approve -> pin appears live across Web, iOS Simulator, and Android Emulator), and Step 6b (completed Gig worker card + owner Invite share + Wallet `2+` payment upgrade card).
   - *(Optional small follow-up PR if desired)*: Web admin UI pages for entering Step 2 `wrong_place` overrides and reviewing Step 6a `BusinessListingSubmission` rows (both currently have full REST admin APIs under `/api/admin/business-listing-reports` and `/api/admin/business-listing-submissions`, but no dedicated Web admin dashboard screen yet).
4. **Promote `dev` -> `master` & trigger fresh catalog + places builds:**
   - Open one `dev` -> `master` PR and merge as a **merge commit** (never squash).
   - Run `.github/workflows/places-index.yml` (`publish: true`) to mirror `venues.bin` into S3.
   - Run `.github/workflows/address-registry.yml` (if compact Parquet hasn't been exported yet).
   - Run `.github/workflows/business-catalog.yml` (`publish: true`, `accept_changes: true` on the first Foursquare + freshness-merge release since total counts will jump substantially) — publishing only runs from `master`.

### Track B — Step 5: Verified Commercial Storefront Pins from Public Permits & Inspections *(Blocked on Legal Sign-Off)*
- **Spec:** [04-build-plan-and-step-specs.md — Step 5](04-build-plan-and-step-specs.md) and [05-session-briefs.md — Session 5](05-session-briefs.md)
- **What it unlocks:** Day-1 local openings that neither Overture nor Uber/Foursquare have yet — expanding county food inspections, state liquor licences, USDA SNAP retailers (200k+ markets with lat/lng), FDIC banks, and state/city retail/business permits ([08-coverage-survey-waves-2-4.md](../business-graph/08-coverage-survey-waves-2-4.md)).
- **Mandatory 5-gate privacy firewall:** Never pin residential addresses (`home_like`, Address Registry `use === 'r'`, Pantopus `Home`), individual/sole-proprietor home licensees (`is_individual`), PO boxes/CMRAs, owner names, or private registry phone numbers. Geocode strictly commercial addresses against Pantopus's own Address Registry.
- **Gate:** Wait for founder/legal sign-off on showing unclaimed commercial permit pins on the map (and on any no-label municipal portals).

### Track C — Step 7b: Direct Polite Website `schema.org` Verifier *(Blocked on Lawyer Sign-Off)*
- **Spec:** [04-build-plan-and-step-specs.md — Step 7b](04-build-plan-and-step-specs.md) and [05-session-briefs.md — Session 7b](05-session-briefs.md)
- **What it unlocks:** Automatically fixes stale single-source rows (like *Northside by Pulte Homes* -> `4011 W 4th St`) when the business's own website publishes JSON-LD `schema.org/LocalBusiness` or structured address markup, reusing `backend/services/businessEnrichment/` with strict `robots.txt`, rate limits, and all 5 anti-HQ NAD validation gates.
- **Gate:** Lawyer sign-off per [07-data-design.md](../business-graph/07-data-design.md) before crawling business websites directly.

### Track D — Step 8: Optional Commercial POI Vendor Benchmark *(Decision Gate Only)*
- **Spec:** [04-build-plan-and-step-specs.md — Step 8](04-build-plan-and-step-specs.md)
- Only evaluate paid permanently-storable POI licenses (Foursquare Commercial Places, Data Axle, SafeGraph, TomTom) **after** Track A (Foursquare OS + OSM fallback + Step 4 NAD + Step 7a WDC) and Track B (Step 5 public permits) are live and measured against Uber Eats / Google in target launch metros.

### Track E — Later Growth & Scale-Out Enhancements *(Deferred Until Triggered)*
- **Step 6c (Claimed-business sync):** One-click profile/hours refresh from a claimed business's own website (reusing `backend/services/businessEnrichment/index.js`) plus optional Square / Toast OAuth menu & hours sync for claimed food/retail businesses.
- **Serving Phase B (`>4` API instances or `>500 req/s`):** Plug Redis/Valkey into `backend/services/businessMap/cache.js` (`CacheStore` interface) and pre-bake a read-only EBS snapshot per AZ so autoscaled API instances boot catalog-ready in `<60 s` (see [03-serving-caching-and-reliability.md §4.4 & §5.1](03-serving-caching-and-reliability.md)).

> **Note on original planning drafts:** The two initial planning drafts created during investigation (`business_catalog_accuracy_and_coverage_plan.md` and `business_catalog_serving_and_reliability_spec.md`) were expanded and promoted into the canonical repo docs (`README.md` and `01`–`05` in PR `#6285`, plus Step 6c and Phase B captured above) with repo-relative links and zero local filesystem paths.

---

## 4. Verification Summary & Known Gaps

- **Verified locally & in CI across all 9 PRs:**
  - Catalog build & data quality scripts (`build.cjs`, `validateAddresses.cjs`, `repairWithWdc.cjs`, `wdc.cjs`, `measure-map.cjs --slo`) on real Overture/NAD/WDC data and synthetic edge cases.
  - End-to-end backend scripts (`verify-step6a.cjs` against real `catalog.sqlite`, `verify-step6b.cjs`), all privacy gates (`test:privacy`), and full backend Jest suite (`342` suites / `6,633` tests).
  - Full GitHub Actions CI green on every merged PR (`Backend`, `Backend Docker`, `database / Replay and lint`, `Web lint/typecheck/Jest`, `Web E2E Identity Firewall`, `iOS Lint/Build/Tests on iPhone`, `Android Lint/Test/Assemble + Instrumented Emulator`).
- **Not yet verified interactively against a live hosted/local Supabase stack:**
  - Manual browser, iOS Simulator, and Android Emulator UI walkthroughs for Step 2 overrides, Step 6a *"Suggest a missing business"* submission -> admin approval -> map pin persistence, and Step 6b post-Gig / Wallet owner prompts. (Step 3's OpenStreetMap cards were walked on web, iPhone and Android with every search of PR `#6613`, December 22, 2026.)
  - Full US national `business-catalog.yml` run with `FSQ_PORTAL_TOKEN`, `PROPERTY_INDEX_*`, and `WDC_PARQUET_S3_URI` enabled in GitHub Actions on `master`.
