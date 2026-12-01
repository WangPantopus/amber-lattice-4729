# AND-HANDOVER-STUDIO-AND-23: Android's loop and "Make it a loop" (CONTRACT 7j, DESIGN row 7, PHASE-5 C), kept current for the Android hand-over

Kept by STUDIO-AND-23 (Opus 5.5) under `coord/IOS-WEB-FIRST.md` section 8 point 5.
The lead is LEAD-11. Last brought up to date: 2026-11-28 23:09 PT.
**State: code and drafts only. Nothing of mine is tried on a device, merged, or running.**

## Worktree and branches
- **Worktree:** `/Volumes/Studio-Extended/worktrees/estimate-rescue/skinny-pantopus/heuristic-williamson-f1bb06`.
  - `studio-and-23/motionloop` is checked out.
  - `git status` is clean, there is no stash of mine, and there is no local-only branch.
  - `studio-and-23/motionloop-old`, the version before the restack, was deleted at 22:5x. Its code is wholly replaced by the pushed head.
- **Branches, local = origin:**
  - `studio-and-23/loop` at **5bcc4d30a6** (#5339), on dev 30c1a04617. Dev has had no Android change since (checked 22:10).
  - `studio-and-23/motionloop` at **622fcc1296** (#5340), on #5339.
  - Neither has an upstream set: push with an explicit refspec (`git push origin studio-and-23/loop:studio-and-23/loop`).

## My pull requests, in the order they are tried and merged
1. **#5339**: the loop on a video Moment (the Studio's Loop tool, the phone making the file, the viewer repeating it muted).
   - Stack parent: `dev`.
   - Draft. Every check green at 5bcc4d30a6 (22:26).
   - Try owed: row **P3** of `status/AND-RESUME-TRIES.md`.
2. **#5340**: "Make it a loop" on a motion photo.
   - Stack parent: **#5339** (merge after it, with `gh pr merge 5339 --merge`, **never `--delete-branch`** under a stack).
   - Draft. Every check green at 622fcc1296 (22:26).
   - Try owed: row **P4**.

Both bodies were brought up to date at 23:00: "not tried on a device: waits for the hand-over" in each Switch line, the GOs, the owed tries, and what is known by the code.

## Every line in a file of today's (in 9a6ea7fd45), and where its GO is written (QUESTIONS.md)
| Pull request | File of today's | Lines | GO |
| --- | --- | --- | --- |
| #5339 | `data/api/models/moments/MomentsDtos.kt` | +4: `val loop: MomentLoopDto? = null,` at the end of `MomentDto` and `val loop: MomentLoopBody? = null,` at the end of `CreateMomentBody`, each with its one comment line | LEAD-9 15:38 (290th pass); re-read LEAD-9 16:14; LEAD-10 16:41 (296th pass) |
| #5339 | `ui/screens/moments/compose/MomentsComposeViewModel.kt` | +17: the import of `studio.loop.sentLoop`; `loop = current.sentLoop,` after `backdrop = current.sentBackdrop,` in `post()` and `postWithoutLocation()`; `fun useStudioVideo(video)` after `setItems` | the same |
| #5339 | `ui/screens/moments/viewer/MomentsViewerScreen.kt` | +15 −5: the unused `MediaItem` import goes; `setMediaItem(StudioLoopPlayback.item(…))` twice; the `loopMuted` effect and the repeat-mode effect after today's untouched volume line; `ready = true` for a loop's start; the clock and `showsSound` skip a loop | LEAD-9 15:38 and 15:57 (292nd); LEAD-10 16:41 (the `loopMuted` form) |
| #5340 | `ui/screens/moments/compose/MomentsComposeViewModel.kt` | +15: `fun useStudioLoopKind(media)` after `useStudioVideo` | LEAD-9 15:57 (292nd pass); re-read LEAD-9 16:14 and LEAD-10 16:41 |

- **Non-today's files I touch:**
  - The Studio track's `ui/screens/moments/studio/MomentsStudio.kt`, the build's own: #5339 +2 (the Loop tool's hook in `StudioRail`; STUDIO-AND-20's yes, QUESTIONS 15:43) and #5340 +2 (`StudioMotionLoopRow` after `StudioMotionRow`; asked in QUESTIONS 15:49).
  - My own new files: `data/api/models/moments/MomentLoopDto.kt`, `data/moments/MomentLoopMaker.kt`, `ui/screens/moments/components/StudioLoopPlayback.kt`, `ui/screens/moments/studio/loop/MomentsStudioLoop.kt`.
- **Tonight's rebase changed none of these lines.** The +/− lines were compared before and after.

## Who else touches these lines (the second to merge rebases and keeps both sides)
- **Today's `MomentsDtos.kt`:** #5341 (`deck`, STUDIO-AND-22) and #5367 (`placement`, STUDIO-AND-20) add a field at the same place.
- **The Studio's `MomentsStudio.kt` and today's `MomentsComposeViewModel.kt`:** #5353 (the top of STUDIO-AND-20's and15 stack: the Trim and picked rows, `setTrim`) adds beside #5340's lines.
- **Today's `MomentsViewerScreen.kt`:** #5338/#5341, #5367 and #5390 merge with mine without a conflict in that file (test merges with `git merge-tree`, 21:50 and 22:10). The lead compares its GO'd lines again after each merge.

## Not written yet in my track
1. **Trim and a loop together (once #5301 is in):** by the code, a trim set before a loop is made stays set when the loop takes the video's place (`useStudioVideo` keeps marks and trim). The 3-second loop file would then be cut by the old range when it posts. The mend has two lines:
   - (a) `trim = null` in today's `useStudioVideo`, its exact text to the lead first;
   - (b) the Trim row hidden while a loop is on (`StudioLoop.on(state)`), in the Studio track's `MomentsStudio.kt`, STUDIO-AND-20's yes first.
2. **Several picked (#5303) with a loop:** by the code the loop takes only the Moment on the sheet, and the next picked one starts as picked. Not checked.
3. **Parity with the iPhone's loop (`MomentsStudioLoop.swift`):**
   - After Make, the iPhone closes the sheet. Android keeps it open with the preview, "Make it again" and Done.
   - For a Live Photo the iPhone has "Keep the photo". Android's motion sheet uses Done.
   - Both are recorded differences, not faults: for `ANDROID-PARITY.md`.
4. Nothing else of row 7 or PHASE-5 C is left. The viewer's loop also plays inside #5347's wide-window Moment window, which draws today's viewer.

## Faults and risks known by the code (to be seen in P3 and P4)
- **Bounce's orientation:** `MomentLoopMaker`'s encoder sets an orientation hint from the clip's rotation. An upright video from a real phone must come out upright. The emulator's test videos did (16:2x), but Bounce was never tried.
- **Frames for Bounce:** these are read with `getFramesAtIndex` (API 28+) in pieces of 12, falling back to `getFrameAtTime` (slower). A stuck make stops after two minutes and says so.
- **The APK:** `~/.config/pantopus/launch-kit/streams/STUDIOAND/apks/and23-loop-3.apk` is built from f8c6124b9b. That is the same code of mine as today's heads, on an older dev. **Rebuild from the head before trying** (`STUDIOAND/tools/build-and10.sh <worktree> <name>`).

## Rig and tools for these tries
- **Emulator 5604** (`coord/locks/android-device-2.lock`):
  - P1_B Remy (on) authors; P1_A Pia (on) and P1_C Noor (off) read.
  - The test videos are already in `/sdcard/Movies` there, the 40 s one for the "one short video" words among them. Check with `adb -s emulator-5604 shell ls -l /sdcard/Movies`.
  - The motion photo is `~/.config/pantopus/launch-kit/streams/STUDIOAND/testmedia/and12-motion-1.jpg` (`adb push` it to `/sdcard/Pictures`).
- **Helpers:**
  - `coord/tools/and23/lockwait.sh <apk-name>` waits for a free Android lock and takes it only by `mkdir`. Set `ME=<label>`.
  - `coord/tools/and23/dev.sh "<cmd>"` runs adb (`a …`) and ui.py (`u …`) only while `$ME` holds `$LOCK`.
- **Server rig and accounts:** `status/AND-RESUME-TRIES.md` (Rig). Flip the switch with `STUDIOSRV/tools/flag.sh pulse_reinvented on|off <LABEL>`. Create bodies through `STUDIOANDP1/tools/create-body-proxy.cjs` (clear `http_proxy` after).

## Exact next step (for whoever takes Android)
1. Read row P3 (#5339) and row P4 (#5340) of `status/AND-RESUME-TRIES.md`.
2. Rebase both on `origin/dev` if dev has moved in their files. Keep both sides where #5341, #5367 or #5353 merged first, and send the lead the new head for a re-read of today's lines.
3. Build #5340's head, take a lock, and try P3, then P4, on 5604 as Remy / Pia / Noor (both switch positions, a relaunch, the going-back case).
4. Fill the two bodies' Tried and Switch lines, take #5339 out of draft, and merge it on green with `--merge`. Then do the same for #5340.
5. Then write item 1 of "Not written yet" (trim with a loop), with its lines to the lead and STUDIO-AND-20 first.
