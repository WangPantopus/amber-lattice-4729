# Private matches: what the server gives, and what the apps say

**For:** the web, iPhone (with iPad and the open Duo) and Android builds of phase 4B. Build from this page without asking.
**The design:** [Revision 2](./design-revision-2.html), pages 6, 16 and 20. **The list to tick:** [01-checklist.md](./01-checklist.md), 06.6, 16.1, 16.2, 20.6 and 20.7. **What came before:** [07-items-contract.md](./07-items-contract.md), whose rules hold here too.
**Server code:** `backend/services/deals/items/private/`, `backend/routes/privateItems.js`, beside `backend/services/dispatch/goods/`, which stays the owner of everything private.

## Changes

- **December 25, 2026, the fee goes with the approval.** What the owner is paid is what they read when they approved the offer, also when the buyer pays after the fee changed: the server notes it with the approval. The buyer reads nothing of the fee, in their payments and from the assistant either.
- **December 25, 2026:** `asking` and `below_asking` on a private match and on its proposal, `photos` and `badge` on the proposal too, as on a public one (contract 07, "Changes"). `below_asking` is always `null`: there is nothing to negotiate.
- **December 25, 2026, the founder's review ([17](./17-founder-review.md)). Every app has to do the first one.**
  - **A private match never becomes public by itself.** `audiences[]` has `blocked` for a private one that isn't offered: `{ title, line, note, buttons: [{ kind, label }] }`, `kind` being `category`, `home`, `payouts` or `public`. When "Private match" was chosen it stays chosen, `blocked` stands under it, and nothing can be posted. `public` opens the whole form as a public one, with what was confirmed privately as suggestions only, and its own last button posts it. A kept draft keeps the choice too.
  - `POST` and `PATCH /api/listings` know `audience`. `private` is always refused there, `409 PRIVATE_NOT_POSSIBLE` with the reason and `needs`, and nothing is written: before, an unknown field was dropped and the listing went up for everybody. Send `audience: "public"` from the public form.
  - **Changing something that is up has its own switch,** `deal_audience_change`, off (section 2).
  - `preview` has `sums: { ask, floor, least }` in the form of a listing's own sheet (contract 07, "what the seller receives"): `ask` and `floor` are `{ amount_cents, fee_cents, you_receive_cents, line: "You receive $111.50 after the card fee" }`, `floor` being the lowest offer that isn't turned away, and `least` is `{ amount_cents, line: "At least $108, so that you receive $100." }`. Each is `null` without such an amount. Draw a `line` right under its field, also while somebody types: `POST …/private/preview` with what is there answers it, and nothing is stored. Never put a minimum into an address.
  - "Negotiate for me" and "Say yes for me" aren't drawn for a private match, not even gray (section 8).
  - "Take back your yes" reads "Withdraw acceptance".
  - A private match has no count of questions anywhere, also not in a row of what Pantopus did or in a recap: its owner reads "Someone wants to know".
- **December 25, 2026:** a private offer has `accepted_by` too, as an offer on a listing does since that day (contract 07): `"you"` once it was said yes to, before that `null`. It is never `"pantopus"`: the automatic yes isn't offered for something private.

## 1. In short

- Something for sale is a **public listing** or a **private match**, never both. A private match has no page anyone can open, no place in search or a count, and is shown only to verified neighbors it fits.
- **One search:** "Find it for me" also shows the private things this person may see, marked "Private match", in one list with the public ones.
- **One inbox:** a seller finds the offers on both in one place, and each answer goes to the service that owns it.
- **The seller chooses** who can see it, before it goes up. Changing that is a new review, which says what ends.
- A private thing stays where it is today. Its page, its offers, its pickup and its payment are the ones the apps have (`pantopus://dispatch/{id}`), and every write goes to its own address.
- People read "Private match" and "Public listing". `private` and `dispatch` are words of the code.

## 2. The switch

`deal_private`, off, read like the others (contract 02, section 1). It needs `deal_items` and `real_world_dispatch`; something private with a price also needs `real_world_dispatch_paid_goods`, as today. The goals need `deal_agent` and `taken_care_of`, as in contract 07.

- **Off:** everything of contract 07 as it is, to the field. What two people agreed on privately goes on at `pantopus://dispatch/{id}`, and a goal that rests on it goes on resting.
- No switch ever changes who can see a thing. On again repeats nothing.
- **`deal_audience_change`**, off, and only beside `deal_private`: changing something that is **up** between public and private (section 7, "Changing it later"). Off, "Change who can see it" isn't drawn, `audience/review` and every `replaces` answer `404 AUDIENCE_CHANGE_OFF`, and `note` says how else to do it. A change that was begun while it was on can still be finished with the same steps, and an old listing that became private goes on saying so to its seller.

## 3. "Find it for me"

`GET /api/ai/deals/{id}?private=1`: send `private=1` **only from an app that draws what is below.** Without it the page has public matches alone, as in contract 07, and `matches_note` or `none.line` says that there is more ("One more fits as a private match. Update the app to see it.").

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
- The preview has `linked_line` ("Your quiet heads-up for “walnut bookcase” doesn’t repeat what I tell you, and ends when you’ve found one.") and `private_line`. Show both under "What I may do".
- While the goal looks, it tells what fits, and the heads-up doesn't repeat it. Whatever the goal wouldn't tell, because it asks for more or isn't sure, the heads-up tells as ever. A thing that doesn't say its kind stands under "would fit, but" ("The owner hasn’t said what kind of thing it is. Look at it first."). When the goal is met, the heads-up ends as "Found", and so does any other of theirs for the same thing.
- `404 WATCH_NOT_FOUND`: "This heads-up isn’t here any more." `409 WATCH_TO_BORROW`: "This heads-up is for borrowing or renting. I can only look for something to keep." Don't offer the button on one of those.

## 5. One inbox

`GET /api/listings/selling`: everything this person sells or gives away, what waits for an answer first.

```json
{ "count": 5, "count_line": "Five offers on three things", "empty": null, "items": [ { "ref": { "type": "private", "id": "…" }, "audience": "private", "audience_line": "Private match", "title": "Garden bench", "photo": "https://…",
  "asking_line": "You ask $80", "status_line": "Only people it fits can see it.", "state": "offers", "count": 2, "count_line": "Two offers", "offers": [ … ], "recommendation": null, "no_pick": null, "deal": null,
  "link": "pantopus://dispatch/…", "inbox": "/api/listings/private/…/inbox" } ] }
```

- `state`: `offers` (an answer is waiting), `promised` (one was said yes to), `open`. `audience_line` stands on every row here: "Public listing" or "Private match".
- `offers[]` has the fields of the inbox in contract 07, section 8, with three more: `audience`, `who_line` and `expires_at`. Show them in the order they come. `GET {inbox}` reads one thing alone, in the same fields.
- **A private offer** has `buyer: null`. Show `who_line`: "A verified neighbor · about 2 mi", and once the pickup is booked "Jamie R." There is no profile to open, no message and no counter-offer, so `propose`, `accepted_until` and `held_line` are always `null`: `note` says until when they have to pay.
- **Every button carries where its answer goes:** `controls[].send` is `{ method, path, body }`. Send it as it is, then read the inbox again. Never build that address yourself: the two kinds go to different services.
- A yes to a private offer with a price is noted; the pickup is booked when they have paid, within a day, and only then is anyone else let go. `note` says so. "Withdraw acceptance" (`offer_decline` on an accepted one) works until then.
- A note for the pickup ("It's on the left of the porch") is added on the thing's own page, where today's "Approve" has it.
- A seller is never told of offers under their lowest price. Don't say "others were turned away".
- No new notice comes with this. Each offer tells once, from its own service, with the link it always had. Needs you keeps its items: `dispatch_item_offer` for a private thing, `deal_offers` for a listing.
- Things rented out or lent stay on their own pages.

## 6. What the owner confirmed, and what isn't said

The list of contract 07, section 3, for a private thing. It is kept with the thing and never becomes public.

| Call | What it does |
|---|---|
| `GET /api/listings/private/{id}/item` | For whoever may see the thing: `kind_label`, `facts[]`, `facts_note` ("Confirmed by the owner. Only people it fits can see it."), `missing[]` with this person's own `asked` and `heard`, `can_ask`. Draw it on the thing's page, under its description. The owner's answer also has `ends_line` |
| `PUT …/item` | `{ kind, facts }`, as in contract 07. **Show `ends_line` before saving a correction:** "If you correct something or add a drawback, the offer on it ends. That person is told, and can offer again." A new answer that is no drawback ends nothing. `409 ITEM_CHANGED`, `409 PICKUP_BOOKED` |
| `POST …/ask` | A buyer asks, `{ keys }`, as in contract 07, section 6 |
| `GET …/ask`, `POST …/ask/{key}/answer`, `POST …/ask/{key}/skip` | The owner's questions (04B). `POST …/answer` takes `{ answer, publish }` |

- **The owner is never told how many want to know.** `count` is `null` and `count_line` always "Someone wants to know". Don't add a number anywhere.
- The box is "Add to its facts", unchecked, and says what it does: "Only people it fits will see that the legs come off. It stays a private match." Never use a listing's sentence here. `publish.ends.yes` or `.no` is a line to show with that answer while the box is checked: "This ends the offer on it. That person is told, and can offer again."
- A question waits in Needs you as `listing_ask` with the link `pantopus://dispatch/{id}`. On the owner's page of a thing, show the cards of `GET …/ask` at the top.
- When a thing is put up, `item: { kind, facts }` goes beside `item_specs` in today's `POST /api/dispatch/goods/items`.

## 7. Who can see it

**Choosing.** On the listing form and on 04A, "Who can see it" opens a choice from `GET /api/listings/audiences?category=furniture&free=0`: `audiences[]` (`value`, `label`, `line`, `offered`, `why`, `needs`) and `note`. "Public listing" is what the form starts with. One that isn't `offered` is gray with `why` under it; `needs` says where to send them: `home` (verify it), `payouts` (set them up), `age`, `category`, `free` (only something free, for now).

**Private: the review (04A).** `POST /api/listings/private/preview` with the form: `title`, `description`, `category`, `condition`, `free`, `price_cents`, `min_net_cents` or `floor_cents` (with both, the higher price holds), `photo_file_ids`, `item`, `pickup_windows` (as in contract 07, section 4), `allow_runner`, `access_kind`.

- The form asks for the minimum itself ("Minimum after fees"): it isn't the one of "Sell with Pantopus". Left empty, every offer under the asking price is turned away, and the form says so.
- Photos for a private match are uploaded with `file_type=dispatch_photo`, as today: their addresses name nobody.
- It answers `rows` (the first is "Who can see it · Private match"), `facts`, `others_see`, `runner_note`, `ends`, `problems` (`field`, `line`, `needs`), `button` and `steps`. "Turn away offers under $118" is what a minimum of $100 after fees means; without one, offers under the asking price are turned away.
- A title has up to 120 characters here and a description up to 1,000, fewer than on a public listing. A longer one is a problem at `title` or `description`, with how much is too much, and there are no `steps`: nothing is cut off without a word.
- **The button does `steps`, in order:** each is `{ method, path, body }`, and `{{response.dispatch.id}}` in a path is the id from the answer before it. Stop at the first refusal and show its `error`. The same steps again do nothing twice, and finish what stopped. There are two; a third deletes a post that shared the listing with pictures of its own.
- No delivery and no loading: hide those rows for a private match.

**Changing it later.** "Change who can see it" on the seller's page of either kind.

1. `POST /api/listings/audience/review` with `{ from: { type: "listing" | "private", id }, to }`. Show `title`, everything in `ends`, then `changes` and `stays`. Looking changes nothing. With `problems`, the button is gray: something promised to somebody can't change.
2. Then the form for the other kind, filled in from `form`, to be **read again as a whole**. Add its photos anew (`photos[]` has their addresses): the app does it by itself while the form opens, and says which one couldn't be added. Right above that form's last button stands what ends, once more; to public it reads "Make it a public listing".
3. To private: `POST …/private/preview` with `replaces: { listing_id, review_key }`, then its `steps`. To public: today's `POST /api/listings` with `replaces: { id, review_key }`.

- **To public: `form.suggested` holds what was confirmed privately.** Show it as suggestions, as in contract 07, section 3.1. Nothing is sent as a fact that the seller didn't tap again.
- What takes the place of a private match is for sale or given away. Anything else (wanted, a rental, a vehicle, a service) is refused before anything ends: `400 AUDIENCE_KIND`.
- `409 AUDIENCE_CHANGED`: "Something changed since you looked. Read what ends once more." Go back to 1. `409 AUDIENCE_BLOCKED`, `STILL_PUBLIC`, `AUDIENCE_MOVING`, and `ALREADY_PUBLIC` with `listing_id`: as written.
- Afterwards the old link opens nothing for anybody else. For its seller, `GET /api/listings/{id}` has `moved_to: { line, link }`: show "This is a private match now." with a button to it. Any other status for the old listing answers `409 PRIVATE_NOW` while the private match is up.
- **Making an offer on a private thing** has two answers more, at its own address: `409 TERMS_CHANGED` ("The owner just changed something about it. Look at it again before you offer."), and `409 OFFER_TOO_SOON` also for a lower offer after one was taken back, and for two at once. Show the sentence; `details.retry_at` says when.
- An older app never sees any of this. It can still take a private thing down, or archive a listing, as today.

## 8. "Sell with Pantopus" on a private match

The calls of contract 07, section 8, with `subject: { type: "private", id }`; on the form, before it is up, `{ type: "listing_draft", audience: "private", … }`.

- It compares and says which it would accept, by the same strategies. "Negotiate for me" and "Say yes for me" are not offered: draw neither, also not gray. (`why` still says it for an older app.)
- Its page has `ref`, `audience`, `best`, `recommendation`; `evidence` is `null` and `talks` empty. "Compare offers" opens the thing's page.
- Its inbox (section 5) then has `recommendation`, `no_pick` and each offer's `why` and `note_line`.

## 9. Somebody else collects it

Nothing is new here. If the owner allows it, the buyer may ask someone nearby to collect it, as today: a favor, without pay, asked on the thing's own page. On the seller's review the choice is its own row, off at first ("Who collects it · Only the buyer"), with `runner_note` under it. Don't offer it anywhere else, and never with a price: a paid runner waits for a decision (README, "Kept for later phases").

## 10. What must never appear

- Who offers a private thing, who offered on it, or where it is, before a pickup is booked. Not in a share card, a widget, a log or an analytics event.
- How many looked, asked or were turned away.
- **That muting somebody changed something here (decided December 25, 2026).** Muting hides a person's listings, but not their private matches: not in the search, not in the quiet heads-up, not for whoever follows a home's search. If a private match went away when somebody is muted and came back when they aren't, whoever sees "From a verified neighbor" could mute their neighbors one after the other and learn whose it is. Blocking does hide them: it is said openly, it works both ways, and whoever blocks has given up dealing with that person.
- A private match in a public page, a share link, structured data, a sitemap or a price comparison. `pantopus://dispatch/{id}` opens nothing for somebody it isn't for.
- The words "dispatch" or "want".

## 11. Screens beside 03A, 03B, 04A and 04B

Drawn on December 25, 2026 as 37 to 45 in [14-private-and-home-screens.html](./14-private-and-home-screens.html), with the rules beside each. In the order they are needed:

1. The label "Private match" on a row, on 03B and in "Compare other desks", and the line under the list.
2. "Who can see it" on the listing form: the choice, one that isn't offered, and what is missing for it.
3. 04A for a private match: its rows, the lowest price, what others see, a runner allowed.
4. The one inbox: both kinds together, a yes that waits for a payment, one that is booked, nothing for sale.
5. "Make it a private match?" and "Make it a public listing?": what ends, what changes, and the gray one.
6. A private thing's page with its facts, what isn't said, and "Ask".
7. The owner's question on that page, and the correction that ends offers.
8. The old listing, for its seller: "This is a private match now."
9. A quiet heads-up with "Let Pantopus handle it".

## 12. What can be built now

All of it is on the server, off. Not on the server: discussing a private thing or a counter-offer on one, a paid runner, delivery of a private thing, and copying photos from one kind to the other by itself.
