# Homepage media (`/home/*`)

Public marketing files for pantopus.com's homepage (`src/app/page.tsx`). Nothing here is private.

## The Retina Earth (homepage redesign)

Made by `scripts/build-retina-earth-tiles.mjs` (`docs/product/homepage-redesign`, Stream 0) from the NASA maps listed
under Sources. Run it again to rebuild every file below; it downloads the sources once into a cache outside the
repository, and ends with the byte budgets (`--check` reads them without building anything).

```
node scripts/build-retina-earth-tiles.mjs [--cache <dir>] [--only tiles,tier0,milkyway,posters]
node scripts/build-retina-earth-tiles.mjs --check
```

Every map is equirectangular: longitude −180° → +180° left to right, latitude +90° → −90° top to bottom (three.js
`SphereGeometry` UVs with the texture's default `flipY`). `tiles/manifest.json` holds the same facts for code: the tile
grid and its UV formula, each map's channels and colour space, the Milky Way's orientation and the posters' camera.

| File | What it is | Budget |
|---|---|---|
| `earth-day-4k.webp` | The Earth by day, 4096×2048. Blue Marble Next Generation, April 2004, with topography and bathymetry, from its 500 m tiles. The sea floor's fine relief is softened under open water (the shelves' and deeps' colours stay); land is untouched. sRGB. | 520 KB |
| `earth-night-4k.webp` | The city lights alone, 4096×2048, sharpened. Black Marble 2016 from its 500 m tiles, with NASA's blue moonlit land, ice and sea under the lights taken out (the night side's land and sea come from the day map in the shader); black elsewhere. sRGB. | 125 KB |
| `earth-normal-4k.webp` | Relief, 4096×2048: tangent-space normals (OpenGL: R east, G north, B up) from GEBCO's land elevation, slopes exaggerated ×9; flat over water. Linear data. | 185 KB |
| `earth-spec-clouds-4k.webp` | Three masks in one picture, 4096×2048. R: where the sun glints (open water from GEBCO's bathymetry, lakes from the Black Marble's water colour and Blue Marble's inland water; less over sea ice). G: MODIS clouds (thin haze cleared, softened to fit). B: land. Linear data. | 410 KB |
| `milkyway-2k.webp` | The Milky Way, 2048×1024, galactic plate carrée (galactic centre in the middle, longitude growing to the left). NASA SVS Deep Star Maps 2020, halved, calmed toward grey and graded to the design's dim band (brightest ≈ 0.16): draw it as it is, without tone mapping. sRGB. | 60 KB |
| | **The five Tier-0 files together** | **1.3 MB** |
| `tiles/day/z1_x{0..7}_y{0..3}.webp` | The day map as 8 × 4 tiles of 2048×2048 (each 45° × 45°), from the same 500 m tiles and sea softening, for 16K sharpness where the camera looks. | 450 KB mean, 900 KB each |
| `tiles/night/z1_x{0..7}_y{0..3}.webp` | The city lights as the same tiles. | 200 KB mean, 450 KB each |
| `tiles/manifest.json` | The grid, the gutter's UV formula, channel layouts, the Milky Way's orientation and the posters' camera. | |
| `earth-hero-poster.avif`, `.webp` | The hero's first paint, 2400×1600 (a 1200×800 view at 2×): the night Earth over North America with the Milky Way, drawn ray by ray from the maps above with the prototype's camera. | 65 KB, 95 KB |
| `earth-close-poster.avif`, `.webp` | The closing section's dawn Earth (Europe and Africa), the same way. | 90 KB, 140 KB |

**Tiles.** Tile `x` starts at 180° W, `y` at 90° N. Each holds a 1-pixel copy of its neighbours around its own
2046×2046 patch (wrapped across the date line, the edge row repeated at the poles), so a patch-local `p` in [0, 1]
samples the tile at `(1 + p·2046) / 2048` with `ClampToEdgeWrapping`, and two patches filter to the same values along
their shared edge: no seam. The planet is 16368×8184 texels in all.

**Posters.** The camera is the prototype's (`prototype/index.html`): vertical field of view 31°, the Earth's centre at
76 % across and 52 % down the frame, its radius 58.9 % of the frame's height (hero; 58.3 % at the close). Drawn at the
viewport's height, a poster's Earth matches the 3D Earth's size at any width; move it so that point lands where the 3D
view centres the Earth. The shading is the contract's (ACES Filmic, exposure 1.12, sRGB out, atmosphere shell 1.06),
with its constants at the top of the script, so the posters can be drawn again if the WebGL shader settles elsewhere.

### Sources

All are NASA works, which are not subject to copyright in the United States
([NASA media usage guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/)); NASA asks for credit, and
the page gives it in its footer ("Earth imagery: NASA"). The script downloads them from `assets.science.nasa.gov`.

| Map | Files | Credit |
|---|---|---|
| Black Marble 2016, 500 m, colour (the Earth at night) | `esd/eo/images/imagerecords/144000/144898/BlackMarble_2016_{A1…D2}.jpg`, eight 21600×21600 tiles | NASA Earth Observatory, Suomi NPP VIIRS data |
| Blue Marble Next Generation, April 2004, topography and bathymetry, 500 m | `esd/eo/images/bmng/bmng-topography-bathymetry/april/world.topo.bathy.200404.3x21600x21600.{A1…D2}.jpg` | NASA Earth Observatory (Reto Stöckli) |
| Topography (land elevation) | `esd/eo/images/bmng/topography/gebco_08_rev_elev_21600x10800.jpg` | NASA Earth Observatory, from GEBCO data (General Bathymetric Chart of the Oceans) |
| Bathymetry (ocean depth), used here only for where the sea is | `esd/eo/images/bmng/bathymetry/gebco_08_rev_bath_21600x10800.jpg` | NASA Earth Observatory, from GEBCO data |
| Blue Marble clouds (MODIS), 2048×1024, the largest NASA still serves | `esd/eo/content-feature/bluemarble/images/cloud_combined_2048.jpg` | NASA Goddard Space Flight Center (Reto Stöckli), Terra MODIS data |
| Deep Star Maps 2020, the Milky Way in galactic coordinates, 4096×2048 HDR | `cds/svs/a000000/a004800/a004851/milkyway_2020_4k_gal.exr` | NASA Goddard Space Flight Center Scientific Visualization Studio (Ernie Wright), from the Gaia DR2 (ESA/Gaia/DPAC), Hipparcos-2 and Tycho-2 catalogues |

## The current page's media

| File | What it is | Source |
|---|---|---|
| `earth-night.jpg` | The Earth at night, 4096×2048, equirectangular | NASA Black Marble, as shipped in the `three-globe` npm package's examples (`three-globe@2.31.0/example/img/earth-night.jpg`) |
| `earth-day.jpg` | The Earth by day, 4096×2048, equirectangular | NASA Blue Marble, from the same package (`three-globe@2.31.0/example/img/earth-blue-marble.jpg`) |
| `earth-night-8k.jpg` | The Earth at night, 8192×4096: the second, sharper tier, loaded on wide screens after the first | `earth-night.jpg` enlarged (its colours, relief and glow unchanged), with the city lights of NASA's Black Marble 2016 (`BlackMarble_2016_3km.jpg`, NASA Earth Observatory, assets.science.nasa.gov) laid over it in the same light colour, and the land's fine relief from NASA's Blue Marble Next Generation, April 2004 (`world.topo.bathy.200404.3x21600x10800.jpg`) as a brightness ratio |
| `earth-day-8k.jpg` | The Earth by day, 8192×4096: the second tier | NASA Blue Marble Next Generation with topography and bathymetry, April 2004 (`world.topo.bathy.200404.3x21600x10800.jpg`, NASA Earth Observatory), reduced to 8192 and tone-matched channel by channel to `earth-day.jpg` |
| `og-earth.jpg` | The share card's background (`/api/og/home`), 1200×630 | A still of this page's own sky at the hero, words hidden: captured at 2400×1260 from the page after both Earth tiers had faded in, then reduced |
| `clip-place.mp4`, `poster-place.jpg` | Place tab, 0–10 s of the film | Pantopus launch film (`Pantopus-launch-v2-16x9.mp4`), cut with `crop=1020:1080:850:0,scale=816:864`, no sound |
| `clip-today.mp4`, `poster-today.jpg` | Today tab, 18.75–23.75 s | the same film and cut |
| `clip-mail.mp4`, `poster-mail.jpg` | Mail tab, 23.75–33.75 s | the same film and cut |
| `clip-plans.mp4`, `poster-plans.jpg` | Plans tab, 33.75–38.75 s | the same film and cut |
| `clip-pulse.mp4`, `poster-pulse.jpg` | Pulse tab, 38.75–41.7 s | the same film and cut |
| `clip-moments.mp4`, `poster-moments.jpg` | Moments tab, 43.75–50 s | the same film and cut |
| `film.mp4`, `film-poster.jpg` | The whole launch film with its sound, re-encoded smaller (1920×1080, 70 s) | Pantopus launch film |
| `cards.mp4`, `cards-poster.jpg` | The 33-second Christmas cards ad, 1280×720, no sound (its music is a stand-in) | Pantopus Christmas cards ad (`cards-ad-33s-wide.mp4`) |

The page credits the Earth pictures in its footer ("Earth imagery: NASA").

All videos are H.264 with the index at the front of the file, so they start playing before they finish downloading.
The page loads them with `preload="none"` and starts each one only while it is on screen.
