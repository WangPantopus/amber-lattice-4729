# Plan: every iOS screen made for the iPhone Duo and iPad (2026-12-20)

Builds on [the screen inventory](ios-big-screen-inventory-2026-12-20.md): 1,119 screens, of which 132 use the big screen
(A), 777 are the phone layout in a centered column (B) and 210 are broken or stretched (C).

**Done means:** no C screen is left. Every screen that lists, edits, compares or shows a lot uses the big screen on
**both** the open iPhone Duo and the iPad, upright and sideways, and in narrow and Split View iPad windows. Short
single-purpose screens (sign-in steps, a confirmation, "Sent!") stay a centered card *by design*, but with the Back or
Close button in the corner, nothing on the Duo's fold, and a sheet sized to what it says. iPhones look exactly as today.

The order matters: shared pieces first (each one fixes dozens of screens at once), then the shared screen shells (they
upgrade hundreds of B screens without redrawing each one), then each area's own screens, then the iPad extras.

## Stage 0 — device baseline (one session, no code) — done 2026-12-20

Result (`~/pantopus-big-screens/status/stage0.md`): the open Duo already turns both ways and the closed Duo stays
upright, so decision 1 needs no change. Sheets on the open Duo are a ~651 pt card (left half, ~459 pt, when half
folded), not edge to edge. On a 13-inch iPad `.large` sheets are a ~578 pt card about 80% empty, so they are fixed too.

Walk the simulators on a local backend, before any code, to settle what the code can't show:

- **Duo orientation:** what the open Duo shows today when turned each way, and the closed Duo sideways (the upright
  lock in `CardTableOrientation`), against the Nov 21 walk that saw every pose work.
- **Sheet width on the open Duo:** whether a plain sheet runs the whole ~950 pt inner screen. If it does, every
  uncapped sheet needs a width cap too (Stage 1, step 1).
- How `.large` sheets size on a 13-inch iPad, and the real widths of every Duo pose and iPad window size, so the width
  thresholds in Stage 2 are set from measurements.
- Screenshots of every C screen and one screen per B pattern, kept as the "before" set.

## Stage 1 — shared fixes (C → fixed across the app; about 8 PRs, in order)

1. **Sheets (2 PRs, split by folder).** All 213 sheets with a raw height move to
   `presentationDetentsFittingContentOnIPad` (a card sized to its content on iPad, unchanged on phones); long editors
   (invoice, catalog import, mailer, item editor, Ask Pantopus, the profile sheets) move to
   `presentationSizingPageOnIPad`. If Stage 0 shows full-width Duo sheets, the same helper caps their content width.
   A SwiftLint rule then rejects a raw `.presentationDetents(` in `Features/`, so a new sheet can't regress.
2. **Screens with no centered column (1 PR).** `HomeSchedulingRouteHost`, `ServiceBookingFlow`, the link checkout
   covers (`CheckoutLinks`: column moved inside the stack), the Mail local offer page and Earn wallet, Plans' posted
   screens and map pick, Ask Pantopus pushes, the Tasks and Marketplace sheets.
3. **Back / ☰ in the corner (1 PR).** `topBarSpansWindow()` on `BusinessTabHeader` (Business Mode Orders, Catalog,
   Money, Customers), `PlanNavBar` (22 Plans files), Your audience, the limited-access Home, `AutoSheetHeader`, the plan
   picker's Cancel and the photo studio's Close.
4. **The Duo's fold (1 PR).** `besideFold()` / `centeredClearOfFold` on the shared docks and centered states
   (`TransactionalDetailShell`, `ContentDetailShell` CTA, `StatusWaitingView`, App lock, the sensitive-screen gate,
   ShareIn), every Mail form, the Scheduling footers and docks; a width cap on the step-up password card.
5. **System pieces (1 PR).** The share sheet opens as a popover from its Share button (one change in `SystemShareSheet`,
   about 27 features); Safari pages open page-sized; camera previews turn with the iPad (`WifiQRScannerPreview`,
   `CameraScanner`, the handshake and pay-code scanners).
6. **Phone-sized pieces (1–2 PRs).** Fixed 2/3/4/8-column grids become adaptive grids; 208–280 pt carousel cards and the
   fixed 400 pt loading frames follow the width; bottom bars use `padBottomActionWidth`.

## Stage 2 — one big-screen rule for both devices, and wide shells (about 6 PRs)

1. **One rule instead of "iPad only" / "Duo only".** `WideLayout` decides by the window's width and the fold, not by
   device type: the open Duo gets the two-column layouts built for iPad (one column each side of the fold, as
   `PlaceColumns` already does): Mail's 38 iPad screens, Settings, Wallet, Help, Home overview, Property details,
   Support Trains and the business page. Wide iPad windows get the 9 Moments layouts built for the Duo (map, viewer,
   camera, Post, Studio, Seen by…). The 757 pt and 700 pt switch points (Plans, Pulse, Verified homes) are reset from
   Stage 0's measurements so the iPad mini upright and the open Duo aren't left on phone layouts.
2. **Wide modes in the shared shells**, so screens built on them upgrade at once:
   - `ListOfRowsView`: on a wide screen, the list on the left and the opened item on the right (as Messages does):
     about 20 Homes lists, My bids, My tasks, My posts, Offers, Notifications, the Support Trains list.
   - `FormShell`: field groups in two columns on a wide screen.
   - `WizardShell`: the steps on the left, the step's form in the middle, and a live preview on the right where the
     wizard has one.
   - `ContentDetailShell` / `TransactionalDetailShell`: facts and the main button in a side panel beside the body.

## Stage 3 — each area's own screens (about 20–25 PRs, one session per area, in parallel)

These start once Stage 2 is in `dev`, because they build on it. Each area's session owns only its folders.

| Area | What changes on big screens |
|---|---|
| **Businesses and Business Mode** (114 new screens) | List + detail for the business inbox, invoices, customers, quotes, the orders queue, received invoices and My orders; owner Home, Insights, Money, Statement and the campaign dashboard in two columns; editors with the live preview beside them (Edit page, page blocks, punch card, mailer, invoice, quote); catalog as a grid; Dispatch quotes side by side |
| **Scheduling** | Bookings inbox list + detail; calendar and times side by side in Pick a time; the customer booking flow in two columns (service and details left, time right); date and time pickers as popovers on their field; Insights tiles adaptive |
| **Mail and holiday cards** | Whatever Stage 2 doesn't carry; Community, Earn and Mail tasks wider than 2 cards; card-flow end screens out of the 560 pt column |
| **Moments and Pulse** | Viewer follow-ups (replies, Seen by, field guide, answers) in a column beside the Moment, as the new Pulse's window does; Studio tools as a side panel; the October 13 Pulse's map in the right pane |
| **Place and Plans** | Plans composer in two columns with the plan preview; Place's section pages in two columns; Explore and Discover as grids |
| **Profile, Messages, Settings** | The profile wider than its 672 pt column on iPad, in two columns; chat details and Ask Pantopus as a side panel beside the chat; carousels as grids |
| **Homes, Support Trains, search, notifications, shared** | What Stage 2 doesn't carry: search results with a preview pane, operational text pages as fitted cards |

## Stage 4 — iPad extras (about 5 PRs)

- Keyboard shortcuts: ⌘F search, ⌘N new post, Esc closes, ⌘1–6 switch tabs, ⌘↩ sends, arrows through lists.
- Pointer hover on buttons, rows and cards (in the shared button and row styles), and right-click menus on rows.
- Drag and drop: photos into the composers and chats, items between lists where it makes sense.
- Larger widgets for iPad (decision 4).
- More than one window (decision 4).

## Stage 5 — design polish round (founder, 2026-12-20: "Add polish round")

After the end-to-end check is clean: the end check's screenshots of the 30–40 most-used screens (Today, Place, Pulse,
Messages, the business dashboard, booking, Plans, the profile and the rest) on the iPad 13" sideways, the iPad mini
upright, the open Duo and the Duo half folded are critiqued as big-screen designs: spacing, type size on a 13-inch
screen, what belongs in the second column, how the layout moves between sizes, consistency across areas. The owning
sessions build the refinements, and one more end check confirms them. No sketches first: the review works from the real
screenshots.

## Keeping it fixed

- `frontend/apps/ios/CLAUDE.md` gets a short "Big screens" section: which helper to use for a sheet, a list, a form, a
  top bar, a bottom button. 172 of the 179 screens added in the last three weeks missed the big screen, and the rules
  live only in code comments today.
- SwiftLint rules: no raw `.presentationDetents(` in `Features/`; no `userInterfaceIdiom` outside `Core/`.

## How each PR is checked

- Walked in the iOS simulator on a local backend: iPad mini, 11-inch and 13-inch iPad, upright and sideways, a narrow
  iPad window and Split View; the iPhone Duo closed, open, half-folded like a book and turned; plus an iPhone SE and a
  regular iPhone to confirm phones are unchanged. Screens whose content stays after a reload or relaunch are checked again
  after one, as are the other person's views where there is one.
- Before and after screenshots in each PR. No new unit tests; tests broken by an intended change are updated in the
  same PR.
- Branches from `origin/dev`, PRs `--base dev`, small, merged on green after the walk. Not checked on real devices (no
  physical iPad or Duo here).
- One iPad and one Duo simulator up at a time (Mac memory), under the shared device lock.

## Clashes to avoid

- The navigation simplification build (started 12-20) is finishing in `Features/Root`, the side menu, Business Mode and
  `DeepLinkRouter`. Stage 1 step 3's Business Mode header and decisions 2 and 3 wait for its final check, then rebase
  onto `dev`.
- Android is not in this plan: its tablets and foldables would be a build of their own.

## Founder's decisions (2026-12-20)

Approved: all stages (0–4). (1) The open Duo turns both ways; the closed Duo and other iPhones stay upright.
(2) Side menu as a sidebar on wide iPad windows. (3) Business Mode sub-tabs as a sidebar on wide iPad windows.
(4) Large and extra-large iPad widgets, **and** more than one window, both in this build.

## Decisions as they were put to the founder

1. **Duo orientation.** Allow the open Duo to turn both ways (and use the space either way), while the closed Duo and
   other iPhones stay upright as today? *Recommended: yes, once Stage 0 shows what happens now.*
2. **Side menu as a sidebar on wide iPad windows.** On an iPad held sideways (and wide windows), the side menu stays open
   as a left sidebar instead of a drawer; the bottom tab bar stays as it is. This changes navigation, so it needs your
   approval (AGENTS.md). *Recommended: yes, iPad windows at least 1,024 pt wide only.*
3. **Business Mode sub-tabs as a sidebar on wide iPad windows** (Orders · Bookings · Quotes · Inbox and the rest), with
   the list and the opened item beside it, instead of the top strip approved today. *Recommended: yes, wide iPad only.*
4. **iPad extras:** large and extra-large widgets (*recommended: yes*), and more than one window, so a chat or a post can
   open in its own window (*recommended: later, as a separate build: the app assumes one window today*).
