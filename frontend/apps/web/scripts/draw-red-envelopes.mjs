// ============================================================
// The red envelopes of Lunar New Year (docs/product/red-envelope-2026-12-23), from the plain shapes below. An envelope is a tall
// packet, 100 × 186 in the units used here: a front that is open at its top, a flap over it, and the slip of paper inside. For each
// (FACES):
//
//   public/holiday-cards/red/<face>-front.webp    its front, 800 × 1488, clear above the dip its slip comes out of
//   public/holiday-cards/red/<face>-flap.webp     its flap, shut, with its coin and shadow, 800 × 448
//   public/holiday-cards/red/<face>.webp          all of it, shut, 260 × 484
//   public/holiday-cards/<face>.jpg, -thumb.jpg, card/<face>.jpg   lying on a table, as every card's picture is kept
//   public/holiday-cards/red/<paper>-lining.webp, -lift.webp, -slip.webp   the inside, the flap open, the head of the slip
//   public/holiday-cards/red/say-<blessing>.webp  what is written on the slip, on nothing (SAYINGS)
//   public/holiday-cards/share/lunar-new-year-link.jpg   1200 × 630: what a message shows
//
//   node frontend/apps/web/scripts/draw-red-envelopes.mjs [--only faces,sayings,link] [--out <folder>]
//
// Every year: the animal, the year's name and the two dates change (FACES, YEAR).
//
// The shapes were drawn by an AI (Claude), and the site says so. The lettering is set in fonts anyone may use (SIL Open Font
// License: Yuji Boku, Ma Shan Zheng, Charm, Yeon Sung), read from Google Fonts while drawing; the site itself gets only pictures,
// so every phone shows the same strokes.
// ============================================================

import { mkdirSync, readFileSync } from 'node:fs';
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
const YEAR = 2027;

// ---- Hands ----
const HANT = "'Yuji Boku'";
const HANS = "'Ma Shan Zheng'";
const LATIN = "'Charm'";
const HANGUL = "'Yeon Sung'";
const FONTS = 'https://fonts.googleapis.com/css2?family=Yuji+Boku&family=Ma+Shan+Zheng&family=Charm:wght@400;700&family=Yeon+Sung&display=block';
// Yuji Boku writes 步 as Japanese does (歩), with a dot Chinese doesn't have: that dot, which touches nothing, is cut away.
const NO_DOT = 'polygon(evenodd, 0 0, 100% 0, 100% 110%, 0 110%, 0 0, 65.3% 51.7%, 65.3% 57.5%, 73.3% 63%, 78.3% 68.3%, 88.3% 74.2%, 93.3% 74.2%, 93.3% 51.7%, 65.3% 51.7%, 0 0)';

// ---- Papers and gold ----
const PAPERS = {
  red: { light: '#cd2832', dark: '#a3131e', deep: '#7c0c16', weave: '#ec5a58', lattice: '#d99b3c', edge: 'rgba(70,0,6,.5)' },
  white: { light: '#fbf6ea', dark: '#efe6d3', deep: '#d9cdb5', weave: '#d8cbb0', lattice: '#8aa7bd', edge: 'rgba(60,46,30,.34)' },
};
const defs = `<defs>
  <linearGradient id="gold" gradientUnits="userSpaceOnUse" x1="0" y1="20" x2="100" y2="176"><stop offset="0" stop-color="#c08a2e"/><stop offset=".16" stop-color="#f8e09a"/><stop offset=".34" stop-color="#dba945"/><stop offset=".5" stop-color="#fdefbf"/><stop offset=".66" stop-color="#cf9636"/><stop offset=".84" stop-color="#f7dc92"/><stop offset="1" stop-color="#c48c30"/></linearGradient>
  <linearGradient id="red" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${PAPERS.red.light}"/><stop offset="1" stop-color="${PAPERS.red.dark}"/></linearGradient>
  <linearGradient id="white" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${PAPERS.white.light}"/><stop offset="1" stop-color="${PAPERS.white.dark}"/></linearGradient>
  <filter id="foil" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx=".16" dy=".26" stdDeviation=".16" flood-color="#4a0508" flood-opacity=".7"/></filter>
  <pattern id="clouds" width="20" height="17" patternUnits="userSpaceOnUse"><g fill="none" stroke="${PAPERS.red.weave}" stroke-width=".42" opacity=".3"><path id="c" d="M2 8.4c0-2.2 3-2.8 3.9-1c.4-2.6 4-2.6 4.2.2c1.7-.9 3.6.3 3.3 2.1H3.2c-1 0-1.6-.5-1.2-1.3zM5.9 7.4c.8.1 1.2.8 1.1 1.4M10.1 7.6c-.8.2-1.1.8-1 1.4"/><use href="#c" transform="translate(10 8.5)"/><use href="#c" transform="translate(-10 8.5)"/></g></pattern>
  <pattern id="lattice" width="9" height="9" patternUnits="userSpaceOnUse"><path d="M0 4.5L4.5 0L9 4.5L4.5 9Z" fill="none" stroke="${PAPERS.red.lattice}" stroke-width=".45" opacity=".75"/><circle cx="4.5" cy="4.5" r=".85" fill="${PAPERS.red.lattice}" opacity=".7"/></pattern>
  <pattern id="lattice-w" width="9" height="9" patternUnits="userSpaceOnUse"><path d="M0 4.5L4.5 0L9 4.5L4.5 9Z" fill="none" stroke="${PAPERS.white.lattice}" stroke-width=".45" opacity=".6"/><circle cx="4.5" cy="4.5" r=".85" fill="#c96a6a" opacity=".55"/></pattern>
</defs>`;
const seeded = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
/** Fibres in handmade paper. */
const fibres = (n, seed, w = 100, h = 186) => { const r = seeded(seed); return Array.from({ length: n }, () => { const [x, y, a, l] = [r() * w, r() * h, r() * 6.283, 1.6 + r() * 4]; return `<path d="M${x.toFixed(1)} ${y.toFixed(1)}q${(Math.cos(a) * l).toFixed(1)} ${(Math.sin(a) * l).toFixed(1)} ${(Math.cos(a + 0.7) * l * 1.7).toFixed(1)} ${(Math.sin(a + 0.7) * l * 1.7).toFixed(1)}" fill="none" stroke="${r() > 0.35 ? '#cdbd9c' : '#fffdf6'}" stroke-width="${(0.12 + r() * 0.16).toFixed(2)}" opacity="${(0.3 + r() * 0.4).toFixed(2)}"/>`; }).join(''); };
/** Flecks of gold leaf, as on paper for New Year couplets: few and faint in the middle, where the words go. */
const flecks = (n, seed, w, h) => { const r = seeded(seed); return Array.from({ length: n }, () => { const [x, y] = [r() * w, r() * h]; const mid = Math.abs(x / w - 0.5) < 0.4 && Math.abs(y / h - 0.5) < 0.32; const s = (0.2 + r() * r() * 1.05) * (mid ? 0.55 : 1); if (mid && r() > 0.45) return ''; const p = Array.from({ length: 5 }, (_, i) => { const a = i * 1.257 + r(); const k = s * (0.6 + r() * 0.6); return `${(x + Math.cos(a) * k).toFixed(2)} ${(y + Math.sin(a) * k).toFixed(2)}`; }); return `<path d="M${p.join('L')}Z" fill="${r() > 0.4 ? '#f0c866' : '#d9a441'}" opacity="${((0.5 + r() * 0.5) * (mid ? 0.5 : 1)).toFixed(2)}"/>`; }).join(''); };
const text = (words, x, y, size, font, { fill = 'url(#gold)', spacing = 0, weight = 400, foil = true } = {}) => `<text x="${x + spacing / 2}" y="${y}" text-anchor="middle" font-family="${font}" font-size="${size}" font-weight="${weight}" letter-spacing="${spacing}" fill="${fill}"${foil ? ' filter="url(#foil)"' : ''}>${words}</text>`;
const gold = (body) => `<g fill="none" stroke="url(#gold)" filter="url(#foil)">${body}</g>`;

// ---- What is drawn on them ----
const fret = (y, from = 9, n = 9, w = 9.2) => gold(Array.from({ length: n }, (_, i) => `<path d="M${(from + i * w).toFixed(1)} ${y + 6}v-6h7.4v4.6h-4.5v-2.2h2.1" stroke-width=".75"/>`).join(''));
const cloud = (x, y, s, turn = 1) => gold(`<g transform="translate(${x} ${y}) scale(${s * turn} ${s})"><path d="M-11 4C-14 4-14.4 0-11.4-.6C-11.6-4.4-6.4-5.4-5-2.2C-3.6-7.4 4-7 4.2-1.6C7.4-3.6 11 .2 9 3C8.4 3.8 7.6 4 6.6 4Z" stroke-width=".95"/><path d="M-5-2.2C-3.2-2-2.4-.6-2.8.8M4.2-1.6C2.6-1.6 1.6-.4 1.8 1" stroke-width=".7"/></g>`);
/** Five round petals about a heart: a plum or an apricot blossom. */
const blossom = (x, y, r, { petal = '#f8d24a', shade = '#eeb52c', heart = '#c9541f', turn = 0 } = {}) => `<g transform="translate(${x} ${y}) rotate(${turn})">${Array.from({ length: 5 }, (_, i) => `<g transform="rotate(${i * 72})"><path d="M0 0C${-0.62 * r} ${-0.24 * r} ${-0.6 * r} ${-1.06 * r} 0 ${-r}C${0.6 * r} ${-1.06 * r} ${0.62 * r} ${-0.24 * r} 0 0Z" fill="${petal}"/><path d="M0 ${-0.18 * r}V${-0.62 * r}" stroke="${shade}" stroke-width="${r * 0.12}" stroke-linecap="round"/></g>`).join('')}${Array.from({ length: 10 }, (_, i) => `<path d="M0 0L${(Math.cos(i * 0.628) * r * 0.46).toFixed(2)} ${(Math.sin(i * 0.628) * r * 0.46).toFixed(2)}" stroke="${heart}" stroke-width="${r * 0.045}"/><circle cx="${(Math.cos(i * 0.628) * r * 0.48).toFixed(2)}" cy="${(Math.sin(i * 0.628) * r * 0.48).toFixed(2)}" r="${r * 0.055}" fill="${heart}"/>`).join('')}<circle r="${r * 0.13}" fill="${heart}"/></g>`;
const bud = (x, y, r, turn, color, green) => `<g transform="translate(${x} ${y}) rotate(${turn})"><path d="M0 0C${-r * 0.9} ${-r * 0.5} ${-r * 0.7} ${-r * 1.7} 0 ${-r * 2}C${r * 0.7} ${-r * 1.7} ${r * 0.9} ${-r * 0.5} 0 0Z" fill="${color}"/><path d="M0 .2C${-r * 0.8} 0 ${-r * 0.8} ${-r * 0.8} ${-r * 0.5} ${-r}L0 ${-r * 0.6}L${r * 0.5} ${-r}C${r * 0.8} ${-r * 0.8} ${r * 0.8} 0 0 .2Z" fill="${green}"/></g>`;
const leaf = (x, y, l, turn, color) => `<path d="M0 0C${l * 0.34} ${-l * 0.3} ${l * 0.3} ${-l * 0.8} 0 ${-l}C${-l * 0.3} ${-l * 0.8} ${-l * 0.34} ${-l * 0.3} 0 0Z" fill="${color}" transform="translate(${x} ${y}) rotate(${turn})"/>`;

/** A carp swimming along part of a circle, head first: its outline from how wide it is along the way. */
function carp(cx, cy, r, from, sweep) {
  const at = (t, off) => { const a = ((from + sweep * t) * Math.PI) / 180; return [cx + Math.cos(a) * (r + off), cy + Math.sin(a) * (r + off)]; };
  const wide = (t) => (t < 0.16 ? 6.6 * Math.sqrt(t / 0.16) * 0.92 + 0.3 : 6.4 * (1 - ((t - 0.16) / 0.84) ** 1.7 * 0.84));
  const f = ([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  const steps = Array.from({ length: 33 }, (_, i) => i / 32);
  const outline = `M${steps.map((t) => f(at(t, wide(t)))).join('L')}L${[...steps].reverse().map((t) => f(at(t, -wide(t)))).join('L')}Z`;
  const scales = []; for (let row = 0; row < 11; row += 1) for (let k = -2; k <= 2; k += 1) { const t = 0.27 + row * 0.058; const w = wide(t); const off = (k + (row % 2 ? 0.5 : 0)) * 2.9; if (Math.abs(off) < w - 0.9) scales.push(`M${f(at(t, off - 1.4))}Q${f(at(t + 0.062, off))} ${f(at(t, off + 1.4))}`); }
  const tail = `M${f(at(0.95, 1.1))}Q${f(at(1.08, 3.2))} ${f(at(1.27, 9.4))}Q${f(at(1.22, 2.6))} ${f(at(1.16, 0.4))}Q${f(at(1.22, -3.4))} ${f(at(1.26, -8.6))}Q${f(at(1.08, -3.6))} ${f(at(0.95, -1.1))}Z`;
  const fin = (t, side) => `M${f(at(t, wide(t) * side * 0.9))}Q${f(at(t + 0.05, (wide(t) + 6.4) * side))} ${f(at(t + 0.2, (wide(t) + 5) * side))}Q${f(at(t + 0.13, (wide(t) + 1.6) * side))} ${f(at(t + 0.14, wide(t + 0.14) * side * 0.9))}Z`;
  const [ex, ey] = at(0.1, 2.5); const [ox, oy] = at(0.1, -2.5);
  const whisker = (s) => `M${f(at(0.012, 1.2 * s))}Q${f(at(-0.05, 3 * s))} ${f(at(-0.045, 6 * s))}`;
  return `<g filter="url(#foil)"><g fill="url(#gold)"><path d="${tail}"/><path d="${fin(0.26, 1)}"/><path d="${fin(0.26, -1)}"/><path d="${fin(0.62, 1)}"/><path d="${outline}"/></g><path d="${scales.join('')}" fill="none" stroke="#a5141f" stroke-width=".52"/><path d="M${f(at(0.21, wide(0.21)))}Q${f(at(0.27, 0))} ${f(at(0.21, -wide(0.21)))}" fill="none" stroke="#a5141f" stroke-width=".7"/><path d="${[0.99, 1.06, 1.13].map((t) => `M${f(at(t, 1))}L${f(at(t + 0.1, 5.4))}M${f(at(t, -1))}L${f(at(t + 0.1, -5))}`).join('')}" stroke="#a5141f" stroke-width=".4"/><g fill="#a5141f"><circle cx="${ex.toFixed(2)}" cy="${ey.toFixed(2)}" r=".95"/><circle cx="${ox.toFixed(2)}" cy="${oy.toFixed(2)}" r=".95"/></g><path d="${whisker(1)}${whisker(-1)}" fill="none" stroke="url(#gold)" stroke-width=".6" stroke-linecap="round"/></g>`;
}
/** Rows of waves, each of three arcs. */
const waves = (y, rows, r = 8) => { const out = []; for (let j = 0; j < rows; j += 1) for (let i = -1; i < 8; i += 1) { const [x, yy] = [i * r * 2 + (j % 2 ? r : 0), y + j * r * 0.52]; out.push(`<g transform="translate(${x} ${yy})"><path d="M${-r} 0A${r} ${r} 0 0 1 ${r} 0Z" fill="#a5141f"/>${[1, 0.68, 0.36].map((k) => `<path d="M${-r * k} 0A${r * k} ${r * k} 0 0 1 ${r * k} 0" fill="none" stroke="url(#gold)" stroke-width=".62"/>`).join('')}</g>`); } return out.join(''); };
const GOAT = `<path d="M9.8 18.6C11 16.4 14 15.7 17.6 16C20.6 16.2 22 15.3 22.8 13.2L23.4 11.6C24.2 10.2 25.8 9.9 27 10.8L29.2 12.8C29.7 13.4 29.4 14.3 28.6 14.4L26.8 14.6C26.9 17.6 26 21.2 23.6 23.2L23.8 32.2H21.7L21 24.6C18.6 25.2 16 25.1 13.9 24.5L13.1 32.4H11L10.9 24.2C9.4 22.7 8.9 20.4 9.8 18.6Z" fill="#fff6e2"/><path d="M14.4 24.6L15.6 31.8H13.9L13.2 26ZM19.8 24.6L19.6 31.8H18L18.3 24.8Z" fill="#e2cda2"/><path d="M27 14.6L26.4 17.6L25.4 14.7Z" fill="#fff6e2"/><path d="M9.9 18.4L7.9 17.2L9.4 20.4Z" fill="#fff6e2"/><path d="M24.4 10.6C23.4 8.2 21.4 7 19 7.4C20.6 8 21.8 9.4 22.4 11.6Z" fill="#8a5a2a"/><circle cx="25.9" cy="12.2" r=".42" fill="#3a2418"/>`;
/** A lucky pouch, tied with a cord. */
const pouch = `<g transform="translate(50 92)"><ellipse cy="26.4" rx="22" ry="2.6" fill="#7a6a50" opacity=".28"/>
  <path d="M-10-12C-20-8-26 4-25 14C-24 23-14 26 0 26C14 26 24 23 25 14C26 4 20-8 10-12Z" fill="#c62f39"/><path d="M4-12H10C20-8 26 4 25 14C24 23 14 26 4 26C16 18 16-2 4-12Z" fill="#a5202b"/>
  <path d="M-10-12C-14-18-13-23-11-25C-8-22-6-22-4-25C-2-22 2-22 4-25C6-22 8-22 11-25C13-23 14-18 10-12Z" fill="#d8434a"/><path d="M-7-13C-8-17-8-20-7.4-22M-2.4-13V-22M2.4-13V-22M7-13C8-17 8-20 7.4-22" stroke="#a5202b" stroke-width=".7" fill="none"/>
  <path d="M-11-12.4Q0-9.4 11-12.4" stroke="#2f5f8f" stroke-width="2.4" stroke-linecap="round" fill="none"/><path d="M-2-11C-10-6-14-9-11-13C-8-15-4-13-2-11M2-11C10-6 14-9 11-13C8-15 4-13 2-11" stroke="#2f5f8f" stroke-width="1.5" fill="none" transform="translate(0 1.4)"/><path d="M-1.4-9Q-7-5-12.6-2.4M1.4-9Q7-5 12.6-2.4" stroke="#2f5f8f" stroke-width="1.2" fill="none"/><path d="M-15-2.6L-10.6-2L-11.6 5H-15.8ZM15-2.6L10.6-2L11.6 5H15.8Z" fill="#e6b13d"/><path d="M-15.1-1L-10.8-.5M15.1-1L10.8-.5" stroke="#b98128" stroke-width=".8"/>
  ${text('복', 0, 19.6, 17, HANGUL, { fill: '#f6dc93' })}</g>`;
const stripes = (y, h) => ['#c8323a', '#f0c14b', '#4f8f63', '#2f5f8f', '#e58a94', '#fff8ea', '#c8323a', '#f0c14b', '#4f8f63', '#2f5f8f'].map((c, i) => `<rect x="${i * 10}" y="${y}" width="10.05" height="${h}" fill="${c}"/>`).join('');
const swirl = `<circle r="7.4" fill="#fbf6ea"/>${['#c8323a', '#2f5f8f', '#e6b13d'].map((c, i) => `<path d="M0 0A3.1 3.1 0 0 1 0-6.2A6.2 6.2 0 0 1 5.37 3.1A3.1 3.1 0 0 0 0 0Z" fill="${c}" transform="rotate(${i * 120})"/>`).join('')}<circle r="7.3" fill="none" stroke="#b98128" stroke-width=".7"/>`;
const coin = (inside) => `<circle r="8.3" fill="url(#gold)"/><circle r="6.6" fill="none" stroke="#a5741a" stroke-width=".5"/>${inside}`;
const sheep = coin(text('羊', 0, 3.7, 10.4, HANT, { fill: '#96121c', foil: false }));
const flower = (petal) => coin(`<g transform="scale(.92)">${blossom(0, 0, 5.6, { petal, shade: '#a5141f', heart: '#7c0c16' })}</g>`);

/** The envelopes: on which paper, what is drawn from y 46 down, and what holds the flap shut. The name is written over it by the page. */
const FACES = {
  // Fu, good fortune, on a square stood on its corner as it is hung on a door; "great luck in the Year of the Goat" under it.
  'lunar-fu': { paper: 'red', coin: sheep, art: `<g transform="translate(50 97) rotate(45)"><rect x="-25.6" y="-25.6" width="51.2" height="51.2" fill="#b3131e"/>${gold('<rect x="-25.6" y="-25.6" width="51.2" height="51.2" stroke-width="1.2"/><rect x="-23.2" y="-23.2" width="46.4" height="46.4" stroke-width=".5"/>')}</g>${text('福', 50, 112, 41, HANT)}${cloud(17, 70, 0.82)}${cloud(83, 70, 0.82, -1)}${text('羊年大吉', 50, 164.4, 8.6, HANT, { spacing: 3.4 })}${fret(169.6)}` },
  // Two carp: fish (yu) sounds like plenty, year after year.
  'lunar-fish': { paper: 'red', coin: sheep, art: `${carp(50, 97, 21.5, 206, 133)}${carp(50, 97, 21.5, 26, 133)}${gold('<circle cx="50" cy="97" r="5" stroke-width=".9"/><circle cx="50" cy="97" r="2.6" stroke-width=".6"/>')}${waves(168, 4)}` },
  // Tết: a branch of apricot blossom, which flowers for it in the south.
  'lunar-mai': { paper: 'red', coin: flower('#96121c'), art: `<g fill="none" stroke-linecap="round" stroke="#5a1510"><path d="M-2 140C14 132 20 118 34 108C46 99 62 96 74 80C79 73 82 66 90 60" stroke-width="3.1"/><path d="M34 108C32 98 36 88 34 78M56 97C60 106 70 108 78 116M74 80C70 72 72 64 68 57M20 124C28 128 34 128 42 134" stroke-width="1.7"/></g>
    ${leaf(35, 86, 8, -50, '#6f9a4c')}${leaf(70, 109, 8, 120, '#6f9a4c')}${leaf(84, 64, 8, 80, '#85ad5b')}${leaf(27, 126, 7, 150, '#85ad5b')}
    ${blossom(35, 104, 10.5, { turn: 12 })}${blossom(58, 92, 11.5, { turn: 40 })}${blossom(77, 77, 9.4, { turn: -10 })}${blossom(33, 75, 8, { turn: 24 })}${blossom(79, 118, 8.6, { turn: 60 })}${blossom(16, 127, 8.4, { turn: 0 })}${blossom(68, 57, 6.8, { turn: 33 })}${bud(44, 135, 2.6, 70, '#f8d24a', '#6f9a4c')}${bud(91, 59, 2.8, 40, '#f8d24a', '#6f9a4c')}${bud(66, 104, 2.2, 150, '#f8d24a', '#6f9a4c')}
    ${text('Chúc Mừng Năm Mới', 50, 166.4, 9.6, LATIN, { weight: 700 })}${text(`Xuân Đinh Mùi ${YEAR}`, 50, 176, 5.4, LATIN, { weight: 400, spacing: 0.3 })}` },
  // Seollal: Korean New Year's money goes in white. A lucky pouch, and the greeting everybody says.
  'lunar-seollal': { paper: 'white', coin: swirl, art: `${pouch}${stripes(176, 10)}<path d="M0 176H100" stroke="#b98128" stroke-width=".6"/>${text('새해 복 많이 받으세요', 50, 164.6, 9.4, HANGUL, { fill: '#2a2320', foil: false })}` },
  // Lunar New Year, for anyone who keeps it: the goat on its hill, plum blossom over it.
  'lunar-goat': { paper: 'red', coin: flower('#96121c'), art: `<circle cx="50" cy="99" r="32" fill="url(#gold)" filter="url(#foil)"/><clipPath id="disc"><circle cx="50" cy="99" r="32"/></clipPath><g clip-path="url(#disc)"><path d="M10 118C26 104 38 110 52 112C66 114 76 106 92 116V140H10Z" fill="#8c1620"/><path d="M10 124C30 114 50 122 92 122V140H10Z" fill="#7c0c16"/></g><g transform="translate(9.4 61) scale(1.68)">${GOAT}</g>
    <g fill="none" stroke="#5a1510" stroke-linecap="round"><path d="M104 52C94 60 90 66 80 69C76 70.4 73 71 70 73" stroke-width="2.4"/><path d="M88 65C88 72 84 78 85 85M75 71C72 66 73 62 70 58" stroke-width="1.4"/></g>${[[84, 68, 7.4, 10], [71, 72, 6, 40], [85, 85, 5.6, 0], [70, 58.6, 5, 24]].map(([x, y, r, turn]) => blossom(x, y, r, { petal: '#ffe3dc', shade: '#f3a7a0', heart: '#c0392f', turn })).join('')}
    ${cloud(20, 148, 0.7)}${cloud(80, 148, 0.7, -1)}${text('YEAR OF THE GOAT', 50, 166, 5.6, 'Georgia,serif', { spacing: 1.5, weight: 600 })}${text(String(YEAR), 50, 175, 5.2, 'Georgia,serif', { spacing: 1.4 })}` },
};

/** What can be written on the slip: in whose letters, a line each. `ink`: on white paper. */
const SAYINGS = {
  'hant-year': [HANT, ['新年快樂']], 'hant-fortune': [HANT, ['恭喜發財']], 'hant-health': [HANT, ['身體健康']], 'hant-peace': [HANT, ['平安喜樂']], 'hant-school': [HANT, ['學業進步']], 'hant-wishes': [HANT, ['萬事如意']],
  'hans-year': [HANS, ['新年快乐']], 'hans-fortune': [HANS, ['恭喜发财']], 'hans-health': [HANS, ['身体健康']], 'hans-peace': [HANS, ['平安喜乐']], 'hans-school': [HANS, ['学业进步']], 'hans-wishes': [HANS, ['万事如意']],
  'vi-year': [LATIN, ['Chúc mừng', 'năm mới']], 'vi-prosper': [LATIN, ['An khang', 'thịnh vượng']], 'vi-health': [LATIN, ['Sức khỏe', 'dồi dào']], 'vi-wishes': [LATIN, ['Vạn sự', 'như ý']], 'vi-grow': [LATIN, ['Hay ăn', 'chóng lớn']],
  'ko-year': [HANGUL, ['새해 복 많이', '받으세요'], 'ink'], 'ko-health': [HANGUL, ['새해에도', '건강하세요'], 'ink'], 'ko-good': [HANGUL, ['좋은 일만', '가득하세요'], 'ink'],
  'en-year': [LATIN, ['Happy', 'Lunar New Year']], 'en-health': [LATIN, ['Health', 'and happiness']], 'en-home': [LATIN, ['Peace', 'at home']],
};

// ---- Drawing ----
const file = (name) => { const kind = name.endsWith('png') ? 'png' : name.endsWith('jpg') ? 'jpeg' : 'webp'; return `data:image/${kind};base64,${readFileSync(name).toString('base64')}`; };
const grain = (opacity, seed, freq = 0.82) => `<svg width="100%" height="100%" style="position:absolute;inset:0;opacity:${opacity};mix-blend-mode:soft-light" aria-hidden="true"><filter id="g${seed}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="3" seed="${seed}"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 1.9 -.98"/></filter><rect width="100%" height="100%" filter="url(#g${seed})"/></svg>`;
const browser = await chromium.launch({ channel: 'chrome' });
// One size of window for all: a picture taken while it changes comes out torn.
const tab = await (await browser.newContext({ viewport: { width: 1400, height: 1500 } })).newPage();
async function shot(w, h, body) {
  await tab.setContent(`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${FONTS}"><style>html,body{margin:0}body{width:${w}px;height:${h}px;overflow:hidden;position:relative;contain:paint}svg{display:block}</style>${body}`, { waitUntil: 'load' });
  await tab.evaluate(async () => {
    await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
    const said = document.body.textContent;
    await Promise.all(['Yuji Boku', 'Ma Shan Zheng', 'Charm', 'Yeon Sung'].flatMap((f) => [document.fonts.load(`400 20px "${f}"`, said), document.fonts.load(`700 20px "${f}"`, said)]));
    await document.fonts.ready;
  });
  return tab.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } });
}
const webp = (png, name, quality = 84, size = null) => (size ? sharp(png).resize(...size) : sharp(png)).webp({ quality, alphaQuality: 92, smartSubsample: true }).toFile(join(PUB, name));
const jpeg = (png, name, w, h, quality) => sharp(png).resize(w, h).flatten({ background: '#5b2a2a' }).jpeg({ quality, mozjpeg: true }).toFile(join(PUB, name));
for (const dir of ['red', 'card', 'share']) mkdirSync(join(PUB, dir), { recursive: true });

const S = 8;
// The front is open at its top in a shallow dip; the flap comes down past it to a rounded point.
const FRONT = 'M0 16Q50 30 100 16V183.4Q100 186 97.4 186H2.6Q0 186 0 183.4Z';
const FLAP = 'M0 2.6Q0 0 2.6 0H97.4Q100 0 100 2.6V25Q50 58 0 25Z';
const paperOf = (paper, shape, seed) => `<path d="${shape}" fill="url(#${paper})"/>${paper === 'red' ? `<path d="${shape}" fill="url(#clouds)"/>` : `<clipPath id="p${seed}"><path d="${shape}"/></clipPath><g clip-path="url(#p${seed})">${fibres(150, seed)}</g>`}`;

async function face(id) {
  const { paper, coin: button, art } = FACES[id];
  const frame = paper === 'red' ? gold('<path d="M4 23.4V178Q4 182 8 182H92Q96 182 96 178V23.4" stroke-width=".7"/>') : '<path d="M4 23.4V172" fill="none"/>';
  const front = await shot(100 * S, 186 * S, `<svg viewBox="0 0 100 186" width="${100 * S}" height="${186 * S}">${defs}<clipPath id="f"><path d="${FRONT}"/></clipPath>${paperOf(paper, FRONT, 3)}<g clip-path="url(#f)">${art}${frame}<path d="M0 16Q50 30 100 16" fill="none" stroke="${paper === 'red' ? '#e8685f' : '#fffdf6'}" stroke-width=".9"/><path d="M100 16V186H0" fill="none" stroke="${PAPERS[paper].edge}" stroke-width="1.1"/><path d="M0 16V186" stroke="#fff" stroke-opacity=".22" stroke-width=".7"/></g></svg><div style="position:absolute;inset:0;-webkit-mask:url('data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 186"><path d="${FRONT}"/></svg>`)}') 0 0/100% 100%">${grain(0.2, 7, 0.9)}${grain(0.14, 8, 0.05)}</div>`);
  const trim = paper === 'red' ? gold('<path d="M0 22.6Q50 55.6 100 22.6" stroke-width=".9"/>') : '<path d="M0 22.6Q50 55.6 100 22.6" fill="none" stroke="#2f5f8f" stroke-width=".9"/><path d="M0 20.8Q50 53.8 100 20.8" fill="none" stroke="#c8323a" stroke-width=".5"/>';
  const flap = await shot(100 * S, 56 * S, `<svg viewBox="0 0 100 56" width="${100 * S}" height="${56 * S}">${defs}<filter id="fall" x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="1.3" stdDeviation="1.2" flood-color="${paper === 'red' ? '#45020a' : '#6b5a3c'}" flood-opacity=".62"/></filter><clipPath id="edge"><rect width="100" height="56"/></clipPath><g clip-path="url(#edge)"><g filter="url(#fall)"><path d="${FLAP}" fill="url(#${paper})"/></g>${paperOf(paper, FLAP, 5)}<path d="${FLAP}" fill="#000" opacity="${paper === 'red' ? 0.07 : 0.02}"/>${trim}<path d="M2 .5H98" stroke="#fff" stroke-opacity=".3" stroke-width=".8"/><g transform="translate(50 41.4)"><circle r="8.6" cy=".9" fill="${PAPERS[paper].edge}"/>${button}</g></g></svg>`);
  await webp(front, `red/${id}-front.webp`, 80);
  await webp(flap, `red/${id}-flap.webp`, 82);
  const shut = await sharp(front).composite([{ input: flap, left: 0, top: 0 }]).png().toBuffer();
  await webp(shut, `red/${id}.webp`, 86, [260, 484]);
  await picture(id, shut);
  console.log(id, 'drawn');
}

/** A mandarin, with its leaves: a pair of them comes with a visit at New Year. */
const mandarin = (x, y, r, turn = 0) => `<g transform="translate(${x} ${y})"><ellipse cx="${r * 0.12}" cy="${r * 0.9}" rx="${r * 0.95}" ry="${r * 0.26}" fill="#1c0508" opacity=".5"/><circle r="${r}" fill="#ee8a24"/><path d="M${r * 0.1} ${-r}A${r} ${r} 0 0 1 ${r * 0.1} ${r}A${r * 1.5} ${r * 1.5} 0 0 0 ${r * 0.1} ${-r}Z" fill="#cf6a14"/><ellipse cx="${-r * 0.36}" cy="${-r * 0.4}" rx="${r * 0.26}" ry="${r * 0.17}" fill="#ffc06a" transform="rotate(-36 ${-r * 0.36} ${-r * 0.4})"/><g transform="rotate(${turn})">${leaf(0, -r * 0.82, r * 0.95, 62, '#3f7a44')}${leaf(0, -r * 0.82, r * 0.8, -40, '#54935a')}<circle cy="${-r * 0.84}" r="${r * 0.1}" fill="#6b4a22"/></g></g>`;
const cloth = (tint) => `<div style="position:absolute;inset:0;background:url(${file(join(TABLE, 'table-cloth.webp'))}) center/cover,${tint};background-blend-mode:multiply"></div><div style="position:absolute;inset:-6%;background:url(${file(join(TABLE, 'light.webp'))}) center/100% 100%;mix-blend-mode:soft-light;opacity:.85"></div>`;

/** It lies on the table with two mandarins, as every other card's picture is kept. */
async function picture(id, shut) {
  const img = `data:image/png;base64,${shut.toString('base64')}`;
  const png = await shot(1214, 1295, `${cloth('#8a4a3c')}<div style="position:absolute;left:317px;top:112px;width:570px;height:1060px;transform:rotate(-4deg);filter:drop-shadow(0 26px 26px rgba(24,4,6,.55)) drop-shadow(0 3px 3px rgba(24,4,6,.5))"><img src="${img}" style="width:100%;height:100%"></div><svg viewBox="0 0 1214 1295" width="1214" height="1295" style="position:absolute;inset:0">${mandarin(1052, 1046, 112, 8)}${mandarin(170, 1118, 100, -20)}</svg>`);
  await jpeg(png, `card/${id}.jpg`, 1214, 1295, 86);
  await jpeg(png, `${id}.jpg`, 960, 1024, 82);
  await jpeg(png, `${id}-thumb.jpg`, 360, 384, 80);
}

async function papers() {
  for (const paper of ['red', 'white']) {
    const { deep } = PAPERS[paper]; const lattice = paper === 'red' ? 'lattice' : 'lattice-w';
    // Seen down the opening: the paper's inside, darker the deeper it goes.
    await webp(await shot(100 * S, 60 * S, `<svg viewBox="0 0 100 60" width="${100 * S}" height="${60 * S}">${defs}<linearGradient id="down" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".12"/><stop offset=".5" stop-color="#000" stop-opacity=".5"/></linearGradient><path d="M0 2.6Q0 0 2.6 0H97.4Q100 0 100 2.6V60H0Z" fill="${deep}"/><path d="M0 2.6Q0 0 2.6 0H97.4Q100 0 100 2.6V60H0Z" fill="url(#${lattice})"/><path d="M0 0H100V60H0Z" fill="url(#down)"/></svg>${grain(0.4, 11, 0.9)}`), `red/${paper}-lining.webp`, 82);
    // The flap lifted: the same lattice, its round edge up.
    await webp(await shot(100 * S, 42 * S, `<svg viewBox="0 0 100 42" width="${100 * S}" height="${42 * S}">${defs}<path d="M0 42V17Q50 -16 100 17V42Z" fill="${deep}"/><path d="M0 42V17Q50 -16 100 17V42Z" fill="url(#${lattice})"/><path d="M0 17Q50 -16 100 17" fill="none" stroke="url(#gold)" stroke-width="1"/><linearGradient id="fold" x1="0" y1="0" x2="0" y2="1"><stop offset=".6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".42"/></linearGradient><path d="M0 42V17Q50 -16 100 17V42Z" fill="url(#fold)"/></svg>`), `red/${paper}-lift.webp`, 84);
    // The head of the slip, where the blessing is written: gold leaf on red, or fibres and a band of colours on white.
    const ground = paper === 'red' ? `<rect width="100" height="46" fill="url(#red)"/>${flecks(170, 21, 100, 46)}${gold('<rect x="3" y="3" width="94" height="40" rx="1" stroke-width=".6"/>')}` : `<rect width="100" height="46" fill="url(#white)"/>${fibres(70, 9, 100, 46)}${stripes(42.4, 3.6)}<path d="M0 42.4H100" stroke="#b98128" stroke-width=".4"/>`;
    await webp(await shot(100 * S, 46 * S, `<svg viewBox="0 0 100 46" width="${100 * S}" height="${46 * S}">${defs}${ground}</svg>${grain(0.45, 13, 0.9)}`), `red/${paper}-slip.webp`, 86);
  }
  console.log('papers drawn');
}

async function sayings() {
  for (const [id, [font, lines, ink]] of Object.entries(SAYINGS)) {
    const chinese = font === HANT || font === HANS;
    const size = chinese ? 236 : font === HANGUL ? 190 : 210;
    // The gold runs across the whole line, though each Chinese character is painted by itself, so that one can be cut (NO_DOT).
    const leafed = 'background-image:linear-gradient(100deg,#d3a043,#fbe7ac 22%,#e2b251 42%,#fdf0c4 60%,#d9a546 80%,#f7dc92);-webkit-background-clip:text;color:transparent';
    const step = 1.06;
    const word = (line) => (chinese ? [...line].map((c, n, all) => `<span style="display:inline-block;width:1em;height:1em;line-height:1em;margin:0 ${(step - 1) / 2}em;text-align:center;${leafed};background-size:${all.length * step}em 100%;background-position:${-n * step}em 0${c === '步' && font === HANT ? `;clip-path:${NO_DOT}` : ''}">${c}</span>`).join('') : line);
    const paint = ink ? 'color:#231c18' : `filter:drop-shadow(1.5px 2.5px 1.5px rgba(74,5,8,.72));${chinese ? '' : leafed}`;
    const png = await shot(1400, 700, `<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;font:${chinese || ink ? 400 : 700} ${size}px/${chinese ? 1 : 1.12} ${font};white-space:nowrap">${lines.map((line) => `<div style="padding:.12em .1em .16em;margin:-.14em 0;${paint}">${word(line)}</div>`).join('')}</div>`);
    await sharp(png).trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 4 }).resize({ width: 720, height: 310, fit: 'inside' }).webp({ quality: 80, alphaQuality: 86 }).toFile(join(PUB, `red/say-${id}.webp`));
  }
  console.log(Object.keys(SAYINGS).length, 'sayings drawn');
}

/** What a message shows: the envelope handed over, two mandarins beside it. */
async function link() {
  const shut = await sharp(await sharp(join(PUB, 'red/lunar-fu-front.webp')).png().toBuffer()).composite([{ input: await sharp(join(PUB, 'red/lunar-fu-flap.webp')).png().toBuffer(), left: 0, top: 0 }]).png().toBuffer();
  const png = await shot(1200, 630, `${cloth('#8a4a3c')}<div style="position:absolute;left:440px;top:36px;width:300px;height:558px;transform:rotate(5deg);filter:drop-shadow(0 20px 22px rgba(24,4,6,.6))"><img src="data:image/png;base64,${shut.toString('base64')}" style="width:100%;height:100%"></div><svg viewBox="0 0 1200 630" width="1200" height="630" style="position:absolute;inset:0">${mandarin(906, 452, 86, 10)}${mandarin(1042, 494, 78, -26)}${mandarin(268, 470, 92, -14)}</svg>`);
  await jpeg(png, 'share/lunar-new-year-link.jpg', 1200, 630, 84);
  console.log('link drawn');
}

if (!only || only.includes('papers')) await papers();
for (const id of Object.keys(FACES)) if (!only || only.includes('faces') || only.includes(id)) await face(id);
if (!only || only.includes('sayings')) await sayings();
if (!only || only.includes('link')) await link();
await browser.close();
