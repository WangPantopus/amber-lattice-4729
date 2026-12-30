# Shop pickup: the screens to build first

On December 28, 2026 the founder chose these drawings for the **bag, paying, the order and its recovery, and the shop's pickup
orders and handover**. The shop page, the item, delivery, shipping, the shop's delivery settings and every price rule stay with
the [buying journey](../README.md) and [pricing.md](../pricing.md). There is one bag and one order page, never a second set for pickup.

A picture in [`screens/`](screens) and its page in [`pages/`](pages) share a name. Open a page in a browser for exact sizes and words.
Use the app's own tokens, never the raw values. The shop, people, addresses, amounts and codes are made up, and the two photos were
drawn on a computer for this folder.

**A drawing approves how a screen looks. It gives nobody permission to edit a shared file, and it doesn't approve a release.**
Where a drawing and "Rules that win over a drawing" disagree, the rule wins.

## Which drawing decides

| Part | Build from | Not from |
|---|---|---|
| Shop page, item page | [Buying journey](../README.md), `shop-*`, `item-*` | |
| Bag, for pickup | Here, `pickup-bag-*` and its sheets | `bag-*-pickup`, `bag-iphone`, and the other `bag-*` pictures showing pickup |
| Bag, once delivery or shipping can be chosen | This bag and its controls, with the choices, totals and problems from `bag-*-delivery`, `bag-*-shipping`, `bag-no-shipping`, `bag-too-*`, `bag-big-item` | A second bag |
| Paying for a pickup, with or without an account | Here, `pickup-pay-*` | `pay-*`, except an address for delivery or shipping |
| Pickup order, receipt, what went wrong | Here, `pickup-order-*` and "When something goes wrong" | `order-*` pictures showing pickup |
| Order on its way or shipped | This order page, with the steps from `order-on-its-way`, `order-shipped` | A second order page |
| The shop's pickup orders, packing, handover | Here, `pickup-shop-*` | |
| The shop's delivery settings | Buying journey, `setup-*` | |
| Prices, free delivery and shipping, commission | [pricing.md](../pricing.md) | Any amount in a drawing |
| What every platform must do | The list in the [buying journey](../README.md), and the rules below | |
| Business Mode's Home, Catalog, Money, Customers, permissions and navigation | Today's app. Nothing here changes them | The frame around `pickup-shop-*` |

The first pickup release starts with the shop and its items, then shows where and when. It has no way to choose delivery or shipping.
When a shop has more than one way, each shows its full total and whether it is possible before anyone pays.

## Rules that win over a drawing

**Times and answers**
- Times, the ordering cutoff, the shop's answer deadline and cancelling come from the server. 9–10 and 10–11 are examples.
- A held payment and an order accepted at once read differently. Accepted at once: say before paying that the card is charged now and
  that the person can't cancel it themselves. Help and the shop's refund stay in sight.

**Amounts and the button**
- No made-up special, crossed-out price, expired offer, unavailable way to order or sample card. A real saving is shown.
- Show the order total, what a gift card pays, and what is left. A gift card pays; it is not a discount.
- "Place order" only on the tap that orders. Don't show the whole order again for review.
- If a payment's result is unknown, check it before asking anyone to pay again.

**Without an account**
- A name and an email are enough. No account, and no six digits before the first payment.
- Paying doesn't prove the email. The browser that paid keeps a short progress view. The pickup address, receipt, pickup code, cancelling
  and other sensitive actions wait for the six digits. A check that is still valid isn't asked for again.
- A forwarded or unproven link shows the shop and progress only.
- Older order links keep opening, behind the same check. `guestCheckout.js` serves other features too; those must not change.

**The pickup code**
- Four digits, for collection only, shown to the proven buyer once the order is Ready.
- Staff type what the buyer says. The code is never in what staff can load, nor in an email or a notification.
- "They can't open their code" sends the buyer to sign in or confirm their email. It never shows or sends the code to staff.
- The server ties the code to one order, completes it once, and ends the code when the order is collected or cancelled. Five wrong
  tries lock the order's handover for 15 minutes.
- A buyer who can't open their code gets back in with the email they ordered with, or by signing in. A replaced code stops working.
  When neither works, Pantopus support can help, and that is recorded. Shop staff have no way around the code.
- An order that requires a code always requires it, in every app, every version and every endpoint. Marking an order picked up without
  a code works only for an order the server already treats as an older one, from before codes. That needs the same staff permission, has
  its own record, and stays distinguishable from a proven handover.

**Paying at pickup**
- Mail offers, rewards, promo codes and gift cards work only online. The shop's limit (usually $50) is on the order's own total, so a
  $54 order can't get under it with an online offer.
- Recording the money and handing over are two steps. A retry never collects twice.
- Show a Pantopus fee only when the server says there is one.
- Order numbers stay as today (`P-104`). Orders, payouts and refunds keep their separate permissions.

**Blocked for now: a Mail offer on a pickup later on.** An offer is held for 30 minutes, 60 at most, but a shop may answer much later. Until
the hold lasts to the real answer and charge, don't release a scheduled pickup with a Mail offer, even though many bags here show one.
If the offer can't be kept, say so before ordering and ask for a yes to the new total ([pickup-offer-not-possible](screens/pickup-offer-not-possible.png)).
Never charge more silently.

## Every frame

"From" is the frame's number in the design round the founder approved. **Kept** means as approved there, with this folder's example order.
**Changed** follows the founder's corrections of December 28. **New** wasn't in that round.

### Bag, every size
| Frame | From | Kept or changed |
|---|---|---|
| [pickup-bag-iphone](screens/pickup-bag-iphone.png) | R01, LayoutIPhone | **Changed**. No method picker, no special, no sample card |
| [pickup-bag-iphone-whole](screens/pickup-bag-iphone-whole.png) | FullIPhone | **Changed**. No method picker, special or sample card |
| [pickup-bag-android](screens/pickup-bag-android.png) | LayoutAndroid | **Changed**. No method picker, special or sample card |
| [pickup-bag-web-phone-no-account](screens/pickup-bag-web-phone-no-account.png) | G03 | **Changed**. No savings row: a guest has no offer |
| [pickup-bag-duo-open](screens/pickup-bag-duo-open.png) | LayoutDuo | **Changed**. Check the phone’s own clear strip on a device |
| [pickup-bag-duo-closed](screens/pickup-bag-duo-closed.png) | DuoClosed | **Changed**. A tip and the reward, kept after folding |
| [pickup-bag-ipad](screens/pickup-bag-ipad.png) | LayoutIPad | **Changed**. No method picker |
| [pickup-bag-web](screens/pickup-bag-web.png) | LayoutDesktop | **Changed**. No method picker |
| [pickup-bag-web-short](screens/pickup-bag-web-short.png) | DesktopShort | **Changed**. No method picker, special or sample card |
| [pickup-bag-large-text](screens/pickup-bag-large-text.png) | LargeText | **Changed**. No method picker, special or sample card |

### What opens from the bag
| Frame | From | Kept or changed |
|---|---|---|
| [pickup-time](screens/pickup-time.png) | V07 | **Changed**. One-hour times, only when the server offers them |
| [pickup-savings](screens/pickup-savings.png) | R02 | **Changed**. No special to add up |
| [pickup-tip](screens/pickup-tip.png) | R04 | **Kept** |
| [pickup-how-you-pay](screens/pickup-how-you-pay.png) | R05 | **Changed**. No sample card. Offers and gift cards work only online |

### Paying
| Frame | From | Kept or changed |
|---|---|---|
| [pickup-pay-iphone](screens/pickup-pay-iphone.png) | — | **New**. Stripe’s own sheet, as today |
| [pickup-pay-web-phone-no-account](screens/pickup-pay-web-phone-no-account.png) | G04 and G06, joined | **Changed**. Name and email on the payment page. No digits before paying |
| [pickup-pay-nothing-due](screens/pickup-pay-nothing-due.png) | V02 | **Changed**. A gift card covers it all |
| [pickup-pay-at-pickup](screens/pickup-pay-at-pickup.png) | — | **New**. An order under the $50 limit, with no offer |
| [pickup-accepts-at-once](screens/pickup-accepts-at-once.png) | V14 | **Changed**. Says there is no cancelling after paying |

### The order
| Frame | From | Kept or changed |
|---|---|---|
| [pickup-order-sent](screens/pickup-order-sent.png) | R06 | **Changed**. The server’s real deadline |
| [pickup-order-accepted](screens/pickup-order-accepted.png) | R07 | **Changed**. No code yet. How to ask for a change or refund |
| [pickup-order-ready](screens/pickup-order-ready.png) | G08 | **Changed**. The code appears here first |
| [pickup-order-collected](screens/pickup-order-collected.png) | G10 | **Changed**. The code is gone |
| [pickup-order-receipt](screens/pickup-order-receipt.png) | R10 | **Kept** |
| [pickup-order-again](screens/pickup-order-again.png) | R11 | **Changed**. Price and stock checked again |
| [pickup-order-no-account-just-paid](screens/pickup-order-no-account-just-paid.png) | G07 | **Changed**. Progress only, until the email is confirmed |
| [pickup-order-no-account-forwarded-link](screens/pickup-order-no-account-forwarded-link.png) | G09 | **Changed**. Shop and progress only. No street, items or amounts |
| [pickup-order-no-account-confirmed](screens/pickup-order-no-account-confirmed.png) | G05 then G08 | **Changed**. After the six digits |
| [pickup-order-old-link](screens/pickup-order-old-link.png) | V20 | **Changed**. Old addresses still open, behind the same check |

### When something goes wrong
| Frame | From | Kept or changed |
|---|---|---|
| [pickup-price-changed](screens/pickup-price-changed.png) | V03 | **Changed**. No special behind it |
| [pickup-sold-out](screens/pickup-sold-out.png) | V04 | **Changed**. Watching for next week's box is left out |
| [pickup-time-full](screens/pickup-time-full.png) | V05 | **Kept** |
| [pickup-over-the-limit](screens/pickup-over-the-limit.png) | V11 | **Changed**. An online offer is never the way under the limit |
| [pickup-offer-not-possible](screens/pickup-offer-not-possible.png) | — | **New**. Said before ordering. The new total needs a yes |
| [pickup-card-refused](screens/pickup-card-refused.png) | V09 | **Kept** |
| [pickup-payment-unknown](screens/pickup-payment-unknown.png) | V10 | **Changed**. Checked before anyone pays again |
| [pickup-declined](screens/pickup-declined.png) | V15 | **Kept** |
| [pickup-not-answered](screens/pickup-not-answered.png) | V16 | **Kept** |
| [pickup-cancel](screens/pickup-cancel.png) | V17 | **Kept** |

### The shop
| Frame | From | Kept or changed |
|---|---|---|
| [pickup-shop-new-order](screens/pickup-shop-new-order.png) | F02 | **Changed**. No estimate of what the shop keeps |
| [pickup-shop-decline](screens/pickup-shop-decline.png) | F03 | **Kept** |
| [pickup-shop-pack](screens/pickup-shop-pack.png) | F04 | **Kept** |
| [pickup-shop-hand-over](screens/pickup-shop-hand-over.png) | F05 | **Changed**. The box is empty: staff never see the code |
| [pickup-shop-wrong-code](screens/pickup-shop-wrong-code.png) | F06 | **Changed**. Tries are counted. The code is never sent to staff |
| [pickup-shop-pay-at-counter](screens/pickup-shop-pay-at-counter.png) | F09 | **Changed**. A $42 order that qualifies. No Pantopus fee is shown |
| [pickup-shop-counter-recorded](screens/pickup-shop-counter-recorded.png) | — | **New**. Recorded once. A retry asks for the code, not the money |
| [pickup-shop-accepted-at-once](screens/pickup-shop-accepted-at-once.png) | F10 | **Kept** |
| [pickup-shop-asked-for-refund](screens/pickup-shop-asked-for-refund.png) | F14 | **Changed**. Only for someone allowed to refund |
| [pickup-shop-phone-list](screens/pickup-shop-phone-list.png) | FP1 | **Kept** |
| [pickup-shop-phone-pack](screens/pickup-shop-phone-pack.png) | FP2 | **Changed**. No estimate |
| [pickup-shop-phone-hand-over](screens/pickup-shop-phone-hand-over.png) | FP3 | **Changed**. The box is empty |

### Not in this release
Frames F07 (the drive to customers), F11 to F13 (sharing a shop, printing its card and the first order) and all delivery and shipping
examples from that round are left out. "Share your shop" belongs near the top of Business Mode's Home, under urgent tasks, once the shop
is published. It isn't drawn here, and it is placed together with whoever owns that page.

## Not drawn, and not settled

- iPhone Duo upright, iPad upright, dark mode, and the order page on big screens. Follow the shared big-screen helpers and today's app.
- The locked state after five wrong tries, and how support helps a buyer who can neither sign in nor reach their email. The rules are
  above; the screens aren't drawn. For a code-required order there is no other way around the code. An older order, as the server marks
  it, never had one.
- Whether the shop sees an estimate of what it keeps. It is left out until the real fee can be shown.
- Nothing here was tried on a real phone or with a screen reader.
