'use strict';
// Pierce County, Washington: the Assessor-Treasurer's weekly Data Mart, free pipe-delimited files with published descriptions; the county
// disclaims any warranty. Year built, floor area, bedrooms, baths, stories, style, walls, roof, heat, garage, basement, condition,
// quality, values and sales. Only named positions are read: the sale file's grantor and grantee and the exemption columns are never kept.
// An address holding "XXX" is the county's estimate from its map, and isn't used. The files have no ZIP: each
// parcel, placed by its latitude and longitude, is looked up by the ZIP and town of its address in Pantopus's own address registry
// (lib/address-places.cjs), beside the Census's ZIPs for the county.
// Each file's columns are in its description, https://online.co.pierce.wa.us/cfapps/atr/datamart/metadata/<file>.pdf

const path = require('node:path');
const { spawn } = require('node:child_process');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { download, streamLines, zipDates } = require('../lib/tables.cjs');
const { year, isoDate, onRecord } = require('../lib/addresses.cjs');
const { zipsByCounty } = require('../lib/zcta.cjs');
const { placeRecords } = require('../lib/address-places.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { isHomeSale, historyLine, recordedHistory, countyWord, isPersonRecord } = require('../lib/sales.cjs');
const { hold } = require('../lib/held.cjs');
const { lotNumber } = require('../lib/legal.cjs');
const { log } = require('../lib/log.cjs');

const FIPS = '53053';
const COUNTY = 'Pierce County';
const FILES = 'https://online.co.pierce.wa.us/datamart';
const LIVING_TYPES = new Set(['Residential', 'Townhouse', 'Mobile Home', 'Duplex', 'Triplex', 'Multiple Unit']);
const GARAGES = { Attached: 'Attached', 'Built In': 'Built-in', Detached: 'Detached', 'Fin Detached': 'Detached', 'Basement Single': 'Basement', 'Basement Double': 'Basement' };

async function* rows(work, name) {
  const zip = path.join(work, 'wa-pierce', `${name}.zip`);
  download(`${FILES}/${name}.zip`, zip);
  const child = spawn('unzip', ['-p', zip], { stdio: ['ignore', 'pipe', 'ignore'] });
  child.stdout.setEncoding('latin1');
  for await (const line of streamLines(child.stdout)) yield line.split('|');
}

function useOf(code, words, hasUnit, bedrooms) {
  const c = String(code ?? '').trim();
  if (c === '1101' || c === '1800') return hasUnit ? ['unit', 'condo'] : ['property', 'house'];
  if (c === '1152' || c === '1154' || c === '1155') return ['property', 'mobile_home'];
  if (c.startsWith('14')) return hasUnit ? ['unit', 'condo'] : ['property', 'townhouse'];
  if (c === '1202' || c === '1203' || c === '1204') return ['building', 'multi_unit'];
  if (c.startsWith('13')) return ['building', 'apartment'];
  // Bedrooms in a building with a value, on a farm, on forest or open land or over a shop: a home, of a kind the use doesn't say.
  if (bedrooms) return [hasUnit ? 'unit' : 'property', null];
  if (/WITH SFR$/.test(String(words ?? '').toUpperCase())) return ['property', 'house'];
  if (/VAC|UNDEVELOPED|FOREST|FARM|AGRI|TIMBER/.test(String(words ?? '').toUpperCase())) return ['parcel', null];
  return ['other', null];
}

// A tub, sink and toilet is 1 bath, a shower, sink and toilet 3/4, a sink and toilet 1/2 (the file's description). Its fixture lines
// count baths by fixtures, so with its total they say how many of each. A total they don't add up to says nothing here.
function bathParts(total, twoFixtures, moreFixtures) {
  const count = positive(total);
  if (!count) return {};
  const threeQuarter = (moreFixtures + twoFixtures / 2 - count) / 0.25;
  if (Math.abs(threeQuarter - Math.round(threeQuarter)) > 1e-6 || threeQuarter < -1e-6 || threeQuarter > moreFixtures + 1e-6) return {};
  return { full: moreFixtures - Math.round(threeQuarter), threeQuarter: Math.round(threeQuarter), half: twoFixtures };
}

const COOLING = new Set(['Warm and Cool Air Zone', 'Complete HVAC', 'Central Air to Air']);

function fromAccount(row, building, land, sale, parcelLines, legal) {
  const [parcel, line] = [word(row[0]), word(row[3])];
  if (!parcel || !line || /XXX/i.test(line)) return null;
  const address = parse(line);
  if (!address) return null;
  const [kind, homeType] = useOf(row[4], row[5], address.unit, (positive(row[19]) || positive(row[11])) && positive(building?.bedrooms));
  const facts = { parcel_number: parcel, county: COUNTY, fips: FIPS };
  const home = kind === 'property' || kind === 'unit';
  put(facts, 'address_on_record', onRecord(line));
  put(facts, 'land_use', word(row[5]));
  put(facts, 'county_use_code', word(row[4]));
  put(facts, 'subdivision', word(row[26]));
  put(facts, 'legal_description', word(legal)?.slice(0, 300));
  put(facts, 'lot_number', lotNumber(legal, { short: true }));
  put(facts, 'property_class', word(land?.type));
  if (building && (home || kind === 'building')) {
    put(facts, 'year_built', year(building.built));
    const adjusted = year(building.adjusted);
    if (adjusted) facts.effective_year_built = adjusted;
    put(facts, 'buildings_on_parcel', positive(land?.buildings));
    put(facts, 'property_subtype', word(building.occupancy));
    if (positive(building.complete) < 1) facts.percent_complete = Math.round(positive(building.complete) * 100);
    put(facts, 'style', word(building.style));
    put(facts, 'stories', positive(building.stories));
    put(facts, 'exterior_walls', word(building.walls));
    put(facts, 'roof_cover', word(building.roof));
    put(facts, 'heating', /^(None|No Heat)$/.test(word(building.heat) || '') ? null : word(building.heat));
    if (COOLING.has(word(building.heat))) facts.cooling = word(building.heat);
    put(facts, 'quality', word(building.quality));
    put(facts, 'condition', word(building.condition));
  }
  if (building && home) {
    put(facts, 'living_sqft', positive(building.net));
    put(facts, 'bedrooms', positive(building.bedrooms) <= 15 ? positive(building.bedrooms) : null);
    put(facts, 'bathrooms', positive(building.baths));
    const baths = bathParts(building.baths, building.twoFixtures || 0, building.moreFixtures || 0);
    put(facts, 'full_baths', baths.full || null);
    put(facts, 'three_quarter_baths', baths.threeQuarter || null);
    put(facts, 'half_baths', baths.half || null);
    put(facts, 'basement_sqft', positive(building.basement));
    put(facts, 'basement_finished_sqft', positive(building.basementFinished));
    put(facts, 'garage_sqft', (positive(building.attached) || 0) + (positive(building.detached) || 0) + (parcelLines?.detachedBuildings || 0) || null);
    put(facts, 'carport_sqft', positive(building.carport));
    put(facts, 'fireplaces', positive(building.fireplaces));
    if (parcelLines?.garage.size) facts.garage = [...parcelLines.garage].sort().join(', ');
    if (parcelLines?.parking.size) facts.parking_type = [...parcelLines.parking].sort().join(', ');
    if (parcelLines?.pool) facts.pool = 'Yes';
    // A building's gross area: its floors, its basement and a garage that's part of it. A unit's lines are its own, not a building's.
    if (kind === 'property' && positive(land?.buildings) <= 1) {
      put(facts, 'gross_sqft', (positive(building.net) || 0) + (positive(building.basement) || 0) + (positive(building.attached) || 0) || null);
    }
  } else if (building && kind === 'building') {
    put(facts, 'gross_sqft', positive(building.net));
    put(facts, 'units', positive(building.units));
  }
  if (land && kind !== 'unit') {
    // Gross acres can be a whole group of parcels; net is this one's.
    put(facts, 'lot_acres', positive(land.netAcres) || positive(land.acres));
    put(facts, 'lot_sqft', positive(land.netAcres) ? positive(land.netSqft) : null);
    put(facts, 'water_source', word(land.water));
    put(facts, 'sewer', word(land.sewer));
  }
  // The coming year's values are filled parcel by parcel: the last year's stand until then.
  const [valueYear, landValue, improvement, total] = positive(row[20]) ? [row[14], row[18], row[19], row[20]] : [row[6], row[10], row[11], row[12]];
  put(facts, 'tax_code_area', word(positive(row[20]) ? row[15] : row[7]));
  put(facts, 'value_year', positive(valueYear));
  put(facts, 'market_value', positive(total));
  put(facts, 'market_land_value', positive(landValue));
  put(facts, 'market_building_value', positive(improvement));
  if (sale) {
    facts.sale_price = sale.price;
    facts.sale_date = sale.date;
  }
  return { id: `pp:${kind}:${FIPS}:${parcel}`, kind, home_type: homeType, address: { ...address, city: '', zip: null }, facts };
}

async function* build({ work }) {
  // On each parcel, the biggest living building.
  const buildings = new Map();
  for await (const row of rows(work, 'improvement')) {
    if (!LIVING_TYPES.has(row[2])) continue;
    const held = buildings.get(row[0]);
    const net = positive(row[6]) || positive(row[5]) || 0;
    if (held && held.net >= net) continue;
    buildings.set(row[0], { id: row[1], net, complete: row[7], condition: row[8], quality: row[9], occupancy: row[11], basement: row[16], basementFinished: row[17], carport: row[18], attached: row[21], detached: row[22], fireplaces: row[23] });
  }
  log(`${buildings.size} parcels with a living building`);
  const lines = new Map();
  const linesOf = (parcel) => {
    if (!lines.has(parcel)) lines.set(parcel, { garage: new Set(), parking: new Set(), pool: false, detachedBuildings: 0 });
    return lines.get(parcel);
  };
  for await (const row of rows(work, 'improvement_builtas')) {
    const held = buildings.get(row[0]);
    if (held && row[4] === 'Detached Garage' && positive(row[5])) {
      const parcel = linesOf(row[0]);
      parcel.detachedBuildings += positive(row[5]);
      parcel.garage.add('Detached');
      parcel.parking.add('Detached garage');
    }
    if (!held || held.id !== row[1] || row[2] !== '1') continue;
    Object.assign(held, { style: row[4], heat: row[7], walls: row[8], stories: row[10], roof: row[13], bedrooms: row[14], baths: row[15], units: row[16], built: row[19], adjusted: row[21] });
  }
  for await (const row of rows(work, 'improvement_detail')) {
    const held = buildings.get(row[0]);
    if (!held) continue;
    const [type, what] = [row[2], row[3]];
    const garage = type === 'Garage' && GARAGES[what];
    if (garage) {
      const parcel = linesOf(row[0]);
      parcel.garage.add(garage);
      parcel.parking.add(`${garage} garage`);
    } else if (type === 'Carport') linesOf(row[0]).parking.add('Carport');
    else if (/^Swimming Pool/.test(what)) linesOf(row[0]).pool = true;
    else if (type === 'Fixture' && held.id === row[1]) {
      const fixtures = /^Bath (\d+) Fixture$/.exec(what);
      if (fixtures && fixtures[1] === '2') held.twoFixtures = (held.twoFixtures || 0) + (positive(row[4]) || 0);
      else if (fixtures) held.moreFixtures = (held.moreFixtures || 0) + (positive(row[4]) || 0);
    }
  }
  const legals = new Map();
  for await (const row of rows(work, 'tax_description')) {
    // The file's lines run on: only the first few say anything a screen shows.
    const text = (legals.get(row[0]) || '').length < 400 ? `${legals.get(row[0]) || ''} ${row.slice(2).join(' ')}` : null;
    if (text) legals.set(row[0], text);
  }
  const lands = new Map();
  for await (const row of rows(work, 'appraisal_account')) lands.set(row[0], { type: row[1], buildings: row[5], acres: row[7], netAcres: row[8], netSqft: row[10], sewer: row[19], water: row[20], point: Number(row[22]) && Number(row[23]) ? [Number(row[23]), Number(row[22])] : null });
  const sales = new Map();
  // Every line, for recorded history (facts.js): its ETN, parcel count, date, price and the county's own name for the
  // document (Deed Type, a fixed list of the county's). The grantor and grantee columns are never read.
  const saleLines = new Map();
  let first = null;
  for await (const row of rows(work, 'sale')) {
    const [date, price] = [isoDate(row[3]), positive(row[4])];
    const sale = row[1] === '1' && Boolean(date) && isHomeSale(price, row[5], row[10]);
    if (date) {
      if (!first || date < first) first = date;
      if (!saleLines.has(row[2])) saleLines.set(row[2], []);
      saleLines.get(row[2]).push({ date, sale, price, type: row[5], document: row[0], parcels: Number(row[1]) });
    }
    if (!sale) continue;
    const held = sales.get(row[2]);
    if (!held || held.date < date) sales.set(row[2], { date, price });
  }
  const leftOut = {};
  let personal = 0;
  const historyOf = (list) => recordedHistory((list || []).map(({ date, sale, price, type, document, parcels }) => {
    // A record of a person, not of the home, never shows (lib/sales.cjs isPersonRecord).
    if (isPersonRecord(type)) {
      personal += 1;
      return null;
    }
    // A sale is a sale; any other line says what it is in the county's name for its document, or is left out.
    const line = historyLine({ date, sale, word: sale ? null : countyWord(type), price, document, parcels });
    if (!line) leftOut[String(type || '').trim() || '-'] = (leftOut[String(type || '').trim() || '-'] || 0) + 1;
    return line;
  }), { since: (first || '').slice(0, 4) });
  log(`${lands.size} parcels with land, ${sales.size} with a single-parcel sale`);
  const records = [];
  const seen = new Set();
  let noAddress = 0;
  for await (const row of rows(work, 'tax_account')) {
    if (row[1] !== 'REAL' && row[1] !== 'MOBIL') continue;
    const record = fromAccount(row, buildings.get(row[0]), lands.get(row[0]), sales.get(row[0]), lines.get(row[0]), legals.get(row[0]));
    if (!record) noAddress += 1;
    else if (!seen.has(record.id)) {
      seen.add(record.id);
      // Read since the county went live: held off its screens until its new_columns switch is on (lib/held.cjs).
      const history = historyOf(saleLines.get(row[0]));
      if (history) hold(record, 'recorded_history', history);
      records.push(record);
    }
  }
  log(`${COUNTY}: ${records.length} parcels, ${noAddress} without an address`);
  log(`${COUNTY}: recorded history for ${records.filter((record) => record.held?.new_columns?.recorded_history).length} parcels since ${(first || '').slice(0, 4)}; lines with no name for what they are, left out: ${Object.entries(leftOut).sort((a, b) => b[1] - a[1]).map(([type, n]) => `${type} ${n}`).join(', ') || 'none'}; a record of a person, left out: ${personal}`);
  for (const building of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(building);
  placeRecords(records, ({ facts }) => lands.get(facts.parcel_number)?.point, { work, fips: FIPS, state: 'WA', name: COUNTY });
  const asOf = zipDates(path.join(work, 'wa-pierce', 'tax_account.zip')).get('tax_account.txt');
  if (!asOf) throw new Error('The file no longer says when it was made');
  yield {
    fips: FIPS, state: 'WA', name: COUNTY, publisher: 'Pierce County Assessor-Treasurer', dataset: 'Data Mart', method: 'county', source: 'wa-pierce', as_of: asOf, stale_after_days: 450, extra_zips: zipsByCounty(work, ['53']).get(FIPS) || [], records,
  };
}

module.exports = {
  build,
  dictionary: {
    columns: ['Adjusted Year Built', 'Year Built', 'Built-As Description', 'Stories', 'Exterior', 'Roof Cover', 'HVAC Description', 'Quality', 'Condition', 'Net Square Feet', 'Bedrooms', 'Bathrooms', 'Basement Square Feet', 'Basement Finished Square Feet', 'Attached Garage Square Feet', 'Carport Square Feet', 'Fireplaces', 'Units', 'Land Gross Acres', 'Utility Water', 'Utility Sewer', 'Tax Year', 'Total Market Value', 'Land Value', 'Improvement Value', 'Sale Price', 'Sale Date', 'Use Description', 'Subdivision Name'],
    facts: { effective_year_built: 'Adjusted Year Built', year_built: 'Year Built', style: 'Built-As Description', stories: 'Stories', exterior_walls: 'Exterior', roof_cover: 'Roof Cover', heating: 'HVAC Description', quality: 'Quality', condition: 'Condition', living_sqft: 'Net Square Feet', gross_sqft: 'Net Square Feet', bedrooms: 'Bedrooms', bathrooms: 'Bathrooms', basement_sqft: 'Basement Square Feet', basement_finished_sqft: 'Basement Finished Square Feet', garage_sqft: 'Attached Garage Square Feet', carport_sqft: 'Carport Square Feet', fireplaces: 'Fireplaces', units: 'Units', lot_acres: 'Land Gross Acres', water_source: 'Utility Water', sewer: 'Utility Sewer', value_year: 'Tax Year', market_value: 'Total Market Value', market_land_value: 'Land Value', market_building_value: 'Improvement Value', sale_price: 'Sale Price', sale_date: 'Sale Date', land_use: 'Use Description', subdivision: 'Subdivision Name' },
  },
};
