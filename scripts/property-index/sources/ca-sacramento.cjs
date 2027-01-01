'use strict';
// Sacramento County, California: the county GIS office's "Parcels", refreshed daily and dedicated to the public domain (read December 22, 2026). Address,
// use and lot. No year built, size, bedrooms, baths or value: the Assessor charges for those, and says the roll's values are free to anyone who writes
// and asks.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['06067', 'Sacramento County'];

// The Assessor's uses, in the county's own words: a general use, a kind of home and a detail.
function kindOf({ LU_GENERAL: general, LU_SPECIF: specific, LU_DETAIL: detail }, unit) {
  if (/^Vacant/.test(general || '')) return ['parcel', null];
  if (general !== 'Residential') return ['other', null];
  if (detail === 'Condominium') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/^(?:Half-Plex|Row House)$/.test(detail || '')) return ['property', 'townhouse'];
  if (specific === 'Single Family') return ['property', 'house'];
  if (/^(?:Two|Three|Four) Family$|^Court$/.test(specific || '')) return ['building', 'multi_unit'];
  if (/Apartment/.test(specific || '')) return ['building', 'apartment'];
  if (specific === 'Mobile Home' && !/In Park/.test(detail || '')) return ['property', 'mobile_home'];
  return ['other', null];
}

module.exports = oneLayer({
  fips: FIPS, state: 'CA', name: COUNTY, publisher: COUNTY, dataset: 'parcels', source: 'ca-sacramento',
  layer: 'https://services1.arcgis.com/5NARefyPVtAeuJPU/arcgis/rest/services/Parcels/FeatureServer/0',
  columns: ['APN', 'STREET_NBR', 'STREET_NAM', 'ZIP', 'CITY', 'LOT_SIZE', 'LU_GENERAL', 'LU_SPECIF', 'LU_DETAIL', 'LANDUSE'],
  least: 430000,
  key: (row) => row.APN,
  record: (row, { today }) => homeRecord({
    fips: FIPS, county: COUNTY, number: row.APN, line: `${String(row.STREET_NBR || '').trim()} ${row.STREET_NAM || ''}`, city: row.CITY, zip: row.ZIP, kind: (unit) => kindOf(row, unit),
    words: [row.LU_SPECIF || row.LU_GENERAL, row.LU_DETAIL].filter((words) => words && words !== 'None').join(', '), code: row.LANDUSE, sqftLot: row.LOT_SIZE, shared: row.LU_DETAIL === 'Condominium',
  }, today),
  facts: { lot_sqft: 'LOT_SIZE', land_use: ['LU_SPECIF', 'LU_DETAIL'], county_use_code: 'LANDUSE' },
});
