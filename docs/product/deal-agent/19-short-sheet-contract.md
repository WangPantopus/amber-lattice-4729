# The short sheet, progress, one filled card, the recap and what a card shows first: what the server gives

**For:** the web, iPhone (with iPad and the open Duo) and Android. **The rules:** [17-founder-review.md](./17-founder-review.md), 2.1, 2.2 and 3.1 to 3.3; drawings 77, 78, 80, 84 and 86. **Server code:** `backend/services/deals/sheet.js`, `progress.js`, `recap.js` and `card.js`, `backend/services/ai/dealTools.js`.

## 1. What fills the short sheet

Every answer of `POST /api/ai/deals/preview` has three more fields, for each role and also for a draft:

```json
"suggested": { "must": { "value": ["yard_haul"], "from": "said", "label": "You said so", "line": "From your task." },
               "target_cents": { "value": 4000, "from": "typical", "label": "Typical here", "line": "Typical: $40 to $70 for about 1 hour. Our estimate, for the work alone." } },
"adjust_line": "No first offer yet · asks about four things",
"get": ["Every bid compared by the same list", "Questions and offers written for you", "The best one, ready for you to approve"]
```

- **`suggested[field]` says where a value could come from.** It is not a term: `terms` stays as it was sent. Put `value` into an empty field, show `label` beside it and `line` under it, and send it in the next preview's `terms`. As soon as the person types something else, `label` and `line` go.
  - `from`: `said` ("You said so"), `preference` ("You prefer it", with what it does in `line`), `typical` ("Typical here").
  - **A first offer** starts at the low end of the typical price for a poster and a buyer, and at the high end for a helper and a seller. For work it is what such work costs here. For things it comes from at least eight sales by eight sellers in 90 days, for the same kind and condition. A helper's is what the high end leaves them by the hour, and only for one kind of work.
  - **`null`: the sheet has to ask.** "First offer" then stands empty among the essentials: there is no such price, it isn't inside their limit or minimum, or it is no better for a seller than what they ask anyway. With "Handle everything" (`level: "handle"`) none is filled in, and the field isn't there, also while the price it may accept from is still missing.
- **It never comes from a limit or a minimum**, and an app never works one out: a first offer made from the limit would tell the other side the limit. A typical price that doesn't fit inside is `null`, never moved to fit. **No amount ever comes from memory.**
- **`adjust_line`** is what stands in the closed row "Adjust negotiation preferences ›": "Starts at $70 · asks about four things". `null`: there is nothing to adjust on this level, so leave the row out.
- **`get`**: three check marks, "What you get". They change with the level, in the same moment as the text of the choice. They are a summary: `allowed`, `never`, `others_see` and `ends_line` stay whole, word for word, before the button.
- `said`, in the body of a preview: the names of the terms a request in words filled in, as the card of section 3 gives them. Never the words themselves.

## 2. What Pantopus is doing

`progress` stands on every row of a deal in `GET /api/ai/taken-care-of` that is on, and on its page `GET /api/ai/deals/{id}`:

```json
"progress": { "headline": "Finding your standing desk", "as_of": "2026-12-25T23:35:18.571Z",
  "facts": [ { "key": "checked", "text": "12 listings checked" }, { "key": "matches", "text": "3 matches" }, { "key": "talks", "text": "Negotiating with 2 sellers" }, { "key": "best", "text": "Best current total $230" } ] }
```

- Draw `headline`, then `facts` in their order, at most four, with a dot between them. They come as sentences: don't count, add up or shorten anything, and don't keep them.
- **`null`: say nothing.** Nothing is on record yet, it is paused or over, or it couldn't be read. Never put a zero, a spinner or "so far" in its place. `line` stands as before.
- It is `null` too while a helper is reserved, and as soon as a buyer agreed on one: then `line` says what counts ("I reserved Alex until 8:10 PM. Pay $85 to book.").
- `as_of` is when it was looked at last, or `null`. It is for a quiet "as of 2:10 PM" on the page; on the row leave it out.
- "Checked" counts different listings or tasks that were compared with the terms, once each, also after the terms change.

| Role | `headline` | `key` |
|---|---|---|
| Buyer | Finding your standing desk | `checked`, `matches`, `talks`, `best`: the lowest whole price of what fits |
| Helper | Finding work for you | `checked`, `matches`, `talks`, `yeses`: "2 offers waiting for their posters" |
| Poster | the task's title | `responded`, `talks`, `best`: "Best that fits $85", by their own instructions |
| Seller, for a public listing | Selling and the listing's title | `answered`: questions, `offers`, `talks`, `best`: "Best offer that fits $325", before fees |

- **What happened** is `history` on the page: `[{ at, day, line }]`, newest first, with what sellers answered a buyer meanwhile ("Oak desk: Everything works"). It doesn't list the counting.
- A private match has no `progress`, and no number of questions anywhere (contract 08, section 6).
- A search shared with the home has none of it, neither on the row nor on the page of whoever follows it. It belongs to its owner, and to no share card, widget or notice.

## 3. From "Ask Pantopus" to one filled card

"Find me a standing desk under $300 delivered Saturday" is answered with one card in the chat (drawing 85). **An app that draws it lists `deal_card` in `cards`**, beside `action`, and `item_deals` (buying, selling) or `deals` (work, hiring) as before. Without it the assistant opens the sheet, as today.

It is an action card (`card: "deal_start"`) like the others, with one field more. What a task must include and the person didn't say themself is marked as well: `Must include` has their own words, and `Also` "Haul-away, my suggestion".

```json
{ "id": "…", "card": "deal_start", "title": "Find a standing desk", "expires_at": "…", "note": null,
  "lines": [ { "label": "Must have", "value": "Electric" }, { "label": "Delivery by", "value": "Sat · 5 PM" }, { "label": "Max total", "value": "$300" }, { "label": "Search within", "value": "10 miles, my suggestion" } ],
  "deal": { "role": "buyer", "lead": "Here’s what I’ll do.", "allowed": [ … ], "never": [ … ], "others_see": "…", "private_line": "…", "ends_line": "…",
    "adjust": { "label": "Adjust preferences", "link": "pantopus://deals/new?role=buyer&card=…" } },
  "actions": [ { "id": "confirm", "label": "Start looking", "request": { "method": "POST", "path": "/api/ai/rules", "body": { "card_id": "…" } }, "done": { "label": "Looking", "link": "pantopus://deals/{{response.rule.id}}" } } ] }
```

- Draw, in this order: `lead`, `title`, `lines`, the whole permission ("What you allow", "Never", "What others see" with `private_line` under it when there is one, `ends_line`), the button, and `deal.adjust` as a quiet row with "›". Never leave out a part of the permission or shorten it.
- `value` ends in ", my suggestion" where nobody said it, and says "Not said" where there is nothing to suggest. Beside a suggestion stands "Change", which opens the same as `adjust`. A line "Not checked" names what no seller confirms on a list.
- **Nothing starts from the words, only from the button**, and only what the card shows. It always begins with the first level, whatever was said: more is chosen on the sheet.
- **A card that is old, was used, or whose terms changed** (`expires_at`, or `410 CARD_EXPIRED`, `409 TERMS_CHANGED` and `404` on the button) says **"Look at it again"** in place of the button, which opens the same as `adjust`, or the sheet with nothing in it when that answers `410`. The same tap twice is one. When what the card started is over by now, the answer is `410 CARD_EXPIRED` too, never "Looking".
- **"Adjust preferences"** opens the short sheet. `GET /api/ai/deals/cards/{card_id}` answers `{ card_id, role, subject, terms, said, expires_at }`: send `role`, `subject`, `terms` and `said` in the sheet's first preview, and what is left of `said` in each one after it. One entry of `said` isn't a field's name: `card:` and the card's id. Send it back like the others and draw nothing for it: by it the server keeps whether a card was changed before the yes, as yes or no, and nothing of what was said. `410 CARD_EXPIRED` once it was used or is over.
- What is needed and missing is asked in the chat, one thing at a time. There is no card then.
- Put no amount of it into a title, a notice or a list of chats.

**Help for something that isn't posted yet** ("I need someone for my leaves this Saturday morning"): `deal.lead` is "Here’s what I’ll do once your task is posted.", `actions` is empty and `expires_at` is `null`. The button is `deal.review` ("Review task"): it opens the composer with `deal.task` filled in, and its step "Let Pantopus handle it" with `deal.terms` and `deal.said`. **The task is posted by its own button there**, and the instructions are read and turned on after it, as from the composer today. `deal.adjust.link` is `null`: open the short sheet with `task` as its draft, `terms` and `said`.

## 4. The recap

`GET /api/ai/deals/recap?period=month&of=2026-12-01` (`period`: `month` or `week`; `of`: any day in it, left out for now):

```json
{ "period": "month", "of": "2026-12-01", "recap": { "title": "Your December with Pantopus", "note": "Only you see this.",
  "facts": [ { "key": "bought", "text": "2 purchases completed" }, { "key": "sold", "text": "1 thing sold" }, { "key": "received", "text": "$344.25 received from your sale" }, { "key": "arranged", "text": "1 job done for you" } ],
  "happened": [ { "at": "…", "kind": "bought", "badge": { "key": "completed", … }, "title": "Standing desk · $230", "line": "Asked $275 with delivery, agreed on $230", "link": "pantopus://listings/…" } ] } }
```

- **`recap: null`**: nothing was completed. Draw no card, no zero and no "nothing yet".
- `GET /api/ai/taken-care-of` has `recap: { title: "Your December", link }` in the month after, when something was completed in it. One quiet row, without a notice, a dot or a count.
- Two buttons, "This week" and "This month", read it again. It is worked out each time: keep nothing of it, and put it in no share card, widget or log.
- In it is what is over and stands. Something that is canceled, given back, disputed or looked at isn't, and a sale by card only 48 hours after "Paid", when its badge says "Completed".
- `line` may be `null`. "Asked … agreed on …" comes only where the other side's own offer for the same way of handing over is on record. Never work out a difference, and never write "saved".
- Not there: buyers' questions that a confirmed fact answered by itself. Nothing writes those down today.

## 5. What a card shows first

`card` stands, the same everywhere, on `proposal`, `matches[]` and `ask[]` of a buyer's page, on `offers[]` of a listing's inbox (so also on `best` of a seller's page) and on `bids[]` of `GET /api/gigs/{id}/compare`:

```json
"card": { "price": "$230", "price_note": "delivered", "difference": "$45 below asking", "photo_url": "https://…", "thing": { "kind": "desk", "category": "furniture" },
          "when": "Saturday, 10–11 AM", "complete_line": "Electric, confirmed by the seller", "why": "Electric, confirmed by the seller. Delivery Saturday from 10 to 11 AM. They ask $260 on the listing." }
```

- Every field is always there. **`null`: draw nothing in its place**, and make up nothing.
- **`price`** is the largest thing on the card: what whoever pays gives in all. "Free" for a free thing. `price_note`: "delivered", "pickup", or "total" for a bid. For something that still has to be asked about, it can be the listing's own price without a note.
- **`difference`** is there only below that listing's own asking price, both with the delivery or both without. On a proposal it is the `line` of `below_asking` ([07](./07-items-contract.md)): one or the other, not both. Never work one out, and never write "saved". A bid has none.
- **`photo_url`**: the first picture, the small one where there is one. Without one draw the thing by `thing.kind`, else by `thing.category`, never an empty box. It is the first of `photos`. **Keep no private one**: its address is signed for a few minutes, so it belongs in no notice, cache or stored copy. A private match has its picture here as well; its owner's own inbox has none. For a bid both are `null`: the portrait and the reviews are in `person`.
- **`complete_line`**, one line. For a buyer: "Everything you asked for", the one thing they must have and who confirmed it, or for terms from a discussion the one thing that differs ("It’s over your total"). For a poster: "Everything you asked for", "Not everything you asked for" or "Not everything is confirmed yet". For a seller: "Everything you asked for", "Under your minimum", "Later than you want it gone", or who does the loading.
- **`why`** is only on the one that is recommended: all of it, for "Why I chose this one ›", closed at first. `why_title`, `needs_title`, `needs_line` and `why` of the proposal stay for the screens that still draw them; a new card doesn't.
- `proposal.badge` is there for each kind, "Ready for approval".
