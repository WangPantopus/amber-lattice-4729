# House cards

A design tool for Today's weather card: it draws a building in 3D from a list of its parts, then shows it live in any of
ten kinds of weather. **No app uses it.** It runs on a Mac with Metal ray tracing, Xcode's Swift, python3 with numpy and
Pillow, and (for pictures) Chrome and the web app's Playwright.

## How it works

1. **Read.** One photo of a home becomes a parts list ([FORMAT.md](FORMAT.md)): blocks, roofs, windows, materials. A fresh
   Claude session does this with the fixed words in [trial/READ.md](trial/READ.md).
2. **Render once.** `src/build.swift` turns the list into a scene and `src/trace.metal` traces it, one picture per kind of
   light (sky, indoors, outside lamps, sun or moon) plus the shape. `src/pack.py` cleans and packs them: 0.2 to 0.6 MB a home.
3. **Draw live.** `page/scene.js` mixes the light for the hour and adds cloud, rain, snow, fog, lightning, stars and leaves at
   their true distances. The weathers are in `page/weather.json`. Snow, wet ground and the sun's direction are part of the
   render, so a home needs its own render for each of those.

## Use it

```bash
./render.sh homes/farmhouse.json sunset 200 field
```

```bash
./gallery.sh
```

`gallery.sh` draws the six test buildings and puts a picture of each in `build/shots/`. If the web app's packages aren't
installed in this checkout, set `PLAYWRIGHT` to the folder of an installed `@playwright/test`.

## What was tested (December 27, 2026)

Six buildings picked by chance from freely licensed photos ([gallery.json](gallery.json) has the credits), read with no
marking by hand. A separate reviewer found three recognizable at a glance, three partly, none wrong. Without a photo, records
and an aerial picture give the shape and roof but not the street side, so such a card must not be called the person's own home.

Not tested: phones, the cost per home, and ordinary people's photos. [trial/PLAN.md](trial/PLAN.md) is the plan for the last.

Pictures we may not build from: Google Street View (its terms bar saving the pictures and making 3D models or facts from
them) and listing photos (often owned by the photographer).

## Privacy

This repository is public. Never commit a person's photo, parts list, card or address. `trial/.gitignore` and `build/` keep
them out; the lists in `homes/` are only of the six openly licensed photos.

## Earlier versions

`earlier/` keeps the steps that led here, for reference: the first example (one invented house), a two-story builder fed by
county records, and a first builder from parts. They are not maintained, and the home files they read are private and not here.
