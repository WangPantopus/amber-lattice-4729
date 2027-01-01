# How Pantopus may spend: the approved rules

**Approved by the founder on December 25, 2026**, to be built switched off, for Marketplace items only. Turning it on and anything about hiring need a word of their own.
**Changed by the founder on December 27, 2026:** the limits of the trial are gone (section 2), and the hours are each person's own (section 3). What protects each person stays.
**The page for reading:** [13-spending-design.html](./13-spending-design.html). **The design:** [Revision 2](./design-revision-2.html), pages 8, 12, 13, 25 and 26. **The list to tick:** [01-checklist.md](./01-checklist.md), 08.5, 12, 13, 25.1 and 26.1. **What it stands on:** [07-items-contract.md](./07-items-contract.md), section 5.1: only the buyer's own yes charges a held card.

**The founder's words**, sent to the lead in the chat on December 25, 2026, as a table of the five decisions the lead had asked for, each with a mark: "Build it switched off, Marketplace items only: Approve" · "$250 per purchase, $500 monthly: Approve for the pilot" · "No overnight automatic holds: Approve with adjustable hours" · "Pantopus pays for its own mistakes: Approve with safeguards" · "Exclude hiring for now: Approve". And on the first: "Absolutely. We need to develop and test the capability before trusting it with real purchases." The conditions that came with it are worked into the sections below. Until then every page here said that 5C and 5D wait for the founder; for items that is over, for hiring (5D) it still holds.

Where this page and the design differ, this page is newer. What the lead added to the founder's words is marked **(lead)** and can be changed with a word.

## 1. In short

- A buyer may let Pantopus hold their card for **one item, once, for one search**. A hold isn't a charge.
- **Thirty minutes** to cancel free without a reason. Until the handover either side can still cancel, with a reason.
- **Only the buyer's own yes charges the card.** Not the AI, not the seller, not a clock, not somebody at Pantopus.
- Everything is counted in one step in the database, and any doubt stops it and asks.
- Hiring is not part of this. No card is ever held for a task by these rules.

## 2. The limits

| Limit | At most | Counted |
|---|---|---|
| One automatic purchase | $250, with delivery and every fee | the whole total |
| One person, one calendar month | $500, by their own clock | everything they paid or have held by card in Pantopus, also by hand, once each. A hold counts in the month it was placed, as long as it is open also in the next, and in the month it is charged |
| Open automatic holds of one person | 1 | until it is let go, charged, or known not to exist |
| Automatic purchases for one search | 1 | a permission is used up by its first hold, also by one that was canceled. If nothing was bought, the person may give a new one for the same search, in the same way (lead) |

**Gone since December 27, 2026 (the founder: "let's drop them all for now"):**

- at most twenty people, thirty days, and $10,000 for all of them together;
- only for people on a list. The switch can be on for everybody, for our own people or for a list, as every other one (section 14);
- somebody named who looks at problems, without whom the database refused to turn it on. An email comes when something is reported (section 9).

**What stays:** everything in the table above, 8 AM to 9 PM unless somebody chooses otherwise (section 3), credit cards only (section 4), the permission and its record (sections 5 and 11), the thirty days of rest after two late cancellations (section 6), only the buyer's own yes charges, never for hiring, and the stop by itself (section 10).

- **A person can choose less, never more.** The numbers above are the most the database accepts, whatever a setting says. The founder can set lower ones for everybody (`per_purchase_cents` and `month_cents` in `FeatureFlag.limits`), in whole cents: the database refuses anything else. **A lower number that is taken out counts as $250 or $500 again.** One that can't be read all the same is a doubt like any other: a hold whose month can't be counted is let go, and its buyer is asked.
- **Money counts as free again only when Stripe has confirmed that it went back.** Not because time passed, and not on anybody's word.
- **Whose clock:** the time zone of the buyer's home, written into the permission. Travelling changes nothing.
- **As built, not counted:** stamps, appeal packets and memberships, which are paid at Stripe without a payment of ours. The buyer's words say so. (lead to confirm)
- **Buying by hand** counts toward the $500 but is never stopped by it. Something that the bank had approved by hand before an automatic hold, and that reaches us only after that was written, lets it go: for an hour, and before the handover begins. That is no mistake. What they buy by hand afterwards never takes a hold away, at no minute. Which came first is Stripe's to say, by the time of each charge. While it can't, nothing happens, that is kept on the hold, and it is asked again every two minutes until it can or the handover begins. Otherwise the hour counts from when the hold was written, and a number that the founder lowers afterwards holds for the next one. The two are added up apart from the first day (`automatic`, `all`), because later they become two settings: what Pantopus may spend by itself, and an overall budget of one's own.
- The person and the item are counted **in one step, each under its own lock**. Two searches or two phones can't slip under a limit together, and different people don't wait for each other.

## 3. When it may buy

- **Default: 8 AM to 9 PM** by the buyer's clock, every day, and **the whole 30 minutes lie inside**. The last hold is confirmed at 8:30 PM. One that the bank confirms later is let go again, and the buyer is asked.
- **The hours are the person's own (the founder, December 27, 2026).** Narrower, wider, past midnight, or "Any time", apart for Monday to Friday and Saturday to Sunday. A range has at least an hour. With "until 7 PM" the last hold is at 6:30 PM. Before they agree the sheet says that Pantopus reserves only from 8 AM to 9 PM unless they change that, and that they can turn it off. What the apps read and send: [20](./20-hold-hours-contract.md).
- **"Any time" says so, and is never understood.** It is a value of its own. Hours that are missing or can't be read are no permission. With it a hold can come while they sleep, and the 30 minutes without a reason may pass before they see it. The sheet and the permission's words say that. Until the handover they can still cancel, with a reason.
- **Past midnight the hours belong to the day on which they begin** (lead): Friday 6 PM to 2 AM is a weekday's. The clock on the wall counts, also when the clocks change.
- **They can be changed after they agreed**, on the page of the search or where an offer waits for them: read, proved and allowed like the first time. A new permission takes the place of the old one in one step, with the same card, limits and end. Never while a card is held or the bank is being asked. A yes that waits is looked at again at once.
- **Outside these hours it goes on looking and negotiating.** Only the hold waits: "I found one. I can reserve it from 9 AM."
- **If an offer ends during the night,** Pantopus may ask the seller once to keep it open until noon the next day: always noon, so that the seller learns nothing about the buyer's hours. It says no more than that: no yes, no promise, no reason. The seller's quiet hours hold here too. If they don't answer or say no, it is gone and the search goes on.
- **As built:** the question is never needed. What Pantopus sends is an offer, at any hour, and the seller's yes to it keeps the item for a week without a card. Only the hold waits for the hours. (lead to confirm)
- **In the morning everything is read again:** price, facts, time, limits, pause. Nothing is bought on last night's answer.

## 4. Which card

Read before the sheet is shown, and once more right before the hold. `brand` and `funding` are already kept with each saved card.

| The card | What the sheet says |
|---|---|
| Credit | It may be chosen |
| Debit or prepaid, or Stripe doesn't say | It can't be chosen: "Automatic purchases need a credit card for now. A hold on a debit card locks money in your account. You can still pay with this one yourself." |
| Visa | "The bank keeps a hold on this card for under five days. I can reserve something at most 3 days and 18 hours before you get it." |
| Mastercard, American Express, Discover | "The bank keeps a hold on this card for about a week. I can reserve something at most 6 days before you get it." |

- **Why.** With nobody there to approve it, Stripe gives a Visa hold 4 days and 18 hours, and Mastercard, American Express and Discover 7 days ([Stripe](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method)). The end of the handover has to be at least **24 hours** before the hold's end. Longer holds can't be had for this: they need the customer to be there ([Stripe](https://docs.stripe.com/payments/extended-authorization)).
- **Every other brand, and one Stripe doesn't name, counts as Visa.** Stripe's table promises seven days for those three only. (lead)
- **Said before, not after.** When the search needs an item later than the card can hold, the sheet says from when it can reserve: "You need it on Saturday by 11 AM. With this card I can reserve from Tuesday at 5 PM. Until then I look and negotiate, and nothing is kept for you."
- **What counts is the real end of this one hold**, `payment_method_details.card.capture_before` on the charge. If it is less than 24 hours after the handover, the hold is let go at once and the buyer is asked to pay by hand.
- **A card whose brand or number the bank changed needs a new permission.** Stripe asks for a new agreement then.

## 5. The permission

Two separate yeses, in this order: "Reserve one match for me" (07A) and "Allow one automatic hold" (07B). By hand is chosen when the sheet opens, each time.

- **For one search, for one hold.** It holds the search's number and its version. It ends when it is used, when the search ends, is paused or is changed in anything, when the card changes, or when they take it back. No setting, preference or learned habit ever gives it.
- **Proven to be them, each time:** by face or fingerprint, or by signing in again. The phone's passcode alone isn't enough. Today a phone without Face ID may accept the passcode, and the server isn't told: the app has to say which it was, and where it can't, the person signs in again. A phone that only says "by one of the two" is believed for its own key (`biometric`).
- **The seller has said yes** to exactly these terms: they accepted the offer, or their own permission did. No hold for a listing whose seller hasn't answered.
- **The offer is one that this search sent.** An offer the buyer made by hand never leads to an automatic hold, also when the search would have made the same one and the seller says yes to it: they are asked to reserve it themselves. The offer says which search sent it, and no other search or older version of it counts. (lead)
- **The agreed hour is at least an hour after the hold,** so that the 30 minutes and the way there fit in between. (lead) "I can reserve it from 8 AM" is only said when that hour can be kept, before the seller's yes ends too.
- **Only a complete match:** every must-have confirmed by the seller for this version of the listing, the whole total under the limit, a set time for the handover, a public listing, a seller who can be paid by card. No substitute, nothing private, nothing "probably".
- **Consent.** The words cover what Stripe asks of a payment with nobody there ([Stripe](https://docs.stripe.com/payments/save-and-reuse)): that Pantopus may start it for them, how often and until when (once, until Friday at 6 PM), how the amount comes about (the price, delivery and fees, at most $250), and how to cancel. Each version of the words has a number and never changes afterwards.
- **A lawyer reads these words (version 5) before the first real card.** Version 5 (the founder, December 27, 2026) also says what two late cancellations do (section 6). Until then only test cards.

**As built (December 26, 2026):** one agreement uses the permission up. Once a seller has said yes to an offer that Pantopus sent, nothing else is offered under it, whatever became of that one. The permission itself keeps which offer that was (`AgentWatch.used_for`), so it is used also when the offer is older than the permission or its listing is deleted. A yes to something that its seller then sold to somebody else, with no card held, is nobody's agreement. A counter-offer that the buyer accepts is theirs, also at the same price. An hour lies between the bank's yes and the agreed time, so the last hold is asked for 62 minutes before. A card that the bank gave another number isn't the card they allowed: it is read at Stripe right before the hold and compared again with what the bank held, and they are asked.

**What it sent goes with the permission (lead, December 26, 2026).** Whatever ends it, in the same step in the database an offer that nobody has said yes to is withdrawn. (When the switch goes off, and when a permission runs out, the next round does it, every two minutes.) The seller reads that and no reason. As a second net the database refuses a seller's yes to an offer whose permission is over. An offer made by hand stays.

**A pause never cancels an agreement** (the founder's drawing 83B). For a yes that no card is held for yet:

| What ends the permission | What becomes of the yes |
|---|---|
| "Take this back", "Stop looking", deleting a search that runs | Canceled in the same step, after a question that says so. Nobody keeps a thing for somebody who has left |
| A pause of the search, "Pause all", deleting one that is over or paused, a change, a switch, and everything Pantopus ends | It stands. Nothing is held by itself. The buyer is asked once to reserve it or to release it, and reads until when it is kept |
| The card was declined, the hours were over, or any other doubt | The same: it stands, and the buyer is asked |

What was said of an offer is kept on the offer itself, so somebody who deletes a notice isn't told again. While they pay it by hand, nothing is said at all. A search that a repeating one started can't have a permission: it is given for one search that somebody began themself.

## 6. Cancelling

**"The handover time"** on this page begins 30 minutes before the agreed hour, since people come early, and it is one moment for everything: from then on the buyer can confirm, the code works, the seller can say "they have it", and the seller is asked when the buyer cancels. Never before. Meeting earlier needs a new agreed time. (lead)

| When | Who | What it takes | What happens |
|---|---|---|---|
| Before the bank has answered the hold | either | one tap | It isn't sent if it still can be stopped. Else the hold is let go the moment it is known |
| The first 30 minutes | either | one tap, no reason | The hold is let go. No address was shown and nobody has set off |
| The same 30 minutes, for a card held by hand **without an agreed hour** | either | one tap, no reason | The seller is asked first whether they still have it: the buyer can already be at the door. (lead, [17](./17-founder-review.md), 1.2) |
| After that, until the handover time begins | either | one tap and a reason | The hold is let go at once. It is noted as a late cancellation |
| From then on | seller | one tap and a reason | The hold is let go at once: it is the seller's own loss |
| From then on | buyer | one tap and a reason | The seller is asked **"Do you still have it?"** "Yes": the hold is let go at once. "No, they have it": it stays, and a person looks (section 9). No answer: it is let go a day after the agreed time |
| After the buyer's yes | nobody | | The card is being charged. "Something is wrong" is the way (section 9) |

- **Why the seller is asked:** else somebody could take the desk and then cancel, and the seller would have neither. (lead)
- **"They have it and haven't confirmed"** is there for the seller once the handover time has begun. It charges nothing and proves nothing. It asks the buyer to confirm, and the hold then stays until they do or a person has looked.
- **A block between the two** ends it like a cancellation and is never late. Once the handover time has begun, the seller is asked the same question. The other one reads only "This was canceled.", never that they were blocked. (lead)
- **There is never a fee.**
- **The clock starts when the server knows that the bank said yes**, once. A retry never starts it again. It runs even if no notice arrives.
- **Reasons**, chosen from a list. The buyer: "I changed my mind", "I found another one", "I can't make the time". The seller: "I sold it another way", "I can't make the time", "It's broken or changed". The other one reads which it was.
- **Not a late cancellation:** the other side changed the price, a fact or the time; it isn't as described; Pantopus made a mistake.
- **Who sees that it was late:** only the person who canceled, before they tap: "This is a late cancellation. After two in 30 days I stop buying for you by myself for 30 days." The other side reads the reason, never the word "late" or a count. It isn't on a profile, in a rating or in the order of anything.
- **What late ones do (lead):** after two in 30 days, Pantopus stops buying by itself for that buyer, or from that seller, for 30 days, and tells them. Nothing else. Buying and selling by hand goes on. Whoever it is hears it once, when it begins, and a buyer can't allow a hold in that time: the sheet says until when. One without a hold they can. A cancellation of something reserved by hand is kept with its reason and counts for nothing.
- **The seller corrects the price or a fact after the hold:** the hold is let go and the buyer is asked. Never a hold for something else than they allowed. As built: at once for anything that has to be looked at again (a new price on the listing alone changes nothing that was agreed), and never once the handover has begun: from then on the two ask each other, and the buyer's page says what changed.
- **Pause all** stops new holds. One that is there stays until they cancel it, with its button right beside it.

## 7. Two taps at the same moment

The buyer cancels while the seller types the code. The seller cancels while the buyer confirms. The time ends while both tap. **Exactly one of them wins**, decided by one row in the database under one lock, before Stripe is asked anything.

1. The first one to get the row writes what happens now: `charging` or `letting_go`. Nothing else can start after that.
2. Only the winner asks Stripe, with one key that stays the same for every retry.
3. The other one reads what happened, never an error:
   - The cancellation won: "This purchase was canceled. We're letting go of the hold on your card." The seller: "Canceled. Don't hand it over."
   - The buyer's yes won: "It's being paid already." with "Something is wrong" beside it.
4. **When Stripe's answer isn't clear, both see "Checking payment"** and "Don't hand it over yet" or "Don't leave with it yet". No button starts a payment. The server asks Stripe again with the same key, for as long as Stripe keeps it (24 hours), and after that only reads what there is. Never the opposite while it isn't clear, and never a second time under a new key.
   - **There is a way out for people who go home without it.** The seller has "I still have it", the buyer "I don't have it". Once the seller has said so, nothing stays charged: a charge that turns out to have gone through is given back in full, a hold is let go. If only the buyer says so, a person looks.
   - If Stripe clearly says after that "only held", the sale goes back to being held, and the buyer is asked again.
   - **A yes counts once.** One that ended without a charge is used up, and nobody can use it later. Today's code keeps it, and lets the seller finish the sale with it (contract 07, section 5.1): that changes with this.
5. "Paid" and "Your card isn't charged" are shown only once Stripe has said so. If the charge turns out impossible because the hold was gone, both read: "It wasn't paid. The hold had ended." The seller: "Don't hand it over."

**Every way out goes through this row**, also the older ones: marking the listing sold, taking it down, deleting it, deleting an account, a block between the two, somebody at Pantopus, a job.

## 8. The handover

**The buyer confirms on their own phone. That is the main way.**

> **Your standing desk** · $230 · Card held
> Have you received and looked at the desk?
> ☐ It matches the description · ☐ Everything that belongs to it is there · ☐ The electric lift works
> **Confirm receipt and pay $230**
> Something is wrong

- **It opens when the handover time begins** (section 6), so that nobody can be talked into confirming in advance. A card held by hand without an agreed time can be confirmed as today.
- The first two lines are always there. The third comes from what the buyer needed and the seller confirmed, at most two of them, in the server's words. The button works once each is ticked.
- The seller sees "Paid $230" as soon as Stripe has said so.

**The code is only the fallback**, behind "No connection at the door? Use a code" on the buyer's page.

- Six digits, used once, a new one for each hold and each version of what was agreed. The buyer's app fetches it earlier and keeps it hidden, so that it can be shown at the door without a connection. It is shown, and the server takes it, only from the same moment as the button. The seller never sees it in the app.
- **Buyer:** "Giving this code to the seller pays them $230. Give it only when the desk is in front of you and you've looked it over."
- **Seller, in bold, all the time:** "**Don't hand it over until this page says Paid.**" The seller's page waits for the buyer; entering a code is the small way beside it.
- Five wrong tries lock it for good. Then only the buyer's own tap is left. The tries are counted for the purchase, in the database, across all devices. It isn't stored at all: the server works it out from a key of its own, one that is there already, so that nobody has to put a new secret anywhere.
- **Nobody confirms for the buyer:** not the AI, not the seller, not a message in a chat, not a job, not somebody at Pantopus.

**Late or not at all.** Both can agree on a new time before the agreed one begins, as long as it ends 24 hours before the hold does ([09-commitment-contract.md](./09-commitment-contract.md), section 11.1). Afterwards the item may have changed hands, and only the person who looks can set one. If nobody says anything, both are asked when the time is over, "Did you get it?" and "Do they have it?", and the hold is let go a day after the agreed time. Not when the seller has said "they have it": then a person looks. Nothing is charged. The seller hears in the same words that they were not paid.

## 9. "Something is wrong"

1. **At the door:** the buyer doesn't take it. They tap "Something is wrong", choose what (not as described, something missing, doesn't work, they didn't come), and the hold is let go like a cancellation that isn't late, with the same question to the seller.
2. **They have it, and it's wrong, or the seller says it was handed over and the buyer says no:** nothing is charged, nobody's word decides, and a person at Pantopus looks at it.
3. **After the charge**, for 48 hours: the seller's money isn't paid out yet and waits longer. A person looks, and it goes on as a refund or a dispute, as for any sale. The page never says then that nothing was charged.

| Deadline | What happens |
|---|---|
| At once | Both are told, and so is the person at Pantopus whose turn it is |
| Within 24 hours, and at the latest 12 hours before the hold ends (lead) | A person has begun. The handover may be only a day before the hold's end, so 24 hours alone could come too late. For something reported late there are always at least two hours to begin (lead) |
| Half of that time is over and nobody has begun (lead) | It goes to the founder |
| Overdue | **No new automatic hold for the two people of that sale** until somebody has begun. Everybody else's go on (since December 27, 2026) |
| The hold ends | It is let go. **Never charged because it is about to end** |
| The hold has ended, and the seller had said it was handed over | The item stays off sale, and the problem stays on our list: a person can begin and settle it, with a sentence both read. No card is held, so asking again, letting go and giving back aren't offered. Every admin hears of it once a day until it is settled (December 27, 2026) |

- What the person can do: let the hold go, bring both to an agreed time, or ask the buyer once more to confirm. They can't charge the card.
- If a seller kept to the agreement and is left without item and money, the person proposes to the founder that Pantopus pays them. Each such payment is the founder's own.
- **Whoever it is hears by email**, at once and again as above: every account with the role `admin`. Nobody has to be named for the switch, and nobody has to look by themself every day.
- **What the two read:** the buyer, when it is about a sale of theirs, "A person at Pantopus still has to look at another sale of yours first." When it is about the seller, only that it couldn't be held.

## 10. When Pantopus made the mistake

| What happened | Who answers for it |
|---|---|
| More than the allowed limit | Pantopus |
| Bought after the permission was taken back, or after a pause | Pantopus |
| Bought twice against the instruction | Pantopus |
| Something required was missing, and our check let it through | Pantopus |
| Bought outside the allowed hours | Pantopus |
| The buyer changed their mind | Cancelling, as in section 6 |
| The seller described it wrongly | "Something is wrong", section 9 |
| Buyer and seller worked together to be paid by Pantopus | A fraud check. Nothing is paid meanwhile |

- **Only held, and the handover time hasn't begun:** it is let go at once and nobody pays. **Later:** a person looks first, because the seller may have handed it over already.
- **Charged:** the buyer chooses: give the item back and get everything back, or keep it as bought. A seller who kept to the agreement keeps their money either way, and Pantopus pays. A person looks at each case first: nobody keeps money automatically. (lead)
- **$250 is the most one purchase can be, not the most a mistake can cost.** Several people can be hit at once, and in a dispute at the bank Stripe takes the amount and its fees from Pantopus's own account ([Stripe](https://docs.stripe.com/connect/disputes)).
- **It stops by itself, for everybody.** Right after each hold and once an hour, a second piece of code that shares nothing with the first compares every automatic hold with its permission. Anything that nobody allowed: first the switch goes off in the database, in a step of its own that waits for nothing of the sale. Then the founder is told, and what is only held is let go as above. Turning it on again is the founder's.
- **What isn't a mistake:** it judges by the moment the hold was sent. One that the bank confirmed too late, one shorter than promised, and one whose permission was taken back while it was on its way are ordinary, if they are let go within five minutes. If not, they are a mistake.
- "Pantopus AI Purchase Protection" as a promise in the app is an idea for later. No app says it before a lawyer has read it.

**As built (December 26, 2026):**

- A stop turns off every way in which it can be on: for everybody, for our own people and the list. After it an admin's button alone doesn't open it again, whoever it is for. The founder writes the time of the stop into `limits.cleared` in the database, before or together with turning it on. New numbers written meanwhile don't lose the stop.
- **First off, then the rest.** Somebody else can have the rows of that sale for a while. The switch and the email don't wait for them. Which purchase it was about is kept (`limits.unsettled`), and what is left to do about it, marking it, letting it go and telling both, is tried again every two minutes until it is through.
- **It writes the switch and nothing else.** Permissions that are over with it are ended afterwards, five thousand at a time, so a stop takes as long for one permission as for a hundred thousand (section 14).
- **A stop wins over a hold of the same moment.** Holds share the switch while they are written. The stop waits for those few and for nothing else, later ones wait behind it, and its own time is after the last of them: none is written later, and it gets through however many there are. The same is so for every change of a switch by hand. One whose bank is still being asked is let go at the answer. When the stop can't get through within five seconds, it is tried again.
- The five minutes count from the moment a hold had to go. Something paid by hand that we heard of less than ten minutes before the hold is no mistake either.
- The email about a stop is sent again every hour until it has gone out, and a hold that Stripe wouldn't let go of is tried again every two minutes.
- A mistake of ours that a person looks at stays open when the buyer confirms meanwhile.
- A sale that is marked done without a card while the bank is asked lets the hold go at the bank's answer. Only a yes to this very card counts as confirmed.
- Within a minute of a change of the highest numbers the higher one counts, since the clocks of our machines are two.
- Before it stops anything it judges a second time, with everything read anew: the switches and the numbers first, the payment last. A round over many holds takes a while, and somebody may cancel or confirm in the middle of it. Somebody's own cancellation is never a mistake of ours.
- It looks again at every hold of the last quarter of an hour in each round of two minutes, so that one isn't left to the hourly look when the server stopped right after it.
- It reads each buyer's and each seller's own holds, however many there are in all. At Stripe it looks at everybody who allowed a hold or had one in the last nine days.
- A hold that was sent while the switch was off for its buyer, after a stop or otherwise, is one that nobody allowed. That goes for each of the six switches it needs (section 14), also when one is on for our own people alone, and from the first moment: there is no minute in which it isn't looked at. Since when one is on or off as it is stands in its `limits.changed_at`, which only the database writes. One that was sent under a permission from before the switch last went off is the same mistake, also when it was on again by then.
- It also sees an offer that its seller never accepted, and a payment that lost its hold's number.
- What it lets go is decided under the sale's own lock at that moment, and for two minutes nobody can confirm it: as everywhere else a hold goes.
- One that may not stay goes also after the handover has begun, when neither side was ever told of a hold, as after a long stop of the server.
- A hold at Stripe that we have no record of is let go, its buyer is told, and the email about it is sent again until it is out.
- It judges by what was so when the hold was sent: a block, shopping turned off, a pause (which ends the permission, so it is seen after it has ended) and the highest numbers as they were then (`limits.was`).
- **What it doesn't see:** a block that was lifted since, a mandate that was changed twice, and whether the bank's card really is a credit card (that is asked right after the bank's answer, by what places it).

## 11. What is kept about each purchase

Kept with the purchase, added to and never changed. The buyer can read all of theirs; the seller sees the agreement and what became of it, never a limit or a reason.

- What the person allowed, in the words they saw: the number of the text, the time, the search, the limits, the hours, the card (Stripe's id, brand, last four digits), how they proved who they are and on which device.
- What the item had to be, and each confirmed fact with the version of the listing.
- The most it could cost, with every fee, and what was agreed: price, delivery, time, place.
- Why this one: the rule that put it first, in the sentence the person reads.
- What happened, each with its time: hold asked for, confirmed, end of the 30 minutes, the real end of the hold, cancellation and reason, confirmation or code, tries, charge, payout, "Something is wrong", who looked and when.

**As built:** on the attempt itself, which stays when a listing is deleted: why it was this one, each step with its time, who ended it and whether that was late, that something was reported, each wrong code, what the seller was paid, and how a person settled it. A private reason isn't in it, and the buyer's receipt leaves out what the seller was paid.

## 12. A search of the whole home

Two people at home can each let Pantopus buy a desk. Nobody is told about another person's private search, also not by a hint or a delay.

- A search is **"Just mine"** or **"Our home's"**. "Just mine" is chosen when the sheet opens.
- Only one that its owner shared is shown to those who live there now: "Your household already has an active search for a standing desk." **Join it** or **Keep mine separate**.
- Whoever joins sees what is looked for and what was found, and hears when something is reserved. They don't see limits, the card or the discussion, and can't change or allow anything. One person's permission pays.
- Leaving the home ends the view at once. Taking the sharing back does too.

## 13. What the code has, and what is missing

Read in `20261225191842_autopilot_v2_foundation_restore.sql` on December 25, 2026. **It can't enforce these rules as it is**, and it needs no new table.

| What is there | What it lacks for this |
|---|---|
| `AgentSpendMandate`: one for each person and kind of spending, with limits for a purchase, a day, seven days and a month | It pays only businesses on a list, and an empty list means nobody. A private seller is on no list. Writing each seller in just before paying would turn the check into nothing |
| `reserve_mandate_spend`: locks the mandate and counts in one step | It counts only its own holds: not what was bought by hand, not one hold at a time, not the hours |
| `AgentWatch`: a wish with an end | No place for what the person agreed to |
| `AgentAttempt`: one hold, its frozen terms, "sent or not", what Stripe said, no deleting while money is open | Once money is free again its terms can be changed. No record of what happened when |
| `claim_attempt_dispatch`: a hold is sent once, never after a pause | It reads the mandate and the pause, not the permission, the switch or the hours. And it needs a "wallet" key that no code sets today. Not used here: the new function sets aside and claims in one step |
| `release_mandate_spend`: money is free only with Stripe's word | Right as it is. A declined hold and one that ran out have to be recorded as `released` with Stripe's word for it, or they would count forever |
| Saved cards with `card_brand` and `card_funding`; `capture_before` is read already (`backend/stripe/gigAuthorizationDeadline.js`); a fresh proof of identity (`backend/middleware/stepUp.js`) | A purpose of its own for the proof, used once |

**How it fits.** The person's limits are their one mandate for `shopping`, always in the `personal` context, so whatever else buys for them later counts in the same place. The permission for a search is a watch, with the search's number and version (`AgentRule`) in it. The hold is an attempt. The claim on the goal (`DealClaim`) stays what makes one purchase for one search true. New, all additive:

1. `AgentSpendMandate.seller_scope`: `listed` (as today, the default) or `public_listings`. Only the new function below accepts the second. `reserve_mandate_spend` stays as it is and never pays a private seller.
2. `AgentWatch.permission` (jsonb): section 11's first point. Never changes once written.
3. `AgentAttempt.events` (jsonb): only longer, never different. And its terms stay frozen after the money is settled too.
4. `FeatureFlag.limits` (jsonb): lower numbers if wanted, what they were before (`was`), since when it is on or off as it is (`changed_at`), when somebody lost it and who kept it (`offs`), a stop with its reason, and the purchases it still has to settle (`unsettled`). Only the database writes the last four. The other five switches have `changed_at`, too. The highest numbers are in the function. What the trial kept there (`opened_at`, `ever`, `looks_after`, `total_cents`) stays and is read by nothing.
5. `reserve_item_hold(...)`: shares the switch with the other holds and takes its turn with whoever changes it (`wait_for_item_holds`), then waits for every other automatic hold of this person that is being written, whatever it is for (`one_hold_at_a_time`, before any row), and then locks the person's row with the pause (`UserNotificationPreferences`, which Autopilot's own functions lock too, so nothing slips past it from there), the search, the mandate (one for a person: under it the month and the one open hold are counted), the watch, the attempt, then the listing and the offer in the order our other steps use. Refuses unless all of sections 2 to 6 hold at that moment, with a code for each, and claims the sending in the same step. **A retry after a stop repeats every check.** The switch is read there, so "off" works at once and not a minute later. The other five switches are read there as well. Somebody without a settings row gets one first, as it reads without one, so that a pause in that moment has something to wait for. An open payment page counts for the month, also one from last month and one whose first card was declined, unless Stripe says at that moment that nobody approved anything there.
6. `end_item_offer(…)`: section 7's one row. **The row is the accepted offer** (`ListingOffer`), because a card held by hand has no attempt; `AgentAttempt` points to it. It answers who won.
7. `stop_item_holds(why)`: turns the switch off for everybody, in every way in which it can be on. It can't turn it on. `stop_item_holds_for(payment, why)` is the same for one purchase, which it writes down; `mark_item_hold_stopped` does the sale's part, and `hold_stop_settled` says that all is done.
8. `hold_switch_since(person, moment)`: whether they have had the switch without a break since then. Every step that uses a permission asks it with the moment at which it was given. `end_permissions_over(most)` writes down in portions what is over.

**Without the trial (December 27, 2026):** one step of its own, `20261229290107_item_holds_for_everybody.sql`. It replaces the functions that asked for the trial, adds the turn at the switch, and five indexes, since what was read for twenty people is read for everybody now.

**What an offer keeps is in the second step.** The first one locks the switches, which every step of the server reads, also from inside a sale. So it touches nothing that people write. The second takes the settings, the searches, the permissions, the payments and the offers at one instant, or none of them, and tries again for ten seconds. If they are never free, it fails and changes nothing: run it again.

**Going back to an older server.** Not as long as an offer has a note in `rule_told`. An older one hands the seller the whole row of an offer, and with it "Your card was declined", "It would pass your monthly cap" and from when the buyer's hours begin. So, in this order: `deal_auto_hold` is turned off, for everybody and with its list; nothing goes back until no offer with a note is accepted and open; then the founder empties `rule_told` in the database, and the older server can go out. `sent_by_rule` and `sent_by_revision` stay: they say no more than that a search sent the offer, and without them the second look would later take a purchase for one that nobody had sent. If it has to be at once, the Marketplace is closed with it, so that nobody opens such a page. The steps in the database can stay: the older server writes nothing of theirs. **Its second look still knows the trial, and no hours of one's own.** It finds that every hold of the last 45 days was outside the trial, and one under "Any time" outside the hours. The database takes neither for a mistake (`stop_for_item_hold`; the hours it checks itself): nothing is stopped or let go for it and nobody is told, and the older server writes an error in its log for each, once an hour. Every other reason stops it as before.

**When it can go in.** Its step needs the tables from Autopilot, which are on `dev` and not on `feature/deal-agent` yet (the README says why). So the step is written and tried on a local database first, and goes in when our steps are renumbered, after the founder's big update.

**Already so:** "Pause all" is the same row Autopilot's functions read (`UserNotificationPreferences.autopilot_paused_at`).

## 14. Switches

`deal_auto_hold`, off. It needs `deal_reserve`, `deal_items`, `deal_negotiation`, `deal_agent`, `taken_care_of` and the Marketplace. It can be on for everybody, for our own people or for a list. **Only after the release that brings the end of the trial has gone through completely:** the second look of an older server still knows the trial, would take the first hold for one that nobody had allowed, and stop it for everybody.

**Whoever loses it loses an unused permission for a thing** (`AgentWatch.kind`; one for something else goes by a switch of its own) at that moment: everybody when it goes off, and those who aren't on the list when it goes from everybody to a list. **Time decides, not a round that has to come by:** a permission given before the switch last went off for that person is over, also when it is on again a second later and nobody has written it down yet. Whoever kept the switch keeps the permission. Any other change of the switch, its numbers or its text leaves the permissions alone.

**Off means:** no new hold, no new permission. What is held keeps its page, its buttons, its receipt and its notices for both, also with items off or the Marketplace closed. A correction by the seller lets it go then too, and once the handover has begun it still has to be looked at first. While that is closed, no notice asks for something that nobody can open then: it says what is true. Whether they got it is asked again once it is open. A buyer who hasn't answered the seller isn't asked again by itself: a person looks at that one. What is reserved goes on to its end with every button working: cancelling, confirming, the code, "Something is wrong". A permission that wasn't used is over, and has to be given again. **Any other switch it needs** counts as off too, asked again right before the bank is: a yes that waited overnight isn't held in the morning when one of them went off.

## 15. In what order

1. The one row that decides (section 7), cancelling, the buyer's confirmation, the code, "Something is wrong". It serves a card held by hand too, so it comes with 5B.
2. The permission, the card, the hours and the limits.
3. The hold itself, and the second piece of code that watches it.
4. The person at Pantopus: the list of open problems with its deadlines.
5. A search of the whole home.
6. The apps, from drawings made before.

**Proof before the founder tries it**, with test cards against a real local database: every pair of section 7 at the same moment, two phones, two searches near a limit, a hold from last month, the last minute of a month, 8:29 and 8:31 PM, a clock change, a stop of the server between any two steps, Stripe silent, Stripe slow, Stripe saying yes after we gave up and both went home, a buyer who takes it and cancels, a seller who says too early that they have it, a declined card, a card that wants the person, a permission taken back while the hold is being placed, a hold shorter than promised, somebody who cancels while the hourly look runs, a stop while somebody else has the sale's rows, a switch that goes off and on again within a round, a number that can't be read, and each mistake of section 10 made on purpose to see it stop.

## 16. What only the founder can do, before a real card

- Have a lawyer read the permission's words and Stripe's rules for a payment with nobody there.
- Try it on staging with test cards, then buy one small thing.
- Turn it on, for a list first or for everybody. After a stop: with `limits.cleared`, section 10.
