# Google and Outlook calendars for Crew Days: what to register

Only the founder does this. Until all of it is there, both stay closed, and the switch `CREW_DAY_CALENDAR_SYNC` opens
nothing. Google and Outlook are independent: either can be set up alone. Nothing here belongs in this repository except
the names of the settings.

**The return address** is the same for both, letter by letter, with `https`, no slash at the end and nothing after it:

    https://pantopus.com/app/calendars/connected

Staging needs its own registration with its own address and keys: `https://staging.pantopus.com/app/calendars/connected`.

## Google

In the [Google Cloud console](https://console.cloud.google.com/), in a **project of its own, for these calendars alone**. Google
keeps one permission per person and project. When somebody disconnects their last calendar, Pantopus gives that permission
back, and with a shared project they would be signed out of everything else in it too.

1. Enable the **Google Calendar API**.
2. Consent screen: external, the name Pantopus, a support address, the homepage and the privacy policy on pantopus.com,
   and `pantopus.com` as an authorized domain (proven in Google Search Console).
3. Add one permission and no other: `https://www.googleapis.com/auth/calendar.freebusy` (when somebody is busy).
4. Create an OAuth client of the kind **Web application** with the return address above.
5. Publish the app. While it is in "Testing", Google ends each connection after 7 days. The console shows whether the
   permission counts as sensitive. If it does, Google reviews it first: it wants a reason for the permission and a video
   that shows the consent page and what Pantopus does with the busy times.

## Outlook

In the [Microsoft Entra admin center](https://entra.microsoft.com/), under App registrations:

1. New registration, for accounts **in any organization and personal Microsoft accounts**.
2. Platform **Web**, with the return address above. Microsoft allows nothing after the address for personal accounts.
3. API permissions, Microsoft Graph, delegated: `Calendars.ReadBasic` and `offline_access`, and no other.
4. Certificates & secrets: create a client secret and copy its value. **It runs out.** Write the date down and renew it
   before. If it runs out, nobody has to connect again, but Outlook calendars can't be read until the new one is set.
5. Publisher verification. Without it, Microsoft can keep people with a work account from allowing it.

Microsoft's permission would also show titles. Google's wouldn't. Pantopus asks Outlook for four fields alone (start, end,
how the time is marked, whether it is the whole day) and whether it was called off, and keeps only from when to when.
Both are asked about the account's main calendar and no other.

## The privacy policy

It has to say, before either is opened: Pantopus reads the main calendar of a person who connects one, and only from when to
when they are busy, to keep Crew Day visits out of that time. It keeps those times while the calendar is connected, and never
what an entry is, where or with whom. It writes nothing into a calendar. Disconnecting here, taking Pantopus off in the Google
or Microsoft account, leaving the business, the end of the team it was connected for, or deleting the account removes the
times and the keys.

## Settings on the server

| Setting | What |
|---|---|
| `CREW_DAY_GOOGLE_CLIENT_ID`, `CREW_DAY_GOOGLE_CLIENT_SECRET` | from step 4 at Google |
| `CREW_DAY_OUTLOOK_CLIENT_ID`, `CREW_DAY_OUTLOOK_CLIENT_SECRET` | the application's id, and the secret's value |
| `CREW_DAY_CALENDAR_RETURN` | the return address, exactly as it is registered |
| `POS_TOKEN_ENCRYPTION_KEY` | seals the keys; the same one that Square and Shopify use |
| `CREW_DAY_CALENDAR_SYNC`, `CREW_DAY_ROUTES_AT_ONCE` | the two switches, last |

Staff's list of switches names whatever is still missing.

## What the forms do with it

`GET /business/:id/jobs` names these times in a list of their own, `calendar_times`: `{ what, start, end, time_text }`, for a business with teams also `team_name` and `other_team`.
A form shows them and never copies them into the day's own other work (`busy`). Opening the day counts them as they are then, and the refusal names them.
Pantopus's staff, who approve a day for a crew, read only that somebody is busy: no name and no hours.

Extra work at a visit goes by them too, when the crew offers it and again when the household says yes. Neither the household nor the worker reads whose calendar it is or when.

## When a calendar ends

- **The person's yes is over** (they disconnect it here, take Pantopus off over there, leave, or their team ends): keys and times
  go at once. Taken off over there, they hear once that it isn't counted any more and how to connect it again. Google and
  Microsoft also say this of a key that ran out, and it counts the same.
- **It can't be read for now** (no answer, a time limit, an error on their side): everything stays and it is tried again.
- **Something of ours is wrong** (the client id, its secret, or the key that seals people's access): nothing is deleted, and
  staff hear once a day.
- An open day that took fewer homes because of it takes no more than before until its crew sets another number.

**Switching `CREW_DAY_CALENDAR_SYNC` off again, or `CREW_DAY_ROUTES_AT_ONCE`, without which calendars don't work:** nothing is read any more, and whoever connected a calendar can still
disconnect it. Pantopus then asks Google and Microsoft nothing, so nobody would notice when somebody takes Pantopus off over
there. So the times kept of every calendar are deleted within about five minutes, and the connection with its keys stays. An
open day that took fewer homes because of them takes no more than that until its crew sets another number, also once
calendars are on again. Only in those first minutes may a day take more homes. Where a day couldn't be written, the times
stay for the next round, and after the third they go all the same, about fifteen minutes at most. Switched on again, every calendar is read
anew, and one that was taken off over there goes then. Before leaving calendars off for long, tell whoever connected one:
their keys stay here until they disconnect it or leave.

## Before it is opened for everybody

- Connect one real Google calendar, one personal Outlook and one work Outlook on staging, and compare the busy times.
- Disconnect each. Google then takes Pantopus off the person's list by itself. Microsoft has no such call for one app, so
  the person takes Pantopus off in their own Microsoft account; the calendar page says so.
