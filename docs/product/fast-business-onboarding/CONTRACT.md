# Fast business onboarding: the build contract (December 2, 2026)

Written by the coordinating session (worktree `fast-business-lookup-enrichment-db1cb2`) from the founder's plan
(`PLAN.md`, beside this file). **The plan is the
source of truth; this contract only pins down the shapes the plan leaves open, and who owns which files.** Where
this file and the plan disagree, the plan wins and you tell the coordinator.

Background, measured and designed earlier (read the parts your area needs):

- `docs/product/business-catalog-claim-plan-2026-11-11.md` (on `dev`)
- `docs/product/business-graph/*` on branch `origin/claude/business-graph-plan` (`git show origin/claude/business-graph-plan:docs/product/business-graph/07-data-design.md`).
  03-business-file-contract.md, 06-design.md and the 15 boards in `screens/*.png` (K1–K6, F1, F2, P1 are ours).
  The coordinator merges these docs into `dev` in the foundation PR (below).

## 0. Rules for every session

1. Read `AGENTS.md`. Branch from `origin/dev`, PRs with `--base dev`. Never touch `master`.
2. **Do not merge your own PRs.** When a PR is ready (green CI + real-app check done), SendMessage the coordinating
   session with the PR number and the full 40-character head SHA. The coordinator reviews the diff and merges, or
   sends findings (must-fix / should-fix / your call). Don't push to a PR the coordinator has said it approved without
   telling it first.
3. Everything new is behind the FeatureFlag rows `business_claim` and `business_file` (both off). With both off,
   every app and every existing response is exactly today's `dev`. Check that, don't assume it.
4. Privacy firewall (plan rule 2): `private_people` never leaves the server; select columns by name, never `*`, on
   `PublicBusinessRecord` in any code path that answers a client. Individual-name records are found only by licence
   number or phone. Home-like records and PO boxes never show a street.
5. No new unit tests (AGENTS.md). Update an existing test only if an intended change breaks it.
6. Verify in the real apps against a real local backend + local Supabase (see the `local-verification-stack`
   memory): copy `scripts/pulse/stream-runtime.sh` to your scratchpad and add your own stream (S1 `f1` base 61000,
   S2 `f2` 62000, S3 `f3` 63000, S4 `f4` 64000, S5 `f5` 65000, S6 `f6` 50000, S7 `f7` 51000, coordinator `f0` 52000;
   backend port = base + 100, web = base + 101). Stop it when done; the machine is shared by eight sessions. Kill only
   your own processes.
7. Keep credentials, raw owner names, real phone numbers from the state files, and downloaded data out of Git, PRs and
   screenshots. Downloaded source files live under `~/.pantopus-review/handoffs/fast-business-onboarding/data/` (not
   the repo), in a fresh folder per download.
8. Only the founder creates the S3 bucket, the EBS volume, Twilio/Foursquare/Lob accounts and keys. Build so that
   everything degrades cleanly when those are missing (logged once, feature answers "unavailable", nothing crashes).
9. Small PRs. Each says what was checked in which app and what could not be checked.
10. A new migration must be dated after the newest migration on `dev` when it merges: the staging release runs
    `supabase db push` without `--include-all`, so an older-dated file fails the release. Re-date it before asking
    for the merge if `dev` gained a newer one.

## 1. Sessions and the files each owns

Two sessions never edit the same file. If you need a change in another session's file, SendMessage the owner (or
the coordinator if unsure). Shared registration files get exactly one block each, as listed.

| Session | Owns (creates or edits) |
| --- | --- |
| **C · Coordinator** (this session) | Foundation PR: `supabase/migrations/<ts>_business_claim_foundation.sql` (table, evidence types, flags); `backend/utils/businessTieRule.js`; `docs/product/business-graph/**` (merged in from the plan branch) + `docs/product/fast-business-onboarding/*` (plan + this contract); `NEXT_STEPS.md` rows. Final audit and gap PRs. |
| **S1 · Server · public records** (Layer B) | `backend/config/publicRecordSources.js`; `backend/services/publicRecords/**` (loaders for every registry, the search, trust-line builder, nonprofit lookup); `backend/jobs/publicRecordsLoad.js`, `backend/jobs/businessFileAlerts.js` (F2); one block each in `backend/jobs/index.js` for those two jobs; `scripts/public-records/**` (manual load / dry-run CLI). |
| **S2 · Server · national catalog** (Layer A) | `scripts/business-catalog/**` (DuckDB + SQLite build); `.github/workflows/business-catalog.yml`; `backend/services/businessCatalog/**` (read-only SQLite reader, the hourly/startup watcher that downloads, checks SHA-256, swaps); one block in `backend/app.js` (or `backend/server` start) to start the watcher; the host bind mount in `scripts/deploy/backend.sh` (+ its test) and any Dockerfile change the SQLite reader needs; `backend/package.json` only if a dependency is added (tell the coordinator first). |
| **S3 · Server · website reader** (Layer C) | `backend/utils/safeFetch.js` (the SSRF-safe fetcher extracted from `backend/routes/linkPreview.js`, which you then switch to use it with no behaviour change); `backend/routes/linkPreview.js`; `backend/services/businessEnrichment/**` (robots.txt, JSON-LD/OG parser, hours normalizer, Claude draft pass). |
| **S4 · Server · claim, file, trust** | `backend/routes/businessClaim.js` (every route in plan §5 except the public-profile reads) and its mount in `backend/app.js` (one line, before `businessRoutes`); `backend/services/businessClaim/**` (find merge, claim ladder, codes, DNS/meta check, postcard flow, business file read/write, Stripe KYB cross-check, IRS nonprofit auto-approve); `backend/services/fastCheck/phoneProvider.js` (`channel`); `backend/routes/businesses.js` (Phase 0: `EMAIL_IS_PERSONAL`, publish vs PATCH; `trust_lines` on `/public/:username`); `backend/routes/businessPublicPage.js` (`trust_lines` on `/api/b/:username`); `backend/services/addressValidation/mailVendorService.js` (the `business_claim` flow); `backend/stripe/**` or wherever the Connect `account.updated` handler lives (KYB cross-check hook only); `backend/routes/businessVerification.js` if the ladder needs it; email template for the domain code. |
| **S5 · Web** | `frontend/apps/web/**` only. |
| **S6 · iOS** | `frontend/apps/ios/**` only. |
| **S7 · Android** | `frontend/apps/android/**` only. |

Interfaces between server sessions are the module APIs in §4. Build against them; until the provider's PR merges,
develop on top of its branch (stack your branch on it, or run its code in a detached worktree) and say so in the PR.

## 2. Data (foundation PR, owned by the coordinator)

Migration `supabase/migrations/20261202230000_business_claim_foundation.sql`, exactly the plan's §3.A DDL, plus:

- `CREATE INDEX public_business_record_ubi_idx ON public."PublicBusinessRecord" ((identifiers->>'ubi')) WHERE identifiers ? 'ubi';`
  and the same for `licence`, `ein`, `npi`, `usdot` (exact lookups by business number; contract 03 §3.1).
- `REVOKE ALL ON public."PublicBusinessRecord" FROM anon, authenticated;` (server-only; RLS on, no policies).
- `BusinessVerificationEvidence.bve_evidence_type_check` widened to today's seven (incl. `ein_verification`,
  `tax_exempt_letter`) plus `registry_phone_code`,
  `catalog_phone_code`, `domain_code`, `dns_txt`, `mail_code`.
- FeatureFlag rows `business_claim` and `business_file`, `enabled_globally=false`, `enabled_for_internal_team=false`.

`facts` JSON (S1 writes it; S4 and the apps read it through S4's answers). Every key optional; dates ISO `YYYY-MM-DD`;
money in cents:

```json
{
  "licence":   { "number": "LACAMGC123AB", "type": "Specialty", "specialties": ["Gutters"], "status": "ACTIVE",
                 "since": "2014-03-01", "expires": "2027-03-01", "suspended": { "from": "…", "to": "…" } },
  "bond":      { "company": "…", "amount_cents": 3000000, "status": "current", "effective": "…", "expires": null, "cancelled": null },
  "insurance": { "company": "…", "amount_cents": 100000000, "status": "current", "effective": "…", "expires": "2027-03-01" },
  "nonprofit": { "subsection": "03", "deductibility": "1", "ruling": "2009-06", "ntee": "B20", "foundation": "15" },
  "health":    { "taxonomies": [{ "code": "1223G0001X", "label": "General Practice Dentistry", "primary": true }], "credential": "…" },
  "carrier":   { "usdot": "1234567", "authority": "AUTHORIZED FOR HIRE", "power_units": 4, "drivers": 5, "safety_rating": "Satisfactory", "mcs150_date": "…" },
  "registration": { "entity_type": "LLC", "formed": "2012-05-04", "standing": "ACTIVE", "jurisdiction": "OR" },
  "trade":     { "kind": "childcare|liquor|cannabis|health", "number": "…", "status": "…", "expires": "…" }
}
```

`identifiers` keys: `licence`, `ubi`, `ein`, `npi`, `usdot`, `state_entity_id`. `source` values:
`wa_lni_contractor`, `or_ccb`, `irs_eo_bmf`, `nppes`, `fmcsa`, `or_sos`, `ny_dos`, `co_sos`, `ct_sos`, `fl_sunbiz`,
`wa_doh_health`, `wa_del_childcare`, `wa_lcb_liquor`. `kind` per the CHECK list.

`BusinessProfile.attributes` keys (no schema change): `catalog_ids` `{ pantopus_id, overture_id, fsq_id, osm_ref }`;
`file_overrides` `{ <line key>: { state: 'confirmed'|'fixed'|'hidden', value?, at, by } }`;
`claim` `{ method, at, record_id?, catalog_id? }`.

## 3. The tie rule (foundation PR, `backend/utils/businessTieRule.js`)

```js
shortenedNameMatch(stateName, listingName) → boolean   // every word of the state's shortened name is a prefix-or-
                                                      // consonant-skeleton of a word in the listing ("ENVIRNMTL CNSLTG")
namesAgree(a, b) → boolean                             // sameBusinessName(a,b) || shortenedNameMatch either way
normalizePhone(any) → '+1…' | null                     // re-exports fastCheck/phoneProvider.normalizeUsNumber
normalizeStreet(street, zip) → 'string key' | null     // house number + folded street words + 5-digit ZIP, no suite
tie(a, b) → 'tied' | 'offer' | 'none'
  // a, b: { name, phone_e164, street, zipcode }
  // tied : namesAgree AND (same phone OR same normalized street+ZIP)
  // offer: same phone only, or exactly the same folded name only  ("Is this also you?")
  // none : otherwise (a fuzzy name alone NEVER ties)
foldName(name) → string                                // the name_folded value S1 stores
```

## 4. Server module interfaces

All functions are `async` (callers always `await`), never throw on "source unavailable" (they answer
`{ available: false }` or `[]` and log once), and never return `private_people`.

### 4.1 S1 · `backend/services/publicRecords/index.js`

```js
searchRecords({ q, state, phone, licence, ubi, ein, npi, usdot, limit = 8 }) → RecordCandidate[]
getRecord(id) → ServerRecord | null          // server-only: includes phone_e164, address; never private_people
recordsSharingBusinessNumber(record) → RecordCandidate[]   // same UBI / EIN: one company, several licences
principalNamesMatch(recordId, personName) → boolean        // the only use of private_people (reviewer / claim check)
trustLinesFor(businessUserId, { today }) → { trust_lines, trust_source, trust_checked_on } | null
nonprofitByEin(ein) → ServerRecord | null
sourceLabel(source) → 'Washington L&I' | 'Oregon CCB' | 'IRS exempt organizations' | 'NPPES (CMS)' | 'FMCSA' | …
```

`RecordCandidate` (safe to send to an app):
`{ id, source, source_label, kind, name, city, state, zipcode, street /* null if home-like, PO box or individual */,
licence, identifiers_public /* licence, ubi, ein, npi, usdot only */, status, since /* year */, valid_until,
phone_hint /* '(360) •••-•142' or null */, has_phone, website_domain, checked_on /* fetched_at date */,
claimed /* business_user_id is set */, claimed_business_user_id, is_individual, is_home_like }`.

Search rules: name search uses `name_folded` trigram + prefix, excludes `is_individual` rows and `gone_at` rows;
licence/UBI/EIN/NPI/USDOT and phone are exact and do include individual rows. Ranking: exact identifier, then state
match, then similarity.

`trust_lines[]` item: `{ kind: 'licence'|'bond'|'insurance'|'registration'|'nonprofit'|'health_credential'|'carrier',
text, state: 'good'|'warn'|'bad', source_label, checked_on }`. `warn` = ends within 30 days; `bad` only from the
linked official record itself (plan rule 3). Only records linked to the business by a proof (`business_user_id` set),
plus records sharing that record's exact UBI/EIN.

### 4.2 S2 · `backend/services/businessCatalog/index.js`

```js
status() → { available, release, built_at, rows, path, sha256 }
search({ q, lat, lng, state, city, limit = 8 }) → CatalogPlace[]  // nearby (9 cells) → city → state → US
byPhone(e164, { limit = 5 }) → CatalogPlace[]
byDomain(domain, { limit = 5 }) → CatalogPlace[]
byId(id) → CatalogPlace | null      // 'biz_…' Pantopus id, 'ovt:<id>', 'fsq:<id>', 'atp:<id>'
```

`CatalogPlace`: `{ pantopus_id, ids: { overture_id, fsq_id, atp_id }, name, brand, category, categories[], street
/* null if home_like */, city, state, zipcode, lat, lng, phone_e164, website, website_domain, socials { facebook,
instagram, tiktok, x, yelp, … }, hours [{ day_of_week 0-6 (0 = Sunday), open_time 'HH:MM', close_time 'HH:MM' }] |
null, hours_source 'alltheplaces' | null, open_status 'open'|'closed'|null, confidence, source 'overture'|'foursquare'|
'alltheplaces', source_label 'Business listing', source_date, home_like, distance_m | null }`.

Local development: `BUSINESS_CATALOG_PATH` points at a local `catalog.sqlite`; S2 provides a one-command regional build
(`node scripts/business-catalog/build.cjs --states WA,OR --out <dir>`) that the other sessions use to get a slice.
Env: `BUSINESS_CATALOG_BUCKET`, `BUSINESS_CATALOG_DIR` (default `/var/lib/pantopus/business-catalog`).

### 4.3 S3 · `backend/services/businessEnrichment/index.js`

```js
enrichFromWebsite({ url, userId, signal, ai = true, known = {} }) → {
  website: { url, final_url, fetched: boolean, pages: number, reason: null|'robots_disallowed'|'timeout'|'too_large'|
             'not_html'|'blocked_address'|'fetch_failed'|'no_website', fetched_at },
  fields: Field[], suggested_hours: Hour[], suggested_catalog_items: Item[], suggested_categories: string[],
  suggested_entity_type: string|null }
```

`Field`: `{ key, value, source: 'website'|'website_ai_draft', source_label: 'Your website'|'Suggested from your website',
checked_on }`. Keys from the website: `description`, `tagline`, `public_phone`, `public_email`, `social_links` (object),
`logo_url`, `banner_url`, `price_range`, `cuisine`, `address` (object `{ street, city, state, zipcode }`), `name`.
`Hour`: `{ day_of_week, open_time, close_time, is_closed, source, source_label }`. `Item`: `{ name, kind (one of
CATALOG_ITEM_KINDS), price_cents|null (only if printed on the page), description|null, source: 'website_ai_draft' }`.
Limits are the plan's: 2 pages, 6 s total, 2 MB a page, robots.txt cached 24 h, UA `PantopusBot/1.0`, ~12 KB of text
to Claude (`DRAFT_MODEL`, effort `resolveEffort(…,'low')`), description 80–300 chars, ≤ 6 items, AI only when
JSON-LD is missing or sparse; any AI failure returns the deterministic part.

## 5. HTTP contract (S4 builds it; S5–S7 call it)

All JSON. Errors are `{ error: '<plain sentence>', code: '<code>', …extra }`. Every route needs a signed-in person.
With the route's switch off for the caller the route answers `404 { error: 'Not found' }` (the existing
`requireFeatureFlag`). The apps read the switches from `GET /api/feature-flags/business_claim` and
`/business_file` (`{ flagName, enabled }`) and show nothing new when off.

### 5.1 `GET /api/businesses/find?q=&lat=&lng=&state=&city=&phone=&licence=&business_id=` (business_claim)

`q` may be a name, a phone or a licence/UBI/EIN/NPI/USDOT number; the server tells which. `business_id` (optional)
marks results already linked to that business. At most 8 results, merged with the tie rule (tied entries fold into one
result; phone-only/exact-name-only become `maybe_also`).

```json
{ "results": [ {
    "candidate_id": "rec:<uuid>" | "cat:<pantopus_id>" | "osm:<osm ref>",
    "source": "public_record" | "catalog" | "map_place",
    "source_label": "Washington L&I" | "Oregon CCB" | "IRS exempt organizations" | "Business listing" | "Map place",
    "kind": "contractor_licence" | "nonprofit" | "health_credential" | "carrier" | "registration" | "place" | …,
    "name": "Lacamas Gutter Co", "category": "Gutter Service" | null,
    "street": "1234 NE 3rd Ave" | null, "city": "Camas", "state": "WA", "zipcode": "98607",
    "distance_m": 1200 | null,
    "licence": "LACAMGC123AB" | null, "status": "ACTIVE" | null, "since": 2014 | null,
    "phone_display": "(360) •••-•142" | "(360) 555-0142" | null, "phone_masked": true,
    "website_domain": "lacamasgutter.com" | null,
    "checked_on": "2026-12-02",
    "already_claimed": false, "claimed_by_this_business": false,
    "also": [ { "candidate_id": "cat:biz_…", "source_label": "Business listing" } ],
    "maybe_also": [ { "candidate_id": "rec:…", "name": "…", "source_label": "Oregon CCB", "reason": "same_phone" } ],
    "available_proofs": ["registry_phone", "catalog_phone", "domain_email", "dns_txt", "mail_code", "document"]
  } ],
  "sources": { "records": "ok" | "unavailable", "catalog": "ok" | "unavailable", "map": "ok" | "unavailable" } }
```

Registry phones are always masked (last 3 digits); catalog/map phones are public and shown whole. `available_proofs`
is ordered fastest first: `registry_phone` (record with phone) → `domain_email` (a website domain on the record or
listing) → `dns_txt` (a website) → `catalog_phone` (catalog/map phone, no registry phone) → `mail_code` (a street, not
home-like) → `document` (always).

### 5.2 `POST /api/businesses/enrich-preview` (business_claim) `{ candidate_id, source, website_url? }`

```json
{ "candidate_id": "…",
  "fields": [ { "key": "name", "value": "Lacamas Gutter Co", "source": "wa_lni_contractor", "source_label": "Washington L&I",
                "checked_on": "2026-12-02", "official": true } ],
  "official": [ { "kind": "licence", "text": "Washington contractor licence LACAMGC123AB · Active since 2014", "state": "good",
                  "source_label": "Washington L&I", "checked_on": "2026-12-02" } ],
  "suggested_hours": [ { "day_of_week": 1, "open_time": "08:00", "close_time": "17:00", "is_closed": false,
                         "source": "website", "source_label": "Your website" } ],
  "suggested_catalog_items": [ { "name": "Gutter cleaning", "kind": "service", "price_cents": null, "description": null,
                                 "source": "website_ai_draft", "source_label": "Suggested from your website" } ],
  "suggested_categories": ["Gutter cleaning"], "suggested_entity_type": "home_service",
  "location": { "street": "…" | null, "city": "Camas", "state": "WA", "zipcode": "98607", "lat": 45.58, "lng": -122.4,
                "home_like": true, "service_area_suggested": true },
  "website": { "url": "https://…", "fetched": true, "reason": null } }
```

Field keys: `name`, `legal_name`, `description`, `tagline`, `categories`, `entity_type`, `public_phone`,
`public_email`, `website`, `social_links`, `address`, `logo_url`, `banner_url`, `price_range`, `cuisine`,
`founded_year`. Several entries may share a key (one per source); the server orders them by the plan's rule (official
record tied by number → listing with the newest date → website → AI draft) and the app pre-selects the first.
Field `source` values: `wa_lni_contractor`… (record sources), `overture`, `foursquare`, `alltheplaces`, `osm`,
`website`, `website_ai_draft`. Cached 15 minutes per (person, candidate, url); rate-limited.

### 5.3 Claim routes (business_claim; `actingForBusiness` with `profile.edit`)

The wizard creates the business as a draft first (`POST /api/businesses/create-full`, prefilled), then proves it.

| Route | Body | 200 answer |
| --- | --- | --- |
| `POST /:businessId/claim/phone/start` | `{ record_id? , catalog_id?, channel: 'sms'|'call' }` (one of the two ids) | `{ evidence_id, method: 'registry_phone'|'catalog_phone', channel, target_hint, expires_at, resend_after_s, sends_left_today }` |
| `POST /:businessId/claim/phone/confirm` | `{ evidence_id, code }` | `ClaimResult` |
| `POST /:businessId/claim/domain/start` | `{ email, record_id?, catalog_id? }` | `{ evidence_id, method: 'domain_email', target_hint: 'j•••@lacamasgutter.com', expires_at, resend_after_s, sends_left_today }` |
| `POST /:businessId/claim/domain/confirm` | `{ evidence_id, code }` | `ClaimResult` |
| `POST /:businessId/claim/dns/start` | `{ record_id?, catalog_id?, domain? }` | `{ evidence_id, method: 'dns_txt', domain, txt_record: 'pantopus-verify=<token>', meta_tag: '<meta name="pantopus-verify" content="<token>">', expires_at }` |
| `POST /:businessId/claim/dns/confirm` | `{ evidence_id }` | `ClaimResult` (or `422 not_found_yet` with `{ checked: ['dns','meta'] }`) |
| `POST /:businessId/claim/mail/start` | `{ record_id?, catalog_id?, location_id? }` | `{ evidence_id, method: 'mail_code', address_hint: '1234 NE 3rd Ave, Camas', expected_by: 'YYYY-MM-DD', resend_after_s }` |
| `POST /:businessId/claim/mail/confirm` | `{ evidence_id, code }` | `ClaimResult` |
| `GET /:businessId/claim/status` | — | `{ verification_status, identity_verification_tier, linked_records: RecordCandidate[], catalog_ids, pending: [{ evidence_id, method, target_hint, expires_at }] }` |

`ClaimResult`: `{ verified: true, verification_status: 'government_verified'|'document_verified',
identity_verification_tier: 'bi4_authority'|'bi3_documented', linked: { record_id|null, catalog_id|null },
filled: ['public_phone','hours',…], business: { id, username, name, is_published } }`.

Refusals (sentence + code; the apps show the sentence and act on the code):
`409 record_linked { support_url }`, `422 no_phone_on_record`, `422 no_domain_on_record`, `422 free_email_domain`,
`422 domain_mismatch`, `422 no_street_for_mail`, `422 home_address` (businessAddressService refuses), `403 wrong_code
{ tries_left }`, `410 code_expired`, `429 too_many_codes { retry_after_s }` (3 sends a day per business, or resend
cooldown), `429 too_many_tries` (5 wrong codes lock that evidence), `503 could_not_send`, `503 proof_unavailable`
(the provider isn't configured on this server: Twilio keys, mail vendor). Codes: 6 digits, 10 minutes, stored
hashed (HMAC) in `BusinessVerificationEvidence.metadata`, never logged.

Status earned (plan §4): registry phone → `government_verified` + `bi4_authority`; domain email, DNS/meta, catalog
phone (after address + conflict checks), mailed code → `document_verified` + `bi3_documented`, each only when the
proved domain/phone/address matches a record or listing. IRS EO-BMF match by EIN → the existing nonprofit
verification is approved without a human (fee rules read it where they already do). A status never goes down.
Confirm fills only blank profile/location/hours fields, saves `attributes.catalog_ids` / `attributes.claim`,
recalculates completeness.

**Amendments agreed during the build (December 2–3):**
- A mailed code lasts 30 days with a 5-day resend wait; a DNS/meta token lasts 7 days (and stays the same while one is
  waiting for that domain). Phone and email codes stay 10 minutes.
- `ClaimResult` may carry `nonprofit_verified: true` (a 501(c)(3) approved by EIN on the IRS list at the same time).
- Extra refusals: `400 bad_target` (unknown id), `400 bad_email`, `404 not_found`, `429 rate_limited` (route limiter).
- Domain email and DNS/meta proofs are refused, and left out of `available_proofs`, for a domain shared by many listings
  or a brand (a chain store's domain proves a job at the chain, not the store) and for a site on a shared host (social
  pages, ordering, booking and menu platforms, free site-builder subdomains). The proving domain (the email's, or the
  one DNS is read on) must be the site's own domain or one under it (`mail.joescafe.com` for `joescafe.com`), never one
  above it: `food-ts.com` never proves `cafenatalia.food-ts.com`.
- Map-place facts at prefill (opening hours, wheelchair access, outdoor seating) come first from the venues index the
  place picker reads, and when it has nothing for the place, from a one-place Overpass lookup, cached a day, 8 s
  deadline (it runs beside the website reader).
- `website` sent to create/create-full/PATCH must be a full http(s) URL (a `dev` rule since ebacd82d8c); the apps send
  `https://` + a bare domain.
- Owner response to bad news (plan rule 3): official file lines carry `can_respond: true` and `response: { text, at } |
  null`; `PATCH …/file { key, action: 'respond', value: '1–280 chars' }` / `{ key, action: 'unrespond' }`; stored at
  `attributes.file_overrides[key].response`; public `trust_lines[]` items may carry `response: { text, at }`.
- Public pages answer `trust_lines` (possibly `[]`) whenever `business_claim` is on for the viewer; the apps draw nothing
  for `[]`. `verified_by` stays null for an owner's own proof. /find record results carry `category`.
- Migrations are dated after `dev`'s newest when merged: staging applies them with `supabase db push`, which refuses an
  older unapplied file.

### 5.4 Business file (business_file; `profile.edit`)

`GET /api/businesses/:businessId/file` →

```json
{ "lines": [ { "key": "public_phone", "label": "Phone", "value": "(360) 555-0142", "source": "wa_lni_contractor",
               "source_label": "Washington L&I", "checked_on": "2026-12-02", "status": "confirmed",
               "official": true, "can_fix": true, "can_hide": true,
               "source_value": "(360) 555-0142", "owner_value": null, "at": "2026-12-02T…Z" } ],
  "records": [ RecordCandidate ], "updated_at": "…" }
```

`status` ∈ `confirmed | found | fixed | missing | hidden`. Licence, bond and insurance lines: `can_fix:false,
can_hide:false` (confirm only). `PATCH …/file` `{ key, action: 'confirm'|'fix'|'hide'|'unhide', value? }` → the
same shape as GET. Overrides live in `attributes.file_overrides`, dated; a fix changes what the page shows, never the
record; the monthly rebuild never touches it.

F2 (S1's `businessFileAlerts`, nightly, behind `business_file`): one notification per (business, fact, expiry date)
when a linked licence/bond/insurance ends within 30 days or its status changes; in-app + push to the business's
owners, opening the file. Uses the existing notification service.

### 5.5 Public pages (business_claim)

`GET /api/businesses/public/:username` and `GET /api/b/:username` gain `trust_lines`, `trust_source`,
`trust_checked_on` (from `trustLinesFor`) when the switch is on for the viewer (globally, or for a signed-in viewer
on the beta list) and a record is linked. Off: the keys are absent.

### 5.6 Phase 0 (S4 server, S5–S7 apps)

- `EMAIL_IS_PERSONAL` (both create routes): when the email is the actor's own account email, create the business
  with `User.email = biz+<new business uuid>@internal.pantopus.com` (non-login) and `BusinessProfile.public_email =
  <typed email>`; the answer's `business.email` is the typed email. Check that no mail to a business account goes to
  the internal address (route it to `public_email` or the owners). No switch: this is a fix.
- Publish vs PATCH mismatch: S4 finds and fixes it (the requirements `POST /:id/publish` enforces must be ones the
  apps can satisfy through `PATCH`).
- Apps: catalog price in dollars (store cents), entity type + Unpublish on iOS/Android, mobile top-level categories
  Food & Drink · Beauty & Wellness · Shops & Markets · Clubs & Venues beside Home Services, web dashboard nav
  split-brain fix. No switch.

## 6. Screens (S5–S7)

K1 Find → K2 Is this you? (enrich-preview fires in the background on "This is my business") → create draft →
K3 Prove it (fastest proof first; 6-box code; "Call me instead"; "Try another way") → K5 when it can't (the six
error states inline) → K6 other ways (DNS/meta, postcard, document upload — the existing one —, "Skip for now" keeps
a draft) → K4 Proved + Confirm or fix (every field with its source badge and date, weekly hours, category chips,
address vs service-area toggle that hides a home's street, starter services, Publish). "My business isn't listed —
enter manually" opens today's wizard. A claim banner on an existing unverified business's dashboard opens K1 in claim
mode for that business. P1: the trust card on the public business page. F1: "Your business file" from the dashboard
(business_file). With `business_claim` off, the wizard and pages are today's.

Boards: `docs/product/business-graph/screens/{k1…k6,f1,f2,p1}*.png` and `06-design.md` (branch above). Keep each
app's design language (AGENTS.md); the boards are the content and order, not a restyle.
