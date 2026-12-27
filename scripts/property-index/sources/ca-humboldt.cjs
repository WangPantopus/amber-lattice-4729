'use strict';
// Humboldt County, California (Eureka, Arcata, Fortuna, McKinleyville): the Planning and Building Department's Land Information System, its table of the Assessor's roll with
// zoning, a free download made again every month or so. Its page and files say it isn't guaranteed and is for planning, with no limit on use (read December 22, 2026). Lot,
// use and address for every parcel; year built and area for half the homes. No values, bedrooms, baths or sales: the Assessor sells those one parcel at a time.
// The flag for more owners, the legal description and the staff's initials are in the table and never asked for.

const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { download } = require('../lib/tables.cjs');
const { dbfRows } = require('../lib/dbf.cjs');
const { isoDate } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { homeRecord } = require('../lib/one-layer.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { log } = require('../lib/log.cjs');

const [FIPS, COUNTY] = ['06023', 'Humboldt County'];
const FILE = 'https://humboldtgov.org/DocumentCenter/View/568';
// NEIGHCODE is the Assessor's four-digit use code; USECODE has its first two digits.
const COLUMNS = ['APN_12', 'TRANDATE', 'NEIGHCODE', 'SITHSNBR', 'SITHSNBRSF', 'SITSTDIR', 'SITSTNAME', 'SITSTTYPE', 'SITCITY', 'SITZIP', 'ZONING', 'AC_SQFT', 'LOTSIZE', 'SP_AREA', 'YEAR_BUILT'];

// The Assessor's own list of land use codes (the back of its application for property characteristics, humboldtgov.org/DocumentCenter/View/232).
const USES = [
  [/^1100$/, ['property', 'house'], 'Single-family home'], [/^1410$/, null, 'Condominium'], [/^2120$/, ['building', 'multi_unit'], 'Two to four homes'], [/^(2110|2150|2236|2515)$/, ['building', 'apartment'], 'Apartments'],
  [/^31\d\d$/, ['property', null], 'Rural residential'], [/^(3211|3311)$/, ['property', null], 'Farm with a residence'], [/^009[3-9]$/, ['property', 'mobile_home'], 'Manufactured home'],
  // "Rural - improved", farm, open space and timber land with improvements, a vineyard with a residence, a store with units over it.
  [/^(9931|9933|9937|9939|5209|5206|11\d\d)$/, ['property', null], null],
  [/^(1000|2000|30\d\d|3200|3300)$/, ['parcel', null], 'Vacant land'], [/^(9930|9936|9938|7000|7002|7004|7006|7008|7010)$/, ['parcel', null], 'Vacant rural land'], [/^(4000|4001|5000|5001)$/, ['parcel', null], 'Vacant commercial land'],
];
/** What stands on a parcel. One of any other use with a year or an area for its building (timber land, a shop) has something that may be a home. */
function useOf(code, unit, built) {
  const [, kind, words] = USES.find(([codes]) => codes.test(code)) || [null, ['other', null], null];
  if (!kind) return [...(unit ? ['unit', 'condo'] : ['property', 'townhouse']), words];
  return kind[0] === 'property' || kind[0] === 'building' || !built || /^[4568]/.test(code) ? [...kind, words] : ['property', null, null];
}

function fromRow(row, today) {
  const code = String(row.NEIGHCODE ?? '').trim();
  const area = positive(String(row.SP_AREA ?? '').replace(/,/g, ''));
  const built = area || positive(row.YEAR_BUILT);
  const number = word(row.APN_12);
  if (!number || !positive(row.SITHSNBR)) return null;
  const record = homeRecord({
    fips: FIPS, county: COUNTY, number, line: [`${row.SITHSNBR}${String(row.SITHSNBRSF ?? '').trim()}`, row.SITSTDIR, row.SITSTNAME, row.SITSTTYPE].map(word).filter(Boolean).join(' '), city: row.SITCITY, zip: row.SITZIP,
    kind: (unit) => useOf(code, unit, built).slice(0, 2), words: useOf(code, '', built)[2], code, zoning: row.ZONING, year: row.YEAR_BUILT, shared: code === '1410',
    acres: row.AC_SQFT === 'A' ? row.LOTSIZE : null, sqftLot: row.AC_SQFT === 'F' ? row.LOTSIZE : null,
  }, today);
  // "Building/living area square feet": which of the two isn't said.
  if (record && area >= 100 && record.kind !== 'parcel' && record.kind !== 'other') put(record.facts, record.kind === 'building' ? 'gross_sqft' : 'usable_sqft', area);
  return record;
}

async function* build({ work, today }) {
  const zip = path.join(work, 'ca-humboldt', 'lis.zip');
  download(FILE, zip);
  const member = execFileSync('unzip', ['-Z1', zip], { encoding: 'latin1' }).split('\n').find((name) => /\.dbf$/i.test(name));
  if (!member) throw new Error('Humboldt\'s download has no table');
  const day = today.toISOString().slice(0, 10);
  const records = [];
  let rows = 0;
  let asOf = null;
  for await (const row of dbfRows(zip, member, COLUMNS)) {
    rows += 1;
    const date = isoDate(row.TRANDATE);
    if (date && (!asOf || date > asOf)) asOf = date;
    const record = fromRow(row, day);
    if (record) records.push(record);
  }
  log(`${COUNTY}: ${records.length} addresses on ${rows} parcels`);
  if (records.length < 45000) throw new Error('Humboldt\'s table no longer holds its addresses');
  if (!asOf) throw new Error('Humboldt\'s table no longer says when it was made');
  for (const building of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(building);
  yield { fips: FIPS, state: 'CA', name: COUNTY, publisher: 'Humboldt County Planning and Building Department', dataset: 'Land Information System', method: 'county', source: 'ca-humboldt', as_of: asOf, stale_after_days: 400, records };
}

module.exports = {
  build,
  dictionary: { layer: FILE, facts: { year_built: 'YEAR_BUILT', usable_sqft: 'SP_AREA', gross_sqft: 'SP_AREA', lot_acres: 'LOTSIZE', lot_sqft: 'LOTSIZE', zoning: 'ZONING', county_use_code: 'NEIGHCODE' } },
};
