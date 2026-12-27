# Your week, ready

December 23, 2026 · Status: design for founder review. Nothing here is built.

The founder asked for Pantopus to act for people without being asked first: shopping, services, posting, organizing, Mail and cards. This is the first step. Once a week Pantopus prepares what it can, and the person approves it. The [screens](https://claude.ai/artifact/DsZyg1MSzJ84QuRhYJCn9V) are on a private canvas. The names and tasks in them are made up.

## What the person gets

On Sunday at 5 PM a notification says "Your week is ready". It opens one page:

- **The days ahead:** seven days with the forecast, and a dot on each day that has something.
- **Approve together:** up to five things that stay inside the household, already ticked. One button approves the ticked ones. Undo puts them back.
- **Yours to send:** up to three things other people will see, such as a message to a plan's guests. Each opens on its own and goes only when the person sends it.

Every row says why it is there ("You set Thursday as your pickup day"). Tapping Edit changes the day or the person, leaves the row out this week, or stops that kind of suggestion.

If there are fewer than two things worth doing, nothing is sent that week.

## The rules

1. **Nothing is added or sent before a tap.** One tap may approve several listed things, but only things that stay in the household and can be undone.
2. **Anything another household sees goes one at a time,** with its full words on screen first.
3. **No money.** Nothing on this page orders, books or pays.
4. **It reads only what the privacy page allows for suggestions.** Mail, chats, Moments and the Wallet are read only when the person asks, so they are left out, and so are bills that arrive by Mail.
5. **The server chooses what may appear, and the model never acts.** The server finds the candidates and builds each card with its real checks. The model orders them, writes the reasons and drafts the message.
6. **It says only what it knows.** A pickup day appears only if the household set it.

## What it can prepare

| Row | Where it comes from | Group | Exists today |
|---|---|---|---|
| An overdue task, moved to a better day | Household tasks | Approve | Yes, in Monday's overdue nudge |
| A task this week nobody has taken | Household tasks | Approve | Yes, in the same nudge |
| Bins out the night before pickup | The household's pickup days | Approve | The task card exists; choosing it is new |
| A seasonal job for this month | The seasonal checklist | Approve | Yes, in "plan our year" |
| A reminder before a policy, warranty or lease ends | Home papers the person added | Approve | Yes, in the paperwork nudge |
| A message to a plan's guests, with the day's weather | The person's plans and the forecast | Send | The message card exists; the weather nudge uses it from 48 hours before |
| People waiting to join a plan | The person's plans | Send | Yes |
| A card for a day that is near | The card occasions | Send | The card pages exist; choosing the day is new |

Left for later: orders and bookings (step 3), birthdays (Pantopus stores no dates for other people yet), and new Pulse posts written unasked.

## How it fits what is there

**Reused as it is:** the nudge engine (the Suggestions switch, quiet hours, "Fewer like this"), the action cards, the `AgentRequest` and `AgentStep` records, and Today's Needs you card.

**On Today:** one more row in Needs you, "Your week is ready". No tab and no layout changes.

**Limits it keeps:** it counts as one of that day's two nudges. When it has gone out, Monday's overdue nudge stays quiet, because the same tasks were already offered. The bins row is left out when a standing pickup reminder already covers that night.

**Who gets it:** people with Suggestions from Pantopus on and a home, behind a new `week_plan` switch (off, chosen accounts, or everyone).

**When it ends:** the page can be used through Wednesday. A row whose day has passed goes earlier.

**Two people in one home** each get their own page. When a page opens, and again on approval, the server checks the household's list and marks a job someone already added as "Already on the list".

## What has to be built

### Phase 1: in the apps people have now (server only)

The plan arrives in the assistant conversation as up to three cards, with a button on each row. It uses requests the store apps already accept, so it needs no app release. There is no "Approve all" yet.

- A `week_plan` nudge kind and a job that runs it at 5 PM Sunday on each person's own clock.
- One model call per person per week. If the call fails or is over its cap, the plan goes out in plain words without a drafted message.
- Needs you shows the counts under the title. Today it would show only the date.

### Phase 2: the page

- The page on iPhone and Android, opened from the same notification. Older apps keep opening the conversation. The web comes after the phones, since it shows no suggestions today.
- Three requests: approve the ticked rows, undo, and save an edit to a row. The server runs each row from its own stored copy, as the person, through the same task functions the app uses.
- A settings page: on or off, the day, the time, and which kinds to suggest. This needs one additive migration on the notification preferences.

### Step 2, after this: "Always do this"

When someone approves the same kind of thing several weeks in a row, Pantopus offers to make it a standing rule. It gets its own design and approval.

## Things found in the code that shape this

| Found | What it means here |
|---|---|
| The stored forecast covers 7 days starting today (`weatherkit.js`, `openMeteo.js`) | On Sunday it ends on Saturday. The page needs 8 days, or next Sunday shows no weather and no outdoor job can be moved there because it looks dry. |
| That forecast is by day, and days ahead it can change | The plan speaks of the day, never the hour, and doesn't suggest moving a plan. The weather nudge, from 48 hours before, still does that. |
| A card built in the background can't start a repeating task (`nudgeCard` in `engine.js`) | Tasks from the plan happen once. Repeats wait for "Always do this". |
| A task added from a background card carries no request id | In phase 1 a retry after a lost answer could add a task twice. Phase 2 sends the row's id, so a retry returns the same task (`create_home_task_with_receipt`). |
| Someone given a task is notified as part of adding it | Undo removes the task, but the notification has already gone. The page says so before and after. |
| A card with rows counts as finished only when every row is done | Approving three of four would leave the row on Today, so approving also closes the rows left unticked. |
| Background model calls are capped at 3,000 a day for everyone | The plan and the morning brief are two calls in one day, so the cap is reached at about 1,500 people. Raise `AI_BACKGROUND_DAILY_CALLS` before then. |

## Checking it

Use a local server and database with two people in one home, on the iPhone app, the Android app and the older conversation view:

- Approve some of the rows, relaunch, and see the tasks on both people's lists.
- Undo, and see the old due date back and the new tasks gone.
- Approve the same job from both accounts, and see it once.
- Lose the connection during approval, try again, and see no doubles.
- Turn Suggestions off, mute the kind, and set quiet hours over 5 PM.
- Put instructions to the assistant inside a task title and a plan note, and see that nothing follows them.

## How we will know it works

All of this can be counted from the records the assistant already keeps, with no one's words:

- the share of plans where at least one thing is approved;
- rows approved, left out and undone, by kind;
- "Fewer like this" taps, and people who turn Suggestions off within a day.

Set targets after four Sundays of real numbers. "Always do this" should wait until most rows of a kind are approved and few are undone.

## Decisions for the founder

| Decision | Recommendation |
|---|---|
| One tap approving several things. On October 20 you decided every action waits for the person's tap | Yes, for things that stay in the household and can be undone |
| A new page, "Your week", opened from Today | Yes, with no change to the tabs or Today's layout |
| When it arrives | Sunday at 5 PM, an hour before the evening briefing's usual time |
| Who gets it first | Your own account, then chosen accounts, then everyone with Suggestions on |
| The privacy page, which names a morning brief and up to two nudges a day | Add the weekly plan by name before it goes past chosen accounts; the words are yours |
| Bills that arrive by Mail | Leave them out for now. Including them means reading Mail unasked, which the privacy page says we don't do |

## Not checked

- How many people have Suggestions on in production.
- What one plan costs in model use. The first weeks' request log will show it.
- How a card with five mixed rows looks in the store apps on a real phone.

## For developers

| Part | Where |
|---|---|
| Sending, limits, "Fewer like this" | `backend/services/ai/nudges/engine.js` |
| The morning brief, the closest pattern for one model call over server-built facts | `backend/services/ai/nudges/brief.js` |
| Overdue tasks and papers | `backend/services/ai/nudges/home.js` |
| The days ahead, with Mail left out unless the identity check passed | `backend/services/ai/readToolsSchedule.js` |
| Cards, and "plan our year" | `backend/services/ai/actionCards.js` |
| What was done on a card | `backend/services/ai/cardState.js` |
| Rules that run on their own | `backend/services/ai/rules.js` |
| Needs you | `backend/services/ai/needsYou.js`, `TodayNeedsYou.swift`, `NeedsYouCard.kt` |
| Tasks: permission checks and safe retries | `backend/services/homeRecordService.js` |

Related: the [agent design of October 4](../pantopus-agent-product-design-2026-10-04.md) and the [phase 3 contract](../ai-assistant-phase3-contract-2026-10-22.md).
