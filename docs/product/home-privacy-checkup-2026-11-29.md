# Home Privacy Checkup: Phase 1 build brief

November 29, 2026. Not started: the founder asked for this brief on November 29 and said "not yet" to building it.

## What this builds

Phase 1 adds a free "On the rest of the internet" section to the privacy page every verified home already has, so people can remove their address from Google results and the main people-search sites in about 20 minutes. It also measures, with a price shown, how many would pay Pantopus to do it for them.

**In Phase 1:**

- A second section on the existing privacy page, on web, iPhone and Android.
- A guided list of the main people-search sites, with each person's progress kept.
- A "Join the waitlist" button for a paid version, with the price shown.
- A reminder three months after someone finishes, to check again.
- A public guide page for search.

**Not in Phase 1:** any partner company, any removal Pantopus does for people, any payment, and any new tab, side-menu item or Today card.

Phase 2's design is in "Phase 2: the paid plan" near the end, so nothing in Phase 1 blocks it.

## Where it goes

The checkup lives on the privacy page, "What others see," which Place already opens from its "Private by default. See what others see of this address." row. Nothing new is added to Place, Today, the tab bar or the side menu. Checked on `origin/dev` at 9e03df8471, November 29.

| Piece | Web | iPhone | Android |
| --- | --- | --- | --- |
| Row on Place (unchanged) | `frontend/apps/web/src/components/place/PlaceDashboardView.tsx` (line 176) | `frontend/apps/ios/Pantopus/Features/Place/PlaceDashboardView.swift` (line 951) | Place screen; opens via `RootTabScreen.kt` (line 4053) |
| Privacy page (gets the new section) | `frontend/apps/web/src/app/(site)/(app)/app/homes/[id]/privacy/page.tsx` | `frontend/apps/ios/Pantopus/Features/Place/PlacePrivacyMirrorView.swift` | `frontend/apps/android/.../ui/screens/place/privacy/PlacePrivacyMirrorScreen.kt` |
| Today's page data | `GET` home mirror in `backend/routes/identityCenter.js` (line 513) | same | same |

- The page today shows the home "as someone outside your household sees it" and the four-line privacy promise. That part stays exactly as it is.
- The new section goes under it, titled **On the rest of the internet**.
- The row's wording can change for 30 days after someone verifies (see The screens). After that it goes back to today's wording.

### Per person, not per home

The privacy page belongs to a home, but the checkup belongs to each person. Each adult in a home has their own name, past addresses and listings, and gives their own consent.

- **Each person sees only their own statuses.** One member marking a site doesn't mark it for the rest of the home.
- **Who can use it:** a verified resident of the home, checked with `isVerifiedResident(access)` from `backend/utils/homePermissions.js`. This follows `backend/routes/homeRecordWatch.js` (line 35), which also keeps its settings per person.
- **The routes live with personal privacy,** in `backend/routes/privacy.js` under `/api/privacy/…`, not in the home's `homePrivacy.js`.

### A second way in, from personal settings

The person's own privacy settings get one row, **Public internet privacy**, which opens the same checkup for their verified home.

| Web | iPhone | Android |
| --- | --- | --- |
| `frontend/apps/web/src/app/(site)/(app)/app/profile/settings/privacy/page.tsx` ("Privacy & Blocks") | `frontend/apps/ios/Pantopus/Features/Settings/Privacy/PrivacyView.swift` | The privacy settings screen in `frontend/apps/android/.../ui/screens/settings/` |

Someone with more than one verified home picks which one. No row is added to the home's Security screen, so the checkup has two ways in, not three.

## The screens

The privacy page gains one section of four rows and one footnote, and a tap opens a single new screen listing the sites. Both use the page's existing card and row styles. The words below are the proposed wording for the founder to edit.

### New section on the privacy page

**On the rest of the internet**

*Sites like Whitepages and Spokeo show many people's addresses. You can take yours down. It takes about 20 minutes.*

| Row | What it says | What a tap does | Who sees it |
| --- | --- | --- | --- |
| Google | Ask Google to stop showing your address | Opens Google's "Results about you" in the browser | Everyone |
| People-search sites | Remove yourself from people-search sites · *4 of 11 removed, 3 requested* | Opens the site list screen | Everyone |
| California | California's one-step removal (DROP) | Opens privacy.ca.gov/drop in the browser | Only homes whose `state` is CA |
| Waitlist | *Coming soon:* Pantopus does this for you and checks every month. About $X a month. **Join the waitlist** | Joins the waitlist. The row then reads "You're on the list. We'll tell you when it's ready." No payment and no date. | Everyone |

The footnote under the rows reads: *Your county's property records stay public by law, and nothing here changes them.* It has a **Why?** link that opens two short lines:

- Holding a home in a trust is the usual way to keep the owner's name off county records. A lawyer sets it up.
- If you're in danger, Washington's Address Confidentiality Program can keep your address out of public records. This line links to the Secretary of State's page.

### Site list screen

The title is **People-search sites** and the lead reads: *Open each site, find your listing and ask them to remove it. Mark it Requested when you've asked, and Removed once it's gone.*

- **Each row:** the site's name, what it asks for (an email, a phone call, an account or your listing's link), that site's own time estimate, an **Open** button, and a status: **Not started**, **Requested** or **Removed**. Estimates vary by site: Whitepages needs a phone call, and Radaris often needs an account.
- **A tap on the row** shows two or three lines of steps, including what happens after asking. For example: "Removal usually takes a few days. Search again, then mark it Removed."
- **When every site is Requested or Removed:** *That's all of them. Listings often come back, so we'll remind you in 3 months.*
- **Sites that share an owner** sit in one row, for example "Intelius, TruthFinder, Instant Checkmate, US Search."

### The row on Place

For 30 days after a home is verified, the row reads *"Private by default. Check where your address shows up online."* After that it goes back to *"Private by default. See what others see of this address."* Both open the same page.

### Rules for the wording

- **Never promise removal.** Never say "erase," "guaranteed" or "won't appear online."
- **No "neighbor" words.**
- **Outside links open in the browser,** the same way the app's other outside links do.

## The site list

The list has eleven rows covering fourteen sites: the eight the founder named, PeopleFinders and MyLife, and PeopleConnect, whose one removal page covers four sites. Every link and step below came from removal guides, not the sites themselves, so someone checks each one by hand before launch and again every month. Each site gets its own time estimate, set during that check, not a flat "1–2 minutes."

| Site | What one request covers | What it asks for | Removal page (check before launch) |
| --- | --- | --- | --- |
| Whitepages | Whitepages | Your listing's link and a phone call to confirm | whitepages.com/suppression-requests |
| TruePeopleSearch | TruePeopleSearch | An email link, once per listing | truepeoplesearch.com/removal |
| FastPeopleSearch | FastPeopleSearch | An email link, which expires | fastpeoplesearch.com/removal |
| Spokeo | Spokeo | Your listing's link and an email | spokeo.com/optout |
| BeenVerified | BeenVerified (sister sites unconfirmed) | An email | beenverified.com/app/optout/search |
| Radaris | Radaris | Often an account; known to be hard | radaris.com/control/privacy |
| Nuwber | Nuwber | Your listing's link and an email | nuwber.com/removal/link |
| USPhonebook | USPhonebook | Your listing's link | usphonebook.com/opt-out |
| PeopleFinders | PeopleFinders | Unconfirmed; check before launch | peoplefinders.com/opt-out |
| MyLife | MyLife | Unconfirmed; reported to need an email or call | Found during the launch check |
| PeopleConnect | Intelius, TruthFinder, Instant Checkmate, US Search | An email, then a confirmation email | suppression.peopleconnect.us |

- **The server sends the list.** Links and steps are a list the backend serves to all three apps, so a moved link is fixed with a backend release, not new app versions.
- **PeopleConnect covers name searches only,** according to [Redact](https://redact.dev/data-brokers/peopleconnect-us/remove). Phone and address lookups may need an email to privacy@peopleconnect.us, so its steps say so.
- **Some sites refuse removal services.** [DeleteMe reports](https://help.joindeleteme.com/hc/en-us/articles/25526064464019) that PeopleConnect won't accept requests sent on a person's behalf, even with signed permission. Phase 2's partner will hit the same limit, and a self-service row stays for sites like this.
- **Listings come back.** TruePeopleSearch and FastPeopleSearch rebuild from public records ([Incogni](https://blog.incogni.com/true-people-search-removal/), [DuckDuckGo](https://duckduckgo.com/duckduckgo-help-pages/fastpeoplesearch-removal)), which is why the three-month reminder exists.

## Statuses, waitlist, reminder and counts

Everything Phase 1 stores goes in the existing `FunnelEvent` table, so no new table is needed. A dedicated table would be tidier, but new tables need the founder's approval (see Founder decisions). The only migration widens that table's allowed event names, the same additive change as `supabase/migrations/20261124161000_around_you_funnel_event.sql`.

### New event names

| Event | When | Meta (existing allowed keys) |
| --- | --- | --- |
| `privacy_checkup_opened` | The site list screen opens | `platform` |
| `privacy_site_marked` | A site's status changes | `kind` = site key, `action` = `not_started`, `requested` or `removed` |
| `privacy_checkup_finished` | Every site is first Requested or Removed | `platform` |
| `privacy_waitlist_joined` | **Join the waitlist** is tapped | `kind` = the price shown, such as `usd9` |
| `reminder_sent` (exists) | The three-month reminder goes out | `kind` = `privacy` |

The four new names go in `FUNNEL_EVENT_TYPES` and `APP_POSTABLE_EVENT_TYPES` in `backend/services/funnelEvents.js`. The apps post them through the existing `POST /api/hub/funnel-events` (`backend/routes/hub.js`, line 39), which already keeps only the allowed meta keys. No address, name or site page is recorded, only the site's short key.

### One read for the screens

Add `GET /api/privacy/checkup` to `backend/routes/privacy.js`, for verified residents only. It returns the following for the person asking:

- **the site list** (links, steps, time per site), so the server sends the list as "The site list" says,
- **each site's status,** from the person's latest `privacy_site_marked` for that site,
- **whether they've joined the waitlist,**
- **when they finished,** if they have,
- **whether to show the California row,** from the verified home's `state`.

Reading `FunnelEvent` back by person already happens in `backend/services/plans/planDeals.js` (line 508). Because statuses are stored on the server per person, a site marked on the phone shows the same on the web. Another member of the same home still sees their own statuses.

### The three-month reminder

A daily job in `backend/jobs/` finds people whose `privacy_checkup_finished` was 90 days ago and who haven't had a `privacy` reminder since. It sends one push: *"Time to check again. Listings often come back, and it takes about 2 minutes."* The push opens the person's privacy page and is recorded as `reminder_sent` with kind `privacy`. Model it on `backend/jobs/askStillOpenReminders.js` and the job lock in `jobLock.js`, and respect the person's existing notification settings.

### The counts

Add a Home Privacy block to the pilot report in `backend/services/funnelReport.js`. It shows four numbers for verified people: opened the list, marked at least one site, finished, and joined the waitlist. That last number divided by those who opened the list is the measure that decides Phase 2.

## Public guide page

Add a thirteenth guide, *How to remove your address from people-search sites*, as an entry in `frontend/apps/web/src/lib/site/guidePages.ts`. The existing guide setup gives it the sitemap entry, the Article and questions data, the share picture, the RSS feed and `/llms.txt` automatically.

- **Where it lives:** `/guides/remove-your-address-from-people-search-sites`.
- **What it says:** the same steps as the app: Google's tool, the eleven rows, California's DROP, and what stays public. Its `checked` date moves with each monthly link check.
- **How it ends:** *"Verify your home on Pantopus to keep a checklist and get a reminder when listings come back."* It links to `/register`.
- **Search work:** follow the checklist in `docs/seo/README.md`, and add the page to that file's "What each part of the app has" table in the same PR.

## Before it ships

Phase 1 collects no new personal data, so it can ship before the founder's open security items are closed, but Phase 2 can't. It goes to `dev` and staging first, from a branch off `origin/dev`, with `--base dev`.

### Check Pantopus itself first

The page asks people to trust Pantopus with their address, so check that Pantopus doesn't give it away:

- **People search** (`PersonSearch`, added November 28) matches a real name only when the person turned on "findable by name." Confirm that a real-name search never returns a house number or unit, only "the place they show."
- **Public profiles** (`/u/<username>`, `/<username>`) and **shared posts** (`/posts/<id>`) show no house number. They're readable by search engines when linked.
- **The privacy promise** says "Others see a first name and a street at most." If any check above finds otherwise, fix that first, in its own PR.

### Check it in the real apps

Check against a local backend and database, on web (at 1920 px wide and at phone width), an iPhone simulator and an Android emulator:

- [ ] The privacy page shows the new section under the existing one, and the existing part is unchanged.
- [ ] The Public internet privacy row in personal settings opens the same checkup.
- [ ] Mark a site Requested on the iPhone, then reload the web page: it shows Requested there too, and still does after relaunching the app.
- [ ] Sign in as a second member of the same home: none of the first person's statuses show.
- [ ] The California row shows for a test home in CA and not for one in WA.
- [ ] Join the waitlist. The row changes, and it stays changed after a relaunch and on the other platforms.
- [ ] Mark every site Requested or Removed, and the closing line appears. Move the test account's finish date back 90 days in the local database, run the reminder job by hand, and one push arrives that opens the privacy page. A second run sends nothing.
- [ ] The pilot report shows the four counts.
- [ ] For 30 days after verifying, the Place row shows the new wording, then the old wording.
- [ ] The guide page loads and is listed in the sitemap and `/llms.txt`.
- [ ] Every outside link opens the right page.

### What can't be verified here

- **Whether each site actually removes a listing.** That needs a real person's listing.
- **What Google decides** on a request.
- **Pushes on physical phones.**

### Existing checks

Run the backend, web and app checks before pushing. `backend/tests/funnelEvents.test.js` lists the allowed app events, so update it in the same PR if it breaks. Don't write new tests.

## Phase 2: the paid plan (design only)

Phase 2 starts only once two things are true: the Phase 1 waitlist reaches the result the founder set, and the founder's open security items are closed. Nothing in this section is built in Phase 1. It's about 6,000–9,000 lines across 10–15 PRs.

### Name

Don't call it "Privacy Shield." That was the EU–US data-transfer agreement the EU's top court struck down in 2020, and privacy lawyers will think of it first. The founder picks the name.

### What Pantopus sends the partner

- **Already verified:** legal first and last name, the verified home address, and the account email.
- **Optional, typed by the person:** middle or maiden name, past addresses, birth year and phone number. These help tell people with the same name apart. A full date of birth is sent only if the partner requires it, and it's passed through once without Pantopus storing it.
- **Nothing is sent until the person signs up,** and no one is signed up automatically.

### Consent, before any call to the partner

1. **A plain notice** naming the partner and the exact fields shared.
2. **Permission to act for them.** The person types their legal name and ticks a box. Pantopus records the time, the agreement's version and text hash, the IP address and the device. California's law requires an agent to have the person's signed permission. A power of attorney is one way to give it but isn't required, and brokers may still ask the person to confirm directly. A lawyer writes the agreement. The IP address and device details are personal data too, kept only as long as the lawyer advises.
3. **What's covered:** commercial data brokers and people-search sites only. County deeds and tax rolls, voter rolls, court records, news articles and social media are not covered.
4. **One-tap cancel.** Monitoring stops, the partner's delete call runs, and Pantopus deletes its copy of the optional fields.

### Statuses per site

Found, Requested, Needs you, Removed, Came back. **Needs you** covers sites that refuse removal services, such as PeopleConnect, and sites waiting on the person's email confirmation. Those rows keep Phase 1's self-service steps.

### Backend

- **Routes** live beside `backend/routes/privacy.js`, under `/api/privacy/removal` (the name follows the plan's):
  - `GET` returns the Phase 1 statuses plus sign-up state and the partner's site summary. It replaces `GET /api/privacy/checkup`.
  - `POST …/scan` runs one free scan, once per person, only after consent. Each scan costs money at the partner.
  - `POST …/enroll` records consent, creates the person at the partner and starts removals.
  - `DELETE …/enroll` cancels and deletes the person at the partner.
  - `POST /api/webhooks/privacy-removal` receives the partner's status updates, with the signature checked.
- **A thin partner layer** in `backend/services/privacyRemoval/`: create, scan, start removal, get report, delete. Pantopus can switch partners without touching screens or routes.
- **New tables, which need the founder's approval:**
  - a sign-up table: user, status, partner, partner's id, consent version, signed time, IP address, text hash, last scan, counts;
  - a per-site status table: sign-up, site key, status, note, last checked, removed time;
  - a log of received partner updates, like `LobWebhookEvent`.
- **Who can use it:** verified residents. Testing with chosen accounts first needs a `FeatureFlag` row (see Founder decisions).

### Billing

The apps sell one-time stamp books today (`MailStampBooksView.swift`, `MailStampBooks.kt`). Monthly subscriptions are new work: renewals, expiry, refunds, and Apple's and Google's server notices. The web uses Stripe. The price has to cover the partner's fee plus Apple's and Google's 15–30%.

### The flow

1. Verified home leads to the free checkup (Phase 1).
2. **Have Pantopus do it:** confirm name and address, and add optional details.
3. Read the notice and sign the permission.
4. Free scan: *"Found on 23 sites."*
5. Start the paid plan, and removals begin.
6. A results screen, with quiet alerts when a removal finishes, a listing comes back, or a site needs the person.

## Founder decisions

Eight choices are the founder's. Phase 1 can start on the suggested answers to the first five, and the last three wait for Phase 2. Phase 1 spends no money.

| Decision | Options | Suggested |
| --- | --- | --- |
| Price shown on the waitlist row | One monthly price, or a yearly price too. Consumer services charge about $100–250 a year. | $9 a month. Shows clearly whether people will pay, and leaves room for Apple's and Google's cut. |
| What starts Phase 2 | Share of people who opened the site list and then joined the waitlist, over a set period | 5% within 60 days of launch, and at least 50 people opening the list so the share isn't noise; set before launch |
| Who checks the links each month | A scheduled session that opens each removal page and reports changes, or the founder | A scheduled session; a broken link becomes a backend fix |
| Prompt after verification | A one-time card on the verification success screen, or the Place row's wording for 30 days | The row wording: no new surface at the moment sign-up should stay simple |
| Phase 1 storage | The existing `FunnelEvent` log, or a small new table | The existing log, which needs no approval |
| Name of the paid plan | The founder's choice | Anything but "Privacy Shield" |
| Phase 2 testing with chosen accounts | A `FeatureFlag` row (an exception to the November 24 no-switch rule, like `pulse_reinvented`), or open to everyone at once | A `FeatureFlag` row, since a partner contract and billing are involved |
| Phase 2's three new tables | Approve or change them when Phase 2 starts | Approve them then, not now |

Per the founder's November 24 rule (built and merged means available), Phase 1 ships switched on, with no switch.

## Sources

Checked November 29, 2026. These are removal guides, not the sites' own pages, which is why every link is checked by hand before launch.

- [Redact: PeopleConnect removal](https://redact.dev/data-brokers/peopleconnect-us/remove)
- [DeleteMe help: PeopleConnect and requests sent on someone's behalf](https://help.joindeleteme.com/hc/en-us/articles/25526064464019)
- [Mozilla Monitor: TruthFinder removal guide](https://www.mozilla.org/en-US/products/monitor/truthfinder-removal-guide)
- [Incogni: TruePeopleSearch removal](https://blog.incogni.com/true-people-search-removal/)
- [DuckDuckGo: FastPeopleSearch removal](https://duckduckgo.com/duckduckgo-help-pages/fastpeoplesearch-removal)
- [California DROP](https://privacy.ca.gov/drop/) and [its rules](https://cppa.ca.gov/regulations/drop.html)
