'use strict';
// Scott County, Iowa (Davenport): the county GIS office's "Cadastral" layer; no terms stated (read December 22, 2026). Address, class, acres, the
// assessors' value (Iowa assesses homes at market value) and last sale. The Assessor also offers a free yearly file with year built, size, bedrooms and
// baths, but its server turns scripts away, so it isn't read. No ZIP: that comes from Pantopus's address registry. Deed holder and contract holder
// names and addresses are in the layer and never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['19163', 'Scott County'];

module.exports = oneLayer({
  fips: FIPS, state: 'IA', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'ia-scott',
  layer: 'https://services.arcgis.com/ovln19YRWV44nBqV/arcgis/rest/services/Cadastral/FeatureServer/3',
  columns: ['PIN', 'PropertyAddress', 'PropClass', 'Net_AC', 'Gross_AC', 'LandVal', 'DwellVal', 'ImpVal', 'TotVal', 'SaleDate', 'SalePrice', 'DeedDoc'],
  place: true,
  least: 55000,
  key: (row) => row.PIN,
  record: (row, { today, pieces }) => {
    // R residential, A farm and AD the dwelling on it, M several homes, C commercial, I industrial.
    const use = word(row.PropClass) || '';
    const lived = row.DwellVal > 0;
    const kind = (unit) => {
      if (/^R$|\bAD\b/.test(use) && lived) return unit ? ['unit', 'condo'] : ['property', 'house'];
      if (/^M$/.test(use) && lived) return ['building', 'multi_unit'];
      // Homes with a shop ("C; R"), and a farm with a building worth $20,000 or more: what stands there isn't said.
      if (lived || (use === 'A' && row.ImpVal >= 20000)) return [/^[CI];/.test(use) ? 'building' : 'property', null];
      return !(row.ImpVal > 0) && /^[RA]$/.test(use) ? ['parcel', null] : ['other', null];
    };
    const [what] = kind();
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.PIN, line: row.PropertyAddress, kind, words: { property: use === 'A' ? 'Agricultural' : 'Residential', building: /^[CI];/.test(use) ? 'Homes with a business' : 'Several homes', parcel: 'Vacant land' }[what], code: use,
      market: row.TotVal, land: row.LandVal, building: (Number(row.DwellVal) || 0) + (Number(row.ImpVal) || 0), acres: pieces === 1 ? row.Net_AC || row.Gross_AC : null, sale: { price: row.SalePrice, date: row.SaleDate, deed: row.DeedDoc },
    }, today);
  },
  facts: { market_value: 'TotVal', market_land_value: 'LandVal', market_building_value: ['DwellVal', 'ImpVal'], lot_acres: ['Net_AC', 'Gross_AC'], county_use_code: 'PropClass', sale_price: 'SalePrice', sale_date: 'SaleDate' },
});
