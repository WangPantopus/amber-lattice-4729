'use strict';
// Twenty-eight Ohio counties whose Auditors keep their parcel map with one company (Pivot Point), each on its own ArcGIS Online account: every parcel with
// its class, acres, the dwelling's year built, living area and condition, the Auditor's appraised values, and its last sale since January 2024. The
// layers are public and refreshed daily; none states terms. The Auditors' sites give their data as is, for reference only, and set no limit on use
// (read December 22, 2026 for 24 of them, in the Internet Archive's copies; Clark's asks scripts to stay out, so none is read directly). Clark's and
// Jackson's have bedrooms and baths; Medina's come from its Auditor's own dwellings layer. ZIP and town are the state's address list's
// (lib/oh-addresses.cjs). Owner, taxpayer, homestead, delinquency and legal description columns are in the layers and never asked for.

const path = require('node:path');
const { getJson, layerRows, cached } = require('../lib/services.cjs');
const { isoDate, year } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { isHomeSale } = require('../lib/sales.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { mapLot } = require('../lib/held.cjs');
const { log } = require('../lib/log.cjs');
const { ohioPoints, placeParcels, landUse, useName } = require('../lib/oh-addresses.cjs');

// Each county: its layer, and the parcel number's column where it isn't `Parcel`. Some name the class's number `PPClassCode` and its letter
// `PPClassNumber`, so whichever holds three digits is read.
const COUNTIES = {
  39005: ['Ashland', 'services7.arcgis.com/Jc2neUMAuB1N98tS', 'parcel_joinedAshlandOH'],
  39009: ['Athens', 'services2.arcgis.com/2zE4x6y8cTIstSBE', 'parcel_joined'],
  39021: ['Champaign', 'services5.arcgis.com/HBIN2hfRscrws7eM', 'parcel_joined'],
  39023: ['Clark', 'services3.arcgis.com/VYdZ1CPI3COqRVej', 'parcel_joined'],
  39037: ['Darke', 'services8.arcgis.com/7y4HUzu9j7NevHP9', 'parcel_joinedDarkeOH'],
  39039: ['Defiance', 'services1.arcgis.com/nOy1DpPkzXSFJsGp', 'parcel_joinedDefOH'],
  39053: ['Gallia', 'services8.arcgis.com/nJzXnCkeUS4LIi0Q', 'parcel_joined'],
  39059: ['Guernsey', 'services9.arcgis.com/AzRs53NrYn1BJHKY', 'parcel_joined'],
  39071: ['Highland', 'services.arcgis.com/1cRPllBKe5adN2Dv', 'parcel_joinedHigOH'],
  39073: ['Hocking', 'services7.arcgis.com/clXmZ04BrbYyKlqh', 'parcel_joinedHoc2OH'],
  39079: ['Jackson', 'services6.arcgis.com/F0O3nTvCeKfO7Yd6', 'parcel_joinedJAC'],
  39087: ['Lawrence', 'services3.arcgis.com/GlEnacMZTI65fFpB', 'parcel_joined'],
  39097: ['Madison', 'services1.arcgis.com/Wz3RgwtkgJCGuhMd', 'parcel_joined', 'TAXPIN'],
  39099: ['Mahoning', 'services6.arcgis.com/2eysfdSs9kGn1zv9', 'parcel_joinedMahOH'],
  39101: ['Marion', 'services.arcgis.com/T6eVl85nNm64wxjn', 'parcel_joinedMarOH'],
  39103: ['Medina', 'services5.arcgis.com/m37BbrYBtVXq1nb8', 'parcel_joined'],
  39107: ['Mercer', 'services5.arcgis.com/Hym5ktUHlHiJ3AfR', 'parcel_joined'],
  39109: ['Miami', 'services3.arcgis.com/wCWf4EGMg4PzHwzA', 'parcel_joined', 'PARCEL'],
  39111: ['Monroe', 'services8.arcgis.com/ToWOUVqNUhbTXzVc', 'parcel_joinedMonroeOH'],
  39117: ['Morrow', 'services9.arcgis.com/fb2xHTkLEUUJA1y5', 'parcel_joinedMorOH'],
  39125: ['Paulding', 'services3.arcgis.com/kiHlZpY4RugxH2pF', 'parcel_joinedPauOH'],
  39127: ['Perry', 'services3.arcgis.com/ylngF8J34qHBNpSY', 'parcel_joinedPerOH'],
  39129: ['Pickaway', 'services6.arcgis.com/FhJ42byMw3LmPYCN', 'parcel_joined'],
  39137: ['Putnam', 'services2.arcgis.com/axfQw4ze2yV2XAgg', 'parcel_joinedPutOH'],
  39141: ['Ross', 'services7.arcgis.com/IQSUQhVBDHAkRlWe', 'parcel_joined'],
  39161: ['Van Wert', 'services8.arcgis.com/G5sGKRBVtJMunpVA', 'parcel_joinedVWOH'],
  39167: ['Washington', 'services9.arcgis.com/ofI31TqDqv3WUzXK', 'parcel_joined', 'PIN'],
  39171: ['Williams', 'services8.arcgis.com/KG1citvUsI75VegT', 'parcel_joined', 'Text'],
};
const COLUMNS = ['PPAddress', 'PPClassNumber', 'PPClassCode', 'PPAcres', 'PPCondition', 'PPLivingArea', 'PPYearBuilt', 'PPDwellCount', 'PPAmount', 'PPSaleDate', 'PPSalesType', 'ValidSale', 'PPLandValue', 'PPImprValue', 'PPTotalValue', 'PPHasCAUV', 'PPOnCauv',
  'NumberOfBedrooms', 'Fixbath', 'FixHalf', 'Stories', 'GroundFloorArea', 'Shape__Area'];
// Medina's dwellings, one row to a card (August 2025).
const MEDINA_DWELLINGS = 'https://services5.arcgis.com/m37BbrYBtVXq1nb8/arcgis/rest/services/Medina_Dwellings_and_Buildings/FeatureServer/0';
const MEDINA_COLUMNS = ['PropertyNumber', 'BedroomCount', 'FullBathCount', 'HalfBathCount', 'RoomCount', 'StoryHeight', 'BasementArea', 'BasementFinishedArea', 'FireplaceOpeningCount'];

const CONDITIONS = { EX: 'Excellent', VG: 'Very good', GD: 'Good', G: 'Good', AV: 'Average', A: 'Average', FR: 'Fair', F: 'Fair', PR: 'Poor', P: 'Poor', VP: 'Very poor', UN: 'Unsound' };
const inRange = (value, most) => {
  const count = positive(value);
  return count && count <= most ? count : null;
};
// A parcel with several dwellings lists each one's figures in one column: "1440|980".
const listed = (value) => String(value ?? '').split('|').filter((part) => part.trim()).length;
const LISTS = ['PPCondition', 'PPLivingArea', 'PPYearBuilt', 'NumberOfBedrooms', 'Fixbath', 'Stories'];

/** A shape's acres, from its area in its layer's own units at a latitude: feet, meters on a web map, which grow toward the poles, or degrees. */
function mapAcres(area, wkid, latitude) {
  if (!(area > 0)) return null;
  const [cos, sin] = [Math.cos((latitude * Math.PI) / 180), Math.sin((latitude * Math.PI) / 180)];
  // The earth is flattened a little: this is how much shorter a meridian's degree is than a circle's.
  const flat = 1 - 0.00669438 * sin * sin;
  const meters = { 3857: (area * cos * cos * 0.99330562) / (flat * flat), 3395: (area * cos * cos) / flat, 4326: (area * (111319.4908 ** 2) * cos * 0.99330562) / (flat * flat) }[wkid];
  return (meters ? meters / 4046.8564 : area / 43560) || null;
}

function bathsOf(full, half) {
  const [whole, halves] = [inRange(full, 12), inRange(half, 6)];
  return whole ? { full_baths: whole, bathrooms: whole + (halves || 0) * 0.5, ...(halves ? { half_baths: halves } : {}) } : {};
}

async function medinaDwellings(dir) {
  const homes = new Map();
  for await (const row of cached(path.join(dir, 'medina-dwellings.jsonl.gz'), () => layerRows(MEDINA_DWELLINGS, MEDINA_COLUMNS))) {
    const parcel = word(row.PropertyNumber);
    // Two cards on a parcel are two homes, and neither's figures are the parcel's.
    if (parcel) homes.set(parcel, homes.has(parcel) ? null : row);
  }
  if (homes.size < 50000) throw new Error('Medina\'s dwellings layer no longer describes its homes');
  return homes;
}

function medinaFacts(facts, home) {
  if (!home) return;
  put(facts, 'bedrooms', inRange(home.BedroomCount, 15));
  put(facts, 'rooms', inRange(home.RoomCount, 40));
  put(facts, 'stories', inRange(home.StoryHeight, 4));
  put(facts, 'basement_sqft', positive(home.BasementArea));
  put(facts, 'basement_finished_sqft', positive(home.BasementFinishedArea));
  put(facts, 'fireplaces', inRange(home.FireplaceOpeningCount, 10));
  Object.assign(facts, bathsOf(home.FullBathCount, home.HalfBathCount));
}

function recordOf(parcel, { fips, name, wkid, latitude, today, shared, dwellings }) {
  const { row, number, code, dwellings: count, place } = parcel;
  const { address } = place;
  const one = count === 1;
  const [kind, homeType] = landUse(code, { unit: address.unit, dwelling: one && Boolean(positive(row.PPLivingArea)), worth: positive(row.PPImprValue) });
  const home = kind === 'property' || kind === 'unit';
  const facts = { parcel_number: number, county: name, fips };
  put(facts, 'address_on_record', place.line);
  put(facts, 'land_use', useName(code));
  put(facts, 'county_use_code', code || null);
  if (one && (home || kind === 'building')) {
    const built = year(row.PPYearBuilt);
    put(facts, 'year_built', built === 1776 ? null : built); // Morrow's word for not known
    put(facts, home ? 'living_sqft' : 'gross_sqft', positive(row.PPLivingArea));
    put(facts, 'condition', CONDITIONS[/([A-Z]{1,2})\b/.exec(String(row.PPCondition ?? '').toUpperCase())?.[1]]);
    put(facts, 'stories', inRange(row.Stories, 4));
  }
  if (one && home) {
    put(facts, 'bedrooms', inRange(row.NumberOfBedrooms, 15));
    put(facts, 'ground_floor_sqft', positive(row.GroundFloorArea));
    Object.assign(facts, bathsOf(row.Fixbath, row.FixHalf));
    if (dwellings) medinaFacts(facts, dwellings.get(number));
  } else if (count > 1) facts.buildings_on_parcel = count;
  // A condominium's acres are the complex's.
  let mapped = {};
  if (!/^55/.test(code) && kind !== 'unit') {
    const measured = mapAcres(parcel.area, wkid, address.y || latitude);
    const acres = positive(row.PPAcres);
    if (acres > 0.005 && (!measured || (acres < measured * 10 && acres > measured / 10))) facts.lot_acres = acres;
    else if (measured > 0.005) {
      facts.lot_acres = Math.round(measured * 10000) / 10000;
      mapped = mapLot(facts, 'lot_acres');
    }
  }
  // A farm in the current agricultural use program can be on file at its use value, which isn't what it would sell for.
  if (!/^(?:1|true|y|yes)$/i.test(String(row.PPHasCAUV ?? row.PPOnCauv ?? ''))) {
    put(facts, 'market_value', positive(row.PPTotalValue));
    put(facts, 'market_land_value', positive(row.PPLandValue));
    put(facts, 'market_building_value', positive(row.PPImprValue));
  }
  const sold = row.PPSaleDate ? isoDate(row.PPSaleDate) : null;
  const price = positive(row.PPAmount);
  if (sold && sold <= today && isHomeSale(price, row.PPSalesType) && !/^(?:no|false)$/i.test(String(row.ValidSale ?? ''))) {
    facts.sale_price = price;
    facts.sale_date = sold;
    const together = shared.get(`${row.PPSaleDate}|${price}`);
    if (together > 1) facts.sale_parcels = together;
    else if (/^(?:yes|true)$/i.test(String(row.ValidSale ?? ''))) facts.sale_market = true;
  }
  return { id: `pp:${kind}:${fips}:${number}`, kind, home_type: homeType, address, facts, ...mapped };
}

async function countyRelease(dir, fips, points, today) {
  const [short, host, service, column = 'Parcel'] = COUNTIES[fips];
  const name = `${short} County`;
  const layer = `https://${host}/arcgis/rest/services/${service}/FeatureServer/0`;
  const info = await getJson(`${layer}?f=json`, `${name}'s layer`);
  const asOf = isoDate(info.editingInfo?.dataLastEditDate || info.editingInfo?.lastEditDate);
  const names = new Set((info.fields || []).map((field) => field.name));
  if (!asOf || !names.has(column) || !names.has('PPAddress') || !names.has('PPTotalValue')) throw new Error(`${name}'s layer no longer has the columns read here`);
  const { latestWkid, wkid: ownWkid } = info.extent?.spatialReference || {};
  const oid = info.objectIdField || 'OBJECTID';
  const parcels = new Map();
  const wanted = [column, ...COLUMNS].filter((field) => names.has(field));
  for await (const row of cached(path.join(dir, `${fips}.jsonl.gz`), () => layerRows(layer, wanted, { oid }))) {
    const number = word(row[column]);
    if (!/\d/.test(number || '')) continue;
    // A parcel in pieces has a row for each.
    if (parcels.has(number)) {
      parcels.get(number).area += positive(row.Shape__Area) || 0;
      continue;
    }
    const code = [row.PPClassNumber, row.PPClassCode].map((value) => String(value ?? '').trim()).find((value) => /^\d{3}$/.test(value)) || '';
    const dwellings = positive(row.PPDwellCount) || Math.max(...LISTS.map((field) => listed(row[field])));
    parcels.set(number, { row, number, code, dwellings, area: positive(row.Shape__Area) || 0, id: row[oid], text: row.PPAddress, home: /^5[1-6]|^40[1-3]/.test(code) || dwellings > 0, condo: /^55/.test(code) });
  }
  const shared = new Map();
  for (const { row } of parcels.values()) if (positive(row.PPAmount)) shared.set(`${row.PPSaleDate}|${positive(row.PPAmount)}`, (shared.get(`${row.PPSaleDate}|${positive(row.PPAmount)}`) || 0) + 1);
  const count = await placeParcels([...parcels.values()], points, { layer, oid, file: path.join(dir, `${fips}-middles.jsonl.gz`) });
  log(`${name}: ${parcels.size} parcels; ${count.theirs} with an address (${count.matched} of them on the state's list), ${count.none} with none; ${count.asked} asked where they stand`);
  const latitude = points.reduce((sum, { y }) => sum + y, 0) / points.length;
  const about = { fips, name, wkid: latestWkid || ownWkid, latitude, today: today.toISOString().slice(0, 10), shared, dwellings: fips === '39103' ? await medinaDwellings(dir) : null };
  const found = [...parcels.values()].filter(({ place }) => place).map((parcel) => recordOf(parcel, about));
  if (!found.length) throw new Error(`${name}'s layer has no addresses`);
  for (const building of condoBuildings(found, { fips, county: name })) found.push(building);
  return {
    fips, state: 'OH', name, publisher: `${name} Auditor`, dataset: 'parcels with values and dwellings', method: 'county', source: 'oh-auditors', as_of: asOf, stale_after_days: 450, records: found,
  };
}

async function* build({ work, today }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const wanted = Object.keys(COUNTIES).filter((fips) => !only.length || only.includes(fips));
  const dir = path.join(work, 'oh-auditors');
  const points = ohioPoints(dir, Object.fromEntries(wanted.map((fips) => [fips, COUNTIES[fips][0]])));
  // One county's layer failing leaves its last release standing and the others built; the run then ends failed, so someone looks.
  const failed = [];
  for (const fips of wanted) {
    let county = null;
    try {
      county = await countyRelease(dir, fips, points.get(fips), today);
    } catch (err) {
      if (err.constructor !== Error) throw err;
      log(`${COUNTIES[fips][0]} County wasn't built: ${err.message}`);
      failed.push(COUNTIES[fips][0]);
    }
    points.delete(fips);
    if (county) yield county;
  }
  if (failed.length) throw new Error(`${failed.length} of ${wanted.length} counties weren't built: ${failed.join(', ')}`);
}

module.exports = {
  build,
  dictionary: {
    layer: 'each county\'s parcel_joined layer',
    facts: { year_built: 'PPYearBuilt', living_sqft: 'PPLivingArea', gross_sqft: 'PPLivingArea', condition: 'PPCondition', stories: 'Stories', bedrooms: ['NumberOfBedrooms', 'BedroomCount'], bathrooms: 'Fixbath + FixHalf / 2, FullBathCount + HalfBathCount / 2', lot_acres: ['PPAcres', 'Shape__Area'], market_value: 'PPTotalValue', market_land_value: 'PPLandValue', market_building_value: 'PPImprValue', sale_price: 'PPAmount', sale_date: 'PPSaleDate' },
  },
};
