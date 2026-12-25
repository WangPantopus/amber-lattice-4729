# One badge for every deal: what the server gives

**For:** the web, iPhone (with iPad and the open Duo) and Android. **The rule:** [17-founder-review.md](./17-founder-review.md), 1.4. It replaces every status word an app made up for a deal.
**Server code:** `backend/services/deals/badge.js`, the only place that decides one.

```json
"badge": { "key": "held", "label": "Card held · $230", "tone": "blue" }
```

- Draw `label` in the color of `tone` (`gray`, `blue`, `amber`, `green`), small. Never make one up, never translate `status`, `state` or `payment` into one, and never keep one: read the page again after every action.
- The sentence beside it goes on saying what to do.
- `badge: null`, or no `badge`: there is no deal yet, or it is an ordinary task. Draw none.
- A `key` you don't know is drawn like any other, by its `label` and `tone`.
- **The two sides can have different ones at the same moment:** what waits for one of them is "Ready for approval" there and "Discussing" for the other.

| `key` | `label` | `tone` | When |
|---|---|---|---|
| `discussing` | Discussing | gray | Nothing is committed, and it isn't this person's turn |
| `approval` | Ready for approval | blue | This person's answer is what is missing: a bid to look at, an offer or a change to answer, settled terms to send, a bid or offer to look at again after a change, work that is said to be done |
| `reserved` | Reserved · Payment needed | amber | An accepted offer or a reserved helper, and no money is held, also while the payment page is open |
| `held` | Card held · $230 | blue | The bank has confirmed the hold. Also while a seller is asked whether they still have it |
| `ready` | Ready for pickup, Ready for delivery | blue | From the handover time on, while the card is held. The time is the server's |
| `booked` | Booked | green | The work is confirmed; a private match's pickup is; something free is promised |
| `paid` | Paid | green | The bank has confirmed the payment of an item, for the two days in which "Something is wrong" is still there |
| `completed` | Completed | green | It is over and nothing is open |
| `checking` | Checking payment | gray | Nobody can say yet, or it couldn't be read |
| `attention` | Being looked at | amber | A person at Pantopus looks at it, or the payment is disputed |
| `canceled` | Canceled | gray | An agreed one was called off. The same whoever did it and why, a block too |
| `ended` | Ended | gray | It ran out, was passed on, withdrawn or declined, or the money was given back |

## Where it stands

| Page or row | Field |
|---|---|
| `GET /api/gigs/{id}/compare` | `bids[].badge`, `bids[].talk.badge`, `talks[].badge`, `reservation.badge` |
| `GET /api/gigs/{id}/bids`, `…/my-bid`, `/api/gigs/my-bids`, and what every step on a bid answers | `bid.badge`, on tasks that say what they include. `my-bid` also `reservation.badge` |
| `GET /api/gigs/{id}/bids/{b}/reservation` | `receipt.badge` |
| `GET /api/gigs/{id}/talks` and `…/talks/{t}`, `GET /api/listings/{id}/talks` and `…/talks/{t}` | `talks[].badge`, `badge` |
| `GET /api/listings/{id}/offers` | `offers[].badge`, while `view` is there. It is the badge of `reservation` and `reservation.now` too: those have none of their own |
| `GET /api/listings/{id}/inbox`, `…/private/{id}/inbox` | `offers[].badge`, `talks[].badge` |
| `GET /api/listings/selling` | `items[].badge`: of the offer that waits for an answer, else of the one that was promised; `null` without either. `items[].offers[].badge` |
| `GET /api/ai/deals/{id}` | `offers[].badge`, `talks[].badge`, `yeses[].badge`, and `proposal.badge` where a person suggested or settled something. A match nobody spoke about has none |

- **What a search or an instruction does** ("Looking", "Paused", "Ended") is no status of a deal and keeps its line, on its page and in Taken care of.
- **Whoever follows a search of the home** gets no badge: "Payment needed" would tell them where the owner's payment stands.
- **On a discussion's page `status.label` is the badge's label** now. "FOR DISCUSSION", "TERMS SETTLED", "AGREED" and the others are gone; `status.line` goes on saying what to do.
- `status`, `state` and `payment` stay in the answers for what an app has to do, not for what it says.
