# Trading one thing for another

The founder approved these pictures on December 31, 2026, for the website, iPhone and Android, with one change: **a trade is finished only when both
people say that they swapped, and only then come the reviews.** When only one of them says it and the other one never answers, it ends as swapped
7 days after that word, without reviews. An offer that nobody answers ends after 7 days.

No app can start or answer a trade yet. What the apps ask the server for, and what it answers, is in [`api.md`](api.md).

| What you need | Where |
|---|---|
| A picture of every screen | [`screens/`](screens) |
| Every request and answer | [`api.md`](api.md) |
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
| [finish-ask-iphone](screens/finish-ask-iphone.png) | One of the two says that they swapped |
| [finish-waiting-iphone](screens/finish-waiting-iphone.png) | They wait for the other one, and can take it back until there is an answer. The card names the day on which it counts as swapped |
| [finish-confirm-iphone](screens/finish-confirm-iphone.png) | The other one gets a notice and is asked: "Yes, we've swapped" or "Not yet", with the same day |
| [finish-off-iphone](screens/finish-off-iphone.png) | Calling off, after one of them said "swapped" |
| [finish-done-iphone](screens/finish-done-iphone.png) | Both said yes: done, with the review |
| [finish-review-iphone](screens/finish-review-iphone.png) | The review, the same screen as after a sale |
| [finish-reviewed-iphone](screens/finish-reviewed-iphone.png) | The end |
| [finish-alone-iphone](screens/finish-alone-iphone.png) | Nobody confirmed for 7 days: the one who said it, on their own item |
| [finish-alone-other-iphone](screens/finish-alone-other-iphone.png) | The same for the one who never answered, on their own item |
| [finish-alone-back-iphone](screens/finish-alone-back-iphone.png) | Putting it back on sale asks first |

After "Not yet" the first one's word is gone. They get a notice, and their screen is the one from after the yes again.

**4. Calling off**

| Screen | What happens |
|---|---|
| [off-ask-iphone](screens/off-ask-iphone.png) | Either of them can, after a yes and until it is completed |
| [off-after-iphone](screens/off-after-iphone.png) | The one who called it off |
| [off-other-iphone](screens/off-other-iphone.png) | What the other one finds |
| [off-sold-iphone](screens/off-sold-iphone.png) | Marking the item as sold during a trade ends the trade, so it asks first. Putting it away or back on sale does the same |
| [off-other-sold-iphone](screens/off-other-sold-iphone.png) | What the other one finds after that |

[notices-iphone](screens/notices-iphone.png) has every notice about a trade, and who gets it.

## Every size

| | Offering | The offer | After the yes | We've swapped | The other one is asked | Call it off |
|---|---|---|---|---|---|---|
| iPhone | [offer-whole-iphone](screens/offer-whole-iphone.png) | [accept-look-iphone](screens/accept-look-iphone.png) | [accept-yes-theo-iphone](screens/accept-yes-theo-iphone.png) | [finish-ask-iphone](screens/finish-ask-iphone.png) | [finish-confirm-iphone](screens/finish-confirm-iphone.png) | [off-ask-iphone](screens/off-ask-iphone.png) |
| Android | [offer-whole-android](screens/offer-whole-android.png) | [accept-look-android](screens/accept-look-android.png) | [accept-yes-theo-android](screens/accept-yes-theo-android.png) | [finish-ask-android](screens/finish-ask-android.png) | [finish-confirm-android](screens/finish-confirm-android.png) | [off-ask-android](screens/off-ask-android.png) |
| Website on a phone | [offer-whole-web-phone](screens/offer-whole-web-phone.png) | [accept-look-web-phone](screens/accept-look-web-phone.png) | [accept-yes-theo-web-phone](screens/accept-yes-theo-web-phone.png) | [finish-ask-web-phone](screens/finish-ask-web-phone.png) | [finish-confirm-web-phone](screens/finish-confirm-web-phone.png) | [off-ask-web-phone](screens/off-ask-web-phone.png) |
| Website on a computer | [offer-whole-web](screens/offer-whole-web.png) | [accept-look-web](screens/accept-look-web.png) | [accept-yes-theo-web](screens/accept-yes-theo-web.png) | [finish-ask-web](screens/finish-ask-web.png) | [finish-confirm-web](screens/finish-confirm-web.png) | [off-ask-web](screens/off-ask-web.png) |
| iPad, sideways | [offer-whole-ipad](screens/offer-whole-ipad.png) | [accept-look-ipad](screens/accept-look-ipad.png) | [accept-yes-theo-ipad](screens/accept-yes-theo-ipad.png) | as on iPhone, in a centered card | [finish-confirm-ipad](screens/finish-confirm-ipad.png) | as on iPhone, in a centered card |
| iPhone Duo, open | [offer-whole-duo](screens/offer-whole-duo.png) | [accept-look-duo](screens/accept-look-duo.png) | [accept-yes-theo-duo](screens/accept-yes-theo-duo.png) | as on iPhone, on one side of the fold | [finish-confirm-duo](screens/finish-confirm-duo.png) | as on iPhone, on one side of the fold |

Nobody confirmed: [Android](screens/finish-alone-android.png), [website on a phone](screens/finish-alone-web-phone.png),
[website on a computer](screens/finish-alone-web.png). Waiting for the other one: [Android](screens/finish-waiting-android.png), [website on a phone](screens/finish-waiting-web-phone.png),
[website on a computer](screens/finish-waiting-web.png). After sending: [Android](screens/offer-sent-android.png), [website on a phone](screens/offer-sent-web-phone.png). Any screen that isn't named for a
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

An offer that ran out isn't drawn. The one who made it finds a card like [accept-no-iphone](screens/accept-no-iphone.png): "Your trade offer ended",
"Theo didn't answer within 7 days. Your oak step stool is still on sale."

## What every platform would have to do

One list for the web, iOS and Android.

**Offering**
- [ ] "A trade" shows only on an item that is open to trades. Every other item keeps today's offer of money.
- [ ] "Make offer" still opens on money.
- [ ] Only my own things that are on sale can be chosen, one or more. A long list gets a search field.
- [ ] Money is my own addition, and the sheet says that I hand it over myself. Pantopus moves none of it.
- [ ] My thing stays on sale until the yes, and the sheet says so.
- [ ] I can take my offer back until there is an answer. After 7 days without one it ends, and I get a notice.

**Accepting**
- [ ] Both sides always read from the reader: "You give" first, "You get" second.
- [ ] A trade stands in the same list as offers of money. Under "Highest offer" the money comes first, then the trades, newest first.
- [ ] The owner can open each offered thing's own page, and ask a question, before they answer.
- [ ] A no asks first.
- [ ] Before the yes the owner reads what a yes does. After it both items are kept and off sale.
- [ ] When something in it is gone, nothing changes and the owner reads why.

**Completing**
- [ ] "Message" is the button that stands out. "We've swapped" is the quieter one, and asks first.
- [ ] The first word finishes nothing: everything stays off sale and kept. Who said it sees that the other one is asked, and can take it back.
- [ ] The other one gets a notice, and finds the question on the item's page: "Yes, we've swapped" or "Not yet".
- [ ] A yes finishes it: everything is marked sold, and each is asked for a review. "Not yet" clears the first one's word and tells them.
- [ ] Two yeses at the same moment finish it once. The same person twice is one yes.
- [ ] No review before both yeses.
- [ ] While one yes waits, both read the day on which it counts as swapped without an answer, in their own time zone. The notice and both
      reminders, after 1 day and after 3 days, say it too.
- [ ] After 7 days without an answer it ends as swapped: everything is marked sold, both get a notice, and nobody can leave a review. The card
      gives the reason. Taking the word back or "Not yet" stops the clock.
- [ ] After that end only, my own item has "Put it back on sale" while it is sold, and asks first. It isn't on the other one's item, and not on
      a trade that both confirmed. The trade stays finished.
- [ ] When the server refuses, the trade can still be called off from there.

**Calling off**
- [ ] Either of the two can until it is completed. It asks first, and says that the other one is told. If one of them already
      said "swapped", the question says so.
- [ ] Everything in it is on sale again at once.
- [ ] Marking an item as sold, putting it away or putting it back on sale during a trade asks first, because it ends the trade.

**Everywhere**
- [ ] Nothing says or suggests that Pantopus checks, insures or guarantees a trade.
- [ ] Both people see the same state, also after a relaunch.
- [ ] Nothing that is on these screens today is lost, and there is no new tab.

## Not part of this

A counteroffer, a list of all my trades, a place and a time to meet, and money from the owner's side.
