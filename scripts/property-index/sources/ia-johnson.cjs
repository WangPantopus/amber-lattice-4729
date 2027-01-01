'use strict';
// Johnson County, Iowa (Iowa City): the county GIS office's parcels with the assessors' values. The county gives its map data away through Iowa's GIS
// repository and states no terms with the layer (read December 22, 2026). Address, class, full value (Iowa assesses homes at market value) and acres
// where they're measured. No year built, size, bedrooms or baths. Deed holder, mailing, and military and homestead credit columns are in the layer
// and never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');
const { word } = require('../lib/values.cjs');

const [FIPS, COUNTY] = ['19103', 'Johnson County'];

module.exports = oneLayer({
  fips: FIPS, state: 'IA', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'ia-johnson',
  layer: 'https://services1.arcgis.com/kinOpEPqSpu5VOlu/arcgis/rest/services/Parcels/FeatureServer/0',
  columns: ['PPN', 'HouseNumber', 'PreDirection', 'Street', 'StreetSuffix', 'PostDirection', 'AptUnit', 'City', 'ZipCode', 'PropClass', 'Year', 'LandValue_Full', 'BldgValue_Full', 'DwellValue_Full', 'TotalValue_Full', 'Acres_Net', 'DwellCount'],
  least: 55000,
  key: (row) => row.PPN,
  record: (row, { today }) => {
    // The assessors' classes: R residential, A farm and AD the dwelling on it, M several homes, C commercial.
    const use = word(row.PropClass) || '';
    const homes = Number(row.DwellCount) || (row.DwellValue_Full > 0 ? 1 : 0);
    const kind = (unit) => {
      if (/^R$|\bAD\b/.test(use) && homes) return unit ? ['unit', 'condo'] : ['property', 'house'];
      if (/^M$|, M$/.test(use)) return ['building', homes > 4 ? 'apartment' : 'multi_unit'];
      // Homes with a shop ("C, R"), and a farm with a building worth $20,000 or more: what stands there isn't said.
      if (homes || (use === 'A' && row.BldgValue_Full >= 20000)) return [/^[CI],/.test(use) ? 'building' : 'property', null];
      return !(row.BldgValue_Full > 0) && /^[RA]$/.test(use) ? ['parcel', null] : ['other', null];
    };
    const [what] = kind();
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.PPN, line: [row.HouseNumber, row.PreDirection, row.Street, row.StreetSuffix, row.PostDirection].map(word).filter(Boolean).join(' '), unit: word(row.AptUnit)?.replace(/^#/, ''), city: row.City, zip: row.ZipCode, kind, words: { property: use === 'A' ? 'Agricultural' : 'Residential', building: /^[CI],/.test(use) ? 'Homes with a business' : 'Several homes', parcel: 'Vacant land' }[what], code: use,
      market: row.TotalValue_Full, land: row.LandValue_Full, building: (Number(row.DwellValue_Full) || 0) + (Number(row.BldgValue_Full) || 0), valueYear: row.Year, acres: row.Acres_Net,
    }, today);
  },
  facts: { market_value: 'TotalValue_Full', market_land_value: 'LandValue_Full', market_building_value: ['DwellValue_Full', 'BldgValue_Full'], value_year: 'Year', lot_acres: 'Acres_Net', county_use_code: 'PropClass' },
});
