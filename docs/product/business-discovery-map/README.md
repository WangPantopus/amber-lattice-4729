# The business map: every business on one map (plan, December 9, 2026)

**Status: approved by the founder on December 9; being built by four sessions against the
[build contract](CONTRACT.md). On December 10 the server, the catalog file's additions and the web map are in `dev`
behind `business_map`, which is off everywhere; iPhone and Android are still in their sessions (section 5).** The founder asked on December 9 for every business in the catalog to appear on the
business discovery map, where a business can claim its listing and customers find the ones that have. The founder's
words for the experience: the best there is, concise, easy to use, rich in content, a big screen with a full map view,
all available businesses on the map. The same day the founder approved the drawn screens and the seven
recommendations of section 6, and said to model it on the Pulse map: "basically we want the same, just here for
businesses."

Read against `master` at `16893b18` and `dev` at `041215d4`. It sits beside the
[business file plan](../business-catalog-claim-plan-2026-11-11.md) (this is its step 5),
[fast business onboarding](../fast-business-onboarding/PLAN.md), the
[data design](../business-graph/07-data-design.md), and the December 20, 2026 follow-on
[Business Catalog v2 plan & serving spec](../business-catalog-v2/README.md) (address accuracy, coverage expansion,
caching, concurrency, and HA). Four screens are drawn in the
[Pantopus business map](https://claude.ai/artifact/GY2MH33SydupXjLd6ZN8kg) design (private): the web's full map, a
listing's card and a Pantopus business's card on a phone, and the zoomed-out view. Its businesses are made up.

## 1. Where things stand

| Piece | Today |
| --- | --- |
| The old discovery (list, search, filters, map layer) | Built on the web, iPhone and Android. Hidden since October by the launch key `business_directory`. |
| What its map can show | Only Pantopus business accounts that are published and have a located main address (`find_businesses_in_bounds`). On December 9 `GET /api/businesses/map` returned 0 pins for the whole country on production and on staging, and production's sitemap lists one published business page. |
| The catalog | Release `2026-12` is live on the production API: 39.2 million rows, 30.9 million live businesses. 16.0 million are place listings with a point; 14.9 million are registry records with no point. Read only by Find your business, the new-business prefill and the trust lines. |
| Claiming | Built on all three apps. `business_claim` and `business_file` were switched on for everyone by the December 4 migration. A claim stores the catalog id on the business (`attributes.catalog_ids.pantopus_id`), and Find already answers "already claimed". |
| Unclaimed listings shown to people | Not built. No open pull request touches it. |

So the two halves exist and nothing joins them: a map with no businesses, and 16 million businesses with no map.

## 2. What people get

One screen. The map fills it; everything else floats on top.

### On a big screen (web)

- The map takes the whole window beside the sidebar. No page header, no footer.
- Top left, one floating bar: the search box ("Coffee, plumber, a name…"), then one row of chips.
- Left, a results panel that slides away with one click, so the map can be all there is.
- Right edge: locate me, zoom, and the sources line.
- Click a pin and its card opens in the panel. The map never reloads and never jumps.

### On a phone (iPhone and Android)

- The Pulse map's own layout: full map, the list as a sheet with three rests (a one-line peek, half, full) that moves
  only by its header, chips floating over the map, the side menu button on top.
- Tap a pin: the sheet shows that business. Put the sheet at its peek: the whole map again.

### What is on the map

Every business the catalog can place, and every business on Pantopus.

| You are looking at | You see |
| --- | --- |
| A state or a metro | Count bubbles ("12,400"), one per area. Tap one to fly in. |
| A town | Dots, coloured by kind. Businesses on Pantopus are already full pins. |
| A few streets | Every business as a pin with its kind's icon; names appear as you get closer. |

Two kinds of pin, told apart at a glance:

- **On Pantopus** (claimed): the brand colour, the business's logo, a tick when verified. Always drawn above listings.
- **Listing** (not claimed yet): a small neutral pin with the kind's icon.

### One search box, one row of chips

- Search takes a name or a kind of business and looks in the part of the map on screen. Moving the map shows
  "Search this area".
- Chips, one row that scrolls: Food & drink · Coffee · Shops · Groceries · Home services · Health · Beauty · Auto ·
  Fitness · Pets · Kids · Professional · then **Open now**, **On Pantopus**, **Verified**.
- No filter page on the first screen. "More" opens the filters the old discovery already has.

### The card

The same card for every business, filled with what is known. Nothing is invented and nothing is left blank: a line
with no fact isn't drawn.

| | A listing (not claimed) | On Pantopus (claimed) |
| --- | --- | --- |
| Name, kind, distance from home or from you | Yes | Yes |
| Open now, today's hours | When known (chains, and places with hours on OpenStreetMap) | From the owner |
| Address, phone, website, social pages | From the listing; never a street for a home-based business | From the owner |
| Official lines (licence, food inspection, nonprofit) | Only on an exact match to the official record, with its source and date | The same, as the trust card |
| Photos, logo, description | No | Yes |
| Services and prices | No | Yes |
| Reviews | No. Reviews are never imported | From paying customers on Pantopus |
| Neighbors: posts, Moments and plans at this place | When the place key ties them | Yes |
| Buttons | Call · Website · Directions · **Invite them** | Message · Call · Directions · Follow · Book (while booking is on) |
| At the bottom | "Business listing · checked November 2026" and **Is this your business? Claim it** | "On Pantopus since …" |

- **Claim it** opens the claim flow that exists, at "Is this you?", with this business already chosen. Most finish in
  minutes.
- **Invite them** is the December 8 link a customer texts from their own phone. Pantopus sends nothing.
- When a business claims, its listing pin becomes its Pantopus pin. There is never one of each.

### What makes it the best

- **Nothing is missing.** Other maps show who paid or who signed up. This shows every business that exists in the
  open record, from the first day, in every town.
- **Nobody pays to be seen.** Order is by distance and by proof (claimed, verified, reviewed by paying customers),
  never by money. This is promise 5 of the business graph.
- **Every fact says where it came from and when.**
- **It is fast.** A map move is answered from a file on the server's own disk. Target: pins on screen within half a
  second of the map stopping.
- **It ends in action.** Every card has one thing to do next: call, message, book, invite, or claim.

## 3. Which businesses appear

| Rows in the catalog | About | On the map | Why |
| --- | ---: | --- | --- |
| Place listings with a real point, open | under 16.0 million | **Pin** | The catalog's own public facts. |
| Home-based place listings (trades and solo professionals at a home address) | not yet counted | **No pin.** A list row, "Serves this area", with no street | Their stored point is the middle of the ZIP. A pin there would be false, and the real one would be a home. |
| Businesses on Pantopus | few today | **Pin**, by the business page's own rule for a private address | Already how the old map works. |
| Registry records with no place listing | 14.9 million | **Not shown** in the first release | No point; many are registered at an owner's home. They stay findable for claiming. |
| Licences held by one person | 6.3 million | **Never** | The catalog's privacy rule: by exact number or phone only. |
| Closed listings | 0.46 million | Not shown | |
| Worship, schools, government, ATMs, libraries, emergency | 1.4 million | Not shown on the business map | Not businesses. |

"All available businesses on the map" is therefore the place listings: about 41 businesses for every 100 the Census
counts. The other half of the catalog has no honest point to draw. It joins the map one business at a time, when its
owner claims and gives a place of business.

## 4. How it is built

Reuse first. No new database table is needed to draw the map.

### The catalog file (monthly build, `scripts/business-catalog`)

Two additions, both additive, so servers that don't know them read the file as before:

1. **A group for each business** (`category_group`): Overture's roughly 2,000 kinds folded into the dozen chips.
2. **Counts by area** (`cell_counts`): how many businesses of each group sit in each map cell, at four cell sizes.
   Count bubbles for a state come from a few hundred rows, not from counting millions.

The file's own rules already do the rest: registry-only rows and individuals have no map cell, and home-like rows
carry no street.

### The server

| Change | Where | Note |
| --- | --- | --- |
| Read a map view from the catalog | `backend/services/businessCatalog/index.js` | A new `inBounds`, on the map-cell index that exists (`places_geohash6`). Until a file with counts arrives, wide views answer "zoom in". |
| Listings on the map answer | `GET /api/businesses/map` in `routes/businessDiscovery.js` | With `listings=1` and the zoom, the answer adds `cells` (counts) or `listings` (pins). Without it the answer is today's, so apps in the stores are untouched. |
| One listing's card | new `GET /api/businesses/listings/:pantopusId` | The public fields of the catalog row, hours from OpenStreetMap joined at read time (as Find does), official lines only on an exact tie. Never the registry's phone, never an owner's name. |
| Search | `GET /api/businesses/search` | Listings from the catalog's word index come under the Pantopus businesses. |
| Claimed means one pin | the map answer | A listing whose id a business holds is left out; the business's own pin stands in. |
| The switch | one `FeatureFlag` row, `business_map` | Off, chosen accounts, or everyone, like `pulse_reinvented`. Staging first. |

Pins per answer are capped by zoom (about 400), and each cell's answer is the same for everyone until the next
release, so it can be cached hard.

### The apps

| App | Change | Reuses |
| --- | --- | --- |
| Web | `/app/discover` opens on the full map, laid out as the Pulse map is. Listing pins are drawn by the map engine itself, so hundreds stay smooth; Pantopus businesses keep their drawn pins. | `components/reinvented/pulse/*` (the Pulse map engine and sheet), `components/discover/*`, the claim flow |
| iPhone | Discover businesses becomes map first, laid out as the Pulse map is. | `Feed/Reinvented/*` (the Pulse map, its sheet and clustering), `DiscoverBusinesses/*`, the claim screens |
| Android | The same. | `feed/reinvented/*`, `discoverbusinesses/*`, the claim screens |

- The way in stays where discovery is today: the web sidebar's Discover and the phones' side menu. No tab changes.
- The parts of the old discovery that lean on Gigs (the "Most hired nearby" order, pin sizes from completed gigs,
  "Accepts gigs") stay hidden while `open_gigs` is off. Pin weight comes from claimed and verified instead.
- The Discover hub stays off: it needs Gigs and the Marketplace too.

### Claim from a pin

The claim flow takes a chosen candidate today (`cat:<pantopus_id>`). The work is the door: a link that opens Create
business at "Is this you?" with that candidate, on each app, and through sign-up for someone new.

## 5. Order of work

| Step | What | Done when |
| --- | --- | --- |
| 1 | **Measure first.** Time `inBounds` on the whole-country file for Manhattan, a suburb and a rural county; count the home-based listings; try the group mapping on a sample. | The numbers are in this page, and the caps in section 4 are set from them. |
| 2 | **Build and server.** The two file additions, the reader, the three route changes, the switch. | With the switch off every answer is today's. With it on: a street view answers in under 150 ms; no home-based listing has a pin or a street; no individual appears; a claimed business replaces its listing. |
| 3 | **Web.** The full-map screen, the card, search and chips. | Checked in a browser against a local server with a regional catalog: pan, zoom, search, a listing card, a claimed card, reload. |
| 4 | **iPhone and Android**, in parallel sessions. | The same walk on the simulator and the emulator, light and dark, largest text. |
| 5 | **Claim and invite from a card.** | A listing is claimed from its pin on each app and its pin changes for a second account. |
| 6 | **Search work** (the [search guide](../../seo/README.md) checklist) and the store text drafts. | The guide's tables are updated, and the `/businesses` wording and the store text are written as drafts. No public wording changes while `business_map` is off in production (the guide: nothing switched off is made public to win a search); the drafts go live when the founder turns it on. |
| 7 | **Staging, then the founder.** | The founder walks it on staging with chosen accounts. |

Steps 3 and 4 can run at the same time once step 2's answers are fixed.

**Where the steps stand (December 10).**

| Step | Stands |
| --- | --- |
| 1 | Measured on a regional file (New York, Washington and Oregon; 1.25 million pins), not the whole country: the numbers are in the [contract](CONTRACT.md), section 5. A street view of pins answered in 1 to 57 ms and stored bubbles in under 10 ms on a laptop. 16.9% of that file's place listings are home-like and have no pin. |
| 2 | In `dev` (pull requests 5929, 5930, 5931 and 5932). |
| 3 | In `dev` (pull request 5926). Walked in a browser on the flat map against the regional file. Not looked at: the globe with real Mapbox tiles, and Claim through sign-up for someone new. |
| 4 | iPhone: pull request 5927 is open; walked in the simulator against a made-up catalog. Android: runs on the emulator; its walk and pull request are not finished. |
| 5 | Claim reaches "Is this you?" from a card on the web and on iPhone. Not done on any app: a listing claimed to the end, and its pin seen changing by a second account. |
| 6 | The guide's tables are updated; the drafts are in pull request 5926's description. |
| 7 | Not started. Staging has the server and the web with the switch off. Staging reads the same catalog file as production and only a run from `master` publishes one, so until the server work is promoted and the catalog is run by hand, a wide view on staging says "Zoom in" (pins close in work). The switch is off in production, so promoting first changes nothing for people. |

## 6. What the founder decided

Asked December 9; the founder accepted all seven as recommended. The lawyer's read in the first still comes before
the switch goes on for people in production.

1. **Show unclaimed listings to people at all.** The data design asks for a lawyer's read before publishing them.
   Recommended: yes, in the apps, after that read.
2. **Which rows appear** (section 3). Recommended: as the table says.
3. **Where a person's report goes.** "Closed", "wrong place", "not a business" and an owner's "remove my listing" must
   outlive the monthly rebuild. That needs one small new table (new tables need your approval) or a list kept in the
   catalog bucket. Recommended: the table.
4. **The switch.** Recommended: the new server switch `business_map`, so staging and chosen accounts can try it. The
   phones still need store builds that carry the screens.
5. **Public web pages for unclaimed listings.** Recommended: not now. The map is for signed-in people; city and kind
   pages come only once claimed businesses fill them, as the search guide says.
6. **A catalog run before the 26th**, by hand, so the file carries groups and counts.
7. **A tab for it.** Not asked for and not proposed. It stays in the menu unless you say otherwise.

## 7. Not checked

- How fast the whole-country file answers a map view. The regional file is measured (section 5); the whole
  country's first reads come from disk and are not.
- How many place listings are home-based in the whole country. In the regional file it is 16.9%, and most home
  trades, so **Home services** shows few pins and most of its businesses in the list.
- **Open now** against real hours: the regional file was built without AllThePlaces, so it has almost none.
- MapKit and Google Maps with several hundred pins and count bubbles on older phones.
- The sources' attribution wording for a public map (Overture, AllThePlaces, OpenStreetMap for hours).
- Mapbox's cost for more map loads on the web.
- With almost no businesses on Pantopus yet, **On Pantopus** will be empty in most towns at first. The empty state
  says so and offers Invite.
