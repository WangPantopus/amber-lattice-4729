# Cards for every occasion: where it stands, and what comes next

> **Since December 23, 2026.** "The next job" below is done: the founder picked [the sheet](../card-sheet-2026-12-23/README.md), and it is on the website and in the iPhone and Android apps. The two sections on where people find a card and what gets in the way describe what was there before it. Next in their order is the red envelope ("After that"): ask the founder before starting it.

Handoff, December 22, 2026, for the next session and for the founder. It builds on three pages: [cards without an account](../cards-without-an-account-2026-12-21/README.md), [the New Year card](../new-year-card-2026-12-22/README.md) and [cards for any day](../any-day-cards-2026-12-22/README.md).

## What we're trying to do

On December 21 the founder asked why nobody was sending the Christmas cards, and to fix what stood in the way. On December 22 they widened it: cards for everything people send cards for, with the home address at the center, in the best design we can make.

Later that day they set the order of what comes next:

1. **Make it very easy to find the card you came for.** The kinds are multiplying, and people arrive wanting one thing. Research it and design it before building it.
2. **Then the other cards,** such as the red envelope for Lunar New Year.

In one line: someone comes with one card in mind, finds it in seconds, writes it, and the other person opens something worth keeping.

## Where things stand

Everything below is merged into `dev`. **None of it is in production.** The promotion is open as [#6886](https://github.com/WangPantopus/amber-lattice-4729/pull/6886), and on December 22 the founder said not to promote yet. Only the founder merges it.

| Pull request | What it did |
|---|---|
| [#6577](https://github.com/WangPantopus/amber-lattice-4729/pull/6577) | Anyone can make a Christmas card on the website and send its link, with no account: two screens and three fields, down from ten and nine. Pictures made with AI say so |
| [#6589](https://github.com/WangPantopus/amber-lattice-4729/pull/6589) | On iPhone and Android a card by link ends on "Send the link", and names like "Aunt Lin" are said whole |
| [#6681](https://github.com/WangPantopus/amber-lattice-4729/pull/6681) | The New Year card, sealed until midnight where its reader is |
| [#6868](https://github.com/WangPantopus/amber-lattice-4729/pull/6868) | Birthday, thank-you, "We've moved" and Valentine's cards, each opening its own way. `/cards` starts with "What's it for?" |
| [#6877](https://github.com/WangPantopus/amber-lattice-4729/pull/6877) | Your own picture on the front, with no account |
| [#6879](https://github.com/WangPantopus/amber-lattice-4729/pull/6879) | Save a card as a picture, print it at home on one folded sheet, and a yearly birthday reminder in your own calendar |
| [#6880](https://github.com/WangPantopus/amber-lattice-4729/pull/6880) | A Christmas card's link opens for someone whose old sign-in has ended. Before, it took them to the sign-in page |
| [#6905](https://github.com/WangPantopus/amber-lattice-4729/pull/6905) | A card for any occasion, in its sender's own words |
| [#6907](https://github.com/WangPantopus/amber-lattice-4729/pull/6907), [#6909](https://github.com/WangPantopus/amber-lattice-4729/pull/6909), [#6910](https://github.com/WangPantopus/amber-lattice-4729/pull/6910), [#6915](https://github.com/WangPantopus/amber-lattice-4729/pull/6915) | The sheet on the website: real cards first, a stamp for the rest, a box that finds a card; the ways in from Mail, search, the homepage and the assistant; what people looked for and didn't find |
| [#6917](https://github.com/WangPantopus/amber-lattice-4729/pull/6917), [#6921](https://github.com/WangPantopus/amber-lattice-4729/pull/6921) | The sheet in the iPhone and Android apps |
| [#6922](https://github.com/WangPantopus/amber-lattice-4729/pull/6922) | A card is whole on an iPad held upright |
| [#6925](https://github.com/WangPantopus/amber-lattice-4729/pull/6925), [#6927](https://github.com/WangPantopus/amber-lattice-4729/pull/6927), [#6928](https://github.com/WangPantopus/amber-lattice-4729/pull/6928) | "Send a card" under +, on the website and both phones; a day's cards come down when it's over; "New home" and "Congratulations" |
| [#6926](https://github.com/WangPantopus/amber-lattice-4729/pull/6926) | A sympathy card |

| Kind of card | Website | iPhone and Android |
|---|---|---|
| Christmas | 122 pictures, no account needed | Yes, signed in |
| New Year, birthday, thank-you, "We've moved", Valentine's, sympathy, and one for any occasion in the sender's own words | Each on its own page, sent by link | The same pages, inside the app, in builds from December 23 on |
| [The red envelope](../red-envelope-2026-12-23/README.md) for Lunar New Year | Built, and off in production until its words have been read by people who speak them | The same page |
| Every other kind | The search knows it, and offers the card for any occasion with its name written under the picture | The same |

A stamp, a front, a few beginnings and a way of opening are already drawn and written for 40 kinds. They are drafts, kept outside the repository ("What isn't here", below).

The same session also merged three repairs that aren't about cards, all for the monthly builds: [#5924](https://github.com/WangPantopus/amber-lattice-4729/pull/5924), [#6893](https://github.com/WangPantopus/amber-lattice-4729/pull/6893) and [#6895](https://github.com/WangPantopus/amber-lattice-4729/pull/6895).

## Where people find a card today

Read from the code on December 22.

| Where | What it offers |
|---|---|
| `/cards`, first screen | "What's it for?" and five stamps in one row: New Year, Valentine's, Birthday, Thank you, We've moved. Below it, Christmas: a heading, ten collections and 122 pictures. Once Christmas cards close, the stamps are the page |
| Website homepage, menu and footer | "Keepsake cards & Mail", "Cards", "Cards to send": all lead to `/cards`. The card demo ends on "Write one like this", which leads to that kind's page |
| Website, signed in: menu and Mail | "Send a Christmas card" leads to a different maker, for members (`/app/mailbox/cards`). Mail has one row for all the other kinds: the next holiday from three weeks before it, otherwise "Cards for any day" |
| iPhone and Android: menu, Mail, Today, a chat's details | "Send a Christmas card", and nothing about the other kinds |
| The + button, and search on all three apps | No cards |
| Pantopus AI | Can start a Christmas card. Doesn't know the others |

**What gets in the way.** This is a reading of the pages, not a test with people:

- **Two ways in that don't meet.** Signed in, everything says Christmas. The other kinds exist only on the website's public pages, and nothing in the phone apps leads there.
- **The row is full.** Five stamps fit across a phone. The founder's list below would add four more rows of small stamps above Christmas.
- **The order is by date, then "any day".** Birthday, the card people send most, comes third.
- **There is no way to look for one:** no search, no list of everything, and no card for "none of these".
- **In December the page is a Christmas page,** in its title, its words and its pictures, whatever someone came for.

## The next job: find the card you came for

**Done means:** wherever they start, someone who knows what they want reaches that card's page in one tap or one search. It works for every kind below, on a small phone, all year. Someone whose occasion isn't listed still finds a card to send.

**The kinds to design for,** as the founder listed them:

- **Days:** New Year, Chinese New Year with the red envelope, Valentine's Day, Easter, April Fools' Day, Mother's Day, Memorial Day, Children's Day, Father's Day, Fourth of July, Labor Day, Halloween, Thanksgiving, Christmas.
- **Life:** birthday, anniversary, engagement, wedding day, baby shower, new baby, graduation, retirement, and "you name it".

An earlier draft plan suggested leaving out Labor Day, April Fools' Day and Children's Day and keeping Memorial Day to a quiet note. The founder has since named Memorial Day and Labor Day again. Don't leave any of them out without asking.

**Questions to answer first**

1. What do people come with: an occasion, a person ("for Mom"), a date coming up, a friend's link, a web search? The first screen should answer the most common one.
2. How do others with dozens of kinds do it: card shops, e-card sites, flower and gift shops? What is on their first screen, how many choices, which words, where is search, what changes with the season?
3. What comes first on December 22, on January 20, on May 5, and on a plain Tuesday in August?
4. How do quiet cards, such as sympathy and Memorial Day, stay easy to find without being promoted or standing next to balloons?
5. Should the signed-in maker and `/cards` start from the same chooser?
6. What do the phone apps do until new builds know the other kinds? The website's pages need no account, so opening one from the app is possible.
7. Where does "send a card" belong in the apps? The rules in `AGENTS.md` and [the navigation summary](../nav-simplification/README.md) hold: tabs and menu groups change only with the founder's yes, and `backend/services/ai/appGuide.js` changes with them.

**In this order**

1. Read the private research notes, then walk the website, iPhone and Android as someone who wants a birthday card. Count the taps.
2. Research the questions above, looking at real products.
3. Sketch two or three directions with every kind on screen, at phone and computer widths, as something to tap through. Recommend one. The sketch the founder had open when they asked for this is "Pick a stamp": Coming up, Any day, Later this year.
4. Show the founder and wait for their choice. Build nothing before it.
5. Build it on the website, then on iPhone and Android, and check each in the real app.

**Keep**

- The addresses `/cards/<kind>`: shared links and search engines use them.
- One name for each kind, the same everywhere.
- The list of kinds comes from the server, so a new kind is a row there and not a new screen.
- It works signed out, with `?ref=` invites, and when a season's cards are closed.
- "Picture made with AI" under every picture that is.

**How we'll know.** The admin Funnel page counts looks at `/cards`, looks at each kind's page, and who went on to write. It doesn't show how many people left `/cards` without choosing, or what they were looking for. Add that with the design.

## After that

- **The red envelope,** for Lunar New Year: Saturday, February 6, 2027 (Korean families keep Sunday, February 7, and use white envelopes). No money in it: a blessing and a promise instead. It is taken with both hands and stays shut until New Year's morning. Chinese, Vietnamese and Korean speakers read the words before it goes live. Aim for January 25.
- **Then by date:** Easter (March 28), Mother's Day (May 9), graduation, Memorial Day (May 31, quiet), Father's Day (June 20), Fourth of July, Labor Day (September 6), Halloween, Thanksgiving, next Christmas. The life events can come at any time.
- **The phone apps** open every kind the website has. People get that with the next store builds.
- **Home addresses:** a door people put up for friends' cards, and an address on the envelope. It waits for the founder's yes to new tables and other decisions.

## How it's built

- **Server.** `backend/services/cardOccasions.js` has one row for each kind: its days, its pictures, when it opens, what answers it. `GET /api/mailbox/cards/designs` is the public list, kinds included. `POST /api/mailbox/cards/guest` makes a card without an account. A sender's own picture is `services/guestCardPhoto.js`. No new tables.
- **Website.** `/cards` is `PublicCards.tsx`, and its stamps and each kind's page are `OccasionCards.tsx`. The maker is `GuestCardMaker.tsx` on `CardTable.tsx`. Readers arrive at `/c/<code>`: `CardDay.tsx` and `DayScenes.tsx`, or `NewYearNight.tsx`. Keeping a card is `CardKeep.tsx`. The words are in `cardOccasions.ts`. All of these are in `frontend/apps/web/src/components/mailbox/cards`.
- **Pictures.** `frontend/apps/web/scripts/draw-occasion-art.mjs` draws the stamps, fronts, envelopes, link pictures and moving parts.
- **A new kind** is a row in `cardOccasions.js`, its words in `cardOccasions.ts`, its art in the drawing script and, if it opens its own way, a scene in `DayScenes.tsx`. Then the [search guide](../../seo/README.md)'s checklist.
- **Switches.** On the server, on unless 0: `CARD_GUEST_SEND`, `CARD_OCCASIONS`, `CARD_GUEST_PHOTO`. On the website, the launch keys `card_table` and `holiday_card_memories`. Production has both keys. Staging's website still lacks `card_table`, so the other kinds don't show there.

## Rules every card keeps

- Pantopus contacts nobody. The sender passes the link on, and sealing a card never says it was sent.
- Opening one never takes a password, a code or an address.
- A link, its preview and its page never show any part of an address before the card is opened.
- The page says the sender typed their own name and nobody checked it. Anyone with the link can report a card, which closes it at once.
- A sender's own picture stays covered until the reader taps it. Pictures aren't screened.
- A card made without an account carries no web address, email or phone number, and its link stops after 90 days.

## What nobody has checked

- The hosted site and storage, a real phone, and a real printer. Everything was tested on a local server, in Chrome, the iPhone simulator and the Android emulator.
- Whether people want it. Nobody outside has used these cards yet.

## Testing it on this Mac

- The local database is `scripts/pulse/stream-runtime.sh start pv`. The website runs with `NEXT_PUBLIC_LAUNCH_FEATURES=mailbox,mail_extras,holiday_cards,card_table,holiday_card_memories`, and the server with the same keys plus `card_replies,card_travel,card_shelves`.
- Don't run the website's tests beside `next build`: both write to `.next`.
- Look at phone screens from a fresh load. Hot reload hid a fault that every iPhone had.
- A phone gives no click to a button that is held, so "press and hold" beside a button has to work on the button too.

## What isn't here

This repository is public. The research, the wider plan with its costs and legal questions, the 40 drawings and the test scripts are on the founder's Mac, in the main project folder's `reports/cards`, which Git ignores. Start with its `README.md`.
