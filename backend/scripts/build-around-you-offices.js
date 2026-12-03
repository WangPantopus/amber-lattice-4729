#!/usr/bin/env node
/**
 * Builds backend/data/countyOffices.json: the National Weather Service forecast office for each county (its county
 * warning area), from the Weather Service's own county table (https://www.weather.gov/gis/Counties, c_16ap26.zip,
 * public domain). Around you reads each county's forecast discussion from that office
 * (services/aroundYou/feeds/forecastDiscussion.js) without asking anyone per county.
 *
 *   node scripts/build-around-you-offices.js <path/to/c_16ap26.dbf>
 *
 * The table names several offices for 18 counties split between them. For those, SPLIT_COUNTIES gives the office the
 * Weather Service's own point forecast (forecast.weather.gov/MapClick.php) named for the county's largest town on
 * 2026-12-02 (Key West for Monroe County, Florida); each is one of the offices the table lists. Only the states, DC
 * and Puerto Rico are kept.
 */
const fs = require('fs');
const path = require('path');

const SPLIT_COUNTIES = {
  '04007': 'PSR', '04021': 'PSR', '06003': 'STO', '06017': 'STO', '06035': 'REV', '06049': 'REV', '06057': 'STO',
  '06061': 'STO', '06063': 'REV', '06065': 'SGX', '06071': 'SGX', '06091': 'STO', '06109': 'STO', '23025': 'GYX',
  '32023': 'VEF', '36011': 'BGM', '49037': 'GJT', '12087': 'KEY',
};

// A dBASE III table (a shapefile's .dbf): its rows as { FIELD: text }.
function readDbf(file) {
  const buf = fs.readFileSync(file);
  const count = buf.readUInt32LE(4);
  const headerLength = buf.readUInt16LE(8);
  const recordLength = buf.readUInt16LE(10);
  const fields = [];
  for (let at = 32; buf[at] !== 0x0d; at += 32) {
    fields.push({ name: buf.toString('latin1', at, at + 11).replace(/\0.*$/, ''), length: buf[at + 16] });
  }
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const start = headerLength + i * recordLength;
    if (buf[start] === 0x2a) continue; // a deleted record
    let at = start + 1;
    const row = {};
    for (const field of fields) {
      row[field.name] = buf.toString('latin1', at, at + field.length).trim();
      at += field.length;
    }
    rows.push(row);
  }
  return rows;
}

const input = process.argv[2];
if (!input) {
  console.error('usage: node scripts/build-around-you-offices.js <path/to/c_16ap26.dbf>');
  process.exit(2);
}
const listedBy = new Map(); // fips -> the offices its records name
for (const row of readDbf(input)) {
  if (!/^\d{5}$/.test(row.FIPS)) continue;
  const state = Number(row.FIPS.slice(0, 2));
  if (!(state <= 56 || state === 72)) continue;
  const listed = String(row.CWA || '').match(/[A-Z]{3}/g) || [];
  if (!listedBy.has(row.FIPS)) listedBy.set(row.FIPS, new Set());
  listed.forEach((office) => listedBy.get(row.FIPS).add(office));
}
const offices = {};
let split = 0;
for (const [fips, listed] of listedBy) {
  if (!listed.size) continue;
  let office = [...listed][0];
  if (listed.size > 1) {
    office = SPLIT_COUNTIES[fips];
    if (!office || !listed.has(office)) throw new Error(`county ${fips} is split (${[...listed].join('/')}) with no office chosen`);
    split += 1;
  }
  offices[fips] = office;
}
const sorted = Object.fromEntries(Object.keys(offices).sort().map((fips) => [fips, offices[fips]]));
const out = path.join(__dirname, '..', 'data', 'countyOffices.json');
fs.writeFileSync(out, `${JSON.stringify({
  v: 1,
  source: 'National Weather Service county warning areas, c_16ap26 (https://www.weather.gov/gis/Counties), public domain',
  offices: sorted,
})}\n`);
console.log(`wrote ${out}: ${Object.keys(sorted).length} counties, ${new Set(Object.values(sorted)).size} offices, ${split} split counties`);
