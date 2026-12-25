# The checklist on Android: phases 1 and 2

Every line of [the checklist](./01-checklist.md) that the Android app builds in phases 1 and 2, ticked after it was seen in an
emulator (a phone, 1080 by 2400) against a local backend and database on December 25, 2026, with a poster, three helpers and a
stranger. It is a file of its own so that the sessions for the web, iPhone and Android don't edit the same rows. Everything is behind
`gig_scope` and `deal_agent`, both off, and the build's `open_gigs`.

| Line | Where on Android | Seen |
|---|---|---|
| 01.1 | Compare bids: Jamie's $85 is explained as the better fit than Alex's $70, and the poster picks and pays | ✓ |
| 02.1 | "Let Pantopus handle it", "Find work for me" and a deal's own page: the goal and what it may do stand together | ✓ |
| 02.2 | "Assist me" is the only choice; nothing watches before "Use these instructions" or "Find matching jobs" | ✓ |
| 02.10 | One sheet, from the composer, a task's page, Compare bids, a deal and Taken care of | ✓ (from the assistant: the link is there, but no AI key locally, so its answer wasn't seen) |
| 02.11, 02.12, 02.15 | It says who sees what; it is edited in place; posting stays its own tap; the promise stands under it | ✓ |
| 03.1, 03.2, 03.3, 03.5, 03.9 | The composer's price step and the sheet. "Negotiate for me" isn't shown, and with Need now the card isn't there | ✓ |
| 03.6 | "Review task" with "Everyone sees this" and "Only you see this", both on one screen: the older optional details open from a row. "Save draft" keeps it on this phone; it opens again where it was left, and starts nothing | ✓ |
| 03.7 | A set price shows the typical range, labeled as our estimate, and offers no counter | ✓ |
| 03.8 | "The price will be held on Visa ···· 4242 as soon as someone accepts" on the price step, and the amount and the card on the review | ✓ |
| 04.1 to 04.4 | "Review your bid" with $85.00, −$12.75, $72.25, the travel cost and "Estimated $44 per hour"; "Edit estimate ›" | ✓ |
| 04.5 to 04.7, 04.11 | Compare bids, a bid's own page, and the same answers on both sides | ✓ (also "Hired before", extras as part of the total and a bid that expired; a real photo: not seen) |
| 08.1 to 08.4 | Taken care of: Coming up, Done today, Off, "Pause all", "View earlier activity"; Needs you: a bid to check, and "Three bids: Leaf cleanup" with "Compare bids" | ✓ |
| 10.5 | Times are on the clock at the task, and the page says so when the phone's is another | ✓ (a time the clock change makes unclear: only the server's words, not seen) |
| 14.8 | A refusal shows the server's words; a lost answer is never shown as done; offline the button is gray and nothing is kept to send later | ✓ |
| 15.1 | A search or an instruction shows its terms, and shows them again before it starts again | ✓ |
| 17.5, 17.8 | Paused elsewhere, the relaunched app says so; starting again always shows the terms first; stopping asks first | ✓ |
| 18.1 | A set price with one higher suggestion and its reason, "Compare helpers", nothing called a bid | ✓ |
| 18.2 | Need now refused without a verified home; "don't set off yet" while the money isn't held | ✓ (a card that Stripe itself declines: not seen) |
| 18.3 | "Get bids", "Get quotes" for licensed work, and the refusal without a license; one drafted change that the poster edits and sends | ✓ |
| 18.6 | Requirements in the composer and the bid form, answers against the version of the task, "The task changed. Check your bid.", an older bid that hasn't said, and an older task open to offers, whose form has no list | ✓ |
| 18.7 | Categories, distance, times, travel allowances and minimum rate, and nothing more; a job that overlaps another is said | ✓ (too little time between two jobs: only the server's words, not seen) |
| 18.8, 18.9 | The server's order; nothing is sent by itself; complete, partial and unknown bids; relaunch, a change, a changed task | ✓ |
| 26.1, 26.3 | "Pause automatic work?", and "I couldn't confirm the pause. Check your active deals." when there is no answer | ✓ |
| 27.1, 27.2 | "Find work for me" and "Send a bid" | ✓ |

Also seen: the process ended by the system with a sheet, a form and the composer open (everything typed came back), the phone turned
on its side, the largest text, the real TalkBack listened to on six pages, a link from a cold start and after signing in, a
notification in the app's own list, and a stranger and the other helper refused by the server.

**With the switches off** the same steps were taken on today's build and on this one, as a visitor, a helper with an offer and the
poster: the task page, the older bid sheet, the composer's steps, the tasks list and Taken care of came out the same, to the pixel.

## Decided on Android

| Decision | Why |
|---|---|
| "What must the job include?" is a step of the composer, between the details and the price, and only where the kind of work has a list | The composer on the phone goes step by step already |
| "Post a task" in the menu opens the steps, not the quick form, while `gig_scope` is on. The quick form stays for changing a task and for a business, with the same list | The one sheet and "Review task" need the room |
| "Review $85 booking" opens a short sheet first: who, when, what it covers and the whole price. "Continue to payment" is the app's own step | Stripe's sheet names neither the person nor the time |
| The notice about a changed task stands at the top of its page, not only on the bid | Whoever comes from the notification sees why |
| "Done by" under the start sets the end of the time window | The design's "9 AM–noon" needs both |
| "View earlier activity" shows once there is some | A row that opens an empty page helps nobody |
| The paid extras are listed on every requirement, not only the one they go with | The server's list doesn't say which belongs to which |
| On a phone on its side and at the largest text the buttons are the last thing on the page | Pinned, they would leave a strip to read in |
| Saved drafts go after thirty days, on signing out and when they are posted or sent, and are left out of backups and transfers | The privacy page says so |

## Not checked, and still weak

- Not checked: real card holds and payments (a stand-in answered for Stripe), a push that arrives over Google's service, a physical
  phone, tablets and folding phones, the assistant's answer that offers "Find work for me", and more than four bids at once.
- After the app comes back from the background the switches are read again; a switch that goes off while a form is open closes it, and
  what was typed is gone unless it was saved.
- An older task's page keeps its older layout, which is long: "Your bid" is far down.
