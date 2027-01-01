'use strict';
// Nebraska: the state's yearly file of every county assessor's parcels, which the Office of the Chief Information Officer posts "as a public service for general use and analysis",
// as is, with no limit on use (its item's terms, read December 22, 2026; a month earlier they still called it the state's own). Address, class, the assessor's values, acres, year
// built and the last sale in nearly every county, and the building's size in the twenty or so whose assessors send it. No bedrooms or baths. The file has no owner columns.
//   Left to their own connectors: Douglas, Sarpy, Cass and Washington (the last two take from here what their own layers lack)
//   Left out for their counties' own words: Hall (its data isn't licensed to be passed on) and Gage (no commercial use)
//   Left out for want of addresses: Arthur, Brown, Keya Paha and Sherman, whose assessors send none, and Richardson, Rock and Wheeler, whose streets have lost their names
// Lincoln and Lancaster County also post their parcels, on a site that asks its users for a notice and an indemnity; nothing on it is read.

const path = require('node:path');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { homeRecord } = require('../lib/one-layer.cjs');
const { isoDate, zipCode } = require('../lib/addresses.cjs');
const { positive, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { placeNearby } = require('../lib/address-places.cjs');
const { censusZones, zoneRecords } = require('../lib/zip-zones.cjs');
const { log } = require('../lib/log.cjs');

const LAYER = 'https://gis.ne.gov/Enterprise/rest/services/StatewideParcelsExternal/FeatureServer/0';
const COLUMNS = ['Parcel_ID', 'Situs_Address', 'Ph_Rd_Num', 'Ph_Pre_Dir', 'Ph_Rd_Name', 'Ph_Rd_Type', 'Ph_Suf_Dir', 'Ph_City', 'Ph_Zip5', 'Ph_Full_Address', 'Acres_Deeded', 'GIS_Acres', 'Total_Assessed_Value', 'Land_Value', 'Improvements_Value', 'Other_Impr_Value',
  'Ag_Land_Value', 'Classification_Code', 'Sales_Date', 'Sales_Value', 'CAMAUpdate', 'BuildingYear', 'ImpSF'];
// Each county, and fewer records than it can have unless its part of the file has changed.
const COUNTIES = {
  '001': ['Adams', 10600], '003': ['Antelope', 2800], '007': ['Banner', 270], '009': ['Blaine', 160], '011': ['Boone', 2500], '013': ['Box Butte', 4000], '015': ['Boyd', 800], '019': ['Buffalo', 15400], '021': ['Burt', 2900], '023': ['Butler', 3600], '027': ['Cedar', 1100],
  '029': ['Chase', 1700], '031': ['Cherry', 2600], '033': ['Cheyenne', 4100], '035': ['Clay', 2600], '037': ['Colfax', 3500], '039': ['Cuming', 3500], '041': ['Custer', 4600], '043': ['Dakota', 5500], '045': ['Dawes', 3100], '047': ['Dawson', 8200], '049': ['Deuel', 990],
  '051': ['Dixon', 2200], '053': ['Dodge', 12800], '057': ['Dundy', 950], '059': ['Fillmore', 2800], '061': ['Franklin', 1600], '063': ['Frontier', 1100], '065': ['Furnas', 2400], '069': ['Garden', 1300], '071': ['Garfield', 1000], '073': ['Gosper', 690], '075': ['Grant', 230],
  '077': ['Greeley', 1300], '081': ['Hamilton', 3900], '083': ['Harlan', 1800], '085': ['Hayes', 150], '087': ['Hitchcock', 1400], '089': ['Holt', 3900], '091': ['Hooker', 350], '093': ['Howard', 1600], '095': ['Jefferson', 3600], '097': ['Johnson', 2000],
  '099': ['Kearney', 2200], '101': ['Keith', 4600], '105': ['Kimball', 1900], '107': ['Knox', 3700], '109': ['Lancaster', 95000], '111': ['Lincoln', 12300], '113': ['Logan', 320], '115': ['Loup', 480], '117': ['McPherson', 200], '119': ['Madison', 12400], '121': ['Merrick', 3000],
  '123': ['Morrill', 1700], '125': ['Nance', 1500], '127': ['Nemaha', 3000], '129': ['Nuckolls', 1900], '131': ['Otoe', 6400], '133': ['Pawnee', 1500], '135': ['Perkins', 1300], '137': ['Phelps', 3400], '139': ['Pierce', 3000], '141': ['Platte', 8900], '143': ['Polk', 2500],
  '145': ['Red Willow', 4000], '151': ['Saline', 4900], '155': ['Saunders', 8700], '157': ['Scotts Bluff', 12800], '159': ['Seward', 6400], '161': ['Sheridan', 1500], '165': ['Sioux', 760], '167': ['Stanton', 2500], '169': ['Thayer', 2300],
  '171': ['Thomas', 390], '173': ['Thurston', 950], '175': ['Valley', 1800], '179': ['Wayne', 3200], '181': ['Webster', 1800], '185': ['York', 5200],
};

// The state's classes (350 NAC 10-004): two digits for whether the land is improved, then two for what the property is.
const USES = { '01': 'Residential', '02': 'Multi-family', '03': 'Commercial', '04': 'Industrial', '05': 'Agricultural', '06': 'Recreational', '07': 'Mobile home' };
// Lancaster's assessor gives the third pair, the land's zoning, and no use. Farmland is assessed at three quarters of what it would sell for, everything else at all of it.
const isFarm = (code) => /^..(?:05|0005)/.test(code);

/** What stands there, by the assessor's class. An exempt property's says only that it's exempt. `worth` is the buildings' value, `condo` whether other parcels share its street address. */
function kindOf(code, worth, condo) {
  const [status, use] = [code.slice(0, 2), code.slice(2, 4)];
  if (use === '07') return ['property', 'mobile_home'];
  if (status === '02' && !(worth >= 20000)) return ['parcel', null];
  if (use === '02') return ['building', 'multi_unit'];
  if (/^(?:0[3489]|1[02])$/.test(use)) return ['other', null];
  return condo ? ['unit', 'condo'] : ['property', null];
}

const sum = (...values) => values.reduce((total, value) => total + (positive(value) || 0), 0) || null;

/** A parcel's street line and unit: { line, unit, lot: a mobile home's or a cabin's place on land it shares }. The unit is only in the file's whole address: "123 S 9TH ST UNIT #5". */
function lineOf(row) {
  // Madison County writes its house numbers in five digits: "00123".
  const [number, name] = [word(row.Ph_Rd_Num)?.replace(/^0+(?=\d)/, ''), word(row.Ph_Rd_Name)];
  const [, what = '', unit = ''] = /(?:\b(UNIT|APT|APARTMENT|LOT|STE|SUITE|SPC|SPACE|TRLR)\b\.?\s*#?\s*|#\s*)([A-Z0-9][A-Z0-9-]*)\b/i.exec(word(row.Situs_Address) || word(row.Ph_Full_Address) || '') || [];
  // Sioux County's "S-B ROAD" is looked for as "S B RD".
  const road = name?.replace(/^([NSEW])-(?=[A-Z0-9]{1,3} )/i, '$1 ');
  const line = number && road ? [number, row.Ph_Pre_Dir, road, row.Ph_Rd_Type, row.Ph_Suf_Dir].map(word).filter(Boolean).join(' ') : '';
  // A few street names went through a spreadsheet and came out as dates ("1900-01-05 00:00:00 ROAD").
  return { line: /\d:\d/.test(line) ? '' : line.toUpperCase(), unit: unit.toUpperCase(), lot: /^(?:LOT|SPC|SPACE|TRLR)$/i.test(what) };
}

/** One parcel's record, or null when it has no street address. `said` is its lineOf, `units` how many parcels share its street line under units of their own. */
function recordOf(row, { fips, name, day, pieces, valueYear, said, units }) {
  const code = String(row.Classification_Code ?? '').trim().padStart(12, '0');
  const worth = sum(row.Improvements_Value, row.Other_Impr_Value);
  const kind = kindOf(code, worth, Boolean(said.unit) && !said.lot && units > 1);
  const city = word(row.Ph_City);
  // The deed's acres and the map's agree everywhere but on a few parcels (some of Adams County's are fifty times too many): the map's are taken there.
  const [deeded, drawn] = [positive(row.Acres_Deeded), pieces === 1 ? positive(row.GIS_Acres) : null];
  const agreed = !drawn || (deeded < 3 * drawn && drawn < 3 * deeded);
  return homeRecord({
    fips, county: name, number: row.Parcel_ID, line: said.line, unit: said.unit,
    city: /^[A-Z][A-Z .'-]+$/i.test(city || '') && !/^RURAL\b/i.test(city) ? city : '', zip: /^6[89]\d{3}$/.test(zipCode(row.Ph_Zip5) || '') ? row.Ph_Zip5 : '',
    kind: () => kind, words: kind[0] === 'parcel' ? 'Vacant land' : USES[code.slice(2, 4)], year: row.BuildingYear, sqft: row.ImpSF,
    [isFarm(code) ? 'assessed' : 'market']: row.Total_Assessed_Value, land: sum(row.Land_Value, row.Ag_Land_Value), building: worth, valueYear,
    acres: agreed ? deeded : null, drawnAcres: drawn, sale: { price: row.Sales_Value, date: row.Sales_Date },
  }, day);
}

/** One county's part of the file: { rows: Map(parcel number -> its first row), pieces: Map(parcel number -> how many shapes it's drawn in), total, asOf: the day its assessor last sent it }. */
async function countyRows(work, code, day) {
  const rows = new Map();
  const pieces = new Map();
  let total = 0;
  let asOf = '';
  const where = `County_ID='${code}'`;
  for await (const row of cached(path.join(work, 'ne-parcels', `${code}.jsonl.gz`), () => layerRows(LAYER, COLUMNS, { where, centroids: '4326' }))) {
    total += 1;
    const sent = isoDate(row.CAMAUpdate);
    if (sent && sent <= day && sent > asOf) asOf = sent;
    const number = word(row.Parcel_ID);
    if (!number) continue;
    if (!rows.has(number)) rows.set(number, row);
    pieces.set(number, (pieces.get(number) || 0) + 1);
  }
  const { count } = await getJson(`${LAYER}/query?${new URLSearchParams({ where, returnCountOnly: 'true', f: 'json' })}`, 'The parcel layer\'s count');
  if (!asOf || total < 0.99 * count) throw new Error(`Only ${total} of the ${count} rows for Nebraska's county ${code} were there to read`);
  return { rows, pieces, asOf };
}

async function* build({ work, today }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const day = today.toISOString().slice(0, 10);
  const wanted = Object.entries(COUNTIES).filter(([code]) => !only.length || only.includes(`31${code}`));
  const zones = await censusZones('68', '69');
  const failed = [];
  for (const [code, [short, least]] of wanted) {
    const [fips, name] = [`31${code}`, `${short} County`];
    const { rows, pieces, asOf } = await countyRows(work, code, day);
    // Assessors set a year's values by the spring: a file sent from March to May may have either year's.
    const [sentYear, sentMonth] = asOf.split('-').map(Number);
    const valueYear = sentMonth >= 6 ? sentYear : sentMonth <= 2 ? sentYear - 1 : null;
    const said = new Map();
    const shared = new Map();
    const onLine = new Map();
    for (const [number, row] of rows) {
      const parts = lineOf(row);
      said.set(number, parts);
      onLine.set(parts.line, (onLine.get(parts.line) || 0) + 1);
      if (parts.unit) shared.set(parts.line, (shared.get(parts.line) || new Set()).add(parts.unit));
    }
    const records = [];
    const middles = new Map();
    for (const [number, row] of rows) {
      const parts = said.get(number);
      const made = recordOf(row, { fips, name, day, pieces: pieces.get(number), valueYear, said: parts, units: shared.get(parts.line)?.size || 0 });
      // Bare farmland carries its farmhouse's address, a quarter of Otoe County's parcels among them: the house keeps it.
      if (!made || (made.kind === 'parcel' && onLine.get(parts.line) > 1)) continue;
      records.push(made);
      if (row.centroid) middles.set(made.id, row.centroid);
    }
    log(`${name}: ${records.length} of ${rows.size} parcels have an address`);
    // One county's part of the file changing leaves the others built.
    if (records.length < least) {
      failed.push(name);
      continue;
    }
    for (const building of condoBuildings(records, { fips, county: name })) records.push(building);
    placeNearby(records, ({ id }) => middles.get(id), { work, fips, state: 'NE', name });
    await zoneRecords(records, ({ id }) => middles.get(id), { name, zones });
    yield {
      fips, state: 'NE', name, publisher: 'Nebraska Office of the Chief Information Officer', dataset: 'statewide parcels from the county assessors', method: 'state', source: 'ne-parcels', title: 'State records', as_of: asOf, stale_after_days: 731, records,
    };
  }
  if (failed.length) throw new Error(`${failed.length} of ${wanted.length} counties weren't built, for want of addresses: ${failed.join(', ')}`);
}

module.exports = {
  build,
  countyRows,
  dictionary: {
    layer: LAYER,
    facts: {
      year_built: 'BuildingYear', living_sqft: 'ImpSF', market_value: 'Total_Assessed_Value', market_land_value: ['Land_Value', 'Ag_Land_Value'], market_building_value: ['Improvements_Value', 'Other_Impr_Value'], assessed_value: 'Total_Assessed_Value', value_year: 'CAMAUpdate',
      lot_acres: ['Acres_Deeded', 'GIS_Acres'], land_use: 'Classification_Code', sale_price: 'Sales_Value', sale_date: 'Sales_Date',
    },
  },
};
