# Pulse, reinvented: Android against the iPhone (the iPhone is the reference)

Written by LEAD-11 on 2026-11-29, about 01:40 Pacific. The row-by-row map is `status/AND-ROWCHECK.md` (every row of `DESIGN.md` section 6,
PHASE-5, PHASE-6 A to L and section 8 M to P, with the iPhone's line beside Android's). This file is the short list of where Android
differs from the iPhone today: first what is to be built, then what is recorded as a difference and stays. The iPhone's side is in
`status/IOS-ROWCHECK.md`, `status/IOS-SHAPES.md`, `status/IOS-O-ACTIONS.md` and its merged pull requests.

## A. On the iPhone and in dev; on Android an open draft, not tried (the 31 drafts: `ANDROID-HANDOFF.md` section 4)

| The iPhone (merged) | Android (draft) |
| --- | --- |
| Words anywhere on the canvas; a whole video and trim; several picked; a placed video; the caption at the viewer's size; every Studio item over 44 pt | #5298, #5300, #5301, #5303, #5367, #5386, #5353 |
| Loop and "Make it a loop" | #5339, #5340 |
| Step decks; Illuminate's suggestion; Voice Spark; Quote | #5338, #5341, #5360, #5357 |
| Depth windows; an ended pinboard piece and an ended kept Moment as a kept card | #5335, #5356, #5344 |
| Section 8 M (the list window moved by its header), N (the edges), O (a Moment and a post in a floating window; the column; a picture post beside it; the window rests and the timer stays with one person) | #5349, #5363, #5347, #5358, #5390 |
| The map read again when the viewer closes (#5326); the map back after Explore; a flown-to pin in the clear | #5393, #5404 |
| Sheets that move only by their handle (section G) | #5364, #5395, #5388 |

## B. On the iPhone and in dev; on Android not written (work for the next owner: `ANDROID-HANDOFF.md` section 6)

| The iPhone | Its pull request | Android |
| --- | --- | --- |
| The 15-minute edit shows a whole Moment whole | #5376 | crops it (`studio/MomentsStudioEdit.kt`) |
| At full height a row's first tap opens it | (checked on the iPhone) | lights a hidden pin first (`ReinventedPulseScreen.kt`, in dev) |
| A pinboard and a post's ringed face play in the window | #5391 | not written |
| "Show on the map" from a Moment in the window | #5407 | not written |
| Repost and Send in a post's window | NOT built on the iPhone either (decided 2026-11-29; left out at the pause) | check #5358; not written if missing |
| The list keeps its place while the keyboard is up; a tapped row stays in view; the pin lands in the part the list follows | #5406, #5401, #5409 | not written (but #5404's part) |
| Close circle back to Around me brings the map home | the web's #5416; check the iPhone | read the code |
| The focus back on the row or pin when a window closes | (the iPhone's and the web's windows do) | #5347's known gap |
| Guess the spot at one height | (the iPhone's sheets) | two heights (#5364, `MomentsGuessSpots.kt`) |
| The gesture walk (PHASE-6 G) on every shape | `status/IOS-SHAPES.md` | owed for everything since 2026-11-28 16:20 |

## C. Recorded differences: Android differs on purpose (each decided by a lead for the founder; the founder can overrule)

| The iPhone | Android | Why |
| --- | --- | --- |
| The globe on the new Pulse map | none | Google's map on Android has no globe; no second map engine (PHASE-5 E) |
| Nothing rests across the Duo's hinge (section 8 P) | not built | a fold opened flat does not separate on Android; the half-open case cannot be shown on this rig; it would need two library lines in today's build files (LEAD-11, 2026-11-28 22:07) |
| ⌘L and ⌘F with a keyboard (section 8 N) | not built | the tab, the rail's button and the edge swipes do the job (LEAD-11, 22:07) |
| The subject lift (words behind the subject, cutouts) | in the Studio, with a stand-in on the debug emulator | the real model is Google's on-device one: it needs a Play Store image or a phone |
| "Your day" | by the picker | Android has no equal of the iPhone's photo access for the day |
| The widget | shows a name and picture only where today's Mail opens without asking | the lock screen's rule on Android |
| Back steps a page inside the reach dial | not built | left out on purpose by the Pulse track |
| Blur before posting | Google's on-device text recognition through Play services | a new library, on the phone only (LEAD-7) |
