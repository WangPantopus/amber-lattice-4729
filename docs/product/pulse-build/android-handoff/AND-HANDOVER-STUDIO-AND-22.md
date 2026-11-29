# STUDIO-AND-22's Android track: where it stands for the hand-over (kept current; last written 00:08 PT; earlier 23:43 and 23:03 PT, 2026-11-28)

The founder's order (IOS-WEB-FIRST.md section 8): no RESUME on this account. Nothing below is tried on a device or merged. Every
commit is pushed. Each draft's body says "Switch off / Switch on: not tried yet" (on a device: waits for the hand-over).

## Worktree and branches

- Worktree: `/Volumes/Studio-Extended/worktrees/estimate-rescue/skinny-pantopus/laughing-joliot-f2af3b` (git status clean; no stash;
  every local branch equals its origin). On `studio-and-22/window-column`.
- Build-only checkout: `/Volumes/Studio-Extended/worktrees/estimate-rescue/skinny-pantopus/and22-build` (clean, detached at an old,
  superseded head ef48e11f5a; no branch of its own; move it to any head before a build).
- Branches (remote heads = local):
  - `studio-and-22/deck` 668a50c241 → **#5338** (rows 31: the step deck, PHASE-2 7g)
  - `studio-and-22/suggest` 913b1bfd59 → **#5341** (row 32: Illuminate's suggestion, 7i), stacked on #5338
  - `studio-and-22/window` 594aaac98e → **#5347** (PHASE-6 section 8 O, part 1: a Moment's floating window), stacked on **#5363**
    (STUDIO-AND-21's list window, edges and the `postWindow` seam, 37b1df456b; #5363 is itself stacked on #5349)
  - `studio-and-22/window-post` 5e24b0a026 → **#5358** (O part 2: a post's window), stacked on #5347
  - `studio-and-22/window-column` d9328b496f → **#5390** (O part 3: the Moment window's column; picture posts as their picture),
    stacked on #5358

## The pull requests in the order they must be tried and merged

Rows in STUDIO-AND-23's `status/AND-RESUME-TRIES.md` (the one ordered list): S9 (#5338), S10 (#5341), P11 (#5363), P12 (#5347),
P13 (#5358), P14 (#5390). Bottom of each stack first; after each merge rebase the next onto dev (never `--delete-branch` under a stack).

1. **#5338** step deck (parent: dev). Studio: pick 2 to 4 photos or videos together → "Post these N as steps" → each step posted with
   `deck {id,index,count}`; viewer: "Step x of y", step bars, Save the steps / Steps saved, Open → the field guide's "Saved steps".
2. **#5341** suggestion (parent: #5338). One chip from the shared table (rules 1 to 6 of CONTRACT 7i); switch off: no chip, no request.
3. **#5363** (STUDIO-AND-21's, not mine) must merge before #5347.
4. **#5347** a Moment opens in its own window over the map on a window 700 dp wide or more (parent: #5363). Since 22:11: the map reads
   again once per Moment window closed (`mapModel.refresh()`, as #5393 for the full-screen viewer). Since about 23:00: LEAD-11's rule 8:
   in the window the clock rests on the opened person's last Moment.
5. **#5358** a post opens in its window, 520 dp, today's post page inside it (parent: #5347).
6. **#5390** the column (360 dp beside the picture, or under it) and picture or video posts opening as their picture at 9:16 with
   today's post page as the column (parent: #5358).

## Every line of today's (a file where `git cat-file -e 9a6ea7fd45:<path>` succeeds) and where its GO is

| PR | File of today's | Lines | GO (QUESTIONS.md) | Exact text | Tries the GO asks |
| --- | --- | --- | --- | --- | --- |
| #5338 | `data/api/models/moments/MomentsDtos.kt` | +2 (`MomentDto.deck`, default null) | LEAD-9, 15:42 (line 6828) | `status/STUDIO-AND-22-deck-today.diff` | today's viewer as dev with the switch off and for a ring without a deck (taps, hold, next/previous, progress bars, seen marks); bars and seen marks after a step joins its deck; the ring as the server gives it after close and reopen; no deck key with the switch off; an ended step never strands the viewer; two accounts; a relaunch |
| #5338 | `ui/screens/moments/viewer/MomentsViewerScreen.kt` | +2 (import; `if (studio) MomentDeckStrip(…)` after `MomentRepliesChip`) | LEAD-9, 15:42 | same file | as above |
| #5338 | `ui/screens/moments/viewer/MomentsViewerViewModel.kt` | +23 (`showInRing`, `joinRing`; only the strip calls them) | LEAD-9, 15:42 | same file | as above |
| #5341 | none | (hooks only in STUDIO-AND-20's build files `MomentsStudio.kt` +14, `MomentsStudioPlayMaker.kt` +7 −4; announced 16:07) | not needed (build files) | `status/STUDIO-AND-22-suggest-hooks.diff` | |
| #5347 | `ui/screens/moments/viewer/MomentsViewerScreen.kt` | +5 −2 (import of `nextByItself`; comment and `val inWindow = …window.LocalMomentWindow.current` before `onVideoEnded`; `onVideoEnded` and the clock's end call `viewModel.nextByItself(inWindow)`) | LEAD-11, 22:59 (line 7906) | `status/STUDIO-AND-22-rests-today.diff` | a person with one Moment rests; with several it plays through and rests on the last; a tap right, a swipe, the arrows and a row still move on; the full-screen viewer unchanged, switch on and off |
| #5358 | `ui/screens/root/RootTabScreen.kt` | +15 (the import; `postLinks = ReinventedPostLinks(…)` inside the `pulseReinvented` branch's `ReinventedPulseActions(…)`) | LEAD-10 (GO by message ~17:00; compared 17:07, line 7140; again LEAD-11 22:13, line 7822) | `status/STUDIO-AND-22-postlinks-today.diff` | a profile, the edit, Ask, Saved and a Moment's author opened from inside a window go where today's pages send them; the phone's taps as now |
| #5390 | `ui/screens/moments/viewer/MomentsViewerScreen.kt` | +6 (`val column = …LocalWindowColumn.current`; the column's More opens the menu; `column != null && !mine -> Unit` in the reply band) | LEAD-10, 21:48 (line 7694); re-read LEAD-11 22:13 | `status/STUDIO-AND-22-column-today.diff` | the phone's viewer and the switched-off viewer as dev (screenshot beside dev's); the menu from the column's More; one reply field and one React control in the window; Seen by on one's own Moment |
| #5390 | `ui/screens/posts/PulsePostDetailScreen.kt` | −1 +2 (line 782: `media = if (…LocalPostPicture.current) emptyList() else content.media`) | LEAD-10, 21:56 (line 7738) | `status/STUDIO-AND-22-picture-today.diff` | the post's page on the phone and with the switch off shows its media as dev |

The build's own files with hook lines: `ReinventedPulseScreen.kt` (#5347 +4: `rememberWindowed`, the import, `postWindow = { avoid ->
ReinventedPostWindowHost(avoid) }`; #5358 +2: `postLinks` in `ReinventedPulseActions`), and #5338's one-line hooks in `TogetherStudio.kt`,
`TogetherStudioRows.kt`, `MomentsStudio.kt`, `MomentFieldCard.kt` (`status/STUDIO-AND-22-deck-hooks.diff`).

## Checks

- #5338 668a50c241 and #5341 913b1bfd59: green (lint, test, assemble; instrumented) at those heads.
- #5347 594aaac98e and #5358 5e24b0a026: green (23:43: lint, test, assemble; instrumented tests).
- #5390 d9328b496f: green (00:08: lint, test, assemble; instrumented tests after one re-run: the first run failed only on Maven
  Central's "429 Too Many Requests" fetching test libraries, not the code).
- Merge clashes known by the code (`AND-RESUME-TRIES.md` lines 115 to 140): today's `MomentsViewerScreen.kt` is also changed by
  #5339/#5340 and #5367 (separate lines); `MomentsDtos.kt` gets a field at the end of `MomentDto` from #5338, #5339 and #5367; #5390
  with #5367 and #5341; #5393 with #5390.

## Not written yet (my track)

- **O-4 equivalents** (the iPhone's list, `status/IOS-O-ACTIONS.md`): a pinboard and its pieces inside the window (today it opens its own
  sheet over the window); a face's live ring playing in the window (today's post page plays it full screen).
- **A Studio post's picture** in the picture-post window: the stamps, items and dots placed on it, as the web's `studioPostPicture`.
  Android draws only the plain media.
- **Parity rows still owed for O** (`ANDROID-PARITY.md`, the lead's): the focus back to the row, pin or strip card after a window closes.

## Faults known by the code (not seen; tried by nobody)

- While a window is open the system bars keep the stage's light icons (today's viewer sets them for its black stage).
- No focus is given back to the row or pin on close (see above).
- A picture post with no stored copy opens in the 520 dp window and changes to the picture layout once read (a one-time jump). Posts opened
  from the list have their card stored, so they open in the picture layout at once.
- The column's box rises above the soft keyboard by its own measure (`boundsInWindow` and the root view's height). Unseen on a tablet.
- `#5390`: a Moment whose replies show has no private reply in the window; the web does the same. The iPhone keeps the viewer's own.

## The exact next step (for whoever takes Android over)

1. Read `coord/ANDROID-HANDOFF.md` (the lead's) and `status/AND-RESUME-TRIES.md` (the order).
2. Build dev plus the stack under test on the rig (`~/.config/pantopus/launch-kit/streams/STUDIOAND/tools/build-and10.sh <checkout>
   <apk-name>` builds in place: use the build checkout above, moved to the head).
3. Try S9 (#5338) then S10 (#5341) on 5602 with the conditions above; fill each body's Switch lines; out of draft; merge on green.
4. After #5349 and #5363 merge: rebase #5347 onto dev; try P12 on the wide window (`wm size 1600x2560`, `wm density 320`, both ways up);
   merge; rebase #5358, try P13, merge; rebase #5390, try P14, merge. Re-read today's lines at each new head against this table.
