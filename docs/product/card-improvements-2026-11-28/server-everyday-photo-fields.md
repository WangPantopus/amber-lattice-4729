# Server fields: the year-round photo card

Server session, 2026-12-13 (Growth Engine G5.3; founder decision of December 13). This is what the server sends and
takes for the year-round photo card. The web, iPhone and Android sessions build against it. It follows
`CONTRACT-wave5.md` and `server-wave5-fields.md`: read those first; everything they say still holds.

The card: the sender's own photo in one of the three plain frames (`heirloom`, `midnight`, `arch`) with a line of
their own, for any day of the year. It is called **photo card** / **photo cards**. No migration and no table.

| | |
| :--- | :--- |
| Design id | **`photo-card`** (never `christmas-2026-photo`, which stays the Christmas one) |
| Kind on a read | `"photo"` |
| Caption (what an app that can't draw the front prints) | "A note for you" |
| Frames | `heirloom`, `midnight`, `arch`. No decorated style: a `style` is refused |
| Strip under the photo | the year it was sent alone: `"2027"` |
| Envelope | `"cream"` (the cream linen one, as thank-you cards) |
| Open | from January 1, 2027 where the sender lives, no end, while `CARD_IMPROVEMENTS` and `CARD_EVERYDAY` are on |
| Arrivals | with the morning mail, right away, by email, by link. Nothing sealed |
| Never | travels, stands on a mantel, has a share video, a public page or a public link |

## 0. The rules that shape every field

- **Fields a store build reads today do not change, at any date.** `photo_card` on `GET /api/mailbox/cards` stays the
  Christmas photo card to the letter (`design: "christmas-2026-photo"`, its 19 `styles`), and it is still sent after
  December 31 as today. A read of a Christmas photo card is what it was: no `kind`, `name`, `strip` or `envelope`.
  `holiday` stays `"christmas"` on every card, this one too.
- **The year-round photo card is told by new fields only**: `photo_card_everyday` to a sender, and `kind: "photo"`
  with `name`, `strip`, `envelope` on a read.
- **`strip` is general.** Wherever a card's read carries `strip`, print it **verbatim**: on the front under the picture
  or photo, in the back's footer, on the link page, and in the share export. Do not build it from `kind`, the year or
  the app's own clock, and do not change its case. When a read has no `strip`, do what the app does today
  ("CHRISTMAS, {year}"). Today a thank-you card's is "THANK YOU, 2027" and this card's is "2027". A later
  server-only change can send any other line (an occasion's, at most 40 letters), on any card, a Christmas design
  included; apps that follow this rule need no new build for it.
- **No app decides from its own clock whether the card is open.** `photo_card_everyday` is present or it isn't.

## 1. `GET /api/mailbox/cards` → `photo_card_everyday`

Present only while the reader can send one now: `CARD_IMPROVEMENTS` and `CARD_EVERYDAY` on, January 1, 2027 or later
by their own clock, and a photo can be added at all (`media.photo.usable`). Absent: nothing new, offer nothing.

```json
"photo_card_everyday": {
  "only": true,
  "entry": "Send a photo card",
  "name": "photo card",
  "plural": "photo cards",
  "design": "photo-card",
  "caption": "A note for you",
  "paper": "#f7f0e2",
  "height": 1056,
  "table": "#3b4c6e",
  "mood": "nostalgia",
  "frames": ["heirloom", "midnight", "arch"],
  "default_frame": "heirloom",
  "styles": [],
  "caption_limit": 42,
  "shapes": [{ "id": "portrait", "w": 4, "h": 5 }, { "id": "square", "w": 1, "h": 1 }, { "id": "landscape", "w": 4, "h": 3 }],
  "strip": "2027",
  "envelope": "cream",
  "opens_on": "2027-01-01",
  "closes_on": null,
  "arrivals": { "person": ["next_morning", "now"], "email": ["next_morning", "now"], "link": ["now"] }
}
```

- `only`: true while Christmas cards are closed (top-level `open` is false), so this card and the thank-you cards
  (`thank_you`, when present) are all there is to send. False only if a Christmas season is open at the same time.
- `entry`: the words of an entry that leads straight to the photo studio. Where the app has one "send a card" entry
  and `thank_you` is present too, that entry keeps `thank_you.entry` and the photo card is offered where the Christmas
  photo card's pill is today (Pick a card), named with `name`. Where `photo_card_everyday` is present and `thank_you`
  is not, the entry reads `entry`.
- `name`, `plural`: what to call one and several, lower case, wherever the flow says "Christmas card(s)" about it.
- `design`: send this id. It is never among `designs`, `thank_you.designs` or `photo_card.design`.
- `caption`, `paper`, `height`, `table`, `mood`: the stock picture's facts, in the shape of any design's (`number` is
  `null`, there is no `slug`). `caption` is not the line under the photo; that is the sender's own (`front.caption`).
- `frames`, `default_frame`, `caption_limit`, `shapes`: as `photo_card`'s. `styles` is always `[]`: draw the three
  frames alone and send no `style`.
- `strip`: what a card sent now prints under the photo: the year where the sender lives now. Show it in the studio and
  on Look it over as it will be.
- `envelope`: `"cream"`.
- `opens_on`, `closes_on`: `closes_on` is `null` (no end).
- `arrivals`: the choices. Nothing sealed. For a chosen person use `GET /cards/arrivals` as today.
- While both this and the Christmas `photo_card` are in an answer and top-level `open` is false, offer this one and
  not the Christmas one (a Christmas photo card would be refused `CARDS_CLOSED`). While `open` is true and this is
  absent, the Christmas one alone, as today.
- Stamps, the free photo or voice cards (`media.free_allowance`), `media.bought_stamp` and stamp sales are as for the
  Christmas photo card and thank-you cards; nothing new to read.

### Public list: `GET /api/mailbox/cards/designs`

No sign-in; today's fields unchanged. While `CARD_EVERYDAY` is on it gains

```json
"photo_card_everyday": { "design": "photo-card", "entry": "Send a photo card", "name": "photo card", "plural": "photo cards",
  "caption": "A note for you", "envelope": "cream", "opens_on": "2027-01-01", "closes_on": null, "open": true }
```

`open` is told by Pacific time, since no one is signed in (false before January 1, 2027 there). The web may offer the
card on its public card pages while `open` is true. The card has no public page of its own (no `slug`), no
`/cards/<slug>` and no collection page. Absent while the switch is off.

## 2. What a year-round photo card's reads carry

Wherever a card is described, this card adds four fields:

```json
"kind": "photo", "name": "photo card", "strip": "2027", "envelope": "cream"
```

- `strip` carries the year the card was sent (kept on the card), not this year. Print it verbatim (section 0).
- Everything else is as a Christmas photo card's read: `design: "photo-card"`, `number: null`,
  `caption: "A note for you"`, `paper`, `height: 1056`, `slug: null`, `table`, `mood: "nostalgia"`,
  `holiday: "christmas"` (unchanged, section 0), `year` (the year it was sent), `arrival`, `sealed: false`,
  `sealed_until: null`, `signature`, `front`, `photo`, `voice`, and `front_thumb` in lists. Never `travel`,
  never `send_thank_you`.
- `front` is `{ "frame": "arch", "caption": "The two of us" }` (`caption` `""` for none) once the stored copy was read,
  else `null`; it never has a `style`. `front_thumb` is as today's, without `style`.

A whole `piece.card` (checked on a local backend, before its stored copy is read):

```json
{ "design": "photo-card", "number": null, "caption": "A note for you", "paper": "#f7f0e2", "height": 1056,
  "slug": null, "table": "#3b4c6e", "mood": "nostalgia", "holiday": "christmas", "year": 2027,
  "kind": "photo", "name": "photo card", "strip": "2027", "envelope": "cream",
  "arrival": "now", "sealed_until": null, "sealed": false, "verse": null, "signature": null,
  "front": null, "photo": null, "voice": null }
```

| Read | What it has there |
| :--- | :--- |
| `piece.card` everywhere (lists, the piece reads, Look it over, Sent detail, the guest table) | the four fields |
| the piece's `subject` / `display_title` | "A photo card" (a reply: "A reply to a photo card") |
| send answers' `card` and the sent list on `GET /cards` | `kind` and `name` (nothing is drawn from them) |
| `GET /claim/:mailId` | `mail.subject` "A photo card"; `mail.card` gains the four fields; `front: null`, as a Christmas photo card (its front is the sender's own photo, never shown before it is opened) |
| `POST /claim/:mailId/open` | `card` with the four fields |
| `piece.card_reply` (a reply to one) | `kind`, `name` and `strip` (the reply is drawn on that card where the card itself is gone) |
| a Sent row or detail with status `not_delivered` | the four fields, and `year` the year it was sent |

Rules the apps apply to `kind: "photo"`: no mantel, no share video, no travel switch, no "make public", no decorated
style. It can carry a voice greeting, go to a list, and be written back to. Draw the photo in its frame exactly as a
Christmas photo card's plain frame, with `strip` in place of "CHRISTMAS, {year}", on the envelope `envelope` names.
An app that knows `kind: "thank_you"` but not `"photo"` should treat an unknown `kind` as it treats a thank-you card
wherever the two agree (name from `name`, strip from `strip`, envelope from `envelope`, no mantel, no video).

## 3. Sending: `POST /cards`, `/cards/preview`, `/cards/batch`, `/cards/batch/preview`

The body is the Christmas photo card's, with `design: "photo-card"`:

```json
{ "design": "photo-card", "message": "…", "arrival": "now", "to": { "user_id": "…" }, "request_id": "<uuid>",
  "photo": "<file id from POST /cards/media>", "front": { "frame": "arch", "caption": "The two of us" }, "use_stamp": true }
```

| Case | Answer |
| :--- | :--- |
| January 1, 2027 or later where the sender lives, both switches on | taken |
| before that day, or `CARD_EVERYDAY` off, or `CARD_IMPROVEMENTS` off | 400 `CARD_DESIGN_UNKNOWN`, "Pick one of the Christmas cards.", as any id that doesn't exist, whatever else the body holds |
| `front.style` set to anything | 400 `CARD_FRONT_STYLE_UNKNOWN`, "Choose one of the frames for your photo card." |
| `front.frame` not one of the three | 400 `CARD_FRONT_FRAME_UNKNOWN`, same words |
| no `photo` | 400 `CARD_FRONT_NEEDS_PHOTO` |
| `photo_live` | 400 `CARD_FRONT_NO_LIVE` |
| `travel: true` | 400 `CARD_FRONT_NO_TRAVEL`, "A photo card doesn’t travel. Turn that off to send it." |
| `front.caption` over 42 letters | 400 `CARD_FRONT_CAPTION_TOO_LONG` |
| the photo isn't one of `shapes` | 400 `CARD_FRONT_SHAPE` |
| `arrival` `sealed_christmas` or `christmas_morning` | 400 `CARD_ARRIVAL_CLOSED`, as today after Christmas morning |
| a business account | 403 `CARD_SENDER_NOT_PERSON`, "Photo cards are sent from a personal account." |
| `PUT /cards/:id/public` with `public: true` | 400 `CARD_PUBLIC_PHOTO_CARD`, as the Christmas photo card |
| the Christmas photo card (`christmas-2026-photo`) after December 31 | 410 `CARDS_CLOSED`, "Christmas cards are done for this year.", as today |

It never answers `CARDS_CLOSED` itself: it has no end. Everything else is as for any card: stamps, the free photo or
voice cards, the day's limits, one card to a person a morning, one right away a day, a name on a link, a list, the
request ID rules. `POST /api/ai/draft/card-note` takes `design: "photo-card"` while both switches are on and writes a
note that names no holiday or season.

## 4. `CARD_EVERYDAY` (off unless `1`; counts only while `CARD_IMPROVEMENTS` is on)

| | off | on |
| :--- | :--- | :--- |
| `photo_card_everyday` on `GET /cards` | absent | present from January 1, 2027 by the reader's clock |
| `photo_card_everyday` on `GET /cards/designs` | absent | present, with `open` by Pacific time |
| a send of `photo-card` | 400 `CARD_DESIGN_UNKNOWN` | taken from January 1, 2027 |
| a card already sent | read whole either way (`kind`, `name`, `strip`, `envelope`) | read whole either way |

It is the same switch that opens the year-round thank-you collection, and for the same reason: store builds that
don't know the new fields draw this card as a Christmas photo card ("CHRISTMAS, 2026" under the photo, or the stock
picture). The founder turns it on once the builds that read these fields are out.

## 5. The server's own words for it

"photo card" in place of "Christmas card" in: the piece's subject; the card's email (subject, heading, lines) and its
reminder; the code email and its return button; the claim page's subject; the notices to the sender (their card
arrived, its email could not be sent, it came back unopened); "Help me write it". Its row is tagged `holiday_card`
and `photo_card` (a Christmas card's second tag is `christmas_2026`, a thank-you card's `thank_you`).

## 6. Pictures the web must serve for `photo-card`

All on the website's own origin, as every design's. The founder is supplying the neutral 960 × 1056 picture; **it has
not arrived yet**, and none of these files exists until the web session adds them.

| Address | Size | Who fetches it |
| :--- | :--- | :--- |
| `/holiday-cards/photo-card.jpg` | 960 × 1056 | every app, wherever a card's picture is drawn and its own front isn't (lists, a covered photo, builds from before this) |
| `/holiday-cards/photo-card-thumb.jpg` | 360 × 396 | the web's small pictures |
| `/holiday-cards/card/photo-card.jpg` | 1086 × 1195 (as `card/christmas-2026-photo.jpg`) | the table's card art on web, iPhone and Android |
| `/holiday-cards/share/photo-card-link.jpg` | 1200 × 630 | the card's email and its look (Look it over's email picture): the stock picture on the open **cream** envelope |

The email's picture is the last one, for every photo-card email (nothing is sealed, so never
`share/sealed-link.jpg`); its alt text is "A photo card on a cream envelope". The sender's own photo is fetched as
today (`GET /api/mailbox/:id/card-media/:fileId`, and the guest route), nothing new. There is no
`/holiday-cards/share/photo-card.jpg` share picture and no video.

## 7. Running a local backend on another date

As Wave 5 (`server-wave5-fields.md` section 8). The preload is `~/.pantopus-review/handoffs/cards-next/shift-clock.cjs`.

```bash
cd backend && PORT=<a free port> LAUNCH_FEATURES=all CARD_EVERYDAY=1 CARD_CLOCK=2027-01-02T18:00:00Z node -r ~/.pantopus-review/handoffs/cards-next/shift-clock.cjs app.js
```

- `CARD_CLOCK` is the moment the backend believes it is when it starts (UTC); time runs on from there. 18:00Z is
  10 a.m. Pacific, the zone a test account without a home gets. Restart to change the date.
- The dates to walk: `2026-12-20T18:00:00Z` (nothing new, with the switch on or off: no `photo_card_everyday`, a send
  is `CARD_DESIGN_UNKNOWN`); `2027-01-02T18:00:00Z` with `CARD_EVERYDAY=1` (offered, `only: true`, `strip: "2027"`,
  beside `thank_you`); the same date without `CARD_EVERYDAY` (absent, a send refused; `thank_you` is the Christmas
  thank-you collection alone); `2028-01-02T18:00:00Z` with the switch (`strip: "2028"`).
- `LAUNCH_FEATURES=all` matters: the shared local `.env` lists one feature only, and without `holiday_cards` every
  card route answers that cards are off.
- What does not shift: the database's clock and Supabase Auth (see Wave 5's notes). It refuses to run where `APP_ENV`
  is staging or production.
- **Local storage**: a local backend without private letter storage answers `POST /cards/media` with 503
  `CARD_MEDIA_UNAVAILABLE`, so a photo card can't be previewed or sent there. To see one read locally, the apps need
  a backend with storage set up, or a card row placed in the local database (`mail_extracted.card.design`
  `"photo-card"`, tags `holiday_card` and `photo_card`); such a row has no stored copy, so its `front` and `photo`
  are `null` and the stock picture is drawn.

## 8. What was checked, and what wasn't

Checked on a local backend on a shifted clock: `GET /cards` and `GET /cards/designs` on December 20 and January 2
with the switch on and off; the send refusals above up to the photo check (unknown before the day and with the switch
off; style, travel and a missing photo refused on January 2); a `photo-card` row read by its recipient through
`GET /api/mailbox/:id` and `GET /api/mailbox/v2/item/:id` and listed in its sender's `GET /sent`, with the switch on
and off; the Christmas `photo_card` field and a thank-you card's fields unchanged.

Not checked, because local storage isn't set up: a real upload, preview and send of a photo card, so `front`,
`front_thumb`, the photo's cover and the guest opening were not seen for this design (they run the Christmas photo
card's code, which keys on "is a photo card" and now counts both designs). No email was sent; its words and picture
address were read from the function that makes them.
