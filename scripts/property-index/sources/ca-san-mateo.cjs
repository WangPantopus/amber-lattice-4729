'use strict';
// San Mateo County, California (Daly City, San Mateo, Redwood City): the county GIS office's active parcels, posted every day, with each one's address; its address list, with units
// and ZIPs; and the Assessor's use words from the county map app's 2020 copy. No terms stated on any (read December 22, 2026). Address, kind and a lot measured from the parcel
// map. No values, year built, size, bedrooms or sales, which the Assessor sells for $305 a file. Owner columns are never asked for.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { oneLayer } = require('../lib/one-layer.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressesByParcel } = require('../lib/address-lists.cjs');
const { word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['06081', 'San Mateo County'];
const HOST = 'https://gis.smcgov.org/maps/rest/services/';

const KINDS = {
  'Single Family Residence': ['property', 'house'], 'SFR, Under 5 Acres': ['property', 'house'], 'Residential Condo': ['unit', 'condo'], Mobilehome: ['property', 'mobile_home'], Duplex: ['building', 'multi_unit'], Triplex: ['building', 'multi_unit'], Fourplex: ['building', 'multi_unit'],
  'SFR converted to 2 units': ['building', 'multi_unit'], 'More than 1 detached living unit': ['property', null], 'Residential; Combination of Unit Types': ['property', null], 'Five or More Units': ['building', 'apartment'],
};
const kindOf = (use, unit) => {
  const kind = KINDS[use];
  if (kind) return kind[1] === 'condo' && !unit ? ['property', 'townhouse'] : kind;
  if (/^Vacant/.test(use || '')) return ['parcel', null];
  // Drawn since 2020: what stands there isn't said.
  return use ? ['other', null] : ['property', null];
};

const uses = new Map();
let addresses = null;
module.exports = oneLayer({
  fips: FIPS, state: 'CA', name: COUNTY, publisher: COUNTY, dataset: 'active parcels and addresses', source: 'ca-san-mateo',
  layer: `${HOST}ACRE/ACTIVE_PARCELS/MapServer/0`,
  columns: ['APN', 'SITUS_ADDR', 'SITUS_BOX', 'SITUS_CITY', 'SHAPE.STArea()'],
  read: { pageSize: 1000 },
  least: 190000,
  before: async (work) => {
    const dir = path.join(work, 'ca-san-mateo');
    addresses = await addressesByParcel(path.join(dir, 'addresses.jsonl.gz'), 'https://services.arcgis.com/yq3FgOI44hYHAFVZ/arcgis/rest/services/Master_Address_Dataset/FeatureServer/0', {
      // "123 MAIN ST, DALY CITY, CA 94014"
      columns: ['APN', 'FULL_ADDR', 'UNIT_NUM', 'CITY', 'ZIPCODE'], parcel: (row) => row.APN, least: 180000, address: (row) => ({ line: String(row.FULL_ADDR || '').split(',')[0], unit: row.UNIT_NUM, city: row.CITY, zip: row.ZIPCODE }),
    });
    uses.clear();
    for await (const row of cached(path.join(dir, 'uses.jsonl.gz'), () => layerRows(`${HOST}WEBAPPS/COUNTY_SAN_MATEO/MapServer/0`, ['APN', 'PUC_DESC'], { pageSize: 1000 }))) uses.set(row.APN, word(row.PUC_DESC));
    if (uses.size < 200000) throw new Error('San Mateo\'s use words are no longer all there');
  },
  key: (row) => row.APN,
  record: (row, { today, pieces }) => {
    const use = uses.get(row.APN);
    const own = [{ line: String(row.SITUS_ADDR || '').split(',')[0], unit: row.SITUS_BOX, city: row.SITUS_CITY }];
    // The county's state plane system is in feet.
    return parcelRecords({ fips: FIPS, county: COUNTY, number: row.APN, kind: (unit) => kindOf(use, unit), words: use, drawnSqft: pieces === 1 ? row['SHAPE.STArea()'] : null, shared: use === 'Residential Condo' }, addresses.get(row.APN) || own, today);
  },
  facts: { lot_sqft: 'SHAPE.STArea()' },
});
