'use strict';
// East Baton Rouge Parish, Louisiana: three tables on the City-Parish's open data site, each licensed Public Domain (read December 22, 2026): the Assessor's tax parcels, which give
// an address; the newest year of the tax roll, whose lines are added up into land, building and fair market value; and the parish's street addresses, with ZIP, land use and the
// lot's measured acres. No year built, size, bedrooms or sales. Owner, taxpayer, homestead and freeze columns are never asked for, nor a parcel's status, which can say that its
// taxes weren't paid.

const path = require('node:path');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { getJson, socrataRows, cached } = require('../lib/services.cjs');
const { zipCode } = require('../lib/addresses.cjs');
const { homeRecord } = require('../lib/one-layer.cjs');
const { placeRecords } = require('../lib/address-places.cjs');
const { word } = require('../lib/values.cjs');
const { log } = require('../lib/log.cjs');

const [FIPS, COUNTY, SITE] = ['22033', 'East Baton Rouge Parish', 'data.brla.gov'];
const [PARCELS, ROLL, ADDRESSES] = ['ei2c-krsr', 'myfc-nh6n', 're5c-hrw9'];
const clean = (text) => String(text ?? '').trim().toUpperCase().replace(/\s+/g, ' ');

/** What stands on a parcel, from the parish's land use where it stands: LDR, MDR and HDR are low, medium and high density homes. */
function kindOf(use, built) {
  if (!built) return ['parcel', null];
  if (/HDR/.test(use || '')) return ['building', 'apartment'];
  return !use || /LDR|MDR|UND|AG/.test(use) ? ['property', null] : ['other', null];
}

async function* build({ work, today }) {
  const dir = path.join(work, 'la-east-baton-rouge');
  const day = today.toISOString().slice(0, 10);
  const [{ year }] = await getJson(`https://${SITE}/resource/${ROLL}.json?${new URLSearchParams({ $select: 'max(tax_year) as year' })}`, 'The tax roll\'s newest year');
  if (!/^20\d\d$/.test(year || '')) throw new Error('The tax roll no longer says its years');
  const values = new Map();
  for await (const row of cached(path.join(dir, `roll-${year}.jsonl.gz`), () => socrataRows(SITE, ROLL, ['assessment_no', 'unit_type', 'fair_market_val'], { where: `tax_year='${year}'` }))) {
    if (!values.has(row.assessment_no)) values.set(row.assessment_no, { land: 0, building: 0 });
    values.get(row.assessment_no)[row.unit_type === 'IMPROVEMENT' ? 'building' : 'land'] += Number(row.fair_market_val) || 0;
  }
  const listed = [];
  const lines = new Map();
  for await (const row of cached(path.join(dir, 'addresses.jsonl.gz'), () => socrataRows(SITE, ADDRESSES, ['full_address', 'city', 'zip', 'existing_land_use', 'area_meas_acres', 'geo_location']))) {
    const line = clean(row.full_address);
    const address = parse(line);
    const zip = zipCode(row.zip);
    if (!address?.name || !zip) continue;
    const [x, y] = [Number(row.geo_location?.longitude), Number(row.geo_location?.latitude)];
    listed.push({ ...address, zip, city: word(row.city)?.toUpperCase(), x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0 });
    // A line listed twice, on two lots, gives neither's.
    lines.set(line, lines.has(line) ? { use: lines.get(line).use === row.existing_land_use ? row.existing_land_use : null } : { use: row.existing_land_use, acres: Number(row.area_meas_acres) });
  }
  if (values.size < 180000 || lines.size < 160000) throw new Error('The parish\'s roll or its addresses are no longer all there');
  const records = [];
  const seen = new Set();
  for await (const row of cached(path.join(dir, 'parcels.jsonl.gz'), () => socrataRows(SITE, PARCELS, ['assessment_num', 'physical_address']))) {
    const number = word(row.assessment_num);
    if (!number || seen.has(number)) continue;
    seen.add(number);
    const { land = 0, building = 0 } = values.get(number) || {};
    const here = lines.get(clean(row.physical_address)) || {};
    const kind = kindOf(here.use, building > 0);
    const made = homeRecord({
      fips: FIPS, county: COUNTY, number, line: row.physical_address, kind: () => kind, words: kind[1] ? 'Apartments' : { property: here.use ? 'Residential' : null, parcel: 'Vacant land' }[kind[0]], market: land + building, land, building, valueYear: year, drawnAcres: here.acres,
    }, day);
    if (made) records.push(made);
  }
  log(`${COUNTY}: ${records.length} of ${seen.size} assessments have an address`);
  if (records.length < 150000) throw new Error('The parish\'s parcels are no longer all there');
  // The parcels' table gives no middle, so a home's ZIP is the one its line is listed in.
  placeRecords(records, () => null, { work, fips: FIPS, state: 'LA', name: COUNTY, listed });
  yield { fips: FIPS, state: 'LA', name: COUNTY, publisher: 'City of Baton Rouge and Parish of East Baton Rouge', dataset: 'tax parcels, tax roll and addresses', method: 'county', source: 'la-east-baton-rouge', as_of: day, stale_after_days: 600, records };
}

module.exports = {
  build,
  dictionary: { layer: [PARCELS, ROLL, ADDRESSES].map((id) => `https://${SITE}/resource/${id}`), facts: { market_value: 'fair_market_val', market_land_value: 'fair_market_val', market_building_value: 'fair_market_val', value_year: 'tax_year', lot_acres: 'area_meas_acres' } },
};
