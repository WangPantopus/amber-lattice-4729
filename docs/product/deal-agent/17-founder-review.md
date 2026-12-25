# The founder's review of the drawings: what changes

December 25, 2026. The founder reviewed all 103 drawn screens and asked for these changes in every session. **This page wins over the drawings 11 to 76 and over the contracts wherever they differ.** The drawings of the changed and new screens: [17-review-screens.html](./17-review-screens.html).

What stays, in the founder's words: "Keep the architecture, privacy model, safety rules, and workflows — do not start over." The gap to close is "effortlessness and polish". Somebody who buys a desk should meet three things: say what they want, look at the result when it is needed, receive the desk. Everything else happens quietly, with every control one tap away.

"(lead)" marks what the lead decided where the review left it open. P0 comes before any pilot, P1 before the phone builds of the same screen are finished, P2 after them.

## 1. P0: before anything is switched on

### 1.1 A private match never becomes public by itself (38B)

- When "Private match" isn't offered any more (another category, age, home, payouts), the choice **stays on Private match**, with the server's reason and two buttons: **Choose another category** and **Review as a public listing**. For a reason that isn't the category the first one is what helps: "Verify your home", "Set up payouts". (lead)
- Nothing can be posted while it stands like that. "Review as a public listing" opens the whole form as a public one; only its own last button posts it.
- The server refuses a post, an edit or a retry that asks for `private` and can't have it. It never answers by posting a public one. Drafts, a second device and an older app too.
- Photos and confirmed facts typed for a private match go nowhere public before that last button.

### 1.2 "Something is wrong" asks the seller first (61A), always

- **The words:** "We'll ask the seller to confirm they still have it. As soon as they do, we'll release your card hold." Above the choices, in bold: **"If something is wrong at the door, don't take it. Leave it with the seller."**
- **The server** (`end_item_offer`): a problem with "No, I didn't take it" asks the seller, whenever it is said. Today there is a hole: without an agreed hour the hold goes at once during the first 30 minutes, though the buyer can already be at the door.
- **Canceling a card held by hand without an agreed hour** asks the seller from the first minute too, for the same reason. The 30 minutes without a question are for an agreed hour that is still ahead: there nobody has set off. (lead; it narrows section 6 of [13](./13-spending-rules.md))
- A seller who says nothing for a day: the hold goes, as before. "They have it": a person looks.

### 1.3 Three levels, one of them chosen (52A, and every role)

One list, exactly one chosen, never a switch beside it. Pantopus says "I" everywhere in the app, so the lines say "you" for the person. (lead)

| Wire | Helper | Poster | Buyer | Seller |
|---|---|---|---|---|
| `assist` | **Find work for me** · You choose which jobs to apply for. | **Assist me** · I compare bids and draft replies. | **Find it for me** · You choose and make every offer. | **Assist me** · I compare offers. You answer them. |
| `negotiate` | **Negotiate for me** · I find work and negotiate. You confirm. | **Negotiate for me** · I ask and send proposals. You approve the hire. | **Negotiate for me** · I find and negotiate. You confirm. | **Negotiate for me** · I negotiate. You accept. |
| `handle` | **Handle everything** · I say yes to matching jobs within your rules. The poster still picks and pays. | **Handle everything** · I reserve one helper within your rules. You pay to book. | **Handle everything** · I reserve one match within your rules. Paying stays a separate yes. | **Handle everything** · I automatically accept one offer within your rules. The buyer still pays. |

- The text under the choices and the permission change in the same moment as the choice.
- `handle` includes the two before it. It negotiates only when a first offer is set; without one it says yes to posted prices. (lead)
- Stored as today (`level` and `auto`), so nothing that exists changes its meaning. `levels[]` has the third entry, with `offered` and `why`. The old field is still read until every app has the three.
- Never chosen at first, never carried into a repeat, off after a change, as decided before.

### 1.4 One list of statuses, and "Reserve" is Pantopus's alone (54B to 57)

Every page, row, offer, bid and receipt of a deal has `badge: { key, label, tone }` from **one place on the server**. Apps draw it and never make one up. The sentence next to it goes on saying what to do.

| `key` | Label | Tone | When |
|---|---|---|---|
| `discussing` | Discussing | gray | Nothing is committed. Also "terms settled", for whoever isn't next |
| `approval` | Ready for approval | blue | This person's decision is what is missing: a bid to look at, an offer to answer, settled terms to send |
| `reserved` | Reserved · Payment needed | amber | An accepted offer or a reserved helper, and no money is held |
| `held` | Card held · $230 | blue | The bank has confirmed the hold. Nothing is charged |
| `booked` | Booked | green | The work is confirmed, or a private match's pickup is |
| `ready` | Ready for pickup / Ready for delivery | blue | From the handover time on, while the card is held or it is paid |
| `paid` | Paid | green | The bank has confirmed the payment |
| `completed` | Completed | green | It is over and nothing is open |

- Four more, because a page has to say something true then too (lead): `checking` "Checking payment", `attention` "Being looked at", `canceled` "Canceled", `ended` "Ended". All gray but `attention`, amber.
- What a search or an instruction does ("Looking", "Paused", "Ended") isn't a status of a deal and keeps its line.
- The words Agreed, Terms settled, Offer accepted, Held and Confirmed aren't statuses any more. They may stand in a sentence.
- A helper who is only reserved reads amber, no green and no "booked", as before.
- **"Reserve" goes from every bid.** `bids[].reserve` is `null` for a person and `POST …/reserve` refuses one. The two-hour reservation (55 to 57) is only for a pick that Pantopus makes for a poster with "Handle everything". So nobody ties up a helper for two hours with nothing held.
- **The poster's "Handle everything"**, to be built in phase 5: at "Compare until", or sooner when the best bid would run out, it reserves the bid it would recommend, only when everything asked for is confirmed and the total is inside the limit. Then: "I reserved Alex until 2:30 PM. Pay $85 to book." It never pays, holds or charges (hiring stays out of [13](./13-spending-rules.md)). Between 8 AM and 7 PM on the poster's clock, so that the two hours are awake ones; one at a time; one that ran out unpaid isn't reserved again; after two that ran out it stops and asks. (lead)

### 1.5 The real card fee, and what is left of it (31B, 35A, 39A, 41A, 58)

- **A fee is always the server's number for this seller and this sale.** No drawing, app or test text has its own. Today that is **15% for a public item and for a private match alike** (`getEffectiveFeeRate`), less where a business has its own rate. The $0 in 31, 34 and 36 came from the design's "Example seller fees" and is wrong.
- **What the rate should be is the founder's decision, still open.** It changes one number on the server.
- Wherever a seller types or reads what a buyer pays, what they receive stands right under it, live: "Buyer offers at least $380 → You receive $323 after the card fee". In 35A too, so that a minimum **after** fees and an amount **before** fees are never beside each other without the sum.
- An amount from which Pantopus may accept can't leave less than the minimum after fees. At 15%, $380 leaves $323: with a minimum of $350 the server says "At least $411.76, so that you receive $350." (rounded up to the cent)
- 58A has one way to pay as its button: the card. "Agree on another way in Messages" becomes a quiet row, **Other ways to pay ›**, which says what is missing then: no hold, no code, and Pantopus can't help when something is wrong. (lead)

### 1.6 Everything scrolls, and the main button can be reached

- Every page and sheet of the deal agent scrolls as one. The main button is always reachable: at the end of the page, or pinned with the page scrolling free behind it. Never cut off, never under the tab bar, the keyboard or the home bar.
- When pinned buttons would take more than a third of the window (large text, a small window, a turned phone), they move to the end of the page. (lead)
- Seen at 200% text, on the smallest phone each app supports, on an iPad, on the open iPhone Duo and at 320 px on the website. 38B, 60B and 63A first.
- "Pause all now" stands above the list of what stays, so that stopping never waits for scrolling. (lead)

### 1.7 A follower counts only their own matches (49A)

"Two fit so far" counts what Sam may see, as `household.js` does. It stays checked: with a private match of somebody Sam blocked, and with something that Alex muted. Nothing else on the page, its row, a notice, a badge or the time it takes may tell that there is another one.

## 2. P1: polish

### 2.1 The short sheet (23A, 24A, 35A, 52A, and the buyer's)

One sheet, in this order: the goal in one line · **three or four essentials** · one closed row **Adjust negotiation preferences ›** · three check marks for what I will do · the whole permission · the button.

| Role | Essentials | Under "Adjust negotiation preferences" |
|---|---|---|
| Poster | Max total · Must include · Compare until · What matters most | First offer, Last offer, Worth more to me, I can provide, I may ask about |
| Helper | Kinds of work and how far · Minimum net rate · When · what I do and bring, until it is known; with Handle everything also how many jobs | First and last offer by the hour, Setup and disposal time, Travel, Time between jobs, New discussions a day |
| Buyer | What · Max total · By when and how far · Must have | Pickup or delivery, Condition, What matters most, First and last offer, Repeat |
| Seller | Minimum after fees, with the sum · Collect by · What matters most; with Handle everything also "Accept from" | Loading, First and last offer |

- The closed row says what is in it: "Starts at $70 · asks about four things". It opens in place, on the same sheet.
- **What fills it, in this order:** what they said in their request; a preference they approved; the typical price, where there is enough to work it out. Each says where it comes from. **Never from their limit or minimum:** an opening offer worked out from it would tell the other side the limit. With none of the three, "First offer" stands among the essentials. (lead)
- A helper's "what I do and bring" is never filled by a guess.
- The three check marks are a summary. The permission stays whole and before the button, word for word from the server, with the amount it starts at.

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

- For a helper the poster still picks, so "Offers I've accepted for you" is the heading only where an offer was accepted. A yes to a posted price that waits reads "I said yes. The poster picks." under it.
- "Immediately" is about us. Under it, once: "Your bank may take a few days to show it." (lead)
- 34B's rule reads "Send $385 to Maya".

### 2.4 Why somebody cancels (60A)

- **About the plan, told to the other one:** I can't make the time · I found another one · I changed my mind. A seller: I sold it another way · I can't make the time · It's broken or changed.
- **Private, never told:** Personal or family emergency · Safety concern · Something else. The sheet says so before the choice: "Only Pantopus sees this."
- The other side then reads only "Jamie canceled.", the same words as for a cancellation without a reason. "Something else" is there so that the silence tells nothing. (lead)
- A private reason is in no notice, answer, log or event the other side or an app of theirs can read. It is kept on the sale for the person who looks at a problem, and nobody else reads it.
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

### 3.2 P1: from "Ask Pantopus" to one card

"Find me a standing desk under $300 delivered Saturday" → one card in the chat: what I understood, three check marks, the permission, **Start looking** and **Adjust preferences ›**.

- The assistant fills in only what was said. What is missing and needed is asked, one question at a time; what isn't needed says "Not said".
- The card is the preview of today (`POST /api/ai/deals/preview`), with its `card_id`. Nothing starts from the chat's words, only from the button, and only what the card shows. A changed or old card says so.
- "under $300 delivered" is the whole total, delivery included.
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
