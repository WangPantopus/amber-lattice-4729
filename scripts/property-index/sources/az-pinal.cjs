'use strict';
// Pinal County, Arizona (Casa Grande, San Tan Valley, Apache Junction): the Assessor's parcels as the City of Maricopa published them for the whole county in
// August 2026, credited to the Assessor's cartographers. Its terms: check it yourself, not a survey, and the user answers for how it's passed on;
// no limit on reuse (read December 22, 2026). Address, use, year built, floor area, stories, full cash value (the Assessor's market value), lot
// and last sale. No bedrooms or baths. The layer's property class says whether an owner lives in the home, so it's never asked for, nor are owner,
// postal and taxable value columns.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { positive, word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['04021', 'Pinal County'];

// "123 W MAIN ST SAN TAN VALLEY, AZ 85140": the county's post offices, the longer names first.
const TOWNS = ['SAN TAN VALLEY', 'APACHE JUNCTION', 'ARIZONA CITY', 'CHANDLER HEIGHTS', 'CASA GRANDE', 'GOLD CANYON', 'QUEEN CREEK', 'QUEEN VALLEY', 'VALLEY FARMS', 'SADDLEBROOKE', 'DUDLEYVILLE', 'SAN MANUEL', 'ORO VALLEY', 'CASA BLANCA', 'RED ROCK', 'MARICOPA', 'FLORENCE', 'COOLIDGE', 'STANFIELD', 'WINKELMAN', 'SUPERIOR', 'BAPCHULE', 'SACATON', 'PICACHO', 'MAMMOTH', 'CATALINA', 'KEARNY', 'ORACLE', 'MARANA', 'TUCSON', 'HAYDEN', 'ELOY', 'MESA', 'GILBERT', 'CHANDLER'];
function siteOf(text) {
  const [, before, zip = ''] = /^(\d.*?),? +AZ *(\d{5})?/.exec(String(text ?? '').toUpperCase().replace(/\s+/g, ' ').trim()) || [];
  const town = before && TOWNS.find((name) => before.endsWith(` ${name}`));
  return town ? { line: before.slice(0, -town.length).trim().replace(/,$/, ''), city: town, zip } : {};
}
const HOMES = { Residential: ['property', 'house'], 'Mobile Home': ['property', 'mobile_home'], Townhouse: ['property', 'townhouse'], Duplex: ['building', 'multi_unit'], Triplex: ['building', 'multi_unit'], 'Multiple Unit': ['building', 'apartment'] };
const WORDS = { house: 'Single-family home', mobile_home: 'Manufactured home', townhouse: 'Townhouse', condo: 'Condominium', multi_unit: 'Two to four homes', apartment: 'Apartments' };

module.exports = oneLayer({
  fips: FIPS, state: 'AZ', name: COUNTY, publisher: 'Pinal County Assessor and the City of Maricopa', dataset: 'parcels, August 2026', source: 'az-pinal',
  layer: 'https://services7.arcgis.com/MlfUGd2UJYefAS7v/arcgis/rest/services/TaxParcel_8_26/FeatureServer/0',
  columns: ['PARCELID', 'SITEADDRES', 'USEDSCRP', 'FLOORCOUNT', 'RESFLRAREA', 'RESYRBLT', 'RESSTRTYP', 'LNDVALUE', 'CNTASSDVAL', 'GROSSSF', 'SALEDATE', 'SALEPRICE', 'RECEPTIONN'],
  read: { oid: 'FID' },
  least: 190000,
  // The next one is posted as a new layer.
  stale_after_days: 730,
  key: (row) => row.PARCELID,
  record: (row, { today, rows }) => {
    const { line, city, zip } = siteOf(row.SITEADDRES);
    const type = word(row.RESSTRTYP);
    const kind = (unit) => {
      if (type === 'Condo') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
      // A building of the commercial kind on land used for homes: apartments, or a house made into something else. Which isn't said.
      if (type === 'Commercial' && row.USEDSCRP === 'Residential') return [unit ? 'unit' : 'property', null];
      return HOMES[type] || (!type && row.USEDSCRP === 'Vacant Land' ? ['parcel', null] : ['other', null]);
    };
    const [what, home] = kind('1');
    // One deed for several parcels gives each the whole price.
    if (!rows.deeds) {
      rows.deeds = new Map();
      for (const other of rows.values()) if (word(other.RECEPTIONN)) rows.deeds.set(word(other.RECEPTIONN), (rows.deeds.get(word(other.RECEPTIONN)) || 0) + 1);
    }
    const deed = word(row.RECEPTIONN);
    const made = homeRecord({
      fips: FIPS, county: COUNTY, number: row.PARCELID, line, city, zip, kind, words: WORDS[home] || (what === 'parcel' ? 'Vacant land' : null),
      year: row.RESYRBLT, sqft: row.RESFLRAREA, stories: row.FLOORCOUNT, market: row.CNTASSDVAL, land: row.LNDVALUE, building: positive(row.CNTASSDVAL) > positive(row.LNDVALUE) ? row.CNTASSDVAL - row.LNDVALUE : null, sqftLot: row.GROSSSF, shared: type === 'Condo',
      sale: { price: row.SALEPRICE, date: row.SALEDATE, deed },
    }, today);
    if (made?.facts.sale_price && rows.deeds.get(deed) > 1) made.facts.sale_parcels = rows.deeds.get(deed);
    return made;
  },
  facts: { year_built: 'RESYRBLT', living_sqft: 'RESFLRAREA', gross_sqft: 'RESFLRAREA', stories: 'FLOORCOUNT', market_value: 'CNTASSDVAL', market_land_value: 'LNDVALUE', market_building_value: ['CNTASSDVAL', 'LNDVALUE'], lot_sqft: 'GROSSSF', sale_price: 'SALEPRICE', sale_date: 'SALEDATE' },
});
