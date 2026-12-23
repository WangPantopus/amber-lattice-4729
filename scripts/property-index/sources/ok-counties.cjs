'use strict';
// Oklahoma counties from their parcels' own map layer (read December 22, 2026). The Assessor's values are fair cash value, before the state's cap on yearly rises.
//   Wagoner (Wagoner, Coweta, Broken Arrow's east): the county's parcels on its ArcGIS Online, no limit on use stated there or on the county's own pages. A third of its
//     parcels have a street address
//   Rogers (Claremore, Catoosa, Owasso's east): the county's parcels of June 2024 on the City of Claremore's account, with year built and size, no limit on use stated there or on the county's own pages
//   Kay (Ponca City): the county's parcels of April 2024, a quarter of them with an address. The county also sells its data, with no words on its use
//   Garfield (Enid) and Woodward: the counties' parcels on the Cities of Enid's and Woodward's accounts, no limit on use stated there or on the counties' own pages
//   McClain (Purcell, Newcastle, Blanchard): the county's parcels of May 2026 on a city's account, only accuracy disclaimers (read December 23, 2026)
// Address, class, values and lot, the map's measure where the county gives no acres. No year built or size but in Rogers, and no bedrooms, baths or sales. The owner's name and mailing address (ADD1, CITY, ZIPCODE) are never asked for.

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
  mapped({
    fips: '40131', state: 'OK', name: 'Rogers County', publisher: 'Rogers County and the City of Claremore', dataset: 'parcels of June 2024',
    layer: 'https://services5.arcgis.com/BUoxS2VZPVgU09Nu/arcgis/rest/services/Claremore_Disaster_Map/FeatureServer/6', read: { pageSize: 1000 }, zones: () => censusZones('740', '743', '741'), areas: '2267', least: 17000, slow: true,
    number: 'ACCOUNT', line: { columns: ['SITUS'], of: (row) => String(row.SITUS ?? '').replace(/\s+UNIT\s*$/i, '') }, year: 'YEARBUILT', sqft: 'TOTALAREA',
    // RR, RRP and RA are homes and farms in the country, UR and URP homes in town, RC and UC business; a building has a year. A P after either is a lot in a plat.
    kind: { columns: ['PROPERTYC', 'YEARBUILT'], of: (row) => {
      const said = String(row.PROPERTYC ?? '').trim();
      if (said && !/^(?:R|U)[RA]/.test(said)) return ['other', null];
      return [Number(row.YEARBUILT) > 0 ? 'property' : 'parcel', null];
    } },
  }),
  city('40071', 'Kay', 'Ponca City', 'https://services6.arcgis.com/1096yitfwoXld7mE/arcgis/rest/services/Basemap1/FeatureServer/0', { publisher: 'Kay County', zones: () => censusZones('746', '740'), least: 5000, slow: true }),
  city('40087', 'McClain', 'Newcastle', 'https://services8.arcgis.com/Tkj64juGWKKHPp01/arcgis/rest/services/County_Parcels/FeatureServer/0', { publisher: 'McClain County', dataset: 'parcels of May 2026', read: { pageSize: 1000 }, zones: () => censusZones('730', '731', '748'), areas: '2268', least: 12000 }),
]);
