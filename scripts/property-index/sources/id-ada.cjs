'use strict';
// Ada County, Idaho (Boise): the Assessor's parcels on the county's ArcGIS Online, dedicated to the public domain (CC0; read December 22, 2026). Address,
// assessed value (Idaho assesses at market value), zoning and subdivision, with the lot from the map. The county publishes no year built, size,
// bedrooms or baths, and the state's file (id-parcels) has neither its addresses nor its values. The homeowner's exemption is never asked for.

const { streetParts, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { mapLot } = require('../lib/held.cjs');
const { oneLayer } = require('../lib/one-layer.cjs');

const FIPS = '16001';
const COUNTY = 'Ada County';

// The Assessor's property codes: R a home, M a manufactured home's own account, L land with no building on it, C commercial, F farmland.
const USES = { R: 'Residential', M: 'Manufactured home', L: 'Vacant land', C: 'Commercial', F: 'Farmland' };
function useOf(code, unit) {
  if (code === 'R') return unit ? ['unit', 'condo'] : ['property', 'house'];
  if (code === 'M') return ['property', 'mobile_home'];
  return code === 'L' ? ['parcel', null] : ['other', null];
}

module.exports = oneLayer({
  fips: FIPS, state: 'ID', name: COUNTY, publisher: 'Ada County Assessor', dataset: 'parcels', source: 'id-ada',
  layer: 'https://services2.arcgis.com/dgGjZc6xAH5m5JyP/arcgis/rest/services/Parcels/FeatureServer/5',
  columns: ['PARCEL', 'PROPYEAR', 'PROPCODE', 'PROPADDNUM', 'PROPPREDIR', 'PROPSTNM', 'PROPSTTYPE', 'PROPPOST', 'PROPUNUM', 'CITY_STATE', 'ZONING', 'TOTALVALUE', 'SUBNM', 'Shape__Area'],
  least: 180000,
  key: (row) => row.PARCEL,
  record: (row) => {
    const [number, pre, name, suffix, post, unit] = ['PROPADDNUM', 'PROPPREDIR', 'PROPSTNM', 'PROPSTTYPE', 'PROPPOST', 'PROPUNUM'].map((column) => word(row[column]) || '');
    const address = name && /^[1-9]/.test(number) ? streetParts({ number, pre, name, suffix, post, unit }) : null;
    if (!address) return null;
    const code = String(row.PROPCODE ?? '').trim();
    const [kind, homeType] = useOf(code, address.unit);
    const facts = { parcel_number: String(row.PARCEL).trim(), county: COUNTY, fips: FIPS };
    put(facts, 'address_on_record', onRecord([number, pre, name, suffix, post].filter(Boolean).join(' '), unit));
    put(facts, 'land_use', USES[code]);
    put(facts, 'zoning', word(row.ZONING));
    if (!/^\d+[NS] \d+[EW] \d+$/.test(word(row.SUBNM) || '')) put(facts, 'subdivision', word(row.SUBNM));
    put(facts, 'market_value', positive(row.TOTALVALUE));
    if (facts.market_value) put(facts, 'value_year', positive(row.PROPYEAR));
    // A manufactured home's own account is drawn as a small square that isn't its lot.
    let mapped = {};
    const sqft = positive(row.Shape__Area);
    if (kind !== 'unit' && code !== 'M' && sqft > 200) {
      facts.lot_sqft = Math.round(sqft);
      mapped = mapLot(facts, 'lot_sqft');
    }
    // "BOISE, ID 83702-0000"
    const [, city = '', zip = ''] = /^(.+?),? ID\s*(\d{5})?/.exec(String(row.CITY_STATE ?? '').toUpperCase().trim()) || [];
    return { id: `pp:${kind}:${FIPS}:${facts.parcel_number}`, kind, home_type: homeType, address: { ...address, city, zip }, facts, ...mapped };
  },
  facts: { market_value: 'TOTALVALUE', value_year: 'PROPYEAR', zoning: 'ZONING', subdivision: 'SUBNM', lot_sqft: 'Shape__Area' },
});
