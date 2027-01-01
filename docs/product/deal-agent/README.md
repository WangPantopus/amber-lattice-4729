# The deal agent

Pantopus AI as each person's own agent for hiring, finding work, buying and selling. The founder's design is
[Revision 2](./design-revision-2.html), December 25, 2026: "follow exact what the design docs specs are". Everything here is switched off.

| File | What it is |
|---|---|
| [design-revision-2.html](./design-revision-2.html) | The design. The word that counts |
| [01-checklist.md](./01-checklist.md) | Every line of it, numbered, with its phase and who builds it |
| [02-pilot-contract.md](./02-pilot-contract.md) | Phases 1 and 2: the server's fields and the apps' words |
| [03-seven-screens.html](./03-seven-screens.html) | The pilot's screens the design describes but doesn't draw |
| [04-storage-proposal.md](./04-storage-proposal.md) | What phase 3 has to store, the smallest way, and what was seen when it ran |
| [05-checked-ios.md](./05-checked-ios.md) | What was seen on iPhone, iPad and the open Duo for phases 1 and 2, what was decided there and what is still weak |
| [05-negotiation-contract.md](./05-negotiation-contract.md) | Phase 3: offers for discussion and "Negotiate for me", the server's fields and the apps' words |
| [06-six-screens.html](./06-six-screens.html) | Phase 3's screens the design describes but doesn't draw |
| [07-items-contract.md](./07-items-contract.md) | Phase 4A: buying and selling items, the server's fields and the apps' words |
| [08-private-matches-contract.md](./08-private-matches-contract.md) | Phase 4B: private matches beside public listings, one search, one inbox, who can see it |
| [09-commitment-contract.md](./09-commitment-contract.md) | Phase 5, parts 5A and 5B: a helper lets Pantopus accept work, and reserving by hand |
| [10-learning-contract.md](./10-learning-contract.md) | Phase 6: preferences, "Repeat this" and the weekend plan, the server's fields and the apps' words |
| [11-household-search-contract.md](./11-household-search-contract.md) | A search shared with the people one lives with: "Just mine" or "Our home's" |
| [12-eight-screens.html](./12-eight-screens.html) | Phase 4A's screens the design describes but doesn't draw (drawings 28 to 36) |
| [14-checked-server.md](./14-checked-server.md) | Every line the server has a part in, read against the design and played: what is done, what was repaired, what is weak |
| [14-private-and-home-screens.html](./14-private-and-home-screens.html) | The screens of private matches and of the home's search (drawings 37 to 51) |
| [15-promise-screens.html](./15-promise-screens.html) | Phase 5's screens the design and [the spending drawings](./13-spending-design.html) don't draw: a helper's "Handle everything", reserving, and what lies around the handover (drawings 52 to 64) |
| [16-learning-screens.html](./16-learning-screens.html) | Phase 6's screens the design describes but doesn't draw: what Pantopus may learn from, a suggestion, "Repeat this" and "Plan my weekend" (drawings 65 to 76) |
| [17-founder-review.md](./17-founder-review.md) | **What the founder changed after reading all the drawings, December 25, 2026. It wins over every other page here** |
| [17-review-screens.html](./17-review-screens.html) | The changed and new screens of that review (drawings 77 on) |
| [18-badge-contract.md](./18-badge-contract.md) | One badge for every bid, discussion, offer, reservation, receipt and private match, from one place on the server |
| [19-short-sheet-contract.md](./19-short-sheet-contract.md) | What fills the short sheet and where it comes from, what Pantopus is doing on each row, one filled card from "Ask Pantopus", the recap, and what a result, a bid or an offer shows first |
| [20-hold-hours-contract.md](./20-hold-hours-contract.md) | The hours of an automatic hold: chosen, turned off, and changed after they agreed |
| [21-hiring-hold-contract.md](./21-hiring-hold-contract.md) | One automatic hold for a task: Pantopus books a helper and holds the poster's card without a tap. Written before the code. The founder let hiring in on December 27, 2026; the points of section 17 were put to them the same day. Only when both, poster and helper, have a verified home and a verified identity (section 3.1, the founder the same day): the identity check is a person's own, `services/personIdentity.js` |

## How it is built

All work goes into `feature/deal-agent`, in small pull requests, and reaches `dev` after the big Autopilot update has been promoted, so that update stays as tested. Order: this folder, the server, the web, then iPhone (with iPad and the open Duo) and Android side by side, from the one checklist.

On December 25, 2026 the founder said to build all of it without asking at each step. Turning a switch on, production, real money, secrets and anything sent to real people stay theirs, and so does merging the open Autopilot draft.

## Decisions made while building

Where the design left something open, or the app already does it another way.

| # | Decision | Why |
|---|---|---|
| 1 | "Get bids" and "Get quotes" are one kind of task (`quotes`). Licensed categories read "Get quotes", all others "Get bids" | The design keeps both names and forbids a new mode (18.3, 18.4) |
| 2 | "Pause all" stays where Taken care of has it, a small button at the top. The design draws it large at the bottom of the phone and small on the wide screens | The page is built on three platforms and the design says "extend" it; a filled button there is only for a yes |
| 3 | A bid's amount is its full total. Paid extras say what part of it is for what | The checkout charges the bid's amount, so what is compared is always what is paid (14.4) |
| 4 | A bid's page has one line for each requirement, not two grouped ones | It has to show "not included" and "not said" for each |
| 5 | A task's scope version goes up with its requirements, category, length and time, not with a corrected title | Otherwise a typo would put every bid on hold |
| 6 | A bid with a waiting counter-offer can't be accepted until it is answered or taken back | Today it would book the helper's first price while the poster sees their own |
| 7 | Limits are never used to work out a drafted counter. Without a fair basis the amount stays empty | 11.5 |
| 8 | After "Resume", other standing tasks start as today; each deal waits for its own review | 08A and 17.7 |
| 9 | Deal pages use the design's short times ("Fri at 4 PM"); the older rows on Taken care of keep theirs | The design's words are shown as written |
| 10 | "Verified home", "Hired before", stars and miles are read when the page is, never stored with the bid | They can change |
| 11 | Categories keep the app's names: "Gardening", where the design writes "Yard work" | One name for one thing across the app |
| 12 | While a payment is under way, what the task asks for can't change | Otherwise a helper could be booked for work they never agreed to |
| 13 | A person's private terms are kept once, in the deal. Previews go after a day, and with the deal | A limit shouldn't outlive the thing it was for |
| 14 | No new table in the pilot, only columns | 24, choice 8 |
| 15 | In Gigs the helper always has offers 1 and 3. A bid that waits is their first offer | Page 19's example counts it so, and both sides keep a last move |
| 16 | A discussion that ended is over for good for those two and that task | "No resetting the cap by reopening the same negotiation" (31). Bids and today's counter still work |
| 17 | A bid that is sent, changed or countered by hand ends the discussion | Two live offers at once would leave nobody sure which counts. By hand wins |
| 18 | Pantopus never speaks where its owner spoke by hand, nor about a bid they sent themself | "Taking over manually suspends that thread" (2) |
| 19 | An offer says when Pantopus wrote it, to both | "Show who proposed each revision" (19). Nobody should think a person wrote it |
| 20 | It answers five minutes after an offer, whatever the answer, and every pass reads the same | A quick "no" would tell where a limit is (9) |
| 21 | The poster's instruction holds an aim and a last offer beside the limit; nothing in between is ever offered | "Never calculate a fixed fraction of the gap to a secret limit" (31) |
| 22 | "Read-only first" is "Assist me": the deal's page shows what Pantopus would have offered, and sends nothing | The person's own words decide what may be sent, not a second switch (19) |
| 23 | A task that asks for something else stops the poster's negotiation until it is read again | The permission was for the task as it was (12) |
| 24 | Questions are typed, about what an offer leaves open, once for each side | "Approved kinds of questions" (2), and no words cross the line (10) |
| 25 | A yes holds the task and the hours for a day, or as long as the settled bid waits. What a person books by hand goes first | 12, and nobody is stopped by something that isn't binding |
| 26 | A discussion's page is named after the task, and shows the newest offer large, last and whole. Three or more earlier steps fold into one row | "Show who proposed each revision, … a plain-language difference" (19), and the answer belongs beside what it answers |
| 27 | Its buttons come after the whole offer. They are never pinned over it | "Never present a price-only acceptance for a richer agreement" (19) |
| 28 | With "Negotiate for me" the sheet's button comes after "What I may do" and "What I never do", not pinned as in 01B | The two lists are the permission (2), so they are read before it is given |
| 29 | What only the reader sees stands under the words "Only you see this", also the reason under an offer Pantopus made | Both see the same offers (7), so what is private has to say that it is |
| 30 | An offer has a second look before it is sent; a question, an answer and a settled bid don't | A changed price or time is easy to get wrong, and an offer uses a turn. The others only say what was tapped |
| 31 | A poster's discussion opens beside the bids on a wide window. A helper's is a page of its own | The helper has no list to put beside it (30) |
| 32 | The typical price is a line to read under "Aim for". It fills nothing | It is for the work alone, and an aim has to be the person's own (11.5) |
| 33 | After a step in a discussion its buttons wait for a second and a half | "Send $85 bid" takes the place of "I like these terms". A second press on the yes sent the bid, seen on the web. "Commitment and payment each require separate consent" (2) |
| 34 | "I'm interested" stays on something free: an offer without a price. A price on it is refused | It is how people take a free thing in every app today (phase 4A's first repair) |
| 35 | An accepted offer holds an item for a week, and both are asked a day before | Most sales are paid in cash and end only when someone says so; a card can't be held longer |
| 36 | The delivery's price is the seller's. An offer changes the price of the item | One number to discuss, and the total stays what the checkout charges (14.4) |
| 37 | A new fact puts offers up for review only when it is a drawback. A corrected one always does | "Legs come off" is good news to everybody; asking each buyer again would only cost sales (06.5) |
| 38 | Who wants to know is stored in a column of its own, which no older code reads | Nobody learns who asked, also after going back to an older server (06.3) |
| 39 | After "Answer once", somebody who asks later is a new question | The seller agreed to tell only the people who had asked |
| 40 | A buyer's goal for something over their total still says a first word when it negotiates, up to half as much again | Page 31's seller asks $450 of a buyer with $400. Nothing is ever settled over the total |
| 41 | Items have no questions inside a discussion | One place to ask, once for everyone (06.3) |
| 42 | A seller's instruction doesn't answer an offer that only names a price | There is no day or hour to answer. The seller counters it by hand, as today |
| 43 | An automatic yes is used up by the first one, also when the sale falls through | "Exclusive claims, explicit terms": another sale is another decision (20.4) |
| 44 | When its switch goes off, an automatic yes is taken back and has to be given again | "Re-enabling never replays work that came due while disabled" (23.1) |
| 45 | A seller's minimum is counted with the card fee, also when the buyer pays cash | The strictest reading of "after fees". In cash they are left with more |
| 46 | Every price a seller names is for the item alone; the delivery comes on top | The asking price is, and a minimum that a delivery fills up would sell the item for less than they meant |
| 47 | An automatic yes waits five minutes, and never takes somebody who let an earlier offer go | At once it would tell whoever tries one price after another where it begins (9) |
| 48 | A seller who suggests a delivery isn't told whether it reaches the buyer | By moving the distance they could find the buyer's home (07.5) |
| 49 | A buyer's other sellers read "This can’t be settled right now." while the buyer has settled on something else | What else somebody looks at is theirs |
| 50 | On the listing form a suggestion stands under its question. Yes and No are never chosen for the seller, and "Take it back" undoes an answer | "Only confirmed details become reusable facts" (6) |
| 51 | A buyer ticks what they want to know, then presses "Ask the seller" once | A question can't be taken back, and several reach the seller as one notice (6) |
| 52 | An offer's day starts with the seller's first free hour, and both ends can be moved, also outside their hours | An hour is what two people agree on inside a longer window (7); the review says when it is outside theirs |
| 53 | No list has a yes in it. An offer is accepted on its own page (05B), with everything it says | "Never present a price-only acceptance for a richer agreement" (19) |
| 54 | A seller's "Suggest a change" to an offer with a day opens a discussion. An offer that only names a price keeps today's counter | One place for terms, and nothing taken away |
| 55 | "Review offer" on a buyer's goal opens the review (05A), not the form | The terms are the seller's own, so there is nothing to fill in; "Change terms" is there |
| 56 | "Say yes for me" is off each time the sheet opens for a new permission | "Start unchecked" (6), and one yes is one decision (43) |
| 57 | All eight drawings play on Wednesday, December 30, 2026 | The first ones had days that didn't agree with each other |
| 58 | A held card is charged when its owner says they have the item, with the total in their yes. The seller can ask, or say they were paid another way | The seller alone could start it. "I can’t confirm delivery for you" (25), and nothing is charged because time passed (13) |
| 59 | A preference decides only between two that are otherwise equal, and 08B says so: "When two cost the same, I put the one with delivery first." The design's example says "I ranked delivered items first" | "Use preferences for tie-breaks and form defaults" (22); a sum somebody would pay more for delivery has to be their own word for that search (11) |
| 60 | Negotiating never reads a preference. A field that one had filled in and its owner confirmed is their own word from then on, as if they had typed it | It would shape an offer the other side reads (22) |
| 61 | A source that is turned off puts aside what came from it, and leaves it in the list | "Remove derived ranking inputs" (22), while the privacy page says that only the person deletes what is remembered |
| 62 | Forgetting a tie-breaker lets the search go on; forgetting what had filled in a field pauses it | "Pause any dependent automation needing a new choice" (15) |
| 63 | "No thanks" is final until they ask for it again; "Just this time" and forgetting wait for two newer choices | "Respect refusals" (22), and nobody is asked again from the same evidence |
| 64 | Nothing about work with children is ever suggested or kept | The privacy page keeps such facts private, and nobody asked for this one |
| 65 | Something that repeats starts ordinary deals, one for each period, and has one row for all of them | One goal makes one purchase (12.1), and every guard there is holds without a second set |
| 66 | Its caps are counted from purchases, bookings and tasks, by the moment they were agreed, not kept as a number. Reading it again keeps its first day | An edit, a pause or a search by hand could start a number again |
| 67 | Twelve weeks at first, at most twenty-six, and never by itself | "No automatic renewal" (2); weekly plans have twelve |
| 68 | A poster's is for tasks they post themselves. It never posts one | "Posting is still explicit" (2) |
| 69 | A weekend plan only suggests; it doesn't negotiate. Between two jobs it leaves the time asked for and the way there and back | 10A: "Ask before booking each job"; 10B's hour between two jobs is thirty minutes of each |
| 70 | "Paid so far" is what arrived. Finished work that isn't paid yet has a line of its own | "Show projected and settled earnings separately" (22) |
| 71 | Where a poster names no price, the schedule counts the smallest bid that reaches the helper's minimum, and says so | Nothing is guessed, and the target can't be reached with a wish |
| 72 | A helper's automatic yes is an ordinary bid that waits. It can be taken back until the poster picks | The poster picks and pays (21, 5A). Nobody is held to something they never saw |
| 73 | One yes for one poster in one search, and none for a week to a poster who asked for less than the minimum. The helper is shown those jobs instead | By trying one price after another a poster could find where the yes begins (9) |
| 74 | It never answers a job that asks for something in words alone, has a description longer than 240 characters, is for a child, or comes from a poster without a verified home | "Any … uncertain fact" stops it (2). What a rule can't read, a person reads |
| 75 | A booked job counts among the most jobs the helper allowed. When one is called off, the permission ends. A yes whose hours were booked by something else is taken back, and so is one whose task was changed into another. One the helper rewrote is theirs and stays | The number is what they can take on. Something went wrong that they should look at first (2) |
| 76 | Reserving a task's offer is a tap of its own, for two hours, once for each offer | Without a hold the helper waits for nothing in hand, so it has to be short, and nobody is kept waiting twice (21, 5B) |
| 77 | Two hours from the server's clock, to the next five minutes. A second tap, another device or a checkout that was left never moves the end | "A retry cannot restart the clock" (13), and "2:30 PM" is a time people say |
| 78 | While one is reserved, booking somebody else asks the poster to let go first | One winner (12), and nobody is dropped by a tap that didn't say so |
| 79 | In the Marketplace an accepted offer is the reservation: its week stays, and the buyer can let it go until something is charged | It has one winner, an end and a notice already. "A buyer can find and cancel a reservation" (21) |
| 80 | A person may say yes over their own limit, after being asked once more | By hand wins; the limit is theirs |
| 81 | A private thing is read in Dispatch, through its own checks, and shown beside listings. It has no listing, not even a hidden one | "Do not copy private inventory into public listings" (20). One place decides who may see it |
| 82 | A goal finds private things only when it names a thing, within 15 miles, twelve at most, and every word has to be there | It never shows more than the person's own private search would. A category alone would be a board to look through |
| 83 | Private matches appear only in an app that asks for them (`private=1`) | An app built for phase 4A would draw a row it can't open |
| 84 | A goal rests on a private agreement also when the private switch goes off | Otherwise it would find them a second desk |
| 85 | One goal and one heads-up tell once between them, whichever was first. A heads-up keeps quiet only about what its goal tells, and one nobody gave to a goal goes out as today | "Deduplicate alerts … No automatic conversion of existing alerts" (16) |
| 86 | The owner of a private thing reads "Someone wants to know", never how many | "Keep … demand hidden" (16). For a listing the number stays (04B) |
| 87 | A correction on a private thing ends its offers. On a listing the buyer looks at it and may keep theirs | Dispatch's own rule: a change needs a fresh offer. A new fact that is no drawback ends nothing in either |
| 88 | "Minimum after fees" becomes the price under which Dispatch turns an offer away | "Derive the listing's gross threshold from required net and actual fees. Keep Dispatch's existing ask-based floor intact" (20) |
| 89 | A change of audience closes the old one first. For a moment neither may stand; both never do | "Do not cross-post … safe closure of outstanding offers" (16) |
| 90 | What is promised to somebody can't change its audience | They count on it. The seller finishes it or takes it back first |
| 91 | Pantopus may hold a buyer's card for one item by itself, by the rules of [13](./13-spending-rules.md): $250 a purchase, $500 a month. (Until December 27, 2026 also $10,000 for the trial, 20 people, 30 days: 171) | The founder, December 25, 2026. Built switched off, items only. Hiring needs a page and a yes of its own |
| 92 | Either side can cancel until the handover: free and without a reason for 30 minutes, then with one. Once the handover time has begun, the seller is asked "Do you still have it?" before a buyer's cancellation lets the hold go. This replaces "only an uncanceled order … becomes firm" (13) | The founder: nobody's money is held against their will, when the hold would end a day later anyway |
| 93 | The buyer's own tap is the main way to confirm; a code of six digits is only the fallback | The founder. A seller who asks for a code early gets nothing |
| 94 | Holds only from 8 AM to 9 PM with all 30 minutes inside, unless somebody chooses other hours (173); looking and negotiating go on | The founder. Nobody sleeps through their time to cancel without having chosen it |
| 95 | Only credit cards for automatic holds | The lead, from two ways the founder left open: a hold on a debit card locks money in the account |
| 96 | A listing that became private goes to draft, and a draft answers "not found" to everyone but its seller | Archived, its page would stay open to whoever has the link |
| 97 | What was confirmed privately is only suggested when a thing becomes public | 06.6 |
| 98 | Nothing private is negotiated, and nobody says yes for its owner | A private offer has no counter, on purpose, and stays as it is (storage page, section 1) |
| 99 | On a private thing, prices under the asking one are judged one at a time, and after an offer was taken back a lower one waits twelve hours. A higher one doesn't | By going down step by step, or with several at once, anybody could find the lowest price |
| 100 | An offer that crosses a change of the thing is refused with "The owner just changed something about it" | It was made on terms that don't stand, and nobody could have accepted it |
| 101 | A shared search says whose it is, and its owner sees who joined, by first name. Both read so before they choose | Whoever joins has to know whom to talk to (13, the drawing). Nobody else at home learns who joined |
| 102 | The question at home reads only what was shared. No code looks at another person's goals to answer it | "Never a hint, a delay or another sentence about a private one": what isn't read can't show |
| 103 | What was found stands in order of price, with the asking price alone | The owner's order and the total with delivery would say what they prefer and how far they go |
| 104 | "Reserved" says what is looked for and for when, in the same words for a public thing and a private one, and never the price | A sentence that is different for a private thing would say that there is one. The agreed price says how the owner negotiates |
| 105 | A search that repeats can't be shared | Each week starts a new one, and a yes for one shouldn't open the next |
| 106 | Whatever ends it, whoever joined reads "This search has ended", without why, and it is for good: also when the owner comes back or shares again | A reason would tell something about the owner. Whoever may look should have been let in for this one |
| 107 | A task that moves by more than half a mile is a changed task: bids, discussions and a reservation ask again, as for a new day | Who agreed to a job three miles away didn't agree to one thirty-seven miles away. A corrected pin isn't another task |
| 108 | The accepted offer is the one row that decides how a sale ends. A card held without a tap, once that is built, points to it | A card held by hand has no attempt of the AI. Two rows that decide would sooner or later decide differently |
| 109 | The six digits are stored nowhere: the server works them out from its own key, the hold and the terms | An offer's row goes to both people. What isn't there can't leak, and a correction makes the old code void by itself |
| 110 | Without an agreed time "They have it" and the code are there with the hold, not thirty minutes later | Two people who meet and pay at the door are in the middle of it. Else the buyer could take the thing and cancel free before the seller may say a word |
| 111 | The seller's "Done" in an app that doesn't know the new button counts as "They have it" once the handover time has begun | It says the same, and those apps would else have no protection |
| 112 | A buyer who doesn't answer "They have it" for a day: a person looks at it | The hold would else end quietly and the seller would have neither |
| 113 | A sale that the backend before this one had marked done and not charged is reserved again and its buyer asked | Nobody knows who said that it was done, and only the buyer's own yes charges |
| 114 | "Back on sale" within a minute of a buyer's confirmation is refused | The tap was about an item that hadn't been sold yet |
| 115 | A buyer whose card is held can confirm although one blocked the other | A block would else keep both the thing and the money |
| 116 | A yes whose charge didn't go through is used up, and so is its code: the next one has other digits. Wrong tries stay counted | The seller knows the digits by then |
| 117 | The person who looks at a problem can let go, set a new time, ask again, give back or say that the sale stands, each with a line in a log: who, when, and why for whatever decides something, written before it is tried. There is no word for charging | Nobody confirms for the buyer (13, section 8), and whoever asks later has to see who decided what |
| 118 | The list has names, what was said by a button and the deadlines, and not what the two wrote to each other | It is enough to begin, and their messages are theirs. Who needs more asks them |
| 119 | A yes to an item’s offer names the offer that was read (`terms_key`). Another one now is refused, and shown | "Each approval covers that exact revision" (10). A discussion can change a waiting offer while a page stands open |
| 120 | A bid can’t be taken once its own hours have passed, nor on another day than a task that says only when it starts | A bid can stay open for longer than the job is ahead. "On time" (2) is the poster’s day |
| 121 | Settled terms end by themselves when the task or the item changes, and both can be told | "Any material change invalidates both approvals" (10) |
| 122 | Pantopus never begins with somebody its owner has dealt with by hand on the same thing, also when that was countered, declined or taken back | Decision 18, carried to its end |
| 123 | At a worse price, another hour is a step back and is refused | "A better price for the recipient or a concrete benefit they requested" (31) |
| 124 | The owner of an instruction is told when the other one passes, and when Pantopus gives up, with the way to the last terms | "Show the owner the latest terms and alternatives" (31) |
| 125 | A switch that goes off pauses every instruction that rests on it, at the next run of either job, and each waits to be read again | "Re-enabling never replays work that came due while disabled" (23). Decision 44 says the same of an automatic yes |
| 126 | Thirty days after an instruction is over its private numbers, words and place go; its history stays a year | Decision 13, and "expire them with the goal" (15) |
| 127 | A search that rests on something agreed doesn’t end by its clock: it ends when the thing is theirs, or when that falls through | The day it is collected is usually after the day to stop looking, and its alert would start again (16) |
| 128 | While an offer of the buyer’s waits, the next match isn’t proposed and Pantopus begins no discussion. A second offer by hand is still possible, and the buyer is told of it when one is accepted | "A binding pending offer blocks alternatives until resolved" (12), and by hand wins |
| 129 | An offer after the seller’s day is shown and never recommended | "Subject to a collection deadline" (2) |
| 130 | "Best value" for a task counts what the poster said more work is worth, then the fewest things left unsaid | "Allow only explicit trade-offs" (11) |
| 131 | An offer that only names a price, from an app that knows no facts, is told of a correction and stands | That app has no way to look at it again and keep it |
| 132 | The founder’s review of the drawings: three exclusive levels, one list of statuses, no "Reserve" for a person, the real card fee everywhere, a private match that never turns public by itself, the short sheet, other words ([17](./17-founder-review.md)) | The founder, December 25, 2026. What the lead decided inside it is marked there |
| 133 | A card held by hand without an agreed hour: canceling and "I didn’t take it" ask the seller from the first minute | The buyer can already be at the door. The 30 minutes without a question are for an hour that is still ahead |
| 134 | The card fee when a person sells a thing: 5% + $2.50, public and private, in place of 15% ([17](./17-founder-review.md), 1.5) | The founder, December 25, 2026. At 5% alone Pantopus would lose on most sales under about $137, by Stripe’s prices for the card, the payout and the account |
| 135 | “Assist me” asks no seller by itself. Each missing thing has its own “Ask the seller”, and with “Negotiate for me” asking starts on | It stops “before publishing, contacting anyone or agreeing” (2). The lead’s decision of December 25 |
| 136 | “Worth to you”: how much more a delivered item, or one to have today, may cost and still come first. Two fields, empty at first, for “Best value” alone. They never lift the total, no offer is made from them, and nobody else reads them | “Up to $15 extra for delivery” (11), “an earlier pickup can outweigh a small saving if the buyer says so” (2) |
| 137 | Where that and the price disagree in a discussion, Pantopus neither says yes nor passes: its owner answers | A yes or a pass made from it would tell the seller something of it |
| 138 | A second offer made by hand for the same search isn’t stopped, only said | It is the person’s own hand. What Pantopus does by itself is stopped (12) |
| 139 | **Against page 11:** a helper who is busy elsewhere at that hour stays in the poster’s comparison | Left out, or marked, the poster would learn when a helper is somewhere else, and could find out hour by hour. The helper’s own screen warns them before they bid. What Pantopus promised for them never overlaps: that is refused at the moment of booking |
| 140 | The privacy page asks the server at each visit what is in use, for anybody at all, and says no word of the rest. When the server can’t be asked it says all of it | “Never sends a bid” must not stand there for an hour after `deal_auto_work` goes on. Every paragraph says “where this is available”, so too much is still true |
| 141 | A buyer’s page promises “You confirm every purchase.” in place of drawing 03A’s “You approve before I buy.” | Pantopus never buys anything for them, so the old sentence promised something that isn’t there |
| 142 | On Taken care of a seller’s row has “Ready for approval” as well once an offer fits, though drawing 84A shows it on the poster’s alone | The rule under the drawing: the row that needs a decision stands first and has the badge |
| 143 | Pantopus sends an offer by itself only for settled terms, or at a full price that is no more than the buyer aims for. One at a time, never where an offer of theirs was turned down | Anything else is a choice between things, and that is the buyer's |
| 144 | Any doubt but the hours and the card's reach ends the permission, and the buyer is asked | One that was refused on Monday would else go through on Friday, when nobody thinks of it any more |
| 145 | A hold that Stripe never answered for is looked up, sent again under the same key for ten minutes, and then its key is used up by a request that asks no card. A key that was used and left nothing is believed only two minutes later | After that nothing can arrive late, and the money can count as free |
| 146 | The second look judges by the moment a hold was sent, and shares no code with what places one | One mistake can't hide in both |
| 147 | A seller reads that a card is held, and never a search, a limit or the buyer's hours. A yes that came at night is held somewhere in the first twenty minutes of those hours | The exact minute would say when they begin |
| 148 | Whatever is missing in a permission refuses the hold, first of all | In the database the smallest of several numbers skips one that isn't there, so a gap would be the widest limit |
| 149 | Switching it off, or taking somebody off the list, ends every permission that wasn't used | It would else wake up with the switch |
| 150 | Stamps, appeal packets and memberships don't count toward the month, and the words the buyer agrees to say so | They are paid without a record that can be counted here |
| 151 | A new handover time is agreed on before the old one begins, never after, and not for a sale without an agreed hour | With a later hour a buyer who has the item already could cancel without the seller being asked. The person who looks can still set one |
| 152 | Each side can suggest five times, and two changes a sale are counted together | A suggestion sends a notice. Two changes were asked for; the five are so that nobody is flooded |
| 153 | The late fee's waiver has a switch of its own, `deal_fee_waiver`, and holds for every task | The fee isn't the deal agent's. Off, nobody is charged differently than before |
| 154 | "Ask us to look at it" cancels the task at once, and the hold stays until somebody has decided. When nobody has in two days, or twelve hours before the bank's end, there is no fee | A helper shouldn't wait for our answer, and nobody pays because we were slow |
| 155 | A helper reads "No cancellation fee comes." after every late cancellation that costs nothing | If only a private reason had that sentence, the sentence would tell of it |
| 156 | "Once in 12 months" is counted for the person who cancels, also when they act for a business | Counted for the business, a colleague would read that somebody had an emergency |
| 157 | `deal_fee_waiver` is only switched on when no server from before it runs any more | An older one would finish a request it finds half done by charging the fee |
| 158 | One agreement uses a permission up, also one that was canceled before the card was held | They allowed "one". Going on to the next would hold a card for something they hadn't seen |
| 159 | After a stop an admin's list doesn't open automatic holds again; it takes a line that only somebody with the database can write | Turning it on again is the founder's alone, and a page can't tell the founder from another admin |
| 160 | Late cancellations count from the record of the hold, not from the offer | A seller who deleted the listing would have none. A card held by hand has no such record and counts for nothing |
| 161 | A confirmation and a release at the same moment: whichever took the sale's row first counts, and for two minutes after a release has begun nobody can confirm | Otherwise somebody goes home with a thing whose hold is leaving |
| 162 | An offer that a search sent is withdrawn in the step that ends its permission. A yes that no card is held for yet is canceled only by the buyer's own ending; after a pause it stands, and they are asked once | The drawing 83B says that a pause cancels nothing, and a seller who has said yes counts on it. Somebody who stops has left |
| 163 | The receipt's link stands on the offer itself, not in what `reservation` says | `reservation` ends two days after the sale, and what somebody allowed has to be readable for good |
| 164 | A payment page that somebody opened and left counts for the month, unless Stripe says at that moment that nothing was approved there | Approved a second ago, our own record doesn't know it yet, and the month would be passed |
| 165 | No card for something on the Marketplace is charged without the buyer's own yes, asked where the charge is made. One whose charge had begun before that was written down is only finished | Whoever calls the charge, now or later, can't leave it out |
| 166 | What Pantopus said of an offer it sent is noted on the offer, not only as a notice | Notices can be deleted, and the next round would say it again |
| 167 | A permission can't be given to a search that a repeating one started | It would be one yes for many purchases |
| 168 | Nobody is told first after a seller's yes what could be known before: the sheet says when the month is used up, and that nothing is held for thirty days after two late cancellations | A seller would keep a thing for a buyer who doesn't know yet that they have to act |
| 169 | Only what the bank approved before an automatic hold can take it away again because of the month, by Stripe's own time | Somebody who buys something else by hand would lose what was reserved for them, and its seller a sale that was in order |
| 170 | Somebody who said "I have it" and wasn't charged is never let go by the clock: a person looks after a day | They have the thing, and its seller is owed |
| 171 | The automatic hold has no trial any more: no most of people, days or money for all together, no list that it needs, nobody who has to be named first. $250, $500 a month, one open hold and one purchase for a search stay | The founder, December 27, 2026. The switch stays off until a run with Stripe's test cards |
| 172 | A reported problem that nobody has begun with in time holds back only the two people of that sale | With everybody in it, one late look would have stopped it for everybody (the lead, with 171) |
| 173 | 8 AM to 9 PM is only the default. Each person can choose other hours or none, is told so before they agree, and can change it later | The founder, December 27, 2026 |
| 174 | Hours may go past midnight, and belong to the day on which they begin | "6 PM to 2 AM" is what somebody means who works late; refusing it would send them to "Any time", which allows more than they want (the lead) |
| 175 | Other hours need the same proof as the first yes, also narrower ones | Wider hours allow more, and one way for all is easier to understand. "Take this back" asks for nothing |

## Kept for later phases

- **Before this goes into `dev`: Autopilot's step.** `dev` has `20261225191842_autopilot_v2_foundation_restore.sql` since December 25, and this branch doesn't: the safeguard refuses a step that is dated before ours. When ours get their numbers after it, `deal_agent_pilot` must keep the three reasons that step added to `AgentRule.paused_reason` (`missing_key`, `user_paused`, `mandate_paused`), because it replaces the same list; or it would take them out without a word. Tried on December 25 with both applied: all ten reasons stand, and hiring and a search with its pauses work.
- **Before this goes into `dev`: renumber the migrations.** All of them are dated in the future (`20261226020000` and those after it). Give them the real time to the second, in the same order, after the newest one on `dev`, or a release would refuse a later one from another session.
- **Automatic card holds** ([13](./13-spending-rules.md)): what only the founder can do before a real card is in its section 16. Its step in the database needs Autopilot's tables, so it goes in when ours are renumbered.
- **A card hold lasts about a week**, and the app cancels an unstarted task when its hold is about to end. A bid taken for a day further away needs its hold placed later, as Need now does. To settle before Gigs is switched on.
- **For the founder, before Gigs goes on: a bid accepted more than about a week ahead is cancelled before its day.** The full price is held on the poster's card when they accept, and a bank keeps a hold for about seven days. In its last 24 hours a task nobody has started is cancelled without a fee and the hold let go (`services/gigAuthorizationExpiry.js`). To decide: hold the money later, ask for a new tap in time, or accept only within the week.
- **How long a hold lasts is the bank's to say.** One that is placed without the person there can end after less than five days (Visa). Need now already keeps the bank's real end, and nothing else is held that way. An ordinary checkout of an item notes seven days by itself (`AUTH_HOLD_MS`): a hold placed another way would have to read the real end first, as `stripe/gigAuthorizationDeadline.js` does.
- **A yes at the door as a short code** is approved as the fallback to the buyer's own tap ([13](./13-spending-rules.md), section 8), for a card held by hand too. Not built yet.
- **Before the Marketplace goes on, every app needs the buyer's "I have it. Pay $230"** (contract 07, section 5.1): since December 25, 2026 nothing else charges a held card. The website has the button; the iPhone and Android apps don't yet.
- **An item with a limited place on a home's list** that goes from on hold to sold or put away never gives that place back. An older fault, seen in phase 4A and left alone.
- **Search:** done December 27, 2026 ([the guide](../../seo/README.md), the rows for Gigs and the Marketplace). Left: confirmed facts may go into the product data after a look at each of them. Never: a goal, an offer, a discussion, a question or who asked it, a match, a price from private matching, a seller's hours together with a place, an address.
- **A paid runner for a private pickup** is the founder's to decide, and nothing was built for it. Today somebody nearby may collect a thing as a favor, if its owner allows it and the buyer asks. For a paid one: who pays the runner and when (the buyer, at booking or at the door), Pantopus's fee on it, who bears it when the thing isn't there, whether the owner consents to a stranger who is paid, whether "paid help" (`real_world_dispatch_paid_help`) covers it, and what the runner may read. Until then no app names a price for it.
- **Copies elsewhere.** When a listing becomes private its page is closed, but a photo keeps its address, and a search engine or a chat may still hold an older copy.
