# The checklist on the web: phases 1 and 2

Every line of [the checklist](./01-checklist.md) that the website builds in phases 1 and 2, ticked after it was seen in a real browser
against a local backend and database (December 25, 2026), at 1280 and 390 wide, with two people. It is a file of its own so that the
sessions for the web, iPhone and Android don't edit the same rows. Everything is behind `gig_scope` and `deal_agent`, both off.

| Line | Where on the web | Seen |
|---|---|---|
| 01.1 | `/app/gigs/{id}/bids`: Jamie's $85 is explained as the better fit than Alex's $70, and the poster picks and pays | ✓ |
| 02.1 | The sheet "Let Pantopus handle it", "Find work for me", and a deal's page: the goal and what it may do stand together | ✓ |
| 02.2 | "Assist me" is the only choice; nothing watches before "Use these instructions" or "Find matching jobs" | ✓ |
| 02.10, 02.11, 02.12, 02.15 | One sheet, from both composers, a task's page, Compare bids and Taken care of; it says who sees what; a draft starts nothing | ✓ |
| 03.1, 03.2, 03.3, 03.5, 03.9 | Both composers and the sheet. "Negotiate for me" isn't shown, and with Need now the card isn't there | ✓ |
| 03.6 | "Review task" with "Everyone sees this" and "Only you see this"; "Save draft" keeps it on this device | ✓ |
| 03.7 | A set price shows the typical range, labeled as our estimate, and offers no counter | ✓ |
| 03.8 | "$40 will be held on Visa ···· 4242 as soon as someone accepts" on the review, before "Post task" | ✓ |
| 04.1 to 04.4 | "Review your bid", with $85.00, −$12.75, $72.25, −$6.25 and "Estimated $44 per hour" | ✓ |
| 04.5 to 04.7, 04.11 | Compare bids; the poster reads the same answers the helper gave | ✓ |
| 08.1 to 08.4 | Taken care of: Coming up, Done today, Off, "Pause all", "Earlier"; Needs you: bids to compare, jobs that fit, a bid to check | ✓ |
| 10.5 | A helper's time is on the clock at the task, and says so when the device's is another | ✓ |
| 14.8 | A refusal shows the server's words; a lost answer is never shown as done; nothing is kept to send later | ✓ |
| 15.1, 15.7 | The terms are shown for correction; the privacy page, Settings and the sheets say what these two features do now | ✓ |
| 17.5, 17.8 | Paused on another device, this one says so; starting again always shows the terms first | ✓ |
| 18.1 to 18.4 | Set a price with one higher suggestion; Need now; Get bids, "Get quotes" for licensed work; an older open bid keeps its own form | ✓ |
| 18.6 to 18.9 | Requirements in both composers and the bid form; answers against the version of the task; "The task changed. Check your bid." | ✓ |
| 23.2 to 23.4 | Reload, keyboard alone, dark mode, offline, a stranger, an older app's bid, and every page as before with the switches off | ✓ |
| 26.1, 26.3 | "Pause automatic work?", and "I couldn't confirm the pause. Check your active deals." when it has no answer | ✓ |
| 27.1, 27.2 | "Find work for me" and "Send a bid" | ✓ |
| 29.1, 30.1 | Taken care of and Compare bids side by side from 1,024 px; an overview with counts before a choice | ✓ |

## Decided on the web

| Decision | Why |
|---|---|
| "What must the job include?" is a part of each composer's one page, with "Skip this", instead of a step with "Next" | Both composers are one page already |
| The list under Compare bids on a task's page stays, with its Reject and Counter | Nothing existing is removed, and Compare bids has no "Pass" |
| "Hire help" in the + button opens the quick composer's page while `gig_scope` is on | Its small window has no room for the list, the sheet and the review |
| "Use my estimates" can be turned off: then travel isn't counted | The design draws it as a choice |
| Drafts are kept under the account, for a month at most, and go on signing out | They can hold a limit |
| The bid that was on the screen goes to the payment step in its address, as its amount and time (`seen`) | A bid that moved since is refused before anything begins. Neither is private |

## Not on the web yet

- The composer for a household task can't carry a list: its own route has no field for it. Those tasks work as before.
