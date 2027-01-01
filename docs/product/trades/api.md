# Trades: requests and answers

For the website, iPhone and Android. Until the server part is merged, no address here answers as written. The map's own search (`/listings/in-bounds`) doesn't say whether an item is open to trades.
Every address is under `/api` and needs a signed-in person. Fields are in `snake_case`, times in ISO 8601 (UTC).

## An item

`GET /listings/:id`, and every list of items in the Marketplace:

| Field | |
|---|---|
| `open_to_trades` | `true` or `false`. "A trade" shows only when it is `true` and the item is on sale |
| `trade_preferences` | What the seller would like, or `null`. Up to 500 characters |

`POST /listings` and `PATCH /listings/:id` take them as `openToTrades` and `tradePreferences`. Offers that were already made stay when a seller
switches trades off. A form that changes an item sends both, or neither to leave them as they are.

## A trade

`GET /listings/:id/trades` answers `{ "trades": [trade, …] }`, newest first. The seller of the item gets every trade offered **for** it. Anybody else
gets their own. Trades that my item is offered **in** come too, on that item's page: there `side` is `"proposer"`, and `target_listing.id` is another item.

```json
{
  "id": "…",
  "status": "accepted",
  "ended": null,
  "finished": null,
  "side": "owner",
  "other_person": { "…": "the same object as `buyer` on an offer of money" },
  "target_listing": { "id": "…", "title": "Walnut floor lamp", "price": 60, "is_free": false, "condition": "good", "media_url": "…", "status": "pending_pickup", "available": false, "sold_with_trade": false },
  "offered_listings": [{ "id": "…", "title": "Oak step stool", "price": 35, "is_free": false, "condition": "good", "media_url": null, "status": "pending_pickup", "available": false, "sold_with_trade": false }],
  "cash_supplement": 20,
  "message": "The stool is solid oak. I could meet on Saturday.",
  "created_at": "…", "expires_at": "…", "responded_at": "…", "completed_at": null,
  "swap": { "said_by_me": true, "said_by_them": false, "said_at": "…", "ends_at": "…" },
  "reviewed_by_me": false,
  "can": ["take_back_swapped", "call_off"]
}
```

| Field | |
|---|---|
| `status` | `proposed`, `accepted`, `declined`, `completed`, `cancelled` |
| `ended` | Only with `cancelled`: `taken_back`, `no_answer` (7 days), or `called_off` (after a yes, for any reason). Otherwise `null` |
| `finished` | Only with `completed`: `confirmed` (both said that they swapped) or `no_answer` (only one did, and the other one didn't answer for 7 days). Otherwise `null` |
| `side` | `owner`: the trade is for my item. `proposer`: I offered it. "You give" and "You get" follow from it |
| `other_person` | The person on the other side: name, picture, handle and `id` for their profile and for a message. `null` if their account is gone |
| `offered_listings` | In the order they were offered. An item that was deleted has only its `id` and `available: false` |
| `available` | On sale now. With `proposed`, one `false` means that the trade can't be accepted at the moment |
| `sold_with_trade` | On each item: marked sold in the step that ended this trade, and not in a later sale. "Put it back on sale" and "marked … as sold" show only with it; missing (an older server) counts as `true` |
| `cash_supplement` | Dollars that the proposer adds, 0 for none. Only a number: no money moves through Pantopus |
| `expires_at` | When an offer without an answer ends |
| `swap` | `null` before a yes to the trade. `said_at` is when the first of the two said it. `ends_at` is when the trade ends as swapped if the other one doesn't answer: 7 days after `said_at`, and `null` while nobody has said it or once it is finished. After `finished: "no_answer"` one of `said_by_me` and `said_by_them` is `false` |
| `can` | What this person may ask for now, see below. **Show a button only when its word is here** |

Any address below that changes a trade answers `{ "trade": trade }` in this form.

## What a person can ask

| `can` | Request | What it does |
|---|---|---|
| (item page) | `POST /listings/:id/trades` | Offers a trade. Answers 201 |
| `accept`, `decline` | `POST /trades/:tradeId/respond` with `{ "action": "accept" }` or `"decline"` | The owner's answer. A yes keeps every item and takes it off sale |
| `take_back` | `POST /trades/:tradeId/cancel` | The proposer takes back an offer. Nobody gets a notice |
| `call_off` | `POST /trades/:tradeId/cancel` | Either one, after a yes. Everything is on sale again and the other one is told |
| `say_swapped` | `POST /trades/:tradeId/swapped` with `{ "answer": "yes" }` | The first yes is saved and the other one is asked. The second yes finishes the trade |
| `say_not_yet` | the same with `{ "answer": "not_yet" }` | Clears the other one's yes and tells them |
| `take_back_swapped` | the same with `{ "answer": "take_back" }` | Takes back my own yes |
| `review` | `POST /transaction-reviews` | After both yeses, once for each trade. Never after `finished: "no_answer"` |

- `accept` is missing while something in the offer isn't on sale. `decline` is still there.
- `POST /listings/:id/trades` takes `{ "offeredListingIds": ["…"], "message": "…", "cashSupplement": 20 }`. At least one item, the message up to 500
  characters and optional, the money 0 or more and optional. The same offer sent twice is one offer.
- After my first yes, `can` has `take_back_swapped`; `say_swapped` is gone, and a second yes from me changes nothing and answers the trade as it is.
- When the other one said yes and I haven't, `can` has `say_swapped` and `say_not_yet`. That is the screen "Did you two swap?".
- **When the other one never answers**, the trade ends as swapped 7 days after the first one's word, some minutes after `swap.ends_at`: `status` is `completed`,
  `finished` is `no_answer`, everything in it is marked sold, and nobody can leave a review. Both screens name that date beforehand. Taking the word back or
  "Not yet" stops the clock, and a new word starts it again. If something in the trade was taken down meanwhile, it ends as called off instead.
- **If no swap happened after all**, each can put their own item on sale again: `PATCH /listings/:id/status` with `{ "status": "active" }`, as for any
  item that is marked sold. The trade stays finished.
  In the first minute after the end the server still answers 409 `LISTING_CHANGED`: say that it changed a moment ago and offer to try again.
- The review takes `context: "listing_trade"`, `trade_id`, `reviewed_id` (`other_person.id`), `rating` from 1 to 5, and as optional `comment`,
  `communication_rating`, `accuracy_rating` and `punctuality_rating`.
- `POST /trades/:tradeId/complete` stays for older apps and is the same as `{ "answer": "yes" }`. New screens don't use it.

## Refusals

`{ "error": "…", "code": "…" }`. Show `error` as it is. After any 409 load the trades again, because something changed.

| Status | `code` | `error` |
|---|---|---|
| 400 | `NOT_OPEN_TO_TRADES` | This item isn't open to trades. |
| 400 | `ITEMS_NOT_YOURS` | Something you offered isn't on sale any more. Choose again. |
| 400 | `OWN_ITEM` | This is your own item. |
| 403 | `NOT_YOURS` | This trade is between two other people. |
| 403 | none | This action isn't available for this listing. (One of the two has blocked the other. It never says who. Calling off still works.) |
| 404 | none | Trade not found, or: Listing not found |
| 409 | `NOT_ON_SALE` | This item isn't on sale right now. |
| 409 | `TRADE_CLOSED` | This trade was already answered or has ended. |
| 409 | `OFFER_ENDED` | This offer ended after 7 days without an answer. |
| 409 | `ITEM_UNAVAILABLE` | Something in this trade isn't available any more. |
| 409 | `TRADE_OVER` | Something in this trade isn't kept for you two any more, so it can't be finished. You can call it off. |
| 409 | `TRADE_CHANGED` | This trade changed a moment ago. Look at it again. |
| 409 | `NOT_CONFIRMED` | Only one of you confirmed this swap, so this trade has no reviews. |
| 409 | none | You have already reviewed this transaction |
| 503 | none | This listing could not be checked right now. Please try again. |

A lost answer is safe to ask again: a second yes, no, taking back or calling off never does more than the first. It is answered as it stands, or with `TRADE_CLOSED`.

## Notices

Each one links to the page of the item that was asked for, `/listing/:id`, and carries `metadata.tradeId` and `metadata.listingId`.

| `type` | To | Title | Text |
|---|---|---|---|
| `listing_trade_proposed` | owner | Trade offer | Mara L. offers a trade for your Walnut floor lamp. |
| `listing_trade_accepted` | proposer | Trade accepted | Theo V. said yes to your trade for Walnut floor lamp. |
| `listing_trade_declined` | proposer | Trade declined | Theo V. said no to your trade for Walnut floor lamp. |
| `listing_trade_declined` | proposer | Trade offer ended | Theo V. didn't answer your trade offer for Walnut floor lamp within 7 days. |
| `listing_trade_accepted` | the other one | Did you two swap? | Theo V. says you swapped for Walnut floor lamp. Say yes or not yet. Without an answer within 7 days it counts as swapped, and everything in it is marked sold. |
| `listing_trade_accepted` | the first one | Not swapped yet | Mara L. says you haven't swapped for Walnut floor lamp yet. The trade goes on. |
| `transaction_review_prompt` | both | Trade finished | Your trade with Theo V. for Walnut floor lamp is done. How was it? |
| `listing_trade_accepted` | the first one | Trade finished | Mara L. didn't answer within 7 days, so your trade for Walnut floor lamp counts as swapped and is marked sold. If you didn't swap, you can put your item on sale again. |
| `listing_trade_accepted` | the other one | Trade finished | You didn't answer Theo V. within 7 days, so your trade for Walnut floor lamp counts as swapped and is marked sold. If you didn't swap, you can put your item on sale again. |
| `listing_trade_declined` | the other one | Trade called off | Theo V. called off your trade for Walnut floor lamp. |
| `listing_trade_declined` | the other one | Trade called off | Theo V. marked Walnut floor lamp as sold, so your trade has ended. If you did swap, mark your own item as sold too. |
| `listing_trade_declined` | both | Trade ended | Your trade for Walnut floor lamp has ended: something in it isn't available any more. |

"Did you two swap?" is sent again after 1 day and after 3 days without an answer, with "within the next 6 days" and "within the next 4 days". No new `type` is used, so older apps open all of them.

## Offers of money while the item is kept

While an item is kept for an agreed trade, a waiting offer of money for it can't be accepted. Its seller reads "Kept for Paul" and can only decline: no
"Accept", no other price. Nobody else learns for whom it is kept. The buyer sees that it is pending and can take the offer back. When the trade is called
off, everything is as before.
