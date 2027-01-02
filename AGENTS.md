# Pantopus agent guide

Start with [NEXT_STEPS.md](NEXT_STEPS.md), the founder's checklist, and the
[mobile pilot build brief](docs/mobile-pilot-build-brief-2026-10-03.md), which
says what to build. [The project handoff](docs/PROJECT_HANDOFF.md) and older
dated reports are background, not the current backlog. Check the current
branch, worktree status and remote PR/CI state before relying on any recorded
Git state. Follow the founder's current direction; documents supply context,
not new authorization. The [iOS guide](frontend/apps/ios/CLAUDE.md) and the
[Android guide](frontend/apps/android/CLAUDE.md) are for every AI tool, whatever
their file name; read the one for the app you are changing.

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
  wholesale or change the tabs without the founder's approval. The rules now
  in force are below; read the
  [dated decisions](docs/product/navigation-decisions.md) behind them before
  changing the tab bar, the side menu, Today or Pulse, and rebase onto `dev`
  first.
  - **Bottom bar** (iOS, Android, phone-width web), with `pulse_reinvented` on,
    as it is for everyone: Today · Place · Mail · Pulse · Plans · Profile for a
    person with a home, Pulse · Place · Today first for a person without one.
    Mail shows while the Mailbox is on and Plans while Plans is on. The apps
    open on the first tab and read the order once, when they open. The web
    opens on Place, except that sign-in lands a person with no home on Pulse.
    The desktop web sidebar keeps its own order.
  - **Pulse** is a list over a live map under a List | Map | Atlas switch, with
    Moments inside it. With the switch off, the older bar, Pulse and Moments
    tab come back: both sets of screens ship in every build, and only the
    founder removes the older ones. `pulse_redesign` stays off.
    Each kind of post has one name in the new Pulse; a new place that names a
    kind uses it. For a person with no home it never opens empty, and it asks
    for their location only on a tap.
  - **Pulse, made simple:** steps 1 and 2 are approved. Post opens on the words
    as an Update, with the whole form behind "More options" (step 2, December 25).
    A friend's question pinned on top, fewer reactions and changes to who Connections
    shows (called Close circle until December 26) each need the founder's yes.
  - **Today** has At home | Around you behind the backend's `AROUND_YOU`
    switch, and on iOS and Android the bell between `+` and the chat button.
    Right under "What would make today better?" stand "Buy something", "Sell something", "Find help" and "Find work",
    for everybody while the Marketplace and Tasks are on; "Buy something" and "Find work" open the Marketplace and the
    list of tasks for who can't start Pantopus's own search yet (it needs a home).
  - **Chats:** Back from anything a card or a link in a chat opened returns to that chat. Opened from anywhere else, the
    same thing goes to its own tab.
  - **Maps outside Pantopus:** a location sent in a chat opens on Pantopus's own map. Every button that leaves for a map
    asks which app, each time, and none is the default: `MapsAsk` (iOS), `MapsButton` (web), `openInMapsApp` (Android,
    which lists the phone's own maps apps, and opens the only one at once).
  - **Cards:** "Send a card" is under `+`, and a day's cards come down when the
    day is over.
  - **Side menu:** its button is on the top screen of every tab on iOS and
    Android; web keeps its sidebar and menu. A new row goes into Do, Activity,
    My places or More, never above Active now. In Do, "Marketplace" and "Tasks" follow "Order, book & shop", each while its
    launch key is on, and "Ask Pantopus" follows "Post or ask". "Order, book & shop" with no business nearby shows the way to the Marketplace and never says that
    something is for sale. To pay, My orders, Rewards,
    Orders & receipts and My bookings stay segments of Orders, bookings &
    rewards and of Pay & Wallet, not rows. A home's menu starts with `← Back to
    Personal`, as a business's does. On the phones it opens from the home's own
    page, which has the button while that home is chosen, and is Personal again
    once its pages are left; on the web the person's own tabs stay above a home's rows.
  - **Tax appeal:** one page (`backend/services/taxAppeal.js` writes it), opened from Do in the side menu, from a button on Place and from
    Money signals. It never promises a saving, and sets a home beside only what its state's boards count.
  - **Saved:** everything a person saved is one list, by category and newest first, opened from the Record tab of their
    own profile; only they see it. Anything new that can be saved joins it (`backend/services/saved/savedList.js`).
  - **Buying from a shop:** the shop page, item, bag, pay, order status and the shop owner's delivery settings are drawn for every
    size in [docs/product/buying-journey](docs/product/buying-journey/README.md), in the look the founder approved on December 28.
    Build those screens from it, with its one list for all platforms and its [pricing rule](docs/product/buying-journey/pricing.md):
    free delivery and shipping look at prices after specials and before coupons. For pickup, build the bag, paying, the order and
    the shop's pickup orders and handover from its [pickup folder](docs/product/buying-journey/pickup/README.md), which says which
    drawing decides and which rules win over a drawing. One bag and one order page for every way to get an order.
  - **Business Mode** has Home · Orders · Catalog · Money · Customers, and a tab
    shows only to someone who may open it. A new business screen goes inside one
    of those or into setup. A personal link or notification leaves Business Mode
    first, a business one opens in it, and a chat opens over the business tab.
  - **Big screens:** a new or changed iOS screen is made for iPad windows and
    the open iPhone Duo in the same PR, with the shared helpers and no device
    check of its own ([iOS guide](frontend/apps/ios/CLAUDE.md), "Big screens"),
    and is looked at on an iPad, the open Duo and an iPhone. iPhones and the
    closed Duo stay upright and look as before. From 1,024 pt the side menu is a
    sidebar; the bottom bar keeps its tabs and their order at every size.
  - Nothing existing is removed; entries move. Older addresses, `?tab=` links
    and notifications keep opening the matching screen.
  - Don't use "Neighborhood" as a name in the app or bring back the Nearby door
    page.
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
