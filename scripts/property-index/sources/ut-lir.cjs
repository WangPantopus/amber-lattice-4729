'use strict';
// Utah: UGRC's Land Information Records parcels, one layer per county, from what each county assessor agreed to share.
// Year built, size, floors, market values; no bedrooms or baths, and sale prices aren't public in Utah. Published "as
// is" under CC BY 4.0 (web's data sources page); each county's layer points to that county's own disclaimer. PRIMARY_RES (a primary-residence flag says something
// about a person) isn't asked for.

const path = require('node:path');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { layerRows, cached } = require('../lib/services.cjs');
const { year, isoDate } = require('../lib/addresses.cjs');
const { zipsByCounty } = require('../lib/zcta.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { log } = require('../lib/log.cjs');

const BASE = 'https://services1.arcgis.com/99lidPhWCzftIe9K/ArcGIS/rest/services';
const COUNTIES = {
  49001: ['Beaver', 'Beaver'], 49003: ['Box Elder', 'BoxElder'], 49005: ['Cache', 'Cache'], 49007: ['Carbon', 'Carbon'], 49009: ['Daggett', 'Daggett'], 49011: ['Davis', 'Davis'], 49013: ['Duchesne', 'Duchesne'], 49015: ['Emery', 'Emery'],
  49017: ['Garfield', 'Garfield'], 49019: ['Grand', 'Grand'], 49021: ['Iron', 'Iron'], 49023: ['Juab', 'Juab'], 49025: ['Kane', 'Kane'], 49027: ['Millard', 'Millard'], 49029: ['Morgan', 'Morgan'], 49031: ['Piute', 'Piute'], 49033: ['Rich', 'Rich'],
  49035: ['Salt Lake', 'SaltLake'], 49037: ['San Juan', 'SanJuan'], 49039: ['Sanpete', 'Sanpete'], 49041: ['Sevier', 'Sevier'], 49043: ['Summit', 'Summit'], 49045: ['Tooele', 'Tooele'], 49047: ['Uintah', 'Uintah'], 49049: ['Utah', 'Utah'],
  49051: ['Wasatch', 'Wasatch'], 49053: ['Washington', 'Washington'], 49055: ['Wayne', 'Wayne'], 49057: ['Weber', 'Weber'],
};
// Counties send UGRC their files irregularly, and building facts barely change in three years: a county's file answers,
// labeled with its own date, until it's three years old (the founder's call, November 7, 2026).
const STALE_AFTER_DAYS = 1095;
const COLUMNS = ['PARCEL_ID', 'SERIAL_NUM', 'PARCEL_ADD', 'PARCEL_CITY', 'TOTAL_MKT_VALUE', 'LAND_MKT_VALUE', 'PARCEL_ACRES', 'PROP_CLASS', 'PROP_TYPE', 'HOUSE_CNT', 'SUBDIV_NAME', 'BLDG_SQFT', 'FLOORS_CNT', 'BUILT_YR', 'EFFBUILT_YR', 'CURRENT_ASOF', 'TAX_DISTRICT'];

// In most counties the house count is of every building, sheds and garages too: over half of Davis's and Duchesne's homes have more than one. It's a count
// of homes only where few do (Salt Lake, Utah and Washington counties: 1 to 3 percent).
const FEW = 0.15;
// Davis's count is of floors, and its size and year are the house's.
const COUNTS_FLOORS = new Set(['49011']);
// Weber's size and year are a shed's or a deck's: three parcels in four with a home worth over $100,000 say under 400 square feet.
const NOT_THE_HOMES = new Set(['49057']);
// More than this over the land's value is something a person could live in, whatever the county's word for the parcel.
const BUILT = 20000;
const HOMES = /RESIDENTIAL|SINGLE|UNKNOWN/;

function useOf(row, unit, count, countsHomes) {
  const text = `${row.PROP_CLASS || ''} ${row.PROP_TYPE || ''}`.toUpperCase().trim();
  const worth = (positive(row.TOTAL_MKT_VALUE) || 0) - (positive(row.LAND_MKT_VALUE) || 0);
  const built = positive(row.BLDG_SQFT) || year(row.BUILT_YR);
  const some = unit ? ['unit', null] : ['property', null];
  if (/CONDO/.test(text) && !/APARTMENT/.test(text)) return ['unit', 'condo'];
  if (/APARTMENT/.test(text)) return unit ? ['unit', 'condo'] : ['building', 'apartment'];
  if (/MULTI-FAMILY|SUBSIDIZED/.test(text)) return unit ? ['unit', null] : ['building', 'multi_unit'];
  if (/VACANT|UNDEVEL|GREENBELT|^LAND$/.test(text)) return built && worth > BUILT ? some : ['parcel', null];
  if (/MOBILE|MANUF/.test(text)) return ['property', 'mobile_home'];
  if (/TOWN ?H|PUD/.test(text)) return ['property', 'townhouse'];
  if (/RESIDENTIAL|SINGLE/.test(text)) {
    if (unit) return ['unit', 'condo'];
    // A lot in a residential class, with nothing on it and no value but the land's.
    if (!built && worth <= 0 && positive(row.LAND_MKT_VALUE)) return ['parcel', null];
    if (count <= 1) return ['property', 'house'];
    return countsHomes ? ['building', 'multi_unit'] : ['property', null];
  }
  // No class (all of Emery and San Juan say "Unknown"), or one a farmhouse, a cabin or a flat over a shop can have: what stands there may be a home or not. Bare land is land with a value and nothing on it.
  if (!text || /^UNKNOWN$|AGRICULT|MIXED|RECREATION|PERSONAL PROPERTY/.test(text)) return built || worth > 0 || !positive(row.LAND_MKT_VALUE) ? some : ['parcel', null];
  return ['other', null];
}

function fromRow(row, fips, county, countsHomes) {
  const parsed = parse(row.PARCEL_ADD);
  const parcel = word(row.SERIAL_NUM) || word(row.PARCEL_ID);
  if (!parsed || !parcel) return null;
  const count = COUNTS_FLOORS.has(fips) ? 1 : Number(row.HOUSE_CNT) || 0;
  const [kind, homeType] = useOf(row, parsed.unit, count, countsHomes);
  const facts = { parcel_number: parcel, county, fips };
  // The size, floors and year are one building's. Where a parcel has several, that's often a shed (a third of them in Duchesne), so none is given.
  const theHomes = !NOT_THE_HOMES.has(fips) && (countsHomes || count <= 1);
  const on = theHomes && (kind === 'property' || kind === 'unit' || kind === 'building');
  put(facts, 'municipality', word(row.PARCEL_CITY));
  put(facts, 'address_on_record', word(row.PARCEL_ADD));
  put(facts, 'year_built', on ? year(row.BUILT_YR) : null);
  put(facts, 'effective_year_built', on ? year(row.EFFBUILT_YR) : null);
  // The state says this "typically includes above ground and basement", so it's a building's area, not its living area.
  put(facts, 'usable_sqft', on && kind !== 'building' ? positive(row.BLDG_SQFT) : null);
  put(facts, 'gross_sqft', on && kind === 'building' ? positive(row.BLDG_SQFT) : null);
  put(facts, 'stories', on ? positive(row.FLOORS_CNT) : null);
  if (kind === 'property' && !countsHomes && count > 1) facts.buildings_on_parcel = count;
  if (kind !== 'unit') put(facts, 'lot_acres', positive(row.PARCEL_ACRES));
  put(facts, 'subdivision', word(row.SUBDIV_NAME));
  put(facts, 'land_use', word(row.PROP_CLASS));
  put(facts, 'tax_code_area', word(row.TAX_DISTRICT));
  const asOf = isoDate(row.CURRENT_ASOF);
  if (asOf) facts.value_year = Number(asOf.slice(0, 4));
  put(facts, 'market_value', positive(row.TOTAL_MKT_VALUE));
  put(facts, 'market_land_value', positive(row.LAND_MKT_VALUE));
  return { id: `pp:${kind}:${fips}:${parcel}`, kind, home_type: homeType, address: { ...parsed, city: String(word(row.PARCEL_CITY) || '').toUpperCase(), zip: '' }, facts };
}

async function* build({ work }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const zips = zipsByCounty(work, ['49']);
  for (const [fips, [name, layer]] of Object.entries(COUNTIES)) {
    if (only.length && !only.includes(fips)) continue;
    const county = `${name} County`;
    const records = [];
    const seen = new Set();
    let noAddress = 0;
    let asOf = null;
    const rows = () => cached(path.join(work, 'ut-lir', `${fips}.jsonl.gz`), () => layerRows(`${BASE}/Parcels_${layer}_LIR/FeatureServer/0`, COLUMNS, { optional: ['PROP_TYPE'] }));
    let homes = 0;
    let several = 0;
    for await (const row of rows()) {
      if (!HOMES.test(String(row.PROP_CLASS ?? '').toUpperCase())) continue;
      homes += 1;
      if (Number(row.HOUSE_CNT) > 1) several += 1;
    }
    const countsHomes = several < homes * FEW;
    for await (const row of rows()) {
      const date = isoDate(row.CURRENT_ASOF);
      if (date && (!asOf || date > asOf)) asOf = date;
      const record = fromRow(row, fips, county, countsHomes);
      if (!record) noAddress += 1;
      else if (!seen.has(record.id)) {
        seen.add(record.id);
        records.push(record);
      }
    }
    log(`${county}: ${records.length} records, ${noAddress} without a street number; ${several} of ${homes} homes have a house count over one`);
    if (!asOf) throw new Error(`${county}'s layer no longer says when it was current`);
    for (const building of condoBuildings(records, { fips, county })) records.push(building);
    yield {
      fips, state: 'UT', name: county, publisher: `${name} County and Utah UGRC`, dataset: 'land information records', method: 'state', source: 'ut-lir', title: 'State records', as_of: asOf, stale_after_days: STALE_AFTER_DAYS, extra_zips: zips.get(fips) || [], records,
    };
  }
}

module.exports = { build };
