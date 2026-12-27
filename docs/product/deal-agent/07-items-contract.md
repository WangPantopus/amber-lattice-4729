# Buying and selling items: what the server gives, and what the apps say

**For:** the web, iPhone (with iPad and the open Duo) and Android builds of phase 4A. Build from this page without asking.
**The design:** [Revision 2](./design-revision-2.html), pages 5, 6, 7, 11, 16, 20, 23 and 31. **The list to tick:** [01-checklist.md](./01-checklist.md), 02.6, 02.7, 05 to 07, 11, 12, 14.4, 16, 20 and 23. **What came before:** [02-pilot-contract.md](./02-pilot-contract.md), whose rules (section 2) hold here too, and [05-negotiation-contract.md](./05-negotiation-contract.md).
**Server code:** `backend/config/itemFacts.js`, `backend/services/deals/items/`, `backend/routes/listingItems.js`, `backend/services/marketplace/listingOfferService.js`. **What is stored:** [04-storage-proposal.md](./04-storage-proposal.md), section 7.

## Changes

- **December 25, 2026, what a result shows first** ([the founder's review](./17-founder-review.md), 2.2, drawing 80A). Four fields are added to a buyer's `GET /api/ai/deals/{id}`, on `proposal`, `matches[]` and `ask[]`, the same for a public listing and a private match:
  - `photos`: up to three, `[{ id, url }]`, small ones where there are any; `[]` without. A public one had none until now.
  - `asking`: `{ cents, text }`, the seller's own price for the thing alone as it stands now ("$260", "Free"), or `null` when none is named.
  - `below_asking`: `{ cents, line: "$45 below asking" }` or `null`. Only on a `proposal` that somebody suggested or settled, when its total is under what this listing itself asks for the same way, both with delivery or both without. At the seller's own price it is `null`. Draw the `line` as it is, never "saved".
  - `proposal.badge`: "Ready for approval" ([18](./18-badge-contract.md)). Rows have none. While an offer of theirs waits there is no proposal at a seller's own price, as before.
  - Whoever follows a search of the home gets none of the four.
- **December 25, 2026, levels:** `handle` is the third entry of `levels[]` for a seller, and exactly one is `chosen`. The whole rule is in the changes of [contract 09](./09-commitment-contract.md). `automatic` stays beside it until every app draws the three.
- **December 25, 2026, what the seller receives, under every amount** ([the founder's review](./17-founder-review.md), 1.5). The server says it everywhere, as `{ amount_cents, fee_cents, you_receive_cents, line: "You receive $344.25 after the card fee" }`:
  - the seller's preview has `sums: { ask, target, last, from, least }` (each `null` when there is no such amount; `least` is `{ amount_cents, line: "At least $372, so that you receive $350." }`), and a row of `summary` with an amount has it as `note`. Draw it right under the value;
  - while they type: `POST /api/listings/you-receive` with `{ cents: [36500, 41000], least: 30000 }` answers `{ sums: [...], least }`, up to six amounts, for the person who asks. Never in the address: a log can keep it, and the least is private. Ask again when they pause, and show nothing until it has answered;
  - an offer's `money` has `counter` for what the seller suggested instead, and the notice about a new offer says it.
- **December 25, 2026, the card fee** ([the founder's review](./17-founder-review.md), 1.5): when a person sells a thing, publicly or privately, 5% of what is paid by card and $2.50, once for each sale. It was 15%. A business keeps its own rate, and so do tasks and renting. **No app works a fee out**, and none has a percent to do it with: `money` on an offer has `fee_cents` and `you_receive_cents` beside its `rows`. $230 leaves the seller $216. `gross_cents` is the least whole-dollar price that leaves the minimum: $319 for $300, $372 for $350. A payment that was begun keeps the fee it was begun with, also when the card is held again for the same offer. When the fee can't be read, the answer is `503 FEE_UNAVAILABLE`, never a guess.
- **December 25, 2026, two things in the sheet of "Find it for me"** (section 7).
  - **"Ask sellers what their listing doesn’t say" starts off on "Assist me"**, and on with "Negotiate for me" as before. **Leave `ask` out until the person moves the switch:** the level decides, and the preview's `terms.ask` says what the switch shows. Sent always, it would stay as it was when they change the level. On "Assist me" each question under `missing` has its own quiet button, "Ask the seller" (section 6), for one thing at a time.
  - **"Worth to you"**, new: `worth_delivery_cents` and `worth_today_cents`, both empty at first. The words of a match's `why` come from the server.
- **December 25, 2026, a yes counts for the offer that was read. Every app has to send this.** An offer that is open has `view.terms_key`. Put it in the body of the seller's `accept` (`{ "terms_key": "9f2c…" }`), and of the buyer's yes to a counter. A discussion can turn a waiting offer into the terms the two settled on; without the key, a page that was open since before sells at a price nobody read there. Another offer than the one shown answers **`409 OFFER_CHANGED`**, "This offer changed since you opened it. Look at it again.": read it again and show it. On a private offer it is `null`: that yes already goes with `terms_digest`.
- **December 25, 2026, eleven more from playing it. Two fields are added:** `words_missing` on a match, and `accepted_by` on an offer in the inbox.
  - **"Find it for me":** once the kind is known, the words somebody typed no longer leave anything out. They only decide between two that are otherwise equal, and a match has `words_missing`: `["standing"]` for a "height-adjustable desk". Say it quietly beside the match ("Not in the listing: standing"), or not at all when it is empty. By itself Pantopus makes no offer for discussion on such a one.
  - The buyer's page reads a yes, and a finished sale, at once: `status_line` "YOU AGREED ON ONE" or "BOUGHT", and no "Nothing fits yet". Its row in Taken care of says the same: "You bought one. I stopped looking."
  - A seller's "Unsure" reads "The seller isn’t sure." instead of "Waiting for the seller to answer."
  - "Negotiate for me" names the same day: "starting at $330, or up to $350 for the same day", and in what it did "what you aim for and $20 more for the same day".
  - In a discussion, once the offer is sent: "Nothing is sold until Maya accepts your offer." In a list an ended one reads "$425 was the last offer".
  - The inbox's `count_line`: "One offer, one you answered". `accepted_by`: `"you"`, `"pantopus"` or `null`.
  - An offer without a time reads "$352.50 · Pickup, any time". Money in notices always has two decimals or none.
  - "Settle terms inside your minimum with one of them. That sells nothing: you accept the offer" · "This offer isn’t open any more." (`409 OFFER_OVER`, also for `withdraw` and `decline`) · "Use dollars and cents, like $40.50."
- **December 25, 2026, seven points from playing it on the website:**
  - **Live, without a switch:** `location_name` of a listing never has a street or a house number for anybody who isn't shown the exact place: "100 Test St, Camas WA 98607" reads "Camas WA", also in rows that older apps saved. It can be `null`. A post that shares the listing says the same.
  - Signed out, `item.handoff` is `null`, and `item.handoff_note` says "Sign in to see when it can be picked up or delivered." when there are hours. `handoff_note` is `null` for everybody else.
  - Terms that were settled before a correction read "The listing changed after this. Make a new offer instead." for the buyer and "You changed the listing after this. Jamie has to make a new offer." for the seller, and Needs you doesn't ask to send them any more.
  - An offer with delivery under the seller's minimum reads "Under your $300 minimum for the item, the delivery aside."
  - After a sale the seller's `money` says what it came to: "Buyer paid", "Pantopus fee" ("None, it wasn’t paid by card", or what it was) and what they received.
  - Something free reads "Price · Free" and "There’s nothing to pay."
  - The seller's goal has the asking price as it is now, and `status_line` "WAITING FOR THE SALE" while one is.
- **December 25, 2026, from reading the server against the design ([14-checked-server.md](./14-checked-server.md)):**
  - **`proposal.needs_title`** of a suggestion can be "Not all you asked for", and `needs_line` begins with what differs ("It’s over your total."). Never write "Matches your requirements" yourself.
  - **While an offer of theirs waits,** `proposal` is `null` and `matches_note` reads "You’ve made an offer. I’ll suggest the next one if it isn’t accepted." Everything that fits stays in `matches`. When one is accepted and another still waits, the buyer gets a notice, "You have another offer out", that opens the other listing.
  - **A search that rests on an accepted offer** doesn't end at "Stop looking": it ends when the thing is theirs, or when that falls through. `detail.next` is `null` meanwhile.
  - **The alert of a saved search** goes on for whatever its goal wouldn't tell, and is turned off when the thing is bought ("…, and its alert is off."). One saved around another place than the home isn't taken along (`terms.saved_search_id` is then `null`). One for free things has a problem on `limit_cents` until the person says the most they'd pay.
  - **An offer after the day** it should be gone by is never what Pantopus would accept: `no_pick`, "No offer has the sofa gone by Friday yet. The $390 one is for Monday."
  - **`evidence.low_cents` and `high_cents`** are `null` for sales. They stay for asking prices.
  - Rentals, sublets and services are never found for a goal to buy. An offer that only names a price, from an older app, is told of a correction too, and stands.
- **December 25, 2026, the handover:** with `deal_reserve` on, `checkout.confirm` has `checks` and other words, and [contract 09](./09-commitment-contract.md), section 5.1, has everything around it. `BUYER_CARD_HELD` always has `confirmed: false`: a yes isn't kept any more without its charge. `PATCH /api/listings/{id}/status` and `DELETE /api/listings/{id}` answer `409 PAYMENT_PENDING` while a buyer's card is being charged for it, `409 PROBLEM_OPEN` for deleting it while the buyer says that something is wrong, and `409 LISTING_CHANGED` when a buyer's confirmation sold it less than a minute ago. With an agreed time, `complete` with a held card answers `409 TOO_EARLY` until half an hour before it. **These hold as soon as the Marketplace is on.**
- **December 25, 2026:** a card sale is charged only when the buyer confirms it (section 5.1). `checkout.confirm` is new, `complete` takes `total_cents`, the codes `BUYER_CONFIRMS` and `CONFIRM_TOTAL` are new, `BUYER_CARD_HELD` has `confirmed` and another sentence, the seller's `payment` line for a held card changed, and there is one more notification, `listing_offer_confirm`. **Live, without a switch of its own:** it holds as soon as the Marketplace is on.
- **December 25, 2026, a seller's way into a discussion:** each offer in the inbox has `propose`: `{ label: "Suggest a change", form }`, `form` as in a discussion (`terms` from the offer, `ways`, `loading`, `time_zone`), or `null` where it can't be discussed: it only names a price, doesn't wait any more, was corrected since, there was a discussion with that buyer already, or a switch is off on either side. Send `{ request_id, offer_id, terms }` to `POST /api/listings/{id}/talks`; keep "Ask for another price" where it is `null`. And a buyer's answers no longer hold `final_fee_cents`: what a sale cost the seller is the seller's alone.
- **December 25, 2026, three points from the website. Fields are added:** something whose price alone is over the buyer's total is never under "would fit", also when its seller hasn't said any hours; an accepted offer in the inbox has `accepted_until` and `held_line` ("It’s held for them until Friday, January 1 at 11 AM."), `null` otherwise; `GET /api/listings/{id}/ask` has `facts_version`, to send back with an answer.

## 1. In short

- A seller confirms **facts** about an item, says when it can be picked up or delivered, and gets each missing question **once**, for everyone who wants to know.
- A buyer's offer has the item's price, the delivery's, a day and an hour, and who loads. The **total** in it is what the checkout charges.
- **"Find it for me"** looks for one item at its full price. **"Sell with Pantopus"** puts a seller's offers in one list, in the order of their strategy.
- Two people can **discuss** the terms, by hand or with "Negotiate for me". Nothing is sold until the buyer sends an offer and the seller accepts it.
- A seller may allow **one automatic yes**. The buyer always pays by hand.
- In the code a goal is a **deal** and a discussion a **talk**. People never read those words.

## 2. The switches

All off. Read like the others (contract 02, section 1); the server asks again on every call.

| Switch | Opens | Needs |
|---|---|---|
| `deal_items` | Sections 3 to 6, and the inbox of 8 without reasons | `marketplace` |
| `deal_agent` | The goals, 7 and 8 | `deal_items`, `taken_care_of` |
| `deal_negotiation` | Discussions, 9; "Negotiate for me" also needs `deal_agent` | `deal_items` |
| `deal_auto_accept` | One automatic yes, 10 | `deal_items`, `deal_agent`, `taken_care_of` |

- **Off:** the new addresses answer `404` with `ITEMS_OFF`, `DEALS_OFF` or `NEGOTIATION_OFF`; a listing and an offer have none of the new fields. Draw the Marketplace as it is today. A listing without `item` is one of those: never draw an empty section.
- **Off while something is under way:** a discussion can still be read, passed and taken over. A goal waits until its owner reads it again.
- `gig_scope` isn't needed for any of it. No switch ever changes who can see a listing.

## 3. Facts

### 3.1 The list

`GET /api/listings/item-facts?category=furniture&kind=sofa&text=…` answers what a seller of this category can confirm. `text` is the title and description so far; from it come the kind and suggested answers.

```json
{ "category": "furniture", "kinds": [ { "kind": "sofa", "label": "Sofa" }, … ], "kind": "sofa", "kind_suggested": true,
  "facts": [ { "key": "removable_legs", "type": "yes_no", "label": "Legs", "question": "Can the sofa legs come off?",
      "choices": [ { "value": "yes", "label": "The legs come off" }, { "value": "no", "label": "The legs stay on" } ], "will_see": { "yes": "Anyone who can see this listing will see that the legs come off.", "no": "…" }, "suggested": "yes" },
    { "key": "seats", "type": "count", "label": "Seats", "question": "How many people can sit on it?", "min": 1, "max": 12, "unit": "seats", "suggested": 3 },
    { "key": "size", "type": "size", "label": "Size", "question": "How wide, deep and tall is it, in inches?", "max": 240, "unit": "in", "suggested": null } ],
  "needs_loading": true, "note": "From your words. Check each one: only what you confirm is shown as a fact." }
```

- A **suggestion is not a fact.** Show it as a proposal beside its row ("Suggested: yes"), never as chosen. Only what the seller taps goes into `facts`. An answer nobody gave is left out, not sent as `no`.
- `kinds: []`: this category has no list. Leave the section out. `kind_suggested` is true while the kind comes from the words, false once `kind` is sent.
- The drafts `POST /api/ai/draft/listing` and `/draft/listing-vision` answer with the same object in `item` (`note` then says "From your photos…"). "Photos produce a draft": the seller reviews before posting.

### 3.2 Saving

`item` and `handoff` go into today's `POST /api/listings` and `PATCH /api/listings/{id}`, or alone into `PUT /api/listings/{id}/item`:

```json
{ "item": { "kind": "sofa", "facts": { "removable_legs": "yes", "seats": 3, "size": { "w": 84, "d": 36, "h": 33.5 }, "pets": null } }, "handoff": { … } }
```

`PUT …/item` has the same fields without the outer `item`: `{ kind, facts, handoff, facts_version }`. A key that isn't sent stays as it was; `null` takes a fact back. Send the `facts_version` from the screen: a newer one answers `409 LISTING_CHANGED`. Other refusals, all `400` with the sentence to show and mostly a `field`: `CATEGORY_INVALID`, `ITEM_KIND_UNKNOWN`, `FACT_UNKNOWN`, `FACT_INVALID`, `HANDOFF_INVALID`, `HANDOFF_EMPTY`, `FREE_DELIVERY` (something free can't have a price for delivery; one that becomes free loses it).

### 3.3 On a listing

`GET /api/listings/{id}` (and `GET …/item` alone) has `item`:

| Field | What it is |
|---|---|
| `kind_label`, `facts[]` | `{ key, label, text, value, confirmed_by: "seller", confirmed_at }`. Show `text`, with `facts_note` once under the list: "Confirmed by the seller." |
| `missing[]` | `{ key, label, question, asked, heard }`: what the listing doesn't say. `asked`: `null`, `asked`, `answered` or `unsure`, only this person's own; `heard`: the answer only they were given |
| `can_ask` | A buyer may ask these (section 6). The seller sees "Add it" instead |
| `handoff` | Section 4, in words, or `null`: the seller hasn't said |
| `can_offer`, `facts_version` | |

### 3.4 When something changes

Every change of a fact, the handoff, the price or the condition raises `facts_version`. An answer that was **corrected**, a new one that is a drawback, or a worse condition puts open offers **up for review**:

- The buyer gets a notice, and their offer has `view.outdated`: `{ line, changes: [{ key, line }], facts_version }`. Two buttons: "Keep my offer" (`offer_keep`) and "Withdraw offer" (`offer_withdraw`, or `offer_leave` once it was accepted).
- A correction stays one until the buyer has looked, whatever changes after it. `changes` names what it is now: "Now: Pickup · Sat · 10–11 AM". Show it beside what the screen had.
- `POST /api/listings/{id}/offers/{offer}/review` with `{ facts_version, keep: true }` keeps it as it is; with `keep: false` an accepted one is left and the item is on sale again; with a card held, from the handover time on, the seller is asked first (contract 09, section 5.1). A waiting one is taken back with today's `withdraw`.
- Until then the seller's Accept is gray ("They have to look at what you corrected first."), and an accepted offer can't be paid (`409`, `code: "OFFER_OUTDATED"` on `POST /api/payments/intent`), nor can the seller mark it done while a card is held for it. `409 NOTHING_CHANGED`: an accepted offer can only be left after a correction.
- A new fact that is no drawback, another price and other hours leave offers alone.

## 4. Pickup, delivery and loading

```json
"handoff": { "pickup": { "windows": [ { "days": [1, 2, 3, 4, 5], "from": "16:00", "to": "18:00" } ] },
  "delivery": { "miles": 10, "price_cents": 1500, "windows": [ { "days": [6], "from": "10:00", "to": "11:00" } ] }, "loading": "buyer" }
```

- `days`: 1 is Monday. Hours are the seller's, by the clock where the item is. A window ends on the day it starts. One of `pickup` and `delivery` at least; the other `null`.
- `loading`: `buyer`, `seller` or `null` (not said). Ask only where `needs_loading` is true.
- On a listing it reads as `{ pickup: { line, windows }, delivery: { line, when, miles, price_cents, windows, reaches_you, reach_line }, loading, loading_line, zone }`. Show the lines.
- **The exact address is in none of this.** It stays with today's step ("Share address"), after a yes. For a delivery the buyer gives theirs in the chat. Never ask for an address in an offer.

## 5. An offer

`GET /api/listings/{id}/offer-form` says what can be chosen: `ways[]` (`{ handoff, label, price_cents, hours, enabled, why }`, `hours` being the seller's next ones), `loading` (`{ choices: [{ value, label }], suggested }` or `null`), `asking_line`, `time_zone`, and `terms` to start from. Any other hour can be chosen by hand. `409` when the item takes no offers.

```json
"terms": { "facts_version": 3, "item_cents": 21500, "handoff": "delivery", "starts_at": "2027-01-09T18:00:00.000Z", "ends_at": "2027-01-09T19:00:00.000Z", "loading": null, "expires_at": null }
```

- `item_cents` is the item alone, $1 or more, and 0 for something free. **The delivery's price is the seller's and the server adds it.** `loading` only for a pickup. `expires_at` at most two days away and never after the hour itself.
- **Every field is listed here, and any other is refused** (`400 TERMS_UNKNOWN`). A message stays today's `message` on the offer.
- `POST /api/listings/{id}/offer-preview` with `{ terms }` answers the review (05A). It can be asked as often as somebody tries prices: it never uses up the offer. It has `title` ("$365 with pickup today"), `rows`, `warnings` ("You’ll need help loading." with its line), `note` ("If accepted, you agree to pick up as shown. Payment is a separate step."), `button` ("Send $365 offer").
- `POST /api/listings/{id}/offers` with `{ terms, message? }` sends it: `201`. `amount` in the answer is the whole price. Without `terms` the route is today's.
- `GET /api/listings/{id}/offers` and the inbox give each offer a `view`: `title`, `rows`, `outdated`, `controls`; for the seller also `lead`, `line`, `money` ("Buyer offers", "Pantopus fee, if paid by card", "You receive"), `note`, `why` and, once it is accepted, `payment` (`{ state, confirmed, line }`, or `null` for a sale without a card: "Not paid yet. Wait for confirmation before handoff.", "The card is held. It’s charged when they confirm they have it. Ask them before you hand it over."). The seller's `controls` are `offer_accept` and `offer_decline`, today's `accept` and `decline`. **`money` and `why` are the seller's own** and never leave their device.
- **A counter-offer** is a whole price, as today: the delivery in it stays what it was. It ends with the hour it is for, when that comes before two days are over. Another time or another way is a discussion (section 9).
- **The checkout** charges `amount`; `POST /api/payments/intent` answers with `breakdown: { item_cents, delivery_cents, total_cents }` beside it for an offer with terms.
- An accepted offer holds the item until `accepted_until`, a week. A day before, both are asked whether it is settled.

### 5.1 The buyer confirms, and pays

Until December 25, 2026 the seller alone could start the charge of a held card. Now only its owner can, for this offer and this total.

- **While the seller corrected something that the buyer hasn't looked at**, `confirm` is `null` and `complete` answers `409 OFFER_OUTDATED`: nobody pays over that. After "Keep my offer" (section 3.4) it is there again.

- While the buyer's card is held, their own offer in `GET /api/listings/{id}/offers` has `checkout: { state: "authorized", confirm: { total_cents: 23000, terms_key: "9f2c…", title: "Do you have it?", body: "Look it over first. Your card is charged $230 when you confirm.", yes: "I have it. Pay $230", no: "Not yet" } }`. **No app had this button. Without it a card sale can't be finished, so it has to be in every app before the Marketplace goes on**: on the buyer's listing page, and where the notice below leads.
- The yes is `POST /api/listings/{id}/offers/{o}/complete` with `{ "total_cents": 23000, "terms_key": "9f2c…" }`, both from `confirm`. The yes counts for this offer, this total and these terms only: any change of them needs another one. It charges the card, marks it sold and answers `{ offer, payment: { state, amount_cents } }`. After it the screen says "Paid", never before.
- The seller's own `complete`, and marking the listing sold with `paid_another_way: false`, ask the buyer (one notice a day) and answer `409 BUYER_CONFIRMS`. That isn't a failure: show its sentence, and leave the listing as it is. `BUYER_CARD_HELD` has `confirmed`, which is always `false`. A yes whose charge didn't go through isn't kept: the buyer is asked again.
- `paid_another_way: true` lets the hold go and charges nobody, as today. A sale without a card is marked done by either, as today.
- Nothing is charged because time passed. A day before the bank lets the hold go, both get a notice (`listing_offer_confirm`): the buyer "Do you have …?", the seller "You haven’t been paid for …".

| Status | `code` | `error`, shown as it is |
|---|---|---|
| 409 | `BUYER_CONFIRMS` | We asked Jamie to confirm they have it. Their card is charged $230 then, and this is marked sold. |
| 409 | `CONFIRM_TOTAL` | Your card is held for $230. Look at the total again before you confirm. With `total_cents`: ask again with that one |
| 409 | `PAYMENT_NOT_READY` | The buyer's card payment hasn't gone through, so this sale isn't complete yet. |

### 5.2 Refusals

| Status | `code` | `error`, shown as it is |
|---|---|---|
| 409 | `LISTING_CHANGED` | The listing changed. Look at it before you go on. Usually with `facts_version` and `changes: [{ key, line }]`: show both, then the form again. Without them, read the listing again |
| 409 | `NO_PICKUP`, `NO_DELIVERY` | This one is delivery only. · This one is pickup only. |
| 409 | `OUT_OF_REACH` | Your home is farther than they deliver. |
| 422 | `HOME_NEEDED` | Add your home, so I can check that they deliver to you. |
| 409 | `OFFER_EXISTS` | You already have an active offer on this listing |
| 409 | `LISTING_UNAVAILABLE`, `LISTING_ENDED`, `LISTING_WANTED` | As written |
| 409 | `OFFER_OUTDATED` | You corrected something after this offer. They have to look at it first. (For the buyer: The seller corrected something about this item. Look at it first.) |
| 409 | `OFFER_OVER`, `OFFER_EXPIRED`, `TIME_PASSED` | As written: accepted, declined or taken back already; its time is up |
| 403, 404 | `NOT_YOURS_TO_ACCEPT`, `OFFER_NOT_FOUND`, `LISTING_NOT_FOUND` | As written |
| 400 | `OWN_LISTING`, `TERMS_INVALID` | As written |
| 400 | `LISTING_FREE` | This one is free. Say you’re interested, without a price. |
| 400 | `TIME_INVALID`, `MONEY_INVALID`, `COUNTER_TOO_LOW` | As written; the form stays open |

## 6. Questions, asked once

- **A buyer** taps a question from `missing`: `POST /api/listings/{id}/ask` with `{ keys: [ … ] }` (at most six) answers `answers: [{ key, state, line }]`, `state` being `known`, `asked`, `answered` or `unsure`. After it: "Asked. You’ll hear when the seller answers."
- **The seller** gets one notice for each question, however many ask. `GET /api/listings/{id}/ask` answers `questions[]` (04B): `question`, `count_line` ("Two people want to know"), `note`, `choices`, and what each button does:
  - `publish`: "Add to listing facts", **unchecked at first**. Checked, show `sees[answer]` under it and `what_they_see[answer]` as "What they’ll see"; for a number or a size both are `null` and `line` stands there instead. The button is "Save fact and reply".
  - `once`: "Answer once", "Share only with the people who asked." The button while the box is unchecked.
  - `unsure`: a third choice, sent as `answer: "unsure"`. It makes no claim, whatever is checked. `skip`: its own small button.
- `POST …/ask/{key}/answer` with `{ answer, publish, facts_version? }`, `answer` being what a fact's `value` is; `POST …/ask/{key}/skip`. The answer's `line` says who was told. `409 NOTHING_WAITING`: somebody answered it already.
- A buyer's other answers: `409 NOT_REACHABLE` ("They can’t answer this here yet. Send them a message instead."), `429 TOO_MANY_QUESTIONS`, `409 LISTING_UNAVAILABLE`.
- An answer that changes later is told again to whoever heard the first ("The seller corrected an answer: …"). One that was skipped is told if the seller ever says it.
- **Never say or guess who asked**, also not in a notice or a log. The server doesn't tell.
- A question in a person's own words stays today's questions on a listing.

## 7. "Find it for me"

The same four calls as in contract 02, section 8, with `role: "buyer"`: `POST /api/ai/deals/preview`, `POST /api/ai/rules` with `card_id`, `GET /api/ai/deals/{id}`, and pause, stop and delete.

```json
{ "role": "buyer", "terms": { "saved_search_id": null, "query": "standing desk", "kind": "desk", "must": [ { "key": "electric", "value": "yes" }, { "key": "working", "value": "yes" } ],
  "handoff": "delivery", "by": "2027-01-10T01:00:00.000Z", "radius_miles": 10, "limit_cents": 30000, "until": null, "priority": "best_value", "worth_delivery_cents": null, "worth_today_cents": null, "level": "assist" } }
```

- Start from a saved search ("Let Pantopus handle it" on its row in Saved) with `saved_search_id`: its words, category, price limit and distance are filled in wherever the field is **left out**; `limit_cents: null` means no limit. Beside it always stands "Save search only": **a saved search is an alert until its owner says more.** While a goal looks for it, its alert is quiet.
- `kind` is worked out from the words when it isn't sent, and only when they end with it ("standing desk", not "TV stand"); the summary's first row says it. A wrong one is changed in the sheet.
- `must`: rows of the kind's list: `{ key, value }`, `{ key, min }` for a number, `{ key, max: { w, d, h } }` for a size. `priority`: `best_value`, `soonest`, `lowest_cost`. `handoff`: `delivery`, `pickup`, `either`. `condition`: the least that will do.
- `ask`: whether Pantopus asks sellers by itself what their listing doesn't say. Left out, it is off for "Assist me", which contacts nobody, and on for "Negotiate for me". Send it only once the person has moved the switch.
- **"Worth to you"**: `worth_delivery_cents`, "More for delivery", and `worth_today_cents`, "More for having it today", in dollars, each empty until somebody types in it ("Up to $15"). They only decide what comes first among the things that fit: with $15, a desk delivered for $225 stands before one to pick up for $215.
  - Show both only while `priority` is `best_value`, and the first only while `handoff` is `either`. Anywhere else the server sets them to `null`, because they would change nothing.
  - They never lift `limit_cents`: what is over the total stays outside, however much it would be worth.
  - Under the two fields: "Only you see this. Nothing over your total is shown." No offer is made from it, no seller reads it, and neither does anybody at home when the search is shared. Don't put it in a share card, a log or an analytics event.
  - It isn't "More for the same day" of "Negotiate for me", which **is** offered to a seller. Keep the two apart: that one stands with the first and the last offer.
  - Where it decided, `proposal.why` begins with it: "$10 more, and it’s delivered. You said that’s worth $15." · "$15 more, and you can pick it up today. You said that’s worth $20." · "$20 more, and it’s delivered today. You said delivery is worth $15 and today $10." The summary has the row "Worth to you".
  - In a discussion, where the price says one thing and this says another, Pantopus leaves the answer to the person ("Alex’s $220 costs more than another one that fits. You said what it brings is worth more to you, so this one is yours to answer."). The seller hears nothing of it.
- For "Negotiate for me" also `target_cents`, `last_cents`, `same_day_cents` ("More for the same day"), `can_load`, `per_day`.
- The preview has `summary`, `allowed`, `never`, `others_see`, `ends_line`, `levels` and `problems` as in the pilot. `levels[1].line`: "I find and negotiate. You confirm."

**Its page** has, beside the pilot's fields: `proposal` (03B: `kind`, `title` "$230 delivered Saturday", `needs_title`, `needs_line`, `rows` with every charge, `why_title`, `why`, `note`, `button`, `terms`, `talk`), `matches[]`, `ask[]` (would fit, but the listing doesn't say: `why`, `missing`, `asked`), `offers[]` (their own), `talks[]`, `evidence`, and `none` when nothing fits: "Nothing fits yet." and "I’ll keep looking until Friday at 6 PM.", with "Change search" and "Stop".

- `proposal.kind`: `match`, the best that fits at the seller's own price, whose button "Review offer" opens the offer's review with `terms`; `suggested`, what a seller proposed and waits for this person ("Seller proposed these terms. Review by …"), and `settled`, what both like: their button "Review agreement" opens `link`, the discussion. Settled terms come before anything at a full price, and once an offer is accepted there is no proposal.
- If the seller changed something meanwhile, the review of a `match` answers `409 LISTING_CHANGED`: the old button is gone, show what changed.
- "Compare other desks" is `matches`, each with its full price. A pickup-only item isn't in either list when delivery is needed. Never offer to raise the total or the distance; "Change search" is the only way.
- It stops looking once an offer of theirs is accepted, and ends when the sale is marked done.

## 8. "Sell with Pantopus"

`role: "seller"`, `subject: { "type": "listing", "id": "…" }`, terms: `min_net_cents`, `by`, `loading`, `strategy` (`fast`, `balanced`, `top`), `until`, `level`, and for "Negotiate for me" `target_cents` ("Come down to first") and `last_cents`. One for each listing: a second preview changes the first.

- **Before the listing is posted** (04A stands on its form), the same preview takes `subject: { "type": "listing_draft", "title", "category", "kind", "price", "handoff", "location" }`. It answers everything but a card (`card_id: null`, `draft: true`). "Review listing" then posts it, previews the same terms with `type: "listing"`, and turns that card on with the same tap, unless that preview has a problem or says something else: then it is shown first.
- **Every price a seller names here is for the item alone**, as the asking price is: what a delivery costs the buyer comes on top. So is the minimum after fees.
- The preview also has `strategies: [{ id, title, line }]`, `gross_cents` (what the minimum means as a price, by the seller's real fee) and `automatic` (section 10). "Your minimum stays private." is always beside the field.
- **The inbox** (`GET /api/listings/{id}/inbox`, link `pantopus://listings/{id}/offers`) is the one list of offers: `count_line`, `offers[]` (each with `buyer`, `message`, everything in `view`, `talk`, and `note_line`: "Under your $350 minimum after fees.", "Later than you want it gone."), `talks[]` (discussions without an offer), `recommendation` (`{ offer_id, title: "Why I’d accept", line }`), `no_pick`, `evidence`, `deal`, `empty`. Show it in the order it comes.
- After a yes the offer stands first, with `payment`, also once it is sold. `empty` is set only when nothing at all is listed.
- Without a goal the inbox has no recommendation: most money first.
- Accept and Pass are today's `accept` and `decline`. After a yes everyone else is let go and told.
- **Its page** has `recommendation`, `best` (that offer), `count_line`, `none`, `evidence`, `link` to the inbox.

**Prices.** `evidence` is `{ basis, count, days, median_cents, low_cents, high_cents, line }`. Show `line`, never a number of your own: `sales` (five or more confirmed sales by different sellers in 90 days), `asking` ("…asking prices…"), `none` ("Not enough local evidence."). Never call an asking price a sale.

## 9. Discussing an item

Contract 05 with a seller for the poster and a buyer for the helper, and these differences:

| | |
|---|---|
| Routes | `/api/listings/{id}/talks`, `…/preview`, `…/{t}`, `…/{t}/offer`, `/agree`, `/pass`, `/take-over`. There is no `ask` and no `answer`: questions are section 6 |
| `terms` | Section 5's, without `expires_at` |
| To begin | A buyer from `start` in `GET …/talks` ("Suggest terms first"); a seller by answering a waiting offer that has terms, from its `propose` in the inbox: `{ request_id, offer_id, terms }`. `409 ONLY_A_PRICE` for one that only names a price: counter it |
| The page | `you` is `buyer` or `seller`; `steps[].offer` has `price_line`, `rows` and `changes` ("$40 less", "You load it"); `form` has `terms`, and `ways`, `loading` and `time_zone` as in section 5. `with` has no stars or badges, and there is no `question` and no `can_ask`. To a seller who suggests a delivery nobody says whether it reaches the buyer; the buyer reads it (`OUT_OF_REACH`, `HOME_NEEDED`) when they say yes |
| `send` | For the buyer once terms are settled: `{ method, path, body, review }`. Show `review` first, then send `body` as it is |
| Controls | `talk_agree`, `talk_edit`, `talk_send_offer` ("Send $385 to Maya"), `talk_accept` for the seller (today's accept, with `offer_id`), `talk_take_over`, `talk_pass` |
| *Switch off, discussion open* | As in contract 05: `controls` has only `talk_pass`, `form` is `null`, `waiting_on` isn't `you`, and `turns.line` says why. What was settled can still be sent, while `deal_items` is on, and accepted |
| `state: "committed"` | `status.label` is AGREED, then SOLD, or ENDED when the sale didn't stand |
| Codes | Also `NOT_NOW` ("This can’t be settled right now.": the buyer has settled on another one; to the seller it says no more), `LISTING_UNAVAILABLE`, `SALE_BEGUN`, `OFFER_STANDS`, `OFFER_CHANGED`, `LISTING_CHANGED`, `UNSAID`, as written |

Always show who sent an offer ("Pantopus, for Jamie"). "For discussion. Nothing is sold until…" stands on every page while it is open.

## 10. One automatic yes

Behind `deal_auto_accept`. In the seller's terms: `auto: { from_cents }`. **Off, and by hand, is what the sheet starts with.** `automatic.offered: false`: leave it out.

- It covers one offer, once: at least that price for the item, a named hour in time and inside the seller's own hours, loaded as they asked. It comes at least five minutes after the offer, never at once. An offer of somebody who let an earlier one go (taken back, or run out), and any offer while terms are settled with someone else, waits for the seller. `summary` and `allowed` say it in one sentence; show that sentence before "Turn on".
- When it happens, the seller gets a notice and a receipt on Taken care of ("Accepted Jamie’s $385 offer: Three-seat sofa", "As you set it up"), and `terms.auto` is `null` again. Another yes needs another permission, also when the sale falls through, and after the price, the hours or a confirmed fact changed (the seller is told: "Automatic acceptance is off").
- The buyer reads today's "Offer accepted!" and pays by hand. Never tell the buyer the price from which a yes was allowed.
- "I accept only what you allowed." stands where "You accept." stood while it is on.

## 11. Rows, items, notices, links

- **Taken care of:** `deal_buy` and `deal_sell` rows, with the pilot's controls. A row you don't know is drawn as any other: title, line, controls.
- **Needs you:** `listing_ask` ("Can the sofa legs come off?", "Two people want to know"), `deal_offers` ("Two offers: Three-seat sofa"), `offer_outdated`, `listing_talk`, `deal_items` ("Two fit: one standing desk"). Each is one item with one button; send `opens` with the new names once a build can open them: `listing_ask`, `listing_offers`, `listing_talk`, `listing`.
- **Links:** `pantopus://listings/{id}`, `…/offers`, `…/ask` (several questions at once), `…/ask/{key}`, `…/talks/{t}`, `pantopus://deals/{id}`, `pantopus://deals/new?role=buyer`. Notifications have them as paths (`/listings/{id}/talks/{t}`; the older `/listing/{id}` too). Today's phone apps open the listing for all of them; today's website has none of these pages, so they have to be there before the switch.
- **The assistant** can offer "Find it for me" (`pantopus://deals/new?role=buyer`) to a person with the switches, in an app that lists `item_deals` in `cards`.
- **Notifications:** `listing_question` (one for a question, whoever asks), `listing_question_answered`, `listing_offer_review`, `listing_offer_confirm`, `listing_talk`, and today's for offers. No notice about a discussion names a price. None names a limit, a minimum, an address or another buyer.

## 12. Screens to draw beside 03A to 05B

The design draws 03A, 03B, 04A, 04B, 05A and 05B. Not drawn yet, in the order they are needed:

1. Confirming facts on the listing form, with suggestions; the kind; the hours, the delivery and loading.
2. A listing with its facts, what isn't said ("Ask"), and how it changes hands.
3. The offer form before 05A: way, day and hour, loading.
4. The inbox with several offers, a discussion beside an offer, and one under the minimum.
5. "Look at your offer again": what changed, keep or take back; and the seller's gray Accept.
6. The page of a buyer's goal with several that fit, some that need an answer, and none.
7. A discussion about an item, from contract 05's page.
8. "Say yes for me" on the seller's sheet, and its receipt.
9. "I have it. Pay $230" on the buyer's listing page, and the seller's "Ask them to confirm" (section 5.1).

## 13. What can be built now

Everything in sections 3 to 9 and 11 is on the server, off. Section 10 is too, on its own switch. Not on the server: private matching (4B), a card hold or an automatic purchase for a buyer (phase 5), and learning from what people choose (phase 6). Section 5.1 is live code: it comes before the Marketplace is switched on.

Nothing about a goal, an offer, a discussion or a question may reach a public page, structured data or a sitemap. What the Marketplace needs for search when it goes on is in [the README](./README.md), "Kept for later phases".
