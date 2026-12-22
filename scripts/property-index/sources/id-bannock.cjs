'use strict';
// Bannock County, Idaho (Pocatello): the county GIS office's parcels with the Assessor's records, refreshed daily; no terms stated (read December 22, 2026).
// Idaho bars using a public record as a mailing list, which nothing here is. Address, year built, each floor's area, bedrooms and baths,
// market value and acres. The owner's name, address, city and ZIP columns and the tax charges are in the layer and never asked for.

const { oneLayer, homeRecord, inRange } = require('../lib/one-layer.cjs');
const { positive, put } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['16005', 'Bannock County'];
const FLOORS = ['BAS', 'FL1', 'FL2', 'FL3'];

/** A count on every floor added up. A few rows have a floor's area where its rooms go, and none of theirs is used. */
function onFloors(row, what, step) {
  const counts = FLOORS.map((floor) => Number(row[`${floor}_${what}`]) || 0);
  return counts.every((count) => count >= 0 && count <= 8 && Number.isInteger(count / step)) ? counts.reduce((sum, count) => sum + count, 0) : null;
}

module.exports = oneLayer({
  fips: FIPS, state: 'ID', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'id-bannock',
  layer: 'https://services6.arcgis.com/jEWFLsriO24ArCMH/arcgis/rest/services/Parcels_GDB/FeatureServer/0',
  columns: ['PARCEL_NO', 'SitusAddress', 'GIS_ACRES', 'YEAR_BUILT', 'BAS_SQFT', 'FIRST_SQFT', 'SECOND_SQF', 'THIRD_SQFT', 'BAS_BDR', 'BAS_BATH', 'FL1_BDR', 'FL1_BATH', 'FL2_BDR', 'FL2_BATH', 'FL3_BDR', 'FL3_BATH', 'CurMktValueLand', 'CurMktValueImpv', 'CurMktValue'],
  least: 25000,
  key: (row) => row.PARCEL_NO,
  record: (row, { today, pieces }) => {
    // "123 N MAIN ST, POCATELLO, ID 83201"
    const [, line, city, zip] = /^([^,]+), *([^,]+), *ID *(\d{5})?/i.exec(row.SitusAddress || '') || [];
    const [beds, baths] = [inRange(onFloors(row, 'BDR', 1), 12), inRange(onFloors(row, 'BATH', 0.25), 12)];
    const built = row.YEAR_BUILT > 1700 && row.YEAR_BUILT <= Number(today.slice(0, 4)) + 1;
    // No use code: a building with bedrooms is a home, and one without may be a shop.
    const kind = beds ? ['property', 'house'] : built ? ['property', null] : [row.CurMktValueImpv > 0 ? 'other' : 'parcel', null];
    const made = homeRecord({
      fips: FIPS, county: COUNTY, number: row.PARCEL_NO, line, city, zip, kind: () => kind, words: beds ? 'Residential' : kind[0] === 'parcel' ? 'Vacant land' : null,
      year: built ? row.YEAR_BUILT : null, sqft: ['FIRST_SQFT', 'SECOND_SQF', 'THIRD_SQFT'].reduce((sum, floor) => sum + (positive(row[floor]) || 0), 0), beds, baths,
      market: row.CurMktValue, land: row.CurMktValueLand, building: row.CurMktValueImpv, drawnAcres: pieces === 1 ? row.GIS_ACRES : null,
    }, today);
    if (made && beds) put(made.facts, 'basement_sqft', positive(row.BAS_SQFT));
    return made;
  },
  facts: { year_built: 'YEAR_BUILT', living_sqft: ['FIRST_SQFT', 'SECOND_SQF', 'THIRD_SQFT'], basement_sqft: 'BAS_SQFT', bedrooms: ['BAS_BDR', 'FL1_BDR', 'FL2_BDR', 'FL3_BDR'], bathrooms: ['BAS_BATH', 'FL1_BATH', 'FL2_BATH', 'FL3_BATH'], market_value: 'CurMktValue', market_land_value: 'CurMktValueLand', market_building_value: 'CurMktValueImpv', lot_acres: 'GIS_ACRES' },
});
