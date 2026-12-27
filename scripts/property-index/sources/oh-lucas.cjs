'use strict';
// Lucas County, Ohio (Toledo): the Auditor's parcels with each one's appraisal facts, on the county's ArcGIS Online, edited weekly. Its notice makes no
// warranty of accuracy, says the layer should be verified against the Auditor's records and asks to hear of discrepancies; it states no license and no
// limit on use (read December 22, 2026). Year built, living area by floor, bedrooms, baths, stories, style, walls, foundation, grade, condition, garage,
// lot, zoning, water, sewer and the Auditor's appraised values, all in the county's own words. Owner, mailing, tax and tax credit columns are never
// asked for.

const path = require('node:path');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { year, isoDate, zipCode, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { log } = require('../lib/log.cjs');

const FIPS = '39095';
const COUNTY = 'Lucas County';
const LAYER = 'https://services3.arcgis.com/T8dczfwPixv79EgZ/arcgis/rest/services/Lucas_County_TaxParcels/FeatureServer/0';
const COLUMNS = ['PARCELID', 'TAXYR', 'UNIT', 'BUILDING', 'SITEADDRESS', 'SITECITY', 'SITEZIP', 'USEDC', 'USEDSCRP', 'CVTTXDSCRP', 'SCHLDSCRP', 'NGHBRHDCD', 'ZONING_DESC', 'TLA', 'FIRSTFLOORAREA', 'SECONDFLOORAREA', 'BASEMENTAREA',
  'GARAGEAREA', 'YEARBUILT', 'STORY_DESC', 'FOUND_DESC', 'BED_COUNT', 'FULLBATHS', 'HALFBATHS', 'LANDSQFT', 'DEEDACRES', 'TOTALVALUE', 'MARKETVAL_LAND', 'MARKETVAL_IMPR', 'WATERSERV', 'SEWERSERV', 'STRCLASS_DESC', 'CLASSMOD_DESC',
  'RESSTRTYP_DESC', 'EXTERIORMATERIAL_DESC'];

const STORIES = { 'ONE STORY': 1, 'ONE STORY WITH ATTIC': 1, 'ONE AND ONE HALF STORY': 1.5, 'TWO STORY': 2, 'TWO AND ONE HALF STORY': 2.5, 'THREE STORY': 3 };
const FOUNDATIONS = { FULL: 'Full basement', PART: 'Part basement', CRAWL: 'Crawl space', 'NONE / SLAB': 'Slab' };
const WALLS = { 'METAL/VINYL': 'Metal or vinyl', 'PART MASONRY': 'Part masonry', WOOD: 'Wood', BRICK: 'Brick', 'STUC/DRVT': 'Stucco', 'CCB TILE': 'Concrete block or tile', STONE: 'Stone' };
const SERVICES = { City: 'City', Well: 'Well', Septic: 'Septic' };

// Ohio's land use codes: 510-515 a one-family dwelling (by lot size), 550 a condominium unit, 560 a mobile home, 520-525 and 530-535 two and three
// families, 401-403 apartments, 500-505 residential vacant land.
function useOf(code, unit, bedrooms) {
  const c = String(code || '').trim();
  if (/^51[0-5]$/.test(c)) return ['property', 'house'];
  if (c === '550') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (c === '560') return ['property', 'mobile_home'];
  if (/^5[23][0-5]$/.test(c)) return ['building', 'multi_unit'];
  if (/^40[1-3]$/.test(c)) return ['building', 'apartment'];
  // Bedrooms in a building with a value on a farm, an exempt parcel or a lot still called vacant: a home, of a kind the class doesn't say.
  if (bedrooms) return [unit ? 'unit' : 'property', null];
  if (/^50[0-5]$/.test(c)) return ['parcel', null];
  return ['other', null];
}

const inRange = (value, most) => {
  const count = positive(value);
  return count && count <= most ? count : null;
};
const text = (value) => (/^(N\/?A|NONE|MISSING|NO VALUE)$/i.test(String(value ?? '').trim()) ? null : word(value));

/** The tax district's own town: "TOLEDO CITY - TOLEDO CSD" is Toledo, "SYLVANIA TWP.-SYLVANIA CSD" Sylvania Township. */
function townOf(district) {
  const [, name, kind] = /^(.+?) (CITY|TWP\.?|VILLAGE|VILL?\.?)\s*-/i.exec(String(district ?? '').trim()) || [];
  return name ? `${name}${/^TWP/i.test(kind) ? ' TOWNSHIP' : ''}` : null;
}

function fromRow(row) {
  const unit = [word(row.BUILDING) && `BLDG ${word(row.BUILDING)}`, word(row.UNIT) && `UNIT ${word(row.UNIT)}`].filter(Boolean).join(' ');
  const line = String(row.SITEADDRESS ?? '').replace(/\s+/g, ' ').trim();
  const address = /^[1-9]/.test(line) ? parse(line, unit) : null;
  const parcel = word(row.PARCELID);
  if (!address || !parcel) return null;
  const [kind, homeType] = useOf(row.USEDC, address.unit, positive(row.MARKETVAL_IMPR) && positive(row.BED_COUNT));
  const facts = { parcel_number: parcel, county: COUNTY, fips: FIPS };
  const home = kind === 'property' || kind === 'unit';
  put(facts, 'address_on_record', onRecord(line, word(row.UNIT) || ''));
  // "R - SINGLE FAMILY DWELLING, PLATTED LOT": the letter is the class again.
  put(facts, 'land_use', word(row.USEDSCRP)?.replace(/^[A-Z] - /, ''));
  put(facts, 'county_use_code', word(row.USEDC));
  put(facts, 'municipality', townOf(row.CVTTXDSCRP));
  put(facts, 'school_district', word(row.SCHLDSCRP));
  put(facts, 'neighborhood', word(row.NGHBRHDCD));
  put(facts, 'zoning', text(row.ZONING_DESC));
  if (home || kind === 'building') {
    put(facts, 'year_built', year(row.YEARBUILT));
    put(facts, 'stories', STORIES[String(row.STORY_DESC ?? '').trim()] || null);
    put(facts, 'exterior_walls', WALLS[String(row.EXTERIORMATERIAL_DESC ?? '').trim()] || null);
    put(facts, 'foundation', FOUNDATIONS[String(row.FOUND_DESC ?? '').trim()] || null);
    put(facts, 'quality', text(row.STRCLASS_DESC));
    put(facts, 'condition', text(row.CLASSMOD_DESC));
    // "OTHER - Standard CDU" names no style.
    if (!/^OTHER/i.test(String(row.RESSTRTYP_DESC ?? ''))) put(facts, 'style', text(row.RESSTRTYP_DESC));
  }
  if (home) {
    put(facts, 'living_sqft', positive(row.TLA));
    put(facts, 'ground_floor_sqft', positive(row.FIRSTFLOORAREA));
    put(facts, 'second_floor_sqft', positive(row.SECONDFLOORAREA));
    put(facts, 'basement_sqft', positive(row.BASEMENTAREA));
    put(facts, 'garage_sqft', positive(row.GARAGEAREA));
    put(facts, 'bedrooms', inRange(row.BED_COUNT, 15));
    const [full, half] = [inRange(row.FULLBATHS, 12), inRange(row.HALFBATHS, 6)];
    if (full) {
      facts.full_baths = full;
      facts.bathrooms = full + (half ? half * 0.5 : 0);
      put(facts, 'half_baths', half);
    }
  } else if (kind === 'building') put(facts, 'gross_sqft', positive(row.TLA));
  // A condominium's parcel is its share of the complex, so it gets no lot.
  if (kind !== 'unit' && String(row.USEDC ?? '').trim() !== '550') {
    if (positive(row.LANDSQFT)) put(facts, 'lot_sqft', positive(row.LANDSQFT));
    else put(facts, 'lot_acres', positive(row.DEEDACRES));
  }
  put(facts, 'water_source', SERVICES[String(row.WATERSERV ?? '').trim()] || null);
  put(facts, 'sewer', SERVICES[String(row.SEWERSERV ?? '').trim()] || null);
  put(facts, 'market_value', positive(row.TOTALVALUE));
  put(facts, 'market_land_value', positive(row.MARKETVAL_LAND));
  put(facts, 'market_building_value', positive(row.MARKETVAL_IMPR));
  if (facts.market_value) put(facts, 'value_year', positive(row.TAXYR));
  return { id: `pp:${kind}:${FIPS}:${parcel}`, kind, home_type: homeType, address: { ...address, city: String(word(row.SITECITY) || '').toUpperCase(), zip: zipCode(row.SITEZIP) }, facts };
}

async function* build({ work }) {
  const info = await getJson(`${LAYER}?f=json`, 'The parcel layer\'s description');
  const asOf = isoDate(info.editingInfo?.dataLastEditDate || info.editingInfo?.lastEditDate);
  if (!asOf) throw new Error('The parcel layer no longer says when it changed');
  const records = new Map();
  let noAddress = 0;
  let repeated = 0;
  for await (const row of cached(path.join(work, 'oh-lucas', 'parcels.jsonl.gz'), () => layerRows(LAYER, COLUMNS))) {
    const record = fromRow(row);
    if (!record) noAddress += 1;
    else if (records.has(record.id)) repeated += 1;
    else records.set(record.id, record);
  }
  const list = [...records.values()];
  log(`${COUNTY}: ${list.length} parcels, ${noAddress} without a street number, ${repeated} repeated`);
  for (const building of condoBuildings(list, { fips: FIPS, county: COUNTY })) list.push(building);
  yield {
    fips: FIPS, state: 'OH', name: COUNTY, publisher: 'Lucas County Auditor', dataset: 'parcels with appraisal data', method: 'county', source: 'oh-lucas', as_of: asOf, stale_after_days: 450, records: list,
  };
}

// The parcel layer's own shapes, by the parcel number each record carries (the same columns): what lib/measure.cjs
// measures a lot's area and counts its buildings on (measured rows, held off until the county's measured_rows switch is on).
const parcelShapes = { url: LAYER, fields: ['PARCELID'], key: (row) => word(row.PARCELID) };

module.exports = {
  parcelShapes,
  build,
  dictionary: {
    layer: LAYER,
    facts: { year_built: 'YEARBUILT', living_sqft: 'TLA', gross_sqft: 'TLA', ground_floor_sqft: 'FIRSTFLOORAREA', second_floor_sqft: 'SECONDFLOORAREA', basement_sqft: 'BASEMENTAREA', garage_sqft: 'GARAGEAREA', bedrooms: 'BED_COUNT', bathrooms: 'FULLBATHS + HALFBATHS / 2', full_baths: 'FULLBATHS', half_baths: 'HALFBATHS', stories: 'STORY_DESC', lot_sqft: 'LANDSQFT', lot_acres: 'DEEDACRES', market_value: 'TOTALVALUE', market_land_value: 'MARKETVAL_LAND', market_building_value: 'MARKETVAL_IMPR' },
  },
};
