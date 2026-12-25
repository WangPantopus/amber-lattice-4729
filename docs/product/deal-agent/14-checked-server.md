# The server against the checklist

Read on December 25, 2026, by somebody who hadn't written most of it: every line of [the checklist](./01-checklist.md) that names the server, against [the design's](./design-revision-2.html) own page, then against the code, then played. Phases 1 to 4, 5A and 5B, and 6. What belongs to an automatic card hold is being built by phase 5 and is left out.

**156 lines name the server: 119 are done, 22 partly, 15 are phase 5's.** None is missing altogether. The reading found about 45 points that no line, contract or story had shown. What was repaired was played on the code as it was, and again after, but for a handful of sentences and orderings that the stories only pass through. The first three went in by themselves, the others by area.

## What was found, the weightiest first

Repaired:

1. **A seller could sell at a price they hadn't read.** The page said "Accept $400 offer", a discussion had meanwhile turned the same offer into $365, and the tap sold it for $365. The yes now names the offer it is for (`terms_key`). **Every app has to send it.**
2. **Somebody who had blocked the other could be booked.** Bidding, countering and reserving asked; picking and paying didn't. Older than the deal agent.
3. **"Negotiate for me" switched off and on again** answered everything that had come due meanwhile, and a switch that was off for less than half an hour was never noticed. Now each such instruction waits for its owner.
4. **With Gigs itself closed,** Pantopus went on making offers for tasks.
5. **For "Saturday, 9 AM"** a bid for Monday was taken, recommended, and settled by Pantopus.
6. **A bid whose hours had passed** could still be booked, and "Reschedule" left the helper's hours on the old day, so that Pantopus could promise the new ones to somebody else.
7. **Settled terms stood** after the task asked for something else, after the item's facts were corrected, and an old bid after the task had moved 37 miles.
8. **Pantopus wrote to people its owner had already answered by hand:** it asked for $80 after a yes to its owner's own $84.
9. **A search ended before the thing was collected,** so its alert started again after the purchase; the next match was proposed while an offer waited.
10. **A seller's $440 read "Matches your requirements"** to a buyer with a $340 limit, and an offer after the seller's day was "Why I'd accept".
11. **Private numbers stayed for good:** an instruction's limit, minimum and travel numbers were kept long after it had left its owner's list. They now go after 30 days.
12. **A helper's automatic yes stood** after the task had moved 37 miles, asked for a gutter to be cleaned or a truck to be brought. Phase 5's session repaired this one, and three more in its files.
13. Smaller ones, each in its line below.

## What is still weak

- **Nothing looks for a breach afterwards** (23.6): each write is guarded, but nobody would be told if a guard failed.
- **Notices:** one that is lost in a restart is looked for only for ten minutes (12.4), and an instruction that Pantopus stopped isn't in Needs you (08.4).
- **An unreadable check** mostly answers 500 instead of 503 (14.8).
- **An automatic yes leaves no mark on the sale** (14.4). A seller who later says "I never accepted this" can only be shown the instruction's history.
- **An item's discussion sends no live update** (02.13): another open screen shows the old state until it is opened again.

## Left alone, and why

| Line | What | Why it was left |
|---|---|---|
| 02.2, 02.6, 11.1, 11.3, 12.1, 15.7 | See the six questions below | They need a decision, and some a field in every app |
| 02.13 | No live update for an item's discussion | A task has a channel both sides listen to, an item has none. It is a piece of its own, and each app has to listen |
| 05.1 | The person's own sentence isn't read into the rows | Dispatch can take a price out of such words, a day or a distance nothing here can yet. Half of it read would look like all of it |
| 08.2 | A seller's own yes leaves no line in Done today | The line has to say where the payment stands, and how a sale ends was being rebuilt the same day (contract 09, section 5.1) |
| 08.4 | A stopped instruction isn't in Needs you | A new kind of card in every app. Its owner gets a notice, and its row says why |
| 10.3, 10.7 | A yes isn't tied to a fee quote or the cancellation policy | The fee is worked out again at the checkout, and changes only when Pantopus changes it. Freezing it needs new columns on the discussion |
| 11.6 | Twenty steps a day, counted once a run | No step costs money or asks a model. It is a matter of manners, not of safety |
| 12.4 | A lost notice is looked for only for ten minutes | Looking back further would also say what was kept silent on purpose. The rows need a mark for that first |
| 12.6 | Between two searches of one helper the longer gap isn't kept | It sits in the guard every booking passes. A change there needs all the races again, for a gap the helper set themself |
| 14.4 | An automatic yes leaves no mark on the sale | One column on `ListingOffer`, whose endings another session was rewriting |
| 14.8 | 500 where 503 is meant | The apps show the same for both. To tell a fault of ours from a check that can't be read, each place has to be looked at |
| 16.2 | The photo draft shows an older price range | It is on the listing form today, also without the deal agent |
| 19.4 | No model chooses between options | Nothing shows yet that it would help (the design's own condition) |
| 20.6 | A paid runner | The founder's to decide (the README) |
| 23.5 | Taps aren't measured | The server doesn't see them, and an app that sent them needs a consent of its own |
| 23.6 | Nobody is told of a breach | Who is told, and where, has to be decided before there is something to build |

**Read, and not played:** 15.7 (words), 18.2 (Need now: its hold needs real Stripe to say anything, and nothing of the deal agent touches it), 32.1 (a document). Everything else in the table was played.

## For the lead or the founder to decide

1. **May "Assist me" ask sellers what a listing doesn't say?** It does, unless the buyer takes it off. The design says it stops "before publishing, contacting anyone or agreeing" (page 2). Either it asks only with "Negotiate for me", or the README says otherwise and it starts switched off.
2. **The privacy page** says nothing yet of private matches, "Say yes to jobs" and reserving, and its "never sends a bid" becomes untrue the day `deal_auto_work` goes on. The words have to be there before those switches.
3. **"Best value" for things** is the lowest price. A buyer can't say "up to $15 more for delivery, or for today" (pages 2 and 11). It needs one field on the sheet.
4. **Should a second offer by hand for the same search be stopped?** The buyer is told now, and nothing more. The design says one goal makes one purchase (page 12).
5. **A helper who is busy elsewhere** isn't left out of the poster's comparison, so that nobody learns of it. The design says overlaps are out (page 11).
6. **An account export doesn't exist** anywhere in Pantopus. The design asks to keep it "aligned" (page 15). Until there is one, a request by mail has to gather `AgentRule`, `AgentRequest`, `AgentMemoryItem`, `DealThread`, `DealProposal` and `DealClaim` by hand.

## In the design, and in no line

| Page | Sentence | How it stands |
|---|---|---|
| 11 | "Generate alternatives from permitted changes … Test each privately" | One package a turn is worked out, not several |
| 12 | "A binding pending offer blocks alternatives until resolved" | Now so for what Pantopus proposes or begins |
| 15 | "Expire them with the goal unless separately saved" | Now so, after 30 days |
| 15 | "Keep deletion and account export paths aligned" | Deletion is; there is no export (6 above) |
| 16 | "Stop after fulfillment" | Now so, also for a saved search |
| 17 | "Inventory data sources" | Now so: `docs/compliance/privacy-data-inventory.md` had nothing of phases 1 to 5 |
| 23 | "Disable the affected capability, reconcile every open attempt and review before restart" | By hand only |
| 31 | "Show the owner the latest terms and alternatives" | Now told, with a link to the last terms |
| 32 | "Confirm the deployed schema through an authorized read-only comparison" | Open; only the founder can |

## What nobody could check here

A hosted database and its real size, real Stripe (a stand-in played its part), notifications on a phone, many people at once, and every screen: this page is about the server alone. "Read" in the table means that it was read, not played.

## Every line

The stories are kept with the build's notes, outside Git. `c-…` were written for this reading, `p-…` are phase 4B's.

| Line | State | Where | Played by | Missing, repaired or worth knowing |
|---|---|---|---|---|
| 01.1 | Done | `compare.js` pick | story |  |
| 02.2 | Partly | `items/board.js` askFor | c-items, t-goals | Poster, helper and seller: nobody is contacted. A buyer on "Assist me" has sellers asked what a listing doesn’t say, on by default. The sheet and the privacy page say so. The design stops before "contacting anyone": question 1 below |
| 02.3 | Done | `talk/run.js`, `propose_deal` | t-agent, t-race |  |
| 02.4 | Done | `accept.js`, `items/auto.js` | t-work, t-every, c-hiring | **Repaired** by phase 5’s session while this was read: a helper’s yes stood after the task had become another one, could outlast its own hours, and didn’t read workers, vehicle or stairs |
| 02.5 | Done | `learn/repeats.js` | t-rep-buy, t-rep-work, t-rep-more |  |
| 02.6 | Partly | `items/find.js` judge | t-goals | One item, the whole delivered total. "If the buyer says so": there is no field for what sooner or delivery is worth. Question 3 |
| 02.7 | Done | `items/inbox.js` pick | c-items, t-goals | **Repaired:** an offer after the day was still "Why I’d accept" |
| 02.8 | Done | `compare.js`, `scope.js` | story, c-hiring | **Repaired:** a bid for another day than the task’s could be the pick |
| 02.9 | Done | `takeHome.js`, `learn/weekend.js` | story, t-weekend |  |
| 02.12 | Done | `instructions.js` confirm | draft, story |  |
| 02.13 | Partly | `take_over_deal` | t-hand, t-italk | **Repaired:** other open screens of a task’s discussion are told. Those of an item’s discussion send no update at all |
| 02.14 | Done | `terms.js`, `items/auto.js` | t-work, t-confirm |  |
| 04.1 | Done | `takeHome.js` | story |  |
| 04.2 | Done | `takeHome.js` | story | The fee is the one the payment takes |
| 04.3 | Done | `takeHome.js` | story |  |
| 04.5 | Done | `compare.js` page | story, second | **Repaired:** a bid that ran out with a counter waiting was counted |
| 04.6 | Done | `compare.js` scopeWords | story, words |  |
| 04.7 | Done | `compare.js` recommendationWords | story, second |  |
| 04.8 | Done | `gigBidList.js` | story |  |
| 04.9 | Done | `compare.js` hiredBefore | c-hiring | **Repaired:** it counted work the poster had never confirmed |
| 04.10 | Done | `compare.js`, the checkout | story | Total compared = total charged, extras included. The poster’s fee is 0 |
| 04.11 | Done | `scope.js` | story, review |  |
| 05.1 | Partly | `items/goals.js` | t-goals | Every row is there. The person’s own sentence ("under $300, by Saturday") isn’t read into them; only the kind is |
| 05.3 | Done | `items/find.js` talkProposal | c-items, t-goals | **Repaired:** a seller’s $440 read "Matches your requirements" to a buyer with $340 |
| 05.4 | Done | `instructions.js` confirm | t-goals |  |
| 05.5 | Done | `items/board.js` buyerPart | t-goals |  |
| 05.6 | Done | `items/find.js` waysOf | t-goals | **Repaired** for what a seller suggests in a discussion |
| 05.7 | Done | `items/facts.js`, `items/offers.js` | t-items, c-talks | **Repaired:** the goal’s page and settled terms went on with the old hours |
| 05.8 | Done | `items/find.js`, `items/goals.js` | c-items | **Repaired:** a saved search for free things became one at any price |
| 05.9 | Done | `items/evidence.js` | t-goals |  |
| 06.1 | Done | `items/goals.js` forSeller | t-goals | "Save draft" stays on the device |
| 06.2 | Done | `items/facts.js`, `private/audience.js` | t-items, p-aud |  |
| 06.3 | Done | `items/questions.js` | t-ask |  |
| 06.4 | Done | `items/questions.js` | t-ask, c-items | **Repaired:** after "Unsure" the buyer read "Waiting for the seller to answer." |
| 06.5 | Done | `items/listing.js` tellAffected | t-items, t-review, c-items | **Repaired:** an offer from an older app, which only names a price, heard nothing |
| 06.6 | Done | `private/facts.js` | p-facts, p-aud2 |  |
| 07.1 | Done | `items/offers.js` review | t-items |  |
| 07.2 | Done | `items/offers.js` view | t-items |  |
| 07.3 | Done | `accept_listing_offer` | c-items | **Repaired:** a page that said "Accept $400 offer" sold at $365 after a discussion had changed the offer. Every app has to send `terms_key` |
| 07.4 | Done | `accept_listing_offer` | t-exit, t-market |  |
| 07.5 | Done | `items/handoff.js` | t-review | **Repaired:** without an account anybody read when a seller is at home |
| 08.1 | Done | `rows.js`, `items/board.js` | search, t-goals | **Repaired:** "You approve purchases." was missing |
| 08.2 | Partly | `items/board.js` receiptOf | t-goals | **Repaired:** "Search ended. No matches." for a buyer. A seller’s own yes leaves no "Sofa offer accepted" in Done today, and nothing there says that the payment is waited for |
| 08.4 | Partly | `needsYouToday.js` | t-goals, t-agent | Approvals are there. An instruction that Pantopus itself stopped isn’t; its owner gets one notice |
| 08.5 | Left |  |  | Phase 5, being built |
| 08.6 | Done | `reserve.js`, `items/reserve.js` | t-reserve | As far as decisions 76 to 79 go |
| 09.1 | Done | `propose_deal`, `answer_deal` | t-race |  |
| 09.2 | Done | `talk/guard.js` | t-engine | No balance, history or score is read anywhere |
| 09.3 | Done | `talk/guard.js` | t-engine, t-agent |  |
| 09.4 | Done | `talk/packet.js` | t-hand |  |
| 09.5 | Done | `answer_deal`, `takeRefusal` | t-race, c-talks | **Repaired:** settled terms went on when the task or item had changed |
| 09.6 | Done | `job.js` | t-agent | No model anywhere in a deal |
| 10.1 | Done | `talk/packet.js`, `propose_item_deal` | t-hand, t-race | Every field of page 10, in the packet or as a column the server sets |
| 10.2 | Done | `talk/talks.js` | t-hand |  |
| 10.3 | Partly | `talk/view.js` money | t-hand | Whole cents, rebuilt totals. Fees are worked out when a page is read; a yes isn’t tied to the fee its sender saw |
| 10.4 | Done | `talk/packet.js` | t-hand |  |
| 10.5 | Done | `scope.js` cleanTime | c-hiring, t-agent | **Repaired:** for "Saturday, 9 AM" Pantopus would settle on a Monday. Times are said in the task’s or item’s zone, not in each reader’s |
| 10.6 | Done | `talk/packet.js` reasonsBetween | t-hand |  |
| 10.7 | Partly | `talk/`, `end_terms_of_changed_gig` | t-race, c-talks | A material change now ends a yes. A fee quote and the cancellation policy aren’t frozen with it |
| 11.1 | Partly | `compare.js` pick | c-hiring, review | **Repaired:** somebody blocked could be booked, and a bid whose hours were over. A helper who is busy elsewhere isn’t left out of the pick, on purpose, to tell the poster nothing: no decision says so yet |
| 11.2 | Done | `takeHome.js` | story |  |
| 11.3 | Partly | `compare.js` orderOf, `items/find.js` | c-hiring, t-goals | **Repaired** for tasks: "More for haul-away: up to $15" wasn’t counted. For items there is no such field (question 3) |
| 11.4 | Done | `compare.js` | story | A tie goes to the bid that came first, also when it was completed later |
| 11.5 | Done | `talk/engine.js` | t-engine, t-iengine | One package a turn, not several |
| 11.6 | Partly | `talk/run.js` | t-agent | Five at once and twenty steps a day, counted once a run. No ranking call, which the design leaves open |
| 11.7 | Done | `compare.js` pick | t-engine |  |
| 12.1 | Partly | `DealClaim`, `items/find.js` | t-italk, c-items | Holds for everything Pantopus does. Two offers sent by hand can both be accepted; **repaired:** the second is no longer proposed, and the buyer is told |
| 12.2 | Done | `store.js` | t-agent, t-reserve |  |
| 12.3 | Done | the database functions | t-race |  |
| 12.4 | Partly | `talk/tell.js`, `listingOfferService.js` | t-race, t-every | A notice that is lost in a restart is looked for only for ten minutes. **Repaired:** the seller’s second tap tells whoever wasn’t told |
| 12.5 | Done | `deal_let_go` | t-race, c-talks | **Repaired:** an item held for somebody who closed their account stayed on hold for good |
| 12.6 | Partly | `deal_hold_bid_hours` | t-race, c-hiring | **Repaired:** "Reschedule" left the helper’s hours where they were. Between two searches of one helper the longer gap isn’t kept |
| 13.1 | Left |  |  | Phase 5 |
| 13.2 | Left |  |  | Phase 5 |
| 13.3 | Left |  |  | Phase 5 |
| 13.4 | Left |  |  | Phase 5 |
| 13.5 | Left |  |  | Phase 5 |
| 13.6 | Done | `gigsV2.js` | t-work never |  |
| 14.1 | Done | `terms.js`, `items/goals.js` | story | All amounts are whole US cents; there is no currency field |
| 14.2 | Done | `terms.js` | search |  |
| 14.3 | Done | `assistantAgentPurge.js` | t-quiet |  |
| 14.4 | Partly | `GigBid`, `ListingOffer` | t-items, t-every | An automatic yes leaves no mark on the sale itself, only in the instruction’s history |
| 14.5 | Done | `routes/ai.js` | search |  |
| 14.6 | Done | `instructions.js` preview | story |  |
| 14.7 | Done | `propose_deal` | t-race |  |
| 14.8 | Partly | `switches.js` dealRoute | t-race, t-hand | 403, 404, 409 and 422 as asked. A check that can’t be read mostly answers 500, not 503 |
| 15.2 | Done | `learn/suggest.js` | t-learn, t-learn2 |  |
| 15.3 | Done | `learn/prefs.js` | t-learn3 |  |
| 15.4 | Left |  |  | Phase 5 |
| 15.5 | Done | `talk/run.js` record | t-agent | A first name stays in the other person’s history for up to a year |
| 15.6 | Done | `learn/prefs.js` | t-learn, t-fix |  |
| 15.7 | Partly | the privacy page | read | Phases 1 to 4A and 6 are there. 4B, "Say yes to jobs" and reserving aren’t, and "never sends a bid" becomes untrue with `deal_auto_work`. Question 2 |
| 16.1 | Done | `private/audience.js` | p-aud, p-aud2 |  |
| 16.2 | Done | `items/find.js` together | p-exit, c-items | **Repaired:** the alert of a saved search never stopped, or was silent for what its goal didn’t tell. The photo draft still shows an older price range beside the record |
| 16.3 | Done | `listingOfferService.js` | sale, t-exit |  |
| 16.4 | Done | `items/evidence.js` | t-goals | **Repaired:** it gave the lowest and highest single sale away |
| 17.1 | Done | `switches.js` | c-control | **Repaired:** with Gigs closed, Pantopus went on making offers for tasks |
| 17.2 | Done | `instructions.js` | story, search |  |
| 17.3 | Done | `terms.js` | search |  |
| 17.4 | Done | `job.js` claimDue | search |  |
| 17.6 | Done | `listingOfferService.js` | sale |  |
| 17.7 | Done | `job.js` suspendOff | c-control, search | **Repaired:** a switch that was off for less than half an hour was never noticed |
| 17.8 | Done | `store.js` change | search |  |
| 18.1 | Done | `gigPriceRules.js` | review |  |
| 18.2 | Done | `gigsV2.js` | read | "Don’t set off yet." is in the apps |
| 18.3 | Done | `compare.js` counterDraft | story, second | **Repaired:** a drafted change could ask for more than the poster’s own limit |
| 18.4 | Done | `gigPriceRules.js` | review |  |
| 18.5 | Done | `gigPricingService.js` | story | **Repaired:** "For the work alone" was said of prices that can include materials |
| 18.6 | Done | `scope.js` | story, review |  |
| 18.7 | Done | `terms.js` forHelper | search |  |
| 18.8 | Done | `compare.js` | story |  |
| 18.9 | Done |  | story, review, limits | Without a real test hold |
| 19.1 | Done | `talk/view.js` | t-hand |  |
| 19.2 | Done | the storage page | t-race |  |
| 19.3 | Done | `propose_deal` | t-race |  |
| 19.4 | Partly | `talk/run.js` wouldSend | asked, t-agent | Rules alone, and "What I’d offer". No model selector: nothing shows yet that it would help |
| 19.5 | Done | `talk/view.js` | t-hand |  |
| 19.6 | Done |  | t-race, t-more, t-quiet |  |
| 20.1 | Done | `savedSearchService.js` | c-items | **Repaired:** see 16.2; one saved around another place looked around the home instead |
| 20.2 | Done | `goodsAssist.js`, `items/questions.js` | t-ask |  |
| 20.3 | Done | `items/offers.js` | t-goals, p-floor |  |
| 20.4 | Done | `items/auto.js` | t-auto, t-every |  |
| 20.5 | Done |  | t-exit |  |
| 20.6 | Partly | `private/` | p-inbox, p-find | A paid runner waits for the founder (the README) |
| 20.7 | Done |  | p-exit, p-off |  |
| 21.1 | Partly | `accept.js`, `reserve.js` | t-work, t-reserve | 5A and 5B are there. 5C and 5D: phase 5, being built |
| 21.2 | Left |  |  | Phase 5 |
| 21.3 | Done | `reserve.js` receipt | t-reserve | Of a reservation |
| 21.4 | Done |  | t-reserve, t-work | What needs no card hold |
| 22.1 | Done | `learn/again.js` | t-learn4 |  |
| 22.2 | Done | `learn/suggest.js` | t-learn, t-learn2 |  |
| 22.3 | Done | `learn/use.js` | t-learn, t-learn5 |  |
| 22.4 | Done | `learn/repeats.js`, `repeatRows.js` | t-rep-buy, c-control | **Repaired:** changing what repeats started this week’s again after its owner had paused it; the week behind left private matches out |
| 22.5 | Done | `learn/weekend.js` | t-weekend, t-choose |  |
| 23.1 | Done | `job.js` suspendOff | c-control, t-off | **Repaired:** "Negotiate for me" switched off and on again answered everything that had come due meanwhile |
| 23.4 | Done |  | c-control, t-review | **Repaired:** a refused draft left the task’s place in the log. Nothing here reaches analytics, a sitemap or a public page |
| 23.5 | Partly | `measure.js` | t-measure | **Repaired:** a hire that was called off wasn’t counted, and cancellations and disputes weren’t told apart. Taps aren’t measured; private matches are left out |
| 23.6 | Partly | the guards of each write | t-race | A breach is prevented where it is written. Nothing looks for one afterwards or tells the founder |
| 25.1 | Left |  |  | Phase 5 |
| 25.2 | Left |  |  | Phase 5, being built |
| 25.3 | Left |  |  | Phase 5, being built |
| 25.4 | Left |  |  | Phase 5, being built |
| 25.5 | Left |  |  | Phase 5, being built |
| 25.6 | Left |  |  | Phase 5, being built |
| 25.7 | Left |  |  | Phase 5, being built |
| 26.1 | Done | `stays.js`, `rows.js` | c-control, t-reserve | **Repaired:** a held card and a private promise weren’t in the question |
| 26.2 | Done | `learn/prefs.js` | t-learn3 |  |
| 27.1 | Done | `terms.js` | search |  |
| 27.2 | Done | `scope.js` | story |  |
| 27.3 | Done | `takeHome.js` | story |  |
| 28.1 | Done | `learn/weekend.js` | t-weekend, t-choose |  |
| 31.1 | Done | `propose_deal` | t-race |  |
| 31.2 | Done | `talk/packet.js` isBetterFor | c-talks, t-engine | **Repaired:** a worse price counted as a concession when only the hour moved |
| 31.3 | Done | `propose_deal`, `assistantAgentPurge.js` | t-race | **Repaired:** the four turns came back after 90 days |
| 32.1 | Done | the storage page | read | The deployed schema hasn’t been compared |
| 32.2 | Done | the storage page | t-race |  |
