# Search: how people find Pantopus

The founder's direction, November 23, 2026: people should reach Pantopus wherever they search, for every part of the
app (Place, Today, Pulse, Moments, Mail, Christmas cards, chat, Plans, Support Train and whatever comes next). When a
feature is switched on, its search work is part of switching it on: Gigs, the Marketplace and every later one.

This page says what is set up, what each part of the app has, and the checklist for a feature being switched on.
Change it in the same pull request that changes what search engines can read.

## What is set up

Read from `dev` and from the live site on November 23, 2026; kept up to date by the search build since.

| Piece | Where | What it does |
|---|---|---|
| robots.txt & headers | `frontend/apps/web/src/app/robots.ts`, `frontend/apps/web/next.config.js` | Only production's primary deployment may be read; staging, previews and local builds answer `Disallow: /`. Production keeps signed-in pages and link-token pages out (`PRIVATE_PATHS` plus `X-Robots-Tag: noindex, nofollow` headers in `next.config.js`), allows the share pictures under `/api/og/` (the longer rule wins over `Disallow: /api/`) and names both `/sitemap.xml` and `/news-sitemap.xml`. |
| Sitemaps | `frontend/apps/web/src/app/sitemap.ts`, `frontend/apps/web/src/app/news-sitemap.xml/route.ts` | `/sitemap.xml` lists `PUBLIC_PAGES` (including `/verify-claim`, `/verify-residency`, `/news`, `/businesses` and `/list-your-business`), the directory's place pages (`src/lib/site/directory.ts`, while `business_directory` is on), the pillar pages (`src/lib/site/pillarPages.ts`), guide pages (`src/lib/site/guidePages.ts`), card and collection pages, every state, county and city property-records page (`GET /api/public/county-guide`), every active state news hub (`/news/<state>`), every indexable local news place hub (`/news/<state>/<city>`) and ready story (`GET /api/public/news/sitemap`, excluding moderated posts and non-indexable hubs), every published business page and sub-page (`GET /api/b/sitemap`), and every listing and open task a search engine may hold (`GET /api/public/search-pages`, one answer kept ten minutes). Switched-off features (`isLaunchCutPath`) are omitted. Truthful `lastModified` dates appear only on guides (`checked`), news (`updated_at`), and business pages (`updated_at`), and image URLs appear on cards, news stories, and businesses. `/news-sitemap.xml` follows the Google News Sitemap specification for local news briefs published in the last 48 hours (up to 1,000 items, with `<news:news>` and `<image:image>`). |
| Page tags | Each page's `metadata` or `generateMetadata`; `publicPageMetadata` in `src/lib/site/pageMetadata.ts` for the public pages | Title, description, canonical link at `https://pantopus.com` (with `metadataBase` in `src/app/layout.tsx` and `buildShareMetadata`), RSS feed alternates (`/news/feed.xml` and `/guides/feed.xml`), `max-image-preview:large`, share card. Missing profiles, missing county/state/city pages, missing businesses and unavailable posts return real 404s with `robots: { index: false }`. Local news story pages (`src/lib/site/news.ts`) append `— <Place>` in `<title>` when the headline doesn't already name the town, advertise per-place and global RSS feeds, and point canonical to `https://pantopus.com/news/…` (as does `/posts/<id>` for the story's post). A place's news page is indexed only while `indexable` is true; paginated `?before=` views say `noindex, follow` with self-canonical. Published business pages (`/b/<username>`, `/b/<username>/<slug>`) render full server metadata and `LocalBusiness` JSON-LD; business accounts reached at `/<username>` canonicalize to `/b/<username>`. A listing (`/listing/<id>`) and a task (`/gigs/<id>`) say `index` or `noindex` as the server's `indexable` says (`backend/services/publicSearchPages.js`); one that is sold, done, taken down or past its end answers **410** (`src/proxy.ts`), a draft or a private match 404, and a server that can't be read 500, so that nothing is dropped for a bad minute. Every public page's title ends with "Pantopus". |
| Tags in `<head>` for crawlers | `htmlLimitedBots` in `frontend/apps/web/next.config.js` | On a page rendered per request (`/start`, the card pages, `/property-records`, `/b/<username>`, shared posts, profiles and plans), Next sends the title, description, canonical and robots tags inside `<body>` whenever they are ready after the page's first bytes, and it does that for Googlebot too. The list names Googlebot, Bing, the AI assistants' fetchers and anything that calls itself a bot, crawler or spider: they get the tags in `<head>`. A person's browser loads as before. |
| Shared links | `buildShareMetadata` in `frontend/apps/web/src/lib/publicShare.ts` | The tags for a shared post, profile, plan, booking page, task or listing, canonicalized to `https://pantopus.com`, with Safari's app banner. |
| The default & icons | `src/app/layout.tsx`, `src/lib/siteTitle.ts` | `metadataBase` (`https://pantopus.com`), the fallback title and description, explicit ICO + SVG + 192px/512px PNG favicon links and both RSS feed alternates (`/news/feed.xml` and `/guides/feed.xml`). There is no title template: signed-in pages already end their titles "· Pantopus". |
| Share pictures | `/api/og/home`, `/api/og/place`, `/api/og/page?path=<path>`, `/api/og/property-records?state=…`, `/api/og/news?story=…` (or `?hub=…`, `?state=…`, or bare `/news`), `/api/og/business?u=<username>`; `opengraph-image.tsx` and `twitter-image.tsx` beside each page in `(public)/` | Drawn 1200×630 share cards for the homepage, address previews, every pillar/topic/guide/businesses page, state/county/city property-record pages (validated against `countyGuide`), local news stories, city hubs and state hubs (validated against public news answers, 404 for anything else), published business pages (validated against `/api/b/<username>`, never printing a home-based private street address), and other public pages (`src/lib/site/shareCards.ts`). A query, not a path segment: `next.config.js` rewrites `/api/:path*` to the backend before any dynamic route under `/api`. |
| Links to the main sections | `src/lib/site/footerLinks.ts`; `app/_components/HomeFooter.tsx`, `components/site/SiteFooter.tsx`, the line under the Christmas cards | One list of the main sections (each pillar page, Local news, Property records, Home safety, Businesses, Sign up, Sign in, Get the app, Pricing, Help, the lookup, the company pages), linked from every public page under the same short words. Property-record pages and `/news` state/city hubs cross-link each other where real data exists. |
| Structured data | `src/lib/site/jsonLd.ts`; `src/lib/site/news.ts`; `src/lib/site/business.ts`; `(public)/**`; `(site)/cards/**`; `(site)/property-records/**`; `(site)/news/**`; `(site)/b/**`; `(site)/posts/**`; `(site)/[username]/**` | Connected `@graph` via `#organization` (`ImageObject` logo, `slogan`, `knowsAbout`, all three contact points) and `#website`. Homepage: `Organization`, `WebSite`, iOS & Android `MobileApplication`s with screenshots and `WebApplication` (no `sameAs`, no invented ratings). `/about`, `/contact`, `/about/data-sources`, `/privacy`, `/terms`, `/child-safety`, `/delete-account`: `WebPage`/`AboutPage`/`ContactPage` + breadcrumb linked to `#website` and `#organization`. `/start`, `/tax-check`, `/verify-claim`, `/verify-residency`: `WebApplication`/`WebPage` + `speakable` + breadcrumb + `FAQPage` from visible below-the-fold sections. Pillar and topic pages: `WebPage` (`speakable`) + breadcrumb + `FAQPage`. `/guides`: `ItemList`; each guide: `Article` (`wordCount`, `speakable`, `citation`, `#organization` publisher) + questions. Property-records: `CollectionPage` + `ItemList` on index and state pages; `WebPage` (`AdministrativeArea` with `containedInPlace` State/US + `speakable`) + breadcrumb + questions on county and city pages. Public business pages (`/b/<username>`, `/b/<username>/<slug>`): `LocalBusiness` (or specific subtype like `Plumber`, `Restaurant`, `LegalService`) + `openingHoursSpecification`, `hasOfferCatalog`, official `hasCredential` lines, real `aggregateRating` only when reviews > 0, and strict omission of street address/geo for home-based private businesses. Listed personal profiles (`/<username>`): `@graph` (`ProfilePage` + `Person` + breadcrumb). Local news: connected `@graph` with `NewsMediaOrganization` (`publishingPrinciples`, `correctionsPolicy`, `masthead`), `NewsArticle` (`wordCount`, `dateline`, `keywords`, `genre`, `speakable`, `contentLocation` + `spatialCoverage` with `PostalAddress`/`GeoCoordinates`, `isBasedOn`, `citation`, `commentCount`, `interactionStatistic`, up to 10 visible `Comment` nodes), `WebPage`, `ImageObject`, `BreadcrumbList`, and `Event` when applicable; a listing: `WebPage` + breadcrumb + `Product` with its `Offer` (price, condition, `InStock` or `Reserved`; none for something wanted or without a price); an open task: `WebPage` + breadcrumb + `Demand` for a `Service` (never `JobPosting`: it isn't employment); `/news`, `/news/<state>` and `/news/<state>/<city>` emit `CollectionPage` + `ItemList` + `BreadcrumbList`. |
| App links | `public/.well-known/apple-app-site-association`, `assetlinks.json` | A shared link opens the app when it is installed. |
| For AI assistants & feeds | `src/app/llms.txt/route.ts`, `src/app/llms-full.txt/route.ts`, `src/app/(public)/guides/feed.xml/route.ts`, `src/app/(site)/news/feed.xml/route.ts`, `src/app/(site)/news/[state]/[city]/feed.xml/route.ts` | `/llms.txt` (concise index covering pages, pillars, topics, guides, `/news`, `/businesses` and feeds), `/llms-full.txt` (complete structured Markdown reference with FAQs, official sources, local news and businesses), `/guides/feed.xml`, global `/news/feed.xml` (latest 50 briefs) and per-place `/news/<state>/<city>/feed.xml`. |
| For AI assistants that act (MCP) | `backend/mcp/` (mounted in `backend/app.js`), `GET /.well-known/mcp.json` on the API | A public, read-only [Model Context Protocol](https://modelcontextprotocol.io) server on the API: `POST https://api.pantopus.com/mcp` (stateless Streamable HTTP, no sign-in). An assistant such as Claude or ChatGPT can call five tools: `search_local_businesses`, `search_local_items`, `get_business_storefront`, `check_booking_slots` and `build_order_handoff`. They answer only what a signed-out visitor to pantopus.com can see, and less: published businesses and active items; never the street of a home-based business, a stock count, a phone, an email or anything about a customer. Nothing is ordered, booked or paid through it: `build_order_handoff` prices a bag and answers a `pantopus.com/b/<username>?order=1&bag=1&prefill=…&source=mcp_agent` link, `check_booking_slots` answers `pantopus.com/book/…?slot=…&source=mcp_agent` links, and the person finishes on Pantopus. Every link carries `source=mcp_agent`, so a business's Insights counts those visits and orders as "AI assistants". Limits: 30 requests a minute and 500 a day per IP address; the stop switch is the API's `MCP_PUBLIC_ENABLED` ([launch checklist](../release/prod-config-checklist.md), Appendix A). The answers are marked `X-Robots-Tag: noindex`: they are for assistants, not for a search index. |
| Launch cuts | `src/proxy.ts`, `isLaunchCutPath` in `src/lib/featureFlags.ts` | A switched-off feature's public addresses redirect to `/`, so search engines hold nothing for it. |

## What each part of the app has

| Part | Pages a search engine can read |
|---|---|
| Place & Verification | `/place`, `/start` (address lookup), `/tax-check`, `/property-records` (51 states/DC, 3,144 counties, 166 cities), `/verify-claim`, `/verify-residency` |
| Today, Pulse, Moments, Plans, Support Train, chat | `/today`, `/pulse`, `/moments`, `/plans`, `/support-train`, `/chat` |
| Local news (Today's Around you) | `/news` (what Pantopus Briefs are, latest briefs, questions people ask, every active state and place), `/news/<state>` (state hub linking city hubs, latest briefs and state property records), `/news/<state>/<city>` for each place with at least three ready briefs (indexed while `indexable` is true), `/news/<state>/<city>/<slug>` for every ready brief, plus `/news-sitemap.xml`, `/news/feed.xml` and `/news/<state>/<city>/feed.xml`. A story's post at `/posts/<id>` renders the same page with canonical on `/news/…`. |
| Local businesses | `/businesses` (overview of live business features: claim & verify, Business File, free public page, importing a menu or catalog, pickup orders now or at a chosen time up to 14 days ahead, punch cards, invoices, Crew Day, Plans, Mail) and published business pages at `/b/<username>` and `/b/<username>/<slug>` (listed in `/sitemap.xml` via `GET /api/b/sitemap`). Business accounts reached at `/<username>` canonicalize to `/b/<username>`. A page with a catalog carries it as structured data (`Menu` for food, `OfferCatalog` otherwise, with prices, and an `OrderAction` while it takes orders). Items in the main Search (Wave 1) are for signed-in people and add no public page: an item's public address stays its business's page (`/b/<username>?item=…`, canonical `/b/<username>`). Rewards (`/app/rewards`) is private, like everything under `/app`. `/order/<token>` (a guest's order), the bag and checkout are never for search engines: `noindex`, and `/order/` is in `PRIVATE_PATHS`. `/list-your-business` (a free page in a minute) is indexed and listed too, since December 2026. The public directory is built and switched off: `/businesses/explore`, and while the launch key `business_directory` is on, a page per place (`/businesses/explore/portland-or`) and per kind of business there (`…/portland-or/bakery`), only where at least three published businesses fill it (`GET /api/public/businesses/sitemap-entries`). A filtered, searched or later page says `noindex, follow` and is canonical to the page it came from; so does an empty one. It never shows an unclaimed listing, a street address, or any point for a home-based business. The business map (`/app/discover` while the server switch `business_map` is on; [plan](../product/business-discovery-map/README.md)) is for signed-in people only: it adds no public page, and unclaimed catalog listings never get one (the founder, December 9). |
| Mail and Christmas cards | `/mail`, `/cards`, `/cards/christmas`, `/cards/<card>`, `/cards/collection/<name>` (while Christmas cards are on); the thank-you cards' `/cards/<card>` and `/cards/collection/<name>` pages, in the sitemap and under the maker on `/cards/thank-you`, only while the server's public list (`thank_you` on `GET /api/mailbox/cards/designs`) says a collection is `open`. The year-round photo card (`photo_card_everyday` on the same list) has no public page, no `/cards/<card>` address and nothing in the sitemap: its front is the sender's own photo, so there is nothing of it for search engines to read, and its link page (`/open/…`) stays `noindex`. `/cards` is the sheet of every occasion ([what it does](../product/card-sheet-2026-12-23/README.md)); the Christmas cards moved from it to `/cards/christmas` on December 23, 2026, with their title, description and structured data, and every Christmas card and collection is under that page in its trail. The other days' cards (`/cards/birthday`, `/cards/thank-you`, `/cards/weve-moved`, `/cards/valentines-day`, `/cards/new-year`, and `/cards/any-occasion` for whatever has no card of its own) are each made and answered on one page, with its questions as structured data, in the sitemap and under its stamp on `/cards`. One is there while the same list's `occasions` says it is `open` (birthday, thank-you, “We’ve moved” and any occasion always), and says when it is back when it isn't; its address stays the same every year. A card's link (`/c/…`) and calendar file (`/c/…/reminder`) stay `noindex`. Once Christmas cards are over (`open: false` on the list), `/cards/christmas` stays up as "put away until November", and a Christmas card's page keeps its address and leads to `/cards` |
| Topics and guides | `/social-network`, `/home-buying`, `/home-management`, `/home-safety`; `/guides`, `/guides/feed.xml` and fifteen `/guides/<slug>` (including flood zones, radon, wildfire risk, earthquake risk, drinking water & PFAS, property records, tax appeals, homestead exemptions, home buying, data-broker removal, meals, chores, plans, Christmas cards and proof of address) |
| The account and the app | `/register` (Sign up), `/login` (Sign in), `/download` (Get the app), `/pricing`, `/help` |
| The company | `/about`, `/about/data-sources`, `/contact`, `/privacy`, `/terms`, `/child-safety`, `/delete-account`, `/llms.txt`, `/llms-full.txt` |
| People's own content | A shared post (`/posts/<id>`) or listed profile (`/<username>`, `/u/<username>`) can be read when a link leads to it; personal profiles are not listed in the sitemap (a local news story's post is listed at its `/news` address, and published business pages at `/b/<username>`). Plans, cards in the mail, Support Trains and every link-token page are closed. |
| Gigs (on since December 27, 2026) | `/gigs` says what it is, for whoever needs a hand and whoever wants work, with the fee in the server's words and eight questions. Somebody signed in who opens it gets the tasks (`/app/gigs`). An **open** task's page (`/gigs/<id>`) can be found by a search: title, words, photos, price, day, city. Never who posted it, an address or a point. Kept out: a task whose words hold an address, a phone number, an email address or a way in, or say that nobody is home; care for a child or an older person; one asked of a single helper; one for the closest homes only; one that is taken. |
| Marketplace (on since December 27, 2026) | `/marketplace` says what it is, for buyers and sellers. Somebody signed in who opens it gets the listings (`/app/marketplace`). A listing's page (`/listing/<id>`) can be found by a search while it is for sale: title, words, photos, price, condition, a town or area (never a street, also where its seller shows the exact place on Pantopus) and never who sells it. Kept out: words that hold an address, a phone number, an email address or a way in; a home or room for rent; one for the closest homes only. A private match has no page. The words check leans toward leaving a page out: a wrong guess costs a place in a search, not somebody's privacy. |
| Gift cards of a business (on since December 27, 2026) | Named on `/businesses` (a line and the question how to buy and use one), `/llms.txt` and `/llms-full.txt` while the server says they are on sale (`gift_cards` on `GET /api/public/business-fees`, read within the hour). A gift card and its code never have a page. |
| General business directory, booking pages, personas | Nothing while their keys are off: their addresses redirect to `/`. |
| Real-World Dispatch (asking local businesses, helpers and Crew Days; selling, renting, lending and giving away things) | Nothing, by design: every request is at someone's home. Every `/api/dispatch` answer says `Cache-Control: private, no-store` and `X-Robots-Tag: noindex, nofollow`, and so does every page under `/app/dispatch`, `/app/businesses/<id>/dispatch` and `/app/businesses/<id>/crew-days` (`next.config.js`); all of it is under `/app/`, in `PRIVATE_PATHS`, with no sitemap entry and no public page. An item someone puts up is matched privately and never listed. |
| Crew Day (one crew, one trip, several homes on a street) | `/crew-day` says what it is, for a home and for a crew: in the sitemap, the footer, `/help`, `/businesses` and `/llms.txt`. A street's invitation (`/crew-day/<code>`) is shared by link, so it stays crawlable for its preview and says `noindex, nofollow`: it names a street and nobody has asked for it to be found by search. One home's visit (`/crew-day/visit/<token>`) is private: its link is its key, so it is in `PRIVATE_PATHS`, says `noindex` and `no-referrer`, and visitor counts get only `/crew-day/visit/[key]`. |

## When something is taken down

- A business's page (`/b/<username>`, its extra pages, its share picture) is asked for at each view: the API says whether it is public now, before
  anything kept is shown (`src/lib/site/shopPublic.ts`). Taken down: 404 and `noindex` on the next view. The API can't say: 503, so that a
  search engine comes back later. The sitemap reads the list of businesses anew each time.
- A listing or a task that is over answers 410 (`src/lib/site/goneCheck.ts`).

## When a feature is switched on

For a launch-cut key going on ([launch-scope flags](../launch-scope-flags-2026-10-01.md)) and for any new feature
people can reach. Do it in the pull requests that switch the feature on, so it goes to staging with the feature and
reaches search engines when the founder promotes.

1. **Its own page.** A public page at its own address that says what the feature is in the words people type into a
   search box, with its own title, description, canonical link, share picture, the questions people ask (with their
   structured data) and the app buttons. Add the address to `PERSONAL_RESERVED_USERNAMES`
   (`backend/utils/personalUsername.js`) so nobody can take it as a username, after checking nobody has.
2. **Its public content.** Decide which of its pages are for search engines (a public listing, an open task) and
   which never are (anything reached by a private link, anything that shows a home). The first kind says
   `robots: { index: true }`, has a canonical link and structured data of its kind; the second says `index: false`
   and gets the `X-Robots-Tag: noindex` header in `next.config.js`. A link-token path also goes in `PRIVATE_PATHS`
   (`src/app/robots.ts`) unless it is shared publicly or needs a link preview: `/open/`, `/c/`, `/cards/journey/`,
   `/plan-link/` and `/plan-invitation/` stay out of it on purpose, because a crawler sees noindex only on a page it
   may fetch (a blocked path that is linked publicly can still be listed as a bare address).
3. **The sitemap.** Add its pages to `PUBLIC_PAGES`. A list of content comes from one cached backend answer, the way
   the county pages do, never from a call per item.
4. **The middleware.** With the key on, its public addresses answer; with the key off, they still redirect.
5. **Links in.** The homepage (its top bar, a section, the footer) and the pages of related parts link to it. A page
   nothing links to is rarely found. A pillar or guide page listed in `src/lib/site` is in every footer at once; any
   other main page goes in `src/lib/site/footerLinks.ts`, and `/help` links it.
6. **The words elsewhere.** The homepage and `/about` name it. If it costs money, `/pricing` says what, from the
   figure in the code.
7. **The stores.** New App Store and Play text that names it: description, subtitle or short description, keywords,
   screenshots. Draft the text in the pull request; the consoles are the founder's.
8. **This page.** Update the two tables above and the row below.

What each switched-off feature will need:

| Key | Its search work |
|---|---|
| `open_gigs` | Done December 27, 2026 (the row above). Left: the store text with the next store builds; asking Search Console for `/gigs`; a page per kind of help and city only once real tasks fill it. |
| `marketplace` | Done December 27, 2026 (the row above). Left: the store text with the next store builds; asking Search Console for `/marketplace`; confirmed facts (size, what works) in the product data, after a look at each; a page per category and city, and a public browse page, only once real listings fill them. |
| `business_directory` | Built (December 2026, Phase A): `/businesses/explore` with its place and kind pages, their titles, canonicals, `CollectionPage` + `ItemList` data, share picture, sitemap entries, and links from `/businesses`, the footers and `/llms.txt`. All of it appears and leaves with the key, which the server (`LAUNCH_FEATURES`) and the web (`NEXT_PUBLIC_LAUNCH_FEATURES`) both need. Left for the day it goes on: the store text, and asking Search Console for `/businesses/explore`. |
| `business_map` (server switch) | Built on the web (December 2026), off in production. The map is signed in and listings get no public pages, so its search work is words, not pages: when the founder turns it on in production, `/businesses` names the map ("Find your business on the map", claiming a listing from its pin, nobody pays to be seen) and gains the question "Is my business already on Pantopus?", and the App Store and Play text name it. The drafts are in the web pull request that built the map. A city or category page of businesses comes only once claimed businesses fill it, as for `business_directory`. |
| `business_gift_cards` (server switch) | Done December 27, 2026 (the row above): the words come and go with the switch. Left: the store text with the next store builds. |
| `public_scheduling` | Booking pages at `/book/<slug>`: readable for a business that wants a public page; one-off and token links stay closed. |
| `beacon`, `personas` | Public pages at `/persona/<handle>`: profile structured data. |
| `household_extras`, `mail_extras`, `gift_funds`, the card keys | Inside the app: the Today, Mail, Christmas cards and Support Train pages and the store text name what was added. |
| `CARD_EVERYDAY` (server) | The year-round thank-you collection's pages appear and leave with the server's `open`; when it is on for good, the store text and `/cards`' own title and description name thank-you cards too. |
| `CARD_OCCASIONS` (server, on unless 0) | Each occasion's page (`/cards/<occasion>`) appears and leaves with the server's `open`. A new occasion needs its words, title, description, share picture and questions in `components/mailbox/cards/cardOccasions.ts`, its art from `scripts/draw-occasion-art.mjs` and its `stamp` in `backend/services/cardSheet.js`; the sitemap and `/cards` pick it up by themselves. `/llms.txt` names the kinds of card. |
| `CARD_RED_ENVELOPE` (server, off in production) | `/cards/lunar-new-year` appears in the sitemap, on the sheet and in `/cards`' description by itself. On that day `/llms.txt` and the store texts name red envelopes. People search for them, and for ones to print, from early January. |
| `real_world_dispatch`, `real_world_dispatch_paid_help`, `real_world_dispatch_paid_goods` (server switches) | Built (December 2026, Track A), on for test accounts on staging only. It will never have a page per request, item or Crew Day: each is at a home. Its search work is words: when the founder turns it on in production, `/businesses` names it ("people near you ask privately; licensed businesses near them quote"), `/help` says how to ask from Today, and the App Store and Play text name asking for help, Crew Days and, once paid goods are on, selling and renting things nearby. |

## Rules that hold

- No page per address and no address in any link. Search engines index states, counties and cities, never a home.
- Staging, previews and local builds are never readable by search engines.
- A page per city, county or category exists only when something real fills it. No padded pages.
- Every figure on a public page names its source and its date.
- New public words use neither "neighbor" nor "Neighborhood" (the founder, November 7 and 16).
- Nothing switched off is made public to win a search.
- Never redirect `www.pantopus.com`. The apps share links there (`https://www.pantopus.com/posts/<id>`) and both
  claim it for app links, which a redirect on `/.well-known/` breaks (`next.config.js`, the `headers()` note). Both
  hosts answer every page; each page's canonical link names `https://pantopus.com`, which is what search engines index.

## The founder's steps

Only the founder signs in to these. Each step says where to click.

1. **Promote `dev` to production.** Nothing in `dev` reaches a search engine before that.
2. **Google Search Console** (search.google.com/search-console, the property `pantopus.com`; it has been verified as
   a Domain property since March 24, 2026, and the sitemap was submitted on November 24).
   - Left menu, "Sitemaps": submit both `sitemap.xml` and `news-sitemap.xml` so Google discovers breaking local briefs rapidly alongside all evergreen property, safety, verification and business pages. Both should read "Success" with a recent "Last read" date.
   - Optional for local news discovery: submit Pantopus's publication profile and RSS feeds (`/news/feed.xml` and active `/news/<state>/<city>/feed.xml`) in Google Publisher Center (`publishercenter.google.com`) and verify `news-sitemap.xml` in Bing Webmaster Tools.
   - The search bar at the top ("Inspect any URL"): paste one address, press Enter, wait for the answer, press
     "Request indexing". Google allows about ten a day. In this order: `https://pantopus.com/`, then `/register`,
     `/login`, `/download`, `/pricing`, `/help`, `/about`, `/cards`, `/start`, `/property-records`, `/guides`, then
     any pillar page that still reads "URL is not on Google".
   - Left menu, "Pages" (under Indexing), once a week: how many pages are indexed, and why the others are not.
     "Discovered – currently not indexed" and "Crawled – currently not indexed" are usual for a young site and clear
     over weeks. "Alternate page with proper canonical tag" is right for `www.pantopus.com` addresses.
   - Left menu, "Performance": the searches that showed Pantopus, with the query `pantopus` first.
   - There is no setting for the links under a result (sitelinks). Google removed its last one in 2016.
3. **Bing Webmaster Tools** (bing.com/webmasters; the site was imported from Search Console). "Sitemaps": the same
   sitemap reads "Success". "URL Submission": paste the same addresses, all at once. Bing's index also feeds
   DuckDuckGo, Yahoo and ChatGPT's search.
4. **The brand's own profiles.** A search engine learns that "Pantopus" is this company from profiles that name it
   and link to `https://pantopus.com`. Create the ones you will keep (a LinkedIn company page first, then Instagram,
   Facebook, X, YouTube, TikTok), each with the name "Pantopus", the same logo, the homepage's one line, and the
   website. Then give a session the addresses: they go in the homepage's `Organization` as `sameAs`
   (`src/lib/site/jsonLd.ts`) and in the footer. None is listed until it exists.
5. **GitHub.** The public repository's "Website" field (the gear beside "About" on the repository's page) reads
   `https://pantopus-staging.vercel.app`. Change it to `https://pantopus.com`.
6. **The App Store and Google Play listings.** Both store pages show for a search of "Pantopus". Send the new text
   (#4732) for review, and check that each listing's website is `https://pantopus.com`.
7. **Google Business Profile** (business.google.com). Google gives one only to a business that meets customers in
   person, at its place or theirs; a company whose product is only an app does not qualify, and a profile made
   anyway can be suspended. If Pantopus has an office that receives people at stated hours: "Add your business",
   the name "Pantopus", the category "Software company", the real address, phone, website and hours, then the code
   Google posts or phones. If it has none, skip this step. Never a made-up address.
8. **Links from other sites.** The largest thing outside the code. Each real page that names Pantopus and links to
   `https://pantopus.com` counts: your own LinkedIn profile, a Product Hunt launch, a Crunchbase entry, a local
   paper's story, a partner's page. Never paid links and never link exchanges.
9. **The MCP server, once it is in production.** Open `https://api.pantopus.com/.well-known/mcp.json` in a browser:
   it should name `pantopus-local` and the address `https://api.pantopus.com/mcp`. To try it, in Claude: Settings,
   "Connectors", "Add custom connector", paste `https://api.pantopus.com/mcp`, then ask "find a bakery near Camas,
   WA on Pantopus". Listing it in Anthropic's connector directory and OpenAI's is optional and worth doing once
   about 20 businesses have a storefront with ordering on; each directory has its own submission form, which only
   you fill in. To stop the server at once: `MCP_PUBLIC_ENABLED=off` in the API's env file
   ([launch checklist](../release/prod-config-checklist.md), Appendix A).

### The links under a result (sitelinks)

Google chooses them by itself, and nobody can ask for them, pay for them or mark them up. It shows them when it is
sure one site is the answer to the search (a brand's name), and it picks pages it finds important and distinct. What
makes them likely, all of it in place once this is promoted and indexed:

- `pantopus.com` is the first result for "Pantopus", and enough people search the name.
- The main pages are indexed, each with its own title, one clear heading and words of its own.
- Every page links to those main pages under the same short words ("Sign up", "Sign in", "Pricing", "Help", "Get
  the app", each part's name).
- The addresses are short and say what the page is (`/pricing`, `/help`, `/download`).

It usually takes some weeks after the pages are indexed, and a small site may get the one-line kind (four links in
a row) before the large kind.

## How to check a page

- The page's source in production: its `<title>`, description, `rel="canonical"`, `robots` and any
  `application/ld+json` block.
- `https://pantopus.com/robots.txt` and `https://pantopus.com/sitemap.xml`.
- Asked as Googlebot (`curl -A 'Googlebot/2.1' <address>`), the title, description and canonical link sit before
  `</head>`. A page rendered per request can send them inside `<body>` to anything missing from `htmlLimitedBots`.
- Search Console's URL inspection for whether Google holds the page, and its Rich Results Test for structured data.

## Gaps, as of December 4, 2026

Facts for whoever builds next. Remove a line when it is fixed.

- Production (`master`) is behind `dev`: the November 25 search build, November 29 upgrades, December 2 Around you news pages, and these December 4 full-app SEO upgrades wait on the founder promoting `dev` to `master` (until then, `/news`, `/businesses`, `/download`, `/pricing`, `/help` and the new sitemaps/feeds are not live for Google on `pantopus.com`).
- Around You brief coverage: `eagerBriefs()` (`backend/services/aroundYouService.js`) pre-generates AI briefs only for regions opened by a user within the last 7 days (top 12 front-page stories + multi-source stories, capped at `AROUND_YOU_BRIEF_DAILY_TOKEN_CAP`). Stories with `facts-only`/`pending`/`event:`/`road:` intentionally stay off public pages so no thin or unready page is indexed. If the founder wants proactive public news SEO in priority launch cities even on quiet days, a scheduled seed list of priority regions can be passed into the eager-briefs job.
- Search engines still hold old copies: "Pantopus - Your real-world network" at `www.pantopus.com`. They clear as
  each page is read again (the founder's step 2).
- "Pantopus" is also the name of a sea spider (Pantopoda) and a proton-pump-inhibitor medication brand (pantoprazole),
  so the bare word has other answers until the brand's profiles and links exist (the founder's steps 4 and 8).
- Square and Shopify are not named on `/businesses`: no server has their keys. Add the words (and a question) when the founder sets them.
- Neither store listing names Gigs, the Marketplace or gift cards. Drafts are in the pull request that made `/gigs` and `/marketplace`; the founder posts them with the 3.0.0 builds.
- Nothing links to a single listing or task but the sitemap and the person who shares it: there is no public browse page yet.
- Neither store listing names ordering for pickup (now or for a later day), punch cards or importing a menu. The founder posts those texts with the next store builds.
- The Play listing describes posting tasks and paid services. The App Store text names neither Mail, Christmas
  cards, Moments nor property records. New text for both is in #4732, which waits for the founder.
- No company social account is known, so the homepage's `Organization` has no `sameAs`.
- The apps have no rating in their structured data (none is invented), so Google shows no app rich result.
- The Christmas card tiles on `/cards` keep an empty `alt` because each tile's caption is its link's words; the
  card's own page labels its picture, and the sitemap names each card's picture.
- `/pricing` prints the stamp prices from `backend/services/mailStamps.js` by hand; a comment there says so.
- `news` is reserved as a username (`PERSONAL_RESERVED_USERNAMES`); `businesses` and `sitemap` are reserved (`RESERVED_USERNAMES`). Production's accounts are the founder's to check (`select count(*) from "User" where lower(username) in ('news', 'businesses', 'sitemap')`) before promoting.
- The apps' link files (`apple-app-site-association`, `assetlinks.json`) claim neither `/news/*` nor
  `/app/today/around/*`. A story page's "Open in Pantopus" opens the app by its own scheme
  (`pantopus:///app/today/around/<id>`) on a phone, the store after a moment when the app isn't there, and the story in
  Pantopus on the web on a computer.
