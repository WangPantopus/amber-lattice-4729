# Home while you're away

**For:** the sessions that build part 5 of section 9 in [the build plan](./09-build-plan-first-part.md).
**Status:** agreed on December 24, 2026, with the defaults of section 14. The server is built, behind a switch that is off everywhere. [What the next parts need](./13-what-the-next-parts-need.md) says what was left out and why.
**The screens:** the lower half of "trip", and "away", in the drawings (08), under section 9 of 07. **The trip itself, with its flight, hotel and dinners, is not in this part.** It needs a table of its own, and so the founder's yes.

## Changes

Anything that changes after this page is agreed is listed here with its date and reason. Fields are added, not renamed.

- **December 25, after the second round of the phones' check:**
  - **It is always said which home** (sections 4 and 7). Somebody with two gave the dates for the wrong one, and nothing told them. New: `home.line`, "14 Alder Lane, Camas". Show it under the title.
  - **Dates for both homes** are two trips, also on the same days. New: `others`, and `?id=` for the page of one of them. On Today the line is about the home where something is open.
  - **A no while they are away is said once** (section 7). "Sam can't take the bins" leads to this page now, and the line about home leaves those bins out. On the page the row says "You could ask somebody near you in a chat." with "Open Messages".
- **December 24, while building it, with the shapes the website's session had drawn up:**
  - **Everybody in `people` has `says` and `line`.** `says` is exactly what they get; `line` is what else to know before asking.
  - **A task given to somebody** brings them the notice that exists, with its fixed words: "A Home task was assigned to you. Open Pantopus to view the current task details." So `says` has those, not the sentence of section 4, and `line` names what they see: "Sam sees “Water the plants” and its day, Wednesday, March 10."
  - **The `id` of a row about the bins changes every day,** as the words do: `bins:2027-03-11:2027-03-07`. Send back the one on the screen. An older one answers `409 CANT_ASK_NOW`, and nothing goes out.
  - **"It can wait" has an undo:** `away_show`, `POST /api/ai/away/show` with `{ "id", "row_id" }`.
  - **"Take it back" carries `message_id`,** and "Open the task" carries `note` for a task that comes back: what to say before it opens.
  - **`alone`:** `{ "line", "label", "link" }` for somebody who lives alone, else `null`. `turn_on` has the `id` of its own trip, for "Leave them off".
  - **`as_of` and `time_zone`** are on the page, as on the others. Its times are those of the home.
  - **The day they leave counts, the day they are back doesn't.** They are home that day.
  - **"Sam has this"** for a task, "Sam has them" for the bins. A row that comes back names the days that are open: "Nobody's yet on March 10 and 11".
  - **A standing pickup reminder for somebody at home** covers the bins: "Sam gets a reminder". Not when everything is paused for whoever set it, when Sam turned home reminders off, or when it is for other kinds of pickup only.
  - **Bins this person said yes to for somebody else** are "Yours", with "Open the chat": only the two of them can change that.
  - **Before the bins can be asked for,** the row says so (`ask_line` since the last change below).
  - **Only tasks that everyone at home sees** can be given from here. For the others there is "Open the task".
  - **In `goes_on`** every row has one control: `pause`, `turn_on` for what was paused from here, or `open`.
  - **In Needs you,** "Sam can't take the bins" says "Nobody has them on Wednesday" to somebody who is away then, instead of "They're yours". It is `private: true` then, and only for apps that send `away`.
  - **With the switch off,** something paused from here still brings the page back once, with only `turn_on`: "What you paused".
  - **`home_clock.times_line`** is `null` in the rare case that the server doesn't write its times for the home either.
  - **After a cancellation** the reminder lasts three days from when the server sees it, within the hour.
- **December 24, after a review of the server:**
  - **Who has something** is somebody who still lives there or stays there on that day: a yes or a task of somebody who left counts no more, and a guest's only for as long as the stay lasts.
  - **Today counts only the days that are left.** On the page a task from yesterday that nobody did is still there; a past day of one that comes back isn't. While such a task is open, `away` is `null` instead of "Everything on the list has someone".
  - **"Turn these back on?"** asks only about what is still off from that trip. Turning something on ends it for every trip, and pausing it again for the next one doesn't bring the last one's question back.
  - **Two trips in a row:** the letters wait until the end of the second, and `mail_line` says so.
  - **The log** says neither who opened or used this page nor from where.
- **December 24, after holding this page against the server.** What was missing is built:
  - **What "Pause" says first** comes from the server, in the control's own `confirm`: `{ "title", "body", "yes", "no" }`, as on Taken care of.
  - **Pickup days somebody may not look up** are said to be missing, as the tasks are, and "Everything on the list has someone" doesn't show then.
- **December 24, what the server does that this page didn't say:**
  - **Where a request was asked from is kept nowhere.** That is safer than keeping it. So `asked_line` counts requests from Your week too.
  - **`device_time_zone` isn't needed:** all times are those of the home. `time_zone` is `null` without a trip.
  - **While somebody else at home is asking** for the same bins, the row says "Nobody's yet", without "Ask".
  - **With everything paused,** `goes_on` lists only what was paused from here.
  - **Every tap answers with the whole page.** `away` and `home_clock` are missing without the switch, and `asked_line` and `nothing_line` are `null` when the list can't be read.
- **December 24, decided by the lead: the bins can be asked for under the same rule from both places** (section 5). Whatever the person asked can notice is the same: the days, the pickups, a reminder at home, and that nobody is asked who is out with the asker that evening.
  - **`ask_line`**, new on every row about the bins, a sentence or `null`: "You can ask Sam from Sunday at 5:00 PM", or "These can't be asked for here any more. You can write to Sam in a chat." **Show it where the button would be.** `who` no longer says from when.
  - **"Nobody has the bins"** is the notice for somebody who is away when a yes falls through, instead of "The bins are yours again"
- **December 24, after the fresh check.** Agreed, and being built on the server. **New for the apps:** `away_row` on Taken care of (section 4), and Today without "You're all set." while something at home is open (section 7). The rest is other words from the server:
  - **A tick never promises for somebody else.** `ticked`, new on every row, says where a tick may be drawn (section 4). "Sam has this" becomes "On Sam's list". Once Sam has said yes to a request: "Sam said yes". Two people who are away at the same time each read the other's name, and that must not sound like more than it is.
  - **A task of a day that went by and isn't ticked off** is `open`: "On Sam's list, not ticked off yet". For one that comes back: "On Sam's list. Wednesday's isn't ticked off yet", and as before when no later day of it falls within the trip. Today counts it: "1 thing from Wednesday isn't ticked off".
  - **"… have nobody yet"** counts only what nobody has. The person's own are "yours": "1 thing on the list has nobody yet, and 2 are yours".
  - **Your week moves on** to the next pickup of that week with a plan on its evening, once the first has been asked about. So two requests in one week can come from both places.
  - **A pickup reminder at home counts for every kind of pickup,** as the reminder itself does.
  - **The bins are named** where the kind is known, the same from both places: "Garbage" or "Recycling" as the row's `title`, and "Can you put the recycling out on Thursday by 8:00 PM? Just this once."
  - **Giving a task:** `line` ends with "Sam isn't told that you're away". The app writes "Sam gets:" above `says`.
  - **A failed read** of the dates or the standing reminders makes Today `partial`, as every other failed read does.
  - **"Your week is ready"** doesn't lead Today while the person is away.

---

## 1. What we can do today, and what we can't

Read from the code in `dev` on December 24, 2026. How many people give their travel dates is not known from here.

### What there is

| What | How it works today | Use it? |
|---|---|---|
| **Travel dates** | In Mail, under "Hold my mail": one home, the day they leave and the day they're back. Their own Pantopus letters wait until that morning. No notice goes to anyone. The postal service isn't stopped. | **Yes.** The only place where someone says they are away. |
| **Household tasks** | With a day, and with a person or for anyone. One can be given to somebody at home, who gets the usual notice. Some come back every day, week or month, and the next one is made only when the last is due. | **Yes** |
| **Pickup days** | Set by the household | **Yes** |
| **Asking someone at home to take the bins** | Built with Your week, for an evening when the person has a plan | **Yes,** with a change for both (section 5) |
| **Their plans** | Those they host or are in | **Yes** |
| **What Pantopus does by itself** | The rows of Taken care of, with their next time | **Yes** |
| **Pets and packages** | Lists of the household, switched off for launch. Nobody can be given either. | **No.** A task does it: "Feed Biscuit", for Sam, one for each day. |

### What is drawn and has no source

| Drawn | Why not | Instead |
|---|---|---|
| "Denver", "Fly at 2:10 PM · $284", "Dinner with the team" | No trip and no flight anywhere, and we read no bookings | "Away March 9 to 12" |
| "Biscuit: Sam is feeding and walking" | Nobody can be given a pet | "Feed Biscuit, Tuesday to Friday: Sam", when those tasks exist |
| "Packages: Priya next door is picking up" | A neighbor isn't in the household, so can't be given a task or asked here | Not in this part. The person can ask in a chat, in their own words. |
| "Home is covered" | We know the household's list, not the house | "Nothing on the list is open" (section 7) |
| "Weekday coffee: off until Monday the 15th" | No regular orders, and Pause has no end date | What Pantopus goes on doing, with "Pause" (section 6) |
| "Union Station, Denver", "You're free until 9:45", "a 12-minute walk" | We don't follow where someone is, know their calendar, or know walking times | Nothing |

---

## 2. The rules

1. **That a home is empty is never told to anyone.** Nobody else at home, nobody who is asked, no business, no neighbor and nobody who writes to them learns that the person is away, from when, until when, or why they ask.
2. **What is missing tells as much as what is said.** So a request made from here has exactly the words, the deadline and the data of one made from anywhere else (section 5).
3. **Someone who is asked learns the job and its day,** as with any task. Four tasks on four days do say something, so the page tells the person before they give them: "Sam sees which days these are."
4. **If Sam gave travel dates too, the page doesn't say so,** and doesn't leave Sam out. Sam can say no.
5. **It never leaves the app's own screens.** No notification, no widget, no Lock Screen card, no answer from Siri, no email. Items here carry `private: true`, and go only to apps that say they know `away`.
6. **The assistant doesn't get it.** The dates and this page go into no conversation and to no language model.
7. **Nothing is sent before a tap,** with the exact words shown, one person at a time.
8. **"Sam said yes" only after Sam's yes.** A task that is Sam's is "on Sam's list": whether Sam does it, or is there, nobody knows.
9. **Pantopus promises nothing about the house.** It says what is on the household's list, and that it knows no more than that.
10. **Nothing stops by itself.** The person pauses what they want paused.

---

## 3. The switch

`home_while_away`, a row in `FeatureFlag`, off everywhere. The part shows only when `taken_care_of` is on too, and where the Mailbox is on, since the dates live there.

**Off stops only what is new.** Nothing can be asked, hidden or paused from here any more, and the page is gone: `404 AWAY_OFF`. Two things go on until they are done: requests already sent can be answered and end on time, and what was paused from this page still comes up as "Turn these back on?" (section 6).

**Pause all changes nothing here:** nothing on this page happens by itself.

---

## 4. The page

`GET /api/ai/away`, signed in. It never changes anything. It is about the one home the travel dates name, also for someone with two. **With dates for both, `?id=` says which trip,** by the `id` of `others`. Without it, or with one that is over, it is the trip they are on, else the next: the same one Mail shows.

It is opened from the travel dates ("See what's happening at home while you're away"), from the item in Needs you, from the line on Today, and from Taken care of.

**On Taken care of,** `GET /api/ai/taken-care-of` carries `away_row` while the switch is on for the person: `{ "title": "Going away?", "line": "See what falls in those days at home.", "link": "pantopus://away" }`. It is the last row of the page, below everything else, and also there when the page is otherwise empty. **The words are always the same,** with or without travel dates, so whoever looks over the person's shoulder learns nothing. The key is missing with the switch off.

| Field | Type | What it is |
|---|---|---|
| `state` | `"none"`, `"ahead"` or `"away"` | No dates · not left yet · away now |
| `id` | string | Sent back with every action |
| `title`, `line` | string | "Away March 9 to 12" · "Only you can see this page." |
| `home` | `{ id, name, line }` or `null` | `line`: "14 Alder Lane, Camas". **Always shown under the title.** `null` without dates. |
| `others` | `{ id, title, line, link }[]` | Dates for another home too: "Away December 27 to January 3" · "9 Cedar Way, Camas". `link` is `pantopus://away?id=…`, and opens the page of that trip. Empty for almost everyone. |
| `rows` | Row[] | What falls in those days at home, by day |
| `asked_line` | string | "You haven't asked anyone." · "You asked Sam about the bins. We didn't say why." |
| `mail_line` | string | "Your letters wait until the morning of March 12." |
| `plans` | `{ title, line, link }[]` | "Saturday walk" · "You host it on March 11. Change or cancel it?" |
| `goes_on` | Row of Taken care of [] | What Pantopus would do by itself in those days (section 6) |
| `turn_on` | `{ title, rows }` or `null` | What to turn back on after a trip (section 6). At the top of the page, whatever `state` is: the next trip may have begun. Only on the page without `?id=`, or for the first trip. |
| `nothing_line` | string or `null` | "Nothing is on the household's list for those days." |
| `problem` | `{ title, line }` or `null` | "We couldn't check everything" · "Try again in a while." |
| `actions` | Action[] | "Change the dates" (`open`), "Add something" (`open`, the home's tasks) |

With `none`, only `title` ("Going away?"), `line` ("Give the days, and see what falls in them at home.") and "Give the dates".

**Row**

| Field | Example |
|---|---|
| `id`, `kind` | `bins` or `task` |
| `title` | "The bins" · "Water the plants" |
| `day` | "Wednesday, March 10" · "Every day" |
| `who` | "On Sam's list" · "Sam said yes" · "On Sam's list, not ticked off yet" · "Yours" · "Nobody's yet" · "Waiting for Sam" |
| `state` | `covered`, `waiting`, `open` or `hidden`. "Yours" is `open`: they won't be there. So is a task of a past day that isn't ticked off, whoever has it. |
| `ticked` | `true` only when somebody really said yes, or it is done: "Sam said yes", "Done". `false` for everything else, also for "On Sam's list" and "Sam gets a reminder". **The apps draw the green tick by this field alone,** never by `state`. |
| `actions` | Below |

**What is in `rows`:**

- **Tasks** with a day in the window: the person's, nobody's, and those others have, as far as this person may see them. A task without a day isn't there.
- **A task that comes back** counts on each day it falls on, also where the next one hasn't been made yet. It is one row, and as good as its worst day: if one of those days is nobody's, the row is `open`.
- **The bins** for each evening before a pickup on which the person is away, only where the household set its days. A pickup on the morning after they leave counts by the evening before.

| Button | On | What it does |
|---|---|---|
| "Ask Sam" (`away_ask`, with `people`) | the bins, `open`, on the days Your week is open (section 5). Otherwise `ask_line` says when, or that it can't be. After a no, or no answer, with nobody left to ask: "You could ask somebody near you in a chat.", and "Open Messages" (`open`) among the actions | Section 5 |
| "Give it to Sam" (`task_give`, with `home_id`, `task_id` and `people`) | a task, `open`, that doesn't come back, and only when this person may change it | First says "Sam gets a notice: you gave them ‘Water the plants’, due Wednesday." Then the request the apps have: `PUT /api/homes/{home}/tasks/{task}` with `assigned_to`. |
| "Open the task" (`open`) | a task that comes back, or that this person may not change | For one that comes back the page says first: "If you give this one to Sam, Sam has only this one. The ones after it stay as they are." A new person or a new day on such a task counts for that one only. (Until December 25 it stopped the ones after it.) |
| "It can wait" (`away_hide`) | any `open` row | `POST /api/ai/away/hide`. The row moves to the end, as "You said it can wait". The task stays as it is. |
| "Take it back" (`take_back_ask`) | `waiting` | As in Your week |

**Someone who lives alone** has no "Ask" and no "Give". The page says: "Nobody else is in your household on Pantopus. You can ask someone you know in a chat." with "Open Messages".

---

## 5. Asking for the bins

The request of [Your week](./12-your-week-contract.md), section 7: the same person's rule, the same chat, the same yes that makes a task. **It must look the same from both places,** or its words would tell Sam that Maya is away. Today they would: "or Maya will do it" is untrue for someone who is away, and leaving it out says so.

So both get the same changes. The code of Your week and contract 12 change together, when this part is built:

| | Today | For every request, from either place |
|---|---|---|
| **The words** | "Just this once. Please answer by 6:00 PM that day, or Maya will do it." | "Just this once. Please answer by Tuesday at 6:00 PM. After that it's back with Maya." |
| **The time to answer** | 6 PM on the evening of the bins | 6 PM two days after asking, or 6 PM on the evening of the bins if that is sooner |
| **The card once it has closed** | "This request has closed. Maya will do it." | "This request has closed. It's back with Maya." |

- **On the days Your week is open,** from both places: from Sunday at 5 PM until Wednesday, for the pickups of that Monday to Sunday. The page works while somebody is away, so they can ask on Sunday from where they are. A request on any other day could come only from this page, and whoever gets it would know why. The server holds to it when somebody taps too: `409 CANT_ASK_NOW`.
- **A Monday's pickup** can't be asked for from either: its evening is the Sunday itself.
- **A pickup reminder at home:** when somebody else who is there that evening gets one for these bins, they are covered, and nobody is asked from either place. Any other (paused, for other bins, or the asker's own) is no reason not to ask, in both. Before, Your week didn't ask as soon as the home had any reminder.
- As today, it can't be asked after 4 PM on that evening, nor when Sam wouldn't have two waking hours to answer. Then the row has no "Ask".
- **Where it was asked from is kept nowhere.** Not in the message or its data, which Sam's app can read, and not on the server.
- **`POST /api/ai/away/ask`** with `{ "id", "row_id", "user_id" }`. It looks at everything again before it sends, as `POST /api/ai/week/ask` does.
- **No answer:** the row is `open` again, "Sam didn't answer", and she can ask someone else. In Your week, the notice "The bins are yours tonight" goes out on the evening itself, as today, and not when the time to answer ends. So the server's row stays `waiting` until that evening, and sends nothing if somebody else has said yes by then. Someone who is away gets none.
- **"I can't after all"** and a deleted task open the row again, and Needs you says so, also while she is away.
- **Two pickups in one trip** are two rows and two requests. Your week asks about the second too once the first is asked, when there is a plan on that evening as well.
- **What Sam could still work out:** Your week asks only for an evening with a plan, this page also without one. Somebody who knows that, and knows that the asker has no plan that evening, could wonder. Sam can't see whether the asker has a plan of their own, so the request proves nothing. The lead decided on December 24 that it stays so.
- **Requests are found by the day of the job,** not by when they were sent. Today the server looks at those of the last ten days.
- A household that asked in Your week for the same pickup sees that answer here, and the other way round. **It needs the switch `your_week` too:** without it every such request would come from this page, and so tell whoever gets it that the asker is away.

---

## 6. What goes on without them

`goes_on` lists what has a time in the window: a weekly plan that posts again, a plan set to repeat, a check-back, a pickup reminder for someone at home. Each as on Taken care of.

**"Pause" here is `POST /api/ai/away/pause`** with `{ "id", "rule_id" }`. It does what the control on Taken care of does, and remembers that it was done from this page. The page says first: "It stays paused until you turn it on again. We'll remind you when you're back." What has no pause of its own, such as a plan set to repeat, opens its page.

**When they're back, or as soon as the travel dates are canceled,** Needs you has one item for three days: "Turn these back on?" · "Saturday walk, and 1 more" · "Take a look". It opens the page, whose `turn_on` has a "Turn on" for each thing paused from this page that is still off and still exists. "Leave them off" (`POST /api/ai/away/done`) ends it, and so does turning on the last one.

An end date for a pause would replace this. It needs one new column, and is question 9 in [the overview](./13-what-the-next-parts-need.md).

---

## 7. On Today

`GET /api/ai/needs-you?view=today` gets two more fields, both `null` most of the time.

**`away`,** while away and only for apps that send `away` in `opens`: `{ "title": "At home", "line", "link": "pantopus://away", "private": true }`. **For somebody with two homes `title` names it:** "At 14 Alder Lane". Away from both, it is about the one where something is open, and `link` opens that trip (`pantopus://away?id=…`). The line is the first of these that is true for the days that are left:

| When | Line |
|---|---|
| A part couldn't be read | `away` is `null`. Nothing is said. |
| A row is `open` | "2 things on the list have nobody yet" · "2 things on the list are yours" · of a day that went by: "1 thing from Wednesday isn't ticked off" |
| A row is `waiting` | "Waiting for Sam's answer about the bins" |
| Every row is `covered`, or the person said it can wait | "Nothing on the list is open" |
| No rows | "Nothing is on the list until Friday" |

**What stands in Needs you already isn't in this line.** When Sam said no to the bins, or didn't answer, and the person won't be there that evening, the item says it: "Sam can't take the bins" · "Nobody has them on Wednesday" · "Take a look", which opens this page. The line then counts only the rest, "1 other thing on the list has nobody yet", or isn't there. "It can wait" on the page ends the item too.

**While a row is `open`, "You're all set." isn't said.** `away` then has `"open": true`, and `quiet` is `null` although `state` is `quiet`: the line about home stands in its place.

**`home_clock`,** whenever the phone's time zone tells another time than home's, with or without travel dates: `{ "time_zone": "America/Los_Angeles", "label": "at home", "times_line": "Times here are the time at home." }`. The clock runs in the app: "7:02 AM at home". The server writes its times for home, so `times_line` belongs beside Needs you when the zones differ. Today nothing says so.

**In Needs you,** two items, both optional (step 5), after everything else, `private: true`, link `pantopus://away`, name `away` in `opens`. They are never counted in `elsewhere`: an app that doesn't know them is told nothing.

| `type` | When | Words |
|---|---|---|
| `away_ready` | From two days ahead until they leave, while a row is `open` | "Before you go" · "2 things on the list at home have nobody yet", with two homes "… on the list at 14 Alder Lane …" · "Take a look" |
| `away_back` | Section 6 | "Turn these back on?" |

**Around you and Finding things** keep showing home. "Use my location" in Finding things works anywhere, for one answer, as today.

**Offline:** the pages the phone has stay, with "You're offline. This is from 8:02 AM". **With the day when it isn't today:** "This is from Tuesday, 8:02 AM." Android does that already. The iPhone and the web show only the time. Nothing can be asked, given or paused offline.

---

## 8. When it can't answer

| Status | Code | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | |
| 404 | `AWAY_OFF` | The switch is off |
| 404 | `AWAY_GONE` | The travel dates were canceled or are over, and it isn't about `turn_on`. Read the page again. |
| 409 | `CANT_ASK_NOW` | Something changed since the page was read. Nothing went out. Read it again. |
| 409 | `RULE_GONE` | What should be paused doesn't exist any more. Read it again. |
| 429 | `RATE_LIMITED` | |
| 503 | `AWAY_UNAVAILABLE` | "We couldn't check what's happening at home." with "Try again" |

---

## 9. What is new in the database

**No new table and no new column.** One migration with the switch.

What was hidden, asked and paused from this page is kept in one `AgentRequest` row for each trip: `origin` `nudge`, `kind` `away`, `status` `done`, its id made from the travel dates' own id. It holds no dates and no place. It is deleted 30 days after they're back, or when "Turn these back on?" is over for a trip that was canceled, and with the account. The daily clean-up has to read the travel dates for that. Requests already sent stay: somebody said yes to them.

---

## 10. What it costs, and limits

Nothing per use: no new service, no language model. 60 reads and 30 taps a minute for each person, as for Your week. The page answers within 1.5 seconds, each part with its own limit. A part that is late gives `problem`.

---

## 11. The sentences the apps hold

| Where | Words |
|---|---|
| The door to it, under the travel dates | See what's happening at home while you're away |
| Headings | At home · Your plans · Pantopus goes on with |
| Buttons | It can wait · Give the dates · Leave them off |
| It didn't go through | That didn't save. Try again. |

Everything else comes from the server.

---

## 12. Checked before it counts as done

- With the switch off, Mail, Needs you, Today and Taken care of are as before.
- **Nothing anyone else can read tells of the dates.** Every answer of the server is compared before and after they are given, for someone at home, a connection, a business and a stranger: tasks, home, chat, notifications, plans, mail, activity. Whatever differs is repaired before this part comes on for anyone.
- A request from here and one from Your week are the same, field by field, in the message, its data, the closed card and the notices.
- Nothing of this page shows on a widget, the Lock Screen, in Siri's answer, or in what the assistant is given.
- "Nothing on the list is open" never shows when a part couldn't be read, when a yes was taken back a second ago, or when a day of a task that comes back is nobody's.
- A task that comes back still comes back after everything this page can do.
- Travel dates that are changed, shortened, canceled after something was paused, or run into a second trip within three days.
- The switch turned off while something is paused, or while Sam hasn't answered.
- A trip across a change of the clocks, and one in another time zone: every time says whose it is.
- Someone who lives alone, someone in two homes, two people who go together, and a member who may not change tasks.

## 13. An example

**Two days before leaving** (`GET /api/ai/away`)

```json
{
  "state": "ahead", "id": "3e8b…", "title": "Away March 9 to 12", "line": "Only you can see this page.",
  "home": { "id": "5d0c…", "name": "Alder Lane", "line": "14 Alder Lane, Camas" },
  "others": [],
  "rows": [
    { "id": "task:7d5f…", "kind": "task", "title": "Water the plants", "day": "Tuesday, March 9", "who": "On Sam's list", "state": "covered", "actions": [] },
    { "id": "bins:2027-03-11", "kind": "bins", "title": "The bins", "day": "Wednesday, March 10", "who": "Nobody's yet", "state": "open",
      "actions": [
        { "kind": "away_ask", "label": "Ask Sam", "style": "filled", "people": [{ "user_id": "b1c2…", "name": "Sam", "picture_url": null }] },
        { "kind": "away_hide", "label": "It can wait", "style": "plain" }
      ] }
  ],
  "asked_line": "You haven't asked anyone.",
  "mail_line": "Your letters wait until the morning of March 12.",
  "plans": [], "goes_on": [], "turn_on": null, "nothing_line": null, "problem": null,
  "actions": [{ "kind": "open", "label": "Change the dates", "style": "plain", "link": "pantopus://mailbox/vacation" },
    { "kind": "open", "label": "Add something", "style": "plain", "link": "pantopus://homes/5d0c…/tasks" }]
}
```

## 14. Questions for the founder

None holds up the building. Each has a default until you answer.

1. **Is Mail the right place to say "I'm away"?** The dates also hold their Pantopus letters. Default: yes, since nothing new has to be stored. A place of its own comes with trips.
2. **The words to Sam change from "or Maya will do it" to "After that it's back with Maya",** in Your week too. Default: yes, because one sentence has to be true whether or not she is away.
