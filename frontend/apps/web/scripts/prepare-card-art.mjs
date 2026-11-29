// ============================================================
// The museum paintings' picture files (card art, 2026-11-28): for each card in the list, from its approved front
// (1214 × 1295, cropped or matted by eye and approved by the founder; never re-cropped, recoloured or retouched here):
//
//   public/holiday-cards/card/<id>.jpg         the front itself, its metadata (EXIF) taken out byte for byte
//   public/holiday-cards/<id>.jpg              960 × 1024
//   public/holiday-cards/<id>-thumb.jpg        360 × 384
//   public/holiday-cards/share/<id>-link.jpg   1200 × 630, laid out as the other cards' link pictures: the card on its
//                                              envelope on the cloth, its caption by hand, PANTOPUS POST and the line
//
// A Christmas card lies on the red envelope with "CHRISTMAS, 2026" and the Christmas-morning postmark; a thank-you
// card on the cream one with "THANK YOU" and a blank postmark, as the twelve thank-you cards before them.
//
//   node frontend/apps/web/scripts/prepare-card-art.mjs --cards <art-cards.json> [--only id,id] [--no-link]
//
// `--cards` is the coordinator's list (id, caption, front_file relative to the list's folder). The approved fronts and
// the list stay outside the repository; only the files above are committed, with docs/product/card-art-sources.md.
// The cloth under each link picture is its design's `table`, as backend/services/holidayCards.js names it.
// ============================================================

import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, '..');
const require = createRequire(join(web, 'package.json'));
// sharp comes with Next (its image optimisation), so it is found from there.
const sharp = createRequire(require.resolve('next/package.json'))('sharp');
const { chromium } = require('@playwright/test');

const PUB = join(web, 'public/holiday-cards');
const W = 1214;
const H = 1295;

/** Each museum card's cloth (its `table` in backend/services/holidayCards.js). */
const TABLE = {
  'christmas-2026-106': '#704b51', 'christmas-2026-107': '#6e4b30', 'christmas-2026-108': '#704b51', 'christmas-2026-109': '#3b4c6e',
  'christmas-2026-110': '#2c4071', 'christmas-2026-111': '#2c4071', 'christmas-2026-112': '#6e4b30', 'christmas-2026-113': '#704b51',
  'christmas-2026-114': '#6e4b30', 'christmas-2026-115': '#2c4071', 'christmas-2026-116': '#704b51', 'christmas-2026-117': '#704b51',
  'christmas-2026-118': '#3b4c6e', 'christmas-2026-119': '#3b4c6e', 'christmas-2026-120': '#3b4c6e', 'christmas-2026-121': '#6e4b30',
  'christmas-2026-122': '#704b51', 'christmas-2026-123': '#3b4c6e', 'christmas-2026-124': '#3b4c6e', 'christmas-2026-125': '#2c4071',
  'christmas-2026-126': '#2c4071', 'christmas-2026-127': '#704b51', 'christmas-2026-128': '#2c4071', 'christmas-2026-129': '#3b4c6e',
  'christmas-2026-130': '#2c4071', 'christmas-2026-131': '#6e4b30', 'christmas-2026-132': '#6e4b30',
  'christmas-2026-133': '#704b51', 'christmas-2026-134': '#3b4c6e', 'christmas-2026-135': '#3b4c6e',
  'thank-you-13': '#3b4c6e', 'thank-you-14': '#6e4b30', 'thank-you-15': '#3b4c6e', 'thank-you-16': '#704b51', 'thank-you-17': '#6e4b30',
  'thank-you-18': '#704b51', 'thank-you-19': '#6e4b30', 'thank-you-20': '#6e4b30', 'thank-you-21': '#2c4071', 'thank-you-22': '#704b51',
  'thank-you-23': '#3b4c6e', 'thank-you-24': '#6e4b30', 'thank-you-25': '#2c4071', 'thank-you-26': '#704b51', 'thank-you-27': '#6e4b30',
};

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const listFile = opt('--cards');
if (!listFile) throw new Error('--cards <art-cards.json> is required');
const only = opt('--only') ? new Set(opt('--only').split(',')) : null;
const list = JSON.parse(readFileSync(listFile, 'utf8'));
const cards = (Array.isArray(list) ? list : list.cards).filter((card) => !only || only.has(card.id));

/**
 * The JPEG with its metadata segments taken out (APP1–APP15: EXIF, XMP and the rest; COM), every other byte as it was,
 * so the approved front is the same picture to the last pixel. The JFIF header (APP0) stays.
 */
function withoutMetadata(jpeg) {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('not a JPEG');
  const parts = [jpeg.subarray(0, 2)];
  let at = 2;
  while (at < jpeg.length) {
    if (jpeg[at] !== 0xff) throw new Error(`unexpected byte at ${at}`);
    const marker = jpeg[at + 1];
    if (marker === 0xda) { parts.push(jpeg.subarray(at)); break; } // start of scan: the picture itself, to the end
    const length = jpeg.readUInt16BE(at + 2);
    const metadata = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!metadata) parts.push(jpeg.subarray(at, at + 2 + length));
    at += 2 + length;
  }
  return Buffer.concat(parts);
}

const postmark = (christmas) => (christmas
  ? `<svg class="pm" viewBox="0 0 100 60" xmlns="http://www.w3.org/2000/svg"><g fill="none" stroke="rgba(178,65,58,.86)">
      <circle cx="36" cy="30" r="22" stroke-width="1.6"/><circle cx="36" cy="30" r="18.5" stroke-width=".8"/>
      <path stroke-width="1.6" d="M58 21q6-8 12 0t12 0t12 0M58 30q6-8 12 0t12 0t12 0M58 39q6-8 12 0t12 0t12 0"/></g>
      <g fill="#b2413a" text-anchor="middle" font-family="Georgia,serif" font-weight="700"><text x="36" y="28" font-size="7.6">DEC 25</text><text x="36" y="40" font-size="8.5">2026</text></g></svg>`
  : `<img class="pm" src="${pathToFileURL(join(PUB, 'table/postmark-blank.webp'))}">`);

/** The link picture's page: as the other cards' link pictures, at 1200 × 630. */
function linkPage(card, front) {
  const christmas = card.id.startsWith('christmas-');
  const env = (name) => pathToFileURL(join(PUB, `table/${christmas ? '' : 'cream-'}env-${name}.webp`));
  const art = (name) => pathToFileURL(join(PUB, `table/${name}`));
  const caption = card.caption.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Nothing+You+Could+Do&display=block" rel="stylesheet">
<style>
  html,body{margin:0;width:1200px;height:630px;overflow:hidden}
  .scene{position:absolute;inset:0;background:${TABLE[card.id]} url(${art('table-cloth.webp')}) center/cover;background-blend-mode:multiply}
  .light{position:absolute;inset:-40px;background:url(${art('light.webp')}) center/100% 100%;mix-blend-mode:soft-light;opacity:.88}
  .vig{position:absolute;inset:0;background:radial-gradient(120% 88% at 46% 40%,rgba(0,0,0,0) 44%,rgba(6,3,4,.46) 100%)}
  .lying{position:absolute;left:80px;top:126px;width:410px}
  .open{position:absolute;left:-.6%;top:-2%;width:101.2%;aspect-ratio:1200/1392;transform:rotate(3.2deg);filter:drop-shadow(2px 5px 7px rgba(0,0,0,.5))}
  .open img{position:absolute;left:0;top:0;width:100%;height:100%;display:block}
  .open img.flapIn{top:-36.78%;height:auto;aspect-ratio:1200/512}
  .card{position:relative;transform:rotate(-3deg);filter:drop-shadow(1px 2px 3px rgba(0,0,0,.42)) drop-shadow(3px 6px 14px rgba(0,0,0,.45))}
  .face{position:relative;width:100%;aspect-ratio:5/6;container-type:inline-size;background:#f7f0e2 url(${art('paper.webp')});background-size:60cqw;background-blend-mode:multiply;border-radius:.7cqw;overflow:hidden}
  .face>img.picture{position:absolute;left:1.7cqw;top:1.7cqw;width:96.6cqw;height:103cqw;object-fit:cover;box-shadow:0 0 0 .5px rgba(70,50,20,.25)}
  .cap{position:absolute;left:4.2cqw;top:107.4cqw;color:#1d2b63;white-space:nowrap;line-height:1;font-family:'Nothing You Could Do',cursive}
  .yr{position:absolute;left:4.2cqw;top:114.2cqw;font:2.2cqw/1 Georgia,serif;letter-spacing:.42em;color:#2b2622}
  .pm{position:absolute;left:77.5cqw;top:106.2cqw;width:20cqw;height:auto;transform:rotate(-3deg);opacity:.9}
  .edges{position:absolute;inset:0;box-shadow:inset 0 0 2.6cqw rgba(110,80,30,.2)}
  .words{position:absolute;left:588px;right:44px;top:110px;color:#f6ecd9}
  .words h1{margin:0;font:400 50px/1.15 'Nothing You Could Do',cursive;text-shadow:0 2px 10px rgba(0,0,0,.35)}
  .words .post{margin-top:38px;font:600 23px/1 Georgia,serif;letter-spacing:.22em;color:#d8b76f}
  .words p{margin:24px 0 0;font:400 25px/1.5 Georgia,serif;color:rgba(246,236,217,.92)}
</style></head><body><div class="scene"></div><div class="light"></div><div class="vig"></div>
<div class="lying"><div class="open"><img class="flapIn" src="${env('flap-in')}"><img src="${env('inside')}"><img src="${env('pocket-shadow')}"><img src="${env('pocket')}"></div>
<div class="card"><div class="face"><img class="picture" src="${front}"><div class="cap" id="cap">${caption}</div>
<div class="yr">${christmas ? 'CHRISTMAS, 2026' : 'THANK YOU'}</div>${postmark(christmas)}<div class="edges"></div></div></div></div>
<div class="words"><h1 id="words">${caption}</h1><div class="post">PANTOPUS POST</div><p>A ${christmas ? 'Christmas' : 'thank-you'} card that feels like real mail.<br>Send one at pantopus.com/cards</p></div>
<script>const c=document.getElementById('cap');c.style.fontSize=Math.min(4.8,70/Math.max(1,c.textContent.length*.53))+'cqw';
const h=document.getElementById('words');while(h.scrollHeight>300&&parseFloat(getComputedStyle(h).fontSize)>34)h.style.fontSize=(parseFloat(getComputedStyle(h).fontSize)-2)+'px';</script></body></html>`;
}

const jpeg = (quality) => ({ quality, mozjpeg: true, progressive: true });
const base = dirname(resolve(listFile));
mkdirSync(join(PUB, 'card'), { recursive: true });
mkdirSync(join(PUB, 'share'), { recursive: true });

const browser = args.includes('--no-link') ? null : await chromium.launch({ channel: 'chrome' });
const page = browser ? await (await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })).newPage() : null;
const scratch = join(tmpdir(), `pantopus-card-art-link-${process.pid}.html`);
try {
  for (const card of cards) {
    if (page && !TABLE[card.id]) throw new Error(`${card.id}: no cloth colour for its link picture; add it to TABLE as the catalog has it`);
    const frontPath = join(base, card.front_file);
    const original = readFileSync(frontPath);
    const { width, height } = await sharp(original).metadata();
    if (width !== W || height !== H) throw new Error(`${card.id}: the approved front is ${width} × ${height}, not ${W} × ${H}`);
    const front = withoutMetadata(original);
    writeFileSync(join(PUB, `card/${card.id}.jpg`), front);
    await sharp(front).resize(960, 1024, { fit: 'fill', kernel: 'lanczos3' }).jpeg(jpeg(86)).toFile(join(PUB, `${card.id}.jpg`));
    await sharp(front).resize(360, 384, { fit: 'fill', kernel: 'lanczos3' }).jpeg(jpeg(82)).toFile(join(PUB, `${card.id}-thumb.jpg`));
    if (page) {
      writeFileSync(scratch, linkPage(card, pathToFileURL(join(PUB, `card/${card.id}.jpg`))));
      await page.goto(pathToFileURL(scratch).href, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(250);
      const hand = await page.evaluate(() => document.fonts.check("50px 'Nothing You Could Do'"));
      if (!hand) throw new Error(`${card.id}: the hand font did not load (it comes from Google Fonts)`);
      const png = await page.screenshot({ type: 'png' });
      await sharp(png).jpeg({ quality: 86, mozjpeg: true }).toFile(join(PUB, `share/${card.id}-link.jpg`));
    }
    console.log(card.id, 'done');
  }
} finally {
  if (browser) await browser.close();
  if (existsSync(scratch)) rmSync(scratch);
}
