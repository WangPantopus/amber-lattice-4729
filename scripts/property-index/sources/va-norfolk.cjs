'use strict';
// Norfolk, Virginia, an independent city: the Real Estate Assessor's "Property Assessment and Sales" on the City's open data site, a dataset for each fiscal year, refreshed daily. One
// year's says "Public Domain" and the others state no license; neither they nor the City's copyright page limit use (read December 22, 2026). Address with its ZIP, use, year built, living
// area, lot, assessed value (Virginia assesses at full value) and last sale. No bedrooms or baths: the City has them only in services it marks as tests or keeps in a secure folder,
// which aren't read. Owner, buyer and seller columns are never asked for.

const path = require('node:path');
const { getJson, socrataRows, cached } = require('../lib/services.cjs');
const { homeRecord } = require('../lib/one-layer.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { positive, word } = require('../lib/values.cjs');
const { log } = require('../lib/log.cjs');

const [FIPS, COUNTY, SITE] = ['51710', 'City of Norfolk', 'data.norfolk.gov'];
const COLUMNS = ['parcel_id', 'property_street_number', 'property_street_number_suffix', 'property_street_direction', 'property_street_name', 'property_street_type', 'unit_number', 'property_city', 'property_zip', 'property_class_description',
  'property_use', 'acreage', 'land_square_footage', 'residential_finished_living', 'improvement_year_built', 'current_total_value', 'current_land_value', 'current_improvement_value', 'effective_year', 'transfer_date', 'consideration', 'document_number'];

/** What the class says stands there ("513 S/F Detached =2 but <3 Sty", "554 Res 12-50 Condo Designed", "500 Residential Vacant lot"). */
function kindOf(said, use, unit) {
  const code = Number(/^\d{3}/.exec(said)?.[0]);
  if (/\bvacant\b/i.test(said)) return ['parcel', null];
  if (code === 511) return ['property', 'townhouse'];
  if (code >= 510 && code <= 518) return ['property', 'house'];
  if (code >= 520 && code <= 549 && code !== 522) return ['building', 'multi_unit'];
  if (code >= 550 && code <= 557) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if ((code >= 401 && code <= 406) || use === 'Co-op') return ['building', 'apartment'];
  if (/apartment over/i.test(said)) return ['building', null];
  // Homes a public body or a church owns: which kind isn't said.
  return /\bresid/i.test(said) && !/outbuilding/i.test(said) ? ['property', null] : ['other', null];
}

/** The newest fiscal year's dataset that has the whole city in it: a new one starts out empty. */
async function newest() {
  const { results = [] } = await getJson(`https://${SITE}/api/catalog/v1?${new URLSearchParams({ domains: SITE, q: 'Property Assessment and Sales', limit: '50' })}`, 'Norfolk\'s list of datasets');
  const years = results.map(({ resource }) => ({ id: resource.id, year: Number(/^Property Assessment and Sales - FY(\d\d)$/.exec(resource.name)?.[1]) })).filter(({ year }) => year).sort((a, b) => b.year - a.year);
  for (const { id } of years.slice(0, 2)) {
    const [{ count }] = await getJson(`https://${SITE}/resource/${id}.json?$select=count(*)`, 'Norfolk\'s count of properties');
    if (Number(count) > 65000) return id;
  }
  throw new Error('Norfolk no longer lists its property assessments');
}

async function* build({ work, today }) {
  const day = today.toISOString().slice(0, 10);
  // A row to a building, so a property with several has several rows.
  const parcels = new Map();
  for await (const row of cached(path.join(work, 'va-norfolk', 'properties.jsonl.gz'), async function* rows() { yield* socrataRows(SITE, await newest(), COLUMNS); })) {
    if (!word(row.parcel_id)) continue;
    if (!parcels.has(row.parcel_id)) parcels.set(row.parcel_id, []);
    parcels.get(row.parcel_id).push(row);
  }
  const records = [];
  for (const [number, rows] of parcels) {
    const [row] = rows;
    const same = (column) => (rows.every((other) => other[column] === row[column]) ? row[column] : null);
    const said = String(word(row.property_class_description) || '');
    const exempt = /^6/.test(said);
    // "S S" after a number is the south side of its street, where a lot lies.
    const letter = /^(?:[A-Z]|REAR)$/i.exec(word(row.property_street_number_suffix) || '')?.[0] || '';
    const made = positive(row.property_street_number) && homeRecord({
      fips: FIPS, county: COUNTY, number, line: [`${Number(row.property_street_number)}${/^[A-Z]$/i.test(letter) ? letter : ''}`, row.property_street_direction, row.property_street_name, row.property_street_type].map((part) => word(part)).filter(Boolean).join(' '),
      unit: String(word(row.unit_number) || '').replace(/^#\s*/, ''), city: 'NORFOLK', zip: row.property_zip, kind: (unit) => kindOf(said, row.property_use, unit), code: exempt ? null : /^\d{3}/.exec(said)?.[0], words: exempt ? null : row.property_use,
      year: same('improvement_year_built'), sqft: same('residential_finished_living'), sqftLot: row.land_square_footage, acres: row.acreage, shared: /^55/.test(said),
      market: row.current_total_value, land: row.current_land_value, building: row.current_improvement_value, valueYear: String(row.effective_year || '').slice(0, 4), sale: { price: row.consideration, date: row.transfer_date, deed: row.document_number },
    }, day);
    if (made) records.push(made);
  }
  log(`${COUNTY}: ${records.length} addresses on ${parcels.size} properties`);
  if (records.length < 60000) throw new Error('Norfolk\'s properties are no longer all there');
  for (const building of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(building);
  yield {
    fips: FIPS, state: 'VA', name: COUNTY, publisher: 'City of Norfolk Office of the Real Estate Assessor', dataset: 'Property Assessment and Sales', method: 'county', source: 'va-norfolk', as_of: day, stale_after_days: 450, records,
  };
}

module.exports = {
  build,
  dictionary: {
    layer: `https://${SITE}, "Property Assessment and Sales", the newest fiscal year`,
    facts: {
      year_built: 'improvement_year_built', living_sqft: 'residential_finished_living', gross_sqft: 'residential_finished_living', lot_sqft: 'land_square_footage', lot_acres: 'acreage', market_value: 'current_total_value', market_land_value: 'current_land_value',
      market_building_value: 'current_improvement_value', value_year: 'effective_year', county_use_code: 'property_class_description', land_use: 'property_use', sale_price: 'consideration', sale_date: 'transfer_date', sale_document: 'document_number',
    },
  },
};
