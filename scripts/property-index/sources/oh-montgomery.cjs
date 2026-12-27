'use strict';
// Montgomery County, Ohio: the Treasurer's monthly CAMA files, free on its File Downloads page. Year built, rooms, bedrooms, baths,
// living area, stories, walls, basement, heat, values and sales. No terms are stated on the page. Only four of its tables are read,
// and only the columns named here: owner, mailing and homestead tables aren't opened, and the sales table's owner columns are never
// asked for. Since November 2026 the tables are CSV files under the county's own column names. B1, B2, B3, A2 and A4 were matched to
// October's file, whose layout names them: they agree on every dwelling.

const path = require('node:path');
const { download, zipTable, USER_AGENT } = require('../lib/tables.cjs');
const { year, zipCode, realUnit, streetParts, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { log } = require('../lib/log.cjs');

const FIPS = '39113';
const COUNTY = 'Montgomery County';
const SITE = 'https://go.mcohio.org/applications/treasurer/search';
const WALLS = { 1: 'Frame', 2: 'Brick', 3: 'Masonry and frame', 4: 'Block', 5: 'Stucco', 6: 'Aluminum or vinyl', 7: 'Stone', 8: 'Asbestos', 9: 'Concrete' };
const BASEMENT = { 2: 'Crawl space', 3: 'Partial basement', 4: 'Full basement' };
const HEAT = { 2: 'Non-central', 3: 'Central heat', 4: 'Central heat and air', 5: 'Geothermal' };
const USE_WORDS = { 500: 'Residential vacant land', 501: 'Residential vacant land', 510: 'Single-family dwelling', 511: 'Single-family dwelling', 520: 'Two-family dwelling', 530: 'Three-family dwelling', 550: 'Condominium', 560: 'Mobile home', 569: 'Other residential structures', 599: 'Other residential' };
const MONTHS = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };

const SALE_DATE = "TO_CHAR(SALEDT,'DD-MON-RR')";
const COLUMNS = {
  // B1 rooms, B2 bedrooms, B3 full baths, A2 half baths, A4 fireplace openings.
  dwell: ['PARID', 'CD', 'STRY', 'EXTWALL', 'YRBLT', 'B1', 'B2', 'B3', 'A2', 'BSMT', 'HEAT', 'FINBSMT', 'A4', 'SFLA'],
  aprval: ['PARID', 'TX', 'APRLAND', 'APRBLDG', 'APRTOT'],
  sales: ['PARID', SALE_DATE, 'PRICE'],
  pardat: ['PARID', 'ADRNO', 'ADRSTR', 'ADRSUF', 'ADRDIR', 'CITYNAME', 'UNITDESC', 'UNITNO', 'ZIP1', 'LUC', 'LUNT', 'ACRES', 'CALCACRES'],
};

// Each table opens with a blank line, then its header.
const table = (zip, name) => zipTable(zip, `*${name}.csv`, COLUMNS[name], { headerHas: 'PARID', backslashes: true });

// Ohio's land use codes: 510-515 a one-family dwelling and 520-525 and 530-535 two and three families (by lot size), 550 a condominium unit, 560 a mobile home, 401-403 apartments.
function useOf(code, hasUnit, bedrooms) {
  const c = String(code ?? '').trim();
  if (/^51[0-5]$/.test(c)) return hasUnit ? ['unit', 'condo'] : ['property', 'house'];
  if (c === '550') return hasUnit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/^5[23][0-5]$/.test(c)) return ['building', 'multi_unit'];
  if (c === '560') return ['property', 'mobile_home'];
  if (/^40[1-3]$/.test(c)) return ['building', 'apartment'];
  // Bedrooms in a building with a value on a farm, an exempt or a business's parcel or a lot still called vacant: a home, of a kind the class doesn't say. An abatement's account (7xx)
  // repeats the dwelling of a home that has its own.
  if (bedrooms && !c.startsWith('7')) return [hasUnit ? 'unit' : 'property', null];
  if (/^(100|300|400|500|501|600|640)$/.test(c)) return ['parcel', null];
  return ['other', null];
}

// "01-JUN-25": 50 and up is last century.
function saleDate(text) {
  const match = /^(\d{1,2})-([A-Z]{3})-(\d{2})$/.exec(String(text ?? '').trim().toUpperCase());
  if (!match || !MONTHS[match[2]]) return null;
  const yy = Number(match[3]);
  return `${yy >= 50 ? 1900 + yy : 2000 + yy}-${MONTHS[match[2]]}-${match[1].padStart(2, '0')}`;
}

function fromParcel(row, dwell, value, sale) {
  const parcel = row.PARID;
  const unit = [row.UNITDESC, row.UNITNO].filter(Boolean).join(' ');
  const secondary = realUnit(unit);
  const address = streetParts({ number: row.ADRNO, name: row.ADRSTR, suffix: row.ADRSUF, post: row.ADRDIR, unit: secondary });
  if (!address || !parcel) return null;
  const use = row.LUC;
  const [kind, homeType] = useOf(use, address.unit, positive(value?.APRBLDG) && positive(dwell?.B2));
  const facts = { parcel_number: parcel, county: COUNTY, fips: FIPS };
  const home = kind === 'property' || kind === 'unit';
  put(facts, 'address_on_record', onRecord([row.ADRNO, row.ADRSTR, row.ADRSUF, row.ADRDIR].filter(Boolean).join(' '), unit));
  put(facts, 'land_use', USE_WORDS[use]);
  put(facts, 'county_use_code', word(use));
  if (dwell && (home || kind === 'building')) {
    put(facts, 'year_built', year(dwell.YRBLT));
    put(facts, 'stories', positive(dwell.STRY));
    put(facts, 'exterior_walls', WALLS[dwell.EXTWALL]);
    put(facts, 'foundation', BASEMENT[dwell.BSMT]);
    put(facts, 'heating', HEAT[dwell.HEAT]);
  }
  if (dwell && home) {
    put(facts, 'living_sqft', positive(dwell.SFLA));
    put(facts, 'rooms', positive(dwell.B1));
    put(facts, 'bedrooms', positive(dwell.B2));
    const [full, half] = [positive(dwell.B3), positive(dwell.A2)];
    put(facts, 'full_baths', full);
    put(facts, 'half_baths', half);
    if (full || half) facts.bathrooms = (full || 0) + (half || 0) * 0.5;
    put(facts, 'basement_finished_sqft', positive(dwell.FINBSMT));
    put(facts, 'fireplaces', positive(dwell.A4));
  } else if (dwell && kind === 'building') put(facts, 'gross_sqft', positive(dwell.SFLA));
  if (kind === 'building') put(facts, 'units', positive(row.LUNT));
  if (kind !== 'unit') put(facts, 'lot_acres', positive(row.ACRES) || positive(row.CALCACRES));
  if (value) {
    put(facts, 'value_year', positive(value.TX));
    put(facts, 'market_value', positive(value.APRTOT));
    put(facts, 'market_land_value', positive(value.APRLAND));
    put(facts, 'market_building_value', positive(value.APRBLDG));
  }
  if (sale) {
    facts.sale_price = sale.price;
    facts.sale_date = sale.date;
  }
  return { id: `pp:${kind}:${FIPS}:${parcel}`, kind, home_type: homeType, address: { ...address, city: row.CITYNAME.toUpperCase(), zip: zipCode(row.ZIP1) }, facts };
}

async function latestFile() {
  const page = await (await fetch(`${SITE}/fdpopup.cfm?dtype=CC`, { headers: { 'User-Agent': USER_AGENT } })).text();
  const dates = [...page.matchAll(/Cama_Files_(\d{8})\.zip/g)].map((match) => match[1]).sort();
  if (!dates.length) throw new Error('The downloads page no longer lists a CAMA file');
  return dates.at(-1);
}

async function* build({ work }) {
  const stamp = await latestFile();
  const zip = path.join(work, 'oh-montgomery', `Cama_Files_${stamp}.zip`);
  download(`${SITE}/data/Cama/Cama_Files_${stamp}.zip`, zip);
  // A parcel can hold several cards: the first is its main building.
  const dwellings = new Map();
  for await (const row of table(zip, 'dwell')) {
    const held = dwellings.get(row.PARID);
    if (!held || Number(row.CD) < Number(held.CD)) dwellings.set(row.PARID, row);
  }
  log(`${dwellings.size} parcels with a dwelling`);
  const values = new Map();
  for await (const row of table(zip, 'aprval')) values.set(row.PARID, row);
  const sales = new Map();
  for await (const row of table(zip, 'sales')) {
    const [date, price] = [saleDate(row[SALE_DATE]), positive(row.PRICE)];
    if (!date || !(price > 100)) continue;
    if (!sales.has(row.PARID) || sales.get(row.PARID).date < date) sales.set(row.PARID, { date, price });
  }
  log(`${values.size} parcels with values, ${sales.size} with a sale`);
  const records = new Map();
  let noAddress = 0;
  const asOf = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`;
  for await (const row of table(zip, 'pardat')) {
    const record = fromParcel(row, dwellings.get(row.PARID), values.get(row.PARID), sales.get(row.PARID));
    if (!record) noAddress += 1;
    else records.set(record.id, record);
  }
  const list = [...records.values()];
  log(`${COUNTY}: ${list.length} parcels, ${noAddress} without a street number`);
  for (const building of condoBuildings(list, { fips: FIPS, county: COUNTY })) list.push(building);
  yield {
    fips: FIPS, state: 'OH', name: COUNTY, publisher: 'Montgomery County Treasurer', dataset: 'CAMA files', method: 'county', source: 'oh-montgomery', as_of: asOf, stale_after_days: 450, records: list,
  };
}

module.exports = {
  build,
  dictionary: {
    // The CSV files' column names, with what October's published layout called each.
    columns: {
      YRBLT: 'year built', STRY: 'stories', EXTWALL: 'exterior wall', BSMT: 'basement', HEAT: 'heat', SFLA: 'total living area', B1: 'total rooms', B2: 'number of bedrooms', B3: 'number of full bathrooms', A2: 'number of half bathrooms',
      FINBSMT: 'finished basement living area', A4: 'wood burning fireplace openings', LUNT: 'number of living units', ACRES: 'total acres', TX: 'tax year', APRTOT: 'total appraised value', APRLAND: 'appraised land value',
      APRBLDG: 'appraised building value', PRICE: 'sale price', [SALE_DATE]: 'sale date', LUC: 'land use code',
    },
    facts: { year_built: 'YRBLT', stories: 'STRY', exterior_walls: 'EXTWALL', foundation: 'BSMT', heating: 'HEAT', living_sqft: 'SFLA', gross_sqft: 'SFLA', rooms: 'B1', bedrooms: 'B2', full_baths: 'B3', half_baths: 'A2', basement_finished_sqft: 'FINBSMT', fireplaces: 'A4', units: 'LUNT', lot_acres: 'ACRES', value_year: 'TX', market_value: 'APRTOT', market_land_value: 'APRLAND', market_building_value: 'APRBLDG', sale_price: 'PRICE', sale_date: SALE_DATE, land_use: 'LUC' },
  },
};
