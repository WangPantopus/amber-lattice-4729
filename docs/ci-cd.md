# CI/CD

`CI OK` is the required merge check. It includes backend tests, the production
backend image, web lint/type checks/Jest/**production build**, the Identity
Firewall Playwright test, seeder tests, Android, iOS and infrastructure checks.
Mobile workflows are reusable children of CI, so a mobile failure or cancellation
fails the aggregate. Path filtering happens at the job level: a PR runs the
surfaces it changes (a workflow change counts for iOS, Android and the seeder only when it is `ci.yml` or
that surface's own workflow), and a push to `master` or `dev` runs the surfaces changed
since that branch's last successful CI run (not just its previous commit: GitHub drops
pending runs, and their merges must still be tested). A manual run validates every surface (on `dev`
and `master` all but iOS, see below). A PR's
newer push cancels its older run, which ends at once (`CI OK` is skipped for a
cancelled run rather than waiting for a runner). On `master` a running build is never cancelled:
a newer merge waits as the single pending run (GitHub drops older pending ones), so
the latest commit always gets a complete run. Database replay joins the aggregate
only after the verified baseline is adopted.

**On `dev` and `master` the iPhone jobs run beside CI, not inside it** (the founder's decision, December 22,
2026). A server release waits for the whole CI run on those branches, and GitHub can leave an iPhone job
without a Mac for hours and then drop it. That kept every server change off staging for most of a day: 14
runs on `dev` finished, and in all 14 everything except iPhone jobs was green.

- A CI run on `dev` or `master`, one started by hand too, covers every surface except iOS. Its aggregate is
  called `Release checks OK`, and a server release needs it.
- `ios-push.yml` (**iOS CI on dev and master**) runs the iPhone jobs for the same merges and shows their
  result on the commit. No release waits for it. As in CI, one run goes at a time per branch and is never
  cancelled. It tests when the iPhone app or its workflows changed since its own last green run on the
  branch, so what a failed or dropped run left open is tested again with the next merge. To run the jobs by
  hand, start **iOS CI**.
- A pull request still needs the iPhone jobs for its `CI OK`, and so does the `dev` → `master` one. That
  pull request reports on the same commit as `dev`'s own run, so the two results have different names: only
  a run that includes the iPhone jobs says `CI OK`.

The backend job also checks Following activity against disposable PostgreSQL
and PostgREST containers with synthetic fixtures. This tests real filtering,
ordering, and per-Beacon limits without accessing the application database.
The query contracts reuse local digest-pinned PostgreSQL/PostgREST images first,
then try two public registries for the same digest if a pull is throttled. Both
registries failing remains a failed check; no contract is skipped. PostgreSQL
17's image is pinned alongside PostgREST 14 so a fallback cannot change versions.

## Mobile checks

Android runs lint, JVM tests, Paparazzi verification, a debug build and emulator
tests. The navigation smoke tests cover Place, Today, Nearby and Mail. Place's
route retains `root/home` for compatibility. Snapshot updates require inspecting
the diff; do not increase tolerance to hide a failure.

iOS builds the test bundle once for the runner's architecture, preserves symlinks in a tar artifact, then runs
that same bundle on iOS 18.5 simulators: iPhone 16 for pull requests (to spare the
shared macOS runners), and iPhone 16, iPhone 16 Pro and iPhone SE on `dev`, `master` and
manual runs. Swift packages (about 3.7 GB) are cached from `master` only; pull
requests restore that copy but never save their own, which no other pull request
could use and which evicted the other caches. The build skips the index store and
code coverage, which nothing in CI reads. Build and test timeouts are
separate, and cancellation preserves diagnostics. Xcode 16.4/iOS 18.5 retain the
existing snapshot contract. TestFlight archives use Xcode 27.1 to meet Apple's
current SDK upload requirement. UI tests are compiled but not executed on hosted
simulators because the existing XCUITest injection issue is still unresolved;
run them locally with `make test`. The pre-existing token-literal backlog is also
not enforced yet. SwiftLint, SwiftFormat and the icon guard are enforced. Their
pinned SwiftLint and SwiftFormat binaries are cached from `master` the same way;
the lint job downloads them only when no copy is saved, through GitHub's releases
API first and then the github.com download link, retrying both, since that link
sometimes answers 504 for half an hour at a time.

The lint job runs on Linux, so it never waits for a Mac. It uses SwiftLint's
regular Linux build with the SourceKit of the runner's own Swift; the static build
in the same zip can't use SourceKit and leaves out five of our rules, two of them
without a warning. SwiftFormat takes one file per process, because its Linux build
is slow and ran out of its own time limit when given the whole folder. One rule
differs from a Mac: `line_length` ignores links, and only a Mac counts an email
address or a bare `pantopus.com` as one, so a line over 140 characters that passes
`make lint` because of an address fails in CI. Split it.

## How long an iPhone release takes

`ios-beta.yml`, measured from its logs (minutes, on GitHub's `xcode-27` runner: 3 cores, 7 GB):

| Part | 2.2.0 | 2.3.0 | 3.0.0, December 27 |
|---|---|---|---|
| Swift files in the app | 2,653 | 2,902 | 3,843 |
| Tools and signing files | 2 | 3 | 2 |
| Fetching Swift packages | 5 | 7 | 5 |
| Compiling | 38 | 49 | 66 |
| Symbols, signing, export | 3 | 3 | hung at signing |
| Sending to Apple | 1.5 | 11.5 | |
| Apple's processing | 4 | 4 | |
| Whole job | 53 | 77 | about 90, had it finished |

The compile grows with the number of files, roughly a minute for every 60. No file is compiled twice: the compiler works
in batches, and a warning can be printed by more than one of them. The batches are 50 files (`project.yml`), which is
less work than Xcode's 25 and takes little more memory.

Each limit, beside the longest that part has been measured at:

| Limit | Set to | Longest measured |
|---|---|---|
| Whole job | 350 min (GitHub allows 360) | about 90 |
| Build and sign | 210 min | 75 |
| Build prints nothing | 15 min | 4 |
| Upload to TestFlight, with one more try | 75 min | 16 |
| Upload prints nothing | 30 min | 11.5 |
| Signing keychain | never locks | it locked after 60 min until 3.0.0 |
| Apple's API token | 20 min at most (Apple's rule) | made again for the upload; fastlane renews it when it runs out |

When the build passes 100 minutes, look at this table again before the next release needs it.

**What runs out next is memory, not time.** One compiler process (`SwiftEmitModule`) reads the declarations of the
whole app and needs 6.4 GB, on a runner with 7 GB. Two thirds of a sample of its work was the compiler sorting its list of files
again after each expanded macro (`@Observable`), so it grows faster than the app. No setting turns only that off. When
it no longer fits, build on the founder's Mac, or split the app into modules.

**The founder's decision, December 27, 2026:** releases stay on GitHub's free Mac, and nothing is paid for a bigger one.
When GitHub isn't available, the founder's own Mac builds the release with `scripts/local-release.sh`. It is not
connected to GitHub as a runner: the repository is public.

- **It hangs.** `scripts/run-watched.rb` stops a build or upload that has gone quiet, names the program it was in, and
  the run shows the end of Xcode's own log.
- **The upload fails.** The finished `.ipa` is kept first, for 7 days. "Re-run failed jobs" uploads it without
  compiling. The repository is public, and anybody signed in to GitHub can download a public repository's artifacts,
  so the file is locked (`scripts/seal-build.rb`, AES-256 with a key made from the App Store Connect API key). Never add
  the plain `.ipa`, its symbols or `gym`'s log file as an artifact.
- **It says TestFlight already has the build number.** An earlier try got through, or another build took the number.
  In the second case start a new run: re-running keeps the old number.
- **It gets no Mac.** `ios-beta-wait.yml` turns red after 30 minutes, and GitHub emails whoever pushed the tag. The
  release itself keeps waiting.
- **GitHub can't do it.** Build on the founder's Mac: [the iOS guide](../frontend/apps/ios/CLAUDE.md), "Releases".

Swift packages aren't cached for releases: the copy is about 3.7 GB, the repository is already at GitHub's 10 GB cache
limit, and it would save 5 minutes. Compiled files aren't cached either: a store build starts clean.

## Deployment sequence

The queue integration check uses disposable PostgreSQL to verify all registered
consumers, cron handoffs, retries and retention. It also injects a rejected
handoff, slow SQL and a database connection outage: handoffs must retry without
duplicating successful enqueues, and the shared queue circuit must recover.
`patches/pg-boss@12.18.3.patch` fixes that pinned version's swallowed dispatch
errors; keep it until an upstream version passes the same integration check.

Queue SQL has a 5-second server limit, a 1-second lock limit and an 8-second
client limit; obtaining a pooled connection is bounded at 3 seconds. The
server limits are applied with awaited session `SET` commands on every new
connection because Supavisor ignores the corresponding startup parameters.
The integration check simulates that behavior and checks limits after recovery.
These limits apply to queue bookkeeping, not the business handler's one-hour job
expiry. Database failures back off all queue callers together for 30, 60, then
120 seconds, allowing one recovery attempt after each delay. No ambiguous
write is blindly replayed. Application retry settings and cron expressions stay
unchanged; durable dispatcher handoffs use their UUID as the application job
UUID, a one-minute expiry and bounded exponential retries. As before, a database
outage can delay jobs, and pg-boss does not backfill cron ticks that could not be
persisted while the database was unavailable.

Production's independent `HealthMonitoringEnabled` switch creates
`pantopus-backend-health-production` in the existing seeder stack. Once a minute,
it checks public `/health`, performs the same one-row HEAD database query
directly through Supabase, and reads the provider metrics endpoint. It sends
only numbers to Grafana Cloud (`pantopus_backend_*`, see [the Grafana Cloud
guide](grafana-cloud.md)), with 30-day Lambda log retention. The direct database probe bypasses the API host but still
depends on Supabase's REST gateway. Existing business schedule switches are
independent and must be preserved on deployment.

After the API and worker, each release and rollback also refreshes the host's log shipper
(`scripts/deploy/log-shipper.sh`), which sends their logs and the host's numbers to Grafana Cloud once the founder has put
its key on the host; see [the Grafana Cloud guide](grafana-cloud.md). It never fails a release.

Grafana's API/database alerts fire on two bad or missing minutes out of three;
missing resource telemetry alerts after three minutes. Available RAM below 10% or
I/O wait above 25% in three of five minutes also alerts (the CloudWatch alarms
that did this were retired on December 2, 2026). CPU and swap rates require consecutive
samples from a warm monitor; cold starts and counter resets leave rates absent,
not zero. Inspect `pantopus_backend_memory_available_percent`, the swap-in and swap-out rates,
`pantopus_backend_io_wait_percent`, `pantopus_backend_io_stall_percent`, latency and load
together when deciding compute size. Swap occupancy alone does not establish
memory exhaustion, and the provider's disk-credit balance is not exposed by
this scrape endpoint.

1. CI succeeds on a `master` (production) or `dev` (staging) commit. The iPhone jobs aren't part of that run.
2. Deploy Backend verifies the exact commit against the latest CI run and branch
   head (or the overdue rule below). A manual dispatch has the same requirement;
   PR/fork runs cannot deploy.
   GitHub's runs list can come back empty or behind during an Actions incident,
   so when it shows no finished CI run for the commit, each check reads it again
   after 5, 10 and 20 seconds before it fails. A failed or cancelled newest run
   fails at once.
   An automatic run skips quietly (no failure, no notification) when a newer merge
   has superseded its commit and the release isn't overdue, or when nothing in
   `backend/`, `scripts/deploy/`, the root package files or this workflow changed
   since the environment's last release: each rollout replaces the API and
   restarts the worker. A manual dispatch deploys the head even when the backend
   hasn't changed.

   **A release is overdue** when the environment's last rollout finished over 2
   hours ago (`RELEASE_OVERDUE_MS` in `scripts/deploy/require-ci.cjs`). Then a green
   commit on the branch releases even though it isn't the head, as long as it is a
   descendant of the commit that rollout released. Master CI runs one at a time and takes 13–60
   minutes while merges can land every few minutes, so a commit is rarely still the
   head when its CI goes green. Waiting for that held every merge back for over 3
   hours on November 6, 2026. The rule is checked in the preflight and again just
   before cutover, and keeps every other gate: green CI on that exact commit, the
   unchanged-backend skip, the shared concurrency group, migrations before rollout.
   Nothing starts a run on a timer: the next CI run to go green after the 2 hours
   is the one that releases. So on a busy day merges go out in batches, about one
   release every 2 hours, each with everything merged up to its commit. A green
   commit that is still the head goes out at once: on a quiet evening no later run
   might come along to carry it. What follows from the rule:

   - Production can run a green commit that is older than the head, so it can carry
     a bug a newer merge already fixes or reverts until the next release. To keep a
     known-bad commit out, set `BACKEND_DEPLOY_ENABLED` to `false` until the fix is
     green.
   - A release never goes backwards. A rerun of an old run, or of old CI, whose
     commit is no longer the head skips when that commit is the one released or older.
   - **After a failed rollout staging keeps the rule**, since December 26, 2026: the
     host puts the old release back, so what is running is known. The 2 hours then
     count from the failed attempt, and only a commit newer than the one that failed
     releases, whether or not it changes the backend. Production doesn't: there a
     person looks first.
   - The rule stays off while the last release is unknown: after a rollback to
     another digest, a cancelled rollout or, in production, a failed one, or when
     about the last 10 release jobs have no successful rollout. A superseded commit
     then skips as it did before the rule, and only a green head releases. On a busy
     night that takes a merge gap longer than a CI run. So rerunning a failed rollout releases only if its
     commit is still the head; otherwise the run goes green with "Skipped: … last
     rollout: unknown" and nothing ships.
   - A rollback that puts back the digest already running is only a restart: the
     rule stays on and counts from the release that is running. The script reads the
     digests from the two jobs' logs, and takes a log it can't read for a rollback
     to another digest.
   - A release that fails before its rollout (a failed migration, say) leaves the
     last rollout as it was, so each later green commit tries again and fails
     visibly, until about 10 such jobs turn the rule off.
   - A master with no green commit still releases nothing.

   GitHub lists every automatic run under `master`, because a `workflow_run` runs
   in the default branch's context; the run's name says what it releases, for
   example `Deploy Backend to staging (dev <commit>)`. The last release is the
   newest job for that environment whose **Deploy API and worker** step ran, and
   its commit comes from the run's name. GitHub's deployment records can't
   serve: they hold the default branch head instead of the released `dev` commit,
   they include jobs that stopped before the rollout (disabled, failed migration,
   superseded), and Vercel's web deployments land in `Production`, which GitHub
   treats as `production`. After a rollback to another digest, a failed rollout, or
   a release whose run predates these names, the next automatic run whose commit is
   still the head deploys.
3. The environment must explicitly enable deployment and provide all secrets.
   The release job also reads the environment's Supabase sign-in settings
   (`scripts/deploy/check-signin-settings.cjs`, read-only, with the same
   `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_ID`) and hands the result to the
   **Sign-in settings match the apps** job. That job is red when the Apple
   provider is off or its Client IDs lack the iPhone app's bundle ID, because
   Continue with Apple then fails for everyone on the iPhone app (it did in
   production from October 23 to November 10, 2026). It says what to add in
   Supabase; the fix is the founder's, in the console, and the next release run
   goes green. It never stops or delays the release, and a setting that can't be
   read is a warning, not a failure.
4. Build a frozen-lockfile image, push a commit tag, and use its immutable digest
   for the API and worker. No `prod`, `staging`, or `latest` tag is used at runtime.
5. After database adoption, apply validated migrations **before** the application
   rollout. A migration failure stops deployment. Before adoption, migration
   files are frozen and no hosted SQL executes. If a newer commit reaches the
   branch while the release builds, the release stops before cutover and the newer
   commit's run releases it, unless the release is overdue by then. A release that
   stops there has already applied its migrations, which the running application
   tolerates because they are backward compatible. An overdue release applies its
   own commit's migrations only; newer ones wait for their own release.
   `supabase db push` refuses before any SQL runs, so the release fails before
   cutover, when the database has a migration the commit's files lack (a rerun of an
   old run can hit this) or when a file sorts before the last applied migration
   (a pull request that was behind `master` can bring that in). Getting past that
   one takes a person, because applied migrations can't be renamed.
6. On EC2, start the new API beside the live one with background jobs disabled,
   reachable only on the loopback port the live one doesn't use (the target's
   port plus 100 or plus 200). Its `/health` probe must reach Supabase
   successfully before anything else changes.
7. Replace the worker (stop the old one, start the new one, wait for its
   readiness), then switch the API without closing the target's port. A small
   nginx TCP proxy, `pantopus-backend-proxy` (staging:
   `pantopus-backend-staging-proxy`), holds the port host nginx sends to
   (`BACKEND_API_BIND`). On reload it sends new connections to the new API
   while connections already open finish on the old one; its configuration is
   `~/pantopus/proxy-<target>/nginx.conf`, and `docker logs` shows only
   connections that failed. The old API then has up to 60 seconds to finish its
   requests and stops; Socket.IO clients reconnect to the new one. If startup,
   readiness or the switch fails, the proxy stays on (or returns to) the old
   API, partial replacements are removed and the old worker is restored. The
   first release with the proxy moves the port from the API container to the
   proxy, so that one release still drops requests for about 10 seconds.
8. Keep stopped previous containers/images and record the release digest in the
   Actions summary. Never automatically prune the only rollback image. Before
   each pull, remove this repository's untagged release images that no
   container uses (both targets' current and `*-previous` releases stay; older
   ones remain in the registry for rollback), and stop before pulling unless
   the disk has twice the size of the running release free.

Deploy and rollback share `backend-production` / `backend-staging` concurrency
groups. A host `flock` also prevents overlapping script invocations. Database
writes occur inside the same workflow lock. Disable deployment in the old
repository before enabling this one: GitHub concurrency is repository-scoped.

## Configure each environment

Create `production` and `staging`. Restrict production to `master`. Staging must
allow `master` (the default-branch context of `workflow_run`) and `dev` (manual
runs). The workflow independently verifies the source branch. Optional required
reviewers can be added if your release policy calls for approval.

Set these **environment** secrets in each environment, using distinct hosts and
database projects where applicable:

| Secret | Value |
|---|---|
| `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN` | Image repository credentials |
| `EC2_HOST`, `EC2_USERNAME`, `EC2_SSH_KEY` | SSH host, account and private key |
| `EC2_KNOWN_HOSTS` | Verified OpenSSH known_hosts entry for that host |
| `SUPABASE_ACCESS_TOKEN` | Supabase access token for the CLI |
| `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD` | That environment's project ref (20 letters) and database password |

And these environment **variables**:

| Variable | Value |
|---|---|
| `BACKEND_API_BIND` | `127.0.0.1:8000` (production) or `127.0.0.1:18001` (staging); the target's proxy listens there, and its API on `127.0.0.1` at that port plus 100 or plus 200 (8100/8200, 18101/18201) |
| `SUPABASE_SESSION_POOLER_HOST` | The project's session-pooler host (below) |
| `DB_MIGRATIONS_ENABLED` | `true` once the project's database has every migration in `supabase/migrations` (`supabase db push --dry-run` reports nothing to push); until then each release stops at **Require database releases in this environment** |
| `BACKEND_DEPLOY_ENABLED` | `true`, last |

Verify host keys through a trusted channel (for example the EC2 console). Do
not blindly accept a key obtained over the same untrusted network connection.
The SSH user needs Docker access, `flock`, and `~/pantopus/.env.prod` or
`~/pantopus/.env.staging`. Configure the API to listen on port 8000. Those env
files carry runtime secrets; they are never copied into an image or Actions
artifact. The deployment overrides `PGBOSS_ENABLED` and `CRON_ENABLED` to false
on the API and true on the worker. `DATABASE_URL` is needed for pg-boss; the
worker retains the application's existing cron fallback if it is unavailable.

Candidate, API and worker also receive `NODE_ENV=production` and `APP_ENV` equal
to the deployment target. Staging requires `LOB_ENV=test`, a Lob `test_` key and
a Stripe `sk_test_` or `rk_test_` key. This preserves production security defaults
while preventing live payments and postcards through these credentials. See
[staging runtime setup](staging-notification-setup.md#hosted-staging-runtime).

Set environment variable `BACKEND_DEPLOY_ENABLED=true` only after configuring
all secrets and the host. Missing secrets then fail clearly; a disabled
environment produces a notice and no release notification.

Staging's database took the migrations on October 7, 2026. A new production
project takes them the same way (launch checklist P2A); adopting an older
project follows
[supabase-migration-automation-runbook.md](supabase-migration-automation-runbook.md).
Do not point staging migration credentials at the production project.

For IPv4 runners, set the environment **variable**
`SUPABASE_SESSION_POOLER_HOST` to the shared session-pooler hostname shown in
that project's Supabase **Connect** dialog (`aws-<index>-<region>.pooler.supabase.com`).
Copy the exact hostname; the region alone does not determine the pooler index.
The workflow uses port 5432 and the existing `SUPABASE_DB_PASSWORD` secret through
`PGPASSWORD`, without putting the password in command arguments. This avoids
depending on the CLI's automatic IPv6-to-pooler fallback. Leave the variable
empty only when the runner can reach the linked project's default connection.
The migration dry run skips Vault updates so it remains read-only.

## Rollback

Run **Rollback Backend** from `master` for production or `dev` for staging.
Supply a previous successful release's `sha256:...` digest from its Actions
summary. The repository name comes from the environment, not from input.
Rollback uses the same candidate/readiness/recovery script and restores both API
and worker. It does not undo database migrations; use backward-compatible
expand/contract schema changes so the previous application remains usable.

Supplying the digest that is already running restarts the API and worker without
changing the release, for example after an env file change on the host. Overdue
releases carry on after that. After a rollback to an older digest they stop until
a green commit that is still the branch head releases (see "Deployment sequence").

If automatic recovery itself fails, the workflow reports a critical error.
Inspect retained `*-previous` containers on the host and recover service before
retrying. A failed first deployment has no prior service to restore.

Rehearsed on October 6 with real Docker against a throwaway local Supabase stack
(L4, `scripts/deploy/backend.sh --local-image` with two production images):
deploy A, deploy B, then roll back to A each took 21–24 s and left the other
release's containers stopped as `*-previous`; the API was unreachable for about
2.6 s during a swap. A release whose candidate could not reach the database
stopped after readiness timed out without touching the running API, and an image
whose revision label didn't match the expected commit was refused at once.

Rehearsed again on November 3 for the proxy (ZDD, PR 3206) on a local imitation
of the host: its own Docker engine, host nginx in front of ports 8000 and 18001,
a registry, and Postgres with PostgREST for `/health`. Request loops ran through
host nginx (`/`, `/health`, a POST and six signed-in Socket.IO connections).
With the previous script, a release refused requests for 14 s and 26 s: the old
API waited out its 10 s shutdown timer whenever a socket was open, then the
worker stopped, then the new API booted. With the proxy, releases, a rollback to
the older digest and a staging release had no failed request and no refused
socket; requests running on the old API finished before it stopped, and sockets
closed cleanly and reconnected. A new API or worker that failed readiness, and
a release stopped with SIGTERM, ended with the old API still serving and no
failed request. A host restart brought back the proxy and the live API.

## Release flow: staging first

All new code merges to `dev` first; `master` stays the default branch and is
production. PRs target `dev` (`gh pr create --base dev`). Each `dev` merge runs
CI and, when it passes, releases the backend to staging. The founder checks
staging, then opens and merges one `dev` → `master` pull request, as a merge
commit so both branches keep one history; its CI on `master` releases
production. A fix the founder sends straight to `master` is merged back into
`dev` at once. `master` stays GitHub's default branch because `workflow_run`
releases run in the default branch's context and the `production` environment
accepts only `master`.

## Required check and permissions

Protect `master` with required check `CI OK`, strict up-to-date branches, and
admin enforcement. Use the GitHub Actions app as the expected source. Do not
require path-filtered standalone mobile workflows. The workflows themselves use
read-only repository permissions and keep deployment secrets out of PR jobs.

## Mobile releases and notifications

- iOS: `ios-v*` tags or manual dispatch use `ios-release`. Configure
  `STRIPE_PUBLISHABLE_KEY`, `MATCH_GIT_URL`, `MATCH_PASSWORD`,
  `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`,
  `APP_STORE_CONNECT_KEY_CONTENT` (base64 `.p8`) and `APPLE_TEAM_ID`.
  The signing repository also needs `MATCH_GIT_BASIC_AUTHORIZATION` (base64
  `username:token`) or your supported private-repository authentication.
  `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` are optional. With
  all three set, the run uploads the build's dSYMs to Sentry before the
  TestFlight upload, and a failed Sentry upload stops the run there. Leave
  them unset while Sentry is off for the pilot ([founder decision
  B](compliance/appstore-privacy-labels.md#diagnostics)): the workflow writes
  no `SENTRY_DSN` into the build, so the app sends no crash reports to
  symbolicate.
  Each upload's build number is one more than TestFlight's newest upload, of
  any version. An `ios-vX.Y.Z` tag sets the version (`MARKETING_VERSION`) to
  X.Y.Z, and a run from any other tag stops before signing; a run from a
  branch keeps `project.yml`'s 1.0.0. Nobody edits `project.yml` for a release.
  No workflow submits for App Store review. From `frontend/apps/ios`,
  `make release VERSION=X.Y.Z` (`fastlane release version:X.Y.Z`) submits
  TestFlight's newest build of X.Y.Z, with the metadata and screenshots under
  `fastlane/`, without rebuilding; a CI run on an `ios-vX.Y.Z` tag would take the
  version from the tag.
  How long it takes, what stops it and what to do when it fails:
  [How long an iPhone release takes](#how-long-an-iphone-release-takes).
- Android: `android-v*` tags or manual dispatch use `android-release`. Configure
  `ANDROID_KEYSTORE_BASE64`, `PANTOPUS_KEYSTORE_PASSWORD`, `PANTOPUS_KEY_ALIAS`,
  `PANTOPUS_KEY_PASSWORD`, `PLAY_STORE_SERVICE_ACCOUNT_JSON`,
  `PANTOPUS_API_BASE_URL`, `PANTOPUS_SOCKET_URL`, `STRIPE_PUBLISHABLE_KEY`,
  `MAPS_API_KEY` and `GOOGLE_SERVICES_JSON` (the Firebase config for
  `app.pantopus.android`; the committed `app/google-services.json` is a build
  placeholder, so the release job refuses to run without the real one). Each
  upload takes the next free `versionCode`: one more than the highest on Play's
  tracks or the workflow's run number, whichever is higher. An `android-vX.Y.Z`
  tag sets `versionName` to X.Y.Z; a run from a branch keeps 1.0.0. Nobody edits
  `app/build.gradle.kts` for a release. Store acceptance/signing must be verified
  with the actual accounts before the first release.
- Optional repository secrets `SLACK_WEBHOOK_URL` / `DISCORD_WEBHOOK_URL` send
  production deployment outcomes. A disabled deployment is not a success alert.

## Places index

`places-index.yml` rebuilds the public places the Plans place picker lists
(parks, courts, playgrounds, libraries, community centers, cafés, bars,
restaurants) and, in the same run, the named venues the post place-tag picker
lists (restaurants, cafés, bars, schools, places of worship, parks, stadiums,
theaters and other venues, museums, shops, hotels, stations and more) for every
US OpenStreetMap extract from Geofabrik, on the 3rd of each month and by hand
(Actions → Places Index → Run workflow; `regions` limits a test build). It
publishes `manifest.json` and `places-<yyyymmdd>.bin`, and
`venues-manifest.json` and `venues-<yyyymmdd>.bin`, on the `places-index`
pre-release, with the ODbL credit. It needs no secrets: the job's own token
writes the release. The backend reads the areas it needs with range requests
(`backend/services/plans/placesIndex.js` and `backend/services/geo/venues.js`;
`PLACES_INDEX_URL` and `VENUES_INDEX_URL` point elsewhere, and an empty value
turns an index off), and asks the public Overpass servers only where an index
can't answer: for venues, outside a coarse outline of the US
(`backend/services/geo/usOutline.js`), because the state extracts spill past the
border. A venues index built from an older selector list
(`placesIndexFormat` `VENUES.VERSION`) is never read. A build with under 80% of
either published index's elements is not published. A pull request that
changes the build runs it on two small extracts and publishes nothing.

## Area cells

The Sky's homes-per-cell file (which size of area each 0.005° cell of the US
gets, from the 2020 Census housing counts by block) ships with the backend in
`backend/data/area-cells` (1,381 tiles, 5.5 MB), so staging, production and a
local backend read the same areas with nothing to publish or set
(`backend/utils/areaCells.js`). The Census counts don't change; to rebuild it
after a change to the rule, run
`node backend/scripts/area-cells/build.cjs --out backend/data/area-cells` (about
three minutes, 1 GB of public Census tables read) and commit the result.

`area-cells.yml` runs the same build by hand (Actions → Area Cells → Run
workflow; `states` limits a test build) and prints counts. With `publish` on,
from master and for a full build only, it uploads the file to the property
index's private storage under `area-cells/v1/`; that is needed only for a
server pointed there with `AREA_CELLS_URL`, and that storage belongs to the
property index, so publish only when its owners say so.

## Runners and actions

Linux jobs run on `ubuntu-24.04`, pinned so GitHub's move of `ubuntu-latest` to
Ubuntu 26 (from October 19, 2026) doesn't change the image during the pilot
launch; move the pin deliberately later. Every action uses a release that runs
on Node 24. Release workflows pass secrets to scripts through `env`, never by
template interpolation inside a script.

## Local checks

```bash
pnpm install --frozen-lockfile
pnpm --dir backend run test:privacy
pnpm --dir backend test
pnpm --filter=@pantopus/web lint
pnpm --filter=@pantopus/web type-check:gate
pnpm --filter=@pantopus/web test
pnpm --filter=@pantopus/web build
node --test scripts/deploy/*.test.cjs scripts/db/*.test.cjs scripts/staging/*.test.cjs
pnpm db:check
docker build -f backend/Dockerfile --target production .
```

Android: `./gradlew ktlintCheck detekt :app:lintDebug test paparazziVerify
:app:assembleDebug` from `frontend/apps/android`, plus
`connectedDebugAndroidTest` with an emulator. iOS: `make lint` and `make test`
from `frontend/apps/ios`. Seeder: `pytest tests/ -q` from `pantopus-seeder`.
