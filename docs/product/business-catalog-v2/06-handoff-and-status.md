# Business Catalog v2: Handoff & Live Status

December 22, 2026 · **Status: every step (1, 1.5, 2, 3, 4, 5, 6a, 6b, 6c, 7a, 7b) is built and on `dev`, with the admin pages and an optional shared cache. Nothing of it is in production yet. What is left is the founder's: the promotion and the hosted settings in section 3.**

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
| [06-handoff-and-status.md](06-handoff-and-status.md) | This file — live merged-PR ledger, founder rollout checklist, what was checked and how, and what is left for later |

Related background docs already in the repository:
- [docs/product/business-discovery-map/CONTRACT.md](../business-discovery-map/CONTRACT.md)
- [docs/product/business-graph/07-data-design.md](../business-graph/07-data-design.md)
- [docs/product/business-graph/08-coverage-survey-waves-2-4.md](../business-graph/08-coverage-survey-waves-2-4.md)
- [docs/product/fast-business-onboarding/CONTRACT.md](../fast-business-onboarding/CONTRACT.md)

---

## 2. Completed & Merged PRs on `dev`

**None of these have been promoted to `master` yet** (`origin/master` is at `ed9eae3da9`; only the founder promotes `dev` -> `master` via a merge commit).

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
| **Handoff** | `#6442` | `79bfc25056` | This document |
| **Steps 2 & 6a, admin pages** | `#6473` | `d4e4935f8a` | `/app/admin/listings` on the web: what people reported, what they suggested, and every correction in force, each with a map, the listing's own record and one button per answer |
| **Step 4, second part** | `#6485` | `1770cab61e` | A listing's address is matched to the address registry with the registry's own parser (state routes, grid addresses, units, a wrong ZIP in the same town); the registry's few misplaced points are recognised and not used |
| **Step 5** | `#6568` | `bc1bf42af6` | Pins for shops and restaurants known only from public permits: the 5-gate Commercial Storefront Firewall (`scripts/business-catalog/lib/storefronts.cjs`), Clark County and King County inspections, WA and OR liquor licences, USDA SNAP and FDIC/NCUA branches; the card names the permit and its date |
| **Step 6c** | `#6610` | `75477b3206` | "Check your website" on a claimed business's file: phone, hours, address and description read from its own website, taken one by one or all at once (server and web) |
| **Phase B, code** | `#6616` | `e30dcd4a32` | Cached map answers survive as long as nothing changed, and servers can share them through Redis or Valkey (`BUSINESS_MAP_REDIS_URL`; unset, each server keeps its own) |
| **Steps 1 & 4, repairs** | `#6633` | `3a2ed4cbee` | AllThePlaces' new file format is read; a chain whose store finder broke keeps its stores for up to 60 days; book boxes, parks, airstrips, single charging posts and farms of fake pages are left out; a store named after its town gets its chain's name |
| **One listing per place** | `#6763` | `7e9ab1b894` | A company's branches no longer end up in one listing: a phone, an EIN or a UBI ties two rows only where they stand together; a listing's address that only a guess hid is shown when the chain's own store list or a storefront permit has it, and what hides one address of a company hides them all ([07-data-design.md](../business-graph/07-data-design.md), 3.3 and 8) |
| **Step 6b, repair** | [#6704](https://github.com/WangPantopus/amber-lattice-4729/pull/6704) | `b4d3d0623b` | The two cards of a finished task show on the web too, on both of its task pages; they were in a part no page drew |
| **Step 7b** | `#6771` | `454dd1531a` | `backend/jobs/verifyFlaggedListings.js`: every night the websites of flagged listings in WA and OR are asked where the business is, at no cost; see below |
| **Cards, repair** | `#6768` | `03b9ae0a6d` | A card a browser has seen isn't kept past the file it came from: its version mark is of all it says, not of the month. Before, a month's second build (and a place that had opened since) didn't show for people who had seen the card |
| **Step 3, repair** | `#6793` | `62fa1ecd54` | The map has OpenStreetMap's shops on its first look after a server start or a month's new file: the file is read when it arrives, not at the first question |
| **The monthly run, repair** | `#6867` | `2673f9dfb1` | Found by asking what the run of December 26 does that a rehearsal can't: with a last build to match, giving every listing its id ran out of memory at the country's size; a second build in one month counted old losses again, up to being refused; in rare cases two shops got one id, which stops the build. The job may now take 350 minutes and says how long each step takes |
| **Step 3, repair** | `#6869` | `499e6d3d4c` | OpenStreetMap's places go where the servers' key may read (`search/venues/` in the catalog's bucket); under `venues/` they would have been refused |
| **Step 3, the monthly places run** | `#6875` | `76f379e8cc` | It may take 350 minutes instead of 240: on December 4 it needed about 270 and was cut off |
| **Steps 4 & 5, repair** | `#6872` | `ce9fafa3b8` | The catalog build gets the address registry's settings, on `master` only. It had asked for them without naming the environment they are in |
| **Step 4, repair** | `#6873` | `dba6e63206` | The address registry's monthly run writes the catalog's copy of a state after the state's own release, in a process of its own, so trouble with it can't stop the registry's own refresh |
| **Steps 6a & 6c on the phones** | `#6845` | `1799745c60` | "Check your website" on iPhone and Android, and address suggestions in "Suggest a missing business" |
| **Every search** | `#6613` | `d738c8baae` | Every business in every search: Pantopus businesses found by name, kind, what they sell and description with no distance cut before the words (`find_businesses_by_text`, `pg_trgm` for mistyped names), and the listings (file rows as corrected, added businesses, OpenStreetMap storefronts) in `/suggest`, `/search`, `/discover?include_listings=1`, Pulse and the place picker, from one set of word rules (`searchWords.js`). `expanded_search` with its town, "Search this area" and the same catalog fallback in Order, book & shop and Discover on Web, iOS and Android |
| **Step 3, one shop under two spellings** | `#6884` | `4965af66cc` | A shop that OpenStreetMap writes another way than our file ("Jones Creek Brewery", "Jones Creek Brewing") is one pin, and either spelling finds our listing. On top of `#6613` |

---

## 3. What is left

### The founder's steps

The code waits for these. Everything below is on a console or a hosted service, so no session does it.

1. **Promote,** at the latest before December 26, 1:17 AM Pacific, when the monthly build runs from `master`; best before December 24, 7:17 AM (see 2). `dev` to `master` with a merge commit. ([#5924](https://github.com/WangPantopus/amber-lattice-4729/pull/5924), which had to go in first, has been on `dev` since December 22.) AllThePlaces changed its file format on December 19, and only the build on `dev` can read it (`#6633`); the build on `master` finds half of the stores, its own release checks refuse that file, and the servers keep the one they have.
2. **The address registry, for checked addresses and permit pins (Steps 4 and 5).** After the promotion: GitHub → Actions → **Address Registry** → Run workflow, branch `master`, as it stands (about 1 h 40 min). Its own run of December 24 failed: it asked Overture for a release that had been deleted ([#7081](https://github.com/WangPantopus/amber-lattice-4729/pull/7081) reads the newest one). No settings are missing: the four `PROPERTY_INDEX_*` ones are in GitHub's `property-index` environment, for `master` only, and the catalog build uses them from there (`#6872`). Please don't add them to the repository's own secrets, as this document said before: then every branch could use that key.
3. **One catalog build by hand, after 1 and 2** (three to four hours, free): Actions → **Business Catalog** → Run workflow, branch `master`, states empty, both boxes on ("Publish to the bucket" and "Publish a build the checks refuse"). When the registry runs by itself on the 24th, start this one after about 9:30 that morning. Started earlier it works too, only without checked addresses until the build of the 26th.
   - *First, a 12-minute check any session can do:* the same run with states `WA,OR` and both boxes off. Its log should say "address validation (2 states validated, 0 unavailable)". Then the settings and the registry's files work, and the long run is worth starting.
   - *Why:* Overture, the largest source, took in 2.3 million more US entries in December. That puts the total about 5% above the December 9 file, and 5% is the most the build publishes by itself.
   - *Why accepting is right this once:* the rehearsal of December 22 (section 4) was read for it. Every state grew, and no registry shrank by more than a twentieth. AllThePlaces had 71% of its December 9 rows, because a rehearsal can't see last month's copy, which fills in for the chains whose store finder broke; with it, it will be about 96%, going by Washington and Oregon.
   - *Afterwards:* the run's summary should say "Checks passed", or name "Total rows moved 5…%" as the only reason it would have refused. Any other reason there means a source was missing that day.
   - The scheduled build of December 26 then compares with this one and passes on its own, with whatever was missing. Skipping this step breaks nothing: if the scheduled build stops with that reason, the servers keep the file they have until this run.
4. **OpenStreetMap's places, after the promotion,** once: Actions → **Places Index** → Run workflow, branch `master`, "Publish" on. About an hour as a rule; its run of December 4 was cut off on a slow day, so the map still shows November's places, and it now has almost six (`#6875`). The servers then read them from S3 and keep a copy on their own disk (Step 3), instead of asking GitHub over the network for every new part of the map. If the run stops because Geofabrik, where the map data comes from, doesn't answer (it refused GitHub's machines for some minutes on December 22), run it again a little later.
5. **Foursquare's own data (Step 1), when wanted:** `secrets.FSQ_PORTAL_TOKEN`. Its file holds many more old entries, and they will show too, behind confirmed ones (decided December 22; end of section 4). The API server's 80 GB volume holds the old and the new files then too (about 60 GB); 100 GB ($1.60 more a month) would leave room for a second build within a day. The first build with it grows the total by more than the 5% limit, so it is refused on purpose: read its report, then run the workflow by hand with `accept_changes: true`.
6. **Optional:** `vars.WDC_PARQUET_S3_URI` for Step 7a. Its file has to be made and uploaded first (`scripts/business-catalog/sources/wdc.cjs`), from a public web crawl of late 2024, so it is the least urgent of these: in Washington and Oregon Step 7b asks the websites themselves. And `BUSINESS_MAP_REDIS_URL` once more than one API server runs (a hosted Valkey or Redis costs money each month; nothing needs it before that).

Step 7b needs nothing new: it starts by itself on the first file built from `master` after the promotion, since the file says which addresses to check. It looks each address up in the address registry, which the server reads from the same place as the county records (`PROPERTY_RECORDS_MANIFEST_URL`). On a server without that setting it makes no correction. The morning after, the worker's log line `business_catalog.websites_checked` says how many listings it asked about and what came of them; mostly `registry_unavailable` there would mean that the server can't read the address registry. It should: the servers' key may read everything beside the county records.

### Later, when there is a reason

- **Square and Toast (rest of Step 6c):** syncing a claimed business's menu and hours needs a developer account, an app review and an agreement with each of them.
- **A pre-baked disk snapshot per zone (rest of Phase B):** saves a new API server about the time of one catalog download. Worth it once servers come and go by themselves ([03-serving-caching-and-reliability.md](03-serving-caching-and-reliability.md)).
- **Step 8, a paid places dataset:** measure again once steps 2, 3 and 5 above are live. Needs a decision on spending.

---

## 4. What was checked, and how

### In the apps

On a private backend and database with a full Washington and Oregon catalog, as the person who uses the screen and as the one on the other side of it. Every change was looked at again after a reload or a restart of the app.

| Step | Web | iPhone | Android |
| --- | --- | --- | --- |
| **2** A wrong address is reported, corrected, seen by someone else, taken back | Yes, also undo and take up again | Yes, also on a second account and after closing the app | Yes, also on a second account and after closing the app |
| **3** A shop that only OpenStreetMap has: pin, card, report | Yes; an admin took one off and it was gone for everyone | Yes; an accepted "It's closed" took it off the phone, taking that back returned it | Yes; an accepted "It's closed" took it off the phone, taking that back returned it |
| **5** A shop known from a permit: pin, card, no phone | Yes; a home added at a pin's address took the pin off within 12 seconds | Yes, in Camas and in Seattle | Yes, in Camas and in Seattle |
| **6a** A missing business is suggested, approved, found by name | Yes, also refused and taken off again | Yes; a second person found it after the approval; an address that doesn't exist is refused in plain words | Yes; a second person found it after the approval; an address that doesn't exist is refused in plain words |
| **6b** The two "make a business page" cards | Yes, on both task pages; closing one keeps it closed | Yes, both sides of the task and the wallet; closing one keeps it closed | Yes, both sides of the task and the wallet; closing one keeps it closed |
| **6c** "Check your website" on a claimed business | Yes, one by one and all at once; five kinds of sites that can't be read | Yes, one by one and all at once, and still there after closing the app | Yes, one by one and all at once, and still there after closing the app |
| **7b** A correction waits for an admin, is accepted, is removed | Yes; the next night's run left the removed one alone | no screen of its own | no screen of its own |

### By hand, against data the build doesn't use

- **Permit pins (Step 5):** 50 of 436 pins drawn at random, at least 3 per list, against Washington's statewide parcel land use, Oregon's statewide zoning and the shops' own pages: 0 homes, 0 people, 0 registry phones in the answers.
- **Listings that newly show an address (one listing per place):** 60 of 12,274, drawn at random across the reasons, against the county's record of each address: 60 public places, no home. Three are shops on the ground floor of an apartment building. The 323 in the four smaller groups were read by name as well.
- **Corrections from websites (Step 7b):** 182 of 182 right, from all 73,700 flagged listings with a website ([02-data-and-api-contracts.md](02-data-and-api-contracts.md) 2.5).

### Builds and speed

- **Washington and Oregon,** the whole build with every rule: 1,953,186 listings, 1,026,456 of them live businesses, with 436 permit pins, in five and a half minutes on a Mac. After each build a script opens every permit pin by map, list, search and id with the new server code and with production's, and counts home-like, personal and pointless rows on the map: 0 of each.
- **The whole country,** a rehearsal on December 22 with everything `dev` had by then, nothing published: passes, 41.1 million listings, 32.7 million of them live businesses (84% of the Census count; 80% on December 9). It took 3 h 59 min (December 9: 2 h 46 min) and left 70 GB of the runner's disk free. A second run the same day had address checks in all 51 states as well, against made-up addresses, as many as the real registry has: it passed too, in 3 h 11 min. GitHub's machines differ that much from day to day, and the job may take 5 h 50 min. A rehearsal has no last build to match ids with, so that step was run on its own at full size on the same machine: 4 minutes, within memory (`#6867`). The files are 12.0 GB and 6.8 GB (December 9: 9.9 and 6.7), 6.9 GB to download. The server keeps the old pair for a day beside the new one, about 36 GB of its 80 GB volume. Every state has more live businesses than on December 9.
- **From the December 9 file to the new one,** tried with December 9's own code and data followed by today's: in Washington and Oregon the total grows by 3.3% and 1.4% of the ids are gone (the limit is 3% this once), in Texas by 3.1% and 1.1%, so both pass; in Idaho, Nevada, Utah and Arizona it is refused for one reason, the total (+5.4%). The box "Publish a build the checks refuse" was tried against a stand-in for the bucket: a refused build stays out and the servers' pointer keeps the old file; accepted, it is published; the next build compares with it and passes.
- **Speed gate** (`measure-map.cjs --slo`, 100 at once for 30 s): passes. Of the answers, 95 in 100 took at most 8.5 ms for the bubbles, 15.6 ms for pins and 15.6 ms for search (limits: 20, 80 and 100), 292,160 answers without a timeout, on the two-state file and a Mac that was busy with other work.

### Known, and left as it is

- **A question for the founder:** in Washington and Oregon about 24,500 listings still show no street or pin only because of a guess: some official record has the same address without a suite number, which looks run from home. Many are ordinary shops. Dropping that guess would show them, and with them some people's homes, so it needs an explicit yes. The build only stops guessing where a chain's own store list or a storefront's permit has the address.
- **Decided by the founder on December 22: places that have probably closed stay visible.** Of the entries Overture added in December, 62% in the two states come from Foursquare, and most are old. In Washington and Oregon, 33,473 of the 497,724 pins are known from nothing but a Foursquare entry last refreshed in 2025 or earlier; 7,200 of those are places to eat, drink or buy food.
  - *Food places are almost all gone.* King County publishes every place that may serve food today. Of the food places shown there, 43% of the Foursquare entries refreshed since November 2026 are on that list at their address and under their name, as many as of Meta's (41%). Of those last refreshed in 2025 or earlier it is 11 of 1,545, and at four in ten of their addresses another food business has the permit. Seattle's business licenses say the same (1.1% against 45% of Meta's).
  - *Other shops are mostly gone.* A license often carries the company's legal name, so even living shops rarely match (12.5% of Meta's); of the old Foursquare entries 2.5% do. Roughly one in five may still be there.
  - The recommendation was not to show a listing whose only source is a Foursquare entry that wasn't refreshed for a year. The founder decided to keep showing them, as the plan has it: old listings stay visible, behind confirmed ones ([01-architecture.md](01-architecture.md), row 8). Anyone can report one as closed, and an accepted report takes it off the map.
- **County records that call a shop's address a home:** about 15,800 of the listings shown in the two states, as many as before. Some 10,000 are in Jackson County, Oregon, whose record marks many business addresses so. Hiding by that record alone would take the shops of Medford off the map.
- **The build of January 26 may stop by itself.** From then on at most 1% of the ids may be gone in a month. Between its November and December releases Overture alone dropped 2 to 3% of its entries in the states tried, which would be about 1.2% of all our ids. If January is like that, the servers keep December's file. Read the run's summary, and if the ids are the only reason, run it by hand as in step 3.
- Multnomah County publishes no list of food inspections to download. Portland's food places come from the liquor and SNAP lists.
- A chain's store whose list gives no house number (about 200 in the two states) keeps no pin.
- "9th Street" and "Ninth Street" are two streets to the build: six shops in the two states have two pins because of it.
- Most small businesses' sites don't state their address as data, so Step 7b finds a correction for about 1 in 400 of the listings it asks.

