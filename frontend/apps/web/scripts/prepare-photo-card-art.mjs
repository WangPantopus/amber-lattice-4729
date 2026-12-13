// ============================================================
// The year-round photo card's stock picture files (design `photo-card`, December 13): what every app draws where the
// card's own front (the sender's photo) isn't drawn: lists, a covered photo, builds from before the card, its email.
//
//   public/holiday-cards/photo-card.jpg              960 × 1056
//   public/holiday-cards/photo-card-thumb.jpg        360 × 396
//   public/holiday-cards/card/photo-card.jpg         1086 × 1195
//   public/holiday-cards/share/photo-card-link.jpg   1200 × 630: the stock picture on the open cream envelope
//
//   node frontend/apps/web/scripts/prepare-photo-card-art.mjs [--picture <the founder's 960 × 1056 picture>]
//
// With no --picture it makes the PLACEHOLDER: plain cream linen, from the card paper already here
// (public/holiday-cards/table/paper.webp over the card's paper colour), with no picture, season or words on it. When
// the founder's picture arrives, run it again with --picture and commit the four files it rewrites.
// The link picture is laid out as the other cards' (prepare-card-art.mjs), on the card's cloth, with no line under the
// picture: the card prints the year it was sent there, and one file serves every year.
// ============================================================

import { readFileSync, writeFileSync, rmSync } from 'node:fs';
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
const ID = 'photo-card';
const PAPER = '#f7f0e2';
const TABLE = '#3b4c6e';
const CAPTION = 'A note for you';

const args = process.argv.slice(2);
const given = args.includes('--picture') ? resolve(args[args.indexOf('--picture') + 1]) : null;
const art = (name) => pathToFileURL(join(PUB, `table/${name}`));
const jpeg = (quality) => ({ quality, mozjpeg: true, progressive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const scratch = join(tmpdir(), `pantopus-photo-card-art-${process.pid}.html`);
const shot = async (html, width, height) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  writeFileSync(scratch, html);
  await page.goto(pathToFileURL(scratch).href, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const png = await page.screenshot({ type: 'png' });
  await page.close();
  return png;
};

try {
  // The stock picture, 1086 × 1195 first (the table's card art), the two smaller ones from it.
  const full = given
    ? await sharp(readFileSync(given)).resize(1086, 1195, { fit: 'cover', kernel: 'lanczos3' }).png().toBuffer()
    : await shot(`<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;width:1086px;height:1195px;overflow:hidden}
  .linen{position:absolute;inset:0;background:${PAPER} url(${art('paper.webp')});background-size:420px;background-blend-mode:multiply}
  .weave{position:absolute;inset:0;opacity:.5;background:
    repeating-linear-gradient(0deg,rgba(120,96,56,.05) 0 1px,transparent 1px 4px),
    repeating-linear-gradient(90deg,rgba(120,96,56,.05) 0 1px,transparent 1px 4px)}
  .shade{position:absolute;inset:0;box-shadow:inset 0 0 120px rgba(110,80,30,.12)}
</style></head><body><div class="linen"></div><div class="weave"></div><div class="shade"></div></body></html>`, 1086, 1195);
  await sharp(full).jpeg(jpeg(88)).toFile(join(PUB, `card/${ID}.jpg`));
  await sharp(full).resize(960, 1056, { fit: 'fill', kernel: 'lanczos3' }).jpeg(jpeg(86)).toFile(join(PUB, `${ID}.jpg`));
  await sharp(full).resize(360, 396, { fit: 'fill', kernel: 'lanczos3' }).jpeg(jpeg(82)).toFile(join(PUB, `${ID}-thumb.jpg`));

  // The link picture: the card on its open cream envelope on the cloth, as the other cards' link pictures.
  const env = (name) => art(`cream-env-${name}.webp`);
  const link = await shot(`<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Nothing+You+Could+Do&display=block" rel="stylesheet">
<style>
  html,body{margin:0;width:1200px;height:630px;overflow:hidden}
  .scene{position:absolute;inset:0;background:${TABLE} url(${art('table-cloth.webp')}) center/cover;background-blend-mode:multiply}
  .light{position:absolute;inset:-40px;background:url(${art('light.webp')}) center/100% 100%;mix-blend-mode:soft-light;opacity:.88}
  .vig{position:absolute;inset:0;background:radial-gradient(120% 88% at 46% 40%,rgba(0,0,0,0) 44%,rgba(6,3,4,.46) 100%)}
  .lying{position:absolute;left:80px;top:126px;width:410px}
  .open{position:absolute;left:-.6%;top:-2%;width:101.2%;aspect-ratio:1200/1392;transform:rotate(3.2deg);filter:drop-shadow(2px 5px 7px rgba(0,0,0,.5))}
  .open img{position:absolute;left:0;top:0;width:100%;height:100%;display:block}
  .open img.flapIn{top:-36.78%;height:auto;aspect-ratio:1200/512}
  .card{position:relative;transform:rotate(-3deg);filter:drop-shadow(1px 2px 3px rgba(0,0,0,.42)) drop-shadow(3px 6px 14px rgba(0,0,0,.45))}
  .face{position:relative;width:100%;aspect-ratio:5/6;container-type:inline-size;background:${PAPER} url(${art('paper.webp')});background-size:60cqw;background-blend-mode:multiply;border-radius:.7cqw;overflow:hidden}
  .face>img.picture{position:absolute;left:1.7cqw;top:1.7cqw;width:96.6cqw;height:103cqw;object-fit:cover;box-shadow:0 0 0 .5px rgba(70,50,20,.25)}
  .cap{position:absolute;left:4.2cqw;top:108.6cqw;color:#1d2b63;white-space:nowrap;line-height:1;font:4.8cqw/1 'Nothing You Could Do',cursive}
  .pm{position:absolute;left:77.5cqw;top:106.2cqw;width:20cqw;height:auto;transform:rotate(-3deg);opacity:.9}
  .edges{position:absolute;inset:0;box-shadow:inset 0 0 2.6cqw rgba(110,80,30,.2)}
  .words{position:absolute;left:588px;right:44px;top:110px;color:#f6ecd9}
  .words h1{margin:0;font:400 50px/1.15 'Nothing You Could Do',cursive;text-shadow:0 2px 10px rgba(0,0,0,.35)}
  .words .post{margin-top:38px;font:600 23px/1 Georgia,serif;letter-spacing:.22em;color:#d8b76f}
  .words p{margin:24px 0 0;font:400 25px/1.5 Georgia,serif;color:rgba(246,236,217,.92)}
</style></head><body><div class="scene"></div><div class="light"></div><div class="vig"></div>
<div class="lying"><div class="open"><img class="flapIn" src="${env('flap-in')}"><img src="${env('inside')}"><img src="${env('pocket-shadow')}"><img src="${env('pocket')}"></div>
<div class="card"><div class="face"><img class="picture" src="${pathToFileURL(join(PUB, `card/${ID}.jpg`))}"><div class="cap">${CAPTION}</div>
<img class="pm" src="${art('postmark-blank.webp')}"><div class="edges"></div></div></div></div>
<div class="words"><h1>${CAPTION}</h1><div class="post">PANTOPUS POST</div><p>A photo card that feels like real mail.<br>Send one at pantopus.com/cards</p></div>
</body></html>`, 1200, 630);
  await sharp(link).jpeg({ quality: 86, mozjpeg: true }).toFile(join(PUB, `share/${ID}-link.jpg`));
  console.log(given ? `Made the four ${ID} pictures from ${given}` : `Made the four ${ID} PLACEHOLDER pictures (plain cream linen)`);
} finally {
  await browser.close();
  rmSync(scratch, { force: true });
}
