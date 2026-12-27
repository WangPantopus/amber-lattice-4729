'use strict';
// Spartanburg County, South Carolina (Spartanburg, Boiling Springs, Greer): the county's parcels with the Assessor's record of each building, copied nightly to its map
// server. The layer states no terms (read December 22, 2026); the county's own website turns scripts away, so nothing on it is read. Address, use, year built,
// bedrooms, baths, stories, acres and the Assessor's market values. No living area (its column is empty) and no sale prices. One address in five has no ZIP, and takes
// that of the nearest parcel with one. The owner's name and address, and the columns that say who lives there (assessment, taxable value, homestead), are never asked for.

const path = require('node:path');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { cached } = require('../lib/services.cjs');
const { zipCode } = require('../lib/addresses.cjs');
const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['45083', 'Spartanburg County'];

const BUILDINGS = {
  'SINGLE FAM': ['property', 'house'], 'DWG-CONV': ['property', 'house'], 'MOBILE HOME': ['property', 'mobile_home'], TOWNHOUSE: ['property', 'townhouse'], CONDOS: ['unit', 'condo'],
  DUPLEX: ['building', 'multi_unit'], TRIPLEX: ['building', 'multi_unit'], QUADPLEX: ['building', 'multi_unit'], 'APTS-MULTI': ['building', 'apartment'],
};
const lineOf = (row) => [row.StreetNumber, row.StreetHalf, row.StreetDirection, row.StreetName].map((part) => String(part ?? '').trim()).filter(Boolean).join(' ');

/** The parcels that have a ZIP, for the ones that don't. */
async function withZips(work) {
  const listed = [];
  for await (const row of cached(path.join(work, 'sc-spartanburg', 'parcels.jsonl.gz'), () => { throw new Error('Spartanburg\'s parcels haven\'t been read'); })) {
    const address = parse(lineOf(row));
    const zip = zipCode(row.StreetZip);
    if (address?.name && zip && row.centroid) listed.push({ ...address, zip, city: String(row.StreetCommunity || '').trim().toUpperCase(), x: row.centroid[0], y: row.centroid[1] });
  }
  return listed;
}

module.exports = oneLayer({
  fips: FIPS, state: 'SC', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'sc-spartanburg',
  layer: 'https://maps.spartanburgcounty.org/server/rest/services/GIS/CAMA_Parcels/FeatureServer/0',
  columns: ['MAPNUMBER', 'CardCount', 'Acreage', 'BuildingType', 'CurrentAppraisedLandValue', 'CurrentAppraisedBuildingValue', 'YearBuilt', 'LandUse', 'StoryHeight', 'FullBaths', 'HalfBaths', 'BedRooms', 'StreetNumber', 'StreetHalf', 'StreetDirection', 'StreetName', 'StreetLot',
    'StreetCommunity', 'StreetZip'],
  least: 150000,
  place: withZips,
  areas: '3361',
  key: (row) => row.MAPNUMBER,
  record: (row, { today }) => {
    const type = String(row.BuildingType || '').trim();
    const [kind, home] = BUILDINGS[type] || (type ? ['other', null] : ['parcel', null]);
    // A parcel with several buildings has one of them in its row.
    const alone = !(row.CardCount > 1);
    const [land, building] = [row.CurrentAppraisedLandValue || 0, row.CurrentAppraisedBuildingValue || 0];
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.MAPNUMBER, line: lineOf(row), unit: row.StreetLot, city: row.StreetCommunity, zip: row.StreetZip, kind: (unit) => (home === 'condo' && !unit ? ['property', 'townhouse'] : kind === 'parcel' && building ? [building >= 20000 && /RESID|MOBILE HOME LOT|FARM|UNDEVELOPED/i.test(row.LandUse || '') ? 'property' : 'other', null] : [kind, home]),
      words: String(row.LandUse || '').replace('COMMERCIIAL', 'COMMERCIAL').replace('BUSINEESS', 'BUSINESS'),
      ...(alone ? { year: row.YearBuilt, stories: row.StoryHeight, beds: row.BedRooms, full: row.FullBaths, half: row.HalfBaths } : {}),
      market: land + building, land, building, acres: row.Acreage, drawnSqft: row.area, shared: home === 'condo',
    }, today);
  },
  facts: {
    year_built: 'YearBuilt', stories: 'StoryHeight', bedrooms: 'BedRooms', full_baths: 'FullBaths', half_baths: 'HalfBaths', market_value: ['CurrentAppraisedLandValue', 'CurrentAppraisedBuildingValue'], market_land_value: 'CurrentAppraisedLandValue',
    market_building_value: 'CurrentAppraisedBuildingValue', lot_acres: 'Acreage',
  },
});
