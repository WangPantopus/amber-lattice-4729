# People and their money: how part 3 is built

The [design](README.md) says what and why. This says how. The founder said to go on with it at full scope on December 26.

## The one idea

As in part 1 (mail results), the server writes each page, words and all, and the website, iPhone and Android only
draw it. One format serves every page (`backend/services/insights/page.js`), so each app has **one** screen for all of
them. If something reads badly, it is changed on the server, once.

`GET /api/insights/<path>` answers `{ page }`, only to the person it belongs to. Anybody else is told it isn't available, in
the same words as for something that was deleted.

| Path | What | Written in |
|---|---|---|
| `money?period=month, last, 90, year or all` | Your money | `moneyFacts.js` adds up, `moneyPage.js` says it |
| `post/<id>`, `moment/<id>` | A post; a Moment, while it is up and after | `postPages.js` |
| `plan/<id>`, and `POST plan/<id>/came { count }` | A plan you host, and how many came | `planPage.js` |
| `listing/<id>`, `listings?period=30 or all` | One listing; everything you sell | `listingPages.js` |
| `task/<id>`, `tasks?view=posted or did` | A task you posted; all of them; the ones you did | `taskPages.js` |

```
page:   { version, title, sub, tabs: [{ key, label, selected, path }] | null, cards: [card], footer: [{ icon, text }] }
card:   { key, column: leading | trailing, wide, icon, kicker, total: { text, tone }, title, size, body, tiles, rows, choices, note, actions }
row:    { kind: line, label, sub, value } | { kind: rule } | { kind: item, label, sub, value, action }
action: { kind, label, id?, path?, count?, about?, category? }
```

An app leaves out a card, a row, an icon or a button it doesn't know, so the server can add some later. A button opens a screen, or
does the one thing it says (`mark_solved`, `came`, `came_skip`).

## Money

- **One place adds it up** (`moneyFacts.js`), for Pay & Wallet, the monthly summary, its email and Year in Mail. Every card payment is
  a `Payment` row whatever it was for, so that table is read once and each row is put under what it paid for. Four things never make such
  a row and are added from where they are kept: an order paid at the counter, a listing two people settled between them, a book of
  stamps, and rewards for reading local offers.
- **A payment counts on the day the money was taken**, where the person lives. A hold is never counted.
- **Earned** is the person's share after Pantopus's fee, the card fee where theirs, and refunds. **Spent** is after refunds that
  reached them: one their bank sent back is still spent. What a gift card paid was spent when it was bought.
- **Discounts** are already missing from Spent, and never called earned.
- "Settled in person" and "paid at the counter" say which part Pantopus never handled.
- **The monthly summary** has `version: 2`. One kept from before is worked out again when it is asked for.
- **No amounts off Pay & Wallet:** the phones' month card on a profile showed Earned and Spent, and Share sent them. Both are gone, and so
  is the amount in the month's notice, which a lock screen shows. The email still has them.

## Decisions made while building

- **Pay & Wallet keeps everything it had.** It gains the period switch and the one-sentence answer, under the balance. The cards are one tap
  away, on "Your money". The drawing shows only the summary; all of it in the middle of the wallet would have pushed payout and activity
  about two screens down.
- **A task's looks** are one event a person (`gig_viewed`, `record_gig_look`), since a task had no count and a new table wasn't wanted. A task posted
  before the first look was ever counted says nothing about looks, instead of a number that is too low.
- **How many came** is asked once. Skipping is an answer too, and it can be changed later. Nobody else is told.
- **"Usually sells in"** is the middle of the last five sales, so one that sat for months doesn't decide it.
- **A listing sold without an offer** counts at its asking price in My listings, and not at all in Your money, which can't know it.
- **A business's posts, plans and Moments** stay out: they are told about in its own Insights.
- Listings answer only where `marketplace` is on, and tasks where `open_gigs` is.

## Where it opens

"View insights" in the menu of your own post, Moment, plan, listing and task, and on a Moment in My Atlas. "Insights" on My listings, My
tasks and My bids. "Your money" from Pay & Wallet.

## The database

`20261227223000_people_insights.sql`: two empty columns on `Plan` (`host_came_count`, `host_came_at`), one event type, two indexes and three
functions for the server alone. No new table.
