# The first part: what the server gives, and what the apps say

**For:** the iPhone, Android and web sessions of [the build plan](./09-build-plan-first-part.md). It is complete: build from this page without asking.
**Server code:** `backend/services/ai/needsYouToday.js`, `backend/services/ai/takingCare.js`, `backend/services/ai/pauses.js`, `backend/routes/ai.js`.

## Changes

Anything that changes after December 24, 2026 is listed here with its date and reason. Fields are added, not renamed.

- **December 25, after the last check of the phones:** on the evening itself the pickup reminder says "This evening", not "The evening before tomorrow's pickup". And the page about a plan's forecast (`plan_weather`) says "Nobody else is told anything." only as long as the host hasn't told the group.
- **December 25, after the second round of the phones' check. No field is new:**
  - **"Still coming?" names the plan, and says what changed** (3.5): "Saturday walk" · "Now at Crown Park". Before, it asked for a yes to a new place without saying which. When a plan changes twice before somebody answers, first its time and then its place, both are said. The older list (without `view=today`) says "Saturday walk · now at Crown Park" too.
  - **A table that doesn't fit its plan any more** has an item of its own, `table_unfit` ([contract 15](./15-friends-and-plans-contract.md), 6.8).
- **December 24, after the fresh check of the phones. One field is new, `weather`:**
  - **One row for one plan** (4.2). A weekly plan or a repeating one and the forecast for its next date were two rows with one name, and counted twice. Now the plan's own row carries the forecast: while there is one, it is the row's `line`, and the page about it has both. A plan that isn't repeated keeps its `plan_weather` row. Paused, it stands there once.
  - **`weather`** on the rows of a plan (section 4): `dry` has the sun, `likely` the cloud with rain, `null` the calendar. "It looks dry for Tuesday" had a cloud with rain.
  - **After the host has told the group,** the row says so and has no "Tell the group" ([contract 15](./15-friends-and-plans-contract.md), 4.3).
  - **"Keep it going until …"** is there only when it moves the end (4.1). A plan set up this week had a button that changed nothing.
  - **`plan_weather` in Needs you** names the plan under its title, "Saturday walk", not the day the notice came (3.5).
- **December 24, after a fresh check of the website. One field and one name for `opens` are new:**
  - **`more_line_kept`,** and `kept` in the request: the line under an item the app keeps first although the newest answer has another lead (3.7). Before, that line could leave out the very thing that closes first.
  - **Two sources more:** `chat_ask`, a request in a chat that waits for this person's answer, for two weeks at most and never past its own time, and `plan_invite`, an invitation to a plan they haven't answered. Before, "You're all set" showed while somebody waited. **Send `chat` in `opens`** when the app opens a chat.
  - **Words:** a bill has its amount in the title, a new order says what happens without an answer, "The rest can wait" is gone while something is overdue, and the button for a weekly plan names its new end: "Keep it going until June 3".

- **December 24, with [Your week](./12-your-week-contract.md), only for people with its switch:** two types in Needs you (`your_week`, `home_ask_back`), one action (`week_not_now`), one name for `opens` (`week`), and in Taken care of one kind (`home_ask`) and one control (`take_back_ask`). What each does is in section 7.1 of that page. An app that doesn't know them needs no change.
- **December 24, two sentences, noticed on a phone. No field changed:**
  - **A pickup that needs its date** is said by its evening: "Wednesday evening, December 30", not "The evening before Thursday, December 31's pickup". Within a week it is still "The evening before Saturday's pickup".
  - **From 10 PM until 4 AM** the quiet card says "Have a good night." It said "Enjoy your evening." at 3 AM.
- **December 24, after a review of the server. No field changed; groups and words did:**
  - **New orders** are under "Before …" only when they close within three hours. One that can wait until this evening is under "Today", until tomorrow under "Later". Before, all of them were under "Before …".
  - **Past midnight** the time is said, not "tomorrow", for anything within three hours: "Answer by 12:10 AM", "By 12:10 AM", "It starts at 12:10 AM", and the heading "Before 1:00 AM". A task due that soon is listed even when "Coming up at home" has it, so hide it there as usual.
  - **Rain over a plan (`plan_weather`)** ranks by its plan: today's under "Today", within three hours under "Before …", tomorrow's under "Later". It now has a `line` ("It starts at 6:30 PM"), a `deadline` and a `hide_after`: once the plan has begun it goes.
  - **More plans are listed:** the newer kinds, online plans, businesses' plans the person runs, and plans still picking a date ("Game night · Picking a date", with no `line`). They were missing, so the answer could be `quiet` while people waited to join.
  - **`device_time_zone`** is also used when the person's own zone couldn't be read in time, so always send it.
  - **An item's `link`** opens the item whichever buttons it has. `still_coming` has a link to its plan and no `open` button: tapping the row opens the plan. Section 3.1 said otherwise.
  - **Resume** also drops notices that were still waiting for quiet hours to end (section 5).
- **December 24: the link to the screens' rules** in section 3.5 pointed at the wrong repository. Nothing else changed with it.
- **December 24: `device_time_zone` added** to the requests in sections 3 and 4. A new account with no home or place would otherwise read its times in the server's default zone.
- **December 24: people who wait for an answer are always under "Today"** (or higher), even when the plan is on Saturday. Only the page's order changed.
- **December 24: web addresses for the links on Taken care of** (section 7), and what to do with one an app can't open (section 4).
- **December 24: a weekly plan's last week** has a line of its own: "Its last week. It ends Saturday" (section 4.2).

---

## 1. The switch

`GET /api/feature-flags/taken_care_of` (signed in) answers

```json
{ "flagName": "taken_care_of", "enabled": true }
```

The name to read is `taken_care_of`. Read it the way each app already reads `pulse_reinvented`: at launch, when the app comes back to the front, and when the account changes. Keep the last answer per account, so Today doesn't change shape while it opens. No answer yet, an error, or a server that doesn't know the name (`enabled: false`) all mean **off**.

- **Off:** everything as today. The four quick buttons, today's Needs you with the app's own rows, Settings → "What Pantopus does for you". Don't call the new routes and don't send `ask_bar`.
- **On:** everything on this page.

The switch can go off while the app is open. The server then answers `view=today` with **the old answer** (it has no `view` field) and the routes in sections 4 to 6 with `404`. Either one means: go back to the old screens now. Turning the switch off also ends a person's pause.

## 2. Rules for everything here

- **The words come from the server** wherever this page shows a field for them. Show them as they are: don't rebuild a sentence from parts, change its case, or add a full stop. The few sentences an app holds itself are in section 9, word for word.
- **Times are written in the person's own time zone** by the server. `*_at`, `deadline` and `hide_after` are UTC (`2026-12-24T15:40:00.000Z`), for ordering and hiding only.
- **Every field listed is always present.** `null` means "nothing to show": leave its place out.
- **Ignore fields you don't know.** More will be added.
- **Ids are opaque strings.** Don't take them apart.
- **Only the signed-in person's own things are ever in these answers.** Clear them when the account changes.
- Text is plain text, never HTML or Markdown.

## 3. Needs you: `GET /api/ai/needs-you?view=today`

| Query | Needed | What it is |
|---|---|---|
| `view=today` | yes | Without it the answer is the old one, unchanged. |
| `home_id` | when Today shows a home | The id of the home Today is showing. The server leaves out that home's tasks due tomorrow or later ("Coming up at home" has them) and adds tomorrow's bins. Leave it out for a saved address or a person with no home. An id that isn't one of theirs is ignored. |
| `opens` | yes | What this app can open, separated by commas, from the table in 3.4. Anything else is left out by the server, so it can never lead. Without `opens` nothing is left out. |
| `kept` | when an item is on the screen | The `id` of the item the app shows first now. `more_line_kept` then leaves out exactly that one, also when it no longer waits. Without it the server takes it to be one that still does. |
| `device_time_zone` | yes | The device's time zone, such as `America/New_York`. Used when Pantopus doesn't know the person's home or place, or can't read it just now. |

Example for a phone:

```
GET /api/ai/needs-you?view=today&home_id=5d0c0b0e-6c1f-4a55-9f0e-3a7a2f1f0b11&opens=plan,plan_requests,task,home_members,notifications,connections,assistant,post,dispatch,business_dispatch,business_orders,order,invoice,activity,mailbox,pickup_days&device_time_zone=America/Los_Angeles
```

### 3.1 The answer

| Field | Type | What it is |
|---|---|---|
| `view` | `"today"` | Always there. **Missing means the switch is off for this person** (section 1). |
| `as_of` | time | When the server wrote it. |
| `time_zone` | string | The zone the words are written in, such as `America/Los_Angeles`. |
| `state` | `"items"`, `"quiet"` or `"partial"` | See 3.2. |
| `lead` | Item or `null` | The one item Today shows. |
| `more` | Item[] | The others, in the server's order. Never sort or filter them. |
| `more_line` | string or `null` | The line under the lead: "2 more, next by 7:40". |
| `more_line_kept` | string or `null` | The same line for an app that keeps another item first (3.7): it counts and names the soonest of all the others, "15 more, next by 10:25". Use it whenever the newest answer's `lead` isn't the item on the screen. |
| `page_line` | string or `null` | The line under the title of the page that lists everything: "3 before 8:00. The rest can wait." The second sentence is never there while something is overdue. |
| `groups` | `{ key, title }[]` | The headings of that page, in order, only the ones in use. Each item names its group. |
| `quiet` | `{ title, line }` or `null` | Only with `state: "quiet"`. |
| `problem` | `{ title, line }` or `null` | Only with `state: "partial"`. |
| `elsewhere` | `{ count, line }` or `null` | Things that wait but that this app can't open (`opens`). |
| `taking_care` | `{ count, paused, line }` or `null` | The one line under Needs you. `null`: it couldn't be read, show nothing. |

**Item**

| Field | Type | What it is |
|---|---|---|
| `id` | string | Stays the same between reads. Use it as the row's key. |
| `type` | string | Picks the icon (3.5). A type you don't know gets your general icon and works like any other. |
| `group` | string | A `key` from `groups`. |
| `title` | string | "Put out the sports bag" |
| `subtitle` | string or `null` | "For you" |
| `line` | string or `null` | "By 7:40" |
| `deadline` | time or `null` | When it is due or closes. |
| `hide_after` | time or `null` | From this moment on, don't show the item, even from a saved copy. The next one leads. |
| `link` | string or `null` | What tapping the item opens, whichever buttons it has: `still_coming` opens its plan. `null` only for `pickup_tomorrow`, whose button is the action. |
| `subject` | object or `null` | What it is about: `{ "type": "task", "id": "…", "home_id": "…" }`, `{ "type": "plan", "id": "…" }`, … |
| `actions` | Action[] | One or two buttons, in order. |

**On the lead** show `title`, `subtitle`, `line` and the buttons. **On the page**, a row shows `title` and under it `line`, or `subtitle` when `line` is `null`; the whole row opens the item, and its buttons are on the opened row or beside it as the platform does.

### 3.2 The three states

| `state` | What the app shows |
|---|---|
| `items` | The lead, then `more_line`. If `lead` is `null` (everything that waits is in `elsewhere`), show `elsewhere.line` in the card and nothing else. |
| `quiet` | `quiet.title` and `quiet.line`. **This is the only state that may say "You're all set".** |
| `partial` | Something couldn't be checked. **With a `lead`:** show it as usual, and under `more_line` a small "We couldn't check everything." with "Try again". **Without one:** `problem.title`, `problem.line` and "Try again". Never the quiet words. |

A state you don't know: show the lead if there is one, and nothing if not.

When the request itself fails, keep what was there (minus items past `hide_after`). With nothing saved, show the words of `partial` from section 9.

### 3.3 Actions: the whole list

`{ "kind", "label", "style", … }`. `style` is `"filled"` ("yes, do it") or `"plain"`. No action carries an address to call: the app sends the request it already has.

| `kind` | Extra fields | What the app does |
|---|---|---|
| `open` | `link` | Opens the link with the app's own router (3.4). |
| `task_done` | `home_id`, `task_id` | Hides the item at once and shows "Done" with "Undo" for 5 seconds. When the time ends, or the person leaves the page or the app, sends `PUT /api/homes/{home_id}/tasks/{task_id}` with `{"status":"done"}`. Undo sends nothing. If it fails, the item comes back with "That didn't save. Try again." Read the list again afterwards. |
| `still_coming` | `plan_id`, `coming` (boolean) | Sends `POST /api/plans/{plan_id}/still-coming` with `{"coming": …}`, then reads the list again. `false` takes the person out of the plan, so first ask as the plan's own page does. |
| `pickup_days` | none | Scrolls to the pickup days in "Coming up at home", as the bins do. |

**An action you don't know:** leave its button out. If none is left, the row still shows, and opens `link` if there is one.

### 3.4 Links, and what to send in `opens`

| Name in `opens` | Link | Web page |
|---|---|---|
| `plan` | `pantopus://plans/{id}` | `/app/plans/{id}` |
| `plan_requests` | `pantopus://plans/{id}/requests` | `/app/plans/{id}` (its requests) |
| `task` | `pantopus://homes/{home}/tasks/{id}` | `/app/homes/{home}/tasks/{id}` |
| `home_members` | `pantopus://homes/{home}/members?tab=requests` | `/app/homes/{home}/members?tab=requests` |
| `notifications` | `pantopus://notifications` | `/app/notifications` |
| `connections` | `pantopus://connections?tab=requests` | `/app/connections?tab=requests` |
| `assistant` | `pantopus://assistant?nudge={id}` | leave the name out if the web can't open one |
| `post` | `pantopus://posts/{id}` | `/app/feed/post/{id}` |
| `dispatch` | `pantopus://dispatch/{id}` | `/app/dispatch/{id}` |
| `business_dispatch` | `pantopus://business/{business}/dispatch/{id}` | `/app/businesses/{business}/dispatch/{id}` |
| `business_orders` | `pantopus://businesses/{business}/orders` | `/app/businesses/{business}/dashboard?tab=orders` |
| `order` | `pantopus://order/{id}` | `/app/orders/{id}` |
| `invoice` | `pantopus://invoice/{id}` | `/app/invoice/{id}` |
| `activity` | `pantopus://activity?tab=active` or `?tab=bookings` | `/app/activity?tab=…` |
| `mailbox` | `pantopus://mailbox` | `/app/mailbox/personal` |
| `chat` | `pantopus://chat/{room}` | `/app/chat/{room}` |
| `pickup_days` | no link: the action above | the same |

Send a name only when the app really opens it. A name the server doesn't know is ignored.

### 3.5 Every type

The order of urgency, from [07, section 4](https://github.com/WangPantopus/amber-lattice-4729/blob/docs/autopilot-first-use-and-retention/docs/product/autopilot-v2/07-ui-design-spec.md): **1** a closing window, **2** a commitment, **3** someone waiting, **4** timely, **5** optional. Anything in 3 that closes within three hours moves up to 1. Inside a group the order is the step, then the time.

| `type` | Step | `title` | `subtitle` | `line` | Buttons |
|---|---|---|---|---|---|
| `business_orders` | 1 | 2 new orders at Chen Ceramics | The first came in at 7:01 | Answer by 7:12, or the first is canceled (one order: "or it's canceled") | See the orders |
| `order_ready` | 1 | Order PX-1042 is ready | Pier Kitchen | | Show code |
| `order_ready` (three or more, as one) | 1 | 3 orders are ready | Pier Kitchen, Mill Café | | Show codes |
| `task` | 2 | Put out the sports bag | For you | By 7:40 · Due today · Was due Monday | **Done**, See the task |
| `bill` | 2 | Bill from Ridge Plumbing, $450.00 | Water heater repair | Due today · Due Friday · Was due Monday | See the bill |
| `appointment` | 2 | Appointment today at 2:30 PM | Haircut · Main Street Barbers | | See the booking |
| `pickup_tomorrow` | 2 | Pickup is tomorrow | Garbage and recycling | | See pickup days |
| `dispatch_job` | 2 | Gutter cleaning · Tue 9:00 AM | Camas · for Ridge Gutters | | See the job |
| `plan_weather` | 2 | the notice's own title: Rain likely for your walk | the plan: Saturday walk | It starts at 6:30 PM | Take a look |
| `still_coming` | 3 | Still coming? | Saturday walk | What changed: Now Saturday at 10:30 AM · Now at Crown Park · Now Saturday at 10:30 AM, at Crown Park · Now at Maya's place · Now online, with a new link | **I'm coming**, Can't make it |
| `plan_requests` | 3 | 2 people want to join | Saturday walk · Sat 9:00 AM (or: Game night · Picking a date) | Answer by Saturday | See who asked |
| `plan_invite` | 3 | Maya invited you to “Game night” | Friday at 7:00 PM (or: Picking a date) | Answer by Friday | See the invitation |
| `chat_ask` | 3 | Maya needs help · Maya suggests a time · Sam suggests another time · Maya asks: Can you put the bins out on Wednesday by 8:00 PM? | what they ask, and when | Answer by 6:00, for a job at home | See the question |
| `home_invite` | 3 | Join Alder Lane | From Priya · Until Fri, Jan 1 | | See the invitation |
| `household_request` | 3 | Lee asked to join your home | Camas | | See the request |
| `connection_request` | 3 | Lee wants to connect | | | See the request |
| `money_request` | 3 | Lee asked you for $20.00 | Pizza | Due Friday | See the request |
| `quote` | 3 | 1 quote waiting from a local pro · 2 quotes waiting from local pros | Ridge Plumbing | Answer by Friday | See the quote |
| `booking_new_time` | 3 | New time for Gutter cleaning | They suggest Fri, Jan 8 at 9:00 AM · Ridge Gutters | | See the new time |
| `dispatch_changed`, `dispatch_done`, `dispatch_quotes`, `dispatch_pay`, `dispatch_invite`, `dispatch_item_offer`, `dispatch_item_pay`, `dispatch_item_confirm`, `dispatch_item_window` | 3 | as in the old list | as in the old list | Answer by … when it closes | one button |
| `mail` | 4 | You have mail | 3 unopened | | Open Mail |
| `question_answered` | 4 | Your question has 2 answers | the question | | See the answers |
| `check_back` | 4 | Checking back: the gutter quote | the day it came | | Take a look |
| `suggestion` | 5 | the notice's own title | the day it came | | Take a look |

Bold buttons are `filled`. Icons: use what the old list has for the same thing (`task_overdue` or `task_assigned` for `task`, `commerce_bill` for `bill` and `money_request`, `commerce_order` for `order_ready`, `business_orders`, `commerce_booking` for `appointment` and `booking_new_time`, `commerce_quote` for `quote`, `mail`, `pickup` for `pickup_tomorrow`, `nudge_card` for `suggestion`, `check_back` and `plan_weather`).

**Groups:** `soon` ("Before 8:00", or "Now" when nothing in it has a time): what closes, or is due, within three hours, also past midnight, and orders ready to pick up. `today` ("Today"): due today, and everyone who waits for an answer. `later` ("Later"): the rest. Use the title in `groups`; don't hold your own.

### 3.6 What moves from the apps to the server

With the switch on, **remove these from the app's Needs you**. The server does all of it, the same for every platform. (Keep reading `ActiveNowStore`, `ActivitySummary` and `useActiveSummary` where the side menu, the Lock Screen cards or badges use them.)

| Rule | Where it was |
|---|---|
| New orders, for the first ten businesses where the person has a seat, only if their role handles orders | iOS `ActiveNowStore.readBusinesses`, Android `todayLiveRows`, web `useBusinessesPending` |
| Ready pickups: up to two each on their own, three or more as one | `TodayLiveRows.pickupRows`, `commerceNeeds.ts` |
| Bills: what is owed now. **A payment between people that was already made is not a bill;** a person asking for money is a `money_request` | `ActiveNowStore.readOwed` |
| Quotes: only those a business sent by itself. **A request's own quotes are not listed again** | `ActivitySummary.quotes`, `requestQuoteIds` |
| Appointments: the next one starting today or tomorrow, **only once the business has accepted it**, and not one with a new time to answer | `ActiveNowStore.soon`, `useActiveSummary.nextBooking` |
| Bookings only while online booking is on; mail only while the Mailbox is on | `LaunchFeatures` |
| "You have mail": unopened pieces in Me, Home and Biz | the Mail tab's badge |
| Tomorrow's bins: from 4 PM at the home, only days the household set | `SkyNote.bins`, `pickupTomorrow` |
| The shown home's tasks due tomorrow or later stay in "Coming up at home" | `agendaTaskIds` |
| A suggestion about something already in the list isn't listed again | new |

**The app still does one thing:** "Coming up at home" leaves out the tasks that Needs you has. Take every item whose `subject.type` is `"task"`, in `lead` and `more`, and hide those `subject.id`s there.

A task that belongs to someone else at home is in the old list when it is overdue. It isn't in this one: it needs them, not you.

### 3.7 When to read it, and what never moves

- Read it when Today appears, when the app comes back, on pull to refresh, after an action, and whenever an order, a bill, a booking, a letter or a task changes in the app.
- **Never swap the lead while the person is looking at it.** If a new answer has another lead, take the new list when Today next appears, on pull to refresh, or after the person acts. Until then only update the line under it, from `more_line_kept`, and send the kept item's `id` as `kept`. The exception is an item whose `hide_after` has passed: it goes.
- After the app hides an item itself (Done, or `hide_after`), write "1 more" or "2 more" without "next by", from the number of items left, until the next answer.
- The note on the house's door opens the lead: its `link`, or its first action when there is none. No lead, no note.

### 3.8 Examples

**A busy morning** (7:05 on a Thursday)

```json
{
  "view": "today",
  "as_of": "2026-12-24T15:05:00.000Z",
  "time_zone": "America/Los_Angeles",
  "state": "items",
  "lead": {
    "id": "business_orders:0b6f0f6e-2f0e-4c8b-9c55-0d2b0b5f7a01",
    "type": "business_orders",
    "group": "soon",
    "title": "2 new orders at Chen Ceramics",
    "subtitle": "The first came in at 7:01",
    "line": "Answer by 7:12",
    "deadline": "2026-12-24T15:12:00.000Z",
    "hide_after": "2026-12-24T15:15:00.000Z",
    "link": "pantopus://businesses/0b6f0f6e-2f0e-4c8b-9c55-0d2b0b5f7a01/orders",
    "subject": { "type": "business", "id": "0b6f0f6e-2f0e-4c8b-9c55-0d2b0b5f7a01" },
    "actions": [
      { "kind": "open", "label": "See the orders", "style": "plain", "link": "pantopus://businesses/0b6f0f6e-2f0e-4c8b-9c55-0d2b0b5f7a01/orders" }
    ]
  },
  "more": [
    {
      "id": "task:7d5f3c51-8a0f-4c0e-8f57-6f0e5a1f2c11",
      "type": "task",
      "group": "soon",
      "title": "Put out the sports bag",
      "subtitle": "For you",
      "line": "By 7:40",
      "deadline": "2026-12-24T15:40:00.000Z",
      "hide_after": null,
      "link": "pantopus://homes/5d0c0b0e-6c1f-4a55-9f0e-3a7a2f1f0b11/tasks/7d5f3c51-8a0f-4c0e-8f57-6f0e5a1f2c11",
      "subject": { "type": "task", "id": "7d5f3c51-8a0f-4c0e-8f57-6f0e5a1f2c11", "home_id": "5d0c0b0e-6c1f-4a55-9f0e-3a7a2f1f0b11" },
      "actions": [
        { "kind": "task_done", "label": "Done", "style": "filled", "home_id": "5d0c0b0e-6c1f-4a55-9f0e-3a7a2f1f0b11", "task_id": "7d5f3c51-8a0f-4c0e-8f57-6f0e5a1f2c11" },
        { "kind": "open", "label": "See the task", "style": "plain", "link": "pantopus://homes/5d0c0b0e-6c1f-4a55-9f0e-3a7a2f1f0b11/tasks/7d5f3c51-8a0f-4c0e-8f57-6f0e5a1f2c11" }
      ]
    },
    {
      "id": "bill:4c7b7a55-0d3e-4f0c-a6a5-2f7b9d0c3e21",
      "type": "bill",
      "group": "today",
      "title": "Bill from Ridge Plumbing",
      "subtitle": "$61.20 · Water filter",
      "line": "Due today",
      "deadline": "2026-12-25T07:59:59.999Z",
      "hide_after": null,
      "link": "pantopus://invoice/4c7b7a55-0d3e-4f0c-a6a5-2f7b9d0c3e21",
      "subject": { "type": "invoice", "id": "4c7b7a55-0d3e-4f0c-a6a5-2f7b9d0c3e21" },
      "actions": [
        { "kind": "open", "label": "See the bill", "style": "plain", "link": "pantopus://invoice/4c7b7a55-0d3e-4f0c-a6a5-2f7b9d0c3e21" }
      ]
    }
  ],
  "more_line": "2 more, next by 7:40",
  "page_line": "2 before 8:00. The rest can wait.",
  "groups": [ { "key": "soon", "title": "Before 8:00" }, { "key": "today", "title": "Today" } ],
  "quiet": null,
  "problem": null,
  "elsewhere": null,
  "taking_care": { "count": 3, "paused": false, "line": "Pantopus is taking care of 3 things" }
}
```

**A quiet day**

```json
{
  "view": "today", "as_of": "2026-12-24T21:10:00.000Z", "time_zone": "America/Los_Angeles",
  "state": "quiet", "lead": null, "more": [], "more_line": null, "page_line": null, "groups": [],
  "quiet": { "title": "You're all set.", "line": "Enjoy your afternoon." },
  "problem": null, "elsewhere": null,
  "taking_care": { "count": 1, "paused": false, "line": "Pantopus is taking care of 1 thing" }
}
```

**A source that failed, with nothing else found**

```json
{
  "view": "today", "as_of": "2026-12-24T21:10:00.000Z", "time_zone": "America/Los_Angeles",
  "state": "partial", "lead": null, "more": [], "more_line": null, "page_line": null, "groups": [],
  "quiet": null,
  "problem": { "title": "We couldn't check what needs you", "line": "Something may be waiting. Things you've set up, like a weekly plan, may still go ahead." },
  "elsewhere": null,
  "taking_care": { "count": 3, "paused": false, "line": "Pantopus is taking care of 3 things" }
}
```

When something was found, `state` is still `"partial"`, `lead` and `more` are filled as in the first example, and `problem` is `{ "title": "We couldn't check everything.", "line": "Something else may be waiting." }`.

**Everything paused** (nothing else waiting)

```json
{
  "view": "today", "as_of": "2026-12-24T21:10:00.000Z", "time_zone": "America/Los_Angeles",
  "state": "quiet", "lead": null, "more": [], "more_line": null, "page_line": null, "groups": [],
  "quiet": { "title": "You're all set.", "line": "Enjoy your afternoon." },
  "problem": null, "elsewhere": null,
  "taking_care": { "count": 3, "paused": true, "line": "Everything Pantopus does for you is paused" }
}
```

**A new account**

```json
{
  "view": "today", "as_of": "2026-12-24T21:10:00.000Z", "time_zone": "America/Los_Angeles",
  "state": "quiet", "lead": null, "more": [], "more_line": null, "page_line": null, "groups": [],
  "quiet": { "title": "You're all set.", "line": "Enjoy your afternoon." },
  "problem": null, "elsewhere": null,
  "taking_care": { "count": 0, "paused": false, "line": null }
}
```

**On the web, when all that waits is something only the phone opens:** `state: "items"`, `lead: null`, `more: []`, `"elsewhere": { "count": 1, "line": "1 thing is waiting in the Pantopus phone app." }`.

### 3.9 The line under Needs you

Show `taking_care.line` when it isn't `null`; it opens Taken care of. The number beside "Taken care of" in the side menu is `taking_care.count`, shown only above zero and only while `paused` is `false`.

---

## 4. Taken care of: `GET /api/ai/taken-care-of`

One optional query, `device_time_zone`, as in section 3; it goes on every route in sections 4 and 5. One answer holds the whole page **and the page about each thing**: opening a row needs no further request.

| Field | Type | What it is |
|---|---|---|
| `as_of`, `time_zone` | | As in section 3. |
| `paused` | `{ since, line }` or `null` | Not `null`: everything is paused. Show `line` at the top with "Resume" in place of "Pause all". |
| `count` | number | What Pantopus is taking care of: the length of `coming_up`. |
| `empty` | boolean | Nothing in any section, now or earlier. Show the empty page (section 9). |
| `coming_up` | Row[] | In the server's order: by time, those without one last. |
| `done_today` | Receipt[] | Newest first. |
| `done_problem` | string or `null` | What was done couldn't be read: show this line in place of the list. |
| `has_earlier` | boolean | Show "Earlier". |
| `off` | Row[] | Show the section only when it isn't empty. |

The page, from top to bottom: "Pause all" (hide it when `count` is 0 and nothing is paused), **Coming up**, **Done today** (when it has something, or `has_earlier` is true; with nothing today write "Nothing yet today"), **Off**, then the row **What Pantopus remembers**.

**Row**

| Field | Type | What it is |
|---|---|---|
| `id` | string | The row's key. |
| `kind` | string | `weekly_plan`, `pickup_reminder`, `repeating_plan`, `check_back` or `plan_alert`. Picks the icon, for a plan together with `weather`. A kind you don't know gets your general icon and works like any other. |
| `title` | string | "Saturday walk" |
| `line` | string | What happens next, or in `off` why it stopped. |
| `next_at` | time or `null` | |
| `weather` | `"dry"`, `"likely"` or `null` | Only on `weekly_plan`, `repeating_plan` and `plan_weather`; missing on every other kind. `dry`: the sun. `likely`: rain or snow is likely, the cloud with rain. `null`: the calendar, also for "40% chance of rain", for wind and heat, before the forecast is checked, and while everything is paused. Take the picture from this field alone, never from the words. |
| `state` | `"on"`, `"paused"` or `"off"` | `"paused"`: it is in `coming_up`, and everything is paused. Draw it muted. |
| `why` | string or `null` | Only in `off`: `you`, `nobody_came`, `cannot_post`, `ended`, `member_left`, `suggestions_off`, `fewer`, `no_home`. The words are already in `line`. |
| `detail` | `{ sentence, next, note }` | The page about it: a plain sentence, "Next: …" or `null`, and a short note or `null`. |
| `lately` | `{ at, day, line, link }[]` | "Lately" on that page, newest first, at most five. `link` may be `null`. Hide the heading when it is empty. |
| `controls` | Control[] | The buttons on that page, in order. In `off`, a control with `on_row: true` is also on the row itself. |

**Receipt:** `{ "id", "kind", "title", "line", "at", "day", "link" }`. `kind` is a row's kind, or `card` for something the person approved in Ask Pantopus. `day` is "Today", "Yesterday" or "Monday, December 21". Tapping opens `link`; with `null`, or a link this app can't open, the receipt isn't a button.

### 4.1 Controls: the whole list

`{ "kind", "label", "style", "id", "link", "on_row", "confirm" }`. `style` is `plain`, `filled` or `destructive`. `confirm` is `null` (do it at once) or `{ "title", "body", "yes", "no" }`: ask first, with these words.

| `kind` | What the app sends | Then |
|---|---|---|
| `pause` | `PATCH /api/ai/rules/{id}` with `{"enabled":false}` | read the page again |
| `turn_on` | `PATCH /api/ai/rules/{id}` with `{"enabled":true}` | read the page again; see section 5 when the answer has `"paused": true` |
| `extend` | `PATCH /api/ai/rules/{id}` with `{"extend":true}` | read the page again |
| `delete_rule` | `DELETE /api/ai/rules/{id}` | go back, read the page again |
| `cancel_check_back` | `DELETE /api/ai/follow-ups/{id}` | go back, read the page again |
| `delete_alert` | `DELETE /api/ai/memory/{id}` | go back, read the page again |
| `open` | nothing: opens `link` | |

These are the requests the apps have today, with their answers unchanged. When one is refused (`409 RULE_CANNOT_RUN` when turning something on, for example), show the answer's `error` text. A `404` means it is already gone: read the page again. **A control you don't know:** leave it out.

Which rows have which:

| `kind` | On or paused | Off |
|---|---|---|
| `weekly_plan` | Tell the group (`plan_tell_open`, contract 15, only when it is due), Pause, Keep it going until June 3 (`extend`, only when that is later than its end now), Delete | Turn on, Delete |
| `pickup_reminder` | Pause, Delete | Turn on, Delete |
| `repeating_plan` | Tell the group (only when it is due), Open the plan | never in Off |
| `check_back` | Cancel it | never in Off |
| `plan_alert` | Delete | Open notification settings, Delete |

A repeating plan is changed or stopped on the plan's own page, as today.

### 4.2 The words the server writes

| `kind` | `title` | `line` |
|---|---|---|
| `weekly_plan` | the plan's title | Posts again Saturday at 10:30 AM · Its last week. It ends Saturday |
| `pickup_reminder` | Pickup reminder for Sam | This evening · The evening before Wednesday's pickup · Wednesday evening, December 30 (more than a week away) · The evening before each pickup day (no date known) |
| `repeating_plan` | the plan's title | Next: Tuesday at 6:00 PM |
| `check_back` | Check back: the gutter quote | Thursday at 9:00 AM |
| `plan_alert` | Pickup games near you | Whenever one is posted |

**A weekly or repeating plan whose next date is watched for weather** (contract 15, 4.3) is one row, the plan's own, with its own `id` and `kind`:

| | With a forecast | Before there is one, or when it can't be read |
|---|---|---|
| `line` | It looks dry for Tuesday · 70% chance of rain tomorrow at 9:00 AM · You told them at 10:38 PM | Posts again Saturday at 10:30 AM |
| `next_at` | the earlier one: when the plan starts, or when the next is posted | as before |
| `detail.sentence` | the forecast first, then the plan's own: "70% chance of rain tomorrow at 9:00 AM. Post “Saturday walk” every Saturday, …" | the plan's own |
| `detail.next` | Posts again Saturday at 10:30 AM | Next: Saturday at 10:30 AM |
| `detail.note` | the plan's own, then "Pantopus also checks the forecast in the last two days before each one. Only you see that." | the same |

So there is no `plan_weather` row beside it, and `count` has it once. A table for the plan stays a row of its own: that is about the café.

**Days:** "today", "tomorrow", the weekday for the next six days ("Monday"), then "Thursday, December 31", with the year when it is far off.

While everything is paused, `line` is "Paused with everything else", and for a check-back whose time has passed, "Paused. It was set for Monday at 9:00 AM."

Off: "You paused it" · "Stopped: nobody joined two weeks in a row" · "Stopped: Pantopus couldn't post it" · "Ended: its 12 weeks are up" · "Stopped: Sam left your household, or you can't assign tasks there now" · "Off while Suggestions from Pantopus is off" · "Off until January 23: you asked for fewer like this" · "Off: it measures from your home, and you have none here now".

Receipts:

| What happened | `title` | `line` |
|---|---|---|
| A weekly plan was posted | Saturday walk | Posted for Saturday, January 2 |
| It couldn't be | Saturday walk | Couldn't be posted |
| A pickup reminder went out | Pickup reminder for Sam | Sent at 7:12 PM |
| A check-back was made | Checked back: the car service | You got a notification at 9:00 AM |
| It came due during a pause | Check back: the car service | Not checked. You had paused. |
| It couldn't be made | Check back: the car service | Couldn't be checked |
| A plan alert found one | Pickup game near you | You got a notification at 2:10 PM |
| A card was approved | the table below | the time: 2:10 PM |

A card's own title is a question or a name ("Mark solved"), so a receipt has its own words. "…" is what the card was about.

| Card | `title` | Card | `title` |
|---|---|---|---|
| `plan_create` | Posted a plan: … | `home_task` | Added a task: … |
| `plan_edit` | Changed a plan: … | `home_task_update` | Updated a task: … |
| `plan_cancel` | Cancelled a plan: … | `home_year` | Added a year of upkeep |
| `plan_requests` | Answered who can join: … | `home_system` | Saved to your home: … |
| `plan_ask` | Asked to join: … | `home_asset` | Saved to your home: … |
| `plan_message` | Sent a message to: … | `dispatch_draft`, `dispatch_route` | Sent a request: … |
| `post_reply` | Replied to a post | `dispatch_rebook` | Asked again: … |
| `post_solve` | Marked your question solved | `dispatch_crew_day` | Joined a visit: … |
| | | `dispatch_item_offers` | Answered an offer: … |

Cards that only set something up are left out (a rule, a check-back, something to remember, notification settings, teams, a heads-up). So is a card the server has no words for.

### 4.3 Examples

**A normal day**

```json
{
  "as_of": "2026-12-24T21:10:00.000Z",
  "time_zone": "America/Los_Angeles",
  "paused": null,
  "count": 5,
  "empty": false,
  "coming_up": [
    {
      "id": "rule:3e4f5a6b-4444-4c55-8d66-777788889999",
      "kind": "weekly_plan",
      "title": "Saturday walk",
      "line": "Posts again Saturday at 10:30 AM",
      "next_at": "2026-12-26T18:30:00.000Z",
      "state": "on",
      "why": null,
      "detail": {
        "sentence": "Post 'Saturday walk' every Saturday, 9:00–10:30 AM, at Riverfront Park, until March 13.",
        "next": "Next: Saturday at 10:30 AM",
        "note": "Once this week's plan has ended, next week's goes up. People nearby will see it."
      },
      "lately": [
        {
          "at": "2026-12-19T18:31:00.000Z",
          "day": "Saturday, December 19",
          "line": "Posted · 6 going",
          "link": "pantopus://plans/aaaa1111-5555-4d66-8e77-88889999aaaa"
        }
      ],
      "controls": [
        {
          "kind": "pause",
          "label": "Pause",
          "style": "plain",
          "id": "3e4f5a6b-4444-4c55-8d66-777788889999",
          "link": null,
          "on_row": false,
          "confirm": null
        },
        {
          "kind": "extend",
          "label": "Keep it going until March 18",
          "style": "plain",
          "id": "3e4f5a6b-4444-4c55-8d66-777788889999",
          "link": null,
          "on_row": false,
          "confirm": null
        },
        {
          "kind": "delete_rule",
          "label": "Delete",
          "style": "destructive",
          "id": "3e4f5a6b-4444-4c55-8d66-777788889999",
          "link": null,
          "on_row": false,
          "confirm": {
            "title": "Delete this?",
            "body": "Pantopus stops posting it and forgets what it did here. Plans already posted stay up.",
            "yes": "Delete",
            "no": "Keep it"
          }
        }
      ]
    },
    {
      "id": "follow_up:1c2d3e4f-2222-4a33-9b44-555566667777",
      "kind": "check_back",
      "title": "Check back: the gutter quote",
      "line": "Monday at 9:00 AM",
      "next_at": "2026-12-28T17:00:00.000Z",
      "state": "on",
      "why": null,
      "detail": {
        "sentence": "You asked Pantopus to look at this again: the gutter quote.",
        "next": "Next: Monday at 9:00 AM",
        "note": "You get one notification. Nobody else sees it."
      },
      "lately": [],
      "controls": [
        {
          "kind": "cancel_check_back",
          "label": "Cancel it",
          "style": "destructive",
          "id": "1c2d3e4f-2222-4a33-9b44-555566667777",
          "link": null,
          "on_row": false,
          "confirm": {
            "title": "Cancel the check-back?",
            "body": "Pantopus won't look at this again.",
            "yes": "Cancel it",
            "no": "Keep it"
          }
        }
      ]
    },
    {
      "id": "plan:2d3e4f5a-3333-4b44-8c55-666677778888",
      "kind": "repeating_plan",
      "title": "Tuesday soccer",
      "line": "Next: Tuesday at 6:00 PM",
      "next_at": "2026-12-30T02:00:00.000Z",
      "state": "on",
      "why": null,
      "detail": {
        "sentence": "Every Tuesday, until March 16.",
        "next": "Next: Tuesday at 6:00 PM",
        "note": "When one ends, Pantopus posts the next and invites the people who came."
      },
      "lately": [],
      "controls": [
        {
          "kind": "open",
          "label": "Open the plan",
          "style": "plain",
          "id": null,
          "link": "pantopus://plans/2d3e4f5a-3333-4b44-8c55-666677778888",
          "on_row": false,
          "confirm": null
        }
      ]
    },
    {
      "id": "rule:9f1d2a3b-1111-4c22-8d33-444455556666",
      "kind": "pickup_reminder",
      "title": "Pickup reminder for Sam",
      "line": "The evening before Wednesday's pickup",
      "next_at": "2026-12-30T03:00:00.000Z",
      "state": "on",
      "why": null,
      "detail": {
        "sentence": "Remind Sam the night before each pickup day.",
        "next": "Next: the evening before Wednesday, garbage and recycling",
        "note": "Sam gets a notification and sees that you set it. Only days your household set count."
      },
      "lately": [{"at": "2026-12-24T03:12:00.000Z", "day": "Yesterday", "line": "Sent at 7:12 PM", "link": null}],
      "controls": [
        {
          "kind": "pause",
          "label": "Pause",
          "style": "plain",
          "id": "9f1d2a3b-1111-4c22-8d33-444455556666",
          "link": null,
          "on_row": false,
          "confirm": null
        },
        {
          "kind": "delete_rule",
          "label": "Delete",
          "style": "destructive",
          "id": "9f1d2a3b-1111-4c22-8d33-444455556666",
          "link": null,
          "on_row": false,
          "confirm": {
            "title": "Delete this?",
            "body": "Pantopus stops reminding Sam and forgets what it did here.",
            "yes": "Delete",
            "no": "Keep it"
          }
        }
      ]
    },
    {
      "id": "alert:4f5a6b7c-5555-4e66-9f77-9999aaaabbbb",
      "kind": "plan_alert",
      "title": "Pickup games near you",
      "line": "Whenever one is posted",
      "next_at": null,
      "state": "on",
      "why": null,
      "detail": {
        "sentence": "Tell me when a pickup game is posted within 3 miles.",
        "next": null,
        "note": "At most one a day. Nobody else sees it."
      },
      "lately": [],
      "controls": [
        {
          "kind": "delete_alert",
          "label": "Delete",
          "style": "destructive",
          "id": "4f5a6b7c-5555-4e66-9f77-9999aaaabbbb",
          "link": null,
          "on_row": false,
          "confirm": {
            "title": "Delete this?",
            "body": "Pantopus stops telling you about these plans.",
            "yes": "Delete",
            "no": "Keep it"
          }
        }
      ]
    }
  ],
  "done_today": [
    {
      "id": "request:5a6b7c8d-6666-4f77-8a88-aaaabbbbcccc",
      "kind": "check_back",
      "title": "Checked back: the car service",
      "line": "You got a notification at 9:00 AM",
      "at": "2026-12-24T17:00:12.000Z",
      "day": "Today",
      "link": "pantopus://assistant?nudge=6b7c8d9e-7777-4a88-9b99-bbbbccccdddd"
    }
  ],
  "done_problem": null,
  "has_earlier": true,
  "off": []
}
```

**Something off** (only the parts that differ)

```json
{
  "count": 0,
  "coming_up": [],
  "off": [
    {
      "id": "rule:7c8d9eaf-8888-4b99-8caa-ccccddddeeee",
      "kind": "weekly_plan",
      "title": "Sunday potluck",
      "line": "Stopped: nobody joined two weeks in a row",
      "next_at": null,
      "state": "off",
      "why": "nobody_came",
      "detail": {
        "sentence": "Post 'Sunday potluck' every Sunday, 5:00–7:00 PM, at your place.",
        "next": null,
        "note": "Turned on again, it goes on for up to 12 weeks."
      },
      "lately": [],
      "controls": [
        { "kind": "turn_on", "label": "Turn on", "style": "plain", "id": "7c8d9eaf-8888-4b99-8caa-ccccddddeeee", "link": null, "on_row": true, "confirm": null },
        { "kind": "delete_rule", "label": "Delete", "style": "destructive", "id": "7c8d9eaf-8888-4b99-8caa-ccccddddeeee", "link": null, "on_row": false,
          "confirm": { "title": "Delete this?", "body": "Pantopus stops posting it and forgets what it did here. Plans already posted stay up.", "yes": "Delete", "no": "Keep it" } }
      ]
    }
  ]
}
```

**Everything paused** (only the parts that differ)

```json
{
  "paused": {
    "since": "2026-12-24T21:12:00.000Z",
    "line": "Paused. Weekly and repeating plans, pickup reminders, check-backs and plan alerts have stopped. Your briefings stay on."
  },
  "count": 5,
  "coming_up": [ { "id": "rule:3e4f5a6b-4444-4c55-8d66-777788889999", "kind": "weekly_plan", "title": "Saturday walk", "line": "Paused with everything else", "next_at": null, "state": "paused", "why": null,
    "detail": { "sentence": "Post 'Saturday walk' every Saturday, 9:00–10:30 AM, at Riverfront Park, until March 13.", "next": null, "note": "Everything is paused. Resume to start it again." },
    "lately": [], "controls": [ "…as before…" ] } ]
}
```

**A new account**

```json
{ "as_of": "2026-12-24T21:10:00.000Z", "time_zone": "America/Los_Angeles", "paused": null, "count": 0, "empty": true,
  "coming_up": [], "done_today": [], "done_problem": null, "has_earlier": false, "off": [] }
```

**What was done couldn't be read:** `done_today: []`, `has_earlier: false`, `"done_problem": "We couldn't load what was done."`; the rest as usual. **The page itself couldn't be read:** `503 { "error": "We couldn't load this right now. Please try again.", "code": "TAKEN_CARE_OF_UNAVAILABLE" }`.

### 4.4 Earlier: `GET /api/ai/taken-care-of/earlier?before={cursor}&limit={1 to 50, else 30}`

Everything done before today, newest first. Without `before`, from the start; then pass `next_before` back as it is until it is `null`.

```json
{ "items": [ { "id": "request:…", "kind": "weekly_plan", "title": "Saturday walk", "line": "Posted for Saturday, December 26", "at": "2026-12-19T18:31:00.000Z", "day": "Saturday, December 19", "link": "pantopus://plans/…" } ],
  "next_before": "eyJhdCI6Ii4uLiJ9" }
```

Put a heading wherever `day` changes. A cursor the server can't read answers `400 { "code": "INVALID_CURSOR" }`: start again without it. Records go away with what they belong to: deleting a rule or a chat deletes its receipts, and a rule's are kept a year.

## 5. Pause all and Resume

`POST /api/ai/taken-care-of/pause` and `POST /api/ai/taken-care-of/resume`, without a body. Both answer `200` with **the whole page as in section 4**, already changed: draw it. Both can be sent twice without harm. If one fails, say "That didn't save. Try again." and keep what was there.

- **Pause all asks first,** with the words in section 9. Resume doesn't.
- It is kept on the server: it holds after a relaunch and on the person's other devices. Read the page when it appears and when the app comes back.
- **What stops:** weekly plans, plans set to repeat, pickup reminders this person set for someone else, check-backs, plan alerts, and notices about these that were waiting for quiet hours to end.
- **What doesn't:** the morning and evening briefings, suggestions, a reminder someone else at home set for this person, a lowest price on a listing, and a business's own plans. Plans already posted stay up, with their reminders and invitations. Skipping a date of a repeating plan by hand still posts the next one: the person did that.
- **Resume sends nothing late.** The next time of everything is worked out again, and a notice about these that still waits for quiet hours to end is dropped (it stays in the inbox). A check-back that came due during the pause closes as "Not checked. You had paused."
- **Turning something on while everything is paused:** `POST /api/ai/rules`, `PATCH /api/ai/rules/{id}` (turning on), `POST /api/ai/follow-ups` and `POST /api/ai/memory` (a plan alert) save it, and their answer has one more field, `"paused": true`. Then ask with the words in section 9: "Resume everything" sends `resume`; "Not now" leaves it on and waiting. Without a pause the field isn't there. A plan set to repeat in the plan's own form has no such field: ask when `taking_care.paused` was `true` in the last answer.

## 6. Refusals of the routes in sections 4 and 5

| Answer | When | What to do |
|---|---|---|
| `401` | not signed in | as everywhere |
| `404 { "code": "TAKEN_CARE_OF_OFF" }` | the switch is off for this person | read the switch again, go back to the old screens |
| `503 { "code": "TAKEN_CARE_OF_UNAVAILABLE" }` | something couldn't be read or saved | section 9, "The page can't load", or keep what was there |

## 7. Links, notices and Ask Pantopus

- **`pantopus://settings/rules` opens Taken care of** while the switch is on, from notices, cards and Settings → "What Pantopus does for you". No new link is needed. `pantopus://settings/memory` opens What Pantopus remembers, as today.
- **Other links on that page, on the web:** `pantopus://settings/notifications` is `/app/profile/settings` (Notifications), `pantopus://plans/{id}` is `/app/plans/{id}`, and `pantopus://assistant?nudge={id}` is whatever the web opens for Ask Pantopus, or nothing.
- **The web's notices:** while the switch is on for the caller, `exclude=assistant` on `GET /api/notifications`, on its unread count and on "Mark all read" leaves out only `assistant_brief` and `assistant_nudge`. The notices about rules (`assistant_rule`) and about memory (`assistant_memory_review`) come through, now that the web has their pages. With the switch off all four stay out, as today. The requests don't change.
- **`cards`:** while the switch is on, send `ask_bar` in the chat request's `cards`, beside the names sent today. Ask Pantopus then describes the Ask bar and Taken care of. An app that doesn't send it keeps today's directions.
- **The Ask bar** opens Ask Pantopus as "Ask Pantopus" does now: `surface=today` on the phones, with nothing typed in.

## 8. Speed and freshness

Each source has 1.5 seconds, so the answer comes within about 2 seconds at worst. Show the saved copy at once and replace it when the answer comes. `GET /api/ai/taken-care-of` is cheap enough to read each time the page opens.

## 9. The sentences the apps hold

Word for word, on every platform. Straight or curly apostrophes, as each app writes them.

| Where | Words |
|---|---|
| The Ask bar | What would make today better? |
| Heading over the lead, and the page's title | Needs you |
| Under the lead when `state` is `partial` | We couldn't check everything. · button: Try again |
| Needs you, no answer and nothing saved | We couldn't check what needs you · Something may be waiting. Things you've set up, like a weekly plan, may still go ahead. · button: Try again |
| A slow refresh, after 2 seconds | Updating. This is from 6:58 AM. |
| Offline, with a saved copy | You're offline. This is from 6:58 AM. |
| After "Done" on a task | Done · button: Undo |
| An action that failed | That didn't save. Try again. |
| Today can't load | Couldn't load your day · It may be your connection, or it may be us. Things you've set up, like a weekly plan, may still go ahead. · button: Try again |
| The page, the menu row | Taken care of |
| Its sections | Coming up · Done today · Off · Lately (on one thing's page) |
| Links on it | Earlier · What Pantopus remembers |
| Nothing done yet today, but something earlier | Nothing yet today |
| Nothing at all (`empty`) | Nothing yet · When you ask Pantopus for something, you can follow it here. · button: Ask for something (opens Ask Pantopus) |
| The page can't load | Couldn't load this page · It may be your connection, or it may be us. Things you've set up may still go ahead. · button: Try again |
| The button that pauses, and its question | Pause all · **Pause everything?** · Weekly and repeating plans, pickup reminders, check-backs and plan alerts stop. Your briefings stay on. What is already posted stays up. · Pause all · Not now |
| While paused | the server's `paused.line` · button: Resume |
| After resuming | Everything is back on. Nothing is sent late. |
| Something turned on while paused | **Everything is paused** · This is on, but it won't start until you resume. · Resume everything · Not now |
| While a button works | Pausing… · Resuming… · Saving… |

## 10. Where the server departs from the plan

- **"Check back: the gutter quote",** not "Check back on the gutter quote". What follows is the person's own words, and "on" doesn't fit all of them. It matches the notification, "Checking back: …".
- **"Posted · 6 going",** not "6 came". The server knows who said yes, not who turned up.
- **"You got a notification at 9:00",** not "a reminder". It is what they got.
- **A day-only task isn't overdue during its day.** The apps save it as 9:00 AM, so the old list calls it overdue at 9:01. Here it says "Due today" until midnight.
- **Another member's overdue task isn't listed** (3.6), so nobody sees someone else's things.
- **A new time a business suggests for a booking** is listed. The side menu counted it, but Needs you never showed it.
- **Turning the switch off ends a pause.** Otherwise someone could stay paused with no page to resume on.
- **A business's repeating plan** is neither listed nor paused. It is the business's, not the person's.
