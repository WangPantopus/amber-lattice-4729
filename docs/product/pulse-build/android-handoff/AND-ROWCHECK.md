# Android's row check for the final report (STUDIO-AND-18 ~15:30 PT; brought up to date line by line by STUDIO-AND-25 at 21:49 PT, 2026-11-28; kept true to dev at 23:00 against origin/dev ef76c5cee5 and the 30 open Android drafts)

How: every row of `DESIGN.md` section 6, PHASE-5's five pieces with the iPhone's lines (`IOS-ROWCHECK.md`), and PHASE-6's A to L and
section 8's M to P, against dev's Android code (`frontend/apps/android/`, `git grep` on origin/dev 2b572639ab). Merged pull requests come
from `gh pr list --base dev --state merged`. Open drafts come from `gh pr list --base dev --state open` (heads below, read 23:00). Where a
row said "?", I read the code. Everything is behind `pulse_reinvented`; with it off, today's screens.

Android has been paused for devices since 16:20 (IOS-WEB-FIRST sections 6 and 7). So nothing written since then has been tried. Since
22:57 there is no RESUME on this account (IOS-WEB-FIRST section 8): every "O" is a draft that waits for the hand-over to another account
or an engineer, and its tries are in the one ordered list `status/AND-RESUME-TRIES.md` (STUDIO-AND-23's). This file is the next owner's
map of Android: each line is kept true to dev.

W = whole in dev, P = partly, N = not written (no code in dev, no open draft), O = only in an open draft, L = left out by decision,
D = Android differs, with the reason recorded. "Real phone only" = what an emulator cannot show.

**What is still unwritten on Android is the list at the end ("Unwritten on Android").**

## DESIGN.md section 6 (51 rows)

| # | Row | Android | Where (merged PRs, files) | Real phone only / note |
| --- | --- | --- | --- | --- |
| 1 | Full-screen Studio, bottom bar, drawer | W | #4938; the details as one line and a real sheet #5296 | |
| 2 | Fonts, sampled colors, text behind the subject, moving text | W | ten letterings #5075, photo colours #5086, behind the subject #5121, moving words #5186 | subject lift on real photos |
| 3 | Draw: highlighter, arrow, eyedropper, eraser | W | #5108 | |
| 4 | Cutouts and a cutout drawer | W | #5140 | lifting from real photos |
| 5 | Stamps as objects you drag | W | #5003; anywhere on the canvas #5297; **a 44 dp touch box O #5353** | |
| 6 | Postmark with wet ink; sunset, miles from home | W | #5003 | |
| 7 | Front and back camera, loop, film looks | P | front and back #5190, film looks #5119; **loop O #5339** (STUDIO-AND-23) | the two cameras together |
| 8 | Before and after, photostrip, several photos | P | before and after #5177, photostrip #5119; **several as a thumbnail row O #5303**; **step deck O #5338** (the iPhone counts its deck here too) | |
| 9 | Mention and link | W | mentions #5122; a link on a dot #5181 | |
| 10 | Edit for 15 minutes | W, one line N | #5032; **a whole Moment is drawn filled and cut in the edit: N** (see PHASE-5 A, the edit line) | |
| 11 | Made-up name in the one camera | W | #4949 (and today's #4896) | |
| 12 | Five signals in place of likes | W | viewer #5012; Studio posts in Pulse by the code (`StudioApi` / `StudioRepository` signals); the "?" was a sight owed, to be seen on RESUME | |
| 13 | Guess the spot and the daily spot | W | #5048, #5060, #5070, #5141; its list sheet moved only by the handle **O #5364** | |
| 14 | One tab, Stream over the live map, five tabs | W | #5099; the list as a sheet over the map #5249 | |
| 15 | Stream, World, Atlas switch | W (changed) | Map / Atlas with the list as the sheet (PHASE-6 A) #5249, #5250; Atlas #5117 | |
| 16 | Alive right now strip | W | #5109 | |
| 17 | Two looks for two lifetimes | W | `ReinventedPulseList.kt`, `ReinventedRow.kt` (#5099) | |
| 18 | "+ Ask / Kind", "Keep until answered?", "Keep this?" | W | #5138, #5131; **an ended kept Moment opens as its kept card O #5344** | |
| 19 | Reach dial with Explore, and "Today, elsewhere" | W | #5099, #5109, "Also show in Explore" #5144; the dial by its handle #5315 | |
| 20 | Nearest first, with distance bands | W | `ReinventedPulseList.kt` (#5099) | |
| 21 | Time scrubber, back and forward | W (changed) | the When filter on the rail #5251 (as on the iPhone; the time row of #5109 is no longer in dev) | |
| 22 | Peek deck; tap a place to fly there | W | #5109; side by side on a tablet #5155; the list follows the map #5252 | |
| 23 | Public plans in Pulse; "Want to come?" | W | #5109, #5132 | |
| 24 | My Atlas starts keeping every Moment | W | #5117; the kept Moment's sheet moved only by its handle **O #5364** | |
| 25 | Living objects: tappable dots, voice whispers | W | dots #5181, whispers #5293 | a real microphone |
| 26 | Field cards and Collect | W | #5294, Settings row #5295; the field guide sheet at one height **O #5395** | the real Pantopus AI (a local stand-in named the card) |
| 27 | Privacy blur before posting | W | #5291; its sheet at one height, by its handle **O #5395** | the text model on a real phone; a real face |
| 28 | Voice Spark, moving text, book and sign scan | P | moving words #5186; **Voice Spark O #5360**; **the scan ("Lift words from this photo") O #5357**; the switched-off caption is the server's (#5361, merged: LEAD-10 17:16) | a real microphone; a phone's on-device recognizer |
| 29 | Guess and reveal, spectrum dial, quote lift | P | guess and reveal, spectrum dial #5191; **quote lift O #5357** | the text model on a real phone |
| 30 | Board, "where do you stand" | W | #5191 | |
| 31 | Step decks, fog-wipe, swatch slider | P | fog-wipe and swatch for readers #5191; **their makers O #5299**; **step decks O #5338** (STUDIO-AND-22) | |
| 32 | Illuminate suggests a playable kind | O | **#5341** (stacked on #5338) | |
| 33 | Place sound, voice whisper, noise cleanup, mood tracks, song sticker | W, two L | place sound and wind cleanup #5268, whisper #5293; **mood tracks and song stickers L** (BRIEF 3, as the iPhone) | a real microphone and real wind |
| 34 | Polls, sliders, question box, countdown | W | #5191 | |
| 35 | The assist card, kept as it is | W | untouched by the build | |
| 36 | Retake and time-stitching | W | #5179 | |
| 37 | Convergences and the sky strip | W | #5183 | |
| 38 | Crowd freeze and pinboards | W | #5207, a piece plays from the board #5302; **an ended piece opens as its kept card O #5356** | |
| 39 | Pins on the photo; replies people can see | W | pins #5158, replies #5145 | |
| 40 | Strands: went because of you, your note helped | W | #5156 | |
| 41 | Passed on; Eyes on | W | #5182 | |
| 42 | Relics and Seal it | W | #5208 | |
| 43 | Circles and the weekly magazine | W | #5165, #5315 | |
| 44 | Tomorrow's mail, Mail it to a Vault, home-screen widget | W | Mail it #5209, the postcard widget #5220 | the widget on a real home screen |
| 45 | "Your day" at 8 pm; "Tonight in <town>" | W | #5209, #5210 | the 8 pm notice on a real phone |
| 46 | Floating heights, shadows, lanterns, beams, real light | W | heights and shadows (#4011, #4049), lanterns and beams #5193, the compass heading #5194, the dark map #5212 | the compass on a real phone |
| 47 | Ask the map, Atlas search, constellations, places you follow | W | #5193; **the "Places you follow" rows slide to the screen's edge O #5368** (PHASE-6 A3); **My Atlas's "Near you" row the same O #5394** (STUDIO-AND-19) | |
| 48 | Yearly poster and the cabinet profile | W | #5193 | |
| 49 | Echoes and curiosity twins | W | #5193 (`LivingEchoes.kt`: echoes and twins, off / on / names, first names only when both chose names) | |
| 50 | Homes talk to homes; Listen to the town | W | windows and Listen #5193; **the switch goes back off after "no home" O #5355** | |
| 51 | 3D depth windows, text and notes at depth | O | **#5335** (STUDIO-AND-19) | tilting a real phone |

## PHASE-5 (five pieces), with the iPhone's lines

| Piece / line | Android | Where | Real phone only / note |
| --- | --- | --- | --- |
| A1 the first screen shows it whole on a backdrop of its own colours | P | photo #5217 (`MomentsStudioWhole.kt`); **a video O #5300** | |
| A2 Fit / Fill, one finger moves, two size and turn, Reset | W | #5217, #5297 | two fingers not drivable from adb |
| A2 a video has trim | O | **#5301** | |
| A3 text, draw, stamps and playable items on the same screen | W | the rail (#4938, #5297) | |
| A4 one summary line; a tap opens the details | W | #5296 | |
| A5 several picked, each with its own fit | O | **#5303** | |
| A6 readers see the approved composition: a photo | W | #5217 | |
| A6 readers see the approved composition: a placed video (CONTRACT 10c) | O | **#5367** (STUDIO-AND-20; LEAD-10's GO 18:24 with conditions; `PLACED_WIDTH_MAX` 32 owed, LEAD-10 20:02) | |
| A1 / A6 in the 15-minute edit: a whole Moment shown whole to its author, stamps anywhere on it | **N** | `studio/MomentsStudioEdit.kt` (the build's own) draws the picture `ContentScale.Crop` over the whole screen: a whole Moment is filled and cut in its edit. The iPhone mended the same with #5376 (`MomentsStudioEditWhole.swift`). No open draft touches the file. | |
| A7 switch off: today's composer | W | the Studio only while the switch is on | |
| B. Filters | W | #5251, most used kinds first #5289; the phone's Filters sheet moved only by its handle **O #5363** | |
| C. Picked in the Studio it keeps its motion | W | #5221 (`MomentsStudioMotion.kt`, `MomentMotionSender.kt`) | a real motion photo |
| C. Reader: plays once silently, then the photo; a hold replays with sound; still with animations off; a moving-photo mark, never "Live" | W | `components/MomentMotionLayer.kt` (#5221), read line by line | sound by ear |
| C. "Make it a loop" on a motion photo | O | **#5340** (stacked on #5339) | |
| C. A Pulse post made in the Studio ("+ Ask / Kind") keeps the motion (the iPhone's #5309) | ? | by the code the clip goes up only beside a Moment (`MomentMotionSender`); STUDIO-AND-20 to say whether Android's posts carry one today | |
| D. The maps' look (dark by the device or the night there) | W | #5212 | |
| E. The globe | D | Google's map on Android has no globe and the app never had one (PHASE-5 E: "Android: not built"; `globe` in the code is only the Explore icon) | |

## PHASE-6 (A to L)

| Piece | Android | Where | Note |
| --- | --- | --- | --- |
| A. One map, one sheet, one line on top | W | #5249, #5250; A3 the sideways rows to the edge: places you follow **O #5368**, "Near you" **O #5394** (clean together: `git merge-tree`) | |
| B. The list follows the map | W | #5252 | |
| C. Sizes | P | Pulse #5320, #5322; Studio #5297; my rows' sheets at 12 (#5293, #5294, #5291); **every Studio item 44 dp to the finger O #5353** | |
| D. Gestures: one owner per touch | P | sheets by their handle #5288, #5315; **a drag from a pin moves the map O #5327** | feel on a real phone |
| E. Big screens | W | #5253, #5155 (section 8 replaces the fold tab: M to P below) | |
| F1 to F3. The Studio (fingers at once, anywhere, the details sheet) | W | #5217, #5297, #5296 | two fingers not drivable from adb |
| F4. Sizes: the caption typed at the viewer's 16 medium | O | **#5386** (STUDIO-AND-20; LEAD-10's rule of 19:00) | |
| F4. Sizes: the close X an 18 icon in a 36 circle, 44 to the finger (LEAD-10 19:00) | **N?** | `studio/MomentsStudio.kt` `StudioClose` draws a 44 dp circle with a 20 dp X. #5386's body read the rule as the caption's clear X ("nothing to change"). STUDIO-AND-20 and the lead to settle. | |
| G. The gesture walk | P | the kind sheet opaque #5329 (merged); **My Atlas's kept Moment and Guess the spot sheets by their handle O #5364**; **the Blur and field guide sheets at one height, by their handle O #5395** (22:17, LEAD-10 21:51 (1)); Guess the spot's two heights in #5364 and `moments/map/MomentsGuessSpots.kt` are STUDIO-AND-21's; **the system Back closes Mail it while it mails O #5388** (STUDIO-AND-19); walked so far: `STUDIO-AND-16-`, `-17-`, `-20-GESTURES.md`. **Screens still to walk on RESUME: `AND-RESUME-TRIES.md` section 3** (the viewer, a post, Explore and places, Atlas, Circles, the cabinet, the Together sheets, every Studio tool, big screens) | |
| H. Fast, never blank | W | #5252 (the speed figure on RESUME) | real network speeds |
| I. Text too, and on a video | O | words anywhere on a whole photo **O #5298**; a video whole **O #5300**; read where placed **O #5367** | |
| J. Measure the top | W | STUDIO-AND-14's figures (LEAD-7 hand-off: 34.2% of the height, 49.3% of the map's area) | |
| K. Nothing lost under the Studio's controls | W | #5297 | |
| L. Every pin shows the picture first | W, one line O | #5307; an ended kept Moment's card **O #5344**; **the map reads again when the viewer closes (the iPhone's #5326) O #5393** (STUDIO-AND-21, 22:05). A Moment closed in the floating window (#5347) skips the route: STUDIO-AND-21 asked STUDIO-AND-22 to call the same read there | |

## PHASE-6 section 8 (M to P): Android's wide window (700 dp or more)

| Piece / line | Android | Where | Note |
| --- | --- | --- | --- |
| M. The list a window over the whole map, moved by its header, settling at edges, double tap home, a height handle, kept upright and sideways apart, the list following the uncovered map | O | **#5349** (STUDIO-AND-17, now STUDIO-AND-21's track) | |
| N. The list in by the left edge, away by a header fling or an outward swipe, a 28 dp count tab; Filters from the right edge or the rail as a 360 dp card | O | **#5363** (stacked on #5349) | system Back keeps both edges (no gesture exclusion) |
| N. The keys (⌘L / ⌘F on the iPad, L / F on the web) | D | LEAD-11, 22:07: recorded as an Android difference (the tab, the rail's button and the edge swipes do the job), into `ANDROID-PARITY.md`; the founder can overrule | |
| O1. A Moment in its own window: 9:16 as tall as fits, today's viewer inside, moved by its top bar, closed five ways, arrow keys, the list live | O | **#5347** (STUDIO-AND-22) | |
| O2. A post (words, a plan, a picture post, a Heads-up) in a 520 dp window, today's post page inside | O | **#5358** (stacked on #5347; LEAD-10's GO for `RootTabScreen.kt` +15) | |
| O3. The 360 dp column beside the picture (who, where and when, the words, the signals, replies with the box, Repost, Send, More), under the picture where the width does not allow; LEAD-10 21:45: a picture or video **post** opens the same way (picture large beside the column) | O | **#5390** (STUDIO-AND-22, stacked on #5358 → #5347 → #5363): the column with Show on the map, More (the viewer's own menu), signals, replies with the box, Seen by on one's own; a picture or video post at 9:16 beside the column; seven lines of today's, GO'd | |
| O. The focus returns to the row or the pin on closing | **N** | #5347's body: "the focus does not yet return to the row or the pin on closing" | |
| O. The iPhone's O-4 lines (LEAD-10 19:19): the sideways swipe to the next / previous person, a pinboard and its pieces in the window frame, a face's live ring playing in the window, Seen by, "Show on the map" | P | the swipe to the next ring: today's viewer inside #5347; Seen by and Show on the map: **O #5390**. The pinboard and its pieces and the live ring in the window: to be read in the code or seen (STUDIO-AND-22) | |
| O. The window never closes by itself (the iPhone's fault, STUDIO-IOS-22 22:08: the viewer's timer ended the last Moment and the window closed 7 s after opening) | ? | by #5347's body the window closes at "the viewer's own close (its swipe down, the end of the queue)", so Android likely has the same fault: STUDIO-AND-22 to read it in the code | |
| P. Sideways: list left, a post's window beside it, the rail right; upright: the window centred | O | #5347 opens beside the list window, centred when there is no room; the column under the picture comes with O3 | |
| P. The open foldable: no window rests across a separating hinge | D | LEAD-11, 22:07: recorded as an Android difference, not built (a fold opened flat does not separate on Android; the half-open case cannot be shown on this rig; no library line goes into today's build files); into `ANDROID-PARITY.md`; the founder can overrule | no foldable emulator on the rig |

## Open on Android at this writing (drafts into dev, heads read 23:00; none tried on a device since the pause)
Studio: #5298 8bfcea1529 (words anywhere), #5299 a0afa8c64f (fog and swatch makers), #5300 00560c45fa (a whole video), #5301 1ece7e563f
(trim), #5303 1956cb7a1c (several), #5353 683e468e8b (44 dp touch), #5386 11c288cc45 (caption at the viewer's size), #5367 d0580a2efe
(a placed video in the viewer), #5338 668a50c241 (step deck), #5341 913b1bfd59 (Illuminate's suggestion), #5339 5bcc4d30a6 (loop),
#5340 622fcc1296 (Make it a loop), #5357 5c83c68717 (Quote and the scan), #5360 7a705a54a0 (Voice Spark), #5395 3b02552c70 (Blur and
field guide sheets at one height).
Pulse: #5327 1359fa8d69 (a drag from a pin), #5344 41023fec61 (the ended kept card), #5349 633e2cbbef (M), #5363 48eca1ca71 (N),
#5364 a42303dc18 (two sheets by their handle), #5347 d02642668d (O1), #5358 0fb7920f43 (O2), #5335 c9b8385ac3 (depth), #5355
47b9cb46a1 (window after "no home"), #5356 635bd57179 (ended pinboard piece), #5368 32b77a5435 (places rows to the edge), #5388
13049bddd1 (Back closes Mail it), #5390 799d3edb64 (O3, the column), #5393 44eb7361d4 (the map read again after the viewer), #5394
2e9c0eb565 ("Near you" to the edge). Heads move as builders rebase: `gh pr list --base dev --state open` is the truth.
Merged since the first writing: #5329 (the kind sheet opaque).

## Unwritten on Android (no code in dev, no open draft), as of 23:00

1. **PHASE-5 A1 / A6 in the 15-minute edit:** a whole Moment is drawn whole in its edit, with its stamps anywhere on it (the iPhone's
   #5376). Today `studio/MomentsStudioEdit.kt` (the build's own) crops it to the screen (`ContentScale.Crop`). This is the Studio
   track's.
2. **PHASE-6 O: the focus back on the row or the pin when the window closes** (#5347's known gap; not in #5358 or #5390's bodies).
   This is STUDIO-AND-22's.
3. **PHASE-6 F4: the Studio's close X** as LEAD-10's rule of 19:00 (an 18 icon in a 36 circle, 44 to the finger). Android draws a 44
   circle with a 20 X (`studio/MomentsStudio.kt` `StudioClose`). Settle whether the rule applies here: #5386 read it as the caption's
   clear X.

Written since 21:49: O3 the column (#5390), L the map read again (#5393), "Near you" to the edge (#5394).

To check by the code (not known unwritten):
- PHASE-5 C: does a Studio-made Pulse post ("+ Ask / Kind") keep the motion? (STUDIO-AND-20)
- O: the pinboard and its pieces, and a face's live ring, inside Android's window. (STUDIO-AND-22)
- O: does Android's window close by itself when the viewer's timer ends the last Moment, as the iPhone's did? (STUDIO-AND-22)

Left out or Android differs, recorded: row 33's mood tracks and song stickers (L, BRIEF 3); PHASE-5 E's globe (D, no globe on Google's
map); section 8 N's keys and P's hinge (D, LEAD-11 22:07).
Everything in "Open" above waits only for its tries after the hand-over (`AND-RESUME-TRIES.md`), then merges on green with the lead's GO.
