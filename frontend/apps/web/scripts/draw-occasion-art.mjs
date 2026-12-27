// ============================================================
// The drawn pictures of the cards for other days than Christmas (docs/product/any-day-cards-2026-12-22), all from the
// plain shapes below, so a new occasion's art is a stamp and a porch here and a run of this file. For each occasion:
//
//   public/holiday-cards/card/<design>.jpg        a card's front, 1214 × 1295: the stamp's picture (-01), a front door (-02)
//   public/holiday-cards/<design>.jpg, -thumb.jpg 960 × 1024 and 360 × 384
//   public/holiday-cards/table/stamp-<name>.webp  the stamp on its envelope, on the paper every other stamp has
//   public/holiday-cards/table/postmark-any.webp  the postmark without "CHRISTMAS"
//   public/holiday-cards/table/blush-env-*.webp   a valentine's envelope, from the cream one; mist-env-*: a sympathy card's, lined in slate
//   public/holiday-cards/table/wax-slate*.webp      and its seal, from the red one
//   public/holiday-cards/share/<name>-link.jpg    1200 × 630: what a message shows of the page, or of a card's link; `cards`: of /cards
//   public/holiday-cards/day/*.svg                the parts of the page a reader opens one on (DayScenes): cake, door, kiss
//
//   node frontend/apps/web/scripts/draw-occasion-art.mjs [--only birthday,thanks] [--out <folder>]
//
// The shapes were drawn by an AI (Claude), and the site says so under each ("Picture made with AI").
// ============================================================

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(web, 'package.json'));
const sharp = createRequire(require.resolve('next/package.json'))('sharp');
const { chromium } = require('@playwright/test');
const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const PUB = opt('--out') ? resolve(opt('--out')) : join(web, 'public/holiday-cards');
const TABLE = join(web, 'public/holiday-cards/table');
const only = opt('--only')?.split(',') ?? null;
const [W, H] = [1214, 1295];

// ---- Shapes ----
const flame = (x, y, h, outer = '#f6b73c', inner = '#fff0b8') =>
  `<path d="M${x} ${y - h}C${x + h * 0.5} ${y - h * 0.45} ${x + h * 0.42} ${y} ${x} ${y}C${x - h * 0.42} ${y} ${x - h * 0.5} ${y - h * 0.45} ${x} ${y - h}Z" fill="${outer}"/><path d="M${x} ${y - h * 0.58}C${x + h * 0.24} ${y - h * 0.28} ${x + h * 0.2} ${y} ${x} ${y}C${x - h * 0.2} ${y} ${x - h * 0.24} ${y - h * 0.28} ${x} ${y - h * 0.58}Z" fill="${inner}"/>`;
const HEART = 'M0 9.6C-10 2.6 -11.4 -3.2 -8.2 -6.6C-5.2 -9.8 -1.2 -8.2 0 -4.8C1.2 -8.2 5.2 -9.8 8.2 -6.6C11.4 -3.2 10 2.6 0 9.6Z';
const heart = (x, y, s, color) => `<path d="${HEART}" fill="${color}" transform="translate(${x} ${y}) scale(${s})"/>`;
const heartHalf = (x, y, s, color) => `<path d="M0 9.6C10 2.6 11.4 -3.2 8.2 -6.6C5.2 -9.8 1.2 -8.2 0 -4.8Z" fill="${color}" transform="translate(${x} ${y}) scale(${s})"/>`;
const burst = (x, y, r, n, color, w) => {
  const at = (a, k) => `${(x + Math.cos(a) * r * k).toFixed(2)} ${(y + Math.sin(a) * r * k).toFixed(2)}`;
  return Array.from({ length: n }, (_, i) => {
    const a = (Math.PI * 2 * i) / n;
    const k = i % 2 ? 0.72 : 1;
    const [dx, dy] = at(a, i % 2 ? 0.84 : 1.12).split(' ');
    return `<path d="M${at(a, 0.28)}L${at(a, k)}" stroke="${color}" stroke-width="${w}" stroke-linecap="round"/><circle cx="${dx}" cy="${dy}" r="${w * 0.55}" fill="${color}"/>`;
  }).join('');
};
const ground = (color) => `<rect width="36" height="46.5" fill="${color}"/>`;

// ---- The stamps: a 36 × 46.5 picture with a name along its foot; without the name it is a card's front ----
const STAMPS = {
  fireworks: { word: 'NEW YEAR', bar: '#0c1030', ink: '#f3ead6', art: `${ground('#1c2258')}
    ${burst(12.4, 11.6, 7.6, 16, '#f6d783', 0.72)}${burst(26.6, 8.6, 5, 14, '#f2947a', 0.6)}${burst(25, 20.4, 5.4, 14, '#cfe6f3', 0.6)}
    <path d="M0 31H4V27H9V31H13V25L16.4 22L20 25V31H22V28H27V31H36V46.5H0Z" fill="#0d1233"/><path d="M1.6 34H3V36H1.6ZM5.6 29H7V31H5.6ZM9.6 34H11V36H9.6ZM14.6 27H16V29H14.6ZM17.6 27H19V29H17.6ZM21 33.4H22.4V35.4H21ZM25 30H26.4V32H25ZM31.6 33.6H33V35.6H31.6Z" fill="#ffd98a"/>` },
  cake: { word: 'BIRTHDAY', bar: '#7a2a1a', ink: '#fff0d8', art: `${ground('#cf5f43')}
    ${flame(18, 9.6, 5.4)}<rect x="17.2" y="9.8" width="1.6" height="6" fill="#8fd0d8"/><path d="M17.2 11.4L18.8 10.4M17.2 13.6L18.8 12.6M17.2 15.6L18.8 14.7" stroke="#fff" stroke-width=".5"/>
    <rect x="10.6" y="15.8" width="14.8" height="8.4" rx="1" fill="#fff0d8"/><path d="M10.6 17C10.6 16.2 11 15.8 11.6 15.8H24.4C25 15.8 25.4 16.2 25.4 17V18.4C25.4 20 23.4 20 23.4 18.6C23.4 21.4 21 21.4 21 18.8C21 20.2 18.8 20.4 18.8 18.6C18.8 22 16.2 22 16.2 18.8C16.2 20.4 13.8 20.4 13.8 18.6C13.8 20.6 10.6 20.6 10.6 18.6Z" fill="#f4a7a7"/>
    <rect x="6.4" y="24.2" width="23.2" height="10" rx="1" fill="#ffe2b8"/><path d="M6.4 25.4C6.4 24.6 6.8 24.2 7.4 24.2H28.6C29.2 24.2 29.6 24.6 29.6 25.4V26.8C29.6 28.6 27.2 28.6 27.2 26.8C27.2 30 24.4 30 24.4 27C24.4 28.6 21.8 28.8 21.8 26.8C21.8 29.6 19 29.6 19 27C19 28.8 16.2 28.8 16.2 26.8C16.2 30.4 13.2 30.4 13.2 27C13.2 28.6 10.4 28.6 10.4 26.8C10.4 29 6.4 29 6.4 26.8Z" fill="#8c3158"/><path d="M3.4 34.2H32.6V36.2H3.4Z" fill="#f6d783"/>` },
  jam: { word: 'THANK YOU', bar: '#6b2233', ink: '#ffeccc', art: `${ground('#e2b04a')}
    <path d="M9.4 14.4H26.6C28.4 15.6 29 17.4 29 19.4V31.4C29 33.4 27.6 34.8 25.6 34.8H10.4C8.4 34.8 7 33.4 7 31.4V19.4C7 17.4 7.6 15.6 9.4 14.4Z" fill="#a82b41"/><path d="M18 14.4H26.6C28.4 15.6 29 17.4 29 19.4V31.4C29 33.4 27.6 34.8 25.6 34.8H18Z" fill="#8c2036"/>
    <path d="M8 8.4H28C28.8 10.4 28.8 12.6 28 14.8H8C7.2 12.6 7.2 10.4 8 8.4Z" fill="#fff6e6"/><path d="M10.4 8.4H12.8V14.8H10.4ZM15.2 8.4H17.6V14.8H15.2ZM20 8.4H22.4V14.8H20ZM24.8 8.4H27.2V14.8H24.8Z" fill="#c9455a"/><path d="M8 10.6H28.4V12.4H7.6Z" fill="#c9455a" opacity=".55"/>
    <rect x="11" y="20" width="14" height="9.4" rx=".6" fill="#fff6e6"/>${heart(18, 24.3, 0.34, '#a82b41')}` },
  house: { word: 'WE’VE MOVED', small: true, bar: '#1c3f63', ink: '#fff0c4', art: `${ground('#2f6391')}
    <path d="M24 6.6C22.6 5 25.4 4 24 2.2" fill="none" stroke="#dbe9f4" stroke-width="1" stroke-linecap="round"/><path d="M22.4 8.6H26V15H22.4Z" fill="#a8482f"/><path d="M18 7L32.4 19.4H3.6Z" fill="#c4583a"/><path d="M6.6 19.4H29.4V35H6.6Z" fill="#f2c14b"/><path d="M18 7L32.4 19.4H29.4L18 9.8L6.6 19.4H3.6Z" fill="#a8482f"/>
    <path d="M14.8 25H21.2V35H14.8Z" fill="#1f6d5b"/><circle cx="20" cy="30.4" r=".5" fill="#fff0c4"/><path d="M8.6 23H12.8V28H8.6ZM23.2 23H27.4V28H23.2Z" fill="#fff6dc"/><path d="M10.7 23V28M8.6 25.5H12.8M25.3 23V28M23.2 25.5H27.4" stroke="#a8482f" stroke-width=".5"/><circle cx="18" cy="16" r="1.8" fill="#fff6dc"/><path d="M0 35H36V46.5H0Z" fill="#4c8a4a"/>` },
  heart: { word: 'VALENTINE', bar: '#7c1d33', ink: '#ffe3dc', art: `${ground('#b5384f')}
    ${heart(18, 19.4, 1.24, '#ffd9cf')}${heartHalf(18, 19.4, 1.24, '#f6b9ae')}${heart(18, 19.1, 0.76, '#b5384f')}${heart(18, 18.9, 0.39, '#ffd9cf')}
    ${heart(4.6, 7.4, 0.17, '#e98f8c')}${heart(31.2, 6.6, 0.2, '#e98f8c')}${heart(5, 33.2, 0.2, '#e98f8c')}${heart(30.8, 33.8, 0.17, '#e98f8c')}` },
  // Christmas cards wear "PANTOPUS POST" stamps; this one is theirs on the sheet of every occasion (/cards).
  christmas: { word: 'CHRISTMAS', bar: '#0a3d5c', ink: '#eaf3f8', art: `${ground('#0f5678')}<path d="M0 40V33.6Q18 28.6 36 33.6V40Z" fill="#0b4766"/><circle cx="26.4" cy="8.8" r="3.2" fill="#f6d783"/>
    ${[[5, 5.4], [11.6, 3.4], [31.6, 16.6], [4.2, 15.8], [30.6, 25.4], [6.4, 25.6], [19.4, 4.4]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r=".42" fill="#dcebf3"/>`).join('')}
    <path d="M18 6.6L23.6 15.6H21.4L26.4 23.6H23.6L29 33.4H7L12.4 23.6H9.6L14.6 15.6H12.4Z" fill="#e8f1f5"/><path d="M18 6.6L23.6 15.6H21.4L26.4 23.6H23.6L29 33.4H18Z" fill="#bcd3df"/><path d="M16.6 33.4H19.4V36.6H16.6Z" fill="#7c5438"/>` },
  // The animal changes every year; so does the one on the red envelopes (draw-red-envelopes.mjs).
  goat: { word: 'LUNAR NEW YEAR', small: true, bar: '#7d1219', ink: '#f7dc9a', art: `${ground('#b4222b')}
    <circle cx="18" cy="19.5" r="13.4" fill="#efc15a"/><circle cx="18" cy="19.5" r="13.4" fill="none" stroke="#f9dfa0" stroke-width=".5"/><path d="M-1 42C6 32.5 12 31.4 18 32.6C25 34 31 33.4 37 37V47H-1Z" fill="#8c1620"/>
    <g transform="translate(0 1)"><path d="M9.8 18.6C11 16.4 14 15.7 17.6 16C20.6 16.2 22 15.3 22.8 13.2L23.4 11.6C24.2 10.2 25.8 9.9 27 10.8L29.2 12.8C29.7 13.4 29.4 14.3 28.6 14.4L26.8 14.6C26.9 17.6 26 21.2 23.6 23.2L23.8 32.2H21.7L21 24.6C18.6 25.2 16 25.1 13.9 24.5L13.1 32.4H11L10.9 24.2C9.4 22.7 8.9 20.4 9.8 18.6Z" fill="#fdf3dc"/><path d="M14.4 24.6L15.6 31.8H13.9L13.2 26ZM19.8 24.6L19.6 31.8H18L18.3 24.8Z" fill="#e6d3ab"/><path d="M27 14.6L26.4 17.6L25.4 14.7Z" fill="#fdf3dc"/><path d="M9.9 18.4L7.9 17.2L9.4 20.4Z" fill="#fdf3dc"/><path d="M24.4 10.6C23.4 8.2 21.4 7 19 7.4C20.6 8 21.8 9.4 22.4 11.6Z" fill="#8a5a2a"/><circle cx="25.9" cy="12.2" r=".42" fill="#3a2418"/></g>` },
  // For someone who has lost a person: one candle, and nothing else.
  candle: { word: 'WITH SYMPATHY', small: true, bar: '#2f3742', ink: '#ece6d8', art: `${ground('#566272')}
    <circle cx="18" cy="14.4" r="10.4" fill="#69768a"/><circle cx="18" cy="14.4" r="6.6" fill="#8390a3"/>${flame(18, 18.2, 7.4, '#f2cf86', '#fff7dc')}<rect x="14.6" y="19" width="6.8" height="16" fill="#efe8d8"/><path d="M18 19H21.4V35H18Z" fill="#dcd3be"/>
    <path d="M14.6 19C14.6 21.6 16.2 21.4 16.2 19ZM18.8 19C18.8 22.6 20.8 22.4 20.8 19Z" fill="#fbf7ec"/><path d="M9.6 35H26.4V37.2H9.6Z" fill="#39434f"/>` },
  // For whatever has no stamp of its own: a pencil, and a line just begun.
  pencil: { word: 'FOR YOU', light: true, bar: '#2b3f63', ink: '#fdf3dc', art: `${ground('#f3e8cf')}
    <path d="M4 31C6.7 27.6 8.1 33.6 10.7 30.4C12.9 27.8 13.6 33 16 30.6" fill="none" stroke="#2b3f63" stroke-width="1" stroke-linecap="round"/><path d="M19.4 31H31.6" stroke="#cdbb94" stroke-width=".8" stroke-dasharray="1.6 1.45"/>
    <g transform="translate(16.8 29.6) rotate(33)"><path d="M0 0L-2.7 -7.4H2.7Z" fill="#d9b25c"/><path d="M0 0L-.7 -2.2H.7Z" fill="#2b3f63"/><path d="M-2.7 -7.4H2.7V-22.6H-2.7Z" fill="#c4583a"/><path d="M0 -7.4H2.7V-22.6H0Z" fill="#a8482f"/><path d="M-2.7 -20.4H2.7V-18.8H-2.7Z" fill="#f2c14b"/><path d="M-2.7 -22.6H2.7V-25.2Q2.7 -26.4 0 -26.4T-2.7 -25.2Z" fill="#2b3f63"/></g>` },
};

// ---- A front door, 404 × 430: the wall, the door in its frame, the step and the mat ----
const panel = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="rgba(0,0,0,.10)"/><path d="M${x} ${y + h}V${y}H${x + w}" fill="none" stroke="rgba(0,0,0,.32)" stroke-width="1.8"/><path d="M${x + w} ${y}V${y + h}H${x}" fill="none" stroke="rgba(255,255,255,.24)" stroke-width="1.8"/>`;
const fern = (x, pot, leaf, dark) => `<g transform="translate(${x} 0)"><g fill="none" stroke-linecap="round" stroke-width="7">${[[-30, 292, 1], [-20, 268, 0], [-6, 254, 1], [10, 256, 0], [24, 272, 1], [32, 296, 0]].map(([dx, y, k]) => `<path d="M0 346Q${dx * 0.35} ${y + 34} ${dx} ${y}" stroke="${k ? leaf : dark}"/>`).join('')}</g><path d="M-24 340H24L18 392H-18Z" fill="${pot}"/><path d="M0 340H24L18 392H0Z" fill="rgba(0,0,0,.13)"/><rect x="-27" y="334" width="54" height="11" rx="2" fill="${pot}"/><rect x="-27" y="342" width="54" height="3" fill="rgba(0,0,0,.16)"/></g>`;
const box = (x, y, w, h, c = '#d2a368') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/><rect x="${x + w * 0.62}" y="${y}" width="${w * 0.38}" height="${h}" fill="rgba(0,0,0,.08)"/><rect x="${x + w / 2 - 5}" y="${y}" width="10" height="${h * 0.42}" fill="#efd9ae"/><path d="M${x} ${y + 1}H${x + w}" stroke="rgba(0,0,0,.18)" stroke-width="2"/>`;
const balloon = (x, y, c, to) => `<path d="M${x} ${y + 27}Q${(x + to[0]) / 2 + 6} ${(y + to[1]) / 2 + 20} ${to[0]} ${to[1]}" stroke="#f7efdc" stroke-width="1.5" fill="none"/><path d="M${x - 4} ${y + 31}L${x} ${y + 25}L${x + 4} ${y + 31}Z" fill="${c}"/><ellipse cx="${x}" cy="${y}" rx="21" ry="26" fill="${c}"/><path d="M${x + 3} ${y - 25.6}A21 26 0 0 1 ${x + 3} ${y + 25.6}A30 34 0 0 0 ${x + 3} ${y - 25.6}Z" fill="rgba(0,0,0,.10)"/><ellipse cx="${x - 8}" cy="${y - 10}" rx="4" ry="7" fill="rgba(255,255,255,.42)" transform="rotate(20 ${x - 8} ${y - 10})"/>`;
function porch({ wall, line, trim = '#fff6e6', door, number, mat = 'WELCOME', dress = '', left = '', right = '', onMat = '', key = false, over = '' }) {
  return `<rect width="404" height="430" fill="${wall}"/><path d="${Array.from({ length: 20 }, (_, i) => `M0 ${i * 20 + 12}H404`).join('')}" stroke="${line}" stroke-width="2.4"/>
  <rect x="106" y="16" width="192" height="15" fill="${trim}"/><path d="M106 31H298" stroke="rgba(0,0,0,.24)" stroke-width="2.4"/><rect x="112" y="31" width="180" height="351" fill="${trim}"/><path d="M127 382V46H277V382" fill="none" stroke="rgba(0,0,0,.2)" stroke-width="2"/>
  <rect x="128" y="47" width="148" height="335" fill="${door}"/>${panel(142, 61, 52, 116)}${panel(210, 61, 52, 116)}${panel(142, 254, 52, 112)}${panel(210, 254, 52, 112)}<path d="M202 47H276V382H202Z" fill="rgba(0,0,0,.09)"/>
  <rect x="158" y="201" width="88" height="29" rx="4" fill="#cf9f2f"/><rect x="159.6" y="202.6" width="84.8" height="25.8" rx="3" fill="#f0cf7c"/><rect x="166" y="209" width="72" height="13" rx="2.4" fill="#e2b954"/><rect x="166" y="209" width="72" height="4" rx="2" fill="#f9e3a6"/>
  <circle cx="262" cy="241" r="7" fill="#cf9f2f"/><circle cx="260.4" cy="239.4" r="3.8" fill="#f7e0a0"/>${key ? '<circle cx="262" cy="262" r="4.6" fill="#cf9f2f"/><circle cx="262" cy="262" r="1.7" fill="#3a2a12"/><g transform="translate(262 262)"><path d="M0 0V22" stroke="#f0cf7c" stroke-width="4.4"/><circle cx="0" cy="31" r="9" fill="none" stroke="#f0cf7c" stroke-width="4.6"/><path d="M0 40C-3 50 5 54 1 64" stroke="#c0392f" stroke-width="1.8" fill="none"/><path d="M-7 63H9L12 86H-10Z" fill="#c0392f"/><circle cx="1" cy="69" r="2" fill="#fff6e6"/></g>' : ''}
  <g transform="translate(202 ${dress ? 192 : 128})" font-family="Georgia,'Times New Roman',serif" font-weight="700" font-size="${dress ? 27 : 46}" text-anchor="middle" letter-spacing="2"><text x="1.4" y="2" fill="rgba(60,40,8,.7)">${number}</text><text fill="#f0cf7c">${number}</text></g>${dress}
  <path d="M342 104H360L356 138H346Z" fill="#ffe7a6"/><path d="M338 104L351 91L364 104ZM345 138H357V143H345ZM349.4 84H352.6V92H349.4Z" fill="#2a2520"/><path d="M336 82H352" stroke="#2a2520" stroke-width="3"/>
  <rect x="0" y="404" width="404" height="26" fill="#8f8675"/><rect x="60" y="382" width="284" height="24" fill="#b9b1a0"/><rect x="60" y="382" width="284" height="7" fill="#d3cbb9"/>
  <path d="M136 388H268L282 420H122Z" fill="#7a5a3a"/><path d="M141 392H263L274 416H130Z" fill="none" stroke="#c7a878" stroke-width="1.6"/><text x="202" y="410" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="${mat.length > 9 ? 11 : 13.6}" letter-spacing="3" fill="#ecd9b0">${mat}</text>${left}${right}${onMat}${over}`;
}
const present = '<g transform="translate(66 330)"><rect width="58" height="62" fill="#e2b04a"/><rect x="29" width="29" height="62" fill="rgba(0,0,0,.09)"/><rect x="-4" y="-6" width="66" height="15" fill="#edc05e"/><rect x="24" y="-6" width="11" height="68" fill="#c0392f"/><path d="M29 -6C14 -28 -2 -20 6 -8ZM29 -6C44 -28 60 -20 52 -8Z" fill="#c0392f"/><path d="M29 -6C20 -18 12 -18 12 -11ZM29 -6C38 -18 46 -18 46 -11Z" fill="#8f261f"/></g>';
const jar = '<g transform="translate(202 322) scale(2.5)"><path d="M-12 5H12C14 6.4 15 8.4 15 10.6V24C15 26.6 13.4 28 11 28H-11C-13.4 28 -15 26.6 -15 24V10.6C-15 8.4 -14 6.4 -12 5Z" fill="#a82b41"/><path d="M0 5H12C14 6.4 15 8.4 15 10.6V24C15 26.6 13.4 28 11 28H0Z" fill="#8c2036"/><path d="M-14 -3H14C15 0 15 3 14 6H-14C-15 3 -15 0 -14 -3Z" fill="#fff6e6"/><path d="M-10.6 -3H-7V6H-10.6ZM-3.6 -3H0V6H-3.6ZM3.4 -3H7V6H3.4ZM10.4 -3H13.6V6H10.4Z" fill="#c9455a"/><path d="M-14.6 .4H14.6V3H-14.6Z" fill="#c9455a" opacity=".5"/><rect x="-9" y="11" width="18" height="11.4" rx=".8" fill="#fff6e6"/><path d="M-5.4 14.8H5.4M-5.4 18H2.6" stroke="#a82b41" stroke-width="1.3" stroke-linecap="round"/></g>';
const roses = `<g transform="translate(74 0)"><path d="M-24 340H24L18 392H-18Z" fill="#7c3f34"/><path d="M0 340H24L18 392H0Z" fill="rgba(0,0,0,.14)"/><rect x="-27" y="334" width="54" height="11" rx="2" fill="#7c3f34"/><path d="M-4 336C-30 320 -34 296 -22 280C-8 262 14 264 24 282C34 300 26 326 4 336Z" fill="#3f7a4a"/><path d="M4 336C26 326 34 300 24 282C18 271 8 266 0 266V336Z" fill="rgba(0,0,0,.12)"/>${[[-16, 288], [4, 276], [18, 296], [-6, 306], [12, 318], [-20, 312]].map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="9" fill="${i % 2 ? '#d94a5c' : '#f0a3a3'}"/><path d="M${x - 5} ${y}A5 5 0 0 1 ${x + 5} ${y}M${x - 2.4} ${y + 1}A2.4 2.4 0 0 0 ${x + 2.4} ${y + 1}" stroke="rgba(80,10,20,.38)" stroke-width="1.8" fill="none"/>`).join('')}</g>`;
// Supper left on the step, under its lid, on a folded cloth.
const supper = `<g transform="translate(202 402)"><ellipse cy="1" rx="78" ry="8" fill="rgba(0,0,0,.26)"/><path d="M-70 -9H62L74 3H-62Z" fill="#e9e3d3"/><path d="M-58 -9L-49 3M-44 -9L-35 3M44 -9L55 3M52 -9L63 3" stroke="#8d9aa6" stroke-width="3"/>
  <path d="M-58 -31H-70Q-75 -31 -75 -26.5Q-75 -22 -70 -22H-56ZM58 -31H70Q75 -31 75 -26.5Q75 -22 70 -22H56Z" fill="#a9573f"/><path d="M-58 -39H58L50 -9Q49 -4 43 -4H-43Q-49 -4 -50 -9Z" fill="#c06a4c"/><path d="M4 -39H58L50 -9Q49 -4 43 -4H4Z" fill="rgba(60,16,8,.12)"/><rect x="-62" y="-44" width="124" height="8" rx="4" fill="#d98a6a"/>
  <path d="M-55 -44Q-48 -70 0 -72Q48 -70 55 -44Z" fill="#cb7655"/><path d="M4 -72Q48 -70 55 -44H4Z" fill="rgba(60,16,8,.1)"/><path d="M-41 -52Q-32 -62 -8 -65" fill="none" stroke="#eab49c" stroke-width="3" stroke-linecap="round"/><ellipse cy="-74" rx="10" ry="6" fill="#a9573f"/><ellipse cy="-76" rx="7.4" ry="3.6" fill="#d98a6a"/></g>`;
// Evening: all of it darker, but the lamp by the door.
const evening = `<rect x="-60" width="960" height="430" fill="#1a2438" opacity=".38"/><defs><radialGradient id="lamp"><stop offset="0" stop-color="#ffdf9a" stop-opacity=".78"/><stop offset=".3" stop-color="#ffcf80" stop-opacity=".3"/><stop offset="1" stop-color="#ffcf80" stop-opacity="0"/></radialGradient></defs><circle cx="351" cy="121" r="170" fill="url(#lamp)"/><path d="M342 104H360L356 138H346Z" fill="#fff3cc"/>`;
// A note taped to the door, with the pencil it was written with.
const doorNote = `<g transform="rotate(-2.4 202 116)"><rect x="165" y="70" width="74" height="90" fill="rgba(0,0,0,.22)" transform="translate(2.4 3)"/><rect x="165" y="70" width="74" height="90" fill="#fff6e6"/><path d="M174 92C180 86 184 98 190 91C195 85.6 198 97 204 91C209 86 212 96 217 91M174 106H229M174 118H226M174 130H206" fill="none" stroke="#2b3f63" stroke-width="2.6" stroke-linecap="round"/>${heart(222, 143, 0.62, '#c4583a')}<rect x="188" y="62" width="28" height="13" fill="#f0cf7c" opacity=".86" transform="rotate(4 202 68)"/></g>`;
const PORCHES = {
  'birthday-02': { wall: '#a9bccb', line: '#95abbc', door: '#1f4a6b', number: '16', mat: 'MAKE A WISH', dress: `${balloon(166, 104, '#e4654a', [202, 166])}${balloon(238, 98, '#f2c14b', [202, 166])}${balloon(202, 76, '#5fb0b8', [202, 166])}`, left: present, right: fern(336, '#b5583a', '#5f9a5c', '#467e4b') },
  'thanks-02': { wall: '#ead9b8', line: '#d9c69f', door: '#8c2f2a', number: '58', left: fern(68, '#4d7487', '#6aa062', '#4d8450'), right: '', onMat: jar },
  'moved-02': { wall: '#b9c7ab', line: '#a5b596', door: '#1f6d5b', number: '214', mat: 'HELLO', key: true, left: `${box(16, 330, 74, 62)}${box(28, 278, 54, 52, '#dcb37a')}`, right: fern(338, '#d9d2c0', '#5f9a5c', '#467e4b') },
  'any-occasion-02': { wall: '#d9cdb6', line: '#c7b99d', door: '#2b3f63', number: '33', dress: doorNote, left: fern(68, '#c4583a', '#6aa062', '#4d8450') },
  'sympathy-02': { wall: '#a3adb6', line: '#929da8', trim: '#ece9e0', door: '#3c4d60', number: '41', mat: '', onMat: supper, over: evening },
  'valentines-02': { wall: '#e3b9a4', line: '#d2a48e', door: '#9c2436', number: '7', dress: `<g transform="translate(202 112) scale(4.6)"><path d="${HEART}" fill="none" stroke="#f3a9a6" stroke-width="3.1"/><path d="${HEART}" fill="none" stroke="#fff0ea" stroke-width="1" stroke-dasharray="1.2 1.9"/></g>`, left: roses, right: '' },
};

// ---- The page a card is opened on: each part that moves is a file of its own ----
const svg = (box, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${body}</svg>`;
const tidy = (text) => text.replace(/\n\s*/g, '').replace(/(\d+\.\d{3})\d+/g, '$1');
// The cake without its flame, which the page lights.
const cakeOnly = STAMPS.cake.art.slice(STAMPS.cake.art.indexOf('<rect x="17.2"'));
const hall = `<rect x="128" y="47" width="148" height="335" fill="#f3c987"/><path d="M128 47H276V330H128Z" fill="#f7d79c"/><path d="M128 330H276V382H128Z" fill="#a86f3f"/><path d="M128 330H276" stroke="#8d5a31" stroke-width="3"/>
  <path d="M202 47V96" stroke="#5b3b22" stroke-width="2.4"/><path d="M182 118C182 104 190 96 202 96C214 96 222 104 222 118Z" fill="#c4583a"/><ellipse cx="202" cy="119" rx="13" ry="5" fill="#fff6dc"/><path d="M182 118L150 330H254L222 118Z" fill="#fff3cf" opacity=".34"/>
  <rect x="146" y="152" width="36" height="46" fill="#fff6e6"/><rect x="151" y="157" width="26" height="36" fill="#5fa0ad"/><path d="M151 193V180L160 170L168 180L173 175L177 180V193Z" fill="#3f7a4a"/>
  ${box(214, 280, 54, 62)}${box(222, 238, 40, 42, '#dcb37a')}${box(140, 306, 46, 40, '#dcb37a')}`;
const leaf = `<rect x="128" y="47" width="148" height="335" fill="#1f6d5b"/>${panel(142, 61, 52, 116)}${panel(210, 61, 52, 116)}${panel(142, 254, 52, 112)}${panel(210, 254, 52, 112)}<path d="M202 47H276V382H202Z" fill="rgba(0,0,0,.09)"/>
  <rect x="158" y="201" width="88" height="29" rx="4" fill="#cf9f2f"/><rect x="159.6" y="202.6" width="84.8" height="25.8" rx="3" fill="#f0cf7c"/><rect x="166" y="209" width="72" height="13" rx="2.4" fill="#e2b954"/><rect x="166" y="209" width="72" height="4" rx="2" fill="#f9e3a6"/>
  <circle cx="262" cy="241" r="7" fill="#cf9f2f"/><circle cx="260.4" cy="239.4" r="3.8" fill="#f7e0a0"/><circle cx="262" cy="268" r="7" fill="#cf9f2f"/><circle cx="262" cy="268" r="4.6" fill="#8a6419"/>`;
// The porch with its door gone: the lit hall stands where it was.
const openPorch = porch({ ...PORCHES['moved-02'], number: '', key: false, wall: 'none', line: 'none' })
  .replace(/<rect width="404" height="430" fill="none"\/><path d="[^"]*" stroke="none" stroke-width="2.4"\/>/, '')
  .replace(/<rect x="128" y="47" width="148" height="335" fill="#1f6d5b"\/>[\s\S]*?(?=<path d="M342 104)/, hall)
  .replace(/<rect x="0" y="404" width="404" height="26" fill="#8f8675"\/>/, '');
const pennant = (x, y, c, turn) => `<path d="M-15 0H15L0 34Z" fill="${c}" transform="translate(${x} ${y}) rotate(${turn})"/>`;
const bunting = Array.from({ length: 13 }, (_, i) => { const t = i / 12; const y = 8 + 150 * t * (1 - t); return pennant(24 + t * 552, y, ['#e4654a', '#f2c14b', '#5fb0b8', '#fff0d8', '#c95f86'][i % 5], (0.5 - t) * 24); }).join('');
const lips = `<path d="M2 19C12 9 23 1 33 4.4C38.6 6.3 40.6 9.6 45 9.6C49.4 9.6 51.4 6.3 57 4.4C67 1 78 9 88 19C77 22.4 62 20.6 45 22.6C28 20.6 13 22.4 2 19Z"/><path d="M6 23C20 26.8 31 25.8 45 27C59 25.8 70 26.8 84 23C78 38.6 62 47.6 45 47.6C28 47.6 12 38.6 6 23Z"/>`;
const creases = [[20, 8, 22, 18], [27, 5, 29, 19], [34, 7, 35, 20], [41, 10, 41, 21], [49, 10, 49, 21], [56, 7, 55, 20], [63, 5, 61, 19], [70, 8, 68, 18], [22, 27, 25, 37], [30, 28, 32, 43], [38, 29, 39, 45], [46, 29, 46, 46], [54, 29, 53, 45], [61, 28, 59, 43], [68, 27, 65, 37]].map(([a, b, c, d]) => `M${a} ${b}L${c} ${d}`).join('');
const DAY_PARTS = {
  cake: svg('1.4 9.4 33.2 27.6', `${cakeOnly}<path d="M18 15.8H24.4C25 15.8 25.4 16.2 25.4 17V24.2H28.6C29.2 24.2 29.6 24.6 29.6 25.4V34.2H18Z" fill="rgba(60,10,20,.07)"/>`),
  bunting: svg('0 0 600 90', `<path d="M0 0Q300 92 600 0" stroke="#fff0d8" stroke-width="2.4" fill="none" opacity=".8"/>${bunting}`),
  porch: svg('0 0 404 430', openPorch),
  door: svg('128 47 148 335', leaf),
  // The key seen from the front, its bow about the lock; the tag hangs from it.
  key: svg('-20 -14 40 76', `<rect x="-3" y="-13" width="6" height="26" rx="3" fill="#f0cf7c"/><rect x="-3" y="-13" width="3" height="26" rx="1.5" fill="#fbe6a8"/><circle cy="15" r="9.6" fill="none" stroke="#f0cf7c" stroke-width="5"/><path d="M-9.6 15A9.6 9.6 0 0 1 0 5.4" fill="none" stroke="#fbe6a8" stroke-width="2"/>`),
  tag: svg('-14 0 28 48', `<path d="M0 0C-3 7 4 12 0 20" stroke="#c0392f" stroke-width="2" fill="none"/><path d="M-9 20H9L12 46H-12Z" fill="#c0392f"/><circle cy="26" r="2.4" fill="#fff6e6"/>`),
  kiss: svg('0 0 90 50', `<defs><filter id="k" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".22" numOctaves="2" seed="4" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="2.6"/></filter><filter id="w" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".5" numOctaves="2" seed="9"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 -3.4 2.5"/><feComposite in="SourceGraphic" operator="in"/></filter></defs><g filter="url(#k)" fill="#b81f33"><g filter="url(#w)">${lips}</g><g opacity=".72">${lips}</g></g><path d="${creases}" stroke="#ffb6bd" stroke-width=".8" stroke-linecap="round" opacity=".6"/>`),
};

const OCCASIONS = [
  { kind: 'christmas', stamp: 'christmas', fronts: [] },
  { kind: 'new_year', stamp: 'fireworks', fronts: [] },
  { kind: 'birthday', stamp: 'cake', fronts: ['birthday-01', 'birthday-02'], link: 'birthday' },
  { kind: 'thanks', stamp: 'jam', fronts: ['thanks-01', 'thanks-02'], link: 'thank-you' },
  { kind: 'moved', stamp: 'house', fronts: ['moved-01', 'moved-02'], link: 'weve-moved' },
  { kind: 'valentines', stamp: 'heart', fronts: ['valentines-01', 'valentines-02'], link: 'valentines-day', envelope: 'blush-' },
  { kind: 'lunar_new_year', stamp: 'goat', fronts: [] },
  { kind: 'sympathy', stamp: 'candle', fronts: ['sympathy-01', 'sympathy-02'], link: 'sympathy', envelope: 'mist-' },
  { kind: 'any_occasion', stamp: 'pencil', fronts: ['any-occasion-01', 'any-occasion-02'], link: 'any-occasion' },
];

// ---- Drawing ----
const data = (file) => `data:image/${file.endsWith('png') ? 'png' : 'webp'};base64,${readFileSync(join(TABLE, file)).toString('base64')}`;
const grain = (opacity, seed, freq = 0.82) => `<svg width="100%" height="100%" style="position:absolute;inset:0;opacity:${opacity}" aria-hidden="true"><filter id="g${seed}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="3" seed="${seed}"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 1.9 -.98"/></filter><rect width="100%" height="100%" filter="url(#g${seed})"/></svg>`;
// Large, soft flecks as well as fine ones: ink on card stock, not a flat screen.
const inked = (seed) => `${grain(0.1, seed, 0.028)}${grain(0.1, seed + 1, 0.8)}`;
const page = (w, h, body) => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0}body{width:${w}px;height:${h}px;overflow:hidden;position:relative}svg{display:block}</style>${body}`;

const browser = await chromium.launch({ channel: 'chrome' });
const tab = await (await browser.newContext({ viewport: { width: W, height: H } })).newPage();
async function shot(w, h, body, clear = false) {
  await tab.setViewportSize({ width: w, height: h });
  await tab.setContent(page(w, h, body), { waitUntil: 'load' });
  await tab.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))));
  return tab.screenshot({ omitBackground: clear, clip: { x: 0, y: 0, width: w, height: h } });
}
const jpeg = (png, file, w, h, quality) => sharp(png).resize(w, h).jpeg({ quality, mozjpeg: true }).toFile(join(PUB, file));
for (const dir of ['card', 'table', 'share']) mkdirSync(join(PUB, dir), { recursive: true });

/** A stamp over the site's own (stamp-star.webp), so its paper, teeth, shadow and lean are every other stamp's. */
async function stampFile(name) {
  const { art, bar, ink, word, small, light } = STAMPS[name];
  // On a light one the dark picture under it would show at the edges: it reaches a hair further.
  const over = light ? 1.6 : 0;
  const size = small ? 2.5 : 2.9;
  const body = `<img src="${data('stamp-star.webp')}" style="position:absolute;left:0;top:0"><div style="position:absolute;left:${28.4 - over}px;top:${28.3 - over}px;width:${185.8 + 2 * over}px;height:${243.8 + 2 * over}px;transform:rotate(-2deg);overflow:hidden"><svg viewBox="0 0 36 47.33" width="${185.8 + 2 * over}" height="${243.8 + 2 * over}" preserveAspectRatio="none">${art}<rect y="40" width="36" height="7.4" fill="${bar}"/><text x="18" y="44.8" text-anchor="middle" font-family="Georgia,'Times New Roman',serif" font-weight="600" font-size="${size}" letter-spacing="${(size * 0.12).toFixed(2)}" fill="${ink}">${word}</text></svg>${grain(0.2, 5, 1.1)}</div>`;
  await sharp(await shot(242, 300, body, true)).webp({ quality: 92 }).toFile(join(PUB, `table/stamp-${name}.webp`));
}

/** The site's postmark with its lower words gone: the ring stays, broken as a rubber stamp breaks it. */
async function postmark() {
  await tab.setContent('<body></body>');
  const url = await tab.evaluate(async (src) => {
    const mark = Object.assign(new Image(), { src }); await mark.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: mark.width, height: mark.height });
    const x = canvas.getContext('2d'); x.drawImage(mark, 0, 0);
    x.globalCompositeOperation = 'destination-out'; x.lineWidth = 35; x.beginPath(); x.arc(165, 165, 106.5, (18 * Math.PI) / 180, (162 * Math.PI) / 180); x.stroke();
    // Three small stars where the words were.
    x.globalCompositeOperation = 'source-over'; x.fillStyle = 'rgba(38,30,32,0.86)';
    for (const deg of [66, 90, 114]) {
      const a = (deg * Math.PI) / 180; x.save(); x.translate(165 + Math.cos(a) * 106.5, 165 + Math.sin(a) * 106.5); x.rotate(a - Math.PI / 2); x.beginPath();
      for (let i = 0; i < 10; i += 1) { const r = i % 2 ? 3.6 : 8.6; const t = (Math.PI * i) / 5 - Math.PI / 2; x[i ? 'lineTo' : 'moveTo'](Math.cos(t) * r, Math.sin(t) * r); }
      x.closePath(); x.fill(); x.restore();
    }
    return canvas.toDataURL('image/png');
  }, data('postmark-blank.webp'));
  await sharp(Buffer.from(url.split(',')[1], 'base64')).webp({ quality: 92 }).toFile(join(PUB, 'table/postmark-any.webp'));
}

/**
 * Another day's envelope, from the cream one: its paper in a `tint` and, with a `lining` (from its dark to its light), the red
 * and gold inside it too. The parts keep their names, so the table draws them as any other's.
 */
const ENVELOPES = {
  blush: { tint: { r: 246, g: 176, b: 178 } },
  // For a sympathy card: nothing red or gold about it.
  mist: { tint: { r: 226, g: 226, b: 222 }, lining: [{ r: 58, g: 68, b: 81 }, { r: 164, g: 175, b: 187 }], wax: ['slate', { r: 22, g: 29, b: 38 }, { r: 150, g: 164, b: 182 }] },
};
async function tintedEnvelope(name) {
  const { tint, lining, wax } = ENVELOPES[name];
  for (const part of ['env-front', 'env-pocket', 'env-flap-out', 'env-flap-in', 'env-inside', 'env-flap-gold', 'env-pocket-shadow', 'env-flap-shadow']) {
    const source = join(TABLE, `cream-${part}.webp`);
    // The gold on the flap and the soft shadows stay as they are.
    if (/gold|shadow/.test(part)) { writeFileSync(join(PUB, `table/${name}-${part}.webp`), readFileSync(source)); continue; }
    const { data: pixels, info } = await sharp(source).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    for (let i = 0; i < pixels.length; i += 4) {
      const now = [pixels[i], pixels[i + 1], pixels[i + 2]];
      // The cream paper is tinted; what has a colour of its own is the lining.
      const paper = Math.max(0, Math.min(1, 1 - (Math.max(...now) - Math.min(...now) - 48) / 40));
      const light = 0.3 * now[0] + 0.59 * now[1] + 0.11 * now[2];
      const deep = Math.max(0, Math.min(1, (light - 30) / 140));
      ['r', 'g', 'b'].forEach((c, k) => {
        const inside = lining ? lining[0][c] + (lining[1][c] - lining[0][c]) * deep : now[k];
        pixels[i + k] = Math.round(inside + (Math.min(255, (tint[c] * light) / 232) - inside) * paper);
      });
    }
    await sharp(pixels, { raw: info }).webp({ quality: 80, alphaQuality: 90 }).toFile(join(PUB, `table/${name}-${part}.webp`));
  }
  // Its own seal: the red one's light and shade, from the dark to the light of its `wax`.
  for (const cracked of wax ? ['', '-cracked'] : []) {
    const { data: pixels, info } = await sharp(join(TABLE, `wax-red${cracked}.webp`)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    for (let i = 0; i < pixels.length; i += 4) {
      const light = Math.min(1, (0.45 * pixels[i] + 0.35 * pixels[i + 1] + 0.2 * pixels[i + 2]) / 190);
      ['r', 'g', 'b'].forEach((c, k) => { pixels[i + k] = Math.round(wax[1][c] + (wax[2][c] - wax[1][c]) * light); });
    }
    await sharp(pixels, { raw: info }).webp({ quality: 84, alphaQuality: 92 }).toFile(join(PUB, `table/wax-${wax[0]}${cracked}.webp`));
  }
}

/** What a message shows: the envelope with its stamp, beside the occasion's own front door. */
async function linkPicture({ stamp, link, envelope = 'cream-', fronts }) {
  const base64 = (file) => `data:image/webp;base64,${readFileSync(file).toString('base64')}`;
  const scene = PORCHES[fronts[1]];
  const body = `<svg viewBox="0 0 819 430" width="1200" height="630" preserveAspectRatio="xMidYMid slice" style="position:absolute;inset:0"><rect width="819" height="430" fill="${scene.wall}"/><path d="${Array.from({ length: 22 }, (_, i) => `M0 ${i * 20 + 12}H819`).join('')}" stroke="${scene.line}" stroke-width="2.4"/><rect y="404" width="819" height="26" fill="#8f8675"/><g transform="translate(24 0)">${porch(scene)}</g></svg>${inked(31)}<div style="position:absolute;inset:0;background:radial-gradient(80% 110% at 52% 44%,rgba(0,0,0,0) 46%,rgba(20,10,6,.36) 100%)"></div>
  <div style="position:absolute;left:668px;top:58px;width:444px;height:515px;transform:rotate(5deg);filter:drop-shadow(0 18px 22px rgba(20,10,6,.46))"><img src="${base64(join(envelope === 'cream-' ? TABLE : join(PUB, 'table'), `${envelope}env-front.webp`))}" style="position:absolute;inset:0;width:100%;height:100%"><img src="${base64(join(PUB, `table/stamp-${stamp}.webp`))}" style="position:absolute;right:20px;top:18px;width:176px"></div>`;
  await sharp(await shot(1200, 630, body)).jpeg({ quality: 84, mozjpeg: true }).toFile(join(PUB, `share/${link}-link.jpg`));
}

/** What a message shows of /cards: its question over six of its stamps, on the table the cards lie on. */
async function sheetPicture() {
  const stamps = [['stamp-cake', 60, 262, -5], ['stamp-jam', 244, 246, 3], ['stamp-christmas', 428, 264, -2], ['stamp-fireworks', 612, 246, 4], ['stamp-heart', 796, 262, -3], ['stamp-pencil', 980, 248, 5]];
  const of = (name) => `data:image/webp;base64,${readFileSync(join(PUB, `table/${name}.webp`)).toString('base64')}`;
  const body = `<div style="position:absolute;inset:0;background:url(${data('table-cloth.webp')}) center/cover,#2d3b59;background-blend-mode:multiply"></div><div style="position:absolute;inset:0;background:radial-gradient(120% 100% at 50% 40%,transparent 40%,rgba(6,3,4,.5))"></div>
  <div style="position:absolute;left:0;right:0;top:72px;text-align:center;font:400 92px/1.1 ui-serif,'New York',Georgia,serif;color:#fbf1dc">What’s it for?</div>
  ${stamps.map(([name, x, y, turn]) => `<img src="${of(name)}" style="position:absolute;left:${x}px;top:${y}px;width:164px;transform:rotate(${turn}deg)">`).join('')}
  <div style="position:absolute;left:0;right:0;bottom:66px;text-align:center;font:400 34px/1.2 ui-serif,'New York',Georgia,serif;color:rgba(246,236,217,.92)">A card for any occasion, written by you</div>`;
  await sharp(await shot(1200, 630, body)).jpeg({ quality: 84, mozjpeg: true }).toFile(join(PUB, 'share/cards-link.jpg'));
}

if (!only) await postmark();
if (!only) {
  mkdirSync(join(PUB, 'day'), { recursive: true });
  for (const [name, text] of Object.entries(DAY_PARTS)) writeFileSync(join(PUB, `day/${name}.svg`), `${tidy(text)}\n`);
}
if (!only || only.includes('valentines')) await tintedEnvelope('blush');
if (!only || only.includes('sympathy')) await tintedEnvelope('mist');
for (const occasion of OCCASIONS.filter(({ kind }) => !only || only.includes(kind))) {
  await stampFile(occasion.stamp);
  for (const [i, id] of occasion.fronts.entries()) {
    const picture = i ? `<svg viewBox="0 0 403.1 430" width="${W}" height="${H}">${porch(PORCHES[id])}</svg>` : `<svg viewBox="0 1.2 36 38.4" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice">${STAMPS[occasion.stamp].art}</svg>`;
    const png = await shot(W, H, `${picture}${inked(7 + i)}`);
    await jpeg(png, `card/${id}.jpg`, W, H, 86);
    await jpeg(png, `${id}.jpg`, 960, 1024, 82);
    await jpeg(png, `${id}-thumb.jpg`, 360, 384, 80);
  }
  if (occasion.link) await linkPicture(occasion);
  console.log(occasion.kind, 'drawn');
}
if (!only || only.includes('sheet')) await sheetPicture();
await browser.close();
