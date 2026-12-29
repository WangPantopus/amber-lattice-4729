# Buying from a shop: the screens to build

The founder approved this look on December 28, 2026, and asked for the whole journey in it: shop, item, bag, pay, order, and
the shop owner's delivery settings. **Build the screens from these drawings**, on the web, iOS and Android. Nothing here is built
yet beyond what "Today's code" lists.

**For pickup, the founder chose other drawings the same day.** The bag, paying, the order and what can go wrong with it, and the
shop's pickup orders and handover come from [`pickup/`](pickup/README.md). Its table "Which drawing decides" settles every overlap, and
its rules win over any drawing, here too. This folder still decides the shop page, the item, delivery, shipping, the shop's delivery
settings and [`pricing.md`](pricing.md). It stays one bag and one order page.

| What you need | Where |
|---|---|
| A picture of every screen | [`screens/`](screens) |
| The same screens as working pages, with exact sizes, colors and words | [`pages/index.html`](pages/index.html). Open it in a browser from a checkout; no server needed |
| What everything costs, with worked examples | [`pricing.md`](pricing.md) |
| Pickup: the bag, paying, the order, and the shop's side | [`pickup/`](pickup/README.md) |

A picture and its page share a name: `screens/bag-iphone.png` is `pages/bag-iphone.html`. In the pages, colors and sizes are
written on each element. Use the app's own tokens for them (`Theme`, `Spacing`, `Radii`, the `app-*` classes), never the raw
values. `pages/runtime.js` only runs the drawings; none of it belongs in an app.

The shop, people, addresses, prices and pickup code are made up.

## Start with these

| Shop | Item | Bag | Pay | Order | Shop owner |
|---|---|---|---|---|---|
| ![Shop page on iPhone](screens/shop-iphone.png) | ![Item on iPhone](screens/item-iphone.png) | ![Bag on iPhone](screens/bag-iphone.png) | ![Pay on iPhone](screens/pay-iphone.png) | ![Order ready on iPhone](screens/order-iphone-ready.png) | ![Delivery settings on iPhone](screens/setup-iphone.png) |

## Every size

Each cell is the name of a picture and a page. For a pickup, use [`pickup/`](pickup/README.md) instead of the Bag, Pay and Order columns.

| | Shop | Item | Bag | Pay | Order | Shop owner |
|---|---|---|---|---|---|---|
| iPhone | [shop-iphone](screens/shop-iphone.png) | [item-iphone](screens/item-iphone.png) | [bag-iphone](screens/bag-iphone.png) | [pay-iphone](screens/pay-iphone.png) | [order-iphone-ready](screens/order-iphone-ready.png) | [setup-iphone](screens/setup-iphone.png) |
| iPhone, whole length | [shop-iphone-whole](screens/shop-iphone-whole.png) | [item-iphone-whole](screens/item-iphone-whole.png) | [bag-iphone-whole-pickup](screens/bag-iphone-whole-pickup.png) | [pay-iphone-whole](screens/pay-iphone-whole.png) | [order-iphone-whole](screens/order-iphone-whole.png) | [setup-iphone-whole](screens/setup-iphone-whole.png) |
| Android, whole length | [shop-android](screens/shop-android.png) | [item-android](screens/item-android.png) | [bag-android](screens/bag-android.png) | [pay-android](screens/pay-android.png) | [order-android](screens/order-android.png) | [setup-android](screens/setup-android.png) |
| iPhone Duo, open sideways | [shop-duo-sideways](screens/shop-duo-sideways.png) | [item-duo-sideways](screens/item-duo-sideways.png) | [bag-duo-sideways](screens/bag-duo-sideways.png) | [pay-duo-sideways](screens/pay-duo-sideways.png) | [order-duo-sideways](screens/order-duo-sideways.png) | [setup-duo-sideways](screens/setup-duo-sideways.png) |
| iPhone Duo, open upright | [shop-duo-upright](screens/shop-duo-upright.png) | [item-duo-upright](screens/item-duo-upright.png) | [bag-duo-upright](screens/bag-duo-upright.png) | [pay-duo-upright](screens/pay-duo-upright.png) | [order-duo-upright](screens/order-duo-upright.png) | [setup-duo-upright](screens/setup-duo-upright.png) |
| iPhone Duo, closed | [shop-duo-closed](screens/shop-duo-closed.png) | [item-duo-closed](screens/item-duo-closed.png) | [bag-duo-closed](screens/bag-duo-closed.png) | [pay-duo-closed](screens/pay-duo-closed.png) | [order-duo-closed](screens/order-duo-closed.png) | [setup-duo-closed](screens/setup-duo-closed.png) |
| iPad, sideways | [shop-ipad-sideways](screens/shop-ipad-sideways.png) | [item-ipad-sideways](screens/item-ipad-sideways.png) | [bag-ipad-sideways](screens/bag-ipad-sideways.png) | [pay-ipad-sideways](screens/pay-ipad-sideways.png) | [order-ipad-sideways](screens/order-ipad-sideways.png) | [setup-ipad-sideways](screens/setup-ipad-sideways.png) |
| iPad, upright | [shop-ipad-upright](screens/shop-ipad-upright.png) | [item-ipad-upright](screens/item-ipad-upright.png) | [bag-ipad-upright](screens/bag-ipad-upright.png) | [pay-ipad-upright](screens/pay-ipad-upright.png) | [order-ipad-upright](screens/order-ipad-upright.png) | [setup-ipad-upright](screens/setup-ipad-upright.png) |
| Website on a computer | [shop-web](screens/shop-web.png) | [item-web](screens/item-web.png) | [bag-web](screens/bag-web.png) | [pay-web](screens/pay-web.png) | [order-web](screens/order-web.png) | [setup-web](screens/setup-web.png) |
| Website on a phone | [shop-web-phone](screens/shop-web-phone.png) | [item-web-phone](screens/item-web-phone.png) | [bag-web-phone-no-account](screens/bag-web-phone-no-account.png) | [pay-web-phone-no-account](screens/pay-web-phone-no-account.png) | [order-web-phone](screens/order-web-phone.png) | [setup-web-phone](screens/setup-web-phone.png) |

iPads and the open Duo put what you're getting on the left and paying on the right, with nothing across the Duo's fold. Use the
shared helpers in the [iOS guide](../../../frontend/apps/ios/CLAUDE.md), "Big screens"; the drawings follow them.

## Moments that need care

| Screen | What happens |
|---|---|
| [bag-iphone-whole-delivery](screens/bag-iphone-whole-delivery.png) | Delivery, free because the items reach the shop's line. The coupon still comes off: $47.00 |
| [bag-iphone-whole-shipping](screens/bag-iphone-whole-shipping.png) | Shipping, with how much more makes it free |
| [bag-no-shipping](screens/bag-no-shipping.png) | Shipping tapped, but the box can't ship: get both delivered, or ship only the honey, with each price |
| [bag-too-small](screens/bag-too-small.png) | Under the smallest delivery |
| [bag-too-far](screens/bag-too-far.png) | Outside the delivery distance |
| [bag-sold-out](screens/bag-sold-out.png) | Something sold out. The main button takes it out |
| [bag-price-changed](screens/bag-price-changed.png) | The price went up. The new total is said before anything is ordered |
| [bag-big-item](screens/bag-big-item.png) | A big item costs more to ship, also when shipping is free |
| [bag-dark](screens/bag-dark.png) | Dark mode |
| [item-sold-out](screens/item-sold-out.png) | One size sold out, the other still for sale |
| [pay-web-phone-no-account-delivery](screens/pay-web-phone-no-account-delivery.png) | Paying without an account, with an address |
| [pay-declined](screens/pay-declined.png) | The bank said no. The bag is safe |
| [pay-checking](screens/pay-checking.png) | No answer yet. Nobody is asked to pay twice |
| [order-waiting](screens/order-waiting.png) | Sent, and the shop hasn't answered |
| [order-on-its-way](screens/order-on-its-way.png) | Out for delivery |
| [order-shipped](screens/order-shipped.png) | Shipped, with tracking |
| [order-picked-up](screens/order-picked-up.png) | Done, with next week's box and a review |
| [order-shop-cannot-take-it](screens/order-shop-cannot-take-it.png) | The shop can't take it: not charged, the offer is back, and what to do now |
| [order-web-phone-no-account-before-code](screens/order-web-phone-no-account-before-code.png) | Someone without an account, before they prove it's them |
| [order-web-phone-no-account-after-code](screens/order-web-phone-no-account-after-code.png) | The same, with the pickup code |
| [shop-iphone-photo-slots](screens/shop-iphone-photo-slots.png) | Where the shop's own photos go |

## What every platform must do

One list for the web, iOS and Android. Check each of them against it.

**Shop and item**
- [ ] The shop's own photos lead. An item without one gets an illustration, never an empty box.
- [ ] A price and a way to add are on the first screen of a phone.
- [ ] Pickup, delivery and shipping say when, how much, free from how much, and the smallest order.
- [ ] A size or item that is sold out says so, and what can still be had stays for sale.

**Bag**
- [ ] Pickup, delivery and shipping each show the full total for this bag, when the shop has more than one of them. With pickup only,
      the bag shows where and when, and nothing to choose between.
- [ ] A way that isn't possible says why, and gives at least one way on.
- [ ] The best coupon or reward is already on, one per order, and can be changed.
- [ ] Note, gift card and coupon code stay closed until someone opens them.
- [ ] On phones "You save" stands by the button. How much more makes delivery free shows only until it is reached.
- [ ] "Place order" only where that tap orders. Otherwise "Continue to payment".

**Pay**
- [ ] Skipped with a saved card. Without one it asks only for what is missing, and repeats the order in one line.
- [ ] Works without an account: a name, an email, and an address only for delivery or shipping. No six digits before the first payment.
- [ ] A refused card, a slow bank and a closed tab never end in a second charge.

**Order**
- [ ] Where it is now, what to do next, and the receipt are there in every state.
- [ ] The pickup code shows only once the order is ready, and only to the person who ordered. Without an account that is after a
      code sent to their email, and the shop's street and the receipt wait for it too.
- [ ] When the shop can't take it: not charged, the coupon is back, and real things to do next.

**Shop owner**
- [ ] One free line for delivery and one for shipping, or none.
- [ ] The rule stands where the line is set, and an example order shows what the customer pays and what the shop keeps.

**Everywhere**
- [ ] Every amount is the server's. No app adds or compares ([pricing.md](pricing.md)).
- [ ] The person's view and the shop's view of one order agree, also after a relaunch.
- [ ] Nothing that works today is lost: pickup as soon as possible, choosing among locations, saving an item, pay at pickup,
      custom tips, punch cards, reviews, asking for a refund. Not all of it is drawn.

## Today's code

Change these; don't build beside them.

| | Web (`frontend/apps/web/src/components`) | iOS (`frontend/apps/ios/Pantopus/Features`) | Android (`.../android/ui/screens`) | Backend (`backend/services/businessCommerce`) |
|---|---|---|---|---|
| Shop | `business/BusinessPublicProfile.tsx`, `storefront/Storefront.tsx`, `BagBar.tsx` | `BusinessProfile/BusinessProfileView.swift`, `BusinessPageWide.swift`, `BusinessProfile/Storefront/StorefrontSection.swift`, `StorefrontTile.swift` | `business_profile/storefront/StorefrontMenu.kt`, `StorefrontHost.kt` | `storefront.js` |
| Item | `storefront/OptionsSheet.tsx` | `BusinessProfile/Storefront/StorefrontItemSheet.swift` | `business_profile/storefront/StorefrontItemSheet.kt` | `storefront.js` |
| Bag | `storefront/BagSheet.tsx`, `PriceLines.tsx`, `CouponCard.tsx`, `PickupTime.tsx` | `Orders/StorefrontCheckoutSheet.swift` and its `+Paying`, `+Rewards`, `+GiftCard` parts | `business_profile/storefront/StorefrontCheckoutSheet.kt` | `pricing.js`, `orders.js` |
| Pay | `money/PayWithStripe.tsx`, `money/GuestDetails.tsx` | `Orders/StorefrontCheckoutModel+Placing.swift` | `business_profile/storefront/StorefrontCheckoutViewModel.kt` | `orderPayments.js`, `../guestCheckout.js` |
| Order | `storefront/OrderTracker.tsx`, `orderHelp/OrderHelp.tsx`, `money/GuestReceiptActions.tsx` | `Orders/OrderTrackerView.swift`, `OrderTrackerParts.swift`, `Help/OrderHelpSection.swift` | `orders/OrderTrackerScreen.kt`, `OrderHelp.kt` | `orderViews.js` |
| Shop owner | `business/orders/OrderingSettings.tsx` | `Businesses/Orders/StorefrontSettingsSheet.swift` | `businesses/orders/OrderSettingsSheet.kt` | `settings.js` |

## New, not only restyled

- **The pickup code.** Today people show their order number at the counter. The code needs the shop's side too: where staff
  type it, drawn in [`pickup/`](pickup/README.md).
- **Delivery and shipping orders**, the shop's settings for them, and a regular price beside a special ([pricing.md](pricing.md)).
- **The six digits** that open an order without an account. Today the link alone opens it. Links already sent
  must keep opening, behind the same check.
- **A guest's coupon.** Coupons need an account today, and the bag says so. The drawings keep that.

## Not settled

- Card payment on iOS and Android opens Stripe's own sheet today. The Pay drawings show what it must ask and say; keeping
  Stripe's sheet is fine where it does the same.
- The drawings use illustrations, because there were no real photos to draw with. Look at each page again with real ones.
- Dark mode is drawn for the bag only. A delivery run and packing a shipment aren't drawn.
- Three rules in [pricing.md](pricing.md), "Still open".
