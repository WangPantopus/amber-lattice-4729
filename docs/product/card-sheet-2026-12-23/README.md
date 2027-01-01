# The sheet: "What's it for?"

December 23, 2026. The founder asked that anyone who comes for one card gets straight to it, as Pantopus grows from Christmas cards to about forty occasions. Of three designs they picked this one, "The sheet". The same day they picked how it begins: "Real cards first". It is on the website and in the iPhone and Android apps.

## What it does

`/cards` is one page with every occasion on it, on cream paper. Choosing is on cream; writing and sealing are on the dark table, on the card's own page. At the top stand real cards, under them a stamp for every other occasion. A tap on either opens that card's own page.

- **A box** at the top finds a card from what people type: "birthday card for my sister", "xmas", "new address", "mom", with small spelling mistakes. The best answer is large, with "Write this card". The Back button brings back what was typed.
- **Coming up** shows at most three days that are near, as real cards, soonest first. Each day has its own lead: Christmas 45 days, Valentine's 30, New Year 14. A day stays until it's over. With nothing near, the row isn't drawn.
- **Any day** has two real cards in every season: Birthday, and **Your own picture**, which opens the card for any occasion on an empty frame with "Choose your photo".
- **A real card** opens its page on the picture that was tapped, and lies down on the table there. "Picture made with AI" stands under one that was.
- **More cards** has a stamp for every occasion that isn't a real card above. From twenty occasions on, the stamps stand in groups instead: Any day, With care, Big moments, Days of the year. There Coming up holds copies. A hard day's card (`quiet`) isn't among them: while there are few it has a grey row of its own under the stamps, and "With care" is its group once there are many.
- **Something else,** the pencil stamp, takes the sender's own words ([a card for any occasion](../any-day-cards-2026-12-22/README.md)).

**Occasions with no card of their own yet.** The search knows all forty from the start. "Graduation" offers the card for any occasion with "Happy graduation" written under the picture, which the sender can change. So nobody's search ends with nothing.

**A hard day.** Someone who types that a person died is never offered those words on a stamp, and the name they typed isn't put on the envelope, since it may be the one who died. They get the sympathy card, or for a day with no card of its own yet, a page with a quiet picture and quiet words around it. Which rows these are is `mourns` in the server's list. Quiet occasions are never in Coming up.

**When a day is over** its cards come down (the founder, December 23, 2026: "we take Christmas cards down after 12/31"): no stamp on the sheet until they can be sent again. The box still finds them ("Back in November"), and their page keeps its address. `/cards/new-year` in February says "Put away until December", offers a reminder for the person's own calendar, and leads to a card for any day. For the few days a late card can still be sent, the stamp says "Until Jan 10".

**Christmas has a page of its own,** `/cards/christmas`, with everything `/cards` had: the collections, the sample card, what sending costs. The extra thank-you cards are under the maker on `/cards/thank-you`.

## Ways in, on the website

| Where | What it does |
|---|---|
| Mail, under "Send a Christmas card" | Four stamps, each straight to its card: the days that are near, then Birthday, Thank you and the pencil. "All the cards" opens the sheet |
| Search | "Birthday card for my sister", "sympathy card" or just "Valentine's Day" answers with that card, over the businesses. "Gift card" and "business cards" don't |
| The homepage's "Send a card" | Three stamps, the near days first, each straight to its card |
| Pantopus AI | Knows the cards by name, and puts a button to the right one under its answer |
| After a get-together | "Send Ana a thank-you card" opens the thank-you card with Ana's name |

"Send a Christmas card" itself still leads members to their own maker, with photo, voice and stamps.

## In the iPhone app

"Send a card" is the same sheet, drawn by the app from the same list, on the card screens' own cream desk. It asks for no Face ID, since nothing on it is anyone's mail.

- **Ways in:** four stamps in Mail under the Christmas cards, each straight to its card, with "See all"; a search for a card ("birthday card for my sister"), in "Order, book & shop" and across Pantopus; and Pantopus AI's buttons.
- **A tap** on Christmas opens the app's own card screens. Every other card opens its page from the website inside the app, under the app's own bar: written, sealed, shared and taken back there exactly as on pantopus.com. So a new occasion reaches the app the day it is on the website.
- **Cards you made here,** at the end of the sheet, brings back the links. Only that phone has them. They go when the account signs out or is deleted, as everything Pantopus saved on the phone does: the cards keep working, but can't be taken back any more. The question before signing out says so to someone who made one.
- With large type the stamps stand three or two across instead of four.
- **On an iPad** the sheet and a card's page fill the window, as the Christmas cards do; on the open Duo they take their half beside Mail. What is typed and a card half made stay when the device is turned or folded.

**"Send a card" is under +** too (the founder, December 23, 2026), on all three apps: a tile of "Create or ask" on Today, a row of the new Pulse's own +. It opens the sheet. The menu's row stays the Christmas cards', and goes when they do.

## How it works

- `backend/services/cardSheet.js` is the list: a row for each occasion, with its name, place, days, lead, and the words people type for it. `GET /api/mailbox/cards/designs` sends it as `sheet`, for the website and for the apps, so a new kind, day or word needs no app build.
- `GET /api/mailbox/cards` sends the same `sheet` to someone signed in, by their own clock: Mail, search and the apps read it there.
- Each occasion's `picture` there is its real card: the one its own page opens on, unless the row names another of that page's (Birthday, Christmas). `own_picture` is there while a card can have its sender's own.
- The address can say which picture a card's page opens on: `/cards/birthday?picture=thank-you-27`, and `/cards/any-occasion?picture=yours` for one's own.
- `CardSheet.tsx` draws it, `cardSearch.ts` has the dates and the search, `stampTravel.ts` moves the tapped card or stamp to its place on the next page. `CardAnswer.tsx` is search's answer, `StampsRow` in `SendCardRow.tsx` is Mail's. All in `frontend/apps/web/src/components/mailbox/cards`.
- The words for the card for any occasion, and a name like "Mom" for the envelope, go to the next page in the browser's own storage for that tab.
- From a server without `sheet`, the page is made from the occasions that answer has. With `CARD_OCCASIONS=0`, or without the website's `card_table` key, `/cards` leads to `/cards/christmas`.
- The iPhone: `CardSheetView` and what is beside it in `Features/Mailbox/HolidayCards/Sheet`. `CardSheetSearch.swift` and `CardSheetDays.swift` are `cardSearch.ts` in Swift, and Android has them in Kotlin: **a change to one is a change to all three.** `CardPageView` shows a card's page. It marks the page (`<html data-app="ios">`, which puts away the website's own links out), hands over the words and the name in that page's own storage, and opens links that leave the cards in the phone's browser sheet. `/cards/made` is the page behind "Cards you made here".
- The assistant's buttons are `pantopus://cards` and `pantopus://cards/<page>` (`services/ai/appGuide.js`), only for a client that lists `card_sheet` among what it can show.

## In the Android app

"Send a card" is the same sheet, drawn by the app from the same list, on the card screens' own cream desk. It asks for no fingerprint, since nothing on it is anyone's mail.

- **Ways in:** four stamps in Mail under the Christmas cards, each straight to its card, with "See all"; a search for a card ("birthday card for my sister"), in "Order, book & shop" and across Pantopus; and Pantopus AI's buttons (`pantopus://cards`, `pantopus://cards/<page>`).
- **A tap** on Christmas opens the app's own card screens. Every other card opens its page from the website inside the app, under the app's own bar: written, sealed, shared and taken back there exactly as on pantopus.com. So a new occasion reaches the app the day it is on the website.
- **What Android's web view lacks** the app gives the page: sharing, printing, and saving. A picture goes to the phone's photos, a birthday to its calendar app. The page is kept while the phone is turned or folded, so a card half made stays.
- **Cards you made here,** at the end of the sheet, brings back the links. Only that phone has them. They go when the account signs out or is deleted: the cards keep working, but can't be taken back any more, and the question before signing out says so. Android's web view has one storage for the whole app, so a page that still finds another account's cards there clears them first.
- **The website's own `/cards` links** go on to the browser, though Android hands the app every pantopus.com link: one can carry its sender's words and invite.

The code is in `ui/screens/mailbox/cards/sheet`. `CardSheetSearch.kt` and `CardSheetDays.kt` are `cardSearch.ts` in Kotlin, and the iPhone has them in Swift: **a change to one is a change to all three.** `CardPage.kt` is a card's page, `CardPageScript.kt` what it is told (`<html data-app="android">` puts away the website's own links out), and `/cards/made` the page behind "Cards you made here".
## Privacy

What someone types in the box is matched on their own device, on the website and in the apps. The words aren't sent, logged, counted or put in an address.

When a search ends on an occasion with no card of its own, one thing is counted: which of our forty occasions it was, or "something we don't list". It is sent without the visitor's number, so it says what is missing and not who missed it.

## Learning from it

The admin Funnel page has a line for `/cards`: how many came, how many left without opening a card, and what was looked for that has no card of its own yet, most often first. That list is the order to build the missing occasions in.

## To add an occasion

1. Its card: a row in `cardOccasions.js`, its words in `cardOccasions.ts`, its art in `draw-occasion-art.mjs`.
2. Its `stamp` and `line` on the row `cardSheet.js` already has for it, and a `picture` if its real card isn't the first of its page's. It then moves from the search to the sheet by itself.
3. The [search guide](../../seo/README.md)'s checklist.

## Every year

`days` in `cardSheet.js` has 2027 and 2028. An occasion whose own row in `cardOccasions.js` isn't renewed stays put away.
