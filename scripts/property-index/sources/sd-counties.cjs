'use strict';
// South Dakota's three largest counties (the first two read December 22, 2026):
//   Pennington (Rapid City): the Rapid City and Pennington County open data site's tax parcels and address points, "as is", for the user to judge, with no limit on use.
//     Address, market values and acres. No use: its land code splits houses worth the same in two, and may say which are their owners', so it's never asked for
//   Minnehaha (Sioux Falls): the City of Sioux Falls' addresses and parcels, CC BY 4.0, credited on the data sources page, with kind of home, year built and lot, and the
//     county's own parcels outside the city, "as is", with address and lot. The county's values are left out: most say 2012, and the city's copy doesn't say when
//   Lincoln (Sioux Falls' south, Harrisburg, Tea, Canton; read December 23, 2026): the city's, as in Minnehaha, and the county's own parcels outside it, "for reference", with address and lot. The county's
//     classes say which homes are their owners', and its values come by class, so neither is asked for
// No size, bedrooms, baths or sales. Owner, mailing and owner-occupied columns are never asked for.

const path = require('node:path');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { layerRows, cached } = require('../lib/services.cjs');
const { cachedLayer } = require('../lib/tables.cjs');
const { zipCode } = require('../lib/addresses.cjs');
const { word } = require('../lib/values.cjs');
const { severalLayers, homeRecord } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const SIOUX_FALLS = 'https://gis.siouxfalls.gov/arcgis/rest/services/Data/Property/MapServer/';

/** Rapid City and Pennington County's address points, for a parcel's ZIP and town. */
async function rapidCityPoints(work) {
  const listed = [];
  for await (const row of cachedLayer(path.join(work, 'sd-counties', '46103', 'points.jsonl'), 'https://gis.rcgov.org/server/rest/services/OpenData/Addressing/FeatureServer/0', ['Address', 'City', 'ZIP'], { points: true })) {
    const address = parse(row.Address || '');
    if (address?.name && zipCode(row.ZIP) && Number.isFinite(row._lng)) listed.push({ ...address, zip: zipCode(row.ZIP), city: word(row.City)?.toUpperCase(), x: row._lng, y: row._lat });
  }
  return listed;
}

/** Sioux Falls' addresses by parcel, the part of the city in one county. */
const cityAddresses = new Map();
const readCity = (fips, county, least) => async (work) => {
  cityAddresses.clear();
  const where = `COUNTY = '${county}' AND STATUS = 'Current'`;
  for await (const row of cached(path.join(work, 'sd-counties', fips, 'addresses.jsonl.gz'), () => layerRows(`${SIOUX_FALLS}0`, ['TAG', 'ADDRESS', 'ADDRESSNUM_SUF', 'UNITTYPE', 'ZIPCODE', 'YEARBUILT'], { where, pageSize: 1000 }))) {
    if (!cityAddresses.has(row.TAG)) cityAddresses.set(row.TAG, []);
    cityAddresses.get(row.TAG).push({ line: row.ADDRESS, unit: /^(?:UNIT|APT)$/.test(row.UNITTYPE || '') ? row.ADDRESSNUM_SUF : '', city: 'SIOUX FALLS', zip: row.ZIPCODE, year: row.YEARBUILT });
  }
  if (cityAddresses.size < least) throw new Error('Sioux Falls\' address list is no longer all there');
};

// The city's words for what stands on a parcel: "11 - Single-Family".
function cityKind(activity, unit) {
  const code = Number(String(activity || '').slice(0, 2));
  if (code === 11) return ['property', 'house'];
  if (code === 12) return ['building', 'multi_unit'];
  if (code === 13) return ['property', 'mobile_home'];
  if (code === 15) return ['property', 'townhouse'];
  if (/^2\d - Multi-Family/.test(activity || '')) return ['building', 'apartment'];
  if (/Condo/i.test(activity || '')) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  return /^9\d/.test(activity || '') ? ['parcel', null] : ['other', null];
}

/** The city's part of one county: its parcels with their kind, and their addresses with year built. */
const cityOf = (fips, county, least) => ({
  fips, state: 'SD', name: `${county} County`, publisher: `City of Sioux Falls and ${county} County`, dataset: 'parcels and addresses (the City\'s: CC BY 4.0)',
  layer: `${SIOUX_FALLS}1`,
  columns: ['TAG', 'ACTIVITY', 'SQFT'],
  read: { where: `COUNTY = '${county}'`, pageSize: 1000, outlines: true },
  least,
  zones: () => censusZones('570', '571'),
  key: (row) => row.TAG,
  record: (row, { today }) => {
    const here = cityAddresses.get(row.TAG) || [];
    const activity = word(row.ACTIVITY);
    return parcelRecords({
      fips, county: `${county} County`, number: row.TAG, kind: (unit) => cityKind(activity, unit), words: activity?.replace(/^\d+ - /, ''), year: here[0]?.year, sqftLot: row.SQFT,
    }, here, today);
  },
});

module.exports = severalLayers('sd-counties', [
  {
    fips: '46103', state: 'SD', name: 'Pennington County', publisher: 'Pennington County and Rapid City', dataset: 'tax parcels',
    layer: 'https://gis.rcgov.org/server/rest/services/OpenData/TaxParcels/FeatureServer/0',
    columns: ['TaxID', 'PropAddress', 'Acres', 'ValueNAStructure', 'ValueAgStructure', 'ValueLand', 'ValueTotal'],
    least: 38000,
    place: rapidCityPoints,
    key: (row) => row.TaxID,
    record: (row, { today }) => {
      const building = (row.ValueNAStructure || 0) + (row.ValueAgStructure || 0);
      const kind = [building ? 'property' : 'parcel', null];
      return homeRecord({
        fips: '46103', county: 'Pennington County', number: row.TaxID, line: row.PropAddress, kind: () => kind, words: building ? null : 'Vacant land', market: row.ValueTotal, land: row.ValueLand, building, acres: row.Acres,
      }, today);
    },
    facts: { market_value: 'ValueTotal', market_land_value: 'ValueLand', market_building_value: ['ValueNAStructure', 'ValueAgStructure'], lot_acres: 'Acres' },
  },
  {
    ...cityOf('46099', 'Minnehaha', 60000),
    before: readCity('46099', 'Minnehaha', 40000),
    finish: async (records, { work, today }) => {
      const seen = new Set(records.map(({ facts }) => facts.parcel_number));
      for await (const row of cached(path.join(work, 'sd-counties', '46099', 'outside.jsonl.gz'), () => layerRows('https://gis.minnehahacounty.gov/minnemap/rest/services/OpenData/MinnehahaCountyParcels/MapServer/0', ['TAG', 'FULL_ADDRESS', 'CITY', 'MRBDVC', 'TOTAL_ACREAGE'], { pageSize: 1000, centroids: '4326', outlines: true }))) {
        if (!row.TAG || seen.has(row.TAG)) continue;
        seen.add(row.TAG);
        // Its building value, whatever its year, tells a home from land.
        const kind = row.MRBDVC > 0 ? ['property', null] : ['parcel', null];
        const made = homeRecord({ fips: '46099', county: 'Minnehaha County', number: row.TAG, line: row.FULL_ADDRESS, city: row.CITY, kind: () => kind, words: kind[0] === 'parcel' ? 'Vacant land' : null, acres: row.TOTAL_ACREAGE }, today);
        if (made) records.push(Object.assign(made, row.centroid ? { point: row.centroid } : {}));
      }
    },
    facts: { year_built: 'YEARBUILT', lot_sqft: 'SQFT', lot_acres: 'TOTAL_ACREAGE' },
  },
  {
    ...cityOf('46083', 'Lincoln', 12300),
    before: readCity('46083', 'Lincoln', 11000),
    // The county's own parcels, whose numbers aren't the city's: one at an address the city gave is the city's.
    finish: async (records, { work, today }) => {
      const at = ({ address }) => `${address.number}|${address.name}|${address.zip}`;
      const seen = new Set(records.map(at));
      const numbers = new Set();
      const own = { pageSize: 1000, oid: 'Parcel.OBJECTID', centroids: '4326', outlines: true };
      const columns = ['Parcel.PID', 'Parcel.Address', 'Parcel.PO_Zip', 'Parcel.SqFtCalc', 'GIS_Parcels.ReAcres', 'GIS_Parcels.SqFeet'];
      for await (const row of cached(path.join(work, 'sd-counties', '46083', 'outside.jsonl.gz'), () => layerRows('https://gis.lincolncountysd.gov/arcgis/rest/services/ParcelRelate/MapServer/0', columns, own))) {
        const number = String(row['Parcel.PID'] ?? '').trim();
        if (!number || numbers.has(number)) continue;
        numbers.add(number);
        const [, city, zip] = /^(.*?)\s*-\s*(\d{5})/.exec(row['Parcel.PO_Zip'] || '') || [];
        const made = homeRecord({
          fips: '46083', county: 'Lincoln County', number, line: row['Parcel.Address'], city, zip, kind: () => ['property', null], sqftLot: row['GIS_Parcels.SqFeet'], acres: row['GIS_Parcels.ReAcres'], drawnSqft: row['Parcel.SqFtCalc'],
        }, today);
        if (made && !seen.has(at(made))) records.push(Object.assign(made, row.centroid ? { point: row.centroid } : {}));
      }
    },
    facts: { year_built: 'YEARBUILT', lot_sqft: ['SQFT', 'GIS_Parcels.SqFeet', 'Parcel.SqFtCalc'], lot_acres: 'GIS_Parcels.ReAcres' },
  },
]);
