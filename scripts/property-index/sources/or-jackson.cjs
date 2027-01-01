'use strict';
// Jackson County, Oregon (Medford): the county GIS office's "Tax Lots", refreshed weekly and offered as CC BY 4.0 with credit to Jackson County GIS, its
// "Improvements" (each building's class, year, size, bedrooms and baths, for this tax year) and its "Property Sales". The last two state no terms (read
// December 22, 2026). Every address, city and ZIP column but SITEADD is the owner's mailing address and never asked for: a lot's ZIP comes from
// Pantopus's address registry.

const fs = require('node:fs');
const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { download } = require('../lib/tables.cjs');
const { year, isoDate } = require('../lib/addresses.cjs');
const { oneLayer, homeRecord, inRange } = require('../lib/one-layer.cjs');
const { positive, put } = require('../lib/values.cjs');
const { isHomeSale } = require('../lib/sales.cjs');
const { oregonKind, oregonWords } = require('../lib/oregon.cjs');
const { log } = require('../lib/log.cjs');

const [FIPS, COUNTY] = ['41029', 'Jackson County'];
const PORTAL = 'https://jcportal.jacksoncountyor.gov/server/rest/services/Property/';
const IMPROVEMENTS = `${PORTAL}Improvements/MapServer/0`;
const IMPROVEMENT_COLUMNS = ['ACCOUNT', 'STATCLASS', 'YEARBUILT', 'YEARBUILTEFFECTIVE', 'TOTALSF', 'BEDROOMS', 'FULLBATHS', 'HALFBATHS', 'FIREPLACE', 'BASEMENT', 'GARAGE'];
const SALES = 'https://spatial.jacksoncountyor.gov/arcgis/rest/services/Demog/PropertySales/FeatureServer/0/query?';
const SALE_COLUMNS = 'AccountId,SalesDate,SalesPrice,DocumentNumber,DocumentTypeDescription';

// The assessor's building classes: 1xx houses, by quality and floors, but for rooms over a garage; 2xx duplexes; 94x to 97x manufactured homes.
const DWELLING = /^(?:1(?!.7)\d\d|2\d\d|9[4-7]\d)$/;

/** Each account's one dwelling. Where there are several, which one the address means isn't said. */
async function dwellings(work) {
  const found = new Map();
  for await (const row of cached(path.join(work, 'or-jackson', 'improvements.jsonl.gz'), () => layerRows(IMPROVEMENTS, IMPROVEMENT_COLUMNS))) {
    if (!DWELLING.test(String(row.STATCLASS ?? '').trim()) || !(row.TOTALSF > 0)) continue;
    const account = String(row.ACCOUNT);
    found.set(account, found.has(account) ? null : row);
  }
  return found;
}

/** Each account's newest sale. This server names a header in a way Node won't read, so the pages come by the downloader. */
function newestSales(work, today) {
  const newest = new Map();
  for (let offset = 0, more = true; more; offset += 2000) {
    const file = path.join(work, 'or-jackson', `sales-${offset}.json`);
    download(SALES + new URLSearchParams({ where: '1=1', outFields: SALE_COLUMNS, returnGeometry: 'false', orderByFields: 'OBJECTID', resultOffset: String(offset), resultRecordCount: '2000', f: 'json' }), file);
    const page = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (page.error || !page.features) throw new Error('Jackson\'s sales layer answered with an error');
    for (const { attributes: row } of page.features) {
      const day = isoDate(row.SalesDate);
      if (day && day <= today && day > (newest.get(String(row.AccountId))?.day || '')) newest.set(String(row.AccountId), { day, row });
    }
    more = page.features.length === 2000;
  }
  return newest;
}

async function addBuildings(records, { work, today }) {
  const [homes, sales] = [await dwellings(work), newestSales(work, today)];
  let filled = 0;
  for (const record of records) {
    const { facts } = record;
    const home = homes.get(facts.parcel_number);
    if (home && (record.kind === 'property' || record.kind === 'unit' || record.kind === 'building')) {
      filled += 1;
      const single = record.kind !== 'building';
      put(facts, 'year_built', year(positive(home.YEARBUILT)));
      put(facts, 'effective_year_built', year(positive(home.YEARBUILTEFFECTIVE)));
      put(facts, single ? 'living_sqft' : 'gross_sqft', positive(home.TOTALSF));
      put(facts, 'basement_sqft', positive(home.BASEMENT));
      if (single) {
        const [full, half] = [inRange(home.FULLBATHS, 12), inRange(home.HALFBATHS, 6)];
        put(facts, 'bedrooms', inRange(home.BEDROOMS, 15));
        if (full) Object.assign(facts, { bathrooms: full + (half || 0) * 0.5, full_baths: full }, half ? { half_baths: half } : {});
        put(facts, 'fireplaces', inRange(home.FIREPLACE, 9));
        put(facts, 'garage_sqft', positive(home.GARAGE));
      }
    } else if (homes.get(facts.parcel_number) === null) delete facts.year_built;
    const { day, row } = sales.get(facts.parcel_number) || {};
    if (row && /WARRANTY|BARGAIN|^DEED$|CONTRACT/.test(row.DocumentTypeDescription || '') && isHomeSale(row.SalesPrice)) Object.assign(facts, { sale_price: Number(row.SalesPrice), sale_date: day, sale_document: String(row.DocumentNumber).trim() });
  }
  log(`${COUNTY}: ${filled} homes have the assessor's record of their building; ${sales.size} accounts have a sale`);
  if (filled < 50000) throw new Error('Jackson\'s buildings no longer match its tax lots');
}

module.exports = oneLayer({
  fips: FIPS, state: 'OR', name: COUNTY, publisher: COUNTY, dataset: 'tax lots, improvements and property sales (Jackson County GIS, CC BY 4.0)', source: 'or-jackson',
  layer: `${PORTAL}Taxlots/FeatureServer/2`,
  columns: ['ACCOUNT', 'SITEADD', 'ACREAGE', 'IMPVALUE', 'LANDVALUE', 'PROPCLASS', 'BUILDCODE', 'YEARBLT'],
  read: { pageSize: 1000, outlines: true },
  place: true,
  least: 75000,
  key: (row) => row.ACCOUNT,
  record: (row, { today, pieces }) => {
    const code = String(row.PROPCLASS ?? '');
    const building = String(row.BUILDCODE ?? '').trim();
    // A manufactured home in a park has an account of its own, under the park's class.
    const kind = (unit) => {
      if (/^9[4-7]\d$/.test(building)) return ['property', 'mobile_home'];
      return /^2[34]\d$/.test(building) ? ['building', 'multi_unit'] : oregonKind(code, unit, row.YEARBLT > 0, row.IMPVALUE);
    };
    return homeRecord({
      // "BUTTE CR RD" is Butte Creek Road.
      fips: FIPS, county: COUNTY, number: row.ACCOUNT, line: String(row.SITEADD || '').toUpperCase().replace(/ CR (?=(?:RD|DR|LN|LOOP|CT|WAY|CIR|TER)\b)/, ' CREEK '), kind, words: oregonWords(kind()) || (kind()[0] === 'building' ? 'Two to four homes' : null), code,
      year: row.YEARBLT, market: (positive(row.LANDVALUE) || 0) + (positive(row.IMPVALUE) || 0), land: row.LANDVALUE, building: row.IMPVALUE, acres: pieces === 1 ? row.ACREAGE : null, shared: /^1\d2$/.test(code),
    }, today);
  },
  finish: addBuildings,
  facts: { year_built: ['YEARBUILT', 'YEARBLT'], effective_year_built: 'YEARBUILTEFFECTIVE', living_sqft: 'TOTALSF', gross_sqft: 'TOTALSF', basement_sqft: 'BASEMENT', garage_sqft: 'GARAGE', bedrooms: 'BEDROOMS', bathrooms: ['FULLBATHS', 'HALFBATHS'], fireplaces: 'FIREPLACE', market_value: ['LANDVALUE', 'IMPVALUE'], market_land_value: 'LANDVALUE', market_building_value: 'IMPVALUE', lot_acres: 'ACREAGE', county_use_code: 'PROPCLASS', sale_price: 'SalesPrice', sale_date: 'SalesDate' },
});
