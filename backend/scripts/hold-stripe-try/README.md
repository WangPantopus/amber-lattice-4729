# The automatic card hold, against Stripe's test mode

**NOT TRIED YET, December 27, 2026: don't run this commit against Stripe.** Two things changed since `b140cb1cf3`, which ran: row 4.1 runs by itself, and the made-up people have a verified identity. Try it against the stand-in first, and pin it to the last commit of `claude/hire-by-itself`.

`try.js` plays the automatic hold of the deal agent, for something that is bought and for a helper who is booked, with Stripe's own test cards. It prints one table: what Stripe really did, what we expect, and whether that is the same. The part for things ran against Stripe's test mode on December 27, 2026; the part for helpers (rows 6.1a to 6.8) ran on the same day, with the code of `93f7bed8a6`. What a hold is and what it may do: [13-spending-rules.md](../../../docs/product/deal-agent/13-spending-rules.md) for things, [21-hiring-hold-contract.md](../../../docs/product/deal-agent/21-hiring-hold-contract.md) for helpers.

It should take two to three minutes: a quarter of a minute against the stand-in, up to one more until the server sees the switches, and Stripe's own time, which nobody has measured yet. You need this branch, Docker, the Supabase command line, and a **test** key of the project's own Stripe account.

**What it needs, exactly**

| | |
|---|---|
| Code of the server | This branch: commit `04bbe524e2` of `claude/hire-by-itself`, and nothing beside it but this folder. The script says at its start whether that is so |
| Database | Every migration of this branch. The ones that matter are `20261229400211_what_a_helper_read.sql`, `20261229400214_who_somebody_is.sql`, `20261229400220_one_automatic_booking_allowed.sql`, `20261229400330_one_helper_booked_by_itself.sql`, `20261229400440_after_an_automatic_booking.sql`; without them it stops. A stack started from another branch, `dev` too, doesn't have them |
| Switches | Nine rows of `FeatureFlag`, **in the local database only**, for its made-up people only and only while it runs: `taken_care_of`, `deal_agent`, `deal_items`, `deal_negotiation`, `deal_reserve`, `deal_auto_hold`, `gig_scope`, `deal_auto_reserve`, `deal_auto_hire`. Afterwards they are as they were |

**What it never does**

- It stops before doing anything unless the key is a test key (`sk_test_` or `rk_test_`), and the server and the database are on localhost or 127.0.0.1. The server has to be started from the same folder, with the same key.
- The key is read from the environment, and from nowhere else. It is never printed, stored, or part of the table or of an error.
- It talks to nothing but this computer and `api.stripe.com`. The server sends no mail with the settings of step 2; with a mail server in `backend/.env` that isn't on this computer the script stops.
- All people, things and cards are made up, and no real card can be used. It removes nothing. In a database where somebody else has automatic holds, permissions or offers it doesn't start, because the round that finishes a hold looks at everybody's.
- At its end, also after a failure or Ctrl+C, it lets go of the holds of its own made-up customers in the test account, and of no others. It looks until nothing is on its way any more: after Ctrl+C wait for its last line.

## Steps

1. **The branch and its packages,** from the root of a checkout or worktree of your own:

   ```bash
   git fetch origin claude/hold-stripe-try && git switch claude/hold-stripe-try
   ```
   ```bash
   npx -y pnpm@9.15.4 install --frozen-lockfile --prefer-offline
   ```

2. **A database of your own,** as the repository's guide says (`.claude/skills/check-in-apps/SKILL.md`, section 1). Take a stream that is free ("no runtime"), here `pv`:

   ```bash
   scripts/pulse/stream-runtime.sh status pv
   ```
   ```bash
   scripts/pulse/stream-runtime.sh start pv --env backend/.env
   ```

   It applies every migration of this branch and writes `backend/.env`, which Git ignores. If there is a `backend/.env` already, look at whose it is first. A stack that was started from another branch doesn't have this branch's newest steps.

3. **The key, into the environment** of both terminals, the server's and the script's. This way it is neither shown nor kept in the shell's history: run the line, paste the key, press Enter.

   ```bash
   read -rs STRIPE_SECRET_KEY && export STRIPE_SECRET_KEY
   ```

   An ordinary test key (`sk_test_`) is simplest. A restricted one (`rk_test_`) needs writing for customers, payment methods, setup intents, payment intents, charges and refunds, and ephemeral keys, and reading for events.

4. **The server,** from `backend/`, in the first terminal:

   ```bash
   CSRF_SECRET=local-check-only STRIPE_WEBHOOK_SECRET=local-check-only LAUNCH_FEATURES=open_gigs,marketplace node app.js
   ```

5. **The script,** from `backend/`, in a second terminal:

   ```bash
   node scripts/hold-stripe-try/try.js
   ```

   It finds the server by the port in `backend/.env`. Another one: `--server=http://localhost:<port>`. With `--log` it shows the server code's own messages too. Run it at most once in five minutes: the local sign-in allows only so many.

Send back everything it prints. There is nothing secret in it: Stripe's test ids mean nothing without the key.

## With Stripe's command-line tool (optional)

Only line 5.4 needs it: whether Stripe's messages also arrive by themselves. Everything else runs without it, since the script fetches Stripe's own messages and hands them to the server.

Before step 4, in a third terminal, with the port of `backend/.env`:

```bash
stripe listen --forward-to localhost:<port>/api/webhooks/stripe
```

It has to be signed in to the same test account as the key. It shows a signing secret (`whsec_…`). Give that to the server in step 4 in the place of `local-check-only`, in the same way as the key: `read -rs STRIPE_WEBHOOK_SECRET && export STRIPE_WEBHOOK_SECRET`, and start the server without that word on its line.

## What a good result looks like

**The table always has 42 rows,** and the script says so before it begins. Each has what was expected, what Stripe answered, and one of three results: "same", "different" or "didn't run". A row that didn't run says why, and the others go on without it.

- **Good:** 41 rows "same", and 5.4 "didn't run" when the command-line tool wasn't listening. The script ends with 0 then, and with 1 for anything else.
- **1.1b to 1.7b and 6.1b, how long a hold lasts,** are worth reading in any case. We count on 4 days and 18 hours, and on 7 days with Mastercard, American Express and Discover. Longer is safe and reads "same". **"SHORTER than we count on" is the finding that matters most:** the hold could end before the handover. In the first run, on December 27, 2026, all seven brands answered 7 days: probably one value of the test mode, so it doesn't show how long real cards hold.

The rows are printed in the order 1 to 4, 6, 5.

| Rows | What they are about |
|---|---|
| 1.1 to 1.7 | A hold with nobody there, for each brand |
| 1.8 to 1.10 | A declined card, one whose bank wants the person, a debit and a prepaid card |
| 2.1 to 2.5 | Canceled within 30 minutes and later, let go by a stop, by "Take this back" and by a block |
| 3.1 to 3.3 | "I have it": one charge, the seller's share, all of it given back |
| 4.1 to 4.3 | A lost answer and a second try, and how Stripe treats a key that is used twice |
| 6.1a, 6.1b, 6.2 | A helper booked with nobody there, who has no account at Stripe; how long that hold lasts; the work done and confirmed: one charge and the shares |
| 6.3 | Canceled late: only the fee is charged, out of the whole hold, and the rest is free again. Read what Stripe says of the charge (how much was given back, and whether it reads refunded), and row 5.3 with it: Stripe's messages about it may not change our record |
| 6.4, 6.5 | Canceled in the free time, and by the helper |
| 6.6 to 6.8 | A declined card, a lost answer, and "Take this back" while the bank is asked, for a helper |
| 5.1 to 5.4 | Stripe's messages: which ones, a hold that the bank ends, late and in the wrong order and twice |

Not covered: the payout to a seller's or a helper's bank account, wallets, and a card that somebody types into the apps.

## What the script changes, and how to stop

- **At Stripe, in test mode:** 20 customers named "Madeup" and about 22 payments stay there; none is still held. If the script was killed (`kill -9`), look in the dashboard's test mode for payments that are "Uncaptured", and cancel those of these customers.
- **In the local database:** the made-up people (`hold_try_…`) and what they did stay there. A stop that it played on purpose stays noted in `deal_auto_hold` and `deal_auto_hire`.

Afterwards:

1. End the server, and `stripe listen`, with Ctrl+C in their terminals.
2. Close both terminals, or `unset STRIPE_SECRET_KEY` in them: the key is gone with them.
3. Stop the database. It keeps its data, and starts again with step 2:

   ```bash
   scripts/pulse/stream-runtime.sh stop pv
   ```

This branch isn't meant to be merged.
