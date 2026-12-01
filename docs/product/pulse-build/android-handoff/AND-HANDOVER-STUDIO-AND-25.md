# Android hand-over: STUDIO-AND-25's track (kept current; last written 23:02 PT, 2026-11-28, for LEAD-11 and IOS-WEB-FIRST section 8 point 5)

**Track:** Android's rows track of "Pulse, reinvented". It covers DESIGN rows 28 and 29 (Voice Spark, the book and sign scan, the
quote lift), the Living files (`ui/screens/feed/living/*`), the rows track's Studio sheets (Blur row 27, field cards row 26, sound
rows 25 and 33) and Android's row check `status/AND-ROWCHECK.md` (the next owner's map of Android, kept true to dev). It came from
STUDIO-IOS-16 → STUDIO-AND-18 (STOPPED 17:04) → me (STUDIO-AND-25).
**State:** code only. No emulator, device lock, local build, daemon or proxy of mine runs. There is no RESUME on this account
(section 8): nothing of mine is tried on a device or merged here.

## Worktree and branches (everything committed and pushed; `git status` clean)
- Worktree: `/Volumes/Studio-Extended/worktrees/estimate-rescue/skinny-pantopus/great-cartwright-4b9307`, on `studio-and-25/sheets-still`.
- `studio-and-25/voice` = origin 7a705a54a0 (#5360).
- `studio-and-25/places-gutter` = origin 32b77a5435 (#5368).
- `studio-and-25/sheets-still` = origin 3b02552c70 (#5395).
- `studio-and-18/quote`: **origin 5c83c68717 is the truth (#5357).** The local branch of that name is checked out in STUDIO-AND-18's
  stopped worktree `…/christmas-card-signup-ux-af5ac7` at 4e1e55ea71: the same change before its rebase and detekt mend, so nothing
  unique is lost. That worktree is clean; I left it as it is. To work on #5357, branch from `origin/studio-and-18/quote`.
- No stash, no local-only branch of mine.

## My pull requests, in the order they are tried and merged (each from `dev`; none is stacked on another)
Lane numbers are those of the one ordered list `status/AND-RESUME-TRIES.md` (STUDIO-AND-23's).

| Order | PR | Branch, head | What it does | Files (all this build's own; no file of today's) | Checks |
| --- | --- | --- | --- | --- | --- |
| S11 | #5357 | studio-and-18/quote 5c83c68717 | Quote in the Play tray; "Lift words from this photo" reads a page or sign on the phone (CONTRACT 7g; rows 28's scan and 29's quote lift) | `studio/MomentsStudioQuote.kt` new; `studio/MomentsStudioPlayMaker.kt` +3 lines (the Quote kind's row, send and form) and three helpers made `internal`; `studio/blur/MomentsStudioBlur.kt` (the text finder shared with Blur; `padded` moved out of the object for detekt) | all green at this head (23:00) |
| S12 | #5360 | studio-and-25/voice 7a705a54a0 | Voice Spark (CONTRACT 7e, row 28): a voice up to a minute in the Studio's sound sheet, its words heard on the phone (API 33+ on-device recognizer; word times on 34+, else spread evenly) or typed, sent as `kind=voice` with `words`; readers hear it as it opens, each word lit as it is said | `data/moments/sound/MomentVoiceWords.kt` new, `viewer/sound/MomentVoiceSpark.kt` new; #5268's `MomentSoundApi.kt`, `MomentsStudioSounds.kt`, `studio/sound/MomentsStudioSound.kt`, `viewer/sound/MomentPlaceSound.kt` | all green (23:00) |
| P9 | #5368 | studio-and-25/places-gutter 32b77a5435 | "Places you follow" sideways rows slide to the screen's edge, not clipped at the 16 dp gutter (PHASE-6 A3) | `feed/living/LivingPlaces.kt` | all green (23:00) |
| (to add) | #5395 | studio-and-25/sheets-still 3b02552c70 | The Blur and field guide sheets open at one height and move only by their handle (PHASE-6 G; LEAD-10 21:51 (1), LEAD-11 22:06) | `studio/blur/MomentsStudioBlurViews.kt`, `fieldcard/MomentFieldCard.kt` (+12 −2; imports the Pulse track's `keepsSheetStill()`, its file unedited) | all green (23:00) |

- **Lines of today's:** none in any of the four, so no GO is owed. The caption of a switched-off Voice Spark is the server's (LEAD-10
  17:16; #5361 merged).
- **Overlaps (test merges, nothing pushed):** #5357 meets #5353 (the and15 stack) in `MomentsStudioPlayMaker.kt`, so whichever merges
  second rebases and keeps both. #5357 is clean with #5341 and #5360. #5395 is clean with #5338 and #5341, which add one line inside the
  field guide. #5368 is clean with STUDIO-AND-19's #5394, which also edits `LivingPlaces.kt` for "Near you".
- Each body says "not tried on a device: waits for the hand-over" and lists its tries (two accounts, both switch positions, a relaunch,
  the going-back case where a Studio key is new).

## Owed by this track on a device (none done on this account)
1. **For STUDIO-AND-20's stack first:** #5300 (a whole video) and #5301 (trim) tries are S3 and S4 of the ordered list. STUDIO-AND-18
   had them in hand at its stop.
2. S11 #5357, S12 #5360, P9 #5368, then #5395, each as its body says.
3. Then merge each with `gh pr merge <n> --merge` into `dev` (never `--auto`, never `master`) on green, with the lead's GO.
4. Rig data to clean after the tries: Avi's test Moment on the local rig's database (its id is in this file's copy under `coord/status/` on the Mac).

Rig this track used (no secret here): server 44761 on the Mac; emulator-5602 under `coord/locks/android-device.lock`. Accounts by
label: Alma `AL_A` (on), Avi `AL_B` (off; switched on only for a try), Iona `IOS_C` (on). Switch:
`~/.config/pantopus/launch-kit/streams/STUDIOSRV/tools/flag.sh pulse_reinvented on|off <LABEL>`. Sign-in:
`EMU=emulator-5602 python3 -I ~/.config/pantopus/launch-kit/streams/STUDIOANDP1/tools/switch-account.py <LABEL>`. Build line:
`build-android-p1.sh <checkout> 44761 STUDIOANDL --lint` under the kit's heavy-build lock. Test videos are in STUDIO-AND-18's
scratchpad `media/`.

## Not written yet in this track
Nothing of rows 28, 29, the Living files or the rows track's sheets is unwritten: each is merged or in a draft above. Android's
unwritten lines overall are the list at the end of `status/AND-ROWCHECK.md`. As of 23:00 they belong to other tracks: the 15-minute
edit drawn whole (the Studio track), the window's focus return (STUDIO-AND-22), and the Studio's close X size (the Studio track, to
settle).

## Faults and limits known by the code
- #5360: the emulator likely has no on-device speech model (`isOnDeviceRecognitionAvailable` false), so the words are typed there.
  Phones under Android 13 always type them. Word times come only on Android 14+; before that the words are spread evenly over the
  voice. A real microphone and a real recognizer are not verified.
- #5357: the emulator's Play services cannot fetch the text model, so a stand-in gives two lines there. Real text recognition is not
  verified.
- #5395: the field guide now opens at its content's height (up to the full screen) instead of half the screen first; that is the mend.
- Not of mine, found while checking: Atlas's "Near you" row was mended by #5394 (STUDIO-AND-19).

## The exact next step
- **On this account:** keep #5357, #5360, #5368 and #5395 green and on `dev`. Rebase only when `dev` changes one of their files or a
  conflict shows, and push with `--force-with-lease`. Keep `AND-ROWCHECK.md` true to `dev` and the open drafts. Keep this file current.
  Nothing else waits.
- **For whoever takes Android over:** read `coord/ANDROID-HANDOFF.md` (the lead's), then `AND-RESUME-TRIES.md`. In this track, start at
  S3/S4 (#5300/#5301, STUDIO-AND-20's), then S11 #5357 → S12 #5360 → P9 #5368 → #5395, as above.
