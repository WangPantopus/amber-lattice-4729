# The checklist on iPhone, iPad and the iPhone Duo: phases 1 to 3

Phase 3 is the last part of this page. First, every line of [the checklist](./01-checklist.md) that the iOS app builds in phases 1 and 2, ticked after it was seen in the running
app against a local backend and database (December 25, 2026): on an iPhone, on a 13" iPad (the whole screen, half of it and a phone's
width) and on the iPhone Duo (closed, half folded and open), with two people. Like [the website's list](./05-checked-web.md) it is a
file of its own, so that the sessions for the web, iOS and Android don't edit the same rows. Everything is behind `gig_scope` and
`deal_agent`, both off.

| Line | Where in the app | Seen |
|---|---|---|
| 01.1 | Compare bids: Jamie's $85 is explained as the better fit than Alex's $70, and the poster picks and pays | ✓ |
| 02.1, 02.2 | "Let Pantopus handle it", "Find work for me" and a deal's page say the goal and what it may do together. "Assist me" is the only choice, and nothing watches before "Use these instructions" or "Find matching jobs" | ✓ |
| 02.11, 02.12, 02.15 | One sheet from the composer, the task's page, Compare bids and the deal's page. A draft starts nothing | ✓ |
| 03.1, 03.2, 03.3, 03.5, 03.9 | The composer's price step and the sheet. "Negotiate for me" isn't shown, and with Need now the card isn't there | ✓ |
| 03.6 | "Review task": "Everyone sees this" and "Only you see this". "Save draft" keeps it on this device | ✓ |
| 03.7 | A set price shows the typical range, labeled as our estimate, and offers no counter | ✓ |
| 03.8 | "$20 will be held on your card as soon as someone accepts" before "Post task", and no way on without a card | ✓ |
| 04.1 to 04.4 | "Review your bid", with $85.00, −$12.75, $72.25, the travel cost and the hourly pay | ✓ |
| 04.5 to 04.7, 04.11 | Compare bids and one bid's page; the poster reads the same answers the helper gave | ✓ |
| 08.1 to 08.4 | Taken care of: Coming up, Done today, Off, "Pause all", "Earlier". Needs you: bids to compare, jobs that fit, a bid to check | ✓ |
| 14.8 | A refusal shows the server's words. A lost answer is never shown as done, and nothing is kept to send later | ✓ |
| 15.1 | A search's or comparison's own terms, on its page and before it starts again | ✓ |
| 17.5, 17.8 | Paused on another device, this one says so. Starting again always shows the terms first | ✓ |
| 18.1 to 18.4 | A set price with one higher suggestion; Need now, with "don't set off yet" after a failed hold; "Get bids", and "Get quotes" for licensed work; an older open bid keeps its own form | ✓ |
| 18.6 to 18.9 | What a job must include in the composer and the bid form; answers against the version of the task; "The task changed. Check your bid." | ✓ |
| 26.1, 26.3 | "Pause automatic work?", and "I couldn't confirm the pause. Check your active deals." when there is no answer | ✓ |
| 27.1, 27.2 | "Find work for me" and "Send a bid" | ✓ |
| 29.1, 30.1 | Taken care of and Compare bids side by side on the iPad and the open Duo, one side of the fold each | ✓ |

## Decided on iOS

| Decision | Why |
|---|---|
| "What must the job include?" is a step of its own, after the details. A kind of work without a list has no such step | The composer is a wizard, and screen 11 is drawn as a step with "Next" |
| The list of bids on a task's page stays, with its Reject and Counter, in the order of Compare bids. "Accept" became "Review" and opens that bid there, a bid that waits for something says so, and none is called "Best match" | Nothing existing is removed, what a bid leaves out is read before a yes, and there is one recommendation, not two |
| While `gig_scope` is on, the Tasks list says "Go on" for a waiting draft, not "Post now" | "Review task" comes before the first publication (03.6) |
| "Use my estimates" is a choice that starts on. Turned off, the trip's time and the cost per mile rest and count as 0; the time between jobs still counts | It is worded as a choice, and the contract says so |
| A task that is open to bids says "Open to bids" in the feed and on its page while `gig_scope` is on | "Offer" is the word for a price the poster set |
| "Review task" keeps deadline, cancellation policy, urgency and tags in one row, "More details" | The card hold and "Only you see this" would otherwise lie below them, out of sight |
| Compare bids keeps "Finish $85 booking" and "Cancel payment setup" at the bottom while a payment is unfinished | A begun booking was only found again by opening the bid |
| "Review bid" is gray with "Enter your total first." under it, and a bid that skipped a row says "Two things aren't answered yet" before it is sent | A gray button without a reason is a dead end, and skipping isn't the same as "Unsure" |
| A bid's trip isn't kept with a saved draft | Travel numbers are private and belong to the moment |
| A saved task or bid is on this device alone. It goes when it is posted or sent, on signing out, when someone else signs in, and after 30 days. A session the server ended keeps it for the same person | What the privacy page says, and the website's rule |
| A task someone was writing without saving it goes with its person too, on signing out or when someone else signs in | It holds their private limit |
| Saved tasks and bids lie in files of their own that no backup holds. The limit of a task someone is still writing lies there too, not with its window | A private limit doesn't belong in an iCloud backup |
| Instructions with more in them than this version has rows for ("Negotiate for me", set up on the website) open as the server says them, with what is allowed and what never happens. They aren't changed here | The short sheet would hide what was allowed |
| A deal of a kind this version doesn't know is shown, paused and stopped, nothing else | Its owner may have set it up in a later version |
| "Compare until" of a task that isn't posted comes from the server, on the clock at the task | The phone's own clock may be another one |
| Compare bids of a task that is over says so and leads to the task | It offered "Let Pantopus handle it" for a task nobody can be hired for any more |
| The buttons and titles that stay on the screen stop growing two steps before the largest text | They would cover half of the page they belong to |
| A refusal begins with "Your bid wasn't sent.", scrolls into sight and is read out. Work that needs a license can't be sent a second time | On a small screen it stood below the numbers, and "Send $120 bid" seemed to do nothing |
| "I'll do it for $60" on a task with a list opens the form with the price fixed, so the rows are answered. A task from before the list keeps its one tap | Both sides use the same answers (04.11) |
| A deal's page and Compare bids say "Times are at the task: Pacific Time." where the device has another clock; for a search it is "at your home". The task's page and the bid form name the zone beside the time | A search's hours are those at the helper's home, not at a task |
| A page a stack opens ends with `.pushedPage(key)`, and so does the page that opens it | Pages that hold closures stood still for up to 100 seconds on a busy device, most of all right after an install. The page is kept by its key now, so its stack can't make it again and again |

## Not checked

- A real iPhone, iPad or Duo, and a real card: the payment step was tried with a stand-in for Stripe, whose sheet can't open, so the
  hold was approved outside of the app and then finished in it.
- The assistant's answer that offers "Find work for me" (no AI key locally).
- VoiceOver by ear. Its order and words were read as text.
- Flight mode. The server was stopped instead, before a page was opened, while one was open, and in the middle of a booking.
- More than three bids at once: only three local test people can take paid work.

## Still weak

- On a helper's task page the counter-offer stands below the map. The button at the bottom, "Answer $90", goes there.
- The sheets on the open Duo lie across its fold, and so do the buttons under a page in two halves, as everywhere in the app. Half
  folded, the buttons keep to one side.
- Licensed work is asked for with "Get quotes" and "Send a quote", but the rest of the words say bid, as the server's do.
- Every extra a kind of work knows stands on the page of each answer, so "Second dump run" is offered under "Bring a rake and bags".
- What changed in a task isn't named, only that it changed.
- A poster whose device is in another time zone than the task types times on their own clock. A helper's times are on the task's.
- Photos of a task are uploaded when they are picked, before "Save draft", as before.
- A date in the composer counts only once it was touched, as before, although one is shown. A line under it now says so.

# Phase 3: offers for discussion and "Negotiate for me"

Seen on December 25, 2026 on an iPhone, a 13" iPad and the iPhone Duo with two people, on a local backend with the job that answers for
Pantopus run by hand. Built from [the contract](./05-negotiation-contract.md) and [the drawings](./06-six-screens.html). Behind
`deal_negotiation`, off. Two fresh reviewers, one after the other, then read all of it beside the design and the contract; 25 points,
all repaired.

| Line | Where in the app | Seen |
|---|---|---|
| 02.3, 03.4 | "Negotiate for me" beside "Assist me" on the one sheet, from the composer, a task's page, Compare bids and a deal, and in "Find work for me"; never chosen at first; what it may do and never does stand above the button | ✓ |
| 02.13 | "I'll do this one by hand" on a discussion: Pantopus sends nothing more there | ✓ |
| 10.5 | An offer's time is on the clock at the task, inside its window | ✓ |
| 12.4 | A discussion that ended elsewhere says so in the server's words, and offers nothing | ✓ (reading "Already taken" itself: only on the server) |
| 19.1 | "For discussion" on every page, row and preview; both people can do all of it by hand | ✓ |
| 19.5 | Every offer says who made it, with a line when Pantopus wrote it, when it runs out and what changed; the yes stands under the whole offer | ✓ |
| 19.6 | A yes to an older offer, a lost answer, a pass while the other one writes, taking over: one step each | ✓ |
| 23.2 to 23.4 | Closed and opened again, dark mode, the largest text, a server that doesn't answer; with the switch off no new button, and a discussion under way still opens, can be read and passed | ✓ |
| 30.1 | A poster's discussion beside the bids on the iPad and the open Duo; what is being written stays through a turn of the iPad and through a fold | ✓ |

## Decided on iOS

| Decision | Why |
|---|---|
| While a discussion is open, the task page's main button is "See the discussion", with a quiet "Send a bid without it", or "Change my bid by hand", that first says that it ends the discussion. Once the settled bid is sent it is "Update bid" again | Two forms for one price side by side, and one quietly ends the other. An answer that waits lay below the map |
| A sheet that is open while the other person answers closes, and the page says so; if they passed, it says "Nothing was sent." | What was being written was about an older offer |
| When a step's answer got lost, the page is read before anything is said: it is there, or it wasn't sent, or nobody knows yet | An offer uses a turn. A second try carries the same number, so it can't count twice |
| An offer whose answer got lost, and whose check failed too, counts as sent when the page shows it later | "There's a newer answer" stood over one's own offer |
| "Send a bid" first asks the server whether a discussion is under way, where the page doesn't know yet | On a slow connection the form opened, and sending it ended the discussion without a question |
| Instructions that were changed or paused elsewhere are read again while their sheet is open, and the reason stands at the top | "Try again" sent the old ones again and again, and the button stayed gray |
| "Negotiate for me" stands in gray only where the task is the reason, or where it is what was chosen | With the switch off the sheet is the one from before |
| After a step the buttons wait a second and a half | "Send $85 bid" takes the place of the yes, and a second tap sent it |
| Why something wasn't sent stands over a sheet's buttons and scrolls the row it is about into sight | Under the form it was out of sight, and the button seemed to do nothing |
| A tap on an amount that is already there selects all of it | "80" before "70" made $8,070 |
| How many offers are left stands at the button of the last one | That is where it matters |
| "Sent to Maya." shows on the page it is about, also when that page opened a moment later | It came up on the page under it, already gone |
| With five things running, "Find work for me" and "Let Pantopus handle it" say so and open "Taken care of" over themselves | "Stop one first." stood over a "Try again" that could never help |
| The buttons for negotiating are shown when the server says so, not by a switch in the app | One that is under way has to be found and ended while the switch is off |

## Not checked, and still weak

- Not checked: the payment behind "Review $85 booking" (no Stripe keys locally), VoiceOver by ear, real devices, and a business's
  managers.
- An offer that is being written is lost when the sheet closes. It is never kept, so that it can't be sent late.
- Pantopus answers after about five minutes. The page doesn't say so while it waits.
- On an iPad the number pad is the system's small one beside the field; the first tap elsewhere only closes it.
- A search that negotiates still says "Negotiating for you" while the switch is off. The line is the server's.
