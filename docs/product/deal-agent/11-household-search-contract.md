# A search of the whole home: what the server gives, and what the apps say

**For:** the web, iPhone (with iPad and the open Duo) and Android. Build from this page without asking.
**The founder's rule:** [13-spending-rules.md](./13-spending-rules.md), section 12, approved on December 25, 2026. [13-spending-design.html](./13-spending-design.html) draws the question at home ("A search of the whole home"); [14-private-and-home-screens.html](./14-private-and-home-screens.html) draws it and the others, 46 to 51. **What came before:** [07-items-contract.md](./07-items-contract.md), section 7, and [08-private-matches-contract.md](./08-private-matches-contract.md), whose rules hold here too.
**Server code:** `backend/services/deals/household.js`.

## Changes

- **December 25, 2026, the founder's review ([17](./17-founder-review.md), 1.7).** "Two fit so far" counts what this person may see, checked with a private match of a neighbor they blocked and with a seller the owner muted: the page and the row in Taken care of are the same to the letter with and without it, no notice tells of it, and the server does the same reads for both, so that the time it takes says nothing either. Whoever follows gets no `badge` and no `progress`, in the row, the page or the notice: draw none.

## 1. In short

- Two people at home can each let Pantopus look for a desk. A search is **"Just mine"** or **"Our home's"**, and "Just mine" is chosen when it begins.
- **Nobody learns of another person's private search**: no hint, no other sentence, no delay. The server never reads one for somebody else, so there is nothing an app could show or has to hide.
- For one that was shared, whoever starts the same thing reads "Your household already has an active search for a standing desk", with **Join existing search** and **Keep mine separate**.
- **Whoever joined** sees whose it is, what is looked for and what was found with its asking price, and hears when something is reserved and for when. They see no limit, card, agreed price, offer or discussion, nor why one came first, and can change and allow nothing. One person decides and pays.
- **Its owner** sees who joined, by first name. Nobody else at home does, and nobody learns who chose "Keep mine separate".
- Taking the sharing back ends it at once for everybody, and moving out ends it at once for whoever moved.

## 2. The switch

`deal_household`, off, read like the others (contract 02, section 1). It needs `deal_items`, `deal_agent` and `taken_care_of`, for both people.

- **Off:** no field and no row of this page is there, and its addresses answer `404 HOUSEHOLD_OFF`. Taking the sharing back works also then. What was shared before is shared again when the switch comes back.

## 3. Choosing, in the sheet of a buyer's search

`POST /api/ai/deals/preview` with `role: "buyer"` answers `household`, or leaves it out: without the switch, for somebody who lives alone, and for somebody who isn't a resident of the home they look near. **Without the field, show nothing about the home.**

```json
"household": {
  "choice": "me",
  "options": [
    { "id": "me", "title": "Just mine", "line": "Nobody at home sees this search.", "offered": true, "why": null },
    { "id": "home", "title": "Our home’s", "line": "People who live at your home will see this search and that it’s yours. They don’t see your limits, your card or your discussions.", "offered": true, "why": null }
  ],
  "existing": {
    "id": "…", "joined": false, "title": "Your household already has an active search for a standing desk", "name": "Standing desk", "line": "Alex shared it with your home. Electric, by Saturday.",
    "options": [
      { "id": "join", "title": "Join existing search", "line": "You see what is found and hear when one is reserved. Alex decides and pays. Alex will see that you joined." },
      { "id": "separate", "title": "Keep mine separate", "line": "Only you see it. You can end up with two desks." }
    ],
    "open": null, "note": "You see this only because Alex shared it. Nobody at home learns of a private search."
  }
}
```

- **A choice sends `share_home: true` or `false`** beside `terms` in the next preview; the card then holds it. Leave it out as long as the person hasn't touched it: a new search is then theirs alone, and one that is being changed stays as it is.
- `others_see` changes with the choice. Show the one of the newest preview.
- An option with `offered: false` is gray, with `why` under it: "A search that repeats is just yours."
- `503 HOME_UNREAD` ("Your home couldn’t be checked right now. Please try again.") comes instead of a sheet that would say something untrue. Keep what was chosen, and offer to try again.
- A search that is over and is begun again starts as "Just mine".
- `POST /api/ai/rules` with the card answers `rule.home_shared`: how it stands now, at every tap. `false` after "Our home's" means that it couldn't be shared (somebody moved out meanwhile). The search runs all the same, as theirs alone: say "This is just yours. Nobody else lives at this home on Pantopus."

**`existing`** is there only for a new search, and only for one that somebody shared. It is the same thing when both are of one kind, or say the same words where no kind is known. A search whose words name a price ("desk under $150") is called by its kind here and on every page below: "a desk".

- It is a step of its own before the terms, as drawn: the title, a card with `name` and `line`, the two options, `note`, and "Continue" and "Not now". Neither option is chosen when it opens.
- **Join existing search**, then Continue: section 5. No search of their own is started. **Keep mine separate** sends nothing: go on to the terms, and don't ask again for as long as this sheet is open, also after the next preview. "Not now" closes the sheet.
- `joined: true`: no options. Show the card with `open` ("See it", `link`) above the terms.

## 4. On the owner's own page

`GET /api/ai/deals/{id}` has `household` with `choice` and `options`, left out as in section 3. Its row in Taken care of has `home_line` ("Shared with your home") while it is shared.

`PUT /api/ai/deals/{id}/home` with `{ "shared": true }` or `false` answers `{ household }`. It works at once, without reading the instructions again, and it changes neither them nor `revision`. A sheet with "Our home's" that was open since before the sharing was taken back can't be confirmed any more: read it again, as for any card that is gone.

- **Sharing** asks nothing: the line under the option says what others see. **Taking it back** asks nothing either.
- `409 CANT_SHARE`, with a sentence to show: "A search that repeats is just yours.", "This search has ended.", "Nobody else lives at this home on Pantopus."
- `joined` has the first names of those who joined and still live there, and `joined_line` says it ("Sam joined."), or is `null`. For the owner alone: no notice, and never in a share card or a widget.

## 5. For whoever joined

`POST /api/ai/home-searches/{id}/join` answers the page below, as `GET /api/ai/home-searches/{id}` does. Its place is `pantopus://home-searches/{id}`.

```json
{ "id": "…", "title": "One standing desk", "state": "on", "status_line": "YOUR HOME IS LOOKING", "line": "Two fit so far.", "reserved": false,
  "shared_line": "Alex shared it with your home.", "looking_for": [ { "label": "Kind", "value": "Desk" }, { "label": "Must have", "value": "Electric" }, { "label": "By", "value": "Saturday" } ],
  "found": [ { "ref": { "type": "listing", "id": "…" }, "audience": "public", "audience_line": null, "title": "Oak standing desk", "price_line": "$120", "condition": "Good condition", "link": "pantopus://listings/…" } ],
  "note": "Alex decides and pays. Alex sees that you joined.",
  "controls": [ { "kind": "home_leave", "label": "Stop following", "confirm": { … } } ] }
```

| `state` | What it says |
|---|---|
| `on` | "Two fit so far." or "Nothing fits yet." With `reserved: true`: "A standing desk is reserved for Saturday, 10–11 AM.", and `found` is empty. Without an agreed time: "A standing desk is reserved." |
| `paused` | "Paused for now." |
| `over` | "This search has ended." Always the same, whatever the reason: it is over, was deleted or taken back, or its owner moved or closed their account. The title is then "A search of your home", and nothing else is left on the page but "Remove" |

- `found` has what fits by what a listing itself says. Something a seller told only the owner isn't counted.
- `found` is in order of price, each with its own asking price. It isn't the owner's order, and there is no total with delivery: both would say what they want.
- A thing the owner made an offer on stays in the list, and nothing says so.
- **A private match** is there only if this person would find it by themself (section 7). Never write "some may be missing".
- **Never the agreed price**, also when somebody asks for it: it says how the owner negotiates.
- `home_leave` asks first when it has `confirm`, then `DELETE /api/ai/home-searches/{id}` (`204`). They may join again while it is shared.
- **`404 HOME_SEARCH_NOT_FOUND`**, at any moment, means that it isn't theirs to see: they don't live there now, or never joined. Close the page with "This isn’t here any more." Whatever ends, forget what was loaded, and don't say why.

**In Taken care of** each has a row of `kind: "deal_home"` with `home_open` and `home_leave`. One that ended stands in Off for a month, with "Remove". "Pause all" doesn't touch it: it does nothing by itself.

## 6. The one notice

"A standing desk is reserved for Saturday, 10–11 AM" · "From a search Alex shared with your home. Alex decides and pays." It opens the page above. `metadata.kind` is `deal_home_reserved`.

- It comes once for each agreement, right after the yes, and waits for the reader's quiet hours. Their own "Pause all" doesn't stop it. It is the same for a public and a private thing, and doesn't say which, from whom or for how much: also not on a lock screen or a widget.
- Before one that waited goes out, the server looks again: whether they still live there, whether it is still shared, and whether that same thing is still reserved.
- Nobody is told when something is found, when it falls through, or when a sharing ends. The page says how it stands.
- With the sharing its notices go from the list too. Don't keep a copy.

## 7. Who counts as living there

- A resident now, by the household's own rule (`utils/homeMailAccess.js`): not a guest, a helper with access, somebody who only manages the home, or somebody whose request is still open. While a home is frozen or disputed nobody sees anything of this; afterwards it is as before.
- It is asked at every read, for both people. Two who blocked each other see nothing of each other's: a search one of them had joined reads as ended.
- It is about the home the search looks near. When its owner moves, the sharing is over, and coming back doesn't bring it back: whichever way somebody leaves, the database ends it in the same moment.
- **Private matches** come from Dispatch's own search, run as the reader: their own verified home, their age, their blocks. Somebody who lives there by an invitation alone has no private matches by that rule, and so none here.

## 8. What must never appear

- That somebody at home has a search they didn't share: not as a count, a gray row, "0 others", a spinner that takes longer, or a word in a log or an analytics event.
- Who joined or how many, to anybody but the owner. Who chose "Keep mine separate", to anybody.
- A limit, a distance, a card, an agreed price, an offer, a discussion, or an order that gives one of them away.

## 9. The screens

1. The sheet of "Find it for me" with "Just mine" and "Our home's", and the gray one.
2. "Your household already has an active search…" (drawn), and the card for somebody who joined already.
3. The owner's page with the choice and "Sam joined." on it, and "Shared with your home" on the row.
4. The page for whoever joined: something fits, nothing yet, reserved, paused, ended.
5. Their row in Taken care of, and "Stop following?".
6. The notice, and what its link shows once it is over.

## 10. What to check in each app

1. A new search says "Just mine", and somebody else at home sees nothing of it anywhere.
2. Shared, the other one reads the line for the same kind of thing, joins, and sees no limit in any corner of the page.
3. The seller says yes: one notice, and the page says "reserved".
4. The owner takes it back while the other has the page open: the next read says "This search has ended." and shows nothing else. Moved out: the page closes.
5. An older app, or the switch off: the sheet and the pages as they were.

**Not on the server:** a word when a reservation falls through, a search that repeats and is shared, sharing a task or a sale, and any way for two people to decide together.
