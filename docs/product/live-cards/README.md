# Live cards on the lock screen (December 2026)

The founder asked on December 21, 2026 for cards like a football score or an upload on the iPhone's Lock Screen, in the
places in Pantopus where they are worth having, and approved the first piece: the server part with one small table, a
**pickup order's card on iPhone and Android**, and three repairs to the iPhone's task card.

A card is a Live Activity on an iPhone (Lock Screen and Dynamic Island) and an ongoing notification on Android (from
Android 16 it asks to be kept at the top of the lock screen, with the time in the status bar).

## The rules a card follows

- **The step and the time, nothing private.** Anyone near the phone can read it: never what was ordered, what it cost, an
  address or an order number.
- **It never replaces a notice.** Someone who swiped a card away still hears that their order is ready.
- **It goes when it should:** 20 minutes after the last step, and at once when the app is open or opened, a task is cancelled
  or its helper let go, or the person signs out, there or everywhere.
- **What is going on comes first.** Of several cards on an iPhone, one that is over lies under one that isn't.
- **It says so when it may be old.** With no word by the time something should have happened, the iPhone's card says it may
  be out of date; Android's leaves.
- An order's card goes up once on each phone: one that was swiped away doesn't come back.

## How it works

1. The app puts the card up, because iOS allows that only while the app is on screen: for an order, at checkout, on its page
   and in "Active now", when it is for now or its pickup starts within three hours; for a task, on its page.
2. The app registers it: `PUT /api/notifications/live-cards {kind, subject_id, token, platform}` with `X-Device-Id`. On an
   iPhone the token is the card's own; on Android it is the phone's push token. The answer, `{card: {over, stale_at,
   state}}`, is where things stand now. Something that isn't this person's, or doesn't exist, is answered `over: true`. A
   404 means a server from before live cards. `DELETE` with `{kind, subject_id}`: the card was swiped away.
3. Every step of an order or a task calls `follow()` in `backend/services/liveCards.js`. It reads where the thing is now and
   tells each phone whose card says something else, once, whichever server gets there first (`LiveCard.state_key`).
4. A buyer's order carries the same `card`, so the app says the same words while it is open.

| Kind | Who | State | Words |
|---|---|---|---|
| `order` | its buyer | `{step, title, line, time}`; steps `sent`, `accepted`, `preparing`, `ready`, `picked_up`, `ended` | the server's (`orderViews.liveCard`) |
| `task` | its owner and its helper | `{phase, etaMinutes, workerName}` | the apps' own |

- **iPhone push:** `apns-push-type: liveactivity`, topic `<bundle>.push-type.liveactivity`, the same Apple key. An end always
  carries a `content-state`, even when the card only has to go: iOS throws one without it away, and the card stays up.
- **Android push:** data only, `type: live_card`, with `kind`, `subject_id`, `event` (`update` or `end`), `at`, `stale_at`,
  `recipient_user_id` and `state` as one JSON string. Only a phone with a registered card gets one, so older apps never do.
- **Table `LiveCard`:** which card is on which phone. Service role only. A row goes when its card ends, at sign-out, with the
  account, and after 14 days.

Where it is: iOS `Core/LiveActivity/` and `PantopusWidgets/OrderActivityWidget.swift`; Android `core/notifications/`
(`OrderCardNotifier`, `LiveCardLink`, `LiveCards`, `GigActiveNotifier`).

**A new kind:** add it to `KINDS` in `liveCards.js` (read it, say where it stands for this person, and `bare`, the least its card can be), add the kind
to the table's check, call `follow()` where it moves, and draw it in both apps. An app that doesn't know a step draws its words alone.

## What it doesn't do yet

- **Start while the app is closed.** An order for a later day, or one placed on the web, gets its card when the app is next
  opened close to the pickup. Starting a card by push is the next piece, and the kinds below need it.
- **Next, in the order given to the founder:** a plan about to start (with the score on a watch party); new orders for the
  business, on an iPhone; posting a Moment, on Android (the iPhone has it).
