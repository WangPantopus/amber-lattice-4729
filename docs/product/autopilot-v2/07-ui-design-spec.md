# Pantopus: the screens, and the rules they follow

**Status:** the founder's direction of December 23 and 24, 2026. Nothing here is built. Open [the screens](./08-ui-sketches-all-devices.html) in any browser; they work offline, and the first page is a phone you can tap through.

Read this with [what people should experience](./01-behavior-and-quietness-spec.md) and [the contracts](./02-technical-contract.md). Where an older prototype shows a different screen, this page wins.

## 1. The goal

> As Pantopus learns more about someone, the amount of work that person has to do should steadily decrease.

The app is large. Someone using it should never have to know that. A first-time visitor and a person with twenty standing orders both see one thing at a time, in plain words.

## 2. Seven rules

1. **One thing at a time.** Today shows the one thing that matters most. Everything else waits behind one line: "2 more, next by 7:40".
2. **One sheet for every decision,** always in the same order (section 5).
3. **One list for everything Pantopus is doing:** "Taken care of".
4. **Doing nothing is always explained.** Each decision says what happens if the person ignores it. When silence spends money, that sentence is on the card itself, not a tap away.
5. **A filled button means "yes, do it".** Where doing nothing is the normal choice, as with a standing coffee order, there is no filled button.
6. **No setup.** Pantopus asks for a permission, a place or a habit at the moment it helps, and works without it.
7. **Say it as a neighbor would.** No product names, no status labels, no internal words.

## 3. Words

| Internal name | What the person sees |
|---|---|
| Autopilot, watches, missions, agent history | **Taken care of**, with "Coming up" and "Done today" inside |
| The count of active watches | "Pantopus is taking care of 4 things" |
| Goals, routines, My Ideal Life | **What Pantopus remembers** |
| Life keys, source permissions | **What Pantopus can use** |
| Veto window | "We'll order it unless you skip by 7:25" |
| Weekly batch / outward review | "For the house" / "Then, one at a time" |
| Home away mode | "Home while you're away", inside the trip |
| Delegation, mandate, rule | "Every weekday?" and then a plain sentence |
| `terms_digest`, `mandate`, `attempt`, `offer_model` | Never shown |

The founder chose the name "Taken care of" on December 24. The page must not overclaim: something still being searched for says so ("Under $60. We'll ask first.").

"What Pantopus remembers" and "What Pantopus does for you" already exist under Settings. Extend those pages. Don't build a second assistant area beside them.

## 4. Today

From top to bottom: the header, `At home | Around you`, the sky, **one Ask bar**, **Needs you**, and one line, "Pantopus is taking care of 4 things". The rest of the page (hours, plans, "Coming up at home", the ballot) stays as it is.

### The Ask bar

One bar replaces the four quick buttons (decided by the founder on December 24). Its words are **"What would make today better?"** Tapping it opens Ask Pantopus.

| Old button | Where it is now |
|---|---|
| Ask Pantopus | The bar |
| Order & Book | The search button at the top of Today, which already opens the same page |
| Post | The + at the top of Today, which already opens the same sheet |
| Pay | Side menu, Pay & Wallet. This is one tap more than before. |

It changes `TodayQuickStrip` on iOS, Android and the web. Update `backend/services/ai/appGuide.js` in the same pull request, so the assistant gives the right directions; older app versions keep the four buttons and their own directions.

### Needs you

One item, large, with its buttons. The rest open as a page sorted by when: "Before 8:00", then "Today". Nothing urgent may be hidden, so items rank in this order:

1. An immediate consequence or a closing window: a new business order, a pickup that is ready, a coffee that can still be skipped, an offer about to end.
2. A commitment that needs attention: the sports bag by 7:40, a bill due today, rain over a confirmed plan.
3. Someone waiting for an answer.
4. A timely idea: lunch in a 45-minute gap.
5. An optional suggestion: "Your week is ready".

Never swap the item while the person is reading it. A timely idea is titled "Right now", because it doesn't need them.

With nothing to do, the card says **"You're all set. Enjoy your afternoon."** No filler and no suggestions to fill the space.

### Around you

One pick at the top ("Right now"), with "Take me there" and "Another idea", then the local news as today. No row of categories to choose from.

### The first visit

The same question, large, with four choices: Lunch nearby, Something to do, Get something done, See friends. Below them, "Or say it in your own words".

- Show no weather and no place until the person has said where they are.
- Ask "Where are you?" only when the answer needs it, with "Use my location" and "Type a place". Say what happens to it: "Used for this answer, then forgotten."
- Give one answer, not a list. "Another idea" gives the next.
- Don't offer to repeat it before they have tried it. Repeating needs the place kept, so ask for both together, afterwards.

## 5. The one sheet

Every decision uses the same sheet, in this order:

1. What it is, and where or when.
2. The exact words or picture, when something is sent.
3. Two or three facts: the time, the total and card, who sees it, what can't be undone.
4. One filled button that names the act and the amount: "Order for $12.40", "Send to 6 people", "Book Monday for $145".
5. One quiet second choice.
6. What happens if they do nothing.

Something small and reversible, such as ticking off a chore, has no sheet. It happens at once, with Undo.

| Decision | What its sheet must say |
|---|---|
| Buying | When it is ready, the total, the card, and that it can't be canceled once accepted |
| Telling people | The exact words, how many people, where it goes, and what silence does to the plan and to any table being held |
| Booking help | The new day, the price, when they pay, until when they can cancel, and what they must do themselves |
| Sending a card | The picture and words, the full address, the price, and until when it can be stopped |
| Asking a café | Exactly what the café sees: "your first name and group size (7)" |

### What other people see

- **A message to someone else never says where the person is, when they will be home, or why they are asking.** Sam gets "Can you put the bins out on Wednesday? By 8:00, just this once. Please answer by 6:00. After that, Maya will do it." The reason stays on Maya's own screen.
- The words are shown before they go, every time.
- A café's page shows only what the sheet listed: first name, group size, day and time.
- A business that isn't on Pantopus is asked only when it has agreed to be contacted ([contract, section 5](./02-technical-contract.md)). Without that, offer to call or open its page instead.
- "Held" is used only when the business tapped a button that says it is holding something, with an end time.

## 6. Making it regular

Pantopus asks "Every weekday?" only after the person has said yes several times, right after a yes. The question carries all its terms: "We'd order it at 7:30 unless you skip by 7:25. Your Visa is charged each time, up to $7 a day, until March 31." There is always an amount and an end date. Check that notifications can reach the person before accepting the yes, because nothing is ordered without telling them first.

A regular thing is one sentence the person can edit, not a form:

> Order an **oat cortado** from **Mill Café** for **7:42 pickup** on **weekdays**, until **March 31**. Never more than **$7 a day**.

Tapping a bold word changes it. Under it: the next time, "Skip tomorrow", "Pause", "Stop for good", and what happened lately.

**Skip by 7:25 is a promise, not a wall** (decided by the founder on December 24). Until 7:25 a skip always works. After that it still works until the café accepts, and we never promise that it will.

**Keep the three times apart.** Skip by 7:25, ordered at 7:30, pickup at 7:42. Never write a bare "at 7:42" beside an order.

"Change" opens the choices and two buttons, "Just today" and "Every weekday". It says what is ordered if they leave without choosing.

## 7. Taken care of

One page, no tabs:

- **Coming up:** what happens next, in time order, with the next step in each row.
- **Done today:** short receipts. "Earlier" opens the rest.
- **Off:** only when something is off. Each row says why ("Stopped: nobody joined two weeks in a row") and has "Turn on".
- Two quiet rows at the end: **What Pantopus remembers** and **What Pantopus can use**. The second one appears once there is something to show, such as a calendar.
- **Pause all** at the top. It says what stops and what doesn't ("Your briefings stay on"), and leaves other people's promises alone. Resuming never sends anything late.

**What Pantopus remembers** lists plain facts such as "No shellfish" or "Keep weeknights free after 6", with when the person said so. Each can be changed or forgotten. "Forget everything" asks first and says what goes on: "Forget all 4? Weekday coffee keeps going until you stop it."

### When something goes wrong

A receipt opens first, with one button, "Something was wrong". The choices fit the thing: it wasn't ready, wrong drink, wrong amount, something else.

Money is described by what is known, never by what is hoped:

| What is true | What the screen says |
|---|---|
| The person told us | "Ask for your $6.25 back? Mill Café decides." |
| They asked for a refund | **"Refund requested. Waiting for Mill Café to answer."** Coffee orders wait until this is settled. |
| Stripe has confirmed the refund | **"Your $6.25 is coming back."** A bank can take a few days to show it. Coffee starts again. |

Two things to build for this:

- Holding new orders while a refund is only requested needs its own server rule. The foundation SQL counts a payment against the limit while its state is `none`, `pending_verification` or `authorized`; a coffee already paid for isn't in that group.
- "Coming back" needs Stripe's confirmation, not the café's answer or the person's report.

## 8. Your week

Ready on Sunday at 5:00 PM, usable through Wednesday. It arrives as one item in Needs you.

- **For the house:** up to five private, reversible jobs, already ticked, each with its day and reason. One button, "Add these 3". Say before the tap that the household will see them. Undo afterwards.
- **Then, one at a time:** up to three things that send a message. Each is its own card with its exact words.
- The same job never appears twice, for example as a chore and as a question for Sam.

## 9. Trips

A trip is a plan, in the Plans tab. It ends with **Home while you're away**: who has the dog, who has the packages, what is off until when. Say who has been told ("We've told only Sam and Priya"), not who knows.

While away, Today shows the place they are in, one line for home, and the time at home. Offline, a banner says how old the page is, and nothing that needs the network can be confirmed.

## 10. Links and businesses

**Links work without an account** and ask one question with two or three buttons. A request states its deadline and what happens after it: "Please answer by 6:00. After that, Maya will do it." An answer from a link shows that someone with the link said yes. It doesn't prove who.

**A business** gets the same card and the same sheet in its own Home, in violet. Waiting orders come before questions about Saturday. A business can always say "We can't" and "Stop getting requests like this".

## 11. Notifications

One notification for one thing, updated in place:

- 7:00: "We'll order your coffee at 7:30. Oat cortado, Mill Café, pickup 7:42. Skip by 7:25 if you don't want it." with "Skip today" and "Change".
- 7:42: "Your coffee is ready."

Leave amounts, addresses and other people's names off the lock screen. No push for background work, ideas, or something the person has just done in the app. Quiet hours and protected time win over every suggestion.

## 12. Every size

Use the shared helpers and widths in the [iOS guide](../../../frontend/apps/ios/CLAUDE.md), "Big screens". No screen makes its own device check.

| Where | What changes |
|---|---|
| **iPhone** | One column. Decisions are a sheet from the bottom. |
| **Duo, closed** (466 × 678) | The iPhone's screens with a shorter sky, beside the system's side strip. |
| **Duo, open sideways** (951 × 669) | Two pages, nothing across the fold. A decision takes the right page instead of covering the left. |
| **Duo, open upright** (669 × 951) | One comfortable column. Needs you starts below the fold line. |
| **iPad, from 700 pt** | A list with the opened item beside it. |
| **iPad, from 738 pt** | Today in two columns: the day on the left, what needs them on the right. |
| **iPad, from 1,024 pt** | The side menu stays open as a sidebar, and Your week is seven days across. |
| **Android** | The same screens, words and order, with Android's own bar and touch sizes. |
| **Web** | Today in two columns. "Taken care of" goes inside the sidebar's **Activity** group. Nothing else in the sidebar moves. |

Folding, turning or resizing keeps the open decision, what was typed and the scroll position. On big screens the extra room shows more of the current task. It never adds a dashboard.

## 13. Navigation

No new tabs, on the phone or in Business Mode. The side menu gains one row, "Taken care of", first in Activity. Every other entry keeps its place.

## 14. For every screen

- Buttons at least 44 pt (48 dp on Android). Text at least 4.5:1 against its background.
- Color is never the only sign of a deadline.
- After an act, a short confirmation, then the next thing or nothing.

### Dark mode

Use each app's own dark colors, one for one; the screens show the result. The website's black is a little bluer than the iPhone's, and its links use it too. The sky keeps its real colors. On the open Duo, a decision's page is the lighter card color, so the two pages stay apart.

iPhone, iPad and the web follow the device today. The Android app has only its light look, and this work doesn't change that.

### Bigger text

- **Up to the largest ordinary size,** the layout stays. Text wraps, buttons grow in height, and "Pause all" moves to its own line.
- **At the accessibility sizes,** the page is rebuilt. What needs the person comes first, before the weather. Icons and pictures give way to words, and buttons go one under the other.
- **A decision becomes a full page.** Its facts, the price, "can't be canceled" and "if you do nothing" all come before the button, so nobody can reach the button without passing them.
- Nothing disappears at a large size, neither a receipt nor a row at the bottom.
- The bottom bar keeps its size, as it does now.

### While it loads

- The first time, show the page's shape. The Ask bar works at once.
- After that, keep what was there. If a refresh takes more than a moment, say how old the page is: "Updating. This is from 6:58 AM." Never show an item whose time has passed.
- "You're all set" appears only when everything has answered.
- A button that is working says what it is doing: "Sending to Pier Kitchen…". Say "You can close this" only once Pantopus has the order.

### When something doesn't work

Every message answers three questions: did it happen, was I charged, and what can I do now?

| What happened | What it says |
|---|---|
| Today can't load | "Couldn't load your day. It may be your connection, or it may be us. Things you've set up, like weekday coffee, may still go ahead." |
| One part can't load | "We couldn't check what needs you." Never "You're all set". |
| The order was refused | "Lunch wasn't ordered. You weren't charged." |
| No answer yet | "We don't know yet if lunch was ordered. If they accepted, you paid $12.40. Please don't order again yet." Then when we'll look again. Never promise an answer by then. |
| The price changed | The new price, as a new decision |
| The card was declined | "Lunch wasn't ordered and you weren't charged." Choosing another card goes back to the decision. It doesn't order. |
| Offline | The details stay, the button is gray, and nothing waits to be sent later |
| A message missed someone | "Sent to 5 of 6 people. It didn't go to Jordan." Trying again sends only to Jordan. |
| A link opened after its deadline | "This request has closed. It's back with Maya." Someone who already said yes sees their yes. |

**A regular order that can't be skipped, or can't happen**

| When | What it says |
|---|---|
| The skip didn't reach us | "Not skipped yet." Say "Skipped" only when the server confirms it. |
| After 7:25, until the café accepts | The same card with the same "Skip today". Only its line changes: "Ordering at 7:30. You can still skip.", then "Sent. You can skip until the café accepts." A skip that works says what it always says, plus "You weren't charged." |
| Accepted | "It's too late to skip today. Mill Café accepted your coffee and charged your Visa $6.25." This is the only "too late" screen. |
| We couldn't tell them first | "No coffee ordered today. You weren't charged." Send an allowed email too, since a notification can't reach them. Name notifications as the cause only when that is known. |
| The café says no, is closed, or costs too much | An alert before the person sets out: "No coffee this morning. You weren't charged." |
| A held table falls through | "Your 6 friends think you're meeting there." Offer to tell them, with the words shown first. |

## 15. The screens

[The screens](./08-ui-sketches-all-devices.html) show all of this with made-up people:

- **Try it:** a phone to tap through, from 7:05 AM to Sunday evening.
- **iPhone:** the first visit, Today on a busy and a quiet day, each kind of decision, Taken care of, a refund from start to end, the week, a trip, asking, a permission and the menu.
- **Duo, iPad, Android and web,** with the Duo half folded and an iPad beside another app.
- **Other people:** the neighbor's, friend's and café's links, the café's own Home, and the lock screen.
- **Dark mode, bigger text, and loading and errors.**

**Not drawn:** every screen in every condition. Follow the rules above for the rest, and look at each new screen in dark mode and at the largest text size.

## 16. Before building a screen

Show it to someone who hasn't seen it and ask two things: "What happens if you do nothing?" and "Who will see this?" If they hesitate, change the words.

Then check it against the busiest and quietest cases: twelve things waiting across two businesses; nothing at all; a café that says no while a payment is unsettled; no account and no address; and another time zone with no signal.
