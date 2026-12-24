# Your week, and asking someone at home: what we can honestly prepare, and what the server gives

**For:** the sessions that build "Your week" and "Ask Sam", the next part after [Finding things](./11-finding-things-contract.md).
**Status:** a proposal of December 24, 2026. Nothing here is built.
**The screens:** week, week-added, ask Sam, tell, and the page for a closed request in the drawings (08), under sections 5 and 8 of 07 and sections 2 and 3 of 01.

## Changes

Anything that changes after this page is agreed is listed here with its date and reason. Fields are added, not renamed.

---

## 1. What we can prepare today, and what we can't

Measured on December 24, 2026, from the code in `dev` and a local database. How homes in production use their tasks can't be seen from here.

### How often there would be two good jobs

I played every Sunday of 2027 for twelve homes: two in Washington (Camas and Seattle) and one each in California, Arizona, Colorado, Texas, Minnesota, Illinois, Georgia, Florida, New York and Massachusetts. Each job was offered once in its season, at most three at a time. A lone job waited for a second one. The houses were built in 1978.

| What Pantopus knows | A house | An apartment |
|---|---|---|
| Only the address and the kind of home | 3 to 6 Sundays a year, usually 5 | 3 to 6, usually 4 |
| Also smoke alarms, the water heater, and systems near the end of their usual life | **6 to 9, usually 7** | **4 to 8, usually 6** |

**So "Your week is ready" comes on about one Sunday in eight, not every Sunday.** On the others Today says nothing about it. Our whole list has 6 to 16 different jobs for a home, so asking more often would mean repeating or padding. The way to more good weeks is a longer list of real jobs. That is writing, not code.

### What there is

| Source | What we found | Use it? |
|---|---|---|
| **The seasonal checklist** (gutters, filter, pipes, furnace) | 6 to 16 jobs a year by region and kind of home. Fixed text we wrote. | **Yes.** The main source. |
| **The home's six systems** (roof, heating, water heater and so on) | Their age, often estimated from the year the home was built. | **Yes**, a check when one is near the end of its usual life, saying when the age is an estimate. |
| **Jobs that come back** (filter, smoke alarms, water heater) | The filter and the water heater exist in the code. Smoke alarms need one line there. | **Yes.** |
| **When a job was last done** | Known only if someone ticked it off as a task, on the seasonal list, or in the maintenance log. | **Yes**, as the reason. Without it, no "It's been three months". |
| **The forecast** | By day, for 7 days counting today. On Sunday it ends on Saturday. | **Yes**, for the day, never the hour. It needs 8 days (section 9). |
| **Late tasks, and ones nobody has taken** | The most common thing a home has. | **No.** They already wait in Needs you with their own buttons. Here they would appear twice. |
| **Bins the night before pickup** | Only where the household set its days. Needs you and the evening briefing already say it. | **Only as a question** for someone at home (section 6). |
| **Warranties, policies and leases that end** | Only owners and admins may see most of them. A job for everyone at home would tell the others. They have their own reminder. | **No.** |
| **People waiting to join a plan** | Real, with an answer the apps can already send. | **Yes, as a question.** |
| **Words to a plan's guests about the weather** | Another suggestion does this from 48 hours before, when the forecast is better. | **Not in this part**, so the "tell" sheet waits too. |
| **Bills that arrive by Mail** | Settled: they stay out. | **No.** |

### What is drawn and has no source

| Drawn | Why not | Instead |
|---|---|---|
| "You're back late on Wednesday" | No calendar is connected, and the household calendar is switched off for launch. We know only their plans on Pantopus. | "You have a plan on Wednesday evening". Without such a plan, no question about the bins. |
| "It's been six months" | True only when the last time is recorded. | "Good to do twice a year". |
| "Mow the front lawn" | The list has one mowing job, the first of the season, for houses only. We don't know that there is a front lawn. | "First mow and edge of the season", in its month. |
| "Please answer by 6:00" on a neighbor's link, and its closed page | A link can show a household task to someone without an account. **It can't take an answer.** | Not in this part (section 8). |
| "Ask Sam" beside a task in Needs you | The request in section 7 could carry it, but the message would then hold the person's own words, so it needs rules of its own. | Not in this part. The bins only. |
| Editing a job's day before adding it | Not in the drawings either. | Untick it, or change the task afterwards. |

---

## 2. The rules

1. **Nothing is added or sent before a tap.** One tap may add several jobs, only because they stay in the household and can be undone.
2. **What sends a message goes one at a time,** with its exact words on the screen first.
3. **The household is told before the tap** that they will see the jobs. Pantopus alerts nobody about them.
4. **A thin week says so.** Fewer than two things means no item in Needs you. Nothing is added to fill up.
5. **Nothing appears twice:** not as a job and as a question, not when it is already on the list, not when someone else at home has added it.
6. **Only what we know.** Every reason comes from a stored fact or says it is general advice.
7. **A message to someone else never says where the person is, when they will be home, or why they ask.** The server writes it from a fixed sentence. Nobody's own words and no model go into it.
8. **Until the other person says yes, the job stays with whoever asked.** Silence hands it back at the stated time.
9. **No money, no bookings, nothing from Mail, chats, Moments or the Wallet.**

---

## 3. The switch

`your_week`, a row in `FeatureFlag`, off everywhere. With it off:

- `GET /api/ai/week` and everything under it answer `404 { "code": "YOUR_WEEK_OFF" }`;
- Needs you never has the item;
- requests already sent still close on time, so nobody is left holding one.

**Pause all stops it.** While paused, no week is prepared or shown, and nothing new can be sent from it. A request sent before the pause still closes at its time, because the other person was told so. The asker gets no notification about it, then or after resuming.

---

## 4. When the week is prepared

- **Ready Sunday at 5:00 PM** in the home's time zone. It covers the next Monday to Sunday.
- **Usable through Wednesday.** It is gone on Thursday at midnight. A job whose day has passed goes earlier.
- **The server prepares it the first time the person's app asks after 5 PM,** and keeps it. No job runs for everyone on Sunday evening, and a person who doesn't open Pantopus costs nothing.
- **No notification.** It is one quiet item in Needs you, always after everything else that waits.
- **One week per person and home.** Two people at one home each have their own page over the same tasks.

### What is checked again each time it is read

| Changed since | What happens |
|---|---|
| Someone at home already added the job, or has one like it | The row says "Already on the list" and can't be ticked |
| Rain now looks likely on the day of an outdoor job | The row is unticked and says "Rain now looks likely" |
| The people waiting to join were answered, or the plan is off | The question goes |
| Sam left the home, or either blocked the other | The question goes |
| The person may no longer add tasks | The jobs go; the page says why |

---

## 5. The page

`GET /api/ai/week?home_id={id}&device_time_zone={zone}`, signed in. It never writes to the household.

| Field | Type | What it is |
|---|---|---|
| `state` | `"ready"`, `"thin"`, `"early"`, `"over"`, `"paused"` or `"set"` | See below. |
| `id` | string or `null` | This week's id, sent back with every action. |
| `title`, `line` | string | "Your week", "March 1 to 7" |
| `as_of`, `time_zone` | time, string | When it was written, and for which clock. |
| `closes_at` | time or `null` | From then on, don't show it, even from a saved copy. |
| `days` | Day[] | Seven, Monday first. For the wide layout. |
| `house` | House or `null` | The jobs. `null`: none this week. |
| `questions` | Question[] | Up to three, in the order to ask them. Show one at a time. |
| `questions_line` | string or `null` | "These send a message, so we ask you one at a time." |
| `end` | `{ title, line }` or `null` | With `state` `thin`, `early`, `over`, `paused` or `set`: the page's words. |

| `state` | Words |
|---|---|
| `thin` | "A quiet week" · "Nothing to add for the house." The days still show. |
| `early` | "Your week" · "It's ready on Sunday at 5:00 PM." |
| `over` | "This week's list has closed" · "The next one is ready on Sunday at 5:00 PM." |
| `paused` | "Everything is paused" · "Resume on Taken care of, and your week comes back." |
| `set` | "Your week is set" · "Nothing else needs you." |

**Day:** `{ "date", "label": "Tue", "high": 61, "condition": "Sunny", "has": [{ "title", "line", "link" }] }`. `high` is `null` when there is no forecast; show a dash. `has` holds the person's own plans and the household tasks they may see.

**House:** `{ "title": "For the house", "rows": Row[], "seen_by": "Sam will see these too.", "added": Added or null }`

**Row**

| Field | Type | What it is |
|---|---|---|
| `id` | string | Stays the same all week. |
| `title` | string | "Swap the furnace filter" |
| `reason` | string | "It's been three months" |
| `date`, `label`, `high` | string, string, number or `null` | "2027-03-06", "Sat", 51 |
| `ticked` | boolean | How it starts. |
| `state` | `"open"`, `"added"` or `"on_list"` | Only an `open` row can be ticked. |
| `note` | string or `null` | "Already on the list", "Rain now looks likely" |

**The button counts the ticked rows:** "Add these 3", "Add this one". With none ticked it is off.

`seen_by` comes from who may really see the tasks: one name, two names, or "Everyone at home will see these too." It is `null` for someone who lives alone.

### 5.1 How a job gets its day and its reason

1. **Only jobs in season,** each once a season. One that was added, or shown twice, isn't offered again that season.
2. **Not one that is on the list,** or was done within its interval. Titles are compared the way "plan our year" does. Tasks made here also carry the job's own name, so another household member's copy always matches.
3. **An outdoor job only on a dry day:** the forecast gives under 30% chance of rain. No such day, or no forecast: it is left out this week.
4. **One job a day,** weekend first for the long ones.
5. **The order:** safety, then what weather or the season limits, then the rest. Five at most.

| The fact | The reason shown |
|---|---|
| Dry until a day with 60% or more | "Dry until Thursday's rain" |
| Last done, from a task, the seasonal list or the maintenance log | "It's been three months" |
| No record of the last time | "Good to do twice a year" |
| A system near the end of its usual life | "The water heater is about 14 years old", with "by the year your home was built" for an estimate |
| Only the season | "Good to do before the first freeze" |

### 5.2 Adding: `POST /api/ai/week/add`

`{ "week_id", "row_ids": [ … ] }`, one to five. The answer is the whole page again, with

`"added": { "id", "line": "3 added for the house", "seen_line": "Sam sees them too", "can_undo": true, "problem": null }`

- Each job becomes an ordinary household task on its day, for anyone at home, once, visible as the home's other tasks are.
- **Pressing twice, or again after a lost connection, never adds a job twice.** Each row carries its own request number, which the task service already understands.
- **The jobs are added one after another, not all or nothing.** If two of three work, the two stay, the third stays ticked, and `problem` says "One couldn't be added. Try again."
- **Nobody else is alerted.** Today a task due tomorrow can be named in every household member's evening briefing, and one nobody took in their Monday suggestion. Tasks added here are left out of both for the others.

### 5.3 Undo: `POST /api/ai/week/undo`

`{ "week_id", "added_id" }`. The tasks are removed and the rows are open again. It works until the week closes, for tasks nobody has touched. One that someone started, took or changed stays, with `problem`: "Sam already started one, so it stays."

### 5.4 "Not now": `POST /api/ai/week/not-now`

`{ "week_id" }`. The item leaves Needs you for this week.

### 5.5 In Needs you

One more `type`, `your_week`, with the fields of [the first part](./10-first-part-contract.md):

`"title": "Your week is ready"`, `"subtitle": "3 jobs for the house, 2 questions for you"`, `actions`: `open` ("Take a look", `pantopus://week`) and `week_not_now` ("Not now", with `week_id`).

It is there only when the week has two things or more. A question that already has its own item in Needs you, as people waiting to join do, isn't one of the two. Apps say they can open it with `week` in `opens`. The subtitle is counted again at each read, so an answer given anywhere shows everywhere.

---

## 6. The questions

| Field | Type | What it is |
|---|---|---|
| `id`, `type` | string | `plan_request` or `ask_home` |
| `title` | string | "Lee and Marcus want to join Saturday", "Ask Sam to take the bins?" |
| `line` | string or `null` | "That makes 7 of you.", "You have a plan on Wednesday evening". **Only the person sees it.** |
| `message` | `{ "label": "Sam gets:", "text" }` or `null` | The exact words, for `ask_home`. |
| `people` | `{ user_id, name, picture_url }[]` | For `ask_home` with several people at home: the first is chosen, and another can be. |
| `actions` | Action[] | Two buttons. |

| Question | Buttons | What they send |
|---|---|---|
| `plan_request` | "Say yes", "Not this time" | The plan's own accept and decline, which exist. One tap answers everyone named, one request each. |
| `ask_home` | "Ask Sam", "I'll do it" | `POST /api/ai/week/ask` with `{ week_id, question_id, user_id }`, or nothing but closing the question. |

After each one: "1 more after this", then `set`.

### When the bins are offered

All of these, or the question isn't there:

- the household set its pickup days, and one is in this week;
- the person has a plan on Pantopus the evening before;
- someone else lives there: a verified member who can see tasks, not a guest or a helper, not marked as a child or a teenager, with no block either way;
- nobody has said yes to that pickup, and no standing reminder already covers it.

It is the only job that can be asked in this part. The next is one more line in the same list.

---

## 7. Asking Sam

**It is a message from Maya in their own chat, with a card on it.** Chat already has requests that say who must answer, end in plain words, and refuse a second answer (`backend/services/chatItems/asks.js`, in `dev` since today). This adds one kind, `home_job`, and an end time.

| It has today | It needs |
|---|---|
| A question, an answer, "Take it back" | The kind `home_job`: its fixed sentence, "I'll do it" and "Not this time" |
| Only connected people may ask | People who live at the same home may too, for this kind |
| A request stays open until it is answered | `answer_by`: from then on it is closed, also if the server's clock job is late |
| | "I can't after all", for the one who said yes, until the job is due |

The chat session owns that code. I would ask them for these four, or make them with their agreement.

**The words,** always these: "Can you put the bins out on Wednesday? By 8:00 PM, just this once. Please answer by 6:00 PM. After that, Maya will do it."

The bins are due at 8 PM on the evening before pickup, and the answer two hours earlier. After 4 PM that day it can't be sent any more.

| What happens | Maya sees | Sam sees |
|---|---|---|
| **Asked** | On Taken care of: "The bins, Wednesday. Waiting for Sam. Still yours unless Sam says yes by 6:00 PM." With "Take it back". | The message, "I'll do it", "Not this time" |
| **Yes** | "Sam has the bins on Wednesday." Her own reminders for that pickup stop. | A task of his own, due Wednesday at 8 PM. Made by his tap, so no second notification. |
| **No** | Needs you: "Sam can't take the bins. They're yours on Wednesday." Her reminders go on as before. | "You can't this time" |
| **No answer by 6 PM** | One notification, "The bins are yours tonight", and the same in Needs you. | "This request has closed. Maya will do it." The buttons are gone. |
| **Maya takes it back** | "Yours again." | "Taken back" |
| **Sam: "I can't after all"** | One notification, and the bins are hers again. | His task is removed. |
| **Done** | On Taken care of, under Done: "Sam put the bins out." | His task is ticked. |

- **The yes and the task are one step.** If the task can't be made, the yes isn't recorded and Sam can press again.
- **Two answers at once:** the first counts. A yes at 6:00:01 is told that the request has closed.
- **An older app** shows the sentence without buttons. An answer in words doesn't count, so the job goes back to Maya. That is the safe side.
- **"Just this once"** is meant literally. The next pickup is Maya's again.
- **If Sam deletes his task or passes it on,** it counts as "I can't after all".

---

## 8. People without an account

| Link | What exists | In this part |
|---|---|---|
| A friend's answer to a plan | Works without an account, behind its own switch (`plans_guest_answers`) | Nothing to add. Friends who ask to join come up as a question. |
| A neighbor's answer about a chore | A household task can be shown by link, for looking only. No page or address takes an answer. | **Left out.** |

An answer by link needs a place in the database for the link's secret, its end and its answer, a public page, and limits against guessing. Today's link table can only be read. That means a new table or a changed one, and so the founder's yes.

---

## 9. What is new in the database

**One row: the switch.** No new tables, no new columns.

| What must be kept | Where |
|---|---|
| The week and its rows, and what was done with each | `AgentRequest` and `AgentStep`, which hold every other suggestion. The week's id is made from the person, the home and the Sunday, so two phones asking at once get one week. |
| The tasks | `HomeTask`, with the job's name in its `details`. `HomeTaskCreateReceipt` stops doubles. |
| A request to Sam | The chat message itself, and one waiting row in `AgentRequest` for Maya with the time it closes. The index for "what is due" exists. |

Weeks and requests are deleted after 90 days, with one more line in the daily clean-up. Deleting the account deletes them at once.

**Left out because it needs more:**

| Part | It needs |
|---|---|
| An answer from someone without an account | A new or changed table (section 8) |
| Choosing the day, the time or the kinds of job | Columns on the preferences |
| "Every Wednesday" | A new kind of standing rule: a changed check on a table |

**Elsewhere in the server:** the stored forecast grows from 7 days to 8. Both weather services already give more, and it costs nothing. The screens that use it keep showing 7.

---

## 10. The model, and what it costs

**I would build the first version without the model.** The rules in 5.1 rarely leave more than five jobs, the reasons are facts, and the message to Sam must be a fixed sentence. A model would have little to choose and one more way to say something untrue. It costs nothing, needs no change to the daily limit, and works when the AI is down.

If we want it later, it may pick from the server's rows and phrase their reasons, once a week per person. It never writes a message, never adds a row and never sees a name.

| | Per person |
|---|---|
| One call: about 2,500 tokens in and 1,000 out, at $2 and $10 per million | 1.5 cents |
| A month, if it ran every week | **about 7 cents**, 11 at its longest |
| A month, only in weeks with something to say | about 1 cent |

These are estimates; nothing was called. Pantopus also allows 3,000 background calls a day for everyone together, and the morning briefings use the same ones. A Sunday call for each person would need that raised.

---

## 11. When it can't answer, and offline

| Status | Code | Words |
|---|---|---|
| 400 | `INVALID_REQUEST` | "That didn't work. Please try again." |
| 401 | | As everywhere. |
| 403 | `CANT_ADD_TASKS` | "You can see this home's tasks but not add to them." |
| 404 | `YOUR_WEEK_OFF` | None. Hide the page. |
| 409 | `WEEK_CLOSED` | "This week's list has closed." |
| 409 | `ALREADY_ANSWERED`, `REQUEST_CLOSED` | "This was already answered.", "This request has closed." |
| 429 | `RATE_LIMITED` | "Too many tries. Wait a minute." |
| 503 | `WEEK_UNAVAILABLE` | "Couldn't load your week. Try again." |

If one source can't be read, its rows are left out. The page then says "We couldn't check everything", never "A quiet week". The week is not kept that time, so the next look tries again.

**Offline** the app may show its saved copy until `closes_at`, with how old it is. Nothing can be added, undone or sent.

---

## 12. Who can see what

- The week is one person's. Nobody else at home sees it, or that it exists.
- The reason for asking is on Maya's screen only. It isn't in the message, in Sam's card, or in what the server keeps about the request for him.
- Sam's answer reaches Maya only.
- Tasks follow the home's own rules for who sees them. `seen_by` says it before the tap.
- Logs and counts have no titles, names or words: only how many rows were shown, added, undone and asked, by kind.

---

## 13. Examples

The page on a Sunday evening:

```json
{
  "state": "ready",
  "id": "5b7e4c1a-2f0d-4c39-9c55-0f6f3d1a7b20",
  "title": "Your week",
  "line": "March 1 to 7",
  "as_of": "2027-03-01T01:12:04Z",
  "time_zone": "America/Los_Angeles",
  "closes_at": "2027-03-04T08:00:00Z",
  "days": [
    { "date": "2027-03-01", "label": "Mon", "high": 58, "condition": "Cloudy", "has": [] },
    { "date": "2027-03-07", "label": "Sun", "high": null, "condition": null, "has": [] }
  ],
  "house": {
    "title": "For the house",
    "seen_by": "Sam will see these too.",
    "added": null,
    "rows": [
      { "id": "r1", "title": "Clean gutters and downspouts", "reason": "Dry until Thursday's rain", "date": "2027-03-02", "label": "Tue", "high": 61, "ticked": true, "state": "open", "note": null },
      { "id": "r2", "title": "Test the smoke alarms", "reason": "Good to do twice a year", "date": "2027-03-03", "label": "Wed", "high": 57, "ticked": true, "state": "open", "note": null },
      { "id": "r3", "title": "Swap the furnace filter", "reason": "It's been three months", "date": "2027-03-06", "label": "Sat", "high": 51, "ticked": false, "state": "on_list", "note": "Already on the list" }
    ]
  },
  "questions_line": "These send a message, so we ask you one at a time.",
  "questions": [
    {
      "id": "q1",
      "type": "ask_home",
      "title": "Ask Sam to take the bins?",
      "line": "You have a plan on Wednesday evening",
      "message": { "label": "Sam gets:", "text": "Can you put the bins out on Wednesday? By 8:00 PM, just this once. Please answer by 6:00 PM. After that, Maya will do it." },
      "people": [{ "user_id": "0c4b8f0e-7a53-4a51-8f0c-1d2e3f4a5b6c", "name": "Sam", "picture_url": null }],
      "actions": [
        { "kind": "week_ask", "label": "Ask Sam", "style": "filled" },
        { "kind": "week_mine", "label": "I'll do it", "style": "plain" }
      ]
    }
  ],
  "end": null
}
```

(`days` holds all seven; two are shown here.)

A thin week:

```json
{
  "state": "thin",
  "id": null,
  "title": "Your week",
  "line": "March 8 to 14",
  "as_of": "2027-03-08T01:03:11Z",
  "time_zone": "America/Los_Angeles",
  "closes_at": "2027-03-11T08:00:00Z",
  "days": [],
  "house": null,
  "questions_line": null,
  "questions": [],
  "end": { "title": "A quiet week", "line": "Nothing to add for the house." }
}
```

(Here too `days` holds all seven. They still show in a thin week.)

After "Add these 2", when one didn't work, the page with this in `house`:

```json
{
  "added": {
    "id": "a1",
    "line": "1 added for the house",
    "seen_line": "Sam sees it too",
    "can_undo": true,
    "problem": "One couldn't be added. Try again."
  }
}
```

---

## 14. For the founder

1. **It will come about one Sunday in eight, not every week.** Is that all right? I would say yes. The other way is to write a longer list of real house jobs, which I can prepare for you to read.
2. **Whom may Pantopus suggest asking?** I left out anyone the household marked as a child or a teenager. Many homes would want to ask their teenager to take the bins.
3. **The privacy page.** Before this goes past chosen accounts, it should say that once a week Pantopus looks at the household's tasks, its pickup days, the home's age and systems, the person's plans and the weather to prepare suggestions. The words are yours.

## 15. Weak spots to know about

- **The counts in section 1 are a calculation, not real homes.** The first real Sundays will show it.
- **A home is only as well known as its record.** Without the kind of home, someone in an apartment may be offered gutters.
- **Two jobs with quite different titles** ("Change the air filter", "Swap the furnace filter") can still both appear when someone typed one by hand.
- **The forecast is five or six days old by the end of the week.** The page is checked again when it is read. A task already added stays on its day.
- **Few people have a plan on Pantopus on bin night,** so "Ask Sam" will be rare at first.
- **The card in the chat** reached the website today and isn't in the phone apps in the stores. Until it is, Sam sees only the sentence and can't answer with a tap.
