# Crew Day

One local crew serves several homes on one trip. Each household gets its own private quote, chooses whether to book and
pays only for its own work. Someone who scans a door hanger can ask a question or a price in a phone browser with no
account and no app.

This follows the founder's product and pilot brief of December 26, 2026 and the December 28, 2026 simplification and hardening blueprint. Legacy `backend/services/dispatch/crewDays.js` no longer creates or discovers new groups (historical rows stay readable), and Pantopus AI (`backend/services/ai/dispatchTools.js`) routes directly to open Crew Days here. Hand-arranged street payment links (`backend/services/businessMoney/crewDayLinks.js`) remain available for operator use.

## Where the code is

| Part | Place |
|---|---|
| Tables | `supabase/migrations/20261229000700_crew_day.sql` and `20261229400200_crew_day_foundation.sql`: `CrewDay`, `CrewDayBooking`, `CrewDayEvent`, `CrewDayInterest`, `CrewDayProposal`, `CrewDayTemplate`, and `BusinessInvoice.crew_day_booking_id` |
| Server | `backend/services/crewDay/` (each file says what it does), `backend/routes/crewDays.js`, `backend/routes/adminCrewDays.js`, `backend/jobs/crewDayJobs.js` |
| Words | `backend/services/crewDay/words.js` writes every state, who acts next and the deadline once. The web, iPhone and Android show them as they come and never write their own |
| Web | the invitation `/crew-day/<code>`, a guest's private link `/crew-day/visit/<token>`, Your Crew Days `/app/crew-days`, the crew's days under Orders, Pantopus's page `/app/admin/crew-days` |
| iPhone and iPad | `frontend/apps/ios/Pantopus/Features/CrewDay/` (`Household`, `Crew`, `Shared`) |
| Android | `frontend/apps/android/app/src/main/java/app/pantopus/android/ui/screens/crewday/` |
| Search | "crew days" in the app's own search: `crew_days` and `biz_crew_days` in `backend/services/goTo/destinations.js` |

There is no switch: once merged and released it is available, and it does nothing until a crew opens a day.

## The rules

1. **Asking never books.** A question, a request and a quote take no spot and no card. A home is on the route once it accepts
   one quote, for exactly the total it saw, and saves a card with consent.
2. **A message never changes a price.** Every quote is kept as it was sent, with when it was accepted. Extra work is a
   proposal until the household approves the new total and its card covers it; the original agreement stands until then.
3. **The card is held 24 to 48 hours before the visit** (at once for a nearer one) and charged when the household says it
   looks good, or 24 hours after the crew reports the work done with nothing wrong reported. A saved card is never called a
   payment. A new date or total places a new hold and lets the old one go.
4. **A card that fails takes the stop off the route** until it is fixed by a stated time; then the spot is released and both
   sides hear.
5. **Leaving is free until the crew starts the work.** Nobody else's price moves.
6. **Two kinds of day.** *Guaranteed*: every reservation is honored whoever else joins. *Group minimum*: it goes ahead once
   enough homes commit, or the crew says so sooner at the same prices; past the deadline it closes and nobody pays. Once it
   goes ahead, nothing takes that back.
7. **Rain, a locked gate or a missed visit** is an offer of new dates to each home, answered one by one. Silence at the
   deadline releases that spot, free.
8. **A problem pauses that home alone**, the charge or (after it) the crew's payout. Pantopus support owns it and answers by
   5 PM the next business day.
9. **Privacy.** The invitation shows the offer, and a count only on a group-minimum day whose crew chose to show it. A home's
   messages, notes and steps are for the people on its route and the business's owners and editors. Before booking, a crew
   quotes from scope, county-record home dimensions (`sq_ft`, `lot_sq_ft`), and photos; exact house numbers stay hidden
   during quoting unless the household explicitly opts in (`share_address_for_quote`), and open to route staff from 5 PM
   the evening before to the end of the visit day. Access instructions are asked for after booking, wiped immediately on
   urgent safety/damage/wrong-address incidents or when work is done, and can be taken back any time. A crew's calendar is
   used as contiguous free hours (`contiguousFitCount`), never whose job it was.
10. **Who can open a day.** Any business editor can save a draft or service template (`CrewDayTemplate`). Opening a day
    requires a published business with payouts on; verified businesses open at once, others wait for Pantopus. Default
    `discoverable` is `true`, and `booking_closes_at` defaults to `window_end` so truck-on-the-street walk-ups can join
    with an immediate card hold while spots remain.
11. **Attribution & fees.** Published rates apply without changes: `15%` all-in (`10%` founding, card processing included)
    for Pantopus-sourced homes (`origin_kind` `'request'`/`'operator'`, Nearby, or Street Request), and `2% + card` (`0% + card`
    founding) for a crew's own customers (crew-initiated direct link, QR hanger, walk-up, or repeat customer). `fee_basis`
    locks at first qualifying interaction on `CrewDayBooking` and is honored by quotes, projections, holds, and invoices.
    Optional tips take `0%` Pantopus fee (charged separately via `invoice_tip` after the main visit payment succeeds).
12. **Street Interest Pool & 3 Quick Proposals.** Neighbors within 1,600 m of an open street request see privacy-safe demand
    (no count at 1 home; *"X homes near Maple Lane want Gutter Cleaning"* at 2+ distinct homes, never starter identity,
    house number, or note) and can tap "Count me in" (`CrewDayInterest`, deduplicated per `home_id`). Up to 3 local crews
    can submit withdrawable 24-hour quick proposals (`CrewDayProposal`, enforced by database trigger). The starter sees the
    first proposal immediately, receives a reminder halfway through the window (12h on a 24h offer), and interested
    neighbors unlock fallback selection at 75% (18h) before expiry (24h). Choosing a proposal opens the Crew Day for the
    street and never auto-books any home. Opening a day checks per-home area and month compatibility before marking requests
    `offer_ready`.
13. **Day-of hardening & post-job flywheel.** Crews have a 12-hour post-window grace period to report completion with photos
    even if `Start work` was not tapped; locked-gate stops require access confirmation (`We got in`) before starting and
    support `Skip for now` (`POST /homes/:id/skip`) to defer a stop to the end of today's route without marking it missed or
    releasing its hold; scope adjustments support photo proof (`purpose: 'extra'`) and require explicit household approval;
    failed guest completion notices pause automatic 24-hour capture for operator follow-up; paid visits write back to
    `HomeMaintenanceLog`, unlock verified business reviews, and trigger seasonal repeat reminders when opted in.
14. **Pilot bounds & tracking.** Pilot limits stay at `1–8` homes, `100–1,600 m` reach (`400 m` default), and free
    cancellation until work starts (recording `cancelled_within_24h` for pilot measurement). One account or guest email can
    book multiple distinct physical addresses on the same Crew Day.

## What every app must do

The list the web, iPhone and Android were checked against on December 26, 2026, with Stripe test cards. The phones have
everything but the line without an account, which stays on the web. Not seen working: a "paid out" amount (no real payout
runs on a test server), a printed card on paper, and anything in the founder's list below.

**Neighbor**
- [x] Open the invitation: service, crew with its real checks and reviews, date and hours, price and what it is for, what is included and extra, whether the day goes ahead
- [x] Ask the crew, share with a neighbor and check a price before booking, with no card
- [x] Check a price: address (and unit), what fits the home, extras, a note and photos; outside the area, full, closed and called-off days say what to do next
- [x] Without an account: a code to an email address, then the private link; the same address gets its visit back
- [x] Before reserving, together: address, date, arrival hours, total and tax, what is included, preparation, payment terms, cancelling
- [x] Reserve with a card and one consent; the group minimum said plainly
- [x] After: calendar, conversation, access instructions, gate is ready, cancel free, and an account offered to a guest
- [x] New dates, extra work, a card that needs attention, the arrival time
- [x] Review with photos and the exact deadline; looks good, or something's wrong; receipt and any refund
- [x] Your Crew Days, a card on Today, asking one crew for a day ("Waiting for the crew")
- [x] Asking any local crew: how many crews it was sent to, when one is setting up a day, and asked first before a request is taken back

**Crew** (Business Mode, Orders, Crew Days)
- [x] Create a day, or fill what is left of a day that already has a job
- [x] Guaranteed or group minimum, tax, prices, custom quotes, what is extra, link only or found nearby
- [x] Preview, link, QR card to print
- [x] What needs a reply first; quote, answer, message everyone
- [x] Confirm early; move for rain and see accepted, waiting and declined apart; a stop list for each date
- [x] Route in order, on our way, running late, can't get in, start, extra work, photos and summary
- [x] Projected net, collected and paid out shown apart
- [x] Repeat a day; past customers; a request from a street
- [x] Streets that want a crew: a line on Business Home, how far, how many homes, set up a day or pass; with none, how one gets there

**Pantopus** (web only)
- [x] Days waiting for a look, set a day up for a crew, problems, requests with no crew and how many crews heard, the pilot's numbers

## For the founder

- Texts to phones need a provider (`backend/services/smsService.js` has none), so a guest gives an email address, not a mobile number.
- A real card hold, charge, refund and payout in production.
- `IOS_CHECKOUT_LINKS`, once most people have the iPhone build with Crew Day, so that an invitation opens the app.

## Known limits

- When support takes money off a finished visit before the charge, the old hold is let go and the card is asked again. A card
  that needs its bank then fails until the household approves it from the visit.
- Stripe's own card sheet on the phones shows a Link button and a line about future payments; this version can't hide them.
- A guest's private page is only on the web.
