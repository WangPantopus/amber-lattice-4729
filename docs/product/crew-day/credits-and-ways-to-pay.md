# Crew Day: credits, sponsors and other ways to pay

All of this is off. The rules of [Crew Day](README.md) hold here too.

1. **A credit is money that is there, and never a permission to charge.** A home's credit is promised only once its money is set aside
   (`backend/services/crewDay/funds.js`), one for a visit whoever pays. The card is held and charged for the full price, the crew's share
   stays as agreed, and the credit goes back to that card after the paid visit. What was promised is kept, also when whoever pays takes the
   money back. Whoever pays is named, gets no address, and moves nobody up in a list.
   A credit is offered only to somebody who can get it. One that a card refuses, also afterwards, isn't sent again, because the bank turns down
   every later one: a person takes over, and the crew's bonus doesn't wait for it. A bonus is taken back from a crew only where its account has the money.
2. **A crew's plan sells no access.** Its months, statements and credits stand in `backend/services/crewDay/seasonPlan.js`; who bills it is the
   business's one subscription, not Crew Day. It recommends keeping or pausing the plan only from finished months and settled days.
3. **One sponsor for one day, paid before anything is offered.** Its price has to cover every credit, every bonus, what collecting it cost and
   Pantopus's work. Unused credits go back to it. A credit taken away for fraud, or a sponsor that takes its money back, is Pantopus's loss
   and never a home's. It learns how many homes got a credit and never which (`backend/services/crewDay/sponsors.js`). A credit that no card
   takes doesn't keep it from ending: that money stays kept for its home until staff write down how it was settled.
