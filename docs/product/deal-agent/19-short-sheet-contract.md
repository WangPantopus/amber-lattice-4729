# The short sheet, progress and one filled card: what the server gives

**For:** the web, iPhone (with iPad and the open Duo) and Android. **The rules:** [17-founder-review.md](./17-founder-review.md), 2.1, 3.1 and 3.2; drawings 77, 78 and 84. **Server code:** `backend/services/deals/sheet.js`.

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
