# Promising by itself: what the server gives, and what the apps say

**For:** the web, iPhone (with iPad and the open Duo) and Android builds of phase 5, as far as it goes without money: parts 5A and 5B of the design's page 21. Build from this page.
**The design:** [Revision 2](./design-revision-2.html), pages 12, 13, 21, 25 and 26. **Why something is as it is:** [README.md](./README.md), decisions 58 and later.
**Server code:** `backend/services/deals/accept.js`, `supabase/migrations/20261226231500_helper_accepts_work.sql`.

## Changes

Anything that changes after December 25, 2026 is listed here with its date and reason. Fields are added, not renamed.

## 1. In short

- **A helper may let Pantopus say yes to jobs.** They name how many. Each yes is an ordinary bid that waits: the poster still picks and pays. Nobody is charged by it.
- **Nothing here touches a card.** A hold or a charge without the owner's tap (the design's 5C and 5D) isn't built and has no switch.
- Rules decide, never a model. What is in doubt stays a match for the helper to answer.
- **Never shown to the other side:** the minimum, the travel numbers, how many jobs were allowed, and that a job was passed over.

## 2. The switches

| Switch | Opens | Needs |
|---|---|---|
| `deal_auto_work` | "Handle everything" on a helper's search | `gig_scope`, `deal_agent`, `taken_care_of`; sending settled bids also needs `deal_negotiation` |

Off: `automatic.offered` is `false` (don't draw the row), and a permission that was given is taken back and its owner told. On again: it has to be given again; nothing that came meanwhile is answered.

## 3. "Handle everything" for a helper's search

The sheet of "Find work for me" (contract 02, section 9, and with "Negotiate for me" contract 05, section 7) has one more choice, from the preview's `automatic`:

```json
"automatic": { "title": "Handle everything", "line": "Say yes to jobs that fit, as many as you choose. The poster still picks and pays.", "offered": true, "why": null, "most": 5 }
```

- It is a switch, off each time the sheet opens for a new permission (decision 56). On, it asks **"How many jobs, at most?"**, 1 to `most`. The term is `auto: { "most_jobs": 2 }`, or `null`. It counts for this one search only: "Repeat this" (contract 10) starts the next one without it, and says so.
- It works with "Find jobs for me" (yes to posted prices) and with "Negotiate for me" (settled bids too).
- It needs a minimum for an hour, what they do and bring (`covers`, drawn from `covers_options` as in contract 05), a trip that isn't nothing, and payouts set up. What is missing is a problem with its `field` and its line; `code: "payout_onboarding_required"` opens the Wallet.
- **Before the button, the whole of `allowed`, `never`, `others_see` and `ends_line`.** They are the permission. The summary has "Say yes for me · Up to two jobs".

**What it says yes to.** A job at a posted price that leaves the minimum after fee and travel, in the helper's hours, with the time between jobs kept on both sides, asking only for what they said they do, with a day and a length, posted at least five minutes ago, by an adult with a verified home. With "Negotiate for me", also the bid two people settled, five minutes after they did.
**What it never says yes to:** Need now, licensed work, work by the hour or open to offers, a job that repeats, looking after a child, anything asked for in words alone (tools, a deposit, insurance, special instructions), something that starts within three hours, a poster it has said yes to before, and for a week a poster who asked for less than the minimum.

**What the helper sees of it**

- The deal's page has `yeses[]`, newest first: `{ gig_id, bid_id, title, line: "$60 · Saturday, January 2, 9–10 AM", state, state_line, link }`. `state` is `waiting` ("They pick by Sat at 11 AM. Nothing is booked yet."), `asked` ("They asked for a change. Answer them yourself.") or `booked`. It stands above the matches, under **"I said yes to"**, also while the search is paused or over. A row opens the task, where today's "Withdraw" takes the yes back, free, until the poster picks.
- Its `line`: "I said yes to one job. The poster picks." Its `promise`: "I say yes only inside what you allowed. The poster picks and pays."
- A notice for each: "I said yes to a $60 job" · "Rake leaves, Saturday, January 2, 9–10 AM. Maya still picks and pays. You can take it back until then."; for a settled bid "I sent your $75 bid". A receipt on Taken care of: "Said yes for you: Rake leaves".
- When a booked one is called off by either side, or the switch goes off, it stops: "I won’t say yes by myself", with why. `terms.auto` is `null` again.

**What the poster sees.** The same offer as from anyone, and who wrote it: `by_pantopus: true` on the bid in `GET /api/gigs/{id}/bids` and Compare bids, there also `by_line: "Pantopus, for Alex"`. Draw it under the name. Everything else about picking and paying is today's.

## 4. Rows, notices, links

- **Taken care of:** no new kind of row. The search's row has the line above and the same controls.
- **Notifications:** `deal_said_yes` and `deal_auto_off`, as every standing task's. The poster's are today's (`bid_received`, `first_bid_received`).
- **Links:** `pantopus://gigs/{id}` for a yes, `pantopus://deals/{id}` for the search.

## 5. Screens to draw

1. The sheet with "Handle everything" on: how many jobs, and the two lists before the button.
2. The search's page with yeses that wait, one that is booked, and the matches under them.
3. "Pantopus, for Alex" on a bid in the list and in Compare bids.
