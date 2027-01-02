# Booking a helper by itself: one automatic hold for one task

**For:** the server, the web, iPhone (with iPad and the open Duo) and Android. **Written before the code** on December 27, 2026, and read again that day against everything about tasks that came into `dev` until 6 AM (WangPantopus/amber-lattice-4729#7612). Nothing here is built. **To hand out:** section 15 has a part for the server, the website, iPhone and Android, each with the sections it needs.
**Why now:** the founder decided on December 27, 2026 that hiring isn't left out of automatic holds any more: "drop the no hiring as well" (passed on by the lead). It is built switched off, behind a switch of its own, so that buying things can go on first.
**What it stands on:** [13-spending-rules.md](./13-spending-rules.md) for limits, card, permission and mistakes, as it is since December 27, 2026 without the trial (WangPantopus/amber-lattice-4729#7603); [20-hold-hours-contract.md](./20-hold-hours-contract.md) for the hours; [17-founder-review.md](./17-founder-review.md), 1.4, for the poster's "Handle everything"; [09-commitment-contract.md](./09-commitment-contract.md), sections 4, 10 and 11.2; [Revision 2](./design-revision-2.html), page 21, 5D: "Eligible scheduled fixed-scope work only. Check hold timing, work start, cancellation and completion. Exclude Need now, regulated or variable-scope work until separately approved."

Where this page says nothing, the rule for things in 13 holds. **(proposed)** marks what this page decides itself; section 17 has those that people will feel. The main ones were put to the founder on December 27, 2026, and it is built this way, switched off, unless they say otherwise. 13 ("Hiring is not part of this") and 17, 1.4 ("It never pays, holds or charges") are changed with the server's part.

The people in the examples: Maya has a task, "Leaf cleanup", on Saturday, January 2, between 9 AM and noon. Alex offers it for $85, 10–11 AM, with everything it asks for. Pantopus books on Friday at 4:02 PM, on a Visa.

## 1. In short

- A poster who lets Pantopus "Handle everything" can allow one thing more: **to book the helper too, and hold their card for it, without a tap.** One task, one helper, one hold, once.
- A hold isn't a charge. The money is charged and paid as for every task, with one difference: three days without an answer count as a yes only from a poster who has opened the booking (section 7.4).
- It books **the bid it recommends on the page, or nobody.** When that one can't be booked by itself, it does what it does today: it reserves them for two hours and asks the poster to pay.
- **The helper is never booked for something they haven't read.** Their answer has to be newer than the last change of the task, with the hours, and with nothing left open.
- **Only when both are verified** (the founder, December 27, 2026): whoever hires and whoever is hired have a verified home and a verified identity, or nobody is booked by itself. Section 3.1.
- **For 30 minutes nobody has to do anything:** the poster cancels free, and the helper doesn't have the address yet. **(proposed)**
- Everything is asked in one step in the database, the bank is asked after it, and everything is asked once more before anybody is booked. A stop that comes in between wins.

## 2. The switch and the limits

Keep automatic hiring off until the founder approves launch after verification. Before enabling it for anyone, check that every server and background worker runs the version that enforces these rules or a later compatible version. Drain older workers first. After the first automatic booking, keep that version as the minimum for every rollback. If a repair is needed, stop new bookings and continue protecting existing bookings, addresses and holds with compatible readers and workers.


**`deal_auto_hire`, off.** It needs `open_gigs`, `gig_scope`, `taken_care_of`, `deal_agent`, `deal_reserve` and `deal_auto_reserve`. It doesn't need `deal_auto_hold`: each can be on without the other. (Not as the code is: the guard of `deal_auto_hold`, and every two minutes `take_back_over`, end each permission of whoever doesn't have that switch, whatever it is for. Somebody who may hire and not buy would lose theirs at once. Both have to look at permissions for things only, and hiring's own at tasks only.) Off means what 13, section 14, says: no new hold and no new permission, and who is booked stays booked with every button.

**Decided, the same as for things and in one count with them:**

| Limit | At most | Where it is counted today |
|---|---|---|
| One booking, with every fee | $250 | A poster pays no fee today, so it is the bid (`compare.POSTER_FEE_CENTS`) |
| One person, one calendar month | $500, with everything they pay or have held by card in Pantopus | `person_card_month`: it counts tasks already |
| Open automatic holds of one person | 1, a thing or a task | `reserve_item_hold`, `ONE_OPEN`: it looks at every `AgentAttempt` of theirs, whatever it is for |
| Cards | Credit only | `item_hold_length`, `itemHold.isStill` |
| Hours | 8 AM to 9 PM unless they choose others, or "Any time" | [20](./20-hold-hours-contract.md), the same for both. `item_hold_window` |

- A hold for a task is open until the work is confirmed, so while a helper is booked this way no desk is held by itself, and the other way round. The sheet says so.
- **A hold that the poster renews or places again is their own from then on** (7592: "Hold $85 again"). It is their tap, on a card they choose in that moment. So the automatic one ends with it, in the step in which the payment gets another hold at the bank (`stripe_payment_intent_id` changes), and never when a page only asks how the same hold stands, which runs through the same function: it isn't the one open hold any more, the second look leaves it alone, and it counts in the month as paid by hand. Pantopus itself never holds twice for one permission.
- **A late or no-show fee counts as the fee, not as the whole price.** `person_card_month` takes `amount_total`, which stays $85 when only $4.25 was charged (`record_gig_fee_payment`). It has to take `metadata.gig_fee.fee_cents` there, and only once `gig_fee.state` is `captured`: before that the whole price is still held. That is wrong today for holds by hand too.
- **A mistake stops both.** What finds a hold that nobody allowed turns `deal_auto_hire` and `deal_auto_hold` off together, because they count together. **(proposed)**

## 3. What it may book

Asked when the sheet opens, so that the poster reads it before and not after; frozen with the permission; asked again right before the bank.

| Never by itself | How it is known today | `code`, and what the poster reads |
|---|---|---|
| Need now | `gigPriceRules.priceStyle` = `need_now` | `NEED_NOW`: The first person who accepts gets this one, so there is nothing for me to book. |
| Work that needs a licence, by its kind, its words or the poster's wish | `gigEligibility.licencesNeeded` | `LICENSED`: This work needs a license. You choose who does it. |
| A price by the hour | `pay_type` = `hourly` | `HOURLY`: I only book one price for the whole job. |
| A job that repeats | `recurrence`, `schedule_pattern` | `REPEATS`: I book one visit, not a job that repeats. |
| Looking after a child or another person | `accept.js`: `NEVER`, `CHILDREN`; `care_details` | `CARE`: You choose who looks after somebody. |
| A cost nobody knows yet, or a promise in words alone: things to buy, a deposit, insurance, several helpers, a second address | `accept.js`: `DETAILS`, `asks`, `requires_insurance`, `deposit_required` | `OPEN_ENDED`: Something about this job is still open, so I can’t know the whole price. |
| Work its words ask for and its list doesn't | `scope.catalogue(…).items[].picked` against `requirements`, for the special instructions too: no helper reads those before the booking (7617) | `SCOPE_UNSAID`: Your description mentions haul-away, and your list doesn’t. Add it, and I can book. |
| No day, no length | `deal_gig_hours` is null, or `estimated_duration` isn't set | `NO_TIME`: Say which day, and about how long it takes. |
| A place that isn't the poster's own verified home, unless nobody has to come (`task_format` = `remote`) **(proposed)** | `homes.verifiedHomeIds` has `origin_home_id` | `PLACE`: I can only book for your own verified home, or for work that needs no visit. |
| A task of a business | `Gig.user_id` isn't the person whose instruction it is | `BUSINESS`: For a business you book yourself. |

One place for it: `services/deals/fixedWork.js`, split out of `accept.inDoubt`, so that a helper's automatic yes and a poster's automatic booking know the same words. What only words can tell (a licence, care, the list) can't be asked in the database: there the frozen key of section 5 stands for it, because the same words give the same answer.

**Pets, cleaning, moving, handywork, yard work and errands without a purchase can be booked.**

### 3.1 Both verified

The founder, December 27, 2026: to be qualified for hiring and for being hired, "both sides have to be verified on Pantopus, their identity and their home address need to be verified. Or else we do not do that."

- **Both people, both things, no exception,** also for work that needs no visit. Asked when the page opens, when the permission is given, in the first step and once more before anybody is booked. One that ends in between wins. By hand, "Assist me", "Negotiate for me" and today's two hours stay as they are.
- **A verified home** is what `homes.verifiedHomeIds` says: proven and theirs today. Guest, service provider and restricted member access do not qualify. The database checks each person’s current role and access dates under lock. It uses the server’s verification window when expiry is enforced. Both people must still qualify as adults, including the ages on their active household records.
- **A verified identity** is Stripe's check of an ID and a selfie, confirmed for this account, with a name that fits the account's by the comparison of the home's check (`idCheck.nameFits`). One that was passed for one of their homes counts, whatever became of the home, once its name is compared: nobody shows an ID twice. The payout setup, a phone's face or fingerprint, an email or a postcard don't count.
- **What is kept,** on `User`, no new table: `identity_verified_at`, and `identity_check` with Stripe's session, its state, when, live or test, how often it was begun and where the person came from. Never the name, picture, number, birth date or address of the ID. A changed first or last name empties the first in the same step; the server compares the new name with the same session and sets it again if it fits.
- **Limits:** three checks for a person in 30 days, three tries in each, and `IDENTITY_CHECK_DAILY_MAX` (100) a day for everybody. Live checks only in production, with the key and webhook of the home's check (`STRIPE_IDENTITY_SECRET_KEY`, `STRIPE_IDENTITY_WEBHOOK_SECRET`). Without them nobody's identity can be verified, and nothing is booked by itself.
- **The poster never learns what a helper lacks:** `NOT_SURE`, "I couldn’t book Alex by myself." What the poster lacks is said to them: `NOT_VERIFIED`, on the permission's page with the way to it (section 12), and when it is lost later "I can only book by myself once your home and your identity are verified."
- **The helper’s automatic yes also requires both people to be verified.** For “Handle everything” in Find work (`deal_auto_work`, [09](./09-commitment-contract.md), section 3), both the helper and poster need a verified home and a verified identity. Check the posted price and negotiated offers alike, including at the final bid write. Keep the other person’s verification details private. If either person lacks verification, a helper can still answer by hand. Existing offers stand. A helper who needs verification hears “Verify who you are to go on” once.
- One place says it: `services/deals/verified.js`, and `hiring_lacks` in the database. The booking keeps that both were there (`terms_snapshot.verified`), and the second look reads it.

## 4. The permission

**Two yeses, as for things.** The first is the level, "Handle everything", on the sheet of today: Pantopus may reserve one helper. The second is on the page of its own that things have already (`hold-permission`): Pantopus may also book, on one card. "Ask me before I pay" is chosen when the page opens, each time, and leaves today's two hours as they are.

**Each search and each task keeps its own permission, as today. None ever covers a thing and a task.** `AgentWatch` has one for each instruction (`agent_watch_one_permission_idx`), and nothing about that changes. What somebody agrees to isn't the same: for a task they allow two fees, and that a person they haven't met gets their address. It names this one task and ends with it.

- Somebody can have several at once, one for a desk and one for a task. Each has its own card, amounts, hours and end. "Change hours" changes the one whose page it stands on, and no other.
- **What they share is counted, not allowed:** the $500 of the month and the one open hold. Whichever holds first has it, and the other one asks (`ONE_OPEN`). When another one stands as the page opens, `hold.notes` says so: "One at a time" · "You also let me hold your card for a standing desk. While one is held, I ask you about the other."

**What is in it:**

- It holds the task's number, the instruction and its version, the key of what the task says (section 5), the most, the month, the hours, the card, the words and how they proved who they are. `AgentWatch.permission`, as for things, with `kind: "home_service"`. Never changed once written.
- The proof is the one for things, `allow_item_hold`, good once: by face or finger, or by signing in again. What it is for is in the words, whose key is sent with it.
- **It ends** when it is used, when the task or the instruction changes in anything, with a pause, when the card changes, when the switch goes off, when the poster books or reserves somebody themself, when they lose the task's home, and when they take it back. A repeating instruction never has one.
- One permission, one hold. When that booking is called off, whoever did it, the next one is allowed anew. **(proposed)**

**The words, version 1.** A task's words have numbers of their own, beside those of a thing. A lawyer reads them before the first real card.

> Pantopus may book one helper for “Leaf cleanup” in my name by itself, and hold my Visa ending in 4242 for it once, without me being there. This ends on Saturday, January 2, 2027 at 9 AM.
>
> It costs $90 at most: the helper’s whole price, and nothing is added to it. A higher price later needs my own yes.
>
> Pantopus only books somebody who confirmed everything my task asks for, for hours that fit it, and whose home and identity are verified. Half an hour after the booking they can read my address and what I wrote about getting in. Until I have opened the booking, they can see that I haven’t.
>
> Pantopus holds the card only from 8 AM to 9 PM by the clock at my home, and never when I would pass $500 in one month with what else I pay by card in Pantopus. Stamps, appeal packets and memberships don’t count there.
>
> A hold is not a charge. I am charged when I confirm the work. If I have opened the booking and don’t answer, the work counts as confirmed three days after the helper says it’s done, or sooner if the bank’s hold ends before that. If I first open it after the work is done, I have three whole days from then, or support decides. I am told the day and the time before, by notice and by email, and can report a problem instead. If we don’t agree, if nobody answers, or if I never opened the booking, Pantopus’s support decides whether I am charged.
>
> As for every task, two fees can be charged without that: 5% when I cancel the task more than an hour after the booking, and 25% when the helper was there at the agreed time and reports that I wasn’t.
>
> I can cancel for free for at least 30 minutes after the booking. Until the card is held I can take this back at any time, on the page of this task. Pausing, changing or stopping this ends it too. Somebody who is booked by then stays booked, and I decide about it myself.

- The hours are said as in 20: a range, past midnight too, or "at any time of the day or night", apart for weekdays and weekends where they differ. **When any of their hours lie between 9 PM and 8 AM,** the last paragraph goes on after its first sentence: "After a booking between 9 PM and 8 AM it is free until 8:30 AM, or until two hours before the work if that comes first."
- The line about the fees follows the task's own policy: "flexible" has only the 25%; "strict" says "10% when I cancel the task more than 30 minutes after the booking". `CANCELLATION_POLICIES` and `gig_stop_terms` are where the numbers stand.
- A task that needs no visit has no sentence about the address. It has the one about the 25%: that fee is there wherever a time was agreed on (7600), and here one always is.

## 5. When it books

### 5.1 The moment

As today: when "Compare until" has come, or a little sooner when the best bid would run out. `autoReserve.actAt` moves every moment into 8 AM to 7 PM, so here it has to go by the hours of the permission instead. Three things can make it later, never sooner:

1. **The person's hours,** as [20](./20-hold-hours-contract.md) has them, with the whole first half hour inside them (`item_hold_window`). A range past midnight belongs to the day on which it begins, and hours that can't be read are no permission. Not in the very minute they begin, as for things (`hold.isEarly`), so that nobody learns the hours from it.
2. **The card.** Not before the bank can hold it until 48 hours after the work (section 10).
3. **Never less than two hours before the work begins,** the same as for a helper's automatic yes (`accept.PICK_BY_MS`).

A bid that runs out before all three fit isn't booked. The page says so while it is still there: "Priya’s offer runs out tonight at 11 PM. With this card I can book from Wednesday at 5 PM. Book Priya yourself, or let me go on comparing." No notice of its own.

### 5.2 Which bid

**The one that `compare.pick` recommends, with everything the task asks for (`must_all`), or nobody.** It never takes the second best because the best can't be booked by itself. **(proposed)**

Today the two can disagree: the page picks by the poster's own musts (`compare.page`), and "Handle everything" by all of the list (`autoReserve.consider`, `must_all: true`). The page also lets a remembered time of day break a tie, and counts a bid whose two hours ran out. While "Handle everything" is on, both ask with the same inputs, in one function: all of the list, the remembered time, and every bid that waits. What stands there as recommended is what gets booked.

### 5.3 What the helper has agreed to

A helper is booked only for what they read. All of it has to hold:

- The bid waits (`pending`), hasn't run out, and is the same as when it was compared: `updated_at`, `bid_amount`, `starts_at`, `ends_at`, every answer.
- It says yes to everything on the list (`autoReserve.isWhole`).
- **It is newer than the last change of the task.** `scope_version` counts the list, the kind of work, the length, the day and the place, and not the words. So each bid keeps the key of what its helper read (`GigBid.read_key`), and it has to be the task's key now. **Only the helper's own app can say what they read:** a task's page has its `read_key`, and the app sends it back with an offer, a change of it and a yes to a counter. Nothing else ever writes it. Not a trigger, which would take the task as it is at that moment: a page can be open since before the change, and the server itself touches bids, as when a raised price moves the waiting ones (`gigPriceRules`). A yes that Pantopus sent for the helper has the key of what it read. The key is made in the database from everything a helper reads before they answer: title, description, photos, kind, list, day, length, tools, insurance, deposit, licence, the answers that everybody reads, cancellation policy. Not the price, which the bid has itself, and not what only the picked helper reads: the access notes, the private answers (`PRIVATE_ANSWERS`, 7612) and the special instructions, which WangPantopus/amber-lattice-4729#7617 moves to them. Until that is in `dev` a helper still reads those before answering, and they belong in the key. Those they read after the booking, and section 9.2 gives them time to leave when something there changes their mind. **A change of a bid, or a yes to a counter, without a key leaves the key that is there:** what they had read is still what they had read, and a task that has changed since has another key. A new bid without a key, from an older app, has none and isn't booked by itself: it is reserved as today. What they wrote to the poster since the key was sent still counts. When the page of the permission opens and offers are there from before the last change, it says so: "Two offers are from before your last change. I can only book somebody who answers or confirms after it."
- **It has hours.** Its own `starts_at` and `ends_at`; or the task has one start, a length and no window, and then those are the hours. "Between 9 and noon" and a bid that names no hour isn't an agreement about when somebody comes.
- **Nothing is said in words alone.** The poster reads any message except a bare “Happy to help” with an optional period or exclamation point. An empty message needs no review. The same for `proposed_time` in a bid without hours. **And whatever they wrote to the poster since that bid,** in their own chat with them (since 7571 whoever asks about a task writes there), as a question on the task or in a discussion that is still open: the poster must read it. Count from the original offer, even after edits. A later reply from the poster in the same conversation or their answer to that question resolves it. An open discussion still needs attention.

### 5.4 Everything that stops it

In this order. **Wait** keeps the permission, unless it would be too late by then: then it is an Ask at once. **Ask** uses it up and does what today's "Handle everything" does: Alex is reserved for two hours when there is time for that and it is between 8 AM and 7 PM, and Maya reads why and pays herself. **End** uses it up and reserves nobody.

| Asked | Hook | If not |
|---|---|---|
| The switches, all of them, read in the database | `person_has_switch`, as `item_holds_on` | End `SWITCH_OFF` |
| "Pause all" | `UserNotificationPreferences.autopilot_paused_at`, locked | End `PAUSED` |
| The permission stands, for this version of the instruction | `AgentWatch`, `AgentRule` | End `PERMISSION_OVER`, `TASK_CHANGED` |
| The task is open, nobody is being paid for or reserved, the poster hasn't booked | `Gig`, `GigPaymentAcceptance`, `DealClaim` | End `NOT_OPEN`, `BY_HAND` |
| The task says what it said when it was allowed | `gig_read_key(Gig)`, `scope_version` | End `TASK_CHANGED` |
| The poster is an adult and lives at the task's home | `gigEligibility.adultRefusal`, `homes.verifiedHomeIds` | End `HOME_LOST` |
| Section 5.3 | `GigBid`, `ChatMessage`, the task's questions, `DealThread` (only whether there is one since the bid, never what it says) | Ask `HELPER_WROTE`, `NO_HOURS`, `BEFORE_CHANGE` |
| The helper is an adult | `gigEligibility.takeRefusal` | As today: they aren't recommended (`compare.unavailable`) |
| Neither has blocked the other | `UserBlock` itself. `blockService` remembers an answer for a minute, which is too long here | As today: not recommended |
| **The helper has a verified home and a verified identity** (section 3.1). A business isn't booked by itself | `verified.hasBoth`, `hiring_lacks` | Ask `NOT_SURE` |
| **The poster has both** | The same | Ask `NOT_VERIFIED`; `HOME_LOST` ends it where the work is at their home |
| Stripe hasn't refused to pay the helper out. No setup is needed: they add their bank account once they are booked | `gigEligibility.payeeRefusal`; an answer that can't be read books nobody and is asked again, asked again in the database as in `send_bid_by_rule` | Ask `NOT_SURE` |
| **The helper is free then:** no other booked work and no promise at these hours | `deal_gig_hours` of every task they have (`assigned`, `in_progress`), `DealClaim` `slot`; `accept.assertStands` for a yes that Pantopus sent | Ask `NOT_SURE` |
| **The helper hasn't left this task before,** and its poster hasn't let them go from it | `GigStopRequest` (`worker_release`, `reopen_bidding`) of this task | Ask `NOT_SURE` |
| **The helper isn't resting (proposed):** two booked tasks left less than a day before they began within 30 days, or one reported no-show that counted (7600), means 30 days in which nobody books them by itself | `GigStopRequest`, `GigIncident` | Ask `NOT_SURE` |
| Nothing of the poster's waits too long for somebody at Pantopus, a sale or a booking | `item_problem_overdue`, counting tasks too | Ask `PROBLEM_OVERDUE` |
| The poster isn't resting: two late cancellations within 30 days, things and tasks together | `item_rests_until`, counting tasks too | Ask `RESTING` |
| The hours, the card's time | 5.1 | Wait `HOURS`, `CARD_TOO_SHORT` |
| Two hours until the work | 5.1 | Ask `TOO_SOON` |
| The price is no more than allowed, than the instruction's limit, than $250 | `limit_cents`, `per_purchase_cents` | Ask `OVER_BOOKING` |
| The month | `person_card_month` | Ask `OVER_MONTH` |
| No other automatic hold is open | `AgentAttempt` | Ask `ONE_OPEN` |
| The card is the one they allowed | `itemHold.isStill` | Ask `CARD_CHANGED` |

- Check the helper's other assignments, unresolved payments (including cancellation in progress), held hours and hosted bookings with both buffers before reserving and again before booking. A private block counts too. Touching ends are fine. Missing hours and recurring blocks without proven occurrences require a manual decision. Keep only the free/busy result for private blocks and client bookings. The original hours of other tasks, outstanding payments and slot promises stay in the server's record for later comparison.
- **`NOT_SURE` tells the poster nothing about the helper:** "I couldn’t book Alex by myself." Not that they have other work, left another task or can't be paid.
- **A helper without a payout setup is booked like everybody else** (the founder, December 27, 2026, for every paid task). What they earn waits in their wallet until they have added their bank account. The hold and the charge don't need it. The page and the poster say nothing about it.
- What the database can't ask (age, licence, verified home, words) the server asks right before the first step and again before the second (section 6).

**The reasons, as the poster reads them** in front of "I reserved Alex until 6:05 PM. Pay $85 to book." or, without a reservation, "Book Alex yourself if it still fits.":

| Code | Words |
|---|---|
| `declined` | Your card was declined. |
| `needs_you` | Your bank wants you to approve it yourself. |
| `ONE_OPEN` | One automatic hold is open already. |
| `OVER_MONTH` | It would pass your monthly cap. $70 is left. |
| `OVER_BOOKING` | It’s over the $80 you allowed. |
| `CARD_CHANGED` | Your card has changed since you allowed it. |
| `TOO_SHORT` | The bank would end the hold too early. |
| `TOO_SOON` | It’s less than two hours until the work. |
| `RESTING` | After two late cancellations I don’t book by myself for 30 days. |
| `PROBLEM_OVERDUE` | A person at Pantopus still has to look at something else of yours first. |
| `HELPER_WROTE` | Alex wrote something you should read first. (Their message stands under it.) |
| `NO_HOURS` | Alex hasn’t said from when to when. |
| `BEFORE_CHANGE` | Alex answered before you changed the task. |
| `NOT_VERIFIED` | I can only book by myself once your home and your identity are verified. |
| `NOT_SURE`, `stopped` | I couldn’t book Alex by myself. |

## 6. In which order

The same three steps as for a thing (`spend/hold.js`), and **the same row as a booking by hand.** `GigPaymentAcceptance` has one open row for a task: whoever is second, Pantopus or a tap, sees the first. That is what the design asks for: "Protect manual checkout and automated execution with the same attempt identity."

1. **`reserve_task_hold(…)`** locks the switches, the person's settings, the instruction, the mandate, the permission, the attempt, then the task and the bid, in the order the other functions use. It asks everything of 5.4 that is in the database, writes the `AgentAttempt` (`provider_ref`: the bid, `spend_category: "home_service"`) and the `GigPaymentAcceptance`, and sets the bid to `pending_payment`, as `begin_paid_gig_acceptance` does. Nothing is asked of the bank before these rows are there. **Two locks it must not miss,** below.
2. **The bank is asked** with `stripe/itemHold.js`: the same careful asking, finding again and closing, with what a task's payment has to carry (`gigPaymentProof.assertIntentBinding`: `payer_id`, `payee_id`, `gig_id`, `acceptance_attempt_id`) and `agent_attempt_id`. `capture_method: "manual"`, `off_session: true`, one key.
3. **`settle_task_hold(…)`** is told what the bank said, after `stripeService.verifyGigAuthorization` has read it there once more. Held, and everything still as it was: it books in the same step (`finalize_paid_gig_acceptance_as_actor`), so that a hold and a booking are never apart. Anything else: nobody is booked, the hold is let go, and the bid waits again as before, as after `cancel_paid_gig_acceptance`. That function refuses a row without a payment, and a declined card leaves none, so `settle_task_hold` ends such a row itself.

- **One lock for a person, for things and tasks.** Different people don't wait for each other any more: each hold only shares the switch, and one person's holds wait for each other on their mandate for `shopping` (`reserve_item_hold`, 7603). Hiring has a mandate of its own, and somebody who only hires has none for `shopping`. So a desk and a helper in the same second would both pass "one open" and the month. `reserve_task_hold`, `settle_task_hold`, `reserve_item_hold` and `settle_item_hold` all take one more lock, on the person, right after the switch and before anything else. Hiring's own step in the database adds it to the two for things.
- **The same turn at the switch.** It shares `deal_auto_hold`'s advisory lock too, beside its own switch's row: a change of any switch, and a stop above all, waits for the holds that are being written and goes ahead of later ones (`wait_for_item_holds`).
- **What is asked again in step 3:** the switches, the pause, the permission, the task and its key, the poster's home, a block, the helper's hours, whether the helper has withdrawn, the card that was really held, the bank's real end, the month, the hours and the two hours. Whatever came in between wins over the booking.
- **"Booked" is the moment of step 3.** `accepted_at`, the free time and both notices count from it. Nobody hears of a booking before it.
- **Step 3 also ends the instruction.** Today that happens when the job next looks, up to half an hour later (`rows.overNow`). If the booking were called off before that, `autoReserve` would reserve the next helper within two minutes.
- **One owner for a stop of the server between any two steps:** a sweep every two minutes, as for things. `reconcileGigAcceptance` has to leave rows that have an attempt alone; `expirePendingPaymentBids` does so already.
- **Its record** is what 13, section 11, keeps, with the bid as it was, the task as it read, and why it was this one (`compare.recommendationWords`).

## 7. What each side reads

Pantopus says "I" to the person it works for, and is named to the other one.

### 7.1 Before

**The poster,** in the row of Taken care of, on the page of the instruction and above Compare bids:

- "I book the best offer on Friday at 4 PM, for $90 at most. Until then I compare."
- While it waits for the hours: "I can book Alex from 8 AM, in your hours. Nobody is booked yet.", with **Change hours** right under it. For the card: "I can book from Wednesday at 5 PM, with this card. Nobody is booked yet."
- While the bank is asked: badge "Checking payment", "I’m booking Alex. This takes a moment." After ten minutes: "I’ve asked your bank to hold $85, and it hasn’t answered yet. You haven’t been charged, and nobody is booked. I’ll tell you as soon as I know."

**The helper** reads nothing new while their offer waits: it can be accepted without asking them again, as today. While the bank is asked: "Maya is paying now. Wait for confirmation before preparing or leaving." (`reserve.helperReads`, as today.) Never that a search, a limit, hours or a permission is behind it. **Withdraw** doesn’t tell them either: once anybody can let Pantopus book, it stands at every offer that is being paid. Where the poster pays by hand, the tap answers “The payment is being made right now. If it doesn’t go through, you can withdraw then.”

### 7.2 At the booking

| | Notice | On the page |
|---|---|---|
| **Poster** | **I booked Alex: Leaf cleanup** · Saturday, 10–11 AM. $85 is held on your Visa ending in 4242, and you haven’t been charged. Canceling this booking is free until the work starts, and canceling the whole task until 5:02 PM. | Badge "Booked". "I booked Alex for you", when and for how much, "Canceling the whole task is free until 5:02 PM.", **Cancel this booking** with "Free until the work starts.", "Why I chose this one ›", "See permission and receipt" |
| **Helper** | **Pantopus booked you for Maya: Leaf cleanup** · Saturday, 10–11 AM, $85. The money is held. Wait until 4:32 PM before you prepare or leave: Maya may still look at it. Can’t make it? You can leave it for free. | Badge "Booked". "$85 is held. Wait until 4:32 PM before you prepare or leave: Maya may still look at it. The address comes then." After that, today's page |

- **A helper who can't be paid out yet** also reads what everybody reads who is picked: "Add your bank account, so you can get your $72.25." The sum is what they get after the fee. The notice has it from `materialize_paid_gig_acceptance` and the task's page from `payout_setup`, as for a pick by hand. It never holds up the booking or the work.
- The two times differ on purpose. 4:32 PM is the first half hour, for everybody. 5:02 PM is until when Maya cancels the whole task without a fee, which the task's own policy can make longer. "Cancel this booking" lets Alex go and opens the task again: that costs nothing at any time before the start, so both sentences say what they are about. With "flexible" both read "until the work starts".
- **The database writes these words** where it writes "You were picked!" today (`materialize_paid_gig_acceptance`), in the same step as the booking, so that a lost notice can be sent again. Its `address_unlocked` is `false` here.
- **The first message in the task's chat** is written in the poster's name today: "Offer accepted for …". Maya didn't write it. Here it is a system line: "Pantopus booked Alex for Maya: Leaf cleanup, $85." The room itself is right as it is: it begins with the pick, whoever picked (7585).
- The others read what they read today: "Someone else was picked for “Leaf cleanup”".
- `release_note` for the poster says "the helper I booked for you", not "the helper you picked" (`HELD_FOR_TASK.assigned`). While work is under way (`in_progress`) it leaves out "or three days after it’s marked done if you don’t answer" until the booking was opened.

### 7.3 Does the poster know that somebody is coming?

With a tap they always do. Here they may have missed the notice, and somebody stands at the door. **(proposed)**

- **Opened** means that the card "I booked Alex for you" stood on the poster's screen, on the task or on Compare bids: its title and its line wholly in sight for one whole second (at very large text, the card filling the page), the page or the app in front and unlocked, and nothing over it. The app says so once, `POST /api/gigs/:id/booking-seen`, and it is kept in the attempt's record. No extra tap. Reading the task in the background, a list, a notice or an email doesn't count, and an app from before this never says it: since silence can charge the card (section 7.4), it has to be more than a guess.
- Until then the helper reads "Maya hasn’t opened this booking yet." The permission says that they can.
- Not seen by three hours before the work, or by the end of the first half hour when it was booked later than that: Maya hears it once more, "Alex comes at 10 AM: Leaf cleanup". Not seen two hours before the work, or half an hour after Maya's reminder when that is later: Alex hears it once, "Check with Maya before you leave: Leaf cleanup" · "Maya hasn’t opened this booking. If nobody answers, you can leave it for free."
- **Renewing the hold, or holding the amount again, counts as opening the booking,** on any app: the poster has just read what it is for. (Both begin the three days in the database today.)
- The two reminders above are only for work that needs a visit. Whether the booking was opened is kept for every one. Nothing is canceled by it.

### 7.4 After the work: what may charge the card

Since December 27, 2026 a poster's silence counts for every task: three days after "done" the work is confirmed and charged (7595), and support can decide it (7599). For a booking by hand the poster has read that before paying, and knows that somebody was picked. Here somebody can allow a booking on Thursday, miss every notice, and be charged for work they never knew of. So:

| What charges it | For a booking that Pantopus made |
|---|---|
| **The poster confirms** | Yes, as today |
| **Three days without an answer** | **Only when the poster has opened the booking** (7.3). Then with every rule of 7595: the day, the time and the amount in the notice at "done" and on the task, a last reminder that was stored and sent by email, and "Report a problem", which stops it. **(proposed)** |
| **Support decides**, after a problem was reported, when a suggestion to end it wasn't agreed on or not answered, and for finished work that has no time of its own (below) | Yes, as for every task. Both read why |
| **The two fees** of section 9.2 | Yes. The permission names them |
| Anything else: another clock, Pantopus itself, somebody at Pantopus without one of these cases | Never |

The permission names each of these (section 4), so nothing here is charged that the poster wasn't told of beforehand.

- **Not opened yet when the work is reported done:** the task gets no time (`Gig.confirm_by` stays null). The notice at "done" says "Nothing is charged until you confirm it, or support decides", not today's "until you do". The poster is reminded as for every task without a time (`remindToConfirm`).
- **The three days begin at the later of "done" and "opened".** Somebody who first opens the booking after the work was reported done has three whole days from that moment, and reads the day and the time on the page they have just opened. When the hold ends too soon for three whole days (and six hours before its end), there is no time at all: support gets it, as below. `gig_confirm_by` and `start_gig_confirmation_by_time` both ask it (`task_silence_from`), so nothing that sets or moves the time can be earlier: not a hold held again, not an ending taken back, not a job. Opened before the work was done, it is as for every task: three days after "done", or six hours before the hold ends.
- **Finished work without a time goes to support, opened or not:** three days after "done", or a day and a half before the bank ends the hold if that comes first, and at once when it is reported done later than that. So no helper who worked is left without their money because nobody looked. From then on opening it starts no clock. The poster can still confirm it or report a problem.
- **It needs a reason of its own on support's list.** `Gig.ending` gets `state: "with_support"` with `why: "not_opened"` or `"no_time"`, and no `side`. As the code is, `gigEnding.WHY` would say "You don’t agree on ending this task", and either of the two could press "Agree and end it", which lets the hold go without support: for these two reasons `viewFor` offers nobody that, and `answer_gig_ending` refuses it. Alex reads: "Maya hasn’t opened this booking, so support looks at your work and decides. Nothing is charged meanwhile." Maya: "Alex reported Leaf cleanup done. Support looks at it and decides whether $85 is charged. You can confirm it yourself, or report a problem."
- **Work that was done, and nobody pressed Start.** Then "done" isn't possible either, and a day before the bank ends the hold today's job calls the task off as if nobody had come (`begin_gig_authorization_expiry`). Alex is asked twice, at 9 AM on the day after the agreed time and a day and a half before the hold ends: "Did you do Leaf cleanup?" · "It was planned for Saturday at 10 AM, and it isn’t marked as started. If you did it, mark it started and done now. The hold on Maya’s card ends on Wednesday." After that it goes as today.
- **The guard.** Today `capturePayment` refuses every payment with `agent_attempt_id` until `buyer_confirmed_at` stands on it, which only a sale writes: the poster's own yes would be refused, and so would the three days, every quarter of an hour, after both were told that it counts. A task has a better proof than that note: its prepared approval, `Payment.gig_completion_original`, without which `prepare_paid_gig_capture` charges nothing. Only three steps write it: the poster's press, `start_gig_confirmation_by_time` and `decide_gig_ending`. For a payment with a task the guard asks for that. And `start_gig_confirmation_by_time` refuses a booking that wasn't opened.
- The other reminders, to confirm and before the hold ends, are there for every task since 7590.

## 8. The address

Today a helper reads the address in the moment they are booked (`locationPrivacy.resolveGigPrecision`, `PRIVATE_TASK_FIELDS`). By hand a person has just decided that. Here nobody has looked.

- **After an automatic booking the helper reads the address, the exact point, the access notes and the rest of `PRIVATE_TASK_FIELDS` once the first half hour is over.** Until then what they read before: the area. `address_from` in the answer says when. **(proposed)**
- **`Gig.address_from`**, a new column, is written in the step that books. A booking that ends before the address opens keeps it closed for good, even if its helper stays in the history. Removing or replacing the helper clears the old booking’s time. It is null for every booking by hand, so nothing changes there. Everything that opens up for a helper has to ask it, and that isn't one place: `resolveGigPrecision` for the point and the address; `serializeGigForViewer`, `listedGig` and the task's own page for the access notes, the pickup and drop-off, the postcode, the home and the private answers (`hidePrivateAnswers`), which follow `accepted_by`; and `POST /update-location`, which answers with the minutes to the exact point from wherever the helper says they are, and so would give the address away in a few calls. The least free time (section 9.1) reads the same column.
- **The work can't be started earlier than half an hour before the agreed time.** `POST /start` checks neither day nor hour today, and a started task can't be canceled any more, only ended if both agree or support decides (7599): a tap on Friday would end Maya's right to cancel for Saturday. Here it answers `409 TOO_EARLY` "You can start from 9:30 AM on Saturday."
- A booking at night (section 9.1) waits longer. The address is there an hour and a half before the work at the latest.

## 9. Canceling, and how the hold ends

### 9.1 The free time

- **At least 30 minutes from the booking, whatever the task's policy says.** "Strict" is free for 10 minutes today and then costs 10%: here 30. "Standard" stays free for an hour and "flexible" until the start. `gig_stop_terms` decides what is charged.
- **After a booking between 9 PM and 8 AM by their clock it is free until 8:30 AM at least,** or until two hours before the work, whichever is first. That can only happen to somebody who chose such hours or "Any time". A thing has no fee, so nobody loses anything by sleeping. A task has one. **(proposed)**
- **It always ends at the latest of the three:** the 30 minutes, the policy's own time, the night's time. A booking at 7:50 AM under "standard" is free until 8:50.
- `computeCancellationInfo` works the same fee out a second time for `GET /cancellation-preview`, which Android reads. It has to follow, or the phone shows another fee than the one that is charged.

### 9.2 Every end

| What happens | Hook | The hold | Fee | The task | What the other one reads |
|---|---|---|---|---|---|
| **Poster stops it before the bank has answered:** "Take this back", a pause, a change, canceling the task | `settle_task_hold` | Let go as soon as it is known | None | As it was; nobody was booked. Canceling the task is refused in that moment today (`PAYMENT_REVIEW`): here the wish is kept with the attempt, and step 3 cancels the task as well | Nothing |
| **Poster, "Cancel this booking"**, any time before the start | `reopen_bidding`, as today | All of it goes | None, as today | Open again, the other offers stand | "You’re no longer the helper for “Leaf cleanup”", as today |
| **Poster cancels the task** in the free time | `cancel` | All of it goes | None | Canceled | "“Leaf cleanup” was called off", as today |
| **Poster cancels the task** later | `cancel`, `gigLateFee` | The fee is charged from it, the rest goes | 5% or 10% by the task's policy, waived as in 09, section 11.2 | Canceled | As today, with the fee |
| **Helper leaves**, any time before the start, also in the first half hour | `worker_release` | All of it goes | None, never | Open again, the other offers stand | "Your helper left “Leaf cleanup” before starting", as today |
| **The helper doesn't come** | `report-no-show` by the poster, 30 minutes after the agreed time | All of it goes | None | Canceled, and it counts for the helper | As today |
| **Nobody is home** | `report-no-show` by the helper | 25% is charged, the rest goes | 25%, as today | Canceled | As today |
| **A new price** before the start ("bigger than described") | `gigNewPrice.agree` | The old hold goes | None | The offer waits at the new price | As today. **The poster pays it by hand: it is never held by itself,** also when it is inside what they allowed |
| **A block before the address opens** (the first half hour, longer at night) | `reserve.letGoBlocked`, which every block calls already, and before `blockedTasks.after`, so that nobody is offered a way out of a task that has just ended | All of it goes | None, whoever blocked | Open again | Word for word what they read when the other one ends it without a block |
| **A block after that** | `blockedTasks`, as for every task (7602) | Stays | As that way out has it | Goes on. Their messages stop, and whoever blocked is offered the way out | Nothing |
| **Work started, and one wants to end it** | `gigEnding`, as for every task (7599) | Goes back when both agree. Else support decides | None | Ended, or it goes on | As today |
| **The work is confirmed** | Section 7.4 | Charged, paid out as today | | Completed | As today |
| **The bank ends the hold first** | `gigHold`, as for every task (7592) | Gone. The poster can renew it before, or hold the amount again: by their own tap, and theirs from then on (section 2) | None | Goes on without money held; the helper reads that, and doesn't start before it is held again. From two hours before the start it is called off if nothing is held by then (`authorizeUpcomingGigs`) | As today |

- **Why a block before that is different (proposed):** for every task the founder's rule is that nothing happens to it by itself. But here the address would open by itself a little later, for somebody who was just blocked. After it they have it, and the rule for every task holds.
- **What counts as late:** the poster cancels the task or the booking after the free time that the page names (with "flexible": less than a day before the work); the helper leaves less than a day before the start, but not in the first half hour, not while the poster hasn't opened the booking, and not within an hour after they could first read the address, the access notes and the private answers: that is the first time they see all of it. Each reads it before the tap, as for a thing (`cancel.late_line`): "This is a late cancellation. After two in 30 days I stop booking for you by myself for 30 days." Two within 30 days, and Pantopus doesn't book by itself for that poster, or book that helper by itself, for 30 days. Things and tasks count together for the poster. By hand everything goes on. Whoever it is hears it once: "Nobody is booked by itself for you for 30 days" for the poster, "Nobody books you automatically for 30 days" · "You left two tasks less than a day before they began. People can still pick you themselves." for the helper. The other side is told nothing.
- **Not late:** an emergency or a safety concern, a block, an end that both agreed on, a helper who leaves because the poster changed the day or because the work was bigger, and Pantopus's own mistake.
- **No-show times go by the agreed hours of the booking.** Since 7600 `agreedStartOf` looks at the time in the picked offer, but only when the task has none of its own, and the apps write the beginning of the window there: Alex, who is due at 10, could be reported at 9:30, before anybody is late. `autoRemindWorker` goes by the same time and writes "Please start" at 8:30 and at 9. For an automatic booking both read the agreed hours first (`deal_gig_hours`), and so does `prepare_gig_fee_capture`, which asked for `scheduled_start` again before it charges the 25%. Since 7623 `agreedStartOf` asks for the picked offer first, for every task, and since 7637 the helper's yes to a new time writes the task's time and the offer's hours in one step.
- After the helper has left, the instruction doesn't start again by itself: it ended with the booking (section 6), and the permission is used up.

## 10. Work that is further away

With nobody there, Stripe gives a Visa hold 4 days and 18 hours, and Mastercard, American Express and Discover 7 days (13, section 4; read again at [Stripe](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method) on December 27, 2026). Every other card counts as Visa. Two things need room at the end:

- **Silence needs it.** Finished work counts as confirmed at the latest six hours before the hold ends, and only when the poster has a day to answer (`gig_confirm_by`). Thirty hours is the least, and work can end late.
- **The helper needs it.** They are paid from this hold. It can be renewed or placed again (7592), but only by the poster's own tap, and here the poster may not be looking.

So **the work has to be over 48 hours before the bank ends the hold.** For a thing it is 24: a seller still has the desk, a helper has done the work. **(proposed)**

| The card | At most this long before the work is over | For Saturday, 10–11 AM |
|---|---|---|
| Visa, and any other | 2 days and 18 hours | From Wednesday at 5 PM |
| Mastercard, American Express, Discover | 5 days | From Monday at 11 AM |

- **Until then Pantopus compares and books nobody.** It never books without a hold, and never holds twice for one job. The sheet says it under the chosen card: "Your task is on Saturday. With this card I can book from Wednesday at 5 PM. Until then I compare, and nobody is booked."
- "Compare until" is 4 PM on the day before unless they chose another time, so most tasks fit. When they chose one that is too early for the card, the booking comes later, and the sheet says when. For that the instruction has to live long enough: today it ends 48 hours after "Compare until" (`terms.forPoster`), which can be before the card's time. With a permission it runs until two hours before the work.
- **What counts is the real end of this one hold** (`capture_before`). Less than 48 hours after the work: nobody is booked, the hold goes, `TOO_SHORT`.
- **Moving a booked task** is the poster's suggestion and the helper's yes, as for every task (7637): until then the old time stands, and the hold, the no-show times and the calendar go by it. A day that the hold doesn't reach is possible since 7592: a task with a date isn't called off with its hold any more, and the poster holds the amount again from six days before the work. Only when nothing is held two hours before the start is it called off. The suggestion says so before the tap: "Your card is held until Wednesday at 10 AM. For the new day you hold $85 again yourself, from January 9. Without that the task is called off that morning." One thing is refused: closer than two hours from now, or than two hours after the helper gets the address, `409 TOO_SOON` "Give Alex at least two hours.", when it is suggested. A helper who leaves because of it isn't late.

## 11. What goes wrong

| What | What decides | What they read |
|---|---|---|
| **Maya taps "Pay" for somebody while Pantopus asks the bank** | The task's row, then the one open `GigPaymentAcceptance`. Hers is refused | `409 BEING_BOOKED`: "I’m booking Alex right now. Look again in a moment." |
| **Maya taps "Cancel the payment"** on an app that knows only today's page | `POST …/abort-accept` counts as "Take this back" for a row that Pantopus opened | Nobody is booked |
| **Maya has begun to pay by hand** | The same row. Pantopus is refused, and its permission ends | Nothing |
| **Two phones, two servers, the same second** | One attempt for a permission (its key), one open row for a task | One booking |
| **A desk and a helper in the same second** | The one lock on the person (section 6) | The second one: "One automatic hold is open already." |
| **Alex withdraws while the bank is asked** | Refused today, on both ways to do it (`DELETE …/bids/:bidId`, which all three apps use, and `DELETE …/my-bid`). Here the wish is written into the attempt, and step 3 sees it | Alex: "You’ve withdrawn. Nobody was booked." Maya: as for any withdrawal |
| **Alex is booked elsewhere in the same seconds** | Asked again in step 3 | Maya: `NOT_SURE` |
| **Maya changes the task while the bank is asked** | Refused today for what the list, the day and the place are (`GIG_SCOPE_CHECKOUT`). Here also for the words | "I’m booking Alex right now. Change it in a moment, or stop the booking." |
| **"Pause all" in that moment** | The person's row. Before step 3: nobody is booked. After it: the booking stands | On the pause's question: "Alex stays booked for Saturday" · "Pausing doesn’t cancel it. Open it to cancel it." |
| **The bank says no** | `itemHold.read` | "Your card was declined.", with today's two hours |
| **The bank says nothing** | Asked again under the same key for ten minutes, then closed or found (`itemHold.close`, `find`). Nobody else can be booked for the task meanwhile | 7.1. Then a booking, or the reason and two hours |
| **The bank says yes after we gave up** | `turnedUp` | Let go. Nobody hears of a booking |
| **A server stops between any two steps** | The sweep. A hold without a booking is booked or let go within ten minutes | As if nothing had happened |
| **A block** | Before step 3: nobody is booked. After it: section 9.2 | Nothing that tells it was a block |
| **The poster renews the hold in the moment in which Pantopus's second look reads it** | Whether the payment is still the attempt's own is asked under the payment's lock, before anything is let go | Nothing |
| **Maya loses the task's home** (moves out, is removed, her time there ends) **before the booking** | Asked in steps 1 and 3; the permission ends | "I don’t book anybody for Leaf cleanup" · "You aren’t listed at this home any more. Book somebody yourself if the work is still yours to arrange." |
| **… after it, before the address opens** | The booking ends and the hold goes: nobody has read the address | Alex: as when Maya cancels the booking. Maya: why |
| **… later** | The booking stands, as one by hand does today: people hire for the home they leave. Maya is asked once **(proposed)** | "You aren’t listed at this home any more. Alex still comes on Saturday. Cancel the booking if that isn’t right." |
| **Alex loses their verified home or identity, their age changes, the licence list changes** before step 3 | Asked again there | `NOT_SURE` |
| **One of the two deletes their account** | As today for every task | As today |
| **The switch goes off** | No new hold. Who is booked stays booked | Nothing |
| **Pantopus booked something nobody allowed** | 13, section 10: a second piece of code reads every one right after it and once an hour. Before the work starts it undoes the booking without a fee (the offer waits again, as after a new price); after it a person looks, and the helper keeps what they earned | Maya: "Our mistake: Leaf cleanup". Alex: "This booking was our mistake: Leaf cleanup" · "It’s canceled, and your offer still stands. We’re sorry." |

- **Who pays for our mistake:** 13, section 10. When the first half hour was over and Alex had kept the time free, the person who looks proposes to the founder what Pantopus pays Alex. Each such payment is the founder's own.
- **What the second look compares for a task,** with code of its own: the permission, the card, the amount against the bid, the month, one open, the hours, the two hours, the key of the task and of the bid, every answer, the helper's hours, a block, a pause, home and helper as they were when it was sent, and a hold that is there without a booking for more than ten minutes. A payment that the poster renewed or held again isn't looked at any more.

## 12. What the server gives the apps

Nothing here takes a field away or renames one. An app that doesn't know them shows today's page for a booked task.

**The sheet.** For a poster with the switch, `levels[]` has `handle` as today, with `then: { "kind": "hold_permission", "line": "Next, choose whether I may also book, and hold your card for it." }`. Saving turns today's level on. The app then opens the permission's page. Leaving that page leaves the level on: Pantopus reserves, and the poster pays.

**The page of the instruction,** `GET /api/ai/deals/:id`: `permission` for a poster's too, in the shape of 09, section 10.1:

```json
{ "state": "hold", "title": "One automatic booking allowed", "line": "Up to $90 on your Visa ending in 4242, until Saturday at 9 AM. Pausing this or changing the task ends it.",
  "open": { "method": "GET", "path": "/api/ai/deals/…/hold-permission" }, "take_back": { "label": "Take this back", "method": "DELETE", "path": "…", "confirm": { "…": "…" } } }
```

`hours`, `{ text, change }`, is there as in 20, section 3. `state: "none"` reads "Book for me too" · "Off. I reserve one helper, and you pay to book."

**The permission's page,** the same three addresses (`GET`, `POST …/preview`, `POST`, `DELETE`) with the fields of 09, sections 10.2 and 10.3, and 20:

- `for: "task"`; it is `"item"` for a thing. It decides where "Change" leads, and nothing else. The proof to ask for is `send.proof`, as today.
- **`labels`**, new, for things too: `{ per_purchase: "For this booking", month: …, hours: "When I may book", change: "Change instructions", too_little: "The month can’t be less than one booking.", proof: "Allow one automatic booking", allowed: "Allowed, once. I tell you as soon as somebody is booked.", taken_back: "Taken back. I reserve one helper, and you pay to book.", confirm: "Allow one booking", changed: "Your task or its instructions have changed. Look at it again first.", page: "Booking permission", words: "What you allow" }`. `allowed`, `taken_back` and `confirm` are what the app says after the yes, after "Take this back", and on the button that asks for the proof; `page` and `words` are the titles of the page and of the exact words. `hours` is the row's and the page's name. They take the place of the words that the apps have themselves today (section 13).
- **`hold.hours` is that of 20, section 2,** with every rule there: opened with 8 AM to 9 PM, `about` on the sheet itself, "Any time" a choice of its own, ranges past midnight, the same checks and refusals. Only the words are a task's:
  - `title` "When Pantopus can book for me"; `any_hour.line` "Comparing, and negotiating where you let me."; `waits_first` "Every booking, with its first 30 minutes.", always, for an app that writes the rest itself while somebody moves the clocks (`waits` is `null` when both days are "Any time"); `waits.line` "Every booking, with its first 30 minutes. With “until 9 PM” the last one is at 8:30 PM."
  - `about` "Pantopus books only from 8 AM to 9 PM unless you change this. You can choose other hours, or turn them off."
  - `any.line` "A booking can come while you sleep. You can still cancel it for free until 8:30 AM, or until two hours before the work if that comes first." The same sentence stands under a range that reaches into the time between 9 PM and 8 AM.
- **Changed later as in 20, section 3:** the same addresses (`…/hold-permission/hours`), the words, the proof, the yes. A new permission takes the place of the old one and keeps the task's key. `HOLD_OPEN` reads "Somebody is booked for this task already." here.
- `reserve` is `null`: the first yes was the level. The page opens on the hold, with `chosen: "ask"`.
- `blocked`: the codes of section 3, beside `SEARCH_PAUSED`, `SEARCH_OVER`, `LIMIT_MISSING` and `NOT_HANDLING`. **`blocked.fix`** says where it can be changed: `"instructions"` (`LIMIT_MISSING`, `NOT_HANDLING`, `TASK_CHANGED`), `"task"` (`SCOPE_UNSAID`, `NO_TIME`), or `null` for every other one: then there is only the way back.
- `hold.title` "Book without asking you?", `hold.option` "Book one helper for me" · "Only for “Leaf cleanup”. Ends Saturday at 9 AM.", `hold.notes`: "Held at once · 30 minutes to cancel free" and "You’re charged when you confirm the work. A late or no-show fee applies as for every task.", `allow` "Verify and allow one booking", `ask` "Ask me before I pay".
- `hold.cards[].why` for a debit card: "Automatic bookings need a credit card for now. …"

**Both verified** (section 3.1): `blocked` is then

```json
{ "code": "NOT_VERIFIED", "line": "To let Pantopus hire for you, we first need to know who you are and where you live. The same goes for everybody you can be matched with.", "fix": "verify",
  "needs": [ { "kind": "home", "title": "Your home", "state": "done", "mark": "Verified", "line": null, "button": null },
             { "kind": "identity", "title": "Your identity", "state": "not_verified", "mark": "Not verified yet", "line": null, "button": { "label": "Verify my identity", "action": "verify_identity" } } ] }
```

- Both rows always, home first; at most one has a button, the next step. An app from before shows `line`. The refusals of `POST …/preview` and `POST …/hold-permission` have `fix` and `needs` beside `error` and `code`.
- `state`: `done`, `missing` (no home yet), `not_verified`, `checking`, `try_again`, `no_match` (the ID's name doesn't fit), `unavailable` (no key, or a limit). `button.action`: `add_home`, `verify_home` with `home_id`, `verify_identity`. While something is checked `line` says what; a postcard on its way keeps its button, for the code.
- `POST /api/identity-check` with `{ platform, back }` answers `{ state, verification_url }`; `back` is `{ deal_id }`, `{ page: "find_work" }` or `null`. `GET /api/identity-check` answers `{ need }`, the identity row, and reads an open check at Stripe again: for whoever comes back. Refusals: `503 IDENTITY_CHECK_UNAVAILABLE`, `429 IDENTITY_CHECK_LIMIT`. Stripe returns to `/app/identity-check?back=…` on the web, and to `/identity-check/done` on the phones.
- Notices, type `identity_check`, with the link of `back`: "Your identity is verified" and "Your ID couldn’t be confirmed".

- **For a helper** it is the same object with "To let Pantopus say yes for you, you and the poster each need a verified home and identity.": as `blocked` on the level "Handle everything" in `levels[]`, with `offered: false` and the sentence in `why`; in `problems[]` with `field: "auto"` when that level was chosen all the same; and as `blocked` on the page of an instruction that has it, else `null`.

**The task,** for its two people only, in `GET /api/gigs/:id`, `GET /api/gigs/:id/my-bid` and `GET /api/gigs/:id/compare`: `automatic_booking`, or `null`:

```json
{ "title": "I booked Alex for you", "line": "Saturday, 10–11 AM · $85 held on your Visa ending in 4242. You haven’t been charged.",
  "free_until": "2027-01-02T01:02:00.000Z", "free_line": "Canceling the whole task is free until 5:02 PM.", "address_from": null,
  "cancel": { "label": "Cancel this booking", "action": "reopen_bidding", "free_line": "Free until the work starts.", "late_line": null }, "why": "Alex confirmed every requirement. It’s the lowest total of the three bids that fit.",
  "receipt": { "label": "See permission and receipt", "method": "GET", "path": "/api/ai/hold-receipts/…", "month": { "text": "$410 of $500", "line": "This month, with this one" } } }
```

The helper's has `title` "Pantopus booked you for Maya", `line`, `address_from` while the address waits, `seen_line` or `null`, `start_from` and `start_line`, and no `why`, `receipt`, `free_until` or month; its `cancel` is "Can’t make it", `worker_release`. `cancel.late_line` is set when it would count as late, else `null`. `cancel.free_line` belongs beside the button, `free_line` apart from it. `cancel` opens today's preview for that `action` and sends today's request.

**From when the helper can start:** `start_from` is a time, or `null` once it is possible: the later of half an hour before the agreed hours and `address_from`. `start_line` is "You can start from 9:30 AM on Saturday.", the sentence that `409 TOO_EARLY` has too, or `null` with it. While `start_from` is ahead there is no button to start, and the line stands in its place.

**While it waits** for the hours or the card, `GET /api/gigs/:id/compare` and the instruction's page have `before_booking: { line, change_hours, asking }`, the line of section 7.1. `asking` is `true` while Pantopus asks the bank, so that nobody takes it for a payment that they had begun by hand; only the poster gets it. `change_hours` is `{ label, method, path, deal_id }` when it waits for the hours, else `null`, as `reservation.change_hours` for a thing.

**The sheet before the tap,** `GET /api/gigs/:g/stop-preview`, for every `action`: `late_line`, the sentence of `cancel.late_line` or `null`, also for canceling the whole task and for a chosen `reason` that isn't late, and `reason_needed`: `true` for `cancel` and `close`, `false` for `reopen_bidding` and `worker_release`. The reasons are still offered there, and the request is taken without one. The database's one rule answers both, and writes it with the request (`gig_stop_is_late`). A helper who was booked by hand reads `late_line` too, because it counts for them.

**One event for every change:** `gig:status-change`, when a permission is given, changed or taken back, when the bank is asked, when it said no, when somebody is reserved instead, at the booking, when it is opened and when it ends. Until the booking it goes to the poster's own open screens alone, whether they are on that task's page or not; a helper and everybody else hear only what they heard before, `gig:bid-update` for a reservation. Pausing everything sends none: an app reads again when it comes back to the front.

**While the bank is asked,** and until a hold that couldn't stay is let go, no answer for the poster shows that offer as `pending_payment`: an installed app would offer to finish a payment that they never began. On `GET …/compare`, `GET …/bids`, `GET /api/v2/gigs/:g/offers` and `GET /api/gigs/received-offers` it has `status: "checking"` and **`being_booked: true`**, and the badge `checking` where the answer has badges. Android gets `status: "declined"` instead on `…/bids` and `/offers` of a task with a list, because 3.0.0 shows "Accept" for a status it doesn't know and nothing but the badge for this one: **an app goes by `being_booked`, never by that status.** On Compare bids `review` is `{ enabled: false, why: "I’m booking Alex right now." }`. Whoever pays, finishes, counters or passes all the same reads `409 BEING_BOOKED`. The helper's own answers stay as they are, and a payment begun by hand is `pending_payment` as before.

**After a refusal** the reason stands in `reservation.line`, in front of "Nothing is held on your card.", and not in `why`, which says why it was this helper. `reservation` keeps its shape: the iPhone can't read one without `pay`, and two apps take the name out of "I reserved Alex until …". Without a reservation it is `ended_reservation`, `{ title, line }`, for a day.

**Also:** `POST /api/gigs/:g/bids/:b/accept` can answer `409 BEING_BOOKED`; `DELETE …/bids/:b` and `…/my-bid` work while the bank is asked; `POST /start` can answer `409 TOO_EARLY`; `POST …/new-time` `409 TOO_SOON`, and the older `POST /reschedule`, which makes the same suggestion. All show `error` as it is.

**For posters:** `POST /api/gigs/:g/booking-seen`, without a body, once the card is on the screen. Sent twice it changes nothing, and for anybody but the poster it answers `404`.

**For helpers:** `read_key` stands on a task's page. The app sends it back, unchanged, with `POST …/bids`, with a change of an offer and with a yes to a counter. It is the key of the task as it was shown when the form opened, never a newer one. From a page that doesn't show the task it sends none: a change leaves the key that is there, and a new offer has none.

**What is there already and stays as it is:** `confirm_note` and `ending` on the task, `hold_note`, `hold_again` and `release_note` on its payment, `blocked` for whoever blocked, `consequences` before a no-show report. Each says what is so for this booking, because the server knows it: `confirm_note` is `null` as long as the poster hasn't opened it.

**Badges:** nothing new. While the bank is asked `checking`, then `booked`. Never `held`, which is a thing's.

**Notices:** the types that are there: `bid_accepted` for the helper and `bid_reserved` for the poster, so that every installed app opens them on the task.

**Taken care of:** the row's line, one card in "Pause all", and in "Done today" the receipt "Booked Alex for $85".

### 12.1 As it is built, where that is more or other than above

Checked against the server on December 27, 2026, on a local server with Stripe's stand-in.

- **The switch.** Without it none of these fields is there at all, and the addresses answer `404`. `read_key` stands on an open task for everybody but its poster's side as soon as at least one person has the switch, so that offers from before somebody allowed anything carry it too.
- **`permission` on the page of the instruction:** `state` is `"hold"` or `"none"`; `null` when the task isn't open, the instruction is paused or over, or "Handle everything" isn't chosen. Why a kind of work can't be booked stands on the permission's page (`blocked: { code, line }`), not in the row. More codes there: `NOT_OPEN` (somebody is chosen already), `TASK_CHANGED` (review the instructions first), `REPEATS`, `TOO_SOON`.
- **`POST …/hold-permission`** takes the same body as for a thing, `reserve: true` included. "Ask me before I pay" sends nothing: `hold: null` answers `400 HOLD_MISSING`.
- **`hold.hours.night`,** `{ from: "21:00", to: "08:00", line }`: the sentence that stands under a range which reaches into that time, for an app that draws it while somebody chooses. `hours_line` (preview) and `line` (preview of other hours) carry it as well.
- **`hold.notes`** can have two more: `key: "others"` (another permission stands) and `key: "offers"` (offers from before the last change, or from an app that doesn't say what was read). A note without `title` has `title: null`.
- **`before_booking.line`** is there whenever a permission stands and nobody is booked, not only while it waits: "I book the best offer on Friday at 4 PM, for $90 at most. Until then I compare.", "I’m booking Alex. This takes a moment.", and an offer that runs out before it could be booked. `change_hours` is set only when the hours are what it waits for.
- **`GET …/compare` while the bank is asked:** `asking: null` isn't sent; every bid's `review` is `{ enabled: false, why }`, and the one that is being booked has `being_booked: true` and the badge `checking`. After the booking `automatic_booking` is there, and `booked.title` has its title, "I booked Alex for you", for an app that knows only `booked`.
- **Added on December 27, 2026, after the first commit for the apps:** `start_from` and `start_line` for the helper, `cancel.free_line` for both, `blocked.fix`, `hold.hours.waits_first` (and `hours.waits_first` where they are changed later), and `labels.allowed`, `labels.taken_back` and `labels.confirm`. Then, with the closed list of all three apps: `reason_needed` and `late_line` in the stop preview, `labels.changed`, `labels.page` and `labels.words`, `deal_id` in both `change_hours`, `before_booking.asking`, the event for every change, the key that stays, and `badge` in a task's receipt. `free_line` and the poster's notice have other words since then. For a thing `labels` and `waits_first` have them too, in the words that the apps show today; `blocked.fix` is a task's alone.
- **While the permission stands** the instruction's page and its row in Taken care of say what Pantopus does now: `sentence` "Pantopus books one helper for you, once, and holds your Visa ending in 4242 for it: $90 at most. It has until Tuesday at 5:15 AM.", and `promise` "I book one helper and hold your card, once, inside what you allowed. Nobody sees your limit."
- **`automatic_booking` for the poster** has `seen` (whether they have opened it). `free_until` and `free_line` are `null` once that time is over, and `cancel` is `null` once the work has started. With "flexible" `free_line` is "Canceling the whole task is free until the work starts." After the poster has renewed the hold, `line` says "held on your card" without naming one.
- **`ended_reservation`** is `{ title: "Alex isn’t booked yet", line: "Your card was declined. Book Alex yourself if it still fits." }` where nobody was reserved instead.
- **Another hour than the task's own start,** where the task names one start and no window, isn't an agreement either: it asks, "Alex named another time than your task."
- **`GET /api/ai/hold-receipts/:id`** for a task: `for: "task"`, `gig_id`, `headings: { price, confirmed, back }`, `badge`, and the fields of a thing. `free_until` is the card's, also after a new time, and `null` once it is over or the booking has ended. A thing's has `for: "item"` and `headings` too.
- **Withdrawing while the bank is asked** answers `200` with "You’ve withdrawn. Nobody was booked." `POST …/abort-accept` is "Take this back" then; when the bank takes longer than ten seconds it answers `409 BEING_BOOKED`, and nobody is booked. Canceling the task answers `503` with a sentence in that case: the app sends the same request again, as after any answer that got lost, and finds it done.
- **Moving a booked task** is a suggestion since WangPantopus/amber-lattice-4729#7637 (`POST …/new-time`): `409 TOO_SOON` comes from there, when it is suggested.
- **The words of the permission** have three additions: "and whose home and identity are verified"; for hours that reach into the night "Half an hour after the booking, or later after one at night, they can read my address …", and for silence "If I first open it after the work is done, I have three whole days from then, or support decides."
- **Support's list** (`GET /api/admin/payment-ops/task-endings`): `why` can be `not_opened` or `no_time`. **Our own mistakes** on work that has begun: `GET /api/admin/payment-ops/task-bookings` answers `{ bookings: [{ id, gig_id, title, poster, helper, amount_cents, payment_status, task_status, hold_ends_at, why: [], found_at }] }`; `POST …/task-bookings/:id` with `{ note }` marks one as looked at.
- **`GET /api/public/deals-in-use`** has `books_helpers_by_itself: true` once anybody has the switch: the privacy page needs its sentence before that.

## 13. The screens

**No new page.** Each of these exists on all three apps. Drawn before it is built, as 17 did it.

| Screen | Web | iPhone | Android | What changes |
|---|---|---|---|---|
| **"Let Pantopus handle it"** | `deals/Instructions.tsx`, `PosterCard.tsx` | `LetPantopusSheet.swift` | `handle/HandleItSheet.kt` | After saving "Handle everything" it opens the permission's page when `levels[].then` is there. No app reads `then` for a poster today, so an installed one goes on as before |
| **The permission** | `deals/hold/AllowPage.tsx` | `Spend/HoldPermissionPage.swift` | `hold/HoldPermissionScreen.kt` | Opens for a poster too, whether the Marketplace is on or not. `labels`. "Change instructions" leads to the poster's sheet, not to the search form, and with `blocked.fix: "task"` the button leads to the task's own form. The hours' sheet and "Change hours" are those that 20 asks for, built once for both |
| **The page of the instruction** | `deals/DealView.tsx` | `Work/DealPageView.swift` | `work/DealScreen.kt` | Draws `permission`, as the buyer's page does. The web's and Android's page for work don't have it; the iPhone reads it for a buyer only (`DealDTOs.swift`) |
| **Compare bids** | `deals/CompareBids.tsx`, `Reserved.tsx` | `Compare/CompareBidsView.swift` | `compare/CompareBidsScreen.kt` | `before_booking` above the list while it waits. Then `automatic_booking` at the top, in the place of `booked`: who, when, `free_line`, **Cancel this booking** with `cancel.free_line`, "Why I chose this one ›", "See permission and receipt" |
| **The task, for its poster** | `gigs/[id]/page.tsx` | `GigDetailView.swift` | `GigDetailScreen.kt` | The same card above the payment. "Cancel this booking" is what is called "Open it for offers again" on the web and "Replace worker" on the phones, and opens the same sheet |
| **The task, for its helper** | `ScopedBid.tsx`, `CompletionFlow.tsx` | `GigViewerBidPanel.swift` | `GigViewerBidPanel.kt` | `title` and `line` of `automatic_booking` in the place of "The poster picked you." and "You were picked, for $85." on the web, and "This bid was accepted" on the phones. Where the address stands later: "The address comes at 4:32 PM." No button to start while `start_from` is ahead: `start_line` stands there. The form of an offer sends `read_key` |
| **Cancel and leave** | `GigStopDialog.tsx` | `GigStopView.swift` | `stop/GigStopSheet.kt` | No new words: the fee and the reasons are the server's. While it is free no reason has to be chosen |
| **The receipt** | `hold/ReceiptPage.tsx` | `Spend/HoldReceiptSheet.swift` | `hold/HoldReceiptScreen.kt` | Opens from a task too (the iPhone's takes a listing's offer today). Its headings come from the server: "What Alex had confirmed", "Price" |
| **Taken care of, "Pause all"** | `takenCareOf/TakenCareOf.tsx` | `TakenCareOfView.swift` | `TakenCareScreen.kt` | Nothing: they draw the server's words for every role |
| **For whoever looks** (web only) | `admin/handovers/page.tsx` | | | A third list, "Bookings", beside "Handovers" and "Late fees" and built like `TaskFees.tsx`: only our own mistakes on work that has begun. Finished work that nobody opened or that has no time stands on "Tasks", the list that is there (`TaskEndings.tsx`), with a reason of its own. `GET` and `POST /api/admin/payment-ops/task-bookings` |

**Words that the apps have themselves and that would be wrong for a helper:** "Per purchase" and "The month can’t be less than one purchase." (all three), "When I may buy" (both phones), "Change search", "Your search", "Allow this for one search" (web and Android), "Back to your search" (iPhone), "Price and delivery", "What the seller had confirmed", "What it had to be" on the receipt.

**Moving a booked task is a suggestion** on every app since 7637 ("Suggest a new time"): it counts once the helper says yes. What the server says of the hold for the new day stands above the button.

## 14. What the code has, and in what order

**There, and used as it is:** the pick and its reasons (`compare.js`), the two hours for everything that can't be booked (`reserve_gig_bid_by_rule`), the open row for one booking (`GigPaymentAcceptance`), the bank's part (`stripe/itemHold.js`, which takes what it asks from the attempt and needs the words of a task beside those of a listing), the month (`person_card_month`), the hours and how they are changed (20), the proof (`allow_item_hold`), all ways to cancel and to end (`gigStopService`, `gigLateFee`, `gigEnding`), the approval of finished work (`gig_completion_original`), the hold's end and its renewal (`gigHold`, `gigHoldRenewal`), the reminders to confirm (`remindToConfirm`, `confirmByTime`), payout.

**Order:** the key of a bid, the free time, the address and the start first, because they change nothing while the switch is off. Then what would hurt the first hold: S1 to S7. Then the permission, the hold and the booking, the second look. The apps last, from drawings made before.

**Before a real card, the founder's alone:** Stripe Identity's live key and webhook in production, without which nobody can be booked by itself; a lawyer reads the words; one booking on staging with a test card; then one small task of their own; the switch.

## 15. The four parts

Each can be handed out as it stands. The numbers of the three apps are the same: A7 means the same thing everywhere, so that one list checks all of them. What an app has to read besides its part: sections 7, 9.1, 12 and 13, and page [20](./20-hold-hours-contract.md) for the hours.

### 15.1 The server

Read all of this page, and [13](./13-spending-rules.md) as it is with WangPantopus/amber-lattice-4729#7603.

**What has to be added.** No new table, all additive.

1. `FeatureFlag` `deal_auto_hire`, off, with the guard of `deal_auto_hold`: for everybody, our own people or a list, and after a stop only with `limits.cleared`.
2. `gig_read_key(Gig)` and `GigBid.read_key`, written only by a request of the helper that carries the key they were shown (section 5.3).
3. `Gig.address_from` (section 8).
4. A mandate for `home_service` with a third `seller_scope`, `task_helpers`; only the new functions accept it.
5. `allow_task_hold`, or `allow_item_hold` with the poster's case: the permission with `gig_id` and `read_key`. The same for `change_item_hold_hours`.
6. `reserve_task_hold`, `settle_task_hold`, `release_task_hold`, `stop_for_task_hold`, the sweep, and the second look (section 11).
7. `services/deals/fixedWork.js`, `services/deals/spend/taskHold.js`, the poster's case in `spend/permission.js`.

**First, what today's code would do wrong with the first booking:**

| # | What must be so |
|---|---|
| S1 | **The second look for things leaves tasks alone.** `holdWatchman.look`, `watch` and `unrecorded` read every payment and intent with `agent_attempt_id` as a purchase. Once an hour they would find faults in each booked task, let its hold go at the bank and turn buying off, with the task still booked and nobody told |
| S2 | **`capturePayment` charges a task's automatic hold by the task's prepared approval** (`gig_completion_original`, `pending`) and by nothing else, instead of asking for `buyer_confirmed_at` (section 7.4). As it is, neither the poster's yes nor the three days can charge it |
| S3 | **One lock for a person, for things and tasks.** Since 7603 one person's holds wait for each other on their `shopping` mandate alone. Hiring has a mandate of its own, and somebody who only hires has none for `shopping`, so a desk and a helper in the same second would both pass "one open" and the month. `reserve_task_hold`, `settle_task_hold`, `reserve_item_hold` and `settle_item_hold` take one more lock, on the person, right after the switch and before anything else |
| S4 | **Each switch ends only permissions of its own kind.** `take_back_over`, every two minutes, and `guard_auto_hold_switch` end each active permission of whoever doesn't have `deal_auto_hold`, whatever it is for: somebody who may only hire would lose theirs within two minutes. `allow_item_hold` and `change_item_hold_hours` ask `item_holds_on`; for a task they ask hiring's switches |
| S5 | **The same turn at the switch.** Hiring shares the advisory lock of `wait_for_item_holds`, beside its own switch's row, so that a stop waits for the holds that are being written and goes ahead of later ones |
| S6 | `follow_item_hold` reads a listing's offer for every payment with `agent_attempt_id`. A task has its own case, or its end is written wrongly |
| S7 | `person_card_month` counts a late or no-show fee as the fee, once `gig_fee.state` is `captured`. `item_rests_until` and `item_problem_overdue` count tasks too |

**Allowing**

| # | What must be so |
|---|---|
| S8 | With the switch off nothing is different anywhere: no answer has a new field, and a task's permission answers `404` |
| S9 | The words stand with this task's fees, the three days, support and the hours as they are, and what is kept is what was read. The proof is for once |
| S10 | Each kind of work of section 3 is refused with its line, before anything is allowed |
| S11 | The hours are those of 20 in everything, with a task's words, and what is said about sleeping names until when it is free |
| S12 | One permission for one task. It never holds for a thing, and changing or ending it leaves every other one alone, whichever of the two switches is on |
| S13 | "Take this back" works at once, also while the switch is off. A pause, a change of the task in anything a helper reads, a change of the instruction, another card, a lost home: each ends it for good |

**Booking**

| # | What must be so |
|---|---|
| S14 | It books the bid that the page recommends, or nobody. The page and the step ask in one function, with the same inputs |
| S15 | Never for more than was allowed, than the limit, than $250; never past $500 in the month with everything paid by card; never while another automatic hold is open, of a thing or a task |
| S16 | Only in the person's hours with the first half hour inside, past midnight and "Any time" too, and never in the minute they begin |
| S17 | Never less than two hours before the work, or before the card can hold until 48 hours after it. The instruction lives long enough for that |
| S18 | Never on an answer from before the last change of the task, words and photos too. A raised price in the same edit, a page that was open since before, and a new offer from an app that sends no key: reserved, not booked. A change without a key leaves the old one, which is never the key of a new text |
| S19 | Never without agreed hours, and never when the helper wrote something that asks for an answer, in the bid or since |
| S20 | Never unless both have a verified home and a verified identity (section 3.1), at every step; never a helper whom Stripe has refused to pay out, one who has other work then, left this task before, or rests |
| S21 | What can't be booked by itself is reserved for two hours as today, with the reason in `reservation.line`. The reason says nothing private about the helper |
| S22 | A stop that comes before the booking wins, at any moment, and nobody hears of a booking. Canceling the task in that moment cancels it. Both ways to withdraw work, `DELETE …/bids/:b` and `…/my-bid` |
| S23 | A hold and a booking are never apart for more than ten minutes. One hold for a permission, one booking for a task, whatever two phones and two servers do. The booking ends the instruction in the same step |

**After it**

| # | What must be so |
|---|---|
| S24 | Both hear it in the step that books, each in their words, with `address_unlocked: false`, and the chat begins with a system line. The helper reads who booked them and that the money is held, never a limit, hours or a permission. Without a payout setup they read "Add your bank account, so you can get your $72.25." too |
| S25 | `automatic_booking` is for the task's two people alone, "Why I chose this one", the receipt and the month for the poster alone |
| S26 | Before `address_from` the helper gets no address, exact point, access notes, special instructions, private answers, postcode or home from any answer, list, map, chat, notice or calendar, and `POST /update-location` answers no minutes |
| S27 | The work can't be started earlier than half an hour before the agreed time |
| S28 | At least 30 minutes free under every policy; after a night booking until 8:30 AM at least. `gig_stop_terms` and `computeCancellationInfo` say the same, and it is what is charged |
| S29 | The helper leaves free until the start. What counts as late, and the thirty days, as in section 9.2. Each reads it before the tap |
| S30 | A move writes the task's time and the agreed hours in one step. No-show times, the 25% and "Please start" go by the agreed hours: `agreedStartOf`, `prepare_gig_fee_capture`, `autoRemindWorker` |
| S31 | "Opened" is what the poster's app has said with `booking-seen`, or a hold that they renewed or placed again, and nothing else. It is kept for every automatic booking; both reminders of section 7.3 go out once |
| S32 | **Silence counts only once the poster has opened the booking.** Opened after "done", it begins three whole days, or none and support when the hold ends sooner. Until it is opened there is no time and no word of one, in the notice at "done", `confirm_note`, `release_note` and the reminders. Finished work without a time, opened or not, is with support a day and a half before the hold ends at the latest, under a reason of its own, and nobody but support ends it from there |
| S33 | A new price is the poster's own tap. A hold that they renew or place again is theirs: when the payment gets another hold at the bank, and only then, the attempt ends, and the second look, the month and "one open" treat it as one by hand (`record_gig_hold_renewal`, `record_legacy_gig_authorization`). Nothing ever holds again by itself |
| S34 | A block before `address_from` ends the booking, without a word that tells it was a block. After it `blockedTasks`, as for every task. A lost home as in section 11 |
| S35 | A booked task can't be moved closer than two hours |
| S38 | A helper whose task was never started is asked twice whether they did it, in time to be paid |
| S36 | "Pause all" says that Alex stays booked, and never lets go |
| S37 | The second look for tasks compares everything section 11 names, with code of its own. A mistake of ours turns both switches off, undoes a booking before the work without a fee, and asks a person after it |

### 15.2 The website

Under `frontend/apps/web/src/components/` where no other folder is named.

| # | What must be so | Where |
|---|---|---|
| A1 | With the switch off, or a server from before, every page is as it is today. A field that isn't there draws nothing | All pages below |
| A2 | After "Handle everything" is saved and `levels[].then` is there, the permission's page opens. Leaving it changes nothing that was saved | `deals/Instructions.tsx`, `PosterCard.tsx`, the composer's `ReviewTask.tsx` |
| A3 | The permission's page opens for a task, whether the Marketplace is on or not. Every word on it is the server's, `labels` too. "Ask me before I pay" is chosen each time it opens. With `blocked` its line stands in the place of the buttons, and under it the way that `blocked.fix` names, or only the way back. "Change instructions" leads to the poster's sheet | `deals/hold/AllowPage.tsx`, `app/deals/[id]/allow/page.tsx`. It is guarded by `useItemDeals()` today, and "Change search" leads to `/edit`, which for a poster is the form for tasks that repeat |
| A4 | The card says from when it can book. A debit card is shown with why, and can't be chosen | `AllowPage.tsx` |
| A5 | The hours are chosen, turned off and changed later as in 20, on the same sheet as for things, with the words that come | `deals/hold/HoursFields.tsx`, in `dev` since 7609 |
| A6 | The words stand in full, and the button after them. Then the proof, then the yes. After a lost answer the page shows what is true when it opens again | `AllowPage.tsx`. The proof is signing in again |
| A7 | The instruction's page draws `permission` for a poster: what was allowed, the hours with "Change hours", "Take this back" with its question | `deals/DealView.tsx`, which never draws it; `TakeBack.tsx` is there from `items/ItemDealView.tsx` |
| A8 | Before a booking: `before_booking`, with "Change hours" when it is there. While the bank is asked: "Checking payment", and no button that pays anybody. After a refusal: the reason in `reservation.line` | `deals/CompareBids.tsx`, `Reserved.tsx` |
| A9 | The poster's card of an automatic booking, on Compare bids and on the task: who, when, how much is held, `free_line`, **Cancel this booking** with `cancel.free_line`, "Why I chose this one ›", "See permission and receipt". It stands without the notice. Once it has stood on the screen as section 7.3 says, the app says so, `POST …/booking-seen`, and never when the page was only loaded | `CompareBids.tsx`; `gigs/[id]/page.tsx` and the second page of a task, `gigs-v2/[id]/page.tsx` |
| A10 | "Cancel this booking" opens today's sheet for `reopen_bidding`. The preview's `late_line` stands before the tap when it is set, and a reason has to be chosen only where `reason_needed` says so | `gig-detail/CompletionFlow.tsx` ("Open it for offers again"), `GigStopDialog.tsx` |
| A11 | The receipt opens from a task, with the server's headings | `deals/hold/ReceiptPage.tsx` |
| A12 | The helper's page: the server's `title`, `line`, `seen_line`, when the address comes, "Can’t make it" with its `late_line`, and `start_line` in the place of the button to start while `start_from` is ahead | `deals/ScopedBid.tsx` ("You were picked, for $85."), `gigs/SetPriceOffer.tsx`, `CompletionFlow.tsx` ("The poster picked you."), the row "Address" of both task pages |
| A13 | An offer, a change of it and a yes to a counter send back the `read_key` of the task as it was shown when the form opened, unchanged; none from "My bids" or a discussion's page | `BidModal.tsx`, `deals/ScopedBid.tsx`, `gig-detail/BidPanel.tsx`, `gigs/SetPriceOffer.tsx`, `my-bids/page.tsx` |
| A14 | Every refusal is shown as it comes: `BEING_BOOKED`, `TOO_EARLY`, `TOO_SOON`. Withdrawing while the bank is asked works | As A8 and A13 |
| A15 | After "done" every line about when a card is charged is the server's: `confirm_note`, `hold_note`, `release_note`, `hold_again`. None is the app's own | `gig-detail/PaymentSection.tsx`, `CompletionFlow.tsx`, `ConfirmCompletionModal.tsx`: there since 7590 to 7595. Look only |
| A16 | The window before a no-show report shows the server's `consequences`, and nothing of its own about a fee | There since 7622: `CompletionFlow.tsx` opens `NoShowModal.tsx` with them. To be played for an automatic booking |
| A17 | Nothing green and no "Booked" on either side before the booking. Badges are the server's | `deals/Badge.tsx` |
| A18 | No word about buying a thing on any of these pages | `AllowPage.tsx`: "Per purchase", "The month can’t be less than one purchase.", "Change search", "Your search". `ReceiptPage.tsx`: "Price and delivery", "What the seller had confirmed" |
| A19 | It scrolls with its button after the permission, and every button can be reached | At 320 px and 200% text, and on a wide window |
| A20 | Moving a booked task shows what the server says of the hold, before the tap | There since 7637: "Suggest a new time", with the server's `rule` about the hold above the button. To be played for an automatic booking |
| W1 | **For whoever looks:** a third list, "Bookings", on `/app/admin/handovers`, beside "Handovers", "Tasks" and "Late fees": our own mistakes on work that has begun, with `GET` and `POST /api/admin/payment-ops/task-bookings`. A booking that nobody opened, and finished work without a time, stand on "Tasks" with their own reason | `admin/handovers/page.tsx`, built like `TaskFees.tsx`; `TaskEndings.tsx` |

### 15.3 iPhone, iPad and the open Duo

Under `frontend/apps/ios/Pantopus/Features/`.

| # | What must be so | Where |
|---|---|---|
| A1 | With the switch off, or a server from before, every page is as it is today. A field that isn't there draws nothing | All pages below |
| A2 | After "Handle everything" is saved and `levels[].then` is there, the permission's page opens. Leaving it changes nothing that was saved | `Deals/Poster/LetPantopusSheet.swift`, `LetPantopusModel.swift` |
| A3 | The permission's page opens for a task, whether the Marketplace is on or not. Every word on it is the server's, `labels` too. "Ask me before I pay" is chosen each time it opens. With `blocked` its line stands in the place of the buttons, and under it the way that `blocked.fix` names, or only the way back. "Change instructions" leads to the poster's sheet | `Deals/Spend/HoldPermissionPage.swift`, `HoldPermissionModel.swift` |
| A4 | The card says from when it can book. A debit card is shown with why, and can't be chosen | `HoldPermissionPage.swift` |
| A5 | The hours are chosen, turned off and changed later as in 20, on the same sheet as for things, with the words that come | `Deals/Spend/HoldHoursStep.swift`, in `dev` since 7614 |
| A6 | The words stand in full, and the button after them. Then the proof, then the yes. After a lost answer the page shows what is true when it opens again | `HoldPermissionPage.swift`, `HoldPermissionModel.swift` |
| A7 | The instruction's page draws `permission` for a poster: what was allowed, the hours with "Change hours", "Take this back" with its question | `Deals/Work/DealPageView.swift`. It would draw it, but `DealDTOs.swift` reads `permission` for a buyer only |
| A8 | Before a booking: `before_booking`, with "Change hours" when it is there. While the bank is asked: "Checking payment", and no button that pays anybody. After a refusal: the reason in `reservation.line` | `Deals/Compare/CompareBidsView.swift`, `ReservedHelper.swift` |
| A9 | The poster's card of an automatic booking, on Compare bids and on the task: who, when, how much is held, `free_line`, **Cancel this booking** with `cancel.free_line`, "Why I chose this one ›", "See permission and receipt". It stands without the notice. Once it has stood on the screen as section 7.3 says, the app says so, `POST …/booking-seen`, and never when the page was only loaded | `CompareBidsView.swift`, `ContentDetail/GigDetailView.swift` |
| A10 | "Cancel this booking" opens today's sheet for `reopen_bidding`. The preview's `late_line` stands before the tap when it is set, and a reason has to be chosen only where `reason_needed` says so | `GigDetailView.swift` ("Replace worker"), `GigStopView.swift` |
| A11 | The receipt opens from a task, with the server's headings | `Deals/Spend/HoldReceiptSheet.swift`, which takes a listing's offer today |
| A12 | The helper's page: the server's `title`, `line`, `seen_line`, when the address comes, "Can’t make it" with its `late_line`, and `start_line` in the place of the button to start while `start_from` is ahead | `ContentDetail/GigViewerBidPanel.swift` ("This bid was accepted — the task details are below."), `GigDetailViewModel+Scope.swift`, `GigLifecycleSections.swift`. The address in words is there since 7619; it has to wait for `address_from` too |
| A13 | An offer, a change of it and a yes to a counter send back the `read_key` of the task as it was shown when the form opened, unchanged; none from "My bids" or a discussion's page | `Deals/Bid/BidFormModel.swift`, `GigViewerBidPanel.swift`, `MyBids/MyBidsViewModel.swift` |
| A14 | Every refusal is shown as it comes: `BEING_BOOKED`, `TOO_EARLY`, `TOO_SOON`. Withdrawing while the bank is asked works | As A8 and A13 |
| A15 | After "done" every line about when a card is charged is the server's: `confirm_note`, `hold_note`, `release_note`, `hold_again`. None is the app's own | `GigLifecycleSections.swift`, `GigTaskWordsSections.swift`, `PaymentRefundDTOs.swift`: all there since 7619. Look only |
| A16 | The window before a no-show report shows the server's `consequences`, and nothing of its own about a fee | `GigLifecycleSections.swift`, with the server's sentences since 7619. To be played for an automatic booking |
| A17 | Nothing green and no "Booked" on either side before the booking. Badges are the server's | The badge of the deals |
| A18 | No word about buying a thing on any of these pages | `HoldPermissionPage.swift`: "Per purchase", "When I may buy", "Back to your search". `HoldPermissionModel.swift`: "The month can’t be less than one purchase." `HoldReceiptSheet.swift`: "Item + delivery", "What it had to be", "until the handover" |
| A19 | It scrolls with its button after the permission, and every button can be reached | On an iPhone, an iPad and the open Duo, at the largest text |
| A20 | Moving a booked task shows what the server says of the hold, before the tap | There since 7646: "Suggest a new time" in `GigDetailView.swift` and `GigLifecycleSections.swift`. To be played for an automatic booking |

One thing to keep in mind: an installed iPhone app can't read a `reservation` without `pay`, so the server never leaves it out.

### 15.4 Android

Under `ui/screens/` of `frontend/apps/android/app`; the models are in the module `data`.

| # | What must be so | Where |
|---|---|---|
| A1 | With the switch off, or a server from before, every page is as it is today. A field that isn't there draws nothing | All pages below |
| A2 | After "Handle everything" is saved and `levels[].then` is there, the permission's page opens. Leaving it changes nothing that was saved | `deals/handle/HandleItSheet.kt` |
| A3 | The permission's page opens for a task, whether the Marketplace is on or not. Every word on it is the server's, `labels` too. "Ask me before I pay" is chosen each time it opens. With `blocked` its line stands in the place of the buttons, and under it the way that `blocked.fix` names, or only the way back. "Change instructions" leads to the poster's sheet | `deals/hold/HoldPermissionScreen.kt`, `root/HoldPages.kt`. It needs `LaunchFeatures.marketplace` and `Need.ItemDeals` today, and "Change search" opens the form for a thing |
| A4 | The card says from when it can book. A debit card is shown with why, and can't be chosen | `HoldPermissionScreen.kt` |
| A5 | The hours are chosen, turned off and changed later as in 20, on the same sheet as for things, with the words that come | The hours of `HoldPermissionScreen.kt` and `HoldDraft.kt`, in `dev` since 7618 |
| A6 | The words stand in full, and the button after them. Then the proof, then the yes. After a lost answer the page shows what is true when it opens again | `HoldPermissionScreen.kt`, `HoldPermissionViewModel.kt` |
| A7 | The instruction's page draws `permission` for a poster: what was allowed, the hours with "Change hours", "Take this back" with its question | `deals/work/DealScreen.kt`. `DealPageResponse` in `DealDtos.kt` has no such field; `items/ItemGoalScreen.kt` draws it for a buyer |
| A8 | Before a booking: `before_booking`, with "Change hours" when it is there. While the bank is asked: "Checking payment", and no button that pays anybody. After a refusal: the reason in `reservation.line` | `deals/compare/CompareBidsScreen.kt`, `Reserved.kt` |
| A9 | The poster's card of an automatic booking, on Compare bids and on the task: who, when, how much is held, `free_line`, **Cancel this booking** with `cancel.free_line`, "Why I chose this one ›", "See permission and receipt". It stands without the notice. Once it has stood on the screen as section 7.3 says, the app says so, `POST …/booking-seen`, and never when the page was only loaded | `CompareBidsScreen.kt`, `contentdetail/GigDetailScreen.kt` |
| A10 | "Cancel this booking" opens today's sheet for `reopen_bidding`. The preview's `late_line` stands before the tap when it is set, and a reason has to be chosen only where `reason_needed` says so | `GigDetailScreen.kt` ("Replace worker"), `gigs/stop/GigStopSheet.kt` |
| A11 | The receipt opens from a task, with the server's headings | `deals/hold/HoldReceiptScreen.kt`, `HoldPages.kt` |
| A12 | The helper's page: the server's `title`, `line`, `seen_line`, when the address comes, "Can’t make it" with its `late_line`, and `start_line` in the place of the button to start while `start_from` is ahead | `contentdetail/GigViewerBidPanel.kt`, `GigSetPricePanels.kt`, `GigLifecyclePanels.kt`. The address in words is there since 7619; it has to wait for `address_from` too |
| A13 | An offer, a change of it and a yes to a counter send back the `read_key` of the task as it was shown when the form opened, unchanged; none from "My bids" or a discussion's page | `deals/bid/BidFormViewModel.kt`, `contentdetail/GigDetailViewModel.kt`, `my_bids/MyBidsViewModel.kt` |
| A14 | Every refusal is shown as it comes: `BEING_BOOKED`, `TOO_EARLY`, `TOO_SOON`. Withdrawing while the bank is asked works | As A8 and A13 |
| A15 | After "done" every line about when a card is charged is the server's: `confirm_note`, `hold_note`, `release_note`, `hold_again`. None is the app's own | `GigLifecyclePanels.kt`, `GigTaskWords.kt`, `PaymentRefundDtos.kt`: all there since 7619. Look only |
| A16 | The window before a no-show report shows the server's `consequences`, and nothing of its own about a fee | `GigLifecyclePanels.kt`, with the server's sentences since 7619. To be played for an automatic booking |
| A17 | Nothing green and no "Booked" on either side before the booking. Badges are the server's | The badge of the deals |
| A18 | No word about buying a thing on any of these pages | `HoldPermissionScreen.kt`: "Per purchase", "When I may buy", "Change search". `HoldDraft.kt`: "The month can’t be less than one purchase." `HoldPermissionViewModel.kt`: "Your search has changed." `StepUpCoordinator.kt`: "Allow this for one search". `HoldReceiptScreen.kt`: "Price and delivery", "What it had to have" |
| A19 | It scrolls with its button after the permission, and every button can be reached | On a small phone at 200% text, and on a wide window |
| A20 | Moving a booked task shows what the server says of the hold, before the tap | There since 7646: "Suggest a new time". To be played for an automatic booking. The fee on that sheet comes from `GET /cancellation-preview` |

## 16. The stories

Played on a local server with a real database and Stripe's test cards, each as both people. The numbers are what each one proves.

1. **Friday, 4 PM.** Three offers; $85 from Alex has everything, $70 from Sam leaves out haul-away. Alex is booked. Maya reads it on the other phone, after a restart, with notices off. Alex reads the area, half an hour later the address, and can't start on Friday. Alex comes, does it, Maya confirms, $85 is charged once, the money goes the usual way. The same with an Alex who has no payout setup: booked, asked for their bank account, and the money waits in the wallet. (S2, S9, S14, S24 to S27, A6, A9, A12)
2. **Maya changes her mind.** After 20 minutes: free, no question, the others still stand. After two hours, canceling the task: 5% on the sheet and 5% at Stripe. The same with "strict" at 20 and 40 minutes, and with "flexible". (S7, S28, S29, A9, A10)
3. **Alex can't come,** after 5 minutes, half an hour after reading the access notes, and three hours before the work. The hold is gone at Stripe each time, Maya reads that nobody is booked, and Sam is neither booked nor reserved. Only the last one counts as late, and not when Maya hadn't opened the booking. (S20, S23, S29)
4. **The task changed.** Alex offers; Maya adds "and the gutters" to the description; then she allows it. Alex isn't booked but reserved, with why. Alex confirms again, she allows it again: booked. The same with a photo, the day, the list; with a raised price in the same edit; with an offer from a page that was open since before the change; and from an app that sends no key. (S13, S18, S21, A13)
5. **"Can you lend me a ladder?"** and "I can only do Sunday" and "$85 cash" in a message, and the same written later in the chat, as a question and in an open discussion: read by Maya first. "Happy to help!": booked. (S19, S21, A8)
6. **What may not be booked,** each one: Need now, a plumber, by the hour, every week, a babysitter, groceries to buy, a list without the haul-away its words name, no day, her mother's address, her shop's task. (S10, A3)
7. **The bank:** a declined card, one that wants the person, silence for eleven minutes with a yes after three and after eleven, a hold that ends too soon, a replaced card. (S17, S21 to S23, A4, A8)
8. **The same second:** Maya pays Sam while the bank is asked for Alex; Alex withdraws on both ways; Alex is booked by somebody else; two servers; a desk at the same moment, for somebody who has bought before and somebody who never has. (S3, S15, S20, S22, S23, A14)
9. **A stop in every gap:** a pause, "Take this back", a block, a change, a canceled task, a lost home and the switch, each before the first step, while the bank is asked, in the first half hour and after it. And the server killed between any two steps. (S5, S13, S22, S23, S34, S36)
10. **The clock:** 8:29 and 8:31 PM; 6 PM to 2 AM on a Friday and on Saturday at 1 AM; "Any time" at 2 AM for work at 9 AM and at 3 PM, and at 7:50 AM; a clock change; the last minute of a month; $420 paid by hand before it, and $4.25 of a late fee. (S7, S15, S16, S28)
11. **Far away:** Saturday's work allowed on Sunday with a Visa and with a Mastercard; an offer that runs out before the card's time; "Compare until" on Sunday for a card that can hold from Wednesday. A booked task moved by two weeks, held again by Maya's own tap, done and paid; and moved to twenty minutes from now. Moved, and never held again: called off two hours before, and both are told. (S17, S33, S35, A4, A20)
12. **Nobody opens the notice.** Alex reads it, is told, stands at the door, and reports it: 25% at Stripe. And a helper who doesn't come, for a task with a window. (S30, S31, A12, A16)
13. **Silence,** with the hold that ends on Wednesday at 10:02 AM. Alex reports the work done on Saturday at 11 AM. Maya has opened the booking and doesn't answer: told, reminded, charged once on Tuesday at 11 AM. The same with "Report a problem" on Monday: not charged, support decides, both ways. The same with a booking that Maya never opened: no time in any word, on support's list on Monday at 10 PM, and neither of the two can end it alone. Opened on Monday at 9 AM: three whole days don't fit before the hold ends, so there is no clock and support decides. With a hold until Friday the time is Thursday at 9 AM, and nothing sets it earlier. Reported done only on Tuesday morning, opened or not: to support at once. Never started: Alex is asked twice, marks it, and is paid. And remote work, opened and not. (S2, S31, S32, S38, A15, W1)
14. **The bigger job, and the longer one.** Alex asks for $110 before starting; Maya agrees; the old hold goes and nothing new is held until she pays. Work that takes longer: a page that only asks for the hold's status changes nothing; then she renews the hold with another card, the second look stays quiet, a desk can be held again, and $85 is charged once. (S1, S15, S33)
15. **Our mistake,** made on purpose, one for each thing the second look compares, before and after the work has begun. And an hour of the second look for things beside ten booked tasks: nothing happens to them. (S1, S37, W1)
16. **A look as a stranger** at every answer: another bidder, somebody at Maya's home, a colleague, somebody signed out, and Alex in the first half hour, on every list, map, chat, notice and calendar. No address, access note, private answer, card, limit, reason or permission. (S25, S26)
17. **Hours, changed late, and two permissions.** It is Thursday, 10 PM, her comparing is over, and Maya reads that Alex can be booked from 8 AM. She changes the hours to "Any time", reads the words, proves who she is, and Alex is booked within seconds, free to cancel until 8:30 AM. She had also allowed a desk: its hours are as they were, it asks her while Alex is booked, and it goes on when buying is switched off for her and hiring isn't. (S4, S11, S12, A5, A7)
18. **Every screen,** on the web, an iPhone, an iPad, the open Duo and Android, at the sizes of A19: opened and left without allowing anything, with a lost answer at each button, and once more with the switch off, with a server from before and with an app from before this. (S6, S8, A1, A2, A11, A17 to A19)

## 17. What this page decided itself, for the founder

Only what people will feel. Each can be changed with a word.

1. **The helper gets the address half an hour after the booking, not at once.** Nobody has looked at who is coming until then.
2. **Decided by the founder: only when both, poster and helper, have a verified home and a verified identity** (section 3.1). Everybody else can still be picked by hand.
3. **Only for the poster's own verified home, or for work that needs no visit.** Not for a parent's house or a shop.
4. **When Pantopus isn't sure, it does what it does today:** it reserves the helper for two hours and the poster pays. It never takes the second best without asking.
5. **A message from a helper that asks for something is read by the poster first.**
6. **The work can be at most 2 days and 18 hours away with a Visa, and 5 days with other cards.** Until then Pantopus compares and books nobody.
7. **At least 30 minutes free, also where the task's own rule is stricter. After a booking between 9 PM and 8 AM, free until 8:30 AM, or until two hours before the work,** because a task has a late fee and a desk doesn't.
8. **The two fees of every task apply here too, and the permission says so:** 5% or 10% for canceling the task late, 25% when nobody is home. The second one is charged without a tap of the poster.
9. **If the poster hasn't opened the booking, the helper can see that,** and is told two hours before the work.
10. **After two late cancellations in 30 days, or one no-show of a helper, nothing is booked by itself for that person for 30 days.** Manual booking stays available. While automatic hiring is off for everyone, leaving a manually booked task does not count toward that limit. The other side is not told.
11. **While one automatic booking is open, no thing is bought by itself,** and the other way round. That follows from "one open automatic hold".
12. **A mistake of ours stops automatic buying and automatic booking together.**
13. **Somebody who moves out keeps a booking that is made,** and is asked once whether it is still right.
14. **Three days without an answer count as a yes only from a poster who has opened the booking.** For every other task silence counts since December 27. Here somebody could be charged for work they never knew of, so a booking that nobody opened goes to support instead, before the hold ends. Support can decide that the card is charged, and the permission says so.
15. **A helper with an older app is reserved, not booked:** only a new one can tell us which version of the task they had read.
16. **A block in the first half hour ends the booking,** though for every other task a block leaves it as it is: the address would open by itself for somebody who was just blocked.

Left out as the design says, until the founder says otherwise: Need now, licensed work, work by the hour.

## 18. Seen in today's rules, for tasks booked by hand too

Not part of this page, and nothing here changes them. Most of what was seen while writing it is repaired in `dev` since (7590, 7592, 7595, 7599, 7600, 7602, 7606, 7622). What is left was given to the sessions that work on tasks, and to the founder where it is a rule of theirs. Where this page needs the same for its own bookings, section 15 says so (S27, S28, S30, S32, S38): one rule for all is better than two.
