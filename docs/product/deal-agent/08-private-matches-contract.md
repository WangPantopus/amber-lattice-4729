# Private matches: what the server gives, and what the apps say

**For:** the web, iPhone (with iPad and the open Duo) and Android builds of phase 4B. Build from this page without asking.
**The design:** [Revision 2](./design-revision-2.html), pages 6, 16 and 20. **The list to tick:** [01-checklist.md](./01-checklist.md), 06.6, 16.1, 16.2, 20.6 and 20.7. **What came before:** [07-items-contract.md](./07-items-contract.md), whose rules hold here too.
**Server code:** `backend/services/deals/items/private/`, beside `backend/services/dispatch/goods/`, which stays the owner of everything private.

This page grows with phase 4B. So far: sections 1 to 4.

## 1. In short

- Something for sale is a **public listing** or a **private match**, never both. A private match has no page anyone can open, no place in search or a count, and is shown only to verified neighbors it fits.
- **One search:** "Find it for me" also shows the private things this person may see, marked "Private match", in one list with the public ones.
- A private thing stays where it is today. Its page, its offers, its pickup and its payment are the ones the apps have (`pantopus://dispatch/{id}`), and every write goes to its own address.
- People read "Private match" and "Public listing". `private` and `dispatch` are words of the code.

## 2. The switch

`deal_private`, off, read like the others (contract 02, section 1). It needs `deal_items` and `real_world_dispatch`; something private with a price also needs `real_world_dispatch_paid_goods`, as today. The goals need `deal_agent` and `taken_care_of`, as in contract 07.

- **Off:** everything of contract 07 as it is, to the field. What two people agreed on privately goes on at `pantopus://dispatch/{id}`, and a goal that rests on it goes on resting.
- No switch ever changes who can see a thing. On again repeats nothing.

## 3. "Find it for me"

`GET /api/ai/deals/{id}?private=1`: send `private=1` **only from an app that draws what is below.** Without it the page has public matches alone, as in contract 07.

| Field | What it is |
|---|---|
| `matches[]`, `ask[]` | Public and private in one order. Each has `ref` (`{ type: "listing" \| "private", id }`), `audience` (`public`, `private`) and `audience_line` ("Private match", or `null`). Show `audience_line` as a small label on the row |
| a private one | `listing_id` and `terms` are `null`. It has `photos[]` (`{ id, url }`), `owner_line` ("From a verified neighbor"), `place_line` ("about 2 mi"), `offer` and `link`. Who offers it isn't said anywhere |
| `offer` | `{ amount_cents, window: { start_at, end_at } }`: what the offer form on its own page starts with. "Review offer" opens `link`. Without a prefilled form, open `link` alone |
| `proposal` | May be a private one: `audience: "private"`, `terms: null`, `offer`, `link` |
| `offers[]` | Their own, both kinds, with `ref`. A private one may have a `note` ("Pay by Sat at 11 AM to book the pickup.") |
| `private_line` | Under the list: "This includes private matches near your home. Their owners never learn that you’re looking.", or "Verify your home to include private matches too." `null`: nothing to say |

- Use `ref` as the row's identity, never the title or a picture: two that look alike are two things.
- A private match is pickup only, at one of its owner's own times. When delivery is needed it is in neither list, and may be named: "The $180 desk is pickup only."
- It comes from within 15 miles at most, and only for a goal that names a thing: a goal with nothing but a category has no private matches.
- "Negotiate for me" never speaks about a private match. Its offer is made by hand.
- Once one of the two kinds is agreed on, the goal rests; when it is theirs, the goal ends.

## 4. A quiet heads-up as the start of a goal

On the page of a heads-up ("Pantopus is keeping an eye out"), with the switches on: **"Let Pantopus handle it"** opens the sheet of contract 07, section 7, with `watch_id` in `terms`. Its words, category, price and distance are filled in where the field is left out, as with `saved_search_id`.

- **It stays a heads-up until its owner does this.** Nothing turns one into a goal by itself.
- The preview has `linked_line` ("Your quiet heads-up for “walnut bookcase” stays silent while I look, and ends when you’ve found one.") and `private_line`. Show both under "What I may do".
- While the goal looks, only the goal tells. When it ends without a find, or is paused, the heads-up tells again. When it is met, the heads-up ends as "Found", and so does any other of theirs for the same thing.
- `404 WATCH_NOT_FOUND`: "This heads-up isn’t here any more."
