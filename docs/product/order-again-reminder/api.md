# "Remind me to order this again": requests and answers

One list for the web, iPhone and Android. Written on December 31, 2026, before the server; when the two differ, this page is wrong and gets repaired.

On the page of an order they picked up, a person chooses every week, two weeks or four weeks, a day of the week, and an end at most 90 days away. On
that day one notice comes: **"Your regular order is ready to look at"**. It opens the order's own page, where "Order again" is. A reminder orders
nothing, holds nothing and touches no card, and it ends by itself.

## Rules

* Only the person who is signed in and whose order it is. A guest's order has no reminder.
* One reminder for an order, five at the same time for a person. They don't count among the ten check-backs.
* The day begins at 9 AM where the shop is. In the person's quiet hours it waits until they are over, on the same day only.
* Right before the notice the server asks the bag. Nothing comes, and nothing is said, when the shop is closed that day, takes no orders, has none of
  it left, a refund isn't settled, or the person ordered there since halfway to this date. The next date stands. An order soon after a notice is what that
  notice was for and doesn't silence the next one: with "every week on Friday" an order from Tuesday on does, one on Friday or Saturday doesn't.
* It ends without a notice when the shop or the place is gone, nothing of the order is sold any more, or one of the two blocked the other.
* "Pause all" on Taken care of stops it. Afterwards it goes on with the next date; what fell into the pause is not made up for.

## The answer

Every request below answers with the whole state, so a screen shows what came back and works nothing out.

```json
{
  "can": true,
  "version": "2026-12-31T20:15:04.120+00:00",
  "limit": 5,
  "everything_paused": false,
  "offer": {
    "latest_end": "2027-03-31",
    "first_on": {
      "7":  { "1": "2027-01-04", "2": "2027-01-05", "3": "2027-01-06", "4": "2027-01-07", "5": "2027-01-01", "6": "2027-01-02", "7": "2027-01-03" },
      "14": { "1": "2027-01-11" },
      "28": { "1": "2027-01-25" }
    }
  },
  "reminder": {
    "id": "…", "order_id": "…",
    "every_days": 14, "weekday": 5, "ends_on": "2027-03-26",
    "state": "on",
    "next_on": "2027-01-08",
    "line": "Every two weeks on Friday, until March 26, 2027",
    "next_line": "Next: Friday, January 8, 2027"
  }
}
```

| Field | What it is |
| --- | --- |
| `can` | Whether to show anything at all. `false`: show nothing, say nothing. |
| `version` | How the server stood when this was read. It goes back with a choice: send it back as it came, as text. `null` before the first one. |
| `offer` | The latest end (90 days away) and the first date for each choice: `first_on[every_days][weekday]`. `weekday`: 1 is Monday, 7 is Sunday. All seven days are always there for all three. An end before the first date is refused. `null` while `can` is false. |
| `reminder` | `null` while there is none. Dates are plain days (`YYYY-MM-DD`) where the shop is; don't turn them into a time. |
| `state` | `on` or `paused` (this one alone). `next_on` is `null` while paused. |
| `line`, `next_line` | The words to show. While paused `next_line` is "Paused"; while everything is paused, "Paused with everything else". |
| `everything_paused` | "Pause all" is on. The buttons still work. |
| `ended` | `true` only in the answer to a skip or a resume that left no date before the end. `reminder` is then `null`: say "That was the last one." |

The first date is the last such day within the chosen time from today: chosen on a Thursday, "every week on Friday" begins tomorrow, "every four
weeks on Thursday" in four weeks.

## Requests

All under `/api/orders/:orderId/reorder-reminder`, signed in.

| Request | Body | What it does |
| --- | --- | --- |
| `GET` | | The answer above. |
| `POST` | `{ "every_days": 14, "weekday": 5, "ends_on": "2027-03-26", "version": … }` | Sets it, or changes the one there is. `version`: as seen when the form opened, including `null`. A background refresh cannot replace it. On a conflict, show the current state and use its version only on an explicit resubmission. The same choice again changes nothing and is no refusal, so a lost answer can be sent again unchanged. Only the end changed: the next date stays. A paused one stays paused. |
| `POST …/skip` | `{ "next_on": "2027-01-08" }` | Leaves out that one date. `next_on`: the date the person sees. Sent twice it skips one date, not two. |
| `POST …/pause` | | Stops this one until it is resumed. |
| `POST …/resume` | | Goes on in the same rhythm, with the next date from now. |
| `DELETE` | | Ends it. Ending one that is over is no refusal. |

`GET /api/orders/reorder-reminders` is the person's own list, for the refusal at five:
`{ "limit": 5, "reminders": [ { …as above, "shop_name": "Cedar Farm", "what": "Country loaf and 2 more" } ] }`, soonest first, paused ones last.

`what` tells two orders at one shop apart: the order's first item, and how many other things it had. It is the name the order kept, also when the item is
gone. One thing in two sizes counts once. A name of more than 40 letters ends after a whole word, with "…". `null` only when an order has no lines.

## Refusals

`{ "error": words, "code": … }`. The words are for the person.

| Status, code | Words | What the screen does |
| --- | --- | --- |
| 400 `REMINDER_TERMS` | Choose how often, a day, and an end within 90 days. | Keeps the form open. Also for a `version` that is no time. |
| 401 | (the usual one) | Sign in. |
| 404 `NOT_FOUND` | Not found | As for the order itself. Also for somebody else's order. |
| 409 `REMINDER_NOT_READY` | You can't set a reminder for this order right now. | Shows the words. |
| 409 `REMINDER_LIMIT` | You have five of these reminders already. End one first. | Shows the words and the list, each leading to its order. |
| 409 `REMINDER_CHANGED` | This reminder was changed somewhere else. This is how it stands now. | `details` has the answer above: show it, keep what was typed. |
| 503 `UNAVAILABLE` | We couldn't do that right now. Please try again. | Keeps everything, offers to try again. |

## The notice

Title "Your regular order is ready to look at", body "Open Pantopus to see it. Nothing was ordered." It names no shop, item or price, and never `what`, because it can
show on a locked phone. Type `order_reminder`, `link` `/order/<id>`, `metadata.deep_link` `pantopus://order/<id>`: the same as every other notice
about an order, so apps that are already installed open it.

## Taken care of

Each reminder is a row there: "Order again at <shop>", under it "Country loaf and 2 more · Next: Friday, January 1, 2027", a button to the order and "End it".
Paused, the second half is "Paused", or "Paused with everything else". Opened, it says the same with `line`: "Country loaf and 2 more · Every week on Friday, until …". Both are the kinds of buttons that
installed apps know (`open`, `cancel_check_back`), so somebody can end one from an older app too.

### Pause all
The server's words name these reminders: "Paused. Weekly and repeating plans, pickup reminders, **reminders to order again**, check-backs, plan alerts and
shop watches have stopped. Your briefings stay on." (with "forecast checks for your plans" where they are on), and the same list in the question that people
with deals get. The question "Pause everything?" is written in the apps. There it goes in the same place, after "pickup reminders":

| | File |
| --- | --- |
| Web | `frontend/apps/web/src/components/takenCareOf/TakenCareOf.tsx` (`description`) |
| iPhone | `frontend/apps/ios/Pantopus/Features/Settings/AssistantRules/TakenCareSentences.swift` (`pauseBody`) |
| Android | `frontend/apps/android/app/src/main/java/app/pantopus/android/ui/screens/settings/rules/TakenCareScreen.kt` (the "Pause everything?" question) |

## What each screen has to show

1. **No reminder, `can`:** "Remind me to order this again", and a button "Choose".
2. **Choosing:** how often (every week, every two weeks, every four weeks), the day, the end; under them the first date from `first_on`, and
   "One notice each time. Nothing is ordered by itself." Buttons "Remind me" and "Cancel".
3. **On:** `line` and `next_line`, and "Skip once", "Pause", "Change", "End".
4. **Paused:** `line`, "Paused", and "Resume", "Change", "End".
5. **Everything paused:** `next_line` as it comes, and the way to Taken care of.
6. **Ended** by a skip or a resume: "That was the last one.", then as in 1.
7. The refusals above, a failed read (show nothing of it, the order page stays whole), and an answer that got lost.
