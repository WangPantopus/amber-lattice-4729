# Finding things: what we can honestly suggest, and what the server gives

**For:** the sessions that build "Finding things", the next part in section 9 of [the build plan](./09-build-plan-first-part.md).
**Status:** agreed on December 24, 2026, with the three defaults of section 13. Built behind a switch that is off everywhere.
**Server code:** `backend/services/ideas/`, `backend/routes/ideas.js`.
**The screens:** first-visit, where, answer, around, idea, ask-looking and ask-nothing in the drawings (08), under the rules of 07.

## Changes

Anything that changes after this page is agreed is listed here with its date and reason. Fields are added, not renamed.

- **December 25, after the last check of the phones:**
  - **One place to go has two buttons** (section 8), "Take me there" and "Another idea". Quiet, under them: "See their page" and, only when **this** shop takes a pickup order from this person right now, "Order from them" (`order_from`, 4.3). One lunch had five ways on. "Order something to pick up" isn't there beside an idea any more: under one shop's card it sounded like that shop, and led to another.
  - **"Use another place" is in the line that names the place:** "Near Camas, WA · Change".
  - **"Which Springfield?"** says what to do when the right one isn't there: `places_line`, under the list, and "Type a place" in `actions` (4.2).
- **December 24, after the fresh check of the phones: `at_once`** (4.2). "Get something done" opened a page whose only button did what the line below the four choices does. When there is no task to suggest, the app now opens Ask Pantopus directly.
- **December 24, on reading it: the line under listed hours** says "Listed hours, as of November 5. They may have changed." Where the list comes from is in `credit`, which is always shown. Before, the line named OpenStreetMap.
- **December 24, counted again:** the table in section 1. The first count missed part of the area around about one town in twenty, so its numbers were up to 5 points too low.
- **December 24, while building it. No field changed; these words did:**
  - **From a typed town there is no distance,** only the town a place is in: "A café in Vancouver", "A restaurant in Washougal, about 5 miles from Camas". The middle of a town in our list is often not its center, so "about 3 miles from the middle of Camas" would have misled.
  - **A plan's distance from home** says so: "less than a mile from home".
  - **An event whose place we can't find on the map** has a fact that says it: "In Clark County, WA. We can't tell how far it is."
- **December 24: `friends` with a typed town** answers `where` with "Use my location" only (section 5). It would otherwise always say "nothing".
- **December 24: an expired web session** gets `401`, as everywhere, not the answer for someone signed out (section 4.4).
- **December 24, after a review of the server. No field changed; what is suggested did:**
  - **A business on Pantopus speaks for itself.** Its public listing never does: not when it closed early today, and not when the person blocked it.
  - **At night** `do` and `friends` have no idea, only what comes next in `nearest`.
  - **An event** has "Take me there" only when its calendar gives the same house number or town as our map. Every county has a Memorial Park.
  - **Near a time zone line** closing times are told by the clock of whoever asks.
  - **"No plans near you just yet"** when the next plan is later today.
  - The US Virgin Islands are not covered (section 14).

---

## 1. What we can suggest today, and what we can't

Measured on December 24, 2026, from the published places list, public OpenStreetMap data, production's public pages and the code.

### What there is

| Source | What we found | So we can say |
|---|---|---|
| **Places to eat** (the Plans place list, from OpenStreetMap, copied November 5) | About 280,000 restaurants and cafés in the US. **About a third (32%) have opening hours we can read.** Nobody's confirmation comes with them. Of 1,479 places with hours in five areas, 66% had been edited on OpenStreetMap in the last two years, and 18% said they were checked in that time. | "Open until 3 PM", as listed, with where that comes from. Never "open now" as our own word. |
| **Parks and trails** (the same list) | Within 3 miles of the middle of about 3 in 4 towns. Under 3% have hours. | A park by name, in daylight and dry weather. Not that it is free. |
| **Libraries** (the same list) | About 19,000, a quarter with hours. | The same as places to eat. |
| **Museums, cinemas, shops** (the newer venues list, 2.3 million places) | **None has hours.** The published copy is from November 6; hours were added to it on December 2, and December's build was cut off. | Nothing, until the list is built again. |
| **Local events** (the calendars behind Around you) | Only where calendars are connected. The three registered for Clark County held 11 events for the next 7 days, none of them in the next 24 hours (it is Christmas Eve). Production has local news pages for Clark County, Vancouver, Ridgefield, Portland and the Kansas City area; the rest are whole states. | The event, its start and the calendar it came from. Often no address we can point to, and never a price. |
| **Plans nearby** | Real, with their own rules for who may see and join. How many there are in production can't be seen from here. | A plan the person may ask to join. |
| **Businesses on Pantopus** | They keep their own hours and holidays, the best hours we have. **Production has almost none yet.** | "Open until 3 PM", from the business itself. In practice hardly ever, for now. |
| **The big business catalog** | Left out. Showing businesses that haven't joined waits for a lawyer's read (`business_map` in NEXT_STEPS). | Nothing. |
| **Weather** | The service Today already uses. | "Dry for the next 2 hours", with its time. |

**How often there is a place to eat to suggest,** counted at the middle of 519 towns: at least one restaurant or café within 3 miles whose listed hours say it is open for the next 45 minutes.

| Size of town | Towns in the US | Tue 7:15 AM | Thu 12:15 PM | Sat 2:00 PM | Thu 10:45 PM | A park within 3 miles |
|---|---|---|---|---|---|---|
| Small (one ZIP code or none of its own) | 27,088 | 29% | 40% | 37% | 20% | 76% |
| 2 to 4 ZIP codes | 4,492 | 38% | 53% | 53% | 19% | 75% |
| 5 to 14 | 392 | 58% | 66% | 63% | 49% | 79% |
| 15 or more (big cities) | 69 | 91% | 94% | 94% | 88% | 99% |

A sample, so give or take 8 points. **In a small town the honest answer to "Lunch nearby" is "nothing we're sure of" more often than not.** That screen has to be good.

### What is drawn and has no source

No screen may promise these. The last column is what it shows instead.

| Drawn | Why not | Instead |
|---|---|---|
| "Riverfront loop. An 18-minute walk." | Pantopus has no walking routes. | A park or trail by name. No loop, no length, no line on a map. |
| "It starts 4 minutes away", "6-minute walk from work" | No travel times. A routing service costs money per use. | "About 0.4 miles away", measured in a straight line. **Never minutes.** |
| "Free" | Almost no place says so in our data. | Nothing. |
| "45 minutes free. Lunch?", "back before your 1:00 meeting" | No calendar is connected. | Today's idea has a start time of its own (section 7). |
| "Nothing fits in 45 minutes … you'd be back at 1:10" | Needs both of the above. | "Nothing we're sure is open nearby", with the nearest fit and what is wrong with it. |
| "Ginger bowl … $12.40", "Order for $12.40" | Needs a business that takes orders, and there are almost none yet. Ordering is a later part. | The place, and "Take me there". A business on Pantopus opens its own page. |
| "Near Waterfront Way, Vancouver" | Turning a point into a street is billed per use. | "Near Vancouver, WA", from our own town outlines. |
| Typing a street or a landmark under "Type a place" | The address lookup is billed per use, and it puts the words in a web address. | A town or a ZIP code, from our own list of 32,041 towns and 33,653 ZIP codes. |
| "near work" | Nobody is asked for their workplace. | "from home", or from where they said they are. |
| Offering to repeat it | Needs the place kept. | Not in this part. |
| Who is free among friends | We don't know, and shouldn't guess. | A plan one of them is hosting. |

## 2. The rules

1. **Only real rows.** Every idea is one row from a source in section 1. The four choices never call the language model. Code picks and writes the words.
2. **One idea, never a list.** "Another idea" asks for the next one.
3. **Nothing without its source and date.** Hours, weather and events always carry `source`, and the app always shows it.
4. **Only what fits the hour:**
   - **To eat:** open now, and for at least 45 more minutes. Within 0.75 miles first, then 3. Ten only where three miles have too little.
   - **Outdoors:** from sunrise until an hour before sunset, 35 to 95 °F, less than a 40% chance of rain or snow in the next 2 hours, and no severe weather alert. If the weather can't be read, nothing outdoors.
   - **An event or a plan:** starts in 30 minutes to 6 hours, and an event is from the town's or the county's own calendars. Not public meetings, not neighbors' playdates, not online plans, and not events for children unless the person chose kids for their brief.
   - **From 10 PM to 5 AM:** only food that is open. `do` and `friends` say what comes next.
5. **Listed hours don't know about holidays.** Our reader says "Open until 9 PM" on Christmas Day, even for a place whose listing says it closes on holidays. So on January 1, Easter, Memorial Day, July 4, Labor Day, Thanksgiving, December 24, 25 and 31, a place is suggested to eat at only if it set hours for that day on Pantopus. Libraries are left out on every federal holiday. The hours after midnight belong to the day before.
6. **Hours that are too old don't count.** The list may be at most 90 days old. Once the list carries it (section 11), a place's hours count only if someone edited it in the last two years.
7. **Money never changes the order.** Nearest group first. Within a group, hours from the business itself, then the ones with more known about them; the rest change places each day, so it isn't always the same café.
8. **"Nothing" is an answer.** It is said only when every source for that choice answered. If one couldn't be read and nothing was found, the state is `unavailable`.
9. **Left out always:** places Pantopus was asked to hide, businesses the person blocked or that blocked them, their own business, and anything they hid.

## 3. The switch

`finding_things`, off everywhere, read as `taken_care_of` is. One `FeatureFlag` row is the only migration. **The apps show this part only when both switches are on.** So the first part goes on without it.

- **Off:** `POST /api/ideas` answers `404` with `FINDING_THINGS_OFF`, `view=today` has no `idea`, and Ask Pantopus has no new tool.
- **Signed out:** the switch route needs a sign-in, so a signed-out page simply asks and treats `404` as off. Only "on for everyone" counts for someone signed out.

## 4. One idea: `POST /api/ideas`

A `POST`, so that a place is never in a web address. Signed in or not. `Cache-Control: private, no-store`.

| In the body | Needed | What it is |
|---|---|---|
| `want` | yes | `eat`, `do`, `done`, `friends`, or `around` for the card on Around you |
| `where` | no | Section 5. Leave it out when the person hasn't said. |
| `shown` | no | The `id`s already shown, at most 20. "Another idea" is the same request with one more id. The server remembers nothing. |
| `opens` | yes, signed in | What the app can open: `plan`, `post`, `task`, `business`, `assistant`, `start_plan` |
| `device_time_zone` | yes | As in the first part. Used only when there is no place. |

### 4.1 The answer

Every field is always there; `null` means nothing to show.

| Field | Type | What it is |
|---|---|---|
| `as_of`, `time_zone` | | When it was written, and the zone of the place. |
| `want` | string | What was asked. |
| `state` | string | 4.2 |
| `heading` | string | "Lunch nearby" |
| `near` | `{ label, basis }` or `null` | "Near Vancouver, WA". `basis`: `here`, `town`, `home` or `saved`. |
| `idea` | Idea or `null` | Only with `state: "idea"`. |
| `another` | boolean | Show "Another idea". |
| `message` | `{ title, line, note }` or `null` | For every other state. |
| `nearest` | Idea or `null` | Only with `nothing`: the nearest fit. `message.line` says why it doesn't fit. |
| `places` | `{ id, label }[]` | Only with `which`. |
| `places_line` | string or `null` | Only with `which`, **under** the list: "Not here? Type the state too, or a ZIP code." |
| `actions` | Action[] | The buttons under `message`. |

**Idea**

| Field | Type | What it is |
|---|---|---|
| `id` | string | Opaque. Goes into `shown`. |
| `kind` | string | `place`, `business`, `event`, `plan` or `task` |
| `look` | string | The icon: `food`, `coffee`, `park`, `trail`, `library`, `event`, `people`, `home`. One you don't know gets the general icon. |
| `title` | string | "Mill Café" |
| `line` | string | "A café, about 0.4 miles away" |
| `facts` | string[] | At most three: "Open until 3 PM", "Outdoor seating" |
| `source` | `{ line, credit, url }` or `null` | **Always shown when it isn't `null`,** in small text under the facts. `credit` is a licence condition. |
| `starts_at` | time or `null` | For ordering and hiding only. |
| `hide_after` | time | From then on it isn't true any more: take it away, also from a saved copy. |
| `link` | string or `null` | What tapping it opens. |
| `actions` | Action[] | The first one filled, beside "Another idea", which is not among them; see `another`. Every other one is quiet, under those two. |

### 4.2 The states

| `state` | When | What the app shows |
|---|---|---|
| `idea` | Something fits. | The idea, its buttons, and "Another idea" if `another`. |
| `where` | The answer needs a place and there is none, or the typed one wasn't found. | "Where are you?" with its two buttons and `note`. |
| `which` | Several towns have that name. | `places` as buttons, at most six, the largest first, then `places_line` and "Type a place" (`type_place`), with what was typed still in the field. |
| `nothing` | Everything answered and nothing fits, or everything that fits was in `shown`. | `message`, the nearest fit if there is one, and the buttons. |
| `ask` | It needs the person's own words. | **With `at_once: true`:** no page. The app opens Ask Pantopus at once, with `message` ("What needs doing?" · "Say it in your own words. Nothing is sent or booked until you say yes.") above the empty box. While it is being asked, the choice that was tapped shows that it is working. **With `at_once: false`** (tasks were shown before, and there are no more): `message` and a button to Ask Pantopus. Without the field, an older server: the page, as before. |
| `sign_in` | This choice needs an account. | `message` and "Sign in". |
| `unavailable` | A source couldn't be read and nothing else was found. | `message` and "Try again". **Never the words of `nothing`.** |

A state you don't know: show `message` if there is one, else the words of `unavailable`.

### 4.3 Actions

`{ kind, label, style, … }`, as in the first part. Leave out a button whose `kind` you don't know.

| `kind` | Extra fields | What the app does |
|---|---|---|
| `directions` | `name`, `address`, `latitude`, `longitude` | Opens the phone's own maps at **the destination only**. Never add where the person is. |
| `open` | `link` | Opens it with the app's router: `pantopus://plans/{id}`, `pantopus://posts/{id}`, `pantopus://homes/{home}/tasks/{id}` as in the first part, and `pantopus://business/{username}` (`/b/{username}` on the web). |
| `web` | `url` | Opens the event's own page, or for someone signed out a business's public page. |
| `order_from` | `link` | "Order from them", only on a business's card and only for an app that knows it. Opens the shop's own order page: `/b/{username}?order=1&location={id}&source=assistant`, the kind of address `choose` has in [contract 14](./14-ordering-contract.md) (4.2), without a thing chosen. **Keep `location`:** the order is for the very place the card is about, also at a shop with several. Pass `source` on. |
| `use_location` | | Asks for the location once, then sends the same request with `where`. |
| `type_place` | | Shows a field for a town or ZIP code. |
| `ask` | `text` or `null` | Opens Ask Pantopus with `text` in the box, not sent. |
| `start_plan` | | Opens the app's own form for a new plan. |
| `change` | | Goes back to the four choices, or in Ask Pantopus puts the words back in the box. |
| `sign_in`, `try_again` | | As they say. |

### 4.4 When it can't answer

| Status | Code | What to show |
|---|---|---|
| 400 | `INVALID_REQUEST` | A fault in the app. The words of `unavailable`. |
| 401 | | The session ended: sign in again, as everywhere. |
| 404 | `FINDING_THINGS_OFF` | The old screens. |
| 429 | `RATE_LIMITED` | "That's a lot of ideas for now. Try again in a little while." Respect `Retry-After`; never ask again by yourself. |
| 503 | `IDEAS_UNAVAILABLE` | The words of `unavailable`. |
| No connection | | Section 9. |

It answers within 4 seconds. After 1 second show "Looking nearby…" with "Stop"; Stop ends the request.

## 5. The place

| `where` | From | What the server does |
|---|---|---|
| left out | Someone with a home or a saved place | Uses the place Today shows. `basis` is `home` or `saved`. |
| left out | Anyone else | `state: "where"`, when the choice needs a place. |
| `{ "kind": "point", "latitude": …, "longitude": … }` | "Use my location" | **The app rounds to three decimals (about 100 meters) before sending.** The server rounds again. |
| `{ "kind": "typed", "text": "Springfield" }` | "Type a place", at most 80 characters | Looks in our own list. One match: goes on. Several: `which`. None: `where`, with "We couldn't find that town". |
| `{ "kind": "picked", "id": "town:4169600" }` | A button from `which` | Goes on. |

For a town or a ZIP code there is no distance, because the person is somewhere in it: "A café in Vancouver".

**Which choices need a place:** `eat`, `do` and `friends`. **`done` never asks.** With a home, the first answer uses it without asking, and "Change" stands behind the place it names.

**Plans need a real location.** Their own rule lets someone ask to join from a home, a saved place or a fresh location, not from a typed town. So for `friends` the question has only "Use my location", and with a typed town `do` has events and places but no plans.

### "Used for this answer, then forgotten"

To make that sentence true:

| | |
|---|---|
| **Not saved** | No table, no account field, no "recent places". The area's weather is kept in the server's memory only, for at most 30 minutes, by a square of about 3 miles and with nobody's name. A read of our own database gets a box on a grid of about 7 miles, never the point. |
| **Not logged** | The request log has the route's name and never the body. The weather code no longer writes any place into the log when it fails, for anyone. The log line for this route leaves out the caller's network address, as it does for Unlisted. |
| **Not counted** | No analytics event. Only a tally of answers by `want` and `state`, without a person or a place. |
| **Not passed on** | No map or address service gets it. The weather service gets the middle of the square. The place list is read in pieces of about 12 by 17 miles, by our server, which keeps the last pieces it read in memory, with nobody's name. |
| **Not kept by the apps** | Held in memory until the screen closes. Not in crash reports, not in the web's offline storage. |

**Ask Pantopus is different.** What someone types there is kept in their conversation until they delete it. So **never show that sentence under a question typed to Ask Pantopus**, and don't put a given place into the box for them (section 8).

## 6. The four choices, and Around you

| `want` | Button | Tried in this order |
|---|---|---|
| `eat` | Lunch nearby | A business on Pantopus or a listed restaurant or café. Not bars, and not fast food (the list doesn't have it). |
| `do` | Something to do | 1. A plan they may join. 2. An event. 3. A park or trail. 4. A library that is open. |
| `friends` | See friends | 1. A plan hosted by one of their connections. 2. Another plan nearby, and the words say they don't know the host. 3. `nothing`, with "Start a plan". |
| `done` | Get something done | 1. A task on their home's list that is theirs or nobody's, soonest first, then those without a date. 2. `ask`, with `at_once` when nothing was shown yet. Never a business we guess they need. |
| `around` | the card "Right now" on Around you | 1. A plan or event. 2. At mealtimes, a place to eat. 3. A park or trail. Uses the place Today shows. **Anything but `idea`: no card at all,** just the news as today. |

**Headings by the hour** for `eat`: "Breakfast nearby" from 5:00, "Lunch nearby" from 10:30, "Dinner nearby" from 5:00 PM, and "Something to eat nearby" from 3:00 to 5:00 PM and after 9:30 PM. The button follows the same hours if the founder agrees (section 13).

**Words that must stay honest**

- A place: "Open until 3 PM", with "Listed hours, as of November 5. They may have changed."
- A business on Pantopus: "Open until 3 PM", with "Hours from Mill Café".
- An event: "Listed by Vancouver Library, read at 11:40 AM". It must say when it starts and where it is, and it is used only if its calendar still had it within the last 3 hours, so a canceled event goes. "Take me there" only when its place has the exact name of one place on our map and the same house number or town; otherwise "See the details".
- A plan: how far, as closely as Plans says it: "less than a mile", "about 2 miles". Never the exact place.
- **Never:** "open now", "best", "popular", "free", "quiet", a rating, a number of minutes, or a price we didn't read.

## 7. Today's idea

`GET /api/ai/needs-you?view=today` gets one more field, `idea` (an Idea or `null`), when `finding_things` is on. The answer is otherwise unchanged.

It is filled only when **all** of these hold:

- `state` is `quiet`;
- a plan they may join, or an event, starts in 45 minutes to 4 hours, between 7 AM and 9 PM, near the place Today shows;
- the person hasn't paused everything.

**A place never leads Today.** A café is open every day, so it would only fill the space.

With an `idea`, the card is titled "Right now" and shows it with its first button and "Not today". Without one: "You're all set", as now. `quiet` stays filled in, so an app that doesn't know `idea` is right too.

- **"Not today"** hides ideas on Today until midnight. The app keeps that itself, per account; nothing is sent.
- The idea has the same 1.5 seconds as every other source. Late or failed means `null`, never `partial`: a missing idea is not a problem to report.
- Never a notification.
- Never swap the card while someone is reading it.

## 8. "Or say it in your own words"

**Signed in:** Ask Pantopus, as it is today, within its daily limits. It gets one new read tool, `find_idea`, which gives the answer of section 4 and nothing else to choose from. Apps that list `"idea"` in `cards` get it as a card of type `idea`; others get the same facts in a sentence.

- While it looks, the status line is "Looking nearby…". Not "near work".
- **When it needs a place,** the card has `state: "where"`. The app asks, sends `POST /api/ideas` itself, and shows the answer in the conversation. The place reaches neither the model nor the saved conversation.
- "Nothing fits" shows `message`, "See Harbor Deli" for the nearest fit, and "Change my ask".
- It can't promise a time to be back, and says so if asked: "I can't see how long the way takes."

This is the only part that uses the language model, and it is the same assistant people already have. The new tool makes each question to it slightly longer.

**Signed out:** "Sign in to ask in your own words."

### The sentences the apps hold

Everything else comes from the server.

| Where | Words |
|---|---|
| The four choices | Lunch nearby (by the hour, section 6) · Something to do · Get something done · See friends |
| Below them | Or say it in your own words |
| Beside the filled button of an idea | Another idea |
| Behind the line that names the place | Near Camas, WA **· Change** (opens the question for the place; also with `nothing`) |
| Over the card on Today and Around you | Right now |
| On Today's card | Not today |
| While it looks, after 1 second | Looking nearby… · button: Stop |
| The field after "Type a place" | Town or ZIP code |
| The phone won't share the location | We can't see where you are. Type a town or ZIP code instead. (For See friends: We can't see where you are, so we can't look for plans near you.) |
| Offline | Section 9 |

## 9. How old an answer may be, and offline

| What | At most |
|---|---|
| An idea on the screen | Until `hide_after`. Around you asks again when it appears and the last answer is over 30 minutes old. |
| Whether a place is open | Worked out for each request, never stored. |
| The list of places | 90 days (section 2). Today's is 49 days old. |
| Weather | 30 minutes |
| An event | Seen in its calendar within 3 hours |
| Plans, tasks, blocks | Read for each request |

`hide_after` is the earliest of: an hour after `as_of`, 45 minutes before closing, an hour before sunset, and the start of the event or plan. A task has only the first.

**Offline, the same for all four choices:** the server isn't asked, nothing is queued, and no old idea is brought back.

- Nothing on the screen yet: **"You're offline"** · "We can't look for something nearby right now." · Try again. "Get something done" also keeps its way to the tasks already on the phone.
- An idea is already there: it stays until `hide_after`, with "You're offline. This is from 12:15 PM." "Take me there" still works, since the maps app opens by itself. "Another idea" is gray.

## 10. Who can see what, and limits

| | Signed out | Signed in |
|---|---|---|
| `eat` | Places. Businesses on Pantopus with a public page and a public address. | The same, minus who they blocked |
| `do` | Events, parks, libraries. **No plans.** | Plans too |
| `friends`, `done` | `sign_in` | Yes |
| Own words | `sign_in` | Yes |
| Limit | 20 an hour and 60 a day per network. 600 an hour for everyone signed out together. | 60 an hour per person, and the 60 requests a minute every person has for everything that isn't a read |
| Weather lookups | At most 100 new squares an hour, all signed out together. After that, nothing outdoors. | Today's |

- **Why no plans when signed out:** each public plan has a page for whoever has its link, but no list of plans nearby is open to strangers. This must not become one.
- **Plans** go through the same checks as the Plans tab: who may read them, blocks, mutes, hidden posts, businesses' plans and full plans. Only plans where `can_ask` is true. Private plans never appear, also not to someone invited: that is in Needs you.
- **Who else is going** is never said, only how many. A host's name is shown as the plan's own card shows it.
- **Tasks:** the first part's rule. Another member's task is never shown.
- **Nobody signed out sees this yet:** the apps open on their sign-in screens, and the web's Today needs an account. The server can answer, but no page asks (section 13).

## 11. What it costs

**Nothing per use** for the four choices, Around you and Today's idea: our own lists, our own database, public calendars we already read, and the weather service we already have. Left out because they cost per use: street and landmark search, street names for a point, walking times and routes, place photos and ratings.

**On the web, no map picture on the answer:** each map opened there counts toward Mapbox's paid allowance. Use the picture for its kind. The iPhone and Android can show their own small map with one pin.

**Two facts the monthly list keeps from its next run on,** free. They work after a promotion and one run from `master`; until then nothing changes:

1. The month each place was last edited, so hours nobody has touched for two years are left out.
2. Whether a park is private, so that one is never suggested. In the same five places none of 385 named parks was marked private, so this is a precaution.

The same run brings hours for museums, cinemas and shops. Suggesting those is a small change for later, once the hours are there to look at.

## 12. Examples

Thursday, January 14, 2027. The places, people and small town are made up.

| | **A well-covered city,** 12:15 PM | **A thin town,** 12:15 PM | **Late,** 10:45 PM | **No place given** | **Offline** |
|---|---|---|---|---|---|
| **Lunch nearby** | `idea` **Mill Café** · A café, about 0.4 miles away · Open until 3 PM · Take me there | `nothing` **Nothing we're sure is open nearby** · Rim Diner, in Alder Creek, is the closest we know, but nobody has listed its hours. · See where it is, Try something else | `nothing` **Nothing we're sure is open right now** · Mill Café opens at 7 AM. · Try something else | `where` **Where are you?** · So we can find something close. | Section 9 |
| **Something to do** | `idea` **Board games at the library** · Today at 2:00 PM, Vancouver Library · See the details | `idea` **Creekside Park** · A park in Alder Creek · Light until 4:46 PM · Dry for the next 2 hours · Take me there | `nothing` **Nothing we'd send you out for at this hour** · The next thing nearby is Winter concert, tomorrow at 10:30 AM. · See the details | `where` | Section 9 |
| **Get something done** | `idea` **Change the water filter** · On your home's list, no date yet · See the task | `ask` **What needs doing?** · Say it in your own words. Nothing is sent or booked until you say yes. · Ask Pantopus | The same as by day: it is only a list. | The same: it never asks where. | Section 9 |
| **See friends** | `idea` **Thursday walk** · Today at 3:30 PM, about 2 miles from home · Dana is hosting · 3 going, room for 5 more · See the plan | `nothing` **No plans near you today** · You could start one. Nobody is asked until you post it. · Start a plan | `nothing` **No plans near you tonight** · The next one is Coffee walk, tomorrow at 9:00 AM. · See the plan, Start a plan | `where` | Section 9 |

**Lunch in a city**

```json
{ "want": "eat", "where": { "kind": "point", "latitude": 45.627, "longitude": -122.673 }, "shown": [],
  "opens": ["plan", "post", "task", "business", "assistant", "start_plan"], "device_time_zone": "America/Los_Angeles" }
```

```json
{
  "as_of": "2027-01-14T20:15:00.000Z", "time_zone": "America/Los_Angeles",
  "want": "eat", "state": "idea", "heading": "Lunch nearby",
  "near": { "label": "Near Vancouver, WA", "basis": "here" },
  "idea": {
    "id": "place:osm:node/100200300", "kind": "place", "look": "coffee",
    "title": "Mill Café", "line": "A café, about 0.4 miles away",
    "facts": ["Open until 3 PM", "Outdoor seating"],
    "source": {
      "line": "Listed hours, as of November 5. They may have changed.",
      "credit": "© OpenStreetMap contributors", "url": "https://www.openstreetmap.org/copyright"
    },
    "starts_at": null, "hide_after": "2027-01-14T21:15:00.000Z", "link": null,
    "actions": [ { "kind": "directions", "label": "Take me there", "style": "filled",
      "name": "Mill Café", "address": "100 Example Street, Vancouver", "latitude": 45.6301, "longitude": -122.6688 } ]
  },
  "another": true, "message": null, "nearest": null, "places": [], "actions": []
}
```

**Lunch in a thin town** (the fields not shown are `null`, `[]` or `false`)

```json
{
  "want": "eat", "state": "nothing", "heading": "Lunch nearby",
  "near": { "label": "Near Alder Creek, OR", "basis": "town" },
  "message": { "title": "Nothing we're sure is open nearby",
    "line": "Rim Diner, in Alder Creek, is the closest we know, but nobody has listed its hours.", "note": null },
  "nearest": {
    "id": "place:osm:node/100200301", "kind": "place", "look": "food", "title": "Rim Diner",
    "line": "A restaurant in Alder Creek", "facts": [],
    "source": { "line": "Listed as of November 5.", "credit": "© OpenStreetMap contributors", "url": "https://www.openstreetmap.org/copyright" },
    "starts_at": null, "hide_after": "2027-01-14T21:15:00.000Z", "link": null,
    "actions": [ { "kind": "directions", "label": "See where it is", "style": "plain", "name": "Rim Diner", "address": null, "latitude": 44.1002, "longitude": -120.2003 } ]
  },
  "actions": [ { "kind": "change", "label": "Try something else", "style": "plain" } ]
}
```

**No place given**

```json
{
  "want": "eat", "state": "where", "heading": "Lunch nearby",
  "message": { "title": "Where are you?", "line": "So we can find something close.", "note": "Used for this answer, then forgotten." },
  "actions": [ { "kind": "use_location", "label": "Use my location", "style": "filled" }, { "kind": "type_place", "label": "Type a place", "style": "plain" } ]
}
```

**Several towns with that name**

```json
{
  "want": "eat", "state": "which", "heading": "Lunch nearby",
  "message": { "title": "Which Springfield?", "line": null, "note": "Used for this answer, then forgotten." },
  "places": [ { "id": "town:2567000", "label": "Springfield, MA" }, { "id": "town:2970000", "label": "Springfield, MO" }, { "id": "town:1772000", "label": "Springfield, IL" } ],
  "places_line": "Not here? Type the state too, or a ZIP code.",
  "actions": [ { "kind": "type_place", "label": "Type a place", "style": "plain" } ]
}
```

**An event on Today, when nothing needs the person** (the new field in `view=today`)

```json
"idea": {
  "id": "event:7d5f3c51", "kind": "event", "look": "event",
  "title": "Board games at the library", "line": "Today at 2:00 PM, Vancouver Library",
  "facts": ["In Clark County, WA. We can't tell how far it is."],
  "source": { "line": "Listed by Vancouver Library, read at 11:40 AM", "credit": null, "url": "https://library.example/events/board-games" },
  "starts_at": "2027-01-14T22:00:00.000Z", "hide_after": "2027-01-14T21:15:00.000Z",
  "link": "pantopus://posts/7d5f3c51-8a0f-4c0e-8f57-6f0e5a1f2c11",
  "actions": [ { "kind": "open", "label": "See the details", "style": "filled", "link": "pantopus://posts/7d5f3c51-8a0f-4c0e-8f57-6f0e5a1f2c11" } ]
}
```

**Signed out, "See friends"**

```json
{
  "want": "friends", "state": "sign_in", "heading": "See friends",
  "message": { "title": "Sign in to see plans near you", "line": "Plans are only for people on Pantopus.", "note": null },
  "actions": [ { "kind": "sign_in", "label": "Sign in", "style": "filled" } ]
}
```

**It couldn't look**

```json
{
  "want": "do", "state": "unavailable", "heading": "Something to do",
  "message": { "title": "We couldn't look just now", "line": "It may be your connection, or it may be us.", "note": null },
  "actions": [ { "kind": "try_again", "label": "Try again", "style": "plain" } ]
}
```

## 13. For the founder

Each has a default, so building can start.

1. **May we suggest a place by hours nobody has confirmed for us,** if the card always says where they come from and that they may have changed? **Answered by the founder on December 24, 2026: yes, always with that note.**
2. **May "Lunch nearby" say "Breakfast nearby" in the morning and "Dinner nearby" in the evening?** The drawing has only lunch. *Default: yes.*
3. **Should people without an account get this, and on which page?** No page shows it to them today. *Default: the server can answer them, and no page asks until there is a decision.*

## 14. Weak spots to know about

- **We will sometimes send someone to a closed door.** There is no button yet to say "It's closed": keeping that needs a place to store it.
- **In a small town most answers will be a park or "nothing".**
- **What Pantopus remembers** ("No shellfish") is not used by the four choices. Only Ask Pantopus reads it.
- **Only the 50 states, DC and Puerto Rico.** Elsewhere the state is `nothing`: "Pantopus doesn't know places here yet."
- **Straight-line distance** can mislead across a river.
- **The first look at a new area** reads the list over the network. On a developer's computer it took 0.15 seconds for most of 15 towns and 0.4 at worst, about as long as the second look. The very first request after the server starts took 1.7 seconds. The hosted server wasn't measured.
- **Events for children** are told apart by their words ("Lapsit", "ages 5-11"), so one can still slip through.
