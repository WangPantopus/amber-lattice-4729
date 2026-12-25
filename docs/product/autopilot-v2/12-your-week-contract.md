# Your week, and asking someone at home: what we can honestly prepare, and what the server gives

**For:** the sessions that build "Your week" and "Ask Sam", the next part after [Finding things](./11-finding-things-contract.md).
**Status:** agreed on December 24, 2026, with the defaults of section 14. The server is built, behind a switch that is off everywhere.
**Server code:** `backend/services/week/`, `backend/routes/week.js`, `backend/services/homeAsks.js`.
**The screens:** week, week-added, ask Sam, tell, and the page for a closed request in the drawings (08), under sections 5 and 8 of 07 and sections 2 and 3 of 01.

## Changes

Anything that changes after this page is agreed is listed here with its date and reason. Fields are added, not renamed.

- **December 25, after the second round of the phones' check:**
  - **`asked`** (section 5): the page still says that Sam was asked, also when it is opened again, until Sam has answered. It said only "Your week is set", although the bins were still hers.
  - **The chat says exactly the button's words** (section 7): "Not this time." and "I can't after all." Before, a "Sorry" stood there that nobody had tapped.
  - **"I can't after all" asks once:** the card's action has `confirm` (section 7).
- **December 24, after the fresh check of the phones:** the end says **"That's all for this week."** It said "Nothing else needs you." while an order was ready to pick up. An app that holds this sentence itself changes it too.
- **December 24, while building it:**
  - **Counted again with the real rules** (section 1). The first count gave every home jobs that are only an owner's, or only a house's.
  - **Titles as people say them:** "Clean the gutters". The seasonal checklist keeps its own.
  - **At most three jobs at a time, not five.** The same jobs then make more good Sundays.
  - **It rests when nobody wants it:** after two weeks in a row with nothing added, there are no jobs for eight weeks (5.1).
  - **The words to Sam** have the time in the question, so the card in the chat shows all of it on two lines, and say "that day" (section 7).
  - **Only somebody the person is connected to can be asked,** as for every request in a chat (section 14, question 4).
  - **Nobody is asked who couldn't answer in time:** at least two hours outside their quiet hours, and not somebody going to the same plan.
  - **New in the answers:** the row state `left_out`, the page's `problem`, two kinds of action for people who want to join, the codes `CANT_ASK_NOW` and `PAUSED`, and what Needs you and Taken care of say (7.1).
- **December 24, after a review of the server. No field changed; these did:**
  - **After Sam's yes** nothing tells Maya to put the bins out that evening: not her briefings, not her Today.
  - **"The bins are out"** instead of "Sam put the bins out": we don't know who ticked it off.
  - **Sam can give his task to somebody else at home,** who then has the bins.
  - **The weather words** follow today's forecast on every row, and say nothing about the weather without one (5.1).
  - **The question's `id` changes when its words do.** Send back the `id` that is on the screen.
  - **Only one request at a time for a pickup,** whoever at home sends it.
  - **A week counts as passed over** only when the person was shown a job they could have added.
- **December 24, for [home while you're away](./16-home-while-away-contract.md). No field changed; these did, for every request:**
  - **The words to Sam:** "Just this once. Please answer by Tuesday at 6:00 PM. After that it's back with Maya." instead of "… or Maya will do it", which isn't true for someone who is away. One sentence has to fit both, or it would tell which (section 7).
  - **The time to answer** is 6 PM two days after asking, or 6 PM on the evening of the bins if that is sooner. It can be asked from six days before that evening.
  - **The closed card** says "This request has closed. It's back with Maya."
  - **When nobody answered,** Needs you says so for a day, and somebody else can be asked until the evening itself. The notice "The bins are yours tonight" still comes on that evening, and not when somebody else has them by then.
  - **The question's `id` changes every day,** as its words do: `bins:2027-03-04:2027-02-28`. Send back the `id` that is on the screen, as before.
  - **Somebody who lives there no more:** if whoever said yes leaves the home, the bins are the asker's again, and the asker is told, as when the task is deleted.
  - **Somebody who is away on that evening, with [home while you're away](./16-home-while-away-contract.md) switched on,** reads "Nobody has them on Wednesday" instead of "They're yours on Wednesday", in an app that has that page, and doesn't get "The bins are yours tonight".
- **December 24, after a fresh check of the website. No field changed:** a question about somebody who wants to join names the plan, and says before "Say yes" that they get a message.
- **December 24, from the website's session. No field changed; these did:**
  - **Two people who add at the same moment make one task.** Before, each job was made twice (5.2).
  - **Someone who may not add tasks** reads why there are no jobs, not "Nothing to add for the house."
  - **A job somebody at home has done this week** says "Already done".
  - **The row on Taken care of** says until when Sam can answer.
  - **`people`** has the people who ask to join a plan, for their pictures.
  - **`early`** has "Not ready yet" as `end.title`.

---

## 1. What we can prepare today, and what we can't

Measured on December 24, 2026, from the code in `dev` and a local database. How homes in production use their tasks can't be seen from here.

### How often there would be two good jobs

I played every Sunday of 2027 with the rules that are built, for twelve cities: two in Washington (Camas and Seattle) and one each in California, Arizona, Colorado, Texas, Minnesota, Illinois, Georgia, Florida, New York and Massachusetts. The person adds the jobs and does them. The weather was drawn at random from each city's usual temperatures and rainy days.

| The home | Good Sundays in a year |
|---|---|
| A house, for its owner | **5 to 10, usually 8** |
| A house, for someone who rents it | 3 to 6, usually 5 |
| A condo, for its owner | 3 to 5, usually 4 |
| **A rented apartment** | **1 or 2** |

Someone who never adds anything sees it on ten Sundays at most, then it rests (5.1).

**So "Your week is ready" comes on about one Sunday in seven for an owner's house, and hardly ever in a rented apartment.** On the others Today says nothing about it. Asking more often would mean repeating or padding. The way to more good weeks is a longer list of real jobs: [here are thirty to choose from](./12a-more-house-jobs.md). The first eleven of them alone would give an apartment about 14 more a year.

### What there is

| Source | What we found | Use it? |
|---|---|---|
| **The seasonal checklist** (gutters, filter, pipes, furnace) | 6 to 16 jobs a year by region and kind of home. Fixed text we wrote. | **Yes.** The main source. |
| **The home's systems** (roof, heating, water heater, panel, sewer) | Their age, often only guessed from the year the home was built. | **Yes**, a check when one is near the end of its usual life. A guess is said to be one, and isn't used once the thing must have been replaced. |
| **Jobs that come back** (filter, smoke alarms, water heater) | Every three, six and twelve months. | **Yes.** |
| **Things a home may not have** (a deck, sprinklers, moss on the roof) | We don't know. | **No.** The [list of more jobs](./12a-more-house-jobs.md) says what asking once would open. |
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
| "It's been six months" | True only when the last time is recorded. | "One press of the button on each is enough". |
| "Mow the front lawn" | The list has one mowing job, the first of the season, for houses only. We don't know that there is a front lawn. | "Mow and edge for the first time this season", in its month. |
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
- requests already sent can still be answered and still close on time, so nobody is left holding one.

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
| The forecast for an outdoor job | Its reason is written again. When it has turned wet, cold or hot, it says so and is unticked |
| The people waiting to join were answered, or the plan is off | The question goes |
| Sam left the home, or either blocked the other | The question goes |
| Someone at home did it this week | The row says "Already done" and can't be ticked |
| The person may no longer add tasks | The jobs go, and the page says why |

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
| `questions_line` | string or `null` | "These send a message, so we ask you one at a time.", or "This sends a message, so we ask you first." |
| `problem` | `{ title, line }` or `null` | "We couldn't check everything" · "Try again in a while." Something is missing from a page that is otherwise right. |
| `asked` | `{ id, title, line, link }[]` | Who was asked in this week and hasn't answered yet: "Sam has been asked" · "The bins are still yours on Wednesday, unless Sam says yes by Tuesday at 6:00 PM." `link` opens Taken care of, where it can be taken back. Empty when nobody waits. Show it in every state that has a week, also beside `end`, in place of the app's own sentence. |
| `end` | `{ title, line }` or `null` | With `state` `thin`, `early`, `over`, `paused` or `set`: the page's words. |

| `state` | Words |
|---|---|
| `thin` | "A quiet week" · "Nothing to add for the house." For someone who may not add tasks: "Jobs for the house are for people who can add tasks here." The days still show. When something couldn't be read, `end` has the words of `problem` instead. |
| `early` | "Not ready yet" · "It's ready on Sunday at 5:00 PM." |
| `over` | "This week's list has closed" · "The next one is ready on Sunday at 5:00 PM." |
| `paused` | "Everything is paused" · "Resume on Taken care of, and your week comes back." |
| `set` | "Your week is set" · "That's all for this week." It says nothing about anything outside this page. `house` still has what was added, with Undo. |

**Day:** `{ "date", "label": "Tue", "high": 61, "condition": "Partly Cloudy", "has": [{ "title", "line", "link" }] }`. `high` is `null` when there is no forecast; show a dash. `has` holds up to three of the person's own plans and the household tasks they may see, without the jobs in `house`.

**House:** `{ "title": "For the house", "rows": Row[], "seen_by": "Sam will see these too.", "added": Added or null }`

**Row**

| Field | Type | What it is |
|---|---|---|
| `id` | string | Stays the same all week. |
| `title` | string | "Swap the furnace filter" |
| `reason` | string | "It's been three months" |
| `date`, `label`, `high` | string, string, number or `null` | "2027-03-06", "Sat", 51 |
| `ticked` | boolean | How it starts. |
| `state` | `"open"`, `"added"`, `"on_list"` or `"left_out"` | Only an `open` row can be ticked. `left_out`: it wasn't ticked when the others were added. |
| `note` | string or `null` | "Already on the list", "Already done" |

**The button counts the ticked rows:** "Add these 3", "Add this one". With none ticked it is off.

`seen_by` comes from who may really see the tasks: one name, two names, or "Everyone at home will see these too." It is `null` for someone who lives alone.

### 5.1 How a job gets its day and its reason

1. **Only what fits the home:** jobs for the building are an owner's, and jobs outside are a house's.
2. **Only jobs in season,** or due again after so many months.
3. **Not one that is on the list,** or was done within its interval, by anyone at home, as far as this person may see. A title typed by hand is recognized by its words: "clean out gutters!!" is the gutters, and "Order heating oil" is no furnace check. Tasks made here carry the job's own name, so another household member's copy always matches.
4. **An outdoor job only on a dry day** between 40 and 95°F: the forecast gives under 30% chance of rain. No such day, or no forecast: it is left out this week.
5. **One job a day,** the long ones on the weekend when they can be.
6. **The order:** safety, then what the season limits, then the rest. **At most three, and never one alone:** it waits for a second.
7. **It doesn't nag.** A job offered twice without being added rests for twelve weeks. After two weeks in a row with nothing added, there are no jobs at all for eight. A week counts only when the person was shown a job they could add, on Today or on the page.

| The fact | The reason shown |
|---|---|
| Dry until a day with 60% or more | "Dry until Thursday's rain" |
| Dry that day | "It looks dry on Saturday" |
| The forecast changed since | "Rain now looks likely", "Some chance of snow on Saturday", "It looks too cold on Saturday" |
| No forecast just now | General advice: "Good to do each spring and fall" |
| Last done, from a task, the seasonal list or the maintenance log | "It's been three months" |
| No record of the last time | General advice: "Good to do every three months" |
| A system near the end of its usual life | "The water heater is about 11 years old", with "going by when your home was built" for a guess |
| Only the season | "Good to do before the cold" |

### 5.2 Adding: `POST /api/ai/week/add`

`{ "week_id", "row_ids": [ … ] }`. The answer is the whole page again, with

`"added": { "id", "line": "3 added for the house", "seen_line": "Sam sees them too", "can_undo": true, "problem": null }`

- Each job becomes an ordinary household task on its day, for anyone at home, once, visible as the home's other tasks are.
- **Pressing twice, or again after a lost connection, never adds a job twice.** Each row carries its own request number, which the task service already understands.
- **Two people at the same moment make one task.** A job is claimed once for the home and the week before it is made. The other person's row becomes "Already on the list", with no `added` and no `problem`.
- **The jobs are added one after another, not all or nothing.** If two of three work, the two stay, the third stays ticked, and `added.problem` says "One couldn't be added. Try again." When none worked, `line` is `null` and `can_undo` is `false`.
- **What wasn't ticked becomes `left_out`,** so the week can be finished. Undo opens it again.
- **Nobody else is alerted.** The job is on the household's list, but it is left out of other people's briefings and suggestions until they take it. Nothing on the task says it came from Your week.

### 5.3 Undo: `POST /api/ai/week/undo`

`{ "week_id", "added_id" }`. The tasks are removed and the rows are open again. It works until the week closes, for tasks nobody has touched. One that someone started, took or changed stays, with `added.problem`: "Someone has already started or changed one, so it stays."

### 5.4 "Not now": `POST /api/ai/week/not-now`

`{ "week_id" }`. The item leaves Needs you for this week.

### 5.5 In Needs you

One more `type`, `your_week`, with the fields of [the first part](./10-first-part-contract.md):

`"title": "Your week is ready"`, `"subtitle": "3 jobs for the house, 2 questions for you"`, `actions`: `open` ("Take a look", `pantopus://week`) and `week_not_now` ("Not now", with `week_id`).

It is there only in a week with jobs, which means two or more, and until they are added and the bins are settled. People waiting to join have an item of their own, so they never keep this one there. Apps say they can open it with `week` in `opens`. The subtitle is counted again at each read, so an answer given anywhere shows everywhere.

---

## 6. The questions

| Field | Type | What it is |
|---|---|---|
| `id`, `type` | string | `plan_request` or `ask_home` |
| `title` | string | "Lee and Marcus want to join “Saturday walk” on Saturday", "Ask Sam to take the bins?" |
| `line` | string or `null` | "That makes 7 of you. They get a message.", "There is more to look at before you say yes.", "You have a plan on Wednesday evening". **Only the person sees it.** |
| `message` | `{ "label": "Sam gets:", "text" }` or `null` | The exact words, for `ask_home`. |
| `people` | `{ user_id, name, picture_url }[]` | For `ask_home`: whom to ask. The first is chosen, and another can be. For `plan_request`: who asks, up to five, only for their pictures. |
| `actions` | Action[] | Two buttons. |

| Question | Buttons | What they send |
|---|---|---|
| `plan_request`, when the person is connected to everyone who asks and there is nothing more to agree to | "Say yes", "Not this time": `plan_requests_accept` and `plan_requests_decline`, each with `plan_id` and `request_ids` | The plan's own requests, one for each id: `POST /api/plans/{plan_id}/requests/{id}/accept` or `/decline`. Then read the page again. |
| `plan_request`, any other | "See who asked": `open` with a `link` | Nothing. Somebody new, a note, a price, children or an address that would be shared are looked at on the plan. |
| `ask_home` | "Ask Sam": `week_ask` | `POST /api/ai/week/ask` with `{ week_id, question_id, user_id }`. `user_id` is the chosen person's. The answer is the whole page. |
| | "I'll do it": `week_mine` | `POST /api/ai/week/mine` with `{ week_id, question_id }`. Nothing is sent to anyone. The answer is the whole page. |

After each one: "1 more after this", then `set`. (For someone without a home, or who may not add tasks, no week is kept: they end on `thin`.)

### When the bins are offered

All of these, or the question isn't there:

- the household set its pickup days, and one is in this week;
- the person has a plan on Pantopus the evening before, some time between 6 and 10 PM;
- the plan is somewhere else: not online, and not at this home;
- someone else lives there who could do it: a verified member who may add tasks, not a guest or a helper, not marked as a child or a teenager, connected to the person, with no block either way, and not going to the same plan;
- that person has at least two hours outside their quiet hours to answer;
- it is before 4 PM on the evening the bins go out;
- nobody at home has been asked or has said yes for that pickup, and no standing reminder already covers it: one for these bins that somebody else gets who is there that evening. Any other reminder (paused, for other bins, or the person's own) is no reason not to ask. The same holds on the page about being away (contract 16, section 5). Someone who said no isn't asked again; one that was taken back can be.

Who isn't suggested because of their age is decided in one place (`mayBeAsked` in `homeAsks.js`).

It is the only job that can be asked in this part. The next is one more line in the same list.

---

## 7. Asking Sam

**It is a message from Maya in their own chat, with a card on it.** Chat already had requests that say who must answer, end in plain words and refuse a second answer. With the chat session's agreement they got one kind more, `home_job`, sent by the server only, and three things for it: a time to answer by, a yes that is one step with the task it makes, and "I can't after all" ([pull request 7036](https://github.com/WangPantopus/amber-lattice-4729/pull/7036)).

**The words,** always these: "Can you put the bins out on Wednesday by 8:00 PM? Just this once. Please answer by Tuesday at 6:00 PM. After that it's back with Maya."

Asked on the day itself: "Can you put the bins out this evening by 8:00 PM? Just this once. Please answer by 6:00 PM. After that it's back with Maya."

The bins are due at 8 PM on the evening before pickup. The answer is due at 6 PM two days after asking, or at 6 PM on that evening if that is sooner. It can be sent from six days before that evening until 4 PM on it. `POST /api/ai/week/ask` looks at everything again before it sends: if anything changed since the page was read, the words included, nothing goes out and it answers `409 CANT_ASK_NOW`.

| What happens | Maya sees | Sam sees |
|---|---|---|
| **Asked** | On Taken care of: "The bins, Wednesday" · "Waiting for Sam. Still yours unless Sam says yes by Tuesday at 6:00 PM." With "Take it back". | The question, "I'll do it", "Not this time" |
| **Yes** | Sam's message, "I'll do it." On Taken care of: "Sam has them". Nothing tells her to put them out that evening. On the morning of the pickup the usual "Bins out this morning if they aren't yet" still comes, unless the task is ticked off. | A task of his own, due Wednesday at 8 PM. Made by his tap, so no second notification. |
| **No** | Sam's message, "Not this time." Needs you, for a day: "Sam can't take the bins" · "They're yours on Wednesday". Her reminders go on as before. | "You can't this time" |
| **No answer in time** | Needs you, for a day: "Sam didn't answer about the bins" · "They're yours on Wednesday". She can ask somebody else. On the evening itself one notification, unless somebody has them by then: "The bins are yours tonight" · "Nobody answered in time. Pickup is tomorrow." In Needs you, "Pickup is tomorrow" says "Sam didn't answer". | "This request has closed. It's back with Maya." The buttons are gone. |
| **Maya takes it back** | "Taken back" | "Taken back" |
| **Sam: "I can't after all"** | Sam's message, "I can't after all.", and the same as for a no. | First one question, from the action's `confirm`: `{ "title": "Tell Maya you can't after all?", "body": null, "yes": "Tell Maya", "no": "Not now" }`. Then his task is removed. |
| **Sam deletes his task** | One notification, unless the evening is over: "The bins are yours again". | The card says "You can't after all". |
| **Sam gives his task to somebody else** | "Dana has them". Given to Maya, they are hers, and she gets the usual notice about a task. | The button "I can't after all" is gone, and nothing reminds him any more. |
| **Done** | On Taken care of, under Done: "The bins are out". | His task is ticked. |

- **`confirm`** on a card's action means: ask with these words first, and send the action only after the yes. An app that doesn't know it sends at once, as before.
- **The yes and the task are one step.** If the task can't be made, the yes isn't recorded and Sam can press again.
- **Two answers at once:** the first counts. A yes at 6:00:01 is told that the request has closed.
- **An older app** shows the sentence without buttons. An answer in words doesn't count, so the job goes back to Maya. That is the safe side.
- **"Just this once"** is meant literally. The next pickup is Maya's again.
- **If Maya deletes the message** before an answer, she has taken it back. After Sam's yes, his task is what counts, and stays.
- **The notifications name nobody,** since they can show on a locked phone. In her quiet hours they wait in the app without a sound.
- **The request closes on time whatever happens:** with everything paused, or with the switch off.

### 7.1 What is new in Needs you and Taken care of

For apps that draw [the first part](./10-first-part-contract.md). An app that doesn't know them does what that page says for things it doesn't know.

| Where | What | How it works |
|---|---|---|
| Needs you, `type` | `your_week` | Section 5.5. |
| Needs you, action | `week_not_now`, with `week_id` | `POST /api/ai/week/not-now` with `{ week_id }`, then read the list again. |
| Needs you, `opens` | `week` | `pantopus://week`; on the web `/app/today/week`. |
| Needs you, `type` | `home_ask_back` | "Sam can't take the bins". No link; its button is `pickup_days`. For somebody who is away that evening it leads to the page about that instead ([contract 16](./16-home-while-away-contract.md), section 7). |
| Taken care of, `kind` | `home_ask` | A row in "Coming up", also while everything is paused, and in "Done today". |
| Taken care of, control | `take_back_ask`, whose `id` is the message | `POST /api/chat/items/act` with `{ "message_id": id, "action": "cancel" }`, then read the page again. |
| Notification, `type` | `home_ask` | Opens the chat. |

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
| The week and its rows, and what was done with each | One row of `AgentRequest`, which holds every other suggestion. The week's id is made from the person, the home and the Sunday, so two phones asking at once get one week. |
| The tasks | `HomeTask`, with the job's name in its `details`. `HomeTaskCreateReceipt` stops one person's doubles. |
| Who at home adds a job this week | One row of `AgentRequest` for each job that was added. Its id is made from the home, the Sunday and the job, so the database keeps one. |
| A request to Sam | The chat message itself, and one waiting row in `AgentRequest` for Maya with the time it closes. The index for "what is due" exists. |

Weeks and requests are deleted after 90 days by the daily clean-up. Deleting the account deletes them at once.

**Left out because it needs more:**

| Part | It needs |
|---|---|
| An answer from someone without an account | A new or changed table (section 8) |
| Choosing the day, the time or the kinds of job | Columns on the preferences |
| "Every Wednesday" | A new kind of standing rule: a changed check on a table |

**Elsewhere in the server:** the stored forecast grew from 7 days to 8. Both weather services already give more, and it costs nothing. The screens that use it still get 7. A task from Your week, or from a yes to the bins, is left out of other people's briefings and suggestions until they take it.

---

## 10. The model, and what it costs

**The first version has no model.** The rules in 5.1 rarely leave more than five jobs, the reasons are facts, and the message to Sam must be a fixed sentence. A model would have little to choose and one more way to say something untrue. It costs nothing, needs no change to the daily limit, and works when the AI is down.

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
| 409 | `PAUSED` | "Everything is paused. Resume on Taken care of first." |
| 409 | `CANT_ASK_NOW` | "This can't be asked any more. Your week has been brought up to date." Read the page again. |
| 409 | `ALREADY_ANSWERED`, `REQUEST_CLOSED` (in the chat) | "This was already answered.", "This request has closed." |
| 429 | `RATE_LIMITED` | "Too many tries. Wait a minute." |
| 503 | `WEEK_UNAVAILABLE` | "Couldn't load your week. Try again." |

Without the forecast there are no new outdoor jobs, and without the pickup days or a plan's requests no question about them. The page then has `problem`, and never says "A quiet week". When the home's record can't be read, there are no checks of its systems. A week that came out empty for one of these reasons is tried again ten minutes later. If the household's tasks or the person's own plans can't be read, there is no page (`503`), because it would offer what is already there.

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

From the server, with made-up people. The page on a Sunday evening (`days` holds all seven; two are shown):

```json
{
  "state": "ready",
  "id": "7b26cd1c-e8fb-5012-893c-5e630436a14a",
  "title": "Your week",
  "line": "March 1 to 7",
  "as_of": "2027-03-01T01:12:00.359Z",
  "time_zone": "America/Los_Angeles",
  "closes_at": "2027-03-04T08:00:00.000Z",
  "days": [
    {"date": "2027-03-01", "label": "Mon", "high": 59, "condition": "Partly Cloudy", "has": []},
    {"date": "2027-03-03", "label": "Wed", "high": 57, "condition": "Overcast", "has": [{"title": "Trivia night", "line": "6:30 PM", "link": "pantopus://plans/ac038a64-db2e-45ad-862f-4b915a5fe421"}]}
  ],
  "house": {
    "title": "For the house",
    "seen_by": "Sam will see these too.",
    "rows": [
      {"id": "5b1687c2-f48e-5320-81ae-050d0904d121", "title": "Test the smoke alarms", "reason": "One press of the button on each is enough", "date": "2027-03-02", "label": "Tue", "high": 61, "ticked": true, "state": "open", "note": null},
      {"id": "3b3841ad-0d1c-5d4e-881e-55514f213215", "title": "Have an electrician check the panel", "reason": "The electrical panel is about 49 years old, going by when your home was built", "date": "2027-03-03", "label": "Wed", "high": 57, "ticked": true, "state": "open", "note": null},
      {"id": "90112768-b4a3-5350-8f3c-997199d8d24f", "title": "Clean the gutters", "reason": "It looks dry on Saturday", "date": "2027-03-06", "label": "Sat", "high": 51, "ticked": true, "state": "open", "note": null}
    ],
    "added": null
  },
  "questions_line": "This sends a message, so we ask you first.",
  "questions": [
    {
      "id": "bins:2027-03-04:2027-02-28",
      "type": "ask_home",
      "title": "Ask Sam to take the bins?",
      "line": "You have a plan on Wednesday evening",
      "message": {"label": "Sam gets:", "text": "Can you put the bins out on Wednesday by 8:00 PM? Just this once. Please answer by Tuesday at 6:00 PM. After that it's back with Maya."},
      "people": [
        {"user_id": "3398bb6b-31b8-407b-a129-612a4c6f199f", "name": "Sam", "picture_url": null}
      ],
      "actions": [
        {"kind": "week_ask", "label": "Ask Sam", "style": "filled"},
        {"kind": "week_mine", "label": "I'll do it", "style": "plain"}
      ]
    }
  ],
  "problem": null,
  "end": null
}
```

A question about people who want to join, when the person knows them all:

```json
{
  "id": "plan:ac038a64-db2e-45ad-862f-4b915a5fe421",
  "type": "plan_request",
  "title": "Priya wants to join “Trivia night” on Wednesday",
  "line": "That makes 2 of you. Priya gets a message.",
  "message": null,
  "people": [{"user_id": "2f9d8c1e-6b1a-4f0e-9a53-7c1d2b3e4f50", "name": "Priya", "picture_url": null}],
  "actions": [
    {"kind": "plan_requests_accept", "label": "Say yes", "style": "filled", "plan_id": "ac038a64-db2e-45ad-862f-4b915a5fe421", "request_ids": ["09ac6ce8-28b8-46c8-9f48-a42dadf57528"]},
    {"kind": "plan_requests_decline", "label": "Not this time", "style": "plain", "plan_id": "ac038a64-db2e-45ad-862f-4b915a5fe421", "request_ids": ["09ac6ce8-28b8-46c8-9f48-a42dadf57528"]}
  ]
}
```

After "Add these 3": `state` is `ready` until the question is answered, then `set`, and `house.added` is

```json
{"id": "7070b7c9-23d2-52a5-8aac-5ed05c6d679a", "line": "3 added for the house", "seen_line": "Sam sees them too", "can_undo": true, "problem": null}
```

When one of them didn't work, `line` counts the others and `problem` says "One couldn't be added. Try again."

A thin week (here too `days` holds all seven):

```json
{
  "state": "thin",
  "id": "7b26cd1c-e8fb-5012-893c-5e630436a14a",
  "title": "Your week",
  "line": "March 8 to 14",
  "as_of": "2027-03-08T01:03:11.204Z",
  "time_zone": "America/Los_Angeles",
  "closes_at": "2027-03-11T08:00:00.000Z",
  "days": [],
  "house": null,
  "questions_line": null,
  "questions": [],
  "problem": null,
  "end": {"title": "A quiet week", "line": "Nothing to add for the house."}
}
```

In Needs you, and after Sam said no:

```json
{
  "items": [
    {"id": "your_week:7b26cd1c-e8fb-5012-893c-5e630436a14a", "type": "your_week", "group": "later", "title": "Your week is ready", "subtitle": "3 jobs for the house, 1 question for you", "line": null, "deadline": null, "hide_after": "2027-03-04T08:00:00.000Z", "link": "pantopus://week", "subject": null, "actions": [{"kind": "open", "label": "Take a look", "style": "plain", "link": "pantopus://week"}, {"kind": "week_not_now", "label": "Not now", "style": "plain", "week_id": "7b26cd1c-e8fb-5012-893c-5e630436a14a"}]},
    {"id": "home_ask:15c6cc2d-23c4-5595-8514-8b68bac89d26", "type": "home_ask_back", "group": "today", "title": "Sam can't take the bins", "subtitle": "They're yours on Wednesday", "line": null, "deadline": null, "hide_after": "2027-03-02T01:12:10.249Z", "link": null, "subject": {"type": "home", "id": "557d386c-b6cf-4c18-b6c1-260cb6b44620"}, "actions": [{"kind": "pickup_days", "label": "See pickup days", "style": "plain"}]}
  ]
}
```

On Taken care of, while Sam hasn't answered:

```json
{
  "id": "home_ask:15c6cc2d-23c4-5595-8514-8b68bac89d26",
  "kind": "home_ask",
  "title": "The bins, Wednesday",
  "line": "Waiting for Sam. Still yours unless Sam says yes by Tuesday at 6:00 PM.",
  "next_at": "2027-03-03T02:00:00.000Z",
  "state": "on",
  "why": null,
  "detail": {
    "sentence": "You asked Sam to put the bins out, just this once.",
    "next": "Sam can answer until Tuesday at 6:00 PM",
    "note": "After that the request closes and the bins are yours."
  },
  "lately": [],
  "controls": [
    {"kind": "take_back_ask", "label": "Take it back", "style": "plain", "id": "0c294a18-6052-43de-a619-6ec06ebbfbe7", "link": null, "on_row": false, "confirm": null},
    {"kind": "open", "label": "Open the chat", "style": "plain", "id": null, "link": "pantopus://chat/75347f6e-53c2-44f7-b682-34116eb43edf", "on_row": false, "confirm": null}
  ]
}
```

---

## 14. For the founder

1. **It comes on about one Sunday in seven for an owner's house, and once or twice a year in a rented apartment.** The way to more is a longer list of real jobs: which of [these thirty](./12a-more-house-jobs.md) should go in? *Until you answer: it stays rare.*
2. **Whom may Pantopus suggest asking?** I left out anyone the household marked as a child or a teenager. Many homes would want to ask their teenager to take the bins. *Until you answer: neither is suggested.*
3. **The privacy page.** Before this goes past chosen accounts, it should say that once a week Pantopus looks at the household's tasks, its pickup days, the home's age and systems, the person's plans and the weather to prepare suggestions. The words are yours.
4. **People who live together but aren't connected on Pantopus.** You said people can ask each other for things in a chat when they are connected, so Sam can only be asked if he and Maya are connected. May people at the same home be asked without that? *Until you answer: no.*

## 15. Weak spots to know about

- **The counts in section 1 are a calculation, not real homes.** The first real Sundays will show it.
- **An ordinary household member can see a job but not tick it off** or take it, unless they manage the home's tasks. That is how household tasks work today for anything nobody has. So "for anyone at home" is in practice Maya's, until she gives it to someone.
- **A home is only as well known as its record.** A home added without saying what kind it is counts as a house.
- **Whether someone owns the home** is what they said when they added it, or what was confirmed.
- **A task already added stays on its day,** also when rain comes after all.
- **"In a rented apartment" two jobs come round** and round: the smoke alarms, and the flashlights and batteries.
- **Few people have a plan on Pantopus on bin night,** so "Ask Sam" will be rare at first.
- **The card in the chat** is in `dev` for all three apps since today, but not in the phone apps in the stores. Until it is, Sam sees only the sentence and can't answer with a tap.
