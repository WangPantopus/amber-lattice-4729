# Pantopus next steps

The founder's single checklist. Check items off as they ship. Started September 16, 2026; rewritten October 3, 2026 for the mobile pilot. The street and social designs and PR 625 were folded in the same day.

**Agents: build from the [mobile pilot build brief](docs/mobile-pilot-build-brief-2026-10-03.md).** It says exactly what to build, on which platforms, against which code, in what order, and what not to build. This file tracks status and decisions; the brief holds the instructions.

Sources, in order of authority for this work:

1. [Mobile pilot build brief](docs/mobile-pilot-build-brief-2026-10-03.md): what to build now, on iOS and Android, plus the backend they need.
2. The September 26 launch direction and its amendments, in `docs/launch-boundary-2026-09-26/` (merged from [PR 1499](https://github.com/WangPantopus/skinny-pantopus/pull/1499) on October 5). The brief carries every part this build needs.
3. [First-person loop design](docs/first-person-loop-design-2026-09-16.md): the full F1 to F12 designs. The brief says which parts are in.
4. Claude Design exports in `docs/design/exports/`, checked in `docs/design/exports/VERIFICATION.md`: the look of the screens that have one.
5. Background: the [design docs review](https://claude.ai/code/artifact/09276a14-1587-41be-86ef-54e95505d2d8), the [idea ledger](https://claude.ai/code/artifact/51f601e7-1e56-416e-b549-fbd036e421ba) and the [Wedge v2 strategy](https://claude.ai/artifact/GLUkeCRhnFZnsj7tRr1L4D).

**Designed, outside the mobile build.** The [Street Organizer](docs/product/street-organizer-design-2026-09-27.md) (Crew Day first), [Pulse](https://github.com/WangPantopus/skinny-pantopus/pull/625) (local conversation; see its [review comment](https://github.com/WangPantopus/skinny-pantopus/pull/625#issuecomment-5974324844)) and [Porchlight](docs/product/porchlight-product-design-2026-09-26.md) (check-ins for someone living alone). The [Pantopus Agent](docs/product/pantopus-agent-product-design-2026-10-04.md) ([system design](docs/product/pantopus-agent-system-design-2026-10-04.md)) is the one box that ties them together. Crew Day's first two phases run by hand beside the pilot (section 4A). The rest waits for evidence (sections 5 and 7).

**Who works on what (from October 6).** Four launch streams work in parallel. Each merges its own PRs after green CI and a check in the real apps; ground rules are in [AGENTS.md](AGENTS.md).

- **L1 Place, Today and reminders:** WP1 to WP5 and WP7 in section 3, the seeder, provider data and every reminder push.
- **L2 Home and household:** WP6, Add Home and verification, members, tasks, documents, guests and home privacy.
- **L3 Accounts, community, Mail, Support Trains and money:** WP8, sign-in, Nearby, chat, Mail, payments and the AI assistant.
- **L4 Release, production and quality:** hosted staging and production, store builds and listings, CI, security, performance and the final release-candidate sweep. L4 keeps this checklist current from the streams' PRs and prepares every founder step in section 2.

Sessions you start for one job (Instant Screens, Nearby Plans, single fixes) work beside them under the same merge rules.

## Where things stand (December 21)

Checked on December 21 against GitHub, the code and the live servers. The sections below keep what is open; what is already built or released is in [decisions and finished work](docs/next-steps/done.md), ticked with its date.

- **Production** runs the December 17 promotion ([#6111](https://github.com/WangPantopus/amber-lattice-4729/pull/6111)). Nothing has been promoted since. The next one is open as [#6886](https://github.com/WangPantopus/amber-lattice-4729/pull/6886), and on December 22 you said not to promote yet.
- **Store builds 2.3.0** were cut from that promotion and uploaded the same night, to TestFlight and Play's internal track. The last public versions written down here are iPhone 2.2.0 and Android 2.2.1, on December 3.
- **Waiting on `dev` for your next promotion**, with 39 database migrations (counted December 22): Wave D, Wave 1, the easier navigation with Business Mode, the business catalog's second version, and three pieces with no section of their own: the new homepage ([#6112](https://github.com/WangPantopus/amber-lattice-4729/pull/6112) to [#6115](https://github.com/WangPantopus/amber-lattice-4729/pull/6115), [#6128](https://github.com/WangPantopus/amber-lattice-4729/pull/6128)), search suggestions with Ask the Map ([#6437](https://github.com/WangPantopus/amber-lattice-4729/pull/6437), [#6439](https://github.com/WangPantopus/amber-lattice-4729/pull/6439)) and profile links that open the app ([#6127](https://github.com/WangPantopus/amber-lattice-4729/pull/6127)). Added late on December 21: step 1 of Pulse, made simple (its own section). Added December 22: every business in every search (its own section). Real-World Dispatch and gift cards come along switched off.
- **On for everyone in production**, from the migrations, the release checklist and the live site: Pulse, reinvented; business claim and the business file; payment links, tips, refunds and the business statement; Moments with elevation; Around you; card shelves, travelling cards and thank-you cards; the public business directory. Also live, with no section of their own: Today's long brief, businesses answering people in Pulse, quotes and bookings, and the business insights.
- **Switches, corrected December 25.** This line used to list faster home verification, guests answering a plan in a browser, the bring list, occasions, the plans' paid steps and extras, and sports as off in production. The notes of the November 18 release (2.1.4) say they were switched on there that day, with mail campaigns, Earn and the business map. Nobody has read the live switches since, so check them in the production database before relying on either.

**Dates to keep:**

- December 23, if you can: promote `dev` to `master` so cards without an account are live for December 24 and 25, when searches for online Christmas cards peak ("Cards without an account").
- The address registry's monthly run of December 24 failed, on `master` and for a reason `dev` had too; the repair is [#7081](https://github.com/WangPantopus/amber-lattice-4729/pull/7081). Once you have promoted it, run the registry by hand ("Business catalog, second version"). Its next run by itself is January 24, 7:17 AM Pacific.
- December 26, 1:17 AM Pacific: the monthly business catalog build runs from `master` (same section).
- December 26: thank-you cards open by themselves. Christmas cards stop sending when December 31 ends, and the year-round photo card opens January 1.
- December 30: the last useful day to promote for New Year cards ("Cards for every occasion").
- December 31, before the evening: promote `dev` to `master`. Until then production tells Camas homes with Friday garbage to put their bins out that night, and the city doesn't collect on January 1 (section 2). The same promotion keeps homes' winter checklists: without it, what a household ticked off in December comes back undone on January 1.
- January 9: the month's county record builds start again from `master`, so repaired sources need promoting first ("County home records").
- January 28: Google Play's Location permissions declaration ("Google Play: Child Safety Standards notice").
- January 31: security fixes end for Next.js 15, which the website runs on ("Upgrades due").
- February 14: the watch-party game list needs checking again ("Nearby Plans").
- April 30: support ends for Node 22, which the server runs on ("Upgrades due").

## 0. Decisions

*233 settled decisions, some replaced by later ones: [decisions and finished work](docs/next-steps/done.md#0-decisions).*

**Made by the founder on October 21 (production scheduled services).**

- [ ] Confirm a useful scheduled briefing and a real Home reminder on physical iPhone and Android. The generic push test proves transport only; the registered iPhone account currently has no Home, and production has no Android push registration. Do not manufacture content or change useful-update-only delivery to make the check pass.

**Made by the founder on October 20 (Nearby and the side menu).**

- Why: the density map had looked "gone" because it only draws once your account has a home, below the door's cards; one tap less to Pulse; Connections was a duplicate of the side menu. Rejected: renaming the tab "Pulse" with Pulse full screen (it would leave the density map without a natural home, and it is what the paused `pulse_redesign` five-tab bar does); moving the map to Place (Place is about one address, and its layout stays as it is).
- Integration rule: every session rebases onto master before touching the tab bar, Nearby, the feed headers or the drawer, and new tab screens keep the menu button. When the Pulse redesign resumes, its Pulse tab needs the menu button too. This is a requirement for each session, not a record that all branches have already rebased.
- During the October 20 review, the founder confirmed that tab roots are enough: pushed screens and full-screen flows keep their existing Back/Close controls. Neighborhood's "Set up a home" opens the existing home-setup flow directly on all three platforms.
- (Changed November 7: the tab is named Pulse and Neighborhood moved to Place as "Verified homes nearby"; see below.)

**Made by the founder on November 7 (the Pulse tab).** You showed the iPhone Nearby tab and said you don't want Pantopus to read as another "Neighborhood" app, that its maps are part of what sets it apart, and that the tab should be named Pulse with List and Map as the two big tabs at its top. You approved the plan ("Yes, build it"). This reverses two choices rejected on October 20: naming the tab Pulse, and moving the density map to Place.

- Why: at launch the Neighborhood segment showed one small map and an invite (the meter and the Marketplace and Tasks rows wait on launch cuts), and its name read like a neighborhood app. Both rows are about your home; the tab's top row goes to the map; the first post moves up about two rows. Considered: the density map as a layer on the Pulse map (its cells exist only around your own home while the Pulse map pans anywhere, so it needs server and privacy work first).
- Not changed: the feed, posts, the composer, the map's pins, what the filters do, the side menu on every tab, and the header showing only at the top of the list.

**Made on October 20 (AI assistant), from the [AI expansion proposal](https://claude.ai/artifact/DkyRkpcQ1bLL4ETb3DjqQ5).** You said "start phase 1 as proposed, using your recommendations for the open decisions and recording them"; these are those recommendations, and they settle the October 4 agent design's open decisions. Progress is in the AI assistant section below; the build contract is [docs/product/ai-assistant-phase1-contract-2026-10-20.md](docs/product/ai-assistant-phase1-contract-2026-10-20.md).

- [ ] Yours before phase 1 ships: the privacy policy and the data inventory name AI processing and Anthropic as a processor, and you confirm the Anthropic account's data-retention setting. The draft wording is in [#2472](https://github.com/WangPantopus/skinny-pantopus/pull/2472): confirm the retention setting and Anthropic's terms there, then merge it. The backend half of phase 1 has been in production since October 20, so the policy is behind the code until #2472 merges. ([#2472](https://github.com/WangPantopus/amber-lattice-4729/pull/2472) merged on October 26, and the policy is live on pantopus.com/privacy. What is left is your confirmation of the retention setting and Anthropic's terms.)

**Made by the founder on October 21 (Lost pet alerts), from the [design page](https://claude.ai/artifact/Jcd3FHddeyXRKjE2sXPdZW).** You said "Use the recommended option for every decision and start the work in the order D13 recommends." Minutes later you paused it before any build: "we want to focus on making money feature first." Nothing is built; the Lost pet alerts section below says how to resume. The [proposal](docs/product/lost-pet-alerts-proposal-2026-10-21.md), the [design page's source](docs/product/lost-pet-alerts-design-2026-10-21.html) and the [build contract](docs/product/lost-pet-alerts-contract-2026-10-21.md) are in `docs/product/`.

**Made by the founder on October 22 (money first).** You asked for "the one feature that can make money soonest" and said yes to the pick. Progress is in section 4A.

- [ ] Yours: verify a real card payment, refund, delayed crew transfer and bank payout; then the first crew and street. No money moved during the October 26 configuration checks.

**Made by the founder on October 21–22 (the homepage), from the [proposal](https://claude.ai/artifact/RVJgjB7fPcgEnWpa3UgEut) and the [comps](https://claude.ai/artifact/Sxvphjgs9ETh1soqfMyhpb).** On October 21 you said "All recommended" for D1–D15; on October 22 you said "Comps approved. Start building the new homepage." Built in [PR 2573](https://github.com/WangPantopus/skinny-pantopus/pull/2573).

- [ ] Yours: the Lob keys in production (deferred since October 9); until then no postcard goes out. New addresses are checked there again since December 24: Smarty has no active subscription and refused every check, so production uses Google alone (`ADDRESS_POSTAL_PROVIDER=google`).
- D14 (the `/start` copy) was not changed after a closer look. The "Founding Neighbor slots" line only shows while a block's founding slots are really open. The privacy promise's "it works by mail" (web, iOS, Android) becomes true again with the same provider keys.

**Made by the founder on October 25 (Plans sports).**

- [ ] Founder: subscribe to TheSportsDB Small Business and obtain the CollegeFootballData free key; add both provider keys to hosted settings and deploy. Verify WNBA, NWSL and college coverage/times for Naperville, Honolulu, Anchorage, Boise and Camas; enable `plans_sports` for testers, check real phones, then decide on everyone.
- [ ] Ship updated iOS and Android builds containing the complete sports stack. After provider credentials are configured, verify real provider schedules and the mobile journey before enabling production; synthetic local replay does not prove paid-provider coverage or store delivery. (The builds are out: every version since 2.0.6 has the whole sports stack. The provider credentials and the real checks are what is left.)

**Made by the founder on October 31 (Plans invitations).** You said "Yes, build it" to the four recommendations, then "make sure it is easy to invite, everything is easy to do but meanwhile do not sacrifice any details". Progress is in the Nearby Plans section below.

**Made by the founder on November 1 (profiles).** You sent Codex's audit of the profile screens and asked for profiles better than TikTok's, LinkedIn's, Facebook's and Instagram's. You then approved the [drawings](https://claude.ai/artifact/ByuVNev7ZD83Qx45CvFqGs) ("Draw the sample", "Draw the rest") and the [build plan](https://claude.ai/artifact/QEj1mjiuiuVXhWywoWKjMC) ("Yes, start the build"); both pages are private. Progress is in the Profiles section below.

**Made by the founder on November 2 (links through an app install).** You asked whether an invite is lost when someone installs the app before opening it. It was: a link tapped before Pantopus is installed opens its web page, and the App Store or Google Play then opened the new app with nothing from it. You said "Yes, build it".

- [ ] Yours, with the next store builds: on a phone without Pantopus, open a friend's invite link, get the app from the page's button and open it. Android should open Create account with "<name> invited you". The iPhone should offer Paste, then do the same. Try a plan's "Text an invite" link the same way: the plan should open once you sign up or sign in. A store install can't be done on a simulator or an emulator, so this is the one step not checked yet.

**Made by the founder on November 5 (notification previews).** You sent two iOS banners reading "New message — Open Pantopus to read it." and asked that notifications show their content "as long as they unlocked the screen ... just like how they see everything from other apps".

- [ ] Yours, with TestFlight 2.0.12 (91): sign in on your iPhone, turn on airplane mode, have someone message you, sign out, then turn airplane mode off. The banner should read "New message". While you're signed in, messages should still show their real content.
- [ ] Optional, yours: hiding such a push altogether, rather than showing "New message", needs Apple to grant the notification filtering entitlement, by a request form on Apple's site. Without it an extension can only change a push's text.

**The notification sweep, November 5–6.** You asked that every notification the app sends works. Each type was traced in code, the most-used ones were run end to end on a local backend with their exact payloads captured, and Mail was re-run once you switched it on.

- [ ] Yours, on a physical iPhone with TestFlight 2.0.12 (91), the first build carrying [3561](https://github.com/WangPantopus/skinny-pantopus/pull/3561): sign out and back in, online and in airplane mode, then check pushes arrive, once each. A simulator can't show this. If Apple keeps accepting an old token, the same account could get duplicates, and another account's pushes could still arrive; their content is stripped and tapping one is refused.
- [ ] Yours to decide when you want it: an unread count on the iPhone app icon (none today; Android shows a dot), and notices read elsewhere clearing from the phone.
- [ ] Smaller problems found and not fixed, each a small change if you want it:
  - Wording: home invites always say "as a household member"; "A household member left." doesn't name the person though the other removal path does; the landlord notice says only "New tenant request"; the accepted-bid notice leaves out the pickup address (bids are off for launch); `gig_start_reminder` says the owner "is waiting" 30 minutes early, with a UTC time.
  - Who gets it, how often: `claim_window_expiring` also reaches pending and probation requesters, and goes once per home; business landlords never hear about `tenant_request`; `rate_watch` may keep going to someone who left the Home; `payment_auth_failed` can repeat hourly (those two not confirmed). Assistant: held nudges aren't dropped once read or no longer readable, "two a day" counts rows, not pushes, a rule's pickup push is dropped from 9 PM, and a double pickup push is possible when the stored briefing zone is empty.
  - Delivery and taps: web shows no desktop alert for personal chats, Plans or Pulse; the durable relays run in the worker, which has no sockets, so their notices never cause a live update or a browser alert on hosted; the password-changed push never arrives (tokens go first; the email does go); iPhone shows the silent `session_revoked` push as an alert; web drops `?tab=receipt` on the monthly receipt; Android posts `gig_*` pushes on the "Gig bids" channel; Android's chat link can title a task thread with the sender's name until the room loads; an iPhone granting permission later in Settings registers only at the next launch.
  - Settings: leaving Notifications within 600 ms of changing a row other than the Push switch loses the change (reproduced on Android; iOS has the same timer).
- [ ] Not checked anywhere: physical phones, real Apple and Google delivery, the hosted schedulers, email and SMS delivery, the browser's own alert popup.

**Face ID only where it matters (your call, November 6).**

- [ ] Not covered by the Mail check: the Mail badge, notification text, and rows elsewhere that mention new mail.
- [ ] Not checked: physical phones, and on Android a real fingerprint or PIN passing the check (the emulator's real prompt was shown and cancelled; passing used a local test hook).

**The November 4 audit PRs, reviewed November 6–7.** You asked for the 15 PRs left open by the November 4 audits to be checked in the real apps, fixed where needed and merged, or dropped. Four sessions rebased each onto master, reproduced its problem on master, checked the fix against a local backend and database, and merged it on green CI.

- [ ] Smaller problems found and not fixed, each a small change if you want it:
  - Android: the HTTP client re-sends a POST when a pooled connection drops after sending it, so a create without a client request id can be made twice (access codes are handled since [3328](https://github.com/WangPantopus/skinny-pantopus/pull/3328)); after a lost delete reply the access-code form says "Couldn't find that access code" though the delete worked; Support Train's Add date defaults to the UTC date, its window pickers show a date step they ignore, its choice chips are clipped at 200% text, and a helper is offered all three ways to help whatever the slot's mode.
  - iOS: Preview after a direct editor link returns to Place; the editor still shows a drawn map, a VERIFY ADDRESS badge and a Hide exact address toggle; catalog rows swap places after an edit when they share a sort order; a service with no price unit shows "$15/"; "Your daily briefings" clips Got it on an iPhone SE.
  - Hours: the API takes at most 7 rows a week, so adding a day to a week that already has 7 rows is refused with the raw message "hours must contain less than or equal to 7 items". Nothing is lost.
- [ ] Not checked: physical phones, and these flows on production. There, only the privacy page and the API's health were read.

**Made by the founder on November 6 (the Christmas card on the table).** You approved the look from the [working sample](https://claude.ai/artifact/RFfTfkf389VUi3aLjQUZe9) (private) and the plan, and said to build it on all three apps without asking again. Progress is in the Christmas cards section below.

**Made by the founder on November 7 (Plans without a verified address).** You sent the iPhone composer's playdate preview, which refused with "Verify your address to host a playdate.", and said to make it available for users who are on Pantopus. Progress is in the Nearby Plans section below.

**Made by the founder on November 11 (help writing a Christmas card).** You asked whether Pantopus AI should design Christmas cards. The recommendation was no AI pictures this season and an AI helper for the note instead; you said "Yes, plan it", then "Yes, build it".

- [ ] Not this season: AI-made card pictures. "Draw our photo in this card's style" would need a picture vendor and your decision on sending family photos to it.

**Made by the founder on November 15 (Plans for the holidays, and paying businesses).** You asked whether Plans is strong enough for Thanksgiving, Christmas, New Year's, birthdays and team outings, and where businesses fit. Design only for now; the documents are [docs/product/plans-holidays](docs/product/plans-holidays/README.md). Progress is in "Plans for the holidays" below.

**Made by the founder on November 15 (one card to many people by email).** You asked whether a Christmas card can go to several people who aren't on Pantopus by email, to make sure it does and works, and what happens when it fails.

- [ ] Not covered: an address that the mail server accepts but later bounces (a typo at a real domain). Pantopus doesn't receive Postmark's bounce reports, so such a card looks emailed. Catching those needs a Postmark bounce webhook, which needs your Postmark settings.

**Asked by the founder on November 16 (more sign-ups from cards).** Five changes, built by three sessions. This entry covers the sender's side; the card's emails (its picture in the email, one reminder) and the card's link page (its picture before sign-up, sign-up with a one-time code) have their own PRs.

- [ ] Not built: telling senders about the free card inside the apps before they send (the "Add their email" step would be the place). It needs the same sentence on the web, iPhone and Android.

**Made by the founder on November 16 (creator links for Christmas cards).** You are emailing Christian creators about the Christmas cards and want to pay each one a share of the stamp books bought by people who join through their link. You approved the plan with "Yes, build it": server and web only, no phone app changes, no new table.

- [ ] Not checked: real App Store and Google Play installs, real purchases, and anything on staging or production.
- [ ] Yours: once this is on production, give each creator a code on pantopus.com/app/admin/creators (your account needs the admin role) and send them their link. When it's time to pay, type your percentage on the page and pay them yourself; the page keeps no record of payments. Stamp books must be on for the public for there to be sales.

**Asked by the founder on November 16 (a bigger card, photos that open, and Live Photos on cards).** You sent two screenshots of a card on your iPhone: the card was small and hard to read while much of the screen was empty. You asked for the card to use the screen with nothing hidden, for an attached photo to open at full size, and, if possible, for a Live Photo to play as it does in Pulse and chat. All of it is on staging (`dev`); none of it is in production until you promote staging.

- [ ] Not done: attaching a Live Photo from Android or the web (their pickers give a still; cards sent from an iPhone play on all three).
- [ ] Not checked: physical phones, a Live Photo taken by a real iPhone camera (the simulator's was made by hand), sound by ear, Safari, and the open iPhone Duo. Everything was checked in the iPhone simulator, an Android emulator and the browser against a local server and database.

**Made by the founder on November 14 (sharing a Christmas card as a video).** You asked for a second way to share a card, a video of the whole experience, and worried about people sharing a private note. You approved one "Share this card" button with Picture | Video in its sheet, videos that never show a note or a name, and the build ("Yes, plan the build", then "yes, finish them please" after the first three videos).

- [ ] **Founder:** put the 67 videos into each server's storage, then switch `card_share_video` on there (staging first, then production). From the Mac, once that server runs a release with this change: `scripts/deploy/upload-card-videos.sh ec2-user@<host> <backend container>` (it shows a dry run and asks first; SSH key options go in `SSH_OPTS`). The films are in `test-results/card-videos/` of the build worktree and in the launch kit's `streams/CARDVID/videos/`; `frontend/apps/web/scripts/film-card-videos.cjs` makes them again in about 40 minutes.
- [ ] Not built: a sealing video for the sender, and the video on the public card page (`/cards/<name>`).

**Made by the founder on November 13 (the tab order, ways into a Christmas card, and the first screen without an address).** You asked whether to reorder the tabs to win attention and get Christmas cards sent, approved the eight [drawings](https://claude.ai/artifact/JmQRCAsKi2uXTFoHVsk2jG) (private) with "all and including board 8", and said "Let's start". Progress is in the section of the same name below.

**Made by the founder on November 14 (local news leaves Pulse; Today gets two halves).** You showed the curator account filling the staging Pulse feed with rewritten news posts and asked whether to keep it. Detail and what is left are in the section "Around you" at the end of this file.

**Made by the founder on November 14 (Pulse reposts and the post menu).** You tapped Repost on a Pulse post on your phone and saw only the number beside ↻ change ("That's nothing"), and asked that every button in the post menu do what it says. You approved the two-step plan ("Please build") and set the bar: a repost shows up in the feed with the person who reposted it and in that person's profile Posts, Repost offers "repost with a quote", and Pulse should beat X's and Facebook's feeds. Detail and what is left are in the section "Pulse reposts and repost with your words" at the end of this file.

- [ ] Three choices made while building, yours to confirm or change: a repost is seen by the reposter and their connections only (never by strangers nearby); a "with your words" post goes to Connections unless the person picks a Nearby category (the rule against general posts in Nearby stays); it does not raise the original's ↻ count.

**Made by the founder on November 14 (Plans: private, repeating, online, more kinds).** You showed the empty Plans tab and asked how to make it the place people come to when they plan something with others: repeating plans, more categories, online plans, a private plan only the invited people can see, and no "neighbor" in the words ("whatever we use let's not use neighbor"). You asked for drawings first, then approved all of them ("Yes, please build, I want to have all of them built"), and on November 15 asked to check the end-date picker of a repeating plan ("end date needs to be future dates"). Detail, the checks and what is left are in the section "Plans: private, repeating, online and four new kinds" at the end of this file.

- [ ] Not built, and it needs your approval because it needs a new table: finding a time together and keeping a group between plans (the fifth idea on the list).
**Made by the founder on November 16 (guidance cards for new accounts).** You said the app is too much for someone who has just signed up. You asked for cards in the middle of the screen, like Uber's "Introducing profiles", and small boxes beside the controls, shown on first use and after an action, in "simple but also clear terms". The words and drawings are on [the design page](https://claude.ai/artifact/DtfFKNGLUZqqzQhmfKHk2s). What was built and checked is in the section "Guidance cards for new accounts" below.

**Made by the founder on November 17 (faster home verification).** You asked whether verifying a home is too complex next to Nextdoor and others, and whether a couple of taps could do it safely. The research found that today's path is a four-step form and a mailed code, while Nextdoor verifies most people in under a minute by phone or location. You said "Yes, draw it up", then "Yes, all nine" to the decisions on [the design page](https://claude.ai/artifact/HWZu7m6B7p8fwo9KXSsBmB), then started the build: "yes, use Opus 5.5, with Extra High reasoning … And at the end, use Fable 5.2 to verify and check on everything. Please make sure we have the auto address complete available everywhere when it is related to addresses, as users typing." Progress is in the section "Faster home verification" below.

- [ ] Yours: a Twilio account with Verify and Lookup, and its keys on staging and production.
- [ ] Yours: Apple's App Attest turned on for `com.pantopus.app` and Google's Play Integrity linked for the Play app, before the location check goes live.
- [ ] Yours: switching each part on in production after you have tried it on staging. Homes can be verified without postcards, so no Lob key is needed (founder, December 24): while no printer is set up, the apps offer nothing by mail, and a document a person at Pantopus has checked gives the same full proof.

**Made by the founder on December 24 (confirm a home without documents).** You asked for a way to know whether people tell the truth about their address, faster than documents and no less reliable. After the research you said "all yes to your 3 decision questions and yes let's build", behind a switch that goes on only when you say so, staging included. The three: Pantopus may ask who the owner of record is for one home when that person asks, and keeps only yes or no; for owners, a matching ID and record plus 7 days with no objection count as full proof; you open the Twilio account. Progress is in "Confirm a home without documents" at the end.

**Made by the founder on November 21 (two journeys and the house on Today).** You asked how to make Pantopus "the easiest to use app ever for how sophisticated it is". The design went in three rounds on [the design page](https://claude.ai/artifact/BDi4Xkh7aweWqpn2TxdtXJ): three doors in place of the tabs, then two first-visit journeys, then the house on Today. You said "Yes, two journeys", accepted the six choices on the build board, said "yes, with the house", and later "Yes, open the plan" and "Yes, show Yours".

- [ ] Yours: the ten-person test, and the switches in production (see "Two journeys and the house on Today" below).

**Made by the founder on November 11 (the business graph).** You asked for a business catalog and claim flow that is the best in the world, approved step 1 the same day, and that evening said the app should connect as one graph where a business does business wherever it can. The whole picture is in [docs/product/business-graph](docs/product/business-graph/README.md).

**Made by the founder on December 2 (fast business onboarding).** You confirmed [the plan](docs/product/fast-business-onboarding/PLAN.md) and asked for all of it to be built at once: every kind of business nationwide from the start; the new table `PublicBusinessRecord`, a private S3 bucket, about 20 GB of disk on the API server and Twilio Verify keys; reading a business's own website, with an optional Claude draft the owner always reviews. Progress is in "Fast business onboarding" below.

**Made by the founder on December 9 (the business map).** You asked for every business in the catalog on the business discovery map, where a business claims its listing and customers find it; approved [the plan](docs/product/business-discovery-map/README.md) and its four drawn screens; and said to model it on the Pulse map. Progress is in "The business map" below.

**Still open. The brief builds the default until you decide.**

- [ ] Confirm the September 26 promise and pilot shape: "Know what matters for your home, and stay on top of it"; first-time homeowners in Vancouver, Camas and Washougal; five households, then 30 to 50, for eight weeks each. Default: as written.
- [ ] Whether invited household members see pickup days and bills. Default: not in the pilot; they see shared tasks and complete the ones assigned to them.
- [ ] Where the new promise appears. Default: the store listings and the app's first screen.
- [ ] The pilot start date. Default: when section 2 below is done and one full journey works on the hosted backend.
- [ ] Creator network and Places order. Decide in late November with the pilot's week-four number.
- [ ] Crew Day by hand this fall, beside the pilot (section 4A). Default: talk to the crews now; choose the first streets only if the crews pass Gate 1.
- [ ] Record these decisions in `docs/pantopus-product-design-index-2026-09-09.md`, `docs/PROJECT_HANDOFF.md` and section 13 of the Wedge v2 page.

## 1. Done since September 16 (checked on master October 3)

*8 finished: [see them](docs/next-steps/done.md#1-done-since-september-16-checked-on-master-october-3).*

## 2. Before the pilot (founder-owned; agents can prepare but never hold credentials)

*1 finished: [see them](docs/next-steps/done.md#2-before-the-pilot-founder-owned-agents-can-prepare-but-never-hold-credentials).*

The ordered steps, with exact values and checks, are in the [launch checklist](docs/release/prod-config-checklist.md); its section 1 lists the decisions it needs from you.

- [ ] Verify one scheduled reminder reaches a physical iPhone and a physical Android phone from the hosted backend. Production is running; delivery remains a separate check.
  - [x] October 21, read-only production check: master CI on `a8a62eef5` passed, and [deployment 39592735125](https://github.com/WangPantopus/skinny-pantopus/actions/runs/39592735125) ran its migration and API/worker release steps successfully. Production public checks pass 9/10; native Android app association remains missing. All 12 Pantopus CloudWatch alarms report OK; the 52 existing local briefing, reminder, timezone and alert checks pass. These checks do not prove phone delivery.
  - [x] Production Home task/bill/calendar schedule enabled October 21 under the separate `HomeRemindersEnabled` control. Runtime checks pass; physical reminder receipt remains open in the October 21 scheduled-services checklist above. Support Train reminders still run in the backend worker.
  - [x] October 8: a scheduled task reminder from the hosted staging backend (7:00 AM Pacific, "Replace furnace filter") reached your iPhone, and tapping it opened the task. Still to do: the same on a physical Android phone.
  - [x] Prepared by L4 on October 6: every step with values and checks in the launch checklist (PR 1556); deploys stop a crash-looping release within seconds (PR 1576); the reminder Lambdas are ready for hosted runs, with 7 AM Pacific task reminders through daylight saving and failure alarms (PR 1584); backup and restore including uploaded files, rehearsed end to end (PR 1586). Your steps are listed in order in `launch-streams/status/FOUNDER.md`; Supabase Auth's limits for the API server's single address and the web's `EDGE_PROXY_SECRET` (so each web visitor keeps their own sign-in limit) are steps in the checklist (PRs 1631, 1645).
  - [x] October 7, staging: you set up the web at staging.pantopus.com, the staging database and its sign-in email (Postmark), the server's settings, GitHub's `staging` environment, the reminder Lambdas with their failure alarms, and the staging app on your iPhone. The backend release ran at 19:00Z: two earlier attempts stopped at the database step because GitHub's runners have no IPv6, and connecting through Supabase's session pooler fixed it (PR 1832). `staging-api.pantopus.com` now runs the October backend and worker, its health check and 9 of the 10 hosted checks pass (Android app links wait for production step P10), and the payment-job Lambda reaches it. L4 fixed the release check that would have skipped the next `dev` push and named each release run after its environment and commit (PR 1833).
  - [ ] Staging journey (S10). The staging owner completed Add Home in private setup, Today, pickup days, radon, household task creation/completion and relaunch persistence on Android. The evening briefing reached the iPhone and emulator; the founder confirmed the October 8 morning task reminder reached the iPhone and opened the task. The October 10 push released both services from `dev 132e45a5f`: the web at 09:52 UTC and the API/worker at 10:24 UTC. L4 verified the actual database and deployment steps succeeded, and the October 11 public hosted checks pass 9/10 (Android app links wait for P10). Still open: the same-account signed-in web pass, a physical Android reminder, and the household invitation after the identity decision. On October 10 the public web preview and its sign-in handoff worked; Census area facts still need the key. At your request master went to `dev` twice on October 15: L4 pushed `0bb3c20a1` at 06:49 UTC (26 migrations, API and worker released at 07:40 UTC), then SDU pushed `be2158532` at 21:18 UTC. Staging runs `be2158532` since then: the staging web deployed at 21:23 UTC, CI on `dev` passed, Deploy Backend applied its three migrations and released the API and worker at 01:43 UTC on October 16, and SDU verified it at 01:44 UTC (`/health` healthy, hosted checks 9/10, Android app links still wait for P10). Production was off at that check; its first release is recorded below. After each later `dev` push, verify CI, Deploy Backend and the hosted checks.
  - [x] Pause the April production Lambda stack before production step P1. Done by you on the evening of October 8: all 14 of its schedules are disabled (checked 23:45Z); the staging stack and its alarms are untouched. Found on October 8: the April AWS stack still runs every few minutes against the April database, and at 6 PM Pacific on October 7 its evening briefing tried to reach three April users; only the unreachable `api.pantopus.com` stopped it. One reversible command is in `FOUNDER.md`; the checklist's P8 now replaces the stack's April secret before redeploying it as production (PR 1851).
  - [x] November 4, founder-approved: all 31 existing `pantopus-*` Lambda log groups in `us-west-2` now retain 30 days. Updated the 30 groups without expiry; the health monitor already retained 30 days. A fresh inventory verified every policy. Older events become eligible for expiry; no log contents were read or exported. See [PR 3268](https://github.com/WangPantopus/skinny-pantopus/pull/3268).
  - [x] November 4, founder-approved: installed six production alarms for API/database probe latency, backend CPU, CPU credits, EC2 status and attached EBS status. CloudFormation added only six alarms and preserved all 102 existing resource definitions. All 34 Pantopus alarms reached OK; both environments passed the 10 public checks and Chrome home/login/reload checks. The alarms use the existing confirmed operations topic. See the [infrastructure verification](docs/release/prod-config-checklist.md#infrastructure-baseline-and-deployed-alarms--november-4-2026); signed-in and physical-phone checks remain separate.
- [ ] Switch the AI from OpenAI to Claude Sonnet 5.5. The code is in the pull request "Replace OpenAI with Claude Sonnet 5.5"; the steps below are yours and the order matters.
  - [ ] Create an Anthropic Console workspace with a spend limit and an API key.
  - [x] Apply migration `20261012070833_ai_conversation_messages.sql` to each hosted database before the backend release. Staging took it with the October 15 `dev` release; production with the first production release on October 17.
  - [x] Production seeder secrets are configured. Read-only AWS verification on October 26 confirmed `pantopus/seeder/production` in `us-west-2` contains nonempty Supabase URL/service-role key, Pantopus API URL, curator email/password, Anthropic API key, internal API key and AirNow API key; its last update was October 21. The fetcher, poster and discovery Lambdas are Active, use this secret and have enabled schedules. The October 26 fetch at 1:48 PM Pacific queued six items with zero errors, and the poster completed at 3:00 PM without errors. Missing production seeder secrets are not a current startup blocker; see [P8](docs/release/prod-config-checklist.md#p8-production-scheduled-jobs-approved-launch-groups-active-october-21).
  - [ ] Verify `ANTHROPIC_API_KEY` on the hosted backends (staging and production) and in `pantopus/seeder/staging`; configure it if missing before deploying the affected seeder Lambdas. These targets were not rechecked in the October 26 production-seeder audit. Confirm removal of `OPENAI_API_KEY`, `OPENAI_CHAT_MODEL` and `OPENAI_DRAFT_MODEL` after the switch.
  - [x] Decide on voice-note transcription. Decided October 12: drop it. Claude takes no audio and phone keyboards already dictate; `/api/ai/transcribe` keeps answering "unavailable" for older app builds, and the follow-up app change removes the voice-note buttons from the Open Gigs composer (off in the launch cut).
- [ ] Production keys the backend reads; the database baseline adopted in production; TestFlight; a Play internal testing track.
  - [x] October 17, first production backend release (P6). After you finished P3–P5, `BACKEND_DEPLOY_ENABLED` went to `true` and Deploy Backend ran from master `91018743a` ([run 38985891255](https://github.com/WangPantopus/skinny-pantopus/actions/runs/38985891255), 00:20–00:24 UTC). Its dry run listed the 36 migrations newer than the October 9 baseline (`20261009085129` to `20261016060442`, including Nearby Plans and the Pulse tables approved October 14); all 36 applied, then the API and worker started on the new image. At 00:24 UTC `https://api.pantopus.com/health` answered healthy with the database connected, and the production hosted checks pass 7/10: the three failures are the June web on `pantopus.com` (security headers and the old `com.pantopus.app` association, P9) and Android app links (P10). Not checked: signed-in use of the production API, the worker's scheduled jobs and the server's containers from the host.
  - [x] October 17, store builds 2.0.0 (your version number for this release). Android: version code 2 from tag `android-v2.0.0` on Play's internal track as a draft ([run 38988562456](https://github.com/WangPantopus/skinny-pantopus/actions/runs/38988562456)); roll it out to testers in Play Console. iOS: build 1 from tag `ios-v2.0.0`, processed by App Store Connect and distributed to internal testers at 05:26 UTC ([run 39004323686](https://github.com/WangPantopus/skinny-pantopus/actions/runs/39004323686)). Both builds have the app code of master `cbc984233`; the first two iOS runs ran out of the runner's memory compiling the app as one module, so Release now compiles file by file (PR 2416). Still to check on your phones with these builds: sign-in, uploads, test payments and push.
  - [x] October 17, production web release (P9). You merged PR 2413 (it carried draft PR 2019's changes onto master) at 04:24 UTC as `948411142`, and Vercel's production deployment of `pantopus-web` finished at 04:29 UTC; `pantopus-staging` built the same commit as a preview, and Deploy Backend skipped its release because no backend files changed. `pantopus.com` and `www.pantopus.com` now serve master's home page instead of the June 11 build, with no App Store or Google Play links (they came back on October 23), and `/delete-account` renders the deletion instructions. The production hosted checks pass 9/10; only Android app links remain (P10). The Google and Apple sign-in flash is gone: the same replay of the sign-in return showed the June build's "Sign-in failed / No authorization code received" card 707 ms in and none on the new build. Not checked that day: a real Google or Apple sign-in, the Settings → Security address check (`EDGE_PROXY_SECRET`) and whether the Stripe key's mode matches D4.
  - [x] October 20, store builds 2.0.1 (your go-ahead), so phones get the saved-address ballot card (PR 2451). Both builds have the app code of master `aa8566883`.
    - Android: version code 3 from tag `android-v2.0.1` on Play's internal track as a draft ([run 39366662433](https://github.com/WangPantopus/skinny-pantopus/actions/runs/39366662433)); roll it out to testers in Play Console.
    - iOS: build 2 from tag `ios-v2.0.1`, uploaded to App Store Connect at 04:21 UTC ([run 39366662439](https://github.com/WangPantopus/skinny-pantopus/actions/runs/39366662439)); it appears in TestFlight once processing finishes.
    - They also carry everything else merged since 2.0.0; the Plans tab stays hidden while `plans` is off.
  - [x] October 20, store builds 2.0.2 (your instruction to resume the release steps): both tags point to CI-green master `9d6fa02b0`, including the Plans join-rules fix (#2464).
    - iOS: build 3 from `ios-v2.0.2`, successfully uploaded to App Store Connect for TestFlight ([run 39405008857](https://github.com/WangPantopus/skinny-pantopus/actions/runs/39405008857)); Apple processing was not awaited or independently verified.
    - Android: version code 4 from `android-v2.0.2`, successfully built and uploaded to Play's internal track as a draft ([run 39405009311](https://github.com/WangPantopus/skinny-pantopus/actions/runs/39405009311)); roll it out to testers in Play Console.
    - Production Plans activation has deployed (see Nearby Plans below). Physical-phone checks and store rollout remain open.
  - [x] iOS release settings, privacy manifests and the production API host are on master (PR 1567).
  - [x] Android targets API 36 as Google Play requires (PR 1601, merged October 6; the main screens checked on an Android 16 emulator), and API dates now parse on Android 8–13 (PR 1650).
  - [x] October 7: you approved the store listing text, screenshots, privacy answers (Play: everything collected, not shared; crash data stays declared) and the account-deletion page. The files are where the release lanes read them (PR 1763), with the 1024 × 500 feature graphic Google Play requires; the deletion page is merged (PR 1744) and has been live since the October 17 production web release. Entering the privacy answers and submitting stay your steps.
- [ ] Confirm the Camas, Vancouver and Washougal pickup schedules and their holiday rules by hand for Thanksgiving (November 26), Christmas (December 25) and New Year's Day (January 1). Mark each official or unconfirmed. PR 1552 added draft holiday rows for the three cities; all stay unconfirmed and never push until you confirm them (FOUNDER.md).
  - [x] October 6: the founder confirmed the Vancouver, Washougal and Camas rules from the official sources; PR 1693 marks those rows official (Veterans Day moves Camas city garbage only).
  - [ ] Camas garbage on New Year's Day 2027: no call needed. The city's [2027 garbage calendar](https://www.cityofcamas.us/sites/default/files/fileattachments/public_works/page/8520/2027_sanitation_calendar_brochure_style.pdf) collects Friday, January 1 on Saturday, January 2, and Thanksgiving's Thursday and Friday a day later each; migration `20261222015100` marks all three official. Yours: promote `dev` to `master` before the evening of December 31.
- [ ] Talk to ten first-time homeowners and ten meal-train organizers before and during the build. Ask the homeowners whether they would add their home to a Crew Day on their street, and what they would type into a box that answers questions about their home. Their questions become the agent's first test set.
- [ ] Five strangers, ten seconds on the app's first screen: "What does this do, and why would you type your address?"
- [ ] Finish reconciling the merged planning/marketing drafts with this checklist and the remaining strategy-document updates; the merge alone does not complete that reconciliation.
- [ ] Verify Lob and USPS Every Door Direct Mail rate cards before budgeting any mail drop.
- [ ] Agents' closing-gift kit (draft in PR 1499), the first homeowners association conversation, the business walk.
- [ ] Optional: draw the radon card in Claude Design. Agents build it from the brief and existing components if it isn't ready.
- [ ] Decide about Live Photo clips and other videos stored before the server began cleaning them (November 6) that still say where they were taken. New uploads are clean. The count has been run on production and you have the result, from the session "Strip GPS from uploaded videos". On the production server, `docker exec pantopus-worker node scripts/clean-stored-video-locations.js --rewrite --limit=1` cleans one to try it, and without `--limit` it cleans them all. There's no undo, and old copies can stay in the CDN and on viewers' devices. Details are in the [photo-location handoff](docs/photo-location-place-picker-handoff-2026-11-05.md).
- [ ] Before the next Android submission, in Play Console (agents don't touch it): the next build adds `ACCESS_MEDIA_LOCATION` (PR 3560), so the post composer can read where a picked photo or video was taken. In App content → Data safety, keep "Precise location" as collected, per the [Data safety script](docs/compliance/play-data-safety.md). If the Console asks you to declare the permission, say it reads the location in files the person picks, to post to that place; the app doesn't request `READ_MEDIA_IMAGES` or `READ_MEDIA_VIDEO`. Google's [photo and video policy](https://support.google.com/googleplay/android-developer/answer/14115180) names only those two, and we found nothing saying whether this one needs a declaration. Then check a real phone with that build, ideally Android 14–16 with a current Google Play system update and Android 17 if you can: take a photo with the camera app with location on, attach it in the post composer, and tap "Add location". A "Photo location" chip with no question means that phone shows the location. "Post where this photo was taken?" means it hides it: tap Continue, allow, and the chip should appear without attaching again. Declining should change nothing and not ask again. Details are in the [photo-location handoff](docs/photo-location-place-picker-handoff-2026-11-05.md).
- [ ] Continue with Apple on the iPhone app (you reported it on November 10: "Sign-in didn't finish"). Production had refused every Apple sign-in from the iPhone app since its ID became `com.pantopus.app` (the October 23 store switch): the Supabase Apple provider's Client IDs still listed only `app.pantopus.web` and `app.pantopus.ios`. Email, Google, and Apple on the web and Android were not affected.
  - [x] November 10, 3:44 PM Pacific, with your OK: production's Client IDs (Supabase → Authentication → Sign In / Providers → Apple) are now `app.pantopus.web,app.pantopus.ios,com.pantopus.app`. Nothing else on that page changed, and no app update is needed.
  - [x] So it can't go unseen again ([PR 3893](https://github.com/WangPantopus/skinny-pantopus/pull/3893)): every backend release compares the environment's Apple setting with the iPhone app's ID, and the run's "Sign-in settings match the apps" job turns red and says what to add. If it still happens, the person reads "Apple sign-in isn't available right now. Please use your email instead." and your admin inbox gets one email a day with the cause and the fix.
  - [x] November 10, 4:01 PM Pacific: you signed in with Continue with Apple on your iPhone ("It worked"), and production's sign-in log shows it as an Apple sign-in. An Apple ID whose email is the one on a Pantopus account lands in that account; a different email or Hide My Email opens a separate new account.
  - [ ] Yours: the staging Supabase project needs `com.pantopus.app` in the same list (agents can't reach that project). Until then Continue with Apple fails on a phone that uses staging, and a staging release shows red on that job once `dev` has PR 3893.

## 3. Build now: the mobile pilot (instructions in the brief)

*3 finished: [see them](docs/next-steps/done.md#3-build-now-the-mobile-pilot-instructions-in-the-brief).*

A checked subitem means the named implementation or local check is complete; a package stays open until its remaining items work in the real apps. [PR 1533](https://github.com/WangPantopus/skinny-pantopus/pull/1533) (mobile Today, pickup and task reminder flows) merged on October 6 together with PRs 1502, 1510, 1514, 1515, 1516, 1530 and 1532, so the work below is on master.

- [ ] WP3 Night-before pickup reminders people can act on (F4): an evening push for confirmed pickup days, nothing on quiet days, holiday moves, a "Bins out" button, and the pickup editor opening on its own in cities with no pickup rows yet (today, everywhere but Camas).
  - [x] Existing calendar/briefing implementation and holiday recurrence-preservation repair integrated (PR1540); service round-trip regressions passed.
  - [x] Actual iOS no-city editor autoopened; Tuesday garbage/alternating-Tuesday recycling persisted and reopened correctly. The first-save primer stayed usable; Remind me/OS Allow persisted evening-only opt-in; unchanged resave did not repeat the primer.
  - [x] The same stored schedule produced the correct combined evening pickup preview and morning pickup exclusion through the whole producer. These were two previews with no delivery or notification writes.
  - [x] Both apps: pickup push with the holiday "Moved a day" line, OS Bins out → reminder action, tap → Today, iOS cold start from the push; editor auto-open and primer; Android permission denied then granted; unconfirmed city defaults never push (L1, October 6).
  - [x] The scheduled evening delivery fired on its own (seeder scheduler + jobs backend) on Android and iOS; private-setup push and Bins out; severe alerts lead the composer, moderate ones don't (injected alerts) (L1, October 6).
  - [x] Holiday moves for the pilot cities are confirmed (PR 1693): the evening reminder follows a moved day, checked on real rows (L1, October 6).
  - [ ] A live severe-weather night, and delivery to a physical phone from the hosted backend.

- [ ] WP4 Radon, from fact to reminder (F5, small): "Was it tested?", a home task with a date, a reminder with "Done" and "Not now". Includes two fixes to the task reminder job: finished tasks still get pushes, and pushes ignore a task's visibility.
  - [x] Actual iOS No/not sure → dated radon HomeTask → task-detail Done → persisted completion and Today Done passed.
  - [x] Both apps' task date edit/save/reopen preserves the chosen local day at 09:00 (16:00Z in the tested zone); reopening does not dirty the editor.
  - [x] Native reminder date-picker routes and capability-aware categories integrated: Done + Not now for editors/completers, Done only for complete-only recipients, no actions for unknown capabilities. Finished-task/visibility producer repairs are retained; 22 producer, 12 APNs and 14 Android routing regressions passed. This is not OS-button acceptance.
  - [x] Android: No → dated task → due-day push → OS Done; iOS: Yes path (L1, October 6).
  - [x] OS Not now, card Not now, Change date and member Done-only on both apps, plus the overdue "was due" copy, member visibility, a completion push naming nobody and a private-setup home on Android (L1, October 6).
  - [ ] Delivery to a physical phone. iPhone done on October 8: a task reminder from the hosted staging backend arrived and opened the task (the radon reminder uses the same job). A physical Android phone is still open.

- [ ] WP6 The smallest household journey and the invite verification fix (F3 small, F3b gate).
  - [x] Household provenance/F3b server gates, invitation copy and private completion-notice source integrated.
  - [x] Actual iOS owner invitation/assignment → Android member household acceptance/completion → owner Android generic in-app notice → exact Done task passed using the retained synthetic Home/task. Invitation acceptance supplied household access, not address proof.
  - [x] iOS Done/reopen controls, immediate Add → saved detail and Back/list refresh repaired. Actual creation with the keyboard open succeeded without Retry and persisted one task; all 45 final scoped access/routing tests passed.
  - [x] False mailbox postcard proof and stale native caches repaired; truthful copy passed on both apps. Invited-member letter/pass/RealRent/RateWatch restrictions were observed on Android; 93 backend and native cache regressions passed.
  - [x] Reciprocal: Android owner invites → iOS member accepts → task Done → FCM/APNs pushes open the task (L2, October 6).
  - [x] Invitation email → app links → acceptance with FCM and APNs pushes; F3b answers checked for the owner, a household member, an address-verified resident and an outsider (L2, October 6).
  - [x] A household member requests a postcard (PR 1598) → Lob test mode → wrong code refused, right code → address-verified (L2, October 6).
  - [ ] Delivery to a physical phone and the invitation email from the hosted backend.

- [ ] WP7 Pilot measurement: app events, reminder events and the report.
  - [x] Backend event migration, authenticated collection, delivery-qualified reporting and activation/report work merged in PR1509 with its bounded accepted API/report evidence.
  - [x] Actual iOS/Android organic session events and iOS radon decision writes persisted with safe metadata; accepted cold/short-return evidence is retained.
  - [x] Android normal 31-minute background return persisted exactly one session event; immediate short return persisted none, in the same process with no clock manipulation.
  - [x] The admin funnel summary matches the FunnelEvent rows exactly; iOS cold start from a push records `session_open` with push as the source (L1, October 6).
  - [x] Android cold start from a push records `session_open` with push as the source; the iOS 30-minute return records exactly one `session_open` and a 15-second return none (L1, October 6).
  - [ ] `reminder_sent` checked against accepted delivery on the hosted backend.

- [ ] WP8 Support Train slot reminders for helpers who signed up by email, and the day-of reminder that never fires after the 24-hour one.
  - [x] PR1512 backend is merged: Train-local evening and independent day-of reminders, guest email, privacy, repeat/retry and no-start-time behavior passed normal API → DB → whole jobs → local SMTP acceptance (seven simulated clock phases; ten accepted messages and one deliberate refusal). The 15 captured temporary rows were already cleaned in that accepted run.
  - [x] Existing accepted normal mobile Train/create/publish/signup/cancel/organizer/lifecycle journeys remain reusable because their relevant source is unchanged; no duplicate replay was needed.
  - [x] Day-of reminder at its natural time on local jobs: iOS and Android pushes to signed-in helpers, the email to a guest helper, a cancelled signup skipped, no duplicates (L3, October 6).
  - [x] Evening-before reminder at its natural time on local jobs (21:09Z): the push to a signed-in helper and the email to a guest helper on running Trains, nothing for a closed Train's helper, and nothing again at the 21:39Z tick (L3, October 6). Each reservation is claimed before sending (PR 1611), and reminders go only to running Trains (PR 1648). Closing a Train or removing a guest tells the helpers (PRs 1661, 1673).
  - [ ] Delivery to a physical phone and a real inbox from the hosted backend.

- [ ] Release-candidate sweep (L4) before the pilot.
  - [x] October 10, CI: PR 2119 repairs public-registry rate limits in the existing disposable database checks. Both normal and fallback paths passed against real containers; PR and master CI are green. The later October 9 staging backend push had stopped at this check; the web deployed independently.
  - [x] October 10, chat security: the server rejects new message metadata that disguises a foreign URL as a chat-file proxy (PR 2127), protecting older clients. Normal photo upload/send/display, relaunch and the recipient’s full-size photo were checked in the local iOS and production web apps. Android’s origin guard is already on master; the iOS guard for existing stored links merged October 11 in PR 1998 after full current-head CI and the same native/browser acceptance.
  - [x] October 10, hosted checks: staging API healthy; 9/10 hosted checks pass (Android app links still wait for P10); active and daily staging Lambdas show no observed errors and all six alarms are OK. All 14 April production schedules are disabled.
  - [x] October 11, web privacy: temporary household access is rechecked when the browser regains focus, clears private content while the server is unreachable, and recovers automatically after reconnect (PR 2140, merged; real browser-focus acceptance complete).
  - [x] October 11, iOS temporary access (PR 2133, merged). Optimized Release simulator checks show Place, Today and My Homes withhold private content during offline resume and recover on the same screen after reconnect; cold offline launch also withholds it. The original access-expiry-only case passed separately. Ordinary membership and a person's own private setup retain eligible content, and a populated widget clears when membership becomes temporary. The shared lifecycle hook also passed current-authentication native checks for covered screens, return navigation and an open reservation sheet; current-head CI passed before merge. My Homes' separate forced-refresh availability issue is covered by the October 21 follow-up below.
  - [x] October 11, iOS session and Train privacy (PRs 2141, 2138 and 2142, merged). Requests and late notification saves respect the current session. Native Train checks cover offline and denied access, late replies, covered screens, cold launch and preserved unsent drafts; private context returns only after a fresh access check. Each PR passed current-head CI before merge.
  - [x] October 11, first-week card (PR 2139, merged after current-head CI). The production web build and iOS simulator show four actions and a matching count; web ticks persist after reload. The web reads the existing permitted move-in date so the card appears. Private setup keeps its existing gate. Android's separate count repair remains in PR 2178.
  - [x] October 12, iOS Explore privacy and contrast (PRs 2184 and 2186, merged after current-head and master CI). In an optimized Release build, a household's Home pin and address disappear at once on offline resume and after membership is revoked, come back on the same screen after reconnect, and public posts stay; the selected map filters read clearly in dark and light mode.
  - [x] October 12, Android CI (PR 2187): the emulator job compiles the apps before it starts the emulator; head and master runs passed all 61 emulator tests.
  - [x] October 12–13, the Instant Screens follow-ups for Android and Home merged, each after its owner's real-app checks and current-head CI: Home screens (PRs 2129, 2143, 2144, 2145, 2146), shared Android storage and refresh (PRs 2161–2163, 2167, 2188, 2147–2151, 2153, 2164), saved places (PR 2170), map copies (PR 2181), Home map coordinates (PR 2180), the saved-copy repair (PR 2192) and bounded chat photo thumbnails (PR 2183). On October 13 also: saved-copy updates moved off the main thread (PR 2198; returning after 16 minutes away stalls for 43 frames at worst instead of 177), private Support Train details rechecked between visits (PR 2152), the evening briefing hidden while the app is in the background (PR 2223), screens rechecked when the phone comes back online (PR 2194), Pulse and the map opening offline (PR 2195), post likes and saves (PR 2165), My posts and Saved posts (PRs 2166, 2229), the Pulse reading position (PR 2168), profiles (PR 2172), Connections (PRs 2171, 2231, 2232), chats that keep their reading position with message history in memory only (PR 2173), My posts during a recheck (PR 2241), Nearby refreshing without clearing (PR 2169) and notification reads kept through a refresh (PR 2174).
  - [x] October 13, release-candidate sweep on master a7a38a2a4 (local backend, test accounts). iOS Release on the simulator: 178 app links with no crash; cold start to a loaded Place in 4.2–4.9 s; signing out leaves no saved pages or widget data. Production web build: 179 pages as a homeowner, a homeowner in private setup and a new user, with no page error or server error; all 133 launch-cut pages redirect away. Android Release on an Android 15 emulator: 179 app links with no crash; in airplane mode it opens straight to the saved Place, Today and Messages; switching accounts shows none of the previous person's content; chat photos load; TalkBack names every control on the four tabs; the largest font reads cleanly. Found and fixed: the web's task, business and group chat view marked itself read several times a second, which used up the person's write limit within seconds so their other actions failed on every device, and it could mark all of a person's chats read (PR 2190, with PR 2191 for the server side); Today gave a weather alert's end as the time its bulletin expires rather than when the hazard ends (PR 2193).
  - [x] October 13, Android Release build: the store build, which R8 shrinks, crashed on every launch after the saved-copy repair (PR 2192) put a value of an app enum type into saved copies, because R8 renamed that enum's fields. Debug builds and CI don't shrink, so only a Release build shows this. Fixed in PR 2207 (app enum field names are kept). On an Android 15 emulator the fixed Release build launches online and offline and opens the saved copies without any requests; master CI is green.
  - [x] October 13, location privacy (founder sessions). Approximate points now snap to a fixed grid of about 500 m before their keyed offset, so repeated posts from one spot can't be averaged back to it (PR 2199). The posts map selects, shows and hints posts by the point each viewer is shown (PR 2201), and so does every listing answer (PR 2204). The address preview names the Cascadia zone only in Washington and Oregon west of the Cascades (PR 2200). All reach staging with the next `dev` push.
  - [x] October 13 evening, release-candidate recheck after the day's merges (local backend, test accounts). Android Release on an Android 15 emulator (with Pantopus AI and the follow-ups above): 180 app links with no crash; in airplane mode it opens straight to the saved Place, Today and Messages without contacting the server; switching accounts shows none of the previous person's content; chat photos load; TalkBack names every control on the four tabs; the largest font reads cleanly; cold start shows the first screen in under a second and the Place content in about 3 seconds; with the phone in dark mode the app stays light and readable, as built for now. Production web build: 180 pages as a homeowner, a homeowner in private setup and a new user with no page or server error; all 133 launch-cut pages redirect away. After each Nearby Plans change to shared Android code (PRs 2221, 2226) a Release build launched online and offline without a crash; the Plans screens stay hidden while their flag is off. After the late merges (the chat, notification, Nearby and Connections follow-ups above, the Plans follow-up in PR 2245, the house outline in PR 2202 and the Place root in PR 2189), an Android Release build of the latest master launched online and offline without a crash: the new Place root and its "Your homes" sheet, the house in the Today sky (also from the saved copy in airplane mode), chats opening from memory and sending, and a person without a home now sees their saved address. iOS Release of the same master on an iPhone simulator (with Pantopus AI, the Place root, the house outline and the refresh fix in PR 2243): 179 app links with no crash; the new Place root and its "Your homes" switcher; the house in the Today sky; with the server unreachable it opens the saved Place, Today and Messages; signing out removes every saved page and the widget's data. Still open on iOS: My Homes, reopened while offline, replaces its saved list with "Couldn't load the list".
  - [x] October 13, security on the day's new code (Plans, location privacy, chat): no secrets or key files in the 273 commits merged since late October 12; as an unrelated signed-in person, nothing in another person's home, chat, mail, notifications or invited-only Support Train opens; posts and the posts map never give someone else's exact point; the Plans endpoints answer "not found" while the flag is off.
  - [x] October 14, recheck after IS-Android's last ten fixes (PRs 2178 and 2182 among them) and the first Pulse changes, which had no flag then. (Superseded by the October 15 pause, kept as history: those Pulse changes are behind `pulse_redesign` now.) Android Release: 180 app links with no crash; in airplane mode it opens the saved Place, Today and Messages without contacting the server; switching accounts shows none of the previous person's chats; chat photos load; TalkBack names every control; dark mode stays light and readable; the first-week card's count now matches its steps. At the largest font the new Place header shortens the title to "Your Pl…". iOS Release: 179 app links with no crash; the Pulse feed, posts and notifications open; with the server unreachable it opens the saved Place, Today and Messages. Production web: the same result as October 13 on all 180 pages for three accounts, and all 133 launch-cut pages redirect away.
  - [x] October 14, two more release rechecks on Release builds (Android with R8, iOS; local backend, test accounts). (Superseded in part by the October 15 pause, kept as history: the five tabs, Pulse topics and status words below are behind `pulse_redesign` now, and the launch build shows Place · Today · Nearby · Messages again; see the October 16 recheck below.) After the five tabs (PRs 2291 and 2293): both apps show Place · Today · Pulse · Messages (Plans stays hidden while its flag is off), every app link opens with no crash, and offline both open the saved Pulse too. After the day's last 17 merges (master `b4234543c`: Pulse topics, iOS status words, the default home, the Home tools shortcuts, Plans polish and nine migrations), on fresh installs: 180 app links on Android and 179 on iOS open with no crash; TalkBack and VoiceOver name each tab; the topic chips filter Pulse and an empty topic offers "Show all topics"; on iOS a solved question says "Answered" and the asker can keep it open or close it (Android's status words are still a draft, PR 2302); an owner's four Home tools shortcuts open Tasks, Members, Documents and Emergency info; the default home picked in "Your homes" on one phone is where both apps land after a relaunch. In airplane mode Android opens the saved Place, Today, Pulse and Messages without contacting the server, and iOS opens them with the server stopped; the Home tools shortcuts stay hidden until the server answers, then come back. Cold start: Android shows its first frame in about 0.7 s and Place content in about 3 s; iOS shows a loaded Place in 4.3–4.4 s.
  - [x] October 16, release recheck after the October 15 pause and the 46 merges since `b4234543c` (local backend, test accounts). iOS Release of master `efbd475df`; Android Release (R8) of master `e7f10ede4` and again of `1c64f32f1`, each with the two Android saved-copy PRs 2388 and 2390 added before they merged. After PR 2376's property-tax dates merged (master `787601fee`), both apps were rebuilt once more (Android again with PRs 2388 and 2390): they launch online and offline and open the address calendar with no crash. The night's disk cleanup had wiped both test phones, so the `b4234543c` builds went on first and the new builds were installed over them as upgrades. Both apps show four tabs, Place · Today · Nearby · Messages, with `pulse_redesign` off; TalkBack and VoiceOver name each tab; Pulse opens from Nearby as the October 13 feed, with the Sports chip only and no topics or status words. Every `/api/pulse` route answers 403 `PULSE_REDESIGN_UNAVAILABLE`, and neither app called one. 180 app links on Android and 179 on iOS open with no crash. In airplane mode Android opens the saved Place, Today, Nearby and Messages without contacting the server, and its saved Civic page keeps "Your governments" (PR 2388); iOS opens them with the server stopped. The first offline launch after an update now shows no saved pages, because copies written by another build are dropped (PR 2390), and the app fills in on reconnect. The default home, an owner's four Home tools shortcuts and the nationwide Place sections (Civic, Money, Risk & readiness, Your home) open without a crash on both apps. Both show the new local government links on Civic (PR 2384); with no connection iOS keeps them, but Android's saved copy drops them until PR 2388 also writes back `local_governments`. No secrets or key files in the 277 commits since `b4234543c`, and the production dependency audit finds no advisories.
  - [ ] Open with owners, no session running: on iOS and Android the Place pulse shows a weather alert's full text and fills the first screen during alerts (L1).
  - [x] October 21, iOS My Homes follow-up: [#2552](https://github.com/WangPantopus/skinny-pantopus/pull/2552) repairs the saved owner/household list disappearing during a forced offline refresh. The optimized Release simulator keeps eligible Homes and personal residency history through offline resume and cold relaunch, recovers after reconnect, clears both lists after a 403, and still hides a temporarily accessible Home offline. Local build, SwiftLint and SwiftFormat passed, and the PR merged after current-head CI passed. Physical-phone and store-build checks remain separate.
  - [ ] Complete Android map acceptance. Household pins now use the stored coordinates (PR 2180), and Android keeps only public map copies and rechecks Home access on each visit (PR 2181); both merged October 13. The local Maps SDK key is still empty, so tiles, pin selection and camera gestures stay unverified until you supply an approved SDK key.
  - [x] Retake store screenshots showing Messages; the October 7 approved set showed Mail. The five iPhone shots were retaken and you approved them on October 13 (PR 2230); the Place root (PR 2189) then changed the Your Place header, and you approved the retaken iPhone shot and the Android set on October 14. Those approved shots show the Nearby tab, so after the October 15 pause they match the four-tab launch build again.
  - [ ] After the November 3 election, retake the iPhone Your Place shot (it shows the Ballot card). Physical-iPhone airplane-mode launch remains a founder check.
  - [x] October 6: every reachable web page on the production build opened as a homeowner, a new user and a non-member (198 pages; three old /app addresses crashed and are fixed in PR 1655); every route opened as an app link on Android and, signed out, on iOS with no crashes; signed-in Lighthouse: performance 72–77, accessibility 93–100.
  - [x] October 6 evening, web on that day's master: the 198 pages again with no crash; accessibility median 100 with fewer failing checks than the morning (the rest went to L3); every click target reachable with the keyboard once PR 1707 made the Place cards focusable.
  - [x] October 6, iOS signed in as a homeowner: VoiceOver names every control on the four tabs, dark mode reads correctly, the tabs fit an iPhone SE, and with the server unreachable each tab says so, offers a retry and recovers when it's back. Two Place-tab issues went to L1: its section rows aren't announced as buttons, and re-tapping the Place tab icon shows the older hub screen (switching tabs brings Your Place back since PR 1678). Both fixed (PRs 1696 and 1697) and rechecked on the October 7 iOS Release build.
  - [ ] Known gap, after the pilot: the iOS app doesn't follow the system text size. Its type styles are fixed sizes, so text never grows at larger settings (nothing breaks). (Partly better by December 21: 242 of the app's files now have text that grows with the setting, but 818 still set a fixed size somewhere.)
  - [x] October 6, Android Release build (R8-shrunk, Android 16 emulator, homeowner): Place, Today, Pulse, a post, chat with sending, Home dashboard, creating and deleting a task, the menu and the wallet all work with no crash; TalkBack names the controls; text holds at the largest font (2×); cold start 1.3 s. Found: Pulse shows an empty feed until location or an area is chosen (L3), and the first-use card says "Two things" over one row (L1, iOS too). Both fixed: Pulse now says "Set an area to see local posts" and offers "Use my location" (PRs 1708 and 1718, rechecked on the October 7 Android Release build), and the heading counts its rows (PR 1700). PR 1719 also holds on Android: with the server frozen, the app opens on the saved account in about 6 s and recovers with Try again.
  - [x] October 6, iOS Release build (simulator, homeowner): cold start to a loaded Place in about 5 s; Today, Pulse, a post, chat with sending, Home tools, a task created and marked done, the menu, and the wallet behind the device passcode, with no crash. Release builds refuse a non-https API address and fall back to the production host, as intended. Found: with the server slow or failing, a signed-in launch waits about 100 s on the splash (L3). Fixed in PR 1719 and rechecked on the October 7 iOS Release build: with the server frozen, the app opens on the saved account after about 6 s, says "Couldn't load your place" once the requests time out, and recovers with Try again.
  - [x] October 7, iOS Release build signed in as a homeowner: every reachable route opened as an app link with no crash. (The morning run couldn't tell when an iOS "Open in Pantopus?" prompt held the links back; the afternoon re-run below checks that the links really open.)
  - [x] October 7, production web build: all 198 pages as a homeowner and as a new user with no crash or page error; the only two server errors came from the local database gateway resetting connections, not the app. Keyboard access unchanged; accessibility median 100 on the main pages.
  - [x] October 7 afternoon, release-candidate sweep on that day's master (iOS Release on the simulator, Android Release on an Android 16 emulator, both as a homeowner against a local backend; the production web build as a homeowner and a new user): every reachable route opened as an app link with no crash (Android 199, all opened; iOS 198, 98 of them confirmed by the app's own requests, the rest static pages or links the app deliberately ignores); all 199 web pages with no crash or server error; the 63 launch-cut web pages all redirect away; VoiceOver and TalkBack name every control on the four tabs; Android text holds at the largest size; iOS dark mode reads correctly; a task created and marked done on the Android Release build; Lighthouse accessibility 98–100 on the main web pages. Found and fixed: Today's Pulse offered "Need your gutters cleaned before the rain?" (a gig post) while open gigs is cut, a dead link on iOS (PR 1819, all three apps). The production-pointed builds use only `https://api.pantopus.com` and, while it's down, say "We couldn't look up addresses. Please try again." Not from this sweep: on iOS, a second person who picked Owner at an address that already has a Home couldn't start the claim (L2 found it); fixed on Android in PR 1818 and on iOS in PR 1826 (October 7), and PR 1836 adds iOS's notice when another claim is already pending.
  - [x] October 7 security re-check through the API as a stranger, a claimant and signed out (homes, chat, posts, profiles, Support Trains, mail, notifications): one access issue, a link-only household invitation could bring back a member the household removed (since PR 1725). Fix in PR 1743 with L2.
  - [x] Store screenshots taken October 7 with test data in Camas: 8 for iPhone (6.9-inch) and 5 for Android. You approved them on October 7 (section 2).
  - [x] October 8, speed on staging: My Homes and Today were slow there because they made database calls one after another (about 11 per Home for My Homes, 9 for Today, at about 60 ms each on staging). They now run them together: about 30% faster, with the same answers for every account checked (PRs 1845, 1846), and the web's My Homes keeps its list when you come back to the page instead of reloading it (PR 1850, L2).
  - [x] October 8, reliability and security. EPA's facilities service stopped answering all morning, and the Place screen of every newly added Home waited 8 seconds for it on each load; now a provider that times out is skipped for two minutes and its section says "Couldn't load this" at once, for NOAA's alerts on Today too (PR 1853). Dependency audit: no critical advisories; the API's form parser and the web's mail sanitizer were raised past their advisories (PR 1856). The seeder's Lambdas now log what each run did, so it's visible whether staging posts (PR 1858; takes effect with the next Lambda deploy).
  - [x] October 8, production web build on that morning's master, every page as a homeowner, a new user and, for the first time, a homeowner in private setup: no crash and no server error from the app. Found for the private-setup homeowner: "See what neighbors see" on Place opened a preview that said only a member of the home can see it, on all three apps; fixed in PR 1863 and checked on the web and the iOS simulator.
  - [x] October 8, Home screens at staging speed: Home detail, the Home dashboard and the household members list made their database calls one after another; they now run the independent ones together, about 0.4 s faster for Home detail, with identical answers for every role checked (PRs 1867, 1870).
  - [x] October 9, release-candidate sweep on that night's master: iOS Release on the simulator and Android Release on an emulator as a homeowner, the production web build as a homeowner, a new user and a pending owner. Every route opened as an app link with no crash (Android 199, iOS 198); all 199 web pages for each account with one crash: an old `/app/chat/new` link showed "Application error" since October 8 (fixed in PR 1967). The four tabs work on the iOS Release build; the October 8 Place-by-role and privacy-preview fixes work on Android (a household member sees no money signals; a pending owner's "See what neighbors see" opens). Also fixed: the address preview lost weather, air quality and alerts together when one source was slow, and said "Not available for your area yet" (PR 1962, checked on all three apps with the weather service made to hang); the web preview squeezed its cards into two narrow columns on desktop (PR 1964); Android's verify sheet promised Packages, a launch-cut feature, and differed from iOS and web (PR 1966). Also from the sweep: Today's "Open windows: Yes — until 5pm" at 6 PM described tomorrow's window (now "Tomorrow 7am–6pm", PR 1972); "Set up a Home" after saving an address opened Add Home empty on iOS and Android (it now starts with that address, PR 1969); the iOS release lanes would not have signed the home-screen widget inside the app (PR 1970, plus one more App ID in your store steps); and no environment has a Census API key, so "Homes here" and the preview's area facts are missing on staging (a free key, in FOUNDER.md; PR 1975).
  - [x] October 9, CI: master green through the night's merges; a flaky iOS test of the launch-cut Marketplace (a fixed 100 ms wait) now waits for its request, as PR 1958 did for Discover Businesses (PR 1971).
  - [x] October 9, security: no secrets or key files in the 208 commits merged since noon October 8; the cross-account API checks (homes, chat, posts, profiles, Support Trains, mail, notifications) give the same answers as on October 7.
  - [x] October 9, phone-width web: Place, Today, the Home dashboard, Mail, Messages and Nearby at 375 px on the production build, in light and dark: no page scrolls sideways. Fixed: in a conversation the floating "+" button sat on the Send button, so tapping Send opened quick actions; the floating Messages panel ran off the left edge of a phone and covered the page (phones keep the header's Messages icon and the Mail tab's badge); the floating buttons hid the end of the last row on every page; the Home dashboard's "Manage invitations" sat outside the page column; and the Today tab showed a Back arrow on the tab itself (PR 1978). L3 fixed the other findings: a post's actions and author line at that width, and Mail's "1 new item" for mail already read and archived (PRs 1979, 1980).
  - [x] October 9, web speed (Lighthouse on the production build, signed in as a homeowner): performance 71–76 on a desktop profile and 75–83 on a mobile profile for Place, Today, Nearby, Mail, the Home dashboard and Messages. Pages respond at once (at most 70 ms of blocking time) and on this Mac the main content appears in under a second; the slower simulated mobile times (4.5–7.7 s) come from each page loading its data after the app starts. Mail shifts slightly when the Mail Day banner appears.
  - [x] October 9, Place on iOS and Android: the dashboard no longer reads the whole Home record on every open just for the move-in date (place intelligence carries it now), which for a home in private setup was a refused request each time. On iOS the first-week card for a recent move ("Your first week at this address") had never appeared; it now shows and keeps its ticks. "Home tools" says "Tasks and tools for your household." to everyone, and the iOS Place loading placeholder fits the screen (PR 1982).
  - [x] October 9, accessibility: Android at the largest font size: Place, Today, Nearby and Mail read without overlap after one fix (the Today sky's "Hold and slide to see later" covered the "Feels like" line, PR 1986); the four tabs fit an iPhone SE.
  - [x] October 9, Release builds after the night's merges (master with PRs 1982 and 1986): Android Release (R8-shrunk) opened all 199 app links with no crash, and Today loads with that night's new wind fields in its data; iOS Release on the simulator opened all 197 app links with no crash, and Place (with the first-week card) and Today load.

## 4. The pilot

- [ ] Start with five households once one full journey works on the hosted backend and a scheduled reminder has reached a physical phone. Expand to 30 to 50 after two pickup weeks with no wrong or missed reminder. Eight weeks per household.
- [ ] Measure activation within seven days; reminders sent, acted on, completed and found helpful; discoveries; household follow-through; week-four and week-eight return counted as handling a responsibility, not opening the app; founder minutes per household; zero unconfirmed dates pushed as confirmed.
- [ ] Interview each household in weeks two and eight: "What did Pantopus help you notice or handle that would otherwise have slipped through?"
- [ ] Decide from the numbers what comes next from section 5.

## 4A. Crew Day by hand, beside the pilot

*2 finished: [see them](docs/next-steps/done.md#4a-crew-day-by-hand-beside-the-pilot).*

Phases 0 and 1 of the [Street Organizer launch plan](docs/product/street-organizer-design-2026-09-27.md#launch-plan). Founder-run, with no app build. Each gate must hold before the next step.

**Since October 22 this is the first money feature (section 0).** Households pay the crew's business invoice; Pantopus keeps its fee from the crew's payout. The crew call, crew terms, organizer guide, sign-up sheet, messages, pricing worksheet and day-of checklist are in the [Crew Day Kit](https://claude.ai/artifact/BfXLe9ThWTrFk92kR76Knz) (private).

- [ ] What a street day needs from households and crews, found by that check and written into the kit: a crew gets 10% only after you approve its document and it claims a founding slot in the iOS or Android app (15% otherwise); a crew can invoice only people it already knows, which for a new household means messaging its business page first. Updated January 1, 2027: both fixes that session proposed have been on master since October 22. Households find their invoices in a list, from the Wallet on the iPhone and Android and from the Wallet or Settings on the web ([#2591](https://github.com/WangPantopus/amber-lattice-4729/pull/2591)), and the server refuses an invoice to anyone the business doesn't know ([#2582](https://github.com/WangPantopus/amber-lattice-4729/pull/2582)). A business can refund an invoice itself ([#5686](https://github.com/WangPantopus/amber-lattice-4729/pull/5686), in production). This update came from reading the code; nobody ran the apps for it or compared the kit.
**The app runs a street day now: web, iPhone and Android (built December 26, in 3.0.0; #7466, #7509, #7517, #7523).** From your product brief of December 26: a crew opens a day in Business Mode (Orders, Crew Days) or fills what is left of one it already has; one link or a printed QR card goes round the street; each home gets its own price with no account, reserves with a card that is held 24 to 48 hours before and charged after the work, and has a private page and conversation. Rain, a gate nobody opened, extra work, problems and refunds are all handled there. The rules and the list every app is checked against are in [docs/product/crew-day](docs/product/crew-day/README.md). There is no switch: it shows nothing until a crew opens a day. The payment link below still works for a street you run by hand.

What it needs from you:

- [x] **Promote it** (in production with 3.0.0). Its search page is `/crew-day`; the next App Store and Play text can name Crew Day.
- [ ] **One real street day with a real card:** a hold, a charge, a small refund and the crew's payout. Everything was checked in Stripe's test mode only.
- [ ] **Know your part on the day:** pantopus.com/app/admin/crew-days lists days waiting for your yes (a crew whose documents you haven't verified), problems to answer by 5 PM the next business day, and streets asking with no crew named (since December 27 those go to the local businesses that do the work; the page says how many heard, and "No local crew does this yet" is yours to find one for). You can also set a day up for a verified crew, which approves it before anyone can open the link.
- [ ] **Decide: text messages.** The brief asks for a mobile number; nothing in Pantopus can send a text yet, so a guest gives an email address. A text provider costs money and needs its registration.
- [ ] **Later: let the iPhone app open invitations.** `IOS_CHECKOUT_LINKS` adds them with the checkout pages, once most people have the build that has Crew Day ([how](docs/persistent-login/ASSOCIATION-FILES.md)).

- [ ] **For each street day, make its payment link** on pantopus.com/app/admin/crew-days (added December 22; your account needs the admin role): type the crew's business username, then what a house gets, the price, the sales tax the crew collects if any, the street and day, and the last day to pay. Every house on the street pays that one link, with no account: it gives its house number and an email address for the receipt. Share the link, or print the card with its QR code. The crew is charged as for a customer Pantopus brought (15%, or 10% for a founding crew, card processing included) and is told the price and the rate when you make the link; a house that had already paid that crew counts as the crew's own customer. The page lists each house that paid and what Pantopus kept, and can stop the link. The crew must be verified, have its page published and its payouts set up; the page says what is missing. Not checked: a real card (there is no Stripe test key on the build machine), so pay one link yourself before the first street day.
- [ ] **Or, for a household with an account that gets an invoice, mark it first** on the same page: type the crew's business username, then the email address or username of the person the crew will invoice at each house. The crew's first invoice to each then carries the rate for a customer Pantopus brought (15%, or 10% for a founding crew, card processing included), and the crew sees it before sending. The household pays the same, and no longer has to message the crew's page first. Mark them before the crew sends a quote or an invoice: one already sent keeps the crew's own-customer rate until the crew takes it back. Have the crew send an invoice, not a payment link of its own, which always counts as its own customer, as does a household that has already paid that crew. The page then shows what each household paid and what Pantopus kept, for the street day log.
- [ ] The first street day on business invoices. Log homes, price, what Pantopus kept and your hours in the kit's street day log.

- [ ] Phase 0, now to mid-October: talk to five to eight local crews about route savings, per-home prices, weather rules and paying for postcards. Pick one or two exterior services.
- [ ] Gate 1: crews confirm the route savings and accept the rules for payment, cancellation, weather and problems.
- [ ] Phase 1, this fall: Crew Days on two or three streets in Camas or Washougal, growing toward the design's five to ten. Use crew-funded postcards with per-home codes and the tools chosen in section 0. Track founder minutes and cost per Crew Day.
- [ ] Gate 2: invitations convert into bookings, crews want more routes, problems are resolved within the promise, and each Crew Day earns money after all costs.
- [ ] Offer the app to Crew Day households after their job is done. They can join the pilot in section 4.
- [ ] On a street that completes a Crew Day, test one porch coffee with a resident host.

## 5. After the pilot's first read (designed, not scheduled)

*1 finished: [see them](docs/next-steps/done.md#5-after-the-pilots-first-read-designed-not-scheduled).*

- [ ] Web versions of everything in section 3.
- [ ] F7 home-screen widgets.
- [ ] F8 compare link, rotating headline and positioning line.
- [ ] F12 appeal windows computed from the owner's notice date, and radon kit links if a state program exists.
- [ ] F3 extras: member permission defaults for pickup, calendar and bills; bill-paid and calendar notifications; roster and invitation-list redesigns.
- [ ] F5 extras: lease, notice, insurance, warranty and dues dates; reminders for a saved place without a home.
- [ ] F2's full first-week checklist.
- [ ] F9 growth rows: referral rewards, tier rename, one Founding Neighbor name.
- [ ] Ledger "Next" ideas: city founding map, open-slots card, seasonal card, weekly email digest, address-change watches, home-file chat, draft-and-approve replies, home handover, national library, health and market sections, the density-lock change, saved-place snapshot columns, an audit of shipped screens against the September docs' checklist.
- [ ] Street Organizer Phase 2 software, only after Gate 2: plans, My plans, Nearby and Household inside existing surfaces, crew route tools, postcards with codes and the weekly digest. Its invitation pages are web, so it reopens the mobile-only decision.
- [ ] Support Train gift funds (off since October 6, PR 1624; the routes exist and are untested). First decide who receives the money (the recipient, the organizer, or Pantopus holding it), whether it waits until the Train ends, any platform fee, what happens when the recipient has no account, and whether organizers see anonymous amounts ([audit](docs/support-train-payments-audit.md)). Recommended order: first let the organizer add an outside fundraiser link (no money passes through Pantopus); in-app gifts through Stripe only after those decisions, with the same test-card checks as invoices.
- [ ] Porchlight stays an option: at most a by-hand trial with five families after the pilot.
- [ ] The Pantopus Agent, in four stages, each only after the one before passes its gate ([product design](docs/product/pantopus-agent-product-design-2026-10-04.md), [system design](docs/product/pantopus-agent-system-design-2026-10-04.md)). On October 20 the AI assistant section below took over Stage 1 and parts of Stages 3 and 4, in three phases; the people layer (Stage 2) and selling stay as designed here:
  - [ ] Stage 1, Know: one box on the Today tab answering from what Pantopus already knows, with sources, and tasks and reminders after one tap. In the pilot area first.
  - [ ] Stage 2, Ask people: questions routed to people who opted in to help, built once together with the Street Organizer's small asks.
  - [ ] Stage 3, Act for you: quotes, bookings and selling with approval, once marketplace and open gigs return. This is also the paid household assistant ("take this off my plate").
  - [ ] Stage 4, Anywhere: groups and topics with "Catch me up", visiting mode, translation, then other countries.

## 6. Dropped, parked or shelved

- Dropped: F6 (just-moved ticks on the account and the voter step), F11 (the keeper) and, on October 26, F10 (photograph your mail): Mail comes only from digital senders (section 0).
- Parked: the address QR inbox; the one-page notification settings redesign. (The stylized home picture and the Place tab left this list on October 14; see section 0.)
- Parked: a feed of permits, land-use cases, sales and assessment changes near an address. It needs the per-city adapters listed under Not now; it can return as the Street Organizer's civic facts and as Pulse content.
- Shelved until October 6, then revived by the founder for the November 3 general election: the election feature (see the Ballot section). The 2027 local-election work it was shelved for stays parked ([build guide](docs/ballot-build-guide-2026-09-23.md), [review](docs/ballot-product-review-2026-09-23.md) and the design canvas kept).
- Creator network and Places: ten conversations first (five hobbyist photographers or hikers, five creators), then decide in late November.

## 7. Documentation

*2 finished: [see them](docs/next-steps/done.md#7-documentation).*

- [ ] Wedge v2 page: add a v3 note; fix "Clark County sits in Zone 2", the "permanent 0% marketplace fee" line and "Android batches later"; record the decisions in section 13.
- [ ] The five September source docs, per the design review: rewrite the nationwide doc's entry section as a change over `/start`; shrink P1 to the smaller first slice; fix appendix A.7's stale citations; mark the v1 brief's navigation retired in the design index; narrow the places doc to libraries and parks with two records; add a true cold-start example to the prototype.
- [ ] Ballot guide: fold the reviewer's twelve amendments into the body; correct the canvas lines the code can't support. The feature was revived on October 6, so this is due before the guide is used as a specification again; the [implementation plan](docs/ballot-implementation-plan-2026-09-24.md) is the working document meanwhile.
- [ ] Add Places and Creator sections to the idea ledger.
- [ ] Claude Design pack: stop drawing and fixing cut features; finish fix passes only for the pilot screens listed in section 12 of the brief.
- [ ] Decide whether strategy documents belong on a public repository.
- [ ] Founder review of the Pantopus Agent designs; record each answer in the product design's Open decisions table.
## Not now (decided)

Bill paying by an assistant · generic shopping and deals · any navigation relabel (except the five-tab Pulse change approved October 13) · the source-discovery engine and new owner-scoped tables · a news feed against Nextdoor (Pulse is the calm, ending alternative approved October 13) · Recent conditions and Moment posts (Share posts approved for Pulse October 13) · photoreal 3D homes · per-city permit adapters · nationwide paid acquisition before the pilot.

## Ballot (added September 24)

*8 finished: [see them](docs/next-steps/done.md#ballot-added-september-24).*

> **Status (October 6, founder decision):** Ballot is needed on the web app and on iOS and Android for the November 3 general election ("should have been built already"). For Ballot this supersedes the October 3 lines that shelve the election feature until 2027 ([section 6](#6-dropped-parked-or-shelved), the [build guide](docs/ballot-build-guide-2026-09-23.md)) and make new builds mobile only (the [pilot brief](docs/mobile-pilot-build-brief-2026-10-03.md)). Oregon's registration deadline is October 13, so it is urgent. The pre-launch review of PR #429 found defects on all three platforms and in the data; they are repaired on the branch ([plan §10.6](docs/ballot-implementation-plan-2026-09-24.md#106-pre-launch-repairs--october-6-2026)). The code is behind `ballot_p0`. It was off at merge; on October 10 the founder asked for it to be on as normal app behavior, so migration `20261010094000_ballot_p0_on.sql` sets `enabled_globally` (it takes effect where that migration is applied; the release checks in plan §10.7 are still open). "Sections 2–3 above" below means the text before October 3. Review findings and the master merge: [plan §10.5](docs/ballot-implementation-plan-2026-09-24.md#105-master-integration-and-review--october-6-2026). On October 8 the branch was rebased onto master, checked on the web, an iOS simulator and an Android emulator, and repaired where master's newer code met it (guests and service providers get no Ballot card; the stale limit holds during a provider cooldown): [plan §10.7](docs/ballot-implementation-plan-2026-09-24.md#107-rebase-onto-master-and-verification--october-8-2026).

Plan: [docs/ballot-implementation-plan-2026-09-24.md](docs/ballot-implementation-plan-2026-09-24.md). Visual source: the [Ballot canvas](https://claude.ai/artifact/KCuXBiAYYaX13gpoqUCdmq). P0 is the October edition of sections 2–3 above (voter-registration headline, election dates, voter step), not a parallel track. Everything stays behind `ballot_p0`, which is off.

- [ ] Founder approves the "Proposed, September 24" canvas boards and the pilot (plan §11).
- [ ] P0 iOS and Android: the same card, view and Today card. PR CI (run 1518) compiled both and passed their unit, snapshot, simulator and emulator tests. Simulator and emulator pass on October 8 (plan §10.7): the card, the governments view, the Today card and its link, the Civic row and Oregon's timeline. Physical phones and the Hawaii and Utah days remain.
- [ ] Live results, Step 2 (results section, every race on your ballot, 30-second refresh, opt-in "new count"
  notification) waits for your go-ahead. Step 3: Utah's live numbers are in production (November 3). Nevada's results
  site blocks automated reads, so Nevada keeps its results link. Other states and a national data contract wait.
- [ ] Release checks: a person opens every source and link, now for eight states (plan §5.1.1 lists what to confirm first, and §10.6 lists the two Mountain-time assumptions and Vermont's date); real addresses in each supported state and one links-only state through the real API; device passes.
- [ ] Next states, if wanted: the largest in-person states (Texas, Florida, New York, Pennsylvania and others). They need one more wording pattern ("polls close at 7 p.m.") but no app changes.
- [ ] P0.5: one reminder opt-in (at most three per election) and the share card, once the push copy is approved.
- [ ] P1 only if Washington voterInfo coverage checks out against official sample ballots.

## Nearby Plans (added October 13)

*12 finished: [see them](docs/next-steps/done.md#nearby-plans-added-october-13).*

Decided October 12 (section 0) and built by three founder-started sessions: backend and web, iOS, Android. Both flags, `plans` and `plans_playdates`, started off. The October 20 founder decision enables both through migration `20261020082000_plans_on`; deployment is tracked below.

- [ ] Check the game list again before February 14, 2027, so the 14-day window stays full, and weekly until then for NFL and NBA times that change.
- [ ] Verify the production experience on physical phones: after reopening, check the five-tab bar and all five plan kinds, host a plan, ask from another account and approve it, check the playdate restrictions, the Android release map and push delivery. Local iOS simulator and Android emulator checks passed for the five tabs, all five kinds and relaunch persistence; the web playdate preview kept its kind-and-city-only privacy. An additional local Android Release startup check was stopped when the Mac ran critically low on memory and disk space; it is not recorded as passed. Signed-in production flag reads and the physical-phone journey are not yet verified. The Android release environment has `MAPS_API_KEY` configured (October 16), but that alone does not verify the rendered map. Staging was not changed during this production release.
- [ ] Plans invitations (decided October 31; section 0): the server and migration `20261031190000_plan_invites` ([PR 3073](https://github.com/WangPantopus/skinny-pantopus/pull/3073)), the web share page and unsubscribe page ([PR 3074](https://github.com/WangPantopus/skinny-pantopus/pull/3074)), iPhone ([PR 3075](https://github.com/WangPantopus/skinny-pantopus/pull/3075)) and Android ([PR 3076](https://github.com/WangPantopus/skinny-pantopus/pull/3076)), checked on the web, a simulator and an emulator against a local stack. Deploy Backend applies the migration; the invite screens reach phones with the next store builds. Left for you: from a real plan, invite your own email address and check the email arrives (not in spam), its button opens the plan, and "Don't send me invitations" works; then try the "I'm in" and "Can't make it" push buttons on physical phones. (In the stores since the 2.1 builds and on in production. Only your test is left.)
- [ ] Finish web parity with the iPhone Plans tab. Verify free and paid plans in both host/guest directions on hosted staging with synthetic accounts and Stripe test payments. The staging map comparison passed in stage 2. [Stage 4 handoff and four outstanding journeys](docs/product/plans-holidays/10-web-stage-4-handoff.md)

## Pulse (added October 13)

*4 finished: [see them](docs/next-steps/done.md#pulse-added-october-13).*

Decided October 13 (section 0). The [build kit](docs/product/pulse-build/README.md) has the spec, the API and data contract, the delivery plan, the verification kit and one brief per stream. Six sessions work in parallel: PB backend and data, PI iOS, PA Android, PS safety and composer checks, PC channels and public web, PV verification and release. Each keeps its status in `docs/product/pulse-build/status/`; PV keeps the [board](docs/product/pulse-build/status/BOARD.md). There is no flag: slices merge in the order the kit sets, and you choose when to deploy (backend, then web, then app builds) and cut builds.

**Paused October 15 (section 0):** the redesign is behind the launch-cut key `pulse_redesign`, off for launch, and the apps ship the October 13 Pulse. The three running streams (PB, PI, PA) stop after their switch PRs and leave their open PRs as drafts. Everything below resumes after launch.

- [ ] R1 (about weeks 1–3): rule cleanups, tolerant decoding, the five tabs, topics, areas and labels with server-enforced audience, the Pulse page, lifecycle. Progress on master at the end of October 14, from the streams' [status files](docs/product/pulse-build/status/):
  - [x] Rule cleanups (S1: server PR 2259, iOS 2266, Android 2271), tolerant decoding (S2: iOS 2263, Android 2265), the five tabs (S3: iOS 2291, Android 2293) and topics (S4: server 2264, iOS 2295, Android 2300) are merged (the five tabs and topic chips are behind `pulse_redesign` since the October 15 pause). The web composer fix is in [PR 2429](https://github.com/WangPantopus/skinny-pantopus/pull/2429) (open): it offers the resident Heads-up kinds the server accepts, with posting/editing checked in a real local browser. The same PR records the broader [web audit](docs/web-browser-audit-2026-10-17.md).
  - [ ] Areas, labels and walls (S5): the server side so far is merged: one read check for profile post lists, business mentions and pinned posts (PRs 2268, 2270, 2276), adult attestation (2269), the three approved towns with areas taken from verified homes (2278, 2306, 2307), and verified-home audiences on the old feed reads and on notifications (2309). Still to do: distance text and label limits on the server, and the labels, area pill and adult confirmation in both apps.
  - [ ] The Pulse page (S6): its contract is merged (PRs 2298, 2310) and the backend feed is next. The iOS and Android pages were drafts (PRs 2308, 2303) waiting for it; the iOS page merged on October 15, behind `pulse_redesign`.
  - [ ] Lifecycle (S7): the server (PRs 2273, 2274, 2275) and iOS (2299) are merged; Android was a draft (PR 2302) and merged on October 15, behind `pulse_redesign`.
  - [x] Also merged: held and removed posts and replies reach only their author, the server half of the moderation baseline (S11: PRs 2290 and 2301, and 2305 for Plans); no replies or notices across a block (2277, 2281); the old Place feed and map read at most 100 miles around their point (2287); on Android, reopening after the system stopped the app returns where the person was (2296); on iOS, a refused comment shows the server's reason (2297).
  - [ ] Pulse's own release checks haven't started. The safety (PS) and verification (PV) streams have nothing on master, the [board](docs/product/pulse-build/status/BOARD.md) still says "not started" for every slice, and the kit's release-candidate sweep (two-account privacy matrix, every push and link route) hasn't run. L4's release rechecks in section 3 cover launch, app links, offline start and screen-reader names, not Pulse's privacy rules.
- [ ] R2 (about weeks 3–6): composer and checks, conversations, following and controls, moderation baseline.
- [ ] R3 (about weeks 6–10): Known, Upcoming, Right now, search, digests, the plans bridge.
- [ ] R4 (about weeks 10–15): public web and guest browsing (after the moderation baseline and your confirmation of moderator cover), place pages and streets, business and official accounts, text channel and reply-by-email (after your provider accounts), transparency.
- [ ] R5 (about weeks 11–18): what the design requires that the first plan missed: sign-up by emailed code at the moment of posting, recurring plans and co-hosts (wireframe 5's "Repeats"), Support Train from a conversation, merging duplicate conversations and the emergency hold, a second home for reading, pinned sources, the extra metric.
- [ ] You, when the time comes: confirm moderator cover; the published rules and law-enforcement policy, read by counsel; the Anthropic key on hosted environments for the composer checks; outage-data, SMS and inbound-email accounts (texting registration can take weeks, so start early); legal review and NCMEC reporting setup; officials invited and verified; approval of the seeded Known content; store listing updates for user-generated content; deploys; first-town acceptance rounds with 8 to 10 people.

## AI assistant (added October 20)

*25 finished: [see them](docs/next-steps/done.md#ai-assistant-added-october-20).*

Decided October 20 (section 0) from the [AI expansion proposal](https://claude.ai/artifact/DkyRkpcQ1bLL4ETb3DjqQ5). The contract the backend, iOS and Android sessions build against is [docs/product/ai-assistant-phase1-contract-2026-10-20.md](docs/product/ai-assistant-phase1-contract-2026-10-20.md). The server sends the new cards only to app builds that ask for them, so released apps and the web keep working while the apps catch up.

- [ ] Yours, from a finished item: read the `AI chat turn` lines on staging and production for the real answer times, then say if buttons under most answers are too many and if you want lookup answers to stream (["Faster answers"](docs/next-steps/done.md#ai-assistant-added-october-20)).
- [ ] Phase 2, first wave, follow-ups found in the checks: "Fewer like this" goes away once a card is used or expires (iOS and Android); iOS keeps a PDF the server refused queued, and a failed reply loses the words and files (Android: [#2569](https://github.com/WangPantopus/skinny-pantopus/pull/2569)); the app guide offers card tools to 2.0.1 builds; the appliance card can add the same item twice; the web plan page calls its host an invitee; a card's done state lives on one phone until phase 3 keeps it on the server.
- [ ] Phase 2, chats (after your privacy step): catch-up for chats, plan chats and Support Train chats, reply drafts, chat to task, "what's waiting on me" and warning signs on first messages from strangers.
- [ ] Phase 3, still yours:
  - Done: the privacy policy and data inventory for phase 3 (what Pantopus remembers, check-backs, standing rules, Siri and the notification buttons). You said yes and [#3147](https://github.com/WangPantopus/skinny-pantopus/pull/3147) merged on November 7; pantopus.com/privacy says "Last updated: November 2026". When `plans_sports` turns on, add the games and team follows the assistant can read to its "What it looks up" list.
  - "New here, handled" waits: it needs storage per home, which needs your approval.
  - Answering guests in the plan chat waits for your privacy step.
  - When you want Gemini on Android, applying to Google's AppFunctions early access is yours (contract section 11).
- [ ] Later, when their flags turn on: selling, buying, negotiating within limits and hiring, as the proposal describes.
- [ ] Yours: the privacy page's section 5 (pantopus.com/privacy) now says the assistant looks up Mail, chats, Moments and the Wallet when asked, that a chat is read only when a participant asks about it, and that the other person's messages are part of what is read. Read it on staging before promoting dev to master. The Anthropic retention confirmation noted there is still open. (That text is live on pantopus.com/privacy, read December 21. Only the retention confirmation is left.)
## Lost pet alerts (added October 21)

Decided October 21 (section 0) from the [design page](https://claude.ai/artifact/Jcd3FHddeyXRKjE2sXPdZW). The contract the lanes build against is [docs/product/lost-pet-alerts-contract-2026-10-21.md](docs/product/lost-pet-alerts-contract-2026-10-21.md). Everything is behind the `pet_alerts` flag, which starts off; a backend merge releases to production with its migration and changes nothing visible.

**Paused October 21, before any build:** you want features that make money first. No lane was started and nothing below is built. To resume, start the four lanes in contract section 10 (design, backend and web, iOS, Android) from the contract, after rebasing on master.

- [ ] Detailed screens on a design canvas built on the Pantopus design system (lane PD), for your review.
- [ ] Backend and web, PR 1: the tables, the flag, creating an alert, the push to people nearby with caps and quiet hours, the reach count, the public endpoint, the web pet page and the printable flyer (lane PB).
- [ ] Backend and web, PR 2: sightings with and without an account, the household's and neighbors' views, "Keep an eye out", ending and extending, the lifecycle and 30-day cleanup, the notifications and the "Lost pets near me" switch (lane PB).
- [ ] Backend, PR 3: the photo check and photo matching, behind `PET_ALERT_PHOTO_AI`, off on hosted environments until your privacy step (lane PB).
- [ ] iOS (lane PI) and Android (lane PA): reporting, the owner's and neighbors' pages, the pinned Nearby card, matches, "home", links and settings; merged after PB's PR 2.
- [ ] The end-to-end check in contract section 11 across the web, iOS and Android.
- [ ] Yours: the privacy step before the photo features run hosted; turning `pet_alerts` on in staging, then for the pilot households, then everyone; store builds; a check on physical phones.
- [ ] Later (decision D11): the pets list from `household_extras`, with "Report missing" on each pet.

## Mail (added October 28)

*9 finished: [see them](docs/next-steps/done.md#mail-added-october-28).*

Decided October 26–27 (section 0). Four sessions (server, iPhone, Android, web) built receiving in parallel on October 27–28, from the [design direction](docs/product/mail-tab-design-direction-2026-10-27.md), the [drawings](https://claude.ai/artifact/Ur16TKZKJM71GEG3eMsXRR) and the [build plan](https://claude.ai/artifact/XNh4cVxnDrS3jMdYW1NPV3) (both private). Receiving is behind `mailbox`, enabled in production at the founder’s direction on November 6. The production API and worker, production web, and iOS 2.0.9 (89) in TestFlight now carry it. The founder subsequently enabled the full Mailbox on November 6: `mailbox`, `mail_extras` and `holiday_cards`, including sending and Christmas cards. See the full-release row below.

- [ ] Two small differences are left, each a small change if you want it. A letter opened on a phone is marked read without the time it was opened, so the web's envelope trail says "Opened" with no time. iPhone shows the first-day welcome for any unopened welcome letter; Android shows it only on the day the letter came or the day after.
- [ ] Not checked: physical phones, real push delivery, Mail switched on in staging, a bill paid with a live card, receipt from the hosted morning job, and screen reader speech.
- [ ] Remaining store rollout and staging checks (production receiving is on as of November 6). How to set each key is in the [flags doc](docs/launch-scope-flags-2026-10-01.md#switching-a-feature-back-on); `MailEnabled` is in [P8](docs/release/prod-config-checklist.md#p8-production-scheduled-jobs-approved-launch-groups-active-october-21).
  - [x] Store builds can carry launch keys ([#2952](https://github.com/WangPantopus/skinny-pantopus/pull/2952), your go on October 28). Both store workflows read the GitHub Actions variable `PANTOPUS_LAUNCH_FEATURES`. Unset, builds are exactly as before; a key the apps don't know fails the build, and each build's log lists the keys it carries.
  - [ ] Staging. Recheck its current deployed revision and migrations before a Mail-enabled end-to-end check; the older October 15 deployment note is superseded. Then add `mailbox` to the staging server's `LAUNCH_FEATURES` and the staging web's `NEXT_PUBLIC_LAUNCH_FEATURES` (the web needs a redeploy, since the key is built in), set `MailEnabled=true` on the staging seeder stack, and install staging app builds with `PANTOPUS_LAUNCH_FEATURES=mailbox` in the `.env.staging` they are built from. On your phones, check a morning delivery, its notice and a bill paid in test mode.
  - [x] Production store builds, November 6: iOS 2.0.9 (89) carried receiving only; iOS 2.0.10 (90), Android 2.0.11 (30) and both 2.0.12 builds carry `mailbox,mail_extras,holiday_cards`, from the `PANTOPUS_LAUNCH_FEATURES` Actions variable on `ios-release` and `android-release`. Every store build cut while the variable is set carries Mail, so clear it if you need a build without Mail. The release itself is the row above.
  - [x] November 6: production server/web flags and `MailEnabled=true` are active; P8 and `samconfig.toml` record the state. Public store release remains above. The server doesn't check which app build a person has, so people on an older iPhone build get the morning notice with no Mail tab to open it in; older Android builds drop it.

## Christmas cards (added October 30)

*20 finished: [see them](docs/next-steps/done.md#christmas-cards-added-october-30).*

Decided October 30 (section 0). Christmas cards are built behind `holiday_cards`, which needs `mailbox` on too. The founder enabled both for production and the new iOS release on November 6; the full Mailbox row above records deployment status. With both keys on:
- **The way in.** At the top of their own Mail, people get "Send a Christmas card".
- **Five screens.**
  1. Who it's for: a person found by name, or an email address.
  2. Pick a card: 89 pictures in eight collections (below).
  3. Write on the back: a note of up to 300 letters.
  4. Seal it for the day: with the morning mail, sealed until Christmas, or on Christmas morning.
  5. Look it over: exactly what the other person will get. For a person, that's their Mailbox on the day it comes, the sealed notice if it's sealed, the card sliding out of its envelope, and its back. By email, it's the email, the page its link opens, and the card once they join. "Seal and send" is only here.
- **One card a day.** A card can be taken back until the carrier's 7 a.m. pickup, which frees the day.
- **Sent.** A Sent drawer in Mail lists the cards you sent, newest first. Cards still waiting for the 7 a.m. pickup come first, where you can take them back, then the rest by the day you sent them, each saying where it is now. Sent never says whether a card was opened. A card's page shows the card with your note and its trail. While a card waits for the pickup, the mailbox's flag is up. Sent needs only `mailbox`; the flag and everything about sending need `holiday_cards` too.
- **Receiving.** The card comes as a red envelope. A sealed one stays shut, with its seal and the days left, until 7 a.m. on December 25 where the other person lives. Opening it slides the card out; turning it over shows the note.
- **Christmas morning.** The 7 a.m. mail notice also counts the sealed cards that open that morning.

- [x] 22 more cards in Christmas with Jesus Christ, asked for on November 21 (add the new pictures "each with its verse"; "please make sure to preserve their quality do not reduce image quality"; "for every single verse you put on, please make sure to have the Book name, chapter and verse number on, and the whole verse content, do not cut any content off"; then 22 cards, built from the files as they are). Numbered 68 to 89, after the nine nativity cards, from Luke 2:11 to Matthew 28:18–20. A server and website change; how each picture was made is in [pictures.md](docs/product/christmas-card-table/pictures.md#pictures-6889-christmas-with-jesus-christ-from-the-manger-to-galilee-november-21-2026). (Done November 22: in production with [#4640](https://github.com/WangPantopus/amber-lattice-4729/pull/4640), and all 22 are on its card list.)
  - **The verses.** Every word checked against the King James text the nativity cards use (Project Gutenberg). Each card carries its book, chapter and verse under the picture and the whole verse or passage in the picture and in "Read the verse". John 20:18 reads "the Lord", as you gave it.
  - **Quality.** Each card's picture is kept at full quality (about 624 KB, against 386 KB for the nativity cards); the paintings are trimmed, never shrunk.
  - **"Pick a card".** The six longest passages show their reference under the card instead of the whole passage, so no card there gets smaller; the passage is read on the picture and in "Read the verse".
  - **Shipping.** The website pictures first ([#4577](https://github.com/WangPantopus/skinny-pantopus/pull/4577)), then the server ([#4578](https://github.com/WangPantopus/skinny-pantopus/pull/4578)), both into `dev` (staging); production when you promote `dev`. The cards need no app update to be sent and read; [#4585](https://github.com/WangPantopus/skinny-pantopus/pull/4585) (iPhone) and [#4586](https://github.com/WangPantopus/skinny-pantopus/pull/4586) (Android) make the next app builds open 68–89 on the candlelit table with the star stamp, as 59–67, and print a passage's reference in the serif on Android. [#4583](https://github.com/WangPantopus/skinny-pantopus/pull/4583) keeps a card's share Video choice hidden until its film is in storage, and lets the upload send only new films.
  - The check (November 21, against a local backend and database, made-up people, apps built from `dev`): iPhone → web (Matthew 28:18–20), web → Android (John 3:16, with Nicodemus) and Android → iPhone (Matthew 14:30–31), each opened with its whole passage, note, "Read the verse" and enlarging, and still there after a relaunch and a reload. All 22 verses read whole on an iPhone 16e, the smallest phone the simulators run; "Pick a card" on a 360-wide Android phone keeps every card the size it is today. All 22 card pages show their verse and link preview.
  - [ ] **Yours:** put the 22 share films into each server's storage once it runs these releases (staging first, then production), from this Mac: `scripts/deploy/upload-card-videos.sh ec2-user@<host> <backend container> ~/pantopus-plans/jesus-cards-notes/card-videos` (with #4583; it shows a dry run and asks first). Until then those cards share as pictures only. (Checked December 21: that folder is not on this Mac. Run it on the Mac that made the films, or have a session film them again first with `frontend/apps/web/scripts/film-card-videos.cjs`.)
  - [ ] Not checked: hosted staging and production, real phones, store builds, screen readers speaking aloud, slow real networks.
  - [x] **Yours:** the iPhone and Android apps already in the stores open 68–89 on the everyday table (snow, an ordinary stamp) and Android writes a passage's reference in the handwriting, until you ship the next iPhone and Android builds with #4585 and #4586. (Done: both 2.1.5 builds, November 22, and later.)
- [ ] Not checked: real email delivery, pushes on real phones, physical phones, store review, Release builds with `holiday_cards`, screen readers speaking aloud, pictures loading over a slow or metered phone connection, and a card sent end to end on staging or production. Cards are on in production since November 6, where the Christmas card page has only been opened (the Mail section's full configuration row).
- [ ] Yours, to finish cards. How to set each key is in the [flags doc](docs/launch-scope-flags-2026-10-01.md#switching-a-feature-back-on).
  - [x] November 6: `holiday_cards` is on, with `mailbox` and `mail_extras`, on the production server and web and in `PANTOPUS_LAUNCH_FEATURES` on `ios-release` and `android-release`. The Mail section's full configuration row has the details.
  - [x] Release the apps: iOS 2.0.10 (90) and Android 2.0.11 (30) carry cards, and releasing them is the Mail section's public store release row. Someone on an older app that has Mail sees a card as a plain letter; a sealed one says it opens on Christmas morning and stays shut. (Done by November 22, with the Mail section's release row.)
  - [ ] If you want ESV verses instead of the King James ones on The First Christmas: ask Crossway for written permission (crossway.org/permissions, then ESV Bible, then the online form). Greeting cards need it, and each card would carry their copyright notice.
  - [ ] After December 31 sending closes by itself and the "Send a Christmas card" row hides itself. You can take `holiday_cards` off again in January; cards people received stay in their Mail, still shown as cards.

**The card on the table (added November 6).** Built November 6–7 behind `card_table`, which is off, from [the design folder](docs/product/christmas-card-table/README.md): one session for the server and web, one for the iPhone and the Duo, and one for Android. With the key on, on all three apps:
- **Full screen, on a table.** Opening a card hides the app's bars. The red envelope with its gold wax seal lies on a cloth whose colour suits the picture, in window light that moves as the phone tilts. People turn the envelope over, lift the flap and pull the card out by hand, or use the buttons. A swipe turns the card over to the note.
- **Sealed cards** stay shut until 7 a.m. on Christmas morning, showing the seal and the days left.
- **The iPhone Duo:** the card is a folded card, with the picture on the left page, the note on the right and the crease on the hinge. It opens with the phone and keeps its place through every fold and turn.
- **Mail:** the card row in the Mailbox uses the new paper at the same size. Look it over gains "Open it the way they will", and a card's page in Sent gains "See it the way they did".
- **Share:** Story, Post and link-preview pictures, then Instagram, Facebook, email, Copy link and Save. The note and the name stay off unless "Show the note" is on, and then only the first name shows. An address never shows. A sealed card shares only its sealed envelope.
- **Send by link,** a third choice on "Who it's for". One link is for one person: the first to open it keeps the card and joins to read it. It counts as that day's card, can be taken back until it's opened, and lapses after 90 days. Sent shows each state, with Copy link again.
- **Public card pages** (`/cards`, and one page per picture): people arriving from a shared link see the card and "Send this card to someone". Sign-ups from them credit the person who shared it.
- [ ] Not checked: physical phones and real tilt sensors (simulators and an emulator only), felt haptics, Low Power Mode, Android 8 and 9, real Instagram and Facebook posting, a real mail composer or email delivery, Facebook's and iMessage's real link previews, search engines on the hosted site, and anything on staging or production.
- [ ] Yours. How to set a key is in the [flags doc](docs/launch-scope-flags-2026-10-01.md#switching-a-feature-back-on).
  - [ ] Look over [all 49 pictures with their table colours](docs/product/christmas-card-table/reference/all-49-pictures-with-table-colours.jpg). Changing one is a small server and web update.
  - [x] Switch it on: `card_table` on the production server and worker and on Vercel together, then in `PANTOPUS_LAUNCH_FEATURES` on `ios-release` and `android-release`, then cut and release the store builds. With the key on, `/cards` and the picture pages are public and search engines can find them. (Done by November 14: on in production and in both apps' release settings, and pantopus.com/cards is public.)
  - [ ] Optional, any time: a free Meta app ID (developers.facebook.com) in the iOS build setting `PANTOPUS_META_APP_ID` makes Instagram Story one tap. Until then it opens the share sheet with the picture.
  - [x] Worth a thought, not needed: cards by email keep today's limits (3 new addresses a week, the same address once in 30 days). Links have only the one-card-a-day limit. (Changed November 15 with digital stamps on: see "one card to many people by email" above.)
- [ ] After the store release, not before (agents): add `/cards/*` to `apple-app-site-association` and Android's link filters, so a shared card link opens the app. Older apps would open a page they don't know. (The store release has happened, so this can be built now. On December 21 neither file had `/cards` yet.)

**Help me write it (added November 11).** Behind `card_note_help`, which is off. The server and the web came first; progress here.

- [ ] Founder: the privacy policy's section 5 now names card notes; it still waits on the Anthropic retention confirmation noted there.
- [ ] Not verified anywhere: production, real phones, screen readers speaking aloud.

**The page a card's link opens (added November 16).** You asked for more sign-ups from cards, and decided that the page may now show the card's front before the person joins: the stock picture the sender picked, never the note, signature, photo or voice.

- [ ] The phones' Look it over still draws the link's page as the shut envelope for every card (iOS `CardTableLinkPagePicture` and `HolidayCardLinkPagePicture`, Android `LinkPageOnTable` and `LinkPagePicture`): they need to draw `link_page.front` when it's there, and "Email me a code" in place of Sign in / Create a free account.

## The travelling card (added November 21)

*4 finished: [see them](docs/next-steps/done.md#the-travelling-card-added-november-21).*

Approved by you on November 21 (the plan and its six decisions are in [docs/product/travelling-card-2026-11-21](docs/product/travelling-card-2026-11-21/README.md)). Whoever receives a Christmas card can pass the same card on, free, with a note of their own, to up to two people. The envelope collects a postmark in every town, a public page (`/cards/journey/<id>`) shows the journey on a US map with towns and dates only, and everyone who held the card hears when it reaches a town. It is behind one new server-only switch, `card_travel`, which needs `mailbox`, `holiday_cards` and `card_table`.

- [ ] **Yours: try it on staging.** Send a card with "Let it travel" on (the staging apps need builds made from `dev` for the phone parts), pass it on, and open its journey page.
- [ ] Not checked: physical phones and real pushes, real email delivery of a pass-on, Facebook's and iMessage's real link previews of a journey page, and anything on production.

## Card shelves and cards 90–105 (added November 21)

*6 finished: [see them](docs/next-steps/done.md#card-shelves-and-cards-90105-added-november-21).*

Approved by you on November 21 (the design is [docs/product/card-shelves-2026-11-21](docs/product/card-shelves-2026-11-21/README.md)). "Pick a card" on the web, the iPhone and Android, and pantopus.com/cards show one large card from each collection first, then every collection as a shelf of its cards, each collection with its own page, the cards drawn big. Sixteen new cards (90–105) and a ninth collection, Christmas in the City, came in at the same time, and the collections run in your order, Christmas with Jesus Christ first. The layout is behind one server-only switch, `card_shelves`; the new cards and the order are not behind any switch.

- [ ] **Yours: try it on staging.** "Pick a card" on the staging website and staging.pantopus.com/cards; the phone parts need builds made from `dev`.
- [ ] **Yours: upload the 16 share films** to each server's storage once it runs these releases (staging first, then production), from this Mac: `scripts/deploy/upload-card-videos.sh ec2-user@<host> <backend container> ~/pantopus-plans/card-shelves-notes/card-videos`. Until then those cards share as pictures only. (Checked December 21: that folder is not on this Mac. Run it on the Mac that made the films, or have a session film them again first with `frontend/apps/web/scripts/film-card-videos.cjs`.)
- [ ] Not checked: real Safari on an iPhone or a Mac (only WebKit through a test browser), a screen reader speaking, a signed-in send on staging (we have no staging account), physical phones, and anything on production.
- [ ] Not checked yet: the apps as they are in the stores today (2.1.4) have not been run against the new list. Their code was read and should ignore the new fields; the iPhone and Android sessions' run of those store builds against it is still owed.

## Mail and card design (added November 11)

*7 finished: [see them](docs/next-steps/done.md#mail-and-card-design-added-november-11).*

The founder approved the [design plan](docs/product/mail-cards-design-plan-2026-11-09.md) and its eight decisions on
November 9, Part 11 (sharing) on November 10, and the photo-and-voice drawings on November 10. Built in four waves by
Opus 5.5 sessions under one coordinator; the written three-app check of each wave, with every PR, is in
[mail-cards-build-checks-2026-11-11.md](docs/product/mail-cards-build-checks-2026-11-11.md).

- [ ] Later: the public uploads bucket (`pantopus-uploads` on Supabase) still serves `chat/` and `ownership-evidence/`
  files to anyone with the link (founder: not now).
- [ ] Founder: someone with an admin account works the web Reports page; "Report this card" sends cards there.
- [ ] Not verified anywhere: real phones (taps felt, sounds heard, real microphones, a real store purchase) and screen
  readers speaking aloud.

## Profiles (added November 1)

*4 finished: [see them](docs/next-steps/done.md#profiles-added-november-1).*

Decided November 1 (section 0). Four sessions built it in parallel on November 1, one each for the server, iPhone, Android and web, from the drawings and the build plan. There is no on/off key. The server is in production and the web has the new profiles now; phones get them with the next store builds.

- **Someone else's profile.** The header, then one button for where you stand: Connect, Requested, Accept or Connected. The Connect sheet takes an optional note, which arrives in their notification, or lets you just follow their posts.
  - "You and Rowan" shows up to two lines of common ground: a plan you're both in, a Support Train you both help with, people you both know, or skills you share.
  - Then up to three prompts, up to three pinned posts, and Posts and About.
  - About adds "Around the neighborhood": the Support Trains they helped, the plans they hosted, and how often neighbors marked their posts helpful.
  - A brand-new neighbor's profile says "Jordan just joined", with Say hi.
- **Your own profile.** The same page, with Edit profile and Preview as on the first screen. Preview shows exactly what each audience gets: anyone with the link, neighbors, or your connections. Anyone with the link sees no posts ("Posts are for neighbors").
- **The editor.** It has two parts, "Neighbors see this" and "Only you see this", with a preview card that updates as you type. The name and photo neighbors see moved into it from Privacy. Prompts and pins are edited here too.

- [ ] Follow-ups, separate from this build:
  - Done November 2: a plan's post showed its time 8 hours off on the event card on all three apps (Rowan's 9 AM walk read 5:00 PM); each app now reads a plan's post in the viewer's zone ([#3129](https://github.com/WangPantopus/skinny-pantopus/pull/3129), [#3130](https://github.com/WangPantopus/skinny-pantopus/pull/3130), [#3131](https://github.com/WangPantopus/skinny-pantopus/pull/3131), [#3132](https://github.com/WangPantopus/skinny-pantopus/pull/3132)). Its menu now offers Open plan instead of Edit and Delete ([#3144](https://github.com/WangPantopus/skinny-pantopus/pull/3144); Nearby Plans above).
  - Done November 2 (you approved one set of names): a Pulse post's one reaction is named by its kind, the same on web, iPhone and Android: **Going** on events ("2 going"), **Celebrate** on wins ("4 celebrated"), **Helpful** on every other kind ("3 helpful"). The card, the post page, pinned cards, My posts and the author's notice ("Ben is going to your event") all use it; the always-zero extra counts and the post page's unsaved emoji are gone. About's "Neighbors marked … helpful" now counts only Helpful marks, and never marks on posts written for a business or as a persona ([#3125](https://github.com/WangPantopus/skinny-pantopus/pull/3125), [#3126](https://github.com/WangPantopus/skinny-pantopus/pull/3126), [#3128](https://github.com/WangPantopus/skinny-pantopus/pull/3128), [#3133](https://github.com/WangPantopus/skinny-pantopus/pull/3133), [#3134](https://github.com/WangPantopus/skinny-pantopus/pull/3134)). The server and web are live; the phones show the new names from their next store builds.
  - November 7 (your request): Pulse posts take an emoji instead of Helpful and Celebrate: 👍 ❤️ 😂 😮 😢 🙏 🎉, one per person, switched or taken back with a tap. The card shows the top emoji and how many people reacted ("👍❤️😂 6"), the post page shows each emoji's count, and pinned cards and My posts say "6 reactions". The author's notice reads "Ben reacted ❤️ to your post". Events keep Going. One new column on the existing likes table, no new table; older store builds keep working and show the total ([#3692](https://github.com/WangPantopus/skinny-pantopus/pull/3692)). Who reacted with which emoji isn't built.
  - [ ] Yours: About's "Neighbors marked … helpful" line still says helpful, though Helpful is gone. Reword it (for example "Neighbors reacted to Rowan's posts 12 times"), or leave it. (Since November 21 it reads "Others marked …" on all three apps, and still says helpful.)
  - At 200% text on a phone, the web app's top bar runs about 35 px past the screen edge; the profile itself wraps.
  - At Android's font scale 2.0, the two-letter initials on Pulse cards overflow their circle in every feed.
- [ ] Not checked: physical phones, production with real accounts, store builds, and screen readers speaking aloud (their reading order and labels were checked instead).

## Saved (added December 24)

You asked on December 24 that everything a person saves has a place to find it again, in the right category and newest first, and that it opens from Record on their own profile.

- [x] One list on the web, iPhone and Android ([#6995](https://github.com/WangPantopus/amber-lattice-4729/pull/6995), [#7003](https://github.com/WangPantopus/amber-lattice-4729/pull/7003), [#7019](https://github.com/WangPantopus/amber-lattice-4729/pull/7019), [#7017](https://github.com/WangPantopus/amber-lattice-4729/pull/7017)): posts, plans, tasks, items, businesses, offers, places, the field guide and searches. It has a count for each kind, "Find in Saved", and Undo when something is taken off. Only the person sees it.
- [x] Save was missing on a plan's page and is there now. Saving a task or an item says "Saved." with View. "Offer saved" in Earn, which kept nothing before, now keeps the offer.
- [x] One product or service of a business can be saved from its page (you said yes to the new table on December 24): [#7138](https://github.com/WangPantopus/amber-lattice-4729/pull/7138), [#7141](https://github.com/WangPantopus/amber-lattice-4729/pull/7141), [#7142](https://github.com/WangPantopus/amber-lattice-4729/pull/7142) and the iPhone's. Saved lists them under "Products & services", and one opens the business's page at that item.
- [x] "Save this search" for Marketplace items (you said yes on December 25): [#7170](https://github.com/WangPantopus/amber-lattice-4729/pull/7170), [#7171](https://github.com/WangPantopus/amber-lattice-4729/pull/7171), [#7173](https://github.com/WangPantopus/amber-lattice-4729/pull/7173) and [#7174](https://github.com/WangPantopus/amber-lattice-4729/pull/7174). A person picks how far to look, 2 to 100 miles around their chosen area, and whether to be told of new items. Only items inside that distance send an alert, never one's own or one from somebody blocked. It opens from Saved just as it was saved, on every app.
- [x] "Save this search" on the web's Tasks page too, as in the iPhone and Android apps (you said yes on December 25): [#7256](https://github.com/WangPantopus/amber-lattice-4729/pull/7256).
- [x] A task search no longer tells a person of tasks from somebody they blocked, or who blocked them, as item searches already did (you said yes on December 25).
- [x] How far away a task is, on its list and in alerts, is worked out from the approximate place its poster chose to show, as for Support Trains (you said yes on December 25). It can differ from the real distance by up to half a mile.
- [ ] Not checked: physical phones, the hosted staging app, and a household coupon from a real mail campaign.

## Home Money Check (added November 9)

*9 finished: [see them](docs/next-steps/done.md#home-money-check-added-november-9).*

Tells a verified homeowner whether their home costs more than it should, from records Pantopus holds. The plan is the [build plan](https://claude.ai/artifact/YB4JHYrY5WzjyQSxZfx5gU): five steps, the founder's own steps and the sizing of the other four moves.

**Measured on live releases:** Clark County, WA: 156,087 houses, 64% get a comparison, 19% of those above similar homes. Dallas County, TX: 561,002 houses, 85%, 23% above. Alachua County, FL: 71,134 houses, 62%, 18% above.

**The Washington rule (measured December 21 on Clark County's December 15 file).**

- The county's Board of Equalization [tells owners not to use other assessed values](https://clark.wa.gov/internal-services/board-equalization); recent sales or an appraisal are the best evidence.
- Of the 18,936 houses the county values above similar homes, 16% find three usable sales on their own street and 85% find them in their county neighborhood. A usable sale is within a year of January 1, for one home alone, at a price near the home's value, and not marked by the county as other than market value (it marks about one last sale in five).
- For only 5,191 of them (27%) did those sales point to a lower value. Since December 26 the packet asks for much stronger evidence than that: see Tax appeal below.

**Yours to do.**

- [ ] In Washington, wait for the change above to be in production before switching on either the comparison or the packet. The wording in production until then tells owners that similar homes valued lower are a usual reason to appeal, which is wrong there.
- [ ] Switch it on for a county, staging first: `gh workflow run property-index.yml -f action=similar-homes -f county=53011 -f mode=live -f target=staging`, then `-f target=production`. `-f mode=off` takes it away within about a minute. (Staging is on: 69 counties on November 26. Production is still off, read December 21.)
- [ ] Show the locked line and the card to about twenty homeowners who have never heard of Pantopus before the packet is built (the plan's test).
- [ ] Switch the packet on for a county only after the lawyer's read and the store-rule check below, because it takes real money at once: `gh workflow run property-index.yml -f action=appeal-packet -f county=53011 -f mode=live -f target=staging` (53011 is Clark County, WA, the only one that is ready). It shows only where similar homes are on too. Not Dallas (48113): its packet is the older, thinner one.
- [ ] Don't switch the packet on for Clark County (53011) until two things are true: the worksheet and the property index change (Tax appeal, below) are in production, and the county's weekly file has been read once since then. Without that no home is offered a packet, so an early switch sells nothing. No other Washington county can sell one: their worksheets and sales aren't read.
- [x] The Washington PDF shows sale prices, with the sold homes' addresses (December 26, see Tax appeal below).
- [ ] Decide whether someone may buy the packet without proving they own the home. Today only a confirmed owner can.
- [ ] Choose the first county and the month. The packet is about the value in the county's file. Clark County mails most notices in June and Texas protests are usually due May 15, so in winter the page says the date has passed and sells nothing, unless an owner's own notice gives a later one.
- [ ] Know before you switch the packet on: real Stripe payments are already on in production (configured October 26, section 0), so the packet is sold for a real $29 from the moment a county goes on the `appeal_packet` list in production. There is no separate payments step. The live webhook already sends the three events the packet uses (`checkout.session.completed`, `charge.refunded`, `charge.dispute.created`, per the release checklist's P11 list). A server without a live key (staging, a test rig) says "The packet is not on sale yet. It will cost $29." unless it sets `APPEAL_PACKET_SANDBOX=true`, which sells it for test money.
- [x] Apple's and Google's current rules on an app linking to a page that sells a digital item: read December 26, see Tax appeal below.
- [ ] Have a lawyer read the card's and the packet's wording, and say whether a refund rule should be printed. Every word is in `backend/services/appealPacket.js`.
- [ ] Choose an insurance quote partner. The insurance check is built and names no insurer and no partner; a "get quotes" link waits for this.

**Tax appeal (added December 26).** You asked for a button people see at once, a page that works from start to finish, and a purchase that gives people their value.

- [x] "Tax appeal" is in the side menu and on Place, on the web, iPhone and Android, with "See if you could save on your property tax" beside it. It opens one page that is of use in every county: when to file in 27 states from their own pages (Clark County's 60 days too), what the county has on file, and exemptions. Since December 27 (your decision) a packet that can be bought comes first on it, and the free steps are one line that opens our guide. Where a county is switched on, it says how the value compares with what that state's boards count.
- [x] The $29 packet is sold only while its value can still be questioned. After the state's date an owner can type the later date on their own notice; otherwise the page says when the next date is. This replaces "the app doesn't check this" above.
- [x] What somebody bought stays theirs: the PDF is kept as it was sold, through the county's next file and with the county switched off. A second payment for the same packet goes back to the card by itself.
- [x] The stores' rules, read December 26: Apple allows a link to a payment page in US apps without asking first ([3.1.1(a)](https://developer.apple.com/app-store/review/guidelines/)), so the iPhone app opens Stripe's page in the browser and comes back. Google asks you to enroll in its [external content links program](https://support.google.com/googleplay/android-developer/answer/16470497), show its screen first and report each sale, with a fee. So the Android app has everything but the button to buy, and a packet bought on the web or an iPhone downloads there.
- [x] The packet is now the county's own worksheet, filled in (built December 26). For Clark County: the three closest sales beside the home on the 16 lines of its Comparable Property Sales Worksheet, in its order, each with street address, account number, date, price and features, and how it differs. Then what they come to for a home that size and where each is better or worse, a statement to copy, the petition item by item, the steps, links to the official forms, the next closest sales and how all were chosen. View, waterfront and a remodel aren't in the county's file and are left for the owner. No dollar adjustments are made up. A packet bought earlier still prints as it was.
- [x] It is sold only on strong evidence: each of the three closest sales has to be lower than the county's value. The rule, the test on 15,994 homes that sold and the counts are in [when the packet may be sold](docs/product/appeal-packet-evidence.md). The rule before it was only a little better than chance (30% of the homes it picked sold below the county's value, beside 19% of all). The new one: 63%.
- [x] It goes by sales alone (your decision, December 26). A home no longer has to be valued above its street as well, which Washington's boards don't count. In Clark County that makes about 545 homes it could be offered to (366 with only the sales known by June), instead of 127. The free page serves everyone else.
- [x] The yearly notification in Washington goes by sales too (your yes, December 26): once a year, to the owners whose sales are strong enough for the packet, and never after November 30, when hardly anybody there can still file. It opens Tax appeal. Other states' goes by the street as before. An iPhone or Android app from before Tax appeal can't open that page from the notice.
- [ ] Before June: promote the property index change ([#7513](https://github.com/WangPantopus/amber-lattice-4729/pull/7513)) to `master`. The weekly Clark build (Wednesdays) has to run once after that, or no home there is offered a packet.
- [ ] The packet stays off in every county until you switch it on. For Clark County the next date is around June, when the notices go out.
- [ ] Once that is built and checked, the packet goes on for $29, county by county (your plan, December 26). The switch is yours: the command is above.
- [ ] Dallas can't sell in its own season yet: we read the district's certified values, which come after July, while protests are due May 15. In spring our file still has last year's value, so the page rightly refuses. It does publish them: "Mail 1 Appraisal Notice Data" on its [data page](https://www.dallascad.org/dataproducts.aspx) had 736,332 accounts' notice values on March 30, 2026. Clark County is the realistic first one; its file has "the latest certified values" (the county's page). The file of August 18, 2026 had the 2026 values, so the September notices are covered; for the June ones it isn't known, and the weekly build's log now says which year's values the file has.
- [x] Decided December 26: the packet's PDF shows the sold homes' street addresses, as the county's worksheet asks (this replaces the November 10 rule for sold homes; never an owner's name, and never on a screen), and there are no refunds after paying. The page and Stripe's payment page say so before anybody pays. Paying twice for the same packet by mistake still gives the second payment back.
- [ ] A Texas packet, not built because it isn't small. It needs: the spring notice values read into the index and called proposed; similar homes matched on condition, size, age, garage and pool as in Washington, not by street alone; Form 50-132 item by item and a statement; and an answer from the lawyer on adjustments. Texas's own guide says an unequal-value case rests on "a reasonable number of comparable properties appropriately adjusted", and we don't make adjustments up.
- [ ] Yours, with the lawyer: whether to show a savings range where the county's file has the tax bill (Clark County's does, Dallas's doesn't). Today nothing states a saving.
- [ ] Yours: decide whether to enroll in Google's program (Play Console → Monetization settings → External content links). Selling on Android needs that and a small app change after it.
- [ ] Yours: one real $29 purchase and refund on your own home once a county is on. Only a stand-in for Stripe was used here.
- [ ] Yours: the lawyer's read now covers `backend/services/taxAppeal.js` and `backend/services/appealWorksheet.js` too: the worksheet, the statement and the steps.

**Not built yet.**

- [ ] A Today card: set aside on November 10. The apps accept only the Today kinds they know, so it needs iPhone and Android code and store builds; the yearly notice already tells the owner.

## Background backlog

*3 finished: [see them](docs/next-steps/done.md#background-backlog).*

The September acceptance backlog ([REMAINING_WORK](docs/REMAINING_WORK_2026-09-11.md)) is background; its row IDs are handy names, not a process. The launch streams verify their areas end to end, and L4 runs the final release-candidate sweep on iOS, Android and the web before the pilot.

- [ ] Old pull requests: 17 still point at `master`. Three hold fixes worth having, and a session has been redoing them on `dev` since December 21: [#3724](https://github.com/WangPantopus/amber-lattice-4729/pull/3724) (an endorsement whose category starts with a capital), [#3821](https://github.com/WangPantopus/amber-lattice-4729/pull/3821) (an invoice reads paid only once the server says so) and [#2334](https://github.com/WangPantopus/amber-lattice-4729/pull/2334) (old Hub links). The others are drafts, parked work or documents: say which to keep, and the rest can be closed.

## Replacing ATTOM, Smarty and Lob (added November 6)

*1 finished: [see them](docs/next-steps/done.md#replacing-attom-smarty-and-lob-added-november-6).*

The plan, decisions and status are in [docs/research/provider-replacement/](docs/research/provider-replacement/README.md). Builders keep going without asking; the steps below are yours and hold nothing up, except that county data stays off screens until each county's switch is on.

- [ ] ATTOM and Clark County: your steps, in order, are on your private list, outside Git.
- [ ] Send the public-records letters and pay fees of $500 or less ([requests](docs/research/provider-replacement/public-records-requests.md)).
- [x] `ADDRESS_POSTAL_PROVIDER=google` in staging and production, with the Google keys already there (December 24).
- [ ] PostGrid test account and the written questions to PostGrid and Lob; the real-mail pilot ([pilot](docs/research/provider-replacement/mail-pilot.md)).

## Moment heights (added November 12)

*3 finished: [see them](docs/next-steps/done.md#moment-heights-added-november-12).*

A Moment can say how high above sea level it was posted, and the map shows it. The handoff, the 22 design boards, the build plan and the rules for not breaking the released apps are in [docs/product/moment-heights/HANDOFF.md](docs/product/moment-heights/HANDOFF.md).

- [ ] Your answers to the open questions in the handoff's section 10 (the name "The Climb", a dark map after sunset on Android, a table for personal bests).
- [ ] Retake, the year picture and tonight's sky are designs only. Nothing about them is approved to build.

## Tab order, ways into a Christmas card, and the first screen without an address (added November 13)

*6 finished: [see them](docs/next-steps/done.md#tab-order-ways-into-a-christmas-card-and-the-first-screen-without-an-address-added-november-13).*

Decided November 13 (section 0). Built the same night by one builder per platform from one written spec, checked by each builder in the real app against a local backend, then checked again by the coordinator in a browser, the iPhone simulator and the Android emulator. All of it is on `dev`; nothing is on `master`.

- Where the platforms differ from the drawings: a one-to-one chat has no "…" menu on any platform, so "Send a Christmas card" is in the chat's details; the stamps line uses each app's existing words ("3 free cards") and prints no end date, because unused stamps stay; on the web the address box is on the start page, so the Sun card and the new sentence are there, and the web Sun card has no moon; a brand-new Android account's Mail says "Your mail comes each morning", so it gets the invitation from its second day.
- [ ] Not checked anywhere: real phones (real GPS, Face ID or a screen lock on Android, pushes), the hosted staging and production sites, the iPhone Duo layout, screen readers speaking aloud, Location Services switched off for the whole phone, and a real 7 a.m. delivery (test cards were delivered by hand in the local database).
- [ ] Known and left: on phone-width web the floating "+" button sits over the right end of the countdown's button; logging out of the web clears the browser's storage, so a card still sealed until Christmas opens again after signing back in; if a link arrives after a waiting card has already opened, the link opens over the card.
- [ ] Yours to decide, open since November 11: a card to someone new outside the daily limit (Part 11.8), and whether Mail should ask "who's holding the phone" before the card flow.

## Around you (added November 14)

*15 finished: [see them](docs/next-steps/done.md#around-you-added-november-14).*

Decided November 14 (section 0). Built that day and checked in a browser, the iPhone simulator and the Android emulator against a local backend and database, with the project's own fetcher run once against the live feeds (301 real items for Clark County and Portland metro).

- Left out on purpose: local sports (the regions' sports sources are mostly league-wide feeds and team searches; a memorabilia listing and a trade elsewhere came up in the check). They still feed the Pulse Sports lane.
- The time under a headline is when Pantopus first saw the story (the fetcher runs every two hours), not the outlet's publishing time, which the list does not keep.
- A word list keeps crime, obituaries and party politics off the page (the fetcher's own, plus a second pass on the server). A charged story can still get through as the outlet's own headline.
- [ ] Not checked anywhere: the hosted staging and production sites, real phones, a real iPhone Duo (its layouts were checked on Apple's Duo simulator, below), a screen reader speaking aloud, and an area whose only region was made automatically when a home was added.
- Left for other work, seen on the open Duo and the same in Pulse: the post page's own "Post options" menu opens beside the page instead of at its button, and the "Repost with your words" composer runs the screen's whole width. Seen on iPhone and Android, not changed: the same curator post is labelled "Announce" on its card and "Local update" on its page. On the web, a quoted Around you post whose first picture is dead still says "Image unavailable" in the small quoted card.
- The sections keep their names (Headlines, Events, Around town, This season, On this day), and the seasonal tip and "On this day" are posts too. "die" joined the word list (a "woman, 2 sons die" headline had got through and would now collect reactions).
- [ ] Not checked anywhere for the posts: the hosted staging site, real phones, a real iPhone Duo, a screen reader speaking aloud.

## Around you: the everywhere layer (added November 24)

*4 finished: [see them](docs/next-steps/done.md#around-you-the-everywhere-layer-added-november-24).*

Decided November 24: you asked what a person in a place with few users would see (Miami; Leavenworth, WA) and chose "the everywhere layer" first. Built in three pull requests into `dev`, each checked against a local backend and database with the live feeds, then in a browser, on the iPhone simulator and on the Android emulator (two accounts reacting and replying, a relaunch). Server and web admin only: no app code changed and no store build is needed. The fourth, sources found for a new county and a page to review them, was built beside them.

- What it gives on a calm day is little: these feeds speak when something happens. On November 24 a Leavenworth address showed the chamber's events or, without them, the On watch card; Miami showed four Florida road projects and no Google rows; an address beside the White Oak Flat fire in Virginia showed it with its acres, containment and distance.
- [ ] Not checked anywhere: the hosted staging and production sites, staging's Anthropic key, the seeder Lambda in AWS (its fetcher was run by hand on a local database), real phones, KGW's and OregonLive's paywalls (they refuse automated readers, so they are not marked), Washington's road closures and pass conditions (below).
- The seeder's own feed reader does not check for private addresses; an approved feed is read by it as any hand-added feed is. Giving the seeder the same guard needs a change under `pantopus-seeder/` and your `sam deploy`.
- [ ] Yours:
  1. Washington's road code: at https://wsdot.wa.gov/traffic/api/ enter an email; the state sends a free access code for closures and mountain pass conditions. Tell the design session when you have it: the value goes in the hosted staging and production environments as `WSDOT_ACCESS_CODE`, and a small follow-up reads it.
  2. Promote `dev` to `master` when staging's Around you looks right. (Done November 25: [#4897](https://github.com/WangPantopus/amber-lattice-4729/pull/4897).)
  3. Production only, if new counties should get their own sources there: set `AROUND_YOU_SOURCE_FINDER=1` on the production backend, and make sure the backend's Anthropic key has credit. Nothing shows until someone approves a proposed source on `/app/admin/sources`.
  4. Later, not in this build: local emergency alerts through FEMA need a signed agreement with FEMA.

## Around you: topics, scrolling back and replies (added November 24)

*7 finished: [see them](docs/next-steps/done.md#around-you-topics-scrolling-back-and-replies-added-november-24).*

Asked November 24: make Around you "so much better, for users to interact with each other": good sources, topics ("Sports, politics, economy, parents, kids, etc."), keep scrolling "as long as there are available ones", and a better React and Reply. Before this the page showed at most 8 headlines, each for 48 hours after the fetcher last saw it (a weekly paper's for a week), and nothing older could be reached.

- Not checked: the iPhone Duo two-page layout, a screen reader speaking aloud, physical phones, staging and production.
- [ ] Yours to decide (nothing waits on these; each is one small change):
  - The topic names and the set. They are the server's, in `backend/services/aroundYou/topics.js`.
  - Politics. "Government" keeps the word lists that drop party politics. Say so if you want party-labelled local election stories let in.
  - Whether the thread notice should also be a push, as it is now, or only show in the app's notification list.
  - More sources for Portland and other places: propose them on `/app/admin/sources` (the source finder), or name outlets and I add them.

## Around you Magazine and Story Reader (added December 2)

*8 finished: [see them](docs/next-steps/done.md#around-you-magazine-and-story-reader-added-december-2).*

Asked December 2: build the approved redesign of Today › Around you (the locked spec, the 9-PR plan and the approved design) on the server, the web, iPhone, iPhone Duo, every iPad and Android. "Do not create any switches", every pull request into `feature/around-you-redesign`, which goes to `dev` only when you say so. Built December 2–3 by five sessions under a coordinator, with hand-offs at 80% context. How it works, settings, costs and the release runbook: [docs/product/around-you-magazine/README.md](docs/product/around-you-magazine/README.md).

- Not checked: hosted staging and production, physical phones, how the real Claude model writes (the rig used a stand-in), universal links (they need the hosted files), a full screen-reader pass with speech, Android's calendar form (the emulator has no Google account), and two homes or a guest's view on One Today. Worth one look on a real foldable: the Pixel Fold emulator showed the side
  menu open after an unfold, only in runs where the emulator itself was not responding.
- [ ] Yours, to release:
  1. Say when `feature/around-you-redesign` goes into `dev`. First I rename its three migrations to sort after `dev`'s newest (`dev` has `20261203011500` now), then open one pull request, merged as a merge commit on green. (Done December 3: [#5692](https://github.com/WangPantopus/amber-lattice-4729/pull/5692) and [#5707](https://github.com/WangPantopus/amber-lattice-4729/pull/5707). In production since December 4.)
  2. On staging, check Around you, Story Reader, `/news` and the admin page as in the README's checklist, and the real model's briefs and costs after a day.
  3. Deploy the seeder Lambda after the backend (`sam deploy`). It brings real publish times, every outlet kept, the calm editorial filter, no more Google News rows, and quake epicenters. (Still to do: the last deploy written down is December 1, before this merged.)
  4. Production settings: `AROUND_YOU_SOURCE_FINDER` (with `AROUND_YOU_SOURCE_FINDER_RUNS_PER_DAY`, default 100 new counties a day at about $0.05–$0.20 each), `AROUND_YOU_BRIEF_DAILY_TOKEN_CAP` and an Anthropic spend limit.
  5. Before release, check production for an account named `news` (now reserved). (It has been in production since December 4, so check now if nobody has.)
  6. New store builds of the iPhone and Android apps. The iPhone build adds a calendar permission line: "Pantopus adds the local events and deadlines you choose to your calendar. It never reads your calendar." (Cut: iPhone 2.2.1, Android 2.2.2 and both 2.3.0 builds have it.)
- [ ] Yours to decide (nothing waits on these; details in the README's §11):
  - Mapbox pins: temporary vs permanent geocoding for stored pins.
  - Directories: permission or exports from INN, LION Publishers, 6AM City and Axios Local, and CPB's station list.
  - Hawaii: a written agreement with the State of Hawaii (all `hawaii.gov` sites); permission from Honolulu Civil Beat and from CalMatters.
  - Keys: `WSDOT_ACCESS_CODE` (free), and an NPS key if park alerts are wanted.
  - GDELT's bulk datasets, or keep GDELT as a best-effort backstop.
  - The Camas Public Library calendar's robots.txt.
  - Copy you may want reworded: the homepage and `/today` lines ("Local news briefs, every source linked" / "Mute crime, politics or sports in one tap").
  - Public story pages show the photo from tablet width up and the masthead on phones (the coordinator's choice; yours to overrule).

## Pulse reposts and repost with your words (added November 15)

*5 finished: [see them](docs/next-steps/done.md#pulse-reposts-and-repost-with-your-words-added-november-15).*

Decided November 14 (section 0). Built November 14 and 15 and checked in a browser, on an iPhone simulator and on an Android emulator against a local backend and database, with three test accounts acting on each other's posts across the three apps.

- Found and fixed on the way: the phones' composer asked a quote for a headline; the iPhone chooser floated over the tab bar (it now points at ↻); the Android repost toast ran under the compose button (it now wraps).
- "Posts 5" on your own web profile counts your reposts, while "See all 4 posts" under it counts the posts you wrote (it opens My posts).
- [ ] Not checked anywhere: the hosted staging and production sites, real phones, the iPhone Duo layout, a screen reader speaking aloud, tablets.
## Plans for the holidays (added November 15)

*17 finished: [see them](docs/next-steps/done.md#plans-for-the-holidays-added-november-15).*

Decided November 15 (section 0). Design, contract and build plan: [docs/product/plans-holidays](docs/product/plans-holidays/README.md); what was handed over and how the build ran: [the hand-off](docs/product/plans-holidays/09-handoff.md). **Where it stands on November 17: everything discussed and designed is built and on `dev`** on the server, the web, the iPhone and Android: the people track (answers without an account, the open link, the bring list, occasions), the business track (deals, paying for a spot with the group price, the bill at the place with tips, the tip afterwards) and the six extras (the same people again, chip in, find a date, the gift exchange, photos afterwards, one person pays for the group). Each piece was checked by its own session in the real app from both people's sides, after a relaunch and with its switch off; the two phones were then checked together on the people track, on the business track in the payment company's test mode with the payout, and on each of the six extras; every money amount in the payments document and the extras' "Done when" was seen to the cent on a test setup. The items below say, piece by piece, what was seen and what was not. Every switch is off except guests answering in a browser on staging; staging's server has all of it since 6:47 AM Pacific on November 17 (`dev` 96a1c994da), untried there; production has none of it. Nothing here was checked on a physical phone or with real money. **What only you can do is the list at the end of this section.**

- Found by that check and decided by the designer on November 16 (say if you want it differently): an occasion's form started "Room for" at 6, so the first "Let in" met a full plan, and neither app's Change screen had a room row, so a host could not raise it after posting. Now an occasion fills in its room (12, or 20 for a holiday party and New Year's Eve), and the Change screen of a private plan gets "Room for" and "Kids welcome". On Android the page of someone who is in showed no tag; it will, as on the iPhone. Built so far: the occasion's room, on the server, on `dev` ([#4227](https://github.com/WangPantopus/skinny-pantopus/pull/4227), November 16; on a local backend, raising the room to 100 saved and lowering it below the people already in was refused with "5 people are in, so spots can't go below that."). The Change screen's two rows are on the iPhone, on `dev` ([#4236](https://github.com/WangPantopus/skinny-pantopus/pull/4236), November 16): its session saw on a simulator the stepper stop at the people already in, the server's sentence when it would go lower, the new room and "Kids welcome" kept after a relaunch and read on the guest's card, and a public plan unchanged. The same on Android, on `dev` ([#4292](https://github.com/WangPantopus/skinny-pantopus/pull/4292), November 16): its session saw on an emulator against a local backend the stepper held at the people already in; the room raised with "Kids welcome" on, saved, and a waitlisted guest let in; the server's sentence "5 people are in, so spots can't go below that." when it would go lower; a full plan raised to 6 and the person from the link then accepted; the new room and "Kids welcome" kept after a relaunch; the occasion's tag ("Friendsgiving") on the page of a person who is in; "Thanksgiving dinner" starting at room for 12 and a holiday party at 20; with guests answering in a browser switched off, the Change screen as today; a business's plan unchanged. Not checked: the Change screen of a public plan a person posted (none on that setup), a physical phone.
- Not checked by it: the store builds (the open link and the emailed link tapped in Messages should end on the browser page; a store build can't run in the simulator, and on the local stack every link is `127.0.0.1`), real push on an iPhone (pushes were put on the simulator; Android's came through Firebase), hosted staging and email delivery.
- [ ] Your check on staging. Staging has all of this since the evening of November 15 (Pacific). Guests answering in a browser is turned on there, for everyone on staging, since 8:28 PM Pacific on November 15 at your word (`plans_guest_answers`; changed through the staging server with the backend's own switch function; nothing else was changed, and production was not touched). In your staging app, host a private plan at your home, invite your own email address, answer in a browser, and see "Check your email", then a "You're in" email whose link shows the address. To turn it off again, or to turn it on in production after the promotion to master, run in that project's SQL editor: `update public."FeatureFlag" set enabled_globally = false, updated_at = now() where flag_name = 'plans_guest_answers';` (`true` to turn on). The apps in the stores today already send email and text invitations, so this part needs no store release. The bring list (`plans_bring_list`) and occasions (`plans_occasions`) are still off on staging: they need the new phone builds before there is anything to try.
- [ ] Not checked anywhere: the hosted staging site, hosted email delivery, Safari on a real iPhone (Directions, Add to calendar), real push on either phone (the notices were put on the simulator by hand from the server's own notice rows), physical phones, a screen reader speaking aloud.
- [ ] Yours, a one-minute look: in the live Stripe dashboard, open a recent card payment and see whether "Fee" shows an amount (about 2.9% plus 30 cents) or $0. The test account reports $0 on every charge. Where a business pays the card fee (its own guests, bills, tips), the build uses the reported fee when there is one and otherwise 2.9% plus 30 cents; if live also shows $0, that standard rate is what a business pays unless you want another rule.
- [ ] Yours before any paid step is switched on for real people ([build plan, section 3](docs/product/plans-holidays/04-build-plan.md#3-the-business-track-and-its-gates)): the by-hand trial with two or three local businesses, the lawyer's read of the terms, a re-read of both stores' payment rules, the accountant's answer on Washington sales tax, and one real payment end to end on staging. Building does not wait for these; switching on does. The accountant's or the lawyer's answer may change the bill at the place after it is built.
- **Only you** (the whole list in one place; the building is finished and none of this was waited for):
  - **Look and say what you want changed.** Boards 24 to 31, the extras, which you had not seen when they were built. And the calls the designer made while it was built, each marked "settled" or "decided" in [08-extras.md](docs/product/plans-holidays/08-extras.md), [07-screens-business.md](docs/product/plans-holidays/07-screens-business.md) and [the contract](docs/product/plans-holidays/03-build-contract.md): the sentences ("Paid $18.00 · $4.00 back", "Nobody new was invited.", "When {Host} picks a time you ticked, {Host} lets you in.", "Couldn't check your spot. Try again."), that an invitation names no date while a date is being picked, that a guest without an account who doesn't fit becomes a Maybe, that the host may join the gift exchange, that "{7} of {12} paid" counts answers, and that a group purchase settles the same whatever its switch says. A change of words is one small server change; the apps draw what the server sends.
  - **Three things that are not built and wait for your word:** a named group kept between plans (it needs a new table); whether starting from the "Gift exchange" occasion should switch the gift exchange on by itself (today the host switches it on in the form); and letting a host move a posted plan to "My place" from the Change screen (the server already holds guests for the host's yes when a plan moves to a home; neither app offers the move for a plan posted at a public place). Also not built, by the design's own decision: "Two for one" as a deal, and a screen for the business statement.
  - **On staging.** Your check of guests answering in a browser (it is on there since November 15; the steps are above). Anything else needs a staging build of each phone from `dev` and its switch turned on in staging's database (the line above gives the statement; the switches are `plans_bring_list`, `plans_occasions`, `plans_deals`, `plans_paid`, `plans_pay_here`, `plans_same_people`, `plans_chip_in`, `plans_find_date`, `plans_gift_exchange`, `plans_photos`, `plans_group_pay`). Staging's web site may lag: its host refused new deployments on November 17 for having too many that day.
  - **Before any paid step is switched on for real people** ([build plan, section 3](docs/product/plans-holidays/04-build-plan.md#3-the-business-track-and-its-gates)): the by-hand trial with two or three local businesses; the lawyer's read of the terms; a re-read of both stores' payment rules; the accountant's answer on Washington sales tax; the one-minute look at "Fee" in the live Stripe dashboard (above); whether a card statement can name the business; and one real payment end to end on staging, with the payment company's call-back, Apple Pay and Google Pay on a real phone. None of those was or could be checked by a session.
  - **Before photos is switched on anywhere:** that environment needs private storage and the picture check's key; then add one picture and see the real check pass it. Every check so far used a stand-in.
  - **Switches that depend on a phone build.** An app tells the server it can draw the extras from the first extras build on, so: `plans_find_date` only where people's phone builds have the find-a-date screens; `plans_group_pay` only where they have taking a spot from the link with "a bought spot is never paid for twice" (iPhone #4366 and #4376, Android #4372 and #4388). A store build made from `dev` as it stands on November 17 after #4388 has all of it.
  - **The promotion of `dev` to master**, then each switch in production, then the iPhone and Android store builds. The promotion carries, beside the new code behind its switches: one added step in account deletion (it removes a person's plan photos; with none anywhere it does nothing), the refund fix in the shared refund code (plan payments only; gigs and invoices are reconciled as before), and additive database changes (added columns, no new table).
  - **What no session could check:** a physical phone; a real push arriving on an iPhone or on Android; hosted email delivery; Safari on a real iPhone; VoiceOver and TalkBack speaking aloud; Apple Pay and Google Pay; the payment company's call-back; live money; the real picture check and hosted private storage; staging beyond its health answer; the canvas page itself.
  - **Seen in passing, outside this build:** the Pantopus AI sheet says "never shared with neighbors"; Android's notice list needs a pull to show a new notice; the test setups' day limits (10 private plans a person, 20 plans a business) got in the way of a few checks, which is said where it happened.

## Plans: private, repeating, online and four new kinds (added November 15)

*5 finished: [see them](docs/next-steps/done.md#plans-private-repeating-online-and-four-new-kinds-added-november-15).*

Decided November 14 (section 0). Drawn first ([the boards](https://claude.ai/artifact/3FXiTKmK5gvTFBid2StVSk)), then built November 14 and 15 by one coordinating session and one session each for the iPhone and Android. Checked in the iPhone simulator, the Android emulator and a browser against a local backend and database, with test accounts acting on each other's plans across the two phones.

- Known limits:
  - Store builds from before this can't draw an online plan or a new kind. They don't list them, but they still get the notices (an invitation, "it is posted") and open a plan that isn't there for them, until the stores carry these steps.
  - A person's "plans in common" on a profile leaves out online plans and the new kinds.
  - Who can see a plan can't change after it is posted. A plain Cancel on a repeating plan stops the series (the phones ask "Cancel this date" or "Cancel and stop repeating").
  - After a series is stopped, an ended earlier date doesn't offer "Host again"; the last date stays posted and can be set to repeat again.
  - Pantopus AI still drafts only the five older kinds.
  - A private plan more than a week out shows under "Your plans", not in the "This week" list.
- Small things seen, not changed: the type picker's one-line descriptions of the five older kinds differ between the iPhone and Android (as before this work); hosting as a business says "five kinds" over four cards.
- [ ] Not checked anywhere: the hosted staging site with a staging phone build, real phones, real push and email delivery, a screen reader speaking aloud, large text sizes, the iPhone Duo layout.
- [ ] Not built: finding a time together and keeping a group between plans. It needs a new table, so it needs your approval first.

## Guidance cards for new accounts (added November 17)

*8 finished: [see them](docs/next-steps/done.md#guidance-cards-for-new-accounts-added-november-17).*

Decided November 16 (section 0). Drawn first ([the design page](https://claude.ai/artifact/DtfFKNGLUZqqzQhmfKHk2s)), then built November 17 by one coordinating session and one session each for the server, the web, the iPhone and Android. Each app was checked against a local backend and database: the web in a browser, the iPhone in the simulator, Android in the emulator.

- Seen only through the test switch, because the local rig can't reach them: "It's on its way" (needs a real letter sent); "Introducing Plans" (none is switched on); on some apps, "Your household" and the verify reminder.
- [ ] Not checked anywhere: the hosted staging site with a staging phone build, real phones, a screen reader speaking aloud (the reading order was checked), and the iPhone Duo.
- [ ] Yours:
  - staging has all of it once the phones' staging builds carry it;
  - it reaches production when you promote `dev` to `master` (done November 18, [#4486](https://github.com/WangPantopus/amber-lattice-4729/pull/4486));
  - production shows nothing until you set `GUIDANCE_CARDS=1` on the production API (see [the production checklist](docs/release/prod-config-checklist.md));
  - the store apps show it once new store builds carry it (done: both 2.1.4 builds and later).

## Cards without an account (added December 21)

*1 finished: [see them](docs/next-steps/done.md#cards-without-an-account-added-december-21).*

You asked on December 21 why people weren’t sending cards and, if there was hope, to fix it. [What was found and changed](docs/product/cards-without-an-account-2026-12-21/README.md).

- [ ] Look at how many people saw `/cards` since November: Vercel, Analytics, Pages. Under about 50 visitors, the old page was never really tested.
- [ ] Promote `dev` to `master`, by December 23 if you can. `CARD_GUEST_SEND=0` on the server turns it off again.
- [ ] Text one to 20 people you know, and look at the Funnel page on December 27.
- [x] Decide whether members' cards should be free too. (Decided December 23, "Yes, links free": a card sent by link is free for members too; a stamp is for a card we deliver and for a voice greeting.)

## Cards for every occasion (added December 22)

*8 finished: [see them](docs/next-steps/done.md#cards-for-every-occasion-added-december-22).*

You asked on December 22 for cards for everything people send cards for, not just Christmas. [Where it stands and what comes next](docs/product/cards-for-every-occasion/README.md).

- [ ] **You:** have someone who speaks Chinese, someone who speaks Vietnamese and someone who speaks Korean read [its words](docs/product/red-envelope-2026-12-23/README.md#the-words-to-read-first), best by January 11. It stays off in production until then; say so, and it is one small change to turn on.
- [ ] The other days by date.

These are yours:

- [ ] Add `card_table` to `NEXT_PUBLIC_LAUNCH_FEATURES` for staging's website in Vercel, then redeploy. Until then staging shows only the Christmas cards.
- [ ] Read the sympathy card's words once before you promote ([what it says and why](docs/product/any-day-cards-2026-12-22/README.md)).
- [ ] Promote when you're ready. All of the above waits for it, and so do the Christmas cards without an account.
- [ ] After that, make one card on your own phone, open it on another, and print one. No real phone or printer has been tried.

## Christmas cards: easier to read, answer and send (added November 17)

*16 finished: [see them](docs/next-steps/done.md#christmas-cards-easier-to-read-answer-and-send-added-november-17).*

You asked on November 17 what else could be better in sending, drafting, receiving and opening a card, then said "Plan everything" and answered the plan's decisions the same morning: [the plan](docs/product/mail-cards-experience-2026-11-17/README.md), with your answers in its section "Decided by the founder". Three Opus 5.5 sessions built it the same day: the server and web, the iPhone with the Duo, and Android. Each part was checked in the real apps against a local backend and database with made-up people, from both people's side and after a reload or relaunch. Both hand-made moments, opening the envelope by hand and sealing it by hand, are unchanged.

All ten parts are on `dev` for all three apps.

Yours:

- [ ] Yours: `card_replies` stays off in production until you set it there.
- [ ] Not checked: real phones (sounds, and the tap you can feel when a reply lands), screen readers speaking aloud, a Play Store build reading a reply, a reply written while signed in on staging, and production.

## Faster home verification (added November 17)

*8 finished: [see them](docs/next-steps/done.md#faster-home-verification-added-november-17).*

Decided November 17 (section 0). The drawings and the rules are on [the design page](https://claude.ai/artifact/HWZu7m6B7p8fwo9KXSsBmB). Building started November 17 from one written contract: one session each for the server, the web, the iPhone and Android on Opus 5.5 at Extra High, and a final check of everything on Fable 5.2 when they finish. Each line is ticked when it is on `dev` for every app it touches and checked in the real apps.

**Where it stands (December 21): finished.** Everything below is merged, reached production on November 18 ([#4486](https://github.com/WangPantopus/amber-lattice-4729/pull/4486), [#4497](https://github.com/WangPantopus/amber-lattice-4729/pull/4497)) and is in both 2.1.4 builds, with every switch off. Your steps are in section 0: the Twilio account, Apple's and Google's device proofs, then each switch.

Where it stood on November 17, about 4 PM Pacific:

- Server: finished. Every phase is merged into `dev`, each switched off ([#4413](https://github.com/WangPantopus/skinny-pantopus/pull/4413), [#4415](https://github.com/WangPantopus/skinny-pantopus/pull/4415), [#4418](https://github.com/WangPantopus/skinny-pantopus/pull/4418), [#4420](https://github.com/WangPantopus/skinny-pantopus/pull/4420), [#4422](https://github.com/WangPantopus/skinny-pantopus/pull/4422), [#4424](https://github.com/WangPantopus/skinny-pantopus/pull/4424)). The final check reviewed it, fixed what it found ([#4442](https://github.com/WangPantopus/skinny-pantopus/pull/4442)) and has no findings left.
- Web: finished. Everything is merged ([#4417](https://github.com/WangPantopus/skinny-pantopus/pull/4417), [#4419](https://github.com/WangPantopus/skinny-pantopus/pull/4419), [#4421](https://github.com/WangPantopus/skinny-pantopus/pull/4421), [#4423](https://github.com/WangPantopus/skinny-pantopus/pull/4423), [#4425](https://github.com/WangPantopus/skinny-pantopus/pull/4425), [#4433](https://github.com/WangPantopus/skinny-pantopus/pull/4433), [#4435](https://github.com/WangPantopus/skinny-pantopus/pull/4435), [#4440](https://github.com/WangPantopus/skinny-pantopus/pull/4440), [#4446](https://github.com/WangPantopus/skinny-pantopus/pull/4446)). The final check reviewed it in two rounds and has no findings left.
- iPhone: all of it is in seven open PRs (#4439, #4441, #4447, #4448, #4449, #4450, #4451), handed to the final check and not merged. The check has read the code; using the app waits for a free simulator.
- Android: all of it is in six open PRs (#4414, #4427, #4428, #4436, #4437, #4438), not merged. A last pass in the emulator comes before they are handed to the final check.
- Your rule from about 2 PM: the builders no longer merge. Each uses everything it built in the real app, then hands its open PRs to the final check on Fable 5.2, which reviews them and merges the ones it finds clean.
- At about 4 PM you asked the iPhone and Android builders, whose sessions were full, to hand over to new sessions on Fable 5.2 that reuse the same test setups. Both successors are running.

Found while planning:

- The apps already had a verify sheet listing mail, a document and the landlord. The fast checks are added to it; no second screen is built.
- A location reading can be faked by sending a home's coordinates to the server. The location check therefore needs Apple's App Attest and Google's Play Integrity, is built last, and stays off in production until real phones have passed it.
- A fast check is kept as a mark on the claimed home, so every claim rule already built still applies: the address watch runs first, homes with a household are left out, and proof by mail outranks it.

What the builders can't check: real texts and phone-company records, the device proofs (real phones and store-signed builds), real mail and scanning a printed card, and production.

## Two journeys and the house on Today (added November 21)

*6 finished: [see them](docs/next-steps/done.md#two-journeys-and-the-house-on-today-added-november-21).*

Decided November 21 (section 0). Built November 21 from one written contract by a coordinating session and one builder each for the web (with the server switch), the iPhone and Android, on Fable 5.2 as you chose. That evening the work moved to a second Claude account, which finished it. Each builder used its changes in the real app against a local backend and database with made-up people, and the coordinator read every pull request against the contract before it merged.

- [ ] **Yours: the ten-person test.** Five first-time people per journey, a second person playing the host, seven requests, on staging. Request 7 ("Tell people near you about a yard sale on Saturday", no hint) decides whether the parked three doors come back. The requests are in the build's contract (`~/pantopus-journeys/SPEC.md`, section 5, on this Mac).
- [ ] **Yours before that test: adding a home must work on staging.** The address-lookup key the local test setup borrows answers "Active subscription required", and no builder could walk Add Home from start to finish; test homes were placed in the test database. The local setup's address check answers again with `ADDRESS_POSTAL_PROVIDER=google` (the step already listed under "Replacing ATTOM, Smarty and Lob"). Repaired December 24: staging's Smarty account has no active subscription either, so staging now has that setting too. Adding a home in the app there is still to be tried.
- [ ] **Yours: try it on staging.** The web's part is on staging with the house on. The phones need staging builds made from `dev`. For the dinner journey, staging needs the bring list switched on (`plans_bring_list`; guests answering in a browser, `plans_guest_answers`, is on there since November 15, and the bring list was not on there when last recorded on November 17). Hosted staging was not opened by any builder.
- [ ] **Yours: the switches in production.** `TODAY_HOUSE=1` on the production server for the house (unset is off there). The dinner journey also needs `plans_guest_answers` and `plans_bring_list` on in production's switch table (the statement is under "Plans for the holidays").
- Found, not changed:
  - Another build (PICKUPDAY, [#4600](https://github.com/WangPantopus/skinny-pantopus/pull/4600), not merged) gives Clark County homes a garbage day from the county's public map and stops offering the city-wide Camas day, which was a guess. Until it is in, the house's question shows only for Camas homes; after it, for mapped Clark County homes, and the apps then say "From your county's schedule". Other places need their schedules as data.
  - Today's summary could read "You have 0 urgent mail item to review." (Repaired December 25, on `dev`: it says what came and is still unopened, and what needs the person today.)
  - The Android app draws light screens in the phone's dark mode, as it did before.
  - On iPhone, Today uses fixed text sizes, so the largest text setting does not enlarge the new box, rows or question (true of the page before this build).
  - The web gained Plans pages from another build on November 21. They have no bring list, so the dinner journey on the web is the guest page's sentence only, and the web's house has no lantern.
- Not checked: Add Home from start to finish; installing from a store; "the next day"; a real evening reminder on a phone; physical phones; hosted staging; VoiceOver and TalkBack themselves (labels were read from each app's accessibility tree); the mailbox flag, the note and the lantern on a daytime, foggy or snowy sky on Android (the walks were at night); kinds of home other than the standard house at the larger size; the two-column layouts (iPad, the open Duo, wide Android screens keep the old picture); "your county's schedule" from a real server (it needs PICKUPDAY); the web in Safari or Firefox.

## December card push (added November 24)

*4 finished: [see them](docs/next-steps/done.md#december-card-push-added-november-24).*

Approved by you on November 24: every account starts with seven free stamps instead of three ("we can do 7 instead of 10"), and the Christmas card loop is counted. Server and web only, no new table, no switch.

- [ ] Not checked: the iPhone and Android apps as released (they print the server's number and list both free rows as "Your free cards", from reading their code), anything on staging or production, and real email delivery.

## Ad links (added November 24)

*5 finished: [see them](docs/next-steps/done.md#ad-links-added-november-24).*

For the paid ad that sends people to the address lookup: give each ad its own link, `pantopus.com/start?r=ad-<name>` (or `/tax-check?r=ad-<name>`). The code starts with `ad-` and holds up to 64 characters; anything longer is cut at 64.

## Pantopus AI everywhere (added November 24)

*4 finished: [see them](docs/next-steps/done.md#pantopus-ai-everywhere-added-november-24).*

Asked November 24: Pantopus AI should reach every part of the app, find things anywhere in it, and take the typing out of making a Pulse post, a Moment, a plan, a letter, a Christmas card and a Support Train. Other kinds of card (birthday and so on) wait, as you said. The contract the apps build against is [docs/product/ai-assistant-everywhere-contract-2026-11-24.md](docs/product/ai-assistant-everywhere-contract-2026-11-24.md). No new table, migration or switch.

- What the checks showed so far (local backend and database, the live model): the 11 live questions for this build pass. On the web: a letter to another account went from the filled-in letter to Sent; a Christmas card went from the filled-in card screen through "Seal and send" to Sent, set for Christmas morning; a Moment opened in the composer with its words, color, hours and audience; a post draft opened New Post with its kind set; "Where do I find my Wallet?" was answered for the web.
- What the phones' checks showed (December 21; an Android emulator and an iPhone simulator, a local backend and database, a stand-in for the model's part): each draft opened filled in and went from the app's own screen. A text Moment and a photo Moment went onto the map, the photo one for connections only; the letter and the Christmas card, with a free stamp, went to Sent; and the cards were still in the thread after a relaunch. The Moment opened in the right place with `pulse_reinvented` on and off, Mail asked for Face ID or the phone's PIN first, and a request like the ones today's store builds send was offered none of the three.
- [ ] Not checked anywhere: staging and production (nobody has asked the assistant anything there yet), real phones, the phones' drafts with the live model, a card sent with a bought stamp (the local rig has none), and a letter or card arriving (the local rig runs no morning round).
- [ ] Yours:
  1. Look at staging, then promote `dev` to `master` (one merge-commit PR, as usual). Nothing to switch on: production's `AROUND_YOU` has been on since November 14, so the Around you lookup works there as soon as the code does. (Done November 25: [#4897](https://github.com/WangPantopus/amber-lattice-4729/pull/4897).)
  2. Cut new iPhone and Android store builds once the phone pull requests are in `dev`. The apps in the stores get the new answers, but not the three drafts.
  3. The privacy page's section 5 says the assistant prepares "posts, plans, reminders and replies" and looks things up in Mail, chats, Moments and the Wallet. It now also prepares Moments, letters and Christmas cards, and looks up Support Trains, Around you and the people you can write to (the data inventory, section 2.11, already says so). Say if the page should name them; the words are yours.

## The address lookup: its order, money up front and Pantopus AI's reading (added November 24)

*6 finished: [see them](docs/next-steps/done.md#the-address-lookup-its-order-money-up-front-and-pantopus-ais-reading-added-november-24).*

Approved by you on November 24 ("yes, build it"), with money added: "make the money related obvious somewhere front, like home values, taxes, and possibly make a curve or graph or chart over the years". What a person sees after typing an address is the same on the web, iPhone and Android: the one fact that stands out with one step to take, every check in one "At a glance" card, a "Money here" card, the record button, "Ask Pantopus: what does this mean for me?", then Risk, Health, Homes here, Right now, Money signals, Civic, Verified homes nearby and the closed part. The server sends the order, so a later change of order needs no app build. The county rent figure stays, once, under Money signals. A home's own county value and tax bill stay in its full record ("Yes, keep in record"). No new table.

- What the checks showed (local backends and databases, public buildings only, the live model): the web at phone width and at 1920 px, the iPhone build in a simulator and the Android build in an emulator all draw the order and both cards, and each opened a real reading. The store 2.1.4 apps draw the new answer, with the home value card in the dollar card's place. On staging: the new order and the price curve show on `staging.pantopus.com/start`, and the reading answers when asked straight at the staging server.
- [ ] Not checked: production; real phones; the old-order side of the side-by-side test with its switch on; the Ask row on the staging website after #4873 (before it, staging issued no ticket and the row showed the could-not-read line).
- [ ] Yours:
  1. Look at staging, then promote `dev` to `master` (one merge-commit PR, as usual). It applies `20261124221500_lookup_order_funnel_events` to production (three event names added to the funnel's list). Nothing to switch on. (Done November 25: [#4897](https://github.com/WangPantopus/amber-lattice-4729/pull/4897).)
  2. Cut new iPhone and Android store builds. The apps in the stores get the home value card, the steps and the new order inside each group the day production has the server change. The glance card, the money card's curve, the group order and the Ask row need the new builds. (Done: both 2.1.6 builds, November 25, and later.)
  3. Staging has no Census key, so its money card shows the curve but no value or tax and its "Homes here" card is missing: set `CENSUS_API_KEY` on the staging server (free at census.gov). Production has one.
  4. Staging's website does not pass each visitor's address to the server (every request through `staging.pantopus.com` counts against a different lookup budget): `EDGE_PROXY_SECRET` is missing or differs between staging's Vercel project and the staging server. Production does not show this: three lookups through `pantopus.com` counted against one budget.
  5. Switches, all at their built values with nothing to set: `LOOKUP_MONEY=off` takes the money card out and brings the old dollar card back; `AI_LOOKUP_READING=off` hides the Ask row; `AI_LOOKUP_DAILY_READINGS` is the daily ceiling for signed-out readings (2,000, about $32 a day at most); `LOOKUP_ORDER_SPLIT=on` (with `LOOKUP_ORDER_SPLIT_SHARE` and `LOOKUP_ORDER_SPLIT_UNTIL`) shows half of web visitors the old order for a side-by-side when your ads start.
  6. The privacy page does not yet name the signed-out reading (the data inventory, section 2.11, does). Say if the page should; the words are yours.

## Seed the map with friends' photos (added November 24)

*2 finished: [see them](docs/next-steps/done.md#seed-the-map-with-friends-photos-added-november-24).*

Your plan from November 24: about 30 friends and family take photos and short videos around Portland and Clark County, and a tool on the server posts each one as that person's own Moment and Pulse post, pinned where it was taken, so the Moments and Pulse maps have no bare spots at launch. Nobody posts by hand and no passwords are used. Moments the tool posts may last up to 60 days; anything posted from an app keeps its 1, 6, 24 or 48 hours. Captions are written by the session that does the posting run, from looking at each picture, and posted without you reading them first (your decision). No new table, migration or switch.

- [ ] **Yours: collect the photos so they keep their location.**
  1. Ask each person to turn on Location for the Camera (iPhone: Settings → Privacy & Security → Location Services → Camera → While Using; Android: the camera app's settings → Location tags) before they go out.
  2. Have them send the original files, not screenshots or chat-app copies: AirDrop, a shared iCloud or Google Photos album downloaded as originals ("Download originals" / "Keep originals"), or a USB cable. Messages, WhatsApp, Instagram and Facebook strip the location.
  3. Put each person's files in one folder named by the email (or username) of their Pantopus account, all inside one folder, and tell the session doing the run where it is. Each account needs to have opened the app once and confirmed it is 18 or older, and to have Moments on.
  4. Videos: one Moment holds up to 60 seconds; longer ones are left out of Moments, never cut.
- [ ] **Yours: say when to post on production.** The production run happens only on your word, by another session, with production's server settings, ffmpeg installed on the machine that runs it, and `--confirm-remote`. Say too whether to post in waves (each line can carry a "not before" date) and how many days the Moments should last (up to 60).
- Commands for that session, from `backend/` with the server's settings:
  - `node scripts/seedmap.js prepare <folder>` reads the files and writes `<folder>/seedmap-manifest.json` (plus a small preview of each picture to write the caption from).
  - Fill in each line's `caption`, `post_as` (`moment`, `pulse` or `both`), `pulse_kind` (`local_update`, `recommendation`, `neighborhood_win` or `visitor_guide`), `moment_days` (1 to 60) and, for waves, `not_before`.
  - `node scripts/seedmap.js run <folder>` is a dry run: it prints what each line would post and why any line is left out. Add `--post` (and `--confirm-remote` off the local stack) to post.
  - `node scripts/seedmap.js undo <folder>` lists what it would take down; add `--yes` (and `--confirm-remote`) to do it.
- [ ] Not checked: staging and production (nothing was posted there), real phones' own photo files (the checks used made-up pictures and videos carrying locations in downtown Vancouver and Portland), and the picture check with the AI key (the local stack has none, so its Moments read "unchecked", as any Moment does when the check can't run).

## Made-up names: posting without your name (added November 25)

*3 finished: [see them](docs/next-steps/done.md#made-up-names-posting-without-your-name-added-november-25).*

Your decision of November 25: a person may write a Pulse post or a reply under one made-up name, typed by them or given by Pantopus, with a verified home behind it and the real account known only to Pantopus. The design is the Claude Doc "Made-up names: posting without your name"; what the server does and what each app builds is in [the build contract](docs/product/made-up-names/README.md).

- [ ] **Narrower than the design, on purpose:**
  1. Posts and replies under a made-up name are words only. Nothing reads a picture on a post before it shows; pictures come with Moments, which has the picture check.
  2. Words the automatic check refuses are not posted, and the person is told why at once. Nothing waits for a reviewer. While the check can't run, nothing is posted under a made-up name.
- [ ] **Yours:**
  1. Staging needs its Claude key for the two checks (a typed name, and the words of every post and reply). Without it every made-up-name post is refused with "We can't check posts under a made-up name right now." Try on staging: a name like "Dr. Patel" is refused; a post that gives a street address is refused; an ordinary Ask goes out.
  2. The Terms and the Privacy Policy need the promise's second sentence in their own words: Pantopus knows who wrote a made-up-name post, acts when the rules are broken, and can be required by law to say who wrote something. The words are yours, and for a lawyer to read.
  3. The review notes and the age rating for the App Store and Google Play, before an app build with "Post as" is submitted: posts without the writer's name are something reviewers ask about. Say that every made-up name has a verified home, every post is checked before it shows, and Report, Mute and Block work on one. (Apps with "Post as" were in the stores by December 3, so check these now if they were not set then.)
  4. The brake, if a bad day comes: in the database's `FeatureFlag` table, a row named `pen_names_paused` with `enabled_globally` on stops new made-up-name posts and replies within a minute; a row named `pen_names_hidden` also hides every one already written. Neither row exists today.
  5. Held posts wait for you: two different people reporting a made-up-name post hides it. It shows in the admin report list with its made-up name; "who wrote it" is a separate look that asks for a reason and is logged.
- [ ] **Found on the way, not fixed:**
  1. A reply can't be reported in any app, under any name: the apps report posts only.
  2. Blocking the "Anonymous sender" of a note to an address stores an ordinary block (`backend/routes/neighborMessages.js`), and the feeds hide posts by anyone in that table. The person who blocked can see whose posts vanished and work out who sent the note.
  3. The writer of a made-up-name post that two reports hid isn't told, and can't open it meanwhile.
- [ ] Not checked: the real Claude checks (the local stack has no key; a stand-in answered), staging and production, the iPhone and Android apps on a device (only the web was opened, as a second person), and the database's own lint outside CI.

## Search: being found by name, and the links under the result (added November 25)

*1 finished: [see them](docs/next-steps/done.md#search-being-found-by-name-and-the-links-under-the-result-added-november-25).*

You asked on November 25 why a search for "Pantopus" shows a bare result, and for the links other brands have under
theirs. What was found, what the website now has and what only Google decides are in [the search guide](docs/seo/README.md).

- [ ] **Yours:** the eight steps under "The founder's steps" in [the search guide](docs/seo/README.md), each with where to click: promote, ask Google and Bing to read the new pages, the brand's profiles, the repository's website field, the store listings, the Business Profile (only if Pantopus has an office that receives people), and links from other sites. (The first, promoting, was done December 1 with [#5555](https://github.com/WangPantopus/amber-lattice-4729/pull/5555), so the rest can start.)
- [ ] Not checked: what Google and Bing hold today (only you can open Search Console and Bing Webmaster Tools), staging and production after the merge, and how fast the pages load for real visitors (Google's field data needs more visits than the site has).

## Pantopus in other apps' share sheets (added November 27)

*3 finished: [see them](docs/next-steps/done.md#pantopus-in-other-apps-share-sheets-added-november-27).*

You asked on November 27 that Pantopus be one of the choices when someone shares a photo from Photos (or a link from a browser, or anything from any app), near the top, and that it then offers its own places the way Instagram offers Reel, Post, Story and Message.

- [ ] **Yours:**
  1. On a real iPhone, after the next TestFlight build: send a message in a Pantopus chat, then open Photos → Share. That person should be offered in the top row with the Pantopus mark. The simulator never shows that row, so nobody has seen it yet.
  2. On a phone where Pantopus has never been shared to, it can sit further along the row of apps, or under "More" on iPhone, until it is used once or twice. Nothing in the code can change that.
- [ ] Not checked: the suggested-people row on an iPhone (above); Mail on Android (the emulator's server had Christmas cards off; iPhone's was tried against a second local server with cards on, up to the photo sitting on the card, and the card was not sent); the signed-out screen on iPhone (Android's was seen); the Studio path while "Pulse, reinvented" is on; physical phones; a signed Release archive with the fourth iPhone target.

## Fast business onboarding (added December 2)

*17 finished: [see them](docs/next-steps/done.md#fast-business-onboarding-added-december-2).*

The plan is [docs/product/fast-business-onboarding](docs/product/fast-business-onboarding/README.md); the background is [the business graph](docs/product/business-graph/README.md) and [the business file plan](docs/product/business-catalog-claim-plan-2026-11-11.md). Built by parallel sessions into `dev`, each behind `business_claim` or `business_file`; none is switched on anywhere.

These steps are yours, when you want staging, then production:

- [ ] Put `TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET` and `TWILIO_VERIFY_SERVICE_SID` in the staging and production settings (shared with faster home verification).
- [ ] To load the registries on a server: `PUBLIC_RECORDS_LOAD` (a list of sources, or `all`), after checking the database's room (above). `PUBLIC_RECORDS_STATES` widens the state registries beyond Washington and Oregon.
- [ ] Optional: a free Foursquare Places Portal account and token for Foursquare's open places data, as the GitHub secret `FSQ_PORTAL_TOKEN`.
- [ ] A Lob or PostGrid key on the hosted servers, if not active yet, for the storefront postcard.
- [ ] Legal, before production: the licence of the Washington L&I bond file (it shows none); the four registries whose pages show no licence, which the nightly job refuses until checked (Oregon's and New York's business registries, Florida's Sunbiz, Washington's childcare licences); reading businesses' own websites; the privacy policy and terms if website text goes to Anthropic during onboarding. (`business_claim` and `business_file` have been on in production since December 4, so this is due now.)
- [ ] Ask five crews whether the phone on their state licence record is one they answer. The phone proof stands on it.
- [ ] Try `business_claim`, then `business_file`, with five real local businesses: a restaurant or café, a gym or salon, a contractor, a shop, a nonprofit. This was planned for before the switches went on, and no trial is written down.

## The business map (added December 9)

*5 finished: [see them](docs/next-steps/done.md#the-business-map-added-december-9).*

The plan is [docs/product/business-discovery-map](docs/product/business-discovery-map/README.md) and what the sessions build against is its [contract](docs/product/business-discovery-map/CONTRACT.md). Four sessions build it into `dev` behind `business_map`: the server and the catalog file, the web, iPhone and Android. Nothing is switched on anywhere.

- [ ] Not done on any app: a listing claimed to the end from its pin, and the pin seen changing by a second account.

These steps are yours:

- [ ] A lawyer's read on showing unclaimed listings, before `business_map` goes on for people in production. ([#6464](https://github.com/WangPantopus/amber-lattice-4729/pull/6464) says `business_map` is already on in production. If you switched it on, this is due now; if it is off, that pull request's text is wrong.)
- [ ] A catalog run by hand from `master` once the server work is promoted, so the live file carries groups and counts (until then a wide view says "Zoom in"). Staging reads the same file, so it is the same there until that run: to walk the whole map on staging, promote first (the switch is off in production, so nothing changes for people), run the catalog, then turn `business_map` on for your accounts on staging. (The server work was promoted December 17. The next run is the monthly one on December 26 at 1:17 AM Pacific; see "Business catalog, second version".)
- [ ] Store builds that carry the new screens. (Cut: both 2.3.0 builds. Tick this once both stores show them.)

## Retiring CloudWatch for Grafana Cloud (added December 1)

*3 finished: [see them](docs/next-steps/done.md#retiring-cloudwatch-for-grafana-cloud-added-december-1).*

You decided on December 1 to retire CloudWatch and use Grafana Cloud's free plan (stack `fondlake475`, US West, no card): Lambda logs stay in CloudWatch and are read from Grafana, Grafana also checks `/health` from outside AWS, alerts come by email and phone push, and Grafana's alerts run beside the CloudWatch alarms for a week before the alarms go. What is set up, and how to rotate a key, is in [the Grafana Cloud guide](docs/grafana-cloud.md).

- [ ] **Yours:** install the Grafana IRM app on your phone and sign in to `fondlake475`.
- [ ] Not done: the staging seeder stack still runs its October 7 template with every schedule off, so staging jobs report nothing, and it still holds its six old job alarms and their SNS topic (they cannot fire while every job is off). Deploying it with `samconfig.toml`'s staging line would switch seven job groups on; deploying it with only `Environment=staging` would remove them and keep every job off.

## Google Play: Child Safety Standards notice (added December 3)

*2 finished: [see them](docs/next-steps/done.md#google-play-child-safety-standards-notice-added-december-3).*

Google Play emailed the account owner on December 3 that Pantopus (`com.pantopus.app`) breaks its Child Safety Standards policy, with a **December 10, 2026** deadline. It asks for an in-app way to send feedback that doesn't leave the app (certified in Play Console), and published standards that explicitly prohibit CSAE, name the app and give a child safety contact. The Play Console already held the standards link (`https://www.pantopus.com/child-safety`) and `safety@pantopus.com`; what was missing was the in-app mechanism: Help only opened an email app.

- [ ] **Yours:** watch Play Console → Publishing overview and Policy status until the review ends and the warning clears; if Google rejects it again, read the new issue details before appealing. Confirm `safety@pantopus.com` is a mailbox someone reads (it is the declared child safety contact; it could not be checked from this Mac), and that the reviewer sign-in under App content → Sign in details still works, because the form is behind sign-in.
- [ ] Not checked: the released 2.2.1 on a real phone against production (the form was checked on an emulator against a local backend, and production's route was checked without signing in), and a real email arriving in the safety inbox.
- [ ] Separate Play Console item, deadline January 28, 2027: App content → **Location permissions** needs a declaration (the app does use location).

## Money loop: paying, invoices and fees you can find (added December 3)

*7 finished: [see them](docs/next-steps/done.md#money-loop-paying-invoices-and-fees-you-can-find-added-december-3).*

You said on December 3 that you could not find how to pay anybody, how to make, receive or find invoices, or the fees in your own app, and asked for "a working solution for businesses and customers do business with each other possible, on the simplest matter and safe, and easy", with pay a person too, "To pay" in the side menu, no switches ("whatever we build in the future will be turned on automatically and do not need a switch at all"), an email when a request arrives, and 2% kept on a person-to-person payment. Four sessions built it into `dev` the same evening. What was there before, and the paths, are in [the findings](docs/product/money-loop-findings-2026-12-03.md).

- [ ] Not checked: live keys and real money; hosted staging; real phones; push notices on a device; the released store apps themselves; a payout that reaches a real Stripe account and a bank (the test people had stand-in payout accounts, so the last step never ran).

These are yours:

- [ ] **The real-money check** in section 0 is still open (one real card payment, a refund, the transfer 48 hours later, the bank payout). Do it before or right after promoting. (The promotion was December 4, and no check is written down yet.)
- [ ] **A payout in Stripe's test mode, about five minutes:** the steps are in the server session's note (`~/pantopus-money-loop/status/money-server.md`): finish Stripe's test sign-up for one made-up person with Stripe's published test values, then a session pays them, runs the payout job and withdraws.
- [ ] **Ask Stripe about pay a person on your account.** Their restricted-businesses page lists "Peer-to-peer money transmission" as prohibited. Pantopus never moves a balance between people: every payment is a card payment for a named thing into the receiver's own Stripe account. Get that confirmed in writing before production.
- [ ] **See what Stripe charges Pantopus for payout accounts** (a monthly amount per person paid out and a charge per payout, as their published prices read). The code does not count it. On small payments it can be more than the 2%.
- [ ] **New store builds** carry the iPhone and Android screens. Until then the released apps (iPhone 2.2.0, Android 2.2.1) show a card as a plain line of text, still list and pay invoices, and have no "To pay" row, "Request money" or "Pay". (Cut: iPhone 2.2.1 and Android 2.2.2, December 4, were the first, and both 2.3.0 builds have them. Tick this once both stores show one of these.)

Not built yet, in the order I would take them: a business as the receiver of an invoice (business to business); a "Get paid" card at the top of the business screen; a public fees page; reviews by customers who paid; paying by bank instead of card, which costs less.

### Money review fixes (added December 4)

*11 finished: [see them](docs/next-steps/done.md#money-review-fixes-added-december-4).*

You asked on December 3 for a review of everything that touches money ("money is very important, we need to make sure things are correct"), then said "Fix all 14". Thirteen are fixed in [5736](https://github.com/WangPantopus/amber-lattice-4729/pull/5736) into `dev`; the fourteenth was already fixed in a pull request that waits for you.

- [ ] Not checked yet: the flows in the web app and on the phones against a local server in Stripe's test mode; hosted staging; live keys.

These are yours:

- [ ] **If the alarm "Wallets hold more than the Stripe balance" arrives**, Stripe is paying the platform's balance out to your bank while people's wallets still hold money, and their withdrawals would be refused. The payout schedule in the Stripe dashboard is yours to change.
## Mail campaigns, coupons and Earn: Wave E (added December 13)

*2 finished: [see them](docs/next-steps/done.md#mail-campaigns-coupons-and-earn-wave-e-added-december-13).*

You asked on December 13 for Wave E to be built from your spec and prototype. All of it is in `dev`, on the web, iPhone and Android, behind two database switches that were off everywhere when it was built ([what each turns on](docs/launch-scope-flags-2026-10-01.md#database-switches-for-new-rules-not-launch-cuts)): `business_mail_campaigns` and `mailbox_earn_rewards`.

- [x] **Repairs, December 25.** Mail campaigns have been on in production since December 17, and some of their numbers were wrong: "delivered" shrank when a home opted out later, a free-item coupon lost the amount staff typed, a deposit counted as the whole price, refunds in part didn't count, and postcards and free notes showed lines that weren't theirs. A small area can now be sent for what it costs (from $5) instead of $25. What was repaired, and what comes next, is in the [insights design](docs/product/insights-2026-12-25/README.md).
- [ ] **New results pages, being built.** You approved the drawings on December 25. The server part is done; the web, iPhone and Android pages come next, and nothing merges before your December update is live. What is left: [how it is built](docs/product/insights-2026-12-25/mail-results-build.md).
- [ ] Not checked: real Stripe, even in test mode (no test key on this Mac, so payments and refunds ran against a stand-in); hosted staging; scanning a code with a real phone's camera (the typed code works); uploading a campaign photo to real storage and its picture check; more than 1,200 homes in one delivery.
- [x] **Your own insights and money, December 26.** Pay & Wallet says what a person earned, spent and saved, by month, 90 days, year or all time, from every kind of payment. "View insights" is on your own posts, Moments, plans, listings and tasks, for you alone, on the web, iPhone and Android ([how it is built](docs/product/insights-2026-12-25/people-money-build.md)). Listings and tasks show it only where those are switched on. Not checked: real payments, and a real bill comparison (it needs ten homes with bills).

These are yours, in order:

- [ ] **Try it on staging.** Turn on `business_mail_campaigns` there, fund a small campaign with a Stripe test card, read and redeem it on your own phone, then end it and watch the refund arrive in the Stripe test dashboard.
- [ ] **EG1, before production:** the business ad terms (what a paid read is, the creative locking once funded, the refund, disputes) and the privacy policy line about totals-only results, with counsel.
- [ ] **EG2, before Earn:** your CPA's word on the wallet paying people for reading, and on 1099-NEC reporting. A withdrawal past $600 of rewards in a year already waits for a tax ID.
- [ ] **EG4, Earn:** add a city or ZIP code to `mailbox_earn_rewards` only once it has 500 verified homes and 10 funded campaigns.
- [ ] **New store builds** carry the iPhone and Android screens. (Cut: both 2.3.0 builds. Tick this once both stores show them.)
- [ ] **One thing to decide:** a business always sees its exact bill, so with fewer than ten readers it can tell how many homes read its mail (never which), though the results page withholds that count. Showing "fewer than 10 reads" until the tenth would hide it, at the price of a vaguer bill.

Not built: ordering a marketplace listing with a coupon (the marketplace has no checkout yet), splitting the delivery table by month and archiving old offers (the spec sets that for millions of rows), and live socket updates (the resident's screen asks every three seconds while the code shows).

## Business and commerce, Phase A (added December 15)

*4 finished: [see them](docs/next-steps/done.md#business-and-commerce-phase-a-added-december-15).*

You asked on December 15 for the whole Phase A plan to be built and merged: 26 pieces that repair and finish what businesses and their customers already have. Seven sessions built it into `dev`. No new tables, and nothing was switched on.

What works now, on the web and the server:

- **Paying without an account**: payment links, the counter QR code, paid bookings, session packages and plan spots. The payer gets an emailed receipt with a PDF and can save the payment to an account later, which puts it in their history and lets them review.
- **Orders & payments** (side menu) is one list of everything a person has with businesses: what waits for them, upcoming, quotes and receipts.
- **Bookings**: choose who does it, use a session of a package, or use a saved coupon or its code. Packages for sale are listed on the booking page at today's price.
- **Refunds** email a payer who has no account, and a full refund gives the coupon back. Unpaid invoices are marked overdue, with one reminder.
- **Owners** get up to three open times a day, holidays and more than one location; a Quotes tab; reviews with replies; the team's activity; handing the business over; and a monthly statement on the business's own clock, mail campaigns included.
- **The directory** at `/businesses/explore` is built and switched off.
- **Places nobody comes to** (a home business, one that travels, a mailing address) show their city on every public page. On the business map a home business is a point nearby, one that travels is near the middle of its part of town (about 3 miles across), and a mailing address has no pin.

Checked in Chrome on merged `dev`, at desktop or phone width and some at both, against a local server with a stand-in for Stripe: the five walks the plan sets for the web, as the customer and as the owner, with double taps, reloads and refunds. Problems found on the way were fixed (the last: [6061](https://github.com/WangPantopus/amber-lattice-4729/pull/6061), [6063](https://github.com/WangPantopus/amber-lattice-4729/pull/6063), [6073](https://github.com/WangPantopus/amber-lattice-4729/pull/6073), [6074](https://github.com/WangPantopus/amber-lattice-4729/pull/6074), and [6078](https://github.com/WangPantopus/amber-lattice-4729/pull/6078), where the web's Booking availability showed a whole team as one person).

**The iPhone and Android apps** now have the same business and customer screens: Follow, Website and Pay on a business's page; holiday and split hours; paid bookings with a chosen person or a package session; coupons at the counter; packages on the booking page; quotes, deposits, final bills and reviews; Orders & receipts; payment, counter, booking and receipt links that open in the app; a coupon on a Moment; claiming a guest's receipt; endorsing a business; and every location on a business's page, each with its own hours. Owners get locations, hours and holidays, booking setup, quotes, the activity log and handing the business over.

Both apps were built and walked in the iPhone 17 Pro simulator (iOS 27) and an Android emulator on December 15, as the customer and as the owner, against a local server with stand-ins for Stripe and address lookups. The app was closed in the middle of paying at the counter, on a payment link, for a package and (Android) for a paid booking, a deposit and a final bill: each made one charge and showed as paid on reopening. Problems found on the way were fixed in the same pull requests ([6072](https://github.com/WangPantopus/amber-lattice-4729/pull/6072) for iPhone, [6059](https://github.com/WangPantopus/amber-lattice-4729/pull/6059) and [6077](https://github.com/WangPantopus/amber-lattice-4729/pull/6077) for Android).

Not checked anywhere: real cards, Apple Pay, Google Pay and Stripe's own messages (no test key on this Mac); real email delivery; real address lookups; physical phones; and the daily and hourly jobs on a hosted server.

These are yours:

- [ ] **Decide the fee on paid bookings, session packages and plan spots.** The plan called 2% the fee for a business's own customers. The server charges 2% on invoices, 1% on payment links, the counter and checks at a plan, and 5% on paid bookings, packages and plan spots (you accepted 5% for spots on November 15). The public pages now state what is charged, read from the server.
- [ ] **One card payment in Stripe's test mode on each app**, with and without an account: pay, the receipt email, a refund. On real phones against staging, try the card sheet, Apple Pay, Google Pay and Directions. This Mac has no Stripe test key, so every payment here ran against a stand-in, and no real payment sheet was opened.
- [ ] **New store builds** carry the iPhone and Android screens. The iPhone's booking screens show only in a build whose `PANTOPUS_LAUNCH_FEATURES` lists `public_scheduling`, with the server's switch on too. Once the iPhone build is out and most people have it, set `IOS_CHECKOUT_LINKS=1` on the web's Vercel project and redeploy: payment, booking and receipt links then open in the app, and so does a person's own address (`pantopus.com/<username>`) from the first build after 2.3.0. Apple's copy of that file can lag by about a day, both ways. (Cut: both 2.3.0 builds, and the iPhone's lists `public_scheduling`. Tick this once both stores show them and `IOS_CHECKOUT_LINKS=1` is set.)
- [ ] **Start now, for Phase C:** Apple's Tap to Pay entitlement and Stripe Terminal; Google's OAuth review for calendar access; Twilio's A2P 10DLC brand and campaign; an Apple Wallet pass type and a Google Wallet issuer; and counsel's word on gift card terms and the business map's AI privacy line.

## Catalog import, pickup orders and register sync: Wave D (added December 18)

*1 finished: [see them](docs/next-steps/done.md#catalog-import-pickup-orders-and-register-sync-wave-d-added-december-18).*

You asked on December 18 for Wave D to be built from your four documents, with no switch. All of it is in `dev`, on the web, iPhone and Android, and is live on staging. **Promoting `dev` to `master` turns all of it on in production at once.**

What works now:

- **Import a catalog**: from a website (Shopify, WooCommerce, a menu page or a linked PDF), one to six photos or a PDF, a spreadsheet, or a starter list for 16 trades. The owner checks one list and publishes it. Photos are copied to Pantopus's own storage; a price that isn't printed stays blank.
- **Order for pickup**: options, notes, a mail coupon and a tip, from a business's page, the map and search, a Moment or a mail coupon. A card is held when the customer orders and charged when the business accepts. Declined, cancelled or unanswered orders release the hold and give the stock and the coupon back. Someone without an account can order by card and gets each step by email.
- **Pay at pickup**: for people with a verified home, up to $50 unless the business changes it ($10 to $200), at most two open orders, and card only after two orders not picked up in 60 days. No money goes through Pantopus and no payment is recorded.
- **The counter's queue**: a live list by order number with the customer's first name only, time to ready, sold out with a tap, pausing, and refunds for those who may. Staff can run it without seeing the business's money.
- **Registers**: Square, Shopify and Stripe Products keep items, prices and stock in step, and accepted orders can be sent to Square or Shopify. Square and Shopify show as not available until their keys are set.
- **Being found**: items are searchable ("sourdough" finds the bakery and the loaf), and public pages carry their menu for search engines. An order's page never does.

Four new tables and one new permission (`orders.manage`), as you approved. Pull requests [6141](https://github.com/WangPantopus/amber-lattice-4729/pull/6141) to [6160](https://github.com/WangPantopus/amber-lattice-4729/pull/6160), with two small checkout and layout fixes after them ([6161](https://github.com/WangPantopus/amber-lattice-4729/pull/6161) Android, [6162](https://github.com/WangPantopus/amber-lattice-4729/pull/6162) iPhone).

**Checked together** on one local server with made-up people and Stripe's test mode: the web app in a browser, the iPhone app in a simulator and the Android app in an emulator, as the customer and as the owner, with reloads and relaunches.

- The spec's ten walks, between the session that built each app and one that checked them all: a catalog from a website, a photo and a starter list; a card order with a coupon and a tip from the hold to pickup; a decline that lets the hold go; pay at pickup under and over the limit; a refund; pausing; staff without money screens; an order from a Moment; item search; a guest order by email link.
- Card holds, charges and refunds were real ones in Stripe's test mode, and the totals matched to the cent.
- The photo and website readers also ran with the real AI on staging: 55 items from a photographed menu with one wrong price, and 114 from a website with none. The review screen asks the owner to check prices for that reason.
- New apps against today's production server show no ordering and nothing broken, and so does the page of a business that never turned ordering on.
- Found on the way and fixed: a guest who closed the tab lost their order (now emailed), and a refund that didn't match what Stripe reports could tie up the database until the whole API slowed ([6147](https://github.com/WangPantopus/amber-lattice-4729/pull/6147)). Production likely still has that second one until you promote.

**Not checked:** real Square or Shopify accounts (stand-ins answered at their addresses); Apple Pay and Google Pay; payouts and transfers of an order's money; notifications and camera on real phones; text messages for waiting orders.

These are yours, in order:

- [ ] **Walk it on staging** before promoting: import your own menu by photo, order with a test card from a second account, accept it, refund it.
- [ ] **Promote `dev` to `master`** when the walk is good. There is no switch to hold it back. Each business still decides: ordering is off for it until it publishes a catalog with "Take pickup orders now" on, or turns it on in its ordering settings. The main migration (`20261219022800`) briefly holds up writes to catalog items, customer lists and reviews.
- [ ] **Registers, when you want them:** a Square developer app and a Shopify app, then `POS_TOKEN_ENCRYPTION_KEY` (a different value for staging and production), `SQUARE_CLIENT_ID`, `SQUARE_CLIENT_SECRET`, `SQUARE_WEBHOOK_SIGNATURE_KEY`, `SQUARE_ENV`, `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET`. The addresses to type in at each are in the [release checklist](docs/release/prod-config-checklist.md).
- [ ] **Decide about Square's payment permission.** Square's own apps may list a pickup order only once a payment is recorded on it, which needs `PAYMENTS_WRITE`. Your document rules it out, so Pantopus doesn't ask for it: an order sent to Square may not show on the register.
- [ ] **Optional: texts for orders nobody answers.** A business gets a second notification after two minutes; a text needs `TWILIO_ORDER_ALERT_FROM`, the number it is sent from.
- [ ] **Apple Pay on the web** needs `pantopus.com` registered with Stripe (Settings → Payment methods → Payment method domains).
- [ ] **New store builds** carry the iPhone and Android screens. Older apps keep working and show none of it.
- [ ] **Stripe test mode**: to check a payout end to end, accept the acknowledgement about collecting requirements in Stripe's Connect platform profile; until then no test business can be fully approved from here, so no order's payout has been seen end to end.
Not built: delivery. Orders for a later day and items in the main Search came with Wave 1 (next section).

## Phone checks, pickup on a later day, punch cards, gift cards and AI assistants: Wave 1 (added December 19)

*1 finished: [see them](docs/next-steps/done.md#phone-checks-pickup-on-a-later-day-punch-cards-gift-cards-and-ai-assistants-wave-1-added-december-19).*

You asked on December 18 for Wave 1 to be built from your three documents: the public server for AI assistants (Track C) and Phase C1 of business and commerce (Track B). All of it is in `dev`, on the web, iPhone and Android, and goes live on staging with it. **Promoting `dev` to `master` turns all of it on in production at once, except gift cards,** which wait behind a server switch until counsel approves their terms (the order of steps is below). Track A (Dispatch) is not started.

What works now:

- **Verify a phone**: from the bag or Settings, by text or a call. Someone without a verified home can then pay at pickup. A number belongs to one account at a time: proving it on another account moves it, at most three times in 30 days.
- **Pickup on a later day**: up to 14 days ahead, at times inside the business's own hours, holidays included, also while it is closed. The business turns it on in its ordering settings and can limit how many orders each time takes. The card is held when the customer orders and charged when the business accepts. The money can't be paid out until 48 hours after the pickup time, so a refund always goes through.
- **Items in the main Search**: "croissant" shows what nearby businesses sell, beside people and businesses, and opens the business at that item.
- **Punch cards**: a business sets one up (so many orders, or so much spent, for money or a percentage off). Customers see it on the page, in the bag and under **Rewards** in the menu. A full refund takes the stamp back.
- **Gift cards** (switched off): bought on a business's page, sent by email, kept under Rewards, and spent at that business only, for all or part of an order. Refunds go back to the gift card first.
- **AI assistants**: Claude, ChatGPT and others can look up published businesses, their items and their open booking times, and hand the person a link that opens on Pantopus with the bag filled or the time chosen. The person always pays or books here. A home business's street, stock counts, phone numbers and anything about customers are never given out.

Four new tables, as you approved. Pull requests [6166](https://github.com/WangPantopus/amber-lattice-4729/pull/6166) to [6197](https://github.com/WangPantopus/amber-lattice-4729/pull/6197).

**Checked together** on one local server with made-up people and Stripe's test mode, on the web in a browser, the iPhone app in a simulator and the Android app in an emulator, as the customer and as the business, with reloads and relaunches:

- Someone with no home was refused pay at pickup, verified a phone in the bag, and ordered.
- Orders for a later day were placed while the shop was closed, accepted from its Scheduled list, and refunded in full. Each accepted one is held from payout until 48 hours after its pickup time.
- A punch card filled over three orders, its reward came off the next bag, and a full refund took the stamp back.
- A gift card was bought, claimed and spent, for all of an order and for part of one. Two orders trying to spend the same card at once: one went through, the other was told the balance had changed. Refunds filled the gift card first, then the bank card, to the cent.
- With gift cards off, as they will be in production, no screen mentions them and the server answers as if they didn't exist.
- A link from the assistants' server opened a filled bag with the quoted total, also for a later time, and a guest paid for it. Another opened the booking page on its time. A seeded home business, an unpublished one and an item with hidden instructions in its name gave nothing away.
- Found on the way and fixed: copies of one gift-card order arriving together could close it ([6194](https://github.com/WangPantopus/amber-lattice-4729/pull/6194)); a refund crossing from a gift card to a bank card could stop halfway (before it merged); and on the iPhone a suggested phone code after a wrong one filled a single digit ([6197](https://github.com/WangPantopus/amber-lattice-4729/pull/6197)).

Today's apps against a server without Wave 1 (production's, and `dev` as it was before) draw none of it and nothing breaks.

**Not checked:** a real text or call on a real phone (a stand-in answered for Twilio); payouts and transfers of an order's money (the hold was checked on the payment and in the payout job); Apple Pay and Google Pay; notifications on real phones; a real assistant such as Claude or ChatGPT using the server (it answers at staging's public address); a register receiving an order for a later day.

These are yours:

- [ ] **Know what promoting does.** `dev` → `master` turns on everything above in production at once, except gift cards. Each business still decides: pickup on a later day and punch cards are off for it until it turns them on. Walk it on staging first (all of it is there since December 19).
- [ ] **Phone checks need four Twilio Verify settings and `PHONE_HASH_KEY`**, on staging, then production ([release checklist](docs/release/prod-config-checklist.md), Appendix A). Until both are set, no app offers the phone check, and paying at pickup needs a verified home, as today. Then verify your own number on a real phone, by text and by call.
- [ ] **AI assistants, after promoting:** open `https://api.pantopus.com/.well-known/mcp.json`. The server is on by default; `MCP_PUBLIC_ENABLED=off` in the API's settings stops it at once. Connect one real assistant (nobody has yet). Once about 20 businesses take orders, you can list it in Claude's and ChatGPT's directories.
- [ ] **New store builds** carry the iPhone and Android screens. Older apps keep working and show none of it. On the iPhone, an assistant's booking link opens in the app once `IOS_CHECKOUT_LINKS=1` is set on Vercel (the step under Business and commerce, Phase A); until then it opens the web page, which works too.
- [ ] **Start now, for Phase C2:** Apple's Tap to Pay entitlement, Google's review for calendar access, Twilio's A2P 10DLC brand and campaign, and the Apple and Google Wallet issuers.

**Switching gift cards on**, in this order:

1. [ ] Counsel approves the terms. Ask two things beside them: what happens to an unspent balance when a business closes or stops taking orders, and which states' rules on expiry and unclaimed money apply.
2. [ ] Set `GIFT_CARD_HASH_KEY` on staging, then production. **Never change it once a card has been sold:** no card sold before would work again.
3. [ ] Decide the lines marked "gift cards" below.
4. [ ] Ask for the switch `business_gift_cards`: staging first, then production.

**Decide.** Each works as written today; say which you want changed.

- [ ] **The fee on orders from AI assistants and from items in Search** is the one for customers Pantopus brought, as for Pantopus search. The other choice: the business's own lower rate.
- [ ] **A phone number proven on one account leaves any other account** that had it, and that account isn't told. The other choice: send it a notice.
- [ ] **Phone checks take US numbers only.** Opening other countries means allowing them at Twilio too.
- [ ] **Rewards come off card orders only**, never pay at pickup, and not with a mail coupon.
- [ ] **A reward with an end date runs out that many days after the customer's last counted order**, all of their rewards together. One given back after that date comes back already expired. The other choice: each reward keeps its own date.
- [ ] **A customer can cancel an order for a later day only until the business accepts it**; then the business cancels or refunds. The other choice: a cutoff, such as the day before. Stock is taken when the order is placed, not on the day.
- [ ] **An order for a later day with a mail coupon can't be accepted if the customer used that coupon elsewhere first.** The other choice: accept it at the full price, after asking them.
- [ ] **An assistant can work out roughly how many of an item are left** by asking for bigger bags, as anyone can in the bag today. The other choice: say only "fewer" above a small number.
- [ ] **The assistants' request limits are counted inside one server** and start again when it restarts. Fine with one server; a second needs a shared counter.
- [ ] *Gift cards:* **selling one costs the business the fee of an ordinary order, once, at the sale.** The other choice: the full rate on every card.
- [ ] *Gift cards:* **on an order paid partly by gift card, the gift card pays the goods first, then tax, then tip,** and Pantopus's percent is taken only on what the customer's own card pays.
- [ ] *Gift cards:* **every published business that takes card orders sells them** once they are on. The other choice: each business turns them on for itself.
- [ ] *Gift cards:* **for card orders only,** never pay at pickup. With a mail coupon on the order, 50 cents are left for the customer's own card.
- [ ] *Gift cards:* **an order paid in full by gift card doesn't count as a payment** in the customer list, the repeat filter and Insights. So a customer Pantopus brought stays at the higher fee until they pay by card; and a new customer whose very first order is paid that way goes on record as the business's own, at the lower fee. The other choice: count it like a card payment.
- [ ] *Gift cards:* **a guest's order paid in full by gift card can't be saved to an account later.** Changing that needs a small database change.
- [ ] *Gift cards:* **refunds fill the gift card first,** then the customer's card. The monthly statement lists gift-card sales and their tax apart from its totals. A stamp counts the part a gift card paid; buying a gift card earns none.

Not built, as you set: Track A (Dispatch), and Phase C2 (Tap to Pay, calendar sync, Wallet passes, text alerts).

## Real-World Dispatch, Stage 2: Track A (added December 20)

You asked on December 18 for Track A of Wave 2: Real-World Dispatch, Stage 2, in three parts, in your order. All of it is in `dev`, on the web, iPhone and Android, and goes to staging with it. **None of it reaches anyone until you switch it on:** three server switches, each a `FeatureFlag` row, decide who sees it, and in production all three stay off until you set them (the order is below). On staging they are on for the made-up test accounts only.

What works now, while the switches are on for a person:

- **Asking a local business (2A).** From "What do you need?" on Today, in their own words. Pantopus AI files the job, finds businesses near the home that do that trade (licensed ones only for a trade that needs a licence) and asks the ones the person picks, privately. The businesses quote with the quote form they already use (Wave C: price, deposit, visit window); the person approves one, pays the deposit, and the business sees the street and the access note only around the visit. Done work is written into the home's maintenance log. A past job can be booked again with the same business in one tap.
- **People near you who help (2B).** In Settings, "Ways I Can Help" starts with everything off. A verified adult can offer free favors (lend a tool, bring in a package, water plants, a quick pet check, jump a car) and, once their payouts are set up, paid help (pet care, tutoring, moving help, yard and snow, errands, tech setup; never a licensed trade). A request goes privately to a few of them; the first who says yes helps, and only that person sees the name and street. Paid help is held on the card first and charged when the person confirms it's done; Pantopus keeps 15%.
- **Crew Days (2B).** When a home asks for yard work and a crew is already coming within 0.3 mi, it is offered the same day. The crew prices each home on its own; each home approves its own price with a card hold. If the crew moves the day (weather), each home approves the new day or cancels with its hold let go. Nobody is told which homes or how many.
- **Selling, renting, lending and giving away things (2C).** "Sell, lend or give away something": a photo or three, a price and a private lowest offer (offers under it are turned away kindly and the owner never sees them), or a day rate with a refundable deposit, and pickup days once. Nothing is listed: someone asking "Looking for a jogging stroller under $120" is matched privately, or offered a quiet heads-up when one comes up. The card is held when the owner approves, the address and pickup note open only then, and the money moves when the person has it. A rental's deposit goes back on return, or the owner asks to keep part of it with a photo and the renter agrees or leaves it to the Pantopus team. A verified helper from the free-favor pool can collect a sale or a giveaway for the buyer.

No new tables, as you set: one schema change per part on the tables that were there. The Dispatch pull requests (titled "Dispatch 2A", "2B" and "2C") between [6201](https://github.com/WangPantopus/amber-lattice-4729/pull/6201) and [6267](https://github.com/WangPantopus/amber-lattice-4729/pull/6267).

**Checked together** on one local server and database on `dev`, with made-up people and businesses, Stripe's test mode and a stand-in for the model, in Chrome (1920 px and 375 px), the iPhone app in a simulator and the Android app in an emulator, as each person in a job, with reloads and relaunches (details: `~/pantopus-wave-2/status/walk-2A.md`, `walk-2B.md`, `walk-2C.md`):

- 2A: a gutter job asked from Today, quoted by two businesses, one released, a deposit paid (also with the app closed), the street and note opening only in the visit window, done, confirmed and written to the home's log; a plumbing job reaching only licensed businesses; a rebook; a teen, a blocked person and someone with no verified home refused; the access note never sent to the model; a server without the access key refusing notes and working otherwise.
- 2B: a favor from ask to confirm, with the helper seeing only the area until they said yes; $40 of paid help held, accepted, done and charged; a Crew Day joined, priced, approved, moved for rain and approved again; Ways I Can Help kept after a relaunch.
- 2C: a sale with a private floor ($40 turned away kindly, $60 approved, held, picked up, paid); lending a hedge trimmer out and back; a rental with two holds ($30 rent, $60 deposit), returned damaged, $20 of the deposit kept with the renter's agreement and $40 given back; a Demand Watch; a pickup by a helper; Pantopus AI finding items without ever giving out an owner or a street.
- Found on the way and fixed: a page that drew wrong on first load on the web ([6234](https://github.com/WangPantopus/amber-lattice-4729/pull/6234)); the web still asking for a deposit already paid ([6236](https://github.com/WangPantopus/amber-lattice-4729/pull/6236)); "lawn mowing and leaf cleanup" filed as cleaning ([6261](https://github.com/WangPantopus/amber-lattice-4729/pull/6261)); "70 bucks" read as words of the thing ([6263](https://github.com/WangPantopus/amber-lattice-4729/pull/6263)); "$0.00" on a free offer ([6264](https://github.com/WangPantopus/amber-lattice-4729/pull/6264)); "a tile saw for the bathroom" finding nothing ([6265](https://github.com/WangPantopus/amber-lattice-4729/pull/6265)); deposit words on a free borrow on the web ([6266](https://github.com/WangPantopus/amber-lattice-4729/pull/6266)); and on Android a rental's hand-over sheet saying nothing when a photo was missing ([6267](https://github.com/WangPantopus/amber-lattice-4729/pull/6267)).

Today's apps and production's server draw none of it, and with the switches off the server answers as if it didn't exist. The gigs and marketplace screens are untouched.

**Not checked:** a real model's answers (a stand-in played set turns); a real push on a phone; Apple Pay and Google Pay; payouts and transfers to a business's or helper's own account (the holds and the payout rules were checked on the payments); a bank dispute (the rig can't make one); staging and production themselves.

These are yours:

- [ ] **Set `DISPATCH_ACCESS_ENCRYPTION_KEY`** on staging, then production: a different value for each, made with `openssl rand -hex 32` ([release checklist](docs/release/prod-config-checklist.md), Appendix A). Set it before the switch goes on. To change it later, keep the old value as `DISPATCH_ACCESS_ENCRYPTION_KEY_PREV` until `scripts/reseal-addresses.js` says that it may go (the release checklist has the steps).
- [ ] **Walk it on staging** with your own test accounts first (ask for them to be added to the switches there).
- [ ] **Counsel reviews two things before the paid parts go on:** the terms for paid help by independent people (2B), and person-to-person rentals and sales, including whether Pantopus must collect sales tax as a facilitator (2C).
- [ ] **New store builds** carry the iPhone and Android screens. Older apps keep working and show none of it.
- [ ] **The gigs and marketplace screens stay as they are.** The plan says to retire them once all three parts prove out in production; that is your decision, after watching production, and nothing in this build removes or hides them.

**Switching it on**, in this order, staging first, then production:

1. [ ] `DISPATCH_ACCESS_ENCRYPTION_KEY` is set (above).
2. [ ] `real_world_dispatch`: asking businesses (2A), free favors and Crew Days (2B), and lending and giving away (2C). Start with chosen accounts, then everyone.
3. `real_world_dispatch_paid_help` (paid help by people near you) **stays off**: on December 23 you chose Gigs for that, so nobody sees two ways to ask for the same thing ("Gigs again").
4. [ ] After counsel: `real_world_dispatch_paid_goods` (selling and renting things). It needs the first switch on as well.
5. [ ] The search work for the day it goes on ([search guide](docs/seo/README.md)): words on `/businesses` and `/help`, and the store text. No page per request or item, ever.

**Decide.** Each works as written today; say which you want changed.

- [ ] **The fee on a quote that came through a request.** A business quoting a request pays its own-customer rate today (the quote form reads "Pantopus keeps (your own customer, 2%)" on the web and iPhone; on the test server every quote linked to a request was billed so, for example a $240 deposit invoice with a $4.80 fee), both for a business meeting the person for the first time and for a rebook. A Crew Day customer, though, is recorded as one Pantopus brought and its payment pays the Pantopus rate. Pick one reading for both; changing it is one argument in the code.
- [ ] **No refund window for the person once a deposit is paid.** They can't call the job off alone after that: they message the business or use "Something's wrong" (the payout is held and the team is told). They can always take the access note back. The other choice: a window in which they get the deposit back.
- [ ] **Paid help and a Crew Day can be called off free, with the whole hold let go, up to and while the work is under way.** The other choice: no free cancel once the helper or crew has started.
- [ ] **A Crew Day is at most five days ahead and one day long,** because a card hold lasts seven. Further ahead needs a different way of holding the money.
- [ ] **A hold about to lapse is charged early and kept back** until the person confirms, so they may see a charge before the work is confirmed.
- [ ] **Paid help pays Pantopus 15%;** the card fee is Pantopus's. **A deposit kept for damage pays no fee** (it covers a loss, it isn't a sale).
- [ ] **"Licensed" is read narrowly.** A job in a trade that needs a licence goes only to a business with a contractor licence in its own registry records that is in force and not ended, with bond and insurance not cancelled, and whose own words name that trade. Construction, or a home project that names no trade, takes only a general contractor's licence; a job naming two licensed trades needs a licence for each; a business with no record the server can read is not asked. This is the safest reading of the rule that licensed work goes only to licensed businesses: say if you want it narrower or wider.
- [ ] **Blocks are read between the person and the business account,** not each member of the business's team.
- [ ] **Every ask needs a verified home,** buying something included. A teen without one is refused for the home before their age.
- [ ] **Businesses are read from the nearest 200 of each kind,** so in a dense place a trade farther out can be missed.
- [ ] **Proof photos a business leaves count against the home's storage** (up to six 10 MB photos a job), and a log entry the household later deletes simply reads as no entry on the job.
- [ ] **A job a bank dispute paused can still be confirmed by the person;** nothing is paid out while the dispute is open.
- [ ] **A buyer's question about an item goes to the model with the item's own public facts only,** and is kept nowhere.

## Easier navigation: side menu, Orders, bookings & rewards, Pay & Wallet and Business Mode (added December 20)

You asked on December 20 for Pantopus to be the easiest app to find your way around, from your spec and prototype, without removing or breaking anything. All of it is in `dev`, on the web, iPhone and Android, and goes to staging with it. It is on for everyone once there: no new switch and no database change; on the server only two things changed, what the assistant knows about the menus and how the business map reads a wide view. What each screen holds now, and where every older row went, is in [docs/product/nav-simplification](docs/product/nav-simplification/README.md).

In short:

- **Side menu (☰), action first:** `Switch ⌄` on the top card, a one-tap `Open <Business> · N new` chip, `Active now` only when something needs the person, then DO (Order, book & shop · Post or ask · Pay & Wallet), ACTIVITY (Orders, bookings & rewards), MY PLACES (homes, businesses, Connections), More (every older row, under its old gate) and `Settings | Help`.
- **Orders, bookings & rewards** in place of To pay, My orders, Orders & receipts, My bookings and Rewards; **Pay & Wallet** (Pay · Request · Scan QR) in place of Wallet & Payments. Old links open the matching segment.
- **🔍 and + on Today and Pulse**, a quick strip under the house on Today, and Needs you listing ready orders, bills, quotes and new business orders. Every Today card stays; the Personal bottom bar is unchanged.
- **Business Mode:** on the apps, a business's own bottom bar Home · Orders · Catalog · Money · Customers (by permission: counter staff never see Money) and a six-row setup menu with `← Back to Personal`; on the web, the same five pillars in the business sidebar and sub-tabs in the page.

**Second round (December 21 and 22).** You asked what else could be better. Every screen was compared again with your spec and prototype, this time with production's own switches on (the first check had the business map and mail campaigns off, which production has on), and the gaps were closed. Nothing was removed.

Easier now:

- **Today:** Needs you sits right under the house, above the hourly forecast, in the same words on the three apps, and no longer pushes your older reminders out.
- **Order, book & shop** is one page behind every way in: search, Order pickup, Book a service, Ask for a quote, what you ordered before, then the businesses, each with its own button. Map is one tap inside and has a way back. Where few businesses are on Pantopus yet, "More businesses nearby" lists places from the map, to look at only.
- **A business's Home opens on the counter:** what waits (new orders, booking requests, quotes asked), then Take payment · Mark sold out · Send invoice or quote · Post a Moment, and each button does the thing itself. The setup steps fold away. Money starts with Counter QR · Pay link · Send invoice. Tabs show counts ("Orders 2").
- **The menu** shows the person's photo, or the business's logo and whole name, whether the business is open for orders, and its live page one tap away.
- **On the phones** Delete account has its own row in Settings (the older way still works, and the store page and help name both), Back returns to the tab you came from, and a chat notification opens over the business tab.
- **A business's Activity log** says what happened in words ("Accepted an order: P-101") instead of the server's codes.

Repaired:

- **A business's booking setup belonged to the person signed in.** "Connect Stripe" there set up the owner's own payout account instead of the shop's, and its reminders and booking limits opened the owner's own. **This is in production today, on the web and the phones,** until this is promoted and the new apps are out ([6611](https://github.com/WangPantopus/amber-lattice-4729/pull/6611)).
- **Order, book & shop on the web** ran off the side of a phone screen, and with the business map on, every way in opened the bare map instead of the page. Only on staging, never in production.
- **The business map could stop the server.** Opened by somebody without a home, it asked for the whole country at once, and the server answered nobody meanwhile. It came with the new business catalog, so it was on staging and never in production ([6544](https://github.com/WangPantopus/amber-lattice-4729/pull/6544)).
- **The narrow icon menu on a computer** opened under the pointer with its rows moved, so a click could open the page above the one you aimed at ([6546](https://github.com/WangPantopus/amber-lattice-4729/pull/6546)).
- **The assistant** knows the new menu, where the older rows went, and the Pulse each person has.

**Checked together** on one local server and database on `dev` with made-up people and businesses (a beginner with and without a home, a customer with a ready order, a bill, a booking, a punch card and a quote, a bakery owner with two new orders, an owner of two businesses, counter-only staff, and a person with Pulse, reinvented off), in Chrome at 1920 px and 375 px, the iPhone app in a simulator and the Android app in an emulator, Light and Dark, Large Text on iPhone, with relaunches (Business Mode remembered, Personal bar order unchanged), every old link and notification address, and against the production server's code (`master`), where new parts hide instead of breaking. Details: `~/pantopus-nav-simplification/status/walk-final.md`. Found on the way and fixed: the Orders tab showing an error against the older server and long business names squeezed in the web menu ([6282](https://github.com/WangPantopus/amber-lattice-4729/pull/6282)); "Active now" leaving out waiting quotes on iPhone ([6283](https://github.com/WangPantopus/amber-lattice-4729/pull/6283)); a personal link opened in Business Mode staying inside it, and a new-order notification tapped on a closed app opening outside Business Mode ([6294](https://github.com/WangPantopus/amber-lattice-4729/pull/6294) Android, [6403](https://github.com/WangPantopus/amber-lattice-4729/pull/6403) iPhone).

**Not checked:** real phones and real pushes; staging and production themselves; Pay & Wallet past the iPhone's own passcode prompt (it asks for the phone's passcode first, as Wallet & Payments did).

**The second round, checked** (December 22) on a local server brought to `dev`'s newest code and database changes, with the same made-up people and businesses and production's own switches, each of them also off for one person: the web's production build at phone, tablet and computer widths, the iPhone app in a simulator, and the Android app in an emulator on a GitHub machine, as you allowed. Every row of the web's old menus and pages, and every text and way into a screen of the two older apps, was compared with the new ones: nothing is gone that wasn't meant to move. Old links and notifications still open the right place. All three new apps were also used against production's server of today: what it doesn't have yet stays away. Details: `~/pantopus-nav-simplification/status/walk-round2.md`.

**Where it stands on December 22.** Both rounds are in `dev`, on the server, the web, iPhone and Android. The last pass over both phones is done: on the iPhone, Today with the house and with At home | Around you, a pickup order's card on the Lock Screen, and the app against production's server; on Android the real map, and the pages that lead to Stripe, opened and left again. It found one thing, which is repaired: on Android a word taken from Order, book & shop to the map showed no pins for the businesses on Pantopus.

**Not checked in the second round:** real phones and real pushes; staging and production themselves (a search over the whole country on staging needs your own sign-in); a real Stripe account.

These are yours:

- [ ] **Walk it on staging** (staging.pantopus.com; the phones need a build made from `dev`): the side menu, Orders, bookings & rewards, Pay & Wallet, 🔍 and + on Today and Pulse, Order, book & shop, and Business Mode with your own business (and a staff account without Money access, if you have one).
- [ ] **New store builds** carry the iPhone and Android screens, and the payout repair for the phones. Today's store apps keep their current menus and keep working against the new server.
- [ ] **Promote `dev` to `master`** when staging looks right (one merge-commit PR, as always). The web changes go live with it, the payout repair among them.
- [ ] **After that, owners who pressed "Connect Stripe" in a business's booking setup press it once more.** What they set up before is their own account; the business still has none. The page now shows only the business's.

**Decide.** Each works as written today; say which you want changed.

- [ ] **The new Pulse's +.** It kept your own + chooser (a Moment, a post, with how long each lasts) and gained "Start a Plan", "Find help or quotes" and the "Posting for <Business>?" line under them, instead of the spec's plain four-tile sheet. It has no second +, and a shopping-bag "Order, book & shop" button sits beside 💬 (two magnifiers would have sat side by side).
- [ ] **Rows the spec did not name** (Search, My Pulse, Support Trains, Beacon, listings, tasks and bids where those are on) are in a collapsed **More** group, so nothing disappears. Since the second round the desktop web sidebar does the same with Scheduling, Audience and My Beacon.
- [ ] **Counter staff.** The spec's example shows Home · Orders · Catalog, but staff can open the punch card today, so they also get Customers (Reviews, Loyalty & Offers). They never see Money.
- [ ] **One set of words on all three apps** where the docs differed: Catalog's sub-tabs "Items & stock · Hours & booking · Registers", and the exit "← Back to Personal".
- [ ] **What "Active now" counts,** the same on all three apps: pickup orders ready and in progress, bills to pay, bookings today, new booking times to answer, quotes waiting and requests to answer.
- [ ] **Universal links on iPhone.** Emailed `pantopus.com/app/...` links opened Safari, not the app. Since December 25, on `dev`, a chat and a card you sent open in the app. **Yours:** an invoice and My bookings open there too once `IOS_CHECKOUT_LINKS=1` is set on Vercel, the step you already have for payment links, and not before the new iPhone app is out: today's store apps have bookings hidden, and a bank sends someone who is paying in Safari back to their invoice.
- [ ] **Large Text on iPhone.** The side menu's text keeps its size at Large Text, as before this build; the screens behind it grow. Say if the menu should grow too.
- [ ] **A business's Money has no search and no PDF statement.** Your spec names both; the server has neither yet (a month's statement comes as a spreadsheet). Say if you want them built.
- [ ] **"Mark sold out" on the Home of a business that only sells services** opens a list with nothing to switch off. It stays, because your spec shows the four buttons always; say if it should be hidden there.
- [ ] **A pickup order's receipt is on the order,** under Orders, and not in Receipts, which holds bills, bookings, quotes, session packages and plans. Say if you want it in both.
- [ ] **Gift cards on the phones.** People can buy and use them there; a business can set them up only on the web. Say if you want that screen in the apps.
- [x] **One sentence in both phone apps' cookie policy** said "Analytics is opt-in via Settings → Privacy", and there was no such setting. (You asked for the setting on December 25: "Share how I use Pantopus", off for everyone until they turn it on. It is on the website and in both apps; the phones carry it with their next store builds.)
- [ ] **Yours, about that setting:** read its words and the new ones in both policies (Settings → Privacy, and "Usage and device data" on the privacy page). While it is off, what an app reports is counted without the account, so on the Funnel page "people" counts only those who share; the counts stay whole. Earlier rows that carry an account stay as they are: say if they should be unlinked too.
- [x] **Two of the small things, December 25, on `dev`:** on a phone-wide browser the first business in Order, book & shop comes about 105 px higher, with the filters and the order behind one `Filters` button; and in dark the name of a searched place in Pulse can be read.
- [x] **Two more on the iPhone, December 25, on `dev`:** the small labels on Pay & Wallet's balance card can be read in dark, and one review is "1 review", also to VoiceOver. They reach people with the next store build.
- [ ] **Small things left for later:** the arrow keys don't move along a strip of tabs; the small "CHRISTMAS" line on the Christmas card is a little faint; in a window 1,024 to about 1,180 px wide the messages button covers the right end of `Save package` (as before this build); on the web, someone who may not change a business's services still finds `Limits & notice` on the hours page and is refused only at `Done` (also older); on the iPhone, a business's Booking settings say `Stripe · connected` on the row while the page behind it says `Account setup incomplete` (older than this build); without a connection the iPhone's offline strip on Hours & booking stands under the two rows, not at the top; on the iPhone, a link to the locations of a business that isn't yours says `Couldn't load locations` instead of saying that you can't open it.

## Pulse, made simple: step 1 (added December 21)

*7 finished: [see them](docs/next-steps/done.md#pulse-made-simple-step-1-added-december-21).*

You asked for Pulse and Moments to be easy to use and good to scroll and post in. The walk through all three apps found that people couldn't get to the list or trust its order. You approved the first step the same day, and it is built on the web, iPhone and Android. [What was wrong, what changed and the rules that hold now](docs/product/pulse-made-simple-2026-12-21/README.md).

It is for everyone with the new Pulse on, which is everyone in production, so the website changes with your next promotion and the phones with their next store builds. The older Pulse is as it was.

**Checked** by using all three apps on one local server with made-up people; the page above says how. **Not checked:** real phones, real pushes, and staging and production in use.

These are yours:

- [ ] **Try it on staging** with the website on a phone: swipe up in the list, open a post with one tap, post something and see it come first.
- [ ] **Promote `dev` to `master`** when it looks right. The website changes for everyone with it.
- [ ] **New store builds, after that promotion,** carry the iPhone and Android parts. Apps already in the stores keep working as they do now.
- [ ] **A minute on a real Android phone:** move the map a little and see that the list keeps its place, then tap a pin and see its post come up. The emulator can't move the map.
- [ ] **Look at the admin Funnel page** about two weeks after the new builds are out: how many of the Moments and Posts that people begin get posted, and where the others stop.

**Decide.** None of this is built.

- [x] **Step 2, one way to post:** Post opens on the words, with the full form behind "More options". (You asked for it on December 25. It is on the website, iPhone and Android; the phones carry it with their next store builds. [How it works](docs/product/pulse-made-simple-2026-12-21/README.md#step-2-post-opens-on-the-words-december-25-2026).)
- [ ] **Step 3, a reason to come back:** a question from someone you know waits at the top until it's answered, "Mark solved" comes to the phones, and a card offers only the reactions that fit. It changes the order our public page prints, and your five words of November 26.

**Found on the way, not from this work and not changed:**

- [x] **The website asked for the location by itself on a first visit.** Until the switch's answer is known, a new device shows the older Pulse for a moment, and that one asked at once. On November 30 you decided that Pulse asks only on a tap. (Repaired December 25, on `dev`: Pulse, Plans and Order, book & shop shared the fault, and none of them asks before a tap now. Someone who already allowed it is placed at once, as before. Tasks and the Marketplace, both off, still ask as they open.)

## Big screens: iPad and the iPhone Duo (added December 21)

The iPhone app only; ordinary iPhones look as they do today. The plan is `docs/ios-big-screen-fix-plan-2026-12-20.md` on the branch `feature/big-screens`, where the work collects before it goes to `dev`.

- [ ] **Merge what is open.** On December 21, 96 pull requests were open for it: 88 into the branch and 8 on top of those. Three are drafts ([#6398](https://github.com/WangPantopus/amber-lattice-4729/pull/6398), [#6399](https://github.com/WangPantopus/amber-lattice-4729/pull/6399), [#6476](https://github.com/WangPantopus/amber-lattice-4729/pull/6476)) and one conflicts ([#6468](https://github.com/WangPantopus/amber-lattice-4729/pull/6468)).
- [ ] **Run the branch's checks again.** Its last run is red only because GitHub had no Mac to run it on.
- [ ] **Walk it end to end** on the iPad and Duo simulators, as the plan's last stage says, then open one pull request into `dev`.
- [ ] **Yours:** a look on a real iPad, once a staging build carries it.

## An order or a task on the lock screen (added December 21)

*3 finished: [see them](docs/next-steps/done.md#an-order-or-a-task-on-the-lock-screen-added-december-21).*

While a pickup order or a task moves on, its card on the lock screen keeps up with the app closed: Live Activities on the iPhone, an ongoing notification on Android. The card shows the step and the time, never items, prices or addresses. How it works, and how to add another kind: [docs/product/live-cards](docs/product/live-cards/README.md).

- [ ] **Yours, once both apps have new store builds:** order something for pickup on your own phones, lock them, and have the shop move the order on. On Android 16 or later the card should sit at the top of the lock screen, with the time in the status bar.
- [ ] Not checked: real phones, and real Apple and Google delivery from a hosted server.
- [ ] Next, if you want it: starting a card while the app is closed. Until then an order for a later day, or one placed on the web, gets its card when the app is next opened. A plan about to start and new orders for a business need the same piece.

## County home records: sources that stopped (added December 21)

*1 finished: [see them](docs/next-steps/done.md#county-home-records-sources-that-stopped-added-december-21).*

The county records on a home's page come from builds that run by themselves on set days, from `master`.

- [ ] **Repair the sources that stopped answering.** 12 of the 15 scheduled runs since December 10 failed, so about 35 counties and Massachusetts keep the records they already had. People still see those records; once a county passes its date, the page says they are the newest we have. Stopped: Oklahoma County OK; Massachusetts; five counties in Minnesota; 15 in North Carolina from the state's file, plus Mecklenburg and Lincoln; San Bernardino CA; Franklin, Montgomery and Hamilton OH; Fort Bend and Ector TX; Osceola FL. Probably also Riverside CA, Cuyahoga OH, Liberty and Bell TX, and St. Charles MO. A session has been on this since December 21.
- [ ] **Yours: promote the repairs before January 9**, or run those sources by hand. Oklahoma County tries again every Wednesday; the others try once a month, next from the evening of January 9 to January 20.
## Business catalog, second version (added December 21, updated December 22)

*1 finished: [see them](docs/next-steps/done.md#business-catalog-second-version-added-december-21-updated-december-22).*

Better addresses and pins, businesses the catalog misses, and ways for people to correct a listing. Every step is built and on `dev`, with admin pages for reports, suggestions and corrections ([#6473](https://github.com/WangPantopus/amber-lattice-4729/pull/6473)). You gave the legal sign-off for pins from public permits (Step 5) and for reading businesses' own websites (Step 7b) on December 21, and both are in. What was built, what was checked and what is left is in [the handoff](docs/product/business-catalog-v2/06-handoff-and-status.md).

- [ ] **Yours: promote,** at the latest before December 26, 1:17 AM Pacific, best before December 24, 7:17 AM. The monthly build runs from `master` on the 26th. AllThePlaces, which lists the chains' stores, changed its file format on December 19, and only the build on `dev` reads it ([#6633](https://github.com/WangPantopus/amber-lattice-4729/pull/6633)). Without the promotion the build finds half of the stores and refuses its own file, and the live one stays as it is. The repair for the SEC's list of about 46,000 advisers, which was skipped on December 8 and 9, has been on `dev` since December 22 ([#5924](https://github.com/WangPantopus/amber-lattice-4729/pull/5924)).
- [ ] **Yours, after the promotion:** GitHub → Actions → **Address Registry** → Run workflow, branch `master`, as it stands (about 1 h 40 min). Checked addresses and permit pins come from it. The run of December 24 failed because it asked for a release its source had deleted ([#7081](https://github.com/WangPantopus/amber-lattice-4729/pull/7081) repairs it), so on a `master` without that repair it fails again. Its settings are all there; nothing to add.
- [ ] **Yours, after those two:** one catalog build by hand (three to four hours, free): Actions → **Business Catalog** → Run workflow, branch `master`, states empty, both boxes on. Start it when the address registry's run is done; started earlier it works too, only without checked addresses until the next build. A session can check the settings first in 12 minutes (the same run with states `WA,OR` and both boxes off). The biggest source took in 2.3 million more US entries in December, which puts the total about 5% above the December 9 file, and 5% is the most the build publishes by itself. A rehearsal on December 22 was read for it: every state grew, and nothing is missing. The December 26 build then passes on its own. If you skip this and that build stops with "Total rows moved", nothing breaks: the map keeps the file it has.
- [ ] **Yours, after the promotion:** Actions → **Places Index** → Run workflow, branch `master`, "Publish" on, once (about an hour, free). Its December run was cut off on a slow day, so the map still shows November's OpenStreetMap places. The servers then read them from S3.
- [ ] **Yours, to decide: shops hidden by a guess.** About 24,500 listings in the two states show no street or pin because some official record at the same address looks run from home. Many are ordinary shops, but showing them would also show some people's homes, so nothing changes without your clear yes (same section).
- [ ] **Yours, when you want Foursquare's own data:** the Foursquare token (its line is under "Fast business onboarding"). Its file holds many more old entries like those above, and by that decision they will show too. The API server's 80 GB of disk are enough for one change at a time then too; 100 GB ($1.60 more a month) would leave room for a second build within a day. The first build with it grows the total by more than the build allows by itself: read its report, then run it by hand with "accept changes" on.
- [ ] **Yours, optional, no hurry:** `WDC_PARQUET_S3_URI`, businesses' addresses from a public web crawl of late 2024. The file has to be made and uploaded first; a session can prepare it when you want it.

## Every business in every search (added December 22)

*2 finished: [see them](docs/next-steps/done.md#every-business-in-every-search-added-december-22).*

You asked for every business Pantopus knows to be found from every search. It is in `dev` since December 22, on the web, iPhone and Android ([#6613](https://github.com/WangPantopus/amber-lattice-4729/pull/6613), after Pulse's one search box, [#6439](https://github.com/WangPantopus/amber-lattice-4729/pull/6439)): the business map, Order, book & shop, Discover, the global search, Pulse's suggestions and Ask the Map, and the place picker of posts, Moments and plans. It has no switch of its own. Businesses that aren't on Pantopus show only to people who have the business map (`business_map`).

- [ ] **Yours, on staging, with an account that has the business map:** ask Pulse for "best coffee in camas" and read the answer. The AI's own words were never seen here: the test computer has no key, so only the plain answer was checked.
- [ ] **Yours, on real phones:** the business map in a signed Android build (Google's map needs the release key) and on an iPhone.
- A listing's link opens the iPhone app only with the next app version after a promotion. Until then it opens the website.
- Not seen here: an iPad with the list beside the map. The big screens' build changes that very part and looks at it.
- Left as they are: a shop only OpenStreetMap knows isn't found more than about 10 miles from the middle of a county-wide view, until the map is closer. A business on Pantopus and its old listing can both stand on the map. On the iPhone, "Not you?" on the sign-in page forgets a link that was waiting to open, and Back from a listing opened in Pulse leads to Place.

## Business data check (added December 24)

You asked whether we hold every US business and what is broken on the server side. We hold about 73% of the businesses the Census counts, when no state counts above 100%; the build's own headline of 84% is too high. Most of what was found wrong is repaired in `dev`: [#7081](https://github.com/WangPantopus/amber-lattice-4729/pull/7081), [#7084](https://github.com/WangPantopus/amber-lattice-4729/pull/7084), [#7089](https://github.com/WangPantopus/amber-lattice-4729/pull/7089), [#7090](https://github.com/WangPantopus/amber-lattice-4729/pull/7090), [#7091](https://github.com/WangPantopus/amber-lattice-4729/pull/7091) and [#7092](https://github.com/WangPantopus/amber-lattice-4729/pull/7092).

- [ ] **Yours, free, the biggest gain left: Florida's company list** (about 1.8 million businesses short there). You signed off on it on December 27; the build only needs the login that Florida shows everybody on [its download page](https://dos.fl.gov/sunbiz/other-services/data-downloads/quarterly-data/). Add it at GitHub → Settings → Secrets and variables → Actions as `FL_SUNBIZ_SFTP_USER` and `FL_SUNBIZ_SFTP_PASSWORD`.
- [ ] **Yours, after the next promotion: one catalog build by hand.** The lists added on December 27 and 28 grow the total by far more than the 5% the build publishes by itself, so the one of January 26 would refuse its own file and leave the old one up. Actions → **Business Catalog** → Run workflow, branch `master`, states empty, both boxes on. Do it once the Florida login is in, so one run covers both.
- [ ] **Yours, optional and free:** an account and a key at [SAM.gov](https://sam.gov) for the 650,000 to 800,000 companies registered to work with the government. A session writes the reader when the key is there.
- [ ] **Yours, free, ten minutes, then every two or three months: Illinois's companies.** The state gives its whole list away, but its site forbids programs, so a person has to click. From [its data page](https://www.ilsos.gov/data/bus-serv-home.html) download four files, two under "Corporations Bulk Data" and two under "LLC Bulk Data", each time **Master** and **Company Name**: `cdxallmst.zip`, `cdxallnam.zip`, `llcallmst.zip` and `llcallnam.zip`. Don't unzip or rename them (Safari unzips by itself: turn off "Open safe files after downloading" first, or use Chrome). Then in the AWS console open S3 → `pantopus-business-catalog`, make the folder `manual`, in it the folder `il_sos`, and upload the four there. Later uploads replace them. The next catalog build reads them by itself, and its summary says how old they are and when it is time again. Do it before the build by hand above, so that one covers it.
- **Free lists left out on purpose:** Philadelphia's activity licences (never expire, no addresses), Orlando (its terms forbid it), Broward County (mostly old rows) and Illinois's professional licences (a share-alike licence the catalog keeps out).
- **Puerto Rico, Guam, the US Virgin Islands, the Northern Mariana Islands and American Samoa are in**, as you decided on December 24 ([#7140](https://github.com/WangPantopus/amber-lattice-4729/pull/7140)). They come with the first catalog build after your promotion, by hand or by itself: a test build had about 147,600 live businesses there, 99,500 of them with a place listing. The 73% above stays about the fifty states and DC, because on the islands the Census counts only employers. No island publishes a list of its companies that we read, and addresses there are probably not checked against a register: the file we get them from has none.
- [ ] **Before Square or Shopify is switched on:** something sold on Pantopus isn't taken off the register's own count, so the next sync can put it back on sale. The repair needs a Square and a Shopify test account, which are yours to make.
- **Not built, for you to choose:** SKU and barcode, a count per size or color, a count per location, tax per item or per location. Most need a new table.
- **Left as they are:** "Open now" finds only listings whose hours we have (about 3%). A search for a plumber or another trade that works from home finds it only when the middle of its ZIP is in view. Item search knows a business's main location only. A register connected again doubles two items that have the same name.

## Search, checked everywhere (added December 24)

*Finished: [see it](docs/next-steps/done.md#search-checked-everywhere-added-december-24).*

You asked on December 24 that every search work as designed and be simple: an address, a person, a post, a business, a task, a plan, your mail, your home. It is on by itself, with no switch. It needs two database migrations, `20261224121500_search_words` and `20261225071500_chat_search_any_order`.

- [ ] **Yours, on real phones:** type an address on the Pulse map, press Search, and see the map go there. Then type a name with an apostrophe (O'Brien, Joe's) in Mail and in Messages.
- Not checked here: Google's and Apple's real maps on phones, and the address service with a real key on our own server (a stand-in answered with rows like the real ones).
- Left as it is: a word with an accent inside a message needs its accent typed ("café", not "cafe"). People, tasks and the other searches don't need it.
- Tasks and the Marketplace match every word but don't forgive typing mistakes, as people and businesses do. A business inbox searches only the conversations it has loaded, and says so.
- Two more, both in features that are off for now: on the phones the Marketplace searches when you press Search, not as you type; and the Tasks search box offers "areas", which it can't look up.

## Search finds a screen (added December 25)

You said "Build it" on December 25. Typing "my receipts", "garbage day" or "invite my wife" in search now shows a **Go to** row that opens that screen, on the web, iPhone and Android, without AI and only for what the person may open. [What it does and how to add a screen](docs/product/nav-simplification/README.md). It is on for everyone once promoted: no switch and no database change. The website and server change with your promotion; the phones need new store builds.

- [ ] **Yours, on staging:** type ten things in your own words, in 🔍 and in the search under More, and write down any that find nothing. New words are added on the server, without a new app.
- The walk as a new person is done (December 25). It found eight faults and you said "Fix all eight". On the server and the website: a co-admin partner can open the home's tasks ([#7276](https://github.com/WangPantopus/amber-lattice-4729/pull/7276)); "Order", "Book" and "Ask for a quote" show only where people can ([#7275](https://github.com/WangPantopus/amber-lattice-4729/pull/7275), [#7280](https://github.com/WangPantopus/amber-lattice-4729/pull/7280)); posting from Today, the pickup link, the homepage's plan and the assistant's post ([#7279](https://github.com/WangPantopus/amber-lattice-4729/pull/7279)); and a guest's words reach the plan's host. A review of the phone apps found one more: sizes typed for a new item could be lost ([#7338](https://github.com/WangPantopus/amber-lattice-4729/pull/7338)). The iPhone and iPad ([#7332](https://github.com/WangPantopus/amber-lattice-4729/pull/7332)) and Android ([#7353](https://github.com/WangPantopus/amber-lattice-4729/pull/7353)) have the same repairs, in `dev`, for the 3.0.0 apps. Tried on staging with made-up people, except the partner's tasks and the pickup link, which need a home. Not checked: physical phones, the open iPhone Duo, an iPad on its side.
- [ ] **Yours, when convenient:** staging's website has no `business_directory`, so "Order, book & shop" shows a search of profiles there instead of shops. Production has it. How to set it is in the [flags doc](docs/launch-scope-flags-2026-10-01.md#switching-a-feature-back-on).
- Partners who already accepted get the tasks with the release. A co-admin invitation still unanswered then has to be sent again.
- Next, as agreed: your ten-person test, then one round of fixes for what it finds.
- Left as it is: "Find a plumber" and the like go to the businesses the search already finds. A few searches ("sell something", "group chat", "property tax comparison") show their row only where that feature is on for the person.

## Upgrades due (added December 21)

- [ ] **Next.js 16 for the website**, before January 31, when security fixes for version 15 end. A session has been on this since December 21.
- [ ] **Node 24 for the server and the scripts**, before April 30, when support for Node 22 ends.
- [ ] **Claude Sonnet 5.6** for the assistant, released December 21 at the same price as 5.5. Nothing forces it: 5.5 stays until at least September 28, 2027. Check the assistant's requests first, since 5.6 always thinks and limits forced tools and prefilled answers.
- [ ] **Android's libraries** date from late 2024, and the app still compiles against API 35, because the screenshot tests' tool (Paparazzi 1.3.5) goes no further.

## Gigs again (added December 23)

*5 finished: [see them](docs/next-steps/done.md#gigs-again-added-december-23).*

You asked on December 23 what stops the old Gigs (tasks people post for others to do, launch key `open_gigs`) from coming back, then said to start the fixes. With the key on, the old flow still works on `dev`: checked in Chrome on a local server and database with a stand-in for Stripe, a $50 task went from posting to bid, card hold, work done and charge ($7.50 to Pantopus, $42.50 to the worker).

**Set prices instead of bidding (your "Yes, build it", December 23).** The poster names a price beside a typical range, helpers say yes to it or suggest a higher one once, and the poster picks within 12 hours. "Need now" goes to the first person with a verified home, and the money is held on the poster's saved card the moment they accept. If a job is bigger than described the helper can ask for one new price before starting, or leave without a mark. Quotes stay for licensed and large work. The older bidding stays in the code, unused. Rules: [docs/product/gigs-set-prices](docs/product/gigs-set-prices/README.md).

These are yours, before the key goes on in production:

- [ ] **Counsel** on paid help by independent people, now for Gigs (the review written under Real-World Dispatch).
- [ ] **The real-money check** in section 0 (one real card payment, a refund, the bank payout).
- [ ] **Home inspectors:** no state record we read lists them, so nobody can bid on a "Home Inspector" task yet. Say if that category should go, or if a poster may choose anyone.
- [ ] Then `open_gigs` on the staging server and website, a walk there, the promotion, the production server and website, and new store builds that carry the key.

Not done yet: the search work for Gigs ([search guide](docs/seo/README.md)).

## Voice calls (added December 24)

Two connected people call each other from their chat, on the web, iPhone and Android. How it works and where it lives: [the product note](docs/product/voice-calls-2026-12-24.md). It has no switch: until a relay is set up, no app shows the phone button and nothing rings.

- [ ] **Yours, first: the relay** the sound goes through. Recommended: Cloudflare Realtime TURN, free for the first 1,000 GB a month (about 1.3 million call minutes), then $0.05 per GB ([its page](https://developers.cloudflare.com/realtime/turn/faq/), read December 24). Create a TURN key in Cloudflare's dashboard under Realtime, or in a terminal with `npx cf realtime turn keys create --name pantopus-staging` ([their guide](https://developers.cloudflare.com/realtime/turn/generate-credentials/)). It gives a key id (`uid`) and a `secret`. On the staging server's environment set `CALL_ICE_URL=https://rtc.live.cloudflare.com/v1/turn/keys/<uid>/credentials/generate-ice-servers` and `CALL_ICE_TOKEN=<secret>`, then restart. The same for production when you promote, with a key of its own.
- [ ] **Yours, on two real phones on staging, before the stores:** an iPhone that is locked and one whose app is closed must ring like a phone call; an Android phone the same. Then: one phone on cellular, walking from Wi-Fi to cellular during a call, a real phone call coming in, a Bluetooth headset, the speaker. None of this can be checked on a simulator.
- [ ] **Yours, Google Play Console,** with the first build that has calls: Policy → App content. Foreground service types: `phoneCall` (use: calling) and `microphone` (use: background audio during a call), each with a short screen recording of a call. Full-screen intent: yes, for receiving calls.
- [ ] **Yours, App Store Connect,** with that build: in the review notes, say that voice calls need two connected accounts and give the reviewer two. The app now asks for the background modes Voice over IP and Audio, both for calls. The push key you have covers call pushes; Apple needs nothing new for it.
- Nothing changes in either store's privacy answers: live sound that is passed on and never kept isn't "collected", and the line a call leaves is a message. The website's privacy page has a new line about calls; it goes live with your promotion.
- The microphone question on iPhone now also names voice calls.

## Confirm a home without documents (added December 24)

One switch, `home_verify_v2`, off everywhere until you say so. With it off, every screen and answer is what it was. The rules, the words and the server's answers are in [the build contract](docs/product/home-verify-v2/README.md).

- What it adds, once on: a phone check that reads either spelling of Twilio's answer; an ID and selfie for people who live at a home; a second reading at home that has to be on another night; owners confirmed by an ID that matches the county's owner of record, with 7 days in which the people at the home can object; and a question after a recorded sale.
- Stricter than what you were first told: an owner's name alone isn't enough, because two people can share one. The ID also has to show that home, or a middle name has to agree. A landlord or a recent buyer whose ID shows another address usually needs a document.
- Not full proof yet: two automatic checks for people who aren't owners. You agreed to wait for the test with real people.
- **Where it stands (December 24):** everything is built and in `dev`, switched off: the server, the web, Android, iPhone, iPad and Duo ([#7097](https://github.com/WangPantopus/amber-lattice-4729/pull/7097), [#7109](https://github.com/WangPantopus/amber-lattice-4729/pull/7109), [#7123](https://github.com/WangPantopus/amber-lattice-4729/pull/7123), [#7128](https://github.com/WangPantopus/amber-lattice-4729/pull/7128), [#7100](https://github.com/WangPantopus/amber-lattice-4729/pull/7100), [#7148](https://github.com/WangPantopus/amber-lattice-4729/pull/7148)). With the switch off, each app was compared with the app from before and looks the same.
- Tested with made-up people on two apps at a time: the owner on iPhone, web and Android, and someone else at the home objecting on another one. The words, the date and the result were the same everywhere. That test found one fault, now fixed: after an objection, the owner's Place said "Owner check stopped", which gave away that somebody at the home had objected.
- Left for later: on phones, someone who allowed location "Only this time" isn't asked again, so the night reading is skipped and their mark comes off after 14 days (they are told then). A line on Place would say it sooner.

Yours, before the switch goes on. Nothing in the build waits for them:

- [ ] **Twilio:** the account, a Verify service, and its keys on staging and production (the same step as under November 17 above).
- [ ] **`FAST_CHECK_PHONE_HASH_KEY` last,** right after `home_verify_v2` goes on, and not before. November's phone check is switched on in production and only lacks its keys: with the Twilio keys and this one set it would start by itself, and it tells people the wrong thing ("the phone company's records") and may turn everyone away (it reads one of Twilio's two spellings). Checking a phone for a business claim or for paying at pickup doesn't need this key; those use `PHONE_HASH_KEY`.
- [ ] **RentCast or Realie:** an account, their written yes to checking a person's own claim, then `HOME_TITLE_PROVIDER` and the key on the servers. Until then every owner goes to a person with a document, as today.
- [ ] **Stripe Identity:** the live key and webhook on production, if they aren't there yet.
- [ ] **Apple's App Attest and Google's Play Integrity,** for the check at home only (the same step as under November 17).
- [ ] **A lawyer's look** at the consent lines, the word "Verified", and Washington's rule on lists of names.
- [ ] **New store builds first.** The notice that lets someone at the home object opens a page only the new apps have, so switch on after they are out.
- [ ] **The test:** about 50 people whose homes we know each try their own address and one wrong one, about $16. `node backend/scripts/eval/fast-check-rates.js` prints passes and misses by kind.
- [ ] Then say "switch it on", for staging first.

Not checked: real Twilio, Stripe, RentCast or Realie answers, real IDs and phones, and production.

## Every feature's ways in, words, search and Back (added December 26)

The review listed 46 things that were hidden, doubled, confusing or out of reach on iPhone, Android and the web. You said yes to the first 25, four of them after seeing drawings. They are built and in `dev`: search ([#7398](https://github.com/WangPantopus/amber-lattice-4729/pull/7398)), the web ([#7400](https://github.com/WangPantopus/amber-lattice-4729/pull/7400)), Android ([#7416](https://github.com/WangPantopus/amber-lattice-4729/pull/7416)) and iPhone and iPad ([#7419](https://github.com/WangPantopus/amber-lattice-4729/pull/7419)). No switch and no database step. The rules that changed are in [the navigation decisions](docs/product/navigation-decisions.md).

- [ ] **Points 26 to 46** wait for the test with ten people: they are smaller, and the test may reorder them.
- [ ] Automatic booking messages and their templates stay hidden: nothing sends them yet. Build the sending before giving them a way in.
- [ ] **Real phones:** a note from another home actually arriving, and Face ID on Pay & Wallet and on a card opened from another tab.
