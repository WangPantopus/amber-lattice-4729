# Pulse, made simple: step 1

December 21, 2026. The founder asked for Pulse and Moments to be easy to use and good to scroll and post in, and for what gets in the way to be found by using the apps. A walk through the web, iPhone and Android apps found it, and the founder approved the first step for all three. This page says what was wrong, what changed, and the rules that hold now.

All of it is for the new Pulse (`pulse_reinvented` on for the person). With the switch off, the older Pulse and the Moments tab look and work as before.

## What was wrong

- **The list never opened.** Swiping up in it left it at about a third of the screen: 4 swipes on the web, 4 on Android, 3 on the iPhone. Every fresh start was small again.
- **The first tap did nothing useful.** On Android and the phone-size website it only moved the map; the second tap opened the post.
- **The order made no sense.** The small list went by distance from the middle of the map. An urgent question three hours old came 20th of 21, and every move of the map shuffled the list. Our public page on [ranking](https://pantopus.com/about/explore) promises another order.
- **Your own post was nowhere in sight** after you posted it.
- **One kind of post had up to four names** (Ask, Ask Local, ASK, Question), and most cards printed the kind twice.
- **"Want to go" reached the author as "reacted ❤️".**

## What changed

| | Now, on the web, iPhone and Android |
|---|---|
| Opening the list | A swipe up in the small list opens it, with the finger, and then scrolls. The header still moves the sheet both ways. The row being read stays where it is, and the lists change places once, only when no finger is down. Opening never empties the list: when the whole list has nothing of the person's own area (no place at all, or nothing within reach), it goes on listing the part of the map it followed, whichever way they came to the open list, as it does when the map was left away from their own place. Only a distance or a filter they choose while the whole list is on the screen gets its own answer, even if that is nothing. |
| Its size | The size a person chose by hand (small or open) is kept for them on that device. A size the app chose, such as for a pin or a search, is not. A start in the open size whose first answer has nothing of their own area comes down to small. |
| Opening a post | One tap, at every size. Its pin lights up and the map stays still. A pin still takes two taps: the first shows its row. |
| The order | The small list has the whole list's order and headings: by distance from the person's own place, and newest first inside each distance. When the person moves the map, the row being read stays where it is, if the new part of the map holds it. When the app or a tap takes the map to another place (the nearest posts, "See what's near me", a search, "Back to where I am"), the list there starts at its top. |
| Your own new post | It leads the list it went to, stands out for about 4 seconds, and one line says where it went. It goes back to its own place after a pull to refresh, another reach or other filters. |
| "Set your Home once…" | It waits at least 8 seconds after that row shows, with nothing open over Pulse and no finger down. It counts as asked only when it was really shown. |
| Names | One name for each kind of post, said once on its card (below). |
| Telling the author | "Omar wants to go, thanks to your post", "Omar learned something from your post", "Your post made Omar smile", "Omar has the same question", "Omar found your post helpful". An author whose switch is off keeps the older words. |

Two parts change the November 28 design, both with the founder's yes: the list, not only the header, opens the sheet, and the small list no longer goes by the middle of the map. The business map uses the same sheet and **didn't change**: its sheet moves by its header only.

## One name for each kind

| Stored `post_type` | Name | The line on its card |
|---|---|---|
| `ask_local` | Question | Question · no answers yet, Question · 3 answers, Question · solved |
| `alert` | Heads-up | Heads-up · Road hazard |
| `lost_found` | Lost and found | Lost, Found, Lost · claimed |
| `recommendation`, `share` | Spot | Spot · 8 want to go |
| `local_update`, `personal_update`, `announcement` | Update | Update |
| `event` | Event, or Plan for a plan's own post | Event · 3 going |
| `neighborhood_win` | Local win | Local win |
| `visitor_guide` | Visitor guide | Visitor guide |
| `deal`; `offer`, `service_offer` | Deal; Offer | Deal, Offer |
| a story from Around you | its topic | its topic |
| anything else | Post | Post |

Only words changed: what is stored and sent, the filters' keys and the test ids are the same. A new place in the new Pulse that names a kind takes its name from here: `kindNames.ts` (web), `ReinventedPostKind.swift` (iPhone), `PulsePostKind.kt` (Android). The older Pulse keeps its own names, so a component both use takes the name from its caller.

## Where a post from the Studio says it is

A post made with "+ Ask / Kind" now carries the place the screen showed. A place the person picked goes by its name. Otherwise it is the name of the spot the post is pinned at, and **only the town** when they are at home, show only the area, write under a made-up name, or when that name is a street's. A name with a digit in it never goes, nor do "Your home" and the bar's stand-ins such as "Near you". The full rule is in the [location privacy matrix](../../location-privacy-matrix.md).

## What is counted

Five signed-in events, sent once and forgotten, with no words, ids, places or names: the list was opened, a Moment or Post was begun from the new Pulse's +, Post was refused, it was left, it was posted. The admin Funnel page shows them. What was sent counts for how it was begun, so a post made in the Studio belongs to the Moment it started as.

## For developers

- `GET /api/reinvented/list` takes two new, optional parameters. `order=place`, with the map's box and `reach=around`, gives the whole list's order and `bands`. `first=<id>` puts the reader's own new post or Moment first. Without them the answer is what it was, so apps already in the stores work as before, and the new apps work against an older server.
- A next page can answer `INVALID_CURSOR` when the list it belongs to changed (the reader's place, the order). Read the first page again.
- When the map moves or the list opens, the row being read is looked for on the new list's first page and up to three more (two seconds at most on the web and Android). A row further down than that, past about the 80th, is not found and the list starts at its top.
- The reader's place counts when it is on the map or within 25 miles of its middle. Farther off, the small list is measured from the middle of the map and has no headings.
- Migration `20261222053000_pulse_way_in_funnel_events.sql` adds the five events. No new table and no new switch.

| | Pull requests |
|---|---|
| Server | [#6581](https://github.com/WangPantopus/amber-lattice-4729/pull/6581), [#6582](https://github.com/WangPantopus/amber-lattice-4729/pull/6582), [#6627](https://github.com/WangPantopus/amber-lattice-4729/pull/6627) |
| Web | [#6585](https://github.com/WangPantopus/amber-lattice-4729/pull/6585), [#6586](https://github.com/WangPantopus/amber-lattice-4729/pull/6586), [#6590](https://github.com/WangPantopus/amber-lattice-4729/pull/6590), [#6595](https://github.com/WangPantopus/amber-lattice-4729/pull/6595), [#6603](https://github.com/WangPantopus/amber-lattice-4729/pull/6603), [#6615](https://github.com/WangPantopus/amber-lattice-4729/pull/6615), [#6652](https://github.com/WangPantopus/amber-lattice-4729/pull/6652), [#6707](https://github.com/WangPantopus/amber-lattice-4729/pull/6707) |
| iPhone | [#6587](https://github.com/WangPantopus/amber-lattice-4729/pull/6587), [#6588](https://github.com/WangPantopus/amber-lattice-4729/pull/6588), [#6596](https://github.com/WangPantopus/amber-lattice-4729/pull/6596), [#6597](https://github.com/WangPantopus/amber-lattice-4729/pull/6597), [#6779](https://github.com/WangPantopus/amber-lattice-4729/pull/6779) |
| Android | [#6583](https://github.com/WangPantopus/amber-lattice-4729/pull/6583), [#6584](https://github.com/WangPantopus/amber-lattice-4729/pull/6584), [#6593](https://github.com/WangPantopus/amber-lattice-4729/pull/6593), [#6594](https://github.com/WangPantopus/amber-lattice-4729/pull/6594), [#6746](https://github.com/WangPantopus/amber-lattice-4729/pull/6746) |

## Step 2: Post opens on the words (December 25, 2026)

The founder asked for it to be built on December 25. It changes their November 29 choice, where Post opened the full form.

- `+`, Post, and the keyboard is up: the words, a photo, two pills (who sees it, and its kind, Update to begin with) and the place. Before, nine kinds came first and then a form with everything on it.
- **"More options"** opens the whole form in its place, with everything kept. A kind that asks for more than words (Event, Heads-up, Deal, Lost and found) opens it too; if it was only a look, another kind puts the form away again.
- **The place** is the device's, only where the person already allowed it. It never asks by itself. Post without a place asks "Where is this?" and offers "Use my location" or "Only my connections"; the answer sends the post. A choice made on the pill alone never sends it.
- Posting under a made-up name, writing with Pantopus AI, a title and tags are in the whole form.
- **On the phones** the who-sees-it choice also offers people near your home, as the older first step did, and "Where is this?" offers it too. A Spot opens the whole form there, which asks for the business. A post to connections has no kind. A headline is optional in the whole form of a post that opened this way, except for the kinds with fields of their own.
- On the iPhone, what was being made in the Studio comes along when the person switches to Post: its words, pictures and place, and whether it was for connections. One under the made-up name opens on the older steps, whose form says who it is posted as.
- The older Pulse's composer, editing, reposting with your words and the Sports lane are as they were.

## Not approved

These came out of the same research and wait for the founder's yes: a friend's question pinned on top, fewer reactions, changes to Close circle, and quieter pop-ups beyond "Set your Home once…".

## How it was checked

By using the apps on one local server and database with made-up people: one with a home and about a hundred posts nearby, a neighbor who posts for connections and for people nearby, and one with the switch off, for whom nothing changed.

- **Web:** Chrome from 360 to 1,440 px wide with a finger's real touch events, and Safari on an iPhone simulator.
- **iPhone app:** a simulator (iOS 27) and an iPad, upright and sideways, with the largest text, Reduce Motion, a slow network and restarts.
- **Android app:** emulators with Android 13 and 17, at phone and tablet width, with restarts.
- **All three together, on December 22:** a question asked on the iPhone led its author's list, and stood first under "Your street" on the website and on Android. Its answer showed on all three, "solved" on the website and Android, and the author read "Omar has the same question". A Spot posted from Android went the same way. The business map's sheet still moved by its header only.
- **On production's server code (`master`):** the new website and both new apps work. The small list keeps its old order there, without headings.
- **Three fresh reviews of the website part, on December 22.** The first found five faults, above all that opening emptied the list for someone with no place and in a quiet area. The second read the repair of those and found that it only covered a swipe up: another view and back, a post just made, or a map still on its way ended empty too. The third found two faults in that version and two older ones about a late location and My place. All are repaired in [#6707](https://github.com/WangPantopus/amber-lattice-4729/pull/6707), each reproduced first, with the real map engine and an empty map style, and in random sequences of actions compared with the version before.
- **The same rule on both phones,** in [#6779](https://github.com/WangPantopus/amber-lattice-4729/pull/6779) and [#6746](https://github.com/WangPantopus/amber-lattice-4729/pull/6746): each case first shown failing on the version before, then right, in the simulator and the emulator. On Android the map moved in a test build that jumps instead of gliding.
- **What others can read:** a post made at home was read by another person through both lists, both maps, its page and the older feed. Only its author gets the exact spot, and no list says how far away anything is.

**Not checked:** real phones, real pushes, the staging and production sites in use, and the website's map with its real pictures. On Android, moving the map by hand (without a Google Maps key it doesn't move in an emulator) and an album photo that carries its own place (the photo picker hides it). On the iPhone, a place picked far from where a Studio post then goes was checked in the code only.
