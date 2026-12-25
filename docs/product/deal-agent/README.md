# The deal agent

Pantopus AI as each person's own agent for hiring, finding work, buying and selling. The founder's design is
[Revision 2](./design-revision-2.html), December 25, 2026: "follow exact what the design docs specs are". Everything here is switched off.

| File | What it is |
|---|---|
| [design-revision-2.html](./design-revision-2.html) | The design. The word that counts |
| [01-checklist.md](./01-checklist.md) | Every line of it, numbered, with its phase and who builds it |
| [02-pilot-contract.md](./02-pilot-contract.md) | Phases 1 and 2: the server's fields and the apps' words |
| [03-seven-screens.html](./03-seven-screens.html) | The pilot's screens the design describes but doesn't draw |
| [04-storage-proposal.md](./04-storage-proposal.md) | What phase 3 has to store, the smallest way, and what was seen when it ran |
| [05-negotiation-contract.md](./05-negotiation-contract.md) | Phase 3: offers for discussion and "Negotiate for me", the server's fields and the apps' words |

## How it is built

All work goes into `feature/deal-agent`, in small pull requests, and reaches `dev` after the big Autopilot update has been promoted, so that update stays as tested. Order: this folder, the server, the web, then iPhone (with iPad and the open Duo) and Android side by side, from the one checklist.

On December 25, 2026 the founder said to build all of it without asking at each step. Turning a switch on, production, real money, secrets and anything sent to real people stay theirs, and so does merging the open Autopilot draft.

## Decisions made while building

Where the design left something open, or the app already does it another way.

| # | Decision | Why |
|---|---|---|
| 1 | "Get bids" and "Get quotes" are one kind of task (`quotes`). Licensed categories read "Get quotes", all others "Get bids" | The design keeps both names and forbids a new mode (18.3, 18.4) |
| 2 | "Pause all" stays where Taken care of has it, a small button at the top. The design draws it large at the bottom of the phone and small on the wide screens | The page is built on three platforms and the design says "extend" it; a filled button there is only for a yes |
| 3 | A bid's amount is its full total. Paid extras say what part of it is for what | The checkout charges the bid's amount, so what is compared is always what is paid (14.4) |
| 4 | A bid's page has one line for each requirement, not two grouped ones | It has to show "not included" and "not said" for each |
| 5 | A task's scope version goes up with its requirements, category, length and time, not with a corrected title | Otherwise a typo would put every bid on hold |
| 6 | A bid with a waiting counter-offer can't be accepted until it is answered or taken back | Today it would book the helper's first price while the poster sees their own |
| 7 | Limits are never used to work out a drafted counter. Without a fair basis the amount stays empty | 11.5 |
| 8 | After "Resume", other standing tasks start as today; each deal waits for its own review | 08A and 17.7 |
| 9 | Deal pages use the design's short times ("Fri at 4 PM"); the older rows on Taken care of keep theirs | The design's words are shown as written |
| 10 | "Verified home", "Hired before", stars and miles are read when the page is, never stored with the bid | They can change |
| 11 | Categories keep the app's names: "Gardening", where the design writes "Yard work" | One name for one thing across the app |
| 12 | While a payment is under way, what the task asks for can't change | Otherwise a helper could be booked for work they never agreed to |
| 13 | A person's private terms are kept once, in the deal. Previews go after a day, and with the deal | A limit shouldn't outlive the thing it was for |
| 14 | No new table in the pilot, only columns | 24, choice 8 |
| 15 | In Gigs the helper always has offers 1 and 3. A bid that waits is their first offer | Page 19's example counts it so, and both sides keep a last move |
| 16 | A discussion that ended is over for good for those two and that task | "No resetting the cap by reopening the same negotiation" (31). Bids and today's counter still work |
| 17 | A bid that is sent, changed or countered by hand ends the discussion | Two live offers at once would leave nobody sure which counts. By hand wins |
| 18 | Pantopus never speaks where its owner spoke by hand, nor about a bid they sent themself | "Taking over manually suspends that thread" (2) |
| 19 | An offer says when Pantopus wrote it, to both | "Show who proposed each revision" (19). Nobody should think a person wrote it |
| 20 | It answers five minutes after an offer, whatever the answer, and every pass reads the same | A quick "no" would tell where a limit is (9) |
| 21 | The poster's instruction holds an aim and a last offer beside the limit; nothing in between is ever offered | "Never calculate a fixed fraction of the gap to a secret limit" (31) |
| 22 | "Read-only first" is "Assist me": the deal's page shows what Pantopus would have offered, and sends nothing | The person's own words decide what may be sent, not a second switch (19) |
| 23 | A task that asks for something else stops the poster's negotiation until it is read again | The permission was for the task as it was (12) |
| 24 | Questions are typed, about what an offer leaves open, once for each side | "Approved kinds of questions" (2), and no words cross the line (10) |
| 25 | A yes holds the task and the hours for a day, or as long as the settled bid waits. What a person books by hand goes first | 12, and nobody is stopped by something that isn't binding |

## Kept for later phases

- **Before this goes into `dev`: renumber the migrations.** Both are dated in the future (`20261226020000`, and phase 3's after it). Give them the real time to the second, in the same order, after the newest one on `dev`, or a release would refuse a later one from another session.
- **A card hold lasts about a week**, and the app cancels an unstarted task when its hold is about to end. A bid taken for a day further away needs its hold placed later, as Need now does. To settle before Gigs is switched on.
- **The seller alone can start the charge** of a Marketplace sale today. An automatic purchase (phase 5) needs the buyer's own confirmation.
- **Relisting an item leaves the accepted offer accepted.** To repair before an agent sells (phase 4A).
