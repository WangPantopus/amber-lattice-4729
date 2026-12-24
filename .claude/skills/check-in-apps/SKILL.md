---
name: check-in-apps
description: Run Pantopus on web, iPhone and Android against a local backend and database to check a change. Use before saying a change to a screen, route or flow works, or when a local run, sign-in, build or emulator misbehaves.
---

# Check a change in the real apps

For Claude only. Other AI tools: follow `AGENTS.md`.

How much to check is in the root `CLAUDE.md`. Run only the parts your change touches, and read the platform file before
starting that platform: [web](web.md), [iPhone and iPad](ios.md), [Android](android.md).

## 1. Your own database and backend

Other sessions share this Mac. Use your own database, ports, simulator and emulator, never theirs.

1. Install packages from the worktree's root: `npx -y pnpm@9.15.4 install --frozen-lockfile --prefer-offline`. Run it
   again after merging `dev`; `Cannot find module …` at start means it is behind the lockfile.
2. The next steps need `supabase` on your PATH, and `npx supabase` gives a broken copy here (exit 137). In a new folder in
   your scratchpad: `npm pack @supabase/cli-darwin-arm64@2.116.0`, `tar -xzf *.tgz`, then add its `package/bin` to PATH.
3. Find a free stream: `scripts/pulse/stream-runtime.sh status <pb|pi|pa|ps|pc|pv>`. "no runtime" means it is free; any
   other answer means it is someone else's.
4. Start it: `scripts/pulse/stream-runtime.sh start <stream> --env backend/.env`. It applies every migration in your
   branch and writes a `backend/.env` that Git ignores. If `backend/.env` already exists, look at whose it is first.
   The backend's port is the stream's base + 100 and the web's is base + 101 (the script's header lists the bases).
5. Start the backend from `backend/` with `APP_URL=http://localhost:<web> CSRF_SECRET=local-check-only node app.js`. Without
   a fixed `CSRF_SECRET`, every restart signs web sessions out of writes ("CSRF token missing or invalid").

Never print or commit keys, passwords or tokens. Use made-up people at `example.com` addresses with a last name;
sign-in refuses `@example.invalid`, which `scripts/pulse/accounts.cjs` makes.

## 2. Check

1. Write down what must be true, then do those steps in the app as a person would.
2. Relaunch or reload and look again. Look as the other person too, where there is one.
3. Before stopping, compare your pull request's "Checked" list with what you opened. Name what you couldn't check:
   hosted services, physical phones, live payments.

## 3. Clean up

- Stop a process by its port or PID: `lsof -tiTCP:<port> -sTCP:LISTEN | xargs kill`. Never `pkill -f`: it has stopped
  other sessions' backends and Docker.
- Free your stream: `supabase stop --no-backup --workdir ~/.config/pantopus/pulse-<stream>-runtime` deletes its database;
  then remove that folder, so the stream shows as free. Only ever your own.
- Delete the simulator or emulator you made. Delete test rows only by ids you noted.
- Put tracked files back: `next dev` with `NEXT_DIST_DIR` rewrites `frontend/apps/web/tsconfig.json`, and its `.next-…`
  folder isn't ignored by Git.

## Backend facts

- Background jobs don't run locally (`PGBOSS_ENABLED=false`): call the job's service function from a small script.
- Sign-in is rate limited: sign in once per account and reuse the session.
- The backend keeps feature switches for 60 seconds. Mail and card screens need their keys in both `LAUNCH_FEATURES` and
  `NEXT_PUBLIC_LAUNCH_FEATURES`.
- For Stripe, Claude, Mapbox or another date, preload a small stand-in with `node --require <file>`; keep it out of
  worker threads (`isMainThread`) and out of Git. Real payment sheets can't open locally.
- An invited guest's `HomeOccupancy` row is `verified` with `role_base` `guest`, so "verified" alone doesn't mean they
  live there.
- The full backend Jest suite can fail one to three different tests on this Mac. Run the failed files alone before
  believing them.
- A migration that adds shared `AddressCalendarRule` rows must raise the count in
  `scripts/db/contracts/reference-defaults.sql`; then run `node scripts/db/sync-sql-contracts.cjs`.

## CI facts

- iPhone jobs that end without steps, or say "not acquired by Runner" in the job's annotations, never ran: GitHub had no
  Mac. Once the whole run has ended, `gh run rerun <run> --failed`. A new push goes to the back of the queue.
- An Android job that fails with "Received status code 429" from Maven Central didn't test the code. Re-run it the same way.
- Any file under `frontend/apps/ios` or `frontend/apps/android`, a guide included, starts that app's full checks.
- Staging is released after the "Release checks OK" of the push to `dev`, which leaves the iPhone jobs out. Check the
  "Deploy API and worker" step before saying a change is there.
