# Friends, plans and a table: telling the group, a friend's page, and asking a café on Pantopus

**For:** the sessions that build part 4 of section 9 in [the build plan](./09-build-plan-first-part.md).
**Status:** agreed on December 24, 2026, with the defaults of section 13. The server is built, behind switches that are off everywhere. [What the next parts need](./13-what-the-next-parts-need.md) says what was left out and why.
**The screens:** tell, link-friend, ask-cafe, cafe, cafe-table and table-lost in the drawings (08), under sections 5 and 10 of 07.

## Changes

Anything that changes after this page is agreed is listed here with its date and reason. Fields are added, not renamed.

- **December 25, after the last check of the phones: what the café reads after its no** (`note`, below). "Maya was told that you can't": she has a notice waiting, and may not have seen it. The apps had "Maya knows you can't" themselves.
- **December 25, after the second round of the phones' check:**
  - **A table that doesn't fit its plan any more stands in Needs you,** held or set, until it is dealt with (6.8). New: the type `table_unfit`, the action `table_keep`, and `POST /api/table-requests/{id}/keep`. "Keep it" in the question right after a change (`keep`) has `change` now: send it there too, and nobody is asked twice. Taken care of and the table's own page say the same.
  - **A hold that ended** (6.3) says "The table isn't yours any more." and has "Ask somewhere else" and "Open the plan". An app doesn't show the sentence of a refusal when it is the page's own title.
  - **The sheet is called "Tell the group?"** (4.1), and its line begins with the plan's name. A coffee was called a walk.
- **December 24, after the fresh check of the phones. One field is new, `told`:**
  - **The message names the day** (4.1): "for Saturday at 9:00 AM", never "today" or "tomorrow". Friends read it the next morning. The same holds for a table that fell through, and for the message Ask Pantopus prepares. What only the host reads may go on saying "tomorrow".
  - **Once the host has told them,** the sheet and the row say so: **`told`** (4.1, 4.3). A forecast that is new and worse starts afresh: another kind of weather, or rain from 70%, or wind from 35 mph.
  - **`client_message_id` stays the same** until that message has arrived (4.1). Somebody who couldn't tell whether it was sent, and opens the sheet again, sends it once. What is sent from the card that comes with the suggestion counts as told too; its number is its own.
  - **One row for one plan** on Taken care of ([contract 10](./10-first-part-contract.md), 4.2), and `weather` for its picture.
  - **For the café:** "Dana already answered: we can't." It said "you can't".
- **December 24, before building it, with the session that builds the website:**
  - **`plan_tell` in `opens`** (4.2). Today's item for the weather opens the assistant, which the website can't.
  - **Shapes that were open:** the actions `plan_tell_open` and `plan_change`, a plan nobody has joined, the message's id (section 4), the person's own routes (6.3) and the café's list (6.4).
- **December 24, while building it:**
  - **Every button is in `actions`, with its kind:** for the person `table_ask`, `table_take`, `table_let_go`, `table_withdraw` and `table_elsewhere` (with `plan_id`, `at` and `people`, to ask another café the same); for the café `table_hold`, `table_other_time`, `table_no`, `table_take_back` and `table_stop`, each with the `answer` it sends.
  - **Answers are `{ "request": … }`,** and a refusal with `REQUEST_MOVED_ON` carries it too. The errors of `/tell` have the shape every plan route has: `{ "error": code, "message": sentence }`.
  - **An offered time** comes as `offered_at`. After "Take it" on it, `plan_change` is there only while the plan still says the old time.
  - **After the host moves or cancels a plan** that has a table, the answer of that request carries `table_question` (6.3).
  - **Business Home** reads `table_requests` from the dashboard: `{ "count", "line", "request_id" }`, missing while nobody waits.
  - **"Stop getting requests like this"** is `table_requests_off` in the ordering settings. The key is there once somebody has used it.
  - **When it looks dry after all,** the sheet's `text` says so. At 30% to 50%, and when the forecast can't be read, `text` is empty and the words are the host's.
  - **`still_coming.table_line`** is the line about a table, or `null`.
- **December 24, after a review of the server:**
  - **`plan_tell_open` for a lost table carries `request_id`.** Send it on: `GET /api/plans/{id}/tell?about=table&request_id=…`. Without it the last one lost is meant.
  - **A lost table leaves Needs you** once the plan meets somewhere else or another café holds a table for it. For a plan that never met at that café, the second button is "Ask somewhere else" (6.5).
  - **`table_question` comes only after a change of the time or the place,** and names the time the café holds, also when that is another one than was asked for.
  - **All times of a table are by the café's clock,** on every page. An end at midnight is a quarter of an hour earlier, so that it reads as the right day.
  - **The hours after midnight** belong to the day they began on, for holidays too.
  - **A café with several places:** the line names the one that was asked.
  - **A café that leaves Pantopus** gives up its tables: the person is told, as when it takes one back.
  - **"We can't hold it any more"** is gone once the time of the table has come.
  - **A friend's page says the date too** when the plan is a week or more away: "Maya changed the walk on Saturday, March 27".
  - **Someone who isn't on the café's team** gets `403`, as everywhere in Business Mode (6.6).
- **December 24, for "Ask for a table" on a café's page:** `GET /api/table-requests/places?business_id=…`, signed in and never cached, answers `{ "places": [{ "id", "name", "time_zone" }] }`: the café's places this person could ask in principle (6.1). It is empty when there is none: not a place to eat, no page, requests turned off, blocked either way, their own business, or no hours known. It doesn't say which. `404 TABLE_REQUESTS_OFF` with the switch off. Whether somebody may ask is never on the public page, which is partly cached. A time somebody types is read by the place's `time_zone`.
- **December 24, after holding this page against the server.** What was missing is built:
  - **A lost table** has its second button in Needs you too, also "Ask somewhere else". It leaves once the host has written to the group since (section 7).
  - **Tables at several cafés for one plan:** after a change of the plan, `table_question` is about the one a café keeps first, and has `next`: the same again for the next one, or `null`.
  - **"Answer by Thursday at 5:00 PM"** for a café says the time.
  - **The worst first** (4.1): heat, bad air and wind from 35 mph, then rain from 70%, then the rest.
  - **A place to eat** is one that says so in any of its categories.
  - **90 days** count from the day of the table.
  - **At night** a café's team hears without a sound, in each person's own quiet hours and only while the café is closed.
- **December 24, what the server does that this page didn't say:**
  - **For the café** the request is `null` once there is nothing left for it to see: after its own no, after "Stop", and when the person took it back. After its no and after "Stop" the answer has `note` beside it, "Maya was told that you can't": show it on the card until the page is left. So `409 REQUEST_MOVED_ON` can come with `request: null`: read the list again.
  - **`location_id`** left out for a café with several places means its main one. The sheet names it.
  - **The reminder an hour before a hold ends** comes only for a hold of more than two hours.
  - **5 requests a day** are 5 in any 24 hours.
  - **Too soon, two days or more ahead,** says why: "Alder Cup is closed until shortly before that, so nobody could answer in time. Try calling them."
  - **An offered time** is at least an hour away and not the one that was asked for. It isn't checked against the café's hours: the café knows better.
  - **`table_request` moves to step 1** in its last three hours, like everything with an end.
  - **A change of 30 minutes or less** shows on a friend's page without "Still coming?".
  - **A lost table can be told** also with `plan_messages` off.
  - **More answers:** `400 INVALID_REQUEST` and `404 NOT_FOUND` from `/tell`, and `503 business_check_unavailable` from the café's routes. `client_request_id` is a UUID.
  - **A block after asking** changes nothing about a request that is open: the café answers it, and the person can take it back. A new one can't be asked.
- **December 24, after the fresh check.** Agreed, and being built on the server. **Three things are new for the apps:** `moved` and `table_ask_again` on a request (6.3), `table_row` on a plan (6.7), and `away_row` on Taken care of ([contract 16](./16-home-while-away-contract.md), section 4). The rest is other words from the server, which the apps show as they come:
  - **"Take it" never stands without the day and time of the table.** Needs you (section 7) says "Saturday at 9:00 AM, for 7" and then "Answer by Friday at noon". An app shows both lines wherever it shows the buttons.
  - **A hold that ran out** isn't "You let the table go": the page says "The hold ended Friday at noon", and the café reads "Maya didn't answer in time". One notice in the app, without a push.
  - **Somebody was faster** says what is so: "Alder Cup just said yes and is holding the table. Let it go?" comes as `confirm` with `409 REQUEST_MOVED_ON` (6.6). For the café's second colleague: "Robin already answered: you're holding it."
  - **After the time of the table** nothing can be given back: no button, and the server refuses.
  - **Where the café's clock differs from the person's** at that moment, their page says the weekday and the date instead of today and tomorrow, and "their time" behind the hour: "Thursday, March 4 at 9:00 PM their time". The person's clock is the one Today goes by: their own, or where that isn't known, the one the app sends as `device_time_zone`.
  - **A number for the whole day is said for the day:** "70% chance of rain on Saturday", with the hour only when it is the hour's own number.
  - **The rain item leaves Needs you** once the host has written to the group since the forecast came. It comes back when something new and worse is forecast.
  - **"Ask somewhere else"** is there only where cafés can be found and asked: with `table_requests` and the launch key `business_directory` on.
  - **A day that is over** gets its own sentence: "That time has passed."
  - **The end is said once.** `nothing_line` for the café is "If you do nothing, the request ends then." Two different Saturdays on one sheet both have their dates. `hold_until_line` begins with a small letter: "today at 1:00 PM".
  - **The friend's question** (section 5) says first what changed, and each thing once: `title` "Maya changed the time: Sunday at 9:00 AM", `line` "Meet at Mill Café then?". For the place: "Maya changed the place: Mill Café" · "Meet there on Sunday at 9:00 AM?". What it was before isn't kept anywhere, so it can't say "not Saturday".
  - **Only asked, not held yet:** `table_question` is "Take the request back too?" with "Take it back".
  - **Telling the group while a café holds a table:** `nothing_line` goes on: "Alder Cup holds the table until Friday at noon." or "Your table at Alder Cup stays set."

---

## 1. What we can do today, and what we can't

Read from the code in `dev` on December 24, 2026.

### What there is

| What | How it works today | Use it? |
|---|---|---|
| **The rain check** | For walks, games and outdoor plans a person hosts, every few minutes during the last 48 hours. Rain or snow at a 50% chance or more, strong wind, heat, and bad air. The host gets a suggestion with a ready message and, when there is one, a drier time. **At most one in each of three stretches:** 48 to 24 hours before, 24 to 3, and the last 3. Rain is named once, and not again. Only for hosts who turned Suggestions on, and at most two suggestions a day of any kind. | **Yes** |
| **The plan's chat** | The host and everyone who is in with an account. It opens with the first person who is in. | **Yes** |
| **Changing a plan** | Everyone in with an account is told in fixed words and asked "Still coming?" | **As it is** |
| **Friends without an account** | They answer on a web page, behind the switch `plans_guest_answers`, which is off. After a change the page says "Maya changed the place." and asks nothing. One email about the first change. | **Yes,** with a question added |
| **Asking a business** | Only for a quote, in a chat. | **Not for tables:** in a chat the shop sees the person's full name and photo. |
| **A table held by a business** | **Not there** | Section 6 |

### What is drawn and has no source

| Drawn | Why not | Instead |
|---|---|---|
| "It looks like rain. Meet at Mill Café at 9:00 instead?", ready to send | Pantopus doesn't know which place the host would like | The message says what the forecast says. The host adds the rest, or changes the plan. |
| "Checking the rain again Friday at 8" | There is no such appointment, and after a first warning rain isn't mentioned again | The row says what the forecast is now (4.3) |
| "Goes to 6 people in your walk chat" | True only for people with an account | Names and number from the chat itself, and a second line for those it doesn't reach |
| "Sent to 5 of 6 people. It didn't go to Jordan." | A chat message is there for everyone in the chat, or for nobody. Whether each phone showed it isn't known. | Not built |
| "Friday golf, under $60" | No source of tee times | Not in this part |
| A neighbor's link that takes an answer | A link can only show something. It needs a new table. | Not in this part. Someone who is connected can be asked in the chat with "Ask for help", as today. |
| The page for a café that isn't on Pantopus | It is never contacted | Not built, in any part |

---

## 2. The rules

1. **Nothing is sent before a tap,** with the exact words on the screen, and who gets them.
2. **Who is not reached is said too.**
3. **Nobody's silence is taken for a no.** Someone who doesn't answer a change stays in, as today. The host sees who hasn't answered.
4. **A message to someone else never says where the host is, when they are home, or why they ask.** The forecast is a reason everyone may know.
5. **"Held" only when the business has pressed a button that says so, with an end.** Until then: "Waiting for Alder Cup".
6. **The café sees a first name, how many people, the day and the time.** Not the plan, not who comes, not a photo, not a phone number.
7. **Asking is free and binds nobody.** After the café's yes, the host decides.
8. **Only businesses on Pantopus,** and never one that said it doesn't want to be asked.

---

## 3. The switches

Two rows in `FeatureFlag`, both off everywhere:

| Switch | What it opens | Off means |
|---|---|---|
| `plan_messages` | Sections 4 and 5 | The suggestion about rain and a friend's page are as today |
| `table_requests` | Section 6 | Nobody can ask: `404 TABLE_REQUESTS_OFF` |

A friend's page also needs `plans_guest_answers`. The part belongs to the simpler Today, so what it adds to Needs you and Taken care of also needs `taken_care_of`.

**A switch asks for the person, never for the café.** While `table_requests` is on for a few chosen people, any café they ask can see and answer.

**Off stops only what is new.** A request, a held table and a table that is set stay visible to both sides and can be answered, taken, let go and taken back until they are over.

---

## 4. Telling the group

### 4.1 The sheet

`GET /api/plans/{id}/tell?about=weather`, for the host. `about` is `weather` or `table` (section 6.5).

| Field | Example |
|---|---|
| `title` | "Tell the group?" |
| `line` | The plan's own name first: "Saturday walk · 70% chance of rain on Saturday at 9:00 AM" · two of them when two things are likely: "Saturday walk · 60% chance of rain on Saturday at 9:00 AM · Up to 98°F on Saturday" · about a table: "Coffee at the pier · Alder Cup can't hold your table" |
| `told` | `{ "at", "line": "You told them at 10:38 PM" }`, or "You told them yesterday at 10:38 PM"; `null` when they haven't been told of this weather, or of this table. When nothing looks likely just now, or the forecast can't be read, whatever they told of this date's weather counts. **Not `null`: show `line` first, above everything else.** `title` then says "Tell the group again?" |
| `text` | "Heads up: the forecast shows a 70% chance of rain for Saturday at 9:00 AM. I'll post here if we move it." It always names the day. The host can change every word. |
| `goes_to` | `{ "count": 6, "line": "Goes to 6 people in the plan's chat", "names": "Dana, Jordan, Lee, Marcus, Priya and Sam" }` |
| `not_reached` | `{ "line": "Not to Chris, who answered without an account. Their page shows changes to the plan." }` or `null` |
| `nothing_line` | "If you do nothing, no one is told and the plan stays as it is." Once they have been told: "If you do nothing, nothing more is sent." |
| `better_time` | `{ "line": "Dry on Sunday at 9:00 AM", "starts_at" }` or `null` |
| `actions` | Below |

| Button | What the app does |
|---|---|
| **"Send to 6 people"** (`plan_tell`, with `room_id` and `client_message_id`) | Sends the host's text as an ordinary chat message, `POST /api/chat/messages`, with that id. A second tap sends nothing twice. |
| **"Edit the message"** | Makes the text a field, up to 2,000 letters |
| **"Change the plan"** (`plan_change`, with `plan_id` and `starts_at`, the better time or `null`) | Opens the plan's own change screen, filled with that time if there is one. With `place: true` in its place, it opens at the list of places (6.5). Saving tells everyone and asks "Still coming?", as today. It also emails friends without an account who left an address, once for each plan, as today. |

- `goes_to` is counted from the chat, without the host. Today's card in Ask Pantopus counts the host and friends without an account too, so its number is too high. It gets the same count.
- **No chat yet, or nobody in it:** `goes_to` is `{ "count": 0, "line": "Nobody is in yet, so there is no one to tell.", "names": null }`, and there is no `plan_tell`.
- **`client_message_id`** is a UUID. It stays the same each time the sheet is read, as long as it is about the same weather or table, until a message with it has arrived; then `told` is there, and the next sheet has a new one. So always take it from the newest answer, and never make one up. Trying again sends the same id.
- **Send `device_time_zone`,** as everywhere: `told` is said by the host's own clock. Without it, and when Pantopus knows no place of theirs, by the plan's.
- **`409 CHAT_CLOSED`:** the plan is over or canceled.

### 4.2 From Needs you

`plan_weather` is there already, and opens the assistant. **For an app that sends `plan_tell` in `opens`,** with the switch on, its link is `pantopus://plans/{id}` and its actions are

- `{ "kind": "plan_tell_open", "label": "Tell the group", "style": "filled", "plan_id", "about": "weather" }`, which opens the sheet of 4.1
- `open`, "Open the plan"

For every other app the item stays exactly as it is.

### 4.3 The row on Taken care of

One more `kind`, `plan_weather`, for each plan the check really runs for:

| Field | Words |
|---|---|
| `title` | "Saturday walk" |
| `line` | Earlier than two days before: "We start checking the forecast Thursday at 9:00 AM". From then on, what it says now, the worst first: "Wind up to 28 mph on Saturday at 9:00 AM" · "Up to 97°F on Saturday" · "The air is unhealthy right now" · "70% chance of rain on Saturday at 9:00 AM", with the number from 30% up · below that: "It looks dry for Saturday at 9:00 AM" |
| | **Once the host has told them of this weather:** "You told them at 10:38 PM" |
| `weather` | `dry`, `likely` or `null`, for the picture (contract 10, section 4) |
| `detail.sentence` | First what it says now, when there is a forecast: "70% chance of rain tomorrow at 9:00 AM." and, when they were told, "You told them at 10:38 PM." Then: "Pantopus watches the forecast during the last two days before your plan. If rain, wind or heat looks likely, it suggests what you could do." |
| `controls` | "Open the plan", and "Tell the group" when something looks likely and they haven't been told of it: `plan_tell_open` with `plan_id` and `about`; its `id` is the plan's |

The page reads the forecast itself when it is opened, from the copy the check keeps. So what it says is true also when no suggestion went out. When the forecast can't be read: "We couldn't check the forecast just now."

- Only plans the person hosts that start within seven days.
- **A weekly or repeating plan has no `plan_weather` row:** all of this is on its own row (contract 10, 4.2).
- Not there when Suggestions is off, or when they asked for fewer like this. Pantopus isn't checking then.
- **Pause all stops these checks too,** because the page lists them. The words for a pause get "forecast checks for your plans". Other suggestions go on, as today.

---

## 5. A friend's page after a change

For someone without an account who is in, `GET /api/public/plans/{id}` gets `still_coming` inside `for_guest`, or `null`:

```json
{
  "title": "Maya changed the time: Saturday at 9:00 AM",
  "line": "Meet at Mill Café then?",
  "place": { "name": "Mill Café", "address": "221 Mill Road" },
  "group_line": "7 of you",
  "table_line": null,
  "yes": "I'll be there",
  "no": "Can't make it",
  "after_no": "Maya will know. You can change your answer until it starts."
}
```

- It is there from the change until they answer. The server knows both times already.
- **The buttons send what the page sends today:** `PATCH /api/public/plans/{id}/answers/mine` with `{ "answer": "in" }` or `{ "answer": "cant" }`.
- **The words name no reason.** "It looks like rain" is there only when the host wrote it in the chat, and the page doesn't show the chat.
- **The table** is mentioned only while one is held or taken **for the plan's own place, day and time:** "Mill Café is holding a table." When the plan moves, or the table is for another time, the line goes.
- **The host's list** shows "Hasn't answered since the change" beside a friend who hasn't, as it does for people with an account.
- **No new email.** One goes out about the first change, as today. Whoever left no address hears nothing until they open the page, and `not_reached` tells the host so.

---

## 6. Asking a café for a table

### 6.1 Which business can be asked

All of these:

- on Pantopus with a published page, and its categories say it serves food or drink;
- **one place of the business,** with its own hours and its own clock. A café with several is asked for one of them, and the sheet names it;
- its hours say it is open there at that time. Without hours it can't be asked here: its page offers "Call" and "Take me there";
- on a holiday, only if it set its hours for that day;
- it hasn't turned these requests off, and nobody has blocked anybody;
- the table is for 2 to 20 people, 4 hours to 30 days ahead;
- the person has fewer than 3 requests waiting, and none with this business for that day.

### 6.2 Asking

`GET /api/table-requests/preview?business_id=…&location_id=…&at=…&people=7&plan_id=…` gives the sheet and sends nothing. `plan_id` may be left out, and `location_id` where there is only one.

| Field | Example |
|---|---|
| `title` | "Ask Alder Cup for a table?" |
| `line` | "Saturday at 9:00 AM" |
| `sees_line` | "Alder Cup sees your first name and your group's size (7). Nothing else about you or your friends." |
| `answer_line` | "They have until Thursday at 5:00 PM to answer" |
| `then_line` | "Then you decide. Asking is free." |
| `nothing_line` | "If you do nothing, no one is asked." |

"Ask Alder Cup" is `POST /api/table-requests` with the same fields and a `client_request_id`. Pressing twice asks once. The server looks at everything again, and answers `409 CANT_ASK_NOW` when it no longer holds.

**The time to answer:** two days from now, or a day before the table, whichever comes first. For a table less than two days away, half the time that is left. When the café is closed at that time, its closing time before it. **There must be at least an hour of opening time before it.** Otherwise it can't be asked: "It's too soon for a request. Try calling them."

`CANT_ASK_NOW` says which of 6.1 no longer holds, in one sentence the app shows.

### 6.3 How it goes on

| `state` | What happened | The person sees | The café sees |
|---|---|---|---|
| `asked` | | "Waiting for Alder Cup until Thursday at 5:00 PM" · "Take it back" | "A table for 7?" with three buttons |
| `held` | The café pressed "Yes, we'll hold it" | **"Alder Cup is holding a table for 7"** · "Until Friday at noon. Do you want it?" · "Take it" · "Let it go" | "Held for Maya until Friday at noon" · "We can't hold it any more" |
| `other_time` | It offered another time | "Alder Cup offers 10:00 AM instead" · "Until Friday at noon." · "Take it" · "No, thanks" | "You offered 10:00 AM" · "We can't hold it any more" |
| `taken` | The person said yes in time | "Your table is set: Saturday at 9:00 AM" · "I don't need it any more" | "Maya, 7 people, Saturday at 9:00 AM" · "We can't hold it any more" |
| `said_no` | "We can't", or it took an offered time back | "Alder Cup can't this time" · "Ask somewhere else" | Gone |
| `no_answer` | Nobody answered | "Alder Cup didn't answer" · "Ask somewhere else" | "This request has ended" |
| `let_go` | The person said no | "You let the table go" | "Maya doesn't need the table" |
| `let_go`, with `ran_out: true` | They didn't answer until the hold ended | "The hold ended Friday at noon" · "The table isn't yours any more." · "Ask somewhere else" · "Open the plan" (`open`), while its plan goes on | "Maya didn't answer in time" |
| `withdrawn` | The person took the request back before an answer | "Taken back" | Gone |
| `fell_through` | The café took its yes back | **"Alder Cup can't hold your table"** (6.5) | "You let Maya know" |
| `over` | The day has passed | Gone | Gone |

- **Every step happens once.** Two people on the café's team can both press; the first counts, and the second gets `409 REQUEST_MOVED_ON` with the request as it stands.
- **When a hold ends without an answer,** both read it on the request, and the café may give the table away. That is what "until Friday at noon" means. An hour before the end the person gets one notice.
- **After "Take it" on another time** the plan still says 9:00, and so do the friends' pages. So the answer carries "Change the plan to 10:00 AM", which opens the plan's change screen filled in. Until then the friends' page says nothing about a table (section 5).
- **It isn't a contract, and no money moves.** The person's page says so: "This is a promise between you and Alder Cup. Nothing is charged."
- When the plan is moved or canceled while a table waits, is held or is taken, the host is asked: "Let the table go too?" Pantopus doesn't do it by itself, and asks only when the time or the place has changed. The answer of `PATCH /api/plans/{id}` and of `…/cancel` carries `table_question`: `{ "title", "line": "Alder Cup is holding a table for 7, Saturday at 9:00 AM.", "actions" }` with "Let it go" (`table_let_go` or `table_withdraw`, with `request_id`) and "Keep it" (`keep`, with `request_id` and `change`). **"Keep it" is sent too:** `POST /api/table-requests/{request_id}/keep` with `{ "change" }` (6.8). If that fails, the question comes back in Needs you, so nothing is lost. It isn't there when the table still fits the plan.

**When the plan has moved, the table's page says it first.** While a request is `asked`, `held`, `other_time` or `taken`, and its plan goes on at that café at another time than the table's, the request carries `moved`. The same when the plan was canceled or meets somewhere else now. Otherwise `moved` is `null`.

| Field | Example |
|---|---|
| `moved.line` | "Your plan on Saturday is at noon now. This table is for 10:00 AM." With another day: "Your plan is on Sunday at noon now. This table is for Saturday at 10:00 AM." While only asked: "You asked for 10:00 AM." For somebody in another time zone: "… at noon now, their time." Canceled, or somewhere else: "Saturday walk was canceled. Your table is set for Saturday at 10:00 AM." · "Saturday walk is at Crown Park now. Your table is set for Saturday at 10:00 AM." Then `note` is `null`. |
| `moved.note` | "The table at 10:00 AM goes back when you ask." · "The table on Saturday at 10:00 AM goes back when you ask." · "Your request for 10:00 AM goes back when you ask." When the café can't be asked for the new time, the reason instead, and no button: "Alder Cup isn't open then, as far as we know." |

Show `line` above everything else, and `note` right below its button. The buttons in `actions` are then, in this order:

| Kind | Label | |
|---|---|---|
| `table_ask_again`, filled, with `request_id` and `at` | "Ask for noon instead" | Not there when the café can't be asked for that time |
| `table_take`, plain, with `change` | "Take it for 10:00 AM", with the day when the plan is on another | While `held` or `other_time`. Send `{ "change" }` with it when the action has one: they take it although the plan has changed, so nobody asks about that change again (6.8). Without it the table is taken all the same, and Needs you asks once more |
| `table_let_go` or `table_withdraw` | as before | |
| `table_keep`, plain, with `request_id` and `change` | "Keep it" | While `taken`, until they have said so (6.8) |

**`POST /api/table-requests/{id}/ask-again`** with `{ "at", "client_request_id" }`, `at` as the button has it. One tap does both, in one step: the same café is asked for the same group at the new time, and the old table goes back. **When the new request can't be made, the old table stays.** The answer is `{ "request" }`, the new one with a new `id`: open that. Pressing twice asks once, and the same `client_request_id` brings the new request again at any time, also when the old one has ended by then: after a lost answer, send it once more. **Every new tap on another request needs a new number:** one that belongs to another request is refused with `400 INVALID_REQUEST`, and the table stays. The café gets one notice, not two, and reads in the new request's `note` "Instead of the table at 10:00 AM, which is free again."

- `409 CANT_ASK_NOW`: the sentence, and `request`, the old one as it stands. Also when the plan has moved once more.
- `404 TABLE_REQUESTS_OFF`: the switch is off. `moved.note` is `null` then, and there is no button.
- It counts as one of the 5 requests a day. After five, `moved.note` says so and there is no button.
- From an old page of a table that was exchanged already, the answer is the request that took its place, not a second one.
- If it stops halfway, both are there for a moment. The next tap finishes it, and so does the server, within five minutes or so.

**The person's answers:** `POST /api/table-requests/{id}/take`, `/let-go` and `/withdraw` ("Take it back"), without a body (`/take` may have `change`, 6.8). `GET /api/table-requests/{id}` reads one. Each answers with the request as it stands (section 12).

### 6.4 The café's side

In Business Mode. For people on the team with `orders.manage` or `bookings.manage`.

**Business Home** gets one more line: "A table for 7 on Saturday?", or "3 table requests". It comes after waiting orders. It opens the request, or the list: `GET /api/businesses/{id}/table-requests`, which answers `{ "requests": [ … ], "as_of" }`, each as in section 12 with the fields below.

| Field | Example |
|---|---|
| `title` | "A table for 7?" |
| `line` | "Saturday at 9:00 AM" |
| `from` | "Maya, group of 7" |
| `answer_line` | "Please answer by Thursday at 5:00 PM" |
| `nothing_line` | "If you do nothing, the request ends Thursday at 5:00 PM." |
| `at`, `time_zone` | The time of the table and the clock of that place: for "Offer another time", which stays on that day |
| `hold_until`, `hold_until_line` | The proposed end of the hold, a time and "Friday at noon", which the café can change: a day before the table, or when that is too soon, halfway between now and the table. Never less than an hour from now, never later than the table itself. |

| Button | What it sends to `POST /api/businesses/{id}/table-requests/{request}/answer` |
|---|---|
| "Yes, we'll hold it" | `{ "answer": "hold", "until" }` |
| "Offer another time" | `{ "answer": "other_time", "at", "until" }`, on the same day |
| "We can't" | `{ "answer": "no" }` |
| "We can't hold it any more" | `{ "answer": "take_back" }` |
| "Stop getting requests like this" | `{ "answer": "stop" }`. Asks once, then turns them off for the business: one more key in its ordering settings, where it can be turned on again. Requests that wait are answered with "We can't". Only for people on the team who may change those settings (`catalog.manage`). Others read "Whoever manages your page can turn these off." |

### 6.5 When the table falls through

The host gets one notice and an item in Needs you: "Alder Cup can't hold your table" · "Your 6 friends think you're meeting there on Saturday at 9:00." The second line is there only when the plan's place is that café, and has the plan's own time. Otherwise: "It was for 7, Saturday at 9:00 AM."

- **"Tell them"** is `plan_tell_open` with `about: "table"`. With `request_id`, which goes along. It opens the sheet of 4.1: "Alder Cup can't hold our table on Saturday after all. I'll post here where we meet instead."
- **"Find another place first"** is `plan_change` with `plan_id` and `place: true`. It opens the plan's change screen at its list of places.
- "No one is told until you see the message."

### 6.6 When it can't be done

With `409 REQUEST_MOVED_ON` may come `confirm`, as in [contract 14](./14-ordering-contract.md): `{ "title", "line", "yes", "no" }`. It is there when the person wanted to take a request back and the café has just said yes: "Alder Cup just said yes" · "It is holding the table. Let it go?" · "Let it go" · "Keep it". The same when it has just offered another time. "Let it go" is then `/let-go`. Without `confirm` the message is a sentence to show.

| Status | Code | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | |
| 404 | `TABLE_REQUESTS_OFF` | The switch is off for the person, and they ask for a new table |
| 404 | | Not their request |
| 403 | `not_your_business`, `not_allowed` | Not on the café's team, or not allowed to answer |
| 409 | `CANT_ASK_NOW` | 6.1 or the time to answer no longer holds |
| 409 | `REQUEST_MOVED_ON` | Somebody was faster, or the time is over. The answer carries the request as it stands. |
| 429 | `RATE_LIMITED` | |
| 503 | `TABLES_UNAVAILABLE` | "That didn't send. Try again." |

### 6.7 The row on the plan's own page

`GET /api/plans/{id}` carries `table_row` for the plan's host, while `table_requests` is on for them. Nobody else gets the key, neither friends with an account nor those without. It is `null` when there is nothing useful to say: the plan is over, canceled, online, at a home or a business's own, no café on Pantopus is at its place, the café can't be asked for that time, or it has said no already. It is also `null` when reading it takes longer than 1.5 seconds: the plan's page doesn't wait for it.

| Field | Example |
|---|---|
| `state` | `can_ask`, `asked`, `held`, `other_time`, `taken` or `fell_through` |
| `title` | "Ask Alder Cup for a table" · "Waiting for Alder Cup until Thursday at 5:00 PM" · "Alder Cup is holding a table until Friday at noon" · "Your table is set" · "Alder Cup can't hold your table" |
| `line` | "For 7, Saturday at 9:00 AM" · when the plan has moved: "Your plan on Saturday is at noon now. This table is for 10:00 AM." |
| `link` | `pantopus://tables/{id}`, the table's page. `null` with `can_ask`. |
| `ask` | With `can_ask`: `{ "business_id", "business_name", "location_id", "time_zone", "plan_id", "at", "people" }`, what the sheet of 6.2 is opened with. Otherwise `null`. |

One quiet row, no card and no button of its own: the whole row opens the sheet or the table's page. After a change of the plan, read the plan again.

### 6.8 A table that doesn't fit its plan any more

The question after a change is asked once, in the answer to that change. When the app was closed, the answer was lost or another phone made the change, nobody asked, and Today said "You're all set" while four friends came at noon to a table for ten. So as long as a table is `held`, `other_time` or `taken`, and its plan has changed since it was asked for, Needs you has an item of the type `table_unfit`:

| What changed | `title` | `subtitle` | `line` | `actions`, in this order |
|---|---|---|---|---|
| **The plan is at another time now** | "Your table is for 10:00 AM" · with another day: "Your table is for Saturday at 10:00 AM" | "Saturday walk is at noon now" · "Saturday walk is on Sunday at noon now" | "Mill Café, for 10, on Saturday" | **"Ask for noon instead"** (`table_ask_again`, opens the table's page), "Keep it", "See it". When the café can't be asked for that time: "See it", "Keep it" |
| **They took another time, and the plan still says the old one** | "Your table is for 10:00 AM" | "Saturday walk is still at 9:00 AM" | the same | **"Change the plan to 10:00 AM"** (`plan_change` with `plan_id` and `starts_at`), "Keep it", "See it" |
| **The plan was canceled, or meets somewhere else now** | "Let the table go too?" | "Mill Café, Saturday at 10:00 AM, for 10" | "Saturday walk was canceled" · "Saturday walk is at Crown Park now" · "Saturday walk is online now" · once its new time has come: "Saturday walk has started already" | **"Let it go"** (`table_let_go`), "Keep it", "See it" |
| **The same, while the table is only held** | "Let the table go too?" | the same | "Saturday walk was canceled. Answer by Friday at noon" | **"Let it go"**, "Take it for 10:00 AM" (`table_take`, with `change`), "See it". The hold has an end, so taking it is how it is kept. `deadline` is that end |

- **While a table is only held** and its plan has just moved to another time, the item stays `table_answer` with `moved.line`, as in section 7: they have to answer the café in any case.
- **`table_keep`** is `POST /api/table-requests/{request_id}/keep` with `{ "change" }`, exactly as the action has it. The answer is `{ "request" }`, as for every other tap. **It ends the item for good for this change of the plan,** also when the plan is over. A later change asks again, even one back to where the plan was then. Twice is once.
- **`409 REQUEST_MOVED_ON`** when the plan has changed once more since the item was read, with the request as it stands: nobody keeps a table for a change they haven't seen. Read the list again. `400 INVALID_REQUEST` without `change`.
- **A plan that is simply over, or was canceled twice, is no new change.**
- It goes by itself when the table fits again, when it is let go, when its time has come, or when a hold ends.
- **Only what has changed since the table was asked for counts.** A plan that met somewhere else from the start is no such case, until its time changes, or until they take another time than the plan's. A table without a plan never is.
- **An app from before** shows the item with the buttons it knows, and its link opens the table's page, which says it all.
- **Taken care of:** the row's line says it too: "Set for Saturday at 10:00 AM. Saturday walk is at noon now." After "Keep it" it is "Set for Saturday at 10:00 AM" again.

---

## 7. What is new in Needs you, Taken care of and notices

| Needs you, `type` | Step | Words | Link, and its name in `opens` | Until |
|---|---|---|---|---|
| `table_answer`: held, or another time | 3, and 1 in the last three hours | "Alder Cup is holding a table for 7" · `subtitle`: "Saturday at 9:00 AM, for 7" · `line`: "Answer by Friday at noon" · "Take it", "Let it go" (`table_take`, `table_let_go`, each with `request_id`). When the plan has moved, `subtitle` is `moved.line` and the first button "Ask for noon instead" (`table_ask_again`). **From here it opens the table's page** and asks nothing by itself: nobody gives the old table back without having read `moved.note`. | `pantopus://tables/{id}`, `table` | The hold ends |
| `table_unfit`: it doesn't fit its plan any more (6.8) | 2 | "Your table is for 10:00 AM" · "Saturday walk is at noon now" · "Ask for noon instead", "Keep it", "See it" | the same | It is kept, let go or fits again; the time of the table, or the end of the hold |
| `table_no`: a no, or no answer | 3 | "Alder Cup can't this time" · "Ask somewhere else" | the same | A day |
| `table_lost`: it fell through | 2 | "Alder Cup can't hold your table" · "Tell them", "Find another place first" | the same | The time of the table, or the host has written to the group, the plan meets elsewhere, or another café holds a table for it |
| `table_request`: for the café's team | 3 | "A table for 7 on Saturday?" · "Answer by Thursday at 5:00 PM" · "See the request" | `pantopus://business/{business}/tables/{id}`, `business_tables` | It is answered, or ends |

**Taken care of:** `table`, while it waits, is held or is taken: "Table at Alder Cup" · "Waiting for their answer until Thursday at 5:00 PM", and when it doesn't fit its plan any more, that too (6.8). And `plan_weather` (4.3).

**Notices:**

- `table_request`, to the café's team: "Someone asks for a table" · "For 7 people. Open Pantopus to answer."
- `table_answer`, to the person, for a yes, another time, a no, a table that falls through, and an hour before a hold ends: "About your table" · "Open Pantopus to see it." No place and no time on a locked phone.
- `table_let_go`, to the café's team, when the person lets a held table go or a hold ends: "A table is free again" · "Open Pantopus to see which."

No notice when nobody answered.

---

## 8. What is new in the database

**No new table and no new column.** One migration with the two switches. The index for requests to a business is the one in [contract 14](./14-ordering-contract.md); whichever is built first brings it.

- A request for a table is a row in `AgentRequest`: `origin` `nudge`, `kind` `table_ask`, the asker as its person, the business as its subject, `status` `waiting` with `due_at`, the next moment something ends, until it is over, and `done` after. Everything else in `outcome`. Its id is made from the person and their request number.
- A job every five minutes ends requests and holds whose time has come. The answer looks at the clock too, so a yes at 5:00:01 is refused.
- "Stop getting requests like this" is one key in the settings a business already has.
- Kept for 90 days after the day of the table, then deleted, which the assistant's daily clean-up has to learn. It goes with the person's account.

---

## 9. What it costs, and limits

- **Nothing per use.** The same forecast as today, no language model, no text messages, and no emails beyond today's.
- **For each person:** 5 table requests a day, 3 waiting at once. **For each business:** 20 waiting at once. After that it can't be asked, and the sheet says "Alder Cup has many requests right now. Try calling them."
- `GET …/tell`: 60 a minute, like other reads.

---

## 10. The sentences the apps hold

| Where | Words |
|---|---|
| The sheets | Edit the message · Not now · Close |
| It didn't send | That didn't send. Try again. |
| Sent | Sent to 6 people |
| The café's hold | Hold it until |
| Asking once before it is final | Let the table go? · Let it go · Keep it |

Everything else comes from the server.

---

## 11. Checked before it counts as done

- With both switches off, the plan, a friend's page, Needs you, Taken care of and Business Home are as before.
- The number in "Goes to 6 people" is the number who find the message in their chat: tried with a host, guests with and without accounts, someone who left, and someone who was removed.
- A friend's page: yes, no, a second change after a yes, the last minute, a full plan, and a plan that moved to a home.
- Every state in 6.3, from both sides, with two people of the café pressing at once and a hold that ends in between.
- The café's answers never contain a full name, a photo, an id of the person, the plan, or who else comes: compared field by field.
- A business that turned requests off, isn't published, or was blocked can't be asked, also not with an old sheet still open.
- Asking at night for the next morning, on a holiday, across a change of the clocks, and a café with two places in two time zones. No time to answer and no end of a hold ever lies in the past.
- Nothing is sent to anyone but test accounts.

## 12. An example

**A table that is held,** as the person reads it (`GET /api/table-requests/{id}`)

```json
{
  "id": "9a1f…", "state": "held",
  "business": { "id": "0b6f…", "name": "Alder Cup" }, "location": { "id": "5d0c…", "name": "Alder Cup" },
  "title": "Alder Cup is holding a table for 7", "line": "Saturday at 9:00 AM",
  "facts": ["Until Friday at noon. Do you want it?", "This is a promise between you and Alder Cup. Nothing is charged."],
  "at": "2027-03-06T17:00:00.000Z", "people": 7, "plan_id": "7d5f…", "ends_at": "2027-03-05T20:00:00.000Z",
  "actions": [
    { "kind": "table_take", "label": "Take it", "style": "filled", "request_id": "9a1f…" },
    { "kind": "table_let_go", "label": "Let it go", "style": "plain", "request_id": "9a1f…" }
  ]
}
```

**The same request, as the café reads it:** `{ "id", "state": "held", "title": "A table for 7", "line": "Saturday at 9:00 AM", "from": "Maya, group of 7", "note": "Held for Maya until Friday at noon", "actions": [ … ] }`. No other field about the person.

## 13. Questions for the founder

None holds up the building. Each has a default until you answer.

1. **May any café or restaurant on Pantopus be asked for a table unless it says no?** Default: yes, with "Stop getting requests like this" on every request. The other way is that each one turns it on first, and then almost none could be asked.
2. **Should a friend without an account get an email about every change,** not only the first? Default: only the first, as today.
3. **Should Pause all stop the forecast checks?** Default: yes, since the page lists them.
