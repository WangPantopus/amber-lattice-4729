# What counts toward the limit

What Pantopus has promised or may have to answer for on paid Crew Days is added up before anything new is taken. One rule decides
about every card payment of a visit, whatever its state is called: **it is in exactly one place.** Too much for a moment is right,
too little never is. The code is `unsettledHolds` in `backend/services/crewDay/money.js` and `promised` in `paidRoutes.js`.

## The payment

| Our own payment | Where it counts |
|---|---|
| `canceled`, `authorization_failed`, `refunded_full` without a capture on record | nowhere: its bank has said that nothing of it is left |
| any state with `captured_at` | as a charge, by itself, for as long as `commitment.counts` says; given back in full: not at all |
| every other state without `captured_at`, `capture_pending` and an unfinished `captured_hold` among them | as a hold that may stand, by itself, also two on one bill |
| none is known, and its bill is still open | the bill, once: its card check has no answer yet |
| none is known, and its bill is closed | nowhere |

## The visit

| The visit | Its own line | A hold that may stand |
|---|---|---|
| reserved, nothing paid yet | its price | the line stands for one payment that is proven to be its own; every other counts beside it |
| is reserving right now | its price | every one counts beside it |
| done or its payment failed, its own bill captured in full, no hold being let go | none, the charge is it | every one counts beside it |
| paid, cancelled, declined, refunded | none | every one counts |
| the same, and it remembers a lost hold | that hold, once | every other counts beside it |

**Partly refunded:** the charge counts in full, not less what went back, because the limit is about what may still be asked back. Only
whether a visit is paid in full is decided by what we kept: after a partial refund that falls short of its price, so a done visit that
isn't marked paid counts beside its charge. These two sums, gross for the limit and net for the proof, stay apart.

A line stands for one payment, the larger sum counts. Extra work has a line for each hold of its own until its bill was captured, and one
while it is being approved.

**Proven** is only: the hold the visit names while it stands, the mark that lets its hold go, or the bill's own id, which is worked out from
what it is for before the bank is asked (`money.billOf`). Never an equal sum, never a time. What nothing says counts beside.

## A hold that is being let go

- Its payment may stand: that payment counts, and the visit's line stands for it.
- Our record says that it ended: only its bank can say so. It counts until the mark is gone.
- Its money was taken, and no capture is on record: it counts, and a visit still to come counts beside it. That holds from the moment its bank said so, also where
  nobody on staff could be told yet or the visit couldn't be written: the record `hold_unknown` has it first.
- Its money was taken, and the capture is on record: the charge counts, once, and the mark adds nothing. A visit still to come counts beside it.
- **Several at once:** each has an answer of its own. It is asked, told to staff and counted by itself, and leaves the list as soon as its own bank has said that
  nothing is left of it. What our record says of another one beside the mark is no proof either: it counts until then.
