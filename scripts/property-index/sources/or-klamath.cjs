'use strict';
// Klamath County, Oregon (Klamath Falls): the county GIS department's tax lots joined to the Assessor's data, on its ArcGIS Online, refreshed weekly. Its
// terms: "This layer is for reference only" (read December 22, 2026). Year built, finished area, bedrooms, baths, acres, real market value and last
// sale. Owner and mailing columns are in the layer and never asked for.

const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { year, zipCode, isoDate, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { isHomeSale } = require('../lib/sales.cjs');
const { bathFacts } = require('../lib/fill.cjs');
const { mapLot } = require('../lib/held.cjs');
const { oneLayer, inRange } = require('../lib/one-layer.cjs');

const FIPS = '41035';
const COUNTY = 'Klamath County';

// Oregon's property classes, with the county's words for each: "RESIDENTIAL WITH MFS", "PLEX (2-4 UNITS)", "RURAL IMPROVED". A home on farm, forest or
// mixed land is one where the Assessor has a dwelling's finished area.
function useOf(code, words, unit, lived, worth) {
  if (/\bMFS\b/.test(words)) return ['property', 'mobile_home'];
  if (code === '102') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (code === '111') return ['building', 'multi_unit'];
  if (/^7\d\d$/.test(code)) return ['building', 'apartment'];
  if (/^(?:101|106|401|406)$/.test(code)) return ['property', lived ? 'house' : null];
  if (lived && /^(?:1|4|5|6)\d\d$/.test(code)) return ['property', 'house'];
  // Improved, with no dwelling measured but a building worth $20,000 or more: what stands there isn't said.
  if (worth >= 20000 && /^(?:1|4|5|6)\d\d$/.test(code)) return ['property', null];
  return /VACANT/.test(words) ? ['parcel', null] : ['other', null];
}

module.exports = oneLayer({
  fips: FIPS, state: 'OR', name: COUNTY, publisher: COUNTY, dataset: 'tax lots', source: 'or-klamath',
  layer: 'https://services.arcgis.com/H6Mh1bySxR4oHx6x/arcgis/rest/services/KC_Taxlots/FeatureServer/1',
  columns: ['PROP_ID', 'MTL', 'SITUS_ADDRESS', 'SITUSCITY', 'SITUSZIP', 'ACREAGE', 'GIS_Acres', 'LND_APPR', 'IMP_APPR', 'Tot_Appr', 'PROP_CLASS', 'PCLSD', 'SALE_PRICE', 'SALE_DATE', 'SALEBK', 'YRBLT', 'BEDRMS', 'BATH', 'FINSQFT', 'SUBDIVISION'],
  read: { pageSize: 1000 },
  least: 25000,
  key: (row) => row.MTL,
  record: (row, { today, rows }) => {
    const line = word(row.SITUS_ADDRESS);
    const address = /^[1-9]/.test(line || '') ? parse(line) : null;
    if (!address?.name) return null;
    const code = String(row.PROP_CLASS ?? '').trim();
    const words = (word(row.PCLSD) || '').toUpperCase();
    const [kind, homeType] = useOf(code, words, address.unit, Boolean(positive(row.FINSQFT)), row.IMP_APPR);
    const home = kind === 'property' || kind === 'unit';
    const facts = { parcel_number: String(row.MTL).trim(), county: COUNTY, fips: FIPS };
    put(facts, 'address_on_record', onRecord(line));
    put(facts, 'land_use', words.replace(/\bMFS\b/, 'MANUFACTURED HOME') || null);
    put(facts, 'county_use_code', code || null);
    if (home || kind === 'building') {
      put(facts, 'year_built', year(row.YRBLT));
      put(facts, home ? 'living_sqft' : 'gross_sqft', positive(row.FINSQFT));
    }
    if (home) {
      put(facts, 'bedrooms', inRange(row.BEDRMS, 15));
      Object.assign(facts, bathFacts(positive(row.BATH), 12));
    }
    let mapped = {};
    if (kind !== 'unit' && code !== '102') {
      const [stated, drawn] = [positive(row.ACREAGE), positive(row.GIS_Acres)];
      if (stated) facts.lot_acres = stated;
      else if (drawn > 0.005) {
        facts.lot_acres = Math.round(drawn * 10000) / 10000;
        mapped = mapLot(facts, 'lot_acres');
      }
    }
    put(facts, 'market_value', positive(row.Tot_Appr));
    put(facts, 'market_land_value', positive(row.LND_APPR));
    put(facts, 'market_building_value', positive(row.IMP_APPR));
    const sold = row.SALE_DATE ? isoDate(row.SALE_DATE) : null;
    if (sold && sold <= today && isHomeSale(row.SALE_PRICE)) {
      facts.sale_price = Number(row.SALE_PRICE);
      facts.sale_date = sold;
      const deed = word(row.SALEBK)?.replace(/\s+/g, ' ');
      if (deed) {
        facts.sale_document = deed;
        // One deed for several lots gives each the whole price.
        if (!rows.deeds) rows.deeds = [...rows.values()].reduce((held, other) => held.set(word(other.SALEBK)?.replace(/\s+/g, ' '), (held.get(word(other.SALEBK)?.replace(/\s+/g, ' ')) || 0) + 1), new Map());
        if (rows.deeds.get(deed) > 1) facts.sale_parcels = rows.deeds.get(deed);
      }
    }
    return { id: `pp:${kind}:${FIPS}:${facts.parcel_number}`, kind, home_type: homeType, address: { ...address, city: (word(row.SITUSCITY) || '').toUpperCase(), zip: zipCode(row.SITUSZIP) || '' }, facts, ...mapped };
  },
  facts: { year_built: 'YRBLT', living_sqft: 'FINSQFT', gross_sqft: 'FINSQFT', bedrooms: 'BEDRMS', bathrooms: 'BATH', lot_acres: ['ACREAGE', 'GIS_Acres'], market_value: 'Tot_Appr', market_land_value: 'LND_APPR', market_building_value: 'IMP_APPR', sale_price: 'SALE_PRICE', sale_date: 'SALE_DATE' },
});
