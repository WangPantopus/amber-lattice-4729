'use strict';
// Mississippi counties whose tax assessor's parcels are on an ArcGIS Online account of the county's own, all in the one format their map contractors set up for them, with a disclaimer and
// no limit on use (read December 22, 2026). Address, acres and the assessor's true value, land and all. No use, year built, size, bedrooms, baths or sales. The city, ZIP and address
// lines in these layers are the owner's, so ZIPs come from Pantopus's address registry, then from the Census Bureau's ZIP areas. Their split of each value into class 1 and class 2
// says whether the owner lives there (Mississippi taxes those homes in a class of their own), so it isn't asked for. Left out: counties whose layer is on a contractor's account and not
// their own, Attala and Amite, whose viewers have the user hold the county harmless, and those where few homes have a number (Neshoba, Montgomery, Walthall, Wilkinson, Franklin, Kemper, Issaquena).

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped, wholeAddress } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { positive } = require('../lib/values.cjs');

// The whole state's ZIP areas, read once.
let areas = null;
const zones = () => { areas ||= censusZones('386', '387', '388', '389', '390', '391', '392', '393', '394', '395', '396', '397'); return areas; };
// A lot with no acres stated is measured from its shape, in the state's eastern plane in feet.
const county = (fips, name, layer, least, more = {}) => mapped({
  fips, state: 'MS', name: `${name} County`, publisher: `${name} County`, dataset: 'tax assessor\u2019s parcels', layer: `https://${layer}`, least, zones, areas: '2254', number: 'PARCEL_ID', line: 'SITUS_ADDR', market: 'TOTALVALUE', land: 'LAND_VAL',
  building: { columns: ['TOTALVALUE', 'LAND_VAL'], of: (row) => (positive(row.TOTALVALUE) && positive(row.LAND_VAL) ? Math.max(0, row.TOTALVALUE - row.LAND_VAL) : null) }, acres: 'TOTAL_AC', drawnSqft: { columns: [], of: (row) => row.area }, ...more,
});

module.exports = severalLayers('ms-counties', [
  county('28081', 'Lee', 'services3.arcgis.com/j2GTvlDqmJmX3REZ/arcgis/rest/services/Lee_Service/FeatureServer/8', 26000),
  county('28035', 'Forrest', 'services8.arcgis.com/LORmbCB5yqZHgkD7/arcgis/rest/services/Forrest_Service/FeatureServer/9', 23000),
  county('28067', 'Jones', 'services3.arcgis.com/6NxMCfAXsHvWdtyt/arcgis/rest/services/Jones_Service/FeatureServer/11', 21000),
  county('28071', 'Lafayette', 'services3.arcgis.com/Z8bz0UY32UcDoe6G/arcgis/rest/services/Lafayette_Service/FeatureServer/7', 19000),
  county('28073', 'Lamar', 'services1.arcgis.com/mz3jHVSffoNsLuEB/arcgis/rest/services/Lamar_Service/FeatureServer/6', 20500),
  county('28105', 'Oktibbeha', 'services3.arcgis.com/04ut98nBnbmQo8Q0/arcgis/rest/services/Oktibbeha_Service/FeatureServer/9', 10500),
  county('28109', 'Pearl River', 'services6.arcgis.com/9h5t9CkNYcgSXrCh/arcgis/rest/services/Online_Parcels_72424/FeatureServer/1', 21000),
  county('28095', 'Monroe', 'services3.arcgis.com/4AaqjZXP6VsiwqAE/arcgis/rest/services/MonroeMS_Service/FeatureServer/8', 10500),
  county('28003', 'Alcorn', 'services7.arcgis.com/rctJwRL1kWp2v5Fa/arcgis/rest/services/AlcornMS_Service/FeatureServer/7', 9000),
  county('28093', 'Marshall', 'services3.arcgis.com/5WFWJTTvnXNLAngj/arcgis/rest/services/MarshallMS_Service/FeatureServer/13', 5500),
  county('28001', 'Adams', 'services3.arcgis.com/zdj3Ms9rripySk0n/arcgis/rest/services/Adams_Service/FeatureServer/0', 11500, { land: undefined, building: undefined }),
  county('28107', 'Panola', 'services3.arcgis.com/I6c0KK3K6U5XeoUz/arcgis/rest/services/Panola_Service/FeatureServer/12', 10000),
  county('28011', 'Bolivar', 'services3.arcgis.com/sFQLjv0V3W4Oeq4y/arcgis/rest/services/Bolivar_Service/FeatureServer/14', 10000),
  county('28083', 'Leflore', 'services8.arcgis.com/LjOIwJPFdUCsqx6B/arcgis/rest/services/Leflore_Service_GISsite/FeatureServer/8', 8500),
  county('28029', 'Copiah', 'services8.arcgis.com/iqAQqfs1eYVq1Ugs/arcgis/rest/services/Copiah_Service/FeatureServer/8', 9500),
  county('28145', 'Union', 'services3.arcgis.com/nA9zIjStWYJO1Fiu/arcgis/rest/services/UnionMS_Service/FeatureServer/7', 9000, { line: 'STREET' }),
  county('28127', 'Simpson', 'services5.arcgis.com/Leo27bLmBYQ9pcCt/arcgis/rest/services/SimpsonService/FeatureServer/7', 5500),
  county('28137', 'Tate', 'services8.arcgis.com/4Q5tnfM8I4zFzMlA/arcgis/rest/services/Tate_Service/FeatureServer/0', 9000),
  county('28123', 'Scott', 'services3.arcgis.com/m1Lq1oEh3jKn0dkI/arcgis/rest/services/ScottMS_Service/FeatureServer/2', 6500),
  county('28163', 'Yazoo', 'services.arcgis.com/0oqRafB0aackAz0d/arcgis/rest/services/YAZOO_Service_v104/FeatureServer/11', 7500),
  county('28043', 'Grenada', 'services3.arcgis.com/YHsqEaxGSqCBZLEH/arcgis/rest/services/Grenada_Service/FeatureServer/8', 8000),
  county('28133', 'Sunflower', 'services3.arcgis.com/SFuZL5t619NQWAos/arcgis/rest/services/Sunflower_Service/FeatureServer/11', 7000),
  county('28101', 'Newton', 'services3.arcgis.com/V4n00OYh74DKT1AA/arcgis/rest/services/Newton_Service/FeatureServer/10', 3500),
  county('28153', 'Wayne', 'services.arcgis.com/VkxLRLJivZxMBnAi/arcgis/rest/services/WAYNE_MS_Service/FeatureServer/11', 7000),
  county('28017', 'Chickasaw', 'services3.arcgis.com/wtSztI8X9HW88PUR/arcgis/rest/services/Chickasaw_Service/FeatureServer/8', 4500),
  county('28023', 'Clarke', 'services3.arcgis.com/P2ycm114aIMZgq9f/arcgis/rest/services/Clarke_Service/FeatureServer/12', 5500),
  county('28013', 'Calhoun', 'services6.arcgis.com/7N4GmWKq7bTZvjri/arcgis/rest/services/Calhoun_Service/FeatureServer/13', 5000),
  county('28129', 'Smith', 'services3.arcgis.com/xGiTlIN5FfHlHOlf/arcgis/rest/services/Smith_Service/FeatureServer/8', 4500),
  county('28077', 'Lawrence', 'services3.arcgis.com/16eAx5Gb99bCfEGw/arcgis/rest/services/Lawrence_Service/FeatureServer/9', 5100),
  county('28111', 'Perry', 'services3.arcgis.com/V34P0GFhKji2Th5l/arcgis/rest/services/Perry_Service/FeatureServer/12', 3200, { line: ['STREET_NUM', 'STREET'] }),
  county('28143', 'Tunica', 'services3.arcgis.com/wguoQdz8iT1XLFCC/arcgis/rest/services/Tunica_Service/FeatureServer/2', 2100),
  county('28053', 'Humphreys', 'services3.arcgis.com/DSeZO4zhaw3BGjZq/arcgis/rest/services/Humphreys_Service/FeatureServer/5', 2500),
  county('28125', 'Sharkey', 'services5.arcgis.com/D4rm687CfEvaamk9/arcgis/rest/services/SHARKEY_service/FeatureServer/11', 1500),
  county('28027', 'Coahoma', 'services3.arcgis.com/5G7jKR52EkSIM2EV/arcgis/rest/services/Coahoma_Service/FeatureServer/2', 7500),
  county('28065', 'Jefferson Davis', 'services7.arcgis.com/Euxf7UkZe3D6QZAr/arcgis/rest/services/JEFFERSON_DAVIS_MAP_WFL1/FeatureServer/7', 3500, { number: 'PARCEL_ID_1' }),
  county('28021', 'Claiborne', 'services2.arcgis.com/yORpI2ZlUXsQxdVi/arcgis/rest/services/PARCELS_2025_PublicView/FeatureServer/0', 2200, {
    number: 'parcel_number', line: ['STREET_NUMBER', 'STREET_NAME'], market: 'TRUE_TOTAL_VALUE', land: undefined, building: undefined, acres: undefined,
  }),
  // Its address ends with the town. No values.
  county('28025', 'Clay', 'services2.arcgis.com/kQPfxbSKhIDcSFXL/arcgis/rest/services/ClayCountyParcel/FeatureServer/6', 5500, {
    ...wholeAddress('PHYSICAL_ADDRESS', 'MS', ['WEST POINT', 'PRAIRIE', 'WOODLAND', 'MANTEE', 'CEDAR BLUFF', 'PHEBA', 'MONTPELIER', 'MABEN']), market: undefined, land: undefined, building: undefined, drawnAcres: 'GIS_ACRES', drawnSqft: undefined,
  }),
]);
