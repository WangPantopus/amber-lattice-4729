# AND-HANDOVER-STUDIO-AND-19: Android's Pulse track (IOS-WEB-FIRST.md section 8 point 5)

Kept current by STUDIO-AND-19 (the session titled "STUDIO-AND-19", started by LEAD-7). Last updated **23:09 Pacific, 2026-11-28**.
Lead: LEAD-11. Nothing here is tried on a device since 16:26: no Android try or merge
on this account (the founder, 22:5x). Every draft below is code only, pushed, and its body says "not tried on a device: waits for the hand-over".

## The track and who owns which files (so nothing is done twice)

- **Mine (the Pulse track: what comes after posting, and the circles):** `ui/screens/feed/reinvented/after/*` (Retake, the sky piece,
  the crowd, the opened relic and Seal it, Mail it, passing on, replies, the pinboard and its kept piece, Eyes on, Your day, Tonight in
  <town>, the postcard widget, the kind sheet, `PulseSheetStill.kt`), `ReinventedReachDial.kt`, `ReinventedCirclesPages.kt`,
  `ReinventedMagazine.kt`; given to me by the leads: `moments/components/MomentDepthWindow.kt` (PHASE-4 piece 8), its hooks in
  `MomentWholeFrame.kt` (the Studio track's file, STUDIO-AND-20's yes), `MomentStamps.kt`, `MomentDots.kt`, `after/MomentPins.kt`; one mend each in
  `feed/living/LivingWindows.kt` (LEAD-9) and `feed/living/LivingPlaces.kt` + `LivingAtlasSearch.kt` (LEAD-11, 22:07).
- **Not mine:** the new Pulse screen, its map, sheet, rail, Filters, Atlas and Guess the spot (`ReinventedPulseScreen.kt`,
  `ReinventedAtlas.kt`, `ReinventedGuessSpots.kt`, `ReinventedPulseFilters.kt`, the list): STUDIO-AND-21. Android Living (the cabinet,
  places you follow, Echoes): STUDIO-AND-25 (#5368 is theirs). The Studio and the field guide: STUDIO-AND-20 / STUDIO-AND-22. The one
  ordered tries list: STUDIO-AND-23's `status/AND-RESUME-TRIES.md` (my rows: P2, P6, P7, P16; #5394 sent to STUDIO-AND-23 at 23:05).

## Worktrees and branches (all clean, all pushed; no local-only branch, no stash)

| Worktree | Branch | Head |
| --- | --- | --- |
| `/Volumes/Studio-Extended/worktrees/estimate-rescue/skinny-pantopus/studio-ios-9-5b0469` | `studio-and-19/near-you-edge` (checked out) | 2e9c0eb565 |
| `/Volumes/Studio-Extended/worktrees/estimate-rescue/skinny-pantopus/and19-depth` | `studio-and-19/depth` (checked out) | c9b8385ac3 |

Other local branches, each equal to `origin`: `studio-and-19/window` 47b9cb46a1, `studio-and-19/piece-kept` 635bd57179,
`studio-and-19/mailit-back` 13049bddd1; merged and kept: `studio-and-19/dial` d3dceb0953 (#5315), `studio-and-19/rows` ce204498a3
(#5322), `studio-and-19/kind` bc8fdaf3e4 (#5329). The local compile and look trees (`and19-compile`, `and19-look-depth`,
`and19-look-rows`, `studio-and-19/work`) were deleted at 22:59 after checking that each commit in them is on a pushed branch (same patch)
or is a merge of pushed branches.

Merged on this track (AND-ROWCHECK rows 36–51; STUDIO-AND-13, STUDIO-AND-16 and me), for reference: #5179, #5182, #5183, #5207, #5208, #5209, #5210, #5220, #5288, #5302, #5315, #5322, #5329.

## My pull requests, in the order to try and merge (none stacked: each is from `dev`; no line of today's in any of them, so no GO is needed)

Checked at 23:02: no file in any of them existed at 9a6ea7fd45 (`git cat-file -e`). Checks (23:09): all five green on all six
(CI OK, Lint/test/assemble, Instrumented tests on the emulator, schema replay, migration safeguards, change detection). Overlaps, by `git merge-tree` at 23:00: #5335 with #5367 (STUDIO-AND-20:
`MomentDots.kt`, `MomentStamps.kt`, `MomentWholeFrame.kt`) merges clean; #5394 with #5368 (`LivingPlaces.kt`, other lines) merges clean.

1. **#5335 depth windows** (`studio-and-19/depth` c9b8385ac3; AND-RESUME-TRIES P2; AND-ROWCHECK row 51). Files: `MomentDepthWindow.kt`
   (new), `MomentWholeFrame.kt`, `MomentStamps.kt`, `MomentDots.kt`, `after/MomentPins.kt`. Tried on emulator 5604 at e3204587f2 (now
   2c1af87cfb), 15:49–16:06: flat under animator scale 0; the meter's slow rule; a before-and-after flat. **Owes:** a build of c9b8385ac3;
   5604's animator scale set to 1 for the try (its own setting is 0: put it back); tilt by `adb emu sensor set acceleration x:y:z`
   (upright about 0:9.776:0.813), `adb logcat -s depthWindows`; photo 6c7a41e8 (stamps and a poll: the planes move apart, a tap on the
   poll at full tilt answers it); whole photo 5e3f0988 (the frame's box and backdrop stay still); before-and-after 177f44e5 flat; the home
   key stops the sensor (`dumpsys sensorservice`); a relaunch; switch off (no meter line); STUDIO-AND-20 looks; a real phone for the feel.
2. **#5355 the window switch after "no home"** (`studio-and-19/window` 47b9cb46a1; P6; row 50). File: `feed/living/LivingWindows.kt`.
   **Owes:** Noor (P1_C, no home, switch off) switched on for the try only, in a circle with Remy (P1_B): the switch on, a name, Show it →
   "Only someone who lives at a home can show a window.", the switch back off, the name kept; Remy shows a window as before; Noor off again.
3. **#5356 an ended pinboard piece opens as its kept card** (`studio-and-19/piece-kept` 635bd57179; P7; row 38). Files:
   `after/MomentPinboard.kt`, `after/MomentPinboardKeptPiece.kt` (new). **Owes:** a board with one ended and one live piece
   (STUDIO-SRV-12's seed), from the list's board and from the viewer's chip: the live piece plays, the ended one
   opens its kept card (the picture, the author, the time, Close), Close and Back return to the board, a deleted piece says "isn't
   there", reopening shows no stale card; switch off: no board.
4. **#5388 Mail it closes on Back while it mails** (`studio-and-19/mailit-back` 13049bddd1; P16; PHASE-6 G). File: `after/MomentMailIt.kt`.
   **Owes:** Mail it from a just-posted Moment, Send, Back during "Mailing…": the sheet closes, Pulse takes touches at once, the letter is in
   Mail; again with the network cut; the handle and a tap above during the send.
5. **#5394 "Near you" slides to the edge** (`studio-and-19/near-you-edge` 2e9c0eb565; row 47; PHASE-6 A3). Files: `feed/living/LivingPlaces.kt`,
   `feed/living/LivingAtlasSearch.kt`. **Owes:** My Atlas with nothing searched and something near: the row starts at the words' line,
   scrolled it slides under the screen's edge (not 16 dp before it); a star still opens; the field, results, cabinet and Echoes unmoved.

Each try: two accounts, both switch positions, a relaunch, a calm device (`capacity.sh try`), the device lock by `if mkdir …; then`;
merge with `gh pr merge <n> --merge` after its row is seen, into `dev`.

## Not written yet on my track

- **No row of phase 3 or 4 on this track is unwritten:** AND-ROWCHECK rows 36–51 are W, or O in the drafts above.
- **Not built, by choice (recorded here):** Back stepping back one page inside the reach dial (a circle's page, the magazine). Back closes
  the whole dial; the dial's own links step between pages. A `BackHandler` inside a Material3 sheet is outranked by the sheet's own Back
  on Android 13 and later, so this needs its own design and a device to see.
- **The gesture walk owes device rows** (`status/STUDIO-AND-16-GESTURES.md`, the "By the code" section at its end, 21:50): the circles'
  pages (Rename, Invite more, Remove, End, Leave) moved only by the dial's handle and closed by Back; passing on, Eyes on and the kind
  sheet by their handle and Back; Mail it during a send (#5388).

## Faults known by the code

- **In my drafts:** #5388: if Mail it is closed mid-send and a new Moment's Mail it opens within the 1.6 s "Mailed" pause, the old send's
  end closes the new sheet (one view model per Pulse screen). Very unlikely (Mail it opens only for a Moment just handed over); not mended.
- **In another track's file (reported to STUDIO-AND-17 at 14:3x, still in dev at 23:00, no draft mends it):** with the sheet at full,
  a row tap only focuses its hidden pin and a second tap opens it: `ReinventedPulseScreen.kt` lines 383–392, `select(pin) { open }` opens
  only when the pin is already focused. Owner now STUDIO-AND-21.
- **Rig data left by me:** the Remy–Noor connection (Relationship f946026d, made for row 43's Invite more) is still in the rig database;
  my test circles are ended; the Explore mark and the Nairobi follow were put back.

## The exact next step

For whoever takes Android over: read `coord/ANDROID-HANDOFF.md` (the lead's), then on the Pulse track's device lane (5604, `android-device-2.lock`,
P1_B Remy and P1_A Pia on, P1_C Noor off): rebase #5335 on `dev`, build its head from the `and19-depth` worktree, and take try 1 above.
Then #5355, #5356, #5388, #5394 in that order, each from a build of its own head; merge each into `dev` on green after its row is seen.
Until then (this account): keep the five drafts green and rebased; write nothing new on a device.
