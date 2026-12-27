'use strict';
// Sarpy County, Nebraska (Papillion, Bellevue): the county's own tax parcels, to whose data it has waived all rights as far as the law allows (Sarpy County
// Open Data Bank; read December 22, 2026). Address, use, year built, floor area, land and building values (Nebraska assesses homes at full value) and
// acres. No bedrooms or baths. The owner's name and postal columns are in the layer and never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['31153', 'Sarpy County'];

module.exports = oneLayer({
  fips: FIPS, state: 'NE', name: COUNTY, publisher: COUNTY, dataset: 'tax parcels', source: 'ne-sarpy',
  layer: 'https://geodata.sarpy.gov/arcgis/rest/services/Cadastral/LandRecordsSearch/MapServer/5',
  columns: ['PARCELID', 'SITEADDRESS', 'USECD', 'RESFLRAREA', 'RESYRBLT', 'BUILDING', 'LNDVALUE', 'IMPVALUE', 'CNTASSDVAL', 'ACREAGE'],
  least: 65000,
  key: (row) => row.PARCELID,
  record: (row, { today, pieces }) => {
    // "123 MAIN ST  PAPILLION NE 68046": two spaces before the town.
    const [, line, city, zip] = /^(\S.*?) {2,}(\S.*?) NE (\d{5})/.exec(String(row.SITEADDRESS || '').trim()) || [];
    // The assessor's building classes: R a home, A a farm's, M a manufactured home, C a business. A lot's use alone doesn't make it a home.
    const type = /^([A-Z])/.exec(String(row.BUILDING || '').trim())?.[1];
    const built = row.RESYRBLT > 0;
    const kind = () => {
      if (type === 'M') return ['property', 'mobile_home'];
      if (built && (type === 'R' || type === 'A')) return ['property', 'house'];
      // Uses 1, 4 and 7 are homes', farms' and empty lots; with a building that has no class but is worth $20,000 or more, what stands there isn't said.
      if (!type && /^[147]/.test(row.USECD || '')) return [row.IMPVALUE >= 20000 ? 'property' : 'parcel', null];
      return ['other', null];
    };
    const [what, home] = kind();
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.PARCELID, line, city, zip, kind, words: { house: 'Single-family home', mobile_home: 'Manufactured home' }[home] || (what === 'parcel' ? 'Vacant land' : null), code: row.USECD,
      year: row.RESYRBLT, sqft: row.RESFLRAREA, market: row.CNTASSDVAL, land: row.LNDVALUE, building: row.IMPVALUE, drawnAcres: pieces === 1 ? row.ACREAGE : null,
    }, today);
  },
  facts: { year_built: 'RESYRBLT', living_sqft: 'RESFLRAREA', market_value: 'CNTASSDVAL', market_land_value: 'LNDVALUE', market_building_value: 'IMPVALUE', lot_acres: 'ACREAGE', county_use_code: 'USECD' },
});
