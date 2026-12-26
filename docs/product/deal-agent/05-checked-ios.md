# The checklist on iPhone, iPad and the iPhone Duo: phases 1 to 6

Phases 3 to 6 are the last parts of this page. First, every line of [the checklist](./01-checklist.md) that the iOS app builds in phases 1 and 2, ticked after it was seen in the running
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
| While a discussion is open, the task page's main button is "See the discussion", with a quiet "Send a bid without it", or "Change my bid by hand", that first says that it ends the discussion | Two forms for one price side by side, and one quietly ends the other. An answer that waits lay below the map |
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

# Phase 4: buying and selling, private matches, the founder's review, and a search of the home

Seen on December 25, 2026 on an iPhone, a 13" iPad and the iPhone Duo with three made-up people, on a local backend and database. Built from
[contract 07](./07-items-contract.md), [08](./08-private-matches-contract.md) and [11](./11-household-search-contract.md), and from
[the founder's review](./17-founder-review.md), which wins where they differ. Behind `deal_items`, `deal_private` and `deal_household`, all off.

| Line | Where in the app | Seen |
|---|---|---|
| 05.1, 05.2, 20.1 | "Find it for me" in the Marketplace, in Taken care of, on a saved search and on a quiet heads-up. "Save search only" stands beside "Start looking" | ✓ |
| 05.3, 05.5 | A search's page: the one that fits best with its full price, the others, what isn't said and can be asked, "Nothing fits yet" with "Change search" and "Stop" | ✓ |
| 06.1, 06.2 | "Sell with Pantopus" on a listing, its offers and the listing's form; who can see it is chosen before it goes up; only what the seller taps is a fact | ✓ |
| 06.3, 06.4 | What people want to know, once for each question: Yes, No, Unsure, "Add to its facts" that starts unchecked, or skipped | ✓ |
| 07.1, 07.2, 07.4 | An offer with payment, pickup and loading, read back before it is sent; the seller's side with what is left after the fee; the yes, and the payment as its own step | ✓ (without a real card) |
| 08.2 | Taken care of and Needs you for buying and selling, with what Pantopus did so far | ✓ |
| 20.2 | A listing from photos: the review page, the kind of thing and its facts (the draft itself needs an AI key) | ✓ |
| 20.6 | Private matches in a search, "Ask the owner", the thing's own page, "Selling" with both kinds of offers | ✓ |
| R1.1 | "Private match" stays chosen whatever goes wrong; only a tap on "Review as a public listing" changes it | ✓ |
| R1.3 | Three levels for a poster, a helper and a seller, two for a buyer; one of them chosen | ✓ |
| R1.4a | The server's own status on every row and page of a deal, none where it sends none; an unpaid agreement is amber | ✓ |
| R2.1 | The short sheet for all four roles: the goal, the level, a few rules, one closed row, what is allowed, then the button | ✓ |
| R1.5 | What is left of an amount, in the server's words, right under it while it is typed: the listing's price, the minimum, "Accept from", the first and last offer, what is asked for instead | ✓ |
| R2.2 | The thing's photo or a drawing of its kind, the final price as the largest thing, "$45 below asking" where the server has it, the status, one line, "Why I chose this one" closed | ✓ (no result with a difference in the test data) |
| R2.5 | Search, "Selling" and the home's search; changing who can see something later isn't there | ✓ |
| R3.3 | "Your December with Pantopus" by its link; its row in Taken care of comes in the month after | ✓ (the row itself: not seen) |
| The home’s search (no number) | "Just mine" and "Our home's", the question for whoever starts the same, joining, its page, and what is left once it is taken back | ✓ |
| R2.3 | The new words | ✓ (the server still says "Aim for" in places) |
| R1.6 | The largest text on the short sheets and a search's page on the iPhone, on "Selling", an offer and "Suggest a change" on the open Duo; the main button is always in reach; what is typed stays through a fold | ✓ (the largest text on the iPad: not seen) |
| R3.1 | What Pantopus did, on the rows of Taken care of and on a deal's page | ✓ |
| R3.2 | One filled card from Ask Pantopus, its sheet filled in, and the composer where the words end | ✓ (the cards were put into a test conversation) |
| 29.1, 30.1 | Offers beside the open offer on the iPad and the open Duo, one side of the fold each; what is open stays through folding, what is typed stays through a turn | ✓ |

## Decided on iOS

| Decision | Why |
|---|---|
| The review of a private match is the last step of the form for a listing, not a sheet over it | The form already ends in a review, and Back leads to what has to be changed |
| A form that was private and was left comes back private; its minimum and hours lie in the file no backup holds | Kept without the choice, it would come back as a public listing |
| From a private match to a public listing, what was confirmed is suggested again and has to be tapped | It was said to people it fits, not to everyone |
| "Selling" opens from My listings, and is a page of the tab's own list | Opened from inside that page it drew itself without end on an iPad |
| On a big screen "Selling" has what waits for an answer in the first column and the rest in the second | One wide column left half of the open Duo empty |
| A private offer opens over "Selling"; a public one on its own page | A private one has no name, no chat and nothing to change: yes or no |
| Whoever starts what somebody at home shared is asked once, when nobody is typing, and again only at "Start looking" | The question takes the place of the form |
| Without a photo a small drawing stands for the thing: a sofa, a chair, a desk lamp, a bed, a bicycle | Never an empty box, and a house for a desk misleads |
| What is left of an amount stands under it only once the server has answered for exactly that amount | An older sum under a newer number would be wrong |
| Before a listing is posted for everyone, an unconfirmed "Put it up privately" from the same form is looked up | The same thing would stand in both places, and nobody would say so |
| A first or last offer whose row isn't on the sheet isn't sent, in all four roles | Left from "Negotiate for me", it blocked "Find work for me" with a line about a row that wasn't there |
| In the composer, "Negotiate for me" is turned on after the post only if what it may do reads word for word as it did on the sheet, and it ends when "Only you see this" said. Otherwise the task is up, the instructions aren't, and a button opens the sheet | Nobody had compared it, and a draft can lie for days between the two |
| "First offer" gets its place once, after the first reading with "Negotiate for me" | It moved behind the closed row while somebody typed in it |

## What a fresh look found

One reviewer who didn't know the work read all of it beside the founder's review and the contracts: sixteen points, all repaired. The three that mattered
most: a thing that could stand as a private match and a public listing at once, facts from a private form of one iPad window in the public form
of another, and a yes to an offer that was told before the server showed it.

## Not checked

- A real card: the payment was tried with a stand-in for Stripe, whose sheet can't open. Delivery offers were read, not paid.
- A real iPhone, iPad or Duo; VoiceOver by ear.
- What the assistant makes of a sentence, and a listing's draft from photos (no AI key locally).
- A phone that loses its connection between the two steps of "Put it up privately". The code looks it up; it wasn't cut there.

## Still weak

- "Sell with Pantopus" on a private match starts with an empty minimum, although its owner has just said one on the form. The server doesn't fill it in.
- "Save draft" on the form that starts with photos closes it and keeps nothing, on both phones. That is older than this work and the same in `dev`. What was typed does come back after the app was closed, a private one as private.
- Who can see something that is already up can't be changed on the phones, as decided: it is taken down and put up again.
- A seller's own bids on tasks show no "You receive" yet beyond what the bid form has always had.

# Phase 5: agreeing by itself, handing over, and where a listing is

December 25, 2026. [Contract 09](./09-commitment-contract.md), drawings 52, 53, 55 to 62, 77 and 81 to 83, and
[the founder's review](./17-founder-review.md), which wins. Seen with four made-up people on a local backend and database, with stand-ins for
Stripe, for photo storage, for the map's address search and for the draft from a photo. Behind `deal_reserve`, `deal_auto_work` and
`deal_auto_reserve`, all off; where a listing is goes with the Marketplace.

| Line | Where in the app | Seen |
|---|---|---|
| R1.2 | "Something is wrong" at the door: the seller is asked first, and the page says so; both answers of "Do you still have it?" and "Do you have it?"; without an answer the hold goes by the time that is named | ✓ buyer and seller |
| R1.3 | "Handle everything" for a helper and a poster, from the sheet, Compare bids and the form of a new task; what is missing stands at its own row; a first offer is only ever one they set themselves | ✓ helper and poster |
| R1.4a | One status word from the server, also on "Your bid", in My bids, on a receipt and at the handover | ✓ |
| R1.4b | No "Reserve" on a bid. One helper Pantopus reserved, over the bids: pay, release, what happens at the end, what they see, the receipt | ✓ poster; the helper's side beside it |
| R2.4 | Reasons in two groups. The other person reads "This was canceled." and nothing else, on the page and in the notice, also after "Safety concern" and a block | ✓ buyer |
| 53 | "Offers I've accepted for you" on the search's page, "Pantopus, for you" and "Nothing is booked yet" on the task | ✓ helper |
| 58 to 62, 82, 83 | "Hold $230 on my card", other ways to pay, held, at the door with two ticks, the yes, the code for a door without a connection, "They have it and haven't confirmed", paid, given back, canceled | ✓ both sides (without a real card) |
| 63 | "Pause all" says what stays: who is reserved, what is promised, each with its way there | ✓ |
| Where a listing is (no number) | A listing from the phone is found by a search nearby, by its saved address or a picked meet point; two other people got no point, address or home in any answer | ✓ seller, and two others on the server |

**A lost answer:** paying, the code, "I still have it", releasing, "Pay and book" and the permission itself: the page reads again and says what is true, a card is charged
once, and a second tap finds the same instruction. **The other one first:** the seller cancels while the buyer pays, the buyer pays while the
seller is asked, a helper withdraws while the poster looks. **After a restart** the buyer's code is there without a connection.

## Decided on iOS

| Decision | Why |
|---|---|
| Whoever is reserved can withdraw, but "Update bid" isn't there and the bar only writes to the poster; the poster's list of bids has no "Counter" and "Reject" for that one | A change ends the reservation, and nobody would expect it |
| While the poster pays, the helper's bid stays on the page with "Wait for confirmation before preparing or leaving.", on every task, also one without a list of what it includes | The page had lost the bid and offered "Place bid" |
| The pages read again when the notice about a reservation comes and right after its two hours, besides the task's own room | A page outside that room hears nothing else, and an older server didn't tell the room |
| Only the server's "paid" is green. Between the yes and the bank's answer the page says "Checking payment" | An offer counts as completed from the yes on |
| The code is kept in the device's keychain, for this person and this sale only, and goes with the sale, a sign-out or another account | It charges a card |
| Blocking from "Safety concern" cancels first, with the reason that only Pantopus sees | A block alone would have left the hold and the question open |
| "Paid $38" has no "Paid" under it, and a status on a box of its own color stands on white | Nobody saw its edge |
| The choices of the listing's form grow with the text size | What buyers get to know of the place stands there |
| A listing goes up from the home they chose as their own, and says which one where they have several | The oldest one could be another |
| A picked meet point's place isn't kept with an unfinished form | It could be a home, and a sign-out wouldn't have cleared it |
| "Go to Wallet" opens the Wallet over the sheet it stands in | A link can't open under a sheet: the button did nothing, and what was filled in would have been lost |
| The handover asks the stack whether it is on top before it reads again | When a third page is pushed, SwiftUI tells the first one that it appears, and never that it is gone: it read on under the others |

## What two fresh looks found

One reader who didn't know the work read the handover: fifteen points, all repaired. Another read "Handle everything" and where a listing is: fourteen
points in the app, all repaired. The ones that mattered most: a seller read green before the bank had answered; a
failed tap at a door without a connection threw the code away; a yes that was refused read like a payment nobody could confirm; a listing that
moved kept its older place. What the running app showed besides: a reserved helper lost their own bid from the page while the poster paid, a
withdrawn bid lost its buttons on the poster's list without a word, and the two in the table above about the Wallet and the stack.

**On which device:** every state of a sale (twelve) and of a reserved helper (eight) as both people on an iPhone; the sales also on an iPad and
the half folded Duo from both sides; the reservations as both people on the iPad too, and on the Duo as the poster (reserved, paying, booked) and
as the reserved helper, folded and half folded. The iPad was looked at sideways as well,
the sheets for canceling and for a problem on the iPad and the half folded Duo, the one of a search on the folded Duo too, and the largest text on
the iPhone.
**The switch off while a card is held:** the page says that the card is held and leads to the listing, where today's "I have it. Pay $50" pays.

## Not checked

- A real card and Stripe's own form; a bank's page in between.
- The Wallet behind the device's passcode, opened over a sheet: seen up to the question for the passcode, and back.
- A real iPhone, iPad or Duo; VoiceOver by ear; a real push that tells of a reservation.
- The address search and the draft from a photo with their real services: both were stand-ins.

## Still weak

- Why Pantopus chose the one it reserved is only there for whoever gave the instruction, and not for a reservation from before that was kept.

---

# Phase 6: learning, "Repeat this" and the weekend

The lines of [the checklist](./01-checklist.md) that the iOS app builds in phase 6, after [the drawings](./16-learning-screens.html) 65 to 76 and
[the contract](./10-learning-contract.md). Seen in the running app against a local backend and database on December 25, 2026, signed in as two
of four made-up people, on an iPhone, a 13" iPad and the Duo (closed, half folded, open, turned), with and without the switch and at the largest text. Everything is behind `deal_learning`, off.

| Line | Where in the app | Seen |
|---|---|---|
| 02.5 | "Repeat this" in "Buy with Pantopus", "Find work with Pantopus" and "Let Pantopus handle it": how often, from when until when, how many, how much and quiet hours; one page for what repeats, with what runs now. While it is on, "Handle everything" isn't offered | ✓ buyer, helper, poster |
| 15.2 | "What I can learn from": three sources, each off at first, with its range and since when; turning one off asks first when something rests on it | ✓ |
| 15.3 | "What Pantopus remembers" lists each preference with what it does; edit, forget one, forget everything | ✓ |
| 15.6 | One preference: why it was used, the searches that use it, what forgetting changes; afterwards what it touched, by name, with the way to a search that waits | ✓ |
| 22.1 | "Would you choose this again?" in Taken care of, with reasons; closing it answers nothing | ✓ |
| 22.2 | The suggestion with "Remember", "Just this time" and "No thanks" in the forms of a buyer, a poster and a seller, and in the composer | ✓ |
| 22.4 | What repeats in Taken care of: running, full for its time, paused, over; the week in one card | ✓ |
| 22.5, 28.1 | "Plan my weekend", the schedule to the dollar with its breakdown, a job whose payment is being sorted out, the target reached | ✓ helper |
| 26.2 | "Delivery for large items", from the list, from a form and by its link | ✓ |

## Decided on iOS

| Decision | Why |
|---|---|
| A form that opens for the first time sends nothing it hasn't been told, so a remembered preference may stand in; what the person sets or takes out themself always wins | A preference stands in only for a field that was left out |
| After "Remember" the server fills the row in, not the app | Only then is it listed as remembered, with the way to it |
| A row ticked from memory in the composer comes off when that preference is forgotten there | As on the website |
| A preference is opened from a form in a sheet over it, and a search that uses it opens inside that sheet | What was typed stays |
| On an iPad a preference's sheet is as tall as its content; the forms are a page | Four short cards on a whole page looked unfinished |
| A link to a repeating form while the switch is off opens the ordinary form; a poster's and the weekend's lead to "Taken care of" | There is no ordinary form for those two |
| An answer that was lost is looked up before anything is said | Nothing is told twice, and nothing is told as done that isn't |

## What a fresh look found

One reviewer who didn't know the work read all of it beside the drawings and the contract: fifteen points, all repaired. The worst: a remembered
preference never stood in on a new search, because the form sent an empty answer for it; a page still showed the old terms after "Change it"; a
sheet closed after "Forget" before saying what it had touched. Looking at it on the iPad and the Duo found more: a seller didn't see what was
remembered, a forgotten row stayed ticked, a link led a poster to a helper's form, and "Remember" broke inside the word in the open Duo's column.

## Beside the drawings

On December 26, 2026 a picture of each page was laid beside its drawing, 65 to 76. Seven places differed and were repaired: what waits for a
decision, a search that forgetting had paused, and a reached goal have their colored card; "This month: two fit." is the page's headline;
"Missed: …" has lines of its own; the forgotten name is a quiet line; the end of what repeats says its year; a long name under "You said No
thanks" has its space. Different on purpose, because the review or the contract says so:

| Drawing | In the app | Why |
|---|---|---|
| 67 to 70 | "What you allow", "Never", "What others see", "What happened"; "How do you want it?" behind "Adjust negotiation preferences"; "Repeats until …" as plain text over the button | [The review](./17-founder-review.md) |
| 72B | "Not used now: you turned off …" in one sentence | The server's sentence |
| 74, 75 | The weekend's dates under "Planning your weekend"; a paid job filled green | Which weekend it is; no state looks like another |
| 76 | The suggested job that is open beside has a blue broken outline and isn't filled | Contract, section 9: "drawn open, not filled" |

## Not checked

- A real iPhone, iPad or Duo; VoiceOver by ear; the weekly card and a push arriving by themselves (the server's own jobs were played on the server).
- A schedule beyond the one weekend of the drawings, and two plans on two devices at once.

## Still weak

- On a big screen a form's button stands in the second column beside its first rows. Whoever has scrolled down to the quiet hours scrolls up to it, as in the other forms of the deal agent.
- "Would you choose this again?" asks about one thing at a time; the next one comes when the page is read again.

# Everything held against the design and the founder's review

December 26, 2026. 150 pages were photographed as poster, helper, buyer, seller and housemate: on the iPhone, the main ones on the open Duo, the iPad
and at the largest text. Two readers who had built none of it held them against [17-founder-review.md](./17-founder-review.md), drawings 11 to 64 and
77 to 86, and the founder's design. Drawings 65 to 76 were compared before (phase 6). They found 75 points; each was checked in the code.

## Repaired

| Where | What was wrong |
|---|---|
| 39A, a private match | **With "Minimum after fees" it couldn't be put up at all:** the app read the server's sums in the wrong form. What is left under the price was missing for the same reason |
| 85B, "Review task" from the chat | The day, the length and "Get bids" were lost on the way to the composer; "Continue" was gray without a word |
| 80B, Compare bids | The picked bid stands first, "Also fits" or "Others" under it; the others are rows; "Everything you asked for" in place of the whole list; on a big screen the picked one is marked and its reason stands under it |
| 1.4, badges | A bid's own page has its badge. On a listing "Pickup pending" is gone where the server's word stands, and its seller has a card with it after a yes |
| 64, the iPad and the Duo | A reservation is two lines in the list and stands whole beside it |
| 56A, 57B, after a reservation | Both pages say for a day that it ended and why, in the server's words (`ended_reservation`), also to whoever opens them only then |
| 81B, 53B, a helper's task | "Pantopus reserved you for Maya until ..." is the first card on the page, right under who posted it; the hour that was promised; "Change it", and "Withdraw offer" in red |
| 83A, 58B, reserved and not paid | Photo, price, day, the one button, then quiet rows: a message, other ways to pay, the release. A seller reads what they receive, and the way to "Mark it done" and "Withdraw acceptance" |
| 84B, 37C, 48A, 53A, a goal's page | What happened before the rules; "You agreed on one, so I'm not looking for others."; whose search it is before what is looked for; a helper reads what is promised |
| 80A, 1.5, sums and lines | When in bold, then what is confirmed; a seller reads what they receive under every price in the lists |
| 77, 78, the sheets | "What I do and bring" written out; "Typical here" once; "New discussions a day"; each level with its line; the thing's photo in the seller's sheet |
| 86, 43, 40A, 29B, 47, 59, 36, 11, 55A | The look back in tiles; a private match named by its thing, with its label; "Sell something" filled; "View offers (3)" and "Edit"; "Choose one first."; "No reason needed until ..."; what a change does; the words over the ticks; whose receipt it is |

## Left, and why

| Drawing | What differs | Why |
|---|---|---|
| 84A | No row "Offers I've accepted for you" | There is no list of them on the server. Each goal's page and "Done today" have them |
| 84B | No large total and no "See the best one" on a goal's page | The best one itself stands there (80A); a poster has "Compare bids" |
| 84A | "Coming up", not "Working for you" | The page of all standing tasks keeps its names |
| 77B, 78A | "At the same price" and "Repeat this" stand outside "Adjust negotiation preferences" | Drawings 68 and 69 have them there; so on the website |
| 80A | The rows under the best one keep "Review offer" as a quiet link | It has the hour that fits already; so on the website |
| 55A | "Release reservation" asks once more | It ends something for another person |
| 55B | While one is being paid only the others' own pages say why they wait | The same sentence under each of them said nothing new |
| 57A | The bid itself stays further down the task's page | The parts that aren't drawn are today's |
| 39C | "It's up" before the thing's own page | As after a public listing |
| 26, 51 | Two columns on the open Duo where 51 draws one | The big-screen rules of the app |
| 38A | "Who can see it" stands before the price, and is a row of the review | The choice decides which price rows there are |
| 30A | "As long as it can be" in place of an hour | It says what the server does when nothing is chosen |

## A second look

One more fresh reader looked at the 86 changed pages: nineteen points. Repaired: the sum under the price on one offer's own page and on a seller's
reserved page; why another bid can't be booked, in the list on a big screen; "Settled terms" on the card; what a private match is, once, and its name
twice instead of three times; "To go on, choose where the job is."; the day in bold; "Change it" on a yes. Left: pictures in the look back (the server
sends none); "You receive" under the price of one's own listing (29B doesn't draw it; the form and the comparison say it); the heading "Offers I've
accepted for you" over a yes that waits (the review has the poster's part under it, and so does the page).

## Not seen

- A result with "$45 below asking" or a delivery, 63B, 44B and 45B, and a work search without a match: their code was read, no picture was taken.
- The sheets of the handover (60, 61, 82) were read in the code this time; they were seen in phase 5.

# A new time for a handover that both agree on

December 26, 2026, contract 11.1 (`09-commitment-contract.md`). Switched off with `deal_reserve`, as everything about a handover.

| Where | What it does |
|---|---|
| The page of a handover, both sides | "Suggest another time" is a row beside the others. The one that waits stands above everything else: "Yes, that works" and "No, keep …", or "Take it back" for whoever suggested it |
| The form | The seller's own hours first, then "Another day or time", which offers nothing before the server's `from` or after its `until`. What the bank's hold allows stands above it. A refusal is said in the form, where the time was chosen |
| The listing and the seller's page of an offer | The suggestion stands as a card of its own over "You agreed on …": the notice opens the listing |
| After two changes, or five suggestions of one side | The server's note in place of the row |

**After an answer only the agreed hour says which time counts.** Whoever takes a suggestion back, or says no, a moment after the other one's yes
reads "Maya said yes first. Sun · 2–3 PM counts now."; whoever says yes to one that is gone reads that the time they had stands. A lost answer is
recognised by the suggestion itself being gone, so nothing is sent twice and nobody reads an error about something that worked.

**When the other one suggests while the form is open,** theirs stands on the page and one's own isn't sent; the page says so: "Maya suggested another
time first. Yours wasn't sent." The page is read from its top whenever a suggestion comes, goes or is answered.

**The buyer's code** for the old time is dropped before the new one is fetched, so an old one is never shown. Without a connection at that moment
there is none for the new time until the phone was online once.

**"Don't hand it over until this page says Paid."** is bold on the seller's card, too, not only on the page.

**Seen** against the server of `claude/deal-time-and-fee`: on the iPhone as the buyer, a yes, a no, one's own, taken back, taken back too late, a yes
whose answer was lost, the other one first, the note after two changes, and the listing; on the iPad as the seller, the listing, the offers, the page
and the form, sideways and upright; on the open Duo the page and the form, sideways and upright, and the listing sideways; the listing, the page and
the form at the largest text on the iPhone. All existing tests pass.

**Seen later the same day,** on a sale by delivery whose card Pantopus had held by itself (dev's server with the new time, the late fee and the
hold together): the suggestion over the held card, the yes, and "Delivered: Mon · 11 AM–noon" in the same purchase, on the closed and the open Duo.

**Not seen:** a refusal said in the form.

# The pin, the automatic hold and the late fee

December 26, 2026. Each is off behind its own switch: the pin behind the Marketplace, the hold behind `deal_auto_hold`, the waiver of the fee behind
`deal_fee_waiver`. Contracts 07, 09 section 10 and 09 section 11.2, rules in `13-spending-rules.md`.

| Where | What it does |
|---|---|
| Both forms of a listing | "Show about where it is on the map", off until the seller turns it on, off again when the place or who can see the listing changes. Never for a private match |
| A listing's page and the map | A circle near it, never the exact spot. Without the seller's yes no point at all. The map's "Items" tab reads listings again |
| A buyer's search, "Handle everything" | "Reserve one match for me" and "Allow one automatic hold", two yeses with nothing chosen beforehand; the card, the amounts, the hours; the exact words, then the proof. "Take this back" on the search's page |
| The purchase after it | As one held by hand, with the free half hour first and "See permission and receipt" under the way out |
| Canceling a task, for everybody | Two lists: "The helper reads this" and "Only Pantopus sees this". Nothing is chosen beforehand |
| The late fee | What a private reason does to it, before anything is sent; "Ask us to look at it" where it stays. The terms are read again with every such reason, so an old sum never goes out |

**Seen** against local servers, with a stand-in for the card: on the iPhone all of it, on the iPad the pin's form and page, the permission, the
seller's side of a hold and the late fee. On the open Duo the pin's step, both pages of the permission, the receipt, and canceling with a late fee up to the answer,
sideways and upright. Answers were lost on purpose at the buyer's yes, at the seller's, at a pause, at taking it back and at a task's cancel request:
nothing happened twice.

**Not seen:** a face or a finger as the proof (the simulator proves it by password), a real card, the hosted address search, the card list, the hours
and the words on the Duo, a listing's map there, and blocking or reporting from the cancel page.
