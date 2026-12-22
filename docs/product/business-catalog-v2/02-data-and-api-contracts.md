# 02 · Data Schemas & API Contracts

All schema changes are **strictly additive and backward compatible**. Deployed servers and mobile apps continue working without change until each step's routes or flags are enabled.

---

## 1. Database Migrations (Supabase / Postgres)

### 1.1 Step 2: Unclaimed Listing Overrides (Shipped — Option B: Additive Columns on `BusinessListingReport`)

> **Shipped in `supabase/migrations/20261221010000_business_listing_overrides.sql`:** Uses Option B (strictly additive nullable `override_*` columns + partial index + `sync_changed` `NOTIFY` triggers on existing `public."BusinessListingReport"` and `public."BusinessProfile"`, zero new tables, zero new Postgres connections). All REST API endpoints (§3.1–§3.2) and read-time overlay semantics are identical to Option A.

Option A (dedicated table, if ever separated later) DDL for reference:

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public."BusinessListingOverride" (
  pantopus_id      text PRIMARY KEY
                   CHECK (pantopus_id ~ '^(biz_[a-z0-9]{1,40}|osm:[nwr][0-9]{1,20}|biz_sub_[a-z0-9]{1,40})$'),
  name             text CHECK (name IS NULL OR char_length(name) <= 200),
  street           text CHECK (street IS NULL OR char_length(street) <= 200),
  city             text CHECK (city IS NULL OR char_length(city) <= 120),
  state            text CHECK (state IS NULL OR state ~ '^[A-Z]{2}$'),
  zipcode          text CHECK (zipcode IS NULL OR zipcode ~ '^[0-9]{5}$'),
  lat              double precision CHECK (lat IS NULL OR (lat BETWEEN -90 AND 90)),
  lng              double precision CHECK (lng IS NULL OR (lng BETWEEN -180 AND 180)),
  serves_area      boolean,
  phone_e164       text CHECK (phone_e164 IS NULL OR phone_e164 ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  website          text CHECK (website IS NULL OR char_length(website) <= 500),
  source           text NOT NULL DEFAULT 'admin'
                   CHECK (source IN ('admin', 'report', 'website_verified')),
  source_report_id uuid REFERENCES public."BusinessListingReport"(id) ON DELETE SET NULL,
  note             text CHECK (note IS NULL OR char_length(note) <= 1000),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  CONSTRAINT business_listing_override_coords_pair
    CHECK ((lat IS NULL) = (lng IS NULL))
);

ALTER TABLE public."BusinessListingOverride" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."BusinessListingOverride" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."BusinessListingOverride" TO service_role;

CREATE INDEX business_listing_override_updated_idx
  ON public."BusinessListingOverride" (updated_at DESC);

COMMIT;
```

### 1.2 Step 3: Widen `BusinessListingReport` ID Check for OSM & Community Listings

Additive constraint replacement so users can report closed, duplicate, or misplaced OSM fallback listings (`osm:n...`, `osm:w...`, `osm:r...`) and approved neighbor submissions (`biz_sub_...`):

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessListingReport"
  DROP CONSTRAINT IF EXISTS "BusinessListingReport_pantopus_id_check";

ALTER TABLE public."BusinessListingReport"
  ADD CONSTRAINT "BusinessListingReport_pantopus_id_check"
  CHECK (pantopus_id ~ '^(biz_[a-z0-9]{1,40}|osm:[nwr][0-9]{1,20}|biz_sub_[a-z0-9]{1,40})$');

COMMIT;
```

### 1.3 Step 6a: Neighbor-Submitted Storefronts (`BusinessListingSubmission`)

> **Founder decision gate:** Requires founder approval for a new table per `AGENTS.md`.

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public."BusinessListingSubmission" (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pantopus_id       text UNIQUE NOT NULL CHECK (pantopus_id ~ '^biz_sub_[a-z0-9]{1,32}$'),
  submitter_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  name              text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 160),
  category_group    text NOT NULL CHECK (category_group IN (
                      'food_drink','coffee','shops','groceries','home_services','health',
                      'beauty','auto','fitness','pets','kids','professional','other'
                    )),
  category          text CHECK (category IS NULL OR char_length(category) <= 80),
  street            text NOT NULL CHECK (char_length(trim(street)) BETWEEN 3 AND 200),
  city              text NOT NULL CHECK (char_length(trim(city)) BETWEEN 2 AND 120),
  state             text NOT NULL CHECK (state ~ '^[A-Z]{2}$'),
  zipcode           text NOT NULL CHECK (zipcode ~ '^[0-9]{5}$'),
  address_hash      text NOT NULL,
  lat               double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng               double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  geohash6          text NOT NULL CHECK (char_length(geohash6) = 6),
  phone_e164        text CHECK (phone_e164 IS NULL OR phone_e164 ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  website           text CHECK (website IS NULL OR char_length(website) <= 500),
  note              text CHECK (note IS NULL OR char_length(note) <= 500),
  status            text NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'approved', 'rejected', 'superseded')),
  superseded_by_id  text CHECK (superseded_by_id IS NULL OR superseded_by_id ~ '^biz_[a-z0-9]{1,40}$'),
  created_at        timestamptz NOT NULL DEFAULT now(),
  reviewed_at       timestamptz,
  reviewed_by       uuid REFERENCES public."User"(id) ON DELETE SET NULL
);

ALTER TABLE public."BusinessListingSubmission" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."BusinessListingSubmission" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."BusinessListingSubmission" TO service_role;

CREATE INDEX business_listing_submission_status_idx
  ON public."BusinessListingSubmission" (status, created_at);
CREATE INDEX business_listing_submission_approved_geo_idx
  ON public."BusinessListingSubmission" (geohash6)
  WHERE status = 'approved';

COMMIT;
```

**Mandatory server-side residential guard on insert:** Before accepting a submission, the API MUST:
1. Validate `(street, city, state, zipcode)` through `addressRegistry.lookupQuickly()`; reject if missing house number, PO box, or `use` is single-family residential.
2. Compute `address_hash` via `normalizeAddress` and check `HomeAddress` / `Home`; reject with `422 { code: 'residential_address' }` if a Pantopus home exists at that address.

---

## 2. Catalog SQLite & S3 Build Artifact Contracts

### 2.1 Additive Columns on `catalog.sqlite` (`places` table — still Schema v2)

Old readers ignore unknown columns; new readers inspect `PRAGMA table_info(places)` via `extrasOf(handle)` (same pattern already used for `category_group`):

| Column | Type | Added In | Semantics |
| --- | --- | --- | --- |
| `address_status` | `TEXT` (`NULL` \| `'verified'` \| `'pin_corrected'` \| `'unverified_street'`) | Step 4 | Result of Address Registry (NAD) validation. `NULL` on older files or home-like rows. |
| `permit_key` | `TEXT` (`NULL` on every other row) | Step 5 | The address of a storefront a public permit shows: `zip5\|house_num\|name\|pre\|suffix\|post\|unit` (`backend/services/propertyRecords/compactKey.js#permitKey`). On a row with `has_place_listing = 0` it is a pin made from the permit, on the map because this is set. On a listing it says that the permit is why its address is shown (§2.4). |
| `flag_reason` | `TEXT` (`NULL` \| `'unverified_street'` \| `'frozen_microsoft'` \| `'pin_corrected'`) | Step 7b | Why a live listing's address is worth reading its website for: its street isn't on record, it comes from a list last updated in 2025, or its pin had to be moved. The website check's work list (§2.5). |

`source_date` stays the existing column, now populated from the **winning address member's date** rather than `max(source_date)` across unrelated merged rows (Step 1).

### 2.2 Compact Address Registry Parquet (Step 4)

Exported beside `index/registry/` by `scripts/property-index/build-registry.cjs` under `index/registry-compact/<STATE>.parquet` (ZSTD compressed, ~2–3 GB nationwide across 51 files so `build.cjs` streams state-by-state within <2 GB RAM):

| Column | Type | Notes |
| --- | --- | --- |
| `state` | `VARCHAR` | Two-letter state code |
| `zip5` | `VARCHAR` | 5-digit ZIP |
| `house_num` | `VARCHAR` | House number without padding (e.g., `4011`) |
| `street_norm` | `VARCHAR` | `pre\|name\|suffix\|post` as the registry's own parser (`backend/services/propertyRecords/addressKey.js`) reads it, with one name for a highway (`HWY 101`). Made only by `backend/services/propertyRecords/compactKey.js`, which the catalog also reads a listing's street with. `businessTieRule.js#normalizeStreet` is a different key and doesn't match the registry: it keeps "172nd" where county records say "172" |
| `lat` | `DOUBLE` | Best-quality point (`rooftop` > `entrance` > `structure` > `site` > `parcel`) |
| `lng` | `DOUBLE` | Best-quality longitude |
| `quality` | `VARCHAR` | From `registryFormat.js` `QUALITIES` |
| `use` | `VARCHAR` | Land use classification (`commercial`, `mixed`, `residential`, `unknown`) |

### 2.3 Flagged Addresses Artifact (Step 4 → Step 7b)

Written to private bucket only: `build/<YYYY-MM>/flagged_addresses.parquet` (never public, never in CI artifacts):
`pantopus_id, name, state, city, zipcode, street, lat, lng, website, website_domain, source, ovt_dataset, ovt_version, source_date, flag_reason ('unverified_street' | 'frozen_microsoft' | 'pin_corrected'), pin_drift_m`.

### 2.4 Storefronts from Public Permits (Step 5)

`scripts/business-catalog/lib/storefronts.cjs` decides which permits make a pin; the list at the top of that file is the rule. In short:

1. **Allowed:** the source and the type of permit are in `publishable_pin` (`backend/config/publicRecordSources.js`), under the founder's sign-off (`PIN_SIGN_OFF`). A type not listed never makes a pin.
2. **Open to people:** not a person's name, a PO box, an apartment, a school, church, club, care home, caterer, food truck or an employer's cafeteria.
3. **On record:** the address is in the state's compact Address Registry, or the list's own point is in the address's ZIP and beside its street. A state without its registry file gets no pins. An inspection older than 400 days doesn't count.
4. **A place of business:** the registry says commercial or mixed; where it says nothing, other storefronts have to show it (how many depends on the permit; one salon or other kind people often run from home shows nothing). An address the registry has as residential never makes a pin.
5. **Nobody's home:** the server looks up every Pantopus home at a permit's address when it loads the exclusions and hides the pin (`backend/services/businessMap/homesAt.js`). OpenStreetMap's copy of a hidden, claimed or moved listing stays hidden too (`exclusions.current().taken`).

A permit whose shop already has a listing makes none. Where that listing's address was hidden only because a record's address looked like a home (07-data-design.md, section 8, rule 3), a permit that passes the same five checks at the listing's own address shows it: the listing gets the permit's `permit_key`, so the check for Pantopus homes covers it too (`counts.listings_shown_by_permit`). A shop at an address its chain's own store list gives is shown without a permit (`on_store_list` in the private `businesses.parquet`, `counts.listings_shown_by_store_list`).

The row of a pin keeps its `biz_*` id, its registry record and `phone_is_registry = 1`, so no phone is shown, and it takes nothing from other records of the same business: one of them may hold its owner's home address. The build stops if a pinned row breaks a rule, and `measure.cjs` checks the finished file again. `report.json` counts the pins by source and the refusals by reason (`counts.storefronts`), with no names or addresses.

Every reader asks `catalog.onMap(handle, row)` whether a row may be shown (a place listing, or a row with `permit_key`); place objects carry the answer as `on_map`.

### 2.5 Corrections from Businesses' Own Websites (Step 7b)

`backend/jobs/verifyFlaggedListings.js` runs every night in WA and OR (`WEBSITE_CHECK_STATES`) over the live file's rows with a `flag_reason` and a website. It asks no model and calls no paid service. The nightly jobs run in the worker, which opens the API's current file for as long as this one takes (`withCatalog` in `businessCatalog/watcher.js`; `scripts/deploy/backend.sh` gives both the same folder). The header of the job's file is the rule; in short:

1. **What counts:** an address the page states as data (`schema.org` JSON-LD) that a visitor can also read on it. A directory's page or a booking site's is not the business's own word.
2. **Whose it is:** the listing's own phone or name at that address. A site with several places corrects a listing only where one of them is surely this one, never with the head office.
3. **Where it is:** on record in the Address Registry, in the same town or ZIP or within 5 km, not a mailbox, not residential on record, not a Pantopus home, and not already listed there by either name, the listing's or the site's.
4. **When nothing shows it isn't a home** (no use on record, fewer than three other businesses within 60 m, no suite; or an apartment), the correction waits for an admin at `/app/admin/listings`. Every other one is in force at once.
5. **How long:** the site is read again each pass. A correction ends when its site names another place, when the listing no longer needs it, or after half a year without a confirmation. What an admin accepted, changed or refused stands.

**Checked by hand (December 22, 2026):** all 73,700 flagged listings of WA and OR with a website were asked. About 7,100 sites confirm the address the listing has, 34,900 state none as data and 27,800 didn't open or were gone. 182 gave a correction, 136 in force at once and 46 for an admin. Each was read against its own page and all 182 were right. Three wrong ones came up on the way; each made a rule stricter, and none of the three is made any more.

A correction is a `BusinessListingReport` with `override_source = 'website_verified'`, so it is shown, edited and removed like any other (§3.1, §3.2). `business_listing_report_website_once_idx` (`20261222071000_business_listing_website_corrections.sql`) allows one open or accepted correction from a website per listing, however many servers run. Pages are kept in `website-pages.sqlite` beside the catalog, which staging and production share; staging's run starts when production's is over, so each page is asked for once.

---

## 3. REST API Contracts

All existing endpoints preserve 100% backward compatibility with shipped Web, iOS, and Android apps.

### 3.1 Admin Report Accept + Override (Step 2)

`POST /api/admin/business-listing-reports/:reportId/accept` (Admin only)

Request body (all fields optional; omitting `override` preserves existing behavior):

```json
{
  "override": {
    "street": "4011 W 4th St",
    "city": "Washougal",
    "state": "WA",
    "zipcode": "98671",
    "lat": 45.604519,
    "lng": -122.376923,
    "serves_area": false,
    "note": "Verified against Pulte Homes website and NAD"
  }
}
```

- If `street` + `city` + `state` are provided and `lat`/`lng` are omitted, the server calls `addressRegistry.lookupQuickly()` to populate verified coordinates; returns `422 { code: 'geocode_required' }` if no point is found.
- Upserts `BusinessListingOverride`, marks the report `accepted`, emits `pg_notify('business_catalog_events', ...)`, and calls `exclusions.invalidate()`.
- Response `200`: `{ "report": { ... }, "override": { ... } }`.

### 3.2 Direct Admin Override CRUD (Step 2)

- `GET /api/admin/business-listing-overrides?limit=100&offset=0` → `{ "overrides": [ ... ] }`
- `PUT /api/admin/business-listing-overrides/:pantopusId` → accepts the same `override` body, upserts, broadcasts invalidation, returns `200 { "override": { ... } }`.
- `DELETE /api/admin/business-listing-overrides/:pantopusId` → deletes override, broadcasts invalidation, returns `200 { "deleted": true }`.

### 3.3 Read-Time OSM Listing Card & Report (Step 3)

- `GET /api/businesses/listings/:id` (`business_map` flag on, signed in):
  - Accepts `osm:n<id>`, `osm:w<id>`, `osm:r<id>`, and `biz_sub_<hash>` in addition to `biz_<hash>`.
  - Returns the **exact same `listing` JSON shape** defined in [CONTRACT.md §6](../business-discovery-map/CONTRACT.md#6-one-listing):
    - For OSM rows: `source_label: "OpenStreetMap"`, `hours_source: "openstreetmap"` (when `opening_hours` present), `claim_candidate_id: "osm:n<id>"` (already supported by `GET /api/businesses/find?candidate=osm:...` and `businessClaim/enrich.js`).
    - For Step 2 overridden rows: `source_date` reflects `override.updated_at` (`YYYY-MM-DD`).
  - Emits `ETag` and `Cache-Control: private, max-age=60, stale-while-revalidate=300`.
- `POST /api/businesses/listings/:id/reports`:
  - Accepts `osm:*` and `biz_sub_*` IDs with the same 6 `kind`s and rate limit (`30/hr`).
- Map attribution string (`map.js` & `listing.js`):
  - Updated from `'Listings: Overture Maps Foundation, AllThePlaces. Hours: © OpenStreetMap contributors'` to `'Listings: Overture Maps Foundation, AllThePlaces, © OpenStreetMap contributors'` (apps already display `attribution` dynamically from the API).

### 3.4 Neighbor Business Submissions (Step 6a)

- `POST /api/businesses/listings/submissions` (`business_map` flag on, signed in, rate limit `10/day` per user):
  - Body: `{ "name", "category_group", "category"?, "street", "city", "state", "zipcode", "phone"?, "website"?, "note"? }`
  - Validations: rejects PO boxes, missing house numbers, residential-only Address Registry hits, and existing Pantopus `Home` addresses (`422 { code: 'residential_address' }`); checks for obvious duplicate within 100 m + `namesAgree` (`409 { code: 'already_listed', existing_id }`).
  - Response `201`: `{ "submission": { "id", "pantopus_id", "status": "open", "created_at" } }`.
- Admin endpoints:
  - `GET /api/admin/business-listing-submissions?status=open`
  - `POST /api/admin/business-listing-submissions/:id/approve` (sets `approved`, broadcasts `pg_notify`, invalidates cache)
  - `POST /api/admin/business-listing-submissions/:id/reject`
