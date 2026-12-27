'use strict';
// Lane County, Oregon (Eugene): the "Taxlot" layer the Lane Geographic Data Consortium's partners (the county, its cities and the regional council) publish
// from the county's assessment system, refreshed daily. No terms stated (read December 22, 2026). Address, real market value, year built, finished
// area, acres and zoning. No bedrooms or baths. Owner, mailing, tax, exemption and assessed value columns are in the layer and never asked for.

const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { year, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { mapLot } = require('../lib/held.cjs');
const { oneLayer } = require('../lib/one-layer.cjs');

const FIPS = '41039';
const COUNTY = 'Lane County';

// The lot's main improvement, by the assessor's own word for it, and its statistical class, whose last digit is a dwelling's kind: 0 one home, 1 half of a
// pair, 2 to 5 two homes and more, but 2 is a condominium unit in property class 102.
function useOf(row, unit) {
  const main = word(row.reference_imprvmnt_type) || '';
  const code = String(row.property_class_code ?? '').trim();
  const last = String(row.statistical_class_code ?? '').trim().slice(-1);
  if (code === '102') return unit || main === 'Dwelling' ? [unit ? 'unit' : 'property', unit ? 'condo' : 'townhouse'] : ['other', null];
  if (main === 'Manufactured Home') return ['property', 'mobile_home'];
  if (main === 'Dwelling') return /[2-5]/.test(last) ? ['building', 'multi_unit'] : ['property', last === '1' ? 'townhouse' : 'house'];
  if (/^Multiple Residence/.test(main)) return ['building', 'apartment'];
  // No improvement is named, but on land classed for homes, tracts, farms or forest a building is worth $20,000 or more: what stands there isn't said.
  if (!main && row.total_real_market_value_impr >= 20000) {
    if (/^7/.test(code)) return ['building', 'apartment'];
    if (/^[1456]/.test(code)) return ['property', null];
  }
  return !main && /^(?:[1-6]00|550|640)$/.test(code) ? ['parcel', null] : ['other', null];
}

module.exports = oneLayer({
  fips: FIPS, state: 'OR', name: COUNTY, publisher: COUNTY, dataset: 'tax lots', source: 'or-lane',
  layer: 'https://services3.arcgis.com/NbWCmkRTtvyr63CT/arcgis/rest/services/Taxlot__Public/FeatureServer/0',
  columns: ['maptaxlot', 'maptaxlot_display', 'reference_full_address', 'real_property_account_count', 'statistical_class_code', 'property_class_code', 'property_class_name', 'total_real_market_value', 'total_real_market_value_impr', 'total_real_market_value_land',
    'reference_imprvmnt_type', 'reference_imprvmnt_year_built', 'total_impr_finished_area_sqft', 'base_zone_code', 'legal_area_acres', 'estimated_area_acres'],
  least: 110000,
  key: (row) => row.maptaxlot,
  record: (row) => {
    // "123 Main St Apt 4, Eugene, OR 97401-1234"
    const [, line, city = '', zip = ''] = /^([^,]+),\s*(?:([^,]+),\s*)?OR\s*(\d{5})?/.exec(String(row.reference_full_address ?? '').trim()) || [];
    const address = /^[1-9]/.test(line || '') ? parse(line) : null;
    if (!address?.name) return null;
    const [kind, homeType] = useOf(row, address.unit);
    const home = kind === 'property' || kind === 'unit';
    // A lot with several tax accounts adds them up, and no one home on it has the sums.
    const one = Number(row.real_property_account_count) <= 1;
    const facts = { parcel_number: word(row.maptaxlot_display) || String(row.maptaxlot), county: COUNTY, fips: FIPS };
    put(facts, 'address_on_record', onRecord(line));
    put(facts, 'land_use', word(row.property_class_name));
    put(facts, 'county_use_code', word(row.property_class_code));
    put(facts, 'zoning', word(row.base_zone_code));
    if ((home || kind === 'building') && one) {
      put(facts, 'year_built', year(row.reference_imprvmnt_year_built));
      put(facts, home ? 'living_sqft' : 'gross_sqft', positive(row.total_impr_finished_area_sqft));
    }
    if (one) {
      put(facts, 'market_value', positive(row.total_real_market_value));
      put(facts, 'market_land_value', positive(row.total_real_market_value_land));
      put(facts, 'market_building_value', positive(row.total_real_market_value_impr));
    }
    let mapped = {};
    if (kind !== 'unit' && String(row.property_class_code) !== '102') {
      const [stated, drawn] = [positive(row.legal_area_acres), positive(row.estimated_area_acres)];
      if (stated) facts.lot_acres = Math.round(stated * 10000) / 10000;
      else if (drawn > 0.005) {
        facts.lot_acres = Math.round(drawn * 10000) / 10000;
        mapped = mapLot(facts, 'lot_acres');
      }
    }
    return { id: `pp:${kind}:${FIPS}:${row.maptaxlot}`, kind, home_type: homeType, address: { ...address, city: city.toUpperCase(), zip }, facts, ...mapped };
  },
  facts: { year_built: 'reference_imprvmnt_year_built', living_sqft: 'total_impr_finished_area_sqft', gross_sqft: 'total_impr_finished_area_sqft', market_value: 'total_real_market_value', market_land_value: 'total_real_market_value_land', market_building_value: 'total_real_market_value_impr', lot_acres: ['legal_area_acres', 'estimated_area_acres'], zoning: 'base_zone_code' },
});
