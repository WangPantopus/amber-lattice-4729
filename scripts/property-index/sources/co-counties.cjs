'use strict';
// Colorado counties the state's own parcel file leaves out, from the counties' layers (read December 22, 2026).
//   Las Animas (Trinidad): the county's parcels, with class and acres. The county's viewer and its Assessor's search carry disclaimers of accuracy and liability, and no limit on use
//   Pueblo: the county's parcels of January 2026 with actual (market) values, and its addresses, as the City of Pueblo posts them, no terms stated. The county also sells its layers, with no words on their use
// Not here: Moffat. The address on the City of Craig's copy of its parcels is where the owner gets mail: a third of its lines are on parcels far apart.
// No year built, size, bedrooms, baths or sales. Owner and mailing columns, and the senior's exemption, are never asked for.
//   Saguache: the county's parcels and addresses, for address and lot; its public map asks whoever uses them to answer for claims, which the founder accepted on December 23, 2026

const path = require('node:path');
const { severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { parcelRecords } = require('../lib/parcel-addresses.cjs');
const { addressesByParcel } = require('../lib/address-lists.cjs');

const PUEBLO = 'https://services1.arcgis.com/IL17xsvNU5Bmw3RY/arcgis/rest/services/';
let addresses = null;

/** RESIDENTIAL, AG_IMPROVED (a farm with buildings), VACANT_LAND, AG_VACANT, APARTMENTS, COMM_... and EXEMPT. */
function classOf(row) {
  const said = String(row.ACCTTYPE ?? '').trim();
  if (!said || /^(?:RESIDENTIAL|AG_IMPROVED|AGRICULTURAL|REAL)$/.test(said)) return ['property', null];
  if (/VACANT/.test(said)) return ['parcel', null];
  return said === 'APARTMENTS' ? ['building', 'apartment'] : ['other', null];
}
const WORDS = { RESIDENTIAL: 'Residential', AG_IMPROVED: 'Farm', AGRICULTURAL: 'Agricultural', VACANT_LAND: 'Vacant land', AG_VACANT: 'Farmland', APARTMENTS: 'Apartments', COMM_IMPROVED: 'Commercial', COMM_VACANT: 'Vacant commercial land', IND_IMPROVED: 'Industrial' };

const SAGUACHE = 'https://services1.arcgis.com/zH7gQ37AKcpvTX6d/arcgis/rest/services/';

module.exports = severalLayers('co-counties', [
  mapped({
    fips: '08071', state: 'CO', name: 'Las Animas County', publisher: 'Las Animas County', dataset: 'parcels',
    layer: 'https://services7.arcgis.com/NWWOCaXnjdetEWUz/arcgis/rest/services/LasAnimasParcels/FeatureServer/2', zones: () => censusZones('810'), least: 7500,
    number: 'ParcelNum', id: 'ACCOUNTNO', line: 'SitusWhole', zip: { columns: ['ZIPCODES'], of: (row) => /^81\d{3}/.exec(row.ZIPCODES || '')?.[0] || '' }, acres: 'ACRES', drawnAcres: 'CalcAcres',
    kind: { columns: ['ACCTTYPE'], of: classOf }, words: { columns: ['ACCTTYPE'], of: (row) => WORDS[String(row.ACCTTYPE ?? '').trim()] || null },
  }),
  {
    fips: '08101', state: 'CO', name: 'Pueblo County', publisher: 'Pueblo County and the City of Pueblo', dataset: 'parcels and addresses',
    layer: `${PUEBLO}County_Parcels/FeatureServer/0`,
    // A parcel marked not to be displayed isn't read.
    columns: ['PAR_NUM', 'LandActualValue', 'ImprovementsActualValue', 'Zoning'],
    read: { where: "NoDisplay = 'no'" },
    areas: '2233',
    least: 60000,
    before: async (work) => {
      addresses = await addressesByParcel(path.join(work, 'co-counties', '08101', 'addresses.jsonl.gz'), `${PUEBLO}County_Address_Points_082725/FeatureServer/1002`, {
        columns: ['ASSESSOR_PARID', 'FULLADDR', 'APT_UNIT', 'CITY', 'ZIP'], parcel: (row) => row.ASSESSOR_PARID, least: 55000, address: (row) => ({ line: row.FULLADDR, unit: row.APT_UNIT, city: row.CITY, zip: row.ZIP }),
      });
    },
    key: (row) => row.PAR_NUM,
    record: (row, { today }) => {
      const [land, building] = [Number(row.LandActualValue) || 0, Number(row.ImprovementsActualValue) || 0];
      return parcelRecords({ fips: '08101', county: 'Pueblo County', number: row.PAR_NUM, kind: () => [land && !building ? 'parcel' : 'property', null], words: land && !building ? 'Vacant land' : null, zoning: row.Zoning, market: land + building || null, land, building, drawnSqft: row.area }, addresses.get(String(row.PAR_NUM).trim()) || [], today);
    },
    facts: { market_value: ['LandActualValue', 'ImprovementsActualValue'], market_land_value: 'LandActualValue', market_building_value: 'ImprovementsActualValue', lot_sqft: 'its shape', zoning: 'Zoning' },
  },
  mapped({
    fips: '08109', state: 'CO', name: 'Saguache County', publisher: 'Saguache County', dataset: 'parcels and addresses',
    layer: `${SAGUACHE}Parcels/FeatureServer/300`, zones: () => censusZones('811', '812'), least: 6000,
    number: 'Account', drawnAcres: 'GIS_Acres', list: { layer: `${SAGUACHE}SaguAddressesOct31/FeatureServer/74`, columns: ['LABEL'], line: (row) => row.LABEL },
  }),
]);
