'use strict';
// Tennessee counties, from the parcel layers their own offices, or a city, a utility, an emergency communications district or a regional development district in them, publish on ArcGIS
// Online, each parcel joined to the assessment system the counties share with the state: the main building's kind, year, living area and stories, the county's appraised values
// (Tennessee appraises at full market value) and the last sale it accepted. No bedrooms or baths. Blount's layer says its maps are for assessment and not surveys; the others state no
// terms, and none limits use. The Comptroller's own files say any company may use them for any purpose, but ask a person to fill in a form for each county, so they aren't read (all
// read December 22, 2026). Owner, mailing and tax relief columns are in the layers and never asked for: the only ZIP in them is the owner's, so ZIPs come from Pantopus's address
// registry. A layer whose assessments are from before 2024, or more than two years old, gives its buildings and lots, not values and sales
// that have changed since.

const path = require('node:path');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { layerRows, cached } = require('../lib/services.cjs');
const { year, zipCode, isoDate, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { isHomeSale } = require('../lib/sales.cjs');
const { mapLot } = require('../lib/held.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { slowly, severalLayers } = require('../lib/one-layer.cjs');
const { mapped } = require('../lib/mapped-layer.cjs');
const { censusZones } = require('../lib/zip-zones.cjs');
const { placeRecords } = require('../lib/address-places.cjs');
const { log } = require('../lib/log.cjs');

const SOUTHEAST = 'services8.arcgis.com/wdIYdjK0MpdHUMcM/arcgis/rest/services/';
const DISTRICT = 'the Southeast Tennessee Development District';
// `least`: fewer records and the layer has changed. `parts`: the parcel's number is in pieces. `acres`: the lot's column. `flat`: a table without shapes. `lower`: its columns'
// names are in small letters. `old`: its assessments are from before 2024. `dash`: its addresses are "STREET-NUMBER".
const COUNTIES = {
  47003: { name: 'Bedford', layer: 'services5.arcgis.com/stdeQLycoro1cFrh/arcgis/rest/services/ParcelsNEW/FeatureServer/0', oid: 'FID', least: 13000, old: true },
  47007: { name: 'Bledsoe', and: DISTRICT, layer: `${SOUTHEAST}Parcels_Joined_3_7_25/FeatureServer/0`, oid: 'FID', read: 'export', least: 5200 },
  47009: { name: 'Blount', layer: 'services3.arcgis.com/NIOS5f3vobGvnGtD/arcgis/rest/services/BlountParcels/FeatureServer/0' },
  47015: { name: 'Cannon', and: 'the Upper Cumberland Development District', layer: 'services1.arcgis.com/EMZFDxQzNQloLbAf/arcgis/rest/services/Parcels_Cannon_CAMA/FeatureServer/0', oid: 'FID', read: 'plain', least: 4500, old: true },
  47031: { name: 'Coffee', and: 'the City of Manchester\u2019s water and sewer department', layer: 'services8.arcgis.com/zy33d4XAzkBSw7Ve/arcgis/rest/services/Coffee_County_Parcels/FeatureServer/0', oid: 'FID', read: 'export', least: 20000, parts: true },
  47035: { name: 'Cumberland', and: 'the Upper Cumberland Development District', layer: 'services1.arcgis.com/EMZFDxQzNQloLbAf/arcgis/rest/services/Parcels_CAMA/FeatureServer/0', oid: 'FID', read: 'plain', least: 25000, old: true },
  47041: { name: 'DeKalb', and: 'its emergency communications district', layer: 'services.arcgis.com/2QY00t5f63eKIqeg/arcgis/rest/services/Parcels/FeatureServer/0', read: 'plain', least: 8000, lower: true },
  47047: { name: 'Fayette', layer: 'services1.arcgis.com/ugpC6Yksa0QOxbEI/arcgis/rest/services/Districts_wRoads_ArcGIS_online/FeatureServer/3', least: 13000, old: true },
  47051: { name: 'Franklin', and: 'the City of Winchester', layer: 'services8.arcgis.com/wdfTR9YtFQnql9l3/arcgis/rest/services/Parcels_Countywide/FeatureServer/0', oid: 'FID', least: 15000 },
  47053: { name: 'Gibson', and: 'the Gibson County Utility District', layer: 'services2.arcgis.com/NFbnhi2zVCqLZSH6/arcgis/rest/services/Parcels/FeatureServer/0', least: 18000 },
  47059: { name: 'Greene', layer: 'services8.arcgis.com/wJODWgtP5NZSwn3k/arcgis/rest/services/Greene_County_Official_Zoning_Map_WFL1/FeatureServer/19', read: 'export', least: 25000 },
  47085: { name: 'Humphreys', and: 'the Greater Nashville Regional Council', layer: 'services3.arcgis.com/pXGyp7DHTIE4RXOJ/arcgis/rest/services/Humphreys_Parcels_2025/FeatureServer/0', oid: 'FID', read: 'export', least: 6500 },
  47089: { name: 'Jefferson', layer: 'services7.arcgis.com/in9ruKxwZKI20efQ/arcgis/rest/services/Parcel_Upload/FeatureServer/0', oid: 'FID', least: 20000 },
  47099: { name: 'Lawrence', and: 'its emergency communications district', layer: 'services9.arcgis.com/5SWQTB2G8AH9RQYE/arcgis/rest/services/Layers/FeatureServer/24', oid: 'FID', least: 14000 },
  47105: { name: 'Loudon', and: 'the City of Loudon', layer: 'services9.arcgis.com/vVqbdpdhMjxB9HeC/arcgis/rest/services/Parcels_CAMA_A_05042022/FeatureServer/0', oid: 'FID', least: 20000, old: true },
  47107: { name: 'McMinn', and: DISTRICT, layer: `${SOUTHEAST}McMinn_Parcels_Joined_3_7_25/FeatureServer/0`, oid: 'FID', read: 'export', least: 18000, dash: true },
  47113: { name: 'Madison', and: 'the City of Jackson', layer: 'services3.arcgis.com/k6aQP9AQncZQEtBv/arcgis/rest/services/Cadastral/FeatureServer/46', least: 32000, acres: 'CAMADEEDAC', flat: true },
  47115: { name: 'Marion', and: DISTRICT, layer: `${SOUTHEAST}Parcels_Joined_372025/FeatureServer/0`, oid: 'FID', read: 'export', least: 9000 },
  47117: { name: 'Marshall', and: 'the City of Lewisburg', layer: 'services8.arcgis.com/E68Q0SbRw4wetYwA/arcgis/rest/services/Marshall_Co_Parcels_w_Assessment/FeatureServer/0', read: 'export', least: 11000 },
  47119: { name: 'Maury', and: 'the City of Columbia', layer: 'services6.arcgis.com/ubRvNDgGwwJuZMcL/arcgis/rest/services/Parcels/FeatureServer/1', oid: 'FID' },
  47121: { name: 'Meigs', and: DISTRICT, layer: `${SOUTHEAST}Meigs_Parcels_Joined_3_7_25/FeatureServer/0`, oid: 'FID', read: 'export', least: 4500 },
  47123: { name: 'Monroe', layer: 'services9.arcgis.com/ce7KWJtkyRqyMe6X/arcgis/rest/services/Parcels_Update/FeatureServer/0', oid: 'FID', least: 18000 },
  47131: { name: 'Obion', and: 'Union City', layer: 'services2.arcgis.com/DbbLhLFEB4kIrNAR/arcgis/rest/services/Parcels/FeatureServer/0', least: 11000, old: true },
  47139: { name: 'Polk', and: DISTRICT, layer: `${SOUTHEAST}Polk_Parcels_424/FeatureServer/0`, oid: 'FID', read: 'export', least: 6500 },
  47143: { name: 'Rhea', and: DISTRICT, layer: `${SOUTHEAST}Rhea_Parcels_Joined_3_7_25/FeatureServer/0`, oid: 'FID', read: 'export', least: 11000 },
  47149: { name: 'Rutherford', layer: 'services.arcgis.com/36I6IHIdr660pAyH/arcgis/rest/services/ParcelsCAMA1/FeatureServer/0', oid: 'OBJECTID_1', read: 'rutherford' },
  47153: { name: 'Sequatchie', and: DISTRICT, layer: `${SOUTHEAST}Parcels_Joined_1625/FeatureServer/0`, oid: 'FID', read: 'export', least: 5000 },
  47155: { name: 'Sevier', layer: 'services1.arcgis.com/Qu4yM4JJvNoC2GKw/arcgis/rest/services/Parcel_Sevier_County/FeatureServer/0', read: 'export' },
  47163: { name: 'Sullivan', and: 'the City of Bristol', layer: 'services5.arcgis.com/nnPdUHKQP39nTRCn/arcgis/rest/services/Parcels/FeatureServer/0', read: 'export' },
  47165: { name: 'Sumner', and: 'its emergency communications district', layer: 'services8.arcgis.com/8jhIZBvwlxdbJdGN/arcgis/rest/services/ParcelsCAMA/FeatureServer/0' },
  47167: { name: 'Tipton', layer: 'services3.arcgis.com/dpcWjCfPyDdLMs5n/arcgis/rest/services/Parcels_COT/FeatureServer/53', oid: 'FID', read: 'export', least: 19000, parts: true },
  47177: { name: 'Warren', and: 'the City of McMinnville', layer: 'services3.arcgis.com/u2GVj9XBeyjTKkMn/arcgis/rest/services/2024_Parcel_Data/FeatureServer/0', oid: 'FID', least: 13000, old: true },
  47179: { name: 'Washington', layer: 'services3.arcgis.com/nLnrKGwI08veJ5uu/arcgis/rest/services/Parcels/FeatureServer/0' },
  47189: { name: 'Wilson', layer: 'services2.arcgis.com/0lW6bjFI0RIjy5uB/arcgis/rest/services/Wilson_Parcels/FeatureServer/0' },
};

// The system's two exports, and Rutherford's own system.
const BUILDING = ['PARCELID', 'IMPTYPE', 'YRBLT', 'STORIES', 'SFLA', 'BLDGS', 'NUM_MH', 'ZONING', 'CALC_ACRE', 'IMPVAL', 'APPRAISAL', 'SALEDATE', 'PRICE', 'VI'];
const COLUMNS = {
  view: [...BUILDING, 'ST_NUM', 'STREET', 'PROPTYPE', 'EFFYRBLT', 'LANDVAL', 'AR', 'DEEDBKPG', 'UPDATED'],
  export: [...BUILDING, 'ADDRESS', 'CLASS', 'LANDMKTVAL', 'DEED_BOOK', 'DEED_PAGE', 'LASTUPDATE'],
  // As the export, with nothing of the building.
  plain: ['PARCELID', 'BLDGS', 'NUM_MH', 'ZONING', 'CALC_ACRE', 'IMPVAL', 'APPRAISAL', 'SALEDATE', 'PRICE', 'VI', 'ADDRESS', 'CLASS', 'LANDMKTVAL', 'DEED_BOOK', 'DEED_PAGE', 'LASTUPDATE'],
  rutherford: ['ParcelID', 'FormattedLocation', 'LocationCity', 'LocationZip', 'BuildingTypeDescription', 'YearBuilt', 'TotalFinishedArea', 'StoryHeight', 'CALCACRES', 'TotalValue', 'TotalLandValue', 'TotalBuildingValue', 'SaleDate', 'SalePrice', 'LegalReference'],
};

const HOUSE = 'Single-family home';
const USES = { house: HOUSE, townhouse: 'Townhouse', condo: 'Condominium', mobile_home: 'Manufactured home', multi_unit: 'Two to four homes', apartment: 'Apartments' };
// The system's improvement types: 01, 05 and 51 "Single Family", 03 "Special_Res", 07 "Rental", 09 "Exceptional", 47 "Prefab", 04 "Townhouse", 08 "Condo
// Res", 12 "Condo Com" (condominiums rented by the night, in Sevier), 02 "Duplex", 06 and 10 "Apartment", 50 "Manufactured". A cabin let to visitors
// is assessed as commercial, so the building's type says what it is, not the parcel's class.
// Land classed 00 (homes), 10 and 11 (farms), 12 (forest) or 13 (open space).
const HOME_LAND = /^(?:00|10|11|12|13)\b/;
function kindOf(type, unit, { vacant, mobile, built, landClass }) {
  if (/^(?:01|03|05|07|09|47|51)$/.test(type)) return ['property', 'house'];
  if (type === '04') return ['property', 'townhouse'];
  if (type === '08' || type === '12') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (type === '50' || (!type && mobile)) return ['property', 'mobile_home'];
  if (type === '02') return ['building', 'multi_unit'];
  if (type === '06' || type === '10') return ['building', 'apartment'];
  // Some buildings are only a value. Worth $20,000 or more on land classed for homes or farms, what stands there isn't said.
  if (!type && built >= 20000 && HOME_LAND.test(landClass)) return ['property', null];
  return !type && vacant ? ['parcel', null] : ['other', null];
}

/** What stands on a parcel whose layer says nothing of its building: a value for one, on land classed for homes or farms. */
function plainKind(row) {
  if (!positive(row.IMPVAL)) return positive(row.NUM_MH) ? ['property', 'mobile_home'] : ['parcel', null];
  return HOME_LAND.test(String(row.CLASS ?? '').trim()) ? ['property', null] : ['other', null];
}

// "059G A 007.00", with the interest's number after it when the parcel holds several: from "090 059G A 00700 000 2027", which ends in the tax year.
const PARCEL = /^\d{3} (\d{3}[A-Z]?)\s+(?:([A-Z]{1,2})\s+)?(\d{3})(\d{2})([A-Z]?)\s*(\d{3})\s+\d{4}$/;
function parcelNumber(text) {
  const [, map, group, whole, part, letter = '', interest] = PARCEL.exec(String(text ?? '').trim()) || [];
  return map ? [map, group, `${whole}.${part}${letter}`, interest === '000' ? '' : interest].filter(Boolean).join(' ') : null;
}

// The number is a column of its own ("123", "123 A", "123 -125"), or ends the line ("MAIN ST 123"), where a road's own number can stand alone ("HWY 66").
const ROAD_ONLY = /^(?:OLD |NEW |US |U S |ST(?:ATE)? |TN )*(?:HWY|HIGHWAY|ROUTE|RTE?|SR|INTERSTATE|I)$/;
function siteLine(row, dash) {
  if (row.STREET !== undefined) {
    const [, number, letter = ''] = /^(\d+)(?:\s?([A-Z])$)?/.exec(String(row.ST_NUM ?? '').trim()) || [];
    return Number(number) && word(row.STREET) ? `${number}${letter} ${word(row.STREET)}` : null;
  }
  // McMinn puts a dash before it, since its roads have numbers: "COUNTY RD 609-145".
  const ends = dash ? /^(.*\S)\s?-\s?(\d+)(?:\s?([A-Z]))?$/ : /^(.*\S)\s+(\d+)(?:\s?([A-Z]))?$/;
  const [, street, number, letter = ''] = ends.exec(String(row.ADDRESS ?? '').replace(/\s+/g, ' ').trim().toUpperCase()) || [];
  return Number(number) && (dash || !ROAD_ONLY.test(street)) ? `${number}${letter} ${street}` : null;
}

function addSale(facts, { date, price, deed, market }, today) {
  const sold = isoDate(date);
  if (!sold || sold > today || !isHomeSale(price)) return;
  facts.sale_price = Number(price);
  facts.sale_date = sold;
  put(facts, 'sale_document', deed);
  if (market) facts.sale_market = true;
}

function sharedSystem(fips, county, row, { pieces, today, read, old, dash, acres: lot = 'CALC_ACRE' }) {
  const number = parcelNumber(row.PARCELID);
  const line = number && siteLine(row, dash);
  const address = line && parse(line);
  if (!address?.name) return null;
  const type = String(row.IMPTYPE ?? '').trim();
  const [kind, homeType] = read === 'plain' ? plainKind(row) : kindOf(type, address.unit, { vacant: !positive(row.BLDGS), mobile: positive(row.NUM_MH), built: positive(row.IMPVAL), landClass: String(row.CLASS ?? row.PROPTYPE ?? '').trim() });
  const home = kind === 'property' || kind === 'unit';
  // The columns describe the first building. Where a parcel has several, which one the address means isn't said.
  const one = Number(row.BLDGS) <= 1;
  const facts = { parcel_number: number, county, fips };
  put(facts, 'address_on_record', onRecord(line));
  put(facts, 'land_use', USES[homeType] || (kind === 'parcel' ? 'Vacant land' : null));
  put(facts, 'county_use_code', type || null);
  put(facts, 'zoning', word(row.ZONING));
  if (one && (home || kind === 'building')) {
    put(facts, 'year_built', year(row.YRBLT));
    if (row.EFFYRBLT) put(facts, 'effective_year_built', year(row.EFFYRBLT));
    put(facts, 'stories', positive(row.STORIES));
    put(facts, home ? 'living_sqft' : 'gross_sqft', positive(row.SFLA));
  }
  if (!old) {
    put(facts, 'market_value', positive(row.APPRAISAL));
    put(facts, 'market_land_value', positive(row.LANDVAL ?? row.LANDMKTVAL));
    put(facts, 'market_building_value', positive(row.IMPVAL));
  }
  // The layer's own measure of the shape. A condominium's is its complex's, and a parcel drawn in pieces has one for each.
  let mapped = {};
  const acres = positive(row[lot]);
  if (kind !== 'unit' && !/^(?:08|12)$/.test(type) && pieces === 1 && acres > 0.005) {
    facts.lot_acres = Math.round(acres * 10000) / 10000;
    mapped = mapLot(facts, 'lot_acres');
  }
  const deed = word(row.DEEDBKPG)?.replace(/\s+/g, '') || [row.DEED_BOOK, row.DEED_PAGE].map((part) => word(part)).filter((part) => /[1-9]/.test(part || '')).join('/');
  // VI: vacant or improved when it sold. AR "A": the county accepted the sale as a market one.
  if (!old) addSale(facts, { date: row.SALEDATE, price: row.PRICE, deed: deed || null, market: row.AR === 'A' && row.VI === 'I' }, today);
  return { id: `pp:${kind}:${fips}:${number.replace(/\s+/g, '-')}`, kind, home_type: homeType, address: { ...address, city: '', zip: '' }, facts, ...mapped };
}

function rutherford(fips, county, row, { pieces, today }) {
  const line = word(row.FormattedLocation);
  const address = /^[1-9]/.test(line || '') ? parse(line) : null;
  if (!address?.name) return null;
  const type = (word(row.BuildingTypeDescription) || '').toUpperCase();
  let [kind, homeType] = type ? ['other', null] : ['parcel', null];
  if (/^SINGLE FAM|^MODULAR|^LOG|^CABIN/.test(type)) [kind, homeType] = ['property', 'house'];
  else if (/^TOWNH/.test(type)) [kind, homeType] = ['property', 'townhouse'];
  else if (/^CONDO/.test(type)) [kind, homeType] = address.unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  else if (/^(?:MOBILE|MANUFACT|DOUBLE ?WIDE|SINGLE ?WIDE)/.test(type)) [kind, homeType] = ['property', 'mobile_home'];
  else if (/^(?:DUPLEX|TRIPLEX|QUAD|FOURPLEX)/.test(type)) [kind, homeType] = ['building', 'multi_unit'];
  else if (/^AP(?:AR)?T/.test(type)) [kind, homeType] = ['building', 'apartment'];
  const home = kind === 'property' || kind === 'unit';
  const number = String(row.ParcelID).trim();
  const facts = { parcel_number: number, county, fips };
  put(facts, 'address_on_record', onRecord(line));
  put(facts, 'land_use', USES[homeType] || (kind === 'parcel' ? 'Vacant land' : null));
  if (home || kind === 'building') {
    put(facts, 'year_built', year(row.YearBuilt));
    put(facts, 'stories', positive(row.StoryHeight));
    put(facts, home ? 'living_sqft' : 'gross_sqft', positive(row.TotalFinishedArea));
  }
  put(facts, 'market_value', positive(row.TotalValue));
  put(facts, 'market_land_value', positive(row.TotalLandValue));
  put(facts, 'market_building_value', positive(row.TotalBuildingValue));
  let mapped = {};
  const acres = positive(row.CALCACRES);
  if (kind !== 'unit' && !/^CONDO/.test(type) && pieces === 1 && acres > 0.005) {
    facts.lot_acres = Math.round(acres * 10000) / 10000;
    mapped = mapLot(facts, 'lot_acres');
  }
  addSale(facts, { date: row.SaleDate, price: row.SalePrice, deed: word(row.LegalReference) }, today);
  return { id: `pp:${kind}:${fips}:${number}`, kind, home_type: homeType, address: { ...address, city: (word(row.LocationCity) || '').toUpperCase().replace(/^MT /, 'MOUNT '), zip: zipCode(row.LocationZip) || '' }, facts, ...mapped };
}

async function countyRelease(work, fips, today) {
  const { name, and, layer, oid = 'OBJECTID', read = 'view', least = 30000, parts, acres = 'CALC_ACRE', flat, lower, old, dash } = COUNTIES[fips];
  const county = `${name} County`;
  const rows = new Map();
  const pieces = new Map();
  let newest = '';
  const own = read === 'rutherford';
  const columns = COLUMNS[read].flatMap((name) => (name === 'PARCELID' && parts ? ['CONUM', 'CMAP', 'GP', 'PARCEL', 'SI'] : name === 'CALC_ACRE' ? acres || [] : name)).map((name) => (lower ? name.toLowerCase() : name));
  for await (const said of cached(path.join(work, 'tn-counties', `${fips}.jsonl.gz`), () => layerRows(`https://${layer}`, columns, { oid, ...(own || flat ? {} : { centroids: '4326' }) }))) {
    const row = lower ? Object.fromEntries(Object.entries(said).map(([name, value]) => [name === 'centroid' ? name : name.toUpperCase(), value])) : said;
    if (parts) row.PARCELID = [row.CONUM, row.CMAP, row.GP, String(row.PARCEL ?? '').replace('.', ''), row.SI || '000', '2026'].map((part) => String(part ?? '').trim()).filter(Boolean).join(' ');
    const number = own ? word(row.ParcelID) : parcelNumber(row.PARCELID);
    if (!number) continue;
    pieces.set(number, (pieces.get(number) || 0) + 1);
    if (!rows.has(number)) rows.set(number, row);
    const updated = isoDate(row.UPDATED ?? row.LASTUPDATE);
    if (updated > newest && updated <= today) newest = updated;
  }
  const { aged, stale_after_days: stands } = slowly(newest || today, today);
  const records = [];
  const points = new Map();
  for (const [number, row] of rows) {
    const record = (own ? rutherford : sharedSystem)(fips, county, row, { pieces: pieces.get(number), today, read, old: old || aged, dash, acres });
    if (!record) continue;
    records.push(record);
    if (row.centroid) points.set(record.id, row.centroid);
  }
  log(`${county}: ${records.length} of ${rows.size} parcels have an address`);
  if (records.length < 0.45 * rows.size || records.length < least) throw new Error(`${county}'s layer no longer holds its addresses`);
  for (const building of condoBuildings(records, { fips, county })) records.push(building);
  if (!own) placeRecords(records, ({ id }) => points.get(id), { work, fips, state: 'TN', name: county });
  return {
    fips, state: 'TN', name: county, publisher: and ? `${county} and ${and}` : `${county} Property Assessor`, dataset: 'parcels and assessments', method: 'county', source: 'tn-counties', as_of: newest || today, stale_after_days: old ? 2200 : stands, records,
  };
}

/** "MAIN ST 123": the number ends the line. A road's own number standing alone ("HWY 66") is no house's. */
const numberLast = (column) => ({ columns: [column], of: (row) => siteLine({ ADDRESS: row[column] }) || '' });
const money = (text) => Number(String(text ?? '').replace(/[$,\s]/g, '')) || null;
const dollars = (column) => ({ columns: [column], of: (row) => money(row[column]) });
// Montgomery's building columns describe a parcel's first building. Where it has several, which one the address means isn't said.
const alone = (column, of = (value) => value) => ({ columns: [column, 'TotalCards'], of: (row) => (row.TotalCards > 1 ? null : of(row[column])) });
/** "2.1" is two baths and a half one. A bigger part ("2.5") could mean either thing. */
const baths = (count) => {
  const [full, half] = [Math.floor(Number(count) || 0), Math.round(((Number(count) || 0) % 1) * 10)];
  return half <= 3 ? [full, half] : [];
};
function montgomeryKind(row) {
  const type = word(row.BldgTypeDesc) || '';
  const units = Number(row.NoUnits) || 0;
  if (!type) return ['parcel', null];
  if (/MANUFACTURED|^MH /.test(type)) return row.TotalCards > 1 ? ['building', null] : ['property', 'mobile_home'];
  if (/^(?:ATYPICAL )?SINGLE FAMILY/.test(type)) return ['property', 'house'];
  if (/^TOWN HSE/.test(type)) return units > 1 || row.TotalCards > 1 ? ['building', units > 4 || row.TotalCards > 4 ? 'apartment' : 'multi_unit'] : ['property', 'townhouse'];
  if (/^MULTIPLE RESIDENCE/.test(type)) return ['building', units > 4 || row.TotalCards > 1 ? 'apartment' : 'multi_unit'];
  if (/^APTS/.test(type)) return ['building', 'apartment'];
  return /RESIDENTIAL UNITS/.test(type) ? ['building', null] : ['other', null];
}
// Land use 11 is "household units", alone or beside a farm's 81 or idle land's 91.
const dyerKind = (row, unit) => kindOf(String(row.IMPTYPE ?? '').trim(), unit, { vacant: !positive(row.BLDGS), mobile: positive(row.NUM_MH), built: positive(row.IMPVAL), landClass: String(row.PROPTYPE ?? '').trim() });
const hamblenKind = (row) => {
  const use = word(row.LANDUSE) || '';
  if (/\b11\b/.test(use)) return positive(row.IMPVAL) ? ['property', null] : ['parcel', null];
  return !use || /^(?:81|83|91|92|93|99)\b/.test(use) ? ['parcel', null] : ['other', null];
};
// Williamson's land classes: the state's, after 1025 (00 homes, 10 to 13 farms, forest and open space), and two of its own for condominiums, 1307088 and, taxed as businesses, 1307091. Its parcel type 6 is a unit in one.
const WILLIAMSON_HOMES = /^(?:1025(?:00|10|11|12|13)|1307088)$/;
function williamsonKind(row, unit) {
  if (!positive(row.IMP_VAL)) return ['parcel', null];
  if (!WILLIAMSON_HOMES.test(String(row.PROP_TYP))) return ['other', null];
  return String(row.PARCEL_TYP) === '6' ? [unit ? 'unit' : 'property', unit ? 'condo' : null] : ['property', null];
}
// "063D B 00700 00001063D" is map 63D, group B, parcel 7.00; the three digits after it are a unit's or an interest's, and the rest repeats the district and the map.
const williamsonNumber = {
  columns: ['PARCEL_ID'],
  of: (row) => {
    const [, map, group, whole, part, letter, interest] = /^(\d{3}[A-Z ]) ([A-Z ]) (\d{3})(\d{2})([A-Z ])(\d{3})\d{2}\d{3}[A-Z]?$/.exec(row.PARCEL_ID || '') || [];
    return map ? [map.trim(), group.trim(), `${whole}.${part}`, `${letter.trim()}${interest === '000' ? '' : interest}`].filter(Boolean).join(' ') : null;
  },
};
// Counties whose layers aren't in the shared system's columns. Chester's and Hardin's are on their towns' accounts: Chester's from a table of the county's own, Hardin's with nothing but addresses, whose lots are measured on the map.
// The Comptroller says any company may use Hardin's parcels; it doesn't keep Chester's, and no limit on use is stated on them or on the county's own pages.
const OTHERS = severalLayers('tn-counties', [
  // Williamson (Franklin, Brentwood): the layer the county's own public map draws, with address, living area, appraised values and lot. Its sales have no dates. The Property Assessor's search site bars collecting
  // from it in bulk, so nothing is read there; the map and its layer state only a disclaimer. The founder decided on December 23, 2026 that the layer may be used.
  mapped({
    fips: '47187', state: 'TN', name: 'Williamson County', publisher: 'Williamson County', dataset: 'parcels with assessment data',
    layer: 'https://services8.arcgis.com/hkhKI6Qq7rjvBjZU/arcgis/rest/services/Parcels/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('370', '371', '372', '384'), areas: '2274', least: 84700,
    number: williamsonNumber, line: 'ADDRESS', sqft: 'SQFT_ASSES', market: 'TOTAL_MARK', land: 'LAND_MARKE', building: 'IMP_VAL',
    kind: { columns: ['PROP_TYP', 'PARCEL_TYP', 'IMP_VAL'], of: williamsonKind }, shared: { columns: ['PARCEL_TYP'], of: (row) => String(row.PARCEL_TYP) === '6' },
  }),
  mapped({
    fips: '47023', state: 'TN', name: 'Chester County', publisher: 'Chester County and the City of Henderson', dataset: 'parcels and assessments',
    layer: 'https://services5.arcgis.com/MIyIwJK6ULSfzkuo/arcgis/rest/services/CHESTER_COUNTY_DATA/FeatureServer/3', zones: () => censusZones('383'), least: 6000, slow: true,
    number: 'GISLINK', line: numberLast('PROPADDR'), market: 'APRVAL', land: 'LNDVALMKT', building: 'IMPVAL', drawnAcres: 'CALC_ACRE',
  }),
  mapped({
    fips: '47071', state: 'TN', name: 'Hardin County', publisher: 'Hardin County and the City of Savannah', dataset: 'parcels',
    layer: 'https://services8.arcgis.com/QuuhNNKD3xQ6RqEv/arcgis/rest/services/Hardin_Parcels_(Public)/FeatureServer/12', zones: () => censusZones('383', '384'), areas: '2274', least: 12000, slow: true,
    number: 'ID', line: numberLast('ADDRESS'),
  }),
  // Montgomery (Clarksville): the Assessor's own "Public Parcels", which its site invites anyone to load, with the whole record: living area, baths and (for a few) bedrooms, the county's market values and the last sale.
  // Its map viewer states only disclaimers (read December 23, 2026). A row is a building, and the first is the parcel's. Sellers, buyers, owners and mail are in the layer and never asked for.
  mapped({
    fips: '47125', state: 'TN', name: 'Montgomery County', publisher: 'Montgomery County Assessor of Property', dataset: 'public parcels',
    layer: 'https://gis.montgomerytn.gov/gisserver/rest/services/PublicParcels/MapServer/0', read: { where: 'BldgCardNo <= 1', outlines: true }, zones: () => censusZones('370', '371', '422'), least: 70000,
    number: 'ParcelNo', id: 'ParcelNo', line: 'PropertyAddress', city: 'PropertyCity', market: dollars('MktAppraisedValue'), land: dollars('MktLandValue'), building: dollars('TotalImprovementValue'), acres: 'DeedAcreage', drawnAcres: 'CalcAcreage',
    year: alone('YearBuilt'), sqft: alone('LivingArea'), stories: alone('NoStories'), beds: alone('NoBeds'), full: alone('NoBaths', (count) => baths(count)[0]), half: alone('NoBaths', (count) => baths(count)[1]),
    kind: { columns: ['BldgTypeDesc', 'NoUnits', 'TotalCards', 'VacantLand'], of: montgomeryKind }, words: { columns: ['BldgTypeDesc'], of: (row, unit) => USES[montgomeryKind(row, unit)[1]] || null },
    // "Q": the county counts it as a market sale. Others are gifts, several parcels on one deed, or worse.
    sale: { price: { columns: ['SalesPrice', 'ReasonCode'], of: (row) => (row.ReasonCode === 'Q' ? money(row.SalesPrice) : null) }, date: 'SalesDate', good: { columns: ['ReasonCode', 'SaleType'], of: (row) => row.ReasonCode === 'Q' && row.SaleType === 'IMPROVED' } },
  }),
  mapped({
    fips: '47159', state: 'TN', name: 'Smith County', publisher: 'Smith County and the Upper Cumberland Development District', dataset: 'parcels of September 2024',
    layer: 'https://services1.arcgis.com/EMZFDxQzNQloLbAf/arcgis/rest/services/Smith_Parcels_240930/FeatureServer/0', read: { oid: 'FID' }, zones: () => censusZones('370', '385', '371'), least: 7800, slow: true,
    number: 'Parcel_Num', id: 'Parcel_Num', line: numberLast('Address'), acres: 'Deed_Acres',
  }),
  // Hamblen (Morristown): the county's parcels as Morristown-Hamblen GIS posts them, only disclaimers (read December 23, 2026). Its one sale is of the land before it was built on, and its ZIP is the owner's: neither is asked for.
  mapped({
    fips: '47063', state: 'TN', name: 'Hamblen County', publisher: 'Hamblen County and Morristown-Hamblen GIS', dataset: 'parcels and assessments',
    layer: 'https://services.mh-gis.com/server/rest/services/ParcelPublishing/Parcels/FeatureServer/0', zones: () => censusZones('377', '378'), least: 23900,
    number: 'GISLINK', id: 'GISLINK', line: { columns: ['ST_NUM', 'STREET'], of: (row) => siteLine(row) || '' }, market: 'APPRAISAL', land: 'LANDVAL', building: 'IMPVAL', acres: 'CAMADEEDAC', drawnAcres: 'CALC_ACRE', year: 'YRBLT', stories: 'STORIES',
    kind: { columns: ['LANDUSE'], of: hamblenKind },
  }),
  // Dyer (Dyersburg): the county's parcels in the state's shared system, as the City of Dyersburg posts them. The city's terms have a reader hold it harmless, which the founder accepted on December 23, 2026.
  mapped({
    fips: '47045', state: 'TN', name: 'Dyer County', publisher: 'Dyer County and the City of Dyersburg', dataset: 'parcels and assessments',
    layer: 'https://services9.arcgis.com/VMOLE8yZydgJ7F44/arcgis/rest/services/OpenGov/FeatureServer/2', read: { oid: 'FID' }, zones: () => censusZones('380', '382', '383'), least: 13000,
    number: 'GISLINK', id: 'PARCELID', line: { columns: ['ST_NUM', 'STREET'], of: (row) => siteLine(row) || '' }, market: 'APPRAISAL', land: 'LANDVAL', building: 'IMPVAL', drawnAcres: 'CALC_ACRE', year: 'YRBLT', effective: 'EFFYRBLT', sqft: 'SFLA', stories: 'STORIES',
    kind: { columns: ['IMPTYPE', 'BLDGS', 'NUM_MH', 'IMPVAL', 'PROPTYPE'], of: dyerKind }, words: { columns: ['IMPTYPE', 'BLDGS', 'NUM_MH', 'IMPVAL', 'PROPTYPE'], of: (row) => { const [kind, home] = dyerKind(row, ''); return USES[home] || (kind === 'parcel' ? 'Vacant land' : null); } },
    sale: { price: 'PRICE', date: 'SALEDATE', deed: 'DEEDBKPG', good: { columns: ['AR', 'VI'], of: (row) => row.AR === 'A' && row.VI === 'I' } },
  }),
]);

async function* build({ work, today }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const wanted = Object.keys(COUNTIES).filter((fips) => !only.length || only.includes(fips));
  // One county's layer failing leaves its last release standing and the others built; the run then ends failed, so someone looks.
  const failed = [];
  for (const fips of wanted) {
    let county = null;
    try {
      county = await countyRelease(work, fips, today.toISOString().slice(0, 10));
    } catch (err) {
      if (err.constructor !== Error) throw err;
      log(`${COUNTIES[fips].name} County wasn't built: ${err.message}`);
      failed.push(COUNTIES[fips].name);
    }
    if (county) yield county;
  }
  let rest = null;
  try {
    yield* OTHERS.build({ work, today });
  } catch (err) {
    if (err.constructor !== Error) throw err;
    rest = err;
  }
  if (failed.length) throw new Error(`${failed.length} of ${wanted.length} counties weren't built: ${failed.join(', ')}`);
  if (rest) throw rest;
}

module.exports = {
  build,
  dictionary: {
    layer: 'each county\'s parcel layer',
    facts: { year_built: ['YRBLT', 'YearBuilt'], effective_year_built: 'EFFYRBLT', living_sqft: ['SFLA', 'TotalFinishedArea'], gross_sqft: ['SFLA', 'TotalFinishedArea'], stories: ['STORIES', 'StoryHeight'], market_value: ['APPRAISAL', 'TotalValue'], market_land_value: ['LANDVAL', 'LANDMKTVAL', 'TotalLandValue'], market_building_value: ['IMPVAL', 'TotalBuildingValue'], lot_acres: ['CALC_ACRE', 'CALCACRES'], zoning: 'ZONING', county_use_code: 'IMPTYPE', sale_price: ['PRICE', 'SalePrice'], sale_date: ['SALEDATE', 'SaleDate'] },
  },
};
