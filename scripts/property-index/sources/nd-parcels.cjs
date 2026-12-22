'use strict';
// North Dakota: the state's parcel program, every county's parcel shapes and tax roll in one schema, refreshed as each county sends them, and the
// state's address points. Both are public with disclaimers only: as is, not for legal, survey or navigation use, and to be checked with the county (read
// December 22, 2026). Assessed values (the assessor's true and full value), acres, use, legal description and school district. No year built, size,
// bedrooms or baths. The rolls' owner and mailing columns, and the exempt values that say a home has a tax credit, are never decoded (lib/fgdb.cjs). Six
// in ten parcels, nearly all of them land, have no address; a home whose roll gives none takes the address point standing on its parcel.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parse } = require('../../../backend/services/propertyRecords/addressKey');
const { download } = require('../lib/tables.cjs');
const { catalog, rows } = require('../lib/fgdb.cjs');
const { layerRows, cached } = require('../lib/services.cjs');
const { streetParts, isoDate, zipCode, onRecord } = require('../lib/addresses.cjs');
const { positive, put, word } = require('../lib/values.cjs');
const { measure, pointFinder, pointsAlone, addressFinder } = require('../lib/parcel-points.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { mapLot } = require('../lib/held.cjs');
const { legalText } = require('../lib/legal.cjs');
const { log } = require('../lib/log.cjs');

const FILE = 'https://www.arcgis.com/sharing/rest/content/items/c9e6956684c14fa299ee9e38c90dc003/data';
const POINTS = 'https://services1.arcgis.com/GOcSXpzwBHyk2nog/arcgis/rest/services/NDGISHUBSiteStructureAddressPoints/FeatureServer/0';
const POINT_COLUMNS = ['County', 'AddNum_Pre', 'Add_Number', 'AddNum_Suf', 'St_PreMod', 'St_PreDir', 'St_PreTyp', 'St_Name', 'St_PosTyp', 'St_PosDir', 'St_PosMod', 'Building', 'Unit', 'Post_Comm', 'Post_Code', 'Long', 'Lat'];
const ROLL_COLUMNS = ['UniqueGISID', 'ParcelID', 'CountyFIPS', 'CountyName', 'PropertyAddress', 'PropertyCity', 'PropertyZip', 'LegalDescription', 'SubdivisionPlat', 'DeededAcres', 'PrimaryParcelUse', 'AgriculturalLandValue', 'ResidentialLandValue', 'ResidentialStructureValue',
  'CommercialLandValue', 'CommercialStructureValue', 'TotalValue', 'TaxRollYear', 'SchoolDistrict', 'DateImported'];
// About 200 meters, in degrees.
const SQUARE = 0.002;
const LEAST_ACRES = 0.005;

const sum = (row, names) => names.reduce((total, name) => total + (positive(row[name]) || 0), 0) || null;

// The roll says a parcel is residential, which in North Dakota is a building of up to three homes, and never which kind.
function kindOf(row, unit) {
  if (positive(row.ResidentialStructureValue)) return unit ? ['unit', 'condo'] : ['property', null];
  if (/^RES/i.test(row.PrimaryParcelUse || '') && positive(row.TotalValue) && !positive(row.CommercialStructureValue)) return ['parcel', null];
  return ['other', null];
}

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

/** One county's records from its roll's rows, its shapes by their number and its address points. */
function recordsOf(roll, shapes, points, { fips, name }) {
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
    const [kind, homeType] = kindOf(row, address.unit);
    const facts = { parcel_number: parcel, county: name, fips };
    put(facts, 'address_on_record', own ? line : place.line);
    const use = word(row.PrimaryParcelUse)?.replace(/^Commerical/i, 'Commercial');
    if (!/^EXEMPT/i.test(use || '')) put(facts, 'land_use', use);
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

async function* build({ work }) {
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
    const { found, count } = recordsOf(roll, shapes, points, { fips, name });
    log(`${name}: ${roll.length} accounts; ${count.theirs} with their own address (${count.matched} of them an address point's by the map, ${count.unmapped} not on the map), ${count.points} with an address point's, ${count.none} with none`);
    shapesBy.delete(fips);
    if (!found.length) continue;
    for (const building of condoBuildings(found, { fips, county: name })) found.push(building);
    yield {
      fips, state: 'ND', name, publisher: `${name} and the State of North Dakota's parcel program`, dataset: 'statewide parcels and tax roll', method: 'state', source: 'nd-parcels', title: 'State records', as_of: isoDate(Math.max(...roll.map((row) => row.DateImported || 0))), stale_after_days: 540,
      held_from: { mapped_lots: { lot_acres: 'Measured from the State of North Dakota\u2019s parcel map', lot_sqft: 'Measured from the State of North Dakota\u2019s parcel map' } }, records: found,
    };
  }
}

module.exports = { build };
