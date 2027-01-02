# Who reads what of a Crew Day at the crew

A home's address, hours, notes and reports are for the people who work at it. Somebody else at the business may still need the day, or its
money. One question decides for each day: **does this person open its homes?** Yes for who is on the day's route (`assigned_user_ids`) and
for who may edit the crew's days (`profile.edit`). The code is `opensHomes` in `backend/services/crewDay/days.js`.

| | Opens the homes | Doesn't, sees the money (`finance.view`) | Doesn't, and sees no money |
|---|---|---|---|
| The day, `GET /:id/crew` | everything their role has | homes by letter, each with its price and fee, and the day's sums | homes by letter, no amount |
| The crew's list and Grow my Crew Day | what waits for an answer | the days; nothing says that a home waits | the same, and no card is mentioned |
| Statement, `GET /:id/statement` | the homes, and why money waits | by letter: sums, and that money waits | refused |
| Results of a day and of a season | measured time and tries | the sums; time only as the crew typed it | refused |
| Is it worth it, and "one more home" | on measured time, for who may edit | on the minutes the crew set itself | refused, or no amount |
| Notices about one home | yes | "the day changed", at most once a day | the same |

- **Letters** follow the order in which the homes joined, never the route's. They are the same on the day's page and in the statement.
- **A new field stays out** until `closedDay.js` or `sumsOnly` in `statement.js` names it.
- **Nothing that leads back.** A number from which one visit can be worked out goes with it, for example what an hour left.
- **When a right can't be read,** the answer is an error or the smaller one, never the larger.

## The books keep names

The letters protect the pages of a day. Payments, invoices and the month's statement are the business's books: who has `finance.view` reads
there who paid, by first name, as for any other sale. That was decided on January 1, 2027. The house is not part of it: on a day's payment
link it stood before the name ("House 1412 · Ana R."), and with the street that is the address. Only who may edit the crew's days reads it
there and in the notice that somebody paid. Such a link belongs to a street and to no day, so being on a day's route doesn't open it. The
code is `withoutHouse` and `opensHouses` in `backend/services/businessMoney/shared.js`.
