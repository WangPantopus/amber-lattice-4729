# What the next parts need

**For:** the founder, and the sessions that build parts 3 to 6 of section 9 in [the build plan](./09-build-plan-first-part.md).
**Status:** written on December 24, 2026, from the code in `dev`, not from the documents. Nothing under "what comes next" is built. Where something couldn't be read from the code, it says "not known".

## 1. In one minute

| Part | What we can build now | What waits for you |
|---|---|---|
| **3. Ordering with a yes each time** | Most of it. Shops can already take pickup orders, and a link can open the checkout with the order filled in. The one real gap is that a customer can't ask for a refund. | Lunch that fits a calendar, walking minutes, printed cards |
| **4. Friends, cafés and links** | Telling a walking group about rain, asking friends without an account again after a change, and asking a café that is on Pantopus for a table. | A neighbor answering by link |
| **5. Trips and home while away** | "Home while you're away", for people who give their travel dates. | The trip itself: flights, hotel, meetings |
| **6. Regular orders** | Nothing that orders by itself. A reminder that opens your usual order, which you pay with your own tap, is possible. | Everything that charges a card without a tap |

**How many shops in production take orders is not known from here.** Ordering only shows something where a shop has switched it on.

## 2. What only you can decide

None of this holds up the parts we can build now.

| # | The question | What it would open | What I recommend |
|---|---|---|---|
| 1 | **May Pantopus see when someone is busy, from their calendar?** Not what the meeting is. No calendar is connected today, and the iPhone's permission text promises "It never reads your calendar". It needs new words there and on the privacy page. | "45 minutes free", "before your 1:00 meeting", "free until 9:45", lunch on busy days | Later, once people order. The phone would look at the calendar itself and never send it to us. The website couldn't do this. |
| 2 | **May we pay for walking times?** A routing service charges for each use. The price is not known here. | "6-minute walk", "back by 12:45" | No. "About 0.4 miles away" stays. |
| 3 | **What does a shop pay when Pantopus suggests its order?** Today a shop pays 2% or less, plus card costs, on its own customers. On the first order from a customer Pantopus brought, through search for example, it pays up to 15% with card costs included. An order that an outside AI assistant brings already counts as brought by Pantopus. There is no rule yet for our own suggestions. | Nothing new for the customer | If Pantopus picked the shop: up to 15% on that customer's first order, as with search. If the person named the shop: 2% or less plus card costs. Until you answer, always the lower one. |
| 4 | **May a suggestion charge a saved card in one tap?** That would be a second way to pay, beside the checkout. | "Order for $12.40" as one button | No. The button opens the checkout. |
| 5 | **Do we print and mail paper cards?** Pantopus cards are digital. The only thing a person can have printed today is a fixed invitation postcard to a neighbor. What a card would cost is not known here. | "Mail it for $4.00" | Not now. Offer the digital birthday card. |
| 6 | **May someone without an account answer a request by link?** It needs a new table for the link, its end and the answer, and words on the privacy page. "Send me a reminder" after a yes would also mean writing to someone who has no account. | The neighbor's link, its yes and its closed page | Later. First see whether people ask those they are connected to. |
| 7 | **Does a trip get its own place in the database?** It needs a new table. Plans last at most 8 hours, so a trip can't be one today. | A trip with a name, flights, a hotel and dinners | Later. Start with the travel dates people can already give. |
| 8 | **May Pantopus charge a card without a tap, and within which limits?** It needs new tables, spending rules, the person's agreement in exact words, and an independent check. | All of part 6 | Last, as planned. |
| 9 | **May people pause until a day they choose?** A small change to the database, no new table. Today Pause has no end, and stops everything at once, also the pickup reminders for people at home. | "Off until Monday". For the drawn coffee, together with 8. | Yes, when trips are built. |
| 10 | **Which switched-off features come on?** Guests answering plans without an account, pets and packages at home, crew days, and online booking are all built and off by default. What is on in production is not known from here. | A friend's link, "Sam has Biscuit", "New day for the gutter crew" | One at a time, each with its part. |

Settled, so not asked again: **a business that isn't on Pantopus is never contacted.** Its drawn page, "Maya is asking Alder Cup, through Pantopus", stays unbuilt.

## 3. Part 3: ordering with a yes each time, receipts and refunds

**What exists:** a shop on Pantopus can take pickup orders. The card is held when the order is sent and charged only when the shop accepts. If the shop says no, nothing is charged. If it doesn't answer in time, the order is canceled and nothing is charged: 15 minutes unless the shop chose 5 to 60, and longer for an order made for a later time. Some shops also let people pay at the counter. That money never passes through Pantopus.

| Drawn | What exists today | What comes next |
|---|---|---|
| **A good idea: "45 minutes free. Lunch?"**, and "Look for lunch on busy days?" | We can find dishes near someone, with the price, how far, and whether the shop is open. We don't know who is free, or where anyone works. | **Build** it for someone who asks for food, with "Show me something else". **Decision 1** for free time and busy days. |
| **Or just ask: "Lunch before my 1 o'clock"** | Ask Pantopus can't find or show an order today. | **Build:** it answers with one order, as a card. |
| **Buying something, "Order for $12.40"** | A link opens the checkout with the order already in it, on the web, iPhone and Android. The server gives the exact total first. | **Build,** with "Check out · $12.40". "On your Visa" can't be said before: the person picks the card in the checkout. |
| **"Ready at 12:15"**, "Leave at 12:09" | Before paying, only "about 15 minutes". A clock time comes when the shop accepts, or when the person picks a pickup time where the shop offers those. | **Build** with those words. **Decision 2** for when to leave. |
| **Sending your order, and "We'll tell you if they say yes or no"** | The order page already does this, with notifications. | Nothing to build. |
| **It didn't go through · The price changed · The card was declined · You're offline** | The checkout handles each one. A changed price is refused, never charged. | **Build** what the suggestion itself needs: a price that changed before the checkout opened, and a gray button without a connection. |
| **We don't know yet if lunch was ordered** | Doesn't happen to the person: the order says it is waiting for the shop, until the shop answers or the time is over. | Not needed. |
| **Nothing fits** | Built in Finding things. | Nothing to build. |
| **Want lunch to fit around your meetings?** | The page to connect a calendar says "coming soon", for everyone. | **Decision 1** |
| **A receipt** | The order's own page. The card's last four digits are stored but not shown. | **Build** the card line. |
| **Something was wrong → Ask for your $6.25 back? → Refund requested**, and "Just let them know" | **Not there.** A shop can refund, but a customer can't ask. They can only write a message or leave a review. | **Build** as a request on the order itself, with the four drawn reasons. The shop still sees only a first name. No new table. Only for orders paid by card, by someone with an account. |
| **"Your $6.25 is coming back"** | A shop's refund already tells the customer only after Stripe confirms it. | **Build** the words on the order. |
| **"Your coffee is ready"** | There. The order's card on the Lock Screen never shows what was ordered or what it cost. "Your first meeting is at 9:00" is **decision 1**. | Nothing to build. |
| **Gutter crew, new day** | Crew days do this: a new day at the same price, to approve or call off. For an ordinary booking the server lets a business suggest a new time, but nobody can answer it in any app today. | **Build** the answer. Not "See other days": a business suggests one. **Decision 10** for the switches. |
| **A birthday card for Mom, mailed for $4.00** | A digital birthday card, free by link. | **Decision 5** |

**Four things to know before building**

- **A shop can refund a card only until it is paid out:** 48 hours after the charge, or 48 hours after the pickup time for an order made ahead. After that, or once the bank is involved, only Pantopus support can. The screen has to say so.
- **Some shops accept every order by themselves.** Then there is no moment to cancel. The sheet should say it beforehand.
- **"Picked up" isn't always known.** An order nobody closes is marked picked up after a day. It looks the same as one the shop closed. A receipt may say "Picked up at 7:42" only when that is sure.
- **A refund can be confirmed and then sent back by the bank.** Pantopus doesn't notice that today, so "is coming back" would stay on the screen. It has to be repaired first.

## 4. Part 4: friends, cafés and links

**What exists:** plans with their own group chat, a rain check on walks, games and outdoor plans, and web pages where friends without an account can answer (switched off). Two drawn things were built in earlier parts: "2 friends want to join Saturday", and asking Sam to take the bins.

| Drawn | What exists today | What comes next |
|---|---|---|
| **Tell your walking group? Rain looks likely** | Pantopus watches the forecast during the last two days. If rain is likely, it offers the host a ready message for the chat and a drier time. Only for hosts who turned Suggestions on. It suggests no other place. | **Build** it as the drawn sheet: the exact words, who gets them, and what happens if you do nothing. The host picks the place. |
| **Saturday walk: "Checking the rain again Friday"** | Nothing shows these checks. Once Pantopus has said that rain is likely, it doesn't mention rain again. | **Build** the row on Taken care of, with what it really does. |
| **Sent to 5 of 6 people. It didn't go to Jordan.** | Everyone in the group chat gets the message, so nobody is missed there. Friends without an account aren't in the chat. | Not needed. **Build** the line that names the friends who aren't in the chat, so the host can tell them. |
| **A friend's link: "I'll be there", "Can't make it"** | Guests without an account can answer, and get one email about the first change. The page then says "Maya changed the place" but asks nothing. | **Build** the question on that page. Whoever doesn't open it again won't see it. **Decision 10** for the switch. |
| **Ask Alder Cup for a table?** | **Not there.** A person can ask a shop on Pantopus for a quote in a chat, not for a table. | **Build** a request with a time to answer by, and "Stop getting requests like this" on every one. No new table in the database. |
| **"Alder Cup sees your first name and group size"** | Not true in a chat, where a shop sees the person's name and photo. | **Build** the request apart from the chat, so the sentence is true. |
| **"They'd hold it until Friday at noon"**, "Offer another time", "The café is holding a table" | No business can say it is holding a table. | **Build** as the shop's answers, with the time it picked. "Held" appears only then. |
| **Mill Café can't hold your table → Tell them, or find another place first** | Nothing, since no table can be held. | **Build** with the row above: the shop takes its yes back, and the host decides whom to tell. |
| **The café's own Home, and its sheet** | It counts new orders, booking requests and private requests for a quote. | **Build** one more line for table requests. "Pantopus is taking care of 2 things" stays out: Pantopus does nothing by itself for a business. |
| **A neighbor's link · after a yes · opened too late** | A link can show a household task, but can't take an answer. | **Decision 6** |
| **A café that isn't on Pantopus** | Nothing sends it anything. | Never. |
| **Friday golf, under $60** | No source of tee times. | Not known whether one exists that we may use. |

## 5. Part 5: trips and home while away

**What exists:** in Mail a person can give the days they are away, and their own Pantopus letters wait until they're back. Nobody is told, and it doesn't stop the postal service.

| Drawn | What exists today | What comes next |
|---|---|---|
| **Denver, March 9 to 12: flight, meeting, dinner** | No trip, no flight and no hotel anywhere. Pantopus doesn't read bookings from mail or email. | **Decision 7** |
| **Home while you're away**, "Home is covered", and "Denver, Tuesday to Friday" among the days at home | The travel dates, pickup days, household tasks with a day and a person, and the person's own plans. | **Build** a page from these: what falls in those days, who has it, and what nobody has yet. It speaks of the household's list, and never says that the house is fine. |
| **Biscuit: Sam is feeding and walking** | Pets are a list, switched off for launch. Nobody can be given a pet. | **Build** as ordinary household tasks given to Sam, one for each day. Sam sees which days, as with any task. Showing the pet needs **decision 10**. |
| **Packages: Priya next door is picking up** | Packages are a list, switched off for launch. Nobody can be given one. | Someone who is connected can be asked in the chat, in the person's own words. By link: **decision 6**. |
| **Weekday coffee: off until Monday the 15th** | No coffee orders repeat, and "Pause" has no end date. | **Decisions 8 and 9** |
| **"We've told only Sam and Priya"** | Nobody is told anything today. | **Build:** it names only those asked through Pantopus. |
| **Away: "You're offline. This is from 8:02 AM"** | Built on all three. | Add the day when it isn't today. The iPhone and the web show only the time. |
| **Away: the place they're in, and "7:02 AM at home"** | Today always shows home for someone with a home. Finding things already works wherever they are, with one tap, and forgets the place. | **Build** the time at home. |
| **"You're free until 9:45. Then it's a 12-minute walk"** | Neither is known. | **Decisions 1 and 2** |

**One rule comes first here.** That a home is empty is the most sensitive thing on this page. Someone who is asked for help learns the job and its day. Never that the person is away, until when, or why they ask.

## 6. Part 6: regular orders without asking

**What exists:** "Order again" refills the bag. Nobody's card can be charged for a shop's order unless they are there and confirm it. Pause all, and the page about one thing with its controls, are built and switched off.

| Drawn | What exists today | What comes next |
|---|---|---|
| **"That's 4 mornings. Every weekday?"** | Orders are stored, but nothing looks for a habit. | **Decision 8** |
| **Order an oat cortado, on weekdays, never more than $7 a day.** Tap a word to change it; "Just today" or "Every weekday"; "Skip tomorrow" | Pantopus has two kinds of standing rules for this: weekly plans and pickup reminders. Neither may spend. | **Decision 8** |
| **We tell you at 7:00, skip by 7:25, ordered at 7:30** | Nothing. Shops that take later pickups offer times every 15, 30 or 60 minutes, so "7:42" would be 7:30 or 7:45. The drawn notice names the drink on a locked phone. Today's notices about orders never do. | **Decision 8** |
| **Not skipped yet · You can skip until the café accepts · Too late** | An order can be canceled until the shop accepts. The same rule fits. | With **decision 8** |
| **No coffee ordered: we couldn't tell you first** | Pantopus can see that no phone is set up for notifications. It can't be sure that a notification was seen. | With **decision 8** |
| **The café said no** | There today, for any order. | Nothing to build. |
| **Your coffee orders wait until the refund is settled** | Nothing repeats, so nothing waits. | With **decision 8** |

**A step in between that spends nothing:** at a time the person chose, Pantopus asks "Your usual?" and opens the checkout with the order filled in. They pay with their own tap. It needs no new table and no spending rule, and it would show whether people want more. Not planned yet: say so if you'd like it.

## 7. What gets a contract now

| Page | Holds | Leaves out |
|---|---|---|
| [**14, ordering**](./14-ordering-contract.md) | One suggested order, the way into the checkout, the receipt, asking for a refund | Calendars, walking minutes, one-tap paying, printed cards |
| [**15, friends and plans**](./15-friends-and-plans-contract.md) | Telling the group, the rain row, a friend's page after a change, a table at a café on Pantopus | Links that take a neighbor's answer, businesses not on Pantopus |
| [**16, home while away**](./16-home-while-away-contract.md) | Home while you're away, from the travel dates | The trip itself, a pause with an end date |

Part 6 gets none until decision 8.

## 8. Where it is in the code

For the sessions that build.

| What | Screen | Route | Table | Switch |
|---|---|---|---|---|
| Finding dishes | Search | `GET /api/businesses/items/search` | `BusinessCatalogItem` | none; each shop turns ordering on |
| The exact total | The bag on a business's page | `POST /api/businesses/:id/orders/preview` | writes nothing | as above |
| A filled-in checkout | `/b/:username?order=1&bag=1&prefill=…` | `encodePrefill` in `backend/mcp/handoff.js`. Not the finished link of `mcp/tools/buildOrderHandoff.js`: its `source=mcp_agent` charges the shop the higher rate. | none | none |
| An order and its page | `/app/orders/:id`, `pantopus://order/:id` | `/api/orders/*`, `services/businessCommerce/` | `BusinessOrder`, `BusinessOrderItem`, `Payment` | none |
| A shop's refund | The order in Business Mode | `POST /api/businesses/:id/orders/:orderId/refund` | `PaymentRefundRequest`, `Refund` | none |
| A customer's refund request | none | refused with `SUPPORT_REQUIRED` in `paymentRefundService.js` | none | none |
| Requests in a chat | Any chat | `POST /api/chat/items/act`, `services/chatItems/asks.js` | the message itself | none |
| Rain on a plan | A suggestion in Ask Pantopus | `services/ai/nudges/plans.js`, every 5 minutes | `Notification` | the person's Suggestions setting |
| Changing a plan | The plan | `PATCH /api/plans/:id` | `Plan`, `PlanRequest` | `plans` |
| Guests without an account | `/plans/:id?invite=…` | `PATCH /api/public/plans/:id/answers/mine` | `PlanInvite` | `plans_guest_answers`, off |
| A crew's new day | The dispatch page | `POST /api/dispatch/:id/approve` | `Dispatch` | `real_world_dispatch`, off |
| A booking's new time | none that answers | `POST /api/public/booking/:token/accept-reschedule` | `Booking` | `public_scheduling` |
| Travel dates | `/app/mailbox/travel` and both phones | `/api/mailbox/v2/p3/vacation/*` | `VacationHold` | `mailbox` |
| A household task given to someone | Home, Tasks | `/api/homes/:id/tasks` | `HomeTask` | none |
| Asking someone at home | Your week | `POST /api/ai/week/ask`, `services/homeAsks.js` | `AgentRequest` and the message | `your_week`, off |
| Pets and packages | Hidden | `/api/homes/:id/pets`, `/packages` | `HomePet`, `HomePackage` | `household_extras`, off by default |
| A read-only link | `/shared/:token` | `services/homeExternalShareService.js` | `HomeScopedGrant` | none |
| Connected calendars | "Coming soon" | `POST /api/scheduling/connected-calendars/connect` answers 501 | `ConnectedCalendar`, never written | `public_scheduling` |

**The six foundation tables aren't in the database.** They were added and taken out again on the same day, and nothing here uses them.
