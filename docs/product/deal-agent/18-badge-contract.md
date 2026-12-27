# One badge for every deal: what the server gives

**For:** the web, iPhone (with iPad and the open Duo) and Android. **The rule:** [17-founder-review.md](./17-founder-review.md), 1.4. It replaces every status word an app made up for a deal.
**Server code:** `backend/services/deals/badge.js`, the only place that decides one.

```json
"badge": { "key": "held", "label": "Card held · $230", "tone": "blue" }
```

- Draw `label` in the color of `tone` (`gray`, `blue`, `amber`, `green`), small. Never make one up, never translate `status`, `state` or `payment` into one, and never keep one: read the page again after every action.
- The sentence beside it goes on saying what to do.
- `badge: null`, or no `badge`: there is no deal yet, it is an ordinary task, or it is another offer on a private match after a yes (below). Draw none. So `offers[].badge` can be `null` in an inbox too.
- A `key` you don't know is drawn like any other, by its `label` and `tone`.
- **The two sides can have different ones at the same moment:** what waits for one of them is "Ready for approval" there, and "Offer sent" or "Discussing" for the other.

| `key` | `label` | `tone` | When it is true |
|---|---|---|---|
| `attention` | Being looked at | amber | A person at Pantopus looks at it, or the payment is disputed |
| `checking` | Checking payment | gray | The bank hasn't answered yet, or it couldn't be read |
| `canceled` | Canceled | gray | Somebody called it off, or the money was given back. The same whoever did it and why, a block too |
| `ended` | Ended | gray | The time ran out, it went to somebody else, or it was withdrawn or passed on before anybody said yes |
| `completed` | Completed | green | It is over and nothing is open: work that was confirmed, a sale two days after "Paid", something free or paid in person once it is marked done |
| `paid` | Paid | green | The bank has confirmed the payment of an item, for the two days in which "Something is wrong" is still there |
| `ready` | Ready for pickup, Ready for delivery | blue | **For whoever receives it only**, from half an hour before an agreed hour, until it is paid, or until the seller is asked whether they still have it, or says that the buyer has it: then "Card held" again. The time is the server's. Without an agreed hour it never comes |
| `booked` | Booked | green | The work is confirmed; a private match's pickup is |
| `held` | Card held · $230 | blue | The bank has confirmed the hold and nothing is charged. A seller stays on it until "Paid" |
| `reserved` | Reserved · Payment needed | amber | A yes was given and no money is held, also while the payment page is open, and again when the bank has ended a hold. Paid in person it stays so until it is marked done |
| `reserved` | Reserved | blue | The same for something free on a public listing. **And for the buyer only,** while Pantopus holds the card by itself: it waits for their hours, or the bank is being asked. There is nothing for them to do then. The seller reads "Reserved · Payment needed" meanwhile, since no money is there. Ends the wait without a hold, the buyer reads that again, too |
| `approval` | Ready for approval | blue | This person's decision is what is missing: a bid to look at, an offer or a change to answer, settled terms to send, a bid or offer to look at again after a change, work that is said to be done |
| `sent` | Offer sent | gray | This person's own bid, offer or automatic yes is out and can be accepted without asking them again. A seller's counter-offer too |
| `discussing` | Discussing | gray | They talk about terms, and nobody has an open offer or bid |

- **This is the order: the first that is true wins.** The server has decided it already. Some exceptions, each because an answer is missing that only one person can give: work the helper reported done is "Ready for approval" for the poster and stays "Booked" for the helper; and a private pickup whose collector asks for another time is "Ready for approval" for its owner and stays "Booked" for the collector, whose agreed time holds until the owner says yes. (A third, off until `deal_reserve` is on: a sale with a card held for which the other one suggests a new time, 09-commitment-contract.md, section 11.1. It is "Ready for approval" for whoever has to answer.)
- **After a yes, private matches and tasks differ, for a reason.** Another offer on a private match can't be accepted while one was said yes to, so it has no badge. Another bid on a task keeps "Ready for approval" while a helper is reserved, because the poster can release the reservation and book that one. On a public listing there is no such case: a yes declines the other offers.
- **`line`** is there only where money went back: "Your $85 was given back." Show it under the badge.
- Work that the helper says is done is "Ready for approval" for the poster, and stays "Booked" for the helper.
- A poster who asked for a change on a bid reads "Discussing": they still book by hand afterwards.

## Where it stands

| Page or row | Field |
|---|---|
| `GET /api/gigs/{id}/compare` | `bids[].badge`, `bids[].talk.badge`, `talks[].badge`, `reservation.badge` |
| `GET /api/gigs/{id}/bids`, `…/my-bid`, `/api/gigs/my-bids`, and what every step on a bid answers | `bid.badge`, on tasks that say what they include. `my-bid` also `reservation.badge` |
| `GET /api/gigs/{id}/bids/{b}/reservation` | `receipt.badge` |
| `GET /api/gigs/{id}/talks` and `…/talks/{t}`, `GET /api/listings/{id}/talks` and `…/talks/{t}` | `talks[].badge`, `badge` |
| `GET /api/listings/{id}/offers` | `offers[].badge`, while `view` is there. It is the badge of `reservation` and `reservation.now` too: those have none of their own. `reservation.pay.title` goes with it: "Reserved" while Pantopus holds the card by itself |
| `GET /api/listings/{id}/inbox`, `…/private/{id}/inbox` | `offers[].badge`, `talks[].badge`. On a private match `null` for another offer while one was said yes to, because it can't be accepted then; and "Ready for approval" when who collects it asks for another time |
| `GET /api/listings/selling` | `items[].badge`: of the offer that waits for an answer, else of the one that was promised; `null` without either. `items[].offers[].badge`: `null` for another offer on a private match while one was said yes to, because it can't be accepted then |
| `GET /api/ai/deals/{id}` | `offers[].badge`, `talks[].badge`, `yeses[].badge`, and `proposal.badge`, "Ready for approval": what it waits for is a decision, also at the seller's own price. A row of `matches[]` or `ask[]` has none |

- **What a search or an instruction does** ("Looking", "Paused", "Ended") is no status of a deal and keeps its line, on its page and in Taken care of.
- **A row of Taken care of has `badge` only when this person's decision is what is missing** (84A), else `null`: "Reserved · Payment needed" for a helper that Pantopus keeps for them or a purchase they haven't paid; "Ready for approval" for settled terms that are theirs to send or to accept, and for a bid or an offer that fits, unless Pantopus still discusses or chooses by itself. What only fits a buyer's or a helper's search has none. Those rows stand first in `coming_up` already, a reservation before the rest: keep the order. One that repeats carries the badge of the one it started.
- **A bid that is reserved** is "Reserved · Payment needed" everywhere, for the helper (`my-bid`, `my-bids`) and in the poster's list, not only on the reservation.
- **Whoever follows a search of the home** gets no badge: "Payment needed" would tell them where the owner's payment stands.
- **On a discussion's page `status.label` is the badge's label** now. "FOR DISCUSSION", "TERMS SETTLED", "AGREED" and the others are gone; `status.line` goes on saying what to do.
- `status`, `state` and `payment` stay in the answers for what an app has to do, not for what it says.
