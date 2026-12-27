# The first pilot: what the server gives, and what the apps say

**For:** the web, iPhone (with iPad and the open Duo) and Android builds of phases 1 and 2. Build from this page without asking.
**The design:** [Revision 2](./design-revision-2.html). **The list to tick:** [01-checklist.md](./01-checklist.md). **Why something is as it is:** [README.md](./README.md).
**Server code:** `backend/services/deals/`, `backend/config/gigRequirements.js`, `backend/routes/ai.js`, `backend/routes/gigs.js`.

## Changes

Anything that changes after December 25, 2026 is listed here with its date and reason. Fields are added, not renamed.

- **December 25, from reading the server against the design ([14-checked-server.md](./14-checked-server.md)). No field is new:**
  - **A bid whose own hours have passed** has its button in gray, "The time in this bid has passed.", is never the pick, and answers `409 BID_CHANGED`.
  - **A task that says when it starts and not until when** takes bids for that day only: else `400 TIME_OUTSIDE_TASK`, "That’s another day than the poster chose."
  - **Best value** counts what the poster said more work is worth to them ("More for haul-away: up to $15"), then a time given, then the fewest things left unsaid. The reason says so: "You said haul-away is worth up to $15 more."
  - **Whoever blocked the poster, or was blocked,** since the bid can't be booked: `409 BIDDER_NOT_ELIGIBLE`, without saying which.
  - **A booked task that is rescheduled** takes the helper's own hours along.
  - **"Hired before"** is only for work the poster confirmed was done. **A bid that ran out with a counter waiting** counts as expired. **"Neighbors paid $40 to $70 …"** now ends "Some of it can be for materials or disposal.", because what was paid there can include them.
  - **A drafted change** is left empty when the typical price is over the poster's own limit. Nothing says so.

- **December 25, phase 3 on the server. New fields only, and nothing to do for the pilot's screens:** offers for discussion and "Negotiate for me" are in [05-negotiation-contract.md](./05-negotiation-contract.md), behind a switch of their own, `deal_negotiation`. While it is off, everything here answers as before, with these beside it, all empty or `null`: `talk` and `propose` on a bid and `talks` on the page in Compare bids; `levels`, `typical` and, for a helper, `covers_options` in a preview; `level`, `talks` and `would_offer` on a deal's page; `level` on a row. `terms` has a few more fields: send them back as you got them.
- **December 25, for the installed apps of later.** Values will be added that this version doesn't know:
  - **`role` of a deal** will also be `buyer` and `seller` (contract 07). An app that doesn't know a role shows what every deal has (`title`, `status_line`, `line`, `sentence`, `rows`, `promise`, `history`) with the controls `deal_pause`, `deal_end` and `delete_rule`, and never previews or edits it as if it were one of its own two.
  - **An unknown `mark`, `kind`, `tone` or `state`** is drawn plainly and never hides the page.
  - **`bids[].status`** says what a bid is; `pending_payment` is one whose payment was begun. Read that, not the words of a button.
- **December 25, four more points from the iPhone's screens. No field is new:**
  - **What a description ticks** (section 3) also knows "take all the bags away", "take away the old faucet" and "take the yard waste to the dump", and no longer ticks what is said not to be needed: "No need to haul them away", "no stairs".
  - **On the day itself** a time reads "Review by 4 PM today." and "Their bid is open until 4 PM today."
  - **A drafted change** has no price for a bid that includes more than the typical price is for, the work alone. "What I'd offer" follows the same rule, and says "the top of our estimate for the work alone".
  - **No gap between two jobs:** "No time left before “Move boxes”. You asked for 30."
- **December 25, after someone is hired,** or once the task is closed, Compare bids has no `recommendation`, `no_pick`, `review_line` or `review_by`. New: `deal.level` there.
- **December 25, times are the task's.** Where a person's device is in another zone, say so once on the page: "Times are at the task: Pacific Time.", from `time_zone` (a discussion, an offer's `form`, the task itself) or `terms.zone` (a deal).
- **December 25, what a fresh look at the iPhone's screens found. No field is new:**
  - **`review_line`, `review_by` and `expires_line`** never lie after the job: a bid lapses after 48 hours, but the task's own time or closing comes first when it is sooner. Once the task's time is over, the first two are `null`. "Check your bid" in Needs you ends then too.
  - **A drafted change** is never dearer than a waiting bid that includes everything. Then `amount_note` ends with "Jamie does all of it for $90.", for the poster only.
  - **The hourly line without travel** reads "Estimated $72 per hour before travel".
  - **A bid on a task that changed:** every row has `mark: "unknown"` and "Haul away all bags: not confirmed yet", and `scope_line` is "10–11 AM · What’s included isn’t confirmed yet." Why is in `review.why`, with the helper's name (the card shows both, so the line doesn't say it again).
  - **Taken care of** counts a search's jobs from the moment it is turned on, and says the same number as its page.
  - **Words:** "Disposal fees: not included"; "Your price" instead of "Task price" when a helper suggests another amount on a set price; "You’ve asked Alex for $80 with haul-away and disposal."; and a comparison's `sentence` is its goal: "Saturday between 9 AM and noon, including a rake and bags, haul-away and disposal."
  - **In the apps,** the row at the end of Taken care of is "View earlier activity" while `deals` is on (08.3), and "Use my estimates" is a choice that can be turned off (page 27).
- **December 25: a draft can be previewed.** `POST /api/ai/deals/preview` takes the task in the composer as `subject: { type: "draft", … }` (contract 05, section 7) and answers like for a posted one, without a card. Use it for the sheet's words, `levels`, the default "Compare until" and the typical price.
- **December 27: a draft whose kind isn't known yet.** `category` may be left out, null or empty, and so may a listing draft's `category` and `price`. The answer is the same preview; `ends_line` then also says what can't be said yet (what to ask helpers for, a typical price), so apps that are out show it as they are. A missing price is a line in `problems`. The website never shows what a request's check says (`error: "Validation failed"`), only a sentence of its own.
- **December 25, a second look at Compare bids. No field is new:**
  - **While one bid is being paid for,** the others can't be reviewed: "Finish or cancel Jamie’s $85 booking first." There is no recommendation then.
  - **A bid that expired** stays at the end of `bids` for a day, with "This bid expired." under its gray button. It isn't counted in `title`, `count_line` or `profiles_label`. With nothing else there, `title` is "Bids that expired" and `empty` is `null`.
  - **A bid on a task that changed** has `scope_state: "unknown"` and `scope_short` "10 AM · Has to confirm the change" until it is sent again, never the green check.
- **December 25, after the website was looked at beside the design. One field is new, the rest are words:**
  - **`counter_line`** on a bid in Compare bids: "Alex said no to $80." once a change was answered, else `null`. Show it under the total.
  - **`no_pick`** always says why there is no pick while there are bids: all of them outdated, or a change that waits for an answer, too.
  - **A set price never speaks of bids.** Every sentence of the server says "offer" or "people" there: `button` in the preview is "Say yes to $60" or "Suggest $75", the row says "Comparing two offers", Needs you "Compare offers". In your own words on those screens do the same: "Compare helpers" for the page, "Review your offer" for 02A, "Send an offer" for 09B.
  - **A deal that is over:** `state` is `over`, `status_line` "ENDED", `promise` is `null`, and the row reads "Search ended" or "Compared until". Leave out what is `null`.
  - **`note`** in the preview says when travel isn't counted yet.
  - **The line while everything is paused** names searches and comparisons for someone who has them. The date a search ends is "Search ends" everywhere.
- **December 25, asked by iPhone and web. New fields only:**
  - **`noun` and `excluded_line`** on the rows of the requirements (3.1): "The poster sees “No haul-away”."
  - **`status` and `take_back`** on a bid in Compare bids (section 6): `{ label: "Take back $80" }` while a counter waits. The button sends today's `POST …/counter/withdraw`.
  - **`matches_note`** on a search's page (section 10): "I’ll keep looking until Fri, Jan 8. You choose which bids to send."
  - **`time_zone`** in `GET /api/gigs/{id}` for people with the switch: the clock at the task. A helper's "10 to 11 AM" is meant there. When the device's zone is another one, say so beside the time ("Pacific time").
  - **`POST /api/gigs/requirements`** with `{ category, text }` answers like the `GET`. Use it whenever you send the task's words: they don't belong in an address.
- **December 25, after a fresh review of the server. What an app may notice:**
  - **`revision` goes up with every change of a deal,** being paused, stopped or paused with everything else too, not only with new terms. Always send the one from the newest answer. An edit that was previewed before a pause answers `409 DEAL_CHANGED`: preview again.
  - **A booking that was begun** can be gone on with: its bid stays in Compare bids with "Finish $85 booking", and `accept` with the same `expected.amount_cents` goes on where it was. While it is open, a change of what the task asks for answers `409 CHECKOUT_OPEN`; show `error`.
  - **Every answer about a bid has one shape,** `counter_include` as `[{ key, label }]` too: placing, changing, the four counter routes, `my-bid` and `GET /api/gigs/my-bids`. `my-bid` also has `counter_amount`, `counter_message` and `counter_status`.
  - **`PATCH …/my-bid` changes only what is sent.** New times leave the answers, and a bid on a task that changed stays outdated until `scope` is sent.
  - **`problems` can have a `code`:** `ADULT_CONFIRM_NEEDED` means the app asks its usual "I'm 18 or older" once and previews again.
  - **The words of a recommendation:** "Alex covers everything you marked as a must." when a bid leaves out something that isn't a must.
- **December 25, asked by Android. Three things are new:**
  - **`deal`** in the answer of Compare bids (section 6): the owner's own instruction for this task. Without it an app couldn't tell "none yet" from one that runs.
  - **`short` and `core`** on the rows of `GET /api/gigs/requirements` (3.1), for "Must include" before there is a task.
  - **The Ask bar** knows "Find work for me" for people with the switch, in an app that names `deals` in the chat's `cards` (section 9).

---

## 1. The switches

| Name | What it opens |
|---|---|
| `gig_scope` | What a job must include, the answers in a bid, the take-home estimate, Compare bids (sections 3 to 7) |
| `deal_agent` | "Let Pantopus handle it", "Find work for me", the recommendation, and deals in Taken care of and Needs you (sections 8 to 12). Works only together with `gig_scope` and `taken_care_of` |

Read each with `GET /api/feature-flags/{name}`, the way the app reads `taken_care_of` (contract 10, section 1): at launch, on return to the front, on a change of account; the last answer is kept per account; no answer, an error or an unknown name mean **off**. Both also need the launch key `open_gigs`, as every Gigs screen does.

- **Off:** every screen as today. Don't call the new routes and don't send the new fields.
- The switch can go off while the app is open. The new routes then answer `404` with `code: "DEALS_OFF"` or `"GIG_SCOPE_OFF"`: go back to the old screens.

## 2. Rules for everything here

Those of contract 10, section 2 (the server's words as they are, unknown fields ignored, opaque ids, plain text, cleared with the account), and:

- **A limit, a minimum rate, a travel allowance and the reason for a recommendation are private.** They are only ever in the answer to their owner. Never put them in analytics, Sentry, a log, a notification or a link.
- **Money** in the new fields is whole cents (`*_cents`). `bid_amount` and the other old fields stay dollars. Show the server's text (`$85`, `$72.25`), don't format cents yourself.
- **Success is what the server said.** Nothing is shown as sent, saved, paused or accepted from a tap alone. Without a connection the button is gray and nothing is kept to send later.
- **Short times.** On these screens the server writes days and times the design's way: "Sat · 9 AM–noon", "Fri at 4 PM"; more than six days away with the date, "Sat, Jan 9".

## 3. What a job must include

### 3.1 The list for a category: `GET /api/gigs/requirements?category=Gardening`

```json
{ "category": "Gardening", "max": 6,
  "items": [
    { "key": "yard_tools", "label": "Bring a rake and bags", "short": "Rake and bags", "core": false, "noun": "rake and bags", "excluded_line": "The poster sees “No rake and bags”.", "kind": "supply", "poster_label": "I have the tools and bags", "picked": false },
    { "key": "yard_collect", "label": "Collect and bag leaves", "short": "Bagging", "core": true, "kind": "work", "poster_label": null, "picked": true }
  ],
  "extras": [ { "key": "extra_bags", "label": "Extra bags", "unit": "bag", "max_quantity": 20 } ] }
```

- With the task's words, `POST` the same address with `{ category, text }`. The server then marks what they name as `picked` ("haul away" picks the haul-away). A tap decides; `picked` only fills the form in.
- `kind`: `supply` (someone brings it), `work`, `fee` (a cost that is part of the price).
- `short` is for "Must include" before the task exists. Leave out rows with `core` (the job itself) while there is another, join up to three with " + ", all but the first in lower case ("Rake and bags + haul-away"); for more, "Four things".
- `items` can be empty (`Other`): leave the whole step out.

### 3.2 On a task

`POST /api/gigs`, `PATCH /api/gigs/{id}` and, **inside its `draft`**, `POST /api/gigs/magic-post` take:

```json
"requirements": [ { "key": "yard_tools", "by": "helper" }, { "key": "yard_haul", "by": "helper" } ]
```

`by` is `helper` (default) or `poster`, only for `supply`. At most 6, each key once, all from the category's list: else `400 REQUIREMENT_UNKNOWN`. A change of category drops the keys the new one doesn't have. Every answer about a task (`GET /api/gigs/{id}` and the create and edit answers) then has:

| Field | What it is |
|---|---|
| `requirements` | `[{ key, by, label, kind }]`, in order; `[]` when the poster chose none; **missing on a task from before**, which works as today |
| `scope_version` | A number. It goes up when the requirements, the category, the length or the time change |

On the task page, under the description: the heading **"What's included in the job"** and one row for each, `label` for the helper's and "The poster has: …" for the poster's own.

## 4. A bid with answers

`POST /api/gigs/{id}/bids`, `PUT /api/gigs/{id}/bids/{bidId}` and `PATCH /api/gigs/{id}/my-bid` take, beside what they take today:

```json
{
  "bid_amount": 85,
  "starts_at": "2027-01-09T18:00:00.000Z", "ends_at": "2027-01-09T19:00:00.000Z",
  "scope": {
    "version": 3,
    "answers": [ { "key": "yard_tools", "answer": "included" }, { "key": "yard_haul", "answer": "excluded" } ],
    "extras": [ { "key": "extra_bags", "quantity": 4, "amount_cents": 800 } ]
  }
}
```

- **`bid_amount` is always the full total**, extras included: what the poster pays is what is charged. `extras` say what part of it is for what. Their sum has to be less than the total: else `400 EXTRAS_ABOVE_TOTAL`. An extra that isn't on the category's list: `400 EXTRA_UNKNOWN`; a wrong number or price: `400 EXTRA_INVALID`.
- `answer`: `included`, `excluded` or `unsure`. A requirement without an answer is `unsure`. A key the task doesn't have: `400 REQUIREMENT_UNKNOWN`.
- `version` is the task's `scope_version` on the screen. Another one now: `409 SCOPE_CHANGED`, `error: "The task changed. Check what it includes now."` Read the task again; keep the person's answers for the keys that are still there.
- `starts_at` and `ends_at` go together, start before end, inside the task's window when it has one: else `400 TIME_OUTSIDE_TASK` or `400 TIME_INVALID`. Without `proposed_time` the server writes one from them for older apps.
- Leaving `scope` out is allowed (an older app): every requirement then counts as unknown.

Every answer about a bid has `starts_at`, `ends_at`, `scope: { version, answers, extras }` or `null`, and `scope_state`: `complete` (everything the helper must do is included), `partial` (something is excluded), `unknown` (something is unsure or never answered), `none` (the task asks for nothing), and `scope_outdated: true` when the task changed after the bid. `my-bid` has them too.

**When the task changes** and bids are waiting, each helper gets one notification ("The task changed. Check your bid.") and their bid says so until they send it again. The poster can't take an outdated bid: `409 BID_OUTDATED`, `error: "The task changed after this bid. Jamie has to confirm it first."`

## 5. What you'd take home: `POST /api/gigs/{id}/bid-preview`

For the helper, before sending. Nothing is stored and nobody is told. Ask again after a pause in typing, not with every key: it answers up to 120 times a minute for one person (`429 RATE_LIMITED`: keep the last answer on the screen and ask again later), and doesn't use up what they need to send the bid.

Request: `{ bid_amount, starts_at?, ends_at?, scope?, trip?: { minutes, miles, cents_per_mile, other_minutes } }`. Leave `trip` out the first time: the server starts from the helper's own preferences (section 9), else 0 minutes and no cost, with twice the straight-line distance from their home, rounded up to half a mile.

```json
{
  "title": "Leaf cleanup · Saturday",
  "work": [ { "label": "Work", "value": "10–11 AM" }, { "label": "Your round-trip estimate", "value": "30 min" }, { "label": "You bring", "value": "Rake and bags" }, { "label": "Included", "value": "Haul-away + disposal" } ],
  "money": [ { "label": "Task price", "value": "$85.00" }, { "label": "Helper fee", "value": "−$12.75" }, { "label": "You receive", "value": "$72.25", "strong": true }, { "label": "Estimated travel cost", "value": "−$6.25" } ],
  "rate": { "title": "Estimated $44 per hour", "line": "$66 for 90 minutes after travel. Your minimum is $35 per hour.", "tone": "info" },
  "note": "Based on straight-line distance and your travel allowances.",
  "trip": { "minutes": 30, "miles": 5, "cents_per_mile": 125, "other_minutes": 0 },
  "least_cents": null,
  "warnings": [ { "kind": "overlap", "line": "This overlaps “Move boxes”, Saturday, 10 AM–noon." } ],
  "button": "Send $85 bid"
}
```

- `400 BID_TOO_SMALL` when nothing would be left after the fee: show `error`.
- `note` is the server's: without a trip it asks for one.
- `rate` is `null` when the length isn't known: show "Say how long it takes to see your hourly pay." in its place. `tone: "warn"` (amber) when it is under their minimum: "Estimated $28 per hour" · "$42 for 90 minutes after travel. That's under your $35 minimum."
- `least_cents`: the smallest whole-dollar bid that reaches their minimum, or `null`. Show it only under a rate that is too low: "$70 or more reaches your minimum."
- `warnings` never stop the bid, and are the helper's alone. `kind`: `overlap`, `short_gap` ("Only 15 minutes after “Move boxes”. You asked for 30."), `missing` ("You marked haul-away as not included. The poster asked for it.").
- **"Edit estimate ›"** opens a sheet "Your trip" with four fields: "Round-trip time", "Miles there and back", "Cost per mile", "Setup and disposal time". "Use for this bid" asks for the preview again. The line under it: "Only you see this."
- With extras, more rows before "Helper fee": "Extra bags × 4 $8.00" and "Total bid $93.00". What goes out again (bags, materials, fuel, a rental, a second helper) is a row of its own after the travel cost, "What the extras cost you −$8.00", and isn't counted as pay.

## 6. Compare bids: `GET /api/gigs/{id}/compare`

The poster's only (`gigs.manage` for a business). Not for `need_now` (`409 NOT_COMPARABLE`).

| Field | What it is |
|---|---|
| `gig_id` | |
| `title` | "Two bids for Saturday". On a set price: "Two people for Saturday" |
| `count_line`, `subject_line` | "2 bids", "Saturday · Leaf cleanup" (the wide layout) |
| `as_of` | |
| `bids` | Bid[], in the server's order (today's: verified home first, and so on). Never sort them |
| `deal` | `{ id, state, level, revision }` or `null`: the poster's own instruction, `on`, `paused` or `over`; `level` is `assist` or `negotiate`. `null`: show "Let Pantopus handle it". Else open its page or its sheet; after `over`, the sheet starts it again |
| `recommendation` | `{ bid_id, title, line }` or `null`. "Why I'd pick Jamie" · "Jamie confirmed every requirement. You pay $85 including $0 in poster fees." |
| `no_pick` | A line when there are bids and no recommendation, for a poster with instructions: "No bid covers everything yet. You can ask for what’s missing." · "The bids that cover everything are over your limit." · "The task changed after these bids. I’ll look again when they’ve been confirmed." · "You’ve asked for a change. I’ll look again when it’s answered." Else `null` |
| `review_line`, `review_by` | "Review by Friday at 4 PM." or `null`: whichever comes first, a waiting bid's lapse (48 hours), "Compare until", or the task's closing or time; and that moment |
| `profiles_label` | "See both profiles", "See all 4 profiles", "See their profile" |
| `empty` | `{ title, line }` when nobody has bid: "No bids yet" · "You'll get a notification when someone names a price." |

**Bid**

| Field | What it is |
|---|---|
| `id`, `user_id`, `updated_at`, `amount_cents` | The last two go back with `accept` as `expected` |
| `person` | `{ name, handle, photo_url, initials, rating_line, rating_short, badges }`. Open the profile the way the app opens a bidder today, by `user_id` or `handle`. `rating_line`: "★ 4.9 (28 reviews) · 3 mi" or "New here · 3 mi". `rating_short`: "★ 4.9 (28) · 3 mi". `badges`: `["Verified home", "Hired before"]` |
| `total_line`, `total_short` | "$85 total · Fees included", "$85 total" |
| `scope_line` | "10–11 AM · Brings a rake and bags. Includes haul-away and disposal." · "9–10 AM · Bagging only. No haul-away." · "10 AM · Hasn’t said if haul-away is included." · "Hasn’t said what’s included." |
| `scope_short` | "10 AM · All work included", "9 AM · No haul-away", "Hasn’t said what’s included" |
| `scope_state` | As in section 4. `complete` gets the green check |
| `rows` | `{ key, mark: "yes" \| "no" \| "unknown", text }[]` for the bid's own page: "Haul away all bags", "Haul away all bags: not included", "Haul away all bags: not said" |
| `time_line` | "Saturday · 10–11 AM" |
| `extras` | `{ label, value }[]`: what part of the total is for what, under the rows. Can be empty |
| `fee_line` | `{ label: "Total with $0 poster fee", value: "$85" }` |
| `message` | The helper's own words, or `null`. Under the rows with "In their words", never as a fact |
| `review` | `{ label: "Review $85 booking", enabled, why }`. "Finish $85 booking" for one that was begun. Not enabled: `why` is shown under the gray button: "This bid expired." · "The task changed after this bid. Jamie has to confirm it first." · "You've asked Jamie for $80. Take that back first to hire at $85." |
| `counter` | `{ label: "Ask for a change" }` or `null` (never on a set price) |
| `counter_line` | "Alex said no to $80." or `null` |
| `take_back` | `{ label: "Take back $80" }` while a counter waits for an answer, else `null`: `POST …/counter/withdraw`, then read the page again |

- **"Review $85 booking"** opens the accept and payment step the app has today. `POST …/accept` takes `expected: { amount_cents, updated_at }`: when the bid moved since, `409 BID_CHANGED` and nothing begins; read the page again. **A choice never carries over to another bid.**
- The page is read again when it opens, on return to the front, on `gig:bid-update`, and when a time in it has passed. Both sides of a wide layout come from one answer.
- `recommendation` is there only with `deal_agent` and an instruction for this task (section 8). Without it: the list, the rows and the review button.

### 6.1 How the pick is made (no model)

1. Out: withdrawn, expired, outdated or countered bids; people who are blocked or no longer eligible; anything over the poster's limit; anything not `complete` for the requirements marked as a must; a time outside the task's window, on another day than its start, or already passed.
2. Then by the poster's priority. **Best value** (default): the lowest total, less what the poster said the extra work in it is worth, then a time given over none, then the fewest things left unsaid, then the earlier start. **Lowest cost**: the lowest total, then the earliest end. **Soonest**: the earliest end, then the lowest total.
3. A tie: the bid that came first, then the id.

The line under "Why I'd pick …" says only what is true of that bid: "Jamie confirmed every requirement." and, when it is the reason, "It's the lowest total of the two that do." or "They can do it first."; then "You pay $85 including $0 in poster fees." A cheaper bid that lost says why: "Alex's $70 bid leaves out haul-away."

## 7. Asking for a change (the drafted counter): `GET /api/gigs/{id}/bids/{bidId}/counter-draft`

```json
{ "title": "Ask Alex for a change", "amount_cents": null, "amount_note": "Typical for about an hour: $40 to $70. Our estimate, for the work alone.",
  "include": [ { "key": "yard_haul", "label": "Haul away all bags" }, { "key": "yard_dump", "label": "Include disposal fees" } ],
  "message": "Could you also haul away the bags and include disposal, Saturday between 9 AM and noon?", "button": "Send to Alex",
  "after": "Alex can say yes or no. You still pick and pay yourself.", "expires_line": "Their bid is open until Fri at 4 PM." }
```

- `amount_cents` is there only when a labeled typical price gives one: its top end, when that is above a bid that leaves something out, or below a complete bid that is dearer and has nothing in it but the work itself. Beside a waiting bid that includes everything it goes no higher than that one. Else `null`: show an empty field, "What would you pay in total?". It is **never** the poster's limit and never worked out from it.
- With an amount in the field the button reads "Send $80 to Alex".
- Everything can be changed before it is sent. Sending is today's `POST …/counter` with `amount`, `message` and, new, `include: ["yard_haul", "yard_dump"]`. Refused as today: `409 NO_COUNTER` on a set price.
- **The helper sees** the amount, "They also ask you to: Haul away all bags · Include disposal fees", and the message. **Accept** sends `POST …/counter/accept` with `include` as shown; a yes makes those answers `included`. Without it, or with another list, `409 COUNTER_HAS_MORE`: "This offer also asks for more work. Open it in the newest Pantopus to answer."
- While a counter waits, the bid can't be taken: `409 COUNTER_WAITING`.

## 8. "Let Pantopus handle it" for a poster

The sheet opens from the composer's price step and, for a task that is posted, from Compare bids and the task page. What it holds:

| Row | Field | Notes |
|---|---|---|
| **Assist me** · "Compare bids and draft replies." | `level: "assist"` | The only choice until phase 3, already chosen. **Don't show "Negotiate for me".** |
| Max total, with fees | `limit_cents` | Optional. Whole dollars, above 0 |
| Must include | `must` | The task's requirements, all chosen at first |
| Compare until | `until` | Prefilled by the server: 4 PM the day before the job starts; when that is less than 3 hours away, an hour before it; without a day, 48 hours from now. Never past the start or the task's deadline |
| What matters most | `priority` | `best_value` (first), `lowest_cost`, `soonest` |

Under it: "Only you see this limit. Helpers see the task and the time window." · **"You'll pick and pay."** "I'll start when you post the task." (for a posted task: "I'll start now.") · **"Use these instructions"** · "Keep it manual".

In the composer the choices stay with the draft on the device: a draft never starts anything. **Review task** shows two blocks: "Everyone sees this" (the task as it will be posted) and "Only you see this" (the limit, the must-haves, compare until), then **"Post task"**. After the post succeeds the app saves the instructions (8.1, 8.2). If that fails the task is up, and the app says: "Your task is posted. I couldn't save your instructions." with "Try again".

### 8.1 See the terms first: `POST /api/ai/deals/preview`

```json
{ "role": "poster", "subject": { "type": "gig", "id": "…" }, "terms": { "level": "assist", "limit_cents": 9000, "must": ["yard_tools", "yard_haul"], "until": "2027-01-09T00:00:00.000Z", "priority": "best_value" }, "device_time_zone": "America/Los_Angeles", "rule_id": null, "revision": null }
```

The answer writes no permission:

```json
{ "card_id": "…", "expires_at": "…", "revision": 1,
  "terms": { "…": "as the server understood them, with every default filled in" },
  "summary": [ { "label": "Max total, with fees", "value": "$90" }, { "label": "Must include", "value": "Bags + haul-away" }, { "label": "Compare until", "value": "Fri · 4 PM" } ],
  "allowed": ["Compare bids", "Draft replies for you to send"], "never": ["Hire or pay anyone", "Write to anyone"],
  "others_see": "Helpers see the task and the time window.", "ends_line": "Ends Fri at 4 PM.", "problems": [] }
```

`problems`: `{ field, line, code? }[]`, for example `{ "field": "until", "line": "The task starts at 9 AM. Choose an earlier time." }`; while there is one, `card_id` is `null`. A preview is good for 30 minutes.

### 8.2 Turn it on: `POST /api/ai/rules` with `{ "card_id" }`

Today's route for standing rules. `201` the first time, `200` with the same rule for a repeat. `410 CARD_EXPIRED`: preview again. `409 DEAL_CHANGED`: another device changed it meanwhile. `409 DEAL_LIMIT`: five deals at a time. `409 PAUSED_ALL`: everything is paused; "Resume" first. `409 TERMS_CHANGED`: the task or home changed since the preview; show `error` and preview again. The answer's `rule` has `{ id, kind: "deal", role, revision, state, … }`.

**Editing:** preview with `rule_id` and the newest `revision`, then the same call: the rule keeps its id and `revision` goes up by one. `terms` come back with `must_all`: `true` while everything the task asks for is a must, also what is added later; send `terms` back as you got them, changing only what the person changed (a must taken away: `must_all: false`).

## 9. "Find work for me" for a helper

Opened from the Tasks list ("Find work for me"), the Ask bar and Taken care of. For the Ask bar add `deals` to the `cards` the app sends with a chat message; the assistant then answers with a button to `pantopus://deals/new?role=helper`. The fields of 09A:

| Row | Field | At first |
|---|---|---|
| Categories | `categories` | empty; 1 to 8 |
| Within | `radius_miles` | 8; 1 to 50, from their home. Without a home: "Add your home to search near it." |
| Available | `windows: [{ days: [6,7], from: "09:00", to: "17:00" }]` | Sat–Sun, 9–5; ISO weekdays; at most 7; from before to; "Edit availability" opens them |
| Minimum net rate | `min_net_cents_per_hour` | empty: none |
| Round-trip time allowance | `trip_minutes` | 30 |
| Cost per mile | `cents_per_mile` | empty: 0 |
| Time between jobs | `buffer_minutes` | 30 |
| Until | `until` | two weeks from now; at most 60 days. It is under "Edit availability", and the note says it |

"Use my estimates" · "Start with twice the straight-line distance. I can edit the trip before I bid." · the note "I'll find matches until Jan 8. You choose which bids to send." · **"Find matching jobs"** · "Edit availability".

Saving is 8.1 and 8.2 with `role: "helper"`, `subject: null`. A clock change that makes a time ambiguous or impossible is a problem with a line. The same search twice is refused with the one they have (`409 DEAL_EXISTS`, `rule_id`).

## 10. A deal's own page: `GET /api/ai/deals/{id}`

```json
{ "id": "…", "role": "helper", "state": "on", "revision": 2, "title": "Weekend work", "status_line": "SEARCH IN PROGRESS",
  "sentence": "Gardening and moving within 8 miles, Sat–Sun · 9–5.",
  "rows": [ { "label": "Minimum net rate", "value": "$35 / hour" }, { "label": "Search ends", "value": "Fri, Jan 8" } ],
  "promise": "You choose which bids to send.",
  "line": "Looking for weekend jobs within 8 miles. No bookings yet.", "matches": [ … ], "matches_line": "Three jobs fit", "none": null, "terms": { … }, "controls": [ … ], "history": [ { "at", "day", "line" } ] }
```

- `terms` is what the sheet needs to open for editing.
- **A match** (`role: "helper"`): `{ gig_id, title, when_line, price_line, pay_line, place_line, fit, why, link }`: "Leaf cleanup" · "Sat · 9 AM–noon, about 1 hour" · "They pay $85" or "You name the price" · "About $44 an hour after travel" or "$70 or more reaches your $35 an hour" · "3 mi" · `fit: "yes" | "ask"` · for `ask`, `why`: "They don't say how long it takes." Those with `ask` stand under **"Ask first"**. At most 20, best first: the highest net for an hour, then the soonest, then the id.
- `matches_note` stands under the list, `null` without a search that runs.
- `none`: `{ title: "Nothing fits yet.", line: "I'll keep looking until Fri, Jan 8.", actions: ["Change search", "Stop"] }`.
- `role: "poster"`: no `matches`; "Compare bids" opens the page of section 6.

## 11. Taken care of and Needs you

**Rows** in `GET /api/ai/taken-care-of`, new `kind`s: `deal_work` (a person with a wrench, or your general icon) and `deal_bids` (two sheets side by side).

| | `title` | `line` |
|---|---|---|
| Helper | Weekend work · Weekday work · Work near you | Looking for Saturday jobs within 8 miles. No bookings yet. · 3 jobs fit within 8 miles. · 3 jobs fit. 1 booked. |
| Poster | the task's title | No bids yet. Ends Fri at 4 PM. · Comparing two bids. Ends Fri at 4 PM. You pick and pay. |
| Paused, in Off | | You paused it. · Paused. Review it to start again. |
| While everything is paused, in Coming up | | Paused with everything else |
| Over, in Off | | Search ended. No matches. · Search ended Fri at 4 PM. · Ended Fri at 4 PM. · You hired Jamie. · The task is closed. |

A row has three more fields: `deal_id`, `revision` and `link` (the deal's page). `why` in Off: `you`, `review`, `ended`, `fulfilled` or `closed`.

**Controls** (new): `deal_open` (opens `link`), `deal_edit` (opens the sheet with `terms`), `deal_pause` ("Pause this search", `filled`: `PATCH /api/ai/rules/{id}` with `{"enabled":false}`), `deal_resume` ("Review and start again": shows the summary of a preview made from the current terms, then section 8.2), `deal_end` ("Stop looking", asks first: `POST /api/ai/deals/{id}/end`; the row then stands in Off for a month, where the known `delete_rule` control removes it).

- **Resume always shows the current terms first.** `PATCH` with `{"enabled":true}` answers `409 REVIEW_FIRST` for a deal.
- **Pause all pauses each deal by itself.** After Resume, deals stay paused with "Paused. Review it to start again."; the other things start as today.
- Without `taken_care_of` or `deal_agent` a person's deals are suspended, and need the same review once it is back.

**Before Pause all**, when `deals` is `true` in the page's answer: `GET /api/ai/taken-care-of/pause-preview` →

```json
{ "title": "Pause automatic work?", "cards": [ { "tone": "plain", "title": "Two searches will pause", "line": "No new suggestions from them. Other standing tasks will pause too.", "link": null } ],
  "note": "Briefings stay on. Review deal permissions before restarting.", "yes": "Pause all now", "no": "Keep running" }
```

If the pause can't be confirmed: **"I couldn't confirm the pause. Check your active deals."** with "Try again".

**Receipts** in Done today and Earlier: `kind: "deal"`: "Found 3 jobs that fit" · "Compared two bids: Leaf cleanup" · "Search ended: Weekend work" · "Comparison ended: Leaf cleanup".

**Needs you** (`view=today`), new names for `opens`: `bids`, `deal` and `gig` (a task's own page, `pantopus://gigs/{id}`).

| `type` | `title` | `line` | Buttons |
|---|---|---|---|
| `deal_bids` | Two bids: Leaf cleanup | Review by Friday at 4 PM | Compare bids → `pantopus://gigs/{id}/bids` |
| `deal_matches` | 3 jobs fit your weekend | (none) | See them → `pantopus://deals/{id}` |
| `bid_outdated` | Check your bid: Leaf cleanup | The task changed | Check it → `pantopus://gigs/{id}` |

**Notifications:** for a search at most one a day, and only for jobs it hasn't told about; "3 jobs fit your weekend" opens the deal. For a comparison one, three hours before "Compare until": "Two bids to compare". Both keep quiet hours, and neither names a price, a limit or an address.

## 12. When it stops by itself

A poster's: at "Compare until"; when someone is hired; when the task closes. A helper's: at its end. The row moves to Off with why. Nothing renews by itself, nothing that came due during a pause goes out, and a switch that comes back on replays nothing.

## 13. Sale prices (server only, no screen)

A completed Marketplace sale stores on its offer: `final_item_cents`, `final_delivery_cents` (`null`: not known apart), `final_fee_cents`, `payment_evidence` (`confirmed`: the card was charged by Pantopus; `self_reported`: a person said it was sold or paid another way; `unknown`), `sale_payment_id`, and `reversed_at` with `reversal` (`refunded`, `part_refunded`, `disputed`, `cancelled`). Marking a listing sold without an offer records no price. Nothing reads them yet.

## 14. Links

| Link | Web | What it is |
|---|---|---|
| `pantopus://gigs/{id}/bids` | `/app/gigs/{id}/bids` | Compare bids |
| `pantopus://gigs/{id}/bids/{bidId}` | `/app/gigs/{id}/bids/{bidId}` | One bid's page |
| `pantopus://deals/{id}` | `/app/deals/{id}` | A deal's page |
| `pantopus://deals/new?role=helper` | `/app/deals/find-work` | "Find work for me" |

None is ever public: `noindex`, never in a sitemap, `404` for anyone but the owner.

## 15. Words the apps hold themselves

| Where | Words |
|---|---|
| Nothing loaded | We couldn't load this. · Try again |
| No connection | You're offline. Nothing was sent. |
| A save that may have happened | I couldn't confirm that. Check before you try again. |
| The bid form | What will you provide? · Other paid extras · None · Each row opens Included, Excluded or Unsure. You can add notes about access or equipment. |
| Covered | All four requirements covered · Review your take-home estimate next. (numbers to ten as words) |
| Not covered | One requirement isn't covered · The poster asked for it. You can still send the bid. |
| Unsure | You're unsure about one · The poster will see that. |

## 16. Checks before a pull request is called done

1. Two people on a real local backend: a poster with a leaf cleanup, one helper with a complete bid at $85, one with a partial one at $70, one from an older app without answers. All three read right on every platform.
2. Relaunch, or reload, on each step; counter Alex; Alex accepts; change the task; Jamie's bid is outdated until confirmed.
3. A search turned on on one device, paused on another, both relaunched: nothing queued runs.
4. Pause all, Resume, then the review. Take `taken_care_of` away and give it back: the deal is still paused.
5. A stranger, the other helper and an older app never see a limit, a minimum, a travel allowance or a recommendation.
6. A set price with one higher suggestion, a licensed task refused, Need now without a verified home, a failed test hold.
7. Dark mode where the app has it, the largest text, a screen reader's order, offline and retry; web at 1280 and 390 wide; iPhone, iPad, the open Duo; Android phone.
