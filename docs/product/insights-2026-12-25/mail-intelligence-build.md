# Mail intelligence and the resident's side: how part 2 is built

The [design](README.md) says what and why, and [part 1](mail-results-build.md) says how one campaign's page works. This is
part 2, built the same way, on the server, the website, iPhone, iPad, the open Duo and Android: **the server writes every word and number, and the web, iPhone and Android only draw them.**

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
  discount: each part shows only when it and what is left are each nobody or ten and more, and so is what a longer time adds to a
  shorter one (60 days beside 30, all time beside the last 90 days). 80,000 made-up shops gave nothing away.
- **Who came back moves in whole tens,** from the earliest, so one more person never shows by themselves.
- **A use in the store is no person.** A scan names the account that clipped the coupon, not who came in, so those uses count as uses
  and sales, and never in who is new or who came back. Online it is who paid or ordered, not who clipped.
- **New means a first purchase on Pantopus,** and the page says so: a regular who always paid cash counts as new.
- **Coming back** counts only people whose 30, 60 or 90 days have all passed. It is a payment, a finished order or booking, or a
  punch-card stamp, never the purchase the coupon was used on.
- **One pattern, once three coupons have been read,** and only when the difference is beyond chance.
- **Profit is asked once, in dollars of a $100 sale,** and is an estimate everywhere it shows. Goods and labor are a share of the full
  price, so a discount comes out of what is kept. Nothing is said while a booking is part paid.
- **"Same homes, no extra sales"** waits until the coupon is over, and compares sales as well as uses.
- **A reminder goes to whoever asked,** and not at all when the shop has sent something since.
- **The forecast is a range.** It uses the shares of the shop's own last three mailings once they went to 50 homes or more, and says when it
  is our first estimate. A mailing whose budget ran out isn't used: how many more would have read it isn't known. The usual sale needs
  ten sales before it is used.
- **When most homes are still resting** from the last mailing there is no forecast, only the first morning that reaches them, one tap away.
  Under 25 homes nothing is said about them at all.
- **Homes that had the last mailing are said in words, never as a number:** an exact one, while the owner moves the area, would say
  which homes are which. The checks never stop anyone from paying.
- **A notice has [brackets]** for what only the shop knows, and doesn't go out with one left in.
- **What a home says about a piece never reaches the shop,** not in a reach number, and not as "Dismissed". "Not for me" and "Fewer like this" keep the
  business away for 60 days, "Not for me" also takes the piece off the shelf, and "Already a customer" keeps its offers for new
  customers away.
- **Your savings is the person's own,** in the time zone of their mailbox: coupons, punch-card rewards and group deals on plans. A store use
  with no amount makes it "at least", and a purchase that was paid back in full counts for nothing. Money for reading mail is earned and is never in it.

## Database

`20261228012000_mail_intelligence.sql`: `BusinessProfile.default_margin_pct` (never in the profile other people read), `CampaignDelivery.feedback` and
`feedback_at`, one index, and two functions only the server may call, `mail_campaign_billed_reads` and `business_mail_people`. No new table.

## Checked

On a local database with made-up people, as the shop and as a resident:

- **Website:** 390, 1,280 and 1,920 px, light and dark.
- **iPhone, iPad, the open and closed Duo (light and dark), Android (also at the largest text):** the list and its 90-day card, both totals, the
  profit question, goals, notices, the forecast and its suggested day, the reminder, Your savings, why, and what a home may say. The same
  numbers on all of them, and what is saved on one shows on another.
- 80,000 made-up shops: no group of one to nine customers given away, by subtraction or between the tabs either.
- The customer counts, on a made-up history: someone who clipped and someone else who paid, a refund, a scan in the store, an eleventh person.

**A page opened over the Mailbox** goes through `openOffer`, as an offer does (`LocalOfferOpen.savings` on iPhone). One shown by a flag of its own
(`navigationDestination(isPresented:)`) was made anew without an end beside the Mailbox, and the open Duo stood still. The rewards wallet still opens that way:
try it on the open Duo before rewards open anywhere.

**Not checked:** real Stripe, hosted staging, physical phones, a real sale coming back after 30 days.
