'use strict';
// Oklahoma counties from their parcels' own map layer (read December 22, 2026). The Assessor's values are fair cash value, before the state's cap on yearly rises.
//   Wagoner (Wagoner, Coweta, Broken Arrow's east): the county's parcels on its ArcGIS Online, no limit on use stated there or on the county's own pages. A third of its
//     parcels have a street address
//   Garfield (Enid) and Woodward: the counties' parcels on the Cities of Enid's and Woodward's accounts, no limit on use stated there or on the counties' own pages
// Address, class, values and lot, the map's measure where the county gives no acres. No year built, size, bedrooms, baths or sales. The owner's name and mailing address (ADD1, CITY, ZIPCODE) are never asked for.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

/** RR and UR are homes in the country and in town, RA and UA farms, RC and UC businesses, E and EX... exempt. A mobile home has a value of its own. */
function byClass(code, building, mobile) {
  const said = String(code ?? '').trim();
  if (said && !/^[RU][RA]$/.test(said)) return ['other', null];
  if (building > 0) return ['property', null];
  return mobile > 0 ? ['property', 'mobile_home'] : ['parcel', null];
}
const wagoner = (row) => byClass(row.CLASS, row.IMPRV, row.MOBHV);
const WORDS = { RR: 'Rural residential', UR: 'Residential', RA: 'Agricultural', UA: 'Agricultural', RC: 'Commercial', UC: 'Commercial' };

/** A county's parcels in the form the state's assessors share, on a city's account. House numbers are padded: "00123 MAIN ST". */
const enid = (row) => byClass(row.propclass, row.imprvalue, row.mobhvalue);
const city = (fips, name, town, layer, rest) => mapped({
  fips, state: 'OK', name: `${name} County`, publisher: `${name} County and the City of ${town}`, dataset: 'parcels', layer, read: { oid: 'FID' }, areas: '2267',
  number: 'parcelid', id: 'account', line: { columns: ['situs'], of: (row) => String(row.situs ?? '').trim().replace(/^0+(?=[1-9])/, '') }, market: 'totalvalue', land: 'landvalue', building: { columns: ['imprvalue', 'mobhvalue'], of: (row) => (Number(row.imprvalue) || 0) + (Number(row.mobhvalue) || 0) || null },
  acres: { columns: ['lotsize', 'sizetype'], of: (row) => (/^acre/i.test(row.sizetype || '') ? row.lotsize : null) }, sqftLot: { columns: ['lotsize', 'sizetype'], of: (row) => (/^square/i.test(row.sizetype || '') ? row.lotsize : null) },
  kind: { columns: ['propclass', 'imprvalue', 'mobhvalue'], of: enid }, words: { columns: ['propclass', 'imprvalue', 'mobhvalue'], of: (row) => (enid(row)[0] === 'parcel' ? 'Vacant land' : WORDS[String(row.propclass ?? '').trim()] || null) }, ...rest,
});

module.exports = severalLayers('ok-counties', [
  mapped({
    fips: '40145', state: 'OK', name: 'Wagoner County', publisher: 'Wagoner County', dataset: 'parcels',
    layer: 'https://services3.arcgis.com/isyssYY3DsxBggm1/arcgis/rest/services/ENERGOV_FS/FeatureServer/6', read: { oid: 'OBJECTID_1' }, zones: () => censusZones('740', '744', '743'), areas: '2267', least: 14000,
    number: 'PARCELID', id: 'ACCOUNT', line: 'SITUS', market: 'TOTALV', land: 'LANDV', building: { columns: ['IMPRV', 'MOBHV'], of: (row) => (Number(row.IMPRV) || 0) + (Number(row.MOBHV) || 0) || null },
    acres: { columns: ['LOTSIZE', 'LOTSIZET'], of: (row) => (/^acre/i.test(row.LOTSIZET || '') ? row.LOTSIZE : null) },
    kind: { columns: ['CLASS', 'IMPRV', 'MOBHV'], of: wagoner }, words: { columns: ['CLASS', 'IMPRV', 'MOBHV'], of: (row) => (wagoner(row)[0] === 'parcel' ? 'Vacant land' : WORDS[String(row.CLASS ?? '').trim()] || null) },
  }),
  city('40047', 'Garfield', 'Enid', 'https://services6.arcgis.com/LIvKKeLD11lMmJuJ/arcgis/rest/services/Polymorphic_Layers/FeatureServer/16', { zones: () => censusZones('737', '730', '736'), least: 20000 }),
  // Half its parcels have a number of the county's where the address goes. Its farmland carries the farm's address, miles away, so a field with nothing on it isn't read.
  city('40153', 'Woodward', 'Woodward', 'https://services9.arcgis.com/PZDYj8nlIDAHxNx4/arcgis/rest/services/New2026Parcel/FeatureServer/0', {
    read: { oid: 'FID', where: "NOT (propclass = 'RA' AND imprvalue = 0 AND mobhvalue = 0)" }, zones: () => censusZones('738', '737'), least: 5000,
  }),
]);
