# Crew Day

One local crew serves several homes on one trip. Each household gets its own private quote, chooses whether to book and
pays only for its own work. Someone who scans a door hanger can ask a question or a price in a phone browser with no
account and no app.

This follows the founder's product and pilot brief of December 26, 2026 and its two prototypes. It replaces the build
kit on the unreleased `crew-day` branch (November 5), whose tables and server it is built from. The two older pieces stay as
they are: a person asking one crew through a request (`backend/services/dispatch/crewDays.js`), and one payment link for a
street arranged by hand (`backend/services/businessMoney/crewDayLinks.js`).

## Where the code is

| Part | Place |
|---|---|
| Tables | `supabase/migrations/20261229000700_crew_day.sql`: `CrewDay`, `CrewDayBooking`, `CrewDayEvent`, and `BusinessInvoice.crew_day_booking_id` |
| Server | `backend/services/crewDay/` (each file says what it does), `backend/routes/crewDays.js`, `backend/routes/adminCrewDays.js`, `backend/jobs/crewDayJobs.js` |
| Words | `backend/services/crewDay/words.js` writes every state, who acts next and the deadline once. The web, iPhone and Android show them as they come and never write their own |
| Web | the invitation `/crew-day/<code>`, a guest's private link `/crew-day/visit/<token>`, Your Crew Days `/app/crew-days`, the crew's days under Orders, Pantopus's page `/app/admin/crew-days` |
| iPhone and iPad | `frontend/apps/ios/Pantopus/Features/CrewDay/` (`Household`, `Crew`, `Shared`) |
| Android | `frontend/apps/android/app/src/main/java/app/pantopus/android/ui/screens/crewday/` |
| Search | "crew days" in the app's own search: `crew_days` and `biz_crew_days` in `backend/services/goTo/destinations.js` |

Asking, questions and prices need no switch. Everything that is paid, and every advanced part, has a setting of its own in
`backend/services/crewDay/switches.js`, all off, and staff read all of them on one page. Two more settings stand above the parts. Only
the founder sets them, and neither does the other's:

| Setting | On | Stays |
|---|---|---|
| `CREW_DAY_MORE_PARTS` | the parts outside the pilot may be switched on, each by its own setting | every limit of the pilot, and the order of its trials |
| `CREW_DAY_NO_PILOT_LIMITS` | the pilot's limits end (`pilot.js`): named crews, the one kind of work, 400 meters (then 1,600), Wednesday to Saturday and the pilot's hours (then any day, 7 AM to 8 PM), one day a week, the order of the trials with the founder's stage and the written "every transaction was reconciled" | the three gates with the daily comparison of the money, the limit on what is outstanding, the stops at the loss limit and at a dispute, tax (for everything but gutter cleaning by the lookup, never by the crew's word alone), seven-day payouts, insurance (driveways, windows and yard work open only with the packages, where the crew confirms that it covers them; roof moss and holiday lights stay closed, since they have no packages and nothing asks the crew that yet, and so does "Something else", which names no work), two people on duty (then on every weekday, until 9 PM of the next day), Washington, rain to the day's own rain date alone, and a day that never takes more homes than fit by the minutes |

`CREW_DAY_NEXT_WORD` is one of the parts, and needs neither of these two. With it, homes whose street has no offer yet read by when they hear from us, and the clock
(`backend/services/crewDay/matching.js`) keeps that time when nobody here did. Without it only staff read such a time.

A day keeps what it was opened with for its homes, whatever the settings say later. That includes its kind of work: if the pilot was set to another kind than
gutter cleaning, its days that are open when the limits end go on under the pilot's own rules, also for somebody new. Somebody new gets a place only where today's settings
allow it too.

## The rules

1. **Asking never books.** A question, a request and a quote take no spot and no card. A home is on the route once it accepts
   one quote, for exactly the total it saw, and saves a card with consent.
2. **A message never changes a price.** Every quote is kept as it was sent, with when it was accepted. Extra work is a
   proposal until the household approves the new total and its card covers it; the original agreement stands until then.
   Its hold is one of its own and stays on the card it was approved with, also when the visit gets another card. While two cards
   hold, the page names both with their sums, never one of them with the whole. Two holds are added up only where they are on the
   very same card; one whose time is over, or whose end is missing, counts to no sum and is called uncertain, whichever of the two it is, and a card nobody can tell isn't named.
   A yes to another date names every hold that goes for it, each with its card, and the one card that then holds the whole.
   A paid visit names each card with what it paid, as the payment itself has it, and no card where that is not on record.
3. **The card is held 24 to 48 hours before the visit** (at once for a nearer one) and charged when the household says it
   looks good, or 24 hours after the crew reports the work done with nothing wrong reported. A saved card is never called a
   payment. A new date or total places a new hold and lets the old one go.
   A hold that is lost before the work, because it ran out or for any other reason, is never replaced by itself. The bank first
   says that nothing of it stands or was taken; until then that visit alone waits, no other card is asked, and it counts to what
   is at risk. Then the household confirms its card again. If the bank has taken the money, staff hear of it at once; if it
   stays silent, after half an hour. Nothing goes back by itself.
   Right before a crew sets off, or starts where it never set off, the bank is asked once whether every hold of that visit
   stands for its sum, and again if two hours have passed by the start. Without an answer within eight seconds that visit
   waits and the crew goes on to the next home.
4. **A card that fails takes the stop off the route** until it is fixed by a stated time; then the spot is released and both
   sides hear.
5. **Leaving is free until the crew starts the work.** Nobody else's price moves.
6. **Two kinds of day.** *Guaranteed*: every reservation is honored whoever else joins. *Group minimum*: it goes ahead once
   enough homes commit, or the crew says so sooner at the same prices; past the deadline it closes and nobody pays. Once it
   goes ahead, nothing takes that back.
7. **Rain, a locked gate or a missed visit** is an offer of new dates to each home, answered one by one. Silence at the
   deadline releases that spot, free.
   Where a home asked for another day itself, the crew's time goes to as many as fit, also when two say yes in the same moment:
   a visit first writes that it is on its way there, then looks, and no bank is asked before the time is its own. Whoever comes
   second keeps its visit and its hold. A look that broke off holds nobody up for longer than a minute (`backend/services/crewDay/sameTime.js`).
8. **A problem pauses that home alone**, the charge or (after it) the crew's payout. Pantopus support owns it and answers by
   5 PM the next business day.
9. **Privacy.** The invitation shows the offer, and a count only on a group-minimum day whose crew chose to show it. A home's
   messages, notes and steps are for the people on its route and the business's owners and editors. A crew reads a home's address while it prices that home, then only from 5 PM the evening before to the end of the day, and only the
   people on the route. It is closed while a visit is stopped before its work began. Work that began keeps it until it is reported, for
   a day after its own at most, and is reported whatever its card does: then only the payment waits, and the crew reads that it is open,
   never why. Access instructions are asked for after booking, go when the work is done, and can be taken back any
   time. A crew's calendar is used as hours, never whose job it was. Whoever sent a photo can cover a part of it, which is then
   gone from the file, and one that is left out or replaced is deleted from the storage once nothing of the visit uses it
   (`backend/services/crewDay/photoGone.js`).
   A face seen only after the report was sent: the crew, or staff, take that one photo out of it (`backend/services/crewDay/photoOut.js`).
   It is gone for the home and the crew at once, and so is every link to it. Both read that a photo was taken out, by which side and
   when, never why. A report keeps at least one photo, so its last one goes only with another in its place. The file itself stays
   for staff alone and isn't deleted, because a problem can still be reported for two weeks after the charge.
   Stored photos that nothing names, because the answer to the upload got lost or they came after the report, are listed for staff with
   their count once they are a week old (`backend/services/crewDay/photoList.js`). The clock looks once a day and deletes nothing.
10. **Who can open a day.** A published business with payouts on. One whose documents Pantopus has checked opens at once; any
    other waits for Pantopus. A day Pantopus sets up waits for the crew's yes.
11. **The waitlist goes first.** A spot that opens is offered to the home that waited longest, for 24 hours, then to the next;
   a newcomer gets a price only when a spot is free beyond the line.
    Somebody at Pantopus may put a home that is in line before the others, for a reason that stays on record: it gets the next place
    that opens. That takes no place, price or time from anybody who was asked already (`backend/services/crewDay/line.js`).
    Once a day goes ahead, a home that moves to another date gives its place back: the next in line gets it, the crew's count and
    projected money are without that home, and it can come back only while a place is there. Before that every home counts. A day
    that moves as a whole keeps the homes that go with it, and one that had left before stays away
    (`backend/services/crewDay/moved.js`; the database counts by the same rule).
    Off (`CREW_DAY_MIXED_LENGTHS`): short and long homes on one day. The day keeps which mixes of its kinds fit, each home in one
    free stretch, and the database lets nobody in beyond them. Then a free place goes to the first in line whom it fits; a home that
    needs a longer one keeps its rank, reads why at 9 AM or 5 PM, and comes before anybody new (`backend/services/crewDay/lengths.js`).
    On such a day a home that moves away gives its time back, so it comes back, or joins others of the day on a rain date, only
    while the time is there: the server says so before anybody agrees, and the database looks at every new date and new hours.
12. **One charge, for the total agreed.** A hold is only ever taken for exactly the current total, by the card the page names.
   A charge that keeps failing for something other than the card is tried less often, and Pantopus is told.
   Of two cards the one given last counts: a request for an earlier one that arrives late is refused, with the visit as it is
   now, and nothing is asked, held or let go for it (`paymentYes.js`, take).
13. **A saving is shown only** against the crew's own published catalog price for the same work, both totals as a home would pay
    them. The crew confirms once for each price that it is the same work and whether sales tax is in the catalog price, and is
    asked again when a price, its words, the work or the tax change. Tax that is added to the catalog price gives no comparison
    until it is looked up for each home; the crew reads that. Nor is there one across a block, or for a crew whose page is off.
    It is read anew each time, said as "if the day goes ahead" until that is sure, and not at all while the day takes no new
    homes. Homes aren't told why a saving is missing; the crew is. The visit by itself stays possible whatever becomes of the
    day: the crew's own booking page, or a message nobody has sent yet. Neither books or holds anything
    (`backend/services/crewDay/compare.js`).
14. **A request that names no crew goes to the crews that can take it.** Every published business within 25 miles whose
    categories, name, description or catalog say it does the work (or work that goes with it) finds the street in its Crew
    Days and on Business Home. The twelve that fit best also get a notice and an email, three new streets a day at most.
    They read the street, the work, the months and the note, never who asked. Nobody pays to be told first
    (`backend/services/crewDay/crews.js`).
15. **Homes that want the same work on one street are one street** to a crew: one day answers all of them, and passing
    passes on all of them, told to nobody.
16. **A draft holds nothing.** The first day to open answers an open request; so does any day a crew lets people find that
    covers the home, in a month it asked for. A day that is called off puts the request back in line.
17. **Silence ends.** A crew asked by name is reminded after 2 days and the request ends after 10, with "ask any local crew
    instead". An open request ends when its months have passed, or after 60 days. Until then, crews that join or change what
    their page says are told once a day.
18. **A guest's word on a paid visit is for the crew alone.** Somebody without an account rates its own paid visit by its
    private link within 60 days: one word for each visit, that it may change or take back. It isn't on the crew's public page and doesn't
    count in its stars. The crew must not be able to tell whose it is: new ones reach it in groups of three guests or more,
    without a home, a day or a time, a change comes with the next group, and all of it only at 9 AM and 5 PM. Pantopus support
    reads each with its visit
    (`backend/services/crewDay/guestRating.js`).
19. **An answer that got lost is never guessed.** Each tap that takes money carries a number of the app's own (`try_id`). The
   same number is done once, however often it comes. "Check again" asks what became of that very number
   (`POST /visits/:id/tries/:try_id/settle`), and one that never arrived is closed by the question. The button comes back only
   when that tap is over and nothing else is being asked: not after a time, not from silence (`services/crewDay/tries.js`).
   The bank's own page belongs to one card: its word comes with the code of the card the app has read, and is refused when
   the visit has another card, attempt or sum by then, before a bank is asked.
   "Held" and "paid" are only said of a tap's own bill, never of one that another card has. And a charge begins only on the
   visit that was meant: its card, sum and bill, with no card, hold or charge begun since.
   A yes to a date is such a tap too, picked or named by the crew, since it can hold the card at once. A visit that
   moves, is offered other dates or is missed gives up its hold in that same write (`money.withoutHold`). So a server that
   stops or sleeps in between leaves none behind, and never takes one away that the home has said yes to since.
   What becomes of the hold (it stays, is replaced, is a first one, waits for the bank) is part of that yes. A page that said
   one of these is refused once it is another, also when only our rule changed, and a yes kept for the crew's later answer is
   asked the same (`services/crewDay/paymentYes.js`, `does`).
   So is a move to another open day of the same crew, still switched off: the page has a yes for each of those days, about that
   day, its hours, whether it is certain, the total and what happens with the card (`anotherDay.js`).
   A visit with a credit stays on its day, for which the money was put aside. One that a bank account pays moves only to a day
   that goes ahead whoever else books.
   Its hold stays only where 42 hours are left after the visit, as for any new date, and staff see from that moment on how much it has to spare.
   Where there is no visit yet, a home's yes to a reservation says first exactly what it is going to write, and is done only once
   all of that stands: its card and each day as it was agreed to (`reservations.js`, becameOf). After a server that stopped, what is
   missing is written then, or that yes is shut out for good. It never counts as done because it had begun.
20. **Nobody works two routes at the same time.** Whoever is named on an open day can't be named on another open day of the same crew
    over the same hours, or where a home of either day moved. Asked when a day opens, when people are added to an open one and when
    homes are offered other dates; the crew reads who it is and which other day. A day that names nobody goes by the crew's
    calendar alone (`backend/services/crewDay/oneRoute.js`).
   While a crew plans a date, its calendar (`GET /business/:id/jobs`) also says whether the people it picked are free and whether the hours are in daylight (`dateCheck.js`). That only tells; opening asks again.
21. **No paid day beyond the crew's insurance.** The state's own record is asked, anew and for the very date, before a day opens
    (whoever opens it), before a new day is saved as open, before a crew's yes to an offer and before homes are offered another
    date. No, too old or can't be read are the same: that step doesn't happen, and everything that was set up stays. The crew and
    staff read what to do; a home never reads that it was about insurance (`backend/services/crewDay/insured.js`).
22. **A phone without a signal knows a stop, never a home.** A worker's list of coming stops (`GET /business/:id/my-stops`) has a place on the
    route, the kind of work in codes, its hours and what can stop it: from 5 PM the evening before, only for the route that worker is
    on, and nothing of whose home it is or where. Reading it hands nothing over and marks nothing as read. Before a kept report goes
    out, the phone asks for that one home (`GET /my-stops/:id`). A stop is never held back (`backend/services/crewDay/myStops.js`).
23. **What it usually costs here is a range, and nobody's price.** A resident reads it before asking, or "Prices pending". It comes from
    listed prices of Crew Days that people could find, of at least three crews with nobody in common, before tax, for just that kind of
    home. Both ends go past the prices to the next $20, it is the same for about seven miles around, and it stands for a week.
    Whoever is on such a crew's team reads "Prices pending", like everybody where there are too few; no page says why. It is never
    called anonymous: with three crews each end is near a price that is public on its day (`backend/services/crewDay/prices.js`).
24. **What fits a home is what it said, with the reason beside it.** A home that compares offers can put them by fit, by day or as they
    came; the page's own order stays. Fit goes by its months, its kind of day, its area and whether a price is listed for a home like
    it. Never by the price, a rating, what neighbors say or what a crew pays, and no offer is recommended. A person with more than one home on
    the street reads no reason and no order by fit, since it would leave open which home is meant. Insurance is said only
    where the state's record shows it for that day; anything else reads "Not shown here. Ask the crew". Off until
    `CREW_DAY_OFFER_REASONS` is on (`backend/services/crewDay/reasons.js`).
25. **A day belongs to one team, and nothing is in two places.** Off (`routes_at_once`), and a business without teams does what it did.
    A team has its people, vehicles and equipment, the work it is qualified for and until when, its hours, its area and how far apart its
    homes may be (200, 400 or 800 m; 1,600 m only with Pantopus's yes for that team). All it brings is held in the calendar that
    appointments use, and the database refuses whoever comes second. The minutes from one street to the next are the crew's own number,
    and so are the minutes around a river or a closed bridge that it draws; a home across such a line is outside the day. When a crew
    says yes to an offer, only that team's other offers over those hours close. What changes later cancels nothing: homes keep their
    visits, the crew reads what to do, and nobody new gets a place that the team can't serve. Homes never read a team
    (`backend/services/crewDay/teams.js`, `travel.js`).
26. **A calendar outside Pantopus says only when somebody is busy.** Off (`calendar_sync`), and only together with teams. A person
    connects their own Google or Outlook calendar, an owner or editor one for a team. Kept is from when to when, never what, where or
    with whom, and nothing is written there. Those hours take no new visit and no new date; they cancel nothing. Before a day opens, an
    offer is confirmed, another date is offered or somebody comes onto an open day, it is read again. When it
    can't be read for now, the last known hours still count, and the crew says that it looked itself, which stays on record. A busy time of exactly the day's hours is asked
    about too, until the day is open: it may be the crew's own note of it. On an open day it is. A home from the waitlist whose offer doesn't fit
    any more goes back to its place in the line without a price, and is asked again when a spot is there; only after a whole, fresh
    reading. Homes never hear whose calendar it was. When the person's yes is over, here or at Google or Microsoft, when they leave, when
    their team ends or with their account, keys and hours go at once, also while the switch is off; taken back over there, they
    hear it once. An open day keeps only numbers of it, never hours, a name or an id, and takes no more homes than before until
    its crew sets the number again. Google and
    Outlook are each closed until the founder has registered Pantopus there and set its keys
    ([what to register](calendars-setup.md)). For tests it speaks to a stand-in on the same machine alone
    (`calendars.js`, `calendarProviders.js`).
    An owner or editor can say yes beforehand to one offer on a street's pool. Off (`accepts_itself`), only with such a calendar, and never
    while the pilot's limits stand. The yes belongs to what was on the screen, up to the number of homes it names: once anything of the
    offer, its street or what is left for the crew changes, or the person's place in the team, the calendar or the switch does, it is over
    and never comes back. When the homes are there, from 8 AM to 6 PM, the calendar is read anew and the crew's own confirmation is pressed,
    with every check of a tap. Whatever isn't known, or isn't free, means that the crew is asked as always. The day takes no more homes than
    that yes named, until the crew raises it. The record says "by itself", after whose yes and from when. The team hears it once; homes read
    only that the crew confirmed (`yesAhead.js`).
    The same yes can let homes reserve at once, off behind a switch of its own (`instant`) and only on an offer that comes for one home too.
    The home reads before its tap: "If the crew's calendar is free, you're booked right away. If it isn't, or we can't tell, the crew is
    asked first." Only a tap that agreed to this opens the day, at any hour, with the calendar read in that tap. It reads so only while
    the crew can still be asked before the offer and the day run out, and no other crew of that street is checking. An offer that isn't what
    was sent opens nothing by itself. Homes that reserved it before come along when they agreed to this work at this price; a crew's new name
    or our own new wording changes nothing. Who doesn't come along hears why, and loses that day only once it is open. From 8 PM to 8 AM only
    the home that tapped hears at once: all that the opening changes for others, they hear from 8 AM on, once, and a card that needs its home
    has its time from then. The crew reads then how many homes there are and how many left in the night; its page shows the day at once.
    What can't open at night goes to the crew in the morning. Known: when the crew taps its own yes in the very moment in which a group is
    put back, a home can wait on although that day is open, or its visit can end. That is a matter of milliseconds, and nothing is charged.

## Packages

A crew can offer two fixed packages of a kind of work instead of its own list of prices: gutters, driveways, windows or yard work, each behind a
switch of its own, all off (`packages.js`; questions and bounds in `scopes.js`, the same for every crew).

- A day has packages or own prices, never both. Beside the packages there is always a private price. The crew says the prices, the minutes of the
  work and of the way, and what it can do; Pantopus fills in none of it.
- A home answers a few questions. Its answers alone choose the package: nothing is concluded from a photo, from another answer or from what is known
  about the property. "Not sure", and an app that doesn't ask, lead to the private price.
- Answers hold for the home they were given for: a new note keeps them, another home or address starts without any.
- Another answer before reserving is a new price with a new yes. An agreed price never moves by itself: what the crew finds at the door becomes a
  proposal for extra work, which the home decides on.
- The report says which photo shows what, for driveways, windows and yards also from before the work. Without one the crew says why, and the home reads it.
  For gutters a report from an app that names none counts with all its photos. The other three open only once every app in use can name them.
- For driveways, windows and yard work the sales tax has to be looked up for the day and again for each home (`workTax.js`). No lookup is connected
  yet, so no such day opens. A crew also says that its insurance covers this work.
  Without the pilot's limits that holds for every kind but gutter cleaning, and a kind whose insurance nobody asks about stays closed (`packages.js`, `closedKinds`).
- The answers stand beside the price, and no invoice carries them.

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
- [ ] Change a day without undoing a colleague's change: the form keeps `form_version` from `GET /:id/crew` and sends it with `PATCH /:id`. 409 `CHANGED` with `fields` means somebody changed those meanwhile: keep what was typed, show the day anew, save only on another tap. The answer's `crew_day` has the next version. Without the field a save works as before
- [x] Streets that want a crew: a line on Business Home, how far, how many homes, set up a day or pass; with none, how one gets there

**Pantopus** (web only)
- [x] Days waiting for a look, set a day up for a crew, problems, requests with no crew and how many crews heard, the pilot's numbers

## For the founder

- Texts to phones need a provider (`backend/services/smsService.js` has none), so a guest gives an email address, not a mobile number.
- A real card hold, charge, refund and payout in production.
- `IOS_CHECKOUT_LINKS`, once most people have the iPhone build with Crew Day, so that an invitation opens the app.

More rules, for what is built and still off: [credits, sponsors and other ways to pay](credits-and-ways-to-pay.md).

## Known limits

- When support takes money off a finished visit before the charge, the old hold is let go and the card is asked again. A card
  that needs its bank then fails until the household approves it from the visit.
- Stripe's own card sheet on the phones shows a Link button and a line about future payments; this version can't hide them.
- A guest's private page is only on the web.
