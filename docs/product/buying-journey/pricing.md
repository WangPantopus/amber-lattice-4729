# Free delivery and free shipping: one price everywhere

Decided by the founder on December 28, 2026. This is what the backend, the web, iOS, Android, Ask Pantopus, Autopilot and
the Deal agent build against. Nothing here is built yet.

## The rule

1. **Free delivery and free shipping look at the items' prices after the shop's specials and before coupons and rewards.**
   An order at or above the shop's line is free.
2. **A coupon or a reward never takes free delivery or free shipping away.**
3. Tax, tips, delivery fees and shipping fees don't count toward the line. A gift card is a way to pay, so it changes nothing.
4. A big-item charge is separate. The buyer sees it by name, also when shipping is free.
5. Pantopus's percentage is still taken from the items **after** coupons and rewards, as today, and never from delivery,
   shipping, big-item charges, tax or tips.
6. Each shop sets its own lines, one for delivery and one for shipping, or none.

## The sum

    regular       each line at its regular price (options included) x quantity
    subtotal      each line at today's price: the price after a special (what pricing.js calls subtotal now)
    discount      one coupon or one reward, never both (unchanged)
    sale          subtotal - discount                              the percentage and the tax base, unchanged
    eligible      the part of subtotal that is goods for this way of getting it; before discount
    fulfillment   pickup: 0
                  a line is set and eligible >= line: 0
                  else the shop's flat fee
    big items     each big item's own charge x quantity (shipping only)
    total         sale + fulfillment + big items + tax + tip
    due           total - gift card
    saved         (regular - subtotal) + discount                  "You save"; free delivery isn't counted in it

All in whole cents, worked out by the server from the catalog as it is at that moment.

## Checked examples

Delivery $5.00, shipping $6.99, both free from $50.00, a 2% rate rounded down, no tax unless the row says so.

| Order | Counts toward free | Delivery or shipping | Still to go | Customer pays | Saved | Pantopus takes |
|---|---|---|---|---|---|---|
| The founder’s example: $51.00 of items, $4.00 coupon | $51.00 | Free | none | $47.00 | $8.00 | $0.94 |
| One cent short, no coupon | $49.99 | $5.00 | $0.01 | $54.99 | $0.00 | $0.99 |
| Exactly at the line, with a coupon | $50.00 | Free | none | $46.00 | $4.00 | $0.92 |
| One cent over | $50.01 | Free | none | $50.01 | $0.00 | $1.00 |
| A large coupon takes the goods well under the line | $52.00 | Free | none | $42.00 | $10.00 | $0.84 |
| A punch card reward instead | $51.00 | Free | none | $48.00 | $7.00 | $0.96 |
| A special takes the items under the line | $49.00 | $5.00 | $1.00 | $54.00 | $6.00 | $0.98 |
| $20.00 gift card (a way to pay) | $51.00 | Free | none | $47.00 ($27.00 on the card) | $8.00 | $0.94 |
| 8% tax and a $5.00 tip: neither counts | $48.00 | $5.00 | $2.00 | $61.84 | $0.00 | $0.96 |
| No account, so no mail coupon | $51.00 | Free | none | $51.00 | $4.00 | $1.02 |
| Shipping, $18.00 of items, $4.00 coupon | $18.00 | $6.99 | $32.00 | $20.99 | $4.00 | $0.28 |
| Free shipping with a $15.00 big-item charge | $64.00 | Free | none | $75.00 | $4.00 | $1.20 |
| The shop never offers free delivery | $90.00 | $5.00 | none | $95.00 | $0.00 | $1.80 |

These are also the cases to run on every platform. The big-item drawing uses a shop that charges 8.5% tax, so it
shows $80.10: $75.00 and $5.10 of tax on the $60.00 left after the coupon.

## What the server answers

`preview` and every order view gain these keys. Existing keys keep their meaning, so an app that doesn't know the new ones
still shows a right total for pickup, and is offered nothing else.

    regular_subtotal_cents, special_savings_cents, total_savings_cents         each with its _text
    fulfillment: {
      mode: "pickup" | "local_delivery" | "shipping",
      fee_cents, fee_text,                    "Free" when 0 and the way has a fee
      free_from_cents, eligible_cents, remaining_cents, remaining_text,   null when the shop set no line
      is_free,
      big_items: [{ catalog_item_id, name, charge_cents, charge_text }]
    }
    fulfillment_options: [{                    each way this shop offers, priced for this same bag
      mode, available, total_cents, total_text,
      reason, blocked_item_ids                when it isn't available: "item_not_shippable", "too_far", "below_minimum", "closed"
    }]

- **No app adds, compares or guesses.** The three totals on the switch, the free-delivery bar, "You save" and the button are
  the server's numbers and words.
- The best saving is the one with the lowest total. By this rule that is always the larger discount. The person can change it.
- What the buyer saw is kept on the order (fee, line, eligible amount, charges), so a later change to the shop's settings never
  changes an order or its receipt.

## Who builds what

| Part | Where it is today | What changes |
|---|---|---|
| The sum | `backend/services/businessCommerce/pricing.js` | The only place that works it out. Accepts the way of getting it; stops refusing everything but pickup. |
| Orders and receipts | `orders.js`, `orderViews.js`, `orderPayments.js` | Keep and show the new amounts; put them back right on a refund. |
| Shop settings | `settings.js` (`commerce_settings`) | Delivery and shipping fees, lines, distance, days, smallest order. Extra keys in the JSON; nothing moves. |
| The percentage | `backend/stripe/stripeService.js` `priceSale` | None. Its base stays `sale`. Check that it is never handed the total. |
| Web | `BagSheet.tsx`, `PriceLines.tsx`, `OrderTracker.tsx`, `OrderingSettings.tsx`, `endpoints/storefrontOrders.ts` | Show the new keys. |
| iOS | `StorefrontPreviewDTOs.swift`, `StorefrontOrderDTOs.swift`, the checkout sheet, `OrderTrackerParts.swift`, `StorefrontSettingsSheet.swift` | The same. |
| Android | `StorefrontDtos.kt`, `OrderDtos.kt`, `StorefrontCheckoutSheet.kt`, `OrderTrackerScreen.kt`, `OrderSettingsSheet.kt` | The same. |
| Ask Pantopus | `backend/services/ideas/orders.js`, `backend/services/ai/agentService.js` | Quotes the server's total for each way. Never does the sum in words. "$3.00 more and delivery is free" only from `remaining_cents`. |
| Autopilot | shop watches and repeat bags (not built) | Matches "under $40" against the total for the way the person chose, delivery included. Prices again when it opens. |
| Deal agent | `backend/services/deals` | May compare shops by these totals. Doesn't bargain over a shop's fixed price or fee, and places no shop order. |
| Outside assistants | `backend/mcp/tools/buildOrderHandoff.js` | Pickup only until it asks the same function for a price. |

## Needed first

- **Regular price.** No catalog field holds it, so a special can't be shown or counted in "You save" yet: a new optional column.
- **Shipping orders.** The database allows `pickup`, `curbside` and `local_delivery`. `shipping` needs an added value.
- **Pickup code.** Today people show the order number. The four digits in the drawings are new.
- **Older apps.** They show the total but have no line for a fee, so delivery and shipping are offered only to versions that do.
- **A coupon that crosses the line.** Any test of this expects the order to stay free: the line looks at prices before the coupon.

## What the drawings settled

- **"Place order" is said only where the tap orders.** With a saved card, the bag orders. Without one, or without an account, it
  says "Continue to payment", and the next screen asks only for what is missing.
- **Delivery that can't happen is said before it is picked:** under the smallest order, too far, or an item that can't go. Each
  has a way on.
- **A pickup code and the address show only to the person who ordered.** Without an account, that is after six digits sent to
  their email. Anyone else with the link sees how far along the order is, and nothing more.
- **The shop owner** sets one line for delivery and one for shipping, and sees what they keep on an example order.

## Still open

1. **Smallest order for delivery ($15.00 in the drawings).** Proposed: count it the same way, before coupons.
2. **Part of an order comes back.** Proposed: free delivery isn't taken back when a refund drops the items under the line.
3. **Tax on delivery and shipping.** It differs by state. The drawings show $0.00; the rule needs a tax answer before launch.

## Drawings

[The buying journey](README.md), for every size: shop, item, bag, pay, order, and the shop owner's delivery settings with a
live preview.
