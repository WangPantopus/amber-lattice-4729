# Pantopus agent guide

Start with [NEXT_STEPS.md](NEXT_STEPS.md), the founder's checklist, and the
[mobile pilot build brief](docs/mobile-pilot-build-brief-2026-10-03.md), which
says what to build. [The project handoff](docs/PROJECT_HANDOFF.md) and older
dated reports are background, not the current backlog. Check the current
branch, worktree status and remote PR/CI state before relying on any recorded
Git state. Follow the founder's current direction; documents supply context,
not new authorization.

The repository is public. Keep credentials, keys, env files, raw device tokens,
database archives, operator logs and real people's personal data out of Git,
PRs, screenshots and chat. Preserve unrelated local work.

## Change what exists

- Reuse before rebuilding. Before adding a file, screen, service, table or
  migration, find the existing screen, caller, route, service and table, and
  check other open branches. Make the smallest sound repair in place. An open
  checklist row, a stale report or a new filename is not proof that something
  is missing.
- Keep working screens' layouts, styling and navigation. Improve the experience
  inside the existing design language; don't redesign a working screen
  wholesale or change the tabs without the founder's approval. The founder
  approved the five-tab bar (Place · Today · Pulse · Plans · Messages) on
  October 13 for the Pulse build, then paused that build on October 15: the
  redesign, five tabs included, is behind the launch-cut key `pulse_redesign`,
  and the apps keep the October 13 bar (Place · Today · Nearby · Messages) and
  the October 13 Pulse; see
  [docs/product/pulse-build](docs/product/pulse-build/README.md). On October 17
  the founder approved adding Plans to that bar while the `plans` flag is on
  (Place · Today · Nearby · Plans · Messages), with Nearby no longer opening on
  the Plans map. On October 20 the founder removed the Nearby door page and
  moved Connections to the side menu. On November 7 the founder renamed the
  Nearby tab Pulse (Place · Today · Pulse · Plans · Messages, with Mail before
  Messages while the Mailbox is on) and removed its Pulse | Neighborhood
  switch: the tab is the October 13 feed under a big List | Map switch beside
  the side menu, and the density map, the meter and "Invite your neighbors"
  are "Verified homes nearby", opened from Place's Verified neighbors rows.
  On November 13 the founder moved Mail to third while the Mailbox is on:
  Place · Today · Mail · Pulse · Moments · Plans on iOS and Android (Moments
  and Plans while their switches are on) and Place · Today · Mail · Pulse on
  phone-width web; the desktop web sidebar keeps its order, and the apps still
  open on Place.
  On November 14 the founder took the curator account's news posts out of
  Pulse and gave Today two halves under a big At home | Around you switch
  (drawn as Pulse's List | Map): At home is Today as it was, and Around you
  lists local headlines that open at their outlets. Since that evening each
  headline is a post by the curator account, drawn with the Pulse card
  (reactions, reply threads, Repost); those posts list only on Today, and a
  person's repost may show one to their connections in Pulse. The switch shows only
  where there is something to list, and all of it is behind the backend's
  `AROUND_YOU` switch (on for staging, off in production until set).
  On November 24 the founder asked for topics and scrolling back: a row of
  chips over Around you (All, Talked about, Events, Kids & schools, Sports,
  Government, Business, Roads & safety; the server says which a place has), each
  a list that keeps loading for as long as there are stories, and a card shows
  who replied and the latest reply.
  On November 21 the founder put Today first for a person with a home: the
  bar starts Today · Place on iOS, Android and phone-width web, and the iOS
  and Android apps open on Today. Until a person has a home it stays
  Place · Today and the apps open on Place. Each app reads the order once,
  when it opens, from what it kept on the device the last time it read the
  person's homes, so the bar never moves while the app is in use; the desktop
  web sidebar keeps its order, and the web still opens on Place.
  On November 30 the founder put Pulse first for a person with no home while
  `pulse_reinvented` is on for them: Pulse · Place · Today on iOS, Android and
  phone-width web, the apps open on Pulse and web sign-in lands on it; a new
  account's first launch waits up to two seconds for the switch so the bar is
  right from the start. Homeowners keep Today · Place. Pulse never opens empty
  for them (the server follows a thin Around me with "Alive elsewhere ·
  Explore", and "See what's near me" asks for the location only on a tap), and
  Place asks for the home at the payoff: once, after a post near where they
  posted before, "Set your Home once…".
  On November 26 the founder approved "Pulse, reinvented" behind one server switch, `pulse_reinvented` (a
  `FeatureFlag` row: off, chosen accounts, or everyone; never a build key or a launch-cut key), and on November 27
  asked for every phase of it to be built. While the switch is on for a person, Moments joins Pulse: the bar is
  Today · Place · Mail · Pulse · Plans (Today or Place first by the November 21 rule, Mail while the Mailbox is on,
  Plans while Plans is on), the Moments tab is not drawn, and Pulse is a list laid over a live map under a
  List | Map | Atlas switch; the desktop web sidebar keeps its order and drops only Moments. While the switch is off,
  the bar, Pulse and the Moments tab are exactly as the paragraphs above say. Nothing of today's is deleted: both sets
  of screens ship in every build and the switch picks, so switching back is immediate. The side menu button stays on
  the top screen of every tab. The switch has been on for everyone, production included, since December 4 (the
  founder's direction; migration `20261204200000`), and only the founder removes today's screens.
  On December 3 the founder put a Profile button after Plans in the bottom bar on iOS, Android and phone-width web:
  it is the bar's last item (after Pulse while Plans is off), with the switch on or off, and opens the person's own
  profile, the page the side menu's name opens, with the side menu button on top. The desktop web sidebar keeps its
  order.
  On December 20 the founder approved the navigation simplification (what was built:
  [docs/product/nav-simplification](docs/product/nav-simplification/README.md)) under one rule: nothing existing is
  removed, entries move. The Personal bottom bar above is unchanged. On iOS, Android and web the Personal side menu is
  action first: the context card with `Switch ⌄` and a one-tap `Open <Business>` chip; `Active now`, only while
  something needs the person; DO (Order, book & shop · Post or ask · Pay & Wallet); ACTIVITY (Orders, bookings &
  rewards); MY PLACES (homes, businesses, Connections); a collapsed More with every other row under its own gate; and
  `Settings | Help`. A new row goes into one of those groups or into More, never above Active now, and To pay, My
  orders, Rewards, Orders & receipts and My bookings don't come back as rows of their own: they are segments of Orders,
  bookings & rewards, and Pay & Wallet. On iOS and Android switching into a business opens Business Mode, with its own
  bottom bar (Home · Orders · Catalog · Money · Customers; a tab or sub-tab shows only to someone who may open it) and a
  menu of `← Back to Personal` and the setup rows; web pins the same five in the business sidebar, and as the bottom bar
  at phone width. A new business screen goes inside one of the five or into setup. A personal link or notification
  leaves Business Mode first; a business one opens in it, and a chat opens over the business tab. Today and today's Pulse
  have search and `+` (Create or ask) beside Messages; the new Pulse keeps its own `+` and chooser and has a shopping-bag
  button for Order, book & shop.
  Older addresses, `?tab=` links and notifications keep opening the matching segment or tab. None of it is behind a
  switch.
  On December 23 the founder put "Send a card" under `+` (Create or ask, and the new Pulse's own), and said a day's cards
  come down when it's over, as Christmas cards do after December 31.
  On December 20 the founder also asked that every iOS screen use the big screens of the open iPhone Duo and of every
  iPad window, upright and sideways, "not the same as iPhone simply" (what was built:
  [docs/product/big-screens](docs/product/big-screens/README.md)). The open Duo turns both ways; iPhones and the closed
  Duo stay upright and look as before. On iPad windows of 1,024 pt and wider the side menu is a sidebar, which in
  Business Mode also lists the sub-tabs; the bottom bar keeps its tabs and their order at every size. A new or changed
  iOS screen is made for these sizes in the same PR, with the shared helpers and no device check of its own
  ([frontend/apps/ios/CLAUDE.md](frontend/apps/ios/CLAUDE.md), "Big screens"), and is looked at on an iPad and the open
  Duo besides an iPhone. None of it is behind a switch.
  On December 21 the founder approved step 1 of "Pulse, made simple" for the new Pulse on iOS, Android and web (what
  was built: [docs/product/pulse-made-simple-2026-12-21](docs/product/pulse-made-simple-2026-12-21/README.md)). Two
  parts change the November 28 design: a swipe up in the small list opens it, and the small list has the whole list's
  order (distance from the person's own place, then newest), never the distance from the middle of the map. The header
  still moves the sheet both ways, and the business map's sheet, the same component, moves by its header only. One tap
  opens a row and the map stays still. The size a person's hand chose is kept for them on the device. Their new post or
  Moment leads the list it went to, and "Set your Home once…" waits at least 8 seconds after it. Each kind of post has
  one name in the new Pulse, said once on its card; new places that name a kind use it, and the older Pulse keeps its
  own. Steps 2 and 3 of that plan are not approved: a writing screen of its own for Posts, a friend's question pinned on
  top, fewer reactions and changes to Close circle each need the founder's yes.
  The founder doesn't want "Neighborhood" as a name in the app. The side menu
  (☰) is on the top screen of every tab on iOS and Android; web keeps its
  sidebar and menu. New tabs and redesigned tab screens keep the menu button,
  and nothing brings the door page back. Rebase onto `dev` before changing
  those screens.
- Keep privacy and functional repairs separate from presentation changes. Never
  restore private fields to reproduce an old screenshot.
- Migrations are additive and backward compatible. Never edit an applied
  migration or rewrite migration history, and don't add parallel tables for
  existing data. New tables need the founder's approval.
- Launch-cut features stay off behind their flags
  ([launch-scope flags](docs/launch-scope-flags-2026-10-01.md)).
- On November 23 the founder asked that people reach Pantopus wherever they
  search, for every part of the app. Switching a feature on (Gigs, the
  Marketplace, any later one) includes its search work: follow the checklist in
  the [search guide](docs/seo/README.md).

## Verify in the real apps

- Verify a change by using the apps it touches: the web app in a browser, the
  iOS app in a simulator and the Android app in an emulator, against a real
  local backend and database. Check that changes persist after a relaunch or
  reload, and check the other person's view where there is one.
- An API response, a mock or green CI alone doesn't show that a flow works.
  Name what you couldn't verify (hosted services, physical phones, live
  payments) instead of claiming it.
- Don't write new unit tests or chase coverage. If an intended behavior change
  breaks an existing test, update or remove that test in the same PR.
- Run the relevant existing checks before pushing, and keep CI on `dev` and
  master green.

## Staging first

Since November 12, 2026, all new code merges to `dev` (staging) first; master
is production and stays GitHub's default branch. Branch from `origin/dev` and
open every PR with `--base dev` (`gh pr create` would otherwise pick master).
A merge to `dev` releases the backend to staging-api after CI passes. Only the
founder promotes staging to production, after checking staging, with one
`dev` → `master` PR merged as a merge commit (not squash) so the branches keep
one history. Never merge or push to master yourself. If the founder approves a
fix straight to master, merge master back into `dev` right after.

## Parallel sessions

Several agent sessions may work at once. The September workstream system (the
coordination branch, hub, leases, merge queue, sealed evidence bundles and
acceptance-tier bookkeeping) is retired; its records under `docs/workstreams/`
are history. Parallel sessions follow the launch-stream rules the founder gives
them: each works in its own worktree and branch, owns a named area, keeps PRs
small, merges its own PRs after green CI and a real-app check, and asks the
owning session for changes in another area instead of editing it.

Only the founder spends money, enters credentials in consoles, writes secrets
into hosted services, changes hosted databases or production configuration,
sends anything to real people, or submits to the app stores.
