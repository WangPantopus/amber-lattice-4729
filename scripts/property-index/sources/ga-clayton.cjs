'use strict';
// Clayton County, Georgia (Jonesboro, Riverdale, Forest Park): the Tax Assessor's parcels as the county's public parcel viewer draws them. The layer states no terms
// and the viewer gives them without warranty (read December 22, 2026). Address, use, year built, living area, bedrooms, baths, stories, fair market value and last sale.
// The Assessor states acres on one parcel in seven; every other lot is measured from the parcel map and says so. Owner and mailing columns, and the ones for homestead exemptions, delinquent taxes, appeals and notes, are in the layer and never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['13063', 'Clayton County'];
const STORIES = { RANCH: 1, 'TWO STORY': 2, '1 1/2 STORY': 1.5, '2 1/2 STORY': 2.5, '3 STORY': 3 };

/** The Assessor's words for a use, which none of say who lives there. A shop or a church with bedrooms stays what it is. */
function kindOf(use, lived, unit, built) {
  if (/TOWNHOUSE/.test(use)) return ['property', 'townhouse'];
  if (/^(?!OFFICE|RETAIL).*\bCONDO(MINIUM| LOFT)\b(?! COMMON)/.test(use)) return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/^RESIDENTIAL [234] FAMILY/.test(use)) return ['building', 'multi_unit'];
  if (/APARTMENT/.test(use) && !/VACANT/.test(use)) return ['building', 'apartment'];
  if (/^RESIDENTIAL|SINGLE FAMILY|AG-/.test(use)) return lived ? ['property', 'house'] : built >= 20000 ? ['property', null] : ['parcel', null];
  return /VACANT|\bLAND\b/.test(use) && !lived ? ['parcel', null] : ['other', null];
}

module.exports = oneLayer({
  fips: FIPS, state: 'GA', name: COUNTY, publisher: COUNTY, dataset: 'tax parcels', source: 'ga-clayton',
  layer: 'https://gis.claytoncountyga.gov/server/rest/services/TaxAssessor/Parcels/MapServer/0',
  columns: ['PARCELID', 'SITEADDRES', 'SITECITY', 'SITEZIP5', 'ZONE', 'STRUCTYPE', 'YEARBUILT', 'SQRFT', 'BED', 'BATH', 'APPRVAL', 'LANDFMV', 'BLDGSFMV', 'ACERAGE', 'LANDUSEC', 'LANDUSED', 'SALEDATE', 'SALEPRICE'],
  read: { pageSize: 1000 },
  areas: '2240',
  least: 80000,
  key: (row) => row.PARCELID,
  record: (row, { today }) => {
    const use = String(row.LANDUSED || '').trim();
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.PARCELID, line: row.SITEADDRES, city: row.SITECITY, zip: row.SITEZIP5, kind: (unit) => kindOf(use.toUpperCase(), row.BED > 0 && row.SQRFT > 0, unit, row.BLDGSFMV), words: use, code: row.LANDUSEC, zoning: row.ZONE,
      year: row.YEARBUILT, sqft: row.SQRFT, stories: STORIES[row.STRUCTYPE], beds: row.BED, baths: row.BATH, market: row.APPRVAL, land: row.LANDFMV, building: row.BLDGSFMV, acres: row.ACERAGE, drawnSqft: row.area, shared: /CONDO/i.test(use), sale: { price: row.SALEPRICE, date: row.SALEDATE },
    }, today);
  },
  facts: {
    year_built: 'YEARBUILT', living_sqft: 'SQRFT', stories: 'STRUCTYPE', bedrooms: 'BED', bathrooms: 'BATH', market_value: 'APPRVAL', market_land_value: 'LANDFMV', market_building_value: 'BLDGSFMV', lot_acres: 'ACERAGE', zoning: 'ZONE', county_use_code: 'LANDUSEC',
    sale_price: 'SALEPRICE', sale_date: 'SALEDATE',
  },
});
