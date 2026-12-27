'use strict';
// Pima County, Arizona (Tucson): the county's parcels as the City of Tucson publishes them for the whole county, a public layer it updates weekly. The city
// provides the data "as is" and says not to use it for financial or other commitments; no limit on use stated (read December 22, 2026). Address,
// use, full cash value (the Assessor's market value) and lot. No year built, size, bedrooms or baths: the Assessor's site, which offers those to
// people, asks every script to stay out and is never read. Addressee and mailing columns are in the layer and never asked for.

const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { zipCode, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { mapLot } = require('../lib/held.cjs');
const { oneLayer } = require('../lib/one-layer.cjs');

const FIPS = '04019';
const COUNTY = 'Pima County';

// The Assessor's own groups of use codes.
function useOf(group, unit) {
  if (/^RES (?:SINGLE FAM|MIXED|IMP EXC LND)$/.test(group)) return ['property', 'house'];
  if (group === 'RES COND/TWHS') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/^RES .*MOBL HM(?! PRK)/.test(group)) return ['property', 'mobile_home'];
  if (/^RES (?:TWOPLEX|TRI\/FOURPLEX)$/.test(group)) return ['building', 'multi_unit'];
  if (/^RES APTS/.test(group)) return ['building', 'apartment'];
  return /^VAC RES/.test(group) ? ['parcel', null] : ['other', null];
}
const USES = { house: 'Single-family home', townhouse: 'Condominium or townhouse', condo: 'Condominium or townhouse', mobile_home: 'Manufactured home', multi_unit: 'Two to four homes', apartment: 'Apartments' };

module.exports = oneLayer({
  fips: FIPS, state: 'AZ', name: COUNTY, publisher: 'Pima County and the City of Tucson', dataset: 'parcels', source: 'az-pima',
  layer: 'https://services3.arcgis.com/9coHY2fvuFjG9HQX/arcgis/rest/services/PAREGION_AGOVW/FeatureServer/0',
  columns: ['PARCEL', 'SITE_ADDRESS', 'SITE_ZIP', 'SITE_ZIPCITY', 'PARCEL_USE', 'SPT_DESC', 'CURZONE_OL', 'LANDMEAS', 'LANDUNIT', 'GISACRES', 'TAXYR', 'FCV'],
  least: 350000,
  key: (row) => row.PARCEL,
  record: (row) => {
    const line = word(row.SITE_ADDRESS);
    const address = /^[1-9]/.test(line || '') ? parse(line) : null;
    if (!address?.name) return null;
    const group = String(row.SPT_DESC ?? '').trim();
    const [kind, homeType] = useOf(group, address.unit);
    const facts = { parcel_number: String(row.PARCEL).trim().replace(/^(\d{3})(\d{2})(\d{3}[0-9A-Z])$/, '$1-$2-$3'), county: COUNTY, fips: FIPS };
    put(facts, 'address_on_record', onRecord(line));
    put(facts, 'land_use', USES[homeType] || (kind === 'parcel' ? 'Vacant residential land' : null));
    put(facts, 'county_use_code', word(row.PARCEL_USE));
    put(facts, 'zoning', word(row.CURZONE_OL));
    put(facts, 'market_value', positive(row.FCV));
    if (facts.market_value) put(facts, 'value_year', positive(row.TAXYR));
    // F: square feet, A: acres, S: one site, whose size only the map gives. A condominium's land is its complex's.
    let mapped = {};
    if (kind !== 'unit' && group !== 'RES COND/TWHS') {
      const [stated, drawn] = [positive(row.LANDMEAS), positive(row.GISACRES)];
      if (row.LANDUNIT === 'F' && stated > 200) facts.lot_sqft = Math.round(stated);
      else if (row.LANDUNIT === 'A' && stated) facts.lot_acres = stated;
      else if (drawn > 0.005) {
        facts.lot_acres = Math.round(drawn * 10000) / 10000;
        mapped = mapLot(facts, 'lot_acres');
      }
    }
    return { id: `pp:${kind}:${FIPS}:${row.PARCEL}`, kind, home_type: homeType, address: { ...address, city: (word(row.SITE_ZIPCITY) || '').toUpperCase(), zip: zipCode(row.SITE_ZIP) || '' }, facts, ...mapped };
  },
  facts: { market_value: 'FCV', value_year: 'TAXYR', lot_sqft: 'LANDMEAS', lot_acres: ['LANDMEAS', 'GISACRES'], zoning: 'CURZONE_OL', county_use_code: 'PARCEL_USE' },
});
