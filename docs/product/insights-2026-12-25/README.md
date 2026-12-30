# Insights: mail results, your own content and money, and business intelligence (December 2026)

On December 25, 2026 the founder asked how well Pantopus shows businesses and people how their things are doing, then
said to follow a five-phase plan in full. This is that plan as a design and a build list, checked against `dev` at
`5546ecab51`. **The repairs (part 0) are built. Part 1 is being built:
its server is done, and [how it is built](mail-results-build.md) says what is left.** The screens are drawn on
[one canvas](https://claude.ai/artifact/ECby7zE8QKJzVxjjncTNea) (the founder's, private), 73 of them, a page for each phase. The businesses, people and numbers on them are made up. Two
reviews checked the set; what each found is applied, or answered under "Where the design differs from the reviews".

Every page answers three questions in this order: **what happened, was it worth it, what should I do next.** The first
card answers in one sentence. The detail is one tap below it. No marketing words: never ROAS, CTR, funnel or attribution.

## Decisions in force

The plan recommended an answer to each, and the founder said to follow it. The first two are locked (December 25). The rest
stand unless the founder changes one.

1. **Locked. Paid reads and what was spent are exact** on a paid campaign, from the first read, because they are the
   business's bill. Everything else a home did stays private under 10. The footer on every results page: "Your bill, orders,
   and coupon scans are always exact. Mailbox activity, taps, and repeat rates stay private below 10 homes. Above that, what homes did
   moves in steps of 10 or more." A count stays where it was last shown until ten more homes are in, so that reading the
   page twice never shows what one home did in between (December 30).
2. **Locked. Sales you missed comes in two steps.** 4a: orders started and not finished, and orders turned down as sold out.
   4b: times people wanted and couldn't have. Its row stays out until every app counts it, and whenever booking is off.
3. **Coupon uses and recorded sales are exact**, even from 1 to 9. The business already made those sales.
4. **The smallest budget fits the reach:** the larger of $5 and (reach × $0.20), and never more than $25.
5. **Counting never changes a fee.** Visits from mail are recorded as `mail_offer` or `mail_note`, for counting only. Only a
   redeemed coupon counts as a customer Pantopus brought; a free customer note never does.
6. **Notices start as templates** in the postcard and the customer note. A separate Important notice comes in phase 5.
7. **A person's insights are private to them.** Money shows only in Pay & Wallet, never on a profile, and there is no general
   count of profile visits.

## Privacy

| What | Rule |
|---|---|
| The bill: funded, spent, paid reads, refunded | Exact |
| Sales the business made: coupons used, recorded sales, discounts, uses without an amount | Exact |
| What homes did with the mail: shown, opened, dismissed, stopped, taps, when they opened | Shown from 10 homes up |
| Groups inside customers: new, returning, came back, came back without a discount | Shown when the group and the rest of it both have 10 or more |

- **Subtraction counts.** A number is withheld when it and any other number shown, the exact ones included, leave a group of
  1 to 9. Example: 15 opened beside an exact 12 paid reads gives away 3 homes, so Opened is withheld.
  Two overlapping counts and their total give groups away too: 24 Directions and 19 page visits by 32 homes leaves 8 who
  only visited. Two exact numbers side by side (12 paid reads, 4 uses) are allowed: both are the business's own.
- **One count inside another counts too.** Opening the code clips the coupon, so clipped 31 beside code opened 22 leaves 9.
  The same goes for two periods of one number (30 and 90 days), and for percentages with a known total.
- A withheld number always says **Kept private**, because one hidden by subtraction can be above 10. Zero, "still arriving"
  and "no amount" are never written the same way.
- An overlap or reach shown while the owner moves the area is rounded or in words ("Most of these homes"), never exact.
- To a resident we promise what is true: the business sees totals only, and an order shows it that order, like any other.
- The server decides what is withheld, once, for every app, the statement letter, the suggestions and Pantopus AI. A
  suggestion never fires on a withheld number.
- A customer note never shows opt-outs or stops. It says "Sent to up to".
- No home, name, address or time of one home's action ever leaves the server.

## What each number means

| Shown as | Meaning |
|---|---|
| Delivered | Homes it was sent to, fixed when delivery finishes. A later opt-out never lowers it |
| Shown in the mailbox | At least half of the piece was on screen for a second, on an open shelf. Once a home |
| Opened | The first time the offer was opened. Once a home |
| Shown, not opened | Shown less opened. Never called ignored |
| Not seen yet, as far as we know | Delivered, and neither shown nor opened |
| Dismissed | Taken off the shelf without being clipped or used, and without stopping the business |
| Stopped your offers | The stop came from this piece (`stopped_business_at`), not from settings |
| Visited your page, website, Directions, clipped, started an order, opened the code | The first time each home did it. Not steps of one path |
| Coupons used | Redeemed in store or on Pantopus |
| Recorded sales | After the discount, from receipts typed in store and payments captured online. "At least" when a use has no amount |
| Booked, collected, still to collect | Booked is the price after the discount. Collected is shown before and after refunds. Still to collect is booked less collected |
| Discounts you gave, refunds | Their own lines, never folded into sales |
| Left after costs | Full price of the recorded sales, less the discount, less goods and labor **as a share of the full price**, less advertising. The plan took costs from the discounted price, which hides a discount that is too deep: its $127.50 is about $60. "Or more" when some uses have no amount and each sale leaves something after its discount; otherwise "about". Before payment fees and overhead |
| Extra sales that cover it | Likely cost ÷ what is left of one sale after this offer's discount |
| New, already a customer | Uses by accounts that have paid on Pantopus. An in-store scan names the account that clipped it, not who came in, so it is counted apart |
| Cost per use | What the coupons cost ÷ coupons used. A postcard's cost is never in it. Never called cost per customer |
| Paid reads | Reads of 8 seconds or more that were billed. Homes that cost nothing are delivered less these |
| Came back | A captured payment, a finished order or booking, or a punch-card stamp after the coupon was used, never that purchase itself. Only people whose 30, 60 or 90 days have passed |

## The screens

### 1. Mail results

Status, budget, Pause, Resume and End stay as they are. Under them: the answer, one suggestion, then sections that open.

- **Coupon:** coupons used, sales and spend in one sentence; cost per use, sales per ad dollar, saved against paper.
- **Postcard:** reads and taps. Never clipped, used or sales.
- **Customer note:** sent and opened, and link taps. Never a budget, sales, paper or opt-outs.
- **Small campaign:** uses and sales lead; what homes did is kept private.
- **A coupon used on bookings:** booked, collected and still to collect, each on its own line.
- **The other states:** first day, fewer homes than expected, paused, budget used up, refund on its way, refund returned.
- **Before it arrives:** the delivery time, the reach, the likely and the most cost.
- **Scan coupon:** three amounts in one tap, from the business's usual sales, or type one.
- **Web:** the same sections side by side.

### 2. Mail intelligence, and the resident's side

- **Mail & Offers:** today's cards with a result line added, and the last 90 days on top.
- **90-day and all-time totals:** new and returning, who came back and without a discount, what they spent, when people
  respond, and one pattern once there are three campaigns.
- **Compare:** per 100 homes and per use, with one earlier campaign or two or three the owner picks. It says when the
  difference could be chance.
- **Profit estimate:** from what the business keeps of a sale, asked once and always changeable.
- **Composer:** what the business wants from it, an honest forecast, how many extra sales cover it, checks before sending,
  notice templates, and a button on customer notes.
- **Resident:** Your savings; why am I seeing this; useful, not for me, already a customer, fewer like this, stop.

### 3. People and their money

"View insights" in the menu of your own thing, never a new tab: a post, a Moment after it ends, a listing, a task you posted
or did, and a plan you host. **Pay & Wallet** gains a period and one summary: earned after fees, spent after refunds, saved
(never counted as income), and good you did, with a link to Home money. Profile link opens stay as they are.

### 4. Business Insights

New cards on today's page, which keeps its other cards. "What brings customers" takes the place of "Where people found
you": what brings customers, best sellers, sales you missed, quiet regulars, busy hours, revenue by day
(for `finance.view`), and followers, reply time and punch card. **A letter to the owner** comes on Mondays, or monthly, in
their Mail.

### 5. Later

Ask Pantopus AI about the business, always from the server's own totals. Important notice, for customers only and never an
offer. A held-back group for mailings of 1,000 homes or more. Comparison with similar businesses, from 10 businesses up.

## States every page has

Loading (its own shape in gray), nothing yet, loaded, and an error with Try again; one part that failed says so and the rest
stays; offline, the last answer with its time. Staff with `insights.view` and without `finance.view` see no dollar amounts
anywhere: the Revenue tile gives its place to Reviews, the Sales columns and the revenue card go, and lists sort by count.

## Big screens and dark

- **iPad and the open Duo** use the shared pieces in the [iOS guide](../../../frontend/apps/ios/CLAUDE.md): `ListBesideDetail` for
  Mail & Offers (no Back on the results beside it), `WizardShell` with its live preview for the composer, `WideColumns` for
  Insights and Pay & Wallet, a column on each side of the Duo's fold, and the sidebar from 1,024 pt.
- **Dark:** iPhone uses the app's own dark colors (`#0D1117` ground, `#161B22` cards), and the website uses its slate ones in
  `globals.css`. They differ on purpose. Android shows light colors only today. The busy-hours grid runs from dark to bright.
- **Where they open:** Business Mode, Customers: Insights has its own tab there, and Mail & Offers is under Loyalty & Offers.

## Suggestions

One at a time, from fixed rules, each with what we saw, why it may matter, what to try, and one button. It never calls a
winner on a difference that could be chance, never offers an ad for hours when people were turned away, and never blames. A button opens a
draft or a setting and never sends. Order: something broken, then too early, then the strongest signal.

| What we saw | What to try | Button |
|---|---|---|
| Uses without a receipt amount | Tap an amount when you scan | See how |
| Under 48 hours, or many not shown yet | Wait | None |
| Few homes reached, or few shown | A wider area or another week | Change the area |
| Shown, few opened | A new headline or photo | Draft with a new headline |
| Opened, many under 8 seconds | New words or photo. Those looks were free | Draft with new words |
| Read, few clipped | A simpler offer or a lower minimum | Draft a simpler offer |
| Clipped, few used | More time, or use online too | Draft with 30 days |
| Orders started, few finished | Order as a customer would | Review ordering settings |
| Code shown or Directions tapped, few used | Try the scan at the counter | Test Scan coupon |
| Used, few came back after 30 days | A punch card or a free note | Set up a punch card |
| Good sales, little left after costs | A smaller discount or a higher minimum | Draft a smaller discount |
| Many dismissed or stopped | Send less, or only to people who just moved in | None |
| Same homes again, flat sales | **Don't send yet** | Remind me in 3 weeks |
| Used well, healthy margin, budget gone | A wider ring | Draft it wider |

## Build order

Every change to the database is a new column or function. **No new tables.** Each part has one list, below, for all platforms.

### 0. Repairs first

Mail campaigns were switched on in production on December 17, so these could already reach a real business. Repaired on
December 25 (`20261226014500_mail_campaign_true_counts.sql`: five columns and one counting function, no new table).

- [x] A free item or two-for-one keeps the amount staff typed.
- [x] A booking's coupon counts what its payments brought in (the deposit, then the bill for the rest), and what is booked and
      not collected yet is kept apart. A booking that is cancelled has nothing more to come.
- [x] A sale refunded in part counts less, and one refunded whole after its coupon ended counts nothing.
- [x] Delivered stays what it was when a home changes its settings later. Mail taken back before its morning was never
      delivered. Each home's morning is in its own time zone, so the database asks it of each piece.
- [x] Taken off the shelf, and stopped from this very piece, are counted apart. Neither is shown yet (part 1).
- [x] A read of a customer note marks the campaign to be counted.
- [x] The results page and the closing letter follow the rules above: the bill and the coupons used exact, the rest from 10
      homes up, and nothing another number gives away. Both say "Kept private".
- [x] Postcards and customer notes have only their own lines, on all three apps and in the letter, and a free note never
      speaks of paying or refunds.
- [x] iPhone and Android show a refund on its way, and the bank's note when one came back. iPhone also shows a refund sent, and
      the fee kept.
- [x] Every clipped coupon gets the 3-day reminder. One that isn't in the Vault opens Mail: no phone app opens a link to one
      offer yet.
- [x] The smallest budget fits the reach, on the server and in all three composers. A small area starts at the budget that
      covers every home in it.

### 1. Trustworthy mail results

Approved by the founder on December 25. Built on the server and all three apps; how, and what was checked, is in
[mail-results-build.md](mail-results-build.md).

- [x] `CampaignDelivery`: `seen_at`, `stopped_business_at`, `tapped_website_at`, `tapped_directions_at`, `tapped_profile_at`,
      `tapped_order_at`, `checkout_started_at`, `qr_shown_at`, `shared_at`.
- [x] `AdCampaign`: the matching counts, `initial_delivered_count`, `avg_dwell_seconds`, `missing_receipt_count`,
      `booked_value_cents`, `collected_sales_cents`, `discount_given_cents`.
- [x] `POST /api/mailbox/v2/offers/seen` and `POST /api/mailbox/v2/offers/:deliveryId/tap`. The code's own read stamps
      `qr_shown_at`.
- [x] `mail_offer` and `mail_note` as counting-only sources, kept out of `DISCOVERED` in `pricing.js`. Quotes already leave
      `mail_coupon` out on purpose (`DISCOVERED_SOURCES` in `quotes.js`): that stays. **Before and after, the same purchase
      has the same fee.**
- [x] The offer links to the business's page on iPhone, as on web and Android. Dismiss on the shelf on both phones. Share with
      household does more than save to the Vault. The web composer gets the postcard button and a choice of location.
- [x] One `checkout_started` event for every order page, with the business, the delivery if there is one, and the bag's
      subtotal. Phase 4a reads the same event. Nothing records an order being started today: `BusinessOrder` begins when it is
      placed.
- [x] When homes opened, as first day, days 2 and 3, and day 4 or later.
- [x] The results page for each format and state (1 to 9 reads, nobody used it, on hold for a payment dispute), choosing
      campaigns to compare, the amounts and the refusals at the counter, and the first suggestions.

### 2. Mail intelligence and the resident's side

How it was built, and what changed on the way: [mail-intelligence-build.md](mail-intelligence-build.md).

- [x] `default_margin_pct`, a new empty column: what the business keeps of a full-price sale, asked once.
- [x] Who came back in 30, 60 and 90 days, and without another discount, counting only people whose days have passed.
- [x] Everything under screens 2 and all the suggestions. Your savings adds up `discount_applied_cents` and
      rewards. Money for reading mail is earned, never part of savings, and shows only where rewards are open.

### 3. People and their money

Built on the server and all three apps; how, and the decisions made on the way, are in [people-money-build.md](people-money-build.md).

- [x] The monthly summary counts every kind of payment, in the person's time zone (before: only finished tasks, in UTC).
- [x] Periods in Pay & Wallet; the web shows money there and never on the public profile; Year in Mail stops saying $0;
      Earn has its own wallet filter. The phones' own-profile month card no longer shows or shares amounts either.
- [x] Seller totals really cover 30 days (`marketplace.js` added up all time); task views; `bid-stats` gets a screen.
- [x] Post opens and saves for the author; a Moment's totals stay after it ends, without names; plan views.
- [x] A plan's page counts yes, maybe, no, no answer and waiting for the host's OK. **How many came** isn't known on a free plan
      (only a paid one has `checked_in_at`; others have the people who said how it went), so the host is asked once, in one tap.
- [x] One listing and all your listings are two pages. Listings wait for `marketplace`, and tasks for `open_gigs`.

### 4. Business Insights

- [x] Repairs: the web's "Inquiries & quotes" is really button taps; a page refresh counts once (`businessPublicPage.js`);
      scheduling stops at 200 bookings; the wording of quotes waiting; pay-at-pickup and gift-card orders count as sales and
      visits while the payout figures stay exact; the gaps between iPhone and Android.
- [x] 4a: the new cards and the owner's letter, beside every card, link and button today's page has. Revenue goes by week over 90
      days and by day over 7 or 30. A sold-out decline keeps its reason and its items, so the top item can be named.
- [x] 4a: `mcp_agent` stays on a tap, a new customer and an order, not only on a page view.
- [x] 4b: a booking page that opens with no free times notes the service and the day, never who. On all three apps.

### 5. Later

- [ ] The four pieces under screens 5, each with the founder's word first.

## Checked on every platform

For each part, on the web, an iPhone, an iPad, the open Duo and Android, as the business and as a resident:

1. The number is the same on all of them, after a reload or relaunch too.
2. A campaign to 25 homes gives nothing away, by subtraction either.
3. Coupon, postcard and customer note each show only their own lines.
4. Zero, still arriving, no amount and withheld read differently.
5. The fee on an order, a booking and a quote is what it was before.
6. Large text, dark mode and a screen reader.

## Where the design differs from the reviews

- **iPhone dark colors stay as drawn.** The review took them for GitHub's. They are the app's own, in
  `Assets.xcassets/Colors/Neutral`. The website's slate colors are drawn on the website's screens.
- **"About $60 or more", not "At least $60".** The sum is $59.57.
- **The customer's words on an in-store scan** say we can't match it to a later visit. The code does know which account clipped it.
- **"Update roll box stock"** replaces Saturday's stock: an item has one stock number, not one for each weekday.

## Not drawn

Built from the same pieces, and still to be looked at in the apps: the all-time view and its small-town version, web versions
of the postcard, note, scan and composer pages, Android (the same order as iPhone), large text, Year in Mail, rewards for reading
mail inside Earned, the monthly version of the owner's letter, and the mail types after notices.

## The founder's own steps

- The business ad terms and the privacy policy line about totals (EG1 in `NEXT_STEPS.md`). The policy says nothing about
  either today, and mail is already on.
- **How fast someone at Pantopus reads an Important notice.** The screen has a blank for it: a recall can't wait for a weekday.
- A word on each piece of phase 5 before it starts.
