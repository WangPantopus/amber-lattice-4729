'use strict';
// Arkansas: every county assessor's parcels and values in one file, which the Arkansas GIS Office puts out each April and October. Its standard for the file says it's given out "at no fee to private or public
// users", its portal licenses what it publishes CC BY 4.0, and the notice inside the file only disclaims accuracy (read December 23, 2026). The layer's summary, "for real estate ad valorem tax valuation, research
// and assessment purposes only, and is not considered a legal boundary", says what the counties keep it for. Credited on the data sources page.
//   Address, what the parcel's type says stands there, the assessor's full value of land and building, and the lot: the acres it's taxed on where they fit the drawn shape, else the shape's own
// No year built, size, rooms or sales. The owner's name is never decoded (lib/fgdb.cjs), nor the assessed value: a limit on yearly rises, lower for a home its owner lives in, tells those homes apart.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { download } = require('../lib/tables.cjs');
const { catalog, rows } = require('../lib/fgdb.cjs');
const { homeRecord, slowly } = require('../lib/one-layer.cjs');
const { isoDate } = require('../lib/addresses.cjs');
const { positive, word } = require('../lib/values.cjs');
const { placeNearby } = require('../lib/address-places.cjs');
const { censusZones, zoneRecords } = require('../lib/zip-zones.cjs');
const { log } = require('../lib/log.cjs');

const FILE = 'https://geostor-vectors.s3.amazonaws.com/Planning_Cadastre/FGDB/PARCEL_POLYGON_CAMP.gdb.zip';
const COLUMNS = ['CountyFips', 'County', 'ParcelId', 'AdrNum', 'PreDir', 'PstrNam', 'PstrType', 'PsufDir', 'AdrCity', 'AdrZip5', 'ParcelType', 'ImpValue', 'LandValue', 'TotalValue', 'TaxArea', 'CAMADate', 'Shape_Area', 'Shape'];
const SQUARE_METERS_PER_ACRE = 4046.8564;
// Fewer records than each county can have unless its part of the file has changed.
const COUNTIES = {
  '001': 8400, '003': 8700, '005': 19300, '007': 106100, '009': 14400, '011': 4800, '013': 2100, '015': 12400, '017': 4200, '019': 7700, '021': 7300, '023': 14500, '025': 2100, '027': 7000, '029': 8000,
  '031': 37100, '033': 21300, '035': 18100, '037': 7200, '039': 3000, '041': 3700, '043': 5600, '045': 41800, '047': 7300, '049': 5500, '051': 37900, '053': 7100, '055': 16400, '057': 8700, '059': 11900,
  '061': 5200, '063': 14500, '065': 16700, '067': 6400, '069': 28200, '071': 8900, '073': 3500, '075': 2900, '077': 2800, '079': 3600, '081': 5100, '083': 9300, '085': 23200, '087': 7000, '089': 5800,
  '091': 15500, '093': 16400, '095': 3500, '097': 4600, '099': 3200, '101': 500, '103': 6000, '105': 4400, '107': 6900, '109': 4900, '111': 7600, '113': 8600, '115': 20300, '117': 3300, '119': 130500,
  '121': 7900, '123': 7700, '125': 50800, '127': 4100, '129': 4000, '131': 43700, '133': 5600, '135': 9100, '137': 6000, '139': 12700, '141': 8900, '143': 75500, '145': 27400, '147': 2900, '149': 6800,
};

// The file's columns hold four letters of a street's type. In five counties a circle is CR.
const TYPES = { DRIV: 'DR', TRAI: 'TRL', PLAC: 'PL', STRE: 'ST', COUR: 'CT', POIN: 'PT', TERR: 'TER', TRAC: 'TRCE', AVEN: 'AVE', CUTO: 'CUTOFF', CIRC: 'CIR', TR: 'TRL', AV: 'AVE', LP: 'LOOP', PKY: 'PKWY' };
const CIRCLES = new Set(['023', '085', '113', '133', '135']);
const DIRECTION = /^[NSEW]{1,2}$/;
// Where a parcel outside any town says so in the town's place.
const NO_TOWN = /^(?:RURAL|RURBAN|COUNTY|CITY|NONE|N\/A|NA|UNKNOWN|OUTSIDE|UNINCORPORATED)\b|^\W*$/;

/** "123 MAPLE RD": a road's other name in brackets ("OLD MILL (CO RD 12)") isn't part of it. */
function lineOf(row, code) {
  const name = String(row.PstrNam ?? '').replace(/\s*\([^)]*\)?\s*/g, ' ').trim().toUpperCase();
  if (!(row.AdrNum > 0) || !name) return null;
  const [pre, kind, post] = [row.PreDir, row.PstrType, row.PsufDir].map((text) => String(text ?? '').trim().toUpperCase());
  return [row.AdrNum, DIRECTION.test(pre) ? pre : '', name, kind === 'CR' && CIRCLES.has(code) ? 'CIR' : TYPES[kind] || kind, DIRECTION.test(post) ? post : ''].filter(Boolean).join(' ');
}

/**
 * What stands on a parcel by its type: R homes, A farms, C business, I industry, E exempt; then I improved, V vacant, M something small on the land. A small thing worth $20,000 or more may be a home. What CR
 * means isn't published (its buildings are worth what houses are), nor which exempt types may be somebody's home, so those are a building and no more.
 */
function kindOf(type, building) {
  if (type === 'MH') return ['property', 'mobile_home'];
  if (!type || /^[RA][IB]$/.test(type)) return ['property', null];
  if (type === 'CR' || (/^E[BHX]$/.test(type) && building)) return ['building', null];
  if (/^[RA]/.test(type)) return [building >= 20000 ? 'property' : 'parcel', null];
  return [/^(?:[CI]V|V[A-Z])$/.test(type) && !(building >= 20000) ? 'parcel' : 'other', null];
}
function wordsOf(type) {
  if (type === 'MH') return 'Manufactured home';
  if (/^.V$|^V/.test(type)) return 'Vacant land';
  return { RI: 'Residential', RB: 'Residential', AI: 'Agricultural', CI: 'Commercial', CM: 'Commercial', II: 'Industrial' }[type] || null;
}

/** The middle of a parcel's shape, from the file's meters (UTM zone 15 north, NAD83) to longitude and latitude, by Snyder's series. */
function middleOf(rings) {
  const corners = (rings || []).flat();
  if (!corners.length) return null;
  const halfway = (axis) => { let [low, high] = [Infinity, -Infinity]; for (const corner of corners) { low = Math.min(low, corner[axis]); high = Math.max(high, corner[axis]); } return (low + high) / 2; };
  const [radius, flat, scale] = [6378137, 1 / 298.257222101, 0.9996];
  const e2 = flat * (2 - flat);
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const along = halfway(1) / scale / (radius * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256));
  const foot = along + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * along) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * along) + (151 * e1 ** 3 / 96) * Math.sin(6 * along);
  const [sin, cos, tan2] = [Math.sin(foot), Math.cos(foot), Math.tan(foot) ** 2];
  const second = e2 / (1 - e2);
  const c = second * cos ** 2;
  const normal = radius / Math.sqrt(1 - e2 * sin ** 2);
  const meridian = radius * (1 - e2) / (1 - e2 * sin ** 2) ** 1.5;
  const d = (halfway(0) - 500000) / (normal * scale);
  const latitude = foot - (normal * Math.tan(foot) / meridian) * (d ** 2 / 2 - (5 + 3 * tan2 + 10 * c - 4 * c ** 2 - 9 * second) * d ** 4 / 24 + (61 + 90 * tan2 + 298 * c + 45 * tan2 ** 2 - 252 * second - 3 * c ** 2) * d ** 6 / 720);
  const longitude = (d - (1 + 2 * tan2 + c) * d ** 3 / 6 + (5 - 2 * c + 28 * tan2 - 3 * c ** 2 + 8 * second + 24 * tan2 ** 2) * d ** 5 / 120) / cos;
  return [-93 + longitude * 180 / Math.PI, latitude * 180 / Math.PI];
}

async function* build({ work, today }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const day = today.toISOString().slice(0, 10);
  const dir = path.join(work, 'ar-parcels');
  const folder = path.join(dir, 'gdb');
  if (!fs.existsSync(folder)) {
    const zip = path.join(dir, 'parcels.zip');
    download(FILE, zip);
    execFileSync('unzip', ['-q', '-o', zip, '-d', folder], { maxBuffer: 1e9 });
    execFileSync('chmod', ['-R', 'u+w', folder]);
  }
  const tables = catalog(path.join(folder, fs.readdirSync(folder).find((file) => file.endsWith('.gdb'))));
  const table = [...tables.keys()].find((name) => /PARCEL_POLYGON_CAMP$/.test(name));
  if (!table) throw new Error('Arkansas\'s file no longer has its parcels');
  const counties = new Map();
  for (const row of rows(tables.get(table), COLUMNS)) {
    const code = String(row.CountyFips ?? '').padStart(3, '0').slice(-3);
    const number = word(row.ParcelId)?.replace(/\s+/g, ' ');
    if (!number || (only.length && !only.includes(`05${code}`))) continue;
    if (!counties.has(code)) counties.set(code, { name: `${word(row.County)} County`, date: 0, pieces: new Map(), parcels: new Map(), lines: new Map() });
    const county = counties.get(code);
    county.date = Math.max(county.date, row.CAMADate || 0);
    county.pieces.set(number, (county.pieces.get(number) || 0) + 1);
    const line = lineOf(row, code);
    if (!line || county.parcels.has(number)) continue;
    county.lines.set(line, (county.lines.get(line) || 0) + 1);
    const city = String(row.AdrCity ?? '').trim().toUpperCase();
    county.parcels.set(number, {
      line, city: NO_TOWN.test(city) ? '' : city, zip: row.AdrZip5 >= 71600 && row.AdrZip5 <= 72999 ? String(row.AdrZip5) : '', type: String(row.ParcelType ?? '').trim().toUpperCase(),
      building: positive(row.ImpValue), land: positive(row.LandValue), whole: positive(row.TotalValue), taxed: positive(row.TaxArea), drawn: positive(row.Shape_Area) ? row.Shape_Area / SQUARE_METERS_PER_ACRE : null, middle: middleOf(row.Shape),
    });
  }
  const zones = await censusZones('716', '717', '718', '719', '720', '721', '722', '723', '724', '725', '726', '727', '728', '729');
  const failed = [];
  for (const [code, { name, date, pieces, parcels, lines }] of [...counties].sort()) {
    const fips = `05${code}`;
    const asOf = isoDate(date) || day;
    const { aged, stale_after_days: stands } = slowly(asOf, day);
    // The values are the assessor's on the day the county's part was taken from its books.
    const valueYear = Number(asOf.slice(0, 4));
    const records = [];
    const middles = new Map();
    for (const [number, { line, city, zip, type, building, land, whole, taxed, drawn, middle }] of parcels) {
      const kind = kindOf(type, building);
      // Bare land carries the address of a house beside it or across the farm: the house keeps it.
      if (kind[0] === 'parcel' && lines.get(line) > 1) continue;
      const alone = pieces.get(number) === 1;
      const made = homeRecord({
        fips, county: name, number, line, city, zip, kind: () => kind, words: wordsOf(type), code: /^E/.test(type) ? null : type, market: whole, land, building, valueYear,
        acres: taxed && (!alone || !drawn || (taxed > drawn / 2 && taxed < drawn * 2)) ? taxed : null, drawnAcres: alone ? drawn : null, aged,
      }, day);
      if (!made) continue;
      records.push(made);
      if (middle) middles.set(made.id, middle);
    }
    log(`${name}: ${records.length} addresses on ${pieces.size} parcels`);
    // One county's part of the file changing leaves the others built.
    if (!COUNTIES[code] || records.length < COUNTIES[code]) {
      failed.push(name);
      continue;
    }
    placeNearby(records, ({ id }) => middles.get(id), { work, fips, state: 'AR', name });
    await zoneRecords(records, ({ id }) => middles.get(id), { name, zones });
    yield {
      fips, state: 'AR', name, publisher: `${name} Assessor and the Arkansas GIS Office`, dataset: 'statewide parcels from the county assessors (CC BY 4.0)', method: 'state', source: 'ar-parcels', title: 'State records', as_of: asOf > day ? day : asOf, stale_after_days: stands, records,
    };
  }
  if (failed.length) throw new Error(`${failed.length} of ${counties.size} counties weren't built, for want of addresses: ${failed.join(', ')}`);
}

module.exports = {
  build,
  dictionary: {
    layer: 'the state\'s parcel file',
    facts: { market_value: 'TotalValue', market_land_value: 'LandValue', market_building_value: 'ImpValue', value_year: 'CAMADate', lot_acres: ['TaxArea', 'Shape_Area'], land_use: 'ParcelType', county_use_code: 'ParcelType' },
  },
};
