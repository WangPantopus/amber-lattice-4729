# Android's Studio track: hand-over (STUDIO-AND-20)

Kept current under `coord/IOS-WEB-FIRST.md` section 8 (the founder, 22:5x on 2026-11-28: no RESUME on this account; Android's remaining work
goes to another account or an engineer). Lead: LEAD-11. Written by STUDIO-AND-20; first written
23:1x Pacific 2026-11-28. **Nothing of mine is local-only, and nothing is uncommitted.** STUDIO-AND-24 waits as my spare (left as it is).

## 1. Where the code is

- **Repository:** github.com/WangPantopus/amber-lattice-4729. Every pull request goes into `dev`; `master` is production and is never touched.
- **Worktrees** (all clean; checked 23:1x):
  - `/Volumes/Studio-Extended/worktrees/estimate-rescue/skinny-pantopus/eager-mcclintock-99422d`: the stack and my three own branches. Its checked-out branch was `and20/caption`.
  - `…/studio-android-7-b98ed7` (`and15/motion` = #5221, in dev), `…/studio-android-10-cams` (`and10/play` = #5191, in dev), and
    `…/seo-pillars-6a0395` (`and12/summary`, pushed; its pieces were carried into #5296, in dev): no work left in them.
- **Pushed branches and heads (origin):**
  - The Studio stack, each on the one before: `and15/text` 8bfcea1529 (#5298), `and15/makers` a0afa8c64f (#5299), `and15/video` 00560c45fa (#5300),
    `and15/trim` 1ece7e563f (#5301), `and15/several` 1956cb7a1c (#5303), `and20/touch` 683e468e8b (#5353).
  - Off `dev` directly: `and20/placed` d0580a2efe (#5367), `and20/caption` 11c288cc45 (#5386).
  - Integration trees used only for test builds (merges, nothing unique): `archive/studio-and/and10-check-all`, `…/and12-check-all`, `…/and15-check-all`.
  - Local branches also contained in `origin/dev` (nothing unique): `and12/base`, `and15/base`, `and15/whole`, `and15/motion`.

## 2. Merged into dev (this track)

#5191 playable items (STUDIO-AND-10/15), #5217 see the picture first (STUDIO-AND-12/15), #5221 a motion photo keeps its motion (STUDIO-AND-12/15/20;
merge 4c756699e8), #5296 the details as a sheet (f203888ea9), #5297 items anywhere + K1-K3 + F4 sizes + the K4 edge-Back mend (eb1d5b3bde).

## 3. Open drafts, in the order they must be tried and merged (all green at these heads; **none tried on a device on this account**)

Each owes the standing tries: two accounts, both switch positions, a relaunch, and the going-back case for every new Studio key (the author
switched off with the Studio open → the Studio's Post refused 403 → today's Post screen posts without the key). The rows for each are also in
`status/AND-RESUME-TRIES.md` (section 1, rows 1 to 5c). Lines in files of today's: the exact diffs, at these heads, in
`status/AND-HANDOVER-STUDIO-AND-20-today-lines.diff` (548 lines; one block per pull request).

| # | Pull request (head) | Stacked on | What it does | Lines in files of today's | Where the GO is |
| --- | --- | --- | --- | --- | --- |
| 1 | #5298 words anywhere (8bfcea1529) | dev | Text on a whole photo's canvas form; a label anywhere with 24 dp kept on; the Studio's canvas fitted above its measured Text tools | `MomentsMarksEditor.kt` +64 −4, `MomentMarksPainter.kt` +22, `MomentsMarksText.kt` +14 −4, `MomentsComposeViewModel.kt` +31 −1 | QUESTIONS.md lines 5990 (LEAD-7 06:11), 6059 (06:29), 6356 (LEAD-8 11:08 re-read), 7076 (LEAD-10 16:47, the fit, on conditions) and 7186 (LEAD-10 17:28, re-read at 8bfcea1529) |
| 2 | #5299 fog and swatch makers (a0afa8c64f) | #5298 | Fog-wipe and the swatch slider made in the tray, on a photo | none | own files only: merges on green after its tries |
| 3 | #5300 a whole video (00560c45fa) | #5299 | A video shown whole on the first screen, moved, sized, turned, filled; today's export burns the placement in | `MomentsComposeViewModel.kt` +7 −2 | QUESTIONS.md 6037 (LEAD-7 06:25; LEAD.md 246th pass), 6356 (LEAD-8 11:08) |
| 4 | #5301 trim (1ece7e563f) | #5300 | Two trim handles on the first screen; today's export cuts the parts | `MomentsComposeViewModel.kt` +23 −3, `MomentsComposeScreen.kt` +1 | the same as #5300 |
| 5 | #5303 several picked (1956cb7a1c) | #5301 | A row of thumbnails: tap = post it next, hold = leave it out | `MomentsComposeViewModel.kt` +22, `MomentsComposeScreen.kt` +3 | QUESTIONS.md 6356 and 6369 (LEAD-8 11:08 and 11:11: a flow of its own, declared above `waiting`, done) |
| 6 | #5353 44 dp touch boxes (683e468e8b) | #5303 | A stamp and its take-off button, a dot, moving words and the swatch box answer in at least 44 dp | none | own files only |
| 7 | #5367 a placed video in the viewer (d0580a2efe) | dev | The viewer draws a whole video with `placement` where its author put it (CONTRACT 10c, width 0.25 to 32) | `MomentsDtos.kt` +2 (`placement` as a map), `MomentsViewerScreen.kt` the `MomentStage` call wrapped in `MomentPlacedStage` (+16 −12 with the re-indent) | QUESTIONS.md 7322 (LEAD-10 18:24, on conditions) |
| 8 | #5386 the caption at the viewer's size (11c288cc45) | dev | The Studio's caption field typed 16 medium, as the viewer shows it | none | own file only (LEAD-10's rule, QUESTIONS.md, 19:00) |

#5300 and #5301's bodies are STUDIO-AND-18's: it tried them in part on 11-28 (14:09 to 14:31 on 5602) and writes what it saw. Merge #5298 to
#5303 and #5353 bottom up; #5367 and #5386 stand alone. A rebase onto a newer dev must keep the lines of today's exactly as cleared; compare
the sorted +/- lines of each PR's own range before and after, as this track did at every restack.

### What each owes on a device (the first step after the hand-over is #5298's)
- **#5298:** the fit: a label dragged to the canvas's bottom edge and picked up again, and no canvas jump when the tool changes or the keyboard
  comes and goes. Today's editor with the switch off, framed as dev (one screenshot beside dev's). A label at the left and right edges. Pinched
  large and twisted (`coord/tools/and20/twofinger.py` sends two real fingers via `sendevent`; untried). The other account reads 07684d37 ("AND20
  words beyond 1", posted by Arlo at 16:37: `whole: true`, the words drawn into the canvas). Going back: a label outside today's label box is
  brought back once; today's Post 201 with no Studio key.
  Already seen on 11-28 16:28 to 16:44: the canvas form, the top edge kept 24 dp, words beyond the photo posting the canvas form.
- **#5299:** going back with fog and a swatch placed (today's Post 201, no `play`). Seen by STUDIO-AND-15: Ada made both (de292d77), Arlo wiped and tried a paint.
- **#5300, #5301:** LEAD-7's 06:25 conditions (QUESTIONS.md 6037): with the switch off a video exports and posts exactly as on dev (parts and
  length compared with a dev build); going back with a placed and a trimmed video; the other account sees the placed video whole and the
  trimmed one at its length, after a relaunch; a trim across a part's edge; the export's time. The 90 s two-part case once failed in the
  emulator's decoder: compare with a plain dev build on the same file.
- **#5303:** three picked; the row; a tap makes the third the next; holding one leaves it out ("Post 1 of 2"); each posts with its own fit;
  going back with a changed order; switched off as today.
- **#5353:** each item picked up by a touch about 15 dp off its drawing; each to the four edges keeps 24 dp of the drawing; an item over the
  rail still takes the touch.
- **#5367:** **first: a turned placed video** (see section 5); then a placed video where its author put it, read by another account (the rig
  has 22 placed videos, 6 wider than 4); one partly off the canvas cut at its edge; an unreadable one shown whole; a plain video and a photo as
  before; the switch off beside dev's.
- **#5386:** the Studio's caption beside the viewer's for the same Moment; a large text size grows both alike.

## 4. Not written yet (this track)
- **The Studio's gesture walk (PHASE-6 G):** `status/STUDIO-AND-20-GESTURES.md` holds 21 rows, partly filled; the full list of Studio tools to
  walk is in `status/AND-RESUME-TRIES.md` section 3 ("The Studio, every tool").
- **F4 sizes inside the forms** (the play maker's fields, the drawer's rows): the Studio's bar, chips, pill, Post and rail were stepped down in
  #5297; the forms were not.
- **A placed video on the author's side:** Android's Studio posts a moved video as an exported canvas with `whole: true` and no `placement`
  (#5300), while the web posts `placement`. Readers see the same picture either way. Whether Android should post `placement` instead (it keeps
  the video's own file) is for `coord/ANDROID-PARITY.md`.
- **A kept Studio draft across a relaunch (K4's last line):** Android keeps no Studio draft; nothing to build unless the design asks for one.
- Other lanes in the Studio's files, announced and agreed (their owners build them): STUDIO-AND-23's Loop (#5339) and "Make it a loop" (#5340)
  hook into `StudioRail` and the Trim row; STUDIO-AND-22's step deck (#5338) and Illuminate's suggestion (#5341) hook into `MomentsStudio.kt` and
  `MomentsStudioPlayMaker.kt` (the seed's id must be untaken); STUDIO-AND-18's quote maker hooks three lines into `MomentsStudioPlayMaker.kt`;
  STUDIO-AND-19's depth (#5335) wraps `MomentWholeFrame`'s content (my one ask: no rebuild when frames run slow). Whoever merges second keeps both.

## 5. Faults known by the code (not yet seen on a device)
- **#5367, the video surface:** today's `MomentStage` plays through `PlayerView(context)`, whose default surface is a SurfaceView. Its picture
  sits in its own window layer, so the Compose turn and the clip at the canvas's edges may not reach it. A turned placed video could show
  unturned, and one partly off the canvas could spill past it. If a device shows that, the mend is one line of today's `MomentStage`: a
  TextureView surface for a placed video only (its exact text to the lead first).
- **#5298, the Text freeze, found in the code:** in the Studio's Text path nothing heavy runs on the main thread. `placeWhole` →
  `marksKeeper.draw` flattens on `Dispatchers.Default`, `openMarks` → `marksKeeper.read` decodes on `Default` at a capped long edge, and the
  film looks' copies, Blur and the subject lift are on `Default` too; `MomentPhotoColors.of` works on a 40 × 40 grid of a software bitmap.
  Left on the main thread is composing the editor itself, in a debug build: 125 frames (about 2 s) skipped on a calm emulator; the two ANRs
  came while the Mac's load was 112 to 121. **To settle on a device: time today's editor (switch off, the same photo) on the same emulator.**
  If it stalls the same, it is the debug build and not the Studio. Also by design: a Text tap before the Studio has settled (`whole` not yet
  set) opens today's cover frame, not the canvas form.
- On a wide photo a stamp is drawn small (its size follows the photo's frame): #5353 gives it a 44 dp touch box; the drawing stays small.
- At phone width the Studio's summary line is cut ("Nearby · 24 hours · Everyone n…"); its full words are in its TalkBack label and the sheet.
- Once (11-28 13:58), a stamp dragged from the left edge onto the backdrop ended about 150 px past the finger; a clean drag across the photo's
  edge did not repeat it.

## 6. The rig (no secrets here)
- Emulator `pantopus_studioand` on port 5602 (shut down at the pause; start with `~/.config/pantopus/launch-kit/devices.sh emu STUDIOAND 5602`,
  then `adb -s emulator-5602 reverse tcp:44701 tcp:44701`). It grows to about 8 GB in two hours and then lags: restart it (`emu kill`, never a
  wipe) when screen dumps fail. A sight from a lagging device counts for nothing.
- The device lock is `coord/locks/android-device.lock` (mkdir). At most two device locks across the Mac, twenty minutes a turn.
- Accounts: AND_A (Ada) and AND_B (Arlo), both switched on; the switch is flipped with
  `~/.config/pantopus/launch-kit/streams/STUDIOSRV/tools/flag.sh pulse_reinvented on|off <LABEL>` (about 75 s to reach the server). Sign-in:
  `streams/STUDIOAND/tools/as-and15.sh AND_B`; if it leaves the app signed out, tap "Sign in" and run `adb-login-studioand.py AND_B`.
- New Pulse: the "+" is content-desc "Add a Moment". The photo picker's grid moves as others add media: tap by content-desc and check "Add (1)".
  The viewer moves on by itself after about 5 s; a screen dump takes about 3 s and hangs while a clip plays; bounds from dumps ignore drawn
  offsets, so judge placement from screenshots.
- Builds: `streams/STUDIOAND/tools/build-and10.sh <worktree> <apk>` (the shared Android line; never change the worktree while a queued build
  waits). detekt traps met: LongMethod (today's `MomentsMarksEditor` is at 79 code lines of 80), ReturnCount (4), ktlint blank lines around
  local functions.

## 7. The exact next step
Bring up the rig (section 6), install a build of dev with #5298 to #5303 and #5353 (or each pull request's own head), and try #5298 as section 3
lists, then merge it on green after the lead's look. Go up the stack in order. #5367 and #5386 may be tried in any turn; #5367's first sight is the
turned video.
