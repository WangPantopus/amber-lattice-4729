# The short sheet, progress and one filled card: what the server gives

**For:** the web, iPhone (with iPad and the open Duo) and Android. **The rules:** [17-founder-review.md](./17-founder-review.md), 2.1, 3.1 and 3.2; drawings 77, 78 and 84. **Server code:** `backend/services/deals/sheet.js`, `progress.js`.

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
  - **`null`: the sheet has to ask.** "First offer" then stands empty among the essentials: there is no such price, it isn't inside their limit or minimum, or it is no better for a seller than what they ask anyway. With "Handle everything" none is filled in, and the field isn't there.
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
