'use strict';
// North Dakota: the state's parcel program, every county's parcel shapes and tax roll in one schema, refreshed as each county sends them, and the
// state's address points. Both are public with disclaimers only: as is, not for legal, survey or navigation use, and to be checked with the county (read
// December 22, 2026). Assessed values (the assessor's true and full value), acres, use, legal description and school district. No year built, size,
// bedrooms or baths. The rolls' owner and mailing columns, and the exempt values that say a home has a tax credit, are never decoded (lib/fgdb.cjs). Six
// in ten parcels, nearly all of them land, have no address; a home whose roll gives none takes the address point standing on its parcel.
// Burleigh County's roll has one value for a parcel, land and building together, so what stands there, with its year built, bedrooms and, where it has one story, its size, comes
// from the City of Bismarck's own parcels (its ArcGIS Online, assessment year 2026, no terms stated). Its baths count rooms, a half bath as one, so they're left out. Its city
// and ZIP columns are the owner's and its tax classes say why a home is exempt: neither is asked for, nor any owner column.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { download } = require('../lib/tables.cjs');
const { catalog, rows } = require('../lib/fgdb.cjs');
const { layerRows, cached } = require('../lib/services.cjs');
const { streetParts, isoDate, year, zipCode, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { measure, pointFinder, pointsAlone, addressFinder } = require('../lib/parcel-points.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { standing } = require('../lib/one-layer.cjs');
const { mapLot } = require('../lib/held.cjs');
const { legalText } = require('../lib/legal.cjs');
const { log } = require('../lib/log.cjs');

const FILE = 'https://www.arcgis.com/sharing/rest/content/items/c9e6956684c14fa299ee9e38c90dc003/data';
const POINTS = 'https://services1.arcgis.com/GOcSXpzwBHyk2nog/arcgis/rest/services/NDGISHUBSiteStructureAddressPoints/FeatureServer/0';
const POINT_COLUMNS = ['County', 'AddNum_Pre', 'Add_Number', 'AddNum_Suf', 'St_PreMod', 'St_PreDir', 'St_PreTyp', 'St_Name', 'St_PosTyp', 'St_PosDir', 'St_PosMod', 'Building', 'Unit', 'Post_Comm', 'Post_Code', 'Long', 'Lat'];
const ROLL_COLUMNS = ['UniqueGISID', 'ParcelID', 'CountyFIPS', 'CountyName', 'PropertyAddress', 'PropertyCity', 'PropertyZip', 'LegalDescription', 'SubdivisionPlat', 'DeededAcres', 'PrimaryParcelUse', 'AgriculturalLandValue', 'ResidentialLandValue', 'ResidentialStructureValue',
  'CommercialLandValue', 'CommercialStructureValue', 'TotalValue', 'TaxRollYear', 'SchoolDistrict', 'DateImported'];
const BISMARCK = {
  fips: '38015', layer: 'https://services1.arcgis.com/XxHmL09eFqJWI0gE/arcgis/rest/services/ParcelsPublic/FeatureServer/0', read: { oid: 'OBJECTID1', pageSize: 1000 },
  columns: ['PARCEL_ID', 'PROPERTY_TYPE_DESC', 'BUILDING_STYLE_DESC', 'YEAR_BUILT', 'TOTALBEDSABOVE', 'TOTALBEDSBELOW', 'MAIN_FLOOR_AREA_SQ_FT'],
};
// About 200 meters, in degrees.
const SQUARE = 0.002;
const LEAST_ACRES = 0.005;

const sum = (row, names) => names.reduce((total, name) => total + (positive(row[name]) || 0), 0) || null;

// The roll says a parcel is residential, which in North Dakota is a building of up to three homes, and never which kind. One with a value for its land and none for a building is
// land; one with a single value for both doesn't say.
function kindOf(row, unit, splits) {
  if (positive(row.ResidentialStructureValue)) return unit ? ['unit', 'condo'] : ['property', null];
  const use = word(row.PrimaryParcelUse);
  // No use stated, or a county that gives land and building one value: what stands there isn't said.
  if (!use || (/^RES/i.test(use) && positive(row.TotalValue) && !positive(row.CommercialStructureValue))) return [splits && positive(row.ResidentialLandValue) ? 'parcel' : 'property', null];
  // A farm or a home whose building's value is in another column: worth $20,000 or more, what stands there isn't said.
  if (/^(?:RES|AG)/i.test(use) && row.CommercialStructureValue >= 20000) return ['property', null];
  return ['other', null];
}

/** Bismarck's words for what stands on a parcel, as a kind of home and as people say it. */
function cityKind({ PROPERTY_TYPE_DESC: type, BUILDING_STYLE_DESC: style }, unit) {
  if (/^Single-Family/.test(type || '')) return /^Mfd Home/.test(style || '') ? ['property', 'mobile_home', 'Manufactured home'] : ['property', 'house', 'Single-family home'];
  if (/^Townhouse/.test(type || '')) return ['property', 'townhouse', 'Townhouse'];
  if (/^Condominium/.test(type || '')) return unit ? ['unit', 'condo', 'Condominium'] : ['property', 'townhouse', 'Condominium'];
  if (/^(Two|Three|Four)-Family/.test(type || '')) return ['building', 'multi_unit', word(type).replace(/ (?:Flat|Duplex|Conversion)$/, '')];
  if (/^Apartment/.test(type || '')) return ['building', 'apartment', 'Apartments'];
  return type?.trim() ? ['other', null, null] : ['parcel', null, 'Vacant land'];
}

/** What the city says of a home's building. */
function cityFacts(row, home) {
  const facts = {};
  put(facts, 'year_built', year(positive(row.YEAR_BUILT)));
  const beds = (positive(row.TOTALBEDSABOVE) || 0) + (positive(row.TOTALBEDSBELOW) || 0);
  if (home && beds && beds <= 15) facts.bedrooms = beds;
  if (home && /^1 Story/.test(row.BUILDING_STYLE_DESC || '') && positive(row.MAIN_FLOOR_AREA_SQ_FT) >= 100) Object.assign(facts, { living_sqft: Math.round(row.MAIN_FLOOR_AREA_SQ_FT), stories: 1 });
  return facts;
}

/** The county's roll drops the zero a city's parcel number starts with. */
const cityKey = (number) => (/^\d{3,4}-\d{3}-\d{3}$/.test(number || '') ? number.replace(/^0+/, '') : null);

function pointOf(row) {
  const street = [row.St_PreMod, row.St_PreDir, row.St_PreTyp, row.St_Name, row.St_PosTyp, row.St_PosDir, row.St_PosMod].map(word).filter(Boolean).join(' ');
  const zip = zipCode(row.Post_Code);
  if (!positive(row.Add_Number) || !street || !zip || !row.Long || !row.Lat) return null;
  const number = `${word(row.AddNum_Pre) || ''}${row.Add_Number}`;
  const address = streetParts({ number, numberSuffix: word(row.AddNum_Suf) || '', name: street, unit: word(row.Unit) || '', building: word(row.Building) || '' });
  return address && { ...address, zip, city: String(word(row.Post_Comm) || '').toUpperCase(), on: [row.Long, row.Lat], x: row.Long, y: row.Lat, line: onRecord(`${number}${word(row.AddNum_Suf) ? ` ${word(row.AddNum_Suf)}` : ''} ${street}`) };
}

/** "WARD COUNTY", "Ward" and "McHENRY" as one key. */
const countyKey = (name) => String(name || '').toUpperCase().replace(/ COUNTY$/, '').replace(/[^A-Z]/g, '');

/** One county's records from its roll's rows, its shapes by their number, its address points and, where its city says more, `buildings` by parcel number. */
function recordsOf(roll, shapes, points, { fips, name, buildings }) {
  const splits = roll.some((row) => positive(row.ResidentialStructureValue));
  const { complete, unmapped, standing } = addressFinder(points, { degrees: true });
  // A shape with several accounts on it (a condominium) says nothing of which is whose.
  const accounts = new Map();
  for (const { UniqueGISID: shape } of roll) accounts.set(shape, (accounts.get(shape) || 0) + 1);
  const count = { theirs: 0, matched: 0, unmapped: 0, points: 0, none: 0 };
  const records = new Map();
  for (const row of roll) {
    const shape = shapes.get(row.UniqueGISID);
    const parcel = word(row.ParcelID);
    const line = String(row.PropertyAddress ?? '').replace(/\s+/g, ' ').trim();
    const own = /^[1-9]/.test(line) ? parse(line) : null;
    // Many towns' lots are on their county's roll and not on the map.
    let place = null;
    if (own && shape) place = complete(own, shape.here, shape.middle);
    else if (own) place = unmapped({ ...own, zip: zipCode(row.PropertyZip), city: String(word(row.PropertyCity) || '').toUpperCase() });
    else if (shape && accounts.get(row.UniqueGISID) === 1) place = standing(shape.alone);
    if (!place || !parcel) {
      count.none += 1;
      continue;
    }
    const { address } = place;
    count[own ? 'theirs' : 'points'] += 1;
    if (place.matched) count.matched += 1;
    if (own && !shape) count.unmapped += 1;
    const city = buildings?.get(cityKey(parcel));
    const [kind, homeType, words] = city ? cityKind(city, address.unit) : kindOf(row, address.unit, splits);
    const facts = { parcel_number: parcel, county: name, fips };
    put(facts, 'address_on_record', own ? line : place.line);
    const use = words || word(row.PrimaryParcelUse)?.replace(/^Commerical/i, 'Commercial');
    if (!/^EXEMPT/i.test(use || '')) put(facts, 'land_use', use);
    if (city && kind !== 'parcel' && kind !== 'other') Object.assign(facts, cityFacts(city, kind !== 'building'));
    put(facts, 'legal_description', legalText(row.LegalDescription));
    put(facts, 'subdivision', /[A-Z]{3}/i.test(row.SubdivisionPlat || '') ? word(row.SubdivisionPlat) : null);
    // Many counties write only the district's number.
    put(facts, 'school_district', /[A-Z]{4}/i.test(row.SchoolDistrict || '') ? word(row.SchoolDistrict)?.replace(/^\d+ - (?:\d+ +)?/, '') : null);
    const land = sum(row, ['ResidentialLandValue', 'AgriculturalLandValue', 'CommercialLandValue']);
    const building = sum(row, ['ResidentialStructureValue', 'CommercialStructureValue']);
    put(facts, 'market_value', positive(row.TotalValue) || (land || 0) + (building || 0) || null);
    put(facts, 'market_land_value', land);
    put(facts, 'market_building_value', building);
    if (facts.market_value) put(facts, 'value_year', row.TaxRollYear >= 2000 ? row.TaxRollYear : null);
    let mapped = {};
    if (kind !== 'unit') {
      const deeded = positive(row.DeededAcres);
      if (deeded > LEAST_ACRES) facts.lot_acres = Math.round(deeded * 10000) / 10000;
      else if (shape?.acres > LEAST_ACRES && accounts.get(row.UniqueGISID) === 1) {
        facts.lot_acres = Math.round(shape.acres * 10000) / 10000;
        mapped = mapLot(facts, 'lot_acres');
      }
    }
    const id = `pp:${kind}:${fips}:${parcel}`;
    if (!records.has(id)) records.set(id, { id, kind, home_type: homeType, address, facts, ...mapped });
  }
  return { found: [...records.values()], count };
}

async function* build({ work, today }) {
  const only = (process.env.PROPERTY_INDEX_ONLY || '').split(',').filter(Boolean);
  const dir = path.join(work, 'nd-parcels');
  const folder = path.join(dir, 'gdb');
  if (!fs.existsSync(folder)) {
    const zip = path.join(dir, 'parcels.zip');
    download(FILE, zip);
    execFileSync('unzip', ['-q', '-o', zip, '-d', folder], { maxBuffer: 1e9 });
    execFileSync('chmod', ['-R', 'u+w', folder]);
  }
  const tables = catalog(path.join(folder, fs.readdirSync(folder).find((file) => file.endsWith('.gdb'))));
  for (const name of ['Parcels', 'Parcels_TaxRoll']) if (!tables.has(name)) throw new Error(`North Dakota's file no longer has ${name}`);
  const file = (map, key, value) => (map.has(key) ? map.get(key).push(value) : map.set(key, [value]));
  const pointsBy = new Map();
  for await (const row of cached(path.join(dir, 'points.jsonl.gz'), () => layerRows(POINTS, POINT_COLUMNS, { pageSize: 16000, standard: true }))) {
    const point = pointOf(row);
    if (point) file(pointsBy, countyKey(row.County), point);
  }
  const rolls = new Map();
  for (const row of rows(tables.get('Parcels_TaxRoll'), ROLL_COLUMNS)) if (/^38\d{3}$/.test(row.CountyFIPS || '') && (!only.length || only.includes(row.CountyFIPS))) file(rolls, row.CountyFIPS, row);
  const shapesBy = new Map();
  for (const row of rows(tables.get('Parcels'), ['UniqueGISID', 'CountyFIPS', 'CalculatedAcres', 'Shape'])) if (row.Shape && rolls.has(row.CountyFIPS)) file(shapesBy, row.CountyFIPS, row);
  for (const [fips, roll] of [...rolls].sort()) {
    const name = `${roll[0].CountyName} County`;
    const points = pointsBy.get(countyKey(roll[0].CountyName)) || [];
    if (!points.length) {
      log(`${name}: no address points`);
      continue;
    }
    const pointsIn = pointFinder(points, SQUARE);
    const shapes = new Map();
    for (const { UniqueGISID: number, CalculatedAcres: acres, Shape: rings } of shapesBy.get(fips) || []) {
      const { box } = measure(rings);
      const here = pointsIn(rings, box);
      const held = shapes.get(number);
      if (held) Object.assign(held, { acres: held.acres + (positive(acres) || 0), here: [...held.here, ...here] });
      else shapes.set(number, { acres: positive(acres) || 0, here, middle: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] });
    }
    pointsAlone([...shapes.values()]);
    const buildings = fips === BISMARCK.fips ? new Map() : null;
    if (buildings) for await (const row of cached(path.join(dir, 'bismarck.jsonl.gz'), () => layerRows(BISMARCK.layer, BISMARCK.columns, BISMARCK.read))) buildings.set(cityKey(row.PARCEL_ID), row);
    if (buildings && buildings.size < 24000) throw new Error(`Bismarck's parcels are down to ${buildings.size}: the layer has changed`);
    const { found, count } = recordsOf(roll, shapes, points, { fips, name, buildings });
    log(`${name}: ${roll.length} accounts; ${count.theirs} with their own address (${count.matched} of them an address point's by the map, ${count.unmapped} not on the map), ${count.points} with an address point's, ${count.none} with none`);
    shapesBy.delete(fips);
    if (!found.length) continue;
    for (const building of condoBuildings(found, { fips, county: name })) found.push(building);
    const asOf = isoDate(Math.max(...roll.map((row) => row.DateImported || 0)));
    yield {
      fips, state: 'ND', name, publisher: `${name} and the State of North Dakota's parcel program`, dataset: `statewide parcels and tax roll${buildings ? ', with the City of Bismarck\u2019s parcel records' : ''}`, method: 'state', source: 'nd-parcels', title: 'State records', as_of: asOf, stale_after_days: standing(found, asOf, today.toISOString().slice(0, 10)),
      held_from: { mapped_lots: { lot_acres: 'Measured from the State of North Dakota\u2019s parcel map', lot_sqft: 'Measured from the State of North Dakota\u2019s parcel map' } }, records: found,
    };
  }
}

module.exports = { build };
