# Android Pulse row check

The 31 original Android PRs have merged into `dev`. The last original merged at `b3f5d874fe9c`. Each PR records a signed native run with the server switch on and an ordinary comparison with the switch off. These checks used the Android emulator, synthetic accounts and a local backend and database.

The tables cover 51 design requirements, 17 Phase 5 requirements, 14 Phase 6 requirements and 11 wide-window requirements. The follow-up table tracks the later repairs and integrated verification.

## Handoff checkpoint

Staging at `55552f362f28` contains all 31 originals and two follow-up repairs. Twelve follow-up PRs are open drafts. The final integrated gesture walk is pending. The active local verification server uses backend tree `6c238495f03f` and staging uses `695ea1514ce9`.

| PR and revision | Area | Reported defect | Evidence at handoff | Remaining verification |
| --- | --- | --- | --- | --- |
| [#5525](https://github.com/WangPantopus/amber-lattice-4729/pull/5525) · Draft · `530f0796599d` | Windows and account privacy | An account could inherit the previous reader’s Moment signal. Pulse lists, Atlas, the evening film, group actions, the Home offer and postcard widget also hold account-specific state. | Signed candidate passed sign-out during a pending signal, widget clearing, crowd, evening film and list isolation. The delayed Atlas read, account switch and cold launch also passed. The eligible post returned a Home offer, but the dialog did not appear. | Diagnose the missing Home dialog and verify its account and cold-launch boundaries. Finish signed ordinary controls and media at both widths. |
| [#5530](https://github.com/WangPantopus/amber-lattice-4729/pull/5530) · Draft · `e36300775aab` | Windows and account privacy | Dismissing a tablet window could lose keyboard focus on its opening row or map pin. | Six dismissal gestures restored the same scrolled row on the signed upright rehearsal. The isolated candidate is signed. | Check both tablet orientations, offscreen rows, single and grouped pins, hardware Enter and the ordinary controls and media. |
| [#5533](https://github.com/WangPantopus/amber-lattice-4729/pull/5533) · Draft · `8e05773e1dd1` | Windows and account privacy | The wide detail window lacked working paths for board pieces, author rings, map return and sharing. | The original window passed its replies, signals and Seen by checks. The separate actions candidate is signed. | Open live and ended board pieces, return from an author ring, show the item on the map, and verify Repost, quote, Send and Pass with a second reader. Compare the ordinary viewer. |
| [#5531](https://github.com/WangPantopus/amber-lattice-4729/pull/5531) · Merged · `999d786cf829` | Map and Atlas | Ended Moment links from Magazine and Strands showed no card even when the signed-in reader had kept it. | Merged. Direct link, both originating screens, a denied reader, author profile, live video, switch revocation and ordinary handset and tablet checks passed. | Replay the authorized and denied destinations in the final integrated walk. |
| [#5534](https://github.com/WangPantopus/amber-lattice-4729/pull/5534) · Draft · `b6a5801b2ace` | Map and Atlas | Atlas hid an unnamed Moment result and sent an ordinary readable post to the Field Guide. | The signed rehearsal showed all three results and routed each to its correct destination. The isolated candidate is signed. | Repeat three destinations, Back to search and the ordinary comparison on the published candidate. |
| [#5536](https://github.com/WangPantopus/amber-lattice-4729/pull/5536) · Draft · `10782d18aa1e` | Map and Atlas | Selecting Ask or Spots hid the nearby Eyes on or Relics section and skipped its request. | The missing sections were reproduced. The signed rehearsal restored Relics under Spots. The isolated candidate is signed. | Exercise Ask, Spots, both together and following the map. Record the selected shelf, matching requests and ordinary comparison. |
| [#5542](https://github.com/WangPantopus/amber-lattice-4729/pull/5542) · Draft · `2f657aa1847d` | Map and Atlas | At full height, the first tap on a post after a place search stayed on the list. The second tap opened the post. | Reproduced on the signed final map build after #5404. A single tap worked in the unsearched control. The candidate build was interrupted. | Build and sign the published head. Verify the first tap in both list states, the correct detail and Back, then check the ordinary phone. |
| [#5527](https://github.com/WangPantopus/amber-lattice-4729/pull/5527) · Merged · `572bfcf35990` | Studio and delivery | Changing to a made-up name retained the previous identity’s precise venue and stamp. | Merged. Moment and Kind each passed area-only, a fresh public venue and No location with a cold reader. Both draft revocations and the ordinary composer comparison passed. | Replay on integrated dev. The separate motion-clip source-date finding belongs to #5540. |
| [#5535](https://github.com/WangPantopus/amber-lattice-4729/pull/5535) · Draft · `b6b6118ea7ad` | Studio and delivery | Manual Blur could cover the wrong part of a moved or rotated photo. Stamps covered Done on the phone and closing the sheet with Back discarded the box. | On the published signed head, the author used Back after drawing on one photo and dismissed by the handle on a second photo after moving and rotating it. Both exports and cold reader views kept the intended landmark blurred. The ordinary composer matched on all 19 controls. | Check terminal hosted CI, projected changes and the exact verified SHA before merging. Repeat the gesture on integrated dev. |
| [#5540](https://github.com/WangPantopus/amber-lattice-4729/pull/5540) · Draft · `7a06aba18aa5` | Studio and delivery | An edited still could keep the source motion. Kind could send the unfinished still. A No location companion kept the original recording date and Kind playback under a hold remains unverified. | A second account retrieved a paired still and clip on rehearsal. Two native hold trials showed no moving marker. The source date was observed on the signed location repair. | On Moment and Kind verify untouched, edited, removed and No location cases, both served files and a cold reader’s actual playback. Exercise switch revocation and ordinary posting. |
| [#5541](https://github.com/WangPantopus/amber-lattice-4729/pull/5541) · Draft · `824f36e73510` | Studio and delivery | The 15-minute editor cropped a fitted wide photo and could change its stamp placement. | The existing editor uses crop when it reopens a fitted image. The isolated change is published. | Build and sign the candidate. With a wide chart check both edges, stamp position and scale before and after saving, then cold-open it as a second reader. |
| [#5543](https://github.com/WangPantopus/amber-lattice-4729/pull/5543) · Draft · `8daa1081046e` | Studio and delivery | Guess the Spot opened at two sheet heights instead of one. | The original verified handle and content gestures. The isolated height change is published. | Build and sign the candidate. Compare opening height across entry paths, then test handle, scrolling and Back. |
| [#5544](https://github.com/WangPantopus/amber-lattice-4729/pull/5544) · Draft · `fd18fa23e004` | Studio and delivery | Making a loop could apply the source trim to the replacement clip. Undo could lose the author’s selected range. | The correction distinguishes Studio undo from revoking Studio. The isolated change is published. | Build and sign the candidate. Check trim, loop creation, recreation and undo, then revoke Studio and verify ordinary posting uses the whole source. |
| [#5545](https://github.com/WangPantopus/amber-lattice-4729/pull/5545) · Draft · `4255c82b59cb` | Studio and delivery | The Studio close control drew a 20 dp icon in a 44 dp circle instead of the specified 18 dp icon and 36 dp circle. | The signed rehearsal measured a 35.78 dp circle, an approximately 17.63 dp icon and a 48 × 48 dp touch target. | Build and sign the isolated head, measure the drawing and hit target, tap outside the painted circle and compare ordinary Studio. |

## Design requirements

| Requirement | State on dev | Source | Evidence or device limit |
| --- | --- | --- | --- |
| 1. Full-screen Studio, bottom bar, drawer | In dev | #4938, #5296 | — |
| 2. Fonts, sampled colors, text behind the subject, moving text | In dev | #5075, #5086, #5121, #5186 | subject lift on real photos |
| 3. Draw: highlighter, arrow, eyedropper, eraser | In dev | #5108 | — |
| 4. Cutouts and a cutout drawer | In dev | #5140 | lifting from real photos |
| 5. Stamps as objects you drag | In dev | #5003, #5297, #5353 | — |
| 6. Postmark with wet ink; sunset, miles from home | In dev | #5003 | — |
| 7. Front and back camera, loop, film looks | In dev | #5190, #5119, #5339 | the two cameras together |
| 8. Before and after, photostrip, several photos | In dev | #5177, #5119, #5303, #5338 | — |
| 9. Mention and link | In dev | #5122, #5181 | — |
| 10. Edit for 15 minutes | Partial | #5032 | The 15-minute editor still crops an originally fitted photo. See follow-up 1. |
| 11. Made-up name in the one camera | In dev | #4949, #4896, #5527 | Moment and Kind each passed the area-only, fresh-venue and No location cases after a change to a made-up identity. A separate reader cold-opened every case. |
| 12. Five signals in place of likes | In dev | #5012, #5390 | On the original tablet window, all five choices were available and a choice survived cold launch. A separate test reproduced a previous account’s choice after sign-out. See follow-up 13. |
| 13. Guess the spot and the daily spot | In dev | #5048, #5060, #5070, #5141, #5364 | — |
| 14. One tab, Stream over the live map, five tabs | In dev | #5099, #5249 | — |
| 15. Stream, World, Atlas switch | In dev with updated design | #5249, #5250, #5117 | — |
| 16. Alive right now strip | In dev | #5109 | — |
| 17. Two looks for two lifetimes | In dev | #5099 | — |
| 18. "+ Ask / Kind", "Keep until answered?", "Keep this?" | In dev | #5138, #5131, #5344, #5531 | The map opens the kept card. Direct links to an ended Moment now check the signed-in reader’s access. Authorized cards open and denied cards stay closed. With the server switch off, the ordinary ended link keeps its previous behavior. |
| 19. Reach dial with Explore, and "Today, elsewhere" | In dev | #5099, #5109, #5144, #5315 | — |
| 20. Nearest first, with distance bands | In dev | #5099 | — |
| 21. Time scrubber, back and forward | In dev with updated design | #5251, #5109 | — |
| 22. Peek deck; tap a place to fly there | In dev | #5109, #5155, #5252 | — |
| 23. Public plans in Pulse; "Want to come?" | In dev | #5109, #5132 | — |
| 24. My Atlas starts keeping every Moment | In dev | #5117, #5364 | — |
| 25. Living objects: tappable dots, voice whispers | In dev | #5181, #5293 | a real microphone |
| 26. Field cards and Collect | Partial | #5294, #5295, #5395 | Search missed an unnamed card and opened the field guide for an ordinary post. A stand-in supplied field-card names during local testing. |
| 27. Privacy blur before posting | Partial | #5291, #5395 | Tested with a synthetic checkerboard to measure blur after moving and turning the picture. See follow-up 13. Detection of real faces and text requires a device. |
| 28. Voice Spark, moving text, book and sign scan | In dev | #5186, #5360, #5357, #5361 | A second reader cold-opened the recorded chart and the dragged, attributed quote. Physical microphone, live recognition and camera scanning remain device checks. |
| 29. Guess and reveal, spectrum dial, quote lift | In dev | #5191, #5357 | Two selected lines, their attribution and placement survived a second account’s cold launch. Live recognition remains a device check. |
| 30. Board, "where do you stand" | In dev | #5191 | — |
| 31. Step decks, fog-wipe, swatch slider | In dev | #5191, #5299, #5338 | — |
| 32. Illuminate suggests a playable kind | In dev | #5341 | A second account voted on the suggested poll. Both accounts cold-opened the result. |
| 33. Place sound, voice whisper, noise cleanup, mood tracks, song sticker | Two design omissions | #5268, #5293 | a real microphone and real wind |
| 34. Polls, sliders, question box, countdown | In dev | #5191 | — |
| 35. The assist card, kept as it is | In dev | Design and implementation | untouched by the build |
| 36. Retake and time-stitching | In dev | #5179 | — |
| 37. Convergences and the sky strip | In dev | #5183 | — |
| 38. Crowd freeze and pinboards | In dev | #5207, #5302, #5356 | — |
| 39. Pins on the photo; replies people can see | In dev | #5158, #5145 | — |
| 40. Strands: went because of you, your note helped | In dev | #5156, #5531 | From the actual My Atlas strand, the signed reader opened the permitted kept source after its ordinary detail expired. Back returned to Pulse. |
| 41. Passed on; Eyes on | Partial | #5182 | The filtered Ask shelf and passing a Heads-up are tracked under follow-up 13. |
| 42. Relics and Seal it | Partial | #5208 | The Spots shelf and sealed reader are tracked under follow-up 13. |
| 43. Circles and the weekly magazine | In dev | #5165, #5315, #5531 | The weekly Magazine cover opened its ended card for the authorized reader. Its byline opened the matching author profile. The complete Circles gesture walk is tracked separately in follow-up 12. |
| 44. Tomorrow's mail, Mail it to a Vault, home-screen widget | In dev | #5209, #5220 | Pending dismissal, disconnected delivery, a second open form and recipient readback passed on #5388. Reading delivered postcards used a reversible local delivery-time fixture. Widget isolation is tracked under follow-up 13. |
| 45. "Your day" at 8 pm; "Tonight in <town>" | In dev | #5209, #5210 | the 8 pm notice on a real phone |
| 46. Floating heights, shadows, lanterns, beams, real light | In dev | #4011, #4049, #5193, #5194, #5212 | the compass on a real phone |
| 47. Ask the map, Atlas search, constellations, places you follow | Partial | #5193, #5368, #5394 | Atlas card search and its destinations are tracked under follow-up 13. |
| 48. Yearly poster and the cabinet profile | In dev | #5193 | — |
| 49. Echoes and curiosity twins | In dev | #5193 | — |
| 50. Homes talk to homes; Listen to the town | In dev | #5193, #5355 | — |
| 51. 3D depth windows, text and notes at depth | In dev | #5335 | tilting a real phone |

## Phase 5

| Requirement | State on dev | Source | Evidence or device limit |
| --- | --- | --- | --- |
| A1 the first screen shows it whole on a backdrop of its own colours | In dev | #5217, #5300 | — |
| A2 Fit / Fill, one finger moves, two size and turn, Reset | In dev | #5217, #5297 | The emulator accepted two-finger movement, scaling and rotation. Physical touch remains a device check. |
| A2 a video has trim | In dev | #5301 | — |
| A3 text, draw, stamps and playable items on the same screen | In dev | #4938, #5297 | — |
| A4 one summary line; a tap opens the details | In dev | #5296 | — |
| A5 several picked, each with its own fit | In dev | #5303 | — |
| A6 readers see the approved composition: a photo | In dev | #5217 | — |
| A6 readers see the approved composition: a placed video (CONTRACT 10c) | In dev | #5367 | The second account saw the authored turn, zoom and clipping. Unsupported placement showed the whole video. |
| A1 / A6 in the 15-minute edit: a whole Moment shown whole to its author, stamps anywhere on it | Open | #5376 | See follow-up 1. The iPhone comparison is #5376. |
| A7 switch off: today's composer | In dev | Design and implementation | the Studio only while the switch is on |
| B. Filters | In dev | #5251, #5289, #5363 | — |
| C. Picked in the Studio it keeps its motion | In dev | #5221 | a real motion photo |
| C. Reader: plays once silently, then the photo; a hold replays with sound; still with animations off; a moving-photo mark, never "Live" | In dev | #5221 | sound by ear |
| C. "Make it a loop" on a motion photo | In dev | #5340, #5339 | — |
| C. A Pulse post made in the Studio ("+ Ask / Kind") keeps the motion (the iPhone's #5309) | Open | Design and implementation | See follow-up 11 for paired upload and native playback. |
| D. The maps' look (dark by the device or the night there) | In dev | #5212 | — |
| E. The globe | Android difference | Design and implementation | Google's map on Android has no globe and the app never had one (PHASE-5 E: "Android: not built"; `globe` in the code is only the Explore icon) |

## Phase 6, A–L

| Requirement | State on dev | Source | Evidence or device limit |
| --- | --- | --- | --- |
| A. One map, one sheet, one line on top | In dev | #5249, #5250, #5368, #5394 | — |
| B. The list follows the map | In dev | #5252 | — |
| C. Sizes | Partial | #5320, #5322, #5297, #5293, #5294, #5291, #5353 | — |
| D. Gestures: one owner per touch | Partial | #5288, #5315, #5327 | feel on a real phone |
| E. Big screens | In dev | #5253, #5155 | — |
| F1 to F3. The Studio (fingers at once, anywhere, the details sheet) | In dev | #5217, #5297, #5296 | The emulator accepted simultaneous sizing and turning. |
| F4. Sizes: the caption typed at the viewer's 16 medium | In dev | #5386 | — |
| F4. Sizes: the close X an 18 icon in a 36 circle, 44 to the finger (LEAD-10 19:00) | Partial | Design and implementation | See follow-up 10 for the drawn close control and its separate touch target. |
| G. The gesture walk | Partial | #5329, #5364, #5395, #5388 | See follow-up 12 for the integrated gesture walk. |
| H. Fast, never blank | In dev | #5252 | Transfer speed on a real network remains a device check. |
| I. Text too, and on a video | In dev | #5298, #5300, #5367 | The reader saw the author’s placement on video. |
| J. Measure the top | In dev | Design and implementation | The original measurement was 34.2% of the height and 49.3% of the map area. |
| K. Nothing lost under the Studio's controls | In dev | #5297 | — |
| L. Every pin shows the picture first | In dev | #5307, #5344, #5393, #5347, #5326 | Two taps opened the leading photo. Returning fetched the map once. The next unread photo led immediately and after relaunch. The seen ring was grey and the author found the reader under Seen by. |

## Wide windows, M–P

| Requirement | State on dev | Source | Evidence or device limit |
| --- | --- | --- | --- |
| M. The list a window over the whole map, moved by its header, settling at edges, double tap home, a height handle, kept upright and sideways apart, the list following the uncovered map | In dev | #5349 | The list has separate upright and sideways positions. |
| N. The list in by the left edge, away by a header fling or an outward swipe, a 28 dp count tab; Filters from the right edge or the rail as a 360 dp card | In dev | #5363, #5349 | The list and Filters retain edge gestures. Both edges support Android system Back. |
| N. The keys (⌘L / ⌘F on the iPad, L / F on the web) | Android difference | Design and implementation | The list tab, filter rail and edge gestures provide these actions on Android. |
| O1. A Moment in its own window: 9:16 as tall as fits, today's viewer inside, moved by its top bar, closed five ways, arrow keys, the list live | In dev | #5347 | The original signed head b2c839483ee8 passed 19 tablet and handset cases. |
| O2. A post (words, a plan, a picture post, a Heads-up) in a 520 dp window, today's post page inside | In dev | #5358 | The original signed head bcdbb5854a67 passed 13 tablet, handset and ordinary-comparison cases. |
| O3. The 360 dp column beside the picture (who, where and when, the words, the signals, replies with the box, Repost, Send, More), under the picture where the width does not allow; LEAD-10 21:45: a picture or video **post** opens the same way (picture large beside the column) | Partial | #5390 | The 16-case run covered public and private replies, five signals, Seen by, the map and media posts. See follow-up 4 for the window’s sharing controls. |
| O. The focus returns to the row or the pin on closing | Open | #5347 | See follow-up 3 for returning keyboard focus to an opening row or pin. |
| O. The iPhone's O-4 lines (LEAD-10 19:19): the sideways swipe to the next / previous person, a pinboard and its pieces in the window frame, a face's live ring playing in the window, Seen by, "Show on the map" | Partial | #5347, #5390 | Seen by and map navigation landed in #5390. Follow-up 4 covers the board, ring and return paths. |
| O. The window never closes by itself (the iPhone's fault, STUDIO-IOS-22 22:08: the viewer's timer ended the last Moment and the window closed 7 s after opening) | In dev | #5347 | The final photo and 12-second video rested in the window on the signed #5347 build. |
| P. Sideways: list left, a post's window beside it, the rail right; upright: the window centred | In dev | #5347, #5358, #5390 | Both orientations and the narrow-wide headers were exercised on the original signed windows. |
| P. The open foldable: no window rests across a separating hinge | Android difference | Design and implementation | Half-open separating hinges remain a recorded Android difference. See ANDROID-PARITY.md. |

## Follow-up repairs and native verification

| Follow-up | State | Evidence |
| --- | --- | --- |
| 1. Whole photo in the 15-minute editor | Draft #5541 | The edit fills and crops the previously fitted photo. A wide test chart must retain both edges in its edit. |
| 2. First tap in a full-height phone list | Draft #5542 | On signed ec4b3fe9bd3c, after selecting a place through search, the first tap stayed on the list and the second opened the post. The unsearched list had opened on one tap in the earlier comparison. |
| 3. Focus after closing a wide window | Draft #5530 | On signed preparation, the 800 dp upright window returned focus to the original row for all six dismissal gestures. Enter reopened the same post, including after scrolling the row away. The exact signed repair is e36300775aab. |
| 4. Pinboards, post rings, map and sharing in the wide window | Draft #5533 | Signed head 8e05773e1dd1 includes board pieces, a ringed post author, Show on the map, Repost and Send. The original #5390 column already carried the Moment’s signals, replies, Seen by and More. |
| 5. Keep the list row and selected pin visible | Partial | In #5404, the pin tip landed halfway down the exposed map when a full-height list lowered. The keyboard and list-scroll cases remain. |
| 6. Map position after changing reach | Partial | In #5404, returning from Explore restored the panned Around me map and list. Cold entry opened at home. The Close circle return still needs its integrated check. |
| 7. Guess the spot sheet height | Draft #5543 | The handle and content gestures passed on #5364. The two opening heights need a separate check. |
| 8. Trim before making and removing a loop | Draft #5544 | Verify the selected source range after undo in Studio and full-length ordinary posting after switching Studio off. |
| 9. First Studio Text entry after launch | Recheck on integrated dev | The previously reported five-second stall did not recur on a fresh emulator boot. The first and second fields accepted typing. The longest native frames were 167 ms and 102 ms. |
| 10. Studio close control | Draft #5545 | The signed preparation drew a 35.78 dp circle. Android exposed a 48 × 48 dp touch target, and a tap outside the painted circle closed Studio. |
| 11. Motion in a Studio Kind post | Draft #5540 | A separate reader retrieved the paired still and clip. The exact repair must also clear the original recording date when No location is selected and show motion in the native viewer. |
| 12. Integrated gesture walk | Open | Repeat the post, map, Atlas, Studio, viewer and delivery flows on the same integrated Android and backend trees. Include ordinary phone and tablet screens and the two-account return paths. |
| 13. Privacy and safety review | In review | The separate rows below track sign-out and delayed responses, edited media and identity, sealed content, list reach, kept links, Atlas and nearby filters. |

## Gesture walk

| Screen | Gestures to verify | Most recent native evidence |
| --- | --- | --- |
| Moment viewer | List, pin and strip entry. Tap through pictures, hold, swipe down, use Android Back, open replies and signals, and play a loop and a motion photo. | The original map check opened the leading photo, refreshed on Back, and updated the author’s Seen by list. |
| Post detail | Scroll, react, repost, pass to another account and return with Back. | The signed original opened words, picture, video and motion posts. Its three-photo carousel moved by swipe and arrows. |
| Explore and followed places | Drag the chart sideways and the enclosing list vertically. Follow a place, reopen, unfollow and check the other account. | The two directions and account-specific follow state passed on signed staging. |
| Atlas | Pan, pinch, open the year poster, search and open each result. | The search rehearsal drew all three eligible cards and opened the correct post or Field Guide. |
| Circles | Rename, invite, remove and end. Drag each sheet by its handle and return. | The owner’s rename keyboard, empty invite and cancellation of End and Leave passed on signed staging. |
| Cabinet | Scroll, open a kept piece and the year poster, and return. | The signed staging reader opened the poster, saw its share action and returned to the cabinet. |
| Passing on, Eyes on and Kind | Move each sheet by its handle. Dismiss each with Back. | The filtered Ask shelf and native Heads-up pass have separate privacy and access rows. |
| Studio | Exercise drawing, resize, cutouts, camera and film controls, paired photos, mentions, Illuminate, sound, blur, Play, moving words, Guess the spot, details, tray and Loop. Pinch and rotate with two fingers. | The originals record emulator tool checks. Physical capture, recognition and subject lifting remain device checks. |
| Wide layouts | Use upright and sideways tablet, Studio, viewer, and the narrow 700 dp window. Restore keyboard focus to the opening control. | The original windows exercised both orientations. Signed focus preparation restored the scrolled-away upright row. |
| Ordinary navigation | Open the corresponding ordinary screens with the server switch off. Check the handset and wide layouts. | The original PRs contain their signed switch-off comparisons. |

## Privacy and access checks

| Surface | Verification | Observed behavior |
| --- | --- | --- |
| I-C2 · blur on a turned or moved photo | Draft #5535, signed head b6b6118ea7ad | On the signed candidate the author drew before placement with Back and after placement with handle dismissal. Both exported JPEGs and cold connected-reader views protected the selected landmark. The reader’s protected/control contrast was approximately 9/84. The ordinary composer matched all 19 controls. |
| I-C4 · made-up identity and place | In dev · #5527 | The signed Moment and Kind checks covered area-only, a freshly chosen public venue and No location with a second reader. Switching to a made-up identity cleared the old venue and stamp. Revoking Studio in either composer preserved the text and created no item. With the switch off, the 19 ordinary composer controls and the place-preview answers matched signed staging. |
| I-H2 · posting without location | Motion repair in draft #5540 | On signed #5527, choosing No location cleared a previously selected place stamp and all location fields. The served still omitted the four source tags checked. The reader’s paired MP4 had no GPS or device tags but retained the synthetic recording date. The motion repair needs the same author and reader check. |
| I-C10 · state after sign-out | Repair in #5525 | On signed head 530f0796599d, one reader opened a scene from three phones. A reader who muted one contributor opened the same photo in the same process and after relaunch. Only the first reader had the scene. During a pending signal write, sign-out cancelled the request. The second reader saw its own choice before and after cold launch, and the first reader recovered its prior choice. Sign-out during a Mail read cleared the placed widget and its cached image. The next account’s empty widget opened its own Mail and stayed empty after relaunch. With a real evening-film response held, the second reader saw its own film result before release, after release and on cold launch. The delayed list read was cancelled at account change, and the second account retained its own rows after relaunch. The two Atlas accounts also kept their own rows across a held read, account change and relaunch. The eligible create returned a Home offer, but the expected dialog was missing. |
| I-C12 · reach and circle isolation | Signed staging | With a real second page pending, the reader changed reach. Every new first page omitted the prior cursor. Six native samples showed only rows from the selected response. |
| I-C11 · nearby Ask and Spots shelves | Draft #5536, signed rehearsal | The selected filters fetched their rows on staging while both nearby shelves were absent. The signed repair rehearsal displayed the Relics shelf for Spots. |
| X-H1 · opening an ended kept Moment | In dev · #5531 | The ended link, weekly Magazine cover and Strands row opened the authorized kept card. A separate denial kept the reader on the underlying screen. The byline opened the matching author and Back returned to Pulse. Turning the switch off cancelled a held authorized answer. The ordinary ended link, phone and tablet controls, and full-screen media matched signed staging. |
| X-H3 · Atlas card names and destinations | Draft #5534, signed rehearsal | The three returned cards were visible, including the unnamed Moment. The open ordinary post opened its detail. The other two opened the reader’s Field Guide. Back returned to search each time. |
| X-H2 · passing a Heads-up | Local backend verified | The receiving account read the new post with a quotation of the original alert and the matching original ID. The Android sender and reader walk remains open. |
| Sealed Moment · author and reader | Signed native check | The author cold-opened the chart, its caption and seal. A second account received the closed seal, redacted attachments and disabled replies. The reader returned to Pulse. |
| Place-preview stamp consent | Signed native check | The ordinary composer omitted stamp consent. The enabled Studio preview returned ordinary fields, then the tray explicitly requested stamps and received them. |

## Original PRs

The head is the signed revision tested on the emulator. The merge is the GitHub commit included in dev. Each PR links to its recorded switch-on and switch-off results.

| Original | Tested head | Merge |
| --- | --- | --- |
| [S1 · #5298](https://github.com/WangPantopus/amber-lattice-4729/pull/5298) | `128329e39ba0` | `151b02218c5c` |
| [S2 · #5299](https://github.com/WangPantopus/amber-lattice-4729/pull/5299) | `19bfec866a73` | `3413e3c0f6d1` |
| [S3 · #5300](https://github.com/WangPantopus/amber-lattice-4729/pull/5300) | `e761b3f65db2` | `acdfb0f81bfb` |
| [S4 · #5301](https://github.com/WangPantopus/amber-lattice-4729/pull/5301) | `da73d16a62c2` | `7dafceb81844` |
| [S5 · #5303](https://github.com/WangPantopus/amber-lattice-4729/pull/5303) | `a44205aabb24` | `a294363823fa` |
| [S6 · #5353](https://github.com/WangPantopus/amber-lattice-4729/pull/5353) | `a283d5198883` | `50fd0d657ccd` |
| [S7 · #5386](https://github.com/WangPantopus/amber-lattice-4729/pull/5386) | `4ca5e0b749d5` | `47f14a19c8cb` |
| [S8 · #5367](https://github.com/WangPantopus/amber-lattice-4729/pull/5367) | `698c98408b3f` | `9ef5015aef07` |
| [S9 · #5338](https://github.com/WangPantopus/amber-lattice-4729/pull/5338) | `1b071341ddc6` | `4d43eafeb8ff` |
| [S10 · #5341](https://github.com/WangPantopus/amber-lattice-4729/pull/5341) | `6a15f1f6f95e` | `0719e134c76e` |
| [S11 · #5357](https://github.com/WangPantopus/amber-lattice-4729/pull/5357) | `5b9f13d9283d` | `6a6097cda16d` |
| [S12 · #5360](https://github.com/WangPantopus/amber-lattice-4729/pull/5360) | `a17ab7774cae` | `025b962c634f` |
| [P1 · #5327](https://github.com/WangPantopus/amber-lattice-4729/pull/5327) | `f617b48973b8` | `39f142ec4850` |
| [P2 · #5335](https://github.com/WangPantopus/amber-lattice-4729/pull/5335) | `52c368da0e11` | `d9115ebfabe1` |
| [P3 · #5339](https://github.com/WangPantopus/amber-lattice-4729/pull/5339) | `2fe622bda4b9` | `3060c1cd29da` |
| [P4 · #5340](https://github.com/WangPantopus/amber-lattice-4729/pull/5340) | `6c637d9351f5` | `84fd004b3602` |
| [P5 · #5344](https://github.com/WangPantopus/amber-lattice-4729/pull/5344) | `770b8e6e35a4` | `6fa35932589a` |
| [P6 · #5355](https://github.com/WangPantopus/amber-lattice-4729/pull/5355) | `47b9cb46a1ba` | `df2a07b186c5` |
| [P7 · #5356](https://github.com/WangPantopus/amber-lattice-4729/pull/5356) | `57c766138445` | `acfaa23d63a7` |
| [P8 · #5364](https://github.com/WangPantopus/amber-lattice-4729/pull/5364) | `9984b91d7faa` | `2221c46508b7` |
| [P9 · #5368](https://github.com/WangPantopus/amber-lattice-4729/pull/5368) | `32b77a543540` | `9d70aeab9ca4` |
| [P9a · #5394](https://github.com/WangPantopus/amber-lattice-4729/pull/5394) | `7ef69e803610` | `b0dd38d289d2` |
| [P9b · #5395](https://github.com/WangPantopus/amber-lattice-4729/pull/5395) | `31a76af68659` | `60fda7865107` |
| [P10 · #5349](https://github.com/WangPantopus/amber-lattice-4729/pull/5349) | `7dfb4dabd40d` | `e7af9914380d` |
| [P11 · #5363](https://github.com/WangPantopus/amber-lattice-4729/pull/5363) | `6fcdbd90049c` | `35d0adfc8bc4` |
| [P12 · #5347](https://github.com/WangPantopus/amber-lattice-4729/pull/5347) | `b2c839483ee8` | `3b86d156b205` |
| [P13 · #5358](https://github.com/WangPantopus/amber-lattice-4729/pull/5358) | `bcdbb5854a67` | `ba9241808fd8` |
| [P14 · #5390](https://github.com/WangPantopus/amber-lattice-4729/pull/5390) | `e63d80a4f543` | `db6753d382e5` |
| [P15 · #5393](https://github.com/WangPantopus/amber-lattice-4729/pull/5393) | `44917d345635` | `70d94d238562` |
| [P16 · #5388](https://github.com/WangPantopus/amber-lattice-4729/pull/5388) | `5dbfdf97868d` | `31f68202043d` |
| [P17 · #5404](https://github.com/WangPantopus/amber-lattice-4729/pull/5404) | `ec4b3fe9bd3c` | `b3f5d874fe9c` |

## Recorded platform differences and device limits

Android uses the Google map without a globe. The wide list tab, filter rail and edge gestures cover the keyboard actions offered by iPad and web. Half-open hinge handling and stepping back through pages of the reach dial remain recorded differences. Mood tracks and song stickers were omitted by design. Your day opens by the picker. The postcard widget follows Mail’s lock-screen privacy rule. [Android parity decisions](ANDROID-PARITY.md)

The emulator exercised signed phone and tablet layouts, including two-finger input. A physical handset, simultaneous camera capture, real motion-photo capture and sound, microphone and speech recognition, real on-device subject lift and text detection, a separating foldable hinge, and hosted signed-in behavior remain outside those observations.
