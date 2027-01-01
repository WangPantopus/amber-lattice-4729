# The checklist on Android: phases 1 and 2

Every line of [the checklist](./01-checklist.md) that the Android app builds in phases 1 and 2, ticked after it was seen in an
emulator (a phone, 1080 by 2400) against a local backend and database on December 25, 2026, with a poster, three helpers and a
stranger. It is a file of its own so that the sessions for the web, iPhone and Android don't edit the same rows. Everything is behind
`gig_scope` and `deal_agent`, both off, and the build's `open_gigs`.

| Line | Where on Android | Seen |
|---|---|---|
| 01.1 | Compare bids: Jamie's $85 is explained as the better fit than Alex's $70, and the poster picks and pays | ✓ |
| 02.1 | "Let Pantopus handle it", "Find work for me" and a deal's own page: the goal and what it may do stand together | ✓ |
| 02.2 | "Assist me" is the only choice; nothing watches before "Use these instructions" or "Find matching jobs" | ✓ |
| 02.10 | One sheet, from the composer, a task's page, Compare bids, a deal and Taken care of | ✓ (from the assistant: the link is there, but no AI key locally, so its answer wasn't seen) |
| 02.11, 02.12, 02.15 | It says who sees what; it is edited in place; posting stays its own tap; the promise stands under it | ✓ |
| 03.1, 03.2, 03.3, 03.5, 03.9 | The composer's price step and the sheet. "Negotiate for me" isn't shown, and with Need now the card isn't there | ✓ |
| 03.6 | "Review task" with "Everyone sees this" and "Only you see this", both on one screen: the older optional details open from a row. "Save draft" keeps it on this phone; it opens again where it was left, and starts nothing | ✓ |
| 03.7 | A set price shows the typical range, labeled as our estimate, and offers no counter | ✓ |
| 03.8 | "The price will be held on Visa ···· 4242 as soon as someone accepts" on the price step, and the amount and the card on the review | ✓ |
| 04.1 to 04.4 | "Review your bid" with $85.00, −$12.75, $72.25, the travel cost and "Estimated $44 per hour"; "Edit estimate ›" | ✓ |
| 04.5 to 04.7, 04.11 | Compare bids, a bid's own page, and the same answers on both sides | ✓ (also "Hired before", extras as part of the total and a bid that expired; a real photo: not seen) |
| 08.1 to 08.4 | Taken care of: Coming up, Done today, Off, "Pause all", "View earlier activity"; Needs you: a bid to check, and "Three bids: Leaf cleanup" with "Compare bids" | ✓ |
| 10.5 | Times are on the clock at the task, and the page says so when the phone's is another | ✓ (a time the clock change makes unclear: only the server's words, not seen) |
| 14.8 | A refusal shows the server's words; a lost answer is never shown as done; offline the button is gray and nothing is kept to send later | ✓ |
| 15.1 | A search or an instruction shows its terms, and shows them again before it starts again | ✓ |
| 17.5, 17.8 | Paused elsewhere, the relaunched app says so; starting again always shows the terms first; stopping asks first | ✓ |
| 18.1 | A set price with one higher suggestion and its reason, "Compare helpers", nothing called a bid | ✓ |
| 18.2 | Need now refused without a verified home; "don't set off yet" while the money isn't held | ✓ (a card that Stripe itself declines: not seen) |
| 18.3 | "Get bids", "Get quotes" for licensed work, and the refusal without a license; one drafted change that the poster edits and sends | ✓ |
| 18.6 | Requirements in the composer and the bid form, answers against the version of the task, "The task changed. Check your bid.", an older bid that hasn't said, and an older task open to offers, whose form has no list | ✓ |
| 18.7 | Categories, distance, times, travel allowances and minimum rate, and nothing more; a job that overlaps another is said | ✓ (too little time between two jobs: only the server's words, not seen) |
| 18.8, 18.9 | The server's order; nothing is sent by itself; complete, partial and unknown bids; relaunch, a change, a changed task | ✓ |
| 26.1, 26.3 | "Pause automatic work?", and "I couldn't confirm the pause. Check your active deals." when there is no answer | ✓ |
| 27.1, 27.2 | "Find work for me" and "Send a bid" | ✓ |

Also seen: the process ended by the system with a sheet, a form and the composer open (everything typed came back), the phone turned
on its side, the largest text, the real TalkBack listened to on six pages, a link from a cold start and after signing in, a
notification in the app's own list, and a stranger and the other helper refused by the server.

**With the switches off** the same steps were taken on today's build and on this one, as a visitor, a helper with an offer and the
poster: the task page, the older bid sheet, the composer's steps, the tasks list and Taken care of came out the same, to the pixel.

## Decided on Android

| Decision | Why |
|---|---|
| "What must the job include?" is a step of the composer, between the details and the price, and only where the kind of work has a list | The composer on the phone goes step by step already |
| "Post a task" in the menu opens the steps, not the quick form, while `gig_scope` is on. The quick form stays for changing a task and for a business, with the same list | The one sheet and "Review task" need the room |
| "Review $85 booking" opens a short sheet first: who, when, what it covers and the whole price. "Continue to payment" is the app's own step | Stripe's sheet names neither the person nor the time |
| The notice about a changed task stands at the top of its page, not only on the bid | Whoever comes from the notification sees why |
| "Done by" under the start sets the end of the time window | The design's "9 AM–noon" needs both |
| "View earlier activity" shows once there is some | A row that opens an empty page helps nobody |
| The paid extras are listed on every requirement, not only the one they go with | The server's list doesn't say which belongs to which |
| On a phone on its side and at the largest text the buttons are the last thing on the page | Pinned, they would leave a strip to read in |
| Saved drafts go after thirty days, on signing out and when they are posted or sent, and are left out of backups and transfers | The privacy page says so |

## Not checked, and still weak

- Not checked: real card holds and payments (a stand-in answered for Stripe), a push that arrives over Google's service, a physical
  phone, tablets and folding phones, the assistant's answer that offers "Find work for me", and more than four bids at once.
- After the app comes back from the background the switches are read again; a switch that goes off while a form is open closes it, and
  what was typed is gone unless it was saved.
- An older task's page keeps its older layout, which is long: "Your bid" is far down.

# Phase 3 on Android: offers for discussion and "Negotiate for me"

From [the contract](./05-negotiation-contract.md) and [the six screens](./06-six-screens.html), seen in the emulator on December 25,
2026, with a poster and three helpers against a local backend. Behind `deal_negotiation`, beside the pilot's switches; all off.

| Drawing | What was seen |
|---|---|
| 19, 20 | The story of the drawings, on the phone from both sides: $70 for bagging, $80 with haul-away and disposal, $85 at 10 AM, a yes, the bid, and "Review $85 booking" from Needs you |
| 20 | The page follows by itself when the other side moves; an open sheet closes and says why; three earlier steps fold; an ended one leads back to the task |
| 21 | Total, time, who brings what; the preview before anything is sent; sent once although the server was gone on the first try; back as typed after the system ended the app |
| 22 | A question made of taps, its answer without a time (refused) and with one |
| 23 | The rows, an aim over the limit, "Worth more to me" that would pass it, and the whole permission above the button. Also in the composer, on "Review task" and after the post |
| 24 | A helper's rows, what they do and bring by category, and the permission |
| 25 | "What I'd offer", an offer and a question, looked at and the question sent; an instruction with its discussion |
| 26 | A discussion under its bid, someone who suggested terms under the bids, "Suggest terms first" under "Send a bid" |

Also seen: Pantopus making an offer by itself, with its mark for both people and its reason for one; three quick presses on the yes,
which gave one yes and sent no bid; five instructions at a time; offline; the switch off with a discussion under way; the largest
text; and the real TalkBack on a discussion (who, what changed, the total, the rest, the buttons).

## Decided on Android

| Decision | Why |
|---|---|
| A discussion stands first on the helper's task page, not under what the job includes | The page is long, and whoever comes from the notification sees at once that somebody waits |
| "Suggest terms first" is the quiet button under "Send a bid", with its line | The page has that place already, for "Suggest a different price" |
| After one's own step the page goes back to its top | There it says who is next |
| A step or a bid that can't be read makes the page say it couldn't load | A yes would stand under something incomplete |

## Not checked, and still weak

- Seen after this was first written: a helper's own instruction making an offer by itself, with the most for a day, and a block that
  ends a discussion.
- Not checked: a push over Google's service, a physical phone, tablets and folding phones, and dark mode, which this app doesn't have.
- The refusal "Pantopus can handle 5 at a time" has no button to where one can be stopped.
- A sheet that is swiped away loses what was typed; only the app being ended keeps it.

# Phase 4A on Android: buying and selling items

From [the contract](./07-items-contract.md), [the eight screens](./12-eight-screens.html) and [the founder's review](./17-founder-review.md), seen in
the emulator on December 25, 2026, with four people against a local backend, the jobs that act for Pantopus run by hand and a
stand-in for Stripe. Behind `deal_items`, with `deal_agent`, `deal_negotiation` and `deal_auto_accept` for their parts, all off.

| Line | Where on Android | Seen |
|---|---|---|
| 05.1, 05.2 | "Find it for me" from the Marketplace, a saved search and Taken care of; "Start looking" and "Save search only" | ✓ |
| 05.3, 80A | The search's page: "$220 delivered tomorrow" large, "Electric and working, confirmed by the seller", its button on the card, and closed under "Why I chose this one" what it costs | ✓ (no photo and no "below asking": the server doesn't send them yet) |
| 05.4, 05.8 | A saved search starts nothing. Nothing offers to raise the total or the distance; "Change search" is the only way | ✓ |
| 05.5, 05.6 | "Nothing fits yet." and what would fit if its listing said more | ✓ |
| 05.7 | The listing changed while the offer was written: nothing was sent, both hours side by side, the time chosen again | ✓ |
| 06.1, 78B | "Sell with Pantopus" on a posted listing: the three levels, "At least $150, so that you receive $140", "Accept from", what you get and what you allow, and the button after it | ✓ |
| 06.2 | Suggestions beside their questions, never chosen | ✓ |
| 06.3, 06.4 | "Two people want to know", the box unchecked, "What they'll see", "Answer once", "Unsure", "Skip" | ✓ |
| 06.5, 07.1 | The offer form, its review, and "Look at your offer again" with what changed | ✓ |
| 07.2, 07.3 | The seller's list and one offer: who, the price, where it stands, what they receive | ✓ |
| 07.4 | After a yes: whether it is paid, what they receive, until when it is held, what comes next. "I have it. Pay $365": too early, then charged at 4:30 | ✓ (a stand-in for the bank) |
| 07.5 | No address in the form, the hours, an offer or a discussion | ✓ |
| 16.4 | "Prices around here" in the server's words | ✓ ("Not enough local evidence.") |
| 20.4 | "Handle everything": one yes by the job, not at once and not over terms settled with somebody else; "I accepted $205", "Reserved · Payment needed" | ✓ |
| 31.1 to 31.3 | Discussions by hand from both sides, from an offer and before one, settled, sent and accepted; and Pantopus beginning one for a buyer, marked for both, its reason for one | ✓ |

Also seen: an offer that waits when the phone goes offline and comes back; the seller's yes given to exactly the offer that was read;
a withdrawn offer; a search paused, changed and started again; the largest text; and the switch off, which is today's listing page,
offers page and "Taken care of".

## Decided on Android

| Decision | Why |
|---|---|
| "Find it for me" and "Sell with Pantopus" are pages, not sheets | They scroll as one, and the button that gives the permission stands after it |
| Under what a buyer looks for stands one line, "Within 10 miles, by Sat · 6 PM", which opens what it says. It is open while nothing was typed | The review's short sheet has room for the goal in one line only |
| What the words were understood as (the kind, the title, the levels) stays while the terms can't be read | A moment without a connection made the musts disappear, and the next reading left them out |
| Discussions stand under the best result, not above it | The outcome comes first (review, 2.2) |
| Among the others of a search the one that is proposed isn't repeated at the seller's full price | $245 settled and $255 for the same desk read as two |
| Each thing a listing doesn't say has its own "Ask the seller" | With "Assist me" nobody is asked before a tap |
| "Save draft" stays on the listing's form, while "Sell with Pantopus" over it has "Not now" | A draft is the listing's. The private minimum isn't written with it, and is gone when the form is left |

## Not checked, and still weak

- Not checked: the card checkout itself and real Stripe, a listing from photos (no AI key), a push over Google's service, a physical
  phone, tablets and folding phones.
- A fact or an hour of a listing that is up is corrected in the listing's own form: Continue through its steps, then save.
- When something can't be sent from the listing's page, the reason is only a short message at the bottom.

# Phase 4B on Android: private matches and the home's search

From [the private matches contract](./08-private-matches-contract.md), [the home's search](./11-household-search-contract.md), [the
drawings](./14-private-and-home-screens.html) and [the founder's review](./17-founder-review.md), seen in an emulator in the night to December 26,
2026, as a seller, a buyer and somebody who lives with the buyer, against a local backend. Behind `deal_private` and `deal_household`, off.

| Drawing | What was seen |
|---|---|
| 38, 39, 79 | A private match put up by hand and from the camera: the least they take, a free thing, a category that can't be private, and back to public: nothing is taken along, nothing is posted by itself. A draft stays private |
| 40, 41 | Both kinds in one inbox: accept, withdraw, a free thing, booked, another pickup time asked for |
| 43, 44 | A question answered with and without adding it, and a correction that ends an offer, from both sides |
| 37, 45B, 80 | A private match among the others, "Review offer" into the filled-in form, the owner's hours changed meanwhile, booked |
| 46 to 50 | A search shared at the start and later, asked, joined, joined already, reserved with one notice, taken back, moved out, "Stop following?". Whoever follows has no badge, no count and no progress |

An answer that got lost: put up, each of its two steps, the app ended in between; the yes; a withdrawal and a joining that never arrived; an
offer. Never two things, never a wrong "done". Both switches off: no trace of either. 200% text on nearly all pages; the smallest phone and a
tablet for the inbox, the home's search and Taken care of.

Not checked: a real card, a push over Google's service, suggestions from photos, a physical phone, TalkBack.

# Phase 5 on Android: the handover and "Handle everything"

From [the contract](./09-commitment-contract.md), [the drawings](./15-promise-screens.html) and [the founder's review](./17-founder-review.md), seen
in an emulator in the night to December 26, 2026, from both sides against a local backend, with a stand-in for Stripe. Behind
`deal_reserve`, `deal_auto_work` and `deal_auto_reserve`, all off.

| Drawing | What was seen | Seen as |
|---|---|---|
| 83A | Before a card is held: the photo, the price, "Hold $210 on my card", other ways to pay, "Release reservation" | buyer; the seller's page beside it with what they receive |
| 59, 60 | A card held, before the hour and in the handover time: the two checks, "Confirm receipt and pay" | buyer |
| 60, 61 | The code: shown, not photographed, reached without a connection and after the app was ended; none before a corrected offer is looked at. Typed wrong, then right | buyer and seller |
| 82A | "Something is wrong" at the door, with "Yes, I took it" and "No, I didn't take it", and after paying | buyer; the seller's page beside it |
| 82B | Canceling: one tap, reasons that are told and private ones, the safety concern with "Report" and "Block", asking the seller first | buyer and seller |
| 62 | "Do you still have it?"; what became of it: paid, canceled, looked at, checking, a hold that has ended; a corrected offer kept, or withdrawn | both |
| 55, 56, 81A | A helper reserved on Compare bids, why Pantopus chose, its receipt, the time running out and a release from elsewhere on the open page | poster |
| 53, 57, 81B | "I said yes. The poster picks."; a reserved helper's own bid, with the time and what they'd receive; a bid that is being paid for | helper |
| 77A, 77B | "Handle everything" chosen, for a poster and for a helper, filled in by hand, refused once for what was missing | poster and helper |
| 83B | "Pause automatic work?" with what stays | poster and seller |

A lost answer while confirming, typing the code, canceling, "I still have it" and releasing a helper: it happened once each time. The other one
being first, both ways; after a restart; without a connection. At 200% text: the buyer's page, the cancel question, the problem sheet, the
seller's page, the code with the keyboard, the reasons. A tablet, upright and turned, and a turned phone.

Not checked: Stripe's own card form, a real card, a physical phone, a real push, a screen reader by ear.

# The founder's review on Android

From [the review's rules](./17-founder-review.md) and its [drawings](./17-review-screens.html), seen in the emulator on the evening of
December 25, 2026, with four people against a local backend. The tasks' and the items' pages; the handover, private matches, a search
of the home and learning have their own sections.

| Line | Where on Android | Seen as |
|---|---|---|
| R1.3 | One level chosen on every sheet; another one drops the old permission at once and shows the new one a moment later. Poster, helper and seller have three, a buyer two | poster, helper, buyer, seller |
| R1.4b, 81A | "I reserved Jamie until 11:55 PM", "Pay $80 and book", "Release reservation", what happens at the end and what Jamie sees. No bid has a button to reserve | poster; paying only to where Stripe's own form begins |
| R1.4b | "I said yes. The poster picks.", with "Offer sent" and until when; on the poster's side "Pantopus, for Alex" | helper and poster |
| R1.5 | "You receive $140 after the card fee" under the price of a listing, an offer, a suggestion and the minimum; it stands when a sheet is opened again | seller |
| R1.6 | The smallest phone (360 by 640 dp) at 200% text: both searches, the offers, a discussion; the chat's card on an ordinary phone; a tablet for buying and offers. The button can always be reached. The hiring sheets also on an open fold and a turned phone, earlier that day | all four |
| R2.1, 77, 78 | The short sheets, with the task's title and time, "Adjust negotiation preferences", what you get and the whole permission; also in both composers | all four |
| R1.4a | The server's badge on every page and row, also on the poster's own list of bids on the task's page. A helper Pantopus reserved has no "Counter" and no "Reject" there | all four |
| R2.2, 80 | The photo of the thing over the card, the price as the largest thing on it, the badge, one line, and the reason closed under "Why I chose this one". "$230 delivered" with "$45 below asking", as drawn | poster, buyer, seller |
| R2.3 | "What happened", "Withdraw offer", "Release reservation", "Max total"; words that follow the badge: a sale that is looked at doesn't say that it is done | all four |
| R2.4 | Why a task is stopped, in two lists: what the other one reads, and what only Pantopus does; "Safety concern" with 911, "Block" and "Report". Nothing was confirmed | poster |
| R3.1, 84 | A row that waits for a decision stands first, with what is on record and its badge; a goal's page has the trail, the hour for today and the day before that | poster, helper |
| R3.2, 85 | One card in the chat: the whole permission, "Start looking" and "Looking", "Review task" to the posted task with its instructions on, "Adjust preferences" with everything kept, "Look at it again" once it ran out. With the answer lost it doesn't say that it is on, and the second press finds the one search the first one made. The seller's card was turned on in the chat, too. Back from everything the deal agent opens from a chat returns to the chat, also from "Find work for me" and "Find it for me" under a reply | buyer, poster, seller; helper up to the sheet |
| R3.3, 86 | "Your November" in Taken care of: one sale is one line, "1 thing sold · $310.25 received from your sale". A week with nothing has no card and no "nothing yet" | seller |

Also seen: instructions chosen on a listing's form that stay with another price and after the system ended the app; a listing and a
task that were posted, with exactly the instructions that had been read; a card that had run out, refused once and then read anew.

## Found while trying it

- A permission that was refused because its card had run out stayed refused: the page was read again, its terms weren't. Repaired.
- In the task composer the button did nothing, and didn't say why, when the server had refused. Repaired.
- A chat request could name at most 20 kinds of cards; a phone with everything switched on names 21, and was refused every message to
  the assistant. The server takes 40 now. It has to be on the server before the switches go on.

## What the last reading found

A fresh reader compared all of Android with the rules and the drawings 77 to 86 in the night to December 26, first in the code, then with pictures.
What it found is repaired:

- On a task with a set price "Handle everything" looked chosen and "Assist me" was turned on. The composer didn't offer it there.
- Instructions of a task without a day couldn't be saved after posting, however often one tried: the end of comparing moves with every minute. The
  time that was read is kept now, and instructions that really changed are read once more on the posted task.
- "Review and start again" had a shortened permission. It has the whole one, before its button.
- "You said so" stands beside what the chat filled in, until it is changed. A mistake in the closed row is led to on every press of the button.
- A seller's list has one large offer with the button on it, and the others as rows. What they receive stands right under every price they read,
  with "after the card fee"; a sum for a price they asked for instead stands by that price.
- A listing from the camera can go up without a description, when the photos gave none.
- On the page of something that is kept for its buyer, "Pickup pending" stood beside the server's "Card held · $205". Only the server's badge stands
  there now, for the seller and the buyer. A stranger, who has no badge, still reads "Pickup pending".

**A task that couldn't be canceled from a phone any more** (live code, not the deal agent's). A request that never reached the server was kept, and
once the task's terms changed there was no way on. Seen with an app from before put into that state and the new one installed over it: the request is
forgotten, the new terms and the reasons are there, and nothing is sent before another tap. Also seen: terms that change between reading and
confirming (the free hour ends, and $5 is due), a request that is retried after a restart, one whose answer got lost, and one the server knows, which
stays with its state although a retry is refused.

## Where a listing changes hands

The listing form sends the place now, so that a search nearby finds the listing. Seen on December 25, 2026, late in the evening: posted by one
person, then found and read as another person and signed out.

| What | Seen |
|---|---|
| "Use my saved address" | It goes up with the home's point, as `neighborhood_only`, without the address and without the home. "Find it for me" finds it at once |
| What others can read of it | No latitude, no longitude, no address and no home, in the listing's page, the lists nearby and by distance, the search, the carousel, the seller's list, the questions and the deal agent's result. The seller sees their own |
| "Pick a meet point" | Suggestions while typing, above the keyboard also at 200% text on 360 by 640 dp. A picked one sends its point, and others read its name and nothing more. Its name changed afterwards is another place: the point goes |
| A name that is only typed | It goes up without a point, and the form says "Buyers searching nearby may not find it." |
| An edit | Of the price only: the place stays as it was. To the saved address: the new point, and the old name goes. To a name that is only typed: the old point goes |

Found there and repaired: the seller's public list gave strangers the approximate point of a `neighborhood_only` listing (on the server, for the
website and both phones); after the camera the page said both "Use my saved address" and "Pickup location not specified"; the last page promised
that people nearby find a listing that has no point; and the form promised that Pantopus shares the address, which nothing does: "You share your
address yourself, after you say yes."

The place search was a stand-in with two made-up places: there is no key for the real one here.

## Not checked, and still weak

- The assistant writing a card itself: there is no AI key here, so the server's own card was put into the conversation.
- Stripe's own form, a push over Google's service, a physical phone, TalkBack on the new pages.
- The assistant's older cards and links, which aren't the deal agent's, still open over their own tab, not over the chat.
- "Offers I've accepted for you", a row in Taken care of in drawing 84, isn't there: the server sends nothing for it, to no app.

# The pin, one automatic hold, a new handover time, and too much text

December 26, 2026, in an emulator against local servers, with a stand-in for Stripe. Seen as Maya, who sells, and as Jamie, who buys.

**The pin of a listing on the map** (part of the Marketplace, which is off)

- Off until the seller turns it on, and off again for another place or another choice under "Who can see it". A private match has none.
- Buyers see a circle that has the place in it, never the spot. The seller reads what buyers see. Sold: no map.
- Home, park and street address; edits both ways with lost answers; an app that was ended; signed out (over the API); the largest text.

**One automatic hold** (09, section 10; `deal_auto_hold`)

- The third level, the two yeses, card, limits, hours, and the exact words before the proof: the password, a wrong one, a fingerprint, a proof that
  was refused. A yes whose answer got lost is looked up, and never asked for twice.
- What stands against it is said before: a month that is nearly used up, beside the numbers and beside the words, and the thirty days after two late
  cancellations. Then only "Ask me before any hold" can be chosen, and nothing leads to a new card.
- Why nothing is held stands on the purchase: the hours, too late for the handover, a declined card. The hold, its receipt, a free and a late cancellation.
- A take-back, a pause, a stop and a deletion that the server couldn't do: its sentence stands on the page, and nothing else has changed. A stop that
  only canceled the offer says that. A search that is paused or over keeps the way to what is still reserved.
- The end: "Confirm receipt and pay $190" in the app, "Paid", and the search reads "You bought one. I stopped looking." at once, on its page and in Taken
  care of, and "Ended" after the server's next look. New things that fit, from two sellers, before and after that look: no offer, no hold, no notice.
  "Find it for me" there begins a new search, which can be allowed a hold of its own.
- "Done today" lists the offer that Pantopus sent by itself: "Sent Maya your $190 offer: Maple standing desk", "As you allowed · 5:47 PM". It opens the
  desk. The seller's own list has no such entry.
- With the switch off, and with a server that doesn't know it, there is no trace.

**A new handover time** (09, section 11.1; `deal_reserve`)

- Suggest, yes, no and take back, from both sides, three of them with a lost answer: it happened once, and the other one heard it once.
- The other one was first: "Jamie said yes first. Tue · 9–10 AM counts now.", and "suggested another time first. Answer that one."
- For an item that Pantopus holds by itself, too, from both sides: the hold stays.
- After two changes the reason stands where the button was. The buyer's code for the old hour leaves the phone, also without a connection.

**Too much text for a private match:** "Review as a public listing" stands at the counter, and the text stays. Seen at 1,078 characters.

**Not seen:** the circle on the map (no test app has a Google key), a phone that knows both a face and a finger, a hold for a search that repeats, a real
card, a physical phone, TalkBack.

# The late fee of a task, and a reservation that is over

December 26, 2026, against a local server with the late fee (09, section 11.2) and `ended_reservation` in it, a stand-in for Stripe, and tasks of $100
that were hired two hours before, so that canceling costs $5. Seen as Maya, who posted them, and as Alex and Jamie, the helpers.

- **Safety concern:** under the reason stands that the fee is waived and what Alex reads. The terms are read again for it, and the text above changes
  from "charges the $5.00 cancellation fee" to "releases the verified payment hold". Back to another reason, and the fee is back. Confirmed: nothing is
  charged, the hold is gone.
- **Emergency:** the first one is waived by itself. For the second the fee stays, with the date of the first, and "Ask us to look at it" can be ticked.
  Then the task is canceled at once, the hold stays, and the sheet says by when there is an answer.
- **The answer:** "There’s no fee." and "The $5 fee was charged.", with "Check status" while the sheet is open, and as a notice.
- **No connection, the app killed, a retry, its answer lost:** the request goes out once, with the question in it, and the phone finds the result.
- **The helper** reads that the task was canceled, and "No cancellation fee comes." only where that is certain. No reason, on no page.
- **A reservation that ran out:** "Your time for Jamie ran out" over the poster's bids, "You’re free again" over Jamie's bid, on pages opened afterwards.
  On a task with a set price, too: above the comparison for the poster, and over the helper’s own yes.
- With the switch off there is no trace. The largest text: everything scrolls, and the buttons can be reached.

**Not seen:** a task whose fee alone stands in the way of canceling, a business that cancels, a real card, TalkBack.

# Phase 6 on Android: learning, "Repeat this" and the weekend

From [the contract](./10-learning-contract.md) and [the drawings](./16-learning-screens.html) 65 to 76, seen in the emulator on December 25 and
26, 2026, signed in as one of three people against a local backend. Everything is behind `deal_learning`, off.

| Line | Where on Android | Seen as |
|---|---|---|
| 02.5, 69 | "Repeat this" on "Buy with Pantopus" and "Find work with Pantopus", and for a poster's next tasks from "Let Pantopus handle it": how often, until when, how many, how much in all, and quiet hours that can be none | buyer, helper, poster |
| 22.4, 70 | The page of something that repeats: what runs now, what it started, change, pause, "Review and start again", and the question before it stops; its row in Taken care of | buyer, helper, poster |
| 15.2, 65 | "What I can learn from": three sources, off at first; turning one off asks first when something rests on it | buyer |
| 15.3, 15.6, 26.2, 72, 73 | One preference: why it was used, where it is used, edited, forgotten, and what that touched; "Forget everything" | buyer, helper, poster, seller |
| 22.2, 67 | The suggestion with "Remember", "Just this time" and "No thanks": in Taken care of, on the page of the sources, in each of the four sheets and among the rows of a new task | all four |
| 22.3, 68 | What a preference filled in stands beside its field, with "See this preference": delivery or pickup, the time of day, kinds of work, who loads, a ticked row. It counts only where nothing was said | all four, and in the composers of a task and of a listing |
| 22.1, 66 | "Would you choose this again?" with its reasons, "Take my answer back", and "Repeat this" filled in with what was bought | buyer |
| 22.4, 71 | The seven days behind, in one card | buyer |
| 22.5, 28.1, 74 to 76 | "Plan my weekend", with what is missing said beside its field, and the schedule: $315 of work, $205 of it booked, $110 that could still come, $95 to go, each with its breakdown and the way to the task; paid, done, a problem, waiting, and a job without an hour; another weekend beside this one's plan | helper |

Also seen: "Remember" with its answer lost on the way, a limit typed while an answer was on its way, instructions that changed on another
device under an open form ("Show what’s saved"), the phone offline, the system ending the app in the middle of a new task and of a
repeating form, the largest text on the smallest phone (360 by 640 dp), and the switch going off under an open form: it turns into the
ordinary one, links lead to the ordinary form or away, and what is remembered are ordinary lines that can be deleted.

Seen again with private matches and the search of the whole home beside it: "Repeat this" under "Adjust negotiation preferences", whose closed
row then says "Repeats every week"; "Whose search is it?" leaves a search that repeats, and nothing is shared; a kind of work forgotten from
an open form for work and for the weekend; the listing's form with "Who can see it" and a remembered loading, forgotten from there.

Held beside drawings 65 to 76 once more, as the iPhone was: what waits for a decision (71B) and a search that forgetting paused (73B) are amber
cards, a reached goal (74B) is a green one, the page of something that repeats has its headline (70A), "Missed" stands on lines of its own, the
question before forgetting names the preference (73), and an end in another year says its year (69A).

## Decided on Android

| Decision | Why |
|---|---|
| "Repeat this" opens the same form with its clock on, and what was filled in goes along in memory for fifteen seconds | A limit may be in it: never an address, never storage |
| A poster's "Repeat this" is a page of its own, not a part of the short sheet | It is for tasks that aren't there yet; the sheet is for this one |
| What goes first at the same price is a part of what is agreed to, like the permission | A remembered time of day decided between two bids without having been shown |
| What became of a suggestion stands in its place until the page is left | A card that disappears leaves the question whether the tap counted. After a visit to the preference it could be wrong |
| Forgotten from an open form, what a preference had filled in goes from that form; what somebody chose or typed stays | It was never their own word |
| An end that has passed isn't kept when something is started again: twelve weeks on, until they say another day. One still ahead is | The old day would be refused |
| Quiet hours that were turned off, and "Nothing first", are sent as "none", not left out | Left out, the usual hours or the preference would come back |
| A search that repeats isn't shared with the home, also where "Our home’s" was chosen before "Repeat this" | The server refuses it: each time is a search of its own |

## What a fresh look found

One reviewer who hadn't built it read the code beside the contract and the drawings: nineteen points, all repaired. The worst: a form stayed stuck
after a preference was forgotten from it; "Remembered." could stand there although nothing had been saved; a remembered time of day counted
without being shown; who loads was never filled in on a new listing. Three of them were the website's too.

## Not checked, and still weak

- Not checked: a physical phone, a tablet and a folding phone, TalkBack by ear, the weekly card arriving by itself (the server's jobs were run
  by hand), two devices changing one plan at the same moment.
- With several kinds of work a search's title says "Weekend work"; which kinds they are stands one tap further, in the row under it.

## Back on sale (December 26)

Our sentences say "if you still have it, you can put it back", and the phones had no way to do it.

- The seller's own listing, while it is off sale, has "Put it back on sale" as its main button, with "View offers" under it. It asks first. Whatever the answer was, or when none came, the listing is read again and the page shows what is true.
- My listings has "Archived" between Sold and Drafts, as the website has, and reads itself again when somebody comes back to it.
- Played on an Android 13 emulator against a local server: a slow yes, "Not now", a lost answer, a request that never arrived, no connection afterwards, the most listings for one address, sold and changed in the meantime, a restart, the largest text. Another person then finds it in the Marketplace's list, in its search and in the map page's list, also when it was put away by hand or its time had run out.
- The bar at the bottom: at the largest text its main button's words touched the edge. They stand in the middle now, and the page doesn't show through behind a text button.
- Somebody else's listing has a button for an offer only while the server takes one. "Make offer" stood on one that was off sale, and on a post for something somebody is looking for, and led to a refusal. The first says "Archived", as the website, and "Not for sale any more"; the second has "Message" as its main button. An offer of one's own that is still open keeps its way.
- A post for something somebody is looking for has a budget, not a price. Its page says "WANTED" with "Budget up to $300" beside it, a card and My listings "Budget: $300" or "WANTED", the map "WANTED". An older post with only a price shows that as its budget. The form asks "Max budget (optional)" where it asked for a price, also when one is changed; a price suggested from the photos is never put there, and the amount goes when the kind changes. Before, "—" stood on such a post, and "Free" on the map page's card.
- Not checked: a physical phone, TalkBack by ear, pins on the map itself (no Google key here), and dark mode, which this page doesn't have.

## The hours of an automatic hold (December 27)

From [the contract](./20-hold-hours-contract.md): 8 AM to 9 PM is only how it begins, people read that before they agree, and they can change it or turn it off. Behind `deal_auto_hold`, off. Seen as Jamie, who buys, in an emulator against the server of `claude/hold-without-trial`, at last 9d03303d1b, with a stand-in for Stripe.

- **Before they agree:** the sentence about the hours stands right under the row "Hours", and the note "Your hours" isn't said a second time. Each half of the week has a range of its own, also past midnight ("6 PM to 2 AM", with "The hours belong to the day on which they begin.") and to midnight, or "Any time" with what that can mean, on this sheet, on the one before it and beside the words. The same time twice and less than an hour are refused on the page. "Save hours" and "Read and confirm" stay in sight; at the largest text they are the last thing on the page, as everywhere in the app.
- **After they agreed:** the row "Hours" on the search's page and on the permission's, and "Change hours" on an offer that waits, right under "I can reserve it from 3 PM, in your hours." They lead to the same sheets: the hours, the words, the proof, the yes. Then the page it was opened from says "Your hours are changed."
- **A hold that follows:** after "Any time" the card was held within a second. With a slow bank the offer said "I’m asking your bank now. Nothing is held until it says yes." and became "Card held" by itself, at the notice's event. An open search heard the seller's yes the same way.
- **The proof:** the password, a finger, and a finger that the server didn't accept, after which the password is asked for.
- **An answer that got lost:** the hours of the newest permission are read and compared, also where a card was held under it already. Theirs: "Your hours are changed." Never arrived: "I couldn’t confirm that.", and Back shows the hours that they have, not the ones they had wished for. When nothing could be read either, a second try says that they are changed.
- **Refused:** the hours they have already, and the bank being asked; while it is asked the row leads nowhere. Taken back or paused meanwhile: the sheet closes, and the page below says "This permission is over. You can allow a new one." The switch off: "This isn’t here any more."
- The app was ended and opened again: the hours are the ones that were saved. The smallest phone at the largest text, a tablet lying down, a phone on its side.
- **The clock** that the app opens for a time lay over its own digits in a wide window. It stands upright now where that fits, and on a phone on its side the time is typed. A phone held upright has the clock it had. It opens at the hour that stands and takes any minute; the quarter before it counts.
- A screen reader hears the days with each time and each "Any time".
- **Not seen:** words that changed between reading and yes, hours changed on a second phone meanwhile, a permission that was used up and whose hold is over, the change of the clocks, a real card, a physical phone, TalkBack by ear. Six other pages have a clock of their own and weren’t looked at.
