# Ordering with a yes each time: one order to look at, and asking for your money back

**For:** the sessions that build part 3 of section 9 in [the build plan](./09-build-plan-first-part.md).
**Status:** agreed on December 24, 2026, with the defaults of section 16. The server is built, behind switches that are off everywhere. [What the next parts need](./13-what-the-next-parts-need.md) says what was left out and why.
**The screens:** buy, ask, sending, refused, price, declined, offline-order, receipt, wrong, refund, refund-requested, refund-confirmed and book in the drawings (08), under sections 5, 7 and 14 of 07.

## Changes

Anything that changes after this page is agreed is listed here with its date and reason. Fields are added, not renamed.

- **December 25, after the last check of the phones:**
  - **`order_instead` comes only when there is no idea** (4.4). Beside a shop's card stands "Order from them" instead, and only when that shop takes the order ([contract 11](./11-finding-things-contract.md), 4.3).
  - **A new time for a booking:** "Now it's Friday, January 1 at 10:05 AM" (section 9), not "It was": nothing has moved before the answer.
  - **To the shop too: "Pantopus has to look at it, so don't refund it again."** Nobody is repaying it yet at that moment. Live, without a switch.
- **December 25, after a shop's refund went out twice in the phones' check:** the refusal `REFUND_STATE_CHANGED` says who refunded meanwhile, and how much, in `refunded_since` (section 8). And it says plainly which figure an app sends: the one from the moment the sheet opened.
- **December 24, after the fresh check of the phones: the order to look at says less** (4.2). It had ten lines, the price twice, and two sentences about paying that seemed to say different things. No new field:
  - **The price stands once, on the button.** An app no longer draws `total_text` as a line of its own.
  - **`answer_line`** says when they are charged and how long the shop has. **`pay_line` and `cancel_line` are always `null` here.** What can be canceled is on the checkout, which keeps its own `cancel_line` (section 5).
  - **"Choose · from $6.25"** in place of "Choose and check out", so that this button has its price too.
- **December 24, before building it, with the sessions that build the website:**
  - **A way in from Finding things** (4.4). Outside Ask Pantopus nothing led to an order.
  - **`asked`** (4.2): what was looked for goes back with the answer, so "Show me something else" doesn't forget what the person avoids.
  - **"Choose and check out" has a link of its own** (4.2): a dish that needs a choice can't be in a filled bag.
  - **`cancel_line` stays** for the whole checkout, also when the bag is changed (section 5).
  - **Only places the checkout itself offers** are suggested (4.3).
  - **A dish that was taken off the menu** has no name any more: "That isn't available any more" (section 5).
- **December 24, while building sections 6 to 9.** Fields that say what the page only described:
  - **Every button is in `actions`, with its kind** (7.3, section 8): `ask_refund`, `tell_shop`, `take_back_refund`, `write_to_pantopus` for the customer, `refund` and `decline_refund` for the shop, and the two of a booking's new time. "Write to Pantopus" carries `about`, the words for the form: "Order P-1042".
  - **`refund_ask` is missing** when nobody asked anything about an order, and for someone who may not refund. It is `null` after a request was taken back.
  - **`refund_note`** on `refund_ask`: "A full refund cancels this order.", or `null`.
  - **Business Home** reads `refund_asks` from the dashboard: `{ "count", "line", "order_id" }`. It is missing while nobody waits.
  - **Two weeks after a refund** the title says "Your $6.25 was refunded" instead of "is coming back".
  - **Each answer to a new time** carries `booking`, as My bookings shows it, also when it refuses. If the time was taken, the business is told too, and the suggestion is gone.
  - **A request the shop can't answer any more**, because the customer's bank has the payment, or it was paid out after all, went to `support`. Since the check it is `cant_refund`.
  - **Only the person who ordered, signed in, gets these fields.** A receipt link from before the order was saved to an account doesn't.
  - **With the switch off**, nothing is left on an order once its request was taken back.
- **December 24, while building sections 4 and 5:**
  - **`by` is an hour and minutes** where the person is, "12:30" (4.1).
  - **Wanted for much later** (4.3): when it would be ready long before `by`, a pickup time close to `by` is suggested, where the shop offers them. The link then carries `pickup_at`, which the shop's page reads already. Not for a dish that needs a choice first: its link can't carry a pickup time, so it is for now.
  - **`by_line`** in `order`: "We can't tell how long the way takes.", or `null`.
  - **`avoid` knows families:** "shellfish" leaves out what mentions shrimp or crab, "dairy" what mentions milk or cheese. It only ever leaves out more.
  - **A shop about to close** isn't suggested: it must still be able to accept and make it.
  - **`look`** is `food`, or `shop` for something that isn't food. `care_line` is `null` then, unless they named something they avoid. A grocery counts as food.
  - **`by` after midnight,** said in the evening, is tonight's: "00:00" at 6 PM.
  - **Three are priced at a time** (4.3), until one can really be ordered. A shop that can't take this person's order at all doesn't hide the next one.
  - **`answer_line` for a later pickup** has the time the shop really gets: "They answer within 40 minutes.", or "They answer by 11:30 PM." from an hour on.
  - **When the time is up before every shop near them was looked at,** the answer is `503` ("We couldn't look just now"), never "nothing".
  - **A pickup time that ends within ten minutes of being shown** isn't suggested.

- **December 24, after the check of ordering: what is said about a refund, and never paying twice.** Everything is added; an app that knows none of it keeps working.
  - **One truth about a refund the bank sent back** (section 6.1, new). With the switch on or off, for a guest too: `refund`, `payment_state`, `payment_state_text`, `refunded_text`, `refunded_cents` and `decline_reason` of the customer's order, and its receipt, say what reached the person. The shop's order gets `returned_note`.
  - **Two new states** (7.2): `cant_refund`, when a request was open and the shop can't refund it any more, instead of `support`; and `settled`.
  - **`agreed` names the amount** from the first moment (7.2).
  - **A refund that starts from a request names it** (section 8): `ask_id` on the button, sent back with the refund. When the request is gone the answer is `409 ASK_GONE` with `confirm`, the question to ask first.
  - **Open screens hear it:** the shop's (`business:order:updated`) and the customer's (`order:status`), when a request comes, changes or goes, and when a refund is confirmed, sent back, repaid or settled. The app then reads the order again.
  - **For the team at Pantopus:** a list of the refunds that came back, and "settled another way" (section 8.1).

- **December 24, after the check of ordering: suggestions and words.** No new field but two, on the reason `wrong_amount`.
  - **What somebody avoids** (4.3) is found however it is written ("shell fish", "shell-fish"), and in the dishes it is usually part of: sushi for fish, paella for shellfish, mac and cheese for gluten. `care_line` says what was left out (4.2).
  - **A shop that hides its address** is suggested only when it wrote how to pick up (4.3).
  - **`order_instead` leads to an order** (4.4): it is priced for this person first, as the order itself is.
  - **"I was charged the wrong amount" asks one more thing** (7.1): `question` and `answer_starts`. Words of their own are allowed, not needed.
  - **Before a request is taken back** (7.2, one more fact) it says whether they could ask again.
  - **Today says what happens to a booking without an answer** (section 10).
  - **The orders behind "6 refunds asked for"** (section 8): a filter of the shop's list, its count, and `order_id` on Business Home only when there is one.

---

## 1. What we can do today, and what we can't

Read from the code in `dev` on December 24, 2026.

**How often there would be something to order is not known.** It depends on how many shops have turned ordering on, and production can't be seen from here. This counts them, and changes nothing:

```sql
select count(*) from "BusinessProfile"
where is_published and commerce_settings->>'ordering_enabled' = 'true';
```

### What there is

| What | How it works today | Use it? |
|---|---|---|
| **Finding a dish** | A search by words near a point: price, distance, open now, in stock, can be ordered | **Yes** |
| **The exact total** | The server prices a bag before any order exists: tax included, no fee added, and why it can't be ordered if it can't | **Yes.** Every price we show comes from it. |
| **A filled-in checkout** | A link opens the shop's page with the bag filled, on the web, iPhone and Android | **Yes.** It is the only way from a suggestion to a payment. |
| **Paying** | The card is held when the order is sent, and charged only when the shop accepts. Many shops also take payment at pickup, up to a limit they set, and some take only that. That money never passes through Pantopus. | **As it is** |
| **The shop's answer** | 15 minutes unless the shop set 5 to 60, and longer for an order made ahead. Then the order ends and the card is let go. | **As it is** |
| **The order's page, notices and Lock Screen card** | Sent, accepted, being prepared, ready, picked up, declined, no answer | **As they are** |
| **A refund by the shop** | All or part, until the shop is paid out: 48 hours after the charge, or after the pickup time for an order made ahead. Not once the bank is involved. The customer is told when Stripe has confirmed it. | **Yes** |
| **A refund asked for by the customer** | **Not there** | Sections 7 and 8 |

### What is drawn and has no source

| Drawn | Why not | Instead |
|---|---|---|
| "45 minutes free. Lunch?" on Today | No calendar is connected | No order leads Today. It comes when the person asks. |
| "6-minute walk from work" | No walking times, and no workplace | "About 0.4 miles from home", in a straight line |
| "Ready at 12:15" | Before the shop accepts there is only its usual time | "About 15 minutes once they accept". Or the pickup time the person chose. |
| "Back by 12:45, before your 1:00 meeting" | Needs both of the above | Nothing. Asked for a time, we say what we can't tell (section 4.3). |
| "$12.40 on your Visa" | The card is chosen in the checkout | "$12.40 with tax" |
| "Order for $12.40" | One tap can't pay | "Check out · $12.40" |
| "We don't know yet if lunch was ordered" | The order says it waits for the shop, until the shop answers or the time is over | The order page's "Waiting for Pier Kitchen to accept" |
| "$145, free to cancel until Sunday" and "The offer ends Thursday" | A suggested new time has no end | Section 9 |
| Mailing a printed card for $4.00 | Pantopus prints no cards | Not in this part |

---

## 2. The rules

1. **Pantopus prepares, the person pays.** Nothing here places an order, holds a card or charges one. Only the checkout that exists today does that, after the person's own tap in it.
2. **One order, never a list.** "Show me something else" asks for the next.
3. **Every price is the server's, a moment old.** If it changed, the person sees both numbers before paying.
4. **Three times are never mixed up:** until when they can cancel, when the shop answers, when it is ready. Never a bare "at 12:15" beside an order.
5. **Pantopus can't check ingredients, and says so on every order of food.** It never says a dish is free of something. If the person named something they avoid, a dish that mentions it is left out, and the note stays.
6. **A choice stays theirs.** Something that needs a choice, such as a size or a kind of milk, is never chosen for them.
7. **Money never changes the order of suggestions.** Not the shop's fee, not a discount.
8. **"Refund requested" until Stripe has confirmed it. Then "is coming back".** The shop's yes is not the money.
9. **The shop sees what it sees on an order today:** the first name, whether they have a verified home, and how many times they ordered there before. Never a last name, a handle, a photo, or why Pantopus suggested it.
10. **A business that isn't on Pantopus is never contacted.** It is never suggested for an order either.

---

## 3. The switches

Three rows in `FeatureFlag`, all off everywhere, so that each can come on without the others:

| Switch | What it opens | Off means |
|---|---|---|
| `suggest_orders` | Sections 4 and 5. Needs `finding_things` on too. | `want: "order"` answers `404 ORDERS_OFF`, Ask Pantopus has no such tool, and the checkout is as today |
| `order_help` | Sections 6 to 8 | An order has none of the new fields, unless a request on it is still open |
| `booking_new_time` | Section 9. Needs `public_scheduling` too. | A booking has no `new_time` |

**A switch asks for the customer, never for the shop.** While `order_help` is on for a few chosen people, any shop they order from can see and answer their requests.

**Off stops only what is new.** A request that is open stays visible to both sides, can be answered and taken back, and ends on time. How it ended can be read for a day.

**Pause all changes nothing here.** Pantopus does none of this by itself.

---

## 4. One order to look at

### 4.1 Asking for it

`POST /api/ideas`, as in [Finding things](./11-finding-things-contract.md), with one more `want` and four more fields. The place, "Where are you?", the limits and what is forgotten are the same. **Signed in only;** otherwise `sign_in`.

| In the body | Needed | What it is |
|---|---|---|
| `want` | yes | `order` |
| `words` | no | What to look for, up to 80 letters: "soup". Without it: something to eat. |
| `by` | no | A time today by which they want to have it, where they are: "12:30" |
| `most_cents` | no | The most it may cost, with tax |
| `avoid` | no | Up to five words to leave out: "shellfish" |

**From Ask Pantopus:** a new read tool, `find_order`, takes the same fields. The model turns the person's words into them and passes the answer on. It never picks the dish, the shop or the price. Apps that list `order` in `cards` get a card; the others get the same facts in a sentence, with the shop's page as the link.

### 4.2 The answer

The answer of Finding things, with two additions.

**`asked`,** in every answer to `want: "order"`: `{ "words", "by", "most_cents", "avoid" }`, exactly as they were used, or `null` when there were none. The app sends them back unchanged with "Show me something else".

**`idea`** has `kind: "order"` and one more field, `order`:

| Field | Example |
|---|---|
| `business` | `{ "id", "name": "Pier Kitchen", "username" }` |
| `location` | `{ "id", "name", "address" }`. The shop's place this order is for. Its name and address are shown when the business has more than one. **Some shops are somebody's home and hide their address.** So this and the distance are made only from what the business shows to everyone (`toPublicBusinessLocation`), and `address` is `null` where it is hidden. |
| `items` | `[{ "name": "Ginger bowl", "quantity": 1 }]` |
| `total_cents`, `total_text` | `1240`, "$12.40". The button has the price already: don't draw it a second time. |
| `total_note` | "With tax. You can add a tip on the next page." Without the first part when the shop adds no tax, without the second when it is paid at pickup. For a dish that needs a choice: "You can add a tip before you pay." `null` when neither is so. |
| `ready_line` | "About 15 minutes once they accept" · "Pickup 12:15 to 12:30 PM" |
| `care_line` | "We can't check ingredients. Ask Pier Kitchen about allergies." Always there for food. With something in `avoid`: "We left out dishes whose menu mentions fish or nuts. We can't check ingredients. Ask Pier Kitchen." It says what was done, never that a dish is safe. **It is always there** when a dish is suggested after somebody named something they avoid. In Ask Pantopus, without a card, the server adds the line itself when the answer leaves it out. |
| `nothing_line` | "If you do nothing, nothing is ordered." |
| `by_line` | "We can't tell how long the way takes." when there was a `by`, else `null` |

and one line that depends on how it is paid:

| | `answer_line` |
|---|---|
| **By card** | "You're charged only if they say yes. They have 15 minutes to answer." |
| **By card, at a shop that accepts by itself** | "You're charged when you order. Pier Kitchen accepts card orders right away." |
| **At pickup, where cards aren't taken** | "You pay at pickup. They have 15 minutes to answer." |
| **For a chosen pickup time** | as above, with "They have until 10:30 AM to answer." |

`pay_line` and `cancel_line` are still there, and always `null`.

**The sheet, from top to bottom:** `title`, `line` ("Pier Kitchen, about 0.4 miles from home"), then in this order `ready_line` (with `by_line`), `answer_line`, the shop's place from `location`, `care_line`, and last and small `total_note`. Then the buttons, and `nothing_line`. `hide_after` is 15 minutes, or earlier when the shop closes. After that the price and the times aren't true any more.

**Buttons**

| `kind` | Label | What the app does |
|---|---|---|
| `checkout` | "Check out · $12.40" (filled) | Opens `link` with its own router: the shop's page with the bag filled (section 5). `/b/x?order=1&bag=1&prefill=…&location=…&seen=1240&source=assistant` |
| `choose` | "Choose · from $6.25" (filled) | For a dish that needs a choice first. `total_text` then says "From $6.25", and the link opens that dish: `/b/x?order=1&item=<its id>&location=…&source=assistant`. No `bag`, no `prefill`, and no `seen`: a "From" price would always look changed. |
| | "Show me something else" | The same request with one more id in `shown`. As `another` in Finding things. |

### 4.3 What may be suggested

1. **The shop:** has a page, takes orders, isn't paused, and its hours say it is open now, and long enough to accept and make it. A shop without hours isn't suggested. **On a holiday,** only one that set its hours for that day, as in Finding things. Not one the person blocked or that blocked them, and not their own.
2. **One place of the shop:** the nearest one that sells it, **among those the checkout offers for pickup:** the ones with an address the shop shows and that are nobody's home, or its main one when there is none of these. One whose address is hidden only when the shop wrote how to pick up: otherwise nobody would learn where to go. The address itself is never named. Distance, hours, time zone and checkout are all that place's.
3. **The dish:** can be ordered there, is in stock, has one price, and mentions nothing in `avoid`, nor anything of its family. The families follow published lists of allergens and the dishes they are found in (`services/ideas/avoid.js` names them). "Vegan", "vegetarian" and the like stand for what they leave out. The part of the menu a dish is in counts too.
4. **Priced for this person** by the checkout's own rules. If the checkout would refuse it for any reason, it isn't suggested.
5. **Which one:** how well it fits the words, by the search that exists. Without words, whatever the shops nearby sell to eat, which is a new read. Then under 0.75 miles, under 3, under 10. Then the shop's own order of its menu, changing from day to day. Three are priced at a time, until one can be ordered or the time is up.
6. **With `by`:** only if the shop's time to answer and its time to prepare both fit, with ten minutes to spare. When it would be ready more than 45 minutes before `by`, the last pickup time that ends before `by`, where the shop offers them. The answer adds: "We can't tell how long the way takes."

**`by` has passed already:** "That time has passed today" · "Try a later one."

**Nothing fits:** "Nothing we can order for you nearby" · "No shop near you takes orders on Pantopus for that right now." with "Change my ask", and a place to eat from Finding things as `nearest`. In most towns this will be the usual answer at first, so it has to be good.

### 4.4 The way in from Finding things

An answer to `want: "eat"` **with `state: "nothing"`** gets one more action in its own `actions`, beside those for the message:

`{ "kind": "order_instead", "label": "Order something to pick up", "style": "plain" }`

- **Only with `suggest_orders` on, for someone signed in, and when a shop close by could really be suggested to this person right now** by all of 4.3, priced as the order itself is.
- **It hardly slows the answer.** Where no shop nearby takes orders, not at all. Else "nothing" waits 2.5 seconds at most, and a shop's card 0.7 seconds for its own "Order from them". When the look for a shop is late or fails, the action isn't there.
- **The app** shows it as one quiet button under the message, and sends `want: "order"` for the same place. Apps leave out an action they don't know.
- Not on Today, not on Around you, and not among the first visit's four choices.

---

## 5. The checkout

It stays as it is. Five additions, on the web, iPhone and Android, **only for a link that carries `source=assistant`:**

| When | What the person sees | How |
|---|---|---|
| **The bag already has something in it** | "Replace your bag?" · "You have 2 things from Pier Kitchen in it." · "Replace" · "Keep mine" | The app asks. Today a link replaces the bag without a word. |
| **Something in the link can't be ordered now** | "The ginger bowl isn't available any more." when it is sold out · "That isn't available any more." when it is no longer on the menu, so its name can't be read. With the menu. | On all three. Today the iPhone says nothing. |
| **The shop has several places** | The one the suggestion was for | The link carries `location`. The app sends it as `location_id`, which the server knows already. |
| **The price changed since we showed it** | "Your ginger bowl is $13.90 now" · "It was $12.40 when we found it." | The link carries `seen=1240`. The app sends it as `seen_total_cents` with `POST …/orders/preview`, until the person changes the bag. The server compares the things and their tax, without tip, coupon or reward. The answer gets `changed: { title, line }` or `null`. |
| **The shop accepts by itself** | "Pier Kitchen accepts card orders right away, so you can't cancel after you pay." | The app sends `way_in: "assistant"` with the preview and with the order, for as long as the bag came from here. The preview's answer then always gets `cancel_line`. It changes with the way of paying. |

Everything else is there: a closed shop, something sold out, a card that was declined, a total that changed while paying (refused, never charged), a lost connection (the same order again, never a second one).

**Offline:** the sheet stays, its button is gray: "You're offline, so you can't order right now." Nothing waits to be sent later.

**`source=assistant` is a new mark.** The app sends it as `way_in: "assistant"`. The visit to the shop's page is still counted as a direct link. The server keeps the mark with the order, and **counts the person as the shop's own customer, the lower fee,** until question 1 is answered. Don't reuse the link that `build_order_handoff` makes for outside assistants: its mark, `mcp_agent`, charges the shop the higher one. Only `encodePrefill` is shared.

---

## 6. After paying

The order's page and its notices, as today: "Waiting for Pier Kitchen to accept", "Accepted. Ready around 12:15", "Ready for pickup".

**Two lines are added to the order** (`GET /api/orders/{id}` and the list):

| Field | Words | Notes |
|---|---|---|
| `paid_with` | "Paid with Visa ending 4242" | Only once the card was charged. `null` when it isn't known. |
| `receipt_line` | "Picked up at 7:42 AM · $6.25" | Only when that is sure. The server closes an order nobody closed a day after it was accepted, or after its pickup time, and nothing on the order says who did. So one closed that late says "Not marked as picked up · $6.25". |

One-time orders stay in Orders, bookings & rewards. They aren't in Taken care of: the person placed them.

---

### 6.1 A refund the bank sent back

Rare: Stripe confirms a refund, and up to 30 days later the customer's bank returns it. The money is then with Pantopus, not with the shop and not with the customer. The team repays it by hand.

**The customer's order** gets `refund` when that happened, and only then:

```json
"refund": {
  "lines": [
    { "key": "refunded", "label": "Refunded", "cents": 940, "text": "$9.40" },
    { "key": "sent_back", "label": "Sent back by your bank", "cents": 300, "text": "$3.00" }
  ],
  "note": "Your bank sent $3.00 back, and Pantopus has to look at it."
}
```

| `key` | What is true of that amount |
|---|---|
| `refunded` | It reached the person, or is on its way to them |
| `again` | "Being refunded again": the team repaid it, and Stripe hasn't confirmed it |
| `sent_back` | Nobody has repaid it yet |
| `settled` | "Settled another way" |

A line without an amount is left out. `note` is `null` when nothing is left to say.

- **Show the lines instead of the one "Refunded" line** where the order has a receipt. An app that doesn't know `refund` finds the same in the fields it has: `refunded_text` is only what reached them, `payment_state_text` is "Your bank sent the refund back", "Being refunded again" or "Settled another way" when nothing did, and a canceled order's `decline_reason` says it after "Refunded". **What an app adds by itself can be wrong then:** with `payment_state: "paid"` on a canceled order, Android says that nothing was charged, and the iPhone that the payment is being sent back. With `refund` there, leave that sentence out and show `refund.note` or the lines.
- **The shop's order** keeps what the shop gave back, with "(sent back by the bank)" behind it in `refunded_text`. `returned_note`, for people who may refund or see the money: "The bank sent back $3.00 of Maya's refund. Pantopus has to look at it, so don't refund it again." **Show it on the order and at the top of the refund sheet.** It stays once it was repaid, in other words.
- **Never twice:** a refund made by hand at Stripe counts as the repayment until all of it is made good, in one or in parts, and isn't taken from the shop a second time. One that is larger than what is still owed counts wholly as a refund of its own, which the shop bears. The team hears at once of such a one, when the shop refunds the same payment again, when a repayment fails, when a dispute changes what to do, and when something may have been paid twice.
- **More was refunded at Stripe than the payment has left:** the shop can't refund the rest. `409 REFUND_NEEDS_PANTOPUS`, with a sentence.
- **Everywhere else that is paid through Pantopus** says the same since December 24: an invoice, a request in a chat, a pay link, the bill in Mail, a booking, a package, a quote's deposit, a spot or a check at a plan, the list of payments, a task's payment and its refunds, paid help, "Orders & receipts" and Ask Pantopus. Each has **`refund_note`**, a sentence or nothing: "Your bank sent $3.00 back, and Pantopus has to look at it." **Show it under the amount.** Their statuses and the numbers that decisions use stay as they are, so an app that writes "Refunded" from a status shows the note beside it.
- **When a lost dispute already paid it,** nothing more is owed: that part is "settled another way".
- **Not covered:** the yearly total under Payments, and the small status on a task's card.

---

## 7. "Something was wrong"

A button on the order's page, once the shop has accepted the order. `help` on the order says what is possible. It is `null` with the switch off, before the shop accepts, and for someone who ordered without an account.

| Field | What it is |
|---|---|
| `state` | See 7.2 |
| `title`, `line`, `facts` | The words for that state |
| `reasons` | The choices: `{ "key", "label", "words" }[]`, and for some `question` and `answer_starts` (7.1). Empty when there is nothing left to send. `words` is `null` for the person's own. |
| `ask` | With `can_ask`: `{ "title": "Ask for your $6.25 back?", "line": "Mill Café decides", "seen_by": "Only Mill Café sees this", "after": "We'll tell you when they answer" }`. Before pickup the `line` is "Mill Café decides. If they agree, your order is canceled." |
| `told_line` | "Mill Café has your note" once one was sent, or `null` |
| `answer_by` | time or `null` |
| `actions` | Buttons |

### 7.1 Asking

| `key` | The choice | What the shop reads |
|---|---|---|
| `not_ready` | It wasn't ready | "My order wasn't ready at the pickup time." |
| `wrong_item` | It wasn't what I ordered | "It wasn't what I ordered." |
| `wrong_amount` | I was charged the wrong amount | "I was charged the wrong amount." With words of their own: "I was charged the wrong amount. It should have been: $4.50" |
| `other` | Something else | The person's own words, up to 200 letters |

A reason with a `question` ("What should it have been?") opens a field under it, up to 200 letters. It may stay empty. What is typed goes along as `words`, and the shop reads it behind `answer_starts` ("It should have been:").

The exact words are on the screen before anything goes. Then two buttons:

- **"Ask for a refund":** `POST /api/orders/{id}/help` with `{ "reason", "words", "ask": true }`
- **"Just let them know":** the same with `"ask": false`. The shop is told, once for each order. Nothing is asked and nothing waits. The person can still ask for a refund afterwards.

The answer is the whole order. "Take it back" is `DELETE /api/orders/{id}/help`, until the shop has answered. After that they can ask once more.

### 7.2 How it stands

**The money is read first, then the request.** So the words are right whoever made the refund: the shop on the order, on its Money page, by canceling, or Pantopus support.

| `state` | What is true | Title | Line and facts |
|---|---|---|---|
| `coming_back` | Stripe has confirmed all of it | **"Your $6.25 is coming back"** | "Going back to your Visa ending 4242" · "A bank can take a few days to show it" · "You don't need to do anything." |
| `part_back` | Stripe has confirmed a part | "$3.00 of your $6.25 is coming back" | The same. Button: "Write to Pantopus" |
| `on_gift_card` | It was paid with a gift card, and is back on it | "Your $6.25 is back on your gift card" | "Gift card ending 7731" |
| `sent_back` | Stripe confirmed it, and the bank returned it later | "Your bank sent $3.00 back" | "Pantopus has to look at it." · "$9.40 of your $12.40 is coming back", if some did. Button: "Write to Pantopus" |
| `settled` | All that came back was settled another way | "$3.00 was settled another way" | "Your bank had sent the refund back, and Pantopus looked at it." Button: "Write to Pantopus" |
| `agreed` | A refund was made. Stripe hasn't confirmed it. | **"Refund requested"** | "Mill Café agreed to $1.00 of $6.25. We're waiting for the payment to be confirmed." With all of it: "agreed to $6.25". Without a request: "is refunding". |
| `asked` | Waiting for the shop | **"Refund requested"** | "Waiting for Mill Café to answer" · "$6.25, not refunded yet" · "They can answer until Saturday at 6:45 AM" · "If you take it back, you can ask once more", or "… you can't ask again". While the shop refunds it: "Mill Café is refunding it right now", or "… $1.00 of it right now", without "Take it back". If that comes to nothing, it waits again by itself after five minutes at most. |
| `said_no` | The shop said no | "Mill Café said no" | Their words, if any. Button: "Write to Pantopus" |
| `no_answer` | The time ran out | "Mill Café didn't answer in time" | "Pantopus can look at it." Button: "Write to Pantopus" |
| `cant_refund` | It was asked for, and then the shop was paid out | "Mill Café can't refund this any more" | "Pantopus can look at it." Button: "Write to Pantopus" |
| `cant_refund` | It was asked for, and then the bank got the payment | "Your bank is looking at this payment" | "So Mill Café can't refund it now." Button: "Write to Pantopus" |
| `can_ask` | None of the above, and the shop can still refund for at least 3 hours | | The choices, both buttons |
| `support` | Paid by card, and the shop can't refund it any more, or only for less than 3 hours | | The choices, with "Just let them know" and "Write to Pantopus" |
| `tell_only` | Paid at pickup, or not paid | | The choices, with "Just let them know" only: "This order wasn't paid through Pantopus, so ask Mill Café about the money." |

- **The time to answer is a real limit.** A shop can refund a card only until it is paid out. So a request ends an hour before that, and the screen says when. If the shop refunds in that last hour after all, the money is read first and the state is `agreed`.
- **Paid wholly with a gift card:** there is no payout and nothing for Stripe to confirm. The shop has seven days to answer, and its yes is `on_gift_card` at once. Paid partly with one: the two amounts are named apart.
- **A refund that fails at Stripe at once** goes back to `asked`, or to `no_answer` when the time is over. The shop is told, and can try again.
- **A refund that is confirmed and then sent back by the bank** is noticed since December 24, by a repair of its own. The team repays it by hand, and then the state goes on to `coming_back`. See 6.1.
- **`cant_refund` ends the request**, and the person gets the notice they were promised, once. Their Today says it for a day.
- **"Write to Pantopus"** opens the app's own feedback form with the order's number in it. Nothing is sent before the person sends it. That form is an email to the team.

### 7.3 The buttons

| `kind` | Label | What the app does |
|---|---|---|
| `ask_refund` | "Ask for a refund" | Sends the choice with `"ask": true` |
| `tell_shop` | "Just let them know" | Sends it with `"ask": false`. Gone once a note was sent. |
| `take_back_refund` | "Take it back" | `DELETE …/help`. `id` is the order. |
| `write_to_pantopus` | "Write to Pantopus" | Opens the feedback form with `about` in it: "Order P-1042" |

### 7.4 When it can't be done

Every answer that refuses carries the order as it stands, so the app shows that. Except `404`, `429`, and when the order can't be read.

| Status | Code | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | No reason, or "Something else" without words |
| 404 | | Not their order, or the switch is off |
| 409 | `CANT_ASK_NOW` | The state isn't `can_ask` any more |
| 409 | `ALREADY_ASKED` | From another phone. The same request again is answered as the first was. |
| 409 | `ALREADY_ANSWERED` | "Take it back" after the shop answered, after the time ran out, or while the shop is refunding it |
| 429 | `RATE_LIMITED` | |
| 503 | `HELP_UNAVAILABLE`, or `UNAVAILABLE` when the order can't be read | The sentence in `error`: "That didn't send. Try again." |

---

## 8. The shop's side

In Business Mode, on the order and in its list. Only for people on the team who may refund.

**The order gets** `refund_ask`: `{ "id", "state", "title": "Maya asks for $6.25 back", "words", "line": "Answer by Saturday at 6:45 AM", "note_only": false, "refund_note", "actions" }`. It is missing or `null` when there is nothing to show.

| `state` | What it says |
|---|---|
| `asked` | As above, with both buttons |
| `agreed` | "Your refund of $1.00 is going through." No buttons. |
| `cant_refund` | "Their bank is looking at this payment, so you can't refund it now." or, after the bank decided, "Their bank looked at this payment, so only Pantopus can refund it now.", or "This order was paid out, so you can't refund it here any more. Pantopus can." No buttons. |
| `said_no` | "You said no to a refund" · "You wrote: …" |
| `no_answer` | "Maya asked for $6.25 back" · "It wasn't answered in time." |
| `told` | "A note from Maya", with `note_only: true` |

| Button | What it sends |
|---|---|
| **"Refund $6.25"** (`refund`, with `amount_cents` and `ask_id`) | The refund the shop has today, `POST …/orders/{id}/refund`, in its own sheet, **with `ask_id` in the body** as the button gave it. Any part may be given instead. Before pickup the sheet says: "A full refund cancels this order." |
| **"We can't refund this"** (`decline_refund`) | `POST /api/businesses/{business}/orders/{id}/refund-ask/decline`, with an optional `note` of up to 200 letters. The customer sees it. |

- **Two of the team at once:** a refund wins over a no. A no after a refund was made, or after the request ended, answers `409 ALREADY_ANSWERED` with the order. Each step is one write that holds only if nothing changed since.
- **A refund with `ask_id`** goes through only while exactly that request is open. From then on the customer can't take it back. Without `ask_id` it is the shop's own refund, as today.
- **Doing nothing:** the request ends at its time, and the customer is told.
- **A note without a request** has `note_only: true` and no buttons.
- **Business Home** gets one more line: "1 refund asked for" (`refund_asks` on the dashboard: `{ "count", "line", "order_id" }`). `order_id` only when `count` is 1, else `null`: then the line opens the orders below.
- **On Today,** several of them open `pantopus://businesses/{business}/orders?status=refund_asks`, the same list: the orders whose refund was asked for. An app that doesn't know the filter opens the usual list of orders, as the iPhone and Android do today. In `opens` it is `business_orders`, like the link without it.
- **"Refunds asked for":** `GET /api/businesses/{business}/orders?status=refund_asks` answers the orders whose request waits, the first to end first, up to 100 and all at once. `counts.refund_asks` is beside the other counts in every list. For people who may not refund: `403`, and no such count.
- The team is told once when it comes, and once more a day before it ends, unless it came less than two hours before that. When its refund fails, it is told that too.

| Status | Code | What the app does |
|---|---|---|
| 409 | `ASK_GONE` | Shows `confirm`: `{ "title": "Maya took this back. Refund anyway?", "line": "A full refund cancels this order.", "yes": "Refund anyway", "no": "Don't refund" }`. `line` may be `null`. "Refund anyway" sends the refund again **without `ask_id`** and with a new `client_request_id`. The title also says "You already said no to this." or "The time to answer this is over." |
| 409 | `REFUND_IN_PROGRESS` | Shows the sentence: "Somebody on your team is refunding this right now. Look again in a moment." |
| 409 | `ALREADY_ANSWERED` | Shows the sentence: "This was already answered with a refund. …" |
| 409 | `CANT_REFUND` | Shows the sentence, as in `cant_refund` above. No question: refunding it anyway would be refused as well. |

Only an answer with `confirm` asks something; every other refusal is a sentence to show. Each carries `order` as it stands. The same refund sent again with its own `client_request_id` answers as the first time, never a second refund.

**Never on top of a refund they haven't seen.** Every refund of an order, with or without `ask_id`, may carry `expected_refunded_cents`: the order's `refunded_cents` as the page showed it, a gift card's part included. Everyone who may refund gets that figure. Where an order comes without it, as in a live message to the open screens, leave the field out: missing isn't 0. When something else was refunded since, nothing goes back and it answers `409 REFUND_STATE_CHANGED` with a sentence and `order`: show both, drop the kept refund, and start anew with a new `client_request_id`. **`expected_refunded_cents` is the figure from the moment the sheet opened,** never the one of the order as it was brought up to date behind it. The refusal may have `refunded_since`: `{ "cents": 200, "text": "$2.00", "by": "Ben", "line": "Ben refunded $2.00 a moment ago." }`. `by` is a first name, "You", or `null` where it isn't known or the reader may not see who is on the team; then the line is "$2.00 was refunded a moment ago." It is missing when it can't be read. Live messages to the open screens carry no figure and no name. It is compared while the payment is locked. For a refund the server knows already it doesn't matter, so a kept one can always be sent again as it was. **A colleague may finish it too:** the same `client_request_id` from somebody else on the team who may refund answers as the first time. An app that doesn't send the field gets what it gets today.

### 8.1 For the team at Pantopus

Only for admins. The email about a refund that came back links to `/app/admin/refunds?refund={id}`, a page the website builds.

- `GET /api/admin/payment-ops/returned-refunds`, or with `?refund={id}` for one: `{ "refunds": [ … ] }`, those still owed first. Each has `id`, `about` ("Order P-1042"), `refund_id` and `payment_id` to look up, `returned_at`, `cents_text`, `owed_text`, `owed_cents`, `again`, `settled` (yes or no) with `settled_cents`, `over` (cents that may have been paid twice), `can_settle`, `dispute` (Stripe's word for it, or `null`), `repaid: [{ "refund_id", "status", "text" }]` and `log: [{ "did": "settled" | "undone", "text", "at", "by", "note" }]`. No customer is named.
- `POST /api/admin/payment-ops/returned-refunds/{id}/settled` with `{ "settled": true, "owed_cents": 300, "note": "Paid by check" }`, or `{ "settled": false }` to undo all of it. It answers `{ "refund" }`. A note is needed to settle, up to 500 letters, and `owed_cents` as the page showed it: `409 OWED_CHANGED` when something else is owed by now, `409 NOTHING_OWED` when it was repaid meanwhile. Only that amount is settled: what comes back later is owed again, so `can_settle` and `settled` can both be true. **It only records, and moves no money. The page says so.** Who, when and why stays on the refund. Undoing answers `409 PAID_BY_DISPUTE`, a sentence to show, where the bank paid it in a dispute the shop lost: nobody settled that by hand.

---

## 9. A new time for a booking

A business can already suggest another time for a booking, on the server. Needs you says "New time for Gutter cleaning", but **nobody can answer it in any app.** This adds the answer.

`GET /api/scheduling/my-bookings` gets `new_time` on such a booking, or `null`:

| Field | Example |
|---|---|
| `title` | "Gutter cleaning, new time" |
| `line` | "Monday, March 8 at 10:00 AM" |
| `facts` | "Clearwater Gutters suggested it" · "Now it's Thursday, March 4 at 9:00 AM" · "$145.00, the same price" |
| `nothing_line` | "If you do nothing, it stays on Thursday." |
| `start_at` | the suggested time |
| `actions` | "Take Monday" (`booking_new_time_yes`) and "Keep Thursday" (`booking_new_time_no`), each with `booking_id` and `start_at`. On one day they name the hours; a week or more apart on the same weekday, the dates. |

Both send `POST /api/scheduling/my-bookings/{id}/new-time` with `{ "start_at", "accept": true }` or `false`. The answer is `{ "booking" }`, as the list shows it, and a refusal carries it too. A second tap on the same yes is answered like the first.

- **`409 NEW_TIME_CHANGED`:** the business has changed or withdrawn it since. The answer goes through only for the time that was on the screen. Read again.
- **`409 TIME_TAKEN`:** someone else has it now. "That time was just taken. Your booking stays on Thursday." Or "That time can't be booked any more. …", when the business isn't open then.
- **A suggestion goes away** when the booking is moved in any other way.
- **"Keep Thursday" tells the business.** Today a no reaches nobody. It is told too when a yes came too late.
- **Only for a business's bookings**, and only until either time has passed.
- **On the booking's own link** (`/booking/{token}`, all that a guest without an account has) it is the same, with the same words. `GET /api/public/booking/{token}` carries `booking.new_time`, and `POST /api/public/booking/{token}/new-time` takes `{ "start_at", "accept" }`. The answer is `{ "booking" }` with `id`, `status`, `start_at`, `end_at` and `new_time`, and a refusal carries it too. With the switch on, a guest's email about the suggestion has the link, and says what happens without an answer. **The page has to show it before the switch goes on.** The older `accept-reschedule` and `decline-reschedule`, which no page uses, follow the same rules for the time suggested now. A guest has it only once the switch is on for everyone.
- **Not said:** the weather, unless the business wrote it. "See other days" is left out, because a business suggests one time.

Crew days have their own page for a new day, with the price and until when to answer. They stay as they are.

---

## 10. What is new in Needs you, Taken care of and notices

| Needs you, `type` | Step | Words | Link, and its name in `opens` | Until |
|---|---|---|---|---|
| `order_help`: the shop said no, didn't answer, can't refund it any more, or the bank sent the money back | 3 | "Mill Café said no to a refund" · "$6.25" · "See the order" | `pantopus://order/{id}`, `order` | A day |
| `refund_asked`: for someone on the shop's team who may refund | 3 | "1 refund asked for at Mill Café" · "Answer by Saturday" · "See the order" | `pantopus://business/{business}/orders/{id}`, `business_orders` | It ends |
| `booking_new_time`, as today, with `line`: "If you do nothing, it stays on Thursday." | 3 | Two more kinds of action: `booking_new_time_yes` "Take Monday" and `booking_new_time_no` "Keep Thursday", each with `booking_id` and `start_at` | as today | as today |

**Taken care of:** a row `refund_ask` in Coming up while it waits: "Refund requested" · "$6.25. Waiting for Mill Café until Saturday at 6:45 AM." with "See the order" and "Take it back" (`take_back_refund`, whose `id` is the order).

**Notices:**

- `order_refund_answer`, when the shop said no or the time ran out: "About your refund" · "Open Pantopus to see the answer."
- `order_refund_asked`, to the shop's team: "A refund was asked for" · "Order PX-1042".
- That the money is coming back already has its notice: "Mill Café refunded $6.25". It stays as it is.

---

## 11. What is new in the database

**No new table and no new column.** One migration, with the three switches and one index:

- A request is a row in `AgentRequest`, as your week and the bins are: `origin` `nudge`, `kind` `refund_ask`, the customer as its person, the business as its subject, `status` `waiting` with `due_at` while it waits and `done` after, everything else in `outcome`. As for the bins. The job for check-backs takes only `origin` `follow_up`.
- Its id is made from the order, so an order can't have two.
- The index finds a business's open requests: on the subject's id, for this kind and the one for tables in [contract 15](./15-friends-and-plans-contract.md).
- A job every five minutes ends requests whose time has come. The answers look at the clock too.
- The refund itself stays where refunds are: `PaymentRefundRequest` and `Refund`. The request never moves money.
- A request is kept for a year, then deleted, which the assistant's daily clean-up has to learn. It goes with the customer's account.

---

## 12. What it costs, and limits

- **Nothing per use** beyond Ask Pantopus itself. No new service.
- `want: "order"`: 60 an hour for each person, together with the other ideas. It answers within 4 seconds.
- Asking about an order: 10 a day for each person.
- **No analytics about a person.** Only a tally of answers by their state.

---

## 13. The sentences the apps hold

Everything else comes from the server.

| Where | Words |
|---|---|
| While it looks | Looking nearby… · Stop |
| The sheet's second button | Show me something else |
| The bag | Replace your bag? · Replace · Keep mine |
| The order's page | Something was wrong · Close |
| The question | Was something wrong? |
| Own words, the field | What was wrong? |
| Buttons | Ask for a refund · Just let them know · Take it back · Write to Pantopus |
| It didn't go through | That didn't send. Try again. |

---

## 14. Checked before it counts as done

- With the three switches off, `/api/ideas` (`want: "eat"` too), an order, the preview, my bookings, Needs you and Taken care of answer byte for byte as before.
- No request here can create an order, a payment or a refund: count all three before and after every one of them.
- A suggestion's price equals the checkout's: tax, a chosen pickup time, a shop with two places, and one that takes payment at pickup only.
- A price that changes between the card and the checkout shows both numbers. A tip or a coupon doesn't. One that changes while paying is refused.
- Two taps on "Ask for a refund", from two phones, make one request.
- Every state in 7.2, with Stripe's test mode: a yes that Stripe confirms late, one that fails, one the bank sends back, a part, a gift card, a request that runs out, a payout that comes first, a refund made on the Money page.
- The switch turned off while a request is open: both sides can still finish it.
- A shop at somebody's home with a hidden address: no address and no exact distance anywhere.
- The shop's team sees nothing beyond rule 9. Someone on the team who may not refund sees no button.
- An order suggested here is kept with `assistant`, and its fee is the lower one.
- A dish that mentions something in `avoid` never comes up. On Christmas Day only shops that set hours for it do.
- A new booking time: yes, no, taken meanwhile, changed meanwhile.

## 15. Examples

**One order to look at** (`POST /api/ideas`, the parts that are new)

```json
{
  "want": "order", "state": "idea", "heading": "Lunch nearby", "another": true,
  "asked": { "words": "bowl", "by": null, "most_cents": 1500, "avoid": ["shellfish"] },
  "idea": {
    "id": "order:7b0c…", "kind": "order", "look": "food",
    "title": "Ginger bowl", "line": "Pier Kitchen, about 0.4 miles from home",
    "facts": ["$12.40 with tax", "About 15 minutes once they accept"],
    "hide_after": "2027-03-02T20:07:00.000Z",
    "order": {
      "business": { "id": "0b6f…", "name": "Pier Kitchen", "username": "pierkitchen" },
      "location": { "id": "5d0c…", "name": "Pier Kitchen", "address": null },
      "items": [{ "name": "Ginger bowl", "quantity": 1 }],
      "total_cents": 1240, "total_text": "$12.40", "total_note": "With tax. You can add a tip on the next page.",
      "ready_line": "About 15 minutes once they accept", "pay_line": null,
      "answer_line": "You're charged only if they say yes. They have 15 minutes to answer.",
      "cancel_line": null,
      "care_line": "We can't check ingredients. Ask Pier Kitchen about allergies.",
      "nothing_line": "If you do nothing, nothing is ordered."
    },
    "actions": [{ "kind": "checkout", "label": "Check out · $12.40", "style": "filled",
      "link": "/b/pierkitchen?order=1&bag=1&prefill=W3siaWQi…&location=5d0c…&seen=1240&source=assistant" }]
  }
}
```

**A refund asked for** (`help` on the order)

```json
{
  "state": "asked", "title": "Refund requested", "line": "Waiting for Mill Café to answer",
  "facts": ["$6.25, not refunded yet", "They can answer until Saturday at 6:45 AM"],
  "reasons": [], "ask": null, "told_line": null, "answer_by": "2027-03-06T14:45:00.000Z",
  "actions": [{ "kind": "take_back_refund", "label": "Take it back", "style": "plain", "id": "4c7b…" }]
}
```

## 16. Questions for the founder

None holds up the building. Each has a default until you answer.

1. **What does a shop pay when Pantopus suggests its order?** Default: the lower rate, as for its own customers. My suggestion: the same as for search when Pantopus picked the shop, and the lower rate when the person named it.
2. **Should a shop's payout wait while a customer is asking for a refund?** Default: no, as today. Waiting would protect the customer, but it also lets anyone hold up a shop's money by asking.
3. **Who answers "Write to Pantopus"?** It is an email to the team today. More orders mean more of them.
