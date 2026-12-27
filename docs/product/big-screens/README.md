# Big screens: the iPhone Duo and iPad (December 2026)

The founder asked on December 20, 2026 that every iOS screen take full advantage of the foldable iPhone Duo and of every
iPad size, upright and sideways: "not the same as iPhone simply, we want to do beyond iPhone as those screens are bigger
and can give more things or better UI/UX." This page says what was built and what was decided. How to build a screen so
that it is right on every size is in [the iOS guide](../../../frontend/apps/ios/CLAUDE.md), under "Big screens".

iOS only: no web or Android change, one repaired line on the server, and no new switch. **iPhones, and the Duo while it is closed, look and work
as they did.** Nothing was removed or renamed, and no tab moved.

## What the founder decided (December 20)

- **The open Duo turns both ways** and uses the space either way. The closed Duo and every other iPhone stay upright.
- **iPad windows of 1,024 pt and wider show the side menu as a sidebar.** In Business Mode the same sidebar lists the
  sub-tabs. There is one sidebar, never two. The bottom tab bar stays as it is, with the same tabs in the same order.
- **Large and extra-large iPad widgets**, and **more than one window**.
- Keyboard shortcuts, the pointer, and drag and drop.
- Checked together, on one app built from the shared branch, not screen by screen.

## What a person sees

**A list and what it opens, side by side.** From 700 pt (and on the open Duo, one on each side of the fold) a tapped row
opens beside its list instead of on top of it: chats and their details, mail and letters, posts and their conversation,
bills, tasks, orders, invoices, bookings, quotes, customers, notifications, saved places, members, search results and
more. Something half typed is never dropped without a question when another row is tapped. Turning, folding or narrowing the window
keeps what is open and typed. Before a row is tapped, the place beside the list says something useful; a queue opens its first
item there, and nothing that would be marked read, seen or opened opens by itself.

**The side menu** as a sidebar goes away with a swipe to the left, and its button brings it back.

**Maps with their list.** Explore, the Tasks map, today's Pulse and saved places keep the list as a panel beside the map, and a
tapped pin marks its row. Turned or folded, a map keeps its place and its scale. The new Pulse and Moments keep their list window over the map from 660 pt.

**Pages in two columns.** Today, Place and its sections, a profile, dashboards, detail pages, booking pages and
settings lay their sections out in two columns where both fit, one each side of the Duo's fold. A page whose second
column would be empty keeps one, at a comfortable reading width.

**What you are making, beside the form.** The post, listing, task and plan composers, invoices, booking pages, event
types, packages, cards, letters, wizard steps and the page editors show the result while it is being typed.

**Sheets the size of what they say.** A short question is a card sized to its words, a long editor a page. Menus and shares open from their own button.
A tap beside a sheet closes it only while nothing is typed in it.

**Keyboard, pointer, drag and drop.** ⌘1–⌘9 for the tabs, ⌘F search, ⌘N something new, ⌘Return to send or save, arrows and Return in
lists, Esc to close; hold ⌘ for the list. A held key sends once, and Esc asks before anything typed is lost. Buttons, rows and cards answer the pointer. Photos can be dropped into the composers and chats.

**More than one window.** Two windows can show different places, chats or posts. A link opens in the window in use, one
window alone shows a shared sheet, and signing out or locking covers them all.

**Widgets** in the iPad's large and extra-large sizes.

**The Duo half folded.** Buttons, notes and pictures keep off the crease; a page of one column takes one side.

## Where the lines are

| Width of the window | What changes |
|---|---|
| under 660 pt (iPhones, the closed Duo, narrow iPad windows) | nothing: the phone's layout |
| from 660 pt | the new Pulse's and Moments' list window over the map |
| from 690 pt | a form's or a wizard step's preview beside it |
| from 700 pt | a list with the opened item beside it; a map with its list |
| from 738 pt | two columns (an iPad mini held upright is 744) |
| from 1,024 pt | the side menu as a sidebar |

The open Duo is 867 pt wide sideways and 669 pt upright; its two sides count as two columns. The largest text sizes go back to one
column everywhere.

## How it was made and checked

- All 1,119 screens, sheets and dialogs were listed first; 987 of them needed work or a decision.
- The work went into the shared branch `feature/big-screens` in small pull requests, each reviewed twice, and
  reached `dev` as one merge. The pull requests are listed with
  `gh pr list --state merged --base feature/big-screens --limit 500`; each body says what changed on which width.
- What was checked on which devices, what was found and what a simulator can't show is in the pull request that brought
  the branch into `dev`.

## Left for later

- A TestFlight build on a real iPad and a real Duo: the camera's angles when the Duo is turned, the feel of the fold.
- Apple Pencil, dragging things between apps, iPad screenshots for the App Store, and Android tablets.
