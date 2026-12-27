'use strict';
// Clark County, Washington: the Assessor's weekly open-data file (PACS_OpenData.zip) for the facts, and the county's
// two public map layers for what the file doesn't say: "Taxlots for Public Use" (each account's address, with its unit
// and building) and "Situs Addresses" (every address and apartment on a parcel, which is the only list of a rental
// building's units). Terms: open data, with the county's disclaimer. Owner names aren't in the file; its mailing
// addresses are never asked for here, so they stay in the zip.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parse, parts, zip5, unitKey } = require('../../../backend/services/propertyRecords/addressKey');
const { resolve } = require('../../../backend/services/propertyRecords/identity');
const { download, zipTable, cachedLayer } = require('../lib/tables.cjs');
const { lotNumber } = require('../lib/legal.cjs');
const { hold } = require('../lib/held.cjs');
const { historyLine, recordedHistory, isPersonRecord } = require('../lib/sales.cjs');
const { log } = require('../lib/log.cjs');

const FIPS = '53011';
const ZIP_URL = 'https://gis.clark.wa.gov/openDataHub/PacsData/PACS_OpenData.zip';
const TAXLOTS_URL = 'https://services2.arcgis.com/ylxwjFBdCPBzP16d/arcgis/rest/services/TaxlotsforPublicUse/FeatureServer/0';
const SITUS_URL = 'https://services2.arcgis.com/ylxwjFBdCPBzP16d/arcgis/rest/services/SitusAddress/FeatureServer/0';
// Building permits for every city in the county, and remodeling, mechanical, plumbing and the like for unincorporated Clark
// County and the City of Vancouver, updated weekly (metadata 1004). Terms: the county's disclaimer, no license and no limit
// on use (cost-and-rights.md). Its `name` column is the applicant's name and is never asked for.
const PERMITS_URL = 'https://gis.clark.wa.gov/arcgisfed2/rest/services/MapCatalog/Permitting/MapServer/4';
const TABLE = { delimiter: '|', quoted: false };
const VALUE_YEARS_KEPT = 5;

// The Assessor's property use codes (PT1): what each record is. Anything not listed is land or a business.
const HOME_USES = new Map([
  ...[10, 11, 13, 14, 15, 19, 31, 88, 92, 511, 513, 514, 518].map((code) => [code, ['property', 'house']]),
  [12, ['property', 'townhouse']],
  ...[16, 70, 71, 75, 78, 79, 516].map((code) => [code, ['property', 'mobile_home']]),
  ...[17, 517].map((code) => [code, ['unit', 'condo']]),
  ...[21, 22, 32, 33, 35, 38, 39].map((code) => [code, ['building', 'multi_unit']]),
  ...[23, 24, 25, 26, 27, 28, 29, 37, 80, 81, 83].map((code) => [code, ['building', 'apartment']]),
  [72, ['building', 'other']],
]);
const VACANT_USES = new Set([989, 991, 992, 993, 994, 995, 996, 997, 998, 999]);
// The same codes in plain words, from the county's own descriptions. A hardship home reads as a mobile home: that word can
// say something about a person's health.
const USE_WORDS = new Map([
  ...[10, 11, 13, 14, 15, 19, 511, 513, 514, 518].map((code) => [code, 'Single family residence']),
  [31, 'Single family residence with an auxiliary unit'],
  [88, 'Adult family home or group home'],
  [92, 'Vacation cabin'],
  [12, 'Townhouse'],
  ...[16, 516].map((code) => [code, 'Manufactured or mobile home, with its land']),
  ...[71, 75].map((code) => [code, 'Manufactured or mobile home']),
  [70, 'Mobile home or houseboat'],
  [78, 'Mobile home in a condominium park'],
  [79, 'Mobile home converted to a conventional home'],
  ...[17, 517].map((code) => [code, 'Condominium']),
  ...[21, 32].map((code) => [code, 'Duplex']),
  [22, 'Triplex or fourplex'],
  [33, 'Three or four units'],
  [35, 'Five or more units'],
  ...[38, 39].map((code) => [code, 'Mixed multi-family']),
  ...[23, 24, 25, 26, 27, 28, 29].map((code) => [code, 'Apartment building']),
  ...[37, 83].map((code) => [code, 'Boarding house']),
  [80, 'Group living quarters'],
  [81, 'Retirement or assisted living residence'],
  [72, 'Mobile home park'],
]);

const number = (text) => {
  const value = Number(text);
  return text !== '' && text != null && Number.isFinite(value) ? value : null;
};
const positive = (text) => {
  const value = number(text);
  return value !== null && value > 0 ? value : null;
};
/** Sets a fact only when it says something. */
function put(facts, name, value) {
  if (value === null || value === undefined || value === '') return;
  facts[name] = value;
}
const dateOnly = (text) => (/^\d{4}-\d{2}-\d{2}/.test(text || '') ? text.slice(0, 10) : null);

/** "COMPOSITION, SHINGLE" stays the county's own word, read as a sentence by the projector; empty and "NONE" say nothing. */
function word(text) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return !value || /^(NONE|NULL|UNKNOWN|N\/A)$/i.test(value) ? null : value;
}

const IMPROVEMENT_ATTRIBUTES = new Map([
  ['Exterior Wall', 'exterior_walls'],
  ['Roof Covering', 'roof_cover'],
  ['HEAT TYPE', 'heating'],
  ['A/C', 'cooling'],
  ['Foundation', 'foundation'],
  ['Flooring', 'flooring'],
  ['POOL TYPE', 'pool'],
]);

// The county's codes in plain words. Only what its own documentation or lookup page confirms: a code not listed here
// is left out of the release and counted (unmappedCodes), never guessed.
const CODE_WORDS = {
  exterior_walls: { VINYL: 'Vinyl', LOG: 'Log' },
  roof_cover: { METAL: 'Metal', ROLL: 'Rolled' },
  heating: {},
  cooling: { Y: 'Yes', N: 'No' },
  foundation: { CONC: 'Concrete' },
  flooring: { CONC: 'Concrete' },
  pool: { CONCRETE: 'Concrete', FIBERGLASS: 'Fiberglass', 'PLACSTIC LINED': 'Plastic lined' },
};

const GARAGE_WORDS = new Map([
  ['ATTACHED GARAGE', 'Attached'], ['BUILT-IN GARAGE', 'Built-in'], ['DETACHED GARAGE', 'Detached'],
  ['BASEMENT GARAGE', 'Basement'], ['MH ATTACHED GARAGE', 'Attached'],
]);
const BASEMENT_FINISHED = new Set(['FINISHED BASEMENT', 'DAY FINISHED BASEMENT']);
const BASEMENT_ALL = new Set(['FINISHED BASEMENT', 'DAY FINISHED BASEMENT', 'UNFINISHED BASEMENT', 'DAY UNFINISHED BASEMENT']);
const STORY_LINES = new Map([['MAIN', 1], ['SECOND', 2], ['THIRD', 3]]);
// The county's reasons a priced line in its sales table isn't this home changing hands at that price. Last sale skips them
// and keeps the sale before. Its other reasons (estate, family, new construction and so on) are still real sales.
const NOT_A_SALE = new Set(['EASEMENT', '$1000 SALE OR LESS', 'QUIT CLAIM DEED', 'PARTIAL INTEREST', 'SEGREGATION', 'GIFT', 'CORPORATE TRANSFER', 'TIMBER']);
// The sales table starts here, so only the map layer can say an older sale.
const SALES_TABLE_STARTS = '2016-01-01';
// Recorded history (facts.js): the Assessor's reasons are Washington's ratio-study transaction types (WAC 458-53-080), so a
// line takes the state's words for its own reason. Reasons that only say why a sale left the study (other, exempt, ratio, a
// sale of $1,000 or less) don't say what the line is: a sale is then just a sale, and any other line is left out and counted.
// A deed type code never stands in for a line's reason, since what most lines of a type carry isn't what this one did; and
// the county publishes no names for its deed type codes (its own property pages show the bare code), so none is shown.
const REASON_WORDS = new Map([
  ['QUIT CLAIM DEED', 'Quit claim deed'], ['GIFT', 'Gift deed'], ['CORRECTION DEED', 'Correction deed'],
  ['SEGREGATION', 'Segregation'], ['EASEMENT', 'Easement or right of way'], ['PARTIAL INTEREST', 'Partial interest'],
  ['TIMBER', 'Timber or forest land'], ['CORPORATE TRANSFER', 'Transfer within a corporation'], ['ESTATE SALE', 'Estate sale'],
  ['FAMILY SALE', 'Family sale'], ['NEW CONSTRUCTION', 'New construction'], ['SHERIFF', 'Sheriff\u2019s sale'],
  ['DEFAULT', 'Default'], ['FORCED SALES', 'Forced sale'], ['FULFILLMENT', 'Fulfillment of contract'], ['OPEN SPACE', 'Open space'],
  ['TAX DEED', 'Tax deed'], ['PLOTTAGE', 'Plottage'], ['NEW PLAT', 'New plat'], ['TRADE', 'Trade'], ['LEASE', 'Lease'],
  ['S.A.C. OR P.A.C.', 'Assignment of contract'],
]);
const PARKING_WORDS = new Map([
  ['ATTACHED GARAGE', 'Attached garage'], ['BUILT-IN GARAGE', 'Built-in garage'], ['DETACHED GARAGE', 'Detached garage'],
  ['BASEMENT GARAGE', 'Basement garage'], ['MH ATTACHED GARAGE', 'Attached garage'], ['CARPORT', 'Carport'], ['MH CARPORT', 'Carport'],
]);
// What a building's gross area adds up: its floors, its basements and a garage that's part of it.
const GROSS_LINES = new Set(['MAIN', 'SECOND', 'THIRD', 'MOBILE HOME', ...BASEMENT_ALL, 'ATTACHED GARAGE', 'BUILT-IN GARAGE', 'BASEMENT GARAGE', 'MH ATTACHED GARAGE']);
const STRUCTURES = new Set(['GENERAL PURPOSE BUILDING', 'SHED', 'LEANTO', 'PORCH', 'DECK', 'POLE COVER', 'BARN', 'SUN ROOM', 'PATIO COVER', 'PATIO', 'MACHSHED', 'STABLE', 'ARENA', 'LOAFSHED']);

/**
 * Ground floor, second floor and gross area from the one building an account lives in. Returns which improvement that is,
 * by account. An account with several dwellings gets none of these: no one building's figures say what the home is, and a
 * sum across them isn't a building. A condo's lines are its unit's, and a gross area reads as a whole building's
 * (facts.js), so a unit gets its floors and no gross area; a complex of several buildings gets none either.
 */
function addBuildingAreas(records, buildings) {
  const dwellings = new Map();
  for (const [id, lines] of buildings) {
    const homes = [...lines].filter(([, areas]) => areas.has('MAIN') || areas.has('MOBILE HOME'));
    if (homes.length !== 1) continue;
    const [improvement, areas] = homes[0];
    dwellings.set(id, improvement);
    const record = records.get(id);
    const { facts } = record;
    put(facts, 'ground_floor_sqft', Math.round(areas.get('MAIN') || areas.get('MOBILE HOME')));
    if (areas.has('SECOND')) facts.second_floor_sqft = Math.round(areas.get('SECOND'));
    if (record.kind === 'unit' || (record.kind === 'building' && (facts.buildings_on_parcel || 1) > 1)) continue;
    facts.gross_sqft = Math.round([...areas.values()].reduce((sum, area) => sum + area, 0));
  }
  return dwellings;
}

/** Where the Assessor's own text says an account is: this file's street columns, and the unit that follows them in its address line. */
function assessorAddress(row) {
  if (!row.Situs_PACS) return null;
  const head = row.Situs_PACS.split(',')[0].replace(/\s+/g, ' ').trim();
  const street = [row.SitusNum, row.SitusStPre, row.SitusSt, row.SitusSuf].filter(Boolean).join(' ');
  let unit = head.startsWith(street) ? head.slice(street.length).trim() : '';
  if (row.SitusCity && unit.endsWith(row.SitusCity)) unit = unit.slice(0, -row.SitusCity.length).trim();
  const address = parse(street, unit);
  return address && { ...address, city: String(row.SitusCity || '').trim().toUpperCase(), zip: zip5(row.SitusZip) };
}

/** Where the Assessor's own text says an account is: this file's street columns, and the unit that follows them in its address line. */
function assessorAddress(row) {
  if (!row.Situs_PACS) return null;
  const head = row.Situs_PACS.split(',')[0].replace(/\s+/g, ' ').trim();
  const street = [row.SitusNum, row.SitusStPre, row.SitusSt, row.SitusSuf].filter(Boolean).join(' ');
  let unit = head.startsWith(street) ? head.slice(street.length).trim() : '';
  if (row.SitusCity && unit.endsWith(row.SitusCity)) unit = unit.slice(0, -row.SitusCity.length).trim();
  const address = parse(street, unit);
  return address && { ...address, city: String(row.SitusCity || '').trim().toUpperCase(), zip: zip5(row.SitusZip) };
}

async function readFacts(zip, records, today) {
  const unmappedCodes = {};
  // Where the county describes a building (its living area) and writes 0 fireplaces or half baths, that 0 is its answer:
  // "None" on Property details, held off screens with the derived rows (lib/derive.cjs, WP19), never in the facts, so
  // every other screen reads them as before. Only where no building of the account counts any.
  const zeros = new Map();
  for await (const row of zipTable(zip, 'PropBldgSumInfoVw.txt', ['prop_id', 'BldgStyle', 'YrBlt', 'LivingArea', 'Condition', 'Class', 'Bedrooms', 'FullBaths', 'HalfBaths', 'ThrQtrsBaths', 'Fireplaces'], TABLE)) {
    const record = records.get(row.prop_id);
    if (!record) continue;
    const { facts } = record;
    put(facts, 'style', word(row.BldgStyle));
    put(facts, 'year_built', positive(row.YrBlt));
    put(facts, 'living_sqft', positive(row.LivingArea));
    put(facts, 'condition', word(row.Condition));
    put(facts, 'quality', word(row.Class));
    put(facts, 'bedrooms', positive(row.Bedrooms));
    const full = positive(row.FullBaths);
    const half = positive(row.HalfBaths);
    const threeQuarter = positive(row.ThrQtrsBaths);
    put(facts, 'full_baths', full);
    put(facts, 'half_baths', half);
    put(facts, 'three_quarter_baths', threeQuarter);
    if (full || half || threeQuarter) facts.bathrooms = (full || 0) + 0.75 * (threeQuarter || 0) + 0.5 * (half || 0);
    put(facts, 'fireplaces', positive(row.Fireplaces));
    if (positive(row.LivingArea)) {
      for (const [fact, column] of [['fireplaces', 'Fireplaces'], ['half_baths', 'HalfBaths']]) {
        if (number(row[column]) === 0) (zeros.get(record) || zeros.set(record, new Set()).get(record)).add(fact);
      }
    }
  }
  for (const [record, said] of zeros) {
    for (const fact of said) {
      if (record.facts[fact] !== undefined) continue;
      record.held = record.held || {};
      record.held.derived_rows = { ...record.held.derived_rows, [fact]: 0 };
    }
  }

  for await (const row of zipTable(zip, 'PropImpDetailAttrVw.txt', ['prop_id', 'ImpAttr', 'ImpAttrVal'], TABLE)) {
    const name = IMPROVEMENT_ATTRIBUTES.get(row.ImpAttr);
    const record = name && records.get(row.prop_id);
    if (!record) continue;
    const code = word(row.ImpAttrVal);
    const value = code && CODE_WORDS[name][code.toUpperCase()];
    if (code && !value) unmappedCodes[`${name}:${code}`] = (unmappedCodes[`${name}:${code}`] || 0) + 1;
    // A home can list several; the first says what the main building is.
    if (value && !record.facts[name]) record.facts[name] = value;
  }

  const garages = new Map();
  const parking = new Map();
  const structures = new Map();
  // Each improvement is a building, and its lines add up to that building only.
  const buildings = new Map();
  for await (const row of zipTable(zip, 'PropImpDetailVw.txt', ['prop_id', 'ImpID', 'ImpDetTypeDesc', 'ImpDetSqFt', 'ImpDetStories'], TABLE)) {
    const record = records.get(row.prop_id);
    if (!record) continue;
    const { facts } = record;
    const type = row.ImpDetTypeDesc;
    const area = positive(row.ImpDetSqFt);
    if (STORY_LINES.has(type)) facts.stories = Math.max(facts.stories || 0, STORY_LINES.get(type));
    if (type === 'MAIN' && positive(row.ImpDetStories)) facts.stories = Math.max(facts.stories || 0, positive(row.ImpDetStories));
    if (GARAGE_WORDS.has(type)) {
      if (!garages.has(row.prop_id)) garages.set(row.prop_id, new Set());
      garages.get(row.prop_id).add(GARAGE_WORDS.get(type));
      if (area) facts.garage_sqft = (facts.garage_sqft || 0) + area;
    }
    if (PARKING_WORDS.has(type)) {
      if (!parking.has(row.prop_id)) parking.set(row.prop_id, new Set());
      parking.get(row.prop_id).add(PARKING_WORDS.get(type));
    }
    if (GROSS_LINES.has(type) && area) {
      if (!buildings.has(row.prop_id)) buildings.set(row.prop_id, new Map());
      const lines = buildings.get(row.prop_id);
      if (!lines.has(row.ImpID)) lines.set(row.ImpID, new Map());
      lines.get(row.ImpID).set(type, (lines.get(row.ImpID).get(type) || 0) + area);
    }
    if (type === 'CARPORT' && area) facts.carport_sqft = (facts.carport_sqft || 0) + area;
    if (BASEMENT_ALL.has(type) && area) facts.basement_sqft = (facts.basement_sqft || 0) + area;
    if (BASEMENT_FINISHED.has(type) && area) facts.basement_finished_sqft = (facts.basement_finished_sqft || 0) + area;
    if (type === 'POOL' && !facts.pool) facts.pool = 'Yes';
    if (STRUCTURES.has(type)) {
      if (!structures.has(row.prop_id)) structures.set(row.prop_id, new Set());
      structures.get(row.prop_id).add(type);
    }
  }
  log(`codes with no plain word yet: ${Object.entries(unmappedCodes).map(([code, n]) => `${code} ${n}`).join(', ') || 'none'}`);
  for (const [id, kinds] of garages) records.get(id).facts.garage = [...kinds].sort().join(', ');
  for (const [id, kinds] of structures) records.get(id).facts.other_structures = [...kinds].sort().join(', ');
  for (const [id, words] of parking) records.get(id).facts.parking_type = [...words].sort().join(', ');
  const dwellings = addBuildingAreas(records, buildings);

  for await (const row of zipTable(zip, 'PropImprvVw.txt', ['prop_id', 'ImpID', 'CntyImprvType'], TABLE)) {
    if (dwellings.get(row.prop_id) === row.ImpID) put(records.get(row.prop_id).facts, 'property_subtype', word(row.CntyImprvType));
  }

  for await (const row of zipTable(zip, 'PropLandVw.txt', ['Prop_id', 'AssrAc', 'AssrSqFt', 'PT1Desc', 'DOR_Use_Code', 'Z1'], TABLE)) {
    const record = records.get(row.Prop_id);
    if (!record) continue;
    const { facts } = record;
    put(facts, 'lot_acres', positive(row.AssrAc));
    put(facts, 'lot_sqft', positive(row.AssrSqFt));
    put(facts, 'land_use', word(row.PT1Desc));
    put(facts, 'county_use_code', word(row.DOR_Use_Code));
    put(facts, 'zoning', word(row.Z1));
  }

  for await (const row of zipTable(zip, 'PropAbstractVw.txt', ['Prop_ID', 'Legal', 'TaxStatus', 'NbrhdName', 'Situs_PACS', 'SitusCity', 'SitusZip', 'SitusNum', 'SitusStPre', 'SitusSt', 'SitusSuf'], TABLE)) {
    const record = records.get(row.Prop_ID);
    if (!record) continue;
    record.ownText = assessorAddress(row);
    put(record.facts, 'legal_description', word(row.Legal)?.slice(0, 300));
    put(record.facts, 'lot_number', lotNumber(row.Legal));
    put(record.facts, 'neighborhood', word(row.NbrhdName));
    const status = word(row.TaxStatus);
    put(record.facts, 'tax_status', status);
    // "Regular" is the county saying no exemption applies; anything but its other words isn't an exemption.
    if (status) record.facts.exemptions = /EXEMPT/i.test(status) ? [status] : [];
  }

  for await (const row of zipTable(zip, 'subdiv.txt', ['prop_id', 'name'], TABLE)) {
    const record = records.get(row.prop_id);
    if (record) put(record.facts, 'subdivision', word(row.name));
  }

  for await (const row of zipTable(zip, 'PropTaxAreaMillage.txt', ['prop_id', 'AVYear', 'tax_area_number'], TABLE)) {
    const record = records.get(row.prop_id);
    if (record && (number(row.AVYear) || 0) >= (record.taxAreaYear || 0)) {
      record.taxAreaYear = number(row.AVYear);
      put(record.facts, 'tax_code_area', word(row.tax_area_number));
    }
  }

  const values = new Map();
  for await (const row of zipTable(zip, 'ValueMktTaxVw.txt', ['prop_id', 'Prop_val_yr', 'MarketVal', 'MktBldgVal', 'MktLandVal', 'TaxTotalValue'], TABLE)) {
    if (!records.has(row.prop_id)) continue;
    const year = number(row.Prop_val_yr);
    if (!year) continue;
    if (!values.has(row.prop_id)) values.set(row.prop_id, new Map());
    // The same year can repeat with a supplement number; the last line is the latest.
    values.get(row.prop_id).set(year, row);
  }
  for (const [id, years] of values) {
    const { facts } = records.get(id);
    const sorted = [...years.keys()].sort((a, b) => b - a);
    const latest = years.get(sorted[0]);
    put(facts, 'value_year', sorted[0]);
    put(facts, 'market_value', positive(latest.MarketVal));
    put(facts, 'market_building_value', positive(latest.MktBldgVal));
    put(facts, 'market_land_value', positive(latest.MktLandVal));
    put(facts, 'taxable_value', positive(latest.TaxTotalValue));
    const history = sorted.slice(1, VALUE_YEARS_KEPT).map((year) => [year, positive(years.get(year).MarketVal)]).filter(([, value]) => value);
    if (history.length) facts.value_history = history;
  }
  // When the county's new values reach this file, and whether they are new or last year's carried over. Its notices go out in June and
  // September, the file has "the latest certified values" (the county's page about it), and an owner can question a value with our
  // figures only once it is here (backend/services/appealPacket.js). The file of August 18, 2026 had the 2026 values; when they came
  // isn't known.
  let newest = 0;
  for (const years of values.values()) for (const year of years.keys()) newest = Math.max(newest, year);
  let both = 0;
  let carried = 0;
  for (const years of values.values()) {
    const [now, before] = [newest, newest - 1].map((year) => positive(years.get(year)?.MarketVal));
    if (!now || !before) continue;
    both += 1;
    if (now === before) carried += 1;
  }
  log(`${FIPS}: values for ${newest}: ${both} accounts have ${newest - 1}'s too, ${carried} of them the same`);

  const taxes = new Map();
  for await (const row of zipTable(zip, 'PropTaxesHistory.txt', ['prop_id', 'display_year', 'amount_billed'], TABLE)) {
    if (!records.has(row.prop_id)) continue;
    const year = number(row.display_year);
    const billed = positive(row.amount_billed);
    if (!year || !billed) continue;
    if (!taxes.has(row.prop_id)) taxes.set(row.prop_id, new Map());
    const years = taxes.get(row.prop_id);
    // A year's statements add up (first and second half, supplements).
    years.set(year, (years.get(year) || 0) + billed);
  }
  for (const [id, years] of taxes) {
    const { facts } = records.get(id);
    const sorted = [...years.keys()].sort((a, b) => b - a);
    // An account closed years ago has no current bill to show.
    if (sorted[0] < today.getFullYear() - 1) continue;
    facts.tax_year = sorted[0];
    facts.tax_amount = Math.round(years.get(sorted[0]) * 100) / 100;
    const history = sorted.slice(1, VALUE_YEARS_KEPT).map((year) => [year, Math.round(years.get(year) * 100) / 100]);
    if (history.length) facts.tax_history = history;
  }

  const sales = new Map();
  // Every line, for recorded history, and how many accounts each deed (change of owner) covers.
  const lines = new Map();
  const accounts = new Map();
  for await (const row of zipTable(zip, 'PropSalesInfoOnlyVw.txt', ['prop_id', 'chg_of_owner_id', 'SalePrice', 'SaleDate', 'deed_num', 'sl_ratio_desc', 'deed_type_cd', 'invalid_sale', 'SalesType'], TABLE)) {
    accounts.set(row.chg_of_owner_id, (accounts.get(row.chg_of_owner_id) || 0) + 1);
    if (!records.has(row.prop_id)) continue;
    const date = dateOnly(row.SaleDate);
    const sale = Boolean(positive(row.SalePrice)) && !NOT_A_SALE.has(row.sl_ratio_desc);
    if (!lines.has(row.prop_id)) lines.set(row.prop_id, []);
    lines.get(row.prop_id).push({ date, sale, row });
    if (!sale) continue;
    const held = sales.get(row.prop_id);
    if (date && (!held || date > held.date)) sales.set(row.prop_id, { date, row });
  }
  const leftOut = {};
  let withHistory = 0;
  for (const [id, list] of lines) {
    const history = recordedHistory(list.map(({ date, sale, row }) => {
      const type = String(row.deed_type_cd || '').trim();
      // A record of a person, not of the home, never shows (lib/sales.cjs isPersonRecord); none of the state's reasons is one.
      const said = isPersonRecord(row.sl_ratio_desc) ? null : REASON_WORDS.get(row.sl_ratio_desc) || null;
      const line = historyLine({ date, sale, word: said, price: positive(row.SalePrice), document: word(row.deed_num), parcels: accounts.get(row.chg_of_owner_id) });
      if (!line) leftOut[type || '-'] = (leftOut[type || '-'] || 0) + 1;
      return line;
    }), { since: SALES_TABLE_STARTS.slice(0, 4) });
    if (!history) continue;
    // Read since the county went live: held off its screens until its new_columns switch is on (lib/held.cjs).
    hold(records.get(id), 'recorded_history', history);
    withHistory += 1;
  }
  log(`${FIPS}: recorded history for ${withHistory} accounts; lines with no word for what they are, left out, by deed type: ${Object.entries(leftOut).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([type, n]) => `${type} ${n}`).join(', ') || 'none'}`);
  let marketSales = 0;
  for (const [id, { date, row }] of sales) {
    const { facts } = records.get(id);
    facts.sale_date = date;
    facts.sale_price = positive(row.SalePrice);
    put(facts, 'sale_document', word(row.deed_num));
    // The county's own mark on a sale it doesn't take as market value: estate and family sales, new houses, and many it gives
    // no reason for ("OTHER"). For its January 1, 2026 values the Assessor used 84% of the unmarked house sales of 2025 and 7%
    // of the rest. A few say it in the sale's type only. A deed for several accounts isn't this home's price.
    if (row.invalid_sale !== '1' && row.SalesType !== 'INVALID' && accounts.get(row.chg_of_owner_id) === 1) {
      facts.sale_market = true;
      marketSales += 1;
    }
  }
  log(`${FIPS}: ${sales.size} accounts with a last sale; ${marketSales} not marked as other than market value, of that account alone`);
  for (const record of records.values()) {
    if (record.layerSale && !record.facts.sale_price && record.layerSale.date < SALES_TABLE_STARTS) {
      record.facts.sale_price = record.layerSale.price;
      record.facts.sale_date = record.layerSale.date;
    }
  }
}

// Permits: a description the layer's rows carry this many times or more is one of the county's fixed words (its older
// system's "Mechanical Permit", "Residential Addition/Alteration"). A row takes its own fixed word, or its code's commonest;
// the newer system's rows carry the applicant's own free text, which is never shown. A business license review isn't the home's.
const PERMIT_WORD_ROWS = 500;
const PERMIT_CODES_LEFT_OUT = new Set(['BLR']);
const PERMIT_NOT_ISSUED = /^(DEN|RVK)$|DENIED|VOID|WITHDR|REVOK|CANCEL/i;
// Work the county records as finished: only these date a system.
const PERMIT_DONE = new Set(['FNL', 'COMP', 'Closed', 'Closed - Approved']);
// The systems Place's Home systems keeps (services/homeSystemsService.js), from the permit's own words.
const PERMIT_SYSTEMS = [
  // A whole roof only: a reroof, never a patio's or a shed's roof.
  ['roof', 'Roof', (text, work) => work === 'REROOF' || /\bRE-?ROOF|ROOF REPLACE|REPLACE (THE )?ROOF|NEW ROOF\b|TEAR ?OFF/.test(text)],
  ['water_heater', 'Water heater', (text) => /WATER HEATER/.test(text)],
  ['hvac', 'Heating or cooling', (text) => /FURNACE|HEAT PUMP|AIR HANDLER|DUCTLESS|AIR CONDITION/.test(text)],
  ['electrical_panel', 'Electrical panel', (text) => /ELECTRICAL PANEL|\bPANEL (CHANGE|UPGRADE|REPLACE)|SERVICE (CHANGE|UPGRADE)/.test(text)],
];
const PERMITS_KEPT = 30;
const PERMITS_FROM = 'Clark County\u2019s and the City of Vancouver\u2019s permit records';

/**
 * Each account's permits (facts.js `permits`), newest first: when it was issued, the system it dates or the county's own word
 * for its kind, the permit's number, and whether the county records the work as finished. Held off a live county's screens
 * until its new_columns switch is on (lib/held.cjs). Counts only in the log.
 */
async function addPermits(dir, records, today) {
  const rows = [];
  const descriptions = new Map();
  for await (const row of cachedLayer(path.join(dir, 'permits.jsonl'), PERMITS_URL, ['sn', 'caseno', 'CaseType', 'case_type', 'WorkType', 'status', 'issued'],
    { where: 'sn > 0 AND issued IS NOT NULL' })) {
    const code = String(row.case_type || '').trim();
    const text = String(row.CaseType || '').trim();
    if (code && text) descriptions.set(`${code}|${text}`, (descriptions.get(`${code}|${text}`) || 0) + 1);
    if (records.has(String(row.sn))) rows.push(row);
  }
  // The word each code's rows carry most, where that many rows carry it.
  const words = new Map();
  for (const [key, count] of descriptions) {
    const [code, text] = key.split('|');
    if (count >= PERMIT_WORD_ROWS && count > (words.get(code)?.count || 0)) words.set(code, { text, count });
  }
  const byAccount = new Map();
  let noWord = 0;
  const latest = today.getTime() + 86400000;
  for (const row of rows) {
    const code = String(row.case_type || '').trim();
    const issued = Number(row.issued);
    if (PERMIT_CODES_LEFT_OUT.has(code) || PERMIT_NOT_ISSUED.test(String(row.status || '')) || !(issued > Date.UTC(1950, 0, 1)) || issued > latest) continue;
    const text = String(row.CaseType || '').toUpperCase();
    const system = PERMIT_SYSTEMS.find(([, , names]) => names(text, String(row.WorkType || '').trim()));
    // The row's own words where they are one of its code's fixed words, else the code's commonest.
    const fixed = descriptions.get(`${code}|${String(row.CaseType || '').trim()}`) >= PERMIT_WORD_ROWS;
    const said = system ? system[1] : (fixed ? String(row.CaseType).trim() : words.get(code)?.text);
    if (!said) {
      noWord += 1;
      continue;
    }
    const line = { issued: new Date(issued).toISOString().slice(0, 10), word: said };
    if (system) line.system = system[0];
    if (PERMIT_DONE.has(String(row.status || '').trim())) line.done = true;
    const number = word(row.caseno);
    if (number) line.number = number;
    const id = String(row.sn);
    if (!byAccount.has(id)) byAccount.set(id, []);
    byAccount.get(id).push(line);
  }
  let systems = 0;
  for (const [id, lines] of byAccount) {
    lines.sort((a, b) => b.issued.localeCompare(a.issued) || String(a.number || '').localeCompare(String(b.number || '')));
    systems += lines.some((line) => line.system && line.done) ? 1 : 0;
    hold(records.get(id), 'permits', { from: PERMITS_FROM, lines: lines.slice(0, PERMITS_KEPT) });
  }
  log(`${FIPS}: permits for ${byAccount.size} accounts (${systems} with a finished roof, heating, water heater or panel permit); `
    + `${noWord} permits with no fixed word for their kind left out; words for ${words.size} codes`);
}

function addressOf(row) {
  const address = parts({
    number: row.SitusHsNum, numberSuffix: row.SitusHsSub, pre: row.SitusStDir, name: row.SitusStName, suffix: row.SitusStType,
    unit: row.SitusUnit, building: row.SitusBldgNum,
  });
  if (!address) return null;
  return { ...address, city: String(row.SitusCity || '').trim().toUpperCase(), zip: zip5(row.SitusZip1) };
}

function recordLine(row) {
  const street = [row.SitusHsNum, row.SitusHsSub, row.SitusStDir, row.SitusStName, row.SitusStType].filter(Boolean).join(' ');
  const secondary = [row.SitusBldgNum && `BLDG ${row.SitusBldgNum}`, row.SitusUnit && `#${row.SitusUnit}`].filter(Boolean).join(' ');
  const zipCode = zip5(row.SitusZip1);
  return [[street, secondary].filter(Boolean).join(' '), String(row.SitusCity || '').trim().toUpperCase(), ['WA', zipCode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}

async function build({ work, today = new Date() }) {
  const dir = path.join(work, 'wa-clark');
  const zip = path.join(dir, 'PACS_OpenData.zip');
  download(ZIP_URL, zip);
  const readMe = execFileSync('unzip', ['-p', zip, 'ReadMe.txt'], { encoding: 'latin1' });
  const asOf = /created on (\d{4}-\d{2}-\d{2})/.exec(readMe)?.[1];
  if (!asOf) throw new Error('The county\'s read-me no longer says when the file was made');

  // Each active account the county publishes, with its address.
  const records = new Map();
  const landOf = new Map();
  let noAddress = 0;
  for await (const row of cachedLayer(path.join(dir, 'taxlots.jsonl'), TAXLOTS_URL, [
    'OBJECTID', 'Prop_id', 'LandProp_id', 'Pt1', 'SitusHsNum', 'SitusHsSub', 'SitusBldgNum', 'SitusUnit', 'SitusStDir', 'SitusStName', 'SitusStType',
    'SitusCity', 'SitusZip1', 'SaleDate', 'SaleAmount', 'BldgYrBlt', 'BldgEffYrBlt', 'BldgType', 'BldgPercentComp', 'BldgCount', 'Units', 'JurisDesc', 'SchoolDistrict', 'PropertyUseClass',
  ])) {
    const id = String(row.Prop_id);
    if (row.LandProp_id) landOf.set(id, String(row.LandProp_id));
    const address = addressOf(row);
    if (!address) {
      noAddress += 1;
      continue;
    }
    const use = HOME_USES.get(row.Pt1);
    const [kind, homeType] = use || [VACANT_USES.has(row.Pt1) ? 'parcel' : 'other', null];
    const facts = { parcel_number: id, county: 'Clark County', fips: FIPS, address_on_record: recordLine(row) };
    put(facts, 'property_type', USE_WORDS.get(row.Pt1));
    put(facts, 'year_built', positive(row.BldgYrBlt));
    put(facts, 'effective_year_built', positive(row.BldgEffYrBlt));
    put(facts, 'building_type', word(row.BldgType));
    const percent = positive(row.BldgPercentComp);
    if (percent && percent < 100) facts.percent_complete = percent;
    if (kind === 'building' || (positive(row.Units) || 0) > 1) put(facts, 'units', positive(row.Units));
    put(facts, 'buildings_on_parcel', positive(row.BldgCount));
    put(facts, 'municipality', word(row.JurisDesc));
    put(facts, 'school_district', word(row.SchoolDistrict));
    put(facts, 'property_class', word(row.PropertyUseClass));
    // The layer keeps sales older than the file's first year (2016).
    const layerSale = positive(row.SaleAmount) && row.SaleDate ? { price: positive(row.SaleAmount), date: new Date(row.SaleDate).toISOString().slice(0, 10) } : null;
    records.set(id, { id: `pp:${kind}:${FIPS}:${id}`, kind, home_type: homeType, address, facts, sourceId: id, layerSale });
  }
  log(`accounts with an address: ${records.size}, without: ${noAddress}`);

  await readFacts(zip, records, today);
  // A permits layer that can't be read leaves the release without permits: it never stops the county's publish.
  try {
    await addPermits(dir, records, today);
  } catch (err) {
    log(`${FIPS}: permits skipped: ${err.constructor === Error && !/JSON|Unexpected/.test(err.message) ? err.message : err.name}`);
  }

  // The address list: a parcel's other street numbers, and the units of its buildings.
  const pointsByParcel = new Map();
  for await (const row of cachedLayer(path.join(dir, 'situs.jsonl'), SITUS_URL, ['OBJECTID', 'HsNbr', 'HsSub', 'Stype', 'StName', 'StDir', 'Zp1', 'StCity', 'PSN', 'Building', 'Apt'])) {
    if (!row.PSN) continue;
    const address = parts({ number: row.HsNbr, numberSuffix: row.HsSub, pre: row.StDir, name: row.StName, suffix: row.Stype });
    if (!address) continue;
    const parcel = String(row.PSN);
    if (!pointsByParcel.has(parcel)) pointsByParcel.set(parcel, []);
    pointsByParcel.get(parcel).push({ ...address, city: String(row.StCity || '').trim().toUpperCase(), zip: zip5(row.Zp1), unit: unitKey(row.Apt), building: unitKey(row.Building) });
  }

  const output = [];
  const streetId = (address) => `${address.pre}|${address.name}|${address.suffix}|${address.post}|${address.number}`;
  // Where an account says it is. A neighbor's address list can name the same number; the account's own word wins.
  const homesAt = new Set();
  // The Assessor's text and the map layer can disagree about a home: a hardship mobile home beside a house has the house's
  // number in one and its own in the other. It's filed at both, so a person writing either line finds it, and the house
  // beside it asks which home instead of answering for both. A ZIP alone doesn't move a home.
  let filedTwice = 0;
  for (const record of records.values()) {
    const home = record.kind === 'property' || record.kind === 'unit';
    if (home) homesAt.add(streetId(record.address));
    if (!home || !record.ownText || resolve({ ...record.ownText, zip: '', city: '' }, [record]).match === 'exact') delete record.ownText;
    else {
      filedTwice += 1;
      homesAt.add(streetId(record.ownText));
    }
  }
  log(`accounts the Assessor's text and the map layer place differently: ${filedTwice}`);
  /** One building record per street number the building has, listing the units the county knows there. */
  function buildingAt(id, kindSource, points, facts, parentId) {
    const byStreet = new Map();
    for (const point of points) {
      const key = streetId(point);
      if (!byStreet.has(key)) byStreet.set(key, { address: { ...point, unit: '', building: '' }, roster: new Set() });
      if (point.unit) {
        byStreet.get(key).roster.add(point.unit);
        if (point.building) byStreet.get(key).roster.add(`${point.building}${point.unit}`);
      }
    }
    for (const { address, roster } of byStreet.values()) {
      output.push({
        id: parentId || `pp:building:${FIPS}:${id}`,
        kind: 'building',
        home_type: kindSource,
        address,
        facts,
        roster: [...roster].sort(),
      });
    }
  }

  // Condos: every unit keeps its own record; their complex gets a building record at each of its street numbers.
  const complexes = new Map();
  for (const record of records.values()) {
    if (record.kind !== 'unit') continue;
    const land = landOf.get(record.sourceId) || record.sourceId;
    if (!complexes.has(land)) complexes.set(land, []);
    complexes.get(land).push(record);
  }
  for (const [land, units] of complexes) {
    const id = `pp:building:${FIPS}:${land}`;
    const years = units.map((unit) => unit.facts.year_built).filter(Boolean).sort((a, b) => a - b);
    const stories = units.map((unit) => unit.facts.stories).filter(Boolean);
    const facts = { units_in_condominium: units.length, parcel_number: land, county: 'Clark County', fips: FIPS };
    if (years.length) facts.year_built = years[years.length >> 1];
    if (stories.length) facts.stories = Math.max(...stories);
    for (const name of ['exterior_walls', 'roof_cover', 'foundation', 'subdivision', 'municipality', 'school_district']) {
      const seen = units.map((unit) => unit.facts[name]).filter(Boolean);
      if (seen.length) facts[name] = seen[0];
    }
    const land0 = records.get(land);
    if (land0?.facts.lot_acres) facts.lot_acres = land0.facts.lot_acres;
    const points = [...(pointsByParcel.get(land) || []), ...units.map((unit) => unit.address)];
    buildingAt(land, 'condo', points, facts, id);
    for (const unit of units) unit.parent = id;
    if (land0 && land0.kind !== 'unit') land0.isComplexLand = true;
  }

  for (const record of records.values()) {
    const { sourceId, taxAreaYear, isComplexLand, layerSale, ownText, ...kept } = record;
    if (isComplexLand) continue;
    // A rental building's facts sit at every street number it has.
    if (record.kind === 'building') {
      const points = pointsByParcel.get(sourceId) || [record.address];
      buildingAt(sourceId, record.home_type, points.length ? points : [record.address], record.facts);
      continue;
    }
    output.push(kept);
    if (ownText) {
      delete ownText.form;
      output.push({ ...kept, address: ownText });
    }
    // A house with a second street number: that address is the house's, not a home of its own.
    if (record.kind === 'property') {
      const others = (pointsByParcel.get(sourceId) || []).filter((point) => !homesAt.has(streetId(point)));
      if (others.length) {
        const buildingFacts = {};
        for (const [name, value] of Object.entries(record.facts)) if (name !== 'address_on_record') buildingFacts[name] = value;
        buildingAt(sourceId, record.home_type, others, buildingFacts);
      }
    }
  }

  return [{
    fips: FIPS,
    state: 'WA',
    name: 'Clark County',
    publisher: 'Clark County Assessor',
    dataset: 'weekly file',
    method: 'county',
    source: 'wa-clark',
    as_of: asOf,
    // A weekly file three months old has stopped; facts this old aren't offered to a new lookup.
    stale_after_days: 90,
    records: output,
  }];
}

// The tax lots layer's own shapes, by the account each record carries as its parcel number: what lib/measure.cjs measures a
// lot's area and counts its buildings on (measured rows, held off until the county's measured_rows switch is on).
const parcelShapes = { url: TAXLOTS_URL, fields: ['Prop_id'], key: (row) => (row.Prop_id ? String(row.Prop_id) : null), publisher: 'Clark County' };

module.exports = { build, CODE_WORDS, parcelShapes };
