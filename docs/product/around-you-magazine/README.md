# Around you Magazine: how it works and how to release it

Built December 2–3, 2026 on `feature/around-you-redesign` by five sessions (AYM-SERVER, AYM-SOURCES, AYM-WEB, AYM-IOS,
AYM-ANDROID) under the lead session. The build contract and the design files are outside the repo; this file is what
ships with the code.

Around you is the second half of Today (`At home | Around you`). It is now a local magazine for the place a person
reads from:
- an edition named for their town ("Camas, WA Edition");
- one lead story, the stories of the town, the county and the metro area;
- a Coming up shelf of local calendars, and Across `<State>`;
- a Story Reader with a Pantopus Brief per story, written by Claude from every outlet that covered it, citing each.

Stories whose brief a model wrote also get public pages at `pantopus.com/news/…`.

There is no new switch. The existing `AROUND_YOU` setting still turns all of Around you on or off. Apps already in
the stores keep working: every response field they read is still there, and everything new is added beside it.

Contents:
1. [End to end](#1-end-to-end)
2. [Places: four tiers](#2-places-four-tiers)
3. [Sources and how they are governed](#3-sources-and-how-they-are-governed)
4. [Stories: clustering](#4-stories-clustering)
5. [Pantopus Briefs and the rights rules](#5-pantopus-briefs-and-the-rights-rules)
6. [The magazine and the Story Reader API](#6-the-magazine-and-the-story-reader-api)
7. [Public news pages](#7-public-news-pages)
8. [Settings](#8-settings)
9. [Costs](#9-costs)
10. [Release runbook (founder)](#10-release-runbook-founder)
11. [Open items for the founder](#11-open-items-for-the-founder)
12. [Where the code is](#12-where-the-code-is)

## 1. End to end

1. **Where the person is.** A point (a home, a saved place, Today's location) is resolved offline into up to four
   places: its town, county, metro area and state (`geoResolver`). Its region rows are found, or made on the spot
   when it is the first person in a new county.
2. **What each place reads.** Each region has sources (`seeder_sources`):
   - government sites and calendars, the state's capitol outlet (and its listed statewide sources), local outlets;
   - federal feeds: weather alerts, earthquakes, wildfires, disaster declarations, road work, recalls, river gauges,
     the forecast office's discussion;
   - for a metro area, GDELT.

   Two readers fill the shared list `seeder_content_queue` with what they read:
   - the seeder Lambda (`pantopus-seeder`), for RSS, weather and earthquakes;
   - the worker's hourly Around you feeds job (`backend/jobs/aroundYouFeeds.js`, at :36), for everything else.
3. **Stories.** Every item becomes a curator post (so reactions, replies and saves work as on any post). The clusterer
   puts the items about one event into one story (`around_you_stories`), with each outlet kept as a cited source
   (`around_you_story_sources`).
4. **Briefs.** A story's brief is written by Claude under the rights rules: in code, not only in the prompt. It is
   written either when someone first opens the story, or ahead of time for the top stories of places people read.
5. **The magazine.** The four existing Around you routes add a `magazine` object to their first page. The apps draw
   the magazine from it. The Story Reader reads `GET /api/around-you/stories/:key`.
6. **Public pages.** A story with a model-written brief gets `pantopus.com/news/<state>/<city>/<slug>`, listed in the
   sitemap. The `/news` pages are covered in [the search guide](../../seo/README.md).

## 2. Places: four tiers

| Tier | Key | What it covers | Where it comes from |
|---|---|---|---|
| Town (place) | `place:<7-digit GEOID>` | An incorporated town with sources of its own | Census 2023 incorporated places (19,470 with a reach circle); outlines bundled for the 8,413 with a government site |
| County | `county:<5-digit FIPS>` | The county | Census county outlines (`countyShapes.json.gz`) |
| Metro | `metro:<5-digit CBSA>` | The Census metro or micro area (935) | Census Core-Based Statistical Areas (public domain), not Nielsen DMAs (licensed) |
| State | `state:XX` | The state and DC | Census |

- **Resolving a point** (`backend/services/aroundYou/geoResolver.js`):
  - Offline point-in-polygon on the bundled outlines; no outside call, and no point is ever logged.
  - Order: town, county, metro, state.
  - Regions from before the tiers (`clark_county`, `portland_metro`, keyless circles) still match.
- **Regions** are `seeder_config` rows with `geo_tier`, `geo_key` and `metro_code`
  (the migration ending `_around_you_tiers.sql`):
  - **States and DC:** made by the worker's daily check, each reading its capitol outlet, and any statewide source
    listed in `stateOutlets.js` `STATE_EXTRAS`, once the feed has read live.
  - **Counties:** made when the first person sets a place there: setting a location (`PUT /api/location`), adding a
    home, saving a place, or opening Around you for an area (`POST /api/saved-places/area/around`).
    A region from before the tiers in that county (Clark County's `clark_county`) becomes the county's region instead.
    It keeps its own sources and gains the weather-alert and earthquake feeds it lacks, then and in the worker's
    daily check.
  - **Metros:** made with their first county, or ahead of time with `scripts/seed-around-you-tiers.js --metros`.
  - **Towns:** get their own region only when the civic discovery finds a town site with feeds of its own. On the
    local rig it made regions for seven Clark County, WA towns (Camas, Vancouver, Battle Ground, Ridgefield,
    Washougal, La Center, Yacolt), four Lake County, FL towns and Jefferson, Iowa.
- **Caches:** every process keeps the active regions in memory. When a writer changes a region, it bumps
  `updated_at` (`touchRegions`). Each process checks the region count and the newest `updated_at` every 30 seconds and
  reloads when either changed. `geoResolver.onRegionsChanged(fn)` lets the magazine drop its page cache at the same time.
- **Data files** (`backend/data/`):
  - Built by `scripts/build-around-you-geo.js` from public Census files: `countyMetro.json`, `metros.json`,
    `countyShapes.json.gz`, `placeReach.json`, `placeShapes.json.gz`.
  - From the NCES CCD 2023-24 (public domain): `schoolDistricts.json.gz`.
  - From the Weather Service's county table c_16ap26: `countyOffices.json`, built by `scripts/build-around-you-offices.js`.

## 3. Sources and how they are governed

### Kinds of source

| Kind | Read by | Region | Rights |
|---|---|---|---|
| A state's capitol outlet (States Newsroom and partners; DC: The 51st), plus a checked statewide source where one is listed (Washington: InvestigateWest; California: the governor's own newsroom). Hawaii's and California's capitol outlets, and Hawaii's governor's newsroom, are paused by their own terms | Lambda | state | brief-only (no capitol outlet's licence covers a commercial brief; see [open items](#11-open-items-for-the-founder)); a governor's newsroom is public record |
| Local outlets' RSS feeds (found by the finder, added by hand, or from a permitted directory) | Lambda | county, metro, town | brief-only unless public record |
| Government sites: CivicPlus News Flash, Alert Center and calendars; other `.ics` calendars; school districts | feeds job (calendars), Lambda (RSS) | county, town | public record |
| Legistar meetings and agendas | feeds job | county, town | public record |
| Weather alerts (NWS) and earthquakes (USGS) at the county's own point | Lambda | county | public record |
| Wildfires (NIFC), disaster declarations (FEMA), state road work (WZDx; WSDOT with a key) | feeds job | county | public record |
| Rivers near flood stage (NOAA National Water Prediction Service gauges) | feeds job | county | public record |
| The forecast office's discussion (its synopsis or key messages, from forecast.weather.gov) | feeds job | county | public record |
| Federal recalls (FDA food and drugs, CPSC) | feeds job | state | public record |
| GDELT: other outlets' headlines naming the metro's places, each row naming its outlet (call letters such as KTVH, else the site's own name from its home page) | feeds job | metro | brief-only |

**Which states get a recall** (`feeds/recalls.js`). The recall's own record decides:
- **FDA:** its `distribution_pattern`.
  - A record that names up to 25 states (by name or postal code) goes to those states' editions, Class I or II.
  - One that says nationwide ("Nationwide", "throughout the United States", "all 50 states") goes to every state too,
    but only when it is Class I and not sold online only, at most 3 a run.
  - One that names more than 25 states goes to those states only, under the nationwide limits.
  - One that names no state and isn't nationwide ("Unknown at this time") goes nowhere.
- **CPSC:** the record's own "Sold At:" and "Sold Online At:" lines.
  - Stores or dealers in named states: those states.
  - Stores with no state named, or nationwide: every state, at most 3 a run.
  - Sold online only (Amazon, the firm's own site): nowhere.
- **The row's first sentence says where the recall went**, and the alert strip shows it: "Distributed in Washington
  and 22 other states", "Distributed nationwide", "Sold in Utah and 9 other states", "Sold nationwide".

Not read, and why:
- **USDA FSIS:** its API answers 403 to automated readers.
- **NHTSA:** it lists recalls per vehicle only.
- **NPS park alerts:** they need an API key (founder).
- **USFS:** it has no alerts API.
- **api.weather.gov:** its robots.txt asks every automated reader to stay out, so forecast discussions are read from
  forecast.weather.gov instead.
- **INN, LION Publishers, 6AM City, Axios Local directories:** their terms forbid reuse.

### Three tiers of approval (`services/aroundYou/sourceTiers.js`)

Every address is read by the server itself first. Feed addresses are never taken from a model. The checks: the
fetch guard (https, public addresses only, 20 seconds, 5 MB), robots.txt, does it parse, how many items, how recent,
how many name the place, and does a story page ask for a subscription.

- **Tier A, on by rule.** A government's own site:
  - `.gov`, `.mil`, a state's locality namespace under `.us`, `k12`;
  - or a site that `localGovernments.json` verified.

  Also on by rule: a state's capitol outlet and its listed statewide sources, the federal feeds, GDELT, and an outlet
  in a directory its publisher allows us to reuse. Government sites are public record (`civic_full`).
- **Tier B, on when every gate passes:**
  - It reads, and robots.txt allows us.
  - At least 3 items in 14 days (a calendar: 2 events in the next 30 days).
  - At least 40% of items name the place.
  - No subscription sign, and not a blocked site.
  - Claude's short screen calls it a genuine local source.

  A commercial outlet's stories are brief-only (`commercial_brief`).
- **Tier C, waiting on `/app/admin/sources`:** a source that reads but misses a gate (15–39% local, few items, a
  subscription sign, no screen answer). Below 15% local, it is noted as not local and never proposed.

### Finding sources for a new county (`services/aroundYou/sourceFinder.js`)

- While `AROUND_YOU_SOURCE_FINDER` is on, the hourly job hands the finder new county and town regions:
  - `ceil(AROUND_YOU_SOURCE_FINDER_RUNS_PER_DAY / 24)` a run, two at a time;
  - at most that many a day, counted over the last 24 hours.
- The finder asks Claude (`claude-sonnet-5-5`, with web search) for the county's own newsrooms, government sites,
  school districts, utilities, calendars and local newsletters. Television and radio go to the metro region.
- **The civic discovery runs regardless of the switch** (`feeds/civicPlus.js`). It reads, for two more counties a run:
  - the county's and its towns' government sites;
  - up to six school districts' sites.

  It turns on what they publish, and moves a town's own sources into that town's region.

### Health (`services/aroundYou/sourceHealth.js`)

- **Paused for review**, with the reason on the admin page:
  - 5 failed reads in a row;
  - or 30 days without a new item;
  - or robots.txt (or the site) now refusing automated readers.
- **Which sources are re-checked:**
  - Each RSS source is probed about every six hours.
  - Calendars and meeting sources are checked on every hourly read, robots.txt first.
- **Resuming:** a source the monitor paused comes back by itself once it reads again.
- **Quarantined:** a source becomes inactive (`quarantined`) after 5 counted readers' reports ("Not local", "Low
  quality") since its last review.
  - One person's reports on a source count once a day, so 5 reports in a day come from 5 people.
  - Who reported is told apart in memory only, for a day; no person is stored or logged.
  - Each report also lowers the source's health by 4.
  - A quarantined source's stories leave the magazine and the public pages (AYM-SERVER PR 7).
  - An admin's Resume brings everything back and resets the reports.
- **Rights:** on the worker's first hourly run, and whenever the monitor reads a feed, a government site is marked
  public record and a capitol outlet brief-only (one marked open licence before December 3 included).

### Pacing and robots

- **One pacer.** Every read the job makes goes through `pacedFetch` (`services/aroundYou/guardedFetch.js`): at least
  one second between two requests to one host in a process, a redirect's next request included.
  - Calendars are read six sites at a time.
  - GDELT waits six seconds after each answer and an hour after a 429.
  - A reader's own requests (opening a story) are never paced.
- **Measured on the local rig,** with a region for all 935 metros, 51 states and the test counties (1,000 regions):
  the hourly job ran in 80 seconds at a 214 MB peak, with every host's requests at least a second apart.

### Reader reports and the admin page

- The Story Reader's source menu posts `POST /api/around-you/sources/:storySourceId/feedback`
  (`not_local`, `low_quality`, `broken_link`). A broken link re-reads the feed at once.
- `/app/admin/sources` (admins):
  - every place by tier;
  - each source's tier, the rule or gates that turned it on, its health, last item and reports;
  - Needs review: proposals, paused and quarantined sources, with Resume and Turn off;
  - Find sources;
  - Add by hand, which tests the address before proposing it.

## 4. Stories: clustering

`services/aroundYou/clusterer.js` and `storyMatch.js` (AYM-SERVER):

- **No model is used.** Clustering runs on a page build and in the hourly history pass, over items not yet
  clustered. A page build also re-reads the listing, road-project and forecast rows already in stories and writes
  only what changed (a place, dates, a newer discussion).
- **An item seen again** is known by its key: a listing by its link, start and title; a road project by its source and
  title; news by its link, or by link and headline when the link is a site's front page.
- **Filing:** items are filed by place. A state outlet's go under its state; every other item under its region's key.
- **Families:** a town, its county and its metro area are one family. An item may join a story of a wider or narrower
  tier of its own family, under a stricter test, but never another town's or county's. A story joined by a wider
  tier moves up to that tier.
- **Same event:** within 72 hours, matched on rare words, road numbers and amounts; the outlets' summaries settle
  close calls. A later report within seven days joins the story's timeline and marks the brief due again: within
  3 hours of an entry it joins that entry, later it is a new dated entry. Until a brief exists, the newest report
  names the story.
- **Anchor post:** each story keeps the curator post of its earliest item, so reactions, replies and saves stay with it.
- **Listings, road projects and forecast discussions** are stories of their own, ready at once with a facts brief:
  - a listing carries an Add to Calendar action;
  - a listing keeps its event's own picture when the calendar gives one as a secure link (an `IMAGE`, or an `ATTACH`
    marked as an image; at most one; never on a `TERMS_FORBID` site), as the row's `media_urls`;
  - a calendar lists the events starting in the next 7 days, then up to 2 events under way (begun, running over more
    than one day, ending within 30 days), ending soonest first. A listing under way keeps the event's own start and
    says its last day: "<event> · Through Monday, Jan 4", and its row's text ends "Through Monday, January 4, 2027."
    (a whole-day DTEND is exclusive, so the last day is the day before), which the server reads as its end. Coming up
    shows at most 2 of them, after the week's new events;
  - a road project carries a closure action only when its record gives dates;
  - a forecast discussion is one story a day per forecast office (its county and metro share it), in the office's
    own sentences, following the office's newest discussion.

  None of them ever becomes a public page.

## 5. Pantopus Briefs and the rights rules

`services/aroundYou/briefGenerator.js` (AYM-SERVER).

**What it writes.** Claude (`AROUND_YOU_BRIEF_MODEL`, default `claude-sonnet-5-5`) writes, in structured JSON:
- a headline and dek;
- up to three "In 15 Seconds" bullets;
- sections, key facts and an action item;
- topics, a place to map and a figure for a stat hero.

**Rules enforced in code:**
- A commercial outlet's story is written from its headline and its feed's own summary only: never its page, never
  past a paywall.
- An official or open-licence page may be read in full, only where its robots.txt lets Pantopus in. (The only
  open-licence source today is Wikipedia's On This Day; the capitol outlets are brief-only.)
- At most 180 words from one commercial source, 260 from several, 450 when every source is official or open-licence.
- No run of more than 15 words copied from any source. A copying brief is rewritten once, and anything still copied
  is cut.
- Every paragraph and bullet cites its sources as `[n]`. A line without one is asked for again once, then dropped;
  on a single-source story it gets `[1]` itself. A citation to a missing source is removed. Nothing cited left means
  a facts-only brief.
- Asked for again: a headline over 16 words or ending in "…" (if it still fails, the outlet's own headline stays,
  never cut), and the words ruled out of the app's copy ("neighbor", "neighborhood"), which are then swapped for
  "area" or "people nearby".

**When and how often:**
- On first open; `?wait=1` waits up to 20 seconds.
- Hourly ahead of time: the 12 front-page stories of each place people read, plus every story several outlets
  carry, the lead and first rows first, paced per site.
- One Claude call per story however many people open it: a promise per process, plus a `generating` lease in the
  database.

**If a brief can't be written** (no key, the day's budget reached, an API error or timeout, or nothing usable after
one rewrite), the story gets a facts-only brief: which outlets reported what and when, each line cited. It is never
public, and is written over later, on an open or the hourly pass, once a writer is ready.

**Map pins:** the brief's place is looked up once and kept on the story as its map hero:
- an address with its number, or a crossing, with Mapbox geocoding: a whole match, relevance 0.9 or more, inside the
  region's range (see [open items](#11-open-items-for-the-founder));
- a part of town;
- a landmark, in Pantopus's own venues index (`VENUES_INDEX_URL`, built from OpenStreetMap; the API sends the credit
  "© OpenStreetMap contributors" as `hero.attribution`).

A street alone is never a pin. A story whose outlets gave a picture shows it as its hero (below); otherwise the hero
is, in order: the pin, the brief's figure, a figure in the headline, or the headline masthead. The pin and the figure
stay on the story for when no picture is left.

### Pictures (CONTRACT §7b, founder 2026-12-03: "they need to come back all of them everywhere")

`storyDto.storyPictures` (AYM-SERVER) picks a story's pictures for every surface: the hero, `StoryCard.thumbnail`,
`magazine.upcoming[].thumbnail`, `local_briefs[].thumbnail`, the public pages and their JSON-LD `image`.
- **Whose:** the pictures the sources' own feeds gave (`around_you_story_sources.thumbnail_url`): an official site's
  photo of its own work first, then the sources in citation order, one per source, at most 4.
- **How shown:** from the outlet's own https address, never copied, resized or re-hosted (founder, 2026-11-15); credited
  "Photo: <Outlet>", "Shown from <site>", linked to the outlet's article. A source without a web link lends none.
- **Never:** a left-out source's picture (quarantined, or paused by its terms), or any picture on a TERMS_FORBID site,
  also when a photo service serves it (`i0.wp.com/www.civilbeat.org/…`).
- **Posts:** a story's anchor post (what Pulse and the store apps draw, under the post's own outlet name and link) keeps
  only its own outlet's pictures: back-filled from its item, removed while that outlet is left out or when a picture sits
  on a TERMS_FORBID site (`magazine.followAnchorPictures`, after a read answers). Another outlet's photo shows only where
  it is credited.
- **Lighter copies** (`services/aroundYou/pictureSizes.js`, hourly job; coordinator 2026-12-03). Some feeds give only
  the full original (OPB 5,618 px, Willamette Week 6,000 px). The outlet's own article page usually declares a smaller
  copy of the same photo for link previews, and that copy becomes the source's picture. Guardrails:
  1. only the page's `<head>` metadata (og:image and its width, twitter:image, an image preload's srcset), reading
     stops at `</head>` or 128 KB; no page text is ever stored or used;
  2. robots.txt and pacedFetch, at most once per story source per process, never a TERMS_FORBID site; a 401/403, a
     non-200 or a redirect to a sign-in or subscription page is skipped; no cookie is sent, nothing signs in;
  3. only for a feed picture that is big (1,600 px or more by its address) or of unknown size;
  4. kept only when it is the same photo (same file id or stem, or the same resizer source id) and smaller;
  5. stored as the source's `thumbnail_url`; the credit and the link stay the outlet's.

  A process's first run (each deploy) looks at the sources of the stories still on a front page (72 hours, at most
  1,500 page reads); later runs at the last two hours.
- **Dead pictures** (same step): each new story source's picture is asked for once (its first byte only; robots.txt,
  pacedFetch, never a TERMS_FORBID site). Only a 404 or 410 drops it (never a 403, a 5xx or a timeout), so the story
  falls to its next source's picture or its usual hero. Once a day (the 11:00 UTC run) a dropped picture is asked for
  again from its item's feed row and comes back when it answers.

## 6. The magazine and the Story Reader API

**The magazine.** The four existing routes keep `{ available, area, sections, lists }` unchanged and, when
`available`, add `magazine`:
- `GET /api/hub/today/around`
- `GET /api/saved-places/:id/around`
- `POST /api/saved-places/area/around`
- `GET /api/homes/:id/around`

`magazine` holds:
- the edition, place and date labels;
- topic chips and the person's mutes;
- an alert strip (below);
- the lead and up to 12 local stories, upcoming events and up to 4 Across `<State>`;
- the coverage footer and a cursor for Earlier.

**The alert strip** is the most urgent row of the edition's Alerts, else its first road work:
1. a river flooding now (red "River flooding · <time of the reading>"), a wildfire, or a federal disaster notice;
2. an earthquake big and close enough to the reader's point: M6+ within 200 km, M4.5+ within 100 km or M3.5+ within
   25 km (one not yet placed only from M5.5). The seeder writes each quake's epicenter into its row from USGS's own
   GeoJSON, so a page never asks USGS; any other quake stays in the Alerts list;
3. a river near flood stage or forecast to flood (amber);
4. a recall that names the edition's own state ("Recall · Distributed in Washington and 22 other states").

A recall that reaches the place only as one of the whole country's stays in the Alerts list, off the strip. Rows of
equal rank keep a fixed order (their source's priority, then a stable tiebreak).

**Rivers and forecasts on the page:**
- A river gauge's row is in Alerts (old store apps list it too), named "National Water Prediction Service". It stays
  6 hours after the job last saw the river high.
- The On watch card for a quiet place lists "river gauges" among what was checked.
- A forecast discussion is a story in the Roads & weather chip and in Earlier, never on old apps' first page. A thin
  edition shows it after its road projects.

The chips' lists are the same routes with `?list=<id>&before=<cursor>`: Earlier is `list=all`, Events `list=events`.
Muted topics never show in the lead, the rows, Across `<State>`, Coming up or Today's rows. Mutable topics: Politics &
gov, Crime & safety, Sports.

**`/api/around-you`** (signed in):
- `GET /stories/:key`: one story; the key is its id, a post id in it, or its slug.
- `GET` and `PUT /preferences`: muted topics.
- `POST /sources/:storySourceId/feedback`: a reader's report.

**Today's top briefs:** `GET /api/hub/today` and `GET /api/hub/briefings/:id` add `local_briefs` (0–2), shown as
"Top local briefs around you" in the At home briefing.

**Links:**
- In-app: `/app/today/around/<story_id>`.
- Public: `/news/<state>/<city>/<slug>`.
- A story's post (`/posts/<id>`) opens the Story Reader in new app builds and shows the post in old ones.

**Today on the web** ("One Today", founder-approved December 3, [#5681](https://github.com/WangPantopus/amber-lattice-4729/pull/5681)):
`/app/today` is the one Today, as in the apps. At home holds the place's whole day (what Place › Today showed: hours
ahead, the forecast, Good day to…, air, alerts, sun, Coming soon) beside the briefing's own parts (top local briefs,
Needs you, Coming up at home), each shown once; Around you is the magazine. `/app/place/today` redirects to Today
(not permanent, `next.config.js`), and `/app/place/today?home=<another home>` keeps Place's page for that home.

## 7. Public news pages

`/api/public/news` (no session; `services/aroundYou/publicNews.js`, `routes/publicNews.js`):
- a story page, with `NewsArticle` structured data citing every source;
- a place's hub (at least three written briefs), with `indexable` (true when three of them are from the last
  month); a `before` cursor it never gave out answers 400 `BAD_CURSOR`;
- a post's story page;
- the sitemap list.

Only stories whose brief a model wrote are public. Listings, road projects, forecast discussions and facts-only
briefs never are. The web's `/news` pages, sitemap entries, share cards and tags are described in
[the search guide](../../seo/README.md).
Canonical links use `PUBLIC_WEB_URL` (default `https://pantopus.com`).

## 8. Settings

Every setting below is read by the backend API and worker. None is new for the apps.

| Setting | Default | What it does |
|---|---|---|
| `AROUND_YOU` | on in hosted staging, off elsewhere; production `1` since November 14 | All of Around you, including the hourly feeds job. `0` turns it off. Unchanged by this build. |
| `AROUND_YOU_SOURCE_FINDER` | on in hosted staging, off elsewhere | Lets the finder and the source screen call Claude with web search. Off, "Find sources" checks the capitol outlet only, and nothing else calls Claude for sources. |
| `AROUND_YOU_SOURCE_FINDER_RUNS_PER_DAY` | `100` (1–1000) | New county and town regions handed to the finder a day. |
| `AROUND_YOU_SOURCE_FINDER_MODEL` | `claude-sonnet-5-5` | The finder's and the screen's model (a value not starting `claude-` is ignored). |
| `AROUND_YOU_BRIEF_MODEL` | `claude-sonnet-5-5` | The briefs' model. |
| `AROUND_YOU_BRIEF_DAILY_TOKEN_CAP` | `3000000` | Claude tokens (input plus output) briefs may use in a UTC day, counted in memory by each process (a restart starts its count again). Each call is counted at 12,000 tokens before it is made, so a call never crosses the cap. At the cap, stories show facts-only briefs until the next day. `1` stops new Claude briefs; 0 or anything not a positive number means the default. |
| `ANTHROPIC_API_KEY` | (existing) | Needed for briefs, the finder and the screen. Without it, briefs are facts-only and the finder doesn't run. |
| `MAPBOX_ACCESS_TOKEN` | (existing) | Map pins for streets and addresses in briefs. |
| `VENUES_INDEX_URL` | the repo's `places-index` release | Pantopus's own venues index, used for landmark pins (and by the place picker). Empty turns it off. |
| `WSDOT_ACCESS_CODE` | unset | Washington's live highway alerts (a free code WSDOT sends by email). Unset, Washington's road work still comes from the federal registry. |
| `PUBLIC_WEB_URL` | `https://pantopus.com` | The site public news links are built on. |

Fixed in code, no setting:
- GDELT: 6 seconds after each answer, an hour's pause after a 429, up to six metros a run (those people read first).
- Health: 5 failures, 30 days, 5 reports.
- The one-second pacing.
- Rivers: gauges within 3 km of a county's line. Priority 1 (first on the strip within a severity) only for a gauge
  flooding now inside the county.
- Forecast discussions: each office read at most every 2 hours.

## 9. Costs

Prices as published on Anthropic's pricing page on December 3, 2026; check before relying on them.

- **Claude Sonnet 5.5:** $2 per million input tokens, $10 per million output tokens, cache reads $0.10 per million;
  web search $10 per 1,000 searches, its results counted as input tokens.
- **Briefs:** thinking is always on with Sonnet 5.5 (effort medium for the hourly batch, low for a reader's open) and
  bills as output, within 6,000 output tokens a call. A typical call is about 3,000–8,000 tokens in and 1,000–3,000
  out: about $0.02–$0.05. A reply that breaks a rule costs a second call. Each call reserves 12,000 tokens against
  the day's cap before it starts; the cap counts the tokens really used.
  - At most 3,000,000 tokens a day per process (`AROUND_YOU_BRIEF_DAILY_TOKEN_CAP`). The API and the worker each count
    their own, so the ceiling is 6,000,000 tokens a day: at about $4.70 a million (two tokens in for one out), about
    $25–35 a day.
  - The count is kept in memory, so a restart (every deploy) starts it again, and a second API process would add its
    own cap. Real use is what the read editions' front pages need. Set an Anthropic Console spend limit as the hard
    ceiling.
- **Finder:** a run (one new county) stops at 400,000 tokens and 24 searches, about $1.50 at most. Measured runs used
  21k–36k input tokens (mostly cache reads), 1.5k–1.8k output tokens and 1–8 searches: about $0.05–$0.20.
  - At most `AROUND_YOU_SOURCE_FINDER_RUNS_PER_DAY` runs a day (100), and only for counties no one read before.
  - Each run logs `Around you source finder run` with its tokens and searches.
- **Source screen:** one small low-effort call per finder run.
- **Mapbox geocoding:** at most one lookup per written brief (landmarks use the venues index), again each time a
  brief is rewritten. Temporary geocoding is free up to 100,000 requests a month, then $0.75 per 1,000. See the open
  item on storing pins.
- **Everything else is free and keyless:** NOAA, NWS pages, USGS, FEMA, NIFC, the work-zone registry, FDA, CPSC,
  Legistar, GDELT, government sites. WSDOT and NPS keys are free.

## 10. Release runbook (founder)

Only the founder merges into `master`, deploys the seeder, changes hosted settings or runs scripts against hosted
databases.

### Before `feature/around-you-redesign` goes into `dev`

1. Its three migrations (names ending `_around_you_tiers.sql`, `_around_you_stories.sql` and
   `_around_you_tiers_pilot_sources.sql`) must sort after every migration on `dev`.
   - **The coordinator renames the three once,** as the last step before the PR into `dev`. They sort after `dev`'s
     newest migration at that moment (on December 3, `20261203011500`, so later), keeping their order and suffixes.
     The coordinator also updates the local rig's migration ledger. They have reached only local databases.
   - **Not earlier:** in a PR into the feature branch, `scripts/db/check-migrations.cjs` treats the branch's
     migrations as applied, so a rename there fails "Applied migrations are immutable". Merging `dev` into the branch
     keeps their names (that PR's migration check is expected to be red: `dev`'s older files don't sort after the
     branch's newest).
   - **You confirm** two things: `git ls-tree --name-only origin/dev supabase/migrations | tail -3` lists nothing that
     sorts after them, and the feature → `dev` PR's "Deployment and migration safeguards" check passes. Then the
     deploy's `supabase db push` takes them without `--include-all`.
2. Open one PR from `feature/around-you-redesign` into `dev` and merge it as a merge commit once CI is green.

### Staging

1. **Automatic on merge to `dev`:** the Deploy Backend workflow applies the migrations, then rolls out the API and the
   worker. Vercel deploys the web. Check that the run's "Release backend" job succeeded. The migrations:

   | Order | File (date prefix as on the branch) | What it adds |
   |---|---|---|
   | 1 | `…_around_you_tiers.sql` | Region columns (`geo_tier`, `geo_key`, `metro_code`, `last_opened_at`) and source columns (`auto_approved`, `rights_tier`, `health_score`, `consecutive_failures`, `last_item_at`, `user_flag_count`). New review states and source types. Keys and public-record marks for the existing Clark County and Portland regions. |
   | 2 | `…_around_you_stories.sql` | `around_you_stories`, `around_you_story_sources` (RLS on, server only), `seeder_content_queue.published_at` and `story_id`, two more source topics. |
   | 3 | `…_around_you_tiers_pilot_sources.sql` | Seven Clark County and Portland feeds (C-TRAN, TriMet, Portland Mercury, BikePortland, Bridgetown Bites, Eater Portland, Oregon ArtsWatch). |

2. **Deploy the seeder Lambda after the backend** (its fetcher writes `published_at`, which the migrations add, and quake epicenters):
   ```bash
   cd pantopus-seeder
   python3.13 -m venv .venv && .venv/bin/pip install -r requirements.txt   # once
   PATH="$PWD/.venv/bin:$PATH" ./deploy/build.sh   # copies src into build/ and runs the seeder's tests
   cd deploy
   sam build --use-container
   sam deploy --config-env staging
   ```
3. **Settings:** staging's `APP_ENV=staging` already turns on `AROUND_YOU` and `AROUND_YOU_SOURCE_FINDER`.
   `ANTHROPIC_API_KEY` and `MAPBOX_ACCESS_TOKEN` exist. Optionally set the brief cap and finder budget lower for the
   first days, and `WSDOT_ACCESS_CODE`. A setting changes only when the containers are replaced: redeploy the running
   image through Rollback Backend (below) with its own digest.
4. **Nothing has to be pre-seeded.** On the worker's first hourly run, the state regions are checked and made, and
   counties are made by the first person in each.
   - Optional, to list every metro on the admin page first: on the staging server run
     `docker exec <the staging worker container> node scripts/seed-around-you-tiers.js --metros`. On the local
     database on December 3 it made 931 metro regions (each with its GDELT source) in 11 seconds with 3,987 database
     calls, so allow a few minutes on a hosted one. It first checks the state regions, reading each capitol outlet's
     feed that wasn't checked that day. It costs nothing.
   - `scripts/seed-around-you-directory.js` is only for a directory whose publisher allows reuse.

### What to check on staging

- **Worker logs:** each hour at :36, `Around you feeds` stats (regions, rows added, feeds skipped), the state regions
  checked (51 on), and no repeated errors. After a few hours, check `Around you source finder run` lines with tokens
  and searches.
- **The apps** (web, iPhone, Android), Today → Around you, as a made-up account in Clark County and one somewhere new:
  - an edition label, a lead, local rows, Coming up, Across `<State>` and the coverage footer;
  - a story's brief written within about 20 seconds, with its sources cited;
  - reactions and replies, a source's report menu;
  - Earlier and the chips.
- **`/app/admin/sources` as an admin:** the new county appears with its sources and tiers, and Needs review is sensible.
- **Public pages:** `https://staging.pantopus.com/news`, a place hub, a story page, and the sitemap. Only model-written
  briefs appear.
- **Real-model output** (the build used a stand-in): brief quality, no copied runs, citations, and the finder's
  proposals for a new county.
- **Costs after a day:** the Anthropic Console's usage, and Mapbox's.
- **Old store apps:** the Around you list still works.

### Production

1. After checking staging, promote `dev` to `master` with one PR merged as a merge commit. Deploy Backend applies the
   same three migrations on production, then rolls out.
2. Deploy the seeder: the same commands with `sam deploy --config-env prod`.
3. **Settings:**
   - `AROUND_YOU=1` is already set.
   - `AROUND_YOU_SOURCE_FINDER` stays off until you set `1`. Briefs need nothing new.
   - Decide `AROUND_YOU_BRIEF_DAILY_TOKEN_CAP` and an Anthropic spend limit first.
4. Optional: `--metros` as on staging, in the production worker container.
5. Run the same checks as on staging.

### Rolling back

- **Code:** run Rollback Backend with the previous release's digest (from that release's run summary), from `dev` for
  staging or `master` for production:
  `gh workflow run rollback-backend.yml --ref master -f target=production -f digest=sha256:<64 hex>`.
- **Database:** the migrations are additive and backward compatible. Leave them; older code ignores the new columns
  and tables.
- **Seeder:** check out the previous commit and run the same `sam deploy` again.
- **Without a code change**, through the settings (then redeploy the same image so they load):
  - `AROUND_YOU=0` turns off all of Around you;
  - `AROUND_YOU_SOURCE_FINDER=0` stops the finder;
  - `AROUND_YOU_BRIEF_DAILY_TOKEN_CAP=1` stops new Claude briefs (stories keep facts-only briefs).
  - An admin can turn off any source on `/app/admin/sources`.
- **Data the job made** (regions, sources, stories) can stay. It is read only while Around you is on.

## 11. Open items for the founder

- **Mapbox pins.** Briefs geocode with Mapbox's temporary endpoint (`mapbox.places`) and keep the pin on the story,
  including for briefs written ahead of time with no one reading. Mapbox's documentation says that endpoint must be
  triggered by user activity, and that storing results is its permanent endpoint (through Mapbox sales). Landmark
  pins don't have this problem: they come from the venues index (OpenStreetMap, ODbL), which may be stored with its
  credit. The options:
  - ask Mapbox for permanent geocoding;
  - keep pins only from the venues index;
  - or use a public-domain geocoder for addresses.
- **GDELT** answered 429 ("one request every 5 seconds") to almost every request from the build's machine, even
  after 16 quiet minutes, and again on December 3 at 02:17 and 02:31 UTC. It stays a best-effort backstop, pausing
  an hour after each 429. GDELT suggests its bulk web ngrams dataset for heavy users.
- **Directories:** INN, LION Publishers, 6AM City and Axios Local need written permission or a member export.
  CPB's station list (478 public radio and TV newsrooms) exists only in Internet Archive copies, whose terms say
  research use; it is kept outside the repo until you decide.
- **Capitol outlets' licences** (read December 3, 2026; all are brief-only now, headline and feed summary):
  - States Newsroom's 39 outlets: CC BY-NC-ND 4.0, not for commercial use and no adaptations.
  - CommonWealth Beacon, New York Focus, Capitol News Illinois and the Texas Tribune allow commercial republication,
    but word for word only.
  - CT Mirror, Spotlight Delaware, VTDigger, WyoFile, Honolulu Civil Beat and The 51st: permission, eligibility or
    nothing offered.
  - CalMatters: unclear (its guidelines and the licence on its articles disagree). Mississippi Today: not read
    (blocked).
  - None licenses a brief. Full-text briefs from these outlets would need their permission (a partnership would be
    `partner_full`).
- **Paused by their own terms; turn on only with the site's written permission** (terms read on each site, December 3,
  2026; the list is `TERMS_FORBID` in `backend/services/aroundYou/stateOutlets.js`):
  - **Honolulu Civil Beat** (Hawaii's capitol outlet): its terms of service forbid scraping and any AI use of its
    content.
  - **CalMatters** (California's): its terms of use forbid automated access to its site.
  - **Every State of Hawaii site** (`hawaii.gov`, `ehawaii.gov`), including the governor's newsroom: the State's terms
    of use forbid automated access, and commercial use of its data, without a written agreement with the State
    (requests go to the agency that runs the site). Hawaii's road work comes from the federal work zone registry on
    another host, so it still reads.
  - None of them is read, here or in production. Robots checks answer "no" for these sites without reading them, the
    finder never proposes them, the daily state check writes an outlet or statewide source on one as paused by its
    terms, and every hourly run first pauses any other row on one, whatever made it.
  - Hawaii's and California's editions keep their recalls, rivers, forecast discussions and county sources. Across
    California carries the governor's own newsroom (gov.ca.gov: the State of California puts its own content in the
    public domain; read since December 3), and its briefs say what was announced, by whom and when, never the office's
    praise of it. Across Hawaii is empty.
  - **To turn one on:** Approve it under "Paused or quarantined" on `/app/admin/sources`; a person's decision then
    stands. Or delete the site's line in `TERMS_FORBID` (and an outlet's `paused` line), and the next daily state check
    reads it again.
  - Their feeds also carry other outlets' stories (half of the Washington State Standard's), so a per-feed tier can't
    describe each story's rights.
- **Keys:** `WSDOT_ACCESS_CODE` (Washington highway alerts), and an NPS API key if park alerts are wanted.
- **Camas Public Library's calendar** is paused: its host's robots.txt now disallows every generic reader.
- **The seeder's NWS alerts** read api.weather.gov, whose robots.txt disallows automated readers. It is a documented
  public API and nothing changed in this build; noted only.

## 12. Where the code is

| Part | Files |
|---|---|
| Places | `backend/services/aroundYou/geoResolver.js`, `backend/services/seederProvisioningService.js`, `backend/routes/savedPlaces.js`, `backend/data/*`, `backend/scripts/build-around-you-geo.js`, `backend/scripts/build-around-you-offices.js` |
| Sources | `backend/services/aroundYou/sourceFinder.js`, `sourceTiers.js`, `sourceHealth.js`, `governments.js`, `stateOutlets.js`, `guardedFetch.js`, `directories/`, `feeds/*` (civicPlus, legistar, recalls, gdelt, rivers, forecastDiscussion, roadwork, wildfire, fema, ical, outletTags) |
| The hourly job | `backend/jobs/aroundYouFeeds.js` |
| Admin | `backend/routes/adminAroundSources.js`, `frontend/apps/web/src/app/(site)/(app)/app/admin/sources/page.tsx` |
| Stories, briefs, magazine | `backend/services/aroundYou/clusterer.js`, `storyMatch.js`, `briefGenerator.js`, `magazine.js`, `sections.js`, `storyDto.js`, `topics.js`, `publicNews.js`, `backend/services/aroundYouService.js`, `backend/routes/aroundYou.js`, `backend/routes/publicNews.js` |
| Seeder Lambda | `pantopus-seeder/src/handlers/fetcher.py`, `src/handlers/discovery.py`, `src/pipeline/dedup.py`, `src/pipeline/relevance_filter.py`, `src/pipeline/topic_dedup.py` |
| Web | `frontend/apps/web/src/components/hub/around-you/`, `src/app/(site)/(app)/app/today/around/[storyId]/`, `src/app/(site)/news/` |
| Scripts | `backend/scripts/seed-around-you-tiers.js` (`--metros`, `--county`), `backend/scripts/seed-around-you-directory.js` |
