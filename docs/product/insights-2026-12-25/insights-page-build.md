# Business Insights: how part 4 is built

The [design](README.md) says what and why. This says how, for whoever changes it next. It uses the same idea as
[mail results](mail-results-build.md): **the server writes the page once, words and all, and the website, iPhone and Android only
draw it.** An app never adds up, compares, rounds or words anything. If something reads badly, it is changed in
`backend/services/businessInsights/page.js`, once.

`GET /api/businesses/:businessId/insights?period=7d|30d|90d` answers what it always did, for the apps already installed, and
`page`:

```
page: {
  version: 1,
  intro: "Last 90 days. Trends compare with the 90 days before." | null,
  tiles: [{ key, label, value, sub, trend: { text, tone } | null, opens: action | null }],
  cards: [{ key, title, wide: 1|2|3, side: 'leading'|'trailing', unavailable, blocks: [block] }],
  foot: "Money shows only to people the owner lets see it." | null
}
```

- **Order:** `cards` is a phone's order. `side` is the card's column where there are two (iPad, the open Duo, the website from
  1,024 px), `wide` where there are three (the website from 1,440 px).
- **`unavailable`**: this part couldn't be counted in time. The card stays, with a quiet line, and so does the rest.
- **Blocks:** `rows` (label, value, sub, private, trend), `table` (columns, rows of values), `chips`, `bars` (points with a
  fraction), `grid` (busy hours, 0 to 4, null when closed), `quote`, `say` (bold), `note`, `heading`, `rule`, `button`, `link`. Two are
  the app's own: `views` (page views by day, from `views.by_day`) and `homes` (verified homes nearby, from `local_potential`).
  An app passes over a kind or an action it doesn't know.
- **Actions:** `customers`, `money`, `statement`, `reviews`, `asks`, `share_moment`, `share_page`, `item` (with `item_id`), `offer`
  (a new offer), `note` (a new customer note), `booking` (its services and team hours). The server leaves out what this reader's role can't do. None of them sends anything.
- A card keyed `empty` is a business with nothing yet: one warm card, and the verified homes.

## Where each number comes from

| Card | Counted by |
|---|---|
| Revenue, sales, visits | `business_sales`: card payments (the statement's own set), orders paid at pickup, orders a gift card covered |
| What brings customers | Page views and taps by source; new customers and sales by how the person **first** came |
| Best sellers | Items on the period's sales, and services whose visit was finished |
| Sales you missed | Order pages opened less orders sent, from the first one counted; orders turned down as sold out |
| Times people wanted | A booking page with nothing free in the next 30 days, or a day tapped that has no time (below) |
| Busy hours | Orders, visits and payment links by weekday and hour, against the hours the business is open. As many whole days as the period has, ending yesterday, so this afternoon isn't quiet because it is still morning |
| Regulars | Bought three times or more, last within a year. Quiet: not back in 45 days |
| Back in 30 days | Of the people who first bought 30 to 90 days ago, whatever period is chosen |

## Decisions made while building

- **A visit never changes a fee.** The fee reads `BusinessCustomer.paid_count`, so pickup and gift-card orders are counted in
  columns of their own (`visit_count`, `visit_cents`, `first_visit_at`, `last_visit_at`) that no price reads.
- **A gift card's dollars count once,** when it is sold. An order it pays for is a sale and a visit, with no new dollars.
- **Payout figures are the statement's.** "Yours after refunds and fees" is never added to; what was paid at pickup has its own line.
- **Groups of ten.** New by place, sales by place, new and returning, back in 30 days and quiet regulars show only when the group and
  the rest of it each have ten people or nobody. Numbers today's page already had (customers, new customers, came back) stay as
  they were: the Customers list beside them names everyone.
- **Fewer than ten guests** are counted with the new customers, so that their line doesn't take that one's with it.
- **A column where nothing could show** is left out of the table, with one line under it saying when it will.
- **The "NEW" marks on the drawings** say which cards are new to the design. They aren't in the apps.
- **A tap keeps where its page was opened from** (AI assistants included). Before, every tap said "the page itself".
- **An offer is never suggested for hours when orders were turned away.**
- **"First payments from customers Pantopus brought"** counts what the fee rule counts: a customer's first card payment only. It used to
  read "From customers Pantopus brought", which looked like everything those people ever spent.
- **The revenue card adds up in order:** paid by card, refunds, fees, then what is left.
- **The letter names its dates.** Its week is Monday to Sunday, and the page's 7 days end today, so the two rarely match.
- **The free note goes to every customer and follower,** and the card says so: there is no way yet to send one to quiet regulars only.

## Times people wanted and couldn't have (4b)

The customer's booking page says what it is asking for when it reads the free times (`GET /api/public/book/:slug/:service/slots`):
`asked=page` as it opens, `asked=2027-01-09` when somebody taps a day that has none. The server answers as always and notes it
when there was nothing to give (`backend/services/scheduling/noTimes.js`): the service and the day in one `FunnelEvent`,
`booking_no_times`, with no person, browser or address. The website, iPhone and Android send the same two words.

- **A coming day with no times can be tapped now,** in a month that has some. It used to be dead. It opens the note each app already
  had ("No open times this day", "See next available"), and it is the only way to know which day somebody wanted.
- **One person asking for three days in half an hour is one time asked.** The other two days only say which are wanted.
- **The business's own team never counts,** and its own screens read the times without `asked`.
- **The row shows only while online booking is on** and once somebody has asked. Apps from before this don't send `asked`, so their
  customers aren't in it.
- One button on the card, for whichever turned more people away: the sold-out item or the times. The other is a link under it.

## The owner's letter

`backend/services/businessInsights/ownerLetter.js`, once a day before the morning's mail (`jobs/ownerLetters.js`). It covers Monday to
Sunday, or the calendar month, where the business is, and goes to its owner's Mail alone. A week with no sale, no new customer and
fewer than ten page views has no letter. `BusinessProfile.owner_letter` is null (weekly), `monthly` or `off`; the owner changes it in
business settings (`GET` and `PATCH /api/businesses/:id/owner-letter`). Its buttons are `letter_actions` on the piece of mail: addresses
in the app, which only Pantopus's own letters can carry.
