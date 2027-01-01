#!/usr/bin/env node
// ============================================================
// The homepage's Retina Earth pictures (docs/product/homepage-redesign, Stream 0), made from NASA's public-domain
// maps and written to frontend/apps/web/public/home/:
//
//   earth-day-4k.webp            4096 × 2048  Blue Marble Next Generation, April 2004, topography + bathymetry (500 m)
//   earth-night-4k.webp          4096 × 2048  Black Marble 2016 (500 m): the city lights alone, sharpened
//   earth-normal-4k.webp         4096 × 2048  tangent-space relief from GEBCO elevation (R east, G north, B up)
//   earth-spec-clouds-4k.webp    4096 × 2048  R ocean glint mask, G MODIS clouds, B land
//   milkyway-2k.webp             2048 × 1024  NASA SVS Deep Star Maps 2020, the Milky Way in galactic coordinates
//   tiles/{day,night}/z1_x{0..7}_y{0..3}.webp   8 × 4 tiles of 2048 × 2048, each 45° × 45° plus a 1-px gutter
//   tiles/manifest.json          the grid, the gutter's UV formula, channel layouts and the posters' camera
//   earth-hero-poster.{avif,webp}, earth-close-poster.{avif,webp}   2400 × 1600 first-paint stills (night, dawn)
//   og-earth.jpg                 1200 × 630   the share cards' background: the same night Earth, framed whole
//
// Every map is equirectangular: longitude −180° → +180° left to right, latitude +90° → −90° top to bottom, the layout
// three.js SphereGeometry reads with a texture's default flipY. The posters are drawn here, ray by ray, with the
// prototype's camera (docs/product/homepage-redesign/prototype/index.html) and the contract's colour pipeline
// (ACES Filmic, exposure 1.12, sRGB out), so the WebGL Earth can take over from them in place.
//
//   node scripts/build-retina-earth-tiles.mjs [--cache <dir>] [--out <dir>] [--only tiles,tier0,milkyway,posters,share]
//   node scripts/build-retina-earth-tiles.mjs --check      # byte budgets of what is in public/home, nothing built
//
// The NASA sources (about 720 MB) are downloaded once into --cache (default ~/.cache/pantopus-retina-earth, or
// $RETINA_EARTH_CACHE) and never committed. A full run takes about two minutes and 3 GB of memory. It ends with the
// byte budgets and exits 1 if any is exceeded. sharp comes with Next, so this runs after the web's install.
// ============================================================

import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'frontend/apps/web');
const webRequire = createRequire(join(WEB, 'package.json'));
// sharp comes with Next (its image optimisation), so it is found from there, as in the web's own picture scripts.
const sharp = createRequire(webRequire.resolve('next/package.json'))('sharp');
sharp.cache({ memory: 256 });

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const CACHE = resolve(option('cache', process.env.RETINA_EARTH_CACHE || join(homedir(), '.cache', 'pantopus-retina-earth')));
const OUT = resolve(option('out', join(WEB, 'public/home')));
const STEPS = new Set(option('only', 'tiles,tier0,milkyway,posters,share').split(','));
const CHECK_ONLY = args.includes('--check');

// ── Sources (public domain, NASA; see public/home/README.md) ───────────────────────────────────────────────────────

const NASA = 'https://assets.science.nasa.gov/content/dam/science';
/** NASA's 500 m maps come as eight 21600 × 21600 tiles: A–D are 90° columns from 180° W, 1 is north and 2 south. */
const QUADS = ['A1', 'B1', 'C1', 'D1', 'A2', 'B2', 'C2', 'D2'];
const perQuad = (url) => Object.fromEntries(QUADS.map((q) => [q, url(q)]));
const SOURCES = {
  day: perQuad((q) => `${NASA}/esd/eo/images/bmng/bmng-topography-bathymetry/april/world.topo.bathy.200404.3x21600x21600.${q}.jpg`),
  night: perQuad((q) => `${NASA}/esd/eo/images/imagerecords/144000/144898/BlackMarble_2016_${q}.jpg`),
  elevation: `${NASA}/esd/eo/images/bmng/topography/gebco_08_rev_elev_21600x10800.jpg`,
  bathymetry: `${NASA}/esd/eo/images/bmng/bathymetry/gebco_08_rev_bath_21600x10800.jpg`,
  clouds: `${NASA}/esd/eo/content-feature/bluemarble/images/cloud_combined_2048.jpg`,
  milkyway: `${NASA}/cds/svs/a000000/a004800/a004851/milkyway_2020_4k_gal.exr`,
};
const cached = (url) => join(CACHE, basename(new URL(url).pathname));

// ── Sizes, budgets and the look (one place, so a re-run can be tuned) ──────────────────────────────────────────────

const KB = 1000;
const TIER0 = { width: 4096, height: 2048 };
const GRID = { columns: 8, rows: 4, tile: 2048, gutter: 1 };
const INNER = GRID.tile - 2 * GRID.gutter; // 2046 texels of each tile cover its 45° × 45°
const MOSAIC = { width: GRID.columns * INNER, height: GRID.rows * INNER }; // 16368 × 8184
const POSTER = { width: 2400, height: 1600, pixelRatio: 2 };
/** The share cards' picture, drawn at twice its size (1200 × 630) and halved. */
const SHARE = { width: 2400, height: 1260, pixelRatio: 2 };

/** Bytes; the four Tier-0 maps and the Milky Way together stay within 1.3 MB (CONTRACT.md 3.1). */
const BUDGETS = {
  'earth-day-4k.webp': 520 * KB,
  'earth-night-4k.webp': 125 * KB,
  'earth-normal-4k.webp': 185 * KB,
  'earth-spec-clouds-4k.webp': 410 * KB,
  'milkyway-2k.webp': 60 * KB,
  'earth-hero-poster.avif': 65 * KB,
  'earth-hero-poster.webp': 95 * KB,
  // The dawn still sits below the fold (not the page's first paint), so it may carry more of the sunlit detail.
  'earth-close-poster.avif': 90 * KB,
  'earth-close-poster.webp': 140 * KB,
  'og-earth.jpg': 130 * KB,
};
const TIER0_TOTAL = 1300 * KB;
const TIER0_FILES = ['earth-day-4k.webp', 'earth-night-4k.webp', 'earth-normal-4k.webp', 'earth-spec-clouds-4k.webp', 'milkyway-2k.webp'];
/** A Tier-1 tile, and the four a visitor's view loads (about 1.8 MB of day tiles in the design). */
const TILE_BUDGET = { day: { each: 900 * KB, mean: 450 * KB }, night: { each: 450 * KB, mean: 200 * KB } };
const TILE_QUALITY = { day: 86, night: 86 };

/** City lights in the Black Marble are warm white; NASA's moonlit land, ice and sea under them are blue. */
const LIGHTS = { from: 0.03, to: 0.45 };
/** GEBCO elevation is 8-bit, about 34.7 m a step (Everest near the top); RELIEF exaggerates slopes for a globe. */
const ELEVATION_M_PER_STEP = 8848 / 255;
const RELIEF = 9;
/**
 * Blue Marble's sea-floor relief is softened under open water (σ in 4096-wide pixels, scaled with the map), the same
 * at every size so the tiles never sharpen the sea when they swap in. The colours of shelves and deeps stay; the
 * fine texture, which no one sees from orbit and which costs most of the bytes, goes. Land is untouched.
 */
const SEA_SMOOTH_4K = 2;
/** MODIS clouds: thin haze below `from` cleared, thick cloud full; softened by `blur` px at 4096 to fit the budget. */
const CLOUDS = { from: 0.25, to: 0.95, blur: 2 };

/** The prototype's camera (vertical field of view, distance, where the Earth's centre sits on the frame). */
const VIEWS = {
  hero: { file: 'earth-hero-poster', fov: 31, distance: 3.22, center: [0.76, 0.52], lon: -102, lat: 35, tilt: 0.85, sunTheta: 142, sunY: 0.26 },
  close: { file: 'earth-close-poster', fov: 31, distance: 3.25, center: [0.76, 0.52], lon: 22, lat: 28, tilt: 0.85, sunTheta: 48, sunY: 0.26 },
};
/**
 * The share cards' view (/api/og/*, the public pages' cards): the hero's night Earth set lower, whole enough that a small
 * thumbnail reads as a planet, with all of the lit United States in frame and dawn on the limb. The hero's scrim, lighter,
 * keeps the left side calm behind the cards' words: stops of its dark ink, left to right.
 */
const SHARE_VIEW = { file: 'og-earth', size: SHARE, fov: 31, distance: 3.05, center: [0.8, 0.7], lon: -78, lat: 34, tilt: 0.85, sunTheta: 134, sunY: 0.3 };
const SHARE_SCRIM = [[0, 0.62], [0.45, 0.46], [0.62, 0.2], [0.8, 0]];
const SHADE = {
  exposure: 1.12,
  ambient: 0.06,
  diffuse: 1.0,
  specPower: 48,
  specGain: 0.3,
  specColor: [1.0, 0.86, 0.66],
  lightsGain: 3.2,
  lightsCore: [0xff, 0xdf, 0xb0], // #ffdfb0
  lightsHalo: [0xf0, 0x9a, 0x38], // #f09a38
  oceanNight: [0.004, 0.008, 0.026],
  landNight: [0.010, 0.013, 0.026],
  moonlight: [0.015, 0.022, 0.045], // albedo × this: the night side's land and sea by moonlight
  twilight: [1.0, 0.42, 0.16],
  twilightGain: 0.012,
  rim: [0.24, 0.56, 1.0],
  rimGain: 0.55,
  cloudDay: [0.92, 0.95, 1.0],
  cloudNight: [0.010, 0.016, 0.034],
  atmosphereRadius: 1.06,
};
/** The page's backdrop (prototype `--space` and its hero glow) and the Milky Way's place in the hero's sky. */
const SKY = {
  space: [0x02, 0x04, 0x0a],
  glow: [0x0a, 0x14, 0x32],
  glowAt: [0.72, 0.48],
  glowRadius: [0.85, 0.75],
  glowStop: 0.68,
  // Where the band crosses the hero's open sky (frame fractions), its slope on screen (degrees, + rises to the
  // right), and how far along the band (radians, toward the upper left) the galactic centre sits.
  bandThrough: [0.2, 0.42],
  bandSlope: -24,
  centreAlong: 0.32,
  milkyPeak: 0.16, // the band's brightest display value (DESIGN.md: about 8–14 % at its peak)
  milkyWhite: 0.37,
  milkyGamma: 0.6,
  milkySaturation: 0.55, // NASA's colours, calmed toward grey so the dust reads as sky, not smoke
};

// ── Small helpers ──────────────────────────────────────────────────────────────────────────────────────────────────

const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
const kb = (bytes) => `${(bytes / KB).toFixed(1)} KB`;
const log = (...parts) => console.log(...parts);

async function pool(items, workers, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: workers }, async () => {
    while (queue.length) await fn(queue.shift());
  }));
}

function write(name, bytes) {
  const path = join(OUT, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  return path;
}

const rawInput = (img) => ({ raw: { width: img.width, height: img.height, channels: img.channels } });
const grey = (buf, width, height) => sharp(buf, { raw: { width, height, channels: 1 } });

/**
 * A pipeline's pixels with exactly `channels` channels. sharp writes sRGB (three channels) by default, even from a
 * one-channel raw input once an operation such as blur has run, so a one-channel read is pinned to b-w and checked.
 */
async function pixels(pipeline, channels) {
  const { data, info } = await (channels === 1 ? pipeline.toColourspace('b-w') : pipeline).raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== channels) throw new Error(`expected ${channels} channels, got ${info.channels}`);
  return data;
}

/** The best quality (highest first) whose file fits `budget`, between `lo` and `hi`. */
async function encodeWithin(name, img, format, budget, { lo = 40, hi = 90, prepare = (s) => s, options = {} } = {}) {
  const encode = (quality) => {
    const s = prepare(sharp(img.data, rawInput(img)));
    return (format === 'avif'
      ? s.avif({ quality, effort: 6, chromaSubsampling: '4:2:0', ...options })
      : s.webp({ quality, effort: 6, smartSubsample: true, ...options })).toBuffer();
  };
  let best = null;
  while (lo <= hi) {
    const quality = (lo + hi) >> 1;
    const bytes = await encode(quality);
    if (bytes.length <= budget) {
      best = { quality, bytes };
      lo = quality + 1;
    } else hi = quality - 1;
  }
  if (!best) throw new Error(`${name}: no quality fits ${kb(budget)}`);
  write(name, best.bytes);
  log(`  ${name.padEnd(28)} q${String(best.quality).padEnd(3)} ${kb(best.bytes.length)}`);
  return best;
}

// ── Download ───────────────────────────────────────────────────────────────────────────────────────────────────────

async function download(url) {
  const dest = cached(url);
  if (existsSync(dest) && statSync(dest).size > 0) return dest;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'retina-earth-build' } });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const expected = Number(res.headers.get('content-length')) || 0;
      await pipeline(Readable.fromWeb(res.body), createWriteStream(`${dest}.part`));
      const got = statSync(`${dest}.part`).size;
      if (expected && got !== expected) throw new Error(`got ${got} of ${expected} bytes`);
      renameSync(`${dest}.part`, dest);
      log(`  downloaded ${basename(dest)} (${(got / 1e6).toFixed(1)} MB)`);
      return dest;
    } catch (err) {
      if (attempt >= 3) throw new Error(`${url}: ${err.message}`);
    }
  }
}

async function downloadAll() {
  mkdirSync(CACHE, { recursive: true });
  const urls = [...Object.values(SOURCES.day), ...Object.values(SOURCES.night),
    SOURCES.elevation, SOURCES.bathymetry, SOURCES.clouds, SOURCES.milkyway];
  log(`NASA sources in ${CACHE}`);
  await pool(urls, 4, download);
}

// ── Global mosaics ─────────────────────────────────────────────────────────────────────────────────────────────────

/** One 500 m layer as a (4·quad) × (2·quad) sRGB mosaic, each NASA tile resampled once (Lanczos 3). */
async function mosaic(layer, quad) {
  const width = quad * 4, height = quad * 2;
  const data = Buffer.alloc(width * height * 3);
  await pool(QUADS, 2, async (q) => {
    const col = 'ABCD'.indexOf(q[0]), row = Number(q[1]) - 1;
    const { data: part, info } = await sharp(cached(SOURCES[layer][q]), { limitInputPixels: false })
      .removeAlpha()
      .toColourspace('srgb')
      .resize(quad, quad, { kernel: 'lanczos3' })
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 3 || info.width !== quad) throw new Error(`${q}: unexpected ${info.width}×${info.height}×${info.channels}`);
    for (let y = 0; y < quad; y++) part.copy(data, ((row * quad + y) * width + col * quad) * 3, y * quad * 3, (y + 1) * quad * 3);
  });
  return { data, width, height, channels: 3 };
}

/** NASA's Black Marble paints open water one flat dark blue (about 4, 4, 14); lakes included. */
function blackMarbleWater(img) {
  const { data } = img, mask = Buffer.alloc(img.width * img.height);
  for (let i = 0, p = 0; p < mask.length; i += 3, p++) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    mask[p] = r <= 8 && g <= 8 && b >= 8 && b <= 18 && b - r >= 5 ? 255 : 0;
  }
  return mask;
}

/**
 * Open water at the day map's size: GEBCO's sea (its bathymetry is white on land), the Black Marble's flat water
 * blue (lakes too) and Blue Marble's near-black inland water.
 */
async function waterMask(day, bmWater) {
  const { width, height } = day;
  const bath = await pixels(sharp(cached(SOURCES.bathymetry), { limitInputPixels: false })
    .greyscale().resize(width, height, { kernel: 'lanczos3' }), 1);
  const mask = Buffer.alloc(width * height);
  for (let p = 0, i = 0; p < mask.length; p++, i += 3) {
    const r = day.data[i], g = day.data[i + 1], b = day.data[i + 2];
    const lake = Math.max(r, g, b) <= 16 && r <= 6;
    mask[p] = bath[p] < 250 || bmWater[p] === 255 || lake ? 255 : 0;
  }
  return mask;
}

/** Softens the sea floor under `water` (in place), blurring water with water only so no land colour runs into the sea. */
async function smoothSea(img, water) {
  const { width, height, data } = img, sigma = (SEA_SMOOTH_4K * width) / 4096;
  const sea = Buffer.alloc(data.length);
  for (let p = 0; p < water.length; p++) if (water[p]) data.copy(sea, p * 3, p * 3, p * 3 + 3);
  const [seaBlur, wBlur, edge] = await Promise.all([
    pixels(sharp(sea, rawInput(img)).blur(sigma), 3),
    pixels(grey(water, width, height).blur(sigma), 1),
    pixels(grey(water, width, height).blur(Math.max(0.5, sigma / 4)), 1),
  ]);
  for (let p = 0; p < water.length; p++) {
    const a = edge[p] / 255;
    if (!a || !wBlur[p]) continue;
    for (let k = 0, i = p * 3; k < 3; k++, i++) data[i] = Math.round(data[i] * (1 - a) + Math.min(255, (seaBlur[i] * 255) / wBlur[p]) * a);
  }
  return img;
}

/** Keeps only the city lights of a Black Marble mosaic (in place): warm-white light stays, NASA's blue base goes. */
function isolateLights(img) {
  const { data } = img;
  for (let i = 0; i < data.length; i += 3) {
    const k = smoothstep(LIGHTS.from, LIGHTS.to, (data[i] - 0.5 * data[i + 2]) / 255);
    data[i] = Math.round(data[i] * k);
    data[i + 1] = Math.round(data[i + 1] * k);
    data[i + 2] = Math.round(data[i + 2] * k);
  }
  return img;
}

// ── Tier 1: the 8 × 4 tiles ────────────────────────────────────────────────────────────────────────────────────────

/** Tile (cx, cy) with its gutter: wraps east–west across the date line, repeats the edge row at the poles. */
function tileOf(m, cx, cy) {
  const size = GRID.tile, out = Buffer.alloc(size * size * 3);
  const x0 = cx * INNER - GRID.gutter;
  for (let j = 0; j < size; j++) {
    const gy = clamp(cy * INNER - GRID.gutter + j, 0, m.height - 1);
    const row = gy * m.width;
    let i = 0;
    while (i < size) {
      const gx = (((x0 + i) % m.width) + m.width) % m.width;
      const run = Math.min(size - i, m.width - gx);
      m.data.copy(out, (j * size + i) * 3, (row + gx) * 3, (row + gx + run) * 3);
      i += run;
    }
  }
  return { data: out, width: size, height: size, channels: 3 };
}

async function writeTiles(layer, m) {
  const cells = [];
  for (let cy = 0; cy < GRID.rows; cy++) for (let cx = 0; cx < GRID.columns; cx++) cells.push([cx, cy]);
  let total = 0, largest = 0;
  await pool(cells, 4, async ([cx, cy]) => {
    const bytes = await sharp(tileOf(m, cx, cy).data, rawInput({ width: GRID.tile, height: GRID.tile, channels: 3 }))
      .sharpen({ sigma: 0.5 })
      .webp({ quality: TILE_QUALITY[layer], effort: 5, smartSubsample: true })
      .toBuffer();
    write(`tiles/${layer}/z1_x${cx}_y${cy}.webp`, bytes);
    total += bytes.length;
    largest = Math.max(largest, bytes.length);
  });
  log(`  32 ${layer} tiles, ${kb(total)} in all, mean ${kb(total / 32)}, largest ${kb(largest)}`);
}

async function buildTiles() {
  log(`Tier 1: ${MOSAIC.width} × ${MOSAIC.height} mosaics…`);
  let night = await mosaic('night', INNER * 2);
  const bmWater = blackMarbleWater(night);
  await writeTiles('night', isolateLights(night));
  night = null;
  const day = await mosaic('day', INNER * 2);
  await smoothSea(day, await waterMask(day, bmWater));
  await writeTiles('day', day);
}

// ── Tier 0: the 4K maps ────────────────────────────────────────────────────────────────────────────────────────────

const halve = (img) => pixels(sharp(img.data, rawInput(img)).resize(img.width / 2, img.height / 2, { kernel: 'lanczos3' }), img.channels)
  .then((data) => ({ data, width: img.width / 2, height: img.height / 2, channels: img.channels }));

/** The 4K day and night, halved from the shared 8K maps (sea already softened, lights already alone). */
async function buildDayNight4k(day8, night8) {
  log('Tier 0 (4096 × 2048)…');
  await encodeWithin('earth-day-4k.webp', await halve(day8), 'webp', BUDGETS['earth-day-4k.webp'], { prepare: (s) => s.sharpen({ sigma: 0.6 }) });
  await encodeWithin('earth-night-4k.webp', await halve(night8), 'webp', BUDGETS['earth-night-4k.webp'], { prepare: (s) => s.sharpen({ sigma: 0.7, m2: 2.5 }) });
}

/** Tangent-space normals (OpenGL: +x east, +y north) from GEBCO's land elevation; the sea stays flat. */
async function buildNormal() {
  const { width, height } = TIER0;
  const h = await pixels(sharp(cached(SOURCES.elevation), { limitInputPixels: false })
    .greyscale()
    .resize(width, height, { kernel: 'lanczos3' })
    .blur(0.7), 1);
  const out = Buffer.alloc(width * height * 3);
  const R = 6371000;
  for (let y = 0; y < height; y++) {
    const lat = (90 - ((y + 0.5) * 180) / height) * (Math.PI / 180);
    const dx = (2 * Math.PI * R * Math.max(Math.cos(lat), 0.15)) / width, dy = (Math.PI * R) / height;
    const north = Math.max(y - 1, 0) * width, south = Math.min(y + 1, height - 1) * width;
    for (let x = 0; x < width; x++) {
      const east = y * width + ((x + 1) % width), west = y * width + ((x - 1 + width) % width);
      const sx = ((h[east] - h[west]) * ELEVATION_M_PER_STEP) / (2 * dx);
      const sn = ((h[north + x] - h[south + x]) * ELEVATION_M_PER_STEP) / (2 * dy);
      let nx = -RELIEF * sx, ny = -RELIEF * sn, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const o = (y * width + x) * 3;
      out[o] = Math.round((nx * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    }
  }
  return { data: out, width, height, channels: 3 };
}

/**
 * R: where the sun glints (open water, less over sea ice); G: the MODIS clouds; B: land. The masks are worked out at
 * 8192 and halved, so the coasts are smooth.
 */
async function buildSpecClouds(day8, water8) {
  const { width: W8, height: H8 } = day8;
  const spec = Buffer.alloc(W8 * H8), land = Buffer.alloc(W8 * H8);
  for (let p = 0, i = 0; p < spec.length; p++, i += 3) {
    const ice = smoothstep(0.45, 0.75, (0.299 * day8.data[i] + 0.587 * day8.data[i + 1] + 0.114 * day8.data[i + 2]) / 255);
    spec[p] = Math.round(water8[p] * (1 - ice));
    land[p] = 255 - water8[p];
  }
  const { width, height } = TIER0;
  const shrink = (buf) => pixels(grey(buf, W8, H8).resize(width, height, { kernel: 'lanczos3' }).blur(1.5), 1);
  const meta = await sharp(cached(SOURCES.clouds)).metadata();
  const cloudSrc = await pixels(sharp(cached(SOURCES.clouds)).greyscale(), 1);
  const cloud = Buffer.from(cloudSrc.map((v) => Math.round(255 * smoothstep(CLOUDS.from, CLOUDS.to, v / 255))));
  const [r, b, g] = await Promise.all([
    shrink(spec),
    shrink(land),
    pixels(grey(cloud, meta.width, meta.height).resize(width, height, { kernel: 'lanczos3' }).blur(CLOUDS.blur), 1),
  ]);
  const out = Buffer.alloc(width * height * 3);
  for (let p = 0; p < width * height; p++) {
    out[p * 3] = r[p];
    out[p * 3 + 1] = g[p];
    out[p * 3 + 2] = b[p];
  }
  return { data: out, width, height, channels: 3 };
}

// ── The Milky Way ──────────────────────────────────────────────────────────────────────────────────────────────────

/** NASA SVS's galactic Milky Way (linear HDR), halved to 2048 × 1024 and graded to the design's dim band. */
async function buildMilkyWay() {
  const exrPath = webRequire.resolve('three/examples/jsm/loaders/EXRLoader.js');
  const { EXRLoader } = await import(pathToFileURL(exrPath).href);
  const { FloatType } = await import(pathToFileURL(exrPath.replace(/examples\/jsm\/loaders\/EXRLoader\.js$/, 'build/three.module.js')).href);
  const buf = readFileSync(cached(SOURCES.milkyway));
  const exr = new EXRLoader().setDataType(FloatType).parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const width = exr.width / 2, height = exr.height / 2, out = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rgb = [0, 0, 0];
      for (let c = 0; c < 3; c++) {
        // EXRLoader's rows run bottom to top; the map is written top to bottom.
        for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) rgb[c] += exr.data[((exr.height - 1 - (y * 2 + j)) * exr.width + x * 2 + i) * 4 + c] / 4;
      }
      const grey = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
      for (let c = 0; c < 3; c++) {
        const v = SKY.milkyPeak * clamp(mix(grey, rgb[c], SKY.milkySaturation) / SKY.milkyWhite) ** SKY.milkyGamma;
        out[(y * width + x) * 3 + c] = clamp(Math.round(v * 255 + (Math.random() - 0.5)), 0, 255);
      }
    }
  }
  return { data: out, width, height, channels: 3 };
}

// ── The posters ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Bilinear equirectangular lookup, wrapping east–west; sRGB maps filtered in linear light, as a GPU does. */
function sampler(img, srgb) {
  const { data, width: W, height: H, channels: C } = img;
  const out = new Float32Array(C);
  return (lon, lat) => {
    const fx = ((lon + 180) / 360) * W - 0.5, fy = ((90 - lat) / 180) * H - 0.5;
    let x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    let x1 = x0 + 1, y1 = y0 + 1;
    x0 = ((x0 % W) + W) % W; x1 = ((x1 % W) + W) % W;
    y0 = clamp(y0, 0, H - 1); y1 = clamp(y1, 0, H - 1);
    const a = (y0 * W + x0) * C, b = (y0 * W + x1) * C, c = (y1 * W + x0) * C, d = (y1 * W + x1) * C;
    for (let k = 0; k < C; k++) {
      const va = srgb ? LINEAR[data[a + k]] : data[a + k], vb = srgb ? LINEAR[data[b + k]] : data[b + k];
      const vc = srgb ? LINEAR[data[c + k]] : data[c + k], vd = srgb ? LINEAR[data[d + k]] : data[d + k];
      out[k] = (va + (vb - va) * tx) * (1 - ty) + (vc + (vd - vc) * tx) * ty;
    }
    return out;
  };
}

/** three.js ACESFilmicToneMapping, then sRGB. */
function acesToSrgb(rgb, exposure, out, o) {
  const r0 = (rgb[0] * exposure) / 0.6, g0 = (rgb[1] * exposure) / 0.6, b0 = (rgb[2] * exposure) / 0.6;
  const r = 0.59719 * r0 + 0.35458 * g0 + 0.04823 * b0;
  const g = 0.076 * r0 + 0.90834 * g0 + 0.01566 * b0;
  const b = 0.0284 * r0 + 0.13383 * g0 + 0.83777 * b0;
  const fit = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
  const fr = fit(r), fg = fit(g), fb = fit(b);
  out[o] += toSrgb(clamp(1.60475 * fr - 0.53108 * fg - 0.07367 * fb));
  out[o + 1] += toSrgb(clamp(-0.10208 * fr + 1.10813 * fg - 0.00605 * fb));
  out[o + 2] += toSrgb(clamp(-0.00327 * fr - 0.07276 * fg + 1.07602 * fb));
}

/** The prototype's 2,200 stars (its seeded generator, positions, colours and sizes), drawn as its point sprites. */
function drawStars(view, background, occupied) {
  const { width: W, height: H, pixelRatio } = view.size ?? POSTER;
  const tanH = Math.tan(((view.fov / 2) * Math.PI) / 180), aspect = W / H;
  let seed = 42026;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const count = 2200, cos = Math.cos(0.56), sin = Math.sin(0.56);
  for (let i = 0; i < count; i++) {
    const inBand = i < count * 0.44;
    const ua = rnd() * Math.PI * 2;
    const va = inBand ? Math.PI * 0.5 + (rnd() + rnd() + rnd() - 1.5) * 0.24 : Math.acos(2 * rnd() - 1);
    const r = 18 + rnd() * 14;
    let x = r * Math.sin(va) * Math.cos(ua), y = r * Math.cos(va), z = r * Math.sin(va) * Math.sin(ua);
    if (inBand) {
      const ny = y * cos - z * sin, nz = y * sin + z * cos;
      y = ny; z = nz;
    }
    const tmp = rnd(), b = inBand ? 0.4 + rnd() * 0.6 : 0.45 + rnd() * 0.55;
    const color = tmp < 0.22 ? [b, 0.84 * b, 0.64 * b] : tmp < 0.56 ? [0.96 * b, 0.97 * b, b] : [0.68 * b, 0.84 * b, b];
    const size = inBand ? 0.8 + rnd() * 1.5 : 1.0 + rnd() * 2.1;
    const depth = view.distance - z;
    if (depth <= 0.1) continue;
    const px = ((x / depth / (tanH * aspect) + 1) / 2) * W, py = ((1 - y / depth / tanH) / 2) * H;
    const side = size * pixelRatio * (24 / depth), half = side / 2;
    for (let sy = Math.floor(py - half); sy <= Math.ceil(py + half); sy++) {
      for (let sx = Math.floor(px - half); sx <= Math.ceil(px + half); sx++) {
        if (sx < 0 || sy < 0 || sx >= W || sy >= H || occupied[sy * W + sx]) continue;
        const d = Math.hypot(sx + 0.5 - px, sy + 0.5 - py) / side;
        if (d > 0.5) continue;
        const a = (1 - d * 2) ** 2.2 * 0.95, o = (sy * W + sx) * 3;
        background[o] += color[0] * a; background[o + 1] += color[1] * a; background[o + 2] += color[2] * a;
      }
    }
  }
}

/**
 * The galactic frame in the hero camera's world: x toward the galactic centre, z toward the north galactic pole,
 * y = z × x. The band (the plane z = 0) passes through SKY.bandThrough at SKY.bandSlope, so it shows in the open sky
 * beside the Earth; every poster uses the hero's frame, as one fixed sky would.
 */
function galacticFrame() {
  const { fov } = VIEWS.hero, aspect = POSTER.width / POSTER.height, tanH = Math.tan(((fov / 2) * Math.PI) / 180);
  const norm = (v) => { const l = Math.hypot(...v); return v.map((c) => c / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const p0 = norm([(SKY.bandThrough[0] * 2 - 1) * tanH * aspect, (1 - SKY.bandThrough[1] * 2) * tanH, -1]);
  const a = (SKY.bandSlope * Math.PI) / 180, t = [Math.cos(a), Math.sin(a), 0];
  const z = norm(cross(p0, t));
  const c = p0.map((v, i) => v * Math.cos(SKY.centreAlong) - t[i] * Math.sin(SKY.centreAlong));
  const dz = c[0] * z[0] + c[1] * z[1] + c[2] * z[2];
  const x = norm(c.map((v, i) => v - dz * z[i]));
  return { x, y: cross(z, x), z };
}

function renderPoster(view, maps) {
  const { width: W, height: H } = view.size ?? POSTER, SS = 2, aspect = W / H;
  const DEG = Math.PI / 180, tanH = Math.tan((view.fov / 2) * DEG), d = view.distance;
  const half = tanH * d;
  const C = [(view.center[0] - 0.5) * 2 * half * aspect, -(view.center[1] - 0.5) * 2 * half, 0];
  const tx = view.lat * view.tilt * DEG, sy = -(view.lon + 90) * DEG;
  const [cx, sx_] = [Math.cos(tx), Math.sin(tx)], [cy, sy_] = [Math.cos(sy), Math.sin(sy)];
  // world = C + Rx(tx)·Ry(sy)·local
  const toWorld = (v) => {
    const x1 = cy * v[0] + sy_ * v[2], y1 = v[1], z1 = -sy_ * v[0] + cy * v[2];
    return [x1, cx * y1 - sx_ * z1, sx_ * y1 + cx * z1];
  };
  const toLocal = (v) => {
    const y1 = cx * v[1] + sx_ * v[2], z1 = -sx_ * v[1] + cx * v[2];
    return [cy * v[0] - sy_ * z1, y1, sy_ * v[0] + cy * z1];
  };
  const theta = view.sunTheta * DEG;
  const sunRaw = [-Math.sin(theta), view.sunY, Math.cos(theta)], sl = Math.hypot(...sunRaw);
  const sun = sunRaw.map((v) => v / sl);
  const day = sampler(maps.day, true), night = sampler(maps.night, true);
  const normal = sampler(maps.normal, false), specClouds = sampler(maps.specClouds, false), milky = sampler(maps.milkyway, false);
  const core = SHADE.lightsCore.map((v) => LINEAR[v]), halo = SHADE.lightsHalo.map((v) => LINEAR[v]);

  const earth = new Float32Array(W * H * 3), cover = new Float32Array(W * H), atmo = new Float32Array(W * H * 3);
  const rgb = [0, 0, 0];
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const o = (py * W + px) * 3;
      for (let j = 0; j < SS; j++) {
        for (let i = 0; i < SS; i++) {
          const nx = ((px + (i + 0.5) / SS) / W) * 2 - 1, ny = 1 - ((py + (j + 0.5) / SS) / H) * 2;
          let dx = nx * tanH * aspect, dy = ny * tanH, dz = -1;
          const dl = Math.hypot(dx, dy, dz);
          dx /= dl; dy /= dl; dz /= dl;
          // ray from (0, 0, d) against spheres centred on C
          const ox = -C[0], oy = -C[1], oz = d - C[2];
          const bq = ox * dx + oy * dy + oz * dz, cq = ox * ox + oy * oy + oz * oz;
          const disc = bq * bq - (cq - 1);
          if (disc >= 0) {
            const t = -bq - Math.sqrt(disc);
            const P = [ox + t * dx, oy + t * dy, oz + t * dz]; // relative to C, |P| = 1
            const N = P;
            const L = toLocal(N);
            const th = Math.acos(clamp(L[1], -1, 1)), ph = Math.atan2(L[2], -L[0]);
            const lat = 90 - th / DEG;
            let lon = ph / DEG - 180;
            if (lon < -180) lon += 360;
            const V = [-dx, -dy, -dz];
            shade(lat, lon, ph, th, N, V, rgb);
            acesToSrgb(rgb, SHADE.exposure, earth, o);
            cover[py * W + px] += 1;
          } else {
            // the atmosphere shell's far side (BackSide, additive), as the prototype draws it
            const ra = SHADE.atmosphereRadius, da = bq * bq - (cq - ra * ra);
            if (da >= 0) {
              const t = -bq + Math.sqrt(da);
              const n = [(ox + t * dx) / ra, (oy + t * dy) / ra, (oz + t * dz) / ra];
              const k = smoothstep(0, 0.45, -n[2]) ** 2.5;
              const s = smoothstep(-0.42, 0.52, n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2]);
              const w = k * (0.44 + 1.15 * s);
              atmo[o] += (mix(0.12, 0.45, s) + 1.0 * s * (1 - s) * 1.25) * w;
              atmo[o + 1] += (mix(0.28, 0.74, s) + 0.52 * s * (1 - s) * 1.25) * w;
              atmo[o + 2] += (mix(0.72, 1.0, s) + 0.22 * s * (1 - s) * 1.25) * w;
            }
          }
        }
      }
    }
  }

  function shade(lat, lon, ph, th, N, V, out) {
    const dayC = day(lon, lat);
    const dr = dayC[0], dg = dayC[1], db = dayC[2];
    const nightC = night(lon, lat);
    const lights = 0.2126 * nightC[0] + 0.7152 * nightC[1] + 0.0722 * nightC[2];
    const nm = normal(lon, lat);
    const sc = specClouds(lon, lat);
    const water = sc[0] / 255, cloud = sc[1] / 255, land = sc[2] / 255;
    // tangent frame on the sphere: east and north, then into the world
    const E = toWorld([Math.sin(ph), 0, Math.cos(ph)]);
    const Nn = toWorld([Math.cos(ph) * Math.cos(th), Math.sin(th), -Math.sin(ph) * Math.cos(th)]);
    const tx_ = nm[0] / 127.5 - 1, ty_ = nm[1] / 127.5 - 1, tz_ = nm[2] / 127.5 - 1;
    let bx = E[0] * tx_ + Nn[0] * ty_ + N[0] * tz_, by = E[1] * tx_ + Nn[1] * ty_ + N[1] * tz_, bz = E[2] * tx_ + Nn[2] * ty_ + N[2] * tz_;
    const bl = Math.hypot(bx, by, bz);
    bx /= bl; by /= bl; bz /= bl;
    const nlGeo = N[0] * sun[0] + N[1] * sun[1] + N[2] * sun[2];
    const nl = bx * sun[0] + by * sun[1] + bz * sun[2];
    const dayAmt = smoothstep(-0.12, 0.22, nlGeo);
    // day: albedo, relief, the sun's glint on water
    const lit = SHADE.ambient + SHADE.diffuse * Math.max(nl, 0);
    const rx = 2 * nlGeo * N[0] - sun[0], ry = 2 * nlGeo * N[1] - sun[1], rz = 2 * nlGeo * N[2] - sun[2];
    const spec = Math.max(rx * V[0] + ry * V[1] + rz * V[2], 0) ** SHADE.specPower * water * smoothstep(0, 0.25, nlGeo) * SHADE.specGain;
    // night: the city lights, warm halo to pale core, dimmed under cloud
    const li = lights ** 1.1 * SHADE.lightsGain * (1 - 0.6 * cloud);
    const rampT = smoothstep(0.08, 0.6, lights);
    const nightAmt = 1 - dayAmt;
    const tw = smoothstep(-0.14, 0, nlGeo) * (1 - smoothstep(0, 0.1, nlGeo)) * SHADE.twilightGain;
    const litCloud = smoothstep(-0.18, 0.35, nlGeo);
    const cloudA = cloud * mix(0.35, 0.9, litCloud);
    const f = (1 - Math.max(N[0] * V[0] + N[1] * V[1] + N[2] * V[2], 0)) ** 4.2 * SHADE.rimGain * (0.18 + 0.82 * dayAmt);
    const albedo = [dr, dg, db];
    for (let k = 0; k < 3; k++) {
      const dayCol = albedo[k] * lit + SHADE.specColor[k] * spec;
      const nightCol = mix(SHADE.oceanNight[k], SHADE.landNight[k], land) + albedo[k] * SHADE.moonlight[k] + mix(halo[k], core[k], rampT) * li;
      let col = nightCol * nightAmt + dayCol * dayAmt + SHADE.twilight[k] * tw;
      col = mix(col, mix(SHADE.cloudNight[k], SHADE.cloudDay[k], litCloud) * mix(1, lit, dayAmt), cloudA);
      out[k] = col + SHADE.rim[k] * f;
    }
  }

  // the backdrop: deep space, the hero glow, the Milky Way, the prototype's stars; then the Earth over it
  const n = SS * SS, background = new Float32Array(W * H * 3), occupied = new Uint8Array(W * H);
  const G = galacticFrame();
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const p = py * W + px, o = p * 3;
      occupied[p] = cover[p] >= n ? 1 : 0;
      const gx = (px / W - SKY.glowAt[0]) / SKY.glowRadius[0], gy = (py / H - SKY.glowAt[1]) / SKY.glowRadius[1];
      const g = clamp(Math.hypot(gx, gy) / SKY.glowStop);
      let dx = (((px + 0.5) / W) * 2 - 1) * tanH * aspect, dy = (1 - ((py + 0.5) / H) * 2) * tanH, dz = -1;
      const dl = Math.hypot(dx, dy, dz);
      dx /= dl; dy /= dl; dz /= dl;
      // galactic longitude grows to the left in NASA's map, with 0 at its centre
      const dot = (v) => dx * v[0] + dy * v[1] + dz * v[2];
      const b = Math.asin(clamp(dot(G.z), -1, 1)), l = Math.atan2(dot(G.y), dot(G.x));
      const mlon = ((((0.5 - l / (2 * Math.PI)) % 1) + 1) % 1) * 360 - 180;
      const m = milky(mlon, (b * 180) / Math.PI);
      for (let k = 0; k < 3; k++) background[o + k] = mix(SKY.glow[k], SKY.space[k], g) / 255 + m[k] / 255;
    }
  }
  drawStars(view, background, occupied);
  const out = Buffer.alloc(W * H * 3);
  for (let p = 0; p < W * H; p++) {
    const c = cover[p] / n;
    for (let k = 0; k < 3; k++) {
      const o = p * 3 + k;
      const v = background[o] * (1 - c) + earth[o] / n + atmo[o] / n;
      out[o] = clamp(Math.round(v * 255 + (Math.random() - 0.5)), 0, 255);
    }
  }
  return { data: out, width: W, height: H, channels: 3 };
}

// ── Manifest and budgets ───────────────────────────────────────────────────────────────────────────────────────────

function writeManifest() {
  const manifest = {
    about: 'Made by scripts/build-retina-earth-tiles.mjs from NASA public-domain maps; sources and credits in public/home/README.md.',
    projection: 'equirectangular: u = (lon + 180) / 360 west to east, image rows run north (+90) to south (-90); three.js SphereGeometry uv with the default flipY',
    tier0: {
      size: [TIER0.width, TIER0.height],
      day: { file: 'earth-day-4k.webp', colorSpace: 'srgb' },
      night: { file: 'earth-night-4k.webp', colorSpace: 'srgb', note: 'city lights only (NASA Black Marble 2016 with its blue moonlit base taken out); black elsewhere' },
      normal: { file: 'earth-normal-4k.webp', colorSpace: 'none', channels: 'tangent space, OpenGL: R = east, G = north, B = up; flat over water', reliefExaggeration: RELIEF },
      specClouds: { file: 'earth-spec-clouds-4k.webp', colorSpace: 'none', channels: { r: 'ocean glint mask (open water and lakes, less over sea ice)', g: 'MODIS cloud cover', b: 'land' } },
      milkyway: {
        file: 'milkyway-2k.webp', size: [2048, 1024], colorSpace: 'srgb',
        projection: 'galactic plate carrée: galactic longitude 0 at the centre, increasing to the left; latitude +90 at the top',
        note: `already graded to the design's dim band (brightest about ${SKY.milkyPeak}); draw as-is, without tone mapping`,
        posterOrientation: { ...Object.fromEntries(Object.entries(galacticFrame()).map(([k, v]) => [`galactic${k.toUpperCase()}`, v.map((c) => Number(c.toFixed(5)))])),
          lookup: 'for a world view direction d (camera at +z looking at the origin, as the hero): b = asin(d·galacticZ), l = atan2(d·galacticY, d·galacticX); u = fract(0.5 − l / 2π), v = 0.5 − b / π (v down from the top)' },
      },
    },
    tier1: {
      columns: GRID.columns, rows: GRID.rows, tileSize: GRID.tile, gutter: GRID.gutter, patchDegrees: 360 / GRID.columns,
      layers: { day: 'srgb', night: 'srgb' },
      path: 'tiles/{layer}/z1_x{x}_y{y}.webp',
      tile: 'x = 0 starts at 180° W, y = 0 starts at 90° N; tile (x, y) covers longitude −180 + 45x … −135 + 45x and latitude 90 − 45y … 45 − 45y',
      uv: `each tile holds a ${GRID.gutter}-px copy of its neighbours around its ${INNER} × ${INNER} patch (wrapped across the date line, the edge row repeated at the poles); a patch-local p in [0, 1] samples the tile at (gutter + p·${INNER}) / ${GRID.tile} with ClampToEdgeWrapping, so neighbouring patches filter to the same texel values along their shared edge`,
      effectiveResolution: [MOSAIC.width, MOSAIC.height],
    },
    posters: Object.fromEntries(Object.entries(VIEWS).map(([key, v]) => [key, {
      files: [`${v.file}.avif`, `${v.file}.webp`], size: [POSTER.width, POSTER.height], devicePixelRatio: POSTER.pixelRatio,
      camera: { fovDegrees: v.fov, distance: v.distance, earthCenterOnFrame: v.center, lon: v.lon, lat: v.lat, tiltFactor: v.tilt,
        sun: `normalize(−sin(${v.sunTheta}°), ${v.sunY}, cos(${v.sunTheta}°))` },
      earthRadiusOfFrameHeight: Number((1 / Math.sqrt(v.distance ** 2 - 1) / Math.tan(((v.fov / 2) * Math.PI) / 180) / 2).toFixed(4)),
      shading: { toneMapping: 'ACESFilmic', exposure: SHADE.exposure, atmosphereRadius: SHADE.atmosphereRadius },
    }])),
  };
  write('tiles/manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);
}

function checkBudgets() {
  let ok = true;
  const size = (name) => (existsSync(join(OUT, name)) ? statSync(join(OUT, name)).size : null);
  log('\nByte budgets');
  for (const [name, budget] of Object.entries(BUDGETS)) {
    const s = size(name);
    const pass = s !== null && s <= budget;
    ok &&= pass;
    log(`  ${pass ? 'ok  ' : 'OVER'} ${name.padEnd(28)} ${s === null ? 'missing' : kb(s).padStart(9)} / ${kb(budget)}`);
  }
  const total = TIER0_FILES.reduce((sum, name) => sum + (size(name) ?? 0), 0);
  ok &&= total <= TIER0_TOTAL;
  log(`  ${total <= TIER0_TOTAL ? 'ok  ' : 'OVER'} ${'Tier 0 + Milky Way'.padEnd(28)} ${kb(total).padStart(9)} / ${kb(TIER0_TOTAL)}`);
  for (const layer of ['day', 'night']) {
    const dir = join(OUT, 'tiles', layer);
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.webp')) : [];
    const sizes = files.map((f) => statSync(join(dir, f)).size);
    const mean = sizes.length ? sizes.reduce((a, b) => a + b, 0) / sizes.length : 0;
    const largest = Math.max(0, ...sizes);
    const pass = files.length === GRID.columns * GRID.rows && largest <= TILE_BUDGET[layer].each && mean <= TILE_BUDGET[layer].mean;
    ok &&= pass;
    log(`  ${pass ? 'ok  ' : 'OVER'} ${`tiles/${layer} (${files.length})`.padEnd(28)} mean ${kb(mean)} / ${kb(TILE_BUDGET[layer].mean)}, largest ${kb(largest)} / ${kb(TILE_BUDGET[layer].each)}`);
  }
  return ok;
}

// ── Run ────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function main() {
  if (CHECK_ONLY) process.exit(checkBudgets() ? 0 : 1);
  const started = Date.now();
  await downloadAll();
  mkdirSync(OUT, { recursive: true });

  if (STEPS.has('tiles')) await buildTiles();

  const needsMaps = STEPS.has('tier0') || STEPS.has('posters') || STEPS.has('share');
  let day8, night8, normal, specClouds, milkyway;
  if (needsMaps) {
    log('Shared 8192 × 4096 day and night…');
    day8 = await mosaic('day', 2048);
    night8 = await mosaic('night', 2048);
    const water8 = await waterMask(day8, blackMarbleWater(night8));
    isolateLights(night8);
    await smoothSea(day8, water8);
    log('Relief and the glint, cloud and land map…');
    normal = await buildNormal();
    specClouds = await buildSpecClouds(day8, water8);
  }
  if (STEPS.has('tier0')) {
    await buildDayNight4k(day8, night8);
    // Data maps: no smart chroma subsampling (it serves colour photographs and costs a quarter more here).
    await encodeWithin('earth-normal-4k.webp', normal, 'webp', BUDGETS['earth-normal-4k.webp'], { options: { smartSubsample: false } });
    await encodeWithin('earth-spec-clouds-4k.webp', specClouds, 'webp', BUDGETS['earth-spec-clouds-4k.webp'], { options: { smartSubsample: false } });
  }
  if (STEPS.has('milkyway') || STEPS.has('posters') || STEPS.has('share')) {
    log('Milky Way…');
    milkyway = await buildMilkyWay();
    // dim, so it is encoded near lossless: lossy steps show as blocks in a dark gradient
    if (STEPS.has('milkyway')) await encodeWithin('milkyway-2k.webp', milkyway, 'webp', BUDGETS['milkyway-2k.webp'], { hi: 100 });
  }
  if (STEPS.has('posters')) {
    for (const view of Object.values(VIEWS)) {
      log(`Poster ${view.file} (${POSTER.width} × ${POSTER.height})…`);
      const img = renderPoster(view, { day: day8, night: night8, normal, specClouds, milkyway });
      // --keep-png: a lossless copy beside the sources, for comparing looks (never in public/home)
      if (args.includes('--keep-png')) await sharp(img.data, rawInput(img)).png().toFile(join(CACHE, `${view.file}.png`));
      await encodeWithin(`${view.file}.avif`, img, 'avif', BUDGETS[`${view.file}.avif`], { lo: 30, hi: 80 });
      await encodeWithin(`${view.file}.webp`, img, 'webp', BUDGETS[`${view.file}.webp`], { lo: 30, hi: 90 });
    }
  }
  if (STEPS.has('share')) {
    log(`Share card picture (${SHARE.width / 2} × ${SHARE.height / 2})…`);
    const img = renderPoster(SHARE_VIEW, { day: day8, night: night8, normal, specClouds, milkyway });
    const stops = SHARE_SCRIM.map(([at, a]) => `<stop offset="${at}" stop-color="rgb(2,4,10)" stop-opacity="${a}"/>`).join('');
    const scrim = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE.width}" height="${SHARE.height}"><defs><linearGradient id="s">${stops}</linearGradient></defs><rect width="100%" height="100%" fill="url(#s)"/></svg>`);
    const shaded = await sharp(img.data, rawInput(img)).composite([{ input: scrim }]).png().toBuffer();
    write('og-earth.jpg', await sharp(shaded).resize(SHARE.width / 2).jpeg({ quality: 86, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer());
  }
  writeManifest();
  log(`\nWrote ${relative(ROOT, OUT)} in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  if (!checkBudgets()) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
