'use strict';
// Eight Tennessee counties, from the parcel layers their own offices or a city or emergency communications district in them publish on ArcGIS Online, each
// parcel joined to the assessment system the counties share with the state: the main building's kind, year, living area and stories, the county's
// appraised values (Tennessee appraises at full market value) and the last sale it accepted. No bedrooms or baths. Blount's layer says its maps are for
// assessment and not surveys; the others state no terms, and none limits use. The Comptroller's own files say any company may use them for any
// purpose, but ask a person to fill in a form for each county, so they aren't read (all read December 22, 2026). Owner, mailing and tax relief
// columns are in the layers and never asked for: the only ZIP in them is the owner's, so ZIPs come from Pantopus's address registry.

const path = require('node:path');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { layerRows, cached } = require('../lib/services.cjs');
const { year, zipCode, isoDate, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { isHomeSale } = require('../lib/sales.cjs');
const { mapLot } = require('../lib/held.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { placeRecords } = require('../lib/address-places.cjs');
const { log } = require('../lib/log.cjs');

const COUNTIES = {
  47009: { name: 'Blount', layer: 'services3.arcgis.com/NIOS5f3vobGvnGtD/arcgis/rest/services/BlountParcels/FeatureServer/0' },
  47119: { name: 'Maury', and: 'the City of Columbia', layer: 'services6.arcgis.com/ubRvNDgGwwJuZMcL/arcgis/rest/services/Parcels/FeatureServer/1', oid: 'FID' },
  47149: { name: 'Rutherford', layer: 'services.arcgis.com/36I6IHIdr660pAyH/arcgis/rest/services/ParcelsCAMA1/FeatureServer/0', oid: 'OBJECTID_1', read: 'rutherford' },
  47155: { name: 'Sevier', layer: 'services1.arcgis.com/Qu4yM4JJvNoC2GKw/arcgis/rest/services/Parcel_Sevier_County/FeatureServer/0', read: 'export' },
  47163: { name: 'Sullivan', and: 'the City of Bristol', layer: 'services5.arcgis.com/nnPdUHKQP39nTRCn/arcgis/rest/services/Parcels/FeatureServer/0', read: 'export' },
  47165: { name: 'Sumner', and: 'its emergency communications district', layer: 'services8.arcgis.com/8jhIZBvwlxdbJdGN/arcgis/rest/services/ParcelsCAMA/FeatureServer/0' },
  47179: { name: 'Washington', layer: 'services3.arcgis.com/nLnrKGwI08veJ5uu/arcgis/rest/services/Parcels/FeatureServer/0' },
  47189: { name: 'Wilson', layer: 'services2.arcgis.com/0lW6bjFI0RIjy5uB/arcgis/rest/services/Wilson_Parcels/FeatureServer/0' },
};

// The system's two exports, and Rutherford's own system.
const BUILDING = ['PARCELID', 'IMPTYPE', 'YRBLT', 'STORIES', 'SFLA', 'BLDGS', 'NUM_MH', 'ZONING', 'CALC_ACRE', 'IMPVAL', 'APPRAISAL', 'SALEDATE', 'PRICE', 'VI'];
const COLUMNS = {
  view: [...BUILDING, 'ST_NUM', 'STREET', 'PROPTYPE', 'EFFYRBLT', 'LANDVAL', 'AR', 'DEEDBKPG', 'UPDATED'],
  export: [...BUILDING, 'ADDRESS', 'CLASS', 'LANDMKTVAL', 'DEED_BOOK', 'DEED_PAGE', 'LASTUPDATE'],
  rutherford: ['ParcelID', 'FormattedLocation', 'LocationCity', 'LocationZip', 'BuildingTypeDescription', 'YearBuilt', 'TotalFinishedArea', 'StoryHeight', 'CALCACRES', 'TotalValue', 'TotalLandValue', 'TotalBuildingValue', 'SaleDate', 'SalePrice', 'LegalReference'],
};

const HOUSE = 'Single-family home';
const USES = { house: HOUSE, townhouse: 'Townhouse', condo: 'Condominium', mobile_home: 'Manufactured home', multi_unit: 'Two to four homes', apartment: 'Apartments' };
// The system's improvement types: 01, 05 and 51 "Single Family", 03 "Special_Res", 07 "Rental", 09 "Exceptional", 47 "Prefab", 04 "Townhouse", 08 "Condo
// Res", 12 "Condo Com" (condominiums rented by the night, in Sevier), 02 "Duplex", 06 and 10 "Apartment", 50 "Manufactured". A cabin let to visitors
// is assessed as commercial, so the building's type says what it is, not the parcel's class.
function kindOf(type, unit, { vacant, mobile }) {
  if (/^(?:01|03|05|07|09|47|51)$/.test(type)) return ['property', 'house'];
  if (type === '04') return ['property', 'townhouse'];
  if (type === '08' || type === '12') return unit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (type === '50' || (!type && mobile)) return ['property', 'mobile_home'];
  if (type === '02') return ['building', 'multi_unit'];
  if (type === '06' || type === '10') return ['building', 'apartment'];
  return !type && vacant ? ['parcel', null] : ['other', null];
}

// "059G A 007.00", with the interest's number after it when the parcel holds several: from "090 059G A 00700 000 2027", which ends in the tax year.
const PARCEL = /^\d{3} (\d{3}[A-Z]?)\s+(?:([A-Z]{1,2})\s+)?(\d{3})(\d{2})([A-Z]?)\s*(\d{3})\s+\d{4}$/;
function parcelNumber(text) {
  const [, map, group, whole, part, letter = '', interest] = PARCEL.exec(String(text ?? '').trim()) || [];
  return map ? [map, group, `${whole}.${part}${letter}`, interest === '000' ? '' : interest].filter(Boolean).join(' ') : null;
}

// The number is a column of its own ("123", "123 A", "123 -125"), or ends the line ("MAIN ST 123"), where a road's own number can stand alone ("HWY 66").
const ROAD_ONLY = /^(?:OLD |NEW |US |U S |ST(?:ATE)? |TN )*(?:HWY|HIGHWAY|ROUTE|RTE?|SR|INTERSTATE|I)$/;
function siteLine(row) {
  if (row.STREET !== undefined) {
    const [, number, letter = ''] = /^(\d+)(?:\s?([A-Z])$)?/.exec(String(row.ST_NUM ?? '').trim()) || [];
    return Number(number) && word(row.STREET) ? `${number}${letter} ${word(row.STREET)}` : null;
  }
  const [, street, number, letter = ''] = /^(.*\S)\s+(\d+)(?:\s?([A-Z]))?$/.exec(String(row.ADDRESS ?? '').replace(/\s+/g, ' ').trim().toUpperCase()) || [];
  return Number(number) && !ROAD_ONLY.test(street) ? `${number}${letter} ${street}` : null;
}

function addSale(facts, { date, price, deed, market }, today) {
  const sold = isoDate(date);
  if (!sold || sold > today || !isHomeSale(price)) return;
  facts.sale_price = Number(price);
  facts.sale_date = sold;
  put(facts, 'sale_document', deed);
  if (market) facts.sale_market = true;
}

function sharedSystem(fips, county, row, { pieces, today }) {
  const number = parcelNumber(row.PARCELID);
  const line = number && siteLine(row);
  const address = line && parse(line);
  if (!address?.name) return null;
  const type = String(row.IMPTYPE ?? '').trim();
  const [kind, homeType] = kindOf(type, address.unit, { vacant: !positive(row.BLDGS), mobile: positive(row.NUM_MH) });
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
  put(facts, 'market_value', positive(row.APPRAISAL));
  put(facts, 'market_land_value', positive(row.LANDVAL ?? row.LANDMKTVAL));
  put(facts, 'market_building_value', positive(row.IMPVAL));
  // The layer's own measure of the shape. A condominium's is its complex's, and a parcel drawn in pieces has one for each.
  let mapped = {};
  const acres = positive(row.CALC_ACRE);
  if (kind !== 'unit' && !/^(?:08|12)$/.test(type) && pieces === 1 && acres > 0.005) {
    facts.lot_acres = Math.round(acres * 10000) / 10000;
    mapped = mapLot(facts, 'lot_acres');
  }
  const deed = word(row.DEEDBKPG)?.replace(/\s+/g, '') || [row.DEED_BOOK, row.DEED_PAGE].map((part) => word(part)).filter((part) => /[1-9]/.test(part || '')).join('/');
  // VI: vacant or improved when it sold. AR "A": the county accepted the sale as a market one.
  addSale(facts, { date: row.SALEDATE, price: row.PRICE, deed: deed || null, market: row.AR === 'A' && row.VI === 'I' }, today);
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
  const { name, and, layer, oid = 'OBJECTID', read = 'view' } = COUNTIES[fips];
  const county = `${name} County`;
  const rows = new Map();
  const pieces = new Map();
  let newest = '';
  const own = read === 'rutherford';
  for await (const row of cached(path.join(work, 'tn-counties', `${fips}.jsonl.gz`), () => layerRows(`https://${layer}`, COLUMNS[read], { oid, ...(own ? {} : { centroids: '4326' }) }))) {
    const number = own ? word(row.ParcelID) : parcelNumber(row.PARCELID);
    if (!number) continue;
    pieces.set(number, (pieces.get(number) || 0) + 1);
    if (!rows.has(number)) rows.set(number, row);
    const updated = isoDate(row.UPDATED ?? row.LASTUPDATE);
    if (updated > newest && updated <= today) newest = updated;
  }
  const records = [];
  const points = new Map();
  for (const [number, row] of rows) {
    const record = (own ? rutherford : sharedSystem)(fips, county, row, { pieces: pieces.get(number), today });
    if (!record) continue;
    records.push(record);
    if (row.centroid) points.set(record.id, row.centroid);
  }
  log(`${county}: ${records.length} of ${rows.size} parcels have an address`);
  if (records.length < 0.6 * rows.size || records.length < 30000) throw new Error(`${county}'s layer no longer holds its addresses`);
  for (const building of condoBuildings(records, { fips, county })) records.push(building);
  if (!own) placeRecords(records, ({ id }) => points.get(id), { work, fips, state: 'TN', name: county });
  return {
    fips, state: 'TN', name: county, publisher: and ? `${county} and ${and}` : `${county} Property Assessor`, dataset: 'parcels and assessments', method: 'county', source: 'tn-counties', as_of: newest || today, stale_after_days: 450, records,
  };
}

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
  if (failed.length) throw new Error(`${failed.length} of ${wanted.length} counties weren't built: ${failed.join(', ')}`);
}

module.exports = {
  build,
  dictionary: {
    layer: 'each county\'s parcel layer',
    facts: { year_built: ['YRBLT', 'YearBuilt'], effective_year_built: 'EFFYRBLT', living_sqft: ['SFLA', 'TotalFinishedArea'], gross_sqft: ['SFLA', 'TotalFinishedArea'], stories: ['STORIES', 'StoryHeight'], market_value: ['APPRAISAL', 'TotalValue'], market_land_value: ['LANDVAL', 'LANDMKTVAL', 'TotalLandValue'], market_building_value: ['IMPVAL', 'TotalBuildingValue'], lot_acres: ['CALC_ACRE', 'CALCACRES'], zoning: 'ZONING', county_use_code: 'IMPTYPE', sale_price: ['PRICE', 'SalePrice'], sale_date: ['SALEDATE', 'SaleDate'] },
  },
};
