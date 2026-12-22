'use strict';
// New Hanover County, North Carolina (Wilmington): the Tax Department's records as the county's GIS server gives them, "provided as a public convenience" at the
// user's own risk, with no terms stated on the table (read December 22, 2026): address and unit, kind, living area, the 2026 appraised values, acres, zoning and
// the last warranty deed's price. NC OneMap's file of the same parcels, which has no values and calls every home a house, adds year built and stories where the state's
// building layer took them from the county. ZIPs and towns come from the state's address list. No bedrooms or baths. Owner columns are never asked for.

const path = require('node:path');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { homeRecord } = require('../lib/one-layer.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { addressList, fillPlaces } = require('../lib/nc-addresses.cjs');
const { log } = require('../lib/log.cjs');
const { countyParcels } = require('./nc-onemap.cjs');

const [FIPS, COUNTY] = ['37129', 'New Hanover County'];
const TABLE = 'https://gis.nhcgov.com/server/rest/services/Layers/IASTAX/FeatureServer/1';
const COLUMNS = ['MAPID', 'PARID', 'ADRNO', 'ADRADD', 'ADRDIR', 'ADRSTR', 'ADRSUF', 'UNITNO', 'ACRES', 'ZONING', 'LUC', 'CLASS', 'R_CARD', 'SFLA', 'AREASUM', 'APRVAL_TAXYR', 'APRLAND', 'APRBLDG', 'APRTOT', 'SALE_DATE', 'SALE_INSTRUMENT', 'SALE_PRICE', 'XCOORD', 'YCOORD'];

// The county names its classes (RES, RDW: a double-wide, RSW: a single-wide) and not its use numbers, which are read here from what the parcels under each are: 10 stands alone
// on a third of an acre, 15 has a unit and no land, 18 has a sliver of its own, 11 has two dwellings, 958 has nothing on it.
function kindOf(row, unit) {
  const [use, group] = [word(row.LUC) || '', word(row.CLASS) || ''];
  if (group === 'RDW' || group === 'RSW') return ['property', 'mobile_home'];
  if (/^APT/.test(group)) return ['building', 'apartment'];
  if (group !== 'RES') return !positive(row.APRBLDG) && use === '958' ? ['parcel', null] : ['other', null];
  if (use === '15') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (use === '10') return ['property', 'house'];
  if (use === '18') return ['property', 'townhouse'];
  if (positive(row.SFLA)) return ['property', null];
  return positive(row.APRBLDG) ? ['other', null] : ['parcel', null];
}
const WORDS = { house: 'Single-family home', townhouse: 'Townhouse', condo: 'Condominium', mobile_home: 'Manufactured home', apartment: 'Apartments' };

async function* build({ work, today }) {
  const day = today.toISOString().slice(0, 10);
  const { count } = await getJson(`${TABLE}/query?${new URLSearchParams({ where: '1=1', returnCountOnly: 'true', f: 'json' })}`, 'The tax table\'s count');
  const rows = [];
  const deeds = new Map();
  const deedOf = (row) => `${row.SALE_DATE}|${row.SALE_PRICE}`;
  for await (const row of cached(path.join(work, 'nc-new-hanover', 'parcels.jsonl.gz'), () => layerRows(TABLE, COLUMNS))) {
    rows.push(row);
    deeds.set(deedOf(row), (deeds.get(deedOf(row)) || 0) + 1);
  }
  if (rows.length < 0.99 * count) throw new Error(`Only ${rows.length} of ${COUNTY}'s ${count} rows were there to read`);
  const addresses = addressList(work, 'new-hanover');
  const records = [];
  const places = new Map();
  const seen = new Set();
  for (const row of rows) {
    const id = word(row.PARID);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const [kind] = kindOf(row, '');
    // A home on a parcel with a second dwelling shares its figures with it.
    const alone = !(row.R_CARD > 1);
    const made = homeRecord({
      fips: FIPS, county: COUNTY, number: id, line: [`${word(row.ADRNO) || ''}${/^[A-Z]$/.test(row.ADRADD || '') ? row.ADRADD : ''}`, row.ADRADD === '1/2' ? '1/2' : '', row.ADRDIR, row.ADRSTR, row.ADRSUF].map(word).filter(Boolean).join(' '), unit: row.UNITNO,
      kind: (unit) => kindOf(row, unit), code: row.CLASS, zoning: row.ZONING, sqft: kind === 'building' ? row.AREASUM : alone ? row.SFLA : null,
      market: row.APRTOT, land: row.APRLAND, building: row.APRBLDG, valueYear: row.APRVAL_TAXYR, acres: row.ACRES, shared: word(row.LUC) === '15',
      // Its warranty deeds sell at the county's own values (the middle one at 101% of it). Other papers' prices are fees and shares.
      sale: /^(WD|SW)$/.test(row.SALE_INSTRUMENT || '') ? { price: row.SALE_PRICE, date: row.SALE_DATE, deed: row.SALE_INSTRUMENT === 'WD' ? 'Warranty deed' : 'Special warranty deed' } : null,
    }, day);
    if (!made) continue;
    put(made.facts, 'land_use', WORDS[made.home_type] || (made.kind === 'parcel' ? 'Vacant land' : null));
    if (made.facts.sale_price && deeds.get(deedOf(row)) > 1) made.facts.sale_parcels = deeds.get(deedOf(row));
    records.push(made);
    const point = positive(row.XCOORD) && positive(row.YCOORD) ? [Number(row.XCOORD), Number(row.YCOORD)] : null;
    const place = addresses.placeOf(made.address, point);
    if (place) places.set(made.id, place);
    made.map = word(row.MAPID);
  }
  if (records.length < 100000) throw new Error(`Only ${records.length} of ${COUNTY}'s ${rows.length} parcels have an address`);

  const state = new Map((await countyParcels(work, FIPS)).records.map(({ facts }) => [facts.parcel_number, facts]));
  let dated = 0;
  for (const record of records) {
    const held = record.kind === 'property' || record.kind === 'unit' ? state.get(record.map) : null;
    delete record.map;
    if (!held) continue;
    put(record.facts, 'year_built', held.year_built);
    put(record.facts, 'stories', held.stories);
    if (held.year_built) dated += 1;
  }
  log(`${COUNTY}: ${records.length} of ${rows.length} parcels have an address; ${dated} homes take their year from the state's building layer`);
  for (const building of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(building);
  fillPlaces(records, places);
  yield {
    fips: FIPS, state: 'NC', name: COUNTY, publisher: 'New Hanover County and NC OneMap', dataset: 'tax records', method: 'county', source: 'nc-new-hanover', as_of: day, stale_after_days: 450, records,
  };
}

module.exports = {
  build,
  dictionary: {
    layer: TABLE,
    facts: { living_sqft: 'SFLA', gross_sqft: 'AREASUM', market_value: 'APRTOT', market_land_value: 'APRLAND', market_building_value: 'APRBLDG', value_year: 'APRVAL_TAXYR', lot_acres: 'ACRES', zoning: 'ZONING', county_use_code: 'CLASS', sale_price: 'SALE_PRICE', sale_date: 'SALE_DATE' },
  },
};
