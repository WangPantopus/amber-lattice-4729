'use strict';
// Charlottesville, Virginia: the city's open real estate tables, CC BY 4.0, credit the City of Charlottesville. Year built, rooms, bedrooms, baths,
// area, stories, style, walls, roof, heat, assessed values and sales. Virginia's independent city is its own county here. The tables have no
// owner columns and no ZIP, so the city's ZIPs come from the Census.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { year, isoDate, realUnit, onRecord } = require('../lib/addresses.cjs');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { zipsByCounty } = require('../lib/zcta.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { isHomeSale, historyLine, recordedHistory } = require('../lib/sales.cjs');
const { hold } = require('../lib/held.cjs');
const { log } = require('../lib/log.cjs');

const FIPS = '51540';
const COUNTY = 'Charlottesville city';
const SERVICE = 'https://gisweb.charlottesville.org/arcgis/rest/services/OpenData_2/MapServer';
const DETAILS = ['ParcelNumber', 'UseCode', 'Bedrooms', 'FullBathrooms', 'HalfBathrooms', 'TotalRooms', 'Fireplace', 'Style', 'ExternalWalls', 'Roof', 'Heating', 'Flooring', 'NumberOfStories', 'SquareFootageFinishedLiving', 'FinishedBasement', 'YearBuilt', 'Grade', 'Basement', 'BasementType'];
const AREA = 'cvgis.city.vw_OpenData_Parcels_Additions.Area';
const said = (text) => {
  const value = word(text);
  return value && !/^(no data|not applicable)$/i.test(value) ? value : null;
};

function useOf(use, hasUnit, bedrooms) {
  const u = String(use ?? '').trim();
  if (/^Condominium$/i.test(u)) return hasUnit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (/^Single Family Attached$/i.test(u)) return ['property', 'townhouse'];
  if (/^Single Family/i.test(u)) return ['property', 'house'];
  if (/^Duplex|Triplex|Fourplex|Quadplex/i.test(u)) return ['building', 'multi_unit'];
  if (/Apartment/i.test(u)) return ['building', 'apartment'];
  // A vacant lot can still list the bedrooms of a home that's gone: the city values those as it does its bare ones.
  if (/^Vacant/i.test(u)) return ['parcel', null];
  // Bedrooms in a fraternity's house, a rooming house or a rectory: a home, of a kind the use doesn't say.
  return bedrooms ? [hasUnit ? 'unit' : 'property', null] : ['other', null];
}

function fromBase(row, details, value, sale, parts) {
  const street = [word(row.StreetNumber), word(row.StreetName)].filter(Boolean).join(' ');
  const address = street ? parse(street, realUnit(row.Unit)) : null;
  const parcel = word(row.ParcelNumber);
  if (!address || !parcel) return null;
  const [kind, homeType] = useOf(details?.UseCode, address.unit, positive(details?.Bedrooms));
  const facts = { parcel_number: parcel, county: COUNTY, fips: FIPS };
  const home = kind === 'property' || kind === 'unit';
  put(facts, 'address_on_record', onRecord(street, row.Unit));
  put(facts, 'land_use', word(details?.UseCode));
  put(facts, 'zoning', word(row.Zone));
  put(facts, 'legal_description', word(row.Legal)?.slice(0, 300));
  // "1.0 Residential (Urban)": the state's class code and its words.
  put(facts, 'property_class', word(String(row.StateCode ?? '').replace(/^[\d.]+\s*/, '')));
  if (details && (home || kind === 'building')) {
    put(facts, 'year_built', year(details.YearBuilt));
    put(facts, 'style', word(details.Style));
    put(facts, 'stories', positive(details.NumberOfStories));
    put(facts, 'exterior_walls', word(details.ExternalWalls));
    put(facts, 'roof_cover', word(details.Roof));
    put(facts, 'heating', said(details.Heating));
    // The city's grade letter, as it writes it: "C +" is grade C plus.
    const grade = /^([A-E])\s*(\+\+|\+|-)?$/.exec(String(details.Grade ?? '').trim());
    if (grade) facts.quality = `Grade ${grade[1]}${grade[2] || ''}`;
  }
  if (details && home) {
    put(facts, 'living_sqft', positive(details.SquareFootageFinishedLiving));
    put(facts, 'rooms', positive(details.TotalRooms));
    put(facts, 'bedrooms', positive(details.Bedrooms));
    const [full, half] = [positive(details.FullBathrooms), positive(details.HalfBathrooms)];
    put(facts, 'full_baths', full);
    put(facts, 'half_baths', half);
    if (full || half) facts.bathrooms = (full || 0) + (half || 0) * 0.5;
    put(facts, 'fireplaces', positive(details.Fireplace));
    put(facts, 'basement_finished_sqft', positive(details.FinishedBasement));
    put(facts, 'basement_sqft', positive(details.Basement));
    if (parts && kind === 'property') {
      put(facts, 'ground_floor_sqft', parts['First Floor']);
      put(facts, 'second_floor_sqft', parts['Second Floor']);
    }
    put(facts, 'garage_sqft', parts?.Garage);
    put(facts, 'carport_sqft', parts?.Carport);
    const parking = [parts?.Garage && 'Garage', parts?.Carport && 'Carport'].filter(Boolean);
    if (parking.length) facts.parking_type = parking.join(', ');
    put(facts, 'flooring', word(details.Flooring));
  } else if (details && kind === 'building') put(facts, 'gross_sqft', positive(details.SquareFootageFinishedLiving));
  if (kind !== 'unit') put(facts, 'lot_acres', positive(row.Acreage));
  put(facts, 'assessed_value', positive(value));
  if (sale) {
    facts.sale_price = sale.price;
    facts.sale_date = sale.date;
  }
  return { id: `pp:${kind}:${FIPS}:${parcel}`, kind, home_type: homeType, address: { ...address, city: 'CHARLOTTESVILLE', zip: null }, facts };
}

async function* build({ work, today }) {
  const details = new Map();
  for await (const row of cached(path.join(work, 'va-charlottesville', 'details.jsonl.gz'), () => layerRows(`${SERVICE}/17`, DETAILS, { oid: 'RecordID_Int' }))) {
    if (!details.has(row.ParcelNumber)) details.set(row.ParcelNumber, row);
  }
  const values = new Map();
  for await (const row of cached(path.join(work, 'va-charlottesville', 'values.jsonl.gz'), () => layerRows(`${SERVICE}/1`, ['ParcelNumber', 'CurrentAssessedValue'], { oid: 'OBJECTID' }))) values.set(row.ParcelNumber, row.CurrentAssessedValue);
  const sales = new Map();
  // Every sale line, for recorded history (facts.js): the layer names no kind for a line, so only its sales show, each with
  // its deed book and page. A line that isn't a sale has no word for what it is and is left out.
  const saleLines = new Map();
  let first = null;
  for await (const row of cached(path.join(work, 'va-charlottesville', 'sales-lines.jsonl.gz'), () => layerRows(`${SERVICE}/3`, ['ParcelNumber', 'SaleAmount', 'SaleDate', 'BookPage'], { oid: 'RecordID_Int' }))) {
    const [date, price] = [isoDate(row.SaleDate), positive(row.SaleAmount)];
    if (date && (!first || date < first)) first = date;
    const line = historyLine({ date, sale: Boolean(date) && isHomeSale(price), price, document: row.BookPage });
    if (line) {
      if (!saleLines.has(row.ParcelNumber)) saleLines.set(row.ParcelNumber, []);
      saleLines.get(row.ParcelNumber).push(line);
    }
    if (!date || !isHomeSale(price)) continue;
    const held = sales.get(row.ParcelNumber);
    if (!held || held.date < date) sales.set(row.ParcelNumber, { date, price });
  }
  // Each building's parts by card: card 1 is the main building.
  const parts = new Map();
  for await (const row of cached(path.join(work, 'va-charlottesville', 'additions.jsonl.gz'), () => layerRows(`${SERVICE}/18`, ['ParcelNumber', 'CardNumber', 'Description', AREA], { oid: 'RecordID_Int' }))) {
    if (String(row.CardNumber ?? '1').trim() !== '1') continue;
    const what = word(row.Description);
    if (!['First Floor', 'Second Floor', 'Garage', 'Carport'].includes(what)) continue;
    if (!parts.has(row.ParcelNumber)) parts.set(row.ParcelNumber, {});
    const held = parts.get(row.ParcelNumber);
    held[what] = (held[what] || 0) + (positive(row[AREA]) || 0) || undefined;
  }
  log(`${details.size} parcels with details, ${values.size} with values, ${sales.size} with a sale, ${parts.size} with building parts`);
  const records = [];
  const seen = new Set();
  let noAddress = 0;
  for await (const row of cached(path.join(work, 'va-charlottesville', 'base.jsonl.gz'), () => layerRows(`${SERVICE}/8`, ['ParcelNumber', 'StreetNumber', 'StreetName', 'Unit', 'Zone', 'Legal', 'Acreage', 'StateCode'], { oid: 'RecordID_Int' }))) {
    const record = fromBase(row, details.get(row.ParcelNumber), values.get(row.ParcelNumber), sales.get(row.ParcelNumber), parts.get(row.ParcelNumber));
    if (!record) noAddress += 1;
    else if (!seen.has(record.id)) {
      seen.add(record.id);
      // Read since the city went live: held off its screens until its new_columns switch is on (lib/held.cjs).
      const history = recordedHistory(saleLines.get(row.ParcelNumber) || [], { since: (first || '').slice(0, 4) });
      if (history) hold(record, 'recorded_history', history);
      records.push(record);
    }
  }
  log(`${COUNTY}: ${records.length} parcels, ${noAddress} without a street number`);
  for (const building of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(building);
  yield {
    fips: FIPS, state: 'VA', name: COUNTY, publisher: 'City of Charlottesville', dataset: 'real estate tables', method: 'county', source: 'va-charlottesville', as_of: today.toISOString().slice(0, 10), stale_after_days: 450, extra_zips: zipsByCounty(work, ['51']).get(FIPS) || [], records,
  };
}

module.exports = {
  build,
  dictionary: {
    layer: [`${SERVICE}/17`, `${SERVICE}/1`, `${SERVICE}/3`, `${SERVICE}/8`],
    facts: { year_built: 'YearBuilt', style: 'Style', stories: 'NumberOfStories', exterior_walls: 'ExternalWalls', roof_cover: 'Roof', heating: 'Heating', living_sqft: 'SquareFootageFinishedLiving', gross_sqft: 'SquareFootageFinishedLiving', rooms: 'TotalRooms', bedrooms: 'Bedrooms', full_baths: 'FullBathrooms', half_baths: 'HalfBathrooms', fireplaces: 'Fireplace', basement_finished_sqft: 'FinishedBasement', flooring: 'Flooring', lot_acres: 'Acreage', assessed_value: 'CurrentAssessedValue', sale_price: 'SaleAmount', sale_date: 'SaleDate', zoning: 'Zone', land_use: 'UseCode', legal_description: 'Legal' },
  },
};
