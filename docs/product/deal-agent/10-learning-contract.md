# Learning, repeating and the weekend plan: what the server gives, and what the apps say

**For:** the web, iPhone (with iPad and the open Duo) and Android builds of phase 6. Build from this page without asking.
**The design:** [Revision 2](./design-revision-2.html), pages 2, 15, 22, 23, 26 (08B) and 28 (10A, 10B). **The list to tick:** [01-checklist.md](./01-checklist.md), 02.5, 02.9, 15.2 to 15.6, 22, 23.5, 26.2 and 28.1. **What came before:** [02-pilot-contract.md](./02-pilot-contract.md), whose rules (section 2) hold here too, [05-negotiation-contract.md](./05-negotiation-contract.md) and [07-items-contract.md](./07-items-contract.md).
**Server code:** `backend/config/dealLearning.js`, `backend/services/deals/learn/`, `backend/services/deals/measure.js`, `backend/routes/dealLearning.js`.

## Changes

Anything that changes after December 25, 2026 is listed here with its date and reason. Fields are added, not renamed.

- **December 25, 2026:** a weekend plan's row on Taken care of has no `progress`. Its headline and count stood in place of the plan's own line, "$205 of $300 booked. One job to review." (section 9).

## 1. In short, and the switch

- After something is finished, a person may be asked **"Would you choose this again?"**.
- When two or more of their own choices agree, Pantopus may **suggest** a preference. Only their tap on **Remember** keeps it, in "What Pantopus remembers".
- A preference **breaks a tie or fills in a form, and nothing else.** What they say for this search wins. It never allows a payment, a yes, sharing or a higher limit, and never reaches the other side. Negotiating doesn't read it.
- **"Repeat this"** starts the same search again each week or month, inside caps. **"Plan my weekend"** suggests jobs that don't overlap, towards a target after costs. Neither buys, books or bids.

| Switch | Opens | Needs |
|---|---|---|
| `deal_learning` | Everything on this page | `deal_agent`, `taken_care_of`, and `gig_scope` (work) or `deal_items` with `marketplace` (things) |

Read it like the others (contract 02, section 1). **Off:** the addresses below answer `404` with `LEARNING_OFF`, and no answer has a field of this page. What was remembered stays in the list and can be forgotten, unused. Something that repeats waits for a new look; what it had started stands by itself on Taken care of, to be stopped there.

All answers are the person's own, `private, no-store`. Never put any of it in analytics, a log, a notification or a link. Add `?device_time_zone=` where you have one.

## 2. What may be read: `GET /api/ai/learning`

```json
{ "title": "What I can learn from", "promise": "Choose what I can use for this search. I’ll show you any preference before I save it.", "never": "For this I never read your chats, …",
  "sources": [ { "id": "past_deals", "title": "What you bought, sold and got done", "line": "What kind of thing or work it was, …", "range": "The last 12 months, finished ones only", "on": false, "since_line": null } ],
  "suggestion": null, "preferences": [ { "memory_id": "…", "id": "item_way:large:delivery", "title": "Delivery for large items", "state": "in_use", "state_line": "When two cost the same, …", "link": "pantopus://settings/memory/…" } ],
  "declined": [ { "id": "…", "title": "Delivery for large items", "label": "Ask me again" } ] }
```

- Three sources: `past_deals`, `searches`, `saves`. **Each is off at first and has a toggle of its own.** Show `title`, `line` and `range` beside it. Never one toggle for all.
- `PUT /api/ai/learning/sources/{id}` with `{ "on": true | false }` answers the page again, with `held` and `touched` when one was turned off (section 7).
- "Ask me again" is `POST /api/ai/learning/ask-again` with `{ id }`.
- The page opens from "What Pantopus remembers", as a row above the list: **"What I can learn from"**.

## 3. "Would you choose this again?"

On `GET /api/ai/taken-care-of`, for people with the switch: `learning: { again, suggestion, week }`, each of them or `null`.

```json
"again": { "type": "offer", "id": "…", "role": "buyer", "title": "Would you choose this again?", "about": "Standing desk · Bought Thursday", "line": "Only you see your answer. It isn’t a review.",
  "answers": [ { "answer": "yes", "label": "Yes" }, { "answer": "no", "label": "No" } ], "reasons_title": { "yes": "What was good about it?", "no": "What wasn’t right?" },
  "reasons": { "yes": [ … ], "no": [ { "id": "timing", "label": "The timing" }, { "id": "handoff", "label": "Pickup or delivery" } ] }, "problem": { "label": "Something went wrong?", "link": "pantopus://listings/…" }, "answer": null, "repeat": null }
```

- One at a time, for a week after it was finished. **No answer means nothing**: no reminder, no "Skip" that is counted. Leaving the page is fine.
- A tap on Yes or No shows its reasons, all optional, and sends `POST /api/ai/learning/again` with `{ type, id, answer, reasons: ["timing"] }`. The answer is the same object with `answer` filled in. `GET …/again?type=&id=` reads one, `DELETE …/again?type=&id=` takes the answer back (`204`).
- `problem` is a quiet link of its own, never a reason: a dispute goes its own way. Something refunded or disputed isn't asked about.
- **One that was answered stays for the rest of that day**, with its `answer`, so that a reason or "Take my answer back" can still be reached on the next visit. The next question comes the day after.
- After a yes `repeat` may be `{ label: "Repeat this", role, terms, repeat, link }`: a button that opens the sheet of section 8 with these. It starts nothing.
- `404 NOTHING_TO_ANSWER`: it isn't theirs, or can't be asked about any more. Take the card away.

## 4. A suggestion

```json
"suggestion": { "id": "item_way:large:delivery", "title": "You chose delivery twice. Prefer delivery for large items?", "preference": "Delivery for large items", "does": "When two cost the same, I put the one with delivery first.",
  "source_line": "From two furniture purchases, December 5 to December 22.", "sources": [ { "source": "past_deals", "type": "offer", "date": "December 22" } ], "note": "Only you see this. It never lets me pay, agree or go over a limit.",
  "actions": [ { "answer": "remember", "label": "Remember" }, { "answer": "once", "label": "Just this time" }, { "answer": "no", "label": "No thanks" } ], "seen": "…" }
```

- **Show all of it before the buttons**: the question, where it comes from with its dates, what it would do, the note. The three buttons look alike: none is chosen or filled.
- It stands in one of four places, whichever the person is on: Taken care of, the page of section 2, the sheet it is about (`suggestion` in a preview, section 6), and the rows of a task (`suggestion` in `/api/gigs/requirements`). Never in a notification, and never over what they are doing.
- `POST /api/ai/learning/suggestion` with `{ id, seen, answer }`. `201` with `memory_id` once it is remembered, `200` for the others and for a repeat. **`seen` goes back as it came**: `409 SUGGESTION_CHANGED` means it says something else by now; read it again. `409 MEMORY_FULL`: show `error`.
- **"Just this time"** keeps nothing. On a sheet, set the field by hand as well: `prefer: "delivery"`, `prefer_time: "morning"`, the category or the row it named. It is asked again only after two newer choices.
- **"No thanks"** is final, until they tap "Ask me again".

| `id` begins with | For | What it does |
|---|---|---|
| `item_way` | A buyer's large or small items: delivery or pickup | Decides between two that cost the same |
| `task_time` | A poster's part of the day | Decides between two bids that cost the same |
| `task_includes` | A poster's rows for one kind of work | Ticks the row on the next task |
| `job_kind` | A helper's kinds of work | Fills in "Categories" |
| `sale_loading` | A seller's large items: who loads | Fills in "Loading" |

An `id` you don't know is drawn like any other. Nothing about work with children is ever suggested.

## 5. What Pantopus remembers, and 08B

`GET /api/ai/memory?opens=preference` lists preferences with everything else: `kind: "preference"` and `preference: { id, title, state, state_line }`. Without `opens` they come as `kind: "fact"`, so that installed apps show and forget them; changing the words there is refused with a sentence.

**08B** is `GET /api/ai/learning/preferences/{memory_id}`, link `pantopus://settings/memory/{memory_id}`:

| Field | What it is |
|---|---|
| `title`, `fact` | "Delivery for large items" · "You prefer delivery for large items." |
| `why` | `{ title: "Why I used this", line }`: "You approved this preference after two furniture purchases. When two cost the same, I put the one with delivery first." |
| `remembered_line` | "You tapped Remember on December 18." |
| `used_in` | `{ title: "Used in one search", rows: [{ deal_id, title: "Dining table", line: "Delivery is preferred. Pickup is also allowed.", state, after, link }] }`. `after: "pauses"`: forgetting would stop this one until it is read again |
| `forget` | `{ title: "If you forget this", line, note: "This won’t change an existing deal." }`. The line says how many go on and how many wait |
| `edit` | `{ title, choices: [{ value, label, chosen }] }` or `null`: a kind of work or a ticked row is forgotten, not changed |
| `actions` | `forget` ("Forget preference"), `edit` ("Edit preference"), and `keep` ("Keep using it") for one that is put aside |

The checklist's "See searches using this" is `used_in`, on this page.

## 6. Where one counts

**In a preview** (`POST /api/ai/deals/preview`) people with the switch get two more fields: `uses` and `suggestion`. `uses` is `[{ memory_id, field, title, line, link }]`: show each beside its field, with its `line` and a way to 08B. The fields in `terms`:

| Role | Field | Meaning |
|---|---|---|
| buyer | `prefer`: `delivery`, `pickup`, `null` | Only while `handoff` is `either`. "Pickup only" is pickup only |
| poster | `prefer_time`: `morning`, `afternoon`, `evening`, `null` | Only while the task's own hours leave a choice |
| helper, seller | `categories`, `loading` | Filled in only when they are left out |
| all | `learned` | Which fields came from a preference. **Send `terms` back as you got them**, changing only what the person changed |

- **Leave a field out the first time**: that is where a preference may stand in. `null` means "none" and stays none.
- The summary has a row "At the same price · Delivery first". It is part of what they confirm.
- A search that runs takes up a new preference only when it is read again.
- Where one decided, the reason says so: "Another one costs the same. You prefer delivery, so I put this one first." Nothing is said where it made no difference. It never comes before a lower price, an earlier end that was asked for, or a must, nor before what somebody said a delivery or today is worth to them (`worth_delivery_cents`, contract 07, section 7): that is their own word, in dollars. "Repeat this" takes both along, and `ask` as contract 07 has it.

**On a task's rows** (`GET` and `POST /api/gigs/requirements`): `items[].from_memory` is `{ memory_id, line, link }` for a row it ticked, else `null`. Words in the task that decline it win ("no need to haul them away").

## 7. Changing, forgetting, turning a source off

- **Forget:** `DELETE /api/ai/memory/{memory_id}?touched=true` answers `{ touched: [{ deal_id, title, state, line, link }] }` (without `touched`: `204`, as today). Show what it touched: "Goes on without it.", "Paused. Review it to start again.". "Forget everything" (`DELETE /api/ai/memory?touched=true`: `{ deleted, touched }`; without `touched` as today) does the same for each, and deletes every answer to "Would you choose this again?", so that none counts for a later suggestion. What was declined stays in the list of section 2, so that nothing is asked again, and the sources stay as they were set. Say so before it: "Things you said No thanks to stay on the list, so I don’t ask again."
- **A tie-breaker goes and the search goes on. Something that had filled in a field pauses its instruction** until it is read once more: its row says "You forgot what this was filled in from. Review it to start again.".
- A preview that was open answers `410 CARD_EXPIRED`, or `409 TERMS_CHANGED` with a sentence: preview again. Refresh open pages when the app comes to the front; another device may have forgotten it.
- **Edit:** `PATCH /api/ai/learning/preferences/{memory_id}` with `{ value }` answers the page with `touched`. Searches that break ties by it follow. It is the person's own word from then on, so one that was put aside with its source is used again.
- **A source turned off:** what was learned from it isn't used any more, out of every instruction, as if forgotten. It stays in the list with `state: "held"` ("Not used now: you turned off …"), since only the person deletes it. `POST /api/ai/learning/preferences/{memory_id}/keep` ("Keep using it") makes it their own word. Before the toggle goes off, say: "What came from it isn't used any more. You can keep or forget each one."
- Bids, bookings, purchases, payments and receipts never change.

## 8. "Repeat this"

The one sheet of contracts 02 and 07 with a row more, **"Repeat this"**, off at first. For a buyer, a helper, and a poster (each new task they post themself). Not for a seller, a weekend plan, or a level beyond "Negotiate for me". **While "Repeat this" is on, leave out "Say yes for me" and "Handle everything"**: such a permission is for one search. The server doesn't read one there (`auto` is dropped), and `never` says it.

`POST /api/ai/deals/preview` with `repeat` beside `terms`; a poster's has no `subject`:

```json
{ "role": "buyer", "terms": { "query": "firewood", "limit_cents": 6000 }, "repeat": { "every": "month", "starts": null, "until": null, "most_each": 1, "most": null, "cap_cents": 6000, "quiet": { "from": "21:00", "to": "08:00" } } }
```

| Row | Field | At first |
|---|---|---|
| How often | `every`: `week`, `two_weeks`, `month` | `week` |
| Starts | `starts`, a day | today |
| Ends | `until`, a day, at most 26 weeks away | 12 weeks on |
| At most, each time | `most_each`, 1 to 10 | 1 |
| At most, in all | `most` | none |
| Spend, each time (buyer) · Total for tasks (poster) | `cap_cents` | none |
| Quiet hours | `quiet`, or `null` | 9 PM to 8 AM |
| For (poster) | `categories`, and `windows` as a helper's | none |

- The answer is a preview's, with `repeats: true`. **Show `allowed`, `never` and `ends_line` in full**: "Buy, reserve or pay. Each one needs your own yes" · "Repeats until Thu, Mar 18. It never goes on by itself: I’ll ask you first." A field of the clock in `problems` is `repeat.until` and so on.
- Turning it on is `POST /api/ai/rules` with the card; `rule.kind` is `deal_repeat`. It starts at once, also in quiet hours. After that nothing is looked for, told or answered in them.
- **It starts ordinary deals.** Each has a page, matches, discussions and Needs you as before, with `repeat_id` in its `terms`. Only the row of the one that repeats stands on Taken care of.
- **Its row:** `kind: "deal_repeat"`, with `often` ("Every week, until Mar 18"). Lines: "This week: two fit. One of two bought." · "This week: two items bought. Looks again Fri, Jan 1." · "Quiet until 8 AM." · "You stopped this week’s. Looks again Fri, Jan 1." · "Ended Thu at 11:59 PM. It doesn’t go on by itself.". New controls: `repeat_edit`, `repeat_resume`, `repeat_again` (all open the sheet: preview with `rule_id`, the newest `revision`, and `terms` with its `repeat` from the page). `deal_open`, `deal_pause`, `deal_end` and `delete_rule` work as for any deal.
- **Its page** (`GET /api/ai/deals/{id}`): `repeats: true`, `status_line: "REPEATING"`, `rows` (the clock and caps), `summary` (what each one asks for), `now` (what runs: `{ deal_id, state, link, ends_line }`), `history`, `controls`.
- **Reading it again** keeps its own first day and its counts: send `terms` and its `repeat` back as the page gave them. The caps are counted from what was bought, booked or hired for, whoever tapped, in the period it was agreed in. Changing it, pausing it, deleting one of its searches or searching by hand never starts them again; only a later first day does, or a new end after it was over.
- A cap is shared by all that runs in the period: with $150 for two tasks and $100 for each, the second one may spend $50.
- What was posted or came up while it was paused, off or over is never made up for.
- **On the page of one that it started** stands `repeat: { deal_id, title, line, link }` ("One of “Desk”, every week."). Its `deal_end` asks "Stop this week’s? Another one starts Fri. To end them all, stop the one that repeats.", and once it is over its `line` ends in "The next one starts Fri." Nothing of that while no other one comes.
- One that was started again by hand while the one that repeats is off has a row of its own, and Pause all counts it.
- `now[]` has a `title`: a poster's running tasks by their names.
- One that it started can be changed, paused or stopped on its own page. It stays one of them, and the row says so: "You paused this week’s. Stop it or start it on its own page."
- **The week behind:** `learning.week` on Taken care of, once one has run for a week: `{ title: "Your last seven days", range: "Dec 18–25", rows: [{ title, line, missed: [{ title, line }], link }], decide: [{ title, line, link }] }`. A closed block at the end of "Done today"; `decide` first when it isn't empty. No notification, no badge.
- A paused one that something remembered had filled in reads "You forgot what this was filled in from. Review it to start again.", or "You turned off what this was filled in from. …".
- `409 DEAL_EXISTS` (`rule_id`): the same one repeats already. `409 DEAL_LIMIT`: one that repeats counts as one of the five. `400 CANT_REPEAT`.
- **Private matches** (contract 08): what was agreed on privately counts towards the caps like a public purchase, also while their switch is off. Nothing is learned from one: it is never asked about in section 3 and never makes a suggestion.

## 9. "Plan my weekend"

**10A.** `role: "helper"` with `plan` in `terms`: `{ weekend_of: "2027-01-02" | null, target_cents, most_jobs }`, beside a helper's own fields. `windows` left out are Saturday 9 to 5 and Sunday 9 to 3; only those two days count. `weekend_of` left out is the next one with hours left. The button is **"Build my weekend"**, the other "Change preferences". The summary has the design's rows. Under them `ends_line`: "I stop looking when expected net pay from booked work reaches $300."

- Problems: `plan.target_cents` ("Say how much you want to earn after costs."), `plan.weekend_of`, and `level`: a plan asks before each job, so it doesn't negotiate, and its preview has `automatic: { offered: false, why: "A weekend plan asks before each job." }`: show the reason in gray, or leave the row out. `409 DEAL_EXISTS`: one plan for a weekend.

**10B** is the deal's page, `status_line: "PLANNING YOUR WEEKEND"`, with `schedule` (`null` while it is paused or over):

```json
{ "title": "$315 possible · $300 goal",
  "money": [ { "key": "paid", "label": "Paid so far", "value": "$0" }, { "key": "booked", "label": "Booked · estimated net", "value": "$205" }, { "key": "open", "label": "Needs approval", "value": "$110" } ],
  "line": "$95 to go. The $110 job isn’t booked yet.",
  "days": [ { "day": "Saturday", "rows": [ { "state": "booked", "gig_id": "…", "title": "Leaf cleanup", "time_line": "10–11 AM", "line": "Booked · $66 net estimate", "link": "pantopus://gigs/…" } ], "gap_line": "One hour between Saturday jobs. Travel and the 30-minute buffer fit." } ],
  "note": "Estimates count the fee, your travel allowance and supplies. Each job needs your own yes.", "button": { "label": "Review Sunday offer", "link": "pantopus://gigs/…" }, "breakdown": { "title": "Earnings breakdown", "jobs": [ … ] } }
```

- **Never add these up yourself, and never draw one state as another.** `money` can also have `done` (finished, not paid yet) and `waiting` (their bid is with the poster). `state` of a row: `paid`, `done`, `booked`, `waiting`, `suggested`, `problem` (its payment is being sorted out, and counts for nothing). A job booked without an hour counts too and stands in a third group, `day: "No hour yet"`, with `starts_at: null`: nothing is planned around it until the two have agreed on one. A suggested job is drawn open, not filled, and says so to a screen reader.
- "See earnings breakdown" opens `breakdown`. `button` opens the task, where today's bid form or yes is, with its own take-home estimate and warnings for hours that overlap.
- The page changes by itself when something is booked, paid or falls through: read it again when it opens and on return to the front. When a booked job falls through, jobs that fit are in Needs you again, without a notification.
- `matches` has everything that fits, `schedule` the ones suggested together.
- Hours that Pantopus holds in another search, for terms that are settled or a yes that waits, are kept free. They are neither booked nor earned.
- A sale, an offer or money on its way never counts here, and nothing earned here raises any limit.

## 10. Counts

`GET /api/admin/deals/measure?days=30`, for admins: the numbers a trial is judged by (design, page 23). No app shows any of it. Every share is `{ count, of, percent }`. A middle value (`{ of, median }`) comes only from five on. No name and no limit is in it, and nothing is called a saving.

| Field | What it says |
|---|---|
| `roles.{poster, helper, buyer, seller}` | How many instructions found something, came to terms and were finished, each as a part of the step before; what went wrong, by cancelled, refunded and disputed; `minutes_to_terms` from the start; `minutes_to_decide` from the first bid or offer to the yes (poster and seller); `received_cents`, what helpers and sellers were left with |
| `without_an_instruction.{tasks, items}` | The same for people who did it by hand, in the same categories: this is what to compare with, and where the targets of a wider release come from |
| `discussions` | How many Pantopus took part in; settled, and of those `went_on` to be booked or sold; passed, and by whom; taken over; turns |
| `by_itself` | What it promised alone: `yes_to_jobs`, `yes_to_offers`, `reserved_tasks`, each on its own |
| `model` | Calls and tokens, `calls_per_finished`, and what was finished without one. No part of a deal asks a model today, so this is zero |
| `learning` | What was remembered, declined and forgotten, and what repeats |
| **`must_be_zero`** | `acted_while_off`: Pantopus did something although the instruction or everything was paused. `over_a_limit`: an offer, a yes, a reservation or a number of jobs beyond what its owner allowed. `two_winners`: two booked for one task, or one thing sold twice. **Anything but zero stops the trial at once** (page 23). `null`: it couldn't be looked at, which isn't zero |

- The limits are compared inside the database (`deal_breaches`), which answers with counts alone. An offer is only compared with the instruction it was made from: one that was changed since says nothing.
- **What it can't say** is in `not_measured`:
  - **It would need people's consent:** taps, how long somebody reads before deciding, which reasons they open, and where they give up in a sheet. Only an app sees that, and it would have to send it.
  - **It would need a note that isn't kept:** whether the one Pantopus recommended was the one they took.
  - **No count can see it:** something private that was told to the wrong person.
  - An instruction about a private match, or a search that came to terms on one, is left out.

## 11. Links, and words the apps hold themselves

`pantopus://settings/memory/{memory_id}` (08B) · `pantopus://settings/memory/learning` (section 2) · `pantopus://deals/new?role=buyer&repeat=1` · `pantopus://deals/new?role=helper&plan=weekend` · `pantopus://deals/{id}`. On the web the same under `/app/settings/memory/…` and `/app/deals/…`. Private: `noindex`, never in a sitemap, `404` for anyone else.

| Where | Words |
|---|---|
| A toggle that didn't save | I couldn’t confirm that. Nothing changed yet. |
| Forgetting that wasn't confirmed | I couldn’t confirm that. Check What Pantopus remembers. |
| After Remember | Remembered. You can change or forget it any time. |
| After No thanks | Okay. I won’t ask again. |

## 12. Screens to draw beside 08B, 10A and 10B

Drawn in [16-learning-screens.html](./16-learning-screens.html): 1 is 65, 2 is 66, 3 is 67 and 68, 4 is 69 and 70C, 5 is 70, 6 is 71, 7 is 72 and 73, 8 is 74 and 75, 9 is 76, with the addresses on the website.

1. "What I can learn from": three toggles, the suggestion, what was declined.
2. The question after something is finished, with its reasons, as a card on Taken care of.
3. The suggestion as a card, and the same inside a sheet.
4. "Repeat this" on the sheet: the row, its fields, the permission in full.
5. The page of something that repeats, and its row in each state.
6. "Your last seven days".
7. 08B for one that is put aside, and after forgetting: what it touched.
8. 10B with a bid that waits, a job that fell through, the goal reached, and nothing that fits.
9. 10B on iPad and the open Duo: the days left, the job right.

## 13. What can be built now, and the checks

Everything here is on the server, off. Before a pull request is called done, with two people:

1. Page 22's example: two purchases with delivery, the suggestion, Remember; the next search in one tap less; one that says pickup only; a cheaper one that misses the day.
2. The same search before saving, and after forgetting **on another device**: the same list as at the start.
3. A source turned off, "Keep using it", "Forget everything".
4. A weekly search: a purchase, the cap, the next week, Pause all, Resume, its end.
5. The weekend of 10A: book Saturday, cancel it, reach the goal.
6. The other person's answers never show a preference, a target or a repeat.
7. The switch off with all of this under way.
8. The largest text, a screen reader's order, dark mode, offline, web at 1280 and 390, iPad, the open Duo.

## 14. Still to do on the server

- **Who said it first** (agreed with the lead, December 25, 2026). Autopilot's foundation gives `AgentMemoryItem` a column `provenance`. Once it is in this branch, one small pull request sets it for preferences: `suggested` when they tapped Remember, `confirmed` after "Edit preference" or "Keep using it". The mark `own` inside `structured`, which says the same today, goes with it. Until then the column's own default would call every preference `confirmed`. Nothing changes for the apps, and there is nothing to move over: the switch has never been on.

## 15. What is stored, and what was seen

No new table and no new column. One step (`20261229000210_deal_learning.sql`) widens two lists of allowed values and adds the switch `deal_learning`, off.

| Where | What | Until when |
|---|---|---|
| `AgentMemoryItem`, kind `preference` | One remembered preference: which one, in our own words after what ("two furniture purchases"), which sources, whether it is put aside. No item, person, price or place | Until its owner forgets it, or the account goes |
| `AgentRequest`, kind `deal_learning`, one for each person | Which sources are on and since when; "No thanks", "Just this time" and "forgotten" for a preference | With the account |
| `AgentRequest`, kind `deal_again` | An answer to "Would you choose this again?": yes or no, and reasons from a list | A year |
| `AgentRule`, kind `deal_repeat` | The clock, the end, the caps and the terms of something that repeats. What it starts are rows of kind `deal` | Until it is deleted; a month in Off after its end |
| `AgentRule`, kind `deal`, `config` | `learned` (which fields came from which preference), `prefer`, `prefer_time`, `plan`, `repeat_id`, `period`, `quiet` | With the deal |

Suggestions, schedules, counts and the week behind are worked out when somebody looks and stored nowhere.

| Case | Expected | Seen |
|---|---|---|
| Page 22: two purchases with delivery | A suggestion; nothing used before Remember | As expected |
| Pickup only is asked for next | Pickup; the preference stays | As expected |
| A lower price that misses the day | Out, and said why | "The $90 table can’t be there in time." |
| Forgotten on another device, a search running and a preview open | The search goes on without it, the preview is over, and the same search gives the list it gave at first | The same list, item for item |
| Turned on and forgotten in the same moment, twelve times | Never an instruction that rests on it | None |
| Two taps on Remember | One preference | One `201`, one `200` |
| $230 of $400 spent, then the terms are changed | $170 left | $170 |
| Paused while the job starts the next one, ten times | Nothing runs on | Nothing |
| The end is reached | It stops, and stays stopped | Stopped, also weeks later |
| The switch goes off in the middle, and on again | Nothing starts, nothing is made up for | As expected |
| Page 28, to the dollar | $315 possible, $205 booked, $110 to approve, $95 to go | The same |
| 2,000 made-up weekends | No overlap, no job outside the hours | None among 3,011 jobs |
| The switch off | Today's answers | 19 pages compared before and after: the same |

A fresh review read the whole of it afterwards and found fifteen faults, one more came from odd data and one from repairing them; all are repaired and each was played: a forgotten tie-breaker that an open sheet sent back counted as the person's own word; reading a repeating search again started its caps over; tasks posted while it was paused were picked up later; one that was stopped and deleted started again; a poster's cap didn't hold across tasks; a job booked without an hour was missing from the weekend; an older payment that was let go made a good job look disputed; a repeating search for things forgot its must-haves.

**Not part of it:** a hosted database, real payments, phone notifications, many people at once, and the apps.
