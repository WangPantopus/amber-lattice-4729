'use strict';
// Dubuque County, Iowa: the county GIS office's parcels, refreshed every day, with the assessors' full values. No terms stated (read December 22, 2026). Address, class, value and acres;
// no year built, size, bedrooms or sales. The City of Dubuque's own layer has years, but its open data is share-alike and isn't used. ZIPs and towns come from the address
// registry. Owner, contract, credit and homestead columns are never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['19061', 'Dubuque County'];

module.exports = oneLayer({
  fips: FIPS, state: 'IA', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'ia-dubuque',
  layer: 'https://services5.arcgis.com/lCfrR7MoHN9FsfMi/arcgis/rest/services/AGOL_Land_Records/FeatureServer/3',
  columns: ['PIN', 'TaxYear', 'PropertyClass', 'FullSitus', 'NetAcres', 'FullLandValue', 'FullBuildingValue', 'FullDwellingValue', 'FullTotalValue'],
  least: 35000,
  place: true,
  key: (row) => row.PIN,
  record: (row, { today }) => {
    // R: homes, A and AD: farms and their dwellings, M: five homes or more. A dwelling has a value of its own.
    const use = String(row.PropertyClass || '').trim();
    const lived = row.FullDwellingValue > 0;
    // Homes with a shop ("C, R"), and a farm with a building worth $20,000 or more: what stands there isn't said.
    const farmhouse = /^A/.test(use) && row.FullBuildingValue >= 20000;
    const kind = use === 'M' ? ['building', 'apartment'] : lived && /^[CI],/.test(use) ? ['building', null] : (lived && /^(?:R|A)/.test(use)) || farmhouse ? ['property', null] : /^(?:R|A)$/.test(use) ? ['parcel', null] : ['other', null];
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.PIN, line: row.FullSitus, kind: () => kind, words: { apartment: 'Apartments' }[kind[1]] || { property: use === 'A' ? 'Agricultural' : 'Residential', building: 'Homes with a business', parcel: use === 'A' ? 'Farmland' : 'Vacant land' }[kind[0]], code: /^[A-Z](?:, [A-Z]+)?$/.test(use) && !/E/.test(use) ? use : null,
      market: row.FullTotalValue, land: row.FullLandValue, building: (row.FullBuildingValue || 0) + (row.FullDwellingValue || 0), valueYear: row.TaxYear, acres: row.NetAcres,
    }, today);
  },
  facts: { market_value: 'FullTotalValue', market_land_value: 'FullLandValue', market_building_value: ['FullBuildingValue', 'FullDwellingValue'], value_year: 'TaxYear', lot_acres: 'NetAcres', county_use_code: 'PropertyClass' },
});
