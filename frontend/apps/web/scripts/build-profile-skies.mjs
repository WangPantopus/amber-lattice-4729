#!/usr/bin/env node
// Draws the skies of a person's profile for each kind of weather (public/profile-sources/sky-<time>[-<weather>][-soft].svg):
// the desktop card's and the printed card's (390 × 150, firs) and the phone header's (390 × 120, two soft hills).
// The design's own pictures (day, dawn, night and the rainy evening, plain and soft) are never written: their firs,
// stars and drops are read from them, so every sky shares one drawing. Run it after changing a colour below:
//   node scripts/build-profile-skies.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public/profile-sources');
const DRAWN = new Set(['day', 'dawn', 'night', 'evening-rain']);
const read = (name) => fs.readFileSync(path.join(DIR, `${name}.svg`), 'utf8');
const n = (value) => String(Math.round(value * 10) / 10);

const firs = [...read('sky-day').matchAll(/M (-?[\d.]+) 150 L (-?[\d.]+) (\d+) L (-?[\d.]+) 150 Z/g)].map(([, left, x, top, right]) => ({ left: +left, x: +x, top: +top, right: +right }));
const drops = [...read('sky-evening-rain').matchAll(/M (\d+) (\d+) l -5 14/g)].map(([, x, y]) => ({ x: +x, y: +y }));

// Five flat bands from the top down; then the far hill and the firs, and the clouds' three tones (near, wide, small).
const SKIES = {
  evening: { bands: ['#77709f', '#a581a8', '#d0939f', '#ebae93', '#f7d0a2'], hill: '#77667c', fir: '#3b3a50' },
  'day-cloudy': { bands: ['#9fb0bf', '#aebdca', '#bfccd6', '#d0dae1', '#e0e7ec'], hill: '#75937f', fir: '#3d6450', clouds: ['#d3dce3', '#dde4ea', '#bccad5'] },
  'day-fog': { bands: ['#b4c0ca', '#c1cbd3', '#ced6dc', '#dae0e5', '#e5e9ec'], hill: '#93a79d', fir: '#6d877a', mist: ['#ffffff', 0.62] },
  'day-rain': { bands: ['#7b8fa2', '#899cae', '#99abba', '#acbac7', '#c0ccd5'], hill: '#587667', fir: '#315244', clouds: ['#a5b5c3', '#b0bec9', '#94a6b6'], drops: 0.5 },
  'day-snow': { bands: ['#9fafc1', '#b0bdcc', '#c2cdd8', '#d3dce4', '#e3e9ef'], hill: '#f4f7fa', fir: '#5b7385', clouds: ['#cfd8e1', '#d9e0e8', '#bcc8d5'], flakes: 0.95 },
  'day-storm': { bands: ['#3f4c5c', '#4b5969', '#596878', '#6a7988', '#7e8c99'], hill: '#3b5046', fir: '#22352c', clouds: ['#56656f', '#616f7b', '#4a5864'], drops: 0.42, bolt: true },
  'dawn-cloudy': { bands: ['#a6aabf', '#b6b3c4', '#c9bec6', '#dacac5', '#e8d8ca'], hill: '#87968f', fir: '#465b52', clouds: ['#d3ced6', '#dfd6d6', '#bebdcb'] },
  'dawn-fog': { bands: ['#b9bccd', '#c8c5d1', '#d7ced3', '#e4d9d5', '#eee4da'], hill: '#a5aaa5', fir: '#7c8a83', mist: ['#fffaf5', 0.6] },
  'dawn-rain': { bands: ['#7a829c', '#8a8da3', '#9d99a8', '#b2a7ad', '#c6b6b2'], hill: '#69776f', fir: '#384b44', clouds: ['#a39fae', '#b0a9b2', '#9092a6'], drops: 0.48 },
  'dawn-snow': { bands: ['#a3adc8', '#b6bacf', '#cac6d4', '#dcd2d7', '#ecdfd9'], hill: '#f7f3f4', fir: '#66748a', clouds: ['#d2cfdb', '#ddd6dc', '#bec1d2'], flakes: 0.95 },
  'dawn-storm': { bands: ['#42475e', '#4f5168', '#605d71', '#74697a', '#8a7782'], hill: '#444d51', fir: '#27312f', clouds: ['#5e5b6f', '#696476', '#4d4f65'], drops: 0.4, bolt: true },
  'evening-cloudy': { bands: ['#676b89', '#7b7a94', '#94899d', '#ae9aa2', '#c6ada7'], hill: '#676a75', fir: '#383e4c', clouds: ['#9a93a7', '#a89dab', '#85859c'] },
  'evening-fog': { bands: ['#85889f', '#9796a9', '#aaa3b1', '#bdb2b7', '#cec1be'], hill: '#878793', fir: '#62666f', mist: ['#f3ecec', 0.42] },
  'evening-snow': { bands: ['#6f7a9b', '#858ba7', '#9f9db2', '#b8aeba', '#d1c2c5'], hill: '#dfe2ec', fir: '#4c5873', clouds: ['#a3a1b5', '#afaaba', '#8e92ab'], flakes: 0.9 },
  'evening-storm': { bands: ['#2d3345', '#383c50', '#47465a', '#5a5365', '#6f6270'], hill: '#2f3540', fir: '#191e27', clouds: ['#484759', '#524e60', '#3a3d50'], drops: 0.34, bolt: true },
  'night-cloudy': { bands: ['#131a27', '#192130', '#20293a', '#283245', '#313d52'], hill: '#151d29', fir: '#090d14', clouds: ['#2b3649', '#323e52', '#222c3d'] },
  'night-fog': { bands: ['#1b2330', '#232c3b', '#2c3646', '#374253', '#434f61'], hill: '#262f3c', fir: '#171e28', mist: ['#aab6c8', 0.24] },
  'night-rain': { bands: ['#0c1422', '#121c2d', '#192539', '#213047', '#2b3c55'], hill: '#101926', fir: '#070b12', clouds: ['#233148', '#2a3950', '#1a2638'], drops: 0.3 },
  'night-snow': { bands: ['#18223a', '#202c47', '#2a3855', '#364665', '#455777'], hill: '#8c9db6', fir: '#2c3a52', clouds: ['#34435f', '#3d4d6a', '#2a3852'], flakes: 0.8 },
  'night-storm': { bands: ['#070a12', '#0c111c', '#121927', '#1a2333', '#232e41'], hill: '#0a0f18', fir: '#04060a', clouds: ['#1d2637', '#242e41', '#151c2a'], drops: 0.28, bolt: true },
};

const ellipse = (cx, cy, rx, ry, fill, opacity) => `<ellipse cx="${cx}" cy="${n(cy)}" rx="${rx}" ry="${ry}" fill="${fill}"${opacity ? ` opacity="${opacity}"` : ''}/>`;

/** A hex colour with each channel times `k`. */
function darker(hex, k) {
  return `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('')}`;
}

function draw(name, soft) {
  const sky = SKIES[name];
  const height = soft ? 120 : 150;
  const up = height / 150; // where things sit in the shorter band; their size stays
  const snow = name.endsWith('-snow');
  const storm = name.endsWith('-storm');
  const out = [];
  if (soft) out.push('<defs><linearGradient id="mist" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity="0"/><stop offset="1" stop-color="#ffffff" stop-opacity="0.16"/></linearGradient></defs>');
  sky.bands.forEach((fill, i) => out.push(`<rect x="0" y="${n((i * height) / 5)}" width="390" height="${n(height / 5 + 0.5)}" fill="${fill}"/>`));
  if (name === 'evening') {
    // The low sun and one long cloud, as the dawn picture has them, on the other side.
    out.push(`<circle cx="318" cy="${n(soft ? 89.6 : 112)}" r="22" fill="#fcd9a0"/>`, ellipse(118, 44 * up, 74, 10, '#ffffff', 0.34), ellipse(232, 62 * up, 48, 7, '#ffffff', 0.26));
  }
  if (sky.clouds) {
    const [near, wide, small] = sky.clouds;
    // A grey lid: the rainy evening's three clouds, and two more that close it at the corners.
    out.push(ellipse(8, 14 * up, 84, 15, small), ellipse(372, 16 * up, 90, 16, small), ellipse(190, 22 * up, 60, 11, small),
      ellipse(86, 34 * up, 70, 15, near), ellipse(282, 52 * up, 92, 17, wide));
    if (storm) out.push(ellipse(150, 48 * up, 78, 14, near));
  }
  if (sky.bolt) out.push(`<path transform="translate(0 ${n(60 * up - 60)})" d="M 322 58 L 308 83 L 317 83 L 311 103 L 331 76 L 321 76 L 328 58 Z" fill="#fbe9a8" opacity="0.92"/>`);
  if (sky.drops) {
    const long = storm ? 'l -7 19' : 'l -5 14';
    out.push(`<path d="${drops.map(({ x, y }) => `M ${x} ${n(y * up)} ${long}`).join(' ')}" fill="none" stroke="#ffffff" stroke-width="1.1" opacity="${sky.drops}" stroke-linecap="round"/>`);
  }
  const flakes = sky.flakes ? `<g fill="#ffffff" opacity="${sky.flakes}">${drops.map(({ x, y }, i) => `<circle cx="${x}" cy="${n(y * up)}" r="${[1.2, 1.7, 2.1][i % 3]}"/>`).join('')}</g>` : '';
  if (soft) {
    const [back, front] = snow ? [1, 1] : [0.7, 0.8];
    out.push(flakes, `<path d="M 0 120 L 0 94 Q 66.5 78 135.4 96 T 284.5 91 T 390 100 L 390 120 Z" fill="${darker(sky.hill, back)}" fill-opacity="${snow ? 0.6 : 0.4}"/>`,
      `<path d="M 0 120 L 0 105 Q 94.1 93 190.4 105 T 390 103 L 390 120 Z" fill="${darker(snow ? sky.hill : sky.fir, snow ? 1 : front)}" fill-opacity="${snow ? 0.9 : 0.6}"/>`);
  } else {
    out.push(`<path d="M 0 150 L 0 122 Q 90 96 190 116 Q 290 134 390 104 L 390 150 Z" fill="${sky.hill}"/>`);
    out.push(`<path d="${firs.map((t) => `M ${n(t.left)} 150 L ${n(t.x)} ${t.top} L ${n(t.right)} 150 Z`).join(' ')}" fill="${sky.fir}"/>`);
    out.push(flakes);
  }
  if (sky.mist) {
    const [fill, opacity] = sky.mist;
    // Banks of fog across the sky and over the hills, thinning out at both ends.
    out.push(`<linearGradient id="fog"><stop offset="0" stop-color="${fill}" stop-opacity="0"/><stop offset="0.3" stop-color="${fill}"/><stop offset="0.7" stop-color="${fill}"/><stop offset="1" stop-color="${fill}" stop-opacity="0"/></linearGradient>`);
    for (const [x, y, width, tall, k] of [[-70, 30, 330, 12, 0.6], [150, 50, 330, 13, 0.7], [-90, 74, 400, 15, 0.9], [90, 96, 390, 16, 1], [-80, 115, 380, 16, 1], [130, 131, 360, 14, 1]]) {
      out.push(`<rect x="${x}" y="${n(y * up)}" width="${width}" height="${tall}" rx="${tall / 2}" fill="url(#fog)" opacity="${n(opacity * k * 10) / 10}"/>`);
    }
  }
  if (soft) out.push('<rect x="0" y="110" width="390" height="10" fill="url(#mist)"/>');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 390 ${height}" width="390" height="${height}">${out.join('')}</svg>`;
}

if (!firs.length || !drops.length) throw new Error('The design pictures changed: no firs or drops read');
for (const name of Object.keys(SKIES)) {
  if (DRAWN.has(name)) throw new Error(`${name} is the design's own picture`);
  for (const soft of [false, true]) fs.writeFileSync(path.join(DIR, `sky-${name}${soft ? '-soft' : ''}.svg`), draw(name, soft));
}
console.log(`${Object.keys(SKIES).length * 2} skies written`);
