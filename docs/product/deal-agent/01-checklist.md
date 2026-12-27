# The deal agent: everything the design asks for

Every rule, screen and sentence of [the design, Revision 2](./design-revision-2.html) as one numbered line. The number is the design's page and a count, so `04.3` is the third point of page 4.

**How to use it.** Each pull request names the lines it finishes. A line is ticked only after it was seen in the running app (or, for a server rule, tried against a real local database). `Ph` is the phase. `On` says who builds it: S server, W web, I iPhone with iPad and the open Duo, A Android, all = W I A. A sentence in quotes is shown word for word. Where this list and the design differ, the design wins, except for the decisions in [the README](./README.md).

## Pages 1 and 2: the promise and delegation

| # | What it must do | Ph | On |
|---|---|---|---|
| 01.1 | Pilot story: "Clear the leaves Saturday morning, including haul-away. Keep the total under $90." Two bids are compared; the $85 one is explained as the better fit than the $70 one; the poster picks and pays | 2 | S all |
| 02.1 | Goal and permission are both visible whenever either changes | 1 | all |
| 02.2 | **Assist me** is the default: search, explain prices, compare, draft. Watching starts only after a separate tap. Stops before publishing, contacting anyone or agreeing | 1 | S all |
| 02.3 | **Negotiate for me**: approved kinds of questions and structured, nonbinding proposals until the deadline. Stops before a binding bid, acceptance, card hold or address | 3 | S all |
| 02.4 | **Handle everything**: one eligible goal, inside confirmed terms, a separate permission for a hold. Stops at any exception, expired permission, uncertain fact or unsupported payment | 5 | S all |
| 02.5 | **Repeat this**: a chosen level for named categories and windows, with a frequency cap and an end date. No automatic renewal. Repeating a search gives no authority to commit | 6 | S all |
| 02.6 | Buyer: one item that fits, within a delivered total; an earlier pickup can outweigh a small saving if the buyer says so | 4 | S |
| 02.7 | Seller: most proceeds after fees by a collection deadline; a lower bid that meets a hard deadline beats a higher one that misses it | 4 | S |
| 02.8 | Poster: the complete scope on time; a quote that leaves out required work is incomplete, even when it costs less | 2 | S |
| 02.9 | Helper: take-home pay and availability, with travel and setup. In phase 6 an earnings goal still respects the hourly minimum | 2, 6 | S |
| 02.10 | **One sheet**, "Let Pantopus handle it", opened from the assistant, a task, listing, offer or search; permitted actions, private limit, required terms and deadline together, prefilled | 1–4 | all |
| 02.11 | The sheet says what the other person sees; "Use these instructions" saves that scope; it is edited in place; no second or third negotiation sheet | 1 | all |
| 02.12 | Posting stays explicit. An existing goal starts on confirmation | 1 | S all |
| 02.13 | Taking over by hand suspends that thread and refreshes open cards | 3 | S all |
| 02.14 | Commitment and payment each need their own consent | 5 | S all |
| 02.15 | "I'll look for the best fit within your rules. You can see what I did and stop new actions at any time." | 1 | all |

## Page 3: posting (screens 01A, 01B)

| # | What it must do | Ph | On |
|---|---|---|---|
| 03.1 | 01A: title of the task, When, How long?, "How to set the price", then **Set a price** "People say yes. You pick a helper." · **Need now** "The first eligible verified helper gets it. A card hold is required." · **Get bids** "Each helper names a price. You can compare and counter." | 2 | all |
| 03.2 | 01A: the card "Let Pantopus handle it ›" "Set a limit and choose when to ask you.", then "Review task" and "Save draft" | 2 | all |
| 03.3 | 01B: "What can I do for you?", **Assist me** "Compare bids and draft replies.", rows "Total limit, with fees", "Must include", "Compare until" | 2 | all |
| 03.4 | 01B: **Negotiate for me** "Ask about supplies and send proposals. You approve the hire." Shown only from phase 3 | 3 | all |
| 03.5 | 01B: "Only you see this limit. Helpers see the task, time window and any offer sent." · "You'll pick and pay." "I'll start when you post the task." · "Use these instructions" · "Keep it manual" | 2 | all |
| 03.6 | "Review task" shows the public text apart from the private instructions. "Post task" is the first publication. A draft never starts work | 2 | all |
| 03.7 | Set a price: the local range or the labeled estimate, and no countering | 2 | all |
| 03.8 | Need now: the actual card hold is shown before posting | 2 | all |
| 03.9 | Options for automation that isn't supported are hidden | 2 | all |

## Page 4: bids from both sides (02A, 02B)

| # | What it must do | Ph | On |
|---|---|---|---|
| 04.1 | 02A "Review your bid": Work, "Your round-trip estimate", "You bring", "Included" | 2 | S all |
| 04.2 | 02A "Your bid": Task price $85.00 · Helper fee −$12.75 · You receive $72.25 · Estimated travel cost −$6.25 | 2 | S all |
| 04.3 | 02A "Estimated $44 per hour" "$66 for 90 minutes after travel. Your minimum is $35 per hour." | 2 | S all |
| 04.4 | 02A "Based on straight-line distance and your travel allowances. Edit estimate ›" · "Send $85 bid" · "Edit bid" | 2 | all |
| 04.5 | 02B "Compare bids": "Two bids for Saturday"; each with photo or initials, name, stars with the real review count, whole miles, "Verified home · Hired before" | 2 | S all |
| 04.6 | 02B each bid: "$85 total · Fees included" and one line with its time, what they bring and what is and isn't included | 2 | S all |
| 04.7 | 02B "Why I'd pick Jamie" "Jamie confirmed every requirement. You pay $85 including $0 in poster fees." · "Review by Friday at 4 PM." · "Review $85 booking" · "See both profiles" | 2 | S all |
| 04.8 | Only what the poster can verify: visible photo or initials, whole miles, real review count or "New here" | 2 | S |
| 04.9 | "Hired before" only for work this poster completed with that helper | 2 | S |
| 04.10 | The helper fee comes out of the bid; any poster fee counts toward the limit | 2 | S |
| 04.11 | Both sides use the same scope answers | 2 | S all |

## Pages 5 to 7: buying and selling (03A to 05B)

| # | What it must do | Ph | On |
|---|---|---|---|
| 05.1 | 03A "Find it for me": the person's words, then rows Must have, Delivery by, Search within, Max total, Stop looking; Priority: Best value, Soonest, Lowest cost | 4A | S all |
| 05.2 | 03A "Negotiate for me" "I can ask about delivery and propose terms. You approve before I buy." · "Start looking" · "Save search only" | 4A | all |
| 05.3 | 03B: "$230 delivered Saturday", "Matches your requirements", item, delivery, other charges, total, "Why this one", "Seller proposed these terms. Review by …", "Review agreement", "Compare other desks" | 4A | S all |
| 05.4 | An alert stays an alert until its owner explicitly authorizes another action | 4A | S |
| 05.5 | "Nothing fits yet. I'll keep looking until Friday at 6 PM." with "Change search" and "Stop" | 4A | S all |
| 05.6 | A pickup-only option stays outside the matching results when delivery is required | 4A | S |
| 05.7 | When the seller changes the window: the old approval is off and both times are shown | 4A | S all |
| 05.8 | Budget and distance are never widened automatically | 4A | S |
| 05.9 | "I found three local asking prices. There aren't enough confirmed sales to estimate a sale price." | 4A | S |
| 06.1 | 04A "Sell with Pantopus": from your photos, Who can see it, Asking price, Minimum after fees, Collect by, Loading; Selling strategy: Sell fast, Balanced, Top price; "Your minimum stays private. I can answer from approved facts and compare offers. You accept." · "Review listing" · "Save draft" | 4A | S all |
| 06.2 | The audience is chosen before publishing; photos make a draft; only confirmed details become reusable facts | 4A | S all |
| 06.3 | 04B: "Can the sofa legs come off?", "Two people want to know", Yes / No / Unsure, "Add to listing facts" (starts unchecked), "What they'll see", "Save fact and reply", "Answer once" | 4A | S all |
| 06.4 | Unsure makes no claim; a seller can skip or correct an answer | 4A | S all |
| 06.5 | New or corrected material facts put affected offers up for review | 4A | S |
| 06.6 | A private match never becomes public when a seller saves a fact | 4B | S |
| 07.1 | 05A buyer: "Seller's last proposal", "Your change" with payment total, pickup, loading, offer expiry; "You'll need help loading."; "Payment is a separate step."; "Send $365 offer"; "Change terms" | 4A | S all |
| 07.2 | 05B seller, the same version: what the buyer handles, "Buyer offers", fees, "You receive", "Why I'd accept", decide by, "Accept $365 offer", "Pass" | 4A | S all |
| 07.3 | Both review the same offer version; each sees only their own costs and reasoning; only the seller sees another buyer's offer | 4A | S |
| 07.4 | Once accepted, competing offers are withdrawn and both see the payment state | 4A | S all |
| 07.5 | The exact pickup address stays hidden until the authorized handoff step | 4A | S |

## Page 8: control (06A, 06B)

| # | What it must do | Ph | On |
|---|---|---|---|
| 08.1 | Taken care of is extended. Coming up: "Standing desk ›" "Comparing two offers. Ends Fri at 6 PM. You approve purchases." · "Weekend work ›" "Looking for Saturday jobs within 8 miles. No bookings yet." | 1 | S all |
| 08.2 | Done today: "Sofa offer accepted ›" "You agreed to $365. Waiting for the buyer's payment step." · Off: "Garden tools ›" "Search ended. No matches." · the row "What Pantopus remembers" | 1, 4 | S all |
| 08.3 | "Pause all" and "View earlier activity" are on this page | 1 | all |
| 08.4 | Today's Needs you shows exceptions and approvals | 1 | S all |
| 08.5 | 06B "Purchase reserved": "Desk · $230 held", "Cancel free until 2:30 PM", desk + delivery, delivery time, "This month incl. desk" "$410 of $500", "What happens at 2:30 PM", "Cancel purchase free", "See permission and receipt" | 5 | S all |
| 08.6 | The seller sees "Buyer's card held. Reserved until 2:30 PM. Wait for confirmation before preparing or leaving." Both see the same deadline in the app, even if a notification never arrives | 5 | S all |

## Pages 9 to 12: architecture

| # | What it must do | Ph | On |
|---|---|---|---|
| 09.1 | Separate identities and permissions; only the transaction service turns a proposal into an agreement | 3 | S |
| 09.2 | The advisor reads only sources authorized for this purpose; it can warn or exclude. The offer generator never receives balances, wealth, budget history or the other person's score | 1–6 | S |
| 09.3 | A separate check enforces the person's secret ceiling or floor; repeated probing is rate-limited and gets a neutral pass; no model or shared pricing function gets both limits | 3 | S |
| 09.4 | The exchange authenticates the actor, validates a proposal and renders a fixed sentence; a person can answer through the same fields without a model | 3 | S |
| 09.5 | Execution rechecks both approvals against the same version; a chat transcript has no authority | 3 | S |
| 09.6 | No shared model conversation; jobs pass scoped references and fetch current permissions at action time | 1 | S |
| 10.1 | The version 1 packet, with its exact fields; the server makes identifiers, sequence numbers and timestamps; unknown fields are rejected | 3 | S |
| 10.2 | Identity is bound server-side: subject, thread, role, counterparty, visibility, blocks, one active version | 3 | S |
| 10.3 | Money: USD in whole cents; nothing negative, fractional or out of range; fees, taxes, extras, buyer total and net from the authoritative quote; stale quotes rejected | 3 | S |
| 10.4 | Work: task price, duration, scope version, allowed extras, who supplies materials, window; each extra has a catalog ID, quantity, payer and amount; no arbitrary keys | 2, 3 | S |
| 10.5 | Timing: start before end, valid zone, inside goal and subject deadlines, shown in each person's zone; ambiguous local times are asked about | 1–3 | S all |
| 10.6 | Reasons are codes for verifiable changes only: no chat, URLs, model text, limits, addresses or hidden profile data | 3 | S |
| 10.7 | The packet is nonbinding. Committing freezes the terms, each side's fee quote, cancellation policy and expiry under one revision; a material change invalidates both approvals; recording a proposal can't reach an older accept route | 3 | S |
| 11.1 | Hard requirements first: blocked or ineligible people, stale inventory, unconfirmed required facts, overlaps and totals outside the authorization are out. Unknown costs or duration are asked about | 2 | S |
| 11.2 | A helper's net minus declared costs is compared with their rate floor for work plus travel, setup and disposal time, in whole numbers before rounding | 2 | S |
| 11.3 | Priorities: lowest cost / highest net, then earliest completion · fastest, then better result · best value: lowest total or highest net, only explicit trade-offs, then the chosen window and fewer open steps | 2, 4 | S |
| 11.4 | Several valid bids: the product's own order stays in the list, the recommendation is explained apart; a tie goes to the earliest valid submission, then the id; other choices are shown | 2 | S |
| 11.5 | A counter: honor a fixed public price when it fits; use an explicit target or a labeled comparison the person approved; without a basis, ask; never a midpoint from private limits; never expose the rejected threshold | 2, 3 | S |
| 11.6 | At most five candidates; one optional ranking call per side per run; daily run and cost limits; stop or ask when used up | 3 | S |
| 11.7 | The decision can be reproduced from the authorized inputs with the model offline | 2 | S |
| 12.1 | One goal makes one purchase; a helper may accept several tasks when windows and buffers allow | 3–5 | S |
| 12.2 | States: draft → watching → proposing → review → reserved → payment → firm → fulfillment → closed; pause, edit, expire or stop at any time while watching | 1–5 | S |
| 12.3 | Every writer uses one short transaction with locks in one order, re-reads everything, claims once, and a retry returns the recorded result | 3 | S |
| 12.4 | After the commit: withdrawals and notices with stable IDs; the loser sees "Already taken" and a refresh; manual, old-client and background writes pass the same guards | 3 | S all |
| 12.5 | Durable reservations carry an expiry and are released only after a verified pass, withdrawal or safe timeout | 3 | S |
| 12.6 | Intervals are half-open with buffers, across midnight, for one person at a time | 3 | S |

## Pages 13 to 16: payments, data, privacy, one catalog

| # | What it must do | Ph | On |
|---|---|---|---|
| 13.1 | Authorize, claim and hold, confirm, cancel or firm, complete: the five steps with their rules | 5 | S |
| 13.2 | The deadline is 30 minutes after the server's confirmation; a retry never restarts it; either side cancels free before it | 5 | S |
| 13.3 | No departure, address, work or handoff during the window; no charge when the timer ends; more favorable cancellation rights stay | 5 | S |
| 13.4 | Budget: settled spend plus each unresolved commitment once, also last month's; $180 + $230 = $410 of $500; a parallel $120 fails; released only after a verified reversal | 5 | S |
| 13.5 | Declined or verification needed: ask for checkout. Unknown: keep the claim and reconcile. Pause all stops new actions; an existing hold is canceled apart | 5 | S |
| 13.6 | Need now stays on its own explicit path | 2–5 | S |
| 14.1 | `AgentRule` gets a validated deal kind: owner, role, subject or saved search, currency, permission bits, schedule, priority, end, revision, suspension. Its raw config never goes to a model | 1 | S |
| 14.2 | Only user-confirmed fields are copied into an instruction; an opt-in for Dispatch is never permission for Gigs | 1 | S |
| 14.3 | Deleting a conversation or old assistant records never erases a transaction or its proof | 1 | S |
| 14.4 | Bids and offers get a typed terms version, origin, linked instruction, expiry and completion evidence; amounts keep their meaning; payable totals match the checkout | 2–4 | S |
| 14.5 | Read: taken-care-of, its history and needs-you, for apps that can show it, owner-safe summaries only | 1 | S |
| 14.6 | Configure: a preview writes no active permission and returns version, expiry, allowed actions and scope | 1 | S |
| 14.7 | Act: expected revision and idempotency key; the same key with other content fails | 3 | S |
| 14.8 | Answers: 403 disallowed, 404 hidden, 409 changed or claimed, 422 incompatible terms, 503 checks unavailable; never a queued offline acceptance | 1 | S all |
| 15.1 | The current request's constraints are shown for correction and expire with the goal | 1 | all |
| 15.2 | Saves, searches and past deals: opt in one by one, with source, time range and relevance; no background reading of chat or mail | 6 | S all |
| 15.3 | Preferences show source and date; edit, forget one, forget all; no silent long-term inferences | 6 | S all |
| 15.4 | Budget and history: a private spending check only | 5 | S |
| 15.5 | Other people: only visible facts the deal needs; never copied into a personal profile | 1 | S |
| 15.6 | "Edit preference · Forget · See searches using this"; after Forget the derived ranking goes, cached suggestions are invalid, affected rules are shown and pause where they need a new choice | 6 | S all |
| 15.7 | The permission text of page 15; privacy page, assistant settings, memory cards and money disclosures changed for the exact phase; analytics consent grants nothing here; new permissions start off; no device calendar | 1–6 | W S |
| 16.1 | Public listing or private match, chosen by the seller; a switch never widens an audience | 4 | S |
| 16.2 | One entry point, one search, one question per missing fact, one price record | 4 | S all |
| 16.3 | Price record: final amount, fees and delivery apart on the completed offer; payment-confirmed, self-reported or unknown; canceled, disputed, refunded, private and unverified sales left out of public comparisons | pilot | S |
| 16.4 | Comparison: five verified public sales from different sellers in 90 days, by item type, condition and broad area, with count, period and median; else labeled asking prices or "Not enough local evidence."; never from a sold flag | 4A | S |

## Pages 17 and 18: phases 1 and 2

| # | What it must do | Ph | On |
|---|---|---|---|
| 17.1 | A switch for deals, off by default, beside the existing gates | 1 | S |
| 17.2 | Preview, reviewed activation, revision, pause for one goal, end and expiry | 1 | S |
| 17.3 | Explicit windows, zone, days, travel buffer, quantity and deadline; ambiguous repeats refused | 1 | S |
| 17.4 | Rule jobs reused, with bounded batches and no double wakes | 1 | S |
| 17.5 | Sheet, active row, history, reason and stop controls on every platform; resume shows the current terms before it starts | 1 | all |
| 17.6 | Completed public sales: final amount, fee and delivery split, payment evidence and reversal | pilot | S |
| 17.7 | Losing Taken care of clears the global pause; deal permissions are suspended on their own and need confirming again. Other rules behave as before | 1 | S |
| 17.8 | Exit: turn a Saturday search on on one device, pause on another, relaunch both; nothing queued runs | 1 | S all |
| 18.1 | Set a price: suggest a price, explain the range, flag missing work, compare helpers; one higher suggestion with a reason; no undercutting, no counters | 2 | S all |
| 18.2 | Need now: estimate an offer, never raise an active price; if the hold fails "Don't set off yet." | 2 | S all |
| 18.3 | Get bids is `quotes`; "Get quotes" stays for licensed work; compare scope, time and price; draft one counter for review | 2 | S all |
| 18.4 | `open_bids` stays readable and editable; no new composer mode | 2 | S all |
| 18.5 | Three nearby finished tasks or the labeled starting estimate; materials and travel shown apart; age, license, business authority and home checks kept | 2 | S |
| 18.6 | Every composer and bid form shows the category's requirements; included, excluded or unknown, supplier and itemized extras are recorded against the scope revision; an older bid is unknown; notes can't establish a required fact | 2 | S all |
| 18.7 | Helper preferences: categories, radius, windows, travel allowances and minimum net rate only; overlaps are checked | 2 | S all |
| 18.8 | The comparison keeps the server's order and expiry; nothing is submitted automatically | 2 | S all |
| 18.9 | Exit: complete, partial and unknown bids on two accounts; relaunch, counter and change scope; expiry, one higher suggestion, licensed refusal, unverified instant acceptance, failed test hold, older apps | 2 | S all |

## Pages 19 to 22: phases 3 to 6

| # | What it must do | Ph | On |
|---|---|---|---|
| 19.1 | New proposals say "For discussion" until both sides review a binding action; a person takes part without AI | 3 | S all |
| 19.2 | The storage review first; the shared claim before any automatic submission; the same domain services as by hand | 3 | S |
| 19.3 | The existing quote flow for real counters; four turns only where supported; never another bid to get around a counter limit | 3 | S |
| 19.4 | Rules alone first, then read-only against opted-in goals, then the bounded model selector where it measurably helps; a timeout, bad output or unknown option gives a safe recommendation or a question | 3 | S |
| 19.5 | Who proposed each revision, when it expires, the difference in plain words; accept, pass, edit, take over; an older app links to a review screen, never a price-only acceptance | 3 | S all |
| 19.6 | Exit: stale proposal, manual against automatic, pause mid-turn, block, unsupported extra: one winner, nothing after pause, nothing private on the other side, works without the model, the product's deadline wins | 3 | S all |
| 20.1 | 4A buying: saved searches connected to the reviewed goal, radius and alerts kept | 4A | S all |
| 20.2 | 4A listing and Q&A: photo draft reviewed, one question per missing attribute | 4A | S all |
| 20.3 | 4A selling: Sell fast, Balanced, Top price; the gross threshold from the required net and the real fees; Dispatch's ask-based floor untouched | 4A | S |
| 20.4 | 4A offers through the listing offer service; exact delivery and checkout total; the seller's automatic acceptance of a single item first; the buyer pays by hand | 4A | S |
| 20.5 | 4A exit: private matching off; list, find, dedupe questions, race two offers, one winner, a test sale, reverse it, its price is left out | 4A | S all |
| 20.6 | 4B adapters to Dispatch; one search and inbox; a runner needs separate consent and a fee review | 4B | S all |
| 20.7 | 4B exit: both people and a blocked viewer; old links, private pickup, withdrawal, no public search; 4B off leaves 4A working and private obligations reachable | 4B | S all |
| 21.1 | 5A helper accepts work · 5B reserve · 5C request a hold · 5D extend to hiring, each with its controls | 5 | S all |
| 21.2 | 5C and 5D stay off without approved spending controls; a general rule never gives payment authority | 5 | S |
| 21.3 | The owner's receipt: amount, deadline, hold, capture and refund trail; the other side sees only "Wait for payment confirmation." | 5 | S all |
| 21.4 | Exit: two devices, two goals near a cap, a cancellation at the deadline, missed pushes, a new month; no double holds, no cap overrun | 5 | S all |
| 22.1 | "Would you choose this again?" with reasons; silence means nothing; disputes apart | 6 | S all |
| 22.2 | "You chose delivery twice. Prefer delivery for large items?" with **Remember**, **Just this time**, **No thanks** | 6 | S all |
| 22.3 | Preferences break ties and fill forms; the current instruction wins; learning never authorizes anything | 6 | S |
| 22.4 | Renewable rules with zone, frequency, end, maximum, quiet hours and caps; a weekly summary inside existing surfaces | 6 | S all |
| 22.5 | Weekend target and schedule together; projected and settled earnings apart; a sale in progress never funds a purchase | 6 | S all |

## Pages 23 and 24: release

| # | What it must do | Ph | On |
|---|---|---|---|
| 23.1 | A switch per action: negotiation, automatic acceptance, holds, learning; checked again on every write; off means no new delegated actions, receipts and cancellations stay; on again replays nothing | 1–6 | S |
| 23.2 | Checked on a real local backend: browser at desktop and phone width, Android, iPhone, open Duo, iPad; relaunch; owner, counterparty, unauthorized viewer, older app | all | all |
| 23.3 | Tab order, side menu, Back and design tokens stay; dark mode, large text, focus order, screen readers, offline and retry | all | all |
| 23.4 | No private data in packets or analytics; private goals, offers, matches and receipts never in search | all | S all |
| 23.5 | Measured with denominators: goals → matches → approved terms → completed, by role; decision time, taps, declines, takeovers, net, cancellations, disputes, cost per deal, share without a model; never "savings" from the gap to a private maximum | 2–6 | S |
| 23.6 | Stop at once on an unauthorized commitment, a duplicate, a cap breach, a private disclosure or an action after pause | 3–6 | S |

## Pages 25 to 30: more screens

| # | What it must do | Ph | On |
|---|---|---|---|
| 25.1 | 07A "Reserve one standing desk" and 07B "Allow a hold automatically?" with every row, note and button; manual is the default; the owner is verified before activation | 5 | S all |
| 25.2 | [13](./13-spending-rules.md) 2 and 3: every limit of a person in one step under one lock; hours a person can choose or turn off; nothing held outside them | 5 | S all |
| 25.3 | 13.4 and 13.5: the card's brand and kind read before the sheet and before the hold; the hold's real end checked; the words agreed to kept with their number | 5 | S all |
| 25.4 | 13.6 and 13.7: cancelling until the handover; one winner between two taps; "Checking payment" | 5 | S all |
| 25.5 | 13.8: "Have you received and looked at the desk?" with what to look at; the code as a fallback; "Don't hand it over until you see Confirmed" | 5 | S all |
| 25.6 | 13.9 and 13.10: "Something is wrong", a person within 24 hours, never charged because the hold ends; it stops for everyone after one hold nobody allowed | 5 | S all |
| 25.7 | 13.12: "Join existing search" and "Keep mine separate"; a private search is never hinted at | 5 | S all |
| 26.1 | 08A "Pause automatic work?": "Two searches will pause", "One agreement needs attention", "$230 desk hold stays active", "Briefings stay on. Review deal permissions before restarting.", "Pause all now", "Keep running" | 1, 5 | S all |
| 26.2 | 08B "Delivery for large items": "Why I used this", "Used in one search", "If you forget this", "This won't change an existing deal.", "Forget preference", "Edit preference" | 6 | S all |
| 26.3 | Success only after the server confirms the pause; else "I couldn't confirm the pause. Check your active deals."; refreshed on return; no acceptance retried offline | 1 | all |
| 27.1 | 09A "Find work for me": "Which jobs fit?" with Categories, Within, Available, Minimum net rate; "Travel estimates" with round-trip time, cost per mile, time between jobs; "Use my estimates"; "I'll find matches. You choose which bids to send."; "Find matching jobs"; "Edit availability" | 2 | S all |
| 27.2 | 09B "Send a bid": Your time, Total bid, "What will you provide?" with the requirement rows, "Other paid extras", "Each row opens Included, Excluded or Unsure. You can add notes about access or equipment.", "All four requirements covered", "Review $85 bid", "Save draft" | 2 | S all |
| 27.3 | Unknown stays unknown; five estimated miles at $1.25 cost $6.25; time is the helper's allowance; no live routing | 2 | S |
| 28.1 | 10A "Plan my weekend" and 10B "Weekend schedule", with replanning when something falls through | 6 | S all |
| 29.1 | Taken care of on iPad and the open Duo: list left with "Pause all", the goal right with "Pause this search"; an overview with counts before a choice; nothing private opens by itself; choice, scroll and edits survive folding | 1 | I W |
| 30.1 | Compare bids on iPad and the open Duo: the ordered list left, the bid right with "View profile" and "Review $85 booking"; when a bid expires or changes, review is off and says why; both sides refresh together; a new choice never inherits an approval | 2 | I W |

## Pages 31 and 32: turns and storage

| # | What it must do | Ph | On |
|---|---|---|---|
| 31.1 | Four turns: open, respond, initiator's final, responder's final; then accept or pass; no fifth proposal | 3 | S |
| 31.2 | A concession is a better price for the recipient or a concrete benefit they asked for; no repeat of earlier terms; never a fixed fraction of the gap to a secret limit | 3 | S |
| 31.3 | Only a new, validated proposal that was sent uses a turn; reopening never resets the cap; stricter product rules win | 3 | S |
| 32.1 | The storage proposal before phase 3: reuse map, write boundary, privacy and lifecycle | 3 | S |
| 32.2 | Shown before widening: two buyers for one item, one buyer for two desks, an overlap across midnight, a stale revision from a second device, a duplicate submission, a recovered payment attempt | 3 | S |

## Phase 3, the server: what is done

Built and tried against a real local database on December 25, 2026; the results are in section 6 of [the storage page](./04-storage-proposal.md), the fields in [the contract](./05-negotiation-contract.md). The apps' halves of these lines are open.

- **Done:** 02.3, 02.13, 09.1, 09.3, 09.4, 10.1 to 10.6, 11.5, 12.3 to 12.6, 14.7, 19.1 to 19.3, 19.5, 19.6, 31.1 to 31.3, 32.1, 32.2, for Gigs.
- **Partly:**
  - 09.5 and 10.7: a yes names one exact version and a change of the task ends it. Committing is still today's bid and booking, which freeze their own terms; one shared commit with both fee quotes and the cancellation policy comes with phase 5.
  - 11.6: five candidates and a daily number of steps, without the ranking call.
  - 12.1: the goal's claim is there and tried; only a purchase (phase 4A) needs it for more than one task.
  - 19.4: rules alone, and "Assist me" as the read-only step. No model selector: nothing yet shows that it would help.

## Phase 5, the server: what is done

Parts 5A and 5B only, built and tried against a real local database on December 25, 2026; the results are in section 8 of [the storage page](./04-storage-proposal.md), the fields in [the contract](./09-commitment-contract.md). The apps' halves of these lines are open.

- **Done:** 02.14, 12.2 as far as payment, 12.5, 12.6, 13.6, 21.1 for 5A and 5B, and 26.1.
- **Partly:**
  - 02.4: a helper's search can agree by itself, and a seller's one yes (phase 4A). A buyer or a poster reserves by hand.
  - 08.6 and 21.3: both read the same end, and the owner has a receipt. Without a hold there is no free half hour after one.
  - 21.4: two devices, two instructions, a yes and a "let go" at the very end, a missed notice, a new month and a restart are played. A cap over a month isn't, as there is none.
- **5C, first piece, for a card held by hand:** of 13.1 the "confirm, cancel or firm, complete" half, 13.2's thirty minutes from the server's confirmation, 13.3 without the hiding of the address, and 13.5's "Unknown". One row decides, either side cancels, the buyer confirms with what to look at, the code, "Something is wrong", "Checking payment". The results are in section 10 of the storage page.
- **5C, fourth piece:** the person at Pantopus, with a list, deadlines and a log (contract 09, section 5.2). Its page isn't drawn.
- **5C, second and third piece, switched off for everybody:** 13.4 and 25.1. The permission with its proof and its words, the limits, the hold, what finishes it after a stop, and the second look at it (contract 09, section 10). Played with a stand-in for Stripe only. Its screens aren't drawn in the apps.
- **Not built:** agreeing on a new handover time between the two. 5D, a hold for hiring, waits for a word of its own.

## Phase 4A, the server: what is done

Built and tried against a real local database on December 25, 2026; the results are in section 7 of [the storage page](./04-storage-proposal.md), the fields in [the contract](./07-items-contract.md). The apps' halves of these lines are open.

- **Done:** 02.6, 02.7, 05.1 to 05.9, 06.1 to 06.5, 07.1 to 07.5, 12.1, 12.4, 14.4, 16.1 to 16.4 for public listings, 20.1 to 20.5, and 23.1 for negotiation and the automatic yes.
- **Partly:**
  - 07.4: both see the state of the payment on the offer, as today. One shared commit comes with phase 5.
  - 06.2: every listing is public; choosing an audience comes with private matching (4B, below).

## Phase 4B, the server: what is done

Built and tried against a real local database on December 25, 2026; the results are in section 9 of [the storage page](./04-storage-proposal.md), the fields in [the contract](./08-private-matches-contract.md). The apps' halves of these lines are open.

- **Done:** 06.2 and 06.6, 16.1 and 16.2 for both audiences, 16.3 for private sales (left out), 20.6 and 20.7.
- **Partly:**
  - 20.6, the runner: what exists is shown, as a favor without pay. A paid one waits for the founder (the README, "Kept for later phases").

## A search of the whole home, the server: what is done

Asked for by the founder on December 25, 2026 ([13-spending-rules.md](./13-spending-rules.md), section 12). The design has no line for it, so it has no number here. Built and tried against a real local database that day; the results are in section 11 of [the storage page](./04-storage-proposal.md), the fields in [the contract](./11-household-search-contract.md).

- **Done, on the server:** "Just mine" and "Our home's", the question for whoever starts the same thing, the page for whoever joined, "Reserved", and every way it ends.
- **Open:** the screens (the contract, section 9) and the apps.

## Phase 6, the server: what is done

Built and tried against a real local database on December 25, 2026; the fields, what is stored and what was seen are in [the contract](./10-learning-contract.md). The website's half is in [05-checked-web.md](./05-checked-web.md), Android's in [05-checked-android.md](./05-checked-android.md), the iPhone's in [05-checked-ios.md](./05-checked-ios.md).

- **Done:** 02.5, 02.9, 15.2, 15.3, 15.6, 22.1 to 22.5, 26.2, 28.1, and 23.1 for learning.
- **Partly:**
  - 15.7: the privacy page has the words for this phase. The founder reads them before the switch goes on.
  - 23.5: counted for each role with what each is a part of. Taps aren't: the server doesn't see them, and an app that sent them would need a consent of its own.

## The founder’s review of the drawings

December 25, 2026, the rules in [17-founder-review.md](./17-founder-review.md). A line is ticked for a layer when it was seen there. **S** server, **W** website, **I** iPhone, iPad and Duo, **A** Android; "–" where there is nothing to do.

| Line | What | S | W | I | A |
|---|---|---|---|---|---|
| R1.1 | A private match never becomes public by itself | | | ✓ | ✓ |
| R1.2 | "Something is wrong" asks the seller first, always, and says so | | ✓ | ✓ | ✓ |
| R1.3 | Three levels, one of them chosen, for all four roles | | ✓ | ✓ | ✓ |
| R1.4a | One list of statuses, from the server, on every page | | ✓ | ✓ | ✓ |
| R1.4b | No "Reserve" on a bid; the poster’s "Handle everything" reserves one helper | | ✓ | ✓ | ✓ |
| R1.5 | The real card fee and what is left of it | | ✓ | ✓ | ✓ |
| R1.6 | Everything scrolls, the main button can be reached, at 200% text and every size | – | ✓ | ✓ | ✓ |
| R1.7 | A follower counts only their own matches | | | ✓ | ✓ |
| R2.1 | The short sheet with "Adjust negotiation preferences" | | ✓ | ✓ | ✓ |
| R2.2 | Photo or portrait, the final price, one true difference, the badge | | ✓ | ✓ | ✓ |
| R2.3 | The new words, everywhere in the deal agent | | ✓ | ✓ | ✓ |
| R2.4 | Private reasons for canceling stay private | | ✓ | ✓ | ✓ |
| R2.5 | Search, inbox and the home’s search first; changing the audience later, behind its own switch | | | ✓ | ✓ |
| R3.1 | Progress on the rows of Taken care of, from what was recorded | | ✓ | ✓ | ✓ |
| R3.2 | From "Ask Pantopus" to one filled card | | ✓ | ✓ | ✓ |
| R3.3 | A private recap of the week or the month | | ✓ | ✓ | ✓ |
