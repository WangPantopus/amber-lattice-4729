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
- ~~The website has no card checkout for the Marketplace.~~ It has one since the founder's review: "Hold $230 on my card", below.
- A discussion about an item is read again once a minute and when the window comes back, not at once as a task's: the server sends no
  live message for listings.

# The website: agreeing by itself and handing over (phase 5), learning and repeating (phase 6), and the founder's review

December 25, 2026. Contracts [09](./09-commitment-contract.md), [10](./10-learning-contract.md), [18](./18-badge-contract.md) and [19](./19-short-sheet-contract.md), drawings 52 to 86, and [17-founder-review.md](./17-founder-review.md), which wins over the others.
Played in Chrome with four made-up people against a real local server and database, with a stand-in for Stripe, at 390 px; at 1,280 px what has two columns.

| What | Seen |
|---|---|
| **Three levels, one chosen**, for a helper, a poster, a seller, and two for a buyer (R1.3) | The text, "What you get" and "What you allow" change with the choice. "Handle everything" on for real: a yes of $70 for a helper, one reservation for a poster. A seller's was turned on, from $365; an offer it accepted was played before the review |
| **The short sheet** (R2.1) | A first offer of $40 from the typical price; with a limit of $30 the field is empty and stands among the rules, never moved; with $90 it is $40 again |
| **The seller's sums** (R1.5) | "At least $319, so that you receive $300.", "Buyer offers at least $365 → You receive $344.25 after the card fee", and the line under a listing's price |
| **Paying** (R1.5, 83A) | "Hold $230 on my card" with Stripe's own form (its script replaced by a stand-in): declined, then held, then the handover; "Other ways to pay" and "Release reservation" |
| **At the door** (R1.2) | Both answers of "Do you have it?" with what follows; the seller asked first; without an agreed hour from the first minute; a hold that had ended |
| **Handing over** | Confirming with its checks, the code at a door without a connection, a wrong code, a code used up while the bank was away, "They have it", a silent bank and both ways out |
| **Private reasons** (R2.4) | The page and the notice on the other side are the same to the letter for each of the three and without a reason; the two lists in a task's own dialog; blocking and reporting are offered, and weren't pressed |
| **Badges** (R1.4a), **no "Reserve"** (R1.4b) | On bids, discussions, offers, the seller's list, my bids, a reservation, a receipt, the recap |
| **A reservation** (81A, 81B) | "Why I chose this one", closed, on the poster's card; "When" and "You’d receive" for the helper; released while the helper looked, without a reload |
| **A result, a bid and an offer** (R2.2) | The picture or a drawing of its kind, the price, one line, one button, "Why I chose this one" closed |
| **What it may learn from** | Three sources off at first, a suggestion, Remember, the next search with it, forgetting it while a form is open and while a search runs, a source turned off and "Keep using it" |
| **Repeat this** | A buyer's, a helper's and a poster's, from start to pause, a new look and its end; changed in two tabs |
| **Plan my weekend** | The design's numbers to the dollar; a bid that waits, a job called off, a second plan for the same days |
| **Progress, "Ask Pantopus", the recap** (R3.1 to R3.3) | The rows; the server's own cards put into a chat for a buyer, a poster with a task and one without; December with three purchases |
| **Every size** (R1.6) | Eleven pages at 320 px, with text twice as large, and in a window 390 px high: nothing runs sideways. The main button of six sheets and forms can be reached and pressed at 320×568, with doubled text and at 844×390 |
| **Each switch off** | `deal_learning`, `deal_reserve` and `deal_auto_work`, one at a time: none of its parts is drawn, and the server isn't asked for them |

## Decided on the web

| Decision | Why |
|---|---|
| The goal's line of a sheet opens in place (what, how far, by when) and is open at first only while it says nothing | The founder's essentials stay in sight |
| "I'll look for the best fit within your rules …" is gone from the sheets | The review gives their order, and it isn't in it. "What you allow" says it exactly |
| "Repeat this" and what goes first at the same price stand in the closed row, or as one quiet row under it | They aren't essentials |
| On a phone a job of the weekend opens what it leaves, with the way to the task; on a wide page it opens beside the days | Drawing 76 |
| The words of "Repeat this", and what a card in the chat had, go to the next page in memory for fifteen seconds | A limit may be in them: never an address, never storage. A reload forgets them |
| After the hold the form waits up to twelve seconds until the bank said yes. "Processing" isn't a yes | The page says "held" only then |
| A first offer is filled in once. Whoever changed or emptied it keeps what they did, until the sheet is opened again | It had come back while somebody typed: 55 became 4055 |
| What was filled in goes when "Handle everything" is chosen, and is there again with "Negotiate for me" | 1.3: with that level a first offer is only ever their own |
| With "Handle everything" the last offer can only be typed after a first one, and isn't sent without it | It negotiates only from a first offer of their own. A last one alone allowed nothing, and a seller's was refused for it |
| On a wide page the recommended bid stands large and first in the list, with the one filled button; its details open beside it | 2.2 |
| On a task's page a bid that is reserved has no "Reject" and "Counter" | Paying and releasing are on Compare bids |
| A bid that isn't in the list any more asks for its receipt | Once a task is booked the page says nothing about reserving |

## What fresh looks found

One agent that hadn't built it played contract 09, another contract 10. They found 25 and 31 points. What was the website's is repaired and was played again as it was found; the rest went to the server's sessions.
The worst of these: a hold that had ended before the buyer confirmed read as "It's done"; a cancellation promised a release that waited for the seller; a form stayed stuck after its preference was forgotten on another device; "Repeat this" widened a search from tables to all furniture.

A third agent then played both contracts and the review together, and found 19 points and seven small ones. The website's are repaired and were played again: the first offer that filled itself in again, also for "Handle everything"; "held on your card" while the bank had only said "processing"; an offer that ended while the buyer paid;
green for something nobody had paid; two words for one status; a second tab that was stuck; the keyboard lost after "Start looking"; a row that opened by itself. The server's went to its two sessions. Played again after their repairs: a sale the seller cancels without a reason is on sale again (it had been archived); a reserved helper reads the same in Taken care of, on the task and in Compare bids; "Not paid yet" on the seller's page; Pause all with a way to each promise.

## Not checked, and still weak

- Not checked: a real card, Stripe's real form and a bank's own page in between; the assistant itself (no model was asked); a real screen reader; browsers other than Chrome; notices on a phone.
- After a reload a repeating form and an adjusted card start empty, by the decision above.
- The task's own page is as it was: its header is a little too wide at 390 px when "Save" and "Report" stand beside a short title.

# The website: one automatic hold, another time at a handover, and the late fee of a task

From [the contract](./09-commitment-contract.md), sections 10 and 11, and [the rules for spending](./13-spending-rules.md), played in Chrome on December 26, 2026, signed in as
both sides against a local server with the server's parts of all three and a stand-in for Stripe. Behind `deal_auto_hold`, `deal_reserve` and `deal_fee_waiver`, all off.

| Part | Where on the website | Seen as |
|---|---|---|
| 07A, 07B | The third level "Handle everything" on "Buy with Pantopus", then a page of its own: "Reserve one match for me", and apart from it the card, the most, the month, the hours, "Allow one automatic hold" or "Ask me before any hold" | buyer |
| The proof | The exact words first, then signing in again, for this alone; a wrong password allows nothing | buyer |
| 10.1 | On the search's page: what is allowed, "Take this back" | buyer |
| 06B, 10.5 | The reserved purchase, "Permission and receipt"; canceled late, with what follows read before the tap | buyer; the seller, who never reads "late" and gets no receipt |
| 11.1 | "Suggest another time" from either side, over everything else for whoever answers; yes, no, "Take it back", and why there is no third change | both at once |
| 11.2 | Under a private reason: waived, or "Ask us to look at it"; then on `/app/admin/handovers` who asks, by when, and what each answer does to both | poster, the person who looks; what the helper reads |

Also seen: the answer to a yes lost on the way (found again) and a yes that never arrived (nothing claimed), a search changed on another device under the open page, a suggestion taken back while the yes to
it was on its way, somebody else having decided about a fee first, offline, a debit card, no credit card, each switch off (no trace), 390 and 1,280 px, and double size in 320 px.

Later the same morning: that a reservation is over, read by both sides after they missed the notice (`ended_reservation`), and one badge, the server's, on a listing that is on hold. Both also against the server as it goes into
`dev` before the three parts above are there: then a search has no "Handle everything", the permission's address leads back to the search, and canceling a task works as today.

Played once more, about 7 AM, against the servers' newest parts (42683a34ac, 64fd4461c0): allowing a hold from the first tap to taking it back, what is missing said by the server at its field, the words they allowed
to be read again, the receipt from the buyer's own offer during and after the handover, the new time, the late cancellation, the late fee with its new sentence, and an admin who can't decide about a task of their own.

And about 9 AM against 8322e6d124 and b8744471e7, where a pause no longer cancels what a seller has said yes to:

- While an offer of Pantopus' waits, "Pause this search" asks first and says that the $230 offer is taken back. "Keep looking" changes nothing; "Pause" withdraws it.
- After the seller's yes, while no card is held yet, "Take this back" stays on the search's page. A pause says that the yes stays, and it does; "Take this back" and "Stop looking" say that it is canceled, and it is, and the seller hears it.
- Changing the search at that moment says that the yes stays and that they decide about it themselves, and leads back to the search instead of the page to allow another.
- After the pause the buyer is asked once, though the job ran twice. The notice leads to the item, where it can be reserved by hand or released. It was released; nothing was charged.
- A search that a repeating one started has the line instead of the buttons, and "Pause all" names each offer that is taken back.

And about 10 AM against 299f942321, with `dev` as it was after the landing:

- After two late cancellations the page about a hold says so and until which day, asks nothing about a card, and lets reserving without a hold go on.
- With $80 of the month left and $250 a purchase, that is said above the button and once more beside the words. With $50 a purchase it is not.
- After the seller's yes the listing and the offer say when Pantopus holds the card, or why it doesn't ("Your card has changed since you allowed it. …"), before the way by hand. The seller reads nothing of it.
- With items switched off while a card was held, the listing still led to the handover, its page and the receipt opened, for the seller too. Any other handover or receipt led away without a trace.

**Against `dev`'s own server** (9d9b8d1cc7, December 26, 10:45 AM), which has neither the hold, the new time nor the late fee: a search has no "Handle everything" and says nothing of a permission, its
address leads back to the search; a handover is as before for both sides, without another time and without a receipt, and canceling releases the hold; a private reason on a late cancellation says nothing
of a waived fee, and the task is canceled with the $5 it named; the admins' page has its first list alone and no error.

On December 26 at noon against the hold's last version on the server (88ff58de28), in Chrome at the width of a phone. The waits were real: a row was locked in the database while somebody tapped.

- "Try again in a moment" for a pause, "Take this back", "Stop looking" and "Delete": the server's own sentence, nothing changed, and the same tap goes through afterwards. Also when only half of it was done ("What I sent for you is canceled, and the search still runs."): the page then shows exactly that.
- The receipt after a release has no month. **The page broke on that, and is repaired.**
- A paused search, and one that is over, go on showing the offers that still stand, and lead to them.
- A search deleted while a seller had said yes: the seller hears once that it was canceled, and reads "Canceled" on the listing, on the handover and among the offers. **Among the offers the badge was missing, and is there now.**
- Another time for the handover of something with a hold: suggested and answered from both sides, taken back, taken back while the yes was on its way, and no third change.

On December 26 in the afternoon against the server's second part of the hold (pull request 7526), in Chrome at the width of a phone, as buyer and seller. The bank's refusal came from a stand-in, and the days were moved in the database.

- "I have it", and nothing was charged, a day later: the open page comes along by itself, says so, and keeps both "Something is wrong" and the button to confirm once more. Confirmed again, it is paid on both sides. The seller reads that they weren't paid, and why.
- What is wrong, told from there: **the new sentence stood out of sight, and when only the answer got lost the page said that it couldn't confirm, although it had gone through. Both are repaired.**
- At the bank's end it isn't back on sale: the seller reads that, and puts it back with "Status".
- The month's sentence ends the line of the permission, on the search's page.
- A search that is changed after a seller has said yes: **the form left out what becomes of that one with "Handle everything". It says it now, once, in the server's words:** beside the button while something allowed ends with it, and else under the choice. A search that a repeating one started has no "Handle everything".

On December 26, back on sale with "Status" (server: pull requests 7531 and 7533), as seller and as another person: put away by hand, run out by the clock, and after "It’s broken or changed". Each is found again in the list, in the search and on the map. **The card of an ended sale went on saying "It’s off sale until you put it back." over a listing that was back, until the page was loaded again. It is read again now with every change of the status.**

After the seller's no, a buyer read "This one went to someone else." also when the listing had only been taken down or had run out. It says "This isn’t for sale any more." then, as Android does. Sold, or held for somebody else, it keeps the sentence. Seen as the buyer in each of these, and on sale again.

A post for something somebody is looking for has a budget, not a price: its form for changing it, My listings and the public page say so now, also for a post made on a phone, which kept the amount as its price. Seen on December 26 as its owner and as somebody else, with a budget, with only a price, and with neither (server: pull request 7551).

## What a fresh look found

Somebody who hadn't built it read the code against the servers' and found 13 points. All are repaired; the first six were played as they were found, in Chrome.

- With the one free waiver used up on another task, the dialog went on saying "waived this time" and would have sent the terms with the fee. Now every sentence about the fee comes from the same reading of the terms that is sent, and a change is said and has to be read first.
- After a reading that failed, "Check status" brought back the terms with the fee under a reason that waives it.
- A request that was kept with the fee in it could not be sent again.
- A cancellation that got lost looked done when the seller suggested another time in the same moment.
- Saving a search ended a standing permission without a word. The form says so now, and leads back to it.
- "Handle everything" was offered for a search that repeats, and "Ask before reserving" stood under a permission that it didn't take back.
- Smaller: the payment's panel asked people to contact support while somebody looks at the fee; the admin's page said "Both are told" before they were; a time of more than 12 hours was refused without saying why.

## Decided on the web

| Decision | Why |
|---|---|
| What is missing for "Handle everything" (a first offer, a kind, a limit) is marked only once they try to go on | Right after choosing it, nothing is wrong yet |
| When something changed underneath, the page starts over with nothing chosen, and says why | A yes must never be carried over to other words |
| By when there is an answer about a fee is said beside the page, not in the dialog | The dialog closes with the canceled task |
| A handover's page reads again with every notification, and every ten seconds while a time waits | Taking a suggestion back is told to nobody, and the other one could still say yes to it |
| "Exact address" and "Meetup area" say that buyers see a pin near it | They never got the exact point |

## Not checked, and still weak

- Not checked: a real card, a real bank, Safari and Firefox, a real screen reader.
- Later, on the canceled task's page, nothing says that somebody still looks at the fee. The notice with the answer does.
