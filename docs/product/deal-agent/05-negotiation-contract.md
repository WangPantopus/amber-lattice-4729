# Negotiation in Gigs: what the server gives, and what the apps say

**For:** the web, iPhone (with iPad and the open Duo) and Android builds of phase 3. Build from this page without asking.
**The design:** [Revision 2](./design-revision-2.html), pages 2, 3, 9 to 12, 14, 19, 23 and 31. **The list to tick:** [01-checklist.md](./01-checklist.md). **What came before:** [02-pilot-contract.md](./02-pilot-contract.md), whose rules (section 2) hold here too.
**Server code:** `backend/services/deals/talk/`, `backend/routes/gigTalks.js`. **What is stored:** [04-storage-proposal.md](./04-storage-proposal.md).

## Changes

- **December 25, 2026, from reading the server against the design ([14-checked-server.md](./14-checked-server.md)). No field is new:**
  - **Settled terms end when their task or item becomes another one:** what it asks for, its time or length, a place more than half a mile away; for an item a corrected fact, the price or the hours. State `closed`, "Terms are off", and both can be told. What was held for them is free again.
  - **A pass by the other person is always told,** also while an instruction runs. When Pantopus itself gives up, its owner reads "No agreement with Jamie", which opens the discussion with the last terms.
  - **Pantopus never begins** where a bid or an offer was made by hand before, also one that was countered, taken back or passed over.
  - **A pickup hour the seller names themself** counts as one of theirs, also outside the listing's hours.
  - **While somebody can't be booked** (blocked, not old enough, no license), their bid beats nobody else's.
  - **When the switch goes off,** every instruction with "Negotiate for me" waits for its owner to read it again ("Paused. Review it to start again."). On again, nothing that came meanwhile is answered.
  - **Taking over** sends `gig:bid-update`, so another open screen reads the page again.

## 1. In short

Two people can discuss the terms of a task that takes bids: the total, the time, who does and brings what, and listed extras. Each side makes at most two offers. Everything is **for discussion**: nothing is booked until the helper sends a bid and the poster picks and pays, both with today's taps.

- A person can take part by hand, without any AI.
- **"Negotiate for me"** lets Pantopus make those offers for a poster or a helper, inside an instruction they reviewed. Whoever reads such an offer sees that it came from Pantopus.
- In the code and addresses a discussion is a **talk**. People never read that word: they read "For discussion", "offer", "terms".

## 2. The switch

`deal_negotiation`, read like the others (contract 02, section 1). Discussing by hand needs it with `gig_scope`; "Negotiate for me" also needs `deal_agent`.

- **Off:** don't show a way to begin one. The routes that begin answer `404` with `code: "NEGOTIATION_OFF"`.
- **When it goes off,** every running instruction with "Negotiate for me" is paused at the next run of the job, and reads "Paused. Review it to start again." On again, nothing that came due meanwhile is answered. The same holds for every other switch an instruction rests on.
- **Off while something is under way:** reading, passing, taking over and sending the settled bid still work. Keep opening links to a talk whatever the switch says; the server decides.
- The other person needs the switch too. The server leaves the button out when they don't have it, and answers `409 NOT_REACHABLE` when that changed meanwhile, or when a helper can't take the task (why is only the helper's to know).

## 3. An offer

What an app sends as `terms`. **Every field is listed here, and any other is refused** (`400 TERMS_UNKNOWN`): there is no place for a message, a link or a reason.

```json
{ "scope_version": 1, "total_cents": 8500,
  "starts_at": "2027-01-02T18:00:00.000Z", "ends_at": "2027-01-02T19:00:00.000Z", "duration_minutes": null,
  "answers": [ { "key": "yard_tools", "answer": "included" }, { "key": "yard_haul", "answer": "included" } ],
  "extras": [ { "key": "extra_bags", "quantity": 4, "amount_cents": 800 } ] }
```

- `total_cents`: a whole number, 100 or more, **the full total with extras**. Not a string, no fraction: else `400 MONEY_INVALID`.
- `starts_at`, `ends_at`: together or both `null`, each with its offset or `Z`. Without a time, `duration_minutes` can say how long. Outside the task's window: `400 TIME_OUTSIDE_TASK`.
- `answers`: one for each requirement of the task the helper is asked for, else `422 SAY_ALL` with `missing`. `included`, `excluded`, or, for a supply, `poster` (the poster has it). On a task without requirements: `[]`.
- `extras`: only from the category's list, as in a bid.
- The server adds the reasons (`reasons` in the answers): `PRICE_LOWER`, `PRICE_HIGHER`, `WORK_ADDED`, `WORK_LEFT_OUT`, `POSTER_BRINGS`, `TIME_CHANGED`, `LENGTH_CHANGED`, `EXTRAS_CHANGED`. Show the words in `changes` instead.

**The turns.** The helper makes offers 1 and 3, the poster 2 and 4. A bid that was already sent counts as the helper's first offer. A second offer has to be better for the other person than one's own first: a better price, more of the work or less to bring; or, at the same price, another time or other extras. Else `422 NO_BETTER`: another time at a worse price is a step back. The same terms as an earlier offer: `422 SAME_OFFER`. A question, its answer, a yes and a pass use no turn.

**How long.** An offer is open for a day, and never past the start it names. A discussion ends with the bid it began from, at the task's deadline or start, or after a week, whichever is first. One pair can discuss a task once: a discussion that ended can't be opened again.

## 4. Routes

All need a session; all answers are `private, no-store`. `{t}` is the talk's id. **`request_id` is a new UUID for each tap, kept for a retry of that tap:** the same one again answers with what the first did, and with something else in it `422 REQUEST_REUSED`. **`revision`** is the one on the screen.

| Route | Body | What it does |
|---|---|---|
| `GET /api/gigs/{id}/talks` | | `{ gig_id, you, talks, start }`. The poster's list, or the helper's own one (section 6). With the switch off: what is still under way, else `talks: []` and `start: null` |
| `POST /api/gigs/{id}/talks/preview` | `{ talk_id?, bid_id?, terms }` | What an offer says and comes to, before it is sent. Stores nothing, tells nobody |
| `POST /api/gigs/{id}/talks` | `{ request_id, terms }`, a helper; `{ request_id, bid_id, terms }` or `{ request_id, bid_id, about }`, a poster | Begins: `201`, `200` for a repeat. A poster only on a waiting bid |
| `GET /api/gigs/{id}/talks/{t}` | | The page (section 5). `404` for anyone but the two |
| `POST …/{t}/offer` | `{ request_id, revision, terms }` | The next offer |
| `POST …/{t}/ask` | `{ request_id, revision, about }` | Asks what the offer leaves open: ids from `can_ask`. Once for each side |
| `POST …/{t}/answer` | `{ request_id, revision, answer }` | `answer`: `{ answers, starts_at?, ends_at?, duration_minutes? }`, only for what was asked; `unsure` is allowed here |
| `POST …/{t}/agree` | `{ request_id, revision }` | "I like these terms". Books nothing |
| `POST …/{t}/pass` | `{ request_id, revision }` | Ends it for good. Any time until a booking on it has begun |
| `POST …/{t}/take-over` | | This person writes from now on, Pantopus doesn't |

Every write answers with the whole page. **A `409` has the newest page in `talk`**: show `error`, then draw that page. Never keep an offer to send later.

| Status | `code` | `error`, shown as it is |
|---|---|---|
| 409 | `TALK_CHANGED` | There’s a newer offer. Look at it first. |
| 409 | `ALREADY_TAKEN` | Already taken. This one is settled with someone else. |
| 409 | `BOOKING_BEGUN` | A booking of this bid has begun. It has to be finished or let go first. |
| 409 | `HOURS_TAKEN` | That time isn’t free any more. Suggest another one. |
| 409 | `OFFER_EXPIRED` | This offer’s time is up. |
| 409 | `SCOPE_CHANGED` | The task changed. Check what it includes now. |
| 409 | `TASK_CLOSED` | This task isn’t open any more. |
| 409 | `TASK_STARTED` | This task’s time has come, so it only takes bids now. |
| 409 | `NOT_REACHABLE` | As written: they can’t answer offers here yet, or can’t take the task |
| 409 | `TALK_OVER` | This discussion has ended. |
| 409 | `TALK_AGREED` | You both like the last terms already. |
| 409 | `NOT_YOUR_TURN` | It’s their turn to answer. |
| 409 | `NO_TURNS` | Each side has made its two offers. Say yes or pass. |
| 409 | `ANSWER_FIRST` | Answer the question first, or pass. |
| 409 | `ASKED_ALREADY` | You’ve asked once already. Send an offer, say yes or pass. |
| 409 | `NO_COUNTER` | This task has a set price, so there’s nothing to discuss. |
| 409 | `COUNTER_WAITING` | A change is already waiting on this bid. Answer it or withdraw it first. |
| 409 | `BID_STANDS`, `BID_CHANGED`, `TALK_EXISTS` | As written. `TALK_EXISTS` has `talk_id`: open it |
| 422 | `NO_BETTER`, `SAME_OFFER`, `SAY_ALL`, `TIME_MISMATCH`, `UNSAID`, `NOTHING_OPEN` | As written; the form stays open |
| 429 | `TOO_MANY_TALKS` | You’ve started a lot of these today. Send a bid, or try again tomorrow. |
| 400, 403 | as for a bid | Adults only, a license, `payout_refused` when Stripe has refused to pay the helper out, your own task. No payout setup is needed (the founder, December 27, 2026) |
| 503 | `TALK_UNAVAILABLE` | We couldn’t check this right now. Please try again. (send the same `request_id`) |

## 5. The page of a discussion

```json
{ "id": "…", "gig_id": "…", "title": "Leaf cleanup", "you": "poster", "with": { "name": "Alex D.", "rating_line": "★ 4.8 (12 reviews) · 4 mi", "badges": ["Verified home"], "…": "as `person` in Compare bids" },
  "state": "open", "revision": 3, "badge": { "key": "approval", "label": "Ready for approval", "tone": "blue" }, "status": { "label": "Ready for approval", "line": "Your answer. Open until Sat at 4 PM." }, "waiting_on": "you", "answer_by": "…",
  "steps": [ { "revision": 2, "turn": 2, "kind": "offer", "mine": true, "by": "Pantopus, for you", "automatic": true, "at": "…", "when_line": "Fri at 9 AM", "title": "$80 total",
      "offer": { "total_cents": 8000, "price_line": "$80 total", "time_line": "Sat, Jan 2 · 9–10 AM", "line": "9–10 AM · Brings a rake and bags. Includes haul-away and disposal.", "rows": [ … ], "extras": [], "changes": ["$10 more", "Adds haul-away and disposal"], "reasons": [ … ] } } ],
  "on_table": 3, "turns": { "yours_left": 1, "line": "You can make one more offer." },
  "note": "For discussion. Nothing is booked until Alex sends a bid and you pick and pay.",
  "money": { "rows": [ … ], "line": "Within your $90 limit.", "tone": "info", "warnings": [] },
  "question": null, "can_ask": [], "form": { … }, "send": null, "agent": { … }, "controls": [ … ], "link": "pantopus://gigs/…/talks/…", "time_zone": "America/Los_Angeles" }
```

**What both see is the same:** `steps`. **Everything from `money` on is the reader's own** and never leaves their device: no log, no analytics, no notification.

| Field | What it is |
|---|---|
| `state` | `open`, `agreed` (both like the terms, nothing is booked), `committed` (it led to a booking; `status` says whether that still stands), `passed`, `expired`, `closed` |
| *Switch off, discussion open* | The page can still be read, and passed on. `controls` has only `talk_pass`; `form` and `question` are `null`, `can_ask` is empty, `waiting_on` isn't `you`, and `turns.line` says so: "New offers and answers are off right now. You can still read this, or pass." Needs you doesn't ask for the answer. What was settled can still be sent and booked |
| `status` | The label at the top and the line under it. All the words for every end are in `line` |
| `waiting_on` | `you`, `them` or `null` |
| `steps[].kind` | `offer`, `question`, `answer`, `agree`, `pass`. `offer` is `null` but for an offer and an answer |
| `steps[].by` | "You", "Maya", "Alex’s bid", "Your bid", "Pantopus, for you", "Pantopus, for Maya". **Always show it.** `automatic` puts the Pantopus mark beside it |
| `steps[].offer.changes` | What is different from the offer before, in plain words. Show it under the price; the first offer has none |
| `on_table` | The revision that a yes is about. Draw this one large, the others above it as history |
| `money` | For a poster the total and, with an instruction, "Within your $90 limit." or "That’s $5 over your $90 limit."; for a helper the rows, the hourly line and the warnings of contract 02, section 5. `null` once it is over |
| `note` | "For discussion. Nothing is booked until Alex sends a bid and you pick and pay."; once the settled bid is in: "Nothing is booked until you pick and pay." |
| `question` | `{ line, rows: [{ key, label, choices }], asks_time, asks_length }` when a question waits for this person |
| `can_ask` | `[{ id, label }]`: what the offer leaves open |
| `form` | What the sheet for an offer starts with: `terms`, `rows` with their `choices` (labels are the reader's: "I bring it", "They have it"), `extras`, the task's `window`, `time_zone`. `null` when no offer is left |
| `send` | For the helper once terms are settled: `{ method, path, body }`. Send it exactly as it is (section 5.2) |
| `agent` | `{ deal_id, on, line, why: [{ revision, at, line }] }` when this person's own instruction speaks here, else `null`. Put each `why` line under its step: only they see it |

Read the page again when it opens, on return to the front, on `gig:bid-update`, after every write, and when `answer_by` has passed.

### 5.1 Controls

In the order to show them; the one with `style: "filled"` is the main button. **After every step the buttons take no tap for a second and a half** (README, decision 33): "Send $85 bid" stands where "I like these terms" was, and a second press on the yes would send the bid. A refusal stands above a sheet's buttons, in sight. `enabled: false` comes with `why`, shown under the gray button. `confirm` asks first.

| `kind` | Label | What it does |
|---|---|---|
| `talk_agree` | I like these terms | `POST …/agree` with the page's `revision` |
| `talk_edit` | Suggest a change | Opens the sheet with `form` |
| `talk_ask` | Ask what’s missing | A sheet with `can_ask`, all chosen; "Send question" |
| `talk_answer` | Answer | A sheet with `question`; "Send answer" |
| `talk_send_bid` | Send $85 bid | 5.2 |
| `talk_book` | Review $85 booking | Opens `link`, the bid's page of contract 02; the booking and the payment are today's |
| `talk_take_over` | I’ll do this one by hand | `POST …/take-over`, after its question |
| `talk_pass` | Pass · Call it off | `POST …/pass`, after its question |

**A yes is never a yes to a price alone.** The button stands under the whole offer: total, time, rows, extras. Never put it in a notification, a widget or a list.

### 5.2 From settled terms to a bid

`send.body` is today's body of a bid with `talk: { id, revision }` in it. `POST` or `PUT` it to `send.path`. The server takes the total, the time, the answers and the extras from what was settled, whatever the body says, and does everything else as for any bid. The answer is today's bid. Then read the page again: "You sent the $85 bid. Maya picks and pays next."

- What the poster agreed to bring is `{ "key": "yard_tools", "answer": "excluded", "by": "poster" }` in a bid's `scope.answers`. In Compare bids its row reads "You have: rake and bags" with a green check, and the bid counts as complete.
- **A bid that is sent, changed, countered or withdrawn by hand meanwhile ends the discussion**, as does a task that gets a set price: "This discussion has ended." (the same words as for a closed task or a block, on purpose).
- **Calling it off** after the bid was sent leaves the bid: the question before it says so. During a checkout nobody can call it off: `BOOKING_BEGUN`.

### 5.3 An older app

It shows nothing of a discussion, and none of its buttons can answer one: a yes needs the revision, on a route it doesn't know. The notification's link is `/gigs/{id}/talks/{t}`; an app without that page opens the task. Bids, counters and booking work there as before.

## 6. Where a discussion begins, and where it is listed

**Compare bids** (contract 02, section 6) has more fields:

| Field | What it is |
|---|---|
| `bids[].propose` | `{ label: "Suggest a change", form, can_ask }` or `null`. `form` is that of section 5, filled from the bid (what the bid leaves open stands as "included"); `can_ask` as in section 5, what a question could ask of this bid (`[]`: nothing is open). To ask, `POST …/talks` with `bid_id` and `about`. `propose` is `null` while a booking is being paid for. **When it is there, show it in place of `counter`**: it opens the sheet of 7.2 with `bid_id`. Without it, `counter` works as today |
| `bids[].talk` | `{ id, state, waiting_on, line, link }` or `null`: "Waiting for Alex. Open until Sat at 4 PM." A row under the bid that opens the discussion |
| `talks` | People who suggested terms and have no bid yet, under **"For discussion"** below the bids: `{ id, with, state, waiting_on, line, status_line, link }`, "$85 on the table" · "Your answer. Open until Sat at 4 PM." |

**A helper on the task page:** `GET …/talks` has `start: { label: "Suggest terms first", line, form }` or `null`. With it, a second button under "Send a bid". Once a discussion is there, `talks[0]` is shown in its place.

**Order of what a helper sees when both are there:** the discussion first, then their bid.

## 7. "Negotiate for me"

The one sheet of contract 02, sections 8 and 9, with a second level. No new sheet. `POST /api/ai/deals/preview` answers with:

- `levels`: `[{ id, title, line, offered, why }]`. Draw each that is there; one whose switch is off isn't. One that isn't `offered` shows `why` in gray ("This task has a set price, so there’s nothing to negotiate."). In the composer, before there is a task, show "Negotiate for me" while the switch is on and the price step is **Get bids**.
- **Before the task is posted** (the composer), send the draft in place of the task: `"subject": { "type": "draft", "category", "requirements", "estimated_duration", "schedule_type", "scheduled_start", "time_window_start", "time_window_end", "deadline", "engagement_mode", "pay_type", "price", "title", "location": { "latitude", "longitude" } }`, only `category` is needed. The answer has the same fields, `draft: true`, and never a `card_id`: nothing is stored, and nothing can be turned on. After the post, preview again with the task and confirm that. Ask after a pause, when something the sheet shows changed. `409 DEAL_LIMIT` already here means that no more can be started.
- `typical`: `{ low_cents, high_cents, line }` or `null`, for a poster: "Typical: $40 to $70 for about 1 hour. Our estimate, for the work alone." Show it under "Aim for". Tapping it may fill the field; nothing fills itself.
- `problems`, `summary`, `allowed`, `never`, `others_see` as before. **Show `allowed` and `never` in full** before "Use these instructions": this is the permission.

### 7.1 A poster's terms, beside those of contract 02

| Row | Field | Notes |
|---|---|---|
| **Negotiate for me** · "Ask about supplies and send proposals. You approve the hire." | `level: "negotiate"` | Never chosen at first |
| First offer | `target_cents` | Needed. The first offer Pantopus makes. Not above the limit |
| Last offer | `last_cents` | Optional: the second and last one. Between the aim and the limit |
| Worth more to me | `trades: [{ kind: "include", key, up_to_cents }]` | For a requirement that isn't a must |
| I can provide | `trades: [{ kind: "supply", key }]` | For something the task asks the helper to bring |
| I may ask about | `questions` | `scope`, `supplies`, `time`, `duration`; all chosen at first: "What’s included", "Supplies", "The time", "How long it takes" |

Under it: "Only you see your limit. Helpers see the task, the time window and any offer I send." · **"You’ll pick and pay."**

**A change of what the task asks for, its length or its time stops it** at once, until it is read again. Its owner gets "Review your instructions", and the row says "The task changed. Review it to start again."

### 7.2 A helper's terms

| Row | Field | At first |
|---|---|---|
| **Negotiate for me** · "Suggest terms for jobs that fit and answer offers. You send every bid." | `level: "negotiate"` | not chosen |
| First offer, by the hour | `target_cents_per_hour` | empty; needed; not under the minimum net rate |
| Last offer, by the hour | `last_cents_per_hour` | empty; between the minimum and the aim |
| What I do and bring | `covers` | empty; the rows of `covers_options`, grouped by category. Pantopus never promises anything else |
| Setup and disposal time | `other_minutes` | 0 |
| Start discussions for me | `start_talks` | on |
| At most a day | `per_day` | 3; 1 to 5 |

By the hour means after the fee, travel and costs, as the minimum net rate does.

### 7.3 Turning it on, changing it, stopping it

As in contract 02: preview, then `POST /api/ai/rules` with the card. New refusals: `409 DEAL_SPOKEN_FOR` "Someone else on your team already lets Pantopus negotiate this one."; `409 TERMS_CHANGED` when the task changed since the preview. Going from "Assist me" to "Negotiate for me" is an edit: preview with `rule_id`, show the whole sheet, confirm.

**A deal's own page** (contract 02, section 10) also has `level`, `status_line: "NEGOTIATING FOR YOU"` (for both sides), for a helper the rows "Last offer", "What you do and bring" and "New discussions a day", `talks` (list items with `title`), and for a poster with "Assist me" **`would_offer`**: what Pantopus would have sent, which it didn't: `{ bid_id, name, kind: "offer" | "question", line, about, form }`. Under **"What I’d offer"**: "I’d offer Alex $80, what you aim for. Adds haul-away and disposal." with a button "Look at it" that opens the sheet of an offer with `form` and `bid_id`, for the person to send themself.

## 8. Taken care of, Needs you, notifications

**Rows** keep their kinds and gain `level`. New lines: "Discussing terms with two helpers. Ends Fri at 4 PM. You pick and pay." · "Terms settled with Alex. They send the bid next. Nothing is booked." · "Terms settled with Alex. Their bid is in: you pick and pay. Nothing is booked." · for a helper "Terms settled with Maya. Send your bid. Nothing is booked." New control `deal_talk` (opens `link`): "See the discussions", "See the settled terms". `deal_pause` reads "Pause this negotiation".

**Before Pause all:** "One negotiation will pause" · "No new offers or suggestions from it. Offers already sent stay until they run out."

**Receipts** (`kind: "deal"`): "Made Alex an offer: Leaf cleanup" · "Asked Sam a question: …" · "Settled terms with Alex: …" · "Passed on Alex: …" · "Left Alex to you: …". Each opens the discussion.

**Needs you**, new names for `opens`: `talk` (`pantopus://gigs/{id}/talks/{t}`) and `bid` (`pantopus://gigs/{id}/bids/{bidId}`). Send them once the app has the page.

| `type` | `title` | `line` | Button |
|---|---|---|---|
| `deal_talk` | Alex suggests terms: Leaf cleanup | For discussion. Nothing is booked | See the offer |
| | Maya has a question: Leaf cleanup | Your answer completes your offer | Answer it |
| | Send your $85 bid: Leaf cleanup | Maya likes these terms. Nothing is booked yet | See the terms |
| | Review the $85 booking: Leaf cleanup | Alex sent the bid you settled on | Review it |

What the person's own Pantopus is about to answer isn't in Needs you; what it left to them is.

**Notifications,** type `deal_talk`, link `/gigs/{id}/talks/{t}`: "Alex suggests terms for your task" · "Maya suggests a change" · "Maya has a question" · "Alex answered your question" · "Maya likes the terms" · "Terms settled with Alex" · "Maya passed" · "Maya called it off" · "Time ran out: …" · "Already taken: …" · "Terms are off: …" · "Jamie isn’t free any more". From one's own Pantopus: "Your answer: Leaf cleanup". None names a price, a limit or an address. Whoever lets Pantopus answer gets none for a single offer, but always hears of settled terms and of a call-off.

## 9. What Pantopus does by itself

Rules, no model. It looks at one side at a time: that side's instruction, the offers both see and that side's own facts.

1. **Begins:** for a poster, with up to five waiting bids that leave something out or cost more than the aim; for a helper, with jobs that fit, `per_day` at most, at least three hours ahead, on the half hour or right after another job. It never speaks where its owner has spoken by hand, nor on a bid they sent themself.
2. **Asks** once, when an offer doesn't say something that matters, if that kind of question is allowed.
3. **Offers** the aim first, then the last offer. Never another number, never a middle. A supply its owner can provide is offered when the helper left it out.
4. **Says yes** to terms that meet the aim, or, when it has nothing left to offer, to anything inside the limit. Without a limit or a minimum, the last offer (else the aim) is the limit. Once terms are settled with one helper it says nothing more to the others.
5. **Passes** when it has nothing left to offer and the last terms are over the limit, leave out a must, don't fit the time, or lose to another waiting bid. The other person reads the same "Maya passed" for all of these, the same time after their offer.
6. **Leaves it to its owner** when it has no price to go by, someone asks a question, an offer has no time or still leaves something unsaid, the job asks for something the helper hasn't said they do, an offer meets the aim but another waiting bid is better, the task changed, the hours are taken, terms are settled with someone else, or the day's steps are used up. The other person is told nothing then.

It answers about five minutes after an offer, whatever the answer. At most 20 steps a day for one instruction. Two people who ended three discussions in a week without a booking get the pass at once.

It stops at once, in the middle of a turn too, when it is paused, everything is paused, the task changes, someone blocks the other, or its owner takes over. It never sends a bid, hires, pays, or shares an address.

## 10. Screens the design describes but doesn't draw

Draw them in the style of 02A, 02B and 05A (page 7), inside the existing pages; no new tab.

1. **A discussion** (section 5): the person, the label and line, the history short, the offer on the table large with what changed, the reader's own money, the note, the controls. On iPad and the open Duo it opens beside the list of bids.
2. **An offer** (the sheet behind "Suggest a change", "Suggest terms first" and "Look at it"): total, day and time, one row for each requirement with its choices, extras. Then the preview: `changes`, `money`, `turns_line`, the note, and its `button`. "Edit offer" goes back.
3. **A question and its answer**: two short sheets.
4. **"Negotiate for me" on the sheet** (01B draws the choice, not its rows): 7.1 and 7.2, with "What I may do" and "What I never do".
5. **"What I’d offer"** on a deal's page.
6. **"For discussion"** in Compare bids and the button on the helper's task page.

## 11. Words the apps hold themselves

| Where | Words |
|---|---|
| The sheet for an offer | Your offer · Total, with extras · When · What’s included · Extras · See what changes · Edit offer |
| Under the total | This is for discussion. Nothing is booked. |
| Sending failed for sure | We couldn’t send this. Try again. |
| It may have been sent | I couldn’t confirm that. Check before you try again. (then read the page) |
| No connection | You’re offline. Nothing was sent. |
| The permission | What I may do · What I never do |

## 12. Links

`pantopus://gigs/{id}/talks/{t}` · web `/app/gigs/{id}/talks/{t}`. Private: `noindex`, never in a sitemap, `404` for anyone else.

## 13. What can be built now

Everything on this page is on the server, behind the switch, and answers as written. Nothing an app shows waits for more server work. What an app can't see yet by itself:

- **Bookings.** "Review $85 booking" opens today's payment step, which needs Stripe's test keys. Without them, look at everything up to that button.
- **The words of `line`, `label` and `why`** are the server's: draw them for any length.
- **Later, not here:** items (phase 4), an automatic booking or a card hold (phase 5), repeating instructions (phase 6). Leave no room or gray button for them.
- **A business's task:** the managers find its discussions in Compare bids. They aren't in the managers' own Needs you yet.

## 14. Checks before a pull request is called done

1. The design's example on two accounts: a bid of $70 for bagging, $80 with disposal back, $85 at 10 AM, a yes, the bid, the booking. Relaunch at each step.
2. The same with "Negotiate for me" for the poster; then for both.
3. A stale page on a second device: the newest page and "There’s a newer offer."
4. Pause while an offer waits, take over, block: nothing more goes out; the other side reads a neutral end.
5. Open the helper's page and look for the poster's limit, aim and last offer in every answer; and the other way round.
6. An older app: its bid is asked what it includes; its owner answers from a new app or the web.
7. The switch off with a discussion under way: it can still be read, passed and finished.
8. The largest text, a screen reader's order (who, what changed, total, buttons), dark mode, offline, web at 1280 and 390, iPad, the open Duo.
