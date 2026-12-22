'use strict';
// Rock Island County, Illinois (Moline): the county GIS office's parcels with the assessors' records, "For use by the general public" (read December 22,
// 2026). Address, class, year built, floor area, assessed value (a third of market value, before exemptions) and last sale. No bedrooms or baths. Owner, taxpayer and
// exemption columns are in the layer and never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['17161', 'Rock Island County'];

// Illinois's classes: 0011 a home on farmland, 0021 farmland, 0030 a vacant lot, 0040 a lot with a home, 0050 vacant commercial land, 0060 and up business.
function kindOf(code, built) {
  if ((code === '0040' || code === '0011') && built) return ['property', 'house'];
  if (/^00[23]\d$/.test(code)) return built ? ['property', 'house'] : ['parcel', null];
  return code === '0050' ? ['parcel', null] : ['other', null];
}

module.exports = oneLayer({
  fips: FIPS, state: 'IL', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'il-rock-island',
  layer: 'https://services9.arcgis.com/6FnscPPlUa9DXXOk/arcgis/rest/services/Parcels/FeatureServer/0',
  columns: ['PIN', 'parcel_number', 'site_address', 'Site_City', 'Site_Zip', 'class', 'EAV', 'non_farm_land', 'non_farm_building', 'date_last_sale', 'net_sale_price', 'YRBuilt', 'TOTSQFT', 'Zoning', 'GIS_acres_num', 'gross_acres'],
  least: 50000,
  key: (row) => word(row.parcel_number) || row.PIN,
  record: (row, { today, pieces }) => {
    const code = String(row.class || '').trim();
    const kind = kindOf(code, Number(row.YRBuilt) > 1700);
    return homeRecord({
      fips: FIPS, county: COUNTY, number: word(row.parcel_number) || row.PIN, line: row.site_address, city: row.Site_City, zip: row.Site_Zip, kind: () => kind, words: kind[1] ? 'Residential' : kind[0] === 'parcel' ? 'Vacant land' : null, code,
      year: row.YRBuilt, sqft: row.TOTSQFT, zoning: row.Zoning, assessed: row.EAV, land: row.non_farm_land, building: row.non_farm_building, acres: row.gross_acres, drawnAcres: pieces === 1 ? row.GIS_acres_num : null, sale: { price: row.net_sale_price, date: row.date_last_sale },
    }, today);
  },
  facts: { year_built: 'YRBuilt', living_sqft: 'TOTSQFT', assessed_value: 'EAV', assessed_land_value: 'non_farm_land', assessed_building_value: 'non_farm_building', lot_acres: ['gross_acres', 'GIS_acres_num'], zoning: 'Zoning', county_use_code: 'class', sale_price: 'net_sale_price', sale_date: 'date_last_sale' },
});
