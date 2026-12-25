# Before phase 3: what has to be stored, and the smallest way to do it

The design asks for this page before anything negotiates (pages 14, 31 and 32; checklist 32.1 and 32.2). It was written on December 25, 2026 from the migrations and code on `feature/deal-agent`, and from the open Autopilot draft. The live databases were not read: compare them once more before a release.

**In short: three new tables.** `DealThread` (one negotiation), `DealProposal` (each step in it, never changed) and `DealClaim` (what is spoken for). They are server-only, and nothing that exists changes its meaning. The first two are empty until a new switch is on. **Changed:** `DealClaim` also notes what is booked and sold by hand, once the switch is on for anyone (section 5). Bids, offers, acceptances and payments stay where they are and stay the only binding things.

**Built on December 25, 2026** (`supabase/migrations/20261226135414_deal_negotiation.sql`, and a second, smaller step for section 5, `20261226151636_deal_negotiation_quiet_while_off.sql`). Where the code proved this page wrong it was changed, and says so with "**Changed:**".

**The founder's word on new tables.** On December 25, 2026, after new tables were named as something that needs their yes, they wrote: "you don't need to ask me for permission anymore, just proceed with your best capability". These three are built on that. They reach a hosted database only with a release the founder starts.

## 1. What exists, and what it can't promise

| Exists | What it gives | What is missing |
|---|---|---|
| `AgentRule` (kind `deal`) | The owner's private terms, a revision, pause and end | Nothing of the other side; it must never hold shared terms |
| `GigBid` | One payable amount, one counter, its answers and time | A counter overwrites the one before. No history, no turn count, no way to say "for discussion". A row here can be booked and paid |
| `ListingOffer` | The same for items, in dollars, one counter by the seller | The same. `parent_offer_id` is unused and would make a chain of payable offers |
| `DispatchInvite` | One offer per person for a private item, with a digest of its terms | No counter at all, on purpose. Stays as it is |
| `GigPaymentAcceptance` | One checkout per task, under the task's lock | Exactly what a booking needs. Reused, not copied |
| The Autopilot draft: `AgentSpendMandate`, `AgentAttempt` | Spending limits for paying **businesses**, with a category and a list of allowed ones | No second person, no item or task, no shared terms. Not merged and not to be built on. Phase 5 looks again |

So three promises are missing: a history nobody can change, a turn count nobody can reset, and one place that says a goal, an item or an hour is taken, whoever writes.

## 2. The three tables

**`DealThread`**: one negotiation between two people about one thing.

| Column | What it is |
|---|---|
| `id`, `created_at`, `updated_at` | |
| `subject_kind`, `subject_id` | `gig` or `listing`. (`dispatch_item` comes with 4B) |
| `opener_id`, `responder_id` | The two people; for a business, its account |
| `owner_side` | Which of them owns the subject |
| `state` | `open`, `agreed` (both like the last terms; nothing is binding), `committed` (booked on them), `passed`, `expired`, `closed` |
| `ended_reason` | Why it ended, for the server's words: `blocked` and the others read the same to the other person |
| `agreed_revision` | Which offer the yes was about |
| `looked_opener`, `looked_responder` | The newest step each side's instruction has worked out, so that it isn't done twice |
| `told_revision`, `told_end` | What the two were told of, so that a lost notice goes out once and a deleted one never comes back |
| `revision` | The number of the newest proposal. Every write names the one it read |
| `turns_used` | 0 to 4. Only goes up |
| `expires_at` | Never after the task's, listing's or bid's own end |
| `manual_opener_at`, `manual_responder_at` | When that person took over by hand: Pantopus writes nothing more for them here |

One thread for one pair and one subject, for good: opening it again can't start the count again. **Changed:** the unique index is on the pair in either order (`least`, `greatest`), or the other person could have opened a second one. In Gigs the helper is always the opener: a bid that waits is their first turn.

**`DealProposal`**: one step, written once. **Changed:** not only offers. A question, its answer, a yes and a pass are steps too: they need the same history, the same protection from a second tap and the same record of who did it, and there was no other place for a question. Only an offer has a turn. An answer holds the whole offer with the open points filled in, so the newest offer or answer is always everything that is on the table.

| Column | What it is |
|---|---|
| `id`, `thread_id`, `revision` | `UNIQUE (thread_id, revision)` |
| `replaces` | The revision it answers |
| `intent` | `proposal`, `question`, `answer`, `agree`, `pass` |
| `turn` | 1 to 4, only for a `proposal`; `UNIQUE (thread_id, turn)` |
| `sender_id`, `side` | Who, and which side: the side stays when the account goes |
| `origin` | `person`, `agent` or `bid` (sent by hand before the discussion), and `rule_id` with `rule_revision` when an instruction sent it. No foreign key: deleting an instruction changes no step |
| `terms`, `terms_digest` | The packet of page 10 and nothing else: whole cents, times with a zone, keys from the lists, reason codes. No text, no limit, no address |
| `facts_version` | The task's `scope_version`, or the listing's |
| `request_id` | The sender's own id for this tap. `UNIQUE (sender_id, request_id)`: the same one again answers with the first result; with other terms it is refused |
| `expires_at`, `created_at` | |

A trigger refuses every `UPDATE` (but for emptying `sender_id` when the account is gone), and a `DELETE` other than with its thread. The same offer twice in a thread is refused by a unique index.

**`DealClaim`**: what is spoken for.

| Column | What it is |
|---|---|
| `id`, `created_at`, `updated_at` | |
| `kind` | `goal` (one purchase for one goal), `item` (one buyer for one item), `slot` (one job for these hours) |
| `claimant_id`, `rule_id` | Who holds it, and for which goal |
| `subject_kind`, `subject_id` | |
| `during` | For a `slot`: a half-open time range with the person's time between jobs. **Changed:** once, after the end. On both sides it would have asked for twice the time between two jobs |
| `by_hand`, `lane` | **New.** Hours a person books by hand are noted, never refused, also when they overlap. `lane` makes the constraint do that: two by hand never meet, anything meets what Pantopus holds |
| `state` | `held`, `firm`, `released` |
| `thread_id`, `proposal_revision`, `operation_id` | What it was made for, and by which tap |
| `expires_at` | Only a `held` one without a payment can run out |
| `bid_id`, `offer_id`, `payment_id` | The binding record, once there is one |

The database itself refuses a second one, for every writer:

```sql
CREATE UNIQUE INDEX deal_claim_goal ON "DealClaim" (rule_id) WHERE kind = 'goal' AND state <> 'released';
CREATE UNIQUE INDEX deal_claim_item ON "DealClaim" (subject_kind, subject_id) WHERE kind = 'item' AND state <> 'released';
ALTER TABLE "DealClaim" ADD CONSTRAINT deal_claim_slot
  EXCLUDE USING gist (claimant_id WITH =, lane WITH &&, during WITH &&) WHERE (kind = 'slot' AND state <> 'released');
```

The last one is how `Booking` already refuses two bookings at once (`Booking_no_overlap`), so it needs nothing new in the database. It covers midnight, clock changes and two devices without a lock of our own, also when the person has nothing booked yet.

## 3. One way to write

Database functions, `service_role` only. Each is one short transaction, takes its locks in the same order, reads everything again under them, and makes no network call:

1. the sender's own instruction (`AgentRule`) and their pause · 2. the task · 3. the helper's bid · 4. the thread · 5. claims.

**Changed:** the bid before the thread. A bid that is changed by hand holds its own row when the trigger reaches the thread; the other way round the two could have waited for each other. And only the sender's instruction is locked: nothing needs the other side's.

| Function | What it does |
|---|---|
| `propose_deal(subject, sender, counterparty, expected_revision, request_id, intent, terms, …)` | An offer, a question or an answer; revision 0 opens the thread. Checks both people, blocks, the subject, expiry, whose turn it is, four at most, not a repeat, and writes one proposal. Never touches a bid or an offer |
| `answer_deal(thread, expected_revision, sender, request_id, 'agree' or 'pass', …)` | `agreed` or `passed`. Agreeing is "for discussion": it books nothing, and holds the task and the hours for a day at most, or as long as the settled bid waits |
| `take_over_deal(thread, person)` | That person writes by hand from now on |
| `expire_deals()` | Ends what ran out and lets go of its holds, but for a booking whose payment is under way |
| `claim_deal(thread, expected_revision, operation_id, …)` | Takes the task, the goal and the hours, all or nothing. The same operation again answers with the first result. `answer_deal` calls it inside its own transaction |
| `release_deal_claim(claim, reason)` | Only after a verified pass, withdrawal, or an expiry with no payment behind it. A claim whose payment isn't known to be over stays |

**Older apps and hands.** A helper who books by hand is told of an overlap as today, not stopped. Accepting a bid keeps its own functions. From phase 3 a trigger on `GigBid` and `ListingOffer` writes and releases the claim whenever one is accepted, completed, withdrawn or canceled, so a claim made by Pantopus sees them all, whichever app wrote. What a person books by hand goes before anything Pantopus only holds: the hold gives way and its discussion ends. **A checkout that has only begun ends nothing**: most are left again, and settled terms must still stand then. The triggers take note and can never stop a bid, a booking or a sale; `claim_deal` reads the bookings themselves again, and `expire_deals` puts right what a missed note left behind. Triggers on `Gig` (closed, moved, deleted), `UserBlock` (a block ends the discussion at once) and `User` (section 4) do the same for the rest.

**Notices** go out after the commit, each with an id made from the thread and revision, so a second try sends nothing twice. The job looks at the last ten minutes again, in case the server stopped between the two.

## 4. Privacy and how long it is kept

- **Two views.** The participant's: the proposals, whose turn, when it ends. The owner's adds their own instruction and why Pantopus did what it did, read from their own `AgentRule`. No route joins the two sides' instructions, and no function takes both.
- **Limits stay out.** `terms` is checked key by key against a list; an unknown key is refused. A refusal because of a private limit is the same neutral pass as any other, after the same wait, and a pair can open a thread about one subject once.
- **Access.** Row-level security on, no policies, everything revoked from `PUBLIC`, `anon` and `authenticated`, as `AgentRule` has it. Stricter than there: the backend's own role can read, and delete whole threads, but can write only through the functions.
- **Kept** a year after the subject closes when it led to a booking or a sale, else 90 days and as long as the task or item is open. A dispute keeps it until it is settled.
- **An instruction that is over** loses its private numbers, words and place after 30 days, when it leaves its owner's list. The rest of the row goes with its history, after a year.
- **Deleting an account** removes its threads that led to no booking. In a thread that led to a booking the person's id is emptied and the terms stay, as the payment does.
- **Deleting a chat with Pantopus** touches none of it.

## 5. Off, and taken back

A new switch, `deal_negotiation`. Off: no new thread, proposal or claim, the job begins nothing, and people can still read, pass and finish what is under way. Every running instruction with "Negotiate for me" is paused until its owner has read it again, so nothing that came due meanwhile is answered when it is on again.

That holds for what is done by hand too. While the switch is off for everyone (not global, not for the team, nobody listed), the triggers on `GigBid`, `Gig` and `ListingOffer` return at once, unless something is under way for that task or listing, or held for that person: that is still finished and let go. Nothing is lost by it when the switch comes on: `claim_deal` reads the bookings of tasks themselves. **For phase 4A:** a claim on a listing has to read its accepted offers the same way. On again replays nothing. Taking the tables away again is one migration that drops them; no existing row depends on them.

## 6. What has to be seen before anyone gets it

Run on December 25, 2026, once more in full after the last change, against a real local database (Postgres 17, every migration of the branch) and the local backend, with real accounts and with connections that really ran at the same time. "Seen" is what happened, not what the code says.

| Case | Expected | Seen |
|---|---|---|
| Two people agree on one task in the same second | One claim. The other reads "Already taken" and a refresh | One `200`, one `409 ALREADY_TAKEN` with the newest page beside it; one claim |
| One goal agrees with two sellers in the same second | One claim, the other is let go and told | One claim; the second connection is refused by the index. Tried in the table itself: in Gigs a goal is one task, so the case above comes first |
| 11 PM to 1 AM against 12:30 AM the next day | Refused as an overlap, also across a clock change | Refused, and nothing of the refused one stays. 15 minutes after is refused, 30 minutes after (the person's time between jobs) is free. On March 14, 2027, 11 PM to 3:30 AM: 3:15 AM is refused, 4 AM is free |
| Two yeses in the same second to overlapping hours that Pantopus offered for one helper | One | One yes, one `HOURS_TAKEN` |
| A person books by hand what Pantopus only held | The booking goes through, the hold gives way | Beginning the checkout changes nothing for the others. Once it is booked, the other discussions end as `taken` or `hours_taken` |
| A checkout for someone else, or for the helper's own older bid, is begun and left again | The settled terms still stand | Still settled and held, and a third yes is refused |
| The older bid is booked instead of the settled terms | Its own hours are kept | The booked hour, not the settled one |
| A task gets a set price, or changes and changes back | The discussion ends; the instruction waits for a new look | As expected, and its owner hears of it once |
| A note that was lost | Put right | With the trigger switched off for a moment: the next run of `expire_deals` ends the discussion and lets go |
| A second device answers revision 2 after revision 3 exists | `409`, nothing written, the newest shown | `409 TALK_CHANGED` with revision 3 in `talk` |
| The same tap five times, and once with other terms | One proposal; the changed one is refused | Five at once: one offer, five times the same page. The changed one: `422 REQUEST_REUSED` |
| A payment that was begun and lost | The claim stays until the payment is known to be over | After its time ran out the claim is still there, and `release_deal_claim` answers `PAYMENT_UNSETTLED`. Once the checkout is canceled it goes, or goes back to being held when terms are settled. Nobody can pass meanwhile: `BOOKING_BEGUN`. Stripe itself wasn't part of it |
| Pause during a turn, then a block | No further proposal; the other side sees a neutral end | The pause held the instruction's row while the turn waited for it: `STOPPED`, nothing written. "Pause all" and a take-over the same. After the block: "This discussion has ended.", and any further step gets the same answer as after any other end |
| By hand and automatic at the same moment | One | One offer; the other is refused |
| A fifth proposal, and a thread opened again | Both refused | `NO_TURNS`, also straight into the table; `OVER`, from either side |
| A step that is changed or taken out, a limit in the terms, a client that reads or writes | Refused | Refused by the trigger, the check and the grants |
| An older app | Its bid, a counter and its answer work as before; it can't answer an offer | A bid without answers is asked what it includes. A counter by hand ends the discussion, and the older app's yes to it works |
| The switch off while something is under way | Read, pass and finish; nothing new | As expected, after the minute the server keeps switches |
| An account is deleted | Its discussions go; one that led to a booking stays without the name | Made-up accounts, deleted through `DELETE /api/users/account` with the password asked again. **Booked with a payment record: the route refuses (`409 ACCOUNT_RECORDS_RETAINED`), as it does today, and nothing changes.** So a discussion that led to a paid booking can't meet a deletion in the app. With the booking set by hand and no payment record: the account goes, the booked discussion stays without the name and the other person can read it, the open one and the claims are gone |
| A discussion can't be removed while its account is deleted | The account goes all the same | Another connection held its row for five seconds: the trigger gave up after three and warned, the account went, the discussion lost the name and ended when its time was up |
| The switch off for everyone, and a booking and a sale by hand | `DealClaim` stays empty | Empty after a booking, a move, a counter, a closed task and a completed sale. Switched on afterwards: Pantopus is refused those booked hours (`HOURS_TAKEN`). With one person listed, bookings are noted |
| Terms settled while it was on, finished while it is off | Finished and let go | Booked, then let go when the booking ended; what was held for the same person elsewhere still gave way |

**What neither side can learn.** Read as the other person, during and after: every answer about the discussion, the task, Needs you and all notices: no limit, aim, minimum, travel number or instruction. An offer over the limit and one that leaves out a must end in the same words, at the same step. In 20,000 made-up negotiations, two owners who differed only in their secret limit sent exactly the same offers and questions; only the last yes or pass differed. The log has ids and counts, no amounts.

What an offer does tell: the aim and the last offer, once they are made, and one yes or no about the last terms. That is what an offer is.

## 7. Phase 4A: what items add

No new table. The founder's word of December 25, 2026 covers the columns.

| Where | What | Why there |
|---|---|---|
| `Listing` | `item_facts`, `handoff`, `facts_version`, `facts_changed` | What a seller confirmed belongs to the listing. A trigger counts the version, so every way of editing counts |
| `ListingOffer` | `terms`, `facts_version`, `accepted_until`, `accepted_reminded_at` | `amount` stays the whole price; a trigger keeps the parts adding up to it, also through a counter |
| `ListingQuestion` | `fact_key`, `wanted_by`, `fact_state`, `fact_value` | One row for each person who wants to know. `asked_by` holds the seller, so no older read can name a buyer |
| `AgentRule` | Roles `buyer` and `seller` in `config` | The same standing rule as the pilot's. One for each listing and seller, by an index |
| `DealThread`, `DealProposal`, `DealClaim` | `subject_kind = 'listing'`, terms of an item | As planned in section 2. The goal's claim now has its use: one purchase for one goal |

The functions: `accept_listing_offer`, `take_listing_back`, `end_accepted_offer`, `review_listing_offer` (a yes, going back on sale, the end of a week, a correction, each in one step), `propose_item_deal`, `answer_item_deal`, `settle_item_deals` (discussions), `accept_listing_offer_by_rule` (one automatic yes). All are the server's alone. Locks: the instruction, the item, the buyer's offer, the discussion, claims.

Run on December 25, 2026 against a real local database (Postgres 17) and the local backend, with a stand-in for Stripe:

| Case | Expected | Seen |
|---|---|---|
| Two offers accepted in the same second, by hand | One winner | One `200`, one `409`; everyone else declined and told. Four times out of four |
| A yes that stops half way | Nothing of it stays | The item still on sale, the offer still waiting |
| An item put back on sale after a yes | The accepted offer ends with it, and what was begun to be paid is let go | As expected; the first buyer's payment page answers `409` |
| Two that a permission covers and a yes by hand, at once | One winner | One, four times out of four |
| A correction and a yes in the same moment | Never a yes to what isn't so | Whichever came first; the other `OFFER_OUTDATED`, or an accepted offer that is looked at before it is paid |
| $215 for the desk, $15 for delivery | $230 everywhere | On the form, in the offer, in the charge; the fee the seller was shown is the fee that is taken |
| A counter-offer on it | The delivery stays $15 | $225 is $210 and $15 |
| Three people ask the same thing at once | One question | One notice, "Three people want to know", and no name or id in anything the seller reads |
| Page 31, both by their instructions | $330, $410, $370 and loading, $385, yes | To the dollar in the engine; live with $320 to begin with |
| A correction, then another change that is none | Still a correction for whoever hasn't looked | Seen; before the review it was hidden |
| A goal that settled with one seller by the buyer's own tap, and another seller's yes | Refused, without saying why | `409 NOT_NOW` |
| Sold, then on sale again | Nothing holds it | The claim is let go |
| An offer the permission covers, beside terms settled with someone else | It waits for the seller | Still waiting |
| 20,000 made-up negotiations about items | Never over a limit, a fifth offer or a repeat; nothing depends on the limit but the last word | None in 20,000 |
| Four confirmed sales, or five by four sellers | Not enough | Asking prices or "Not enough local evidence." |
| The fifth is given back, not confirmed, or 100 days old | Left out | Left out each time |
| The switch goes off and on while offers come in | Nothing of it is taken automatically | The permission is gone; its owner is told |
| Every switch off | Today's Marketplace | The same fields, the new addresses `404`, and what an app sends of it is left out |

Two fresh reviews read the whole of it afterwards. They found three serious faults (a later change hid a correction; the buyer's page kept proposing the full price beside settled terms; a seller could find a buyer's home by trying distances) and some thirty smaller ones, among them that a held card could be charged after a correction. They are repaired, and the ones that could go wrong for a person were played again. Two stay as they are: the seller sees on the offer that the buyer's card is held but gets no notice of it, and after going back to an older server a question about a fact would stand among the open ones, without who asked or what was answered.

**Not part of it:** real Stripe, a hosted database, phone notifications, many people at once, and the apps.

## 8. What phase 5 stores (5A and 5B)

No new table. `GigBid.sent_by_rule` says which instruction sent a bid, for counting; no route gives it out. A reservation is the claim on the task that was there already, with four columns: its end, the total, the most the poster allowed, and whether both were told that it ended. An item that is held needs nothing new.

Played on December 25, 2026 against a local database and server, with a stand-in for Stripe:

| What | Should | Seen |
|---|---|---|
| Three passes of the job at once, with two searches of one helper and three jobs at the same hour | One yes | One |
| The helper's own tap and the job at once | One bid | One |
| A poster asks $25, then $70, then posts anew at $90 | No automatic yes, and the helper is shown the jobs | None |
| Pause all, the switch off and on, an end that passes in between | Nothing is promised | Nothing |
| The server stops right after a yes is written | Said by the next pass, once | Once |
| The whole job, again and again, while a yes waits | The hours stay kept | At first they were let go within minutes, and two posters were promised the same hours: the clean-up knew only bids that are booked. Repaired before merging |
| Two devices reserve two offers at once | One is reserved | One |
| One device reserves while another books somebody else | One holds the task | One |
| Letting go in the moment it ends, with the job twice | Over once, told once | Once |
| A checkout that is left before the end, and after it | Reserved until the same end; over | As it should |
| "I have it" and "Cancel for free" at once, for an item with a held card | Sold and charged, or let go and nothing charged | Always one of the two |

**Not part of it:** real Stripe, a hosted database, phone notifications, many people at once, and the apps.

## 9. Phase 4B: what private matches add

No new table and no new column: one switch and one index. What belongs to a private thing stays in its own row in Dispatch.

| Where | What | Why there |
|---|---|---|
| `Dispatch.scope_packet` | `item_facts` (what the owner confirmed), `asks` (who wants to know what), `moved_from`, `moved_to` (the listing it was, or became) | The server's own notes on a thing, beside the ones Dispatch keeps there. Every view is built key by key, so none of them is ever answered by itself. `asks` goes when the thing is gone or promised |
| `AgentRule` | A buyer's goal: `watch_id`, `agreed_in`, `before`. A seller's: `private_id`, one for each thing by an index | The pilot's standing rule |
| `Listing` | Nothing. A listing that became private goes to `draft` | |

Writes to `scope_packet` go only over what was read, and are tried again when something else wrote meanwhile.

Run on December 25, 2026 against a real local database (Postgres 17) and the local backend, with a stand-in for Stripe, a seller, two buyers, somebody the seller blocked and a stranger without a home:

| Case | Expected | Seen |
|---|---|---|
| A private desk and a public one that look alike | Two rows, each with its own reference | Two, the cheaper first |
| The blocked viewer and the stranger, by search and by every address | Nothing | Only the public one; `404` at each address |
| Browse, search, suggestions, similar things, the seller's profile, sitemaps | Nothing private | Nothing |
| A goal with only a category | No board | No private match |
| An offer taken back | The owner has none | None, and "No offers yet" |
| Two people want to know the same | One question, no number | One notice, "Someone wants to know" |
| A fact is saved, corrected, and the thing made public | It never goes along | Only suggested; the listing has what was confirmed anew |
| Two taps on "make it public" | One listing | One `201`, one `409` |
| A stop after the old one closed, in both directions | The same tap finishes it | It did |
| A new offer between the review and the tap | Nothing changes until it is read again | `409 AUDIENCE_CHANGED`, the listing still on sale |
| A listing that became private, put on sale again by hand | Refused, whatever the switches say | `409 PRIVATE_NOW` with every switch off |
| The private switch goes off between the yes and the payment | Paid, booked, collected; phase 4A works | As expected; the goal goes on resting |
| The address | The buyer alone, in the pickup's hours, until the handoff | As expected |
| A private sale, paid by card | No price evidence | The comparison is the same before and after |

**Not part of it:** real Stripe, a hosted database, phone notifications, many people at once, and the apps.

## 10. A search of the whole home

No new table and no new column: one more kind of rule (`AgentRule.kind = 'deal_home'`), two small indexes, the switch, and a trigger on `HomeOccupancy` that ends it when somebody moves out, whichever way they leave. It looks for such rows and finds none while the switch is off, and a failure of it never stops anybody from leaving.

| Row | Whose | What is in it |
|---|---|---|
| `role: "shares"` | The owner's | The search and the home. As long as it is there, the search is shared |
| `role: "joined"` | Each person's who joined | The same two, which sharing they joined, a mark for the last thing they were told is reserved, and when it ended. It says "This search has ended" for a month and then goes |

Nothing of the search is copied into either, so nothing old can stay behind. The goal itself has no field for it: taking the sharing back is one row that goes, and a running discussion isn't disturbed. Who was shown the question and who kept theirs separate is kept nowhere.

Run on December 25, 2026 against a real local database (Postgres 17) and the local backend, with an owner, two who live with them, a guest, a seller and somebody who lives elsewhere:

| Case | Expected | Seen |
|---|---|---|
| Somebody at home starts the same thing while a private search runs | Not a word | The same answer, byte for byte, as before that search was there |
| The owner's search by its id, from somebody at home | Not found | `404` at each address, for reading, joining, sharing and ending |
| Shared on two devices at once, joined on two devices at once | Once each | One row each |
| The joined page: a limit of $173, 11 miles, one thing over the limit, one that doesn't say if it is electric | None of it | Only what fits, by price |
| The owner makes an offer by hand | Nothing changes for the others | The same page, byte for byte |
| A private match, for somebody whose home is proven, and for somebody who came by an invitation | Shown to the first alone | As expected, and no word of it to the second |
| Something private is reserved | The same notice as for a public thing | The same |
| A notice waits for the morning, and its reader moves out, or the reservation falls through | It doesn't go out | Dropped both times |
| Moved out and back within a minute, and after the job | Not followed any more, its notice gone | `404`, no notice |
| A seller tells the owner alone that a desk is electric, in public and privately | It stays the owner's | Not in the others' list |
| The owner makes an offer on something that doesn't fit | Nothing shows it | Not in the list. At first it was, repaired before merging |
| A sheet with "Our home's" is confirmed after the sharing was taken back | It isn't shared again | Refused |
| Taken back, deleted, over, the owner moved out or closed their account | "This search has ended", the same each time | The same answer, byte for byte |
| Joined in the moment it is taken back, twelve times | Nothing is left | Nothing |
| A frozen home, the switch off, the search paused, over and deleted | Hidden, hidden, said, said, gone | As expected |

**Not part of it:** a hosted database, phone notifications, many people at once, and the apps.

## 11. Phase 6: what learning, repeating and the weekend plan store

No new table and no new column. One step (`20261226230000_deal_learning.sql`) widens two lists of allowed values and adds the switch `deal_learning`, off.

| Where | What | Until when |
|---|---|---|
| `AgentMemoryItem`, kind `preference` | One remembered preference: which one, in our own words after what ("two furniture purchases"), which sources, whether it is put aside. No item, person, price or place | Until its owner forgets it, or the account goes |
| `AgentRequest`, kind `deal_learning`, one for each person | Which sources are on and since when; "No thanks", "Just this time" and "forgotten" for a preference | With the account |
| `AgentRequest`, kind `deal_again` | An answer to "Would you choose this again?": yes or no, and reasons from a list | A year |
| `AgentRule`, kind `deal_repeat` | The clock, the end, the caps and the terms of something that repeats. What it starts are rows of kind `deal` | Until it is deleted; a month in Off after its end |
| `AgentRule`, kind `deal`, `config` | `learned` (which fields came from which preference), `prefer`, `prefer_time`, `plan`, `repeat_id`, `period`, `quiet` | With the deal |

Suggestions, schedules, counts and the week behind are worked out when somebody looks and stored nowhere.

| Case | Expected | Seen |
|---|---|---|
| Page 22: two purchases with delivery | A suggestion; nothing used before Remember | As expected |
| Pickup only is asked for next | Pickup; the preference stays | As expected |
| A lower price that misses the day | Out, and said why | "The $90 table can’t be there in time." |
| Forgotten on another device, a search running and a preview open | The search goes on without it, the preview is over, and the same search gives the list it gave at first | The same list, item for item |
| Turned on and forgotten in the same moment, twelve times | Never an instruction that rests on it | None |
| Two taps on Remember | One preference | One `201`, one `200` |
| $230 of $400 spent, then the terms are changed | $170 left | $170 |
| Paused while the job starts the next one, ten times | Nothing runs on | Nothing |
| The end is reached | It stops, and stays stopped | Stopped, also weeks later |
| The switch goes off in the middle, and on again | Nothing starts, nothing is made up for | As expected |
| Page 28, to the dollar | $315 possible, $205 booked, $110 to approve, $95 to go | The same |
| 2,000 made-up weekends | No overlap, no job outside the hours | None among 3,011 jobs |
| The switch off | Today's answers | 19 pages compared before and after: the same |

A fresh review read the whole of it afterwards and found fifteen faults, one more came from odd data and one from repairing them; all are repaired and each was played: a forgotten tie-breaker that an open sheet sent back counted as the person's own word; reading a repeating search again started its caps over; tasks posted while it was paused were picked up later; one that was stopped and deleted started again; a poster's cap didn't hold across tasks; a job booked without an hour was missing from the weekend; an older payment that was let go made a good job look disputed; a repeating search for things forgot its must-haves.

**Not part of it:** a hosted database, real payments, phone notifications, many people at once, and the apps.
