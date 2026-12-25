# First-launch scope flags (2026-10-01)

For the first launch the founder cut eight features (direction of 2026-09-27; see the "LAUNCH SCOPE" block in the
coordination hub). More keys came later: `gift_funds` (2026-10-06), `mailbox` (founder decision of 2026-10-09, with
the Instant Screens work), `pulse_redesign` (founder decision of 2026-10-15, pausing the Pulse build),
`holiday_cards` (founder decision of 2026-10-30, Christmas cards in Mail; built switched off), `card_table` (founder
decision of 2026-11-06, the Christmas card on the table; built switched off) and `holiday_card_memories` (the founder's
approved memories plan of 2026-11-02, a card's own photo and voice; built switched off on 2026-11-10) and
`card_note_help` (founder decision of 2026-11-11, "Help me write it" on a Christmas card; built switched off) and
`card_share_video` (founder decision of 2026-11-14, sharing a Christmas card as a video; built switched off). They are
**hidden behind flags, not deleted**: every screen, route, API, job and test is still
in the code, and any feature comes back by switching its flag on. This document says what each flag hides, how to switch
one back on, and the calls that were made while hiding them.

## The switches

One key list is shared by all four codebases. A feature is **off** unless its key is listed; `all` switches every
feature on.

| Key | Cut | What it hides |
|---|---|---|
| `beacon` | 1. Beacon and creator tools | Beacon pages and the Beacons feed, following publishers, audience management and the Audience bell/stream, creator inbox, broadcasts, membership tiers, Beacon push settings |
| `personas` | 2. Personas and identity switching | Persona pages, the identity "Switch"/Identity Center and View-as, persona DMs, the web "Professional" profile (with `open_gigs`) |
| `marketplace` | 3. Marketplace | Listings (browse, detail, create, Snap & sell), offers and trades, My Listings, saved listings, Market chat filter and listing cards, Items on maps, the receipt's Marketplace stats |
| `open_gigs` | 4. Open Gigs marketplace | Posting tasks for bids (every composer, Hire help, Post task, checklist Hire, Ask a neighbor), browse/search/map, bids, offers and counters, task Q&A, My bids, Tasks widgets, the rebook rail, and the My Tasks row in the iOS and Android side menus (added 2026-11-17). **Kept:** task detail and lifecycle for tasks you are part of, the My tasks screen (web's profile list still opens it), payments, tips. **Rules with it on (2026-12-23):** posting, bidding on and taking a task are for people 18 and older, and work a licence covers goes only to the owner of a business whose licence for it is in force (`backend/services/gigEligibility.js`); the Tasks row on "Verified homes nearby" is open whatever the meter says |
| `public_scheduling` | 5. Public scheduling | Every Scheduling entry, booking pages, event types, availability, team scheduling, My bookings, booking reminders. While the key is off the server takes no booking either: the public slots, one-off link, booking and waitlist routes, booking-page changes and booking notes answer 403 `SCHEDULING_UNAVAILABLE`, and no booking email goes to someone who isn't a member (added 2026-11-17). **Kept:** invoices, packages and payouts screens (and `GET /api/public/book/:slug`, which the public package page reads); the scheduling engine |
| `business_directory` | 6. General business directory | The public directory (`/businesses/explore`, built December 2026), Discover businesses, business search results and filters, the business map layer and the map's business filters, the Discover hub (needs #3 and #4 too). **Kept:** business pages by link, creating and running a business, the Explore Map with its Posts layer |
| `household_extras` | 7. Household extras | Home bills, packages, pets, polls and the family calendar (tiles, tabs, cards, "+" actions, reminders, Today/Hub rows, activity rows, notification toggles); package tracking in the mailbox (native package mail reads as plain mail: no tracking, Share ETA, Report issue or virtual unboxing; the unboxing screen and the mailbox menu's "Scan an item", which opens it). **Kept:** Place bill benchmark and its opt-in, the address calendar, health score, tasks, issues, documents, emergency, access, guests, members |
| `mail_extras` | 8. Mail extras | Writing letters (Compose / Write a letter / Send mail), ceremonial letters, certified mail and e-signing, Family Mail Party, community mail, mail event invitations, translations; the Stamps postage wallet and its header actions (call 9); Earn, the mailbox's offer and ad earnings (call 12). **Kept:** the mailbox for received mail, vacation hold, My Mail Day, the vault and the Stamps gallery |
| `gift_funds` | 9. Support Train gift funds (added 2026-10-06 by L3) | The organizer's gift fund: Start a Train's "Gift funds" option, the Manage gift fund section, the "Gift Funds" support type on Train pages, and the fund enable and contribution routes (403 `GIFT_FUNDS_UNAVAILABLE`). No app can take a contribution yet, and the payee, holding, fee and non-member questions wait for the founder (status/FOUNDER.md, L3). **Kept:** everything else about Trains |
| `mailbox` | 10. Mailbox (added 2026-10-09, founder decision; `docs/product/instant-screens-contract-2026-10-09.md` §9) | The mailbox for received mail: Incoming, Counter and Vault, the Me / Home / Biz drawers, letters and the item detail, My Mail Day, vacation hold, mail search, the Stamps gallery, the Hub's mail tile, "Scan mail" chip and Mailbox shortcut, mail rows in Today, the Hub, the briefings and activity, mail notification settings, and the assistant's mail tools. The tab that read **Mail** reads **Messages** and opens the conversation list; its badge counts unread messages. The server sends no mail notifications, pushes or emails, counts no mail in badges or lists, and skips Mail Day and the other mailbox jobs. **Kept:** address verification by postcard ("Verify your address by mail"), home permissions (`mailbox.view` and the rest), all Mailbox code |
| `pulse_redesign` | 11. The Pulse redesign (added 2026-10-15, founder decision; the build kit is `docs/product/pulse-build/`) | What the Pulse build added from October 13: the five-tab bar with Pulse and Plans as tabs, the Pulse page (area picker, topic lanes, quiet card, post status), the conversation page, the audience picker, follow and card controls, Pulse preferences, Pulse-mode posting, offers and claims, Helpful and thanks, and the Ask reminder. With the key off the apps are the October 13 apps: four tabs (Place · Today · Nearby · Messages), and Pulse is the October 13 feed that opens from Nearby, with its composer and post page. The server refuses every `/api/pulse` route and a Pulse-mode post (403 `PULSE_REDESIGN_UNAVAILABLE`), stores no follow alert, Helpful, thanks or offer notices, and skips the Ask reminder job. **Kept:** the October 13 Pulse and everything it uses; the rules and fixes in call 15; all redesign code, tables and tests |
| `holiday_cards` | 12. Christmas cards (added 2026-10-30, founder decision; needs `mailbox` on too; built switched off, see NEXT_STEPS "Christmas cards") | Sending Christmas cards through Mail: the "Send a Christmas card" row at the top of your own mail, its four screens (who it's for, pick one of the 17 pictures, write on the back, seal it for the day), today's card and taking it back. Also the card routes (`GET`/`POST /api/mailbox/cards`, `POST /api/mailbox/cards/:id/take-back`), which answer 404 while either key is off, the email to someone not on Pantopus (and its one reminder three days later, in the sender's daytime, while the server's `CARD_EMAIL_REMINDERS` isn't `0`) and the `holiday_card_claimed` notice. **Kept:** cards already received stay in the Mailbox and the Vault and still open as cards; a sealed card stays shut until Christmas morning whatever the key, and the morning notice still counts it; writing letters stays behind `mail_extras` |
| `card_table` | 13. The Christmas card on the table (added 2026-11-06, founder decision; needs `mailbox` and `holiday_cards` on too; built switched off; the design is `docs/product/christmas-card-table/`, progress in NEXT_STEPS "Christmas cards") | A card opening full screen on its table, by hand or with buttons, on every app (the iPhone Duo as a folded card), the new card face and pen, the paper Mailbox row, "Open it the way they will" and "See it the way they did", sharing a card as a picture or a link, sending a card by link (`to: { link: true }` answers 400 `CARD_LINK_OFF` while the key is off) the public card pages (`/cards`, `/cards/<slug>`, `GET /api/mailbox/cards/designs`, 404 while the key is off), the share count (`POST /api/mailbox/cards/shared`, 404 while the key is off) a picture at the top of a card's email and its reminder (the card's front lying on its open envelope, the stock picture the sender picked, founder November 16; never the note, signature, photo or voice; the sealed envelope for a card sealed until Christmas), and on the page a card's link opens (`/open/<mail id>`) the card's front lying on its open envelope (the stock picture only, from `card.front`; a card sealed until Christmas shows the shut envelope; with the key off the plain page shows the same front in its panel). **Kept:** with the key off every app shows today's reader and today's card, cards sent by link that are already waiting can still be opened from their link, and the older picture files stay on the website for old apps |
| `holiday_card_memories` | 14. A card's own photo and voice greeting (added 2026-11-10; the founder approved the [memories plan](product/christmas-card-memories-plan-2026-11-02.md) and its drawings; needs `mailbox` on too, and sending a card needs `holiday_cards`; built switched off) | Adding a photo or a voice greeting (AAC-LC in MP4, up to 60 seconds) to a card: `POST /api/mailbox/cards/media` and the uploader's preview `GET /api/mailbox/cards/media/:fileId` (404 while the key is off), `photo` / `voice` on `POST /api/mailbox/cards` and its preview (403 `CARD_MEDIA_OFF` while the key is off: never sent without them), and `media.photo.usable` / `media.voice.usable` in `GET /api/mailbox/cards`. **Kept:** with the key off, cards already delivered keep their photo for their reader (`GET /api/mailbox/:id/card-media/:fileId` and Sent's own route need only `mailbox`), and every app shows today's card |
| `card_note_help` | 15. "Help me write it" on a Christmas card (added 2026-11-11, founder decision; needs `mailbox` and `holiday_cards` on too; built switched off, see NEXT_STEPS "Christmas cards") | The "Help me write it" button on the card's write step and its panel: one optional line to mention, then up to three notes written by Claude (heartfelt, light, brief) within the card's 300 letters, to pick from and edit. `POST /api/ai/draft/card-note` answers 404 while any of the three keys is off, and `GET /api/mailbox/cards` says `note_help: true` only while they are on and the server has its Claude key. **This is a server key only:** the apps carry no build key for it and show the button when the server says `note_help`, so switching it on the backend turns it on for the web and for every app build that has the button. **Kept:** with the key off every app looks and works as before; nothing about a card that was sent changes, and a note picked from the helper is stored and shown like any typed note |
| `card_share_video` | 16. Sharing a Christmas card as a video (added 2026-11-14, founder decision; needs `mailbox`, `holiday_cards` and `card_table` on too; built switched off) | **Picture \| Video** at the top of "Share this card" on every app, for a card that isn't sealed: a 12-second film of that picture's card arriving on its table (envelope, seal, flap, the card turning, a "PANTOPUS POST · Send one at pantopus.com/cards" slip), one per picture, the same for everyone. It never holds a note or a name: the envelope says "For you" from "Pantopus" and the back carries the invitation. `GET /api/mailbox/cards/share-video/:design` answers 404 while any of the four keys is off, and the apps then show only pictures. The 67 films live in the server's public file storage under `card-videos/v1/` (made by `frontend/apps/web/scripts/film-card-videos.cjs`, put there by `backend/scripts/upload-card-videos.js`; see "Remaking the videos" in `docs/product/christmas-card-table/pictures.md`). **This is a server key only:** the apps carry no build key for it, so switching it on the backend turns it on for the web and for every app build that has the Video choice. Upload the films before switching it on (`scripts/deploy/upload-card-videos.sh <ssh target> <backend container>` from the Mac). **Kept:** with the key off every app looks and works as before; a sealed card shares only as its sealed picture either way |
| `card_replies` | 17. "Write back" on a Christmas card (added 2026-11-17, founder decision D4 of the [card experience plan](product/mail-cards-experience-2026-11-17/README.md); needs `mailbox` and `holiday_card_memories` on too; built switched off) | "Write back to {first name}": one reply to a Christmas card, a note only, as a letter of its own (never a card, never a stamp). Its routes (`/api/mailbox/cards/:id/exchange`, `/reply`, `/reply/preview`, `/reply/take-back`) answer 404 while it's off. **This is a server key only:** the apps carry no build key for it. **Kept:** with the key off a card's back has no "Write back" and every answer is as before |
| `card_travel` | 18. The travelling card (added 2026-11-21, founder decision D1–D6; needs `mailbox`, `holiday_cards` and `card_table` on too; built switched off) | Whoever receives a Christmas card can pass the same card on, free, with a note of their own, to up to two people; the envelope collects a postmark in every town; a public journey page (`/cards/journey/<id>`) shows towns and dates only; everyone who held the card hears when it reaches a town (`holiday_card_travelled`). The "Let it travel" switch on the seal step, "Pass it on", the postmarks, the journey line on Sent and the goal line on `/cards`. Its routes (`/api/mailbox/cards/towns`, `/cards/town`, `/cards/:id/pass-on*`, `/cards/journeys*`) answer 404 while any of the four keys is off. **This is a server key only:** the apps carry no build key for it. **Kept:** with the key off every screen, answer and timing is as before, and a card sent asking to travel is an ordinary card |
| `card_shelves` | 19. "Pick a card" and pantopus.com/cards as shelves (added 2026-11-21, founder decision; the design is [card-shelves-2026-11-21](product/card-shelves-2026-11-21/README.md); needs `mailbox` and `holiday_cards` on too; built switched off) | One large card from each collection, then a shelf per collection that scrolls sideways, and a page per collection (in the apps' and the website's step 2, and at `/cards` and `/cards/collection/<slug>`), with the bar under them only once a card is chosen. Both card lists say `shelves: true` while it's on. **This is a server key only:** the apps and the website learn it from the server's answers. **Kept:** with the key off every screen is today's (the names row and one collection at a time); the collections' facts (`short`, `slug`, `pick`, `parts`) and each card's `mood` are sent either way, and older apps ignore them. The public list is cached for up to an hour, so `/cards` can take that long to change after the key does |
| `profile_sources` | 20. The profile with sources (added 2026-11-23, founder decision; the design is in the profile build's SPEC; built switched off) | `pantopus.com/<username>` and the apps' profile drawn from the server's blocks: every line marked Seen, Signed or Said, the rings, and a share sheet where a person chooses which parts their link shows. **Two switches:** the backend's `PROFILE_SOURCES` (`1` on, `0` off; unset, on for hosted staging and off elsewhere, like `AROUND_YOU`) and each app's `profile_sources` launch key. On the web the key alone does nothing while the server's switch is off: the page asks `GET /api/profile-page/:username` and draws today's profile whenever no page comes back. **Kept:** with either off every profile screen and read is today's. **Since 2026-11-24** (the founder: "if they are built and merged they should be available") the server's switch answers on unless set to `0`, and the iPhone app draws the page in every build without the key |

A surface that belongs to two cut features shows only when **both** are on.

**November 6, full Mailbox activation:** the founder enabled `mailbox`, `mail_extras` and `holiday_cards` together for production and the iOS release. These are the Mailbox’s three launch-cut keys. The [release checklist](release/prod-config-checklist.md) records the applied server settings, TestFlight build and web deployment status. Other launch-cut keys are unchanged.

## Switching a feature back on

List its key (comma-separated, or `all`) in each place, then redeploy / rebuild:

| Codebase | Setting | Where it is read |
|---|---|---|
| Backend | env `LAUNCH_FEATURES` | `backend/utils/featureFlags.js` (`isLaunchFeatureEnabled`) |
| Web | env `NEXT_PUBLIC_LAUNCH_FEATURES` (inlined at build) | `frontend/apps/web/src/lib/featureFlags.ts` (`launchFeatures`) |
| iOS | build setting `PANTOPUS_LAUNCH_FEATURES` (Config/*.xcconfig → Info.plist `PantopusLaunchFeatures`); Debug builds also read the env var | `Pantopus/Core/Environment/LaunchFeatures.swift` |
| Android | `PANTOPUS_LAUNCH_FEATURES` in the build's `.env` or environment (→ BuildConfig) | `data/src/main/java/app/pantopus/android/core/LaunchFeatures.kt` |

Store builds (`ios-beta.yml`, `android-beta.yml`) take the iOS and Android value from the GitHub Actions variable
`PANTOPUS_LAUNCH_FEATURES` (on the repository, or on the `ios-release` and `android-release` environments) and write it
into the build's `.env`. Unset, every cut feature stays hidden; a key the app doesn't know fails the build, and each
build's log lists the keys it carries. Every store build cut while the variable is set carries those keys. Staging
builds take the value from the `.env.staging` they are built from.

Example: `LAUNCH_FEATURES=marketplace` on the backend plus the same key in the web, iOS and Android builds brings the
Marketplace back everywhere. Switch the backend first so notifications and feeds return before the screens do. The
Mailbox is the exception: release its app builds first, because the backend switch also starts the morning mail notice,
which reaches people on older builds that have no Mail tab ([NEXT_STEPS](../NEXT_STEPS.md#mail-added-october-28) has the
order). Christmas cards come after the Mailbox and follow the same order: release app builds that carry `holiday_cards`,
then switch the backend and the web ([NEXT_STEPS](../NEXT_STEPS.md#christmas-cards-added-october-30)). The card on the
table goes the other way round: switch `card_table` on the backend, the worker and the web together, then release app
builds that carry it, because the phones' share links open the web's card pages and sending by link needs the backend.

Search is part of switching a feature on (the founder, November 23, 2026). Before its key goes on in production, do
its search checklist in the [search guide](seo/README.md#when-a-feature-is-switched-on): its own public page, which
of its pages search engines may read, the sitemap, links from the homepage, and new store listing text.

Tests run with every feature on (`backend/jest.config.js`, `frontend/apps/web/tests/setup.ts`, and
`LaunchFeatures.overrideForTesting` in the native unit tests), so the kept code stays covered.

## How the hiding works

- **Entry points** (nav items, tabs, menus, tiles, buttons, FAB actions, cards, prompts) check the flag.
- **Direct entry** is turned away: web middleware sends hidden app pages to `/app/place` and hidden public pages to
  `/`; native deep links and pushes into a hidden screen are dropped or land on the existing "not in the app yet"
  placeholder; route guards catch any other stray link.
- **Server-composed content:** notification types only a cut feature produces are not created and are left out of
  lists and badge counts; Hub, Home dashboard, Today/briefing and Home activity feeds leave out cut items; senders that
  exist only for a cut feature (bill and calendar reminders, the no-bid nudge, the urgent-task push, booking reminders,
  Mail Day and the other mailbox jobs) are skipped; the AI assistant neither offers nor drafts listings or open tasks.
- **No API route returns 404 for a cut feature:** the clients hide the UI, and shared endpoints serve kept features. Where a cut feature's route can write to people outside the app, the server refuses it while the key is off (gift funds, the Pulse redesign, public scheduling).
  The Christmas card routes are the exception: they answer 404 while `holiday_cards` or `mailbox` is off, and the apps
  hide the card row on any error.

## Calls made while hiding (founder's standing instruction: take the recommended option and record it)

1. **Rebook rail hidden whole** while `open_gigs` is off: its only action, "Rebook", opens the open-task composer
   for the old task's category, and posting it opens the task to every bidder; it does not book the same helper.
   The "rebooking a known crew" that replaces Open Gigs is the repeat Crew Day of the street-organizer design
   (`docs/product/street-organizer-design-2026-09-27.md`), which is not built yet. Rejected: a rail of helpers with
   no action (dead UI under "Rebook a favorite helper"). The 2026-09-27 verification map kept the rail in scope;
   it comes back with `open_gigs`, or with a direct-rebook action once one exists.
2. **Mail of a cut kind reads as plain mail** (certified, ceremonial, community, party invitation): it is mail the user
   received, so only the cut controls (sign, RSVP, translate, Mail Party) are hidden; iOS no longer sends a ceremonial
   letter to its hidden reader. Package mail reads as plain mail too while `household_extras` is off (package
   tracking is cut #7), as the web already did.
3. **Discover hub** needs `business_directory`, `open_gigs` and `marketplace`: it is rails of businesses, open tasks
   and listings. People/profile search stays.
4. **Task stepper** reads "Open → Assigned" instead of "Bidding → Bid Selected" and drops "Compare Bids".
5. **Booking reminders** are skipped; the job's completion sweep (scheduling engine state) keeps running.
6. **Invoices, packages and payouts** are never gated, even where they sit under Scheduling routes.
7. **Home activity feeds** (dashboard recent activity, timeline) leave out bill, package, pet, poll and calendar
   records; the Members & Security audit log keeps every row.
8. **Marketing and legal pages** (landing, about, terms, privacy) are unchanged.
9. **The mailbox itself stays**, with My Mail Day, the vault and the Stamps gallery: they cover all received mail
   (stamps are earned from any mail, packages and the vault), not only letters. Only their letter controls go (Write
   a letter, the Stamps dock's "Send mail"), and so does the Stamps **postage wallet** with its header actions ("Gift
   a stamp", "More actions"): it was sample data with no backend and only served sending letters (#1374 and
   `claude/stream4-mail-flag-gaps`). Stream 4, the mail owner, confirmed on 2026-10-01 that Mail Day and the gallery
   stay; the 2026-09-27 verification map had counted them as letter-only.
10. **Bill trends on the Home dashboard stays** (read-only, with the neighborhood benchmark and its opt-in): bills
   stay as the input to bill explanation. Adding, editing and tracking bills is hidden.
11. **The Explore Map stays on every platform** with the layers in scope: Posts on the web (it now opens on Posts),
   posts and homes on iOS and Android. Its business and task layers, the web map's business filters (categories, Open
   Now, Trust lens) and a toggle with a single layer are hidden. Rejected: hiding the whole web map, which also took
   away the in-scope Posts map that the native apps keep.
12. **Earn is hidden with `mail_extras`** (the mailbox's Earn drawer, Earn Wallet, the vault's Earn group, the earn
   routes and links). This goes beyond the literal #8 list: Earn's offer and ad earnings never reach the withdrawable
   wallet, so people would "earn" money they cannot cash out, and its unaudited routes (the risk-review job, a repeated
   open counted twice) would be live at launch. Stream 4 decided it on 2026-10-01 (01:09:54Z) and Stream 1 approved
   it; it comes back with `mail_extras` and needs a cash-out path before then.
13. **Mailbox jobs (2026-10-09, IS-Server):** while `mailbox` is off, the jobs that send something or make something a
   person would see are skipped: Mail Day, the mail interrupt events, the vault digest, Stamps awards, community-mail
   moderation, mail-party expiry and the Earn risk review (Stamps and Earn catch up from counts when the mailbox
   returns). Three keep running because they keep stored data correct: the purge of letters deleted more than 30 days
   ago (a deletion people were promised), vacation-hold dates, and letter escrow expiry (its notice to the sender is
   already dropped). The mail notification Lambda's pushes (`mail_summary`, `mail_urgent`) are refused at
   `/api/internal/briefing/reminder-push`, and its morning notice at `/api/internal/briefing/mail-morning`. Since
   2026-10-27 (Mail tab, SRV-1) the Mail Day reminder doesn't run at all: the Mail tab has one morning notice. Since 2026-10-27 community-mail moderation, mail-party expiry and the Earn
   risk review need `mail_extras` as well (they serve only mail extras), and the Lambda's schedule has its own switch
   in the seeder stack, `MailEnabled` (off by default; turn it on with the Mailbox, see
   `docs/release/prod-config-checklist.md`).
14. **Letters to a contact need both mail keys:** the email or text that tells a non-member about a letter, and the
   `mail_claimed` / `mail_escrow_*` notices, go out only with `mailbox` and `mail_extras` both on (a surface of two cut
   features). With either key off, `POST /api/mailbox/send` refuses a letter to an email address or phone number
   (403 `MAIL_EXTRAS_UNAVAILABLE`), and the web page the email's link opens (`/open/<mail id>`, where the person
   previews the letter and opens it with a code emailed to its address, or signs in or signs up, to claim it; the
   code routes, `POST /api/mailbox/claim/:mailId/code` and `POST /api/users/mail-code`, answer only for a letter whose
   link still works) is hidden. A Christmas card to an email address needs
   `mailbox` and `holiday_cards` instead, so that page opens with `mailbox` and either `mail_extras` or
   `holiday_cards`.
15. **What stays while `pulse_redesign` is off (2026-10-15, founder decision):**
   - **Two rules from the Pulse build stay in force:**
     - Heads-ups about crime or suspicious people stay refused (`ALERT_KIND_NOT_ALLOWED`). Old posts of those kinds
       stay readable.
     - Businesses still can't start posts in the neighborhood feed (`BUSINESS_CANNOT_POST`). Their feed compose
       button stays gone.
   - **The privacy fixes made during the Pulse build stay on:**
     - the Share link check
     - replies and notifications across blocks
     - the profile and local-activity post walls
     - the pinned-post read check
     - audience read checks
   - **Some changes stay without the October 13 apps showing them:** posts end hourly, the feed radius is capped at
     100 miles, and posts keep a topic.
   - **Each lane gates its own code:** iOS and Android restore their October 13 Pulse screens behind the key. The
     server gate merges after them, so no app shows the redesign to a server that refuses it.

## Known limits

- Data created before the cut (an old listing, bid or bill) stays in the database; it is not shown, but it is not
  deleted either.
- Native apps read the switches at build time, so bringing a feature back to phones needs a new app build.
- Mail that arrives while `mailbox` is off is stored as before; nobody is told about it until the mailbox returns.
- The Pulse redesign's tables and columns stay in the database (its migrations are additive). Resuming the build
  and switching it back on is in `docs/product/pulse-build/README.md`.

## Database switches for new rules (not launch cuts)

Some newer rules are switched in the database instead, so they can be turned off in about a minute without a
deploy or an app build. Each is a `FeatureFlag` row; an admin flips it with
`POST /api/admin/feature-flags/<name>` and a body such as `{"enabled_globally": true}`.

| Flag | Default | What it turns on |
|---|---|---|
| `home_instant_claim` | off | Instant Claimed status (home claims plan, PR 3; founder decision 2026-10-25). Someone who adds a home where nobody else is on Pantopus, saying "I live here" or "I own it", gets it as a claimed home at once: household tools, the Home's own sections and invitations. Verifying the address is still what opens letters, neighbors' real rent, neighbor messages, mail and owner powers. The address watch holds high-risk claims for review (they stay a private setup), and a claim counts on the Neighborhood meter after 14 days. Turning it off stops new claims at once; homes already claimed keep their access. |
| `home_verify_v2` | off | Confirm a home without documents (founder decision 2026-12-24). **Only the founder turns it on, on staging too.** It adds the new verify sheet, the ID check, owners confirmed by ID and the county's owner of record after 7 days without an objection, the night reading, and the question after a recorded sale. It needs `home_instant_claim` and `home_fast_verify`. Off, every answer and screen is what it was; an owner's 7 days that are running stop where they are and nothing opens. Turn it on after the store apps that have its notice page are out ([the contract](product/home-verify-v2/README.md)). |
| `home_residency_probation` | off | Probation join (home claims plan, PR 4; founder decision 2026-10-25, residents only, never ownership). It ships off; the founder turns it on after testing with `POST /api/admin/feature-flags/home_residency_probation`. A request to join a household that nobody has answered for 7 days becomes probation (only requests saved in the last 30 days: when it's turned on, older unanswered requests stay pending, and the household can still answer them): the person stays provisional with no household records, mail or Plans trust, and the household is told. A reviewer's yes makes them a member, a no (or a challenge in the 7-day window, 14 days for a medium address watch) suspends them, and proving the address by postcard starts the usual postcard review. After a no they can't ask again; proving the address by postcard then opens a dispute in the Pantopus address review queue (`probation_dispute`) instead of restoring access: approving it restores their membership; after a rejection (the household's no stands) or a dismissal they can send proof again, which opens a new review. A high address watch holds the request. Turning it off again stops new probation at once; people already on probation stay until someone decides. |
| `home_removal_vote` | off | Resident removal vote (home claims plan, PR 5; founder decision 2026-10-25). It ships off; the founder turns it on only after testing and after the iOS and Android apps have voting screens (today only the web Members page has one), with `POST /api/admin/feature-flags/home_removal_vote` and `{"enabled_globally": true}`. Settled residents (verified adult members for at least 7 days since they were admitted) can vote to remove a current verified member below a manager who isn't an owner: a majority of the other settled residents, and at least 2 of them, within 7 days, one vote per Home at a time. The person keeps access while the vote is open and is told it's open and the result, never who voted. A vote to remove takes effect only when it closes after the full 7 days (founder, 2026-10-26; the hourly job applies it), so the person has time to prove the address by mail and contest first; a vote that can no longer reach a majority ends at once. Someone with proof of the address can contest, and a vote that passes then goes to Pantopus review: an admin is emailed (`ADMIN_ALERT_EMAIL`), and deciding the case on the web at `/app/admin/address-review` decides the vote. Turning it off again stops new votes at once; votes already open run to their end. |
| `business_mail_campaigns` | off | Mail campaigns for businesses (Wave E; founder decision 2026-12-02). A verified business sends a coupon or postcard to verified homes near it with the 7:00 a.m. mail, pays $0.20 only for a home that reads it for 8 seconds, and gets the rest of its prepaid budget back on its card 48 hours after the end; free notes to its own customers, two a month. Residents see a **Local Offers** shelf under the Home drawer's mail (never in the Mail badge), with household settings and "Stop offers from"; staff redeem with **Scan coupon**. Off, every route answers 404 and the apps look as before. Turning it off stops new reads and redemptions at once; the settlement and refund jobs keep running, so money already taken is still settled. Saved coupons stay in the Vault. |
| `mailbox_earn_rewards` | off | Paying residents to read that mail (Wave E, tier E3): $0.10 of each $0.20 read to the Home's first reader, once per Home per campaign, into the Wallet after 48 hours. It needs `business_mail_campaigns`. Open it place by place: add a city or ZIP code to the row's `config` (`allowed_cities`, `allowed_zipcodes`) and leave the row itself off. A listed place opens only once it has 500 verified homes and 10 funded campaigns. Nothing in the apps mentions earning until then. Don't turn it on before gate EG2 (your CPA) in `NEXT_STEPS.md`. |
