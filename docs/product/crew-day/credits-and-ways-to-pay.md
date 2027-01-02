# Crew Day: credits, sponsors and other ways to pay

All of this is off. The rules of [Crew Day](README.md) hold here too.

1. **A credit is money that is there, and never a permission to charge.** A home's credit is promised only once its money is set aside
   (`backend/services/crewDay/funds.js`), one for a visit whoever pays. The card is held and charged for the full price, the crew's share
   stays as agreed, and the credit goes back to that card after the paid visit. What was promised is kept, also when whoever pays takes the
   money back. Whoever pays is named, gets no address, and moves nobody up in a list.
   A credit is offered only to somebody who can get it. One that a card refuses, also afterwards, isn't sent again, because the bank turns down
   every later one: a person takes over, and the crew's bonus doesn't wait for it. The same where money of the visit went back already and no
   payment has enough left: the credit stays kept, and staff are told once. One that is still on its way to a bank can't be taken back yet. A bonus is taken back from a crew only where its account has the money.
2. **A crew's plan sells no access.** Its months, statements and credits stand in `backend/services/crewDay/seasonPlan.js`; who bills it is the
   business's one subscription, not Crew Day. It recommends keeping or pausing the plan only from finished months and settled days.
3. **One sponsor for one day, paid before anything is offered.** Its price has to cover every credit, every bonus, what collecting it cost and
   Pantopus's work. Unused credits go back to it. A credit taken away for fraud, or a sponsor that takes its money back, is Pantopus's loss
   and never a home's. It learns how many homes got a credit and never which (`backend/services/crewDay/sponsors.js`). A credit that no card
   takes doesn't keep it from ending: that money stays kept for its home until staff write down how it was settled.
   Staff write down what arrived, and what the sponsor or its bank took back, each with **the bank's own reference**. The same reference
   told twice is one entry. Two references are two take-backs, up to what was paid and hasn't gone back yet, because a bank may take money
   back in parts: so nobody makes up a reference, and two people who write down the same one use the same.
4. **A bank payment on its way is no money.** A returning home on a trip that goes ahead in any case can pay from its bank account, once, for
   one sum it agreed to. Its card is held as before and stays the cover: charged only if the bank doesn't pay, never beside it. Until the
   money has arrived the visit isn't paid, the crew has earned nothing, nothing else is charged and the price stays. A debit that failed is
   never tried again (`backend/services/crewDay/debits.js`). A debit never keeps a visit from being deleted: what was never asked goes with
   it, what was asked stays as a record, and staff look at money that arrives after its visit is gone. One that its bank took back before it was
   written down is never marked paid: staff decide whether the card pays or nobody does, once, and until then nothing is charged. Money that goes back to a bank account takes days, and reads as on its way until it has arrived.
   One that can't be asked any more, because the visit changed or this way to pay was switched off, waits for the home to go back to its
   card: the home and staff are told once. Staff are told too when the bank hasn't answered a day after it was asked, or three days after the
   money was expected, and when money that arrived can't be written down as paid for a day.
   Only the account that chose the bank account can go back to its card, and only for the card and the sum its page shows: the page sends
   `shown` and `total_cents` with the bank account, and `bank-off` needs both.
5. **A wallet is offered only where it was seen working**, for paying now and for a charge days later apart, and only when the device says it
   has it. In every other case the card form is what it always was (`backend/services/crewDay/wallets.js`).
   With the switch off nothing about wallets changes: the website's form and Apple's sheet show them by themselves, and such a card is taken.
   Both card forms, a visit's and the one for reserving before a day is open, follow one rule: no `pay_with` means the form as it always was, and
   `pay_with` means only what it lists.
   A wallet that wasn't offered is refused with 422 `WALLET_NOT_HERE`. One from a form that was open for five minutes or more, with nothing else changed, gets
   422 `WALLET_FORM_OLD`: the app opens a fresh form, and the wallet stays offered.
   A change of card whose answer got lost reads "We can't confirm this card change", whatever the visit shows by then. Its tap asked no card, so the home goes on
   like after any other tap that ended: once nothing of the visit is being asked, and while something is left to pay (`again`, `backend/services/crewDay/tries.js`).
