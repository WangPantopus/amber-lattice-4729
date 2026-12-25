# On Maria's wall

December 23, 2026. The founder asked for personal profiles that show as many things as they can, in a creative and luxurious way, in an app people can rely on. This page is about the part that is new: one row of frames at the front of a person's page, on the web, iPhone and Android. The founder hasn't reviewed it yet.

## What it does

The first tab opens with a wall you walk along sideways.

- **What hangs:** up to six pictures of the person's pieces (pinned ones first), two lines people wrote about them, two certificates, and their rings as a print. A picture keeps its own shape.
- **How it hangs says how we know it.** Seen is in a solid wood frame. Signed is in brass. Said is a print pinned up. The word is always on the label too, so nobody has to learn the frames.
- **The light is the time of day in the person's city:** sun through a window by day, low light at dawn and in the evening, picture lamps at night.
- **A tap opens what it shows:** the piece, the lines, or the record. "All 9 pieces" opens Work.
- **On your own page** the last place is empty. "Hang your first picture" opens Add a piece, and the new picture comes into view when you are back. Someone brand new gets a wall to start.

## Rules it keeps

- **It shows nothing new.** Each frame is something this viewer already gets elsewhere on the page: a piece where it opens for them, a line where Known for shows it, a certificate and the rings where Record shows them. What the person hides comes down.
- **It hangs itself.** No setting, no table, no arranging. Pinning a piece moves it to the front.
- **The light gives nothing away.** Where this viewer doesn't see the person's city, it is plain day.
- **Names follow the page.** On a page opened by a link, a letter says "Someone who hired Maria" unless its writer lets their name show there.
- **Never an empty wall for a visitor.** With only the rings to show there is no wall, since the header has them. A picture that doesn't load takes its frame down with it.
- **Reviews don't hang.** The person doesn't choose them, and a row carries no rating.

## How it works

- `backend/services/profilePage/wall.js` hangs it, `wallFor` in `compose.js` hands it what the view may see. It is a block, `wall`, sent only to an app that names `wall` in `X-Pantopus-Profile-Parts`, so released apps get the page as before.
- `PLACES` in `wall.js` is the order and the most of each kind. A new kind of frame needs each app to draw it; an app skips a kind it doesn't know.
- A line on the wall isn't written again under it in Known for. "All 3 lines" has them all, and Ask the record reads the page without the wall, so it still answers from them.
- Web: `Wall.tsx` and `wall.module.css` in `frontend/apps/web/src/components/profile/sources`. iPhone: `ProfileWall.swift`, `ProfileWallFrames.swift` and `WallPalette.swift`. Android: `ProfileWall.kt`, `ProfileWallFrames.kt` and `WallPalette.kt`. The three palettes hold the same values: change them together.
- Everything is drawn in code. There are no image files.
- Each frame is one button with one spoken sentence. People who asked for less motion get a still wall. Text on it grows with the reader's size to about 1.65 times; everything there is on the page's lists too, at any size.

## Left out, for the founder

- Taking one thing off the wall without hiding it from the page, or choosing the order. That would be a setting, and it needs a place to be kept.
- Walking through a person's record month by month.
