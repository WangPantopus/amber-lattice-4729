'use strict';
// Nevada County, California (Truckee, Grass Valley, Nevada City): two layers of the county's open data, both under Creative Commons Attribution 4.0
// (credit on the web's data sources page): each parcel's Assessor characteristics and roll values, and its site addresses, which the Planning
// Department keeps. Year built, size, bedrooms, baths, rooms, stories, fireplaces, heating, cooling, garage, pool, water, sewer, acres, zoning
// and the roll's land and improvement values. The layer carries owners' mailing addresses, the homeowner exemption and the net roll value (its distance
// from the gross says a home has the exemption); none of them is ever asked for.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { streetParts, year, isoDate, zipCode, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { mapLot } = require('../lib/held.cjs');
const { log } = require('../lib/log.cjs');

const FIPS = '06057';
const COUNTY = 'Nevada County';
const SERVER = 'https://maps.nevadacountyca.gov/arcgis/rest/services/web_public';
const LAYER = `${SERVER}/Open_Data_Layers_Nevada_County_1/FeatureServer/200`;
const ADDRESSES = `${SERVER}/Open_Data_Layers_Nevada_County/FeatureServer/100`;
const COLUMNS = ['APN', 'Status', 'RollYear', 'UseCode', 'LegalDescription', 'Acreage', 'GISACRES', 'ZONING', 'JURISDICTION', 'ELEM', 'TotalLandValue', 'TotalImproveValue', 'YearBuilt', 'SquareFeetOnRecord', 'TotalUnits', 'Stories', 'Bedrooms', 'Baths',
  'Rooms', 'Fireplaces', 'TemperatureControl', 'PoolSpa', 'VehicleBuildingType', 'VehicleBuildingSquareFeet', 'HasSewer', 'WaterSource', 'LastParcelUpdate'];
const ADDRESS_COLUMNS = ['APN', 'HouseNumber', 'PreDirectionalStreet', 'StreetName', 'PostTypeStreet', 'PostDirectionalStreet', 'SitusStreetName2', 'PostOffice', 'ZipCode', 'LASTUPDATED'];

// The county publishes no key to the Assessor's use codes. What each holds is plain from its parcels (read December 22, 2026): 0100 homes on
// lots, 0150 a home with a second one (one in six has a guest house), 0200 homes in mobile home parks, 0220 manufactured homes on their own land (all but
// three built since 1960), 0300 condominiums and townhomes by their legal descriptions, 0400 two or three units; 0000, 0050 and 0080 lots with no home.
function useOf(code, unit, bedrooms) {
  const c = String(code ?? '').trim();
  if (c === '0100' || c === '0150') return ['property', 'house'];
  if (c === '0200' || c === '0220') return ['property', 'mobile_home'];
  if (c === '0300') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (c === '0400') return ['building', 'multi_unit'];
  // Bedrooms in a building with a value under any other code: a home, of a kind the code doesn't say.
  if (bedrooms) return [unit ? 'unit' : 'property', null];
  if (c === '0000' || c === '0050' || c === '0080') return ['parcel', null];
  return ['other', null];
}

const HEAT = { Central: 'Central', Baseboard: 'Baseboard', Forced: 'Forced air', Electric: 'Electric', Wall: 'Wall', Radiant: 'Radiant', 'Heat Pump': 'Heat pump', 'Geo Thermal': 'Geothermal' };
const COOL = { CentralAC: 'Central air', RoomWall: 'Room or wall units', Window: 'Window units', Evaporative: 'Evaporative' };
const POOLS = { 'In-Ground Pool': 'In-ground pool', 'Both - Pool and Spa': 'Pool and spa', 'Indoor Pool': 'Indoor pool', 'Lap Pool': 'Lap pool', '2 Pools': 'Two pools', 'Hot Tub/Spa': 'Hot tub or spa', Spa: 'Spa' };
const WATER = { 'Public Water': 'Public water', 'Private Well': 'Private well', 'Shared Well': 'Shared well', Spring: 'Spring' };
const SEWER = { Public: 'Public sewer', Septic: 'Septic' };

const inRange = (value, most) => {
  const count = positive(value);
  return count && count <= most ? count : null;
};

function addressOf(row) {
  const number = String(row.HouseNumber ?? '').trim();
  // "UNIT 5", "SPACE 12" or the bare number, on the address's second line.
  const unit = word(row.SitusStreetName2) || '';
  const [pre, name, suffix, post] = [row.PreDirectionalStreet, row.StreetName, row.PostTypeStreet, row.PostDirectionalStreet].map((part) => word(part) || '');
  const address = /^[1-9]\d*$/.test(number) && name ? streetParts({ number, pre, name, suffix, post, unit }) : null;
  return address && { ...address, city: String(word(row.PostOffice) || '').toUpperCase(), zip: zipCode(row.ZipCode), line: onRecord([number, pre, name, suffix, post].filter(Boolean).join(' '), unit) };
}

function fromRow(row, { line, ...address }) {
  const parcel = word(row.APN);
  const [kind, homeType] = useOf(row.UseCode, address.unit, positive(row.TotalImproveValue) && positive(row.Bedrooms));
  const facts = { parcel_number: parcel, county: COUNTY, fips: FIPS };
  const home = kind === 'property' || kind === 'unit';
  put(facts, 'address_on_record', line);
  put(facts, 'county_use_code', word(row.UseCode));
  put(facts, 'legal_description', word(row.LegalDescription)?.slice(0, 300));
  // In Truckee the column names the town, which zones its own land.
  if (!/^TOWN OF/i.test(String(row.ZONING ?? ''))) put(facts, 'zoning', word(row.ZONING));
  // "NEVADA CITY CITY".
  put(facts, 'municipality', /^UNINCORPORATED/i.test(String(row.JURISDICTION ?? '')) ? null : word(row.JURISDICTION)?.replace(/ CITY$/i, ''));
  put(facts, 'school_district', word(row.ELEM)?.replace(/ - TA \d$/i, ''));
  if (home || kind === 'building') {
    // Two homes on a parcel have two years ("1938, 1985"), and nothing says which is whose.
    put(facts, 'year_built', year(row.YearBuilt));
    put(facts, 'stories', inRange(row.Stories, 5));
    const [, cool] = /Cooling: ([^,]+)/.exec(row.TemperatureControl ?? '') || [];
    const [, heat] = /Heat: ([^,]+)/.exec(row.TemperatureControl ?? '') || [];
    put(facts, 'heating', HEAT[heat?.trim()]);
    put(facts, 'cooling', COOL[cool?.trim()]);
  }
  if (home) {
    put(facts, 'living_sqft', positive(row.SquareFeetOnRecord));
    put(facts, 'bedrooms', inRange(row.Bedrooms, 15));
    put(facts, 'bathrooms', inRange(row.Baths, 15));
    put(facts, 'rooms', inRange(row.Rooms, 40));
    put(facts, 'fireplaces', Number(/^([12]) Fireplaces?$/.exec(row.Fireplaces ?? '')?.[1]) || null);
    put(facts, 'pool', POOLS[word(row.PoolSpa)]);
    const cars = String(row.VehicleBuildingType ?? '');
    if (/garage/i.test(cars) && !/carport/i.test(cars)) put(facts, 'garage_sqft', positive(row.VehicleBuildingSquareFeet));
    if (/^carport$/i.test(cars.trim())) put(facts, 'carport_sqft', positive(row.VehicleBuildingSquareFeet));
  }
  if (kind === 'building') {
    put(facts, 'gross_sqft', positive(row.SquareFeetOnRecord));
    if (positive(row.TotalUnits) > 1) facts.units = positive(row.TotalUnits);
  }
  put(facts, 'water_source', WATER[word(row.WaterSource)]);
  put(facts, 'sewer', SEWER[word(row.HasSewer)]);
  // A condominium's acres are its share of the complex.
  const deeded = positive(row.Acreage);
  const lot = kind !== 'unit' && String(row.UseCode ?? '').trim() !== '0300';
  if (lot) put(facts, 'lot_acres', deeded || positive(row.GISACRES));
  // California's assessed values (Proposition 13), before exemptions.
  put(facts, 'assessed_land_value', positive(row.TotalLandValue));
  put(facts, 'assessed_building_value', positive(row.TotalImproveValue));
  put(facts, 'assessed_value', (positive(row.TotalLandValue) || 0) + (positive(row.TotalImproveValue) || 0) || null);
  if (facts.assessed_value) put(facts, 'value_year', year(row.RollYear));
  return { id: `pp:${kind}:${FIPS}:${parcel}`, kind, home_type: homeType, address, facts, ...(lot && !deeded ? mapLot(facts, 'lot_acres') : {}) };
}

async function* build({ work }) {
  const dir = path.join(work, 'ca-nevada');
  let newest = 0;
  // A parcel with several addresses is filed at its first with no unit, or at its first.
  const addresses = new Map();
  for await (const row of cached(path.join(dir, 'addresses.jsonl.gz'), () => layerRows(ADDRESSES, ADDRESS_COLUMNS))) {
    newest = Math.max(newest, Number(row.LASTUPDATED) || 0);
    const address = addressOf(row);
    if (address && (!addresses.has(row.APN) || (addresses.get(row.APN).unit && !address.unit))) addresses.set(row.APN, address);
  }
  const records = new Map();
  let noAddress = 0;
  for await (const row of cached(path.join(dir, 'parcels.jsonl.gz'), () => layerRows(LAYER, COLUMNS))) {
    newest = Math.max(newest, Number(row.LastParcelUpdate) || 0);
    if (row.Status !== 'A') continue;
    if (!addresses.has(row.APN)) {
      noAddress += 1;
      continue;
    }
    const record = fromRow(row, addresses.get(row.APN));
    if (!records.has(record.id)) records.set(record.id, record);
  }
  const list = [...records.values()];
  log(`${COUNTY}: ${list.length} parcels, ${noAddress} without a street number`);
  for (const building of condoBuildings(list, { fips: FIPS, county: COUNTY })) list.push(building);
  yield {
    fips: FIPS, state: 'CA', name: COUNTY, publisher: 'Nevada County', dataset: 'parcel information and site addresses', method: 'county', source: 'ca-nevada', as_of: isoDate(newest), stale_after_days: 450, records: list,
  };
}

// The parcel layer's own shapes, by the parcel number each record carries (the same columns): what lib/measure.cjs
// measures a lot's area and counts its buildings on (measured rows, held off until the county's measured_rows switch is on).
const parcelShapes = { url: LAYER, fields: ['APN'], key: (row) => word(row.APN) };

module.exports = {
  parcelShapes,
  build,
  dictionary: {
    layer: [LAYER, ADDRESSES],
    facts: { year_built: 'YearBuilt', living_sqft: 'SquareFeetOnRecord', gross_sqft: 'SquareFeetOnRecord', bedrooms: 'Bedrooms', bathrooms: 'Baths', rooms: 'Rooms', stories: 'Stories', fireplaces: 'Fireplaces', heating: 'TemperatureControl', cooling: 'TemperatureControl', pool: 'PoolSpa', garage_sqft: 'VehicleBuildingSquareFeet', carport_sqft: 'VehicleBuildingSquareFeet', units: 'TotalUnits', lot_acres: 'Acreage', assessed_land_value: 'TotalLandValue', assessed_building_value: 'TotalImproveValue', assessed_value: 'TotalLandValue + TotalImproveValue' },
  },
};
