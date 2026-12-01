# Android's open drafts: the one ordered list for whoever takes Android over

Kept by STUDIO-AND-23 for LEAD-11 (`coord/IOS-WEB-FIRST.md` section 8). **Heads, stack parents and checks were read at 23:06 PT,
2026-11-28: 31 drafts.** Earlier versions of this list: LEAD-10's at 21:51 and LEAD-9's at 16:38. Each builder brings its own rows to
a new head. The tries in rows S1 to S8 are STUDIO-AND-20's own words, and STUDIO-AND-21 wrote P15 and P17.

## What this list is, and what is NOT in it
**It is:**
- every open Android pull request of "Pulse, reinvented" into `dev`, with its row, branch, head, stack parent, owner and lane;
- its lines in files of today's (files that exist in 9a6ea7fd45), with where the GO is written;
- its checks and the tries it owes, in the order to try and merge;
- the iPhone's walk finds read on Android's code (F1 to F4), the merge order and overlaps, and the gesture-walk screens still to walk.

**NOT in it:**
- **Any try on a device on this account.** The founder's order of 22:5x is that no Android draft is tried or merged here, so every row is owed whole. The few sights taken before the pause are named in each body as a first look, not the try: #5339 on 5604 at 16:15 to 16:23, #5300 and #5301 partly by STUDIO-AND-18 at 14:09 to 14:31, and #5335 on 5604.
- **What is merged on Android:** `coord/ANDROID-HANDOFF.md` (the lead's) and `git log origin/dev`.
- **What is not written yet:** `coord/ANDROID-PARITY.md` (the lead's) and the "Not written yet" part of each owner's `status/AND-HANDOVER-<LABEL>.md`. The owners named these gaps at 23:0x:
  - the 15-minute edit crops a whole Moment (STUDIO-AND-20's Studio);
  - the window gives no focus back to its row or pin (STUDIO-AND-22);
  - the Studio's close X size against LEAD-10's 19:00 rule (to settle);
  - a row tap at full sheet only focuses its hidden pin (`ReinventedPulseScreen.kt` 383 to 392, STUDIO-AND-21's file);
  - a trim kept when a loop takes the video's place, once #5301 is in (STUDIO-AND-23);
  - Back stepping a page inside the reach dial, which STUDIO-AND-19 left unbuilt on purpose.
- **The GO texts themselves:** each row names the place, and the exact diffs are in the owners' files. Examples are
  `status/AND-HANDOVER-STUDIO-AND-20-today-lines.diff` and `status/STUDIO-AND-22-*-today.diff`.
- **Other streams' Android pull requests** (the cards stream's `cards-next-android/*`, such as #5332 thank-you cards; holiday cards; the
  seeder), and every server, web and iPhone pull request.
- **A review of the code:** a row says what to look at, not that the code is right. Checks are as read at 23:06.
- **Later heads:** before a try, check `gh pr view <n> --json headRefOid`. If the head moved, the owner's hand-over file is newer than this.
- **Phones:** what an emulator can't show is in the last section.

## Where to start
1. Bring up the rig (below), on dev's server and the emulators.
2. Then run lane S from S1 and lane P from P1, each lane on its own emulator. At most two devices are in use at once.
3. Each owner's `status/AND-HANDOVER-<LABEL>.md` gives the exact steps for its rows.
4. A row's draft leaves draft and merges on green (`gh pr merge <n> --merge`, never `--delete-branch` under a stack) after its row is seen. Then the next draft in its stack is rebased and re-read.
5. Every line of today's is compared again with its GO'd text at each new head.

## The drafts (index; heads at 23:06)

| Row | PR | Branch | Head | Stack parent | Owner (hand-over file) | Lines in files of today's (GO in QUESTIONS.md) | Checks at 23:06 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S1 | #5298 | `and15/text` | 8bfcea1529 | dev | STUDIO-AND-20 | `MomentsMarksEditor.kt` +64 −4, `MomentMarksPainter.kt` +22, `MomentsMarksText.kt` +14 −4, `MomentsComposeViewModel.kt` +31 −1 (lines 5990, 6059, 6356, 7076) | green |
| S2 | #5299 | `and15/makers` | a0afa8c64f | #5298 | STUDIO-AND-20 | none | green |
| S3 | #5300 | `and15/video` | 00560c45fa | #5299 | STUDIO-AND-20 | `MomentsComposeViewModel.kt` +7 −2 (6037, 6356) | green |
| S4 | #5301 | `and15/trim` | 1ece7e563f | #5300 | STUDIO-AND-20 | `MomentsComposeViewModel.kt` +23 −3, `MomentsComposeScreen.kt` +1 (6037, 6356) | green |
| S5 | #5303 | `and15/several` | 1956cb7a1c | #5301 | STUDIO-AND-20 | `MomentsComposeViewModel.kt` +22, `MomentsComposeScreen.kt` +3 (6356, 6369) | green |
| S6 | #5353 | `and20/touch` | 683e468e8b | #5303 | STUDIO-AND-20 | none | green |
| S7 | #5386 | `and20/caption` | 11c288cc45 | dev | STUDIO-AND-20 | none | green |
| S8 | #5367 | `and20/placed` | d0580a2efe | dev | STUDIO-AND-20 | `MomentsDtos.kt` +2, `MomentsViewerScreen.kt` +16 −12 (7322, LEAD-10 18:24) | green |
| S9 | #5338 | `studio-and-22/deck` | 668a50c241 | dev | STUDIO-AND-22 | `MomentsDtos.kt` +2, `MomentsViewerScreen.kt` +2, `MomentsViewerViewModel.kt` +23 (6828, LEAD-9 15:42; the table in STUDIO-AND-22's file) | green |
| S10 | #5341 | `studio-and-22/suggest` | 913b1bfd59 | #5338 | STUDIO-AND-22 | none | green |
| S11 | #5357 | `studio-and-18/quote` | 5c83c68717 | dev | STUDIO-AND-25 | none | green |
| S12 | #5360 | `studio-and-25/voice` | 7a705a54a0 | dev | STUDIO-AND-25 | none | green |
| P1 | #5327 | `studio-and-17/pin-drags` | db679fc11b | dev | STUDIO-AND-21 | none | 5 green, 1 running |
| P2 | #5335 | `studio-and-19/depth` | c9b8385ac3 | dev | STUDIO-AND-19 | none | green |
| P3 | #5339 | `studio-and-23/loop` | 5bcc4d30a6 | dev | STUDIO-AND-23 | `MomentsDtos.kt` +4, `MomentsComposeViewModel.kt` +17, `MomentsViewerScreen.kt` +15 −5 (6810, 6853, 6873, 7018) | green |
| P4 | #5340 | `studio-and-23/motionloop` | 622fcc1296 | #5339 | STUDIO-AND-23 | `MomentsComposeViewModel.kt` +15 (6853, 7018) | green |
| P5 | #5344 | `studio-and-17/kept-card` | fbc1dbf01e | dev | STUDIO-AND-21 | none | green |
| P6 | #5355 | `studio-and-19/window` | 47b9cb46a1 | dev | STUDIO-AND-19 | none | green |
| P7 | #5356 | `studio-and-19/piece-kept` | 635bd57179 | dev | STUDIO-AND-19 | none | green |
| P8 | #5364 | `studio-and-21/sheets-still` | d7d6e756b5 | dev | STUDIO-AND-21 | none | green |
| P9 | #5368 | `studio-and-25/places-gutter` | 32b77a5435 | dev | STUDIO-AND-25 | none | green |
| P9a | #5394 | `studio-and-19/near-you-edge` | 2e9c0eb565 | dev | STUDIO-AND-19 | none | 4 green, 1 running |
| P9b | #5395 | `studio-and-25/sheets-still` | 3b02552c70 | dev | STUDIO-AND-25 | none | green |
| P10 | #5349 | `studio-and-17/window-move` | 30dde7fc9c | dev | STUDIO-AND-21 | none | green |
| P11 | #5363 | `studio-and-21/edge-swipes` | 37b1df456b | #5349 | STUDIO-AND-21 | none | green |
| P12 | #5347 | `studio-and-22/window` | 594aaac98e | #5363 | STUDIO-AND-22 | `MomentsViewerScreen.kt` +5 −2 (7906, LEAD-11 22:59) | 3 green, 2 running |
| P13 | #5358 | `studio-and-22/window-post` | 5e24b0a026 | #5347 | STUDIO-AND-22 | `RootTabScreen.kt` +15 (7140, 7822) | 2 green, 3 running |
| P14 | #5390 | `studio-and-22/window-column` | d9328b496f | #5358 | STUDIO-AND-22 | `MomentsViewerScreen.kt` +6 (7694, LEAD-10 21:48), `PulsePostDetailScreen.kt` −1 +2 (7738, LEAD-10 21:56) | **Instrumented tests (emulator) FAILED at 23:06**, 2 running: STUDIO-AND-22's to see |
| P15 | #5393 | `studio-and-21/reread-after-viewer` | 44eb7361d4 | dev | STUDIO-AND-21 | none | green |
| P16 | #5388 | `studio-and-19/mailit-back` | 13049bddd1 | dev | STUDIO-AND-19 | none | green |
| P17 | #5404 | `studio-and-21/map-clear-part` | 44f0c47bed | dev | STUDIO-AND-21 | none | 3 green, 2 running |

"Green" means every check that ran passed (six pass, six skipped as not touched). The owners' hand-over files are
`status/AND-HANDOVER-STUDIO-AND-19.md`, `-20.md`, `-21.md`, `-22.md`, `-23.md` and `-25.md`. Before 23:04 STUDIO-AND-17 owned
#5327, #5344 and #5349, and STUDIO-AND-18 owned #5357.

## How the tries run (IOS-WEB-FIRST.md sections 6 and 7, LOCKS.md)
- Tries go in the order the drafts were written, from the bottom of each stack up.
- Each try uses two accounts, both switch positions, and a relaunch. Every new Studio key also gets the going-back case: the author is
  switched off with the Studio open → the Post is refused with 403 → today's Post screen posts without the key.
- A device is used only under its lock (`if mkdir lock; then …`), with `capacity.sh try` beside each sight and turns of twenty minutes
  at most. No more than two devices are in a try at once, the iPhone's simulators included.
- A sight from a lagging device counts for nothing.

**Rig:**
- 5602 (`android-device.lock`, lane S, the Studio track): AND_A Ada / AND_B Arlo on, AL_B Avi off.
- 5604 (`android-device-2.lock`, lane P, the Pulse track): P1_B Remy / P1_A Pia on, P1_C Noor off.
- After a restart: `adb reverse tcp:44761 tcp:44761` and `tcp:44701 tcp:44701`.
- Accounts at the 20-a-day limit post as the other one (Ada, Pia, BEN, IOS_C, ANA at 15:38).
- Create bodies: `STUDIOANDP1/tools/create-body-proxy.cjs`. Clear `http_proxy` after.
- Flip: `STUDIOSRV/tools/flag.sh pulse_reinvented on|off <LABEL>`. The app learns it on a refusal or a relaunch.
- Lock and device helpers: `coord/tools/and23/lockwait.sh` and `dev.sh` (set `ME=<label>`).
- **Wide window (lane P, P10 to P14, in one stretch: one stack):** `adb shell wm size 1600x2560` and `wm density 320` (800 × 1280 dp),
  upright and on its side. The narrow wide window for F3 is `wm size 2208x1840`, `wm density 420` (841 × 701 dp, an open foldable on its
  side). Run `wm size reset` and `wm density reset` before the lock goes back.

## Lane S: the Studio (5602)

| # | Draft (head, who tries it) | Screen | Try |
| --- | --- | --- | --- |
| S1 | #5298 words anywhere (8bfcea1529, STUDIO-AND-20 / -24) | Studio → Text on a whole photo | a label taken to each of the four canvas edges (the bottom edge above the Text tools: LEAD-10's GO of 16:47, the canvas never jumps when the tool or the keyboard changes) and beyond the photo (24 dp kept, not pushed back by the X or the rail); pinch then twist on it (STUDIO-AND-20's `tools/and20/twofinger.py`); post; Pia/Arlo reads it at the same place. Switch off: today's editor holds a label at each edge, pinched and turned as today. Going back: a label outside today's box comes back into it once. **Also the iPhone's find: after a pinch, does a twist still turn the label (today's editor, switch off and on)?** **F1 here.** |
| S2 | #5299 fog and swatch makers (a0afa8c64f) | Studio → Stamps and Play → fog / swatch | make each; the reader wipes the fog and slides the swatch; switch off: neither in the tray; going back |
| S3 | #5300 a video whole (00560c45fa) | Studio first screen with a video | Fit/Fill, move, size, turn the still; post; the reader's video at its placement; **the 90 s two-part case** (the emulator decoder failed once on and20-stack-1: compare with a plain dev build on the same file) |
| S4 | #5301 trim (1ece7e563f) | Studio first screen, the trim bar | both handles, a trimmed post's length; switch off: no bar, the whole video; going back exports the whole again |
| S5 | #5303 several (1956cb7a1c) | Studio after picking three | the thumbnail row; a tap makes the third next; holding one leaves it out ("Post 1 of 2"); each posts with its own fit; going back: "Post 1 of 3", no row |
| S6 | #5353 44 dp touch boxes (683e468e8b, STUDIO-AND-20) | Studio, a wide photo | a stamp, its "Take it off", a dot, a short line of moving words and a small swatch box each picked up by a touch about 15 dp off the drawing; each to the four edges keeps 24 dp of the drawing; an item over the rail still takes the touch. **F1 here too** (each item pinched with no turn first). |
| S7 | #5386 caption at the viewer's size (11c288cc45, STUDIO-AND-20) | Studio caption, the viewer | 16 medium in both, beside each other; large text size grows both alike. **F4 here.** |
| S8 | #5367 placed video in the viewer (d0580a2efe, STUDIO-AND-20) | Viewer, a whole video with `placement` (the rig has 22) | **first: a turned one (does the SurfaceView turn and clip? if not, a TextureView line in today's `MomentStage`, GO first)**; then where its author put it, read by another account, one partly off the canvas cut at its edge, the unreadable one whole; a plain video and a photo as before; switch off beside dev's |
| S9 | #5338 step deck (668a50c241, STUDIO-AND-22 / -27) | Studio → Play → step deck; the viewer | make 2 to 6 steps; the reader steps through; "Save the steps" into the field guide; LEAD-9's 15:42 conditions are the list (today's viewer as dev with the switch off and for a ring without a deck: taps, hold, next and previous, progress bars, seen marks) |
| S10 | #5341 Illuminate's suggestion (913b1bfd59, STUDIO-AND-22, stacked on #5338) | Studio, Illuminate | one chip from the shared table; switch off: no chip, no settings request |
| S11 | #5357 Quote and the lift (5c83c68717, STUDIO-AND-25) | Studio → Play → Quote | as its body: a photo of a page or a sign (Alma on) → Lift words (the emulator's two stand-in lines) → tap two → where from → Add → drag → Post; Avi on sees the card; Avi off: the plain picture; a video: Quote without "Lift words"; a made-up name: the words checked; four items in all; going back |
| S12 | #5360 Voice Spark (7a705a54a0, STUDIO-AND-25) | Studio → Sound → Your voice; the viewer | as its body's six steps: about 10 s recorded, the words field typed (no on-device recognizer expected on the emulator), Play, Clean the wind, Post; DB `sound {kind voice, words, cleaned}`; Avi on: plays as it opens, words lit in order, the Moment held while it plays; a relaunch; voice ↔ place sound; the 1:00 stop; a made-up name: no Sound tool; Avi off: today's photo and caption; going back. Not on an emulator: a real microphone and recognizer. |

## Lane P: the Pulse track and the new Pulse (5604)

| # | Draft (head, who tries it) | Screen | Try |
| --- | --- | --- | --- |
| P1 | #5327 a drag from a pin (db679fc11b since 21:59, the same patch on dev 30c1a04617; STUDIO-AND-21, after STUDIO-AND-17) | Map, sheet at peek and half | a pan and a fling that start on a pin move the map; a tap on a pin still opens it |
| P2 | #5335 depth (c9b8385ac3, STUDIO-AND-19) | Viewer | tilt to look around (rotation can't be driven by adb: say so), notes at depth; with STUDIO-AND-20's change (nothing under it rebuilt when frames run slow) |
| P3 | #5339 loop (5bcc4d30a6, STUDIO-AND-23) | Studio rail → Loop; the viewer | as Remy (test videos already in /sdcard/Movies; build #5340's head first: `apks/and23-loop-3.apk` is the same code of mine on an older dev): Make the loop (3 s), **Bounce** (frames back, upright), Make it again, Take the loop off (the video with its sound again), the 40 s video's words; the reader Pia (on): the span repeats, muted, **no sound button**, timed as a photo, **the next plain video has its sound and plays once**; Noor (off): plays once with the sound button; a relaunch. Going back: Remy off with a loop made → Post 403 → today's Post screen shows the original (with sound) → 201 without `loop`. A first look at 16:15 to 16:23 on an earlier build (not the try): the Studio's Loop, Post with `loop`, the server's answers both ways, the stored silent file. |
| P4 | #5340 Make it a loop (622fcc1296, STUDIO-AND-23, stacked on #5339) | Studio, a motion photo | push `testmedia/and12-motion-1.jpg`; "Make it a loop" beside "Keep the motion"; the sheet stays open across the photo → loop change; posts as video + `loop`, no `motion`; Loop on → Take the loop off → the photo with "Keep the motion" again; going back: the photo comes back |
| P5 | #5344 the ended kept card (fbc1dbf01e since 21:59, same patch; STUDIO-AND-21) | Map pin and list row of another account's kept Moment after it ended | opens as its kept card, never "Moment ended" (the iPhone's and the web's fault) |
| P6 | #5355 a window after "no home" (47b9cb46a1, STUDIO-AND-19) | A circle's page, Show a window | Noor (no home) switched on for the try, in a circle with Remy: the switch, a name, Show it → "Only someone who lives at a home can show a window.", the switch back off, the name still there when it is turned on again; Remy (a home): a window shown as before; switch off: no circles |
| P7 | #5356 an ended pinboard piece (635bd57179, STUDIO-AND-19) | A pinboard, from the list and from the viewer's chip | a board with one ended and one live piece (STUDIO-SRV-12's seed): the live piece plays; the ended one opens its kept card; Close and Back return to the board; a deleted piece says "isn't there"; reopened, no stale card; switch off: no board |
| P8 | #5364 My Atlas and Guess the spot sheets (d7d6e756b5 since 21:59, same patch; STUDIO-AND-21) | My Atlas → a kept Moment; the map's Guess the spot chip | a drag on the picture and the words leaves the sheet still; the handle moves and closes it; Back; on its side, scroll to Delete for good; Guess the spot with many spots: the list scrolls, a drag on a row leaves the sheet still. **F2 (c):** Guess the spot still keeps two heights at this head |
| P9 | #5368 places you follow (32b77a5435, STUDIO-AND-25) | Explore, three or more places followed | each sideways row slides under the screen's left edge, not under a 16 dp band; unscrolled both start at 16 dp; the heading and note where they were; small and large text; switch off: today's Pulse |
| P9a | #5394 "Near you" to the edge (2e9c0eb565, STUDIO-AND-19; PHASE-6 A3) | My Atlas with nothing searched, something near the phone | "Near you" sits at the words' line at rest; scrolled, its stars slide out under the screen's edge, not 16 dp before it; a star still opens its Moment or post; the search field, results, cabinet and Echoes are unmoved; switch off: no My Atlas (merges clean beside #5368) |
| P9b | #5395 Blur and field guide sheets at one height (3b02552c70, STUDIO-AND-25; PHASE-6 G, **F2 (a) and (b)**) | Studio → Blur on a photo with found spots; My Atlas → search → Your field guide | as its body: a swipe up and down inside each sheet scrolls it (a short screen or a phone on its side) and never grows or moves it; a drag on the title or the note leaves it still; the handle dragged down closes it; a spot ticked and Apply still blur; the field guide's list scrolls, "Let it go" and "Show more" work, the handle and Back close it; switch off: neither reachable, today's composer and Moments tab as dev |
| P10 | #5349 M, the list window (30dde7fc9c since 21:59: mended against the iPhone's #5354, STUDIO-AND-21) | Wide window: the new Pulse | as its body: dragged to each corner **and past it (wholly on the screen while carried)** and let go (it settles); **dropped low (it keeps its place, shorter, its handle above the bottom; moved up, its height back); after a height change, a drop settles with the new height; the map does not shift while the window is carried, once at let-go; at 700 dp wide no wider than half**; a relaunch (it stays, upright and sideways apart), a double tap (home), the height handle, the list scrolling without the window moving, the list following the map beside it; the phone's shape unchanged; switch off |
| P11 | #5363 N, the edges (37b1df456b since 21:59: mended against the iPhone's #5379, STUDIO-AND-21, stacked on #5349; it carries the seam O's windows use) | Wide window, gesture navigation and three buttons | its body's eight steps: the left edge brings the list back, an outward swipe or a flung header puts it away (**a moderate fling too; a slow drag to the edge does not; it slides off from where the fling let it go, nothing of it left showing**; the tab with the count **level with where the window was, below the rail's buttons and above +**, a tap brings it back where it stood); the right edge brings Filters in, and a swipe right, a tap on the map, ✕ and Back each put it away; the card scrolls, its chips choose; **the system Back from both edges still works**; vertical drags and pinches inside the strips reach the map; the phone's Filters sheet moves only by its handle; switch off |
| P12 | #5347 O part 1, a Moment's window (594aaac98e since 23:04, stacked on #5363; STUDIO-AND-22; today's viewer +5 −2 on LEAD-11's GO of 22:59) | Wide window: a Moment from a row, a pin, the strip, a ring | opens in its window beside the list window (centred when there is no room); today's viewer whole inside it (signals, replies, Seen by, the edit, Save, Report, a deck, pins, the kept card); moved by its top bar, kept on screen; closed by ✕, Back, a tap on the map, a fling down on the top bar and the viewer's own close; a row tapped in the list changes it; **in the window the clock rests on the opened person's last Moment** (a photo's time up and a video played out don't move on; a tap, a swipe, the arrows and a row still do: LEAD-11's rule of 22:55); **after the window closes the map reads again** (a seen ring grey, as #5393); the phone keeps today's full screen. **F3 here.** |
| P13 | #5358 O part 2, a post's window (5e24b0a026 since 23:04, STUDIO-AND-22, stacked on #5347) | Wide window: a words post, a plan's, a picture post, a Heads-up | today's post page inside the window (reactions, replies, Repost and "Repost with your words", Save, Report, Ask, the edit, a quoted post in the same window); what leaves the window goes where today's pages send it (a profile, a business, Ask, Saved); 520 dp, inside the screen always (the web's p1 fault was a post window over the list window with its bottom off the screen) |
| P14 | #5390 O part 3, the column (d9328b496f since 23:04, STUDIO-AND-22, stacked on #5358; today's `MomentsViewerScreen.kt` +6 and `PulsePostDetailScreen.kt` −1 +2 on LEAD-10's GOs of 21:48 and 21:56) | Wide window: a Moment's window with its column; a picture or video post | as its body, to `status/IOS-O-ACTIONS.md`: a tablet both ways (the column beside the picture when wider than tall, under it upright), author and reader; the face opens the profile; Show on the map (the map glides, the window stays); More opens the viewer's own menu; a signal (the same choice as the viewer's); a reply for everyone and a private one (**one reply field and one React control**); Seen by on one's own; typing holds the Moment; Escape leaves the field first; a picture post (photos, a video, a Live Photo) and a words-only post; a relaunch; the phone's viewer and the switched-off viewer as dev; the post's page on the phone as today. **F3 again** with the column. |
| P15 | #5393 the map reads again when the viewer closes (PHASE-6 L, as the iPhone's #5326; 44eb7361d4, STUDIO-AND-21) | Map, a group whose picture is an unseen ring | the pin tapped twice (it plays without moving the map), the viewer closed: the group is led by its other ring and the seen one is grey; one map read per close (the rig's log); switch off: today's |
| P16 | #5388 Mail it closes on Back while it mails (13049bddd1, STUDIO-AND-19; PHASE-6 G) | Mail it from a just-posted Moment | Send, then Back during "Mailing…": the sheet closes, Pulse takes touches at once, the letter is in Mail; the same with the network cut; the handle drag and a tap above during the send; switch off: today's screens have no Mail it |
| P17 | #5404 the map after Explore, and a pin flown to the clear part (LEAD-11 22:55; 44f0c47bed, STUDIO-AND-21) | Phone shape: Map and the middle rest; Explore | a pin near the top tapped once at the middle rest and at Map ends below the top line, above the sheet (not at the top line's edge); a row's place and My place the same; Explore → a far Moment's place → Around me: the map back where it was, Around me's list of there; Explore open on a relaunch → Around me: home; switch off: today's |

## What the iPhone's walks found: the same on Android? (by the code; each is seen in the row named)

- **F1. A pinch with no turn** (the iPhone's #5330 and #5359: under 1 degree of turn the twist never answered, which held the whole gesture
  and froze the Studio; today's text editor keeps it with the switch off, for the final report).
  - **Android, by the code (STUDIO-AND-20, 18:20): no like case.** Studio items use `detectTransformGestures`, which starts on pan,
    zoom or turn past the slop. Resize starts on a zoom alone. The marks editor's `tapsAndPinches` answers any zoom or turn.
    `StudioItemDrag.active` is cleared in a `finally`.
  - **To see in S1 and S6:** a stamp, a moving-words card, a cutout, the swatch box, the picture itself and a Text label, each pinched
    with no turn (`twofinger.py`, angle 0). Then twist each, then try the X, the rail and Post. Repeat after reopening the tool. With
    the switch off, today's editor (a label pinched, then twisted): write down what it does.
- **F2. A sheet that grows when it is scrolled** (the iPhone's #5373: Illuminate, Sound, Blur and Loop opened at two heights, and a scroll
  inside at the middle height grew the sheet instead).
  - **Android, by the code:**
    - Material 3's sheet takes an upward scroll from its content first while it is below its top. `keepsSheetStill()` keeps only what a
      scroll leaves over at its end, so it doesn't stop that. A sheet can grow only with two heights (no `skipPartiallyExpanded = true`)
      and content taller than half the screen.
    - Illuminate is a panel in the Studio, not a sheet.
    - **One height already:** Loop, Sound, the kind sheet, replies, Retake, the seal, the crowd, the pinboard, the convergence, Mail it,
      travel, the reach dial, Filters on the phone, My Atlas's kept Moment, the cabinet, Places' sheet, and the field card's first sheet.
  - **The four that would grow:**
    - **(a) the Studio's Blur sheet** (`studio/blur/MomentsStudioBlurViews.kt`): **mended in #5395 (P9b).**
    - **(b) the field guide sheet** (`moments/fieldcard/MomentFieldCard.kt`): **mended in #5395 (P9b).**
    - **(c) Guess the spot in #5364** (`feed/reinvented/ReinventedGuessSpots.kt:111`): still open at d7d6e756b5. It has
      `keepsSheetStill()` and a scroll but two heights. The likely mend is `skipPartiallyExpanded = true` in #5364 (STUDIO-AND-21).
    - **(d)** `moments/map/MomentsGuessSpots.kt:116`: still open (two heights, no scroll: a drag on it moves the sheet). Where it is
      reached is to be checked.
  - **Today's:** the viewer's own-Moment sheet (Seen by, `MomentsViewerScreen.kt:1785`, `skipPartiallyExpanded = false`, a list up to
    420 dp) has the same shape. It is a line of today's: for the final report, not mended without the lead.
  - **To see:** each sheet above opened and scrolled up inside at the height it opens at, with the phone on its side for the short ones.
- **F3. A header cut in a narrow window** (the iPad mini upright, 744 pt: inside a Moment's window the viewer's own header was cut at the
  window's right edge, "Reply for everyone" and "Drop a pin").
  - **Android, by the code (#5347):** the card is 9:16 as tall as fits, which is the window's height less 48 dp, at most 860. Its width is
    about 484 dp at 800 × 1280 dp, about 367 dp on an open foldable on its side (841 × 701 dp), and under a phone's 360 dp on anything
    shorter.
  - **To see in P12 and P14:** the viewer's whole header inside the window at the narrow wide window, upright and on its side, and with
    the column.
- **F4. The Studio's X under the status bar while the caption is typed** (the iPhone's #5377).
  - **To see in S7:** the caption typed with the keyboard up, on the phone and on the smallest window. The X stays below the status area.

## Merge order and overlaps (test merges with `git merge-tree` at 21:50, 22:10 and 23:0x; nothing pushed)

- **Stacks** merge bottom first, each on green after its own row, never with `--delete-branch` under a stack:
  - S1 to S6: #5298 → #5299 → #5300 → #5301 → #5303 → #5353
  - S9, S10: #5338 → #5341
  - P3, P4: #5339 → #5340
  - **P10 to P14, one chain since 23:04:** #5349 → #5363 → #5347 → #5358 → #5390. A force-push lower down makes the upper ones
    rebase, so tell the owner of the next one first. The post window's seam clash between #5363 and #5358/#5390 is gone, because #5363
    carries the seam.
- **Where independent drafts touch the same lines,** whichever merges second rebases and keeps both sides. Today's lines stay as GO'd, and
  the lead compares them again at the new head.
  - **Today's `MomentsDtos.kt`:** #5338 (`deck`), #5339 (`loop`) and #5367 (`placement`) each add a field at the end of `MomentDto`. These
    are real conflicts: keep both.
  - **Today's `MomentsViewerScreen.kt`:** #5338, #5339, #5347, #5367 and #5390 change it. They merge with each other without a conflict
    in that file (pairwise), but compare its GO'd lines after each merge.
  - **The Studio's `MomentsStudio.kt` and today's `MomentsComposeViewModel.kt`:** #5353 (the top of the S1 to S6 stack: the Trim and
    picked rows, `setTrim`) and #5340 (the "Make it a loop" row, `useStudioLoopKind`) add beside the same lines.
  - **`MomentsStudioPlayMaker.kt`:** #5357 (Quote) and #5353 (the stack).
- **Clean together (pairwise).** Every pairing with #5390 was tried at its 23:04 head d9328b496f, which holds the whole P10 to P14 chain,
  #5347's viewer lines included:
  - #5386 with the stack and with #5341
  - #5335 with #5367 and with #5390
  - #5344 and #5327 with #5363, #5358 and #5390
  - #5357 with #5341 and with #5360
  - #5339/#5340 with #5386, #5357, #5335 and #5390
  - #5390 with #5367 and with #5341
  - #5393 with #5363, #5390 and #5344
  - #5404 with #5390, #5393, #5344 and #5327
  - #5388 with #5344
  - #5394 with #5368
  - #5395 with #5341
- **After #5301 (trim) merges:** a trim kept when a loop takes the video's place (STUDIO-AND-23's hand-over, "Not written yet" 1) needs two
  lines: `trim = null` in today's `useStudioVideo` (GO first), and the Trim row hidden while a loop is on (STUDIO-AND-20's yes first).

## Section G, the gesture walk: screens Android has not walked yet (each row in the walker's GESTURES file)

The iPhone walked every screen (IOS-ROWCHECK, G: P only for the twist). Android's files cover the map and its sheet (AND-17: 60+ rows),
the Filters card, the When card, the Pulse track's sheets (AND-16) and a first pass of the Studio (AND-20: 23 rows). Still to walk:
- **The viewer** opened from the list, from a pin, from the strip (AND-17 has one row): tap left/right, hold to pause, swipe down to close,
  the edge Back, the replies sheet over it, the signals row; a loop (muted, no sound button) and a motion photo (hold replays).
- **A post open** (a Pulse post from the list): scroll, the signals, Repost and Send, Back.
- **Explore and "Places you follow"**: the sideways row inside the vertical list (each takes only its own direction), Follow a place, Back.
- **Atlas** (one row so far): pan, pinch, a year's poster, search results.
- **Circles** (AND-16 has the magazine): the circles screen, Rename / Invite more / Remove / End sheets moved only by their handle.
- **The cabinet** (the yearly poster and the profile): scroll, open a kept piece, Back.
- **Passing on, Eyes on, the kind sheet** (AND-16's list): each sheet by its handle; Back closes it.
- **The Studio, every tool** (AND-20's first pass): Draw (highlighter, arrow, eyedropper, eraser), Resize, cutouts (long press lifts; the
  drawer), film looks, front and back, before and after (its words), mentions, Illuminate's panel and its dots, the sound sheet, blur
  (its boxes; **F2 (a)**), the Play maker and moving words, Guess the spot (**F2 (c), (d)**), the details sheet at each rest (scroll
  inside never moves it), the tray, **Loop's sheet** (sliders take sideways drags, the sheet moves only by its handle) and **two
  fingers** (size and turn at once) with `twofinger.py`.
- **Big screens** (IOS-ROWCHECK E and the founder's "all sizes"): a tablet upright and on its side (AND-17 has three rows), the Studio on
  a tablet (the iPhone's open Duo gets today's Post screen: check what Android's wide window gives), the viewer on a tablet, and the
  windows of P10 to P14 at the narrow wide window (F3).
- **Switch off once on each of the above**: today's screens.

## Not to be shown on an emulator (say so in each body)
A real camera and microphone, real motion photos from a phone's camera, a real phone's speech recognizer, the text model reading a real
page, two fingers by hand, tilting a phone, real network speeds, the widget on a real home screen, the 8 pm notice on a real phone.
