# Before phase 3: what has to be stored, and the smallest way to do it

The design asks for this page before anything negotiates (pages 14, 31 and 32; checklist 32.1 and 32.2). It was written on December 25, 2026 from the migrations and code on `feature/deal-agent`, and from the open Autopilot draft. The live databases were not read: compare them once more before a release.

**In short: three new tables.** `DealThread` (one negotiation), `DealProposal` (each offer in it, never changed) and `DealClaim` (what is spoken for). They are server-only, empty until a new switch is on, and nothing that exists changes its meaning. Bids, offers, acceptances and payments stay where they are and stay the only binding things.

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
| `state` | `open`, `agreed` (both like the last terms; nothing is binding), `committed`, `passed`, `expired`, `closed` |
| `revision` | The number of the newest proposal. Every write names the one it read |
| `turns_used` | 0 to 4. Only goes up |
| `expires_at` | Never after the task's, listing's or bid's own end |
| `manual_opener_at`, `manual_responder_at` | When that person took over by hand: Pantopus writes nothing more for them here |

One thread for one pair and one subject, for good (`UNIQUE (subject_kind, subject_id, opener_id, responder_id)`): opening it again can't start the count again.

**`DealProposal`**: one offer, written once.

| Column | What it is |
|---|---|
| `id`, `thread_id`, `revision` | `UNIQUE (thread_id, revision)` |
| `replaces` | The revision it answers |
| `turn` | 1 to 4; `UNIQUE (thread_id, turn)` |
| `sender_id` | |
| `origin` | `person` or `agent`, and `rule_id` with `rule_revision` when an instruction sent it |
| `terms`, `terms_digest` | The packet of page 10 and nothing else: whole cents, times with a zone, keys from the lists, reason codes. No text, no limit, no address |
| `facts_version` | The task's `scope_version`, or the listing's |
| `request_id` | The sender's own id for this tap. `UNIQUE (sender_id, request_id)`: the same one again answers with the first result; with other terms it is refused |
| `expires_at`, `created_at` | |

A trigger refuses every `UPDATE`, and a `DELETE` other than with its thread.

**`DealClaim`**: what is spoken for.

| Column | What it is |
|---|---|
| `id`, `created_at`, `updated_at` | |
| `kind` | `goal` (one purchase for one goal), `item` (one buyer for one item), `slot` (one job for these hours) |
| `claimant_id`, `rule_id` | Who holds it, and for which goal |
| `subject_kind`, `subject_id` | |
| `during` | For a `slot`: a half-open time range with the person's buffer on both sides |
| `state` | `held`, `firm`, `released` |
| `thread_id`, `proposal_revision`, `operation_id` | What it was made for, and by which tap |
| `expires_at` | Only a `held` one without a payment can run out |
| `bid_id`, `offer_id`, `payment_id` | The binding record, once there is one |

The database itself refuses a second one, for every writer:

```sql
CREATE UNIQUE INDEX deal_claim_goal ON "DealClaim" (rule_id) WHERE kind = 'goal' AND state <> 'released';
CREATE UNIQUE INDEX deal_claim_item ON "DealClaim" (subject_kind, subject_id) WHERE kind = 'item' AND state <> 'released';
ALTER TABLE "DealClaim" ADD CONSTRAINT deal_claim_slot
  EXCLUDE USING gist (claimant_id WITH =, during WITH &&) WHERE (kind = 'slot' AND state <> 'released');
```

The last one is how `Booking` already refuses two bookings at once (`Booking_no_overlap`), so it needs nothing new in the database. It covers midnight, clock changes and two devices without a lock of our own, also when the person has nothing booked yet.

## 3. One way to write

Four database functions, `service_role` only. Each is one short transaction, takes its locks in the same order, reads everything again under them, and makes no network call:

1. the instructions of both sides (`AgentRule`), by id · 2. the task or listing · 3. the thread · 4. its bid or offer · 5. claims.

| Function | What it does |
|---|---|
| `propose_deal(thread, expected_revision, sender, request_id, terms, …)` | Checks both people, blocks, the subject, expiry, whose turn it is, four at most, not a repeat, and writes one proposal. Never touches a bid or an offer |
| `answer_deal(thread, expected_revision, sender, request_id, 'agree' or 'pass')` | `agreed` or `passed`. Agreeing is "for discussion": it books nothing |
| `claim_deal(thread, expected_revision, operation_id, …)` | Takes the goal, item or hours, all or nothing. The same operation again answers with the first result |
| `release_deal_claim(claim, reason)` | Only after a verified pass, withdrawal, or an expiry with no payment behind it. A claim whose payment isn't known to be over stays |

**Older apps and hands.** A helper who books by hand is told of an overlap as today, not stopped. Accepting a bid keeps its own functions. From phase 3 a trigger on `GigBid` and `ListingOffer` writes and releases the claim whenever one is accepted, completed, withdrawn or canceled, so a claim made by Pantopus sees them all, whichever app wrote.

**Notices** go out after the commit, each with an id made from the thread and revision, so a second try sends nothing twice.

## 4. Privacy and how long it is kept

- **Two views.** The participant's: the proposals, whose turn, when it ends. The owner's adds their own instruction and why Pantopus did what it did, read from their own `AgentRule`. No route joins the two sides' instructions, and no function takes both.
- **Limits stay out.** `terms` is checked key by key against a list; an unknown key is refused. A refusal because of a private limit is the same neutral pass as any other, after the same wait, and a pair can open a thread about one subject once.
- **Access.** Row-level security on, no policies, everything revoked from `PUBLIC`, `anon` and `authenticated`, as `AgentRule` has it.
- **Kept** a year after the subject closes when it led to a booking or a sale, else 90 days. A dispute keeps it until it is settled.
- **Deleting an account** removes its open threads. In a thread that led to a booking the person's id is emptied and the terms stay, as the payment does.
- **Deleting a chat with Pantopus** touches none of it.

## 5. Off, and taken back

A new switch, `deal_negotiation`. Off: no new thread, proposal or claim, the job does nothing, and people can still read, pass and finish what is under way. On again replays nothing. Taking the tables away again is one migration that drops them; no existing row depends on them.

## 6. What has to be seen before anyone gets it

| Case | Expected |
|---|---|
| Two buyers agree on one item in the same second | One claim. The other reads "Already taken" and a refresh |
| One goal agrees with two sellers in the same second | One claim, the other is let go and told |
| 11 PM to 1 AM against 12:30 AM the next day | Refused as an overlap, also across a clock change |
| A second device answers revision 2 after revision 3 exists | `409`, nothing written, the newest shown |
| The same tap five times, and once with other terms | One proposal; the changed one is refused |
| A payment that was begun and lost | The claim stays until the payment is known to be over |
| Pause during a turn, then a block | No further proposal; the other side sees a neutral end |
| A fifth proposal, and a thread opened again | Both refused |

Results go under this table when they have been run.
