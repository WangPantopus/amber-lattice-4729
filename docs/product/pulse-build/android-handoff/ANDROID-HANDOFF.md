# Pulse, reinvented: Android hand-over (for another account or an engineer)

Written by LEAD-11 on 2026-11-29 from about 01:30 Pacific, on the founder's order of 2026-11-28 22:5x (in full in `IOS-WEB-FIRST.md`
section 8): the server, the web and the iPhone are finished on this account; **Android's remaining work is handed over, with everything
committed and pushed, what is done, and exactly where to resume, so that nothing is missed and nothing is done twice.** This file is the
entry point. It is kept current until the pause; its last section says what was still moving when it was written.

## 1. What "Pulse, reinvented" is, and the rules that bind every change

A rebuild of the Pulse tab and Moments on iPhone, Android and web with one backend, behind ONE server switch, `pulse_reinvented`
(a `FeatureFlag` row: off, on for chosen accounts, or on for everyone). The rules (`BRIEF.md` sections 1 and 7; the repository's
`AGENTS.md`):

1. **With the switch off, every screen, request and answer equals today's `dev`. Nothing of today's is deleted, renamed or changed.**
   New screens and code sit beside today's and are reachable only with the switch on for that person.
2. **A file is "today's" if it existed before the build: `git cat-file -e 9a6ea7fd45:<path>` succeeds.** Every line added or changed in a
   file of today's is read by the lead before it merges, with the build's own code behind it (the guard that makes it do nothing with
   the switch off). A pull request that touches only the build's own files merges on green after it is tried in the real app.
3. Every pull request goes into `dev` (`gh pr create --base dev`). Never merge or push to `master`. Only the founder touches production,
   hosted settings and databases, money, credentials, the stores.
4. Verify in the real app on an emulator against a real local backend and database: two accounts acting on each other, after a
   relaunch, the switch off and on. An API answer, a mock or green checks alone are not proof. Say what could not be verified.
5. No new unit tests. Additive migrations only. No secret, env value or real person's data in Git, pull requests, screenshots or notes.
6. New words never say "neighbor" or "neighborhood".
7. Every pull request's body ends with two true lines: `Switch off: unchanged, checked on <which app and how>` and
   `Switch on: <what you did in the real app>`. Every open Android draft now says "not tried on a device: waits for the hand-over".

## 2. Where everything is (the coordination folder `~/pantopus-moments/pulse-reinvented/coord/`)

| File | What it is |
| --- | --- |
| `ANDROID-HANDOFF.md` | this file |
| `status/AND-RESUME-TRIES.md` | **the one ordered list of the 31 open Android drafts:** row, pull request, branch, head, stack parent, owner, lines of today's with their GO, checks, the tries each owes, lane by lane (S1 to S12 on one emulator, P1 to P17 on the other), "where to start" |
| `status/AND-ROWCHECK.md` | **the map of Android against the whole design:** every row of `DESIGN.md` section 6 (51), PHASE-5's five, PHASE-6's A to L and section 8's M to P: built in dev / partly / an open draft (which) / not written / a recorded difference |
| `ANDROID-PARITY.md` | what the iPhone does that Android does not yet (the iPhone is the reference), each a line of work or a recorded reason |
| `status/AND-HANDOVER-STUDIO-AND-19.md`, `-20.md` (with `-20-today-lines.diff`), `-21.md`, `-22.md`, `-23.md`, `-25.md` | each owner's notes: its worktree and branches, its drafts in try order with stack parents, every line of today's and where its GO is, what of its track is not written, faults known by the code, its exact next step |
| `status/STUDIO-AND-22-*-today.diff`, `status/STUDIO-AND-15-*-today.diff`, `status/STUDIO-AND-20-placed-today.diff` | the exact approved text for lines in files of today's |
| `BRIEF.md`, `DESIGN.md`, `PHASE-1.md` to `PHASE-6.md`, `IOS-WEB-FIRST.md`, `CONTRACT.md` | the brief, the design's 51 rows, each phase, the order of work, the server's contract (field names, routes, answers) |
| `LOCKS.md`, `tools/capacity.sh` | the device locks and the capacity check for this Mac (memory is the limit: 32 GB) |
| `status/IOS-ROWCHECK.md`, `status/IOS-SHAPES.md`, `status/IOS-O-ACTIONS.md` | the iPhone, to compare Android against |
| `status/LEAD.md`, `QUESTIONS.md` | the lead's numbered passes (every GO and decision; very large: grep it, never read it whole) and the sessions' questions and answers |

If you are not on the Mac that holds that folder: the same hand-over files are in the repository under
`docs/product/pulse-build/android-handoff/` (a docs-only pull request into `dev`; see section 9).

## 3. What is merged on Android

Everything in `status/AND-ROWCHECK.md` marked as built: phase 0 (the Studio: the shell, stamps, the postmark, signals, text, draw,
cutouts with the stand-in, the two cameras, loop first part), phase 1 (the one Pulse tab), phases 2 to 4 but the rows named there,
PHASE-5 (see the picture first, filters, the motion photo, the map's dark look), PHASE-6 A to L on the phone's shape (the map as the
screen with the sheet, the top line and the rail, the list that follows the map, sizes, picture-first pins, items anywhere in the
Studio, the details sheet). About sixty Android pull requests of this build are in `dev`. **Nothing written on Android since
2026-11-28 16:20 Pacific has been tried on a device** (the Mac was given to the iPhone and the web): that work is the 31 drafts below.

## 4. The 31 open drafts (heads read from GitHub by the lead at 01:30 Pacific, 2026-11-29; all are drafts; no check failing)

Every head below is in `status/AND-RESUME-TRIES.md` and every pull request is in its owner's hand-over notes (checked by script).
**Before a try, read the head again (`gh pr view <n> --json headRefOid`).**

| Owner (notes) | Pull requests (branch) | What |
| --- | --- | --- |
| Studio track, `AND-HANDOVER-STUDIO-AND-20.md` | #5298 `and15/text`, #5299 `and15/makers`, #5300 `and15/video`, #5301 `and15/trim`, #5303 `and15/several` (one stack, in that order); #5353 `and20/touch`; #5367 `and20/placed`; #5386 `and20/caption` | words anywhere on the canvas; the fog-wipe and swatch makers; a video whole on the first screen; trim; several picked as a row; every Studio item answers over 44 dp; a placed video drawn where its author put it; the caption typed at the viewer's size |
| Pulse screen, `AND-HANDOVER-STUDIO-AND-21.md` | #5327 `studio-and-17/pin-drags`, #5344 `studio-and-17/kept-card`, #5349 `studio-and-17/window-move` (section 8 M), #5363 `studio-and-21/edge-swipes` (N, on #5349), #5364 `studio-and-21/sheets-still`, #5393 `studio-and-21/reread-after-viewer`, #5404 `studio-and-21/map-clear-part` | a drag that starts on a pin moves the map; an ended kept Moment opens as its kept card; the list window moved by its header on a wide window; the list and Filters in and out by the edges; two sheets that move only by their handle; the map read again when the viewer closes; the map back after Explore and a flown-to pin in the clear |
| Post window, decks, `AND-HANDOVER-STUDIO-AND-22.md` | #5347 `studio-and-22/window` (O, on #5363), #5358 `studio-and-22/window-post` (on #5347), #5390 `studio-and-22/window-column` (on #5358); #5338 `studio-and-22/deck`, #5341 `studio-and-22/suggest` (on #5338) | a tapped Moment in its own floating window (it rests, never closes by itself; the timer stays with the person); a post in the window; the window's column and a picture post beside it; step decks; Illuminate's suggestion |
| Pulse track, `AND-HANDOVER-STUDIO-AND-19.md` | #5335 `studio-and-19/depth`, #5355 `studio-and-19/window`, #5356 `studio-and-19/piece-kept`, #5388 `studio-and-19/mailit-back`, #5394 `studio-and-19/near-you-edge` | depth windows; the home-window switch after "no home"; an ended pinboard piece as its kept card; Back closes Mail it while it mails; My Atlas's "Near you" to the edge |
| Loop, `AND-HANDOVER-STUDIO-AND-23.md` | #5339 `studio-and-23/loop`, #5340 `studio-and-23/motionloop` (after #5339) | loop on a video Moment; "Make it a loop" on a motion photo |
| Rows, `AND-HANDOVER-STUDIO-AND-25.md` | #5357 `studio-and-18/quote`, #5360 `studio-and-25/voice`, #5368 `studio-and-25/places-gutter`, #5395 `studio-and-25/sheets-still` | Quote (words lifted from the photo); Voice Spark; the sideways rows' gutter; the Blur and field guide sheets at one height |

**The floating-window drafts are one chain: #5349 → #5363 → #5347 → #5358 → #5390.** Merge a stack from its bottom up, each on green after
its own try; never `--delete-branch` under a stack; rebase the next one and read its lines of today's again.

## 5. Lines in files of today's that the lead has cleared (compare again at each new head, before each try and before each merge)

The exact text is in the diffs named in section 2 and in each owner's notes; the GO for each is in `status/LEAD.md` (grep the file's
name). At the heads above:
- #5298: `MomentsMarksEditor.kt` +34 −4 (the canvas above the measured tools; `measuredInStudio`).
- #5338 and #5341: the deck's +2, +2, +23 (`status/STUDIO-AND-22-deck-today.diff`).
- #5339 and #5340: `MomentsDtos.kt` +4, `MomentsComposeViewModel.kt` +17 / +32, `MomentsViewerScreen.kt` +15 −5 (the `loopMuted` effect).
- #5347: `MomentsViewerScreen.kt` +5 −2 (`nextByItself(inWindow)` at the video's end and the clock's end; `LocalMomentWindow` is false
  everywhere but inside the floating window).
- #5358: `RootTabScreen.kt` +15 (`postLinks`, inside the switched-on branch).
- #5367: `MomentsDtos.kt` +2, `MomentsViewerScreen.kt` +16 −12 (`MomentPlacedStage`; `status/STUDIO-AND-20-placed-today.diff`).
- #5390: `MomentsViewerScreen.kt` +6 (`LocalWindowColumn`, null everywhere else) and `PulsePostDetailScreen.kt` +2 −1
  (`LocalPostPicture`, false everywhere else).
- The Studio stack #5299 to #5303: the approved lines in `status/AND-HANDOVER-STUDIO-AND-20-today-lines.diff`.
- Every other draft touches only the build's own files (checked at the heads above by each owner; the lead checked the file lists as
  GitHub gives them when each was opened).
**A new line in a file of today's is never merged on its author's word: someone other than its author reads it against the rule.**

## 6. What is NOT written yet on Android, and faults known by the code (work for the next owner; none of it is started anywhere)

From the owners' notes, the iPhone's and the web's last walks, and the lead's decisions of 2026-11-28/29 (each is in `status/LEAD.md`):
1. The 15-minute edit crops a Moment that was posted whole (`studio/MomentsStudioEdit.kt`, `ContentScale.Crop`; the iPhone's #5376).
2. **In dev now:** with the sheet at full height a row's first tap only lights its hidden pin; the second opens it
   (`ReinventedPulseScreen.kt` about lines 383 to 392). The rule: where the list covers the map (the phone at full) the first tap opens.
3. Closing the floating window does not give the focus back to its row or pin (#5347's known gap).
4. A pinboard and a post's ringed face inside the floating window (the iPhone's #5391); "Show on the map" from a Moment in the window
   (the iPhone's #5407); **Repost and Send ("Pass it on") in a post's window** (decided 2026-11-29; not built on the iPhone either: the founder took the phone build without it; check #5358).
5. The list keeps its place while the keyboard is up beside it (the iPhone's #5406); a tapped row stays in view when the map flies to it
   (#5401); the flown-to pin lands in the part of the map the list follows (#5409; Android's draft #5404 covers the phone's top line).
6. Leaving Explore for Around me brings the map back (draft #5404); **Close circle back to Around me brings the map home** (the web's
   #5416; read Android's code for it).
7. Guess the spot still opens at two heights (#5364 and `MomentsGuessSpots.kt`).
8. Once trim (#5301) is in, a trim set before a loop is made would cut the loop file: two lines, one in today's `useStudioVideo` (a GO first).
9. Opening Text in the Studio froze the app about five seconds, twice, on a just-restarted emulator (found for #5298): reproduce first.
10. The Studio's close X is a 44 dp circle with a 20 dp X; the rule is an 18 icon in a 36 circle with a 44 touch area: settle and mend.
11. To read in the code: does a Studio "+ Ask / Kind" post keep a motion photo's motion?
12. Section G of PHASE-6 (the gesture walk over every screen this build made) is owed on Android for everything since 16:20; the list of
    screens is at the end of `status/AND-RESUME-TRIES.md`.
13. **The code review of this build (server, web, iPhone; Android was left out of it).** Its findings, with files and line numbers,
    are in the founder's `~/Downloads/pulse_reinvented_code_review.md`; the state of each is in the description of pull request #5413
    (the founder's own, kept open, not to merge) and in `~/handoffs/pulse-review-fixes-handoff-2026-11-29.md`; a second session of the
    founder's works the rest. **Not checked on Android, and by that review's author the same kind of fault is likely there for:** I-C2
    (blur boxes on a placed or turned photo), I-C4 and I-H2 (what goes out under a made-up name or with no location), I-C10 (nothing of
    the new Pulse reset on sign-out), I-C12 (the list's kept first page not keyed by reach and circle), I-C11 (Eyes on and Relics near you
    hung on the old chip), X-H1 (an ended kept Moment opened by its id), X-H3 (a card with no name); X-H2 (passing on a Heads-up) is fixed
    on the server for every app. **Read each on Android's code and mend what is there; these are privacy and safety faults, so they come
    before the "nice to have" items of this list.** When #5413 lands, three server answers that Android reads change (all additive or
    narrowing): `post_kind` is added to search and field-guide cards; an unopened sealed Moment answers `motion`, `pinboard`, `plan`,
    `convergence`, `loop` as null and its replies zeroed; `stamps: false` on the place preview counts as not asked. Do not mend twice:
    look in #5413 first.

**Recorded differences, NOT to build (each with its reason in `status/LEAD.md` and `ANDROID-PARITY.md`):** no globe (Google's map has
none); the fold's hinge rule and the keyboard shortcuts of section 8; the subject lift only in the Studio (a stand-in on the debug
emulator; the real model needs a Play Store image or a phone); "Your day" by the picker; the widget shows a name and picture only where
today's Mail opens without asking; Back stepping a page inside the reach dial.

## 7. Where to resume, exactly

1. Read this file, `IOS-WEB-FIRST.md` section 8, `BRIEF.md` sections 1 and 7, `LOCKS.md` (its last four sections), then
   `status/AND-RESUME-TRIES.md` in full and the six `status/AND-HANDOVER-*.md`.
2. `git fetch`; check every head in section 4 against GitHub; check that `dev` has not moved under a draft's files (each draft was
   rebased on `dev` on 2026-11-28 between 21:40 and 23:10; the iPhone and the web merged into `dev` after that, in their own files).
3. Bring up the rig (section 8): the server on `dev`, then the two emulators, one lane each; **at most two devices in use at once**, each
   under its lock; one Android build at a time.
4. **Lane S from S1 and lane P from P1, in the list's order.** For each row: build that draft's tree, do its tries on the emulator (both
   switch positions, two accounts, a relaunch), write what was seen into the pull request's body, take it out of draft, merge on green
   (`gh pr merge <n> --merge`), check its head in `origin/dev`, rebase the next draft of its stack and read its lines of today's again.
5. Then section 6's list, one small pull request each; then the gesture walk; then bring `status/AND-ROWCHECK.md` to its final state and
   report what is built, what is left out and why.
6. **One owner per file, as now:** the Studio's files (`ui/screens/moments/studio/…`), the Pulse screen (`ui/screens/feed/reinvented/…`
   but `window/`), the post window (`…/reinvented/window/`), the Pulse track (`ui/screens/feed/living/…`, `…/after/…`), the rows
   (`ui/screens/moments/fieldcard/…`, blur, voice, quote). A hook in another track's file is announced first.

## 8. The rig on this Mac (no secret is written here; env files stay where they are and out of Git)

- **The server:** the build's local backend answers on port 44761 (on `dev`; the server session keeps it there), a model stand-in for
  field cards on 44790, and the local database stacks in Docker. `status/STUDIO-SRV-13.md` and `status/STUDIO-SRV-12-HANDOFF.md` say how
  it is run and how the switch is turned on for a test account. Never touch port 8000, the main checkout or simulator EB5AD759 (the
  founder's own).
- **The emulators:** `pantopus_studioand` (port 5602, lane S), `pantopus_studioandpulse` (port 5604, lane P), and
  `pantopus_studioand_play` (a Play Store image, for the real subject lift only; no Google sign-in). They are shut down, their data kept
  (sign-ins and installed builds). Start them with the launch kit's `devices.sh` (`~/.config/pantopus/launch-kit/`), never wiping data.
- **Locks and capacity:** `mkdir coord/locks/android-device.lock` (and `-2`) before a try; `coord/tools/capacity.sh` before a build or a
  boot; twenty-minute turns while someone waits. The helpers are in `coord/tools/and20/` and `coord/tools/and23/`.
- **Worktrees:** each owner's is named at the top of its hand-over notes; every one is clean with everything pushed (their word; the
  heads on GitHub are the truth).
- **The sessions:** every Android builder and spare of this build is kept, not archived (the founder: "we will come back take a one more
  look"). They are idle. A new owner works from the branches on GitHub; it does not need those sessions.

## 9. A copy in the repository

So that an engineer without this Mac has the hand-over with the code: a docs-only pull request into `dev` adds
`docs/product/pulse-build/android-handoff/` with this file, `AND-RESUME-TRIES.md`, `AND-ROWCHECK.md`, `ANDROID-PARITY.md` and the six
owners' notes, with home-directory paths shortened to `~`, and no session id, coordinate, token, env value or person's data in them. Its
number is written here when it is open: **#5418** (docs only, into `dev`).

## 10. Not verified anywhere on Android

Everything in the 31 drafts on a device. Pinch and twist; the date line; the two real cameras together; a real motion photo with its
sound; the real subject lift; a field card from the real AI (the rig uses the stand-in); the real text model for blur; a tablet-shaped
window for section 8; a foldable; anything signed in on hosted staging; a real phone.

## 11. Copy-ready prompt for the session that takes Android over

```text
You are taking over the Android work of Pantopus's "Pulse, reinvented" build from another account. Pantopus is one product on iPhone,
Android and web with one backend; this build rebuilds the Pulse tab and Moments behind ONE server switch, `pulse_reinvented`: with the
switch off every screen, request and answer must equal today's `dev`, and nothing of today's is deleted. The server, the web and the
iPhone are finished and merged into `dev`. Android has 31 open draft pull requests into `dev`, none of them tried on a device, and a
short list of things not written yet.

Start by reading, in this order, in `~/pantopus-moments/pulse-reinvented/coord/` (or, if that folder is not on your machine, the same
files in the repository under `docs/product/pulse-build/android-handoff/`): `ANDROID-HANDOFF.md` in full (it is the entry point: the
rules, where everything is, the 31 drafts with their owners, the lines in existing files already cleared, what is not written, where to
resume exactly, the rig); then `status/AND-RESUME-TRIES.md` in full (the one ordered list: lane S and lane P, each row's tries); then
`status/AND-ROWCHECK.md`, `ANDROID-PARITY.md`, and the six `status/AND-HANDOVER-STUDIO-AND-*.md`. Read the repository's `AGENTS.md`.

Then do this, without asking about merging, checks or fixing:
1. `git fetch`, and check every draft's head against GitHub (`gh pr view <n> --json headRefOid`); say which moved.
2. Bring up the rig the hand-over names: the local server on `dev`, then the two emulators (never wiping their data), under the device
   locks and the capacity check; at most two devices at once; one Android build at a time. Never touch the founder's own setup (the
   main checkout, port 8000, simulator EB5AD759), production, hosted settings or databases, the stores, or `master`.
3. Work the list from the bottom of each stack up: build a draft's tree, try it in the real app on an emulator against the real local
   backend and database (two accounts acting on each other, a relaunch, the switch off and the switch on), write what you saw into the
   pull request's body with its two closing lines (`Switch off: …`, `Switch on: …`), take it out of draft, merge it into `dev` on green
   with `gh pr merge <n> --merge`, check its head in `origin/dev`, then rebase the next draft of that stack.
4. Before any merge, compare every line the draft adds or changes in a file that existed before the build
   (`git cat-file -e 9a6ea7fd45:<path>` succeeds) with the approved text the hand-over points to; a new such line is read by someone
   other than its author against the one-switch rule before it merges. A draft that touches only the build's own files merges on green
   after its try.
5. When the 31 are merged, take the hand-over's "not written yet" list (section 6), one small pull request each, the same way; then the
   gesture walk over every screen the build made; then bring `status/AND-ROWCHECK.md` to its final state.
6. Do not redo anything that is merged or drafted: before writing code, look for it in `AND-ROWCHECK.md`, in the 31 drafts and in pull
   request #5413 (the founder's code-review fixes).

Done means: every Android draft is tried and merged or closed with a reason, section 6 is built or recorded as left out with its
reason, `AND-ROWCHECK.md` is final against `dev`, and you report in plain words what is built, what was left out and why, and what could
not be verified (a real phone, the real cameras, the real subject lift). The repository is public: no secret, env value or real
person's data in Git, pull requests, screenshots or notes. New words never say "neighbor" or "neighborhood".
```

## 12. Still moving when this was written (01:35 Pacific, 2026-11-29)

- The iPhone: #5407 ("Show on the map" in a Moment's window) in its last check; the new phone build follows its merge at once (the
  founder's word). Repost and Send in a post's window is left out on the iPhone too. Nothing of Android depends on these but section 6's
  items 4 and 5, which name them.
- The server's fix for kept Moments archived by the hourly job (#5415) is in `dev`; staging holds it after its next release.
- `ANDROID-PARITY.md` and the repository copy (section 9) are written at the pause; this file is then given its final date.
