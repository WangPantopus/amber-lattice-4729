# Mail results: how part 1 is built

The [design](README.md) says what and why. This says how, for whoever finishes it. The founder approved these drawings on
December 25 ("Do step 1, then stop: Trustworthy mail results"). Part 1 only: parts 2 to 4 wait for the founder's word.

**State on December 26: the server, the website, iPhone, iPad, the open Duo and Android are done and tried on a real local
database, as the shop and as a resident. It waits for the merge (last section).**

## The one idea

The server writes the whole page, words and all, and the web, iPhone and Android only draw it. A number, a sentence or "Kept
private" can't differ between apps, and nothing is worked out twice. An app never adds up, compares, rounds or words anything
itself. If something reads badly, it is changed in `backend/services/campaignMoney/resultsPage.js`, once.

`GET /api/businesses/:businessId/mail-campaigns/:campaignId/metrics` answers what it always did, and `page`:

```
page: null | {                       null: a draft, or not paid for yet. The app keeps what it shows for those today.
  version: 1,
  head: { title, sub, status: { text, tone }, state: { title, body } | null,
          meter: { text, reads_text, fraction, foot, fee } | null,
          end_label,                   what the button that ends it says: End and refund, End (nothing left) or End note
          end_question: { title, body, confirm, keep } | null },   asked before it is ended for good
  happened: { text, note, tiles: [tile] } | null,
  worth:    { tiles: [tile], note } | null,
  next:     { title, body, action: { kind, label, change? } | null } | null,
  sections: [{ key, icon, title, summary, intro, rows, callout: { title, body } | null, note: { icon, text } | null,
               open?, table?, choices?, most? }],
  footer:   { icon, text }
}
tile: { label, value, tone, private }
row:  { kind: 'bar' | 'line', label, value, sub, private, strong, fraction?, tone? } | { kind: 'rule' } | { kind: 'heading', label }
```

- `tone`: `neutral`, `info`, `success`, `warning`, `error`; a bar's is `primary` or `accent` (violet).
- `icon`: `mail`, `tap`, `dollar`, `clock`, `compare`, `lock`, `info`.
- `key`: `mailbox`, `interest`, `sales`, `paid`, `compare`; `when` for a note; `expect` before it arrives. An app skips a key, a
  row kind, an icon or an action it doesn't know, so the server can add some later.
- Pause, Resume and End come from `campaign.can_pause`, `can_resume` and `can_end`, as before.
- **On a phone** a section is a closed row (icon, title, `summary`, chevron) that opens in place, and starts open when it says
  `open: true` (the mailbox section of a small campaign, as drawn). `expect` is a plain card, always open. **On the web** every
  section is open, side by side in three columns (two from 1,024 to 1,279 px); under 1,024 px the web is drawn as a phone.
  **iPad and the open Duo**: two columns.
- A private row has no bar. The table's `note` is plain text; any other note has its icon.
- `table` (Compare): `{ heading, columns, rows: [{ label, values: [{ value, private }] }] }`. `choices`: `[{ id, name, line, chosen }]`,
  for "Choose campaigns", up to `most`. Picking asks the same address again with `?compare=<id>,<id>` (empty: none).

`action.kind`: `draft` posts `{ change }` to `…/:campaignId/draft-again`, which answers `{ campaign, step, said }`: open that draft in
the composer on `step` (`audience` or `offer`), with `said` at the top ("The ring was 1 mile. Now it's 2 miles."). `ordering_settings` opens the ordering settings. `scan_coupon` opens Scan coupon. A
button never sends anything. Hide a `draft` button from someone who can't manage ads.

## What homes did

`backend/services/mailCampaigns/activity.js`. Each is one time on the piece's own row, set once.

| When | The app calls |
|---|---|
| At least half of a piece is on screen for a second, on an open shelf | `POST /api/mailbox/v2/offers/seen { delivery_ids }`, gathered up, once a piece |
| Directions, the business's page, the website button, or Order is tapped on an opened offer | `POST /api/mailbox/v2/offers/:id/tap { what }`: `directions`, `profile`, `website`, `order` |
| "Share with household" | `POST /api/mailbox/v2/offers/:id/share`, then show its `text`. It tells the others at home, once |
| The code is shown, or an order page opens | Nothing: the server notes both by itself, for apps already installed too |

The two notes are fire and forget: never wait for them, never show an error. The link to the business's page carries
`source=mail_offer` (`mail_note` from a note). **It is for counting only**, and no fee may change. The
storefront's way in for it stays `business_page`, as today: on the web `wayInOf` in `Storefront.tsx` would pass it on as it is, so map it
there (the server prices a way in it doesn't know as the business's own customer, so nobody is ever charged more).

## At the counter

`verify-qr` answers `usual_amounts_cents` (up to three, or none before ten sales) and `refusal`; a refused `redeem` or lookup
answers `refusal` too: `{ kind, title, body, button }`. Show those words. `min_purchase` goes back to the amount, `in_checkout` looks
the same code up again, and the rest go back to a new scan.

## Decisions made while building

- **One counts column.** The design named about 20 columns on `AdCampaign`. They are one `results_counts` (jsonb), written by
  the counting function and never sent as it is. The delivery's eight times are columns.
- **Later parts stay out:** Left after costs, Profit estimate, New and returning customers, 90-day totals. "Less than paper" takes the
  third tile, as on the small-town drawing.
- **A campaign from before this** has no "Shown in the mailbox" or taps lines, instead of a row of zeros.
- **Suggestions:** the rules that need only this campaign's own numbers. The ones about customers coming back, costs and the same homes
  again are part 2.
- **Withholding** (`sift`): counts are taken in a fixed order, and each is shown only when it, and its difference from every shown count it
  contains or is part of, is nobody or ten and more. 200,000 random campaigns gave nothing away.
- **A note has no Pause.** Pausing one did nothing (it stayed on the shelf, and nothing is charged), so `can_pause` is false for a note.
- **`mail_offer` and `mail_note`** are in the visit sources and in neither fee list.
- **The drawing of a first mailing in a small town** says $5 for 30 homes. The least there is $6.

- **A small campaign has plain lines, no bars.** One full bar beside "Kept private" read as a result.
- **The first two days say little:** no "Was it worth it?", and no "cost you nothing", while homes are still opening it.
- **Nothing left, nothing promised.** With the budget read to the last dollar, no line, button or question speaks of a refund.
- **The server writes the question before a campaign is ended**, with what really goes back: one ended within an hour of paying,
  unread, can lose $1.00 (`untouchedRefundTerms`), and no app said so before.
- **"Draft it wider" shows only when a wider ring exists**, and goes to the first one with 50 homes and more than were reached. Where
  no ring has that many, it takes the nearest of the largest and says how many homes that is.
- **Compare judges nothing in the first two days**, says when this campaign is still running, and says "too close to call" when a
  difference could be chance.
- **A disputed payment promises no refund.**
- **When a page can't be read again**, the last one stays, with the time it is from. After a relaunch without a connection there is
  only the error and Try again: the page isn't kept on the phone.

## What was built, and checked

Server
- [x] The page, the counts, what homes did, compare, draft again, the counter's words and amounts, the order-started event

Web (`frontend/apps/web`, `frontend/packages/api`)
- [x] Results page from `page` (`components/business/mail/CampaignResults.tsx`), every state, light and dark, at 390, 1,280 and 1,920 px
- [x] Compare's picker, the suggestion's button, the composer opening on a step
- [x] Shelf: `seen`. Offer page: taps, `source=mail_offer`, Share through the server
- [x] Composer: a button for a postcard (the phones had it). The location was already there on the web and iPhone
- [x] Scan coupon: three amounts, the refusals

iPhone, iPad and Duo (`Features/Businesses/MailOffers`, `Features/Mailbox/LocalOffers`)
- [x] The same results page, the picker, the button, and Scan coupon
- [x] Shelf: `seen`, and taking a piece off it. Offer: taps, a link to the business's page (it was missing), Share through the server

Android (`ui/screens/businesses/mail_offers`, `ui/screens/mailbox/local_offers`)
- [x] The same results page, the picker, the button, and Scan coupon
- [x] Composer: which location it is about, when there is more than one. A button for a postcard needs its words and its link
- [x] Shelf: `seen`, and taking a piece off it. Offer: taps, Share through the server
- [x] The business mail link opens Mail & Offers over Loyalty & Offers, where it stopped before

Then, on all of them
- [x] The list under "Checked on every platform" in the design, as the business and as a resident
- [x] Loading, error with Try again, and the last answer while it can't be read again
- [x] An app from before this still shows its own page: `dev`'s answer for 37 campaigns is in the new one, unchanged
- [x] A fresh reader's critique of the new screens, then one more pass (two rounds at most)

## Before merging

- Not before the update to production of December 27 or 28 is live, and the founder or the session leading it says so.
- The migration is dated December 28, 12:00. Date it after the newest one on `dev` just before merging, or staging refuses it.
