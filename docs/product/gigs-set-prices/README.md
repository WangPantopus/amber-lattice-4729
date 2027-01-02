# Gigs: set prices instead of bidding

The founder asked on December 23, 2026 whether bidding is needed, and said "Yes, build it" to the version below the same
day. Gigs itself is still off (`open_gigs`); nothing here shows until that key is on.

## What a person sees

There are three ways to post a task. The screens and notices for the first two say offer, yes, pick and pass, never bid.

| Way | Who sets the price | Who gets the job |
| --- | --- | --- |
| **Set price** (what the composer opens on) | The poster, beside a typical range for the kind of job and how long it takes | The poster picks from the people who said "I'll do it for $40" |
| **Need now** | The poster | The first person with a verified home who accepts |
| **Get quotes** (licensed or large work) | Each helper | The poster picks a quote |

- **One other price, once.** Under "I'll do it for $40" a helper can suggest a higher price with a reason. The poster
  accepts or passes. There is no counter-offer. Nobody can offer less than the posted price, so helpers never undercut
  each other. After a pass the helper can still say yes to the posted price.
- **Twelve hours to pick, never overnight.** An offer lapses 12 hours after it was made (or at the task's deadline); one that
  would lapse between 9 PM and 11 AM for the poster lapses at 11 AM instead. The poster is reminded 3 hours before; the helper is told when it lapses, so nobody is left waiting.
- **Verified homes first.** The poster's list puts people with a verified home first, then the posted price before a
  suggested one. Someone with no finished tasks reads "New here", not "100% reliable".
- **Need now holds the money at once.** The poster picks a saved card while posting. When a helper accepts, the amount is
  held on that card in the same step, and the helper sees that it is held. If the bank refuses, the poster is asked to fix
  the payment and the helper is told not to set off yet.
- **Need now has an end.** The server sets it as the task is posted, for every app version: 30 minutes, or the time "Respond within"
  was set to, and it stands in `deadline`. A closing time the poster typed stays, and a Need now that starts later than that gets none.
  Neither an edit nor the same request sent again starts it over. From that minute nobody can take the task and no answer says "open". The
  round each minute (`jobs/needNowRound.js`) closes it and tells the poster once: nobody is on the way, nothing was held. They can
  schedule it for later or leave it closed; Pantopus never posts it again by itself (`services/needNow.js`). Need now tasks posted before this have
  no end and get none. When a new price is agreed, an end less than 12 hours away moves: the task then ends with the helper's offer.
- **The address comes with the held money.** On a paid Need now the helper reads the area at once, and the address, the entry notes and
  the private answers once the bank holds the amount: "You see the address as soon as the money is held." A free one opens as it is
  taken. Every place asks `services/taskAddress.js`.
- **A Need now whose money can't be held ends 16 minutes after the last try of a card** (the first is when it is taken): after that no
  answer can come any more. Both people read that time in `hold_note` on `GET /api/gigs/:id/payment` (`hold_ends_at` is the same moment), and
  the round each minute lets the helper go (`services/gigHoldEnd.js`, the same step as the hourly one). It tries no card. When the
  bank's answer was lost, both read that, and the round asks Stripe each minute what became of the hold. The end stays the same.
- **Bigger than described.** Before starting, the helper can ask for one new price, once a task. If the poster agrees, the
  old hold is released and the poster pays the new price through the usual accept step. If not, the helper does it for the
  agreed price or leaves with the reason "bigger than described". Leaving before the start leaves no mark. A visit that two
  people agreed on in private (`private_visit`: a helper asked again, a visit of a repeat) keeps its price: the apps don't
  offer the ask, and the server answers 409 `PRICE_CHANGE_UNAVAILABLE` to an ask and to a yes, and closes the ask.

- **The bank account comes last.** Nobody needs one to offer or to take a paid task (the founder, December 27, 2026). Whoever
  is picked and can't be paid out yet reads it in "You were picked!", on the task and in the wallet: "Add your bank account,
  so you can get your $34." The work goes on without it and the money waits in their wallet. They hear of it again when the
  money arrives, three days later, then once a week four times, then once a month. The poster reads nothing of it. The words and the button come from the
  server (`services/payoutSetup.js`); the button opens Stripe with the name, email and phone filled in. Stripe asks for a phone code,
  a birthday, an address, the last four digits of the social security number and a bank account, and pays nothing out before it
  knows them. Only somebody whom Stripe has refused for good can't offer or take a paid task (`payeeRefusal`).

## Rules for the server and the apps

`backend/services/gigPriceRules.js` decides which way a task was posted and every reply carries it as `price_style`:
`set_price`, `need_now`, `quotes`, or `open_bids` (the older bidding: a task with no price, an hourly rate or "open to
offers"). The apps read that field and never work it out themselves. The older bidding code stays for `open_bids`; the
composers no longer make one.

| Call | What is new |
| --- | --- |
| `GET /api/gigs/price-benchmark?category&lat&lng&duration_hours` | With `duration_hours`: finished tasks nearby of about that length when there are 3 or more (`source: "local"`), else our starting range (`source: "estimate"`), and up to three amounts for the buttons (`suggested`). Without it, as before. |
| `POST /api/gigs`, `POST /api/gigs/magic-post` | `hold_payment_method_id`: the saved card (an `id` from `GET /api/payments/methods`) for a paid Need now (`engagement_mode: "instant_accept"`). Without one: 400 `CARD_REQUIRED`; past its date: 400 `CARD_EXPIRED`. A set price is `engagement_mode: "curated_offers"`, `pay_type: "fixed"` and a price above 0; quotes are `engagement_mode: "quotes"`, `pay_type: "offers"`. |
| `POST /api/gigs/:id/bids` | On a set price: the posted amount is a yes. A higher amount needs a `message` and is allowed once (409 `PRICE_ALREADY_SUGGESTED`). Without one: 400 `REASON_NEEDED`. A lower one: 400 `BELOW_POSTED_PRICE`. `at_posted_price: true` answers 409 `PRICE_CHANGED` if the price moved. On Need now: 409 `ACCEPT_INSTEAD`. |
| `GET /api/gigs/:id/bids`, `GET /api/v2/gigs/:id/offers` | Each offer has `posted_price`, `is_suggested_price`, `bidder_verified_home`, `bidder_is_new`, `expires_at`; sorted as above. |
| `GET /api/gigs/:id/my-bid` | The helper's newest offer with `posted_price`, `expires_at` and `is_suggested_price`; beside it `price_suggested`: they have already named another price once. |
| `POST /api/gigs/:id/bids/:bidId/counter` | 409 `NO_COUNTER` on a set price. |
| `PATCH /api/gigs/:id` | Raising a set price moves the waiting yeses up with it. Lowering it while someone waits: 409 `OFFERS_WAITING`. |
| `POST /api/gigs/:id/instant-accept` | 403 `VERIFIED_HOME_REQUIRED`. The reply has `paymentHeld`. |
| `POST /api/gigs/:id/change-orders` | `price_increase` with `amount_change` (how much more) and `description` (why), from the assigned helper before the start, once a task (409 `PRICE_ALREADY_ASKED`). While it waits, starting answers 409 `NEW_PRICE_WAITING`; the helper can take it back with the order's `withdraw`. |
| `POST /api/gigs/:id/change-orders/:orderId/approve` | For a new price: releases the hold and answers `next: { action: "accept_offer", bid_id, amount }`; the app then runs its usual accept step for that offer. 202 `HOLD_RELEASING`: ask again. |
| Leaving (`worker_release`) | New reason `bigger_than_described`. |

The apps show the server's own sentence (`error`) for every refusal above. Offers nobody picked lapse, and posters are reminded,
in `backend/jobs/lapseGigOffers.js`. The money steps of a new price are in `backend/services/gigNewPrice.js` and in the
database (`return_offer_at_agreed_price`), so the offer can never come back at the old price.

## The screens, on the web, iPhone and Android

The same words on all three, inside each app's existing composer and task page. `$40` stands for the task's price; whole
dollars are shown without cents.

**Posting (the composer's price step).** In this order:

1. "How long will it take?": 30 min · 1 hour · 2 hours · Half a day · Not sure. Sent as `estimated_duration` 0.5, 1, 2 or 4
   hours; "Not sure" sends none.
2. Three choices, one selected. **Set a price**: "People say yes to it and you pick." **Need now**: "The first person with a
   verified home who accepts gets it." **Get quotes**: "Each person names a price. Best for licensed or large work."
   Set a price is selected first; for a licensed category Get quotes is. The older choices (Hourly, Open to bids, Instant
   accept, Curated offers) are not shown for a new task. Editing an `open_bids` task keeps what it has.
3. For the first two, the price, a whole or decimal dollar amount above 0. Under it, once a length is chosen, the
   server's `suggested` amounts as buttons, then "Custom": $65 · $80 · $100 · Custom. A tap on an amount fills in the price;
   Custom goes to the field, and is the one marked when the price is none of the three. Then the range. `source: "local"`:
   "Neighbors paid $35 to $55 for about an hour." `source: "estimate"`: "Typical: $35 to $55 for about an hour. Our estimate,
   not prices from your area." and, on a line of its own, "For one person. Materials and mileage are extra.", which we can say
   of our estimate only. Nothing when there is no range. Only a tap fills in the price, and the range never blocks one.
4. For Need now, the card: "$40 will be held on Visa ···· 4242 as soon as someone accepts. If nobody does, nothing is held." with
   Change, or Add a card, through the app's existing saved cards. Posting waits for a card.

**The task page, for a helper.** On `set_price` the main button is **I'll do it for $40** (`at_posted_price: true`) and a quiet
**Suggest a different price** below it opens a small form: the price (more than $40), "Why?" (required) and "You can do this
once. They'll say yes or pass." After a yes: "You said yes to $40. They have until Thu 9:40 PM to pick." After a suggestion:
"You suggested $55." with the same second line, and **Do it for $40 instead** (saves the posted amount on the same offer).
Both have **Take it back**. An offer they passed on: "They passed on $55. You can still do it for $40." On `need_now` the one
button is **Accept for $40**; then "It's yours. $40 is held for you." or, when `paymentHeld` is false, "It's yours, but don't set off
yet: the payment isn't held. We've asked them to fix it." On `quotes` the existing form reads "Send a quote".

**The task page, for the poster.** The list keeps the server's order. Each row: name, "Verified home" when they have one, "New here"
or their rating and finished tasks, the distance in whole miles (never finer: a few tasks would otherwise show where a helper lives), and "Yes to $40" or "Suggests $55" with the reason. **Pick** (the existing
accept and payment step) and **Pass**. Above the list, the earliest `expires_at`: "Pick by Thu 9:40 PM, or the first offer lapses."
No counter-offer on `set_price`.

**Bigger than described.** The assigned helper, before starting, on `set_price` and `need_now` (and an accepted offer from either): a
quiet **Bigger than described?** opens a form with the new total, "Why?" and "You can ask once, before you start." While it waits:
"You asked for $65. Waiting for an answer." with **Take it back**, and Start waits. When they keep the price: "They're keeping it at
$40. You can do it for that, or leave without a mark against you." with **Leave this task**, which uses the existing
`worker_release` with the reason "Bigger than described". The poster sees "Sam asks for $65" with the reason, **Agree to $65** and
**Keep $40**. Agree says first: "We'll release the $40 and ask you to approve $65." It then goes straight into the existing accept
and payment step for `next.bid_id`. If they leave that step, the offer waits at the top of their list. On 202 the app asks again
every 2 seconds, up to 10 times.

## The typical prices

`backend/config/gigStartingPrices.js` holds our starting ranges, which the founder adjusted and approved on December 23, 2026.
They are for one person's work, without materials, purchases or mileage, and never start under $15. The apps call them
typical prices, "our estimate", never local prices; three finished jobs of the same kind and length nearby replace them.

## Later

- "Raise to $50" when people saw a task and nobody took it: nothing counts views of a task yet.
