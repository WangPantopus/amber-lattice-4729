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
- **Twelve hours to pick.** An offer lapses 12 hours after it was made (or at the task's deadline). The poster is reminded
  3 hours before; the helper is told when it lapses, so nobody is left waiting.
- **Verified homes first.** The poster's list puts people with a verified home first, then the posted price before a
  suggested one. Someone with no finished tasks reads "New here", not "100% reliable".
- **Need now holds the money at once.** The poster picks a saved card while posting. When a helper accepts, the amount is
  held on that card in the same step, and the helper sees that it is held. If the bank refuses, the poster is asked to fix
  the payment and the helper is told not to set off yet.
- **Bigger than described.** Before starting, the helper can ask for one new price, once a task. If the poster agrees, the
  old hold is released and the poster pays the new price through the usual accept step. If not, the helper does it for the
  agreed price or leaves with the reason "bigger than described". Leaving before the start leaves no mark.

## Rules for the server and the apps

`backend/services/gigPriceRules.js` decides which way a task was posted and every reply carries it as `price_style`:
`set_price`, `need_now`, `quotes`, or `open_bids` (the older bidding: a task with no price, an hourly rate or "open to
offers"). The apps read that field and never work it out themselves. The older bidding code stays for `open_bids`; the
composers no longer make one.

| Call | What is new |
| --- | --- |
| `GET /api/gigs/price-benchmark?category&lat&lng&duration_hours` | With `duration_hours`: finished tasks nearby of about that length when there are 3 or more (`source: "local"`), else our starting range (`source: "estimate"`). Without it, as before. |
| `POST /api/gigs`, `POST /api/gigs/magic-post` | `hold_payment_method_id`: the saved card (an `id` from `GET /api/payments/methods`) for a paid Need now (`engagement_mode: "instant_accept"`). Without one: 400 `CARD_REQUIRED`; past its date: 400 `CARD_EXPIRED`. A set price is `engagement_mode: "curated_offers"`, `pay_type: "fixed"` and a price above 0; quotes are `engagement_mode: "quotes"`, `pay_type: "offers"`. |
| `POST /api/gigs/:id/bids` | On a set price: the posted amount is a yes. A higher amount needs a `message` and is allowed once (409 `PRICE_ALREADY_SUGGESTED`). Without one: 400 `REASON_NEEDED`. A lower one: 400 `BELOW_POSTED_PRICE`. `at_posted_price: true` answers 409 `PRICE_CHANGED` if the price moved. On Need now: 409 `ACCEPT_INSTEAD`. |
| `GET /api/gigs/:id/bids`, `GET /api/v2/gigs/:id/offers` | Each offer has `posted_price`, `is_suggested_price`, `bidder_verified_home`, `bidder_is_new`, `expires_at`; sorted as above. |
| `POST /api/gigs/:id/bids/:bidId/counter` | 409 `NO_COUNTER` on a set price. |
| `PATCH /api/gigs/:id` | Raising a set price moves the waiting yeses up with it. Lowering it while someone waits: 409 `OFFERS_WAITING`. |
| `POST /api/gigs/:id/instant-accept` | 403 `VERIFIED_HOME_REQUIRED`. The reply has `paymentHeld`. |
| `POST /api/gigs/:id/change-orders` | `price_increase` with `amount_change` (how much more) and `description` (why), from the assigned helper before the start, once a task (409 `PRICE_ALREADY_ASKED`). While it waits, starting answers 409 `NEW_PRICE_WAITING`; the helper can take it back with the order's `withdraw`. |
| `POST /api/gigs/:id/change-orders/:orderId/approve` | For a new price: releases the hold and answers `next: { action: "accept_offer", bid_id, amount }`; the app then runs its usual accept step for that offer. 202 `HOLD_RELEASING`: ask again. |
| Leaving (`worker_release`) | New reason `bigger_than_described`. |

The apps show the server's own sentence (`error`) for every refusal above. Offers nobody picked lapse, and posters are reminded,
in `backend/jobs/lapseGigOffers.js`. The money steps of a new price are in `backend/services/gigNewPrice.js` and in the
database (`return_offer_at_agreed_price`), so the offer can never come back at the old price.

## Waiting for the founder

- **The starting ranges** in `backend/config/gigStartingPrices.js` are our estimates and need the founder's yes before
  Gigs goes on. The apps call them typical prices, "our estimate", never local prices.

## Later

- "Raise to $50" when people saw a task and nobody took it: nothing counts views of a task yet.
