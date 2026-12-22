# 01 · System Architecture, Data Precedence & Boundaries

This document defines how monthly catalog builds, official address validation, ODbL-isolated OpenStreetMap data, admin overrides, neighbor submissions, and business claims compose into one coherent, fast, and legally compliant system.

---

## 1. End-to-End Architecture

```mermaid
flowchart TB
  subgraph Build["Monthly / Batch Build Plane (GitHub Actions -> Private S3)"]
    OVT["Overture Maps Places<br/>(CDLA Permissive 2.0)"]
    ATP["AllThePlaces Store Finders<br/>(CC0, weekly)"]
    FSQ["Foursquare OS Places<br/>(Apache 2.0, monthly)"]
    WDC["Web Data Commons JSON-LD<br/>(Step 7a, optional)"]
    REG["50+ Public Registries & Permits<br/>(Public Domain / verified terms)"]
    ADDR["Pantopus Address Registry<br/>(compact per-state Parquet)"]

    OVT & ATP & FSQ & WDC & REG --> TIE["1. Freshness-Aware Tie & Fold<br/>(build.cjs + lib/tie.cjs)"]
    TIE --> VAL["2. NAD Address & Pin Validation<br/>+ 5-Gate Commercial Firewall<br/>(Step 4 & Step 5)"]
    ADDR --> VAL
    VAL --> ID["3. Stable Pantopus IDs & Aliases<br/>(ids.parquet)"]
    ID --> OUT1["catalog.sqlite.gz<br/>(Places + Pinnable Commercial Permits)"]
    ID --> OUT2["registries.sqlite.gz<br/>(Registry-only & Individuals: Find-only)"]
    ID --> OUT3["flagged_addresses.parquet<br/>(Unverified streets -> Step 7b / Audit)"]
  end

  subgraph Sync["Host Sync & Local Storage (watcher.js -> 100 GB gp3 SSD)"]
    OUT1 & OUT2 --> WATCH["watcher.js<br/>(Hourly check + SHA-256 + Pre-swap Warmup)"]
    OSMS3["S3 Mirror: venues.bin + manifest<br/>(ODbL, monthly)"] --> WATCH
    WATCH --> DISK["Local SSD Read-Only Files<br/>catalog.sqlite · registries.sqlite · venues.bin"]
  end

  subgraph Serve["Live API Serving Plane (Node 22 + Worker Pool)"]
    PG["Postgres / Supabase<br/>BusinessProfile claims · BusinessListingReport<br/>BusinessListingOverride · BusinessListingSubmission"]
    PG -- "LISTEN/NOTIFY (<1s) + 60s fallback" --> EX["exclusions.js<br/>(Versioned Snapshot: claimed, suppressed,<br/>overrides, approved submissions)"]
    EX -- "sync_ex on version change only" --> POOL["Read-Only SQLite Worker Pool<br/>(2–4 threads, lock-free)"]
    DISK --> POOL
    DISK -- "Local SSD byte-range (<1 ms, 100 ms fail-open)" --> OSM["osmFallback.js<br/>(ODbL Read-Time Layer, zoom >= 13)"]
    POOL & OSM --> CACHE["L0 HTTP ETag · Single-Flight · L1 Bounded LRU<br/>(+ Optional L2 Redis/Valkey)"]
    CACHE --> API["GET /businesses/map · /search · /listings/:id"]
  end

  subgraph Verify["Async Verification & Community Loop"]
    OUT3 -. "Active markets only (Step 7b, lawyer-gated)" .-> BOT["verifyFlaggedListings.js<br/>(Reuses businessEnrichment Stage 1 JSON-LD)"]
    BOT -. "Suggested / Verified Override" .-> PG
    USERS["Verified Neighbors & Admins"] -- "wrong_place / submissions" --> PG
    OWNERS["Business Owners"] -- "Claim / Confirm / Sync" --> PG
  end
```

---

## 2. Data Authority & Precedence Rules

When multiple records describe the same business, Pantopus applies a single deterministic precedence ladder:

| Rank | Source / Layer | Scope | When It Wins |
| ---: | --- | --- | --- |
| **1** | **Claimed Pantopus Business (`BusinessProfile` + `BusinessLocation`)** | Live Postgres (read-time) | Always supersedes unclaimed catalog listing on map, search, and card. Listing pin is hidden (`ex.claimed`); Pantopus marker stands for it. |
| **2** | **Admin Override (`BusinessListingOverride` / accepted `wrong_place`)** | Live Postgres (read-time) | Supersedes catalog street, city, state, zipcode, lat/lng, and `serves_area` immediately and survives monthly catalog rebuilds via `aliases`. |
| **3** | **Approved Neighbor Submission (`BusinessListingSubmission`)** | Live Postgres (read-time) | Appears on map/search/card when no catalog or claimed listing matches; auto-folds/retires once a verified catalog listing or claim arrives at the same location. |
| **4** | **AllThePlaces (`alltheplaces`, brand's own store finder)** | Monthly build (`build.cjs`) | Wins `addr` over Overture/Foursquare when tied (`atp_link` or `phone+name` / `street+brand`) and carrying a valid house-numbered street + point. |
| **5** | **NAD-Verified Fresh Place Listing (Foursquare OS Places / Overture non-frozen)** | Monthly build (`build.cjs`) | Ranked by (a) NAD address match, (b) recency bucket (`source_date`), (c) Overture `confidence`, (d) deterministic `skey`. |
| **6** | **Website `schema.org` JSON-LD Verified Correction (Step 7a WDC / Step 7b)** | Build or async override | Applied only when the existing listing is stale (frozen Microsoft, >12 months older, or `unverified_street`) AND the extracted address passes NAD + 5 km / same-city guard. |
| **7** | **Verified Commercial Permit / Inspection (Step 5)** | Monthly build (gated) | Promoted to map pin only if all 5 gates of the Commercial Storefront Firewall pass and no place listing tied to it. |
| **8** | **Frozen / Unverified Place Listing (e.g., Overture Microsoft `version <= 2025-10-20` or `unverified_street`)** | Monthly build | Kept visible (never silently dropped unless closed), but loses ties to any fresher/verified source and ranks lower in `scoreOf()`. |
| **9** | **Read-Time OSM Storefront Fallback (`osmFallback.js`)** | Read-time (the map at `zoom >= 13`; the list, search and suggestions around the point) | Answered only for commercial storefronts the catalog doesn't have, whatever became of its listing (`osmTwins.js`: closed, hidden, claimed and home-like ones count as had), and with no matching Pantopus pin. |

### Honest `source_date` Rule
Previously, `build.cjs` used `max(r.source_date)` across all tied members of a group, which could show a recent date beside an address drawn from a years-old row. Going forward:
- `places.source_date` stores the **address winner's own `source_date`** (falling back to `max(r.source_date)` only if the address winner lacks a date).
- When a Step 2 admin override applies at read time, the card displays the override's `updated_at` date (`"Business listing · verified <Month Year>"`).

---

## 3. Licensing & Privacy Boundaries Matrix

Every data source has an explicit storage, mixing, and visibility contract:

| Source | Licence | Stored in `catalog.sqlite`? | Stored in Postgres? | Map Pin Allowed? | Street Shown? | Privacy / Legal Guard |
| --- | --- | --- | --- | --- | --- | --- |
| **Overture Places** | CDLA Permissive 2.0 (+ Apache 2.0 / CC0) | Yes | Claimed ID link only | Yes (commercial, open, house #) | Yes (unless `home_like`) | Credit Overture Maps Foundation; keep Foursquare NOTICE |
| **AllThePlaces** | CC0 | Yes | Claimed ID link only | Yes (commercial, open, house #) | Yes (unless `home_like`) | Strip any OSM-derived spider (`alltheplaces.cjs` already enforces) |
| **Foursquare OS Places** | Apache 2.0 | Yes | Claimed ID link only | Yes (commercial, open, house #) | Yes (unless `home_like`) | Keep Apache 2.0 NOTICE; honor `date_closed` |
| **OpenStreetMap (`venues.bin`)** | **ODbL 1.0 (Share-Alike)** | **NEVER** | **NEVER** (only report/claim ref IDs) | Yes (read-time layer only, `zoom >= 13`) | Yes (commercial only, with house #) | Strict read-time separation; credit `© OpenStreetMap contributors` |
| **Pantopus Address Registry (NAD + local open gov)** | Public Domain / rights-verified | Used at build time for validation/snapping | No | Provides verified rooftop coords only | Validated against registry | Never snap a business to a residential house address |
| **Public Permits / Inspections (Step 5)** | Public Domain / legal-cleared | `catalog.sqlite` (if passes 5-gate firewall) else `registries.sqlite` | Active WA/OR in `PublicBusinessRecord` | **Only** if all 5 commercial gates + legal sign-off pass | Commercial only; never home/PO box/individual | Owner names discarded; registry phones stay server-masked; exclude Pantopus `Home` addresses |
| **Web Data Commons / Own Website JSON-LD (Step 7)** | Common Crawl / business's own published HTML | Step 7a address fact (build); Step 7b via override | Step 7b override only | Only after NAD + 5 km / same-city guard | Commercial only | Strictly obey `robots.txt`; Step 7b requires lawyer read first |
| **Google Places / Yelp** | Prohibited | **NEVER** | **NEVER** | **NEVER** | **NEVER** | Explicitly banned across all scripts and services |

---

## 4. ID Space & Durability Across Monthly Rebuilds

| ID Format | Meaning | Stable Across Rebuilds? | Supported By |
| --- | --- | --- | --- |
| `biz_<20 hex>` | Catalog business (`catalog.sqlite` / `registries.sqlite`) | **Yes** (`ids.parquet` + `aliases` table follows folds/splits) | Map, search, card, claims, reports, overrides |
| `osm:n<id>` / `osm:w<id>` / `osm:r<id>` | Read-time OSM storefront fallback (`venues.bin`) | Stable while OSM element ID exists | Map (`zoom >= 13`), search, card, reports, claims (`enrich.js` already reads `osmRef`) |
| `biz_sub_<20 hex>` | Approved neighbor-submitted storefront (`BusinessListingSubmission`) | **Yes** (lives in Postgres; auto-retires/aliases if matched to a `biz_*` or claim later) | Map, search, card, reports, overrides, claims |

**Alias resolution invariant:** Whenever `exclusions.js` loads `claimed`, `suppressed`, `overrides`, and `submissions` from Postgres, it passes all `biz_*` IDs through `catalog.resolveIds()`. Any listing whose `pantopus_id` was folded into another business during a monthly rebuild automatically carries its claim, suppression, and address override forward to the surviving live ID.
