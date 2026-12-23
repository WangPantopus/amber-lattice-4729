'use strict';
// Dallas County, Texas: the Dallas Central Appraisal District's certified data files, a free download of comma-delimited
// tables with field documents inside. Terms: its read-me disclaims accuracy and states no license; the founder asks in
// writing before this county goes live. Owner names, owner addresses, phone numbers and applicant names are in the file
// and never asked for here. Accounts marked EXCLUDE_OWNER (protected people, Texas Tax Code 25.025) become restricted
// records with no facts. Sale prices aren't public in Texas.

const path = require('node:path');
const { parts, zip5 } = require('../../../backend/services/propertyRecords/addressKey');
const { download, zipDates, zipTable } = require('../lib/tables.cjs');
const { number, positive, put, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { fillDallasLots } = require('../lib/dallas-lots.cjs');
const { log } = require('../lib/log.cjs');

const FIPS = '48113';
const COUNTY = 'Dallas County';
const zipUrl = (year) => `https://www.dallascad.org/ViewPDFs.aspx?type=3&id=%5C%5CDCAD.ORG%5CWEB%5CWEBDATA%5CWEBFORMS%5CDATA%20PRODUCTS%5CDCAD${year}_CURRENT.ZIP`;

// The state's property categories, as the district's land table words them.
const USES = {
  A11: ['property', 'house'], A12: ['property', 'townhouse'], A13: ['unit', 'condo'], A20: ['property', 'mobile_home'], M31: ['property', 'mobile_home'],
  B11: ['building', 'apartment'], B12: ['building', 'multi_unit'],
  C11: ['parcel', null], C12: ['parcel', null], C13: ['parcel', null], C14: ['parcel', null], D10: ['parcel', null],
};
const STORIES = { 'ONE STORY': 1, 'ONE AND ONE HALF STORIES': 1.5, 'TWO STORIES': 2, 'TWO AND ONE HALF STORIES': 2.5, 'THREE STORIES': 3 };
const GARAGES = { 'ATTACHED GARAGE': 'Attached', 'DETACHED GARAGE': 'Detached', 'BUILT-IN GARAGE': 'Built-in' };
const CARPORTS = new Set(['ATTACHED CARPORT', 'DETACHED CARPORT']);
const STRUCTURES = new Set(['STORAGE BUILDING', 'OUTDOOR LIVING AREA', 'DETACHED QUARTERS', 'DECK', 'ROOM ADDITION', 'CABANA', 'GREENHOUSE', 'BARN']);

async function build({ work, today = new Date() }) {
  const dir = path.join(work, 'tx-dallas');
  // Certification is in July: until then the last certified year is the one before.
  const year = today.getMonth() >= 7 ? today.getFullYear() : today.getFullYear() - 1;
  const zip = path.join(dir, `DCAD${year}_CURRENT.zip`);
  download(zipUrl(year), zip, {}, { retries: 0 });
  const asOf = zipDates(zip).get('ACCOUNT_INFO.CSV');
  if (!asOf) throw new Error('The district\'s file no longer dates its account table');

  const records = new Map();
  const accounts = new Map();
  const ambiguousAccounts = new Set();
  const seenAccounts = new Set();
  const restrictedAccounts = new Set();
  const parcelAccounts = new Map();
  let noAddress = 0;
  for await (const row of zipTable(zip, 'ACCOUNT_INFO.CSV', ['ACCOUNT_NUM', 'DIVISION_CD', 'EXCLUDE_OWNER', 'STREET_NUM', 'STREET_HALF_NUM', 'FULL_STREET_NAME', 'BLDG_ID', 'UNIT_ID', 'PROPERTY_CITY', 'PROPERTY_ZIPCODE', 'LEGAL1', 'LEGAL2'])) {
    if (seenAccounts.has(row.ACCOUNT_NUM)) ambiguousAccounts.add(row.ACCOUNT_NUM);
    seenAccounts.add(row.ACCOUNT_NUM);
    if (row.EXCLUDE_OWNER === 'Y') restrictedAccounts.add(row.ACCOUNT_NUM);
    if (!['RES', 'COM'].includes(row.DIVISION_CD)) continue;
    const address = parts({ number: row.STREET_NUM, numberSuffix: row.STREET_HALF_NUM, name: row.FULL_STREET_NAME, unit: row.UNIT_ID, building: row.BLDG_ID });
    if (!address) {
      noAddress += 1;
      continue;
    }
    const legal = [row.LEGAL1, row.LEGAL2].map(word).filter(Boolean).join(' ').slice(0, 300);
    accounts.set(row.ACCOUNT_NUM, {
      address: { ...address, city: String(row.PROPERTY_CITY || '').trim().toUpperCase(), zip: zip5(row.PROPERTY_ZIPCODE) },
      line: [row.STREET_NUM, row.STREET_HALF_NUM, row.FULL_STREET_NAME, row.BLDG_ID && `BLDG ${row.BLDG_ID}`, row.UNIT_ID && `#${row.UNIT_ID}`].filter(Boolean).join(' '),
      legal,
    });
  }
  seenAccounts.clear();
  log(`accounts with an address: ${accounts.size}, without: ${noAddress}`);

  for await (const row of zipTable(zip, 'ACCOUNT_APPRL_YEAR.CSV', ['ACCOUNT_NUM', 'APPRAISAL_YR', 'GIS_PARCEL_ID', 'IMPR_VAL', 'LAND_VAL', 'TOT_VAL', 'PREV_MKT_VAL', 'CITY_JURIS_DESC', 'ISD_JURIS_DESC', 'COUNTY_TAXABLE_VAL', 'SPTD_CODE'])) {
    // Count every claim, including suppressed, non-residential and unaddressed accounts.
    if (row.GIS_PARCEL_ID) parcelAccounts.set(row.GIS_PARCEL_ID, parcelAccounts.has(row.GIS_PARCEL_ID) ? null : row.ACCOUNT_NUM);
    if (records.has(row.ACCOUNT_NUM)) ambiguousAccounts.add(row.ACCOUNT_NUM);
    const account = accounts.get(row.ACCOUNT_NUM);
    if (!account) continue;
    const [kind, homeType] = USES[row.SPTD_CODE] || ['other', null];
    if (restrictedAccounts.has(row.ACCOUNT_NUM)) {
      records.set(row.ACCOUNT_NUM, { id: `pp:${kind}:${FIPS}:${row.ACCOUNT_NUM}`, kind, address: account.address, facts: {}, restricted: true });
      continue;
    }
    const facts = { parcel_number: row.ACCOUNT_NUM, county: COUNTY, fips: FIPS, address_on_record: account.line };
    put(facts, 'legal_description', account.legal);
    put(facts, 'county_use_code', word(row.SPTD_CODE));
    put(facts, 'municipality', word(row.CITY_JURIS_DESC));
    put(facts, 'school_district', word(row.ISD_JURIS_DESC));
    put(facts, 'value_year', positive(row.APPRAISAL_YR));
    put(facts, 'market_value', positive(row.TOT_VAL));
    put(facts, 'market_building_value', positive(row.IMPR_VAL));
    put(facts, 'market_land_value', positive(row.LAND_VAL));
    put(facts, 'taxable_value', positive(row.COUNTY_TAXABLE_VAL));
    if (positive(row.PREV_MKT_VAL) && positive(row.APPRAISAL_YR)) facts.value_history = [[positive(row.APPRAISAL_YR) - 1, positive(row.PREV_MKT_VAL)]];
    facts.exemptions = [];
    records.set(row.ACCOUNT_NUM, { id: `pp:${kind}:${FIPS}:${row.ACCOUNT_NUM}`, kind, home_type: homeType, address: account.address, facts });
  }

  accounts.clear();
  const usable = (id) => {
    const record = records.get(id);
    return record && !record.restricted ? record : null;
  };
  const seenMain = new Set();
  for await (const row of zipTable(zip, 'RES_DETAIL.CSV', ['ACCOUNT_NUM', 'YR_BUILT', 'EFF_YR_BUILT', 'CDU_RATING_DESC', 'TOT_MAIN_SF', 'TOT_LIVING_AREA_SF', 'PCT_COMPLETE', 'NUM_STORIES_DESC', 'CONSTR_FRAM_TYP_DESC', 'FOUNDATION_TYP_DESC', 'HEATING_TYP_DESC', 'AC_TYP_DESC', 'EXT_WALL_DESC', 'ROOF_TYP_DESC', 'ROOF_MAT_DESC', 'NUM_FIREPLACES', 'NUM_FULL_BATHS', 'NUM_HALF_BATHS', 'NUM_BEDROOMS', 'POOL_IND', 'NUM_UNITS'])) {
    const record = usable(row.ACCOUNT_NUM);
    // A few accounts list a second building: the first is the main one.
    if (!record) continue;
    // A single-family classification can still describe multiple dwellings on one parcel.
    if (number(row.NUM_UNITS) > 1) ambiguousAccounts.add(row.ACCOUNT_NUM);
    if (seenMain.has(row.ACCOUNT_NUM)) {
      ambiguousAccounts.add(row.ACCOUNT_NUM);
      continue;
    }
    seenMain.add(row.ACCOUNT_NUM);
    const { facts } = record;
    // Bedrooms in a building with a value, or rural land's living area: a home, of a kind the category doesn't say.
    if ((record.kind === 'other' || record.kind === 'parcel') && facts.market_building_value && (positive(row.NUM_BEDROOMS) || (facts.county_use_code === 'E11' && positive(row.TOT_LIVING_AREA_SF)))) {
      const kind = record.address.unit ? 'unit' : 'property';
      Object.assign(record, { id: record.id.replace(/^pp:(other|parcel):/, `pp:${kind}:`), kind });
    }
    put(facts, 'year_built', positive(row.YR_BUILT));
    put(facts, 'effective_year_built', positive(row.EFF_YR_BUILT));
    // One of the district's ratings is a note to its own appraisers.
    if (row.CDU_RATING_DESC !== 'MANUALLY ENTER DEPRECIATION') put(facts, 'condition', word(row.CDU_RATING_DESC));
    put(facts, 'ground_floor_sqft', positive(row.TOT_MAIN_SF));
    put(facts, 'living_sqft', positive(row.TOT_LIVING_AREA_SF));
    const percent = positive(row.PCT_COMPLETE);
    if (percent && percent < 100) facts.percent_complete = percent;
    put(facts, 'stories', STORIES[String(row.NUM_STORIES_DESC).trim()] ?? null);
    put(facts, 'frame', word(row.CONSTR_FRAM_TYP_DESC));
    put(facts, 'foundation', word(row.FOUNDATION_TYP_DESC));
    put(facts, 'heating', word(row.HEATING_TYP_DESC));
    put(facts, 'cooling', word(row.AC_TYP_DESC));
    put(facts, 'exterior_walls', word(row.EXT_WALL_DESC));
    put(facts, 'roof_shape', word(row.ROOF_TYP_DESC));
    put(facts, 'roof_cover', word(row.ROOF_MAT_DESC));
    put(facts, 'fireplaces', positive(row.NUM_FIREPLACES));
    put(facts, 'bedrooms', positive(row.NUM_BEDROOMS));
    const full = positive(row.NUM_FULL_BATHS);
    const half = positive(row.NUM_HALF_BATHS);
    put(facts, 'full_baths', full);
    put(facts, 'half_baths', half);
    // A stated zero half-bath count completes a total. An absent or invalid component does not.
    const fullCount = number(row.NUM_FULL_BATHS);
    const halfCount = number(row.NUM_HALF_BATHS);
    if ([fullCount, halfCount].every((count) => Number.isInteger(count) && count >= 0)) {
      put(facts, 'bathrooms', positive(fullCount + 0.5 * halfCount));
    }
    if (row.POOL_IND === 'Y') facts.pool = 'Yes';
    if (record.kind === 'building') put(facts, 'units', positive(row.NUM_UNITS));
  }

  seenMain.clear();
  for await (const row of zipTable(zip, 'COM_DETAIL.CSV', ['ACCOUNT_NUM', 'YEAR_BUILT', 'GROSS_BLDG_AREA', 'NUM_STORIES', 'NUM_UNITS', 'HEATING_TYP_DESC', 'AC_TYP_DESC', 'FOUNDATION_TYP_DESC', 'CONSTR_TYP_DESC'])) {
    const record = usable(row.ACCOUNT_NUM);
    if (!record) continue;
    const { facts } = record;
    if (!facts.year_built) put(facts, 'year_built', positive(row.YEAR_BUILT));
    if (!facts.gross_sqft) put(facts, 'gross_sqft', positive(row.GROSS_BLDG_AREA));
    if (!facts.stories) put(facts, 'stories', positive(row.NUM_STORIES));
    if (!facts.units) put(facts, 'units', positive(row.NUM_UNITS));
    if (!facts.heating) put(facts, 'heating', word(row.HEATING_TYP_DESC));
    if (!facts.cooling) put(facts, 'cooling', word(row.AC_TYP_DESC));
    if (!facts.foundation) put(facts, 'foundation', word(row.FOUNDATION_TYP_DESC));
    if (!facts.frame) put(facts, 'frame', word(row.CONSTR_TYP_DESC));
  }

  const garages = new Map();
  const structures = new Map();
  for await (const row of zipTable(zip, 'RES_ADDL.CSV', ['ACCOUNT_NUM', 'IMPR_TYP_DESC', 'AREA_SIZE'])) {
    const record = usable(row.ACCOUNT_NUM);
    if (!record) continue;
    const type = String(row.IMPR_TYP_DESC).trim();
    const area = positive(row.AREA_SIZE);
    if (GARAGES[type]) {
      (garages.get(row.ACCOUNT_NUM) || garages.set(row.ACCOUNT_NUM, new Set()).get(row.ACCOUNT_NUM)).add(GARAGES[type]);
      if (area) record.facts.garage_sqft = (record.facts.garage_sqft || 0) + area;
    } else if (CARPORTS.has(type) && area) record.facts.carport_sqft = (record.facts.carport_sqft || 0) + area;
    else if (STRUCTURES.has(type)) (structures.get(row.ACCOUNT_NUM) || structures.set(row.ACCOUNT_NUM, new Set()).get(row.ACCOUNT_NUM)).add(type);
  }
  for (const [id, kinds] of garages) records.get(id).facts.garage = [...kinds].sort().join(', ');
  for (const [id, kinds] of structures) records.get(id).facts.other_structures = [...kinds].sort().join(', ');

  // A flat-priced land row often leaves its unit "UNASSIGNED" while AREA_SIZE holds a number. The field documents don't say what that
  // number measures, so it counts as square feet only where it agrees within 10% with the same row's FRONT_DIM x DEPTH_DIM, the
  // district's own cross-check, and only for an account with no land row whose unit is stated. Front x depth alone never counts.
  const checked = new Map();
  for await (const row of zipTable(zip, 'LAND.CSV', ['ACCOUNT_NUM', 'SPTD_DESC', 'ZONING', 'AREA_SIZE', 'AREA_UOM_DESC', 'FRONT_DIM', 'DEPTH_DIM'])) {
    const record = usable(row.ACCOUNT_NUM);
    if (!record) continue;
    const { facts } = record;
    if (!facts.land_use) put(facts, 'land_use', word(row.SPTD_DESC)?.replace(/^SFR - /, 'SINGLE FAMILY: ').replace(/^MFR - /, 'MULTI-FAMILY: '));
    if (!facts.zoning) put(facts, 'zoning', word(row.ZONING));
    const area = positive(row.AREA_SIZE);
    const unit = String(row.AREA_UOM_DESC).trim();
    if (area && unit === 'SQUARE FEET') facts.lot_sqft = (facts.lot_sqft || 0) + area;
    if (area && unit === 'ACRE') facts.lot_acres = (facts.lot_acres || 0) + area;
    const sides = (positive(row.FRONT_DIM) || 0) * (positive(row.DEPTH_DIM) || 0);
    if (area && unit === 'UNASSIGNED' && sides && Math.abs(area / sides - 1) <= 0.1) checked.set(record, (checked.get(record) || 0) + area);
  }
  let checkedLots = 0;
  for (const [{ facts }, area] of checked) {
    if (facts.lot_sqft || facts.lot_acres) continue;
    facts.lot_sqft = area;
    checkedLots += 1;
  }
  log(`${checkedLots} lots from flat-priced land rows that agree with their front and depth`);

  for await (const row of zipTable(zip, 'ACCT_EXEMPT_VALUE.CSV', ['ACCOUNT_NUM', 'EXEMPTION'])) {
    const record = usable(row.ACCOUNT_NUM);
    const label = word(row.EXEMPTION);
    if (record && label && !record.facts.exemptions.includes(label)) record.facts.exemptions.push(label);
  }

  const mapLabel = `Measured from Dallas Central Appraisal District’s ${year} certified parcel map`;
  const output = [...records.values()];
  output.push(...condoBuildings(output, { fips: FIPS, county: COUNTY }));
  await fillDallasLots(dir, year, parcelAccounts, records, ambiguousAccounts, output);

  return [{
    fips: FIPS, state: 'TX', name: COUNTY, publisher: 'Dallas Central Appraisal District', dataset: 'certified data files', method: 'county', source: 'tx-dallas',
    require_mapped_lot_label: true,
    held_from: { mapped_lots: { lot_sqft: mapLabel, lot_acres: mapLabel } },
    title: 'Appraisal district records', as_of: asOf, stale_after_days: 540, records: output,
  }];
}

module.exports = { build };
