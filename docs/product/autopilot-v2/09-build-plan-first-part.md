# Build plan: the first part

**Status:** started by the founder on December 24, 2026. The server, iPhone, Android and web sessions run side by side. The check (session 5) comes last.

**Changed the same day, by the founder:** the app sessions build **every designed screen**, not only the first part. The first part comes first and is connected to the server. The other screens are built for real but fed with made-up content that exists only in test builds. Nothing in the real app links to them, and a released app never contains them, until their server part is built. Section 9 is now the order in which the server catches up.

The screens and their rules are in [07](./07-ui-design-spec.md), and the pictures in [08](./08-ui-sketches-all-devices.html). This page says what to build first, in which order, and what each session must do. File names, routes and jobs were checked against `dev` on December 24, 2026.

## 1. What people get

1. **One Ask bar on Today,** "What would make today better?", in place of the four quick buttons.
2. **One thing at a time.** Needs you shows the one item that matters most, with its buttons. The rest waits behind "2 more, next by 7:40".
3. **"Pantopus is taking care of 3 things",** one line on Today, and the page it opens: **Taken care of**.
4. **"You're all set"** when nothing needs them, said only when everything has answered.

All of it works with what Pantopus already does today: weekly plans it posts again, pickup reminders for someone else at home, "check back Thursday" follow-ups, and "tell me when there's a game near me". The two pictures named "What the first part shows" in [08](./08-ui-sketches-all-devices.html) use these, not coffee orders. Nothing in this part spends money, sends a new kind of message or contacts a business.

**Not connected in this part** (their screens are built, see above): the first visit's four choices, the pick in Around you, regular orders and refunds, Your week, asking a café, trips, links for neighbors, and the business Home.

## 2. Why this part comes first

- **It needs none of the six new tables.** The [foundation](./02-technical-contract.md) with its spending rules can wait for the part that uses it, and get its own careful check then.
- **It changes what everyone sees every day,** so it proves the design before anything is automated.
- **It can be switched off in a minute,** back to today's Today.

## 3. What the founder decides

| Decision | Recommendation |
|---|---|
| Start the build | When you have read this page |
| One switch, `taken_care_of`, for all of it: off, chosen accounts, or everyone | Yes. Your account first |
| A small database change: that switch, and one column that remembers "Pause all" | Yes. No new table |
| The foundation SQL waits for a later part | Yes. See the note on dates in section 8 |
| "Pause all" also stops plans set to repeat, which post by themselves and invite people | Yes. "All" has to mean all |
| "What Pantopus can use" waits until there is something to show, such as a calendar | Yes. In this part the page ends with What Pantopus remembers |

## 4. The sessions

| # | Session | Effort | Starts when | Ends with |
|---|---|---|---|---|
| 1 | **Server and database** | xhigh | You say so | The contract and two pull requests in `dev`, switched off |
| 2 | **iPhone, Duo and iPad** | high | Now. Connects when the contract is on session 1's branch | iPhone, Duo and iPad behind the switch |
| 3 | **Android** | high | Now, the same way | Android behind the switch |
| 4 | **Web** | high | Now, the same way | The website behind the switch |
| 5 | **Check it all** (a fresh session) | high | 2, 3 and 4 are in `dev` | A list of what works on each device, and fixes |

Sessions 2, 3 and 4 can run at the same time: they share no files. They merge the first part only after both of session 1's pull requests are in `dev`. Use medium effort for small fixes afterwards.

Each session works in its own worktree from `origin/dev` and opens its own pull request into `dev`. Because the switch is off, a finished piece can merge without anyone seeing it. That replaces the shared branch suggested earlier: Today's files change often, and a long-lived branch would drift.

## 5. One list for every platform

Sessions 2, 3 and 4 build to this list, and session 5 checks each platform against it.

**Today**
- [ ] With the switch off, Today is exactly as it was, the four buttons included.
- [ ] The Ask bar says "What would make today better?" and opens Ask Pantopus about today, as "Ask Pantopus" does now.
- [ ] Order & Book, Post and Pay are still reachable: the search button, the + and the side menu.
- [ ] Needs you shows one item, with at most two buttons. The rest open as a page sorted by when.
- [ ] The order is the server's. The app neither sorts nor hides.
- [ ] The item never changes while the person is looking at it.
- [ ] A task marked done goes at once, with Undo. The app tells the server when the Undo time ends, or when the person leaves the page, because telling it notifies whoever made the task.
- [ ] Nothing is shown twice: "Coming up at home" leaves out the tasks that Needs you has.
- [ ] Every item that can lead has a button that works on that platform.
- [ ] A new order, bill, booking, letter or task shows up without a restart.
- [ ] The note on the house's door opens the item that leads.
- [ ] "You're all set" shows only when every source has answered. If one failed: "We couldn't check what needs you", with "Try again".
- [ ] "Pantopus is taking care of N things" shows only when N is more than zero.

**Taken care of**
- [ ] One page, no tabs: Coming up, Done today, "Earlier", Off (only when something is off), then What Pantopus remembers.
- [ ] Each row says what happens next and when, in the person's own time zone.
- [ ] A row opens one page about that thing: a plain sentence, the next time, what happened lately, and only the controls it has (section 6).
- [ ] Nothing that could be done before is lost: seeing what is off and why, turning it back on, extending it and deleting it.
- [ ] Pause all says what stops and what doesn't. It stays paused after a relaunch and on the person's other devices. Turning it back on replays nothing.
- [ ] Nothing yet: "When you ask Pantopus for something, you can follow it here."
- [ ] The side menu has "Taken care of", first in Activity. Nothing else in the menu moves.
- [ ] Settings → "What Pantopus does for you" opens the same page. Old links and notifications still work.

**Every screen**
- [ ] Loading, slow refresh, offline and errors as in [07, section 14](./07-ui-design-spec.md).
- [ ] Dark mode on iPhone, iPad and the web. Android keeps its light look.
- [ ] The largest text size: nothing cut, nothing lost, what needs the person first.
- [ ] The words are the same on every platform, taken from the contract.
- [ ] Only that person's own things are ever shown: check with two people in one home.

## 6. What the server gives

Session 1 writes the final contract in `docs/product/autopilot-v2/10-first-part-contract.md`. This is the outline.

**`GET /api/ai/needs-you?view=today`.** Without `view`, the answer stays exactly as it is, so older apps notice nothing. With it, and with the switch on:

- `lead`: one item, or none, with its title, subtitle, an optional line such as "By 7:40", its deadline and up to two actions.
- `more`: the others in order, each with the group it belongs to ("Before 8:00", "Today"), plus how many there are and the next deadline.
- `state`: `items`, `quiet` or `partial`. Only `quiet` may say "You're all set".
- `taking_care`: the count, and whether everything is paused.

The app sends the home it shows (`home_id`) and the kinds of links it can open. The server leaves out that home's tasks due tomorrow or later, which "Coming up at home" already lists, and any kind the app has no page for, so neither can lead.

**Every source, on the server.** Today each app adds its own rows to the server's list: new business orders, ready pickups, bills, quotes, appointments, mail and tomorrow's bins. That can't give one order on three platforms, so this view reads them on the server, as the person and with their permissions. Each keeps the 1.5-second limit in `needsYou.js`. The apps' own filters move with them, and the contract lists them:

- a request's own quotes aren't listed again as quotes, and payments between people aren't bills;
- a booking counts only once the business has accepted it;
- bookings and mail follow their launch switches;
- tomorrow's bins show from 4 PM at home, and only for days the household set.

**"Quiet" has to be true.** Some reads swallow errors today and look like "nothing": `homesOf` in `assistantKit.js`, the household requests, and the two switch checks in `needsYou.js`. For this view only a refusal (403 or 404) means nothing is there. Any other failure gives `partial`.

**Actions** are a short, fixed list. The server names one and the app runs the request it already has: open a link, mark a task done, answer "Still coming?", show the pickup days. No action takes an address from the server.

**`GET /api/ai/taken-care-of`** gives Coming up, Done today and Off from what is stored already. `GET …/earlier` pages back. `POST …/pause` and `POST …/resume` pause and resume everything.

| Row | Where it comes from | When | What the person can do |
|---|---|---|---|
| A weekly plan Pantopus posts again | `AgentRule`, `plan_repeat` | `next_run_at` | Pause, extend, delete |
| A pickup reminder for someone at home | `AgentRule`, `pickup_reminder` | The home's calendar: "The evening before Thursday's pickup". Its `next_run_at` only says when the job looks again, so never show it | Pause, delete |
| A plan set to repeat | `Plan.repeat` | The plan's next date | Open the plan |
| "Check back Thursday" | `AgentRequest`, `follow_up` | `due_at` | Cancel |
| "Tell me when there's a game near me" | `AgentMemoryItem`, `plan_alert` | No date: "Whenever one is posted". Listed last. Not counted, and said to be off, while Suggestions is off | Delete |

A rule has one switch, so "Pause" is that switch. There is no separate "Turn off". A paused, ended or stopped rule moves to **Off** with its reason ("Stopped: nobody joined two weeks in a row") and "Turn on".

**Done** lists the runs of a rule, follow-ups that were sent, alerts that found something, and cards the person approved. A stored card's label is its question ("Check back?"), so the contract gives a sentence in the past tense for each kind. Leave out cards that only set something up. Deleting a chat or a rule deletes its records, and the page simply has them no more.

Orders, bills and bookings stay in Orders, bookings & rewards. They are the person's, not something Pantopus is doing for them.

### What Pantopus does on its own, and what Pause all stops

| It does this by itself | Listed | Pause all stops it |
|---|---|---|
| Weekly plans, pickup reminders for someone at home, follow-ups, plan alerts | Yes | Yes |
| Plans set to repeat (`planSeries.js`) | Yes | Yes |
| Suggestions, and the morning and evening briefings | No. They have their own settings | No |
| Turning away offers under a seller's lowest price (`item_floor`) | No. It belongs to the listing | No. Stopping it would let in offers the seller refused |
| A reminder someone else at home set up for this person | On the other person's page | No |

So the page says: **"Paused. Weekly and repeating plans, pickup reminders, check-backs and plan alerts have stopped. Your briefings stay on."**

How pausing has to work:

- The jobs take the oldest hundred or two that are due. Leave paused people out **in that query**. Skipping them afterwards would let their rows fill the batch and hold up everyone else.
- Check again right before acting, and drop a notification that was waiting for quiet hours to end (`heldPushDropped`).
- On resume, work out the next time again. A check-back that came due while paused closes as "Not checked. You had paused." It isn't sent late.
- Turning on something new while paused asks whether to resume everything.

## 7. Instructions for each session

Each block can be given to a new session as it stands.

### Session 1: server and database (xhigh)

> Build the server for the first part of Pantopus's simpler Today, behind the switch `taken_care_of`. Read `docs/product/autopilot-v2/09-build-plan-first-part.md`, then `07-ui-design-spec.md` sections 2 to 7 and 14, on the branch `docs/autopilot-first-use-and-retention`. That branch isn't merged, and it must not be: copy only this plan and your contract into your own branch.
>
> 1. **Write the contract first,** `10-first-part-contract.md`: the exact answers with examples for a busy morning, a quiet day, a source that failed, everything paused, something off and a new account; every sentence the apps show; the fixed list of actions; the filters in section 6; and what each app does with a kind it doesn't know.
> 2. **One migration:** the `FeatureFlag` row, off, and `autopilot_paused_at timestamptz` on `UserNotificationPreferences` with `ADD COLUMN IF NOT EXISTS`, the name the foundation uses. No new table. Take a date later than every migration on `dev` and in open pull requests.
> 3. **`/api/hub/preferences` sends the whole row,** on GET and on PUT (`backend/routes/hub.js`). Leave the new column out of both, so installed apps see no change. For someone with no row yet, create it as `fewerLikeThis` in `nudges/engine.js` does, with both briefings on.
> 4. **Pull request A, Needs you:** `backend/services/ai/needsYou.js` for `view=today`, as section 6 says. Two sources are written inside their routes: move received invoices (`businessMoney.js`) and my bookings (`scheduling.js`) into services first, and use those from both places. Rank by the five steps in 07, section 4, then by deadline. The model takes no part in ranking or wording.
> 5. **Pull request B, Taken care of:** a new service beside `rules.js`, `followUps.js` and `memory.js`, using their own reads, and pausing for all five jobs in section 6 (`runPlanRepeats`, `runPickupReminders`, `runFollowUps`, the plan alerts, and `runDue` in `planSeries.js`).
> 6. **The assistant's own directions:** `backend/services/ai/appGuide.js` describes the four buttons today. An app says what it has in the `cards` names it sends (as with `new_menu`). Add `ask_bar`, and give each app its own directions.
>
> **Done means:** without `view`, the old answer is unchanged, compared on the same data before and after; two people in one home never see each other's rows; failing each source in turn gives `partial`, never `quiet`; a paused person's due rows never delay anyone else's; resuming sends nothing late; and turning the switch off brings everything back. Check with a real local database. Then merge both into `dev` with the switch off.

### Session 2: iPhone, Duo and iPad (high)

> Build the first part of the simpler Today on iPhone, iPhone Duo and iPad, behind `taken_care_of`. Read `docs/product/autopilot-v2/09-build-plan-first-part.md` and `10-first-part-contract.md`; the screens and their rules, 08 and 07 on the branch `docs/autopilot-first-use-and-retention`, which isn't merged and must not be; and `frontend/apps/ios/CLAUDE.md`, "Big screens". Both of session 1's pull requests must be in `dev`.
>
> - **Ask bar:** `Features/Place/Detail/TodayQuickStrip.swift`, used by `AddressTodayTabView.swift` and `PlaceTodayDetailContent.swift`.
> - **Needs you:** `TodayNeedsYou.swift`. With the switch on, use the server's order and leave out the rows from `ActiveNowStore`, but keep the reload in `TodayNeedsYouModel.load`: the side menu and the Lock Screen's order cards depend on it. Read the list again whenever an order, bill, booking, letter or task changes.
> - **Taken care of:** grow `Features/Settings/AssistantRules/` into the page, reached from Today, the side menu and Settings. It keeps everything today's page can do. What Pantopus remembers is `Features/Settings/AssistantMemory/`, as it is.
> - **Also:** `PlaceTodayDetailContent.swift` leaves the tasks in Needs you out of "Coming up at home", and its door note opens the item that leads. Send `ask_bar` in `cards`.
> - **Big screens are part of the work, not a later pass.** Duo: two pages when open sideways, one column upright, nothing across the fold. iPad: Today in two columns, the list beside what was tapped, the sidebar from 1,024 pt, and beside another app. Use the shared helpers and no device checks.
>
> **Done means:** the list in section 5, looked at on an iPhone, the Duo closed, open both ways and half folded, an iPad 13″ sideways, an iPad 11″ upright and an iPad mini; in light and dark; and at the largest text size. Folding or turning in the middle of something keeps it.

### Session 3: Android (high)

> Build the same on Android, behind `taken_care_of`. Read `docs/product/autopilot-v2/09-build-plan-first-part.md` and `10-first-part-contract.md`, and the screens and their rules, 08 and 07 on the branch `docs/autopilot-first-use-and-retention`, which isn't merged and must not be. Both of session 1's pull requests must be in `dev`.
>
> - **Ask bar and Needs you:** `ui/screens/place/today/TodayQuickStrip.kt`, `NeedsYouCard.kt` and `TodayTabScreen.kt`. With the switch on, leave out `ui/screens/root/TodayLiveRows.kt`. The list's key in `StoreKeys.kt` has no order or money topic: add them, so it is read again when one changes.
> - **Taken care of:** grow `ui/screens/settings/rules/`. It keeps everything today's page can do. What Pantopus remembers is `ui/screens/settings/memory/`, as it is. The menu is `ui/components/NavigationDrawer.kt`.
> - **Also:** "Coming up at home" leaves out the tasks in Needs you, and the door note in `TodayTabScreen.kt` opens the item that leads. Send `ask_bar` in `cards`.
> - The data layer is its own module, `frontend/apps/android/data`.
>
> **Done means:** the list in section 5, on a phone emulator, at the normal and the largest text size, with the system's back button and after the app is closed and opened again. Android has only a light look today; don't add a dark one here.

### Session 4: web (high)

> Build the same on the web, behind `taken_care_of`. Read `docs/product/autopilot-v2/09-build-plan-first-part.md` and `10-first-part-contract.md`, and the screens and their rules, 08 and 07 on the branch `docs/autopilot-first-use-and-retention`, which isn't merged and must not be. Both of session 1's pull requests must be in `dev`.
>
> - **Ask bar and Needs you:** `src/components/hub/TodayQuickStrip.tsx`, `TodayHouse.tsx`, `commerceNeeds.ts`, and Today's page, `app/hub/today/page.tsx`.
> - **The website has neither page yet:** What Pantopus does for you and What Pantopus remembers exist only in the phone apps. Build Taken care of and What Pantopus remembers here, with the same requests the apps use, and add them to `frontend/packages/api/src/endpoints/ai.ts`.
> - **Links that go nowhere today:** `webPathForNeed` in `TodayHouse.tsx` knows no plans, though `/app/plans/[id]` exists. Add plans and the two new pages. Once those pages exist, show the notices about rules and memory that the web hides now (`notificationRoutes.ts`, `backend/routes/notifications.js`). The Settings page is `app/profile/settings`.
> - **Also:** `useOrders.ts` refreshes only orders when one changes: refresh this list too. "Coming up at home" leaves out the tasks in Needs you, the door note in Today's page opens the item that leads, and the web sends `ask_bar` in `cards`.
> - **The sidebar is `src/components/AppShell.tsx`.** Put "Taken care of" first in Activity, and move nothing else. Check the narrow icon sidebar and the phone menu too.
>
> **Done means:** the list in section 5, in Chrome and Safari, at phone, tablet and desktop widths, in light and dark, with the keyboard alone, and at 200% zoom.

### Session 5: check it all (high, a fresh session)

> Check the first part on every device against section 5 of the plan. You didn't build it, so trust nothing: use the real apps with a real local server and two people in one home.
>
> 1. Go through the list on iPhone, Duo, iPad, Android and the web. Compare the words side by side.
> 2. Try to break it: lose the connection in the middle of something, mark a task done on two devices, pause on the phone and look on the web, turn the switch off while the page is open, and open the last released iPhone and Android apps against the new server.
> 3. Ask someone who hasn't seen it, or a fresh reader, two questions on each screen: "What happens if you do nothing?" and "Who will see this?"
> 4. Open every other designed screen from each app's gallery and compare it with its picture in 08. Then make a release build of each app and a production build of the site, and check that no made-up content is in them.
> 5. Fix what is small. Write down the rest.
>
> **Done means:** a short report for the founder with a picture of each screen on each device, what works, what doesn't, and what couldn't be checked here, such as a real Duo.

## 8. Turning it on, and what could go wrong

1. Everything merges to `dev` with the switch off.
2. The switch goes on for the founder's account on staging, then after a few days for a few chosen people.
3. The founder promotes to production, still off, and turns it on there the same way.
4. For everyone only when the phone apps with the new screens are in both stores. An older app keeps its four buttons, whatever the switch says.

| What could go wrong | What prevents it |
|---|---|
| Made-up content reaches a real person | It exists only in test builds, nothing links to it, and session 5 looks for it in release builds |
| Something urgent is hidden behind "2 more" | The server ranks, the line shows the nearest deadline, and session 5 tests a day with twelve things |
| Today gets slower | Every source has its limit, and the last answer shows at once. Session 1 compares the time before and after |
| People miss the Pay button | Bills still come up in Needs you, and Pay & Wallet stays in the menu. Watch whether people still find it |
| Two versions of Today to look after | Remove the old one once everyone has the new one and the founder agrees |
| The foundation SQL can't be released later | A release refuses a migration dated before the last one applied. Once this part's migration is out, give the foundation file a new, later date before merging it |

## 9. After this part

Each next part gets its own page like this one, written when this part has been used for a while:

1. **Finding things:** the first visit, and one good idea in Today and Around you. Pantopus has no walking routes today, so decide first what it can honestly suggest: places open now, plans nearby and local events.
2. **Your week,** and asking people at home.
3. **Ordering with a yes each time,** receipts and refunds.
4. **Friends, cafés and links.**
5. **Trips and home while away.**
6. **Regular orders without asking.** Last, with the foundation SQL and an independent check of every money rule.

What parts 3 to 6 need, screen by screen, and which decisions are the founder's: [what the next parts need](./13-what-the-next-parts-need.md).
