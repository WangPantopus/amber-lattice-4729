'use strict';
// Orange County, California (Anaheim, Santa Ana, Irvine): two public layers on the county surveyor's own map server: OC Public Works' open data "Parcels With
// Attributes" (address, ZIP and the roll's assessed land and improvements, updated nightly) and "Orange County Parcels" (year built and bedrooms). No
// terms stated with either, and the surveyor posts the parcel shapes themselves as public domain (CC0; read December 22, 2026). The Assessor sells
// the size and baths. Values are Proposition 13's. Name and mailing columns are in the first layer and never asked for.

const path = require('node:path');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { layerRows, cached } = require('../lib/services.cjs');
const { year, zipCode, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { mapLot } = require('../lib/held.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { inRange } = require('../lib/one-layer.cjs');
const { log } = require('../lib/log.cjs');

const FIPS = '06059';
const COUNTY = 'Orange County';
const LOTS = 'https://ocgis.com/arcpub/rest/services/LegalLotsAttributeOpenData/FeatureServer/0';
const LOT_COLUMNS = ['LegalLotID', 'AssessmentNo', 'SiteAddress', 'SiteCityState', 'SiteZip5', 'LandVal', 'ImprovedVal', 'Shape__Area'];
const HOMES = 'https://www.ocgis.com/arcpub/rest/services/Map_Layers/Parcels/FeatureServer/0';
const HOME_COLUMNS = ['ASSESSMENT_NO', 'YEAR_BUILT', 'NBR_BEDROOMS'];

// The Assessor numbers a condominium in its own way: 930-12-345, where any other parcel is 123-456-78.
const CONDOMINIUM = /^\d{3}-\d{2}-\d{3}$/;
// A condominium's unit follows its street, which here often has no type to end it: "123 VISTA DEL SOL 45".
const UNIT = /^(\S+ .*[A-Z]{2,}) +(?:#|UNIT |APT )?(?![NSEW]$)([A-Z]?-?\d+[A-Z]?|[A-Z])$/;

function recordOf(number, { row, sqft }, home) {
  const condominium = CONDOMINIUM.test(number);
  const line = word(row.SiteAddress)?.toUpperCase();
  const [, street, unit = ''] = (condominium && UNIT.exec(line || '')) || [null, line];
  const address = /^[1-9]/.test(street || '') ? parse(street, unit) : null;
  if (!address?.name) return null;
  const [land, improvements] = [positive(row.LandVal), positive(row.ImprovedVal)];
  const [built, bedrooms] = [year(home?.YEAR_BUILT), inRange(home?.NBR_BEDROOMS, 15)];
  // Neither layer says what a parcel is for: one with bedrooms is a home, and one with a building and none may be a business.
  let [kind, homeType] = ['parcel', null];
  if (condominium) [kind, homeType] = address.unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  else if (bedrooms) [kind, homeType] = ['property', 'house'];
  else if (built || improvements) [kind, homeType] = ['property', null];
  const facts = { parcel_number: number, county: COUNTY, fips: FIPS };
  put(facts, 'address_on_record', onRecord(street, unit));
  put(facts, 'year_built', built);
  put(facts, 'bedrooms', bedrooms);
  put(facts, 'assessed_value', (land || 0) + (improvements || 0) || null);
  put(facts, 'assessed_land_value', land);
  put(facts, 'assessed_building_value', improvements);
  let mapped = {};
  if (!condominium && sqft > 200) {
    facts.lot_sqft = Math.round(sqft);
    mapped = mapLot(facts, 'lot_sqft');
  }
  return { id: `pp:${kind}:${FIPS}:${number}`, kind, home_type: homeType, address: { ...address, city: (word(row.SiteCityState) || '').toUpperCase(), zip: zipCode(row.SiteZip5) || '' }, facts, ...mapped };
}

async function* build({ work, today }) {
  const dir = path.join(work, 'ca-orange');
  const homes = new Map();
  for await (const row of cached(path.join(dir, 'homes.jsonl.gz'), () => layerRows(HOMES, HOME_COLUMNS, { pageSize: 1000 }))) if (word(row.ASSESSMENT_NO)) homes.set(word(row.ASSESSMENT_NO), row);
  if (homes.size < 600000) throw new Error('Orange County\'s parcel layer no longer describes its homes');
  // A parcel can be several legal lots, and several parcels can share one, whose size is then nobody's.
  const parcels = new Map();
  const lots = new Map();
  for await (const row of cached(path.join(dir, 'lots.jsonl.gz'), () => layerRows(LOTS, LOT_COLUMNS))) {
    const number = word(row.AssessmentNo);
    if (!number) continue;
    if (!parcels.has(number)) parcels.set(number, { row, lots: new Map() });
    parcels.get(number).lots.set(row.LegalLotID, positive(row.Shape__Area) || 0);
    if (!lots.has(row.LegalLotID)) lots.set(row.LegalLotID, new Set());
    lots.get(row.LegalLotID).add(number);
  }
  const records = [];
  for (const [number, parcel] of parcels) {
    const alone = [...parcel.lots.keys()].every((lot) => lots.get(lot).size === 1);
    const record = recordOf(number, { row: parcel.row, sqft: alone ? [...parcel.lots.values()].reduce((sum, area) => sum + area, 0) : 0 }, homes.get(number));
    if (record) records.push(record);
  }
  log(`${COUNTY}: ${records.length} of ${parcels.size} parcels have an address; ${homes.size} in the layer with year built and bedrooms`);
  if (records.length < 700000) throw new Error('Orange County\'s open parcels no longer hold its addresses');
  for (const building of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(building);
  yield {
    fips: FIPS, state: 'CA', name: COUNTY, publisher: COUNTY, dataset: 'parcels', method: 'county', source: 'ca-orange', as_of: today.toISOString().slice(0, 10), stale_after_days: 450, records,
  };
}

module.exports = {
  build,
  dictionary: { layer: LOTS, facts: { year_built: 'YEAR_BUILT', bedrooms: 'NBR_BEDROOMS', assessed_value: ['LandVal', 'ImprovedVal'], assessed_land_value: 'LandVal', assessed_building_value: 'ImprovedVal', lot_sqft: 'Shape__Area' } },
};
