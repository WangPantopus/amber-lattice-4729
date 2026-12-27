# The founder's review of the drawings: what changes

December 25, 2026. The founder reviewed all 103 drawn screens and asked for these changes in every session. **This page wins over the drawings 11 to 76 and over the contracts wherever they differ.** The drawings of the changed and new screens: [17-review-screens.html](./17-review-screens.html).

What stays, in the founder's words: "Keep the architecture, privacy model, safety rules, and workflows — do not start over." The gap to close is "effortlessness and polish". Somebody who buys a desk should meet three things: say what they want, look at the result when it is needed, receive the desk. Everything else happens quietly, with every control one tap away.

"(lead)" marks what the lead decided where the review left it open. P0 comes before any pilot, P1 before the phone builds of the same screen are finished, P2 after them.

## 1. P0: before anything is switched on

### 1.1 A private match never becomes public by itself (38B)

- When "Private match" isn't offered any more (another category, age, home, payouts), the choice **stays on Private match**, with the server's reason and two buttons: **Choose another category** and **Review as a public listing**. For a reason that isn't the category the first one is what helps: "Verify your home", "Set up payouts". (lead)
- Nothing can be posted while it stands like that. "Review as a public listing" opens the whole form as a public one; only its own last button posts it.
- The server refuses a post, an edit or a retry that asks for `private` and can't have it. It never answers by posting a public one. Drafts, a second device and an older app too.
- A tap on the other choice, "Public listing", does the same as "Review as a public listing".
- Photos and confirmed facts typed for a private match go nowhere public before that last button.

### 1.2 "Something is wrong" asks the seller first (61A), always

- **The words at the door,** with "No, I didn't take it": "We'll ask the seller to confirm they still have it. As soon as they do, we'll release your card hold. If they say nothing, it's released by Sunday at 11 AM. If they say you have it, a person looks first." With "Yes, I took it": "Your card stays held and isn't charged while a person looks at it." Above the choices, in bold: **"If something is wrong at the door, don't take it. Leave it with the seller."**
- **After the charge** the same sheet has no line about the door, the choices of 61B, and: "You paid $230. The seller's money waits until somebody at Pantopus has looked at it." Never that nothing was charged.
- **The server** (`end_item_offer`): a problem with "No, I didn't take it" asks the seller, whenever it is said. Today there is a hole: without an agreed hour the hold goes at once during the first 30 minutes, though the buyer can already be at the door.
- **Canceling a card held by hand without an agreed hour** asks the seller from the first minute too, for the same reason. The 30 minutes without a question are for an agreed hour that is still ahead: there nobody has set off. The buyer reads it before the hold: "No time is agreed yet. If you cancel, we first ask the seller whether they still have it. That can take a day." (lead; it narrows section 6 of [13](./13-spending-rules.md))
- A seller who says nothing for a day: the hold goes, as before. "They have it": a person looks.

### 1.3 Three levels, one of them chosen (52A, and every role)

One list, exactly one chosen, never a switch beside it. Pantopus says "I" everywhere in the app, so the lines say "you" for the person. (lead)

| Wire | Helper | Poster | Buyer | Seller |
|---|---|---|---|---|
| `assist` | **Find work for me** · You choose which jobs to apply for. | **Assist me** · I compare bids and draft replies. | **Find it for me** · You choose and make every offer. | **Assist me** · I compare offers. You answer them. |
| `negotiate` | **Negotiate for me** · I find work and negotiate. You confirm. | **Negotiate for me** · I ask and send proposals. You approve the hire. | **Negotiate for me** · I find and negotiate. You confirm. | **Negotiate for me** · I negotiate. You accept. |
| `handle` | **Handle everything** · I say yes to matching jobs within your rules. The poster still picks and pays. | **Handle everything** · I reserve one helper within your rules. You pay to book. | Not offered yet, see below | **Handle everything** · I automatically accept one offer within your rules. The buyer still pays. |

- The text under the choices and the permission change in the same moment as the choice.
- `handle` for a helper says yes to posted prices, for a poster it reserves one bid, for a seller it accepts one offer. **It negotiates besides only when the person sets a first offer themselves; with this level one is never filled in for them.** Then the line under the level says so: "I also negotiate, starting at $45 an hour." (lead)
- **For a buyer it is there only with the automatic card hold** of [13](./13-spending-rules.md), for the people in that trial and with its two permissions. Reserving without a hold isn't offered: it would keep a seller's thing for a week with nothing behind it, which is what the founder took away from "Reserve". Until then a buyer has two levels, and no gray third one. (lead)
- After its one yes, or when it is withdrawn because something changed, the level is "Negotiate for me" if a first offer was set, else the first one. (lead)
- Stored as today (`level` and `auto`), so nothing that exists changes its meaning. `levels[]` has the third entry, with `offered` and `why`. The old field is still read until every app has the three.
- Never chosen at first, never carried into a repeat, off after a change, as decided before.

### 1.4 One list of statuses, and "Reserve" is Pantopus's alone (54B to 57)

Every page, row, offer, bid and receipt of a deal has `badge: { key, label, tone }` from **one place on the server**. Apps draw it and never make one up. The sentence next to it goes on saying what to do.

| `key` | Label | Tone | When it is true |
|---|---|---|---|
| `discussing` | Discussing | gray | They talk about terms and nobody has an open offer or bid. Nothing is committed |
| `sent` | Offer sent | gray | This person's own bid, offer or yes is out and can be accepted without asking them again (lead) |
| `approval` | Ready for approval | blue | This person's decision is what is missing: a bid to look at, an offer to answer, settled terms to send, work that was reported done |
| `reserved` | Reserved · Payment needed | amber | A yes was given and no money is held. Something free: "Reserved" alone |
| `held` | Card held · $230 | blue | The bank has confirmed the hold. Nothing is charged |
| `booked` | Booked | green | The work is confirmed; a private match's pickup is confirmed (lead) |
| `ready` | Ready for pickup / Ready for delivery | blue | **For whoever receives it only,** from half an hour before an agreed hour, until it is paid (lead) |
| `paid` | Paid | green | The bank has confirmed the payment |
| `completed` | Completed | green | It is over and nothing is open: work that was confirmed, a sale 48 hours after "Paid", something free or paid in person once it is marked done (lead) |
| `checking` | Checking payment | gray | The bank hasn't answered yet (lead) |
| `attention` | Being looked at | amber | Something is wrong and a person looks at it (lead) |
| `canceled` | Canceled | gray | Somebody called it off. "Your $230 was given back." stands under it when money went back (lead) |
| `ended` | Ended | gray | The time ran out, or it went to somebody else (lead) |

- **The first that is true wins:** `attention`, `checking`, `canceled` or `ended`, `completed`, `paid`, `ready`, `booked`, `held`, `reserved`, `approval`, `sent`, `discussing`. One exception: work the helper reported done is `approval` for the poster, and stays `booked` for the helper with "Work done. Waiting for Maya." (lead)
- **A seller never reads a badge that sounds like "go ahead" before the money is there.** Until then theirs is "Card held · $230" with "Not paid yet", and the bold line is: **"Don't hand it over until this page says Paid."** "Confirmed" isn't a word for a state any more. (lead)
- Paid in person: it stays "Reserved · Payment needed" until it is marked done, then "Completed". Never "Paid". (lead)
- What a search or an instruction does ("Looking", "Paused", "Ended") isn't a status of a deal and keeps its line.
- **Somebody who only follows a search of their home gets no badge and no progress**, in the row, the page and the notice. [11](./11-household-search-contract.md) keeps the price and the card from them.
- A helper who is only reserved reads amber, no green and no "booked", as before.
- **"Reserve" goes from every bid.** `bids[].reserve` is `null` for a person and `POST …/reserve` refuses one. The two-hour reservation (55 to 57) is only for a pick that Pantopus makes for a poster with "Handle everything". So nobody ties up a helper for two hours with nothing held.
- **The poster's "Handle everything"**, to be built in phase 5: at "Compare until", or sooner when the best bid would run out, it reserves the bid it would recommend, only when everything asked for is confirmed and the total is inside the limit. Then: "I reserved Alex until 2:30 PM. Pay $85 to book." It never pays, holds or charges (hiring stays out of [13](./13-spending-rules.md)). Between 8 AM and 7 PM on the poster's clock, so that the two hours are awake ones; one at a time; one that ran out unpaid isn't reserved again; after two that ran out it stops and asks. When "Compare until" ends outside those hours, it reserves at 8 AM if the bid then still has two hours, else it asks. (lead)
- **What the helper reads then:** "Pantopus reserved you for Maya until 2:30 PM. Maya hasn't paid yet. You can take other work: withdrawing is free." Not "Maya reserved you": Maya may not have seen it. (lead)

### 1.5 The real card fee, and what is left of it (31B, 35A, 39A, 41A, 58)

- **The fee, decided by the founder on December 25, 2026: 5% + $2.50** of what is paid by card, once for each sale, when a person sells a thing: a public listing and a private match alike. The seller pays it, as today. It was 15%. The $2.50 is for what Stripe takes for each payout and each month, whatever the price.
- **Not for** tasks (15%), renting something out, or a business, which keeps its own rate. (lead)
- **A fee is always the server's number for this seller and this sale.** No drawing, app or test text has its own, and none works with a percent: `fee_cents` and `you_receive_cents` come from one function. Rounded down to the cent, as today: $230 → $14, the seller receives $216. A payment that was begun keeps the fee it was begun with.
- The $0 in 31, 34 and 36 and the 15% in 41 and 58 are wrong.
- For a small thing it is a lot ($3 of $10), so the seller reads what is left before they post, and before they say yes.
- Wherever a seller types or reads what a buyer pays, what they receive stands right under it, live: "Buyer offers at least $380 → You receive $358.50 after the card fee". In 35A too, so that a minimum **after** fees and an amount **before** fees are never beside each other without the sum.
- An amount from which Pantopus may accept can't leave less than the minimum after fees. With a minimum of $350 the server's own least amount, in whole dollars (`grossFor`), is $372: "At least $372, so that you receive $350."
- Both are for the thing alone. What a buyer pays for delivery is for bringing it and doesn't count toward the minimum.
- 58A has one way to pay as its button: the card. "Agree on another way in Messages" becomes a quiet row, **Other ways to pay ›**, which says what is missing then: no hold, no code, and Pantopus can't help when something is wrong. No sheet advertises that cash has no fee. (lead)
- **How long a thing is kept without money** (58A): a week, or a day after the agreed time, whichever is first. The buyer reads what counts: "Hold it on your card before Saturday at 10 AM." The seller: "Not paid yet. Don't set off before this page says Card held." (lead)

### 1.6 Everything scrolls, and the main button can be reached

- Every page and sheet of the deal agent scrolls as one. The main button is always reachable: at the end of the page, or pinned with the page scrolling free behind it. **On a sheet that gives a permission it is never pinned: it stands after the permission,** so that nobody allows what they haven't scrolled past. (lead) Never cut off, never under the tab bar, the keyboard or the home bar.
- When pinned buttons would take more than a third of the window (large text, a small window, a turned phone), they move to the end of the page. (lead)
- Seen at 200% text, on the smallest phone each app supports, on an iPad, on the open iPhone Duo and at 320 px on the website. 38B, 60B and 63A first.
- "Pause all now" stands above the list of what stays, so that stopping never waits for scrolling. (lead)

### 1.7 A follower counts only their own matches (49A)

"Two fit so far" counts what Sam may see, as `household.js` does. It stays checked: with a private match of somebody Sam blocked, and with something that Alex muted. Nothing else on the page, its row, a notice, a badge or the time it takes may tell that there is another one.

## 2. P1: polish

### 2.1 The short sheet (23A, 24A, 35A, 52A, and the buyer's)

One sheet, in this order: the goal in one line · the levels · **three or four essentials** · one closed row **Adjust negotiation preferences ›** · **What you get**, three check marks · **What you allow**, the whole permission · the button.

| Role | Essentials | Under "Adjust negotiation preferences" |
|---|---|---|
| Poster | Max total · Must include · Compare until · What matters most | First offer, Last offer, Worth more to me, I can provide, I may ask about |
| Helper | Minimum net rate · What I do and bring, written out · with Handle everything how many jobs. The kinds of work, how far and when are the goal's line, which opens | First and last offer by the hour, Setup and disposal time, Travel, Time between jobs, New discussions a day |
| Buyer | What · Max total · By when and how far · Must have | Pickup or delivery, Condition, What matters most, First and last offer, Repeat |
| Seller | Minimum after fees, with the sum · Collect by · What matters most; with Handle everything also "Accept from" | Loading, First and last offer |

- The closed row says what is in it: "Starts at $70 · asks about four things". It opens in place, on the same sheet.
- **What fills it, in this order:** what they said in their request; for things that aren't an amount, a preference they approved; for a first offer, the typical price where there is enough to work it out. Each says where it comes from. No amount is filled in from memory.
- **A first offer from the typical price:** a poster and a buyer start at the low end of the range, a helper and a seller at the high end. When that isn't inside their limit or minimum, or is worse for them than the price that was asked or posted, the field stays empty and "First offer" stands among the essentials. **It is never moved to fit, and never worked out from the limit or the minimum:** the other side would then read the limit from the offer. (lead)
- A mistake in the closed row opens it and leads there.
- A helper's "what I do and bring" is never filled by a guess.
- "What you get" says the result in the person's words ("Only bids that cover everything"). "What you allow" is the server's list, whole and word for word: `allowed`, `never`, what others see and until when. A seller's also says: "After my yes it's kept for that buyer, for up to a week, also if they haven't paid."
- The sheets' names, so that none is also the name of a level: "Let Pantopus handle it" (hiring), "Find work with Pantopus", "Buy with Pantopus", "Sell with Pantopus". (lead)

### 2.2 What a card shows first

Pantopus's colors, type and parts stay. On a result, a bid or an offer:

1. The photo of the thing, or the helper's portrait with stars and reviews. Big, first.
2. **The final price**, the largest thing on the card, with one difference under it that is on record: "$45 below asking" only against that listing's own asking price, both with or both without delivery. Never an estimate of what was "saved".
3. The badge, small.
4. One line of what matters: when, and whether everything asked for is confirmed.
5. **Why I chose this one ›**, closed, on the one that is recommended.

One filled button to a card at most. What has no action is plain text on the page, not another box.

### 2.3 Words

The whole app of the deal agent, all platforms and the server. **Not** the live "Take it back" of cards, café tables, asks, refunds and orders.

| Until now | From now on |
|---|---|
| What became of it | What happened |
| Say yes for me, once | Automatically accept one offer |
| What I said yes to · I said yes to | Offers I've accepted for you |
| Take it back (an offer, a bid) | Withdraw offer |
| Take it back (a seller's yes, 41B) | Withdraw acceptance (lead) |
| Let it go (something reserved) | Release reservation |
| The hold on your card goes at once | We'll release your card hold immediately |
| What it says, and what it doesn't | Confirmed details and unanswered questions |
| I won't say yes by myself | Automatic acceptance is off |
| Aim for · Come down to first (the server's sentences) | First offer |
| Total limit, with fees | Max total, with fees |
| Selling strategy | What matters most |

- For a helper the poster still picks, so "Offers I've accepted for you" is the heading only where an offer was accepted. A yes to a posted price that waits reads "I said yes. The poster picks." under it.
- "Immediately" is about us. Under it, once: "Your bank may take a few days to show it." (lead)
- 34B's rule reads "Send $385 to Maya".

### 2.4 Why somebody cancels (60A)

- **About the plan, told to the other one:** I can't make the time · I found another one · I changed my mind. A seller: I sold it another way · I can't make the time · It's broken or changed.
- **Private, never told:** I'd rather not say · Personal or family emergency · Safety concern. The sheet says so before the choice: "Only Pantopus sees this."
- In the first 30 minutes before an agreed hour there is no list: one question and one tap, as approved.
- **No reason, a private one and a block all read the same** on the other side's page and in the notice: "This was canceled." "I'd rather not say" is there so that this sentence tells nothing. (lead)
- A private reason is in no notice, answer, log or event the other side or an app of theirs can read. It has its own list on the server, which the function that quotes a reason (`reasonLine`) never reads. It is kept on the sale for the person who looks at a problem, and nobody else reads it.
- **The same for tasks and private matches.** `GET /api/gigs/{id}/timeline` gives a task's cancel reason to anybody today: only its two people may read one, and a private one nobody but Pantopus.
- **Safety concern** also offers blocking and reporting, the ones that exist, and says to call 911 in danger. It never counts as a late cancellation. An emergency doesn't either. (lead)

### 2.5 What ships first (42, 43B, 45A)

1. The one search (37), the one inbox (40, 41) and the home's search (46 to 51).
2. Changing a live thing between public and private (42, 45A, photos added again, the deleted post, the old listing's page): later, in its own step. It has its own switch, `deal_audience_change`, off. Without it "Change who can see it" isn't drawn. What is built stays built; the phones leave it out of their first round.
3. 43B hides the rows that don't work for a private match. No gray negotiating, no gray automatic yes. Accepting automatically on private matches is a later question. (lead)

## 3. New

### 3.1 P1: what Pantopus is doing, on the rows of Taken care of

A row that is on has a line of progress and opens its trail:

> **Finding your standing desk** · 12 listings checked · 3 matches · Negotiating with 2 sellers · Best current total $230

- `progress: { headline, facts: [{ key, text }], as_of }`, at most four facts, from the server. **Only what was really recorded.** A number that isn't on record is left out, never worked out from something else, and there is none on a page that couldn't be read.
- "Checked" counts different listings or tasks that the goal really compared with its terms, once each.
- The trail is what happened with its time ("Asked Sam a question", "Passed on one over your total"), without what others wrote and without a private match's owner. No new table: the runs and requests that are recorded already.
- No number may tell a follower at home (49) something about the owner's search.
- A private match has no count of questions, here or in the recap ([08](./08-private-matches-contract.md): no number anywhere).

### 3.2 P1: from "Ask Pantopus" to one card

"Find me a standing desk under $300 delivered Saturday" → one card in the chat: what I understood, the whole permission, **Start looking** and **Adjust preferences ›**.

- The assistant fills in only what was said. What is missing and needed is asked, one question at a time; what isn't needed and nobody said is marked as Pantopus's: "Within 10 miles, my suggestion".
- The card is the preview of today (`POST /api/ai/deals/preview`), with its `card_id`. Nothing starts from the chat's words, only from the button, and only what the card shows. A changed or old card says so.
- "under $300 delivered" is the whole total, delivery included.
- The card says until when, what others see and that private matches are included. Its own words stay in the chat, as everything one writes there; the card adds no amount to a title or a notice.
- Level: `assist`, whatever was said. More is chosen on the sheet.
- All four roles; buying and hiring first.

### 3.3 P2: a private recap

In Taken care of, for this person alone, by week or month: purchases completed, things sold, what was earned, services arranged, buyers' questions answered from confirmed facts. "Negotiated down by $45" only where an offer and the final price are both on record. Never "saved against your limit". Built on `measure.js` and the weekly summary of phase 6.

## 4. Who builds what

| Session | P0 | P1 and P2 |
|---|---|---|
| Phase 5 server | 1.2 (words and `end_item_offer`), 1.3 (levels), "Reserve" and the poster's Handle everything (1.4), the sum and the least amount (1.5) | 2.4 |
| Phase 6 server | the one list of badges, used by every page (1.4) | 2.1 what fills the short sheet, 2.3 in every server sentence, 3.1, 3.2, 3.3 |
| 4B (server and website) | 1.1, 1.7, the private fee's rows (1.5) | 2.5, website of 40, 41, 46 to 51 |
| Website | 1.1's form with 4B, 1.2 to 1.6 | 2.1, 2.2, 2.3, 2.4, 3.1, 3.2 |
| iPhone, iPad, Duo · Android | the same list, each on the screens it builds next, from these rules and not from the old drawings | the same |
| Lead | the drawings, this page, attacking 1.2 and the reservation | a last look at every screen against this page |

**Done** means for each point: built on the server, the website and both phones, seen at the sizes of 1.6, and ticked in [01-checklist.md](./01-checklist.md), "The founder’s review".
