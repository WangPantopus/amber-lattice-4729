# The business map: build contract (December 9, 2026)

[The plan](README.md) says what and why. This page fixes what the four build sessions must agree on: the look, the
switch, the server's answers, and who owns which files. Where the plan and this page differ, this page wins. A session
that needs a shape changed asks the lead session; it doesn't change another session's files.

The four screens are drawn in [Pantopus business map](https://claude.ai/artifact/GY2MH33SydupXjLd6ZN8kg) (private; the
founder approved them on December 9).
Their sources are in [screens/](screens/): `web-full-map`, `phone-listing`, `phone-on-pantopus` and
`phone-zoomed-out` (`.dc.html`: read them as HTML for the exact layout, sizes, colours and words; they don't run outside
the design page). The businesses in them are made up.

## 1. The look: the Pulse map, for businesses

The founder, December 9: "reference the map of the Pulse screen, basically we want the same, just here for
businesses." The Pulse map (`pulse_reinvented`) is the model on every app. The map is the screen, and three things sit
on it:

| Part | On Pulse today | On the business map |
| --- | --- | --- |
| One top line | Scope pill, Map \| Atlas, the search lens | The search box ("Coffee, plumber, a name…") and, under it, one row of chips. No Atlas. On phones the side menu button sits at its left |
| The list | A sheet with three rests: peek (64 px: a grabber and one line), half (about 45%), full. It moves only by its header; scrolling the list never moves it. From 700 px wide it is a floating panel at the left, 380 px wide, that folds away; from 1,024 px on the web it is a window that can be moved and put away | The same sheet, the same rests, the same rules. Its header says "214 businesses here · 9 on Pantopus". A chosen business's card opens in it |
| The right edge | A rail of small round buttons | Locate me and zoom, and the sources line at the bottom |
| The peek deck | At peek, one card per pin, swiped while the map glides (iPhone and Android; the web's Pulse has no deck in use) | The same, one card per business, on the phones. On the web the sheet's peek is its one line |

Where the Pulse pieces live, to read first:

| App | Files |
| --- | --- |
| Web | `frontend/apps/web/src/components/reinvented/pulse/`: `ReinventedPulse.tsx` (the layout), `PulseMap.tsx` and `pulseMapEngine.ts` (Mapbox GL with the globe, Leaflet where it can't load), `PulseSheet.tsx`, `MapDeck.tsx`, `pulse.css` |
| iPhone | `frontend/apps/ios/Pantopus/Features/Feed/Reinvented/`: `ReinventedPulseView.swift`, `ReinventedMapPins.swift` (grid clustering), `ReinventedMapBox.swift`, the sheet in `ReinventedPulseView` (MapKit) |
| Android | `frontend/apps/android/app/src/main/java/app/pantopus/android/ui/screens/feed/reinvented/`: `ReinventedPulseScreen.kt`, `ReinventedPulseMap.kt`, `ReinventedPulseSheet.kt`, `ReinventedMapDeck.kt` (Google Maps) |

Rules for reuse:

- Use a Pulse piece as it is where it takes the business map's pins without change (the map engine, the box maths, the
  sheet). Where a piece is tied to posts and Moments, build the business one beside it in the same pattern and with the
  same numbers (rests, widths, timings, shadows, radii), so the two maps feel like one.
- **Pulse must look and behave exactly as it does today.** A change to a shared Pulse file is additive only and is
  checked on Pulse in the real app before the pull request.
- No Moments rings, no sky, night, beams, sound or time row on the business map. Its pins are the two kinds below.
- This replaces the plan's phone shell (`MapListHybrid`, 20/40/90): use the Pulse sheet's three rests instead.

Pins:

| Pin | Drawn as |
| --- | --- |
| On Pantopus (a business account) | A pill in the brand colour (`#0369A1`): the logo or first letter in a white circle, the name, a tick when `verified`. Always above listings |
| Listing | A 26 pt round pin, white ring, coloured by group; the group's icon from 15 zoom, its name from 16 |
| Chosen | Larger, with a soft halo, above everything |
| Count | A dark round bubble with a short number ("12.4k"); a tap flies in. Pantopus businesses in a wide view gather into one brand-coloured pill ("14 on Pantopus") |

## 2. The switch

One `FeatureFlag` row, `business_map`: off, chosen accounts, or everyone. Added off by a migration. The apps read it
the way they read `pulse_reinvented` (`GET /api/feature-flags/business_map`; anything but a clear `true` is off).

- **Off:** every app and every answer is exactly today's. The new routes answer 404; `listings=1` is ignored.
- **On for the person:** the way in appears where discovery lives today (the web sidebar and `/app/discover`; the
  phones' side menu), whatever the build key `business_directory` says, and it opens the map of section 1. The web
  sidebar had no Discover entry, so the web adds one after Messages, shown only while the switch is on. Only
  `/app/discover` with no search words and no scope opens the map; the top bar's search opens today's search.
- `business_directory` keeps hiding the rest of the old directory (the Discover hub, businesses in universal search,
  the Explore map's business layer) until the founder says otherwise.
- No tab is added or moved. The side menu button stays on the screen's top line on phones.
- While `open_gigs` is off nothing on the map leans on Gigs: no "Most hired nearby", no "Accepts gigs", and
  `pin_tier` is ignored.

## 3. Groups

The catalog's roughly 2,000 kinds fold into thirteen groups. The keys are fixed; the labels are the chips.

| Key | Chip | | Key | Chip |
| --- | --- | --- | --- | --- |
| `food_drink` | Food & drink | | `beauty` | Beauty |
| `coffee` | Coffee | | `auto` | Auto |
| `shops` | Shops | | `fitness` | Fitness |
| `groceries` | Groceries | | `pets` | Pets |
| `home_services` | Home services | | `kids` | Kids |
| `health` | Health | | `professional` | Professional |
| | | | `other` | (no chip) |

A business is in one group. The mapping is one module on the server, used by the monthly build and by the reader, so a
file built before the group column existed still answers with groups. Three more chips are filters, not groups: **Open
now** (`open_now=true`: only businesses known to be open), **On Pantopus** (`on_pantopus=true`: no listings) and
**Verified** (`verified=true`: only verified Pantopus businesses).

## 4. Which rows are ever answered

The server enforces this; an app never filters for privacy.

- Answered: catalog rows with a place listing that are live businesses, and Pantopus business accounts as today.
- A home-like row has no pin and no street anywhere. It appears only in search and the list, as `serves_area: true`
  with its city.
- Never answered: rows with no place listing (registry-only), individuals, closed listings, not-commercial kinds
  (worship, schools, government, ATMs, libraries, emergency), and suppressed listings (section 8).
- A listing whose id a Pantopus business holds (`attributes.catalog_ids.pantopus_id`) is left out of `listings`; the
  business's own marker stands for it.
- Never in any answer: a registry's phone, an owner's name, an email, a source id other than the Pantopus id.

## 5. The map answer

`GET /api/businesses/map` (public today; it now reads the caller with optional sign-in to check the switch).

New query fields, all optional: `listings=1`, `zoom` (Leaflet's scale, as the Pulse map engine speaks it), `groups`
(comma-separated keys), `open_now`, `on_pantopus`, `verified`. Without `listings=1`, or with the switch off for the
caller, the answer is today's, byte for byte.

With `listings=1` the answer keeps `markers`, `count` and `nearest_activity_center` and adds:

```json
{
  "listings_mode": "pins",
  "listings": [
    { "id": "<pantopus_id>", "name": "Corner Oven Bakery", "group": "food_drink", "category": "Bakery",
      "lat": 45.6, "lng": -122.4, "open_now": true, "brand": null }
  ],
  "cells": [],
  "listings_total": 214,
  "listings_truncated": false,
  "release": "2026-12",
  "attribution": "Listings: Overture Maps Foundation, AllThePlaces. Hours: © OpenStreetMap contributors"
}
```

- `listings_mode` is `pins`, `cells` or `zoom_in`. The server picks it from the zoom and how much is in view; an app
  draws what it is given and never decides this itself.
- `cells` (when the mode is `cells`): `[{ "cell": "c20f", "lat": 45.5, "lng": -122.6, "count": 12400 }]`, the point
  being where the bubble is drawn. `listings` is then empty.
- `zoom_in`: the view is too wide for the file on this server (one built before counts existed). The app says "Zoom in
  to see businesses".
- `listings` holds at most 400, the best first (the server's order); `listings_total` is everything in view after the
  filters, and `listings_truncated` says the cap cut some.
- `open_now` on a listing is `true`, `false` or `null` (hours not known). An app never guesses it.
- `listings_pending: true` (only when so): the first look at a place since the server started, and the shops only
  OpenStreetMap has are still being read. The app draws what came and asks again about 1.5 seconds later, three times in
  all, without a loading sign. Such an answer isn't kept by any cache.
- Each marker in `markers` gains `listing_id` (the catalog id it claimed, or null) and `group`. `groups` and `verified`
  filter the markers too; `on_pantopus=true` and `verified=true` leave `listings` empty (a listing is neither).
- Signed in, and while Moments and Business Moments (`business_moments`) are on for the caller, each marker also gains
  `active_moment_count` and `latest_moment` (section 11): how many live Business Moments the caller may see, and the
  newest, or `0` and null. Off, signed out, or when they can't be read, the two fields aren't there.
- `cell` is the bubble's geohash cell (its length says its size); `count` already leaves out claimed and hidden
  listings. `listings_total` in `cells` mode is the sum of the bubbles drawn.
- With `open_now=true` the bubbles are worked out row by row, so a wide view (below zoom 10, or more than about 60,000
  rows) answers `zoom_in`.
- No `zoom` sent: the server takes the zoom at which the box fills about 1,024 pixels.
- A server with no catalog file answers `listings_mode: "pins"`, no listings and `release: null`.

**The modes (set December 10 from a regional file: New York, Washington and Oregon, 1.25 million pins).**

| Zoom | Mode |
| --- | --- |
| 13 and closer | `pins` when the view holds at most 25,000 pinnable listings (an index-only count of its cells first, at most 60,000); else `cells` at 4.9 km cells (zoom 13) or 1.2 km cells (zoom 14 and closer) |
| 12 | `cells`, 4.9 km cells |
| 10–11 | `cells`, 39 km cells |
| 7–9 | `cells`, 156 km cells |
| 6 and wider | `cells`, 1,250 km cells |

A file without stored counts (§9) works bubbles out row by row from zoom 10 for at most 30,000 rows, and otherwise
answers `zoom_in`.

Measured on a laptop, the regional file on its disk, best of five (first answer in brackets):

| View (a 1,280 × 800 screen) | Zoom 17 | 15 | 13 | 12 | 8 |
| --- | --- | --- | --- | --- | --- |
| Midtown Manhattan | pins, 18,287 in view: 56 ms (66) | 25 bubbles: 3 ms | 13 bubbles: 6 ms | 45 bubbles: 1 ms | 0.2 ms |
| Downtown Seattle | pins, 2,200: 6 ms | pins, 10,650: 29 ms (31) | pins, 21,040: 57 ms (59) | 1 ms | 0.2 ms |
| Levittown, NY (suburb) | pins, 171: 1 ms | pins, 1,169: 4 ms | pins, 20,025: 57 ms | 1 ms | 0.2 ms |
| Hillsboro, OR (suburb) | pins, 427: 1 ms | pins, 1,156: 3 ms | pins, 4,274: 12 ms | 1 ms | 0.2 ms |
| Hamilton County, NY / Wheeler County, OR (rural) | 0 pins: 0.1 ms | 0.1 ms | 1 pin: 0.5 ms | 0.1 ms | 0.2 ms |

Reading pins costs about 3 µs a listing; stored bubbles under 10 ms anywhere. The whole-country file has the same
density per view, so a view costs the same; its first reads come from disk, not memory, and are not yet measured
(`node scripts/business-catalog/measure-map.cjs <catalog.sqlite>` measures any file). What the map shows of the
regional file: 1,657,236 place listings, of which 280,453 (16.9%) are home-like (no pin, no street; listed as
"serves this area"), 50,401 closed, 76,570 of a kind never shown; 1,249,812 pins (75.4%). Home trades are mostly
home-like, so **Home services** shows few pins (0.9%) and most of its businesses in the list.

## 6. One listing

`GET /api/businesses/listings/:id` (signed in; 404 while the switch is off, for an unknown id, and for any row section
4 never answers).

```json
{
  "listing": {
    "id": "<pantopus_id>", "name": "Corner Oven Bakery", "brand": null,
    "group": "food_drink", "category": "Bakery",
    "street": "118 Mill Street", "city": "Alder Creek", "state": "WA", "zipcode": "98607",
    "lat": 45.6, "lng": -122.4, "serves_area": false,
    "phone_e164": "+15550100142", "website": "https://corneroven.example", "socials": {},
    "hours": null, "hours_source": null, "open_now": true, "open_line": "Open · closes 6 PM",
    "official_lines": [
      { "label": "Food inspection", "value": "Pass", "source_label": "County health record", "checked_on": "2026-10-14" }
    ],
    "source_label": "Business listing", "source_date": "2026-11-18",
    "claim_candidate_id": "cat:<pantopus_id>",
    "claimed_by": null
  },
  "attribution": "…"
}
```

- `claimed_by` is null, or `{ "business_user_id", "username" }`: the app then opens that business's page instead.
- `official_lines` follows the trust card's own rule for what counts as an exact tie
  (`backend/services/businessClaim/trust.js`). A line that speaks badly of a business (suspended, lapsed, failed) is
  never shown on a listing nobody has claimed: its owner can't answer it yet. In doubt, no line.
- `hours` come from the listing (`hours_source: "alltheplaces"`) or, joined at read time from the map's venues index,
  from OpenStreetMap (`"openstreetmap"`), as Find does (`osmHours.js`); `open_line` is today's line in the listing's
  own time zone ("Open · closes 6 PM", "Closed · opens Tue 9 AM", "Open 24 hours").
- `official_lines`: `label` is the kind of record ("Licence", "Nonprofit", "Carrier", "Registration", "Food
  inspection"…), `value` the trust card's own sentence. Only lines the trust card marks good; an inspection shows only a
  plain pass.
- A home-like listing (`serves_area: true`) has `street`, `lat` and `lng` null; its city, state and ZIP stay.
- Signed out: 401. A claimed listing still answers, with `claimed_by`.
- `distance` is the app's to work out, from the home or the device.
- An OpenStreetMap storefront (`osm:…`, the ones the file doesn't have) isn't in the file: an app that has its point sends
  it (`?lat=&lng=`, on the card and on a report), and the server finds it again there after a restart.
- A card has one address, for every way in: `/app/discover?view=map&place=<id>&at=<lat>,<lng>` (`at` is missing for one
  that serves an area). The web, iPhone and Android open the map there with the card up.
- What stands at somebody's home and is no business is never listed anywhere: a little free library, a historic house, a
  house kept as a landmark (`atSomeonesHome` in `services/businessCatalog/groups.js`, and the build leaves them out).

## 7. Search, and the list

`GET /api/businesses/search` (signed in, as today) gains `listings=1`, `groups`, and a box (`south`, `west`, `north`,
`east`) as another way to say where. With `listings=1` and the switch on, the answer adds:

```json
{ "listings": [ { "id": "…", "name": "…", "group": "…", "category": "…", "city": "…", "lat": 45.6, "lng": -122.4,
                  "serves_area": false, "open_now": null, "distance_m": 640 } ],
  "listings_total": 214, "listings_page": 1, "listings_has_more": true }
```

- `q` is a name or a kind. With no `q` the list is what the box holds, nearest first. Every typed word must be found, as
  the start of a word of the listing's name, brand or kind (`plumber` finds "Plumbing", `bakeries` "Bakery"); with two
  words or more, one may be its town or ZIP (`pizza camas`); and a typed address is also looked for in the streets of
  places people go to. Words that mean the same find each other (`bbq` "Barbecue", `tacos` "Mexican"), and so do a
  street word's spellings (`St` "Street", `NE` "Northeast"). When nothing holds them all, words that say nothing about a
  business are left out ("best pizza in camas"). One module has these rules, for every search:
  `backend/services/businessMap/searchWords.js`.
- A mistyped word is read as the closest one used around there (`starbuks`, `resturant`), when few places nearby are
  written the way it was typed and many more the other way. What does hold the words as typed is still found, and comes
  first. "Closest" goes by the distance between the words, never by what somebody searched before.
- `results` are found by the same words in a business's name, kinds, what it sells and its description, however many
  businesses there are around (`find_businesses_by_text`), and by a mistyped name when nobody has the exact words. With a
  box they are looked for in all of it, however far out the map is; without words they are the ones within 25 miles of
  its middle.
- `listings` hold the file's rows as corrected since, the businesses people added, and the OpenStreetMap storefronts the
  file doesn't have (read apart and never stored). One that a business on Pantopus claimed, or that is the same business
  as one of `results`, is left out. A shop the file has under another name is found by OpenStreetMap's name too, and the
  answer is the file's listing ("Costco Pharmacy", the file's "Costco").
- When nothing in view holds the words, neither in `results` nor in `listings`, the answer is the closest that do, both
  kinds, nearest first, and it says so: `"expanded_search": true` and `"expanded_near": { "city", "state", "lat", "lng" }`,
  the nearest one's town and point (the point is null when that one keeps its address private or serves an area). The apps
  show "No matches right here — showing closest near <town>" and move the map there.
- Paging: `listings_page` (from 1) and `page_size` (at most 50, shared with `results`).
- `listings_pending: true` (only when so) is §5's: some of the shops only OpenStreetMap has are still being read here. The
  apps ask for the first page again after a moment, twice at most, until somebody scrolls on. Until they are read a search
  that finds nothing in view doesn't look farther out: one of them may be the match, so that comes with the next answer.
- With a box and no `lat`/`lon`, the box's middle is the centre and its half-diagonal the radius for `results`. The box,
  `groups` and `listings_page` are read only with `listings=1` and the switch on; `groups` filter `results` too.
- The chips of §3 apply as on the map: `open_now=true` keeps only listings known to be open (and Pantopus businesses
  open now, as today); `on_pantopus=true` and `verified=true` leave `listings` empty; `verified=true` keeps only
  Pantopus businesses with the map's verified tick (Pantopus verified the business: `document_verified` or
  `government_verified`; never an accepted address or the owner's own word).
- Pantopus businesses stay in `results`, as today, and are shown above listings. Order among listings is the server's:
  distance and how sure the listing is. Money never changes an order.
- A `serves_area` row has no `lat`, `lng`, street or `distance_m` (its stored point is its ZIP's middle).
- In a box too dense to read whole (about 20,000 listings), the nearest part is read, growing from the centre until
  the page is full; `listings_total` is then what was found so far (a lower bound) and `listings_has_more` is true.
  Measured on the regional file: 1–77 ms for the listings part (Midtown with no word, 5 miles: 69 ms).

**While somebody types**: `GET /api/businesses/suggest` (signed in; `q`, `lat`/`lng`, the box, the chips,
`include_addresses=1`) answers up to 10 rows, `{ "query", "suggestions": [{ "kind", "title", "subtitle", "lat", "lng",
"distance_m", … }] }`, of these kinds: `business` (on Pantopus), `listing`, `category`, `address` and `place`. They come
from the same places as the list, however far, so what is suggested is found: names first, then nearness. A listing that
serves an area and a business that keeps its address private have no street and no point; the row says the town it
serves. Universal Search asks `GET /api/businesses/discover?include_listings=1` (its `business_type` is the business's
kind in words, which every app prints under the name; a well-known company's headquarters comes wherever it is, after its own
places around the person, with `category` "Headquarters" and `city` "Mountain View, CA") and Pulse `POST /api/reinvented/suggest` and `/map/ask`; the listings in
their answers are these too, while the switch is on for the caller.

**Tagging a place** (`GET /api/geo/places/search`, the place picker of posts, Moments and plans) lists the same businesses
among OpenStreetMap's venues, 50 km around at most and only those with a point: on Pantopus (`business:<user id>`) and
listings (`cat:<pantopus_id>`). A shop hidden here, moved or renamed is not among the venues either.

## 8. Claim, invite, report

- **Claim from a card.** The apps open Create business at "Is this you?" with `claim_candidate_id`. The server answers
  one candidate by id: `GET /api/businesses/find?candidate=cat:<pantopus_id>` gives Find's own answer holding exactly
  that candidate (or none), so the claim screens need no new shape. Someone signed out goes through sign-up and lands
  there.
- **Invite them** is the December 8 link, unchanged (`/list-your-business#name=…`).
- **Report.** `POST /api/businesses/listings/:id/reports` with `{ "kind", "note" }`, signed in. Kinds: `closed`,
  `wrong_place`, `not_a_business`, `duplicate`, `remove_my_listing`, `other`. One open report per person, listing and
  kind. Answers 201, or 200 when that report already exists, both as `{ "report": { "id", "pantopus_id", "kind",
  "status", "created_at" } }`; 400 `invalid_kind`; 404 with the switch off or for a listing the map doesn't show; at
  most 30 reports an hour per person.
- **The table** (approved by the founder, December 9): `BusinessListingReport`: `id`, `pantopus_id`,
  `reporter_user_id`, `kind`, `note`, `status` (`open`, `accepted`, `rejected`), `created_at`, `reviewed_at`,
  `reviewed_by`. Row security on; only the server reads and writes it. An `accepted` report of kind `closed`,
  `not_a_business`, `duplicate` or `remove_my_listing` suppresses the listing everywhere within minutes and across
  monthly rebuilds (the id is stable; folded ids follow `aliases`). Accepting is an admin's step, through the admin
  pattern the server already has: `GET /api/admin/business-listing-reports?status=open|accepted|rejected`,
  `POST /api/admin/business-listing-reports/:reportId/accept` and `/reject` (platform admins). Hidden means the map's
  pins and bubbles, search and the list, the card, and new reports; on the server that accepted it at once, on others
  within a minute. Find your business still finds it, so an owner can claim it.

## 9. The catalog file

Additive only; a server that doesn't know them reads the file as before, and the schema number stays 2.

- `places.category_group`: the group key of section 3; null for a row never on the map (registry-only, an
  individual, a kind that is not commercial). Filled by `backend/services/businessCatalog/groups.js`, the module the
  reader uses, from the main kind and then its alternates.
- `cell_counts (precision, cell, category_group, n, lat, lng)`: live, pinnable businesses per map cell and group, at
  four cell sizes (geohash 3 to 6 letters: about 156, 39, 4.9 and 1.2 km), with their mean point (where the bubble is
  drawn). The finest size is for a dense downtown too close for bubbles of 4.9 km; it is most of the table (232,136 of
  299,959 rows, 13.7 MB, for New York, Washington and Oregon; about ten times that for the country).
- The reader works on a file without either: it derives the group from the kind, and answers `zoom_in` where it would
  need counts it can't make quickly. Adding both to the regional file took 4.5 s and 4.2 s.

## 10. Who owns what

| Session | Owns | Its pull request is done when |
| --- | --- | --- |
| Server and catalog | `backend/`, `scripts/business-catalog/`, `supabase/migrations/`, the catalog workflow | Sections 2 and 4 to 9 answer as written against a local database and a regional catalog; with the switch off every answer is today's; the first measurements are reported to the lead |
| Web | `frontend/apps/web/`, `frontend/packages/`, `docs/seo/README.md` | The map of section 1 works in a browser against a local server: pan, zoom, bubbles, pins, search, chips, a listing card, a Pantopus card, claim from a card, invite, report, reload; Pulse is unchanged |
| iPhone | `frontend/apps/ios/` | The same walk on the simulator, light and dark, largest text; Pulse is unchanged |
| Android | `frontend/apps/android/` | The same walk on the emulator, light and dark, largest text; Pulse is unchanged |
| Lead (the planning session) | `docs/product/business-discovery-map/`, `NEXT_STEPS.md` | It records progress and answers contract questions |

- Every session works in its own worktree, branches from `origin/dev`, opens its pull requests with `--base dev`, keeps
  them small, and merges its own after green CI and its real-app check. Nobody merges or pushes to `master`.
- The app sessions start on the screens at once, against this page. They do their real-app check after the server's
  pull request is on `dev` (or against its branch, fetched), with a regional catalog built by
  `scripts/business-catalog/build.cjs`.
- The server session may correct sections 5 to 9 in this file where the build proves a shape wrong, and adds how to run
  a regional catalog locally at the end of this page. It tells the lead what changed.
- No new unit tests. An existing test broken by an intended change is updated or removed in the same pull request.
- Nothing is switched on in production, nothing is sent to a business, and no store build is submitted: those are the
  founder's.

## 11. A business's card: live Moments, quotes and booking

Waves B and C on the card of a business on Pantopus. Additive only: an app that doesn't know these fields reads every
answer as before, and the map's pins stay the two kinds of section 1 (no Moments ring and no dot on a pin; a mark on
the pin for a live Moment waits on the founder).

**On the map's markers** (section 5): `active_moment_count` and `latest_moment`.

```json
{ "active_moment_count": 1,
  "latest_moment": { "id": "<moment id>", "kind": "photo", "thumbnail_url": "https://…", "caption": "Fresh sourdough",
                     "text": null, "background": null, "expires_at": "2026-12-10T22:00:00Z",
                     "action_label": "Sourdough loaf · $9.00" } }
```

- Only Moments a business posted as itself (`post_as: business`) that are live: not ended, deleted or removed, past
  their picture check and their "Share later" time. The Moments store's own rules decide who sees one, as on the
  Moments map and the rings (`momentStore.shownOfPeople`): blocks either way, a mute of the business (in Moments or
  everywhere), the Moment's audience, and the caller's own reports. A business the caller muted answers `0` and null.
- `caption` is one line for the card: the caption, or a text Moment's words (`text`, drawn on its `background`
  colour, as the Moments viewer draws it). `thumbnail_url` is a signed link to the picture's thumbnail (null for a
  text Moment). `action_label` is the action chip's words while its target is still open, else null.
- Read for all the markers at once (a read of the Moments by business, 100 businesses a read), beside the listings.
  Who on the team posted a Moment is never read or answered.

**On a business's public profile** (`GET /api/businesses/public/:username`, `GET /api/b/:username` and, for someone
outside the business, `GET /api/businesses/:businessId`):

```json
{ "can_ask_quote": true,
  "booking": { "enabled": true, "slug": "corner-oven", "bookable_service_count": 3, "free_service_count": 2 },
  "active_moments": [ { "id": "…", "kind": "photo", "thumbnail_url": "https://…", "caption": "Fresh sourdough",
                        "text": null, "background": null, "created_at": "…", "expires_at": "…",
                        "action": { "type": "catalog_item", "id": "…", "label": "Sourdough loaf · $9.00",
                                    "cta": "View item", "status": "active", "href": "/b/corner-oven?item=…" } } ] }
```

- `can_ask_quote` is Wave C's, unchanged: a business that does work for people, never for its own team or across a
  block. Each catalog item keeps its own `can_ask_quote`, and its `book_url` and `booking` (page and event type slugs)
  when it is booked online.
- `booking` is null unless public scheduling is on (`public_scheduling`), the business's booking page is live and not
  paused, and it lists at least one active public event type (what `GET /api/public/book/:slug` lists);
  `bookable_service_count` counts those, and `free_service_count` the ones that take no money to book. Null too for
  the business's own team and across a block.
- `active_moments`: the newest two live Business Moments, by the map's rules above, each with its action chip as the
  Moments viewer reads it. `[]` signed out, with none, or while Moments are off for the caller.

**What the apps draw**, inside the card that exists (its layout and colours unchanged):

- A live Moment strip when there is one: the thumbnail (or the text Moment's colour), "Live · 4h left", one line of
  caption, the action chip's words. A tap opens the Moments viewer on that business's ring
  (`GET /api/moments/people?ids=<business id>`), where the chip, reactions and replies are.
- At the peek deck and in the list: a small "Live Moment" mark beside "On Pantopus" when `active_moment_count > 0`.
- At most four buttons, the first filled: **Book** while `booking.enabled`, else **Ask for a quote** while
  `can_ask_quote`, else **Message**; then Message, Call, Directions and Follow as the facts allow. When that would be
  five, Follow becomes a small button beside the business's name, so it is always one tap away. Never Book, Ask for a
  quote or Message to the business's own team (nor Follow, as today). Book opens the first service the app books,
  else the booking page while `free_service_count > 0` or the app takes money for bookings.
- A service row opens booking for its event type when it has `booking`, else Ask for a quote for that service when it
  has `can_ask_quote`.

## Running it locally

What the server session did on December 10 to check the server against a real regional catalog. Everything here is
local; nothing reads the production bucket.

1. **DuckDB 1.5.6**, the version the catalog workflow pins: from DuckDB's own releases on GitHub,
   `duckdb_cli-osx-universal.zip` (or `duckdb_cli-linux-amd64.zip`). Unzip it anywhere outside the repository.
2. **Build a regional file** (Node 22.13 or newer):

   ```bash
   DUCKDB=/path/to/duckdb node scripts/business-catalog/build.cjs --out /tmp/catalog --states WA,OR --month 2026-12 --no-atp
   ```

   It writes `/tmp/catalog/catalog.sqlite` (place listings) and `registries.sqlite` (registry-only rows) beside it.
   What it takes: Overture is read from its public bucket and the whole world's file is scanned whatever the states
   (20 minutes and 844 MB for New York, Washington and Oregon on December 10); the public registries a few minutes; the
   fold and the files about two minutes; about 3 GB of disk in all. `--no-atp` leaves out AllThePlaces (a 3.2 GB
   download), so chain hours and open now are missing; pass `--atp-zip <output.zip>` if you have it. NPPES is a 1.1 GB
   download that must finish within 30 minutes or the build stops; on a slow line download it yourself and pass
   `--registry-file nppes:monthly=<the zip>`. A rerun the same day reuses the raw copies under `--out`/raw.
3. **Point the backend at it**: `BUSINESS_CATALOG_PATH=/tmp/catalog/catalog.sqlite` in `backend/.env` (the registries
   file beside it is opened too), then start the backend.
4. **Turn the switch on for your account** on your local database only:

   ```sql
   UPDATE public."FeatureFlag" SET beta_user_ids = array_append(beta_user_ids, '<your user id>') WHERE flag_name = 'business_map';
   ```

   The flag is cached for a minute. `GET /api/feature-flags/business_map` then answers true for you.
5. **Check it**: `GET /api/businesses/map?south=45.50&west=-122.70&north=45.54&east=-122.64&zoom=15&listings=1` signed
   in. `node scripts/business-catalog/measure-map.cjs /tmp/catalog/catalog.sqlite` times the map on any file and
   counts what it shows (counts and times only).
6. **A claimed listing**, to see a Pantopus pin take a listing's place: give a published business account the
   listing's id, `attributes = attributes || '{"claim": {"method": "catalog_phone_code"}, "catalog_ids":
   {"pantopus_id": "<id>"}}'` on its `BusinessProfile` row, and put its primary `BusinessLocation` at the listing's point.
   The map leaves the listing out within a minute; the marker carries `listing_id`.
7. **A report**: `POST /api/businesses/listings/<id>/reports` `{ "kind": "closed" }`, then, as a platform admin
   (`"User".role = 'admin'`), `POST /api/admin/business-listing-reports/<report id>/accept`.

A file built before groups and counts (any release before the server session's third pull request) still works: pins
close in, row-by-row bubbles from zoom 10 where few enough, `zoom_in` wider.
