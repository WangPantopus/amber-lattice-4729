# The hours of an automatic hold: chosen, turned off, and changed later

**For:** the web, iPhone (with iPad and the open Duo) and Android. **Decided by the founder on December 27, 2026:** 8 AM to 9 PM is only the default. Each person can choose other hours or none, and is told so before they agree. **The rules:** [13-spending-rules.md](./13-spending-rules.md), sections 3 and 5. **What it adds to:** [09-commitment-contract.md](./09-commitment-contract.md), section 10. Switch: `deal_auto_hold`, off.

Everything here is new beside what 3.0.0 reads. That app goes on with its two ranges, in a wider frame.

## 1. What somebody can choose

Apart for Monday to Friday (`week`) and Saturday and Sunday (`weekend`), one of two:

| Value | What it means |
|---|---|
| `{ "from": "09:00", "to": "19:00" }` | A range, in quarters of an hour, an hour at least. The whole 30 minutes in which they can cancel without a reason lie inside |
| `{ "any": true }` | **Any time.** No hours at all on these days. A value of its own, sent only when they chose it |

- **Past midnight is allowed.** When `to` isn't later than `from`, it is the next morning: `18:00` to `02:00`. `to: "00:00"` is midnight at the end of the day. **The hours belong to the day on which they begin:** Friday 6 PM to 2 AM is a weekday's range, also on Saturday at 1 AM.
- Hours that meet are one: "Any time" on weekdays and `00:00` to `12:00` on weekends lets a hold begin on Friday at 11:45 PM.
- By the clock at the buyer's home. When the clocks change, the clock on the wall counts.
- The same time twice is refused, since nobody can tell whether it means nothing or all day.
- Hours that are missing or can't be read are no permission. They are never "Any time". `any` and a range together are refused (`400`): send one or the other.

**What an app checks itself**, with the same words as the server (`400 HOURS_INVALID`, `field: "hours"`, `day`: `week` or `weekend`):

| When | Words |
|---|---|
| `from` equals `to` | "Choose two different times, or “Any time”." |
| less than an hour, counted past midnight | "Leave at least an hour." |

## 2. Before they agree

`hold.hours` in `GET /api/ai/deals/:id/hold-permission` opens with 8 AM to 9 PM on all days, each time:

```json
"hours": {
  "title": "When Pantopus can purchase for me",
  "week": { "from": "08:00", "to": "21:00", "text": "8 AM to 9 PM" }, "weekend": { "from": "08:00", "to": "21:00", "text": "8 AM to 9 PM" },
  "widest": { "from": "00:00", "to": "23:45" },
  "any_hour": { "title": "Goes on at any hour", "line": "Looking, negotiating and sending an offer in your name." },
  "waits": { "title": "Waits for your hours", "line": "Every hold, with all of its 30 minutes. With “until 9 PM” the last one is at 8:30 PM." },
  "line": "Pantopus reserves only in these hours. They’re yours to change.",
  "about": "Pantopus reserves only from 8 AM to 9 PM unless you change this. You can choose other hours, or turn them off.",
  "any": { "title": "Any time", "line": "A hold can come while you sleep, and the 30 minutes to cancel without a reason may pass. You can still cancel until the handover, with a reason." },
  "past_midnight": "The hours belong to the day on which they begin.",
  "step_minutes": 15, "least_minutes": 60
}
```

| Field | What to do with it |
|---|---|
| `about` | **On the sheet itself, beside the row "Hours"**, so that they read it before they agree. Not only behind it |
| `any` | A choice of its own for `week` and for `weekend`, off when it opens. Its two clocks go away while it is on. **`any.line` is shown while it is on for either**, on the hours' sheet and on the sheet before it |
| `past_midnight` | Under a range that goes past midnight |
| `any_hour`, `waits` | As before. The sentence of `waits` is about the range they chose. Leave `waits` out when both are "Any time" |
| `line`, `widest` | For 3.0.0. A new app shows `about` instead of `line` and doesn't need `widest`: every quarter of an hour can be chosen |

- In words an app says "8 AM to 9 PM", "6 PM to 2 AM", "Any time", and where the two differ "8 AM to 9 PM, weekends any time".
- `hold.notes` has one more entry for every app: "Your hours" · "I reserve only from 8 AM to 9 PM, unless you change that." Draw the list as it comes.
- **`hours_line`** in the answer of `…/preview` is `any.line` when "Any time" is among them, else `null`. Draw it above the button, beside `line`.
- The body of `…/preview` and of the yes takes either value in `hold.hours`: `{ "week": { "from": "18:00", "to": "02:00" }, "weekend": { "any": true } }`.
- **The permission's words are version 4.** Send the `text_version` that the sheet gave. An older one answers `409 TEXT_CHANGED`: read the sheet again. What somebody has allowed already keeps its own words and hours.

## 3. After they agreed

**Where it is.** While a permission for a card stands, `permission` on the search's page, and `given` on the sheet, have

```json
"hours": { "text": "8 AM to 9 PM", "change": { "label": "Change hours", "method": "GET", "path": "/api/ai/deals/…/hold-permission/hours" } }
```

- Draw `text` as a row "Hours", with `change` behind it. `change` is `null` while the bank is being asked. `hours` is `null` with `state` `none` or `reserve`.
- **On the offer that waits:** `reservation.change_hours` (`{ label, method, path }`, or `null`) is there when Pantopus waits for the hours: right under `before_hold`, "I can reserve it from 8 AM, in your hours. Nothing is held yet." This is where somebody wants it most.
- When their hours begin less than an hour before the agreed time, it doesn't wait: "Your hours begin too late for it. So I don’t hold your card for it. Reserve it yourself, or release it if you don’t want it." The permission is over then, as after any other refusal.

**`GET /api/ai/deals/:id/hold-permission/hours`**

```json
{ "deal_id": "…", "revision": 3, "blocked": null,
  "hours": { "week": { "from": "08:00", "to": "21:00", "text": "8 AM to 9 PM" }, "weekend": { "any": true, "text": "Any time" }, "…": "the other fields of section 2, without `widest` and `line`" },
  "text_version": 4, "save": "Read and confirm",
  "preview": { "method": "POST", "path": "/api/ai/deals/…/hold-permission/hours/preview" },
  "send": { "method": "POST", "path": "/api/ai/deals/…/hold-permission/hours", "proof": "allow_item_hold" } }
```

`blocked`: `{ code, line }` instead of the button, or `null`. It opens with the hours that they have. `404 PERMISSION_NOT_FOUND` when none stands: "There’s nothing to change here any more. You can allow a new one."

**Then as when they allowed it:** the words, the proof, the yes.

1. `POST …/hours/preview` with `{ "revision": 3, "text_version": 4, "hours": { … } }` answers `{ text, text_key, text_version, button: "Verify and change hours", line }`. Show `text` in full. `line`: `any.line` when "Any time" is among them, else `null`; draw it above the button.
2. The proof for `allow_item_hold`, good once. Wider hours are more than they had allowed, and there is one way for all changes. Whoever wants it to end at once has "Take this back", which asks for nothing.
3. `POST …/hours` with the same body, `text_key` and `verified_by`, and `X-Step-Up`, answers `200 { permission }`: the row on the page as it is now.

**What happens on the server:** a new permission takes the place of the old one in one step. Card, limits, search and end stay as they were. The old one stays in the record. An offer that waits for the seller goes on, and so does a yes that waits for the hours: if they allow it now, the card is held within seconds.

| Refused | Code | Words |
|---|---|---|
| A card is held, or the bank is being asked | `409 HOLD_OPEN` | "Something is held for this search already." |
| It was taken back, used, or ended with a pause, a change or the switch | `404 PERMISSION_NOT_FOUND`; in the very same moment `409 PERMISSION_OVER`, `SEARCH_CHANGED` or `PAUSED` | The first one as above, "This permission is over. You can allow a new one.", and as when they allowed it |
| Nothing was changed | `409 HOURS_SAME` | "These are your hours already." |
| Not a possible range | `400 HOURS_INVALID` | Section 1 |
| The words were others | `409 TEXT_CHANGED` | "The words have changed. Read them again first." |
| Not proved | `403 STEP_UP_REQUIRED` | As when they allowed it |

After any of the 404s and 409s: read the page again. A new try needs a new proof.

## 4. What an older app does

3.0.0 reads `week`, `weekend`, `widest`, `title`, `any_hour`, `waits` and `line`, and sends two ranges on one day each. With the wider frame it offers 12 AM to 11:45 PM (the iPhone to 11:30 PM). It has no "Any time", no range past midnight and no "Change hours": there, "Take this back" and allowing it anew does the same. Nothing that it reads has changed its shape.

## Changes

- **December 27, 2026:** written before the code, so that the apps can begin.
- **The same day, on the server:** built as it stands here. Added: `hours_line` in the first preview. Sharper: what ended meanwhile mostly answers `404`, and `any` together with a range is refused.
