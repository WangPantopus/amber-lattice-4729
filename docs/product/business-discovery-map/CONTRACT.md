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
| The peek deck | At peek, one card per pin, swiped while the map glides | The same, one card per business |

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
- **On for the person:** the way in appears where discovery lives today (the web sidebar's Discover and `/app/discover`;
  the phones' side menu), whatever the build key `business_directory` says, and it opens the map of section 1.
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
- Each marker in `markers` gains `listing_id` (the catalog id it claimed, or null) and `group`.
- Starting point for the modes, to be set by the first measurements: zoom 13 and above is `pins`; below it `cells`, at
  a coarser cell the wider the view.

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
- `hours` come from the listing or, joined at read time, from OpenStreetMap, as Find does (`osmHours.js`).
- `distance` is the app's to work out, from the home or the device.

## 7. Search, and the list

`GET /api/businesses/search` (signed in, as today) gains `listings=1`, `groups`, and a box (`south`, `west`, `north`,
`east`) as another way to say where. With `listings=1` and the switch on, the answer adds:

```json
{ "listings": [ { "id": "…", "name": "…", "group": "…", "category": "…", "city": "…", "lat": 45.6, "lng": -122.4,
                  "serves_area": false, "open_now": null, "distance_m": 640 } ],
  "listings_total": 214, "listings_page": 1, "listings_has_more": true }
```

- `q` is a name or a kind. With no `q` the list is what the box holds, nearest first.
- Pantopus businesses stay in `results`, as today, and are shown above listings. Order among listings is the server's:
  distance and how sure the listing is. Money never changes an order.
- A `serves_area` row has no `lat`, `lng` or street.

## 8. Claim, invite, report

- **Claim from a card.** The apps open Create business at "Is this you?" with `claim_candidate_id`. The server answers
  one candidate by id: `GET /api/businesses/find?candidate=cat:<pantopus_id>` gives Find's own answer holding exactly
  that candidate (or none), so the claim screens need no new shape. Someone signed out goes through sign-up and lands
  there.
- **Invite them** is the December 8 link, unchanged (`/list-your-business#name=…`).
- **Report.** `POST /api/businesses/listings/:id/reports` with `{ "kind", "note" }`, signed in. Kinds: `closed`,
  `wrong_place`, `not_a_business`, `duplicate`, `remove_my_listing`, `other`. One open report per person, listing and
  kind. Answers 201, or 200 when that report already exists.
- **The table** (approved by the founder, December 9): `BusinessListingReport`: `id`, `pantopus_id`,
  `reporter_user_id`, `kind`, `note`, `status` (`open`, `accepted`, `rejected`), `created_at`, `reviewed_at`,
  `reviewed_by`. Row security on; only the server reads and writes it. An `accepted` report of kind `closed`,
  `not_a_business`, `duplicate` or `remove_my_listing` suppresses the listing everywhere within minutes and across
  monthly rebuilds (the id is stable; folded ids follow `aliases`). Accepting is an admin's step, through the admin
  pattern the server already has.

## 9. The catalog file

Additive only; a server that doesn't know them reads the file as before, and the schema number stays 2.

- `places.category_group`: the group key of section 3.
- `cell_counts (precision, cell, category_group, n)`: live, pinnable businesses per map cell and group, at three cell
  sizes.
- The reader works on a file without either: it derives the group from the kind, and answers `zoom_in` where it would
  need counts it can't make quickly.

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
