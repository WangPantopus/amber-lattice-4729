# Trading one thing for another: pictures only

**Pictures only. Nothing here is built, and nobody should build from it yet: it waits for the founder's look.** On December 31, 2026 the
founder asked to see trades drawn before deciding whether people can offer and accept them in the apps.

Today the server knows trades, but no app can start or answer one. The pictures show what the server can do now. Where one shows more than
that, or a person would expect more, [What the server cannot do yet](#what-the-server-cannot-do-yet) says so.

| What you need | Where |
|---|---|
| A picture of every screen | [`screens/`](screens) |
| The same screens as pages, with exact sizes, colors and words | [`pages/index.html`](pages/index.html). Open it from a checkout; no server needed |

A picture and its page share a name: `screens/accept-look-iphone.png` is `pages/accept-look-iphone.html`. An app would use its own tokens for the
colors and sizes, never the raw values.

The people, things, prices and dates are made up. Theo sells a walnut floor lamp for $60. Mara offers an oak step stool and $20 for it.

## The four steps, on iPhone

| 1. Offering | 2. Accepting | 3. Completing | 4. Calling off |
|---|---|---|---|
| ![Offering a trade](screens/offer-whole-iphone.png) | ![Looking at an offer](screens/accept-look-iphone.png) | ![Saying that you swapped](screens/finish-ask-iphone.png) | ![Calling it off](screens/off-ask-iphone.png) |

**1. Offering**

| Screen | What happens |
|---|---|
| [offer-switch-iphone](screens/offer-switch-iphone.png) | The seller says that an item is open to trades, and what they'd like |
| [offer-item-iphone](screens/offer-item-iphone.png) | Somebody else's item. "Make offer" stays the one button |
| [offer-money-iphone](screens/offer-money-iphone.png) | It opens on money, as today. "A trade" stands beside it |
| [offer-choose-iphone](screens/offer-choose-iphone.png) | A trade: which of my things. Nothing can be sent before one is picked |
| [offer-whole-iphone](screens/offer-whole-iphone.png) | The same sheet, whole: things, money if I like, a note |
| [offer-sent-iphone](screens/offer-sent-iphone.png) | After sending: what I give, what I get, and the way to take it back |
| [offer-back-iphone](screens/offer-back-iphone.png) | Taking it back before an answer |

**2. Accepting**

| Screen | What happens |
|---|---|
| [accept-own-iphone](screens/accept-own-iphone.png) | The owner taps the notice and lands on their own item |
| [accept-list-iphone](screens/accept-list-iphone.png) | Their list of offers, with the trade below the offers of money |
| [accept-look-iphone](screens/accept-look-iphone.png) | The offer with both sides, and what a yes does |
| [accept-yes-theo-iphone](screens/accept-yes-theo-iphone.png) | After the yes, for the owner |
| [accept-yes-mara-iphone](screens/accept-yes-mara-iphone.png) | After the yes, for the one who offered |
| [accept-decline-iphone](screens/accept-decline-iphone.png) | Saying no asks first, as today |
| [accept-no-iphone](screens/accept-no-iphone.png) | After a no, for the one who offered |

**3. Completing**

| Screen | What happens |
|---|---|
| [finish-ask-iphone](screens/finish-ask-iphone.png) | One of the two says that they swapped. That finishes it for both |
| [finish-other-iphone](screens/finish-other-iphone.png) | What the other one finds, with the review |
| [finish-review-iphone](screens/finish-review-iphone.png) | The review, the same screen as after a sale |
| [finish-done-iphone](screens/finish-done-iphone.png) | The end |

**4. Calling off**

| Screen | What happens |
|---|---|
| [off-ask-iphone](screens/off-ask-iphone.png) | Either of them can, after a yes and until it is completed |
| [off-after-iphone](screens/off-after-iphone.png) | The one who called it off |
| [off-other-iphone](screens/off-other-iphone.png) | What the other one finds |
| [off-sold-iphone](screens/off-sold-iphone.png) | Marking the item as sold during a trade ends the trade, so it asks first. Putting it away or back on sale does the same |
| [off-other-sold-iphone](screens/off-other-sold-iphone.png) | What the other one finds after that |

[notices-iphone](screens/notices-iphone.png) has every notice the server sends about a trade, in its own words, and who gets it.

## Every size

| | Offering | The offer | After the yes | We've swapped | Call it off |
|---|---|---|---|---|---|
| iPhone | [offer-whole-iphone](screens/offer-whole-iphone.png) | [accept-look-iphone](screens/accept-look-iphone.png) | [accept-yes-theo-iphone](screens/accept-yes-theo-iphone.png) | [finish-ask-iphone](screens/finish-ask-iphone.png) | [off-ask-iphone](screens/off-ask-iphone.png) |
| Android | [offer-whole-android](screens/offer-whole-android.png) | [accept-look-android](screens/accept-look-android.png) | [accept-yes-theo-android](screens/accept-yes-theo-android.png) | [finish-ask-android](screens/finish-ask-android.png) | [off-ask-android](screens/off-ask-android.png) |
| Website on a phone | [offer-whole-web-phone](screens/offer-whole-web-phone.png) | [accept-look-web-phone](screens/accept-look-web-phone.png) | [accept-yes-theo-web-phone](screens/accept-yes-theo-web-phone.png) | [finish-ask-web-phone](screens/finish-ask-web-phone.png) | [off-ask-web-phone](screens/off-ask-web-phone.png) |
| Website on a computer | [offer-whole-web](screens/offer-whole-web.png) | [accept-look-web](screens/accept-look-web.png) | [accept-yes-theo-web](screens/accept-yes-theo-web.png) | [finish-ask-web](screens/finish-ask-web.png) | [off-ask-web](screens/off-ask-web.png) |
| iPad, sideways | [offer-whole-ipad](screens/offer-whole-ipad.png) | [accept-look-ipad](screens/accept-look-ipad.png) | [accept-yes-theo-ipad](screens/accept-yes-theo-ipad.png) | as on iPhone, in a centered card | as on iPhone, in a centered card |
| iPhone Duo, open | [offer-whole-duo](screens/offer-whole-duo.png) | [accept-look-duo](screens/accept-look-duo.png) | [accept-yes-theo-duo](screens/accept-yes-theo-duo.png) | as on iPhone, on one side of the fold | as on iPhone, on one side of the fold |

After sending: [Android](screens/offer-sent-android.png), [website on a phone](screens/offer-sent-web-phone.png). Any screen that isn't named for a
platform is the same there as on iPhone.

## Moments that need care

| Screen | What happens |
|---|---|
| [care-nothing-to-offer](screens/care-nothing-to-offer.png) | I have nothing of my own on sale |
| [care-gone](screens/care-gone.png) | The owner taps Accept, but something in the trade was sold or taken down meanwhile |
| [care-sold-meanwhile](screens/care-sold-meanwhile.png) | The item I made an offer for was sold |
| [care-two-offers](screens/care-two-offers.png) | Two trades for one item, one of them accepted |
| [care-cannot-finish](screens/care-cannot-finish.png) | Finishing, when something in the trade isn't kept for it any more |
| [care-cannot-finish-blocked](screens/care-cannot-finish-blocked.png) | Finishing, after one of the two has blocked the other |
| [care-kept](screens/care-kept.png) | An item that is kept for somebody else |
| [care-not-available](screens/care-not-available.png) | One of the two has blocked the other. It never says who |
| [care-dark](screens/care-dark.png) | Dark mode |
| [care-large-text-offer](screens/care-large-text-offer.png), [care-large-text-look](screens/care-large-text-look.png), [care-large-text-yes](screens/care-large-text-yes.png) | Very large text, a little over twice the usual size. The iPhone goes to about three times |

An offer that ran out isn't drawn: no offer does today.

## What every platform would have to do

One list for the web, iOS and Android.

**Offering**
- [ ] "A trade" shows only on an item that is open to trades. Every other item keeps today's offer of money.
- [ ] "Make offer" still opens on money.
- [ ] Only my own things that are on sale can be chosen, one or more. A long list gets a search field.
- [ ] Money is my own addition, and the sheet says that I hand it over myself. Pantopus moves none of it.
- [ ] My thing stays on sale until the yes, and the sheet says so.
- [ ] I can take my offer back until there is an answer.

**Accepting**
- [ ] Both sides always read from the reader: "You give" first, "You get" second.
- [ ] A trade stands in the same list as offers of money. Under "Highest offer" the money comes first, then the trades, newest first.
- [ ] The owner can open each offered thing's own page, and ask a question, before they answer.
- [ ] A no asks first.
- [ ] Before the yes the owner reads what a yes does. After it both items are kept and off sale.
- [ ] When something in it is gone, nothing changes and the owner reads why.

**Completing**
- [ ] The question names what each of them has now, and says that one yes finishes it for both people.
- [ ] "Message" is the button that stands out. "We've swapped" can't be undone, so it is the quieter one and asks first.
- [ ] When the server refuses, the trade can still be called off from there.
- [ ] Each of them is asked for a review, on today's review screen.

**Calling off**
- [ ] Either of the two can until it is completed. It asks first, and says that the other one is told.
- [ ] Everything in it is on sale again at once.
- [ ] Marking an item as sold, putting it away or putting it back on sale during a trade asks first, because it ends the trade.

**Everywhere**
- [ ] Nothing says or suggests that Pantopus checks, insures or guarantees a trade.
- [ ] Both people see the same state, also after a relaunch.
- [ ] Nothing that is on these screens today is lost, and there is no new tab.

## What the server cannot do yet

| In the pictures | What is missing |
|---|---|
| A review after **every** trade | Each person can leave one review of a trade, ever. After a second trade the server says that they already reviewed it |
| "Open to trades" on an item, what the seller would like, and "A trade" in the offer | The server stores both, but doesn't send them back in the Marketplace or on an item's page, and the web's form always saves "no" |
| Name, picture and profile beside a trade | The server sends only an account number with a trade. Offers of money already come with a name |
| The trade on **my own** thing's page | A trade is found only from the item that was asked for. The page of the stool can't say that it is kept for this trade |
| Whether something in an offer is gone, before the owner taps Accept | It is known only at the tap, so that is how [care-gone](screens/care-gone.png) is drawn |
| The notice "Trade ended" | It comes with a change that isn't merged yet ([#8403](https://github.com/WangPantopus/amber-lattice-4729/pull/8403)) |

The notices are drawn in the server's own words. They say "proposal" where the screens say "offer", and "accepted" and "declined" name neither the
person nor the thing. Better words are a small change on the server.

Things people may expect that aren't drawn, because the server has nothing for them:

- **All my trades in one place.** There is no list across items.
- **An end date.** An offer stays open until somebody answers it or takes it back.
- **A yes from both at the end.** One tap finishes it for both, and it can't be undone.
- **A counteroffer.** The way is a no, or taking it back, and a new offer.
- **Money from the owner's side.** Only the person who offers can add some.
- **A place and a time.** The two agree in a message.
- **A notice when an offer is taken back**, when an item was sold before an answer, or when something in an open offer was changed. An offer for
  a sold item stays open, and can be accepted if the item comes back on sale.
- **Finishing after a block.** If one of the two blocks the other after a yes, the trade can only be called off.
- **The other offers.** When one is accepted, the rest stay open, but none can be accepted while the item is kept.
