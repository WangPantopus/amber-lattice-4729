'use strict';
// Colorado counties the state's own parcel file leaves out, from the counties' layers (read December 22, 2026).
//   Las Animas (Trinidad): the county's parcels, with class and acres. The county's viewer and its Assessor's search carry disclaimers of accuracy and liability, and no limit on use
// No values, year built, size, bedrooms, baths or sales. Owner and mailing columns are never asked for.

const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');

/** RESIDENTIAL, AG_IMPROVED (a farm with buildings), VACANT_LAND, AG_VACANT, APARTMENTS, COMM_... and EXEMPT. */
function classOf(row) {
  const said = String(row.ACCTTYPE ?? '').trim();
  if (!said || /^(?:RESIDENTIAL|AG_IMPROVED|AGRICULTURAL|REAL)$/.test(said)) return ['property', null];
  if (/VACANT/.test(said)) return ['parcel', null];
  return said === 'APARTMENTS' ? ['building', 'apartment'] : ['other', null];
}
const WORDS = { RESIDENTIAL: 'Residential', AG_IMPROVED: 'Farm', AGRICULTURAL: 'Agricultural', VACANT_LAND: 'Vacant land', AG_VACANT: 'Farmland', APARTMENTS: 'Apartments', COMM_IMPROVED: 'Commercial', COMM_VACANT: 'Vacant commercial land', IND_IMPROVED: 'Industrial' };

module.exports = severalLayers('co-counties', [
  mapped({
    fips: '08071', state: 'CO', name: 'Las Animas County', publisher: 'Las Animas County', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/NWWOCaXnjdetEWUz/arcgis/rest/services/LasAnimasParcels/FeatureServer/2', zones: () => censusZones('810'), least: 7500,
    number: 'ParcelNum', id: 'ACCOUNTNO', line: 'SitusWhole', zip: { columns: ['ZIPCODES'], of: (row) => /^81\d{3}/.exec(row.ZIPCODES || '')?.[0] || '' }, acres: 'ACRES', drawnAcres: 'CalcAcres',
    kind: { columns: ['ACCTTYPE'], of: classOf }, words: { columns: ['ACCTTYPE'], of: (row) => WORDS[String(row.ACCTTYPE ?? '').trim()] || null },
  }),
]);
