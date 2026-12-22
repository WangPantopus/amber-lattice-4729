# The New Year card

December 22, 2026. The founder asked for cards for every occasion, not just Christmas, and said to start building. New Year goes first: one page to make a card on, and a card that stays sealed until midnight on New Year's Eve, wherever its reader is.

## What it does

**Making one (`/cards/new-year`, signed in or not).** Five pictures to choose from, then the maker every card without an account is made with: written on its back, signed, sealed on the table by hand, and handed on by its link. "Opens at midnight" is on from the start and can be turned off, and then the card opens as soon as its link is sent. From January 1 the page, and everything that leads to it, says so in other words and the switch is gone. Pantopus emails and texts nobody.

**Waiting for it (`/c/<code>`).** A street at night with its windows lit, the sealed envelope, and the time left until midnight where the reader is. "Remind me at midnight" puts it in their calendar with an alert (`/c/<code>/reminder`, a calendar file at midnight on whatever clock their phone shows). "Send Ana one too" starts a card for its sender. The last minute counts down by the second.

**Midnight.** The number turns into the year, the fireworks start and the card can be opened, on the table every card opens on. With less motion asked for, the fireworks hang still. A reader who comes later finds it ready to open.

**The way in.** Its stamp at the top of `/cards`, and a row under "Send a Christmas card" on the website's Mail screen while the day is near (changed with the [cards for any day](../any-day-cards-2026-12-22/README.md)).

The pictures are three museum paintings the Christmas cards have too, each with a line of its own for the day, and two drawn for this and labelled "Picture made with AI". The envelope has its own stamp and postmark, since the usual postmark says Christmas. A postmark now prints the year a card was mailed: a New Year card is mailed in December for the year it brings in.

## How it works

- `backend/services/cardOccasions.js` has a row per occasion: its name, the line under its picture, its pictures, the days it can be sent and the day its cards may stay sealed until. A new occasion is a new row there, its words in `frontend/apps/web/src/components/mailbox/cards/cardOccasions.ts`, and its pictures.
- A card says which occasion it is for (`mail_extracted.card.occasion`), and that comes before its picture when anything asks what kind of card it is.
- The seal is the server's. Until midnight in the time zone the reader's page gives, it answers with no words, no picture and no hint of either; without a time zone it goes by the sender's midnight. The answer carries the server's own clock, so a phone set to the wrong time still opens the card on time. Someone who sets their phone to a time zone where it is already midnight can open it then, as they could by being there.
- It opens on the website alone and can't be saved to a mailbox (409 `CARD_WEB_ONLY`): the app builds in the stores print "CHRISTMAS" on a card they don't know and say every sealed card opens on Christmas morning.
- No new table and no migration. It is stored as any card made without an account is, and everything that protects those protects these: no web address, email or phone number in it, the reader is told nobody checked who signed it, and anyone with the link can report it, which closes it.
- One network can now open 120 cards in 15 minutes (it was 30) and one card can be opened 200 times an hour (it was 30), so a houseful on one Wi-Fi, or a family's group chat, can all open theirs at midnight.

## The switch

`CARD_OCCASIONS=0` on the server takes the page away and stops new cards; cards already made keep opening. It is on otherwise, and counts only while `CARD_GUEST_SEND` is on. The website also needs the launch key `card_table`. The page can be used from December 22 to January 10, by the sender's clock; after that it goes to `/cards`.

## Counting

The admin Funnel page has a line for New Year cards alone: looked, wrote, sealed, made, handed on, opened, taken back and reported. They are in the totals above it too.
