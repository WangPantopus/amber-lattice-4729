# Promising by itself: what the server gives, and what the apps say

**For:** the web, iPhone (with iPad and the open Duo) and Android builds of phase 5, as far as it goes without money: parts 5A and 5B of the design's page 21. Build from this page.
**The design:** [Revision 2](./design-revision-2.html), pages 12, 13, 21, 25 and 26. **Why something is as it is:** [README.md](./README.md), decisions 58, 72 to 80 and 107 to 118.
**Server code:** `backend/services/deals/accept.js`, `reserve.js`, `stays.js` and `items/reserve.js`; `backend/services/marketplace/handover.js` and `listingOfferService.js`; `supabase/migrations/20261229000220_helper_accepts_work.sql` and `20261229000230_reserve_by_hand.sql`, `20261229000300_reserve_and_yes_repairs.sql`, `20261229000320_a_task_that_moves.sql`, `20261229000340_item_one_ending.sql`, `20261229000400_item_problems.sql`.

## Changes

- **December 26, 2026, before anybody tries section 10.** No field is new and none was renamed; draw what comes.
  - **"I have it", and nothing was charged:** nobody reads any more that the hold is released if nobody says anything. Both hear that the payment didn't go through, and the buyer can confirm once more. A day after the agreed time, or a day before the bank ends the hold, it is a problem that a person looks at (`state: "problem"`). The buyer's page keeps `problem` ("Something is wrong") in that state, and what anybody says then takes the place of the clock's report and is told as new. At the bank's end the item isn't put back on sale by itself: the seller reads that, and can do it.
  - **"Handle everything" when a search is changed:** it isn't offered for one that a repeating search started. When one is agreed on already, `then.line` says what becomes of that: "“Standing desk” stays reserved for you, and I don’t hold your card for it by myself any more: reserve it yourself, or release it."
  - **`permission.line` says when the month has too little left,** before an offer goes out: "$70 of your $400 is left this month. I hold nothing by myself that would pass it, before January 1." The search goes on, since reserving without a hold and holding by hand stay possible.
  - **Hours in notices about a sale with terms** are by the clock where the item is, as on its page. Somebody whose own clock shows another hour reads the zone with it: "Saturday at 3 PM (PST)".
  - **`409 TRY_AGAIN`** also for a seller's yes and for a new time, when something else is happening with the sale at that moment. "Stop looking" on a paused search answers "The search isn’t ended yet. Try again in a moment."
  - A new time is suggested and answered by first names in notices and refusals too.
  - Deleting a search that is over or paused never cancels a seller's yes, as its question says.
- **December 26, 2026, section 10 from building it on the three apps.** Nothing was renamed.
  - **The receipt has a way to it.** The buyer's own offer in `GET /api/listings/{id}/offers` has `receipt: { label, method, path, month: { text, line } }`, or `null` for a card they held themself. It stands on the offer, not in `reservation`, and stays after canceling and paying. The seller's answer doesn't have the field, and neither has anybody's while items are switched off. Draw nothing where it is missing (10.5).
  - **`verified_by: "biometric"`** is new, for a phone that doesn't say whether it was a face or a finger (10.3).
  - **An ended permission takes its offer back, in the same step** (10.1; a switch that goes off, within two minutes). A pause never cancels what a seller has said yes to; stopping and "Take this back" do, while no card is held for it. Each tap says so before: draw `confirm` of the control, also of **`deal_pause`, which has one now** while something is allowed or waits (else `null`), and `permission.line`.
  - **"Take this back" stays after the seller's yes,** as long as no card is held: `permission` is on the page then too, beside `status_line` "AGREED FOR YOU".
  - "What happened" has "Took back the $230 offer".
  - **Why nothing is held stands on the page.** `reservation.before_hold` says when Pantopus holds the card ("I can reserve it from 8 AM, in your hours. Nothing is held yet.") or why it doesn't ("Your card was declined. So I don’t hold your card for it. …"), and `pay.line` goes on: "You can also hold it on your card yourself, before …". The buyer's alone.
  - **Said before they allow a hold:** `hold.used.line` when less of the month is left than one purchase may cost, and `hold.blocked` `{ code: "RESTING", line }` after two late cancellations. `hold.no_card` has that line too, so an app that draws only that one shows it. "Reserve one match for me" alone stays possible. The preview has `line`, the month's sentence for the numbers they chose.
  - **`receipt.month` is `null`** when nothing is held or was charged for it, on the offer and in the receipt itself: draw no row then.
  - **A paused search keeps `offers`,** and one that is over has those that are still open: the way to what stays reserved.
  - **`blocked` is `AGREED`** as soon as a seller has said yes.
  - **What is held keeps its page:** `view`, `badge`, `reservation` and `receipt` of such an offer are there for both sides, and its buttons work, also after items were switched off.
  - **`409 TRY_AGAIN`** for a stop, a pause or "Take this back" that couldn't be done: "Nothing was stopped. Try again in a moment." Show the sentence, whatever it says: after "Stop looking" it can also be "What I sent for you is canceled, and the search still runs. Try again in a moment.", and `DELETE /api/ai/rules/:id` answers it as well: "Nothing was deleted. …"
  - While the Marketplace is closed a notice about somebody's own money comes as type `payment` and leads to `/app/wallet`.
  - **Problems at their fields.** A buyer's `level: "handle"` without a first offer, a kind or a limit has ordinary problems in the preview, at `target_cents`, `kind` and `limit_cents`.
  - **The words of the permission are version 3**, in paragraphs with an empty line between them. Send the `text_version` that the sheet gave you. Older ones are refused (`TEXT_CHANGED`).
  - `given.text` in `GET …/hold-permission`: what they allowed, to be read again.
  - **Who did it.** While an offer waits that Pantopus sent, `line` is "I sent an offer of $230, as you allowed. …", `matches_note` "I sent an offer for you. …" and `none` is `null`. After the yes `status_line` is "AGREED FOR YOU". `sentence` no longer says "You approve before anything is bought" while a permission stands.
  - `now.line` of the seller says until when the buyer can cancel freely, also for a card held by hand.
- **December 26, 2026, section 10 after three independent readings.** No field was renamed.
  - The permission is over as soon as a seller has said yes to one, also when that falls through: `permission.state` is `none` again, and they allow it anew.
  - A correction by the seller lets the hold go by itself, before the handover begins. The offer stands, without money. The buyer gets `listing_offer_review`, "I let go of the hold: …", the seller "The card hold has ended: …".
  - `GET /api/ai/hold-receipts/{offer}` has `why`, a sentence or `null`, and `happened` has three more kinds of line: who canceled, that a person was asked to look, and that they settled it. Draw the lines as they come.
  - The words of the permission say "by the clock at your home" after the hours. They come from the server.
  - `POST …/hold-permission` answers `404` before it asks who they are when the switch is off.
- **December 25, 2026: section 10, one automatic hold.** New: `permission` on a buyer's search, the two sheets, the proof, and a receipt. The handover's `late_line` is filled for it. Nothing changes for anybody without the switch.
- **December 26, 2026, section 11 is new:** a new time for a handover that both agree on (`reservation.now.time`), and the late fee of a task, waived for a safety concern and once in 12 months for an emergency. Both are off. Since its first version only words changed, and one refusal is new:
  - `ask.line` says that the fee can still come: "… decides whether the $5 fee stays. If it does, it’s charged then. If nobody has by then, there’s no fee." Draw it before the tap; the server keeps it with the request.
  - The seller's `suggest.line` and refusal end after the time. That it is a day before the bank's hold ends is the buyer's alone to read.
  - An admin can't decide about a task or a sale of their own: `403 OWN_CASE`, in both lists of `payment-ops`.
- **December 26, 2026, a last look at the server:** in each state of a sale and of a reservation nobody reads something untrue about money, and no button is offered that is refused. No field is new and none was renamed; draw what comes.
  - **`null` in more places.** `reservation.pay` while the seller corrected something that the buyer hasn't looked at. `view.money` for the seller of a sale whose money went back or is disputed. `view.controls` has no "Withdraw offer" once the seller says that the buyer has it, or a person looks.
  - **The code** (`now.code`, both sides) is off after a correction until the buyer has looked again, and `why` says so.
  - **`reservation.lead`** repeats `now.title` where nothing can be canceled any more. **`reservation.until`** is the day on which it really ends with a card held; once that day is over the sentences name none.
  - **"The time is over"** is `now.title` when only the time ran out. `state` stays `canceled`, the badge is "Ended". "This was canceled" is for what somebody called off.
  - **Too small for a card:** the badge is "Reserved · Payment needed", as for anything paid in person, and the notice of the yes speaks of cash, not of a hold.
  - **Money on its way back:** `badge.line` is "Your money is being given back." until the bank says that it is there.
  - **A block** also ends a sale without a card, and a reservation of a helper. Nothing of it says that it was a block.
  - **"Pay $85 and book", begun and left:** fifteen minutes past the end the helper is free again, unless the money is held by then.
  - **After a hold has ended** the seller's "Mark it done" works. The buyer's doesn't: they may have meant the card.
  - **`deal_reserve` off in the middle of a sale:** what was begun goes on to its end, and "I have it" still waits for the agreed hour.
- **December 25, 2026, once Pantopus has said yes for a helper** and nothing else fits, `none.title` of the search is "Nothing else fits yet." Under it write "You hear of new jobs at most once a day, and only when something new fits.": a yes is told at once, so "at most one notification a day" isn't true there.
- **December 25, 2026, a reservation says more, and says it at once** (section 4, drawings 81A and 81B). Three things are new, and nothing was renamed:
  - `GET /api/gigs/{g}/compare` has `reservation.why`, "Alex confirmed every requirement. It’s the lowest total of the two bids that fit. …", or `null`. Draw it closed, as "Why I chose this one", under what the reservation says. It is the reason Pantopus had when it chose, kept with the choice: it doesn't change when bids come or go later. Only the person whose instruction it was reads it. The same words are in `card.why` of that bid, as they are for a bid that is recommended.
  - `GET /api/gigs/{g}/my-bid` has `reservation.rows`, `[{ label: "When", value: "Sat, Jan 2 · 10–11 AM" }, { label: "You’d receive", value: "$72.25" }]`, and `reservation.you_receive_cents`. Draw `rows` as they come. It is what is left of the bid after the helper's fee, as in the preview of the bid.
  - **The task's room hears of a reservation:** `gig:bid-update` comes when one begins, ends, is released, and when the poster begins to pay or gives the payment up. A page that reads itself again on that event needs nothing more.
- **December 25, 2026, too small for a card.** A sale whose fee would leave its seller nothing ($2.63 or less when a person sells) isn't paid by card. `checkout.state` is `not_payable`, `reservation.pay` is `null`, and `reservation.line` says it to each side: "It’s too small to pay by card. Agree with the seller on cash or another way." `POST /api/payments/intent` answers `409 TOO_SMALL_FOR_CARD`. The buyer isn't told why. Nothing new to draw.
- **December 25, 2026, after a hold has ended** (`now.state` is `hold_ended`) the buyer has `reservation.pay`, to hold it on their card again, and `reservation.cancel`, "Release reservation". Draw both, as before the first hold. The seller has what they have without a card held: "Mark it done" and "Withdraw acceptance".
- **December 25, 2026, with the Marketplace off** no accepted offer is given an end, asked about or ended. A card that was held before it went off is still let go in time.
- **December 25, 2026, from a second look at the website:**
  - `reservation.state` has a third value, `checking`: the bank hasn't answered yet, or nobody can say. `pay`, `cancel` and `what_happens` are `null` then, and the lines say neither "held" nor "not paid". `held` means that the card is held, and nothing else.
  - A seller reads "Not paid yet. Their card is held, … Don’t hand it over until this page says Paid." in `view.payment.line` and in `reservation.line`.
  - `POST /api/payments/intent` answers `409 OFFER_NOT_OPEN` with a sentence for the buyer when the offer isn't accepted, or ended meanwhile. Read the offer again. What the seller pays in fees is in none of the buyer's answers any more: no `amount_platform_fee`, `amount_to_payee`, `amount_processing_fee`, `fee_pct` or `metadata.fee_rate`.
  - `deal` on `GET /api/gigs/{id}/compare` has `chosen_level` beside `level`.
  - **Pause all:** each promise is a card of its own with `link` and `button` ("See the sale", "See the purchase", "Pay or release", "See the task", "See the pickup"). There is no limit of six any more: the list scrolls.
- **December 25, 2026, once somebody is booked:** `GET /api/gigs/{id}/compare` has `booked: { bid_id, badge, title: "You booked Jamie", line: "Sat, Jan 2 · 9–10 AM, $80", link, button: "See the booking" }`, or `null`. Draw it where the recommendation stood. `empty` is `null` then, and for a closed task it says that it is closed.
- **December 25, 2026, private reasons for canceling** ([the founder's review](./17-founder-review.md), 2.4). Beside `cancel.reasons` stands `cancel.private_reasons`, `null` when no reason is asked:
  `{ line: "Only Pantopus sees this.", choices: [{ key, label, safety }] }`. Show `line` above these choices, before anything is chosen. A choice goes into the same `reason` of `POST …/let-go`.
  - `safety` is `null`, or for "Safety concern" `{ line: "In danger? Call 911.", block: "Block Maya", report: "Report Maya" }`: the two pages for blocking and reporting that exist already.
  - Without a reason, with a private one and after a block, the other side reads the same to the letter, on the page, in the notice and in the offer's fields: "This was canceled." Never write "Maya canceled" yourself.
  - An emergency or a safety concern never counts as late. Who looks at a problem at Pantopus reads the private reason; no answer, notice or log has it.
  - **Tasks:** `GET /api/gigs/{id}/stop-preview` has `reasons` and `private_reasons` in the same form. There "I’d rather not say" has `key: null`: send no reason, because an installed app refuses one it doesn't know. `cancellation_reason` is only for the two people of the task, and `null` when it was private. **The late fee of a task stays what its policy says, whatever the reason** (until section 11.2 is switched on).
  - **Private matches** ask for no reason at all.
- **December 25, 2026, an accepted offer without money** ([the founder's review](./17-founder-review.md), 1.5, drawing 83A). It keeps the item for a week or until a day after the agreed time, whichever is first (`until`). For the buyer `reservation.pay` is the one step that is missing, or `null` when a card is held or there is nothing to pay: `{ title: "Reserved · Payment needed", line: "Hold it on your card before tomorrow at 1 PM.", button: "Hold $230 on my card", note, other: { label: "Other ways to pay", line } }`. `other` is a quiet row that opens its line. `cancel.label` is "Release reservation" while nothing is held.
  - The seller reads "Not paid yet. Don’t set off before this page says Card held.", and "Don’t get it ready before …" when the buyer comes to them.
  - With a card held, `now` has `you_receive_cents` for the seller, and `line` says "You receive $216 when they confirm that they have it."
- **December 25, 2026, reserving is Pantopus's alone** ([the founder's review](./17-founder-review.md), 1.4). `bids[].reserve` is always `null`, and `POST …/reserve` answers `409 RESERVE_BY_PANTOPUS`: "Only Pantopus reserves now, when it picks for you. Book them instead." The reservation itself stays, with other words, for a poster who chose **"Handle everything"**: section 4 is written anew. Switch `deal_auto_reserve`, off; it needs `deal_reserve`.
- **December 25, 2026, three levels, one of them chosen** ([the founder's review](./17-founder-review.md), 1.3), for every role and in every preview:
  - `levels[]` has a third entry, `handle`, and each has `chosen`: exactly one is `true`. Draw one list from it, without a switch beside it. `also` is a second line under the chosen one ("I also negotiate, starting at $45 an hour."), or null.
  - Send `level: "handle"`. For a helper `auto: { most_jobs }` is 1 when it isn't sent. For a seller `auto: { from_cents }` has to be said: without it there is a problem on the field `auto`, with the least amount in its line.
  - With `handle` it negotiates only when a first offer is sent (`target_cents_per_hour`, `target_cents`). Never fill one in for that level.
  - A page and a row have `chosen_level`. `level` and `terms.auto` stay what they were, and an app that still sends a level with `auto` beside it means `handle`.
  - A buyer has two entries, and a private match has one. **A level whose switch is off isn't in the list,** so nothing gray says "not available right now". It is there, with `offered: false` and why, only for somebody who had chosen it before it was switched off. Any other gray level has a reason that somebody can do something about.
  - The rows are called "Handle everything" (a helper's) and "Automatically accept one offer" (a seller's) now; they were "Say yes for me".
- **December 25, 2026, at the door** ([the founder's review](./17-founder-review.md), 1.2). Without an agreed hour the seller is asked "Do you still have it?" from the first minute, for "I didn’t take it", a cancellation and a block alike. New fields: `now.cancel.asks_seller`; `now.problem.warning`, the bold line above the choices; `has_it.yes_line` and `has_it.no_line`, one under each answer; `note` and `way_out` while `checking`; `reservation.before_hold`, read before the card is held. New state: `hold_ended`. The seller's bold line is "Don’t hand it over until this page says Paid.", and "Confirmed" is no word for a state any more. A seller who cancels because it was sold or is broken doesn't find it on sale again.
- **December 25, 2026, four more from building it on the website.** "Accept" in a discussion has `terms_key` beside `offer_id`: send it with the yes. A buyer reads refusals in their own words: "We couldn’t check your card. Nothing was charged. Try again in a moment." (`503 PAYMENT_CHECK_FAILED`, the middle sentence only when it is certain), "Your payment is still going through. We’ll let you know how it ends." (`409 PAYMENT_PENDING`) and "Your card payment hasn’t gone through, so this isn’t paid yet." (`409 PAYMENT_NOT_READY`). The seller reads "The buyer says something is wrong" only when the buyer said so, else "We’re looking at it".
- **December 25, 2026, four sentences from drawing it.** With "Handle everything" on, the two levels' own lines no longer say that the helper sends every bid: read them again from each preview. "What you do and bring" reads "Nothing yet" when it is empty. The helper's own bid has `by_line`, "Pantopus, for you", beside `by_pantopus`; both go once they rewrite it. The buyer's "What the seller sees" has their name, as the seller reads it.
Anything that changes after December 25, 2026 is listed here with its date and reason. Fields are added, not renamed.

- **December 25, 2026, the handover of an item (section 5.1 is new).** A reservation with a held card has `now`: draw from it, and from nothing else, whenever it is there. Either side can cancel, after thirty minutes with a reason, and from the handover time on the seller is asked whether they still have it. The seller has "They have it and haven’t confirmed", the buyer "Something is wrong" and a code for a door without a connection, and both a way out of "Checking payment". With `now` the older `cancel` has its label, or is `null`, and `lead` reads "You can cancel until you confirm that you have it".

## 1. In short

- **A helper may let Pantopus say yes to jobs.** They name how many. Each yes is an ordinary bid that waits: the poster still picks and pays. Nobody is charged by it.
- **A poster may reserve one offer for two hours before paying.** Nobody else can be booked meanwhile, the helper knows not to set off, and both see the same end.
- **A buyer may let go of an item that is held for them,** for free, until something was charged. Until now only the seller could end it.
- **Nothing here touches a card.** A hold or a charge without the owner's tap (the design's 5C and 5D) isn't built and has no switch.
- Rules decide, never a model. What is in doubt stays a match for the helper to answer.
- **Never shown to the other side:** the minimum, the travel numbers, how many jobs were allowed, and that a job was passed over.

## 2. The switches

| Switch | Opens | Needs |
|---|---|---|
| `deal_auto_work` | "Handle everything" on a helper's search | `gig_scope`, `deal_agent`, `taken_care_of`; sending settled bids also needs `deal_negotiation` |

| `deal_reserve` | Reserving an offer on a task; `reservation` and "Cancel for free" on an item that is held | `gig_scope`; for items `deal_items` and the Marketplace |

`deal_auto_work` off: `automatic.offered` is `false` (don't draw the row), and a permission that was given is taken back and its owner told. On again: it has to be given again; nothing that came meanwhile is answered.
`deal_reserve` off: every field and address below is gone, booking is today's, and what was reserved simply runs out. Both are still told.

## 3. "Handle everything" for a helper's search

**Since December 29, 2026 the poster and helper each need a verified home and identity for an automatic yes** (the founder; [21](./21-hiring-hold-contract.md), sections 3.1 and 12): `accept.js` and `send_bid_by_rule` both ask it, and without it nothing is said yes to.

The sheet of "Find work for me" (contract 02, section 9, and with "Negotiate for me" contract 05, section 7) has one more choice, from the preview's `automatic`:

```json
"automatic": { "title": "Handle everything", "line": "Say yes to jobs that fit, as many as you choose. The poster still picks and pays.", "offered": true, "why": null, "most": 5 }
```

- It is a switch, off each time the sheet opens for a new permission (decision 56). On, it asks **"How many jobs, at most?"**, 1 to `most`. The term is `auto: { "most_jobs": 2 }`, or `null`. It counts for this one search only: "Repeat this" (contract 10) starts the next one without it, and a weekend plan (`plan`) never has it: `offered` is `false`, with why.
- It works with "Find jobs for me" (yes to posted prices) and with "Negotiate for me" (settled bids too).
- It needs a minimum for an hour, what they do and bring (`covers`, drawn from `covers_options` as in contract 05), and a trip that isn't nothing. What is missing is a problem with its `field` and its line. No payout setup is needed since December 27, 2026 (the founder): a helper adds their bank account once they are picked, and what they earn waits in their wallet until then (`services/payoutSetup.js`). Only when Stripe has refused to pay them out is it a problem, with `code: "payout_refused"` and the line that sends them to support. An older server sends `payout_onboarding_required`, which opens the Wallet.
- **Before the button, the whole of `allowed`, `never`, `others_see` and `ends_line`.** They are the permission. The summary has "Say yes for me · Up to two jobs".

**What it says yes to.** A job at a posted price that leaves the minimum after fee and travel, in the helper's hours, with the time between jobs kept on both sides, asking only for what they said they do, with a day and a length, posted at least five minutes ago, by an adult with a verified home and identity. With "Negotiate for me", also the bid two people settled, five minutes after they did.
**What it never says yes to:** Need now, licensed work, work by the hour or open to offers, a job that repeats, looking after a child, anything asked for in words alone (as tools, a deposit, insurance, special instructions, a number of workers, a vehicle, stairs, things to buy, a second address, or in a description that asks for something or is longer than 240 characters), something that starts within three hours, a poster it has said yes to before, and for a week a poster who asked for less than the minimum.

**What the helper sees of it**

- The deal's page has `yeses[]`, newest first: `{ gig_id, bid_id, title, line: "$60 · Saturday, January 2, 9–10 AM", state, state_line, link }`. `state` is `waiting` ("They pick by Sat at 11 AM. Nothing is booked yet."), `asked` ("They asked for a change. Answer them yourself.") or `booked`. It stands above the matches, under **"I said yes to"**, also while the search is paused or over. A row opens the task, where today's "Withdraw" takes the yes back, free, until the poster picks.
- Its `line`: "I said yes to one job. The poster picks." Its `promise`: "I say yes only inside what you allowed. The poster picks and pays."
- A notice for each: "I said yes to a $60 job" · "Rake leaves, Saturday, January 2, 9–10 AM. Maya still picks and pays. You can withdraw it until then."; for a settled bid "I sent your $75 bid". A receipt on Taken care of: "Said yes for you: Rake leaves".
- **Rewritten by the helper** (price, time, answers or message), the bid is theirs: `by_pantopus` and `by_line` are gone, nothing takes it back for them, and it still counts among the jobs they allowed.
- **It can be picked until two hours before the job at the latest,** also when an ordinary answer would wait longer.
- **When the poster changes the task** into one that wouldn't get the yes today (its list, day, length, place, price for the time, or something new in its words), the yes is taken back and the helper hears it: "They changed the task after I said yes. Look at it, and answer it yourself if you want it." The task is among their matches again. That is the only notice they get of the change: at once when its list, day, length or place changed, else within two minutes. A bid sent or rewritten by hand waits, with "The task changed. Check your bid." (contract 02, section 4).
- When its hours are taken by another booking, a yes that still waits is taken back, also in the moment its poster reserves or picks it (`409 BID_CHANGED`: "They can’t make that time any more. Choose someone else."), and both hear it: "I withdrew the offer: Rake leaves" · "That time is taken now, so I can’t keep it." (`deal_took_back`). A yes on a task that went to somebody else is no longer in `yeses`.
- When a booked one is called off by either side, or the switch goes off, it stops: "Automatic acceptance is off", with why. `terms.auto` is `null` again.

**What the poster sees.** The same offer as from anyone, and who wrote it: `by_pantopus: true` on the bid in `GET /api/gigs/{id}/bids` and Compare bids, there also `by_line: "Pantopus, for Alex"`. Draw it under the name. Everything else about picking and paying is today's.

## 4. Reserving one helper, by Pantopus

**Only for a poster who chose "Handle everything"** (`level: "handle"`, switch `deal_auto_reserve`). A person books instead, so that nobody ties up a helper for two hours with nothing held.

**On the sheet,** `levels[]` has `handle` with `offered: true`. It needs a total: without one there is a problem on `limit_cents`. `allowed` and `never` say all of it. `terms.auto` is `{ reserve: true }`.

**What it does:**

- When "Compare until" has come, or sooner when the best bid would run out, it reserves the bid it would recommend for two hours. Only one that confirms everything the task asks for, inside the total.
- Between 8 AM and 7 PM by the poster's clock. An end outside these hours means 8 AM, if the bid still has two hours then; else it asks.
- One at a time, never the same bid twice. After two that ran out unpaid, or when the poster released one, it stops and asks. Allowed again, or changed, it counts from there; one that is reserved at that moment still counts.
- **It never pays, holds or books.** The poster's own tap does.
- It stops and says why when the task changed, the switch went off, or no bid fits. `terms.auto` is `null` again.

**The poster reads:** "I reserved Alex until 2:30 PM" · "Rake leaves. Pay $85 to book. Releasing it is free." as a notice, in the row of Taken care of, and on Compare bids (`GET /api/gigs/{id}/compare`):

- `reservation`: `title` "I reserved Alex until 2:30 PM", `lead` "Pay $85 to book.", `line` "Nothing is held on your card.", `rows`, `what_happens` (`title` "What happens at 2:30 PM", `line` "Alex is free again, and nothing is charged. …"), `pay` ("Pay $85 and book"), `cancel` ("Release reservation") and `others_see` ("What Alex sees": the helper's own two sentences, word for word) and `why` (why Pantopus chose this one, or `null`). It stands above the list; there is no recommendation while it is there. Each other bid's `review.why` says "I reserved Alex for you until 2:30 PM. Release that reservation first."
- **`ended_reservation: { title, line } | null`** (December 26, 2026), beside `reservation`, for whoever missed the notice: "Your time for Alex ran out" · "Nothing was charged. Their offer is open until Friday at 10 AM." It stands for a day, or until the next one is reserved or the payment for somebody begins, and never for something the poster ended themself. Draw it as an ordinary card at the top.
- **"Pay $85 and book" is today's checkout** (`accept`, the payment sheet, `finalize-accept`). While it is open, `state` is `paying` and `cancel` is `null`. Left without paying, it is reserved as before until the same end.
- "Release reservation": `POST …/reserve/cancel`.
- **Its receipt,** also once it is over: `GET …/bids/{b}/reservation` answers `receipt: { state: "reserved" | "paying" | "booked" | "ended", rows: [{ label, value }] }`. For the poster alone.

**The helper reads:** `GET /api/gigs/{g}/my-bid` has `reservation: { state, until, title: "Pantopus reserved you for Maya until 2:30 PM", line: "Maya hasn’t paid yet. You can take other work: withdrawing is free.", rows, you_receive_cents }`, or `null`. Beside it `ended_reservation: { title, line } | null`, for a day after it ended while their own offer still waits: "You’re free again" · "Maya didn’t book in time: Leaf cleanup. Your offer still stands." The notices say the same. **Nothing on their screen may say or look like "booked",** and never "Maya reserved you": Maya may not have seen it.

It also ends when the offer or the task changes: whoever counted on it is told, and looks again.

## 5. An item that is held for a buyer

An accepted offer already keeps an item for a week (contract 07). With the switch, both sides' offers in `GET /api/listings/{id}/offers` have `reservation`, or `null`:

- **The buyer:** `title` "Standing desk · $230 reserved", `lead` "Cancel free until Friday, January 1 at 11 AM", `line` "Nothing is held on your card.", `what_happens`, `cancel`, `others_see`. With their card held: "$230 is held on your card. You haven’t been charged.", and what happens next is their own "I have it. Pay $230" (contract 07, section 5.1).
- **The seller:** `title` "Reserved for Jamie until Friday, January 1 at 11 AM", `line` "Not paid yet. Wait for confirmation before preparing or leaving." or "Buyer’s card held. Ask them to confirm before you hand it over."
- **"Cancel for free":** `POST /api/listings/{l}/offers/{o}/let-go`, for either side. The item is on sale again, a hold on the card goes, and the other one hears it. `409 ALREADY_CHARGED` once the card was charged, or is being charged. Without a held card nobody is asked why; with one, section 5.1.
- **A buyer's yes to a counter-offer over their own limit** for such a thing answers `409 OVER_LIMIT` with `limit_cents` and `total_cents`: "That’s $240, over the $230 you said you’d pay." Ask once more; the second yes sends `over_limit: true`.

### 5.1 Handing it over, with the card held

By [the approved rules](./13-spending-rules.md), sections 6 to 9, for a card held by hand. `reservation.now` in `GET /api/listings/{id}/offers` is there for both while a card is held for the offer, and for two days after it ended; `null` otherwise. Every sentence comes from the server.

**The handover time** begins half an hour before the agreed hour, one moment for everything: the buyer's confirmation, the code, "They have it" and "Something is wrong". When no time was agreed it is there with the hold.

| `state` | The buyer reads | The seller reads |
|---|---|---|
| `held` | "$230 is held on your card" · "You’re charged when you confirm that you have it, never because time passed." After "They have it": "The seller says you have it" | "$230 is held on Jamie’s card" · "You’re paid when they confirm that they have it." After it: "Waiting for Jamie to confirm" |
| `asked` | "We asked Maya whether they still have it" · "The hold on your card goes as soon as they say yes, and by tomorrow at 4 PM if they say nothing. If you do have it, confirm instead." | "Do you still have it?" · "Jamie canceled. “I found another one.” If you do, we release the hold on their card now." |
| `problem` | "We’re looking at it" · "Your card stays held and isn’t charged meanwhile. If it’s solved, you can still confirm." After the charge: "You paid $230. The seller’s money waits until somebody at Pantopus has looked at it." | "The buyer says something is wrong", "Jamie hasn’t answered" or "We’re looking at it" · "You haven’t been paid. We’re looking at it. If you still have it, don’t hand it over." |
| `checking` | "Checking payment" · "Don’t leave with it yet." · `note`: "This page changes by itself as soon as we know." · `way_out`, above the button: "You’re going home without it? Tell us." | "Checking payment" · "Don’t hand it over yet." · the same `note` · "You’re going home with it? Tell us." |
| `hold_ended` | "It wasn’t paid. The hold has ended." · "Your card wasn’t charged. It’s still reserved for you until Friday at 3 PM: hold it on your card again if you want it." | The same title · bold "Don’t hand it over." · "Jamie can hold it on their card again. You’ll see it here." |
| `paid` | "Paid $230" | "Paid $230" · "You can hand it over." |
| `canceled` | "This was canceled", or "The time is over" when nobody called it off · "We’re releasing the hold on your card." then "We’ve released your card hold. Your bank may take a few days to show it." | "This was canceled" · "Don’t hand it over." The reason stands before it, when there is one. After the seller's own reason: "It’s marked as sold." or "It’s off sale until you put it back.", for as long as the listing is that |

A button that is `null` isn't drawn. One with `enabled: false` is drawn quietly with its `why`. "Paid" and "Your card isn’t charged" are only said once Stripe has said so. The seller also hears "Paid $230" as a notice.

**The buyer:**

- **The main way is their own confirmation** (contract 07, section 5.1). `checkout.confirm` now has `title` "Have you received and looked at it?", `yes` "Confirm receipt and pay $230", `opens_at`, `enabled` and `checks`: `[{ key, label }]`, two that are always there and up to two that the seller confirmed for what this buyer needed. The button works once it is `enabled` and each is ticked. The ticks aren't sent.
- **`now.cancel`**: `{ label, free_until, asks_seller, line, reasons, late_line }`. `line` says what happens to the hold, and with `asks_seller: true` all three answers of the seller: show it before the tap. `reasons` is a list of `{ key, label }` to choose one from, and `null` only in the first thirty minutes while an agreed hour is still ahead: nobody has set off then. `late_line` is `null` for a card held by hand. Send `{ "reason": "found_another" }` to `let-go`, which answers `{ offer, asked, problem }`. Before the handover time the hold is let go at once. After it, `asked: true`: the seller is asked first. Without an agreed time that is from the first minute: the buyer may be at the door already. `problem: true`: the seller had said that they have it, and somebody looks.
- **`now.problem`**: "Something is wrong", with `warning` in bold above the `choices` (null after the charge), and `has_it`, a question with two answers and a line for each: draw `yes_line` or `no_line` under the chosen one. `POST …/problem` with `{ "what": "missing", "has_it": true }` answers `{ offer, asked, problem }`. They have it: nothing is charged, and a person at Pantopus looks. They didn't take it: the seller is asked whether they still have it, and it is no late cancellation. It is there for 48 hours after the charge too; the seller's money waits then.
- **`now.code`**: behind "No connection at the door? Use a code". `fetch: true`: get it as soon as there is a hold, with `POST …/code` and `{ total_cents, terms_key }` from `checkout.confirm`. It answers `{ code, show_from, total_cents, warning }`. Keep it on the device and hidden, and show it only from `show_from` on, without asking the server. Show the warning above the digits, always. It belongs in no log, notice, message or picture of the app switcher. Get it again whenever `terms_key` changed or a charge didn't go through: it is another one then.
- **`now.dont_have`**, only while `checking`: "I don’t have it", for a buyer who goes home without it. `POST …/dont-have`: a person looks.

**The seller:**

- **`now.warning`** in bold, all the time: "Don’t hand it over until this page says Paid."
- **`now.still_have`**: "Yes, I still have it" when the buyer canceled, and "I still have it" while `checking`. `POST …/still-have`. In the first case the hold goes at once. In the second nobody pays for it: a charge that turns out to have gone through is given back in full, and it is on sale again.
- **`now.handed_over`**: `{ label, done, enabled, why, title, body, yes, no }`: "They have it and haven’t confirmed", or "No, they have it" when the buyer canceled. `POST …/handed-over` answers `{ offer, problem }`. It charges nothing. The buyer is asked to confirm; to one who canceled it is a no, and a person looks. "Done" in an older app says the same.
- **`now.code`**: the small way beside it. `POST …/code/confirm` with `{ "code": "123456" }` answers `{ offer, payment }` as a confirmation does.
- **`now.cancel`** with the seller's reasons. They can cancel until it is paid, at any hour: the hold goes at once.

A buyer who confirmed and whose charge didn't go through has said that they have it: canceling is no longer there for them, and a person looks if they try.

**While `checking`** nothing starts a payment: whatever else is tapped is refused, and the server asks Stripe again by itself. Read the page again every few seconds.

**Without anybody:** after the agreed time both are asked once. The hold is let go a day after it, or a day after the seller was asked and said nothing; nothing is charged, and both read the same. Without an agreed time the hold stays until an hour before the bank ends it. When the seller says that they have it, or something is wrong, it also stays that long, for whoever looks at it. It is never charged because it is about to end. A buyer who doesn't answer "They have it" for a day: a person looks.

**A block between the two** releases the hold like a cancellation, with the same question to the seller from the handover time on. Without a card the sale ends at once. Both read only "This was canceled." A buyer whose card is held can still confirm.

| Status | `code` | `error`, shown as it is |
|---|---|---|
| 409 | `REASON_NEEDED` | Say why you’re canceling. Read the page again: it has the list now |
| 409 | `CANCELED` | This purchase was canceled. We’re letting go of the hold on your card. (For the seller: Canceled. Don’t hand it over.) |
| 409 | `PAYMENT_PENDING` | It’s being paid already. (For the seller: It’s being paid right now. Don’t hand it over until you see that it’s paid.) |
| 409 | `SALE_DONE`, `ALREADY_CHARGED`, `OFFER_OVER`, `NOTHING_ASKED` | As written: read the page again |
| 409 | `TOO_EARLY` | That’s possible from Saturday at 3:30 PM. With `from` |
| 409 | `TOO_LATE` | It’s more than two days since this was paid. Contact support about it. |
| 409 | `CODE_WRONG` | That isn’t the code. 3 tries are left. With `left` |
| 409 | `CODE_LOCKED` | Too many wrong codes. The buyer can still confirm on their own phone. |
| 409 | `CODE_CLOSED` | There’s no code for this right now. Ask the buyer to open it again, or to confirm on their own phone. |
| 409 | `PROBLEM_OPEN`, `OFFER_OUTDATED`, `CONFIRM_TOTAL`, `PAYMENT_NOT_READY` | As written |
| 503 | `TRY_AGAIN`, `PAYMENT_CHECK_FAILED` | As written; nothing has happened |

Being second is no failure: show the sentence in the page's own place, not as an error, and read the page again.

**Nobody confirms for the buyer:** no app has a button, a setting or a message that does, neither for the seller nor for the AI.

**A new time** the two agree on by themselves: section 11.1. After the agreed hour the person who looks can set one that both told them.

### 5.2 The person who looks

For admins only, a page of its own at `/app/admin/handovers`; `?offer=…` opens one (the email links there). The pattern is `/app/admin/refunds`.

- **The list:** `GET /api/admin/payment-ops/item-problems` answers `{ problems }`, those nobody has begun first, by their deadline. `?offer={id}` answers that one, also when it is settled.
- **One row:** `title`, `amount_text`, `buyer` and `seller` (`{ id, name }`), `said` (`{ by, text, has_it, at }`), `seller_says_they_have_it_at`, `agreed_text`, `state` (`held`, `charged`, `checking`, `over`), `hold_ends_at`, `begin_by`, `begun_at`, `begun_by`, `overdue`, `solved`, `can`, and `log`: `[{ text, for, note, at, by }]`. What the two wrote to each other isn't there.
- **What can be done:** `POST …/item-problems/{offer}` with `{ what, note?, starts_at?, ends_at?, request_id? }` answers `{ problem }`, the row as it is then. Draw only what `can` has:

| `what` | Button | What it does |
|---|---|---|
| `begin` | I’m looking at it | Both hear it. Any other step begins it too |
| `ask` | Ask the buyer once more | They are asked to confirm. Only they can |
| `new_time` | Set a new time | For a time that both told you, with a note. It has to end a day before the bank ends the hold. The handover starts anew with it |
| `let_go` | Let the hold go | With a note. Nothing is charged, and the item is on sale again |
| `give_back` | Give the money back | After the charge, with a note. All of it. `refund: "pending"` in the answer: it isn't through yet, tap it again later. Send the same `request_id` |
| `settle` | It’s settled | With a note. Held: it goes on as before. Charged: the sale stands, and the seller's money goes on |

- **There is no button that charges a card**, and no address for one.
- **Deadlines:** somebody has to begin within 24 hours, at the latest 12 hours before the bank ends the hold, and never in less than two. The admins get an email at once, another when half of the time is over and nobody has begun, and a last one when it is overdue, with an operations alert.
- **Refusals**, shown as they are: `NO_PROBLEM`, `SALE_OVER`, `PAYMENT_PENDING`, `NO_CARD`, `NOTE_NEEDED`, `TIME_INVALID` (with `until`).

**Before `deal_reserve` goes on for items,** this page has to be on the website, and somebody has to have agreed to look every day.

## 6. "Pause all"

`GET /api/ai/taken-care-of/pause-preview` has one more card for each thing that stays: "Alex stays reserved until 2:30 PM" · "One agreement needs attention" · "Your sofa is promised to a buyer" · "Standing desk stays reserved for you until …" · "Your yes to Leaf cleanup stays". Under each: "Pausing doesn’t cancel it. Open it to …" with what can be done there. While a reservation is being paid it has no time: "You’ve begun to pay Alex". Each has a `link` to where it can be ended by hand, or `null`. `tone: "warn"` marks what somebody else is counting on. **Pausing stops new steps and never lets go of any of these.**

## 7. Rows, notices, links

- **Taken care of:** no new kind of row. The search's row has the line above and the same controls.
- **Notifications:** `deal_said_yes` and `deal_auto_off`, as every standing task's. The poster's are today's (`bid_received`, `first_bid_received`).
- **`bid_reserved`:** "Maya reserved you until 2:30 PM", "You reserved Alex until 2:30 PM", and when it ends "You’re free again" or "Your time for Alex ran out". A notice can be missed: the page always has the end.
- **Needs you:** `bid_reserved`, at the top: "Pay to book Alex: Leaf cleanup", "Reserved until 2:30 PM".
- **Links:** `pantopus://gigs/{id}` for a yes and for a helper who is reserved, `pantopus://gigs/{id}/bids` for the poster, `pantopus://deals/{id}` for the search.

## 8. Screens to draw

Drawn in [15-promise-screens.html](./15-promise-screens.html): 1 is 52, 2 is 53, 3 is 54, 4 is 54 to 56, 5 is 57, 6 is 58, 7 is 63, and around 8 are 59 to 62. Where each lives on the website and what a wide window shows is on 64.

1. The sheet with "Handle everything" on: how many jobs, and the two lists before the button.
2. The search's page with yeses that wait, one that is booked, and the matches under them.
3. "Pantopus, for Alex" on a bid in the list and in Compare bids.
4. Compare bids with "Reserve", and the same page while one is reserved, with its end and what happens then.
5. The helper's own offer while they are reserved: until when, and "Wait for confirmation".
6. The buyer's listing page while the item is held for them: 06B's place, with "Cancel for free" and "I have it. Pay $230".
7. "Pause automatic work?" with what stays.
8. The handover, for each side: the buyer's confirmation with what to look at, "Something is wrong", the code; the seller's "Do you still have it?" with its two answers, "They have it and haven’t confirmed", the code's field, and the bold line. "Checking payment" with its way out, "Paid" and "This was canceled" for both.
9. For admins on the website: the list of problems, one of them with its log, and what can be done (section 5.2). The drawings of [13-spending-design.html](./13-spending-design.html) show them.

10. The two sheets, the card list, the hours, the exact words before the proof, "One automatic hold allowed" on the search's page, and the receipt (section 10).

## 9. What can be built now

Sections 3 to 7 and 11, each behind its switch, and section 10 behind a switch of its own. Not on the server, and without a switch or an address: a hold for hiring (5D).

## 10. One automatic hold

**The third level.** For whoever has the switch a buyer's sheet has "Handle everything" with `then: { kind: "hold_permission", line }`. Choosing it saves the search as one of the two others, and nothing is allowed by that. The app then opens the permission's own page. `chosen_level` on the search's page is `handle` while a permission stands. Everybody else has two levels, and no gray third one.

The rules are in [13](./13-spending-rules.md); this is what the apps read and send. Switch `deal_auto_hold`, off; for everybody, our own people or a list. Without it every address here answers `404`, and no page has `permission`.

### 10.1 On the page of a search

`GET /api/ai/deals/:id`, a buyer's, has `permission`, or not at all:

```json
{ "state": "hold", "title": "One automatic hold allowed", "line": "Up to $250 on your Visa ending in 4242, until Tuesday at 6 PM. Pausing or changing this search ends it.",
  "open": { "method": "GET", "path": "/api/ai/deals/…/hold-permission" },
  "take_back": { "label": "Take this back", "method": "DELETE", "path": "…", "confirm": { "title": "Take this back?", "body": "…", "yes": "Take it back", "no": "Keep it" } } }
```

- `state`: `none` (nothing is allowed: `title` "Reserve one match for me" opens the sheets, `take_back` is null), `reserve` (it may agree on one, and asks before any hold) or `hold`.
- It is gone once a card is held or the buyer was asked, and when the search is paused, changed or over: each of these ends the permission for good.
- **What it sent and nobody has said yes to goes with it, in the same step:** withdrawn. That is so for a stop, a pause, "Pause all", a change and "Take this back". For a permission that ran out and for a switch that goes off it is done within two minutes, and until then the database refuses a seller's yes to it. An offer that they made by hand stays, and so does one whose card is held. The seller reads "Withdrawn", and never why.
- **A yes that no card is held for yet:** only the buyer's own ending cancels it: "Take this back", "Stop looking" and deleting the search. The seller reads "Canceled: …". (Only where Pantopus was to hold the card. With "Ask me before any hold", or while the buyer pays it by hand, the yes stands, and the question before says so. While the bank is being asked, it goes as soon as that has answered, and the question says that.) After a pause, a change and whatever Pantopus ends, the yes stands (drawing 83B), nothing is held by itself, and the buyer is asked once: "Maya said yes: Standing desk" · "Your search is over, paused or changed. So $230 isn’t held on your card. Maya keeps it for you: reserve it yourself before Tuesday at 6 PM, or release it if you don’t want it." That is the time its page names: the agreed one while it is ahead, else the end of the reservation. On its page `reservation.pay` and `reservation.cancel` are the two buttons. The search's own page keeps the way there: `offers` holds their own offers also while it is paused, and once it is over those that are still open. A seller's yes that comes a moment too late answers `409 OFFER_OVER`, "This offer isn’t open any more."
- `promise` then reads "I agree only to what you allowed."

### 10.2 The two sheets

`GET /api/ai/deals/:id/hold-permission` answers both, in the server's words:

| Field | What it is |
|---|---|
| `blocked` | `{ code, line }` when this search can't have one, else null: `NOT_NEGOTIATING`, `KIND_MISSING`, `LIMIT_MISSING`, `REPEATS` (a search that a repeating one started), `AGREED`, `SEARCH_PAUSED`, `SEARCH_OVER`. Show the line instead of the buttons |
| `chosen` | Always `ask`. **Nothing is chosen for them, each time it opens** |
| `reserve` | 07A: `title`, `rows` of `{ label, value }`, `option` and `note` of `{ title, line }`, `footer`, `next` and `ask` for the two buttons |
| `hold.cards` | `{ id, label, can, why, line }`. One with `can: false` is shown, can't be chosen, and says `why`. `line` belongs under the chosen card: from when it can reserve |
| `hold.blocked` | `{ code, line }` when no hold can be allowed now, else null: `RESTING` until a day that the line names. The buttons for the hold are off then, and reserving without one is not |
| `hold.no_card` | A line when there is no credit card, or the line of `hold.blocked`, else null |
| `hold.per_purchase`, `hold.month` | `{ cents, most_cents, text }`: they can choose less, never more |
| `hold.used` | What they paid or have held by card this month, by hand too. `line`: a sentence when less is left than one purchase may cost, else null. Draw it above the buttons |
| `hold.hours` | `week` and `weekend` of `{ from, to, text }`, `widest`, and the texts of the hours' sheet. In steps of a quarter of an hour, an hour at least. **"Any time", hours past midnight and changing them later: [20](./20-hold-hours-contract.md)** |
| `given` | The permission that stands, as on the page, with `text`: the words they allowed. Else null |
| `hold.option`, `notes`, `allow`, `ask`, `text_version` | 07B's words |

**The exact words come before the proof:** `POST …/hold-permission/preview` with the body below answers `{ text, text_key, text_version, button, line }` (`line`: what is left of the month they chose, or null). Show `text` in full, then ask who they are, and send `text_key` back with the yes: what is kept is what they read.

### 10.3 Allowing it

`POST /api/ai/deals/:id/hold-permission`, with `X-Step-Up` for the purpose `allow_item_hold`, good once:

```json
{ "revision": 3, "reserve": true, "verified_by": "face", "text_key": "…",
  "hold": { "card_id": "…", "per_purchase_cents": 25000, "month_cents": 50000, "text_version": 3,
            "hours": { "week": { "from": "09:00", "to": "19:00" }, "weekend": { "from": "10:00", "to": "20:00" } } } }
```

- `hold: null` is "Ask me before any hold": it may agree on one, and holds nothing.
- `verified_by`: `face`, `fingerprint`, `biometric`, `passcode` or null. **Say what it really was.** `biometric` is "by one of the first two, and the phone doesn't say which"; it counts only with the phone's own key (`device_key`), and the receipt says "By your face or fingerprint". Anything less answers `403 STEP_UP_REQUIRED` with `methods: ["password"]`: they sign in again. `methods` is empty for somebody without a password: show the line.
- A proof that was given for something else (`generic`) doesn't count here.
- `201 { permission }`. Refused in words: `SEARCH_CHANGED`, `HOLD_OPEN`, `PAUSED`, `CARD_NOT_CREDIT`, `CARD_NOT_FOUND`, `HOURS_INVALID`, `OVER_SEARCH`, `MONTH_INVALID`, `MANDATE_OFF`, `RESTING`, `REPEATS`, `TEXT_CHANGED` (read the words again). A new try needs a new proof.
- `DELETE` takes it back at once, also while the switch is off, also while the bank is being asked. What it sent goes with it (10.1).

### 10.4 What happens then

1. Settled terms, or one that fits at no more than they aim for, become an offer in their name. "I sent Maya your $230 offer".
2. The seller says yes, as to any offer. What a seller reads never names a search, a limit or the buyer's hours. That a card is held they read, as in the drawing.
3. The card is held, usually within seconds. Both hear it. From there on everything is as for a card held by hand: section 5.1, with the same buttons and the same thirty minutes. What is different: `reservation.now.cancel.late_line` is set for whoever cancels late. Show it before the tap.
4. Outside the hours: "I can reserve it from 9 AM, in your hours. Nothing is held yet. You can also reserve it yourself."
5. An offer that the buyer made or changed by hand never leads to an automatic hold, also when the search would have sent the same one: they reserve it themselves, as always.
6. Anything else that isn't certain ends the permission and asks, once: "Your card was declined. So $230 isn’t held on your card. Maya keeps it for you: reserve it yourself before Tuesday at 6 PM, or release it if you don’t want it." The offer stands, and paying by hand is as always. Nothing is said while they pay it by hand, or have.
7. Something that the bank had approved by hand before the hold reaches us only after it: for an hour the month is asked again, longer while Stripe can't say when one was approved, and the hold is let go. What they buy by hand after the hold never does that. They read: "I let go of the hold: Standing desk" · "With what you paid by hand it would pass your monthly cap. So $230 isn’t held on your card any more. …" The seller reads "The card hold has ended: …".
8. When the bank hasn't answered after ten minutes: "I’ve asked your bank to hold $230, and it hasn’t answered yet. You haven’t been charged. I’ll tell you as soon as I know."

While the bank is being asked, `POST /api/payments/intent` for the same item answers `409`: "Your card is being held for this right now. Look again in a moment."

### 10.5 "See permission and receipt"

**The way there** is `receipt` on the buyer's own offer in `GET /api/listings/{id}/offers`:

```json
{ "label": "See permission and receipt", "method": "GET", "path": "/api/ai/hold-receipts/…", "month": { "text": "$410 of $500", "line": "This month, with this one" } }
```

Draw the button and the month's row where it is there, right under "Cancel for free" (06B), and nothing where it is `null` or missing. Asking the address without it would only get a `404`.

`GET /api/ai/hold-receipts/:offerId`, the buyer's own: `title`, `price`, `parts` ("$215 + $15"), `free_until`, `card_until`, `month` (`text` "$410 of $500", or null when nothing is held or was charged), `allowed` (`text`: the words they saw, `given`, `verified`, `card`), `confirmed`: what the seller had confirmed, and `happened`: `{ at, when, text }` in order. `404` for everybody else.

### 10.6 When it was our mistake

A second piece of code compares every automatic hold with its permission, right after it and once an hour. If nobody allowed one, automatic holds stop for everybody at that moment. The buyer reads "Our mistake: …" with what became of their money; the search itself goes on. It comes as a notice about the item, and the permission is gone from the page.

## 11. A new time both agree on, and the late fee of a task

The founder, December 26, 2026. Written before the code, so that the screens can begin; what changes while building stands in "Changes".

### 11.1 A new time for a handover

For a sale whose card is held and whose hour was agreed on, by hand or by Pantopus. Switch: `deal_reserve`, as everything about a handover. **Until the other one says yes, the old time stands.**

`reservation.now` has `time`, for both sides, or `null`: draw nothing then. It is `null` from the handover time on (half an hour before the agreed hour), while the seller is asked, a person looks or a payment is checked, and for a sale without an agreed hour.

```json
"time": {
  "suggest": {
    "label": "Suggest another time", "title": "Suggest another time",
    "line": "Until Maya says yes, Saturday, 4–5 PM stands. It has to be over by Thursday at 4 PM, a day before the bank ends the hold.",
    "from": "2027-01-09T19:30:00.000Z", "until": "2027-01-15T00:00:00.000Z",
    "choices": [{ "starts_at": "…", "ends_at": "…", "label": "Sun · 2–4 PM" }],
    "send": "Suggest it"
  },
  "open": null,
  "note": null
}
```

- **`suggest`** is there while this person can suggest one. `choices` are the seller's own hours, the nearest first, as on the offer form, and only those that are over by `until`; the list can be empty. The form also takes any other hour from `from` to `until`, and **offers nothing later than `until`**.
- For the seller `line` stops after "It has to be over by Thursday at 4 PM." What is said of the bank's hold is the buyer's alone.
- **`open`** is the one suggestion that waits, or `null`. There is never a second one: `suggest` is `null` while it is there.
  - For whoever has to answer: `{ id, mine: false, title: "Jamie suggests another time", when: "Sun · 2–3 PM", line: "Instead of Saturday, 4–5 PM, which stands until you say yes.", starts_at, ends_at, expires_at, yes: "Yes, that works", no: "No, keep Saturday, 4–5 PM", take_back: null }`. Draw it above everything else on the page of the handover. The badge is `approval`, "Ready for approval", for them meanwhile, and stays "Card held" for the other one (18-badge-contract.md).
  - For whoever suggested it: `mine: true`, "You suggested another time", `yes` and `no` are `null`, `take_back: "Take it back"`.
  - `expires_at`: the old handover time begins, or the suggested hour does, whichever is first. Nothing is said when it ends: the old time stands, as the page always said.
- **`note`** says why nothing can be suggested any more: "The time was changed twice. If this one doesn’t work either, write to each other, or cancel." A sale has two changes at most, counted together, and each side can suggest five times.

**`POST /api/listings/{id}/offers/{offer}/time`** answers `{ offer }`; read the offers again after it.

| Body | Who | What it does |
|---|---|---|
| `{ "what": "suggest", "starts_at": "…", "ends_at": "…" }` | either | The other one hears it |
| `{ "what": "yes", "id": "…" }` | the other one | The handover starts anew with that time |
| `{ "what": "no", "id": "…" }` | the other one | The old time stands. Whoever suggested it hears it |
| `{ "what": "take_back", "id": "…" }` | who suggested it | It is gone, and nobody is told |

The same request sent again after a lost answer answers the same, and nobody hears it twice.

**With the yes** the agreed hour is the new one everywhere: the handover time, the questions after it, the day after it on which the hold goes by itself, and `accepted_until`. The price, the way and everything else stay. **The buyer’s code is another one**: `terms_key` changed, so get it again as contract 5.1 says, and never show the old one. A buyer without a connection at that moment has no code for the new time until they were online once.

**What comes first wins, and the suggestion is gone:** a cancellation, a report, "They have it", a yes to pay, a block. A correction by the seller keeps it: `time` is `null` until the buyer has looked at it, and nobody says yes before that (`OFFER_OUTDATED`).

**It never widens what a buyer allowed.** For a card that Pantopus held by itself it is always the buyer’s own tap that suggests the new time or says yes to it, and that tap is the permission.

**Notices:** "Jamie suggests another time" · "Sunday, 2–3 PM for Standing desk, instead of Saturday, 4–5 PM. Until you say yes, the old time stands." Then "New time for Standing desk" · "Sunday, 2–3 PM. Maya said yes." or "The old time stands" · "Maya can’t make Sunday, 2–3 PM. It stays Saturday, 4–5 PM for Standing desk." Their type is `listing_offer_confirm`, which every installed app opens on the listing.

| Status | `code` | `error`, shown as it is |
|---|---|---|
| 400 | `TIME_INVALID` | Choose when it starts and when it ends. / That’s too soon. Choose a later one. / It has to be over by Thursday at 4 PM. With `field`, and `until` |
| 400 | `TIME_SAME` | That’s the time you have already. |
| 409 | `TIME_OPEN` | Maya suggested another time first. Answer that one. (Or, for one’s own: You suggested one already. Take it back first.) |
| 409 | `TIME_GONE` | That suggestion isn’t open any more. / It’s too late to move it here. Write to each other, or cancel. (Read the page again) |
| 409 | `TIME_ENOUGH` | The sentence of `note`: the one above, or "You suggested a time five times. Write to each other instead." |
| 409 | `CANCELED`, `PAYMENT_PENDING`, `SALE_DONE`, `PROBLEM_OPEN`, `PAYMENT_NOT_READY`, `OFFER_OUTDATED` | As in 5.1 |
| 503 | `TRY_AGAIN` | As written; nothing has happened |

**After the agreed time** nobody can move it by themselves: the item may have changed hands. Then it is as before: both are asked, and the person who looks can set a time that both told them.

### 11.2 The late fee of a task

What a task's late cancellation costs its poster is decided in one place, by the policy of the task (5% after an hour, 10% after ten minutes, nothing with "flexible"). Two private reasons change it now, behind a switch of their own: `deal_fee_waiver`, off. Nothing else about the fee changes, and without the switch nothing does.

| Private reason | What happens to the fee |
|---|---|
| Safety concern | It is waived, always |
| Personal or family emergency | It is waived by itself once in 12 months for each person, also when they act for a business. After that it stands, and they can ask us to look at it |
| I’d rather not say | It stands |

Only the poster has such a fee. A helper who leaves a task (`worker_release`) has none, whatever the reason.

**A waived fee is never charged and given back: it isn’t charged.** The hold on the card goes as in any other cancellation.

**Before the tap.** `GET /api/gigs/{id}/stop-preview?action=cancel` is as it was. When a fee would be charged, each entry of `private_reasons.choices` has `fee` now, else `null`:

```json
{ "key": "emergency", "label": "Personal or family emergency", "safety": null,
  "fee": { "waived": false, "line": "The $5 late fee stays. It was waived for you on May 3, and that happens by itself once in 12 months.",
           "ask": { "label": "Ask us to look at it", "line": "The task is canceled right away. Somebody looks at it by Monday at 3 PM and decides whether the $5 fee stays. If it does, it’s charged then. If nobody has by then, there’s no fee." } } }
```

- `waived: true` has `ask: null` and a line such as "The $5 late fee is waived this time. That happens by itself once in 12 months. Alex reads that it was canceled and that no fee comes, not why." Show `line` under the chosen reason, before the button.
- **Then read the preview again for that reason**, `…/stop-preview?action=cancel&reason=emergency`, and send its `terms` with the request, as always. With a waived fee they have `policyFeeCents: 0`, `financialAction` is no longer `fee`, `feeStatus: "not_charged"` and `feeReason: "WAIVED"`. A task that can’t be canceled only because of its fee can be with a waived one: `eligible` is `true` there. `409 STOP_TERMS_CHANGED` means that something changed meanwhile, as before: read it again.
- **To ask us:** the same request as with the fee, with `reason: "emergency"` and `askAboutFee: true` beside it. The task is canceled right away. The answer is `status: "completed"` with `financialStatus: "fee_review"`, `receipt.feeStatus: "open"`, and `feeReview: { state: "open", line: "We’re looking at the $5 fee. Nothing is charged before that, and there’s an answer by Monday at 3 PM.", due_at }`. While it is open `GET /api/gigs/{id}/payment` has `payee_release_status: "unknown"` and a `release_note` for the poster: write that note in the place of the apps' own sentence for `unknown`, and offer no release of the hold. `GET …/stop-requests/{id}` has `feeReview` too, later with `state: "waived"` ("There’s no fee.") or `"charged"` ("The $5 fee was charged.").
- **An installed app** sends the terms it read, with the fee in them. It is waived all the same when the reason says so: the request completes as `released`, `feeStatus: "not_charged"`, which every app knows already.

**What the other side reads.** "This task was cancelled before work started." and, whenever a late cancellation costs nothing, "No cancellation fee comes." It is the same sentence for a hold that had ended and a fee too small to charge, so it says nothing of a reason. While somebody looks, it says nothing of a fee; afterwards they hear what came of it, not why. For them the payment and the task read as canceled all along, and nothing in their answers says that a fee was waived or is looked at. (A second notice comes only when somebody had looked. It says what it means for them, and nothing else.) A colleague who manages the task for a business reads the money as it is, and never why. Nobody but the person themself, and whoever looks, ever sees how often. It counts in no rating and no order.

**Notices** to whoever asked: "There’s no fee: Leaf cleanup" · "We looked at it. Nothing is charged, and the hold on your card goes." or "The $5 fee stands: Leaf cleanup" · "We looked at it. The fee is charged now, and the rest of the hold on your card goes." To the helper: "Leaf cleanup was canceled" · "No cancellation fee comes." or "A cancellation fee of $5 was charged."

**The person who looks** (section 5.2) has a second list on the same page: `GET /api/admin/payment-ops/task-fees` answers `{ fees }`, the earliest deadline first: `{ id, gig_id, title, poster, helper, canceled_by (each { id, name }), fee_text, total_text, said, asked_at, due_at, state, can, waived_before: [{ at, title, by }], log: [{ text, note, at, by }] }`. `state` is `open`, `deciding` (decided, and the bank hasn't answered yet), `waived`, `charged` or `gone` (it stood, but the hold had ended, so nothing was charged). `?request={id}` answers one, also a settled one; the admins' email links to `/app/admin/handovers?fee={id}`. `POST …/task-fees/{id}` with `{ "what": "waive" | "stand", "note": "…" }` answers `{ fee }`; draw "Waive the fee" and "Let it stand" only while `can` has them. A note is always needed (`NOTE_NEEDED`), and what is decided stays (`FEE_DECIDED`). After `due_at` only waiving is left (`FEE_LAPSED`): there is no fee then, as they were told. Who waived it is kept: the rule, a person, or the clock when nobody had looked in time.
