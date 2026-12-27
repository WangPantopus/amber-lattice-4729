'use strict';
// Jefferson County, Missouri (Arnold, Festus, Imperial): the county's zoning parcels, which carry each one's address, kind of building, year built and acres. The layer states
// no terms; the Assessor's fuller file (living area, values), which is sold, lets a buyer make commercial products from it (read December 22, 2026). No values,
// size, bedrooms or baths. Owner and mailing columns are never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['29099', 'Jefferson County'];

const BUILDINGS = {
  Dwelling: ['property', 'house'], 'Mobile Home': ['property', 'mobile_home'], 'Attached Home': ['property', 'townhouse'], 'Apts., 4 units or less': ['building', 'multi_unit'], 'Apts., 5 units or more': ['building', 'apartment'], 'Vacant Land': ['parcel', null],
};
const WORDS = { house: 'Single-family home', mobile_home: 'Manufactured home', townhouse: 'Attached home', multi_unit: 'Two to four homes', apartment: 'Apartments' };

module.exports = oneLayer({
  fips: FIPS, state: 'MO', name: COUNTY, publisher: COUNTY, dataset: 'parcels and zoning', source: 'mo-jefferson',
  layer: 'https://services1.arcgis.com/Ur3TPhgM56qvxaar/arcgis/rest/services/UDO_Zoning/FeatureServer/1',
  columns: ['Parcel_Devnet', 'Site_Address', 'Zoning', 'Classification', 'Occupancy', 'Principal_Building_Year_Built', 'Acres'],
  // The state plane system, in feet, as Esri numbers it.
  areas: '102696',
  read: { pageSize: 1000 },
  least: 75000,
  key: (row) => row.Parcel_Devnet,
  record: (row, { today }) => {
    // "123  MAIN ST   63010": the ZIP ends the line.
    const [, line, zip] = /^(.*?)(?:\s+(\d{5}))?\s*$/.exec(String(row.Site_Address || ''));
    // Two or three homes under one roof, in the county's classes: "Duplex", "Condo one common wall".
    const kind = /^(?:Duplex|Triplex|Quadplex)$/.test(row.Classification || '') ? ['building', 'multi_unit'] : BUILDINGS[row.Occupancy] || ['other', null];
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.Parcel_Devnet, line, zip, kind: () => kind, words: WORDS[kind[1]] || (kind[0] === 'parcel' ? 'Vacant land' : row.Classification), zoning: row.Zoning,
      year: row.Principal_Building_Year_Built, acres: row.Acres, drawnSqft: row.area,
    }, today);
  },
  facts: { year_built: 'Principal_Building_Year_Built', lot_acres: 'Acres', zoning: 'Zoning' },
});
