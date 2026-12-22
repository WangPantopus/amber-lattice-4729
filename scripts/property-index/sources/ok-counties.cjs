'use strict';
// Oklahoma counties from their parcels' own map layer (read December 22, 2026). The Assessor's values are fair cash value, before the state's cap on yearly rises.
//   Wagoner (Wagoner, Coweta, Broken Arrow's east): the county's parcels on its ArcGIS Online, no limit on use stated there or on the county's own pages. A third of its
//     parcels have a street address
// Address, class, values and lot, the map's measure where the county gives no acres. No year built, size, bedrooms, baths or sales. The owner's name and mailing address (ADD1, CITY, ZIPCODE) are never asked for.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

/** RR and UR are homes in the country and in town, RA and UA farms, RC and UC businesses, EX... exempt. MOBHV is a mobile home's value. */
function wagoner(row) {
  if (!/^[RU][RA]$/.test(String(row.CLASS ?? '').trim())) return ['other', null];
  if (row.IMPRV > 0) return ['property', null];
  return row.MOBHV > 0 ? ['property', 'mobile_home'] : ['parcel', null];
}
const WORDS = { RR: 'Rural residential', UR: 'Residential', RA: 'Agricultural', UA: 'Agricultural', RC: 'Commercial', UC: 'Commercial' };

module.exports = severalLayers('ok-counties', [
  mapped({
    fips: '40145', state: 'OK', name: 'Wagoner County', publisher: 'Wagoner County', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/isyssYY3DsxBggm1/arcgis/rest/services/ENERGOV_FS/FeatureServer/6', read: { oid: 'OBJECTID_1' }, zones: () => censusZones('740', '744', '743'), areas: '2267', least: 14000,
    number: 'PARCELID', id: 'ACCOUNT', line: 'SITUS', market: 'TOTALV', land: 'LANDV', building: { columns: ['IMPRV', 'MOBHV'], of: (row) => (Number(row.IMPRV) || 0) + (Number(row.MOBHV) || 0) || null },
    acres: { columns: ['LOTSIZE', 'LOTSIZET'], of: (row) => (/^acre/i.test(row.LOTSIZET || '') ? row.LOTSIZE : null) },
    kind: { columns: ['CLASS', 'IMPRV', 'MOBHV'], of: wagoner }, words: { columns: ['CLASS', 'IMPRV', 'MOBHV'], of: (row) => (wagoner(row)[0] === 'parcel' ? 'Vacant land' : WORDS[String(row.CLASS ?? '').trim()] || null) },
  }),
]);
