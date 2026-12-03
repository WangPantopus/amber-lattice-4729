#!/usr/bin/env node
/**
 * Builds Around you's nationwide geography (the Around you Magazine build, December 2, 2026): every US county, the
 * Census metro or micro area it belongs to, and each state, so services/aroundYou/geoResolver.js can place any point in
 * its county, metro and state with no outside call. Everything comes from the U.S. Census Bureau's public-domain files:
 *
 *   2023 Gazetteer, counties:        https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2023_Gazetteer/2023_Gaz_counties_national.zip
 *   2023 CBSA delineation (list 1):  https://www2.census.gov/programs-surveys/metro-micro/geographies/reference-files/2023/delineation-files/list1_2023.xlsx
 *   2023 cartographic county shapes: https://www2.census.gov/geo/tiger/GENZ2023/shp/cb_2023_us_county_500k.zip
 *   2023 Gazetteer, places:          https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2023_Gazetteer/2023_Gaz_place_national.zip
 *   2023 cartographic place shapes:  https://www2.census.gov/geo/tiger/GENZ2023/shp/cb_2023_us_place_500k.zip
 *   NCES Common Core of Data, 2023-24 school district (LEA) directory (U.S. Department of Education, public domain):
 *                                    https://nces.ed.gov/ccd/Data/zip/ccd_lea_029_2324_w_1a_073124.zip
 *
 * The metro tier is the Census Core-Based Statistical Area (CBSA, July 2023 delineation), not a media market: a
 * county inside a metropolitan or micropolitan area gets that area; a county outside every CBSA has none (its state
 * covers it).
 *
 * usage: node scripts/build-around-you-geo.js <folder>
 *   <folder> holds 2023_Gaz_counties_national.txt, the unzipped list1_2023.xlsx as xlsx/ (xl/sharedStrings.xml and
 *   xl/worksheets/sheet1.xml) and cb_2023_us_county_500k.shp/.dbf. Writes, under backend/data/:
 *     countyMetro.json   { counties: { fips: [name, state, lat, lng, cbsa|null, reach_km] },
 *                          states: { XX: [fips, name, lat, lng, radius_km] } }
 *     metros.json        { metros: { cbsa: [title, short, kind, states, lat, lng, radius_km, counties] } }
 *     countyShapes.json.gz  { fips: [encoded ring, …] } — each county's outline simplified to about 40 m (Douglas-Peucker)
 *                           and written as Google encoded polylines at 1e-5 degrees, so the resolver can test a point.
 *     placeReach.json    { geoid: reach_km } for every incorporated place (a town's region circle: its land area as a
 *                        circle, widened by 40% for towns that are not round); name and point come from travelTowns.json
 *     schoolDistricts.json.gz  { districts: [[leaid, name, city, state, website]] } — open regular public school
 *                        districts with a website, for the place tier's school calendars and news
 *     placeShapes.json.gz  { geoid: [encoded ring, …] } — the outline of every incorporated place with its own
 *                        government site (localGovernments.json), simplified to about 75 m and encoded as the counties'
 *                        are, so a point is placed in its town (the place tier); other towns use their circle
 * The folder also holds 2023_Gaz_place_national.txt, ccd_lea_029_2324_w_1a_073124.csv and cb_2023_us_place_500k.shp/.dbf.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/build-around-you-geo.js <folder>'); process.exit(2); }
const out = path.join(__dirname, '..', 'data');
const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8').replace(/^﻿/, '');

const VINTAGE = '2023';
const SIMPLIFY_DEG = 0.0004; // about 40 m north-south
const PRECISION = 4; // 1e-4 degrees, about 11 m
// Towns are drawn coarser than counties (a town's edge matters to its few edge homes, not to which state or metro).
const PLACE_SIMPLIFY_DEG = 0.0007; // about 75 m north-south
const FACTOR = 10 ** PRECISION;
const round = (value, places) => Number(Number(value).toFixed(places));

// ── Gazetteer: names, states, internal points, land area ────────────────────
const counties = new Map(); // fips -> { name, state, lat, lng, aland }
{
  const [header, ...lines] = read('2023_Gaz_counties_national.txt').split(/\r?\n/).filter((line) => line.trim());
  const cols = header.split('\t').map((name) => name.trim());
  const at = (name) => cols.indexOf(name);
  for (const line of lines) {
    const cells = line.split('\t').map((cell) => cell.trim());
    counties.set(cells[at('GEOID')], {
      name: cells[at('NAME')],
      state: cells[at('USPS')],
      lat: Number(cells[at('INTPTLAT')]),
      lng: Number(cells[at('INTPTLONG')]),
      aland: Number(cells[at('ALAND')]),
    });
  }
}

// ── CBSA delineation (xlsx: shared strings + the first sheet) ───────────────
function xmlText(value) {
  return value.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}
const shared = [...read('xlsx/xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)]
  .map((match) => xmlText([...match[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
const rows = [];
for (const row of read('xlsx/xl/worksheets/sheet1.xml').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
  const cells = {};
  for (const cell of row[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, column, attrs, inner = ''] = cell;
    const value = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
    if (/t="s"/.test(attrs)) cells[column] = shared[Number(value)];
    else if (/t="inlineStr"/.test(attrs)) cells[column] = xmlText(inner);
    else cells[column] = value != null ? xmlText(value) : '';
  }
  rows.push(cells);
}
const headerRow = rows.find((cells) => cells.A === 'CBSA Code');
const col = Object.fromEntries(Object.entries(headerRow).map(([column, name]) => [name, column]));
const metros = new Map(); // cbsa -> { title, kind, counties: [{ fips, central }] }
const metroOf = new Map(); // county fips -> cbsa
for (const cells of rows) {
  const cbsa = String(cells[col['CBSA Code']] || '').trim();
  if (!/^\d{5}$/.test(cbsa)) continue;
  const fips = `${String(cells[col['FIPS State Code']]).padStart(2, '0')}${String(cells[col['FIPS County Code']]).padStart(3, '0')}`;
  if (!metros.has(cbsa)) {
    metros.set(cbsa, {
      title: cells[col['CBSA Title']],
      kind: /Metropolitan/i.test(cells[col['Metropolitan/Micropolitan Statistical Area']]) ? 'metro' : 'micro',
      counties: [],
    });
  }
  if (!metros.get(cbsa).counties.some((c) => c.fips === fips)) {
    metros.get(cbsa).counties.push({ fips, central: /central/i.test(cells[col['Central/Outlying County']] || '') });
  }
  metroOf.set(fips, cbsa);
}

// ── Distances and centres ───────────────────────────────────────────────────
function km(aLat, aLng, bLat, bLng) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const h = Math.sin(rad(bLat - aLat) / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(rad(bLng - aLng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
// A group's centre: its members' internal points weighted by land area; its reach: the farthest member's point plus
// that member's own size.
function centreOf(members) {
  const total = members.reduce((sum, c) => sum + c.aland, 0) || members.length;
  const lat = members.reduce((sum, c) => sum + c.lat * (c.aland || 1), 0) / total;
  const lng = members.reduce((sum, c) => sum + c.lng * (c.aland || 1), 0) / total;
  const radius = Math.max(...members.map((c) => km(lat, lng, c.lat, c.lng) + Math.sqrt((c.aland || 0) / Math.PI) / 1000));
  return { lat: round(lat, 4), lng: round(lng, 4), radius_km: Math.ceil(radius) };
}

// "Portland-Vancouver-Hillsboro, OR-WA" -> { short: "Portland", states: ["OR", "WA"] }.
function titleParts(title) {
  const [cities, statesPart = ''] = title.split(/,\s*(?=[A-Z]{2}(?:-[A-Z]{2})*$)/);
  // "Urban Honolulu" is the Census name of Honolulu's urban area; people say Honolulu.
  const short = cities.split('-')[0].split('/')[0].trim().replace(/^Urban\s+/, '');
  return { short, states: statesPart.split('-').filter(Boolean) };
}

const metroOut = {};
for (const [cbsa, metro] of [...metros].sort(([a], [b]) => a.localeCompare(b))) {
  const members = metro.counties.map((c) => ({ ...counties.get(c.fips), fips: c.fips, central: c.central })).filter((c) => c.name);
  const core = members.filter((c) => c.central);
  const centre = centreOf(core.length ? core : members);
  const reach = Math.max(centre.radius_km, centreOf(members).radius_km);
  const { short, states } = titleParts(metro.title);
  metroOut[cbsa] = [metro.title, short, metro.kind, states, centre.lat, centre.lng, reach, members.map((c) => c.fips).sort()];
}

const STATE_FIPS = {};
for (const [fips, county] of counties) STATE_FIPS[county.state] = fips.slice(0, 2);
const STATE_NAMES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
  RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
  PR: 'Puerto Rico',
};
const statesOut = {};
for (const code of Object.keys(STATE_NAMES).sort()) {
  const members = [...counties.values()].filter((c) => c.state === code);
  if (!members.length) continue;
  const centre = centreOf(members);
  statesOut[code] = [STATE_FIPS[code], STATE_NAMES[code], centre.lat, centre.lng, centre.radius_km];
}

const countyOut = {};
for (const [fips, county] of [...counties].sort(([a], [b]) => a.localeCompare(b))) {
  if (!statesOut[county.state]) continue;
  countyOut[fips] = [county.name, county.state, round(county.lat, 4), round(county.lng, 4), metroOf.get(fips) || null, null];
}

// ── County shapes (shapefile polygons + dbf attributes) ─────────────────────
function readDbf(buffer) {
  const count = buffer.readUInt32LE(4);
  const headerLength = buffer.readUInt16LE(8);
  const recordLength = buffer.readUInt16LE(10);
  const fields = [];
  for (let offset = 32; buffer[offset] !== 0x0d; offset += 32) {
    fields.push({ name: buffer.toString('latin1', offset, offset + 11).replace(/\0.*$/, ''), length: buffer[offset + 16] });
  }
  const records = [];
  for (let i = 0; i < count; i += 1) {
    let offset = headerLength + i * recordLength + 1;
    const record = {};
    for (const field of fields) {
      record[field.name] = buffer.toString('utf8', offset, offset + field.length).trim();
      offset += field.length;
    }
    records.push(record);
  }
  return records;
}
function readShp(buffer) {
  const shapes = [];
  for (let offset = 100; offset < buffer.length;) {
    const length = buffer.readInt32BE(offset + 4) * 2;
    const start = offset + 8;
    const type = buffer.readInt32LE(start);
    const rings = [];
    if (type === 5) {
      const parts = buffer.readInt32LE(start + 36);
      const points = buffer.readInt32LE(start + 40);
      const partStarts = [];
      for (let p = 0; p < parts; p += 1) partStarts.push(buffer.readInt32LE(start + 44 + p * 4));
      const base = start + 44 + parts * 4;
      for (let p = 0; p < parts; p += 1) {
        const end = p + 1 < parts ? partStarts[p + 1] : points;
        const ring = [];
        for (let k = partStarts[p]; k < end; k += 1) {
          ring.push([buffer.readDoubleLE(base + k * 16 + 8), buffer.readDoubleLE(base + k * 16)]); // [lat, lng]
        }
        rings.push(ring);
      }
    }
    shapes.push(rings);
    offset = start + length;
  }
  return shapes;
}
function simplify(ring, tolerance) {
  if (ring.length <= 4) return ring;
  const scale = Math.cos((ring[0][0] * Math.PI) / 180);
  const keep = new Uint8Array(ring.length);
  keep[0] = 1;
  keep[ring.length - 1] = 1;
  const stack = [[0, ring.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ay, ax] = [ring[a][0], ring[a][1] * scale];
    const [by, bx] = [ring[b][0], ring[b][1] * scale];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    let worst = -1;
    let worstAt = -1;
    for (let i = a + 1; i < b; i += 1) {
      const [py, px] = [ring[i][0], ring[i][1] * scale];
      const d = len ? Math.abs(dy * px - dx * py + bx * ay - by * ax) / len : Math.hypot(px - ax, py - ay);
      if (d > worst) { worst = d; worstAt = i; }
    }
    if (worst > tolerance) {
      keep[worstAt] = 1;
      stack.push([a, worstAt], [worstAt, b]);
    }
  }
  return ring.filter((_, i) => keep[i]);
}
function encodeValue(value, chunks) {
  let v = value < 0 ? ~(value << 1) : value << 1;
  while (v >= 0x20) {
    chunks.push(String.fromCharCode((0x20 | (v & 0x1f)) + 63));
    v >>= 5;
  }
  chunks.push(String.fromCharCode(v + 63));
}
function encodeRing(ring) {
  const chunks = [];
  let lastLat = 0;
  let lastLng = 0;
  for (const [lat, lng] of ring) {
    const qLat = Math.round(lat * FACTOR);
    const qLng = Math.round(lng * FACTOR);
    encodeValue(qLat - lastLat, chunks);
    encodeValue(qLng - lastLng, chunks);
    lastLat = qLat;
    lastLng = qLng;
  }
  return chunks.join('');
}

const shapesOut = {};
{
  const records = readDbf(fs.readFileSync(path.join(dir, 'cb_2023_us_county_500k.dbf')));
  const shapes = readShp(fs.readFileSync(path.join(dir, 'cb_2023_us_county_500k.shp')));
  let points = 0;
  records.forEach((record, i) => {
    const fips = record.GEOID;
    if (!countyOut[fips]) return;
    // How far the county reaches from its internal point: its farthest outline vertex, so a county region's circle
    // holds the whole county.
    let reach = 0;
    for (const ring of shapes[i]) {
      for (const [lat, lng] of ring) reach = Math.max(reach, km(countyOut[fips][2], countyOut[fips][3], lat, lng));
    }
    countyOut[fips][5] = Math.ceil(reach);
    const rings = shapes[i].map((ring) => simplify(ring, SIMPLIFY_DEG)).filter((ring) => ring.length >= 4);
    points += rings.reduce((sum, ring) => sum + ring.length, 0);
    shapesOut[fips] = rings.map(encodeRing);
  });
  const missing = Object.keys(countyOut).filter((fips) => !shapesOut[fips]);
  console.log(`shapes: ${Object.keys(shapesOut).length} counties, ${points} points; no shape: ${missing.join(' ') || 'none'}`);
}

const source = {
  counties: `U.S. Census Bureau, ${VINTAGE} Gazetteer Files (counties): name, state, internal point, land area; public domain`,
  metros: `U.S. Census Bureau, Core-Based Statistical Areas, July ${VINTAGE} delineation (list 1); public domain`,
  shapes: `U.S. Census Bureau, ${VINTAGE} cartographic boundary file cb_${VINTAGE}_us_county_500k, simplified to about 40 m; public domain`,
};
fs.writeFileSync(path.join(out, 'countyMetro.json'), `${JSON.stringify({
  v: 1,
  vintage: VINTAGE,
  source: [source.counties, source.metros].join('. '),
  fields: { counties: ['name', 'state', 'lat', 'lng', 'cbsa', 'reach_km'], states: ['fips', 'name', 'lat', 'lng', 'radius_km'] },
  counties: countyOut,
  states: statesOut,
})}\n`);
fs.writeFileSync(path.join(out, 'metros.json'), `${JSON.stringify({
  v: 1,
  vintage: VINTAGE,
  source: `${source.metros}. Centre: the central counties' internal points weighted by land area.`,
  fields: ['title', 'short', 'kind', 'states', 'lat', 'lng', 'radius_km', 'counties'],
  metros: metroOut,
})}\n`);
fs.writeFileSync(path.join(out, 'countyShapes.json.gz'), zlib.gzipSync(Buffer.from(JSON.stringify({
  v: 1, vintage: VINTAGE, source: source.shapes, precision: PRECISION, shapes: shapesOut,
})), { level: 9 }));
// ── Places (incorporated: functional status A) ──────────────────────────────
const placeReach = {};
{
  const [header, ...lines] = read('2023_Gaz_place_national.txt').split(/\r?\n/).filter((line) => line.trim());
  const cols = header.split('\t').map((name) => name.trim());
  const at = (name) => cols.indexOf(name);
  for (const line of lines) {
    const cells = line.split('\t').map((cell) => cell.trim());
    if (cells[at('FUNCSTAT')] !== 'A') continue;
    const reach = Math.max(1, (Math.sqrt(Number(cells[at('ALAND')]) / Math.PI) / 1000) * 1.4);
    placeReach[cells[at('GEOID')]] = round(reach, 1);
  }
}

// ── School districts (NCES CCD LEA directory) ───────────────────────────────
function csvRows(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const districts = [];
{
  const [header, ...rows] = csvRows(read('ccd_lea_029_2324_w_1a_073124.csv'));
  const at = (name) => header.indexOf(name);
  for (const row of rows) {
    if (row.length < header.length) continue;
    // Regular districts (alone or in a supervisory union), open, with a website, in a state the tiers cover.
    if (!['1', '2'].includes(row[at('LEA_TYPE')]) || !['1', '3', '4', '5', '8'].includes(row[at('SY_STATUS')])) continue;
    let website = String(row[at('WEBSITE')] || '').trim();
    if (!website || !statesOut[row[at('LSTATE')]]) continue;
    if (!/^https?:\/\//i.test(website)) website = `https://${website}`;
    try {
      const url = new URL(website.replace(/^http:\/\//i, 'https://'));
      if (!url.hostname.includes('.')) continue;
      website = `https://${url.hostname.toLowerCase()}${url.pathname === '/' ? '/' : url.pathname}`;
    } catch {
      continue;
    }
    const name = row[at('LEA_NAME')].trim();
    const city = row[at('LCITY')].trim().replace(/\b([A-Z])([A-Z]+)\b/g, (_, a, b) => a + b.toLowerCase());
    districts.push([row[at('LEAID')], name, city, row[at('LSTATE')], website]);
  }
}
// Incorporated places' outlines (the same simplification and encoding as the counties').
const placeShapes = {};
let placePoints = 0;
{
  const records = readDbf(fs.readFileSync(path.join(dir, 'cb_2023_us_place_500k.dbf')));
  const shapes = readShp(fs.readFileSync(path.join(dir, 'cb_2023_us_place_500k.shp')));
  // Only the towns a place region can be made for: those with their own government site (data/localGovernments.json).
  const governed = new Set(Object.keys(JSON.parse(fs.readFileSync(path.join(out, 'localGovernments.json'), 'utf8')).places || {}));
  records.forEach((record, i) => {
    if (!placeReach[record.GEOID] || !governed.has(record.GEOID)) return;
    // Slivers smaller than about 150 m across (a parcel annexed apart from the town, a roadway hole) are left out.
    const rings = shapes[i]
      .filter((ring) => {
        const lats = ring.map((point) => point[0]);
        const lngs = ring.map((point) => point[1]);
        return (Math.max(...lats) - Math.min(...lats)) > 0.0014 || (Math.max(...lngs) - Math.min(...lngs)) > 0.0019;
      })
      .map((ring) => simplify(ring, PLACE_SIMPLIFY_DEG)).filter((ring) => ring.length >= 4);
    if (!rings.length) return;
    placePoints += rings.reduce((sum, ring) => sum + ring.length, 0);
    placeShapes[record.GEOID] = rings.map(encodeRing);
  });
}
fs.writeFileSync(path.join(out, 'placeShapes.json.gz'), zlib.gzipSync(Buffer.from(JSON.stringify({
  v: 1, vintage: VINTAGE, precision: PRECISION, shapes: placeShapes,
  source: `U.S. Census Bureau, ${VINTAGE} cartographic boundary file cb_${VINTAGE}_us_place_500k (incorporated places), `
    + 'simplified to about 75 m; public domain',
})), { level: 9 }));
console.log(`place shapes: ${Object.keys(placeShapes).length} places, ${placePoints} points`);

fs.writeFileSync(path.join(out, 'placeReach.json'), `${JSON.stringify({
  v: 1,
  vintage: VINTAGE,
  source: `U.S. Census Bureau, ${VINTAGE} Gazetteer Files (places): incorporated places' land area as a circle's radius in km, `
    + 'widened by 40%; public domain',
  reach_km: placeReach,
})}\n`);
fs.writeFileSync(path.join(out, 'schoolDistricts.json.gz'), zlib.gzipSync(Buffer.from(JSON.stringify({
  v: 1,
  vintage: '2023-24',
  source: 'U.S. Department of Education, NCES Common Core of Data, 2023-24 Local Education Agency directory '
    + '(ccd_lea_029_2324_w_1a_073124): open regular public school districts with a website; public domain',
  fields: ['leaid', 'name', 'city', 'state', 'website'],
  districts,
})), { level: 9 }));

const size = (name) => `${(fs.statSync(path.join(out, name)).size / 1024).toFixed(0)} KB`;
console.log(`counties ${Object.keys(countyOut).length} (${size('countyMetro.json')}), states ${Object.keys(statesOut).length}, `
  + `metros ${Object.keys(metroOut).length} (${size('metros.json')}), shapes ${size('countyShapes.json.gz')}, `
  + `places ${Object.keys(placeReach).length} (${size('placeReach.json')}, outlines ${size('placeShapes.json.gz')}), `
  + `districts ${districts.length} (${size('schoolDistricts.json.gz')})`);
