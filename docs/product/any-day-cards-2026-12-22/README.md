# Cards for any day

December 22, 2026. The founder asked for cards for every occasion. The [New Year card](../new-year-card-2026-12-22/README.md) was the first; this round adds birthday, thank-you, "We've moved" and Valentine's Day. All of them are on the website only, made on one page and sent by link, with no account for either person.

## What it does

**Where they are.** Since December 23, `/cards` is [the sheet](../card-sheet-2026-12-23/README.md): a stamp for each kind of card and a box that finds one. Christmas cards have a page of their own, `/cards/christmas`. The website's Mail screen has one row for all of these: the next holiday from three weeks before it, otherwise "Cards for any day". The homepage's card demo ends with "Write one like this".

| Page | Opens | What its reader does |
|---|---|---|
| `/cards/birthday` | Right away, or at 7 a.m. on a day its sender picks, up to 60 days ahead | Blows out a candle |
| `/cards/thank-you` | Right away | Taps the envelope |
| `/cards/weve-moved` | Right away | Turns a key and the door opens |
| `/cards/valentines-day` | At 7 a.m. on February 14, or right away if its sender says so. It can be sent through that day | Presses and holds a kiss |
| `/cards/any-occasion` (December 23) | Right away, or at 7 a.m. on a day its sender picks, up to 60 days ahead | Taps the envelope |
| `/cards/sympathy` (December 23) | Right away | Taps the envelope |
| `/cards/lunar-new-year` (December 23) | At 7 a.m. on New Year's morning, or right away if its sender says so | Takes it with both hands ([its own document](../red-envelope-2026-12-23/README.md)) |

**Making one.** Pick a front, write on the back (a few beginnings are offered, never a finished note), sign it, seal it by hand, send the link. "See how it opens" plays the real opening with a sample card.

**Your own picture.** The first tile, "Yours", opens the phone's own photo picker, then the studio signed-in people make a photo card in: move it, zoom it, choose its shape, one of three frames and a line under it. Nothing leaves the device before the card is sealed; the picture goes with the card in one request. The reader sees "Tap to view Ana's photo" first, since nobody has checked who Ana is.

**Opening one (`/c/<code>`).** The page says what it is and who signed it, over the one thing to do. Every opening has a plain button too, and the candle and the key can be skipped. Then the card lies on the table that every card uses. With less motion asked for, it opens straight away. A birthday card offers "Thank Ana", which starts a thank-you card.

**A sealed card.** Its page is the shut envelope, stamped with the day, with how long is left and a calendar file. The day and hour are by the reader's own clock. Until then the server sends no words, no picture and no hint of either.

**Keeping one.** "Save or print" is there for the sender once a card is sealed (Christmas cards made without an account too) and for the reader once it's opened (its link stops after 90 days). The picture is the card lying open, front beside note, with a new address under it. The print is one US Letter sheet on one side: fold the top half back, then the left half back, and it's a card 4¼ by 5½ inches that fits an A2 envelope, cover in front and note inside. A card with the sender's own picture offers it only once its reader has chosen to see that picture. "Remind me next year", after a birthday card, puts the birthday in the sender's own calendar every year, with alerts a week before and that morning: the day the card opens on, or the one they give when it has none. All of it is made on the device: no name, note, address or day goes anywhere.

**The new address.** "We've moved" is the one card where the address is the message. The sender types it on a slip, and can leave it out. The reader sees it beside the card once it's turned over, with a Copy button. It is never on the page before the card is opened, in the link's preview, in a log or in a count, and the maker is told that anyone with the link can read it.

**A card for any occasion.** Whatever has no card of its own: its sender says what it's for in up to 40 letters ("Good luck, Mina", "Quinceañera"), and the words are written under the picture, over a small "FOR YOU". Left empty, the picture keeps its own line. The words are kept beside the note in the card's private copy, so nothing shows them before the card is opened: the link, its preview and its page say only that it's a card. It opens plainly, since it may be for a hard day.

**A sympathy card.** For someone who has lost a person, and quiet from end to end: a slate envelope with a candle stamp, one tap, and nothing on it moves. Four of its six pictures are paintings, and they come first. The rules it is written by, for whoever changes a word of it:

- Never explain the loss or give advice: no "at least", "a better place", "everything happens for a reason" or "stay strong".
- Nothing asks its reader to answer. The card says none is needed, offers no "send one back", and nobody is told whether it was opened.
- It is never put forward: not in "Coming up", not on the homepage, not in `/cards`' description. On the sheet it stands in a grey row of its own.
- A search never puts a name on it. "My dad passed away" isn't a card for Dad (`mourns` in `backend/services/cardSheet.js`, read by all three searches).
- What to write is one answer on its page: name the person who died, tell one thing you remember, say so if you have no words, offer something with a day. And it is never too late.

## How it works

- `backend/services/cardOccasions.js` has a row for each: its days, the hour it opens (`sealed_hour`), how far ahead its sender may choose a day (`pick_days`), whether it can carry an address (`address`), whether its sender says what it's for (`own_words`, how many letters) and which kind of card answers it (`reply`). Its words are in `frontend/apps/web/src/components/mailbox/cards/cardOccasions.ts`.
- The reader's page is `CardDay.tsx` and what they do is `DayScenes.tsx`; New Year keeps its own page.
- A card's link works for 90 days from the day it can be opened.
- They are stored as any card made without an account is, and everything that protects those protects these. No new table and no migration.
- Keeping a card is `CardKeep.tsx`; both pictures are drawn by `sharePicture.ts` (`drawKeepsake`, `drawPrintSheet`). An iPhone prints a web page small, with its link and the date under it, so there the sheet goes to the phone's own list as a PDF (`letterPdf.ts`), where Print is; a computer prints the picture.
- A sender's own picture is `services/guestCardPhoto.js`. A `File` row needs an account, so there is none: it is one private object whose name begins with the card's id, and the card's private copy says the rest. It is cleaned as every card photo is, read only with the link once the card can be opened, and removed on take-back or by the nightly card media cleanup after the card's 90 days. The picture on a reported card stays until then: look in `CARD_MEDIA_BUCKET` under `card-guest-photo/<card id>_`. Pictures aren't screened; "Report this card" closes one at once.
- They open on the website alone and can't be saved to a mailbox: the app builds in the stores print "CHRISTMAS" on a card they don't know.
- The thank-you cards people send from the app (`thank_you`) are a different kind and haven't changed. This one is `thanks`.

## The pictures

Each kind has two drawings, the picture on its stamp and a front door, and four museum paintings that other cards already use, each with a line of its own. An envelope that isn't cream (`envelope` on the row) is the cream one in other colours: a valentine's `blush`, a sympathy card's `mist` with its lining and seal in slate. The drawings, stamps, envelopes, link pictures and the parts that move all come from `frontend/apps/web/scripts/draw-occasion-art.mjs`. An AI drew them, and the page says "Picture made with AI" under each.

## The switch

`CARD_OCCASIONS=0` on the server takes every page away and stops new cards; cards already made keep opening. It is on otherwise, and counts only while `CARD_GUEST_SEND` is on. `CARD_GUEST_PHOTO=0` takes away only the sender's own picture, which also needs the launch key `holiday_card_memories`. The website also needs the launch key `card_table`.

## Every year

`year`, `opens_on`, `closes_on` and `sealed_day` on the New Year and Valentine's rows are for 2027. Each needs its next dates before it can be sent again, and its words and picture where they name the year.
