'use strict';
// Lexington County, South Carolina: the county's own parcel layer, the one its public map draws, with each parcel's building characteristics, market
// value and last sale. The service states no terms; the county's GIS disclaimer gives the data as general information without warranty and sets no
// limit on use (read December 22, 2026). The county also sells its map layers. Year built, living area, bedrooms, baths, stories, heating, walls,
// acres, value and sale. The assessed value, the assessment ratio, the legal residence, homestead and exemption columns all say whether the owner
// lives there, and are never asked for; nor are owner and mailing columns.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { streetParts, year, isoDate, zipCode, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { isHomeSale } = require('../lib/sales.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { mapLot } = require('../lib/held.cjs');
const { log } = require('../lib/log.cjs');

const FIPS = '45063';
const COUNTY = 'Lexington County';
const LAYER = 'https://maps.lex-co.com/agstserver/rest/services/Property/MapServer/4';
const COLUMNS = ['TMS', 'Legal_Area', 'Calc_Area', 'PropAddr_Num', 'PropAddr_Str', 'PropAddr_Suf', 'PropAddr2', 'PropAddr_City', 'PropAddr_Zip', 'PropTypeCode', 'PropTypeDesc', 'Acres', 'Zoning', 'HeatDesc', 'Nbr_Bedroom', 'Nbr_FullBath', 'Nbr_HalfBath',
  'ConstDesc', 'Stories', 'Pool', 'SqftLA', 'YearBuilt', 'CAMA_DeedBook', 'CAMA_DeedPage', 'Valid', 'SaleDate', 'SalePrice', 'TaxYearValues', 'MktTotal'];

// The county's property types. A home in a commercial zone, or with a second use, is a home where it has a living area.
const HOUSES = new Set(['1001', '1002', '1004', '1070', '1101', '1102']);
function useOf(code, unit, lived) {
  if (HOUSES.has(code)) return ['property', lived ? 'house' : null];
  if (code === '1010') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (code === '1040') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (code === '1072' || code === '1085') return ['property', 'mobile_home'];
  if (code === '1008' || code === '1077') return ['building', 'multi_unit'];
  if (code === '1041') return ['building', 'apartment'];
  return /^000[124]$/.test(code) ? ['parcel', null] : ['other', null];
}

const inRange = (value, most) => {
  const count = positive(value);
  return count && count <= most ? count : null;
};

function fromRow(row, today, together) {
  const parcel = word(row.TMS);
  const number = word(row.PropAddr_Num);
  const name = word(row.PropAddr_Str)?.toUpperCase();
  if (!parcel || !name || !/^[1-9]/.test(number || '')) return null;
  // "UNIT 12B", "APT C"; a few hold a second street address, which isn't a unit.
  const unit = /^(?:UNIT|APT|BLDG|STE|#)\s*#?\s*([A-Z0-9-]+)$/.exec(String(row.PropAddr2 ?? '').trim().toUpperCase())?.[1] || '';
  const suffix = word(row.PropAddr_Suf)?.replace(/ and .*$/i, '') || ''; // "PARKWAY and PARKWAYS"
  const address = streetParts({ number, name, suffix, unit });
  if (!address) return null;
  const code = String(row.PropTypeCode ?? '').trim();
  const [kind, homeType] = useOf(code, address.unit, Boolean(positive(row.SqftLA)));
  const facts = { parcel_number: parcel, county: COUNTY, fips: FIPS };
  const home = kind === 'property' || kind === 'unit';
  put(facts, 'address_on_record', onRecord([number, name, suffix].filter(Boolean).join(' '), unit));
  put(facts, 'land_use', word(row.PropTypeDesc)?.replace(/\bMOBILE HOME C\/W REAL ESTATE RECORD\b/, 'MOBILE HOME'));
  put(facts, 'county_use_code', code || null);
  put(facts, 'zoning', word(row.Zoning));
  if (home || kind === 'building') {
    put(facts, 'year_built', year(row.YearBuilt));
    put(facts, home ? 'living_sqft' : 'gross_sqft', positive(row.SqftLA));
    put(facts, 'stories', inRange(row.Stories, 4));
    put(facts, 'exterior_walls', word(row.ConstDesc)?.replace(/ EXTERIOR$/, ''));
    const heat = word(row.HeatDesc);
    put(facts, 'heating', heat && !/^NO /.test(heat) ? 'Central' : null);
    put(facts, 'cooling', /\bAIR\b/.test(heat || '') ? 'Central' : null);
  }
  if (home) {
    put(facts, 'bedrooms', inRange(row.Nbr_Bedroom, 15));
    const [full, half] = [inRange(row.Nbr_FullBath, 12), inRange(row.Nbr_HalfBath, 6)];
    if (full) {
      facts.full_baths = full;
      facts.bathrooms = full + (half ? half * 0.5 : 0);
      put(facts, 'half_baths', half);
    }
    put(facts, 'pool', word(row.Pool) ? 'Yes' : null);
  }
  // A condominium's acres are the complex's. The deed's or plat's acres where the assessment has none, then the map's.
  let mapped = {};
  if (kind !== 'unit' && code !== '1040') {
    const drawn = positive(row.Calc_Area);
    const stated = [row.Acres, row.Legal_Area].map(positive).find((acres) => acres > 0.005 && (!drawn || (acres < drawn * 10 && acres > drawn / 10)));
    if (stated) facts.lot_acres = stated;
    else if (drawn > 0.005) {
      facts.lot_acres = Math.round(drawn * 10000) / 10000;
      mapped = mapLot(facts, 'lot_acres');
    }
  }
  put(facts, 'market_value', positive(row.MktTotal));
  if (facts.market_value) put(facts, 'value_year', positive(row.TaxYearValues));
  const sold = row.SaleDate ? isoDate(row.SaleDate) : null;
  const price = positive(row.SalePrice);
  if (row.Valid === 'VALID' && sold && sold <= today && isHomeSale(price)) {
    facts.sale_price = price;
    facts.sale_date = sold;
    const [book, page] = [word(row.CAMA_DeedBook), word(row.CAMA_DeedPage)];
    if (book && page) facts.sale_document = `${book}/${page}`;
    const parcels = together.get(facts.sale_document) || 1;
    if (parcels > 1) facts.sale_parcels = parcels;
    else facts.sale_market = true;
  }
  return { id: `pp:${kind}:${FIPS}:${parcel}`, kind, home_type: homeType, address: { ...address, city: (word(row.PropAddr_City) || '').toUpperCase(), zip: zipCode(row.PropAddr_Zip) || '' }, facts, ...mapped };
}

async function* build({ work, today }) {
  const rows = new Map();
  const together = new Map();
  for await (const row of cached(path.join(work, 'sc-lexington', 'parcels.jsonl.gz'), () => layerRows(LAYER, COLUMNS, { pageSize: 10000 }))) {
    if (rows.has(row.TMS)) continue;
    rows.set(row.TMS, row);
    const deed = `${word(row.CAMA_DeedBook)}/${word(row.CAMA_DeedPage)}`;
    if (row.Valid === 'VALID') together.set(deed, (together.get(deed) || 0) + 1);
  }
  const day = today.toISOString().slice(0, 10);
  const records = [...rows.values()].map((row) => fromRow(row, day, together)).filter(Boolean);
  log(`${COUNTY}: ${records.length} of ${rows.size} parcels have a street number`);
  if (records.length < 110000) throw new Error('The parcel layer no longer holds the county\'s addresses');
  for (const building of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(building);
  yield {
    fips: FIPS, state: 'SC', name: COUNTY, publisher: 'Lexington County', dataset: 'parcels', method: 'county', source: 'sc-lexington', as_of: day, stale_after_days: 450, records,
  };
}

module.exports = {
  build,
  dictionary: {
    layer: LAYER,
    facts: { year_built: 'YearBuilt', living_sqft: 'SqftLA', gross_sqft: 'SqftLA', bedrooms: 'Nbr_Bedroom', bathrooms: 'Nbr_FullBath + Nbr_HalfBath / 2', full_baths: 'Nbr_FullBath', half_baths: 'Nbr_HalfBath', stories: 'Stories', lot_acres: ['Acres', 'Legal_Area', 'Calc_Area'], market_value: 'MktTotal', sale_price: 'SalePrice', sale_date: 'SaleDate' },
  },
};
