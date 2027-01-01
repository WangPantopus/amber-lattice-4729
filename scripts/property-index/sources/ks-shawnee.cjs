'use strict';
// Shawnee County, Kansas (Topeka): the parcels the County Appraiser publishes on the county's map server, as is: the county makes no promise of accuracy and
// states no limit on use (read December 22, 2026). Address, use, acres and appraised value, which in Kansas is fair market value. No year built, size,
// bedrooms or baths. The owner's name and address are in the layer and never asked for.

const { oneLayer, homeRecord } = require('../lib/one-layer.cjs');

const [FIPS, COUNTY] = ['20177', 'Shawnee County'];

// The use codes are the American Planning Association's (LBCS), each with its words: "1101-Single family residence (detached)". 1171 says who may rent the apartments, so it isn't kept.
function kindOf(code, unit, built) {
  if (code === '1101') return ['property', 'house'];
  if (code === '1150') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (code === '1160') return ['property', 'mobile_home'];
  if (/^110[2-9]$|^1180$/.test(code)) return ['building', 'multi_unit'];
  if (/^117\d$/.test(code)) return ['building', 'apartment'];
  // "9050-Farming / ranch operation (with improvements)" is most often a farmhouse, and a lot coded empty can have one: with a building worth $20,000 or more, what stands there isn't said.
  if (/^(?:9050|9910|9010)$/.test(code) && built >= 20000) return ['property', null];
  return /^(?:9910|9010)$/.test(code) ? ['parcel', null] : ['other', null];
}
const WORDS = { house: 'Single-family home', townhouse: 'Condominium or townhouse', mobile_home: 'Manufactured home', multi_unit: 'Two to four homes', apartment: 'Apartments' };

module.exports = oneLayer({
  fips: FIPS, state: 'KS', name: COUNTY, publisher: 'Shawnee County Appraiser', dataset: 'parcels', source: 'ks-shawnee',
  layer: 'https://gis.sncoapps.us/arcgis2/rest/services/Parcels/MapServer/0',
  columns: ['PID', 'PADDRESS', 'PADDRESS2', 'ACRES', 'LBCSFUNCTION', 'BLDGVAL', 'LDVAL', 'TOTVAL'],
  least: 65000,
  key: (row) => row.PID,
  record: (row, { today, pieces }) => {
    const code = /^\d{4}/.exec(row.LBCSFUNCTION || '')?.[0] || '';
    // "Topeka, KS  66614"
    const [, city, zip] = /^([^,]+), *KS +(\d{5})/i.exec(row.PADDRESS2 || '') || [];
    const [kind, home] = kindOf(code, '', row.BLDGVAL);
    return homeRecord({
      fips: FIPS, county: COUNTY, number: row.PID, line: row.PADDRESS, city, zip, kind: (unit) => kindOf(code, unit, row.BLDGVAL), words: WORDS[home] || (kind === 'parcel' ? 'Vacant land' : null), code: code === '1171' ? null : code,
      market: row.TOTVAL, land: row.LDVAL, building: row.BLDGVAL, drawnAcres: pieces === 1 ? row.ACRES : null, shared: code === '1150',
    }, today);
  },
  facts: { market_value: 'TOTVAL', market_land_value: 'LDVAL', market_building_value: 'BLDGVAL', lot_acres: 'ACRES', county_use_code: 'LBCSFUNCTION' },
});
