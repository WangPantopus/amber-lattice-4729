# STUDIO-AND-21 hand-over: Android, the new Pulse screen (kept current; last written 23:05 PT, 2026-11-28)

Track: `frontend/apps/android/app/src/main/java/app/pantopus/android/ui/screens/feed/reinvented/` and its data files: the map, the
sheet, the top line, the rail, the filters, the list that follows the map, and the wide window's list window and edges (PHASE-6 A to E,
G, H, J, L, M, N; PHASE-5 B). Taken over from STUDIO-AND-17 at 17:58. Lead: LEAD-11.
**Nothing here has been tried on a device** (Android paused for devices since 16:20; no RESUME on this account, IOS-WEB-FIRST.md
section 8). Every draft is compiled, linted and instrument-tested by its pull request's checks only.

## Worktree and branches
- Worktree: `/Volumes/Studio-Extended/worktrees/estimate-rescue/skinny-pantopus/wizardly-visvesvaraya-692a59` (clean; everything pushed;
  no stash). Local names track the remote branches (`git branch -vv`): `and21/rb-pin-drags`, `and21/rb-kept-card` and
  `and21/window-move` track the `studio-and-17/*` branches (those local names are checked out in STUDIO-AND-17's old worktree
  `studio-web-3-2a16ae`, so they are not moved here).
- All six drafts merge onto origin/dev together, in the order below, with no conflict (tried with real merges at 23:03, nothing pushed).

## My pull requests, in the order to try and merge (all `--base dev`, all drafts)
| # | Branch, head | Stack parent | What | Files (all this build's own) |
| --- | --- | --- | --- | --- |
| #5327 | studio-and-17/pin-drags db679fc11b | dev | PHASE-6 D: a drag or fling that starts on a pin (or a plan's ticket) moves the map; a tap still lights, then opens | ReinventedPulseMap.kt |
| #5344 | studio-and-17/kept-card fbc1dbf01e | dev | PHASE-6 L: an ended kept Moment opens as its kept card, never "Moment ended" | ReinventedKeptCard.kt, ReinventedPulseScreen.kt |
| #5349 | studio-and-17/window-move 30dde7fc9c | dev | PHASE-6 M: the list a window over the wide map, moved by its header, wholly on the screen, fitting the room under it, height handle, kept per orientation; four open bands; mended against the iPhone's #5354 | ReinventedListWindow.kt (new), ReinventedPulseSideBySide.kt |
| #5363 | studio-and-21/edge-swipes 37b1df456b | **#5349** | PHASE-6 N: the list in by the left edge, away by a fling/flick/action, the count tab; Filters as a 360 dp card from the right edge or the rail; + the phone's Filters sheet by its handle (G); mended against #5379 | ReinventedEdgeSwipes.kt (new), ReinventedListWindow.kt, ReinventedPulseSideBySide.kt, ReinventedPulseFilters.kt, ReinventedPulseTools.kt, ReinventedPulseScreen.kt |
| #5364 | studio-and-21/sheets-still d7d6e756b5 | dev | PHASE-6 G: My Atlas's kept Moment and Guess the spot sheets move only by their handle, scroll inside | ReinventedAtlas.kt, ReinventedGuessSpots.kt |
| #5393 | studio-and-21/reread-after-viewer 44eb7361d4 | dev | PHASE-6 L as the iPhone's #5326: the map reads again when the viewer closes | ReinventedPulseScreen.kt |
| #5404 | studio-and-21/map-clear-part 44f0c47bed | dev | LEAD-11's 22:55 rules: leaving Explore brings the map back (home if unknown); a pin or place flown to ends in the clear part (the phone's map padding counts the top line) | ReinventedPulseMap.kt, ReinventedPulseScreen.kt |

**Stacked on mine:** STUDIO-AND-22's #5347 (studio-and-22/window) and #5358 (studio-and-22/window-post) contain #5349 and #5363:
the chain is #5349 → #5363 → #5347 → #5358. A force-push to M or N makes them rebase: tell STUDIO-AND-22 (or its successor) first.

**Lines of today's (files in 9a6ea7fd45): none** in any of the seven (each file checked with `git cat-file -e 9a6ea7fd45:<path>`).
So no GO is needed for any line; each merges on green after its try.

**Checks:** every check passes (CI OK, Lint/test/assemble, Instrumented tests on the emulator, schema replay, safeguards) on
all seven (#5327, #5344, #5349, #5363, #5364, #5393, #5404) at the heads above (read 23:32). **Tries owed:** `status/AND-RESUME-TRIES.md` Lane P rows P1 (#5327), P5 (#5344), P8 (#5364), P10 (#5349), P11 (#5363),
P15 (#5393), P17 (#5404), and each body's "To try". M and N need a tablet-shaped window (`adb shell wm size 1600x2560`,
`wm density 320`, reset after), upright and on its side, with gesture and three-button navigation.

## Not written yet in my track
1. **Section G's walk of the other Pulse screens** (a device walk, not code): the viewer from the list, a pin and the strip; a post
   open; Explore and Places you follow; Atlas; circles; the cabinet; the Pulse track's sheets (AND-RESUME-TRIES section 3). Rows go
   in a GESTURES file; walked so far: STUDIO-AND-16-, -17-, -20-GESTURES.md. Faults in own files are mended; lines of today's go to
   the lead first.
2. **H's speed figure** for the list that follows the map (a device measure).
3. Recorded as Android differences, not to build (LEAD-11, 22:06): **N's keys** (no hardware-keyboard shortcuts on Android) and
   **section 8 P, the hinge** (would need `androidx.window` in today's build files).
4. Not mine: My Atlas's **"Near you" gutter** is drawn and placed in the Living track's files (`living/LivingPlaces.kt`,
   `living/LivingAtlasSearch.kt`; STUDIO-AND-25); a Moment's **floating window** re-reading the map on close is in #5347's stack
   (STUDIO-AND-22, 0b571a6e2f).
5. Whatever `coord/ANDROID-PARITY.md` (the lead's, not written at this time) lists for the Pulse screen.

## Faults and risks known by the code
- **M/N:** the header's and the height handle's gestures restart when the room changes under a finger (a rotation, the insets); the
  window then rests where it was carried. A window flung away whose room changes before its slide starts rests at the carried place.
- **N, gesture navigation:** the left strip sits inside the system's Back inset; at home the window covers it, so a flick out from the
  left edge is taken only off the window (or with three buttons); the tab, the header's fling and "Put the list away" always work.
  A hardware Escape does not close the Filters card (Back does).
- **#5404:** the phone map's middle now sits in the clear part for every move (the opening view, My place, a group's zoom), so the
  opening view is drawn lower than before by half the top line's height; on the first frame, before the top line is measured, there
  is no top padding. Where a pin is already in the clear the map still glides (the rule allows it).
- **#5393** reads the map only after today's viewer route; nothing else.
- None of this is verified on a device: pinch and twist (not drivable from adb), real fingers' flings, slow networks, a foldable.

## Rig (for whoever tries; no secrets here)
Server rig 44761 (STUDIO-SRV's); Android emulators 5604 (the Pulse lane, an account with the switch on) and 5602 (switched on only for
a try); the switch by `~/.config/pantopus/launch-kit/streams/STUDIOSRV/tools/flag.sh pulse_reinvented on|off <LABEL>`; builds by
`/Volumes/Studio-Extended/launch-kit/streams/STUDIOANDS/tools/and14-builds.sh <ref>:<name>` (one runner at a time); device turns by
`LOCKS.md` (`capacity.sh try`, a `mkdir` lock with an owner line, 20 minutes at most); after an emulator restart
`adb reverse tcp:44701 tcp:44701` (and `tcp:44761` on 5604). Drive emulators with `adb` only.

## The exact next step
For the session or engineer taking Android over: bring the rig up as above, build one APK of dev + #5327 (`and14-builds.sh
studio-and-17/pin-drags:drags3`), and take row P1 on emulator 5604 (a slow drag from a pin moves the map and opens nothing; a fling
from a pin carries on; a tap on a pin lights, a second opens; a drag from a plan's ticket moves the map; switch off: today's). Put the
real "Switch off/Switch on" lines in its body, merge it on green with `gh pr merge 5327 --merge`, then the next row in the table above.
