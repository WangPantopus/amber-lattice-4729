'use strict';
// Canyon County, Idaho (Nampa, Caldwell, Middleton): the Assessor's public tax parcels, refreshed every day, "at the user's risk" for anything but assessment and never for
// a mailing or telephone list (Idaho Code 74-120; read December 22, 2026). Address, acres and full cash value, which in Idaho is market value. What a parcel is used for
// isn't said, nor its year, size or rooms, which the county keeps behind a sign-in. ZIPs come from the Census Bureau's ZIP areas. The owner column is never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

const [FIPS, COUNTY] = ['16027', 'Canyon County'];
const TOWNS = { NA: 'NAMPA', CA: 'CALDWELL', MI: 'MIDDLETON', PA: 'PARMA', WI: 'WILDER', ME: 'MELBA', ST: 'STAR', GR: 'GREENLEAF', NO: 'NOTUS', KU: 'KUNA' };

module.exports = oneLayer({
  fips: FIPS, state: 'ID', name: COUNTY, publisher: 'Canyon County Assessor', dataset: 'public tax parcels', source: 'id-canyon',
  layer: 'https://maps.canyoncounty.id.gov/arcgisserver/rest/services/Assessor/CCPublicTaxparcels/MapServer/0',
  columns: ['ACCOUNT', 'ACRES', 'SiteAddress', 'SiteCity', 'FCVLand', 'FCVImp', 'FCVTotal'],
  read: { oid: 'OBJECTID_1', outlines: true },
  zones: () => censusZones('836'),
  least: 85000,
  key: (row) => row.ACCOUNT,
  record: (row, { today }) => homeRecord({
    fips: FIPS, county: COUNTY, number: row.ACCOUNT, line: row.SiteAddress, city: TOWNS[String(row.SiteCity || '').trim().toUpperCase()], kind: () => (row.FCVImp > 0 ? ['property', null] : ['parcel', null]), words: row.FCVImp > 0 ? null : 'Vacant land',
    market: row.FCVTotal, land: row.FCVLand, building: row.FCVImp, acres: row.ACRES,
  }, today),
  facts: { market_value: 'FCVTotal', market_land_value: 'FCVLand', market_building_value: 'FCVImp', lot_acres: 'ACRES' },
});
