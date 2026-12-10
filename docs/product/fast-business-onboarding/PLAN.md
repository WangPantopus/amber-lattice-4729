# Fast Business Onboarding, Nationwide Lookup & Instant Claim — Implementation Plan

> [!IMPORTANT]
> **Scope & Direction (Founder-confirmed, Dec 2, 2026):**
> 1. **All kinds of businesses nationwide** from the start (restaurants, bars, cafés, gyms, clubs, salons, shops, markets, clinics, nonprofits, contractors, home services, solo pros).
> 2. **Approved infrastructure:** one new table (`PublicBusinessRecord`), a private AWS S3 bucket (`BUSINESS_CATALOG_BUCKET`), a ~20 GB EBS volume on the API host for the local search file, and Twilio Verify keys.
> 3. **Dual website enrichment:** deterministic structured extraction (JSON-LD / Open Graph / `robots.txt`-compliant) **plus** an optional Claude extraction pass to draft description, hours, and starter services—always reviewed and confirmed by the owner before saving.

---

## 1. Architecture Overview

```mermaid
flowchart LR
  subgraph Sources["1. Free Public Sources ($0)"]
    OVT["Overture Places (18.4M US)"]
    FSQ["Foursquare OS Places"]
    ATP["AllThePlaces (Chain Hours)"]
    OSM["OSM Venues (Existing Index)"]
    REG["State & Federal Registries (WA L&I, OR CCB, IRS, NPPES, FMCSA)"]
  end

  subgraph Build["2. Automated Pipelines"]
    GHA["Monthly GitHub Action (DuckDB + SQLite)"]
    NIGHT["Nightly Registry Loader (Postgres)"]
  end

  subgraph Storage["3. Low-Cost Storage (~$2-$5/mo)"]
    S3["Private S3 Bucket (Raw + Parquet + catalog.sqlite.gz)"]
    DISK["API Host EBS Disk (catalog.sqlite FTS5, <30ms)"]
    PG["Supabase Postgres (PublicBusinessRecord, ~0.2 GB)"]
  end

  subgraph Runtime["4. Onboarding & Claim API"]
    FIND["GET /api/businesses/find (Merged Search)"]
    ENRICH["POST /api/businesses/enrich-preview (Website JSON-LD + Claude)"]
    VERIFY["5-Way Claim Verification (Twilio SMS/Voice, Domain Email, Postcard, Docs)"]
  end

  OVT --> GHA
  FSQ --> GHA
  ATP --> GHA
  GHA --> S3
  S3 --> DISK
  REG --> NIGHT --> PG

  DISK --> FIND
  PG --> FIND
  OSM --> FIND
  FIND --> ENRICH --> VERIFY
```

### Non-Negotiable Rules (Carried Across Every Layer)
1. **Everything new ships behind off-by-default `FeatureFlag` rows** (`business_claim`, `business_file`). With switches off, all three apps behave identically to today's `dev`.
2. **Privacy firewall:** Principal/owner names from state registries live only in `PublicBusinessRecord.private_people`—never returned to clients, never shown publicly, never used for marketing outreach (WA RCW 42.56.070(8)). Home-based businesses and PO boxes never expose a street address; Pantopus's existing `Home` address collision check ([businessAddressService.js](../../../backend/services/businessAddressService.js)) stays fail-closed.
3. **Strict provenance & no false bad news:** Every prefilled and published public fact shows its source and date. Negative facts (suspended license, lapsed bond) appear **only** from an official government record linked by exact license/UBI/EIN/NPI—never from a fuzzy name match—and owners can respond.
4. **Owner confirmation is final truth:** Neither catalog rows nor AI website extractions auto-publish. Every line lands in a **"Confirm or fix"** step; owner edits are timestamped and always override stale external facts.
5. **No Google/Yelp directory storage:** Google Places and Yelp ToS prohibit building a directory. Overture, Foursquare OS, AllThePlaces, OSM, government files, and the business's own website stay legally clean and permanent.

---

## 2. The 4-Layer Nationwide Business Data Stack

### Layer A — General Place Breadth (All Storefronts & Venues)
Built monthly via GitHub Actions (cloning the proven DuckDB pattern in [overture.cjs](../../../scripts/property-index/sources/address/overture.cjs)):

| Source | Coverage | License | Fields Extracted | Refresh |
|---|---|---|---|---|
| **Overture Maps Places** (`theme=places`) | 18.4M US places (restaurants, bars, cafés, salons, gyms, shops, markets, clinics, services) | CDLA Permissive 2.0 / Apache 2.0 | Stable ID, name, ~2,000 categories, street/city/state/ZIP, lat/lng, phone (87%), website (78.5%), socials (58%), open/closed status, brand, confidence | Monthly |
| **Foursquare Open Source Places** | 100M+ global via free Places Portal Iceberg catalog | Apache 2.0 | Same fields + `date_created`, `date_refreshed`, `date_closed` (best freshness signal for whether a business is still open) | Monthly |
| **AllThePlaces** | ~1.9M chain locations directly from brand store finders | CC0 | **Opening hours**, store URLs, chain addresses | Monthly |
| **OpenStreetMap Venues** (existing) | US shops, cafés, bars, restaurants, parks, clinics | ODbL (kept separate, joined at read time—never merged into `catalog.sqlite`) | Local **opening hours**, wheelchair access, outdoor seating via [venues.js](../../../backend/services/geo/venues.js) | Monthly (already running) |

### Layer B — Official Depth & Non-Storefront Businesses (~78% of US Businesses)
Loaded into Postgres (`PublicBusinessRecord`) because they change frequently and hold official authority signals:

| Wave | Source | Coverage | What It Unlocks | Cadence |
|---|---|---|---|---|
| **Wave 1 (Launch)** | **WA L&I Contractors** (4 files: general, principals, insurance, bond) + **OR CCB** | ~208k records (76k WA active, 45.8k OR active) | Contractor license #, specialties, status, **bond & insurance carrier/amount/expiry**, official phone, UBI → instant `government_verified` | Nightly |
| **Wave 1 (Launch)** | **IRS Exempt Organizations (EO-BMF)** | ~1.8M US 501(c)(3) nonprofits | Legal name, EIN, subsection code, city/state/ZIP → **auto-verifies 0% nonprofit fee** without waiting for manual letter upload | Monthly |
| **Wave 2 (National Depth)** | **NPPES (CMS)** | ~9M US health providers (dentists, clinics, therapists, chiropractors, optometrists) | NPI, practice address, phone, taxonomy/specialty | Monthly |
| **Wave 2 (National Depth)** | **FMCSA Carrier Census** | ~4.5M movers, haulers, trucking/delivery | USDOT #, operating authority, fleet size, safety record | Monthly |
| **Wave 2 (National Depth)** | **Free State Registries** (OR, NY, CO, CT, FL) + WA Health/Childcare/Liquor | ~12M+ state entities & trade licenses | Legal formation date, active/good standing status, liquor/childcare/health license lines | Monthly |

> [!NOTE]
> Every source's URL and license terms are recorded in a new `backend/config/publicRecordSources.js` manifest; the loader refuses to ingest any source without verified terms (contract rule 5 from `03-business-file-contract.md`). Paid bulk registries (e.g., Indiana \$9,500) are skipped.

### Layer C — Live On-Demand Website Enrichment (Rich Details for Every Business Type)
Triggered **only when an owner selects their business** (or pastes their website URL) during onboarding—never bulk-scraped:
1. **SSRF-Safe Fetcher (Reuse Existing Pattern):** Extract the hardened streaming HTTP/DNS/private-IP guard from [linkPreview.js](../../../backend/routes/linkPreview.js) (`ipaddr.js`, DNS resolution check, redirect cap, 2 MB byte cap, 5s timeout, per-user concurrency limit, `htmlparser2`).
2. **`robots.txt` Check:** Fetch origin `/robots.txt` (cached 24h) and respect `Disallow` for our user-agent (`PantopusBot/1.0`).
3. **Stage 1 — Deterministic Structured Parser (\$0, <1.5s):**
   - Parse all `<script type="application/ld+json">` blocks for `LocalBusiness`, `Restaurant`, `BarOrPub`, `CafeOrCoffeeShop`, `HealthClub`, `BeautySalon`, `Store`, `Organization`, `HomeAndConstructionBusiness` (`openingHoursSpecification` → normalized `BusinessHours` rows, `telephone`, `priceRange`, `servesCuisine`, `sameAs` socials, `logo`/`image`, `description`, `address`).
   - Parse Open Graph (`og:title`, `og:description`, `og:site_name`), `<meta name="description">`, canonical URL, `tel:` / `mailto:` links, Instagram/Facebook/Yelp/TikTok links, and favicon/logo URL.
   - Optionally check one linked `/menu`, `/services`, or `/about` page on the same origin if the homepage lacks hours/services (strict cap: max 2 pages total, 6s total deadline).
4. **Stage 2 — Optional Claude Draft Pass (Reusing Existing Client):**
   - Uses [anthropic.js](../../../backend/config/anthropic.js) (`getAnthropicClient()`, `DRAFT_MODEL`, `resolveEffort(..., 'low')`) on stripped, size-capped (~12 KB) plain text from the fetched page(s) when structured JSON-LD is missing or sparse.
   - Returns strict JSON schema (`description` 80–300 chars, `tagline`, `suggested_categories[]`, `suggested_entity_type`, parsed `weekly_hours[]`, and up to 6 `suggested_catalog_items[]` with `name`, `kind`, `price_cents` only if explicitly printed on the page—never invented).
   - **Guardrails:** Every AI-extracted field is tagged `source: 'website_ai_draft'` so the UI clearly presents it as *"Suggested from your website — review before saving"*. If `ANTHROPIC_API_KEY` is unset, timed out, or fails, Stage 1 deterministic data still returns cleanly.

### Layer D — Matching & Deduplication Rules
Directly applying the verified Clark County measurements from `07-data-design.md`:
- **Auto-tie (same business):** `(sameBusinessName OR shortenedStateNameMatch)` **AND** `(same E.164 phone OR same normalized street+ZIP)`. Verified **53/53 (100%) accurate** in hand checks.
- **Offer as "Is this also you?" (never auto-merged):** Phone matches alone, or exact name matches alone.
- **Never merge on fuzzy name alone:** Tested **19/20 wrong** across a county.
- **Keep low Overture confidence scores:** 16% of real licensed businesses scored `< 0.5`; use confidence only for ranking, never dropping records.
- **Drop-protection guard:** Any nightly or monthly ingestion whose row count drops below **90%** of the previous successful load is quarantined and alerts ops instead of overwriting live records.

---

## 3. Database & Storage Design

### A. One New Table: `public."PublicBusinessRecord"` (Additive Migration)
Follows all [check-migrations.cjs](../../../scripts/db/check-migrations.cjs) rules (`Backwards compatible: yes`, `SET LOCAL lock_timeout='5s'`, RLS enabled immediately with no anon/authenticated policies—server-only via `service_role`, `ON DELETE SET NULL` so user/business deletion stays clean):

```sql
-- Backwards compatible: yes. Additive table, nullable cross-reference columns, widened check constraints, and off-by-default flags.
SET LOCAL lock_timeout = '5s';

CREATE TABLE public."PublicBusinessRecord" (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source            text NOT NULL,          -- 'wa_lni_contractor', 'or_ccb', 'irs_eo_bmf', 'nppes', 'fmcsa', ...
  source_id         text NOT NULL,          -- license #, EIN, NPI, USDOT #, state registry ID
  kind              text NOT NULL CHECK (kind IN (
                      'contractor_licence', 'registration', 'health_credential',
                      'childcare_licence', 'liquor_licence', 'nonprofit', 'carrier'
                    )),
  name              text NOT NULL,
  name_folded       text NOT NULL,          -- normalized for trigram search
  address           text,
  city              text,
  state             text,
  zipcode           text,
  address_hash      varchar(64),
  phone_e164        text,
  website_domain    text,
  status            text,                   -- agency's own word ('ACTIVE', 'SUSPENDED', etc.)
  status_at         date,
  valid_from        date,
  valid_until       date,
  is_individual     boolean NOT NULL DEFAULT false,  -- individual-name licenses searchable only by license/phone
  is_home_like      boolean NOT NULL DEFAULT false,  -- suppresses street address in public responses
  identifiers       jsonb NOT NULL DEFAULT '{}'::jsonb,   -- { "ubi": "...", "licence": "...", "ein": "..." }
  facts             jsonb NOT NULL DEFAULT '{}'::jsonb,   -- bond, insurance, specialties, subsection
  private_people    jsonb NOT NULL DEFAULT '[]'::jsonb,   -- owner/principal names (NEVER exposed to clients)
  source_updated_at timestamptz,
  fetched_at        timestamptz NOT NULL DEFAULT now(),
  gone_at           timestamptz,
  business_user_id  uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  linked_at         timestamptz,
  link_method       text CHECK (link_method IN (
                      'registry_phone_code', 'catalog_phone_code', 'domain_code',
                      'dns_txt', 'mail_code', 'reviewer'
                    )),
  UNIQUE (source, source_id)
);

ALTER TABLE public."PublicBusinessRecord" ENABLE ROW LEVEL SECURITY;

-- Indexes (trigram extension pg_trgm is already installed)
CREATE INDEX public_business_record_name_trgm_idx
  ON public."PublicBusinessRecord" USING gin (name_folded gin_trgm_ops);
CREATE INDEX public_business_record_phone_idx
  ON public."PublicBusinessRecord" (phone_e164) WHERE phone_e164 IS NOT NULL;
CREATE INDEX public_business_record_business_idx
  ON public."PublicBusinessRecord" (business_user_id) WHERE business_user_id IS NOT NULL;
CREATE INDEX public_business_record_address_hash_idx
  ON public."PublicBusinessRecord" (address_hash) WHERE address_hash IS NOT NULL;
CREATE INDEX public_business_record_state_kind_idx
  ON public."PublicBusinessRecord" (state, kind) WHERE gone_at IS NULL;
```

### B. Additive Extensions to Existing Tables
- **`BusinessVerificationEvidence.evidence_type`:** Widen check constraint to add `registry_phone_code`, `catalog_phone_code`, `domain_code`, `dns_txt`, `mail_code`. Store hashed OTP/token, expiry, attempt count, and target catalog/record ID in existing `metadata jsonb`.
- **`BusinessProfile.attributes` (existing JSONB—no schema change needed):**
  - `catalog_ids`: `{ pantopus_id, overture_id, fsq_id, osm_ref }`
  - `file_overrides`: timestamped owner confirmations/fixes/hidden-line choices (`{ phone: { state: 'confirmed', at, by }, hours: { state: 'fixed', at } }`).
- **`FeatureFlag` rows (both default `enabled_globally = false`):**
  - `business_claim`: enables "Find your business", "Is this you?", instant verification ladder, and public trust lines (`P1`).
  - `business_file`: enables the "Your business file" confirm/fix screen (`F1`) and expiry alerts (`F2`).

### C. Local Search File (`catalog.sqlite`) on API Host
- **Private S3 bucket (`BUSINESS_CATALOG_BUCKET`, `us-west-2`):**
  - `raw/<source>/<YYYY-MM-DD>/...` (immutable monthly raw extracts)
  - `build/<YYYY-MM>/businesses.parquet`, `ids.parquet`, `report.json`
  - `search/<YYYY-MM>/catalog.sqlite.gz` + `search/current.json` (SHA-256 + release metadata)
- **EC2 API Host (~20 GB EBS mounted at `/var/lib/pantopus/business-catalog`):**
  - Hourly worker/startup watcher checks `search/current.json`, downloads new `catalog.sqlite.gz`, verifies SHA-256, decompresses alongside the active file, atomically swaps the read-only SQLite handle (`better-sqlite3` or Node 22 SQLite), and removes the previous file after 24h.
  - **Tables inside `catalog.sqlite`:**
    - `places` (Pantopus ID, source IDs, name, category, primary/alt categories, street, city, state, ZIP, lat, lng, phone_e164, website, website_domain, socials_json, hours_json from AllThePlaces, brand, open_status, confidence, source_date, `is_home_like`)
    - `places_fts` (FTS5 prefix index over `name`, `city`, `brand`, `category` for 2–4+ char typeahead)
    - Indexes on `geohash6` (~1.2 km cell), `phone_e164`, `website_domain`, `overture_id`, `fsq_id`.

---

## 4. The 5-Way Instant Verification Ladder

Reuses existing infrastructure across the codebase—no new vendor SDKs needed:

| Tier / Method | Eligible Businesses | Flow & Anti-Abuse | Resulting Status |
|---|---|---|---|
| **1. Official Registry Phone OTP (SMS or Voice)** | Any business matched to `PublicBusinessRecord` with a phone (WA L&I, OR CCB, NPPES, etc.) | Reuses Twilio Verify v2 in [phoneProvider.js](../../../backend/services/fastCheck/phoneProvider.js) (add optional `channel: 'sms' \| 'call'` parameter so office landlines get *"Call me instead"*). Masked phone shown (`(360) •••-•142`). 6-digit code, 10m TTL, 5 tries, 3 sends/day/business. | **`government_verified`** (`bi4_authority`) immediately → unlocks Founding 10% rate, Plans hosting, Verified badge, license/bond/insurance card. |
| **2. Business Domain Email OTP** | Any business with a website on Overture, Foursquare, OSM, or state record (restaurants, salons, gyms, shops, agencies) | Owner enters `you@theirbusiness.com`; server verifies domain matches record domain and blocks free webmail (`gmail.com`, `yahoo.com`, `outlook.com`, `icloud.com`, etc.). Sends 6-digit code via existing Postmark (\$0). | **`document_verified`** (`bi3_documented`) when domain matches a catalog/registry record. |
| **3. DNS TXT / Website Meta Tag** | Businesses with a website but no custom domain email (e.g., Wix/Squarespace site + Gmail) | Server issues `pantopus-verify=<token>`; owner pastes TXT record or `<meta name="pantopus-verify">` and taps Verify. | **`document_verified`** (`bi3_documented`). |
| **4. Public Catalog Phone OTP (SMS or Voice)** | Storefronts with no state license and no custom domain (local cafés, barbers, food trucks, nail salons) | Sends Twilio Verify SMS or Voice call to the **public catalog phone** on Overture/Foursquare/OSM (never a user-typed phone!) + address confirmation via [businessAddressService.js](../../../backend/services/businessAddressService.js). | **`document_verified`** (`bi3_documented`) once address & conflict checks pass. |
| **5. Physical Postcard Code / Document Upload** | Storefronts whose phone/domain isn't reachable, brand-new businesses not yet in catalogs, or special types | **Postcard:** 6-digit code mailed to commercial address via existing [mailVendorService.js](../../../backend/services/addressValidation/mailVendorService.js) (new `business_claim` flow using Lob/PostGrid). **Docs:** existing [businessVerification.js](../../../backend/routes/businessVerification.js) upload + admin queue (and IRS EO-BMF auto-approves 501(c)(3) nonprofits). | **`document_verified`** (`bi3_documented`). |

**Anti-hijacking guardrails:**
- Once a `PublicBusinessRecord` or catalog ID is linked via a verified claim, a second account trying to claim it receives `409 record_linked` with a support/dispute link (never overwrites).
- **Stripe Connect KYB cross-check:** When a claimed business enables payouts, log any mismatch between Stripe's verified legal entity name and `BusinessPrivate.legal_name` to the admin review queue.

---

## 5. Exact Backend API Contract

All claim/file routes sit in a new `backend/routes/businessClaim.js` (mounted on `/api/businesses` before `businesses.js` static/dynamic ordering) and use [businessActing.js](../../../backend/services/businessActing.js) (`actingForBusiness` with `profile.edit`):

| Endpoint | Gate | Purpose |
|---|---|---|
| `GET /api/businesses/find?q=&lat=&lng=&state=&phone=&licence=` | `business_claim` | Merged top-8 search across `catalog.sqlite` (nearby → city → state → US), `PublicBusinessRecord` (name/phone/license/UBI/EIN), and OSM [venues.js](../../../backend/services/geo/venues.js). Masks registry phones; strips `private_people` and home-like streets. Returns `available_proofs[]` (`registry_phone`, `catalog_phone`, `domain_email`, `dns_txt`, `mail_code`, `document`) and `already_claimed` flag. |
| `POST /api/businesses/enrich-preview` | `business_claim` | Given `{ candidate_id, source, website_url? }`, loads full public facts from `catalog.sqlite`/`PublicBusinessRecord`, joins OSM hours if nearby match exists, fetches the business's own website (JSON-LD + OG + optional Claude `DRAFT_MODEL` pass), and returns a structured, provenance-tagged prefill payload (`fields[]` + `suggested_hours[]` + `suggested_catalog_items[]`) with 15-min rate-limited cache. |
| `POST /api/businesses/:businessId/claim/phone/start` | `business_claim` | Body `{ record_id \| catalog_id, channel: 'sms' \| 'call' }`. Sends Twilio Verify OTP to the **record's stored phone** (never a client-supplied phone). Returns masked target + cooldown. |
| `POST /api/businesses/:businessId/claim/phone/confirm` | `business_claim` | Body `{ evidence_id, code }`. Verifies via Twilio Verify; links `PublicBusinessRecord` and/or `catalog_ids`; upgrades to `government_verified` (registry phone) or `document_verified` (catalog phone); fills blank profile/location/hours fields; recalculates completeness. |
| `POST /api/businesses/:businessId/claim/domain/start` & `/confirm` | `business_claim` | Sends 6-digit email OTP via Postmark to `user@<record_domain>` (rejects free webmail) and confirms; upgrades to `document_verified`. |
| `POST /api/businesses/:businessId/claim/dns/start` & `/confirm` | `business_claim` | Generates domain verification token and checks DNS TXT / homepage `<meta>` tag. |
| `POST /api/businesses/:businessId/claim/mail/start` & `/confirm` | `business_claim` | Dispatches 6-digit postcard to the verified commercial location via `mailVendorService.js` (`business_claim` flow) and confirms. |
| `GET /api/businesses/:businessId/file` & `PATCH /api/businesses/:businessId/file` | `business_file` | Returns the owner's unified Business File (`F1`: every line with value, source, checked date, status `confirmed \| found \| fixed \| missing \| hidden`) and saves owner Confirm / Fix / Hide actions (license/bond/insurance lines can be confirmed but not altered or hidden). |
| `GET /api/b/:username` & `GET /api/businesses/public/:username` | `business_claim` | Adds `trust_lines[]`, `trust_source`, and `trust_checked_on` when linked to an official `PublicBusinessRecord` (e.g., WA L&I license, bond, insurance with `good \| warn \| bad` states). |

---

## 6. Prerequisite Fixes & Cross-Platform Onboarding UX

### Prerequisite Fixes (Wave 0 — Unblocks Clean Onboarding Everywhere)
1. **Fix `EMAIL_IS_PERSONAL` blocker** ([businesses.js](../../../backend/routes/businesses.js#L654-L669), [businesses.js](../../../backend/routes/businesses.js#L802-L810)): Stop requiring a separate login-unique email during creation; generate a deterministic non-login internal identifier (`biz+<uuid>@internal.pantopus.com`) on `User.email` when the owner reuses their personal email, and store their actual contact email in `BusinessProfile.public_email`.
2. **Fix `"Price (cents)"` → dollars input** in Catalog editors on Web ([CatalogTab.tsx](../../../frontend/apps/web/src/components/business/tabs/CatalogTab.tsx#L92)), iOS (`BusinessCatalogItemEditorView.swift`), and Android (`BusinessCatalogItemEditor.kt`) so starter catalog items suggested from websites edit cleanly in dollars.
3. **Add `entity_type` (`business_type`) & Unpublish support on iOS/Android** and fix the **Web split-brain dashboard nav** ([dashboard/page.tsx](../../../frontend/apps/web/src/app/(site)/(app)/app/businesses/[id]/dashboard/page.tsx) vs `AppShell.tsx`) so newly claimed businesses (including nonprofits, restaurants, contractors) land in a clean, complete workspace.
4. **Fix `POST /api/businesses/:id/publish` vs `PATCH` requirement mismatch** and expand mobile top-level categories to include **Food & Drink (Restaurants, Bars, Cafés)**, **Beauty & Wellness (Salons, Gyms)**, **Shops & Markets**, and **Clubs & Venues** alongside Home Services.

### Unified Cross-Platform Create / Claim Flow (Web, iOS, Android)
Extending the existing wizards ([new/page.tsx](../../../frontend/apps/web/src/app/(site)/(app)/app/business/new/page.tsx), `CreateBusinessWizardView.swift`, `CreateBusinessWizardScreen.kt`) using the 15 boards already designed in `claude/business-graph-plan` (`docs/product/business-graph/screens/`):
1. **Step 1 — Find Your Business (`K1`):** Single search box (name, phone, or license #) biased to user's area, showing source badges (`WA L&I`, `Business listing`, `Map place`) + *"My business isn't listed — enter manually"* escape hatch at the bottom.
2. **Step 2 — "Is this you?" (`K2`):** Full public record preview with source & date, masked phone/domain, and *"This is my business"* / *"Not mine"*. Tapping *"This is my business"* triggers `/enrich-preview` in the background.
3. **Step 3 — Prove It (`K3`, `K5`, `K6`):** Fastest proof shown first (6-box SMS code + *"Call me instead"*, or domain email code, or *"Try another way"* → DNS / Postcard / Document upload / Skip for now as draft). All 6 error states handled inline (`already claimed`, `no phone`, `couldn't send`, `wrong code + tries left`, `expired`, `too many codes`).
4. **Step 4 — Confirm or Fix (`K4`, `F1`):** Prefilled page with every field tagged by source (e.g., *Overture*, *Washington L&I*, *Suggested from your website*), editable weekly hours, category chips, address/service-area toggle (auto-masking home-based businesses), optional starter services from website, and one-tap **Publish**.
5. **Public Profile Trust Card (`P1`):** Adds verified license, bond, and insurance lines with official date on `/b/:username`, `BusinessProfileView.swift`, and `BusinessProfileScreen.kt`.

---

## 7. Phased Build Plan (Small PRs into `dev`)

Every phase merges as small PRs into `origin/dev`, verified end-to-end in the real web browser, iOS simulator, and Android emulator against a local backend & Postgres DB, with switch-off parity checks and **no new unit tests** (updating existing tests only if intended behavior changes, per `AGENTS.md`).

| Phase | Owner / Area | Deliverables | Done When (Real-App Check) |
|---|---|---|---|
| **Phase 0** | Backend + Web/iOS/Android | Merge/reconcile `business-graph` docs; fix `EMAIL_IS_PERSONAL`; fix Catalog cents→dollars; align mobile categories (Food/Bar/Gym/Salon/Shop) + entity type; add `channel` (`sms \| call`) to [phoneProvider.js](../../../backend/services/fastCheck/phoneProvider.js). | A solo owner creates a café or contractor business using their personal email across Web, iOS, and Android; catalog edits use dollars. |
| **Phase 1** | Backend + CI | Migration for `PublicBusinessRecord` + `BusinessVerificationEvidence` + `business_claim`/`business_file` flags. `publicRecordSources.js` manifest. Nightly loaders for **WA L&I + OR CCB + IRS EO-BMF**. Monthly GitHub Action cloning `overture.cjs` for **Overture Places + AllThePlaces (+ Foursquare OS)** → `businesses.parquet` + `ids.parquet` + `catalog.sqlite.gz` → S3 + EC2 loader. | Local API loads a regional `catalog.sqlite` slice + WA/OR/IRS records; `GET /api/businesses/find` answers restaurants, salons, gyms, shops, nonprofits, and contractors in <50 ms with 0 leaked `private_people` or home streets. |
| **Phase 2** | Backend | `routes/businessClaim.js`: `/find`, `/enrich-preview` (reusing `linkPreview.js` SSRF guard + `robots.txt` + JSON-LD/OG + optional Claude `DRAFT_MODEL`), and all 5 claim verification paths (Twilio SMS/Voice, Postmark domain email, DNS/meta, Lob/PostGrid postcard, existing docs) + `trust_lines` on public profile. | Test restaurant, gym, nonprofit, and WA contractor claim end-to-end against local backend + mock Twilio/Postmark/Lob; `government_verified` unlocks Founding 10% rate; wrong code ×5 locks; second claimer gets `409`. |
| **Phase 3** | Web, iOS, Android (parallel) | `K1–K6` claim onboarding in Create Business wizard + claim banner on existing unverified businesses + `P1` trust lines card on public Business Profile. | Full lookup → prefill (including website hours/description/services) → verify → publish → reload/relaunch verified on Web, iOS simulator, and Android emulator; switch-off matches untouched `dev`. |
| **Phase 4** | Backend + Web/iOS/Android | `business_file` (`F1` "Confirm or fix" owner file screen + `F2` nightly bond/insurance/license 30-day expiry notifications) + Wave 2 free federal/state loaders (**NPPES 9M health**, **FMCSA 4.5M movers**, **OR/NY/CO/CT/FL registries**). | Owner confirms/fixes/hides file lines and receives expiry alert push/notice on simulated expiry date; edits survive monthly catalog refresh. |
| **Phase 5** | Founder Rollout + SEO | Enable `business_claim` on staging → test with 5 real local businesses (1 restaurant/café, 1 gym/salon, 1 contractor, 1 shop, 1 nonprofit) → promote `dev` → `master` → enable in production. Later, evaluate `business_directory` + `/b/<username>` `LocalBusiness` JSON-LD SEO ([docs/seo/README.md](../../../docs/seo/README.md)). | Real businesses claim and verify in <2 minutes on staging & production. |

---

## 8. Cost Summary & Founder Setup Checklist

### Expected Costs
- **Data sources (Overture + Foursquare OS + AllThePlaces + OSM + WA/OR + IRS + NPPES + FMCSA + free state files):** **\$0**
- **Fixed infrastructure:** **~\$2–\$5/month** (private S3 bucket ~\$0.30–\$3/mo + 20 GB EBS volume on EC2 ~\$1.60/mo + free public-repo GitHub Actions; zero Supabase plan upgrade needed).
- **Variable per-business verification (paid only when a real business verifies):**
  - Domain email OTP / DNS check: **\$0.00** (existing Postmark)
  - Twilio Verify SMS (US): **~\$0.058** | Twilio Verify Voice call (landlines): **~\$0.064**
  - Lob / PostGrid 4×6 postcard fallback: **\$0/mo base** (up to 500/mo free tier) + **~\$0.90/postcard**
  - Optional Claude website cleanup pass: **~\$0.002–\$0.005/claim**
- **Estimate for 1,000 verified businesses:** **~\$160–\$220 total** (~20¢ per verified business).

### Founder-Only Infrastructure Steps (When Ready for Staging/Prod)
- [ ] **AWS S3:** Create private bucket `pantopus-business-catalog` (in `us-west-2`), set `BUSINESS_CATALOG_BUCKET`, and grant GitHub Actions write access + API host read-only access to `search/*`.
- [ ] **EC2 EBS:** Attach a 20 GB encrypted gp3 volume mounted at `/var/lib/pantopus/business-catalog` for `catalog.sqlite` (with room for atomic swap).
- [ ] **Twilio Verify:** Add `TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET`, `TWILIO_VERIFY_SERVICE_SID` to staging/prod (shared with Faster Home Verification).
- [ ] **Foursquare Places Portal (optional for Wave 1, great for Wave 2):** Create a free account + token for `fsq-os-places` Apache 2.0 Iceberg access.
- [ ] **Lob or PostGrid key (if not yet active on hosted):** Required for storefront postcard fallback.
- [ ] **Legal check before production:** Confirm WA L&I bond dataset license (unlabelled on `data.wa.gov`), confirm on-demand website parsing terms, and update Privacy Policy/Terms if website text is sent to Anthropic during onboarding.
