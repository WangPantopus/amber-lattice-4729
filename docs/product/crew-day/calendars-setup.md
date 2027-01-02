# Google and Outlook calendars for Crew Days: what to register

Only the founder does this. Until all of it is there, both stay closed, and the switch `CREW_DAY_CALENDAR_SYNC` opens
nothing. Google and Outlook are independent: either can be set up alone. Nothing here belongs in this repository except
the names of the settings.

**The return address** is the same for both, letter by letter, with `https`, no slash at the end and nothing after it:

    https://pantopus.com/app/calendars/connected

Staging needs its own registration with its own address and keys: `https://staging.pantopus.com/app/calendars/connected`.

## Google

In the [Google Cloud console](https://console.cloud.google.com/), in a project of Pantopus:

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

## The privacy policy

It has to say, before either is opened: Pantopus reads only from when to when a person who connects a calendar is busy, to
keep Crew Day visits out of that time. It keeps those times while the calendar is connected, and never what an entry is,
where or with whom. It writes nothing into a calendar. Disconnecting, leaving the business or deleting the account removes
the times and the keys.

## Settings on the server

| Setting | What |
|---|---|
| `CREW_DAY_GOOGLE_CLIENT_ID`, `CREW_DAY_GOOGLE_CLIENT_SECRET` | from step 4 at Google |
| `CREW_DAY_OUTLOOK_CLIENT_ID`, `CREW_DAY_OUTLOOK_CLIENT_SECRET` | the application's id, and the secret's value |
| `CREW_DAY_CALENDAR_RETURN` | the return address, exactly as it is registered |
| `POS_TOKEN_ENCRYPTION_KEY` | seals the keys; the same one that Square and Shopify use |
| `CREW_DAY_CALENDAR_SYNC`, `CREW_DAY_ROUTES_AT_ONCE` | the two switches, last |

Staff's list of switches names whatever is still missing.

## Before it is opened for everybody

- Connect one real Google calendar, one personal Outlook and one work Outlook on staging, and compare the busy times.
- Disconnect each. Google then takes Pantopus off the person's list by itself. Microsoft has no such call for one app, so
  the person takes Pantopus off in their own Microsoft account; the calendar page says so.
