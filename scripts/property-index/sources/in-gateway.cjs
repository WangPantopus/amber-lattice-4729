'use strict';
// Indiana: every county's real property file, one fixed-width table a county, as the Department of Local Government Finance publishes it on Indiana
// Gateway (the state's layout is 50 IAC 26-20-4), with each parcel's last sale from the state's sales disclosure forms, which STATS Indiana
// publishes weekly, back to July 2008, and its city, school district and, where the file has no deeded acres, its area from the state's parcel map.
// All three are free public downloads that state no limit on use (read December 22, 2026); the map asks for credit, on the web's data sources page.
// Assessed values, which Indiana sets at market value in use, acres, property class, zoning, public water and sewer, legal description and last
// sale. No year built, size, bedrooms or baths: the state collects a dwelling table from every county and doesn't publish it. Owner and mailing
// columns, the tax caps and deductions that say whether a home is its owner's, and the forms' buyers, sellers and homestead answers are never read.
// A parcel whose owner asked for anonymity (IC 36-1-8.5) carries no facts.

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { download, streamLines, zipMembers, zipDates, zipTable, USER_AGENT } = require('../lib/tables.cjs');
const { layerRows, cached } = require('../lib/services.cjs');
const { isoDate, zipCode, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { isHomeSale } = require('../lib/sales.cjs');
const { mapLot } = require('../lib/held.cjs');
const { log } = require('../lib/log.cjs');

const GATEWAY = 'https://gateway.ifionline.org/public/download.aspx';
const SALES = 'https://www.stats.indiana.edu/topic/sdf.asp';
const PARCEL_MAP = 'https://gisdata.in.gov/server/rest/services/Hosted/Parcel_Boundaries_of_Indiana_Current/FeatureServer/0';
// Each column's first and last character (50 IAC 26-20-4(b)).
const LAYOUT = {
  parcel: [1, 25], street: [94, 153], city: [154, 183], zip: [184, 193], class: [194, 196], neighborhood: [197, 208], water: [452, 452], sewer: [453, 453],
  zoning: [463, 467], land: [469, 480], building: [481, 492], total: [493, 504], acres: [697, 708], legal: [750, 1249], anonymous: [1250, 1250],
};

// The state's property class codes (its Code List Manual, June 2025, list 1), in plainer words.
const CLASSES = {
  100: 'Farm, vacant land', 141: 'Farm with a mobile home', 149: 'Farm with a mobile home', 199: 'Farm, other use',
  401: 'Apartments, 4 to 19 families', 402: 'Apartments, 20 to 39 families', 403: 'Apartments, 40 or more families', 415: 'Mobile home park',
  500: 'Residential vacant lot', 509: 'Residential vacant land, part of another parcel', 556: 'Condominium', 557: 'Condominium common area', 558: 'Condominium master record',
  590: 'Mobile home', 591: 'Mobile home', 598: 'Residential, on leased land', 599: 'Residential, other structures',
};
const TENS = { 50: 'Residential vacant land', 51: 'One-family dwelling', 52: 'Two-family dwelling', 53: 'Three-family dwelling', 54: 'Mobile or manufactured home', 55: 'Condominium unit' };
const HUNDREDS = { 1: 'Farm', 2: 'Mineral', 3: 'Industrial', 4: 'Commercial', 6: 'Exempt', 8: 'Utility' };
const classWords = (code) => CLASSES[code] || TENS[code.slice(0, 2)] || HUNDREDS[code[0]] || null;

function useOf(code, unit, built) {
  if (/^51/.test(code)) return ['property', 'house'];
  if (/^55[0-6]$/.test(code)) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/^(54[0-5]|59[01]|141|149)$/.test(code)) return ['property', 'mobile_home'];
  if (/^5[23]/.test(code)) return ['building', 'multi_unit'];
  if (/^40[123]$/.test(code)) return ['building', 'apartment'];
  // A house on leased land (around the lakes) is taxed apart from the land under it.
  if (code === '598') return built ? ['property', 'house'] : ['parcel', null];
  // A farm's class (100 to 199) doesn't say whether a house stands on it. Where its buildings are worth $20,000 or more, or a lot classed vacant has one that is,
  // what stands there isn't said.
  if (/^(1\d\d|50\d)$/.test(code) && built >= 20000) return ['property', null];
  if (/^(50\d|100|300|309|400|409)$/.test(code)) return ['parcel', null];
  return ['other', null];
}

// "49-07-12-118-010.000-101", as the tax bill prints the state's 18 digits.
const billed = (digits) => digits.replace(/^(\d\d)(\d\d)(\d\d)(\d{3})(\d{3})(\d{3})(\d{3})$/, '$1-$2-$3-$4-$5.$6-$7');

function fromLine(line, { fips, county, number, year, sales, map }) {
  const row = Object.fromEntries(Object.entries(LAYOUT).map(([name, [first, last]]) => [name, line.slice(first - 1, last).trim()]));
  // Two homes on one parcel ("4525-27 W 5TH AVE") are filed at the first's number.
  // Whitley, the state's county 92, ends some lines with its number ("DR-92").
  const street = row.street.replace(/\s+/g, ' ').replace(/^(\d+)-\d+(?=\s)/, '$1').replace(/\s*-\s*(\d\d)$/, (end, last) => (last === number ? '' : end));
  const parsed = /^[1-9]/.test(street) ? parse(street) : null;
  if (!parsed?.number || !row.parcel) return null;
  const { form, ...located } = parsed;
  const address = { ...located, city: String(word(row.city) || '').toUpperCase(), zip: /^0{5}/.test(row.zip) ? '' : zipCode(row.zip) };
  const [kind, homeType] = useOf(row.class, address.unit, positive(row.building));
  const id = `pp:${kind}:${fips}:${row.parcel}`;
  if (row.anonymous === 'Y') return { id, kind, home_type: homeType, address, facts: {}, restricted: true };
  const facts = { parcel_number: billed(row.parcel), county, fips };
  put(facts, 'address_on_record', onRecord(row.street));
  put(facts, 'land_use', classWords(row.class));
  put(facts, 'county_use_code', word(row.class));
  put(facts, 'neighborhood', word(row.neighborhood));
  put(facts, 'zoning', word(row.zoning));
  put(facts, 'legal_description', word(row.legal)?.replace(/\s+/g, ' ').slice(0, 300));
  // A county that doesn't keep these says N everywhere, so only a yes says anything.
  if (row.water === 'Y') facts.water_source = 'Public water';
  if (row.sewer === 'Y') facts.sewer = 'Public sewer';
  const place = map.get(row.parcel);
  put(facts, 'municipality', place?.city);
  put(facts, 'school_district', place?.school);
  // Four of the twelve digits are decimals. A condominium's acres are the complex's. Many counties leave them out, and there the map's area stands:
  // where a parcel has both, half are within 1% of each other and five in six within 10%.
  const deeded = positive(row.acres) / 10000 || null;
  const measured = !deeded && place?.acres > 0;
  if (!/^55/.test(row.class) && kind !== 'unit') put(facts, 'lot_acres', deeded || (measured ? place.acres : null));
  put(facts, 'assessed_value', positive(row.total));
  put(facts, 'assessed_land_value', positive(row.land));
  put(facts, 'assessed_building_value', positive(row.building));
  if (facts.assessed_value) facts.value_year = year;
  const sale = sales.get(row.parcel);
  if (sale) {
    facts.sale_price = sale.price;
    facts.sale_date = sale.date;
    if (sale.parcels > 1) facts.sale_parcels = sale.parcels;
    else if (sale.market) facts.sale_market = true;
  }
  return { id, kind, home_type: homeType, address, facts, ...(measured ? mapLot(facts, 'lot_acres') : {}) };
}

const curl = (args) => execFileSync('curl', ['-fsSL', '-A', USER_AGENT, '--retry', '6', '--retry-delay', '15', '--retry-all-errors', '--max-time', '900', ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });

/** The download page's form: its hidden fields, and what each of its property lists offers, by the words a person picks. */
function gatewayForm() {
  const page = curl([GATEWAY]);
  const hidden = [...page.matchAll(/<input type="hidden" name="([^"]+)"[^>]*value="([^"]*)"/g)].map(([, name, value]) => [name, value.replace(/&amp;/g, '&')]);
  const list = (id) => [...(new RegExp(`<select name="([^"]*\\$${id})"[\\s\\S]*?</select>`).exec(page)?.[0] || '').matchAll(/<option[^>]*value="([^"]*)"[^>]*>([^<]*)</g)].map(([, value, text]) => ({ value, text: text.trim() }));
  const [sets, years, counties] = ['DropDownList1', 'DropDownList2', 'DropDownList3'].map(list);
  const real = sets.find(({ text }) => text === 'Real Property');
  if (!hidden.length || !real || !years.length || counties.length < 92) throw new Error('The state\'s download page no longer offers the real property files');
  return { hidden, real, years: years.map(({ value }) => value).sort().reverse(), counties: counties.filter(({ value }) => /^\d\d$/.test(value)) };
}

/** A county's newest file, asked for the way the page's button does. A county the state hasn't passed for the year yet still has the year before's. */
function parcelFile(form, county, dir) {
  const body = path.join(dir, `${county}.form`);
  for (const year of form.years.slice(0, 2)) {
    const zip = path.join(dir, `${county}-${year}.zip`);
    if (!fs.existsSync(zip)) {
      const field = (name) => `ctl00$ContentPlaceHolder1$${name}`;
      fs.writeFileSync(body, new URLSearchParams([...form.hidden, [field('DropDownList1'), form.real.value], [field('DropDownList2'), year], [field('DropDownList3'), county], [field('button2'), 'Download']]).toString());
      curl(['-o', `${zip}.part`, '--data-binary', `@${body}`, GATEWAY]);
      fs.renameSync(`${zip}.part`, zip);
      fs.rmSync(body, { force: true });
    }
    if (fs.readFileSync(zip).subarray(0, 2).toString('latin1') === 'PK' && zipMembers(zip).length) return zip;
  }
  return null;
}

// What moves title without selling the home, on either form.
const NOT_SALES = ['B4_Trade', 'B6_Partial_Interest', 'B7_Easement', 'B9_Partition', 'C3_Quitclaim'];
const OLD_NOT_SALES = ['B4_Trade_Assessor', 'B11_Partial_Interest_Assessor', 'B15_Easement_Assessor', 'PartitionDocuments', 'Quitclaim', 'SecurityInterest', 'Lease', 'Merger', 'rerecording'];

/** One year's forms: { date, price, market, parcels: [numbers] } each. From 2021 a parcel table and a sale table; before that one table, in dollars. */
async function* disclosures(zip) {
  const members = zipMembers(zip);
  const digits = (text) => String(text || '').replace(/\D/g, '');
  const table = (member, columns, options) => {
    // Each table has its own encoding, whatever its year.
    const [first, second] = spawnSync('sh', ['-c', 'unzip -p "$1" "$2" | head -c 2', 'sh', zip, member]).stdout;
    return zipTable(zip, member, columns, { ...options, encoding: first === 0xff && second === 0xfe ? 'utf16le' : 'latin1' });
  };
  if (!members.includes('SALEDISC.txt')) {
    const member = members.find((name) => /^\d{4}\.txt$/.test(name));
    if (!member) throw new Error('A year of sales disclosures has no table');
    const columns = ['Parcel1', 'Parcel2', 'Parcel3', 'C2_Num_Parcels_Assessor', 'Conveyance_Date', 'C6_Sales_Price', 'P2_16_Valid_Trending', ...OLD_NOT_SALES];
    for await (const row of table(member, columns, { delimiter: '|', quoted: false })) {
      if (OLD_NOT_SALES.some((name) => row[name] === 'Y')) continue;
      const parcels = [...new Set([row.Parcel1, row.Parcel2, row.Parcel3].map(digits).filter(Boolean))];
      yield { date: isoDate(row.Conveyance_Date), price: positive(row.C6_Sales_Price), market: row.P2_16_Valid_Trending === 'Y', parcels, count: Math.max(parcels.length, positive(row.C2_Num_Parcels_Assessor) || 0) };
    }
    return;
  }
  const parcelsOf = new Map();
  for await (const row of table('SALEPARCEL.txt', ['SDF_ID', 'A1_Parcel_Number', 'P2_1_Parcel_Num_Verified'], { delimiter: '\t' })) {
    const parcel = digits(row.P2_1_Parcel_Num_Verified) || digits(row.A1_Parcel_Number);
    if (!parcelsOf.has(row.SDF_ID)) parcelsOf.set(row.SDF_ID, new Set());
    if (parcel) parcelsOf.get(row.SDF_ID).add(parcel);
  }
  const forms = new Map();
  for await (const row of table('SALEDISC.txt', ['SDF_ID', 'B1_Valuable_Consider', 'C7_Conveyance_Date', 'E1_Sales_Price', 'G1_Sales_Price', 'P2_16_Valid_Trending', ...NOT_SALES], { delimiter: '\t' })) {
    if (row.B1_Valuable_Consider === 'N' || NOT_SALES.some((name) => row[name] === 'Y')) continue;
    // A home's price is on the first form, a business's on the second. In cents ("Format 12.2" in the state's description), but a form can be in the file
    // twice, and in 2021 five thousand were there once in cents and once in dollars.
    const price = positive(row.E1_Sales_Price) || positive(row.G1_Sales_Price) || 0;
    if (forms.get(row.SDF_ID)?.price === price * 100) continue;
    const parcels = [...parcelsOf.get(row.SDF_ID) || []];
    forms.set(row.SDF_ID, { date: isoDate(row.C7_Conveyance_Date), price, market: row.P2_16_Valid_Trending === 'Y', parcels, count: parcels.length });
  }
  for (const form of forms.values()) yield { ...form, price: Math.round(form.price / 100) };
}

/** Each parcel's last sale, Map(18 digits -> { date, price, market, parcels }), and the date of the newest file. */
async function lastSales(dir) {
  const files = [...curl([SALES]).matchAll(/href="([^"]*\/sdfdata\/SDF_(?:View_CSV_)?(\d{4})\.zip)"/g)].map(([, link, year]) => ({ url: new URL(link, SALES).href, year: Number(year) })).sort((a, b) => b.year - a.year);
  if (files.length < 15) throw new Error('The state\'s sales page lists fewer years than it had');
  const sales = new Map();
  let asOf = null;
  for (const { url, year } of files) {
    const zip = path.join(dir, path.basename(url));
    download(url, zip);
    asOf ||= zipDates(zip).get('SALEDISC.txt');
    let kept = 0;
    for await (const { date, price, market, parcels, count } of disclosures(zip)) {
      // A form is filed within weeks of its deed; a date years off is a slip.
      if (!isHomeSale(price) || !date || date > asOf || Math.abs(Number(date.slice(0, 4)) - year) > 1) continue;
      for (const parcel of parcels) {
        const held = sales.get(parcel);
        if (held && held.date >= date) continue;
        sales.set(parcel, { date, price, market, parcels: count });
        kept += 1;
      }
    }
    fs.rmSync(zip, { force: true });
    log(`Sales disclosures of ${year}: ${kept} parcels' newest sale so far`);
  }
  if (!asOf) throw new Error('The newest sales file no longer says when it was made');
  return { sales, asOf };
}

/** Acres from the map's square degrees, by the length of a degree each way at the parcel's latitude. */
function acresOf(area, latitude) {
  const at = ((Number(latitude) || 40) * Math.PI) / 180;
  const north = 111132.92 - 559.82 * Math.cos(2 * at) + 1.175 * Math.cos(4 * at);
  const east = 111412.84 * Math.cos(at) - 93.5 * Math.cos(3 * at);
  return (area * north * east) / 4046.8564224;
}

/** What the state's parcel map says of a county's parcels: Map(18 digits -> { acres, city, school }). A parcel in several pieces is their sum. */
async function parcelMap(dir, fips) {
  const found = new Map();
  const columns = ['state_parcel_id', 'SHAPE__Area', 'latitude', 'tax_city', 'tax_school'];
  for await (const row of cached(path.join(dir, `map-${fips}.jsonl.gz`), () => layerRows(PARCEL_MAP, columns, { where: `county_fips = '${fips}'`, oid: 'objectid' }))) {
    const parcel = String(row.state_parcel_id || '').replace(/\D/g, '');
    if (parcel.length !== 18) continue;
    const held = found.get(parcel) || { acres: 0, city: word(row.tax_city)?.replace(/ (?:CONSOLIDATED CITY|CIVIL CITY|CIVIL TOWN)$/, ''), school: word(row.tax_school) };
    held.acres = Math.round((held.acres + acresOf(row.SHAPE__Area || 0, row.latitude)) * 10000) / 10000;
    found.set(parcel, held);
  }
  return found;
}

async function* build({ work }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const dir = path.join(work, 'in-gateway');
  fs.mkdirSync(dir, { recursive: true });
  const form = gatewayForm();
  const { sales, asOf } = await lastSales(dir);
  for (const { value: number, text: name } of form.counties) {
    // Indiana numbers its counties by name, as the Census does with odd numbers.
    const fips = `18${String(Number(number) * 2 - 1).padStart(3, '0')}`;
    if (only.length && !only.includes(fips)) continue;
    const county = `${name} County`;
    const zip = parcelFile(form, number, dir);
    if (!zip) {
      log(`${county}: the state has no file for it`);
      continue;
    }
    const map = await parcelMap(dir, fips);
    const [member] = zipMembers(zip);
    const unzip = spawn('unzip', ['-p', zip, member], { stdio: ['ignore', 'pipe', 'ignore'] });
    unzip.stdout.setEncoding('latin1');
    const records = new Map();
    let year = null;
    let noAddress = 0;
    let withheld = 0;
    for await (const line of streamLines(unzip.stdout)) {
      // The first line names the county and the assessment year; the last only counts the rest.
      if (!year) {
        if (line.slice(10, 12) !== number || !/^20\d\d$/.test(line.slice(109, 113))) throw new Error(`The file for ${county} no longer opens with its number and year`);
        year = Number(line.slice(109, 113));
        continue;
      }
      if (line.length < LAYOUT.anonymous[1]) continue;
      const record = fromLine(line, { fips, county, number, year, sales, map });
      if (!record) noAddress += 1;
      else if (!records.has(record.id)) {
        records.set(record.id, record);
        if (record.restricted) withheld += 1;
      }
    }
    fs.rmSync(zip, { force: true });
    const list = [...records.values()];
    log(`${county}: ${list.length} parcels assessed for ${year}, ${noAddress} without a street number, ${withheld} withheld, ${list.filter(({ facts }) => facts.sale_price).length} with a sale, ${list.filter(({ held }) => held).length} lots from the map's ${map.size}`);
    if (!list.length) continue;
    for (const building of condoBuildings(list, { fips, county })) list.push(building);
    yield {
      fips, state: 'IN', name: county, publisher: 'Indiana Department of Local Government Finance', dataset: `${year} real property assessments, with the state's sales disclosures and parcel map`, method: 'state', source: 'in-gateway', title: 'State records', as_of: asOf, stale_after_days: 450,
      held_from: { mapped_lots: { lot_acres: 'Measured from the State of Indiana\u2019s parcel map', lot_sqft: 'Measured from the State of Indiana\u2019s parcel map' } }, records: list,
    };
  }
}

module.exports = { build };
