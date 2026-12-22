'use strict';
// Horry County, South Carolina (Myrtle Beach, Conway): the layers the county GIS office's public parcel app draws, listed by the county itself, "as is", with no limit on use (read
// December 22, 2026): each parcel and condominium with the Assessor's market values and lot, and the county's street addresses, with ZIPs. No year built, size, bedrooms or prices.
// The county doesn't publish its use codes, so they're only read to tell a condominium, land and a business apart. Its other server also answers for a folder it calls closed, which
// isn't read. Owner columns and the assessed and taxable values, which say who lives there, are never asked for.

const path = require('node:path');
const { oneLayer } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressesByParcel } = require('../lib/address-lists.cjs');

const [FIPS, COUNTY] = ['45051', 'Horry County'];
const HOST = 'https://www.horrycounty.org/parcelapp/rest/services/HorryCountyGISApp/MapServer/';

/** A parcel type 1 or 5 with a building and no land is a condominium or a townhouse; codes from 200 are businesses and public places. */
function kindOf({ LandUseCode: code, PARCELTYPE: type, MarketLand: land, MarketImprv: building }, unit) {
  if (Number(code) >= 200) return ['other', null];
  if (!(building > 0)) return ['parcel', null];
  if (!(land > 0) && (type === 1 || type === 5)) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  return ['property', null];
}

let addresses = null;
module.exports = oneLayer({
  fips: FIPS, state: 'SC', name: COUNTY, publisher: COUNTY, dataset: 'parcels and addresses', source: 'sc-horry',
  layer: `${HOST}24`,
  columns: ['PIN', 'PARCELTYPE', 'LandUseCode', 'Acreage', 'MarketLand', 'MarketImprv', 'MarketProp', 'Shape.STArea()'],
  read: { pageSize: 1000 },
  least: 180000,
  before: async (work) => {
    addresses = await addressesByParcel(path.join(work, 'sc-horry', 'addresses.jsonl.gz'), `${HOST}42`, {
      // This table keeps the parcel's number as a figure: 12345678901.0.
      columns: ['PIN', 'ADDRESS', 'UNIT', 'ZIPCODE', 'POSTAL_CITY'], parcel: (row) => (row.PIN ? String(Math.round(Number(row.PIN))).padStart(11, '0') : null), least: 160000, read: { pageSize: 1000 },
      // One line holds a company's name.
      address: (row) => (/\bLLC\b/i.test(row.ADDRESS || '') ? null : { line: row.ADDRESS, unit: row.UNIT, city: row.POSTAL_CITY, zip: row.ZIPCODE }),
    });
  },
  key: (row) => row.PIN,
  record: (row, { today, pieces }) => {
    const [kind, home] = kindOf(row, '');
    return parcelRecords({
      fips: FIPS, county: COUNTY, number: row.PIN, kind: (unit) => kindOf(row, unit), words: { townhouse: 'Condominium or townhouse' }[home] || (kind === 'parcel' ? 'Vacant land' : null), market: row.MarketProp, land: row.MarketLand, building: row.MarketImprv,
      // The state plane system the map is drawn in is in feet.
      acres: row.Acreage, drawnSqft: pieces === 1 ? row['Shape.STArea()'] : null, shared: home === 'townhouse',
    }, addresses.get(String(row.PIN).trim()) || [], today);
  },
  facts: { market_value: 'MarketProp', market_land_value: 'MarketLand', market_building_value: 'MarketImprv', lot_acres: 'Acreage', lot_sqft: 'Shape.STArea()' },
});
