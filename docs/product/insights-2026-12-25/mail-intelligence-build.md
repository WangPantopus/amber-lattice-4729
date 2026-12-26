# Mail intelligence and the resident's side: how part 2 is built

The [design](README.md) says what and why, and [part 1](mail-results-build.md) says how one campaign's page works. This is
part 2, built the same way: **the server writes every word and number, and the web, iPhone and Android only draw them.**

## The answers

All are under `/api/businesses/:businessId` for a shop and `/api/mailbox/v2/offers` for a resident, and answer 404 while
`business_mail_campaigns` is off for the person. `tile`, `row`, `ask` and `action` are part 1's shapes, with what is new
marked.

| Address | What it answers |
|---|---|
| `GET …/mail-campaigns` | Each campaign also has `results: { money, result }` (null until it says something), and the list has `card`: the last 90 days, `{ label, text, tiles, note, button }`, or null |
| `GET …/mail-campaigns/totals?period=90\|all` | `page: { happened: { text, note }, cards: [{ key, title, text, fraction, tiles, lines, rows, note, action }], footer }` |
| `PATCH …/mail-campaigns/margin { margin_pct }` | What the business keeps of a $100 full-price sale; null clears it |
| `POST …/mail-campaigns/:id/remind` | `{ remind_at, text }`. Told once, three weeks on, by the hourly sweep |
| `GET …/mail-campaigns/composer-help` | `{ goals, notices, links }` |
| `GET …/mail-campaigns/:id/forecast` | `{ expect: { rows, cover, ask }, checks: [{ ok, title, body, action }] }`, about the draft as it was last saved |
| `GET /savings` | `page: { line, year, empty, ready, sources, places, get, off }`. `line` is the one row under the shelf |
| `POST /:id/feedback { what }` | `{ feedback, text, removed }` |
| `GET /:id` | The offer also has `why: { text, privacy }`, `feedback` and `feedback_choices` |

New in part 1's page: a tile's `sub`; a section's `ask` (`{ label, value, sub }`, the profit question) and `action`; sections
`profit` (icon `chart`) and `people` (icon `people`); actions `totals`, `remind`, `punch_card` and, in the totals,
`new_draft` with the kind of discount as its `change`. A check's action can be `change_day`. An app skips what it doesn't know.

## Decisions made while building

- **A shop's groups show with the rest of them or not at all.** New and already customers, came back and didn't, came back without a
  discount: each part shows only when it and what is left are each nobody or ten and more. 60,000 made-up shops gave nothing away.
- **A use in the store is no person.** A scan names the account that clipped the coupon, not who came in, so those uses count as uses
  and sales, and never in who is new or who came back.
- **Coming back** counts only people whose 30, 60 or 90 days have all passed. It is a payment, a finished order or booking, or a
  punch-card stamp, never the purchase the coupon was used on.
- **One pattern, once three coupons have been read,** and only when the difference is beyond chance.
- **Profit is asked once, in dollars of a $100 sale,** and is an estimate everywhere it shows. Goods and labor are a share of the full
  price, so a discount comes out of what is kept.
- **The forecast is a range.** It uses the shares of the shop's own last three mailings once they went to 50 homes or more, and says when it
  is our first estimate. The usual sale needs ten sales before it is used.
- **Homes that had the last mailing are said in words, never as a number:** an exact one, while the owner moves the area, would say
  which homes are which. The checks never stop anyone from paying.
- **A notice has [brackets]** for what only the shop knows, and doesn't go out with one left in.
- **What a home says about a piece never reaches the shop,** not even in a reach number. "Not for me" and "Fewer like this" keep the
  business away for 60 days, "Not for me" also takes the piece off the shelf, and "Already a customer" keeps its offers for new
  customers away.
- **Your savings is the person's own,** in the time zone of their mailbox: coupons, punch-card rewards and group deals on plans. A store use
  with no amount makes it "at least". Money for reading mail is earned and is never in it.

## Database

`20261226110000_mail_intelligence.sql`: `BusinessProfile.default_margin_pct`, `CampaignDelivery.feedback` and `feedback_at`, and two functions
only the server may call, `mail_campaign_billed_reads` and `business_mail_people`. No new table.
