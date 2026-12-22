'use strict';
// The City and County of Honolulu, Hawaii: the tables its Real Property Assessment Division sends the city's GIS office every week, and the city's address
// points. The city doesn't guarantee them and asks users to check they fit; no limit on use (read December 22, 2026). Address, condominium unit,
// assessed land and building values (Honolulu assesses at market value), lot, and the year built in a layer the city made in 2022. No size, bedrooms or baths.
// The exemptions, the net taxable value and the tax rate class, which give away who lives in their own home, and the owner tables are never asked for.

const path = require('node:path');
const { layerRows, cached } = require('../lib/services.cjs');
const { homeRecord } = require('../lib/one-layer.cjs');
const { positive, word } = require('../lib/values.cjs');
const { condoBuildings } = require('../lib/condos.cjs');
const { log } = require('../lib/log.cjs');

const [FIPS, COUNTY] = ['15003', 'Honolulu County'];
const HOST = 'https://services.arcgis.com/tNJpAOha4mODLkXz/arcgis/rest/services/';
const TABLES = {
  values: ['CadastralTables/FeatureServer/9', ['parid', 'tmk', 'suffix', 'taxyr', 'buildingvalue', 'landvalue']],
  lots: ['CadastralTables/FeatureServer/11', ['parid', 'unitno', 'totsqft', 'totacres']],
  addresses: ['Cadastral_2020/FeatureServer/3', ['tmk', 'houseprfx', 'housenumber', 'housesuffx', 'streetname', 'city', 'zip']],
  years: ['Housing_Age/FeatureServer/0', ['TMK', 'yearBuilt'], 'OBJECTID'],
  dwellings: ['Age_of_Housing/FeatureServer/6', ['TMK', 'DWELLCOUNT', 'NUMFLOORS'], 'OBJECTID'],
};
// A parcel with more addresses than this is a complex, and which building an address means isn't said.
const MOST_ADDRESSES = 4;

/** A condominium's unit as people write it: the first of "1204/1205", without "UNIT" or "APT". */
const unitOf = (text) => /^(?:UNIT|APT|#)?\s*([A-Z]?-?\d+-?[A-Z]?|[A-Z]\d*)(?:\/|$)/.exec(String(text || '').toUpperCase().trim())?.[1] || null;

async function* build({ work, today }) {
  const dir = path.join(work, 'hi-honolulu');
  const table = (name) => {
    const [layer, columns, oid = 'objectid'] = TABLES[name];
    return cached(path.join(dir, `${name}.jsonl.gz`), () => layerRows(HOST + layer, columns, { oid }));
  };
  const day = today.toISOString().slice(0, 10);
  const addresses = new Map();
  for await (const row of table('addresses')) {
    const number = [word(row.houseprfx), `${Number(row.housenumber) || ''}${word(row.housesuffx) || ''}`].filter(Boolean).join('-');
    const line = `${number} ${word(row.streetname) || ''}`.toUpperCase();
    if (!addresses.has(row.tmk)) addresses.set(row.tmk, new Map());
    // "Honolulu / Makiki": the post office, then the neighborhood.
    addresses.get(row.tmk).set(line, { line, city: String(row.city || '').split(' / ')[0], zip: row.zip });
  }
  const keyed = async (name, key) => { const rows = new Map(); for await (const row of table(name)) rows.set(String(row[key]), row); return rows; };
  const [lots, years, dwellings] = [await keyed('lots', 'parid'), await keyed('years', 'TMK'), await keyed('dwellings', 'TMK')];
  const parcels = [];
  const divided = new Set();
  for await (const row of table('values')) {
    parcels.push(row);
    if (row.suffix !== '0000') divided.add(row.tmk);
  }
  const records = [];
  let unplaced = 0;
  for (const row of parcels) {
    const unit = row.suffix !== '0000';
    // A divided parcel's own row is its common ground.
    if (!unit && divided.has(row.tmk)) continue;
    const here = [...(addresses.get(row.tmk)?.values() || [])];
    if (!here.length || here.length > (unit ? 1 : MOST_ADDRESSES)) { unplaced += 1; continue; }
    const lot = lots.get(row.parid) || {};
    const homes = Number(dwellings.get(row.tmk)?.DWELLCOUNT) || 0;
    const [land, building] = [positive(row.landvalue), positive(row.buildingvalue)];
    const kind = () => {
      if (unit) return ['unit', 'condo'];
      if (homes > 4) return ['building', 'apartment'];
      if (homes === 1 || (homes > 1 && here.length > 1)) return ['property', 'house'];
      if (homes > 1) return ['building', 'multi_unit'];
      return building ? ['property', null] : ['parcel', null];
    };
    const [what] = kind();
    const number = `${row.tmk[0]}-${row.tmk[1]}-${row.tmk.slice(2, 5)}-${row.tmk.slice(5)}${unit ? `:${row.suffix}` : ''}`;
    const said = unit ? unitOf(lot.unitno) : null;
    if (unit && !said) { unplaced += 1; continue; }
    here.forEach(({ line, city, zip }, i) => {
      const made = homeRecord({
        fips: FIPS, county: COUNTY, number, id: i ? `${number}-${line.replace(/[^A-Z0-9]+/g, '-')}` : null, line, unit: said, city, zip, kind, words: { unit: 'Condominium', parcel: 'Vacant land' }[what] || (homes ? 'Residential' : null),
        // One year for several homes isn't said to be any one's.
        year: homes > 1 || here.length > 1 ? null : years.get(row.tmk)?.yearBuilt, stories: !unit && homes === 1 && here.length === 1 ? dwellings.get(row.tmk).NUMFLOORS : null,
        assessed: (land || 0) + (building || 0), land, building, valueYear: row.taxyr, sqftLot: lot.totsqft, acres: lot.totacres,
      }, day);
      if (made) records.push(made);
    });
  }
  log(`${COUNTY}: ${records.length} records from ${parcels.length} parcels and units; ${unplaced} have no one address`);
  if (records.length < 230000) throw new Error('Honolulu\'s tables no longer fit together');
  for (const made of condoBuildings(records, { fips: FIPS, county: COUNTY })) records.push(made);
  yield { fips: FIPS, state: 'HI', name: COUNTY, publisher: 'City and County of Honolulu', dataset: 'real property assessments and address points', method: 'county', source: 'hi-honolulu', as_of: day, stale_after_days: 450, records };
}

module.exports = {
  build,
  dictionary: {
    layer: HOST + TABLES.values[0],
    facts: { year_built: 'yearBuilt', stories: 'NUMFLOORS', assessed_value: ['landvalue', 'buildingvalue'], assessed_land_value: 'landvalue', assessed_building_value: 'buildingvalue', value_year: 'taxyr', lot_sqft: 'totsqft', lot_acres: 'totacres' },
  },
};
