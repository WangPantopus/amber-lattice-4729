'use strict';
// Lake County, Illinois (Waukegan): the county GIS division's parcel layer with its townships' assessment records. The county's terms of use grant anyone the
// right to its data "for personal use or business use", free of charge, as is (read December 22, 2026). Year built, living area, bedrooms (on two
// homes in three), baths, stories, basement, garage, heating, condition, lot, assessed values and last sale. Values are Illinois's assessed values,
// a third of market value. Taxpayer and exemption columns are in the layer and never asked for.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { streetParts, year, isoDate, zipCode, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { isHomeSale } = require('../lib/sales.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { mapLot } = require('../lib/held.cjs');
const { legalText } = require('../lib/legal.cjs');
const { log } = require('../lib/log.cjs');

const FIPS = '17097';
const COUNTY = 'Lake County';
const LAYER = 'https://maps.lakecountyil.gov/arcgis/rest/services/GISMapping/WABParcels/MapServer/12';
const COLUMNS = ['PIN', 'AREA_SQ_FT', 'situs_addr_line_2', 'situs_cmptaddr_number_legdat', 'situs_cmptaddr_numsuf_legdat', 'situs_cmptaddr_direct_legdat', 'situs_cmptaddr_name_legdat', 'situs_cmptaddr_suffix_legdat', 'situs_cmptaddr_untnum_legdat',
  'situs_addr_city', 'situs_addr_zip_legdat', 'assess_land_assyr', 'assess_bldg_assyr', 'assess_total_assyr', 'bedroom_count', 'full_baths', 'half_baths', 'heating', 'central_air', 'fireplace_stk_open', 'condition', 'const_type', 'garage_size',
  'stories', 'roof_cover', 'bsmt_sq_ft', 'bsmt_sq_ft_fin', 'liv_sq_ft', 'first_sq_ft', 'second_sq_ft', 'improve_year_built', 'improve_eff_year_built', 'multi_bldg', 'lot_area_sf', 'land_use_code', 'nghbr_desc', 'housetypecode', 'ZONING',
  'sale_amt1', 'sale_date1', 'doc_num1', 'sale_amt2', 'sale_date2', 'doc_num2'];

// The townships' house types aren't published in words. These two are attached homes: three in four share one shape on the map with their neighbors, and
// one in three or four has a unit number (December 2026). The third has twice the baths and bedrooms of the houses built around it (1930): two flats.
const ATTACHED = new Set(['146', '85', '40']);
const TWO_FLATS = '84';
const ROOFS = { 'COMP SH TO 235#': 'Composition shingles', 'ASPHALT SHINGLES': 'Asphalt shingles', 'WOOD SHINGLES': 'Wood shingles', 'COMPOSITION ROLL': 'Composition roll', 'FIBERGLAS SHINGLE': 'Fiberglass shingles', 'SLATE OR TILE': 'Slate or tile', METAL: 'Metal', 'CLAY TILE': 'Clay tile' };

function useOf(row, unit) {
  const use = String(row.land_use_code ?? '').split('-')[0];
  const type = String(row.housetypecode ?? '').trim();
  const lived = Boolean(positive(row.liv_sq_ft));
  if (use === '40' || use === '41' || (use === '12' && lived)) {
    if (ATTACHED.has(type)) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
    return ['property', lived && type !== TWO_FLATS ? 'house' : null];
  }
  if (use === '43') return ['building', 'apartment'];
  // A home on land classed for business, a farm or a preserve, or that no tax is paid on (which has no value): it has living area, and what kind it is isn't said.
  if (lived && (use === '90' || positive(row.assess_bldg_assyr))) return [unit ? 'unit' : 'property', null];
  return use === '30' || use === '32' || use === '42' ? ['parcel', null] : ['other', null];
}

const inRange = (value, most) => {
  const count = positive(value);
  return count && count <= most ? count : null;
};

/** The newest of the two transfers on file that's a sale: a transfer with no price is a deed that moved the title. */
function lastSale(row, today, together) {
  for (const n of [1, 2]) {
    const [date, price, document] = [row[`sale_date${n}`] ? isoDate(row[`sale_date${n}`]) : null, positive(row[`sale_amt${n}`]), word(row[`doc_num${n}`])];
    if (!date || date > today || !isHomeSale(price)) continue;
    const parcels = document ? together.get(document) : 1;
    return { sale_price: price, sale_date: date, ...(document ? { sale_document: document } : {}), ...(parcels > 1 ? { sale_parcels: parcels } : {}) };
  }
  return null;
}

function fromRow(row, today, together) {
  const parcel = word(row.PIN);
  const number = word(row.situs_cmptaddr_number_legdat);
  if (!parcel || !/^[1-9]/.test(number || '')) return null;
  // "UNIT 5-2", "BLDG 3 UNIT 5-A": the unit's own column often leaves this out.
  const second = String(row.situs_addr_line_2 ?? '').toUpperCase();
  const unit = /\b(?:UNIT|APT|STE|#)\s*#?\s*([A-Z0-9-]+)/.exec(second)?.[1] || word(row.situs_cmptaddr_untnum_legdat) || '';
  const building = /\bBLDG\s*([A-Z0-9-]+)/.exec(second)?.[1] || '';
  const [pre, name, suffix] = ['situs_cmptaddr_direct_legdat', 'situs_cmptaddr_name_legdat', 'situs_cmptaddr_suffix_legdat'].map((column) => word(row[column]) || '');
  const address = name ? streetParts({ number, numberSuffix: word(row.situs_cmptaddr_numsuf_legdat) || '', pre, name, suffix, unit, building }) : null;
  if (!address) return null;
  const [kind, homeType] = useOf(row, address.unit);
  const facts = { parcel_number: parcel.replace(/^(\d\d)(\d\d)(\d{3})(\d{3})$/, '$1-$2-$3-$4'), county: COUNTY, fips: FIPS };
  const home = kind === 'property' || kind === 'unit';
  put(facts, 'address_on_record', onRecord([number, pre, name, suffix].filter(Boolean).join(' '), unit));
  // Who is excused a tax is about the owner, not the home: "90-Exempt", a neighborhood of exempt property.
  put(facts, 'land_use', legalText(row.land_use_code)?.replace(/^\d+-/, ''));
  put(facts, 'neighborhood', legalText(row.nghbr_desc));
  if (home && row.multi_bldg !== 'Y') {
    put(facts, 'year_built', year(row.improve_year_built));
    put(facts, 'effective_year_built', year(row.improve_eff_year_built));
    put(facts, 'living_sqft', positive(row.liv_sq_ft));
    put(facts, 'ground_floor_sqft', positive(row.first_sq_ft));
    put(facts, 'second_floor_sqft', positive(row.second_sq_ft));
    put(facts, 'bedrooms', inRange(row.bedroom_count, 15));
    put(facts, 'stories', inRange(parseFloat(row.stories), 4));
    put(facts, 'basement_sqft', positive(row.bsmt_sq_ft));
    put(facts, 'basement_finished_sqft', positive(row.bsmt_sq_ft_fin));
    put(facts, 'garage_sqft', positive(row.garage_size));
    // "1/2": one stack, two openings.
    put(facts, 'fireplaces', inRange(String(row.fireplace_stk_open ?? '').split('/')[1], 10));
    put(facts, 'heating', word(row.heating));
    put(facts, 'cooling', row.central_air === 'Y' ? 'Central' : null);
    put(facts, 'frame', word(row.const_type));
    put(facts, 'roof_cover', ROOFS[String(row.roof_cover ?? '').trim().toUpperCase()]);
    put(facts, 'condition', /^([A-Z])-([A-Z ]+?)(?: CONDITION)?$/.exec(String(row.condition ?? '').trim())?.[2]);
    const [full, half] = [inRange(row.full_baths, 12), inRange(row.half_baths, 6)];
    if (full) {
      facts.full_baths = full;
      facts.bathrooms = full + (half ? half * 0.5 : 0);
      put(facts, 'half_baths', half);
    }
  }
  // An attached home's shape on the map is often its whole building's or complex's.
  let mapped = {};
  const [stated, drawn] = [positive(row.lot_area_sf), positive(row.AREA_SQ_FT)];
  if (kind !== 'unit' && stated && drawn && stated < drawn * 10 && stated > drawn / 10) facts.lot_sqft = Math.round(stated);
  else if (kind !== 'unit' && homeType !== 'townhouse' && drawn > 200) {
    facts.lot_sqft = Math.round(drawn);
    mapped = mapLot(facts, 'lot_sqft');
  }
  put(facts, 'zoning', /^(?:INC|Split Zoning)$/i.test(row.ZONING || '') ? null : word(row.ZONING));
  put(facts, 'assessed_value', positive(row.assess_total_assyr));
  put(facts, 'assessed_land_value', positive(row.assess_land_assyr));
  put(facts, 'assessed_building_value', positive(row.assess_bldg_assyr));
  Object.assign(facts, lastSale(row, today, together));
  return { id: `pp:${kind}:${FIPS}:${parcel}`, kind, home_type: homeType, address: { ...address, city: (word(row.situs_addr_city) || '').toUpperCase(), zip: zipCode(row.situs_addr_zip_legdat) || '' }, facts, ...mapped };
}

async function* build({ work, today }) {
  const day = today.toISOString().slice(0, 10);
  const rows = new Map();
  const together = new Map();
  for await (const row of cached(path.join(work, 'il-lake', 'parcels.jsonl.gz'), () => layerRows(LAYER, COLUMNS, { pageSize: 1000 }))) {
    if (!rows.has(row.PIN)) rows.set(row.PIN, row);
  }
  for (const row of rows.values()) for (const n of [1, 2]) if (positive(row[`sale_amt${n}`]) && row[`doc_num${n}`]) together.set(String(row[`doc_num${n}`]).trim(), (together.get(String(row[`doc_num${n}`]).trim()) || 0) + 1);
  const records = [...rows.values()].map((row) => fromRow(row, day, together)).filter(Boolean);
  log(`${COUNTY}: ${records.length} of ${rows.size} parcels have a street number`);
  if (records.length < 200000) throw new Error('The parcel layer no longer holds the county\'s addresses');
  for (const building of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(building);
  yield {
    fips: FIPS, state: 'IL', name: COUNTY, publisher: 'Lake County', dataset: 'tax parcel information', method: 'county', source: 'il-lake', as_of: day, stale_after_days: 450, records,
  };
}

module.exports = {
  build,
  dictionary: {
    layer: LAYER,
    facts: { year_built: 'improve_year_built', effective_year_built: 'improve_eff_year_built', living_sqft: 'liv_sq_ft', ground_floor_sqft: 'first_sq_ft', second_floor_sqft: 'second_sq_ft', bedrooms: 'bedroom_count', bathrooms: 'full_baths + half_baths / 2', full_baths: 'full_baths', half_baths: 'half_baths', basement_sqft: 'bsmt_sq_ft', basement_finished_sqft: 'bsmt_sq_ft_fin', garage_sqft: 'garage_size', fireplaces: 'fireplace_stk_open', stories: 'stories', lot_sqft: ['lot_area_sf', 'AREA_SQ_FT'], assessed_value: 'assess_total_assyr', assessed_land_value: 'assess_land_assyr', assessed_building_value: 'assess_bldg_assyr', sale_price: 'sale_amt1', sale_date: 'sale_date1' },
  },
};
