# Navigation decisions, October 13 to December 27, 2026

The founder's dated decisions about the tab bar, the side menu, Today and Pulse, moved word for word from `AGENTS.md` on
December 23, 2026. Later entries replace earlier ones. The rules in force are in [AGENTS.md](../../AGENTS.md); read this
for why, and for the detail of a screen you are changing. Add new decisions at the end, with their date, and update the
rule in `AGENTS.md`.

Keep working screens' layouts, styling and navigation. Improve the experience
inside the existing design language; don't redesign a working screen
wholesale or change the tabs without the founder's approval. The founder
approved the five-tab bar (Place · Today · Pulse · Plans · Messages) on
October 13 for the Pulse build, then paused that build on October 15: the
redesign, five tabs included, is behind the launch-cut key `pulse_redesign`,
and the apps keep the October 13 bar (Place · Today · Nearby · Messages) and
the October 13 Pulse; see
[docs/product/pulse-build](pulse-build/README.md). On October 17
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
[docs/product/nav-simplification](nav-simplification/README.md)) under one rule: nothing existing is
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
[docs/product/big-screens](big-screens/README.md)). The open Duo turns both ways; iPhones and the closed
Duo stay upright and look as before. On iPad windows of 1,024 pt and wider the side menu is a sidebar, which in
Business Mode also lists the sub-tabs; the bottom bar keeps its tabs and their order at every size. A new or changed
iOS screen is made for these sizes in the same PR, with the shared helpers and no device check of its own
([frontend/apps/ios/CLAUDE.md](../../frontend/apps/ios/CLAUDE.md), "Big screens"), and is looked at on an iPad and the open
Duo besides an iPhone. None of it is behind a switch.
On December 21 the founder approved step 1 of "Pulse, made simple" for the new Pulse on iOS, Android and web (what
was built: [docs/product/pulse-made-simple-2026-12-21](pulse-made-simple-2026-12-21/README.md)). Two
parts change the November 28 design: a swipe up in the small list opens it, and the small list has the whole list's
order (distance from the person's own place, then newest), never the distance from the middle of the map. The header
still moves the sheet both ways, and the business map's sheet, the same component, moves by its header only. One tap
opens a row and the map stays still. The size a person's hand chose is kept for them on the device. Their new post or
Moment leads the list it went to, and "Set your Home once…" waits at least 8 seconds after it. Each kind of post has
one name in the new Pulse, said once on its card; new places that name a kind use it, and the older Pulse keeps its
own. Steps 2 and 3 of that plan are not approved: a writing screen of its own for Posts, a friend's question pinned on
top, fewer reactions and changes to Close circle each need the founder's yes.
On December 24 the founder asked for one place to find everything a person saved, whatever it is, in categories and
newest first, and put it in the Record tab of their own profile. "Saved" there shows how many of each kind (posts, plans,
tasks, items, businesses, offers, places, field guide, searches), to its owner alone; each opens the Saved list, as "View"
does after a save. My posts keeps its Saved tab, and the older pages for saved tasks and saved items open their category.
On December 24 the founder also said that Back from a plan or a Moment opened in a chat returns to that chat, and then
that it does for every other kind of card too: a post, an Around you story, a business, an item, a person, a Beacon, a
Support Train, an order, a booking, a home and a task, by the card or by a link to it in a message. The person is where
they were in the chat, with their unsent words. On Android these open over the chat. On iOS a Moment plays over the chat
and the others open in their own tab, whose Back returns to the chat; in Business Mode the business's tabs stay under
them. Opened from anywhere else (a notification, a shared link, their own tabs) they go where they went.
On December 25 and 26 the founder approved the first 25 points of the review of every feature's ways in, words and
Back, and four of them from drawings. Today on iOS and Android has the bell, with its count, between `+` and the chat
button; it opens the notices Place's bell opens, and Back returns to Today. A home's menu starts with `← Back to
Personal`, in place of "Back to Place" ("Back to Pantopus" on the web) at its end; on the phones Settings and Help stay
at the bottom, the home's own page has the menu button while that home is chosen, and the menu is Personal again as soon
as the home's pages are left, a relaunch included; on the web the person's own tabs stay above the home's rows. Wi-Fi and codes, Guest passes and Owners are tiles under All tools on
the phones, each only for who may open it, and "Home tools" on the web's Place opens the home's page. Pulse's "Close
circle" is called Connections, as its Post form already did: only the name changed, not who sees what, and "Your
circles" keeps its name.
On December 26 the founder asked for a "Tax appeal" button in the side menu and on Place, with a line beside it saying what it is
for ("See if you could save on your property tax"). It is the last row of DO, a button near the top of Place (not for somebody who
rents or only visits) and one in Money signals. All three open one page, `/app/tax-appeal` on the web and `pantopus://tax-appeal` in the
apps, which the server writes (`backend/services/taxAppeal.js`).
On December 27, after Gigs, the Marketplace and the deal agent went live and could hardly be found, the founder approved
three ways in, on iOS, Android and web. The side menu's DO has "Marketplace" and "Tasks" (the list of open tasks), right
after Order, book & shop, each while its launch key (`marketplace`, `open_gigs`) is on; no other row moves, and on the web
Pulse is no longer lit on those pages. Today has four short links right under "What would make today better?": "Buy
something" (Buy with Pantopus), "Sell something" (the form for a new listing), "Find help" (posting a task) and "Find
work" (Find work with Pantopus). All four show for everybody while the Marketplace and Tasks are on, with nothing running, too:
the two searches start from the person's home, so for who can't start one yet "Buy something" opens the Marketplace and "Find
work" the list of tasks. "Order, book & shop" with no
business nearby shows the way to the Marketplace, without saying that something is for sale nearby.
On January 1, 2027 the founder asked for an "Ask Pantopus" row in the side menu's DO, on iOS, Android and web. It stands right
after Post or ask and opens the assistant's own thread, the one the list of chats opens; no other row moves.
The founder doesn't want "Neighborhood" as a name in the app. The side menu
(☰) is on the top screen of every tab on iOS and Android; web keeps its
sidebar and menu. New tabs and redesigned tab screens keep the menu button,
and nothing brings the door page back. Rebase onto `dev` before changing
those screens.
