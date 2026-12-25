# The short sheet, progress, one filled card and the recap: what the server gives

**For:** the web, iPhone (with iPad and the open Duo) and Android. **The rules:** [17-founder-review.md](./17-founder-review.md), 2.1 and 3.1 to 3.3; drawings 77, 78, 84 and 86. **Server code:** `backend/services/deals/sheet.js`, `progress.js` and `recap.js`, `backend/services/ai/dealTools.js`.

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
  - **`null`: the sheet has to ask.** "First offer" then stands empty among the essentials. A helper's first offer is always asked: it is what they are left with by the hour, and nobody else's price says that. With "Handle everything" it isn't there at all, and none is filled in.
- **It never comes from a limit or a minimum**, and an app never works one out: a first offer made from the limit would tell the other side the limit. A typical price that doesn't fit inside is `null`, never cut down to it.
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
- `as_of` is when it was looked at last, or `null`. It is for a quiet "as of 2:10 PM" on the page; on the row leave it out.
- "Checked" counts different listings or tasks that were compared with the terms, once each, also after the terms change.

| Role | `headline` | `key` |
|---|---|---|
| Buyer | Finding your standing desk | `checked`, `matches`, `talks`, `best`: the lowest whole price of what fits |
| Helper | Finding work for you | `checked`, `matches`, `talks`, `yeses`: "2 offers waiting for their posters" |
| Poster | the task's title | `responded`, `talks`, `best`: "Best that fits $85", by their own instructions |
| Seller | Selling and the listing's title | `answered`: questions, `offers`, `talks`, `best`: "Best offer that fits $325", before fees |

- **What happened** is `history` on the page: `[{ at, day, line }]`, newest first. It doesn't list the counting.
- A search shared with the home has none of it, neither on the row nor on the page of whoever follows it. It belongs to its owner, and to no share card, widget or notice.

## 3. From "Ask Pantopus" to one filled card

"Find me a standing desk under $300 delivered Saturday" is answered with one card in the chat. **An app that draws it lists `deal_card` in `cards`**, beside `action`, and `item_deals` (buying, selling) or `deals` (work, hiring) as before. Without it the assistant opens the sheet, as today.

It is an action card (`card: "deal_start"`) like the others, with one field more:

```json
{ "id": "…", "card": "deal_start", "title": "Find a standing desk", "expires_at": "…", "note": null,
  "lines": [ { "label": "Must have", "value": "Electric" }, { "label": "Delivery by", "value": "Sat · 5 PM" }, { "label": "Max total", "value": "$300" }, { "label": "Search within", "value": "10 miles · usual" } ],
  "deal": { "role": "buyer", "get": [ "…", "…", "…" ], "allowed": [ … ], "never": [ … ], "others_see": "…", "ends_line": "…",
    "adjust": { "label": "Adjust preferences", "link": "pantopus://deals/new?role=buyer&card=…" } },
  "actions": [ { "id": "confirm", "label": "Start looking", "request": { "method": "POST", "path": "/api/ai/rules", "body": { "card_id": "…" } }, "done": { "label": "Looking", "link": "pantopus://deals/{{response.rule.id}}" } } ] }
```

- Draw, in this order: `title`, `lines` under "What I understood", `deal.get` as three check marks, the whole permission (`allowed` under "What you allow", `never`, `others_see`, `ends_line`), the button, and `deal.adjust` as a quiet row with "›".
- `value` says "Not said" where nothing was, and ends in "· usual" where Pantopus put in what is usual. A line "Not checked" names what no seller confirms on a list. Show them as they come.
- **Nothing starts from the words, only from the button**, and only what the card shows. It always begins with "Assist me", whatever was said: more is chosen on the sheet.
- **`410 CARD_EXPIRED`** on the button: "These instructions are a while old. Read them once more." Show it in the card's place and offer "Adjust preferences".
- **"Adjust preferences"** opens the short sheet. `GET /api/ai/deals/cards/{card_id}` answers `{ card_id, role, subject, terms, said, expires_at }`: send `role`, `subject`, `terms` and `said` in the sheet's first preview. `410 CARD_EXPIRED` once it was used or is over.
- What is needed and missing is asked in the chat, one thing at a time. There is no card then.
- For a task that isn't posted yet the assistant drafts the task first; its bids are compared once it is up.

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
- In it is what is over and stands. Something that is canceled, given back, disputed or looked at isn't.
- `line` may be `null`. "Asked … agreed on …" comes only where the other side's own offer for the same way of handing over is on record. Never work out a difference, and never write "saved".
- Not there: buyers' questions that a confirmed fact answered by itself. Nothing writes those down today.

