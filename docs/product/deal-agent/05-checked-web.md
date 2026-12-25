# The checklist on the web: phases 1 to 3

Phase 3 is the last part of this page. First, every line of [the checklist](./01-checklist.md) that the website builds in phases 1 and 2, ticked after it was seen in a real browser
against a local backend and database (December 25, 2026), at 1280 and 390 wide, with two people. Two fresh critics then compared the
running pages with the design; what they found is repaired. It is a file of its own so that the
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
| 18.1 to 18.4 | Set a price with one higher suggestion; Need now, refused without a verified home; Get bids, "Get quotes" for licensed work; an older open bid keeps its own form | ✓ ("Don't set off yet." after a failed hold needs Stripe: not seen) |
| 18.6 to 18.9 | Requirements in both composers and the bid form; answers against the version of the task; "The task changed. Check your bid." | ✓ |
| 23.2 to 23.4 | Reload, keyboard alone, dark mode, offline, a stranger, an older app's bid, and every page as before with the switches off | ✓ |
| 26.1, 26.3 | "Pause automatic work?", and "I couldn't confirm the pause. Check your active deals." when it has no answer | ✓ |
| 27.1, 27.2 | "Find work for me" and "Send a bid" | ✓ |
| 29.1, 30.1 | Taken care of and Compare bids side by side from 1,024 px; an overview with counts before a choice | ✓ |

## Decided on the web

| Decision | Why |
|---|---|
| "What must the job include?" is a part of each composer's one page, with "Skip this", instead of a step with "Next" | Both composers are one page already |
| The list under Compare bids on a task's page stays, with its Reject and Counter. Its Accept opens the bid on Compare bids, and it calls none "Best Match" | Nothing existing is removed, Compare bids has no "Pass", and there is one recommendation, not two |
| The payment step that Compare bids opens says whose bid it is, when, and what it includes, and comes into sight | On a phone it was two screens down and named nobody |
| The + button isn't on these pages while the switch is on | It covered the words and the ticks |
| "Hire help" in the + button opens the quick composer's page while `gig_scope` is on | Its small window has no room for the list, the sheet and the review |
| "Use my estimates" can be turned off: then travel isn't counted | The design draws it as a choice |
| Drafts are kept under the account, for a month at most, and go on signing out | They can hold a limit |
| The bid that was on the screen goes to the payment step in its address, as its amount and time (`seen`) | A bid that moved since is refused before anything begins. Neither is private |

## Not on the web yet

- The composer for a household task can't carry a list: its own route has no field for it. Those tasks work as before.

## Not checked, and still weak

- Not checked: real card holds and payments, the assistant's answer that offers "Find work for me" (no AI key locally), a real screen
  reader, browsers other than Chrome, and more than four bids at once.
- A poster whose device is in another time zone than the task types times on their own clock. A helper's times are on the task's.
- A bid being typed is lost when the switch goes off while the form is open.
- At the largest text on a phone (195 px) the older parts of a task's page still scroll sideways.

# Phase 3: offers for discussion and "Negotiate for me"

Seen on December 25, 2026 at 1280 and 390 wide with two people, on a local backend with the job that answers for Pantopus run by hand.
Built from [the contract](./05-negotiation-contract.md) and [the drawings](./06-six-screens.html). Behind `deal_negotiation`, off. Two
fresh reviewers then used the running pages beside the design; 31 points, all of the website's repaired. The second one scanned about 150
answers with "Negotiate for me" on both sides: nothing of the other person's instruction was in them.

| Line | Where on the web | Seen |
|---|---|---|
| 02.3, 03.4 | "Negotiate for me" beside "Assist me" on the one sheet, from both composers, a task's page, Compare bids and a deal; never chosen at first; what it may do and never does stand above the button | ✓ |
| 02.13 | "I'll do this one by hand" on a discussion: Pantopus sends nothing more there | ✓ |
| 10.5 | An offer's time is on the clock at the task, inside its window | ✓ |
| 12.4 | A discussion that ended elsewhere says so in the server's words, and offers nothing | ✓ (reading "Already taken" itself: only on the server) |
| 15.7 | The privacy page and Settings say that Pantopus can send offers and questions for someone who turned this on, what the other person sees, and what they never see | ✓ |
| 19.1 | "For discussion" on every page, row and preview; both people can do all of it by hand | ✓ |
| 19.5 | Every offer says who made it, with a mark when Pantopus wrote it, when it runs out and what changed; the yes stands under the whole offer | ✓ |
| 19.6 | A yes to an older offer, a second device, a lost answer, a pass, a block, taking over, a stranger: one step each, and nothing of the other person's instruction in what the browser got | ✓ |
| 23.2 to 23.4 | Reload, keyboard alone, dark mode, the largest text, offline; with the switch off no new request, no new button, and a link to a discussion under way still opens, can be read and passed | ✓ |
| 30.1 | A poster's discussion beside the bids from 1,024 px; arrow keys through both lists; Back returns to the row | ✓ |

## Decided on the web

| Decision | Why |
|---|---|
| While a discussion is open and there is no bid yet, the bid form stands behind "Send a bid without it", which says that it ends the discussion | Two forms for one price side by side, and one quietly ends the other |
| The terms are read back 0.7 seconds after the last change, and only the reading on the screen can be turned on | The permission has to be the one that was read, and the route has a limit |
| A sheet that is open while the other person answers closes, and the page says so | What was being written was about an older offer |
| When a step's answer got lost, the page is read before anything is said: it is there, or "We couldn't send this. Try again.", or nobody knows yet | An offer uses a turn. A second try carries the same number, so it can't count twice |
| After a step the buttons wait a second and a half, and the keyboard goes to where it stands now | "Send $85 bid" takes the place of the yes, and a second press sent it |
| Why something wasn't sent stands over a sheet's buttons, not under its form | Under the form it was out of sight on a phone, and the button seemed to do nothing |
| The round chat button isn't on these pages. Messages stay in the bar at the top | It covered the answers |
| The helper's task page asks for a discussion also while the switch is off | One that is under way has to be found and ended |
| Where the reader's clock is another one than the task's, a discussion, an offer's preview, Compare bids and a deal say "Times are at the task: Pacific Time." | "Open until 8:54 AM" was read three hours early in New York |
| The composer reads the instructions back for "Assist me" as well | "Pantopus can handle 5 at a time. Stop one first." is said in the sheet, not after the task is posted |
| Terms that can't be read back say so in place of the older lists | The lists of other terms stood there, gray, with a gray button and no reason |
| Need now only looked at in the quick composer gives the chosen day back | It turned the task into "As soon as possible" without a word |
| Deals, discussions and take-home pay are left whole out of the development log | A list of private fields is out of date with the next field |

## Not checked, and still weak

- Not checked: the payment behind "Review $85 booking" (no Stripe keys locally), a real screen reader, browsers other than Chrome, and a business's managers.
- An offer that is being written is lost when the sheet closes. It is never kept, so that it can't be sent late.
- Pantopus answers after about five minutes. The page doesn't say so while it waits.

# Phase 4A: buying and selling items

Seen on December 25, 2026 at 1280 and 390 wide with up to four people, on a local backend with the jobs that act for Pantopus run by
hand. Built from [the contract](./07-items-contract.md) and [the drawings](./12-eight-screens.html). Behind `deal_items`, with `deal_agent`,
`deal_negotiation` and `deal_auto_accept` for their parts, all off.

| Line | Where on the web | Seen |
|---|---|---|
| 05.1, 05.2 | `/app/deals/find-item`, from the Marketplace, Saved, Taken care of and Settings; "Start looking" and "Save search only" | ✓ |
| 05.3 | `/app/deals/{id}`: "$230 delivered …", with "Electric and working, confirmed by the seller", $215, $15, $0 and $230, "The $200 desk is pickup only.", "Review offer", and "Review agreement" for terms from a discussion | ✓ |
| 05.4, 05.8 | A saved search starts nothing. Nothing offers to raise the total or the distance; "Change search" is the only way | ✓ |
| 05.5, 05.6 | "Nothing fits yet." with "Change search" first; the pickup-only desk is in neither list when it has to be delivered | ✓ |
| 05.7 | The listing changed between the review and the send: nothing was sent, both hours stand side by side, and the time is chosen again | ✓ |
| 06.1 | "Sell with Pantopus" over the listing form, "Review listing", "Save draft" | ✓ |
| 06.2 | Suggestions beside their questions, never chosen. Everything is a public listing in this phase | ✓ ("From your photos" needs an AI key: not seen) |
| 06.3, 06.4 | `/app/marketplace/{id}/ask`: "Two people want to know", the box unchecked, "What they'll see", "Answer once", "Unsure", "Skip" | ✓ |
| 06.5, 07.1 | The offer form, its review with "You'll need help loading.", and "Look at your offer again" | ✓ |
| 07.2, 07.3 | `/app/marketplace/{id}/offers/{offer}`: the same offer for the seller, with what they receive. The buyer's answers hold no minimum, order, reason or other offer | ✓ |
| 07.4 | After a yes the others are let go; the seller reads the payment's state, the buyer "I have it. Pay $230" while their card is held | ✓ up to the charge, which needs Stripe |
| 07.5 | No address in the form, the listing's hours, an offer or a discussion | ✓ |
| 16.4 | "Prices around here" in the server's words | ✓ ("Not enough local evidence.") |
| 20.3 | The three strategies, and "It means $353 or more for the item, paid by card." for $300 after fees | ✓ |
| 20.4 | "Say yes for me": off at first, its sentence marked above the button, one yes through the job, not at once, with its receipt | ✓ |
| 31.1 to 31.3 | The design's four turns by hand and with "Negotiate for me" on both sides: $330, $410, $370 or $380 with loading, $385, settled | ✓ |

## Decided on the web

| Decision | Why |
|---|---|
| A buyer's offer is a sheet over the listing, without an address of its own | It is never kept to send later |
| The day of an offer starts with the seller's first free hour | An hour is what is agreed on inside their longer one |
| "Take it back" stands beside a confirmed answer on the form | A second press on a chosen answer isn't something people try |
| Facts and hours are taken from the listing's older draft, which this browser keeps for whoever sits there. "Save draft" keeps the form under the seller's account | The hours say when somebody is at home |
| The words of a Marketplace search are handed to "Find it for me" in memory | They don't belong in an address |
| "Ask Jamie to confirm" and "They paid me another way" are two buttons while a card is held | Only the buyer's yes charges it, and the other one charges nobody |
| "I have it. Pay $230" shows on the buyer's listing page whenever the server asks it, also with every switch off | A card sale can't end without it (contract, 5.1) |
| `/app/listing-offers?listingId=` leads to the new list while the switch is on | Older addresses keep working |
| Editing a listing sends only the facts and hours that were changed, over the version the form was opened with | A form left open on another device undid a correction |
| The place's public name is the town, unless the seller chose "Exact address" | A picked home's address was shown to everybody |
| When the listing changes under an offer, the price, delivery or pickup and who loads stay as chosen. Only the day is chosen again | A delivery had become a pickup without a word |
| Asking for less than was offered needs a second yes | It goes out at once and can't be taken back |
| "Mark it done" waits for the buyer to read a correction only while a card is held | What is paid by hand is between the two of them |

## What two fresh looks found

Two review agents that hadn't built it played everything on December 25, 2026, one after the other, against the design and the contract. The first found 24 points, the second 30.
What was the website's is repaired, and each repair was played again as it was found. What is the server's was sent to its session:
the design's own "height-adjustable desk" isn't found by "standing desk", the seller's hours reach signed-out people through the
answer (the page never showed them), a sale paid in cash still lists a fee, a search goes on saying "Nothing fits yet" until its job has
seen the yes, and some sentences.

## Not checked, and still weak

- Not checked: the charge of a held card and the checkout itself (no Stripe keys), a listing from photos (no AI key), the assistant's
  answer that offers "Find it for me", a real screen reader, browsers other than Chrome.
- The website has no card checkout for the Marketplace, as before: a buyer who agreed is told that paying by card is in the app.
- A discussion about an item is read again once a minute and when the window comes back, not at once as a task's: the server sends no
  live message for listings.
