'use strict';
// Licking County, Ohio (Newark): the Auditor's parcels on the county's ArcGIS Online, a public layer it keeps for its own parcel map: each with its class,
// acres, year built, living area, rooms, bedrooms, appraised values and last sale. Neither the layer nor the Auditor's site states a limit on use
// (read December 2026). No baths. The line's town is a township at times, so towns come from the state's address list (lib/oh-addresses.cjs); the ZIP
// is the Auditor's. The layer's owner, mailing, homestead, bankruptcy, lien and foreclosure columns, and those naming a sale's two sides, are never
// asked for.

const path = require('node:path');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { isoDate, year } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { isHomeSale } = require('../lib/sales.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { log } = require('../lib/log.cjs');
const { ohioPoints, placeParcels, landUse, useName } = require('../lib/oh-addresses.cjs');

const FIPS = '39089';
const COUNTY = 'Licking County';
const LAYER = 'https://services1.arcgis.com/iUtb2L01aPkOaIXu/arcgis/rest/services/Parcels_LickingOH/FeatureServer/0';
// Its last three transfers, newest first.
const TRANSFERS = [1, 2, 3];
const COLUMNS = ['PARCEL', 'SITEADDR', 'SITEZIP', 'TAXACRES', 'LUC', 'DWELLING', 'YEARBUILT', 'STORIES', 'SFLA', 'ROOMS', 'BEDROOMS', 'MKTLNDVAL', 'MKTIMPVAL', 'MKTTOTVAL', 'CAUV',
  ...TRANSFERS.flatMap((n) => [`T${n}DATE`, `T${n}DEEDTYPE`, `T${n}SALEAMT`, `T${n}VALID`, `T${n}PARCELS`])];

const inRange = (value, most) => {
  const count = positive(value);
  return count && count <= most ? count : null;
};
/** "1 1/2" as 1.5. */
const storiesOf = (text) => {
  const [, whole, half] = /^(\d)( 1\/2)?$/.exec(String(text ?? '').trim()) || [];
  return whole ? inRange(Number(whole) + (half ? 0.5 : 0), 4) : null;
};

/** The newest transfer that's this home changing hands at its price. An exempt conveyance moves the title without selling it. */
function lastSale(row, today) {
  for (const n of TRANSFERS) {
    const [date, price] = [row[`T${n}DATE`] ? isoDate(row[`T${n}DATE`]) : null, positive(row[`T${n}SALEAMT`])];
    if (!date || date > today || /^EX/.test(row[`T${n}DEEDTYPE`] || '') || !isHomeSale(price, row[`T${n}DEEDTYPE`]?.replace(' - ', ' '))) continue;
    const parcels = positive(row[`T${n}PARCELS`]);
    return { sale_price: price, sale_date: date, ...(parcels > 1 ? { sale_parcels: parcels } : {}), ...(parcels === 1 && row[`T${n}VALID`] === 'Y' ? { sale_market: true } : {}) };
  }
  return null;
}

function recordOf({ row, number, code, place }, today) {
  const { address } = place;
  const dwelling = Boolean(positive(row.BEDROOMS) || positive(row.YEARBUILT));
  let [kind, homeType] = landUse(code, { unit: address.unit, dwelling, worth: positive(row.MKTIMPVAL) });
  if (homeType === 'house' && /^(?:MFD|Mobile) Home$/.test(row.DWELLING)) homeType = 'mobile_home';
  const home = kind === 'property' || kind === 'unit';
  const facts = { parcel_number: number, county: COUNTY, fips: FIPS };
  put(facts, 'address_on_record', place.line);
  put(facts, 'land_use', useName(code));
  put(facts, 'county_use_code', code || null);
  if (home || kind === 'building') {
    put(facts, 'year_built', year(row.YEARBUILT));
    put(facts, 'stories', storiesOf(row.STORIES));
    put(facts, home ? 'living_sqft' : 'gross_sqft', positive(row.SFLA));
  }
  if (home) {
    put(facts, 'bedrooms', inRange(row.BEDROOMS, 15));
    put(facts, 'rooms', inRange(row.ROOMS, 40));
  }
  // A condominium's acres are the complex's.
  if (!/^55/.test(code) && kind !== 'unit') put(facts, 'lot_acres', positive(row.TAXACRES));
  // The market value is on file beside a farm's current agricultural use value.
  put(facts, 'market_value', positive(row.MKTTOTVAL));
  put(facts, 'market_land_value', positive(row.MKTLNDVAL));
  put(facts, 'market_building_value', positive(row.MKTIMPVAL));
  Object.assign(facts, lastSale(row, today));
  return { id: `pp:${kind}:${FIPS}:${number}`, kind, home_type: homeType, address, facts };
}

async function* build({ work, today }) {
  const info = await getJson(`${LAYER}?f=json`, 'The parcel layer\'s description');
  const asOf = isoDate(info.editingInfo?.dataLastEditDate || info.editingInfo?.lastEditDate);
  if (!asOf) throw new Error('The parcel layer no longer says when it changed');
  const dir = path.join(work, 'oh-licking');
  const points = ohioPoints(dir, { [FIPS]: 'Licking' }).get(FIPS);
  const parcels = new Map();
  for await (const row of cached(path.join(dir, 'parcels.jsonl.gz'), () => layerRows(LAYER, COLUMNS))) {
    const number = word(row.PARCEL);
    if (!/\d/.test(number || '') || parcels.has(number)) continue;
    const code = String(row.LUC ?? '').trim();
    parcels.set(number, { row, number, code, id: row.OBJECTID, text: `${row.SITEADDR ?? ''}  ${String(row.SITEZIP ?? '').slice(0, 5)}`, home: /^5[1-6]|^40[1-3]/.test(code), condo: /^55/.test(code) });
  }
  const count = await placeParcels([...parcels.values()], points, { layer: LAYER, oid: 'OBJECTID', file: path.join(dir, 'middles.jsonl.gz') });
  log(`${COUNTY}: ${parcels.size} parcels; ${count.theirs} with an address (${count.matched} of them on the state's list), ${count.none} with none; ${count.asked} asked where they stand`);
  const records = [...parcels.values()].filter(({ place }) => place).map((parcel) => recordOf(parcel, today.toISOString().slice(0, 10)));
  for (const building of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(building);
  yield {
    fips: FIPS, state: 'OH', name: COUNTY, publisher: 'Licking County Auditor', dataset: 'parcels', method: 'county', source: 'oh-licking', as_of: asOf, stale_after_days: 730, records,
  };
}

module.exports = {
  build,
  dictionary: {
    layer: LAYER,
    facts: { year_built: 'YEARBUILT', living_sqft: 'SFLA', gross_sqft: 'SFLA', bedrooms: 'BEDROOMS', rooms: 'ROOMS', stories: 'STORIES', lot_acres: 'TAXACRES', market_value: 'MKTTOTVAL', market_land_value: 'MKTLNDVAL', market_building_value: 'MKTIMPVAL', sale_price: 'T1SALEAMT', sale_date: 'T1DATE' },
  },
};
